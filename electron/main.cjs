const { app, BrowserWindow, ipcMain, clipboard, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const isDev = !app.isPackaged;
const databasePath = path.join(__dirname, '../data/ultrasonic-agent.db');
const clickerConfigPath = path.join(__dirname, '../data/clicker-config.json');
const clickerProfilesPath = path.join(__dirname, '../data/clicker-profiles.json');
const clickerBindDebugPath = path.join(__dirname, '../data/last-bind-window.json');
const clickerPythonDebugPath = path.join(__dirname, '../data/last-python-clicker-result.json');
const xfyunConfigPath = path.join(__dirname, '../data/xfyun-config.json');
const xfyunDebugLogPath = path.join(__dirname, '../data/xfyun-debug.log');
const preferredPythonPath = process.env.ULTRASONIC_PYTHON || 'python';
let mainWindow = null;
let hospitalMockWindow = null;
let floatingWindow = null;
let clickerSettingsWindow = null;

const defaultClickerConfig = {
  version: 1,
  enabled: false,
  targetWindowTitle: '',
  targetMode: 'bound',
  boundWindow: null,
  matchMode: 'contains',
  coordinateMode: 'screen',
  automationMode: 'control-first',
  findingPoint: null,
  conclusionPoint: null,
  confirmPoint: null,
  clearBeforePaste: true,
  autoConfirm: false,
  delayMs: 150,
};

const defaultXfyunConfig = {
  appId: process.env.XFYUN_APP_ID || '',
  apiKey: process.env.XFYUN_API_KEY || '',
  apiSecret: process.env.XFYUN_API_SECRET || '',
  resId: 'hot_words',
  host: 'iat.xf-yun.com',
  path: '/v1',
  hotwords: [
    '开始记录',
    '结束记录',
    '写入系统',
    '甲状腺造影',
    '胃溃疡',
    '急性胃扩张',
    '胃窦',
    '胃壁',
    '幽门',
    '显影剂',
    '低回声',
    '低灌注',
    '慢进快退',
    '强回声',
    '淋巴结',
  ],
};

function loadXfyunConfig() {
  if (!fs.existsSync(xfyunConfigPath)) {
    fs.writeFileSync(xfyunConfigPath, JSON.stringify(defaultXfyunConfig, null, 2), { encoding: 'utf8' });
    return { ...defaultXfyunConfig };
  }

  const raw = fs.readFileSync(xfyunConfigPath, 'utf8').replace(/^\uFEFF/, '');
  return {
    ...defaultXfyunConfig,
    ...JSON.parse(raw),
  };
}

function createXfyunConnection() {
  const config = loadXfyunConfig();
  const host = config.host || 'iat.xf-yun.com';
  const requestPath = config.path || '/v1';
  const date = new Date().toUTCString();
  const signatureOrigin = `host: ${host}\ndate: ${date}\nGET ${requestPath} HTTP/1.1`;
  const signature = crypto
    .createHmac('sha256', config.apiSecret)
    .update(signatureOrigin)
    .digest('base64');
  const authorizationOrigin = `api_key="${config.apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;
  const authorization = Buffer.from(authorizationOrigin).toString('base64');
  const query = new URLSearchParams({
    authorization,
    date,
    host,
  });

  return {
    ok: true,
    connection: {
      appId: config.appId,
      resId: config.resId || 'hot_words',
      url: `wss://${host}${requestPath}?${query.toString()}`,
      hotwords: Array.isArray(config.hotwords) ? config.hotwords : [],
    },
  };
}

function appendXfyunDebugLog(entry) {
  const line = `[${new Date().toISOString()}] ${typeof entry === 'string' ? entry : JSON.stringify(entry, null, 0)}\n`;
  fs.appendFileSync(xfyunDebugLogPath, line, { encoding: 'utf8' });
  return { ok: true, path: xfyunDebugLogPath };
}

function clearXfyunDebugLog() {
  fs.writeFileSync(xfyunDebugLogPath, '', { encoding: 'utf8' });
  return { ok: true, path: xfyunDebugLogPath };
}

