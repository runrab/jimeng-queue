import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// =============================================================================
// Part 1: Unit tests for parseLlmPatchInput, matchPatchMaterials, scanAssetLibrary
// =============================================================================
const unitCtx=vm.createContext({
  console,Date,Math,Error,Set,Map,RegExp,Array,Object,Number,String,JSON,Promise
})
vm.runInContext(read('folder.js')+'\n'+read('preset.js'),unitCtx)

// 1a. Fenced JSON wrapped in LLM prose (DeepSeek / Claude style)
const llmProseJson=`好的，这是帮你重写好的 4 秒补拍镜头，直接粘贴进插件即可：
\`\`\`json
{
  "name": "S05_补4s",
  "duration": "4秒",
  "ratio": "9：16",
  "materials": [
    "01_ENV07-京北中央剧院后台明亮化妆间空镜.png",
    "CH01C",
    "CH05"
  ],
  "prompt": "参考图绑定：@01_ENV07-京北中央剧院后台明亮化妆间空镜.png（主场景）；@舒影（人物1）；@CH05（人物2）\\n【0-4秒】舒影微微抬头看向镜子，沈今禾端着温水走入画面轻声安抚。"
}
\`\`\`
微调一下运镜就可以生成啦！`

const pJson=unitCtx.parseLlmPatchInput(llmProseJson)
assert.equal(pJson.ok,true)
assert.equal(pJson.format,'json')
assert.equal(pJson.patches.length,1)
assert.equal(pJson.patches[0].name,'S05_补4s')
assert.equal(pJson.patches[0].duration,'4s')
assert.equal(pJson.patches[0].ratio,'9:16')
assert.deepEqual(Array.from(pJson.patches[0].materials),[
  '01_ENV07-京北中央剧院后台明亮化妆间空镜.png',
  'CH01C',
  'CH05'
])
assert.ok(pJson.patches[0].prompt.includes('@舒影'))

// 1b. Structured Markdown / Key-Value multi-clip block (preserving 参考图绑定 line!)
const llmMdMulti=`【补镜 S05_补4s】
时长：4s
比例：9:16
素材：01_ENV07-京北中央剧院后台明亮化妆间空镜.png、02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png
提示词：
参考图绑定：@01_ENV07-京北中央剧院后台明亮化妆间空镜.png；@舒影
【0-4秒】舒影低头系紧舞鞋丝带，随后缓慢抬眸。
---
【补镜 S08_补5s】
时长：5秒
参考图：
- 03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png
提示词：
【0-5秒】@CH05 笑着挥手示意，中景轻微跟拍。`

const pMd=unitCtx.parseLlmPatchInput(llmMdMulti)
assert.equal(pMd.ok,true)
assert.equal(pMd.format,'markdown')
assert.equal(pMd.patches.length,2)
assert.equal(pMd.patches[0].name,'S05_补4s')
assert.equal(pMd.patches[0].duration,'4s')
assert.equal(pMd.patches[0].ratio,'9:16')
assert.ok(pMd.patches[0].prompt.startsWith('参考图绑定：@01_ENV07'))
assert.equal(pMd.patches[1].name,'S08_补5s')
assert.equal(pMd.patches[1].duration,'5s')
assert.deepEqual(Array.from(pMd.patches[1].materials),['03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png'])

// 1c. Raw prompt without headers (auto-infers duration from 【0-4秒】 and protects email!)
const pRaw=unitCtx.parseLlmPatchInput('【0-4秒】@ENV07-京北中央剧院后台明亮化妆间空镜 内 @舒影 转身看向 @图1，忽略 test@studio.com')
assert.equal(pRaw.ok,true)
assert.equal(pRaw.patches[0].duration,'4s')
assert.deepEqual(Array.from(pRaw.patches[0].mentionTokens),['ENV07-京北中央剧院后台明亮化妆间空镜','舒影'])
assert.deepEqual(Array.from(pRaw.patches[0].positionalMentions),['图1'])

