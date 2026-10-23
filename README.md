# Ultrasonic Agent · 超声报告桌面助手

把口述记录、报告模板、结构化生成和桌面录入连接成可审核的工作流。

**Electron · React · TypeScript · SQLite · Python UI Automation**

[![CI](https://github.com/casset23/ultrasonic-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/casset23/ultrasonic-agent/actions/workflows/ci.yml)

## 项目场景

桌面报告录入需要反复选模板、整理口述和复制填写。本项目围绕“选模板 → 口述 → 草稿 → 人工审核 → 写入”组织交互，将模型结果约束为检查所见和检查结论。

这是软件工程原型。仓库提供合成模板和模拟窗口；生成内容须由医生审核，不作为自动诊断结论。真实业务系统需要单独校准窗口、控件和坐标。

```mermaid
flowchart LR
  A[语音或手动输入] --> B[模板匹配 / SQLite]
  B --> C[口述 + 模板]
  C --> D[DeepSeek JSON 草稿]
  D --> E[字段检查 / 人工编辑]
  E --> F[模拟窗口 / Windows 自动化]
```

| 能力 | 阅读入口 | 当前边界 |
| --- | --- | --- |
| 模板分类、别名与质量标记 | `scripts/import-ultrasound-templates-to-sqlite.cjs` | 公开模板为合成数据 |
| 实时识别接入 | `src/core/xfyunRealtimeAsr.ts` | 需要讯飞服务和麦克风权限 |
| 模型调用和输出检查 | `electron/main.cjs` | DeepSeek 接入、JSON 解析和结果校验 |
| 无外部模型的前端预览 | `src/core/modelService.ts` | 本地规则模拟，不代表真实模型效果 |
| 窗口绑定和录入 | `scripts/pywinauto_backend.py`、`scripts/pyautogui_backend.py` | Windows 控件定位与坐标路径 |
| 浮窗和模拟窗口 | `src/App.tsx`、`src/components/HospitalMockPage.tsx` | 用于检查交互，不包含医院系统 |

## 本地运行

需要 Node.js 22.16+（`node:sqlite`），推荐 Node 24 LTS。

```bash
npm ci
node scripts/import-ultrasound-templates-to-sqlite.cjs
npm run dev
```

只预览页面可运行 `npx vite --host 127.0.0.1`。Electron IPC 和真实桌面能力需要桌面应用。

`.env.example` 为变量清单；程序通过 `process.env` 读取配置，不自动加载此文件。PowerShell 示例：

```powershell
$env:DEEPSEEK_API_KEY = "你的本地密钥"
$env:XFYUN_APP_ID = "你的AppID"
$env:XFYUN_API_KEY = "你的APIKey"
$env:XFYUN_API_SECRET = "你的APISecret"
npm run dev
```

可选：`DEEPSEEK_API_URL`、`DEEPSEEK_MODEL`、`ULTRASONIC_PYTHON`。讯飞配置首次运行时保存到本地 `data/xfyun-config.json`；已有文件时需要同步检查文件中的配置。该文件已忽略。

Windows 自动化还需 `python -m pip install -r requirements-clicker.txt`。先在模拟窗口检查绑定与填写；默认关闭自动确认，保留人工审核。

## 验证

```bash
npm run build
node scripts/check-demo.cjs
```

第二条命令在临时 SQLite 中检查合成模板的入库数量、唯一性和模板 ID，不调用外部服务或操作真实桌面。CI 执行同样检查。

本次发布已验证 TypeScript、生产构建和合成模板入库；真实 ASR、付费模型效果、目标系统录入和临床可用性未完成验证。仓库不提供医院模板库、患者资料、运行数据库和本机窗口坐标。

推荐阅读：`src/App.tsx` → `electron/preload.cjs` → `electron/main.cjs` → `scripts/clicker_runtime.py`。

后续重点：拆分主进程模型与模板逻辑，补充输出失败用例和跨窗口录入回归。本项目不提供未实测的准确率或效率提升数字。
