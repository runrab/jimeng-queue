// Persistent Audit Log & Per-Generation Submission Ledger (extension isolated world).
// Never persists raw prompt text or image bytes — stores exact timestamps, shot metadata,
// prompt length/fingerprint, file counts/names, 0-credit check results, and durations.

const AUDIT_STORAGE_KEY='audit1'
const MAX_AUDIT_GENERATIONS=500
const MAX_AUDIT_EVENTS=600

function pad2(n){return String(n).padStart(2,'0')}
function pad3(n){return String(n).padStart(3,'0')}

function toEpochMs(ts){
  if(typeof ts==='number'&&Number.isFinite(ts)) return ts
  if(typeof ts==='string'&&ts){
    const parsed=Date.parse(ts)
    if(Number.isFinite(parsed)) return parsed
  }
  return null
}

function formatAuditTime(ts,opts={}){
  const ms=toEpochMs(ts)
  if(ms==null) return ''
  if(typeof Date!=='function') return String(ms)
  const d=new Date(ms)
  const hms=pad2(d.getHours())+':'+pad2(d.getMinutes())+':'+pad2(d.getSeconds())+
    (opts.ms?'.'+pad3(d.getMilliseconds()):'')
  if(opts.date===false) return hms
  return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())+' '+hms
}

function formatAuditDuration(ms){
  if(typeof ms!=='number'||!Number.isFinite(ms)||ms<0) return ''
  const totalSec=Math.round(ms/1000)
  if(totalSec<=0) return ms>0?'<1s':'0s'
  const h=Math.floor(totalSec/3600)
  const m=Math.floor((totalSec%3600)/60)
  const s=totalSec%60
  if(h>0) return h+'h'+pad2(m)+'m'+pad2(s)+'s'
  if(m>0) return m+'m'+pad2(s)+'s'
  return s+'s'
}

function shortPromptDigest(text){
  const str=String(text||'').trim()
  if(!str) return ''
  let h=0x811c9dc5
  for(let i=0;i<str.length;i++){
    h^=str.charCodeAt(i)
    h=Math.imul(h,0x01000193)
  }
  return (h>>>0).toString(16).padStart(8,'0')
}

function sanitizeVideoKey(raw){
  if(!raw) return null
  const s=String(raw)
  if(s.includes(':')) return s.slice(0,96)
  const clean=s.split('?')[0].split('/').filter(Boolean).pop()||s
  return clean.slice(0,96)
}

function statusLabel(status){
  switch(status){
    case 'intent': return '准备提交'
    case 'submitted': return '已提交'
    case 'accepted': return '排队/生成中'
    case 'done': return '已完成'
    case 'failed': return '失败'
    case 'paused': return '已暂停'
    case 'uncertain': return '待核对'
    case 'unconfirmed': return '离线待确认'
    case 'requeued': return '已重排'
    case 'verified': return '人工确认'
    default: return status||'未知'
  }
}

function downloadStatusLabel(st){
  switch(st){
    case 'downloading': return '下载中'
    case 'done': return '已下载'
    case 'failed': return '下载失败'
    default: return ''
  }
}

function triggerLabel(trigger){
  switch(trigger){
    case 'user-auto': return '自动队列'
    case 'agent-auto': return 'Agent自动'
    case 'user-send': return '手动提交'
    case 'agent-send': return 'Agent提交'
    case 'user': return '人工'
    case 'agent': return 'Agent'
    default: return trigger||'系统'
  }
}

function csvCell(val){
  const s=val==null?'':String(val)
  return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s
}

let localAuditQueue=Promise.resolve()
function runAuditExclusive(fn){
  const next=localAuditQueue.then(fn,fn)
  localAuditQueue=next.catch(()=>{})
  if(typeof navigator!=='undefined'&&navigator?.locks?.request){
    return navigator.locks.request('jingdui:'+AUDIT_STORAGE_KEY,()=>next)
  }
  return next
}

function emptyAuditState(){
  return {version:1,rev:0,genSeq:0,eventSeq:0,generations:[],events:[]}
}

