import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// =============================================================================
// 1. Canvas Micro-LOD & Business-Error DOM Detection (canvas.js + guard.js)
// =============================================================================
{
  const makeMicroNode=(id,kind,contentState,extra={})=>{
    const inner={
      getAttribute:k=>k==='data-canvas-content-state'?contentState:null,
      innerText:extra.errorText||'',
      textContent:extra.errorText||''
    }
    return {
      dataset:{nodeId:id,id,selected:'false'},
      className:'infinite-flow__node react-flow__node '+(kind==='image'?'react-flow__node-image':'react-flow__node-video'),
      innerText:extra.nodeText||'',
      hasAttribute:()=>false,
      getAttribute:k=>k==='aria-roledescription'?'Canvas node':k==='aria-label'?((kind==='image'?'图片':'视频')+' node: '+(extra.title||id)):null,
      querySelectorAll(sel){
        if(sel==='[data-canvas-content-state]') return [inner]
        if(sel==='img') return extra.hasImg?[{src:'https://cdn.example/img.webp',getAttribute:()=>'poster'}]:[]
        return []
      },
      querySelector(sel){
        if(sel==='[role="alert"]') return extra.alertText?{innerText:extra.alertText,textContent:extra.alertText}:null
        return null
      }
    }
  }
  const queuedNode=makeMicroNode('node_q1','video','queued',{title:'EP001-S07'})
  const failedMicroNode=makeMicroNode('node_f1','video','business_error',{title:'EP001-S01'})
  const failedFullNode=makeMicroNode('node_f2','video','business_error',{title:'EP001-S02',errorText:'内容不符合社区规范，无法生成'})
  const readyMicroVideo=makeMicroNode('node_r1','video','content',{title:'EP001-S03'})
  const boardImageAsset=makeMicroNode('node_img1','image','content',{title:'WLCH01A',hasImg:true})
  const emptyVideo=makeMicroNode('node_e1','video','empty',{title:'EP001-S08'})
  const allNodes=[queuedNode,failedMicroNode,failedFullNode,readyMicroVideo,boardImageAsset,emptyVideo]

  const doc={
    getElementById:()=>null,
    querySelector:sel=>{
      const m=/data-node-id="([^"]+)"/.exec(sel||'')
      return m?allNodes.find(n=>n.dataset.nodeId===m[1])||null:null
    },
    querySelectorAll:sel=>sel.includes('Canvas node')?allNodes:[]
  }
  const ctx=vm.createContext({
    document:doc,
    location:{origin:'https://jimeng.jianying.com',pathname:'/ai-tool/ai-canvas/proj-1'},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'}),
    Date,Math,Error,Number,String,Set,Map,WeakMap,Array,Object,RegExp,
    performance:{now:()=>100}
  })
  vm.runInContext(read('guard.js')+'\n'+read('canvas.js'),ctx)

  const qSt=ctx.readCanvasNodeStatus(queuedNode)
  assert.equal(qSt.state,'processing','Micro-LOD queued node must be detected as processing')
  assert.equal(qSt.processing,1)
  assert.equal(ctx.canvasOccupied(),true,'canvasOccupied() must return true when a micro-LOD node is queued!')

  const fMicroSt=ctx.readCanvasNodeStatus(failedMicroNode)
  assert.equal(fMicroSt.state,'failed','Micro-LOD business_error node must be detected as failed')
  assert.equal(fMicroSt.failed,1)

  const fFullSt=ctx.readCanvasNodeStatus(failedFullNode)
  assert.equal(fFullSt.state,'failed')
  assert.equal(fFullSt.errorMessage,'内容不符合社区规范，无法生成')

  const rSt=ctx.readCanvasNodeStatus(readyMicroVideo)
  assert.equal(rSt.state,'ready')
  assert.equal(rSt.ready,1)

  const bSt=ctx.readCanvasNodeStatus(boardImageAsset)
  assert.equal(bSt.isBoardAsset,true,'Board image asset must remain isBoardAsset:true')
  assert.equal(bSt.ready,0)

  const eSt=ctx.readCanvasNodeStatus(emptyVideo)
  assert.equal(eSt.state,'blank')

  // Poll on failed node returns structured generationFailed error with exact reason
  const canvasCfg={origin:'https://jimeng.jianying.com',scope:'canvas:proj-1',surface:'canvas',mediaType:'video'}
  const pollRes=ctx.canvasPage('poll',canvasCfg,{nodeId:'node_f2',oldReady:0,oldFailed:0})
  assert.equal(pollRes.generationFailed,true)
  assert.match(pollRes.error,/内容不符合社区规范/)
  assert.equal(pollRes.failReason,'内容不符合社区规范，无法生成')

  console.log('PASS: Canvas micro-LOD (queued/business_error/content/empty) and structured failure polling verified')
}