// 1d. Material pool matching: exact, stripped prefix, unique code, unique CJK name, AND ambiguity safety!
const pool=[
  {key:'lib:1',name:'01_ENV07-京北中央剧院后台明亮化妆间空镜.png',relPath:'场景/01_ENV07-京北中央剧院后台明亮化妆间空镜.png',source:'library'},
  {key:'lib:2',name:'02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png',relPath:'角色/02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png',source:'library'},
  {key:'lib:3',name:'03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png',relPath:'角色/03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png',source:'library'}
]
const m1=unitCtx.matchPatchMaterials(pRaw.patches[0],pool,[])
assert.deepEqual(Array.from(m1.matched,x=>x.name),[
  '01_ENV07-京北中央剧院后台明亮化妆间空镜.png',
  '02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png'
])
assert.equal(m1.missing.length,0,'Positional @图1 must NOT be flagged as missing!')

// Ambiguity test: if 2 distinct 舒影 costumes exist in pool, bare @舒影 must NOT guess blindly!
const poolAmbig=[
  ...pool,
  {key:'lib:4',name:'04_CH01A-舒影-红色晚礼服-四视图.png',relPath:'角色/04_CH01A-舒影-红色晚礼服-四视图.png',source:'library'}
]
const mAmbig=unitCtx.matchPatchMaterials(unitCtx.parseLlmPatchInput('特写 @舒影 和 @CH01C').patches[0],poolAmbig,[])
assert.deepEqual(Array.from(mAmbig.matched,x=>x.name),['02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png'])
assert.deepEqual(Array.from(mAmbig.missing),['舒影'],'Ambiguous CJK name must be reported as missing instead of guessing wrong costume!')

// 1e. scanAssetLibrary skips backup / 旧版 / hidden folders
const fakeDir=(name,entries)=>({
  kind:'directory',name,
  async *values(){for(const e of entries) yield e}
})
const fakeFile=(name,content='img')=>({
  kind:'file',name,
  async getFile(){return {name,size:content.length,lastModified:100,type:'image/png'}}
})
const libScan=await unitCtx.scanAssetLibrary(fakeDir('EP01素材',[
  fakeDir('角色',[fakeFile('02_CH01C-舒影.png'),fakeFile('notes.txt')]),
  fakeDir('旧版',[fakeFile('02_CH01C-舒影-旧.png')]),
  fakeDir('.hidden',[fakeFile('secret.png')]),
  fakeFile('01_ENV07-化妆间.png')
]))
assert.equal(libScan.name,'EP01素材')
assert.deepEqual(Array.from(libScan.assets,a=>a.relPath),['01_ENV07-化妆间.png','角色/02_CH01C-舒影.png'])
console.log('PASS: LLM patch parser (JSON/Markdown/multi-clip/raw), smart material matcher, ambiguity guard, and recursive asset library scanner!')

// =============================================================================
// Part 2: End-to-End Alt Credit Account Test (Paid 55 credits, NO 0-credit switch)
// Verifies:
// - Normal fill() is STILL blocked on paid account (0-credit safety preserved!)
// - Quick-Patch / fillPatch() uploads matched library assets, adjusts duration 10s->4s,
//   preserves paid model (Seedance 2.0) & 1080P, converts @文件名/@舒影/@CH05 to real
//   Tiptap referenceMentionTag UUIDs, and NEVER clicks Generate!
// - submit() STILL hard-blocks on paid 55-credit page even when allowPaidFill=true!
// - Prompt-only patch with keepExistingRefs=true keeps live images and binds @图1 & @舒影!
// =============================================================================
const html=read('queue.html')
function makeEl(id=''){
  const listeners=new Map(),attrs=new Map()
  return {
    id,dataset:{},style:{},hidden:false,disabled:false,checked:false,
    textContent:'',innerHTML:'',innerText:'',title:'',value:'',files:[],
    setAttribute(k,v){attrs.set(k,String(v));this[k]=String(v)},
    getAttribute(k){return attrs.get(k)??null},
    removeAttribute(k){attrs.delete(k)},
    addEventListener(t,fn){if(!listeners.has(t))listeners.set(t,new Set());listeners.get(t).add(fn)},
    removeEventListener(t,fn){listeners.get(t)?.delete(fn)},
    dispatchEvent(ev){for(const fn of [...(listeners.get(ev.type)||[])]) fn(ev);return true},
    click(){this.onclick?.({direct:true,type:'click'})},
    focus(){},blur(){},
    replaceChildren(...nodes){this.children=nodes},
    remove(){const idx=hosts.indexOf(this);if(idx>=0)hosts.splice(idx,1)}
  }
}

