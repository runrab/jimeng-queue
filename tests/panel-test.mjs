import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')
const html=read('queue.html')

function makeElement(id=''){
  const listeners=new Map()
  const attrs=new Map()
  return {
    id,
    dataset:{},
    style:{},
    hidden:false,
    disabled:false,
    textContent:'',
    innerHTML:'',
    title:'',
    value:'',
    files:[],
    setAttribute(k,v){attrs.set(k,String(v));this[k]=String(v)},
    getAttribute(k){return attrs.get(k)??null},
    removeAttribute(k){attrs.delete(k)},
    addEventListener(type,fn){
      if(!listeners.has(type)) listeners.set(type,new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
    dispatchEvent(ev){
      for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev)
      return true
    },
    click(){this.onclick?.({direct:true,type:'click'})},
    replaceChildren(...nodes){this.children=nodes},
    remove(){const idx=hosts.indexOf(this);if(idx>=0)hosts.splice(idx,1)}
  }
}

const ids=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],makeElement(m[1])]))
const mainEl=makeElement('main')
const root={
  innerHTML:'',
  getElementById:id=>ids.get(id),
  querySelector:sel=>sel==='main'?mainEl:makeElement()
}
const hosts=[]
let onMessage,routeTimer,refreshTimer,saved={collapsed:false},nativeReady=true,mutate
let modeLabel='视频生成',submittedPrompts=[],downloadedMedia=[]
const location=new URL('https://jimeng.jianying.com/ai-tool/generate?workspace=26295593064716')

const docListeners=new Map()
const windowObj={}
const documentObj={
  body:{},
  addEventListener(type,fn){
    if(!docListeners.has(type)) docListeners.set(type,new Set())
    docListeners.get(type).add(fn)
  },
  removeEventListener(type,fn){docListeners.get(type)?.delete(fn)},
  dispatchEvent(ev){
    for(const fn of [...(docListeners.get(ev.type)||[])]) fn(ev)
    return true
  },
  getElementById:id=>hosts.find(x=>x.id===id)||null,
  querySelector:sel=>sel==='[aria-label="创作类型"]'?{innerText:modeLabel}:null,
  createElement:()=>({
    ...makeElement('jingdui-video-panel'),
    attachShadow(opts){
      assert.equal(opts.mode,'open') // Must be open Shadow DOM for Agent inspection!
      this.shadowRoot=root
      return root
    }
  }),
  documentElement:{append:host=>hosts.push(host)}
}
windowObj.document=documentObj

let virtualNow=new Date('2026-12-14T09:40:00.000+08:00').getTime()
const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
fakeDate.prototype=Date.prototype

