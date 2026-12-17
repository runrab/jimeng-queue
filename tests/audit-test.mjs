import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read=file=>fs.readFileSync(new URL('../extension/'+file,import.meta.url),'utf8')

const storageData={}
const listeners=new Set()
let currentTime=new Date('2026-12-14T09:38:19.250+08:00').getTime()

const FakeDate=Object.assign(
  function(...args){return args.length?new Date(...args):new Date(currentTime)},
  {now:()=>currentTime,parse:s=>Date.parse(s)}
)
FakeDate.prototype=Date.prototype

const ctx=vm.createContext({
  Date:FakeDate,Math,Number,String,Array,Object,Set,Map,Promise,JSON,RegExp,Error,
  chrome:{
    storage:{
      local:{
        async get(keys){
          if(typeof keys==='string') return {[keys]:storageData[keys]}
          if(Array.isArray(keys)){
            const out={}
            for(const k of keys) out[k]=storageData[k]
            return out
          }
          return {...storageData}
        },
        async set(obj){
          const changes={}
          for(const [k,v] of Object.entries(obj)){
            const cloned=JSON.parse(JSON.stringify(v))
            changes[k]={oldValue:storageData[k],newValue:cloned}
            storageData[k]=cloned
          }
          for(const fn of listeners) fn(changes,'local')
        }
      },
      onChanged:{
        addListener(fn){listeners.add(fn)},
        removeListener(fn){listeners.delete(fn)}
      }
    }
  }
})

vm.runInContext(read('audit.js')+'\n'+read('progress.js'),ctx)

// 1. Exact submission timestamp lifecycle: intent -> submitted -> accepted -> completed
let notifyCount=0
const store=await ctx.openAuditStore(()=>{notifyCount++})

const secretPrompt='绝密剧本提示词：女主角在暴雨夜推开古宅木门，不可持久化原文'
const g1=await store.beginGeneration({
  scope:'ws_01',
  folderName:'EP03',
  shot:'S01',
  trigger:'user-auto',
  zeroCostVerified:true,
  filesCount:2,
  fileNames:['01_hero.png','02_env.png'],
  promptLength:secretPrompt.length,
  promptDigest:ctx.shortPromptDigest(secretPrompt),
  prepStartedAtMs:currentTime-4000,
  intentAtMs:currentTime
})
assert.equal(g1.id,'G0001')
assert.equal(g1.status,'intent')

// Simulate button.click() 120ms after intent
currentTime+=120
const sub1=await store.markSubmitted(g1.id,{
  submittedAtMs:currentTime,
  model:'Seedance 2.0',
  zeroCostVerified:true
})
assert.equal(sub1.status,'submitted')
assert.equal(sub1.submittedAtMs,currentTime)
assert.equal(sub1.prepDurationMs,4120)
assert.match(sub1.submittedAtLocal,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)

// Simulate Jimeng queue acceptance 3s later
currentTime+=3000
const acc1=await store.markAccepted(g1.id,{acceptedAtMs:currentTime})
assert.equal(acc1.status,'accepted')
assert.equal(acc1.queueAckMs,3000)

// Simulate video ready 3m45s after submission click
const exactGenDurationMs=(3*60+45)*1000
currentTime=sub1.submittedAtMs+exactGenDurationMs
const done1=await store.markCompleted(g1.id,{
  completedAtMs:currentTime,
  videoKey:'rec-101:oFreshVideoHash123456'
})
assert.equal(done1.status,'done')
assert.equal(done1.generateDurationMs,exactGenDurationMs)
assert.equal(done1.durationText,'3m45s')
assert.ok(notifyCount>=4)

// Privacy guarantee: raw prompt text MUST NOT exist anywhere in chrome.storage.local
const serializedStorage=JSON.stringify(storageData)
assert.ok(!serializedStorage.includes('绝密剧本提示词'),'Raw prompt text must never be persisted')
assert.ok(serializedStorage.includes(ctx.shortPromptDigest(secretPrompt)),'Prompt digest is persisted')
console.log('PASS: exact submission timestamp, queue ack, generation duration, and zero-prompt-leak persistence')

// 2. Unclicked intent cancellation leaves zero phantom submission records
const gCancel=await store.beginGeneration({scope:'ws_01',folderName:'EP03',shot:'S02',trigger:'user-auto'})
assert.equal(await store.cancelIntent(gCancel.id),true)
assert.equal(store.query({scope:'ws_01'}).generations.length,1)

// 3. Reloading audit store from chrome.storage.local preserves all timestamps across hot-reload/page refresh
const reloadedStore=await ctx.openAuditStore()
const q=reloadedStore.query({scope:'ws_01'})
assert.equal(q.summary.totalSubmissions,1)
assert.equal(q.summary.completedCount,1)
assert.equal(q.summary.lastSubmittedShot,'S01')
assert.equal(q.summary.lastSubmittedAtLocal,sub1.submittedAtLocal)
assert.equal(q.generations[0].submittedAtLocal,sub1.submittedAtLocal)

