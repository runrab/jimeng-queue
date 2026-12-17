# 镜队 · 即梦视频队列 (v2.3.0)

独立 Chrome 扩展项目（MV3），同时支持即梦 **标准生成页（`/ai-tool/generate`）** 与 **无限画布模式（`/ai-tool/ai-canvas/<projectId>`）**，无需 API 密钥。
内置 **默认参数配置与提交前自动切换 0 积分搭配引擎**、**生成后无水印自动下载（独立可开关，彻底解决连续第二次自动下载失败）**、**画布首尾帧（首帧 / 首+尾帧）与全能参考保序上传**、**视频/图片双创作模式**、**全链路生成提交时间审计日志**、**改动免刷页实时热生效** 以及 **AI Agent 操作 / 在线调试**。

## 目录结构

```
/Users/runrab/code/project/jimeng-queue/
├── extension/          # 👈 Chrome「加载已解压的扩展程序」直接选此文件夹
│   ├── manifest.json
│   ├── worker.js       # 后台目录读取 + chrome.downloads 无拦截下载引擎 + 跨标签跑队列保护热重载 + 免刷页重注入
│   ├── guard.js        # 生成页与画布模式「0积分畅用」开关与 0 积分折扣报价强校验
│   ├── preset.js       # 默认参数配置与提交前自动切换 0 积分搭配引擎（双模式通用）
│   ├── canvas.js       # 即梦画布模式驱动：每镜新建/复用视频或图片节点、首尾帧/全能参考注入与轮询
│   ├── page.js         # 标准生成页 DOM 读写（视频/图片）、点击时刻毫秒级采集、参考图清理与轮询
│   ├── audit.js        # 持久化审计日志与每次生成提交时间台账（支持 CSV/JSON/文本导出）
│   ├── queue.js        # 队列面板状态机、默认参数抽屉、审计日志抽屉、热卸载与 Agent 响应
│   ├── bridge.js       # 主世界 window.jingdui Agent 操作、默认配置、0积分校正与审计 API
│   ├── folder.js       # 分集目录扫描（支持首帧/尾帧排序及补拍目录 00_重抽_.../S01_1 识别）
│   ├── directory.js    # IndexedDB 目录句柄持久化
│   ├── progress.js     # chrome.storage.local 提交进度断点续传与镜头提交时间记忆
│   ├── choose.html/js  # 目录授权弹窗
│   └── queue.html/style.css
├── tests/              # 10 套自动化单元、0积分自动纠偏、补拍插队/调序/小号填图、连续多镜自动下载、画布首尾帧、审计日志与热更新回归测试
└── package.json
```

## 默认参数配置与提交前自动切换 0 积分搭配

面板顶部集成可折叠的 **「默认参数 · 0积分自动搭配」** 配置区（生成页与画布模式通用，持久化保存）：

- **提交前自动切换为 0 积分搭配并勾选畅用**（默认开启）：
  每次执行「一键填写」「一键提交」或「自动队列」前，自动检查输入框下方所有选项按钮：
  1. **创作模式自动切换**：若生成页处于 `Agent 模式` 或其他模式，自动切换为目标 **视频生成** 或 **图片生成** 模式（画布模式自动新建/选中对应 **视频节点** 或 **图片节点**）。
  2. **非免积分模型自动纠偏**：若当前停留在不支持 `0积分畅用` 的模型（如 `Seedance 2.5`、`Seedance 2.0 VIP`），自动切换至支持免积分的 `即梦 Seedance 2.0 Fast`（兜底 `Seedance 2.0 mini` / 免积分图片模型）。
  3. **分辨率与生成数量自动纠偏**：仅 `720P` 支持免积分（绝不切 `480P`）；若当前为 `480P`/`1080P`/`4K` 或生成数量大于 `1个`，自动切换为 `720P（免积分）` 与 `1个`。
  4. **自动勾选「0积分畅用」**：若开关未开启则自动点击勾选，最后通过 `guard.js` 强校验实付报价必须为明确的 `0` 积分（若账号免积分权益耗尽仍非 0，立即安全暂停绝不扣费）。
  5. 所有自动切换动作均写入审计日志（`[0积分自动搭配]`）。
