const { DatabaseSync } = require('node:sqlite');

const DB_PATH = require('path').resolve(__dirname, '../data/ultrasonic-agent.db');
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

const DEEPSEEK_API_URLS = getDeepSeekApiUrls();
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

const doctorSpeech = {
  templateName: '甲状腺实性结节',
  reportText:
    '右侧甲状腺下极见低回声结节，大小约5乘3毫米，纵横比小于一，边界清，形态规则，内部回声尚均匀，未见明显强回声，彩色多普勒未见明显血流信号。诊断考虑右侧甲状腺实性结节，C-TIRADS三类。',
};

function normalizeText(text) {
  return (text || '').replace(/\s+/g, '').trim();
}

function findTemplateByFullName(db, templateName) {
  const normalized = normalizeText(templateName);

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
    .get(normalized);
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
  console.log(`\n正在请求 DeepSeek：${apiUrl}`);

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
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

  for (const apiUrl of DEEPSEEK_API_URLS) {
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

async function main() {
  const db = new DatabaseSync(DB_PATH);

  try {
    console.log(`步骤 1：医生报模板全称\n${doctorSpeech.templateName}`);

    const template = findTemplateByFullName(db, doctorSpeech.templateName);

    if (!template) {
      throw new Error(`数据库未匹配到模板：${doctorSpeech.templateName}`);
    }

    console.log(`\n步骤 2：数据库精确匹配模板\n${JSON.stringify({
      sourceTemplateId: template.sourceTemplateId,
      displayName: template.displayName,
      templateType: template.templateType,
      needsReview: template.needsReview,
    }, null, 2)}`);

    console.log(`\n步骤 3：医生开始说检查所见和检查结论\n${doctorSpeech.reportText}`);

    const promptPayload = buildPromptPayload(template, doctorSpeech.reportText);

    console.log(`\n步骤 4：发送给 DeepSeek 的核心输入\n${JSON.stringify(promptPayload, null, 2)}`);

    const modelResult = await callDeepSeek(promptPayload);

    console.log(`\n步骤 5：DeepSeek 返回 JSON\n${JSON.stringify(modelResult, null, 2)}`);

    console.log('\n步骤 6：程序拼成最终可审核报告');
    console.log('【超声所见】');
    console.log(modelResult.finding);
    console.log('\n【超声诊断】');
    console.log(modelResult.conclusion);

    if (modelResult.warnings.length > 0) {
      console.log('\n【提示】');
      for (const warning of modelResult.warnings) {
        console.log(`- ${warning}`);
      }
    }
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