// =============================================================================
// 2. Standard Generate Page Failure Detection & False-Positive Protection (page.js)
// =============================================================================
{
  const elBase={getClientRects:()=>[1],matches:()=>false,closest:()=>null}
  const makeCard=(key,prompt,bodyText,opts={})=>{
    const errEl=opts.errElText?{...elBase,innerText:opts.errElText,textContent:opts.errElText}:null
    const card={
      ...elBase,
      dataset:{generatedRecordKey:key},
      innerText:prompt+'\n'+bodyText,
      matches:s=>opts.cardFailedAttr&&/failed|error/.test(s),
      querySelector:s=>{
        if(s.includes('fail')||s.includes('error')) return errEl
        return null
      },
      querySelectorAll:()=>[],
      cloneNode:()=>({
        querySelectorAll:()=>[],
        innerText:bodyText,
        textContent:bodyText
      })
    }
    return card
  }

  const prompt1='【视频 1】雨夜街道对峙，主角冷笑一声转身离开，镜头缓推进入巷口深处超过八十个字符确保精确匹配提示词'
  const promptWithWord='【视频 2】她咬牙低声说道：这一次我绝不会生成失败，眼神坚定望向前方高楼灯光超过八十个字符确保精确匹配'
  const oldFailedCard=makeCard('key-old-fail',prompt1,'视频生成失败，请重试',{errElText:'视频生成失败，请重试'})
  const newFailedCard=makeCard('key-new-fail',prompt1,'内容不符合社区规范，审核未通过',{cardFailedAttr:true,errElText:'内容不符合社区规范，审核未通过'})
  const dialogueCard=makeCard('key-dialogue',promptWithWord,'')

  let activeCards=[oldFailedCard]
  let activeToasts=[]
  const doc={
    body:{innerText:''},
    querySelector:()=>null,
    querySelectorAll:s=>{
      if(s==='[data-generated-record-key]') return activeCards
      if(s.includes('record-header')) return activeCards.map(c=>({innerText:c.innerText}))
      if(s.includes('[role="alert"]')) return activeToasts
      return []
    }
  }
  const ctx=vm.createContext({
    document:doc,
    URLSearchParams,AbortController,Date,Math,Error,Number,String,Set,WeakMap,Array,Object,RegExp,
    performance:{now:()=>100},
    location:{origin:'https://jimeng.jianying.com',pathname:'/ai-tool/generate',search:'?workspace=ws1'},
    getComputedStyle:()=>({visibility:'visible',display:'block',opacity:'1',pointerEvents:'auto'})
  })
  vm.runInContext(read('guard.js')+'\n'+read('page.js'),ctx)

  const cfg={
    origin:'https://jimeng.jianying.com',
    pathname:'/ai-tool/generate',
    scope:'ws1',
    jimeng:true,
    text:'txt',submit:'btn',result:'video'
  }

  // Old failed card in oldKeys must NOT falsely fail the new submission
  assert.deepEqual([...ctx.page('poll',cfg,{prompt:prompt1,oldKeys:['key-old-fail']})],[])
  assert.equal(ctx.page('probeShot',cfg,{prompt:prompt1,oldKeys:['key-old-fail']}).state,'not_found')

  // New failed card triggers immediate structured failure in both poll and probeShot
  activeCards=[oldFailedCard,newFailedCard]
  const pollFail=ctx.page('poll',cfg,{prompt:prompt1,oldKeys:['key-old-fail']})
  assert.equal(pollFail.generationFailed,true)
  assert.match(pollFail.error,/内容不符合社区规范/)

  const probeFail=ctx.page('probeShot',cfg,{prompt:prompt1,oldKeys:['key-old-fail']})
  assert.equal(probeFail.state,'failed')
  assert.match(probeFail.failReason,/内容不符合社区规范/)

  // Story dialogue containing "生成失败" on a non-failed card must NOT false-positive!
  activeCards=[dialogueCard]
  assert.deepEqual([...ctx.page('poll',cfg,{prompt:promptWithWord,oldKeys:[]})],[])
  assert.equal(ctx.page('probeShot',cfg,{prompt:promptWithWord,oldKeys:[]}).state,'not_found')

  // submitToast detects explicit submission rejections and ignores generic network hiccup toasts
  activeToasts=[{...elBase,innerText:'网络开小差了，稍后再试'}]
  assert.equal(ctx.page('submitToast',cfg),null)
  activeToasts=[{...elBase,innerText:'当前已有视频任务正在生成中，请稍候再试'}]
  assert.match(ctx.page('submitToast',cfg),/已有视频任务正在生成中/)

  console.log('PASS: Generate page failure detection, oldKeys isolation, dialogue false-positive guard, and submitToast verified')
}