function normalizeAuditState(raw){
  if(!raw||typeof raw!=='object') return emptyAuditState()
  return {
    version:1,
    rev:Number(raw.rev)||0,
    genSeq:Number(raw.genSeq)||0,
    eventSeq:Number(raw.eventSeq)||0,
    generations:Array.isArray(raw.generations)?raw.generations:[],
    events:Array.isArray(raw.events)?raw.events:[]
  }
}

function pruneGenerations(list){
  if(list.length<=MAX_AUDIT_GENERATIONS) return list
  const activeStates=new Set(['intent','submitted','accepted','uncertain'])
  let excess=list.length-MAX_AUDIT_GENERATIONS
  const kept=[]
  for(const item of list){
    if(excess>0&&!activeStates.has(item.status)){
      excess--
      continue
    }
    kept.push(item)
  }
  return kept.length>MAX_AUDIT_GENERATIONS?kept.slice(-MAX_AUDIT_GENERATIONS):kept
}

function pruneEvents(list){
  return list.length>MAX_AUDIT_EVENTS?list.slice(-MAX_AUDIT_EVENTS):list
}

function enrichGenerationView(g,nowMs=Date.now(),currentSessionId=null){
  const subMs=toEpochMs(g.submittedAtMs??g.submittedAt)
  const accMs=toEpochMs(g.acceptedAtMs??g.acceptedAt)
  const endMs=toEpochMs(g.completedAtMs??g.completedAt??g.failedAtMs??g.failedAt)
  const isOrphan=!!(currentSessionId&&g.sessionId&&g.sessionId!==currentSessionId&&(g.status==='intent'||g.status==='submitted'||g.status==='accepted'))
  const shouldTickLive=(g.status==='submitted'||g.status==='accepted')&&(!isOrphan||g.cloudGenerating===true)
  const liveDurationMs=g.generateDurationMs!=null
    ?g.generateDurationMs
    :(subMs!=null&&shouldTickLive?Math.max(0,nowMs-subMs):null)
  const surfaceText=g.surface==='canvas'
    ?('画布'+(g.refMode?'·'+g.refMode:''))
    :(g.refMode?('生成页·'+g.refMode):'生成页')
  return {
    ...g,
    isOrphan,
    surfaceText,
    statusText:statusLabel(g.status),
    downloadStatusText:downloadStatusLabel(g.downloadStatus),
    triggerText:triggerLabel(g.trigger),
    intentAtLocal:formatAuditTime(g.intentAtMs??g.intentAt),
    submittedAtLocal:formatAuditTime(subMs),
    submittedTimeShort:formatAuditTime(subMs,{date:false}),
    acceptedAtLocal:formatAuditTime(accMs),
    completedAtLocal:formatAuditTime(g.completedAtMs??g.completedAt),
    downloadedAtLocal:formatAuditTime(g.downloadedAtMs??g.downloadedAt),
    durationText:liveDurationMs!=null?formatAuditDuration(liveDurationMs):'',
    queueAckText:(subMs!=null&&accMs!=null&&accMs>=subMs)?formatAuditDuration(accMs-subMs):'',
    endAtLocal:formatAuditTime(endMs)
  }
}

