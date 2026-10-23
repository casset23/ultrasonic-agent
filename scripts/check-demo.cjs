// Import only synthetic templates into a temporary database; no provider or desktop calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ultrasonic-demo-'));
const input = path.resolve(__dirname, '../data/ultrasound-templates.json');
const dbPath = path.join(temp, 'demo.db');
try {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'import-ultrasound-templates-to-sqlite.cjs'), input, dbPath, path.join(temp, 'report.json')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.verification.totalMatchesInput, true);
  assert.deepEqual(report.verification.duplicateSourceIds, []);
  const db = new DatabaseSync(dbPath);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM report_templates').get().n, 1);
    assert.equal(db.prepare('SELECT source_template_id AS id FROM report_templates').get().id, 'DEMO-001');
  } finally { db.close(); }
  console.log('PASS: synthetic template import, row count, source ID and uniqueness');
} finally {
  // mkdtemp returned this exact temporary directory; never remove a user-supplied path.
  fs.rmSync(temp, { recursive: true, force: true });
}
