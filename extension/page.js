// Runs in the extension's isolated world. Media identifiers are compared only.
function page(op,cfg,data,gesture){
  if((cfg?.surface==='canvas'||(typeof isCanvasRoute==='function'&&isCanvasRoute(location.pathname)))&&typeof canvasPage==='function'){
    return canvasPage(op,cfg,data,gesture)
  }
  let beforeClick=true
  try{
    const params=typeof URLSearchParams==='function'?new URLSearchParams(location.search||''):null
    const workspaceParam=params?.get('workspace')||null
    const currentScope=workspaceParam||'default'
    const urlType=params?.get('type')||null
    const modeEl=document.querySelector?.('[aria-label="创作类型"]')
    const modeText=modeEl?.innerText?.trim()||''
    const wantImage=cfg.mediaType==='image'
    const wantWord=wantImage?'图片':'视频'
    const wantFull=wantImage?'图片生成':'视频生成'
    const isTargetMode=modeEl?modeText.includes(wantWord):(!urlType||urlType===(wantImage?'image':'video'))
    const scopeMatches=!cfg.scope||currentScope===cfg.scope||(location.pathname==='/ai-tool/generate'&&!workspaceParam)
    const routeOk=cfg.pathname
      ?(location.pathname===cfg.pathname&&scopeMatches)
      :(location.pathname+(location.search||'')===cfg.route)
    if(op==='routeOk') return location.origin===cfg.origin&&routeOk&&isTargetMode
    if(location.origin!==cfg.origin||!routeOk||(!isTargetMode&&op!=='mediaInfo')){
      const reason=!isTargetMode?('当前为「'+(modeText||urlType)+'」，请在左下角切换为「'+wantFull+'」'):'目标网页已切换'
      if(op==='diagnose') return {url:location.href,routeOk:false,creationMode:modeText||urlType||null,reason}
      throw Error(reason)
    }
    const all=s=>[...document.querySelectorAll(s)]
    const visible=el=>{
      if(typeof elementChainVisible==='function') return elementChainVisible(el)
      if(!el?.getClientRects?.().length) return false
      const st=getComputedStyle(el)
      return st.display!=='none'&&st.visibility!=='hidden'&&(st.opacity==null||st.opacity===''||Number(st.opacity)>0)
    }
    // Reference card remove buttons (.action-BECmQs / .reference-remove) have CSS opacity:0 until :hover;
    // synthetic mouseover never triggers CSS :hover, but DOM .click() works directly when mounted in layout.
    const mountedInLayout=el=>{
      if(!el?.getClientRects?.().length) return false
      if(typeof getComputedStyle!=='function') return true
      for(let cur=el;cur;cur=cur.parentElement){
        const st=getComputedStyle(cur)
        if(st.display==='none'||st.visibility==='hidden'||st.visibility==='collapse') return false
        if(cur===document.body||cur===document.documentElement) break
      }
      return true
    }
    function one(s,hidden=false){
      let match=all(s).filter(el=>hidden||visible(el))
      if(s===cfg.submit&&match.length>1&&typeof isCollapsedSubmitButton==='function'){
        const nonCollapsed=match.filter(el=>!isCollapsedSubmitButton(el))
        if(nonCollapsed.length) match=nonCollapsed
      }
      if(s===cfg.submit&&match.length===1&&typeof isCollapsedSubmitButton==='function'&&isCollapsedSubmitButton(match[0])){
        const allSub=all(s)
        if(allSub.some(el=>!isCollapsedSubmitButton(el))){
          const ed=all(cfg.text)[0]||document.querySelector?.('[contenteditable="true"]')
          ed?.focus?.()
          ed?.click?.()
          throw Error('输入栏已折叠，正在展开')
        }
      }
      if(!match.length && s===cfg.text) match=all('textarea,[contenteditable=true],[contenteditable=plaintext-only]').filter(visible)
      if(!match.length && s===cfg.submit){
        const allSub=all(s)
        if(allSub.length&&typeof isCollapsedSubmitButton==='function'&&allSub.some(el=>!isCollapsedSubmitButton(el))){
          const ed=all(cfg.text)[0]||document.querySelector?.('[contenteditable="true"]')
          ed?.focus?.()
          ed?.click?.()
          throw Error('输入栏已折叠，正在展开')
        }
        match=all('button,[role=button]').filter(el=>visible(el)&&(el.title==='生成'||(el.innerText||'').trim()==='生成'))
      }
      if(match.length!==1) throw Error('无法确认'+(s===cfg.text?'提示词框':s===cfg.submit?'生成按钮':'上传入口')+'，请检查即梦页面')
      return match[0]
    }
    function generateControl(){
      const b=one(cfg.submit)
      if(b.getAttribute('aria-label')!=='生成'&&(b.innerText||'').trim()!=='生成'&&b.title!=='生成') throw Error('未确认是「生成」按钮，已停止')
      if(b.disabled||b.matches(':disabled,[aria-disabled=true],[aria-busy=true],[inert]')||getComputedStyle(b).pointerEvents==='none') return null
      return b
    }
    function nonPromptText(){
      if(!document.createTreeWalker||!document.body) return document.body?.innerText||''
      const out=[],walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
      while(walker.nextNode()){
        const text=walker.currentNode.textContent?.trim()
        if(!text) continue
        const el=walker.currentNode.parentElement
        if(!el||el.closest?.('script,style,noscript,template,#jingdui-video-panel,[aria-label="提示词"],[class*="record-header"],[class*="no-task"]')) continue
        let hidden=false
        for(let n=el;n&&n!==document.body;n=n.parentElement){
          const st=getComputedStyle(n)
          if(st.display==='none'||st.visibility==='hidden'){hidden=true;break}
        }
        if(!hidden) out.push(text)
      }
      return out.join(' ')
    }
    const percentBadges=()=>all('[class*="progress-badge"],[class*="loading-progress"]').filter(el=>visible(el)&&/^\d{1,3}%$/.test((el.innerText||'').trim()))
    const occupied=()=>
      all('[aria-label="取消生成"],[aria-label="取消排队"],[aria-label*="生成中"],[alt*="生成中"],[data-ccfmp-content-type="generating"],[data-ccfmp-feed-data-status="pending"],video[data-generate-handoff-ignore="true"]').some(visible)||
      percentBadges().length>0||
      generationPending(nonPromptText())
    function isResultMedia(el){
      if(wantImage){
        const src=el.currentSrc||el.src||''
        if(!src||src.startsWith('blob:')||src.startsWith('data:')||/vlabstatic\.com|avatar|icon/i.test(src)) return false
        if(el.closest?.('[aria-label="生成"],#jingdui-video-panel,[class*="loading-container"],[data-ccfmp-content-type="generating"],[data-ccfmp-feed-data-status="pending"]')) return false
        return !!el.closest?.('[data-generated-record-key]')||el.getBoundingClientRect?.().width>=120
      }
      const src=el.currentSrc||el.src||el.querySelector?.('source')?.src||''
      if(!src||/vlabstatic\.com|record-loading-animation/i.test(src)) return false
      if(el.hasAttribute?.('data-generate-handoff-ignore')) return false
      if(el.matches?.('[class*="loading-animation"]')) return false
      if(el.closest?.('[class*="loading-container"],[class*="animation-wrapper"],[data-ccfmp-content-type="generating"],[data-ccfmp-feed-data-status="pending"]')) return false
      return true
    }
    const resultSel=wantImage?'[data-generated-record-key] img, img':cfg.result
    const mediaId=el=>{
      if(!isResultMedia(el)) return ''
      const src=el.currentSrc||el.src||el.querySelector?.('source')?.src||''
      const tos=/\/tos-[^/?]+\/([^/?~]{16,})/.exec(src)
      const recKey=el.closest?.('[data-generated-record-key]')?.dataset?.generatedRecordKey
      return tos?(recKey?recKey+':'+tos[1]:tos[1]):src
    }
    function rawText(el){
      if(!el.isContentEditable) return el.value||''
      let text=el.innerText||''
      if(el.querySelector?.('.document-placeholder-widget,[class*="document-placeholder"]')&&el.cloneNode){
        const copy=el.cloneNode(true)
        copy.querySelectorAll('.document-placeholder-widget,[class*="document-placeholder"]').forEach(n=>n.remove())
        text=copy.innerText||copy.textContent||''
      }
      const compact=text.replace(/[\s\u200b-\u200f\ufeff]/g,'')
      if(!compact||/^使用@?快速调用参考内容[，,]?例如[：:]?@?图片1模仿@?视频1的动作[，,]?音色参考@?音频1[。.]?$/.test(compact)) return ''
      return text
    }
    function emptyEditor(el){
      return !rawText(el).replace(/[\s\u200b-\u200f\ufeff]/g,'')
    }
    if(op==='ready') return !!generateControl()
    if(op==='occupied') return occupied()
    if(op==='progressInfo'){
      const badges=percentBadges().map(n=>(n.innerText||'').trim()).filter(Boolean)
      const percent=badges.length?badges[badges.length-1]:null
      const text=nonPromptText().replace(/\s+/g,'')
      const queued=!percent&&/排队中|正在排队|等待提交中|生成队列拥挤|取消排队/.test(text)
      return {percent,queued,badges}
    }
    if(op==='diagnose'){
      let editorInfo={found:false},btnInfo={found:false},zeroInfo={ok:false},refInfo={areaFound:false}
      let editorEl=null,btnEl=null
      try{
        editorEl=one(cfg.text)
        const txt=rawText(editorEl)
        editorInfo={found:true,isContentEditable:!!editorEl.isContentEditable,empty:emptyEditor(editorEl),length:txt.length,preview:txt.slice(0,80)}
      }catch(e){editorInfo={found:false,error:e.message}}
      try{
        btnEl=one(cfg.submit)
        btnInfo={found:true,ready:!!generateControl(),disabled:!!btnEl.disabled,ariaDisabled:btnEl.getAttribute('aria-disabled')}
      }catch(e){btnInfo={found:false,error:e.message}}
      if(btnEl){
        const parts=typeof readQuote==='function'?readQuote(btnEl):[]
        try{verifyZeroCost(btnEl);zeroInfo={ok:true,quoteParts:parts}}
        catch(e){zeroInfo={ok:false,error:e.message,quoteParts:parts}}
      }
      if(editorEl){
        const r=references(editorEl)
        refInfo={
          areaFound:!!r.area,empty:!!r.empty,
          removes:r.buttons?.length||0,previews:r.previews?.length||0,thumbs:r.thumbs?.length||0,
          refItems:r.refItems?.length||0,
          count:r.panel?.count??null,imageCount:r.panel?.imageCount??null,
          expanded:!!r.panel?.expanded,hasClearButton:!!r.panel?.clear,
          hasExpandButton:!!(r.panel?.expand||r.panel?.hoverTrigger),hasHoverTrigger:!!r.panel?.hoverTrigger
        }
      }
      let scrollDistFromBottom=null
      const list=document.querySelector?.('[data-record-list-container],.record-virtual-list')
      for(let n=list;n&&n!==document.body;n=n.parentElement){
        if(n.scrollHeight>n.clientHeight&&/(auto|scroll)/.test(getComputedStyle(n).overflowY)){
          scrollDistFromBottom=Math.round(n.scrollHeight-n.scrollTop-n.clientHeight)
          break
        }
      }
      const vids=all(resultSel)
      return {
        ts:new Date().toISOString(),
        url:location.href,
        routeOk:true,
        creationMode:modeEl?.innerText?.trim()||null,
        model:document.querySelector?.('[aria-label="模型"]')?.innerText?.trim()||null,
        editor:editorInfo,
        generateButton:btnInfo,
        zeroCost:zeroInfo,
        occupied:{
          active:occupied(),
          generatingCards:all('[data-ccfmp-content-type="generating"]').filter(visible).length,
          percentBadges:percentBadges().map(n=>(n.innerText||'').trim()),
          cancelButtons:all('[aria-label="取消生成"],[aria-label="取消排队"]').filter(visible).length
        },
        references:refInfo,
        feed:{
          recordCards:all('[data-generated-record-key],[class*="record-tFYtVA"]').length,
          resultVideos:vids.filter(isResultMedia).length,
          loadingVideos:vids.length-vids.filter(isResultMedia).length,
          scrollDistFromBottom
        }
      }
    }
    function scrollFeedToBottom(){
      const list=document.querySelector?.('[data-record-list-container],.record-virtual-list')
      for(let n=list;n&&n!==document.body;n=n.parentElement){
        if(n.scrollHeight-n.scrollTop-n.clientHeight>160&&/(auto|scroll)/.test(getComputedStyle(n).overflowY)){
          n.scrollTop=n.scrollHeight
          return true
        }
      }
      return false
    }
    if(op==='scrollFeedBottom') return scrollFeedToBottom()
    if(op==='submitToast'){
      const alerts=all('[role="alert"],.lv-message-error,.lv-message-warning,[data-sonner-toast],[class*="toast"],[class*="message-notice"]')
      for(const el of alerts){
        if(!visible(el)||el.closest?.('#jingdui-video-panel')||el.closest?.('[data-generated-record-key]')) continue
        const txt=(el.innerText||el.textContent||'').trim()
        if(!txt) continue
        if(typeof isSubmissionRejectToast==='function'&&isSubmissionRejectToast(txt)){
          return typeof extractFailureReason==='function'?extractFailureReason(txt,txt.slice(0,96)):txt.slice(0,96)
        }
      }
      return null
    }
    const failMarkerSel='[data-ccfmp-feed-data-status="failed"],[data-ccfmp-feed-data-status="error"],[data-ccfmp-content-type="failed"],[data-ccfmp-content-type="error"],[data-status="failed"],[data-status="error"],[class*="failed-"],[class*="fail-card"],[class*="error-card"],[class*="generate-fail"],[class*="generation-fail"]'
    function extractCardFailure(card,promptText=''){
      if(!card) return null
      const selfFailed=!!card.matches?.('[data-ccfmp-feed-data-status="failed"],[data-ccfmp-feed-data-status="error"],[data-ccfmp-content-type="failed"],[data-ccfmp-content-type="error"],[data-status="failed"],[data-status="error"]')
      const errNode=card.querySelector?.(failMarkerSel)||null
      const hasErrNode=selfFailed||(errNode&&visible(errNode))
      let nonPromptBody=''
      if(card.cloneNode){
        try{
          const copy=card.cloneNode(true)
          copy.querySelectorAll?.('[class*="record-header"],[aria-label="提示词"],[class*="prompt"]').forEach(n=>n.remove())
          nonPromptBody=copy.innerText||copy.textContent||''
        }catch{}
      }
      if(!nonPromptBody) nonPromptBody=String(card.innerText||'')
      const pStr=String(promptText||'').trim()
      if(pStr){
        if(nonPromptBody.includes(pStr)){
          nonPromptBody=nonPromptBody.replace(pStr,' ')
        }else if(pStr.length>=20){
          const head=pStr.slice(0,80)
          if(nonPromptBody.includes(head)) nonPromptBody=nonPromptBody.replace(head,' ')
        }
      }
      const errNodeText=(errNode?.innerText||errNode?.textContent||'').trim()
      const textFailed=typeof generationFailedText==='function'
        ?(generationFailedText(errNodeText)||generationFailedText(nonPromptBody))
        :/生成失败|任务失败|违规|审核未通过|failed/i.test(errNodeText+' '+nonPromptBody)
      if(!hasErrNode&&!textFailed) return null
      const reason=typeof extractFailureReason==='function'
        ?extractFailureReason(errNodeText||nonPromptBody,'即梦生成失败')
        :((errNodeText||nonPromptBody).trim().slice(0,96)||'即梦生成失败')
      return {failed:true,reason}
    }
    if(op==='probeShot'){
      const info=typeof data==='string'?{prompt:data}:data||{}
      const compact=s=>(s||'').replace(/[\s\u200b-\u200f\ufeff]/g,'').replace(/[@＠](?=(?:图片|图|视频|音频|素材)\d+)/g,'')
      const excluded=new Set(Array.isArray(info.excludeMediaIds)?info.excludeMediaIds.filter(Boolean):[])
      const oldKeySet=new Set(Array.isArray(info.oldKeys)?info.oldKeys.filter(Boolean):[])
      const target=compact(info.prompt)
      const anchor=compact(info.plainAnchor||'')
      const inspectCardState=card=>{
        const badge=card.querySelector?.('[class*="progress-badge"],[class*="cancel-queue"],[data-ccfmp-content-type="generating"],[aria-label="取消生成"],[aria-label="取消排队"]')
        const loadingVid=card.querySelector?.('video[data-generate-handoff-ignore="true"],[class*="loading-animation"]')
        const cardPending=(badge&&visible(badge)&&(/^\d{1,3}%$/.test((badge.innerText||'').trim())||generationPending(badge.innerText||'')||badge.matches?.('[data-ccfmp-content-type="generating"],[aria-label="取消生成"],[aria-label="取消排队"]')))||
          !!(loadingVid&&visible(loadingVid))
        const mediaEls=[...(card.querySelectorAll?.(resultSel)||[])].filter(isResultMedia)
        const ids=mediaEls.map(mediaId).filter(id=>id&&!excluded.has(id))
        const pendingText=generationPending(card.innerText||'')
        const failure=(!cardPending&&!pendingText&&!ids.length)?extractCardFailure(card,info.prompt||''):null
        return {cardPending,ids,pendingText,failure}
      }
      if(target||anchor){
        const longPrefix=target.slice(0,80),shortPrefix=target.slice(0,28)
        function probeByPrefix(prefix){
          if(!prefix) return {readyIds:[],generatingHit:false,failedHit:null}
          const readyIds=new Set()
          let generatingHit=false
          let failedHit=null
          const cards=all('[data-generated-record-key]')
          if(cards.length){
            for(const card of cards){
              const recKey=card.dataset?.generatedRecordKey||null
              if(recKey&&oldKeySet.has(recKey)) continue
              if(!compact(card.innerText||'').includes(prefix)) continue
              const st=inspectCardState(card)
              if(st.ids.length&&!st.cardPending){
                for(const id of st.ids) readyIds.add(id)
              }else if(st.cardPending||st.pendingText){
                generatingHit=true
              }else if(st.failure){
                failedHit={reason:st.failure.reason,recordKey:recKey}
              }
            }
          }else{
            for(const el of all(resultSel).filter(isResultMedia)){
              for(let node=el.parentElement;node&&node!==document.body;node=node.parentElement){
                if(node.querySelector?.(cfg.text)) break
                if(node.querySelectorAll?.(resultSel).length>1) break
                if(compact(node.innerText||'').includes(prefix)){
                  const id=mediaId(el)
                  if(id&&!excluded.has(id)) readyIds.add(id)
                  break
                }
              }
            }
          }
          return {readyIds:[...readyIds],generatingHit,failedHit}
        }
        let res=longPrefix?probeByPrefix(longPrefix):{readyIds:[],generatingHit:false,failedHit:null}
        if(!res.readyIds.length&&!res.generatingHit&&!res.failedHit&&anchor&&anchor.length>=24){
          res=probeByPrefix(anchor.slice(0,80))
        }
        if(!res.readyIds.length&&!res.generatingHit&&!res.failedHit&&longPrefix&&longPrefix!==shortPrefix){
          const headers=all('[class*="record-header"]')
          if(!headers.length||headers.every(h=>compact(h.innerText||'').length<80)){
            res=probeByPrefix(shortPrefix)
          }
        }
        if(res.readyIds.length) return {state:'ready',mediaIds:res.readyIds,pageOccupied:occupied()}
        if(res.generatingHit) return {state:'generating',mediaIds:[],pageOccupied:true}
        if(res.failedHit) return {state:'failed',mediaIds:[],failReason:res.failedHit.reason,recordKey:res.failedHit.recordKey||null,pageOccupied:occupied()}
      }
      const stems=(Array.isArray(info.fileNames)?info.fileNames:[])
        .map(n=>compact(String(n||'').replace(/\.[a-z0-9]{2,5}$/i,'')))
        .filter(Boolean)
      const hasDescriptiveStem=stems.some(s=>s.length>=6)||stems.join('').length>=12
      if(stems.length&&hasDescriptiveStem){
        const cards=all('[data-generated-record-key]')
        const expectedLen=typeof info.promptLength==='number'&&info.promptLength>0?info.promptLength:0
        let matched=cards.filter(card=>{
          const recKey=card.dataset?.generatedRecordKey||null
          if(recKey&&oldKeySet.has(recKey)) return false
          const text=compact(card.innerText||'')
          return stems.every(st=>text.includes(st))
        })
        if(matched.length&&expectedLen>0){
          const tol=Math.max(380,Math.round(expectedLen*0.22))
          const lenFiltered=matched.filter(card=>{
            const rawLen=(card.innerText||'').length
            return rawLen<180||Math.abs(rawLen-expectedLen)<=tol
          })
          if(lenFiltered.length) matched=lenFiltered
        }
        const unclaimed=matched.filter(card=>{
          const st=inspectCardState(card)
          return st.cardPending||st.pendingText||st.ids.length>0||!!st.failure
        })
        if(unclaimed.length===1){
          const st=inspectCardState(unclaimed[0])
          if(st.ids.length&&!st.cardPending) return {state:'ready',mediaIds:st.ids,matchedBy:'fileNames',pageOccupied:occupied()}
          if(st.cardPending||st.pendingText) return {state:'generating',mediaIds:[],matchedBy:'fileNames',pageOccupied:true}
          if(st.failure) return {state:'failed',mediaIds:[],matchedBy:'fileNames',failReason:st.failure.reason,recordKey:unclaimed[0].dataset?.generatedRecordKey||null,pageOccupied:occupied()}
        }
      }
      return {state:'not_found',mediaIds:[],pageOccupied:occupied()}
    }
    if(op==='poll'){
      if(occupied()) return []
      const info=typeof data==='string'?{prompt:data}:data||{}
      const oldKeys=new Set(info.oldKeys||[])
      const compact=s=>(s||'').replace(/[\s\u200b-\u200f\ufeff]/g,'').replace(/[@＠](?=(?:图片|图|视频|音频|素材)\d+)/g,'')
      const target=compact(info.prompt)
      const anchor=compact(info.plainAnchor||'')
      const longPrefix=target.slice(0,80),shortPrefix=target.slice(0,28)
      const findMatches=prefix=>{
        if(!prefix) return []
        return [...new Set(all(resultSel).filter(isResultMedia).flatMap(el=>{
          const rec=el.closest?.('[data-generated-record-key]')
          if(rec?.dataset?.generatedRecordKey&&oldKeys.has(rec.dataset.generatedRecordKey)) return []
          for(let node=el.parentElement;node&&node!==document.body;node=node.parentElement){
            if(node.querySelector?.(cfg.text)) break
            if(!rec&&node.querySelectorAll?.(resultSel).length>1) break
            if(rec&&node.parentElement?.querySelectorAll?.('[data-generated-record-key]').length>1&&!node.matches?.('[data-generated-record-key]')) break
            if(compact(node.innerText||'').includes(prefix)){
              const badge=node.querySelector?.('[class*="progress-badge"],[class*="cancel-queue"],[data-ccfmp-content-type="generating"]')
              if(badge&&visible(badge)&&(/^\d{1,3}%$/.test((badge.innerText||'').trim())||generationPending(badge.innerText||''))) return []
              return [mediaId(el)]
            }
            if(rec&&node===rec) break
          }
          return []
        }).filter(Boolean))]
      }
      let found=findMatches(longPrefix)
      if(!found.length&&anchor&&anchor.length>=24){
        found=findMatches(anchor.slice(0,80))
      }
      if(!found.length&&longPrefix!==shortPrefix){
        const headers=all('[class*="record-header"]')
        if(!headers.length||headers.every(h=>compact(h.innerText||'').length<80)) found=findMatches(shortPrefix)
      }
      if(!found.length){
        const findFailedCard=prefix=>{
          if(!prefix) return null
          const cards=all('[data-generated-record-key]')
          for(let i=cards.length-1;i>=0;i--){
            const card=cards[i]
            const recKey=card.dataset?.generatedRecordKey||null
            if(recKey&&oldKeys.has(recKey)) continue
            if(!compact(card.innerText||'').includes(prefix)) continue
            const badge=card.querySelector?.('[class*="progress-badge"],[class*="cancel-queue"],[data-ccfmp-content-type="generating"],[aria-label="取消生成"],[aria-label="取消排队"]')
            const loadingVid=card.querySelector?.('video[data-generate-handoff-ignore="true"],[class*="loading-animation"]')
            const cardPending=(badge&&visible(badge)&&(/^\d{1,3}%$/.test((badge.innerText||'').trim())||generationPending(badge.innerText||'')||badge.matches?.('[data-ccfmp-content-type="generating"],[aria-label="取消生成"],[aria-label="取消排队"]')))||
              !!(loadingVid&&visible(loadingVid))
            if(cardPending||generationPending(card.innerText||'')) continue
            const mediaEls=[...(card.querySelectorAll?.(resultSel)||[])].filter(isResultMedia)
            if(mediaEls.length) continue
            const failure=extractCardFailure(card,info.prompt||'')
            if(failure) return {reason:failure.reason,recordKey:recKey}
          }
          return null
        }
        const failedCard=findFailedCard(longPrefix)||(anchor&&anchor.length>=24?findFailedCard(anchor.slice(0,80)):null)||
          (longPrefix!==shortPrefix&&(!all('[class*="record-header"]').length||all('[class*="record-header"]').every(h=>compact(h.innerText||'').length<80))?findFailedCard(shortPrefix):null)
        if(failedCard){
          throw Object.assign(Error('生成失败：'+failedCard.reason),{
            generationFailed:true,
            failReason:failedCard.reason,
            recordKey:failedCard.recordKey||null
          })
        }
        scrollFeedToBottom()
      }
      return found
    }
    if(op==='mediaInfo'){
      const info=typeof data==='object'&&data?data:{}
      const targetIsImg=info.mediaType?info.mediaType==='image':wantImage
      const targetSel=targetIsImg?'[data-generated-record-key] img, img':cfg.result
      const isTargetEl=el=>{
        if(targetIsImg){
          const src=el.currentSrc||el.src||''
          if(!src||src.startsWith('blob:')||src.startsWith('data:')||/vlabstatic\.com|avatar|icon/i.test(src)) return false
          if(el.closest?.('[aria-label="生成"],#jingdui-video-panel,[class*="loading-container"],[data-ccfmp-content-type="generating"],[data-ccfmp-feed-data-status="pending"]')) return false
          return !!el.closest?.('[data-generated-record-key]')||el.getBoundingClientRect?.().width>=120
        }
        const src=el.currentSrc||el.src||el.querySelector?.('source')?.src||''
        if(!src||/vlabstatic\.com|record-loading-animation/i.test(src)) return false
        if(el.hasAttribute?.('data-generate-handoff-ignore')) return false
        if(el.matches?.('[class*="loading-animation"]')) return false
        if(el.closest?.('[class*="loading-container"],[class*="animation-wrapper"],[data-ccfmp-content-type="generating"],[data-ccfmp-feed-data-status="pending"]')) return false
        return true
      }
      const elSrc=el=>targetIsImg?(el.currentSrc||el.src||''):(el.currentSrc||el.src||el.querySelector?.('source')?.src||'')
      const elMediaId=el=>{
        if(!isTargetEl(el)) return ''
        const src=elSrc(el)
        const tos=/\/tos-[^/?]+\/([^/?~]{16,})/.exec(src)
        const recKey=el.closest?.('[data-generated-record-key]')?.dataset?.generatedRecordKey
        return tos?(recKey?recKey+':'+tos[1]:tos[1]):src
      }
      const guessExt=url=>{
        if(/mime_type=video_webm|\.webm(?:[?#]|$)/i.test(url)) return 'webm'
        if(/mime_type=video_mp4|\.mp4(?:[?#]|$)/i.test(url)) return 'mp4'
        if(/\.png(?:[?#~]|$)/i.test(url)) return 'png'
        if(/\.jpe?g(?:[?#~]|$)/i.test(url)) return 'jpg'
        if(/\.webp(?:[?#~]|$)/i.test(url)) return 'webp'
        return targetIsImg?'png':'mp4'
      }
      const rawMid=String(info.mediaId||'')
      const colonIdx=rawMid&&!/^https?:\/\//i.test(rawMid)?rawMid.indexOf(':'):-1
      const targetRecKey=info.recordKey||(colonIdx>0?rawMid.slice(0,colonIdx):null)
      const cards=all('[data-generated-record-key]')
      let matchedCard=targetRecKey?(cards.find(c=>c.dataset?.generatedRecordKey===targetRecKey)||null):null
      let matchedEls=[]
      if(matchedCard){
        matchedEls=[...(matchedCard.querySelectorAll?.(targetSel)||[])].filter(isTargetEl)
      }
      if(!matchedEls.length&&rawMid){
        const hit=all(targetSel).filter(isTargetEl).find(el=>{
          const mid=elMediaId(el)
          return mid===rawMid||(colonIdx>0&&mid.endsWith(rawMid.slice(colonIdx)))
        })
        if(hit){
          matchedCard=hit.closest?.('[data-generated-record-key]')||matchedCard
          matchedEls=matchedCard?[...(matchedCard.querySelectorAll?.(targetSel)||[])].filter(isTargetEl):[hit]
        }
      }
      if(!matchedEls.length&&(info.prompt||info.plainAnchor)){
        const compact=s=>(s||'').replace(/[\s\u200b-\u200f\ufeff]/g,'').replace(/[@＠](?=(?:图片|图|视频|音频|素材)\d+)/g,'')
        const target=compact(info.prompt)
        const anchor=compact(info.plainAnchor||'')
        const longPrefix=target.slice(0,80),shortPrefix=target.slice(0,28)
        const oldKeySet=new Set(info.oldKeys||[])
        const oldSet=new Set(info.old||[])
        const findCardByPrefix=prefix=>{
          if(!prefix) return null
          for(let i=cards.length-1;i>=0;i--){
            const card=cards[i]
            if(oldKeySet.has(card.dataset?.generatedRecordKey)) continue
            if(!compact(card.innerText||'').includes(prefix)) continue
            const els=[...(card.querySelectorAll?.(targetSel)||[])].filter(el=>isTargetEl(el)&&!oldSet.has(elMediaId(el)))
            if(els.length) return {card,els}
          }
          return null
        }
        const byPrompt=findCardByPrefix(longPrefix)||(anchor.length>=24?findCardByPrefix(anchor.slice(0,80)):null)||(longPrefix!==shortPrefix?findCardByPrefix(shortPrefix):null)
        if(byPrompt){matchedCard=byPrompt.card;matchedEls=byPrompt.els}
      }
      const seenUrls=new Set()
      const items=[]
      for(const el of matchedEls){
        const url=elSrc(el)
        if(!/^https?:\/\//i.test(url)||seenUrls.has(url)) continue
        seenUrls.add(url)
        items.push({
          url,
          format:guessExt(url),
          mediaId:elMediaId(el)||null,
          source:'dom',
          watermarkFree:!/display_watermark/i.test(url)
        })
      }
      return {
        surface:'generate',
        recordKey:matchedCard?.dataset?.generatedRecordKey||targetRecKey||null,
        mediaType:targetIsImg?'image':'video',
        items
      }
    }
    const needZero=()=>cfg.jimeng!==false&&!cfg.skipZeroCost
    const free=()=>verifyZeroCost(one(cfg.submit))
    if(['check','remove','upload','write','submit'].includes(op)) cfg.draftController?.abort()
    if(['check','remove','upload','write'].includes(op)&&needZero()) free()
    function uploadInput(n){
      if(!all(cfg.upload).length) return null
      const input=one(cfg.upload,true)
      if(!input.matches('input[type=file]')||input.disabled||(!input.multiple&&n>1)) throw Error('检查图片控件及多图支持')
      return input
    }
    if(op==='check'){
      if(!one(cfg.text).matches('textarea,input[type=text],input:not([type]),[contenteditable=true],[contenteditable=plaintext-only]')) throw Error('未识别到文本输入框')
      uploadInput(data)
      return true
    }
    if(cfg.error&&all(cfg.error).some(visible)) throw Error('网页出现错误提示，请查看原页面')
    if(op==='busy') return cfg.busy?all(cfg.busy).some(visible):false
    if(op==='remove'){
      const editor=one(cfg.text)
      const refs=references(editor)
      if(!refs.area) return data.openWait||data.bulkWait?'more':'empty'
      if(!refs.panel.expand&&!refs.panel.clear&&!refs.panel.count&&!refs.buttons.length&&
         !refs.previews.length&&!data.openWait&&!data.bulkWait) return 'empty'
      return clearRef(editor,data,refs)
    }
    if(op==='upload'){
      if(!data.length) return 0
      const dt=new DataTransfer()
      for(const file of data) dt.items.add(file)
      function checkFiles(files){
        if(files?.length!==data.length || !data.every((f,i)=>files[i].name===f.name &&
          files[i].size===f.size&&files[i].lastModified===f.lastModified)) throw Error('传入图片与当前镜头不一致')
      }
      const el=uploadInput(data.length)
      if(!el){
        const target=one(cfg.text)
        target.focus()
        const event=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})
        checkFiles(event.clipboardData?.files)
        if(needZero()) free()
        target.dispatchEvent(event)
      }else{
        if(needZero()) free()
        el.files=dt.files
        checkFiles(el.files)
        for(const name of ['input','change']) el.dispatchEvent(new Event(name,{bubbles:true}))
      }
      return data.length
    }
    function replaceText(el,value){
      const norm=s=>(s||'').replace(/\s+/g,' ').trim()
      el.focus?.()
      if(el.isContentEditable){
        if(!value&&emptyEditor(el)) return
        const range=document.createRange()
        const p=emptyEditor(el)&&el.querySelector?.('p')
        if(p){
          range.selectNodeContents(p)
          range.collapse?.(false)
        }else{
          range.selectNodeContents(el)
        }
        const sel=getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
        const ok=document.execCommand(value?'insertText':'delete',false,value)
        if(!value&&(!emptyEditor(el)||el.querySelector?.('[data-type="mention"],[class*="mention"][contenteditable="false"]'))){
          try{document.execCommand('selectAll',false,null)}catch{}
          try{document.execCommand('delete',false,'')}catch{}
          if(!emptyEditor(el)&&typeof InputEvent==='function'){
            const r2=document.createRange()
            r2.selectNodeContents(el)
            sel.removeAllRanges()
            sel.addRange(r2)
            el.dispatchEvent?.(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'deleteContentBackward'}))
          }
        }
        if(ok&&norm(rawText(el))===norm(value)) return
        if(!emptyEditor(el)){
          const clearRange=document.createRange()
          clearRange.selectNodeContents(el)
          sel.removeAllRanges()
          sel.addRange(clearRange)
          document.execCommand('delete',false,'')
        }
        if(value&&typeof DataTransfer==='function'&&typeof ClipboardEvent==='function'){
          const dt=new DataTransfer()
          dt.setData?.('text/plain',value)
          el.dispatchEvent?.(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
        }
        if(!ok&&norm(rawText(el))!==norm(value)) throw Error('富文本编辑器不支持写入')
      }else{
        const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value)
        el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:value?'insertText':'deleteContentBackward',data:value}))
        el.dispatchEvent(new Event('change',{bubbles:true}))
      }
    }
    if(op==='write'){replaceText(one(cfg.text),data);return true}
    function referenceArea(el){
      const area=el.closest?.('[aria-label="生成"]')
      if(area) return area
      for(let node=el.parentElement;node&&node!==document.body;node=node.parentElement){
        if(node.querySelector(cfg.result)) break
        if((cfg.remove&&node.querySelector(cfg.remove))||node.querySelector(cfg.submit)||node.querySelector('button[title="生成"]')) return node
      }
    }
    // Search only within the current composer. Ignore prompt text and unrelated cards.
    function materialPanel(el,area,thumbs,previews){
      const compact=s=>(s||'').replace(/[\s\u200b]/g,'').replace(/（/g,'(').replace(/）/g,')')
      const labels=node=>[node.getAttribute?.('aria-label'),node.getAttribute?.('title'),
        node.getAttribute?.('data-tooltip'),node.getAttribute?.('data-title'),node.innerText,
        ...(node.getAttribute?.('aria-describedby')||'').split(/\s+/).filter(Boolean)
          .map(id=>document.getElementById(id)?.innerText)].map(compact).filter(Boolean)
      const isDisabledControl=node=>{
        if(!node) return true
        const cls=typeof node.className==='string'?node.className:''
        if(node.disabled||/\blv-btn-disabled\b/.test(cls)) return true
        const ariaDis=node.getAttribute?.('aria-disabled')
        if(ariaDis==='true'||node.getAttribute?.('data-disabled')==='true') return true
        return false
      }
      const unsafe='a[href],input,textarea,form button[type=submit],[contenteditable=true],[inert],[aria-disabled=true],:disabled,.lv-btn-disabled,'+cfg.submit
      const safe=node=>node && node!==area && area.contains(node)&&!el.contains(node)&&
        !node.contains(el)&&!isDisabledControl(node)&&!node.closest?.(unsafe)&&
        !node.querySelector?.(cfg.submit+',input[type=file],:disabled,[aria-disabled=true],.lv-btn-disabled')&&
        visible(node)&&typeof node.click==='function'&&getComputedStyle(node).pointerEvents!=='none'&&
        !labels(node).some(s=>/^(?:[+＋]|上传|添加|生成|重新生成|取消生成|取消排队|提交|收起)/.test(s))&&
        !(node.tagName==='BUTTON'&&node.form&&node.type==='submit')
      const open=new Set(),clear=new Set()
      let allCount=null,imageCount=null,otherMedia=false
      const controls=area.querySelectorAll('button,[role=button],[role=tab],[aria-label],[title],[data-tooltip],[data-title],[aria-describedby],span,div')
      for(const node of controls){
        if(el.contains(node)||node.contains(el)||!visible(node)) continue
        for(const label of labels(node)){
          const count=/^(全部|图片)\((\d{1,3})\)$/.exec(label)
          if(count){
            if(count[1]==='全部') allCount=Number(count[2])
            else imageCount=Number(count[2])
            continue
          }
          if(/^(视频|音频)\([1-9]\d*\)$/.test(label)) otherMedia=true
          const isClear=label==='清空全部素材'
          const isExpand=!isClear&&/^(?:查看全部|展开全部|展开)(?:参考)?(?:素材|图片|参考图)?(?:面板|区)?(?:\(\d+\))?$/.test(label)
          if(!isClear&&!isExpand) continue
          const buttonAnc=node.closest?.('button,[role=button]')||null
          // Never fall back to a wrapper div/span that encloses child buttons (e.g. header-actions wrapping disabled clear button)
          const control=buttonAnc||(node.querySelector?.('button,[role=button]')?null:node)
          if(control&&safe(control)) (isClear?clear:open).add(control)
        }
      }
      function unique(nodes){
        const inner=[...nodes].filter(n=>![...nodes].some(other=>n!==other&&n.contains(other)))
        return inner.length===1?inner[0]:(inner[0]||null)
      }
      const count=allCount??imageCount
      const mixed=otherMedia||(allCount!=null&&imageCount!=null&&allCount!==imageCount)
      const refRoot=area.querySelector?.('[data-content-generator-references]')
      const panelVisible=!!(refRoot&&/\bpanel-visible[-_]/.test(typeof refRoot.className==='string'?refRoot.className:''))
      const expanded=panelVisible||count!=null||clear.size>0
      const rawHoverTrigger=refRoot?.querySelector?.('[class*="reference-group-hover-trigger"]')||
        area.querySelector?.('[class*="reference-group-hover-trigger"]')||null
      const hoverTrigger=(!expanded&&rawHoverTrigger&&!el.contains(rawHoverTrigger)&&visible(rawHoverTrigger))?rawHoverTrigger:null
      let expand=expanded?null:unique(open)
      if(!expanded&&!open.size && thumbs.length+previews.length>1){
        const box=el.getBoundingClientRect?.()
        const tiles=[...new Set([...thumbs,...previews])].filter(n=>n?.getBoundingClientRect&&visible(n))
        const hits=new Set()
        for(const tile of tiles){
          const a=tile.getBoundingClientRect()
          if(!box||a.width<24||a.height<24||a.width>112||a.height>128||
             a.left>=box.left||a.right>box.left+20||a.bottom<box.top-30||a.top>box.top+110) continue
          for(const other of tiles){
            if(tile===other||tile.contains(other)||other.contains(tile)) continue
            const b=other.getBoundingClientRect()
            if(Math.min(a.right,b.right)-Math.max(a.left,b.left)<12||
               Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<12) continue
            let stack=tile.parentElement
            while(stack&&stack!==area&&!stack.contains(other)) stack=stack.parentElement
            if(stack&&stack!==area&&getComputedStyle(stack).pointerEvents==='none'&&stack.parentElement&&stack.parentElement!==area){
              stack=stack.parentElement
            }
            if(!safe(stack)||stack.closest('label[for],a,[role=link]')) continue
            const rect=stack.getBoundingClientRect()
            if(rect.width>128||rect.height>144||!rect.width||!rect.height) continue
            if(stack.matches('button,[role=button]')&&labels(stack).some(s=>/预览|上传|添加/.test(s))) continue
            hits.add(stack)
          }
        }
        expand=unique(hits)
      }
      return {expand,hoverTrigger,clear:unique(clear),count,imageCount,mixed,expanded}
    }
    function isUploadTile(node){
      if(!node) return false
      if(node.matches?.('[class*="reference-upload"],[aria-label="参考内容"]')) return true
      return !!(node.querySelector?.('[class*="reference-upload"],[aria-label="参考内容"]')&&
        !node.querySelector?.('img,video,audio,[aria-label="预览"],[data-native-reference-action="remove"]'))
    }
    function references(el){
      const area=referenceArea(el)
      if(!area||area===document.body||area.querySelector(cfg.result)||area.querySelector('[aria-label="重新生成"],[aria-label="取消生成"]')) return {empty:false}
      const removeSel=(cfg.remove?cfg.remove+', ':'')+
        '[data-native-reference-action="remove"],[aria-label*="移除"],[title*="移除"],button[aria-label^="Remove "],[class*="remove-material"],[class*="reference-remove"],[class*="media-remove-button"],[class*="media-delete-button"]'
      const buttons=[...new Set([...area.querySelectorAll(removeSel)])].filter(button=>{
        if(!mountedInLayout(button)||el.contains(button)||button.closest?.('[class*="reference-item-exit"]')) return false
        if(button.getAttribute?.('data-native-reference-action')==='remove') return true
        const cls=typeof button.className==='string'?button.className:''
        if(/(?:remove-material|reference-remove|media-remove-button|media-delete-button)/.test(cls)) return true
        return [button.getAttribute?.('aria-label'),button.getAttribute?.('title')].some(label=>{
          const clean=(label||'').replace(/\s+/g,'')
          return /^(?:移除[·•]?(?:参考(?:内容|图|图片|素材)|首帧|尾帧|图片|素材)?|Remove.+)$/i.test(clean)
        })
      })
      const previews=[...area.querySelectorAll('[aria-label="预览"]')].filter(p=>mountedInLayout(p)&&!el.contains(p)&&!p.closest?.('[class*="reference-item-exit"]'))
      const refItems=[...(area.querySelectorAll?.('[class*="reference-item-"]')||[])].filter(item=>{
        if(!mountedInLayout(item)||el.contains(item)||isUploadTile(item)) return false
        const cls=typeof item.className==='string'?item.className:''
        return !/reference-item-exit|reference-item-controls/.test(cls)
      })
      const thumbs=[...area.querySelectorAll('img')].filter(img=>{
        if(!visible(img)||el.contains(img)||img.closest?.('[class*="reference-item-exit"]')) return false
        const rect=img.getBoundingClientRect()
        return /参考|素材|图片|\.(png|webp|jpe?g)/i.test(img.alt||'')||
          img.src?.startsWith('blob:')||(rect.width>=32 && rect.height>=32)
      })
      const tiles=[...area.querySelectorAll('[style*="background-image"]')].filter(tile=>{
        if(!visible(tile)||el.contains(tile)||tile.closest?.('[class*="reference-item-exit"]')) return false
        const rect=tile.getBoundingClientRect()
        return tile.style.backgroundImage.includes('url(')&&rect.width>=32&&rect.height>=32&&rect.width<=180&&rect.height<=180
      })
      thumbs.push(...tiles)
      const panel=materialPanel(el,area,thumbs,previews)
      const hasAnyItem=buttons.length>0||previews.length>0||thumbs.length>0||refItems.length>0
      const empty=(panel.count===0&&!(panel.imageCount>0)&&!hasAnyItem)||
        (!panel.expand&&!panel.clear&&panel.count==null&&!hasAnyItem)
      return {area,buttons,previews,thumbs,refItems,panel,empty}
    }
    function dispatchHoverEvents(target){
      if(!target?.dispatchEvent) return
      const rect=target.getBoundingClientRect?.()
      const clientX=rect?rect.left+rect.width/2:0,clientY=rect?rect.top+rect.height/2:0
      for(const type of ['pointerover','mouseover','pointerenter','mouseenter','pointermove','mousemove']){
        const EventType=type.startsWith('pointer')&&typeof PointerEvent==='function'?PointerEvent:MouseEvent
        target.dispatchEvent(new EventType(type,{bubbles:!type.endsWith('enter'),view:window,
          pointerType:'mouse',clientX,clientY,composed:true}))
      }
    }
    function clearRef(el,step,known){
      if(cfg.busy&&all(cfg.busy).some(visible)) return 'wait'
      // Check if an Arco popconfirm / dialog popped up asking to confirm bulk clear
      const confirmBtn=[...(document.querySelectorAll?.('.lv-popconfirm button,.lv-modal button,[role="dialog"] button')||[])]
        .find(b=>visible(b)&&!b.disabled&&/^(?:清空|确定|确认|确认清空)$/.test((b.innerText||'').trim()))
      if(confirmBtn&&!areaContainsSubmit(confirmBtn)){
        step.activity='正在确认清空全部素材…'
        confirmBtn.click()
        return 'more'
      }
      const refs=known||references(el)
      if(!refs.area) return 'blocked'
      const panel=refs.panel
      if(step.openWait>0&&!panel.clear){
        step.openWait--
        return 'more'
      }
      if(step.bulkWait>0){
        step.bulkWait--
        return 'more'
      }
      step.remaining=panel.count??(refs.refItems?.length||refs.thumbs.length||refs.buttons.length||null)
      if(panel.mixed) return 'mixed'
      if(refs.empty) return 'empty'
      // In Jimeng 2026 collapsed fan layout, hovering reference-group-hover-trigger opens the expanded panel with「清空全部素材」!
      if(!panel.expanded&&panel.hoverTrigger&&!step.hoveredTrigger){
        step.hoveredTrigger=true
        step.openWait=2
        step.activity='正在展开折叠参考图面板…'
        dispatchHoverEvents(panel.hoverTrigger)
        if(panel.hoverTrigger.parentElement&&panel.hoverTrigger.parentElement!==refs.area){
          dispatchHoverEvents(panel.hoverTrigger.parentElement)
        }
        return 'more'
      }
      if(panel.expand&&!step.opened){
        step.opened=true
        step.openWait=3
        step.activity='正在展开参考素材面板…'
        dispatchHoverEvents(panel.expand)
        panel.expand.click()
        return 'more'
      }
      if(panel.clear&&(step.bulkTries||0)<2){
        step.openWait=0
        step.bulk=true
        step.bulkTries=(step.bulkTries||0)+1
        step.bulkWait=2
        step.usedBulk=true
        step.activity='正在清空全部素材'+(panel.count?'（'+panel.count+'）':'')+'…'
        panel.clear.click()
        return 'more'
      }
      // Click per-item remove button directly even when CSS opacity is 0 (hover-only styling)!
      const button=refs.buttons.find(b=>mountedInLayout(b)&&!b.disabled&&!b.matches?.(cfg.submit)&&
        !b.matches?.(':disabled,[aria-disabled=true],[inert],.lv-btn-disabled')&&typeof b.click==='function')
      if(button){
        if(step.removed>=24) return 'blocked'
        step.activity='正在逐张移除参考图（已移除 '+(step.removed+1)+' 张）…'
        step.removed++
        step.reveals=0
        button.click()
        return 'more'
      }
      if((step.reveals||0)>=4) return 'blocked'
      const anchors=[...new Set([panel.hoverTrigger,...(refs.refItems||[]),...refs.previews,...refs.thumbs,refs.buttons[0]?.parentElement]
        .filter(a=>a&&!isUploadTile(a)))]
      const anchor=anchors.length?anchors[(step.reveals||0)%anchors.length]:null
      if(anchor && anchor!==refs.area && refs.area.contains(anchor)){
        dispatchHoverEvents(anchor)
        // Never click preview buttons (opens lightbox) or upload tiles (opens OS file picker)
        const unsafeClick=anchor.matches?.('img,[aria-label="预览"],[class*="reference-upload"]')||!!anchor.querySelector?.('[class*="reference-upload"]')
        if((step.reveals||0)===1&&!unsafeClick&&typeof anchor.click==='function') anchor.click()
      }
      step.reveals=(step.reveals||0)+1
      return 'more'
    }
    function areaContainsSubmit(btn){
      return !!(btn?.matches?.(cfg.submit)||btn?.closest?.('[aria-label="生成"]'))
    }
    function taskSignals(){
      const controls=all('[aria-label="取消生成"],[aria-label="取消排队"],[data-ccfmp-content-type="generating"]').filter(visible).length
      const text=nonPromptText()
      const hasPct=percentBadges().length>0
      const running=controls>0||hasPct||(text.includes('等待提交中')&&text.includes('生成队列拥挤'))||
        all('[aria-label*="生成中"],[alt*="生成中"]').some(visible)||
        /排队中|正在排队|生成中(?!断)|正在生成|取消生成|取消排队/.test(text.replace(/\s+/g,''))
      return {controls,running}
    }
    function trackDraft(el){
      const area=referenceArea(el)
      const controller=typeof AbortController==='function'?new AbortController():{signal:{aborted:false},abort(){this.signal.aborted=true}}
      const draft={el,area,original:rawText(el),before:taskSignals(),controller,removed:0}
      const cancel=e=>{
        if(draft.clearing||!e.isTrusted) return
        if(e.type==='change'&&draft.cleared&&!e.target.matches?.('input[type=file]')&&
           (e.target===draft.el||e.target.closest?.('[contenteditable=true]'))&&emptyEditor(draft.el)) return
        if(e.target===draft.el||draft.area?.contains(e.target)||draft.el.contains(e.target)||
          e.target.closest?.('[aria-label="生成"],[contenteditable=true],textarea')||
          e.target.matches?.('input[type=file]')||e.type==='drop'||e.type==='paste'||e.type==='beforeinput')
          controller.abort()
      }
      for(const name of ['beforeinput','change','paste','drop','pointerdown'])
        document.addEventListener?.(name,cancel,{capture:true,signal:controller.signal})
      cfg.draftController=controller
      return draft
    }
    function beginClear(previous){
      if(previous && (previous.controller.signal.aborted||previous.controller!==cfg.draftController)) return null
      const el=one(cfg.text)
      if(previous&&!emptyEditor(el)){
        if(previous.manualClear&&previous.cleared&&references(el).empty) return {finishedImages:true}
        return null
      }
      if(!el.matches('textarea,input[type=text],input:not([type]),[contenteditable=true],[contenteditable=plaintext-only]'))
        throw Error('未识别到提示词框')
      if(cfg.busy&&all(cfg.busy).some(visible)) throw Error('图片上传中，请稍后清空')
      cfg.draftController?.abort()
      const draft=trackDraft(el)
      draft.accepted=true
      if(previous){
        draft.secondPass=true
        draft.started=Date.now()
        draft.usedBulk=previous.usedBulk
        draft.cleared=true
      }
      return draft
    }
    if(op==='beginClear') return beginClear(null)
    if(op==='restartClear') return beginClear(data)
    if(op==='cleanup'){
      const {draft:d,complete}=data
      if(d.controller.signal.aborted||cfg.draftController!==d.controller) return 'skip'
      let live
      try{live=one(cfg.text)}catch{
        if(d.started!=null && Date.now()-d.started<4000) return 'more'
        return 'skip'
      }
      const current=rawText(live)
      const hasText=!emptyEditor(live)
      if(live!==d.el){
        const unchangedManual=d.manualClear&&!d.cleared&&current===d.original
        if(d.started==null||Date.now()-d.started>24000||(hasText&&!unchangedManual)||!referenceArea(live)) return 'skip'
        d.el=live
        d.area=referenceArea(live)
        d.emptyOnce=false
      }
      if(cfg.busy&&all(cfg.busy).some(visible)){
        if(d.started!=null&&Date.now()-d.started<4000) return 'more'
        return 'busy'
      }
      if(hasText&&(d.cleared||current!==d.original)) return 'skip'
      if(!d.accepted&&!complete){
        const now=taskSignals()
        if(now.controls<=d.before.controls&&(d.before.running||d.before.controls||!now.running)) return 'wait'
      }
      d.accepted=true
      d.started??=Date.now()
      // Always clear prompt text & @mention pills FIRST so ProseMirror reference bindings release cleanly,
      // then clear all reference images and perform a second-pass verification.
      if(hasText){
        d.clearing=true
        try{
          replaceText(d.el,'')
          d.cleared=true
          if(document.activeElement===d.el) d.el.blur?.()
        }finally{d.clearing=false}
        return 'settle'
      }
      const result=clearRef(live,d)
      if(result==='empty'||result==='blocked'){
        if(!d.secondPass){
          return 'again'
        }
        if(result==='empty'){
          if(d.emptyOnce) return 'done'
          d.emptyOnce=true
          return 'settle'
        }
      }
      d.emptyOnce=false
      return result
    }
    if(!['draft','review','inspect','quote','submit'].includes(op)) throw Error('未知操作')
    const el=one(cfg.text),text=rawText(el).trim()
    const normalize=s=>s.replace(/\s+/g,' ').trim()
    if(!text) throw Error('提示词为空，请重新填写')
    if(op==='draft') return text
    if(normalize(text)!==normalize(data)) throw Error('提示词与预期不符，未提交')
    if(!gesture&&cfg.jimeng!==false){
      const area=referenceArea(el)
      const count=s=>s?area?.querySelectorAll(s).length||0:0
      const removes=count(cfg.remove),previews=count('[aria-label="预览"]')
      const verified=!(cfg.expected>0)||Math.max(removes,previews)===cfg.expected
      const folded=cfg.expected>2&&removes<=2&&previews===2&&cfg.transferred===cfg.expected
      if(op==='review') return {verified,folded}
      if(area?.querySelector('[aria-label*="上传失败"],[title*="上传失败"],[data-status="error"]')) throw Error('参考图上传失败，已暂停')
      if(!verified&&!folded) throw Error(!removes&&!previews?'输入区未检测到参考图，请检查上传结果':'请核对 '+cfg.expected+' 张参考图')
    }else if(op==='review'){
      return {verified:true,folded:false}
    }
    if(op==='inspect'||op==='review') return true
    const button=generateControl()
    if(!button||(cfg.busy&&all(cfg.busy).some(visible))) return false
    if(gesture){
      if(!isCurrentManualClick(gesture,op==='submit')) throw Error('提交凭证已过期，请重新触发')
    }else if(occupied()) return false
    if(op==='quote'){
      if(cfg.jimeng!==false){
        if(typeof isQuoteCalculating==='function'&&isQuoteCalculating(button)) return false
        verifyZeroCost(button)
      }
      return true
    }
    const old=all(resultSel).filter(isResultMedia).map(mediaId).filter(Boolean)
    const oldKeys=all('[data-generated-record-key]').map(n=>n.dataset?.generatedRecordKey).filter(Boolean)
    const model=document.querySelector?.('[aria-label="模型"]')?.innerText?.trim()||null
    let refCount=null
    try{
      const r=references(el)
      if(r.area) refCount=r.panel?.count??Math.max(r.buttons?.length||0,r.previews?.length||0,r.thumbs?.length||0)
    }catch{}
    const draft=trackDraft(el)
    let clickedAt=0
    try{
      if(cfg.jimeng!==false) verifyZeroCost(button)
      beforeClick=false
      clickedAt=Date.now()
      button.click()
    }catch(e){draft.controller.abort();throw e}
    return {old,oldKeys,draft,clickedAt,model,refCount}
  }catch(e){return {error:e.message,beforeClick,generationFailed:!!e.generationFailed,failReason:e.failReason||null,canceled:!!e.canceled}}
}