const ids=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],makeEl(m[1])]))
if(ids.get('optAutoZero')) ids.get('optAutoZero').checked=true
if(ids.get('optAutoBindMentions')) ids.get('optAutoBindMentions').checked=true
if(ids.get('optAutoDownload')) ids.get('optAutoDownload').checked=true
if(ids.get('patchAllowPaid')) ids.get('patchAllowPaid').checked=true
if(ids.get('patchKeepRefs')) ids.get('patchKeepRefs').checked=true

const mainEl=makeEl('main')
mainEl.getBoundingClientRect=()=>({left:900,right:1260,top:72,bottom:520,width:360,height:448})
const root={
  innerHTML:'',
  getElementById:id=>ids.get(id),
  querySelector:sel=>sel==='main'?mainEl:makeEl()
}
const hosts=[]
const saved={collapsed:false}
const docListeners=new Map()
const docAttrs=new Map()

// Mock Jimeng Alt Paid Account DOM: Seedance 2.0 (paid), 1080P, 10s, quote = 55 credits, NO 0-credit switch!
let curModel='即梦 Seedance 2.0'
let curRatioRes='9:16 1080P'
let curDuration='10s'
let curRefMode='全能参考'
let durPopupOpen=false
let submitClicks=0
let liveResources=[]
let lastTiptapDoc=null
let tiptapText=''
let uploadHistory=[]

function renderTiptapDoc(doc){
  const idxMap=new Map(liveResources.map((r,i)=>[r.id,i+1]))
  return (doc?.content||[]).map(p=>(p.content||[]).map(n=>{
    if(n.type==='text') return n.text
    if(n.type==='referenceMentionTag') return '图片'+(idxMap.get(n.attrs?.id)||'?')
    return ''
  }).join('')).join('\n')
}

const submitBtn={
  disabled:false,
  innerText:'55',
  getClientRects:()=>[1],
  matches:s=>s.includes('aria-label="生成"'),
  getAttribute:k=>k==='aria-label'?'生成':null,
  closest:()=>composerArea,
  click(){submitClicks++}
}
const modelBtn={
  get innerText(){return curModel},
  getClientRects:()=>[1],
  getAttribute:k=>k==='aria-label'?'模型':null,
  click(){curModel='SHOULD_NOT_BE_CHANGED'}
}
const ratioBtn={
  get innerText(){return curRatioRes},
  getClientRects:()=>[1],
  click(){curRatioRes='SHOULD_NOT_DOWNGRADE_1080P'}
}
const durBtn={
  get innerText(){return curDuration},
  getClientRects:()=>[1],
  click(){durPopupOpen=!durPopupOpen}
}
const dur4Option={
  innerText:'4s',
  getClientRects:()=>durPopupOpen?[1]:[],
  getAttribute:k=>k==='aria-label'?'4s':null,
  click(){curDuration='4s'}
}
const refCombo={
  get innerText(){return curRefMode},
  getClientRects:()=>[1],
  getAttribute:k=>k==='role'?'combobox':null,
  click(){}
}
const typeCombo={
  innerText:'视频生成',
  getClientRects:()=>[1],
  getAttribute:k=>k==='aria-label'?'创作类型':null,
  click(){}
}

const mockTiptapEditor={
  schema:{nodes:{referenceMentionTag:{spec:{atom:true}}}},
  getJSON:()=>lastTiptapDoc,
  commands:{
    focus(){},
    clearContent(){lastTiptapDoc={type:'doc',content:[{type:'paragraph'}]};tiptapText=''},
    setContent(doc,opts={}){
      assert.equal(opts.emitUpdate,true)
      lastTiptapDoc=doc
      tiptapText=renderTiptapDoc(doc)
      return true
    }
  }
}

const tiptapEditorEl={
  isContentEditable:true,
  editor:mockTiptapEditor,
  get innerText(){return tiptapText},
  set innerText(v){tiptapText=v},
  focus(){},blur(){},
  matches:s=>s.includes('contenteditable=true'),
  closest:s=>s==='[aria-label="生成"]'?composerArea:null,
  contains:()=>false,
  querySelector:()=>null,
  getClientRects:()=>[1],
  dispatchEvent(){}
}

