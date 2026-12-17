// Unified Default Configuration & Auto 0-Credit Combination Engine
// Operates across BOTH Jimeng Generate Page (/ai-tool/generate) and AI Canvas (/ai-tool/ai-canvas/...).
// Automatically ensures creation type (视频生成 / 图片生成), switches non-free model/resolution/count
// to a valid 0-credit combination when autoZeroFix is enabled, applies user preset options,
// and turns ON the「0积分畅用」switch before every fill and submission.

const PRESET_STORAGE_KEY='preset1'

const DEFAULT_PRESET={
  autoZeroFix:true,        // 提交前自动勾选「0积分畅用」并将非免积分搭配切换为 0 积分搭配
  autoDownload:true,       // 生成完成后自动通过扩展后台 downloads API 下载无水印原片（可随时开关）
  autoBindMentions:true,   // 填写提示词时将 @文件名 / @图片1 自动转为即梦真实 @素材图 引用标签
  allowPaidFill:false,     // 小号积分模式：允许「一键填写」跳过 0 积分校验（一键提交与自动队列仍受 0 积分保护）
  mediaType:'video',       // 'video' (视频) | 'image' (图片)
  freeModel:'auto_free',   // 'auto_free' | 'fast' | 'mini' | 'keep'
  refMode:'auto',          // 'auto' | 'first_last' | 'omni' | 'keep'
  ratio:'keep',            // 'keep' | '16:9' | '9:16' | '4:3' | '3:4' | '1:1' | '21:9'
  resolution:'auto_free',  // 'auto_free' | '720P' | 'keep' (仅 720P 免积分，绝不切 480P)
  duration:'keep',         // 'keep' | '4s' | '5s' | '6s' | '7s' | '8s' | '10s' | '12s' | '15s'
  onGenFail:'retry_skip',  // 'retry_skip'(重试1次后跳过继续) | 'skip'(直接跳过继续) | 'stop'(暂停队列)
  canvasNodeStrategy:'auto',// 画布建点策略：'auto'(复用选中空白) | 'reuse_blank'(优先复用画布已有空白) | 'always_new'(每镜总是新建)
  canvasBoardWire:true     // 画布模式自动将缺失素材图铺到画布并用连线挂载到视频节点（零重复上传）
}

function normalizePreset(raw={}){
  const src=(raw&&typeof raw==='object')?raw:{}
  return {
    autoZeroFix:src.autoZeroFix!==false,
    autoDownload:src.autoDownload!==false,
    autoBindMentions:src.autoBindMentions!==false,
    allowPaidFill:src.allowPaidFill===true,
    mediaType:['video','image'].includes(src.mediaType)?src.mediaType:'video',
    freeModel:['auto_free','fast','mini','keep'].includes(src.freeModel)?src.freeModel:'auto_free',
    refMode:['auto','first_last','omni','keep'].includes(src.refMode)?src.refMode:'auto',
    ratio:['keep','16:9','9:16','4:3','3:4','1:1','21:9'].includes(src.ratio)?src.ratio:'keep',
    resolution:['auto_free','720P','keep'].includes(src.resolution)?src.resolution:'auto_free',
    duration:['keep','4s','5s','6s','7s','8s','10s','12s','15s'].includes(src.duration)?src.duration:'keep',
    onGenFail:['retry_skip','skip','stop'].includes(src.onGenFail)?src.onGenFail:'retry_skip',
    canvasNodeStrategy:['auto','reuse_blank','always_new'].includes(src.canvasNodeStrategy)?src.canvasNodeStrategy:'auto',
    canvasBoardWire:src.canvasBoardWire!==false
  }
}

function summarizePreset(p){
  const norm=normalizePreset(p)
  const parts=[
    norm.allowPaidFill?'小号仅填✓':(norm.autoZeroFix?'0积分自动✓':'0积分仅校验'),
    norm.mediaType==='image'?'图片':'视频'
  ]
  if(norm.autoBindMentions) parts.push('@实图✓')
  if(norm.autoDownload) parts.push('自动下载✓')
  if(norm.mediaType==='video'){
    if(norm.refMode==='first_last') parts.push('首尾帧')
    else if(norm.refMode==='omni') parts.push('全能参考')
    else if(norm.refMode==='auto') parts.push('智能参考')
  }
  if(norm.freeModel==='fast') parts.push('Fast')
  else if(norm.freeModel==='mini') parts.push('mini')
  if(norm.ratio!=='keep') parts.push(norm.ratio)
  if(norm.resolution==='720P') parts.push('720P')
  if(norm.mediaType==='video'&&norm.duration!=='keep') parts.push(norm.duration)
  if(norm.onGenFail==='stop') parts.push('失败暂停')
  else if(norm.onGenFail==='skip') parts.push('失败跳过')
  return parts.join(' · ')
}

function presetVisible(el){
  if(typeof elementChainVisible==='function') return elementChainVisible(el)
  if(!el?.getClientRects?.().length) return false
  if(typeof getComputedStyle!=='function') return true
  const st=getComputedStyle(el)
  return st.display!=='none'&&st.visibility!=='hidden'&&(st.opacity==null||st.opacity===''||Number(st.opacity)>0)
}

function isGenerateComposerCollapsed(){
  const toolbar=document.querySelector?.('[class*="toolbar-cobXSJ"],[aria-label="生成"] [class*="toolbar-"]')
  if(toolbar){
    const cls=typeof toolbar.className==='string'?toolbar.className:''
    if(/\bcollapsed[-_]/.test(cls)) return true
    if(typeof getComputedStyle==='function'){
      const st=getComputedStyle(toolbar)
      if(st.display==='none'||st.visibility==='hidden'||(st.opacity!=null&&st.opacity!==''&&Number(st.opacity)<=0.05)) return true
    }
  }
  const allBtns=[...(document.querySelectorAll?.('button[aria-label="生成"],[role=button][aria-label="生成"]')||[])]
  const nonCollapsed=allBtns.filter(b=>!(typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b)))
  const collapsedBtns=allBtns.filter(b=>typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b))
  if(collapsedBtns.some(presetVisible)&&nonCollapsed.length&&!nonCollapsed.some(presetVisible)) return true
  return false
}

function triggerUserPress(el){
  if(!el) return
  const target=el.querySelector?.('.lv-select-view')||el
  const rect=target.getBoundingClientRect?.()
  const clientX=rect?rect.left+rect.width/2:0
  const clientY=rect?rect.top+rect.height/2:0
  for(const type of ['pointerdown','mousedown','pointerup','mouseup']){
    const Ctor=type.startsWith('pointer')&&typeof PointerEvent==='function'
      ?PointerEvent
      :(typeof MouseEvent==='function'?MouseEvent:null)
    if(Ctor){
      try{target.dispatchEvent(new Ctor(type,{bubbles:true,cancelable:true,clientX,clientY,button:0}))}catch{}
    }
  }
  if(typeof target.click==='function') target.click()
  else if(typeof el.click==='function') el.click()
}

async function expandGenerateComposer(waitFn){
  if(!isGenerateComposerCollapsed()) return false
  const editor=document.querySelector?.(
    'textarea[aria-label="提示词"],[contenteditable=true][aria-label="提示词"],[aria-label="提示词"] [contenteditable=true],[aria-label="生成"] [contenteditable=true],[contenteditable="true"].ProseMirror'
  )
  const container=editor||document.querySelector?.('[aria-label="生成"] [class*="main-content"],[aria-label="生成"]')
  for(let attempt=0;attempt<4&&isGenerateComposerCollapsed();attempt++){
    if(editor?.focus) editor.focus()
    triggerUserPress(container)
    await waitFn(220)
  }
  for(let i=0;i<6&&isGenerateComposerCollapsed();i++){
    await waitFn(120)
  }
  return !isGenerateComposerCollapsed()
}

