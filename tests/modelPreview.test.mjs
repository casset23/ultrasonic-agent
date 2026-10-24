import test from 'node:test';
import assert from 'node:assert/strict';
import { generateReportFromModel } from '../src/core/modelService.ts';

globalThis.window = { setTimeout: globalThis.setTimeout };
const template = { id: 'thyroid', name: '合成模板', aliases: [], findingTemplate: '', conclusionTemplate: '',
  fields: ['右侧部位', '右侧结节大小', '右侧结节回声', '右侧TIRADS分类', '右侧内部回声', '右侧强回声', '右侧结节血流']
    .map(key => ({ key, required: true })) };

test('preview leaves unspoken classification and findings missing', async () => {
  const result = await generateReportFromModel(template, '右叶低回声结节，5乘3毫米');
  assert.equal(result.fields['右侧TIRADS分类'], '');
  assert.equal(result.fields['右侧内部回声'], '');
  assert.ok(result.missing_fields.includes('右侧TIRADS分类'));
  assert.ok(!result.conclusion.includes('C-TIRADS 3类'));
  assert.ok(result.warnings.some(text => text.includes('规则预览')));
});

test('classification is copied only from an explicit classification label', async () => {
  const result = await generateReportFromModel(template, '右叶结节5乘3毫米，C-TIRADS 4A类');
  assert.equal(result.fields['右侧TIRADS分类'], '4A');
  assert.ok(result.conclusion.includes('C-TIRADS 4A类'));
});

test('explicit negative echo finding stays negative', async () => {
  const result = await generateReportFromModel(template, '右叶结节，未见明显强回声。');
  assert.equal(result.fields['右侧强回声'], '未见明显强回声');
  assert.ok(result.finding.includes('未见明显强回声'));
});
