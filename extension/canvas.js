// Jimeng AI Canvas (/ai-tool/ai-canvas/<projectId>) DOM driver (isolated world).
// Supports per-shot Video Node creation/reuse, First & Last Frame (首尾帧) & Omni Reference (全能参考),
// automatic 0-credit switch activation + mandatory 0-credit quote verification, and node status polling.

function parseCanvasProjectId(pathname){
  const m=/^\/ai-tool\/(?:ai-)?canvas\/([^/?#]+)/.exec(pathname||'')
  return m?m[1]:null
}

function isCanvasRoute(pathname){
  return !!parseCanvasProjectId(pathname)
}

function canvasVisible(el){
  if(typeof elementChainVisible==='function') return elementChainVisible(el)
  if(!el?.getClientRects?.().length) return false
  const st=getComputedStyle(el)
  return st.display!=='none'&&st.visibility!=='hidden'&&(st.opacity==null||st.opacity===''||Number(st.opacity)>0)
}

function parseCanvasNodeCounts(text){
  const m=/(\d+)\s+ready,\s*(\d+)\s+processing,\s*(\d+)\s+failed/i.exec(text||'')
  if(!m) return {ready:0,processing:0,failed:0,parsed:false}
  return {ready:Number(m[1])||0,processing:Number(m[2])||0,failed:Number(m[3])||0,parsed:true}
}

function readCanvasNodeStatus(node){
  if(!node) return null
  const nodeId=node.dataset?.nodeId||node.dataset?.id||null
  const descIds=(node.getAttribute?.('aria-describedby')||'').split(/\s+/).filter(Boolean)
  const descTexts=descIds.map(id=>document.getElementById(id)?.textContent||'').filter(Boolean)
  const srTexts=[...(node.querySelectorAll?.('.sr-only')||[])].map(e=>e.textContent||'').filter(Boolean)
  const rawStatus=[...descTexts,...srTexts].find(t=>/ready,\s*\d+\s+processing/i.test(t))||descTexts[0]||srTexts[0]||''
  let counts=parseCanvasNodeCounts(rawStatus)
  const ariaLabel=node.getAttribute?.('aria-label')||''
  const cls=typeof node.className==='string'?node.className:''
  const isVideo=cls.includes('react-flow__node-video')||/^视频\s*node/i.test(ariaLabel)
  const isImage=cls.includes('react-flow__node-image')||/^图片\s*node/i.test(ariaLabel)
  const selected=cls.split(/\s+/).includes('selected')||node.dataset?.selected==='true'||
    (!/\bNot\s+selected\b/i.test(rawStatus)&&/\bSelected\b/.test(rawStatus))
  const vid=node.querySelector?.('video')||null
  const videoSrc=vid?(vid.currentSrc||vid.src||vid.querySelector?.('source')?.src||''):''
  const posterImgs=[...(node.querySelectorAll?.('img')||[])].filter(img=>{
    const alt=img.getAttribute?.('alt')||''
    const src=img.currentSrc||img.src||''
    return src&&!/暂无视频/.test(alt)&&!src.startsWith('data:')
  })
  const mediaSig=videoSrc||(posterImgs[0]?.src||'')
  const hasMedia=!!(videoSrc||posterImgs.length)
  const contentStateEls=[
    ...(node.hasAttribute?.('data-canvas-content-state')?[node]:[]),
    ...(node.querySelectorAll?.('[data-canvas-content-state]')||[])
  ]
  const contentStates=contentStateEls
    .map(el=>String(el.getAttribute?.('data-canvas-content-state')||'').trim().toLowerCase())
    .filter(Boolean)
  const primaryContentState=contentStates[0]||null
  const errorStateEl=contentStateEls.find(el=>/^(?:business_error|media_error|failed|error)$/.test(String(el.getAttribute?.('data-canvas-content-state')||'').trim().toLowerCase()))||null
  const alertEl=node.querySelector?.('[role="alert"]')||null
  const domErrorText=((errorStateEl?.innerText||errorStateEl?.textContent||'')||(alertEl?.innerText||alertEl?.textContent||'')).trim()
  const nodeText=String(node.innerText||'')
  const combined=rawStatus+' '+nodeText

  // Modern Jimeng Canvas single-resource & zoomed-out micro-LOD format:
  // - Full mode: "1 resource. Current preview: 正在生成视频. Not selected." or <p data-canvas-content-state="business_error">...</p>
  // - Micro LOD: <div data-canvas-native-micro="video" data-canvas-content-state="queued|generating|content|business_error|empty">
  let looksFailed=false
  if(!counts.parsed){
    const hasCancelBtn=!!node.querySelector?.('button[aria-label="取消生成"],button[aria-label="取消排队"]')
    const resMatch=/\b(\d+)\s+resources?\b/i.exec(rawStatus)
    const resCount=resMatch?(Number(resMatch[1])||0):0
    const csProcessing=contentStates.some(s=>s==='queued'||s==='generating'||s==='processing')
    const csFailed=contentStates.some(s=>s==='business_error'||s==='media_error'||s==='failed'||s==='error')
    const csReady=contentStates.some(s=>s==='content'||s==='no_poster')
    const looksProcessing=hasCancelBtn||csProcessing||
      /正在生成|排队中|当前排队|预计还需等待|任务提交中|生成队列拥挤|处理中|generating|processing|queued/i.test(combined)
    looksFailed=!looksProcessing&&!videoSrc&&(csFailed||
      (typeof generationFailedText==='function'?generationFailedText(combined):/生成失败|任务失败|违规|failed/i.test(combined)))
    if(looksProcessing){
      counts={ready:0,processing:Math.max(1,resCount||1),failed:0,parsed:true}
    }else if(looksFailed){
      counts={ready:0,processing:0,failed:Math.max(1,resCount||1),parsed:true}
    }else if((resCount>0&&(hasMedia||isVideo||csReady))||(isVideo&&(hasMedia||csReady))){
      counts={ready:Math.max(1,resCount||1),processing:0,failed:0,parsed:true}
    }
  }

  const kind=isVideo?'video':isImage?'image':'other'
  const isBoardAsset=!!(isImage&&!counts.parsed&&counts.ready===0&&hasMedia)
  const isUploadingBlob=/^blob:/i.test(videoSrc||(posterImgs[0]?.src||''))
  const state=counts.processing>0?'processing':(counts.failed>0&&counts.ready===0?'failed':(counts.ready>0||hasMedia?'ready':'blank'))
  const errorMessage=counts.failed>0
    ?(domErrorText||(typeof extractFailureReason==='function'?extractFailureReason(nodeText||rawStatus):'')||null)
    :null
  const title=ariaLabel.replace(/^(?:视频|图片|video|image)\s*node\s*[:：]?\s*/i,'').trim()
  return {
    el:node,
    nodeId,
    kind,
    state,
    contentState:primaryContentState,
    errorMessage,
    title,
    isVideo,
    isImage,
    isBoardAsset,
    isUploadingBlob,
    selected,
    ariaLabel,
    rawStatus:rawStatus.trim(),
    ...counts,
    hasVideo:!!videoSrc,
    hasMedia,
    mediaUrl:videoSrc||(posterImgs[0]?.src||''),
    posterUrl:posterImgs[0]?.src||'',
    mediaSig
  }
}

function listCanvasNodes(){
  return [...(document.querySelectorAll?.('[aria-roledescription="Canvas node"],.react-flow__node[data-node-id]')||[])]
    .map(readCanvasNodeStatus)
    .filter(Boolean)
}

function summarizeCanvasNodes(){
  const raw=listCanvasNodes()
  const mediaNodes=raw.filter(n=>n.isVideo||n.isImage)
  const sel=raw.find(n=>n.selected)||null
  return {
    total:raw.length,
    mediaTotal:mediaNodes.length,
    videoNodes:raw.filter(n=>n.isVideo).length,
    imageNodes:raw.filter(n=>n.isImage).length,
    readyCount:mediaNodes.filter(n=>n.ready>0).length,
    readyVideos:raw.filter(n=>n.isVideo&&n.ready>0).length,
    readyImages:raw.filter(n=>n.isImage&&n.ready>0).length,
    processingCount:mediaNodes.filter(n=>n.processing>0).length,
    processingVideos:raw.filter(n=>n.isVideo&&n.processing>0).length,
    processingImages:raw.filter(n=>n.isImage&&n.processing>0).length,
    blankCount:mediaNodes.filter(n=>n.state==='blank').length,
    failedCount:mediaNodes.filter(n=>n.state==='failed').length,
    selectedNodeId:sel?.nodeId||null,
    selectedKind:sel?.kind||null,
    nodes:mediaNodes.map((n,index)=>({
      index,
      nodeId:n.nodeId,
      kind:n.kind,
      state:n.state,
      isBoardAsset:!!n.isBoardAsset,
      title:n.title||((n.isImage?'图片节点 ':'视频节点 ')+'#'+(index+1)),
      selected:n.selected,
      ready:n.ready,
      processing:n.processing,
      failed:n.failed,
      contentState:n.contentState||null,
      errorMessage:n.errorMessage||null,
      hasVideo:n.hasVideo,
      hasMedia:n.hasMedia,
      mediaUrl:n.mediaUrl||null,
      ariaLabel:n.ariaLabel
    }))
  }
}

function findCanvasToolbarButton(mediaType='video'){
  const isImage=mediaType==='image'
  const mediaLabel=isImage?'图片':'视频'
  const toolbarKey=isImage?'image':'video'
  const selectors=[
    `[aria-label="Canvas left toolbar"] button[aria-label="${mediaLabel}"]`,
    `[aria-label="Canvas left toolbar"] [data-toolbar-item="${toolbarKey}"]`,
    `[aria-label="Canvas left toolbar"] button[aria-label*="${mediaLabel}"]`,
    `[data-toolbar-item="${toolbarKey}"]`
  ]
  for(const sel of selectors){
    const btn=document.querySelector?.(sel)
    if(btn) return btn
  }
  return null
}

function selectedCanvasVideoNode(mediaType='video'){
  const wantImage=mediaType==='image'
  return listCanvasNodes().find(n=>(wantImage?n.isImage:n.isVideo)&&n.selected)||null
}

function getCanvasVideoForm(mediaType='video'){
  const label=mediaType==='image'?'图片':'视频'
  const form=document.querySelector?.(`form[aria-label="${label}"]`)||null
  return form&&canvasVisible(form)?form:null
}

function readCanvasEditorText(el){
  if(!el) return ''
  if(!el.isContentEditable) return el.value||''
  let text=el.innerText||''
  if(el.querySelector?.('.document-placeholder-widget,[class*="document-placeholder"]')&&el.cloneNode){
    const copy=el.cloneNode(true)
    copy.querySelectorAll('.document-placeholder-widget,[class*="document-placeholder"]').forEach(n=>n.remove())
    text=copy.innerText||copy.textContent||''
  }
  const compact=text.replace(/[\s\u200b-\u200f\ufeff]/g,'')
  if(!compact||/^(?:上传最多12个参考素材|输入文字[，,]?描述你想创作的画面内容|使用@?快速调用参考内容)/.test(compact)) return ''
  return text
}

function writeCanvasEditorText(el,value){
  const norm=s=>(s||'').replace(/\s+/g,' ').trim()
  el.focus?.()
  if(el.isContentEditable){
    const cur=readCanvasEditorText(el)
    if(!value&&!cur.trim()) return
    const sel=getSelection()
    if(cur.trim()){
      const clearRange=document.createRange()
      clearRange.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(clearRange)
      document.execCommand('delete',false,'')
    }
    if(!value) return
    const range=document.createRange()
    const p=el.querySelector?.('p')||el
    range.selectNodeContents(p)
    range.collapse?.(false)
    sel.removeAllRanges()
    sel.addRange(range)
    const ok=document.execCommand('insertText',false,value)
    if(ok&&norm(readCanvasEditorText(el))===norm(value)) return
    if(typeof DataTransfer==='function'&&typeof ClipboardEvent==='function'){
      const dt=new DataTransfer()
      dt.setData?.('text/plain',value)
      el.dispatchEvent?.(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
    }
    if(norm(readCanvasEditorText(el))!==norm(value)) throw Error('画布提示词框写入失败')
  }else{
    el.value=value
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
  }
}

function canvasFormSnapshot(form){
  if(!form) return null
  const modeBtn=form.querySelector('button[aria-label^="生成模式"]')
  const modelBtn=form.querySelector('button[aria-label^="选择模型"]')
  const sizeBtn=form.querySelector('button[aria-label^="视频尺寸选项"],button[aria-label^="图片尺寸选项"]')
  const durBtn=form.querySelector('button[aria-label^="选择视频生成时长"]')
  const allGenBtns=[...(form.querySelectorAll?.('button[aria-label="生成"]')||[])]
  const genBtn=allGenBtns.find(b=>!(typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b))&&canvasVisible(b))||
    allGenBtns.find(b=>!(typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b)))||
    allGenBtns[0]||form.querySelector?.('button[aria-label="生成"]')||null
  const zeroSw=form.querySelector('[role="switch"][aria-label="0积分畅用"]')
  const editor=form.querySelector('[contenteditable="true"][aria-label="提示词"],textarea[aria-label="提示词"]')
  const modeAria=modeBtn?.getAttribute('aria-label')||modeBtn?.innerText||''
  const refMode=modeAria.includes('首尾帧')?'首尾帧':modeAria.includes('全能参考')?'全能参考':(modeBtn?.innerText?.trim()||null)
  const modelAria=modelBtn?.getAttribute('aria-label')||''
  const model=(modelBtn?.innerText||'').trim()||modelAria.replace(/^选择模型:\s*/,'').split(',')[0]?.trim()||null
  const sizeAria=sizeBtn?.getAttribute('aria-label')||''
  const ratioMatch=/\b(21:9|16:9|9:16|4:3|3:4|1:1)\b/.exec(sizeAria+' '+(sizeBtn?.innerText||''))
  const resMatch=/\b(480P|720P|1080P|2K|4K)\b/i.exec(sizeAria+' '+(sizeBtn?.innerText||''))
  const duration=(durBtn?.innerText||'').trim()||null
  const removes=[...form.querySelectorAll('button[aria-label^="Remove "]')]
  const firstFrameFilled=!!form.querySelector('button[aria-label="Remove 首帧"],button[aria-label="Replace 首帧"]')
  const lastFrameFilled=!!form.querySelector('button[aria-label="Remove 尾帧"],button[aria-label="Replace 尾帧"]')
  const btnReady=!!(genBtn&&canvasVisible(genBtn)&&!genBtn.disabled&&
    !genBtn.matches(':disabled,[aria-disabled=true],[aria-busy=true],[data-disabled=true],[inert]')&&
    getComputedStyle(genBtn).pointerEvents!=='none')
  const slotBusy=!!(form.querySelector('[aria-busy="true"][data-slot="generation-material-slot"]')||
    (!btnReady&&[...(form.querySelectorAll?.('[data-generation-image-presentation-pending]')||[])].some(canvasVisible)))
  return {
    form,
    editor,
    genBtn,
    zeroSw,
    modeBtn,
    sizeBtn,
    refMode,
    model,
    ratio:ratioMatch?ratioMatch[1]:null,
    resolution:resMatch?resMatch[1].toUpperCase():null,
    duration,
    removes,
    removeLabels:removes.map(b=>b.getAttribute('aria-label')),
    firstFrameFilled,
    lastFrameFilled,
    slotBusy,
    btnReady
  }
}

function canvasOccupied(){
  const nodes=listCanvasNodes()
  if(nodes.some(n=>n.processing>0)) return true
  const form=getCanvasVideoForm('video')||getCanvasVideoForm('image')
  if(form?.querySelector('[aria-busy="true"][data-slot="generation-submit-button"],[aria-label="取消生成"],[aria-label="取消排队"]')) return true
  return false
}

function dispatchCanvasFileDrop(target,files){
  if(!target) throw Error('未找到画布参考图上传槽位')
  const dt=new DataTransfer()
  for(const f of files) dt.items.add(f)
  if(dt.files.length!==files.length) throw Error('参考图文件构造失败')
  for(const type of ['dragenter','dragover','drop']){
    target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}))
  }
}

