import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import crypto from 'node:crypto'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// ===========================================================================
// PART 1: worker.js chrome.downloads engine — consecutive 1st, 2nd, 3rd, 4th
// downloads, race-free settlement, status polling, filename sanitization,
// fallback ASCII filename, zero leaked waiters, and security checks.
// ===========================================================================
function buildWorkerHarness({hasDownloadsApi=true,behavior}={}){
  let nextDlId=100
  const dlStore=new Map()
  const dlCalls=[]
  const onChangedListeners=[]
  const messageListeners=[]

  const virtualFiles=new Map([
    'manifest.json','worker.js','guard.js','preset.js','canvas.js','page.js','folder.js',
    'directory.js','progress.js','audit.js','choose.html','choose.js',
    'queue.html','style.css','queue.js','bridge.js'
  ].map(f=>[f,read(f)]))

  const emitChanged=(id,state,error)=>{
    const item=dlStore.get(id)
    if(item){item.state=state;if(error) item.error=error}
    for(const fn of onChangedListeners){
      fn({id,state:{current:state},...(error?{error:{current:error}}:{})})
    }
  }

  const chromeObj={
    runtime:{
      id:'ext-dl-test',
      lastError:null,
      getURL:f=>'chrome-extension://ext-dl-test/'+f,
      reload(){},
      onInstalled:{addListener(){}},
      onMessage:{addListener(fn){messageListeners.push(fn)}}
    },
    action:{onClicked:{addListener(){}}},
    tabs:{query:async()=>[]},
    scripting:{executeScript:async()=>[]}
  }
  if(hasDownloadsApi){
    chromeObj.downloads={
      onChanged:{addListener(fn){onChangedListeners.push(fn)}},
      download(opts,cb){
        dlCalls.push(opts)
        const id=++nextDlId
        const mode=behavior?behavior(opts,id,dlStore,emitChanged):'instant'
        if(mode==='invalid_filename'){
          chromeObj.runtime.lastError={message:'Invalid filename'}
          cb(undefined)
          chromeObj.runtime.lastError=null
          return
        }
        if(mode==='instant'){
          dlStore.set(id,{id,state:'complete',filename:'/Users/test/Downloads/'+opts.filename,fileSize:1234567,bytesReceived:1234567,totalBytes:1234567})
          cb(id)
          return
        }
        if(mode==='async_ok'){
          dlStore.set(id,{id,state:'in_progress',filename:'/Users/test/Downloads/'+opts.filename,fileSize:-1,bytesReceived:500000,totalBytes:2000000})
          cb(id)
          setTimeout(()=>{
            const it=dlStore.get(id)
            it.fileSize=2000000
            it.bytesReceived=2000000
            emitChanged(id,'complete')
          },15)
          return
        }
        if(mode==='async_fail'){
          dlStore.set(id,{id,state:'in_progress',filename:'/Users/test/Downloads/'+opts.filename,fileSize:-1,bytesReceived:100,totalBytes:2000000})
          cb(id)
          setTimeout(()=>emitChanged(id,'interrupted','NETWORK_FAILED'),15)
          return
        }
        if(mode==='slow_then_complete'){
          dlStore.set(id,{id,state:'in_progress',filename:'/Users/test/Downloads/'+opts.filename,fileSize:-1,bytesReceived:100000,totalBytes:2000000})
          cb(id)
          return
        }
        cb(id)
      },
      search(query,cb){
        const item=dlStore.get(query.id)
        cb(item?[item]:[])
      }
    }
  }

  const workerCtx=vm.createContext({
    Date,Promise,Array,Uint8Array,TextEncoder,URL,URLSearchParams,Error,Map,Set,Math,Number,String,RegExp,
    crypto:crypto.webcrypto,
    setTimeout,clearTimeout,
    importScripts(){},
    fetch:async url=>{
      const clean=url.replace('chrome-extension://ext-dl-test/','').split('?')[0]
      return {text:async()=>virtualFiles.get(clean)||''}
    },
    chrome:chromeObj
  })
  vm.runInContext(read('worker.js'),workerCtx)

  function send(msg,senderUrl='https://jimeng.jianying.com/ai-tool/generate?workspace=1'){
    return new Promise(resolve=>{
      let replied=false
      const reply=val=>{if(!replied){replied=true;resolve(val)}}
      for(const fn of messageListeners){
        fn(msg,{tab:{id:1},id:'ext-dl-test',url:senderUrl},reply)
      }
    })
  }
  return {send,dlCalls,dlStore,emitChanged,workerCtx}
}

let callIdx=0
const worker=buildWorkerHarness({
  behavior(opts){
    callIdx++
    if(callIdx===1) return 'instant'
    if(callIdx===2) return 'async_ok'
    if(callIdx===3) return 'slow_then_complete'
    if(callIdx===4&&!opts.filename.startsWith('jingdui/')) return 'invalid_filename'
    return 'instant'
  }
})

// 1st download: completes immediately before onChanged (race-condition guard)
const w1=await worker.send({op:'download-media',url:'https://v3-dreamnia.jimeng.com/v1.mp4',filename:'镜队/EP01/S01.mp4',fallbackFilename:'jingdui/S01.mp4'})
assert.equal(w1.value.state,'complete')
assert.equal(w1.value.filename,'/Users/test/Downloads/镜队/EP01/S01.mp4')
assert.equal(worker.dlCalls[0].saveAs,false)
assert.equal(worker.dlCalls[0].conflictAction,'uniquify')

// 2nd download: completes asynchronously via onChanged — proves ZERO 2nd-download failure!
const w2=await worker.send({op:'download-media',url:'https://v3-dreamnia.jimeng.com/v2.mp4',filename:'镜队/EP01/S02.mp4',fallbackFilename:'jingdui/S02.mp4'})
assert.equal(w2.value.state,'complete')
assert.equal(w2.value.filename,'/Users/test/Downloads/镜队/EP01/S02.mp4')
assert.equal(w2.value.fileSize,2000000)

// 3rd download: stays in_progress beyond waitMs, then completes cleanly via download-status poll
const w3=await worker.send({op:'download-media',url:'https://v3-dreamnia.jimeng.com/v3.mp4',filename:'镜队/EP01/S03.mp4',waitMs:320})
assert.equal(w3.value.state,'in_progress')
const w3Id=w3.value.downloadId
worker.emitChanged(w3Id,'complete')
const w3Status=await worker.send({op:'download-status',downloadId:w3Id})
assert.equal(w3Status.value.state,'complete')

