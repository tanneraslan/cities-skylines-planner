import {parseArgs} from 'node:util'
import {once} from 'node:events'
import {readManifest,cityDir} from '../src/base.mjs'
import {createWatcher} from '../tools/saves/watcher.mjs'
import {makeServer} from '../src/server.mjs'
const {values}=parseArgs({options:{city:{type:'string'},dir:{type:'string'},file:{type:'string'}}})
const m=readManifest()
if(process.env.PLANNER_DEMO==='1')throw Error('Unset PLANNER_DEMO before enabling sync.')
if(!m.demo&&values.city&&values.city!==m.cityName)throw Error('Choose a separate PLANNER_HOME for another city.')
const city=values.city??(m.demo?undefined:m.cityName)
if(!city&&!values.file)throw Error('First run needs --city "Exact city name" or --file "Path to save.cok".')
if(values.file&&values.dir)throw Error('Use either --file or --dir.')
const stop=new AbortController(),{signal}=stop
const watch=createWatcher({...values,city,out:cityDir})
const server=makeServer(undefined,watch)
server.listen(Number(process.env.PORT||4173),'127.0.0.1')
await once(server,'listening')
console.log('Planner ready at http://127.0.0.1:'+server.address().port+' · watching saved revisions · Ctrl+C to stop')
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{stop.abort();server.close()})
await watch.run(signal)
