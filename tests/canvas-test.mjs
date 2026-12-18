import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')
const html=read('queue.html')

// Realistic miniature simulation of Jimeng AI Canvas (/ai-tool/ai-canvas/<projectId>)
// verifying 0-credit commercial price quote, per-shot Video Node creation, 首尾帧 (1-2 frames)
// & 全能参考 (3+ images sequential order), node processing->ready polling, and Audit Log!

let nodeCounter=0
const canvasNodes=[]
let selectedNode=null
let openListboxMode=false
let forceZeroSwitchDisabled=false
let forcePaidPrice=false

function createCanvasNodeMock({ready=0,processing=0,failed=0,refMode='全能参考',ratio='16:9',zeroChecked=true,promptText='',isImage=false}={}){
  const id='node_mock_'+ ++nodeCounter
  const state={
    id,
    isVideo:!isImage,
    isImage:!!isImage,
    ready,
    processing,
    failed,
    refMode,
    ratio,
    zeroChecked,
    promptText,
    firstFrame:null,
    lastFrame:null,
    omniRefs:[],
    submittedCount:0
  }
  canvasNodes.push(state)
  return state
}

// Pre-populate Canvas with 1 already-completed video node (must NEVER be overwritten by queue!)
const existingFinishedNode=createCanvasNodeMock({
  ready:1,processing:0,failed:0,refMode:'全能参考',ratio:'9:16',zeroChecked:false,promptText:'已有完成节点不可覆盖'
})
selectedNode=existingFinishedNode

function makeShadowEl(id=''){
  const listeners=new Map()
  const attrs=new Map()
  return {
    id,dataset:{},style:{},hidden:false,disabled:false,textContent:'',innerHTML:'',title:'',value:'',files:[],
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

const ids=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],makeShadowEl(m[1])]))
const mainEl=makeShadowEl('main')
const shadowRoot={
  innerHTML:'',
  getElementById:id=>ids.get(id),
  querySelector:sel=>sel==='main'?mainEl:makeShadowEl()
}
const hosts=[]

function makeRect(x,y,w,h){return {left:x,right:x+w,top:y,bottom:y+h,width:w,height:h}}

// Build live DOM query views reflecting `canvasNodes` and `selectedNode`
function buildNodeDom(n){
  const statusStr=(n.ready||n.processing||n.failed?'1 resource: ':'No resources: ')+
    `${n.ready} ready, ${n.processing} processing, ${n.failed} failed. ${selectedNode===n?'Selected.':'Not selected.'}`
  return {
    dataset:{nodeId:n.id,id:n.id,selected:String(selectedNode===n)},
    className:'infinite-flow__node react-flow__node '+(n.isImage?'react-flow__node-image':'react-flow__node-video')+(selectedNode===n?' selected':''),
    getClientRects:()=>[1],
    getBoundingClientRect:()=>makeRect(400,200,500,300),
    getAttribute(k){
      if(k==='aria-roledescription') return 'Canvas node'
      if(k==='aria-label') return (n.isImage?'图片 node: ':'视频 node: ')+(n.promptText||(n.isImage?'图片':'视频'))
      return null
    },
    querySelectorAll(sel){
      if(sel==='.sr-only') return [{textContent:statusStr}]
      if(sel==='img') return n.ready>0?[{src:'https://cdn.example/'+n.id+'.webp',getAttribute:()=>'poster'}]:[{src:'',getAttribute:()=>'暂无视频'}]
      return []
    },
    querySelector(sel){
      if(sel==='video') return n.ready>0?{currentSrc:'https://vod.example/'+n.id+'_r'+n.ready+'.mp4',src:'https://vod.example/'+n.id+'_r'+n.ready+'.mp4'}:null
      return null
    },
    dispatchEvent(){},
    click(){selectedNode=n}
  }
}