- **可自定义默认参数**：支持锁定或保持 **创作类型**（视频模式 / 图片模式）、**参考模式**（智能 1–2 图首尾帧 / 首尾帧 / 全能参考 / 保持当前）、**模型策略**、**画面比例**（`16:9` / `9:16` / `4:3` / `3:4` / `1:1` / `21:9`）、**分辨率**（`720P` 免积分 / 保持当前）与 **视频时长**（`4s`–`15s`），并支持开启 **「提示词中的 @ 自动转为实际素材图引用」**（默认开启：自动将提示词中的 `@文件名.png`、`@文件名`、`@图片1`/`@图1`、`@ENV07`/`@CH01C`、`@首帧`/`@尾帧` 转为即梦 Tiptap 真实的 `referenceMentionTag` 素材引用芯片，并保持 `poll`/`probeShot` 精准匹配）以及点击 **「立即校验并切换为 0 积分搭配」** 一键应用到当前页面。

## 补拍插队、人工调序与小号积分场景

针对「有几秒需要重生成 / 小号消耗积分手动微调生成」的高频工作流，提供无损插队与自动传图 `@` 绑定：

- **大模型直连插队（不破坏原目录）**：AI 大模型 / Agent 可直接调用 `window.jingdui.insertShot(shotOrList)`（或在面板「补拍插队」抽屉中一键粘贴 DeepSeek / Claude / ChatGPT 输出的 JSON / Markdown / 提示词并点「插队到当前队列」），自动将补拍镜头带 `⚡[插队]` 标识插入上方下拉框，原分集目录与进度完整保留。
- **人工自由选镜与调整顺序（`调序`）**：下拉框旁点击 **`调序`** 展开顺序列表，支持 **鼠标拖拽排序**、**置顶（`⇈`）/ 上移（`↑`）/ 下移（`↓`）**、**点击镜头名切换**、以及 **单条/一键清除插队**；也支持大模型调用 `window.jingdui.moveShot(name, to)` / `reorderShots(names)`。
- **小号积分仅填写（自动传图 + 真实 `@素材图` + 绝不误点生成）**：插队镜头默认启用小号填图模式（默认参数抽屉也提供全局 `小号积分仅填写` 开关），点主面板 **「一键填写」** 时跳过 0 积分校验且不降级你的付费模型/1080P，自动从已绑定「素材库」或当前目录匹配并上传素材、设置补拍时长（如 `4s`/`5s`）、把 `@文件名` / `@CH05` / `@舒影` / `@图1` 转为即梦原生 `@素材图` 标签，填完即停由你微调后手动生成（`一键提交` 与 `自动队列` 始终保留 0 积分强保护）。

## 生成后自动下载（可随时开关 · 解决连续第二次下载失败）

面板主界面内置独立的 **「生成后自动下载」** 开关（支持在空闲或队列运行期间随时开启 / 关闭，持久化保存）：

- **彻底绕开 Chrome 连续下载拦截**：网页内 `<a download>` 或模拟点击页面下载按钮在没有新的用户点击手势时，Chrome 的 `DownloadRequestLimiter` 只放行第 1 次下载，第 2 次起会被拦截或静默失败。本插件改为通过扩展后台 Service Worker 的 **`chrome.downloads.download()`**（`downloads` 权限 + `conflictAction: 'uniquify'` + `saveAs: false`）执行串行下载，第 1、2、3…N 个镜头均稳定落盘，不受标签页失焦或连跑多镜限制。
- **优先无水印原片 + 自动兜底重试**：通过主世界 `bridge.js` 调用即梦官方只读解析接口获取无水印原片下载地址（无需弹窗或模拟点击页面按钮），失败时自动最多重试 3 次并回落到 DOM 媒体地址；所有下载均验证浏览器 `complete` 状态，且不会因单镜网络抖动中断整晚生成队列。
- **结构化命名与审计卡片手动重试**：自动保存至 Chrome 下载目录 `镜队/<分集目录>/<镜头名>.mp4`（图片模式自动按 `_01/_02` 编号），每条已完成审计记录下方均提供 **`⬇ 下载 / ↻ 重试下载`** 一键按钮。

