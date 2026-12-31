// Straight property frontage in [east,south] metres. A planner proposal can be
// reviewed and moved; this module never edits the workspace or places buildings.
import {z} from 'zod'
import {point,proposalSchema} from './plan.mjs'
import {searchBuildingPool} from './building-search.mjs'
import {streetStyle} from './street-style.mjs'
import {buildingFilters,buildingMix} from './asset-tags.mjs'
import {rankInfill,infillPin,assetFamily as family} from './palette.mjs'
import {boundary,fitLots,placementCheck} from './lot-fit.mjs'
import {verifiedFit} from './row-fit.mjs'
import {rowShuffle} from './row-state.mjs'
import {footprint,namedFloors,nearestLotGap} from './asset-pin.mjs'
import {inside,extents,intersects} from './spatial.mjs'
import {lotOutline} from './transit.mjs'
import {siteCheck} from './site-check.mjs'
import {networkClearance,curbPoint} from './frontages.mjs'

const offset=z.number().min(0).max(8184).multipleOf(.5)
const slot=z.strictObject({assetId:z.string().min(1).max(128),offsetM:offset,version:z.string().regex(/^\d{1,16}$/).optional()})
// Derive each lock from a member in the local catalog. The client supplies
// only an identity and a list of properties, never unverified asset metadata.
const properties={
  package:a=>a.packageId,
  group:a=>a.facets?.groupId,
  use:a=>a.facets?.rowUse,
  zone:a=>a.facets?.zoneName,
  density:a=>a.facets?.density,
  frontage:a=>a.facets?.access||a.facets?.position,
  size:a=>a.lotCells&&a.lotCells.width+'x'+a.lotCells.depth
}
const propertyNames=Object.keys(properties)
const lock=slot.extend({fields:z.array(z.enum(propertyNames)).min(1).max(propertyNames.length)})
export const blockOptions=z.strictObject({
  snapshot:z.string().min(1).max(160).optional(),revision:z.int().nonnegative().optional(),
  start:point,end:point,side:z.enum(['left','right']),
  depth:z.number().int().min(1).max(1023),
  setback:z.number().min(0).max(1000).default(0),
  spacingM:z.number().min(0).max(100).multipleOf(.5).default(0),
  title:z.string().trim().min(1).max(120).default('Block frontage'),
  maxCount:z.number().int().min(1).max(12).default(12),
  use:z.enum(['any','commercial','residential','office','industrial','mixed']).default('any'),
  mix:buildingMix.optional(),
  maxFloors:z.number().int().min(1).max(180).optional(),
  variant:z.number().int().min(0).max(9999).default(0),
  filters:buildingFilters.optional(),
  pinned:z.array(slot.extend({pose:z.strictObject({center:point,bearing:z.number().min(0).lt(360)}).optional()})).max(12).default([]),
  locks:z.array(lock).max(12).default([]),
  selectionOnly:z.boolean().default(false),
  selectedOffsets:z.array(offset).min(1).max(12).optional(),
  previous:z.array(slot).max(12).default([]),
  nearby:z.array(z.string().min(1).max(128)).max(128).default([]),
  polygon:z.array(point).min(3).max(512).optional(),
  shape:z.strictObject({
    maxDistortionPercent:z.number().min(0).max(25).optional(),
    clearanceM:z.number().min(0).max(4).optional(),
    overflowM:z.number().min(0).max(4).optional()
  }).optional(),
  character:z.string().trim().max(120).default(''),
  query:z.string().trim().max(100).default('')
})
const CELL=8,EPS=1e-6
const round=x=>Math.round(x*100)/100
const ancillary=a=>/(?:__(?:upgrade|subbuilding|yard)[a-z]?\d*|_ext(?:ension)?\d+)$/i.test(a.name)

// A label is a clue only. Match whole words, including camel-cased mod names,
// so "Storey", "Storehouse" or "Workshop" cannot become a shop.
const tokens=text=>text.replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2')
  .replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^a-z]+/g,' ').trim()
const retail=/\b(retail|shops?|stores?|storefronts?|shopfronts?|supermarkets?|grocer(?:y|ies)|pharmac(?:y|ies))\b/
const uses={
  mixed:/\bmixed\b/,
  commercial:/\b(commercial|restaurants?|cafes?|baker(?:y|ies))\b/,
  residential:/\b(residential|apartments?|condos?|condominiums?|housing|townhouses?|rowhouses?|bungalows?|duplex(?:es)?)\b/,
  office:/\boffices?\b/,
  industrial:/\b(industrial|warehouses?|manufacturing|factor(?:y|ies)|foundr(?:y|ies))\b/
}
const matchesUse=(words,use)=>uses[use].test(words)||use==='commercial'&&retail.test(words)
const requestedUse=(p,words=tokens(p.character+' '+p.query))=>
  p.use==='any'?Object.keys(uses).find(use=>matchesUse(words,use)):p.use
const uncertain=/\b(no|not|non|without|former|ex|unconfirmed|unverified|unknown|unclear|unlikely|possible|possibly|converted|maybe|might|could|fake|decorative)\b/
function evidence(asset,requested,wantsRetail){
  const name=tokens(asset.name)
  const review=['asset-preview','in-game'].includes(asset.reviewScope)&&asset.reviewConfidence!=='low'
    ?(asset.reviewUses??[]).filter(s=>!s.includes('?')).map(tokens).filter(s=>!uncertain.test(s)).join(' '):''
  const label=uncertain.test(name)?'':name
  // The asset picker resolves player and zone overrides. A mixed-use shop
  // named after its residential template must not re-enter a housing row.
  const facets=asset.facets
  const source=use=>{
    if(facets?.rowUse&&facets.rowUse!==use)return null
    if(facets?.manualTags?.some(t=>t.toLowerCase()===use))return 'player tag'
    if(facets?.rowUse===use)return facets.zoneHint?'shared zone hint':'asset metadata'
    return matchesUse(label,use)?'prefab name':matchesUse(review,use)?'asset review':
      facets?.uses?.includes(use)?'asset metadata':null
  }
  const use=requested&&source(requested)?requested:Object.keys(uses).find(source)
  const useEvidence=use?use[0].toUpperCase()+use.slice(1)+' cue · '+source(use):'Use unknown'
  const warning=requested&&!source(requested)
    ?'No '+requested+' evidence.'+(wantsRetail?' Check ground-floor retail.':'')
    :wantsRetail&&!retail.test(label+' '+review)?'Check ground-floor retail. No storefront evidence.':null
  return {useEvidence,warning,supports:!requested||!!source(requested)}
}

