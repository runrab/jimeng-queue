# Agent Bridge API 参考 (`window.jingdui`)

镜队（jimeng-queue）通过 `extension/bridge.js` 在即梦页面的 **MAIN World** 注入并发安全的 `window.jingdui` 对象，供 AI Agent（Chrome DevTools MCP、CDP、Playwright）或开发者控制台（DevTools Console）检查状态、编排镜头、操作画布与导出审计台账。

> **安全不变量**：通过 `window.jingdui` 触发的任何生成提交（`submit` / `startAuto` / `runShot` / `canvas.submitNode`）依然强制执行 `guard.js` 的 **0 积分强校验**；`allowPaidFill` 仅允许用于填写（`fillOnly`），禁止自动提交扣费。

---

## 目录

- [就绪检测与全景快照](#就绪检测与全景快照)
- [默认参数与 0 积分校验](#默认参数与-0-积分校验)
- [队列与原子化执行](#队列与原子化执行)
- [画布专用 API (`window.jingdui.canvas.*`)](#画布专用-api-windowjingduicanvas)
- [补拍插队、调序与素材库](#补拍插队调序与素材库)
- [自动下载与项目保存目录](#自动下载与项目保存目录)
- [审计台账与自动对账](#审计台账与自动对账)
- [结构化错误码](#结构化错误码)

---

## 就绪检测与全景快照

```js
window.jingdui.version                      // 当前扩展版本号（如 '2.3.1'）
window.jingdui.isReady()                    // 同步检查面板是否已挂载就绪（不抛异常）
await window.jingdui.waitReady(15000)       // 等待面板挂载与 RPC 通道就绪，返回 { ready, status }
await window.jingdui.snapshot()             // 单次调用获取全景快照（场景/0积分/预设/队列/画布节点/审计/异常/建议动作）
await window.jingdui.capabilities()         // 返回机器可读的按分组指令能力清单
window.jingdui.help()                       // 返回指令帮助对象
await window.jingdui.status()               // 查看场景、默认配置、队列进度、每镜提交时间与按钮状态
await window.jingdui.diagnose()             // 诊断当前生成页或画布页 DOM 状态
await window.jingdui.dismissModal(false)    // 程序化关闭页内确认弹窗，避免阻塞自动化流程
```

---

## 默认参数与 0 积分校验

```js
await window.jingdui.getPreset()            // 读取当前默认参数与自动下载配置

await window.jingdui.setPreset({
  autoZeroFix: true,                        // 提交前自动切换为 0 积分搭配并勾选畅用
  autoDownload: true,                       // 生成后自动无水印下载
  autoBindMentions: true,                   // 提示词中的 @ 自动转为真实素材图引用
  allowPaidFill: false,                     // 付费积分仅填写（不拦截一键填写，禁止自动提交）
  mediaType: 'video',                       // 'video' | 'image'
  freeModel: 'auto_free',                   // 'auto_free' | 'fast' | 'mini' | 'keep'
  refMode: 'auto',                          // 'auto' | 'first_last' | 'omni' | 'keep'
  ratio: '9:16',                            // 'keep' | '16:9' | '9:16' | '4:3' | '3:4' | '1:1' | '21:9'
  resolution: 'auto_free',                  // 'auto_free' | '720P' | 'keep'
  duration: '10s',                          // 'keep' | '4s' | '5s' | '6s' | '7s' | '8s' | '10s' | '12s' | '15s'
  onGenFail: 'retry_skip',                  // 'retry_skip' | 'skip' | 'stop'
  canvasNodeStrategy: 'auto'                // 'auto' | 'reuse_blank' | 'always_new'
})

await window.jingdui.ensureZeroCredit()     // 立即检查当前页面并切换为 0 积分搭配
```

---

## 队列与原子化执行

```js
// 载入镜头列表（适用于无本地目录授权时的纯 Agent 注入）
await window.jingdui.loadShots([
  {
    name: 'S01',
    prompt: '参考图绑定：@01_ENV01-场景.png 镜头缓慢推进…',
    images: [{ name: '01_ENV01-场景.png', base64: '...' }]
  }
], 'EP001')

await window.jingdui.selectStart('S01')     // 切换起始镜头
await window.jingdui.fill()                 // 一键填写当前镜（不提交）
await window.jingdui.clear()                // 一键清空当前输入区
await window.jingdui.submit()               // 一键提交当前镜（强制 0 积分校验并记录提交时间）
await window.jingdui.startAuto()            // 立即开启自动队列
await window.jingdui.stop()                 // 暂停队列
await window.jingdui.retryFailedShots({ autoStart: false }) // 重置所有失败镜头为待跑状态

// 一站式原子执行：选中/注入 -> 填图与自动 @ -> 可选提交 -> 可选等待完成并自动下载
await window.jingdui.runShot('S05', { mode: 'complete' })

// 等待原语
await window.jingdui.waitForIdle({ timeoutMs: 600000 })
await window.jingdui.waitForShot('S05')     // 支持镜头名 / auditId / nodeId

// 单次 RPC 顺序执行多条指令（支持 canvas.* 点语法）
await window.jingdui.batch([
  { cmd: 'setPreset', args: { ratio: '9:16' } },
  { cmd: 'canvas.create', args: { mediaType: 'video', refMode: 'first_last' } }
])
```

---

## 画布专用 API (`window.jingdui.canvas.*`)

仅在即梦无限画布页面（`/ai-tool/ai-canvas/<projectId>`）可用：

```js
await window.jingdui.canvas.list()          // 列出画布全部视频/图片节点与状态统计
await window.jingdui.canvas.inspect()       // 读取当前选中画布节点表单与 0 积分状态
await window.jingdui.canvas.fitView()       // 自适应缩放居中展示画布全部节点
await window.jingdui.canvas.togglePanel(true) // 展开或收起「画布工作台」抽屉

await window.jingdui.canvas.create({
  mediaType: 'video',
  refMode: 'first_last',
  ensureZero: true
})

await window.jingdui.canvas.select('latest') // 支持 nodeId / 索引 / 标题关键词 / 'latest' | 'blank' | 'ready'

// 一键批量上传全部素材图到画布面板或指定节点
await window.jingdui.canvas.uploadAllMaterials({
  source: 'all',                            // 'all' | 'library' | 'folder' | 'shot'（也支持直接传 images / materials）
  target: 'board',                          // 'auto' | 'board' | 'node'（超 12 张可传 splitNodes: true 自动拆分）
  batchSize: 4
})

// 批量铺镜与空白节点队列
await window.jingdui.canvas.stageShots({ count: 5 }) // 批量新建独立节点并填好图与 @（不提交）
await window.jingdui.canvas.queueBlanks()            // 将画布上已铺好的空白节点直接载入队列
await window.jingdui.canvas.clearQueue()             // 清除已持久化的画布队列缓存

// 单节点编辑、复制、续镜、提交与巡检
await window.jingdui.canvas.updateNode('node_id', { prompt: '...', ratio: '9:16', ensureZero: true })
await window.jingdui.canvas.cloneNode('node_id')     // 复制已有节点（失败重做 / 再做一版）
await window.jingdui.canvas.chainFromNode('node_id', { prompt: '后续动作…' }) // 抽尾帧/图片作首帧续接新视频节点
await window.jingdui.canvas.fillNode({ nodeId: '...', name: 'S05', prompt: '...', images: [...], submit: true, wait: true })
await window.jingdui.canvas.submitNode('node_id', { wait: true, download: true })
await window.jingdui.canvas.clearNode()              // 安全清空当前或指定空白节点
await window.jingdui.canvas.fixAllBlanks()           // 巡检并校准所有空白节点的 0 积分搭配
await window.jingdui.canvas.waitNode('node_id', { download: true })

// 画布批量无水印下载
await window.jingdui.canvas.downloadNode('ready')
await window.jingdui.canvas.downloadAllReady({ skipDownloaded: true })
```

---

## 补拍插队、调序与素材库

```js
await window.jingdui.listAssetLibrary()     // 查询已绑定素材库与当前目录的所有参考图文件名

// 直接插队补拍镜头到当前队列（不破坏原目录，默认允许付费积分仅填写）
await window.jingdui.insertShot({
  name: 'S05_补4s',
  duration: '4s',
  ratio: '9:16',
  materials: ['01_ENV01-咖啡馆窗边.png', 'CH01'],
  prompt: '参考图绑定：@01_ENV01-咖啡馆窗边.png；@CH01\n【0-4秒】...'
}, { position: 'current', select: true, allowPaidFill: true })

await window.jingdui.moveShot('S05_补4s', 'top')          // 'up' | 'down' | 'top' | 'bottom' | 'current' | 索引
await window.jingdui.reorderShots(['S08_补5s', 'S05_补4s']) // 批量重排队列顺序
await window.jingdui.removeInserted()                      // 清空插队镜头，恢复原目录队列

// 补拍速填抽屉控制
await window.jingdui.stagePatch(patchOrText, { loadQueue: false })
await window.jingdui.fillPatch(patchOrText)                // 仅填入（上传素材 + 设置时长 + 自动 @），绝不自动提交
await window.jingdui.getPatch()
await window.jingdui.clearPatch()
```

---

## 自动下载与项目保存目录

```js
await window.jingdui.setAutoDownload(true)       // 实时开启/关闭生成后自动下载（运行中可切换）
await window.jingdui.downloadShot('S01')         // 手动下载指定镜头或审计记录（如 'S01' / 'G0006'）
await window.jingdui.retryFailedDownloads()      // 批量重试所有下载失败的已出片记录
await window.jingdui.getSaveDirectory()          // 查询已绑定的本地项目保存目录状态
await window.jingdui.clearSaveDirectory()        // 解除项目目录绑定，恢复默认 下载/镜队/ 目录
```

---

## 审计台账与自动对账

```js
await window.jingdui.audit({ limit: 50 })        // 查询持久化审计日志与提交时间台账
await window.jingdui.reconcileAudit()            // 扫描当前页面已生成结果，自动对账修复历史「排队中」记录
await window.jingdui.setAuditStatus('S26', 'done') // 手动修改记录状态：'done' | 'requeue' | 'failed' | 'delete'
await window.jingdui.exportAudit('csv')          // 导出提交时间台账：'csv' | 'json' | 'text'
```

---

## 结构化错误码

RPC 失败时返回结构化错误码，便于 Agent 决策与恢复：

| 错误码 | 含义 |
| --- | --- |
| `ZERO_COST_BLOCKED` | 未通过 0 积分开关或实付 0 积分报价校验，安全拦截提交 |
| `WRONG_SURFACE` | 当前页面不支持该指令（例如在标准生成页调用 `canvas.*`） |
| `BUSY` | 队列、清空或后台监听正在执行，当前操作冲突 |
| `TIMEOUT` | 等待面板就绪、RPC 响应或镜头出片超时 |
| `NOT_FOUND` | 指定的镜头、画布节点、审计记录或素材不存在 |