// 4th download: illegal filename chars sanitized + falls back to ASCII filename on Invalid filename error
const w4=await worker.send({
  op:'download-media',
  url:'https://v3-dreamnia.jimeng.com/v4.mp4',
  filename:'../镜队/EP:01*?/S04?.mp4',
  fallbackFilename:'jingdui/S04_fallback.mp4'
})
assert.equal(w4.value.state,'complete')
assert.equal(w4.value.requestedFilename,'jingdui/S04_fallback.mp4')

// Zero leaked download waiters in worker.js
assert.equal(vm.runInContext('downloadWaiters.size',worker.workerCtx),0,'worker downloadWaiters map must have zero leaks')

// Security checks: reject untrusted origin & non-HTTP(S) URLs
const badOrigin=await worker.send({op:'download-media',url:'https://v3-dreamnia.jimeng.com/v.mp4',filename:'a.mp4'},'https://evil.example/page')
assert.match(badOrigin.error,/不受信任/)
const badUrl=await worker.send({op:'download-media',url:'javascript:alert(1)',filename:'a.mp4'})
assert.match(badUrl.error,/HTTP\/HTTPS/)

// Missing downloads permission gives actionable reload guidance
const noPermWorker=buildWorkerHarness({hasDownloadsApi:false})
const noPermRes=await noPermWorker.send({op:'download-media',url:'https://v3-dreamnia.jimeng.com/v.mp4',filename:'a.mp4'})
assert.match(noPermRes.error,/重新加载/)
console.log('PASS: worker.js chrome.downloads engine handles 1st/2nd/3rd/4th consecutive downloads, polling, fallback filenames, and security checks with zero leaks')


// ===========================================================================
// PART 2: Full End-to-End Generate Page + bridge.js Main-World watermark-free
// URL resolver + queue.js auto-download toggle (ON/OFF/live switch) + retries
// ===========================================================================
const html=read('queue.html')
function makeEl(id=''){
  const listeners=new Map()
  const attrs=new Map()
  return {
    id,dataset:{},style:{},hidden:false,disabled:false,checked:false,textContent:'',innerHTML:'',title:'',value:'',files:[],
    setAttribute(k,v){attrs.set(k,String(v));this[k]=String(v)},
    getAttribute(k){return attrs.get(k)??null},
    removeAttribute(k){attrs.delete(k)},
    addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn)},
    removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
    dispatchEvent(ev){for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev); return true},
    click(){this.onclick?.({direct:true,type:'click'})},
    replaceChildren(...nodes){this.children=nodes},
    remove(){const idx=hosts.indexOf(this);if(idx>=0)hosts.splice(idx,1)}
  }
}

const ids=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],makeEl(m[1])]))
const mainEl=makeEl('main')
const shadowRoot={innerHTML:'',getElementById:id=>ids.get(id),querySelector:sel=>sel==='main'?mainEl:makeEl()}
const hosts=[]
const docListeners=new Map()
const docRootAttrs=new Map()

// Dynamic generated record cards representing Jimeng's feed
const generatedCards=[]
const recordItemsByKey=new Map()
let bridgeShouldFail=false
let resolveCalls=0

function buildJimengCard(recKey,promptText,tosId){
  const domWatermarkedUrl=`https://v9-artist.vlabvod.com/a/b/video/tos/cn/tos-cn-v-148450/${tosId}/?lr=display_watermark_aigc&mime_type=video_mp4`
  const officialCleanUrl=`https://v3-dreamnia.jimeng.com/clean/video/tos/cn/tos-cn-v-148450/${tosId}/no_watermark.mp4`
  const itemObj={uniqueKey:recKey,originVideo:{videoUrl:domWatermarkedUrl},itemList:[{id:'item_'+recKey,video:{id:tosId}}]}
  recordItemsByKey.set(recKey,itemObj)

  const downloadSvc={
    _getUseCommerceBenefitsType:()=>undefined,
    _aigcVideoDownloadTask:{
      async resolveVideoDownload(item){
        resolveCalls++
        if(bridgeShouldFail) throw Error('simulated work_detail error')
        const tid=item.itemList[0].video.id
        return {
          sourceUrl:`https://v3-dreamnia.jimeng.com/clean/video/tos/cn/tos-cn-v-148450/${tid}/no_watermark.mp4?attempt=${resolveCalls}`,
          sourceUrlSource:'work_detail',
          format:'mp4',
          deductBenefitInfo:null
        }
      }
    }
  }
  const viewController={
    _record:{uniqueKey:recKey},
    _recordListDataManager:{getItemByUniqueKey:k=>recordItemsByKey.get(k)||null},
    _videoOperationPluginManager:{_plugins:new Map([['download',{operationType:'download',_aigcResourceDownloadService:downloadSvc}]])}
  }

  let card
  const videoEl={
    src:domWatermarkedUrl,
    currentSrc:domWatermarkedUrl,
    parentElement:null,
    hasAttribute:()=>false,
    matches:()=>false,
    querySelector:()=>null,
    closest:s=>s.includes('data-generated-record-key')?card:null,
    getClientRects:()=>[1]
  }
  card={
    dataset:{generatedRecordKey:recKey},
    innerText:promptText,
    parentElement:null,
    __reactFiber$mock:{memoizedProps:{viewController},return:null},
    matches:s=>s.includes('data-generated-record-key'),
    querySelector:s=>s==='video'?videoEl:null,
    querySelectorAll:s=>s.includes('video')?[videoEl]:[]
  }
  videoEl.parentElement=card
  return {card,videoEl,domWatermarkedUrl,officialCleanUrl}
}