## 24 小时跨夜连续长航保障

针对连续运行数小时至一整天（跨夜 0 积分高峰排队、电脑休眠、工具栏自动折叠、页面瞬时重绘）进行了全链路加固：

- **底部折叠输入栏自动唤醒**：久置或滚动历史列表后，即梦会将底部工具栏折叠为隐藏态（`opacity: 0`）并显示无积分标签的悬浮圆钮；插件在参数校验、上传和报价核验前会自动聚焦唤醒完整工具栏，并对 `创作类型`（如 `生成画布` → `视频生成`）做最多 3 次展开重试。
- **跨镜 0 积分刷新稳态等待**：上一镜生成结束瞬间，即梦会短暂重算积分报价；插件会自动等待报价稳定（必要时自动重跑一次 0 积分纠偏），避免切镜瞬间因毫秒级空白报价误停队列。
- **防休眠唤醒锁 + 睡眠恢复宽限 + 24 小时排队上限**：队列运行期间自动申请浏览器 `Screen Wake Lock` 防止系统休眠；若笔记本合盖或系统休眠导致时钟跳变，唤醒后自动续期宽限并先核验云端出片状态；单镜拥挤排队上限提升至 **24 小时（1440 分钟）**。
- **路由暂离与瞬时弹窗容错 + 滑窗内存预取**：云端排队等待期间即使临时点开作品预览/其他子页或页面出现瞬时网络提示，队列不会中断，切回生成页即自动续接；同时仅对后续 **2 个镜头**做滑窗预读并在上传后立即释放内存，长跑一整天内存恒定不膨胀。

## 关机/重启恢复：自动对账与手动改状态

针对「排队期间关机/刷新网页，即梦云端其实已出片，但开机后记录仍显示排队中」的场景，提供**自动对账 + 手动一键修改**双重保障：

- **开机与后台自动对账（`对账`）**：
  - 打开页面或恢复分集目录时，自动扫描当前即梦页面卡片（生成页即使有其他镜头仍在生成也不会阻塞单镜核验；画布页直接核验对应 `nodeId` 状态）：
  - 若检测到该镜头在页面中**已生成完成**，自动将审计记录与断点进度从 `排队/生成中` 更新为 **`已完成`**（且不把关机时长计入平均生成耗时）。
  - 若该镜头在云端**确实仍在生成**，后台每 5 秒自动复查，出片后自动转为 `已完成`。
  - 若列表已上滚且后续已有新镜提交或当前页面已无排队任务，自动冻结计时并转为 **`离线待确认`**，不再无限累加虚假等待时长。
- **卡片内一键手动改状态（联动断点进度）**：
  - 审计日志每张卡片下方直接提供 **`✓ 已完成`**（同步推进断点进度，若当前正在等该镜则立即放行下一镜）、**`↺ 重排`**（将断点进度重置并自动定位回该镜头准备重跑）、**`✕ 失败`** 与 **`删除`** 按钮；存在多条历史遗留记录时支持顶部 **`一键全标完成`**。

## 画布模式（`/ai-tool/ai-canvas/...`）与独立画布工作台

无需 Agent 也可在画布页直接通过面板内建的 **「画布工作台」** 完成全套画布操作：

- **快捷建点、上传素材与模式切换**：面板常驻 **`+ 视频`** / **`+ 图片`**（自动建点并套用默认参数与 0 积分搭配）、**`传全部素材`**（一键上传素材库/目录全部素材图到画布，无库时支持多选本地图片）以及 **`智能 | 首尾帧 | 全能`** 一键分段切换。
- **高级画布工作流（批量铺镜 / 尾帧续镜 / 重做 / 全检 0 分 / 适应画布）**：
  - **`铺镜到画布`**：将队列剩余镜头批量新建独立节点并传图/自动 `@`（不提交），方便全盘审阅微调后再开跑；提交前自动锁定并回切目标节点防串点。
  - **`尾帧续镜` / `图生视频`**：从已出片视频节点自动抽取尾帧（或图片节点画面）填入新视频节点 `首帧`。
  - **`重做` / `再做一版`**：一键复制失败或已完成节点的提示词与参数到新节点。
  - **`全检0分` / `适应画布` / `建点策略`**：一键巡检全部空白节点并校准 0 积分、自适应居中画布、支持切换 `默认 / 复用空白 / 总是新建` 建点策略及按标题/ID 实时筛选节点。