function dispatchCanvasFileInput(form,files,preferredRoot=null){
  if((!form&&!preferredRoot)||!files?.length) return false
  const pool=[
    ...(preferredRoot?.querySelectorAll?.('input[type="file"]')||[]),
    ...(form?.querySelectorAll?.('input[type="file"]')||[])
  ]
  const input=pool.find(el=>!el.disabled)||pool[0]||null
  if(!input) return false
  try{
    const dt=new DataTransfer()
    for(const f of files) dt.items.add(f)
    if(dt.files.length!==files.length) return false
    const desc=typeof HTMLInputElement!=='undefined'?Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'files'):null
    if(desc?.set) desc.set.call(input,dt.files)
    else input.files=dt.files
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.dispatchEvent(new Event('change',{bubbles:true}))
    return true
  }catch{
    return false
  }
}

function canvasViewportViaBridge(op,extra={},timeoutMs=2500){
  const docEl=document.documentElement
  if(!docEl?.setAttribute||!document.addEventListener||!document.dispatchEvent){
    return Promise.resolve({ok:false,reason:'bridge-unavailable'})
  }
  const id='vp_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6)
  const resEvent='jingdui:canvas-vp-res-'+id
  const resAttr='data-jingdui-canvas-vp-res-'+id
  const reqAttr='data-jingdui-canvas-vp-req-'+id
  return new Promise(resolve=>{
    let settled=false
    const finish=val=>{
      if(settled) return
      settled=true
      clearTimeout(timer)
      document.removeEventListener(resEvent,onRes)
      try{docEl.removeAttribute(resAttr)}catch{}
      try{docEl.removeAttribute(reqAttr)}catch{}
      resolve(val)
    }
    const onRes=()=>{
      const raw=docEl.getAttribute(resAttr)
      if(!raw) return finish({ok:false,reason:'empty-res'})
      try{finish(JSON.parse(raw))}catch{finish({ok:false,reason:'parse-error'})}
    }
    const timer=setTimeout(()=>finish({ok:false,reason:'timeout'}),timeoutMs)
    document.addEventListener(resEvent,onRes)
    try{
      docEl.setAttribute(reqAttr,JSON.stringify({op,...(extra&&typeof extra==='object'?extra:{})}))
      docEl.setAttribute('data-jingdui-canvas-vp-req-id',id)
      document.dispatchEvent(new Event('jingdui:canvas-vp-req'))
    }catch(e){
      finish({ok:false,error:e?.message||String(e)})
    }
  })
}

function canvasPressEl(el){
  if(!el) return false
  const rect=el.getBoundingClientRect?.()
  const clientX=rect?rect.left+rect.width/2:0
  const clientY=rect?rect.top+rect.height/2:0
  for(const type of ['pointerdown','mousedown','pointerup','mouseup','click']){
    const Ctor=type.startsWith('pointer')&&typeof PointerEvent==='function'
      ?PointerEvent
      :(typeof MouseEvent==='function'?MouseEvent:null)
    if(Ctor){
      try{el.dispatchEvent?.(new Ctor(type,{bubbles:true,cancelable:true,clientX,clientY,button:0}))}catch{}
    }
  }
  return true
}

function normalizeCanvasAssetStem(name){
  return String(name||'')
    .trim()
    .split(/[\\/]/)
    .pop()
    .replace(/\.(png|jpe?g|webp|avif|gif|bmp|mp4|mov|webm|mp3|wav|m4a)$/i,'')
    .replace(/\s+/g,' ')
    .trim()
    .toLowerCase()
}

function findReadyBoardAssetNode(fileName){
  const want=normalizeCanvasAssetStem(fileName)
  if(!want) return null
  const nodes=listCanvasNodes()
  return nodes.find(n=>{
    if(!n?.isImage||!n.hasMedia||n.processing>0||n.isUploadingBlob) return false
    const t=normalizeCanvasAssetStem(n.title||'')
    return !!t&&t===want
  })||null
}

function readCanvasEdgeCount(){
  const canvasEl=document.querySelector?.('[aria-label="Canvas"]')
  const descIds=(canvasEl?.getAttribute?.('aria-describedby')||'').split(/\s+/).filter(Boolean)
  for(const id of descIds){
    const txt=document.getElementById?.(id)?.textContent||''
    const m=/(\d+)\s+edges?/i.exec(txt)
    if(m) return Number(m[1])||0
  }
  return document.querySelectorAll?.('.react-flow__edge,[data-testid*="edge"]').length||0
}

function fireCanvasPointer(el,type,x,y,pressed){
  if(!el) return
  const Ctor=type.startsWith('pointer')&&typeof PointerEvent==='function'
    ?PointerEvent
    :(typeof MouseEvent==='function'?MouseEvent:null)
  if(!Ctor) return
  try{
    el.dispatchEvent?.(new Ctor(type,{
      bubbles:true,
      cancelable:true,
      clientX:x,
      clientY:y,
      button:0,
      buttons:pressed?1:0,
      pointerId:1,
      isPrimary:true
    }))
  }catch{}
}

async function connectCanvasNodes(sourceNodeId,targetNodeId,waitFn){
  const waitStep=waitFn||(ms=>new Promise(r=>setTimeout(r,ms)))
  if(!sourceNodeId||!targetNodeId||sourceNodeId===targetNodeId){
    return {ok:false,reason:'invalid-node-ids',sourceNodeId,targetNodeId}
  }
  const getHandles=()=>({
    src:document.querySelector?.(`[data-nodeid="${sourceNodeId}"][data-testid="flow-node-source-handle"],[data-node-id="${sourceNodeId}"] [data-testid="flow-node-source-handle"]`),
    tgt:document.querySelector?.(`[data-nodeid="${targetNodeId}"][data-testid="flow-node-target-handle"],[data-node-id="${targetNodeId}"] [data-testid="flow-node-target-handle"]`)
  })
  let {src,tgt}=getHandles()
  const rectOk=el=>{
    const r=el?.getBoundingClientRect?.()
    return !!(r&&(r.width>0||r.height>0))
  }
  if(!rectOk(src)||!rectOk(tgt)){
    await canvasFitView({duration:180})
    await waitStep(320)
    ;({src,tgt}=getHandles())
  }
  if(!rectOk(src)||!rectOk(tgt)){
    return {ok:false,reason:'handles-not-found',sourceNodeId,targetNodeId}
  }
  const beforeEdges=readCanvasEdgeCount()
  const r1=src.getBoundingClientRect()
  const r2=tgt.getBoundingClientRect()
  const x1=r1.left+r1.width/2,y1=r1.top+r1.height/2
  const x2=r2.left+r2.width/2,y2=r2.top+r2.height/2
  const xm=(x1+x2)/2,ym=(y1+y2)/2

  fireCanvasPointer(src,'pointerdown',x1,y1,true)
  fireCanvasPointer(src,'mousedown',x1,y1,true)
  await waitStep(70)
  fireCanvasPointer(document,'pointermove',xm,ym,true)
  fireCanvasPointer(document,'mousemove',xm,ym,true)
  await waitStep(70)
  fireCanvasPointer(tgt,'pointermove',x2,y2,true)
  fireCanvasPointer(tgt,'mousemove',x2,y2,true)
  await waitStep(70)
  fireCanvasPointer(tgt,'pointerup',x2,y2,false)
  fireCanvasPointer(tgt,'mouseup',x2,y2,false)
  await waitStep(280)

  const afterEdges=readCanvasEdgeCount()
  return {
    ok:afterEdges>beforeEdges,
    via:'handle-drag',
    sourceNodeId,
    targetNodeId,
    beforeEdges,
    afterEdges,
    edgeAdded:afterEdges>beforeEdges
  }
}