// Live composer mocks for real page.js
let editorText=''
let submitSeq=0
let uploadedRefCount=0
const makeMockRemove=()=>({
  disabled:false,
  className:'action-mock',
  getAttribute:k=>k==='aria-label'?'移除 · 参考内容':null,
  matches:()=>false,
  getClientRects:()=>[1],
  click(){uploadedRefCount=Math.max(0,uploadedRefCount-1)}
})
const composerArea={
  contains:el=>el===editorEl||el===submitBtn||el===fileInput,
  querySelector:()=>null,
  querySelectorAll(sel){
    if(sel.includes('移除')||sel.includes('remove')) return Array.from({length:uploadedRefCount},makeMockRemove)
    if(sel.includes('预览')) return Array.from({length:uploadedRefCount},()=>({getClientRects:()=>[1],getAttribute:()=>'预览'}))
    return []
  }
}
const editorEl={
  isContentEditable:false,
  get value(){return editorText},
  set value(v){editorText=v},
  focus(){},
  blur(){},
  matches:s=>s.includes('textarea'),
  closest:s=>s==='[aria-label="生成"]'?composerArea:null,
  contains:()=>false,
  getClientRects:()=>[1],
  dispatchEvent(){}
}
const submitBtn={
  disabled:false,
  innerText:'生成',
  title:'生成',
  getAttribute:k=>k==='aria-label'?'生成':null,
  matches:()=>false,
  getClientRects:()=>[1],
  click(){
    submitSeq++
    const recKey='rec-key-'+submitSeq
    const tosId='oShotVideoKey0000000'+submitSeq
    const built=buildJimengCard(recKey,editorText,tosId)
    generatedCards.push(built)
  }
}
const fileInput={
  disabled:false,
  multiple:true,
  files:null,
  matches:s=>s.includes('input[type=file]'),
  getClientRects:()=>[1],
  dispatchEvent(ev){if(ev?.type==='change') uploadedRefCount=fileInput.files?.length||0}
}
const zeroSw={
  disabled:false,
  parentElement:{getClientRects:()=>[1],innerText:'0积分畅用'},
  getClientRects:()=>[1],
  matches:()=>false,
  getAttribute:k=>k==='aria-label'?'0积分畅用':k==='aria-checked'?'true':k==='role'?'switch':null
}

const documentObj={
  body:{innerText:''},
  documentElement:{
    append:host=>hosts.push(host),
    setAttribute:(k,v)=>docRootAttrs.set(k,String(v)),
    getAttribute:k=>docRootAttrs.get(k)??null,
    removeAttribute:k=>docRootAttrs.delete(k)
  },
  addEventListener(type,fn){if(!docListeners.has(type))docListeners.set(type,new Set());docListeners.get(type).add(fn)},
  removeEventListener(type,fn){docListeners.get(type)?.delete(fn)},
  dispatchEvent(ev){for(const fn of [...(docListeners.get(ev.type)||[])]) fn(ev); return true},
  getElementById:id=>hosts.find(x=>x.id===id)||null,
  createElement:()=>({...makeEl('jingdui-video-panel'),attachShadow(){this.shadowRoot=shadowRoot;return shadowRoot}}),
  querySelector(sel){
    if(sel==='[aria-label="创作类型"]') return {innerText:'视频生成',getClientRects:()=>[1]}
    if(sel==='[aria-label="模型"]') return {innerText:'即梦 Seedance 2.0 Fast',getClientRects:()=>[1]}
    return null
  },
  querySelectorAll(sel){
    if(sel.includes('textarea')||sel.includes('提示词')) return [editorEl]
    if(sel.includes('aria-label="生成"')) return [submitBtn]
    if(sel.includes('input[type=file]')) return [fileInput]
    if(sel.includes('[role=switch]')) return [zeroSw]
    if(sel==='[data-generated-record-key]') return generatedCards.map(x=>x.card)
    if(sel==='video') return generatedCards.map(x=>x.videoEl)
    return []
  }
}

let virtualNow=new Date('2026-12-15T15:00:00.000+08:00').getTime()
const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
fakeDate.prototype=Date.prototype

// Wire real worker.js download handler into the E2E extension runtime!
let failNextDownloadCount=0
let failAllDownloads=false
const e2eWorker=buildWorkerHarness({
  behavior(opts){
    if(failAllDownloads) return 'async_fail'
    if(failNextDownloadCount>0){
      failNextDownloadCount--
      return 'async_fail'
    }
    return 'async_ok'
  }
})

