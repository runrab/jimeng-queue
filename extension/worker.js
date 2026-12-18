const WATCHED_FILES=[
  'manifest.json','worker.js','guard.js','preset.js','canvas.js','page.js','folder.js',
  'directory.js','progress.js','audit.js','choose.html','choose.js',
  'queue.html','style.css','queue.js','bridge.js'
]
let reloading=false

const downloadWaiters=new Map()

function callChromeApi(fn,arg){
  return new Promise((resolve,reject)=>{
    let settled=false
    const finish=(val,err)=>{
      if(settled) return
      settled=true
      if(err) reject(err)
      else resolve(val)
    }
    try{
      const ret=fn(arg,res=>{
        const le=chrome.runtime?.lastError
        if(le) finish(null,Error(le.message||String(le)))
        else finish(res,null)
      })
      if(ret&&typeof ret.then==='function'){
        ret.then(v=>finish(v,null),e=>finish(null,e))
      }
    }catch(e){
      finish(null,e)
    }
  })
}

function settleDownloadWaiter(downloadId,outcome){
  const waiter=downloadWaiters.get(downloadId)
  if(!waiter) return
  downloadWaiters.delete(downloadId)
  clearTimeout(waiter.timer)
  waiter.resolve(outcome)
}

if(chrome.downloads?.onChanged?.addListener){
  chrome.downloads.onChanged.addListener(delta=>{
    if(!delta||typeof delta.id!=='number') return
    const state=delta.state?.current
    if(state==='complete'||state==='interrupted'){
      settleDownloadWaiter(delta.id,{
        state,
        error:delta.error?.current||null
      })
    }
  })
}

function sanitizeDownloadSegment(raw,fallback='file',maxLen=72){
  let s=String(raw??'')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')
    .replace(/\s+/g,' ')
    .replace(/^\.+|\.+$/g,'')
    .trim()
  if(!s||s==='.'||s==='..'||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)){
    s=fallback
  }
  if(s.length>maxLen){
    const dot=s.lastIndexOf('.')
    if(dot>0&&s.length-dot<=10){
      const ext=s.slice(dot)
      s=s.slice(0,Math.max(1,maxLen-ext.length)).replace(/[.\s]+$/,'')+ext
    }else{
      s=s.slice(0,maxLen).replace(/[.\s]+$/,'')
    }
  }
  return s||fallback
}

function sanitizeDownloadPath(raw,fallback='jingdui/video.mp4'){
  const parts=String(raw??'')
    .replace(/\\/g,'/')
    .split('/')
    .map(p=>p.trim())
    .filter(p=>p&&p!=='.'&&p!=='..')
    .map((p,idx,arr)=>sanitizeDownloadSegment(p,idx===arr.length-1?'media':'dir',idx===arr.length-1?96:56))
  if(!parts.length) return fallback
  return parts.join('/')
}

async function searchDownloadItem(downloadId){
  if(!chrome.downloads?.search) return null
  const list=await callChromeApi(chrome.downloads.search.bind(chrome.downloads),{id:downloadId})
  return Array.isArray(list)?list[0]||null:null
}

function waitForDownloadSettlement(downloadId,waitMs=15000){
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{
      downloadWaiters.delete(downloadId)
      resolve({state:'in_progress',error:null,timedOut:true})
    },waitMs)
    downloadWaiters.set(downloadId,{resolve,timer})
  })
}

function extractEpisodeCode(shotName,folderName){
  const sources=[shotName,folderName]
  for(const raw of sources){
    const m=/(?:^|[^A-Za-z0-9])(EP\d{2,4})(?=$|[^0-9A-Za-z])/i.exec(String(raw||''))
    if(m) return m[1].toUpperCase()
  }
  return null
}