function locateActiveGenerateButton(surface,mediaType='video'){
  if(surface==='canvas'){
    const label=mediaType==='image'?'图片':'视频'
    const form=document.querySelector?.(`form[aria-label="${label}"]`)||
      document.querySelector?.('form[aria-label="视频"],form[aria-label="图片"]')
    const allBtns=[...(form?.querySelectorAll?.('button[aria-label="生成"]')||[])]
    if(allBtns.length){
      return allBtns.find(b=>!(typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b))&&presetVisible(b))||allBtns[0]
    }
    return form?.querySelector?.('button[aria-label="生成"]')||null
  }
  const btns=[...(document.querySelectorAll?.('button[aria-label="生成"],[role=button][aria-label="生成"]')||[])]
  const nonCollapsed=btns.filter(b=>!(typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(b)))
  return nonCollapsed.find(presetVisible)||btns.find(presetVisible)||nonCollapsed[0]||null
}

function probeZeroCreditCombo(surface,mediaType='video'){
  const genBtn=locateActiveGenerateButton(surface,mediaType)
  const switches=(genBtn&&typeof findZeroCostSwitches==='function')?findZeroCostSwitches(genBtn):[]
  const sw=switches.length===1?switches[0]:null
  const swAvailable=!!(sw&&!sw.disabled&&!sw.matches?.(':disabled,[aria-disabled=true],[aria-busy=true],[data-disabled=true]'))
  const swChecked=!!(sw&&(sw.matches?.('input')?sw.checked:sw.getAttribute?.('aria-checked')==='true'))
  const quoteParts=(genBtn&&typeof readQuote==='function')?readQuote(genBtn):[]
  const quoteFree=typeof freeQuote==='function'?freeQuote(quoteParts):false
  return {
    ok:swAvailable&&swChecked&&quoteFree,
    genBtn,
    sw,
    swAvailable,
    swChecked,
    quoteFree,
    quoteParts
  }
}

async function adjustDurationPopup(targetSec,waitFn){
  // 1. Check direct option or exact tick button first
  const direct=[...(document.querySelectorAll?.('[role="option"],[role="menuitem"],[role="radio"],button[class*="tick-button"]')||[])]
    .filter(presetVisible)
    .find(el=>{
      const t=(el.getAttribute?.('aria-label')||el.innerText||'').trim()
      return t===targetSec+'s'||t===String(targetSec)
    })
  const slider=[...(document.querySelectorAll?.('[role="slider"][aria-label*="时长"],.lv-slider-button[role="slider"],[role="slider"]')||[])]
    .find(presetVisible)
  if(direct&&!slider){
    direct.click()
    await waitFn(180)
    return true
  }
  if(slider&&typeof KeyboardEvent==='function'){
    slider.focus?.()
    for(let step=0;step<24;step++){
      const cur=Number(slider.getAttribute?.('aria-valuenow'))
      if(!Number.isFinite(cur)||cur===targetSec) return cur===targetSec
      const key=targetSec>cur?'ArrowRight':'ArrowLeft'
      const code=targetSec>cur?39:37
      slider.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,keyCode:code,which:code,bubbles:true,cancelable:true}))
      await waitFn(45)
    }
    return Number(slider.getAttribute?.('aria-valuenow'))===targetSec
  }
  if(direct){
    direct.click()
    await waitFn(180)
    return true
  }
  return false
}

