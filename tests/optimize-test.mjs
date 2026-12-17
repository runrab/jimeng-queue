import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// =============================================================================
// 1. bridge.js: Canvas Store Caching, Invalidation & Canvas Image Download Fix
// =============================================================================
{
  const attrs=new Map()
  const listeners=new Map()
  const docEl={
    setAttribute:(k,v)=>attrs.set(k,String(v)),
    getAttribute:k=>attrs.has(k)?attrs.get(k):null,
    removeAttribute:k=>attrs.delete(k)
  }

  let fiberWalkVisits=0
  let destroyed=false
  const nodesMap=new Map([
    ['node_v1',{
      data:{
        data:{
          resourceId:'res_1',
          resourceBatches:[{resourceIds:['res_1']}]
        }
      }
    }]
  ])
  let flowInst={
    disposed:false,
    getNode:id=>nodesMap.get(id)||null
  }
  const serverMap=new Map([
    ['res_1',{status:200,urls:{origin_url:'https://cdn.example/img_orig.png'}}]
  ])
  const queueMap=new Map([
    ['res_1',{rank:{position:120,total:800,estimatedWaitMs:360000}}]
  ])
  const resTracker={
    get destroyed(){return destroyed},
    localResourceById:new Map(),
    runtimeResourceIdByNodeId:new Map([['node_v1','res_1']]),
    generationQueueByResourceId:queueMap,
    stateStore:{
      getState:()=>({
        serverResourceById:serverMap,
        diagnosticCounts:{runningCount:1,pendingRequestCount:0,failedCount:0}
      })
    }
  }
  const histStore={
    store:{getState:()=>({persistedByResourceId:new Map(),indicator:'ok'})}
  }
  const makeFiber=(value,child=null)=>({
    get memoizedProps(){
      fiberWalkVisits++
      return {value}
    },
    child,
    sibling:null
  })
  const rootFiber=makeFiber(resTracker,makeFiber(histStore,null))
  let surfEl={
    isConnected:true,
    __reactFiber$1:{memoizedProps:{value:{instance:flowInst}},return:null}
  }
  const rootEl={
    isConnected:true,
    __reactContainer$1:{current:rootFiber}
  }

  // Canvas image node with download service on fiber (previously unreachable dead code!)
  const imgDownloadSvc={
    _getUseCommerceBenefitsType:()=>'free_benefit',
    _aigcImageDownloadTask:{
      resolveImageDownload:async({itemId})=>({
        ok:true,
        value:{url:'https://cdn.example/clean_'+itemId+'.png',format:'png'}
      })
    }
  }
  const canvasImgNodeEl={
    dataset:{nodeId:'node_img1',id:'node_img1'},
    __reactFiber$1:{
      memoizedProps:{
        _aigcResourceDownloadService:imgDownloadSvc,
        record:{itemList:[{id:'img_a'},{id:'img_b'}]}
      },
      return:null
    }
  }
  const canvasImgFallbackNodeEl={
    dataset:{nodeId:'node_v1',id:'node_v1'},
    __reactFiber$1:{memoizedProps:{},return:null}
  }

  const doc={
    documentElement:docEl,
    body:rootEl,
    addEventListener(ev,fn){
      if(!listeners.has(ev)) listeners.set(ev,new Set())
      listeners.get(ev).add(fn)
    },
    removeEventListener(ev,fn){listeners.get(ev)?.delete(fn)},
    dispatchEvent(ev){
      for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev)
    },
    querySelector(sel){
      if(sel==='.infinite-flow-react__surface') return surfEl
      if(sel==='#root') return rootEl
      return null
    },
    querySelectorAll(sel){
      if(sel.includes('Canvas node')) return [canvasImgNodeEl,canvasImgFallbackNodeEl]
      return []
    },
    getElementById:()=>null
  }
  const win={}
  const ctx=vm.createContext({
    window:win,
    document:doc,
    Event:class Event{constructor(t){this.type=t}},
    Date,Math,Error,Number,String,Set,Map,Array,Object,RegExp,JSON,Promise,
    setTimeout,clearTimeout
  })
  vm.runInContext(read('bridge.js'),ctx)

  const askCanvasState=(req={})=>{
    const id='req_'+Math.random().toString(36).slice(2,7)
    let out=null
    doc.addEventListener('jingdui:canvas-state-res-'+id,()=>{
      out=JSON.parse(docEl.getAttribute('data-jingdui-canvas-state-res-'+id))
    })
    docEl.setAttribute('data-jingdui-canvas-state-req-'+id,JSON.stringify(req))
    docEl.setAttribute('data-jingdui-canvas-state-req-id',id)
    doc.dispatchEvent(new ctx.Event('jingdui:canvas-state-req'))
    return out
  }

  // First call walks the fiber tree once
  const r1=askCanvasState({nodeId:'node_v1'})
  assert.equal(r1.ok,true)
  assert.equal(r1.phase,'processing')
  assert.equal(r1.queueRank.position,120)
  assert.equal(r1.mediaUrl,'https://cdn.example/img_orig.png')
  const visitsAfterFirst=fiberWalkVisits
  assert.ok(visitsAfterFirst>=2)

  // Next 10 calls must hit cache with ZERO additional fiber walks!
  for(let i=0;i<10;i++){
    const r=askCanvasState({nodeId:'node_v1'})
    assert.equal(r.ok,true)
    assert.equal(r.resourceId,'res_1')
  }
  assert.equal(fiberWalkVisits,visitsAfterFirst,'Cached Canvas stores must skip BFS fiber walk on subsequent polls!')

  // Destroyed tracker invalidates cache and triggers a fresh walk
  destroyed=true
  askCanvasState({nodeId:'node_v1'})
  assert.ok(fiberWalkVisits>visitsAfterFirst,'Destroyed resTracker must invalidate Canvas store cache')
  destroyed=false

  // Newly mounted node missing from stale cached flowInst triggers automatic force-refresh
  const visitsBeforeMiss=fiberWalkVisits
  askCanvasState({nodeId:'node_v1'}) // warm cache
  const visitsAfterWarm=fiberWalkVisits
  const newFlow={disposed:false,getNode:id=>id==='node_brand_new'?{data:{data:{totalResourceCount:0,resourceBatches:[]}}}:nodesMap.get(id)||null}
  surfEl.__reactFiber$1.memoizedProps.value.instance=newFlow
  const rMiss=askCanvasState({nodeId:'node_brand_new'})
  assert.equal(rMiss.nodeFound,true,'Cache miss on nodeId must auto-refresh flowInst')
  assert.equal(rMiss.phase,'empty')
  assert.ok(fiberWalkVisits>visitsAfterWarm)

  // Canvas image resolution via _aigcImageDownloadTask (formerly dead code nested inside video branch!)
  const askMediaResolve=req=>new Promise(resolve=>{
    const id='m_'+Math.random().toString(36).slice(2,7)
    doc.addEventListener('jingdui:media-resolve-res-'+id,()=>{
      resolve(JSON.parse(docEl.getAttribute('data-jingdui-media-res-'+id)))
    })
    docEl.setAttribute('data-jingdui-media-req-'+id,JSON.stringify(req))
    docEl.setAttribute('data-jingdui-media-req-id',id)
    doc.dispatchEvent(new ctx.Event('jingdui:media-resolve-req'))
  })
  const imgRes=await askMediaResolve({surface:'canvas',nodeId:'node_img1',mediaType:'image'})
  assert.equal(imgRes.ok,true,'Canvas image download service must resolve watermark-free image URLs')
  assert.equal(imgRes.items.length,2)
  assert.equal(imgRes.items[0].url,'https://cdn.example/clean_img_a.png')
  assert.equal(imgRes.items[0].format,'png')

  // Canvas image fallback to canvas_resource_store origin_url
  const imgFb=await askMediaResolve({surface:'canvas',nodeId:'node_v1',mediaType:'image'})
  assert.equal(imgFb.ok,true)
  assert.equal(imgFb.items[0].source,'canvas_resource_store')
  assert.equal(imgFb.items[0].url,'https://cdn.example/img_orig.png')

  console.log('PASS: bridge.js Canvas store O(1) caching, invalidation, and Canvas image download fix verified')
}