async function attachBoardAssetToCanvasNode(activeForm,boardNode,expectedCount,targetNodeId,mediaType,waitFn){
  if(!boardNode?.nodeId) return false
  let form=activeForm()
  if(!form) return false

  // 1. Primary path: drag-connect visual edge (连线) from board asset source handle -> target node target handle!
  if(targetNodeId&&document.querySelector?.(`[data-nodeid="${targetNodeId}"][data-testid="flow-node-target-handle"]`)){
    const conn=await connectCanvasNodes(boardNode.nodeId,targetNodeId,waitFn)
    if(conn.ok||conn.via==='handle-drag'){
      for(let i=0;i<14;i++){
        form=activeForm()
        if(!form&&targetNodeId&&i===2){
          selectCanvasNodeById(targetNodeId,mediaType)
        }
        const snap=canvasFormSnapshot(form)
        if(snap&&!snap.slotBusy&&snap.removes.length>=expectedCount){
          return {attached:true,wired:!!conn.edgeAdded,via:'wire'}
        }
        await waitFn(200)
      }
    }
    if(targetNodeId&&!activeForm()){
      selectCanvasNodeById(targetNodeId,mediaType)
      await waitFn(220)
    }
  }

  // 2. Fallback path: 添加参考 -> 从画布选择 -> 左侧资产管理面板
  form=activeForm()
  if(!form) return false
  const addBtn=form.querySelector('button[aria-label="添加参考"]')||
    form.querySelector('button[aria-label="添加参考图"]')||
    form.querySelector('button[aria-label="添加图片"]')
  if(!addBtn) return false

  canvasPressEl(addBtn)
  let pickItem=null
  const maxMenuTicks=addBtn.getAttribute?.('aria-haspopup')?6:1
  for(let i=0;i<maxMenuTicks;i++){
    await waitFn(120)
    pickItem=[...(document.querySelectorAll?.('[role="menuitem"],[role="menu"] button')||[])]
      .find(el=>canvasVisible(el)&&/从画布选择/.test((el.getAttribute?.('aria-label')||'')+' '+(el.innerText||'')))
    if(pickItem) break
  }
  if(!pickItem){
    if(addBtn.getAttribute?.('aria-expanded')==='true') canvasPressEl(addBtn)
    return false
  }

  canvasPressEl(pickItem)
  await waitFn(220)

  // Prefer clicking the asset in the left 资产管理 sidebar (works even if the node is off-screen/zoomed out!)
  let clickedTarget=false
  const sideBtns=[...(document.querySelectorAll?.('aside[aria-label="资产管理"] button,[aria-label="资产管理"] button')||[])]
  const wantStem=normalizeCanvasAssetStem(boardNode.title||'')
  const sideBtn=sideBtns.find(b=>{
    const aria=b.getAttribute?.('aria-label')||''
    if(!aria||/的操作$/.test(aria)) return false
    return aria===boardNode.title||normalizeCanvasAssetStem(aria)===wantStem
  })
  if(sideBtn&&canvasVisible(sideBtn)){
    canvasPressEl(sideBtn)
    clickedTarget=true
  }else{
    const nodeEl=document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${boardNode.nodeId}"],.react-flow__node[data-node-id="${boardNode.nodeId}"]`)
    if(nodeEl){
      canvasPressEl(nodeEl)
      clickedTarget=true
    }
  }
  if(!clickedTarget){
    try{document.dispatchEvent?.(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))}catch{}
    await waitFn(180)
    if(targetNodeId) selectCanvasNodeById(targetNodeId,mediaType)
    return false
  }

  for(let i=0;i<16;i++){
    await waitFn(220)
    form=activeForm()
    const snap=canvasFormSnapshot(form)
    if(snap&&!snap.slotBusy&&snap.removes.length>=expectedCount) return {attached:true,wired:false,via:'pick'}
  }
  try{document.dispatchEvent?.(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))}catch{}
  await waitFn(180)
  if(targetNodeId&&!activeForm()) selectCanvasNodeById(targetNodeId,mediaType)
  return false
}

async function canvasRenameNode(nodeId,newTitle,waitFn){
  const clean=String(newTitle||'').trim()
  if(!nodeId||!clean) return false
  const waitStep=waitFn||(ms=>new Promise(r=>setTimeout(r,ms)))
  const nodeEl=document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${nodeId}"],.react-flow__node[data-node-id="${nodeId}"]`)
  if(!nodeEl) return false
  const curTitle=readCanvasNodeStatus(nodeEl)?.title||''
  if(curTitle===clean) return true
  const renameBtn=nodeEl.querySelector?.('button[aria-label^="Rename "]')
  if(!renameBtn||typeof renameBtn.click!=='function') return false
  try{
    renameBtn.click()
    await waitStep(180)
    const inp=nodeEl.querySelector?.('input')||(document.activeElement?.tagName==='INPUT'?document.activeElement:null)
    if(!inp) return false
    const desc=typeof HTMLInputElement!=='undefined'?Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'):null
    if(desc?.set) desc.set.call(inp,clean)
    else inp.value=clean
    inp.dispatchEvent?.(new Event('input',{bubbles:true}))
    inp.dispatchEvent?.(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true}))
    inp.blur?.()
    await waitStep(200)
    return true
  }catch{
    return false
  }
}

async function canvasFitView(opts={}){
  const br=await canvasViewportViaBridge('fitView',{padding:opts.padding??0.18,duration:opts.duration??260},2000)
  if(br?.ok) return {ok:true,via:'react-flow',viewport:br.viewport||null}
  const selectors=[
    'button[aria-label*="适应画布"]',
    'button[aria-label*="适应视图"]',
    'button[aria-label*="自适应"]',
    'button[aria-label*="Fit view" i]',
    'button[aria-label*="Fit canvas" i]',
    '.react-flow__controls-fitview'
  ]
  for(const sel of selectors){
    const btn=document.querySelector?.(sel)
    if(btn&&typeof btn.click==='function'){
      btn.click()
      return {ok:true,via:'dom-button'}
    }
  }
  const zoomBtn=document.querySelector?.('button[aria-label^="Zoom options"]')
  if(zoomBtn){
    canvasPressEl(zoomBtn)
    await new Promise(r=>setTimeout(r,260))
    const fitOpt=[...(document.querySelectorAll?.('[role="menuitem"],[role="menu"] button')||[])]
      .find(el=>canvasVisible(el)&&/适配画布|适应画布|Fit\s*to\s*screen|Fit\s*view/i.test((el.getAttribute?.('aria-label')||'')+' '+(el.innerText||'')))
    if(fitOpt){
      canvasPressEl(fitOpt)
      return {ok:true,via:'zoom-menu'}
    }
    try{document.dispatchEvent?.(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))}catch{}
  }
  return {ok:false,reason:br?.reason||'fit-control-not-found'}
}

async function canvasFocusNodeViewport(nodeId,opts={}){
  if(!nodeId) return {ok:false,reason:'missing-node-id'}
  const br=await canvasViewportViaBridge('focusNode',{nodeId,zoom:opts.zoom,duration:opts.duration??260},2000)
  if(br?.ok) return {ok:true,via:'react-flow',nodeId}
  return {ok:false,reason:br?.reason||'viewport-bridge-unavailable'}
}

function resolveCanvasNodeTarget(target,mediaType=null){
  const nodes=listCanvasNodes().filter(n=>n.isVideo||n.isImage)
  const filtered=mediaType?nodes.filter(n=>mediaType==='image'?n.isImage:n.isVideo):nodes
  const pool=filtered.length?filtered:nodes
  if(!pool.length) return null
  if(target==null||target===''||target==='selected') return pool.find(n=>n.selected)||pool[pool.length-1]
  if(typeof target==='number'&&Number.isFinite(target)){
    const idx=target<0?pool.length+target:target
    return pool[idx]||null
  }
  const key=String(target).trim()
  if(key==='latest'||key==='last') return pool[pool.length-1]
  if(key==='first') return pool[0]
  if(key==='blank') return pool.find(n=>n.state==='blank')||null
  if(key==='ready') return [...pool].reverse().find(n=>n.ready>0)||null
  if(key==='processing') return pool.find(n=>n.processing>0)||null
  const exact=nodes.find(n=>n.nodeId===key)
  if(exact) return exact
  if(/^\d+$/.test(key)){
    const idx=Number(key)
    return pool[idx]||null
  }
  const lower=key.toLowerCase()
  return pool.find(n=>(n.title||'').toLowerCase().includes(lower)||(n.ariaLabel||'').toLowerCase().includes(lower))||null
}

function clickCanvasSidebarNodeByTitle(title){
  const want=String(title||'').trim()
  if(!want) return false
  const low=want.toLowerCase()
  const btns=[...(document.querySelectorAll?.('aside[aria-label="资产管理"] button,[aria-label="资产管理"] button')||[])]
  const hit=btns.find(b=>{
    const aria=(b.getAttribute?.('aria-label')||'').trim()
    if(!aria||/的操作$/.test(aria)) return false
    return aria===want||aria.toLowerCase()===low
  })
  if(!hit) return false
  canvasPressEl(hit)
  return true
}

function selectCanvasNodeById(nodeId,mediaType='video',titleHint=''){
  if(!nodeId) return false
  const node=document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${nodeId}"],.react-flow__node[data-node-id="${nodeId}"]`)
  if(!node){
    if(titleHint) return clickCanvasSidebarNodeByTitle(titleHint)
    return false
  }
  const st=readCanvasNodeStatus(node)
  const wantedKind=st?.isImage&&!st?.isVideo?'image':(st?.isVideo?'video':mediaType)
  if(st?.selected&&getCanvasVideoForm(wantedKind)) return true
  const rect=node.getBoundingClientRect?.()
  const clientX=rect?rect.left+Math.min(40,rect.width/2):0
  const clientY=rect?rect.top+Math.min(40,rect.height/2):0
  for(const type of ['pointerdown','mousedown','pointerup','mouseup','click']){
    const Ctor=type.startsWith('pointer')&&typeof PointerEvent==='function'?PointerEvent:MouseEvent
    node.dispatchEvent(new Ctor(type,{bubbles:true,cancelable:true,clientX,clientY,button:0}))
  }
  if(typeof node.click==='function') node.click()
  return true
}

async function canvasSelectNode(cfg,target,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const mediaType=opts.mediaType||null
  let found=resolveCanvasNodeTarget(target,mediaType)
  if(!found||!found.nodeId){
    // Handle virtualized off-screen Canvas nodes: click sidebar item or fitView to mount them!
    const titleTry=opts.titleHint||(typeof target==='string'&&!/^node_/.test(target)?target:'')
    if(titleTry&&clickCanvasSidebarNodeByTitle(titleTry)){
      await waitFn(350)
      found=resolveCanvasNodeTarget(target,mediaType)||resolveCanvasNodeTarget(titleTry,mediaType)
    }
    if(!found||!found.nodeId){
      await canvasFitView({duration:180})
      await waitFn(380)
      found=resolveCanvasNodeTarget(target,mediaType)
    }
  }
  if(!found||!found.nodeId) throw Error('未找到匹配的画布节点：'+String(target??''))
  const kind=found.isImage&&!found.isVideo?'image':'video'
  if(opts.focus!==false) void canvasFocusNodeViewport(found.nodeId,{duration:220})
  selectCanvasNodeById(found.nodeId,kind,opts.titleHint||found.title||'')
  let openForm=null,liveNode=found
  for(let i=0;i<10;i++){
    await waitFn(120)
    openForm=getCanvasVideoForm(kind)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
    const cur=listCanvasNodes().find(n=>n.nodeId===found.nodeId)
    if(cur) liveNode=cur
    if(liveNode.selected&&openForm) break
    if(i===4) selectCanvasNodeById(found.nodeId,kind,opts.titleHint||found.title||'')
  }
  if(cfg) cfg.targetNodeId=found.nodeId
  const snap=canvasFormSnapshot(openForm)
  const editorTxt=snap?.editor?readCanvasEditorText(snap.editor):''
  return {
    ok:true,
    nodeId:liveNode.nodeId,
    kind:liveNode.kind,
    state:liveNode.state,
    title:liveNode.title||'',
    ready:liveNode.ready,
    processing:liveNode.processing,
    failed:liveNode.failed,
    selected:liveNode.selected,
    formOpen:!!openForm,
    refMode:snap?.refMode||null,
    model:snap?.model||null,
    ratio:snap?.ratio||null,
    resolution:snap?.resolution||null,
    duration:snap?.duration||null,
    prompt:editorTxt
  }
}