function swaps(choices,choice,row,reservation){
  const available=choices.filter(c=>c.span===choice.span&&c.back===choice.back&&(!reservation||reservation.matches(c.a)))
  const ids=new Set(row.map(l=>l.choice.a.assetId))
  const families=new Set(row.map(l=>l.choice.family))
  const out=[]
  for(const diverse of [true,false])for(const c of available){
    if(ids.has(c.a.assetId)||diverse&&families.has(c.family))continue
    ids.add(c.a.assetId)
    families.add(c.family)
    out.push(c)
    if(out.length===3)return out
  }
  return out
}

function varied(choices,variant){
  if(!variant)return choices
  // A deterministic tie breaker with enough room to mix widths and depths,
  // but smaller than the reward for matching a character term.
  let seed=variant
  return choices.map(c=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    // Shuffle facades within a terrace before changing its parcel rhythm.
    return {...c,score:c.score+seed/2**31*(c.terrace ? .25 : 1)}
  }).sort((a,b)=>b.score-a.score)
}

function anchors(p){
  const byOffset=new Map()
  const selected=p.selectedOffsets&&new Set(p.selectedOffsets)
  if(selected&&selected.size!==p.selectedOffsets.length)throw Error('Select each lot only once.')
  if(p.selectionOnly){
    if(!p.previous.length)throw Error('Select buildings from an existing row first.')
    for(const slot of p.previous){
      if(byOffset.has(slot.offsetM))throw Error('Each selected lot needs a distinct offset.')
      byOffset.set(slot.offsetM,{...slot,held:!!selected&&!selected.has(slot.offsetM)})
    }
    if(selected)for(const at of selected)if(!byOffset.has(at))throw Error('A selected lot is missing from the previous row.')
  }
  for(const slot of [...p.pinned,...p.locks]){
    const existing=byOffset.get(slot.offsetM)
    if(p.selectionOnly&&existing?.assetId!==slot.assetId)
      throw Error('A locked lot is missing from the previous row. Reopen the row.')
    if(existing&&(existing.assetId!==slot.assetId||(slot.fields?existing.fields:existing.pinned)))
      throw Error('Pinned lots overlap. Keep only one building in each space.')
    const entry=existing??{...slot}
    if(slot.version&&entry.version&&slot.version!==entry.version)throw Error('Conflicting building versions. Reopen the row.')
    if(slot.version)entry.version=slot.version
    if(slot.fields)entry.fields=[...new Set(slot.fields)]
    else entry.pinned=true
    byOffset.set(slot.offsetM,entry)
  }
  if(byOffset.size>p.maxCount)throw Error('Increase the lot limit or unpin a building.')
  if(selected&&[...selected].every(at=>byOffset.get(at).pinned))throw Error('All selected buildings are pinned. Unpin one first.')
  return [...byOffset.values()]
}

function frame(city,plan,input,canWarp=false){
  const p=blockOptions.parse(input)
  if(plan.snapshot!==city.id||p.snapshot!==undefined&&p.snapshot!==city.id||
      p.revision!==undefined&&p.revision!==plan.revision)throw Error('Map changed. Reopen the block.')
  if(p.selectedOffsets)p.selectionOnly=true
  if(!(p.spacingM%CELL)&&[...p.pinned,...p.locks,...p.previous].some(l=>l.offsetM%CELL))
    throw Error('Restore the spacing or unpin off-grid buildings before joining the lots.')
  const [x,y]=p.start,[u,v]=p.end,length=Math.hypot(u-x,v-y)
  if(length<CELL-EPS||length>1023*CELL+EPS)throw Error('Draw a frontage between 8 and 8,184 metres.')
  if(!inside(city,p.start)||!inside(city,p.end))throw Error('Keep the frontage inside the map.')
  const dx=(u-x)/length,dy=(v-y)/length,sign=p.side==='right'?1:-1
  const nx=-dy*sign,ny=dx*sign
  const bearing=(Math.atan2(-nx,ny)*180/Math.PI+360)%360
  const at=(s,t)=>[x+s*dx+(p.setback+t)*nx,y+s*dy+(p.setback+t)*ny]
  const local=([a,b])=>[(a-x)*dx+(b-y)*dy,(a-x)*nx+(b-y)*ny-p.setback]
  const shape={maxDistortionPercent:p.shape?.maxDistortionPercent??12,clearanceM:p.shape?.clearanceM??0,overflowM:p.shape?.overflowM??2}
  const warp=Boolean(canWarp&&p.polygon&&shape.maxDistortionPercent)
  // A 31 m street edge can take a 32 m end lot only with a verified cage.
  const width=warp?Math.ceil((length-EPS)/CELL):Math.floor((length+EPS)/CELL)
  if(!p.polygon&&p.shape)throw Error('Supply a zone boundary before changing the shape limits.')
  if(p.polygon)boundary(p.polygon.map(local),0)
  // Resolve addresses and obstructions on the same grid. Building dimensions
  // stay in whole game cells, even when a yard shifts the next address.
  const step=p.spacingM%CELL ? .5 : CELL
  const slots=warp?width*CELL/step:Math.floor((length+EPS)/step)
  return {...p,length,bearing,width,at,local,along:[dx,dy],back:[nx,ny],warp,shape,step,slots,anchors:anchors(p)}
}