// =============================================================================
// 3. Full Auto-Queue Failure Policies (retry_skip / skip / stop / circuit breaker / timeout / reconcile)
// =============================================================================
async function createPanelHarness({surface='generate',onPage}){
  const html=read('queue.html')
  const makeEl=(id='')=>{
    const listeners=new Map(),attrs=new Map()
    return {
      id,dataset:{},style:{},hidden:false,disabled:false,textContent:'',innerHTML:'',title:'',value:'',files:[],
      setAttribute(k,v){attrs.set(k,String(v));this[k]=String(v)},
      getAttribute(k){return attrs.get(k)??null},
      removeAttribute(k){attrs.delete(k)},
      addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn)},
      removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
      dispatchEvent(ev){for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev);return true},
      click(){this.onclick?.({direct:true,type:'click'})},
      replaceChildren(...nodes){this.children=nodes},
      remove(){const idx=hosts.indexOf(this);if(idx>=0)hosts.splice(idx,1)}
    }
  }
  const ids=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],makeEl(m[1])]))
  const mainEl=makeEl('main')
  const root={innerHTML:'',getElementById:id=>ids.get(id),querySelector:sel=>sel==='main'?mainEl:makeEl()}
  const hosts=[]
  const docListeners=new Map()
  const windowObj={}
  const docAttrs=new Map()
  const documentObj={
    body:{},
    addEventListener(t,fn){if(!docListeners.has(t))docListeners.set(t,new Set());docListeners.get(t).add(fn)},
    removeEventListener(t,fn){docListeners.get(t)?.delete(fn)},
    dispatchEvent(ev){for(const fn of [...(docListeners.get(ev.type)||[])]) fn(ev);return true},
    getElementById:id=>hosts.find(x=>x.id===id)||null,
    querySelector:sel=>sel==='[aria-label="创作类型"]'?{innerText:'视频生成'}:null,
    createElement:()=>({...makeEl('jingdui-video-panel'),attachShadow(){this.shadowRoot=root;return root}}),
    documentElement:{
      append:host=>hosts.push(host),
      setAttribute:(k,v)=>docAttrs.set(k,String(v)),
      getAttribute:k=>docAttrs.get(k)??null,
      removeAttribute:k=>docAttrs.delete(k)
    }
  }
  windowObj.document=documentObj
  let virtualNow=new Date('2026-12-17T02:00:00.000+08:00').getTime()
  const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
  fakeDate.prototype=Date.prototype
  const saved={collapsed:false,preset1:{autoDownload:false,onGenFail:'retry_skip'}}
  const location=new URL(surface==='canvas'
    ?'https://jimeng.jianying.com/ai-tool/ai-canvas/proj-fail-test'
    :'https://jimeng.jianying.com/ai-tool/generate?workspace=ws_fail')

  const context=vm.createContext({
    window:windowObj,document:documentObj,
    URL,URLSearchParams,location,console,Date:fakeDate,Math,Error,Set,Map,WeakMap,Promise,JSON,RegExp,Number,String,Array,Object,
    Uint8Array,atob,btoa,
    Option:class{constructor(t,v){this.text=t;this.value=v}},
    File:class{constructor(parts,name,opts={}){this.name=name;this.size=parts.reduce((n,p)=>n+(p?.length||0),0);this.type=opts.type||'image/png';this.lastModified=1}},
    Event:class{constructor(type){this.type=type}},
    MouseEvent:class{constructor(type='click'){this.type=type}},
    performance:{now:()=>100},
    setTimeout:(fn,ms=0)=>ms>=20000?setTimeout(fn,ms):(virtualNow+=Math.max(0,ms),setImmediate(fn)),
    clearTimeout:(id)=>{clearTimeout(id);clearImmediate(id)},
    setInterval:()=>1,clearInterval(){},
    requestAnimationFrame(fn){fn()},
    MutationObserver:class{observe(){} disconnect(){}},
    createDirectSubmit:btn=>btn?.disabled?null:{direct:true},
    isManualClick:(ev,btn)=>!!ev?.direct&&!btn?.disabled,
    page:(op,cfg,data,gesture)=>onPage(op,cfg,data,gesture,{advance:ms=>{virtualNow+=ms},now:()=>virtualNow}),
    chrome:{
      runtime:{
        id:'test-ext',
        sendMessage:async ()=>({html,css:read('style.css'),downloadApiReady:true}),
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
  vm.runInContext(read('guard.js')+'\n'+read('preset.js')+'\n'+read('progress.js')+'\n'+read('audit.js')+'\n'+read('queue.js'),context)
  vm.runInContext(read('bridge.js'),context)
  await new Promise(r=>setImmediate(r))
  await new Promise(r=>setImmediate(r))
  await new Promise(r=>setImmediate(r))
  return {windowObj,ids,saved,context,getNow:()=>virtualNow}
}

// 3A. Policy/moderation failure skips immediately (0 retries!) & queue continues to finish S02 and S03
{
  const submitCounts={}
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='quote'||op==='check'||op==='write'||op==='routeOk') return true
      if(op==='occupied'||op==='busy') return false
      if(op==='remove') return 'empty'
      if(op==='upload') return data.length
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='submitToast') return null
      if(op==='submit'){
        submitCounts[data]=(submitCounts[data]||0)+1
        return {old:[],oldKeys:[],draft:null}
      }
      if(op==='poll'){
        const p=typeof data==='string'?data:data?.prompt
        if(p==='p-policy'){
          return {error:'生成失败：内容不符合社区规范，审核未通过',beforeClick:false,generationFailed:true,failReason:'内容不符合社区规范，审核未通过'}
        }
        return ['vid-'+p]
      }
      if(op==='probeShot') return {state:'not_found',mediaIds:[],pageOccupied:false}
      return true
    }
  })
  await h.windowObj.jingdui.loadShots([
    {name:'S01',prompt:'p-policy'},
    {name:'S02',prompt:'p-ok-2'},
    {name:'S03',prompt:'p-ok-3'}
  ],'EP_Policy')
  await h.ids.get('run').onclick()
  const st=await h.windowObj.jingdui.status()
  assert.equal(submitCounts['p-policy'],1,'Policy failure must NOT waste a retry!')
  assert.equal(submitCounts['p-ok-2'],1,'S02 must run after S01 policy failure!')
  assert.equal(submitCounts['p-ok-3'],1,'S03 must run after S02!')
  assert.equal(st.counts.done,2)
  assert.equal(st.counts.failed,1)
  assert.equal(st.counts.remaining,0)
  assert.equal(st.jobs[0].failed,true)
  assert.equal(st.jobs[1].done,true)
  assert.equal(st.jobs[2].done,true)
  assert.deepEqual(st.log.pending,[],'Failed shot must NOT leave log.pending blocked!')
  assert.match(st.statusText,/完成 2 镜.*失败跳过 1 镜/)
  const aud=await h.windowObj.jingdui.audit({limit:20})
  assert.ok(aud.events.some(e=>e.event==='shot.failed-skipped'&&e.shot==='S01'))
  assert.ok(!aud.events.some(e=>e.event==='shot.gen-retried'&&e.shot==='S01'))
  console.log('PASS: Policy/moderation failure skips without retry, clears pending lock, and continues S02-S03')
}