function buildAuditSummary(generations,scope=null,nowMs=Date.now()){
  const scoped=scope?generations.filter(g=>g.scope===scope):generations
  const submitted=scoped.filter(g=>g.submittedAtMs!=null||g.submittedAt!=null||g.status==='verified')
  const completed=scoped.filter(g=>g.status==='done')
  const downloaded=scoped.filter(g=>g.downloadStatus==='done')
  const downloadFailed=scoped.filter(g=>g.downloadStatus==='failed')
  const failed=scoped.filter(g=>g.status==='failed')
  const inFlight=scoped.filter(g=>g.status==='submitted'||g.status==='accepted')
  const durations=completed.map(g=>g.generateDurationMs).filter(d=>typeof d==='number'&&d>=0)
  const avgDurationMs=durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):null
  const todayPrefix=formatAuditTime(nowMs).slice(0,10)
  const todaySubmissions=submitted.filter(g=>formatAuditTime(g.submittedAtMs??g.submittedAt??g.intentAtMs).startsWith(todayPrefix)).length
  const latest=[...submitted].sort((a,b)=>(b.submittedAtMs||b.intentAtMs||0)-(a.submittedAtMs||a.intentAtMs||0))[0]||null
  return {
    totalRecords:scoped.length,
    totalSubmissions:submitted.length,
    todaySubmissions,
    completedCount:completed.length,
    downloadedCount:downloaded.length,
    downloadFailedCount:downloadFailed.length,
    failedCount:failed.length,
    inFlightCount:inFlight.length,
    avgDurationMs,
    avgDurationText:avgDurationMs!=null?formatAuditDuration(avgDurationMs):'',
    lastSubmittedId:latest?.id||null,
    lastSubmittedShot:latest?.shot||null,
    lastSubmittedFolder:latest?.folderName||null,
    lastSubmittedAt:latest?.submittedAt||latest?.intentAt||null,
    lastSubmittedAtLocal:latest?formatAuditTime(latest.submittedAtMs??latest.submittedAt??latest.intentAtMs):null,
    lastSubmittedTimeShort:latest?formatAuditTime(latest.submittedAtMs??latest.submittedAt??latest.intentAtMs,{date:false}):null
  }
}

function exportAuditPayload(state,format='json',opts={}){
  const nowMs=Date.now()
  const scope=opts.scope||null
  const folderName=opts.folderName||null
  const shot=opts.shot||null
  let gens=[...state.generations]
  let evts=[...state.events]
  if(scope){
    gens=gens.filter(g=>g.scope===scope)
    evts=evts.filter(e=>!e.scope||e.scope===scope)
  }
  if(folderName){
    gens=gens.filter(g=>g.folderName===folderName)
    evts=evts.filter(e=>!e.folderName||e.folderName===folderName)
  }
  if(shot){
    gens=gens.filter(g=>g.shot===shot)
    evts=evts.filter(e=>!e.shot||e.shot===shot)
  }
  const enrichedGens=[...gens].reverse().map(g=>enrichGenerationView(g,nowMs))
  const enrichedEvents=[...evts].reverse().map(e=>({...e,tsLocal:formatAuditTime(e.tsMs??e.ts)}))
  const summary=buildAuditSummary(gens,null,nowMs)

  if(format==='csv'){
    const headers=[
      '记录ID','序号','提交时间','受理时间','完成时间','生成耗时','总耗时','状态',
      '生成场景','画布节点','工作区','目录','镜头','触发来源','0积分校验','参考图数','参考图文件',
      '提示词字数','提示词摘要','模型','视频标识','下载状态','下载文件','错误信息'
    ]
    const rows=enrichedGens.map(g=>[
      g.id,
      g.seq,
      g.submittedAtLocal||'',
      g.acceptedAtLocal||'',
      g.completedAtLocal||'',
      g.generateDurationMs!=null?formatAuditDuration(g.generateDurationMs):'',
      g.totalDurationMs!=null?formatAuditDuration(g.totalDurationMs):'',
      g.statusText,
      g.surfaceText||'',
      g.nodeId||'',
      g.scope||'',
      g.folderName||'',
      g.shot||'',
      g.triggerText,
      g.zeroCostVerified?'通过':'未确认',
      g.filesCount??0,
      (g.fileNames||[]).join(';'),
      g.promptLength??0,
      g.promptDigest||'',
      g.model||'',
      g.videoKey||'',
      g.downloadStatusText||'',
      g.downloadFilename||'',
      g.error||g.downloadError||''
    ].map(csvCell).join(','))
    return '\uFEFF'+[headers.map(csvCell).join(','),...rows].join('\r\n')
  }

  if(format==='text'){
    const lines=[
      '【镜队 · 生成提交审计日志】导出时间: '+formatAuditTime(nowMs)+
      ' | 累计提交: '+summary.totalSubmissions+' | 已完成: '+summary.completedCount+
      (summary.avgDurationText?' | 平均耗时: '+summary.avgDurationText:'')
    ]
    if(!enrichedGens.length){
      lines.push('暂无生成提交记录')
    }else{
      for(const g of enrichedGens){
        const parts=[
          '#'+g.seq,
          (g.folderName?g.folderName+'/':'')+(g.shot||'Manual'),
          g.surfaceText||'',
          '提交: '+(g.submittedAtLocal||g.intentAtLocal||'未提交'),
          g.completedAtLocal?('完成: '+formatAuditTime(g.completedAtMs,{date:false})+(g.durationText?' ('+g.durationText+')':'')):
            (g.durationText?'已耗时: '+g.durationText:''),
          g.statusText,
          g.downloadStatusText||'',
          g.triggerText,
          (g.filesCount||0)+'图',
          g.zeroCostVerified?'0积分✓':'0积分?'
        ].filter(Boolean)
        if(g.downloadFilename) parts.push('文件: '+g.downloadFilename)
        if(g.error) parts.push('原因: '+g.error)
        else if(g.downloadError) parts.push('下载异常: '+g.downloadError)
        lines.push(parts.join(' | '))
      }
    }
    return lines.join('\n')
  }

  return JSON.stringify({
    exportedAt:new Date(nowMs).toISOString(),
    exportedAtLocal:formatAuditTime(nowMs),
    filter:{scope,folderName,shot},
    summary,
    generations:enrichedGens,
    events:enrichedEvents
  },null,2)
}