// Clip occupied footprints in the street's own axes. Touching a shared party
// wall is permitted. Rectangular cells behind a conflict cannot front the road.
function clip(poly,axis,value,side){
  if(!poly.length)return []
  const out=[]
  let prev=poly.at(-1)
  for(const q of poly){
    const a=(prev[axis]-value)*side,b=(q[axis]-value)*side
    if((a<0)!==(b<0))out.push(q.map((v,i)=>prev[i]+(v-prev[i])*a/(a-b)))
    if(b>=0)out.push(q)
    prev=q
  }
  return out
}
function space(city,plan,p){
  const {at,slots,step,depth,local}=p
  // Unsquare may validate a shortened end lot. The nominal last cell can
  // extend past the actual property line, but its verified outline cannot.
  const length=Math.min(p.length,slots*step)
  // A drawn region can contain land between its curb and the building
  // line. A bare line may be a road centerline, so never extend it back.
  const front=p.setback&&p.polygon?Math.max(-p.setback,Math.min(0,...p.polygon.map(q=>local(q)[1]))):0
  const yards=front< -EPS?new Float64Array(slots).fill(front):null
  const strip=[at(0,front),at(length,front),at(length,depth*CELL),at(0,depth*CELL)]
  const box=extents(strip),available=new Array(slots).fill(depth)
  const obstructions=new Set()
  // A reserved slot can indicate a side street (1), another obstruction
  // (2), or both. Only an unambiguous crossing earns a corner preference.
  const edges=new Uint8Array(slots)
  function reserve(points,label,curb=false,street=false){
    if(!intersects(box,extents(points)))return
    const localPoly=curb?points.map(q=>curbPoint(local(q))):points.map(local)
    const [a,d]=localPoly
    const crossing=street&&Math.abs(d[1]-a[1])>Math.abs(d[0]-a[0])
    const [l,top,r,b]=extents(localPoly)
    if(b<=front+EPS||r<=EPS||l>=length-EPS)return
    const start=Math.max(0,Math.floor((l+EPS)/step)),stop=Math.min(slots,Math.ceil((r-EPS)/step))
    // A barrier entirely in the setback shortens the property, without
    // consuming a building slot or creating a false corner opportunity.
    if(yards&&top<0){
      for(let i=start;i<stop;i++){
        const band=clip(clip(localPoly,0,i*step,1),0,(i+1)*step,-1)
        for(const [,y] of band)yards[i]=Math.max(yards[i],Math.min(0,y))
      }
    }
    if(b<=EPS)return
    const poly=clip(clip(localPoly,1,0,1),0,length,-1)
    let blocked=false
    for(let i=start;i<stop;i++){
      const slice=clip(clip(poly,0,i*step,1),0,(i+1)*step,-1)
      if(!slice.length)continue
      const near=Math.min(...slice.map(q=>q[1]))
      const cells=Math.max(0,Math.floor((near+EPS)/CELL))
      if(!cells)edges[i]|=crossing&&near<=EPS?1:2
      if(cells<depth)blocked=true
      available[i]=Math.min(available[i],cells)
    }
    if(blocked)obstructions.add(label)
  }
  for(const f of plan.features){
    if(f.kind!=='pin'||!f.assetRef?.lotCells||['declined','archived'].includes(f.status))continue
    reserve(footprint(f),'planned lots')
  }
  for(const place of city.places??[]){
    const outline=lotOutline(place)
    if(outline)reserve(outline,'saved buildings')
    else if(place.kind==='building'&&place.pos){
      // Keep a mapped building's anchor free when no reliable size is known.
      const [s,t]=local([place.pos[0],-place.pos[2]])
      if(yards&&s>=0&&s<length&&t<0&&t>=front)yards[Math.floor(s/step)]=0
      if(s>=0&&s<length&&t>=0&&t<depth*CELL){
        const i=Math.floor(s/step)
        available[i]=Math.min(available[i],Math.floor(t/CELL))
        if(t<CELL)edges[i]|=2
        obstructions.add('buildings with unknown footprints')
      }
    }
  }
  // The curb may enter a parcel even if its centreline misses the entire
  // block. Keep the same reservation when drawing directly or dragging.
  for(const {points,kind,street} of networkClearance(city,plan,box))
    reserve(points,kind==='roads'?'roads':'tracks',true,street)
  const besideStreet=(start,end)=>edges[start-1]===1||edges[end]===1
  return {available,yards,besideStreet,obstructions:[...obstructions]}
}

// Work in street coordinates, including on the left side of an angled road.
// Shallower buildings keep the clear land behind them as yard space.
function frontage(p){
  const depth=p.depth*CELL
  const raw=p.polygon?.map(p.local)??[[0,0],[p.length,0],[p.length,depth],[0,depth]]
  function slice(poly,start,end){
    return clip(clip(poly,0,start,1),0,end,-1)
      .filter(([x,y],i,a)=>Math.hypot(x-a.at(i-1)[0],y-a.at(i-1)[1])>EPS)
  }
  const poly=slice(clip(clip(raw,1,0,1),1,depth,-1),0,p.length)
  if(poly.length<3)throw Error('The building line misses this zone. Flip the frontage or reduce the setback.')
  const planes=boundary(poly,p.shape.clearanceM)
  const world=([x,y])=>p.at(x,y)
  const plot=(from,to,{available,yards})=>{
    // Use the same address slots as the building solver. A short prefab
    // can fit in front of a track or another lot without owning its land.
    const first=Math.max(0,Math.floor((from+EPS)/p.step))
    const end=Math.min(available.length,Math.ceil((to-EPS)/p.step))
    let rear=depth,front=yards?-p.setback:0
    for(let i=first;i<end;i++){
      rear=Math.min(rear,available[i]*CELL)
      if(yards)front=Math.max(front,yards[i])
    }
    const land=front< -EPS?clip(clip(raw,1,front,1),1,rear,-1)
      :rear<depth?clip(poly,1,rear,-1):poly
    return slice(land,from,to).map(world)
  }
  // Cheap rectangle checks for interior lots. Evaluate clipped corners only
  // near the boundary, then send the winning row to Unsquare as one batch.
  const cache=new Map()
  const assess=(i,{span,back})=>{
    const key=i+':'+span+':'+back
    if(cache.has(key))return cache.get(key)
    const w=span*CELL,d=back*CELL,x=i*CELL
    const limit=p.shape.maxDistortionPercent/100
    let cost=0
    for(const {a,b,c} of planes){
      const outside=c-a*x-Math.min(0,a*w)-Math.min(0,b*d)
      if(outside<=EPS)continue
      if(!p.warp||outside>limit*Math.hypot(w*a,d*b)+EPS){
        cost=Infinity
        break
      }
      cost=1
    }
    if(cost===1){
      const lot={spanM:w,depthM:d,outline:[[x,0],[x+w,0],[x+w,d],[x,d]]}
      const [trial]=fitLots([lot],{...p.shape,polygon:poly,overflowM:0}).lots
      cost=trial.blocked?Infinity:trial.distortionPercent*.12
    }
    cache.set(key,cost)
    return cost
  }
  return {assess,plot,planes,polygon:poly.map(world)}
}

