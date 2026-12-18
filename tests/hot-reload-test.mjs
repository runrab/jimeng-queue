import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import crypto from 'node:crypto'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

// 1. Test worker.js bundle digest change detection + onInstalled live re-injection
const virtualFiles=new Map([
  'manifest.json','worker.js','guard.js','preset.js','canvas.js','page.js','folder.js',
  'directory.js','progress.js','audit.js','choose.html','choose.js',
  'queue.html','style.css','queue.js','bridge.js'
].map(f=>[f,read(f)]))

let reloadCount=0,injectedCalls=[],onInstalledFn,messageListeners=[],otherTabRunning=false
const workerCtx=vm.createContext({
  Date,Promise,Array,Uint8Array,TextEncoder,URL,URLSearchParams,Error,
  crypto:crypto.webcrypto,
  setTimeout:(fn)=>setImmediate(fn),
  importScripts(){},
  fetch:async url=>{
    const clean=url.replace('chrome-extension://ext-id/','').split('?')[0]
    return {text:async()=>virtualFiles.get(clean)||''}
  },
  chrome:{
    runtime:{
      id:'ext-id',
      getURL:f=>'chrome-extension://ext-id/'+f,
      reload(){reloadCount++},
      onInstalled:{addListener(fn){onInstalledFn=fn}},
      onMessage:{addListener(fn){messageListeners.push(fn)}}
    },
    action:{onClicked:{addListener(){}}},
    tabs:{query:async()=>[{id:42}]},
    scripting:{
      executeScript:async opts=>{
        injectedCalls.push(opts)
        return [{result:otherTabRunning}]
      }
    }
  }
})
vm.runInContext(read('worker.js'),workerCtx)

function sendToWorker(msg){
  return new Promise(resolve=>{
    for(const fn of messageListeners){
      fn(msg,{tab:{id:42},id:'ext-id',url:'https://jimeng.jianying.com/ai-tool/generate?workspace=1'},resolve)
    }
  })
}

const initialPanel=await sendToWorker({op:'panel'})
assert.ok(initialPanel.digest && initialPanel.digest.length===64)

// Unchanged files -> dev-check returns changed: false, no reload, and ZERO executeScript injections
const check1=await sendToWorker({op:'dev-check',digest:initialPanel.digest})
assert.equal(check1.changed,false)
assert.equal(check1.deferred,false)
assert.equal(reloadCount,0)
assert.equal(injectedCalls.length,0,'Unchanged dev-check must not inject scripts into tabs')

// Simulate developer/Agent editing style.css on disk while another Jimeng tab is running a queue -> deferred!
virtualFiles.set('style.css',virtualFiles.get('style.css')+'\n/* live edit */')
otherTabRunning=true
const checkBusy=await sendToWorker({op:'dev-check',digest:initialPanel.digest})
assert.equal(checkBusy.changed,false)
assert.equal(checkBusy.deferred,true)
assert.equal(reloadCount,0)

// Once all Jimeng tabs are idle, dev-check triggers reload cleanly!
otherTabRunning=false
const check2=await sendToWorker({op:'dev-check',digest:initialPanel.digest})
assert.equal(check2.changed,true)
assert.notEqual(check2.digest,initialPanel.digest)
await new Promise(r=>setImmediate(r))
assert.equal(reloadCount,1)

// Simulate Chrome firing onInstalled right after reload -> re-injects Isolated + Main world scripts without page refresh!
injectedCalls.length=0
onInstalledFn()
await new Promise(r=>setImmediate(r))
assert.equal(injectedCalls.length,3)
assert.deepEqual([...injectedCalls[1].files],['guard.js','preset.js','canvas.js','page.js','folder.js','progress.js','audit.js','queue.js'])
assert.equal(injectedCalls[2].world,'MAIN')
assert.deepEqual([...injectedCalls[2].files],['bridge.js'])
console.log('PASS: worker.js detects disk edits via SHA-256 digest, reloads extension, and re-injects open Jimeng tabs in-place')