function buildFormDom(n){
  if(!n) return null
  const currentPrice=(!n.zeroChecked||forcePaidPrice)?'90':'0'
  const priceTextNode1={nodeType:3,textContent:currentPrice,parentElement:{className:'',parentElement:null}}
  const priceTextNode2={nodeType:3,textContent:'165',parentElement:{className:'line-through',parentElement:null}}
  const priceSpan={
    className:'price-box',
    getClientRects:()=>[1],
    getBoundingClientRect:()=>makeRect(1190,937,50,20),
    matches:s=>s==='[data-commercial-credit-price]',
    querySelector:()=>null,
    _textNodes:[priceTextNode1,priceTextNode2]
  }
  priceTextNode1.parentElement.parentElement=priceSpan
  priceTextNode2.parentElement.parentElement=priceSpan

  const discountDisclosure={
    tagName:'SPAN',
    className:'disclosure',
    previousElementSibling:null,
    matches:()=>false,
    querySelector:s=>s==='[data-commercial-credit-price]'?priceSpan:null
  }
  const srOnlySib={
    tagName:'SPAN',
    className:'sr-only',
    previousElementSibling:discountDisclosure,
    matches:()=>false,
    querySelector:()=>null
  }
  const genBtnWrapper={
    tagName:'SPAN',
    className:'inline-flex',
    previousElementSibling:srOnlySib
  }

  let formObj
  const genBtn={
    tagName:'BUTTON',
    disabled:!n.promptText.trim(),
    parentElement:genBtnWrapper,
    previousElementSibling:null,
    getClientRects:()=>[1],
    getBoundingClientRect:()=>makeRect(1252,931,32,32),
    closest:s=>s==='form'?formObj:null,
    matches:s=>{
      if(!n.promptText.trim()&&s.includes('aria-disabled=true')) return true
      return false
    },
    getAttribute:k=>k==='aria-label'?'生成':k==='aria-disabled'?String(!n.promptText.trim()):null,
    click(){
      if(!n.promptText.trim()) return
      n.submittedCount++
      n.processing=1
      ctx.setTimeout(()=>{
        n.processing=0
        n.ready++
      },40)
    }
  }

  const zeroSw={
    tagName:'BUTTON',
    disabled:forceZeroSwitchDisabled,
    parentElement:{getClientRects:()=>[1],innerText:'0积分畅用'},
    getClientRects:()=>[1],
    matches:s=>forceZeroSwitchDisabled&&s.includes(':disabled'),
    getAttribute:k=>k==='aria-label'?'0积分畅用':k==='aria-checked'?String(n.zeroChecked):k==='role'?'switch':null,
    click(){if(!forceZeroSwitchDisabled) n.zeroChecked=!n.zeroChecked}
  }

  const editor={
    isContentEditable:true,
    get innerText(){return n.promptText||'\n'},
    set innerText(v){n.promptText=v},
    focus(){},
    querySelector:()=>null
  }

  const modeBtn={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?('生成模式: '+n.refMode):k==='aria-expanded'?String(openListboxMode):null,
    innerText:n.refMode,
    click(){openListboxMode=!openListboxMode}
  }

  const sizeBtn={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?(`视频尺寸选项: ${n.ratio} · 720P · 1个, 免积分`):'false',
    innerText:`${n.ratio}\n720P`,
    click(){}
  }

  const makeDropSlot=(label,onDrop)=>({
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?label:null,
    dispatchEvent(ev){
      if(ev.type==='drop'&&ev.dataTransfer?.files?.length){
        onDrop([...ev.dataTransfer.files])
      }
    },
    click(){}
  })

  const makeRemoveBtn=(label,onRemove)=>({
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?label:null,
    click(){onRemove()}
  })

  formObj={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?(n.isImage?'图片':'视频'):null,
    querySelector(sel){
      if(sel==='button[aria-label^="生成模式"]') return modeBtn
      if(sel==='button[aria-label^="选择模型"]') return {getAttribute:()=>'选择模型: 即梦 Seedance 2.0 Fast VIP',innerText:'即梦 Seedance 2.0 Fast VIP'}
      if(sel.includes('视频尺寸选项')) return sizeBtn
      if(sel==='button[aria-label^="选择视频生成时长"]') return {getAttribute:()=>'选择视频生成时长: 10s',innerText:'10s'}
      if(sel==='button[aria-label="生成"]') return genBtn
      if(sel==='[role="switch"][aria-label="0积分畅用"]') return zeroSw
      if(sel.includes('[contenteditable="true"][aria-label="提示词"]')) return editor
      if(sel.includes('aria-busy="true"')) return null
      if(n.refMode==='首尾帧'){
        if(sel.includes('Remove 首帧')||sel.includes('Replace 首帧')){
          if(sel.startsWith('button[aria-label="添加 首帧"]')) return makeDropSlot(n.firstFrame?'Replace 首帧':'添加 首帧',fs=>{n.firstFrame=fs[0]})
          return n.firstFrame?makeRemoveBtn('Remove 首帧',()=>{n.firstFrame=null}):null
        }
        if(sel.includes('添加 首帧')) return makeDropSlot('添加 首帧',fs=>{n.firstFrame=fs[0]})
        if(sel.includes('Remove 尾帧')||sel.includes('Replace 尾帧')){
          if(sel.startsWith('button[aria-label="添加 尾帧"]')) return makeDropSlot(n.lastFrame?'Replace 尾帧':'添加 尾帧',fs=>{n.lastFrame=fs[0]})
          return n.lastFrame?makeRemoveBtn('Remove 尾帧',()=>{n.lastFrame=null}):null
        }
        if(sel.includes('添加 尾帧')) return makeDropSlot('添加 尾帧',fs=>{n.lastFrame=fs[0]})
      }else{
        if(sel==='button[aria-label="添加参考"]') return makeDropSlot('添加参考',fs=>{n.omniRefs.push(...fs)})
      }
      return null
    },
    querySelectorAll(sel){
      if(sel.includes('[role=switch]')) return [zeroSw]
      if(sel==='button[aria-label^="Remove "]'){
        if(n.refMode==='首尾帧'){
          const out=[]
          if(n.firstFrame) out.push(makeRemoveBtn('Remove 首帧',()=>{n.firstFrame=null}))
          if(n.lastFrame) out.push(makeRemoveBtn('Remove 尾帧',()=>{n.lastFrame=null}))
          return out
        }
        return n.omniRefs.map((f,idx)=>makeRemoveBtn('Remove '+f.name,()=>{n.omniRefs.splice(idx,1)}))
      }
      return []
    }
  }
  return formObj
}

const toolbarVideoBtn={
  getClientRects:()=>[1],
  getAttribute:k=>k==='aria-label'?'视频':null,
  click(){
    // Simulate Jimeng Canvas left toolbar "视频" button creating & selecting a fresh empty Video Node
    const fresh=createCanvasNodeMock({ready:0,processing:0,failed:0,refMode:'全能参考',ratio:'16:9',zeroChecked:false,promptText:''})
    selectedNode=fresh
  }
}
const toolbarImageBtn={
  getClientRects:()=>[1],
  getAttribute:k=>k==='aria-label'?'图片':null,
  click(){
    const fresh=createCanvasNodeMock({ready:0,processing:0,failed:0,refMode:'全能参考',ratio:'16:9',zeroChecked:true,promptText:'',isImage:true})
    selectedNode=fresh
  }
}