// Filter before the per-size shortlist. A rare building that satisfies all
// locks may be far below the top twelve buildings for its size.
const rowHome=c=>c.a.facets?.housing==='row'
function shortlist(ranked,p,mix,matches){
  const groups=new Map()
  for(const c of ranked){
    if(c.pinnedOnly||matches&&!matches(c.a))continue
    const key=[c.span,c.back,c.a.facets?.position,rowHome(c),...mix.map(m=>m.key(c.a))].join(':')
    if(!groups.has(key))groups.set(key,[])
    const pool=groups.get(key)
    if(pool.length<=p.maxCount&&!pool.some(v=>v.family===c.family))pool.push(c)
  }
  return [...groups.values()]
}

function reservations(ranked,eligible,p,mix){
  const locked=new Map()
  for(const {assetId,version,offsetM,pinned=false,held=false,fields=[]} of p.anchors){
    const start=offsetM/CELL,source=eligible.find(a=>a.assetId===assetId)
    if(source&&version&&version!==String(source.version))throw Error('The building at '+offsetM+' m changed version. Reopen the row.')
    const required=new Set(fields)
    if(p.selectionOnly)required.add('size')
    const fixedSize=pinned||required.has('size')
    if(!source||offsetM%p.step||offsetM>=p.slots*p.step||fixedSize&&offsetM+source.lotCells?.width*CELL>p.slots*p.step)
      throw Error('A pinned building no longer fits or is unavailable. Unpin it before reshuffling.')
    const checks=[...required].map(field=>{
      const read=properties[field],value=read(source)
      if(!value||value==='unknown')throw Error('The building at '+offsetM+' m has no known '+field+'. Remove that lock and try again.')
      return a=>read(a)===value
    })
    const matches=a=>checks.every(check=>check(a))
    // A targeted reroll means "replace this one". Search all matching
    // members before deduplicating families so another level of the same
    // design remains available if it is the only workable replacement.
    const pools=pinned||held?[]:shortlist(ranked,p,mix,a=>(!p.selectionOnly||a.assetId!==assetId)&&matches(a))
    if(!pools.length){
      // If changed filters exclude a locked property, retain only its exact
      // original member. It must still pass the shape and obstruction checks.
      const original=ranked.find(c=>c.a.assetId===assetId)
      if(!original)throw Error('No match for the locked lot at '+offsetM+' m. Check its dimensions and filters.')
      pools.push([original])
    }
    locked.set(start,{pinned,held,fields,matches,pools})
  }
  return locked
}

const slotKey=(i,c)=>i+':'+c.span+':'+c.back
// Detached layouts already allow half-metre addresses between lots. When
// skipping a blocked cell, also try the first clear address inside that cell.
// These are the only places where a rectangle can regain usable depth, so an
// unobstructed street does not pay for a half-metre search along its length.
function clearStarts(p,available,planes,ranked){
  if(p.step===CELL||p.selectionOnly)return null
  const starts=new Uint8Array(p.slots)
  for(let tick=1;tick<p.slots;tick++){
    if(available[tick]>available[tick-1])starts[tick]=1
  }
  // For an inward plane a*x+b*y >= c with a positive x component,
  // the limiting corner is at the front or back of the lot's left edge.
  for(const depth of new Set(ranked.map(c=>c.back))){
    let x=0
    for(const {a,b,c} of planes){
      if(a>0)x=Math.max(x,(c-Math.min(0,b*depth*CELL)-EPS)/a)
    }
    const tick=Math.ceil(x/p.step)
    if(tick>0&&tick<p.slots)starts[tick]=1
  }
  return starts
}

