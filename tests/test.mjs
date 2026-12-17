import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'

const source=fs.readFileSync(new URL('../extension/queue.js',import.meta.url),'utf8')
let now=0,clicks=0,polls=0,uploaded=0,abort=false,isOccupied=false
const context=vm.createContext({
  Date:{now:()=>now},Math,Error,Set,
  cfg:{timeout:60,maxTimeout:360,delay:1,jimeng:true,remove:'remove'},
  render(){},say(){},recordLog(){},markers(){},
  jobs:[],watching:new Set(),
  stopped:false,active:true,clearing:false,waitingForVideo:false,
  scope:'default',folderId:null,log:null,
  cleanStep:()=>'done',restartClear:async()=>null,
  resetFill(j){Object.assign(j,{written:false,filled:false,prepared:false,transferred:0,readyAt:0,reviewImages:false,folded:false})},
  wait:async ms=>{now+=Math.max(0,ms)},
  call:(op,data)=>{
    if(op==='occupied') return isOccupied
    if(op==='remove') return 'empty'
    if(op==='upload'){uploaded+=data.length;return data.length}
    if(op==='quote') return !isOccupied
    if(op==='submit'){
      clicks++
      polls=0
      if(abort) context.stopped=true
      return {old:['old'],oldKeys:['k0'],draft:null}
    }
    if(op==='poll'){
      if(isOccupied) return []
      return ++polls<2?['old']:['old','vid-'+clicks]
    }
    if(op==='busy') return false
    return true
  }
})
const startIdx=source.indexOf('async function processJob')
const endIdx=source.indexOf('async function watchResult')
vm.runInContext(source.slice(startIdx,endIdx),context)

// 1. Pause & resume without duplicate submission
const first={files:[{name:'1.png'}],name:'S01',prompt:'p1'}
const second={files:[{name:'2.png'},{name:'3.png'}],name:'S02',prompt:'p2'}
context.jobs.push(first,second)
abort=true
await assert.rejects(context.processJob(first),/暂停/)
assert.equal(first.sent,true)
assert.equal(clicks,1)
abort=context.stopped=false
await context.processJob(first)
assert.equal(first.done,true)
assert.equal(clicks,1) // resumed waiting without re-submitting!
await context.processJob(second)
assert.equal(second.done,true)
assert.deepEqual([clicks,uploaded],[2,3])
console.log('PASS: serial execution and pause/resume without duplicate submission')

// 2. Crowded 0-credit queue taking 75 minutes (> 60 min default timeout!) succeeds!
const crowded={files:[{name:'1.png'}],name:'S20',prompt:'crowded-shot'}
context.jobs.push(crowded)
let elapsedMinutes=0
context.call=(op,data)=>{
  if(op==='occupied') return isOccupied
  if(op==='remove') return 'empty'
  if(op==='upload') return data.length
  if(op==='quote') return true
  if(op==='submit'){
    clicks++
    isOccupied=true
    elapsedMinutes=0
    return {old:[],oldKeys:[],draft:null}
  }
  if(op==='poll'){
    elapsedMinutes+=(2500/60000)
    if(elapsedMinutes<75) return []
    isOccupied=false
    return ['vid-crowded']
  }
  if(op==='busy') return false
  return true
}
await context.processJob(crowded,'auto')
assert.equal(crowded.done,true)
console.log('PASS: 75-minute crowded 0-credit queue auto-extends deadline while occupied and completes cleanly')

// 3. Unoccupied stall still times out within idle window (does not hang forever)
const stalled={files:[{name:'1.png'}],name:'S21',prompt:'stalled-shot'}
isOccupied=false
context.call=(op,data)=>{
  if(op==='occupied') return false
  if(op==='remove') return 'empty'
  if(op==='upload') return data.length
  if(op==='quote') return true
  if(op==='submit') return {old:[],oldKeys:[],draft:null}
  if(op==='poll') return [] // never produces video while unoccupied
  if(op==='busy') return false
  return true
}
await assert.rejects(context.processJob(stalled,'auto'),/已超时/)
console.log('PASS: unoccupied missing-video stall still times out safely')

// 4. 24-hour endurance: 4-hour system sleep wakeup jump + 7-hour (>360m old cap!) crowded overnight queue + temporary SPA route detour
context.cfg.maxTimeout=1440
const overnight={files:[{name:'01_ENV26-客厅空镜.png'}],name:'S39',prompt:'overnight-24h-shot'}
context.jobs.push(overnight)
let pollTicks=0,routeChecks=0,sleepInjected=false,onRoute=true
const origWait=context.wait
context.wait=async ms=>{
  if(overnight.sent&&!sleepInjected){
    sleepInjected=true
    // Simulate macOS sleeping for 4 hours (240 minutes) mid-wait!
    now+=240*60000
  }else{
    // Simulate 20-minute crowded queue intervals between checks while occupied (total > 7 hours!)
    await origWait(overnight.sent&&isOccupied&&pollTicks<10?20*60000:ms)
  }
}
context.call=(op,data)=>{
  if(op==='routeOk'){
    routeChecks++
    // Simulate user temporarily clicking away to /ai-tool/home for 2 ticks, then returning
    if(routeChecks===3||routeChecks===4) return false
    return onRoute
  }
  if(op==='occupied') return isOccupied
  if(op==='remove') return 'empty'
  if(op==='upload') return data.length
  if(op==='quote') return true
  if(op==='submit'){
    isOccupied=true
    pollTicks=0
    routeChecks=0
    return {old:[],oldKeys:[],draft:null}
  }
  if(op==='poll'){
    pollTicks++
    if(pollTicks<10) return []
    isOccupied=false
    return ['vid-overnight-s39']
  }
  if(op==='busy') return false
  return true
}
onRoute=true
await context.processJob(overnight,'auto')
context.wait=origWait
assert.equal(overnight.done,true)
console.log('PASS: 4-hour OS sleep wakeup + 7-hour overnight crowded queue + temporary SPA route detour completes cleanly')
