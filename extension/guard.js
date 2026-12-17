function generationPending(text){
  return /等待提交|生成队列拥挤|排队中|正在排队|取消生成|取消排队|生成中|正在生成|任务提交中|处理中|加速生成/.test((text||'').replace(/\s+/g,''))
}
function generationFailedText(text){
  const compact=(text||'').replace(/\s+/g,'')
  if(!compact) return false
  return /(?:生成失败|任务失败|创作失败|视频生成失败|图片生成失败|生成异常|生成出错|生成中断|无法生成|未能生成|审核未通过|未通过审核|审核不通过|内容审核未通过|不符合(?:社区|平台|相关)?规范|涉嫌违规|内容违规|违规内容|敏感内容|涉及敏感|内容存在风险|触发安全|无法通过安全|生成已取消|任务已取消|已取消生成|任务被取消|排队失败|提交失败|创建任务失败|请求失败|generationfailed|taskfailed|contentviolation|business_error|media_error)/i.test(compact)
}
function extractFailureReason(text,fallback=''){
  const lines=String(text||'').split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean)
  const hit=lines.find(l=>generationFailedText(l)||/失败|违规|审核|敏感|规范|取消|上限|繁忙|异常|风险|积分不足|failed|error/i.test(l))
  const raw=(hit||lines[0]||fallback||'').replace(/\s+/g,' ').trim()
  return raw.slice(0,96)||fallback||''
}
function isPolicyFailureMessage(msg){
  return /违规|审核未通过|未通过审核|审核不通过|不符合.*规范|敏感|存在风险|安全|违禁|版权|侵权|已取消|被取消|canceled|cancelled|积分不足|余额不足|0\s*积分|次数.*上限|已达上限|权限|无法通过/i.test(String(msg||''))
}
function isSubmissionRejectToast(text){
  const compact=(text||'').replace(/\s+/g,'')
  if(!compact) return false
  return /(?:已有.*(?:任务|视频|图片).*(?:生成中|排队中)|同时(?:仅|只)支持|排队.*上限|并发.*上限|生成次数.*上限|今日.*已达上限|次数已用完|积分不足|余额不足|免积分.*(?:耗尽|用完|不足)|内容违规|涉嫌违规|敏感词|敏感内容|不符合.*规范|审核未通过|未通过审核|提示词.*(?:过长|不合法|违规)|参考图.*(?:违规|不合法|失败)|提交失败|创建任务失败|生成失败|任务失败|无法生成)/i.test(compact)
}
function isCollapsedSubmitButton(el){
  const cls=typeof el?.className==='string'?el.className:''
  if(/collapsed-submit-button/.test(cls)) return true
  return !!el?.closest?.('[class*="collapsed-submit-button-container"]')
}
function elementChainVisible(el,stopAt=null){
  if(!el?.getClientRects?.().length) return false
  if(typeof getComputedStyle!=='function') return true
  for(let cur=el;cur;cur=cur.parentElement){
    const st=getComputedStyle(cur)
    if(st.display==='none'||st.visibility==='hidden'||st.visibility==='collapse'||
       (st.opacity!=null&&st.opacity!==''&&Number(st.opacity)<=0.02)) return false
    if(cur===stopAt||cur===document.body||cur===document.documentElement) break
  }
  return true
}
function freeQuote(parts){
  const current=parts.filter(p=>!p.struck).map(p=>p.text).join('').replace(/\s+/g,'')
  return /^(?:消耗)?0(?:积分)?$/.test(current)
}
function extractQuoteParts(box){
  const parts=[]
  const walker=document.createTreeWalker(box,NodeFilter.SHOW_TEXT)
  while(walker.nextNode()){
    const node=walker.currentNode
    const text=node.textContent.trim()
    if(!text) continue
    let struck=false
    for(let el=node.parentElement;el;el=el.parentElement){
      const style=getComputedStyle(el)
      if(style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0) return []
      if((style.textDecorationLine||'').includes('line-through')||/\bline-through\b/.test(typeof el.className==='string'?el.className:'')) struck=true
      if(el===box) break
    }
    parts.push({text,struck})
  }
  return parts
}
function isQuoteCalculating(button){
  if(!button) return false
  let next=button
  for(let depth=0;depth<4&&next;depth++,next=next.parentElement){
    for(let sib=next.previousElementSibling;sib;sib=sib.previousElementSibling){
      if(sib.matches?.('[aria-busy="true"]')||sib.querySelector?.('[aria-busy="true"]')) return true
    }
  }
  return false
}
function readQuote(button){
  if(!button||isCollapsedSubmitButton(button)) return []
  const a=button.getBoundingClientRect()
  let next=button
  for(let depth=0;depth<4 && next;depth++,next=next.parentElement){
    for(let sib=next.previousElementSibling;sib;sib=sib.previousElementSibling){
      const cls=typeof sib.className==='string'?sib.className:''
      if(sib.tagName==='HR'||/\bsr-only\b/.test(cls)) continue
      const canvasPrice=sib.matches?.('[data-commercial-credit-price]')
        ?sib
        :sib.querySelector?.('[data-commercial-credit-price]')
      if(canvasPrice){
        const b=canvasPrice.getBoundingClientRect()
        if(!b.width||!b.height||b.right>a.left+4||a.left-b.right>72||
           b.bottom<=a.top||b.top>=a.bottom||b.width>180||b.height>80||
           sib.querySelector?.('[aria-busy=true]')) return []
        return extractQuoteParts(canvasPrice)
      }
      const box=sib
      const b=box.getBoundingClientRect()
      if(!b.width||!b.height||b.right>a.left+2||a.left-b.right>64||
         b.bottom<=a.top||b.top>=a.bottom||b.width>180||b.height>80||
         box.matches('button,input,[role=switch]')||
         box.querySelector('button,input,[role=switch],[aria-busy=true]')) return []
      return extractQuoteParts(box)
    }
  }
  return []
}
function findZeroCostSwitches(button){
  const scopeRoot=button?.closest?.('form')||button?.closest?.('[aria-label="生成"]')||document
  const query=root=>[...(root?.querySelectorAll?.('[role=switch],input[type=checkbox]')||[])].filter(sw=>{
    const parent=sw.parentElement
    if(!elementChainVisible(sw)&&!(parent&&elementChainVisible(parent))) return false
    const aria=(sw.getAttribute?.('aria-label')||'').replace(/\s+/g,'')
    if(/^0积分畅用$/.test(aria)) return true
    return !!parent&&[parent.innerText,parent.parentElement?.innerText]
      .some(label=>/^0积分畅用$/.test((label||'').replace(/\s+/g,'')))
  })
  const scoped=query(scopeRoot)
  if(scoped.length) return scoped
  return scopeRoot!==document?query(document):[]
}
function verifyZeroCost(button){
  const switches=findZeroCostSwitches(button)
  const sw=switches[0]
  if(switches.length!==1||sw.matches(':disabled,[aria-disabled=true],[aria-busy=true],[data-disabled=true]')||
     (sw.matches('input')? !sw.checked : sw.getAttribute('aria-checked')!=='true'))
    throw Error('未确认「0积分畅用」开启，已暂停')
  if(!freeQuote(readQuote(button))) throw Error('本次费用不是明确的 0 积分，已暂停')
}
// Supports both direct user clicks and explicit Agent invocation tokens.
// Zero-cost verification remains mandatory on every submission path.
const directSubmits=new WeakMap()
function createDirectSubmit(button){
  if(button?.disabled) return null
  const token={direct:true}
  directSubmits.set(token,performance.now()+15000)
  return token
}
function isManualClick(event,button){
  if(event?.direct===true&&!button?.disabled){
    directSubmits.set(event,performance.now()+15000)
    return true
  }
  if(!(event instanceof MouseEvent)||event.type!=='click'||button?.disabled||directSubmits.has(event)) return false
  directSubmits.set(event,performance.now()+15000)
  return true
}
function isCurrentManualClick(event,consume){
  const until=directSubmits.get(event)
  if(consume) directSubmits.delete(event)
  return !!until && performance.now()<until
}
