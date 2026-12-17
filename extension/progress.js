async function dirRequest(op,scope,data={}){
  let res,lastErr
  const delays=[250,500,1000,1800,2800]
  for(let attempt=0;attempt<delays.length;attempt++){
    try{
      res=await chrome.runtime.sendMessage({op,scope,...data})
      if(res) break
    }catch(e){
      lastErr=e
      if(!/Receiving end does not exist|message port closed|Could not establish connection/i.test(e?.message||'')) throw e
    }
    await new Promise(r=>setTimeout(r,delays[attempt]))
  }
  if(!res||res.error) throw Error(res?.error||lastErr?.message||'未能读取目录，请重新选择')
  return res.value
}
async function getImages(job,scope,id,check){
  if(Array.isArray(job?._prefetchedFiles)&&job._prefetchedFiles.length===job.files.length){
    return job._prefetchedFiles
  }
  const hasRealFiles=Array.isArray(job?.files)&&job.files.length>0&&
    job.files.every(f=>f&&(typeof File!=='undefined'&&f instanceof File||typeof f.arrayBuffer==='function'||typeof f.slice==='function'))
  if(!id||job?.isPatch||job?.source==='agent'||hasRealFiles) return job.files
  const files=[]
  for(const f of job.files){
    const parts=[]
    let totalSize=f.size
    let liveType=f.type
    let liveMod=f.lastModified
    for(let offset=0;offset<totalSize;offset+=1024*1024){
      if(typeof check==='function') check()
      const resp=await dirRequest('image-file',scope,{id,shot:job.name,file:f,offset,allowLiveMeta:true})
      const b64=typeof resp==='string'?resp:resp?.data
      if(resp&&typeof resp==='object'&&typeof resp.size==='number'&&resp.size>0){
        totalSize=resp.size
        if(resp.type) liveType=resp.type
        if(resp.lastModified) liveMod=resp.lastModified
      }
      const str=atob(b64||'')
      if(str.length!==Math.min(1024*1024,totalSize-offset)) throw Error('图片读取不完整，请重新选择目录')
      parts.push(Uint8Array.from(str,ch=>ch.charCodeAt(0)))
    }
    if(!parts.length) throw Error('空图片 · '+f.name)
    files.push(new File(parts,f.name,{type:liveType,lastModified:liveMod}))
  }
  return files
}
async function getLibraryImageFile(asset,scope,libraryId,check){
  if(asset?.file) return asset.file
  const parts=[]
  let totalSize=Math.max(1,Number(asset?.size)||0)
  let liveType=asset?.type||'image/png'
  let liveMod=asset?.lastModified||Date.now()
  let liveName=asset?.name||'ref.png'
  for(let offset=0;offset<totalSize;offset+=1024*1024){
    if(typeof check==='function') check()
    const resp=await dirRequest('library-image-file',scope,{id:libraryId,relPath:asset.relPath,offset})
    const b64=typeof resp==='string'?resp:resp?.data
    if(resp&&typeof resp==='object'){
      if(typeof resp.size==='number'&&resp.size>0) totalSize=resp.size
      if(resp.type) liveType=resp.type
      if(resp.lastModified) liveMod=resp.lastModified
      if(resp.name) liveName=resp.name
    }
    const str=atob(b64||'')
    if(!str.length&&offset===0) throw Error('空素材 · '+liveName)
    if(str.length) parts.push(Uint8Array.from(str,ch=>ch.charCodeAt(0)))
    if(str.length<1024*1024) break
  }
  if(!parts.length) throw Error('空素材 · '+liveName)
  return new File(parts,liveName,{type:liveType,lastModified:liveMod})
}
async function fingerprint(value){
  const raw=JSON.stringify(value)
  if(typeof crypto!=='undefined'&&crypto?.subtle?.digest&&typeof TextEncoder==='function'){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  }
  let h1=0x811c9dc5,h2=0x01000193
  for(let i=0;i<raw.length;i++){
    const c=raw.charCodeAt(i)
    h1=Math.imul(h1^c,0x01000193)
    h2=Math.imul(h2^c,0x85ebca6b)
  }
  return (h1>>>0).toString(16).padStart(8,'0')+(h2>>>0).toString(16).padStart(8,'0')
}
const progressLocks=new Map()
function withProgressLock(lockName,fn){
  const prev=progressLocks.get(lockName)||Promise.resolve()
  const run=prev.then(fn,fn)
  progressLocks.set(lockName,run.catch(()=>{}))
  if(typeof navigator!=='undefined'&&navigator?.locks?.request){
    return navigator.locks.request(lockName,()=>run)
  }
  return run
}
// Never persist prompts or image bytes. A durable intent precedes each click.
// All writers (including watchers and other tabs) must agree on the revision.
async function openLog(scope,name,batch,id){
  const signature=await fingerprint([name,batch.map(j=>[j.name,j.prompt,j.files.map(f=>[f.name,f.size,f.lastModified])])])
  const key='progress2:'+scope+':'+(id||signature)
  const read=async()=>(await chrome.storage.local.get(key))[key]||{rev:0,seq:0,shots:{},signature}
  let data=await read()
  const change=fn=>withProgressLock('jingdui:'+key,async()=>{
    const next=await read()
    if(next.rev!==data.rev) throw Error('进度已在其他页面更新，请刷新核对，勿重复提交')
    fn(next)
    next.rev++
    await chrome.storage.local.set({[key]:next})
    data=next
  })
  return {
    get changed(){return signature!==data.signature},
    get pending(){return Object.keys(data.shots).filter(n=>data.shots[n].state==='pending')},
    get failed(){
      return Object.keys(data.shots)
        .filter(n=>data.shots[n].state==='failed')
        .sort((a,b)=>data.shots[a].seq-data.shots[b].seq)
    },
    get accepted(){
      return Object.keys(data.shots)
        .filter(n=>data.shots[n].state==='accepted'||data.shots[n].state==='done')
        .sort((a,b)=>data.shots[a].seq-data.shots[b].seq)
    },
    get last(){
      return Object.keys(data.shots).filter(n=>data.shots[n].state!=='pending').sort((a,b)=>data.shots[b].seq-data.shots[a].seq)[0]
    },
    get lastInfo(){
      const n=this.last
      return n?{name:n,...data.shots[n]}:null
    },
    shotInfo(n){
      return data.shots[n]?{...data.shots[n]}:null
    },
    next(){
      if(signature!==data.signature||this.pending.length) return -1
      if(!this.last) return 0
      const index=batch.findIndex(j=>j.name===this.last)
      return index<0?-1:index+1
    },
    async reset(){
      await change(d=>{d.shots={};d.signature=signature})
    },
    async begin(job,meta={}){
      const now=meta.intentAt||Date.now()
      await change(d=>{
        if(d.signature!==signature) throw Error('目录已变化，请先选择起点')
        const previous=d.shots[job.name]
        if(previous?.state==='pending') throw Error(job.name+' 提交状态未知，请先核对')
        d.shots[job.name]={
          seq:++d.seq,
          state:'pending',
          intentAt:now,
          submittedAt:null,
          acceptedAt:null,
          doneAt:null,
          auditId:meta.auditId||null,
          previous:previous||null
        }
      })
      job.ticket=data.shots[job.name].seq
    },
    async stampSubmitted(name,ticket,submittedAt=Date.now(),auditId=null){
      await change(d=>{
        const entry=d.shots[name]
        if(!entry||(ticket!=null&&entry.seq!==ticket)) throw Error('提交记录已变化，请核对')
        entry.submittedAt=submittedAt
        if(auditId) entry.auditId=auditId
      })
    },
    async update(name,state,ticket,meta={}){
      const now=meta.at||Date.now()
      await change(d=>{
        const entry=d.shots[name]
        if(!entry||(ticket!=null&&entry.seq!==ticket)) throw Error('提交记录已变化，请核对')
        if(state==='cancel'){
          if(entry.previous) d.shots[name]=entry.previous
          else delete d.shots[name]
        }else{
          d.shots[name]={
            seq:entry.seq,
            state,
            intentAt:entry.intentAt||null,
            submittedAt:meta.submittedAt||entry.submittedAt||null,
            acceptedAt:state==='accepted'?(meta.acceptedAt||entry.acceptedAt||now):(entry.acceptedAt||null),
            doneAt:state==='done'?(meta.doneAt||now):(entry.doneAt||null),
            failedAt:state==='failed'?(meta.failedAt||now):(state==='done'?null:(entry.failedAt||null)),
            error:state==='failed'?(meta.error||null):null,
            auditId:meta.auditId||entry.auditId||null
          }
        }
      })
    },
    async forceState(name,targetState,meta={}){
      const now=meta.at||Date.now()
      await change(d=>{
        const prev=d.shots[name]
        if(targetState==='reset'||targetState==='cancel'){
          delete d.shots[name]
          return
        }
        const seq=prev?.seq||++d.seq
        d.shots[name]={
          seq,
          state:targetState,
          intentAt:prev?.intentAt||meta.submittedAt||now,
          submittedAt:meta.submittedAt||prev?.submittedAt||now,
          acceptedAt:targetState==='failed'?(prev?.acceptedAt||null):(prev?.acceptedAt||now),
          doneAt:targetState==='done'?(meta.doneAt||now):(targetState==='failed'?null:(prev?.doneAt||null)),
          failedAt:targetState==='failed'?(meta.failedAt||now):null,
          error:targetState==='failed'?(meta.error||null):null,
          auditId:meta.auditId||prev?.auditId||null
        }
      })
    }
  }
}