const uploadInputEl={
  multiple:true,
  disabled:false,
  _files:[],
  get files(){return this._files},
  set files(v){this._files=v},
  matches:s=>s==='input[type=file]',
  getClientRects:()=>[1],
  dispatchEvent(ev){
    if(ev.type==='change'){
      uploadHistory.push(this._files.map(f=>f.name))
      liveResources=this._files.map((f,i)=>({
        id:'alt-res-'+uploadHistory.length+'-'+i,
        type:'image',
        name:f.name.replace(/\.[^.]+$/,''),
        file:{name:f.name},
        uploading:false
      }))
    }
  }
}

const composerArea={
  __reactFiber$alt:{
    memoizedProps:{
      get resources(){return liveResources},
      onRemove(id){liveResources=liveResources.filter(r=>r.id!==id)}
    }
  },
  getClientRects:()=>[1],
  contains:el=>el===tiptapEditorEl||el===submitBtn||el===modelBtn||el===ratioBtn||el===durBtn,
  querySelector(sel){
    if(sel.includes('ProseMirror')||sel.includes('提示词')) return tiptapEditorEl
    if(sel.includes('aria-label="模型"')) return modelBtn
    if(sel.includes('aria-label="生成"')) return submitBtn
    return null
  },
  querySelectorAll(sel){
    if(sel.includes('role="combobox"')) return [refCombo]
    if(sel==='button') return [modelBtn,ratioBtn,durBtn,submitBtn]
    if(sel.includes('移除')||sel.includes('remove')) return liveResources.map((r,i)=>({
      getClientRects:()=>[1],
      disabled:false,
      getAttribute:k=>k==='aria-label'?'移除 · 参考内容':null,
      matches:()=>false,
      closest:()=>null,
      click(){liveResources=liveResources.filter(x=>x.id!==r.id)}
    }))
    if(sel.includes('预览')) return liveResources.map(()=>({getClientRects:()=>[1],closest:()=>null}))
    return []
  }
}

const documentObj={
  body:{},
  visibilityState:'visible',
  getElementById:id=>hosts.find(x=>x.id===id)||null,
  querySelector(sel){
    if(sel==='[aria-label="创作类型"]') return typeCombo
    if(sel==='[aria-label="生成"]') return composerArea
    if(sel.includes('ProseMirror')||sel.includes('提示词')) return tiptapEditorEl
    return null
  },
  querySelectorAll(sel){
    if(sel.includes('input[type=file]')) return [uploadInputEl]
    if(sel.includes('textarea')||sel.includes('提示词')) return [tiptapEditorEl]
    if(sel.includes('aria-label="生成"')) return [submitBtn]
    if(sel.includes('role="option"')||sel.includes('tick-button')) return durPopupOpen?[dur4Option]:[]
    return []
  },
  createElement:()=>({
    ...makeEl('jingdui-video-panel'),
    attachShadow(opts){this.shadowRoot=root;return root}
  }),
  createRange:()=>({selectNodeContents(){},collapse(){}}),
  execCommand(cmd,_,val){
    if(cmd==='delete'){tiptapText='';return true}
    if(cmd==='insertText'){tiptapText=val;return true}
    return true
  },
  documentElement:{
    append:h=>hosts.push(h),
    setAttribute(k,v){docAttrs.set(k,String(v))},
    getAttribute(k){return docAttrs.get(k)??null},
    removeAttribute(k){docAttrs.delete(k)}
  },
  addEventListener(t,fn){if(!docListeners.has(t))docListeners.set(t,new Set());docListeners.get(t).add(fn)},
  removeEventListener(t,fn){docListeners.get(t)?.delete(fn)},
  dispatchEvent(ev){for(const fn of [...(docListeners.get(ev.type)||[])]) fn(ev);return true}
}
const windowObj={document:documentObj}

// Fake library file store served by worker.js message mocks
const fakeLibFiles={
  '场景/01_ENV07-京北中央剧院后台明亮化妆间空镜.png':'ENV07_PNG_DATA',
  '角色/02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png':'CH01C_PNG_DATA',
  '角色/03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png':'CH05_PNG_DATA'
}

let virtualNow=new Date('2026-12-15T19:30:00.000+08:00').getTime()
const fakeDate=Object.assign(function(...a){return a.length?new Date(...a):new Date(virtualNow)},{now:()=>virtualNow,parse:s=>Date.parse(s)})
fakeDate.prototype=Date.prototype

