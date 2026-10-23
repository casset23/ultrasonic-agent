type XfyunConnection = {
  appId: string;
  url: string;
  hotwords: string[];
};

type XfyunTranscriptEvent = {
  text: string;
  rawText: string;
  final: boolean;
};

type XfyunClientOptions = {
  onText: (event: XfyunTranscriptEvent) => void | Promise<void>;
  onStatus?: (message: string) => void;
  onError?: (message: string) => void;
  onDebug?: (message: string) => void | Promise<void>;
};

const TARGET_SAMPLE_RATE = 16000;
const FRAME_BYTES = 1280;
const FRAME_INTERVAL_MS = 40;
const MAX_QUEUE_CHUNKS = 24;
const MAX_QUEUE_WARNING_CHUNKS = 12;
const EMERGENCY_QUEUE_CHUNKS = 8;
const SOCKET_STALL_MS = 12000;
const KEEPALIVE_SILENCE_AFTER_MS = 1200;
const KEEPALIVE_STATUS_INTERVAL_MS = 5000;
const KEEPALIVE_SILENCE_FRAME = new Uint8Array(FRAME_BYTES);
const IAT_EOS_MS = 20000;

function floatTo16BitPcm(input: Float32Array) {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output;
}

function downsampleBuffer(input: Float32Array, inputSampleRate: number) {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return input;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j];
      count += 1;
    }
    output[i] = count ? sum / count : input[start] || 0;
  }

  return output;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64Utf8(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function extractTextFromXfyunPayload(payload: any) {
  const words = payload?.ws ?? [];
  return words
    .map((item: any) => (item?.cw ?? []).map((candidate: any) => candidate?.w ?? '').join(''))
    .join('')
    .trim();
}

function summarizeConnection(url: string) {
  try {
    const parsed = new URL(url);
    return {
      protocol: parsed.protocol,
      host: parsed.host,
      pathname: parsed.pathname,
      searchKeys: Array.from(parsed.searchParams.keys()),
    };
  } catch {
    return { url };
  }
}

export class XfyunRealtimeAsrClient {
  private options: XfyunClientOptions;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private mediaStream: MediaStream | null = null;
  private socket: WebSocket | null = null;
  private pcmQueue: Uint8Array[] = [];
  private sendTimer: number | null = null;
  private seq = 1;
  private started = false;
  private stopped = false;
  private connection: XfyunConnection | null = null;
  private lastServerMessageAt = 0;
  private queueWarningEmitted = false;
  private queueDropCount = 0;
  private emergencyTrimCount = 0;
  private backlogStatusNotifiedAt = 0;
  private lastSendAt = 0;
  private lastSendGapWarningAt = 0;
  private lastAudioActivityAt = 0;
  private keepaliveFrameCount = 0;
  private lastKeepaliveStatusAt = 0;

  constructor(options: XfyunClientOptions) {
    this.options = options;
  }

  private debug(message: string, extra?: Record<string, unknown>) {
    const payload = extra ? `${message} ${JSON.stringify(extra)}` : message;
    void this.options.onDebug?.(payload);
  }

  async start() {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.seq = 1;
    this.pcmQueue = [];
    this.lastServerMessageAt = Date.now();
    this.queueWarningEmitted = false;
    this.queueDropCount = 0;
    this.emergencyTrimCount = 0;
    this.backlogStatusNotifiedAt = 0;
    this.lastSendAt = 0;
    this.lastSendGapWarningAt = 0;
    this.lastAudioActivityAt = Date.now();
    this.keepaliveFrameCount = 0;
    this.lastKeepaliveStatusAt = 0;

    const connection = await window.ultrasonicAgent?.createXfyunConnection();
    this.debug('create-connection-result', { ok: connection?.ok, hasConnection: Boolean(connection?.connection) });
    if (!connection?.ok || !connection.connection) {
      throw new Error(connection?.message || '创建讯飞连接失败。');
    }

    this.debug('connection-summary', {
      appId: connection.connection.appId,
      hotwordCount: connection.connection.hotwords.length,
      configuredEosMs: IAT_EOS_MS,
      keepaliveSilenceAfterMs: KEEPALIVE_SILENCE_AFTER_MS,
      ...summarizeConnection(connection.connection.url),
    });

    await this.openMicrophone();
    this.connection = connection.connection;
    await this.openSocket(connection.connection);
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.started = false;

    if (this.sendTimer !== null) {
      window.clearInterval(this.sendTimer);
      this.sendTimer = null;
    }

    if (this.socket?.readyState === WebSocket.OPEN) {
      const finalFrame = this.buildAudioFrame('', 2, this.connection ?? undefined);
      this.debug('send-final-frame', {
        headerStatus: finalFrame.header?.status,
        audioStatus: finalFrame.payload?.audio?.status,
        seq: finalFrame.payload?.audio?.seq,
        keepaliveFrameCount: this.keepaliveFrameCount,
      });
      this.socket.send(JSON.stringify(finalFrame));
    }

    this.processorNode?.disconnect();
    this.sourceNode?.disconnect();
    this.mediaStream?.getTracks().forEach((track) => track.stop());
    await this.audioContext?.close().catch(() => undefined);

    this.processorNode = null;
    this.sourceNode = null;
    this.mediaStream = null;
    this.audioContext = null;
    this.connection = null;
    this.pcmQueue = [];
    this.debug('client-stopped', { queueDropCount: this.queueDropCount, keepaliveFrameCount: this.keepaliveFrameCount });
    this.options.onStatus?.('录音已停止。');
  }

  private async openMicrophone() {
    if (!window.isSecureContext) {
      throw new Error('当前页面不是安全上下文，麦克风采集不可用。请在 Electron 主窗口中重新打开应用。');
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前环境不支持麦克风采集，请在 Electron 主窗口中运行并检查浏览器媒体权限。');
    }

    const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextCtor) {
      throw new Error('当前环境不支持 AudioContext，无法启动实时语音识别。');
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.debug('microphone-opened', {
        tracks: this.mediaStream.getAudioTracks().length,
        settings: this.mediaStream.getAudioTracks()[0]?.getSettings?.() ?? null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知麦克风错误';
      throw new Error(`麦克风打开失败：${message}`);
    }

    this.audioContext = new AudioContextCtor();
    this.debug('audio-context-created', { sampleRate: this.audioContext.sampleRate, state: this.audioContext.state });
    this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.processorNode = this.audioContext.createScriptProcessor(2048, 1, 1);

    this.processorNode.onaudioprocess = (event) => {
      if (this.stopped || !this.audioContext) return;
      const input = event.inputBuffer.getChannelData(0);
      const downsampled = downsampleBuffer(input, this.audioContext.sampleRate);
      const pcm = floatTo16BitPcm(downsampled);
      const chunk = new Uint8Array(pcm.buffer);
      this.pcmQueue.push(chunk);
      const hasAudioActivity = chunk.some((sample) => sample !== 0);
      if (hasAudioActivity) {
        this.lastAudioActivityAt = Date.now();
      }
      this.trimQueueIfNeeded();
    };

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.audioContext.destination);
  }

  private trimQueueIfNeeded() {
    if (this.pcmQueue.length > MAX_QUEUE_WARNING_CHUNKS && !this.queueWarningEmitted) {
      this.queueWarningEmitted = true;
      this.debug('queue-backlog-warning', {
        queueLength: this.pcmQueue.length,
        warningThreshold: MAX_QUEUE_WARNING_CHUNKS,
      });
    }

    if (this.pcmQueue.length <= MAX_QUEUE_WARNING_CHUNKS) {
      this.queueWarningEmitted = false;
    }

    if (this.pcmQueue.length > MAX_QUEUE_CHUNKS) {
      const overflow = this.pcmQueue.length - MAX_QUEUE_CHUNKS;
      this.pcmQueue.splice(0, overflow);
      this.queueDropCount += overflow;
      this.debug('queue-trimmed', {
        droppedChunks: overflow,
        queueLengthAfterTrim: this.pcmQueue.length,
        totalDroppedChunks: this.queueDropCount,
      });
    }

    if (this.pcmQueue.length > MAX_QUEUE_WARNING_CHUNKS * 1.5) {
      const keepCount = Math.min(EMERGENCY_QUEUE_CHUNKS, this.pcmQueue.length);
      const droppedChunks = this.pcmQueue.length - keepCount;
      if (droppedChunks > 0) {
        this.pcmQueue.splice(0, droppedChunks);
        this.queueDropCount += droppedChunks;
        this.emergencyTrimCount += 1;
        this.debug('queue-emergency-trimmed', {
          droppedChunks,
          queueLengthAfterTrim: this.pcmQueue.length,
          totalDroppedChunks: this.queueDropCount,
          emergencyTrimCount: this.emergencyTrimCount,
        });
        const now = Date.now();
        if (now - this.backlogStatusNotifiedAt > 2500) {
          this.backlogStatusNotifiedAt = now;
          this.options.onStatus?.('实时识别当前有积压，系统正优先保留最新语音。若准备下达“写入系统”，请清晰重复一次。');
        }
      }
    }
  }

  private openSocket(connection: XfyunConnection) {
    return new Promise<void>((resolve, reject) => {
      this.socket = new WebSocket(connection.url);

      this.socket.onopen = () => {
        this.debug('websocket-open', { readyState: this.socket?.readyState });
        this.options.onStatus?.('讯飞 WebSocket 已连接，正在实时识别。');
        this.startSending(connection);
        resolve();
      };

      this.socket.onerror = () => {
        this.debug('websocket-error', { readyState: this.socket?.readyState });
        const message = '讯飞 WebSocket 连接异常。请检查网络、系统时间及讯飞密钥配置。';
        this.options.onError?.(message);
        reject(new Error(message));
      };

      this.socket.onclose = (event) => {
        this.debug('websocket-close', {
          stopped: this.stopped,
          code: event.code,
          reason: event.reason,
          wasClean: event.wasClean,
          keepaliveFrameCount: this.keepaliveFrameCount,
        });
        if (!this.stopped) {
          this.options.onStatus?.('讯飞 WebSocket 已断开。');
        }
      };

      this.socket.onmessage = (event) => {
        this.lastServerMessageAt = Date.now();
        void this.handleSocketMessage(event.data);
      };
    });
  }

  private startSending(connection: XfyunConnection) {
    let firstFrameSent = false;

    this.sendTimer = window.setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.stopped) {
        return;
      }

      const now = Date.now();
      if (this.lastServerMessageAt && now - this.lastServerMessageAt > SOCKET_STALL_MS) {
        this.debug('socket-stalled-warning', {
          msSinceLastServerMessage: now - this.lastServerMessageAt,
          queueLength: this.pcmQueue.length,
          msSinceLastAudioActivity: now - this.lastAudioActivityAt,
          keepaliveFrameCount: this.keepaliveFrameCount,
        });
        this.lastServerMessageAt = now;
        this.options.onStatus?.('实时识别连接暂时没有返回新消息，录音仍在继续。若稍后仍无“写入系统”响应，请重试一次命令。');
      }

      let frame = this.dequeueFrame();
      let frameSource: 'microphone' | 'keepalive-silence' = 'microphone';
      if (!frame) {
        const msSinceLastAudioActivity = now - this.lastAudioActivityAt;
        if (msSinceLastAudioActivity < KEEPALIVE_SILENCE_AFTER_MS) {
          return;
        }
        frame = KEEPALIVE_SILENCE_FRAME;
        frameSource = 'keepalive-silence';
        this.keepaliveFrameCount += 1;
        if (now - this.lastKeepaliveStatusAt > KEEPALIVE_STATUS_INTERVAL_MS) {
          this.lastKeepaliveStatusAt = now;
          this.debug('keepalive-silence-frame-sent', {
            keepaliveFrameCount: this.keepaliveFrameCount,
            msSinceLastAudioActivity,
            queueLength: this.pcmQueue.length,
          });
        }
      }

      const gap = this.lastSendAt ? now - this.lastSendAt : FRAME_INTERVAL_MS;
      if (gap > FRAME_INTERVAL_MS * 4 && now - this.lastSendGapWarningAt > 1000) {
        this.lastSendGapWarningAt = now;
        this.debug('send-gap-warning', {
          gapMs: gap,
          queueLength: this.pcmQueue.length,
          frameSource,
        });
      }

      const status: 0 | 1 = firstFrameSent ? 1 : 0;
      const packet = this.buildAudioFrame(bytesToBase64(frame), status, connection);
      this.debug('send-audio-frame', {
        seq: this.seq,
        status,
        bytes: frame.byteLength,
        frameSource,
        queueLength: this.pcmQueue.length,
        keepaliveFrameCount: this.keepaliveFrameCount,
        msSinceLastAudioActivity: now - this.lastAudioActivityAt,
        header: packet.header,
        hasParameter: Boolean(packet.parameter),
        iat: packet.parameter?.iat
          ? {
            domain: packet.parameter.iat.domain,
            language: packet.parameter.iat.language,
            accent: packet.parameter.iat.accent,
            eos: packet.parameter.iat.eos,
            hasDhw: Boolean(packet.parameter.iat.dhw),
            dhwLength: packet.parameter.iat.dhw?.length ?? 0,
          }
          : null,
        audioMeta: {
          encoding: packet.payload.audio.encoding,
          sample_rate: packet.payload.audio.sample_rate,
          channels: packet.payload.audio.channels,
          bit_depth: packet.payload.audio.bit_depth,
          audioBase64Length: packet.payload.audio.audio.length,
        },
      });
      this.socket.send(JSON.stringify(packet));
      this.lastSendAt = now;
      this.seq += 1;
      firstFrameSent = true;
    }, FRAME_INTERVAL_MS);
  }

  private dequeueFrame() {
    if (!this.pcmQueue.length) {
      return null;
    }

    const output = new Uint8Array(FRAME_BYTES);
    let offset = 0;

    while (this.pcmQueue.length && offset < FRAME_BYTES) {
      const chunk = this.pcmQueue[0];
      const remaining = FRAME_BYTES - offset;
      if (chunk.byteLength <= remaining) {
        output.set(chunk, offset);
        offset += chunk.byteLength;
        this.pcmQueue.shift();
      } else {
        output.set(chunk.subarray(0, remaining), offset);
        this.pcmQueue[0] = chunk.subarray(remaining);
        offset += remaining;
      }
    }

    return offset === FRAME_BYTES ? output : output.subarray(0, offset);
  }

  private buildAudioFrame(audioBase64: string, status: 0 | 1 | 2, connection?: XfyunConnection) {
    const frame: any = {
      header: {
        app_id: connection?.appId ?? '',
        status,
      },
      payload: {
        audio: {
          encoding: 'raw',
          sample_rate: TARGET_SAMPLE_RATE,
          channels: 1,
          bit_depth: 16,
          seq: this.seq,
          status,
          audio: audioBase64,
        },
      },
    };

    if (status === 0) {
      frame.parameter = {
        iat: {
          domain: 'slm',
          language: 'zh_cn',
          accent: 'mandarin',
          eos: IAT_EOS_MS,
          dhw: connection?.hotwords?.length ? `dhw=utf-8;${connection.hotwords.join('|')}` : undefined,
          result: {
            encoding: 'utf8',
            compress: 'raw',
            format: 'json',
          },
        },
      };
    }

    return frame;
  }

  private async handleSocketMessage(message: string) {
    this.debug('raw-socket-message', { message });
    const response = JSON.parse(message);
    this.debug('received-socket-message', {
      headerStatus: response?.header?.status,
      code: response?.header?.code,
      message: response?.header?.message,
      sid: response?.header?.sid,
      hasPayloadResult: Boolean(response?.payload?.result?.text),
      payloadStatus: response?.payload?.result?.status,
      payloadSeq: response?.payload?.result?.seq,
      keepaliveFrameCount: this.keepaliveFrameCount,
    });
    const code = response?.header?.code;
    if (code !== 0) {
      this.options.onError?.(response?.header?.message || `讯飞识别错误：${code}`);
      return;
    }

    const encodedText = response?.payload?.result?.text;
    if (!encodedText) return;

    const decoded = decodeBase64Utf8(encodedText);
    const resultPayload = JSON.parse(decoded);
    const text = extractTextFromXfyunPayload(resultPayload);
    if (!text) return;

    this.debug('recognized-text', {
      text,
      final: Boolean(resultPayload?.ls) || response?.header?.status === 2,
      keepaliveFrameCount: this.keepaliveFrameCount,
    });
    await this.options.onText({
      text,
      rawText: decoded,
      final: Boolean(resultPayload?.ls) || response?.header?.status === 2,
    });
  }
}