// =============================================================================
// 2. page.js & canvas.js: progressInfo live percentage & queue/generating state
// =============================================================================
{
  const elBase={getClientRects:()=>[1],matches:()=>false,closest:()=>null}
  let badgeText='42%'
  let bodyQueued=false
  const doc={
    body:{innerText:''},
    querySelector:s=>s==='[aria-label="创作类型"]'?{innerText:'视频生成'}:null,
    querySelectorAll(s){
      if(s.includes('progress-badge')&&badgeText) return [{...elBase,innerText:badgeText}]
      return []
    },
    createTreeWalker:()=>{
      let done=false
      return {
        currentNode:{textContent:bodyQueued?'生成队列拥挤，排队中':'',parentElement:{closest:()=>null}},
        nextNode(){if(done) return false;done=true;return bodyQueued}
      }
    }
  }
  const ctx=vm.createContext({
    document:doc,
    NodeFilter:{SHOW_TEXT:4},
    URLSearchParams,
    location:{origin:'https://jimeng.jianying.com',pathname:'/ai-tool/generate',search:'?type=video'},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'}),
    Date,Math,Error,Number,String,Set,Map,Array,Object,RegExp
  })
  vm.runInContext(read('guard.js')+'\n'+read('page.js'),ctx)
  const gCfg={origin:'https://jimeng.jianying.com',pathname:'/ai-tool/generate',scope:'default',mediaType:'video',result:'video',text:'textarea',submit:'button'}
  const p1=ctx.page('progressInfo',gCfg)
  assert.equal(p1.percent,'42%')
  assert.equal(p1.queued,false)
  badgeText=''
  bodyQueued=true
  const p2=ctx.page('progressInfo',gCfg)
  assert.equal(p2.percent,null)
  assert.equal(p2.queued,true)

  // Canvas progressInfo distinguishes queued vs generating
  let csState='queued'
  const cNode={
    dataset:{nodeId:'node_c1',id:'node_c1',selected:'false'},
    className:'react-flow__node react-flow__node-video',
    innerText:'',
    hasAttribute:()=>false,
    getAttribute:k=>k==='aria-roledescription'?'Canvas node':k==='aria-label'?'视频 node: EP001-S01':null,
    querySelectorAll:s=>s==='[data-canvas-content-state]'?[{getAttribute:()=>csState,innerText:'',textContent:''}]:[],
    querySelector:()=>null
  }
  const cDoc={
    getElementById:()=>null,
    querySelector:s=>s.includes('node_c1')?cNode:null,
    querySelectorAll:s=>s.includes('Canvas node')?[cNode]:[]
  }
  const cCtx=vm.createContext({
    document:cDoc,
    location:{origin:'https://jimeng.jianying.com',pathname:'/ai-tool/ai-canvas/proj-p'},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'}),
    Date,Math,Error,Number,String,Set,Map,WeakMap,Array,Object,RegExp
  })
  vm.runInContext(read('guard.js')+'\n'+read('canvas.js'),cCtx)
  const cCfg={origin:'https://jimeng.jianying.com',scope:'canvas:proj-p',surface:'canvas',mediaType:'video'}
  const cp1=cCtx.canvasPage('progressInfo',cCfg,'node_c1')
  assert.equal(cp1.contentState,'queued')
  assert.equal(cp1.queued,true)
  assert.equal(cp1.generating,false)
  csState='generating'
  const cp2=cCtx.canvasPage('progressInfo',cCfg,'node_c1')
  assert.equal(cp2.contentState,'generating')
  assert.equal(cp2.generating,true)

  console.log('PASS: page.js & canvas.js progressInfo detects percentage, queued, and generating stages')
}

// =============================================================================
// Shared Harness for queue.js End-to-End Optimization Tests
// =============================================================================
function makeMockEl(id=''){
  const attrs=new Map()
  const listeners=new Map()
  const el={
    id,hidden:false,disabled:false,value:'',textContent:'',innerHTML:'',title:'',checked:false,
    dataset:{},files:[],style:{},isConnected:true,
    setAttribute(k,v){attrs.set(k,String(v))},
    getAttribute:k=>attrs.has(k)?attrs.get(k):null,
    removeAttribute:k=>attrs.delete(k),
    addEventListener(ev,fn){
      if(!listeners.has(ev)) listeners.set(ev,new Set())
      listeners.get(ev).add(fn)
    },
    removeEventListener(ev,fn){listeners.get(ev)?.delete(fn)},
    dispatchEvent(ev){
      for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev)
    },
    click(){
      if(this.disabled) return
      if(typeof this.onclick==='function') this.onclick({isTrusted:true,target:this,currentTarget:this,preventDefault(){}})
      for(const fn of [...(listeners.get('click')||[])]) fn({isTrusted:true,target:this,currentTarget:this,preventDefault(){}})
    },
    replaceChildren(...kids){this.children=kids},
    querySelectorAll:()=>[],
    querySelector:()=>null,
    focus(){},blur(){}
  }
  return el
}