// Keep a separate best path per cell and lot count. Forced transitions at
// pinned offsets mean other widths can change freely on *both* sides.
function arrange({ranked,p,available,zone,locked,mix,besideStreet},rejected=new Set(),rectanglesOnly=false){
  const groups=p.selectionOnly?[]:shortlist(ranked,p,mix)
  const prior=new Map(p.previous.map(l=>[l.offsetM,l.assetId]))
  const priorFamily=new Map()
  if(prior.size){
    const families=new Map(ranked.map(c=>[c.a.assetId,c.family]))
    for(const [offset,id] of prior)priorFamily.set(offset,families.get(id))
  }
  const {slots,step}=p,cell=CELL/step,spacing=p.spacingM/step
  const stops=[...locked.keys()].map(i=>i*cell).sort((a,b)=>a-b)
  const states=Array.from({length:slots+1},()=>[])
  // Keep separate solutions for an open edge, a first attached house
  // awaiting its neighbor, and a run that can end or continue here.
  // A deliberate single-site placement or targeted edit keeps its footprint.
  const pair=p.maxCount>1&&!p.selectionOnly
  const open=0,pending=1,continuing=2
  // A spacing jump can step over an entire side street, track or occupied
  // address. Count breaks at the front so a clear side yard can connect a
  // run but two houses across a barrier cannot count as neighbors.
  const breaks=pair&&spacing?new Uint16Array(slots+1):null
  if(breaks)for(let j=0;j<slots;j++)breaks[j+1]=breaks[j]+Number(!available[j])
  states[0][0]={score:0,covered:0,lots:[],edge:open}
  // A fractional tail from tracing a street should not force a larger,
  // distorted site over a row of clean rectangular lots.
  const coverageKey=v=>p.length-v<.5?p.length:v
  const compare=(a,b)=>coverageKey(a.covered)-coverageKey(b.covered)||a.score-b.score
  const better=(a,b)=>!b||compare(a,b)>0
  const room=new Uint16Array(p.width+1)
  const widest=ranked.reduce((w,c)=>Math.max(w,c.span),0)
  const starts=clearStarts(p,available,zone.planes,ranked)
  for(let tick=0;tick<slots;tick++){
    if(!states[tick].length)continue
    const i=tick/cell,reservation=locked.get(i),offset=tick*step
    const stop=stops.find(s=>s>tick)??slots
    // Leave an interval before a pinned neighbor, never after the final lot.
    const limit=stop-(stop===slots?0:spacing)
    const jump=p.selectionOnly?stop:Math.min(stop,tick+cell)
    const skips=[states[jump]]
    if(starts)for(let j=tick+1;j<jump;j++){
      if(starts[j]){skips.push(states[j]);break}
    }
    room[0]=p.depth
    for(let w=1;w<=widest&&tick+w*cell<=limit;w++){
      let free=room[w-1]
      for(let j=tick+(w-1)*cell;j<tick+w*cell;j++)free=Math.min(free,Math.max(0,available[j]))
      room[w]=free
    }
    const options=[]
    for(const pool of reservation?.pools??groups){
      const c=pool[0],{span,back}=c
      if(tick+span*cell>limit||room[span]<back||rejected.has(slotKey(i,c)))continue
      const cost=zone.assess(i,c)
      if(!Number.isFinite(cost)||rectanglesOnly&&!reservation&&cost>0)continue
      const end=!i||tick+span*cell===slots||besideStreet(tick,tick+span*cell)
      const position=c.a.facets?.position
      const frontage=position==='corner'?(end?1:-2):position==='center'&&!end ? .5 : 0
      const coverage=Math.min(span*CELL,p.length-offset)
      // The single-site finder rewards the widest candidate. For a street
      // we already measure coverage across the entire row, so remove that
      // bonus and prefer several doors over a single campus on a tie.
      // An attached run can repeat narrow lots. Wider units still close
      // longer streets under the lot limit or satisfy explicit preferences.
      const widthCost=c.terrace?Math.min(3,(span-1)*1.35):Math.min(2,Math.abs(span-3)*.18)
      const scale=p.maxCount===1?0:span/p.width+widthCost
      // Repetition penalties and shuffle noise otherwise favor alternating
      // tiny and deep plots. Compare against actual clear depth here so
      // shallow corners stay useful. Full frontage still wins first.
      const unused=Math.max(0,room[span]-back)
      const depthCost=p.maxCount===1||reservation?0:Math.min(3,unused*.8)
      options.push({pool,span,coverage,weight:frontage-cost-scale-depthCost})
    }
    for(const prev of states[tick]){
      if(!prev)continue
      const n=prev.lots.length
      if(!reservation&&prev.edge!==pending){
        for(const skip of skips)if(better(prev,skip[3*n]))
          skip[3*n]=prev.edge===open?prev:{...prev,edge:open}
      }
      if(n===p.maxCount)continue
      // Score the *change* in squared error. A constant per-match reward
      // would bias the solver toward as many one-cell parcels as possible.
      const goals=mix.map(m=>{
        const count=new Map(m.history)
        for(const l of prev.lots){
          const k=m.key(l.choice.a)
          if(m.share.has(k))count.set(k,(count.get(k)??0)+1)
        }
        const need=new Map()
        let base=-1
        for(const [k,t] of m.share){
          const d=t*(m.count+n)-(count.get(k)??0)
          base+=d*d-(d+t)**2
          need.set(k,d+t)
        }
        return a=>Math.max(-2,Math.min(2,base+2*(need.get(m.key(a))??0)))
      })
      for(const {pool,span,coverage,weight} of options){
        const attached=pool[0].terrace
        if(prev.edge===pending&&!attached)continue
        const end=tick+span*cell,advance=Math.min(slots,end+spacing)
        const interrupted=breaks&&breaks[end]!==breaks[advance]
        const needsNeighbor=attached&&!reservation&&prev.edge===open
        if(needsNeighbor&&interrupted)continue
        const edge=!attached||interrupted?open:needsNeighbor?pending:continuing
        let choice,best=-Infinity
        for(const c of pool){
          const used=prev.lots.some(l=>l.choice.family===c.family)
          const adjacent=prev.lots.at(-1)?.choice.family===c.family
          const same=priorFamily.get(offset)===c.family
          const repetition=Number(used)*4+Number(adjacent)*4+(prior.get(offset)===c.a.assetId?6:same?4:0)
          const value=c.score-repetition*c.repeatWeight
          if(value>best){best=value;choice=c}
          if(!used&&!same)break
        }
        const next=states[advance]
        let balance=0
        for(const change of goals)balance+=change(choice.a)
        const last=prev.lots.at(-1)
        const touching=last&&Math.abs(last.offset+last.choice.span*CELL+p.spacingM-offset)<EPS
        const change=touching&&!reservation?Math.abs(last.choice.back-choice.back):0
        const depthPenalty=Math.min(3,change*(attached?1.5:.75))
        const widthPenalty=attached&&touching&&prev.edge!==open&&!reservation&&last.choice.span!==span?1.5:0
        const path={score:prev.score+coverage*(weight+best-depthPenalty-widthPenalty)+balance*100,covered:prev.covered+coverage+(n?p.spacingM:0)}
        const index=3*(n+1)+edge
        if(better(path,next[index]))
          next[index]={...path,edge,lots:[...prev.lots,{offset,choice,pinned:!!reservation?.pinned}]}
      }
    }
  }
  const winner=states[slots].filter(v=>v&&v.edge!==pending).sort((a,b)=>compare(b,a))[0]
  if(!winner)throw Error('A pinned lot conflicts with the available space. Unpin it or restore the earlier dimensions.')
  return winner.lots
}