const saved={}
const windowObj={document:documentObj}
const e2eCtx=vm.createContext({
  window:windowObj,
  document:documentObj,
  URL,URLSearchParams,console,Date:fakeDate,Math,Number,String,Array,Object,Set,Map,WeakMap,Promise,JSON,RegExp,Error,
  Uint8Array,atob,btoa,AbortController,
  location:new URL('https://jimeng.jianying.com/ai-tool/generate?workspace=ep_multi_test'),
  HTMLTextAreaElement:class{},
  HTMLInputElement:class{},
  getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'}),
  DataTransfer:class{files=[];items={add:f=>this.files.push(f)};setData(){}},
  InputEvent:class{constructor(t,o={}){this.type=t;Object.assign(this,o)}},
  Event:class{constructor(t){this.type=t}},
  MouseEvent:class{constructor(t='click'){this.type=t}},
  Option:class{constructor(t,v){this.text=t;this.value=v}},
  File:class{constructor(parts,name,opts={}){this.name=name;this.size=parts.reduce((n,p)=>n+p.length,0);this.type=opts.type||'image/png';this.lastModified=opts.lastModified||1}},
  performance:{now:()=>100},
  setTimeout:(fn,ms=0)=>ms>=20000?setTimeout(fn,ms):(virtualNow+=Math.max(0,ms),setImmediate(fn)),
  clearTimeout:(id)=>{clearTimeout(id);clearImmediate(id)},
  setInterval:()=>1,
  clearInterval(){},
  requestAnimationFrame(fn){fn()},
  MutationObserver:class{observe(){} disconnect(){}},
  chrome:{
    runtime:{
      id:'ext-dl-test',
      sendMessage:async msg=>{
        if(msg?.op==='panel') return {html,css:read('style.css'),downloadApiReady:true}
        if(msg?.op==='download-media'||msg?.op==='download-status'||msg?.op==='download-capability'){
          return e2eWorker.send(msg,'https://jimeng.jianying.com/ai-tool/generate?workspace=ep_multi_test')
        }
        return {ok:true}
      },
      onMessage:{addListener(){}}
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
// Provide HTMLTextAreaElement.prototype.value descriptor + zero-cost quote stub for page.js
Object.defineProperty(e2eCtx.HTMLTextAreaElement.prototype,'value',{
  get(){return editorText},
  set(v){editorText=v}
})
Object.defineProperty(e2eCtx.HTMLInputElement.prototype,'value',{
  get(){return editorText},
  set(v){editorText=v}
})
Object.setPrototypeOf(editorEl,e2eCtx.HTMLTextAreaElement.prototype)

vm.runInContext(
  ['guard.js','preset.js','canvas.js','page.js','folder.js','progress.js','audit.js','queue.js'].map(read).join('\n'),
  e2eCtx
)
// Override readQuote & ensureGeneratePagePreset lightly to keep test focused on download pipeline
e2eCtx.readQuote=()=>[{text:'0'}]
e2eCtx.ensureGeneratePagePreset=async()=>({ok:true,changes:[]})
vm.runInContext(read('bridge.js'),e2eCtx)
for(let i=0;i<6;i++) await new Promise(r=>setImmediate(r))

// ---------------------------------------------------------------------------
// Test A: 3 consecutive shots (S01, S02, S03) with autoDownload ON
//         + simulated transient failure on S02's 1st attempt -> retry succeeds!
// ---------------------------------------------------------------------------
assert.equal(ids.get('optAutoDownload').checked,true)
assert.equal(ids.get('autoDownloadBar').getAttribute('data-on'),'true')

await windowObj.jingdui.loadShots([
  {name:'S01',prompt:'第一镜完整提示词_自动下载测试A_唯一标识0001',images:[{name:'01.png',base64:btoa('i1')}]},
  {name:'S02',prompt:'第二镜完整提示词_自动下载测试B_唯一标识0002',images:[{name:'01.png',base64:btoa('i2')}]},
  {name:'S03',prompt:'第三镜完整提示词_自动下载测试C_唯一标识0003',images:[{name:'01.png',base64:btoa('i3')}]}
],'EP_Multi')

// Inject 1 transient network failure on the 2nd shot's 1st download attempt!
// Wait: S01 downloads first (call 0 -> succeeds). Let's trigger failNextDownloadCount=1 right after S01!
const origWorkerSend=e2eWorker.send
let sentDownloads=0
e2eCtx.chrome.runtime.sendMessage=async msg=>{
  if(msg?.op==='download-media'){
    sentDownloads++
    if(sentDownloads===2) failNextDownloadCount=1 // S02's 1st attempt fails with NETWORK_FAILED!
    return origWorkerSend(msg,'https://jimeng.jianying.com/ai-tool/generate?workspace=ep_multi_test')
  }
  if(msg?.op==='download-status'||msg?.op==='download-capability'){
    return origWorkerSend(msg,'https://jimeng.jianying.com/ai-tool/generate?workspace=ep_multi_test')
  }
  return {html,css:read('style.css'),downloadApiReady:true}
}

await ids.get('run').onclick()

const stAfter3=await windowObj.jingdui.status()
assert.equal(stAfter3.counts.done,3)
assert.equal(stAfter3.auditSummary.downloadedCount,3,'All 3 shots (including 2nd shot after retry & 3rd shot) MUST succeed!')
assert.equal(e2eWorker.dlCalls.length,4,'S01(1) + S02(fail+retry=2) + S03(1) = 4 download calls')
assert.equal(e2eWorker.dlCalls[0].filename,'镜队/EP_Multi/S01.mp4')
assert.equal(e2eWorker.dlCalls[1].filename,'镜队/EP_Multi/S02.mp4')
assert.equal(e2eWorker.dlCalls[2].filename,'镜队/EP_Multi/S02.mp4')
assert.equal(e2eWorker.dlCalls[3].filename,'镜队/EP_Multi/S03.mp4')
// Verify Main-World bridge upgraded ALL 3 to official watermark-free v3-dreamnia URLs (not display_watermark_aigc)!
assert.ok(e2eWorker.dlCalls.every(c=>c.url.includes('v3-dreamnia.jimeng.com/clean/')&&!c.url.includes('display_watermark')),
  'All downloads must use official watermark-free URL from bridge.js')
assert.notEqual(e2eWorker.dlCalls[1].url,e2eWorker.dlCalls[2].url,'Retry on S02 must re-resolve a fresh URL')
assert.equal(vm.runInContext('downloadWaiters.size',e2eWorker.workerCtx),0)

const auditAfter3=await windowObj.jingdui.audit({limit:10})
assert.equal(auditAfter3.generations.filter(g=>g.downloadStatus==='done'&&g.downloadWatermarkFree===true).length,3)
assert.ok(auditAfter3.events.some(e=>e.event==='shot.downloaded'&&e.shot==='S02'&&e.attempts===2))
const csv3=(await windowObj.jingdui.exportAudit('csv')).content
assert.ok(csv3.includes('下载状态')&&csv3.includes('S01.mp4')&&csv3.includes('S02.mp4')&&csv3.includes('S03.mp4'))
console.log('PASS: 3 consecutive shots auto-downloaded watermark-free via worker.js + bridge.js, including automatic retry on 2nd shot!')

// ---------------------------------------------------------------------------
// Test B: Toggle Auto-Download OFF -> 0 downloads; Toggle back ON -> resumes!
// ---------------------------------------------------------------------------
const dlCountBeforeOff=e2eWorker.dlCalls.length
// Flip UI checkbox OFF
ids.get('optAutoDownload').checked=false
ids.get('optAutoDownload').onchange()
for(let i=0;i<3;i++) await new Promise(r=>setImmediate(r))
assert.equal(saved.preset1.autoDownload,false,'autoDownload=false must persist to chrome.storage.local')
assert.equal(hosts[0].dataset.autoDownload,'false')
assert.equal(ids.get('autoDownloadState').textContent,'关')

await windowObj.jingdui.loadShots([
  {name:'S04',prompt:'第四镜关闭自动下载测试_唯一标识0004',images:[{name:'01.png',base64:btoa('i4')}]},
  {name:'S05',prompt:'第五镜关闭自动下载测试_唯一标识0005',images:[{name:'01.png',base64:btoa('i5')}]}
],'EP_ToggleOff')
await ids.get('run').onclick()
assert.equal(e2eWorker.dlCalls.length,dlCountBeforeOff,'ZERO downloads when autoDownload toggle is OFF!')

// Toggle back ON via window.jingdui.setAutoDownload(true)
const toggleOnRes=await windowObj.jingdui.setAutoDownload(true)
assert.equal(toggleOnRes.autoDownload,true)
assert.equal(ids.get('optAutoDownload').checked,true)
assert.equal(ids.get('autoDownloadState').textContent,'开')

await windowObj.jingdui.loadShots([
  {name:'S06',prompt:'第六镜重新开启自动下载测试_唯一标识0006',images:[{name:'01.png',base64:btoa('i6')}]}
],'EP_ToggleOn')
await ids.get('run').onclick()
assert.equal(e2eWorker.dlCalls.length,dlCountBeforeOff+1,'Auto-download resumes immediately once toggled back ON!')
assert.equal(e2eWorker.dlCalls.at(-1).filename,'镜队/EP_ToggleOn/S06.mp4')
console.log('PASS: Auto-download toggle switches cleanly OFF (0 downloads) and back ON (persisted in storage)')

// ---------------------------------------------------------------------------
// Test C: Bridge failure falls back to DOM URL; persistent download failure
//         is non-fatal to the queue and can be retried via downloadShot()!
// ---------------------------------------------------------------------------
bridgeShouldFail=true
const dlBeforeFallback=e2eWorker.dlCalls.length
await windowObj.jingdui.loadShots([
  {name:'S07',prompt:'第七镜DOM回退测试_唯一标识0007',images:[{name:'01.png',base64:btoa('i7')}]}
],'EP_Fallback')
await ids.get('run').onclick()
assert.equal(e2eWorker.dlCalls.length,dlBeforeFallback+1)
assert.ok(e2eWorker.dlCalls.at(-1).url.includes('vlabvod.com'),'Must seamlessly fall back to DOM <video src> if bridge resolver fails')
bridgeShouldFail=false

// All 3 attempts fail on S08 -> S08 records downloadStatus='failed', queue STILL proceeds to S09!
failAllDownloads=true
await windowObj.jingdui.loadShots([
  {name:'S08',prompt:'第八镜下载全败但不中断队列_唯一标识0008',images:[{name:'01.png',base64:btoa('i8')}]},
  {name:'S09',prompt:'第九镜队列继续生成并下载_唯一标识0009',images:[{name:'01.png',base64:btoa('i9')}]}
],'EP_NonFatal')

// Turn off failAllDownloads right as S09 starts submitting so S08 fails all 3 attempts while S09 succeeds!
const prevSubmitClick=submitBtn.click
submitBtn.click=()=>{
  prevSubmitClick()
  if(editorText.includes('第九镜')) failAllDownloads=false
}
await ids.get('run').onclick()
submitBtn.click=prevSubmitClick

const stNonFatal=await windowObj.jingdui.status()
assert.equal(stNonFatal.counts.done,2,'Queue MUST NOT abort when one shot fails all download retries')
assert.equal(stNonFatal.jobs[0].downloadStatus,'failed')
assert.equal(stNonFatal.jobs[1].downloadStatus,'done')

// Manual retry of S08 via window.jingdui.downloadShot('S08') succeeds cleanly!
const retryS08=await windowObj.jingdui.downloadShot('S08')
assert.equal(retryS08.ok,true)
assert.equal(retryS08.filename,'/Users/test/Downloads/镜队/EP_NonFatal/S08.mp4')
const auditFinal=await windowObj.jingdui.audit({shot:'S08',limit:5})
assert.equal(auditFinal.generations[0].downloadStatus,'done')
console.log('PASS: DOM fallback, non-fatal queue resilience on download failure, and manual downloadShot() retry all verified!')

// ---------------------------------------------------------------------------
// Test D: Collapsed 2-thumb fan hiding 8 leftover images in React `resources`!
//         Verifies:
//         1) diagnose() surfaces real bridgeCount=8 (not hidden behind 2 DOM thumbs)
//         2) Pre-upload zero-residue gate clears all 8 via bridge onRemove(id) BEFORE uploading next shot
//         3) Post-upload exact-count gate verifies real resources.length === expected (3)
//         4) Stuck residue hard-blocks submission instead of mixing old images into next shot!
// ---------------------------------------------------------------------------
let liveComposerResources=Array.from({length:8},(_,i)=>({
  id:'old-res-'+(i+1),
  type:'image',
  name:`old_shot_img_${i+1}.png`,
  uploading:false
}))
let refuseClearIds=new Set()
const refRootMock={
  className:'references-mOMbyk',
  __reactFiber$refs:{
    memoizedProps:{
      onRemove(id){
        if(refuseClearIds.has(id)) return
        liveComposerResources=liveComposerResources.filter(r=>r.id!==id)
        uploadedRefCount=Math.min(2,liveComposerResources.length)
      }
    },
    return:{
      memoizedProps:{
        get resources(){return liveComposerResources}
      },
      return:null
    }
  }
}
uploadedRefCount=2 // Collapsed fan DOM only shows 2 thumbnails even though 8 images are inside!
composerArea.querySelector=sel=>sel.includes('data-content-generator-references')?refRootMock:null
const origDocQuerySelector=documentObj.querySelector
documentObj.querySelector=sel=>{
  if(sel==='[aria-label="生成"]') return composerArea
  if(sel.includes('data-content-generator-references')) return refRootMock
  return origDocQuerySelector(sel)
}
const origFileDispatch=fileInput.dispatchEvent
fileInput.dispatchEvent=ev=>{
  origFileDispatch(ev)
  if(ev?.type==='change'&&fileInput.files?.length){
    for(let i=0;i<fileInput.files.length;i++){
      liveComposerResources.push({
        id:'new-res-'+Date.now()+'-'+i,
        type:'image',
        name:fileInput.files[i].name,
        uploading:false
      })
    }
    uploadedRefCount=Math.min(2,liveComposerResources.length)
  }
}

// 1) diagnose() reports true bridgeCount=8 despite only 2 collapsed DOM thumbs!
const diagWith8=await windowObj.jingdui.diagnose()
assert.equal(diagWith8.references.bridgeCount,8,'diagnose() must reveal true 8 resources hidden inside collapsed stack')
assert.equal(diagWith8.references.empty,false)

// 2) Running a 3-image shot MUST clear all 8 leftover images FIRST, then upload ONLY its 3 images!
let submittedRefCounts=[]
const prevSubmitClick2=submitBtn.click
submitBtn.click=()=>{
  submittedRefCounts.push(liveComposerResources.length)
  prevSubmitClick2()
}
await windowObj.jingdui.loadShots([
  {
    name:'S10',
    prompt:'第十镜折叠栈8图彻底清理验证_唯一标识0010',
    images:[
      {name:'01_a.png',base64:btoa('a')},
      {name:'02_b.png',base64:btoa('b')},
      {name:'03_c.png',base64:btoa('c')}
    ]
  }
],'EP_ClearGate')
await ids.get('run').onclick()
submitBtn.click=prevSubmitClick2
assert.deepEqual(submittedRefCounts,[3],'S10 MUST submit with ONLY its own 3 images — all 8 old images cleared first!')

// 3) Hard zero-residue gate: if 1 old image refuses to clear, queue MUST pause & NOT upload/contaminate!
liveComposerResources=[{id:'stuck-1',type:'image',name:'stuck.png',uploading:false}]
uploadedRefCount=1
refuseClearIds=new Set(['stuck-1'])
const submitBeforeBlocked=submitSeq
await windowObj.jingdui.loadShots([
  {
    name:'S11',
    prompt:'第十一镜残留拦截测试_唯一标识0011',
    images:[{name:'01_new.png',base64:btoa('new')}]
  }
],'EP_HardGate')
await ids.get('run').onclick()
assert.equal(submitSeq,submitBeforeBlocked,'MUST NOT submit when an old reference image fails to clear!')
const stBlocked=await windowObj.jingdui.status()
assert.match(stBlocked.statusText,/仍有 1 张旧参考图未清空|旧图未能清空/)
refuseClearIds.clear()
console.log('PASS: 8 hidden images inside collapsed stack cleared via Main-World bridge, exact count verified, and uncleared residue hard-blocks contamination!')

// ---------------------------------------------------------------------------
// Test E: Auto-convert @文件名.png / @文件名 / @图片1 / @图2 / @CH01C into REAL
//         Jimeng Tiptap `referenceMentionTag` nodes bound to resource UUIDs,
//         protect emails/unknown @, keep poll/probeShot matching, and honor toggle!
// ---------------------------------------------------------------------------
let lastTiptapDoc=null
let tiptapText=''
function renderTiptapDocToText(doc,withAt=false){
  if(!doc||!Array.isArray(doc.content)) return ''
  return doc.content.map(p=>{
    if(!Array.isArray(p.content)) return ''
    return p.content.map(n=>{
      if(n.type==='text') return n.text||''
      if(n.type==='referenceMentionTag'){
        const idx=liveComposerResources.findIndex(r=>r.id===n.attrs?.id)
        return (withAt?'@':'')+'图片'+(idx>=0?idx+1:'?')
      }
      return ''
    }).join('')
  }).join('\n')
}
let setContentCalls=0,clearContentCalls=0
const mockTiptapEditor={
  schema:{nodes:{referenceMentionTag:{spec:{atom:true}}}},
  getJSON:()=>lastTiptapDoc,
  commands:{
    focus(){},
    clearContent(){clearContentCalls++;lastTiptapDoc={type:'doc',content:[{type:'paragraph'}]};tiptapText='';editorText=''},
    setContent(doc,opts={}){
      setContentCalls++
      assert.equal(opts.emitUpdate,true,'setContent must emitUpdate: true for Jimeng React state sync')
      // Verify ProseMirror invariant: NO empty text nodes allowed!
      for(const p of doc.content||[]){
        for(const n of p.content||[]){
          if(n.type==='text') assert.ok(n.text.length>0,'ProseMirror forbids empty text nodes')
        }
      }
      lastTiptapDoc=doc
      // Render without '@' in editor DOM while feed card renders with '@' to test cross-format poll normalization!
      tiptapText=renderTiptapDocToText(doc,false)
      editorText=tiptapText
      return true
    }
  }
}
const origComposerQS=composerArea.querySelector
composerArea.querySelector=sel=>{
  if(sel.includes('ProseMirror')||sel.includes('提示词')) return tiptapEditorEl
  return origComposerQS(sel)
}
const tiptapEditorEl={
  isContentEditable:true,
  editor:mockTiptapEditor,
  get innerText(){return tiptapText},
  set innerText(v){tiptapText=v;editorText=v},
  focus(){},
  blur(){},
  matches:s=>s.includes('contenteditable=true'),
  closest:s=>s==='[aria-label="生成"]'?composerArea:null,
  contains:()=>false,
  querySelector:()=>null,
  getClientRects:()=>[1],
  dispatchEvent(){}
}
const origDocQSA=documentObj.querySelectorAll
documentObj.querySelectorAll=sel=>{
  if(sel.includes('textarea')||sel.includes('提示词')) return [tiptapEditorEl]
  return origDocQSA(sel)
}
// Provide document.createRange / execCommand / getSelection for contenteditable clearing
e2eCtx.getSelection=()=>({removeAllRanges(){},addRange(){}})
documentObj.createRange=()=>({selectNodeContents(){},collapse(){}})
documentObj.execCommand=(cmd,_,val)=>{
  if(cmd==='delete'){tiptapText='';editorText='';return true}
  if(cmd==='insertText'){tiptapText=val;editorText=val;return true}
  return true
}
// When submitBtn clicks in Test E, create feed card with '@' format (different from editor's no-'@' text!)
let submittedMentionResIds=[]
const prevSubmitClick3=submitBtn.click
submitBtn.click=()=>{
  submitSeq++
  submittedMentionResIds=liveComposerResources.map(r=>r.id)
  const recKey='rec-mention-'+submitSeq
  const tosId='oMentionVidKey000000'+submitSeq
  const feedRendered=lastTiptapDoc?renderTiptapDocToText(lastTiptapDoc,true):tiptapText
  const built=buildJimengCard(recKey,feedRendered,tosId)
  generatedCards.push(built)
}

liveComposerResources=[]
uploadedRefCount=0
const realStylePrompt=
  '【视频 5】\n\n'+
  '参考图绑定：@01_ENV07-京北中央剧院后台明亮化妆间空镜.png（主场景）；'+
  '@02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图（无后缀也匹配）；'+
  '@CH05（角色编号短写）；@图1 与 @图片3 互动，忽略邮箱 test@studio.com 和 @不存在角色。\n\n'+
  '场景描述：冬日晴朗白昼的京北中央剧院后台明亮化妆间，通透明净毫无压抑感，5600K自然窗光洒满空间。'

await windowObj.jingdui.loadShots([
  {
    name:'S12',
    prompt:realStylePrompt,
    images:[
      {name:'01_ENV07-京北中央剧院后台明亮化妆间空镜.png',base64:btoa('env07')},
      {name:'02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png',base64:btoa('ch01c')},
      {name:'03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png',base64:btoa('ch05')}
    ]
  }
],'EP_Mentions')

await ids.get('run').onclick()

// Verify all 5 mentions (@01_ENV07...png, @02_CH01C...(no ext), @CH05, @图1, @图片3) became REAL referenceMentionTag nodes!
assert.ok(lastTiptapDoc,'Tiptap setContent must have been called')
const mentionNodes=lastTiptapDoc.content.flatMap(p=>p.content||[]).filter(n=>n.type==='referenceMentionTag')
assert.equal(mentionNodes.length,5,'All 5 valid @ mentions must convert to real referenceMentionTag nodes')
assert.equal(submittedMentionResIds.length,3)
assert.deepEqual(Array.from(mentionNodes,n=>n.attrs.id),[submittedMentionResIds[0],submittedMentionResIds[1],submittedMentionResIds[2],submittedMentionResIds[0],submittedMentionResIds[2]],
  'Each referenceMentionTag.attrs.id must bind to the exact corresponding uploaded resource UUID!')
assert.equal(liveComposerResources.length,0,'Post-submit cleanup must also clear all 3 references cleanly back to 0!')
// Verify email & unmatched @ stayed intact as plain text
const allTextJoined=lastTiptapDoc.content.flatMap(p=>p.content||[]).filter(n=>n.type==='text').map(n=>n.text).join('')
assert.ok(allTextJoined.includes('test@studio.com'),'Email addresses must never be broken')
assert.ok(allTextJoined.includes('@不存在角色'),'Unmatched @ tokens must remain untouched as plain text')
// Verify empty paragraph between lines was preserved cleanly
assert.equal(lastTiptapDoc.content.length,5)
assert.equal(lastTiptapDoc.content[1].content,undefined)
// Verify auto queue finished & downloaded cleanly (proving poll + probeShot + download matched despite chip rendering!)
const stMentions=await windowObj.jingdui.status()
assert.equal(stMentions.counts.done,1)
assert.equal(stMentions.jobs[0].downloadStatus,'done')
const auditMentions=await windowObj.jingdui.audit({limit:10})
assert.ok(auditMentions.events.some(e=>e.event==='shot.mentions-bound'&&e.boundCount===5))

// Verify turning autoBindMentions OFF skips Tiptap mention conversion and writes raw plain text!
setContentCalls=0
clearContentCalls=0
await windowObj.jingdui.setPreset({autoBindMentions:false})
await windowObj.jingdui.loadShots([
  {
    name:'S13',
    prompt:'关闭实图绑定测试：@01_ENV07-京北中央剧院后台明亮化妆间空镜.png 保留原文本',
    images:[{name:'01_ENV07-京北中央剧院后台明亮化妆间空镜.png',base64:btoa('env07b')}]
  }
],'EP_MentionsOff')
const fillOff=await windowObj.jingdui.fill()
assert.equal(fillOff.ok,true)
assert.ok(clearContentCalls>=1,'Pre-upload cleanup must clear any stale Tiptap mention chips cleanly')
assert.equal(setContentCalls,0,'When autoBindMentions=false, must NOT invoke Tiptap mention binding setContent')
assert.ok(tiptapText.includes('@01_ENV07-京北中央剧院后台明亮化妆间空镜.png'))
submitBtn.click=prevSubmitClick3
console.log('PASS: @文件名.png / @文件名 / @CH05 / @图1 / @图片3 auto-bind to real Tiptap referenceMentionTag UUIDs, preserve emails & paragraphs, pass poll/download, and respect toggle!')

// ---------------------------------------------------------------------------
// Test F: Direct-to-Project Auto-Download (resolveProjectSaveSubpath,
//         pickUniqueFileName _v002 non-overwrite, direct FileSystemDirectoryHandle
//         write without chrome.downloads, and automatic fallback on missing
//         permission or HTTP fetch error)
// ---------------------------------------------------------------------------
function makeVirtualDir(name,initialEntries={}){
  const dirs=new Map()
  const files=new Map()
  let permState='granted'
  for(const [k,v] of Object.entries(initialEntries)){
    if(v&&typeof v==='object'&&typeof v.getFileHandle==='function') dirs.set(k,v)
    else files.set(k,Buffer.isBuffer(v)?v:Buffer.from(String(v)))
  }
  const handle={
    name,
    kind:'directory',
    _dirs:dirs,
    _files:files,
    setPermission(p){permState=p},
    async queryPermission(){return permState},
    async getDirectoryHandle(seg,{create=false}={}){
      if(dirs.has(seg)) return dirs.get(seg)
      if(!create){const err=Error('Not found: '+seg);err.name='NotFoundError';throw err}
      const child=makeVirtualDir(seg)
      dirs.set(seg,child)
      return child
    },
    async getFileHandle(seg,{create=false}={}){
      if(!files.has(seg)&&!create){
        const err=Error('Not found: '+seg);err.name='NotFoundError';throw err
      }
      if(!files.has(seg)) files.set(seg,Buffer.alloc(0))
      return {
        name:seg,
        kind:'file',
        async createWritable(){
          const chunks=[]
          return {
            async write(data){
              if(data&&typeof data.arrayBuffer==='function'){
                chunks.push(Buffer.from(await data.arrayBuffer()))
              }else if(data instanceof Uint8Array){
                chunks.push(Buffer.from(data))
              }else{
                chunks.push(Buffer.from(String(data)))
              }
            },
            async close(){files.set(seg,Buffer.concat(chunks))},
            async abort(){}
          }
        }
      }
    }
  }
  return handle
}

// 1. Subpath routing checks across project root, episodes/, EP001/, videos/, CJK names, image vs video
const resolveSub=vm.runInContext('resolveProjectSaveSubpath',worker.workerCtx)
const extractEp=vm.runInContext('extractEpisodeCode',worker.workerCtx)
assert.equal(extractEp('EP001-S01','偏爱藏进深夜'),'EP001')
assert.equal(extractEp('S05','网恋EP002提交包'),'EP002')
assert.equal(extractEp('DEEP01','test'),null)
assert.deepEqual(Array.from(resolveSub('网恋掉马后',true,'EP001-S01','偏爱藏进深夜','video')),['episodes','EP001','videos'])
assert.deepEqual(Array.from(resolveSub('网恋掉马后',true,'EP001-S01','偏爱藏进深夜','image')),['episodes','EP001','images'])
assert.deepEqual(Array.from(resolveSub('episodes',false,'EP003-S02','偏爱藏进深夜','video')),['EP003','videos'])
assert.deepEqual(Array.from(resolveSub('EP001',false,'S01','EP001','video')),['videos'])
assert.deepEqual(Array.from(resolveSub('videos',false,'EP001-S01','EP001','video')),[])

// 2. Direct write to virtual project directory with _v002 non-overwrite + graceful fallback!
const projRoot=makeVirtualDir('网恋掉马后',{episodes:makeVirtualDir('episodes')})
let fetchFailHttp=false
let activeSaveRec={dir:projRoot,id:'save-proj-1',name:'网恋掉马后',hasEpisodesDir:true,updatedAt:Date.now()}

const projWorker=buildWorkerHarness({behavior:()=>'instant'})
// Wire virtual save directory resolver + mock media fetch into projWorker context
projWorker.workerCtx.SAVE_DIR_KEY_PREFIX='save-dir:'
projWorker.workerCtx.GLOBAL_SAVE_DIR_KEY='save-dir-default'
projWorker.workerCtx.resolveSaveDirectoryRecord=async()=>activeSaveRec
projWorker.workerCtx.clearSaveDirectoryRecords=async()=>{activeSaveRec=null;return true}
const origProjFetch=projWorker.workerCtx.fetch
projWorker.workerCtx.fetch=async(url,opts)=>{
  if(String(url).startsWith('chrome-extension://')) return origProjFetch(url,opts)
  if(fetchFailHttp) return {ok:false,status:403}
  const bytes=Buffer.from('FAKE_MP4_BYTES_FOR_'+url)
  return {
    ok:true,
    status:200,
    async blob(){
      return {
        size:bytes.length,
        async arrayBuffer(){return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}
      }
    }
  }
}

const canvasSenderUrl='https://jimeng.jianying.com/ai-tool/ai-canvas/7e3472c7-2a0c-4b44-abf7-b7e7d92d54d8'
const stBound=await projWorker.send({op:'save-directory-status'},canvasSenderUrl)
assert.equal(stBound.value.bound,true)
assert.equal(stBound.value.name,'网恋掉马后')
assert.equal(stBound.value.permission,true)
assert.equal(stBound.value.hasEpisodesDir,true)

// First download writes straight to 网恋掉马后/episodes/EP001/videos/EP001-S01.mp4 — ZERO chrome.downloads calls!
const direct1=await projWorker.send({
  op:'download-media',
  url:'https://v9-artist.vlabvod.com/clean/ep001_s01.mp4',
  filename:'镜队/偏爱藏进深夜/EP001-S01.mp4',
  fallbackFilename:'jingdui/EP001-S01.mp4',
  baseName:'EP001-S01.mp4',
  shot:'EP001-S01',
  folderName:'偏爱藏进深夜',
  mediaType:'video'
},canvasSenderUrl)
assert.equal(direct1.value.ok,true)
assert.equal(direct1.value.savedToProject,true)
assert.equal(direct1.value.filename,'网恋掉马后/episodes/EP001/videos/EP001-S01.mp4')
assert.equal(projWorker.dlCalls.length,0,'Direct project write must NOT invoke chrome.downloads')
const ep001VideosDir=projRoot._dirs.get('episodes')._dirs.get('EP001')._dirs.get('videos')
assert.ok(ep001VideosDir._files.has('EP001-S01.mp4'))

// Second download of same shot auto-increments to EP001-S01_v002.mp4 without overwriting!
const direct2=await projWorker.send({
  op:'download-media',
  url:'https://v3-dreamnia.jimeng.com/clean/ep001_s01_redo.mp4',
  filename:'镜队/偏爱藏进深夜/EP001-S01.mp4',
  fallbackFilename:'jingdui/EP001-S01.mp4',
  baseName:'EP001-S01.mp4',
  shot:'EP001-S01',
  folderName:'偏爱藏进深夜',
  mediaType:'video'
},canvasSenderUrl)
assert.equal(direct2.value.savedToProject,true)
assert.equal(direct2.value.filename,'网恋掉马后/episodes/EP001/videos/EP001-S01_v002.mp4')
assert.ok(ep001VideosDir._files.has('EP001-S01.mp4'),'Original v1 file must stay intact!')
assert.ok(ep001VideosDir._files.has('EP001-S01_v002.mp4'),'Second take must write as _v002!')
assert.notEqual(
  ep001VideosDir._files.get('EP001-S01.mp4').toString(),
  ep001VideosDir._files.get('EP001-S01_v002.mp4').toString()
)

// Permission expired -> gracefully falls back to chrome.downloads without losing the video!
projRoot.setPermission('prompt')
const permFallback=await projWorker.send({
  op:'download-media',
  url:'https://v9-artist.vlabvod.com/clean/ep001_s02.mp4',
  filename:'镜队/偏爱藏进深夜/EP001-S02.mp4',
  fallbackFilename:'jingdui/EP001-S02.mp4',
  baseName:'EP001-S02.mp4',
  shot:'EP001-S02',
  folderName:'偏爱藏进深夜',
  mediaType:'video'
},canvasSenderUrl)
assert.equal(permFallback.value.state,'complete')
assert.equal(permFallback.value.savedToProject,false)
assert.equal(permFallback.value.saveDirFallbackReason,'permission-required')
assert.equal(projWorker.dlCalls.length,1)

// HTTP 403 on SW fetch -> gracefully falls back to chrome.downloads!
projRoot.setPermission('granted')
fetchFailHttp=true
const httpFallback=await projWorker.send({
  op:'download-media',
  url:'https://v9-artist.vlabvod.com/clean/ep001_s03.mp4',
  filename:'镜队/偏爱藏进深夜/EP001-S03.mp4',
  fallbackFilename:'jingdui/EP001-S03.mp4',
  baseName:'EP001-S03.mp4',
  shot:'EP001-S03',
  folderName:'偏爱藏进深夜',
  mediaType:'video'
},canvasSenderUrl)
assert.equal(httpFallback.value.state,'complete')
assert.equal(httpFallback.value.savedToProject,false)
assert.equal(httpFallback.value.saveDirFallbackReason,'http-403')
assert.equal(projWorker.dlCalls.length,2)
fetchFailHttp=false

// Clear save directory -> resets cleanly!
const clearedSt=await projWorker.send({op:'clear-save-directory'},canvasSenderUrl)
assert.equal(clearedSt.value.bound,false)
const afterClearSt=await projWorker.send({op:'save-directory-status'},canvasSenderUrl)
assert.equal(afterClearSt.value.bound,false)

// Verify E2E bridge API getSaveDirectory() / clearSaveDirectory() exist and return structured status
const saveDirBridge=await windowObj.jingdui.getSaveDirectory()
assert.equal(saveDirBridge.ok,true)
assert.equal(typeof saveDirBridge.saveDirectory.bound,'boolean')
const clearDirBridge=await windowObj.jingdui.clearSaveDirectory()
assert.equal(clearDirBridge.ok,true)
assert.equal(clearDirBridge.saveDirectory.bound,false)
console.log('PASS: Direct-to-project auto-download routes to episodes/EPxxx/videos/, increments _v002 without overwrite, and falls back cleanly on permission/HTTP failure!')