async function openAuditStore(onChange){
  const hasStorage=typeof chrome!=='undefined'&&!!chrome?.storage?.local
  let cache=emptyAuditState()

  async function readRaw(){
    if(!hasStorage) return cache
    const res=await chrome.storage.local.get(AUDIT_STORAGE_KEY)
    return normalizeAuditState(res?.[AUDIT_STORAGE_KEY])
  }

  async function writeRaw(next){
    next.rev=(next.rev||0)+1
    next.generations=pruneGenerations(next.generations)
    next.events=pruneEvents(next.events)
    cache=next
    if(hasStorage) await chrome.storage.local.set({[AUDIT_STORAGE_KEY]:next})
  }

  cache=await readRaw()

  function notify(){
    if(typeof onChange==='function'){
      try{onChange(cache)}catch{}
    }
  }

  const storageListener=(changes,area)=>{
    if(area==='local'&&changes?.[AUDIT_STORAGE_KEY]?.newValue){
      cache=normalizeAuditState(changes[AUDIT_STORAGE_KEY].newValue)
      notify()
    }
  }
  if(hasStorage&&chrome.storage.onChanged?.addListener){
    chrome.storage.onChanged.addListener(storageListener)
  }

  function pushEvent(state,level,event,detail={},tsMs=Date.now()){
    const entry={
      id:'E'+String(++state.eventSeq).padStart(5,'0'),
      seq:state.eventSeq,
      ts:new Date(tsMs).toISOString(),
      tsMs,
      level:level||'info',
      event,
      ...detail
    }
    state.events.push(entry)
    return entry
  }

  async function mutate(fn){
    const result=await runAuditExclusive(async()=>{
      const state=await readRaw()
      const out=fn(state)
      await writeRaw(state)
      return out
    })
    notify()
    return result
  }

  return {
    destroy(){
      if(hasStorage&&chrome.storage.onChanged?.removeListener){
        chrome.storage.onChanged.removeListener(storageListener)
      }
    },
    getState(){
      return cache
    },
    summary(scope=null,nowMs=Date.now()){
      return buildAuditSummary(cache.generations,scope,nowMs)
    },
    query(opts={}){
      const nowMs=Date.now()
      const limit=Math.max(1,Math.min(500,Number(opts.limit)||50))
      const scope=opts.scope||null
      const folderName=opts.folderName||null
      const shot=opts.shot||null
      const status=opts.status||null
      let gens=cache.generations
      let evts=cache.events
      if(scope){
        gens=gens.filter(g=>g.scope===scope)
        evts=evts.filter(e=>!e.scope||e.scope===scope)
      }
      if(folderName){
        gens=gens.filter(g=>g.folderName===folderName)
        evts=evts.filter(e=>!e.folderName||e.folderName===folderName)
      }
      if(shot){
        gens=gens.filter(g=>g.shot===shot)
        evts=evts.filter(e=>!e.shot||e.shot===shot)
      }
      if(status){
        gens=gens.filter(g=>g.status===status)
      }
      return {
        summary:buildAuditSummary(cache.generations,scope,nowMs),
        globalSummary:buildAuditSummary(cache.generations,null,nowMs),
        generations:gens.slice(-limit).reverse().map(g=>enrichGenerationView(g,nowMs,opts.sessionId||null)),
        events:evts.slice(-limit).reverse().map(e=>({...e,tsLocal:formatAuditTime(e.tsMs??e.ts)}))
      }
    },
    exportData(format='json',opts={}){
      return exportAuditPayload(cache,format,opts)
    },
    async recordEvent(level,event,detail={},tsMs=Date.now()){
      return mutate(state=>pushEvent(state,level,event,detail,tsMs))
    },
    async beginGeneration(meta={}){
      const nowMs=meta.intentAtMs||Date.now()
      return mutate(state=>{
        const seq=++state.genSeq
        const rec={
          id:'G'+String(seq).padStart(4,'0'),
          seq,
          sessionId:meta.sessionId||null,
          scope:meta.scope||'default',
          surface:meta.surface||'generate',
          refMode:meta.refMode||null,
          nodeId:meta.nodeId||null,
          oldReady:typeof meta.oldReady==='number'?meta.oldReady:null,
          oldFailed:typeof meta.oldFailed==='number'?meta.oldFailed:null,
          folderName:meta.folderName||null,
          shot:meta.shot||'Manual',
          ticket:meta.ticket??null,
          trigger:meta.trigger||'user-auto',
          status:'intent',
          zeroCostVerified:!!meta.zeroCostVerified,
          filesCount:Number(meta.filesCount)||0,
          fileNames:Array.isArray(meta.fileNames)?meta.fileNames.slice(0,12):[],
          promptLength:Number(meta.promptLength)||0,
          promptDigest:meta.promptDigest||'',
          model:meta.model||null,
          prepStartedAt:meta.prepStartedAtMs?new Date(meta.prepStartedAtMs).toISOString():null,
          prepStartedAtMs:meta.prepStartedAtMs||null,
          intentAt:new Date(nowMs).toISOString(),
          intentAtMs:nowMs,
          submittedAt:null,
          submittedAtMs:null,
          acceptedAt:null,
          acceptedAtMs:null,
          completedAt:null,
          completedAtMs:null,
          failedAt:null,
          failedAtMs:null,
          prepDurationMs:null,
          queueAckMs:null,
          generateDurationMs:null,
          totalDurationMs:null,
          videoKey:null,
          downloadStatus:null,
          downloadFilename:null,
          downloadId:null,
          downloadSource:null,
          downloadWatermarkFree:null,
          downloadCount:0,
          downloadedAt:null,
          downloadedAtMs:null,
          downloadError:null,
          error:null
        }
        state.generations.push(rec)
        return rec
      })
    },
    async cancelIntent(id){
      if(!id) return false
      return mutate(state=>{
        const idx=state.generations.findIndex(g=>g.id===id)
        if(idx<0) return false
        if(state.generations[idx].status==='intent'){
          state.generations.splice(idx,1)
          return true
        }
        return false
      })
    },
    async markSubmitted(id,info={}){
      const subMs=info.submittedAtMs||Date.now()
      return mutate(state=>{
        const g=state.generations.find(x=>x.id===id)
        if(!g) return null
        g.status='submitted'
        g.submittedAt=new Date(subMs).toISOString()
        g.submittedAtMs=subMs
        if(info.model) g.model=info.model
        if(info.refMode) g.refMode=info.refMode
        if(info.nodeId) g.nodeId=info.nodeId
        if(info.surface) g.surface=info.surface
        if(info.sessionId) g.sessionId=info.sessionId
        if(typeof info.oldReady==='number') g.oldReady=info.oldReady
        if(typeof info.oldFailed==='number') g.oldFailed=info.oldFailed
        if(typeof info.filesCount==='number'&&info.filesCount>0&&!g.filesCount) g.filesCount=info.filesCount
        if(typeof info.zeroCostVerified==='boolean') g.zeroCostVerified=info.zeroCostVerified
        if(g.prepStartedAtMs&&subMs>=g.prepStartedAtMs) g.prepDurationMs=subMs-g.prepStartedAtMs
        g.error=null
        pushEvent(state,'info','shot.submitted',{
          genId:g.id,
          genSeq:g.seq,
          scope:g.scope,
          surface:g.surface,
          refMode:g.refMode,
          nodeId:g.nodeId,
          folderName:g.folderName,
          shot:g.shot,
          trigger:g.trigger,
          filesCount:g.filesCount,
          promptLength:g.promptLength,
          model:g.model,
          zeroCostVerified:g.zeroCostVerified,
          submittedAt:g.submittedAt,
          submittedAtLocal:formatAuditTime(subMs)
        },subMs)
        return enrichGenerationView(g,subMs)
      })
    },
    async markAccepted(id,info={}){
      if(!id) return null
      const accMs=info.acceptedAtMs||Date.now()
      return mutate(state=>{
        const g=state.generations.find(x=>x.id===id)
        if(!g) return null
        if(g.status!=='done'){
          g.status='accepted'
        }
        if(!g.acceptedAtMs){
          g.acceptedAt=new Date(accMs).toISOString()
          g.acceptedAtMs=accMs
          if(g.submittedAtMs&&accMs>=g.submittedAtMs) g.queueAckMs=accMs-g.submittedAtMs
          pushEvent(state,'info','shot.accepted',{
            genId:g.id,
            scope:g.scope,
            folderName:g.folderName,
            shot:g.shot,
            submittedAtLocal:formatAuditTime(g.submittedAtMs),
            queueAckMs:g.queueAckMs
          },accMs)
        }
        return enrichGenerationView(g,accMs)
      })
    },
    async markCompleted(id,info={}){
      if(!id) return null
      const doneMs=info.completedAtMs||Date.now()
      return mutate(state=>{
        const g=state.generations.find(x=>x.id===id)
        if(!g) return null
        g.status='done'
        g.cloudGenerating=false
        g.completedAt=new Date(doneMs).toISOString()
        g.completedAtMs=doneMs
        if(!info.skipDuration){
          if(g.submittedAtMs&&doneMs>=g.submittedAtMs) g.generateDurationMs=doneMs-g.submittedAtMs
          const startBase=g.prepStartedAtMs||g.submittedAtMs||g.intentAtMs
          if(startBase&&doneMs>=startBase) g.totalDurationMs=doneMs-startBase
        }
        if(info.note) g.reconciledNote=info.note
        if(info.videoKey) g.videoKey=sanitizeVideoKey(info.videoKey)
        g.error=null
        pushEvent(state,'info',info.event||'shot.completed',{
          genId:g.id,
          scope:g.scope,
          folderName:g.folderName,
          shot:g.shot,
          submittedAtLocal:formatAuditTime(g.submittedAtMs),
          completedAtLocal:formatAuditTime(doneMs),
          generateDurationMs:g.generateDurationMs,
          durationText:g.generateDurationMs!=null?formatAuditDuration(g.generateDurationMs):'',
          note:g.reconciledNote||null,
          videoKey:g.videoKey
        },doneMs)
        return enrichGenerationView(g,doneMs)
      })
    },
    async markDownload(id,info={}){
      const atMs=info.atMs||Date.now()
      return mutate(state=>{
        let g=id?state.generations.find(x=>x.id===id):null
        if(!g&&info.shot){
          g=[...state.generations].reverse().find(x=>
            x.shot===info.shot&&(!info.scope||x.scope===info.scope)&&(!info.folderName||x.folderName===info.folderName)
          )||null
        }
        const st=info.status||'done'
        if(g){
          g.downloadStatus=st
          if(info.filename) g.downloadFilename=String(info.filename).slice(0,180)
          if(typeof info.downloadId==='number') g.downloadId=info.downloadId
          if(info.source) g.downloadSource=info.source
          if(typeof info.watermarkFree==='boolean') g.downloadWatermarkFree=info.watermarkFree
          if(typeof info.count==='number'&&info.count>0) g.downloadCount=info.count
          if(st==='done'){
            g.downloadedAt=new Date(atMs).toISOString()
            g.downloadedAtMs=atMs
            g.downloadError=null
          }else if(st==='failed'){
            g.downloadError=info.error||'下载失败'
          }else if(st==='downloading'){
            g.downloadError=null
          }
        }
        if(st==='done'||st==='failed'){
          pushEvent(state,st==='failed'?'error':'info',st==='done'?'shot.downloaded':'shot.download-failed',{
            genId:g?.id||id||null,
            scope:info.scope||g?.scope||'default',
            surface:info.surface||g?.surface||'generate',
            folderName:info.folderName??g?.folderName??null,
            shot:info.shot||g?.shot||null,
            filename:info.filename||g?.downloadFilename||null,
            downloadId:typeof info.downloadId==='number'?info.downloadId:null,
            source:info.source||null,
            watermarkFree:typeof info.watermarkFree==='boolean'?info.watermarkFree:null,
            count:info.count||1,
            attempts:info.attempts||1,
            trigger:info.trigger||'auto',
            error:st==='failed'?(info.error||'下载失败'):null
          },atMs)
        }
        return g?enrichGenerationView(g,atMs):null
      })
    },
    async markFailed(id,info={}){
      const endMs=info.failedAtMs||Date.now()
      return mutate(state=>{
        const g=id?state.generations.find(x=>x.id===id):null
        const status=info.uncertain?'uncertain':info.paused?'paused':'failed'
        if(g){
          // If already submitted to Jimeng and merely paused in queue UI, keep submitted/accepted
          // status if requested, or mark uncertain/failed when genuinely interrupted/errored.
          if(info.paused&&(g.status==='submitted'||g.status==='accepted')){
            pushEvent(state,'info','shot.wait-paused',{
              genId:g.id,
              scope:g.scope,
              folderName:g.folderName,
              shot:g.shot,
              submittedAtLocal:formatAuditTime(g.submittedAtMs),
              note:info.error||'已暂停队列等待，即梦后台继续生成'
            },endMs)
            return enrichGenerationView(g,endMs)
          }
          g.status=status
          g.failedAt=new Date(endMs).toISOString()
          g.failedAtMs=endMs
          g.error=info.error||null
          if(g.submittedAtMs&&endMs>=g.submittedAtMs&&g.generateDurationMs==null){
            g.generateDurationMs=endMs-g.submittedAtMs
          }
        }
        pushEvent(state,status==='paused'?'info':'error',info.event||'shot.failed',{
          genId:g?.id||null,
          scope:info.scope||g?.scope||'default',
          folderName:info.folderName??g?.folderName??null,
          shot:info.shot||g?.shot||null,
          status,
          submittedAtLocal:g?.submittedAtMs?formatAuditTime(g.submittedAtMs):null,
          error:info.error||null
        },endMs)
        return g?enrichGenerationView(g,endMs):null
      })
    },
    async markManualVerified(scope,folderName,shot,accepted=true){
      const nowMs=Date.now()
      return mutate(state=>{
        const candidate=[...state.generations].reverse().find(g=>
          g.scope===scope&&(!folderName||g.folderName===folderName)&&g.shot===shot&&
          (g.status==='intent'||g.status==='uncertain'||g.status==='submitted')
        )
        if(candidate){
          if(accepted){
            candidate.status=candidate.submittedAtMs?'accepted':'verified'
            candidate.acceptedAt??=new Date(nowMs).toISOString()
            candidate.acceptedAtMs??=nowMs
          }else{
            candidate.status='failed'
            candidate.failedAt=new Date(nowMs).toISOString()
            candidate.failedAtMs=nowMs
            candidate.error='人工核对确认未提交，已重排'
          }
        }
        pushEvent(state,'info','queue.verify-pending',{
          scope,folderName,shot,accepted,genId:candidate?.id||null
        },nowMs)
        return candidate?enrichGenerationView(candidate,nowMs):null
      })
    },
    async setGenerationStatus(target,newStatus,opts={}){
      const nowMs=opts.atMs||Date.now()
      return mutate(state=>{
        let g=state.generations.find(x=>x.id===target)
        if(!g&&typeof target==='string'){
          g=[...state.generations].reverse().find(x=>
            x.shot===target&&(!opts.scope||x.scope===opts.scope)&&(!opts.folderName||x.folderName===opts.folderName)
          )
        }
        if(!g) return null
        const prevStatus=g.status
        g.cloudGenerating=opts.cloudGenerating===true
        if(newStatus==='done'){
          g.status='done'
          g.completedAt??=new Date(nowMs).toISOString()
          g.completedAtMs??=nowMs
          g.failedAt=null
          g.failedAtMs=null
          g.error=null
          g.reconciledNote=opts.note||(opts.actor==='system'?'自动对账确认已出片':'手动标记已完成')
          if(opts.videoKey) g.videoKey=sanitizeVideoKey(opts.videoKey)
        }else if(newStatus==='requeued'){
          g.status='requeued'
          g.failedAt=new Date(nowMs).toISOString()
          g.failedAtMs=nowMs
          g.reconciledNote=opts.note||'已手动标为未生成并重新排队'
          g.error=null
        }else if(newStatus==='failed'){
          g.status='failed'
          g.failedAt=new Date(nowMs).toISOString()
          g.failedAtMs=nowMs
          g.error=opts.note||opts.error||'手动标记为失败'
        }else if(newStatus==='unconfirmed'){
          g.status='unconfirmed'
          g.reconciledNote=opts.note||'重启或离线后未在当前视口定位到结果，请确认已出片或重排'
        }else if(newStatus==='accepted'){
          g.status='accepted'
          g.error=null
          g.reconciledNote=opts.note||null
        }else{
          throw Error('不支持的审计状态: '+newStatus)
        }
        if(prevStatus!==g.status||opts.logAlways){
          pushEvent(state,newStatus==='failed'?'warn':'info',opts.event||'audit.status-updated',{
            genId:g.id,
            scope:g.scope,
            folderName:g.folderName,
            shot:g.shot,
            fromStatus:prevStatus,
            toStatus:g.status,
            toStatusText:statusLabel(g.status),
            note:g.reconciledNote||g.error||null,
            actor:opts.actor||'user'
          },nowMs)
        }
        return enrichGenerationView(g,nowMs)
      })
    },
    async setCloudGenerating(id,cloudGenerating){
      return mutate(state=>{
        const g=state.generations.find(x=>x.id===id)
        if(!g) return null
        g.cloudGenerating=!!cloudGenerating
        return g
      })
    },
    async deleteGeneration(id,opts={}){
      const nowMs=Date.now()
      return mutate(state=>{
        const idx=state.generations.findIndex(x=>x.id===id)
        if(idx<0) return null
        const [removed]=state.generations.splice(idx,1)
        pushEvent(state,'info','audit.item-deleted',{
          genId:removed.id,
          scope:removed.scope,
          folderName:removed.folderName,
          shot:removed.shot,
          actor:opts.actor||'user'
        },nowMs)
        return removed
      })
    },
    async clearHistory(opts={}){
      const nowMs=Date.now()
      const scope=opts.scope||null
      const liveSet=opts.liveIds?new Set(opts.liveIds):null
      return mutate(state=>{
        const activeStates=new Set(['intent','submitted','accepted'])
        const beforeGen=state.generations.length
        const beforeEvt=state.events.length
        state.generations=state.generations.filter(g=>{
          if(scope&&g.scope!==scope) return true
          if(opts.keepActive===false) return false
          if(liveSet) return liveSet.has(g.id)||g.cloudGenerating===true
          return activeStates.has(g.status)
        })
        state.events=scope?state.events.filter(e=>e.scope&&e.scope!==scope):[]
        pushEvent(state,'info','audit.cleared',{
          scope:scope||'all',
          removedGenerations:beforeGen-state.generations.length,
          removedEvents:beforeEvt-state.events.length,
          actor:opts.actor||'user'
        },nowMs)
        return {
          removedGenerations:beforeGen-state.generations.length,
          removedEvents:beforeEvt-state.events.length
        }
      })
    }
  }
}
