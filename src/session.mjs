// No DOM, game API, persistence or Node imports. The caller supplies a request port.
import {placesFor} from './transit.mjs'
import {sceneFormat,planBounds} from './scene.mjs'
import {extents,cubicOf} from './spatial.mjs'

export function createSession(request,{guide=false}={}){
  const status=()=>request('status')
  async function drawings(city){
    const plan=await request(guide?'scene':'plan')
    if(plan.snapshot!==city.id)throw Error('Save changed while loading. Retrying…')
    if(guide&&(plan.format!==sceneFormat||planBounds(city.bounds).some((v,i)=>v!==planBounds(plan.bounds)[i])))
      throw Error('Guide format or map bounds differ.')
    return plan
  }
  async function open(){
    const meta=await request('city')
    const read=(key,enabled=true,fallback=[])=>enabled?request(key+'?id='+encodeURIComponent(meta.id)):fallback
    const [network,channels,heights,water,plan,places,transit,districts,paths,zoning,utilities]=await Promise.all([
      read('network'),read('waterways',!!meta.waterways),read('terrain'),read('water'),drawings(meta),
      read('places',!guide&&!!meta.placeCount),read('transit',!guide&&!!meta.lineCount),
      read('districts',!guide&&!!meta.districtCount),read('paths',!guide&&!!meta.pathCount),
      // A new subdivision can have a complete street grid and zero painted cells.
      read('zoning',!guide&&meta.zonedCells!=null,null),read('utilities',!guide&&!!meta.utilityCount)])
    const city={...meta,network,channels,places,transit,paths,zoning,utilities,observedTransit:transit,
      districts:districts.map(d=>({kind:'area',id:d.id,points:d.points.map(([x,,z])=>[x,-z])})),
      markers:placesFor({places}),heights:new Uint16Array(heights),depths:new Float32Array(water)}
    if(city.heights.length!==meta.terrain.width*meta.terrain.height||city.depths.length!==meta.water.width*meta.water.height)
      throw Error('Incomplete terrain or water data.')
    const full=planBounds(meta.bounds)
    const views=[['Whole map',full],...(/cheboygan/i.test(meta.cityName)?
      [['River & downtown',[-2000,-4960,1350,-2100]],['South junction',[-2250,-2800,-370,-1150]],['Duncan Bay',[670,-5550,4750,-3070]]]:
      [['Built network',network.length?extents(network.flatMap(cubicOf)):full]])]
    return {city,plan,views}
  }
  // Only a new drawing or an unchanged source may survive a concurrent proposal.
  async function commit(plan,action){
    const {snapshot,revision}=plan
    const save=rev=>request('edit',{snapshot,revision:rev,action})
    try{return await save(revision)}
    catch(error){
      if(!error.message.includes('Map changed'))throw error
      if(!['create','edit'].includes(action.op))throw Error('Map changed. Review the latest plan and retry.')
      const next=await request('plan')
      if(next.snapshot!==snapshot||next.city!==plan.city)throw Error('New snapshot. Export unfinished work before closing.')
      if(action.op==='edit'){
        const find=p=>p.features.find(f=>f.id===action.id)
        if(!find(plan)||JSON.stringify(find(next))!==JSON.stringify(find(plan)))
          throw Error('Another editor changed this feature. Copy your notes before closing.')
      }
      return save(next.revision)
    }
  }
  const pauseWatch=paused=>request('watch',{paused})
  return guide?{open,drawings,status}:{open,drawings,status,commit,pauseWatch}
}