// Apply preset & auto-switch to a 0-credit combination on Standard Generate Page (/ai-tool/generate)
// When opts.paidFillOnly is true (alt-account fill-only / patch mode), skips forcing 0-credit model/720P/count/switch
// while still expanding composer, fixing wrong 创作类型, switching 参考模式 for uploads, and applying explicit ratio/duration.
async function ensureGeneratePagePreset(cfg,rawPreset,opts={},sleep){
  if(cfg?.jimeng===false) return {ok:true,changes:[]}
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const preset=normalizePreset(rawPreset)
  const paidFillOnly=!!(opts.paidFillOnly||cfg?.skipZeroCost)
  const effMediaType=['video','image'].includes(opts.mediaType)?opts.mediaType:preset.mediaType
  const effRefMode=['auto','first_last','omni','keep'].includes(opts.refMode)?opts.refMode:preset.refMode
  const effRatio=['16:9','9:16','4:3','3:4','1:1','21:9'].includes(opts.ratio)?opts.ratio:(preset.ratio!=='keep'?preset.ratio:null)
  const effDuration=['4s','5s','6s','7s','8s','10s','12s','15s'].includes(opts.duration)?opts.duration:(preset.duration!=='keep'?preset.duration:null)
  const changes=[]
  const wantedTypeLabel=effMediaType==='image'?'图片生成':'视频生成'
  const wantedTypeKey=effMediaType==='image'?'图片':'视频'

  // 0. Expand collapsed composer bar after long idle / scrolling so toolbar controls & quote badge are visible
  await expandGenerateComposer(waitFn)

  // 1. Ensure 创作类型 matches effMediaType (e.g. auto-switch from 生成画布 / Agent 模式 -> 视频生成) with retry
  for(let attempt=0;attempt<3;attempt++){
    const typeCombo=document.querySelector?.('[aria-label="创作类型"]')
    const curType=(typeCombo?.innerText||'').trim()
    if(!typeCombo||!curType||curType.includes(wantedTypeKey)||!(preset.autoZeroFix||paidFillOnly||opts.forceApply)) break
    await expandGenerateComposer(waitFn)
    triggerUserPress(typeCombo)
    await waitFn(280+attempt*120)
    const opt=[...(document.querySelectorAll?.('.lv-select-option,[role="option"]')||[])]
      .filter(presetVisible)
      .find(o=>(o.innerText||'').includes(wantedTypeLabel)||(o.innerText||'').includes(wantedTypeKey))
    if(opt){
      triggerUserPress(opt)
      await waitFn(480)
      await expandGenerateComposer(waitFn)
      const afterType=(document.querySelector?.('[aria-label="创作类型"]')?.innerText||'').trim()
      if(!afterType||afterType.includes(wantedTypeKey)){
        changes.push('创作类型→'+wantedTypeLabel)
        break
      }
    }else{
      triggerUserPress(typeCombo)
      await waitFn(180)
    }
  }

  const getArea=()=>document.querySelector?.('[aria-label="生成"]')||document.body

  // 2. Reference mode on Generate Page (video mode)
  if(effMediaType==='video'){
    const area=getArea()
    const refCombo=[...(area?.querySelectorAll?.('[role="combobox"]')||[])]
      .find(el=>el.getAttribute?.('aria-label')!=='创作类型'&&presetVisible(el))
    const filesCount=Number(opts.filesCount)||0
    // On /ai-tool/generate, pasting reference files requires 全能参考 Tiptap editor
    let wantedRef=null
    if(effRefMode==='omni'||(filesCount>0&&effRefMode==='auto')) wantedRef='全能参考'
    else if(effRefMode==='first_last'&&filesCount===0) wantedRef='首尾帧'
    if(wantedRef&&refCombo&&!(refCombo.innerText||'').includes(wantedRef)){
      refCombo.click()
      await waitFn(250)
      const opt=[...(document.querySelectorAll?.('.lv-select-option,[role="option"]')||[])]
        .filter(presetVisible)
        .find(o=>(o.innerText||'').includes(wantedRef))
      if(opt){
        opt.click()
        await waitFn(360)
        changes.push('参考模式→'+wantedRef)
      }else{
        refCombo.click()
        await waitFn(150)
      }
    }
  }

  async function switchGenerateModel(candidates){
    const area=getArea()
    const modelBtn=area?.querySelector?.('[aria-label="模型"]')||document.querySelector?.('[aria-label="模型"]')
    if(!modelBtn||!presetVisible(modelBtn)) return false
    const cur=(modelBtn.innerText||'').trim()
    modelBtn.click()
    await waitFn(300)
    const rows=[...(document.querySelectorAll?.('button[class*="row-"],div[class*="model-row-"],[role="option"]')||[])]
      .filter(presetVisible)
    let picked=null
    for(const cand of candidates){
      picked=rows.find(r=>cand.test((r.innerText||'').replace(/\s+/g,' ')))
      if(picked) break
    }
    if(picked){
      picked.click()
      await waitFn(380)
      const nextName=(getArea()?.querySelector?.('[aria-label="模型"]')?.innerText||'').trim()
      if(nextName&&nextName!==cur) changes.push('模型→'+nextName)
      return true
    }
    modelBtn.click()
    await waitFn(160)
    return false
  }

  // 3. Model selection / 0-credit model auto-switch (skipped in paidFillOnly mode so user keeps chosen alt-account model)
  const areaModelBtn=getArea()?.querySelector?.('[aria-label="模型"]')
  const curModel=(areaModelBtn?.innerText||'').trim()
  let probe=paidFillOnly?null:probeZeroCreditCombo('generate',effMediaType)
  if(!paidFillOnly){
    if(effMediaType==='video'){
      if(preset.freeModel==='fast'&&curModel&&!/Seedance\s*2\.0\s*Fast/i.test(curModel)){
        await switchGenerateModel([/Seedance\s*2\.0\s*Fast/i])
      }else if(preset.freeModel==='mini'&&curModel&&!/Seedance\s*2\.0\s*mini/i.test(curModel)){
        await switchGenerateModel([/Seedance\s*2\.0\s*mini/i])
      }else if((preset.autoZeroFix||preset.freeModel==='auto_free')&&!probe.swAvailable&&areaModelBtn){
        await switchGenerateModel([/Seedance\s*2\.0\s*Fast/i,/Seedance\s*2\.0\s*mini/i,/Seedance\s*1\.0\s*Fast/i])
      }
    }else if((preset.autoZeroFix||preset.freeModel==='auto_free')&&!probe.swAvailable&&areaModelBtn){
      await switchGenerateModel([/免积分|0积分/i,/Seedream\s*5\.0\s*Lite/i,/Seedream/i])
    }
  }

  async function adjustGenerateRatioAndRes(wantedRatio,wantedRes){
    const area=getArea()
    const ratioBtn=[...(area?.querySelectorAll?.('button')||[])]
      .find(b=>presetVisible(b)&&/\b\d+:\d+\b/.test(b.innerText||''))
    if(!ratioBtn) return false
    const curTxt=(ratioBtn.innerText||'').replace(/\s+/g,' ').trim()
    const needRatio=!!(wantedRatio&&!curTxt.includes(wantedRatio))
    const needRes=!!(wantedRes&&!curTxt.toUpperCase().includes(wantedRes.toUpperCase()))
    if(!needRatio&&!needRes) return false
    ratioBtn.click()
    await waitFn(260)
    const radios=[...(document.querySelectorAll?.('label.lv-radio,[role="radio"],[role="option"],div[class*="radio-mmPD8l"]')||[])]
      .filter(presetVisible)
    if(needRatio){
      const rOpt=radios.find(r=>(r.innerText||'').trim()===wantedRatio)
      if(rOpt){rOpt.click();await waitFn(180);changes.push('比例→'+wantedRatio)}
    }
    if(needRes){
      const resOpt=radios.find(r=>(r.innerText||'').trim().toUpperCase().startsWith(wantedRes.toUpperCase()))||
        radios.find(r=>/\b720P\b/i.test(r.innerText||''))
      if(resOpt){
        const label=(resOpt.innerText||'').trim().split(/\s+/)[0]
        resOpt.click()
        await waitFn(180)
        changes.push('分辨率→'+label)
      }
    }
    ratioBtn.click()
    await waitFn(180)
    return true
  }

  // 4. Aspect Ratio & Resolution (skip forcing 720P in paidFillOnly mode)
  const ratioBtnNow=[...(getArea()?.querySelectorAll?.('button')||[])]
    .find(b=>presetVisible(b)&&/\b\d+:\d+\b/.test(b.innerText||''))
  const curRatioResTxt=(ratioBtnNow?.innerText||'').replace(/\s+/g,' ')
  const wantedRatio=effRatio
  let wantedRes=(!paidFillOnly&&preset.resolution==='720P')?'720P':null
  if(!paidFillOnly&&!wantedRes&&effMediaType==='video'&&(preset.autoZeroFix||preset.resolution==='auto_free')&&/\b(480P|1080P|2K|4K)\b/i.test(curRatioResTxt)){
    wantedRes='720P'
  }
  await adjustGenerateRatioAndRes(wantedRatio,wantedRes)

  // 5. Generation Count -> 1个 when autoZeroFix is on (skipped in paidFillOnly mode)
  async function ensureGenerateCountOne(){
    const countBtn=getArea()?.querySelector?.('button[aria-label^="选择生成数量"]')
    if(!countBtn||!presetVisible(countBtn)) return false
    const txt=(countBtn.innerText||'').trim()
    if(/^1个?$/.test(txt)||/:?\s*1$/.test(countBtn.getAttribute('aria-label')||'')) return false
    countBtn.click()
    await waitFn(240)
    const area=getArea()
    const opt=[...(document.querySelectorAll?.('li,button,[role="option"],[role="menuitem"]')||[])]
      .filter(el=>presetVisible(el)&&!area?.contains?.(el)&&/^1个?$/.test((el.innerText||'').trim()))[0]
    if(opt){
      opt.click()
      await waitFn(200)
      changes.push('数量→1个')
      return true
    }
    countBtn.click()
    await waitFn(150)
    return false
  }
  if(!paidFillOnly&&preset.autoZeroFix) await ensureGenerateCountOne()

  // 6. Video Duration (explicit shot/patch duration or preset duration)
  if(effMediaType==='video'&&effDuration){
    const targetSec=parseInt(effDuration,10)
    const durBtn=[...(getArea()?.querySelectorAll?.('button')||[])]
      .find(b=>presetVisible(b)&&/^\d+s$/i.test((b.innerText||'').trim()))
    if(durBtn&&Number.isFinite(targetSec)&&parseInt(durBtn.innerText,10)!==targetSec){
      durBtn.click()
      await waitFn(250)
      const ok=await adjustDurationPopup(targetSec,waitFn)
      durBtn.click()
      await waitFn(180)
      if(ok) changes.push('时长→'+targetSec+'s')
    }
  }

  if(paidFillOnly){
    return {ok:true,paidFillOnly:true,changes,probe:null}
  }

  async function waitQuoteSettle(surfaceName,maxSteps=10){
    let p=probeZeroCreditCombo(surfaceName,effMediaType)
    for(let step=0;step<maxSteps&&!p.ok&&p.swAvailable&&p.swChecked;step++){
      const busy=(typeof isQuoteCalculating==='function'&&isQuoteCalculating(p.genBtn))||!p.quoteParts?.length
      if(!busy) break
      await waitFn(350)
      if(surfaceName==='generate') await expandGenerateComposer(waitFn)
      p=probeZeroCreditCombo(surfaceName,effMediaType)
    }
    return p
  }

  // 7. Auto-turn ON 0积分畅用 switch & fallback 0-credit combo recovery
  await expandGenerateComposer(waitFn)
  probe=await waitQuoteSettle('generate',10)
  if(preset.autoZeroFix){
    if(probe.swAvailable&&!probe.swChecked){
      probe.sw.click()
      await waitFn(360)
      changes.push('勾选0积分畅用')
      probe=await waitQuoteSettle('generate',10)
    }
    if(!probe.ok){
      // Recovery pass: force known 0-credit model + 720P + 1个 + switch ON
      await expandGenerateComposer(waitFn)
      if(effMediaType==='video'&&!probe.swAvailable){
        await switchGenerateModel([/Seedance\s*2\.0\s*Fast/i,/Seedance\s*2\.0\s*mini/i])
      }
      await adjustGenerateRatioAndRes(null,'720P')
      await ensureGenerateCountOne()
      probe=probeZeroCreditCombo('generate',effMediaType)
      if(probe.swAvailable&&!probe.swChecked){
        probe.sw.click()
        await waitFn(360)
        changes.push('勾选0积分畅用')
      }
      probe=await waitQuoteSettle('generate',10)
    }
  }

  return {ok:probe.ok,changes,probe}
}

