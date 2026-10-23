import { useState } from 'react';

let listenerRegistered = false;
let currentFillReport: ((finding: string, conclusion: string) => void) | null = null;
let currentPushDebug: ((target: string, type: string, detail: string) => void) | null = null;

type DebugEntry = {
  ts: string;
  target: string;
  type: string;
  detail: string;
};

function nowText() {
  return new Date().toLocaleTimeString();
}

export function HospitalMockPage() {
  const [finding, setFinding] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([]);
  const [lastFocusedTarget, setLastFocusedTarget] = useState('无');

  function pushDebug(target: string, type: string, detail: string) {
    const nextEntries = [
      { ts: nowText(), target, type, detail },
      ...debugEntries,
    ].slice(0, 14);
    setDebugEntries(nextEntries);
  }

  currentPushDebug = pushDebug;

  currentFillReport = (nextFinding, nextConclusion) => {
    setFinding(nextFinding);
    setDiagnosis(nextConclusion);
    setSavedMessage('已由超声助手自动填入。');
    pushDebug('window', 'fill-report', `finding=${nextFinding.length} chars, conclusion=${nextConclusion.length} chars`);
  };

  if (!listenerRegistered) {
    listenerRegistered = true;
    window.addEventListener('hospital-mock:fill-report', (event: any) => {
      currentFillReport?.(event.detail?.finding || '', event.detail?.conclusion || '');
    });

    document.addEventListener('paste', (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      const clickerTarget = target?.getAttribute?.('data-clicker-target') || 'unknown';
      const pastedText = event.clipboardData?.getData('text') || '';
      currentPushDebug?.(clickerTarget, 'paste', `len=${pastedText.length} text=${pastedText.slice(0, 32)}`);
    }, true);

    document.addEventListener('keydown', (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const clickerTarget = target?.getAttribute?.('data-clicker-target');
      if (!clickerTarget) {
        return;
      }

      const detail = `${event.ctrlKey ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key}`;
      currentPushDebug?.(clickerTarget, 'keydown', detail);
    }, true);
  }

  function handleConfirm() {
    setSavedMessage('已模拟确认保存。');
    pushDebug('confirm', 'click', '确认按钮被点击');
  }

  function handleCancel() {
    setFinding('');
    setDiagnosis('');
    setSavedMessage('已取消并清空内容。');
    pushDebug('cancel', 'click', '取消按钮被点击');
  }

  return (
    <main className="hospital-mock-shell">
      <section className="hospital-window">
        <header className="hospital-titlebar">
          <span>超声检查报告编辑</span>
          <div className="hospital-window-actions">
            <i />
            <i />
            <i />
          </div>
        </header>

        <section className="hospital-toolbar">
          <button>刷新</button>
          <button>模板</button>
          <button>上一例</button>
          <button>下一例</button>
          <button>打印</button>
        </section>

        <section className="hospital-patient-grid" aria-label="患者列表模拟区域">
          <table>
            <thead>
              <tr>
                <th>检查号</th>
                <th>姓名</th>
                <th>性别</th>
                <th>年龄</th>
                <th>检查部位</th>
                <th>申请科室</th>
                <th>检查时间</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 5 }).map((_, index) => (
                <tr key={index}>
                  <td>2026050{index + 1}</td>
                  <td>测试患者</td>
                  <td>{index % 2 === 0 ? '女' : '男'}</td>
                  <td>{35 + index}</td>
                  <td>甲状腺</td>
                  <td>门诊</td>
                  <td>2026-05-06</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="hospital-editor-area">
          <label className="hospital-field">
            <span>超声所见</span>
            <textarea
              data-clicker-target="finding"
              value={finding}
              onFocus={() => {
                setLastFocusedTarget('finding');
                pushDebug('finding', 'focus', '超声所见获得焦点');
              }}
              onClick={() => pushDebug('finding', 'click', '超声所见被点击')}
              onChange={(event: any) => setFinding(event.target.value)}
              placeholder="点击器测试目标：超声所见输入框"
            />
          </label>

          <label className="hospital-field diagnosis-field">
            <span>超声诊断</span>
            <textarea
              data-clicker-target="diagnosis"
              value={diagnosis}
              onFocus={() => {
                setLastFocusedTarget('diagnosis');
                pushDebug('diagnosis', 'focus', '超声诊断获得焦点');
              }}
              onClick={() => pushDebug('diagnosis', 'click', '超声诊断被点击')}
              onChange={(event: any) => setDiagnosis(event.target.value)}
              placeholder="点击器测试目标：超声诊断输入框"
            />
          </label>
        </section>

        <section className="card clicker-settings-section" style={{ margin: '12px' }}>
          <h2>点击器调试面板</h2>
          <p className="clicker-help-text">
            <strong>最后焦点：</strong>{lastFocusedTarget}
          </p>
          <div className="message" style={{ marginBottom: '8px' }}>
            <strong>最近事件</strong>
            <span>用于判断第二个输入框是否收到 click / focus / keydown / paste</span>
          </div>
          <pre className="clicker-window-info" style={{ maxHeight: '220px', overflow: 'auto' }}>
            {debugEntries.length
              ? debugEntries.map((entry) => `[${entry.ts}] ${entry.target} | ${entry.type} | ${entry.detail}`).join('\n')
              : '暂无点击器事件。'}
          </pre>
        </section>

        <footer className="hospital-footer">
          <div className="hospital-options">
            <label><input type="checkbox" /> 自动调用模板</label>
            <label><input type="checkbox" /> 保存并打印</label>
            <label><input type="checkbox" /> 影像文字同步</label>
          </div>

          <div className="hospital-actions">
            {savedMessage && <span>{savedMessage}</span>}
            <button className="hospital-confirm" data-clicker-target="confirm" onClick={handleConfirm}>确认</button>
            <button className="hospital-cancel" data-clicker-target="cancel" onClick={handleCancel}>取消</button>
          </div>
        </footer>
      </section>
    </main>
  );
}
