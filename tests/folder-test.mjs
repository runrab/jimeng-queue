import fs from 'node:fs'
import assert from 'node:assert/strict'
import vm from 'node:vm'
const api=vm.runInNewContext(fs.readFileSync(new URL('../extension/folder.js',import.meta.url),'utf8')+';({scanDirectory,scanFiles})')
const file=(path,text='')=>({name:path.split('/').pop(),webkitRelativePath:'EP/'+path,text:async()=>text})
const {batch,issues}=await api.scanFiles([
 file('S10/test.txt','十'),file('S10/1.png'),file('S02/S02-提示词.txt','二'),
 file('S02/10.png'),file('S02/2.jpg'),file('S02/old/1.png'),file('S03/1.png'),
 file('S01/prompt.txt','一'),file('S01/1.png'),file('S01/notes.txt','备注'),
 file('images/1.png'),file('images/prompt.txt','无关'),file('S01-旧版/a.png')
])
assert.equal(batch.map(j=>j.prompt).join(''),'一二十')
assert.equal(batch[1].files.map(f=>f.name).join(','),'2.jpg,10.png')
assert.equal(issues.length,1)
console.log('PASS: pairing, ordering, exclusions, invalid shot')
function directory(path){
  return {kind:'directory', async *values(){
    for(const ent of fs.readdirSync(path,{withFileTypes:true})){
      const name=ent.name, child=path+'/'+name
      if(ent.isDirectory()) yield {...directory(child),name}
      else yield {kind:'file',name,getFile:async()=>({name,text:async()=>fs.readFileSync(child,'utf8')})}
    }
  }}
}
for(const path of process.argv.slice(2)){
  const {batch,issues}=await api.scanDirectory(directory(path))
  console.log(batch.map(j=>j.name+'='+j.files.length).join(' '),issues)
}

const single=await api.scanFiles(['1.png','prompt.txt'].map(name=>({...file(name,'单镜头'),webkitRelativePath:'S05/'+name})))
assert.equal(single.batch[0].name,'S05')
assert.equal(single.batch[0].prompt,'单镜头')
console.log('PASS: single shot folder')

const firstLast=await api.scanFiles([
  file('S01/S01_尾帧.png'),file('S01/S01_首帧.png'),file('S01/prompt.txt','首尾中文'),
  file('S02/end.webp'),file('S02/start.webp'),file('S02/prompt.txt','首尾英文')
])
assert.equal(firstLast.batch[0].files.map(f=>f.name).join(','),'S01_首帧.png,S01_尾帧.png')
assert.equal(firstLast.batch[1].files.map(f=>f.name).join(','),'start.webp,end.webp')
console.log('PASS: first-last frame semantic filename ordering (首帧/尾帧, start/end)')

const suffixed=await api.scanFiles([
  file('S01_1/prompt.txt','补1'),file('S01_1/1.png'),
  file('S02_EP001_S06/prompt.txt','补2'),file('S02_EP001_S06/1.png'),
  file('00_重抽_EP006-S07/prompt.txt','补0'),file('00_重抽_EP006-S07/1.png'),
  file('S30/prompt.txt','正30'),file('S30/1.png'),
  file('S01_old/prompt.txt','旧'),file('S01_old/1.png'),
  file('S02-备份/prompt.txt','备'),file('S02-备份/1.png')
])
assert.equal(suffixed.batch.map(j=>j.name).join(','),'00_重抽_EP006-S07,S01_1,S02_EP001_S06,S30')
assert.equal(suffixed.issues.length,0)
console.log('PASS: suffixed & numbered reshoot folders + backup exclusions')