// Apply preset & auto-switch to a 0-credit combination on an open Canvas node form (视频 or 图片)
async function ensureCanvasFormPreset(cfg,form,rawPreset,opts={},sleep){
  if(!form) return {ok:false,changes:[]}
  const waitFn=sleep||(ms=>new Promise(r=>setTimeout(r,ms)))
  const preset=normalizePreset(rawPreset)
  const paidFillOnly=!!(opts.paidFillOnly||cfg?.skipZeroCost)
  const effMediaType=['video','image'].includes(opts.mediaType)?opts.mediaType:preset.mediaType
  const effRatio=['16:9','9:16','4:3','3:4','1:1','21:9'].includes(opts.ratio)?opts.ratio:(preset.ratio!=='keep'?preset.ratio:(opts.inheritedRatio||null))
  const effDuration=['4s','5s','6s','7s','8s','10s','12s','15s'].includes(opts.duration)?opts.duration:(preset.duration!=='keep'?preset.duration:null)
  const changes=[]
  const mediaLabel=effMediaType==='image'?'图片':'视频'
  const getForm=()=>document.querySelector?.(`form[aria-label="${mediaLabel}"]`)||
    document.querySelector?.('form[aria-label="视频"],form[aria-label="图片"]')||form

  async function closeExpandedCanvasPopovers(){
    const f=getForm()
    if(!f) return
    const expanded=[...(f.querySelectorAll?.('button[aria-expanded="true"]')||[])].filter(presetVisible)
    for(const btn of expanded){
      btn.click?.()
      await waitFn(140)
    }
  }

  async function switchCanvasModel(candidates){
    await closeExpandedCanvasPopovers()
    const f=getForm()
    const modelBtn=f?.querySelector?.('button[aria-label^="选择模型"]')
    if(!modelBtn||typeof modelBtn.click!=='function') return false
    const prevText=(modelBtn.innerText||'').trim()
    for(let attempt=0;attempt<2;attempt++){
      const btn=getForm()?.querySelector?.('button[aria-label^="选择模型"]')
      if(!btn) return false
      if(attempt===0) btn.click()
      else triggerUserPress(btn)
      let options=[]
      for(let tick=0;tick<4;tick++){
        await waitFn(tick===0?260:150)
        options=[...(document.querySelectorAll?.('[role="listbox"] [role="option"],[role="dialog"] [role="option"],[role="option"]')||[])].filter(presetVisible)
        if(options.some(o=>/Seedance|Seedream|Kling|Wan|Vidu|免积分/i.test((o.getAttribute('aria-label')||'')+' '+(o.innerText||'')))){
          break
        }
      }
      let picked=null
      for(const cand of candidates){
        picked=options.find(o=>cand.test((o.getAttribute('aria-label')||'')+' '+(o.innerText||'')))
        if(picked) break
      }
      if(picked){
        picked.click()
        await waitFn(400)
        const nextText=(getForm()?.querySelector?.('button[aria-label^="选择模型"]')?.innerText||'').trim()
        if(nextText&&nextText!==prevText) changes.push('模型→'+nextText)
        return true
      }
      const btnAfter=getForm()?.querySelector?.('button[aria-label^="选择模型"]')
      if(btnAfter?.getAttribute('aria-expanded')==='true'){
        btnAfter.click()
        await waitFn(160)
      }
    }
    return false
  }

  // 1. Model selection / auto-switch to 0-credit model (skipped in paidFillOnly mode)
  const curModelText=(getForm()?.querySelector?.('button[aria-label^="选择模型"]')?.innerText||'').trim()
  let probe=paidFillOnly?null:probeZeroCreditCombo('canvas',effMediaType)
  if(!paidFillOnly){
    if(effMediaType==='video'){
      if(preset.freeModel==='fast'&&curModelText&&!/Seedance\s*2\.0\s*Fast/i.test(curModelText)){
        await switchCanvasModel([/Seedance\s*2\.0\s*Fast/i])
      }else if(preset.freeModel==='mini'&&curModelText&&!/Seedance\s*2\.0\s*mini/i.test(curModelText)){
        await switchCanvasModel([/Seedance\s*2\.0\s*mini/i])
      }else if((preset.autoZeroFix||preset.freeModel==='auto_free')&&cfg?.jimeng!==false&&!probe.swAvailable){
        await switchCanvasModel([/Seedance\s*2\.0\s*Fast/i,/Seedance\s*2\.0\s*mini/i,/Seedance\s*1\.0\s*Fast/i])
      }
    }else if((preset.autoZeroFix||preset.freeModel==='auto_free')&&cfg?.jimeng!==false&&!probe.swAvailable){
      await switchCanvasModel([/免积分|0积分/i,/Seedream\s*5\.0\s*Lite/i,/Seedream/i])
    }
  }

  // 2. Aspect Ratio, Resolution (720P 免积分), and Count (1个) in Canvas size popup
  async function adjustCanvasSizeOptions(wantedRatio,wantedRes,forceCountOne){
    await closeExpandedCanvasPopovers()
    const f=getForm()
    const sizeBtn=f?.querySelector?.('button[aria-label^="视频尺寸选项"],button[aria-label^="图片尺寸选项"]')
    if(!sizeBtn) return false
    const sizeDesc=(sizeBtn.getAttribute('aria-label')||'')+' '+(sizeBtn.innerText||'')
    const needRatio=!!(wantedRatio&&!sizeDesc.includes(wantedRatio))
    const needRes=!!(wantedRes&&!sizeDesc.toUpperCase().includes(wantedRes.toUpperCase()))
    const needCount=!!(forceCountOne&&/[2-9]\s*个/.test(sizeDesc))
    if(!needRatio&&!needRes&&!needCount) return false

    sizeBtn.click()
    await waitFn(260)
    const getOpts=()=>[...(document.querySelectorAll?.('[role="dialog"] [role="option"],[role="option"]')||[])].filter(presetVisible)
    if(needRatio){
      const rOpt=getOpts().find(el=>el.getAttribute('aria-label')===wantedRatio||(el.innerText||'').trim()===wantedRatio)
      if(rOpt){rOpt.click();await waitFn(180);changes.push('比例→'+wantedRatio)}
    }
    if(needRes){
      const resOpt=getOpts().find(el=>{
        const lbl=((el.getAttribute('aria-label')||'')+' '+(el.innerText||'')).toUpperCase()
        return /\b720P\b/.test(lbl)&&!lbl.includes('480P')
      })
      if(resOpt){resOpt.click();await waitFn(220);changes.push('分辨率→720P')}
    }
    if(needCount){
      const cOpt=getOpts().find(el=>el.getAttribute('aria-label')==='1'||(el.innerText||'').trim()==='1')
      if(cOpt){cOpt.click();await waitFn(180);changes.push('数量→1个')}
    }
    const sizeBtnAfter=getForm()?.querySelector?.('button[aria-label^="视频尺寸选项"],button[aria-label^="图片尺寸选项"]')||sizeBtn
    if(sizeBtnAfter?.getAttribute('aria-expanded')==='true'){
      sizeBtnAfter.click()
      await waitFn(180)
    }
    return true
  }

  const sizeBtnNow=getForm()?.querySelector?.('button[aria-label^="视频尺寸选项"],button[aria-label^="图片尺寸选项"]')
  const sizeTxtNow=(sizeBtnNow?.getAttribute('aria-label')||'')+' '+(sizeBtnNow?.innerText||'')
  const wantedRatio=effRatio
  let wantedRes=(!paidFillOnly&&preset.resolution==='720P')?'720P':null
  if(!paidFillOnly&&!wantedRes&&effMediaType==='video'&&(preset.autoZeroFix||preset.resolution==='auto_free')&&/\b(480P|1080P|2K|4K)\b/i.test(sizeTxtNow)){
    wantedRes='720P'
  }
  await adjustCanvasSizeOptions(wantedRatio,wantedRes,!paidFillOnly&&preset.autoZeroFix)

  // 3. Video Duration on Canvas
  if(effMediaType==='video'&&effDuration){
    await closeExpandedCanvasPopovers()
    const targetSec=parseInt(effDuration,10)
    const durBtn=getForm()?.querySelector?.('button[aria-label^="选择视频生成时长"]')
    if(durBtn&&Number.isFinite(targetSec)&&parseInt(durBtn.innerText||durBtn.getAttribute('aria-label')||'',10)!==targetSec){
      durBtn.click()
      await waitFn(240)
      const ok=await adjustDurationPopup(targetSec,waitFn)
      const durBtnAfter=getForm()?.querySelector?.('button[aria-label^="选择视频生成时长"]')||durBtn
      if(durBtnAfter?.getAttribute('aria-expanded')==='true') durBtnAfter.click()
      await waitFn(180)
      if(ok) changes.push('时长→'+targetSec+'s')
    }
  }

  if(paidFillOnly){
    return {ok:true,paidFillOnly:true,changes,probe:null}
  }

  // 4. Auto-check 0积分畅用 switch & recovery pass
  if(cfg?.jimeng!==false){
    const waitCanvasSwitch=async(maxSteps=6)=>{
      let p=probeZeroCreditCombo('canvas',effMediaType)
      for(let step=0;step<maxSteps&&!p.swAvailable;step++){
        await waitFn(200)
        p=probeZeroCreditCombo('canvas',effMediaType)
      }
      return p
    }
    const waitCanvasSettle=async(maxSteps=10)=>{
      let p=probeZeroCreditCombo('canvas',effMediaType)
      for(let step=0;step<maxSteps&&!p.ok&&p.swAvailable&&p.swChecked;step++){
        const busy=(typeof isQuoteCalculating==='function'&&isQuoteCalculating(p.genBtn))||!p.quoteParts?.length
        if(!busy) break
        await waitFn(350)
        p=probeZeroCreditCombo('canvas',effMediaType)
      }
      return p
    }
    probe=await waitCanvasSwitch(5)
    if(probe.swAvailable&&probe.swChecked) probe=await waitCanvasSettle(10)
    if(preset.autoZeroFix){
      if(probe.swAvailable&&!probe.swChecked){
        probe.sw.click()
        await waitFn(350)
        changes.push('勾选0积分畅用')
        probe=await waitCanvasSettle(10)
      }
      if(!probe.ok){
        if(effMediaType==='video'&&!probe.swAvailable){
          await switchCanvasModel([/Seedance\s*2\.0\s*Fast/i,/Seedance\s*2\.0\s*mini/i])
        }
        await adjustCanvasSizeOptions(null,'720P',true)
        probe=await waitCanvasSwitch(6)
        if(probe.swAvailable&&!probe.swChecked){
          probe.sw.click()
          await waitFn(350)
          changes.push('勾选0积分畅用')
        }
        probe=await waitCanvasSettle(10)
      }
    }
  }

  return {ok:cfg?.jimeng===false?true:probe.ok,changes,probe}
}