// 3B. Transient generic failure retries once -> succeeds on 2nd attempt (retry_skip); persistent generic failure retries once then skips & finishes S03!
{
  const attempts={}
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='quote'||op==='check'||op==='write'||op==='routeOk') return true
      if(op==='occupied'||op==='busy') return false
      if(op==='remove') return 'empty'
      if(op==='upload') return data.length
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='submitToast') return null
      if(op==='submit'){
        attempts[data]=(attempts[data]||0)+1
        return {old:[],oldKeys:[],draft:null}
      }
      if(op==='poll'){
        const p=typeof data==='string'?data:data?.prompt
        if(p==='p-flaky'&&attempts[p]===1){
          return {error:'生成失败：服务繁忙请稍后重试',beforeClick:false,generationFailed:true,failReason:'服务繁忙请稍后重试'}
        }
        if(p==='p-broken'){
          return {error:'生成失败：视频渲染异常',beforeClick:false,generationFailed:true,failReason:'视频渲染异常'}
        }
        return ['vid-'+p+'-'+attempts[p]]
      }
      if(op==='probeShot') return {state:'not_found',mediaIds:[],pageOccupied:false}
      return true
    }
  })
  await h.windowObj.jingdui.loadShots([
    {name:'S01',prompt:'p-flaky'},
    {name:'S02',prompt:'p-broken'},
    {name:'S03',prompt:'p-good'}
  ],'EP_Retry')
  await h.ids.get('run').onclick()
  const st=await h.windowObj.jingdui.status()
  assert.equal(attempts['p-flaky'],2,'Flaky shot must retry once and succeed!')
  assert.equal(attempts['p-broken'],2,'Persistent failure must retry max 1 time then skip!')
  assert.equal(attempts['p-good'],1,'S03 must run cleanly after S02 skipped!')
  assert.equal(st.counts.done,2)
  assert.equal(st.counts.failed,1)
  assert.equal(st.jobs[0].done,true)
  assert.equal(st.jobs[0].retryCount,1)
  assert.equal(st.jobs[1].failed,true)
  assert.equal(st.jobs[1].retryCount,1)
  assert.equal(st.jobs[2].done,true)
  const aud=await h.windowObj.jingdui.audit({limit:30})
  assert.ok(aud.events.some(e=>e.event==='shot.gen-retried'&&e.shot==='S01'))
  assert.ok(aud.events.some(e=>e.event==='shot.gen-retried'&&e.shot==='S02'))
  assert.ok(aud.events.some(e=>e.event==='shot.failed-skipped'&&e.shot==='S02'))
  console.log('PASS: Transient failure auto-recovers on retry; persistent failure retries once, skips, and completes remaining shots')
}

