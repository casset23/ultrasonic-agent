import { useState } from 'react';

interface ClickerPoint {
  x: number;
  y: number;
  recordedWindowLeft?: number;
  recordedWindowTop?: number;
  recordedScreenX?: number;
  recordedScreenY?: number;
}
interface ClickerConfig {
  version: number; enabled: boolean; targetWindowTitle: string; targetMode: 'bound' | 'title-match';
  boundWindow: { hwnd: string; title: string; left: number; top: number; width: number; height: number } | null;
  matchMode: 'contains' | 'exact'; coordinateMode: 'screen' | 'window-relative'; automationMode: 'control-first' | 'coordinate-first';
  findingPoint: ClickerPoint | null; conclusionPoint: ClickerPoint | null; confirmPoint: ClickerPoint | null;
  clearBeforePaste: boolean; autoConfirm: boolean; delayMs: number;
}

const defaultConfig: ClickerConfig = {
  version: 1, enabled: false, targetWindowTitle: '', targetMode: 'bound', boundWindow: null,
  matchMode: 'contains', coordinateMode: 'screen', automationMode: 'control-first',
  findingPoint: null, conclusionPoint: null, confirmPoint: null, clearBeforePaste: true, autoConfirm: false, delayMs: 150,
};

let configLoaded = false;
const pointText = (point: ClickerPoint | null) => {
  if (!point) return '未设置';
  if (typeof point.recordedScreenX === 'number' && typeof point.recordedScreenY === 'number' && typeof point.recordedWindowLeft === 'number' && typeof point.recordedWindowTop === 'number') {
    return `相对(${point.x}, ${point.y}) / 鼠标绝对(${point.recordedScreenX}, ${point.recordedScreenY}) / 录制窗口(${point.recordedWindowLeft}, ${point.recordedWindowTop})`;
  }
  return `x=${point.x}, y=${point.y}`;
};

function PointEditor({ label, point, countdown, onCapture, onClear, disabled = false }: { label: string; point: ClickerPoint | null; countdown: number; onCapture: () => void; onClear: () => void; disabled?: boolean }) {
  return <div className="clicker-point-row"><div><strong>{label}</strong><span>{pointText(point)}</span></div><button onClick={onCapture} disabled={disabled || countdown > 0}>{countdown > 0 ? `${countdown} 秒后采点` : '采集坐标'}</button><button onClick={onClear} disabled={disabled}>清除</button></div>;
}