// =============================================================================
// LLM Quick-Patch Parser, Material Pool Matcher & Prompt Handoff Template
// Supports structured JSON (raw or fenced), Markdown/key-value patch blocks,
// multi-clip arrays, and raw prompts with @filename / @code / @character / @图1.
// =============================================================================

const PATCH_ALLOWED_DURATIONS=[4,5,6,7,8,10,12,15]

function normalizePatchDuration(raw){
  if(raw==null) return ''
  const s=String(raw).trim().toLowerCase()
  if(!s||s==='keep'||s==='保持'||s==='保持当前'||s==='auto') return ''
  const m=/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds|秒)?$/i.exec(s)
  if(!m) return ''
  const num=Number(m[1])
  if(!Number.isFinite(num)||num<=0||num>20) return ''
  const ceilInt=Math.ceil(num)
  const hit=PATCH_ALLOWED_DURATIONS.find(v=>v>=ceilInt)||PATCH_ALLOWED_DURATIONS[PATCH_ALLOWED_DURATIONS.length-1]
  return hit+'s'
}

function normalizePatchRatio(raw){
  if(raw==null) return ''
  const s=String(raw).trim().replace(/：/g,':')
  const m=/\b(16:9|9:16|4:3|3:4|1:1|21:9)\b/.exec(s)
  return m?m[1]:''
}

function normalizePatchMediaType(raw){
  if(raw==null) return ''
  const s=String(raw).trim().toLowerCase()
  if(/^(?:image|img|pic|picture|图片|生图|静图)$/.test(s)) return 'image'
  if(/^(?:video|vid|视频|生视频)$/.test(s)) return 'video'
  return ''
}

function normalizePatchRefMode(raw){
  if(raw==null) return ''
  const s=String(raw).trim().toLowerCase()
  if(/^(?:omni|all|全能|全能参考)$/.test(s)) return 'omni'
  if(/^(?:first_last|firstlast|first-last|首尾|首尾帧)$/.test(s)) return 'first_last'
  if(/^(?:auto|智能|智能参考)$/.test(s)) return 'auto'
  if(/^(?:keep|保持|保持当前)$/.test(s)) return 'keep'
  return ''
}

function isPositionalMentionToken(token){
  const t=String(token||'').trim()
  if(!t) return true
  return /^(?:图片|图|参考图|素材|视频|音频|image|img|video|vid|audio)\s*\d+$/i.test(t)||
    /^(?:首帧|尾帧|起始帧|结束帧|第一帧|最后一帧|开头帧|结尾帧)$/i.test(t)
}