// 3C. onGenFail='skip' skips immediately without retry; onGenFail='stop' halts immediately!
{
  const attempts={}
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='quote'||op==='check'||op==='write'||op==='routeOk') return true
      if(op==='occupied'||op==='busy') return false
      if(op==='remove') return 'empty'
      if(op==='upload') return data.length
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='submitToast') return null
      if(op==='submit'){
        attempts[data]=(attempts[data]||0)+1
        return {old:[],oldKeys:[],draft:null}
      }
      if(op==='poll'){
        const p=typeof data==='string'?data:data?.prompt
        if(p.startsWith('p-fail')) return {error:'生成失败：渲染异常',beforeClick:false,generationFailed:true,failReason:'渲染异常'}
        return ['vid-'+p]
      }
      if(op==='probeShot') return {state:'not_found',mediaIds:[],pageOccupied:false}
      return true
    }
  })
  await h.windowObj.jingdui.setPreset({onGenFail:'skip'})
  await h.windowObj.jingdui.loadShots([
    {name:'S01',prompt:'p-fail-1'},
    {name:'S02',prompt:'p-ok-2'}
  ],'EP_Skip')
  await h.ids.get('run').onclick()
  assert.equal(attempts['p-fail-1'],1,'skip policy must not retry')
  assert.equal(attempts['p-ok-2'],1,'skip policy must continue to S02')

  await h.windowObj.jingdui.setPreset({onGenFail:'stop'})
  await h.windowObj.jingdui.loadShots([
    {name:'S03',prompt:'p-fail-3'},
    {name:'S04',prompt:'p-ok-4'}
  ],'EP_Stop')
  await h.ids.get('run').onclick()
  assert.equal(attempts['p-fail-3'],1)
  assert.equal(attempts['p-ok-4']||0,0,'stop policy must halt before S04')
  console.log('PASS: onGenFail skip & stop preset policies verified')
}