function prepare(city,plan,input,matches,canWarp){
  const p=frame(city,plan,input,canWarp)
  const zone=frontage(p)
  const {bearing}=p
  const words=tokens(p.character+' '+p.query)
  const requested=requestedUse(p,words)
  const wantsRetail=retail.test(words)
  const keep=new Set(p.anchors.map(l=>l.assetId))
  const fixedFamilies=new Set(matches.filter(a=>p.anchors.some(slot=>(slot.pinned||slot.held)&&slot.assetId===a.assetId)).map(family))
  const nearby=new Set(p.nearby)
  const neighbors=new Set(matches.filter(a=>nearby.has(a.assetId)).map(family))
  const mix=[]
  // Carry deficits across streets. Repeated nearby IDs count separately.
  function targets(weights,key){
    const entries=Object.entries(weights??{})
    if(!entries.length)return
    const total=entries.reduce((n,[,weight])=>n+weight,0)
    const share=new Map(entries.map(([id,w])=>[id,w/total]))
    const ids=new Map(matches.filter(a=>nearby.has(a.assetId)).map(a=>[a.assetId,key(a)]))
    const history=new Map()
    let count=0
    for(const id of p.nearby){
      const k=ids.get(id)
      if(share.has(k)){history.set(k,(history.get(k)??0)+1);count++}
    }
    mix.push({share,key,history,count})
  }
  targets(p.mix?.uses,a=>a.facets?.rowUse)
  targets(p.mix?.collections,a=>a.packageId)
  // A player can pick an entire collection alongside individual groups. Count
  // each building once, against its specific group if chosen, else its pack.
  targets(p.mix?.groups,a=>a.facets?.groupId&&Object.hasOwn(p.mix.groups,a.facets.groupId)?a.facets.groupId:a.packageId)
  const eligible=matches.filter(a=>!ancillary(a)&&a.facets?.rowEligible!==false)
  const fits=rankInfill(eligible,plan.features,{...p,angle:bearing})
  const choices=fits.flatMap(c=>{
    const cues=evidence(c.a,requested,wantsRetail)
    const pinnedOnly=!!(c.a.pinnedOnly||mix.some(m=>!m.share.has(m.key(c.a)))||p.maxFloors&&(namedFloors(c.a.name)??Infinity)>p.maxFloors||p.use!=='any'&&!cues.supports)
    if(pinnedOnly&&!keep.has(c.a.assetId))return []
    const pin=infillPin({...c,bearing})
    if(!proposalSchema.safeParse({...pin,kind:'pin',points:[p.start],reason:'Frontage'}).success)return []
    // Style hits may describe a converted building. Keep them separate from
    // the use cue, but suppress misleading substring matches such as storey.
    const hits=c.hits.filter(h=>!retail.test(h)||retail.test(tokens(c.a.name+' '+(c.a.reviewExcerpt??''))))
    const group=family(c.a)
    const rowBonus=p.maxCount>1&&c.a.facets?.uses?.length?1.1:0
    const terrace=p.maxCount>1&&!p.selectionOnly&&rowHome(c)
    // Repeated designs are ordinary in attached housing. Bound their
    // combined influence even when a neighbor is also pinned or reshuffled.
    const repeatWeight=terrace ? .05 : 1
    const repeated=fixedFamilies.has(group)?4:neighbors.has(group)?2.5:0
    const penalty=repeated*repeatWeight+(c.a.facets?.access==='All'?2:0)
    return [{...c,hits,...cues,pinnedOnly,terrace,repeatWeight,family:group,score:c.score+rowBonus-penalty-5*(c.hits.length-hits.length)-(cues.supports?0:4)}]
  }).sort((a,b)=>b.score-a.score)
  const {available,yards,obstructions,besideStreet}=space(city,plan,p)
  // Send the same limits used on drop to the map once per row. Merge
  // adjacent intervals so long, unobstructed streets need no cell arrays.
  const reserved=[]
  for(let i=0;i<available.length;){
    const start=i,depth=available[i++]
    while(i<available.length&&available[i]===depth)i++
    if(depth<p.depth)reserved.push([start*p.step,i*p.step,depth*CELL])
  }
  if(p.slots*p.step<p.length-EPS)reserved.push([p.slots*p.step,p.length,0])
  const placement={origin:p.at(0,0),along:p.along,back:p.back,planes:zone.planes,reserved}
  const ranked=varied(choices,p.variant)
  const locked=reservations(ranked,eligible,p,mix)
  return {p,city,plan,matches:eligible,zone,placement,fits,ranked,locked,available,yards,besideStreet,obstructions,mix,manualOnly:matches.length-eligible.length}
}

function whyOpen({p,fits,matches,available,obstructions,manualOnly,mix}){
  if(obstructions.length&&!available.some(d=>d>0))
    return 'The building line is blocked by '+obstructions.join(', ')+'. Try the opposite side or move it farther from the street.'
  if(!matches.length)return manualOnly?'This selection contains only manual assets. Choose another collection or tag a custom building as infill in the finder.':'No enabled assets match these collection or tag filters. Clear a filter or check the active playset.'
  if(!fits.length){
    const lots=matches.map(a=>a.lotCells).filter(Boolean)
    const depths=lots.filter(l=>l.width<=p.width).map(l=>l.depth)
    const widths=lots.filter(l=>l.depth<=p.depth).map(l=>l.width)
    if(depths.length)return 'This row is '+p.depth+' cells deep. Try a depth of '+Math.min(...depths)+' cells or more.'
    if(widths.length)return 'The narrowest match needs '+(Math.min(...widths)*CELL)+' m of frontage. Try a longer edge.'
    return 'Try a longer or deeper frontage or clear a collection filter.'
  }
  if(p.maxFloors)return 'No matching asset explicitly names a floor count within your limit. Drop the limit to include unknown heights.'
  if(p.use!=='any')return 'No fitting candidates with '+p.use+' evidence. Try any use.'
  if(mix.length)return 'No eligible buildings fit this mix. Add another type or collection.'
  return 'Check the selected package or choose a different building type.'
}

// Keep the solver's street address stable when a player edits a pose. Recheck
// the actual rectangle against the same setback, clipped zone and reserved
// cells as the solver. An edited lot can use a gap but cannot displace a peer.
function checkPose({placement},outline){
  const {violation}=placementCheck(placement,outline)
  if(violation?.kind==='reserved')throw Error('That move crosses reserved space. Keep clear of existing buildings, roads and tracks.')
  if(violation)throw Error('Keep all four corners inside the buildable zone and behind the setback.')
}