async function createPanelHarness({
  surface='generate',
  hostname='jimeng.jianying.com',
  pathname='/ai-tool/generate',
  savedStorage={},
  pageImpl,
  bridgeCanvasStateFn,
  dirRequestImpl,
  downloadImpl
}={}){
  const saved={...savedStorage}
  const ids=new Map()
  const allIds=[
    'fold','body','count','status','resume','recent','start','fill','clearOne','sendOne','batch','run','stop','folder',
    'retryFailedBtn','queueOrderToggle','queueOrderDrawer','orderSummary','orderClearInsBtn','orderDragHint','queueOrderList',
    'presetSection','presetToggle','presetDrawer','surfaceBadge','presetSummary','optAutoZero','optAutoBindMentions',
    'optAllowPaidFill','optMediaType','optRefMode','optFreeModel','optRatio','optResolution','optDuration','optOnGenFail',
    'applyPresetBtn','autoDownloadBar','optAutoDownload','autoDownloadState','autoDownloadHint','autoSaveDirBtn','autoSaveDirClearBtn',
    'canvasSection','canvasToggle','canvasDrawer','canvasBadge','canvasNewVideoBtn','canvasNewImageBtn','canvasUploadAllBtn',
    'canvasModeAuto','canvasModeFirstLast','canvasModeOmni','canvasSelBar','canvasFitBtn','canvasStageBtn','canvasQueueBlanksBtn',
    'canvasCheckSelBtn','canvasDownloadAllBtn','canvasSearch','canvasStrategyBtn','canvasFilterAll','canvasFilterReady',
    'canvasFilterBlank','canvasFilterFailed','canvasRefreshBtn','canvasNodeList','canvasUploadFiles',
    'patchSection','patchToggle','patchDrawer','patchBadge','patchPasteBtn','patchPromptBtn','patchLibBtn','patchRemoveInsBtn',
    'patchClearBtn','patchTabs','patchInput','patchName','patchDuration','patchRatio','patchAddImgBtn','patchMatHint',
    'patchMatList','patchAllowPaid','patchKeepRefsWrap','patchKeepRefs','patchFillBtn','patchLoadQueueBtn','patchFiles','patchLibFolder',
    'auditSection','auditToggle','auditDrawer','auditBadge','tabGens','tabEvents','auditReconcileBtn','auditScopeBtn',
    'auditCopyBtn','auditCsvBtn','auditJsonBtn','auditClearBtn','auditSummary','auditList',
    'jdModal','jdModalCard','jdModalIcon','jdModalTitle','jdModalMsg','jdModalDetail','jdModalCancel','jdModalOk','dragOutToast'
  ]
  for(const id of allIds) ids.set(id,makeMockEl(id))
  const mainEl=makeMockEl('main')
  const host=makeMockEl('jingdui-video-panel')
  const shadow={
    innerHTML:'',
    getElementById:id=>ids.get(id)||null,
    querySelector:s=>s==='main'?mainEl:null
  }
  host.attachShadow=()=>shadow

  const docListeners=new Map()
  const docEl=makeMockEl('html')
  const doc={
    visibilityState:'visible',
    documentElement:docEl,
    body:{append(){},querySelector:()=>null,querySelectorAll:()=>[]},
    getElementById:id=>id==='jingdui-video-panel'?host:null,
    querySelector:()=>null,
    querySelectorAll:()=>[],
    addEventListener(ev,fn){
      if(!docListeners.has(ev)) docListeners.set(ev,new Set())
      docListeners.get(ev).add(fn)
    },
    removeEventListener(ev,fn){docListeners.get(ev)?.delete(fn)},
    dispatchEvent(ev){
      for(const fn of [...(docListeners.get(ev.type)||[])]) fn(ev)
    }
  }

  const downloads=[]
  const chrome={
    runtime:{
      id:'test-ext',
      onMessage:{addListener(){}},
      async sendMessage(msg){
        if(msg.op==='panel') return {value:{html:'',css:'',digest:'test-digest',downloadApiReady:true}}
        if(msg.op==='save-directory-status') return {value:{bound:false,permission:false}}
        if(msg.op==='scan-directory'&&typeof dirRequestImpl==='function'){
          try{return {value:await dirRequestImpl(msg)}}
          catch(e){return {error:e?.message||String(e)}}
        }
        if(msg.op==='download-media'){
          downloads.push(msg)
          if(typeof downloadImpl==='function') return downloadImpl(msg)
          return {value:{ok:true,state:'complete',filename:msg.filename||'镜队/out.mp4',downloadId:downloads.length}}
        }
        if(msg.op==='ping'||msg.op==='dev-check') return {ok:true,changed:false}
        return {value:null}
      }
    },
    storage:{
      onChanged:{addListener(){}},
      local:{
        async get(keys){
          if(typeof keys==='string') return keys in saved?{[keys]:saved[keys]}:{}
          if(Array.isArray(keys)){
            const out={}
            for(const k of keys) if(k in saved) out[k]=saved[k]
            return out
          }
          return {...saved}
        },
        async set(obj){Object.assign(saved,obj)},
        async remove(keys){
          for(const k of (Array.isArray(keys)?keys:[keys])) delete saved[k]
        }
      }
    }
  }

  // Hook bridge synchronous canvas-state & async media-resolve events
  if(typeof bridgeCanvasStateFn==='function'){
    doc.addEventListener('jingdui:canvas-state-req',()=>{
      const id=docEl.getAttribute('data-jingdui-canvas-state-req-id')
      if(!id) return
      const req=JSON.parse(docEl.getAttribute('data-jingdui-canvas-state-req-'+id)||'{}')
      docEl.removeAttribute('data-jingdui-canvas-state-req-id')
      docEl.removeAttribute('data-jingdui-canvas-state-req-'+id)
      const res=bridgeCanvasStateFn(req)||{ok:false}
      docEl.setAttribute('data-jingdui-canvas-state-res-'+id,JSON.stringify({id,...res}))
      doc.dispatchEvent(new ctx.Event('jingdui:canvas-state-res-'+id))
    })
  }
  doc.addEventListener('jingdui:refs-req',()=>{
    const id=docEl.getAttribute('data-jingdui-refs-req-id')
    if(!id) return
    docEl.removeAttribute('data-jingdui-refs-req-id')
    docEl.removeAttribute('data-jingdui-refs-req-'+id)
    docEl.setAttribute('data-jingdui-refs-res-'+id,JSON.stringify({
      id,ok:true,count:0,imageCount:0,mixed:false,ids:[],names:[],remaining:0,cleared:0
    }))
    doc.dispatchEvent(new ctx.Event('jingdui:refs-res-'+id))
  })
  doc.addEventListener('jingdui:media-resolve-req',()=>{
    const id=docEl.getAttribute('data-jingdui-media-req-id')
    if(!id) return
    const req=JSON.parse(docEl.getAttribute('data-jingdui-media-req-'+id)||'{}')
    docEl.removeAttribute('data-jingdui-media-req-id')
    docEl.removeAttribute('data-jingdui-media-req-'+id)
    const url=req.nodeId?('https://cdn.example/'+req.nodeId+'.mp4'):('https://cdn.example/'+(req.recordKey||'vid')+'.mp4')
    docEl.setAttribute('data-jingdui-media-res-'+id,JSON.stringify({
      id,ok:true,items:[{url,format:'mp4',source:'canvas_resource_store',watermarkFree:true}]
    }))
    doc.dispatchEvent(new ctx.Event('jingdui:media-resolve-res-'+id))
  })

  const win={addEventListener(){},removeEventListener(){}}
  let virtualNow=new Date('2026-12-17T10:00:00.000+08:00').getTime()
  const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
  fakeDate.prototype=Date.prototype
  const fastTimeout=(fn,ms=0)=>ms>=20000?setTimeout(fn,ms):(virtualNow+=Math.max(0,ms),setImmediate(fn))
  const noopInterval=()=>1
  const ctx=vm.createContext({
    window:win,
    document:doc,
    chrome,
    console,
    location:{origin:'https://'+hostname,hostname,pathname,search:surface==='canvas'?'':'?type=video',href:'https://'+hostname+pathname},
    URLSearchParams,
    Option:class Option{constructor(text,value){this.text=text;this.value=value;this.disabled=false}},
    Event:class Event{constructor(t){this.type=t}},
    File:class File{constructor(parts,name,o={}){this.name=name;this.size=16;this.type=o.type||'image/png';this.lastModified=o.lastModified||1}},
    MutationObserver:class MutationObserver{observe(){}disconnect(){}},
    requestAnimationFrame:fn=>fn(),
    setTimeout:fastTimeout,
    clearTimeout:(id)=>{clearTimeout(id);clearImmediate(id)},
    setInterval:noopInterval,
    clearInterval:()=>{},
    Date:fakeDate,Math,Error,Number,String,Set,Map,WeakMap,Array,Object,RegExp,JSON,Promise,atob,btoa,Uint8Array,
    crypto:globalThis.crypto,TextEncoder,
    performance:{now:()=>virtualNow},
    dirRequest:dirRequestImpl,
    page:pageImpl
  })
  if(surface==='canvas'){
    ctx.canvasPrepareNode=async(cfg,opts)=>({
      nodeId:opts.targetNodeId||'node_auto',
      refMode:'首尾帧',
      presetChanges:[],
      reused:true
    })
    ctx.canvasSelectNode=async(cfg,target)=>({nodeId:String(target),kind:'video',state:'blank'})
    ctx.resolveCanvasNodeTarget=(target)=>{
      const list=pageImpl('listNodes',{})
      return (list?.nodes||[]).find(n=>n.nodeId===target)||null
    }
  }
  vm.runInContext(
    read('guard.js')+'\n'+read('preset.js')+'\n'+read('audit.js')+'\n'+read('progress.js')+'\n'+
    read('queue.js').replace(/\nsyncRoute\(\)\nrouteInterval=setInterval\(syncRoute,1000\)/,'\n'),
    ctx
  )
  await ctx.mountQueue(host)

  const agentCall=(cmd,args={})=>new Promise((resolve,reject)=>{
    const id='a_'+Math.random().toString(36).slice(2,8)
    const resAttr='data-agent-res-'+id
    const onRes=()=>{
      const raw=host.getAttribute(resAttr)
      if(!raw) return
      host.removeEventListener('jingdui:agent-res',onRes)
      host.removeAttribute(resAttr)
      const pkt=JSON.parse(raw)
      if(pkt.ok) resolve(pkt.result)
      else reject(Error(pkt.error||'Agent failed'))
    }
    host.addEventListener('jingdui:agent-res',onRes)
    host.setAttribute('data-agent-req-'+id,JSON.stringify({id,cmd,args}))
    host.setAttribute('data-agent-req-id',id)
    host.dispatchEvent(new ctx.Event('jingdui:agent-req'))
  })

  return {ctx,host,ids,mainEl,saved,downloads,agentCall,cleanup:()=>{}}
}