// 3D. Circuit breaker: 3 consecutive failures pause before S04; 0-credit guard ALWAYS halts immediately!
{
  const attempts={}
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='check'||op==='write'||op==='routeOk') return true
      if(op==='occupied'||op==='busy') return false
      if(op==='remove') return 'empty'
      if(op==='upload') return data.length
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='submitToast') return null
      if(op==='quote'){
        if(data==='p-paid') return {error:'本次费用不是明确的 0 积分，已暂停',beforeClick:true}
        return true
      }
      if(op==='submit'){
        attempts[data]=(attempts[data]||0)+1
        return {old:[],oldKeys:[],draft:null}
      }
      if(op==='poll'){
        return {error:'生成失败：内容违规',beforeClick:false,generationFailed:true,failReason:'内容违规'}
      }
      if(op==='probeShot') return {state:'not_found',mediaIds:[],pageOccupied:false}
      return true
    }
  })
  await h.windowObj.jingdui.loadShots([
    {name:'S01',prompt:'p1'},
    {name:'S02',prompt:'p2'},
    {name:'S03',prompt:'p3'},
    {name:'S04',prompt:'p4'}
  ],'EP_Circuit')
  await h.ids.get('run').onclick()
  const st=await h.windowObj.jingdui.status()
  assert.equal(attempts['p1'],1)
  assert.equal(attempts['p2'],1)
  assert.equal(attempts['p3'],1)
  assert.equal(attempts['p4']||0,0,'Circuit breaker must pause before submitting S04 after 3 consecutive failures!')
  assert.match(st.statusText,/连续 3 镜生成失败/)
  const aud=await h.windowObj.jingdui.audit({limit:20})
  assert.ok(aud.events.some(e=>e.event==='queue.circuit-break'))

  // 0-credit guard must NEVER skip past a paid shot
  await h.windowObj.jingdui.loadShots([
    {name:'S10',prompt:'p-paid'},
    {name:'S11',prompt:'p-after-paid'}
  ],'EP_ZeroGuard')
  await h.ids.get('run').onclick()
  assert.equal(attempts['p-after-paid']||0,0,'0-credit guard error must always halt queue!')
  console.log('PASS: 3-failure circuit breaker and mandatory 0-credit halt invariant verified')
}

