# Changelog

All notable changes to **镜队 (jimeng-queue)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.3.1] - 2026-12-18

### Added
- 新增多尺寸矢量扩展图标（`extension/icons/icon{16,32,48,128}.png`）与源文件 `assets/logo.svg`，并在 `manifest.json` 中配置 `icons`、`action.default_icon` 与 `homepage_url`。
- 新增零依赖构建与验证脚本：`scripts/check.mjs`（语法、manifest 资产完整性、版本一致性与隐私卫生检查）、`scripts/test.mjs`（12 套回归测试统一运行器）、`scripts/pack.mjs`（跨平台发布包生成与 SHA-256 校验）。
- 新增开源社区基础文件：`LICENSE`（MIT）、`CHANGELOG.md`、`CONTRIBUTING.md`、`SECURITY.md`、`.editorconfig`、`docs/agent-api.md`、`examples/demo-episode/` 示例分集目录以及 GitHub Actions CI/Release 工作流与 Issue/PR 模板。

### Changed
- 优化 `worker.js` 热重载检测（`dev-check`）：仅在本地扩展文件哈希实际变动时才向即梦标签页检查运行态，避免闲置轮询期间重复执行 `chrome.scripting.executeScript`。
- 优化 `queue.js` 版本号读取与热重载轮询：运行时优先读取 `manifest.json` 版本号；检测到打包/商店安装（存在 `update_url`）时自动跳过本地磁盘轮询，并将开发态轮询间隔调整为 4 秒（切回焦点时依然即时检测）。
- 重写并精简 `README.md`（中文主文档 + 英文简介），将完整的 `window.jingdui` Agent API 文档拆分至 `docs/agent-api.md`。
- 统一规范界面与文档中的「付费积分仅填写」文案，并彻底脱敏清理所有示例与测试夹具中的本机路径与私人剧目名称。

## [2.3.0] - 2026-12-17

### Added
- 初始开源版本发布，支持即梦标准生成页（`/ai-tool/generate`）与无限画布（`/ai-tool/ai-canvas/<projectId>`）双模式批量队列。
- 内置默认参数配置与提交前自动 0 积分搭配引擎、防误扣费强校验守卫（`guard.js`）。
- 内置扩展后台 `chrome.downloads` 无水印自动下载引擎与 File System Access API 项目目录直存（自动按 `episodes/EPxxx/videos/` 归档并递增 `_v002`）。
- 支持提示词中 `@文件名` / `@角色编号` / `@图1` / `@首帧` 自动转换为即梦原生 Tiptap / Canvas 素材引用芯片。
- 支持画布工作台（批量建点、传全部素材、铺镜到画布、空白入队、尾帧续镜、重做、全检 0 分与批量下载）。
- 支持补拍插队、拖拽调序、拖出面板即一键填写、24 小时跨夜防休眠长航、关机重启自动对账、连续失败熔断与 `window.jingdui` 主世界 Agent Bridge。
- 配套 12 套自动化单元测试/集成测试及 Playwright 真实 Chromium 冒烟测试。