const e2eCtx=vm.createContext({
  window:windowObj,
  document:documentObj,
  location:new URL('https://jimeng.jianying.com/ai-tool/generate?workspace=alt_paid_account'),
  URL,URLSearchParams,console,Date:fakeDate,Math,Error,Set,Map,Promise,JSON,Uint8Array,atob,btoa,
  AbortController,
  getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'}),
  getSelection:()=>({removeAllRanges(){},addRange(){}}),
  Option:class{constructor(t,v){this.text=t;this.value=v}},
  File:class{constructor(parts,name,opts={}){this.name=name;this.size=parts.reduce((n,p)=>n+p.length,0);this.type=opts.type||'image/png';this.lastModified=opts.lastModified||1}},
  DataTransfer:class{constructor(){this.files=[];this.items={add:f=>this.files.push(f)}}},
  Event:class{constructor(type){this.type=type}},
  MouseEvent:class{constructor(type='click'){this.type=type}},
  InputEvent:class{constructor(type){this.type=type}},
  ClipboardEvent:class{constructor(type,opts){this.type=type;this.clipboardData=opts?.clipboardData}},
  performance:{now:()=>100},
  setTimeout:(fn,ms=0)=>ms>=4000?setTimeout(fn,ms):(virtualNow+=Math.max(1,ms),setImmediate(fn)),
  clearTimeout:id=>{clearTimeout(id);clearImmediate(id)},
  setInterval:()=>1,
  clearInterval(){},
  requestAnimationFrame(fn){fn()},
  MutationObserver:class{observe(){} disconnect(){}},
  chrome:{
    runtime:{
      id:'test-ext',
      sendMessage:async msg=>{
        if(msg?.op==='panel') return {html,css:read('style.css'),downloadApiReady:true}
        if(msg?.op==='scan-asset-library'){
          return {
            value:{
              name:'EP01_素材库',
              id:'lib-001',
              assets:Object.entries(fakeLibFiles).map(([relPath,data])=>({
                name:relPath.split('/').pop(),
                relPath,
                size:data.length,
                lastModified:1000,
                type:'image/png'
              }))
            }
          }
        }
        if(msg?.op==='library-image-file'){
          const raw=fakeLibFiles[msg.relPath]
          if(!raw) return {error:'not found'}
          return {value:{data:btoa(raw),size:raw.length,lastModified:1000,type:'image/png',name:msg.relPath.split('/').pop()}}
        }
        return {value:null}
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
  read('guard.js')+'\n'+read('preset.js')+'\n'+read('page.js')+'\n'+read('folder.js')+'\n'+read('progress.js')+'\n'+read('audit.js')+'\n'+read('queue.js'),
  e2eCtx
)
vm.runInContext(read('bridge.js'),e2eCtx)
e2eCtx.readQuote=()=>[{text:'55'}]
for(let i=0;i<6;i++) await new Promise(r=>setImmediate(r))

// Verify asset library auto-restored on mount & queryable by LLM/Agent
const libInfo=await windowObj.jingdui.listAssetLibrary()
assert.equal(libInfo.libraryName,'EP01_素材库')
assert.equal(libInfo.libraryCount,3)
assert.ok(libInfo.names.includes('02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png'))

// Test 1: Normal fill() STILL blocks on 55-credit paid account (zero-credit safety preserved!)
await windowObj.jingdui.loadShots([
  {name:'S01',prompt:'正常队列测试',images:[{name:'01.png',base64:btoa('x')}]}
],'EP_Normal')
const normalFill=await windowObj.jingdui.fill()
assert.equal(normalFill.ok,false,'Normal fill() MUST still enforce 0-credit guard by default!')
assert.match(normalFill.status.statusText,/0积分|0 积分/)
assert.equal(submitClicks,0)
// Restore model/ratioRes after normal 0-credit autoZeroFix probe attempted switching
curModel='即梦 Seedance 2.0'
curRatioRes='9:16 1080P'
curDuration='10s'

// Test 2: LLM directly stages & fills a 4-second patch via fillPatch() on the 55-credit paid account!
const patchRes=await windowObj.jingdui.fillPatch(llmProseJson)
assert.equal(patchRes.ok,true)
assert.equal(patchRes.shot,'S05_补4s')
assert.equal(patchRes.paidFill,true)
assert.equal(patchRes.filesCount,3,'Must auto-resolve and upload all 3 assets from bound 素材库!')
assert.equal(patchRes.mentionsBound,3,'Must convert @01_ENV07...png, @舒影, and @CH05 into 3 real Tiptap referenceMentionTag nodes!')
assert.equal(patchRes.duration,'4s')
assert.equal(curDuration,'4s','Must adjust duration from 10s to 4s!')
assert.equal(curModel,'即梦 Seedance 2.0','Paid-fill MUST NOT alter user chosen paid model!')
assert.equal(curRatioRes,'9:16 1080P','Paid-fill MUST NOT downgrade 1080P to 720P!')
assert.equal(submitClicks,0,'Patch fill MUST NEVER click Generate!')
const boundIds=Array.from(lastTiptapDoc.content.flatMap(p=>p.content||[]).filter(n=>n.type==='referenceMentionTag'),n=>n.attrs.id)
assert.deepEqual(boundIds,liveResources.map(r=>r.id),'Every @ mention must bind to exact uploaded resource UUID in order!')

// Test 3: Safety invariant — even with allowPaidFill=true, submit() MUST STILL be 0-credit guarded!
await windowObj.jingdui.setPreset({allowPaidFill:true})
const subRes=await windowObj.jingdui.submit()
assert.equal(subRes.ok,false,'submit() MUST NEVER bypass 0-credit guard even when allowPaidFill=true!')
assert.equal(submitClicks,0,'Generate button must NEVER be clicked on paid 55-credit page!')

// Test 4: Prompt-only patch with keepExistingRefs=true preserves uploaded images & binds @图1 + @舒影!
const prevResIds=liveResources.map(r=>r.id)
const promptOnlyRes=await windowObj.jingdui.fillPatch({
  name:'S05_微调',
  prompt:'保留原图微调：@图1 镜头推进，@舒影 表情更柔和。',
  keepExistingRefs:true
})
assert.equal(promptOnlyRes.ok,true)
assert.equal(promptOnlyRes.filesCount,0)
assert.equal(promptOnlyRes.mentionsBound,2,'Prompt-only patch must bind @图1 and @舒影 against existing refs on Jimeng!')
assert.deepEqual(liveResources.map(r=>r.id),prevResIds,'Existing uploaded images must NOT be wiped when keepExistingRefs=true!')
assert.equal(submitClicks,0)

// Test 5: CORE PRIORITY INSERT (插队) workflow!
// Existing EP_Normal has S01 (and let's load S01 + S02), global allowPaidFill turned OFF.
await windowObj.jingdui.setPreset({allowPaidFill:false})
await windowObj.jingdui.loadShots([
  {name:'S01',prompt:'原集第一镜',images:[{name:'01.png',base64:btoa('s1')}]},
  {name:'S02',prompt:'原集第二镜',images:[{name:'02.png',base64:btoa('s2')}]}
],'EP_Normal')
curModel='即梦 Seedance 2.0'
curRatioRes='9:16 1080P'
curDuration='10s'

// LLM calls insertShot() with 2 reshoot clips -> inserted BEFORE S01 without erasing S01/S02!
const insRes=await windowObj.jingdui.insertShot(llmMdMulti)
assert.equal(insRes.ok,true)
assert.equal(insRes.count,2)
assert.equal(insRes.selected,'S05_补4s')
assert.deepEqual(insRes.status.jobs.map(j=>j.name),['S05_补4s','S08_补5s','S01','S02'],'Existing episode shots S01 & S02 MUST remain intact after insertion!')
assert.equal(insRes.status.jobs[0].isInserted,true)
assert.equal(insRes.status.jobs[2].isInserted,false)
// Dropdown must clearly tag inserted shots with ⚡[插队]
const optLabels=ids.get('start').children.map(o=>o.text)
assert.ok(optLabels.some(t=>t.includes('⚡[插队] S05_补4s')),'Dropdown must clearly show ⚡[插队] tag')
assert.ok(optLabels.some(t=>t==='S01')&&optLabels.some(t=>t==='S02'),'Original episode shots must stay selectable in dropdown')

// User picks the 2nd inserted shot (S08_补5s) in the dropdown and clicks main「一键填写」!
const pick2=await windowObj.jingdui.selectStart('S08_补5s')
assert.equal(pick2.ok,true)
assert.equal(pick2.status.currentShot.name,'S08_补5s')
const fillInserted=await windowObj.jingdui.fill()
assert.equal(fillInserted.ok,true,'Clicking main 一键填写 on an inserted reshoot shot MUST work on paid 55-credit alt account even when global allowPaidFill=false!')
assert.equal(curModel,'即梦 Seedance 2.0','Inserted fill must NOT alter chosen paid model')
assert.equal(curRatioRes,'9:16 1080P','Inserted fill must NOT downgrade 1080P')
assert.equal(liveResources.length,1)
assert.equal(liveResources[0].file.name,'03_CH05-沈今禾-飒爽造型师闺蜜-四视图.png')
const insBoundIds=Array.from(lastTiptapDoc.content.flatMap(p=>p.content||[]).filter(n=>n.type==='referenceMentionTag'),n=>n.attrs.id)
assert.deepEqual(insBoundIds,[liveResources[0].id],'@CH05 in inserted shot must bind to exact uploaded UUID!')
assert.equal(submitClicks,0,'Must NEVER auto-submit!')

// Re-inserting same shot name updates in place without duplicating!
const insUpdate=await windowObj.jingdui.insertShot({
  name:'S08_补5s',
  duration:'4s',
  prompt:'更新后的补拍：@舒影 微微点头',
  materials:['02_CH01C-舒影-素白高领长袖芭蕾练功服-四视图.png']
})
assert.equal(insUpdate.ok,true)
assert.equal(insUpdate.status.jobs.filter(j=>j.name==='S08_补5s').length,1,'Re-inserting same name must replace in place, not duplicate!')

// Manual & Agent reordering: moveShot ('up'/'down'/'top'/index) and reorderShots!
const mvUp=await windowObj.jingdui.moveShot('S02','top')
assert.equal(mvUp.ok,true)
assert.equal(mvUp.moved,true)
assert.deepEqual(mvUp.order,['S02','S05_补4s','S08_补5s','S01'])
assert.equal(mvUp.selected,'S02','Moving to top must select the promoted shot')

const mvDown=await windowObj.jingdui.moveShot('S02','down')
assert.deepEqual(mvDown.order,['S05_补4s','S02','S08_补5s','S01'])

const reord=await windowObj.jingdui.reorderShots(['S08_补5s','S05_补4s'])
assert.deepEqual(reord.order,['S08_补5s','S05_补4s','S02','S01'],'Unspecified shots stay in original relative order after pinned shots')
assert.equal(reord.selected,'S08_补5s')

// Priority insertion automatically opens the order drawer UI so inserted shots are immediately visible!
assert.equal(ids.get('queueOrderDrawer').hidden,false,'Inserting shots must auto-open queue order list')
assert.ok(ids.get('queueOrderList').innerHTML.includes('⚡插队'))
assert.ok(ids.get('queueOrderList').innerHTML.includes('data-ord-act="fill"'))
assert.ok(ids.get('queueOrderList').innerHTML.includes('data-ord-act="top"'))
assert.ok(ids.get('queueOrderList').innerHTML.includes('data-ord-act="remove"'))

// Test 6: Dragging a shot row OUTSIDE the panel triggers instant 一键填写 (drag-out-to-fill)!
// Currently selected is S08_补5s; drag S05_补4s outside the panel box (900..1260, 72..520) -> (400, 300)
const makeRowTarget=(shotName,idx)=>({
  closest(sel){
    if(sel==='.order-row'){
      return {
        getAttribute:k=>k==='data-shot-name'?shotName:(k==='data-shot-idx'?String(idx):null),
        setAttribute(){},
        removeAttribute(){}
      }
    }
    return null
  }
})
const orderListEl=ids.get('queueOrderList')
const docDispatch=(type,extra={})=>{
  const ev={type,preventDefault(){this.defaultPrevented=true},stopPropagation(){this.stopped=true},...extra}
  for(const fn of [...(docListeners.get(type)||[])]) fn(ev)
  return ev
}

// 6a. Drag S05_补4s outside -> hover hint shows -> Escape cancels cleanly WITHOUT filling!
const uploadsBeforeCancel=uploadHistory.length
orderListEl.dispatchEvent({type:'dragstart',target:makeRowTarget('S05_补4s',1),dataTransfer:{effectAllowed:'',setData(){}}})
const overOut1=docDispatch('dragover',{clientX:400,clientY:300,dataTransfer:{dropEffect:''}})
assert.equal(overOut1.defaultPrevented,true,'Dragging outside panel must call preventDefault to show copy cursor')
assert.equal(overOut1.dataTransfer.dropEffect,'copy')
assert.equal(mainEl.getAttribute('data-drag-fill'),'true','Panel must show drag-fill highlight when dragged outside')
assert.equal(ids.get('orderDragHint').hidden,false)
assert.ok(ids.get('orderDragHint').textContent.includes('S05_补4s'))
assert.equal(ids.get('dragOutToast').hidden,false,'Top-center floating toast must show when dragged outside')
docDispatch('keydown',{key:'Escape'})
assert.equal(mainEl.getAttribute('data-drag-fill'),null,'Escape must cancel drag-fill highlight')
assert.equal(ids.get('orderDragHint').hidden,true)
assert.equal(ids.get('dragOutToast').hidden,true)
orderListEl.dispatchEvent({type:'dragend',clientX:400,clientY:300})
await new Promise(r=>setTimeout(r,30))
assert.equal(uploadHistory.length,uploadsBeforeCancel,'Cancelled Escape drag MUST NOT trigger fill!')

// 6b. Drag S05_补4s outside then back INSIDE panel -> releasing inside does NOT fill!
orderListEl.dispatchEvent({type:'dragstart',target:makeRowTarget('S05_补4s',1),dataTransfer:{effectAllowed:'',setData(){}}})
docDispatch('dragover',{clientX:400,clientY:300,dataTransfer:{dropEffect:''}})
assert.equal(mainEl.getAttribute('data-drag-fill'),'true')
docDispatch('dragover',{clientX:1050,clientY:260,dataTransfer:{dropEffect:''}})
assert.equal(mainEl.getAttribute('data-drag-fill'),null,'Moving back inside panel must clear drag-fill highlight')
docDispatch('drop',{clientX:1050,clientY:260})
orderListEl.dispatchEvent({type:'dragend',clientX:1050,clientY:260})
await new Promise(r=>setTimeout(r,30))
assert.equal(uploadHistory.length,uploadsBeforeCancel,'Dropping back inside panel MUST NOT trigger fill!')

// 6c. Drag S05_补4s OUTSIDE panel and DROP -> switches to S05_补4s and runs full 一键填写 (images + real @)!
orderListEl.dispatchEvent({type:'dragstart',target:makeRowTarget('S05_补4s',1),dataTransfer:{effectAllowed:'',setData(){}}})
docDispatch('dragover',{clientX:360,clientY:280,dataTransfer:{dropEffect:''}})
const dropOut=docDispatch('drop',{clientX:360,clientY:280})
assert.equal(dropOut.defaultPrevented,true,'Drop outside panel must preventDefault so text is never pasted into prompt')
assert.equal(dropOut.stopped,true)
orderListEl.dispatchEvent({type:'dragend',clientX:360,clientY:280})
for(let i=0;i<40&&uploadHistory.length===uploadsBeforeCancel;i++) await new Promise(r=>setTimeout(r,20))
await new Promise(r=>setTimeout(r,60))
const stAfterDragFill=await windowObj.jingdui.status()
assert.equal(stAfterDragFill.currentShot.name,'S05_补4s','Drag-out fill must select dragged shot S05_补4s')
assert.ok(uploadHistory.length>uploadsBeforeCancel,'Drag-out fill must upload S05_补4s reference images!')
assert.equal(liveResources.length,2,'S05_补4s has 2 matched reference images')
assert.equal(submitClicks,0,'Drag-out fill must ONLY fill and NEVER click Generate!')

// removeInserted() cleanly removes inserted reshoot shots and restores original [S02, S01] order!
const rmRes=await windowObj.jingdui.removeInserted()
assert.equal(rmRes.ok,true)
assert.equal(rmRes.removed,2)
assert.deepEqual(rmRes.status.jobs.map(j=>j.name),['S02','S01'],'Removing inserted shots must cleanly restore remaining episode queue!')
assert.equal(submitClicks,0)

console.log('PASS: Priority queue insertion + manual/Agent reordering + drag-out-to-fill (拖出面板即一键填写) all verified!')