// =============================================================================
// 3. Canvas Duplicate Title Deduplication, canvasQueue1 Persistence & Reload Auto-Restore,
//    Clean Canvas Standby, Collapsed Polling Optimization, Live QueueRank & ETA
// =============================================================================
{
  let listNodesCalls=0
  let canvasNodes=[
    {index:0,nodeId:'node_a',kind:'video',state:'blank',isBoardAsset:false,title:'视频',selected:false,ready:0,processing:0,failed:0,contentState:'empty',hasVideo:false,hasMedia:false},
    {index:1,nodeId:'node_b',kind:'video',state:'blank',isBoardAsset:false,title:'视频',selected:false,ready:0,processing:0,failed:0,contentState:'empty',hasVideo:false,hasMedia:false},
    {index:2,nodeId:'node_c',kind:'video',state:'blank',isBoardAsset:false,title:'EP001-S03',selected:false,ready:0,processing:0,failed:0,contentState:'empty',hasVideo:false,hasMedia:false}
  ]
  const makeCanvasSummary=()=>({
    total:canvasNodes.length,mediaTotal:canvasNodes.length,videoNodes:canvasNodes.length,imageNodes:0,
    readyCount:canvasNodes.filter(n=>n.ready>0).length,
    processingCount:canvasNodes.filter(n=>n.processing>0).length,
    blankCount:canvasNodes.filter(n=>n.state==='blank').length,
    failedCount:canvasNodes.filter(n=>n.state==='failed').length,
    selectedNodeId:'node_a',
    nodes:canvasNodes
  })

  let pollTick=0
  let activeNodeId=null
  let observedRankStatus=''
  const canvasPageMock=(op,cfg,data)=>{
    if(op==='routeOk') return true
    if(op==='ready') return true
    if(op==='draft') return 'EP001-S03 pre-staged canvas prompt'
    if(op==='review') return {verified:true,folded:false}
    if(op==='inspect') return true
    if(op==='listNodes'){listNodesCalls++;return makeCanvasSummary()}
    if(op==='inspectForm') return {open:true,selectedNodeId:'node_a',zeroCost:{ok:true}}
    if(op==='diagnose') return {routeOk:true,zeroCost:{ok:true}}
    if(op==='nodeState'){
      const nd=canvasNodes.find(n=>n.nodeId===data)
      return nd?{...nd}:null
    }
    if(op==='occupied') return canvasNodes.some(n=>n.processing>0)
    if(op==='quote') return true
    if(op==='submit'){
      const nid=cfg.targetNodeId||activeNodeId||'node_a'
      activeNodeId=nid
      const nd=canvasNodes.find(n=>n.nodeId===nid)
      if(nd){nd.state='processing';nd.processing=1;nd.contentState='queued'}
      pollTick=0
      return {old:[],oldKeys:[],draft:null,clickedAt:Date.now(),nodeId:nid,oldReady:0,oldFailed:0,model:'Fast',refMode:'首尾帧'}
    }
    if(op==='poll'){
      pollTick++
      const nid=data?.nodeId
      const nd=canvasNodes.find(n=>n.nodeId===nid)
      if(pollTick>=3&&nd){
        nd.state='ready';nd.processing=0;nd.ready=1;nd.hasVideo=true;nd.hasMedia=true;nd.contentState='content'
        return [nid+':r1']
      }
      return []
    }
    if(op==='mediaInfo') return {surface:'canvas',nodeId:data?.nodeId,mediaType:'video',items:[]}
    if(op==='submitToast') return null
    return true
  }

  // First mount: global directory handle fails -> Canvas must stay in calm standby without restore-failed banner!
  const h1=await createPanelHarness({
    surface:'canvas',
    pathname:'/ai-tool/ai-canvas/proj-opt',
    savedStorage:{
      'directory2:__global__':{name:'UnrelatedFolder',id:'bad_global_id'},
      audit1:{
        version:1,seq:2,
        generations:[
          {id:'G0001',seq:1,scope:'canvas:proj-opt',surface:'canvas',shot:'PRE01',status:'done',submittedAtMs:1000,completedAtMs:181000,generateDurationMs:180000,downloadStatus:'done',nodeId:'node_pre1'}
        ],
        events:[]
      }
    },
    dirRequestImpl:async()=>{throw Error('请选择直接包含 S01、S02 等子文件夹的上级目录')},
    pageImpl:canvasPageMock,
    bridgeCanvasStateFn:req=>{
      const nd=canvasNodes.find(n=>n.nodeId===req.nodeId)
      if(!nd) return {ok:true,nodeFound:false,phase:'empty',globalRunningCount:0,globalPendingCount:0}
      if(nd.state==='processing'){
        return {
          ok:true,nodeFound:true,resourceId:'res_'+nd.nodeId,phase:'processing',
          queueRank:{position:120,total:800,estimatedWaitMs:360000},
          globalRunningCount:1,globalPendingCount:0
        }
      }
      if(nd.state==='ready') return {ok:true,nodeFound:true,resourceId:'res_'+nd.nodeId,phase:'ready',globalRunningCount:0,globalPendingCount:0}
      return {ok:true,nodeFound:true,resourceId:null,phase:'empty',globalRunningCount:0,globalPendingCount:0}
    }
  })

  // Calm Canvas standby verified (no scary restore-failed error text!)
  assert.doesNotMatch(h1.ids.get('status').textContent,/请选择直接包含 S01/)
  assert.match(h1.ids.get('status').textContent,/画布模式/)

  // Queue blank nodes -> verify duplicate title deduplication & privacy-safe canvasQueue1 persistence
  const qb=await h1.agentCall('queueBlankCanvasNodes',{name:'画布优化测试'})
  assert.equal(qb.ok,true)
  assert.equal(qb.count,3)
  assert.deepEqual(qb.shots.map(s=>s.name),['视频','视频_2','EP001-S03'])
  assert.equal(new Set(qb.shots.map(s=>s.nodeId)).size,3,'Every duplicate-titled blank node must keep its own unique nodeId!')

  const persistedCq=h1.saved['canvasQueue1:canvas:proj-opt']
  assert.ok(persistedCq,'queueBlankCanvasNodes must persist canvasQueue1:<scope>')
  assert.equal(persistedCq.name,'画布优化测试')
  assert.equal(persistedCq.items.length,3)
  assert.equal('prompt' in persistedCq.items[0],false,'Persisted Canvas queue must NEVER store raw prompts!')

  // Verify Queue ETA based on audit avgDurationMs (180s × 3 = 9m)
  const stEta=await h1.agentCall('status')
  assert.ok(stEta.eta,'status() must expose remaining ETA when avgDurationMs is known')
  assert.equal(stEta.eta.remaining,3)
  assert.equal(stEta.eta.etaMs,540000)
  assert.match(h1.ids.get('count').title,/预计剩余/)

  // Verify collapsed mode skips expensive Canvas DOM walks (listNodes) during UI renders
  await h1.agentCall('fold',{collapsed:true})
  const callsAfterFold=listNodesCalls
  // Trigger multiple UI renders while collapsed (e.g. toggling checkbox directly without calling snapshotStatus)
  h1.ids.get('optAutoDownload').checked=false
  h1.ids.get('optAutoDownload').onchange()
  h1.ids.get('optAutoDownload').checked=true
  h1.ids.get('optAutoDownload').onchange()
  await new Promise(r=>setTimeout(r,30))
  assert.equal(listNodesCalls,callsAfterFold,'Collapsed panel must skip listNodes inside renderCanvasUI!')
  await h1.agentCall('fold',{collapsed:false})
  assert.ok(listNodesCalls>callsAfterFold,'Expanding panel must refresh Canvas UI immediately')

  // Run one shot and capture live queueRank status text!
  const statusObs=h1.ids.get('status')
  const origStatusProp=Object.getOwnPropertyDescriptor(statusObs,'textContent')
  let curStatusVal=statusObs.textContent
  Object.defineProperty(statusObs,'textContent',{
    get:()=>curStatusVal,
    set:v=>{
      curStatusVal=String(v)
      if(curStatusVal.includes('画布排队 120/800')) observedRankStatus=curStatusVal
    },
    configurable:true
  })
  await h1.agentCall('selectStart',{shot:'EP001-S03'})
  await h1.agentCall('submit')
  await h1.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})
  assert.match(observedRankStatus,/画布排队 120\/800 · 约 6m/,'Live Canvas status must surface queueRank position & estimated wait!')
  if(origStatusProp) Object.defineProperty(statusObs,'textContent',origStatusProp)

  // Simulate page reload where node_c is ready, node_a is failed, node_b is blank!
  canvasNodes[0].state='failed';canvasNodes[0].failed=1;canvasNodes[0].errorMessage='内容违规'
  canvasNodes[1].state='blank';canvasNodes[1].ready=0;canvasNodes[1].failed=0
  canvasNodes[2].state='ready';canvasNodes[2].ready=1;canvasNodes[2].hasVideo=true

  const h2=await createPanelHarness({
    surface:'canvas',
    pathname:'/ai-tool/ai-canvas/proj-opt',
    savedStorage:h1.saved,
    pageImpl:canvasPageMock,
    bridgeCanvasStateFn:req=>{
      const nd=canvasNodes.find(n=>n.nodeId===req.nodeId)
      if(!nd) return {ok:true,nodeFound:false,phase:'empty',globalRunningCount:0,globalPendingCount:0}
      return {ok:true,nodeFound:true,phase:nd.state==='blank'?'empty':nd.state,errorMessage:nd.errorMessage||null,globalRunningCount:0,globalPendingCount:0}
    }
  })

  const stRestored=await h2.agentCall('status')
  assert.equal(stRestored.folderName,'画布优化测试','Reload must auto-restore persisted Canvas queue')
  assert.equal(stRestored.currentShot?.name,'视频_2','Auto-restore must skip already-ready EP001-S03 and failed 视频 to land on 视频_2')
  assert.equal(stRestored.counts.failed,1,'Restored failed Canvas node must surface in counts.failed')
  assert.equal(h2.ids.get('retryFailedBtn').hidden,false,'#retryFailedBtn must be visible for failed shot after reload!')
  assert.equal(h2.ids.get('retryFailedBtn').textContent,'重跑失败(1)')

  // Clear persisted Canvas queue via API
  await h2.agentCall('canvas.clearQueue')
  assert.equal('canvasQueue1:canvas:proj-opt' in h2.saved,false)

  h1.cleanup()
  h2.cleanup()
  console.log('PASS: Canvas duplicate title dedup, canvasQueue1 auto-restore, calm standby, collapsed polling skip, live queueRank & ETA verified')
}