const context=vm.createContext({
  window:windowObj,
  document:documentObj,
  URL,URLSearchParams,location,console,Date:fakeDate,Math,Error,Set,Map,Promise,JSON,
  Uint8Array,atob,btoa,
  Option:class{constructor(t,v){this.text=t;this.value=v}},
  File:class{constructor(parts,name,opts={}){this.name=name;this.size=parts.reduce((n,p)=>n+p.length,0);this.type=opts.type||'image/png';this.lastModified=opts.lastModified||1}},
  Event:class{constructor(type){this.type=type}},
  MouseEvent:class{constructor(type='click'){this.type=type}},
  performance:{now:()=>100},
  setTimeout:(fn,ms=0)=>ms>=20000?setTimeout(fn,ms):(virtualNow+=Math.max(0,ms),setImmediate(fn)),
  clearTimeout:(id)=>{clearTimeout(id);clearImmediate(id)},
  setInterval(fn,delay){if(delay===1000)routeTimer=fn;else if(delay===500)refreshTimer=fn;return 1},
  clearInterval(){},
  requestAnimationFrame(fn){fn()},
  MutationObserver:class{constructor(fn){mutate=fn} observe(){} disconnect(){}},
  createDirectSubmit:btn=>btn?.disabled?null:{direct:true},
  isManualClick:(ev,btn)=>!!ev?.direct&&!btn?.disabled,
  page:(op,cfg,data)=>{
    if(op==='ready') return nativeReady
    if(op==='diagnose') return {url:location.href,routeOk:true,creationMode:modeLabel,zeroCost:{ok:true}}
    if(op==='occupied') return false
    if(op==='check') return true
    if(op==='remove') return 'empty'
    if(op==='upload') return data.length
    if(op==='busy') return false
    if(op==='write') return true
    if(op==='review'||op==='inspect') return {verified:true,folded:false}
    if(op==='quote') return nativeReady
    if(op==='draft') return '手动草稿'
    if(op==='submit'){
      virtualNow+=1000
      submittedPrompts.push(data)
      return {old:['old-vid'],oldKeys:['k0'],draft:null,clickedAt:virtualNow,model:'Seedance 2.0'}
    }
    if(op==='poll') return ['old-vid','fresh-vid-'+submittedPrompts.length]
    if(op==='mediaInfo') return {
      surface:'generate',
      recordKey:data?.mediaId||('rec-'+submittedPrompts.length),
      mediaType:'video',
      items:[{url:'https://v3-dreamnia.jimeng.com/video/'+(data?.mediaId||'v'+submittedPrompts.length)+'.mp4',format:'mp4',source:'dom',watermarkFree:true}]
    }
    if(op==='probeShot'){
      if((data?.prompt||'').includes('S26离线已出片')) return {state:'ready',mediaIds:['rec-s26:vid26'],pageOccupied:true}
      if(!data?.prompt&&Array.isArray(data?.fileNames)&&data.fileNames.includes('01_ENV24-总裁办公室.png'))
        return {state:'ready',mediaIds:['rec-s25-archived:vid25'],matchedBy:'fileNames',pageOccupied:true}
      if((data?.prompt||'').includes('S27云端生成中')) return {state:'generating',mediaIds:[],pageOccupied:true}
      return {state:'not_found',mediaIds:[],pageOccupied:false}
    }
    return true
  },
  chrome:{
    runtime:{
      id:'test-ext',
      sendMessage:async msg=>{
        if(msg?.op==='download-media'){
          const id=downloadedMedia.length+1
          downloadedMedia.push({id,url:msg.url,filename:msg.filename})
          return {value:{downloadId:id,state:'complete',filename:msg.filename,fileSize:1024000,error:null}}
        }
        return {html,css:read('style.css'),downloadApiReady:true}
      },
      onMessage:{addListener(fn){onMessage=fn}}
    },
    storage:{
      local:{
        get:async keys=>{
          if(typeof keys==='string') return {[keys]:saved[keys]}
          if(Array.isArray(keys)){const o={};for(const k of keys)o[k]=saved[k];return o}
          return {...saved}
        },
        set:async obj=>Object.assign(saved,JSON.parse(JSON.stringify(obj)))
      },
      onChanged:{addListener(){},removeListener(){}}
    }
  }
})

// Load preset.js + progress.js + audit.js + queue.js (Isolated World) and bridge.js (Main World) sharing the DOM host
vm.runInContext(read('preset.js')+'\n'+read('progress.js')+'\n'+read('audit.js')+'\n'+read('queue.js'),context)
vm.runInContext(read('bridge.js'),context)
await new Promise(r=>setImmediate(r))
await new Promise(r=>setImmediate(r))
await new Promise(r=>setImmediate(r))

// 1. Verify panel mounted even WITHOUT &type=video in URL because creationMode is 视频生成, and shadowRoot is OPEN
assert.equal(hosts.length,1)
assert.ok(hosts[0].shadowRoot,'shadowRoot must be open for Agent access')
const EXPECTED_VERSION=JSON.parse(read('manifest.json')).version
assert.equal(hosts[0].dataset.version,EXPECTED_VERSION)
assert.equal(hosts[0].dataset.autoDownload,'true')
assert.ok(windowObj.jingdui,'window.jingdui bridge must be exposed in Main World')
assert.deepEqual([...html.matchAll(/<button[^>]*>([^<]+)/g)].map(m=>m[1]),
  ['一键填写','一键清空','一键提交','选择文件夹','自动队列 · 关','暂停'])
assert.ok(!html.includes('禁止工具、自动化和大模型点击'),'Anti-agent aria-description must be removed')
console.log(`PASS: open Shadow DOM, ?workspace route without type=video, and window.jingdui v${EXPECTED_VERSION} bridge mounted`)

// Verify getPreset() & setPreset()
const p0=await windowObj.jingdui.getPreset()
assert.equal(p0.preset.autoZeroFix,true)
assert.equal(p0.preset.mediaType,'video')
const p1=await windowObj.jingdui.setPreset({ratio:'9:16',duration:'10s'})
assert.equal(p1.preset.ratio,'9:16')
assert.equal(p1.preset.duration,'10s')

// 2. Test Agent diagnose() & loadShots() & status()
const diag=await windowObj.jingdui.diagnose()
assert.equal(diag.routeOk,true)
assert.equal(diag.zeroCost.ok,true)

