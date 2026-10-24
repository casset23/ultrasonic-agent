const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_INPUT = path.resolve(__dirname, '../data/ultrasound-templates.json');
const DEFAULT_DB = path.resolve(__dirname, '../data/ultrasonic-agent.db');
const DEFAULT_REPORT = path.resolve(__dirname, '../data/template-import-report.json');

function nowIso() {
  return new Date().toISOString();
}

function normalizeForSearch(text) {
  return (text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .trim();
}

function getDisplayName(template) {
  if (template.name && template.name.trim()) {
    return template.name.trim();
  }

  return `未命名模板 ${template.sourceTemplateId}`;
}

function classifyTemplate(template) {
  const hasDescription = Boolean(template.description && template.description.trim());
  const hasImpression = Boolean(template.impression && template.impression.trim());
  const hasSuggestion = Boolean(template.suggestion && template.suggestion.trim());
  const name = template.name || '';
  const text = `${name}\n${template.description || ''}\n${template.impression || ''}`;

  if (!hasDescription && hasImpression) {
    return 'diagnosis_only';
  }

  if (hasDescription && !hasImpression) {
    return 'finding_only';
  }

  if (hasSuggestion || name.includes('建议') || name.includes('提示')) {
    return 'suggestion';
  }

  if (/穿刺|造影|PTCD|置管|介入|术后|治疗/.test(text)) {
    return 'procedure';
  }

  return 'normal';
}

function getQualityFlags(template) {
  const flags = [];

  if (!template.name || !template.name.trim()) {
    flags.push('EMPTY_NAME');
  }

  if (!template.categoryCode || !template.categoryCode.trim()) {
    flags.push('EMPTY_CATEGORY');
  }

  if (!template.description || !template.description.trim()) {
    flags.push('MISSING_DESCRIPTION');
  }

  if (!template.impression || !template.impression.trim()) {
    flags.push('MISSING_IMPRESSION');
  }

  if (!Array.isArray(template.columns) || template.columns.length === 0) {
    flags.push('MISSING_COLUMNS');
  }

  if (!template.rawXml || !template.rawXml.trim()) {
    flags.push('MISSING_RAW_XML');
  }

  return flags;
}

function shouldReview(template, flags, templateType) {
  if (flags.includes('EMPTY_NAME')) return true;
  if (flags.includes('EMPTY_CATEGORY')) return true;
  if (flags.includes('MISSING_DESCRIPTION')) return true;
  if (flags.includes('MISSING_COLUMNS')) return true;
  if (templateType === 'diagnosis_only') return true;
  return false;
}

function generateAliases(template) {
  const aliases = new Set();
  const displayName = getDisplayName(template);

  if (template.name && template.name.trim()) {
    aliases.add(template.name.trim());
  }

  aliases.add(displayName);

  const name = template.name || '';

  if (name.includes('甲状腺')) {
    aliases.add('甲状腺');
    if (name.includes('正常')) aliases.add('正常甲状腺');
    if (name.includes('结节')) aliases.add('甲状腺结节');
    if (name.includes('囊肿')) aliases.add('甲状腺囊肿');
    if (name.includes('穿刺')) aliases.add('甲状腺穿刺');
    if (name.includes('造影')) aliases.add('甲状腺造影');
  }

  if (name.includes('乳腺')) aliases.add('乳腺');
  if (name.includes('膀胱')) aliases.add('膀胱');
  if (name.includes('胆囊')) aliases.add('胆囊');
  if (name.includes('肝')) aliases.add('肝脏');
  if (name.includes('肾')) aliases.add('肾脏');
  if (name.includes('心脏')) aliases.add('心脏');
  if (name.includes('PICC')) aliases.add('PICC');
  if (name.includes('PTCD')) aliases.add('PTCD');

  return [...aliases].filter(Boolean);
}

function createSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;

    DROP TABLE IF EXISTS template_aliases;
    DROP TABLE IF EXISTS template_columns;
    DROP TABLE IF EXISTS report_templates;
    DROP TABLE IF EXISTS template_import_meta;

    CREATE TABLE report_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_template_id TEXT NOT NULL UNIQUE,
      name TEXT,
      display_name TEXT NOT NULL,
      normalized_name TEXT,
      exam_code TEXT NOT NULL,
      category_code TEXT,
      sort_order TEXT,
      template_type TEXT NOT NULL,
      description TEXT,
      impression TEXT,
      suggestion TEXT,
      positive_flag TEXT,
      search_text TEXT,
      normalized_search_text TEXT,
      raw_xml TEXT,
      quality_flags TEXT NOT NULL,
      needs_review INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE template_columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_id INTEGER NOT NULL,
      db_column TEXT NOT NULL,
      description TEXT,
      content TEXT,
      FOREIGN KEY(template_id) REFERENCES report_templates(id) ON DELETE CASCADE
    );

    CREATE TABLE template_aliases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_id INTEGER NOT NULL,
      alias TEXT NOT NULL,
      normalized_alias TEXT NOT NULL,
      source TEXT NOT NULL,
      FOREIGN KEY(template_id) REFERENCES report_templates(id) ON DELETE CASCADE
    );

    CREATE TABLE template_import_meta (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_file TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      total_templates INTEGER NOT NULL,
      report_json TEXT NOT NULL
    );

    CREATE INDEX idx_report_templates_source_id ON report_templates(source_template_id);
    CREATE INDEX idx_report_templates_exam_category ON report_templates(exam_code, category_code);
    CREATE INDEX idx_report_templates_display_name ON report_templates(display_name);
    CREATE INDEX idx_report_templates_review ON report_templates(needs_review);
    CREATE INDEX idx_template_aliases_normalized ON template_aliases(normalized_alias);
  `);
}

function importTemplates(db, payload, inputPath) {
  const insertedAt = nowIso();
  const insertTemplate = db.prepare(`
    INSERT INTO report_templates (
      source_template_id, name, display_name, normalized_name, exam_code, category_code, sort_order,
      template_type, description, impression, suggestion, positive_flag, search_text, normalized_search_text,
      raw_xml, quality_flags, needs_review, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertColumn = db.prepare(`
    INSERT INTO template_columns (template_id, db_column, description, content)
    VALUES (?, ?, ?, ?)
  `);

  const insertAlias = db.prepare(`
    INSERT INTO template_aliases (template_id, alias, normalized_alias, source)
    VALUES (?, ?, ?, ?)
  `);

  const stats = {
    total: 0,
    byType: {},
    byCategory: {},
    qualityFlags: {},
    needsReview: 0,
    emptyName: 0,
    emptyCategory: 0,
    missingDescription: 0,
    missingImpression: 0,
    aliasCount: 0,
    samples: {
      needsReview: [],
      emptyName: [],
      missingDescription: [],
      missingImpression: [],
    },
  };

  db.exec('BEGIN TRANSACTION;');

  try {
    for (const template of payload.templates) {
      const displayName = getDisplayName(template);
      const templateType = classifyTemplate(template);
      const qualityFlags = getQualityFlags(template);
      const needsReview = shouldReview(template, qualityFlags, templateType) ? 1 : 0;
      const searchText = template.searchText || [displayName, template.description, template.impression, template.suggestion].filter(Boolean).join('\n');

      insertTemplate.run(
        template.sourceTemplateId,
        template.name || '',
        displayName,
        normalizeForSearch(displayName),
        template.examCode,
        template.categoryCode || '',
        template.sortOrder || '',
        templateType,
        template.description || '',
        template.impression || '',
        template.suggestion || '',
        template.positiveFlag || '',
        searchText,
        normalizeForSearch(searchText),
        template.rawXml || '',
        JSON.stringify(qualityFlags),
        needsReview,
        1,
        insertedAt,
        insertedAt,
      );

      const templateId = db.prepare('SELECT last_insert_rowid() AS id').get().id;

      for (const column of template.columns || []) {
        insertColumn.run(templateId, column.dbColumn || '', column.description || '', column.content || '');
      }

      for (const alias of generateAliases(template)) {
        insertAlias.run(templateId, alias, normalizeForSearch(alias), 'auto');
        stats.aliasCount += 1;
      }

      stats.total += 1;
      stats.byType[templateType] = (stats.byType[templateType] || 0) + 1;
      stats.byCategory[template.categoryCode || '(empty)'] = (stats.byCategory[template.categoryCode || '(empty)'] || 0) + 1;
      if (needsReview) stats.needsReview += 1;

      for (const flag of qualityFlags) {
        stats.qualityFlags[flag] = (stats.qualityFlags[flag] || 0) + 1;
      }

      if (qualityFlags.includes('EMPTY_NAME')) {
        stats.emptyName += 1;
        if (stats.samples.emptyName.length < 10) stats.samples.emptyName.push({ id: template.sourceTemplateId, displayName });
      }

      if (qualityFlags.includes('EMPTY_CATEGORY')) {
        stats.emptyCategory += 1;
      }

      if (qualityFlags.includes('MISSING_DESCRIPTION')) {
        stats.missingDescription += 1;
        if (stats.samples.missingDescription.length < 10) stats.samples.missingDescription.push({ id: template.sourceTemplateId, displayName });
      }

      if (qualityFlags.includes('MISSING_IMPRESSION')) {
        stats.missingImpression += 1;
        if (stats.samples.missingImpression.length < 10) stats.samples.missingImpression.push({ id: template.sourceTemplateId, displayName });
      }

      if (needsReview && stats.samples.needsReview.length < 20) {
        stats.samples.needsReview.push({
          id: template.sourceTemplateId,
          displayName,
          templateType,
          qualityFlags,
        });
      }
    }

    const report = {
      sourceFile: inputPath,
      database: DEFAULT_DB,
      importedAt: insertedAt,
      ...stats,
    };

    db.prepare(`
      INSERT INTO template_import_meta (source_file, imported_at, total_templates, report_json)
      VALUES (?, ?, ?, ?)
    `).run(inputPath, insertedAt, stats.total, JSON.stringify(report));

    db.exec('COMMIT;');
    return report;
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

function verifyImport(db, expectedTotal) {
  const templateCount = db.prepare('SELECT COUNT(*) AS count FROM report_templates').get().count;
  const columnCount = db.prepare('SELECT COUNT(*) AS count FROM template_columns').get().count;
  const aliasCount = db.prepare('SELECT COUNT(*) AS count FROM template_aliases').get().count;
  const duplicateSourceIds = db.prepare(`
    SELECT source_template_id, COUNT(*) AS count
    FROM report_templates
    GROUP BY source_template_id
    HAVING COUNT(*) > 1
  `).all();

  return {
    templateCount,
    columnCount,
    aliasCount,
    duplicateSourceIds,
    totalMatchesInput: templateCount === expectedTotal,
  };
}

function main() {
  const inputPath = process.argv[2] || DEFAULT_INPUT;
  const dbPath = process.argv[3] || DEFAULT_DB;
  const reportPath = process.argv[4] || DEFAULT_REPORT;

  const payload = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });

  const db = new DatabaseSync(dbPath);

  try {
    createSchema(db);
    const report = importTemplates(db, payload, inputPath);
    const verification = verifyImport(db, payload.templates.length);
    const finalReport = { ...report, verification };

    fs.writeFileSync(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(finalReport, null, 2));
  } finally {
    db.close();
  }
}

main();
