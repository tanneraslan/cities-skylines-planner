import {parseArgs} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import {readManifest,cityDir} from '../src/base.mjs'
import {sync} from '../tools/saves/sync.mjs'
import {makeServer} from '../src/server.mjs'
const {values}=parseArgs({options:{city:{type:'string'},dir:{type:'string'},file:{type:'string'}}})
const m=readManifest()
if(process.env.PLANNER_DEMO==='1')throw Error('Unset PLANNER_DEMO before enabling sync.')
if(!m.demo&&values.city&&values.city!==m.cityName)throw Error('Choose a separate PLANNER_HOME for another city.')
const city=values.city??(m.demo?undefined:m.cityName)
if(!city&&!values.file)throw Error('First run needs --city "Exact city name" or --file "Path to save.cok".')
if(values.file&&values.dir)throw Error('Use either --file or --dir.')
const stop=new AbortController(),{signal}=stop
const watch={status:'waiting'}
const server=makeServer(undefined,watch)
server.listen(Number(process.env.PORT||4173),'127.0.0.1')
await once(server,'listening')
console.log('Planner ready at http://127.0.0.1:'+server.address().port+' · watching saved revisions · Ctrl+C to stop')
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{stop.abort();server.close()})
let previous,warning
while(!signal.aborted){
  try{
    const change=await sync({...values,city,out:cityDir,watch:true,signal,previous})
    if(change){
      previous=change.candidate
      console.log(change.status,change.manifest.id)
    }
    warning=null;watch.status='watching'
  }catch(e){
    if(signal.aborted)break
    watch.status='waiting'
    if(warning!==e.message)console.warn('Keeping prior snapshot.',e.message)
    warning=e.message
  }
  await wait(5000,undefined,{signal}).catch(()=>{})
}