const loaded=await windowObj.jingdui.loadShots([
  {name:'S01',prompt:'第一镜提示词',images:[{name:'01.png',base64:btoa('pngdata')}]},
  {name:'S02',prompt:'第二镜提示词',images:[{name:'01.png',base64:btoa('pngdata2')}]}
],'EP_AgentTest')
assert.equal(loaded.ok,true)
assert.equal(loaded.status.counts.total,2)
assert.equal(loaded.status.currentShot.name,'S01')
console.log('PASS: window.jingdui.diagnose() and window.jingdui.loadShots()')

// 3. Test Agent fill() (no submission -> audit submissions count remains 0)
const fillRes=await windowObj.jingdui.fill()
assert.equal(fillRes.ok,true)
assert.equal(submittedPrompts.length,0)
assert.equal(fillRes.status.currentShot.filled,true)
assert.equal(fillRes.status.auditSummary.totalSubmissions,0)
console.log('PASS: window.jingdui.fill() fills without submitting')

// 4. Test immediate auto queue run -> records exact submission timestamps for every shot!
await ids.get('run').onclick()
assert.equal(submittedPrompts.length,2)
assert.deepEqual(submittedPrompts,['第一镜提示词','第二镜提示词'])
const finalStatus=await windowObj.jingdui.status()
assert.equal(finalStatus.counts.done,2)
assert.equal(finalStatus.counts.remaining,0)
assert.equal(finalStatus.auditSummary.totalSubmissions,2)
assert.equal(finalStatus.auditSummary.completedCount,2)
assert.equal(finalStatus.auditSummary.downloadedCount,2,'Both 1st and 2nd shots must auto-download cleanly!')
assert.equal(downloadedMedia.length,2)
assert.equal(downloadedMedia[0].filename,'镜队/EP_AgentTest/S01.mp4')
assert.equal(downloadedMedia[1].filename,'镜队/EP_AgentTest/S02.mp4')
assert.ok(finalStatus.jobs[0].submittedAtLocal,'S01 must have exact submittedAtLocal')
assert.ok(finalStatus.jobs[1].submittedAtLocal,'S02 must have exact submittedAtLocal')
assert.notEqual(finalStatus.jobs[0].submittedAt,finalStatus.jobs[1].submittedAt,'S01 and S02 have distinct submission times')

// Verify Audit Log UI drawer rendering & Agent audit() / exportAudit() APIs
await windowObj.jingdui.toggleAudit(true,'generations')
assert.equal(ids.get('auditDrawer').hidden,false)
assert.match(ids.get('auditBadge').textContent,/今日 2 · S02 \d{2}:\d{2}:\d{2}/)
assert.match(ids.get('auditList').innerHTML,/提交时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)
assert.match(ids.get('auditList').innerHTML,/EP_AgentTest \/ S01/)
assert.match(ids.get('auditList').innerHTML,/EP_AgentTest \/ S02/)

const auditData=await windowObj.jingdui.audit({limit:10})
assert.equal(auditData.generations.length,2)
assert.equal(auditData.generations[0].shot,'S02')
assert.equal(auditData.generations[1].shot,'S01')
assert.equal(auditData.generations[0].model,'Seedance 2.0')
assert.ok(auditData.events.some(e=>e.event==='shot.submitted'))
assert.ok(auditData.events.some(e=>e.event==='shot.completed'))

const csvExport=await windowObj.jingdui.exportAudit('csv')
assert.equal(csvExport.ok,true)
assert.ok(csvExport.content.includes('提交时间'))
assert.ok(csvExport.content.includes(finalStatus.jobs[0].submittedAtLocal))
assert.ok(csvExport.content.includes(finalStatus.jobs[1].submittedAtLocal))
console.log('PASS: auto queue records per-generation submission timestamps in UI drawer, status(), audit(), and CSV export')

// 5. Switch audit drawer to Events tab and verify operational audit trail renders
await windowObj.jingdui.toggleAudit(true,'events')
assert.match(ids.get('auditList').innerHTML,/\[提交\].*提交时间/)

