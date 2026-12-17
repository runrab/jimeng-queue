import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'

const read=name=>fs.readFileSync(new URL('../extension/'+name+'.js',import.meta.url),'utf8')
let cost=[],enabled=true,clicks=0,pctBadges=[],genCards=[]
const el={getClientRects:()=>[1],matches:()=>false,getAttribute:()=>'生成',innerText:'生成'}
const btn={...el,click(){clicks++}}
const sw={...el,parentElement:{innerText:'0积分畅用'},getAttribute:k=>k==='aria-checked'?String(enabled):''}
const document={
  body:{innerText:''},
  querySelector:()=>null,
  querySelectorAll:s=>{
    if(s==='btn') return [btn]
    if(s==='txt') return [{...el,value:'hello'}]
    if(s.includes('role=switch')) return [sw]
    if(s.includes('progress-badge')) return pctBadges
    if(s.includes('data-ccfmp-content-type="generating"')) return genCards
    return []
  }
}
const ctx=vm.createContext({
  URLSearchParams,AbortController,Date,Math,Error,Number,String,Set,WeakMap,
  performance:{now:()=>100},
  document,
  location:{origin:'https://jimeng.jianying.com',pathname:'/ai-tool/generate',search:'?workspace=26295593064716'},
  getComputedStyle:()=>({visibility:'visible',display:'block',opacity:'1'})
})
vm.runInContext(read('guard')+'\n'+read('page'),ctx)
ctx.readQuote=()=>cost

const baseCfg={
  origin:'https://jimeng.jianying.com',
  pathname:'/ai-tool/generate',
  scope:'26295593064716',
  route:'/ai-tool/generate?type=video&workspace=26295593064716',
  jimeng:true,text:'txt',submit:'btn',result:'video'
}
const submit=()=>ctx.page('submit',baseCfg,'hello')

// 1. Zero-cost checks (works even when ?type=video was stripped from location.search!)
for(const text of ['','165','0积分畅用','0.1','0 165','10积分','0/1','-0','免费']){
  cost=[{text}]
  assert.ok(submit().error,text)
}
cost=[{text:'0',struck:true},{text:'165'}]
assert.ok(submit().error)
cost=[{text:'0'},{text:'165',struck:true}]
enabled=false
assert.ok(submit().error)
enabled=true

// 2. Occupied checks: queued text AND 1%–99% percentage badge / generating card
for(const text of ['等待提交中','0 / 1 生成中...','取消生成','排队中']){
  document.body.innerText=text
  assert.equal(submit(),false)
}
document.body.innerText=''
pctBadges=[{...el,innerText:'9%'}]
assert.equal(ctx.page('occupied',baseCfg),true)
assert.equal(submit(),false)
pctBadges=[]
genCards=[{...el,innerText:''}]
assert.equal(ctx.page('occupied',baseCfg),true)
genCards=[]
assert.equal(ctx.page('occupied',baseCfg),false)
assert.equal(clicks,0)
const subRes=submit()
assert.ok(subRes.old,subRes.error)
assert.equal(clicks,1)
console.log('PASS: zero-cost guard, ?workspace without type=video route, and 9% generating badge detection')

// 3. Preflight zero-cost checks on check/remove/upload/write
const cfg={...baseCfg,remove:'remove',upload:'upload'}
for(const [parts,on] of [[[],true],[[{text:'165'}],true],[[{text:'0'}],false]]){
  cost=parts
  enabled=on
  for(const op of ['check','remove','upload','write']){
    assert.match(ctx.page(op,cfg,[]).error,/积分/)
  }
}
enabled=true
let sent=0
ctx.DataTransfer=class {
  files=[];dataMap=new Map()
  items={add:f=>this.files.push(f)}
  setData(k,v){this.dataMap.set(k,v)}
}
ctx.Event=class {}
ctx.ClipboardEvent=class {constructor(_,options){this.clipboardData=options.clipboardData}}
const input={...el,matches:()=>true,multiple:true,dispatchEvent(){sent++}}
const target={...el,value:'hello',matches:()=>true,focus(){cost=[{text:'165'}]},dispatchEvent(){sent++}}
const baseQuery=document.querySelectorAll
let paste=false
document.querySelectorAll=s=>s==='upload'&&!paste?[input]:s==='txt'?[target]:baseQuery(s)
cost=[{text:'0'}]
assert.equal(ctx.page('check',cfg,1),true)
cost=[{text:'165'}]
assert.match(ctx.page('upload',cfg,[{}]).error,/积分/)
assert.equal(input.files,undefined)
paste=true
cost=[{text:'0'}]
assert.match(ctx.page('upload',cfg,[{}]).error,/积分/)
assert.equal(sent,0)
paste=false
cost=[{text:'0'}]
assert.equal(ctx.page('upload',cfg,[{name:'a.png',size:1,lastModified:1}]),1)
assert.equal(sent,2)
console.log('PASS: preflight, file upload, paste focus price change')

