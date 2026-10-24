import { useMemo, useRef, useState } from 'react';
import { ClickerSettingsPage } from './components/ClickerSettingsPage';
import { HospitalMockPage } from './components/HospitalMockPage';
import { RecordingModal } from './components/RecordingModal';
import './recording-modal.css';
import { StatusBadge } from './components/StatusBadge';
import { TemplateFields } from './components/TemplateFields';
import { TemplateList } from './components/TemplateList';
import { pasteReportToHospitalSystem } from './core/clickerService';
import { generateReportFromModel } from './core/modelService';
import { matchTemplate } from './core/templateMatcher';
import type { AppStatus, ModelReportResult, ReportTemplate } from './core/types';
import { getVoiceCommandDebugInfo, parseVoiceCommand } from './core/voiceCommands';
import { XfyunRealtimeAsrClient } from './core/xfyunRealtimeAsr';
import { reportTemplates } from './data/templates';

const initialTranscript = '';
const windowParams = new URLSearchParams(window.location.search);
const windowMode = windowParams.get('window');
const autoDemo = windowParams.get('autoDemo') === '1';

if (windowMode === 'floating-orb') {
  document.documentElement.classList.add('floating-window-root');
  document.body.classList.add('floating-window-root');
} else {
  document.documentElement.classList.remove('floating-window-root');
  document.body.classList.remove('floating-window-root');
}

let autoDemoStarted = false;
let initialTemplateSearchTriggered = false;
let lastTemplateSearchText = '';
let templateSearchRequestId = 0;
let floatingDragState = {
  dragging: false,
  moved: false,
  lastX: 0,
  lastY: 0,
};

type RecordingStage = 'awaiting-template' | 'dictating';

interface BridgeTemplateInfo {
  id: string;
  sourceTemplateId: string;
  name: string;
  aliases?: string[];
  categoryCode?: string;
  templateType: string;
  needsReview: boolean;
  findingTemplate: string;
  conclusionTemplate: string;
}

function toReportTemplate(template: BridgeTemplateInfo): ReportTemplate {
  return {
    id: template.id,
    sourceTemplateId: template.sourceTemplateId,
    name: template.name,
    aliases: template.aliases ?? [],
    categoryCode: template.categoryCode,
    templateType: template.templateType,
    needsReview: template.needsReview,
    findingTemplate: template.findingTemplate,
    conclusionTemplate: template.conclusionTemplate,
    fields: [],
  };
}

