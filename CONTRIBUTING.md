# 贡献指南 / Contributing Guide

感谢你对 **镜队（jimeng-queue）** 的关注！无论是适配即梦前端 DOM 变更、修复 Bug、优化交互体验，还是补充测试用例与文档，我们都非常欢迎。

## 开发环境准备

本项目刻意保持 **零第三方构建依赖**（仅需 Node.js `>= 18`）：

```bash
git clone https://github.com/runrab/jimeng-queue.git
cd jimeng-queue
npm run verify
```

### 在浏览器中实时调试

1. 打开 `chrome://extensions/`，开启「开发者模式」。
2. 点击 **「加载已解压的扩展程序」**，选择本仓库的 `extension/` 目录。
3. 打开即梦生成页或画布页。直接编辑 `extension/` 下的源码后，插件会在页面空闲时自动检测文件哈希变化并原地热重载，无需手动刷新网页。

## 开发与测试命令

```bash
npm run check                  # 静态语法、manifest 完整性、版本同步与隐私路径检查
npm test                       # 运行全部 12 套自动化回归测试
node scripts/test.mjs canvas   # 按名称过滤运行单个测试套件
npm run pack                   # 打包发布用 zip 到 dist/ 并输出 SHA-256
npm run verify                 # 依次执行 check + test + pack（提交 PR 前请确保通过）
```

如需运行基于 Playwright + 真实 Chromium 的端到端测试（需本机已安装 Python 3 与 `playwright`）：

```bash
python3 tests/smoke.py
```

## 必须遵守的核心工程约束

提交代码前请务必确认没有破坏以下项目红线：

1. **0 积分防扣费不变量**：所有自动提交路径（`submit`、`startAuto`、`runShot`、`canvas.submitNode`）在 `jimeng !== false` 场景下必须经过 `guard.js` 的 0 积分开关 + 实付 `0` 积分报价强校验；`allowPaidFill` 仅限「一键填写（fillOnly）」，绝不允许绕过提交扣费拦截。
2. **零敏感数据持久化不变量**：`progress.js` 与 `audit.js` 绝不持久化原始提示词正文或图片二进制字节（仅可保存长度与摘要哈希）。
3. **无隐私/本机路径残留**：请勿在代码、注释、示例或测试夹具中提交本机绝对路径（如 `/Users/...`、`C:\Users\...`）、私人剧目素材或账号凭证。
4. **版本号同步**：如变更版本号，需保持 `package.json`、`extension/manifest.json`、`extension/queue.js` 与 `extension/bridge.js` 版本一致（`npm run check` 会自动校验）。

## 提交规范

- 推荐使用 Conventional Commits 风格提交信息，例如：`feat:`、`fix:`、`perf:`、`docs:`、`test:`、`chore:`。
- 每个 PR 尽量聚焦单一主题，并附带可复现的单元测试或回归测试。