// 4. Direct/Agent submit token support (still enforces 0-credit!)
const directBtn={disabled:false}
const tok=ctx.createDirectSubmit(directBtn)
assert.ok(tok?.direct)
assert.equal(ctx.isManualClick(tok,directBtn),true)
assert.equal(ctx.isCurrentManualClick(tok,false),true)
assert.equal(ctx.isCurrentManualClick(tok,true),true)
assert.equal(ctx.isCurrentManualClick(tok,false),false)
console.log('PASS: agent direct submit token lifecycle')

// 5. Tiptap ProseMirror new placeholder (without @ character in innerText) + 2-pass cleanup
target.focus=()=>{}
target.isConnected=true
target.contains=()=>false
target.isContentEditable=true
// Simulate Tiptap empty state where @ is an SVG button so innerText has no '@' after '使用'
target.innerText='使用\n快速调用参考内容，例如：@图片1 模仿 @视频1 的动作，音色参考 @音频1'
target.querySelector=s=>s.includes('document-placeholder-widget')?{}:null
target.cloneNode=()=>({
  querySelectorAll:()=>[{remove(){}}],
  innerText:'',textContent:''
})
assert.match(ctx.page('draft',cfg).error,/提示词为空/)

let refs=3
const clearAllBtn={
  ...el,
  tagName:'BUTTON',
  innerText:'清空全部素材',
  getAttribute:()=>null,
  contains:()=>false,
  closest:s=>s==='button,[role=button]'?clearAllBtn:null,
  querySelector:()=>null,
  click(){refs=0}
}
const area={
  contains:t=>t===target||t===clearAllBtn,
  querySelector:()=>null,
  querySelectorAll:s=>{
    if(s.includes('button,[role=button]')) return refs?[clearAllBtn]:[]
    if(s.includes('remove')||s.includes('预览')) return Array(refs).fill({...el,getAttribute:()=>'移除 · 参考内容'})
    return []
  }
}
target.closest=s=>s==='[aria-label="生成"]'?area:null
ctx.getSelection=()=>({removeAllRanges(){},addRange(){}})
document.createRange=()=>({selectNodeContents(){},collapse(){}})
document.execCommand=cmd=>{
  if(cmd==='delete'){
    target.innerText='使用\n快速调用参考内容，例如：@图片1 模仿 @视频1 的动作，音色参考 @音频1'
    return true
  }
  return true
}
// Write a real prompt first
target.querySelector=()=>null
target.innerText='【视频 6】测试提示词'
cfg.expected=3
cfg.transferred=3
cost=[{text:'0'}]
document.body.innerText=''
const submitted=ctx.page('submit',cfg,'【视频 6】测试提示词')
assert.ok(submitted.draft,submitted.error)
// When delete runs, Tiptap mounts placeholder widget without '@'
document.execCommand=cmd=>{
  assert.equal(cmd,'delete')
  target.innerText='使用\n快速调用参考内容，例如：@图片1 模仿 @视频1 的动作，音色参考 @音频1'
  target.querySelector=s=>s.includes('document-placeholder-widget')?{}:null
  return true
}
document.body.innerText='等待提交中 生成队列拥挤'
assert.equal(ctx.page('cleanup',cfg,{draft:submitted.draft,complete:false}),'settle') // cleared text
assert.equal(ctx.page('cleanup',cfg,{draft:submitted.draft,complete:false}),'more')   // clicked 清空全部素材!
assert.equal(refs,0)
console.log('PASS: Tiptap @-icon placeholder recognized as empty and bulk reference cleanup triggered')