// 3E. Post-active vanish (occupied -> unoccupied with no video) fails in ~90s instead of 35m AND continues to S02!
//     + Immediate rejection toast (submitToast) fails in 5s AND continues to S02!
//     + True unoccupied timeout skips S01 WITHOUT duplicate-retrying it and completes S02!
{
  const attempts={}
  let occState=false,pollCount=0
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='quote'||op==='check'||op==='write'||op==='routeOk') return true
      if(op==='busy') return false
      if(op==='remove') return 'empty'
      if(op==='upload') return data.length
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='occupied') return occState
      if(op==='submitToast'){
        return currentSubmitted==='p-toast'?'内容违规，提交失败':null
      }
      if(op==='submit'){
        currentSubmitted=data
        attempts[data]=(attempts[data]||0)+1
        pollCount=0
        occState=(data==='p-vanish')
        return {old:[],oldKeys:[],draft:null}
      }
      if(op==='poll'){
        const p=typeof data==='string'?data:data?.prompt
        pollCount++
        if(p==='p-vanish'){
          if(pollCount>=2) occState=false // task disappeared without producing a video!
          return []
        }
        if(p==='p-toast'||p==='p-timeout') return []
        return ['vid-'+p]
      }
      if(op==='probeShot') return {state:'not_found',mediaIds:[],pageOccupied:occState}
      return true
    }
  })
  let currentSubmitted=''
  await h.windowObj.jingdui.setPreset({onGenFail:'skip'})
  const startMs=h.getNow()
  await h.windowObj.jingdui.loadShots([
    {name:'S01',prompt:'p-toast'},
    {name:'S02',prompt:'p-vanish'},
    {name:'S03',prompt:'p-ok'}
  ],'EP_FastDetect')
  await h.ids.get('run').onclick()
  const elapsedMs=h.getNow()-startMs
  const st=await h.windowObj.jingdui.status()
  assert.equal(st.counts.done,1)
  assert.equal(st.counts.failed,2)
  assert.equal(st.jobs[0].failed,true)
  assert.match(st.jobs[0].failError,/提交被即梦拒绝/)
  assert.equal(st.jobs[1].failed,true)
  assert.match(st.jobs[1].failError,/已结束生成但未产出结果/)
  assert.equal(st.jobs[2].done,true)
  assert.ok(elapsedMs<5*60000,'Toast + vanished detection must finish in <5min, NOT 35–60min! Got '+Math.round(elapsedMs/1000)+'s')

  // True unoccupied timeout under retry_skip must NEVER auto-retry (zero duplicate risk), yet must skip to S05 when unoccupied!
  await h.windowObj.jingdui.setPreset({onGenFail:'retry_skip'})
  await h.windowObj.jingdui.loadShots([
    {name:'S04',prompt:'p-timeout'},
    {name:'S05',prompt:'p-ok-5'}
  ],'EP_TimeoutSkip')
  await h.ids.get('run').onclick()
  const st2=await h.windowObj.jingdui.status()
  assert.equal(attempts['p-timeout'],1,'Uncertain timeout must NEVER auto-retry to prevent duplicate submission!')
  assert.equal(attempts['p-ok-5'],1,'Queue must continue to S05 after unoccupied timeout!')
  assert.equal(st2.jobs[0].failed,true)
  assert.equal(st2.jobs[1].done,true)
  console.log('PASS: submitToast (5s), post-active vanish (~90s), and no-duplicate timeout skip verified')
}

// 3F. Generate page reconcileAuditRecords reconciles failed card (probe.state==='failed') to 'failed'
{
  const h=await createPanelHarness({
    onPage:(op,cfg,data)=>{
      if(op==='ready'||op==='routeOk') return true
      if(op==='occupied') return false
      if(op==='probeShot'){
        if((data?.prompt||'').includes('S99失败')) return {state:'failed',mediaIds:[],failReason:'审核未通过',pageOccupied:false}
        return {state:'not_found',mediaIds:[],pageOccupied:false}
      }
      return true
    }
  })
  await h.windowObj.jingdui.loadShots([{name:'S99',prompt:'S99失败完整提示词'}],'EP_RecFail')
  await new Promise(r=>setImmediate(r))
  await new Promise(r=>setImmediate(r))
  if(!h.saved.audit1) h.saved.audit1={version:1,rev:1,genSeq:1,eventSeq:0,events:[],generations:[]}
  h.saved.audit1.generations.push({
    id:'G0001',seq:1,sessionId:'S_old',scope:'ws_fail',surface:'generate',
    folderName:'EP_RecFail',shot:'S99',trigger:'user-auto',status:'accepted',zeroCostVerified:true,
    filesCount:1,fileNames:['01.png'],promptLength:10,submittedAtMs:h.getNow()-600000
  })
  await h.windowObj.jingdui.setAuditStatus('G0001','accepted','seed')
  const rec=await h.windowObj.jingdui.reconcileAudit()
  assert.ok(rec.reconciled.some(r=>r.shot==='S99'&&r.to==='failed'),'Generate page reconcileAudit must mark failed cards as failed!')
  console.log('PASS: Generate page reconcileAudit reconciles failed cards accurately')
}