// =============================================================================
// 4. 1-Click retryFailedShots (same-session & post-reload), Generate % progress,
//    retryFailedDownloads, & downloadAllReady({ skipDownloaded: true })
// =============================================================================
{
  const submitted=[]
  let activeShot=null
  let pollTicks=0
  let s02ShouldFail=true
  let observedPctStatus=''
  let editorText=''

  const genPageMock=(op,cfg,data)=>{
    if(op==='routeOk') return true
    if(op==='ready'||op==='check') return true
    if(op==='busy') return false
    if(op==='remove') return 'empty'
    if(op==='upload') return data?.length||0
    if(op==='diagnose') return {routeOk:true,zeroCost:{ok:true}}
    if(op==='write'){editorText=String(data||'');return true}
    if(op==='draft') return editorText
    if(op==='review') return {verified:true,folded:false}
    if(op==='inspect') return true
    if(op==='quote') return true
    if(op==='scrollFeedBottom') return false
    if(op==='submitToast') return null
    if(op==='beginClear'||op==='restartClear') return null
    if(op==='clear'||op==='cleanup') return 'empty'
    if(op==='submit'){
      const m=/SHOT_(\w+)/.exec(data||'')
      activeShot=m?m[1]:'X'
      submitted.push(activeShot)
      pollTicks=0
      return {old:[],oldKeys:[],draft:null,clickedAt:Date.now(),model:'Fast',refCount:0}
    }
    if(op==='occupied') return !!activeShot&&pollTicks<2
    if(op==='progressInfo') return {percent:'68%',queued:false,badges:['68%']}
    if(op==='poll'){
      pollTicks++
      if(!activeShot) return []
      if(pollTicks<2) return []
      if(activeShot==='S02'&&s02ShouldFail){
        return {error:'生成失败：内容违规',generationFailed:true,failReason:'内容违规'}
      }
      return ['rec_'+activeShot+':vid_'+activeShot]
    }
    if(op==='probeShot') return {state:'missing',pageOccupied:false}
    if(op==='mediaInfo') return {surface:'generate',mediaType:'video',items:[{url:'https://cdn.example/v.mp4',format:'mp4',watermarkFree:true}]}
    return true
  }

  const h=await createPanelHarness({
    surface:'generate',
    hostname:'127.0.0.1',
    pathname:'/ai-tool/generate',
    savedStorage:{
      preset1:{autoZeroFix:false,autoDownload:false,onGenFail:'retry_skip',mediaType:'video',refMode:'auto',freeModel:'auto_free',ratio:'keep',resolution:'auto_free',duration:'keep'}
    },
    pageImpl:genPageMock
  })
  const stEl=h.ids.get('status')
  let stVal=stEl.textContent
  Object.defineProperty(stEl,'textContent',{
    get:()=>stVal,
    set:v=>{stVal=String(v);if(stVal.includes('即梦生成中 68%')) observedPctStatus=stVal},
    configurable:true
  })

  await h.agentCall('loadShots',{
    name:'EP_RetryTest',
    shots:[
      {name:'S01',prompt:'SHOT_S01 prompt text long enough'},
      {name:'S02',prompt:'SHOT_S02 prompt text long enough'},
      {name:'S03',prompt:'SHOT_S03 prompt text long enough'}
    ]
  })
  await h.agentCall('startAuto')
  await h.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})

  assert.deepEqual(submitted,['S01','S02','S03'],'S02 policy fail should skip and complete S03')
  assert.match(observedPctStatus,/即梦生成中 68%/,'Generate page must surface live progress percentage!')

  const snapAfterFail=await h.agentCall('snapshot')
  assert.equal(snapAfterFail.counts.done,2)
  assert.equal(snapAfterFail.counts.failed,1)
  assert.ok(snapAfterFail.suggestedActions.includes('retryFailedShots'),'snapshot() must recommend retryFailedShots when failed shots exist')
  assert.equal(h.ids.get('retryFailedBtn').hidden,false)
  assert.equal(h.ids.get('retryFailedBtn').textContent,'重跑失败(1)')

  // 1-Click retryFailedShots resets ONLY S02 (keeping S01 & S03 done!) — first verify post-reload detection too!
  const hPostReload=await createPanelHarness({
    surface:'generate',
    hostname:'127.0.0.1',
    pathname:'/ai-tool/generate',
    savedStorage:JSON.parse(JSON.stringify(h.saved)),
    pageImpl:genPageMock
  })
  await hPostReload.agentCall('loadShots',{
    name:'EP_RetryTest',
    shots:[
      {name:'S01',prompt:'SHOT_S01 prompt text long enough'},
      {name:'S02',prompt:'SHOT_S02 prompt text long enough'},
      {name:'S03',prompt:'SHOT_S03 prompt text long enough'}
    ]
  })
  const stPostReload=await hPostReload.agentCall('status')
  assert.equal(stPostReload.counts.total,0,'After reload log.next() advances past S01(done)/S02(failed)/S03(done)')
  assert.equal(stPostReload.counts.failed,1,'getFailedShotNames() must still report persisted failed S02 after reload!')
  assert.equal(hPostReload.ids.get('retryFailedBtn').hidden,false,'#retryFailedBtn must show after reload even when log.next() is at end')
  assert.equal(hPostReload.ids.get('retryFailedBtn').textContent,'重跑失败(1)')
  s02ShouldFail=false
  const rPost=await hPostReload.agentCall('retryFailedShots',{autoStart:true})
  assert.equal(rPost.ok,true)
  assert.deepEqual(rPost.shots,['S02'])
  await hPostReload.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})
  assert.deepEqual(submitted,['S01','S02','S03','S02'],'Post-reload retryFailedShots must rebuild jobs, keep S01/S03 done, and run ONLY S02!')
  hPostReload.cleanup()

  // Also verify same-session retryFailedShots on original harness h
  const rRes=await h.agentCall('retryFailedShots',{autoStart:true})
  assert.equal(rRes.ok,true)
  assert.deepEqual(rRes.shots,['S02'])
  await h.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})
  assert.deepEqual(submitted,['S01','S02','S03','S02','S02'],'Same-session retryFailedShots + autoStart must re-run ONLY S02 without re-submitting S01 or S03!')
  const stDone=await h.agentCall('status')
  assert.equal(stDone.counts.done,3)
  assert.equal(stDone.counts.failed,0)
  assert.equal(h.ids.get('retryFailedBtn').hidden,true)

  // Seed failed downloads & verify retryFailedDownloads + UI chip + snapshot recommendation
  const gens=h.saved.audit1.generations
  gens.push(
    {id:'G9001',seq:901,scope:'default',surface:'generate',shot:'S01',status:'done',submittedAtMs:Date.now()-60000,completedAtMs:Date.now()-30000,durationMs:30000,videoKey:'rec_S01:vid_S01',downloadStatus:'failed',downloadError:'NETWORK_FAILED'},
    {id:'G9002',seq:902,scope:'default',surface:'generate',shot:'S02',status:'done',submittedAtMs:Date.now()-50000,completedAtMs:Date.now()-20000,durationMs:30000,videoKey:'rec_S02:vid_S02',downloadStatus:'failed',downloadError:'TIMEOUT'},
    {id:'G9003',seq:903,scope:'default',surface:'generate',shot:'S03',status:'done',submittedAtMs:Date.now()-40000,completedAtMs:Date.now()-10000,durationMs:30000,videoKey:'rec_S03:vid_S03',downloadStatus:'done',downloadFilename:'镜队/S03.mp4'}
  )
  // Re-mount harness with seeded audit1 so audit store reads the 2 failed downloads cleanly
  const hDl=await createPanelHarness({
    surface:'canvas',
    pathname:'/ai-tool/ai-canvas/proj-dl',
    savedStorage:{
      auditOpen:true,
      audit1:{
        version:1,seq:3,
        generations:[
          {id:'G9001',seq:1,scope:'canvas:proj-dl',surface:'canvas',shot:'S01',nodeId:'node_1',status:'done',submittedAtMs:1000,completedAtMs:61000,generateDurationMs:60000,downloadStatus:'failed',downloadError:'ERR1'},
          {id:'G9002',seq:2,scope:'canvas:proj-dl',surface:'canvas',shot:'S02',nodeId:'node_2',status:'done',submittedAtMs:2000,completedAtMs:62000,generateDurationMs:60000,downloadStatus:'failed',downloadError:'ERR2'},
          {id:'G9003',seq:3,scope:'canvas:proj-dl',surface:'canvas',shot:'S03',nodeId:'node_3',status:'done',submittedAtMs:3000,completedAtMs:63000,generateDurationMs:60000,downloadStatus:'done',downloadFilename:'镜队/S03.mp4'}
        ],
        events:[]
      }
    },
    pageImpl:(op)=>{
      const readyNodes=[
        {index:0,nodeId:'node_1',kind:'video',state:'ready',isBoardAsset:false,title:'S01',ready:1,processing:0,failed:0,hasVideo:true,hasMedia:true},
        {index:1,nodeId:'node_2',kind:'video',state:'ready',isBoardAsset:false,title:'S02',ready:1,processing:0,failed:0,hasVideo:true,hasMedia:true},
        {index:2,nodeId:'node_3',kind:'video',state:'ready',isBoardAsset:false,title:'S03',ready:1,processing:0,failed:0,hasVideo:true,hasMedia:true},
        {index:3,nodeId:'node_4',kind:'video',state:'ready',isBoardAsset:false,title:'S04',ready:1,processing:0,failed:0,hasVideo:true,hasMedia:true}
      ]
      if(op==='routeOk'||op==='ready') return true
      if(op==='diagnose') return {routeOk:true,zeroCost:{ok:true}}
      if(op==='listNodes') return {total:4,mediaTotal:4,videoNodes:4,imageNodes:0,readyCount:4,processingCount:0,blankCount:0,failedCount:0,selectedNodeId:null,nodes:readyNodes}
      if(op==='inspectForm') return {open:false,selectedNodeId:null,zeroCost:{ok:false}}
      if(op==='mediaInfo') return {surface:'canvas',mediaType:'video',items:[]}
      return true
    }
  })

  assert.match(hDl.ids.get('auditSummary').innerHTML,/补下失败\(2\)/,'Audit summary must show 1-click 补下失败(2) chip')
  const dlSnap=await hDl.agentCall('snapshot')
  assert.equal(dlSnap.downloadFailedCount,2)
  assert.ok(dlSnap.suggestedActions.includes('retryFailedDownloads'))

  const retryDlRes=await hDl.agentCall('retryFailedDownloads')
  assert.equal(retryDlRes.ok,true)
  assert.equal(retryDlRes.total,2)
  assert.equal(retryDlRes.succeeded,2)
  assert.equal(hDl.downloads.length,2,'Only the 2 failed downloads should be retried')

  // Now node_1, node_2, node_3 are all downloaded; skipDownloaded:true must download ONLY node_4!
  const batchSkipRes=await hDl.agentCall('canvas.downloadAllReady',{skipDownloaded:true})
  assert.equal(batchSkipRes.ok,true)
  assert.equal(batchSkipRes.total,1)
  assert.equal(batchSkipRes.skipped,3)
  assert.equal(batchSkipRes.succeeded,1)
  assert.equal(batchSkipRes.results[0].nodeId,'node_4')

  // Verify capabilities() lists all new commands
  const caps=await hDl.agentCall('capabilities')
  assert.ok(caps.groups.queue.includes('retryFailedShots'))
  assert.ok(caps.groups.audit.includes('retryFailedDownloads'))
  assert.ok(caps.groups.canvas.includes('canvas.queueBlanks'))
  assert.ok(caps.groups.canvas.includes('canvas.clearQueue'))

  h.cleanup()
  hDl.cleanup()
  console.log('PASS: retryFailedShots, Generate live %, retryFailedDownloads, and canvas.downloadAllReady({skipDownloaded:true}) verified!')
}