let virtualNow=new Date('2026-12-14T16:00:00.000+08:00').getTime()
const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
fakeDate.prototype=Date.prototype

const saved={},canvasDownloads=[]
const location=new URL('https://jimeng.jianying.com/ai-tool/ai-canvas/823431dd-8346-4439-b9c5-e2da7ee3a128')
const windowObj={}

let fitViewClicks=0
const boardUploadedFiles=[]
const canvasBoardPane={
  closest:()=>null,
  dispatchEvent(ev){
    if(ev.type==='drop'&&ev.dataTransfer?.files?.length){
      for(const f of [...ev.dataTransfer.files]){
        boardUploadedFiles.push(f.name)
        createCanvasNodeMock({ready:1,processing:0,failed:0,refMode:'全能参考',ratio:'16:9',zeroChecked:true,promptText:f.name,isImage:true})
      }
    }
  }
}
const fitViewBtn={
  click(){fitViewClicks++}
}

const documentObj={
  body:{},
  getElementById:id=>hosts.find(x=>x.id===id)||null,
  createElement:()=>({
    ...makeShadowEl('jingdui-video-panel'),
    attachShadow(){this.shadowRoot=shadowRoot;return shadowRoot}
  }),
  documentElement:{append:host=>hosts.push(host)},
  createTreeWalker(box){
    const nodes=box._textNodes||[]
    let idx=-1
    return {
      currentNode:null,
      nextNode(){
        if(++idx<nodes.length){this.currentNode=nodes[idx];return true}
        return false
      }
    }
  },
  createRange:()=>({selectNodeContents(){},collapse(){}}),
  execCommand(cmd,_,val){
    if(!selectedNode) return false
    if(cmd==='delete') selectedNode.promptText=''
    else if(cmd==='insertText') selectedNode.promptText=val
    return true
  },
  querySelector(sel){
    if(sel==='form[aria-label="视频"]') return selectedNode&&!selectedNode.isImage?buildFormDom(selectedNode):null
    if(sel==='form[aria-label="图片"]') return selectedNode&&selectedNode.isImage?buildFormDom(selectedNode):null
    if(sel==='form[aria-label="视频"],form[aria-label="图片"]') return selectedNode?buildFormDom(selectedNode):null
    if(sel.includes('Canvas left toolbar')&&sel.includes('视频')) return toolbarVideoBtn
    if(sel.includes('Canvas left toolbar')&&sel.includes('图片')) return toolbarImageBtn
    if(sel==='.react-flow__pane') return canvasBoardPane
    if(sel.includes('适应画布')) return fitViewBtn
    if(sel==='button[aria-label^="Canvas title:"]') return {getAttribute:()=>'Canvas title: 测试短剧画布',innerText:'测试短剧画布'}
    const idMatch=/data-node-id="([^"]+)"/.exec(sel)
    if(idMatch){
      const found=canvasNodes.find(n=>n.id===idMatch[1])
      return found?buildNodeDom(found):null
    }
    return null
  },
  querySelectorAll(sel){
    if(sel.includes('Canvas node')) return canvasNodes.map(buildNodeDom)
    if(sel.includes('[role="option"]')){
      if(openListboxMode){
        return ['首尾帧','全能参考'].map(m=>({
          getClientRects:()=>[1],
          getAttribute:k=>k==='aria-label'?m:'option',
          innerText:m,
          click(){if(selectedNode)selectedNode.refMode=m;openListboxMode=false}
        }))
      }
      return ['16:9','9:16'].map(r=>({
        getClientRects:()=>[1],
        getAttribute:k=>k==='aria-label'?r:'option',
        innerText:r,
        click(){if(selectedNode)selectedNode.ratio=r}
      }))
    }
    return []
  }
}
windowObj.document=documentObj

