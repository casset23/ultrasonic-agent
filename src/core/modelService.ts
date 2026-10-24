import type { ModelReportResult, ReportTemplate } from './types';

function normalizeSentence(text: string): string {
  return text.replace(/[\s\n]+/g, ' ').replace(/\s*([，。；：])/g, '$1').trim();
}

function normalizeTwoDimensionalSize(text: string, unit: 'cm' | 'mm' = 'mm'): string {
  const match = text.match(/(\d+(?:\.\d+)?)\s*(?:乘|x|×|\*)\s*(\d+(?:\.\d+)?)/i);
  return match ? `${match[1]}×${match[2]}${unit}` : '';
}

function normalizeThreeDimensionalSize(text: string, unit: 'mm' = 'mm'): string[] {
  const match = text.match(/(\d+(?:\.\d+)?)\s*(?:乘|x|×|\*)\s*(\d+(?:\.\d+)?)\s*(?:乘|x|×|\*)\s*(\d+(?:\.\d+)?)/i);
  return match ? [`${match[1]}${unit}`, `${match[2]}${unit}`, `${match[3]}${unit}`] : [];
}

function extractField(text: string, candidates: string[]): string {
  return candidates.find((candidate) => text.includes(candidate)) ?? '';
}

function setIfExists(fields: Record<string, string>, key: string, value: string) {
  if (key in fields && value) {
    fields[key] = value;
  }
}

function extractThyroidFields(fields: Record<string, string>, transcript: string) {
  const side = extractField(transcript, ['右叶', '左叶', '峡部', '右侧', '左侧']);
  const noduleEcho = extractField(transcript, ['低回声', '等回声', '高回声', '无回声', '混合回声', '囊实性']);
  const border = extractField(transcript, ['边界清晰', '边界清楚', '边界欠清', '边界不清']).replace('边界', '');
  const innerEcho = extractField(transcript, ['内部回声均匀', '内部回声不均匀']).replace('内部回声', '');
  const calcification = extractField(transcript, ['未见明显强回声', '点状强回声', '粗大钙化', '强回声']);
  const bloodFlow = extractField(transcript, ['未见明显血流信号', '可见少许血流信号', '血流信号增多', '未见明显异常血流信号']);
  const classification = transcript.match(/(?:C[-\s]?)?TIRADS\s*([2345](?:[ABC])?)\s*(?:类)?/i)?.[1].toUpperCase() || '';
  const size = normalizeTwoDimensionalSize(transcript, transcript.includes('厘米') || transcript.includes('cm') ? 'cm' : 'mm');

  setIfExists(fields, '实质回声', extractField(transcript, ['增粗', '欠均匀', '均匀']));
  setIfExists(fields, '回声分布', extractField(transcript, ['不均匀', '均匀']));
  setIfExists(fields, '甲状腺血流', bloodFlow);

  if (side.includes('右')) {
    setIfExists(fields, '右侧部位', side === '右侧' ? '右叶' : side);
    setIfExists(fields, '右侧结节大小', size);
    setIfExists(fields, '右侧结节回声', noduleEcho);
    setIfExists(fields, '右侧结节边界', border);
    setIfExists(fields, '右侧内部回声', innerEcho);
    setIfExists(fields, '右侧强回声', calcification);
    setIfExists(fields, '右侧结节血流', bloodFlow);
    setIfExists(fields, '右侧TIRADS分类', classification);
  }

  if (side.includes('左')) {
    setIfExists(fields, '左侧部位', side === '左侧' ? '左叶' : side);
    setIfExists(fields, '左侧结节大小', size);
    setIfExists(fields, '左侧结节回声', noduleEcho);
    setIfExists(fields, '左侧结节边界', border);
    setIfExists(fields, '左侧内部回声', innerEcho);
    setIfExists(fields, '左侧强回声', calcification);
    setIfExists(fields, '左侧结节血流', bloodFlow);
    setIfExists(fields, '左侧TIRADS分类', classification);
  }

  const thyroidSize = normalizeThreeDimensionalSize(transcript);
  if (thyroidSize.length === 3 && side.includes('右')) {
    setIfExists(fields, '右叶上下径', thyroidSize[0]);
    setIfExists(fields, '右叶前后径', thyroidSize[1]);
    setIfExists(fields, '右叶左右径', thyroidSize[2]);
  }

  if (thyroidSize.length === 3 && side.includes('左')) {
    setIfExists(fields, '左叶上下径', thyroidSize[0]);
    setIfExists(fields, '左叶前后径', thyroidSize[1]);
    setIfExists(fields, '左叶左右径', thyroidSize[2]);
  }
}

function renderFinalText(template: ReportTemplate, fields: Record<string, string>, transcript: string) {
  if (template.id !== 'thyroid') {
    return {
      finding: normalizeSentence(transcript),
      conclusion: `${template.name}，请医生审核后录入。`,
    };
  }

  const side = fields['右侧部位'] || fields['左侧部位'] || '甲状腺';
  const size = fields['右侧结节大小'] || fields['左侧结节大小'] || '';
  const echo = fields['右侧结节回声'] || fields['左侧结节回声'] || '回声待补充';
  const border = fields['右侧结节边界'] || fields['左侧结节边界'] || '待补充';
  const innerEcho = fields['右侧内部回声'] || fields['左侧内部回声'] || '待补充';
  const calcification = fields['右侧强回声'] || fields['左侧强回声'] || '强回声信息待补充';
  const bloodFlow = fields['右侧结节血流'] || fields['左侧结节血流'] || '血流信息待补充';
  const tirads = fields['右侧TIRADS分类'] || fields['左侧TIRADS分类'] || '';

  const finding = normalizeSentence([
    `${side}见${echo}结节`,
    size ? `，大小约${size}` : '',
    `，边界${border}`,
    `，内部回声${innerEcho}`,
    `，${calcification}`,
    `，CDFI：${bloodFlow}。`,
  ].join(''));

  const conclusion = normalizeSentence(`${side}${echo}结节，${tirads ? `C-TIRADS ${tirads}类` : '分类待医生补充'}。`);

  return { finding, conclusion };
}

export async function generateReportFromModel(
  template: ReportTemplate,
  transcript: string,
): Promise<ModelReportResult> {
  await new Promise((resolve) => window.setTimeout(resolve, 500));

  const fields: Record<string, string> = {};
  for (const field of template.fields) {
    fields[field.key] = '';
  }

  if (template.id === 'thyroid') {
    extractThyroidFields(fields, transcript);
  }

  const missingFields = template.fields
    .filter((field) => field.required && !fields[field.key])
    .map((field) => field.key);

  const warnings = ['规则预览仅用于软件交互演示，分类仅转录明确输入，请医生审核。'];
  if (missingFields.length > 0) warnings.push('存在必填字段未识别，请医生审核补充。');
  const finalText = renderFinalText(template, fields, transcript);

  return {
    template_name: template.name,
    fields,
    finding: finalText.finding,
    conclusion: finalText.conclusion,
    missing_fields: missingFields,
    warnings,
  };
}

export function renderTemplate(templateText: string, fields: Record<string, string>): string {
  return templateText.replace(/\{([^}]+)\}/g, (_match, key: string) => fields[key] || '');
}
