# 安全与隐私说明 / Security & Privacy Policy

## 隐私与本地运行承诺

**镜队（jimeng-queue）** 是一款 100% 本地运行的 Chrome 扩展：

- **无远程服务器与遥测**：扩展不包含任何统计分析、埋点上报或第三方中转接口，不会向即梦官方域之外的任何地址发送数据。
- **不存储提示词原文与图片字节**：本地断点进度（`chrome.storage.local`）与审计台账（`audit.js`）仅记录镜头名称、时间戳、耗时、参考图文件名与提示词长度/哈希摘要，**绝不持久化提示词原文或图片内容**。
- **隔离目录授权**：通过 File System Access API 获取的目录句柄仅保存在扩展独立源的 IndexedDB 中（`extension/directory.js`），宿主网页无法直接访问。
- **0 积分防扣费守卫**：所有自动队列与一键提交路径强制经过 `guard.js` 校验「0积分畅用」开启且实付价格明确为 `0` 积分；即使在付费积分仅填写模式下，也严禁自动点击生成按钮。

## 权限清单说明 (`extension/manifest.json`)

| 权限 | 用途说明 |
| --- | --- |
| `storage` | 在 `chrome.storage.local` 中保存默认参数配置、自动下载开关、断点进度与审计台账。 |
| `scripting` | 仅用于扩展更新/本地热重载后原地重注入已打开的即梦标签页，以及检测标签页是否正在运行队列避免误中断。 |
| `downloads` | 通过后台 Service Worker 执行 `chrome.downloads.download()`，绕开 Chrome 单页连续多次下载拦截并验证下载完成状态。 |
| `host_permissions` (`jimeng.jianying.com` 及即梦/字节媒体 CDN 域) | 仅用于在用户主动绑定「项目保存目录」时，由后台 Service Worker 拉取已生成的无水印视频/图片流并直接写入用户授权的本地项目文件夹；以及在即梦页面注入扩展面板。 |

## 漏洞反馈

如果你发现安全隐患（例如跨站注入风险、权限越界、绕过 0 积分扣费保护或下载路径遍历问题），请**不要直接公开披露利用细节**，建议通过以下方式联系维护者：

1. 使用 GitHub 仓库的 **Security Advisories（Private Vulnerability Reporting）** 私密提交；
2. 若未开启私密通道，可创建最小化描述的 Issue 说明涉及模块并请求私下沟通。

我们会在核实后尽快修复并发布安全更新。
