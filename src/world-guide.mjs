import {colors,sceneFormat,planBounds} from './scene.mjs'
import {lerp,measureChain,table} from './geometry/curves.mjs'
import {compileProfile} from './geometry/profile.mjs'
import {sample} from './spatial.mjs'

// Native consumers receive a draw list. No curve fitting, profile interpolation,
// station calculations, snapping, workspace access or coordinate inversion there.
export function worldGuide(city,scene){
  const bounds=planBounds(city.bounds)
  if(scene.format!==sceneFormat||scene.snapshot!==city.id||
    planBounds(scene.bounds).some((v,i)=>v!==bounds[i]))throw Error('Guide and terrain must be from the same map.')
  let count=0
  function primitive(f){
    const length=f.cubics?measureChain(f.cubics):0
    const profile=f.design?compileProfile(length,f.design):null
    const heightSource=profile?'design':f.mode==='ground'?'saved-terrain':'unknown'
    const vertices=[]
    function add([x,south],distance){
      if(++count>300000)throw Error('Too many guide vertices. Export fewer layers at once.')
      const height=profile?profile.at(Math.min(length,distance)).height:
        heightSource==='saved-terrain'?sample(city,'terrain',x,south):null
      vertices.push([x,height,-south])
    }
    if(f.cubics){
      const breaks=profile?[...new Set(profile.controls.flatMap(p=>[p.begin,p.distance,p.end]))]:[]
      let cursor=0,offset=0
      add(f.cubics[0][0],0)
      for(const curve of f.cubics){
        const rows=table(curve)
        for(let i=1;i<rows.length;i++){
          const a=rows[i-1],b=rows[i],start=offset+a.distance,end=offset+b.distance
          const at=s=>add(lerp(a.point,b.point,(s-start)/(end-start)),s)
          // Keep adaptive curve samples, profile transitions and short ramps.
          for(let prev=start;prev<end;){
            while(cursor<breaks.length&&breaks[cursor]<=prev)cursor++
            const next=Math.min(end,prev+4,breaks[cursor]??Infinity)
            if(next===end)add(b.point,end)
            else at(next)
            prev=next
          }
        }
        offset+=rows.at(-1).distance
      }
    }else for(const p of f.points)add(p,0)
    const out={kind:f.kind,mode:f.mode,older:f.older,color:f.transport?.color??colors[f.kind],
      shape:f.kind==='pin'?'point':f.kind==='area'?'ring':'line',heightSource,vertices}
    if(f.name)out.name=f.name
    if(f.transport)out.stops=f.transport.stops.map(stop=>stop.index)
    return out
  }
  return {format:'city-world-guide/1',axes:['X','Y','Z'],unit:'m',bounds:scene.bounds,
    revision:scene.revision,snapshot:scene.snapshot,features:scene.features.map(primitive)}
}