// 6. Poll ignores loading animation <video>, deduplicates oldKeys, and uses 80-char prefix
document.body.innerText=''
const shared24='【视频8】参考图绑定：@01_ENV14-舒家阴'
const promptA=shared24+'雨午后新中式客厅空镜.png；角色A动作描述完整第一镜内容超过八十个字符确保唯一匹配A'
const promptB=shared24+'雨午后新中式客厅空镜.png；角色B完全不同动作描述第二镜内容超过八十个字符确保唯一匹配B'
const makeVideoCard=(key,prompt,src,loading=false)=>{
  const card={
    dataset:{generatedRecordKey:key},
    innerText:prompt,
    parentElement:document.body,
    matches:s=>s.includes('data-generated-record-key'),
    querySelector:()=>null,
    querySelectorAll:()=>[vid]
  }
  const vid={
    currentSrc:src,src,
    parentElement:card,
    hasAttribute:k=>loading&&k==='data-generate-handoff-ignore',
    matches:()=>loading,
    closest:s=>s.includes('data-generated-record-key')?card:(loading?{}:null)
  }
  return {card,vid}
}
const oldCard=makeVideoCard('key-old',promptB,'https://v9-artist.vlabvod.com/x/y/video/tos/cn/tos-cn-v-148450/oOldVideoKey1234567890/?dy_q=1')
const loadingCard=makeVideoCard('key-loading',promptB,'https://lf3-lv-buz.vlabstatic.com/obj/image-lvweb-buz/ies/dreamina/web/jimeng/static/media/record-loading-animation-v1.mp4',true)
const samePrefixOtherCard=makeVideoCard('key-a',promptA,'https://v9-artist.vlabvod.com/x/y/video/tos/cn/tos-cn-v-148450/oOtherShotKey1234567890/?dy_q=2')
const freshCard=makeVideoCard('key-b',promptB,'https://v6-artist.vlabvod.com/x/y/video/tos/cn/tos-cn-v-148450/oFreshShotKey1234567890/?dy_q=3')

document.querySelectorAll=s=>{
  if(s==='video') return [oldCard.vid,loadingCard.vid,samePrefixOtherCard.vid,freshCard.vid]
  if(s.includes('record-header')) return [{innerText:promptA},{innerText:promptB}]
  return baseQuery(s)
}
const matches=ctx.page('poll',cfg,{prompt:promptB,oldKeys:['key-old']})
assert.deepEqual([...matches],['key-b:oFreshShotKey1234567890'])
console.log('PASS: poll filters loading animation video, ignores remounted oldKeys, and disambiguates identical 24-char prefixes via 80-char match')

// 7. probeShot works even while occupied() === true, supports fileNames + promptLength fallback, and rejects generic 01.png false positives
document.body.innerText='等待提交中 生成队列拥挤'
const archivedCard=makeVideoCard(
  'key-s26',
  '【视频 2】 参考图绑定：@01_ENV24-段氏集团现代轻奢总裁办公室空镜.png；@02_CH03-段淮-港城二公子-四视图.png 场景描述：完整出片',
  'https://v6-artist.vlabvod.com/x/y/video/tos/cn/tos-cn-v-148450/oArchivedS26Key1234567890/?dy_q=9'
)
const activeCard={
  dataset:{generatedRecordKey:'key-s32'},
  innerText:'【视频 3】 参考图绑定：@01_ENV25-京北中央剧院西门空镜.png 等待提交中 取消生成',
  parentElement:document.body,
  matches:s=>s.includes('data-generated-record-key'),
  querySelector:s=>s.includes('cancel-queue')?{innerText:'等待提交中',matches:()=>true,getBoundingClientRect:()=>({width:80,height:24})}:null,
  querySelectorAll:()=>[]
}
document.querySelectorAll=s=>{
  if(s==='[data-generated-record-key]') return [archivedCard.card,activeCard]
  if(s==='video') return [archivedCard.vid]
  return baseQuery(s)
}
const byFiles=ctx.page('probeShot',cfg,{
  prompt:'',
  fileNames:['01_ENV24-段氏集团现代轻奢总裁办公室空镜.png','02_CH03-段淮-港城二公子-四视图.png'],
  promptLength:78
})
assert.equal(byFiles.state,'ready')
assert.equal(byFiles.matchedBy,'fileNames')
assert.equal(byFiles.pageOccupied,true)
assert.deepEqual([...byFiles.mediaIds],['key-s26:oArchivedS26Key1234567890'])
const genericRejected=ctx.page('probeShot',cfg,{prompt:'',fileNames:['01.png','02.png'],promptLength:78})
assert.equal(genericRejected.state,'not_found')
const activeProbe=ctx.page('probeShot',cfg,{prompt:'',fileNames:['01_ENV25-京北中央剧院西门空镜.png'],promptLength:48})
assert.equal(activeProbe.state,'generating')
console.log('PASS: probeShot reconciles ready & generating cards while page is occupied and safely falls back to descriptive fileNames')