- **节点总览与交互控制**：实时统计并列出全部视频/图片节点（支持按 `全部 / 已出片 / 空白` 筛选），展示当前选中节点的模型、参考模式、比例、分辨率、时长与 `0积分✓` 状态；每张节点卡片支持 **`定位`**（选中并展开编辑表单）、**`填此镜`**（将当前队列镜头直接填入指定空白节点）、**`⬇ 下载`**（支持下载任意手动或队列生成的已出片节点）与 **`清空`**。
- **一键批量无水印下载**：点击 **`全部下载(N)`** 自动串行下载画布中全部已出片视频/图片节点（主世界无水印解析 + 扩展后台 `chrome.downloads` 队列，不受 Chrome 二次下载拦截）。
- **每镜独立节点与首尾帧保序**：1 张图自动入 `首帧`，2 张图依次入 `首帧` + `尾帧`，3–12 张图逐张保序上传（支持 `<input type="file">` 自动兜底与保留已有参考图增量上传），**绝不覆盖已有生成结果**。

## Agent 操作与在线调试 API (`window.jingdui`)

采用按请求 ID 隔离的并发安全 RPC 通道与结构化错误码（`ZERO_COST_BLOCKED` / `WRONG_SURFACE` / `BUSY` / `TIMEOUT` / `NOT_FOUND`）：

