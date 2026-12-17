import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// ---------------------------------------------------------------------------
// 1. Test Standard Generate Page (/ai-tool/generate):
//    Auto-heals from Agent 模式 + Seedance 2.5 (paid) + 16:9 1080P + 4个 + 5s + unchecked switch
//    -> 视频生成 + Seedance 2.0 Fast VIP + 9:16 720P + 1个 + 12s + 0积分畅用 ON + 0 quote!
// ---------------------------------------------------------------------------
const genState={
  creationType:'Agent 模式',
  refMode:'首尾帧',
  model:'即梦 Seedance 2.5',
  ratio:'16:9',
  resolution:'1080P',
  count:4,
  duration:5,
  zeroChecked:false,
  openMenu:null
}

function modelSupportsZero(m){
  return /Seedance 2\.0 Fast|Seedance 2\.0 mini|Seedream 5\.0 Lite/i.test(m)
}

function currentGeneratePrice(){
  if(!modelSupportsZero(genState.model)) return '165'
  if(!genState.zeroChecked) return '90'
  if(genState.creationType.includes('视频')&&genState.resolution!=='720P') return '45'
  if(genState.count>1) return '90'
  return '0'
}

const makeRect=(x,y,w,h)=>({left:x,right:x+w,top:y,bottom:y+h,width:w,height:h})

function buildGenerateCtx(){
  const priceNode={nodeType:3,textContent:'165',parentElement:{className:'',parentElement:null}}
  const struckNode={nodeType:3,textContent:'165',parentElement:{className:'line-through',parentElement:null}}
  const quoteBox={
    tagName:'DIV',
    className:'quote-box',
    getClientRects:()=>[1],
    getBoundingClientRect:()=>makeRect(1180,930,45,24),
    matches:()=>false,
    querySelector:()=>null,
    _nodes:[priceNode,struckNode]
  }
  priceNode.parentElement.parentElement=quoteBox
  struckNode.parentElement.parentElement=quoteBox

  const genBtn={
    tagName:'BUTTON',
    previousElementSibling:quoteBox,
    parentElement:null,
    getClientRects:()=>[1],
    getBoundingClientRect:()=>makeRect(1240,928,32,32),
    getAttribute:k=>k==='aria-label'?'生成':null,
    matches:()=>false
  }

  const getZeroSwitch=()=>{
    if(!modelSupportsZero(genState.model)) return null
    return {
      tagName:'BUTTON',
      disabled:false,
      parentElement:{getClientRects:()=>[1],innerText:'0积分畅用'},
      getClientRects:()=>[1],
      matches:()=>false,
      getAttribute:k=>k==='aria-label'?'0积分畅用':k==='aria-checked'?String(genState.zeroChecked):k==='role'?'switch':null,
      click(){genState.zeroChecked=!genState.zeroChecked}
    }
  }

  const typeCombo={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?'创作类型':k==='role'?'combobox':null,
    get innerText(){return genState.creationType},
    click(){genState.openMenu=genState.openMenu==='type'?null:'type'}
  }
  const refCombo={
    getClientRects:()=>[1],
    getAttribute:k=>k==='role'?'combobox':null,
    get innerText(){return genState.refMode},
    click(){genState.openMenu=genState.openMenu==='ref'?null:'ref'}
  }
  const modelBtn={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?'模型':null,
    get innerText(){return genState.model},
    click(){genState.openMenu=genState.openMenu==='model'?null:'model'}
  }
  const ratioBtn={
    getClientRects:()=>[1],
    getAttribute:()=>null,
    get innerText(){return `${genState.ratio} ${genState.resolution}`},
    click(){genState.openMenu=genState.openMenu==='ratio'?null:'ratio'}
  }
  const countBtn={
    getClientRects:()=>[1],
    getAttribute:k=>k==='aria-label'?`选择生成数量: ${genState.count}`:null,
    get innerText(){return `${genState.count}个`},
    click(){genState.openMenu=genState.openMenu==='count'?null:'count'}
  }
  const durBtn={
    getClientRects:()=>[1],
    getAttribute:()=>null,
    get innerText(){return `${genState.duration}s`},
    click(){genState.openMenu=genState.openMenu==='dur'?null:'dur'}
  }

  const slider={
    getClientRects:()=>genState.openMenu==='dur'?[1]:[],
    focus(){},
    getAttribute:k=>k==='aria-valuenow'?String(genState.duration):k==='aria-label'?'时长':null,
    dispatchEvent(ev){
      if(ev.key==='ArrowRight') genState.duration=Math.min(15,genState.duration+1)
      if(ev.key==='ArrowLeft') genState.duration=Math.max(4,genState.duration-1)
    }
  }

  const area={
    contains:el=>[typeCombo,refCombo,modelBtn,ratioBtn,countBtn,durBtn,genBtn].includes(el),
    querySelector(sel){
      if(sel==='[aria-label="模型"]') return modelBtn
      if(sel==='button[aria-label^="选择生成数量"]') return countBtn
      return null
    },
    querySelectorAll(sel){
      if(sel==='[role="combobox"]') return genState.creationType.includes('视频')?[typeCombo,refCombo]:[typeCombo]
      if(sel==='button') return genState.creationType.includes('视频')?[modelBtn,ratioBtn,countBtn,durBtn,genBtn]:[modelBtn,ratioBtn,countBtn,genBtn]
      return []
    }
  }

  const document={
    body:area,
    createTreeWalker(box){
      priceNode.textContent=currentGeneratePrice()
      const list=box._nodes||[]
      let i=-1
      return {currentNode:null,nextNode(){if(++i<list.length){this.currentNode=list[i];return true}return false}}
    },
    querySelector(sel){
      if(sel==='[aria-label="创作类型"]') return typeCombo
      if(sel==='[aria-label="生成"]') return area
      if(sel==='[aria-label="模型"]') return modelBtn
      return null
    },
    querySelectorAll(sel){
      if(sel.includes('button[aria-label="生成"]')) return [genBtn]
      if(sel.includes('[role=switch]')){const s=getZeroSwitch();return s?[s]:[]}
      if(sel.includes('.lv-select-option')){
        if(genState.openMenu==='type'){
          return ['Agent 模式','图片生成','视频生成'].map(t=>({
            getClientRects:()=>[1],innerText:t,
            click(){genState.creationType=t;genState.openMenu=null}
          }))
        }
        if(genState.openMenu==='ref'){
          return ['全能参考','首尾帧'].map(t=>({
            getClientRects:()=>[1],innerText:t,
            click(){genState.refMode=t;genState.openMenu=null}
          }))
        }
      }
      if(sel.includes('button[class*="row-"]')&&genState.openMenu==='model'){
        const models=genState.creationType.includes('图片')
          ?['Seedream 5.5','Seedream 5.0 Lite 免积分']
          :['即梦 Seedance 2.5','即梦 Seedance 2.0 VIP','即梦 Seedance 2.0 Fast VIP','即梦 Seedance 2.0 mini']
        return models.map(m=>({
          getClientRects:()=>[1],innerText:m,
          click(){genState.model=m;genState.openMenu=null}
        }))
      }
      if(sel.includes('label.lv-radio')&&genState.openMenu==='ratio'){
        return [
          ...['16:9','9:16','1:1'].map(r=>({getClientRects:()=>[1],innerText:r,click(){genState.ratio=r}})),
          ...['480P','720P','1080P'].map(res=>({getClientRects:()=>[1],innerText:res,click(){genState.resolution=res}}))
        ]
      }
      if(sel.includes('[role="menuitem"]')&&genState.openMenu==='count'){
        return [1,2,4].map(n=>({getClientRects:()=>[1],innerText:String(n),click(){genState.count=n;genState.openMenu=null}}))
      }
      if(sel.includes('[role="slider"]')) return genState.openMenu==='dur'?[slider]:[]
      return []
    }
  }

  const ctx=vm.createContext({
    Date,Math,Number,String,Array,Object,RegExp,Promise,Set,Map,WeakMap,Error,
    KeyboardEvent:class{constructor(t,o={}){this.type=t;this.key=o.key}},
    getComputedStyle:el=>({
      display:'block',visibility:'visible',opacity:'1',
      textDecorationLine:(el?.className||'').includes('line-through')?'line-through':'none'
    }),
    NodeFilter:{SHOW_TEXT:4},
    performance:{now:()=>100},
    setTimeout:fn=>setImmediate(fn),
    document
  })
  vm.runInContext(read('guard.js')+'\n'+read('preset.js'),ctx)
  return ctx
}

