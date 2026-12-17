const shotFolder=/^(?!.*(?:(?:^|[-_ ])(?:old|bak|backup|archive|tmp|temp)(?:$|[-_ ])|旧版|备份|废弃|归档))(?:s\d+(?:[-_ ][^/\\]+)?|\d+[-_ ][^/\\]+)$/i
const byNumber=(a,b)=>a.localeCompare(b,'zh-CN',{numeric:true})||a.localeCompare(b)
function frameRoleRank(filename){
  const stem=String(filename||'').replace(/\.[^.]+$/,'')
  if(/(?:^|[-_.\s])(first|start|begin|head|frame1|f1)(?:[-_.\s]|$)|首帧|起始帧|第一帧|开头帧/i.test(stem)) return -1
  if(/(?:^|[-_.\s])(last|end|finish|tail|frame2|f2)(?:[-_.\s]|$)|尾帧|结束帧|最后一帧|结尾帧/i.test(stem)) return 1
  return 0
}
function compareShotImages(aName,bName){
  if(/^\d+/.test(aName)&&/^\d+/.test(bName)) return byNumber(aName,bName)
  const ra=frameRoleRank(aName),rb=frameRoleRank(bName)
  if(ra!==rb) return ra-rb
  return byNumber(aName,bName)
}
async function readShots(groups){
  const batch=[],issues=[]
  for(const name of [...groups.keys()].filter(n=>shotFolder.test(n)).sort(byNumber)){
    const files=groups.get(name).filter(f=>!f.name.startsWith('.'))
    const images=files.filter(f=>/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name))
      .sort((a,b)=>compareShotImages(a.name,b.name))
    const texts=files.filter(f=>/\.txt$/i.test(f.name))
    const preferred=texts.filter(f=>/^(prompt|提示词|s\d+[-_ ]?提示词)\.txt$/i.test(f.name))
    const candidates=preferred.length ? preferred : texts
    if(candidates.length!==1 || !images.length){
      issues.push(name+'：'+[!images.length?'缺少图片':'',!texts.length?'缺少 TXT':candidates.length>1?'多份提示词无法区分':''].filter(Boolean).join('，'))
      continue
    }
    const txt=candidates[0],prompt=(await txt.text()).trim()
    if(!prompt || prompt.includes('\uFFFD')){
      issues.push(name+'：提示词为空或编码异常，请保存为 UTF-8')
      continue
    }
    batch.push({name,prompt,source:txt.name,files:images})
  }
  if(!batch.length&&!issues.length) throw Error('请选择直接包含 S01、S02 等子文件夹的上级目录')
  return {batch,issues}
}
async function scanDirectory(root){
  const groups=new Map()
  const entries=shotFolder.test(root.name)?[root]:root.values()
  for await(const entry of entries){
    if(entry.kind!=='directory'||!shotFolder.test(entry.name)) continue
    const files=[]
    for await(const item of entry.values()){
      if(item.kind==='file' && /\.(txt|png|jpe?g|webp|avif|gif|bmp)$/i.test(item.name)) files.push(await item.getFile())
    }
    groups.set(entry.name,files)
  }
  return readShots(groups)
}
async function scanFiles(files){
  const groups=new Map()
  for(const file of files){
    const parts=file.webkitRelativePath.split('/')
    const single=shotFolder.test(parts[0])
    const name=single?parts[0]:parts[1]
    if(parts.length!==(single?2:3)||!shotFolder.test(name)) continue
    if(!groups.has(name)) groups.set(name,[])
    groups.get(name).push(file)
  }
  return readShots(groups)
}
const assetLibrarySkipDir=/^(?:\.|old|bak|backup|archive|tmp|temp|node_modules|dist|__pycache__|旧版|备份|废弃|归档)$/i
async function scanAssetLibrary(root,maxDepth=5,maxFiles=2000){
  const assets=[]
  async function walk(dir,prefix,depth){
    if(depth>maxDepth||assets.length>=maxFiles) return
    for await(const entry of dir.values()){
      if(assets.length>=maxFiles) break
      if(!entry?.name||entry.name.startsWith('.')) continue
      if(entry.kind==='directory'){
        if(assetLibrarySkipDir.test(entry.name)) continue
        await walk(entry,prefix?prefix+'/'+entry.name:entry.name,depth+1)
      }else if(entry.kind==='file'&&/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(entry.name)){
        const file=await entry.getFile()
        assets.push({
          name:entry.name,
          relPath:prefix?prefix+'/'+entry.name:entry.name,
          size:file.size,
          lastModified:file.lastModified,
          type:file.type||'image/png'
        })
      }
    }
  }
  await walk(root,'',0)
  assets.sort((a,b)=>byNumber(a.name,b.name)||byNumber(a.relPath,b.relPath))
  return {name:root.name,assets}
}
