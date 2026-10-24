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
  }

  return {
    normalized,
    compact,
    matchedPattern,
    matchedByRule,
  };
}

export function parseVoiceCommand(text: string): VoiceCommand {
  const { compact } = getVoiceCommandDebugInfo(text);

  // Desktop actions require an explicit command, never a negated or quoted narration.
  if (/(不要|别|暂不|不必|不用|尚未|还没|等会|稍后|取消|失败)/.test(compact)) {
    return 'unknown';
  }
  if (!/^(请|现在|可以|帮我)?(开始记录|结束记录|写[入进到]|确认保存|重新生成|更改记录)/.test(compact)) {
    return 'unknown';
  }

  if (compact.includes('开始记录')) {
    return 'start-recording';
  }

  if (compact.includes('结束记录')) {
    return 'stop-recording';
  }

  if (/^(请|现在|可以|帮我)?写[入进到](系统|协同|西统|系同|细统|吸桶)(啊|呀|吧)?$/.test(compact)) {
    return 'write-to-system';
  }

  if (/^(请|现在|可以|帮我)?确认保存(啊|呀|吧)?$/.test(compact)) {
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
