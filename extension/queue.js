function detectJimengRoute(loc=location){
  const m=/^\/ai-tool\/(?:ai-)?canvas\/([^/?#]+)/.exec(loc.pathname||'')
  if(m) return {supported:true,surface:'canvas',projectId:m[1],scope:'canvas:'+m[1]}
  if(loc.hostname==='127.0.0.1'||loc.pathname==='/ai-tool/generate'){
    return {
      supported:true,
      surface:'generate',
      projectId:null,
      scope:new URLSearchParams(loc.search||'').get('workspace')||'default'
    }
  }
  return {supported:false,surface:'other',projectId:null,scope:'default'}
}

async function mountQueue(host){
  const VERSION=chrome.runtime?.getManifest?.()?.version||'2.3.1'
  const SESSION_ID='S_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7)
  const root=host.attachShadow({mode:'open'})
  const rawPanel=await chrome.runtime.sendMessage({op:'panel'})
  const panelData=rawPanel?.value||rawPanel
  if(!panelData) throw Error('未能加载面板资源')
  const {html,css,digest:loadedDigest=''}=panelData
  let downloadApiReady=panelData.downloadApiReady!==false
  root.innerHTML='<style>'+css+'</style>'+html
  const $=id=>root.getElementById(id)
  const mainEl=root.querySelector?.('main')||null

  const initRoute=detectJimengRoute()
  let scope=initRoute.scope,surface=initRoute.surface,projectId=initRoute.projectId
  let batch=[],folderId,folderName='',log,blocked=false
  let auditOpen=false,auditTab='generations',auditAllScopes=false
  let presetOpen=false,canvasOpen=false,canvasFilter='all',canvasSearchQuery='',patchOpen=false,orderOpen=false
  let canvasBatchDownloading=false,auditBatchDownloading=false,lastRunError=''
  let assetLibrary={id:null,name:'',assets:[],permission:false}
  let saveDirState={bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
  const patchState={
    rawText:'',
    patches:[],
    activeIndex:0,
    manualFiles:[],
    excludedNames:new Set(),
    allowPaidFill:true,
    keepExistingRefs:true,
    nameOverride:null,
    durationOverride:null,
    ratioOverride:null,
    lastError:''
  }
  let preset=typeof normalizePreset==='function'
    ?normalizePreset()
    :{autoZeroFix:true,autoDownload:true,mediaType:'video',freeModel:'auto_free',refMode:'auto',ratio:'keep',resolution:'auto_free',duration:'keep'}
  const audit=typeof openAuditStore==='function'?await openAuditStore(()=>renderAudit()):null

  const debugLogs=[]
  function recordLog(level,event,detail={},persist=false){
    const nowMs=Date.now()
    const tsLocal=typeof formatAuditTime==='function'?formatAuditTime(nowMs):new Date(nowMs).toISOString()
    const entry={ts:new Date(nowMs).toISOString(),tsLocal,level,event,...detail}
    debugLogs.push(entry)
    if(debugLogs.length>200) debugLogs.shift()
    if(level==='error') console.warn('[镜队]',event,detail)
    if(persist&&audit){
      void audit.recordEvent(level,event,{scope,surface,folderName:folderName||null,...detail},nowMs)
    }
  }

  function escapeHtml(val){
    return String(val??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
  }

  function canvasModeLabel(m){
    return m==='first_last'?'首尾帧':m==='omni'?'全能参考':m==='keep'?'保持当前':'智能(≤2图首尾帧)'
  }

  function formatEventDesc(e){
    const shotTag=(e.folderName?e.folderName+'/':'')+(e.shot||'')
    const surfTag=e.surface==='canvas'?('画布'+(e.refMode?'·'+e.refMode:'')+', '):(e.refMode?e.refMode+', ':'')
    switch(e.event){
      case 'shot.submitted':
        return '[提交] '+(shotTag||'当前镜')+' 已点击生成 · 提交时间 '+(e.submittedAtLocal||e.tsLocal)+
          ' ('+surfTag+(e.filesCount||0)+'图'+(e.zeroCostVerified?', 0积分✓':'')+(e.model?', '+e.model:'')+')'
      case 'shot.accepted':
        return '[受理] '+(shotTag||'当前镜')+' 即梦已受理进入排队'+(e.submittedAtLocal?'（提交于 '+e.submittedAtLocal+'）':'')
      case 'shot.completed':
        return '[完成] '+(shotTag||'当前镜')+' 已生成完成'+(e.durationText?' · 耗时 '+e.durationText:'')+
          (e.submittedAtLocal?'（提交于 '+e.submittedAtLocal+'）':'')
      case 'shot.downloaded':
        return '[自动下载] '+(shotTag||'当前镜')+' 已保存'+(e.filename?' → '+e.filename:'')+
          (e.savedToProject===true?'（项目直存✓）':'')+
          (e.watermarkFree===true?'（无水印✓）':'')+(e.attempts>1?'（重试第 '+e.attempts+' 次成功）':'')
      case 'shot.download-failed':
        return '[下载异常] '+(shotTag||'当前镜')+' 下载失败：'+(e.error||'未知错误')
      case 'shot.mentions-bound':
        return '[素材引用] '+(shotTag||'当前镜')+' 已将 '+(e.boundCount||0)+' 处 @ 转为真实素材图引用'+
          (Array.isArray(e.details)&&e.details.length?'（'+e.details.slice(0,4).map(d=>d.token+'→图片'+d.index).join('，')+(e.details.length>4?'…':'')+'）':'')
      case 'preset.auto-download-toggled':
        return '[自动下载开关] 已'+(e.enabled?'开启':'关闭')+(e.actor==='agent'?' (Agent)':'')
      case 'shot.wait-paused':
        return '[暂停等待] '+(shotTag||'当前镜')+' '+(e.note||'队列已暂停，后台继续生成')
      case 'shot.reconciled':
        return '[自动对账] '+(shotTag||e.genId||'历史记录')+' → '+(e.toStatusText||'已核验')+(e.note?'（'+e.note+'）':'')
      case 'audit.status-updated':
        return '[手动改状态] '+(shotTag||e.genId||'')+' 标记为「'+(e.toStatusText||e.toStatus)+'」'+(e.note?'（'+e.note+'）':'')
      case 'audit.item-deleted':
        return '[删除记录] 已删除 '+(shotTag||e.genId||'')+' 审计条目'
      case 'preset.auto-adjusted':
        return '[0积分自动搭配] '+(shotTag?shotTag+' · ':'')+(Array.isArray(e.changes)?e.changes.join('、'):'已校准参数')
      case 'preset.updated':
        return '[默认配置] 已更新：'+(e.summary||'')+(e.actor==='agent'?' (Agent)':'')
      case 'guard.blocked':
        return '[0积分拦截] '+(shotTag?shotTag+' · ':'')+(e.error||'未通过 0 积分校验')
      case 'shot.submit-uncertain':
        return '[待核对] '+(shotTag||'当前镜')+' 点击后状态异常：'+(e.error||'请人工核对')
      case 'shot.failed':
      case 'shot.submit-failed':
      case 'shot.watch-failed':
      case 'shot.prep-failed':
        return '[异常] '+(shotTag?shotTag+' · ':'')+(e.error||e.event)
      case 'shot.prep-retried':
        return '[自愈重试] '+(shotTag?shotTag+' · ':'')+'准备阶段瞬时异常已自动重试（第 '+e.attempt+' 次：'+(e.error||'')+'）'
      case 'shot.gen-retried':
        return '[失败重试] '+(shotTag?shotTag+' · ':'')+'生成失败已自动重试（第 '+e.attempt+' 次：'+(e.error||'')+'）'
      case 'shot.failed-skipped':
        return '[失败跳过] '+(shotTag?shotTag+' · ':'')+(e.reason||e.error||'生成失败')+'，已跳过并继续下一镜'
      case 'queue.circuit-break':
        return '[连续失败熔断] 连续 '+(e.consecutiveFailures||3)+' 镜生成失败，已自动暂停队列（最近：'+(e.lastShot||'')+' · '+(e.error||'')+'）'
      case 'system.sleep-resumed':
        return '[唤醒续跑] 检测到系统休眠或后台冻结恢复（挂起 '+(e.sleptText||'')+'），已自动续期继续监听'
      case 'folder.import':
        return '[导入] 目录 '+(e.name||e.folderName||'')+'（共 '+(e.count||0)+' 镜'+(e.start?'，起点 '+e.start:'')+'）'
      case 'queue.auto-start':
        return '[队列开启] 从 '+(e.from||'当前镜')+' 启动自动队列'+(e.actor==='agent'?' (Agent)':'')
      case 'queue.auto-complete':
        return e.failed>0
          ?('[队列完成] 共 '+(e.total||0)+' 镜 · 完成 '+(e.completed??0)+' 镜，失败跳过 '+e.failed+' 镜')
          :('[队列完成] 全部 '+(e.total||0)+' 镜已生成完成')
      case 'queue.paused':
        return '[队列暂停] 已暂停自动队列'+(e.actor==='agent'?' (Agent)':'')
      case 'queue.select-start':
        return '[切换起点] 设定起始镜头为 '+e.choice+(e.actor==='agent'?' (Agent)':'')
      case 'queue.verify-pending':
        return '[人工核对] '+(shotTag||'待核对镜头')+' 标记为'+(e.accepted?'已提交':'未提交')
      case 'canvas.mode-change':
        return '[参考模式] 切换为「'+canvasModeLabel(e.canvasRefMode)+'」'+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.node-created':
        return '[画布建点] 新建'+(e.mediaType==='image'?'图片':'视频')+'节点 '+(e.nodeId||'')+(e.refMode?' · '+e.refMode:'')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.node-selected':
        return '[画布定位] 选中节点 '+(e.nodeId||'')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.batch-download':
        return '[画布批量下载] 完成 '+(e.succeeded||0)+'/'+(e.total||0)+' 个节点'+(e.skipped?'（跳过已下 '+e.skipped+'）':'')+(e.failed?'（失败 '+e.failed+'）':'')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.queue-restored':
        return '[画布队列恢复] '+(e.name||'画布队列')+'（共 '+(e.total||0)+' 镜，剩余 '+(e.remaining??0)+' 镜'+(e.autoDone?'，已跳过已出片 '+e.autoDone+' 镜':'')+'）'
      case 'queue.retry-failed':
        return '[重跑失败] 已重置 '+(e.count||0)+' 个失败镜头：'+(Array.isArray(e.shots)?e.shots.slice(0,4).join('、'):'')+(e.actor==='agent'?' (Agent)':'')
      case 'audit.batch-retry-downloads':
        return '[批量补下] 补下完成 '+(e.succeeded||0)+'/'+(e.total||0)+' 个'+(e.failed?'（仍失败 '+e.failed+'）':' ✓')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.materials-uploaded':
        return '[画布传素材] 已上传 '+(e.uploadedCount||0)+'/'+(e.totalRequested||0)+' 张素材图至'+(e.target==='board'?'画布面板':'画布节点')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.shots-staged':
        return '[画布铺镜] 已铺设 '+(e.stagedCount||0)+'/'+(e.totalPlanned||0)+' 个镜头节点（未提交）'+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.node-chained':
        return '[画布续镜] 从 '+(e.chainedFrom||'节点')+' 提取画面并新建视频节点 '+(e.nodeId||'')+(e.actor==='agent'?' (Agent)':'')
      case 'canvas.node-cloned':
        return '[画布重做] 复制节点 '+(e.clonedFrom||'')+' → '+(e.nodeId||'')+(e.actor==='agent'?' (Agent)':'')
      case 'shot.fill':
        return '[填写] '+(shotTag||'当前镜')+' 已填入 '+(e.filesCount||0)+' 张参考图与提示词'+
          (e.paidFill?' [积分仅填]':'')+(e.mentionsBound?' (自动@×'+e.mentionsBound+')':'')+
          (e.refMode?' ('+e.refMode+')':'')+(e.actor==='agent'?' (Agent)':'')
      case 'shot.drag-fill':
        return '[拖出填写] '+(shotTag||'当前镜')+' 已拖出面板触发一键填写'
      case 'patch.staged':
        return '[补镜载入] '+(e.name||'补镜')+'（共 '+(e.patchesCount||1)+' 段，匹配 '+(e.matchedCount||0)+' 图'+(e.missingCount?'，缺 '+e.missingCount+' 图':'')+(e.duration?'，'+e.duration:'')+'）'+(e.actor==='agent'?' (Agent)':'')
      case 'patch.filled':
        return '[补镜填入] '+(e.shot||'补镜')+' 已填入 '+(e.filesCount||0)+' 图'+(e.mentionsBound?' + '+e.mentionsBound+' 个真实@':'')+(e.duration?' · '+e.duration:'')+(e.paidFill?'（积分仅填）':'')+(e.actor==='agent'?' (Agent)':'')
      case 'queue.inserted':
        return '[补拍插队] 已插队 '+(e.count||1)+' 镜：'+(Array.isArray(e.names)?e.names.join('、'):(e.name||''))+(e.actor==='agent'?' (Agent)':'')
      case 'queue.inserted-removed':
        return '[移除插队] 已移除 '+(e.removed||0)+' 个插队镜头'+(e.actor==='agent'?' (Agent)':'')
      case 'queue.reordered':
        return '[调整顺序] '+(e.shot?(e.shot+' 移至第 '+((e.to??0)+1)+' 位'):'已更新队列顺序')+(e.actor==='agent'?' (Agent)':'')
      case 'shot.clear':
        return '[清空] 已清空输入区素材与提示词'+(e.actor==='agent'?' (Agent)':'')
      case 'audit.exported':
        return '[导出] 已导出审计日志 ('+String(e.format||'json').toUpperCase()+')'
      case 'audit.cleared':
        return '[清理] 已清理历史审计记录（移除 '+e.removedGenerations+' 条生成记录）'
      default:
        return '['+e.event+'] '+(shotTag?shotTag+' ':'')+(e.error||'')
    }
  }

  function formatSaveDirPreview(state,epFolder,mediaType='video'){
    if(!state?.bound||!state.name) return ''
    const cleanRoot=String(state.name).trim()
    const lower=cleanRoot.toLowerCase()
    const mediaDir=mediaType==='image'?'images':'videos'
    const curShotName=(typeof jobs!=='undefined'&&typeof currentShot==='function')?(currentShot()?.name||''):''
    let epCode=null
    for(const raw of [curShotName,epFolder]){
      const m=/(?:^|[^A-Za-z0-9])(EP\d{2,4})(?=$|[^0-9A-Za-z])/i.exec(String(raw||''))
      if(m){epCode=m[1].toUpperCase();break}
    }
    if(lower==='videos'||lower==='images'||lower==='audio') return cleanRoot+'/'
    if(/^ep\d{2,4}$/i.test(cleanRoot)) return cleanRoot+'/'+mediaDir+'/'
    if(lower==='episodes') return cleanRoot+'/'+(epCode||'EPxxx')+'/'+mediaDir+'/'
    if(state.hasEpisodesDir) return cleanRoot+'/episodes/'+(epCode||'EPxxx')+'/'+mediaDir+'/'
    return epCode?(cleanRoot+'/'+epCode+'/'+mediaDir+'/'):(cleanRoot+'/')
  }

  function renderPresetUI(busy=false){
    if($('surfaceBadge')){
      $('surfaceBadge').textContent=surface==='canvas'?'画布模式':'生成页'
      $('surfaceBadge').setAttribute('data-surface',surface)
    }
    if($('presetSummary')){
      const sum=typeof summarizePreset==='function'
        ?summarizePreset(preset)
        :((preset.autoZeroFix?'0积分自动✓':'0积分校验')+' · '+(preset.mediaType==='image'?'图片':'视频'))
      $('presetSummary').textContent=sum
      $('presetSummary').title=sum
    }
    if($('presetToggle')) $('presetToggle').setAttribute('aria-expanded',String(presetOpen))
    if($('presetDrawer')) $('presetDrawer').hidden=!presetOpen
    if(mainEl) mainEl.setAttribute('data-preset-open',String(presetOpen))
    if($('optAutoZero')){
      $('optAutoZero').checked=!!preset.autoZeroFix
      $('optAutoZero').disabled=busy
    }
    if($('optAutoBindMentions')){
      $('optAutoBindMentions').checked=preset.autoBindMentions!==false
      $('optAutoBindMentions').disabled=busy
    }
    if($('optAllowPaidFill')){
      $('optAllowPaidFill').checked=!!preset.allowPaidFill
      $('optAllowPaidFill').disabled=busy
    }
    if($('optAutoDownload')){
      const on=!!preset.autoDownload
      $('optAutoDownload').checked=on
      $('optAutoDownload').disabled=false
      if($('autoDownloadBar')) $('autoDownloadBar').setAttribute('data-on',String(on))
      if($('autoDownloadState')) $('autoDownloadState').textContent=on?'开':'关'
      if($('autoDownloadHint')){
        const extHint=preset.mediaType==='image'?'png':'mp4'
        const dirHint=folderName?('下载/镜队/'+folderName+'/镜头.'+extHint):('下载/镜队/镜头.'+extHint)
        let hintText
        if(!on){
          hintText='已关闭 · 仅保留在即梦云端'
        }else if(saveDirState.bound&&saveDirState.permission){
          hintText='直存项目：'+formatSaveDirPreview(saveDirState,folderName,preset.mediaType)
        }else if(saveDirState.bound&&!saveDirState.permission){
          hintText='项目目录「'+saveDirState.name+'」需授权写入（当前暂回退下载目录）'
        }else if(!downloadApiReady){
          hintText='需在 chrome://extensions 重载扩展以启用下载权限'
        }else{
          hintText='保存至 '+dirHint
        }
        $('autoDownloadHint').textContent=hintText
        $('autoDownloadHint').title=hintText
      }
      if($('autoSaveDirBtn')){
        const btn=$('autoSaveDirBtn')
        btn.textContent=!saveDirState.bound
          ?'选项目目录'
          :!saveDirState.permission
            ?('授权写入 · '+saveDirState.name)
            :('项目目录 · '+saveDirState.name)
        btn.setAttribute('data-bound',String(!!(saveDirState.bound&&saveDirState.permission)))
        btn.setAttribute('data-need-perm',String(!!(saveDirState.bound&&!saveDirState.permission)))
      }
      if($('autoSaveDirClearBtn')){
        $('autoSaveDirClearBtn').hidden=!saveDirState.bound
      }
    }
    const map={
      optMediaType:'mediaType',
      optRefMode:'refMode',
      optFreeModel:'freeModel',
      optRatio:'ratio',
      optResolution:'resolution',
      optDuration:'duration',
      optOnGenFail:'onGenFail'
    }
    for(const [id,key] of Object.entries(map)){
      const el=$(id)
      if(!el) continue
      el.value=preset[key]
      el.disabled=busy||((key==='duration'||key==='refMode')&&preset.mediaType==='image')
    }
  }

  function getLiveAuditIds(){
    const ids=new Set()
    if(typeof jobs!=='undefined'){
      for(const j of jobs){
        if((active||watching.has(j))&&j.sent&&!j.done&&j.auditId) ids.add(j.auditId)
      }
    }
    if(typeof watching!=='undefined'){
      for(const j of watching){
        if(j.sent&&!j.done&&j.auditId) ids.add(j.auditId)
      }
    }
    return ids
  }

  function renderAudit(){
    if(!$('auditBadge')||$('body')?.hidden) return
    if(!audit){
      $('auditBadge').textContent='未启用'
      return
    }
    const filterScope=auditAllScopes?null:scope
    const data=audit.query({scope:filterScope,limit:80,sessionId:SESSION_ID})
    const sum=data.summary
    const liveIds=getLiveAuditIds()
    const staleItems=data.generations.filter(g=>
      !liveIds.has(g.id)&&!g.cloudGenerating&&['intent','submitted','accepted','unconfirmed','uncertain'].includes(g.status)
    )
    if(!sum.totalSubmissions){
      $('auditBadge').textContent='0 条提交'
    }else{
      const countPart=sum.todaySubmissions>0?('今日 '+sum.todaySubmissions):('累计 '+sum.totalSubmissions)
      const latestPart=sum.lastSubmittedTimeShort
        ?(' · '+(sum.lastSubmittedShot?sum.lastSubmittedShot+' ':'')+sum.lastSubmittedTimeShort)
        :''
      $('auditBadge').textContent=countPart+latestPart
    }
    $('auditBadge').title=sum.lastSubmittedAtLocal
      ?('最近一次提交：'+(sum.lastSubmittedFolder?sum.lastSubmittedFolder+'/':'')+(sum.lastSubmittedShot||'')+' @ '+sum.lastSubmittedAtLocal)
      :'暂无生成提交记录'

    if($('auditToggle')) $('auditToggle').setAttribute('aria-expanded',String(auditOpen))
    if($('auditDrawer')) $('auditDrawer').hidden=!auditOpen
    if(mainEl) mainEl.setAttribute('data-audit-open',String(auditOpen))
    if(!auditOpen) return

    if($('tabGens')) $('tabGens').setAttribute('aria-selected',String(auditTab==='generations'))
    if($('tabEvents')) $('tabEvents').setAttribute('aria-selected',String(auditTab==='events'))
    if($('auditScopeBtn')){
      $('auditScopeBtn').textContent=auditAllScopes?'全部':'本区'
      $('auditScopeBtn').setAttribute('data-active',String(auditAllScopes))
    }

    if($('auditSummary')){
      const prefix=auditAllScopes?'[全部工作区] ':''
      if(!sum.totalRecords&&!data.events.length){
        $('auditSummary').textContent=prefix+'暂无生成提交记录，每次提交将精确记录到秒'
      }else{
        const parts=[
          '提交 '+sum.totalSubmissions,
          '完成 '+sum.completedCount
        ]
        if(sum.downloadedCount) parts.push('已下 '+sum.downloadedCount)
        if(sum.inFlightCount) parts.push('排队/进行 '+sum.inFlightCount)
        const unconfCount=data.generations.filter(g=>g.status==='unconfirmed').length
        if(unconfCount) parts.push('待确认 '+unconfCount)
        if(sum.failedCount) parts.push('异常 '+sum.failedCount)
        if(sum.avgDurationText) parts.push('均耗 '+sum.avgDurationText)
        const summaryText=escapeHtml(prefix+parts.join(' · '))
        const dlFailedItems=data.generations.filter(g=>g.status==='done'&&g.downloadStatus==='failed')
        const acts=[]
        if(auditTab==='generations'&&dlFailedItems.length>0){
          acts.push('<span role="button" tabindex="0" class="audit-act warn" data-act="retry-failed-downloads" title="使用扩展后台接口批量重试所有下载失败的已出片记录">'+(auditBatchDownloading?'补下中…':'↻ 补下失败('+dlFailedItems.length+')')+'</span>')
        }
        if(auditTab==='generations'&&staleItems.length>0){
          acts.push('<span role="button" tabindex="0" class="audit-act ok" data-act="all-stale-done" title="将历史遗留的排队/待确认记录一键标记为已完成">一键全标完成('+staleItems.length+')</span>')
        }
        const actsHtml=acts.length?('<span class="audit-summary-acts">'+acts.join('')+'</span>'):''
        $('auditSummary').innerHTML='<span>'+summaryText+'</span>'+actsHtml
      }
    }

    if(!$('auditList')) return
    if(auditTab==='events'){
      if(!data.events.length){
        $('auditList').innerHTML='<div class="audit-empty">暂无审计操作流水</div>'
        return
      }
      $('auditList').innerHTML=data.events.map(e=>{
        const desc=formatEventDesc(e)
        return '<div class="audit-evt" data-lv="'+escapeHtml(e.level||'info')+'" title="'+escapeHtml(e.ts)+'">'+
          '<span class="audit-evt-ts">'+escapeHtml(e.tsLocal||e.ts)+'</span>'+
          '<span>'+escapeHtml(desc)+'</span></div>'
      }).join('')
      return
    }

    if(!data.generations.length){
      $('auditList').innerHTML='<div class="audit-empty">暂无生成提交记录<br>点击「一键提交」或开启「自动队列」后自动记录每次提交时间</div>'
      return
    }
    $('auditList').innerHTML=data.generations.map(g=>{
      const label=(g.folderName?g.folderName+' / ':'')+(g.shot||'Manual')
      const subTime=g.submittedAtLocal||(g.intentAtLocal?g.intentAtLocal+' (未确认点击)':'未提交')
      const metaParts=[]
      if(g.surface==='canvas'||g.refMode){
        metaParts.push(escapeHtml(g.surfaceText))
      }
      if(g.completedAtLocal){
        metaParts.push((g.reconciledNote?'核验 ':'完成 ')+escapeHtml(formatAuditTime(g.completedAtMs,{date:false})))
      }
      if(g.durationText){
        metaParts.push((g.status==='done'?'耗时 ':'已等 ')+escapeHtml(g.durationText))
      }else if(g.cloudGenerating){
        metaParts.push('云端生成中')
      }
      metaParts.push(escapeHtml(g.triggerText))
      metaParts.push((g.filesCount||0)+'图')
      metaParts.push(g.zeroCostVerified?'0积分✓':'0积分?')
      if(g.downloadStatus==='done') metaParts.push(g.downloadWatermarkFree===true?'无水印已下✓':'已下载✓')
      else if(g.downloadStatus==='downloading') metaParts.push('下载中…')
      else if(g.downloadStatus==='failed') metaParts.push('下载失败')
      if(g.model) metaParts.push(escapeHtml(g.model))

      const tipLines=[
        '记录ID: '+g.id+' (#'+g.seq+')',
        '生成场景: '+(g.surfaceText||'生成页'),
        g.nodeId?('画布节点: '+g.nodeId):'',
        '工作区: '+(g.scope||'default'),
        '镜头: '+label,
        '精确提交: '+(g.submittedAtMs?formatAuditTime(g.submittedAtMs,{ms:true}):'未点击'),
        g.acceptedAtMs?('即梦受理: '+formatAuditTime(g.acceptedAtMs,{ms:true})):'',
        g.completedAtMs?('完成/核验: '+formatAuditTime(g.completedAtMs,{ms:true})):'',
        g.durationText?('生成耗时: '+g.durationText):'',
        '触发来源: '+g.triggerText,
        '参考素材: '+(g.filesCount||0)+' 张'+((g.fileNames?.length)?' ('+g.fileNames.join(', ')+')':''),
        '提示词: '+(g.promptLength||0)+' 字'+(g.promptDigest?' (#'+g.promptDigest+')':''),
        '0积分校验: '+(g.zeroCostVerified?'通过':'未确认'),
        g.downloadStatusText?('下载状态: '+g.downloadStatusText+(g.downloadFilename?' ('+g.downloadFilename+')':'')):'',
        g.downloadError?('下载异常: '+g.downloadError):'',
        g.reconciledNote?('状态说明: '+g.reconciledNote):'',
        g.videoKey?('产物标识: '+g.videoKey):'',
        g.error?('错误信息: '+g.error):''
      ].filter(Boolean).join('\n')

      const gid=escapeHtml(g.id)
      const dlChipLabel=g.downloadStatus==='downloading'?'下载中…':g.downloadStatus==='failed'?'↻ 重试下载':g.downloadStatus==='done'?'⬇ 再下':'⬇ 下载'
      const actionsHtml=g.status==='done'
        ?('<div class="audit-actions">'+
            '<span role="button" tabindex="0" class="audit-act ok" data-gen-id="'+gid+'" data-act="download" title="通过扩展后台 downloads API 下载此镜无水印原片（不会触发二次拦截）">'+dlChipLabel+'</span>'+
            '<span role="button" tabindex="0" class="audit-act warn" data-gen-id="'+gid+'" data-act="requeue" title="需要重新生成此镜？点击标为已重排并定位回该镜头">↺ 重排此镜</span>'+
            '<span role="button" tabindex="0" class="audit-act muted" data-gen-id="'+gid+'" data-act="delete" title="删除此条审计记录">删除</span>'+
          '</div>')
        :('<div class="audit-actions">'+
            '<span role="button" tabindex="0" class="audit-act ok" data-gen-id="'+gid+'" data-act="done" title="已在即梦出片？点击手动标为已完成并同步更新队列进度">✓ 已完成</span>'+
            '<span role="button" tabindex="0" class="audit-act warn" data-gen-id="'+gid+'" data-act="requeue" title="实际未生成？标为需重排并定位回该镜头">↺ 重排</span>'+
            (g.status!=='failed'?'<span role="button" tabindex="0" class="audit-act err" data-gen-id="'+gid+'" data-act="failed" title="手动标记为生成失败">✕ 失败</span>':'')+
            '<span role="button" tabindex="0" class="audit-act muted" data-gen-id="'+gid+'" data-act="delete" title="删除此条审计记录">删</span>'+
          '</div>')

      return '<div class="audit-card" data-gen-id="'+gid+'" data-st="'+escapeHtml(g.status)+'" data-done="'+String(g.status==='done')+'" title="'+escapeHtml(tipLines)+'">'+
        '<div class="audit-row">'+
          '<span class="audit-shot"><span class="audit-seq">#'+escapeHtml(g.seq)+'</span>'+escapeHtml(label)+'</span>'+
          '<span class="audit-pill" data-st="'+escapeHtml(g.status)+'">'+escapeHtml(g.statusText)+'</span>'+
        '</div>'+
        '<div class="audit-time">提交时间：'+escapeHtml(subTime)+'</div>'+
        '<div class="audit-meta">'+metaParts.join(' · ')+'</div>'+
        (g.downloadFilename&&g.downloadStatus==='done'?'<div class="audit-note">已保存：'+escapeHtml(g.downloadFilename)+'</div>':'')+
        (g.reconciledNote?'<div class="audit-note">'+escapeHtml(g.reconciledNote)+'</div>':'')+
        (g.downloadError?'<div class="audit-err">下载异常：'+escapeHtml(g.downloadError)+'</div>':'')+
        (g.error?'<div class="audit-err">原因：'+escapeHtml(g.error)+'</div>':'')+
        actionsHtml+
      '</div>'
    }).join('')
  }

  function bindRoleClick(el,handler){
    if(!el) return
    el.onclick=handler
    el.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();handler(e)}
    }
  }

  function flashChip(el,okText){
    if(!el) return
    const prev=el.dataset.origText||el.textContent
    el.dataset.origText=prev
    el.textContent=okText
    setTimeout(()=>{el.textContent=prev},1400)
  }

  async function copyAuditSummary(){
    if(!audit) return false
    const text=audit.exportData('text',{scope:auditAllScopes?null:scope})
    let copied=false
    if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText){
      try{await navigator.clipboard.writeText(text);copied=true}catch{}
    }
    if(!copied&&document.createElement&&document.body?.appendChild){
      try{
        const ta=document.createElement('textarea')
        ta.value=text
        ta.style.cssText='position:fixed;opacity:0;pointer-events:none'
        document.body.appendChild(ta)
        ta.select?.()
        copied=!!document.execCommand?.('copy')
        ta.remove?.()
      }catch{}
    }
    await audit.recordEvent('info','audit.exported',{scope,surface,folderName:folderName||null,format:'text',actor:'user'})
    flashChip($('auditCopyBtn'),copied?'已复制✓':'已生成')
    return text
  }

  function triggerDownload(filename,content,mime){
    if(typeof Blob!=='function'||typeof URL?.createObjectURL!=='function'||!document.createElement) return false
    const blob=new Blob([content],{type:mime})
    const url=URL.createObjectURL(blob)
    const a=document.createElement('a')
    a.href=url
    a.download=filename
    document.body?.appendChild?.(a)
    a.click?.()
    a.remove?.()
    setTimeout(()=>URL.revokeObjectURL?.(url),1500)
    return true
  }

  async function exportAuditFile(format){
    if(!audit) return ''
    const filterScope=auditAllScopes?null:scope
    const content=audit.exportData(format,{scope:filterScope})
    const stamp=(typeof formatAuditTime==='function'?formatAuditTime(Date.now()):'export').replace(/[: ]/g,'-')
    const tag=(folderName||filterScope||'all').replace(/[^\w\u4e00-\u9fa5-]+/g,'_')
    const ext=format==='csv'?'csv':'json'
    const mime=format==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8'
    triggerDownload('jingdui-audit-'+tag+'-'+stamp+'.'+ext,content,mime)
    await audit.recordEvent('info','audit.exported',{scope,surface,folderName:folderName||null,format,actor:'user'})
    flashChip(format==='csv'?$('auditCsvBtn'):$('auditJsonBtn'),'已导出✓')
    return content
  }

  const MODAL_ICONS={
    warn:'<svg viewBox="0 0 20 20" width="18" height="18" fill="none"><path d="M10 3.2 17.4 16a1.1 1.1 0 0 1-.95 1.65H3.55A1.1 1.1 0 0 1 2.6 16L10 3.2Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M10 8v4.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="10" cy="14.6" r=".95" fill="currentColor"/></svg>',
    danger:'<svg viewBox="0 0 20 20" width="18" height="18" fill="none"><circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.65"/><path d="M10 6.5v4.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="10" cy="13.8" r=".95" fill="currentColor"/></svg>',
    info:'<svg viewBox="0 0 20 20" width="18" height="18" fill="none"><circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.65"/><path d="M7.2 10.2 9.1 12.1 13.1 8.1" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  }
  let activeModalResolve=null,activeModalPrevFocus=null,activeModalKeyHandler=null
  function closeConfirmModal(result=false){
    const modalEl=$('jdModal')
    if(activeModalKeyHandler){
      document.removeEventListener?.('keydown',activeModalKeyHandler,true)
      activeModalKeyHandler=null
    }
    if(modalEl) modalEl.hidden=true
    const resolve=activeModalResolve
    activeModalResolve=null
    const prev=activeModalPrevFocus
    activeModalPrevFocus=null
    if(prev&&prev.isConnected!==false){
      try{prev.focus?.()}catch{}
    }
    if(resolve) resolve(!!result)
  }
  function askConfirm(opts={}){
    const {
      title='确认操作',
      message='',
      detail='',
      tone='warn',
      confirmText='确定',
      cancelText='取消'
    }=typeof opts==='string'?{message:opts}:(opts||{})
    const modalEl=$('jdModal'),cardEl=$('jdModalCard'),okBtn=$('jdModalOk'),cancelBtn=$('jdModalCancel')
    if(!modalEl||!okBtn||!cancelBtn){
      return Promise.resolve(typeof confirm==='function'?confirm(message||title):true)
    }
    if(activeModalResolve) closeConfirmModal(false)
    if(cardEl) cardEl.setAttribute('data-tone',tone)
    if($('jdModalIcon')) $('jdModalIcon').innerHTML=MODAL_ICONS[tone]||MODAL_ICONS.warn
    if($('jdModalTitle')) $('jdModalTitle').textContent=title
    if($('jdModalMsg')) $('jdModalMsg').textContent=message
    if($('jdModalDetail')){
      $('jdModalDetail').hidden=!detail
      $('jdModalDetail').textContent=detail||''
    }
    okBtn.textContent=confirmText
    cancelBtn.textContent=cancelText
    activeModalPrevFocus=root.activeElement||document.activeElement||null
    modalEl.hidden=false
    return new Promise(resolve=>{
      activeModalResolve=resolve
      bindRoleClick(okBtn,()=>closeConfirmModal(true))
      bindRoleClick(cancelBtn,()=>closeConfirmModal(false))
      modalEl.onclick=e=>{
        if(e?.target===modalEl) closeConfirmModal(false)
      }
      activeModalKeyHandler=e=>{
        if(modalEl.hidden) return
        if(e?.key==='Escape'){
          e.preventDefault?.()
          e.stopPropagation?.()
          closeConfirmModal(false)
        }else if(e?.key==='Enter'){
          const curFocus=root.activeElement||document.activeElement
          if(curFocus===cancelBtn) return
          e.preventDefault?.()
          e.stopPropagation?.()
          closeConfirmModal(true)
        }
      }
      document.addEventListener?.('keydown',activeModalKeyHandler,true)
      requestAnimationFrame(()=>{
        try{(tone==='danger'?cancelBtn:okBtn).focus?.()}catch{}
      })
    })
  }

  function fold(collapsed){
    $('body').hidden=collapsed
    $('fold').setAttribute('aria-expanded',String(!collapsed))
    if(mainEl) mainEl.setAttribute('data-collapsed',String(!!collapsed))
  }
  const initPrefs=await chrome.storage.local.get(['collapsed','auditOpen','auditTab','auditAllScopes','canvasRefMode','presetOpen','canvasOpen','patchOpen','preset1'])
  fold(initPrefs.collapsed===true)
  auditOpen=initPrefs.auditOpen===true
  presetOpen=initPrefs.presetOpen===true
  canvasOpen=initPrefs.canvasOpen===true
  patchOpen=initPrefs.patchOpen===true
  if(initPrefs.auditTab==='events'||initPrefs.auditTab==='generations') auditTab=initPrefs.auditTab
  auditAllScopes=initPrefs.auditAllScopes===true
  if(initPrefs.preset1&&typeof normalizePreset==='function'){
    preset=normalizePreset(initPrefs.preset1)
  }else if(['auto','first_last','omni','keep'].includes(initPrefs.canvasRefMode)&&typeof normalizePreset==='function'){
    preset=normalizePreset({refMode:initPrefs.canvasRefMode})
  }

  $('fold').onclick=()=>{
    fold(!$('body').hidden)
    chrome.storage.local.set({collapsed:$('body').hidden})
    if(!$('body').hidden) render()
  }
  $('fold').onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();$('fold').click()}
  }
  bindRoleClick($('presetToggle'),()=>{
    presetOpen=!presetOpen
    chrome.storage.local.set({presetOpen})
    render()
  })

  function getCanvasNodesSnapshot(){
    if(surface!=='canvas') return {total:0,mediaTotal:0,videoNodes:0,imageNodes:0,readyCount:0,readyVideos:0,readyImages:0,processingCount:0,processingVideos:0,processingImages:0,blankCount:0,failedCount:0,selectedNodeId:null,selectedKind:null,nodes:[]}
    const res=typeof page==='function'?page('listNodes',cfg):null
    if(!res||res.error) return {total:0,mediaTotal:0,videoNodes:0,imageNodes:0,readyCount:0,readyVideos:0,readyImages:0,processingCount:0,processingVideos:0,processingImages:0,blankCount:0,failedCount:0,selectedNodeId:null,selectedKind:null,nodes:[]}
    return res
  }

  function getCanvasFormSnapshot(){
    if(surface!=='canvas') return {open:false,selectedNodeId:null,zeroCost:{ok:false}}
    const res=typeof page==='function'?page('inspectForm',cfg):null
    if(!res||res.error) return {open:false,selectedNodeId:null,zeroCost:{ok:false}}
    return res
  }

  function renderCanvasUI(busy=false){
    const sec=$('canvasSection')
    if(!sec) return
    const isCvs=surface==='canvas'
    sec.hidden=!isCvs
    if(mainEl) mainEl.setAttribute('data-canvas-open',String(isCvs&&canvasOpen))
    if(!isCvs||$('body')?.hidden) return

    const summary=getCanvasNodesSnapshot()
    if($('canvasToggle')) $('canvasToggle').setAttribute('aria-expanded',String(canvasOpen))
    if($('canvasDrawer')) $('canvasDrawer').hidden=!canvasOpen
    if($('canvasBadge')){
      const parts=[]
      if(summary.mediaTotal>0){
        parts.push(summary.mediaTotal+' 节点')
        if(summary.readyCount) parts.push(summary.readyCount+' 出片')
        if(summary.processingCount) parts.push(summary.processingCount+' 生成中')
        if(!summary.readyCount&&!summary.processingCount&&summary.blankCount) parts.push(summary.blankCount+' 空白')
      }else{
        parts.push('暂无节点')
      }
      $('canvasBadge').textContent=parts.join(' · ')
    }

    const disableCreate=busy||canvasBatchDownloading
    if($('canvasNewVideoBtn')) $('canvasNewVideoBtn').setAttribute('aria-disabled',String(disableCreate))
    if($('canvasNewImageBtn')) $('canvasNewImageBtn').setAttribute('aria-disabled',String(disableCreate))
    if($('canvasUploadAllBtn')){
      const poolCnt=typeof listAvailableAssetNames==='function'?listAvailableAssetNames().length:0
      $('canvasUploadAllBtn').setAttribute('aria-disabled',String(disableCreate))
      $('canvasUploadAllBtn').textContent=poolCnt>0?('传素材('+poolCnt+')'):'传全部素材'
    }
    for(const [id,val] of [['canvasModeAuto','auto'],['canvasModeFirstLast','first_last'],['canvasModeOmni','omni']]){
      const el=$(id)
      if(!el) continue
      el.setAttribute('data-active',String(preset.refMode===val))
      el.setAttribute('aria-disabled',String(busy))
    }

    if(!canvasOpen) return

    const filterCounts={all:summary.mediaTotal,ready:summary.readyCount,blank:summary.blankCount,failed:summary.failedCount}
    const filterLabels={all:'全部',ready:'已出片',blank:'空白',failed:'失败'}
    for(const [id,val] of [['canvasFilterAll','all'],['canvasFilterReady','ready'],['canvasFilterBlank','blank'],['canvasFilterFailed','failed']]){
      const el=$(id)
      if(!el) continue
      el.setAttribute('aria-selected',String(canvasFilter===val))
      const c=filterCounts[val]||0
      el.textContent=c>0?(filterLabels[val]+'('+c+')'):filterLabels[val]
      if(val==='failed') el.hidden=c===0&&canvasFilter!=='failed'
    }
    if($('canvasCheckSelBtn')) $('canvasCheckSelBtn').setAttribute('aria-disabled',String(busy||canvasBatchDownloading))
    if($('canvasFitBtn')) $('canvasFitBtn').setAttribute('aria-disabled',String(false))
    if($('canvasStageBtn')){
      const unfilledCnt=jobs.filter(j=>!j.done&&!j.sent&&!j.filled).length
      $('canvasStageBtn').setAttribute('aria-disabled',String(disableCreate||blocked||unfilledCnt===0))
      $('canvasStageBtn').textContent=unfilledCnt>0?('铺镜('+unfilledCnt+')'):'铺镜到画布'
    }
    if($('canvasQueueBlanksBtn')){
      const blankCnt=summary.blankCount||0
      $('canvasQueueBlanksBtn').setAttribute('aria-disabled',String(disableCreate||blankCnt===0))
      $('canvasQueueBlanksBtn').textContent=blankCnt>0?('空白入队('+blankCnt+')'):'空白入队'
    }
    if($('canvasStrategyBtn')){
      const strat=preset.canvasNodeStrategy||'auto'
      const stratLbl=strat==='reuse_blank'?'策略:复用空白':strat==='always_new'?'策略:总是新建':'策略:默认'
      $('canvasStrategyBtn').textContent=stratLbl
      $('canvasStrategyBtn').setAttribute('data-active',String(strat!=='auto'))
      $('canvasStrategyBtn').setAttribute('aria-disabled',String(busy))
    }
    if($('canvasDownloadAllBtn')){
      const canDl=!canvasBatchDownloading&&summary.readyCount>0
      $('canvasDownloadAllBtn').setAttribute('aria-disabled',String(!canDl))
      $('canvasDownloadAllBtn').textContent=canvasBatchDownloading
        ?'下载中…'
        :(summary.readyCount>0?('全部下载('+summary.readyCount+')'):'全部下载')
    }

    const selBar=$('canvasSelBar')
    if(selBar){
      const formInfo=getCanvasFormSnapshot()
      if(formInfo.open){
        const kindTxt=formInfo.mediaType==='image'?'图片节点':'视频节点'
        const bits=[kindTxt]
        if(formInfo.refMode) bits.push(formInfo.refMode)
        if(formInfo.model) bits.push(formInfo.model)
        if(formInfo.ratio) bits.push(formInfo.ratio)
        if(formInfo.resolution) bits.push(formInfo.resolution)
        if(formInfo.duration&&formInfo.mediaType!=='image') bits.push(formInfo.duration)
        if(formInfo.referencesCount) bits.push(formInfo.referencesCount+'图')
        bits.push(formInfo.zeroCost?.ok?'0积分✓':'待校验0积分')
        selBar.textContent='当前选中：'+bits.join(' · ')
        selBar.setAttribute('data-zero',String(!!formInfo.zeroCost?.ok))
      }else{
        selBar.textContent='未选中画布节点 · 点击下方「定位」或上方「+ 视频/+ 图片」'
        selBar.removeAttribute('data-zero')
      }
    }

    const listEl=$('canvasNodeList')
    if(!listEl) return
    const q=canvasSearchQuery.trim().toLowerCase()
    const filtered=summary.nodes.filter(n=>{
      if(canvasFilter==='ready'&&!(n.ready>0)) return false
      if(canvasFilter==='blank'&&n.state!=='blank') return false
      if(canvasFilter==='failed'&&n.state!=='failed') return false
      if(q&&!((n.title||'').toLowerCase().includes(q)||(n.nodeId||'').toLowerCase().includes(q))) return false
      return true
    })
    if(!filtered.length){
      listEl.innerHTML='<div class="audit-empty">'+(summary.mediaTotal?'当前筛选下无匹配画布节点':'画布暂无视频/图片节点，点击上方「+ 视频」或「传全部素材」快速开始')+'</div>'
      return
    }
    const curJob=currentShot()
    const canFillShot=!busy&&!blocked&&!!curJob&&!curJob.sent
    const stateLabel=n=>n.isBoardAsset?'素材':n.state==='ready'?'已出片':n.state==='processing'?'生成中':n.state==='failed'?'失败':'空白'
    const statePillAttr=n=>n.isBoardAsset?'paused':n.state==='ready'?'done':n.state==='processing'?'submitted':n.state==='failed'?'failed':'paused'
    listEl.innerHTML=filtered.map(n=>{
      const nid=escapeHtml(n.nodeId||'')
      const kindLbl=n.isBoardAsset?'素材':(n.kind==='image'?'图片':'视频')
      const titleTxt=escapeHtml(n.title||((n.kind==='image'?'图片节点':'视频节点')+' #'+(n.index+1)))
      const chainLbl=n.kind==='image'?'图生视频':'尾帧续镜'
      const chainTip=n.kind==='image'?'以此图片节点作为首帧，新建视频节点':'提取此视频尾帧作为首帧，新建续接视频节点'
      return '<div class="canvas-node-card" role="listitem" data-node-id="'+nid+'" data-nst="'+escapeHtml(n.state)+'" data-selected="'+String(!!n.selected)+'">'+
        '<div class="canvas-node-top">'+
          '<span class="canvas-kind" data-kind="'+escapeHtml(n.kind)+'">'+kindLbl+'</span>'+
          '<span class="canvas-node-name" title="'+titleTxt+(nid?' ('+nid+')':'')+'">'+titleTxt+'</span>'+
          '<span class="audit-pill" data-st="'+statePillAttr(n)+'">'+stateLabel(n)+(n.selected?'·选中':'')+'</span>'+
        '</div>'+
        '<div class="canvas-node-acts">'+
          '<span role="button" tabindex="0" class="audit-act" data-cvs-act="select" data-node-id="'+nid+'" title="定位并打开此画布节点的编辑面板">定位</span>'+
          (n.state==='blank'&&canFillShot?'<span role="button" tabindex="0" class="audit-act ok" data-cvs-act="fill" data-node-id="'+nid+'" title="将当前待处理镜头 '+escapeHtml(curJob.name)+' 填入此空白节点（不提交）">填此镜</span>':'')+
          (n.ready>0?'<span role="button" tabindex="0" class="audit-act sky" data-cvs-act="chain" data-node-id="'+nid+'" title="'+chainTip+'">'+chainLbl+'</span>':'')+
          (n.ready>0?'<span role="button" tabindex="0" class="audit-act ok" data-cvs-act="download" data-node-id="'+nid+'" title="下载此画布节点的无水印成片">⬇ 下载</span>':'')+
          (n.state==='failed'&&!busy?'<span role="button" tabindex="0" class="audit-act warn" data-cvs-act="clone" data-node-id="'+nid+'" title="复制此失败节点的提示词与参数，新建节点重做">重做</span>':'')+
          (n.ready>0&&!busy?'<span role="button" tabindex="0" class="audit-act" data-cvs-act="clone" data-node-id="'+nid+'" title="复制此节点的提示词与参数，新建节点再做一版">再做一版</span>':'')+
          (n.state==='blank'&&n.selected&&!busy?'<span role="button" tabindex="0" class="audit-act warn" data-cvs-act="clear" data-node-id="'+nid+'" title="清空此空白节点的参考图与提示词">清空</span>':'')+
        '</div>'+
      '</div>'
    }).join('')
  }

  async function createCanvasNodeAction(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再新建画布节点')
    if(typeof canvasCreateNode!=='function') throw Error('画布节点创建模块未加载')
    active=true
    render()
    try{
      const mediaType=opts.mediaType==='image'?'image':'video'
      say('正在画布新建'+(mediaType==='image'?'图片':'视频')+'节点…')
      const res=await canvasCreateNode(cfg,{
        mediaType,
        refMode:opts.refMode||preset.refMode,
        ratio:opts.ratio||null,
        duration:opts.duration||null,
        preset,
        ensureZero:opts.ensureZero!==false&&!opts.paidFillOnly,
        paidFillOnly:!!opts.paidFillOnly,
        applyPreset:opts.applyPreset!==false
      },wait)
      recordLog('info','canvas.node-created',{
        nodeId:res.nodeId,mediaType:res.mediaType,refMode:res.refMode,
        zeroCostOk:res.zeroCostOk,changes:res.presetChanges,actor
      },true)
      say('已新建画布'+(mediaType==='image'?'图片':'视频')+'节点'+(res.zeroCostOk?'（0积分已就绪✓）':''))
      return res
    }catch(e){
      say(e.message)
      recordLog('error','canvas-create-failed',{error:e.message,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function selectCanvasNodeAction(target,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(typeof canvasSelectNode!=='function') throw Error('画布节点定位模块未加载')
    const res=await canvasSelectNode(cfg,target,opts,wait)
    recordLog('info','canvas.node-selected',{nodeId:res.nodeId,kind:res.kind,state:res.state,actor},false)
    if(actor==='user') say('已定位到画布节点：'+(res.title||res.nodeId))
    render()
    return res
  }

  async function fillSpecificCanvasNode(nodeId,actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size||blocked) throw Error('当前正忙或队列未就绪')
    const cur=currentShot()
    if(!cur||cur.sent) throw Error('当前没有可填写的待处理镜头')
    await selectCanvasNodeAction(nodeId,{mediaType:cur.mediaType||preset.mediaType||'video'},actor)
    cur.nodeId=nodeId
    cfg.targetNodeId=nodeId
    return await run('fill',undefined,actor)
  }

  async function downloadCanvasNodeAction(target,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(typeof resolveCanvasNodeTarget!=='function') throw Error('画布节点解析模块未加载')
    const node=resolveCanvasNodeTarget(target,opts.mediaType||null)
    if(!node||!node.nodeId) throw Error('未找到指定的画布节点：'+String(target??''))
    if(!(node.ready>0||node.hasMedia)) throw Error('画布节点 '+node.nodeId+' 尚未生成完成，无法下载')
    const linked=audit?.getState?.().generations?.find(g=>g.scope===scope&&g.nodeId===node.nodeId)||null
    const cleanTitle=(node.title||'').replace(/[<>:"/\\|?*\s]+/g,'_').replace(/^_+|_+$/g,'').slice(0,32)
    const shotName=opts.name||linked?.shot||cleanTitle||('canvas_'+node.nodeId.slice(-8))
    const mediaType=node.isImage&&!node.isVideo?'image':'video'
    const res=await downloadShotMedia({
      shot:shotName,
      folderName:opts.folderName!==undefined?opts.folderName:(linked?.folderName||folderName||'画布导出'),
      mediaType,
      nodeId:node.nodeId,
      auditId:linked?.id||null
    },{trigger:actor==='agent'?'agent-canvas':'manual-canvas'})
    if(actor==='user'){
      say(res.ok?('画布节点「'+shotName+'」已保存 → '+res.filename):('画布节点下载失败：'+res.error))
    }
    return {...res,nodeId:node.nodeId,shot:shotName,mediaType}
  }

  async function downloadAllReadyCanvasNodes(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(canvasBatchDownloading) throw Error('正在批量下载画布作品，请稍候')
    const summary=getCanvasNodesSnapshot()
    const allReady=summary.nodes.filter(n=>{
      if(n.isBoardAsset) return false
      if(!(n.ready>0||(n.kind==='video'&&n.hasVideo))) return false
      if(opts.mediaType==='video'&&n.kind!=='video') return false
      if(opts.mediaType==='image'&&n.kind!=='image') return false
      return true
    })
    if(!allReady.length) throw Error('当前画布没有已出片的可下载节点')
    const downloadedNodeIds=new Set(
      (audit?.getState?.().generations||[])
        .filter(g=>g.scope===scope&&g.downloadStatus==='done'&&g.nodeId)
        .map(g=>g.nodeId)
    )
    const targets=opts.skipDownloaded===true
      ?allReady.filter(n=>!downloadedNodeIds.has(n.nodeId))
      :allReady
    const skipped=allReady.length-targets.length
    if(!targets.length){
      say('画布全部 '+allReady.length+' 个已出片节点均已下载（按住 Shift 点击可全部重下） ✓')
      return {ok:true,total:0,succeeded:0,failed:0,skipped,results:[]}
    }
    canvasBatchDownloading=true
    render()
    const results=[]
    let succeeded=0,failed=0
    try{
      for(let i=0;i<targets.length;i++){
        const n=targets[i]
        say('画布批量下载中（'+(i+1)+'/'+targets.length+'）：'+(n.title||n.nodeId)+'…')
        try{
          const r=await downloadCanvasNodeAction(n.nodeId,{folderName:opts.folderName},actor)
          results.push(r)
          if(r.ok) succeeded++
          else failed++
        }catch(e){
          failed++
          results.push({ok:false,nodeId:n.nodeId,error:e.message})
        }
      }
      recordLog('info','canvas.batch-download',{total:targets.length,succeeded,failed,skipped,actor},true)
      const skipNote=skipped>0?('，跳过已下 '+skipped):''
      say('画布批量下载完成：成功 '+succeeded+'/'+targets.length+skipNote+(failed?('（失败 '+failed+'）'):' ✓'))
      return {ok:failed===0,total:targets.length,succeeded,failed,skipped,results}
    }finally{
      canvasBatchDownloading=false
      render()
    }
  }

  async function waitForCanvasNodeCompletion(targetNodeId,opts={},actor='agent'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    const timeoutMs=Math.max(5000,Math.min(86400000,Number(opts.timeoutMs)||600000))
    const pollMs=Math.max(400,Math.min(10000,Number(opts.pollMs)||1500))
    const started=Date.now()
    const resolved=targetNodeId
      ?resolveCanvasNodeTarget(targetNodeId,opts.mediaType||null)
      :resolveCanvasNodeTarget('selected',opts.mediaType||null)
    const nodeId=resolved?.nodeId||(typeof targetNodeId==='string'?targetNodeId:null)
    if(!nodeId) throw Error('请指定要等待的画布节点 nodeId')
    const baseReady=Number(opts.oldReady ?? (resolved?.processing>0?resolved.ready:0))||0
    const baseFailed=Number(opts.oldFailed ?? resolved?.failed ?? 0)||0
    while(Date.now()-started<timeoutMs){
      if(tornDown) return {ok:false,nodeId,aborted:true,error:'面板已卸载'}
      const st=page('nodeState',cfg,nodeId)
      const br=typeof canvasStateViaBridge==='function'?canvasStateViaBridge(nodeId):null
      if(br?.ok&&(br.phase==='failed'||br.phase==='canceled')){
        const msg=br.errorMessage||(br.phase==='canceled'?'画布节点生成已取消':'画布节点生成失败')
        return {ok:false,nodeId,state:'failed',canceled:br.phase==='canceled',node:st,bridgeState:br,error:msg}
      }
      if(st&&!st.error){
        if(st.failed>baseFailed&&st.processing===0){
          return {ok:false,nodeId,state:'failed',node:st,error:st.errorMessage||'画布节点生成失败'}
        }
        if(st.processing===0&&st.ready>baseReady){
          let downloadResult=null
          if(opts.download===true){
            downloadResult=await downloadCanvasNodeAction(nodeId,{name:opts.name},actor).catch(e=>({ok:false,error:e.message}))
          }
          return {ok:true,nodeId,state:'ready',node:st,downloadResult,elapsedMs:Date.now()-started}
        }
      }
      if(br?.ok&&br.phase==='ready'&&baseReady===0){
        let downloadResult=null
        if(opts.download===true){
          downloadResult=await downloadCanvasNodeAction(nodeId,{name:opts.name},actor).catch(e=>({ok:false,error:e.message}))
        }
        return {ok:true,nodeId,state:'ready',node:st,bridgeState:br,downloadResult,elapsedMs:Date.now()-started}
      }
      await wait(pollMs)
    }
    return {ok:false,nodeId,timedOut:true,elapsedMs:Date.now()-started,node:page('nodeState',cfg,nodeId)}
  }

  async function collectCanvasMaterialFiles(opts={}){
    const decodeImgObj=img=>{
      if(!img) return null
      if(typeof File!=='undefined'&&img instanceof File) return img
      let b64=img.base64||''
      let mime=img.type||'image/png'
      if(!b64&&typeof img.dataUrl==='string'){
        const m=/^data:([^;]+);base64,(.+)$/i.exec(img.dataUrl)
        if(m){mime=m[1];b64=m[2]}
      }
      if(!b64) return null
      const bin=atob(b64)
      const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0))
      return new File([bytes],img.name||'material.png',{type:mime,lastModified:img.lastModified||Date.now()})
    }

    if(Array.isArray(opts.files)&&opts.files.length){
      return {source:'files',files:opts.files.filter(Boolean),missing:[]}
    }
    if(Array.isArray(opts.images)&&opts.images.length){
      const files=opts.images.map(decodeImgObj).filter(Boolean)
      return {source:'images',files,missing:[]}
    }

    const pool=typeof buildAssetPoolEntries==='function'?buildAssetPoolEntries():[]
    if(Array.isArray(opts.materials)&&opts.materials.length&&typeof matchPatchMaterials==='function'){
      const pseudoPatch={name:'CanvasMaterials',prompt:'',materials:opts.materials,mentionTokens:[]}
      const matched=matchPatchMaterials(pseudoPatch,pool,patchState.manualFiles)
      const files=[]
      for(const entry of matched.matched){
        files.push(await resolveMatchedEntryToFile(entry,null))
      }
      return {source:'materials',files,missing:matched.missing||[]}
    }

    const sourceMode=String(opts.source||'all').toLowerCase()
    const queryStr=String(opts.query||'').trim().toLowerCase()
    const limit=Number.isFinite(Number(opts.limit))&&Number(opts.limit)>0?Number(opts.limit):Infinity
    const pickedEntries=[]
    const seen=new Set()

    const pushEntry=e=>{
      if(!e?.name||pickedEntries.length>=limit) return
      const low=e.name.toLowerCase()
      if(seen.has(low)) return
      if(queryStr&&!low.includes(queryStr)&&!String(e.relPath||'').toLowerCase().includes(queryStr)) return
      seen.add(low)
      pickedEntries.push(e)
    }

    if(sourceMode==='shot'||opts.shot){
      const targetShot=opts.shot
        ?(batch.find(b=>b.name===opts.shot)||jobs.find(j=>j.name===opts.shot)||null)
        :currentShot()
      if(!targetShot) throw Error('未找到目标镜头，无法读取素材图')
      const files=typeof getImages==='function'?await getImages(targetShot,scope,folderId,null):(targetShot.files||[])
      return {source:'shot:'+targetShot.name,files:[...(files||[])],missing:[]}
    }

    if(sourceMode==='library'){
      for(const e of pool){if(e.source==='library') pushEntry(e)}
    }else if(sourceMode==='folder'||sourceMode==='batch'){
      for(const e of pool){if(e.source==='batch') pushEntry(e)}
    }else{
      for(const f of (patchState.manualFiles||[])) pushEntry({name:f.name,file:f,source:'manual'})
      for(const e of pool) pushEntry(e)
    }

    if(opts.preserveOrder!==true){
      pickedEntries.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true,sensitivity:'base'}))
    }

    const files=[]
    for(const entry of pickedEntries){
      files.push(await resolveMatchedEntryToFile(entry,null))
    }
    return {source:sourceMode,files,missing:[]}
  }

  async function uploadAllCanvasMaterialsAction(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再上传素材图')
    if(typeof canvasUploadMaterialsToBoard!=='function'||typeof canvasUploadMaterialsToNodes!=='function'){
      throw Error('画布批量上传模块未加载')
    }
    const started=Date.now()
    active=true
    render()
    try{
      say('正在整理要上传到画布的素材图…')
      const collected=await collectCanvasMaterialFiles(opts)
      if(!collected.files.length){
        throw Error('未找到可上传的素材图（请先绑定素材库、选择分集目录，或在调用时传入 images 数组）')
      }
      const total=collected.files.length
      let dest=String(opts.target||'auto').toLowerCase()
      if(dest==='auto'){
        if(opts.nodeId||opts.splitNodes===true){
          dest='node'
        }else if(total>12||(typeof findCanvasBoardFileInput==='function'&&findCanvasBoardFileInput())){
          dest='board'
        }else{
          const openForm=getCanvasFormSnapshot()
          dest=(openForm.open&&openForm.selectedState==='blank'&&total<=12)?'node':'board'
        }
      }
      const onProgress=p=>{
        say('正在上传素材图至画布（'+Math.min(p.done+p.chunkSize,p.total)+'/'+p.total+'）…')
      }
      let res
      if(dest==='node'){
        res=await canvasUploadMaterialsToNodes(cfg,collected.files,{
          nodeId:opts.nodeId||null,
          forceNew:opts.forceNew===true,
          mediaType:opts.mediaType||null,
          refMode:opts.refMode||null,
          ratio:opts.ratio||null,
          duration:opts.duration||null,
          clearFirst:opts.clearFirst===true,
          splitNodes:opts.splitNodes===true,
          allowPaidFill:opts.allowPaidFill===true||opts.skipZeroCost===true||preset.allowPaidFill===true,
          preset,
          onProgress
        },wait)
      }else{
        res=await canvasUploadMaterialsToBoard(cfg,collected.files,{
          batchSize:opts.batchSize||4,
          settleMs:opts.settleMs||6000,
          preferInput:opts.preferInput!==false,
          onProgress
        },wait)
      }
      recordLog('info','canvas.materials-uploaded',{
        target:res.target,
        source:collected.source,
        uploadedCount:res.uploadedCount,
        totalRequested:res.totalRequested,
        failedCount:res.failedCount,
        nodeId:res.nodeId||null,
        newNodeIds:res.newNodeIds||res.nodeIds||[],
        actor
      },true)
      const skippedCnt=Number(res.skippedExistingCount)||0
      say(res.ok
        ?(res.uploadedCount===0&&skippedCnt>0
          ?('画布已存在全部 '+skippedCnt+' 张同名素材图（已自动去重跳过） ✓')
          :('已将 '+(skippedCnt>0?('新增 '+res.uploadedCount+' 张（去重跳过 '+skippedCnt+' 张）'):('全部 '+res.uploadedCount+' 张'))+' 素材图上传至'+(res.target==='board'?'画布面板':'画布节点')+' ✓'))
        :('素材图上传完成：成功 '+res.uploadedCount+'/'+res.totalRequested+'（失败 '+res.failedCount+'）'))
      return {
        ...res,
        source:collected.source,
        missing:collected.missing,
        elapsedMs:Date.now()-started
      }
    }catch(e){
      say(e.message)
      recordLog('error','canvas-upload-materials-failed',{error:e.message,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function stageShotsToCanvasAction(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size||blocked) throw Error('当前正忙或未就绪，请先暂停/选择起点后再铺镜')
    const targets=jobs.filter(j=>!j.done&&!j.sent&&!j.filled)
    if(!targets.length) throw Error('当前队列没有待铺镜的未填镜头')
    const maxCount=Number.isFinite(Number(opts.count))&&Number(opts.count)>0?Math.min(targets.length,Number(opts.count)):targets.length
    const slice=targets.slice(0,maxCount)
    stopped=false
    active=true
    render()
    const staged=[]
    try{
      for(let i=0;i<slice.length;i++){
        if(stopped) break
        const j=slice[i]
        say('画布批量铺镜（'+(i+1)+'/'+slice.length+'）：'+j.name+'…')
        const prevPaid=j.allowPaidFill
        if(opts.allowPaidFill===true) j.allowPaidFill=true
        try{
          await processJob(j,'fill',undefined,actor)
          staged.push({
            shot:j.name,
            nodeId:j.nodeId||null,
            refMode:j.refMode||null,
            filesCount:j.files?.length||0,
            mentionsBound:j.mentionsBound||0
          })
        }finally{
          if(opts.allowPaidFill===true) j.allowPaidFill=prevPaid
        }
      }
      recordLog('info','canvas.shots-staged',{stagedCount:staged.length,totalPlanned:slice.length,stopped,actor},true)
      say(stopped
        ?('已暂停铺镜，已完成 '+staged.length+'/'+slice.length+' 个画布节点')
        :('已批量铺设 '+staged.length+' 个画布节点（仅填入未提交，可审阅后点「自动队列」）✓'))
      return {ok:!stopped&&staged.length===slice.length,stagedCount:staged.length,totalPlanned:slice.length,stopped,nodes:staged}
    }catch(e){
      say(e.message)
      recordLog('error','canvas-stage-failed',{error:e.message,stagedCount:staged.length,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function queueBlankCanvasNodesAction(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再载入画布节点')
    let summary=getCanvasNodesSnapshot()
    let blanks=summary.nodes.filter(n=>n.state==='blank'&&!n.isBoardAsset)
    if(!blanks.length&&typeof canvasFitView==='function'){
      await canvasFitView({duration:180})
      await wait(400)
      summary=getCanvasNodesSnapshot()
      blanks=summary.nodes.filter(n=>n.state==='blank'&&!n.isBoardAsset)
    }
    const wantKind=opts.mediaType==='image'?'image':(opts.mediaType==='all'?null:'video')
    if(wantKind) blanks=blanks.filter(n=>n.kind===wantKind)
    const queryStr=String(opts.query||opts.prefix||'').trim().toLowerCase()
    if(queryStr){
      blanks=blanks.filter(n=>(n.title||'').toLowerCase().includes(queryStr)||(n.nodeId||'').toLowerCase().includes(queryStr))
    }
    if(Array.isArray(opts.nodeIds)&&opts.nodeIds.length){
      const idOrder=new Map(opts.nodeIds.map((id,i)=>[String(id),i]))
      blanks=blanks.filter(n=>idOrder.has(n.nodeId)).sort((a,b)=>idOrder.get(a.nodeId)-idOrder.get(b.nodeId))
    }else{
      blanks.sort((a,b)=>String(a.title||a.nodeId).localeCompare(String(b.title||b.nodeId),'zh-CN',{numeric:true,sensitivity:'base'}))
    }
    if(!blanks.length) throw Error('画布当前没有可入队的空白节点（可先点击「适应画布」加载全部节点）')

    const titleBtn=document.querySelector?.('button[aria-label^="Canvas title:"]')
    const cvsTitle=(titleBtn?.getAttribute('aria-label')||'').replace(/^Canvas title:\s*/,'').trim()||'画布队列'
    const qName=String(opts.name||cvsTitle).trim()||'画布队列'
    const usedNames=new Map()
    const items=blanks.map(n=>{
      const base=String(n.title||n.nodeId||'node').trim()||n.nodeId
      const seen=usedNames.get(base)||0
      usedNames.set(base,seen+1)
      const uniqueName=seen===0?base:(base+'_'+(seen+1))
      return {
        name:uniqueName,
        prompt:'__PRE_STAGED_CANVAS_NODE__',
        source:'canvas-node',
        files:[],
        nodeId:n.nodeId,
        mediaType:n.kind==='image'?'image':'video',
        preStagedCanvasNode:true,
        prepared:true,
        filled:true,
        written:true
      }
    })
    const ok=await importShots(qName,async()=>({batch:items,issues:[]}),null,actor)
    if(!ok) throw Error('载入画布空白节点到队列失败')
    const byName=new Map(items.map(it=>[it.name,it]))
    for(const j of jobs){
      const meta=byName.get(j.name)
      if(meta){
        j.nodeId=meta.nodeId
        j.mediaType=meta.mediaType
        j.preStagedCanvasNode=true
        j.prepared=true
        j.filled=true
        j.written=true
      }
    }
    await persistCanvasQueue()
    render()
    say('已将画布 '+items.length+' 个空白节点载入队列（'+items[0].name+' ~ '+items[items.length-1].name+'），可直接点「自动队列」0积分跑片 ✓')
    return {ok:true,queueName:qName,count:items.length,shots:items.map(i=>({name:i.name,nodeId:i.nodeId}))}
  }

  async function fixAllBlankCanvasNodesAction(actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再校验画布节点')
    const blanks=getCanvasNodesSnapshot().nodes.filter(n=>n.state==='blank')
    if(!blanks.length){
      return await applyLiveZeroCredit(actor)
    }
    active=true
    render()
    const details=[]
    let readyZeroCount=0
    try{
      for(let i=0;i<blanks.length;i++){
        const b=blanks[i]
        say('全画布 0 积分校准（'+(i+1)+'/'+blanks.length+'）：'+(b.title||b.nodeId)+'…')
        try{
          await canvasSelectNode(cfg,b.nodeId,{mediaType:b.kind==='image'?'image':'video',focus:false},wait)
          const openF=getCanvasVideoForm(b.kind==='image'?'image':'video')||getCanvasVideoForm('video')||getCanvasVideoForm('image')
          const res=openF&&typeof ensureCanvasFormPreset==='function'
            ?await ensureCanvasFormPreset(cfg,openF,{...preset,autoZeroFix:true,mediaType:b.kind==='image'?'image':'video'},{},wait)
            :{ok:false,changes:[]}
          if(res?.ok) readyZeroCount++
          details.push({nodeId:b.nodeId,kind:b.kind,ok:!!res?.ok,changes:res?.changes||[]})
        }catch(err){
          details.push({nodeId:b.nodeId,kind:b.kind,ok:false,error:err.message})
        }
      }
      say('全画布 0 积分体检完成：'+readyZeroCount+'/'+blanks.length+' 个空白节点已就绪✓')
      return {ok:readyZeroCount===blanks.length,totalBlanks:blanks.length,readyZeroCount,details}
    }finally{
      active=false
      render()
    }
  }

  async function chainCanvasNodeAction(sourceTarget,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再执行续镜')
    if(typeof canvasChainFromNode!=='function') throw Error('画布续镜模块未加载')
    active=true
    render()
    try{
      say('正在提取画布节点画面并创建续接视频节点…')
      const res=await canvasChainFromNode(cfg,sourceTarget,{...opts,preset},wait)
      recordLog('info','canvas.node-chained',{
        chainedFrom:res.chainedFrom,nodeId:res.nodeId,frameSource:res.frameSource,actor
      },true)
      say('已从 '+(res.sourceKind==='image'?'图片节点':'视频尾帧')+' 新建续接视频节点 ✓')
      return res
    }catch(e){
      say(e.message)
      recordLog('error','canvas-chain-failed',{error:e.message,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function cloneCanvasNodeAction(sourceTarget,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再复制节点')
    if(typeof canvasCloneNode!=='function') throw Error('画布复制节点模块未加载')
    active=true
    render()
    try{
      say('正在复制节点配置与提示词到新画布节点…')
      const res=await canvasCloneNode(cfg,sourceTarget,{...opts,preset},wait)
      recordLog('info','canvas.node-cloned',{clonedFrom:res.clonedFrom,nodeId:res.nodeId,actor},true)
      say('已新建复刻节点并填入原提示词'+(res.zeroCostOk?'（0积分已就绪✓）':''))
      return res
    }catch(e){
      say(e.message)
      recordLog('error','canvas-clone-failed',{error:e.message,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function updateCanvasNodeAction(target,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再修改节点')
    if(typeof canvasUpdateNode!=='function') throw Error('画布更新节点模块未加载')
    active=true
    render()
    try{
      const res=await canvasUpdateNode(cfg,target,opts,wait)
      if(actor==='user') say('已更新画布节点：'+(res.changes.join('、')||'参数已同步'))
      return res
    }finally{
      active=false
      render()
    }
  }

  async function submitCanvasNodeAction(target,opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(active||clearing||watching.size) throw Error('当前正忙，无法提交指定节点')
    const sel=await selectCanvasNodeAction(target,{mediaType:opts.mediaType||null},actor)
    const matchedJob=jobs.find(j=>j.nodeId===sel.nodeId&&!j.done&&!j.sent)
    if(matchedJob&&currentShot()!==matchedJob){
      const idx=batch.findIndex(b=>b.name===matchedJob.name)
      if(idx>=0){choices();startAt(idx)}
    }
    const token=typeof createDirectSubmit==='function'?createDirectSubmit($('sendOne')):{direct:true}
    const ok=await run('send',token,actor)
    if(!ok) return {ok:false,nodeId:sel.nodeId,error:lastRunError||$('status')?.textContent||'节点提交失败'}
    if(opts.wait===true){
      return await waitForCanvasNodeCompletion(sel.nodeId,{
        timeoutMs:opts.timeoutMs||600000,
        pollMs:opts.pollMs||1500,
        download:opts.download===true,
        name:opts.name||matchedJob?.name
      },actor)
    }
    return {ok:true,stage:'submitted',nodeId:sel.nodeId,shot:matchedJob?.name||'Manual'}
  }

  async function fitCanvasViewAction(opts={},actor='user'){
    if(surface!=='canvas') throw Error('当前不在即梦画布页面')
    if(typeof canvasFitView!=='function') return {ok:false,reason:'unavailable'}
    const res=await canvasFitView(opts)
    if(actor==='user'&&res.ok) flashChip($('canvasFitBtn'),'已居中✓')
    return res
  }

  bindRoleClick($('canvasToggle'),()=>{
    canvasOpen=!canvasOpen
    chrome.storage.local.set({canvasOpen})
    render()
  })
  bindRoleClick($('canvasNewVideoBtn'),()=>{
    void createCanvasNodeAction({mediaType:'video'},'user').catch(()=>{})
  })
  bindRoleClick($('canvasNewImageBtn'),()=>{
    void createCanvasNodeAction({mediaType:'image'},'user').catch(()=>{})
  })
  bindRoleClick($('canvasUploadAllBtn'),e=>{
    if(active||clearing||watching.size) return
    const poolCnt=typeof listAvailableAssetNames==='function'?listAvailableAssetNames().length:0
    if(e?.shiftKey||poolCnt===0){
      $('canvasUploadFiles')?.click?.()
      return
    }
    void uploadAllCanvasMaterialsAction({source:'all',target:'auto'},'user').catch(()=>{})
  })
  if($('canvasUploadFiles')){
    $('canvasUploadFiles').onchange=()=>{
      const files=[...($('canvasUploadFiles').files||[])]
      $('canvasUploadFiles').value=''
      if(files.length) void uploadAllCanvasMaterialsAction({files,target:'auto'},'user').catch(()=>{})
    }
  }
  for(const [id,modeVal] of [['canvasModeAuto','auto'],['canvasModeFirstLast','first_last'],['canvasModeOmni','omni']]){
    bindRoleClick($(id),async()=>{
      if(active||clearing||watching.size) return
      await savePresetPatch({refMode:modeVal},'user')
      say('画布参考模式已切换为：'+canvasModeLabel(modeVal))
    })
  }
  for(const [id,fVal] of [['canvasFilterAll','all'],['canvasFilterReady','ready'],['canvasFilterBlank','blank'],['canvasFilterFailed','failed']]){
    bindRoleClick($(id),()=>{
      canvasFilter=fVal
      renderCanvasUI(active||clearing||watching.size>0)
    })
  }
  if($('canvasSearch')){
    $('canvasSearch').oninput=()=>{
      canvasSearchQuery=$('canvasSearch').value||''
      renderCanvasUI(active||clearing||watching.size>0)
    }
  }
  bindRoleClick($('canvasStrategyBtn'),async()=>{
    if(active||clearing||watching.size) return
    const order=['auto','reuse_blank','always_new']
    const next=order[(order.indexOf(preset.canvasNodeStrategy||'auto')+1)%order.length]
    await savePresetPatch({canvasNodeStrategy:next},'user')
    say('画布建点策略已切换为：'+(next==='reuse_blank'?'优先复用空白节点':next==='always_new'?'每镜总是新建节点':'默认（复用选中空白）'))
  })
  bindRoleClick($('canvasFitBtn'),()=>{
    void fitCanvasViewAction({},'user')
  })
  bindRoleClick($('canvasStageBtn'),()=>{
    void stageShotsToCanvasAction({},'user').catch(()=>{})
  })
  bindRoleClick($('canvasQueueBlanksBtn'),()=>{
    void queueBlankCanvasNodesAction({},'user').catch(e=>say(e.message))
  })
  bindRoleClick($('canvasRefreshBtn'),()=>{
    renderCanvasUI(active||clearing||watching.size>0)
    flashChip($('canvasRefreshBtn'),'已刷新')
  })
  bindRoleClick($('canvasCheckSelBtn'),()=>{
    void fixAllBlankCanvasNodesAction('user').catch(e=>say(e.message))
  })
  bindRoleClick($('canvasDownloadAllBtn'),e=>{
    void downloadAllReadyCanvasNodes({skipDownloaded:!!e?.shiftKey},'user').catch(err=>say(err.message))
  })
  if($('canvasNodeList')){
    const onCanvasListAction=async e=>{
      const btn=e?.target?.closest?.('[data-cvs-act]')
      if(!btn) return
      const act=btn.getAttribute('data-cvs-act')
      const nid=btn.getAttribute('data-node-id')
      if(!act||!nid) return
      try{
        if(act==='select') await selectCanvasNodeAction(nid,{},'user')
        else if(act==='fill') await fillSpecificCanvasNode(nid,'user')
        else if(act==='chain') await chainCanvasNodeAction(nid,{},'user')
        else if(act==='clone') await cloneCanvasNodeAction(nid,{},'user')
        else if(act==='download') await downloadCanvasNodeAction(nid,{},'user')
        else if(act==='clear'){
          await selectCanvasNodeAction(nid,{},'user')
          await clearEditor('user')
        }
      }catch(err){
        say(err.message)
      }
    }
    $('canvasNodeList').addEventListener?.('click',e=>{void onCanvasListAction(e)})
    $('canvasNodeList').addEventListener?.('keydown',e=>{
      if(e?.key==='Enter'||e?.key===' '){
        const btn=e?.target?.closest?.('[data-cvs-act]')
        if(btn){e.preventDefault?.();void onCanvasListAction(e)}
      }
    })
  }

  async function savePresetPatch(patch,actor='user'){
    preset=typeof normalizePreset==='function'?normalizePreset({...preset,...patch}):{...preset,...patch}
    cfg.preset=preset
    cfg.mediaType=preset.mediaType
    cfg.canvasRefMode=preset.refMode
    await chrome.storage.local.set({preset1:preset,canvasRefMode:preset.refMode})
    const summary=typeof summarizePreset==='function'?summarizePreset(preset):JSON.stringify(preset)
    recordLog('info','preset.updated',{preset,summary,actor},true)
    render()
    return preset
  }

  async function setAutoDownload(enabled,actor='user'){
    const next=!!enabled
    preset=typeof normalizePreset==='function'?normalizePreset({...preset,autoDownload:next}):{...preset,autoDownload:next}
    cfg.preset=preset
    await chrome.storage.local.set({preset1:preset})
    recordLog('info','preset.auto-download-toggled',{enabled:next,actor},true)
    if(!active&&!clearing&&!watching.size){
      say(next
        ?(downloadApiReady?'已开启生成后自动下载（每镜出片自动保存无水印原片）':'已开启自动下载（请在 chrome://extensions 重载扩展以启用下载权限）')
        :'已关闭生成后自动下载')
    }
    render()
    return preset
  }

  if($('optAutoZero')) $('optAutoZero').onchange=()=>{void savePresetPatch({autoZeroFix:!!$('optAutoZero').checked},'user')}
  if($('optAutoBindMentions')) $('optAutoBindMentions').onchange=()=>{void savePresetPatch({autoBindMentions:!!$('optAutoBindMentions').checked},'user')}
  if($('optAllowPaidFill')) $('optAllowPaidFill').onchange=()=>{void savePresetPatch({allowPaidFill:!!$('optAllowPaidFill').checked},'user')}
  async function refreshSaveDirStatus(){
    if(isLocalTest) return {...saveDirState}
    try{
      const res=await workerDownloadRequest('save-directory-status',{scope})
      if(res&&typeof res==='object'){
        saveDirState={
          bound:!!res.bound,
          id:res.id||null,
          name:res.name||null,
          permission:!!res.permission,
          hasEpisodesDir:!!res.hasEpisodesDir
        }
      }
    }catch{}
    renderPresetUI(active||clearing||watching.size>0)
    return {...saveDirState}
  }

  async function pickSaveDirectory(){
    if(isLocalTest) return false
    try{
      await workerDownloadRequest('pick-save-directory',{scope})
      return true
    }catch(e){
      say('无法打开项目目录选择框：'+(e?.message||e))
      return false
    }
  }

  async function clearSaveDirectory(actor='user'){
    try{
      if(!isLocalTest) await workerDownloadRequest('clear-save-directory',{scope})
    }catch{}
    saveDirState={bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
    render()
    say('已解除项目目录绑定，自动下载恢复保存至 下载/镜队/')
    recordLog('info','savedir.cleared',{actor})
    return {...saveDirState}
  }

  if($('optAutoDownload')) $('optAutoDownload').onchange=()=>{void setAutoDownload(!!$('optAutoDownload').checked,'user')}
  bindRoleClick($('autoSaveDirBtn'),()=>{void pickSaveDirectory()})
  bindRoleClick($('autoSaveDirClearBtn'),()=>{void clearSaveDirectory('user')})
  for(const [id,key] of [['optMediaType','mediaType'],['optRefMode','refMode'],['optFreeModel','freeModel'],['optRatio','ratio'],['optResolution','resolution'],['optDuration','duration'],['optOnGenFail','onGenFail']]){
    if($(id)) $(id).onchange=()=>{void savePresetPatch({[key]:$(id).value},'user')}
  }

  bindRoleClick($('auditToggle'),()=>{
    auditOpen=!auditOpen
    chrome.storage.local.set({auditOpen})
    renderAudit()
  })
  bindRoleClick($('tabGens'),()=>{
    auditTab='generations'
    chrome.storage.local.set({auditTab})
    renderAudit()
  })
  bindRoleClick($('tabEvents'),()=>{
    auditTab='events'
    chrome.storage.local.set({auditTab})
    renderAudit()
  })
  bindRoleClick($('auditScopeBtn'),()=>{
    auditAllScopes=!auditAllScopes
    chrome.storage.local.set({auditAllScopes})
    renderAudit()
  })
  bindRoleClick($('auditCopyBtn'),()=>{void copyAuditSummary()})
  bindRoleClick($('auditCsvBtn'),()=>{void exportAuditFile('csv')})
  bindRoleClick($('auditJsonBtn'),()=>{void exportAuditFile('json')})
  bindRoleClick($('auditClearBtn'),async()=>{
    if(!audit) return
    const ok=await askConfirm({
      tone:'danger',
      title:'清空审计历史记录',
      message:'将清除非运行中的历史提交与操作流水，正在排队或生成中的记录会自动保留。',
      confirmText:'确认清空',
      cancelText:'取消'
    })
    if(!ok) return
    await audit.clearHistory({
      scope:auditAllScopes?null:scope,
      keepActive:true,
      liveIds:[...getLiveAuditIds()],
      actor:'user'
    })
    flashChip($('auditClearBtn'),'已清空')
  })

  chrome.runtime.onMessage.addListener(msg=>{
    if(msg.op==='toggle'&&!host.hidden) $('fold').click()
    if(msg.op==='save-dir-updated'){
      saveDirState={
        bound:true,
        id:msg.id||null,
        name:msg.name||null,
        permission:true,
        hasEpisodesDir:!!msg.hasEpisodesDir
      }
      render()
      say('已绑定项目保存目录：'+(msg.name||'')+'（生成完成将自动直存对应分集目录）')
      recordLog('info','savedir.bound',{name:msg.name||null,hasEpisodesDir:!!msg.hasEpisodesDir})
    }
  })
  const jobs=[],watching=new Set()
  const isLocalTest=location.hostname==='127.0.0.1'
  const cfg={
    origin:location.origin,pathname:location.pathname,scope,surface,projectId,
    preset,mediaType:preset.mediaType,canvasRefMode:preset.refMode,
    targetNodeId:null,canvasTemplate:null,
    route:location.pathname+location.search,
    jimeng:!isLocalTest,
    delay:isLocalTest?0.2:8,timeout:60,maxTimeout:1440,clearAgainMs:3000,
    busy:'[aria-label="上传中"],[aria-label="正在上传"]',
    error:'[role="alert"][data-type="error"]',
    upload:'input[type=file][multiple]:is([accept*="image"],[accept*="png"],:not([accept]))',
    text:'textarea[aria-label="提示词"],[contenteditable=true][aria-label="提示词"],[aria-label="提示词"] [contenteditable=true]',
    submit:'button[aria-label="生成"],[role=button][aria-label="生成"]',
    remove:'[aria-label="移除 · 参考内容"]',result:'video'
  }
  if(isLocalTest) Object.assign(cfg,{text:'textarea',upload:'input[type=file]',submit:'#send',remove:''})
  let normalStatus=surface==='canvas'?'画布模式 · 选择分集目录或单个镜头文件夹':'选择分集目录或单个镜头文件夹'
  const say=s=>{
    normalStatus=s
    $('status').textContent=s
    if(host.dataset) host.dataset.status=s
  }
  say(normalStatus)
  function wrongCreationMode(){
    if(isLocalTest||surface==='canvas') return null
    const wantWord=preset.mediaType==='image'?'图片':'视频'
    const wantUrl=preset.mediaType==='image'?'image':'video'
    const modeText=document.querySelector?.('[aria-label="创作类型"]')?.innerText?.trim()||''
    if(modeText) return modeText.includes(wantWord)?null:modeText
    const urlType=new URLSearchParams(location.search||'').get('type')
    if(urlType&&urlType!==wantUrl) return urlType
    return null
  }
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  let active=false,stopped=false,importing=false,autoRunning=false
  let clearing=false,waitingForVideo=false,tornDown=false
  let wakeLockSentinel=null,prefetching=false

  async function syncWakeLock(shouldHold){
    if(isLocalTest||typeof navigator==='undefined'||!navigator.wakeLock?.request) return
    if(!shouldHold){
      if(wakeLockSentinel){
        const cur=wakeLockSentinel
        wakeLockSentinel=null
        try{await cur.release?.()}catch{}
      }
      return
    }
    if(wakeLockSentinel&&!wakeLockSentinel.released) return
    if(typeof document!=='undefined'&&document.visibilityState==='hidden') return
    try{
      const lock=await navigator.wakeLock.request('screen')
      wakeLockSentinel=lock
      lock.addEventListener?.('release',()=>{
        if(wakeLockSentinel===lock) wakeLockSentinel=null
      })
    }catch{}
  }

  function releasePrefetchedImages(onlyDoneOrSent=false){
    for(const item of jobs){
      if(!onlyDoneOrSent||item.done||item.sent||item.prepared){
        delete item._prefetchedFiles
      }
    }
  }

  async function prefetchUpcomingShots(windowSize=2){
    if(prefetching||!folderId||typeof getImages!=='function') return
    prefetching=true
    try{
      releasePrefetchedImages(true)
      const upcoming=jobs.filter(item=>!item.done&&!item.sent&&!item.prepared&&item.files?.length).slice(0,windowSize)
      for(const item of upcoming){
        if(stopped||!autoRunning) break
        if(Array.isArray(item._prefetchedFiles)&&item._prefetchedFiles.length===item.files.length) continue
        try{
          item._prefetchedFiles=await getImages(item,scope,folderId,null)
        }catch{
          break
        }
      }
    }finally{
      prefetching=false
    }
  }

  async function applyLiveZeroCredit(actor='user'){
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再调整页面配置')
    active=true
    render()
    try{
      const effectivePreset={...preset,autoZeroFix:true}
      let res={ok:false,changes:[]}
      if(surface==='canvas'){
        const mType=effectivePreset.mediaType||'video'
        const openForm=typeof getCanvasVideoForm==='function'
          ?(getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image'))
          :null
        if(openForm&&typeof ensureCanvasFormPreset==='function'){
          res=await ensureCanvasFormPreset(cfg,openForm,effectivePreset,{},wait)
        }else if(typeof canvasPrepareNode==='function'){
          const prep=await canvasPrepareNode(cfg,{
            filesCount:0,
            canvasRefMode:effectivePreset.refMode,
            preset:effectivePreset
          },wait)
          res={ok:true,changes:prep.presetChanges||['新建画布节点并启用0积分']}
        }
      }else if(typeof ensureGeneratePagePreset==='function'){
        res=await ensureGeneratePagePreset(cfg,effectivePreset,{forceApply:true},wait)
      }
      if(res.changes?.length){
        recordLog('info','preset.auto-adjusted',{changes:res.changes,actor},true)
      }
      const diag=page('diagnose',cfg)
      const zeroOk=!!(res.ok||diag?.zeroCost?.ok)
      if(zeroOk){
        say(res.changes?.length?('已切换为 0 积分搭配：'+res.changes.join('、')):'当前已是有效的 0 积分搭配✓')
        flashChip($('applyPresetBtn'),'0积分已就绪✓')
      }else{
        say(diag?.zeroCost?.error||'未能确认为 0 积分搭配，请检查账号权益或页面选项')
      }
      return {ok:zeroOk,changes:res.changes||[],zeroCost:diag?.zeroCost||null}
    }catch(e){
      say(e.message)
      recordLog('error','preset-apply-failed',{error:e.message,actor},true)
      return {ok:false,changes:[],error:e.message}
    }finally{
      active=false
      render()
    }
  }
  async function applyAuditRecordAction(target,action,opts={}){
    if(!audit) throw Error('审计模块未加载')
    const actor=opts.actor||'user'
    if(action==='delete'){
      const removed=await audit.deleteGeneration(target,{actor})
      render()
      return {ok:!!removed,action:'delete',removed}
    }
    if(action==='done'){
      const updated=await audit.setGenerationStatus(target,'done',{
        scope,
        folderName:folderName||null,
        actor,
        event:opts.event||'audit.status-updated',
        note:opts.note,
        videoKey:opts.videoKey
      })
      if(updated){
        for(const j of [...jobs,...watching]){
          if(j.auditId===updated.id||(j.name===updated.shot&&(!updated.folderName||updated.folderName===folderName)&&j.sent&&!j.done)){
            j.manualDone=true
            if(!active&&!watching.has(j)) j.done=true
          }
        }
        if(log&&typeof log.forceState==='function'&&(!updated.folderName||updated.folderName===folderName)&&batch.some(b=>b.name===updated.shot)){
          await log.forceState(updated.shot,'done',{submittedAt:updated.submittedAtMs,auditId:updated.id})
          if(!active&&!clearing&&!watching.size){
            choices()
            if(blocked||currentShot()?.name===updated.shot){
              startAt(log.next())
              say(describe())
            }else markers()
          }
        }
      }
      render()
      return {ok:!!updated,action:'done',record:updated}
    }
    if(action==='requeue'){
      const updated=await audit.setGenerationStatus(target,'requeued',{
        scope,
        folderName:folderName||null,
        actor,
        note:opts.note
      })
      if(updated&&log&&typeof log.forceState==='function'&&(!updated.folderName||updated.folderName===folderName)){
        const idx=batch.findIndex(b=>b.name===updated.shot)
        if(idx>=0){
          await log.forceState(updated.shot,'reset')
          if(!active&&!clearing&&!watching.size){
            choices()
            startAt(idx)
            say((folderName?folderName+' · ':'')+'已将 '+updated.shot+' 标为未完成并定位为起始镜头')
          }else markers()
        }
      }
      render()
      return {ok:!!updated,action:'requeue',record:updated}
    }
    const updated=await audit.setGenerationStatus(target,action,{
      scope,
      folderName:folderName||null,
      actor,
      event:opts.event,
      note:opts.note,
      cloudGenerating:opts.cloudGenerating
    })
    if(action==='failed'&&updated){
      for(const j of [...jobs,...watching]){
        if(j.auditId===updated.id||(j.name===updated.shot&&(!updated.folderName||updated.folderName===folderName)&&j.sent&&!j.done)){
          j.manualFailed=true
          j.manualFailNote=updated.error||opts.note||'手动标记为生成失败'
          if(!active&&!watching.has(j)){
            j.failed=true
            j.failError=j.manualFailNote
          }
        }
      }
      if(log&&typeof log.forceState==='function'&&(!updated.folderName||updated.folderName===folderName)&&batch.some(b=>b.name===updated.shot)){
        await log.forceState(updated.shot,'failed',{submittedAt:updated.submittedAtMs,auditId:updated.id,error:updated.error||opts.note||null})
        if(!active&&!clearing&&!watching.size){
          choices()
          markers()
        }
      }
    }
    render()
    return {ok:!!updated,action,record:updated}
  }

  let reconciling=false
  async function reconcileAuditRecords(actor='system'){
    if(reconciling||!audit||isLocalTest) return {ok:true,reconciled:[],stillGenerating:[]}
    reconciling=true
    const reconciled=[],stillGenerating=[]
    try{
      const liveIds=getLiveAuditIds()
      const scoped=audit.getState().generations.filter(g=>g.scope===scope)
      const latestZeroSubMs=scoped
        .filter(g=>g.zeroCostVerified&&(g.submittedAtMs||g.intentAtMs))
        .reduce((mx,g)=>Math.max(mx,g.submittedAtMs||g.intentAtMs||0),0)
      const candidates=scoped.filter(g=>
        !liveIds.has(g.id)&&['intent','submitted','accepted','unconfirmed'].includes(g.status)
      )
      if(!candidates.length) return {ok:true,reconciled,stillGenerating}

      let pageOcc=null
      for(const g of candidates){
        if(surface==='canvas'&&g.nodeId){
          const ns=page('nodeState',cfg,g.nodeId)
          const br=typeof canvasStateViaBridge==='function'?canvasStateViaBridge(g.nodeId):null
          if(ns&&!ns.error){
            if(ns.ready>(g.oldReady??0)&&ns.processing===0){
              await applyAuditRecordAction(g.id,'done',{
                actor,
                event:'shot.reconciled',
                note:'自动核验画布节点已出片',
                videoKey:g.nodeId+':r'+ns.ready
              })
              reconciled.push({id:g.id,shot:g.shot,to:'done'})
              continue
            }
            if(ns.failed>(g.oldFailed??0)&&ns.processing===0){
              await applyAuditRecordAction(g.id,'failed',{
                actor,
                event:'shot.reconciled',
                note:'自动核验画布节点生成失败'+(ns.errorMessage?'：'+ns.errorMessage:'')
              })
              reconciled.push({id:g.id,shot:g.shot,to:'failed'})
              continue
            }
            if(ns.processing>0){
              if(g.status==='unconfirmed'){
                await applyAuditRecordAction(g.id,'accepted',{actor,cloudGenerating:true,note:'画布节点仍在云端生成中'})
              }else if(!g.cloudGenerating){
                await audit.setCloudGenerating(g.id,true)
              }
              stillGenerating.push(g.shot)
              continue
            }
          }
          if(br?.ok){
            if(br.phase==='ready'){
              await applyAuditRecordAction(g.id,'done',{
                actor,
                event:'shot.reconciled',
                note:'自动核验画布节点已出片',
                videoKey:g.nodeId+':r1'+(br.resourceId?':'+br.resourceId.slice(-16):'')
              })
              reconciled.push({id:g.id,shot:g.shot,to:'done'})
              continue
            }
            if(br.phase==='failed'||br.phase==='canceled'){
              await applyAuditRecordAction(g.id,'failed',{
                actor,
                event:'shot.reconciled',
                note:'自动核验画布节点'+(br.phase==='canceled'?'已取消':'生成失败')+(br.errorMessage?'：'+br.errorMessage:'')
              })
              reconciled.push({id:g.id,shot:g.shot,to:'failed'})
              continue
            }
            if(br.phase==='processing'){
              if(g.status==='unconfirmed'){
                await applyAuditRecordAction(g.id,'accepted',{actor,cloudGenerating:true,note:'画布节点仍在云端生成中'})
              }else if(!g.cloudGenerating){
                await audit.setCloudGenerating(g.id,true)
              }
              stillGenerating.push(g.shot)
              continue
            }
          }
        }else if(surface==='generate'){
          const bItem=batch.find(x=>x.name===g.shot)
          if(bItem?.prompt||g.fileNames?.length){
            const claimedMediaIds=audit.getState().generations
              .filter(o=>o.id!==g.id&&o.videoKey)
              .map(o=>o.videoKey)
            const probe=page('probeShot',cfg,{
              prompt:bItem?.prompt||'',
              plainAnchor:bItem?.prompt?extractPlainAnchor(bItem.prompt):'',
              fileNames:g.fileNames||[],
              promptLength:g.promptLength||0,
              excludeMediaIds:claimedMediaIds
            })
            if(probe&&!probe.error){
              pageOcc=probe.pageOccupied
              if(probe.state==='ready'){
                await applyAuditRecordAction(g.id,'done',{
                  actor,
                  event:'shot.reconciled',
                  note:probe.matchedBy==='fileNames'
                    ?'重启/离线后按参考素材特征自动核验页面已出片'
                    :'重启/离线后自动核验页面已出片',
                  videoKey:probe.mediaIds?.[0]||null
                })
                reconciled.push({id:g.id,shot:g.shot,to:'done',matchedBy:probe.matchedBy||'prompt'})
                continue
              }
              if(probe.state==='generating'){
                if(g.status==='unconfirmed'){
                  await applyAuditRecordAction(g.id,'accepted',{actor,cloudGenerating:true,note:'云端仍在排队/生成中'})
                }else if(!g.cloudGenerating){
                  await audit.setCloudGenerating(g.id,true)
                }
                stillGenerating.push(g.shot)
                continue
              }
              if(probe.state==='failed'){
                const failMsg=probe.failReason||probe.reason||''
                await applyAuditRecordAction(g.id,'failed',{
                  actor,
                  event:'shot.reconciled',
                  note:'自动核验页面生成失败'+(failMsg?'：'+failMsg:'')
                })
                reconciled.push({id:g.id,shot:g.shot,to:'failed',matchedBy:probe.matchedBy||'prompt'})
                continue
              }
            }
          }
        }

        // Not found in current DOM viewport: if from a prior browser session AND either a newer
        // 0-credit task was submitted after it or the page currently has 0 tasks running,
        // stop misleading "排队/生成中" timer and mark as "离线待确认" for 1-click user confirmation.
        if(g.status!=='unconfirmed'&&g.sessionId!==SESSION_ID){
          if(pageOcc===null){
            const occRes=page('occupied',cfg)
            pageOcc=typeof occRes==='boolean'?occRes:false
          }
          const subBase=g.submittedAtMs||g.intentAtMs||0
          const supersededByNewerZero=!!(g.zeroCostVerified&&subBase>0&&latestZeroSubMs>subBase)
          if(supersededByNewerZero||pageOcc===false){
            await applyAuditRecordAction(g.id,'unconfirmed',{
              actor,
              event:'shot.reconciled',
              note:supersededByNewerZero
                ?'后续已继续提交新镜（列表可能已上滚），请点下方「✓ 已完成」确认或重排'
                :'页面当前已无排队任务，请点下方「✓ 已完成」确认或重排'
            })
            reconciled.push({id:g.id,shot:g.shot,to:'unconfirmed'})
          }
        }
      }
      return {ok:true,reconciled,stillGenerating}
    }finally{
      reconciling=false
      render()
    }
  }

  bindRoleClick($('auditReconcileBtn'),async()=>{
    const res=await reconcileAuditRecords('user')
    const doneCnt=res.reconciled.filter(x=>x.to==='done').length
    const failCnt=res.reconciled.filter(x=>x.to==='failed').length
    flashChip($('auditReconcileBtn'),doneCnt?('核验+'+doneCnt+'✓'):failCnt?('失败'+failCnt):'已对账✓')
    if(doneCnt||failCnt){
      const bits=[]
      if(doneCnt) bits.push('已确认 '+res.reconciled.filter(x=>x.to==='done').map(x=>x.shot).join('、')+' 出片')
      if(failCnt) bits.push('检测到 '+res.reconciled.filter(x=>x.to==='failed').map(x=>x.shot).join('、')+' 生成失败')
      say('自动对账完成：'+bits.join('；'))
    }else if(res.stillGenerating.length){
      say('对账完成：'+res.stillGenerating.join('、')+' 仍在即梦云端排队/生成中')
    }
  })

  function onAuditDelegatedTrigger(e){
    const el=e.target?.closest?.('[data-act]')
    if(!el) return
    const act=el.getAttribute('data-act')
    const gid=el.getAttribute('data-gen-id')
    if(act==='retry-failed-downloads'){
      void retryFailedDownloads({allScopes:auditAllScopes},'user').catch(err=>say(err.message))
      return
    }
    if(act==='all-stale-done'){
      const liveIds=getLiveAuditIds()
      const filterScope=auditAllScopes?null:scope
      const list=audit.getState().generations.filter(g=>
        (!filterScope||g.scope===filterScope)&&!liveIds.has(g.id)&&!g.cloudGenerating&&
        ['intent','submitted','accepted','unconfirmed','uncertain'].includes(g.status)
      )
      void (async()=>{
        for(const g of list) await applyAuditRecordAction(g.id,'done',{actor:'user',note:'批量手动确认已完成'})
        if(list.length) say('已将 '+list.map(x=>x.shot).join('、')+' 标记为已完成')
      })()
      return
    }
    if(!gid) return
    if(act==='download'){
      void downloadAuditRecord(gid,'user')
      return
    }
    void applyAuditRecordAction(gid,act,{actor:'user'})
  }
  if($('auditList')){
    $('auditList').onclick=onAuditDelegatedTrigger
    $('auditList').onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();onAuditDelegatedTrigger(e)}
    }
  }
  if($('auditSummary')){
    $('auditSummary').onclick=onAuditDelegatedTrigger
    $('auditSummary').onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();onAuditDelegatedTrigger(e)}
    }
  }

  bindRoleClick($('applyPresetBtn'),()=>{void applyLiveZeroCredit('user')})

  // =========================================================================
  // Quick-Patch Drawer (补镜速填 · 积分仅填) & Persistent Material Library
  // =========================================================================
  function buildAssetPoolEntries(){
    const entries=[]
    const seen=new Set()
    for(const a of (assetLibrary.assets||[])){
      if(!a?.name) continue
      const k='lib:'+(a.relPath||a.name).toLowerCase()
      if(seen.has(k)) continue
      seen.add(k)
      entries.push({
        key:k,
        name:a.name,
        relPath:a.relPath||a.name,
        size:a.size,
        lastModified:a.lastModified,
        type:a.type||'image/png',
        file:a.file||null,
        source:'library'
      })
    }
    for(const item of (batch||[])){
      for(const f of (item?.files||[])){
        if(!f?.name) continue
        const k='batch:'+item.name+':'+f.name.toLowerCase()
        if(seen.has(k)) continue
        seen.add(k)
        const isRealFile=typeof File!=='undefined'&&f instanceof File||typeof f.arrayBuffer==='function'||typeof f.slice==='function'
        entries.push({
          key:k,
          name:f.name,
          shotName:item.name,
          file:isRealFile?f:null,
          meta:f,
          source:'batch'
        })
      }
    }
    return entries
  }

  function listAvailableAssetNames(query=''){
    const q=String(query||'').trim().toLowerCase()
    const seen=new Set()
    const names=[]
    const pushName=nm=>{
      if(!nm) return
      const l=nm.toLowerCase()
      if(seen.has(l)) return
      if(q&&!l.includes(q)) return
      seen.add(l)
      names.push(nm)
    }
    for(const f of patchState.manualFiles) pushName(f?.name)
    for(const e of buildAssetPoolEntries()) pushName(e.name)
    return names
  }

  function getActivePatch(){
    const base=patchState.patches[patchState.activeIndex]||null
    if(!base) return null
    return {
      ...base,
      name:(patchState.nameOverride!=null&&patchState.nameOverride.trim())?patchState.nameOverride.trim():base.name,
      duration:patchState.durationOverride!=null?patchState.durationOverride:(base.duration||''),
      ratio:patchState.ratioOverride!=null?patchState.ratioOverride:(base.ratio||'')
    }
  }

  function computePatchMatch(patchObj){
    const p=patchObj||getActivePatch()
    if(!p||typeof matchPatchMaterials!=='function'){
      return {matched:[],missing:[],overLimit:false,positionalOnly:false}
    }
    const raw=matchPatchMaterials(p,buildAssetPoolEntries(),patchState.manualFiles)
    const matched=raw.matched.filter(m=>!patchState.excludedNames.has(String(m.name||'').toLowerCase()))
    return {
      matched,
      missing:raw.missing,
      overLimit:matched.length>12,
      positionalOnly:raw.positionalOnly
    }
  }

  function syncPatchInputsFromActive(){
    const base=patchState.patches[patchState.activeIndex]||null
    if($('patchName')) $('patchName').value=patchState.nameOverride!=null?patchState.nameOverride:(base?.name||'')
    if($('patchDuration')) $('patchDuration').value=patchState.durationOverride!=null?patchState.durationOverride:(base?.duration||'')
    if($('patchRatio')) $('patchRatio').value=patchState.ratioOverride!=null?patchState.ratioOverride:(base?.ratio||'')
    if($('patchAllowPaid')) $('patchAllowPaid').checked=!!patchState.allowPaidFill
    if($('patchKeepRefs')) $('patchKeepRefs').checked=!!patchState.keepExistingRefs
  }

  function renderPatchUI(busy=false){
    if(!$('patchToggle')||$('body')?.hidden) return
    const activePatch=getActivePatch()
    const match=computePatchMatch(activePatch)
    const libCount=assetLibrary.assets?.length||0
    const poolCount=listAvailableAssetNames().length

    $('patchToggle').setAttribute('aria-expanded',String(patchOpen))
    if($('patchDrawer')) $('patchDrawer').hidden=!patchOpen
    if(mainEl) mainEl.setAttribute('data-patch-open',String(patchOpen))

    if($('patchBadge')){
      const insertedCnt=batch.filter(x=>x.isInserted).length
      if(activePatch){
        const durTag=activePatch.duration?(' · '+activePatch.duration):''
        const imgTag=' · '+match.matched.length+'图'+(match.missing.length?(' 缺'+match.missing.length):'✓')
        $('patchBadge').textContent=activePatch.name+durTag+imgTag
      }else if(insertedCnt>0){
        $('patchBadge').textContent='已插队 '+insertedCnt+' 镜 · 下拉可选'
      }else if(libCount>0){
        $('patchBadge').textContent='素材库 '+libCount+'图 · 可插队'
      }else{
        $('patchBadge').textContent='支持大模型插队'
      }
    }
    if(!patchOpen) return

    if($('patchRemoveInsBtn')){
      const insertedCnt=batch.filter(x=>x.isInserted).length
      $('patchRemoveInsBtn').hidden=insertedCnt===0
      $('patchRemoveInsBtn').textContent='清插队('+insertedCnt+')'
    }
    if($('patchLibBtn')){
      $('patchLibBtn').textContent=libCount>0?('素材库('+libCount+')'):(assetLibrary.permission?'授权素材库':'绑定素材库')
      $('patchLibBtn').setAttribute('data-active',String(libCount>0))
      $('patchLibBtn').title=libCount>0
        ?('已绑定素材库「'+assetLibrary.name+'」（'+libCount+' 张图，点击更换或重扫）')
        :(assetLibrary.permission
          ?('上次素材库「'+assetLibrary.name+'」需要重新授权，点击授权')
          :'绑定本地素材库文件夹（记住目录，按 @文件名 / @角色编号 自动找图上传）')
    }
    if($('patchTabs')){
      if(patchState.patches.length>1){
        $('patchTabs').hidden=false
        $('patchTabs').innerHTML=patchState.patches.map((p,i)=>{
          const lbl=escapeHtml(p.name+(p.duration?' · '+p.duration:''))
          return '<span role="button" tabindex="0" class="audit-chip" data-patch-idx="'+i+'" data-active="'+String(i===patchState.activeIndex)+'">'+lbl+'</span>'
        }).join('')
      }else{
        $('patchTabs').hidden=true
        $('patchTabs').innerHTML=''
      }
    }
    if($('patchMatHint')){
      if(match.overLimit){
        $('patchMatHint').textContent='超过即梦 12 张参考图上限（当前 '+match.matched.length+' 张），请删减'
      }else if(match.missing.length){
        $('patchMatHint').textContent='已匹配 '+match.matched.length+' 张，缺少 '+match.missing.length+' 张（可点「+ 选图」或绑定素材库）'
      }else if(match.matched.length){
        $('patchMatHint').textContent='已自动就绪 '+match.matched.length+' 张素材，填入时将按序上传并自动 @'
      }else if(poolCount>0){
        $('patchMatHint').textContent='素材池已就绪 '+poolCount+' 张，粘贴含 @ 的提示词将自动匹配'
      }else{
        $('patchMatHint').textContent='可点「绑定素材库」或「+ 选图」/ 拖图到此处'
      }
    }
    if($('patchMatList')){
      const pills=[]
      const srcTag=s=>s==='manual'?'手选':s==='agent'?'大模型':s==='library'?'库':'目录'
      for(let i=0;i<match.matched.length;i++){
        const m=match.matched[i]
        const rmAttr=escapeHtml(m.name)
        pills.push(
          '<span class="patch-pill" title="'+escapeHtml(m.name+(m.relPath?' ('+m.relPath+')':''))+'">'+
          '<span class="patch-pill-name">'+(i+1)+'. ['+srcTag(m.source)+'] '+escapeHtml(m.name)+'</span>'+
          '<span class="patch-pill-rm" role="button" tabindex="0" data-patch-rm="'+rmAttr+'" title="本次不上传此图">×</span></span>'
        )
      }
      for(const miss of match.missing){
        pills.push(
          '<span class="patch-pill warn" title="未在素材库/当前目录中找到此素材，请点击「+ 选图」或「绑定素材库」">'+
          '<span class="patch-pill-name">⚠ 缺 @'+escapeHtml(miss)+'</span></span>'
        )
      }
      $('patchMatList').innerHTML=pills.join('')
    }
    if($('patchKeepRefsWrap')){
      $('patchKeepRefsWrap').hidden=match.matched.length>0
    }
    if($('patchAllowPaid')){
      $('patchAllowPaid').checked=!!patchState.allowPaidFill
      $('patchAllowPaid').disabled=busy
    }
    if($('patchKeepRefs')){
      $('patchKeepRefs').checked=!!patchState.keepExistingRefs
      $('patchKeepRefs').disabled=busy
    }
    const canAct=!busy&&!!activePatch&&!match.overLimit
    if($('patchFillBtn')) $('patchFillBtn').setAttribute('aria-disabled',String(!canAct))
    if($('patchLoadQueueBtn')) $('patchLoadQueueBtn').setAttribute('aria-disabled',String(busy||!patchState.patches.length))
  }

  function stagePatchInput(rawOrObj,opts={},actor='user'){
    if(typeof parseLlmPatchInput!=='function') throw Error('补镜解析模块未加载')
    const parsed=parseLlmPatchInput(rawOrObj)
    patchState.excludedNames.clear()
    patchState.nameOverride=null
    patchState.durationOverride=null
    patchState.ratioOverride=null
    if(typeof opts.allowPaidFill==='boolean') patchState.allowPaidFill=opts.allowPaidFill
    if(typeof opts.keepExistingRefs==='boolean') patchState.keepExistingRefs=opts.keepExistingRefs
    if(typeof rawOrObj==='string'){
      patchState.rawText=rawOrObj
    }else if(parsed.ok){
      const pretty=parsed.patches.length===1
        ?JSON.stringify({
            name:parsed.patches[0].name,
            ...(parsed.patches[0].duration?{duration:parsed.patches[0].duration}:{}),
            ...(parsed.patches[0].ratio?{ratio:parsed.patches[0].ratio}:{}),
            ...(parsed.patches[0].materials?.length?{materials:parsed.patches[0].materials}:{}),
            prompt:parsed.patches[0].prompt
          },null,2)
        :JSON.stringify(parsed.patches.map(p=>({
            name:p.name,
            ...(p.duration?{duration:p.duration}:{}),
            ...(p.ratio?{ratio:p.ratio}:{}),
            ...(p.materials?.length?{materials:p.materials}:{}),
            prompt:p.prompt
          })),null,2)
      patchState.rawText=pretty
      if($('patchInput')&&!opts.fromTextarea) $('patchInput').value=pretty
    }
    if(parsed.ok){
      patchState.patches=parsed.patches
      patchState.activeIndex=0
      patchState.lastError=''
      if(typeof rawOrObj==='object'&&rawOrObj&&typeof rawOrObj.allowPaidFill==='boolean'){
        patchState.allowPaidFill=rawOrObj.allowPaidFill
      }
      if(typeof rawOrObj==='object'&&rawOrObj&&typeof rawOrObj.keepExistingRefs==='boolean'){
        patchState.keepExistingRefs=rawOrObj.keepExistingRefs
      }
    }else{
      patchState.patches=[]
      patchState.activeIndex=0
      patchState.lastError=parsed.error||''
    }
    if(opts.open!==false&&parsed.ok&&actor==='agent'){
      patchOpen=true
      void chrome.storage.local.set({patchOpen:true})
      fold(false)
    }
    syncPatchInputsFromActive()
    renderPatchUI(active||clearing||watching.size>0)
    const cur=getActivePatch()
    const match=computePatchMatch(cur)
    if(parsed.ok&&actor==='agent'){
      say('已接收大模型补镜：'+cur.name+(cur.duration?' · '+cur.duration:'')+'（匹配 '+match.matched.length+' 张图'+(match.missing.length?'，缺 '+match.missing.length+' 张':'')+'），点「一键填入」即可')
      recordLog('info','patch.staged',{
        name:cur.name,
        patchesCount:parsed.patches.length,
        matchedCount:match.matched.length,
        missingCount:match.missing.length,
        duration:cur.duration||null,
        actor
      },true)
    }
    return {
      ok:parsed.ok,
      format:parsed.format,
      error:parsed.error||null,
      patchesCount:parsed.patches.length,
      activeIndex:patchState.activeIndex,
      activePatch:cur?{
        name:cur.name,
        duration:cur.duration||null,
        ratio:cur.ratio||null,
        mediaType:cur.mediaType||null,
        refMode:cur.refMode||null,
        materials:cur.materials,
        mentionTokens:cur.mentionTokens
      }:null,
      matched:match.matched.map(m=>({name:m.name,source:m.source})),
      missing:match.missing,
      assetLibrary:{name:assetLibrary.name||null,count:assetLibrary.assets?.length||0,permission:!!assetLibrary.permission}
    }
  }

  async function resolveMatchedEntryToFile(entry,checkFn){
    if(entry?.file) return entry.file
    if(entry?.base64){
      const bin=atob(entry.base64)
      const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0))
      return new File([bytes],entry.name||'ref.png',{type:entry.type||'image/png',lastModified:entry.lastModified||Date.now()})
    }
    if(entry?.source==='library'){
      if(typeof getLibraryImageFile!=='function') throw Error('素材库读取模块未加载')
      return await getLibraryImageFile(entry,scope,assetLibrary.id,checkFn)
    }
    if(entry?.source==='batch'&&entry.meta){
      if(typeof getImages!=='function') throw Error('目录读取模块未加载')
      const arr=await getImages({name:entry.shotName,files:[entry.meta]},scope,folderId,checkFn)
      if(!arr?.[0]) throw Error('读取目录图片失败：'+entry.name)
      return arr[0]
    }
    throw Error('无法读取素材文件：'+(entry?.name||'未知'))
  }

  async function fillStagedPatch(actor='user'){
    if(active||clearing||watching.size) throw Error('队列或清空任务正在执行，请稍候再填入补镜')
    const cur=getActivePatch()
    if(!cur) throw Error('请先粘贴大模型输出的补镜 JSON 或提示词')
    const match=computePatchMatch(cur)
    if(match.overLimit) throw Error('参考图超过即梦 12 张上限（当前 '+match.matched.length+' 张），请删减后再填')
    stopped=false
    active=true
    render()
    try{
      const resolvedFiles=[]
      if(match.matched.length){
        say(cur.name+' · 正在读取 '+match.matched.length+' 张素材…')
        for(const entry of match.matched){
          resolvedFiles.push(await resolveMatchedEntryToFile(entry,null))
        }
      }
      const patchJob={
        name:cur.name,
        prompt:cur.prompt,
        files:resolvedFiles,
        source:'patch',
        isPatch:true,
        duration:cur.duration||null,
        ratio:cur.ratio||null,
        mediaType:cur.mediaType||null,
        refModeOverride:cur.refMode||null,
        allowPaidFill:!!patchState.allowPaidFill,
        keepExistingRefs:resolvedFiles.length===0&&!!patchState.keepExistingRefs
      }
      await processJob(patchJob,'fill',undefined,actor)
      recordLog('info','patch.filled',{
        shot:patchJob.name,
        filesCount:resolvedFiles.length,
        mentionsBound:patchJob.mentionsBound||0,
        duration:patchJob.duration,
        ratio:patchJob.ratio,
        paidFill:patchJob.allowPaidFill,
        missingCount:match.missing.length,
        actor
      },true)
      return {
        ok:true,
        shot:patchJob.name,
        filesCount:resolvedFiles.length,
        files:resolvedFiles.map(f=>f.name),
        mentionsBound:patchJob.mentionsBound||0,
        mentionDetails:patchJob.mentionDetails||[],
        duration:patchJob.duration,
        ratio:patchJob.ratio,
        paidFill:patchJob.allowPaidFill,
        missing:match.missing
      }
    }catch(e){
      say(e.message)
      recordLog('error','patch-fill-failed',{shot:cur.name,error:e.message,actor},true)
      throw e
    }finally{
      active=false
      render()
    }
  }

  async function openInsertedShotsDb(){
    if(typeof indexedDB==='undefined') return null
    return await new Promise((resolve,reject)=>{
      const open=indexedDB.open('jingdui-inserted-shots',1)
      open.onupgradeneeded=()=>{
        if(!open.result.objectStoreNames.contains('shots')) open.result.createObjectStore('shots')
      }
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
  }
  async function persistInsertedShots(){
    if(typeof indexedDB==='undefined') return
    try{
      const inserted=batch.filter(x=>x.isInserted).map(x=>({
        name:x.name,
        prompt:x.prompt,
        source:x.source||'patch-insert',
        isPatch:true,
        isInserted:true,
        insertedAt:x.insertedAt||Date.now(),
        duration:x.duration||null,
        ratio:x.ratio||null,
        mediaType:x.mediaType||null,
        refModeOverride:x.refModeOverride||null,
        allowPaidFill:x.allowPaidFill!==false,
        keepExistingRefs:!!x.keepExistingRefs,
        missingMaterials:Array.isArray(x.missingMaterials)?x.missingMaterials:[],
        files:(x.files||[]).map(f=>({
          name:f.name,
          type:f.type||'image/png',
          lastModified:f.lastModified||Date.now(),
          blob:f
        }))
      }))
      const db=await openInsertedShotsDb()
      if(!db) return
      try{
        await new Promise((resolve,reject)=>{
          const tx=db.transaction('shots','readwrite')
          tx.objectStore('shots').put({updatedAt:Date.now(),items:inserted},'global')
          tx.oncomplete=()=>resolve()
          tx.onabort=()=>reject(tx.error)
        })
      }finally{db.close()}
    }catch(e){
      recordLog('warn','inserted-persist-failed',{error:e?.message||String(e)})
    }
  }
  async function restorePersistedInsertedShots(){
    if(typeof indexedDB==='undefined'||active||clearing||watching.size) return 0
    try{
      const db=await openInsertedShotsDb()
      if(!db) return 0
      let rec=null
      try{
        rec=await new Promise((resolve,reject)=>{
          const tx=db.transaction('shots','readonly')
          const req=tx.objectStore('shots').get('global')
          tx.oncomplete=()=>resolve(req.result||null)
          tx.onabort=()=>reject(tx.error)
        })
      }finally{db.close()}
      const savedItems=Array.isArray(rec?.items)?rec.items:[]
      if(!savedItems.length) return 0
      const rebuilt=[]
      for(const item of savedItems){
        if(!item?.name||!item?.prompt) continue
        const files=(item.files||[]).map(f=>{
          if(f?.blob instanceof File) return f.blob
          if(f?.blob) return new File([f.blob],f.name||'ref.png',{type:f.type||'image/png',lastModified:f.lastModified||Date.now()})
          return null
        }).filter(Boolean)
        rebuilt.push({
          name:item.name,
          prompt:item.prompt,
          source:item.source||'patch-insert',
          isPatch:true,
          isInserted:true,
          insertedAt:item.insertedAt||Date.now(),
          files,
          duration:item.duration||null,
          ratio:item.ratio||null,
          mediaType:item.mediaType||null,
          refModeOverride:item.refModeOverride||null,
          allowPaidFill:item.allowPaidFill!==false,
          keepExistingRefs:!!item.keepExistingRefs,
          missingMaterials:Array.isArray(item.missingMaterials)?item.missingMaterials:[]
        })
      }
      if(!rebuilt.length) return 0
      if(!log){
        log={
          changed:false,pending:[],accepted:[],last:null,lastInfo:null,shotInfo:()=>null,next:()=>0,
          async reset(){},async begin(){},async stampSubmitted(){},async update(){}
        }
        if(!folderName) folderName='补拍队列'
        const liveRoute=detectJimengRoute()
        cfg.pathname=location.pathname
        cfg.surface=liveRoute.surface
        cfg.projectId=liveRoute.projectId
        cfg.scope=liveRoute.scope
        cfg.route=location.pathname+location.search
      }
      const existingNames=new Set(batch.map(x=>x.name))
      const toAdd=rebuilt.filter(x=>!existingNames.has(x.name))
      if(!toAdd.length) return 0
      batch.splice(0,0,...toAdd)
      orderOpen=true
      choices()
      startAt(0)
      say('已保留 '+toAdd.length+' 条插队补拍（点每行「填」或拖出面板即一键填写）')
      return toAdd.length
    }catch(e){
      recordLog('warn','inserted-restore-failed',{error:e?.message||String(e)})
      return 0
    }
  }

  async function insertShotsIntoQueue(input,opts={},actor='user'){
    if(active||clearing) throw Error('当前正忙或正在清空，请稍候再插队')
    if(typeof parseLlmPatchInput!=='function') throw Error('补拍解析模块未加载')
    const parsed=parseLlmPatchInput(input)
    if(!parsed.ok||!parsed.patches.length) throw Error(parsed.error||'插队需要至少一条有效的补拍提示词')

    const allowPaid=typeof opts.allowPaidFill==='boolean'?opts.allowPaidFill:true
    const manualFiles=Array.isArray(opts.manualFiles)?opts.manualFiles:[]
    const excludedSet=opts.excludedNames instanceof Set?opts.excludedNames:null
    const pool=buildAssetPoolEntries()
    const built=[]
    const missingByShot={}

    for(let i=0;i<parsed.patches.length;i++){
      const p=parsed.patches[i]
      const rawMatch=typeof matchPatchMaterials==='function'
        ?matchPatchMaterials(p,pool,manualFiles)
        :{matched:[],missing:[],overLimit:false}
      const matched=excludedSet
        ?rawMatch.matched.filter(m=>!excludedSet.has(String(m.name||'').toLowerCase()))
        :rawMatch.matched
      if(matched.length>12) throw Error(p.name+' 超过即梦 12 张参考图上限（当前 '+matched.length+' 张）')
      const files=[]
      for(const entry of matched){
        files.push(await resolveMatchedEntryToFile(entry,null))
      }
      if(rawMatch.missing.length) missingByShot[p.name]=rawMatch.missing
      const shotAllowPaid=typeof p.allowPaidFill==='boolean'?p.allowPaidFill:allowPaid
      const shotKeepRefs=typeof opts.keepExistingRefs==='boolean'
        ?opts.keepExistingRefs
        :(p.keepExistingRefs===true||(files.length===0&&opts.keepExistingRefs!==false))
      built.push({
        name:p.name,
        prompt:p.prompt,
        source:actor==='agent'?'agent-insert':'patch-insert',
        isPatch:true,
        isInserted:true,
        insertedAt:Date.now(),
        files,
        duration:p.duration||null,
        ratio:p.ratio||null,
        mediaType:p.mediaType||null,
        refModeOverride:p.refMode||null,
        allowPaidFill:shotAllowPaid,
        keepExistingRefs:files.length===0&&shotKeepRefs,
        missingMaterials:rawMatch.missing
      })
    }

    // Ensure a valid queue context exists even if no episode folder was loaded yet
    if(!log){
      log={
        changed:false,pending:[],accepted:[],last:null,lastInfo:null,shotInfo:()=>null,next:()=>0,
        async reset(){},async begin(){},async stampSubmitted(){},async update(){}
      }
      if(!folderName) folderName='补拍队列'
      const liveRoute=detectJimengRoute()
      cfg.pathname=location.pathname
      cfg.surface=liveRoute.surface
      cfg.projectId=liveRoute.projectId
      cfg.scope=liveRoute.scope
      cfg.route=location.pathname+location.search
    }

    const curName=currentShot()?.name||null
    const origCurIdx=curName?batch.findIndex(x=>x.name===curName):-1
    // Replace any previously inserted shot with the exact same name instead of creating duplicates
    const newNames=new Set(built.map(x=>x.name))
    const removedBeforeCur=origCurIdx>=0?batch.slice(0,origCurIdx).filter(x=>x.isInserted&&newNames.has(x.name)).length:0
    batch=batch.filter(x=>!(x.isInserted&&newNames.has(x.name)))

    const curIdx=curName?batch.findIndex(x=>x.name===curName):-1
    const anchorIdx=curIdx>=0?curIdx:(origCurIdx>=0?Math.max(0,Math.min(batch.length,origCurIdx-removedBeforeCur)):-1)
    const pos=opts.position||'current'
    let insertIdx=0
    if(pos==='front') insertIdx=0
    else if(pos==='end') insertIdx=batch.length
    else if(pos==='after') insertIdx=anchorIdx>=0?Math.min(batch.length,anchorIdx+1):batch.length
    else insertIdx=anchorIdx>=0?anchorIdx:0

    batch.splice(insertIdx,0,...built)
    if(opts.openOrder!==false) orderOpen=true
    choices()
    const shouldSelect=opts.select!==false&&!watching.size
    if(shouldSelect){
      startAt(insertIdx)
    }else if(!watching.size){
      const keepIdx=curName?batch.findIndex(x=>x.name===curName):0
      startAt(keepIdx>=0?keepIdx:0)
    }else{
      render()
    }
    void persistInsertedShots()

    const first=built[0]
    const firstMeta=[first.duration,first.files.length+'图',first.allowPaidFill?'积分可填':''].filter(Boolean).join(' · ')
    const missTotal=Object.values(missingByShot).reduce((n,arr)=>n+arr.length,0)
    const msg=built.length===1
      ?('已插队：'+first.name+'（'+firstMeta+(missTotal?' · 缺'+missTotal+'图':'')+'）· 下拉可选，点「一键填写」即可')
      :('已插队 '+built.length+' 段补拍（当前选中 '+first.name+' · '+firstMeta+'）· 下拉自选后点「一键填写」')
    say(msg)
    recordLog('info','queue.inserted',{
      count:built.length,
      names:built.map(b=>b.name),
      position:pos,
      selected:currentShot()?.name||null,
      missingCount:missTotal,
      actor
    },true)
    return {
      ok:true,
      count:built.length,
      position:pos,
      insertIndex:insertIdx,
      selected:currentShot()?.name||null,
      inserted:built.map(b=>({
        name:b.name,
        duration:b.duration,
        ratio:b.ratio,
        filesCount:b.files.length,
        files:b.files.map(f=>f.name),
        allowPaidFill:b.allowPaidFill,
        missing:b.missingMaterials||[]
      })),
      missingByShot
    }
  }

  function removeInsertedShots(targetName=null,actor='user'){
    if(active||clearing||watching.size) throw Error('队列正忙，请暂停后再移除插队镜头')
    const curName=currentShot()?.name||null
    const before=batch.length
    batch=batch.filter(x=>!x.isInserted||(targetName&&x.name!==targetName))
    const removed=before-batch.length
    if(!removed) return {ok:true,removed:0}
    if(!batch.length){
      jobs.splice(0,jobs.length)
      if($('resume')) $('resume').hidden=true
      if(folderName==='补拍队列'){folderName='';log=null}
      say('已清空插队镜头')
      render()
    }else{
      choices()
      const keepIdx=curName?batch.findIndex(x=>x.name===curName):-1
      const fallbackIdx=log&&typeof log.next==='function'?Math.max(0,Math.min(batch.length-1,log.next())):0
      startAt(keepIdx>=0?keepIdx:fallbackIdx)
      say('已移除 '+removed+' 个插队镜头，当前定位：'+(currentShot()?.name||'末尾'))
    }
    recordLog('info','queue.inserted-removed',{removed,targetName:targetName||null,actor},true)
    void persistInsertedShots()
    return {ok:true,removed,selected:currentShot()?.name||null}
  }

  function moveShotInQueue(shotName,target,actor='user'){
    if(active||clearing||watching.size) throw Error('队列正忙，请暂停后再调整顺序')
    if(!batch.length) throw Error('当前队列为空')
    const fromIdx=batch.findIndex(x=>x.name===shotName)
    if(fromIdx<0) throw Error('未找到镜头 '+shotName)
    const curName=currentShot()?.name||null
    const curIdx=curName?batch.findIndex(x=>x.name===curName):0
    let toIdx=fromIdx
    if(target==='up') toIdx=Math.max(0,fromIdx-1)
    else if(target==='down') toIdx=Math.min(batch.length-1,fromIdx+1)
    else if(target==='top'||target==='front') toIdx=0
    else if(target==='bottom'||target==='end') toIdx=batch.length-1
    else if(target==='current') toIdx=Math.max(0,curIdx)
    else if(typeof target==='number'&&Number.isFinite(target)){
      toIdx=Math.max(0,Math.min(batch.length-1,Math.trunc(target)))
    }else if(typeof target==='string'&&/^\d+$/.test(target.trim())){
      toIdx=Math.max(0,Math.min(batch.length-1,Number(target.trim())))
    }
    if(toIdx===fromIdx){
      return {ok:true,moved:false,shot:shotName,from:fromIdx,to:toIdx,order:batch.map(b=>b.name),selected:curName}
    }
    const [movedItem]=batch.splice(fromIdx,1)
    batch.splice(toIdx,0,movedItem)
    choices()
    const promoteSelection=target==='top'||target==='front'||target==='current'||shotName===curName
    const nextStartIdx=promoteSelection?toIdx:Math.max(0,batch.findIndex(x=>x.name===curName))
    startAt(nextStartIdx)
    say('已调整顺序：'+shotName+' → 第 '+(toIdx+1)+' 位（当前：'+(currentShot()?.name||'')+'）')
    recordLog('info','queue.reordered',{shot:shotName,from:fromIdx,to:toIdx,actor},true)
    if(batch.some(x=>x.isInserted)) void persistInsertedShots()
    if(surface==='canvas'&&batch.some(x=>x.preStagedCanvasNode)) void persistCanvasQueue()
    return {
      ok:true,
      moved:true,
      shot:shotName,
      from:fromIdx,
      to:toIdx,
      order:batch.map(b=>b.name),
      selected:currentShot()?.name||null
    }
  }

  function reorderShotsInQueue(orderedNames,opts={},actor='user'){
    if(active||clearing||watching.size) throw Error('队列正忙，请暂停后再调整顺序')
    if(!batch.length) throw Error('当前队列为空')
    if(!Array.isArray(orderedNames)||!orderedNames.length) throw Error('reorderShots 需要提供镜头名称数组')
    const curName=currentShot()?.name||null
    const byName=new Map(batch.map(item=>[item.name,item]))
    const nextBatch=[]
    const seen=new Set()
    for(const raw of orderedNames){
      const nm=String(raw||'').trim()
      if(!nm||seen.has(nm)||!byName.has(nm)) continue
      seen.add(nm)
      nextBatch.push(byName.get(nm))
    }
    if(!nextBatch.length) throw Error('未匹配到当前队列中的镜头名称')
    for(const item of batch){
      if(!seen.has(item.name)) nextBatch.push(item)
    }
    batch=nextBatch
    choices()
    const keepIdx=(opts.select===false&&curName)?batch.findIndex(x=>x.name===curName):0
    startAt(keepIdx>=0?keepIdx:0)
    say('已按新顺序重排队列（当前起点：'+(currentShot()?.name||'')+'）')
    recordLog('info','queue.reordered',{order:batch.slice(0,12).map(b=>b.name),count:batch.length,actor},true)
    if(batch.some(x=>x.isInserted)) void persistInsertedShots()
    if(surface==='canvas'&&batch.some(x=>x.preStagedCanvasNode)) void persistCanvasQueue()
    return {
      ok:true,
      order:batch.map(b=>b.name),
      selected:currentShot()?.name||null
    }
  }

  function renderOrderUI(busy=false){
    if($('body')?.hidden) return
    const toggle=$('queueOrderToggle')
    const drawer=$('queueOrderDrawer')
    const listEl=$('queueOrderList')
    const hasBatch=batch.length>0
    const open=orderOpen&&hasBatch
    if(toggle){
      toggle.hidden=!hasBatch
      toggle.setAttribute('aria-expanded',String(open))
      const insCnt=batch.filter(x=>x.isInserted).length
      toggle.textContent=insCnt?('调序·'+insCnt+'插队'):'调序'
    }
    if(drawer) drawer.hidden=!open
    if(mainEl) mainEl.setAttribute('data-order-open',String(open))
    if(!open||!listEl) return

    const curName=currentShot()?.name||null
    const insCnt=batch.filter(x=>x.isInserted).length
    if($('orderSummary')){
      $('orderSummary').textContent='共 '+batch.length+' 镜'+(insCnt?'（含 '+insCnt+' 插队）':'')+' · 拖出面板即一键填写'
    }
    if($('orderClearInsBtn')){
      $('orderClearInsBtn').hidden=insCnt===0||busy
      $('orderClearInsBtn').textContent='清插队('+insCnt+')'
    }
    listEl.innerHTML=batch.map((item,idx)=>{
      const isCur=item.name===curName
      const jobObj=jobs.find(j=>j.name===item.name)||null
      const isFailed=!!jobObj?.failed
      const meta=[item.duration,item.files?.length?(item.files.length+'图'):''].filter(Boolean).join('·')
      const safeName=escapeHtml(item.name)
      const disTop=busy||idx===0?'true':'false'
      const disDown=busy||idx===batch.length-1?'true':'false'
      return '<div class="order-row" role="listitem" draggable="'+String(!busy)+'" data-shot-idx="'+idx+'" data-shot-name="'+safeName+'" data-current="'+String(isCur)+'" data-inserted="'+String(!!item.isInserted)+'" data-failed="'+String(isFailed)+'" title="'+(isFailed?escapeHtml(jobObj.failError||'生成失败'):('列表内拖拽调序；拖出面板松开即一键填写 '+safeName))+'">'+
        '<span class="order-grip" title="按住拖拽调序，拖出面板松开即一键填写">⋮⋮</span>'+
        '<span class="order-idx">'+String(idx+1).padStart(2,'0')+'</span>'+
        '<span class="order-main" data-ord-act="select" data-shot-name="'+safeName+'" title="点击立即切换到 '+safeName+'">'+
          (item.isInserted?'<span class="order-badge">⚡插队</span>':'')+
          (isFailed?'<span class="order-badge">✕失败</span>':'')+
          '<span class="order-name">'+safeName+'</span>'+
          (meta?'<span class="order-meta">'+escapeHtml(meta)+'</span>':'')+
        '</span>'+
        '<span class="order-ctrls">'+
          '<span class="order-btn fill-btn" role="button" tabindex="0" data-ord-act="fill" data-shot-name="'+safeName+'" aria-disabled="'+String(busy)+'" title="直接一键填写 '+safeName+'（不自动提交）">填</span>'+
          '<span class="order-btn" role="button" tabindex="0" data-ord-act="top" data-shot-name="'+safeName+'" aria-disabled="'+disTop+'" title="置顶到最前并选中">⇈</span>'+
          '<span class="order-btn" role="button" tabindex="0" data-ord-act="up" data-shot-name="'+safeName+'" aria-disabled="'+disTop+'" title="上移一位">↑</span>'+
          '<span class="order-btn" role="button" tabindex="0" data-ord-act="down" data-shot-name="'+safeName+'" aria-disabled="'+disDown+'" title="下移一位">↓</span>'+
          (item.isInserted?'<span class="order-btn danger" role="button" tabindex="0" data-ord-act="remove" data-shot-name="'+safeName+'" aria-disabled="'+String(busy)+'" title="移除此插队镜头">×</span>':'')+
        '</span>'+
      '</div>'
    }).join('')
  }

  bindRoleClick($('queueOrderToggle'),()=>{
    if(!batch.length) return
    orderOpen=!orderOpen
    render()
  })
  bindRoleClick($('orderClearInsBtn'),()=>{
    try{removeInsertedShots(null,'user')}
    catch(e){say(e.message)}
  })
  let teardownOrderDrag=()=>{}
  async function triggerDragOutFill(shotName){
    if(!shotName) return false
    if(blocked||active||clearing||watching.size){
      say('当前队列正忙，请稍候再拖出填写')
      return false
    }
    const idx=batch.findIndex(x=>x.name===shotName)
    if(idx<0) return false
    const targetShot=batch[idx]
    if(currentShot()?.name!==shotName){
      if(log&&(log.changed||log.pending.length)&&!targetShot?.isInserted){
        const switched=await applyStartChoice(shotName,null).catch(err=>{say(err.message);return false})
        if(!switched) return false
      }else{
        choices()
        startAt(idx)
        recordLog('info','queue.select-start',{choice:shotName,index:idx,actor:'user',via:'drag-fill'},true)
      }
    }
    if($('fill')?.disabled){
      say('当前无法一键填写：'+($('status')?.textContent||'按钮不可用'))
      return false
    }
    recordLog('info','shot.drag-fill',{shot:shotName,actor:'user'},true)
    say('已拖出「'+shotName+'」，正在一键填写…')
    return await run('fill',undefined,'user')
  }
  if($('queueOrderList')){
    let dragShotName=null
    let dragDroppedInsideList=false
    let dragOutsidePanel=false
    let dragFilled=false
    let dragCancelled=false
    let dragLastPoint=null
    let docListenersAttached=false

    const isOutsidePanel=(x,y)=>{
      if(!Number.isFinite(x)||!Number.isFinite(y)) return false
      const box=(mainEl?.getBoundingClientRect?.()||host?.getBoundingClientRect?.())
      if(!box||!(box.width>0&&box.height>0)) return false
      return x<box.left||x>box.right||y<box.top||y>box.bottom
    }
    const setDragFillHint=(outside,shotName='')=>{
      dragOutsidePanel=!!outside
      if(mainEl){
        if(outside) mainEl.setAttribute('data-drag-fill','true')
        else mainEl.removeAttribute('data-drag-fill')
      }
      const hintEl=$('orderDragHint')
      if(hintEl){
        hintEl.hidden=!outside
        hintEl.textContent=outside?('⚡ 松开即一键填写：'+shotName):''
      }
      const toastEl=$('dragOutToast')
      if(toastEl){
        toastEl.hidden=!outside
        toastEl.textContent=outside?('⚡ 松开鼠标即一键填写：'+shotName):''
      }
      if(outside){
        for(const r of ($('queueOrderList').querySelectorAll?.('.order-row[data-drag-over]')||[])){
          r.removeAttribute('data-drag-over')
        }
      }
    }
    const detachDocDragListeners=()=>{
      if(!docListenersAttached) return
      docListenersAttached=false
      document.removeEventListener?.('dragover',onDocDragOver,true)
      document.removeEventListener?.('drop',onDocDrop,true)
      document.removeEventListener?.('keydown',onDocKeyDown,true)
    }
    const resetDragState=()=>{
      dragShotName=null
      dragDroppedInsideList=false
      dragLastPoint=null
      dragCancelled=false
      setDragFillHint(false)
      detachDocDragListeners()
      for(const r of ($('queueOrderList').querySelectorAll?.('.order-row')||[])){
        r.removeAttribute('data-dragging')
        r.removeAttribute('data-drag-over')
      }
    }
    const onDocDragOver=e=>{
      if(!dragShotName) return
      const hasPt=Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)&&(e.clientX!==0||e.clientY!==0)
      if(hasPt) dragLastPoint={x:e.clientX,y:e.clientY}
      const pt=hasPt?{x:e.clientX,y:e.clientY}:dragLastPoint
      const outside=pt?isOutsidePanel(pt.x,pt.y):false
      if(outside){
        e.preventDefault?.()
        if(e.dataTransfer) e.dataTransfer.dropEffect='copy'
      }
      setDragFillHint(outside,dragShotName)
    }
    const onDocDrop=e=>{
      if(!dragShotName||dragDroppedInsideList) return
      if(e.composedPath?.().includes($('queueOrderList'))) return
      const hasPt=Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)&&(e.clientX!==0||e.clientY!==0)
      const pt=hasPt?{x:e.clientX,y:e.clientY}:dragLastPoint
      const outside=pt?isOutsidePanel(pt.x,pt.y):dragOutsidePanel
      if(!outside) return
      e.preventDefault?.()
      e.stopPropagation?.()
      const shotToFill=dragShotName
      dragFilled=true
      resetDragState()
      void triggerDragOutFill(shotToFill)
    }
    const onDocKeyDown=e=>{
      if(e?.key==='Escape'&&dragShotName){
        dragCancelled=true
        resetDragState()
      }
    }
    const attachDocDragListeners=()=>{
      if(docListenersAttached) return
      docListenersAttached=true
      document.addEventListener?.('dragover',onDocDragOver,true)
      document.addEventListener?.('drop',onDocDrop,true)
      document.addEventListener?.('keydown',onDocKeyDown,true)
    }
    teardownOrderDrag=resetDragState

    const onOrderTrigger=e=>{
      const btn=e.target?.closest?.('[data-ord-act]')
      if(!btn||btn.getAttribute('aria-disabled')==='true') return
      const act=btn.getAttribute('data-ord-act')
      const name=btn.getAttribute('data-shot-name')
      if(!name) return
      try{
        if(act==='select') void applyStartChoice(name,null).catch(err=>say(err.message))
        else if(act==='fill') void triggerDragOutFill(name)
        else if(act==='top'||act==='up'||act==='down') moveShotInQueue(name,act,'user')
        else if(act==='remove') removeInsertedShots(name,'user')
      }catch(err){say(err.message)}
    }
    $('queueOrderList').onclick=onOrderTrigger
    $('queueOrderList').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOrderTrigger(e)}}
    if($('queueOrderList').addEventListener){
      $('queueOrderList').addEventListener('dragstart',e=>{
        const row=e.target?.closest?.('.order-row')
        if(!row) return
        dragShotName=row.getAttribute('data-shot-name')
        dragDroppedInsideList=false
        dragFilled=false
        dragCancelled=false
        dragLastPoint=null
        setDragFillHint(false)
        row.setAttribute('data-dragging','true')
        if(e.dataTransfer){
          e.dataTransfer.effectAllowed='copyMove'
          try{e.dataTransfer.setData('application/x-jingdui-shot',dragShotName||'')}catch{}
        }
        attachDocDragListeners()
      })
      $('queueOrderList').addEventListener('dragover',e=>{
        const row=e.target?.closest?.('.order-row')
        if(!row||!dragShotName) return
        e.preventDefault()
        if(e.dataTransfer) e.dataTransfer.dropEffect='move'
        setDragFillHint(false)
        for(const r of ($('queueOrderList').querySelectorAll?.('.order-row[data-drag-over]')||[])){
          if(r!==row) r.removeAttribute('data-drag-over')
        }
        row.setAttribute('data-drag-over','true')
      })
      $('queueOrderList').addEventListener('dragleave',e=>{
        const row=e.target?.closest?.('.order-row')
        if(row) row.removeAttribute('data-drag-over')
      })
      $('queueOrderList').addEventListener('drop',e=>{
        const row=e.target?.closest?.('.order-row')
        if(!row||!dragShotName) return
        e.preventDefault()
        e.stopPropagation?.()
        row.removeAttribute('data-drag-over')
        const targetIdx=Number(row.getAttribute('data-shot-idx'))
        const srcName=dragShotName
        dragDroppedInsideList=true
        resetDragState()
        if(Number.isFinite(targetIdx)){
          try{moveShotInQueue(srcName,targetIdx,'user')}
          catch(err){say(err.message)}
        }
      })
      $('queueOrderList').addEventListener('dragend',e=>{
        const shotToFill=dragShotName
        const wasOutside=dragOutsidePanel
        const wasCancelled=dragCancelled
        const wasInsideDrop=dragDroppedInsideList
        const wasFilled=dragFilled
        const hasPt=Number.isFinite(e?.clientX)&&Number.isFinite(e?.clientY)&&(e.clientX!==0||e.clientY!==0)
        const pt=hasPt?{x:e.clientX,y:e.clientY}:dragLastPoint
        const outsideAtEnd=pt?isOutsidePanel(pt.x,pt.y):wasOutside
        resetDragState()
        if(shotToFill&&!wasCancelled&&!wasInsideDrop&&!wasFilled&&outsideAtEnd){
          void triggerDragOutFill(shotToFill)
        }
      })
    }
  }

  async function loadStagedPatchesToQueue(actor='user'){
    if(active||clearing) throw Error('队列正忙，请稍候再插队')
    if(!patchState.patches.length) throw Error('当前没有可插队的补拍内容')
    const list=patchState.patches.map((base,i)=>i===patchState.activeIndex?getActivePatch():base)
    return await insertShotsIntoQueue(list,{
      position:'current',
      select:true,
      allowPaidFill:!!patchState.allowPaidFill,
      keepExistingRefs:!!patchState.keepExistingRefs,
      manualFiles:patchState.manualFiles,
      excludedNames:patchState.excludedNames
    },actor)
  }

  async function restoreAssetLibrary(id){
    if(typeof dirRequest!=='function') return false
    try{
      const res=await dirRequest('scan-asset-library',scope,id?{id}:{})
      if(!res) return false
      if(res.permission){
        assetLibrary={id:res.id||null,name:res.name||'',assets:[],permission:true}
      }else{
        assetLibrary={id:res.id||null,name:res.name||'',assets:res.assets||[],permission:false}
      }
      renderPatchUI(active||clearing||watching.size>0)
      return !res.permission
    }catch{
      return false
    }
  }

  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg.op!=='load-asset-library'||sender?.id!==chrome.runtime.id) return
    restoreAssetLibrary(msg.id).then(ok=>{
      if(ok) say('素材库已绑定：'+assetLibrary.name+'（'+assetLibrary.assets.length+' 张参考图，支持自动 @ 匹配）')
      reply(!!ok)
    },()=>reply(false))
    return true
  })

  bindRoleClick($('patchToggle'),()=>{
    patchOpen=!patchOpen
    chrome.storage.local.set({patchOpen})
    render()
  })
  bindRoleClick($('patchPasteBtn'),async()=>{
    try{
      const clipText=await navigator.clipboard?.readText?.()
      if(!clipText||!clipText.trim()){
        say('剪贴板为空，请先复制大模型输出后再粘贴')
        return
      }
      if($('patchInput')) $('patchInput').value=clipText
      const res=stagePatchInput(clipText,{fromTextarea:true},'user')
      flashChip($('patchPasteBtn'),res.ok?'已解析✓':'未识别')
      if(res.ok){
        say('已解析补镜：'+res.activePatch.name+(res.activePatch.duration?' · '+res.activePatch.duration:'')+' · 匹配 '+res.matched.length+' 图'+(res.missing.length?'（缺 '+res.missing.length+' 图）':''))
      }else if(res.error){
        say(res.error)
      }
    }catch{
      $('patchInput')?.focus?.()
      say('浏览器未授予剪贴板读取权限，请直接 Ctrl/Cmd+V 粘贴到下方输入框')
    }
  })
  bindRoleClick($('patchPromptBtn'),async()=>{
    const names=listAvailableAssetNames()
    const tpl=typeof buildLlmPatchPromptTemplate==='function'
      ?buildLlmPatchPromptTemplate(names,surface)
      :'请输出包含 name、duration、materials、prompt 的补镜 JSON'
    try{
      await navigator.clipboard?.writeText?.(tpl)
      flashChip($('patchPromptBtn'),'已复制模板✓')
      say(names.length?'已复制给大模型的补镜模板（已附带 '+Math.min(names.length,40)+' 个本地素材文件名）':'已复制给大模型的补镜模板，直接发给 DeepSeek / Claude / ChatGPT 即可')
    }catch{
      if($('patchInput')) $('patchInput').value=tpl
      say('剪贴板写入受限，已将模板填入框内供手动复制')
    }
  })
  bindRoleClick($('patchLibBtn'),async event=>{
    if(event?.shiftKey||typeof dirRequest!=='function') return $('patchLibFolder')?.click?.()
    try{await dirRequest('pick-asset-library',scope)}
    catch{$('patchLibFolder')?.click?.()}
  })
  if($('patchLibFolder')){
    $('patchLibFolder').onchange=()=>{
      const files=[...($('patchLibFolder').files||[])].filter(f=>/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name))
      $('patchLibFolder').value=''
      if(!files.length) return
      const rootName=files[0].webkitRelativePath?.split('/')[0]||'本地素材库'
      assetLibrary={
        id:null,
        name:rootName,
        permission:false,
        assets:files.map(f=>({
          name:f.name,
          relPath:f.webkitRelativePath||f.name,
          size:f.size,
          lastModified:f.lastModified,
          type:f.type||'image/png',
          file:f
        }))
      }
      renderPatchUI(active||clearing||watching.size>0)
      say('已载入素材库「'+rootName+'」（'+files.length+' 张参考图）')
    }
  }
  bindRoleClick($('patchRemoveInsBtn'),()=>{
    try{removeInsertedShots(null,'user')}
    catch(e){say(e.message)}
  })
  bindRoleClick($('patchClearBtn'),()=>{
    patchState.rawText=''
    patchState.patches=[]
    patchState.activeIndex=0
    patchState.manualFiles=[]
    patchState.excludedNames.clear()
    patchState.nameOverride=null
    patchState.durationOverride=null
    patchState.ratioOverride=null
    patchState.lastError=''
    if($('patchInput')) $('patchInput').value=''
    syncPatchInputsFromActive()
    renderPatchUI(active||clearing||watching.size>0)
    flashChip($('patchClearBtn'),'已清空')
  })
  bindRoleClick($('patchAddImgBtn'),()=>$('patchFiles')?.click?.())
  if($('patchFiles')){
    $('patchFiles').onchange=()=>{
      const picked=[...($('patchFiles').files||[])].filter(f=>/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name)||/^image\//i.test(f.type||''))
      $('patchFiles').value=''
      if(!picked.length) return
      for(const f of picked){
        patchState.excludedNames.delete(f.name.toLowerCase())
        const exists=patchState.manualFiles.findIndex(x=>x.name.toLowerCase()===f.name.toLowerCase())
        if(exists>=0) patchState.manualFiles[exists]=f
        else patchState.manualFiles.push(f)
      }
      renderPatchUI(active||clearing||watching.size>0)
    }
  }
  if($('patchInput')){
    let patchParseTimer=null
    const onPatchTextEdit=()=>{
      clearTimeout(patchParseTimer)
      patchParseTimer=setTimeout(()=>{
        stagePatchInput($('patchInput').value,{fromTextarea:true},'user')
      },120)
    }
    $('patchInput').oninput=onPatchTextEdit
    $('patchInput').addEventListener?.('paste',e=>{
      const files=[...(e.clipboardData?.files||[])].filter(f=>/^image\//i.test(f.type||''))
      if(files.length){
        for(const f of files){
          patchState.excludedNames.delete(f.name.toLowerCase())
          patchState.manualFiles.push(f)
        }
        renderPatchUI(active||clearing||watching.size>0)
      }
    })
  }
  if($('patchName')) $('patchName').oninput=()=>{patchState.nameOverride=$('patchName').value;renderPatchUI(active||clearing||watching.size>0)}
  if($('patchDuration')) $('patchDuration').onchange=()=>{patchState.durationOverride=$('patchDuration').value;renderPatchUI(active||clearing||watching.size>0)}
  if($('patchRatio')) $('patchRatio').onchange=()=>{patchState.ratioOverride=$('patchRatio').value;renderPatchUI(active||clearing||watching.size>0)}
  if($('patchAllowPaid')) $('patchAllowPaid').onchange=()=>{patchState.allowPaidFill=!!$('patchAllowPaid').checked;renderPatchUI(active||clearing||watching.size>0)}
  if($('patchKeepRefs')) $('patchKeepRefs').onchange=()=>{patchState.keepExistingRefs=!!$('patchKeepRefs').checked;renderPatchUI(active||clearing||watching.size>0)}
  if($('patchTabs')){
    const onTabPick=e=>{
      const el=e.target?.closest?.('[data-patch-idx]')
      if(!el) return
      const idx=Number(el.getAttribute('data-patch-idx'))
      if(Number.isFinite(idx)&&idx>=0&&idx<patchState.patches.length){
        patchState.activeIndex=idx
        patchState.excludedNames.clear()
        patchState.nameOverride=null
        patchState.durationOverride=null
        patchState.ratioOverride=null
        syncPatchInputsFromActive()
        renderPatchUI(active||clearing||watching.size>0)
      }
    }
    $('patchTabs').onclick=onTabPick
    $('patchTabs').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onTabPick(e)}}
  }
  if($('patchMatList')){
    const onMatRemove=e=>{
      const el=e.target?.closest?.('[data-patch-rm]')
      if(!el) return
      const name=el.getAttribute('data-patch-rm')
      if(!name) return
      const lower=name.toLowerCase()
      const mIdx=patchState.manualFiles.findIndex(f=>f.name.toLowerCase()===lower)
      if(mIdx>=0) patchState.manualFiles.splice(mIdx,1)
      patchState.excludedNames.add(lower)
      renderPatchUI(active||clearing||watching.size>0)
    }
    $('patchMatList').onclick=onMatRemove
    $('patchMatList').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onMatRemove(e)}}
  }
  if($('patchSection')&&$('patchSection').addEventListener){
    $('patchSection').addEventListener('dragover',e=>{
      if(e.dataTransfer?.types?.includes?.('Files')){
        e.preventDefault()
        $('patchSection').setAttribute('data-drag','true')
      }
    })
    $('patchSection').addEventListener('dragleave',()=>{$('patchSection').removeAttribute('data-drag')})
    $('patchSection').addEventListener('drop',e=>{
      $('patchSection').removeAttribute('data-drag')
      const files=[...(e.dataTransfer?.files||[])].filter(f=>/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name)||/^image\//i.test(f.type||''))
      if(!files.length) return
      e.preventDefault()
      if(!patchOpen){patchOpen=true;chrome.storage.local.set({patchOpen:true})}
      for(const f of files){
        patchState.excludedNames.delete(f.name.toLowerCase())
        const exists=patchState.manualFiles.findIndex(x=>x.name.toLowerCase()===f.name.toLowerCase())
        if(exists>=0) patchState.manualFiles[exists]=f
        else patchState.manualFiles.push(f)
      }
      renderPatchUI(active||clearing||watching.size>0)
      say('已拖入 '+files.length+' 张参考图到补镜速填')
    })
  }
  bindRoleClick($('patchFillBtn'),()=>{void fillStagedPatch('user').catch(()=>{})})
  bindRoleClick($('patchLoadQueueBtn'),()=>{void loadStagedPatchesToQueue('user').catch(e=>say(e.message))})

  function canClear(){
    if(clearing||(active&&!(autoRunning&&waitingForVideo))) return false
    if(wrongCreationMode()&&!preset.autoZeroFix) return false
    if(surface==='canvas'&&typeof selectedCanvasVideoNode==='function'){
      const sel=selectedCanvasVideoNode(preset.mediaType)||selectedCanvasVideoNode('video')||selectedCanvasVideoNode('image')
      return !!sel&&sel.ready===0&&sel.processing===0&&!sel.hasMedia
    }
    return true
  }
  function currentShot(){
    return jobs.find(j=>!j.done&&!j.failed&&j.sent&&!watching.has(j))||jobs.find(j=>!j.done&&!j.failed&&!j.sent)
  }
  function call(op,data,gesture){
    const result=page(op,cfg,data,gesture)
    if(result?.error) throw Object.assign(Error(result.error),{
      beforeClick:result.beforeClick,
      generationFailed:!!result.generationFailed,
      failReason:result.failReason||null,
      canceled:!!result.canceled
    })
    return result
  }
  const submitHint=$('sendOne')?.title||''
  function hasDraftPromptForAutoFix(){
    if(!preset.autoZeroFix||isLocalTest) return false
    if(surface==='canvas'){
      const f=typeof getCanvasVideoForm==='function'?(getCanvasVideoForm(preset.mediaType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')):null
      const ed=f?.querySelector?.('[contenteditable="true"][aria-label="提示词"],textarea[aria-label="提示词"]')
      return !!(ed&&typeof readCanvasEditorText==='function'&&readCanvasEditorText(ed).trim())
    }
    const ed=document.querySelector?.('textarea[aria-label="提示词"],[contenteditable=true][aria-label="提示词"],[aria-label="提示词"] [contenteditable=true]')
    return !!(ed&&((ed.value||ed.innerText||'').trim()))
  }
  function syncSubmit(){
    const wrongMode=wrongCreationMode()
    const wantFull=preset.mediaType==='image'?'图片生成':'视频生成'
    const statusEl=$('status')
    if(wrongMode&&!active&&!watching.size){
      const msg=preset.autoZeroFix
        ?('当前为「'+wrongMode+'」，执行时将自动切换为「'+wantFull+'」并校验 0 积分')
        :('当前为「'+wrongMode+'」，请在页面左下角切换为「'+wantFull+'」')
      if(statusEl.textContent!==msg){
        statusEl.textContent=msg
        if(host.dataset) host.dataset.status=msg
      }
    }else if(!wrongMode&&statusEl.textContent?.startsWith('当前为「')){
      statusEl.textContent=normalStatus
      if(host.dataset) host.dataset.status=normalStatus
    }
    if(surface==='canvas'&&$('clearOne')&&!active&&!clearing){
      $('clearOne').disabled=!canClear()
    }
    const control=$('sendOne'),resume=!!currentShot()?.sent
    const canAutoFixMode=!wrongMode||preset.autoZeroFix
    const ready=canAutoFixMode&&!blocked&&!active&&!clearing&&!(stopped&&watching.size)&&
      (resume||(!wrongMode&&page('ready',cfg)===true)||hasDraftPromptForAutoFix())
    if(control.disabled!==!ready) control.disabled=!ready
    control.title=(wrongMode&&!preset.autoZeroFix)
      ?('请先切换为「'+wantFull+'」（当前：'+wrongMode+'）')
      :resume?'继续等待已提交的结果'
      :active?'正在处理，请稍候'
      :ready?submitHint
      :(surface==='canvas'?'需先选中已填提示词的画布节点（或用一键填写 / 自动队列）':'等待即梦的「生成」按钮可用')
  }
  function render(){
    const wrongMode=wrongCreationMode()
    const wantFull=preset.mediaType==='image'?'图片生成':'视频生成'
    const canProceedMode=!wrongMode||preset.autoZeroFix||preset.allowPaidFill
    const current=(autoRunning&&jobs.find(j=>!j.done&&!j.failed))||currentShot()
    const busyUI=active||clearing||watching.size>0
    renderPresetUI(busyUI)
    renderCanvasUI(busyUI)
    renderOrderUI(busyUI)
    renderPatchUI(busyUI)
    if($('clearOne')){
      $('clearOne').disabled=!canClear()
      $('clearOne').textContent=clearing?'清空中…':'一键清空'
    }
    const running=(active&&!importing)||watching.size>0
    if($('start')){
      $('start').disabled=busyUI
      if(log){
        markers()
        if(!blocked) $('start').value=current?.name||'end'
      }
    }
    $('batch').disabled=busyUI
    $('fill').disabled=!canProceedMode||clearing||active||!current||!!current.sent
    syncSubmit()
    $('sendOne').textContent=current?.sent?'继续等待':'一键提交'
    $('run').disabled=!canProceedMode||clearing||active||!current||!!(stopped&&watching.size)
    $('run').title=(wrongMode&&!preset.autoZeroFix)
      ?('请先将左下角创作类型切换为「'+wantFull+'」')
      :watching.size?'点击开启后，等已提交的任务完成再自动继续'
      :blocked?'请先核对进度或选择起点'
      :!current?'没有待处理的镜头'
      :(surface==='canvas'?'点击自动逐镜创建画布节点、校验0积分并排队生成':'点击自动校验0积分搭配并逐镜处理剩余镜头')
    $('run').setAttribute('aria-pressed',String(autoRunning))
    $('run').textContent=autoRunning?'自动队列 · 开':'自动队列 · 关'
    $('stop').disabled=!running||stopped
    const doneCount=jobs.filter(j=>j.done).length
    const failedShotNames=getFailedShotNames()
    const failCount=failedShotNames.length
    const eta=computeQueueEta()
    $('count').textContent=(current?current.name+' · ':'')+doneCount+' / '+jobs.length+(failCount?' · 失败 '+failCount:'')+(watching.size?' · 等待 '+watching.size:'')
    const countTipParts=['已完成 '+doneCount+' / '+jobs.length+' 镜']
    if(failCount) countTipParts.push('失败 '+failCount+' 镜')
    if(watching.size) countTipParts.push('监听中 '+watching.size)
    if(eta) countTipParts.push('预计剩余 ~'+eta.etaText+'（均耗 '+eta.avgDurationText+'/镜）')
    $('count').title=countTipParts.join(' · ')
    if($('retryFailedBtn')){
      const canRetryFail=failCount>0&&!busyUI
      $('retryFailedBtn').hidden=!canRetryFail
      if(canRetryFail) $('retryFailedBtn').textContent='重跑失败('+failCount+')'
    }
    const panelState=running?'running':wrongMode?'standby':blocked?'blocked':current?.state?'paused':'idle'
    $('fold').setAttribute('data-state',panelState)
    if(mainEl) mainEl.setAttribute('data-state',panelState)
    renderAudit()
    if(host.dataset){
      const sum=audit?.summary(scope)
      host.dataset.version=VERSION
      host.dataset.surface=surface
      host.dataset.state=panelState
      host.dataset.mode=surface==='canvas'?('画布·'+canvasModeLabel(preset.refMode)):(wrongMode||wantFull)
      host.dataset.auto=String(autoRunning)
      host.dataset.autoZero=String(!!preset.autoZeroFix)
      host.dataset.autoDownload=String(!!preset.autoDownload)
      host.dataset.shot=current?.name||''
      host.dataset.progress=doneCount+'/'+jobs.length
      host.dataset.status=$('status').textContent||''
      host.dataset.lastSubmittedAt=sum?.lastSubmittedAtLocal||''
    }
  }
  const getLastKey=()=>'directory2:'+scope
  const getCanvasQueueKey=()=>'canvasQueue1:'+scope
  function getFailedShotNames(){
    const names=new Set()
    for(const j of jobs){if(j.failed) names.add(j.name)}
    if(log?.failed?.length&&batch.length){
      const batchNames=new Set(batch.map(b=>b.name))
      for(const n of log.failed){
        if(batchNames.has(n)&&!jobs.some(j=>j.name===n&&j.done)) names.add(n)
      }
    }
    return [...names]
  }
  function computeQueueEta(){
    const remainingJobs=jobs.filter(j=>!j.done&&!j.failed)
    const remaining=remainingJobs.length
    if(!remaining) return null
    const scopedSum=audit?.summary?.(scope)
    const globalSum=scopedSum?.avgDurationMs?scopedSum:audit?.summary?.(null)
    const avgMs=Number(globalSum?.avgDurationMs)||0
    if(!(avgMs>0)) return null
    const cur=(autoRunning&&remainingJobs[0])||currentShot()
    let etaMs=remaining*avgMs
    if(cur&&cur.sent&&!cur.done&&cur.submittedAtMs){
      const elapsed=Math.max(0,Date.now()-cur.submittedAtMs)
      const curRem=elapsed<avgMs?Math.max(15000,avgMs-elapsed):Math.max(30000,Math.round(avgMs*0.25))
      const queueWait=Number(cur.liveProgress?.queueRank?.estimatedWaitMs)||0
      const effCurRem=queueWait>0?Math.max(curRem,queueWait+60000):curRem
      etaMs=effCurRem+Math.max(0,remaining-1)*avgMs
    }
    const etaText=typeof formatAuditDuration==='function'?formatAuditDuration(etaMs):(Math.round(etaMs/60000)+'m')
    const avgText=typeof formatAuditDuration==='function'?formatAuditDuration(avgMs):(Math.round(avgMs/1000)+'s')
    return {etaMs:Math.round(etaMs),etaText,avgDurationMs:Math.round(avgMs),avgDurationText:avgText,remaining}
  }
  async function persistCanvasQueue(){
    if(surface!=='canvas') return
    const preStaged=batch.filter(x=>x.preStagedCanvasNode&&x.nodeId)
    const key=getCanvasQueueKey()
    if(!preStaged.length){
      try{await chrome.storage.local.remove(key)}catch{}
      return
    }
    try{
      await chrome.storage.local.set({
        [key]:{
          name:folderName||'画布队列',
          updatedAt:Date.now(),
          items:preStaged.map(it=>({
            name:it.name,
            nodeId:it.nodeId,
            mediaType:it.mediaType==='image'?'image':'video'
          }))
        }
      })
    }catch{}
  }
  async function clearPersistedCanvasQueue(targetScope=scope){
    try{await chrome.storage.local.remove('canvasQueue1:'+targetScope)}catch{}
  }
  async function restoreCanvasQueue(saved,actor='system'){
    if(surface!=='canvas'||!saved||!Array.isArray(saved.items)||!saved.items.length) return false
    const snap=getCanvasNodesSnapshot()
    const byNodeId=new Map((snap.nodes||[]).map(n=>[n.nodeId,n]))
    const hasDomNodes=byNodeId.size>0
    const liveItems=[]
    for(const raw of saved.items){
      const nid=String(raw?.nodeId||'').trim()
      const name=String(raw?.name||nid).trim()
      if(!nid||!name) continue
      if(hasDomNodes&&!byNodeId.has(nid)){
        const br=typeof canvasStateViaBridge==='function'?canvasStateViaBridge(nid):null
        if(br?.ok&&br.nodeFound===false) continue
      }
      liveItems.push({
        name,
        prompt:'__PRE_STAGED_CANVAS_NODE__',
        source:'canvas-node',
        files:[],
        nodeId:nid,
        mediaType:raw?.mediaType==='image'?'image':'video',
        preStagedCanvasNode:true,
        prepared:true,
        filled:true,
        written:true
      })
    }
    if(!liveItems.length){
      await clearPersistedCanvasQueue()
      return false
    }
    const qName=String(saved.name||'画布队列').trim()||'画布队列'
    const ok=await importShots(qName,async()=>({batch:liveItems,issues:[]}),null,actor)
    if(!ok) return false
    let autoDone=0
    const itemLiveState=new Map()
    for(const item of batch){
      const liveNode=byNodeId.get(item.nodeId)||null
      const br=(!liveNode&&typeof canvasStateViaBridge==='function')?canvasStateViaBridge(item.nodeId):null
      const isReady=!!(liveNode&&(liveNode.ready>0||liveNode.state==='ready'))||br?.phase==='ready'
      const isFailed=!!(liveNode&&liveNode.state==='failed')||br?.phase==='failed'
      const info=typeof log?.shotInfo==='function'?log.shotInfo(item.name):null
      if(isReady&&info?.state!=='done'){
        autoDone++
        if(typeof log?.forceState==='function') await log.forceState(item.name,'done',{})
      }else if(isFailed&&!info?.state){
        if(typeof log?.forceState==='function') await log.forceState(item.name,'failed',{error:liveNode?.errorMessage||br?.errorMessage||'画布节点上次生成失败'})
      }
      const latestInfo=typeof log?.shotInfo==='function'?log.shotInfo(item.name):null
      itemLiveState.set(item.name,{
        done:isReady||latestInfo?.state==='done'||latestInfo?.state==='accepted',
        failed:!isReady&&(isFailed||latestInfo?.state==='failed'),
        error:latestInfo?.error||liveNode?.errorMessage||br?.errorMessage||null
      })
    }
    choices()
    const firstPendingIdx=batch.findIndex(item=>{
      const st=itemLiveState.get(item.name)
      return !st?.done&&!st?.failed
    })
    startAt(log.pending?.length?-1:(firstPendingIdx>=0?firstPendingIdx:batch.length))
    for(const j of jobs){
      const st=itemLiveState.get(j.name)
      if(st?.done){
        j.done=true
        j.state='画布已出片（自动跳过）'
      }else if(st?.failed){
        j.failed=true
        j.failError=st.error||'上次生成失败'
        j.state='上次生成失败'
      }
    }
    render()
    const cur=currentShot()
    const rem=jobs.filter(j=>!j.done&&!j.failed).length
    const failCnt=getFailedShotNames().length
    if(rem>0&&cur){
      say('已恢复画布队列：'+qName+' · 剩余 '+rem+' / '+batch.length+' 镜（从 '+cur.name+' 开始'+(failCnt?' · 失败 '+failCnt+' 镜可一键重跑':'')+'）')
    }else if(failCnt>0){
      say('已恢复画布队列：'+qName+' · '+failCnt+' 镜失败（点「重跑失败」一键重排）')
    }else{
      say('已恢复画布队列：'+qName+' · 全部 '+batch.length+' 镜已出片 ✓')
    }
    recordLog('info','canvas.queue-restored',{name:qName,total:batch.length,remaining:rem,failed:failCnt,autoDone,actor},true)
    return true
  }
  function markers(){
    if(!$('recent')) return
    const pending=log?.pending||[]
    const lastInfo=log?.lastInfo||null
    const subClock=(lastInfo?.submittedAt&&typeof formatAuditTime==='function')
      ?' '+formatAuditTime(lastInfo.submittedAt,{date:false}):''
    $('recent').textContent=pending.length?'待核对 '+pending.join('、'):log?.last?('上次提交 '+log.last+subClock):folderName
    const fullSub=(lastInfo?.submittedAt&&typeof formatAuditTime==='function')
      ?' ('+formatAuditTime(lastInfo.submittedAt)+')':''
    $('recent').title=folderName+' · '+$('recent').textContent+fullSub
  }
  function startAt(index){
    blocked=index<0
    jobs.splice(0,jobs.length,...(blocked?[]:batch.slice(index).map(j=>{
      const info=typeof log?.shotInfo==='function'?log.shotInfo(j.name):null
      return {
        ...j,
        submittedAtMs:info?.submittedAt||null,
        submittedAt:info?.submittedAt?new Date(info.submittedAt).toISOString():null,
        acceptedAtMs:info?.acceptedAt||null,
        completedAtMs:info?.doneAt||null,
        auditId:info?.auditId||null
      }
    })))
    if($('start')) $('start').value=blocked?'':index===batch.length?'end':batch[index].name
    stopped=false
    markers()
    render()
  }
  function choices(){
    if(!$('resume')||!$('start')) return
    $('resume').hidden=false
    const options=[new Option('请选择','')]
    if(log?.pending?.length&&!log.changed) options.push(new Option('核对提交记录','verify'))
    const labelOf=j=>{
      if(!j.isInserted) return j.name
      const meta=[j.duration,j.files?.length?(j.files.length+'图'):''].filter(Boolean).join('·')
      return '⚡[插队] '+j.name+(meta?' ('+meta+')':'')
    }
    options.push(...batch.map(j=>new Option(labelOf(j),j.name)),new Option('已到末尾','end'))
    options[0].disabled=true
    options.at(-1).disabled=true
    $('start').replaceChildren(...options)
  }
  function describe(){
    if(log.changed) return '目录内容有变化，请核对后指定起点'
    if(log.pending.length) return '提交结果未知，请在下拉框核对或指定起点'
    if(!jobs.length) return '已到末尾 · 可选择镜头重新开始'
    const lastShot=log.accepted.at(-1)
    const lastInfo=lastShot&&typeof log.shotInfo==='function'?log.shotInfo(lastShot):null
    const lastClock=(lastInfo?.submittedAt&&typeof formatAuditTime==='function')
      ?' ('+formatAuditTime(lastInfo.submittedAt,{date:false})+')':''
    return folderName+' · 从 '+jobs[0].name+' 开始'+(lastShot?' · 上次已提交 '+lastShot+lastClock:'')
  }
  async function applyStartChoice(choice,agentOpts=null){
    if(active||clearing||watching.size||!log) throw Error('当前正忙或未加载目录')
    if(!choice||choice==='end') return false
    const actor=agentOpts?'agent':'user'
    active=importing=true
    render()
    try{
      if(choice==='verify'){
        for(const n of log.pending){
          const info=typeof log.shotInfo==='function'?log.shotInfo(n):null
          const hintTime=(info?.submittedAt&&typeof formatAuditTime==='function')
            ?'记录点击时间：'+formatAuditTime(info.submittedAt):''
          const ok=agentOpts
            ?agentOpts.markPendingAccepted!==false
            :await askConfirm({
              tone:'info',
              title:'核对镜头 '+n+' 提交状态',
              message:'请在即梦生成列表中核对是否已提交。确认后将标记为已提交；选择保留则会继续等待核对。',
              detail:hintTime,
              confirmText:'已提交',
              cancelText:'保留待核对'
            })
          if(ok){
            await log.update(n,'accepted')
            await audit?.markManualVerified(scope,folderName,n,true)
          }
        }
        choices()
        startAt(log.next())
        say(describe())
        recordLog('info','verify-pending',{next:currentShot()?.name||null,actor})
        return true
      }
      const index=batch.findIndex(j=>j.name===choice)
      if(index<0) throw Error('未找到镜头 '+choice)
      const pickedShot=batch[index]
      const onlyInsertedSwitch=!!pickedShot?.isInserted||jobs.every(j=>!j.sent)
      if(log.changed&&!pickedShot?.isInserted){
        if(!agentOpts&&!(await askConfirm({
          tone:'warn',
          title:'目录内容已变化',
          message:'是否清除旧的提交进度记录，并从「'+choice+'」重新开始队列？',
          confirmText:'清除并开始',
          cancelText:'取消'
        }))) return false
        await log.reset()
      }else if(!pickedShot?.isInserted){
        const unknown=log.pending
        if(unknown.length){
          if(!agentOpts&&!(await askConfirm({
            tone:'warn',
            title:'存在待核对提交记录',
            message:'确认从「'+choice+'」开始？该镜头之前的待核对镜头将记为已提交，其余镜头会重新排队。',
            detail:'待核对镜头：'+unknown.join('、'),
            confirmText:'确认切换起点',
            cancelText:'取消'
          }))) return false
          for(const n of unknown){
            const isAccepted=batch.findIndex(j=>j.name===n)<index
            await log.update(n,isAccepted?'accepted':'cancel')
            await audit?.markManualVerified(scope,folderName,n,isAccepted)
          }
        }else if(!agentOpts&&!onlyInsertedSwitch&&(index<log.next()||jobs.some(j=>j.written||j.sent))&&
          !(await askConfirm({
            tone:'warn',
            title:'从「'+choice+'」重新开始？',
            message:'此镜头之前可能已处理过，重新开始可能会重复生成。已提交任务仍会继续，输入框内容保持不变。',
            confirmText:'重新开始',
            cancelText:'取消'
          }))) return false
      }
      choices()
      startAt(index)
      say(pickedShot?.isInserted
        ?('已选中插队镜头：'+pickedShot.name+(pickedShot.duration?' · '+pickedShot.duration:'')+'（'+pickedShot.files.length+'图）· 点「一键填写」即可')
        :describe())
      recordLog('info','queue.select-start',{choice,index,actor},true)
      return true
    }finally{active=importing=false;render()}
  }
  if($('start')) $('start').onchange=async()=>{
    const choice=$('start').value
    const old=blocked?'':currentShot()?.name||'end'
    $('start').value=old
    try{await applyStartChoice(choice,null)}catch(e){say(e.message)}
  }
  async function importShots(name,scan,id,actor='user'){
    if(active||clearing||watching.size) return false
    importing=active=true
    render()
    say('正在读取 '+name)
    try{
      const {batch:items,issues}=await scan()
      if(!items.length) throw Error(issues[0]||'没有可用镜头')
      const progress=typeof openLog==='function'?await openLog(scope,name,items,id):{
        changed:false,pending:[],accepted:[],last:null,lastInfo:null,shotInfo:()=>null,next:()=>0,
        async reset(){},async begin(){},async stampSubmitted(){},async update(){}
      }
      await chrome.storage.local.set({
        [getLastKey()]:{name,id:id||null},
        ...(id?{'directory2:__global__':{name,id}}:{})
      })
      if(surface==='canvas'&&!items.some(x=>x.preStagedCanvasNode)){
        await clearPersistedCanvasQueue()
      }
      const liveRoute=detectJimengRoute()
      batch=items;folderId=id;folderName=name;log=progress
      cfg.pathname=location.pathname
      cfg.surface=liveRoute.surface
      cfg.projectId=liveRoute.projectId
      cfg.scope=liveRoute.scope
      cfg.route=location.pathname+location.search
      $('status').title=issues.join('\n')
      choices()
      startAt(log.next())
      say(describe()+(issues.length?' · 跳过 '+issues.length+' 个，悬停查看':''))
      recordLog('info','folder.import',{name,count:items.length,issues:issues.length,start:currentShot()?.name||null,actor},true)
      void reconcileAuditRecords('system')
      return true
    }catch(e){
      say(e.message)
      recordLog('error','import-failed',{name,error:e.message,actor},true)
      return false
    }finally{importing=active=false;render()}
  }
  async function restore(id,actor='system'){
    if(active||clearing||watching.size) return false
    if(surface==='canvas'&&!id){
      try{
        const cqKey=getCanvasQueueKey()
        const cqSt=await chrome.storage.local.get([cqKey])
        const savedCq=cqSt?.[cqKey]||null
        if(savedCq?.items?.length){
          const ok=await restoreCanvasQueue(savedCq,actor)
          if(ok) return true
        }
      }catch(e){
        recordLog('warn','canvas-queue-restore-failed',{error:e?.message||String(e),actor})
      }
    }
    if(typeof dirRequest!=='function') return false
    importing=active=true
    render()
    let usedGlobalFallback=false
    try{
      const st=await chrome.storage.local.get([getLastKey(),'directory2:__global__'])
      const scopedSaved=st[getLastKey()]||null
      const saved=scopedSaved||st['directory2:__global__']||null
      usedGlobalFallback=!id&&!scopedSaved&&!!st['directory2:__global__']
      const reqId=id||saved?.id||null
      if(saved||id) say('正在恢复目录…')
      const scan=await dirRequest('scan-directory',scope,reqId?{id:reqId}:{})
      if(!scan){
        if(!id&&saved&&!saved.id&&!(surface==='canvas'&&usedGlobalFallback)){
          say('请重新选择 '+saved.name+'，将按记录恢复')
        }else if(saved||id){
          say(surface==='canvas'?'画布模式 · 可新建节点、点「空白入队」或选择分集目录':'选择分集目录或单个镜头文件夹')
        }
        return false
      }
      if(scan.permission){
        if(surface==='canvas'&&usedGlobalFallback){
          say('画布模式 · 可新建节点、点「空白入队」或选择分集目录')
          return false
        }
        say('点击选择文件夹，重新授权 '+(scan.name||saved?.name||'上次目录'))
        return false
      }
      importing=active=false
      return await importShots(scan.name,()=>scan,scan.id,actor)
    }catch(e){
      if(surface==='canvas'&&usedGlobalFallback){
        say('画布模式 · 可新建节点、点「空白入队」或选择分集目录')
        return false
      }
      say('请重新选择目录 · '+e.message)
      recordLog('warn','restore-failed',{error:e.message,actor})
      return false
    }finally{importing=active=false;render()}
  }
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg.op!=='load-directory'||msg.scope!==scope||sender?.id!==chrome.runtime.id) return
    if(active||clearing||watching.size){reply(false);return}
    restore(msg.id,'user').then(ok=>reply(!!ok),()=>reply(false))
    return true
  })
  $('batch').onclick=async event=>{
    if(active||clearing||watching.size) return
    const useShift=!!event?.shiftKey
    if(jobs.some(j=>!j.done)&&!(await askConfirm({
      tone:'info',
      title:'重新选择或读取目录',
      message:'将重新读取目录并按提交进度定位起始镜头，当前已提交到云端的任务仍会继续。',
      confirmText:'继续选择',
      cancelText:'取消'
    }))) return
    if(useShift||typeof dirRequest!=='function') return $('folder').click()
    try{await dirRequest('pick-directory',scope)}
    catch(e){$('folder').click()}
  }
  $('batch').title='恢复上次目录或选择新目录。按住 Shift 点击可普通导入'
  $('folder').onchange=async()=>{
    const files=[...$('folder').files]
    $('folder').value=''
    if(files.length) await importShots(files[0].webkitRelativePath.split('/')[0],()=>scanFiles(files),null,'user')
  }
  const PRE_STAGED_CANVAS_SENTINEL='__PRE_STAGED_CANVAS_NODE__'
  function isPreStagedCanvasJob(j){
    return !!j&&(j.preStagedCanvasNode===true||j.source==='canvas-node'||String(j.prompt||'').trim()===PRE_STAGED_CANVAS_SENTINEL)
  }
  function resetFill(j){
    if(isPreStagedCanvasJob(j)){
      Object.assign(j,{preStagedCanvasNode:true,written:true,filled:true,prepared:true,transferred:0,
        readyAt:0,reviewImages:false,folded:false,effectivePrompt:null,mentionsBound:0,mentionDetails:null,plainAnchor:''})
      return
    }
    Object.assign(j,{written:false,filled:false,prepared:false,transferred:0,
      readyAt:0,reviewImages:false,folded:false,effectivePrompt:null,mentionsBound:0,mentionDetails:null,plainAnchor:''})
  }
  function cleanStep(draft,complete){
    const result=call('cleanup',{draft,complete})
    if(draft.cleared&&!draft.secondPass&&!draft.controller.signal.aborted&&
       (result==='skip'||result==='busy')) return 'again'
    return result
  }
  async function restartClear(draft,sleep){
    await sleep(draft?.manualClear?Math.min(1200,cfg.clearAgainMs):cfg.clearAgainMs)
    if(draft.controller.signal.aborted) return null
    try{
      const next=call('restartClear',draft)
      if(next&&draft?.manualClear) next.manualClear=true
      return next
    }
    finally{draft.controller.abort()}
  }
  async function clearEditor(actor='user'){
    if(!canClear()) return false
    clearing=true
    render()
    if(surface==='canvas'&&typeof canvasClearNodeMaterials==='function'){
      try{
        const current=currentShot()
        say('正在清空当前画布节点…')
        await canvasClearNodeMaterials(cfg,{clearText:true,allowGenerated:false,checkZeroCost:false},wait)
        if(current&&!current.sent) resetFill(current)
        say('画布节点提示词和参考素材已清空')
        recordLog('info','shot.clear',{shot:current?.name||null,surface:'canvas',actor},true)
        return true
      }catch(e){
        say(e.message)
        recordLog('error','clear-error',{error:e.message,surface:'canvas',actor},true)
        return false
      }finally{
        clearing=false
        render()
      }
    }
    let draft
    try{
      if(preset.autoZeroFix&&typeof expandGenerateComposer==='function'){
        await expandGenerateComposer(wait)
      }
      if((preset.autoZeroFix||preset.allowPaidFill)&&wrongCreationMode()&&typeof ensureGeneratePagePreset==='function'){
        const pre=await ensureGeneratePagePreset(cfg,preset,{forceApply:true,paidFillOnly:!!preset.allowPaidFill},wait)
        if(pre?.changes?.length) recordLog('info','preset.auto-adjusted',{changes:pre.changes,actor},true)
      }
      draft=call('beginClear')
      draft.manualClear=true
      const current=currentShot()
      if(current&&!current.sent) resetFill(current)
      say('正在检查参考图…')
      recordLog('info','clear-start',{shot:current?.name||null,actor})
      for(let i=0;i<72;i++){
        const result=cleanStep(draft,false)
        if(result==='again'){
          say('第一遍已清空，1.2 秒后复查残留素材…')
          draft=await restartClear(draft,wait)
          if(!draft){say('操作期间输入区有变化，已保留新内容');return false}
          if(draft.finishedImages){
            draft=null
            say('参考图已清空，已保留当前输入框内容')
            recordLog('info','shot.clear',{shot:current?.name||null,imagesOnly:true,actor},true)
            return true
          }
          say('正在复查并清理残留图片…')
          continue
        }
        if(result==='settle'){
          say(draft.emptyOnce?'正在最终确认参考区无残留…':'正在定位并清理参考图…')
          await wait(draft.manualClear?450:1000)
          continue
        }
        if(result==='done'||result==='blocked'){
          const br=await composerRefsViaBridge('inspect')
          if(br.ok&&br.count>0){
            if(br.mixed){say('含其他类型的素材，未批量移除');return false}
            say('检测到折叠栈仍有 '+br.count+' 张参考图，正在彻底清空…')
            const clr=await composerRefsViaBridge('clear')
            if(clr.ok&&clr.mixed){say('含其他类型的素材，未批量移除');return false}
            if(clr.ok&&clr.remaining===0){
              await wait(250)
              say('提示词和参考图已全部清空（已核验 0 张残留）')
              recordLog('info','shot.clear',{shot:current?.name||null,usedBulk:true,clearedViaBridge:clr.cleared,actor},true)
              return true
            }
            if(clr.ok&&clr.remaining>0){
              say('仍有 '+clr.remaining+' 张参考图未能清空，请核对参考区')
              return false
            }
          }
          if(result==='done'){
            say(draft.usedBulk?'已用「清空全部素材」清空，复查完成':'提示词和参考图已清空')
            recordLog('info','shot.clear',{shot:current?.name||null,usedBulk:!!draft.usedBulk,actor},true)
            return true
          }
          say(draft.remaining>0?'仍有 '+draft.remaining+' 份素材，请核对参考区':'无法确认清空，请展开参考区核对')
          return false
        }
        if(result==='mixed'){say('含其他类型的素材，未批量移除');return false}
        if(result==='more'&&draft.activity) say(draft.activity)
        if(result==='busy'){say('检测到新上传，保留当前素材');return false}
        if(result!=='more'){say(draft.controller.signal.aborted?'检测到编辑操作，已停止清空':'输入区已变化，清空已停止，请核对');return false}
        await wait(500)
      }
      say('清空超时，请核对参考区')
      return false
    }catch(e){
      const isGuard=/0\s*积分/.test(e.message)
      say(e.message)
      recordLog('error',isGuard?'guard.blocked':'clear-error',{error:e.message,actor},true)
      return false
    }finally{
      draft?.controller.abort()
      clearing=false
      render()
    }
  }
  if($('clearOne')) $('clearOne').onclick=()=>clearEditor('user')

  // Background chrome.downloads orchestrator:
  // Always downloads through worker.js chrome.downloads.download() (NEVER in-page <a download>)
  // so Chrome's per-tab multiple-download blocker NEVER blocks the 2nd, 3rd, ... Nth download.
  let mediaReqSeq=0
  let downloadChain=Promise.resolve()
  const activeBgDownloadTimers=new Set()

  async function workerDownloadRequest(op,payload={}){
    let res,lastErr
    const delays=[250,500,1000,1800,2800]
    for(let attempt=0;attempt<delays.length;attempt++){
      try{
        res=await chrome.runtime.sendMessage({op,...payload})
        if(res) break
      }catch(e){
        lastErr=e
        if(!/Receiving end does not exist|message port closed|Could not establish connection/i.test(e?.message||'')) throw e
      }
      await wait(delays[attempt])
    }
    if(!res) throw Error(lastErr?.message||'扩展后台未响应下载请求')
    if(res.error){
      if(/未获得浏览器下载权限/.test(res.error)){downloadApiReady=false;render()}
      throw Error(res.error)
    }
    if(res.value===undefined) throw Error('扩展后台不支持下载接口，请在 chrome://extensions 重载扩展')
    return res.value
  }

  function resolveMediaViaBridge(req,timeoutMs=12000){
    const docEl=document.documentElement
    if(!docEl?.setAttribute||!document.addEventListener||!document.dispatchEvent){
      return Promise.resolve({ok:false,reason:'bridge-unavailable'})
    }
    const id=Date.now().toString(36)+'_'+ ++mediaReqSeq
    const resEvent='jingdui:media-resolve-res-'+id
    const resAttr='data-jingdui-media-res-'+id
    const reqAttr='data-jingdui-media-req-'+id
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
        try{finish(JSON.parse(raw))}
        catch{finish({ok:false,reason:'parse-error'})}
      }
      const timer=setTimeout(()=>finish({ok:false,reason:'timeout'}),timeoutMs)
      document.addEventListener(resEvent,onRes)
      try{
        docEl.setAttribute(reqAttr,JSON.stringify(req||{}))
        docEl.setAttribute('data-jingdui-media-req-id',id)
        document.dispatchEvent(new Event('jingdui:media-resolve-req'))
      }catch(e){
        finish({ok:false,error:e?.message||String(e)})
      }
    })
  }

  function reportBridgeBenefitOutcome(reportId,ok){
    if(!reportId) return
    const docEl=document.documentElement
    if(!docEl?.setAttribute||!document.dispatchEvent) return
    try{
      docEl.setAttribute('data-jingdui-media-report',JSON.stringify({reportId,ok:!!ok}))
      document.dispatchEvent(new Event('jingdui:media-report-req'))
    }catch{}
  }

  function extractPlainAnchor(promptText){
    const chunks=String(promptText||'')
      .replace(/[@＠][^\s，。；、（）()【】\[\]:："'“”]+/g,'\n')
      .split(/\r?\n/)
      .map(s=>s.replace(/[\s\u200b-\u200f\ufeff]/g,''))
      .filter(s=>s.length>=24)
      .sort((a,b)=>b.length-a.length)
    return chunks[0]?.slice(0,80)||''
  }

  function canvasStateViaBridge(nodeId=null){
    const docEl=document.documentElement
    if(!docEl?.setAttribute||!document.dispatchEvent) return {ok:false,reason:'bridge-unavailable'}
    const id='cs_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6)
    const reqAttr='data-jingdui-canvas-state-req-'+id
    const resAttr='data-jingdui-canvas-state-res-'+id
    try{
      docEl.setAttribute(reqAttr,JSON.stringify({nodeId:nodeId||null}))
      docEl.setAttribute('data-jingdui-canvas-state-req-id',id)
      document.dispatchEvent(new Event('jingdui:canvas-state-req'))
      const raw=docEl.getAttribute(resAttr)
      docEl.removeAttribute(resAttr)
      docEl.removeAttribute(reqAttr)
      docEl.removeAttribute('data-jingdui-canvas-state-req-id')
      if(!raw) return {ok:false,reason:'bridge-no-response'}
      return JSON.parse(raw)
    }catch(e){
      try{docEl.removeAttribute(resAttr);docEl.removeAttribute(reqAttr);docEl.removeAttribute('data-jingdui-canvas-state-req-id')}catch{}
      return {ok:false,error:e?.message||String(e)}
    }
  }

  function composerRefsViaBridge(op='inspect',extra={},timeoutMs=4000){
    const docEl=document.documentElement
    if(!docEl?.setAttribute||!document.addEventListener||!document.dispatchEvent){
      return Promise.resolve({ok:false,reason:'bridge-unavailable'})
    }
    const id=Date.now().toString(36)+'_'+ ++mediaReqSeq
    const resEvent='jingdui:refs-res-'+id
    const resAttr='data-jingdui-refs-res-'+id
    const reqAttr='data-jingdui-refs-req-'+id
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
        try{finish(JSON.parse(raw))}
        catch{finish({ok:false,reason:'parse-error'})}
      }
      const timer=setTimeout(()=>finish({ok:false,reason:'timeout'}),timeoutMs)
      document.addEventListener(resEvent,onRes)
      try{
        docEl.setAttribute(reqAttr,JSON.stringify({op,...(extra&&typeof extra==='object'?extra:{})}))
        docEl.setAttribute('data-jingdui-refs-req-id',id)
        document.dispatchEvent(new Event('jingdui:refs-req'))
      }catch(e){
        finish({ok:false,error:e?.message||String(e)})
      }
    })
  }

  async function writeShotPrompt(j,curSurface,curPreset,sleepFn){
    const waitStep=sleepFn||wait
    const rawPrompt=String(j.prompt||'')
    if(isPreStagedCanvasJob(j)||rawPrompt.trim()===PRE_STAGED_CANVAS_SENTINEL){
      throw Error((j?.name||'画布节点')+' 为画布预建节点，已阻止用内部占位词覆盖原有提示词')
    }
    const wantRich=curPreset?.autoBindMentions!==false&&cfg.jimeng!==false&&
      ((j.files?.length||0)>0||!!j.keepExistingRefs)&&/[@＠]/.test(rawPrompt)
    j.mentionsBound=0
    j.mentionDetails=null
    j.plainAnchor=extractPlainAnchor(rawPrompt)
    if(wantRich){
      // Ensure 0-credit check still runs before writing prompt (respects cfg.skipZeroCost in paid-fill mode)
      if(curSurface==='generate') call('write','')
      const maxAttempts=curSurface==='canvas'?12:2
      let rich=null
      for(let attempt=0;attempt<maxAttempts;attempt++){
        rich=await composerRefsViaBridge('writePrompt',{
          prompt:rawPrompt,
          fileNames:(j.files||[]).map(f=>f.name).filter(Boolean),
          surface:curSurface,
          mediaType:j.mediaType||curPreset?.mediaType||cfg.mediaType||'video'
        },6000)
        if(rich?.ok&&rich.boundCount>0) break
        if(rich?.reason==='materials-uploading'||(curSurface==='canvas'&&rich?.reason==='no-resources')){
          await waitStep(350)
          continue
        }
        break
      }
      if(rich?.ok&&rich.boundCount>0){
        await waitStep(250)
        const liveText=call('draft')
        if(liveText&&typeof liveText==='string'){
          j.effectivePrompt=liveText
          j.mentionsBound=rich.boundCount
          j.mentionDetails=rich.boundDetails||null
          if(rich.longestStatic&&rich.longestStatic.length>=24) j.plainAnchor=rich.longestStatic
          recordLog('info','shot.mentions-bound',{
            shot:j.name,
            surface:curSurface,
            chipType:rich.chipType||null,
            boundCount:rich.boundCount,
            details:rich.boundDetails||[]
          },true)
          return liveText
        }
      }
    }
    call('write',rawPrompt)
    j.effectivePrompt=rawPrompt
    return rawPrompt
  }

  function sanitizeFilenameSeg(raw,fallback='shot',maxLen=56){
    let s=String(raw??'')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')
      .replace(/\s+/g,'_')
      .replace(/^\.+|\.+$/g,'')
      .replace(/^_+|_+$/g,'')
    if(!s||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s=fallback
    return s.slice(0,maxLen)||fallback
  }

  function buildShotDownloadPaths(shotName,epFolder,ext,index=0,total=1){
    const cleanExt=String(ext||'mp4').replace(/[^a-z0-9]/gi,'').toLowerCase()||'mp4'
    const safeShot=sanitizeFilenameSeg(shotName,'shot',60)
    const safeFolder=epFolder?sanitizeFilenameSeg(epFolder,'',50):''
    const suffix=total>1?('_'+String(index+1).padStart(2,'0')):''
    const now=new Date()
    const stamp=now.getFullYear()+
      String(now.getMonth()+1).padStart(2,'0')+
      String(now.getDate()).padStart(2,'0')+'_'+
      String(now.getHours()).padStart(2,'0')+
      String(now.getMinutes()).padStart(2,'0')+
      String(now.getSeconds()).padStart(2,'0')
    const baseName=(!safeFolder||safeShot==='Manual')?(safeShot+'_'+stamp+suffix+'.'+cleanExt):(safeShot+suffix+'.'+cleanExt)
    const filename=safeFolder?('镜队/'+safeFolder+'/'+baseName):('镜队/'+baseName)
    const asciiShot=safeShot.replace(/[^\w-]/g,'').slice(0,24)||'shot'
    const fallbackFilename='jingdui/'+asciiShot+'_'+stamp+suffix+'.'+cleanExt
    return {filename,fallbackFilename,baseName}
  }

  function trackBackgroundDownload(downloadId,meta){
    if(typeof downloadId!=='number'||tornDown) return
    let ticks=0
    const poll=()=>{
      if(tornDown||++ticks>120) return
      const tid=setTimeout(async()=>{
        activeBgDownloadTimers.delete(tid)
        if(tornDown) return
        try{
          const st=await workerDownloadRequest('download-status',{downloadId})
          if(st.state==='complete'){
            reportBridgeBenefitOutcome(meta.reportId,true)
            if(meta.job){
              meta.job.downloadStatus='done'
              meta.job.downloadFilename=st.filename||meta.filename
              meta.job.downloadError=null
            }
            if(audit){
              await audit.markDownload(meta.auditId,{
                status:'done',
                scope,
                surface,
                folderName:meta.folderName,
                shot:meta.shot,
                filename:st.filename||meta.filename,
                downloadId,
                source:meta.source,
                watermarkFree:meta.watermarkFree,
                count:meta.count,
                attempts:meta.attempts,
                trigger:meta.trigger
              })
            }
            render()
            return
          }
          if(st.state==='interrupted'){
            reportBridgeBenefitOutcome(meta.reportId,false)
            if(meta.job){
              meta.job.downloadStatus='failed'
              meta.job.downloadError=st.error||'INTERRUPTED'
            }
            if(audit){
              await audit.markDownload(meta.auditId,{
                status:'failed',
                scope,
                surface,
                folderName:meta.folderName,
                shot:meta.shot,
                downloadId,
                source:meta.source,
                error:st.error||'下载中断',
                attempts:meta.attempts,
                trigger:meta.trigger
              })
            }
            render()
            return
          }
          poll()
        }catch{}
      },2500)
      activeBgDownloadTimers.add(tid)
    }
    poll()
  }

  async function downloadSingleMediaItem(item,names,opts={},meta={}){
    const initialWaitMs=opts.initialWaitMs??15000
    const pollIntervalMs=opts.pollIntervalMs??1500
    const maxWaitMs=opts.maxWaitMs??45000
    let res=await workerDownloadRequest('download-media',{
      url:item.url,
      filename:names.filename,
      fallbackFilename:names.fallbackFilename,
      baseName:names.baseName,
      scope,
      shot:meta.shot||null,
      folderName:meta.folderName||null,
      mediaType:meta.mediaType||'video',
      useSaveDir:opts.useSaveDir!==false,
      waitMs:initialWaitMs
    })
    if(res?.saveDirFallbackReason==='permission-required'||res?.saveDirFallbackReason==='permission-check-failed'){
      if(saveDirState.bound&&saveDirState.permission){
        saveDirState.permission=false
        renderPresetUI(active||clearing||watching.size>0)
      }
    }
    const startedAt=Date.now()
    while(res.state==='in_progress'&&typeof res.downloadId==='number'&&Date.now()-startedAt<maxWaitMs&&!tornDown){
      await wait(pollIntervalMs)
      res=await workerDownloadRequest('download-status',{downloadId:res.downloadId})
    }
    if(res.state==='complete'){
      reportBridgeBenefitOutcome(item.reportId,true)
      return {
        ok:true,
        state:'complete',
        downloadId:res.downloadId,
        savedToProject:!!res.savedToProject,
        saveDirFallbackReason:res.saveDirFallbackReason||null,
        filename:res.filename||names.filename,
        fileSize:res.fileSize,
        error:null
      }
    }
    if(res.state==='in_progress'){
      return {
        ok:true,
        state:'in_progress',
        downloadId:res.downloadId,
        savedToProject:false,
        saveDirFallbackReason:res.saveDirFallbackReason||null,
        filename:res.filename||names.filename,
        fileSize:res.fileSize,
        error:null,
        reportId:item.reportId||null
      }
    }
    reportBridgeBenefitOutcome(item.reportId,false)
    return {
      ok:false,
      state:res.state||'interrupted',
      downloadId:res.downloadId??null,
      savedToProject:false,
      filename:res.filename||names.filename,
      error:res.error||'下载中断'
    }
  }

  function downloadShotMedia(target,opts={}){
    const runTask=async()=>{
      const shot=target?.shot||'Manual'
      const epFolder=target?.folderName??(folderName||null)
      const mediaType=target?.mediaType||preset?.mediaType||'video'
      const auditId=target?.auditId||null
      const matchedJob=target?.job||jobs.find(x=>(auditId&&x.auditId===auditId)||x.name===shot)||null
      const trigger=opts.trigger||'auto'
      const maxAttempts=Math.max(1,Math.min(4,Number(opts.maxAttempts)||3))
      const retryDelays=opts.retryDelays||[1200,2500]
      let lastError='未能定位可下载媒体地址'
      let usedSource=null
      let usedWatermarkFree=null

      if(matchedJob){matchedJob.downloadStatus='downloading';matchedJob.downloadError=null}
      if(audit&&auditId){
        await audit.markDownload(auditId,{status:'downloading',scope,surface,folderName:epFolder,shot,trigger})
      }
      render()

      for(let attempt=1;attempt<=maxAttempts;attempt++){
        try{
          const mediaQuery={
            mediaId:target?.matchedVideo||target?.videoKey||null,
            recordKey:target?.recordKey||null,
            nodeId:target?.nodeId||null,
            prompt:target?.prompt||'',
            plainAnchor:target?.plainAnchor||extractPlainAnchor(target?.prompt||''),
            old:target?.old||[],
            oldKeys:target?.oldKeys||[],
            mediaType
          }
          let domInfo=page('mediaInfo',cfg,mediaQuery)
          if(domInfo?.error) domInfo={surface,items:[],recordKey:target?.recordKey||null,nodeId:target?.nodeId||null}
          if(!domInfo?.items?.length&&surface==='generate'&&!domInfo?.recordKey){
            page('scrollFeedBottom',cfg)
            await wait(opts.domSettleMs??500)
            domInfo=page('mediaInfo',cfg,mediaQuery)
            if(domInfo?.error) domInfo={surface,items:[]}
          }
          const resolvedRecordKey=domInfo?.recordKey||target?.recordKey||null
          const resolvedNodeId=domInfo?.nodeId||target?.nodeId||null
          const domItems=Array.isArray(domInfo?.items)?domInfo.items:[]
          let bridgeItems=[]
          const tryBridge=attempt<maxAttempts||!domItems.length
          if(tryBridge&&(resolvedRecordKey||resolvedNodeId)){
            const br=await resolveMediaViaBridge({
              surface:domInfo?.surface||surface,
              recordKey:resolvedRecordKey,
              nodeId:resolvedNodeId,
              mediaType:domInfo?.mediaType||mediaType
            },opts.bridgeTimeoutMs??12000)
            if(br?.ok&&Array.isArray(br.items)&&br.items.length){
              bridgeItems=br.items
            }
          }
          // Prefer official watermark-free URL from Jimeng's work_detail; fall back to DOM URL on last attempt or if bridge unavailable
          let chosen=bridgeItems.length?bridgeItems:domItems
          if(attempt===maxAttempts&&bridgeItems.length&&domItems.length&&lastError&&domItems[0].url!==bridgeItems[0].url){
            chosen=domItems
          }
          if(!chosen.length){
            throw Error('页面未定位到已生成的媒体地址（卡片可能已滚出当前列表）')
          }

          const savedFiles=[]
          let anyInProgress=false
          let anySavedToProject=false
          let firstDownloadId=null
          usedSource=chosen[0].source||null
          usedWatermarkFree=typeof chosen[0].watermarkFree==='boolean'?chosen[0].watermarkFree:null

          for(let idx=0;idx<chosen.length;idx++){
            const item=chosen[idx]
            const names=buildShotDownloadPaths(shot,epFolder,item.format||(mediaType==='image'?'png':'mp4'),idx,chosen.length)
            const single=await downloadSingleMediaItem(item,names,opts,{shot,folderName:epFolder,mediaType})
            if(!single.ok){
              const errCode=single.error||'下载中断'
              if(errCode==='USER_CANCELED'){
                const cancelErr=Error('用户取消了浏览器下载')
                cancelErr._noRetry=true
                throw cancelErr
              }
              throw Error('浏览器下载未完成（'+errCode+'）')
            }
            if(single.savedToProject) anySavedToProject=true
            if(firstDownloadId==null) firstDownloadId=single.downloadId
            savedFiles.push(single.filename||names.filename)
            if(single.state==='in_progress'){
              anyInProgress=true
              trackBackgroundDownload(single.downloadId,{
                job:matchedJob,
                auditId,
                folderName:epFolder,
                shot,
                filename:single.filename||names.filename,
                source:usedSource,
                watermarkFree:usedWatermarkFree,
                count:chosen.length,
                attempts:attempt,
                trigger,
                reportId:single.reportId
              })
            }
          }

          const displayPath=savedFiles.length===1?savedFiles[0]:(savedFiles[0]+' 等 '+savedFiles.length+' 个文件')
          if(matchedJob){
            matchedJob.downloadStatus=anyInProgress?'downloading':'done'
            matchedJob.downloadFilename=displayPath
            matchedJob.downloadSavedToProject=anySavedToProject
            matchedJob.downloadError=null
          }
          if(audit&&!anyInProgress){
            await audit.markDownload(auditId,{
              status:'done',
              scope,
              surface,
              folderName:epFolder,
              shot,
              filename:displayPath,
              downloadId:firstDownloadId,
              savedToProject:anySavedToProject,
              source:usedSource,
              watermarkFree:usedWatermarkFree,
              count:savedFiles.length,
              attempts:attempt,
              trigger
            })
          }
          recordLog('info','download-ok',{
            shot,
            filename:displayPath,
            downloadId:firstDownloadId,
            savedToProject:anySavedToProject,
            source:usedSource,
            watermarkFree:usedWatermarkFree,
            attempts:attempt,
            inProgress:anyInProgress
          })
          render()
          return {
            ok:true,
            shot,
            files:savedFiles,
            filename:displayPath,
            downloadId:firstDownloadId,
            savedToProject:anySavedToProject,
            source:usedSource,
            watermarkFree:usedWatermarkFree,
            attempts:attempt,
            inProgress:anyInProgress
          }
        }catch(err){
          lastError=err?.message||String(err)
          recordLog('warn','download-attempt-failed',{shot,attempt,maxAttempts,error:lastError})
          if(err?._noRetry||/未获得浏览器下载权限|不受信任/.test(lastError)||attempt>=maxAttempts){
            break
          }
          await wait(retryDelays[attempt-1]??2000)
        }
      }

      if(matchedJob){
        matchedJob.downloadStatus='failed'
        matchedJob.downloadError=lastError
      }
      if(audit){
        await audit.markDownload(auditId,{
          status:'failed',
          scope,
          surface,
          folderName:epFolder,
          shot,
          source:usedSource,
          error:lastError,
          attempts:maxAttempts,
          trigger
        })
      }
      recordLog('error','download-failed',{shot,error:lastError,trigger})
      render()
      if(!opts.nonFatal) throw Error(shot+' 自动下载失败：'+lastError)
      return {ok:false,shot,error:lastError}
    }
    const chained=downloadChain.then(runTask,runTask)
    downloadChain=chained.catch(()=>{})
    return chained
  }

  async function downloadAuditRecord(targetOrId,actor='user'){
    let rec=null
    let targetObj=typeof targetOrId==='object'&&targetOrId?targetOrId:null
    const key=typeof targetOrId==='string'?targetOrId:(targetObj?.id||targetObj?.target||targetObj?.shot||null)
    if(audit&&key){
      const allGens=audit.getState().generations
      rec=allGens.find(g=>g.id===key)||
        [...allGens].reverse().find(g=>g.shot===key&&g.scope===scope)||
        [...allGens].reverse().find(g=>g.shot===key)||null
    }
    const shotName=targetObj?.shot||rec?.shot||key||'Manual'
    const bItem=batch.find(b=>b.name===shotName)||jobs.find(j=>j.name===shotName)||null
    const videoKey=targetObj?.matchedVideo||targetObj?.videoKey||rec?.videoKey||bItem?.matchedVideo||null
    const recordKey=targetObj?.recordKey||(videoKey&&!/^https?:\/\//i.test(videoKey)&&videoKey.includes(':')?videoKey.split(':')[0]:null)
    const nodeId=targetObj?.nodeId||rec?.nodeId||bItem?.nodeId||null
    const mediaType=targetObj?.mediaType||(rec?.refMode==='图片生成'?'image':preset?.mediaType||'video')
    const epFolder=targetObj?.folderName??rec?.folderName??(folderName||null)
    if(!active) say('正在下载 '+shotName+' …')
    const res=await downloadShotMedia({
      shot:shotName,
      auditId:rec?.id||targetObj?.auditId||null,
      matchedVideo:videoKey,
      recordKey,
      nodeId,
      prompt:targetObj?.prompt||bItem?.submittedPrompt||bItem?.prompt||'',
      mediaType,
      folderName:epFolder
    },{trigger:actor==='agent'?'agent-manual':'user-manual',nonFatal:actor==='user'})
    if(!active){
      say(res.ok?(shotName+' 已下载 ✓（'+res.filename+'）'):(shotName+' 下载失败：'+res.error))
    }
    return res
  }

  async function retryFailedDownloads(opts={},actor='user'){
    if(!audit) throw Error('审计模块未加载')
    if(auditBatchDownloading) throw Error('正在批量补下失败成片，请稍候')
    const filterScope=opts.allScopes?null:(opts.scope||scope)
    const allGens=audit.getState().generations
    const rawTargets=allGens.filter(g=>{
      if(filterScope&&g.scope!==filterScope) return false
      if(g.status!=='done') return false
      if(g.downloadStatus==='failed') return true
      if(opts.includeNotDownloaded===true&&!g.downloadStatus) return true
      return false
    })
    const seenKey=new Set()
    const targets=[]
    for(const g of rawTargets){
      const dedupKey=opts.allRecords===true
        ?g.id
        :(g.nodeId?('node:'+g.nodeId):(g.videoKey?('vk:'+g.videoKey):g.id))
      if(seenKey.has(dedupKey)) continue
      seenKey.add(dedupKey)
      targets.push(g)
    }
    if(!targets.length){
      if(!active&&actor==='user') say('当前没有下载失败的已出片记录')
      return {ok:true,total:0,succeeded:0,failed:0,results:[]}
    }
    auditBatchDownloading=true
    renderAudit()
    const results=[]
    let succeeded=0,failed=0
    try{
      for(let i=0;i<targets.length;i++){
        const g=targets[i]
        if(!active) say('正在补下失败成片（'+(i+1)+'/'+targets.length+'）：'+(g.shot||g.id)+'…')
        try{
          const r=await downloadAuditRecord(g.id,actor)
          results.push({id:g.id,shot:g.shot,nodeId:g.nodeId||null,...r})
          if(r?.ok) succeeded++
          else failed++
        }catch(e){
          failed++
          results.push({id:g.id,shot:g.shot,nodeId:g.nodeId||null,ok:false,error:e?.message||String(e)})
        }
      }
      recordLog('info','audit.batch-retry-downloads',{total:targets.length,succeeded,failed,actor},true)
      if(!active){
        say('补下完成：成功 '+succeeded+'/'+targets.length+(failed?('（仍失败 '+failed+'）'):' ✓'))
      }
      return {ok:failed===0,total:targets.length,succeeded,failed,results}
    }finally{
      auditBatchDownloading=false
      renderAudit()
    }
  }

  async function processJob(j,mode='auto',gesture,actor='user'){
    if(mode==='watch'&&!j.sent) throw Error('没有已提交任务')
    const auditRef=typeof audit!=='undefined'?audit:null
    const epName=typeof folderName!=='undefined'?(folderName||null):null
    const curScope=typeof scope!=='undefined'?scope:'default'
    const curFolderId=typeof folderId!=='undefined'?folderId:null
    const curPreset=typeof preset!=='undefined'?preset:(cfg.preset||null)
    const curSessionId=typeof SESSION_ID!=='undefined'?SESSION_ID:null
    const isCanvas=cfg.surface==='canvas'&&typeof canvasPrepareNode==='function'
    const curSurface=isCanvas?'canvas':'generate'
    const fmtTime=typeof formatAuditTime==='function'?formatAuditTime:(()=>'')
    const fmtDur=typeof formatAuditDuration==='function'?formatAuditDuration:(ms=>Math.round(ms/1000)+'s')
    const digestFn=typeof shortPromptDigest==='function'?shortPromptDigest:(()=>'')
    const isoOf=ms=>typeof Date==='function'?new Date(ms).toISOString():String(ms)
    const trigger=(actor==='agent'?'agent-':'user-')+(mode==='send'?'send':'auto')

    if(mode!=='watch'){
      cfg.expected=j.files.length
      cfg.transferred=mode==='fill'?0:j.transferred||0
    }
    const hardDeadline=Date.now()+(cfg.maxTimeout||Math.max(cfg.timeout*24,1440))*60000
    let deadline=Date.now()+cfg.timeout*60000
    function extendWhileOccupied(){
      deadline=Math.min(hardDeadline,Math.max(deadline,Date.now()+35*60000))
    }
    function check(){
      if(stopped) throw Error('已暂停，网站已收到的任务仍会继续')
      if(Date.now()>deadline) throw Object.assign(Error('已超时，请核对网页后继续'),{timedOut:true})
    }
    function isCanvasBusyNow(){
      if(call('occupied')) return true
      if(isCanvas&&typeof canvasStateViaBridge==='function'){
        const br=canvasStateViaBridge(null)
        if(br?.ok&&br.globalRunningCount>0) return true
      }
      return false
    }
    async function sleep(ms){
      const end=Date.now()+ms
      while(Date.now()<end){
        check()
        const beforeWait=Date.now()
        const stepMs=Math.min(400,Math.max(0,end-beforeWait))
        await wait(stepMs)
        const jumped=Date.now()-beforeWait-stepMs
        if(jumped>15000){
          deadline=Math.min(hardDeadline,Math.max(deadline,Date.now()+10*60000))
          recordLog('info','system.sleep-resumed',{shot:j.name,sleptMs:jumped,sleptText:fmtDur(jumped)},true)
        }
      }
      check()
    }
    function state(s){j.state=s;render();if(mode!=='watch'||!active) say(j.name+' · '+s)}
    if(!j.sent){
      j.prepStartedAtMs=j.prepStartedAtMs||Date.now()
      const isPaidFill=mode==='fill'&&!!(j.allowPaidFill||curPreset?.allowPaidFill)
      const shotDuration=j.duration||null
      const shotRatio=j.ratio||null
      const shotMediaType=j.mediaType||null
      const shotRefMode=j.refModeOverride||null
      const keepExistingRefs=mode==='fill'&&j.files.length===0&&!!j.keepExistingRefs
      const prevSkipZero=cfg.skipZeroCost
      if(isPaidFill) cfg.skipZeroCost=true
      try{
        if(mode==='send'&&log?.pending.length&&log.pending.some(name=>!jobs.some(k=>k.name===name&&k.sent&&k.old))){
          throw Error('存在未确认提交，请重新读取目录核对')
        }
        if(mode==='send'&&!gesture) throw Error('缺少直接提交凭证')
        if(cfg.jimeng!==false&&j.files.length>12) throw Error(j.name+' 超过即梦 12 个参考素材上限')
        const preStagedSentinel='__PRE_STAGED_CANVAS_NODE__'
        const preStaged=typeof isPreStagedCanvasJob==='function'
          ?isPreStagedCanvasJob(j)
          :(!!j&&(j.preStagedCanvasNode===true||j.source==='canvas-node'||String(j.prompt||'').trim()===preStagedSentinel))
        if(preStaged){
          j.preStagedCanvasNode=true
          j.prepared=true
          j.filled=true
          j.written=true
          if(!isCanvas) throw Error(j.name+' 为画布预建节点，只能在即梦画布页面执行')
        }
        if(mode==='fill'&&!preStaged) resetFill(j)
        if(mode!=='send'&&!j.filled&&!preStaged){
          if(isCanvas){
            while(mode==='auto'&&isCanvasBusyNow()){
              extendWhileOccupied()
              state('等待即梦画布已有任务结束')
              await sleep(3000)
            }
            check()
            state(isPaidFill?'准备画布补镜节点（积分仅填）':'准备画布节点并校验 0 积分搭配')
            const usedNodeIds=new Set(jobs.filter(x=>x!==j&&x.nodeId).map(x=>x.nodeId))
            const prep=await canvasPrepareNode(cfg,{
              filesCount:j.files.length,
              canvasRefMode:shotRefMode||curPreset?.refMode||cfg.canvasRefMode||'auto',
              preset:curPreset,
              shotName:j.name,
              targetNodeId:j.nodeId||null,
              usedNodeIds,
              paidFillOnly:isPaidFill,
              duration:shotDuration,
              ratio:shotRatio,
              mediaType:shotMediaType
            },sleep)
            j.nodeId=prep.nodeId
            j.refMode=prep.refMode
            cfg.targetNodeId=j.nodeId
            if(j.name&&typeof canvasRenameNode==='function'){
              await canvasRenameNode(j.nodeId,j.name,sleep)
            }
            if(prep.presetChanges?.length){
              recordLog('info','preset.auto-adjusted',{shot:j.name,changes:prep.presetChanges,actor},true)
            }
            check()
            if(!j.prepared){
              state(j.files.length?'正在读取 '+j.files.length+' 张图':'准备画布输入区')
              const files=typeof getImages==='function'?await getImages(j,curScope,curFolderId,check):j.files
              check()
              if(!keepExistingRefs){
                await canvasClearNodeMaterials(cfg,{clearText:false,allowGenerated:false,checkZeroCost:!isPaidFill},sleep)
              }
              if(files.length){
                state(j.refMode==='首尾帧'
                  ?('正在上传首尾帧（'+(files.length===2?'首帧+尾帧':'首帧')+'）')
                  :('正在按序上传 '+files.length+' 张参考图'))
                check()
                cfg.transferred=j.transferred=await canvasUploadToNode(cfg,files,j.refMode,sleep)
                recordLog('info','uploaded',{shot:j.name,count:j.transferred,surface:'canvas',refMode:j.refMode,nodeId:j.nodeId})
              }else{
                cfg.transferred=j.transferred=0
              }
              delete j._prefetchedFiles
              j.prepared=true
              j.readyAt=Date.now()+(files.length?Math.min(cfg.delay,1.2)*1000:0)
            }
            await sleep(j.readyAt-Date.now())
            while(call('busy')) await sleep(600)
            check()
            state('填写画布节点提示词')
            const canvasWritten=typeof writeShotPrompt==='function'
              ?await writeShotPrompt(j,'canvas',curPreset,sleep)
              :(call('write',j.prompt),j.effectivePrompt=j.prompt)
            j.written=true
            await sleep(600)
            const review=call(mode==='fill'?'review':'inspect',canvasWritten)
            j.reviewImages=review?.verified===false
            j.folded=false
            check()
            j.filled=true
            recordLog('info',mode==='fill'?'shot.fill':'filled',{
              shot:j.name,filesCount:j.files.length,mentionsBound:j.mentionsBound||0,paidFill:isPaidFill,mode,surface:'canvas',refMode:j.refMode,nodeId:j.nodeId,actor
            },mode==='fill')
          }else{
            const presetOpts={
              filesCount:j.files.length,
              paidFillOnly:isPaidFill,
              duration:shotDuration,
              ratio:shotRatio,
              mediaType:shotMediaType,
              refMode:shotRefMode
            }
            if(cfg.jimeng!==false&&curPreset&&typeof ensureGeneratePagePreset==='function'){
              state(isPaidFill?'准备付费补镜参数':'核对并切换 0 积分搭配')
              const pre=await ensureGeneratePagePreset(cfg,curPreset,presetOpts,sleep)
              if(pre?.changes?.length){
                recordLog('info','preset.auto-adjusted',{shot:j.name,changes:pre.changes,actor},true)
              }
            }
            if(!isPaidFill) state('上传前核对 0 积分')
            while(mode==='auto'&&call('occupied')){
              extendWhileOccupied()
              state('等待即梦已有任务结束')
              await sleep(3000)
            }
            check()
            if(cfg.jimeng!==false){
              if(typeof expandGenerateComposer==='function') await expandGenerateComposer(sleep)
              if(!isPaidFill){
                if(curPreset&&typeof ensureGeneratePagePreset==='function'){
                  const pre2=await ensureGeneratePagePreset(cfg,curPreset,presetOpts,sleep)
                  if(pre2?.changes?.length){
                    recordLog('info','preset.auto-adjusted',{shot:j.name,changes:pre2.changes,actor},true)
                  }
                }
                if(typeof probeZeroCreditCombo==='function'){
                  let p=probeZeroCreditCombo('generate',shotMediaType||curPreset?.mediaType||'video')
                  for(let settleStep=0;settleStep<20&&!p.ok;settleStep++){
                    state('等待即梦 0 积分报价刷新就绪…')
                    await sleep(500)
                    if(typeof expandGenerateComposer==='function') await expandGenerateComposer(sleep)
                    if((settleStep===5||settleStep===12)&&curPreset?.autoZeroFix&&typeof ensureGeneratePagePreset==='function'){
                      const healed=await ensureGeneratePagePreset(cfg,curPreset,{...presetOpts,forceApply:true},sleep)
                      if(healed?.changes?.length){
                        recordLog('info','preset.auto-adjusted',{shot:j.name,changes:healed.changes,stage:'quote-settle',actor},true)
                      }
                    }
                    p=probeZeroCreditCombo('generate',shotMediaType||curPreset?.mediaType||'video')
                  }
                }
              }
            }
            for(let chkTry=0;;chkTry++){
              try{
                call('check',j.files.length)
                break
              }catch(chkErr){
                if(chkTry<3&&/输入栏已折叠/.test(chkErr.message)){
                  if(typeof expandGenerateComposer==='function') await expandGenerateComposer(sleep)
                  await sleep(500)
                  continue
                }
                throw chkErr
              }
            }
            if(!j.prepared){
              state(j.files.length?'正在读取 '+j.files.length+' 张图':'准备输入区')
              const files=typeof getImages==='function'?await getImages(j,curScope,curFolderId,check):j.files
              check()
              if(cfg.remove&&!keepExistingRefs){
                call('write','')
                // 1. Clear any Tiptap @mention chips & check real composer resources in Main World first
                if(cfg.jimeng!==false&&typeof composerRefsViaBridge==='function'){
                  await composerRefsViaBridge('clearPrompt',{surface:'generate',mediaType:shotMediaType||curPreset?.mediaType||cfg.mediaType||'video'})
                  const preRef=await composerRefsViaBridge('inspect')
                  if(preRef.ok&&preRef.mixed) throw Error('含其他类型的素材，请先核对输入区')
                  if(preRef.ok&&preRef.count>0){
                    state('正在清空残留的 '+preRef.count+' 张旧参考图…')
                    const clr=await composerRefsViaBridge('clear')
                    if(clr.ok&&clr.mixed) throw Error('含其他类型的素材，请先核对输入区')
                    await sleep(300)
                  }
                }
                // 2. Confirm & finish clearing via DOM layer (works even without bridge / handles animations)
                const step={removed:0}
                let emptyVerified=false
                for(let i=0;i<48;i++){
                  check()
                  const result=call('remove',step)
                  if(result==='empty'){
                    if(emptyVerified||(!step.removed&&!step.usedBulk)) break
                    emptyVerified=true
                    await sleep(350)
                    continue
                  }
                  emptyVerified=false
                  if(result==='mixed') throw Error('含其他类型的素材，请先核对输入区')
                  if(result==='blocked'){
                    if(cfg.jimeng!==false&&typeof composerRefsViaBridge==='function'&&!step.bridgeFallbackTried){
                      step.bridgeFallbackTried=true
                      const clr=await composerRefsViaBridge('clear')
                      if(clr.ok&&clr.mixed) throw Error('含其他类型的素材，请先核对输入区')
                      if(clr.ok&&clr.remaining===0){await sleep(300);continue}
                    }
                    throw Error('旧图未能清空，请检查参考区')
                  }
                  if(step.activity) state(step.activity)
                  if(i===47) throw Error('旧图未能清空，请检查参考区')
                  await sleep(450)
                }
                // 3. Hard zero-residue gate: NEVER upload next shot if any old reference image remains!
                if(cfg.jimeng!==false&&typeof composerRefsViaBridge==='function'){
                  let postRef=await composerRefsViaBridge('inspect')
                  for(let gTry=0;gTry<2&&postRef.ok&&postRef.count>0&&!postRef.mixed;gTry++){
                    await composerRefsViaBridge('clear')
                    await sleep(350)
                    postRef=await composerRefsViaBridge('inspect')
                  }
                  if(postRef.ok&&postRef.mixed) throw Error('含其他类型的素材，请先核对输入区')
                  if(postRef.ok&&postRef.count>0){
                    throw Error('输入区仍有 '+postRef.count+' 张旧参考图未清空，已暂停防止串图')
                  }
                }
              }
              if(files.length){
                state('正在上传 '+j.files.length+' 张图')
                check()
                cfg.transferred=j.transferred=call('upload',files)
                recordLog('info','uploaded',{shot:j.name,count:j.transferred})
              }else{
                cfg.transferred=j.transferred=0
              }
              delete j._prefetchedFiles
              j.prepared=true
              j.readyAt=Date.now()+(files.length?cfg.delay*1000:0)
            }
            await sleep(j.readyAt-Date.now())
            while(call('busy')) await sleep(1000)
            check()
            // Wait for uploaded references to settle & verify exact count BEFORE binding @ mentions!
            let bridgeCountVerified=false
            if(cfg.jimeng!==false&&j.files.length>0&&typeof composerRefsViaBridge==='function'){
              let refNow=await composerRefsViaBridge('inspect')
              for(let waitTry=0;waitTry<8&&refNow.ok&&(refNow.uploading>0||refNow.count<j.files.length);waitTry++){
                await sleep(500)
                refNow=await composerRefsViaBridge('inspect')
              }
              if(refNow.ok){
                if(refNow.count===j.files.length){
                  bridgeCountVerified=true
                }else if(mode!=='fill'){
                  throw Error('参考图数量异常：预期 '+j.files.length+' 张，输入区实际有 '+refNow.count+' 张（防止串图已暂停）')
                }
              }
            }
            state('填写提示词')
            const writtenPrompt=typeof writeShotPrompt==='function'
              ?await writeShotPrompt(j,'generate',curPreset,sleep)
              :(call('write',j.prompt),j.effectivePrompt=j.prompt)
            j.written=true
            await sleep(800)
            const review=call(mode==='fill'?'review':'inspect',writtenPrompt)
            j.reviewImages=bridgeCountVerified?false:(review?.verified===false)
            j.folded=review?.folded===true
            if(!bridgeCountVerified&&cfg.jimeng!==false&&j.files.length>0&&typeof composerRefsViaBridge==='function'){
              const refCheck=await composerRefsViaBridge('inspect')
              if(refCheck.ok&&refCheck.count!==j.files.length){
                if(mode==='fill'){j.reviewImages=true;j.folded=false}
                else throw Error('参考图数量异常：预期 '+j.files.length+' 张，输入区实际有 '+refCheck.count+' 张（防止串图已暂停）')
              }
            }
            check()
            j.filled=true
            recordLog('info',mode==='fill'?'shot.fill':'filled',{shot:j.name,filesCount:j.files.length,mentionsBound:j.mentionsBound||0,paidFill:isPaidFill,mode,folded:j.folded,actor},mode==='fill')
          }
        }
        if(mode==='fill'){
          if(preStaged){
            cfg.targetNodeId=j.nodeId||null
            const mType=shotMediaType||curPreset?.mediaType||'video'
            if(j.nodeId&&typeof canvasSelectNode==='function'){
              state('定位画布预建节点（保留原有提示词与参考图）')
              await canvasSelectNode(cfg,j.nodeId,{mediaType:mType,titleHint:j.name},sleep)
            }
            if(cfg.jimeng!==false&&curPreset&&typeof ensureCanvasFormPreset==='function'&&typeof getCanvasVideoForm==='function'){
              const openForm=getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
              if(openForm){
                const preSub=await ensureCanvasFormPreset(cfg,openForm,curPreset,{mediaType:mType,paidFillOnly:isPaidFill},sleep)
                if(preSub?.changes?.length){
                  recordLog('info','preset.auto-adjusted',{shot:j.name,changes:preSub.changes,stage:'fill',actor},true)
                }
              }
            }
            const liveDraft=call('draft')
            if(!liveDraft||typeof liveDraft!=='string'||!liveDraft.trim()){
              throw Error(j.name+' 节点提示词为空，请先通过 CLI 或画布填写')
            }
            if(liveDraft.includes(preStagedSentinel)){
              throw Error(j.name+' 检测到异常占位词 __PRE_STAGED_CANVAS_NODE__，请先修复该节点')
            }
            j.effectivePrompt=liveDraft
            state('画布预建节点已定位（保留原有提示词与参考图），未提交')
            return
          }
          const mentionNote=j.mentionsBound>0?('（已绑定 '+j.mentionsBound+' 个真实 @素材图'+(shotDuration?'，'+shotDuration:'')+'）'):(shotDuration?'（'+shotDuration+'）':'')
          const tailNote=isPaidFill?'，微调后直接点生成即可':'，未提交'
          if(isCanvas){
            state('画布节点（'+(j.refMode||'视频')+'）已填入 '+j.files.length+' 张图与提示词'+mentionNote+tailNote)
          }else{
            state(j.folded?'已传入 '+j.transferred+' 张图，参考区折叠，提示词已填写'+mentionNote+tailNote:
              j.reviewImages?'提示词已填写'+mentionNote+'，请人工核对 '+j.files.length+' 张图':
              (keepExistingRefs?'已保留原参考图，提示词已填写':j.files.length+' 张图，提示词已填写')+mentionNote+tailNote)
          }
          return
        }

        // Always verify & auto-switch composer options to a valid 0-credit combination right before submission
        if(isCanvas){
          if(mode==='auto'&&j.preStagedCanvasNode){
            while(isCanvasBusyNow()){
              extendWhileOccupied()
              state('等待即梦画布已有任务结束')
              await sleep(3000)
            }
            check()
          }
          cfg.targetNodeId=j.nodeId||null
          const mType=shotMediaType||curPreset?.mediaType||'video'
          if(j.nodeId&&typeof canvasSelectNode==='function'&&(j.preStagedCanvasNode||!(selectedCanvasVideoNode(mType)?.nodeId===j.nodeId&&getCanvasVideoForm(mType)))){
            state('定位画布节点并校验 0 积分搭配')
            await canvasSelectNode(cfg,j.nodeId,{mediaType:mType,titleHint:j.name},sleep)
          }else if(j.nodeId&&typeof selectCanvasNodeById==='function'&&typeof selectedCanvasVideoNode==='function'){
            const curSelNode=selectedCanvasVideoNode(mType)||selectedCanvasVideoNode('video')||selectedCanvasVideoNode('image')
            if(!curSelNode||curSelNode.nodeId!==j.nodeId){
              selectCanvasNodeById(j.nodeId,mType,j.name)
              await sleep(240)
            }
          }
          if(cfg.jimeng!==false&&curPreset&&typeof ensureCanvasFormPreset==='function'&&typeof getCanvasVideoForm==='function'){
            const openForm=getCanvasVideoForm(mType)||getCanvasVideoForm('video')||getCanvasVideoForm('image')
            if(openForm){
              const preSub=await ensureCanvasFormPreset(cfg,openForm,curPreset,{mediaType:mType},sleep)
              if(preSub?.changes?.length){
                recordLog('info','preset.auto-adjusted',{shot:j.name,changes:preSub.changes,stage:'before-submit',actor},true)
              }
            }
          }
          if(preStaged){
            const liveDraft=call('draft')
            if(!liveDraft||typeof liveDraft!=='string'||!liveDraft.trim()){
              throw Error(j.name+' 节点提示词为空，无法提交')
            }
            if(liveDraft.includes(preStagedSentinel)){
              throw Error(j.name+' 检测到异常占位词 __PRE_STAGED_CANVAS_NODE__，已阻止提交')
            }
            j.effectivePrompt=liveDraft
          }
        }else if(cfg.jimeng!==false&&curPreset&&typeof ensureGeneratePagePreset==='function'){
          const preSub=await ensureGeneratePagePreset(cfg,curPreset,{filesCount:j.files?.length||0,beforeSubmit:true},sleep)
          if(preSub?.changes?.length){
            recordLog('info','preset.auto-adjusted',{shot:j.name,changes:preSub.changes,stage:'before-submit',actor},true)
          }
        }

        const prompt=mode==='send'?call('draft'):(j.effectivePrompt||j.prompt)
        if(String(prompt||'').includes(preStagedSentinel)){
          throw Error((j.name||'画布节点')+' 检测到异常占位词 __PRE_STAGED_CANVAS_NODE__，已阻止提交')
        }
        if(mode==='send'&&[...watching].some(item=>item.submittedPrompt===prompt))
          throw Error('这条提示词已提交，请等待结果')
        state('核对生成条件')
        let quoteHealTries=0
        while(!j.sent){
          check()
          if(isCanvas) cfg.targetNodeId=j.nodeId||null
          if(cfg.jimeng!==false){
            let quoteReady=false
            try{
              quoteReady=!!call('quote',prompt,gesture)
            }catch(qErr){
              const recoverable=mode==='auto'&&quoteHealTries<8&&/输入栏已折叠|本次费用不是明确的 0 积分|未确认「0积分畅用」开启|参考图仍在处理中/.test(qErr.message)
              if(!recoverable) throw qErr
              quoteHealTries++
              state(/参考图仍在处理中/.test(qErr.message)?('参考素材加载中，等待就绪（'+quoteHealTries+'/8）…'):('正在等待 0 积分状态就绪（'+quoteHealTries+'/8）…'))
              if(!isCanvas&&typeof expandGenerateComposer==='function') await expandGenerateComposer(sleep)
              if(quoteHealTries===2&&curPreset?.autoZeroFix){
                if(isCanvas&&typeof ensureCanvasFormPreset==='function'&&typeof getCanvasVideoForm==='function'){
                  const openF=getCanvasVideoForm(curPreset.mediaType||'video')||getCanvasVideoForm('video')
                  if(openF) await ensureCanvasFormPreset(cfg,openF,curPreset,{},sleep)
                }else if(!isCanvas&&typeof ensureGeneratePagePreset==='function'){
                  await ensureGeneratePagePreset(cfg,curPreset,{filesCount:j.files?.length||0,beforeSubmit:true,forceApply:true},sleep)
                }
              }
              await sleep(1000)
              continue
            }
            if(!quoteReady){
              if(mode==='send') throw Error('生成按钮暂不可用，未提交')
              const isOcc=call('occupied')
              if(isOcc){
            extendWhileOccupied()
            if(!isCanvas&&!j.auditAccepted) await markShotAccepted()
          }
              state(isOcc?'等待即梦已有任务结束':'等待即梦生成按钮可用')
              await sleep(1000)
              continue
            }
            state('确认本次为 0 积分')
            await sleep(1500)
            let secondQuote=false
            try{
              secondQuote=!!call('quote',prompt,gesture)
            }catch(qErr2){
              if(mode==='auto'&&quoteHealTries<8&&/输入栏已折叠|本次费用不是明确的 0 积分|未确认「0积分畅用」开启|参考图仍在处理中/.test(qErr2.message)){
                quoteHealTries++
                if(!isCanvas&&typeof expandGenerateComposer==='function') await expandGenerateComposer(sleep)
                await sleep(800)
                continue
              }
              throw qErr2
            }
            if(!secondQuote){
              if(mode==='send') throw Error('页面状态变化，未提交')
              continue
            }
            await sleep(1500)
          }
          check()
          const intentAtMs=Date.now()
          if(auditRef){
            const rec=await auditRef.beginGeneration({
              sessionId:curSessionId,
              scope:curScope,
              surface:curSurface,
              refMode:j.refMode||(curPreset?.mediaType==='image'?'图片生成':null),
              nodeId:j.nodeId||null,
              folderName:epName,
              shot:j.name,
              trigger,
              zeroCostVerified:cfg.jimeng!==false,
              filesCount:j.files?.length||0,
              fileNames:(j.files||[]).map(f=>f.name).filter(Boolean),
              promptLength:(prompt||'').length,
              promptDigest:digestFn(prompt),
              prepStartedAtMs:j.prepStartedAtMs||intentAtMs,
              intentAtMs
            })
            j.auditId=rec.id
          }
          const tracked=log&&jobs.includes(j)
          if(tracked) await log.begin(j,{intentAt:intentAtMs,auditId:j.auditId})
          if(stopped){
            if(tracked) await log.update(j.name,'cancel',j.ticket)
            if(auditRef&&j.auditId){await auditRef.cancelIntent(j.auditId);j.auditId=null}
            check()
          }
          j.sent=true
          j.submittedPrompt=prompt
          if(isCanvas&&typeof canvasStateViaBridge==='function'){
            const preBr=canvasStateViaBridge(j.nodeId||cfg.targetNodeId||null)
            j.oldResourceId=preBr?.ok?(preBr.resourceId||null):null
          }
          try{
            const result=call('submit',prompt,gesture)
            if(result===false){
              j.sent=false
              if(tracked) await log.update(j.name,'cancel',j.ticket)
              if(auditRef&&j.auditId){await auditRef.cancelIntent(j.auditId);j.auditId=null}
              if(mode==='send') throw Error('页面状态变化，未提交')
              await sleep(1000)
            }else{
              const clickedAt=result.clickedAt||Date.now()
              j.old=result.old
              j.oldKeys=result.oldKeys||[]
              j.draft=result.draft
              j.submittedAtMs=clickedAt
              j.submittedAt=isoOf(clickedAt)
              j.model=result.model||null
              if(result.nodeId) j.nodeId=result.nodeId
              if(result.refMode) j.refMode=result.refMode
              if(typeof result.oldReady==='number') j.oldReady=result.oldReady
              if(typeof result.oldFailed==='number') j.oldFailed=result.oldFailed
              j.trigger=trigger
              if(tracked&&typeof log.stampSubmitted==='function'){
                await log.stampSubmitted(j.name,j.ticket,clickedAt,j.auditId)
              }
              if(auditRef&&j.auditId){
                await auditRef.markSubmitted(j.auditId,{
                  submittedAtMs:clickedAt,
                  sessionId:curSessionId,
                  surface:curSurface,
                  refMode:j.refMode||null,
                  nodeId:j.nodeId||null,
                  oldReady:j.oldReady,
                  oldFailed:j.oldFailed,
                  model:j.model,
                  filesCount:(!j.files?.length&&result.refCount>0)?result.refCount:undefined,
                  zeroCostVerified:cfg.jimeng!==false
                })
              }
              extendWhileOccupied()
              markers()
              render()
              recordLog('info','submitted',{
                shot:j.name,
                mode,
                surface:curSurface,
                refMode:j.refMode||null,
                nodeId:j.nodeId||null,
                actor,
                auditId:j.auditId||null,
                submittedAt:j.submittedAt,
                submittedAtLocal:fmtTime(clickedAt)
              })
            }
          }catch(e){
            if(e.beforeClick){
              j.sent=false
              if(tracked) await log.update(j.name,'cancel',j.ticket)
              if(auditRef&&j.auditId){await auditRef.cancelIntent(j.auditId);j.auditId=null}
            }else{
              const uncertainAt=Date.now()
              j.submittedAtMs=uncertainAt
              j.submittedAt=isoOf(uncertainAt)
              if(tracked&&typeof log.stampSubmitted==='function'){
                await log.stampSubmitted(j.name,j.ticket,uncertainAt,j.auditId)
              }
              if(auditRef&&j.auditId){
                await auditRef.markFailed(j.auditId,{uncertain:true,failedAtMs:uncertainAt,error:e.message,event:'shot.submit-uncertain'})
              }
            }
            e._audited=true
            const isGuard=/0\s*积分/.test(e.message)
            recordLog('error',isGuard?'guard.blocked':'shot.submit-failed',{
              shot:j.name,error:e.message,beforeClick:!!e.beforeClick,actor
            },!!e.beforeClick)
            throw e
          }
        }
      }catch(e){
        if(!e._audited&&!stopped){
          const isGuard=/0\s*积分/.test(e.message)
          if(auditRef){
            await auditRef.recordEvent('error',isGuard?'guard.blocked':'shot.prep-failed',{
              scope:curScope,surface:curSurface,folderName:epName,shot:j.name,trigger,error:e.message
            })
          }
        }
        throw e
      }finally{
        if(isCanvas) cfg.targetNodeId=null
        cfg.skipZeroCost=prevSkipZero
      }
    }
    if(!j.old) throw Error('提交结果未知，请人工核对，插件不会重新提交')
    if(mode==='send') return
    function releaseDraft(){
      j.draft?.controller.abort()
      j.draft=null
    }
    async function markShotAccepted(){
      if(j.auditAccepted) return
      const acceptedAtMs=Date.now()
      j.acceptedAtMs=acceptedAtMs
      j.acceptedAt=isoOf(acceptedAtMs)
      j.auditAccepted=true
      if(log&&j.ticket&&!j.recorded){
        await log.update(j.name,'accepted',j.ticket,{
          acceptedAt:acceptedAtMs,
          submittedAt:j.submittedAtMs,
          auditId:j.auditId
        })
        j.recorded=true
        markers()
      }
      if(auditRef&&j.auditId){
        await auditRef.markAccepted(j.auditId,{acceptedAtMs})
      }
    }
    async function cleanAcceptedDraft(complete){
      while(j.draft){
        check()
        let result
        try{result=cleanStep(j.draft,complete)}catch{result='skip'}
        if(j.draft?.accepted) await markShotAccepted()
        if(result==='wait') return
        if(result==='again'){
          try{j.draft=await restartClear(j.draft,sleep)}
          catch(e){check();releaseDraft();return}
          continue
        }
        if(result==='settle'){await sleep(1000);continue}
        if(result!=='more'){
          if((result==='done'||result==='blocked')&&j.draft?.accepted&&j.draft?.cleared&&cfg.jimeng!==false&&typeof composerRefsViaBridge==='function'){
            const left=await composerRefsViaBridge('inspect')
            if(left.ok&&left.count>0&&!left.mixed){
              const clr=await composerRefsViaBridge('clear')
              if(clr.ok&&clr.remaining===0){
                releaseDraft()
                state(complete?'已清空输入区':'已清空输入区，等待新生成结果')
                return
              }
            }
          }
          releaseDraft()
          if(result==='done') state(complete?'已清空输入区':'已清空输入区，等待新生成结果')
          return
        }
        await sleep(500)
      }
    }
    try{
      if(mode==='auto'&&typeof prefetchUpcomingShots==='function') void prefetchUpcomingShots(2)
      const mediaWord=curPreset?.mediaType==='image'?'图片':'视频'
      const subClockInit=j.submittedAtMs?fmtTime(j.submittedAtMs,{date:false}):''
      state(subClockInit?('已于 '+subClockInit+' 提交，等待新'+mediaWord):('等待新'+mediaWord))
      let transientPollErrors=0
      let seenOccupied=false
      let unoccupiedAfterActiveTicks=0
      let unacceptedEmptyTicks=0
      let rejectToastHits=0
      let lastRejectToast=''
      const vanishGraceMs=Math.max(5000,Number(cfg.vanishGraceMs)||90000)
      const canvasUnacceptedGraceMs=Math.max(10000,Number(cfg.canvasUnacceptedGraceMs)||180000)
      while(!j.matched){
        if(j.manualDone){j.matched=true;j.candidate='manual-confirmed';break}
        if(j.manualFailed){
          throw Object.assign(Error(j.manualFailNote||'手动标记为生成失败'),{
            generationFailed:true,
            manualFailed:true,
            failReason:j.manualFailNote||'手动标记为生成失败'
          })
        }
        if(mode==='auto'){waitingForVideo=true;render()}
        await sleep(2500)
        if(mode==='auto'){waitingForVideo=false;render()}
        if(j.manualDone){j.matched=true;j.candidate='manual-confirmed';break}
        if(j.manualFailed){
          throw Object.assign(Error(j.manualFailNote||'手动标记为生成失败'),{
            generationFailed:true,
            manualFailed:true,
            failReason:j.manualFailNote||'手动标记为生成失败'
          })
        }
        while(clearing) await sleep(100)
        if(call('routeOk')===false){
          if(mode!=='watch'||!active){
            say(j.name+' · 页面暂时离开生成页，切回后自动继续监听…')
          }
          continue
        }
        let isOcc=false,fresh=[],bridgeCanvasState=null,lastNodeState=null
        try{
          isOcc=call('occupied')
          if(isCanvas&&j.nodeId&&typeof canvasStateViaBridge==='function'){
            bridgeCanvasState=canvasStateViaBridge(j.nodeId)
            if(bridgeCanvasState?.ok){
              const isNewRes=!!bridgeCanvasState.resourceId&&bridgeCanvasState.resourceId!==j.oldResourceId
              if(bridgeCanvasState.phase==='processing'&&(isNewRes||!j.oldResourceId)){
                isOcc=true
                await markShotAccepted()
              }else if((bridgeCanvasState.phase==='failed'||bridgeCanvasState.phase==='canceled')&&isNewRes){
                const failReason=bridgeCanvasState.errorMessage||(bridgeCanvasState.phase==='canceled'?'画布任务已取消':'画布节点生成失败')
                throw Object.assign(
                  Error('画布节点 '+j.nodeId+(bridgeCanvasState.phase==='canceled'?' 生成已取消':' 生成失败')+(bridgeCanvasState.errorMessage?'：'+bridgeCanvasState.errorMessage:'')),
                  {generationFailed:true,canceled:bridgeCanvasState.phase==='canceled',failReason}
                )
              }else if(bridgeCanvasState.phase==='ready'&&isNewRes){
                await markShotAccepted()
              }
              if(bridgeCanvasState.globalRunningCount>0) isOcc=true
            }
          }
          if(isOcc){
            extendWhileOccupied()
            if(!isCanvas&&!j.auditAccepted) await markShotAccepted()
          }
          if(isCanvas&&j.nodeId&&(!j.auditAccepted||isOcc)){
            try{lastNodeState=call('nodeState',j.nodeId)}catch{}
            if(lastNodeState&&lastNodeState.processing>0&&lastNodeState.failed===0&&j.oldFailed>0){
              j.oldFailed=0
            }
            if(!j.auditAccepted&&lastNodeState&&(lastNodeState.processing>0||lastNodeState.ready>(j.oldReady||0))) await markShotAccepted()
          }
          const anchorText=j.plainAnchor||(typeof extractPlainAnchor==='function'?extractPlainAnchor(j.prompt||''):'')
          const pollArg=isCanvas
            ?{prompt:j.submittedPrompt,nodeId:j.nodeId||null,oldReady:j.oldReady||0,oldFailed:j.oldFailed||0}
            :((j.oldKeys?.length||anchorText)?{prompt:j.submittedPrompt,plainAnchor:anchorText,oldKeys:j.oldKeys||[]}:j.submittedPrompt)
          fresh=call('poll',pollArg).filter(id=>!j.old.includes(id))
          if(isCanvas&&!fresh.length&&bridgeCanvasState?.ok&&bridgeCanvasState.phase==='ready'&&bridgeCanvasState.resourceId&&bridgeCanvasState.resourceId!==j.oldResourceId){
            const synthId=j.nodeId+':r'+Math.max(1,(j.oldReady||0)+1)+':'+bridgeCanvasState.resourceId.slice(-16)
            if(!j.old.includes(synthId)) fresh=[synthId]
          }
          if(!isCanvas&&!isOcc&&!fresh.length){
            call('scrollFeedBottom')
            const probe=call('probeShot',{
              prompt:j.submittedPrompt,
              plainAnchor:anchorText,
              oldKeys:j.oldKeys||[],
              fileNames:(j.files||[]).map(f=>f.name).filter(Boolean),
              promptLength:(j.submittedPrompt||'').length
            })
            if(probe&&typeof probe==='object'){
              if(probe.state==='generating'){
                isOcc=true
                extendWhileOccupied()
              }else if(probe.state==='ready'&&Array.isArray(probe.mediaIds)){
                fresh=probe.mediaIds.filter(id=>!j.old.includes(id))
              }else if(probe.state==='failed'){
                const reason=probe.failReason||probe.reason||'即梦生成失败'
                throw Object.assign(Error('生成失败：'+reason),{
                  generationFailed:true,
                  failReason:reason,
                  recordKey:probe.recordKey||null
                })
              }
            }
          }
          // Detect immediate submission rejection toast while task has never entered queue/processing
          if(!seenOccupied&&!j.auditAccepted&&!isOcc&&!fresh.length){
            let toastMsg=null
            try{
              const rawToast=call('submitToast')
              if(typeof rawToast==='string'&&rawToast.trim()) toastMsg=rawToast.trim()
            }catch{}
            if(toastMsg){
              lastRejectToast=toastMsg
              if(++rejectToastHits>=2){
                throw Object.assign(Error('提交被即梦拒绝：'+lastRejectToast),{
                  generationFailed:true,
                  submitRejected:true,
                  failReason:lastRejectToast
                })
              }
            }else if(rejectToastHits>0&&lastRejectToast){
              // Toast already faded after 1 tick, and task still never entered queue -> confirmed rejection
              throw Object.assign(Error('提交被即梦拒绝：'+lastRejectToast),{
                generationFailed:true,
                submitRejected:true,
                failReason:lastRejectToast
              })
            }
          }else{
            rejectToastHits=0
            lastRejectToast=''
          }
          transientPollErrors=0
        }catch(pollErr){
          const isTransient=!pollErr?.generationFailed&&/目标网页已切换|当前为「|输入栏已折叠|无法确认/.test(pollErr.message)
          if(isTransient&&++transientPollErrors<=24){
            if(mode!=='watch'||!active) say(j.name+' · 等待页面恢复生成视图（'+pollErr.message+'）…')
            continue
          }
          throw pollErr
        }
        if(fresh.length>1) throw Error('出现多个新结果，请手动核对')
        j.matched=fresh.length===1&&fresh[0]===j.candidate
        j.candidate=fresh[0]
        if(isCanvas&&fresh.length===1&&!j.auditAccepted) await markShotAccepted()
        await cleanAcceptedDraft(j.matched)
        if(isOcc){
          seenOccupied=true
          unoccupiedAfterActiveTicks=0
          unacceptedEmptyTicks=0
        }else if((seenOccupied||j.auditAccepted)&&!fresh.length){
          seenOccupied=true
          unoccupiedAfterActiveTicks++
          if(unoccupiedAfterActiveTicks*2500>=vanishGraceMs){
            throw Object.assign(Error('即梦已结束生成但未产出结果（可能已失败、违规或被取消）'),{
              generationFailed:true,
              vanishedAfterActive:true,
              failReason:'生成结束但未产出结果'
            })
          }
        }else if(isCanvas&&!j.auditAccepted&&!fresh.length&&cfg.jimeng!==false){
          unacceptedEmptyTicks++
          const bridgeNoNewRes=bridgeCanvasState?.ok&&
            (bridgeCanvasState.phase==='empty'||(j.oldResourceId&&bridgeCanvasState.resourceId===j.oldResourceId))&&
            bridgeCanvasState.globalRunningCount===0&&bridgeCanvasState.globalPendingCount===0
          const effGraceMs=bridgeNoNewRes?Math.min(canvasUnacceptedGraceMs,90000):canvasUnacceptedGraceMs
          if(unacceptedEmptyTicks*2500>=effGraceMs){
            throw Object.assign(Error('画布节点提交后未进入生成队列（可能提交失败、内容受限或并发已满）'),{
              generationFailed:true,
              submitRejected:true,
              failReason:'提交后未进入生成队列'
            })
          }
        }
        if(!j.matched&&!fresh.length&&!stopped&&(mode!=='watch'||!active)){
          const subClock=j.submittedAtMs?fmtTime(j.submittedAtMs,{date:false}):''
          const elapsed=j.submittedAtMs?fmtDur(Math.max(0,Date.now()-j.submittedAtMs)):''
          const timing=subClock?(' · '+subClock+' 提交'+(elapsed?' ('+elapsed+')':'')):''
          let progressLabel=isOcc?(isCanvas?'即梦画布排队或生成中':'即梦排队或生成中'):('正在定位新生成的'+mediaWord+'…')
          let liveProgress=null
          if(isOcc){
            if(isCanvas){
              const qr=bridgeCanvasState?.queueRank||null
              const cs=lastNodeState?.contentState||null
              if(qr&&(Number(qr.position)>0||Number(qr.estimatedWaitMs)>0)){
                const posPart=qr.position&&qr.total?(qr.position+'/'+qr.total):(qr.position?('#'+qr.position):'')
                const waitPart=qr.estimatedWaitMs>0?('约 '+fmtDur(qr.estimatedWaitMs)):''
                progressLabel='画布排队 '+[posPart,waitPart].filter(Boolean).join(' · ')
                liveProgress={stage:'queued',queueRank:qr,contentState:cs,updatedAt:Date.now()}
              }else if(cs==='generating'){
                progressLabel='即梦画布生成中…'
                liveProgress={stage:'generating',queueRank:null,contentState:cs,updatedAt:Date.now()}
              }else if(cs==='queued'){
                progressLabel='即梦画布排队中'
                liveProgress={stage:'queued',queueRank:null,contentState:cs,updatedAt:Date.now()}
              }else{
                liveProgress={stage:'processing',queueRank:null,contentState:cs,updatedAt:Date.now()}
              }
            }else{
              let pgInfo=null
              try{pgInfo=call('progressInfo')}catch{}
              if(pgInfo&&typeof pgInfo==='object'){
                if(pgInfo.percent){
                  progressLabel='即梦生成中 '+pgInfo.percent
                  liveProgress={stage:'generating',percent:pgInfo.percent,updatedAt:Date.now()}
                }else if(pgInfo.queued){
                  progressLabel='即梦排队中'
                  liveProgress={stage:'queued',percent:null,updatedAt:Date.now()}
                }else{
                  liveProgress={stage:'processing',percent:null,updatedAt:Date.now()}
                }
              }
            }
          }
          j.liveProgress=liveProgress
          say(j.name+timing+' · '+progressLabel)
        }
      }
    }catch(e){
      if(!stopped&&log&&j.ticket&&(e?.generationFailed||e?.timedOut)){
        try{
          await log.update(j.name,'failed',j.ticket,{
            failedAt:Date.now(),
            error:e.message,
            submittedAt:j.submittedAtMs,
            acceptedAt:j.acceptedAtMs,
            auditId:j.auditId
          })
          j.recorded=true
          markers()
        }catch{}
      }
      if(auditRef&&j.auditId){
        await auditRef.markFailed(j.auditId,{
          paused:!!stopped,
          error:e.message,
          event:stopped?'shot.wait-paused':'shot.watch-failed'
        })
      }
      throw e
    }finally{
      if(mode==='auto') waitingForVideo=false
      releaseDraft()
    }
    check()
    const doneAtMs=Date.now()
    const matchedVideo=j.candidate||null
    const oldMedia=Array.isArray(j.old)?[...j.old]:[]
    const oldKeys=Array.isArray(j.oldKeys)?[...j.oldKeys]:[]
    j.matchedVideo=matchedVideo
    j.completedAtMs=doneAtMs
    j.completedAt=isoOf(doneAtMs)
    j.durationMs=j.submittedAtMs?Math.max(0,doneAtMs-j.submittedAtMs):null
    if(log&&j.ticket){
      await log.update(j.name,'done',j.ticket,{
        doneAt:doneAtMs,
        submittedAt:j.submittedAtMs,
        acceptedAt:j.acceptedAtMs,
        auditId:j.auditId
      })
    }
    if(auditRef&&j.auditId){
      await auditRef.markCompleted(j.auditId,{completedAtMs:doneAtMs,videoKey:matchedVideo})
    }
    j.done=true
    delete j.old
    delete j.oldKeys
    delete j.candidate
    delete j.liveProgress
    recordLog('info','shot-done',{
      shot:j.name,
      surface:curSurface,
      refMode:j.refMode||null,
      nodeId:j.nodeId||null,
      auditId:j.auditId||null,
      submittedAt:j.submittedAt||null,
      completedAt:j.completedAt,
      durationMs:j.durationMs
    })
    const liveAutoDownload=typeof preset!=='undefined'?!!preset?.autoDownload:!!cfg.preset?.autoDownload
    if(liveAutoDownload&&matchedVideo!=='manual-confirmed'&&typeof downloadShotMedia==='function'){
      state('已出片，正在自动下载…')
      const dlRes=await downloadShotMedia({
        job:j,
        shot:j.name,
        auditId:j.auditId||null,
        matchedVideo,
        nodeId:j.nodeId||null,
        prompt:j.submittedPrompt||j.prompt||'',
        plainAnchor:j.plainAnchor||(typeof extractPlainAnchor==='function'?extractPlainAnchor(j.prompt||''):''),
        old:oldMedia,
        oldKeys,
        mediaType:curPreset?.mediaType||cfg.mediaType||'video',
        folderName:epName
      },{trigger:mode==='watch'?'watch-auto':'auto',nonFatal:true})
      j.downloadResult=dlRes
      j.state=dlRes?.ok?'已完成并自动下载 ✓':'已完成（自动下载失败）'
    }
    render()
  }
  async function watchResult(j,actor='user'){
    watching.add(j)
    void syncWakeLock(true)
    try{
      await processJob(j,'watch',undefined,actor)
      if(!active){
        const dur=(j.durationMs!=null&&typeof formatAuditDuration==='function')?'（耗时 '+formatAuditDuration(j.durationMs)+'）':''
        if(j.downloadResult?.ok){
          say(j.name+' 已生成并自动下载'+dur+' ✓')
        }else if(j.downloadResult&&!j.downloadResult.ok){
          say(j.name+' 已生成'+dur+'，自动下载失败（可在审计日志点重试下载）')
        }else{
          say(j.name+' 已生成'+dur+'，请在即梦自行保存')
        }
      }
    }catch(e){
      j.waitError=e.message
      if(!stopped&&e?.generationFailed){
        j.failed=true
        j.failError=e.message
        j.waitFailedConfirmed=true
      }
      say(j.name+' · '+e.message)
      recordLog('error','watch-error',{shot:j.name,error:e.message,generationFailed:!!e?.generationFailed})
      if(!stopped) fold(false)
    }finally{
      watching.delete(j)
      if(!autoRunning&&!watching.size) void syncWakeLock(false)
      render()
    }
  }
  function resetShotForRetry(j){
    const keepPreStaged=surface==='canvas'&&isPreStagedCanvasJob(j)&&!!j.nodeId
    if(!keepPreStaged){
      resetFill(j)
      if(surface==='canvas'&&j.nodeId){
        const ns=page('nodeState',cfg,j.nodeId)
        if(!ns||ns.error||ns.failed>0||ns.ready>0||ns.processing>0){
          j.nodeId=null
        }
      }
    }
    j.sent=false
    j.done=false
    j.failed=false
    j.failError=null
    j.manualDone=false
    j.manualFailed=false
    j.manualFailNote=null
    j.matched=false
    j.candidate=null
    j.auditAccepted=false
    j.recorded=false
    j.ticket=null
    j.auditId=null
    j.submittedPrompt=null
    j.submittedAt=null
    j.submittedAtMs=null
    j.acceptedAt=null
    j.acceptedAtMs=null
    j.old=null
    j.oldKeys=null
    j.oldResourceId=null
    j.draft=null
    j.waitError=null
    j.waitFailedConfirmed=false
    delete j.liveProgress
  }
  async function retryFailedShots(opts={},actor='user'){
    if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再重跑失败镜头')
    const allFailed=getFailedShotNames()
    const filterSet=Array.isArray(opts.shots)&&opts.shots.length?new Set(opts.shots.map(s=>String(s))):null
    const targetNames=filterSet?allFailed.filter(n=>filterSet.has(n)):allFailed
    if(!targetNames.length){
      if(actor==='user') say('当前队列没有需要重跑的失败镜头')
      return {ok:false,count:0,shots:[],reason:'no-failed-shots',status:snapshotStatus()}
    }
    const targetSet=new Set(targetNames)
    const missingFromJobs=targetNames.filter(n=>!jobs.some(j=>j.name===n))
    if(missingFromJobs.length&&batch.length){
      const prevDone=new Set(jobs.filter(j=>j.done).map(j=>j.name))
      const prevFailed=new Map(jobs.filter(j=>j.failed).map(j=>[j.name,j.failError]))
      const firstIdx=Math.min(...targetNames.map(n=>batch.findIndex(b=>b.name===n)).filter(i=>i>=0))
      if(Number.isFinite(firstIdx)&&firstIdx>=0){
        startAt(firstIdx)
        for(const j of jobs){
          if(targetSet.has(j.name)) continue
          const info=typeof log?.shotInfo==='function'?log.shotInfo(j.name):null
          if(prevDone.has(j.name)||info?.state==='done'||info?.state==='accepted'){
            j.done=true
          }else if(prevFailed.has(j.name)||info?.state==='failed'){
            j.failed=true
            j.failError=prevFailed.get(j.name)||info?.error||'生成失败'
          }
        }
      }
    }
    const retried=[]
    for(const j of jobs){
      if(!targetSet.has(j.name)) continue
      resetShotForRetry(j)
      if(log&&typeof log.forceState==='function'){
        try{await log.forceState(j.name,'reset')}catch{}
      }
      retried.push(j.name)
    }
    choices()
    markers()
    render()
    const preview=retried.slice(0,4).join('、')+(retried.length>4?(' 等'+retried.length+'镜'):'')
    say('已重置 '+retried.length+' 个失败镜头（'+preview+'），点「自动队列」即可仅重跑失败镜 ✓')
    recordLog('info','queue.retry-failed',{count:retried.length,shots:retried,autoStart:!!opts.autoStart,actor},true)
    if(opts.autoStart===true&&!$('run').disabled){
      void run('auto',undefined,actor)
      await wait(50)
    }
    return {ok:true,count:retried.length,shots:retried,autoStarted:!!opts.autoStart&&(autoRunning||active),status:snapshotStatus()}
  }
  // Auto mode starts immediately without window.confirm() so neither browser popup
  // suppression, unfocused tabs, nor Agent triggers can block queue startup.
  async function run(mode,gesture,actor='user'){
    if(blocked||clearing||active||(!currentShot()&&mode!=='send')||(stopped&&watching.size)) return false
    lastRunError=''
    const inFlight=mode==='auto'?[...watching]:[]
    if(mode==='auto'){
      autoRunning=true
      void syncWakeLock(true)
      void prefetchUpcomingShots(2)
      recordLog('info','queue.auto-start',{from:currentShot()?.name||null,inFlight:inFlight.map(j=>j.name),actor},true)
    }
    stopped=false
    active=true
    render()
    try{
      if(mode==='auto'){
        const onGenFail=preset?.onGenFail||'retry_skip'
        let consecutiveGenFailures=0
        const MAX_CONSECUTIVE_GEN_FAILS=3
        if(inFlight.length){
          say('已开启 · 等待 '+inFlight.map(j=>j.name).join('、')+' 完成后继续')
          while(inFlight.some(j=>watching.has(j))){
            if(stopped) throw Error('已暂停')
            if(inFlight.some(j=>!watching.has(j)&&!j.done)) break
            await wait(400)
          }
          const failed=inFlight.find(j=>!j.done)
          if(failed){
            if(failed.waitFailedConfirmed&&onGenFail!=='stop'){
              consecutiveGenFailures++
              recordLog('warn','shot.failed-skipped',{
                shot:failed.name,
                error:failed.waitError||'生成失败',
                reason:failed.waitError||'生成失败',
                retries:0,
                consecutiveFailures:consecutiveGenFailures,
                surface
              },true)
              say(failed.name+' 生成失败（'+(failed.waitError||'请核对即梦记录')+'），已跳过并继续后续镜头…')
              await wait(2000)
              if(stopped) throw Error('已暂停')
            }else{
              throw Error(failed.name+' 未确认完成，未提交下一镜 · '+(failed.waitError||'请核对即梦记录'))
            }
          }
        }
        for(const j of jobs){
          if(j.done||j.failed) continue
          if(stopped) throw Error('已暂停')
          void prefetchUpcomingShots(2)
          let prepRetries=0,genRetries=0
          while(true){
            try{
              await processJob(j,'auto',undefined,actor)
              consecutiveGenFailures=0
              break
            }catch(jobErr){
              const errMsg=jobErr?.message||String(jobErr)
              const fatal=/0\s*积分|目录授权已失效|重新选择|超过即梦 12 个|首尾帧模式最多支持|进度已在其他页面更新|存在未确认提交|目标网页已切换|画布页面已切换|工作区已切换|未找到画布左侧工具栏|内部占位词|__PRE_STAGED_CANVAS_NODE__|只能在即梦画布页面执行|节点提示词为空/.test(errMsg)
              if(!j.sent&&!stopped&&!fatal&&prepRetries<2){
                prepRetries++
                resetFill(j)
                recordLog('warn','shot.prep-retried',{shot:j.name,attempt:prepRetries,error:errMsg},true)
                say(j.name+' · 页面瞬时波动，3.5 秒后自动重试准备（'+prepRetries+'/2）…')
                await wait(3500)
                continue
              }
              const isConfirmedFail=!!jobErr?.generationFailed
              const isTimedOut=!!jobErr?.timedOut||/已超时/.test(errMsg)
              const curOnGenFail=preset?.onGenFail||onGenFail
              if(j.sent&&!stopped&&!fatal&&(isConfirmedFail||isTimedOut)&&curOnGenFail!=='stop'){
                const reasonText=jobErr?.failReason||errMsg
                const policyFail=typeof isPolicyFailureMessage==='function'?isPolicyFailureMessage(reasonText+' '+errMsg):false
                const canRetry=curOnGenFail==='retry_skip'&&isConfirmedFail&&!policyFail&&!jobErr?.manualFailed&&genRetries<1
                if(canRetry){
                  genRetries++
                  j.genRetries=genRetries
                  resetShotForRetry(j)
                  recordLog('warn','shot.gen-retried',{shot:j.name,attempt:genRetries,error:errMsg,reason:reasonText,surface},true)
                  say(j.name+' · 生成失败（'+reasonText+'），5 秒后自动重试（'+genRetries+'/1）…')
                  await wait(5000)
                  if(stopped) throw Error('已暂停')
                  continue
                }
                // For uncertain timeouts (not confirmed generation failures), only skip if page is genuinely free
                if(!isConfirmedFail&&isTimedOut){
                  let stillBusy=false
                  try{stillBusy=!!call('occupied')}catch{}
                  if(!stillBusy&&surface==='canvas'&&typeof canvasStateViaBridge==='function'){
                    const br=canvasStateViaBridge(null)
                    if(br?.ok&&br.globalRunningCount>0) stillBusy=true
                  }
                  if(stillBusy) throw jobErr
                }
                j.failed=true
                j.failError=errMsg
                j.state='生成失败（已跳过）'
                consecutiveGenFailures++
                recordLog('warn','shot.failed-skipped',{
                  shot:j.name,
                  error:errMsg,
                  reason:reasonText,
                  retries:genRetries,
                  policyFail,
                  timedOut:isTimedOut&&!isConfirmedFail,
                  consecutiveFailures:consecutiveGenFailures,
                  surface
                },true)
                render()
                if(consecutiveGenFailures>=MAX_CONSECUTIVE_GEN_FAILS){
                  const remainingCnt=jobs.filter(x=>!x.done&&!x.failed).length
                  if(remainingCnt>0){
                    const cbMsg='连续 '+consecutiveGenFailures+' 镜生成失败，已自动暂停队列以防异常空跑（最近原因：'+reasonText+'）'
                    const cbDetail={
                      consecutiveFailures:consecutiveGenFailures,
                      lastShot:j.name,
                      error:errMsg,
                      remaining:remainingCnt,
                      surface
                    }
                    recordLog('error','queue.circuit-break',cbDetail,false)
                    if(audit){
                      await audit.recordEvent('error','queue.circuit-break',{
                        scope,surface,folderName:folderName||null,...cbDetail
                      })
                    }
                    throw Error(cbMsg)
                  }
                }
                const nextPending=jobs.find(x=>!x.done&&!x.failed)
                if(nextPending){
                  say(j.name+' 生成失败（'+reasonText+'），已跳过，3 秒后继续 '+nextPending.name+'…')
                  await wait(3000)
                  if(stopped) throw Error('已暂停')
                }
                break
              }
              throw jobErr
            }
          }
        }
        const doneJobs=jobs.filter(j=>j.done)
        const failedJobs=jobs.filter(j=>j.failed)
        const dlOkCnt=doneJobs.filter(j=>j.downloadResult?.ok).length
        const dlFailCnt=doneJobs.filter(j=>j.downloadResult&&!j.downloadResult.ok).length
        if(failedJobs.length){
          const failedNames=failedJobs.map(j=>j.name).slice(0,4).join('、')+(failedJobs.length>4?(' 等'+failedJobs.length+'镜'):'')
          say('队列已跑完 · 完成 '+doneJobs.length+' 镜，失败跳过 '+failedJobs.length+' 镜（'+failedNames+'，可在审计日志重排）')
        }else if(dlOkCnt||dlFailCnt){
          say('全部生成完成 · 已自动下载 '+dlOkCnt+' 个'+(dlFailCnt?('（'+dlFailCnt+' 个下载失败可在审计日志重试）'):' ✓'))
        }else{
          say(surface==='canvas'?'全部画布节点已生成完成':'全部生成完成，请在即梦自行保存')
        }
        recordLog('info','queue.auto-complete',{
          total:jobs.length,
          completed:doneJobs.length,
          failed:failedJobs.length,
          failedShots:failedJobs.map(j=>({shot:j.name,error:j.failError||null})),
          downloaded:dlOkCnt,
          downloadFailed:dlFailCnt,
          surface,
          actor
        },true)
      }else{
        let j=currentShot()
        if(mode==='send'&&!j?.sent&&!j?.written&&!j?.preStagedCanvasNode) j={name:'Manual',files:[]}
        await processJob(j,mode,gesture,actor)
        if(mode==='send'&&j.sent&&!stopped) void watchResult(j,actor)
      }
      return true
    }catch(e){
      lastRunError=stopped?'已暂停，已提交的任务不会取消':(e?.message||String(e))
      say(lastRunError)
      recordLog(stopped?'info':'error',stopped?'queue.paused':'run-error',{mode,error:e.message,actor},stopped)
      if(!stopped) fold(false)
      return false
    }finally{
      active=autoRunning=false
      if(!watching.size) void syncWakeLock(false)
      if(stopped) releasePrefetchedImages(false)
      render()
    }
  }
  $('stop').onclick=()=>{
    stopped=true
    autoRunning=false
    render()
    say('正在暂停…')
    recordLog('info','stop-clicked',{})
  }
  $('fill').onclick=()=>run('fill',undefined,'user')
  $('sendOne').onclick=event=>{
    const token=isManualClick(event,$('sendOne'))?event:(typeof createDirectSubmit==='function'?createDirectSubmit($('sendOne')):null)
    if(!token) return say('生成按钮暂不可用，未提交')
    return run('send',token,'user')
  }
  $('run').onclick=()=>run('auto',undefined,'user')
  bindRoleClick($('retryFailedBtn'),()=>{
    void retryFailedShots({},'user').catch(e=>say(e.message))
  })

  // Agent inspection, debugging and operational RPC handler (Main World <-> Isolated World)
  function formatShotTiming(j){
    const subLocal=j.submittedAtMs&&typeof formatAuditTime==='function'?formatAuditTime(j.submittedAtMs):null
    const accLocal=j.acceptedAtMs&&typeof formatAuditTime==='function'?formatAuditTime(j.acceptedAtMs):null
    const doneLocal=j.completedAtMs&&typeof formatAuditTime==='function'?formatAuditTime(j.completedAtMs):null
    const durationMs=j.durationMs!=null?j.durationMs:(j.submittedAtMs&&!j.done?Math.max(0,Date.now()-j.submittedAtMs):null)
    return {
      auditId:j.auditId||null,
      nodeId:j.nodeId||null,
      refMode:j.refMode||null,
      submittedAt:j.submittedAt||(j.submittedAtMs?new Date(j.submittedAtMs).toISOString():null),
      submittedAtLocal:subLocal,
      acceptedAt:j.acceptedAt||(j.acceptedAtMs?new Date(j.acceptedAtMs).toISOString():null),
      acceptedAtLocal:accLocal,
      completedAt:j.completedAt||(j.completedAtMs?new Date(j.completedAtMs).toISOString():null),
      completedAtLocal:doneLocal,
      durationMs,
      durationText:durationMs!=null&&typeof formatAuditDuration==='function'?formatAuditDuration(durationMs):null
    }
  }

  function snapshotStatus(){
    const current=(autoRunning&&jobs.find(j=>!j.done&&!j.failed))||currentShot()
    const lastInfo=log?.lastInfo||null
    return {
      version:VERSION,
      surface,
      projectId,
      scope,
      preset:{...preset},
      autoDownload:!!preset.autoDownload,
      downloadApiReady,
      saveDirectory:{...saveDirState},
      canvasRefMode:preset.refMode,
      folderName:folderName||null,
      hasSavedFolderId:!!folderId,
      blocked,
      active,
      autoRunning,
      stopped,
      clearing,
      waitingForVideo,
      wakeLockActive:!!(wakeLockSentinel&&!wakeLockSentinel.released),
      collapsed:!!$('body').hidden,
      modalOpen:!!($('jdModal')&&!$('jdModal').hidden),
      presetOpen,
      canvasOpen,
      canvasBatchDownloading,
      auditBatchDownloading,
      patchOpen,
      orderOpen,
      auditOpen,
      lastRunError:lastRunError||null,
      eta:computeQueueEta(),
      canvasSummary:surface==='canvas'?(()=>{
        const s=getCanvasNodesSnapshot()
        return {
          total:s.mediaTotal,videoNodes:s.videoNodes,imageNodes:s.imageNodes,
          readyCount:s.readyCount,processingCount:s.processingCount,
          blankCount:s.blankCount,failedCount:s.failedCount,
          selectedNodeId:s.selectedNodeId
        }
      })():null,
      assetLibrary:{name:assetLibrary.name||null,count:assetLibrary.assets?.length||0,permission:!!assetLibrary.permission},
      patch:{
        patchesCount:patchState.patches.length,
        activeIndex:patchState.activeIndex,
        activeName:getActivePatch()?.name||null,
        allowPaidFill:!!patchState.allowPaidFill
      },
      statusText:$('status').textContent||'',
      counts:{
        total:jobs.length,
        done:jobs.filter(j=>j.done).length,
        failed:getFailedShotNames().length,
        remaining:jobs.filter(j=>!j.done&&!j.failed).length,
        watching:watching.size
      },
      currentShot:current?{
        name:current.name,
        done:!!current.done,
        sent:!!current.sent,
        filled:!!current.filled,
        prepared:!!current.prepared,
        written:!!current.written,
        state:current.state||null,
        liveProgress:current.liveProgress||null,
        filesCount:current.files?.length||0,
        transferred:current.transferred||0,
        ...formatShotTiming(current)
      }:null,
      buttons:{
        fill:!$('fill').disabled,
        clearOne:$('clearOne')?!$('clearOne').disabled:false,
        sendOne:!$('sendOne').disabled,
        batch:!$('batch').disabled,
        run:!$('run').disabled,
        stop:!$('stop').disabled
      },
      log:log?{
        changed:!!log.changed,
        pending:log.pending,
        accepted:log.accepted,
        last:log.last||null,
        lastSubmittedAt:lastInfo?.submittedAt?new Date(lastInfo.submittedAt).toISOString():null,
        lastSubmittedAtLocal:lastInfo?.submittedAt&&typeof formatAuditTime==='function'?formatAuditTime(lastInfo.submittedAt):null
      }:null,
      auditSummary:audit?audit.summary(scope):null,
      jobs:jobs.map(j=>({
        name:j.name,
        isInserted:!!j.isInserted,
        duration:j.duration||null,
        done:!!j.done,
        failed:!!j.failed,
        failError:j.failError||null,
        retryCount:j.genRetries||0,
        sent:!!j.sent,
        filled:!!j.filled,
        state:j.state||null,
        downloadStatus:j.downloadStatus||null,
        downloadFilename:j.downloadFilename||null,
        downloadError:j.downloadError||null,
        files:(j.files||[]).map(f=>f.name),
        ...formatShotTiming(j)
      }))
    }
  }
  const AGENT_CMD_ALIASES={
    'canvas.list':'listCanvasNodes',
    'canvas.inspect':'inspectCanvasForm',
    'canvas.create':'createCanvasNode',
    'canvas.select':'selectCanvasNode',
    'canvas.focus':'selectCanvasNode',
    'canvas.fitView':'fitCanvasView',
    'canvas.connect':'connectCanvasNodes',
    'canvas.fillNode':'fillCanvasNode',
    'canvas.updateNode':'updateCanvasNode',
    'canvas.cloneNode':'cloneCanvasNode',
    'canvas.chainFromNode':'chainCanvasNode',
    'canvas.submitNode':'submitCanvasNode',
    'canvas.stageShots':'stageCanvasShots',
    'canvas.queueBlanks':'queueBlankCanvasNodes',
    'canvas.clearQueue':'clearCanvasQueue',
    'canvas.fixAllBlanks':'fixAllCanvasBlanks',
    'canvas.uploadMaterials':'uploadAllCanvasMaterials',
    'canvas.uploadAllMaterials':'uploadAllCanvasMaterials',
    'canvas.clearNode':'clearCanvasNode',
    'canvas.downloadNode':'downloadCanvasNode',
    'canvas.downloadAllReady':'downloadAllCanvasNodes',
    'canvas.waitNode':'waitCanvasNode',
    'canvas.togglePanel':'toggleCanvas'
  }
  async function handleAgentCommand(rawCmd,args={}){
    const cmd=AGENT_CMD_ALIASES[rawCmd]||rawCmd
    if(cmd==='status') return snapshotStatus()
    if(cmd==='diagnose'){
      const diag=page('diagnose',cfg)
      if(diag&&!diag.error&&(surface==='generate'||surface==='canvas')&&typeof composerRefsViaBridge==='function'){
        const br=await composerRefsViaBridge('inspect',{surface,mediaType:preset.mediaType||'video'},1500)
        if(br.ok&&diag.references){
          diag.references.bridgeCount=br.count
          diag.references.bridgeImageCount=br.imageCount
          diag.references.bridgeMixed=br.mixed
          diag.references.bridgeUploading=br.uploading||0
          diag.references.bridgeNames=br.names
          if(br.count>0) diag.references.empty=false
        }
      }
      return diag
    }
    if(cmd==='logs'){
      const limit=Math.max(1,Math.min(200,Number(args?.limit)||50))
      return debugLogs.slice(-limit)
    }
    if(cmd==='getPreset'){
      return {
        preset:{...preset},
        summary:typeof summarizePreset==='function'?summarizePreset(preset):null
      }
    }
    if(cmd==='setPreset'){
      const patch=args&&typeof args==='object'?args:{}
      const keys=Object.keys(patch)
      if(keys.length===1&&keys[0]==='autoDownload'){
        const updated=await setAutoDownload(!!patch.autoDownload,'agent')
        return {
          ok:true,
          preset:{...updated},
          autoDownload:!!updated.autoDownload,
          summary:typeof summarizePreset==='function'?summarizePreset(updated):null,
          status:snapshotStatus()
        }
      }
      if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再修改默认配置')
      const updated=await savePresetPatch(patch,'agent')
      return {
        ok:true,
        preset:{...updated},
        autoDownload:!!updated.autoDownload,
        summary:typeof summarizePreset==='function'?summarizePreset(updated):null,
        status:snapshotStatus()
      }
    }
    if(cmd==='setAutoDownload'){
      const enabled=typeof args==='boolean'?args:!!args?.enabled
      const updated=await setAutoDownload(enabled,'agent')
      return {
        ok:true,
        autoDownload:!!updated.autoDownload,
        preset:{...updated},
        status:snapshotStatus()
      }
    }
    if(cmd==='getSaveDirectory'){
      const dir=await refreshSaveDirStatus()
      return {ok:true,saveDirectory:dir}
    }
    if(cmd==='clearSaveDirectory'){
      const dir=await clearSaveDirectory('agent')
      return {ok:true,saveDirectory:dir,status:snapshotStatus()}
    }
    if(cmd==='downloadShot'){
      const res=await downloadAuditRecord(args,'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='retryFailedDownloads'){
      const res=await retryFailedDownloads(args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='retryFailedShots'){
      const res=await retryFailedShots(args&&typeof args==='object'?args:{},'agent')
      return res
    }
    if(cmd==='clearCanvasQueue'){
      await clearPersistedCanvasQueue()
      return {ok:true,scope,status:snapshotStatus()}
    }
    if(cmd==='ensureZeroCredit'){
      return applyLiveZeroCredit('agent')
    }
    if(cmd==='setCanvasMode'){
      const m=typeof args==='string'?args:args?.mode
      if(!['auto','first_last','omni','keep'].includes(m)){
        throw Error('参考模式仅支持: auto | first_last | omni | keep')
      }
      if(active||clearing||watching.size) throw Error('队列正在运行，请先暂停后再切换参考模式')
      await savePresetPatch({refMode:m},'agent')
      return {ok:true,canvasRefMode:m,status:snapshotStatus()}
    }
    if(cmd==='audit'){
      if(!audit) return {summary:null,globalSummary:null,generations:[],events:[]}
      return audit.query({
        scope:args?.allScopes?null:(args?.scope||scope),
        folderName:args?.folderName||null,
        shot:args?.shot||null,
        status:args?.status||null,
        limit:args?.limit||50
      })
    }
    if(cmd==='exportAudit'){
      if(!audit) throw Error('审计模块未加载')
      const format=['json','csv','text'].includes(args?.format)?args.format:'json'
      const filterScope=args?.allScopes?null:(args?.scope||scope)
      const content=audit.exportData(format,{
        scope:filterScope,
        folderName:args?.folderName||null,
        shot:args?.shot||null
      })
      if(args?.download&&format!=='text'){
        const stamp=(typeof formatAuditTime==='function'?formatAuditTime(Date.now()):'export').replace(/[: ]/g,'-')
        const tag=(args?.folderName||folderName||filterScope||'all').replace(/[^\w\u4e00-\u9fa5-]+/g,'_')
        triggerDownload('jingdui-audit-'+tag+'-'+stamp+'.'+format,content,format==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8')
      }
      await audit.recordEvent('info','audit.exported',{scope,surface,folderName:folderName||null,format,actor:'agent'})
      return {ok:true,format,content}
    }
    if(cmd==='clearAudit'){
      if(!audit) throw Error('审计模块未加载')
      const res=await audit.clearHistory({
        scope:args?.allScopes?null:(args?.scope||scope),
        keepActive:args?.keepActive!==false,
        liveIds:args?.keepActive===false?null:[...getLiveAuditIds()],
        actor:'agent'
      })
      return {ok:true,...res,auditSummary:audit.summary(scope)}
    }
    if(cmd==='reconcileAudit'){
      const res=await reconcileAuditRecords('agent')
      return {...res,auditSummary:audit?.summary(scope)||null}
    }
    if(cmd==='setAuditStatus'){
      const target=args?.id||args?.shot||args?.target
      const status=args?.status||args?.action
      if(!target||!status) throw Error('setAuditStatus 需要提供 {id 或 shot, status: "done"|"requeue"|"failed"|"delete"|"accepted"|"unconfirmed"}')
      const res=await applyAuditRecordAction(target,status,{actor:'agent',note:args?.note})
      return {...res,auditSummary:audit?.summary(scope)||null,status:snapshotStatus()}
    }
    if(cmd==='toggleAudit'){
      auditOpen=typeof args?.open==='boolean'?args.open:!auditOpen
      if(args?.tab==='generations'||args?.tab==='events') auditTab=args.tab
      await chrome.storage.local.set({auditOpen,auditTab})
      renderAudit()
      return snapshotStatus()
    }
    if(cmd==='fold'){
      const next=typeof args?.collapsed==='boolean'?args.collapsed:!$('body').hidden
      fold(next)
      await chrome.storage.local.set({collapsed:next})
      if(!next) render()
      return snapshotStatus()
    }
    if(cmd==='restoreFolder'){
      const ok=await restore(undefined,'agent')
      return {ok,status:snapshotStatus()}
    }
    if(cmd==='selectStart'){
      const shot=typeof args==='string'?args:args?.shot
      const ok=await applyStartChoice(shot,{markPendingAccepted:args?.markPendingAccepted!==false})
      return {ok,status:snapshotStatus()}
    }
    if(cmd==='loadShots'){
      const list=Array.isArray(args?.shots)?args.shots:[]
      const name=String(args?.name||'AgentQueue')
      const items=[]
      for(const item of list){
        const prompt=String(item?.prompt||'').trim()
        const shotName=String(item?.name||'').trim()
        if(!shotName||!prompt) continue
        const imgs=[]
        for(const img of (item.images||[])){
          if(img?.base64){
            const bin=atob(img.base64)
            const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0))
            imgs.push(new File([bytes],img.name||'ref.png',{type:img.type||'image/png',lastModified:img.lastModified||Date.now()}))
          }
        }
        if(!imgs.length&&typeof parseLlmPatchInput==='function'&&typeof matchPatchMaterials==='function'&&(item.materials?.length||/[@＠]/.test(prompt))){
          const parsed=parseLlmPatchInput({...item,name:shotName,prompt})
          if(parsed.ok&&parsed.patches[0]){
            const m=matchPatchMaterials(parsed.patches[0],buildAssetPoolEntries(),[])
            for(const entry of m.matched){
              imgs.push(await resolveMatchedEntryToFile(entry,null))
            }
          }
        }
        items.push({
          name:shotName,
          prompt,
          source:'agent',
          files:imgs,
          duration:typeof normalizePatchDuration==='function'?(normalizePatchDuration(item.duration)||null):(item.duration||null),
          ratio:typeof normalizePatchRatio==='function'?(normalizePatchRatio(item.ratio)||null):(item.ratio||null),
          mediaType:typeof normalizePatchMediaType==='function'?(normalizePatchMediaType(item.mediaType)||null):(item.mediaType||null),
          refModeOverride:typeof normalizePatchRefMode==='function'?(normalizePatchRefMode(item.refMode)||null):(item.refMode||null),
          allowPaidFill:item.allowPaidFill===true||args?.allowPaidFill===true,
          keepExistingRefs:item.keepExistingRefs===true
        })
      }
      if(!items.length) throw Error('loadShots 需要至少一条有效镜头 {name, prompt, images?}')
      const ok=await importShots(name,async()=>({batch:items,issues:[]}),null,'agent')
      return {ok,status:snapshotStatus()}
    }
    if(cmd==='insertShot'||cmd==='insertShots'){
      const payload=args?.shots!==undefined?args.shots:(args?.shot!==undefined?args.shot:(args?.patch!==undefined?args.patch:args))
      const opts=args?.opts||(args&&typeof args==='object'&&(args.shots!==undefined||args.shot!==undefined||args.patch!==undefined)?args:{})
      const res=await insertShotsIntoQueue(payload,opts,'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='removeInserted'){
      const target=typeof args==='string'?args:(args?.name||args?.shot||null)
      const res=removeInsertedShots(target,'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='moveShot'){
      const name=args?.name||args?.shot
      const to=args?.to!==undefined?args.to:args?.target
      if(!name||to===undefined) throw Error('moveShot 需要提供 {name, to: "up"|"down"|"top"|"bottom"|"current"|索引数字}')
      const res=moveShotInQueue(String(name),to,'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='reorderShots'){
      const order=Array.isArray(args)?args:(args?.order||args?.names||[])
      const res=reorderShotsInQueue(order,args&&!Array.isArray(args)?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='stagePatch'){
      const payload=args?.patch!==undefined?args.patch:args
      const opts=args?.opts||(args&&typeof args==='object'&&args.patch!==undefined?args:{})
      const staged=stagePatchInput(payload,opts,'agent')
      if(!staged.ok) throw Error(staged.error||'无法解析补镜内容')
      if(opts?.loadQueue){
        await loadStagedPatchesToQueue('agent')
      }
      if(opts?.autoFill){
        const filled=await fillStagedPatch('agent')
        return {...staged,filled,status:snapshotStatus()}
      }
      return {...staged,status:snapshotStatus()}
    }
    if(cmd==='fillPatch'){
      const payload=args?.patch!==undefined?args.patch:(args&&(args.prompt||args.text||args.patches||args.shots||typeof args==='string'||Array.isArray(args))?args:null)
      const opts=args?.opts||{}
      if(payload!=null){
        const staged=stagePatchInput(payload,{...opts,open:opts.open!==false},'agent')
        if(!staged.ok) throw Error(staged.error||'无法解析补镜内容')
      }
      const filled=await fillStagedPatch('agent')
      return {...filled,status:snapshotStatus()}
    }
    if(cmd==='getPatch'){
      const cur=getActivePatch()
      const match=computePatchMatch(cur)
      return {
        open:patchOpen,
        allowPaidFill:!!patchState.allowPaidFill,
        keepExistingRefs:!!patchState.keepExistingRefs,
        patchesCount:patchState.patches.length,
        activeIndex:patchState.activeIndex,
        activePatch:cur?{
          name:cur.name,
          duration:cur.duration||null,
          ratio:cur.ratio||null,
          mediaType:cur.mediaType||null,
          refMode:cur.refMode||null,
          materials:cur.materials,
          mentionTokens:cur.mentionTokens
        }:null,
        matched:match.matched.map(m=>({name:m.name,source:m.source})),
        missing:match.missing,
        assetLibrary:{name:assetLibrary.name||null,count:assetLibrary.assets?.length||0,permission:!!assetLibrary.permission}
      }
    }
    if(cmd==='setPatchIndex'){
      const idx=typeof args==='number'?args:Number(args?.index)
      if(!Number.isFinite(idx)||idx<0||idx>=patchState.patches.length){
        throw Error('补镜序号越界（当前共 '+patchState.patches.length+' 段）')
      }
      patchState.activeIndex=idx
      patchState.excludedNames.clear()
      patchState.nameOverride=null
      patchState.durationOverride=null
      patchState.ratioOverride=null
      syncPatchInputsFromActive()
      renderPatchUI(active||clearing||watching.size>0)
      return {ok:true,activeIndex:idx,activePatch:getActivePatch(),status:snapshotStatus()}
    }
    if(cmd==='clearPatch'){
      $('patchClearBtn')?.click?.()
      return {ok:true,status:snapshotStatus()}
    }
    if(cmd==='listAssetLibrary'){
      const query=typeof args==='string'?args:(args?.query||'')
      const names=listAvailableAssetNames(query)
      return {
        libraryName:assetLibrary.name||null,
        libraryCount:assetLibrary.assets?.length||0,
        permission:!!assetLibrary.permission,
        totalAvailable:names.length,
        names
      }
    }
    if(cmd==='fill'){
      if($('fill').disabled) throw Error('当前无法执行一键填写：'+($('status').textContent||'按钮不可用'))
      const beforeShot=currentShot()
      const ok=await run('fill',undefined,'agent')
      const cur=currentShot()||beforeShot
      return {
        ok,
        error:ok?null:(lastRunError||$('status')?.textContent||null),
        shot:cur?.name||null,
        nodeId:cur?.nodeId||cfg.targetNodeId||null,
        mentionsBound:cur?.mentionsBound||0,
        filesCount:cur?.files?.length||0,
        status:snapshotStatus()
      }
    }
    if(cmd==='clear'){
      if(!canClear()) throw Error('当前无法执行一键清空')
      const ok=await clearEditor('agent')
      return {ok,error:ok?null:($('status')?.textContent||null),status:snapshotStatus()}
    }
    if(cmd==='submit'){
      if($('sendOne').disabled) throw Error('当前生成按钮不可用或正忙，无法一键提交')
      const beforeShot=currentShot()
      const token=typeof createDirectSubmit==='function'?createDirectSubmit($('sendOne')):{direct:true}
      const ok=await run('send',token,'agent')
      const cur=beforeShot?.sent?beforeShot:(currentShot()||beforeShot)
      return {
        ok,
        error:ok?null:(lastRunError||$('status')?.textContent||null),
        shot:cur?.name||null,
        auditId:cur?.auditId||null,
        nodeId:cur?.nodeId||cfg.targetNodeId||null,
        status:snapshotStatus()
      }
    }
    if(cmd==='startAuto'){
      if(autoRunning) return {ok:true,alreadyRunning:true,status:snapshotStatus()}
      if($('run').disabled) throw Error('当前无法开启自动队列：'+($('status').textContent||'请先加载目录或核对起点'))
      // Launch asynchronously so the RPC returns immediately while the queue runs!
      void run('auto',undefined,'agent')
      await wait(50)
      return {ok:autoRunning||active,error:(autoRunning||active)?null:(lastRunError||null),status:snapshotStatus()}
    }
    if(cmd==='stop'){
      if($('stop').disabled) return {ok:false,alreadyStopped:true,status:snapshotStatus()}
      $('stop').click()
      return {ok:true,status:snapshotStatus()}
    }
    if(cmd==='dismissModal'){
      const wasOpen=!!($('jdModal')&&!$('jdModal').hidden)
      if(wasOpen) closeConfirmModal(!!args?.confirm)
      return {ok:true,wasOpen,confirmed:wasOpen?!!args?.confirm:false}
    }
    if(cmd==='snapshot'){
      const st=snapshotStatus()
      const diag=page('diagnose',cfg)
      const canvasNodes=surface==='canvas'?getCanvasNodesSnapshot():null
      const canvasForm=surface==='canvas'?getCanvasFormSnapshot():null
      const auditData=audit?audit.query({scope,limit:5,sessionId:SESSION_ID}):null
      const recentErrors=debugLogs.filter(e=>e.level==='error'||e.level==='warn').slice(-5)
      const suggestedActions=[]
      if(st.modalOpen) suggestedActions.push('dismissModal')
      if(st.active||st.counts.watching>0) suggestedActions.push('waitForIdle','stop')
      else{
        if(surface==='canvas'){
          if(!canvasForm?.open) suggestedActions.push('canvas.create','canvas.select')
          else if(!diag?.zeroCost?.ok) suggestedActions.push('ensureZeroCredit')
          if(canvasNodes?.readyCount>0) suggestedActions.push('canvas.downloadAllReady')
        }else if(!diag?.zeroCost?.ok){
          suggestedActions.push('ensureZeroCredit')
        }
        if(!st.counts.total) suggestedActions.push('restoreFolder','loadShots','insertShot')
        else{
          if(st.counts.failed>0) suggestedActions.push('retryFailedShots')
          if(st.buttons.fill) suggestedActions.push('fill','runShot')
          if(st.buttons.sendOne) suggestedActions.push('submit')
          if(st.buttons.run) suggestedActions.push('startAuto')
        }
      }
      const dlFailedCnt=Number(audit?.summary?.(scope)?.downloadFailedCount)||0
      if(dlFailedCnt>0) suggestedActions.push('retryFailedDownloads')
      return {
        version:VERSION,
        surface,
        projectId,
        scope,
        routeOk:diag?.routeOk!==false,
        state:host.dataset?.state||'idle',
        busy:st.active||st.clearing||st.counts.watching>0,
        modalOpen:st.modalOpen,
        statusText:st.statusText,
        lastRunError:st.lastRunError,
        eta:st.eta,
        downloadFailedCount:dlFailedCnt,
        zeroCost:diag?.zeroCost||null,
        preset:st.preset,
        presetSummary:typeof summarizePreset==='function'?summarizePreset(preset):null,
        counts:st.counts,
        currentShot:st.currentShot,
        buttons:st.buttons,
        assetLibrary:st.assetLibrary,
        saveDirectory:st.saveDirectory,
        canvas:surface==='canvas'?{nodes:canvasNodes,form:canvasForm}:null,
        recentAudit:auditData?.generations||[],
        recentErrors,
        suggestedActions:[...new Set(suggestedActions)]
      }
    }
    if(cmd==='capabilities'){
      return {
        version:VERSION,
        surface,
        supported:true,
        groups:{
          inspect:['isReady','waitReady','status','snapshot','diagnose','capabilities','logs'],
          preset:['getPreset','setPreset','setAutoDownload','getSaveDirectory','clearSaveDirectory','setCanvasMode','ensureZeroCredit'],
          queue:['restoreFolder','loadShots','selectStart','fill','clear','submit','startAuto','stop','retryFailedShots','runShot','batch','dismissModal'],
          patch:['insertShot','insertShots','removeInserted','moveShot','reorderShots','stagePatch','fillPatch','getPatch','setPatchIndex','clearPatch','listAssetLibrary'],
          canvas:[
            'canvas.list','canvas.inspect','canvas.create','canvas.select','canvas.focus','canvas.fitView',
            'canvas.uploadAllMaterials','canvas.uploadMaterials','canvas.stageShots','canvas.queueBlanks','canvas.clearQueue','canvas.fillNode',
            'canvas.updateNode','canvas.cloneNode','canvas.chainFromNode','canvas.submitNode',
            'canvas.fixAllBlanks','canvas.clearNode','canvas.downloadNode','canvas.downloadAllReady',
            'canvas.waitNode','canvas.togglePanel'
          ],
          wait:['waitReady','waitForIdle','waitForShot','canvas.waitNode'],
          audit:['audit','reconcileAudit','setAuditStatus','exportAudit','clearAudit','toggleAudit','downloadShot','retryFailedDownloads']
        }
      }
    }
    if(cmd==='waitForIdle'){
      const timeoutMs=Math.max(200,Math.min(86400000,Number(args?.timeoutMs)||600000))
      const pollMs=Math.max(50,Math.min(10000,Number(args?.pollMs)||500))
      const started=Date.now()
      while(active||clearing||autoRunning||watching.size>0){
        if(tornDown) return {ok:false,aborted:true,elapsedMs:Date.now()-started,status:snapshotStatus()}
        if(Date.now()-started>=timeoutMs) return {ok:false,timedOut:true,elapsedMs:Date.now()-started,status:snapshotStatus()}
        await wait(pollMs)
      }
      return {ok:true,idle:true,elapsedMs:Date.now()-started,status:snapshotStatus()}
    }
    if(cmd==='waitForShot'){
      const timeoutMs=Math.max(200,Math.min(86400000,Number(args?.timeoutMs)||600000))
      const pollMs=Math.max(100,Math.min(10000,Number(args?.pollMs)||1000))
      const target=args?.target||args?.id||args?.shot||args?.nodeId||currentShot()?.auditId||currentShot()?.name||null
      const started=Date.now()
      const terminal=new Set(['done','failed','paused','uncertain','requeued'])
      while(Date.now()-started<timeoutMs){
        if(tornDown) return {ok:false,aborted:true,elapsedMs:Date.now()-started,status:snapshotStatus()}
        const jobMatch=jobs.find(j=>!target||(j.auditId===target||j.name===target||j.nodeId===target))||null
        const rec=[...(audit?.getState?.().generations||[])].reverse().find(g=>
          g.scope===scope&&(!target||(g.id===target||g.shot===target||g.nodeId===target))
        )||null
        if(rec&&terminal.has(rec.status)&&(!jobMatch||!watching.has(jobMatch))){
          return {
            ok:rec.status==='done',
            done:rec.status==='done',
            record:rec,
            nodeId:rec.nodeId||jobMatch?.nodeId||null,
            downloadStatus:rec.downloadStatus||jobMatch?.downloadStatus||null,
            downloadFilename:rec.downloadFilename||jobMatch?.downloadFilename||null,
            elapsedMs:Date.now()-started,
            status:snapshotStatus()
          }
        }
        if(jobMatch&&jobMatch.done&&!watching.has(jobMatch)){
          return {
            ok:true,
            done:true,
            record:rec||null,
            nodeId:jobMatch.nodeId||null,
            downloadStatus:jobMatch.downloadStatus||null,
            downloadFilename:jobMatch.downloadFilename||null,
            elapsedMs:Date.now()-started,
            status:snapshotStatus()
          }
        }
        await wait(pollMs)
      }
      return {ok:false,timedOut:true,target,elapsedMs:Date.now()-started,status:snapshotStatus()}
    }
    if(cmd==='runShot'){
      const rawShot=args?.shot!==undefined?args.shot:args
      const opts=args?.opts||(args&&typeof args==='object'&&args.shot!==undefined?args:{})
      if(active||clearing||watching.size) throw Error('当前队列正忙，请先 waitForIdle() 或 stop()')
      const wantPaidFill=opts.allowPaidFill===true||(typeof rawShot==='object'&&rawShot?.allowPaidFill===true)
      const wantWait=opts.wait===true||opts.mode==='complete'
      const wantSubmit=(opts.submit===true||opts.mode==='submit'||opts.mode==='complete'||wantWait)&&opts.fillOnly!==true
      if(wantSubmit&&wantPaidFill) throw Error('安全保护：付费积分仅填模式仅支持填写（fillOnly），禁止通过 runShot 自动提交扣费')

      let targetName=null
      if(typeof rawShot==='string'){
        targetName=rawShot.trim()
        if(targetName){
          const idx=batch.findIndex(b=>b.name===targetName)
          if(idx<0) throw Error('队列中未找到镜头：'+targetName)
          await applyStartChoice(targetName,{markPendingAccepted:true})
        }
      }else if(rawShot&&typeof rawShot==='object'&&(rawShot.prompt||rawShot.text)){
        const shotSpec={
          ...rawShot,
          name:String(rawShot.name||('Agent_'+Date.now().toString(36).slice(-4))).trim(),
          prompt:String(rawShot.prompt||rawShot.text||'').trim(),
          allowPaidFill:wantPaidFill
        }
        if(Array.isArray(rawShot.images)&&rawShot.images.length){
          const imgs=[]
          for(const img of rawShot.images){
            if(img?.base64){
              const bin=atob(img.base64)
              const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0))
              imgs.push(new File([bytes],img.name||'ref.png',{type:img.type||'image/png',lastModified:img.lastModified||Date.now()}))
            }
          }
          const loaded=await importShots(opts.queueName||'AgentRun',async()=>({
            batch:[{
              name:shotSpec.name,
              prompt:shotSpec.prompt,
              source:'agent',
              files:imgs,
              duration:typeof normalizePatchDuration==='function'?(normalizePatchDuration(shotSpec.duration)||null):(shotSpec.duration||null),
              ratio:typeof normalizePatchRatio==='function'?(normalizePatchRatio(shotSpec.ratio)||null):(shotSpec.ratio||null),
              mediaType:typeof normalizePatchMediaType==='function'?(normalizePatchMediaType(shotSpec.mediaType)||null):(shotSpec.mediaType||null),
              refModeOverride:typeof normalizePatchRefMode==='function'?(normalizePatchRefMode(shotSpec.refMode)||null):(shotSpec.refMode||null),
              allowPaidFill:wantPaidFill,
              keepExistingRefs:shotSpec.keepExistingRefs===true
            }],
            issues:[]
          }),null,'agent')
          if(!loaded) throw Error('载入 runShot 镜头失败')
          targetName=shotSpec.name
        }else{
          const ins=await insertShotsIntoQueue(shotSpec,{position:'current',select:true,allowPaidFill:wantPaidFill},'agent')
          targetName=ins.inserted?.[0]?.name||shotSpec.name
        }
      }

      const shotObj=currentShot()
      if(!shotObj) throw Error('没有可执行的目标镜头，请传入 shot 参数或先加载目录')
      if(surface==='canvas'&&opts.nodeId){
        await selectCanvasNodeAction(opts.nodeId,{mediaType:shotObj.mediaType||preset.mediaType||'video'},'agent')
        shotObj.nodeId=opts.nodeId
        cfg.targetNodeId=opts.nodeId
      }else if(surface==='canvas'&&opts.forceNewNode){
        const created=await createCanvasNodeAction({
          mediaType:shotObj.mediaType||preset.mediaType||'video',
          refMode:shotObj.refModeOverride||preset.refMode,
          ratio:shotObj.ratio||null,
          duration:shotObj.duration||null,
          paidFillOnly:wantPaidFill
        },'agent')
        shotObj.nodeId=created.nodeId
        cfg.targetNodeId=created.nodeId
      }

      const filled=await run('fill',undefined,'agent')
      if(!filled){
        return {
          ok:false,stage:'fill',shot:shotObj.name,nodeId:shotObj.nodeId||null,
          error:lastRunError||$('status')?.textContent||'一键填写失败',
          status:snapshotStatus()
        }
      }
      if(!wantSubmit){
        return {
          ok:true,stage:'filled',shot:shotObj.name,nodeId:shotObj.nodeId||null,
          mentionsBound:shotObj.mentionsBound||0,filesCount:shotObj.files?.length||0,
          status:snapshotStatus()
        }
      }

      const token=typeof createDirectSubmit==='function'?createDirectSubmit($('sendOne')):{direct:true}
      const submitted=await run('send',token,'agent')
      if(!submitted){
        return {
          ok:false,stage:'submit',shot:shotObj.name,nodeId:shotObj.nodeId||null,
          auditId:shotObj.auditId||null,
          error:lastRunError||$('status')?.textContent||'提交失败',
          status:snapshotStatus()
        }
      }
      if(!wantWait){
        return {
          ok:true,stage:'submitted',shot:shotObj.name,nodeId:shotObj.nodeId||null,
          auditId:shotObj.auditId||null,mentionsBound:shotObj.mentionsBound||0,
          status:snapshotStatus()
        }
      }
      const waited=await handleAgentCommand('waitForShot',{
        target:shotObj.auditId||shotObj.name,
        timeoutMs:opts.timeoutMs||600000,
        pollMs:opts.pollMs||1500
      })
      return {
        ok:!!waited.ok,
        stage:waited.ok?'completed':(waited.timedOut?'timeout':'failed'),
        shot:shotObj.name,
        nodeId:shotObj.nodeId||waited.nodeId||null,
        auditId:shotObj.auditId||null,
        record:waited.record||null,
        downloadStatus:waited.downloadStatus||null,
        downloadFilename:waited.downloadFilename||null,
        elapsedMs:waited.elapsedMs,
        status:snapshotStatus()
      }
    }
    if(cmd==='batch'){
      const steps=Array.isArray(args)?args:(Array.isArray(args?.steps)?args.steps:[])
      if(!steps.length) throw Error('batch 需要传入非空指令数组 [{cmd, args?}, ...]')
      const stopOnError=args?.stopOnError!==false
      const results=[]
      let allOk=true
      for(let i=0;i<steps.length;i++){
        const st=steps[i]||{}
        const stepCmd=String(st.cmd||'').trim()
        if(!stepCmd||stepCmd==='batch'){
          const err='非法批量步骤: '+stepCmd
          results.push({index:i,cmd:stepCmd,ok:false,error:err})
          allOk=false
          if(stopOnError) break
          continue
        }
        try{
          const res=await handleAgentCommand(stepCmd,st.args||{})
          results.push({index:i,cmd:stepCmd,ok:true,result:res})
        }catch(e){
          results.push({index:i,cmd:stepCmd,ok:false,error:e?.message||String(e)})
          allOk=false
          if(stopOnError) break
        }
      }
      return {ok:allOk,completed:results.length,total:steps.length,results,status:snapshotStatus()}
    }
    if(cmd==='listCanvasNodes'){
      if(surface!=='canvas') throw Error('当前不在即梦画布页面（当前：'+surface+'）')
      return getCanvasNodesSnapshot()
    }
    if(cmd==='inspectCanvasForm'){
      if(surface!=='canvas') throw Error('当前不在即梦画布页面（当前：'+surface+'）')
      return {form:getCanvasFormSnapshot(),nodes:getCanvasNodesSnapshot()}
    }
    if(cmd==='createCanvasNode'){
      const res=await createCanvasNodeAction(args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='selectCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.target??'selected')
      const res=await selectCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='fillCanvasNode'){
      if(surface!=='canvas') throw Error('当前不在即梦画布页面（当前：'+surface+'）')
      const opts=args&&typeof args==='object'?args:{}
      return handleAgentCommand('runShot',{
        shot:{
          name:opts.name||('Canvas_'+Date.now().toString(36).slice(-4)),
          prompt:opts.prompt||opts.text||'',
          images:opts.images,
          materials:opts.materials,
          duration:opts.duration,
          ratio:opts.ratio,
          mediaType:opts.mediaType,
          refMode:opts.refMode,
          allowPaidFill:opts.allowPaidFill===true,
          keepExistingRefs:opts.keepExistingRefs===true
        },
        opts:{
          nodeId:opts.nodeId||null,
          forceNewNode:opts.forceNew===true,
          submit:opts.submit===true,
          wait:opts.wait===true,
          fillOnly:opts.submit!==true&&opts.wait!==true,
          allowPaidFill:opts.allowPaidFill===true,
          timeoutMs:opts.timeoutMs
        }
      })
    }
    if(cmd==='clearCanvasNode'){
      if(surface!=='canvas') throw Error('当前不在即梦画布页面（当前：'+surface+'）')
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId||args?.target||null)
      if(target) await selectCanvasNodeAction(target,{},'agent')
      const ok=await clearEditor('agent')
      return {ok,nodeId:cfg.targetNodeId||null,status:snapshotStatus()}
    }
    if(cmd==='downloadCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.target??'ready')
      const res=await downloadCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='downloadAllCanvasNodes'){
      const res=await downloadAllReadyCanvasNodes(args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='waitCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId||args?.target||null)
      const res=await waitForCanvasNodeCompletion(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='fitCanvasView'){
      const res=await fitCanvasViewAction(args&&typeof args==='object'?args:{},'agent')
      return res
    }
    if(cmd==='connectCanvasNodes'){
      if(surface!=='canvas') throw Error('当前不在即梦画布页面（当前：'+surface+'）')
      if(typeof connectCanvasNodes!=='function') throw Error('画布连线模块未加载')
      const srcTarget=args?.source??args?.from??args?.sourceNodeId
      const tgtTarget=args?.target??args?.to??args?.targetNodeId
      const srcNode=typeof resolveCanvasNodeTarget==='function'?resolveCanvasNodeTarget(srcTarget):null
      const tgtNode=typeof resolveCanvasNodeTarget==='function'?resolveCanvasNodeTarget(tgtTarget):null
      const srcId=srcNode?.nodeId||(typeof srcTarget==='string'?srcTarget:null)
      const tgtId=tgtNode?.nodeId||(typeof tgtTarget==='string'?tgtTarget:null)
      const res=await connectCanvasNodes(srcId,tgtId,wait)
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='uploadAllCanvasMaterials'){
      const opts=Array.isArray(args)?{images:args}:(args&&typeof args==='object'?args:{})
      const res=await uploadAllCanvasMaterialsAction(opts,'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='stageCanvasShots'){
      const res=await stageShotsToCanvasAction(args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='queueBlankCanvasNodes'){
      const res=await queueBlankCanvasNodesAction(args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='fixAllCanvasBlanks'){
      const res=await fixAllBlankCanvasNodesAction('agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='chainCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.sourceNodeId??args?.target??'ready')
      const res=await chainCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='cloneCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.sourceNodeId??args?.target??'selected')
      const res=await cloneCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='updateCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.target??'selected')
      const res=await updateCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='submitCanvasNode'){
      const target=typeof args==='string'||typeof args==='number'?args:(args?.nodeId??args?.target??'selected')
      const res=await submitCanvasNodeAction(target,args&&typeof args==='object'?args:{},'agent')
      return {...res,status:snapshotStatus()}
    }
    if(cmd==='toggleCanvas'){
      canvasOpen=typeof args?.open==='boolean'?args.open:!canvasOpen
      await chrome.storage.local.set({canvasOpen})
      render()
      return snapshotStatus()
    }
    if(cmd==='reload'){
      if(active||clearing||watching.size) throw Error('当前有任务正在运行，请先暂停后再重载')
      await chrome.runtime.sendMessage({op:'force-reload'})
      setTimeout(teardown,40)
      return {ok:true,reloading:true}
    }
    throw Error('未知 Agent 指令: '+cmd)
  }
  host.addEventListener?.('jingdui:agent-req',async()=>{
    const reqId=host.getAttribute('data-agent-req-id')
    const reqAttr=reqId?('data-agent-req-'+reqId):'data-agent-req'
    const raw=host.getAttribute(reqAttr)||(reqId?host.getAttribute('data-agent-req'):null)
    if(!raw) return
    if(reqId) host.removeAttribute('data-agent-req-id')
    host.removeAttribute(reqAttr)
    if(reqAttr!=='data-agent-req'&&host.getAttribute('data-agent-req')===raw) host.removeAttribute('data-agent-req')
    let payload
    try{payload=JSON.parse(raw)}catch{return}
    const {id,cmd,args}=payload||{}
    if(!id) return
    let packet
    try{
      const result=await handleAgentCommand(cmd,args)
      packet={id,ok:true,result}
    }catch(e){
      const msg=e?.message||String(e)
      const code=/0\s*积分/.test(msg)?'ZERO_COST_BLOCKED'
        :/不在即梦画布/.test(msg)?'WRONG_SURFACE'
        :/正忙|正在运行/.test(msg)?'BUSY'
        :/超时/.test(msg)?'TIMEOUT'
        :/未找到/.test(msg)?'NOT_FOUND'
        :'EXECUTION_ERROR'
      packet={id,ok:false,error:msg,code,cmd,surface}
    }
    host.setAttribute('data-agent-res-'+id,JSON.stringify(packet))
    host.dispatchEvent(new Event('jingdui:agent-res'))
  })

  render()
  await restore()
  await restorePersistedInsertedShots()
  void restoreAssetLibrary()
  void refreshSaveDirStatus()
  void reconcileAuditRecords('system')
  let scheduled=false
  const changes=new MutationObserver(()=>{
    if(scheduled||host.hidden||tornDown)return
    scheduled=true
    requestAnimationFrame(()=>{scheduled=false;if(!tornDown)syncSubmit()})
  })
  if(document.body){
    changes.observe(document.body,{subtree:true,childList:true,attributes:true,
      attributeFilter:['disabled','aria-disabled','aria-busy','aria-label','data-disabled','inert']})
  }
  function teardown(){
    if(tornDown) return
    tornDown=true
    clearInterval(refresh)
    clearInterval(keepAlive)
    if(devWatch) clearInterval(devWatch)
    if(routeInterval) clearInterval(routeInterval)
    for(const tid of activeBgDownloadTimers) clearTimeout(tid)
    activeBgDownloadTimers.clear()
    void syncWakeLock(false)
    closeConfirmModal(false)
    teardownOrderDrag()
    releasePrefetchedImages(false)
    changes.disconnect()
    audit?.destroy()
    document.removeEventListener?.('visibilitychange',onFocusCheck)
    if(typeof window!=='undefined') window.removeEventListener?.('focus',onFocusCheck)
    host.remove?.()
    if(queueHost===host) queueHost=null
  }
  const isPackagedInstall=Boolean(chrome.runtime?.getManifest?.()?.update_url)
  let checkingDev=false
  async function checkHotReload(){
    if(tornDown||isLocalTest||isPackagedInstall||!loadedDigest||checkingDev||active||clearing||watching.size>0) return
    if(!chrome.runtime?.id){teardown();return}
    checkingDev=true
    try{
      const res=await chrome.runtime.sendMessage({op:'dev-check',digest:loadedDigest})
      if(res?.changed) teardown()
    }catch{
      if(!chrome.runtime?.id) teardown()
    }finally{checkingDev=false}
  }
  function onFocusCheck(){
    if(document.visibilityState!=='hidden'){
      if(autoRunning||watching.size>0) void syncWakeLock(true)
      void checkHotReload()
    }
  }
  document.addEventListener?.('visibilitychange',onFocusCheck)
  if(typeof window!=='undefined') window.addEventListener?.('focus',onFocusCheck)

  let lastMode=wrongCreationMode(),auditTick=0,reconcileTick=0,canvasTick=0
  const refresh=setInterval(()=>{
    if(host.isConnected===false||chrome.runtime?.id===undefined&&!isLocalTest){teardown();return}
    if(host.hidden) return
    const live=detectJimengRoute()
    if(live.supported&&(live.scope!==scope||live.surface!==surface)&&!active&&!clearing&&!watching.size){
      const surfaceChanged=live.surface!==surface
      scope=live.scope
      surface=live.surface
      projectId=live.projectId
      cfg.scope=live.scope
      cfg.surface=live.surface
      cfg.projectId=live.projectId
      cfg.targetNodeId=null
      cfg.canvasTemplate=null
      cfg.pathname=location.pathname
      cfg.route=location.pathname+location.search
      host.queueScope=live.scope
      if(surfaceChanged||!batch.length){
        batch=[];jobs.splice(0,jobs.length);folderId=null;folderName='';log=null;blocked=false
        if($('resume')) $('resume').hidden=true
        say(surface==='canvas'?'画布模式 · 可直接新建/管理画布节点，或选择分集目录':'选择分集目录或单个镜头文件夹')
        render()
        void restore().then(()=>restorePersistedInsertedShots())
        void refreshSaveDirStatus()
      }else{
        void refreshSaveDirStatus()
        render()
      }
      return
    }
    const curMode=wrongCreationMode()
    if(curMode!==lastMode){lastMode=curMode;render()}
    else{
      syncSubmit()
      if(!$('body')?.hidden){
        if(surface==='canvas'&&(++canvasTick%4===0)) renderCanvasUI(active||clearing||watching.size>0)
        if(auditOpen&&(active||watching.size>0)&&(++auditTick%2===0)) renderAudit()
      }
      // Background auto-reconciler every 5s when unwatched cloud-queued records exist after reboot
      if(!active&&!clearing&&!watching.size&&audit&&(++reconcileTick%10===0)){
        const hasOrphanActive=audit.getState().generations.some(g=>
          g.scope===scope&&(g.status==='intent'||g.status==='submitted'||g.status==='accepted')
        )
        if(hasOrphanActive) void reconcileAuditRecords('system')
      }
    }
  },500)
  // Keep MV3 Service Worker awake while a queue or watcher is actively running
  // so 60+ minute crowded generations never suffer cold-wake message drops.
  const keepAlive=setInterval(()=>{
    if((active||watching.size>0)&&chrome.runtime?.id){
      chrome.runtime.sendMessage({op:'ping'}).catch(()=>{})
    }
  },24000)
  // Live hot-reload watcher for unpacked local development installs only.
  // Packaged / store installs (manifest.update_url present) skip disk polling completely.
  const devWatch=isPackagedInstall?null:setInterval(()=>{
    if(document.visibilityState!=='hidden') void checkHotReload()
  },4000)
}
let queueHost,routeInterval
function isSupportedJimengPage(){
  return detectJimengRoute().supported
}
function syncRoute(){
  if(location.hostname!=='127.0.0.1'&&!chrome.runtime?.id){
    if(routeInterval) clearInterval(routeInterval)
    return
  }
  const onSupported=isSupportedJimengPage()
  if(queueHost){
    queueHost.hidden=!onSupported
    return
  }
  if(!onSupported||document.getElementById('jingdui-video-panel'))return
  queueHost=document.createElement('div')
  queueHost.queueScope=detectJimengRoute().scope
  queueHost.id='jingdui-video-panel'
  queueHost.style.cssText='position:fixed!important;top:72px!important;right:20px!important;z-index:2147483646!important;'
  document.documentElement.append(queueHost)
  mountQueue(queueHost).catch(e=>console.error('镜队加载失败',e))
}
syncRoute()
routeInterval=setInterval(syncRoute,1000)
