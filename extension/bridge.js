// Runs in the page's MAIN world on jimeng.jianying.com so AI Agents (Chrome DevTools MCP,
// CDP agent-browser, Playwright, or DevTools Console) can inspect, debug, and operate 镜队,
// and resolves official watermark-free media download URLs without triggering Chrome's
// per-tab multiple-download blocker.
// Hot-replaceable when worker.js re-injects bridge.js after local file edits.
(()=>{
  if(typeof window.__jingduiBridgeCleanup==='function'){
    try{window.__jingduiBridgeCleanup()}catch{}
  }
  let seq=0
  const benefitReports=new Map()
  function pruneBenefitReports(){
    const cutoff=Date.now()-5*60*1000
    for(const [k,v] of benefitReports){
      if(!v||v.at<cutoff) benefitReports.delete(k)
    }
  }
  function findReactFiber(el){
    if(!el) return null
    const k=Object.keys(el).find(name=>name.startsWith('__reactFiber'))
    return k?el[k]:null
  }
  function findViewController(el){
    let f=findReactFiber(el)
    for(let i=0;i<24&&f;i++,f=f.return){
      if(f.memoizedProps?.viewController) return f.memoizedProps.viewController
    }
    return null
  }
  function findDownloadServiceFromVc(vc){
    if(!vc||typeof vc!=='object') return null
    const mgrKeys=['_videoOperationPluginManager','_imageOperationPluginManager',
      ...Object.keys(vc).filter(k=>/OperationPluginManager/i.test(k))]
    for(const key of mgrKeys){
      const plugins=vc[key]?._plugins
      if(!plugins) continue
      let dl=null
      if(plugins instanceof Map) dl=plugins.get('download')
      else if(Array.isArray(plugins)) dl=plugins.find(p=>p?.operationType==='download')
      else if(typeof plugins==='object') dl=plugins.download||Object.values(plugins).find(p=>p?.operationType==='download')
      if(dl?._aigcResourceDownloadService) return dl._aigcResourceDownloadService
    }
    return null
  }
  async function resolveMediaInMainWorld(req){
    const surface=req?.surface||'generate'
    const recordKey=req?.recordKey||null
    const nodeId=req?.nodeId||null
    const mediaType=req?.mediaType||'video'

    if(surface==='canvas'&&nodeId){
      const nodes=[...(document.querySelectorAll?.('[aria-roledescription="Canvas node"],.react-flow__node[data-node-id]')||[])]
      const nodeEl=nodes.find(n=>n.dataset?.nodeId===nodeId||n.dataset?.id===nodeId)||null
      if(nodeEl){
        let f=findReactFiber(nodeEl)
        for(let i=0;i<18&&f;i++,f=f.return){
          const p=f.memoizedProps
          if(!p||typeof p!=='object') continue
          const svc=findDownloadServiceFromVc(p.viewController)||p._aigcResourceDownloadService||null
          const rec=p.record||p.item||p.data?.record||p.data?.item||null
          if(svc&&rec&&mediaType==='video'&&svc._aigcVideoDownloadTask?.resolveVideoDownload){
            const benefits=svc._getUseCommerceBenefitsType?.('video')
            const resolved=await svc._aigcVideoDownloadTask.resolveVideoDownload(rec,benefits)
            if(resolved?.sourceUrl&&/^https?:\/\//i.test(resolved.sourceUrl)){
              let reportId=null
              if(resolved.deductBenefitInfo&&benefits){
                pruneBenefitReports()
                reportId='R_'+Date.now().toString(36)+'_'+ ++seq
                benefitReports.set(reportId,{task:svc._aigcVideoDownloadTask,benefits,deductBenefitInfo:resolved.deductBenefitInfo,isImage:false,at:Date.now()})
              }
              return {
                ok:true,
                items:[{
                  url:resolved.sourceUrl,
                  format:resolved.format||'mp4',
                  source:resolved.sourceUrlSource||'work_detail',
                  watermarkFree:!/display_watermark/i.test(resolved.sourceUrl),
                  reportId
                }]
              }
            }
          }
          if(svc&&rec&&mediaType==='image'&&svc._aigcImageDownloadTask?.resolveImageDownload){
            const benefits=svc._getUseCommerceBenefitsType?.('image')
            const entries=(rec.itemList||[]).filter(x=>x?.id)
            const items=[]
            for(const entry of entries){
              try{
                const res=await svc._aigcImageDownloadTask.resolveImageDownload({
                  source:rec,
                  itemId:entry.id,
                  useCommerceBenefitsType:benefits
                })
                if(res?.ok&&res.value?.url&&/^https?:\/\//i.test(res.value.url)){
                  let reportId=null
                  if(res.value.deductBenefitInfo&&benefits){
                    pruneBenefitReports()
                    reportId='R_'+Date.now().toString(36)+'_'+ ++seq
                    benefitReports.set(reportId,{task:svc._aigcImageDownloadTask,benefits,deductBenefitInfo:res.value.deductBenefitInfo,isImage:true,at:Date.now()})
                  }
                  items.push({
                    url:res.value.url,
                    format:res.value.format||'png',
                    source:'work_detail',
                    watermarkFree:!/display_watermark/i.test(res.value.url),
                    reportId
                  })
                }
              }catch{}
            }
            if(items.length) return {ok:true,items}
          }
        }
      }
      const cs=inspectCanvasStateInMainWorld({nodeId})
      if(cs?.ok&&cs.mediaUrl&&/^https?:\/\//i.test(cs.mediaUrl)){
        const guessExt=/mime_type=video_webm|\.webm(?:[?#]|$)/i.test(cs.mediaUrl)?'webm'
          :/mime_type=video_mp4|\.mp4(?:[?#]|$)/i.test(cs.mediaUrl)?'mp4'
          :/\.png(?:[?#~]|$)/i.test(cs.mediaUrl)?'png'
          :/\.jpe?g(?:[?#~]|$)/i.test(cs.mediaUrl)?'jpg'
          :/\.webp(?:[?#~]|$)/i.test(cs.mediaUrl)?'webp'
          :(mediaType==='image'?'png':'mp4')
        return {
          ok:true,
          items:[{
            url:cs.mediaUrl,
            format:guessExt,
            source:'canvas_resource_store',
            watermarkFree:!/display_watermark/i.test(cs.mediaUrl),
            reportId:null
          }]
        }
      }
      return {ok:false,reason:'canvas-dom-fallback'}
    }

    const cards=[...(document.querySelectorAll?.('[data-generated-record-key]')||[])]
    if(!cards.length) return {ok:false,reason:'no-cards'}
    const exactCard=recordKey?(cards.find(c=>c.dataset?.generatedRecordKey===recordKey)||null):null
    let vc=exactCard?findViewController(exactCard):null
    if(!vc){
      for(let i=cards.length-1;i>=0;i--){
        vc=findViewController(cards[i])
        if(vc) break
      }
    }
    if(!vc) return {ok:false,reason:'no-view-controller'}
    const dm=vc._recordListDataManager
    const keyToLookup=recordKey||(exactCard?vc._record?.uniqueKey:null)
    const item=keyToLookup?dm?.getItemByUniqueKey?.(keyToLookup):null
    const svc=findDownloadServiceFromVc(vc)
    if(!item||!svc) return {ok:false,reason:!item?'item-not-found':'download-service-not-found'}

    const hasVideoItem=!!(item.originVideo||item.itemList?.some(x=>x?.video))
    const wantImage=mediaType==='image'||(!hasVideoItem&&item.itemList?.some(x=>x?.image))

    if(!wantImage&&svc._aigcVideoDownloadTask?.resolveVideoDownload){
      const benefits=svc._getUseCommerceBenefitsType?.('video')
      const resolved=await svc._aigcVideoDownloadTask.resolveVideoDownload(item,benefits)
      if(resolved?.sourceUrl&&/^https?:\/\//i.test(resolved.sourceUrl)){
        let reportId=null
        if(resolved.deductBenefitInfo&&benefits){
          pruneBenefitReports()
          reportId='R_'+Date.now().toString(36)+'_'+ ++seq
          benefitReports.set(reportId,{task:svc._aigcVideoDownloadTask,benefits,deductBenefitInfo:resolved.deductBenefitInfo,isImage:false,at:Date.now()})
        }
        return {
          ok:true,
          items:[{
            url:resolved.sourceUrl,
            format:resolved.format||'mp4',
            source:resolved.sourceUrlSource||'work_detail',
            watermarkFree:!/display_watermark/i.test(resolved.sourceUrl),
            reportId
          }]
        }
      }
    }

    if(wantImage&&svc._aigcImageDownloadTask?.resolveImageDownload){
      const benefits=svc._getUseCommerceBenefitsType?.('image')
      const entries=(item.itemList||[]).filter(x=>x?.id)
      const items=[]
      for(const entry of entries){
        try{
          const res=await svc._aigcImageDownloadTask.resolveImageDownload({
            source:item,
            itemId:entry.id,
            useCommerceBenefitsType:benefits
          })
          if(res?.ok&&res.value?.url&&/^https?:\/\//i.test(res.value.url)){
            let reportId=null
            if(res.value.deductBenefitInfo&&benefits){
              pruneBenefitReports()
              reportId='R_'+Date.now().toString(36)+'_'+ ++seq
              benefitReports.set(reportId,{task:svc._aigcImageDownloadTask,benefits,deductBenefitInfo:res.value.deductBenefitInfo,isImage:true,at:Date.now()})
            }
            items.push({
              url:res.value.url,
              format:res.value.format||'png',
              source:'work_detail',
              watermarkFree:!/display_watermark/i.test(res.value.url),
              reportId
            })
          }
        }catch{}
      }
      if(items.length) return {ok:true,items}
    }

    return {ok:false,reason:'resolver-empty'}
  }

  function onMediaResolveReq(){
    const rootEl=document.documentElement
    if(!rootEl) return
    const id=rootEl.getAttribute('data-jingdui-media-req-id')
    if(!id) return
    const reqAttr='data-jingdui-media-req-'+id
    const raw=rootEl.getAttribute(reqAttr)
    rootEl.removeAttribute('data-jingdui-media-req-id')
    rootEl.removeAttribute(reqAttr)
    let req={}
    try{req=JSON.parse(raw||'{}')}catch{}
    void (async()=>{
      let packet
      try{
        const res=await resolveMediaInMainWorld(req)
        packet={id,...res}
      }catch(e){
        packet={id,ok:false,error:e?.message||String(e)}
      }
      rootEl.setAttribute('data-jingdui-media-res-'+id,JSON.stringify(packet))
      document.dispatchEvent(new Event('jingdui:media-resolve-res-'+id))
    })()
  }

  function onMediaReportReq(){
    const rootEl=document.documentElement
    if(!rootEl) return
    const raw=rootEl.getAttribute('data-jingdui-media-report')
    if(!raw) return
    rootEl.removeAttribute('data-jingdui-media-report')
    let info=null
    try{info=JSON.parse(raw)}catch{return}
    const entry=info?.reportId?benefitReports.get(info.reportId):null
    if(!entry) return
    benefitReports.delete(info.reportId)
    try{
      if(entry.isImage) void entry.task?.reportImageDownloadOutcome?.(!!info.ok,entry.benefits,entry.deductBenefitInfo)
      else void entry.task?.reportVideoDownloadOutcome?.(!!info.ok,entry.benefits,entry.deductBenefitInfo)
    }catch{}
  }

  function findComposerRefContext(surface='generate',mediaType='video'){
    const label=mediaType==='image'?'图片':'视频'
    const area=surface==='canvas'
      ?(document.querySelector?.(`form[aria-label="${label}"]`)||document.querySelector?.('form[aria-label="视频"],form[aria-label="图片"]')||document.body)
      :(document.querySelector?.('[aria-label="生成"]')||document.body)
    const seeds=[
      area?.querySelector?.('[data-content-generator-references] [class*="reference-group-"]'),
      area?.querySelector?.('[data-content-generator-references]'),
      area?.querySelector?.('[data-native-reference-action="remove"]'),
      area?.querySelector?.('button[aria-label^="Reference material:"]'),
      area?.querySelector?.('button[aria-label^="Remove "]'),
      area?.querySelector?.('[data-generation-material-rail-surface]'),
      area?.querySelector?.('[contenteditable="true"].ProseMirror, [contenteditable="true"][aria-label="提示词"]'),
      area
    ].filter(Boolean)
    let resources=null,onRemove=null,materials=null,onMaterialRemove=null
    for(const seed of seeds){
      let f=findReactFiber(seed)
      for(let i=0;i<30&&f;i++,f=f.return){
        const p=f.memoizedProps
        if(!p||typeof p!=='object') continue
        if(!resources&&Array.isArray(p.resources)) resources=p.resources
        if(!onRemove&&typeof p.onRemove==='function') onRemove=p.onRemove
        if(!materials&&Array.isArray(p.materials)&&(typeof p.onMaterialRemove==='function'||p.addLabel||p.maxCount)) materials=p.materials
        if(!onMaterialRemove&&typeof p.onMaterialRemove==='function') onMaterialRemove=p.onMaterialRemove
        if(surface!=='canvas'&&resources&&onRemove) return {resources,onRemove,materials,onMaterialRemove,area,isCanvasMaterials:false}
        if(surface==='canvas'&&materials&&onMaterialRemove) return {resources,onRemove,materials,onMaterialRemove,area,isCanvasMaterials:true}
      }
    }
    if(((surface==='canvas'&&!materials)||(surface!=='canvas'&&!resources))&&area){
      const rootFiber=findReactFiber(area)
      if(rootFiber){
        const queue=[rootFiber]
        const maxVisit=surface==='canvas'?450:80
        for(let visited=0;queue.length&&visited<maxVisit;visited++){
          const node=queue.shift()
          const p=node?.memoizedProps
          if(p&&typeof p==='object'){
            if(!resources&&Array.isArray(p.resources)) resources=p.resources
            if(!onRemove&&typeof p.onRemove==='function') onRemove=p.onRemove
            if(!materials&&Array.isArray(p.materials)&&(typeof p.onMaterialRemove==='function'||p.addLabel||p.maxCount)) materials=p.materials
            if(!onMaterialRemove&&typeof p.onMaterialRemove==='function') onMaterialRemove=p.onMaterialRemove
            if(surface==='canvas'&&materials&&onMaterialRemove) break
            if(surface!=='canvas'&&resources&&onRemove) break
          }
          if(node?.child) queue.push(node.child)
          if(node?.sibling) queue.push(node.sibling)
        }
      }
    }
    const isCanvasMaterials=!resources&&Array.isArray(materials)
    return {resources,onRemove,materials,onMaterialRemove,area,isCanvasMaterials}
  }

  function extractCanvasMaterialMeta(m,idx){
    const id=String(m?.id||'')
    const label=String(m?.fileName||m?.label||m?.name||('图片'+(idx+1))).trim()
    const thumb=String(m?.presentation?.thumbnailUrl||m?.presentation?.fallbackThumbnailUrl||'')
    const fallbackThumb=String(m?.presentation?.fallbackThumbnailUrl||'')
    const uriMatch=/\/(tos-[^~?#]+)/.exec(thumb)||/\/(tos-[^~?#]+)/.exec(fallbackThumb)
    const uri=uriMatch?uriMatch[1]:''
    const isBlob=/^blob:/i.test(thumb)&&!uri
    let resourceId=''
    let dims=m?.presentation?.imageSource?.intrinsicSize||null
    const srcKey=m?.presentation?.imageSource?.sourceKey
    if(typeof srcKey==='string'&&srcKey.startsWith('[')){
      try{
        const parsed=JSON.parse(srcKey)
        if(typeof parsed[0]==='string'&&parsed[0]) resourceId=parsed[0]
        if(!dims&&parsed[3]&&parsed[3].width&&parsed[3].height) dims={width:parsed[3].width,height:parsed[3].height}
      }catch{}
    }
    const rawType=m?.type
    const mediaType=rawType===3||/video/i.test(String(rawType||''))?'video':(rawType===4||/audio/i.test(String(rawType||''))?'audio':'image')
    const chipKind=mediaType==='video'?'generation-video':mediaType==='audio'?'generation-audio':'generation-image'
    return {id,label,thumb,fallbackThumb,uri,isBlob,resourceId,dims,mediaType,chipKind,index:idx,raw:m}
  }

  function buildCanvasComposerChipNode(meta){
    const dims=meta.dims&&meta.dims.width&&meta.dims.height?{height:meta.dims.height,width:meta.dims.width}:null
    const genWire={
      type:meta.mediaType,
      draftSlotId:meta.id,
      imageUri:meta.uri,
      materialIndex:meta.index,
      label:meta.label,
      ...(dims?{mediaDetails:dims}:{})
    }
    const pres=meta.raw?.presentation&&typeof meta.raw.presentation==='object'
      ?{...meta.raw.presentation,kind:meta.raw.presentation.kind??2,thumbnailUrl:meta.thumb,label:meta.label}
      :{kind:2,thumbnailUrl:meta.thumb,label:meta.label}
    return {
      type:'composerChip',
      attrs:{
        chipId:meta.id,
        kind:meta.chipKind,
        data:{
          part:{
            type:meta.mediaType,
            object_id:meta.id,
            extra:{generationPromptWireMaterial:genWire}
          },
          reference:{
            role:'reference',
            slotId:meta.id,
            sourceInstanceId:'prompt:'+meta.id,
            type:meta.mediaType,
            uri:meta.uri,
            ...(dims?{extra:dims}:{})
          },
          portablePromptReference:{
            data:{
              mediaType:meta.mediaType,
              storageKey:meta.uri,
              name:meta.label,
              ...(meta.resourceId?{resourceId:meta.resourceId}:{}),
              ...(dims?{mediaDetails:dims}:{})
            },
            id:meta.id,
            kind:'media'
          }
        },
        phase:'committed',
        candidateGroup:null,
        runtimeState:{
          data:{
            generationPresentation:pres,
            ...(meta.resourceId?{authorizationResourceId:meta.resourceId}:{})
          },
          ...(meta.fallbackThumb?{fallbackThumbnailUrl:meta.fallbackThumb}:{}),
          label:meta.label,
          thumbnailUrl:meta.thumb
        }
      }
    }
  }

  function findPromptTiptapEditor(surface='generate',mediaType='video'){
    const label=mediaType==='image'?'图片':'视频'
    const area=surface==='canvas'
      ?(document.querySelector?.(`form[aria-label="${label}"]`)||document.querySelector?.('form[aria-label="视频"],form[aria-label="图片"]'))
      :(document.querySelector?.('[aria-label="生成"]')||document.body)
    const editorEl=area?.querySelector?.('[contenteditable="true"].ProseMirror,[contenteditable="true"][aria-label="提示词"],[aria-label="提示词"] [contenteditable="true"]')||null
    if(!editorEl) return {editorEl:null,editor:null}
    if(editorEl.editor?.commands) return {editorEl,editor:editorEl.editor}
    let f=findReactFiber(editorEl)||findReactFiber(editorEl.parentElement)
    for(let i=0;i<20&&f;i++,f=f.return){
      const ed=f.memoizedProps?.editor
      if(ed?.commands) return {editorEl,editor:ed}
    }
    return {editorEl,editor:null}
  }

  function buildMentionAliasList(resources,hintFileNames=[]){
    const imageRes=[],videoRes=[],audioRes=[]
    for(const r of resources){
      if(!r||typeof r!=='object'||!r.id) continue
      const t=String(r.type||r.$type||'image').toLowerCase()
      if(t.includes('video')) videoRes.push(r)
      else if(t.includes('audio')) audioRes.push(r)
      else imageRes.push(r)
    }
    const hints=Array.isArray(hintFileNames)?hintFileNames.map(x=>String(x||'').trim()).filter(Boolean):[]
    const aliases=[]
    const addAlias=(key,meta)=>{
      const clean=String(key||'').trim()
      if(!clean) return
      aliases.push({alias:clean,lower:clean.toLowerCase(),...meta})
    }
    const shortCandidates=new Map() // lower -> Set<resourceId>
    const shortMeta=new Map()
    const registerShort=(key,meta)=>{
      const clean=String(key||'').trim()
      if(!clean) return
      const lower=clean.toLowerCase()
      if(!shortCandidates.has(lower)) shortCandidates.set(lower,new Set())
      shortCandidates.get(lower).add(meta.resourceId)
      shortMeta.set(lower,{alias:clean,lower,...meta})
    }

    const processGroup=(group,kindLabel,enPrefixes)=>{
      group.forEach((r,idx)=>{
        const n=idx+1
        const resourceId=String(r.id)
        const rawNames=[r.file?.name,r.name,r._name,kindLabel==='图片'&&hints.length===group.length?hints[idx]:null]
          .map(x=>String(x||'').trim())
          .filter(Boolean)
        const displayName=rawNames[0]||(kindLabel+n)
        const baseMeta={resourceId,index1:n,displayName,kind:kindLabel}

        // 1. Standard numbered aliases: @图片1, @图1, @参考图1, @image1, @img1
        addAlias(kindLabel+n,{...baseMeta,boundary:'number'})
        if(kindLabel==='图片'){
          addAlias('图'+n,{...baseMeta,boundary:'number'})
          addAlias('参考图'+n,{...baseMeta,boundary:'number'})
        }
        for(const p of enPrefixes){
          addAlias(p+n,{...baseMeta,boundary:'number'})
          addAlias(p+' '+n,{...baseMeta,boundary:'number'})
        }

        // 2. Full filename & stem aliases from resource + hint filenames
        const seenNames=new Set()
        for(const raw of rawNames){
          if(seenNames.has(raw.toLowerCase())) continue
          seenNames.add(raw.toLowerCase())
          const hasExt=/\.(png|jpe?g|webp|avif|gif|bmp|mp4|mov|webm|mp3|wav|m4a)$/i.test(raw)
          const stem=hasExt?raw.replace(/\.[^.]+$/,''):raw
          if(hasExt) addAlias(raw,{...baseMeta,boundary:'exact'})
          if(stem) addAlias(stem,{...baseMeta,boundary:'stem'})

          // 3. Unique short prefixes & stripped names (only promoted if unique across this shot!)
          const numPref=/^(\d{1,2})[-_\s]/.exec(stem)
          if(numPref){
            registerShort(numPref[1],{...baseMeta,boundary:'code'})
            const strippedStem=stem.slice(numPref[0].length)
            if(strippedStem.length>=2){
              registerShort(strippedStem,{...baseMeta,boundary:'stem'})
              if(hasExt) registerShort(strippedStem+raw.slice(stem.length),{...baseMeta,boundary:'exact'})
            }
          }
          const codeMatch=/^((?:\d{1,2}[-_])?([A-Za-z]{2,8}\d+[A-Za-z0-9]*))(?=[-_.\s\u4e00-\u9fa5]|$)/.exec(stem)
          if(codeMatch){
            registerShort(codeMatch[1],{...baseMeta,boundary:'code'})
            if(codeMatch[2]&&codeMatch[2]!==codeMatch[1]) registerShort(codeMatch[2],{...baseMeta,boundary:'code'})
          }
          // Unique CJK entity/character segment right after code or prefix (e.g. 02_CH01C-林夏-... -> @林夏)
          const afterCode=codeMatch?stem.slice(codeMatch[0].length).replace(/^[-_\s]+/,''):stem.replace(/^\d{1,2}[-_\s]+/,'')
          const cjkSeg=afterCode.split(/[-_\s]+/)[0]||''
          if(/^[\u4e00-\u9fa5]{2,8}$/.test(cjkSeg)){
            registerShort(cjkSeg,{...baseMeta,boundary:'stem'})
          }
          if(kindLabel==='图片'){
            if(/(?:^|[-_.\s])(first|start|begin|head|frame1|f1)(?:[-_.\s]|$)|首帧|起始帧|第一帧|开头帧/i.test(stem)){
              registerShort('首帧',{...baseMeta,boundary:'code'})
            }
            if(/(?:^|[-_.\s])(last|end|finish|tail|frame2|f2)(?:[-_.\s]|$)|尾帧|结束帧|最后一帧|结尾帧/i.test(stem)){
              registerShort('尾帧',{...baseMeta,boundary:'code'})
            }
          }
        }
      })
    }

    processGroup(imageRes,'图片',['image','img'])
    processGroup(videoRes,'视频',['video','vid'])
    processGroup(audioRes,'音频',['audio'])

    // Overall 1-based @素材N aliases
    resources.forEach((r,idx)=>{
      if(!r?.id) return
      addAlias('素材'+(idx+1),{resourceId:String(r.id),index1:idx+1,displayName:r.name||r.file?.name||('素材'+(idx+1)),kind:'素材',boundary:'number'})
    })
    // Default @首帧 / @尾帧 when 1-2 images and not explicitly claimed
    if(imageRes.length>=1&&imageRes.length<=2){
      registerShort('首帧',{resourceId:String(imageRes[0].id),index1:1,displayName:imageRes[0].name||'图片1',kind:'图片',boundary:'code'})
      if(imageRes.length===2){
        registerShort('尾帧',{resourceId:String(imageRes[1].id),index1:2,displayName:imageRes[1].name||'图片2',kind:'图片',boundary:'code'})
      }
    }

    for(const [lower,idSet] of shortCandidates){
      if(idSet.size===1){
        aliases.push(shortMeta.get(lower))
      }
    }

    // Deduplicate same lower alias (first registered wins), then sort longest-first!
    const dedup=new Map()
    for(const item of aliases){
      if(!dedup.has(item.lower)) dedup.set(item.lower,item)
    }
    return [...dedup.values()].sort((a,b)=>b.alias.length-a.alias.length)
  }

  function buildRichMentionDoc(promptText,aliases,makeChipNode=null){
    const lines=String(promptText??'').split(/\r?\n/)
    const paragraphs=[]
    const boundDetails=[]
    const staticParts=[]
    for(const line of lines){
      if(!line){
        paragraphs.push({type:'paragraph'})
        continue
      }
      const nodes=[]
      let cursor=0,i=0
      const lineLower=line.toLowerCase()
      while(i<line.length){
        const ch=line[i]
        if(ch!=='@'&&ch!=='＠'){i++;continue}
        // Protect email addresses like user@domain.com
        if(i>0&&/[A-Za-z0-9._%+-]/.test(line[i-1])){i++;continue}
        const afterAt=i+1
        let matched=null
        for(const cand of aliases){
          const end=afterAt+cand.alias.length
          if(end>line.length) continue
          if(lineLower.slice(afterAt,end)!==cand.lower) continue
          const nextCh=end<line.length?line[end]:''
          if(cand.boundary==='number'&&nextCh&&/[0-9A-Za-z_]/.test(nextCh)) continue
          if(cand.boundary==='code'&&nextCh&&/[A-Za-z0-9_-]/.test(nextCh)) continue
          matched={cand,end}
          break
        }
        if(!matched){i++;continue}
        if(i>cursor){
          const txt=line.slice(cursor,i)
          nodes.push({type:'text',text:txt})
          staticParts.push(txt)
        }
        const chipNode=typeof makeChipNode==='function'
          ?makeChipNode(matched.cand)
          :{type:'referenceMentionTag',attrs:{id:matched.cand.resourceId}}
        nodes.push(chipNode)
        boundDetails.push({
          token:line.slice(i,matched.end),
          index:matched.cand.index1,
          id:matched.cand.resourceId,
          name:matched.cand.displayName
        })
        cursor=i=matched.end
      }
      if(cursor<line.length){
        const tail=line.slice(cursor)
        nodes.push({type:'text',text:tail})
        staticParts.push(tail)
      }
      paragraphs.push(nodes.length?{type:'paragraph',content:nodes}:{type:'paragraph'})
    }
    const longestStatic=staticParts
      .map(s=>s.replace(/[\s\u200b-\u200f\ufeff]/g,''))
      .sort((a,b)=>b.length-a.length)[0]||''
    return {
      doc:{type:'doc',content:paragraphs.length?paragraphs:[{type:'paragraph'}]},
      boundCount:boundDetails.length,
      boundDetails,
      longestStatic:longestStatic.slice(0,80)
    }
  }

  function countMentionTagsInDoc(node){
    if(!node||typeof node!=='object') return 0
    let c=(node.type==='referenceMentionTag'||node.type==='composerChip')?1:0
    if(Array.isArray(node.content)){
      for(const child of node.content) c+=countMentionTagsInDoc(child)
    }
    return c
  }

  function writeRichPromptInMainWorld(req){
    const surface=req?.surface||'generate'
    const mediaType=req?.mediaType||'video'
    const {editorEl,editor}=findPromptTiptapEditor(surface,mediaType)
    const hasLegacyTag=!!editor?.schema?.nodes?.referenceMentionTag
    const hasCanvasChip=!!editor?.schema?.nodes?.composerChip
    if(!editor?.commands?.setContent||(!hasLegacyTag&&!hasCanvasChip)){
      return {ok:false,reason:'no-tiptap-mention-schema'}
    }
    if(req?.op==='clearPrompt'){
      try{editor.commands.clearContent?.(true)}catch{editor.commands.setContent('',{emitUpdate:true})}
      return {ok:true,cleared:true}
    }
    const promptText=String(req?.prompt||'')
    if(!promptText.trim()) return {ok:false,reason:'empty-prompt'}
    const refCtx=findComposerRefContext(surface,mediaType)
    let sourceList=null
    let canvasMetaById=null
    if(hasCanvasChip&&Array.isArray(refCtx.materials)&&refCtx.materials.length){
      canvasMetaById=new Map()
      const metas=refCtx.materials.map((m,idx)=>extractCanvasMaterialMeta(m,idx))
      if(metas.some(meta=>meta.isBlob||(!meta.uri&&meta.mediaType==='image'))){
        return {ok:false,reason:'materials-uploading',count:metas.length}
      }
      sourceList=metas.map(meta=>{
        canvasMetaById.set(meta.id,meta)
        return {id:meta.id,name:meta.label,type:meta.mediaType,file:{name:meta.label}}
      })
    }else if(Array.isArray(refCtx.resources)&&refCtx.resources.length){
      sourceList=refCtx.resources
    }
    if(!Array.isArray(sourceList)||!sourceList.length){
      return {ok:false,reason:'no-resources'}
    }
    const aliases=buildMentionAliasList(sourceList,req?.fileNames||[])
    const makeChipNode=canvasMetaById
      ?(cand=>{
        const meta=canvasMetaById.get(String(cand.resourceId))
        return meta?buildCanvasComposerChipNode(meta):{type:'referenceMentionTag',attrs:{id:cand.resourceId}}
      })
      :null
    const {doc,boundCount,boundDetails,longestStatic}=buildRichMentionDoc(promptText,aliases,makeChipNode)
    if(!boundCount){
      return {ok:false,reason:'no-mentions-matched'}
    }
    editor.commands.focus?.()
    const applied=editor.commands.setContent(doc,{emitUpdate:true})
    if(applied===false) return {ok:false,reason:'setContent-returned-false'}
    const liveJson=typeof editor.getJSON==='function'?editor.getJSON():null
    const actualTagCount=liveJson?countMentionTagsInDoc(liveJson):boundCount
    if(actualTagCount<boundCount){
      return {ok:false,reason:'mention-count-mismatch',boundCount,actualTagCount}
    }
    return {
      ok:true,
      chipType:canvasMetaById?'composerChip':'referenceMentionTag',
      boundCount,
      actualTagCount,
      boundDetails,
      longestStatic,
      renderedText:editorEl?.innerText||''
    }
  }

  function inspectComposerRefsInMainWorld(req={}){
    const surface=req?.surface||'generate'
    const mediaType=req?.mediaType||'video'
    const {resources,onRemove,materials,onMaterialRemove,isCanvasMaterials}=findComposerRefContext(surface,mediaType)
    if(isCanvasMaterials&&Array.isArray(materials)){
      let nonImageCount=0,uploading=0
      const ids=[],names=[]
      materials.forEach((m,idx)=>{
        if(!m||typeof m!=='object') return
        const meta=extractCanvasMaterialMeta(m,idx)
        if(meta.mediaType!=='image') nonImageCount++
        if(meta.isBlob||(!meta.uri&&meta.mediaType==='image')) uploading++
        if(meta.id) ids.push(meta.id)
        if(meta.label) names.push(meta.label)
      })
      return {
        ok:true,
        surface:'canvas',
        count:materials.length,
        imageCount:Math.max(0,materials.length-nonImageCount),
        nonImageCount,
        mixed:nonImageCount>0,
        uploading,
        canRemove:typeof onMaterialRemove==='function',
        ids,
        names
      }
    }
    if(!Array.isArray(resources)) return {ok:false,reason:'no-resources-fiber'}
    let nonImageCount=0,uploading=0
    const ids=[],names=[]
    for(const r of resources){
      if(!r||typeof r!=='object') continue
      const isImg=!r.type||r.type==='image'||/image/i.test(String(r.$type||''))
      if(!isImg) nonImageCount++
      if(r.uploading===true) uploading++
      if(r.id) ids.push(String(r.id))
      const nm=r.name||r._name||r.file?.name||''
      if(nm) names.push(String(nm))
    }
    return {
      ok:true,
      count:resources.length,
      imageCount:Math.max(0,resources.length-nonImageCount),
      nonImageCount,
      mixed:nonImageCount>0,
      uploading,
      canRemove:typeof onRemove==='function',
      ids,
      names
    }
  }

  async function clearComposerRefsInMainWorld(req={}){
    const waitMs=ms=>new Promise(r=>setTimeout(r,ms))
    const surface=req?.surface||'generate'
    const mediaType=req?.mediaType||'video'
    const before=inspectComposerRefsInMainWorld(req)
    if(!before.ok) return before
    if(before.mixed) return {ok:true,mixed:true,cleared:0,remaining:before.count,nonImageCount:before.nonImageCount}
    if(before.count===0) return {ok:true,mixed:false,cleared:0,remaining:0,idsAfter:[]}
    let totalCleared=0
    for(let pass=0;pass<2;pass++){
      const ctx=findComposerRefContext(surface,mediaType)
      const list=ctx.isCanvasMaterials?ctx.materials:ctx.resources
      const removeFn=ctx.isCanvasMaterials?ctx.onMaterialRemove:ctx.onRemove
      if(!Array.isArray(list)||list.length===0) break
      if(typeof removeFn!=='function'){
        return {ok:false,reason:'no-onRemove',cleared:totalCleared,remaining:list.length}
      }
      const ids=list.map(r=>r?.id).filter(Boolean)
      if(!ids.length) break
      for(const id of ids){
        try{removeFn(id);totalCleared++}catch{}
        await waitMs(25)
      }
      const postPass=findComposerRefContext(surface,mediaType)
      const postList=postPass.isCanvasMaterials?postPass.materials:postPass.resources
      if(!Array.isArray(postList)||postList.length===0) break
      await waitMs(160)
    }
    const after=inspectComposerRefsInMainWorld(req)
    return {
      ok:true,
      mixed:!!after.mixed,
      cleared:totalCleared,
      remaining:after.ok?after.count:0,
      idsAfter:after.ok?after.ids:[]
    }
  }

  function onComposerRefsReq(){
    const rootEl=document.documentElement
    if(!rootEl) return
    const id=rootEl.getAttribute('data-jingdui-refs-req-id')
    if(!id) return
    const reqAttr='data-jingdui-refs-req-'+id
    const raw=rootEl.getAttribute(reqAttr)
    rootEl.removeAttribute('data-jingdui-refs-req-id')
    rootEl.removeAttribute(reqAttr)
    let req={}
    try{req=JSON.parse(raw||'{}')}catch{}
    void (async()=>{
      let packet
      try{
        const res=req.op==='clear'
          ?await clearComposerRefsInMainWorld(req)
          :(req.op==='writePrompt'||req.op==='clearPrompt')
            ?writeRichPromptInMainWorld(req)
            :inspectComposerRefsInMainWorld(req)
        packet={id,...res}
      }catch(e){
        packet={id,ok:false,error:e?.message||String(e)}
      }
      rootEl.setAttribute('data-jingdui-refs-res-'+id,JSON.stringify(packet))
      document.dispatchEvent(new Event('jingdui:refs-res-'+id))
    })()
  }

  function findReactFlowInstance(){
    const seeds=[
      document.querySelector?.('.react-flow'),
      document.querySelector?.('.react-flow__renderer'),
      document.querySelector?.('.react-flow__viewport'),
      document.querySelector?.('[aria-roledescription="Canvas node"]')
    ].filter(Boolean)
    for(const seed of seeds){
      let f=findReactFiber(seed)
      for(let i=0;i<30&&f;i++,f=f.return){
        const candidates=[f.memoizedProps,f.memoizedState,f.stateNode].filter(x=>x&&typeof x==='object')
        for(const obj of candidates){
          for(const val of [obj,obj.value,obj.reactFlowInstance,obj.rfInstance,obj.instance,obj.store?.getState?.()]){
            if(val&&typeof val==='object'&&(typeof val.fitView==='function'||typeof val.setCenter==='function')){
              return val
            }
          }
        }
      }
    }
    return null
  }

  function onCanvasViewportReq(){
    const rootEl=document.documentElement
    if(!rootEl) return
    const id=rootEl.getAttribute('data-jingdui-canvas-vp-req-id')
    if(!id) return
    const reqAttr='data-jingdui-canvas-vp-req-'+id
    const raw=rootEl.getAttribute(reqAttr)
    rootEl.removeAttribute('data-jingdui-canvas-vp-req-id')
    rootEl.removeAttribute(reqAttr)
    let req={}
    try{req=JSON.parse(raw||'{}')}catch{}
    void (async()=>{
      let packet={id,ok:false,reason:'rf-not-found'}
      try{
        const rf=findReactFlowInstance()
        if(rf){
          if(req.op==='fitView'&&typeof rf.fitView==='function'){
            await rf.fitView({padding:req.padding??0.18,duration:req.duration??260})
            packet={id,ok:true,viewport:typeof rf.getViewport==='function'?rf.getViewport():null}
          }else if(req.op==='focusNode'&&req.nodeId){
            if(typeof rf.fitView==='function'){
              await rf.fitView({nodes:[{id:String(req.nodeId)}],padding:0.35,maxZoom:1.15,duration:req.duration??260})
              packet={id,ok:true,nodeId:String(req.nodeId)}
            }else if(typeof rf.setCenter==='function'&&typeof rf.getNode==='function'){
              const nd=rf.getNode(String(req.nodeId))
              const pos=nd?.positionAbsolute||nd?.position
              if(pos){
                const cx=pos.x+(nd.width||320)/2
                const cy=pos.y+(nd.height||220)/2
                await rf.setCenter(cx,cy,{zoom:req.zoom??0.95,duration:req.duration??260})
                packet={id,ok:true,nodeId:String(req.nodeId)}
              }
            }
          }
        }
      }catch(e){
        packet={id,ok:false,error:e?.message||String(e)}
      }
      rootEl.setAttribute('data-jingdui-canvas-vp-res-'+id,JSON.stringify(packet))
      document.dispatchEvent(new Event('jingdui:canvas-vp-res-'+id))
    })()
  }

  let cachedCanvasStores={surf:null,rootEl:null,flowInst:null,resTracker:null,histStore:null,cachedAt:0}
  function clearCanvasStoreCache(){
    cachedCanvasStores={surf:null,rootEl:null,flowInst:null,resTracker:null,histStore:null,cachedAt:0}
  }
  function findCanvasStoresInMainWorld(forceRefresh=false){
    const surf=document.querySelector?.('.infinite-flow-react__surface')||null
    const rootEl=document.querySelector?.('#root')||document.querySelector?.('[data-canvas-multi-node-selected]')||document.body||null
    const cacheTtlMs=cachedCanvasStores.histStore?120000:15000
    if(!forceRefresh&&cachedCanvasStores.cachedAt>0&&
      (Date.now()-cachedCanvasStores.cachedAt<cacheTtlMs)&&
      cachedCanvasStores.surf===surf&&
      cachedCanvasStores.rootEl===rootEl&&
      (!surf||surf.isConnected!==false)&&
      (!rootEl||rootEl.isConnected!==false)&&
      cachedCanvasStores.resTracker&&!cachedCanvasStores.resTracker.destroyed&&
      typeof cachedCanvasStores.resTracker.stateStore?.getState==='function'&&
      (!cachedCanvasStores.flowInst||(!cachedCanvasStores.flowInst.disposed&&typeof cachedCanvasStores.flowInst.getNode==='function'))){
      return {
        flowInst:cachedCanvasStores.flowInst,
        resTracker:cachedCanvasStores.resTracker,
        histStore:cachedCanvasStores.histStore,
        fromCache:true
      }
    }
    let flowInst=null,resTracker=null,histStore=null
    if(surf){
      let f=findReactFiber(surf)
      for(let i=0;i<14&&f;i++,f=f.return){
        const val=f.memoizedProps?.value
        if(val&&typeof val==='object'&&val.instance&&typeof val.instance.getNode==='function'){
          flowInst=val.instance
          break
        }
      }
    }
    const rootKey=rootEl?Object.keys(rootEl).find(x=>x.startsWith('__reactContainer')||x.startsWith('__reactFiber')):null
    const start=rootKey?(rootEl[rootKey]?.current||rootEl[rootKey]):null
    if(start){
      const queue=[start]
      const seen=new Set()
      for(let visited=0;queue.length&&visited<4500&&(!resTracker||!histStore);visited++){
        const f=queue.shift()
        if(!f||seen.has(f)) continue
        seen.add(f)
        const val=f.memoizedProps?.value
        if(val&&typeof val==='object'&&!val.$$typeof){
          if(!resTracker&&'localResourceById' in val&&'stateStore' in val&&typeof val.stateStore?.getState==='function'){
            resTracker=val
          }
          if(!histStore&&val.store&&typeof val.store.getState==='function'){
            try{
              const st=val.store.getState()
              if(st&&'persistedByResourceId' in st) histStore=val
            }catch{}
          }
        }
        if(f.child) queue.push(f.child)
        if(f.sibling) queue.push(f.sibling)
      }
    }
    if(resTracker||flowInst){
      cachedCanvasStores={surf,rootEl,flowInst,resTracker,histStore,cachedAt:Date.now()}
    }else{
      clearCanvasStoreCache()
    }
    return {flowInst,resTracker,histStore,fromCache:false}
  }

  function inspectCanvasStateInMainWorld(req={}){
    let stores=findCanvasStoresInMainWorld(!!req?.forceRefresh)
    let {flowInst,resTracker,histStore}=stores
    if(!flowInst&&!resTracker&&!histStore) return {ok:false,reason:'canvas-stores-not-found'}
    const nodeId=req?.nodeId?String(req.nodeId):null
    let nodeObj=null
    if(nodeId){
      try{nodeObj=flowInst?.getNode?.(nodeId)||null}catch{}
      if(!nodeObj&&stores.fromCache){
        stores=findCanvasStoresInMainWorld(true)
        ;({flowInst,resTracker,histStore}=stores)
        try{nodeObj=flowInst?.getNode?.(nodeId)||null}catch{}
      }
    }
    const trackerState=resTracker?.stateStore?.getState?.()||null
    const serverMap=trackerState?.serverResourceById||null
    const diagCounts=trackerState?.diagnosticCounts||null
    const histState=histStore?.store?.getState?.()||null
    const persistedMap=histState?.persistedByResourceId||null
    const globalRunningCount=Number(diagCounts?.runningCount)||0
    const globalPendingCount=Number(diagCounts?.pendingRequestCount)||0
    const globalFailedCount=Number(diagCounts?.failedCount)||0
    if(!nodeId){
      return {
        ok:true,
        nodeId:null,
        globalRunningCount,
        globalPendingCount,
        globalFailedCount,
        indicator:histState?.indicator||null
      }
    }
    const innerData=nodeObj?.data?.data||nodeObj?.data||null
    const batches=Array.isArray(innerData?.resourceBatches)?innerData.resourceBatches:[]
    const lastBatch=batches.length?batches[batches.length-1]:null
    const runtimeRid=resTracker?.runtimeResourceIdByNodeId instanceof Map
      ?resTracker.runtimeResourceIdByNodeId.get(nodeId)
      :resTracker?.runtimeResourceIdByNodeId?.[nodeId]
    const resourceId=String(
      runtimeRid||innerData?.resourceId||(Array.isArray(lastBatch?.resourceIds)?lastBatch.resourceIds[lastBatch.resourceIds.length-1]:'')||''
    )||null
    const srv=resourceId&&serverMap?(serverMap instanceof Map?serverMap.get(resourceId):serverMap[resourceId]):null
    const pers=resourceId&&persistedMap?(persistedMap instanceof Map?persistedMap.get(resourceId):persistedMap[resourceId]):null
    const localRes=resourceId&&resTracker?.localResourceById
      ?(resTracker.localResourceById instanceof Map?resTracker.localResourceById.get(resourceId):resTracker.localResourceById[resourceId])
      :null
    const queueMap=resTracker?.generationQueueByResourceId||null
    const queueInfo=resourceId&&queueMap?(queueMap instanceof Map?queueMap.get(resourceId):queueMap[resourceId]):null
    const statusNum=typeof srv?.status==='number'?srv.status:null
    const persStatus=typeof pers?.status==='string'?pers.status.toLowerCase():null
    let phase='unknown'
    if(statusNum===200||persStatus==='running'||persStatus==='queued'||!!localRes||!!queueInfo){
      phase='processing'
    }else if(statusNum===1000||persStatus==='success'){
      phase='ready'
    }else if(statusNum===1001||persStatus==='failed'||persStatus==='error'){
      phase='failed'
    }else if(statusNum===1002||persStatus==='canceled'||persStatus==='cancelled'){
      phase='canceled'
    }else if(nodeObj&&!resourceId&&batches.length===0&&Number(innerData?.totalResourceCount||0)===0){
      phase='empty'
    }
    const rawErr=srv?.error_msg||srv?.fail_reason||srv?.err_msg||srv?.error?.message||srv?.fail_msg||
      pers?.errorMessage||pers?.failReason||pers?.error||null
    const errorMessage=typeof rawErr==='string'&&rawErr.trim()?rawErr.trim().slice(0,120):null
    const mediaUrl=srv?.urls?.download_url||srv?.urls?.url||srv?.urls?.origin_url||pers?.playbackUrl||pers?.imageUrl||null
    const createdAt=srv?.created_at||pers?.createdAt||null
    return {
      ok:true,
      nodeId,
      nodeFound:!!nodeObj,
      resourceId,
      batchCount:batches.length,
      resourceStatus:statusNum,
      persistedStatus:persStatus,
      phase,
      errorMessage,
      createdAt,
      queueRank:queueInfo?.rank||null,
      mediaUrl:typeof mediaUrl==='string'&&/^https?:\/\//i.test(mediaUrl)?mediaUrl:null,
      globalRunningCount,
      globalPendingCount,
      globalFailedCount
    }
  }

  function onCanvasStateReq(){
    const rootEl=document.documentElement
    if(!rootEl) return
    const id=rootEl.getAttribute('data-jingdui-canvas-state-req-id')
    if(!id) return
    const reqAttr='data-jingdui-canvas-state-req-'+id
    const raw=rootEl.getAttribute(reqAttr)
    rootEl.removeAttribute('data-jingdui-canvas-state-req-id')
    rootEl.removeAttribute(reqAttr)
    let req={}
    try{req=JSON.parse(raw||'{}')}catch{}
    let packet
    try{
      packet={id,...inspectCanvasStateInMainWorld(req)}
    }catch(e){
      packet={id,ok:false,error:e?.message||String(e)}
    }
    rootEl.setAttribute('data-jingdui-canvas-state-res-'+id,JSON.stringify(packet))
    document.dispatchEvent(new Event('jingdui:canvas-state-res-'+id))
  }

  document.addEventListener?.('jingdui:media-resolve-req',onMediaResolveReq)
  document.addEventListener?.('jingdui:media-report-req',onMediaReportReq)
  document.addEventListener?.('jingdui:refs-req',onComposerRefsReq)
  document.addEventListener?.('jingdui:canvas-vp-req',onCanvasViewportReq)
  document.addEventListener?.('jingdui:canvas-state-req',onCanvasStateReq)
  window.__jingduiBridgeCleanup=()=>{
    document.removeEventListener?.('jingdui:media-resolve-req',onMediaResolveReq)
    document.removeEventListener?.('jingdui:media-report-req',onMediaReportReq)
    document.removeEventListener?.('jingdui:refs-req',onComposerRefsReq)
    document.removeEventListener?.('jingdui:canvas-vp-req',onCanvasViewportReq)
    document.removeEventListener?.('jingdui:canvas-state-req',onCanvasStateReq)
    benefitReports.clear()
    clearCanvasStoreCache()
  }

  function panel(){
    const el=document.getElementById('jingdui-video-panel')
    if(!el) throw Error('镜队面板尚未挂载（请确认当前在即梦生成页或画布页）')
    return el
  }
  function isReady(){
    const el=document.getElementById('jingdui-video-panel')
    return !!(el&&!el.hidden&&(el.shadowRoot||el.dataset?.version))
  }
  function call(cmd,args={},timeoutMs=30000){
    const host=panel()
    const id=Date.now().toString(36)+'_'+ ++seq
    return new Promise((resolve,reject)=>{
      const resAttr='data-agent-res-'+id
      const reqAttr='data-agent-req-'+id
      const timer=setTimeout(()=>{
        host.removeEventListener('jingdui:agent-res',onRes)
        host.removeAttribute(resAttr)
        host.removeAttribute(reqAttr)
        const err=Error('镜队 Agent 指令超时: '+cmd)
        err.code='TIMEOUT'
        err.cmd=cmd
        reject(err)
      },timeoutMs)
      function onRes(){
        const raw=host.getAttribute(resAttr)
        if(!raw) return
        clearTimeout(timer)
        host.removeEventListener('jingdui:agent-res',onRes)
        host.removeAttribute(resAttr)
        let packet
        try{packet=JSON.parse(raw)}catch(e){reject(e);return}
        if(packet.ok){
          resolve(packet.result)
        }else{
          const err=Error(packet.error||'镜队执行失败')
          if(packet.code) err.code=packet.code
          if(packet.cmd) err.cmd=packet.cmd
          if(packet.surface) err.surface=packet.surface
          reject(err)
        }
      }
      host.addEventListener('jingdui:agent-res',onRes)
      host.setAttribute(reqAttr,JSON.stringify({id,cmd,args}))
      host.setAttribute('data-agent-req-id',id)
      host.dispatchEvent(new Event('jingdui:agent-req'))
    })
  }
  async function waitReady(timeoutMs=15000){
    const deadline=Date.now()+Math.max(200,Number(timeoutMs)||15000)
    while(Date.now()<=deadline){
      if(isReady()){
        try{
          const st=await call('status',{},4000)
          return {ready:true,status:st}
        }catch{}
      }
      await new Promise(r=>setTimeout(r,150))
    }
    return {ready:false,timedOut:true}
  }
  const canvasApi={
    list:()=>call('listCanvasNodes'),
    inspect:()=>call('inspectCanvasForm'),
    fitView:(opts={})=>call('fitCanvasView',opts,10000),
    connect:(source,target)=>call('connectCanvasNodes',typeof source==='object'&&source?source:{source,target},20000),
    focus:(target,opts={})=>call('selectCanvasNode',typeof target==='object'&&target?{...target,focus:true}:{target,focus:true,...opts},20000),
    create:(opts={})=>call('createCanvasNode',opts,45000),
    select:(target,opts={})=>call('selectCanvasNode',typeof target==='object'&&target?target:{target,...opts},20000),
    uploadAllMaterials:(opts={})=>call('uploadAllCanvasMaterials',opts,Math.max(120000,Number(opts?.timeoutMs)||300000)),
    uploadMaterials:(opts={})=>call('uploadAllCanvasMaterials',opts,Math.max(120000,Number(opts?.timeoutMs)||300000)),
    stageShots:(opts={})=>call('stageCanvasShots',opts,Math.max(120000,Number(opts?.timeoutMs)||600000)),
    queueBlanks:(opts={})=>call('queueBlankCanvasNodes',opts,30000),
    clearQueue:()=>call('clearCanvasQueue'),
    fixAllBlanks:()=>call('fixAllCanvasBlanks',{},180000),
    updateNode:(target,opts={})=>call('updateCanvasNode',typeof target==='object'&&target?target:{target,...opts},45000),
    cloneNode:(target,opts={})=>call('cloneCanvasNode',typeof target==='object'&&target?target:{target,...opts},60000),
    chainFromNode:(target,opts={})=>call('chainCanvasNode',typeof target==='object'&&target?target:{target,...opts},90000),
    submitNode:(target,opts={})=>{
      const payload=typeof target==='object'&&target?target:{target,...opts}
      const timeoutMs=payload.wait?Math.max(120000,(Number(payload.timeoutMs)||600000)+30000):60000
      return call('submitCanvasNode',payload,timeoutMs)
    },
    fillNode:(opts={})=>call('fillCanvasNode',opts,opts?.wait?Math.max(120000,(Number(opts?.timeoutMs)||600000)+30000):120000),
    clearNode:(target=null)=>call('clearCanvasNode',target&&typeof target==='object'?target:(target!=null?{target}:{}),60000),
    downloadNode:(target,opts={})=>call('downloadCanvasNode',typeof target==='object'&&target?target:{target,...opts},120000),
    downloadAllReady:(opts={})=>call('downloadAllCanvasNodes',opts,300000),
    waitNode:(target=null,opts={})=>{
      const payload=typeof target==='object'&&target?target:{target,...opts}
      const timeoutMs=Math.max(15000,(Number(payload.timeoutMs)||600000)+15000)
      return call('waitCanvasNode',payload,timeoutMs)
    },
    togglePanel:(open)=>call('toggleCanvas',typeof open==='boolean'?{open}:{})
  }
  const api={
    version:'2.3.1',
    get panel(){return document.getElementById('jingdui-video-panel')},
    get shadowRoot(){return document.getElementById('jingdui-video-panel')?.shadowRoot||null},
    isReady,
    waitReady,
    canvas:canvasApi,
    help(){
      return {
        version:'2.3.1',
        commands:{
          'isReady()':'同步检查镜队面板是否已挂载就绪（不抛异常）',
          'waitReady(timeoutMs=15000)':'等待镜队面板挂载与 RPC 通道就绪，返回 {ready, status}',
          'snapshot()':'单次调用获取完整上下文快照：场景/0积分状态/预设/队列进度/按钮可用性/画布节点摘要/最近审计与异常/推荐下一步动作',
          'capabilities()':'返回机器可读的按分组指令清单与当前页面支持能力',
          'status()':'获取当前场景(generate/canvas)、默认参数配置、自动下载开关、队列状态、每镜提交时间与审计统计',
          'getPreset()':'读取当前默认生成配置、0 积分自动纠偏与自动下载选项',
          'setPreset(patch)':'修改默认配置 ({autoZeroFix, autoDownload, autoBindMentions, allowPaidFill, mediaType:"video"|"image", freeModel:"auto_free"|"fast"|"mini"|"keep", refMode:"auto"|"first_last"|"omni"|"keep", ratio:"keep"|"16:9"|"9:16"|..., resolution:"auto_free"|"720P"|"keep", duration:"keep"|"4s"|"5s"|"6s"|"10s"|"12s"|"15s"|..., onGenFail:"retry_skip"|"skip"|"stop"})',
          'runShot(shotOrName, opts?)':'一站式原子执行：选中或注入镜头 -> 自动建点/填图/转真实@ -> 可选提交(submit:true) -> 可选等待完成并自动下载(wait:true / mode:"complete")',
          'waitForIdle(opts?)':'等待队列、清空与后台监听全部进入空闲态 ({timeoutMs, pollMs})',
          'waitForShot(target?, opts?)':'等待指定镜头/auditId/nodeId 到达终态（完成/失败/暂停）并返回审计与下载结果',
          'batch(steps, opts?)':'单次 RPC 顺序执行多条 Agent 指令 [{cmd, args?}, ...]（默认遇错即停，减少工具往返）',
          'dismissModal(confirm=false)':'关闭面板中打开的自定义确认弹窗，防止人工弹窗阻塞 Agent 流程',
          'canvas.list() / listCanvasNodes()':'列出当前画布全部视频/图片节点（含 nodeId、状态、选中态、标题、媒体地址与统计）',
          'canvas.inspect()':'查看当前选中画布节点的表单配置（模式、模型、比例、分辨率、时长、参考图数、0积分状态）与节点统计',
          'canvas.fitView()':'缩放并自适应居中展示当前画布中的全部节点',
          'canvas.focus(target)':'平滑聚焦并选中指定画布节点',
          'canvas.create(opts?) / createCanvasNode(opts?)':'在画布新建空白视频或图片节点并自动应用默认参数/0积分搭配 ({mediaType:"video"|"image", refMode?, ratio?, duration?, ensureZero?})',
          'canvas.select(target) / selectCanvasNode(target)':'定位并选中画布节点（支持 nodeId、序号、标题关键词或 "latest"|"blank"|"ready"|"processing"）',
          'canvas.uploadAllMaterials(opts?) / uploadAllCanvasMaterials(opts?)':'批量上传全部素材图到画布面板或指定节点！支持 {source:"all"|"library"|"folder"|"shot", target:"auto"|"board"|"node", images?:[{name,base64|dataUrl}], materials?:[...], query?, limit?, batchSize?, splitNodes?, nodeId?, clearFirst?, allowPaidFill?}',
          'canvas.uploadMaterials(opts?)':'canvas.uploadAllMaterials 别名',
          'canvas.stageShots(opts?)':'将队列中未填写的镜头批量铺设成独立画布节点（传图+自动@，不提交），支持 {count?, allowPaidFill?}',
          'canvas.fixAllBlanks()':'逐一巡检画布中所有空白节点并自动校准为 0 积分搭配',
          'canvas.updateNode(target, opts)':'原地修改已有画布节点的模式/比例/时长/提示词与 0 积分搭配',
          'canvas.cloneNode(target, opts?)':'复制已有节点（如失败或已完成节点）的参数与提示词到新节点重做/再做一版',
          'canvas.chainFromNode(target, opts?)':'从已出片视频提取尾帧（或图片节点画面）作为首帧，自动新建续接视频节点',
          'canvas.submitNode(target, opts?)':'选中指定画布节点、强校验 0 积分并提交（支持 {wait:true, download:true}）',
          'canvas.fillNode(opts)':'直接向指定或新建画布节点填入素材与提示词（支持自动@、可选 submit/wait）',
          'canvas.clearNode(target?)':'安全清空指定或当前选中的空白画布节点素材与提示词',
          'canvas.downloadNode(target, opts?) / downloadCanvasNode(...)':'无水印下载指定画布已出片节点（支持未入队手动生成的节点）',
          'canvas.downloadAllReady(opts?)':'批量串行无水印下载当前画布全部已出片视频/图片节点（支持 {skipDownloaded:true, mediaType?}）',
          'canvas.clearQueue()':'清除已持久化的画布「空白入队」续跑队列缓存',
          'canvas.waitNode(nodeId?, opts?)':'等待指定画布节点生成完成（可传 {download:true} 完成后立即下载）',
          'canvas.togglePanel(open?)':'展开或收起面板中的「画布工作台」抽屉',
          'insertShot(shotOrList, opts?)':'大模型直接插队补拍镜头到当前队列下拉框（不破坏原目录；默认插到当前位置并选中，付费积分仅填模式可直接点「一键填写」传图+自动@）。支持对象/数组/JSON/Markdown，opts:{position:"current"|"front"|"after"|"end", select:true, allowPaidFill:true}',
          'insertShots(list, opts?)':'insertShot 别名，一次插队多段补拍镜头到下拉框供人工自由选择并一键填写',
          'removeInserted(name?)':'移除指定或全部插队镜头，恢复原目录队列',
          'moveShot(name, to)':'调整指定镜头在队列中的顺序（to 支持 "up"|"down"|"top"|"bottom"|"current" 或目标序号 0..N-1）',
          'reorderShots(orderedNames)':'按给定的镜头名数组重排队列顺序（未列出的镜头按原序排在后面）',
          'stagePatch(patchOrText, opts?)':'投递补镜内容到「补拍插队」抽屉（可传 {loadQueue:true} 直接插队）',
          'fillPatch(patchOrText?, opts?)':'付费积分补镜一键填入：上传素材、设置时长并把 @ 自动转为真实素材图引用，绝不自动点击生成，方便微调后手动生成',
          'getPatch()':'查询当前已暂存的补镜信息、匹配到的素材与缺失提示',
          'setPatchIndex(index)':'多段补镜时切换当前激活的补镜序号',
          'clearPatch()':'清空补镜速填内容与手动图片',
          'listAssetLibrary(query?)':'查询已绑定素材库与当前目录中可用的参考图文件名清单（供大模型精准引用 @文件名）',
          'setAutoDownload(enabled)':'立即开启(true)或关闭(false)生成后自动下载开关（队列运行期间亦可实时切换）',
          'getSaveDirectory()':'查询当前绑定的项目保存目录状态（绑定状态、目录名、写入权限、是否含 episodes/ 自动分集路由）',
          'clearSaveDirectory()':'解除项目保存目录绑定，恢复自动下载至浏览器默认的 下载/镜队/ 目录',
          'downloadShot(target)':'手动触发下载指定镜头或审计记录（如 "S01"、"G0006" 或 {recordKey, nodeId, shot}），走扩展后台 downloads API 永不被二次拦截',
          'retryFailedDownloads(opts?)':'批量串行重试当前工作区所有下载失败的已出片审计记录（支持 {allScopes?:true, includeNotDownloaded?:true}）',
          'retryFailedShots(opts?)':'将当前队列中所有生成失败的镜头一键重置为待跑状态（跳过已完成镜；传 {autoStart:true} 可立即开启自动队列重跑）',
          'ensureZeroCredit()':'立即校验当前页面输入框下方选项，若非 0 积分搭配则自动切换并勾选「0积分畅用」',
          'setCanvasMode(mode)':'快捷设置参考模式: "auto" | "first_last" | "omni" | "keep"',
          'audit(opts={})':'查询持久化审计日志与每次生成的提交时间台账 ({limit, scope, allScopes, folderName, shot, status})',
          'reconcileAudit()':'立即扫描当前页面已出片结果，自动将关机/离线期间已完成的「排队/生成中」记录对账更新为「已完成」',
          'setAuditStatus(idOrShot, status, note)':'手动修改记录状态并联动更新断点进度（idOrShot 如 "G0006" 或 "S26"，status 支持 "done" | "requeue" | "failed" | "delete"）',
          'exportAudit(format="json", opts={})':'导出审计日志 ("json" | "csv" | "text"，支持 {download:true, allScopes:true})',
          'clearAudit(opts={})':'清空已完成的历史审计日志（保留正在排队/生成中的记录）',
          'toggleAudit(open, tab)':'展开/收起面板审计日志抽屉，可切换 "generations" 或 "events" 标签页',
          'diagnose()':'非破坏性诊断当前生成页或画布页 DOM（节点数、首尾帧/全能参考槽位、0积分校验、生成按钮）',
          'logs(limit=50)':'读取插件本次会话最近的结构化调试事件日志',
          'reload()':'立即触发扩展热重载并免刷页重新注入当前即梦页面',
          'startAuto()':'立即开启自动队列（自动校验切换 0 积分搭配，画布模式下每镜自动独立创建节点）',
          'stop()':'暂停当前队列',
          'fill()':'执行一键填写（自动切换 0 积分搭配并填入首尾帧/参考图与提示词，不提交）',
          'clear()':'执行一键清空（清空当前输入区或空白画布节点素材与提示词）',
          'submit()':'执行一键提交（提交前自动校验切换 0 积分搭配，记录精确提交时间）',
          'selectStart(shotName)':'切换起始镜头，如 selectStart("S23") 或 selectStart("verify")',
          'restoreFolder()':'重新恢复已授权的上次分集目录',
          'loadShots(shots, name, opts?)':'Agent 直接注入镜头数组 [{name:"S01", prompt:"...", duration?:"4s", ratio?:"9:16", allowPaidFill?:true, materials?:[...], images?:[{name:"01.png", base64:"..."}]}]',
          'fold(collapsed)':'展开(false)或折叠(true)右上角镜队面板'
        }
      }
    },
    status:()=>call('status'),
    snapshot:()=>call('snapshot'),
    capabilities:()=>call('capabilities'),
    dismissModal:(confirm=false)=>call('dismissModal',{confirm:!!confirm}),
    waitForIdle:(opts={})=>call('waitForIdle',opts,Math.max(15000,(Number(opts?.timeoutMs)||600000)+15000)),
    waitForShot:(target=null,opts={})=>{
      const payload=typeof target==='object'&&target?target:{target,...opts}
      return call('waitForShot',payload,Math.max(15000,(Number(payload.timeoutMs)||600000)+15000))
    },
    runShot:(shot,opts={})=>{
      const payload=opts&&typeof opts==='object'&&Object.keys(opts).length?{shot,opts}:{shot}
      const needWait=opts?.wait===true||opts?.mode==='complete'||(shot&&typeof shot==='object'&&(shot.wait===true||shot.mode==='complete'))
      const timeoutMs=needWait?Math.max(120000,(Number(opts?.timeoutMs)||600000)+30000):120000
      return call('runShot',payload,timeoutMs)
    },
    batch:(steps,opts={})=>call('batch',{steps,...(opts&&typeof opts==='object'?opts:{})},Math.max(60000,Number(opts?.timeoutMs)||180000)),
    listCanvasNodes:canvasApi.list,
    createCanvasNode:canvasApi.create,
    selectCanvasNode:canvasApi.select,
    downloadCanvasNode:canvasApi.downloadNode,
    uploadAllCanvasMaterials:canvasApi.uploadAllMaterials,
    uploadCanvasMaterials:canvasApi.uploadMaterials,
    getPreset:()=>call('getPreset'),
    setPreset:(patch={})=>call('setPreset',patch),
    setAutoDownload:enabled=>call('setAutoDownload',{enabled:!!enabled}),
    getSaveDirectory:()=>call('getSaveDirectory'),
    clearSaveDirectory:()=>call('clearSaveDirectory'),
    downloadShot:target=>call('downloadShot',typeof target==='object'&&target?target:{target},120000),
    retryFailedDownloads:(opts={})=>call('retryFailedDownloads',opts,300000),
    retryFailedShots:(opts={})=>call('retryFailedShots',opts,60000),
    clearCanvasQueue:()=>call('clearCanvasQueue'),
    ensureZeroCredit:()=>call('ensureZeroCredit',{},30000),
    setCanvasMode:mode=>call('setCanvasMode',{mode}),
    audit:(opts={})=>call('audit',typeof opts==='number'?{limit:opts}:opts),
    reconcileAudit:()=>call('reconcileAudit'),
    setAuditStatus:(target,status,note)=>call('setAuditStatus',typeof target==='object'&&target?target:{target,status,note}),
    exportAudit:(format='json',opts={})=>call('exportAudit',{format,...opts}),
    clearAudit:(opts={})=>call('clearAudit',opts),
    toggleAudit:(open,tab)=>call('toggleAudit',{open,tab}),
    diagnose:()=>call('diagnose'),
    logs:(limit=50)=>call('logs',{limit}),
    reload:()=>call('reload',{},10000),
    startAuto:()=>call('startAuto'),
    stop:()=>call('stop'),
    fill:()=>call('fill',{},120000),
    clear:()=>call('clear',{},60000),
    submit:()=>call('submit',{},30000),
    selectStart:(shot,opts={})=>call('selectStart',{shot,...opts}),
    restoreFolder:()=>call('restoreFolder'),
    loadShots:(shots,name='AgentQueue',opts={})=>call('loadShots',{shots,name,...(opts&&typeof opts==='object'?opts:{})}),
    insertShot:(shot,opts={})=>call('insertShot',{shot,opts},60000),
    insertShots:(shots,opts={})=>call('insertShots',{shots,opts},60000),
    removeInserted:(name=null)=>call('removeInserted',name?{name}:{}),
    moveShot:(name,to)=>call('moveShot',{name,to}),
    reorderShots:(order,opts={})=>call('reorderShots',{order,...(opts&&typeof opts==='object'?opts:{})}),
    stagePatch:(patch,opts={})=>call('stagePatch',{patch,opts},30000),
    fillPatch:(patch,opts={})=>call('fillPatch',patch!==undefined?{patch,opts}:{},120000),
    getPatch:()=>call('getPatch'),
    setPatchIndex:index=>call('setPatchIndex',{index}),
    clearPatch:()=>call('clearPatch'),
    listAssetLibrary:(query='')=>call('listAssetLibrary',{query}),
    fold:collapsed=>call('fold',{collapsed})
  }
  Object.defineProperty(window,'jingdui',{value:api,configurable:true})
  Object.defineProperty(window,'__jingdui',{value:api,configurable:true})
})()