function loadClickerConfig() {
  if (!fs.existsSync(clickerConfigPath)) {
    fs.writeFileSync(clickerConfigPath, JSON.stringify(defaultClickerConfig, null, 2), { encoding: 'utf8' });
    return { ...defaultClickerConfig };
  }

  const raw = fs.readFileSync(clickerConfigPath, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  return {
    ...defaultClickerConfig,
    ...parsed,
  };
}

function saveClickerConfig(config) {
  const merged = {
    ...defaultClickerConfig,
    ...config,
    version: 1,
  };

  fs.writeFileSync(clickerConfigPath, JSON.stringify(merged, null, 2), { encoding: 'utf8' });
  return merged;
}

function saveBindDebugInfo(info) {
  fs.writeFileSync(clickerBindDebugPath, JSON.stringify({
    timestamp: new Date().toISOString(),
    ...info,
  }, null, 2), 'utf8');
}

function savePythonClickerDebugInfo(info) {
  fs.writeFileSync(clickerPythonDebugPath, JSON.stringify({
    timestamp: new Date().toISOString(),
    ...info,
  }, null, 2), 'utf8');
}

async function getRuntimeBoundWindowRect(config) {
  const boundWindow = config?.boundWindow;
  if (!boundWindow) {
    throw new Error('请先绑定目标窗口，再采集相对坐标。');
  }

  const hwnd = String(boundWindow.hwnd || '').trim();
  if (!hwnd) {
    throw new Error('绑定窗口句柄无效，请重新绑定窗口。');
  }

  const result = await runPowerShellFile(path.join(__dirname, '../scripts/bind-window-from-cursor.ps1'), ['-TargetHwnd', hwnd]);
  if (!result.ok) {
    throw new Error(result.stderr || result.stdout || '获取当前窗口位置失败。');
  }

  let runtimeWindow = null;
  try {
    runtimeWindow = JSON.parse((result.stdout || '').trim());
  } catch {
    throw new Error('当前窗口位置解析失败。');
  }

  const left = Number(runtimeWindow?.left);
  const top = Number(runtimeWindow?.top);
  const width = Number(runtimeWindow?.width);
  const height = Number(runtimeWindow?.height);
  if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('当前窗口位置信息无效，请重新绑定窗口。');
  }

  return { left, top, width, height };
}

async function buildCapturedPoint(config, screenPoint) {
  const rect = await getRuntimeBoundWindowRect(config);
  return {
    x: Math.round(screenPoint.x - rect.left),
    y: Math.round(screenPoint.y - rect.top),
    recordedWindowLeft: rect.left,
    recordedWindowTop: rect.top,
    recordedScreenX: screenPoint.x,
    recordedScreenY: screenPoint.y,
  };
}

function ensureClickerRuntimeFile(runtimePath, config, payload) {
  const runtimePayload = JSON.stringify({ config, payload }, null, 2);
  fs.writeFileSync(runtimePath, runtimePayload, { encoding: 'utf8' });
}