// =============================================================================
// 6. Pre-staged Canvas node protection: never overwrite with __PRE_STAGED_CANVAS_NODE__
// =============================================================================
{
  let clearCalls=0
  let writeCalls=[]
  let selectAttempts=0
  let quoteCalls=0
  let submitPrompts=[]
  let liveNodePrompt='【视频 4】参考图绑定：食堂反打镜头，时恪贞与高城隔桌对望。'
  let readyAfterSubmit=false
  const blankNode={
    index:0,nodeId:'node_s04_guard',kind:'video',state:'blank',isBoardAsset:false,
    title:'EP002-S04',ready:0,processing:0,failed:0,hasVideo:false,hasMedia:false
  }

  const hGuard=await createPanelHarness({
    surface:'canvas',
    pathname:'/ai-tool/ai-canvas/proj-guard',
    pageImpl:(op,cfg,arg)=>{
      if(op==='routeOk'||op==='ready') return true
      if(op==='diagnose') return {routeOk:true,zeroCost:{ok:true}}
      if(op==='listNodes') return {
        total:1,mediaTotal:1,videoNodes:1,imageNodes:0,
        readyCount:readyAfterSubmit?1:0,processingCount:0,blankCount:readyAfterSubmit?0:1,
        failedCount:0,selectedNodeId:'node_s04_guard',
        nodes:[{...blankNode,state:readyAfterSubmit?'ready':'blank',ready:readyAfterSubmit?1:0,hasVideo:readyAfterSubmit,hasMedia:readyAfterSubmit}]
      }
      if(op==='inspectForm') return {open:true,selectedNodeId:'node_s04_guard',zeroCost:{ok:true}}
      if(op==='mediaInfo') return {surface:'canvas',mediaType:'video',items:[]}
      if(op==='occupied'||op==='busy') return false
      if(op==='draft') return liveNodePrompt
      if(op==='write'){writeCalls.push(arg);liveNodePrompt=String(arg);return true}
      if(op==='quote'){
        quoteCalls++
        if(quoteCalls<=2) throw Error('参考图仍在处理中，请稍候')
        return true
      }
      if(op==='snapshot') return new Set()
      if(op==='submit'){
        submitPrompts.push(arg)
        readyAfterSubmit=true
        return {old:[],oldKeys:[],draft:null,clickedAt:Date.now(),nodeId:'node_s04_guard',oldReady:0,oldFailed:0,model:'Fast',refMode:'全能参考'}
      }
      if(op==='poll') return ['node_s04_guard:res_ok']
      if(op==='nodeState') return {nodeId:'node_s04_guard',ready:readyAfterSubmit?1:0,processing:0,failed:0,error:false}
      return true
    }
  })

  hGuard.ctx.canvasPrepareNode=async()=>{throw Error('canvasPrepareNode must NEVER run for preStagedCanvasNode!')}
  hGuard.ctx.canvasClearNodeMaterials=async()=>{clearCalls++;return true}
  hGuard.ctx.canvasSelectNode=async(cfg,nid)=>{
    selectAttempts++
    // First auto-attempt throws a transient DOM error to trigger prepRetries + resetFill(j)
    if(selectAttempts===2) throw Error('页面瞬时抖动：节点表单暂未展开')
    cfg.targetNodeId=nid
    return {ok:true,nodeId:nid,prompt:liveNodePrompt}
  }

  // Load blank canvas node via queueBlanks
  const qRes=await hGuard.agentCall('canvas.queueBlanks',{mediaType:'video'})
  assert.equal(qRes.ok,true)

  // 1) mode='fill' ("仅填") on preStagedCanvasNode must NOT clear materials or write sentinel
  const fillRes=await hGuard.agentCall('fill')
  assert.equal(fillRes.ok,true)
  assert.equal(clearCalls,0,'mode=fill on preStagedCanvasNode must NEVER call canvasClearNodeMaterials')
  assert.deepEqual(writeCalls,[],'mode=fill on preStagedCanvasNode must NEVER write __PRE_STAGED_CANVAS_NODE__')

  // 2) auto run hits transient error on attempt #1 (selectAttempts===2) -> prepRetries -> resetFill(j) -> retries cleanly!
  await hGuard.agentCall('startAuto')
  await hGuard.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})
  assert.equal(clearCalls,0,'prepRetries resetFill on preStagedCanvasNode must NEVER clear materials!')
  assert.deepEqual(writeCalls,[],'prepRetries resetFill on preStagedCanvasNode must NEVER write __PRE_STAGED_CANVAS_NODE__!')
  assert.deepEqual(submitPrompts,['【视频 4】参考图绑定：食堂反打镜头，时恪贞与高城隔桌对望。'],'Must submit the real existing canvas prompt!')

  // 3) Hard-block submission if a node ALREADY has __PRE_STAGED_CANVAS_NODE__ in its live draft!
  readyAfterSubmit=false
  submitPrompts=[]
  liveNodePrompt='__PRE_STAGED_CANVAS_NODE__'
  await hGuard.agentCall('canvas.queueBlanks',{name:'画布保护测试2',mediaType:'video'})
  await hGuard.agentCall('startAuto')
  await hGuard.agentCall('waitForIdle',{timeoutMs:600000,pollMs:50})
  assert.deepEqual(submitPrompts,[],'Must HARD-BLOCK submitting any prompt containing __PRE_STAGED_CANVAS_NODE__!')
  const guardSt=await hGuard.agentCall('status')
  assert.match(String(guardSt.lastRunError||guardSt.statusText||hGuard.ids.get('status').textContent||''),/__PRE_STAGED_CANVAS_NODE__/,'Status must report sentinel block error')

  hGuard.cleanup()
  console.log('PASS: preStagedCanvasNode immune to fill/prepRetry resetFill wipe & hard-blocks __PRE_STAGED_CANVAS_NODE__ submission!')
}
