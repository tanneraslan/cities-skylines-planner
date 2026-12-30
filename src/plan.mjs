import {validFrontage} from './asset-pin.mjs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { fitStroke, snapEndpoints, analyzeRoute, nearestOnChain, auditNetwork } from './geometry/index.mjs'
import { inside, sample, cubicOf, extents, intersects, lineCubics, legacyToPlan } from './spatial.mjs'
import {modes,services} from './transit.mjs'
import {hostFor,hostSchema,rematch,verifyTies} from './anchors.mjs'
import {verticalProfile} from './geometry/profile.mjs'

export const point=z.tuple([z.number().finite(),z.number().finite()])
const points=z.array(point).min(1).max(3000)
export const cubic=z.tuple([point,point,point,point])
export const kind=z.enum(['sketch','pin','area','road','rail','transit'])
const transport=z.object({
  type:z.enum(Object.keys(modes)),code:z.string().trim().min(1).max(10),
  color:z.string().regex(/^#[0-9a-fA-F]{6}$/),cargo:z.boolean().default(false),
  stops:z.array(z.object({index:z.number().int().nonnegative(),name:z.string().trim().min(1).max(100)})).min(2).max(500)
})
export const design=z.object({
  limit:z.number().min(.05).max(30),clearance:z.number().min(0).max(200),
  points:z.array(z.object({fraction:z.number().min(0).max(1),height:z.number().min(-2000).max(10000),transition:z.number().min(0).max(10000)})).min(2).max(100)
})
export const openEnds=z.array(z.enum(['start','end'])).max(2).refine(v=>new Set(v).size===v.length,'Choose distinct route ends.')
const dimension=z.number().int().min(1).max(1023)
const label=z.string().trim().min(1).max(180)
const offset=z.number().min(-8200).max(8200)
const assetRef=z.strictObject({
  packageId:z.string().regex(/^(?:pdx_mods:\d{1,16}|cs2:game)$/),version:z.string().regex(/^\d{1,16}$/),
  assetId:z.string().regex(/^(?:pdx_mods:\d{1,16}|cs2:game):[a-f0-9]{24}$/),
  packageName:label,assetName:label,siteNumber:z.number().int().min(1).max(999).optional(),
  lotCells:z.strictObject({width:dimension,depth:dimension}).optional(),
  frontageOffsetM:z.array(z.tuple([offset,offset])).length(2).optional()
}).refine(a=>a.assetId.startsWith(a.packageId+':'),'Building member belongs to a different package.')
  .refine(validFrontage,'Frontage must match the lot width, depth and center.')
const details={assetRef:assetRef.optional(),openEnds:openEnds.optional(),transport:transport.optional(),service:z.enum(Object.keys(services)).nullish(),design:design.nullish()}
export const mode=z.enum(['ground','bridge','tunnel'])
const id=z.string().min(1).max(128)
export const common={...details,name:z.string().trim().min(1).max(120),note:z.string().max(6000).default(''),mode:mode.default('ground')}
export const createSchema=z.object({...common,kind,points})
export const proposalSchema=z.object({sourceId:id.optional(),...common,mode:mode.optional(),kind:z.enum(['road','rail','area','pin','transit']),points:points.optional(),
  cubics:z.array(cubic).min(1).max(350).optional(),radius:z.number().min(0).max(50).default(12),tolerance:z.number().min(.3).max(30).default(3),
  reason:z.string().trim().min(1).max(3000)})
export const groupSchema=z.object({title:common.name,items:z.array(proposalSchema).min(2).max(12)})
const groupTag=z.object({id:z.string().uuid(),title:common.name,members:z.array(id).min(2).max(12)})
const snap=z.object({id,point,host:hostSchema.optional(),endpoint:z.enum(['start','end']).nullable(),distance:z.number().min(0).max(51)}).nullable()
const persisted=createSchema.extend({id,group:groupTag.optional(),snaps:z.tuple([snap,snap]).optional(),status:z.enum(['draft','review','accepted','archived','declined']),cubics:z.array(cubic).max(350).optional(),sourceId:id.optional(),
  reason:z.string().max(3000).optional(),snapshot:z.string().max(160),author:z.enum(['player','agent','legacy']),when:z.string().max(80),category:z.string().max(100).optional()})
const when=()=>new Date().toISOString()
const isLine=k=>k==='road'||k==='rail'
const minPoints=k=>k==='area'?3:k==='pin'?1:2
export function validateShape(city,f){
  if(f.assetRef&&f.kind!=='pin')throw Error('Only pins can reference buildings.')
  if(f.openEnds?.length&&!isLine(f.kind))throw Error('Only roads and rails can have intentional stubs.')
  if(f.design&&!isLine(f.kind))throw Error('Vertical controls require a road or railway.')
  if(f.service&&f.kind!=='pin')throw Error('Only site pins have a service category.')
  if(f.kind==='transit'){
    if(!f.transport)throw Error('A transit line requires a mode, code, color and at least two stops.')
    const stops=f.transport.stops
    if(stops.some((st,i)=>st.index>=f.points.length||i>0&&st.index<=stops[i-1].index))throw Error('Stop indices must follow the route in order.')
  }else if(f.transport)throw Error('Only transit lines have stops.')
  if(f.points.length<minPoints(f.kind)||f.kind==='pin'&&f.points.length!==1)throw Error('Check the number of points for this tool.')
  if(!f.points.every(q=>inside(city,q)))throw Error('Draw inside the map boundary.')
  if(!isLine(f.kind)&&new Set(f.points.map(q=>q.join(','))).size<minPoints(f.kind))throw Error('Draw distinct points.')
  if(isLine(f.kind)){
    if(!f.cubics?.length||f.cubics.length>350)throw Error('Route needs 1–350 cubic segments.')
    if(f.openEnds?.length&&distance(f.cubics[0][0],f.cubics.at(-1)[3])<=.01)
      throw Error('A closed route cannot have an intentional stub.')
    for(const [i,hit] of (f.snaps??[]).entries()){
      if(hit&&f.openEnds?.includes(i?'end':'start'))throw Error('An attached endpoint cannot be a stub. Move it away from the host first.')
      if(hit&&distance(hit.point,i?f.cubics.at(-1)[3]:f.cubics[0][0])>.01)
        throw Error('The stored snap is detached from the route endpoint.')
    }
    let length=0
    for(let i=0;i<f.cubics.length;i++){
      const c=f.cubics[i]
      if(!c.every(q=>inside(city,q)))throw Error('A curve handle leaves the map.')
      if(i&&distance(c[0],f.cubics[i-1][3])>.001)throw Error('Route contains a gap between segments.')
      for(let j=1;j<4;j++)length+=distance(c[j],c[j-1])
    }
    if(length<.1||length>100000)throw Error('Route too short or long.')
  } else if(f.cubics?.length)throw Error('Only roads and rails use curves.')
  return f
}
function distance(a,b){return Math.hypot(a[0]-b[0],a[1]-b[1])}
function targets(city,features,f,radius){
  const ends=[f.cubics[0][0],f.cubics.at(-1)[3]]
  const boxes=ends.map(([x,y])=>[x-radius,y-radius,x+radius,y+radius])
  const out=[]
  function add(id,cubics){
    if(boxes.some(b=>intersects(b,extents(cubics.flat()))))out.push({id,cubics})
  }
  for(const a of features)if(a.status==='accepted'&&a.kind===f.kind&&a.mode===f.mode&&a.id!==f.sourceId&&a.id!==f.id)add(a.id,a.cubics)
  for(const [i,s] of city.network.entries())if(s.kind===f.kind+'s'){
    const curve=cubicOf(s)
    if(!boxes.some(b=>intersects(b,extents(curve))))continue
    // A ramp can be at grade at one end and a viaduct at the other.
    out.push({id:'base-'+i,cubics:[curve],allows:({t,point})=>{
      const g=sample(city,'terrain',...point),u=1-t
      if(g==null)return false
      const h=u**3*s.pts[1]+3*u*u*t*s.pts[4]+3*u*t*t*s.pts[7]+t**3*s.pts[10]
      return (h-g>4?'bridge':h-g< -4?'tunnel':'ground')===f.mode
    }})
  }
  return out
}
export function analyze(city,cubics,kind,mode='ground',design=null){
  const options={elevation:(x,y)=>sample(city,'terrain',x,y),water:(x,y)=>sample(city,'water',x,y),maxGrade:kind==='rail'?1:6,mode,step:5}
  const report=design?verticalProfile(cubics,design,options):analyzeRoute(cubics,options)
  const {length,maxGrade,waterLength,issues,profile}=report
  const stride=Math.max(1,Math.ceil(profile.length/128))
  const vertical=design?{designed:true,cut:report.cut,fill:report.fill,minCover:report.minCover,minClearance:report.minClearance,controls:report.controls}:null
  return {length,maxGrade,waterLength,...vertical,issues:issues.slice(0,30),issueCount:issues.length,profile:profile.filter((_,i)=>i%stride===0||i===profile.length-1)}
}
function checkRoute(city,features,f){
  const result=analyze(city,f.cubics,f.kind,f.mode,f.design)
  const candidates=targets(city,features,f,12)
  const warnings=auditNetwork([{id:f.id,cubics:f.cubics,openEnds:f.openEnds},...candidates],{radius:12,reportOpen:true})
    .filter(issue=>issue.id===f.id)
  for(const {code,point,endpoint,message} of warnings){
    const note=code==='open'?'No compatible alignment within 12 m. Check whether a stub is intended.':message
    result.issues.push({code,point,message:(endpoint==='start'?'Start':'End')+' · '+note})
    result.issueCount++
  }
  return result
}
export function propose(city,features,input,author){
  const a=proposalSchema.parse(input),source=a.sourceId?features.find(f=>f.id===a.sourceId):null
  if(a.sourceId&&(!source||!['accepted','draft'].includes(source.status)))throw Error('Select a current draft or accepted feature.')
  const line=isLine(a.kind)
  if(!line&&a.openEnds?.length)throw Error('Only roads and rails can have intentional stubs.')
  if(!line&&a.design)throw Error('Vertical controls require a road or railway.')
  if(!line&&a.cubics)throw Error('Only a road or railway accepts cubic controls.')
  const raw=a.points??source?.points??a.cubics?.map(c=>c[0]).concat([a.cubics.at(-1)[3]])
  if(!raw||raw.length<minPoints(a.kind))throw Error('Supply a source drawing or enough points.')
  const f={id:randomUUID(),status:'review',name:a.name,kind:a.kind,mode:a.mode??(a.kind===source?.kind?source.mode:'ground'),points:raw,note:a.note,author,reason:a.reason,when:when(),snapshot:city.id,sourceId:a.sourceId}
  if(a.kind==='transit')f.transport=a.transport??source?.transport
  if(a.kind==='pin')f.service=a.service??source?.service
  if(a.assetRef)f.assetRef=a.assetRef
  else if(a.kind==='pin'&&source?.assetRef)f.assetRef=structuredClone(source.assetRef)
  if(line){
    const intent=a.openEnds??(a.kind===source?.kind?source.openEnds:undefined)
    if(intent?.length)f.openEnds=intent.slice()
    if(a.design)f.design=a.design
    const verticalOnly=a.design&&source?.cubics&&source.kind===a.kind&&!a.cubics&&!a.points
    f.cubics=a.cubics??(verticalOnly?structuredClone(source.cubics):fitStroke(raw,{tolerance:a.tolerance}))
    validateShape(city,f)
    if(verticalOnly&&source.snapshot===city.id&&source.mode===f.mode&&source.snaps)f.snaps=structuredClone(source.snaps)
    if(!verticalOnly&&a.radius>0){
      const {cubics,snaps}=snapEndpoints(f.cubics,targets(city,features,f,a.radius),{radius:a.radius,openEnds:f.openEnds})
      f.cubics=cubics
      f.snaps=snaps.map(s=>s?{id:s.id,host:hostFor(city,s.id),point:s.point,endpoint:s.endpoint,distance:s.distance}:null)
    }
    f.points=[f.cubics[0][0],...f.cubics.map(c=>c[3])]
    validateShape(city,f)
    f.analysis=checkRoute(city,features,f)
  }
  return validateShape(city,f)
}
export function legacy(city,doc){
  if(city.demo||!city.cityName.toLowerCase().includes('cheboygan'))throw Error('Open the Cheboygan save before importing the legacy atlas.')
  if(doc?.type!=='cheboygan-plan'||doc.version!==1||!Array.isArray(doc.features))throw Error('Choose an exported version 1 atlas JSON.')
  return doc.features.filter(f=>f.status!=='Built'||f.kind==='point'||Object.hasOwn(doc.changes||{},f.id)).map(a=>{
    const kind=a.kind==='point'?'pin':a.kind==='area'?'area':['rail','sidings','former'].includes(a.layer)?'rail':['roads','highways','streets','rural'].includes(a.layer)?'road':'sketch'
    const points=a.pts.map(q=>legacyToPlan(point.parse(q),city.bounds))
    const f={name:a.name,note:a.note||'',category:a.layer,mode:'ground',kind,points,author:'legacy',snapshot:city.id,id:'legacy-'+a.id,when:when(),status:a.status==='Built'?'accepted':'draft'}
    f.note='Legacy '+a.status+' · approximate registration. '+f.note
    if(isLine(kind))f.cubics=lineCubics(points)
    return validateShape(city,persisted.parse(f))
  })
}
function refreshChecks(city,features,f,dropTies=false){
  if(!['accepted','draft','review'].includes(f.status)||f.snapshot===city.id)
    throw Error('Select an earlier active drawing to recheck.')
  if(dropTies)delete f.snaps
  else rematch(city,f)
  f.snapshot=city.id
  validateShape(city,f)
  if(f.cubics){
    verifyTies(city,features,f)
    f.analysis=checkRoute(city,features,f)
  }
}

export function reviewUpdates(city,state,offset=0){
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('Use a nonnegative page offset.')
  const older=state.features.filter(f=>f.status==='review'&&f.snapshot!==city.id)
  const items=older.slice(offset,offset+25).map(f=>{
    const item={id:f.id,name:f.name,kind:f.kind,group:f.group?.title}
    try{
      const copy=structuredClone(f)
      refreshChecks(city,state.features.map(v=>v===f?copy:v),copy)
      const checks=f.cubics?{
        previous:f.analysis?.issueCount??null,current:copy.analysis.issueCount,
        codes:[...new Set(copy.analysis.issues.map(issue=>issue.code))],
        ties:copy.snaps?.filter(Boolean).length??0
      }:null
      return {...item,canRefresh:true,checks}
    }catch(error){return {...item,canRefresh:false,reason:error.message}}
  })
  return {snapshot:city.id,revision:state.revision,total:older.length,offset,items}
}

function proposeGroup(city,features,action,author){
  const {title,items}=groupSchema.parse(action)
  const study=items.every(a=>a.kind==='pin'&&a.assetRef?.siteNumber&&!a.sourceId)
  if(study){
    if(new Set(items.map(a=>a.assetRef.siteNumber)).size!==items.length)throw Error('Use unique building site numbers.')
    if(items.some(a=>features.some(f=>!['declined','archived'].includes(f.status)&&f.assetRef?.assetId===a.assetRef.assetId&&a.points?.[0]&&
      Math.hypot(...f.points[0].map((x,i)=>x-a.points[0][i]))<.05)))
      throw Error('This study overlaps existing building pins. Check Plans before importing again.')
  }
  const sources=items.map(item=>item.sourceId).filter(Boolean)
  if(new Set(sources).size!==sources.length)throw Error('Each source can be replaced only once per group.')
  // Never offer to tie one proposal to a route another member will retire.
  const context=features.map(f=>sources.includes(f.id)&&f.status==='accepted'?{...f,status:'draft'}:f)
  const proposals=items.map(item=>propose(city,context,item,author))
  const group={id:randomUUID(),title,members:proposals.map(f=>f.id)}
  for(const f of proposals){
    if(f.snaps?.some(s=>s&&sources.includes(s.id)))throw Error('A tie references a route being replaced in this group.')
    f.group=group
  }
  return proposals
}

// Evaluate the real decision rules on copies so stale members and lost ties
// fail the preview too. No workspace connection or history writes here.
export function previewGroup(city,current,focus){
  return resolveGroup(city,current,{op:'acceptGroup',id:focus.id,members:focus.group.members}).features
}
function resolveGroup(city,current,action){
  const group=current.find(f=>f.id===action.id)?.group
  const members=current.filter(f=>group&&f.group?.id===group.id)
  const matches=a=>JSON.stringify(a)===JSON.stringify(group.members)
  if(!group||!matches(action.members)||!matches(members.map(f=>f.id))||
    members.some(f=>f.status!=='review'||f.group.title!==group.title||!matches(f.group.members)))
    throw Error('Group changed. Review the remaining items individually.')
  const accept=action.op==='acceptGroup'
  const replaced=new Set(members.map(f=>f.sourceId).filter(Boolean))
  if(accept&&members.some(f=>f.snaps?.some(s=>s&&replaced.has(s.id))))
    throw Error('A group member would lose its tie. Revise the connection first.')
  // Reuse all single-item checks. Only the outer apply writes history.
  let features=current
  for(const f of members){
    features=mutate(city,features,{op:accept?'accept':'decline',id:f.id}).features
  }
  if(accept)for(const f of features)if(f.group?.id===group.id&&f.cubics)f.analysis=checkRoute(city,features,f)
  return {features,focus:accept?action.id:null}
}

export function mutate(city,current,action,author='player'){
  if(!action||typeof action!=='object')throw Error('Missing operation.')
  let features=structuredClone(current),focus
  if(author==='agent'&&!['propose','proposeGroup'].includes(action.op))throw Error('The agent may only submit review proposals.')
  if(action.op==='create'){
    const a=createSchema.extend({cubics:z.array(cubic).min(1).max(350).optional()}).parse(action)
    const f={...a,id:randomUUID(),status:'draft',author,when:when(),snapshot:city.id}
    if(isLine(f.kind)){
      if(f.cubics){
        const knots=[f.cubics[0][0],...f.cubics.map(c=>c[3])]
        if(f.points.length!==knots.length||knots.some((p,i)=>distance(p,f.points[i])>.001))
          throw Error('Route points must match the cubic endpoints.')
        f.points=knots
      }else f.cubics=fitStroke(f.points,{tolerance:2})
      validateShape(city,f)
      f.analysis=checkRoute(city,features,f)
    }
    features.push(validateShape(city,f));focus=f.id
  }else if(action.op==='refreshReviews'){
    const ids=z.array(id).min(1).max(25).parse(action.ids)
    if(new Set(ids).size!==ids.length)throw Error('Choose distinct proposals.')
    for(const item of ids){
      const f=features.find(v=>v.id===item)
      if(f?.status!=='review')throw Error('Only pending proposals can be refreshed together.')
      refreshChecks(city,features,f)
    }
  }else if(action.op==='proposeGroup'){
    const proposals=proposeGroup(city,features,action,author)
    features.push(...proposals);focus=proposals[0].id
  }else if(action.op==='acceptGroup'||action.op==='declineGroup'){
    const result=resolveGroup(city,current,action)
    features=result.features;focus=result.focus
  }else if(action.op==='propose'){
    const f=propose(city,features,action,author)
    features.push(f);focus=f.id
  }else if(action.op==='import'){
    const d=action.document
    let incoming
    if(d?.type==='cheboygan-plan')incoming=legacy(city,d)
    else{
      if(d?.format!=='city-plan/1'||d.city!==city.cityName||!Array.isArray(d.features))throw Error('Export does not match the active city.')
      if(d.bounds&&Object.keys(city.bounds).some(k=>d.bounds[k]!==city.bounds[k]))throw Error('Map bounds differ from the active city.')
      incoming=d.features.map(v=>validateShape(city,persisted.parse(v)))
    }
    const ids=new Set(features.map(f=>f.id));let added=0
    if(incoming.length>2500)throw Error('Export exceeds 2,500 features.')
    const existingGroups=new Set(features.map(f=>f.group?.id).filter(Boolean))
    const byId=new Map(incoming.map(f=>[f.id,f]))
    let totalLength=0
    for(const f of incoming)if(!ids.has(f.id)){
      // Imports cannot add proposals to an existing decision.
      if(existingGroups.has(f.group?.id))delete f.group
      if(f.cubics?.length){
        totalLength+=f.cubics.reduce((sum,c)=>sum+distance(c[0],c[1])+distance(c[1],c[2])+distance(c[2],c[3]),0)
        if(totalLength>2000000)throw Error('Split large imports into smaller sets of routes.')
        f.analysis=analyze(city,f.cubics,f.kind,f.mode,f.design)
      }
      features.push(f);ids.add(f.id);added++
    }
    for(const f of features.slice(current.length))if(f.status==='review'&&f.sourceId){
      const source=features.find(a=>a.id===f.sourceId),expected=byId.get(f.sourceId)
      if(!source||!expected||!['accepted','draft'].includes(source.status)||
        JSON.stringify(persisted.parse(source))!==JSON.stringify(persisted.parse(expected)))
        throw Error('The review source is missing or has changed. Rebuild the proposal first.')
    }
    for(const f of features.slice(current.length))if(f.cubics?.length&&f.status==='review')f.analysis=checkRoute(city,features,f)
    if(!added)throw Error('No new features to import. Existing IDs were left intact.')
  }else{
    const f=features.find(f=>f.id===action.id)
    if(!f)throw Error('Unknown feature.')
    if(action.op==='recheck'){
      refreshChecks(city,features,f,action.dropTies===true)
      focus=f.id
    }else if(action.op==='edit'){
      const changes=z.object({...details,name:common.name,note:common.note,points:points.optional(),cubics:z.array(cubic).min(1).max(350).optional(),mode:mode.optional()}).parse(action)
      const geometry=changes.points||changes.cubics||changes.mode&&changes.mode!==f.mode
      const intentChanged=changes.openEnds&&JSON.stringify(changes.openEnds)!==JSON.stringify(f.openEnds??[])
      const changed=geometry||Object.hasOwn(changes,'design')
      if(f.status==='review')delete f.group
      Object.assign(f,changes)
      if(changed){
        if(f.cubics){
          if(changes.points&&!changes.cubics)throw Error('Use cubic handles to edit a route.')
          f.points=[f.cubics[0][0],...f.cubics.map(c=>c[3])]
          if(geometry||f.snapshot!==city.id)delete f.snaps
          validateShape(city,f)
          f.analysis=checkRoute(city,features,f)
        }
        f.snapshot=city.id
      }else if(intentChanged&&f.cubics&&f.snapshot===city.id){
        validateShape(city,f)
        f.analysis=checkRoute(city,features,f)
      }
      f.when=when();validateShape(city,f);focus=f.id
      for(const pending of features)if(pending.sourceId===f.id&&pending.status==='review')pending.status='declined'
    }else if(action.op==='delete'){
      features=features.filter(v=>v.id!==f.id&&!(v.sourceId===f.id&&v.status==='review'))
    }else if(action.op==='accept'){
      if(!['draft','review'].includes(f.status))throw Error('This item has already been resolved.')
      if(f.snapshot!==city.id&&f.status==='review')throw Error('Save changed. Request an updated proposal before accepting.')
      if(f.cubics?.length){
        if(f.snaps?.some(Boolean)){
          if(f.snapshot!==city.id)throw Error('Recheck this route on the current save first.')
          verifyTies(city,features,f)
          const live=targets(city,features,f,.1)
          for(const snap of f.snaps)if(snap){
            const target=live.find(a=>a.id===snap.id)
            const hit=target&&nearestOnChain(target.cubics,snap.point)
            if(!hit||hit.distance>.01||snap.endpoint!==hit.endpoint||target.allows&&!target.allows(hit))
              throw Error('A snap target moved or disappeared. Fit a fresh proposal.')
          }
        }
        f.analysis=checkRoute(city,features,f)
      }
      const source=f.status==='review'&&features.find(v=>v.id===f.sourceId)
      if(source){
        source.status='archived'
        for(const v of features)if(v.sourceId===source.id&&v.status==='review')v.status='declined'
      }
      f.status='accepted';f.snapshot=city.id;focus=f.id
    }else if(action.op==='decline'&&f.status==='review'){f.status='declined';focus=f.sourceId}
    else throw Error('Unknown operation or status.')
  }
  if(features.length>2500||JSON.stringify(features).length>12000000)throw Error('Project limit reached. Export and archive older drafts first.')
  return {features,focus}
}
