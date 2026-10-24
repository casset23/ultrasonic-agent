![Ultrasonic Agent](docs/images/cover.svg)

# Ultrasonic Agent · 超声报告桌面助手

将模板选择、口述整理、结构化草稿、人工审核与 Windows 桌面录入连接起来的 Electron 应用原型。

[![CI](https://github.com/casset23/ultrasonic-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/casset23/ultrasonic-agent/actions/workflows/ci.yml)
![Electron](https://img.shields.io/badge/Electron-React-7898ad?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-SQLite-697c8e?style=flat-square)

[界面演示](#界面与使用流程) · [快速开始](#快速开始) · [工程设计](#几个具体的工程取舍) · [验证](#测试与验证) · [源码导览](#源码导览)

## 项目解决什么问题

报告录入包含模板查找、口述整理、字段补充和重复填写。一次模型调用只能覆盖其中一环。本项目把整个操作过程组织为可见的状态，让使用者能在写入前检查草稿，并在目标系统变化时调整自动化配置。

- **模板先行**：分类、别名和模板字段约束生成输入，SQLite 保存模板与来源标识。
- **结构化草稿**：输出包含字段、检查所见、检查结论、缺失项和警告，保留人工编辑入口。
- **语音与桌面衔接**：讯飞实时转写接入、浮窗和录音交互、窗口绑定及两种 Windows 自动化后端。
- **可离线查看**：浏览器规则预览与合成模板帮助复现界面；真实 ASR、模型调用和桌面写入由 Electron 端完成。

这是软件工程原型。公开数据均为合成示例，生成内容须由医生审核；本仓库没有临床有效性验证。

## 界面与使用流程

![合成口述生成可编辑草稿的实际浏览器截图](docs/images/report-preview.png)

上图来自本项目实际运行的浏览器规则预览。输入为合成口述，未调用真实 ASR 或付费模型，未连接医院系统。未明确提供的分类保留为“待医生补充”。

1. 选择模板，或通过名称与别名查找模板。
2. 在桌面端开始记录，完成语音转写；浏览器中可直接输入合成文字。
3. 生成结构化草稿，查看字段、缺失项与警告。
4. 人工修改所见与结论。
5. 校准并绑定模拟窗口，确认后执行写入。

浏览器复现截图：选择“甲状腺”，在口述框输入下文，再点击“模拟识别口令”。`重新生成` 是操作口令，后续文字是合成记录。

```text
重新生成，右侧甲状腺右叶见低回声结节，大小5乘3毫米，边界清晰，
内部回声均匀，未见明显血流信号。此为合成演示，分类由医生补充。
```

规则预览将尺寸转换为 `5×3mm`，分类字段保持空值并提醒补充。它只演示信息传递和审核交互，不推断诊断。

## 快速开始

使用 **Node.js 24 LTS**。模板导入脚本依赖 `node:sqlite`，需要 Node 22.16+；建议保持安装依赖与运行时的 Node 主版本一致。

```bash
git clone https://github.com/casset23/ultrasonic-agent.git
cd ultrasonic-agent
npm ci
node scripts/import-ultrasound-templates-to-sqlite.cjs
npm run dev
```

`npm run dev` 启动 Vite 和 Electron。只看浏览器预览：

```bash
npx vite --host 127.0.0.1
```

打开命令输出的地址。浏览器不提供 Electron IPC、真实窗口控制和桌面语音能力。

### 接入真实服务

`.env.example` 列出变量，应用直接读取 `process.env`，不会自动加载该文件。PowerShell 示例：

```powershell
$env:DEEPSEEK_API_KEY = "填写本地密钥"
$env:XFYUN_APP_ID = "填写AppID"
$env:XFYUN_API_KEY = "填写APIKey"
$env:XFYUN_API_SECRET = "填写APISecret"
npm run dev
```

| 配置 | 用途 | 说明 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 模型调用 | 只在本地配置 |
| `DEEPSEEK_API_URL`、`DEEPSEEK_MODEL` | 模型地址与名称 | 可覆盖源码默认值 |
| `XFYUN_*` | 实时转写 | 需要自己的服务与麦克风权限 |
| `ULTRASONIC_PYTHON` | 自动化 Python 解释器 | 多 Python 环境时指定 |

讯飞配置首次运行后保存于本地 `data/xfyun-config.json`；后续修改需同时检查该文件。运行数据库、凭据和窗口坐标均不随仓库发布。

Windows 自动化依赖：

```bash
python -m pip install -r requirements-clicker.txt
```

先使用仓库内模拟窗口检查控件绑定与坐标，再配置目标系统。自动确认默认关闭，保留人工审核。

## 数据如何流动

```mermaid
flowchart LR
  A[语音 / 手动口述] --> B[口令识别与模板选择]
  DB[(SQLite 模板)] --> B
  B --> C[模板字段 + 口述]
  C --> D[Electron 主进程模型调用]
  D --> E[结构化 JSON / 缺失项 / 警告]
  E --> F[人工审核与编辑]
  F --> G[IPC / 窗口绑定]
  G --> H[模拟窗口 / Windows 目标系统]
```

浏览器预览在生成环节使用 `modelService.ts` 中的规则实现；桌面端通过 preload 暴露的接口调用主进程。两条路径共享界面与结果结构，便于区分 UI 调试和外部服务问题。

结果对象包含以下字段，具体类型见 [types.ts](src/core/types.ts)：

```json
{
  "template_name": "模板名称",
  "fields": { "字段名": "识别值或空字符串" },
  "finding": "待审核的检查所见",
  "conclusion": "待审核的检查结论",
  "missing_fields": ["未识别的必填字段"],
  "warnings": ["需要人工处理的信息"]
}
```

## 几个具体的工程取舍

| 问题 | 当前做法 | 代价与边界 |
| --- | --- | --- |
| 模型文本难以直接填写 | 固定 JSON 结构，按模板处理字段，集中检查结果 | 结构正确仍需审核事实内容 |
| 口述与操作口令混杂 | 明确口令前缀，拦截常见否定词和叙述性表达 | 启发式规则覆盖有限，不等同于完整语义理解 |
| 目标系统界面不统一 | 控件定位与坐标自动化并存 | 系统升级、缩放和焦点变化需重新校准 |
| 密钥与界面代码混放 | 真实服务由 Electron 主进程调用 | 本地配置保护仍依赖运行环境 |
| 联调外部依赖较多 | 合成模板、规则预览、模拟窗口分层检查 | 离线预览不能证明真实模型和录入效果 |

本次增加的回归修复：

- `不要写入系统`、`先别写入系统` 等常见表达不再触发写入口令；移除了宽泛的“以写入开头就执行”兜底。
- 浏览器规则预览仅从明确的 TIRADS 标签转录分类，避免把 `5×3` 中的数字识别为分类；未提供的回声细节与分类保留待补充信息。
- 调整强回声规则的匹配顺序，避免把“未见明显强回声”截成肯定的“强回声”。
- 预览结果始终标注规则演示与人工审核提示；两类行为均有回归测试。

## 测试与验证

```bash
npm test
npm run build
```

| 检查 | 覆盖内容 | 本次结果 |
| --- | --- | --- |
| Node 单元测试 | 明确口令、常见否定、叙述误触发、分类转录与缺失项 | 6 项通过 |
| SQLite 演示检查 | 临时库入库数量、唯一性、模板来源 ID | 通过 |
| TypeScript + Vite | 类型与生产构建 | 通过 |
| 实际界面 | 合成文字生成可编辑草稿 | 浏览器预览已复现 |

[CI](https://github.com/casset23/ultrasonic-agent/actions) 执行单元测试、合成模板检查与构建。详细范围见 [验证记录](docs/VERIFICATION.md)。

真实 ASR、付费模型输出质量、目标系统录入、临床可用性尚未完成本轮验证；没有未经测量的准确率、效率或临床收益数字。

## 源码导览

| 入口 | 内容 |
| --- | --- |
| [App.tsx](src/App.tsx) | 状态流转、录音交互、生成与审核 |
| [voiceCommands.ts](src/core/voiceCommands.ts) | 操作口令与误触发防护 |
| [modelService.ts](src/core/modelService.ts) | 浏览器规则预览 |
| [xfyunRealtimeAsr.ts](src/core/xfyunRealtimeAsr.ts) | 实时转写接入 |
| [preload.cjs](electron/preload.cjs)、[main.cjs](electron/main.cjs) | IPC、模型调用、模板及桌面能力 |
| [模板导入](scripts/import-ultrasound-templates-to-sqlite.cjs) | 数据清洗与 SQLite 入库 |
| [clicker_runtime.py](scripts/clicker_runtime.py) | 自动化运行入口 |
| [tests](tests) | 无外部服务的回归测试 |

## 排障与后续工作

| 现象 | 优先检查 |
| --- | --- |
| `node:sqlite` 不可用 | Node 版本，优先使用 Node 24 LTS |
| 浏览器没有真实录音或窗口控制 | 运行 Electron，并检查服务配置和 IPC |
| 讯飞配置变化未生效 | 环境变量及本地 `data/xfyun-config.json` |
| 自动化写到错误位置 | 窗口绑定、系统缩放、控件或坐标校准 |

后续优先拆分主进程中的模板与模型逻辑，补充模型畸形输出和跨窗口焦点回归，再验证真实端到端流程。仓库未授予额外开源许可，第三方依赖遵循各自许可证。
