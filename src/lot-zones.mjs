import {z} from 'zod'
import {file,loadCity} from './base.mjs'
import {selection} from './region.mjs'
import {detectFrontages} from './frontages.mjs'
import {styleAt} from './records.mjs'

export const zoneOptions=z.strictObject({
  areaId:z.string().min(1).max(128).optional(),
  points:z.array(z.tuple([z.number(),z.number()])).min(3).max(512).optional(),
  preferred:z.array(z.tuple([z.number(),z.number()])).length(2).optional(),
  frontageMode:z.enum(['auto','saved','estimated']).default('auto'),
  pattern:z.enum(['auto','rows']).default('auto'),
  depth:z.int().min(1).max(128).default(4)
})

// Reorienting a block should not reparse the entire city's place and grid
// layers. The loaded city is replaced by loadCity when the snapshot changes.
const layers=new WeakMap()
function frontageLayers(m,city){
  const key=JSON.stringify([m.places,m.zoning])
  const cached=layers.get(city)
  if(cached?.key===key)return cached
  const next={key,places:m.places?JSON.parse(file(m,'places')):[],zoning:m.zoning?JSON.parse(file(m,'zoning')):null}
  layers.set(city,next)
  return next
}

export function lotZones(m,plan,input){
  const {areaId,points,depth,preferred,frontageMode,pattern}=zoneOptions.parse(input)
  if(m.id!==plan.snapshot)throw Error('Map changed. Reopen this area.')
  if(!!areaId===!!points)throw Error('Choose one saved area or draw a polygon.')
  const area=areaId?plan.features.find(f=>f.id===areaId&&f.snapshot===m.id&&['draft','accepted'].includes(f.status)):{kind:'area',points}
  const site=selection(m,area)
  const city=loadCity(m),{places,zoning}=frontageLayers(m,city)
  const result=detectFrontages({...city,places},plan,{points:site.sides.map(([a])=>a),depth,preferred,frontageMode,pattern},zoning)
  const gridSource=zoning?.grid?'saved-grid':zoning?.blocks?.length?'painted-cells':'unavailable'
  const planned=new Set(plan.features.filter(f=>f.kind==='road').map(f=>f.id))
  const evidence=({source,segmentId})=>source==='zoning'?gridSource:source==='road'?
    (planned.has(segmentId)?'planned-road':'road-estimate'):'boundary'
  return {...result,snapshot:m.id,revision:plan.revision,areaM2:Math.round(site.area),gridSource,frontageMode,
    orientations:result.orientations.map(o=>({...o,evidence:evidence(o)})),
    zones:result.zones.map(zone=>{
      const point=zone.polygon.reduce(([x,y],[a,b])=>[x+a/zone.polygon.length,y+b/zone.polygon.length],[0,0])
      const prefs=area.buildingStyle?area:styleAt(plan,point)
      return {...zone,evidence:evidence(zone),...(prefs?{styleSource:prefs.name,buildingStyle:prefs.buildingStyle}:{})}
    })}
}