function resolveProjectSaveSubpath(rootName,hasEpisodesDir,shotName,folderName,mediaType='video'){
  const cleanRoot=String(rootName||'').trim()
  const lowerRoot=cleanRoot.toLowerCase()
  const mediaDir=mediaType==='image'?'images':(mediaType==='audio'?'audio':'videos')
  const epCode=extractEpisodeCode(shotName,folderName)
  if(lowerRoot==='videos'||lowerRoot==='images'||lowerRoot==='audio') return []
  if(/^ep\d{2,4}$/i.test(cleanRoot)) return [mediaDir]
  if(lowerRoot==='episodes') return epCode?[epCode,mediaDir]:[mediaDir]
  if(hasEpisodesDir) return epCode?['episodes',epCode,mediaDir]:['episodes',mediaDir]
  if(epCode) return [epCode,mediaDir]
  const safeFolder=folderName?sanitizeDownloadSegment(folderName,'',56):''
  return safeFolder?[safeFolder]:[]
}

async function pickUniqueFileName(dirHandle,baseName){
  const clean=sanitizeDownloadSegment(baseName,'media.mp4',96)
  const dot=clean.lastIndexOf('.')
  const stem=dot>0?clean.slice(0,dot):clean
  const ext=dot>0?clean.slice(dot):''
  for(let v=1;v<=999;v++){
    const candidate=v===1?clean:(stem+'_v'+String(v).padStart(3,'0')+ext)
    try{
      await dirHandle.getFileHandle(candidate,{create:false})
    }catch(err){
      if(err?.name==='NotFoundError'||/not found/i.test(String(err?.message||''))) return candidate
      throw err
    }
  }
  return stem+'_'+Date.now()+ext
}

async function trySaveMediaToProjectDir(parsedUrl,msg,sender){
  if(msg.useSaveDir===false||typeof resolveSaveDirectoryRecord!=='function') return null
  const scope=(sender?.url?resolveSenderScope(sender.url):null)||msg.scope||null
  let rec=null
  try{rec=await resolveSaveDirectoryRecord(scope)}catch{return null}
  if(!rec?.dir||typeof rec.dir.getFileHandle!=='function') return null
  try{
    if(typeof rec.dir.queryPermission==='function'){
      const perm=await rec.dir.queryPermission({mode:'readwrite'})
      if(perm!=='granted') return {fallbackReason:'permission-required',saveDirName:rec.dir.name}
    }
  }catch{
    return {fallbackReason:'permission-check-failed',saveDirName:rec.dir.name}
  }
  try{
    let hasEpisodesDir=!!rec.hasEpisodesDir
    if(!hasEpisodesDir&&typeof rec.dir.getDirectoryHandle==='function'){
      try{await rec.dir.getDirectoryHandle('episodes',{create:false});hasEpisodesDir=true}catch{}
    }
    let resp=await fetch(parsedUrl.href,{credentials:'omit'})
    if((!resp||!resp.ok)&&resp?.status!==404){
      try{
        const retryResp=await fetch(parsedUrl.href,{credentials:'include'})
        if(retryResp&&retryResp.ok) resp=retryResp
      }catch{}
    }
    if(!resp||!resp.ok) return {fallbackReason:'http-'+(resp?.status||'failed'),saveDirName:rec.dir.name}
    const blob=await resp.blob()
    if(!blob||!blob.size) return {fallbackReason:'empty-blob',saveDirName:rec.dir.name}
    const subdirs=resolveProjectSaveSubpath(rec.dir.name,hasEpisodesDir,msg.shot,msg.folderName,msg.mediaType||'video')
    let targetDir=rec.dir
    for(const seg of subdirs){
      targetDir=await targetDir.getDirectoryHandle(seg,{create:true})
    }
    const rawLeaf=String(msg.baseName||String(msg.filename||'media.mp4').split(/[\\/]/).pop()||'media.mp4')
    const finalLeaf=await pickUniqueFileName(targetDir,rawLeaf)
    const fh=await targetDir.getFileHandle(finalLeaf,{create:true})
    const writable=await fh.createWritable()
    try{
      await writable.write(blob)
      await writable.close()
    }catch(wErr){
      try{await writable.abort?.()}catch{}
      throw wErr
    }
    const relDisplay=[rec.dir.name,...subdirs,finalLeaf].join('/')
    return {
      ok:true,
      downloadId:null,
      state:'complete',
      savedToProject:true,
      saveDirName:rec.dir.name,
      filename:relDisplay,
      requestedFilename:relDisplay,
      fileSize:blob.size,
      bytesReceived:blob.size,
      totalBytes:blob.size,
      error:null
    }
  }catch(err){
    return {fallbackReason:err?.message||String(err),saveDirName:rec.dir.name}
  }
}

