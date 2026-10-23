export type VoiceCommand =
  | 'start-recording'
  | 'stop-recording'
  | 'write-to-system'
  | 'confirm-save'
  | 'regenerate'
  | 'edit-record'
  | 'unknown';

export type VoiceCommandDebugInfo = {
  normalized: string;
  compact: string;
  matchedPattern: string | null;
  matchedByRule: string | null;
};

export function getVoiceCommandDebugInfo(text: string): VoiceCommandDebugInfo {
  const normalized = text.trim().replace(/\s+/g, '');
  const compact = normalized.replace(/[，。,.！？!？；;：:\-—_、]/g, '');

  const writeToSystemPatterns = [
    '写入系统',
    '写进系统',
    '写到系统',
    '写入协同',
    '写入西统',
    '写入系同',
    '写入吸桶',
    '写入细统',
    '写入系统啊',
    '写入系统呀',
    '写入系统吧',
    '请写入系统',
    '现在写入系统',
    '可以写入系统',
  ];
  const matchedPattern = writeToSystemPatterns.find((pattern) => compact.includes(pattern)) ?? null;

  let matchedByRule: string | null = null;
  if (/写[入进到].{0,4}(系统|协同|西统|系同|细统|吸桶)/.test(compact)) {
    matchedByRule = 'write-verb-near-system';
  } else if (compact.includes('写') && /(系统|协同|西统|系同|细统|吸桶|sys|xitong)/i.test(compact)) {
    matchedByRule = 'contains-write-and-system-like-word';
  } else if (compact.startsWith('写入') || compact.startsWith('写进') || compact.startsWith('写到')) {
    matchedByRule = 'starts-with-write-verb';
  }

  return {
    normalized,
    compact,
    matchedPattern,
    matchedByRule,
  };
}

export function parseVoiceCommand(text: string): VoiceCommand {
  const { compact, matchedPattern, matchedByRule } = getVoiceCommandDebugInfo(text);

  if (compact.includes('开始记录')) {
    return 'start-recording';
  }

  if (compact.includes('结束记录')) {
    return 'stop-recording';
  }

  if (matchedPattern || matchedByRule) {
    return 'write-to-system';
  }

  if (compact.includes('确认保存')) {
    return 'confirm-save';
  }

  if (compact.includes('重新生成')) {
    return 'regenerate';
  }

  if (compact.includes('更改记录')) {
    return 'edit-record';
  }

  return 'unknown';
}