// 8. Collapsed composer toolbar (collapsed-submit-button + opacity:0 ancestor) & transient page error toast during poll
document.body.innerText=''
let editorFocused=false
const collapsedBtn={
  ...el,
  className:'lv-btn submit-button-Zt7UOy collapsed-submit-button-AWJ29W',
  click(){clicks++}
}
const hiddenToolbar={style:{opacity:'0'}}
const realSubmitBtn={
  ...el,
  className:'lv-btn submit-button-Zt7UOy submit-button-gLfIe7',
  parentElement:hiddenToolbar,
  click(){clicks++}
}
ctx.getComputedStyle=node=>({
  visibility:'visible',
  display:'block',
  opacity:node?.style?.opacity??'1'
})
document.querySelectorAll=s=>{
  if(s==='btn') return [collapsedBtn,realSubmitBtn]
  if(s==='txt') return [{...el,value:'hello',focus(){editorFocused=true},click(){}}]
  if(s==='[role="alert"][data-type="error"]') return [{...el,innerText:'网络开小差了'}]
  if(s==='video') return [freshCard.vid]
  return baseQuery(s)
}
// While toolbar has opacity:0 and only collapsedBtn is visible, check auto-focuses editor and signals expansion needed
const collapsedCheck=ctx.page('check',{...cfg,error:'[role="alert"][data-type="error"]'},0)
assert.match(collapsedCheck.error,/输入栏已折叠/)
assert.equal(editorFocused,true)
// Read-only poll MUST NOT crash even when a transient error toast is visible AND toolbar is collapsed!
const pollDuringToast=ctx.page('poll',{...cfg,error:'[role="alert"][data-type="error"]'},{prompt:promptB,oldKeys:[]})
assert.deepEqual([...pollDuringToast],['key-b:oFreshShotKey1234567890'])
// Once toolbar expands (opacity:1), even if collapsedBtn is still mid-transition visible, realSubmitBtn is uniquely selected!
hiddenToolbar.style.opacity='1'
cost=[{text:'0'}]
const expandedQuote=ctx.page('quote',baseCfg,'hello')
assert.equal(expandedQuote,true)
console.log('PASS: collapsed composer auto-expands, transition dual-button disambiguates, and poll ignores transient error toasts')