async function handleDownloadMedia(msg,sender){
  const senderUrl=sender?.url?new URL(sender.url):null
  if(!senderUrl||(senderUrl.origin!=='https://jimeng.jianying.com'&&senderUrl.hostname!=='127.0.0.1')){
    throw Error('不受信任的下载请求来源')
  }
  let parsedUrl
  try{parsedUrl=new URL(String(msg.url||''))}catch{throw Error('下载地址格式无效')}
  if(parsedUrl.protocol!=='https:'&&parsedUrl.protocol!=='http:'){
    throw Error('仅支持 HTTP/HTTPS 媒体地址下载')
  }
  // 1. Prefer writing directly into the user's bound project directory (File System Access API)
  const directRes=await trySaveMediaToProjectDir(parsedUrl,msg,sender)
  if(directRes?.ok) return directRes

  // 2. Fallback to Chrome Downloads API (never loses media if save-dir unbound or permission expired)
  if(!chrome.downloads?.download){
    throw Error('未获得浏览器下载权限，请在 chrome://extensions 中重新加载「镜队」扩展')
  }
  const primaryName=sanitizeDownloadPath(msg.filename,'jingdui/media.mp4')
  const fallbackName=sanitizeDownloadPath(msg.fallbackFilename,'jingdui/shot_'+Date.now()+'.mp4')
  const downloadApi=chrome.downloads.download.bind(chrome.downloads)
  let usedFilename=primaryName
  let downloadId
  try{
    downloadId=await callChromeApi(downloadApi,{
      url:parsedUrl.href,
      filename:primaryName,
      saveAs:false,
      conflictAction:'uniquify'
    })
  }catch(e){
    if(fallbackName!==primaryName&&/filename|invalid|path|illegal/i.test(e?.message||'')){
      usedFilename=fallbackName
      downloadId=await callChromeApi(downloadApi,{
        url:parsedUrl.href,
        filename:fallbackName,
        saveAs:false,
        conflictAction:'uniquify'
      })
    }else{
      throw e
    }
  }
  if(typeof downloadId!=='number'){
    throw Error('浏览器未返回有效的下载任务 ID')
  }
  const waitMs=Math.min(Math.max(Number(msg.waitMs)||15000,300),25000)
  const settledPromise=waitForDownloadSettlement(downloadId,waitMs)
  // Guard against race where Chrome finishes/fails before onChanged attaches
  const immediate=await searchDownloadItem(downloadId).catch(()=>null)
  if(immediate&&(immediate.state==='complete'||immediate.state==='interrupted')){
    settleDownloadWaiter(downloadId,{state:immediate.state,error:immediate.error||null})
  }
  const outcome=await settledPromise
  const finalItem=await searchDownloadItem(downloadId).catch(()=>immediate)
  const finalState=finalItem?.state||outcome?.state||'in_progress'
  const finalError=finalItem?.error||outcome?.error||null
  return {
    downloadId,
    state:finalState,
    savedToProject:false,
    saveDirFallbackReason:directRes?.fallbackReason||null,
    filename:finalItem?.filename||usedFilename,
    requestedFilename:usedFilename,
    fileSize:finalItem?.fileSize>=0?finalItem.fileSize:(finalItem?.bytesReceived??null),
    bytesReceived:finalItem?.bytesReceived??null,
    totalBytes:finalItem?.totalBytes??null,
    error:finalError
  }
}