const ctx=vm.createContext({
  window:windowObj,
  document:documentObj,
  URL,URLSearchParams,location,console,Date:fakeDate,Math,Number,String,Array,Object,Set,Map,WeakMap,Promise,JSON,RegExp,Error,
  Uint8Array,atob,btoa,
  NodeFilter:{SHOW_TEXT:4},
  getSelection:()=>({removeAllRanges(){},addRange(){}}),
  getComputedStyle:el=>({
    display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto',
    textDecorationLine:(el?.className||'').includes('line-through')?'line-through':'none'
  }),
  DataTransfer:class{
    files=[];items={add:f=>this.files.push(f)}
    setData(){}
  },
  DragEvent:class{constructor(type,opts={}){this.type=type;this.dataTransfer=opts.dataTransfer}},
  PointerEvent:class{constructor(type){this.type=type}},
  MouseEvent:class{constructor(type='click'){this.type=type}},
  Event:class{constructor(type){this.type=type}},
  Option:class{constructor(t,v){this.text=t;this.value=v}},
  File:class{constructor(parts,name,opts={}){this.name=name;this.size=parts.reduce((n,p)=>n+(p?.size||p?.length||0),0);this.type=opts.type||'image/png';this.lastModified=opts.lastModified||1}},
  fetch:async url=>({ok:true,blob:async()=>({size:128,type:'image/png'})}),
  performance:{now:()=>100},
  setTimeout:(fn,ms=0)=>ms>=20000?setTimeout(fn,ms):(virtualNow+=Math.max(0,ms),setImmediate(fn)),
  clearTimeout:(id)=>{clearTimeout(id);clearImmediate(id)},
  setInterval:()=>1,
  clearInterval(){},
  requestAnimationFrame(fn){fn()},
  MutationObserver:class{observe(){} disconnect(){}},
  chrome:{
    runtime:{
      id:'test-ext',
      sendMessage:async msg=>{
        if(msg?.op==='download-media'){
          const id=canvasDownloads.length+1
          canvasDownloads.push({id,url:msg.url,filename:msg.filename})
          return {value:{downloadId:id,state:'complete',filename:msg.filename,fileSize:2048000,error:null}}
        }
        return {html,css:read('style.css'),downloadApiReady:true}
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

vm.runInContext(
  ['guard.js','preset.js','canvas.js','page.js','folder.js','progress.js','audit.js','queue.js'].map(read).join('\n'),
  ctx
)
vm.runInContext(read('bridge.js'),ctx)
for(let i=0;i<5;i++) await new Promise(r=>setImmediate(r))

// 1. Panel mounts on /ai-tool/ai-canvas/<projectId> with surface='canvas' & visible #surfaceBadge
assert.equal(hosts.length,1)
assert.equal(hosts[0].dataset.surface,'canvas')
assert.equal(ids.get('surfaceBadge').textContent,'画布模式')
const st0=await windowObj.jingdui.status()
assert.equal(st0.version,JSON.parse(read('manifest.json')).version)
assert.equal(st0.autoDownload,true)
assert.equal(st0.surface,'canvas')
assert.equal(st0.projectId,'823431dd-8346-4439-b9c5-e2da7ee3a128')
assert.equal(st0.scope,'canvas:823431dd-8346-4439-b9c5-e2da7ee3a128')
console.log('PASS: mounted on /ai-tool/ai-canvas/<projectId> with isolated canvas scope and visible Canvas mode bar')

// 2. Load 3 shots:
// - S01: 2 images (首帧 + 尾帧) -> auto selects 首尾帧
// - S02: 1 image (单首帧) -> auto selects 首尾帧
// - S03: 3 images (角色+场景多参考) -> auto selects 全能参考 in exact order!
await windowObj.jingdui.loadShots([
  {
    name:'S01',
    prompt:'第一镜首尾帧运镜提示词',
    images:[
      {name:'01_首帧.png',base64:btoa('first1')},
      {name:'02_尾帧.png',base64:btoa('last1')}
    ]
  },
  {
    name:'S02',
    prompt:'第二镜单首帧提示词',
    images:[
      {name:'01_首帧.png',base64:btoa('first2')}
    ]
  },
  {
    name:'S03',
    prompt:'第三镜多图全能参考提示词',
    images:[
      {name:'01_env.png',base64:btoa('env')},
      {name:'02_hero.png',base64:btoa('hero')},
      {name:'03_prop.png',base64:btoa('prop')}
    ]
  }
],'EP05_Canvas')

// 3. Verify ironclad 0-credit block on Canvas if quote is non-zero (90 credits)
forcePaidPrice=true
const fillBlocked=await windowObj.jingdui.fill()
assert.equal(fillBlocked.ok,false)
assert.match(fillBlocked.status.statusText,/0 积分/)
const blockedAudit=await windowObj.jingdui.audit()
assert.ok(blockedAudit.events.some(e=>e.event==='guard.blocked'),'0-credit block on Canvas must be recorded in Audit Log')
forcePaidPrice=false
console.log('PASS: Canvas 0-credit guard blocks non-zero price before upload/submit and records guard.blocked audit event')

// 4. Run full auto queue across S01 (首+尾帧), S02 (单首帧), S03 (3图全能参考)
await ids.get('run').onclick()

// Verify existing finished node was NEVER overwritten!
assert.equal(existingFinishedNode.promptText,'已有完成节点不可覆盖')
assert.equal(existingFinishedNode.submittedCount,0)

// Verify 3 independent new Video Nodes were created and submitted with 0积分畅用 turned ON
assert.equal(canvasNodes.length,4) // 1 pre-existing + 3 newly created (or reused empty + 2 new)
const submittedNodes=canvasNodes.filter(n=>n.submittedCount===1)
assert.equal(submittedNodes.length,3)

// S01 node: 首尾帧 with both firstFrame & lastFrame, inherited 9:16 ratio, 0积分畅用 enabled!
assert.equal(submittedNodes[0].refMode,'首尾帧')
assert.equal(submittedNodes[0].firstFrame?.name,'01_首帧.png')
assert.equal(submittedNodes[0].lastFrame?.name,'02_尾帧.png')
assert.equal(submittedNodes[0].ratio,'9:16')
assert.equal(submittedNodes[0].zeroChecked,true)

// S02 node: 首尾帧 with firstFrame only
assert.equal(submittedNodes[1].refMode,'首尾帧')
assert.equal(submittedNodes[1].firstFrame?.name,'01_首帧.png')
assert.equal(submittedNodes[1].lastFrame,null)
assert.equal(submittedNodes[1].zeroChecked,true)

// S03 node: 全能参考 with all 3 images in exact order
assert.equal(submittedNodes[2].refMode,'全能参考')
assert.deepEqual(submittedNodes[2].omniRefs.map(f=>f.name),['01_env.png','02_hero.png','03_prop.png'])
assert.equal(submittedNodes[2].zeroChecked,true)
console.log('PASS: Canvas queue created per-shot Video Nodes, enabled 0积分畅用, inherited 9:16 ratio, and handled 首尾帧 + 全能参考')

// 5. Verify Audit Log recorded surface='canvas', refMode ('首尾帧' / '全能参考'), nodeId, and exact submission timestamps
const finalAudit=await windowObj.jingdui.audit({limit:10})
assert.equal(finalAudit.summary.totalSubmissions,3)
assert.equal(finalAudit.summary.completedCount,3)
assert.equal(finalAudit.summary.downloadedCount,3,'All 3 consecutive Canvas shots must auto-download without 2nd-download failure!')
assert.deepEqual(canvasDownloads.map(d=>d.filename),['镜队/EP05_Canvas/S01.mp4','镜队/EP05_Canvas/S02.mp4','镜队/EP05_Canvas/S03.mp4'])
assert.equal(finalAudit.generations[0].shot,'S03')
assert.equal(finalAudit.generations[0].surfaceText,'画布·全能参考')
assert.equal(finalAudit.generations[1].shot,'S02')
assert.equal(finalAudit.generations[1].surfaceText,'画布·首尾帧')
assert.equal(finalAudit.generations[2].shot,'S01')
assert.equal(finalAudit.generations[2].surfaceText,'画布·首尾帧')
assert.ok(finalAudit.generations.every(g=>g.nodeId&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(g.submittedAtLocal)))

const csv=(await windowObj.jingdui.exportAudit('csv')).content
assert.ok(csv.includes('画布·首尾帧'))
assert.ok(csv.includes('画布·全能参考'))
assert.ok(csv.includes(submittedNodes[0].id))
console.log('PASS: Canvas submissions audited with exact submittedAt timestamps, surfaceText (画布·首尾帧), and nodeIds in CSV/JSON')

// 6. Verify non-Agent Canvas Workspace UI (#canvasSection): create Video/Image nodes, quick mode toggle, node inspector, and batch download!
assert.equal(ids.get('canvasSection').hidden,false,'Canvas workspace section must be visible on Canvas route')
assert.match(ids.get('canvasBadge').textContent,/4 节点 · 4 出片/)

// Toggle Canvas workspace drawer open & verify rendered node list + selected bar
ids.get('canvasToggle').click()
assert.equal(ids.get('canvasDrawer').hidden,false)
assert.equal(mainEl.getAttribute('data-canvas-open'),'true')
assert.ok(ids.get('canvasNodeList').innerHTML.includes(existingFinishedNode.id))
assert.ok(ids.get('canvasNodeList').innerHTML.includes('⬇ 下载'))

// Non-Agent 1-click quick reference mode toggle
ids.get('canvasModeFirstLast').click()
await new Promise(r=>setImmediate(r))
assert.equal((await windowObj.jingdui.getPreset()).preset.refMode,'first_last')
assert.equal(ids.get('canvasModeFirstLast').getAttribute('data-active'),'true')
ids.get('canvasModeAuto').click()
await new Promise(r=>setImmediate(r))
assert.equal((await windowObj.jingdui.getPreset()).preset.refMode,'auto')

// Non-Agent 1-click create Image Node from panel toolbar (no Agent required!)
const countBeforeCreate=canvasNodes.length
ids.get('canvasNewImageBtn').click()
for(let i=0;i<15;i++) await new Promise(r=>setImmediate(r))
assert.equal(canvasNodes.length,countBeforeCreate+1)
assert.equal(selectedNode.isImage,true)
assert.match(ids.get('canvasSelBar').textContent,/图片节点/)

// Non-Agent 1-click batch download ALL ready Canvas nodes (including pre-existing finished node never submitted by queue!)
const dlCountBeforeBatch=canvasDownloads.length
ids.get('canvasDownloadAllBtn').click()
for(let i=0;i<40;i++) await new Promise(r=>setImmediate(r))
assert.equal(canvasDownloads.length,dlCountBeforeBatch+4,'Batch download must download all 4 ready Canvas nodes including pre-existing node!')
console.log('PASS: Non-Agent Canvas Workspace UI (create Video/Image node, quick mode toggle, node list, batch download all ready nodes) verified!')

// 7. Verify Agent Canvas namespace (window.jingdui.canvas.*) & Agent workflow primitives (snapshot, runShot, batch, waitForIdle, parallel RPC)!
assert.equal(windowObj.jingdui.isReady(),true)
const wr=await windowObj.jingdui.waitReady(3000)
assert.equal(wr.ready,true)

// Parallel collision-free RPCs
const [snap,caps,nodeList]=await Promise.all([
  windowObj.jingdui.snapshot(),
  windowObj.jingdui.capabilities(),
  windowObj.jingdui.canvas.list()
])
assert.equal(snap.surface,'canvas')
assert.equal(snap.canvas.nodes.videoNodes,4)
assert.equal(snap.canvas.nodes.imageNodes,1)
assert.ok(Array.isArray(snap.suggestedActions)&&snap.suggestedActions.length>0)
assert.ok(caps.groups.canvas.includes('canvas.create'))
assert.equal(nodeList.readyCount,4)

// Agent canvas.create + canvas.select + canvas.inspect + canvas.fillNode (complete end-to-end!) + canvas.downloadNode
const createdVid=await windowObj.jingdui.canvas.create({mediaType:'video',refMode:'first_last',ensureZero:true})
assert.equal(createdVid.ok,true)
assert.equal(createdVid.refMode,'首尾帧')
assert.equal(createdVid.zeroCostOk,true)

const selBack=await windowObj.jingdui.canvas.select(existingFinishedNode.id)
assert.equal(selBack.ok,true)
assert.equal(selBack.nodeId,existingFinishedNode.id)
const inspected=await windowObj.jingdui.canvas.inspect()
assert.equal(inspected.form.selectedNodeId,existingFinishedNode.id)

// Agent canvas.fillNode targeting the newly created blank node with full submit + wait completion!
const filledAndDone=await windowObj.jingdui.canvas.fillNode({
  nodeId:createdVid.nodeId,
  name:'S99_AgentCanvas',
  prompt:'Agent 原子画布直填并提交完成测试提示词',
  images:[{name:'01_首帧.png',base64:btoa('agent-canvas-f1')}],
  submit:true,
  wait:true
})
assert.equal(filledAndDone.ok,true)
assert.equal(filledAndDone.stage,'completed')
assert.equal(filledAndDone.nodeId,createdVid.nodeId)
assert.equal(filledAndDone.record?.status,'done')

// Agent canvas.downloadNode on pre-existing manual node
const dlPre=await windowObj.jingdui.canvas.downloadNode(existingFinishedNode.id,{name:'ManualNode01'})
assert.equal(dlPre.ok,true)
assert.equal(dlPre.nodeId,existingFinishedNode.id)
assert.match(dlPre.filename,/ManualNode01\.mp4/)

// Agent batch() multi-step execution (including dot-syntax canvas.* command aliases!) + idle wait
const batchRes=await windowObj.jingdui.batch([
  {cmd:'setPreset',args:{ratio:'16:9'}},
  {cmd:'canvas.togglePanel',args:{open:false}},
  {cmd:'canvas.list'}
])
assert.equal(batchRes.ok,true)
assert.equal(batchRes.completed,3)
assert.equal(batchRes.results[2].result.readyCount,5)

const idleRes=await windowObj.jingdui.waitForIdle({timeoutMs:3000})
assert.equal(idleRes.ok,true)
assert.equal(idleRes.idle,true)
console.log('PASS: Agent Canvas namespace (canvas.list/inspect/create/select/fillNode/downloadNode), parallel RPC, snapshot, capabilities, batch & waitForIdle all verified!')

// 8. Verify Agent Canvas Bulk Material Upload (uploadAllMaterials -> board & node & >12 splitNodes & source:'folder')!
// 8a. Bulk upload 6 base64/dataUrl material images directly onto Canvas board (chunked by batchSize=4)
const boardBulkRes=await windowObj.jingdui.canvas.uploadAllMaterials({
  target:'board',
  batchSize:4,
  images:[
    {name:'01_ENV01-雨夜长街.png',base64:btoa('m1')},
    {name:'02_CH01-主角四视图.png',dataUrl:'data:image/png;base64,'+btoa('m2')},
    {name:'03_CH02-女主正脸.png',base64:btoa('m3')},
    {name:'04_PROP01-古董怀表.png',base64:btoa('m4')},
    {name:'05_ENV02-办公室.png',base64:btoa('m5')},
    {name:'06_PROP02-雨伞.png',base64:btoa('m6')}
  ]
})
assert.equal(boardBulkRes.ok,true)
assert.equal(boardBulkRes.target,'board')
assert.equal(boardBulkRes.uploadedCount,6)
assert.equal(boardBulkRes.newNodeIds.length,6)
assert.deepEqual(boardUploadedFiles.slice(-6),[
  '01_ENV01-雨夜长街.png','02_CH01-主角四视图.png','03_CH02-女主正脸.png',
  '04_PROP01-古董怀表.png','05_ENV02-办公室.png','06_PROP02-雨伞.png'
])

// 8b. Upload 14 materials to Canvas generation nodes with splitNodes:true -> automatically splits into 12 + 2 across 2 nodes!
const manyImgs=Array.from({length:14},(_,i)=>({name:`M${String(i+1).padStart(2,'0')}.png`,base64:btoa('img'+i)}))
const splitNodeRes=await windowObj.jingdui.canvas.uploadAllMaterials({
  target:'node',
  splitNodes:true,
  forceNew:true,
  images:manyImgs
})
assert.equal(splitNodeRes.ok,true)
assert.equal(splitNodeRes.target,'node')
assert.equal(splitNodeRes.uploadedCount,14)
assert.equal(splitNodeRes.nodeIds.length,2)
const splitN1=canvasNodes.find(n=>n.id===splitNodeRes.nodeIds[0])
const splitN2=canvasNodes.find(n=>n.id===splitNodeRes.nodeIds[1])
assert.equal(splitN1.omniRefs.length,12)
assert.equal(splitN2.omniRefs.length,2)

// 8c. Load a multi-shot episode & upload ALL unique deduplicated folder material images onto Canvas board!
await windowObj.jingdui.loadShots([
  {name:'C01',prompt:'铺镜第一镜',images:[{name:'shared_env.png',base64:btoa('se')},{name:'c01_a.png',base64:btoa('ca')}]},
  {name:'C02',prompt:'铺镜第二镜',images:[{name:'shared_env.png',base64:btoa('se')},{name:'c02_b.png',base64:btoa('cb')}]}
],'EP_CanvasStage')
const folderUploadRes=await windowObj.jingdui.canvas.uploadAllMaterials({source:'folder',target:'board'})
assert.equal(folderUploadRes.ok,true)
assert.equal(folderUploadRes.uploadedCount,3,'Must deduplicate shared_env.png across shots and upload all 3 unique materials!')
console.log('PASS: Agent canvas.uploadAllMaterials (board bulk drop, >12 splitNodes, deduplicated folder/library upload) verified!')

// 9. Verify advanced Canvas workflows: stageShots + pre-submit node lock + updateNode + cloneNode + chainFromNode + fixAllBlanks + fitView!
const stageRes=await windowObj.jingdui.canvas.stageShots()
assert.equal(stageRes.ok,true)
assert.equal(stageRes.stagedCount,2)
const stagedNode1Id=stageRes.nodes[0].nodeId
const stagedNode2Id=stageRes.nodes[1].nodeId
assert.notEqual(stagedNode1Id,stagedNode2Id)
// User clicks away to inspect existingFinishedNode before running auto queue -> pre-submit node lock must still submit stagedNode1 & stagedNode2!
await windowObj.jingdui.canvas.select(existingFinishedNode.id)
assert.equal(selectedNode.id,existingFinishedNode.id)
const beforeNodesForAuto=canvasNodes.length
await ids.get('run').onclick()
assert.equal(canvasNodes.length,beforeNodesForAuto,'Pre-staged Canvas shots must reuse their staged nodes without creating duplicates!')
assert.equal(canvasNodes.find(n=>n.id===stagedNode1Id).submittedCount,1)
assert.equal(canvasNodes.find(n=>n.id===stagedNode2Id).submittedCount,1)

// canvas.updateNode, canvas.cloneNode, canvas.chainFromNode, canvas.fixAllBlanks & canvas.fitView
const updRes=await windowObj.jingdui.canvas.updateNode(splitNodeRes.nodeIds[1],{prompt:'原地更新的画布提示词',ratio:'9:16',ensureZero:true})
assert.equal(updRes.ok,true)
assert.equal(canvasNodes.find(n=>n.id===splitNodeRes.nodeIds[1]).promptText,'原地更新的画布提示词')

const cloneRes=await windowObj.jingdui.canvas.cloneNode(stagedNode1Id)
assert.equal(cloneRes.ok,true)
assert.equal(cloneRes.clonedFrom,stagedNode1Id)
assert.equal(cloneRes.promptCopied,true)

const chainRes=await windowObj.jingdui.canvas.chainFromNode(stagedNode1Id,{prompt:'尾帧续接下一镜提示词'})
assert.equal(chainRes.ok,true)
assert.equal(chainRes.chainedFrom,stagedNode1Id)
assert.equal(chainRes.refMode,'首尾帧')
const chainedNode=canvasNodes.find(n=>n.id===chainRes.nodeId)
assert.ok(chainedNode.firstFrame,'Chained Video Node must have extracted frame injected into 首帧!')
assert.equal(chainedNode.promptText,'尾帧续接下一镜提示词')

const fixAllRes=await windowObj.jingdui.canvas.fixAllBlanks()
assert.equal(fixAllRes.ok,true)
assert.ok(fixAllRes.totalBlanks>=1)

const fitRes=await windowObj.jingdui.canvas.fitView()
assert.equal(fitRes.ok,true)
assert.equal(fitViewClicks,1)
console.log('PASS: Advanced Canvas ops (stageShots + pre-submit node lock, updateNode, cloneNode, chainFromNode, fixAllBlanks, fitView) all verified!')

// 10. Verify board upload deduplication (skip existing stems without re-uploading!) & Canvas composerChip mention builder!
const dedupRes=await windowObj.jingdui.canvas.uploadAllMaterials({
  target:'board',
  images:[
    {name:'shared_env.png',base64:btoa('se')},
    {name:'WLNEW_UNIQUE.png',base64:btoa('new')}
  ]
})
assert.equal(dedupRes.ok,true)
assert.equal(dedupRes.skippedExistingCount,1,'Existing board asset shared_env.png must be deduplicated!')
assert.equal(dedupRes.uploadedCount,1,'Only the truly new WLNEW_UNIQUE.png should be uploaded!')

const dedupAllRes=await windowObj.jingdui.canvas.uploadAllMaterials({
  target:'board',
  images:[{name:'WLNEW_UNIQUE.png',base64:btoa('new')}]
})
assert.equal(dedupAllRes.ok,true)
assert.equal(dedupAllRes.uploadedCount,0)
assert.equal(dedupAllRes.skippedExistingCount,1)
assert.equal(dedupAllRes.method,'dedup-skip')

// Verify bridge.js Canvas composerChip serialization + blob uploading gate in isolated sandbox
{
  const chipDocStore={doc:null}
  const canvasMaterials=[{
    id:'slot-1',
    fileName:'ENV02-卧室空镜',
    label:'ENV02-卧室空镜',
    type:2,
    presentation:{
      kind:2,
      thumbnailUrl:'blob:https://jimeng.jianying.com/temp-uploading'
    }
  }]
  const fakeEditor={
    schema:{nodes:{composerChip:{spec:{attrs:{chipId:{},kind:{},data:{}}}}}},
    commands:{
      focus(){},
      setContent(doc){chipDocStore.doc=doc;return true}
    },
    getJSON(){return chipDocStore.doc}
  }
  const fakeEditorEl={
    editor:fakeEditor,
    innerText:'参考图绑定：ENV02-卧室空镜'
  }
  const fakeForm={
    __reactFiber$test:{
      memoizedProps:{
        materials:canvasMaterials,
        onMaterialRemove:()=>{}
      },
      return:null,child:null,sibling:null
    },
    querySelector(sel){
      if(sel.includes('ProseMirror')||sel.includes('提示词')) return fakeEditorEl
      return null
    }
  }
  const attrs=new Map()
  const listeners=new Map()
  const bridgeDoc={
    documentElement:{
      setAttribute(k,v){attrs.set(k,String(v))},
      getAttribute(k){return attrs.get(k)??null},
      removeAttribute(k){attrs.delete(k)}
    },
    querySelector(sel){return sel.includes('form')?fakeForm:null},
    addEventListener(t,fn){if(!listeners.has(t))listeners.set(t,new Set());listeners.get(t).add(fn)},
    removeEventListener(t,fn){listeners.get(t)?.delete(fn)},
    dispatchEvent(ev){for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev); return true}
  }
  const bridgeWin={document:bridgeDoc,Event,Date,Map,Set,JSON,Array,Object,String,Number,Boolean,RegExp,Promise,setTimeout,clearTimeout}
  bridgeWin.window=bridgeWin
  vm.runInNewContext(read('bridge.js'),bridgeWin)

  const callRefs=async(payload)=>{
    const id='t_'+Math.random().toString(36).slice(2,6)
    return new Promise(resolve=>{
      const onRes=()=>{
        bridgeDoc.removeEventListener('jingdui:refs-res-'+id,onRes)
        resolve(JSON.parse(attrs.get('data-jingdui-refs-res-'+id)))
      }
      bridgeDoc.addEventListener('jingdui:refs-res-'+id,onRes)
      attrs.set('data-jingdui-refs-req-'+id,JSON.stringify(payload))
      attrs.set('data-jingdui-refs-req-id',id)
      bridgeDoc.dispatchEvent(new Event('jingdui:refs-req'))
    })
  }

  // While thumbnailUrl is still blob:, bridge MUST report materials-uploading instead of emitting broken URI!
  const blobRes=await callRefs({op:'writePrompt',surface:'canvas',mediaType:'video',prompt:'场景：@ENV02-卧室空镜.png'})
  assert.equal(blobRes.ok,false)
  assert.equal(blobRes.reason,'materials-uploading')

  // Once cloud CDN URL settles, bridge MUST emit native composerChip with full tos-cn-i-... URI!
  canvasMaterials[0].presentation.thumbnailUrl='https://p9-dreamina-sign.byteimg.com/tos-cn-i-tb4s082cfz/abc123def456~tplv-tb4s082cfz-aigc_resize:360:360.webp?x=1'
  const okRes=await callRefs({op:'writePrompt',surface:'canvas',mediaType:'video',prompt:'场景：@ENV02-卧室空镜.png（测试）',fileNames:['ENV02-卧室空镜.png']})
  assert.equal(okRes.ok,true)
  assert.equal(okRes.chipType,'composerChip')
  assert.equal(okRes.boundCount,1)
  const chip=chipDocStore.doc.content[0].content.find(n=>n.type==='composerChip')
  assert.ok(chip,'Must emit native composerChip node!')
  assert.equal(chip.attrs.chipId,'slot-1')
  assert.equal(chip.attrs.data.reference.uri,'tos-cn-i-tb4s082cfz/abc123def456')
  assert.equal(chip.attrs.data.part.extra.generationPromptWireMaterial.imageUri,'tos-cn-i-tb4s082cfz/abc123def456')
}

// 11. Verify modern Jimeng Canvas single-resource status ("1 resource. Current preview: 正在生成视频") parsing!
{
  const makeNode=(srText,innerText,hasCancel,hasVideo)=>({
    dataset:{nodeId:'node_single_1',id:'node_single_1',selected:'false'},
    className:'infinite-flow__node react-flow__node react-flow__node-video',
    innerText,
    getAttribute:k=>k==='aria-label'?'视频 node: EP001-S01':null,
    querySelectorAll:sel=>sel==='.sr-only'?[{textContent:srText}]:[],
    querySelector:sel=>{
      if(sel.includes('取消生成')) return hasCancel?{}:null
      if(sel==='video') return hasVideo?{currentSrc:'https://vod.example/ep001_s01.mp4',src:'https://vod.example/ep001_s01.mp4'}:null
      return null
    }
  })
  const procSt=ctx.readCanvasNodeStatus(makeNode(
    '1 resource. Current preview: 正在生成视频. Not selected.',
    'EP001-S01\n当前排队 (4561/4632) 位，预计还需等待 26 分钟\n取消生成',
    true,false
  ))
  assert.equal(procSt.processing,1,'Must detect 1-resource queued/generating node!')
  assert.equal(procSt.state,'processing')
  assert.equal(procSt.ready,0)

  const readySt=ctx.readCanvasNodeStatus(makeNode(
    '1 resource. Current preview: EP001-S01. Not selected.',
    'EP001-S01',
    false,true
  ))
  assert.equal(readySt.processing,0)
  assert.equal(readySt.ready,1,'Must detect 1-resource completed video node!')
  assert.equal(readySt.state,'ready')
}
console.log('PASS: Canvas board upload deduplication + native composerChip @mention binding & modern 1-resource status detection verified!')