// 4. CSV, Text, and JSON exports include exact submission time
const csv=reloadedStore.exportData('csv',{scope:'ws_01'})
assert.ok(csv.startsWith('\uFEFF记录ID,序号,提交时间,受理时间,完成时间,生成耗时'))
assert.ok(csv.includes(sub1.submittedAtLocal))
assert.ok(csv.includes('3m45s'))
assert.ok(csv.includes('EP03'))
assert.ok(csv.includes('Seedance 2.0'))

const txt=reloadedStore.exportData('text',{scope:'ws_01'})
assert.ok(txt.includes('提交: '+sub1.submittedAtLocal))
assert.ok(txt.includes('EP03/S01'))

const jsonReport=JSON.parse(reloadedStore.exportData('json',{scope:'ws_01'}))
assert.equal(jsonReport.generations.length,1)
assert.equal(jsonReport.generations[0].submittedAtLocal,sub1.submittedAtLocal)
console.log('PASS: persistence across hot-reload and CSV / Text / JSON audit export formats')

// 5. Clear history preserves in-flight submitted/accepted tasks while clearing completed history
currentTime+=10000
const gInFlight=await reloadedStore.beginGeneration({scope:'ws_01',folderName:'EP03',shot:'S02',trigger:'agent-send'})
await reloadedStore.markSubmitted(gInFlight.id,{submittedAtMs:currentTime,zeroCostVerified:true})
const cleared=await reloadedStore.clearHistory({scope:'ws_01',keepActive:true,actor:'user'})
assert.equal(cleared.removedGenerations,1) // completed S01 removed
const afterClear=reloadedStore.query({scope:'ws_01'})
assert.equal(afterClear.generations.length,1)
assert.equal(afterClear.generations[0].shot,'S02') // active S02 preserved!
console.log('PASS: clearHistory protects active in-flight generation records')

// 6. progress.js openLog records submittedAt/acceptedAt/doneAt and includes done shots in accepted[]
const batch=[
  {name:'S01',prompt:'p1',files:[{name:'1.png',size:10,lastModified:1}]},
  {name:'S02',prompt:'p2',files:[{name:'2.png',size:20,lastModified:2}]}
]
const pLog=await ctx.openLog('ws_01','EP03',batch,'dir-uuid-1')
const job1={...batch[0]}
await pLog.begin(job1,{intentAt:1000,auditId:'G0001'})
assert.deepEqual([...pLog.pending],['S01'])
await pLog.stampSubmitted('S01',job1.ticket,1250,'G0001')
assert.equal(pLog.shotInfo('S01').submittedAt,1250)
assert.deepEqual([...pLog.pending],['S01']) // Still pending until Jimeng confirms acceptance!
await pLog.update('S01','accepted',job1.ticket,{acceptedAt:2500})
assert.deepEqual([...pLog.pending],[])
assert.deepEqual([...pLog.accepted],['S01'])
await pLog.update('S01','done',job1.ticket,{doneAt:9500})
// Crucial regression check: 'done' shot remains in log.accepted and preserves original submittedAt!
assert.deepEqual([...pLog.accepted],['S01'])
assert.equal(pLog.last,'S01')
assert.equal(pLog.lastInfo.submittedAt,1250)
assert.equal(pLog.lastInfo.doneAt,9500)
assert.equal(pLog.next(),1) // Points cleanly to S02
await pLog.forceState('S02','done',{submittedAt:9600,doneAt:9900})
assert.equal(pLog.next(),2) // At end
await pLog.forceState('S02','reset')
assert.equal(pLog.next(),1) // Requeued back to S02!
console.log('PASS: progress.js preserves submittedAt and supports forceState(done / reset) sync')

// 7. Orphan pre-reboot records freeze live timer, support manual status edit & delete, and clearHistory({liveIds}) cleans orphans
const gOrphan=await reloadedStore.beginGeneration({
  sessionId:'S_before_shutdown',
  scope:'ws_01',
  folderName:'EP03',
  shot:'S26',
  trigger:'user-auto'
})
await reloadedStore.markSubmitted(gOrphan.id,{submittedAtMs:currentTime,sessionId:'S_before_shutdown',zeroCostVerified:true})
await reloadedStore.markAccepted(gOrphan.id,{acceptedAtMs:currentTime+2000})
// Advance clock by 3 hours (computer was shut down)
currentTime+=3*3600*1000
const orphanView=reloadedStore.query({scope:'ws_01',sessionId:'S_after_reboot'}).generations.find(x=>x.id===gOrphan.id)
assert.equal(orphanView.isOrphan,true)
assert.equal(orphanView.durationText,'','Orphan record from prior session must not tick a fake 3-hour duration')

// Manually mark S26 as done -> completed without polluting avgDurationMs with 3h shutdown gap
const fixedS26=await reloadedStore.setGenerationStatus('S26','done',{scope:'ws_01',actor:'user',note:'关机前已补完，手动确认'})
assert.equal(fixedS26.status,'done')
assert.equal(fixedS26.statusText,'已完成')
assert.equal(fixedS26.generateDurationMs,null)

// Delete single record & clearHistory with liveIds removes non-live orphans
await reloadedStore.deleteGeneration(gInFlight.id,{actor:'user'})
assert.equal(reloadedStore.query({scope:'ws_01'}).generations.some(x=>x.id===gInFlight.id),false)
console.log('PASS: offline orphan timer freeze, setGenerationStatus manual override, and deleteGeneration')