// 3G. Canvas unaccepted empty-node stall (exact G0042 root cause!) fails in <=3min instead of 60min, retries/skips & finishes S02!
{
  let nodeSeq=0
  const createdNodes=[]
  const submittedNodes=[]
  const h=await createPanelHarness({
    surface:'canvas',
    onPage:(op,cfg,data)=>{
      if(op==='routeOk'||op==='ready'||op==='quote'||op==='write') return true
      if(op==='occupied'||op==='busy') return false
      if(op==='listNodes') return {total:createdNodes.length,mediaTotal:createdNodes.length,videoNodes:createdNodes.length,imageNodes:0,readyCount:0,readyVideos:0,readyImages:0,processingCount:0,processingVideos:0,processingImages:0,blankCount:createdNodes.length,failedCount:0,selectedNodeId:null,selectedKind:null,nodes:[]}
      if(op==='inspectForm') return {open:true,selectedNodeId:cfg.targetNodeId,zeroCost:{ok:true}}
      if(op==='review'||op==='inspect') return {verified:true,folded:false}
      if(op==='submitToast') return null
      if(op==='nodeState') return {nodeId:data,state:'blank',ready:0,processing:0,failed:0,hasMedia:false}
      if(op==='submit'){
        const nid=cfg.targetNodeId||('node_c_'+(++nodeSeq))
        submittedNodes.push({nid,prompt:data})
        return {old:[],oldKeys:[],draft:null,nodeId:nid,oldReady:0,oldFailed:0,refMode:'全能参考'}
      }
      if(op==='poll'){
        if(data?.prompt==='p-canvas-empty') return [] // stays blank/empty forever (exact G0042 scenario!)
        return [(data?.nodeId||'node_c_ok')+':r1']
      }
      return true
    }
  })
  // Inject minimal canvasPrepareNode / canvasClearNodeMaterials / canvasUploadToNode mocks into harness context
  h.context.canvasPrepareNode=async(cfg,opts)=>{
    const nid='node_c_'+(++nodeSeq)
    createdNodes.push(nid)
    return {nodeId:nid,mediaType:'video',refMode:'全能参考',presetChanges:[]}
  }
  h.context.canvasClearNodeMaterials=async()=>true
  h.context.canvasUploadToNode=async()=>0
  await h.windowObj.jingdui.setPreset({onGenFail:'skip'})
  const startMs=h.getNow()
  await h.windowObj.jingdui.loadShots([
    {name:'EP001-S01',prompt:'p-canvas-empty'},
    {name:'EP001-S02',prompt:'p-canvas-ok'}
  ],'EP_CanvasStall')
  await h.ids.get('run').onclick()
  const elapsedMs=h.getNow()-startMs
  const st=await h.windowObj.jingdui.status()
  assert.equal(st.counts.done,1,'EP001-S02 must finish cleanly after EP001-S01 empty-node rejection!')
  assert.equal(st.counts.failed,1)
  assert.equal(st.jobs[0].failed,true)
  assert.match(st.jobs[0].failError,/未进入生成队列/)
  assert.equal(st.jobs[1].done,true)
  assert.ok(elapsedMs<5*60000,'Canvas unaccepted empty-node stall must recover in ~3min instead of 60min! Got '+Math.round(elapsedMs/1000)+'s')
  console.log('PASS: Canvas unaccepted empty-node stall (G0042 scenario) detected in ~3min and queue continued to EP001-S02!')
}
