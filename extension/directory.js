// Extension origin only. Never store directory handles on the host website.
const GLOBAL_EPISODE_KEY='episode-default'
const SAVE_DIR_KEY_PREFIX='save-dir:'
const GLOBAL_SAVE_DIR_KEY='save-dir-default'
async function openFolderDb(){
  return await new Promise((resolve,reject)=>{
    const open=indexedDB.open('jingdui-folders',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('folders')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
}
async function directoryRecord(scope,entry){
  const db=await openFolderDb()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders',entry?'readwrite':'readonly')
      const store=tx.objectStore('folders')
      const req=entry?store.put(entry,scope):store.get(scope)
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
async function deleteDirectoryRecord(key){
  const db=await openFolderDb()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readwrite')
      const store=tx.objectStore('folders')
      store.delete(key)
      tx.oncomplete=()=>resolve(true)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
async function clearSaveDirectoryRecords(){
  const db=await openFolderDb()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readwrite')
      const store=tx.objectStore('folders')
      const keysReq=store.getAllKeys()
      keysReq.onsuccess=()=>{
        for(const k of keysReq.result||[]){
          if(k===GLOBAL_SAVE_DIR_KEY||String(k).startsWith(SAVE_DIR_KEY_PREFIX)) store.delete(k)
        }
      }
      tx.oncomplete=()=>resolve(true)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
async function resolveSaveDirectoryRecord(scope){
  const db=await openFolderDb()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readonly')
      const store=tx.objectStore('folders')
      const keysReq=store.getAllKeys()
      const valsReq=store.getAll()
      tx.oncomplete=()=>{
        const keys=keysReq.result||[]
        const vals=valsReq.result||[]
        const byKey=new Map()
        for(let i=0;i<keys.length;i++) byKey.set(keys[i],vals[i])
        const scopedKey=scope?(SAVE_DIR_KEY_PREFIX+scope):null
        if(scopedKey&&byKey.get(scopedKey)?.dir) return resolve(byKey.get(scopedKey))
        if(byKey.get(GLOBAL_SAVE_DIR_KEY)?.dir) return resolve(byKey.get(GLOBAL_SAVE_DIR_KEY))
        let best=null
        for(const [k,v] of byKey){
          if(!String(k).startsWith(SAVE_DIR_KEY_PREFIX)||!v?.dir) continue
          if(!best||(Number(v.updatedAt)||0)>=(Number(best.updatedAt)||0)) best=v
        }
        resolve(best)
      }
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
async function resolveEpisodeDirectoryRecord(scope){
  const db=await openFolderDb()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readonly')
      const store=tx.objectStore('folders')
      const keysReq=store.getAllKeys()
      const valsReq=store.getAll()
      tx.oncomplete=()=>{
        const keys=keysReq.result||[]
        const vals=valsReq.result||[]
        const byKey=new Map()
        for(let i=0;i<keys.length;i++) byKey.set(keys[i],vals[i])
        if(scope&&byKey.get(scope)?.dir) return resolve(byKey.get(scope))
        if(byKey.get(GLOBAL_EPISODE_KEY)?.dir) return resolve(byKey.get(GLOBAL_EPISODE_KEY))
        let best=null
        for(const [k,v] of byKey){
          if(k==='asset-library'||k===GLOBAL_EPISODE_KEY||k===GLOBAL_SAVE_DIR_KEY||String(k).startsWith(SAVE_DIR_KEY_PREFIX)||!v?.dir) continue
          if(!best||(Number(v.updatedAt)||0)>=(Number(best.updatedAt)||0)) best=v
        }
        resolve(best)
      }
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