function loadClickerProfiles() {
  if (!fs.existsSync(clickerProfilesPath)) {
    fs.writeFileSync(clickerProfilesPath, JSON.stringify({ activeProfileName: '', profiles: {} }, null, 2), { encoding: 'utf8' });
  }

  const raw = fs.readFileSync(clickerProfilesPath, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  return {
    activeProfileName: parsed.activeProfileName || '',
    profiles: parsed.profiles || {},
  };
}

function saveClickerProfile(profileName, config) {
  const trimmedName = String(profileName || '').trim();

  if (!trimmedName) {
    throw new Error('配置名称不能为空。');
  }

  const store = loadClickerProfiles();
  store.activeProfileName = trimmedName;
  store.profiles[trimmedName] = {
    ...defaultClickerConfig,
    ...config,
    version: 1,
  };

  fs.writeFileSync(clickerProfilesPath, JSON.stringify(store, null, 2), { encoding: 'utf8' });
  fs.writeFileSync(clickerConfigPath, JSON.stringify(store.profiles[trimmedName], null, 2), { encoding: 'utf8' });

  return {
    activeProfileName: store.activeProfileName,
    profiles: Object.keys(store.profiles),
    config: store.profiles[trimmedName],
    path: clickerProfilesPath,
  };
}

function selectClickerProfile(profileName) {
  const trimmedName = String(profileName || '').trim();
  const store = loadClickerProfiles();
  const config = store.profiles[trimmedName];

  if (!config) {
    throw new Error(`未找到配置：${trimmedName}`);
  }

  store.activeProfileName = trimmedName;
  fs.writeFileSync(clickerProfilesPath, JSON.stringify(store, null, 2), { encoding: 'utf8' });
  fs.writeFileSync(clickerConfigPath, JSON.stringify(config, null, 2), { encoding: 'utf8' });

  return {
    activeProfileName: trimmedName,
    profiles: Object.keys(store.profiles),
    config,
    path: clickerProfilesPath,
  };
}

function loadRenderer(window, route = '') {
  if (isDev) {
    window.loadURL(`http://127.0.0.1:5173${route}`);
    return;
  }

  window.loadFile(path.join(__dirname, '../dist/index.html'), {
    query: route.startsWith('?') ? Object.fromEntries(new URLSearchParams(route.slice(1))) : undefined,
  });
}

function normalizeText(text) {
  return (text || '').replace(/\s+/g, '').trim();
}

function getDeepSeekApiUrls() {
  const configuredUrl = process.env.DEEPSEEK_API_URL;

  if (!configuredUrl) {
    return ['https://api.deepseek.com/v1/chat/completions', 'https://api.deepseek.com/chat/completions'];
  }

  const normalizedUrl = configuredUrl.replace(/\/+$/, '');

  if (normalizedUrl.endsWith('/chat/completions')) {
    return [normalizedUrl];
  }

  return [`${normalizedUrl}/chat/completions`];
}

function findTemplateByFullName(templateName) {
  const db = new DatabaseSync(databasePath);

  try {
    return db
      .prepare(`
        SELECT
          id,
          source_template_id AS sourceTemplateId,
          display_name AS displayName,
          template_type AS templateType,
          description,
          impression,
          quality_flags AS qualityFlags,
          needs_review AS needsReview
        FROM report_templates
        WHERE normalized_name = ?
          AND is_active = 1
        LIMIT 1
      `)
      .get(normalizeText(templateName));
  } finally {
    db.close();
  }
}

function buildPromptPayload(template, speech) {
  return {
    template_id: template.sourceTemplateId,
    template_name: template.displayName,
    template_type: template.templateType,
    template_finding: template.description || '',
    template_conclusion: template.impression || '',
    doctor_speech: speech,
    output_format: {
      finding: '填充好的检查所见完整文本',
      conclusion: '填充好的超声诊断完整文本',
      warnings: [],
    },
  };
}

function buildDeepSeekMessages(promptPayload) {
  return [
    {
      role: 'system',
      content: [
        '你是超声报告模板填充助手。',
        '你的任务是根据医院原始模板和医生口述内容，生成可直接给医生审核的超声报告。',
        '核心原则：医生口述是事实依据，模板只是格式和措辞参考。',
        '必须严格遵守：',
        '1. 只输出合法 JSON，不输出 Markdown，不输出解释。',
        '2. JSON 只能包含 finding、conclusion、warnings 三个字段。',
        '3. finding 是填充好的完整检查所见。',
        '4. conclusion 是填充好的完整超声诊断/检查结论。',
        '5. warnings 必须是字符串数组。没有风险时返回空数组。',
        '6. 不要编造医生没有说、模板也没有提供的关键测量值。',
        '7. 医生已明确说出的部位、大小、数量、回声、边界、形态、血流、分类，必须优先覆盖模板内容。',
        '8. 不得把模板中医生未提到的异常写入最终报告。',
        '9. 如果医生只描述右侧，不得保留左侧异常结节；如果医生只描述左侧，不得保留右侧异常结节。',
        '10. 如果医生只描述一个结节，不得写“数个”“多个”。',
        '11. 诊断结论必须与医生口述的侧别、数量、分类一致，不得机械继承模板里的“双侧”等泛化结论。',
        '12. 正文 finding 和 conclusion 中不得出现 xmm、xxmm、××mm、____、空白 mm、未填数值占位。',
        '13. 对于医生未提供的模板测量项，优先从正文中删除或改写为不含占位的自然表述，并在 warnings 说明已省略。',
        '14. 如果模板中有占位但医生未提供，不能把占位原样放进报告正文。',
        '15. CDFI 血流描述以医生口述为准；医生说未见明显血流信号时，不得保留模板里的可见血流信号。',
        '16. 不要输出患者诊疗建议，不要输出免责声明。',
        '17. 报告语言应符合中文超声报告习惯，简洁、客观、可直接审核。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: JSON.stringify(promptPayload, null, 2),
    },
  ];
}

function extractJsonObject(text) {
  const trimmed = (text || '').trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error(`DeepSeek 返回内容不是 JSON：${trimmed}`);
    }

    return JSON.parse(match[0]);
  }
}