function extractMentionTokensFromPrompt(prompt){
  const text=String(prompt||'')
  const all=[],named=[],positional=[]
  const seen=new Set()
  const stopRe=/[\s，。；、（）()【】\[\]:："'“”！？!?,;<>《》|｜]/
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(ch!=='@'&&ch!=='＠') continue
    if(i>0&&/[A-Za-z0-9._%+-]/.test(text[i-1])) continue
    let j=i+1
    while(j<text.length&&!stopRe.test(text[j])) j++
    let tok=text.slice(i+1,j).replace(/[.~`·]+$/,'').trim()
    if(!tok) continue
    const key=tok.toLowerCase()
    if(seen.has(key)) continue
    seen.add(key)
    all.push(tok)
    if(isPositionalMentionToken(tok)) positional.push(tok)
    else named.push(tok)
  }
  return {all,named,positional}
}

function inferDurationFromPromptText(prompt){
  const text=String(prompt||'')
  // Look for explicit "时长：4s" / "补4秒" header or timeline markers like 【0-4秒】 / [0-5s]
  let maxEnd=0
  const rangeRe=/[【\[\(（]?\s*(\d+(?:\.\d+)?)\s*[-~—至到]\s*(\d+(?:\.\d+)?)\s*(?:s|sec|秒)\s*[】\]\)）]?/gi
  let m
  while((m=rangeRe.exec(text))!==null){
    const start=Number(m[1]),end=Number(m[2])
    if(Number.isFinite(start)&&Number.isFinite(end)&&end>start&&end<=15){
      if(end>maxEnd) maxEnd=end
    }
  }
  if(maxEnd>0) return normalizePatchDuration(maxEnd)
  const lead=/^\s*(?:补|补拍|补镜|重生成|重新生成)\s*(\d+)\s*(?:s|秒)/i.exec(text)
  if(lead) return normalizePatchDuration(lead[1])
  return ''
}

function normalizeMaterialEntry(item){
  if(!item) return null
  if(typeof item==='string'){
    const cleaned=item.trim().replace(/^(?:[-*•]\s+|\d+[.)、]\s*)/,'').replace(/^[@＠]/,'').trim()
    if(!cleaned) return null
    const base=cleaned.split(/[\\/]/).pop().trim()
    return base?{name:base,raw:cleaned}:null
  }
  if(typeof item==='object'){
    const rawName=String(item.name||item.file||item.filename||item.path||item.id||item.code||'').trim()
    const base=rawName.replace(/^[@＠]/,'').split(/[\\/]/).pop().trim()
    if(item.base64){
      return {
        name:base||'ref.png',
        base64:String(item.base64),
        type:item.type||'image/png',
        lastModified:item.lastModified||Date.now(),
        inline:true
      }
    }
    return base?{name:base,raw:rawName}:null
  }
  return null
}

function normalizeSinglePatchObject(obj,idx=0){
  if(!obj||typeof obj!=='object') return null
  const rawPrompt=String(obj.prompt??obj.text??obj.content??obj.videoPrompt??obj.description??'').trim()
  if(!rawPrompt) return null
  const rawName=String(obj.name??obj.shot??obj.shotName??obj.id??obj.title??obj.clip??'').trim()
  const duration=normalizePatchDuration(obj.duration??obj.seconds??obj.sec??obj['时长']??obj['秒数'])||inferDurationFromPromptText(rawPrompt)
  const ratio=normalizePatchRatio(obj.ratio??obj.aspectRatio??obj['比例']??obj['画幅'])
  const mediaType=normalizePatchMediaType(obj.mediaType??obj.type??obj['类型'])
  const refMode=normalizePatchRefMode(obj.refMode??obj.referenceMode??obj['参考模式'])
  const rawMats=[]
  for(const key of ['materials','refs','references','assets','files','参考图','素材','素材清单']){
    const val=obj[key]
    if(Array.isArray(val)) rawMats.push(...val)
    else if(typeof val==='string'&&val.trim()){
      rawMats.push(...val.split(/[,，、;；|\n]+/))
    }
  }
  const inlineImages=[]
  const materials=[]
  const seenMat=new Set()
  const pushNorm=entry=>{
    const norm=normalizeMaterialEntry(entry)
    if(!norm) return
    if(norm.inline){
      inlineImages.push(norm)
      return
    }
    const k=norm.name.toLowerCase()
    if(!seenMat.has(k)){seenMat.add(k);materials.push(norm.name)}
  }
  if(Array.isArray(obj.images)){
    for(const img of obj.images) pushNorm(img)
  }
  for(const m of rawMats) pushNorm(m)
  const mentions=extractMentionTokensFromPrompt(rawPrompt)
  const defaultName='补镜'+String(idx+1).padStart(2,'0')+(duration?('_'+duration):'')
  return {
    name:rawName||defaultName,
    prompt:rawPrompt,
    duration,
    ratio,
    mediaType,
    refMode,
    materials,
    mentionTokens:mentions.named,
    positionalMentions:mentions.positional,
    inlineImages,
    allowPaidFill:obj.allowPaidFill!==false,
    keepExistingRefs:obj.keepExistingRefs===true
  }
}

function tryParseJsonPayload(text){
  const trimmed=String(text||'').trim()
  if(!trimmed) return null
  const candidates=[]
  const fenceRe=/```(?:json|jsonc|js|javascript)?\s*\n?([\s\S]*?)```/gi
  let fm
  while((fm=fenceRe.exec(trimmed))!==null){
    if(fm[1]?.trim()) candidates.push(fm[1].trim())
  }
  if(trimmed.startsWith('{')||trimmed.startsWith('[')) candidates.push(trimmed)
  const firstObj=trimmed.indexOf('{'),lastObj=trimmed.lastIndexOf('}')
  if(firstObj>=0&&lastObj>firstObj) candidates.push(trimmed.slice(firstObj,lastObj+1))
  const firstArr=trimmed.indexOf('['),lastArr=trimmed.lastIndexOf(']')
  if(firstArr>=0&&lastArr>firstArr) candidates.push(trimmed.slice(firstArr,lastArr+1))

  for(const cand of candidates){
    try{
      const parsed=JSON.parse(cand)
      if(parsed&&typeof parsed==='object') return parsed
    }catch{}
  }
  return null
}

function parseSingleMarkdownPatchBlock(block,idx=0){
  const raw=String(block||'').trim()
  if(!raw) return null
  const lines=raw.split(/\r?\n/)
  let name='',duration='',ratio='',mediaType='',refMode=''
  const materials=[]
  const bodyLines=[]
  let inPromptBody=false
  let inMaterialList=false

  for(let i=0;i<lines.length;i++){
    const line=lines[i]
    const trim=line.trim()
    if(!inPromptBody){
      if(!trim){
        if(bodyLines.length) bodyLines.push('')
        continue
      }
      // Header like 【补镜 S05_补4s】 or ### 补镜1 / S05_补4s
      const headMatch=/^(?:#{1,4}\s*)?(?:【\s*(?:补镜|补拍|重生成|镜头)\s*[:：]?\s*([^】]+?)】|(?:补镜|镜头|名称|标题|shot|name)\s*[:：]\s*(.+))$/i.exec(trim)
      if(headMatch&&!name){
        name=(headMatch[1]||headMatch[2]||'').trim()
        inMaterialList=false
        continue
      }
      const durMatch=/^(?:[-*•]\s*)?(?:时长|秒数|补拍时长|duration)\s*[:：]\s*(.+)$/i.exec(trim)
      if(durMatch){
        const d=normalizePatchDuration(durMatch[1])
        if(d){duration=d;inMaterialList=false;continue}
      }
      const ratioMatch=/^(?:[-*•]\s*)?(?:比例|画幅|画面比例|ratio)\s*[:：]\s*(.+)$/i.exec(trim)
      if(ratioMatch){
        const r=normalizePatchRatio(ratioMatch[1])
        if(r){ratio=r;inMaterialList=false;continue}
      }
      const typeMatch=/^(?:[-*•]\s*)?(?:创作类型|类型|mediaType)\s*[:：]\s*(.+)$/i.exec(trim)
      if(typeMatch){
        const mt=normalizePatchMediaType(typeMatch[1])
        if(mt){mediaType=mt;inMaterialList=false;continue}
      }
      const refModeMatch=/^(?:[-*•]\s*)?(?:参考模式|生成模式|refMode)\s*[:：]\s*(.+)$/i.exec(trim)
      if(refModeMatch){
        const rm=normalizePatchRefMode(refModeMatch[1])
        if(rm){refMode=rm;inMaterialList=false;continue}
      }
      // Explicit materials header line (NOT "参考图绑定：@..." which is part of prompt!)
      const matMatch=/^(?:[-*•]\s*)?(?:参考图清单|素材清单|参考素材|参考图|素材|materials|refs)\s*[:：]\s*(.*)$/i.exec(trim)
      if(matMatch&&!/^参考图绑定/.test(trim)){
        const rest=matMatch[1].trim()
        if(rest){
          for(const seg of rest.split(/[,，、;；|]+/)){
            const n=normalizeMaterialEntry(seg)
            if(n&&!materials.includes(n.name)) materials.push(n.name)
          }
        }
        inMaterialList=true
        continue
      }
      if(inMaterialList&&/^(?:[-*•]|\d+[.)、])\s*\S+/.test(trim)&&!/^(?:提示词|prompt)\s*[:：]/i.test(trim)){
        const cleaned=trim.replace(/^(?:[-*•]|\d+[.)、])\s*/,'').replace(/[（(][^）)]*[）)]\s*$/,'').trim()
        const n=normalizeMaterialEntry(cleaned)
        if(n&&!materials.includes(n.name)) materials.push(n.name)
        continue
      }
      const promptLabel=/^(?:[-*•]\s*)?(?:提示词|视频提示词|补镜提示词|prompt)\s*[:：]\s*(.*)$/i.exec(trim)
      if(promptLabel){
        inPromptBody=true
        inMaterialList=false
        if(promptLabel[1].trim()) bodyLines.push(promptLabel[1].trim())
        continue
      }
      inMaterialList=false
      inPromptBody=true
    }
    bodyLines.push(line)
  }

  const promptText=bodyLines.join('\n').trim()
  if(!promptText) return null
  return normalizeSinglePatchObject({
    name:name||undefined,
    prompt:promptText,
    duration:duration||undefined,
    ratio:ratio||undefined,
    mediaType:mediaType||undefined,
    refMode:refMode||undefined,
    materials
  },idx)
}

function parseLlmPatchInput(input){
  if(input==null) return {ok:false,format:'empty',patches:[],error:'请输入或粘贴大模型生成的补镜内容'}
  if(typeof input==='object'){
    const rawList=Array.isArray(input)
      ?input
      :(Array.isArray(input.patches)?input.patches:(Array.isArray(input.shots)?input.shots:[input]))
    const patches=rawList.map((o,i)=>normalizeSinglePatchObject(o,i)).filter(Boolean)
    return patches.length
      ?{ok:true,format:'object',patches}
      :{ok:false,format:'object',patches:[],error:'补镜数据缺少有效的 prompt 提示词'}
  }
  const text=String(input||'').trim()
  if(!text) return {ok:false,format:'empty',patches:[],error:'请输入或粘贴大模型生成的补镜内容'}

  // 1. Try JSON payload (raw or ```json fenced)
  const jsonObj=tryParseJsonPayload(text)
  if(jsonObj){
    const rawList=Array.isArray(jsonObj)
      ?jsonObj
      :(Array.isArray(jsonObj.patches)?jsonObj.patches:(Array.isArray(jsonObj.shots)?jsonObj.shots:[jsonObj]))
    const patches=rawList.map((o,i)=>normalizeSinglePatchObject(o,i)).filter(Boolean)
    if(patches.length) return {ok:true,format:'json',patches}
  }

  // 2. Try splitting multi-patch markdown blocks (separated by --- or repeated 【补镜 ...】 headers)
  let blocks=[text]
  if(/\n\s*---+\s*\n/.test(text)){
    blocks=text.split(/\n\s*---+\s*\n/).map(s=>s.trim()).filter(Boolean)
  }else{
    const multiHeaderMatches=[...text.matchAll(/(?:^|\n)(?=(?:#{1,4}\s*)?【\s*(?:补镜|补拍|重生成)[^\n】]*】)/g)]
    if(multiHeaderMatches.length>1){
      blocks=[]
      for(let i=0;i<multiHeaderMatches.length;i++){
        const start=multiHeaderMatches[i].index
        const end=i+1<multiHeaderMatches.length?multiHeaderMatches[i+1].index:text.length
        const seg=text.slice(start,end).trim()
        if(seg) blocks.push(seg)
      }
    }
  }

  const patches=blocks.map((b,i)=>parseSingleMarkdownPatchBlock(b,i)).filter(Boolean)
  if(patches.length){
    const hasMeta=patches.some(p=>p.materials.length>0||/^(?:时长|比例|素材|参考图|提示词)\s*[:：]|【\s*(?:补镜|补拍)/m.test(text))
    return {ok:true,format:hasMeta?'markdown':'raw',patches}
  }
  return {ok:false,format:'raw',patches:[],error:'未解析到有效的补镜提示词'}
}

function buildAssetAliasKeys(fileName){
  const raw=String(fileName||'').trim()
  if(!raw) return {exact:'',stem:'',strippedExact:'',strippedStem:'',codes:[],cjkNames:[]}
  const hasExt=/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(raw)
  const stem=hasExt?raw.replace(/\.[^.]+$/,''):raw
  const strippedStem=stem.replace(/^\d{1,2}[-_\s]+/,'')
  const strippedExact=hasExt?(strippedStem+raw.slice(stem.length)):strippedStem
  const codes=[]
  const codeMatch=/^((?:\d{1,2}[-_])?([A-Za-z]{2,8}\d+[A-Za-z0-9]*))(?=[-_.\s\u4e00-\u9fa5]|$)/.exec(stem)
  if(codeMatch){
    codes.push(codeMatch[1].toLowerCase())
    if(codeMatch[2]&&codeMatch[2].toLowerCase()!==codeMatch[1].toLowerCase()){
      codes.push(codeMatch[2].toLowerCase())
    }
  }
  const cjkNames=[]
  // e.g. 02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图 -> segment "舒影"
  const afterCode=codeMatch?stem.slice(codeMatch[0].length).replace(/^[-_\s]+/,''):strippedStem
  const firstSeg=afterCode.split(/[-_\s]+/)[0]||''
  if(/^[\u4e00-\u9fa5]{2,8}$/.test(firstSeg)) cjkNames.push(firstSeg.toLowerCase())
  return {
    exact:raw.toLowerCase(),
    stem:stem.toLowerCase(),
    strippedExact:strippedExact.toLowerCase(),
    strippedStem:strippedStem.toLowerCase(),
    codes,
    cjkNames
  }
}

function matchPatchMaterials(patch,poolEntries=[],manualFiles=[]){
  const p=patch||{}
  if(p.keepExistingRefs&&!(p.materials?.length)&&!(p.inlineImages?.length)&&!(manualFiles?.length)){
    return {matched:[],missing:[],overLimit:false,positionalOnly:false}
  }
  // Build deduplicated candidate list in priority order: manual > library > batch
  const candidates=[]
  const seenKey=new Set()
  const addCandidate=(entry,priority)=>{
    if(!entry||!entry.name) return
    const key=String(entry.key||(entry.source+':'+(entry.relPath||entry.shotName||'')+':'+entry.name)).toLowerCase()
    if(seenKey.has(key)) return
    seenKey.add(key)
    candidates.push({...entry,priority,aliases:buildAssetAliasKeys(entry.name)})
  }
  for(let i=0;i<(manualFiles||[]).length;i++){
    const f=manualFiles[i]
    if(f?.name) addCandidate({key:'manual:'+i+':'+f.name,name:f.name,source:'manual',file:f},0)
  }
  for(const e of (poolEntries||[])){
    addCandidate(e,e.source==='library'?1:2)
  }

  // Count distinct filenames for short-code / CJK-name uniqueness checks
  const codeFiles=new Map(),cjkFiles=new Map()
  for(const c of candidates){
    const fnLower=c.aliases.exact
    for(const code of c.aliases.codes){
      if(!codeFiles.has(code)) codeFiles.set(code,new Set())
      codeFiles.get(code).add(fnLower)
    }
    for(const nm of c.aliases.cjkNames){
      if(!cjkFiles.has(nm)) cjkFiles.set(nm,new Set())
      cjkFiles.get(nm).add(fnLower)
    }
  }

  function findBestCandidate(rawQuery){
    const q=String(rawQuery||'').trim().replace(/^[@＠]/,'').split(/[\\/]/).pop().trim()
    if(!q) return null
    const ql=q.toLowerCase()
    const qHasExt=/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(ql)
    const qStem=qHasExt?ql.replace(/\.[^.]+$/,''):ql
    const qStripped=qStem.replace(/^\d{1,2}[-_\s]+/,'')

    // Tier 1: exact filename match
    let hit=candidates.find(c=>c.aliases.exact===ql)
    if(hit) return hit
    // Tier 2: exact stem match
    hit=candidates.find(c=>c.aliases.stem===qStem)
    if(hit) return hit
    // Tier 3: numeric-prefix-stripped filename/stem match (handles 01_ENV07 vs ENV07 or 02_ENV07)
    if(qStripped.length>=3){
      hit=candidates.find(c=>c.aliases.strippedExact===ql||c.aliases.strippedStem===qStripped)
      if(hit) return hit
    }
    // Tier 4: unique asset code match (e.g. CH05, ENV07, CH01C, 01_ENV07)
    if(codeFiles.get(qStem)?.size===1){
      hit=candidates.find(c=>c.aliases.codes.includes(qStem))
      if(hit) return hit
    }
    // Tier 5: unique CJK character/entity segment match (e.g. 舒影, 沈今禾)
    if(cjkFiles.get(qStem)?.size===1){
      hit=candidates.find(c=>c.aliases.cjkNames.includes(qStem))
      if(hit) return hit
    }
    // Tier 6: unique substring match on stem for >= 3 chars (never ambiguous)
    if(qStripped.length>=3){
      const subHits=candidates.filter(c=>c.aliases.stem.includes(qStripped))
      const distinctNames=new Set(subHits.map(c=>c.aliases.exact))
      if(distinctNames.size===1) return subHits[0]
    }
    return null
  }

  const matched=[]
  const missing=[]
  const usedNames=new Set()
  const addMatched=(entry,matchedBy)=>{
    const k=entry.name.toLowerCase()
    if(usedNames.has(k)) return
    usedNames.add(k)
    matched.push({...entry,matchedBy})
  }

  // 1. Inline images passed directly by an AI Agent (always first, in exact order)
  for(const img of (p.inlineImages||[])){
    addMatched({
      key:'inline:'+img.name,
      name:img.name,
      source:'agent',
      base64:img.base64,
      type:img.type||'image/png',
      lastModified:img.lastModified||Date.now()
    },'inline')
  }

  // 2. Requested names: explicit materials list + @named tokens in prompt order
  const requested=[]
  const seenReq=new Set()
  for(const tok of [...(p.materials||[]),...(p.mentionTokens||[])]){
    const clean=String(tok||'').trim().replace(/^[@＠]/,'')
    if(!clean||isPositionalMentionToken(clean)) continue
    const k=clean.toLowerCase()
    if(seenReq.has(k)) continue
    seenReq.add(k)
    requested.push(clean)
  }

  for(const req of requested){
    // Already satisfied by an inline agent image?
    const inlineHit=matched.find(m=>{
      const al=buildAssetAliasKeys(m.name)
      const ql=req.toLowerCase()
      const qs=ql.replace(/\.(png|jpe?g|webp|avif|gif|bmp)$/i,'')
      return al.exact===ql||al.stem===qs||al.strippedStem===qs.replace(/^\d{1,2}[-_\s]+/,'')||al.codes.includes(qs)||al.cjkNames.includes(qs)
    })
    if(inlineHit) continue
    const found=findBestCandidate(req)
    if(found) addMatched(found,req)
    else missing.push(req)
  }

  // 3. Append any manually picked/dropped files not yet included (essential for @图1/@图片2 or raw drops!)
  for(let i=0;i<(manualFiles||[]).length;i++){
    const f=manualFiles[i]
    if(f?.name) addMatched({key:'manual:'+i+':'+f.name,name:f.name,source:'manual',file:f},'manual')
  }

  return {
    matched,
    missing,
    overLimit:matched.length>12,
    positionalOnly:requested.length===0&&(p.positionalMentions?.length||0)>0
  }
}

function buildLlmPatchPromptTemplate(availableNames=[],surface='generate'){
  const sampleNames=(availableNames||[]).slice(0,40)
  const assetSection=sampleNames.length
    ?('\n当前可用参考素材文件名（请严格从以下文件名中挑选填入 materials 并在 prompt 中用 @文件名 引用）：\n'+sampleNames.map(n=>'- '+n).join('\n'))
    :'\n（请把本次需要上传的参考图文件名填入 materials，并在 prompt 中直接用 @文件名 引用）'
  return [
    '请把需要补拍/重新生成的几秒视频，直接按下面 JSON 格式输出给我（我将直接粘贴进即梦「镜队 · 补镜速填」插件，自动上传素材并把 @ 转为真实素材图引用）：',
    '```json',
    '{',
    '  "name": "S05_补4s",',
    '  "duration": "4s",',
    '  "ratio": "9:16",',
    '  "materials": ["01_ENV07-场景图.png", "02_CH01C-角色图.png"],',
    '  "prompt": "参考图绑定：@01_ENV07-场景图.png（主场景）；@02_CH01C-角色图.png（角色）\\n【0-4秒】这里写具体镜头动作、神态、运镜与光影衔接..."',
    '}',
    '```',
    '要求：',
    '1. duration 仅填 4s / 5s / 6s / 7s / 8s / 10s / 12s / 15s；如果一次要补多段，请输出 JSON 数组 `[...]`。',
    '2. prompt 中引用素材统一写成 `@文件名.png`（或 `@图1`），插件会自动匹配本地素材库上传并转为即梦真实 `@素材图` 标签。',
    surface==='canvas'?'3. 如需画布首尾帧，请加 `"refMode": "first_last"` 且 materials 按 [首帧, 尾帧] 排列。':'3. 多参考图默认走全能参考（最多 12 张），仅需填写需要用到的素材。',
    assetSection
  ].filter(Boolean).join('\n')
}