// 6. Test Manual / Agent one-click submit() records exact submission time & agent-send trigger, and background watcher marks it done
const manualSub=await windowObj.jingdui.submit()
assert.equal(manualSub.ok,true)
for(let i=0;i<25&&(await windowObj.jingdui.status()).counts.watching>0;i++){
  await new Promise(r=>setImmediate(r))
}
const auditAfterManual=await windowObj.jingdui.audit({limit:10})
assert.equal(auditAfterManual.summary.totalSubmissions,3)
assert.equal(auditAfterManual.summary.completedCount,3)
assert.equal(auditAfterManual.generations[0].shot,'Manual')
assert.equal(auditAfterManual.generations[0].status,'done')
assert.equal(auditAfterManual.generations[0].trigger,'agent-send')
assert.match(auditAfterManual.generations[0].submittedAtLocal,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
console.log('PASS: manual/agent single submit() records exact submission time, agent-send source, and background completion')

// 7. Test shutdown/reboot auto-reconciliation + 1-click manual setAuditStatus (done / requeue / delete)
await windowObj.jingdui.loadShots([
  {name:'S26',prompt:'S26离线已出片完整提示词',images:[{name:'01.png',base64:btoa('p26')}]},
  {name:'S27',prompt:'S27云端生成中完整提示词',images:[{name:'01.png',base64:btoa('p27')}]},
  {name:'S28',prompt:'S28未提交提示词',images:[{name:'01.png',base64:btoa('p28')}]}
],'EP_Reboot')
// Inject three orphaned records simulating browser shutdown:
// - S25: reshoot folder already archived out of EP_Reboot (not in batch), matched via fileNames fallback!
// - S26: still in EP_Reboot, matched via prompt!
// - S27: still generating in Jimeng cloud!
saved.audit1.generations.push(
  {
    id:'G0900',seq:900,sessionId:'S_old_boot',scope:'26295593064716',surface:'generate',
    folderName:'EP_Reboot',shot:'S25',trigger:'user-auto',status:'accepted',zeroCostVerified:true,
    filesCount:2,fileNames:['01_ENV24-总裁办公室.png','02_CH03-角色四视图.png'],promptLength:1200,
    submittedAtMs:virtualNow-5400000,submittedAt:new Date(virtualNow-5400000).toISOString()
  },
  {
    id:'G0901',seq:901,sessionId:'S_old_boot',scope:'26295593064716',surface:'generate',
    folderName:'EP_Reboot',shot:'S26',trigger:'user-auto',status:'accepted',zeroCostVerified:true,
    filesCount:1,fileNames:['01.png'],promptLength:14,submittedAtMs:virtualNow-3600000,submittedAt:new Date(virtualNow-3600000).toISOString()
  },
  {
    id:'G0902',seq:902,sessionId:'S_old_boot',scope:'26295593064716',surface:'generate',
    folderName:'EP_Reboot',shot:'S27',trigger:'user-auto',status:'accepted',zeroCostVerified:true,
    filesCount:1,fileNames:['01.png'],promptLength:14,submittedAtMs:virtualNow-600000,submittedAt:new Date(virtualNow-600000).toISOString()
  }
)
// Reload store view via setAuditStatus + reconcileAudit
const recRes=await windowObj.jingdui.setAuditStatus('G0901','accepted','seed')
assert.equal(recRes.ok,true)
const autoRec=await windowObj.jingdui.reconcileAudit()
assert.equal(autoRec.ok,true)
assert.ok(autoRec.reconciled.some(r=>r.shot==='S25'&&r.to==='done'&&r.matchedBy==='fileNames'),'Archived S25 must auto-reconcile to done via fileNames fallback!')
assert.ok(autoRec.reconciled.some(r=>r.shot==='S26'&&r.to==='done'),'S26 finished offline must auto-reconcile to done!')
assert.ok(autoRec.stillGenerating.includes('S27'),'S27 still generating in cloud stays active!')

// Now manually mark S27 as 'requeue' -> positions start pointer right back at S27!
const reqS27=await windowObj.jingdui.setAuditStatus('S27','requeue')
assert.equal(reqS27.ok,true)
assert.equal(reqS27.record.status,'requeued')
assert.equal(reqS27.status.currentShot.name,'S27')
// Manually mark S27 as 'done' -> advances start pointer to S28!
const doneS27=await windowObj.jingdui.setAuditStatus('G0902','done')
assert.equal(doneS27.ok,true)
assert.equal(doneS27.record.status,'done')
assert.equal(doneS27.status.currentShot.name,'S28')
console.log('PASS: offline reboot auto-reconciles completed S26 even while S27 generates, and manual setAuditStatus syncs queue start shot')

// 8. In Agent 模式 / 图片生成 on /ai-tool/generate, panel stays visible and prompts to switch to 视频生成; hides only outside /ai-tool/generate
modeLabel='Agent 模式'
refreshTimer()
assert.equal(hosts[0].hidden,false)
assert.equal(hosts[0].dataset.state,'standby')
assert.match(ids.get('status').textContent,/Agent 模式.*视频生成/)
modeLabel='视频生成'
refreshTimer()
assert.equal(hosts[0].dataset.state,'idle')
location.pathname='/ai-tool/personal/123'
routeTimer()
assert.equal(hosts[0].hidden,true)
location.pathname='/ai-tool/generate'
routeTimer()
assert.equal(hosts[0].hidden,false)
assert.equal(mainEl.getAttribute('data-state'),'idle')
console.log('PASS: stays visible with helpful tip in Agent 模式, and hides outside /ai-tool/generate')

// 9. Verify collapsed pill state & custom confirmation modal (#jdModal: cancel, Escape, confirm)
ids.get('fold').click()
assert.equal(mainEl.getAttribute('data-collapsed'),'true')
ids.get('fold').click()
assert.equal(mainEl.getAttribute('data-collapsed'),'false')

const beforeClear=await windowObj.jingdui.audit()
assert.ok(beforeClear.generations.length>0,'Should have audit records before modal clear test')

// Open danger modal via auditClearBtn -> Cancel keeps records
const clearCancelP=ids.get('auditClearBtn').onclick()
assert.equal(ids.get('jdModal').hidden,false,'Custom confirmation modal must open')
assert.equal(ids.get('jdModalCard').getAttribute('data-tone'),'danger')
assert.equal(ids.get('jdModalTitle').textContent,'清空审计历史记录')
ids.get('jdModalCancel').click()
await clearCancelP
assert.equal(ids.get('jdModal').hidden,true)
assert.equal((await windowObj.jingdui.audit()).generations.length,beforeClear.generations.length)

// Reopen modal -> Escape cancels and keeps records
const clearEscP=ids.get('auditClearBtn').onclick()
assert.equal(ids.get('jdModal').hidden,false)
documentObj.dispatchEvent({type:'keydown',key:'Escape',preventDefault(){},stopPropagation(){}})
await clearEscP
assert.equal(ids.get('jdModal').hidden,true)
assert.equal((await windowObj.jingdui.audit()).generations.length,beforeClear.generations.length)

// Reopen modal -> Confirm clears history
const clearOkP=ids.get('auditClearBtn').onclick()
assert.equal(ids.get('jdModal').hidden,false)
ids.get('jdModalOk').click()
await clearOkP
assert.equal(ids.get('jdModal').hidden,true)
assert.equal((await windowObj.jingdui.audit()).generations.length,0)

// 10. Verify Agent ergonomics on Generate page: canvasSection stays hidden, dismissModal, WRONG_SURFACE code, runShot (fillOnly & complete), paid-submit guard
assert.equal(ids.get('canvasSection').hidden,true,'Canvas workspace section must stay hidden on standard generate page')
const openModalP=ids.get('auditClearBtn').onclick()
assert.equal(ids.get('jdModal').hidden,false)
const disRes=await windowObj.jingdui.dismissModal(false)
assert.equal(disRes.wasOpen,true)
await openModalP
assert.equal(ids.get('jdModal').hidden,true)

await assert.rejects(
  ()=>windowObj.jingdui.canvas.list(),
  err=>err.code==='WRONG_SURFACE'&&err.cmd==='listCanvasNodes'
)

// Safety invariant: runShot must refuse allowPaidFill + submit!
await assert.rejects(
  ()=>windowObj.jingdui.runShot({name:'S_Unsafe',prompt:'禁止扣费自动提交',allowPaidFill:true},{submit:true}),
  /禁止通过 runShot 自动提交扣费/
)

// Atomic runShot complete workflow (inject -> fill -> submit -> wait completion!)
const atomicRes=await windowObj.jingdui.runShot({
  name:'S88_Atomic',
  prompt:'Agent 一站式原子执行完整测试提示词',
  images:[{name:'01.png',base64:btoa('atomic-img')}]
},{mode:'complete',timeoutMs:10000,pollMs:50})
assert.equal(atomicRes.ok,true)
assert.equal(atomicRes.stage,'completed')
assert.equal(atomicRes.shot,'S88_Atomic')
assert.equal(atomicRes.record?.status,'done')

const genSnap=await windowObj.jingdui.snapshot()
assert.equal(genSnap.surface,'generate')
assert.equal(genSnap.canvas,null)
assert.ok(genSnap.recentAudit.some(g=>g.shot==='S88_Atomic'))
console.log('PASS: custom glassmorphic confirm modal (cancel, Escape, confirm), collapsed pill, dismissModal, structured errors, snapshot & atomic runShot verified')