const genCtx=buildGenerateCtx()
const res1=await genCtx.ensureGeneratePagePreset(
  {jimeng:true},
  {autoZeroFix:true,mediaType:'video',freeModel:'auto_free',refMode:'auto',ratio:'9:16',resolution:'auto_free',duration:'12s'},
  {filesCount:2},
  async()=>{}
)
assert.equal(res1.ok,true)
assert.equal(genState.creationType,'视频生成')
assert.equal(genState.refMode,'全能参考')
assert.equal(genState.model,'即梦 Seedance 2.0 Fast VIP')
assert.equal(genState.ratio,'9:16')
assert.equal(genState.resolution,'720P')
assert.equal(genState.count,1)
assert.equal(genState.duration,12)
assert.equal(genState.zeroChecked,true)
assert.ok(res1.changes.includes('创作类型→视频生成'))
assert.ok(res1.changes.includes('勾选0积分畅用'))
console.log('PASS: Generate page auto-switches Agent 模式 -> 视频生成, paid model -> Fast, 1080P/4个 -> 720P/1个, 9:16, 12s, and checks 0积分畅用 ON')

// 2. Verify 480P is ALSO recognized as non-free and auto-corrected to 720P (and 480P is rejected in normalizePreset)
assert.equal(genCtx.normalizePreset({resolution:'480P'}).resolution,'auto_free')
genState.resolution='480P'
const resFrom480=await genCtx.ensureGeneratePagePreset(
  {jimeng:true},
  {autoZeroFix:true,mediaType:'video'},
  {},
  async()=>{}
)
assert.equal(resFrom480.ok,true)
assert.equal(genState.resolution,'720P')
assert.ok(resFrom480.changes.includes('分辨率→720P'))
console.log('PASS: 480P is never selected as a target and is automatically corrected to 720P for 0-credit video')

// 3. Test switching Generate Page to Image Mode (图片生成) + 0-credit image model!
genState.model='Seedream 5.5'
genState.zeroChecked=false
const resImg=await genCtx.ensureGeneratePagePreset(
  {jimeng:true},
  {autoZeroFix:true,mediaType:'image',freeModel:'auto_free',ratio:'1:1',resolution:'keep'},
  {forceApply:true},
  async()=>{}
)
assert.equal(resImg.ok,true)
assert.equal(genState.creationType,'图片生成')
assert.equal(genState.model,'Seedream 5.0 Lite 免积分')
assert.equal(genState.ratio,'1:1')
assert.equal(genState.zeroChecked,true)
console.log('PASS: Generate page supports 图片模式 (image mode) and auto-switches to 0-credit image combination')