function hasUnfilledPlaceholder(text) {
  return /x\s*x?\s*mm|××\s*mm|_{2,}|约\s*mm|厚\s*mm|径\s*mm|大小为\s*mm|大小约\s*mm/i.test(text || '');
}

function validateModelResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('DeepSeek 返回 JSON 不是对象。');
  }

  if (typeof result.finding !== 'string' || !result.finding.trim()) {
    throw new Error('DeepSeek 返回 JSON 缺少有效 finding。');
  }

  if (typeof result.conclusion !== 'string') {
    throw new Error('DeepSeek 返回 JSON 缺少有效 conclusion。');
  }

  if (!Array.isArray(result.warnings)) {
    throw new Error('DeepSeek 返回 JSON 的 warnings 必须是数组。');
  }

  const warnings = result.warnings.map((warning) => String(warning)).filter(Boolean);

  if (hasUnfilledPlaceholder(`${result.finding}\n${result.conclusion}`)) {
    warnings.push('模型结果中仍存在未填充占位符，请医生确认后再粘贴。');
  }

  return {
    finding: result.finding.trim(),
    conclusion: result.conclusion.trim(),
    warnings,
  };
}

async function requestDeepSeekOnce(apiUrl, apiKey, promptPayload) {
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      messages: buildDeepSeekMessages(promptPayload),
      temperature: 0.1,
      max_tokens: 2000,
      response_format: {
        type: 'json_object',
      },
    }),
  });

  const responseText = await response.text();

  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} ${responseText}`);
    error.status = response.status;
    throw error;
  }

  return JSON.parse(responseText);
}

async function callDeepSeek(promptPayload) {
  const apiKey = process.env.DEEPSEEK_API_KEY;

  if (!apiKey) {
    throw new Error('未设置 DEEPSEEK_API_KEY。请先在终端设置环境变量后再运行。');
  }

  const errors = [];

  for (const apiUrl of getDeepSeekApiUrls()) {
    try {
      const data = await requestDeepSeekOnce(apiUrl, apiKey, promptPayload);
      const content = data?.choices?.[0]?.message?.content;

      if (!content) {
        throw new Error(`DeepSeek 返回缺少 choices[0].message.content：${JSON.stringify(data)}`);
      }

      return validateModelResult(extractJsonObject(content));
    } catch (error) {
      errors.push(`${apiUrl} -> ${error.message}`);

      if (error.status !== 404 || process.env.DEEPSEEK_API_URL) {
        break;
      }
    }
  }

  throw new Error(`DeepSeek 请求失败：\n${errors.join('\n')}`);
}

function mapTemplateRow(row) {
  return {
    id: String(row.sourceTemplateId),
    sourceTemplateId: row.sourceTemplateId,
    name: row.displayName,
    aliases: [],
    categoryCode: row.categoryCode || '',
    templateType: row.templateType,
    needsReview: Boolean(row.needsReview),
    findingTemplate: row.description || '',
    conclusionTemplate: row.impression || '',
    fields: [],
  };
}

function queryTemplates({ keyword = '', limit = 500 } = {}) {
  const db = new DatabaseSync(databasePath);
  const normalizedKeyword = normalizeText(keyword);
  const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 1000));

  try {
    const baseSelect = `
      SELECT
        source_template_id AS sourceTemplateId,
        display_name AS displayName,
        category_code AS categoryCode,
        template_type AS templateType,
        description,
        impression,
        needs_review AS needsReview
      FROM report_templates
      WHERE is_active = 1
    `;

    const rows = normalizedKeyword
      ? db.prepare(`${baseSelect}
          AND (
            normalized_name LIKE ?
            OR normalized_search_text LIKE ?
            OR source_template_id = ?
          )
          ORDER BY needs_review ASC, CASE WHEN normalized_name = ? THEN 0 WHEN normalized_name LIKE ? THEN 1 ELSE 2 END, CAST(sort_order AS INTEGER), display_name
          LIMIT ?
        `).all(
          `%${normalizedKeyword}%`,
          `%${normalizedKeyword}%`,
          keyword.trim(),
          normalizedKeyword,
          `${normalizedKeyword}%`,
          safeLimit,
        )
      : db.prepare(`${baseSelect}
          ORDER BY needs_review ASC, CAST(sort_order AS INTEGER), display_name
          LIMIT ?
        `).all(safeLimit);

    const totalSql = normalizedKeyword
      ? `
          SELECT COUNT(*) AS total
          FROM report_templates
          WHERE is_active = 1
            AND (
              normalized_name LIKE ?
              OR normalized_search_text LIKE ?
              OR source_template_id = ?
            )
        `
      : `
          SELECT COUNT(*) AS total
          FROM report_templates
          WHERE is_active = 1
        `;

    const total = normalizedKeyword
      ? db.prepare(totalSql).get(`%${normalizedKeyword}%`, `%${normalizedKeyword}%`, keyword.trim()).total
      : db.prepare(totalSql).get().total;

    return {
      ok: true,
      total,
      templates: rows.map(mapTemplateRow),
    };
  } finally {
    db.close();
  }
}

async function generateReportFromDeepSeek({ templateName, doctorSpeech }) {
  if (!templateName || !templateName.trim()) {
    throw new Error('模板全称不能为空。');
  }

  if (!doctorSpeech || !doctorSpeech.trim()) {
    throw new Error('医生口述不能为空。');
  }

  const template = findTemplateByFullName(templateName);

  if (!template) {
    throw new Error(`数据库未精确匹配到模板：${templateName}`);
  }

  const promptPayload = buildPromptPayload(template, doctorSpeech);
  const modelResult = await callDeepSeek(promptPayload);

  return {
    ok: true,
    template: {
      id: String(template.sourceTemplateId),
      sourceTemplateId: template.sourceTemplateId,
      name: template.displayName,
      templateType: template.templateType,
      needsReview: Boolean(template.needsReview),
      findingTemplate: template.description || '',
      conclusionTemplate: template.impression || '',
    },
    result: {
      template_name: template.displayName,
      fields: {},
      finding: modelResult.finding,
      conclusion: modelResult.conclusion,
      missing_fields: [],
      warnings: modelResult.warnings,
    },
  };
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 980,
    minHeight: 640,
    title: '超声报告助手',
    backgroundColor: '#f6f8fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  loadRenderer(mainWindow);
}

function createFloatingWindow() {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.show();
    floatingWindow.focus();
    return;
  }

  floatingWindow = new BrowserWindow({
    width: 84,
    height: 84,
    minWidth: 84,
    minHeight: 84,
    maxWidth: 84,
    maxHeight: 84,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    transparent: true,
    hasShadow: false,
    title: '超声助手悬浮窗',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  floatingWindow.on('closed', () => {
    floatingWindow = null;
  });

  loadRenderer(floatingWindow, '?window=floating-orb');
}

function minimizeMainToFloating() {
  createFloatingWindow();

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }

  return { ok: true };
}

function restoreMainFromFloating() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }

  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.hide();
  }

  return { ok: true };
}

function moveFloatingWindow(deltaX, deltaY) {
  if (!floatingWindow || floatingWindow.isDestroyed()) {
    return { ok: false };
  }

  const [x, y] = floatingWindow.getPosition();
  floatingWindow.setPosition(Math.round(x + deltaX), Math.round(y + deltaY), false);
  return { ok: true };
}

function createClickerSettingsWindow() {
  if (clickerSettingsWindow && !clickerSettingsWindow.isDestroyed()) {
    clickerSettingsWindow.focus();
    return;
  }

  clickerSettingsWindow = new BrowserWindow({
    width: 920,
    height: 720,
    minWidth: 860,
    minHeight: 620,
    title: '点击器设置',
    backgroundColor: '#f6f8fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  clickerSettingsWindow.on('closed', () => {
    clickerSettingsWindow = null;
  });

  loadRenderer(clickerSettingsWindow, '?window=clicker-settings');
}

function createHospitalMockWindow() {
  if (hospitalMockWindow && !hospitalMockWindow.isDestroyed()) {
    hospitalMockWindow.focus();
    return;
  }

  hospitalMockWindow = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 980,
    minHeight: 620,
    title: '超声检查报告编辑',
    backgroundColor: '#d8d4e5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  hospitalMockWindow.on('closed', () => {
    hospitalMockWindow = null;
  });

  loadRenderer(hospitalMockWindow, '?window=hospital-mock');
}

function getBrowserWindowBindingInfo(window, source) {
  if (!window || window.isDestroyed()) {
    return null;
  }

  const bounds = window.getBounds();
  const handleBuffer = window.getNativeWindowHandle();
  let hwnd = '';

  if (handleBuffer?.length) {
    hwnd = handleBuffer.readBigUInt64LE(0).toString();
  }

  return {
    source,
    hwnd,
    title: window.getTitle(),
    className: '',
    processId: String(process.pid),
    processName: 'electron',
    left: bounds.x,
    top: bounds.y,
    width: bounds.width,
    height: bounds.height,
  };
}

function runPowerShellFile(scriptPath, args) {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args], {
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (code) => {
      resolve({ ok: code === 0, code, stdout, stderr });
    });

    child.on('error', (error) => {
      resolve({ ok: false, code: -1, stdout, stderr: error.message });
    });
  });
}

function getPythonCommand() {
  if (fs.existsSync(preferredPythonPath)) {
    return preferredPythonPath;
  }
  return 'python';
}

function runPythonFile(scriptPath, args) {
  return new Promise((resolve) => {
    const command = [scriptPath, ...args];
    const child = spawn(getPythonCommand(), command, {
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('close', (code) => {
      resolve({ ok: code === 0, code, stdout, stderr });
    });

    child.on('error', (error) => {
      resolve({ ok: false, code: -1, stdout, stderr: error.message });
    });
  });
}

function runPythonDetached(scriptPath, args) {
  const child = spawn(getPythonCommand(), [scriptPath, ...args], {
    windowsHide: false,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return { ok: true };
}

async function detectTargetWindow(config) {
  const configPath = path.join(__dirname, '../data/clicker-detect-config.json');
  fs.writeFileSync(configPath, JSON.stringify(config || {}, null, 2), 'utf8');

  const result = await runPowerShellFile(path.join(__dirname, '../scripts/detect-window.ps1'), ['-ConfigPath', configPath]);

  if (!result.ok) {
    return {
      ok: false,
      message: result.stderr || result.stdout || '窗口检测失败。',
    };
  }

  try {
    return {
      ok: true,
      window: JSON.parse(result.stdout.trim()),
    };
  } catch {
    return {
      ok: false,
      message: '窗口检测返回结果解析失败。',
    };
  }
}

async function bindWindowFromCursor() {
  const result = await runPowerShellFile(path.join(__dirname, '../scripts/bind-window-from-cursor.ps1'), []);

  if (!result.ok) {
    return {
      ok: false,
      message: result.stderr || result.stdout || '绑定窗口失败。',
    };
  }

  try {
    const windowInfo = JSON.parse(result.stdout.trim());
    const mockWindowInfo = getBrowserWindowBindingInfo(hospitalMockWindow, 'hospital-mock');
    const finalWindowInfo = mockWindowInfo && mockWindowInfo.title === windowInfo.title ? mockWindowInfo : windowInfo;
    const nextConfig = {
      ...loadClickerConfig(),
      targetMode: 'bound',
      boundWindow: finalWindowInfo,
      targetWindowTitle: finalWindowInfo.title || '',
    };
    const config = saveClickerConfig(nextConfig);
    const reloadedConfig = loadClickerConfig();

    saveBindDebugInfo({
      rawWindowInfo: windowInfo,
      mockWindowInfo,
      finalWindowInfo,
      savedConfig: config,
      reloadedConfig,
      writeMatched: JSON.stringify(config.boundWindow || null) === JSON.stringify(reloadedConfig.boundWindow || null),
    });

    return {
      ok: true,
      window: finalWindowInfo,
      config: reloadedConfig,
      debugPath: clickerBindDebugPath,
      writeMatched: JSON.stringify(config.boundWindow || null) === JSON.stringify(reloadedConfig.boundWindow || null),
    };
  } catch {
    return {
      ok: false,
      message: '绑定窗口结果解析失败。',
    };
  }
}

async function runMockWindowClicker(payload) {
  if (!hospitalMockWindow || hospitalMockWindow.isDestroyed()) {
    createHospitalMockWindow();
  }

  if (!hospitalMockWindow || hospitalMockWindow.isDestroyed()) {
    return { ok: false, message: '医院系统模拟窗口未打开。' };
  }

  if (hospitalMockWindow.webContents.isLoading()) {
    await new Promise((resolve) => hospitalMockWindow.webContents.once('did-finish-load', resolve));
  }

  hospitalMockWindow.focus();

  await hospitalMockWindow.webContents.executeJavaScript(`
    (() => {
      const finding = document.querySelector('[data-clicker-target="finding"]');
      const diagnosis = document.querySelector('[data-clicker-target="diagnosis"]');
      const confirm = document.querySelector('[data-clicker-target="confirm"]');
      if (!finding || !diagnosis) {
        return { ok: false, message: '未找到模拟窗口输入框。' };
      }
      finding.focus();
      finding.value = ${JSON.stringify('')};
      finding.dispatchEvent(new Event('input', { bubbles: true }));
      finding.value = ${JSON.stringify(payload.finding || '')};
      finding.dispatchEvent(new Event('input', { bubbles: true }));
      diagnosis.focus();
      diagnosis.value = ${JSON.stringify('')};
      diagnosis.dispatchEvent(new Event('input', { bubbles: true }));
      diagnosis.value = ${JSON.stringify(payload.conclusion || '')};
      diagnosis.dispatchEvent(new Event('input', { bubbles: true }));
      if (confirm) {
        confirm.click();
      }
      return { ok: true };
    })();
  `, true);

  return {
    ok: true,
    message: '已在模拟医院窗口中完成自动填入并点击确认。',
  };
}

async function runRealClicker(config, payload) {
  const runtimePath = path.join(__dirname, '../data/clicker-runtime.json');
  const runtimeConfig = {
    ...config,
  };

  if (config?.boundWindow?.source === 'hospital-mock') {
    const mockWindowInfo = getBrowserWindowBindingInfo(hospitalMockWindow, 'hospital-mock');
    if (mockWindowInfo) {
      runtimeConfig.boundWindow = mockWindowInfo;
      runtimeConfig.targetWindowTitle = mockWindowInfo.title || runtimeConfig.targetWindowTitle;
      saveClickerConfig(runtimeConfig);
    }
  }

  ensureClickerRuntimeFile(runtimePath, runtimeConfig, payload);

  const pythonScriptPath = path.join(__dirname, '../scripts/run-real-clicker.py');
  const pythonResult = await runPythonFile(pythonScriptPath, [runtimePath]);
  savePythonClickerDebugInfo({
    runtimePath,
    pythonCommand: getPythonCommand(),
    pythonResult,
  });

  if (pythonResult.ok) {
    let pythonPayload = null;
    try {
      pythonPayload = JSON.parse((pythonResult.stdout || '').trim());
    } catch {
    }

    return {
      ok: true,
      message: pythonPayload?.message || '已通过 Python 自动化将 AI 最终报告填入目标医院系统。',
    };
  }

  ensureClickerRuntimeFile(runtimePath, runtimeConfig, payload);
  const result = await runPowerShellFile(path.join(__dirname, '../scripts/run-real-clicker.ps1'), ['-RuntimePath', runtimePath]);

  if (!result.ok) {
    return {
      ok: false,
      message: [
        pythonResult.stderr || pythonResult.stdout || 'Python 自动化执行失败。',
        result.stderr || result.stdout || '真实点击器执行失败。',
      ].filter(Boolean).join('\n\n'),
    };
  }

  return {
    ok: true,
    message: [
      'Python 自动化不可用，已回退到 PowerShell 点击器并完成填入。',
      pythonResult.stderr || pythonResult.stdout || '未收到 Python 详细错误信息。',
    ].filter(Boolean).join('\n\n'),
  };
}

async function testConfirmPoint() {
  const config = loadClickerConfig();
  if (!config.enabled) {
    return { ok: false, message: '请先开启真实点击器。' };
  }
  if (!config.confirmPoint) {
    return { ok: false, message: '请先采集确认按钮坐标。' };
  }

  return runRealClicker(config, {
    finding: '',
    conclusion: '',
    __testConfirmOnly: true,
  });
}

app.whenReady().then(() => {
  ipcMain.handle('clipboard:write', (_event, text) => {
    clipboard.writeText(text || '');
    return { ok: true };
  });

  ipcMain.handle('templates:list', async (_event, payload) => queryTemplates(payload));

  ipcMain.handle('templates:search', async (_event, payload) => queryTemplates(payload));

  ipcMain.handle('report:generate', async (_event, payload) => generateReportFromDeepSeek(payload));

  ipcMain.handle('xfyun:create-connection', () => createXfyunConnection());
  ipcMain.handle('xfyun:debug-log:append', (_event, entry) => appendXfyunDebugLog(entry));
  ipcMain.handle('xfyun:debug-log:clear', () => clearXfyunDebugLog());

  ipcMain.handle('window:minimize-to-floating', () => minimizeMainToFloating());

  ipcMain.handle('window:restore-from-floating', () => restoreMainFromFloating());

  ipcMain.handle('window:move-floating', (_event, payload) => moveFloatingWindow(payload?.deltaX || 0, payload?.deltaY || 0));

  ipcMain.handle('window:open-hospital-mock', () => {
    createHospitalMockWindow();
    return { ok: true };
  });

  ipcMain.handle('window:open-native-hospital-mock', () => {
    return runPythonDetached(path.join(__dirname, '../scripts/native_hospital_mock.py'), []);
  });

  ipcMain.handle('window:open-clicker-settings', () => {
    createClickerSettingsWindow();
    return { ok: true };
  });

  ipcMain.handle('clicker-config:load', () => ({
    ok: true,
    config: loadClickerConfig(),
    path: clickerConfigPath,
  }));

  ipcMain.handle('clicker-config:save', (_event, config) => ({
    ok: true,
    config: saveClickerConfig(config),
    path: clickerConfigPath,
  }));

  ipcMain.handle('clicker-profiles:list', () => {
    const store = loadClickerProfiles();
    return {
      ok: true,
      activeProfileName: store.activeProfileName,
      profiles: Object.keys(store.profiles),
    };
  });

  ipcMain.handle('clicker-profiles:save', (_event, payload) => ({
    ok: true,
    ...saveClickerProfile(payload?.profileName, payload?.config),
  }));

  ipcMain.handle('clicker-profiles:select', (_event, profileName) => ({
    ok: true,
    ...selectClickerProfile(profileName),
  }));

  ipcMain.handle('clicker:capture-mouse-position', async () => {
    const config = loadClickerConfig();
    const point = screen.getCursorScreenPoint();

    if (config.coordinateMode === 'window-relative') {
      return { ok: true, point: await buildCapturedPoint(config, point) };
    }

    return {
      ok: true,
      point: {
        x: point.x,
        y: point.y,
        recordedWindowLeft: 0,
        recordedWindowTop: 0,
        recordedScreenX: point.x,
        recordedScreenY: point.y,
      },
    };
  });

  ipcMain.handle('clicker:bind-window-from-cursor', () => bindWindowFromCursor());

  ipcMain.handle('clicker:detect-window', async (_event, config) => detectTargetWindow(config));

  ipcMain.handle('clicker:test-confirm-point', async () => testConfirmPoint());

  ipcMain.handle('clicker:paste-report', async (_event, payload) => {
    const config = loadClickerConfig();

    if (config.enabled) {
      return runRealClicker(config, payload);
    }

    clipboard.writeText(`${payload.finding || ''}\n\n${payload.conclusion || ''}`);

    if (hospitalMockWindow && !hospitalMockWindow.isDestroyed()) {
      hospitalMockWindow.focus();
    }

    return {
      ok: true,
      message: 'v1.0 当前为点击器占位实现：已将检查所见和检查结论写入剪贴板，并聚焦医院系统测试窗口。',
    };
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