async function handleDownloadStatus(msg,sender){
  const senderUrl=sender?.url?new URL(sender.url):null
  if(!senderUrl||(senderUrl.origin!=='https://jimeng.jianying.com'&&senderUrl.hostname!=='127.0.0.1')){
    throw Error('不受信任的查询来源')
  }
  const downloadId=Number(msg.downloadId)
  if(!Number.isFinite(downloadId)) throw Error('缺少有效的下载任务 ID')
  if(!chrome.downloads?.search) throw Error('未获得浏览器下载权限')
  const item=await searchDownloadItem(downloadId)
  if(!item) return {downloadId,state:'interrupted',error:'DOWNLOAD_NOT_FOUND'}
  return {
    downloadId,
    state:item.state||'in_progress',
    filename:item.filename||'',
    fileSize:item.fileSize>=0?item.fileSize:(item.bytesReceived??null),
    bytesReceived:item.bytesReceived??null,
    totalBytes:item.totalBytes??null,
    error:item.error||null
  }
}

async function computeBundleDigest(){
  const stamp=Date.now()
  const parts=await Promise.all(WATCHED_FILES.map(async file=>{
    const res=await fetch(chrome.runtime.getURL(file)+'?_='+stamp,{cache:'no-store'})
    return file+':'+(await res.text())
  }))
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(parts.join('\n---\n')))
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('')
}

async function anyJimengTabRunning(){
  if(!chrome.scripting||!chrome.tabs) return false
  try{
    const tabs=await chrome.tabs.query({url:'https://jimeng.jianying.com/*'})
    for(const tab of tabs){
      if(!tab.id) continue
      try{
        const res=await chrome.scripting.executeScript({
          target:{tabId:tab.id},
          func:()=>document.getElementById('jingdui-video-panel')?.dataset?.state==='running'
        })
        if(Array.isArray(res)&&res.some(r=>r?.result===true)) return true
      }catch{}
    }
  }catch{}
  return false
}

async function injectOpenJimengTabs(){
  if(!chrome.scripting||!chrome.tabs) return
  const tabs=await chrome.tabs.query({url:'https://jimeng.jianying.com/*'})
  for(const tab of tabs){
    if(!tab.id) continue
    try{
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        func:()=>{document.getElementById('jingdui-video-panel')?.remove()}
      })
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        files:['guard.js','preset.js','canvas.js','page.js','folder.js','progress.js','audit.js','queue.js']
      })
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'MAIN',
        files:['bridge.js']
      })
    }catch{}
  }
}

function scheduleExtensionReload(){
  if(reloading) return
  reloading=true
  setTimeout(()=>chrome.runtime.reload(),110)
}

chrome.runtime.onInstalled.addListener(()=>{
  void injectOpenJimengTabs()
})

chrome.action.onClicked.addListener(tab=>{
  chrome.tabs.sendMessage(tab.id,{op:'toggle'}).catch(()=>{})
})

chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(!sender.tab || sender.id!==chrome.runtime.id) return
  if(msg.op==='ping'){reply({ok:true,ts:Date.now()});return}
  if(msg.op==='force-reload'){
    reply({reloading:true})
    scheduleExtensionReload()
    return
  }
  if(msg.op==='dev-check'){
    computeBundleDigest().then(async digest=>{
      const rawChanged=!!(msg.digest&&digest&&msg.digest!==digest)
      if(!rawChanged){
        reply({changed:false,deferred:false,digest})
        return
      }
      const busy=await anyJimengTabRunning()
      const changed=!busy
      reply({changed,deferred:busy,digest})
      if(changed) scheduleExtensionReload()
    }).catch(()=>reply({changed:false}))
    return true
  }
  if(msg.op!=='panel') return
  const read=async file=>(await fetch(chrome.runtime.getURL(file)+'?_='+Date.now(),{cache:'no-store'})).text()
  Promise.all([read('queue.html'),read('style.css'),computeBundleDigest().catch(()=>'')])
    .then(([html,css,digest])=>reply({html,css,digest,downloadApiReady:!!chrome.downloads?.download})).catch(()=>reply(null))
  return true
})