// 9. Jimeng 2026 reference clearing:
//    (a) wrapper <div class="header-actions"> around disabled <button class="clear-button lv-btn-disabled" disabled>清空全部素材</button>
//        must NOT fool references() into empty:false or click a dead wrapper div!
//    (b) unhovered remove buttons (.action-BECmQs) with CSS opacity:0 MUST still be clicked directly and cleared to 0!
let liveRefCount=2
const disabledClearBtn={
  ...el,
  tagName:'BUTTON',
  disabled:true,
  className:'lv-btn lv-btn-disabled clear-button-Rz78x8',
  innerText:'清空全部素材',
  getAttribute:()=>null,
  contains:()=>false,
  closest:s=>s.includes('button')?disabledClearBtn:null,
  querySelector:()=>null,
  click(){throw Error('must never click disabled clear button')}
}
const headerActionsDiv={
  ...el,
  tagName:'DIV',
  className:'header-actions-ORK2tm',
  innerText:'清空全部素材',
  getAttribute:()=>null,
  contains:t=>t===disabledClearBtn,
  closest:()=>null,
  querySelector:s=>/button|:disabled|lv-btn-disabled/.test(s)?disabledClearBtn:null,
  click(){throw Error('must never click header-actions wrapper div')}
}
const makeHoverHiddenRemoveBtn=()=>({
  ...el,
  tagName:'BUTTON',
  className:'action-BECmQs',
  style:{opacity:'0'}, // CSS hover-only opacity:0!
  disabled:false,
  getAttribute:k=>k==='aria-label'?'移除 · 参考内容':null,
  matches:()=>false,
  click(){liveRefCount=Math.max(0,liveRefCount-1)}
})
const stackedArea={
  contains:t=>t!==null&&t!==target,
  querySelector:()=>null,
  querySelectorAll:s=>{
    if(s.includes('button,[role=button]')) return [headerActionsDiv,disabledClearBtn]
    if(s.includes('移除')||s.includes('remove')) return Array.from({length:liveRefCount},makeHoverHiddenRemoveBtn)
    return []
  }
}
const editorWithMention={
  ...el,
  isContentEditable:true,
  innerText:'参考 @图片1 @图片2 生成镜头',
  focus(){},
  blur(){},
  contains:()=>false,
  closest:s=>s==='[aria-label="生成"]'?stackedArea:null,
  matches:()=>true,
  querySelector:()=>null
}
document.querySelectorAll=s=>{
  if(s==='btn') return [realSubmitBtn]
  if(s==='txt') return [editorWithMention]
  return baseQuery(s)
}
const stepObj={removed:0}
assert.equal(ctx.page('remove',cfg,stepObj),'more') // clicked 1st opacity:0 remove button!
assert.equal(liveRefCount,1)
assert.equal(ctx.page('remove',cfg,stepObj),'more') // clicked 2nd opacity:0 remove button!
assert.equal(liveRefCount,0)
assert.equal(ctx.page('remove',cfg,stepObj),'empty') // wrapper div around disabled clear button recognized as empty!
const diagEmpty=ctx.page('diagnose',cfg)
assert.equal(diagEmpty.references.empty,true)
console.log('PASS: hover-hidden (opacity:0) remove buttons clear all images and disabled 清空全部素材 wrapper div no longer blocks empty detection')

