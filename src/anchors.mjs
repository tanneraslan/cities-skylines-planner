import {z} from 'zod'
import {inspectTopology} from './geometry/topology.mjs'

// Entity numbers and array positions are local to a save. Store the host curve
// including its elevations so an unchanged physical track survives renumbering.
export const hostSchema=z.object({
  prefab:z.string().max(1024).nullable(),pts:z.array(z.number().finite()).length(12)
})

const index=id=>/^base-\d+$/.test(id)?Number(id.slice(5)):null
export function hostFor(city,id){
  const i=index(id),edge=i===null?null:city.network[i]
  if(edge)return {prefab:edge.prefab??null,pts:edge.pts.slice()}
}

function match(host,edge,reversed){
  return host.prefab===(edge.prefab??null)&&host.pts.every((n,i)=>{
    const j=reversed?9-3*Math.floor(i/3)+i%3:i
    return Math.abs(n-edge.pts[j])<.001
  })
}

export function rematch(city,feature){
  for(const hit of feature.snaps??[]){
    if(!hit||index(hit.id)===null)continue
    if(!hit.host)throw Error('This older snap lacks a reference curve. Fit a fresh proposal or explicitly drop the ties.')
    const candidates=[]
    for(const [i,edge] of city.network.entries()){
      if(edge.kind!==feature.kind+'s')continue
      const forward=match(hit.host,edge,false)
      if(forward||match(hit.host,edge,true))candidates.push({id:'base-'+i,reverse:!forward})
    }
    if(candidates.length!==1)throw Error(candidates.length?
      'Multiple matching tracks or streets. Review the junction before refitting.':
      'A snapped host moved, changed type or disappeared. Review the junction before refitting.')
    const {id,reverse}=candidates[0]
    if(reverse&&hit.endpoint)hit.endpoint=hit.endpoint==='start'?'end':'start'
    hit.id=id
    hit.host=hostFor(city,id)
  }
}

// Test against the same virtual graph the player sees, including deck heights.
export function verifyTies(city,features,f){
  if(!f.snaps?.some(Boolean))return
  const {connections}=inspectTopology(city,features,{focusId:f.id,kind:f.kind})
  for(const c of connections){
    if(!f.snaps[c.endpoint==='start'?0:1])continue
    if(!['joined','tee'].includes(c.status))
      throw Error('The '+c.endpoint+' snap target failed its junction check ('+c.status+'). Check the design and refit.')
  }
}