```js
window.jingdui.isReady()                                   // 同步检查面板是否已挂载就绪（不抛异常）
await window.jingdui.waitReady(15000)                      // 等待面板挂载与 RPC 通道就绪
await window.jingdui.snapshot()                            // 单次调用获取全景快照（场景/0积分/预设/队列/画布节点/审计/异常/建议动作）
await window.jingdui.capabilities()                        // 返回机器可读的按分组指令能力清单
window.jingdui.help()                                      // 查看全部指令帮助
await window.jingdui.status()                              // 查看场景、默认配置、各镜提交时间与按钮状态
await window.jingdui.getPreset()                           // 查看当前默认参数与 0 积分自动搭配设置
await window.jingdui.setPreset({ ratio:'9:16', duration:'15s', refMode:'auto' }) // 修改默认配置
await window.jingdui.setAutoDownload(true)                 // 开启(true)或关闭(false)生成后自动下载（运行中亦可切换）
await window.jingdui.downloadShot('S01')                   // 手动通过扩展后台 downloads API 下载指定镜头/审计记录
await window.jingdui.ensureZeroCredit()                    // 立即检查当前页面输入框按钮并切换为 0 积分搭配
await window.jingdui.audit({ limit: 50 })                  // 查询持久化审计日志与每次生成提交时间台账
await window.jingdui.reconcileAudit()                      // 立即扫描当前页面已生成结果，自动对账修复历史「排队中」记录
await window.jingdui.setAuditStatus('S26', 'done')         // 手动修改记录状态 ('done' | 'requeue' | 'failed' | 'delete') 并联动队列进度
await window.jingdui.exportAudit('csv')                    // 导出提交时间台账 ('csv' | 'json' | 'text')
await window.jingdui.diagnose()                            // 诊断当前生成页或画布页 DOM

// 原子化工作流、等待原语与单次批量编排
await window.jingdui.runShot('S05', { mode:'complete' })   // 一站式：选中/注入 -> 填图与自动@ -> 0积分提交 -> 等待出片并自动下载
await window.jingdui.waitForIdle({ timeoutMs: 600000 })    // 等待队列与后台监听全部进入空闲
await window.jingdui.waitForShot('S05')                    // 等待指定镜头 / auditId / nodeId 到达终态
await window.jingdui.batch([                               // 单次 RPC 顺序执行多条指令（支持 canvas.* 点语法）
  { cmd:'setPreset', args:{ ratio:'9:16' } },
  { cmd:'canvas.create', args:{ mediaType:'video', refMode:'first_last' } }
])
await window.jingdui.dismissModal(false)                   // 程序化关闭页内确认弹窗，避免阻塞自动化流程

// 画布专用 Agent API (window.jingdui.canvas.*)
await window.jingdui.canvas.list()                         // 列出画布全部视频/图片节点与状态统计
await window.jingdui.canvas.inspect()                      // 读取当前选中画布节点表单与 0 积分状态
await window.jingdui.canvas.fitView()                      // 自适应缩放居中展示画布全部节点
await window.jingdui.canvas.create({ mediaType:'video', refMode:'first_last', ensureZero:true })
await window.jingdui.canvas.select('latest')               // 支持 nodeId / 索引 / 标题关键词 / "latest"|"blank"|"ready"
await window.jingdui.canvas.uploadAllMaterials({           // 一键批量上传全部素材图到画布面板或指定节点！
  source: 'all',                                           // 'all' | 'library' | 'folder' | 'shot'（也可直接传 images:[{name,base64|dataUrl}] 或 materials:[...]）
  target: 'board',                                         // 'auto' | 'board'(直接铺到画布面板) | 'node'(传入节点，超过12张可传 splitNodes:true 自动拆分)
  batchSize: 4
})
await window.jingdui.canvas.stageShots({ count: 5 })       // 批量铺镜到画布：为队列镜头新建独立节点并填好图与@（不提交）
await window.jingdui.canvas.updateNode('node_id', { prompt:'...', ratio:'9:16', ensureZero:true })
await window.jingdui.canvas.cloneNode('node_id')           // 复制已有节点（失败重做 / 再做一版）
await window.jingdui.canvas.chainFromNode('node_id', { prompt:'后续动作…' }) // 抽视频尾帧/图片作首帧续接新视频节点
await window.jingdui.canvas.submitNode('node_id', { wait:true, download:true }) // 校验0积分并提交指定画布节点
await window.jingdui.canvas.fixAllBlanks()                 // 巡检并校准所有空白画布节点的 0 积分搭配
await window.jingdui.canvas.fillNode({                     // 直填指定或新建画布节点（可选 submit/wait）
  nodeId: '...', name:'S05', prompt:'...', images:[...], submit:true, wait:true
})
await window.jingdui.canvas.clearNode()                    // 安全清空当前或指定空白画布节点
await window.jingdui.canvas.downloadNode('ready')          // 无水印下载指定画布已出片节点
await window.jingdui.canvas.downloadAllReady()             // 批量串行无水印下载画布全部已出片节点
await window.jingdui.canvas.waitNode('node_id', { download:true })

await window.jingdui.startAuto()                           // 立即开启自动队列
await window.jingdui.stop()                                // 暂停队列
await window.jingdui.fill()                                // 一键填写当前镜
await window.jingdui.clear()                               // 一键清空输入区
await window.jingdui.submit()                              // 一键提交当前镜（自动切换0积分搭配并记录提交时间）

// 补拍插队、人工/大模型调序与素材库查询
await window.jingdui.listAssetLibrary()                    // 查询已绑定素材库与当前目录的所有参考图文件名
await window.jingdui.insertShot({                          // 直接插队补拍镜头到下拉框（不破坏原目录，小号可直接点一键填写）
  name: 'S05_补4s',
  duration: '4s',
  ratio: '9:16',
  materials: ['01_ENV07-场景.png', 'CH05'],
  prompt: '参考图绑定：@01_ENV07-场景.png；@CH05\n【0-4秒】...'
})
await window.jingdui.moveShot('S05_补4s', 'top')           // 调整顺序 ('up' | 'down' | 'top' | 'bottom' | 'current' | 索引)
await window.jingdui.reorderShots(['S08_补5s', 'S05_补4s']) // 批量重排队列顺序
await window.jingdui.removeInserted()                      // 清空插队镜头，恢复原目录队列
```

## 运行回归测试

```bash
cd /Users/runrab/code/project/jimeng-queue
npm test
```