// 10. Jimeng 2026 collapsed fan stack:
//     - data-index="2" upload slot (<div class="reference-item-se7IKP"><div class="reference-upload-Jp_yFQ">) must NOT count as a leftover image or be clicked!
//     - Exiting item (.reference-item-exit) remove button must be ignored!
//     - Hovering .reference-group-hover-trigger opens expanded panel with「清空全部素材」and wipes all 8 images cleanly!
let stackCount=8,panelExpanded=false,uploadSlotClicked=false
const uploadInner={matches:s=>/reference-upload|参考内容/.test(s),getAttribute:k=>k==='aria-label'?'参考内容':null}
const uploadSlotItem={
  ...el,
  className:'reference-item-se7IKP',
  matches:s=>/reference-item/.test(s),
  querySelector:s=>/reference-upload|参考内容/.test(s)?uploadInner:null,
  click(){uploadSlotClicked=true}
}
const exitingRemoveBtn={
  ...el,
  tagName:'BUTTON',
  className:'action-BECmQs',
  getAttribute:k=>k==='data-native-reference-action'?'remove':k==='aria-label'?'移除 · 参考内容':null,
  closest:s=>/reference-item-exit/.test(s)?{}:null,
  matches:()=>false,
  click(){throw Error('must never click remove button inside .reference-item-exit')}
}
const hoverTriggerEl={
  ...el,
  tagName:'DIV',
  className:'reference-group-hover-trigger-heVtNl',
  parentElement:null,
  getBoundingClientRect:()=>({left:580,top:670,width:64,height:92}),
  dispatchEvent(ev){
    if(ev.type==='mouseenter'||ev.type==='mouseover') panelExpanded=true
  }
}
const bulkClearExpandedBtn={
  ...el,
  tagName:'BUTTON',
  disabled:false,
  className:'lv-btn clear-button-Rz78x8',
  innerText:'清空全部素材',
  getAttribute:()=>null,
  contains:()=>false,
  closest:s=>s==='button,[role=button]'?bulkClearExpandedBtn:null,
  querySelector:()=>null,
  click(){stackCount=0;panelExpanded=false}
}
const fanRefRoot={
  get className(){return 'references-mOMbyk'+(panelExpanded?' panel-visible-abc':'')},
  querySelector:s=>s.includes('reference-group-hover-trigger')?hoverTriggerEl:null
}
const makeActiveItem=()=>({
  ...el,
  className:'reference-item-se7IKP',
  matches:()=>false,
  querySelector:s=>/img|预览|remove/.test(s)?{}:null
})
const fanArea={
  contains:t=>t!==null&&t!==editorWithMention,
  querySelector(s){
    if(s.includes('data-content-generator-references')) return fanRefRoot
    if(s.includes('reference-group-hover-trigger')) return hoverTriggerEl
    return null
  },
  querySelectorAll(s){
    if(s.includes('button,[role=button]')) return panelExpanded?[bulkClearExpandedBtn]:[]
    if(s.includes('data-native-reference-action')||s.includes('移除')||s.includes('remove')){
      const liveBtns=stackCount>0?[{
        ...el,tagName:'BUTTON',className:'action-BECmQs',style:{opacity:'0'},disabled:false,
        getAttribute:k=>k==='data-native-reference-action'?'remove':k==='aria-label'?'移除 · 参考内容':null,
        closest:()=>null,matches:()=>false,click(){stackCount=Math.max(0,stackCount-1)}
      }]:[]
      return [exitingRemoveBtn,...liveBtns]
    }
    if(s.includes('reference-item-')){
      const items=Array.from({length:Math.min(2,stackCount)},makeActiveItem)
      items.push(uploadSlotItem) // Upload slot is ALWAYS mounted even at stackCount === 0!
      return items
    }
    if(s.includes('预览')){
      return Array.from({length:Math.min(2,stackCount)},()=>({...el,closest:()=>null,getAttribute:()=>'预览'}))
    }
    if(s==='img'){
      return Array.from({length:Math.min(2,stackCount)},()=>({...el,closest:()=>null,src:'blob:https://jimeng.jianying.com/x',getBoundingClientRect:()=>({width:56,height:70})}))
    }
    return []
  }
}
editorWithMention.closest=s=>s==='[aria-label="生成"]'?fanArea:null
ctx.MouseEvent=class{constructor(t,o={}){this.type=t;Object.assign(this,o)}}
ctx.PointerEvent=class{constructor(t,o={}){this.type=t;Object.assign(this,o)}}
ctx.window={}

const diagFan=ctx.page('diagnose',cfg)
assert.equal(diagFan.references.hasHoverTrigger,true)
assert.equal(diagFan.references.hasExpandButton,true)
assert.equal(diagFan.references.removes,1,'exiting remove button must be excluded')
assert.equal(diagFan.references.refItems,2,'upload slot item must be excluded from refItems')

const fanStep={removed:0}
assert.equal(ctx.page('remove',cfg,fanStep),'more') // hovers reference-group-hover-trigger -> expands panel!
assert.equal(panelExpanded,true)
assert.equal(ctx.page('remove',cfg,fanStep),'more') // clicks 清空全部素材 -> wipes all 8!
assert.equal(stackCount,0)
assert.equal(ctx.page('remove',cfg,fanStep),'more') // bulkWait tick 1
assert.equal(ctx.page('remove',cfg,fanStep),'more') // bulkWait tick 2
assert.equal(ctx.page('remove',cfg,fanStep),'empty') // 0 images + uploadSlotItem still mounted -> recognized as EMPTY!
assert.equal(uploadSlotClicked,false,'must NEVER click the + upload tile during clearing')
console.log('PASS: collapsed 2026 fan stack opens via reference-group-hover-trigger, ignores .reference-item-exit & + upload tile, and empties cleanly')
