import {existsSync,readFileSync} from 'node:fs'
import {readManifest} from './base.mjs'

// Only bundled adapters may register code. Local configuration can subtract capabilities.
const bundled=['placemaker','unsquare','sign-builder']
function configured(){
  const path=new URL('../.local/extensions.json',import.meta.url)
  try{
    const list=process.env.PLANNER_EXTENSIONS?.split(',').map(v=>v.trim())??
      (existsSync(path)?JSON.parse(readFileSync(path,'utf8')).enabled:bundled)
    return Array.isArray(list)?list:[]
  }catch{return []}
}
export async function attach(enabled=configured()){
  const result=new Map()
  for(const id of bundled){
    if(!enabled.includes(id))continue
    if(!existsSync(new URL('../extensions/'+id+'/index.mjs',import.meta.url)))continue
    try{
      const mod=await import('../extensions/'+id+'/index.mjs')
      if(mod.available)result.set(id,mod)
    }catch{console.error('Skipped unavailable planner extension '+id)}
  }
  return result
}
export const extensions=await attach()
export const capabilities=()=>Object.fromEntries([...extensions].map(([id,m])=>[id,m.capabilities]))
export async function preview(id,options,store,request){
  const plugin=extensions.get(id)
  if(!plugin?.preview)throw Error('Preview extension unavailable.')
  const city=readManifest(),plan=store.state(city)
  const current=()=>readManifest().id===city.id&&store.revision(city)===plan.revision
  if(request&&(request.snapshot!==city.id||request.revision!==plan.revision))throw Error('Map changed. Reopen the preview.')
  const data=await plugin.preview(options,city,plan)
  if(!current())throw Error('Map changed. Reopen the preview.')
  return {...data,snapshot:city.id,revision:plan.revision}
}
