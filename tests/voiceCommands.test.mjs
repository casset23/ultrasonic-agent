import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVoiceCommand } from '../src/core/voiceCommands.ts';

test('explicit workflow commands and common ASR variants are recognized', () => {
  for (const text of ['写入系统', '请写入系统。', '写入西统', '现在写入系统']) {
    assert.equal(parseVoiceCommand(text), 'write-to-system');
  }
  assert.equal(parseVoiceCommand('开始记录'), 'start-recording');
  assert.equal(parseVoiceCommand('结束记录'), 'stop-recording');
});

test('negated commands never trigger desktop actions', () => {
  for (const text of ['不要写入系统', '先别写入系统', '暂不写入系统', '尚未确认保存', '请不要开始记录']) {
    assert.equal(parseVoiceCommand(text), 'unknown', text);
  }
});

test('narration mentioning writing is not a desktop command', () => {
  for (const text of ['写入检查所见', '写到了右侧结节', '等会再写入系统', '患者说写入系统失败', '写入系统之前先审核报告', '写入系统的内容还需要修改', '确认保存之前还需要审核']) {
    assert.equal(parseVoiceCommand(text), 'unknown', text);
  }
});
