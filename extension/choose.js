const args=new URLSearchParams(location.search)
const rawMode=args.get('mode')
const mode=rawMode==='library'?'library':(rawMode==='savedir'?'savedir':'episode')
const scope=args.get('scope'),docId=args.get('doc'),tabId=Number(args.get('tab'))
const recordKey=mode==='library'?'asset-library':(mode==='savedir'?(SAVE_DIR_KEY_PREFIX+(scope||'default')):scope)
const btn=document.getElementById('pick'),reuse=document.getElementById('reuse'),info=document.getElementById('info')
const heading=document.querySelector('h3')
const subtitle=document.getElementById('subtitle')
const modeBadge=document.getElementById('modeBadge')
const lastCard=document.getElementById('lastCard')
const lastLabel=document.getElementById('lastLabel')
const lastName=document.getElementById('lastName')
const statusBox=document.getElementById('statusBox')
const statusSpinner=document.getElementById('statusSpinner')
const footTip=document.getElementById('footTip')

document.body.dataset.mode=mode

function setStatus(text,tone='normal'){
  if(!text){
    if(statusBox) statusBox.hidden=true
    info.textContent=''
    return
  }
  info.textContent=text
  if(statusBox){
    statusBox.hidden=false
    statusBox.dataset.tone=tone
  }
  if(statusSpinner) statusSpinner.hidden=tone!=='loading'
}

if(mode==='library'){
  document.title='镜队 · 绑定素材库'
  if(modeBadge) modeBadge.textContent='参考素材库'
  if(heading) heading.textContent='选择参考素材库目录'
  if(subtitle) subtitle.textContent='递归索引该目录中的参考图片（PNG/JPG/WEBP），供补镜速填自动按 @文件名 / @角色编号 匹配上传。'
  if(lastLabel) lastLabel.textContent='上次绑定的素材库'
  if(footTip) footTip.textContent='按 Esc 可关闭 · 仅本地只读索引，不上传云端'
}else if(mode==='savedir'){
  document.title='镜队 · 项目保存目录'
  if(modeBadge) modeBadge.textContent='自动下载到项目'
  if(heading) heading.textContent='选择项目保存目录'
  if(subtitle) subtitle.textContent='生成完成后的无水印成片将直接写入此目录：选择项目根目录或 episodes/ 会自动归入 episodes/EPxxx/videos/（图片归入 images/），同名自动递增 _v002 不覆盖旧片。'
  if(lastLabel) lastLabel.textContent='上次绑定的保存目录'
  if(footTip) footTip.textContent='按 Esc 可关闭 · 仅向所选项目目录写入成片，随时可恢复默认下载目录'
}

let last
async function choose(saved){
  btn.disabled=reuse.disabled=true
  try{
    const pickerId=mode==='library'?'jingdui-assets':(mode==='savedir'?'jingdui-savedir':'jingdui-episode')
    const permMode=mode==='savedir'?'readwrite':'read'
    const dir=saved?last.dir:await showDirectoryPicker({id:pickerId,mode:permMode,...(last?{startIn:last.dir}:{})})
    if(await dir.requestPermission({mode:permMode})!=='granted') throw Error(mode==='savedir'?'未获得写入权限，请重新选择目录':'未授权，请重新选择文件夹')
    const same=last&&await dir.isSameEntry(last.dir).catch(()=>false)
    const id=same?last.id:crypto.randomUUID()
    setStatus(mode==='savedir'?('正在绑定保存目录 '+dir.name+' …'):('正在读取 '+dir.name+' …'),'loading')
    if(mode==='savedir'){
      let hasEpisodesDir=false
      try{
        await dir.getDirectoryHandle('episodes',{create:false})
        hasEpisodesDir=true
      }catch{}
      const savedRec={dir,id,name:dir.name,hasEpisodesDir,updatedAt:Date.now()}
      await directoryRecord(recordKey,savedRec)
      await directoryRecord(GLOBAL_SAVE_DIR_KEY,savedRec)
      await chrome.tabs.sendMessage(tabId,{op:'save-dir-updated',scope,id,name:dir.name,hasEpisodesDir},{documentId:docId}).catch(()=>{})
      window.close()
      return
    }
    if(mode==='library'){
      const {assets}=await scanAssetLibrary(dir)
      if(!assets.length) throw Error('目录内未找到可用图片（PNG/JPG/WEBP）')
      await directoryRecord(recordKey,{dir,id})
      const ok=await chrome.tabs.sendMessage(tabId,{op:'load-asset-library',id},{documentId:docId})
      if(!ok){
        if(last) await directoryRecord(recordKey,last)
        throw Error('暂时无法载入素材库，请重试')
      }
      window.close()
      return
    }
    const {batch,issues}=await scanDirectory(dir)
    if(!batch.length) throw Error(issues[0]||'没有可用镜头')
    const savedRec={dir,id,updatedAt:Date.now()}
    await directoryRecord(recordKey,savedRec)
    await directoryRecord(GLOBAL_EPISODE_KEY,savedRec)
    const ok=await chrome.tabs.sendMessage(tabId,{op:'load-directory',scope,id},{documentId:docId})
    if(!ok){
      if(last) await directoryRecord(recordKey,last)
      throw Error('暂时无法载入，请等当前操作结束后再试')
    }
    window.close()
  }catch(e){
    if(e.name!=='AbortError'){
      setStatus(e.message,'error')
    }else if(last){
      setStatus('')
    }
    btn.disabled=reuse.disabled=false
  }
}

btn.onclick=()=>choose(false)
reuse.onclick=()=>choose(true)
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    e.preventDefault()
    window.close()
  }
})

;(mode==='library'
  ?directoryRecord(recordKey)
  :(mode==='savedir'?resolveSaveDirectoryRecord(scope):resolveEpisodeDirectoryRecord(recordKey))
).then(record=>{
  last=record
  if(last){
    reuse.hidden=false
    if(lastCard) lastCard.hidden=false
    if(lastName){
      lastName.textContent=last.dir.name
      lastName.title=last.dir.name
    }
    reuse.textContent=mode==='library'?'继续使用上次素材库':(mode==='savedir'?'重新授权上次项目目录':'使用上次目录')
    btn.textContent=mode==='library'?'选择其他素材库':(mode==='savedir'?'选择其他项目目录':'选择其他目录')
    setStatus('')
  }else{
    setStatus(
      mode==='library'?'尚未绑定素材库，点击下方按钮选择文件夹。':
      mode==='savedir'?'尚未绑定项目目录，请选择项目文件夹（如 projects/demo-drama 或 episodes/EP001/videos）。':
      '尚未记录目录，点击下方按钮选择分集或单镜文件夹。',
      'normal'
    )
  }
  btn.disabled=false
}).catch(()=>{
  setStatus(mode==='library'
    ?'目录记忆暂不可用，请使用补镜面板中的「选图」或重新选择。'
    :mode==='savedir'
      ?'目录记忆暂不可用，请直接点击下方按钮选择项目目录。'
      :'目录记忆暂不可用，请按住 Shift 点击插件的选择文件夹。','error')
})