function assemble(context,row,fit=null){
  const {city,plan,p,ranked,zone,obstructions}=context
  const poses=new Map(p.pinned.filter(l=>l.pose).map(l=>[l.offsetM,l.pose]))
  if(poses.size){
    if(fit?.adjustedCount||fit?.blockedCount)throw Error('Restore edited buildings or turn off shape fitting before reshuffling.')
    // No cage changed shape. Discard the nominal render geometry.
    fit=null
  }
  const {bearing,at}=p
  const warnings=[]
  let blocked=false
  const choices=ranked.filter(c=>!c.pinnedOnly)
  const gaps=[],lots=[]
  let cursor=0
  if(!choices.length&&!row.length)warnings.push(whyOpen(context))
  else if(!row.length&&p.maxCount>1&&choices.every(rowHome))
    warnings.push('Row homes need at least two neighboring lots. Try a longer clear frontage or choose a single building manually.')
  else if(!row.length)warnings.push(obstructions.length?
    'No continuous space remains between '+obstructions.join(', ')+'. Try a different street edge or reduce the depth.':
    'No rectangular footprint fits the clear part of this zone. Try a shallower row or a longer edge.')
  if(obstructions.length)warnings.push('Left room for '+obstructions.join(', ')+'. Check actual clearances in game.')
  const editable=l=>!l.pinned&&!context.locked.get(l.offset/CELL)?.held
  if(row.some(l=>editable(l)&&l.choice.pinnedOnly))warnings.push('A property lock has no matches under the current filters. Kept the original building.')
  if(p.selectionOnly){
    const kept=row.filter(l=>editable(l)&&!l.choice.pinnedOnly&&p.previous.some(old=>old.offsetM===l.offset&&old.assetId===l.choice.a.assetId))
    if(kept.length)warnings.push('No other building fits the selection at '+kept.map(l=>l.offset+' m').join(', ')+'. Try fewer locks or broader filters.')
  }
  for(const [ids,key,label] of [
    [p.filters?.collections,a=>a.packageId,a=>a?.packageName],
    [p.filters?.groups,a=>a.facets?.groupId,a=>a?.facets?.groupName]
  ])for(const id of ids??[]){
    if(choices.some(c=>key(c.a)===id))continue
    const members=context.matches.filter(a=>key(a)===id)
    const depth=Math.min(...members.filter(a=>a.lotCells?.width<=p.width).map(a=>a.lotCells.depth))
    const name=label(members[0])??id
    if(Number.isFinite(depth)&&depth>p.depth)warnings.push(name+' needs at least '+depth+' cells of depth. This edge has '+p.depth+'.')
    else warnings.push('No matching infill from '+name+' on this edge.')
  }
  for(const type of Object.keys(p.mix?.uses??{})){
    if(!choices.some(c=>c.a.facets?.rowUse===type))warnings.push('No '+type+' matches for this edge and selection.')
  }
  if(p.query&&choices.length&&!choices.some(c=>c.a.matchBoost>0))
    warnings.push('No text match. Showing buildings that fit the lot and selected filters.')
  if(!p.selectionOnly&&p.previous.length&&row.length===p.previous.length&&row.every(l=>p.previous.some(v=>v.offsetM===l.offset&&v.assetId===l.choice.a.assetId)))
    warnings.push(row.every(l=>l.pinned)?'All buildings are pinned. Unpin one to try another row.':'No different row ranked higher. Try a broader selection or another shuffle.')
  const gap=to=>{
    if(to-cursor>EPS)gaps.push({offsetM:cursor,lengthM:round(to-cursor)})
  }
  // Split deliberate spacing into side yards without changing the game lots.
  // Only bridge a clear strip up to one zoning cell. Longer breaks, moved
  // buildings and adjusted cages may have other uses for that land.
  const propertyLines=new Map()
  if(p.spacingM>0&&p.spacingM<=CELL&&!poses.size&&!fit?.adjustedCount&&!fit?.blockedCount){
    const {available,yards}=context
    for(let i=1;i<row.length;i++){
      const left=row[i-1],from=left.offset+left.choice.span*CELL,to=row[i].offset
      if(to-from!==p.spacingM)continue
      let clear=true
      for(let j=from/p.step;j<to/p.step;j++){
        if(available[j]!==p.depth||(yards&&yards[j]>-p.setback+EPS)){clear=false;break}
      }
      if(clear)propertyLines.set(i,(from+to)/2)
    }
  }
  function makeLot(offset,choice,index,alternative){
    const {span,back,hits,a}=choice
    const pose=poses.get(offset)
    const center=pose?.center??at(offset+span*CELL/2,back*CELL/2)
    // Keep full precision. Rounding a diagonal bearing to 0.1° can push a
    // building over a shared lot line, particularly on deep industrial lots.
    const angle=pose?.bearing??bearing
    const pin=infillPin({...choice,bearing:angle})
    pin.note=pin.note.replace(angle+'°',round(angle)%360+'°')
    pin.assetRef.siteNumber=index+1
    const item={...pin,kind:'pin',points:[center],reason:'Fits '+span+' × '+back+' cells along this frontage. Check facade, street access and setbacks.'}
    const outline=footprint(item)
    if(pose)checkPose(context,outline)
    const site=siteCheck(city,item),notes=[]
    if(pose&&(site?.overlaps?.length||site?.terrain?.wet))throw Error('Keep the building clear of roads, tracks and water.')
    if(!outline.every(q=>inside(city,q))){notes.push('Outside the map.');blocked=true}
    if(site?.overlaps?.length){notes.push('Road or rail centerline inside the lot.');blocked=true}
    if(site?.terrain?.wet){notes.push('Water on this site.');blocked=true}
    if(!site?.terrain||site.terrain.unknown)notes.push('Ground unverified.')
    else if(site.terrain.relief>2)notes.push(round(site.terrain.relief)+' m elevation change.')
    if(site?.frontage?.distanceM==null)notes.push('No saved road within 64 m in front.')
    const access=a.facets?.access
    if(access&&access!=='Front')notes.push('Check street access · '+access.replace(/([a-z])([A-Z])/g,'$1 $2')+'.')
    else if(a.facets?.position==='corner'&&offset>EPS&&offset+span*CELL<p.length-EPS&&
        (pose||!context.besideStreet(offset/p.step,(offset+span*CELL)/p.step)))
      notes.push('Interior lot. Check corner access.')
    if(a.nameCollision||a.saveEvidence?.status==='conflicting')notes.push('Ambiguous asset name. Verify the package.')
    if(choice.repeats.length||row.some((l,i)=>(alternative?i!==index:i<index)&&l.choice.family===choice.family))notes.push('Design repeated.')
    if(choice.warning)notes.push(choice.warning)
    if(!hits.length&&p.character)notes.push('Size match only. Check character.')
    if(plan.features.some(f=>!['declined','archived'].includes(f.status)&&f.assetRef?.assetId===a.assetId&&Math.hypot(...f.points[0].map((x,i)=>x-center[i]))<.05)){
      if(alternative)return null
      notes.push('Existing pin at this point.');blocked=true
    }
    item.note+=' '+choice.useEvidence+'.'
    if(notes.length)item.note+=' '+notes.join(' ')
    const front=(fit?.lots[index].outline??outline).slice(0,2).map(q=>p.local(q)[0])
    const plot=pose?outline:zone.plot(propertyLines.get(index)??Math.min(...front),
      propertyLines.get(index+1)??Math.max(...front),context)
    return {name:a.name,displayName:pin.name,packageName:a.packageName,version:a.version,namedFloors:namedFloors(a.name),center,outline,plot,offsetM:offset,spanM:span*CELL,depthM:back*CELL,hits,warnings:notes,useEvidence:choice.useEvidence,
      ...(pose?{pose}:{}),assetId:a.assetId,facets:a.facets,manualTags:a.facets?.manualTags??[],pinned:row[index].pinned,
      lockedFields:context.locked.get(offset/CELL)?.fields??[],
      reviewScope:a.reviewScope??null,confidence:a.reviewConfidence??null,placementVerified:false,item}
  }
  for(const [index,{offset,choice}] of row.entries()){
    const lot=makeLot(offset,choice,index,false)
    const front=lot.pose?[offset,offset+lot.spanM]:(fit?.lots[index].outline??lot.outline).slice(0,2).map(q=>p.local(q)[0])
    gap(Math.max(0,Math.min(...front)))
    cursor=Math.min(p.length,Math.max(...front))
    lot.alternatives=lot.pose?[]:swaps(choices,choice,row,context.locked.get(offset/CELL)).map(c=>makeLot(offset,c,index,true)).filter(Boolean)
    lots.push(lot)
  }
  gap(p.length)
  if(blocked)warnings.push('Resolve flagged sites before sending the row for review.')
  const items=lots.map(l=>l.item)
  if(poses.size){
    for(const l of lots)if(l.pose){
      const gap=nearestLotGap(l.item,items)
      if(gap?.overlap)throw Error('That position overlaps another building in this row.')
      const {gapM}=placementCheck(context.placement,l.outline)
      l.measured={streetEdgeM:round(p.setback+gapM),nearestLot:gap?.other.assetRef.siteNumber??null,
        nearestGapM:gap?round(gap.gapM):null}
    }
    warnings.push('Edited buildings keep their street addresses. Spacing and gaps describe the original lots. Check street access.')
  }
  const action=blocked||!lots.length||fit?.adjustedCount||fit?.blockedCount?null:lots.length===1?{op:'propose',...items[0]}:{op:'proposeGroup',title:p.title,items}
  return {snapshot:city.id,revision:plan.revision,title:p.title,variant:p.variant,use:p.use,lengthM:round(p.length),bearing:round(bearing)%360,
    nextShuffle:lots.length?rowShuffle(lots,{snapshot:city.id,revision:plan.revision,variant:p.variant}):null,
    fitMode:fit?'unsquare':p.polygon?'rectangular':'none',fit,placement:context.placement,
    spacingM:p.spacingM,setback:p.setback,gapM:round(gaps.reduce((sum,g)=>sum+g.lengthM,0)),gaps,matched:choices.length,warnings,lots,action}
}

