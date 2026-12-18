<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="镜队 Logo" />

# 镜队 · Jimeng Queue

**即梦（Jimeng）批量视频/图片生成队列 Chrome 扩展（Manifest V3）**

[![CI](https://github.com/runrab/jimeng-queue/actions/workflows/ci.yml/badge.svg)](https://github.com/runrab/jimeng-queue/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/runrab/jimeng-queue?color=46d3a8)](https://github.com/runrab/jimeng-queue/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg)](extension/manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-brightgreen.svg)](package.json)

</div>

> **English Overview** — **Jimeng Queue (镜队)** is an open-source, zero-dependency Chrome Extension (MV3) for [Jimeng (jimeng.jianying.com)](https://jimeng.jianying.com) that automates serial batch video/image generation on both the **Standard Generate page** and **AI Canvas**. It features strict **0-credit auto-configuration & billing guard**, **watermark-free auto-download** (bypassing Chrome's consecutive-download blocker, with optional direct-to-project File System Access writes), **24-hour overnight resilience**, **native `@material` chip binding**, **audit logging**, and a **Main-World Agent API (`window.jingdui`)**. Everything runs 100% locally in your browser with no API keys or external servers.

---

## 核心特性

| 模块 | 核心能力 |
| --- | --- |
| **双模式支持** | 同时原生适配即梦 **标准生成页（`/ai-tool/generate`）** 与 **无限画布（`/ai-tool/ai-canvas/<projectId>`）**，支持视频与图片双创作模式。 |
| **0 积分防扣费守卫** | 提交前自动切换创作类型、免积分模型（`Seedance 2.0 Fast` / `mini`）、`720P` 与 `1个` 并开启「0积分畅用」，通过强校验确认实付为明确 `0` 积分后才允许提交；权益不足时立即暂停绝不误扣费。 |
| **无水印自动下载** | 走扩展后台 `chrome.downloads` 引擎彻底解决 Chrome 连续第 2 次自动下载被拦截的问题；支持解析官方无水印原片、失败自动重试，并可绑定本地项目目录直接写入 `episodes/EPxxx/videos/`（同名自动递增 `_v002` 不覆盖旧片）。 |
| **原生 `@素材图` 自动绑定** | 自动将提示词中的 `@文件名.png`、`@文件名`、`@CH01`、`@林夏`、`@图1`、`@首帧`/`@尾帧` 转为即梦 Tiptap / Canvas 真实素材引用芯片，避免纯文本 `@` 失效。 |
| **画布工作台** | 面板内建独立画布工作台：一键新建视频/图片节点、批量上传素材、批量铺镜到画布、`空白入队`、尾帧续镜 / 图生视频、节点重做、全检 0 积分与一键批量下载全部已出片节点。 |
| **24h 跨夜长航与自愈** | 自动唤醒折叠工具栏、申请 `Screen Wake Lock` 防系统休眠、唤醒宽限续跑、单镜最长 24 小时排队容错、生成失败自动重试/跳过与连续 3 镜失败熔断保护、关机重启后开机自动对账。 |
| **补拍插队与调序** | 支持粘贴大模型输出的 JSON / Markdown / 提示词无损插队到当前队列、列表内拖拽调序、拖出面板即一键填写；提供「付费积分仅填写」模式（仅自动传图与 `@`，绝不自动提交扣费）。 |
| **审计台账与 Agent 桥接** | 持久化记录每镜精确提交时间、受理/生成耗时、下载结果并支持 CSV/JSON/文本导出（绝不持久化提示词原文或图片字节）；向主世界暴露 `window.jingdui` 并发安全 RPC，方便 AI Agent / Playwright / DevTools 编排调试。 |

---

## 快速安装

本扩展为纯静态 Manifest V3 扩展，无需 API 密钥、无需后端服务。

### 方式一：下载 Release 压缩包（推荐）

1. 前往 [Releases 页面](https://github.com/runrab/jimeng-queue/releases) 下载最新版本的 `jimeng-queue-v*.zip` 并解压到本地任意目录。
2. 在 Chrome / Edge / Arc 浏览器地址栏打开 `chrome://extensions/`，开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择刚刚解压出的文件夹（包含 `manifest.json` 的目录）。
4. 打开 [即梦生成页](https://jimeng.jianying.com/ai-tool/generate) 或任意即梦画布页，右侧将自动浮现 **镜队** 控制面板（也可点击浏览器工具栏扩展图标展开/收起）。

### 方式二：从源码安装

```bash
git clone https://github.com/runrab/jimeng-queue.git
cd jimeng-queue
```

在 `chrome://extensions/` 中点击 **「加载已解压的扩展程序」**，直接选择仓库中的 `extension/` 目录即可（开发模式下修改本地文件后会在空闲时自动热更新，无需刷新即梦页面）。

---

## 快速上手

### 1. 准备分集目录

将每镜的参考图与提示词按如下结构存放（可直接选用仓库自带的 [`examples/demo-episode/`](examples/demo-episode/) 立即体验）：

```text
EP001/
├── S01/
│   ├── 01_first_frame.png           # 首帧（带数字前缀或含 首帧/first 排在前）
│   ├── 02_last_frame.png            # 尾帧（含 尾帧/last 排在后）
│   └── prompt.txt                   # UTF-8 编码提示词
└── S02/
    ├── 01_ENV01-咖啡馆窗边.png
    ├── 02_CH01-林夏.png
    └── prompt.txt                   # 支持 @文件名 / @CH01 / @林夏 / @图1 自动绑定
```

- 自动忽略 `old` / `bak` / `backup` / `tmp` / `旧版` / `备份` / `废弃` / `归档` 目录与隐藏文件。
- 也支持直接选中单个镜头目录（如 `S01/`）或补拍子目录（如 `00_重抽_S05/`、`S01_1/`）。
- 按住 `Shift` 点击面板「选择文件夹」可快速切换为浏览器原生普通目录导入。

### 2. 配置默认参数与 0 积分搭配

展开面板顶部的 **「默认参数」** 抽屉，可持久化配置：

- **提交前自动切换为 0 积分搭配并勾选畅用**（默认开启）
- **提示词中的 `@` 自动转为实际素材图引用**（默认开启）
- **创作类型**（视频 / 图片）、**参考模式**（智能 1–2 图首尾帧 / 首尾帧 / 全能参考 / 保持当前）、**模型策略**、**画面比例**、**分辨率**（仅 `720P` 免积分，绝不降级至 `480P`）、**视频时长**（`4s`–`15s`）以及 **生成失败策略**（重试 1 次后跳过 / 直接跳过 / 立即暂停）。

### 3. 一键开跑与无水印自动下载

- 点击 **「选择文件夹」** 载入分集目录，可选中起始镜头后点击 **「自动队列」** 串行执行；或用 **「一键填写」/「一键提交」** 单镜控制。
- **生成后自动下载** 开关可随时开启或关闭（队列运行中亦可切换）：
  - 默认保存至浏览器下载目录 `下载/镜队/<分集名>/<镜头名>.mp4`。
  - 点击 **「选项目目录」** 绑定本地项目根目录（或 `episodes/` 目录）后，成片将通过 File System Access API 直接写入 `episodes/EPxxx/videos/`（图片写入 `images/`），同名自动递增 `_v002` 不覆盖旧版本；若写入权限失效自动无缝回落至 `chrome.downloads` 绝不丢片。

### 4. 画布工作台与补拍插队

- **画布模式**：进入 `/ai-tool/ai-canvas/<projectId>` 时自动展开 **画布工作台**，支持 `+ 视频` / `+ 图片`、`传全部素材`、`铺镜到画布`、`空白入队`、`尾帧续镜`、`重做`、`全检0分` 与 `全部下载`。
- **补拍插队与调序**：点击 **「补拍插队」** 粘贴大模型输出的 JSON / Markdown / 提示词（或直接调用 `window.jingdui.insertShot()`）即可无损插队到当前队列；点击 **「调序」** 支持拖拽重排、置顶及拖出面板松手直接一键填写。勾选 **「付费积分仅填写」** 后，「一键填写」可保留付费模型/高分辨率并自动传图与 `@`，但**绝不自动提交**（`一键提交` 与 `自动队列` 始终保留 0 积分强保护）。

---

## AI Agent 与自动化桥接 (`window.jingdui`)

扩展在页面主世界提供并发安全的 `window.jingdui` API，可供 Chrome DevTools Console、Playwright、CDP 或 AI Agent 直接调用：

```js
await window.jingdui.waitReady()                          // 等待面板与 RPC 就绪
await window.jingdui.snapshot()                           // 一键获取场景/0积分/队列/画布/审计全景快照
await window.jingdui.runShot('S05', { mode: 'complete' }) // 填图+@ -> 0积分提交 -> 等待出片 -> 无水印下载
await window.jingdui.canvas.stageShots({ count: 5 })      // 画布模式：批量铺镜到独立节点（不提交）
await window.jingdui.exportAudit('csv')                   // 导出提交时间与耗时审计台账
```

完整指令手册（包含画布 `window.jingdui.canvas.*`、批量编排 `batch()`、补拍插队、对账与结构化错误码）请查阅 **[docs/agent-api.md](docs/agent-api.md)**。

---

## 目录结构

```text
jimeng-queue/
├── extension/              # Chrome MV3 扩展本体（「加载已解压的扩展程序」直接选此目录）
│   ├── manifest.json       # MV3 清单与权限声明
│   ├── icons/              # 16 / 32 / 48 / 128px 扩展图标
│   ├── worker.js           # Service Worker：本地目录读取、后台无拦截下载、项目直存与热重载
│   ├── guard.js            # 0 积分开关/实付报价强校验与生成状态/违规拦截判定
│   ├── preset.js           # 默认参数配置、0 积分自动搭配引擎与补镜解析匹配
│   ├── canvas.js           # 无限画布驱动：节点创建/复用、首尾帧/全能参考注入与轮询
│   ├── page.js             # 标准生成页 DOM 读写、防串图清理、状态探测与轮询
│   ├── audit.js            # 持久化提交审计台账（零提示词原文泄露，支持 CSV/JSON/文本导出）
│   ├── queue.js            # 队列面板状态机、画布工作台、补拍插队、跨夜自愈与 Agent RPC
│   ├── bridge.js           # MAIN world 桥接：无水印地址解析、Tiptap/Canvas @芯片注入与 window.jingdui
│   ├── folder.js           # 分集目录与素材库递归扫描（首尾帧排序与备份目录过滤）
│   ├── directory.js        # IndexedDB 本地目录句柄持久化
│   ├── progress.js         # chrome.storage.local 跨标签进度锁与断点续传
│   ├── choose.html / js    # 独立目录授权弹窗（分集目录 / 素材库 / 项目保存目录）
│   └── queue.html / style.css
├── scripts/                # 零依赖 Node 校验、测试运行与跨平台打包脚本
├── tests/                  # 12 套自动化回归测试 + 1 套 Playwright 真实 Chromium 冒烟测试
├── examples/demo-episode/  # 可直接导入体验的最小示例分集目录
├── docs/agent-api.md       # window.jingdui 完整 Agent API 参考手册
└── assets/logo.svg         # 扩展矢量 Logo 源文件
```

关于权限用途与本地隐私保护机制的逐项透明说明，请参阅 **[SECURITY.md](SECURITY.md)**。

---

## 本地开发与测试

需要 Node.js `>= 18`（**零第三方依赖**，无需 `npm install`）：

```bash
# 运行全部静态检查（语法、manifest 完整性、版本一致性、隐私路径卫生检查）
npm run check

# 运行全部 12 套自动化回归测试
npm test

# 按关键字筛选运行单个测试套件，例如：
node scripts/test.mjs canvas

# 打包发布用扩展 zip（输出至 dist/jimeng-queue-v<version>.zip 并校验 SHA-256）
npm run pack

# 一键执行全量校验 + 测试 + 打包
npm run verify
```

如需运行基于 Playwright + 真实 Chromium 的端到端冒烟测试：

```bash
python3 tests/smoke.py
```

---

## 免责声明

- 本项目为独立开源的效率辅助工具，与即梦、剪映或字节跳动无任何官方关联或隶属关系。
- 插件所有操作均在用户本地浏览器中触发，不收集、不上传任何账号信息、提示词或素材文件。
- 请遵守目标平台的服务条款与社区规范，合理合规使用本工具；因平台前端改版或个人不当使用造成的风险由使用者自行承担。

---

## 贡献与开源协议

欢迎提交 Issue 或 Pull Request！参与前请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CHANGELOG.md](CHANGELOG.md)。

本项目基于 **[MIT License](LICENSE)** 开源。