export function App() {
  const [status, setStatus] = useState<AppStatus>('waiting-template');
  const [templateNameInput, setTemplateNameInput] = useState('');
  const [transcript, setTranscript] = useState(initialTranscript);
  const [selectedTemplate, setSelectedTemplate] = useState<ReportTemplate | null>(null);
  const [finding, setFinding] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [modelResult, setModelResult] = useState<ModelReportResult | null>(null);
  const [message, setMessage] = useState('请先从左侧数据库模板库选择模板，或输入模板全名后再开始记录。');
  const [dbTemplates, setDbTemplates] = useState<ReportTemplate[]>(window.ultrasonicAgent ? [] : reportTemplates);
  const [templateSearchText, setTemplateSearchText] = useState('');
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templateTotal, setTemplateTotal] = useState(reportTemplates.length);
  const [recordingModalOpen, setRecordingModalOpen] = useState(false);
  const [recordingScript, setRecordingScript] = useState('');
  const [recordingPreview, setRecordingPreview] = useState('');
  const [latestRecognizedText, setLatestRecognizedText] = useState('');
  const [recordingTick, setRecordingTick] = useState(0);
  const [recordingStage, setRecordingStage] = useState<RecordingStage>('awaiting-template');
  const recordingTickRef = useRef(0);
  const recordingStageRef = useRef<RecordingStage>('awaiting-template');
  const asrClientRef = useRef<XfyunRealtimeAsrClient | null>(null);
  const asrSessionLabelRef = useRef<'primary' | 'post-generate'>('primary');
  const asrSessionStartedAtRef = useRef(0);
  const asrSessionFirstTextLoggedRef = useRef(false);
  const liveTranscriptRef = useRef('');
  const selectedTemplateRef = useRef<ReportTemplate | null>(null);
  const templateNameInputRef = useRef('');
  const liveTemplateSelectedRef = useRef(false);
  const lastCommandRef = useRef({ command: 'unknown', time: 0 });

  const bridge = window.ultrasonicAgent;
  const shouldLoadTemplates = !!bridge
    && !windowMode
    && (!initialTemplateSearchTriggered || templateSearchText !== lastTemplateSearchText);

  if (shouldLoadTemplates && bridge) {
    initialTemplateSearchTriggered = true;
    const requestId = ++templateSearchRequestId;
    lastTemplateSearchText = templateSearchText;
    setTemplatesLoading(true);

    bridge.searchTemplates({ keyword: templateSearchText, limit: 500 })
      .then((response) => {
        if (requestId === templateSearchRequestId) {
          setDbTemplates(response.templates.map(toReportTemplate));
          setTemplateTotal(response.total);
        }
      })
      .catch((error) => {
        if (requestId === templateSearchRequestId) {
          setMessage(error instanceof Error ? error.message : '加载数据库模板失败。');
        }
      })
      .finally(() => {
        if (requestId === templateSearchRequestId) {
          setTemplatesLoading(false);
        }
      });
  }

  const missingFieldsText = useMemo(() => {
    if (!modelResult?.missing_fields.length) {
      return '';
    }

    return `缺失字段：${modelResult.missing_fields.join('、')}`;
  }, [modelResult]);

  const warningsText = useMemo(() => {
    if (!modelResult?.warnings.length) {
      return '';
    }

    return `提示：${modelResult.warnings.join('；')}`;
  }, [modelResult]);

  const recordingActive = Boolean(asrClientRef.current);

  if (autoDemo && !windowMode && !autoDemoStarted && window.ultrasonicAgent) {
    autoDemoStarted = true;
    window.setTimeout(() => void runAutoDemoChain(), 0);
  }

  async function runAutoDemoChain() {
    try {
      setStatus('recording');
      setMessage('自动测试链路：正在调用 DeepSeek 生成报告。');

      const response = await window.ultrasonicAgent?.generateReport({
        templateName: templateNameInput,
        doctorSpeech: transcript,
      });

      if (!response) {
        throw new Error('自动测试链路未获取到生成结果。');
      }

      const generatedResult = response.result;
      setCurrentTemplate(toReportTemplate(response.template));
      setModelResult(generatedResult);
      setFinding(generatedResult.finding);
      setConclusion(generatedResult.conclusion);
      setStatus('pasted');

      const pasteResult = await pasteReportToHospitalSystem({
        finding: generatedResult.finding,
        conclusion: generatedResult.conclusion,
      });

      setMessage(`自动测试链路完成：${pasteResult.message}`);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : '自动测试链路失败。');
    }
  }

  function handleFloatingPointerDown(event: any) {
    floatingDragState = {
      dragging: true,
      moved: false,
      lastX: event.screenX,
      lastY: event.screenY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleFloatingPointerMove(event: any) {
    const drag = floatingDragState;

    if (!drag.dragging) {
      return;
    }

    const deltaX = event.screenX - drag.lastX;
    const deltaY = event.screenY - drag.lastY;

    if (Math.abs(deltaX) + Math.abs(deltaY) < 1) {
      return;
    }

    drag.moved = true;
    drag.lastX = event.screenX;
    drag.lastY = event.screenY;
    void window.ultrasonicAgent?.moveFloatingWindow({ deltaX, deltaY });
  }

  function handleFloatingPointerUp(event: any) {
    const drag = floatingDragState;
    floatingDragState = {
      ...drag,
      dragging: false,
    };

    if (!drag.moved) {
      void window.ultrasonicAgent?.restoreFromFloatingWindow();
    }
  }

  if (windowMode === 'hospital-mock') {
    return <HospitalMockPage />;
  }

  if (windowMode === 'clicker-settings') {
    return <ClickerSettingsPage />;
  }

  if (windowMode === 'floating-orb') {
    return (
      <button
        className="floating-window-button"
        onPointerDown={handleFloatingPointerDown}
        onPointerMove={handleFloatingPointerMove}
        onPointerUp={handleFloatingPointerUp}
        title="点击打开，拖动移动"
      >
        超声助手
      </button>
    );
  }

  function setCurrentTemplate(template: ReportTemplate | null) {
    selectedTemplateRef.current = template;
    setSelectedTemplate(template);
  }

  function setCurrentTemplateNameInput(value: string) {
    templateNameInputRef.current = value;
    setTemplateNameInput(value);
  }

  function applyTemplate(template: ReportTemplate) {
    setCurrentTemplate(template);
    setCurrentTemplateNameInput(template.name);
    setFinding(template.findingTemplate);
    setConclusion(template.conclusionTemplate);
    setModelResult(null);
    setStatus(recordingModalOpen ? 'recording' : 'template-loaded');
    setMessage(`已加载【${template.name}】模板。`);
  }

  function loadTemplateByText(text: string) {
    const normalized = text.trim();
    const exactDb = dbTemplates.find((template) => template.name === normalized);
    const exactLocal = reportTemplates.find((template) => template.name === normalized);
    const matched = exactDb || exactLocal || matchTemplate(normalized);

    if (!matched) {
      setStatus('error');
      setMessage(`未找到模板全名：${normalized}`);
      return;
    }

    applyTemplate(matched);
  }

  async function loadTemplateByFullName(text: string) {
    const normalized = text.trim();
    const compact = normalized.replace(/[\s，。,.！？!？；;：:、]/g, '');
    const matchesTemplateName = (template: ReportTemplate) => {
      const templateNameCompact = template.name.replace(/[\s，。,.！？!？；;：:、]/g, '');
      if (templateNameCompact === compact) {
        return true;
      }
      return template.aliases.some((alias) => alias.replace(/[\s，。,.！？!？；;：:、]/g, '') === compact);
    };

    if (window.ultrasonicAgent) {
      const localExactDb = dbTemplates.find((template) => matchesTemplateName(template));
      if (localExactDb) {
        applyTemplate(localExactDb);
        return true;
      }

      try {
        const response = await window.ultrasonicAgent.searchTemplates({ keyword: normalized, limit: 20 });
        const templates = response.templates.map(toReportTemplate);
        const matchedTemplate = templates.find((template) => matchesTemplateName(template));

        if (!matchedTemplate) {
          setStatus('error');
          setMessage(`数据库未精确匹配到模板：${normalized}`);
          return false;
        }

        setDbTemplates(templates);
        setTemplateTotal(response.total);
        applyTemplate(matchedTemplate);
        return true;
      } catch (error) {
        setStatus('error');
        setMessage(error instanceof Error ? error.message : `模板查询失败：${normalized}`);
        return false;
      }
    }

    const matchedLocal = reportTemplates.find((template) => matchesTemplateName(template)) || matchTemplate(normalized);
    if (!matchedLocal) {
      setStatus('error');
      setMessage(`未找到模板：${normalized}`);
      return false;
    }

    applyTemplate(matchedLocal);
    return true;
  }

  async function startRecording() {
    asrSessionLabelRef.current = 'primary';
    await window.ultrasonicAgent?.clearXfyunDebugLog().catch(() => undefined);
    await resetAndStartAsrSession({
      resetTranscript: true,
      resetTemplateSelection: true,
      clearGeneratedReport: true,
      statusMessage: '正在启动麦克风和讯飞实时识别。请先说模板全名，然后继续描述检查内容。',
      appendDebugLog: 'start-recording-clicked',
      openRecordingModal: true,
    });
  }

  async function resetAndStartAsrSession(options?: {
    resetTranscript?: boolean;
    resetTemplateSelection?: boolean;
    clearGeneratedReport?: boolean;
    keepRecordingStage?: RecordingStage;
    statusMessage?: string;
    appendDebugLog?: string;
    openRecordingModal?: boolean;
    sessionLabel?: 'primary' | 'post-generate';
  }) {
    const previousClient = asrClientRef.current;
    asrClientRef.current = null;
    await previousClient?.stop().catch(() => undefined);
    await new Promise((resolve) => window.setTimeout(resolve, 250));

    if (options?.resetTranscript) {
      liveTranscriptRef.current = '';
      setTranscript('');
      setRecordingPreview('');
      setLatestRecognizedText('');
      setRecordingTick(0);
      recordingTickRef.current = 0;
    } else {
      setLatestRecognizedText('');
    }

    if (options?.resetTemplateSelection) {
      liveTemplateSelectedRef.current = false;
      setCurrentTemplateNameInput('');
      setCurrentTemplate(null);
      recordingStageRef.current = 'awaiting-template';
      setRecordingStage('awaiting-template');
    } else if (options?.keepRecordingStage) {
      liveTemplateSelectedRef.current = true;
      recordingStageRef.current = options.keepRecordingStage;
      setRecordingStage(options.keepRecordingStage);
    }

    if (options?.clearGeneratedReport) {
      setFinding('');
      setConclusion('');
      setModelResult(null);
    }

    setRecordingModalOpen(options?.openRecordingModal ?? false);
    setStatus('recording');
    setMessage(options?.statusMessage ?? '正在启动麦克风和讯飞实时识别。');

    if (!window.ultrasonicAgent) {
      setMessage('当前是浏览器预览环境，真实讯飞识别需要在 Electron 中使用。');
      return;
    }

    if (options?.appendDebugLog) {
      await window.ultrasonicAgent.appendXfyunDebugLog(options.appendDebugLog).catch(() => undefined);
    }

    asrSessionLabelRef.current = options?.sessionLabel ?? 'primary';
    asrSessionStartedAtRef.current = Date.now();
    asrSessionFirstTextLoggedRef.current = false;
    await window.ultrasonicAgent.appendXfyunDebugLog(`business-asr-session-start ${JSON.stringify({ sessionLabel: asrSessionLabelRef.current, openRecordingModal: options?.openRecordingModal ?? false, resetTranscript: Boolean(options?.resetTranscript), keepRecordingStage: options?.keepRecordingStage ?? null })}`).catch(() => undefined);

    const client = new XfyunRealtimeAsrClient({
      onText: handleXfyunText,
      onStatus: (statusMessage) => {
        if (statusMessage.includes('已连接')) {
          setStatus('recording');
          void window.ultrasonicAgent?.appendXfyunDebugLog(`business-asr-session-connected ${JSON.stringify({ sessionLabel: asrSessionLabelRef.current, msSinceStart: Date.now() - asrSessionStartedAtRef.current })}`).catch(() => undefined);
        }
        setMessage(statusMessage);
      },
      onError: (errorMessage) => {
        setStatus('error');
        setMessage(errorMessage);
      },
      onDebug: async (debugMessage) => {
        await window.ultrasonicAgent?.appendXfyunDebugLog(debugMessage).catch(() => undefined);
      },
    });

    asrClientRef.current = client;
    try {
      await client.start();
    } catch (error) {
      asrClientRef.current = null;
      setRecordingModalOpen(false);
      setStatus('error');
      setMessage(error instanceof Error ? error.message : '讯飞实时识别启动失败。');
    }
  }

  async function handleXfyunText(event: { text: string }) {
    const line = event.text.trim();
    const sessionLabel = asrSessionLabelRef.current;
    setLatestRecognizedText(event.text);
    if (!asrSessionFirstTextLoggedRef.current) {
      asrSessionFirstTextLoggedRef.current = true;
      await window.ultrasonicAgent?.appendXfyunDebugLog(`business-asr-session-first-text ${JSON.stringify({ sessionLabel, raw: event.text, trimmed: line, msSinceStart: Date.now() - asrSessionStartedAtRef.current })}`).catch(() => undefined);
    }
    await window.ultrasonicAgent?.appendXfyunDebugLog(`business-received-text ${JSON.stringify({ sessionLabel, raw: event.text, trimmed: line })}`).catch(() => undefined);
    if (!line) return;

    const command = parseVoiceCommand(line);
    const commandDebug = getVoiceCommandDebugInfo(line);
    const normalizedLine = line.replace(/[\s，。,.！？!？；;：:、]/g, '');
    await window.ultrasonicAgent?.appendXfyunDebugLog(`business-parsed-text ${JSON.stringify({ sessionLabel, line, command, normalizedLine, templateAlreadySelected: liveTemplateSelectedRef.current, transcriptLength: liveTranscriptRef.current.length, recordingStage: recordingStageRef.current, commandDebug })}`).catch(() => undefined);
    const strictCommandMatched = (
      (command === 'start-recording' && normalizedLine === '开始记录')
      || (command === 'stop-recording' && normalizedLine === '结束记录')
      || command === 'write-to-system'
    );
    if (strictCommandMatched) {
      const now = Date.now();
      if (lastCommandRef.current.command === command && now - lastCommandRef.current.time < 2000) {
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-command-skipped-duplicate ${JSON.stringify({ command, line })}`).catch(() => undefined);
        return;
      }
      lastCommandRef.current = { command, time: now };

      if (command === 'start-recording') {
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-command-start-recording ${JSON.stringify({ line, ignoredBecauseTemplateAlreadySelected: liveTemplateSelectedRef.current, selectedTemplateName: selectedTemplateRef.current?.name ?? selectedTemplate?.name ?? null, templateNameInput: templateNameInputRef.current || templateNameInput })}`).catch(() => undefined);
        if (liveTemplateSelectedRef.current || selectedTemplateRef.current || selectedTemplate || templateNameInputRef.current.trim() || templateNameInput.trim()) {
          setMessage('已忽略重复的“开始记录”命令，当前模板已确定，请继续口述正文或直接说“结束记录”。');
          return;
        }
        liveTranscriptRef.current = '';
        liveTemplateSelectedRef.current = false;
        recordingStageRef.current = 'awaiting-template';
        setRecordingStage('awaiting-template');
        setCurrentTemplate(null);
        setCurrentTemplateNameInput('');
        setTranscript('');
        setRecordingPreview('');
        setRecordingTick(0);
        recordingTickRef.current = 0;
        setFinding('');
        setConclusion('');
        setModelResult(null);
        setMessage('已识别命令：开始记录。请先说模板名。');
        return;
      }

      if (command === 'stop-recording') {
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-command-stop-recording ${JSON.stringify({ line, transcriptLength: liveTranscriptRef.current.length })}`).catch(() => undefined);
        const recognizedText = liveTranscriptRef.current.trim();
        if (!recognizedText) {
          setStatus('template-loaded');
          setMessage('已识别命令：结束记录，但当前没有可生成的口述内容。');
          return;
        }
        setStatus('generating');
        setMessage('已识别命令：结束记录。正在生成报告，录音继续保持，医生可继续审核。');
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-generate-start ${JSON.stringify({ source: 'stop-recording', transcriptLength: recognizedText.length, keepRecording: true })}`).catch(() => undefined);
        const result = await stopRecordingAndGenerate(recognizedText);
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-generate-finished ${JSON.stringify({ source: 'stop-recording', ok: Boolean(result), keepRecording: true })}`).catch(() => undefined);
        if (result) {
          await window.ultrasonicAgent?.appendXfyunDebugLog('business-reconnect-after-generate-start').catch(() => undefined);
          await resetAndStartAsrSession({
            resetTranscript: false,
            resetTemplateSelection: false,
            clearGeneratedReport: false,
            keepRecordingStage: 'dictating',
            statusMessage: '报告已生成，已重新建立语音监听。请医生审核；确认无误后说“写入系统”完成回填。',
            appendDebugLog: 'business-reconnect-after-generate-listening',
            openRecordingModal: false,
            sessionLabel: 'post-generate',
          });
          recordingStageRef.current = 'dictating';
          setRecordingStage('dictating');
          setStatus('recording');
          setMessage('报告已生成，已重新建立语音监听。请医生审核；确认无误后说“写入系统”完成回填。');
        }
        return;
      }

      if (command === 'write-to-system') {
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-command-write-to-system ${JSON.stringify({ line, transcriptLength: liveTranscriptRef.current.length, sessionLabel })}`).catch(() => undefined);
        setStatus('pasting');
        setMessage('已识别命令：写入系统。正在停止录音并调用点击器写入系统。');
        await asrClientRef.current?.stop().catch(() => undefined);
        asrClientRef.current = null;
        if (liveTranscriptRef.current.trim()) {
          await generateAndPaste(liveTranscriptRef.current);
        } else {
          await handlePaste();
        }
        return;
      }
    }

    if (recordingStageRef.current === 'awaiting-template') {
      const loaded = await loadTemplateByFullName(line);
      await window.ultrasonicAgent?.appendXfyunDebugLog(`business-template-attempt ${JSON.stringify({ line, loaded, recordingStage: recordingStageRef.current })}`).catch(() => undefined);
      if (loaded) {
        liveTemplateSelectedRef.current = true;
        recordingStageRef.current = 'dictating';
        setRecordingStage('dictating');
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-template-selected ${JSON.stringify({ line, nextStage: 'dictating' })}`).catch(() => undefined);
        setMessage(`已识别模板：${line}。请继续描述检查内容。`);
        return;
      }

      await window.ultrasonicAgent?.appendXfyunDebugLog(`business-template-unmatched ${JSON.stringify({ line })}`).catch(() => undefined);
      setMessage(`未匹配到模板：${line}。请再说一次模板名。`);
      return;
    }

    const nextTranscript = liveTranscriptRef.current ? `${liveTranscriptRef.current}\n${line}` : line;
    liveTranscriptRef.current = nextTranscript;
    await window.ultrasonicAgent?.appendXfyunDebugLog(`business-transcript-appended ${JSON.stringify({ line, transcriptLength: nextTranscript.length })}`).catch(() => undefined);
    setTranscript(nextTranscript);
    setRecordingPreview(nextTranscript);
    recordingTickRef.current += 1;
    setRecordingTick(recordingTickRef.current);
  }

  function appendRecognizedText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const nextTranscript = liveTranscriptRef.current ? `${liveTranscriptRef.current}\n${trimmed}` : trimmed;
    liveTranscriptRef.current = nextTranscript;
    setTranscript(nextTranscript);
    setRecordingPreview(nextTranscript);
    recordingTickRef.current += 1;
    setRecordingTick(recordingTickRef.current);
  }

  function replaceRecognizedText(text: string) {
    liveTranscriptRef.current = text;
    setTranscript(text);
    setRecordingPreview(text);
    recordingTickRef.current += 1;
    setRecordingTick(recordingTickRef.current);
  }

  async function simulateScriptLine(line: string, transcriptSoFar: string, templateSelected: boolean) {
    const command = parseVoiceCommand(line);

    if (command === 'start-recording') {
      setStatus('recording');
      setMessage('脚本模拟：进入记录状态。');
      return { transcriptSoFar, templateSelected };
    }

    if (command === 'stop-recording') {
      await stopRecordingAndGenerate(transcriptSoFar);
      return { transcriptSoFar, templateSelected };
    }

    if (command === 'write-to-system' || command === 'confirm-save') {
      if (transcriptSoFar.trim()) {
        await generateAndPaste(transcriptSoFar);
      } else {
        await handlePaste();
      }
      return { transcriptSoFar, templateSelected };
    }

    if (command === 'regenerate') {
      await stopRecordingAndGenerate(transcriptSoFar);
      return { transcriptSoFar, templateSelected };
    }

    const shouldResolveTemplateName = !templateSelected && !transcriptSoFar.trim();
    if (shouldResolveTemplateName && await loadTemplateByFullName(line)) {
      return { transcriptSoFar, templateSelected: true };
    }

    return {
      transcriptSoFar: await streamRecognizedText(line, transcriptSoFar),
      templateSelected,
    };
  }

  async function streamRecognizedText(line: string, transcriptSoFar: string) {
    const clauses = line
      .split(/(?<=[，。；：])/)
      .map((part) => part.trim())
      .filter(Boolean);

    let partial = transcriptSoFar;
    let tick = recordingTick;
    for (const clause of clauses) {
      partial = partial ? `${partial}\n${clause}` : clause;
      liveTranscriptRef.current = partial;
      tick += 1;
      setTranscript(partial);
      setRecordingPreview(partial);
      setRecordingTick(tick);
      await new Promise((resolve) => window.setTimeout(resolve, 850));
    }

    return partial;
  }

  async function simulateRecordingScript() {
    const lines = recordingScript.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) {
      setMessage('请先输入模拟医生说话脚本。');
      return;
    }

    setTranscript('');
    setRecordingPreview('');
    liveTranscriptRef.current = '';
    setRecordingTick(0);
    setStatus('recording');
    setMessage('正在按更贴近医生实际说话节奏的时间间隔模拟整条流程。');

    let transcriptSoFar = '';
    let templateSelected = false;
    for (const line of lines) {
      const nextState = await simulateScriptLine(line, transcriptSoFar, templateSelected);
      transcriptSoFar = nextState.transcriptSoFar;
      templateSelected = nextState.templateSelected;
      const command = parseVoiceCommand(line);
      const pause = command === 'unknown' ? 2200 : 1600;
      await new Promise((resolve) => window.setTimeout(resolve, pause));
    }
  }


  async function stopRecordingAndGenerate(recognizedTextOverride?: string) {
    const currentSelectedTemplate = selectedTemplateRef.current ?? selectedTemplate;
    const currentTemplateName = currentSelectedTemplate?.name || templateNameInputRef.current.trim() || templateNameInput.trim();
    const templateName = currentTemplateName;
    const recognizedText = recognizedTextOverride?.trim()
      ? recognizedTextOverride
      : (recordingPreview.trim() ? recordingPreview : transcript);

    await window.ultrasonicAgent?.appendXfyunDebugLog(`business-stop-generate-enter ${JSON.stringify({ templateName, transcriptLength: recognizedText.length, hasSelectedTemplate: Boolean(currentSelectedTemplate), selectedTemplateRefName: selectedTemplateRef.current?.name ?? null, selectedTemplateStateName: selectedTemplate?.name ?? null, templateNameInputRef: templateNameInputRef.current, templateNameInputState: templateNameInput })}`).catch(() => undefined);

    if (!templateName) {
      await window.ultrasonicAgent?.appendXfyunDebugLog('business-stop-generate-missing-template').catch(() => undefined);
      setMessage('生成失败：当前没有选中模板，请先重新选择模板。');
      setStatus('error');
      return null;
    }

    if (!recognizedText.trim()) {
      await window.ultrasonicAgent?.appendXfyunDebugLog('business-stop-generate-empty-transcript').catch(() => undefined);
      setMessage('生成失败：医生口述内容为空。');
      setStatus('error');
      return null;
    }

    setStatus('generating');
    setMessage(window.ultrasonicAgent ? '正在根据录音内容生成报告，请稍候。' : '当前为浏览器预览环境，使用前端 mock 生成报告。');

    try {
      if (window.ultrasonicAgent) {
        const response = await window.ultrasonicAgent.generateReport({
          templateName,
          doctorSpeech: recognizedText,
        });

        const templateLocked = Boolean(currentSelectedTemplate);
        const returnedTemplateMatchesSelected = !currentSelectedTemplate
          || String(currentSelectedTemplate.sourceTemplateId ?? currentSelectedTemplate.id ?? '') === String(response.template.id ?? '')
          || currentSelectedTemplate.name === response.template.name;
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-generate-template-lock ${JSON.stringify({ requestedTemplateName: templateName, selectedTemplateName: currentSelectedTemplate?.name ?? null, returnedTemplateName: response.template.name, templateLocked, returnedTemplateMatchesSelected })}`).catch(() => undefined);

        const nextTemplate = currentSelectedTemplate
          ? (returnedTemplateMatchesSelected
            ? {
                ...currentSelectedTemplate,
                id: response.template.id,
                sourceTemplateId: response.template.id,
                name: response.template.name,
                findingTemplate: response.template.findingTemplate,
                conclusionTemplate: response.template.conclusionTemplate,
              }
            : currentSelectedTemplate)
          : toReportTemplate(response.template);

        setModelResult(response.result);
        setCurrentTemplate(nextTemplate);
        setCurrentTemplateNameInput(nextTemplate.name);
        setFinding(response.result.finding);
        setConclusion(response.result.conclusion);
        setStatus('reviewing');
        setMessage(response.result.warnings[0] ?? `报告生成完成，已基于模板【${nextTemplate.name}】生成，请医生审核。`);
        await window.ultrasonicAgent?.appendXfyunDebugLog(`business-stop-generate-success ${JSON.stringify({ templateName: nextTemplate.name, warningCount: response.result.warnings.length, returnedTemplateName: response.template.name, templateLocked: Boolean(currentSelectedTemplate) })}`).catch(() => undefined);
        return response.result;
      }

      if (!selectedTemplate) {
        setMessage('浏览器预览环境请先加载本地 mock 模板；Electron 环境会调用数据库和 DeepSeek。');
        setStatus('error');
        return null;
      }

      const result = await generateReportFromModel(selectedTemplate, recognizedText);
      setModelResult(result);
      setFinding(result.finding);
      setConclusion(result.conclusion);
      setStatus('reviewing');
      setMessage(result.warnings[0] ?? '报告生成完成，请医生审核。');
      return result;
    } catch (error) {
      await window.ultrasonicAgent?.appendXfyunDebugLog(`business-stop-generate-error ${JSON.stringify({ message: error instanceof Error ? error.message : '报告生成失败。' })}`).catch(() => undefined);
      setStatus('error');
      setMessage(error instanceof Error ? `生成失败：${error.message}` : '生成失败：报告生成失败。');
      return null;
    }
  }

  async function stopRecordingOnly() {
    await asrClientRef.current?.stop().catch(() => undefined);
    asrClientRef.current = null;
    setStatus(selectedTemplate ? 'template-loaded' : 'waiting-template');
    setMessage('录音已手动停止。你可以继续查看首页内容，或再次点击开始记录重新开始。');
  }

  async function generateAndPaste(recognizedTextOverride?: string) {
    const result = await stopRecordingAndGenerate(recognizedTextOverride);
    if (!result) {
      return false;
    }
    return handlePaste({
      finding: result.finding,
      conclusion: result.conclusion,
    });
  }

  async function handlePaste(override?: Pick<ModelReportResult, 'finding' | 'conclusion'>) {
    const findingText = override?.finding ?? finding;
    const conclusionText = override?.conclusion ?? conclusion;

    if (!findingText || !conclusionText) {
      setStatus('error');
      setMessage('检查所见或检查结论为空，不能粘贴。');
      return false;
    }

    setStatus('pasting');
    setMessage('正在准备粘贴到医院系统。');

    const result = await pasteReportToHospitalSystem({
      finding: findingText,
      conclusion: conclusionText,
    });

    setStatus(result.ok ? 'pasted' : 'error');
    setMessage(result.message);
    return result.ok;
  }

  async function minimizeToFloatingWindow() {
    if (!window.ultrasonicAgent) {
      setMessage('当前是浏览器预览环境，悬浮窗回收需要在 Electron 中使用。');
      return;
    }

    await window.ultrasonicAgent.minimizeToFloatingWindow();
  }

  async function openHospitalMockWindow() {
    if (!window.ultrasonicAgent) {
      setMessage('当前是浏览器预览环境，医院系统测试页需要在 Electron 中打开。');
      return;
    }

    const result = await window.ultrasonicAgent.openHospitalMockWindow();
    setMessage(result.ok ? '已打开独立的医院系统测试窗口。' : '打开医院系统测试窗口失败。');
  }

  async function openClickerSettingsWindow() {
    if (!window.ultrasonicAgent) {
      setMessage('当前是浏览器预览环境，点击器设置需要在 Electron 中打开。');
      return;
    }

    const result = await window.ultrasonicAgent.openClickerSettingsWindow();
    setMessage(result.ok ? '已打开点击器设置窗口。' : '打开点击器设置窗口失败。');
  }

  function minimizeRecordingModal() {
    setRecordingModalOpen(false);
    setMessage(asrClientRef.current ? '已收起录音窗口，你可以在首页继续观察识别与生成状态。' : '已返回首页。');
  }

  function handleCommandSimulation() {
    const command = parseVoiceCommand(transcript);

    if (command === 'start-recording') {
      void startRecording();
      return;
    }

    if (command === 'stop-recording') {
      void stopRecordingAndGenerate();
      return;
    }

    if (command === 'write-to-system' || command === 'confirm-save') {
      void handlePaste();
      return;
    }

    if (command === 'regenerate') {
      void stopRecordingAndGenerate();
      return;
    }

    loadTemplateByText(transcript);
  }

  return (
    <main className="app-shell">
      <button
        className="floating-orb"
        aria-label="回收到悬浮窗"
        onClick={() => void minimizeToFloatingWindow()}
        title="点击回收到悬浮窗"
      >
        超声助手
      </button>

      <header className="app-header">
        <div>
          <p className="eyebrow">v1.0 MVP</p>
          <h1>超声报告语音智能填充助手</h1>
          <p className="subtitle">模板选择 · 口述整理 · 草稿审核 · 桌面录入。浏览器使用规则预览，真实语音与模型调用需配置桌面端。</p>
        </div>
        <StatusBadge status={status} />
      </header>

      <section className="layout-grid">
        <TemplateList
          templates={dbTemplates}
          selectedTemplateId={selectedTemplate?.id}
          searchText={templateSearchText}
          loading={templatesLoading}
          total={templateTotal}
          onSearchChange={setTemplateSearchText}
          onSelect={applyTemplate}
        />

        <div className="main-content">
          <section className="toolbar card">
            <label>
              数据库模板全称
              <input
                value={templateNameInput}
                onChange={(event: any) => setCurrentTemplateNameInput(event.target.value)}
                placeholder="例如：甲状腺实性结节"
              />
            </label>
            <button onClick={() => void startRecording()}>{recordingActive ? '重新开始录音' : '开始记录'}</button>
            <button onClick={() => void stopRecordingOnly()} disabled={!recordingActive}>停止录音</button>
            <button onClick={() => setRecordingModalOpen(true)} disabled={!recordingPreview && !recordingActive}>查看录音窗口</button>
            <button onClick={() => void openClickerSettingsWindow()}>点击器设置</button>
            <button className="primary" onClick={() => void handlePaste()} disabled={!finding || !conclusion}>写入系统</button>
          </section>

          <section className="message card">
            <strong>当前模板：</strong>{selectedTemplate?.name ?? (templateNameInput || '未选择')}
            <span>{message}</span>
            <em>{recordingActive
              ? (recordingStage === 'awaiting-template'
                ? '当前状态：正在等待模板名。请先说模板名，识别成功后再进入正文口述。'
                : '当前状态：正在录音正文。可点“收起”返回首页，点“停止录音”才会真正结束。')
              : '操作建议：先点开始记录，再说模板名，模板识别成功后继续说正文，最后说结束记录。'}</em>
            <em>最近识别：{latestRecognizedText || '暂无'}</em>
            {missingFieldsText && <em>{missingFieldsText}</em>}
            {warningsText && <em>{warningsText}</em>}
          </section>

          <TemplateFields template={selectedTemplate} />

          <section className="workspace">
            <div className="panel card transcript-panel">
              <div className="panel-title">
                <h2>医生口述 / 语音识别文本</h2>
                <button onClick={handleCommandSimulation}>模拟识别口令</button>
              </div>
              <textarea
                value={transcript}
                onChange={(event: any) => setTranscript(event.target.value)}
                placeholder="这里显示语音转写结果。当前可手动输入，也可通过录音弹窗中的模拟脚本按时间间隔写入。"
              />
            </div>

            <div className="panel-stack">
              <div className="panel card">
                <div className="panel-title">
                  <h2>检查所见</h2>
                  <span>医生可审核修改</span>
                </div>
                <textarea value={finding} onChange={(event: any) => setFinding(event.target.value)} />
              </div>

              <div className="panel card">
                <div className="panel-title">
                  <h2>检查结论</h2>
                  <span>医生可审核修改</span>
                </div>
                <textarea value={conclusion} onChange={(event: any) => setConclusion(event.target.value)} />
              </div>
            </div>
          </section>

          {modelResult && (
            <section className="json-preview card">
              <h2>大模型固定 JSON 结果</h2>
              <pre>{JSON.stringify(modelResult, null, 2)}</pre>
            </section>
          )}
        </div>
      </section>

      <RecordingModal
        isOpen={recordingModalOpen}
        isRecording={Boolean(asrClientRef.current)}
        transcriptPreview={recordingPreview}
        recordingScript={recordingScript}
        recordingTick={recordingTick}
        onMinimize={minimizeRecordingModal}
        onTranscriptPreviewChange={replaceRecognizedText}
        onRecordingScriptChange={setRecordingScript}
        onSimulateScript={simulateRecordingScript}
        onClearTranscript={() => replaceRecognizedText('')}
        onSyncFromMainTranscript={() => setRecordingPreview(transcript)}
      />
    </main>
  );
}