export function planBlock(city,plan,input,matches){
  const context=prepare(city,plan,input,matches,false)
  return assemble(context,arrange(context))
}

function nominalLots(p,row){
  return row.map(({offset,choice})=>{
    const spanM=choice.span*CELL,depthM=choice.back*CELL
    const center=p.at(offset+spanM/2,depthM/2)
    const {assetRef}=infillPin({...choice,bearing:p.bearing})
    return {outline:footprint({points:[center],assetRef}),spanM,depthM}
  })
}

export async function previewBlock(city,plan,input,matches,fitRow){
  if(!fitRow||!input.polygon)return planBlock(city,plan,input,matches)
  const context=prepare(city,plan,input,matches,true)
  const {p,zone,obstructions}=context
  const rejected=new Set()
  // A rounded corner can fall outside the original boundary even when the
  // continuous fit succeeded. Try a different width/depth before leaving a gap.
  for(let attempt=0;attempt<3;attempt++){
    const row=arrange(context,rejected,attempt===2)
    if(!row.length)return assemble(context,row)
    const options={...p.shape,polygon:zone.polygon,lots:nominalLots(p,row)}
    const last=row.at(-1)
    const tail=p.length-last.offset-last.choice.span*CELL
    if(obstructions.length||attempt===2||tail>=0&&tail<.5&&input.shape?.overflowM==null)options.overflowM=0
    const fit=await verifiedFit(fitRow,options)
    if(!fit.blockedCount)return assemble(context,row,fit)
    for(const [i,lot] of fit.lots.entries()){
      if(!lot.blocked)continue
      const {offset,choice,pinned}=row[i]
      if(pinned)throw Error('A pinned building cannot pass the shape check. Unpin it or restore its previous limits.')
      rejected.add(slotKey(offset/CELL,choice))
    }
  }
  throw Error('The shape check could not confirm this row. Reduce the depth or use another edge.')
}

export async function searchBlock(city,plan,options,fitRow){
  const p=frame(city,plan,options,!!fitRow)
  const {query,filters,anchors}=p
  const {matches,places,snapshot,warnings}=await searchBuildingPool({
    query,filters,match:'prefer',keepIds:anchors.map(l=>l.assetId),width:1023,depth:1023,fit:'within',rotate:false
  })
  if(snapshot!==city.id)throw Error('The map changed. Reopen the block.')
  const palette=streetStyle(matches,{...p,requestedUse:requestedUse(p)},
    a=>!ancillary(a)&&(p.use==='any'||evidence(a,p.use,false).supports))
  const result=await previewBlock({...city,places},plan,options,palette.matches,fitRow)
  result.autoStyle=palette.autoStyle
  if(result.autoStyle&&!result.lots.length)
    result.warnings.unshift('No fits in '+result.autoStyle.name+'. Choose a different group to change the street style.')
  result.inventoryWarnings=warnings
  if(!places)result.warnings.push('Saved building footprints unavailable.')
  return result
}