async function canvasExtractNodeFrameFile(target,opts={}){
  const node=typeof target==='object'&&target?.nodeId?target:resolveCanvasNodeTarget(target,opts.mediaType||null)
  if(!node||!node.nodeId) throw Error('未找到目标画布节点')
  if(!(node.ready>0||node.hasMedia)) throw Error('画布节点尚未出片，无法提取画面')
  const baseName=(opts.filename||node.title||node.nodeId).replace(/[<>:"/\\|?*\s]+/g,'_').replace(/^_+|_+$/g,'').slice(0,36)||'canvas_frame'
  const position=opts.position==='head'?'head':'tail'
  const fileName=baseName+(node.isImage&&!node.isVideo?'_图生视频.png':(position==='head'?'_首帧.png':'_尾帧.png'))

  // Helper: draw HTMLVideoElement or HTMLImageElement onto offscreen canvas -> PNG File
  const elementToPngFile=async(el,w,h)=>{
    if(!el||!w||!h||typeof document.createElement!=='function') return null
    const cvs=document.createElement('canvas')
    cvs.width=w
    cvs.height=h
    const ctx2d=cvs.getContext?.('2d')
    if(!ctx2d) return null
    ctx2d.drawImage(el,0,0,w,h)
    const blob=await new Promise(res=>{
      if(typeof cvs.toBlob==='function') cvs.toBlob(b=>res(b),'image/png')
      else res(null)
    })
    if(!blob||!blob.size) return null
    return new File([blob],fileName,{type:'image/png',lastModified:Date.now()})
  }

  // Helper: fetch image URL directly as File (works when CORS allows)
  const fetchImageUrlAsFile=async(url)=>{
    if(!url||!/^https?:\/\//i.test(url)||typeof fetch!=='function') return null
    try{
      const res=await fetch(url,{mode:'cors'})
      if(!res.ok) return null
      const blob=await res.blob()
      if(!blob||!blob.size) return null
      const mime=/^image\//i.test(blob.type)?blob.type:'image/png'
      return new File([blob],fileName,{type:mime,lastModified:Date.now()})
    }catch{
      return null
    }
  }

  const nodeEl=node.el||document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${node.nodeId}"],.react-flow__node[data-node-id="${node.nodeId}"]`)
  const isImgNode=node.isImage&&!node.isVideo

  // 1. Video Node: seek live <video> (or CORS video clone) to tail/head frame and snapshot
  if(!isImgNode&&nodeEl){
    const vid=nodeEl.querySelector?.('video')
    if(vid&&(vid.videoWidth>0&&vid.videoHeight>0)){
      const prevTime=vid.currentTime
      const targetTime=position==='head'?0.05:(Number.isFinite(vid.duration)&&vid.duration>0.2?Math.max(0,vid.duration-0.08):prevTime)
      try{
        if(Number.isFinite(targetTime)&&Math.abs(targetTime-prevTime)>0.06){
          await new Promise(resolve=>{
            const done=()=>{vid.removeEventListener?.('seeked',done);clearTimeout(t);resolve()}
            const t=setTimeout(done,1200)
            vid.addEventListener?.('seeked',done,{once:true})
            try{vid.currentTime=targetTime}catch{done()}
          })
        }
        const file=await elementToPngFile(vid,vid.videoWidth,vid.videoHeight)
        if(file) return {file,source:'video-canvas',position,nodeId:node.nodeId,kind:'video'}
      }catch{}
    }
  }

  // 2. Image Node (or Video poster fallback): draw <img> or fetch media/poster URL
  if(nodeEl){
    const imgEl=[...(nodeEl.querySelectorAll?.('img')||[])].find(im=>{
      const alt=im.getAttribute?.('alt')||''
      const src=im.currentSrc||im.src||''
      return src&&!/暂无视频/.test(alt)&&!src.startsWith('data:')
    })
    if(imgEl&&(imgEl.naturalWidth>0&&imgEl.naturalHeight>0)){
      try{
        const file=await elementToPngFile(imgEl,imgEl.naturalWidth,imgEl.naturalHeight)
        if(file) return {file,source:isImgNode?'image-canvas':'poster-canvas',position,nodeId:node.nodeId,kind:node.kind}
      }catch{}
    }
  }

  const candidateUrl=isImgNode?(node.mediaUrl||node.posterUrl):(node.posterUrl||'')
  const fetched=await fetchImageUrlAsFile(candidateUrl)
  if(fetched){
    return {file:fetched,source:isImgNode?'image-fetch':'poster-fetch',position,nodeId:node.nodeId,kind:node.kind}
  }

  if(opts.fallbackFile instanceof File){
    return {file:opts.fallbackFile,source:'fallback',position,nodeId:node.nodeId,kind:node.kind}
  }
  throw Error('无法从画布节点提取参考帧（跨域或媒体尚未加载完成，请先播放加载画面或下载后上传）')
}

async function canvasUpdateNode(cfg,target,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const sel=await canvasSelectNode(cfg,target,{mediaType:opts.mediaType||null},waitFn)
  const mediaType=sel.kind==='image'?'image':'video'
  const isImage=mediaType==='image'
  let form=getCanvasVideoForm(mediaType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
  let snap=canvasFormSnapshot(form)
  if(!form||!snap) throw Error('未能打开画布节点编辑面板')
  const changes=[]

  if(!isImage&&opts.refMode&&opts.refMode!=='keep'&&opts.refMode!=='auto'&&snap.modeBtn){
    const desiredMode=resolveDesiredCanvasRefMode(opts.refMode,Number(opts.filesCount)||0,snap.refMode)
    if(snap.refMode!==desiredMode){
      snap.modeBtn.click()
      await waitFn(240)
      const option=[...document.querySelectorAll('[role="listbox"] [role="option"],[role="menu"] [role="menuitem"],[role="option"]')]
        .find(el=>canvasVisible(el)&&((el.getAttribute('aria-label')||'')+(el.innerText||'')).includes(desiredMode))
      if(option){
        option.click()
        await waitFn(300)
        changes.push('参考模式→'+desiredMode)
        form=getCanvasVideoForm(mediaType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
        snap=canvasFormSnapshot(form)
      }
    }
  }

  if(typeof ensureCanvasFormPreset==='function'&&(opts.ratio||opts.duration||opts.ensureZero===true||opts.applyPreset===true)){
    const basePreset={...(cfg?.preset||{}),mediaType}
    if(opts.ensureZero===true) basePreset.autoZeroFix=true
    const res=await ensureCanvasFormPreset(cfg,form,basePreset,{
      inheritedRatio:opts.ratio||null,
      paidFillOnly:opts.paidFillOnly===true,
      duration:opts.duration||null,
      ratio:opts.ratio||null,
      mediaType
    },waitFn)
    if(res?.changes?.length) changes.push(...res.changes)
    form=getCanvasVideoForm(mediaType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
    snap=canvasFormSnapshot(form)
  }

  if(typeof opts.prompt==='string'&&snap?.editor){
    writeCanvasEditorText(snap.editor,opts.prompt)
    changes.push('更新提示词')
  }

  let zeroCostOk=false
  if(snap?.genBtn&&typeof verifyZeroCost==='function'){
    try{verifyZeroCost(snap.genBtn);zeroCostOk=true}catch{}
  }
  return {
    ok:true,
    nodeId:sel.nodeId,
    mediaType,
    refMode:isImage?'图片参考':(snap?.refMode||null),
    model:snap?.model||null,
    ratio:snap?.ratio||null,
    resolution:snap?.resolution||null,
    duration:snap?.duration||null,
    zeroCostOk,
    changes
  }
}

async function canvasCloneNode(cfg,sourceTarget,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const src=await canvasSelectNode(cfg,sourceTarget,{mediaType:opts.mediaType||null},waitFn)
  const mediaType=opts.mediaType||(src.kind==='image'?'image':'video')
  const refModePref=opts.refMode||(src.refMode==='首尾帧'?'first_last':src.refMode==='全能参考'?'omni':'keep')
  const created=await canvasCreateNode(cfg,{
    mediaType,
    refMode:refModePref,
    ratio:opts.ratio||src.ratio||null,
    duration:opts.duration||src.duration||null,
    preset:opts.preset||cfg?.preset,
    ensureZero:opts.ensureZero!==false&&!opts.paidFillOnly,
    paidFillOnly:!!opts.paidFillOnly,
    applyPreset:true
  },waitFn)
  const promptToCopy=opts.prompt!==undefined?opts.prompt:(src.prompt||src.title||'')
  if(promptToCopy){
    const form=getCanvasVideoForm(mediaType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
    const snap=canvasFormSnapshot(form)
    if(snap?.editor) writeCanvasEditorText(snap.editor,promptToCopy)
  }
  return {
    ...created,
    clonedFrom:src.nodeId,
    promptCopied:!!promptToCopy,
    promptLength:(promptToCopy||'').length
  }
}

async function canvasChainFromNode(cfg,sourceTarget,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const srcNode=resolveCanvasNodeTarget(sourceTarget,opts.sourceMediaType||null)
  if(!srcNode||!srcNode.nodeId) throw Error('未找到可续接的画布节点：'+String(sourceTarget??''))
  const extracted=await canvasExtractNodeFrameFile(srcNode,{
    position:opts.position||'tail',
    filename:opts.filename||srcNode.title||srcNode.nodeId,
    fallbackFile:opts.fallbackFile
  })
  const prevSkip=cfg?.skipZeroCost
  if(cfg) cfg.skipZeroCost=!!opts.paidFillOnly
  try{
    const created=await canvasCreateNode(cfg,{
      mediaType:'video',
      refMode:'first_last',
      ratio:opts.ratio||cfg?.canvasTemplate?.ratio||null,
      duration:opts.duration||null,
      preset:opts.preset||cfg?.preset,
      ensureZero:opts.ensureZero!==false&&!opts.paidFillOnly,
      paidFillOnly:!!opts.paidFillOnly,
      applyPreset:true
    },waitFn)
    await canvasUploadToNode(cfg,[extracted.file],'首尾帧',waitFn)
    const nextPrompt=String(opts.prompt||'').trim()
    if(nextPrompt){
      const form=getCanvasVideoForm('video')
      const snap=canvasFormSnapshot(form)
      if(snap?.editor) writeCanvasEditorText(snap.editor,nextPrompt)
    }
    return {
      ...created,
      chainedFrom:srcNode.nodeId,
      sourceKind:srcNode.kind,
      frameSource:extracted.source,
      frameFileName:extracted.file.name,
      promptWritten:!!nextPrompt
    }
  }finally{
    if(cfg) cfg.skipZeroCost=prevSkip
  }
}

function findCanvasBoardFileInput(){
  const inputs=[...(document.querySelectorAll?.('input[type="file"]')||[])]
  return inputs.find(el=>{
    if(!el||el.disabled) return false
    if(el.closest?.('#jingdui-video-panel')) return false
    if(el.closest?.('form[aria-label="视频"],form[aria-label="图片"]')) return false
    const accept=String(el.getAttribute?.('accept')||'')
    return !accept||/image|png|jpe?g|webp|\*/i.test(accept)
  })||null
}

function findCanvasBoardDropTarget(){
  const selectors=[
    '.react-flow__pane',
    '.react-flow__renderer',
    '.react-flow',
    '[data-canvas-dropzone]',
    '[aria-label="Canvas"]',
    'main'
  ]
  for(const sel of selectors){
    const el=document.querySelector?.(sel)
    if(el&&!el.closest?.('#jingdui-video-panel')) return el
  }
  return document.body||null
}

async function canvasUploadMaterialsToBoard(cfg,files,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const rawList=Array.isArray(files)?files.filter(Boolean):[]
  if(!rawList.length) throw Error('没有可上传的素材图')
  const allowDup=opts.allowDuplicates===true
  const existingStems=allowDup?new Set():new Set(
    listCanvasNodes()
      .filter(n=>n.isImage&&n.hasMedia)
      .map(n=>normalizeCanvasAssetStem(n.title||''))
      .filter(Boolean)
  )
  const skippedExisting=[]
  const list=[]
  for(const f of rawList){
    const stem=normalizeCanvasAssetStem(f.name)
    if(!allowDup&&stem&&existingStems.has(stem)){
      skippedExisting.push(f.name)
      continue
    }
    if(stem) existingStems.add(stem)
    list.push(f)
  }
  if(!list.length){
    return {
      ok:true,
      target:'board',
      method:'dedup-skip',
      totalRequested:rawList.length,
      uploadedCount:0,
      skippedExistingCount:skippedExisting.length,
      skippedExisting,
      failedCount:0,
      newNodeIds:[],
      uploadedNames:[],
      failed:[]
    }
  }
  const batchSize=Math.max(1,Math.min(12,Number(opts.batchSize)||4))
  const settleMs=Math.max(1500,Math.min(25000,Number(opts.settleMs)||9000))
  const preferInput=opts.preferInput!==false
  const newNodeIds=[]
  const uploadedNames=[]
  const failed=[]
  let usedMethod='board-drop'

  const triggerInput=(inputEl,chunk)=>{
    try{
      const dt=new DataTransfer()
      for(const f of chunk) dt.items.add(f)
      if(dt.files.length!==chunk.length) return false
      const desc=typeof HTMLInputElement!=='undefined'?Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'files'):null
      if(desc?.set) desc.set.call(inputEl,dt.files)
      else inputEl.files=dt.files
      inputEl.dispatchEvent(new Event('input',{bubbles:true}))
      inputEl.dispatchEvent(new Event('change',{bubbles:true}))
      return true
    }catch{
      return false
    }
  }

  for(let offset=0;offset<list.length;offset+=batchSize){
    const chunk=list.slice(offset,offset+batchSize)
    if(typeof opts.onProgress==='function'){
      opts.onProgress({done:offset,total:list.length,chunkSize:chunk.length,names:chunk.map(f=>f.name)})
    }
    const beforeIds=new Set(listCanvasNodes().map(n=>n.nodeId).filter(Boolean))
    const boardInput=preferInput?findCanvasBoardFileInput():null
    const dropTarget=findCanvasBoardDropTarget()
    if(!boardInput&&!dropTarget){
      throw Error('未找到画布投放区域或上传入口，请确认当前在即梦画布页面')
    }

    let dispatched=false
    let triedInput=false,triedDrop=false
    if(boardInput&&triggerInput(boardInput,chunk)){
      dispatched=true;triedInput=true;usedMethod='board-input'
    }else if(dropTarget){
      dispatchCanvasFileDrop(dropTarget,chunk)
      dispatched=true;triedDrop=true;usedMethod='board-drop'
    }
    if(!dispatched){
      failed.push(...chunk.map(f=>({name:f.name,error:'无法触发画布上传事件'})))
      continue
    }

    const startedAt=Date.now()
    let addedNodes=[]
    const maxTicks=Math.max(10,Math.ceil(settleMs/250))
    for(let tick=0;tick<maxTicks;tick++){
      await waitFn(250)
      const nowNodes=listCanvasNodes()
      addedNodes=nowNodes.filter(n=>n.nodeId&&!beforeIds.has(n.nodeId))
      const anyUploading=addedNodes.some(n=>n.processing>0||n.isUploadingBlob)
      if(addedNodes.length>=chunk.length&&!anyUploading) break
      if(tick===5&&addedNodes.length===0){
        if(!triedDrop&&dropTarget){
          triedDrop=true
          usedMethod='board-drop'
          dispatchCanvasFileDrop(dropTarget,chunk)
        }else if(!triedInput){
          const inp=findCanvasBoardFileInput()
          if(inp&&triggerInput(inp,chunk)){triedInput=true;usedMethod='board-input'}
        }
      }
      if(Date.now()-startedAt>=settleMs&&addedNodes.length>0&&!anyUploading) break
    }

    for(const n of addedNodes){
      if(n.nodeId&&!newNodeIds.includes(n.nodeId)) newNodeIds.push(n.nodeId)
    }
    if(addedNodes.length>0){
      uploadedNames.push(...chunk.map(f=>f.name))
    }else{
      failed.push(...chunk.map(f=>({name:f.name,error:'画布未检测到新增素材节点（请确认画布可编辑）'})))
    }
  }

  return {
    ok:failed.length===0&&(uploadedNames.length>0||skippedExisting.length>0),
    target:'board',
    method:usedMethod,
    totalRequested:rawList.length,
    uploadedCount:uploadedNames.length,
    skippedExistingCount:skippedExisting.length,
    skippedExisting,
    failedCount:failed.length,
    newNodeIds,
    uploadedNames,
    failed
  }
}

async function canvasUploadMaterialsToNodes(cfg,files,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const list=Array.isArray(files)?files.filter(Boolean):[]
  if(!list.length) throw Error('没有可上传的素材图')
  const splitNodes=opts.splitNodes===true
  if(list.length>12&&!splitNodes){
    throw Error('单画布节点最多支持 12 张参考图（当前 '+list.length+' 张），请改用 target:"board" 上传至画布面板，或传 splitNodes:true 自动拆分多节点')
  }
  const chunks=[]
  for(let i=0;i<list.length;i+=12) chunks.push(list.slice(i,i+12))

  const prevSkip=cfg?.skipZeroCost
  const skipZero=opts.allowPaidFill===true||opts.skipZeroCost===true||!!cfg?.skipZeroCost
  if(cfg) cfg.skipZeroCost=skipZero
  const nodeIds=[]
  const uploadedNames=[]
  const usedNodeIds=new Set()
  try{
    for(let ci=0;ci<chunks.length;ci++){
      const chunk=chunks[ci]
      const mediaType=['video','image'].includes(opts.mediaType)?opts.mediaType:(cfg?.mediaType||cfg?.preset?.mediaType||'video')
      const desiredPref=mediaType==='image'
        ?'keep'
        :(opts.refMode||((chunk.length>2||chunks.length>1)?'omni':(cfg?.preset?.refMode||'auto')))
      const prep=await canvasPrepareNode(cfg,{
        filesCount:chunk.length,
        mediaType,
        canvasRefMode:desiredPref,
        preset:opts.preset||cfg?.preset,
        targetNodeId:ci===0?(opts.nodeId||null):null,
        forceNew:ci>0||opts.forceNew===true,
        usedNodeIds,
        paidFillOnly:skipZero,
        ratio:opts.ratio||null,
        duration:opts.duration||null
      },waitFn)
      usedNodeIds.add(prep.nodeId)
      nodeIds.push(prep.nodeId)
      if(cfg) cfg.targetNodeId=prep.nodeId
      if(opts.clearFirst===true){
        await canvasClearNodeMaterials(cfg,{clearText:false,allowGenerated:false,checkZeroCost:!skipZero},waitFn)
      }
      if(typeof opts.onProgress==='function'){
        opts.onProgress({done:ci*12,total:list.length,chunkSize:chunk.length,nodeId:prep.nodeId})
      }
      await canvasUploadToNode(cfg,chunk,prep.refMode,waitFn)
      uploadedNames.push(...chunk.map(f=>f.name))
    }
    return {
      ok:true,
      target:'node',
      totalRequested:list.length,
      uploadedCount:uploadedNames.length,
      failedCount:0,
      nodeId:nodeIds[0]||null,
      nodeIds,
      uploadedNames,
      failed:[]
    }
  }finally{
    if(cfg) cfg.skipZeroCost=prevSkip
  }
}

async function canvasCreateNode(cfg,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const mediaType=opts.mediaType==='image'?'image':'video'
  const isImage=mediaType==='image'
  const mediaLabel=isImage?'图片':'视频'
  const beforeIds=new Set(listCanvasNodes().map(n=>n.nodeId).filter(Boolean))
  const toolbarBtn=findCanvasToolbarButton(mediaType)
  if(!toolbarBtn) throw Error(`未找到画布左侧工具栏「${mediaLabel}」创建按钮，请确认画布可编辑`)
  const matchesKind=n=>isImage?n?.isImage:n?.isVideo
  toolbarBtn.click()
  let created=null
  for(let i=0;i<30;i++){
    await waitFn(150)
    const nodes=listCanvasNodes()
    created=nodes.find(n=>matchesKind(n)&&n.nodeId&&!beforeIds.has(n.nodeId))||selectedCanvasVideoNode(mediaType)
    if(created&&!getCanvasVideoForm(mediaType)&&i>=5&&i%5===0){
      selectCanvasNodeById(created.nodeId,mediaType)
    }
    if(created&&getCanvasVideoForm(mediaType)) break
  }
  if(!created||!getCanvasVideoForm(mediaType)) throw Error(`新建画布${mediaLabel}节点超时，请在画布重试`)
  if(cfg) cfg.targetNodeId=created.nodeId
  await waitFn(260)

  const presetChanges=[]
  let form=getCanvasVideoForm(mediaType)
  let snap=canvasFormSnapshot(form)
  const wantedRefMode=!isImage&&opts.refMode&&opts.refMode!=='keep'&&opts.refMode!=='auto'
    ?resolveDesiredCanvasRefMode(opts.refMode,Number(opts.filesCount)||0,snap?.refMode)
    :null
  if(wantedRefMode&&snap?.refMode!==wantedRefMode&&snap?.modeBtn){
    snap.modeBtn.click()
    await waitFn(240)
    const option=[...document.querySelectorAll('[role="listbox"] [role="option"],[role="menu"] [role="menuitem"],[role="option"]')]
      .find(el=>canvasVisible(el)&&((el.getAttribute('aria-label')||'')+(el.innerText||'')).includes(wantedRefMode))
    if(option){
      option.click()
      await waitFn(300)
      presetChanges.push('参考模式→'+wantedRefMode)
      form=getCanvasVideoForm(mediaType)
      snap=canvasFormSnapshot(form)
    }
  }
  if(opts.applyPreset!==false&&typeof ensureCanvasFormPreset==='function'&&form){
    const basePreset=opts.preset?{...opts.preset,mediaType}:{...(cfg?.preset||{}),mediaType}
    if(opts.ensureZero===true) basePreset.autoZeroFix=true
    const res=await ensureCanvasFormPreset(cfg,form,basePreset,{
      inheritedRatio:opts.ratio||cfg?.canvasTemplate?.ratio||null,
      paidFillOnly:!!opts.paidFillOnly,
      duration:opts.duration||null,
      ratio:opts.ratio||null,
      mediaType
    },waitFn)
    if(res?.changes?.length) presetChanges.push(...res.changes)
    form=getCanvasVideoForm(mediaType)
    snap=canvasFormSnapshot(form)
  }
  let zeroCostOk=false
  if(snap?.genBtn&&typeof verifyZeroCost==='function'){
    try{verifyZeroCost(snap.genBtn);zeroCostOk=true}catch{}
  }
  return {
    ok:true,
    nodeId:created.nodeId,
    mediaType,
    refMode:isImage?'图片参考':(snap?.refMode||null),
    model:snap?.model||null,
    ratio:snap?.ratio||null,
    resolution:snap?.resolution||null,
    duration:snap?.duration||null,
    zeroCostOk,
    presetChanges
  }
}

function resolveDesiredCanvasRefMode(pref,filesCount,currentRefMode){
  if(pref==='first_last') return '首尾帧'
  if(pref==='omni') return '全能参考'
  if(pref==='auto') return (filesCount>=1&&filesCount<=2)?'首尾帧':'全能参考'
  return currentRefMode==='首尾帧'?'首尾帧':'全能参考'
}

// Async multi-step Canvas preparation: ensures an appropriate Video/Image Node is selected (or creates
// a new one from the left toolbar), switches 首尾帧 / 全能参考 mode, applies preset & 0-credit combo.
async function canvasPrepareNode(cfg,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const filesCount=Number(opts.filesCount)||0
  const presetObj=typeof normalizePreset==='function'?normalizePreset(opts.preset||{refMode:opts.canvasRefMode}):{
    autoZeroFix:true,mediaType:cfg?.mediaType||'video',freeModel:'auto_free',
    refMode:opts.canvasRefMode||'auto',ratio:'keep',resolution:'auto_free',duration:'keep'
  }
  const mediaType=['video','image'].includes(opts.mediaType)?opts.mediaType:(presetObj.mediaType||'video')
  const isImageMode=mediaType==='image'
  const mediaLabel=isImageMode?'图片':'视频'
  const prefMode=opts.canvasRefMode||presetObj.refMode||'auto'
  const nodeStrategy=opts.nodeStrategy||presetObj.canvasNodeStrategy||'auto'
  const forceNew=opts.forceNew===true||(!opts.targetNodeId&&nodeStrategy==='always_new')
  const reuseAnyBlank=opts.reuseAnyBlank===true||(!opts.targetNodeId&&nodeStrategy==='reuse_blank')
  const usedNodeIds=opts.usedNodeIds instanceof Set?opts.usedNodeIds:new Set()
  const presetChanges=[]

  let curForm=getCanvasVideoForm(mediaType)
  let curSnap=canvasFormSnapshot(curForm)
  if(curSnap){
    cfg.canvasTemplate={
      ratio:curSnap.ratio||cfg.canvasTemplate?.ratio||null,
      refMode:curSnap.refMode||cfg.canvasTemplate?.refMode||null
    }
  }

  let targetNode=selectedCanvasVideoNode(mediaType)
  if(opts.targetNodeId){
    selectCanvasNodeById(opts.targetNodeId,mediaType)
    await waitFn(220)
    targetNode=selectedCanvasVideoNode(mediaType)
  }

  const matchesKind=n=>isImageMode?n?.isImage:n?.isVideo
  const canReuseSelected=!forceNew&&targetNode&&matchesKind(targetNode)&&
    targetNode.ready===0&&targetNode.processing===0&&targetNode.failed===0&&
    !targetNode.hasMedia&&(!usedNodeIds.has(targetNode.nodeId)||opts.targetNodeId===targetNode.nodeId)

  if(!canReuseSelected&&!forceNew&&reuseAnyBlank&&!opts.mustUseSelected){
    const spareBlank=listCanvasNodes().find(n=>
      matchesKind(n)&&n.nodeId&&n.state==='blank'&&!usedNodeIds.has(n.nodeId)
    )
    if(spareBlank){
      selectCanvasNodeById(spareBlank.nodeId,mediaType)
      await waitFn(240)
      const rechecked=selectedCanvasVideoNode(mediaType)
      if(rechecked&&rechecked.nodeId===spareBlank.nodeId&&getCanvasVideoForm(mediaType)){
        targetNode=rechecked
      }
    }
  }

  const reusedReady=targetNode&&matchesKind(targetNode)&&
    targetNode.ready===0&&targetNode.processing===0&&targetNode.failed===0&&
    !targetNode.hasMedia&&(!usedNodeIds.has(targetNode.nodeId)||opts.targetNodeId===targetNode.nodeId)

  if((forceNew||!reusedReady)&&!opts.mustUseSelected){
    const beforeIds=new Set(listCanvasNodes().map(n=>n.nodeId).filter(Boolean))
    const toolbarBtn=findCanvasToolbarButton(mediaType)
    if(!toolbarBtn) throw Error(`未找到画布左侧工具栏「${mediaLabel}」创建按钮，请确认画布可编辑`)
    toolbarBtn.click()
    let created=null
    for(let i=0;i<30;i++){
      await waitFn(150)
      const nodes=listCanvasNodes()
      created=nodes.find(n=>matchesKind(n)&&n.nodeId&&!beforeIds.has(n.nodeId))||selectedCanvasVideoNode(mediaType)
      if(created&&!getCanvasVideoForm(mediaType)&&i>=5&&i%5===0){
        selectCanvasNodeById(created.nodeId,mediaType)
      }
      if(created&&getCanvasVideoForm(mediaType)) break
    }
    if(!created||!getCanvasVideoForm(mediaType)) throw Error(`新建画布${mediaLabel}节点超时，请在画布重试`)
    targetNode=created
    await waitFn(260)
  }

  curForm=getCanvasVideoForm(mediaType)
  if(!curForm||!targetNode) throw Error(`未打开画布${mediaLabel}节点编辑面板，请先选中或新建${mediaLabel}节点`)
  curSnap=canvasFormSnapshot(curForm)

  let desiredMode=isImageMode?'参考图':resolveDesiredCanvasRefMode(prefMode,filesCount,curSnap.refMode||cfg.canvasTemplate?.refMode)
  if(!isImageMode&&desiredMode==='首尾帧'&&filesCount>2){
    throw Error((opts.shotName||'当前镜头')+' 含 '+filesCount+' 张图，首尾帧模式最多支持 2 张（首帧+尾帧），请切换为「全能参考」')
  }
  if(filesCount>12){
    throw Error((opts.shotName||'当前镜头')+' 超过即梦 12 个参考素材上限')
  }

  // 1. Switch 生成模式 (首尾帧 <-> 全能参考) if video mode and different
  if(!isImageMode&&curSnap.refMode!==desiredMode&&curSnap.modeBtn){
    curSnap.modeBtn.click()
    await waitFn(240)
    const option=[...document.querySelectorAll('[role="listbox"] [role="option"],[role="menu"] [role="menuitem"],[role="option"]')]
      .find(el=>canvasVisible(el)&&((el.getAttribute('aria-label')||'')+(el.innerText||'')).includes(desiredMode))
    if(!option) throw Error('未找到画布生成模式选项「'+desiredMode+'」')
    option.click()
    await waitFn(320)
    curForm=getCanvasVideoForm(mediaType)
    curSnap=canvasFormSnapshot(curForm)
    if(curSnap?.refMode!==desiredMode) throw Error('切换画布生成模式为「'+desiredMode+'」失败')
    presetChanges.push('参考模式→'+desiredMode)
  }

  // 2. Apply user preset & auto-switch to 0-credit combination (or paid-fill overrides when skipZeroCost)
  const skipZero=!!(cfg.skipZeroCost||opts.paidFillOnly)
  if(typeof ensureCanvasFormPreset==='function'){
    const res=await ensureCanvasFormPreset(cfg,curForm,presetObj,{
      inheritedRatio:cfg.canvasTemplate?.ratio||null,
      paidFillOnly:skipZero,
      duration:opts.duration||null,
      ratio:opts.ratio||null,
      mediaType:opts.mediaType||null
    },waitFn)
    if(res?.changes?.length) presetChanges.push(...res.changes)
    curForm=getCanvasVideoForm(mediaType)
    curSnap=canvasFormSnapshot(curForm)
  }else{
    const wantedRatio=opts.ratio||cfg.canvasTemplate?.ratio
    if(wantedRatio&&curSnap?.ratio&&curSnap.ratio!==wantedRatio&&curSnap.sizeBtn){
      curSnap.sizeBtn.click()
      await waitFn(240)
      const ratioOpt=[...document.querySelectorAll('[role="dialog"] [role="option"],[role="option"]')]
        .find(el=>canvasVisible(el)&&(el.getAttribute('aria-label')===wantedRatio||(el.innerText||'').trim()===wantedRatio))
      if(ratioOpt){ratioOpt.click();await waitFn(200)}
      if(curSnap.sizeBtn.getAttribute('aria-expanded')==='true') curSnap.sizeBtn.click()
      await waitFn(180)
      curForm=getCanvasVideoForm(mediaType)
      curSnap=canvasFormSnapshot(curForm)
    }
    if(cfg.jimeng!==false&&!skipZero&&curSnap?.zeroSw&&curSnap.zeroSw.getAttribute('aria-checked')!=='true'){
      if(!curSnap.zeroSw.disabled&&!curSnap.zeroSw.matches(':disabled,[aria-disabled=true],[data-disabled=true]')){
        curSnap.zeroSw.click()
        await waitFn(350)
        presetChanges.push('勾选0积分畅用')
        curForm=getCanvasVideoForm(mediaType)
        curSnap=canvasFormSnapshot(curForm)
      }
    }
  }

  // 3. Final mandatory 0-credit verification (bypassed ONLY in fill-only paid alt-account mode)
  if(cfg.jimeng!==false&&!skipZero){
    const sw=curSnap?.zeroSw
    if(!sw) throw Error('当前画布模型或规格未提供「0积分畅用」开关，已暂停')
    if(sw.getAttribute('aria-checked')!=='true') throw Error('当前画布节点「0积分畅用」未开启，已暂停')
    if(!curSnap?.genBtn) throw Error('未找到画布节点「生成」按钮')
    verifyZeroCost(curSnap.genBtn)
  }

  return {
    nodeId:targetNode.nodeId,
    mediaType,
    refMode:isImageMode?'图片参考':(curSnap?.refMode||desiredMode),
    model:curSnap?.model||null,
    ratio:curSnap?.ratio||null,
    duration:curSnap?.duration||null,
    presetChanges
  }
}

async function canvasClearNodeMaterials(cfg,opts={},sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const mType=cfg?.mediaType||'video'
  const node=selectedCanvasVideoNode(mType)||selectedCanvasVideoNode('video')||selectedCanvasVideoNode('image')
  const form=getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
  if(!form||!node) throw Error('请先在画布中选中要清空的空白节点')
  if(!opts.allowGenerated&&(node.ready>0||node.processing>0||node.hasMedia)){
    throw Error('当前选中的画布节点已有生成结果或正在生成，为防误删未清空（队列会自动新建节点）')
  }
  const snap0=canvasFormSnapshot(form)
  if(cfg.jimeng!==false&&!cfg.skipZeroCost&&snap0?.genBtn&&opts.checkZeroCost!==false){
    verifyZeroCost(snap0.genBtn)
  }
  if(opts.clearText){
    const editor0=form.querySelector('[contenteditable="true"][aria-label="提示词"],textarea[aria-label="提示词"]')
    if(editor0) writeCanvasEditorText(editor0,'')
    await waitFn(120)
  }
  const canClickCanvasRemove=b=>{
    if(!b||b.disabled||typeof b.click!=='function') return false
    if(b.getAttribute?.('aria-disabled')==='true') return false
    if(!b.getClientRects?.().length) return false
    if(typeof getComputedStyle==='function'){
      const st=getComputedStyle(b)
      if(st.display==='none'||st.visibility==='hidden') return false
    }
    return true
  }
  for(let round=0;round<24;round++){
    const f=getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
    const btns=[...(f?.querySelectorAll('button[aria-label^="Remove "],button[aria-label^="移除"]')||[])].filter(canClickCanvasRemove)
    if(!btns.length) break
    btns[0].click()
    await waitFn(220)
  }
  const fAfter=getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
  if([...(fAfter?.querySelectorAll('button[aria-label^="Remove "],button[aria-label^="移除"]')||[])].some(canClickCanvasRemove)){
    throw Error('画布节点旧参考图未能清空，请检查节点面板')
  }
  if(opts.clearText){
    const editor=fAfter?.querySelector('[contenteditable="true"][aria-label="提示词"],textarea[aria-label="提示词"]')
    if(editor&&readCanvasEditorText(editor).trim()) writeCanvasEditorText(editor,'')
  }
  return true
}

async function canvasUploadToNode(cfg,files,refMode,sleep){
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  if(!files?.length) return 0
  const mType=cfg?.mediaType||'video'
  const activeForm=()=>getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
  let form=activeForm()
  let snap=canvasFormSnapshot(form)
  if(!form||!snap) throw Error('画布节点面板已关闭，请重新执行')
  if(cfg.jimeng!==false&&!cfg.skipZeroCost) verifyZeroCost(snap.genBtn)

  async function waitSlotSettled(predicate,errMsg){
    for(let i=0;i<40;i++){
      await waitFn(250)
      form=activeForm()
      snap=canvasFormSnapshot(form)
      if(!snap) throw Error('上传期间画布节点被取消选中，请勿切换节点')
      if(!snap.slotBusy&&predicate(snap)) return
    }
    throw Error(errMsg)
  }

  if(refMode==='首尾帧'){
    if(files.length>2) throw Error('首尾帧模式最多支持 2 张图（首帧与尾帧）')
    const firstAdd=form.querySelector('button[aria-label="添加 首帧"],button[aria-label="Replace 首帧"]')
    if(!firstAdd) throw Error('未找到画布「添加 首帧」槽位')
    dispatchCanvasFileDrop(firstAdd,[files[0]])
    let firstFallback=false,firstOk=false
    for(let i=0;i<40;i++){
      await waitFn(250)
      form=activeForm()
      snap=canvasFormSnapshot(form)
      if(!snap) throw Error('上传期间画布节点被取消选中，请勿切换节点')
      if(!snap.slotBusy&&snap.firstFrameFilled){firstOk=true;break}
      if(!firstFallback&&i===5&&!snap.slotBusy&&!snap.firstFrameFilled){
        firstFallback=true
        dispatchCanvasFileInput(form,[files[0]],firstAdd.parentElement)
      }
    }
    if(!firstOk) throw Error('首帧图片上传超时或未被画布接收')

    if(files.length===2){
      if(cfg.jimeng!==false&&!cfg.skipZeroCost) verifyZeroCost(snap.genBtn)
      const lastAdd=form.querySelector('button[aria-label="添加 尾帧"],button[aria-label="Replace 尾帧"]')
      if(!lastAdd) throw Error('未找到画布「添加 尾帧」槽位')
      dispatchCanvasFileDrop(lastAdd,[files[1]])
      let lastFallback=false,lastOk=false
      for(let i=0;i<40;i++){
        await waitFn(250)
        form=activeForm()
        snap=canvasFormSnapshot(form)
        if(!snap) throw Error('上传期间画布节点被取消选中，请勿切换节点')
        if(!snap.slotBusy&&snap.firstFrameFilled&&snap.lastFrameFilled){lastOk=true;break}
        if(!lastFallback&&i===5&&!snap.slotBusy&&!snap.lastFrameFilled){
          lastFallback=true
          dispatchCanvasFileInput(form,[files[1]],lastAdd.parentElement)
        }
      }
      if(!lastOk) throw Error('尾帧图片上传超时或比例不兼容，请检查画布提示')
    }
    return files.length
  }

  // 全能参考 / 图片参考: guarantee 图片1..图片N order matches files[0..N-1].
  // When live Canvas supports visual connection handles, automatically uploads any missing shot assets
  // to the Canvas Board (deduplicated) and wires (连线) every board asset directly into the Video Node!
  const targetNodeId=cfg.targetNodeId||selectedCanvasVideoNode(mType)?.nodeId||null
  const supportsWire=!!(targetNodeId&&cfg.preset?.canvasBoardWire!==false&&cfg.autoBoardWire!==false&&
    document.querySelector?.(`[data-nodeid="${targetNodeId}"][data-testid="flow-node-target-handle"]`))
  if(supportsWire&&cfg.reuseBoardAssets!==false){
    const missingOnBoard=[]
    const seenMissing=new Set()
    for(const f of files){
      if(!f?.name) continue
      const stem=normalizeCanvasAssetStem(f.name)
      if(!stem||seenMissing.has(stem)) continue
      if(!findReadyBoardAssetNode(f.name)){
        seenMissing.add(stem)
        missingOnBoard.push(f)
      }
    }
    if(missingOnBoard.length){
      await canvasUploadMaterialsToBoard(cfg,missingOnBoard,{batchSize:4,settleMs:15000},waitFn)
      // Re-select target Video Node after board upload finishes
      for(let i=0;i<10;i++){
        selectCanvasNodeById(targetNodeId,mType)
        await waitFn(200)
        if(activeForm()&&selectedCanvasVideoNode(mType)?.nodeId===targetNodeId) break
      }
      form=activeForm()
      snap=canvasFormSnapshot(form)
      if(!form||!snap) throw Error('上传画布素材后未能重新选中目标视频节点')
    }
  }

  const baseCount=snap.removes.length
  const reusedFromBoard=[]
  const wiredFromBoard=[]
  for(let idx=0;idx<files.length;idx++){
    form=activeForm()
    snap=canvasFormSnapshot(form)
    if(!form||!snap) throw Error('上传期间画布节点面板已关闭')
    if(cfg.jimeng!==false&&!cfg.skipZeroCost) verifyZeroCost(snap.genBtn)
    const expectedCount=baseCount+idx+1
    if(cfg.reuseBoardAssets!==false&&files[idx]?.name){
      const boardAsset=findReadyBoardAssetNode(files[idx].name)
      if(boardAsset){
        const linked=await attachBoardAssetToCanvasNode(activeForm,boardAsset,expectedCount,targetNodeId,mType,waitFn)
        if(linked){
          reusedFromBoard.push(files[idx].name)
          if(linked.wired) wiredFromBoard.push(files[idx].name)
          continue
        }
      }
    }
    form=activeForm()
    snap=canvasFormSnapshot(form)
    if(!form||!snap) throw Error('上传期间画布节点面板已关闭')
    const addBtn=form.querySelector('button[aria-label="添加参考"]')||
      form.querySelector('button[aria-label="添加参考图"]')||
      form.querySelector('button[aria-label="添加图片"]')||
      form.querySelector('[data-generation-material-rail-surface]')
    if(!addBtn) throw Error('未找到画布「添加参考」入口')
    dispatchCanvasFileDrop(addBtn,[files[idx]])
    let fallbackTried=false
    let settled=false
    for(let i=0;i<40;i++){
      await waitFn(250)
      form=activeForm()
      snap=canvasFormSnapshot(form)
      if(!snap) throw Error('上传期间画布节点被取消选中，请勿切换节点')
      if(!snap.slotBusy&&snap.removes.length>=expectedCount){settled=true;break}
      if(!fallbackTried&&i===5&&!snap.slotBusy&&snap.removes.length<expectedCount){
        fallbackTried=true
        dispatchCanvasFileInput(form,[files[idx]])
      }
    }
    if(!settled) throw Error('第 '+(idx+1)+' 张参考图上传超时')
  }
  if(cfg){
    cfg.lastReusedBoardAssets=reusedFromBoard
    cfg.lastWiredBoardAssets=wiredFromBoard
  }
  return files.length
}

function canvasPage(op,cfg,data,gesture){
  let beforeClick=true
  try{
    const projectId=parseCanvasProjectId(location.pathname)
    const expectedScope=projectId?('canvas:'+projectId):null
    const routeValid=location.origin===cfg.origin&&!!projectId&&(!cfg.scope||cfg.scope===expectedScope)
    if(op==='routeOk') return routeValid
    if(!routeValid){
      const reason='画布页面已切换，请确认当前画布'
      if(op==='diagnose') return {ts:new Date().toISOString(),surface:'canvas',url:location.href,routeOk:false,reason}
      throw Error(reason)
    }

    const mType=cfg?.mediaType||'video'
    const activeForm=()=>getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
    const activeSel=()=>selectedCanvasVideoNode(mType)||selectedCanvasVideoNode('video')||selectedCanvasVideoNode('image')

    if(op==='occupied') return canvasOccupied()
    if(op==='progressInfo'){
      const targetId=typeof data==='string'?data:(data?.nodeId||null)
      const nodeEl=targetId
        ?document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${targetId}"],.react-flow__node[data-node-id="${targetId}"]`)
        :null
      const st=nodeEl?readCanvasNodeStatus(nodeEl):(listCanvasNodes().find(n=>n.processing>0)||null)
      const cs=st?.contentState||null
      return {
        percent:null,
        contentState:cs,
        queued:cs==='queued'||/排队中|当前排队|预计还需等待/.test(st?.rawStatus||''),
        generating:cs==='generating'||/正在生成/.test(st?.rawStatus||''),
        badges:[]
      }
    }

    if(op==='ready'){
      const snap=canvasFormSnapshot(activeForm())
      return !!snap?.btnReady
    }

    if(op==='busy'){
      const snap=canvasFormSnapshot(activeForm())
      return !!snap?.slotBusy
    }

    if(op==='listNodes') return summarizeCanvasNodes()

    if(op==='inspectForm'){
      const sel=activeSel()
      const formNow=activeForm()
      const snap=canvasFormSnapshot(formNow)
      let zeroInfo={ok:false,error:'当前未选中节点'}
      if(snap?.genBtn){
        const parts=typeof readQuote==='function'?readQuote(snap.genBtn):[]
        try{verifyZeroCost(snap.genBtn);zeroInfo={ok:true,quoteParts:parts}}
        catch(e){zeroInfo={ok:false,error:e.message,quoteParts:parts}}
      }
      const editorTxt=snap?.editor?readCanvasEditorText(snap.editor):''
      return {
        open:!!formNow,
        mediaType:formNow?.getAttribute?.('aria-label')==='图片'?'image':'video',
        selectedNodeId:sel?.nodeId||null,
        selectedState:sel?.state||null,
        refMode:snap?.refMode||null,
        model:snap?.model||null,
        ratio:snap?.ratio||null,
        resolution:snap?.resolution||null,
        duration:snap?.duration||null,
        promptLength:editorTxt.length,
        promptPreview:editorTxt.slice(0,120),
        referencesCount:snap?.removes?.length||0,
        firstFrameFilled:!!snap?.firstFrameFilled,
        lastFrameFilled:!!snap?.lastFrameFilled,
        slotBusy:!!snap?.slotBusy,
        btnReady:!!snap?.btnReady,
        zeroCost:zeroInfo
      }
    }

    if(op==='diagnose'){
      const nodeSummary=summarizeCanvasNodes()
      const nodes=listCanvasNodes()
      const sel=activeSel()
      const formNow=activeForm()
      const snap=canvasFormSnapshot(formNow)
      const openIsImage=formNow?.getAttribute?.('aria-label')==='图片'||(sel?.isImage&&!sel?.isVideo)
      let zeroInfo={ok:false}
      if(snap?.genBtn){
        const parts=typeof readQuote==='function'?readQuote(snap.genBtn):[]
        try{verifyZeroCost(snap.genBtn);zeroInfo={ok:true,quoteParts:parts}}
        catch(e){zeroInfo={ok:false,error:e.message,quoteParts:parts}}
      }else{
        zeroInfo={ok:false,error:'当前未选中画布节点（可点击画布工作台新建，或执行队列/一键填写时自动新建节点）'}
      }
      const editorTxt=snap?.editor?readCanvasEditorText(snap.editor):''
      const titleBtn=document.querySelector?.('button[aria-label^="Canvas title:"]')
      return {
        ts:new Date().toISOString(),
        surface:'canvas',
        projectId,
        canvasTitle:(titleBtn?.getAttribute('aria-label')||'').replace(/^Canvas title:\s*/,'')||(titleBtn?.innerText||'').trim()||null,
        url:location.href,
        routeOk:true,
        creationMode:snap?(openIsImage?'画布图片 · 参考图':('画布视频 · '+(snap.refMode||'全能参考'))):'画布模式',
        refMode:snap?.refMode||null,
        model:snap?.model||null,
        ratio:snap?.ratio||null,
        resolution:snap?.resolution||null,
        duration:snap?.duration||null,
        selectedNode:sel?{
          nodeId:sel.nodeId,
          kind:sel.kind,
          state:sel.state,
          title:sel.title,
          ready:sel.ready,
          processing:sel.processing,
          failed:sel.failed,
          hasVideo:sel.hasVideo,
          hasMedia:sel.hasMedia,
          rawStatus:sel.rawStatus
        }:null,
        editor:snap?.editor?{
          found:true,
          isContentEditable:!!snap.editor.isContentEditable,
          empty:!editorTxt.trim(),
          length:editorTxt.length,
          preview:editorTxt.slice(0,80)
        }:{found:false},
        generateButton:snap?.genBtn?{
          found:true,
          ready:snap.btnReady,
          disabled:!!snap.genBtn.disabled,
          ariaDisabled:snap.genBtn.getAttribute('aria-disabled')
        }:{found:false},
        zeroCost:zeroInfo,
        occupied:{
          active:canvasOccupied(),
          processingNodes:nodes.filter(n=>n.processing>0).map(n=>n.nodeId)
        },
        references:snap?{
          refMode:snap.refMode,
          count:snap.removes.length,
          firstFrameFilled:snap.firstFrameFilled,
          lastFrameFilled:snap.lastFrameFilled,
          removeLabels:snap.removeLabels,
          slotBusy:snap.slotBusy
        }:{areaFound:false},
        canvasNodes:{
          total:nodeSummary.total,
          videoNodes:nodeSummary.videoNodes,
          imageNodes:nodeSummary.imageNodes,
          readyCount:nodeSummary.readyCount,
          readyVideos:nodeSummary.readyVideos,
          readyImages:nodeSummary.readyImages,
          processingCount:nodeSummary.processingCount,
          processingVideos:nodeSummary.processingVideos,
          processingImages:nodeSummary.processingImages,
          blankCount:nodeSummary.blankCount,
          failedCount:nodeSummary.failedCount,
          nodes:nodeSummary.nodes
        }
      }
    }

    if(op==='poll'){
      const info=typeof data==='object'&&data?data:{prompt:data}
      const targetNodeId=info.nodeId||null
      if(targetNodeId){
        const nodeEl=document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${targetNodeId}"],.react-flow__node[data-node-id="${targetNodeId}"]`)
        const st=readCanvasNodeStatus(nodeEl)
        if(!st) return []
        const prevReady=Number(info.oldReady)||0
        const prevFailed=Number(info.oldFailed)||0
        if(st.processing>0) return []
        if(st.failed>prevFailed){
          const reason=st.errorMessage||''
          const msg='画布节点 '+targetNodeId+' 生成失败'+(reason?('：'+reason):'，请在画布查看详情')
          throw Object.assign(Error(msg),{generationFailed:true,failReason:reason||'画布节点生成失败'})
        }
        if(st.ready>prevReady&&(st.hasMedia||st.ready>0)){
          return [targetNodeId+':r'+st.ready+(st.mediaSig?':'+st.mediaSig.slice(-24):'')]
        }
        return []
      }
      if(canvasOccupied()) return []
      return listCanvasNodes()
        .filter(n=>(mType==='image'?n.isImage:n.isVideo)&&n.ready>0&&n.processing===0)
        .map(n=>n.nodeId+':r'+n.ready)
    }

    if(op==='submitToast'){
      const alerts=[...(document.querySelectorAll?.('[role="alert"],.lv-message-error,.lv-message-warning,[data-sonner-toast],[class*="toast"],[class*="message-notice"]')||[])]
      for(const el of alerts){
        if(!canvasVisible(el)||el.closest?.('#jingdui-video-panel')||el.closest?.('[aria-roledescription="Canvas node"]')) continue
        const txt=(el.innerText||el.textContent||'').trim()
        if(!txt) continue
        if(typeof isSubmissionRejectToast==='function'&&isSubmissionRejectToast(txt)){
          return typeof extractFailureReason==='function'?extractFailureReason(txt,txt.slice(0,96)):txt.slice(0,96)
        }
      }
      return null
    }

    if(op==='nodeState'){
      const nodeId=typeof data==='string'?data:data?.nodeId
      const nodeEl=nodeId?document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${nodeId}"],.react-flow__node[data-node-id="${nodeId}"]`):null
      return readCanvasNodeStatus(nodeEl)
    }

    if(op==='mediaInfo'){
      const info=typeof data==='object'&&data?data:{}
      const rawMid=String(info.mediaId||'')
      const targetNodeId=info.nodeId||(rawMid&&rawMid.includes(':r')?rawMid.split(':r')[0]:null)
      const nodeEl=targetNodeId
        ?document.querySelector?.(`[aria-roledescription="Canvas node"][data-node-id="${targetNodeId}"],.react-flow__node[data-node-id="${targetNodeId}"]`)
        :null
      const st=readCanvasNodeStatus(nodeEl)
      const targetIsImg=info.mediaType?info.mediaType==='image':(st?!!st.isImage&&!st.isVideo:mType==='image')
      const guessExt=url=>{
        if(/mime_type=video_webm|\.webm(?:[?#]|$)/i.test(url)) return 'webm'
        if(/mime_type=video_mp4|\.mp4(?:[?#]|$)/i.test(url)) return 'mp4'
        if(/\.png(?:[?#~]|$)/i.test(url)) return 'png'
        if(/\.jpe?g(?:[?#~]|$)/i.test(url)) return 'jpg'
        if(/\.webp(?:[?#~]|$)/i.test(url)) return 'webp'
        return targetIsImg?'png':'mp4'
      }
      const seen=new Set()
      const items=[]
      if(nodeEl){
        if(!targetIsImg){
          const vids=[...(nodeEl.querySelectorAll?.('video')||[])]
          const singleVid=nodeEl.querySelector?.('video')
          if(singleVid&&!vids.includes(singleVid)) vids.push(singleVid)
          for(const v of vids){
            const url=v.currentSrc||v.src||v.querySelector?.('source')?.src||''
            if(!/^https?:\/\//i.test(url)||/vlabstatic\.com|record-loading-animation/i.test(url)||seen.has(url)) continue
            seen.add(url)
            items.push({url,format:guessExt(url),mediaId:rawMid||targetNodeId,source:'dom',watermarkFree:!/display_watermark/i.test(url)})
          }
        }
        if(targetIsImg){
          const imgs=[...(nodeEl.querySelectorAll?.('img')||[])]
          for(const img of imgs){
            const alt=img.getAttribute?.('alt')||''
            const url=img.currentSrc||img.src||''
            if(!/^https?:\/\//i.test(url)||/暂无视频|avatar|icon/i.test(alt)||/vlabstatic\.com/i.test(url)||seen.has(url)) continue
            seen.add(url)
            items.push({url,format:guessExt(url),mediaId:rawMid||targetNodeId,source:'dom',watermarkFree:!/display_watermark/i.test(url)})
          }
        }
      }
      return {
        surface:'canvas',
        nodeId:targetNodeId||null,
        mediaType:targetIsImg?'image':'video',
        items
      }
    }

    // Operations below require the target Node's form to be open
    if(cfg.targetNodeId){
      const curSel=activeSel()
      if(!curSel||curSel.nodeId!==cfg.targetNodeId) selectCanvasNodeById(cfg.targetNodeId,mType)
    }
    const form=activeForm()
    const snap=canvasFormSnapshot(form)
    if(!form||!snap||!snap.editor||!snap.genBtn){
      throw Error('请先在画布中选中一个节点（或使用一键填写 / 自动队列自动创建节点）')
    }

    if(op==='write'){
      if(cfg.jimeng!==false&&!cfg.skipZeroCost) verifyZeroCost(snap.genBtn)
      writeCanvasEditorText(snap.editor,data)
      return true
    }

    const text=readCanvasEditorText(snap.editor).trim()
    const normalize=s=>s.replace(/\s+/g,' ').trim()
    if(!text) throw Error('提示词为空，请重新填写')
    if(op==='draft') return text
    if(normalize(text)!==normalize(data)) throw Error('提示词与预期不符，未提交')

    if(!gesture&&cfg.jimeng!==false){
      if(snap.slotBusy) throw Error('参考图仍在处理中，请稍候')
      const expected=Number(cfg.expected)||0
      if(expected>0){
        if(snap.refMode==='首尾帧'){
          const ok=expected===1?(snap.firstFrameFilled&&!snap.lastFrameFilled):(snap.firstFrameFilled&&snap.lastFrameFilled)
          if(op==='review') return {verified:ok,folded:false}
          if(!ok) throw Error('请核对画布首尾帧槽位（预期 '+expected+' 张：'+(expected===2?'首帧+尾帧':'首帧')+'）')
        }else{
          const ok=snap.removes.length===expected
          if(op==='review') return {verified:ok,folded:false}
          if(!ok) throw Error('请核对画布参考图数量（预期 '+expected+' 张，当前 '+snap.removes.length+' 张）')
        }
      }else if(op==='review'){
        return {verified:true,folded:false}
      }
    }else if(op==='review'){
      return {verified:true,folded:false}
    }
    if(op==='inspect'||op==='review') return true

    if(!snap.btnReady||snap.slotBusy) return false
    if(gesture){
      if(!isCurrentManualClick(gesture,op==='submit')) throw Error('提交凭证已过期，请重新触发')
    }else if(canvasOccupied()){
      return false
    }

    if(op==='quote'){
      if(cfg.jimeng!==false){
        if(typeof isQuoteCalculating==='function'&&isQuoteCalculating(snap.genBtn)) return false
        verifyZeroCost(snap.genBtn)
      }
      return true
    }

    if(op!=='submit') throw Error('未知画布操作: '+op)
    const selNode=activeSel()
    const oldReady=selNode?.ready||0
    const oldFailed=selNode?.failed||0
    const nodeId=selNode?.nodeId||cfg.targetNodeId||null
    const old=listCanvasNodes().filter(n=>(n.isVideo||n.isImage)&&n.ready>0).map(n=>n.nodeId+':r'+n.ready)
    let clickedAt=0
    if(cfg.jimeng!==false) verifyZeroCost(snap.genBtn)
    beforeClick=false
    clickedAt=Date.now()
    snap.genBtn.click()
    return {
      old,
      oldKeys:[],
      draft:null,
      clickedAt,
      model:snap.model,
      refMode:snap.refMode,
      refCount:snap.removes.length,
      nodeId,
      oldReady,
      oldFailed
    }
  }catch(e){
    return {error:e.message,beforeClick,generationFailed:!!e.generationFailed,failReason:e.failReason||null,canceled:!!e.canceled}
  }
}