export function ClickerSettingsPage() {
  const [config, setConfig] = useState<ClickerConfig>(defaultConfig);
  const [configPath, setConfigPath] = useState('data/clicker-config.json');
  const [message, setMessage] = useState('固定窗口场景建议直接采集屏幕绝对坐标。');
  const [windowInfo, setWindowInfo] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [profileName, setProfileName] = useState('');
  const [profileOptions, setProfileOptions] = useState<string[]>([]);
  const [selectedProfile, setSelectedProfile] = useState('');

  if (!configLoaded && window.ultrasonicAgent) {
    configLoaded = true;
    window.ultrasonicAgent.loadClickerConfig().then(async (response) => {
      setConfig(response.config);
      setConfigPath(response.path);
      setMessage('点击器配置已加载。');
      const profilesResponse = await window.ultrasonicAgent?.listClickerProfiles();
      if (profilesResponse?.ok) {
        setProfileOptions(profilesResponse.profiles);
        setSelectedProfile(profilesResponse.activeProfileName);
        setProfileName(profilesResponse.activeProfileName);
      }
    }).catch((error) => setMessage(error instanceof Error ? error.message : '点击器配置加载失败。'));
  }

  const isCoordinateModeActive = config.automationMode === 'coordinate-first';

  async function persistConfig(nextConfig: ClickerConfig, successMessage?: string) {
    setConfig(nextConfig);
    try {
      const response = await window.ultrasonicAgent?.saveClickerConfig(nextConfig);
      if (response?.config) {
        setConfig(response.config);
        setConfigPath(response.path);
      }
      if (successMessage) setMessage(successMessage);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '配置保存失败。');
    }
  }

  async function updateConfig(patch: Partial<ClickerConfig>, successMessage?: string) {
    const nextConfig = { ...config, ...patch };
    await persistConfig(nextConfig, successMessage);
  }

  function startCountdown(seconds = 3) {
    setCountdown(seconds);
    let remaining = seconds;
    const timer = window.setInterval(() => {
      remaining -= 1;
      setCountdown(remaining > 0 ? remaining : 0);
      if (remaining <= 0) window.clearInterval(timer);
    }, 1000);
  }

  async function detectWindow() {
    if (!config.targetWindowTitle.trim()) {
      setMessage('请先输入目标窗口标题关键字。');
      return;
    }
    setMessage('正在检测目标窗口...');
    setWindowInfo('');
    try {
      const response = await window.ultrasonicAgent?.detectTargetWindow(config);
      if (!response) throw new Error('未收到窗口检测结果。');
      if (!response.ok) {
        setMessage(response.message || '窗口检测失败。');
        return;
      }
      const win = response.window;
      setWindowInfo(`窗口标题：${win.title}\n位置：x=${win.left}, y=${win.top}\n大小：${win.width}×${win.height}`);
      setMessage('已找到目标窗口。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '窗口检测失败。');
      setWindowInfo('');
    }
  }

  async function bindWindow() {
    setMessage('请在 3 秒内把鼠标移到目标医院系统窗口上...');
    setWindowInfo('');
    startCountdown();
    window.setTimeout(async () => {
      try {
        const response = await window.ultrasonicAgent?.bindWindowFromCursor();
        if (!response?.ok || !response.window || !response.config) throw new Error(response?.message || '绑定窗口失败。');
        setConfig(response.config);
        const win = response.window;
        setWindowInfo(`窗口标题：${win.title}\n位置：x=${win.left}, y=${win.top}\n大小：${win.width}×${win.height}`);
        setMessage('窗口绑定成功，后续会优先使用该窗口。');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '绑定窗口失败。');
        setWindowInfo('');
      }
    }, 3000);
  }

  async function capturePoint(key: 'findingPoint' | 'conclusionPoint' | 'confirmPoint') {
    setMessage('请在 3 秒内把鼠标移到要采集的位置...');
    startCountdown();
    window.setTimeout(async () => {
      try {
        const response = await window.ultrasonicAgent?.captureMousePosition();
        if (!response) throw new Error('未收到鼠标坐标。');
        const nextConfig = { ...config, [key]: response.point };
        await persistConfig(nextConfig, `已采集 ${key}：${pointText(response.point)}`);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '坐标采集失败。');
      }
    }, 3000);
  }

  async function saveNamedProfile() {
    try {
      const name = profileName.trim();
      if (!name) throw new Error('请先输入配置名称。');
      const response = await window.ultrasonicAgent?.saveClickerProfile({ profileName: name, config });
      if (!response?.ok) throw new Error('配置保存失败。');
      setSelectedProfile(response.activeProfileName);
      setProfileName(response.activeProfileName);
      setProfileOptions(response.profiles);
      if (response.config) setConfig(response.config);
      setMessage(`已保存配置：${response.activeProfileName}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '配置保存失败。');
    }
  }

  async function selectProfile(nextProfile: string) {
    try {
      setSelectedProfile(nextProfile);
      const response = await window.ultrasonicAgent?.selectClickerProfile(nextProfile);
      if (!response?.ok || !response.config) throw new Error('配置切换失败。');
      setConfig(response.config);
      setProfileName(response.activeProfileName);
      setProfileOptions(response.profiles);
      setMessage(`已切换配置：${response.activeProfileName}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '配置切换失败。');
    }
  }

  async function testPaste() {
    try {
      const result = await window.ultrasonicAgent?.pasteReport({ finding: '甲状腺右叶可见低回声结节，大小约 5×3mm，边界清。', conclusion: '甲状腺右叶结节，C-TIRADS 3 类。' });
      setMessage(result?.message || '测试填入已完成。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '测试填入失败。');
    }
  }

  async function testConfirmPoint() {
    try {
      const result = await window.ultrasonicAgent?.testConfirmPoint();
      setMessage(result?.message || '确认按钮点位测试已完成。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '确认按钮点位测试失败。');
    }
  }

  return <main className="clicker-settings-shell"><section className="card clicker-settings-card">
    <div className="panel-title"><div><h1>点击器设置</h1><p className="subtitle">绑定医院系统窗口，配置 AI 报告自动填入的目标位置。</p></div></div>
    <div className="message"><strong>配置文件</strong><span>{configPath}</span><em>{message}</em></div>

    <section className="card clicker-settings-section"><h2>配置方案</h2>
      <label>配置名称<input value={profileName} onChange={(event: any) => setProfileName(event.target.value)} placeholder="例如：门诊超声-本机" /></label>
      <div className="clicker-point-row"><button onClick={saveNamedProfile}>保存当前配置</button><div><strong>当前配置</strong><span>{selectedProfile || '未选择'}</span></div></div>
      <select value={selectedProfile} onChange={(event: any) => selectProfile(event.target.value)}><option value="">选择已有配置</option>{profileOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select>
    </section>

    <section className="clicker-settings-grid"><div className="card clicker-settings-section"><h2>目标窗口</h2>
      <label>点击器状态<select value={config.enabled ? 'true' : 'false'} onChange={(event: any) => void updateConfig({ enabled: event.target.value === 'true' }, '点击器状态已更新。')}><option value="false">关闭真实点击器</option><option value="true">开启真实点击器</option></select></label>
      <label>定位方式<select value={config.targetMode} onChange={(event: any) => void updateConfig({ targetMode: event.target.value }, '定位方式已更新。')}><option value="bound">使用已绑定窗口</option><option value="title-match">按标题匹配窗口</option></select></label>
      <label>目标窗口标题关键字<input value={config.targetWindowTitle} onChange={(event: any) => setConfig({ ...config, targetWindowTitle: event.target.value })} onBlur={() => void persistConfig(config, '目标窗口标题已保存。')} placeholder="例如：超声检查报告编辑" /></label>
      <label>标题匹配<select value={config.matchMode} onChange={(event: any) => void updateConfig({ matchMode: event.target.value }, '标题匹配方式已更新。')}><option value="contains">包含</option><option value="exact">完全一致</option></select></label>
      <label>坐标模式<select value={config.coordinateMode} disabled={!isCoordinateModeActive} onChange={(event: any) => void updateConfig({ coordinateMode: event.target.value }, '坐标模式已更新。')}><option value="screen">屏幕绝对坐标</option><option value="window-relative">窗口相对坐标（按绝对坐标差值换算）</option></select></label>
      <button onClick={bindWindow}>3 秒后绑定鼠标所在窗口</button><button onClick={detectWindow}>检测窗口</button>{windowInfo && <pre className="clicker-window-info">{windowInfo}</pre>}
    </div><div className="card clicker-settings-section"><h2>填入行为</h2>
      <label>自动化优先级<select value={config.automationMode} onChange={(event: any) => void updateConfig({ automationMode: event.target.value as 'control-first' | 'coordinate-first', coordinateMode: event.target.value === 'control-first' ? 'screen' : config.coordinateMode }, event.target.value === 'control-first' ? '已切换为控件优先：运行时将忽略坐标模式与采点坐标。' : '已切换为坐标优先：请检查坐标模式与采点坐标。')}><option value="control-first">优先控件自动化</option><option value="coordinate-first">优先坐标点击</option></select></label>
      <label>粘贴前清空<select value={config.clearBeforePaste ? 'true' : 'false'} onChange={(event: any) => void updateConfig({ clearBeforePaste: event.target.value === 'true' }, '粘贴前清空设置已更新。')}><option value="true">先 Ctrl+A 清空</option><option value="false">直接粘贴</option></select></label>
      <label>自动点击确认<select value={config.autoConfirm ? 'true' : 'false'} onChange={(event: any) => void updateConfig({ autoConfirm: event.target.value === 'true' }, '自动点击确认设置已更新。')}><option value="false">否（按当前联调流程仅写入，不自动保存）</option><option value="true">是</option></select></label>
      <label>操作间隔 ms<input type="number" min="50" value={config.delayMs} onChange={(event: any) => setConfig({ ...config, delayMs: Number(event.target.value) || 150 })} onBlur={() => void persistConfig(config, '操作间隔已保存。')} /></label>
      <p className="clicker-help-text"><strong>当前联调原则：</strong>先验证检查所见、检查结论能稳定写入医院系统输入框；第一版默认不自动点击医院系统保存。</p>
      <p className="clicker-help-text"><strong>提示：</strong>现在坐标记录会同时保存鼠标绝对坐标和录制时窗口绝对坐标，执行时按差值公式还原。</p>
    </div></section>

    <section className="card clicker-settings-section"><h2>坐标采集</h2><p>{isCoordinateModeActive ? '点击采集后，在倒计时 3 秒内把鼠标移到对应输入框或按钮位置。系统会记录鼠标绝对坐标和录制时窗口绝对坐标，再按差值公式换算当前点击点。' : '当前为控件优先模式：运行时优先通过窗口控件自动定位输入框，此区域坐标不会作为首选执行依据。'}</p>
      <PointEditor label="检查所见输入框" point={config.findingPoint} countdown={countdown} disabled={!isCoordinateModeActive} onCapture={() => void capturePoint('findingPoint')} onClear={() => void updateConfig({ findingPoint: null }, '已清除检查所见输入框坐标。')} />
      <PointEditor label="检查结论输入框" point={config.conclusionPoint} countdown={countdown} disabled={!isCoordinateModeActive} onCapture={() => void capturePoint('conclusionPoint')} onClear={() => void updateConfig({ conclusionPoint: null }, '已清除检查结论输入框坐标。')} />
      <PointEditor label="确认按钮" point={config.confirmPoint} countdown={countdown} disabled={!isCoordinateModeActive} onCapture={() => void capturePoint('confirmPoint')} onClear={() => void updateConfig({ confirmPoint: null }, '已清除确认按钮坐标。')} />
    </section>
    <section className="clicker-settings-actions"><button onClick={testPaste}>测试填入示例报告</button><button onClick={testConfirmPoint}>测试确认按钮点位</button></section>
  </section></main>;
}