importScripts('directory.js','folder.js')
function resolveSenderScope(rawUrl){
  const url=new URL(rawUrl)
  if(url.origin!=='https://jimeng.jianying.com') return null
  if(url.pathname==='/ai-tool/generate') return url.searchParams.get('workspace')||'default'
  const canvasMatch=/^\/ai-tool\/(?:ai-)?canvas\/([^/?#]+)/.exec(url.pathname)
  if(canvasMatch) return 'canvas:'+canvasMatch[1]
  return null
}
async function openChoosePopup(search,sender){
  const width=448,height=368
  const createOpts={url:chrome.runtime.getURL('choose.html?'+search),type:'popup',width,height}
  if(chrome.windows?.get&&typeof sender?.tab?.windowId==='number'){
    try{
      const win=await callChromeApi(chrome.windows.get.bind(chrome.windows),sender.tab.windowId)
      if(win&&Number.isFinite(win.left)&&Number.isFinite(win.top)&&Number.isFinite(win.width)&&Number.isFinite(win.height)){
        createOpts.left=Math.max(0,Math.round(win.left+(win.width-width)/2))
        createOpts.top=Math.max(0,Math.round(win.top+(win.height-height)/2))
      }
    }catch{}
  }
  await chrome.windows.create(createOpts)
}
async function loadFolder(msg,sender){
  const expectedScope=resolveSenderScope(sender.url)
  if(!expectedScope||msg.scope!==expectedScope) throw Error('工作区已切换，请刷新页面')
  if(msg.op==='pick-directory'){
    const search=new URLSearchParams({tab:sender.tab.id,doc:sender.documentId,scope:msg.scope})
    await openChoosePopup(search,sender)
    return true
  }
  const item=typeof resolveEpisodeDirectoryRecord==='function'
    ?await resolveEpisodeDirectoryRecord(msg.scope)
    :await directoryRecord(msg.scope)
  if(!item) return null
  const {dir,id}=item
  if(msg.id&&msg.id!==id) throw Error('所选目录已变化，请重新选择')
  if(await dir.queryPermission({mode:'read'})!=='granted'){
    if(msg.op==='image-file') throw Error('目录授权已失效，请重新选择')
    return {name:dir.name,permission:true}
  }
  if(msg.op==='scan-directory'){
    const {batch,issues}=await scanDirectory(dir)
    return {name:dir.name,id,issues,batch:batch.map(j=>({...j,files:j.files.map(({name,size,lastModified,type})=>({name,size,lastModified,type}))}))}
  }
  const {shot,file}=msg
  if(!shotFolder.test(shot)||!file||!/^.+\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(file.name)) throw Error('图片信息不完整')
  const folder=dir.name===shot?dir:await dir.getDirectoryHandle(shot)
  const image=await (await folder.getFileHandle(file.name)).getFile()
  if(!msg.allowLiveMeta&&(image.size!==file.size||image.lastModified!==file.lastModified)){
    throw Error('图片已变化，请重新读取目录')
  }
  const bytes=new Uint8Array(await image.slice(msg.offset,msg.offset+1024*1024).arrayBuffer())
  let s=''
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  const encoded=btoa(s)
  if(msg.allowLiveMeta){
    return {data:encoded,size:image.size,lastModified:image.lastModified,type:image.type||file.type}
  }
  return encoded
}
async function loadAssetLibrary(msg,sender){
  const expectedScope=resolveSenderScope(sender.url)
  if(!expectedScope) throw Error('请在即梦生成页或画布页操作素材库')
  if(msg.op==='pick-asset-library'){
    const search=new URLSearchParams({mode:'library',tab:sender.tab.id,doc:sender.documentId,scope:expectedScope})
    await openChoosePopup(search,sender)
    return true
  }
  const item=await directoryRecord('asset-library')
  if(!item) return null
  const {dir,id}=item
  if(msg.id&&msg.id!==id) throw Error('所选素材库目录已变化，请重新绑定')
  if(await dir.queryPermission({mode:'read'})!=='granted'){
    if(msg.op==='library-image-file') throw Error('素材库目录授权已失效，请重新绑定')
    return {name:dir.name,id,permission:true}
  }
  if(msg.op==='scan-asset-library'){
    const {name,assets}=await scanAssetLibrary(dir)
    return {name,id,assets}
  }
  const relPath=String(msg.relPath||'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'')
  const segments=relPath.split('/').filter(Boolean)
  if(!segments.length||segments.some(s=>s==='.'||s==='..')||!/^.+\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(segments[segments.length-1])){
    throw Error('素材文件路径无效')
  }
  let curDir=dir
  for(let i=0;i<segments.length-1;i++){
    curDir=await curDir.getDirectoryHandle(segments[i])
  }
  const image=await (await curDir.getFileHandle(segments[segments.length-1])).getFile()
  const offset=Math.max(0,Number(msg.offset)||0)
  const bytes=new Uint8Array(await image.slice(offset,offset+1024*1024).arrayBuffer())
  let s=''
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return {data:btoa(s),size:image.size,lastModified:image.lastModified,type:image.type||'image/png',name:image.name}
}
async function handleSaveDirectoryOp(msg,sender){
  const expectedScope=sender?.url?resolveSenderScope(sender.url):null
  if(!expectedScope){
    if(msg.op==='save-directory-status'){
      return {bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
    }
    throw Error('请在即梦生成页或画布页设置项目保存目录')
  }
  if(msg.op==='pick-save-directory'){
    const search=new URLSearchParams({mode:'savedir',tab:sender.tab.id,doc:sender.documentId,scope:expectedScope})
    await openChoosePopup(search,sender)
    return true
  }
  if(msg.op==='clear-save-directory'){
    if(typeof clearSaveDirectoryRecords==='function'){
      await clearSaveDirectoryRecords().catch(()=>{})
    }else if(typeof deleteDirectoryRecord==='function'){
      await deleteDirectoryRecord(SAVE_DIR_KEY_PREFIX+expectedScope).catch(()=>{})
      await deleteDirectoryRecord(GLOBAL_SAVE_DIR_KEY).catch(()=>{})
    }
    return {bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
  }
  if(typeof resolveSaveDirectoryRecord!=='function'){
    return {bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
  }
  const rec=await resolveSaveDirectoryRecord(expectedScope)
  if(!rec?.dir) return {bound:false,id:null,name:null,permission:false,hasEpisodesDir:false}
  let granted=false
  try{granted=(await rec.dir.queryPermission({mode:'readwrite'}))==='granted'}catch{}
  return {
    bound:true,
    id:rec.id||null,
    name:rec.dir.name,
    permission:granted,
    hasEpisodesDir:!!rec.hasEpisodesDir
  }
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(!sender.tab||sender.id!==chrome.runtime.id||!['pick-directory','scan-directory','image-file'].includes(msg.op)) return
  loadFolder(msg,sender).then(value=>reply({value}),e=>reply({error:e.message}))
  return true
})
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(!sender.tab||sender.id!==chrome.runtime.id||!['pick-asset-library','scan-asset-library','library-image-file'].includes(msg.op)) return
  loadAssetLibrary(msg,sender).then(value=>reply({value}),e=>reply({error:e.message}))
  return true
})
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(!sender.tab||sender.id!==chrome.runtime.id||!['pick-save-directory','save-directory-status','clear-save-directory'].includes(msg.op)) return
  handleSaveDirectoryOp(msg,sender).then(value=>reply({value}),e=>reply({error:e.message}))
  return true
})
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(!sender.tab||sender.id!==chrome.runtime.id) return
  if(msg.op==='download-capability'){
    reply({value:{ready:!!chrome.downloads?.download}})
    return
  }
  if(msg.op==='download-media'){
    handleDownloadMedia(msg,sender).then(value=>reply({value}),e=>reply({error:e.message}))
    return true
  }
  if(msg.op==='download-status'){
    handleDownloadStatus(msg,sender).then(value=>reply({value}),e=>reply({error:e.message}))
    return true
  }
})
