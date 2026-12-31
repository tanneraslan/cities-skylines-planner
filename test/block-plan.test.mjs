import test from 'node:test'
import assert from 'node:assert/strict'
import {planBlock,searchBlock} from '../src/block-plan.mjs'
import {mutate} from '../src/plan.mjs'
import {validFrontage} from '../src/asset-pin.mjs'

const raster={height:2,width:2,scale:1}
const city={id:'lake',bounds:{minX:-400,maxX:400,minZ:-400,maxZ:400},terrain:raster,water:raster,
  heights:[0,0,0,0],depths:[0,0,0,0],network:[],places:[]}
const plan={snapshot:city.id,revision:7,features:[]}
const opts={start:[0,0],end:[64,0],side:'right',depth:4,character:'brick mill'}
const building=(i,width=4,depth=4,name='Mill '+i)=>({
  name,packageName:'Mills',packageId:'pdx_mods:13',version:'1',assetId:'pdx_mods:13:'+String(i).padStart(24,'0'),
  lotCells:{width,depth}
})
const match=building(1)
test('a side street inside a frontage creates two more corner opportunities without touching reserved space',()=>{
  const pool=Array.from({length:12},(_,i)=>({...building(i+1,2,2,'Shop '+(i+1)),facets:{position:i<6?'center':'corner'}}))
  const street={kind:'roads',width:16,pts:[-48,-16,16,48].flatMap(z=>[56,0,z])}
  const run=(e,extra={},tags=[])=>planBlock({...city,network:[e]},{...plan,networkTitles:tags},
    {...opts,end:[112,0],...extra},pool)
  const positions=r=>r.lots.map(l=>l.facets.position)
  for(const side of ['right','left']){
    const row=run(street,{side})
    assert.deepEqual(row.lots.map(l=>l.offsetM),[0,16,32,64,80,96])
    assert.deepEqual(positions(row),['corner','center','corner','corner','center','corner'])
    assert.ok(row.lots.every(l=>!l.warnings.some(w=>w.includes('Interior lot'))))
    const kept=run(street,{side,pinned:[{offsetM:32,assetId:pool[0].assetId}],
      locks:[{offsetM:64,assetId:pool[1].assetId,fields:['frontage']}]})
    assert.equal(kept.lots[2].assetId,pool[0].assetId)
    assert.equal(kept.lots[3].facets.position,'center')
  }
  const simple=['corner','center','center','center','center','corner']
  assert.deepEqual(positions(run({...street,kind:'rails'})),simple)
  assert.deepEqual(positions(run({...street,prefab:'Highway Ramp'})),simple)
  assert.deepEqual(positions(run({...street,pts:street.pts.map((v,i)=>i%3===1?12:v)})),simple)
  assert.deepEqual(positions(run(street,{},[{role:'mainline',segmentIds:['base-0']}])),simple)
  // An unconnected driveway near the rear of the first cell has no corner.
  assert.deepEqual(positions(run({...street,pts:[-2,-16,-32,-48].flatMap(z=>[56,0,z])})),simple)
  const crossed=planBlock({...city,network:[street,{...street,kind:'rails'}]},plan,{...opts,end:[112,0]},pool)
  assert.deepEqual(positions(crossed),simple)
})
test('a floor limit needs a specific count in the prefab name',()=>{
  const r=planBlock(city,plan,{...opts,maxFloors:5},
    ['Mill 6-storey','Lofts L1','Office 2-6 Floors','Brick Podium Apartments 5 Storey'].map((name,i)=>building(i,4,4,name)))
  assert.equal(r.matched,1)
  assert.equal(r.lots[0].namedFloors,5)
})
test('plans a complete mixed row and returns valid review proposals without changing the plan',()=>{
  const row=planBlock(city,plan,opts,[building(2,5),building(3,4),match])
  assert.equal(row.action.op,'proposeGroup')
  assert.deepEqual(row.lots.map(l=>l.name),['Mill 3','Mill 1'])
  assert.equal(row.gapM,0)
  assert.equal(row.bearing,0)
  assert.equal(row.revision,7)
  assert.deepEqual(row.lots.map(l=>l.center),[[16,16],[48,16]])
  assert.equal(plan.features.length,0)
  const result=mutate(city,plan.features,row.action,'agent')
  assert.equal(result.features.length,2)
  for(const f of result.features){
    assert.equal(f.status,'review')
    assert.equal(validFrontage(f.assetRef),true)
    assert.equal(f.group.members.length,2)
  }
})
test('frontages stay flush on oblique roads from either side and with setbacks',()=>{
  const d=Math.hypot(67,53)
  for(const side of ['left','right']){
    const result=planBlock(city,plan,{...opts,end:[67,53],side,setback:7},[match])
    const [a,b]=result.lots
    assert.equal(a.placementVerified,false)
    const signed=([x,y])=>(67*y-53*x)/d
    const dir=side==='left'?-1:1
    assert(Math.abs(signed(a.center)-23*dir)<1e-8)
    for(const p of a.outline.slice(0,2))assert(Math.abs(signed(p)-7*dir)<1e-8)
    assert(a.outline.some(x=>b.outline.some(y=>Math.hypot(x[0]-y[0],x[1]-y[1])<1e-8)))
    assert(validFrontage(a.item.assetRef))
    assert.equal(result.gapM,Math.round((d-64)*100)/100)
  }
})
test('declining a row releases its addresses while an active proposal prevents duplicate review',()=>{
  const first=planBlock(city,plan,opts,[building(2),match])
  const {features}=mutate(city,[],first.action,'agent')
  assert.throws(()=>mutate(city,features,first.action,'agent'),/overlaps existing/)
  const declined=features.map(f=>({...f,status:'declined'}))
  const second=planBlock(city,{...plan,features:declined},opts,[building(2),match])
  assert.equal(second.action.op,'proposeGroup')
  assert.equal(mutate(city,declined,second.action,'agent').features.length,4)
})
test('a setback keeps the full bounded front yard without moving the building or claiming the road',()=>{
  const home=building(7,2,2)
  for(const sign of [1,-1]){
    const polygon=[[0,0],[32,0],[32,sign*40],[0,sign*40]]
    const input={...opts,side:sign===1?'right':'left',end:[32,0],setback:12,polygon,depth:5}
    const road={kind:'roads',width:16,pts:[-20,0,32,52].flatMap(x=>[x,0,0])}
    const front=poly=>Number(Math.min(...poly.map(q=>q[1]*sign)).toFixed(6))
    const row=planBlock({...city,network:[road]},plan,input,[home])
    assert.deepEqual(row.lots.map(l=>front(l.plot)),[8,8])
    assert.deepEqual(row.lots.map(l=>front(l.outline)),[12,12])
    assert.deepEqual(row.placement.origin,[0,sign*12])
    const plain=planBlock(city,plan,input,[home])
    assert.deepEqual(plain.lots.map(l=>front(l.plot)),[0,0])
    assert.deepEqual(plain.action.items.map(i=>i.points),row.action.items.map(i=>i.points))
    const free=planBlock(city,plan,{...input,polygon:undefined},[home])
    assert.deepEqual(free.lots.map(l=>front(l.plot)),[12,12])
  }
})
test('only clear front yards reach a tapered property edge across half-metre address slots',()=>{
  const input={...opts,end:[33.5,0],spacingM:1.5,setback:12,depth:5,
    polygon:[[0,0],[33.5,4],[33.5,40],[0,40]]}
  const pin={kind:'pin',status:'draft',points:[[24,5]],assetRef:{lotCells:{width:1,depth:1}}}
  const row=planBlock(city,{...plan,features:[pin]},input,[building(7,2,2)])
  const [first,second]=row.lots
  assert.ok(first.plot.some(([x,y])=>x===0&&y===0))
  assert.ok(first.plot.some(([x,y])=>x===16.75&&Math.abs(y-16.75*4/33.5)<1e-6))
  assert.equal(Math.min(...second.plot.map(q=>q[1])),9)
  assert.deepEqual(row.lots.map(l=>l.offsetM),[0,17.5])
  assert.deepEqual(row.placement.reserved,[])
})
test('a variant is repeatable and avoids treating upgrades as new facades',()=>{
  const pool=['Mill_L1_4x4','Mill_L2_4x4','Mill annex','Mill__UpgradeL1','Mill__YardA4'].map((name,i)=>building(i,4,4,name))
  const first=planBlock(city,plan,opts,pool)
  assert.equal(first.matched,3)
  assert.deepEqual(first.lots.map(l=>l.name),['Mill_L1_4x4','Mill annex'])
  const options={...opts,variant:1}
  const alt=planBlock(city,plan,options,pool)
  assert.deepEqual(alt,planBlock(city,plan,options,pool))
  assert.notDeepEqual(alt.lots,first.lots)
  assert.ok(alt.lots.some(l=>l.name==='Mill annex'))
  assert.throws(()=>planBlock(city,plan,{...opts,variant:-1},pool))
})
test('style and exact lot geometry beat alphabetical order, with no speculative side entry or review disclosure',()=>{
  const input={...opts,end:[32,0],character:'industrial'}
  const pool=Array.from({length:52},(_,i)=>building(i))
  pool.push({...building(70),reviewExcerpt:'Industrial iron windows',reviewScope:'asset-preview'})
  const result=planBlock(city,plan,input,pool)
  assert.equal(result.action.op,'propose')
  assert.equal(result.action.name,'Mill 70')
  assert.deepEqual(result.lots[0].hits,['industrial'])
  assert.ok(!JSON.stringify(result).includes('iron windows'))
  assert.equal(mutate(city,[],result.action,'agent').features[0].status,'review')
  assert.equal(planBlock(city,plan,input,[building(7,5,3)]).action,null)
  assert.equal(planBlock(city,plan,input,[{...match,assetId:'wrong'}]).action,null)
})
test('skip existing saved footprints and active planned pins while allowing a shared lot boundary',()=>{
  const place={pos:[16,180,-16],rotation:[0,0,0,1],lot:[4,4],kind:'building'}
  const pin={kind:'pin',points:[[80,16]],status:'review',assetRef:{lotCells:{width:4,depth:4}}}
  const run=status=>planBlock({...city,places:[place]},{...plan,features:[{...pin,status}]},{...opts,end:[96,0]},[match])
  const row=run('review')
  assert.equal(row.action.op,'propose')
  assert.deepEqual(row.lots.map(l=>l.center),[[48,16]])
  assert.deepEqual(row.gaps,[{offsetM:0,lengthM:32},{offsetM:64,lengthM:32}])
  assert.equal(run('declined').lots.length,2)
})
test('detached homes start at the clear edge of a partial obstruction and respect a pinned neighbor',()=>{
  const home=building(1,2,3,'Cottage')
  const place={pos:[-1,0,-12],rotation:[0,0,0,1],lot:[1,3],kind:'building'}
  const run=extra=>planBlock({...city,places:[place]},plan,{...opts,end:[37,0],spacingM:2,...extra},[home])
  const row=run()
  assert.deepEqual(row.lots.map(l=>l.offsetM),[3,21])
  assert.deepEqual(row.gaps,[{offsetM:0,lengthM:3},{offsetM:19,lengthM:2}])
  assert.equal(row.action.op,'proposeGroup')
  const pinned=run({pinned:[{offsetM:21,assetId:home.assetId}]})
  assert.deepEqual(pinned.lots.map(l=>[l.offsetM,l.pinned]),[[3,false],[21,true]])
  // A full-cell layout must still follow the original zoning grid.
  const grid=run({spacingM:0})
  assert.equal(grid.lots.length,1)
  assert.equal(grid.lots[0].offsetM%8,0)
})
test('a break in the middle of a street restarts the spacing at its far side',()=>{
  const home=building(1,1,3,'Cottage')
  const place={pos:[15,0,-12],rotation:[0,0,0,1],lot:[1,3],kind:'building'}
  const input={...opts,end:[47,0],spacingM:2}
  const run=extra=>planBlock({...city,places:[place]},plan,{...input,...extra},[home])
  const row=run()
  assert.deepEqual(row.lots.map(l=>l.offsetM),[0,19,29,39])
  assert.deepEqual(row.lots.map(l=>Math.max(...l.plot.map(q=>q[0]))),[8,28,38,47])
  const shuffled=run({...row.nextShuffle,selectedOffsets:[19]})
  assert.deepEqual(shuffled.lots.map(l=>l.offsetM),[0,19,29,39])
})
test('side yards meet halfway without moving buildings or absorbing reserved strips',()=>{
  const pool=['Cottage','Bungalow','Duplex'].map((name,i)=>building(i+1,2,3,name))
  const bounds=poly=>[Math.min(...poly.map(q=>q[0])),Math.max(...poly.map(q=>q[0]))]
    .map(x=>Math.round(x*1e6)/1e6||0)
  for(const side of ['left','right']){
    const run=(spacingM,places=[])=>planBlock({...city,places},plan,{...opts,side,spacingM,end:[32+spacingM,0]},pool)
    for(const gap of [.5,2.5,8]){
      const row=run(gap)
      const line=16+gap/2
      assert.deepEqual(row.lots.map(l=>bounds(l.plot)),[[0,line],[line,32+gap]])
      assert.deepEqual(row.lots.map(l=>bounds(l.outline)),[[0,16],[16+gap,32+gap]])
      assert.deepEqual(row.action.items.map(i=>i.points[0][0]),[8,24+gap])
      assert.deepEqual(row.gaps,[{offsetM:16,lengthM:gap}])
      for(const l of row.lots)assert.deepEqual(l.alternatives[0].plot,l.plot)
    }
    const place={pos:[20,0,side==='left'?28:-28],rotation:[0,0,0,1],lot:[1,1],kind:'building'}
    assert.deepEqual(run(8,[place]).lots.map(l=>bounds(l.plot)),[[0,16],[24,40]])
    assert.deepEqual(run(10).lots.map(l=>bounds(l.plot)),[[0,16],[26,42]])
  }
})
test('a spacing interval crossing an occupied address cannot join two isolated row homes',()=>{
  const row={...building(1,1,3,'Townhome'),facets:{housing:'row'}}
  const detached=building(2,1,3,'Cottage')
  const places=[{pos:[12,0,-12],rotation:[0,0,0,1],lot:[1,3],kind:'building'}]
  const run=(length,extra={},asset=row)=>planBlock({...city,places},plan,
    {...opts,end:[length,0],spacingM:8,...extra},[asset])
  assert.equal(run(24).action,null)
  assert.deepEqual(run(40).lots.map(l=>l.offsetM),[16,32])
  assert.deepEqual(run(24,{},detached).lots.map(l=>l.offsetM),[0,16])
  const pinned=run(24,{pinned:[{offsetM:0,assetId:row.assetId}]})
  assert.deepEqual(pinned.lots.map(l=>[l.offsetM,l.pinned]),[[0,true]])
})
test('a crossing track ends a row even when its entire width is inside fractional spacing',()=>{
  const row={...building(1,1,2,'Townhome'),facets:{housing:'row'}}
  const crossing={kind:'rails',width:4,pts:[20,0,-20,-40].flatMap(z=>[22.5,0,z])}
  const run=network=>planBlock({...city,network},plan,{...opts,end:[33,0],spacingM:4.5},[row])
  assert.deepEqual(run([]).lots.map(l=>l.offsetM),[0,12.5,25])
  assert.deepEqual(run([crossing]).lots.map(l=>l.offsetM),[0,12.5])
})
test('a diagonal boundary releases a full-depth lot at the next half metre, on either side',()=>{
  const home=building(1,2,3,'Cottage')
  for(const sign of [1,-1]){
    const run=end=>planBlock(city,plan,{...opts,end:[end,0],side:sign===1?'right':'left',spacingM:2,
      polygon:[[0,0],[end,0],[end,sign*24],[3.1,sign*24]]},[home])
    const row=run(37.5)
    assert.deepEqual(row.lots.map(l=>l.offsetM),[3.5,21.5])
    for(const lot of row.lots)for(const [x,y] of lot.outline)assert(x>=3.1*sign*y/24-1e-6)
    assert.equal(run(37).lots.length,1)
  }
})
test('strict commercial rows can leave gaps and ignore covers, style notes, uncertainty and partial words',()=>{
  const input={...opts,use:'commercial',character:'Brick commercial storefronts'}
  const apartments=building(10,4,4,'Brick Apartments 5 Storey')
  const unsupported=[
    {...apartments,packageName:'Downtown Retail',reviewScope:'asset-preview',reviewExcerpt:'commercial-style facade'},
    {...building(11),reviewScope:'asset-preview',reviewUses:['No commercial units']},
    {...building(12),reviewScope:'package-cover',reviewUses:['Shops']},
    {...building(13),reviewScope:'in-game',reviewConfidence:'low',reviewUses:['retail']},
    ...['Mobile workshop','Storehouse','ResidentialLow','Storey Apartments','NonCommercialGarage'].map((name,i)=>building(30+i,4,4,name))
  ]
  const empty=planBlock(city,plan,input,unsupported)
  assert.equal(empty.matched,0)
  assert.equal(empty.action,null)
  assert.equal(empty.gapM,64)
  assert.match(empty.warnings[0],/commercial evidence/)
  const mixed=planBlock(city,plan,input,[...unsupported,building(5,5,3,'USNE_CommercialHighCorner_L1')])
  assert.equal(mixed.matched,1)
  assert.equal(mixed.gapM,24)
  assert.match(mixed.lots[0].useEvidence,/Commercial cue · prefab/)
  assert.match(mixed.lots[0].warnings.join(' '),/storefront/)
  const soft=planBlock(city,plan,{...input,use:'any'},[apartments])
  assert.match(soft.lots[0].useEvidence,/Residential/)
  assert.match(soft.lots[0].warnings.join(' '),/No commercial evidence.*retail/)
  assert.match(soft.action.items[0].note,/No commercial evidence/)
})
test('review use cues require member evidence and scoped use filters exclude other candidates',()=>{
  const shop={...building(20,4,4,'South Hall'),reviewScope:'asset-preview',reviewUses:['Ground floor shops']}
  const pool=[shop,building(21,4,4,'IndustrialHigh01'),building(22,4,4,'MidRiseOfficeBlock'),building(23,4,4,'NA_ResidentialLow')]
  for(const [i,use] of ['commercial','industrial','office','residential'].entries()){
    const row=planBlock(city,plan,{...opts,use},pool)
    assert.equal(row.matched,1)
    assert.equal(row.lots[0].name,pool[i].name)
    if(!i)assert.match(row.lots[0].useEvidence,/asset review/)
    assert.ok(!JSON.stringify(row).includes('Ground floor shops'))
  }
})
test('inline swaps match orientation, exact lot dimensions and position while retaining candidate-specific warnings',()=>{
  const input={...opts,start:[1,2],end:[65,50],setback:5,use:'commercial',character:'brick'}
  const pool=['BrickShop_L1','BrickShop_L2','BrickCafe','Robin Shop','The Shop','Other Shop','Storey']
    .map((name,i)=>({...building(i,5,3,name),nameCollision:i>=3}))
  pool.push(building(99,5,2,'Short Shop'),building(100,3,5,'Side Shop'),pool[3])
  const row=planBlock(city,plan,input,pool)
  assert.equal(row.lots.length,2)
  for(const [i,lot] of row.lots.entries()){
    assert.equal(lot.alternatives.length,3)
    const ids=new Set(row.lots.map(l=>l.item.assetRef.assetId))
    for(const a of lot.alternatives){
      assert.equal(ids.has(a.item.assetRef.assetId),false)
      ids.add(a.item.assetRef.assetId)
      assert.deepEqual(a.center,lot.center)
      assert.deepEqual(a.outline,lot.outline)
      assert.deepEqual(a.item.assetRef.frontageOffsetM,lot.item.assetRef.frontageOffsetM)
      assert.equal(a.item.assetRef.siteNumber,i+1)
      assert.equal(a.alternatives,undefined)
      assert.doesNotMatch(a.name,/_L2|Side Shop|Short Shop|Storey/)
      assert.match(a.warnings.join(' '),/Ambiguous/)
      const group=structuredClone(row.action)
      group.items[i]=a.item
      assert.equal(mutate(city,[],group,'agent').features[i].assetRef.assetName,a.name)
    }
  }
})
test('leave space for saved roads and railways, choosing shallower compatible lots',()=>{
  const line=(kind,y)=>({kind,pts:[-10,0,-y,8,0,-y,40,0,-y,80,0,-y]})
  const network=[line('roads',-8),line('rails',21)]
  const row=planBlock({...city,network},plan,opts,[match,building(2,4,2)])
  assert.equal(row.action.op,'proposeGroup')
  assert.deepEqual(row.lots.map(l=>l.depthM),[16,16])
  assert.ok(row.lots.every(l=>Math.max(...l.plot.map(q=>q[1]))===16))
  assert.match(row.warnings.join(' '),/tracks/)
  assert.doesNotMatch(row.lots[0].warnings.join(' '),/No saved road/)
  assert.equal(planBlock({...city,network},plan,opts,[match]).action,null)
})
test('a rear reservation shortens only the affected parcel, leaving clear yards intact',()=>{
  const pool=[10,11,12,13].map(i=>building(i,2,2))
  for(const side of ['right','left']){
    const sign=side==='right'?1:-1
    const prior={kind:'pin',status:'draft',points:[[24,sign*32]],assetRef:{lotCells:{width:1,depth:2}}}
    const input={...opts,side,depth:5,spacingM:1.5,end:[51,0]}
    const row=planBlock(city,{...plan,features:[prior]},input,pool)
    assert.deepEqual(row.lots.map(l=>l.offsetM),[0,17.5,35])
    assert.deepEqual(row.lots.map(l=>Math.max(...l.plot.map(q=>sign*q[1]))),[40,24,40])
    assert.ok(row.lots.every(l=>l.depthM===16))
    assert.ok(row.lots[1].alternatives.length)
    assert.ok(row.lots[1].alternatives.every(l=>Math.max(...l.plot.map(q=>sign*q[1]))===24))
  }
})
test('discard unsafe proposal payloads and reject stale, unbounded and malformed options',async()=>{
  const wet=planBlock({...city,depths:[3,3,3,3]},plan,opts,[match])
  assert.equal(wet.action,null)
  assert.match(wet.lots[0].warnings.join(' '),/Water/)
  assert.equal(planBlock(city,plan,{...opts,setback:390},[match]).action,null)
  assert.equal(planBlock(city,plan,{...opts,maxCount:1},[match]).lots.length,1)
  await assert.rejects(searchBlock(city,{...plan,snapshot:'old'},opts),/Map changed/)
  for(const patch of [{maxCount:13},{depth:0},{side:'east'},{end:[6,0]},{end:[401,0]},{query:'a'.repeat(101)},{start:[NaN,2]},{includeAll:true}]){
    assert.throws(()=>planBlock(city,plan,{...opts,...patch},[match]))
  }
})
