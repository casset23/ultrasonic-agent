const fs = require('fs');
const path = require('path');

const DEFAULT_INPUT = 'e:\\xwechat_files\\wxid_8hi8u7veig6w11_8120\\msg\\file\\2026-05\\EXAM_FAST_REPORT_TEMPLATE.csv';
const DEFAULT_OUTPUT = path.resolve(__dirname, '../data/ultrasound-templates.json');
const ULTRASOUND_EXAM_CODE = '030301';

function parseCsvRows(content) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    const nextChar = content[index + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        field += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      row.push(field);
      field = '';
      continue;
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        index += 1;
      }

      row.push(field);
      if (row.some((item) => item !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
      continue;
    }

    field += char;
  }

  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function normalizeText(text) {
  return decodeHtmlEntities(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTemplateXml(xml) {
  const columns = [];
  const pattern = /<Column\s+DBColumn="([^"]+)"\s+Description="([^"]*)">([\s\S]*?)<\/Column>/g;
  let match;

  while ((match = pattern.exec(xml)) !== null) {
    columns.push({
      dbColumn: match[1],
      description: match[2],
      content: normalizeText(match[3]),
    });
  }

  return columns;
}

function buildSearchText(template) {
  return [
    template.name,
    template.description,
    template.impression,
    template.suggestion,
  ]
    .filter(Boolean)
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTemplates(inputPath) {
  const content = fs.readFileSync(inputPath, 'utf8');
  const rows = parseCsvRows(content);
  const templates = [];

  for (const row of rows) {
    const [sourceTemplateId, name, rawXml, examCode, sortOrder, categoryCode, extra1, extra2, extra3] = row;

    if (examCode !== ULTRASOUND_EXAM_CODE) {
      continue;
    }

    const columns = parseTemplateXml(rawXml || '');
    const byDbColumn = Object.fromEntries(columns.map((column) => [column.dbColumn, column.content]));

    const template = {
      sourceTemplateId,
      name: normalizeText(name),
      examCode,
      sortOrder,
      categoryCode,
      extra1: extra1 || '',
      extra2: extra2 || '',
      extra3: extra3 || '',
      description: byDbColumn.DESCRIPTION || '',
      impression: byDbColumn.IMPRESSION || '',
      suggestion: byDbColumn.SUGGESTION || '',
      positiveFlag: byDbColumn.POSITIVE_FLAG || '',
      columns,
      rawXml,
    };

    templates.push({
      ...template,
      searchText: buildSearchText(template),
    });
  }

  return templates;
}

function summarize(templates) {
  const byCategory = new Map();
  let withDescription = 0;
  let withImpression = 0;
  let withSuggestion = 0;

  for (const template of templates) {
    byCategory.set(template.categoryCode, (byCategory.get(template.categoryCode) || 0) + 1);
    if (template.description) withDescription += 1;
    if (template.impression) withImpression += 1;
    if (template.suggestion) withSuggestion += 1;
  }

  return {
    total: templates.length,
    withDescription,
    withImpression,
    withSuggestion,
    categories: Array.from(byCategory.entries())
      .map(([categoryCode, count]) => ({ categoryCode, count }))
      .sort((a, b) => Number(a.categoryCode || 0) - Number(b.categoryCode || 0)),
    thyroidTemplates: templates
      .filter((template) => template.searchText.includes('甲状腺'))
      .map((template) => ({
        sourceTemplateId: template.sourceTemplateId,
        name: template.name,
        categoryCode: template.categoryCode,
        sortOrder: template.sortOrder,
      })),
  };
}

function main() {
  const inputPath = process.argv[2] || DEFAULT_INPUT;
  const outputPath = process.argv[3] || DEFAULT_OUTPUT;
  const templates = parseTemplates(inputPath);
  const summary = summarize(templates);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify({ summary, templates }, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify(summary, null, 2));
  console.log(`Saved to: ${outputPath}`);
}

main();
