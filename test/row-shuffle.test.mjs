import test from 'node:test'
import assert from 'node:assert/strict'
import {planBlock,previewBlock} from '../src/block-plan.mjs'
import {fitLots,placementCheck} from '../src/lot-fit.mjs'
import {extensions} from '../src/extensions.mjs'
import {facetsFor} from '../src/asset-tags.mjs'
import {readBuildingHeader} from '../tools/inventory/prefabs.mjs'
import {mutate} from '../src/plan.mjs'
import {rowShuffle} from '../src/row-state.mjs'

const raster={height:2,width:2,scale:1}
const city={id:'city',bounds:{minX:-500,maxX:500,minZ:-500,maxZ:500},terrain:raster,water:raster,
  heights:[0,0,0,0],depths:[0,0,0,0],network:[],places:[]}
const plan={snapshot:city.id,revision:1,features:[]}
const rect=(length=96,d=32)=>[[0,0],[length,0],[length,d],[0,d]]
const options={start:[0,0],end:[96,0],side:'right',depth:4,polygon:rect()}
const asset=(i,width=4,depth=4)=>({
  assetId:'pdx_mods:10:'+String(i).padStart(24,'0'),packageId:'pdx_mods:10',packageName:'Test',version:'1',
  name:'Building '+i,lotCells:{width,depth}
})
const slot=({assetId,offsetM})=>({assetId,offsetM})
const simulate=({lots,...options})=>fitLots(lots,options)

test('a turned house survives validation, rerolls and proposal review at its original address',async()=>{
  const homes=[asset(1,1,2),asset(2,1,2)]
  const request={...options,spacingM:8,maxCount:4}
  const row=planBlock(city,plan,request,homes)
  const lot=row.lots[1],pose={center:[lot.center[0]+1,16],bearing:15}
  const held=rowShuffle(row.lots.map((l,i)=>({...l,pinned:true,pose:i===1?pose:undefined})))
  const next=planBlock(city,plan,{...request,...held,selectionOnly:true},homes)
  assert.deepEqual(next.lots.map(slot),row.lots.map(slot))
  assert.deepEqual(next.lots[1].pose,pose)
  const measured=next.lots[1].measured
  assert.equal(measured.nearestLot,3)
  assert(measured.nearestGapM>0&&measured.nearestGapM<8)
  assert.equal(measured.streetEdgeM,Math.round(Math.min(...next.lots[1].outline.map(p=>p[1]))*100)/100)
  assert.deepEqual(next.action.items[1].points,[pose.center])
  const proposed=mutate(city,[],next.action,'agent')
  assert.deepEqual(proposed.features[1].points,[pose.center])
  assert.deepEqual(proposed.features[1].assetRef.frontageOffsetM,next.action.items[1].assetRef.frontageOffsetM)
  assert.match(next.action.items[1].note,/15°/)
  assert.notDeepEqual(next.action.items[1].assetRef.frontageOffsetM,lot.item.assetRef.frontageOffsetM)
  next.lots.forEach((l,i)=>l.pinned=i===1)
  const shuffle=rowShuffle(next.lots)
  const reroll=await previewBlock(city,plan,{...request,...shuffle},homes,simulate)
  const kept=reroll.lots.find(l=>l.pinned)
  assert.deepEqual(kept.outline,next.lots[1].outline)
  assert.deepEqual(kept.pose,pose)
  assert.equal(reroll.fit,null)
  assert.equal(reroll.nextShuffle.pinned.length,1)
  kept.pinned=false
  assert.deepEqual(rowShuffle(reroll.lots).pinned,[])
})

test('drag guides match setbacks and clipped edges on either side of an angled downtown street',()=>{
  const house=asset(1,1,2)
  for(const side of ['left','right']){
    const sign=side==='left'?-1:1
    const at=(x,y)=>[70+.6*x-.8*y*sign,-33+.8*x+.6*y*sign]
    const request={...options,start:at(0,0),end:at(96,0),side,setback:3,maxCount:1,
      polygon:[at(0,0),at(96,0),at(0,48)]}
    const row=planBlock(city,plan,request,[house])
    const check=(x,y)=>placementCheck(JSON.parse(JSON.stringify(row.placement)),
      [at(x,y),at(x+8,y),at(x+8,y+16),at(x,y+16)])
    const front=check(8,2.5)
    assert.equal(front.violation.kind,'setback')
    assert(Math.abs(front.gapM+.5)<1e-6)
    assert(Math.abs(front.violation.overM-.5)<1e-6)
    assert.equal(check(8,3).violation,null)
    assert.equal(check(48,4).violation,null)
    const {violation}=check(48,5)
    assert.equal(violation.kind,'boundary')
    assert(Math.abs(violation.overM-2/Math.sqrt(5))<1e-6)
    const distance=Math.hypot(...violation.from.map((x,i)=>x-violation.to[i]))
    assert(Math.abs(distance-violation.overM)<1e-6)
    assert.throws(()=>planBlock(city,plan,{...request,pinned:[{...slot(row.lots[0]),
      pose:{center:at(52,13),bearing:Math.atan2(.8,.6)*180/Math.PI+(sign<0?180:0)}}]},[house]),/four corners/)
  }
})

test('drag guides honor a narrow obstruction even when all corners clear it',()=>{
  const place={pos:[28,0,-12],rotation:[0,0,0,1],lot:[1,1],kind:'building'}
  const request={...options,spacingM:2.5,maxCount:1}
  const row=planBlock({...city,places:[place]},plan,request,[asset(1,2,1)])
  assert.deepEqual(row.placement.reserved,[[24,32,8]])
  assert.equal(placementCheck(row.placement,rect(48,8)).violation,null)
  const hit=placementCheck(row.placement,rect(48,12)).violation
  assert.equal(hit.kind,'reserved')
  assert.equal(hit.overM,4)
  assert.equal(placementCheck(row.placement,rect(24,16)).violation,null)
  const short=planBlock(city,plan,{...options,end:[93,0]},[asset(1,2,1)])
  assert.deepEqual(short.placement.reserved,[[88,93,0]])
  assert.equal(placementCheck(short.placement,rect(92,8)).violation.kind,'reserved')
})

test('manual placement checks the actual rotated corners, adjacent lots and occupied space',()=>{
  const a=asset(1,1,2)
  const move=(center,bearing=0,overrides={},map=city)=>planBlock(map,plan,{...options,...overrides,
    pinned:[{assetId:a.assetId,offsetM:0,pose:{center,bearing}}]},[a])
  assert.throws(()=>move([4,12],15),/four corners/)
  assert.throws(()=>move([4,9],0,{setback:2}),/setback/)
  assert.throws(()=>move([8,8]),/overlaps another/)
  assert.throws(()=>move([40,16],0,{polygon:[[0,0],[96,0],[0,32]],maxCount:1}),/four corners/)
  const place={pos:[28,0,-8],rotation:[0,0,0,1],lot:[1,2],kind:'building'}
  assert.throws(()=>move([28,8],0,{maxCount:1},{...city,places:[place]}),/reserved space/)
  assert(move([4,16]).action)
})

test('attached homes and narrow detached houses share a street with different yards',()=>{
  const homes=[asset(1,1,3),asset(2,1,3)]
  const attached=planBlock(city,plan,options,homes)
  assert.equal(attached.lots.length,12)
  assert.equal(attached.gapM,0)
  const narrow={...options,spacingM:2.5,setback:3.5,end:[39.5,0],polygon:rect(39.5)}
  const row=planBlock(city,plan,narrow,homes)
  assert.deepEqual(row.lots.map(l=>l.center),[[4,15.5],[14.5,15.5],[25,15.5],[35.5,15.5]])
  assert.equal(row.gapM,7.5)
  assert.equal(row.gaps.length,3)
  assert.equal(mutate(city,[],row.action,'agent').features.length,4)
  const shuffle=planBlock(city,plan,{...narrow,...row.nextShuffle,selectedOffsets:[10.5],pinned:[slot(row.lots[2])]},homes)
  assert.deepEqual(shuffle.lots.map(l=>l.center),row.lots.map(l=>l.center))
  assert.notEqual(shuffle.lots[1].assetId,row.lots[1].assetId)
  assert.equal(shuffle.lots[2].pinned,true)
  assert.throws(()=>planBlock(city,plan,{...narrow,pinned:[slot(row.lots[0]),slot(row.lots[1])],spacingM:3},homes),/pinned/)
  for(const spacingM of [-1,.25,101])assert.throws(()=>planBlock(city,plan,{...options,spacingM},homes))
})

test('the solver keeps the interval before a pin and clears saved buildings across a shifted cell',()=>{
  const homes=[asset(1,1,2)]
  const request={...options,spacingM:2.5,pinned:[{assetId:homes[0].assetId,offsetM:31.5}]}
  const occupied={pos:[21,0,-8],rotation:[0,0,0,1],lot:[1,2],kind:'building'}
  const row=planBlock({...city,places:[occupied]},plan,request,homes)
  assert(row.lots.some(l=>l.pinned&&l.offsetM===31.5))
  for(const [i,l] of row.lots.entries()){
    assert(l.offsetM+8<=17||l.offsetM>=25)
    if(i)assert(l.offsetM>=row.lots[i-1].offsetM+10.5)
  }
})

test('downtown wedges and clipped corners leave space at shallow tips on both sides',async()=>{
  for(const edge of [[[0,0],[96,0],[0,48]],[[0,0],[96,0],[96,12],[65,32],[16,32],[0,16]]]){
    for(const dir of [1,-1]){
      const request={...options,side:dir===1?'right':'left',polygon:edge.map(([x,y])=>[x,y*dir]),setback:2,spacingM:1.5}
      const row=await previewBlock(city,plan,request,[asset(1,2,2),asset(2,1,2)],simulate)
      assert(row.lots.length>=2)
      assert.equal(row.fit.blockedCount,0)
      for(const [i,l] of row.lots.entries()){
        if(i)assert(l.offsetM>=row.lots[i-1].offsetM+row.lots[i-1].spanM+1.5)
        for(const [x,y] of row.fit.lots[i].outline){
          assert(y*dir>=2-1e-6)
          if(edge.length===3)assert(x+2*y*dir<=96+1e-6)
          else assert(x+y*dir*31/20<=96+12*31/20+1e-6)
        }
      }
    }
  }
})

test('vanilla pins round-trip with their own typed package identity',()=>{
  const a={...asset(1),packageId:'cs2:game',assetId:'cs2:game:'+'a'.repeat(24),version:'1798347164123'}
  const {action}=planBlock(city,plan,{...options,maxCount:1},[a])
  const proposal=mutate(city,[],action,'agent')
  const accepted=mutate(city,proposal.features,{op:'accept',id:proposal.focus})
  assert.equal(accepted.features[0].assetRef.assetId,a.assetId)
  for(const change of [{packageId:'cs2:anything'},{assetId:asset(1).assetId},{assetId:'cs2:game:alias'},{version:'../game'}]){
    assert.throws(()=>mutate(city,[],{...action,assetRef:{...action.assetRef,...change}},'agent'))
  }
})

const traits={groupId:'rowhouse',zoneName:'Residential medium row',density:'medium',rowUse:'residential',access:'LeftCorner',position:'corner'}
const house=(i,overrides={})=>({...asset(i),facets:{...traits,...overrides}})
const address=(id,offsetM=0)=>({assetId:asset(id).assetId,offsetM})
const lockAt=(id,offsetM,...fields)=>({...address(id,offsetM),fields})

test('each property is checked independently against installed metadata before the shortlist cutoff',()=>{
  const other={...house(2),packageId:'pdx_mods:23',assetId:house(2).assetId.replace('10:', '23:')}
  const substitutions={package:other,group:house(2,{groupId:'bungalow'}),zone:house(2,{zoneName:'Residential medium'}),
    density:house(2,{density:'high'}),use:house(2,{rowUse:'mixed'}),frontage:house(2,{access:'RightCorner'}),
    size:{...house(2),lotCells:{width:4,depth:3}}}
  for(const [key,substitute] of Object.entries(substitutions)){
    const pool=[house(1),...Array.from({length:24},(_,i)=>({...substitute,name:'High score '+i,
      assetId:substitute.packageId+':'+String(i+10).padStart(24,'0'),matchBoost:8})),house(3),house(4)]
    const opts={...options,end:[32,0],polygon:rect(32),previous:[address(1)],locks:[lockAt(1,0,key)],variant:4}
    const result=planBlock(city,plan,opts,pool)
    const [lot]=result.lots
    assert.equal(lot.offsetM,0)
    assert.equal(lot.pinned,false)
    assert.deepEqual(lot.lockedFields,[key])
    assert.ok(['Building 3','Building 4'].includes(lot.name),key)
    assert.ok(lot.alternatives.length)
    assert.ok(lot.alternatives.every(l=>l.name.startsWith('Building ')&&l.lockedFields[0]===key))
  }
})

test('locked properties allow resizing and combining exact and partial pins without crossing a reserved offset',()=>{
  const previous=[address(1),address(2,32),address(3,64)]
  const pool=[house(1),house(2),house(3),{...house(4),lotCells:{width:2,depth:3},matchBoost:8},
    {...house(5,{density:'high'}),matchBoost:12},{...house(6,{access:'RightCorner'}),matchBoost:12}]
  const locks=[lockAt(2,32,'density','frontage','package'),lockAt(3,64,'size')]
  const result=planBlock(city,plan,{...options,previous,pinned:[previous[2]],locks},pool)
  const partial=result.lots.find(v=>v.offsetM===32)
  assert.equal(partial.assetId,house(4).assetId)
  assert.equal(partial.spanM,16)
  assert.equal(partial.depthM,24)
  assert.deepEqual(partial.lockedFields,locks[0].fields)
  const exact=result.lots.at(-1)
  assert.deepEqual(slot(exact),previous[2])
  assert.deepEqual(exact.lockedFields,['size'])
  assert.equal(exact.pinned,true)
  assert.equal(result.gapM,0)
})

test('selection-only shuffles keep preexisting gaps, sizes and temporary pins even with higher-scored buildings',async()=>{
  const previous=[address(1,8),address(2,40)]
  const pool=[{...house(1),matchBoost:25},house(2),house(3,{density:'low'}),house(4),
    {...house(5),lotCells:{width:1,depth:1},matchBoost:15}]
  const input={...options,previous,pinned:[previous[1]],locks:[lockAt(1,8,'density')],selectionOnly:true}
  const result=await previewBlock(city,plan,input,pool,simulate)
  assert.deepEqual(result.lots.map(slot),[address(4,8),address(2,40)])
  assert.deepEqual(result.lots.map(l=>l.lockedFields),[['density'],[]])
  assert.deepEqual(result.lots.map(l=>l.pinned),[false,true])
  assert.deepEqual(result.gaps,[{offsetM:0,lengthM:8},{offsetM:72,lengthM:24}])
  assert.deepEqual(result.fit.lots.map(l=>l.blocked),[false,false])
  const retained=planBlock(city,plan,input,[house(1),house(2,{density:'low'})])
  assert.deepEqual(retained.lots.map(slot),previous)
  assert.match(retained.warnings.join(' '),/No other building.*8 m/)
  const changed=planBlock(city,plan,input,[{...house(1),pinnedOnly:true},house(2,{density:'low'})])
  assert.match(changed.warnings.join(' '),/Kept the original/)
})

test('a selection holds neighboring addresses for just one shuffle without changing permanent pins',async()=>{
  const pool=[house(1),house(2),house(3),house(4),house(5)]
  const original=planBlock(city,plan,{...options,variant:9999},pool)
  const [left,middle,right]=original.lots
  middle.selected=true
  middle.lockedFields=['package','use']
  right.pinned=true
  const state=rowShuffle(original.lots,{variant:9999,selectedOnly:true,snapshot:city.id,revision:plan.revision})
  assert.equal(state.variant,0)
  assert.deepEqual(state.selectedOffsets,[32])
  assert.deepEqual(state.pinned,[state.previous[2]])
  const result=await previewBlock(city,plan,{...options,...state},pool,simulate)
  assert.deepEqual(slot(result.lots[0]),slot(left))
  assert.deepEqual(slot(result.lots[2]),slot(right))
  assert.notEqual(result.lots[1].assetId,middle.assetId)
  assert.deepEqual(result.lots.map(l=>l.pinned),[false,false,true])
  assert.deepEqual(result.nextShuffle.pinned,state.pinned)
  assert.deepEqual(result.nextShuffle.locks[0].fields,middle.lockedFields)
  assert.equal(result.nextShuffle.locks[0].assetId,result.lots[1].assetId)
  assert.equal(result.nextShuffle.selectedOffsets,undefined)
  assert.equal(result.nextShuffle.previous[0].version,'1')
  assert.ok(!result.warnings.some(w=>w.includes('No other building')))
  const all=planBlock(city,plan,{...options,...result.nextShuffle},pool)
  assert.notEqual(all.lots[0].assetId,left.assetId)
  assert.equal(all.lots[2].assetId,right.assetId)
})

test('selection rejects stale versions, revisions and invalid offsets before proposing replacements',()=>{
  const pool=[house(1),house(2),house(3)]
  const initial=planBlock(city,plan,options,pool)
  const input={...options,...initial.nextShuffle,selectedOffsets:[0]}
  for(const patch of [{selectedOffsets:[]},{selectedOffsets:[4]},{selectedOffsets:[0,0]},
    {selectedOffsets:[16]},{revision:0},{snapshot:'old'},{pinned:[input.previous[0]]}]){
    assert.throws(()=>planBlock(city,plan,{...input,...patch},pool))
  }
  const updated=pool.map(a=>({...a,version:'2'}))
  assert.throws(()=>planBlock(city,plan,input,updated),/changed version/)
  assert.throws(()=>planBlock(city,plan,{...options,pinned:[input.previous[0]]},updated),/changed version/)
})

test('a mixed-use conversion cannot be classified as residential by its donor prefab name',()=>{
  const a={...asset(5),name:'NA_ResidentialLow01_L2_4x4',role:'spawnable',zoneUse:'mixed'}
  a.facets=facetsFor({id:a.packageId},a)
  assert.equal(planBlock(city,plan,{...options,use:'residential'},[a]).lots.length,0)
  const result=planBlock(city,plan,{...options,use:'mixed'},[a])
  assert.equal(result.lots.length,3)
  assert.match(result.lots[0].useEvidence,/Mixed cue/)
})

test('missing or conflicting property anchors cannot silently release locks or overlap a neighboring pin',()=>{
  const pool=[house(1),house(2),house(3,{density:'unknown'})]
  for(const invalid of [
    {locks:[lockAt(1,0,'missing')]},
    {locks:[lockAt(1,0)]},
    {locks:[lockAt(1,96,'size')]},
    {locks:[lockAt(3,0,'density')]},
    {locks:[lockAt(1,0,'size'),lockAt(2,24,'use')]},
    {locks:[lockAt(1,0,'zone')],pinned:[address(2)]},
    {locks:[lockAt(1,0,'size'),lockAt(1,0,'size')]},
    {locks:[lockAt(1,0,'size')],pinned:[address(2,32)],maxCount:1},
    {selectionOnly:true,previous:[]},
    {selectionOnly:true,previous:[address(1),address(1)]},
    {selectionOnly:true,previous:[address(1)],pinned:[address(2)]}
  ])assert.throws(()=>planBlock(city,plan,{...options,...invalid},pool))
})

test('only infill participates in the row lottery, even for a repeated exact facility query',()=>{
  const make=(name,component,id,tags=[])=>{
    const bytes=Buffer.from(JSON.stringify({$type:'Game.Prefabs.BuildingPrefab, Game',name,
      components:{$rcontent:[{$type:'Game.Prefabs.'+component+', Game',active:true}]},m_LotWidth:4,m_LotDepth:4}))
    const a=readBuildingHeader(bytes,bytes)
    return {...asset(id),name,facets:facetsFor({},a,null,tags)}
  }
  const shop=make('Shop','SpawnableBuilding',1)
  const custom=make('Custom','UIObject',2,['infill'])
  const police=make('Police HQ','CityServiceBuilding',3,['infill'])
  const manual=make('Store','SpawnableBuilding',4,['manual only'])
  const tower=make('Unique Tower','SignatureBuilding',5)
  const blocked=[police,manual,tower,make('Unverified','UIObject',6)]
  assert.ok(blocked.every(a=>!a.facets.rowEligible))
  assert.equal(planBlock(city,plan,options,blocked).lots.length,0)
  for(let variant=0;variant<5;variant++){
    const report=planBlock(city,plan,{...options,variant},[...blocked,shop,custom])
    assert.equal(report.matched,2)
    assert.ok(report.lots.every(l=>l.name==='Shop'||l.name==='Custom'))
  }
})

test('weighted type, group and collection targets follow available plots across streets and allow pinned exceptions',()=>{
  const pool=Array.from({length:10},(_,i)=>{
    const a=asset(i,3)
    const id=i<5?10:20
    const rowUse=i<5?'residential':'commercial'
    return {...a,assetId:a.assetId.replace(':10:',':'+id+':'),packageId:'pdx_mods:'+id,facets:{rowUse,rowEligible:true,groupId:i<5?'homes':'shops'}}
  })
  for(const mix of [
    {uses:{residential:3,commercial:1}},
    {collections:{'pdx_mods:10':3,'pdx_mods:20':1}},
    {groups:{homes:3,shops:1}},
    {groups:{homes:3,'pdx_mods:20':1}}
  ]){
    const r=planBlock(city,plan,{...options,mix},pool)
    assert.equal(r.lots.length,4)
    assert.equal(r.lots.filter(l=>l.facets.rowUse==='residential').length,3)
    const short={...options,end:[24,0],polygon:rect(24),nearby:pool.slice(0,3).map(a=>a.assetId),mix}
    assert.equal(planBlock(city,plan,short,pool).lots[0].facets.rowUse,'commercial')
    const pinned=[slot(r.lots.find(l=>l.facets.rowUse==='commercial'))]
    const again=planBlock(city,plan,{...options,pinned,variant:1,mix:{uses:{residential:1}}},pool)
    assert.deepEqual(again.lots.filter(l=>l.facets.rowUse==='commercial').map(slot),pinned)
  }
})

test('a specific group takes precedence over its full collection without double counting',()=>{
  const pool=Array.from({length:10},(_,i)=>({...asset(i,3),facets:{groupId:i<5?'homes':'shops'}}))
  const mix={groups:{homes:1,'pdx_mods:10':3}}
  const r=planBlock(city,plan,{...options,mix},pool)
  assert.equal(r.lots.filter(l=>l.facets.groupId==='homes').length,1)
  assert.equal(r.lots.filter(l=>l.facets.groupId==='shops').length,3)
  const deep={...asset(12,3,6),facets:{groupId:'lofts',groupName:'Corner lofts'}}
  const report=planBlock(city,plan,{...options,filters:{groups:['lofts']}},[deep])
  assert.ok(report.warnings.some(w=>w.includes('Corner lofts needs at least 6 cells')))
})

test('a fractional street tail does not select a stretched campus over a complete row',async()=>{
  const opts={...options,end:[104.05,0],polygon:rect(104.05)}
  const pool=[asset(0,14),asset(1,3),asset(2,3),asset(3,3),asset(4,4)]
  const row=await previewBlock(city,plan,opts,pool,simulate)
  assert.equal(row.lots.length,4)
  assert.equal(row.fit.adjustedCount,0)
  assert.equal(row.gapM,.05)
})

test('reshuffle preserves a pinned middle site, changes unpinned choices and respects restricted collections',()=>{
  const pool=Array.from({length:9},(_,i)=>asset(i))
  const first=planBlock(city,plan,options,pool)
  const previous=first.lots.map(slot)
  assert.equal(previous.length,3)
  const [before,middle,after]=previous
  const input={...options,variant:1,previous,pinned:[middle]}
  const next=planBlock(city,plan,input,pool)
  assert.deepEqual(next,planBlock(city,plan,input,pool))
  assert.equal(next.lots[1].pinned,true)
  assert.deepEqual(slot(next.lots[1]),middle)
  assert.deepEqual(next.lots[1].outline,first.lots[1].outline)
  assert.notEqual(next.lots[0].assetId,before.assetId)
  assert.notEqual(next.lots[2].assetId,after.assetId)
  const narrow=planBlock(city,plan,input,[{...pool[1],pinnedOnly:true},asset(10,2,2)])
  assert.equal(narrow.lots.length,5)
  assert.deepEqual(slot(narrow.lots[2]),middle)
  assert.equal(narrow.lots[0].depthM,16)
  assert.deepEqual(narrow.lots[0].plot,rect(16,32))
  assert.equal(narrow.gapM,0)
  for(const pinned of [[middle,middle],[{...middle,offsetM:48},middle],[{...middle,offsetM:72}],
    [{...middle,assetId:'unavailable'}],[{...middle,offsetM:13}]]){
    assert.throws(()=>planBlock(city,plan,{...input,pinned},pool))
  }
  assert.throws(()=>planBlock(city,plan,{...input,maxCount:1,pinned:[before,middle]},pool),/lot limit/)
  const occupied={pos:[48,0,-16],rotation:[0,0,0,1],lot:[4,4],kind:'building'}
  assert.throws(()=>planBlock({...city,places:[occupied]},plan,input,pool),/pinned lot/)
})

test('preview rows can take a slightly wider building only after a checked fit, even on a rotated left frontage',async()=>{
  for(const side of ['left','right']){
    const sign=side==='left'?-1:1
    const world=([x,y])=>[80+.6*x-.8*y*sign,95+.8*x+.6*y*sign]
    const polygon=[[0,0],[31,0],[30,32],[0,32]].map(world)
    const opts={...options,start:polygon[0],end:polygon[1],side,polygon}
    const pool=[asset(1)]
    const flat=await previewBlock(city,plan,opts,pool)
    assert.equal(flat.fitMode,'rectangular')
    assert.equal(flat.lots.length,0)
    const warped=await previewBlock(city,plan,opts,pool,simulate)
    assert.equal(warped.fitMode,'unsquare')
    assert.equal(warped.lots.length,1)
    assert.equal(warped.fit.adjustedCount,1)
    assert.equal(warped.gapM,0)
    assert.equal(warped.action,null)
    const front=warped.fit.lots[0].outline.slice(0,2)
    assert.ok(front.every(q=>polygon.slice(0,2).some(p=>Math.hypot(q[0]-p[0],q[1]-p[1])<.0001)))
    const strict=await previewBlock(city,plan,{...opts,shape:{maxDistortionPercent:1}},pool,simulate)
    assert.equal(strict.lots.length,0)
  }
})

test('a failed rounded end lot triggers a narrower fit instead of showing a blocked building',async()=>{
  const opts={...options,end:[31,0],polygon:rect(31)}
  let calls=0
  const row=await previewBlock(city,plan,opts,[asset(1,4),asset(2,3)],data=>{
    calls++
    const fit=simulate(data)
    if(data.lots[0].spanM===32){
      fit.blockedCount=1
      fit.lots[0].blocked=true
    }
    return fit
  })
  assert.equal(calls,2)
  assert.equal(row.lots[0].spanM,24)
  assert.equal(row.gapM,7)
  assert.equal(row.fit.blockedCount,0)
})

test('reports dimensional failures, hard exclusions and preferred text fallback separately',()=>{
  assert.match(planBlock(city,plan,options,[asset(1,5,6)]).warnings.join(' '),/depth of 6/)
  assert.match(planBlock(city,plan,options,[asset(2,13,2)]).warnings.join(' '),/104 m/)
  assert.match(planBlock(city,plan,options,[]).warnings.join(' '),/collection/)
  const row=planBlock(city,plan,{...options,query:'missing architecture'},[asset(1)])
  assert.equal(row.lots.length,3)
  assert.match(row.warnings.join(' '),/text match/)
})

const verify=extensions.get('unsquare')?.fitRow
test('the automatic fit retries fractional street edges inward while preserving the original boundary',
  {skip:!verify},async()=>{
    const polygon=[[0,0],[31.47,0],[30.47,32],[.04,32]]
    const opts={...options,polygon,end:polygon[1]}
    const row=await previewBlock(city,plan,opts,[asset(1)],verify)
    assert.equal(row.fit.adjustedCount,1)
    assert.ok(row.fit.lots[0].roundedInward)
    assert.equal(row.fit.clearanceM,0)
    assert.ok(row.gapM<.3)
    for(const [x,y] of row.fit.lots[0].outline){
      assert.ok(y>=0&&y<=32)
      assert.ok(x>=.04*y/32&&x<=31.47-y/32)
    }
    assert.equal(row.action,null)
  })

test('corner access prefers exposed ends, with center buildings and preserved manual tags inside',()=>{
  const corner={position:'corner',access:'LeftCorner',manualTags:['Commercial']}
  const center={position:'center',access:'Front',manualTags:['Commercial']}
  const pool=[corner,center,corner].map((facets,i)=>({...asset(i),facets}))
  const row=planBlock(city,plan,{...options,use:'commercial'},pool)
  assert.deepEqual(row.lots.map(l=>l.facets.position),['corner','center','corner'])
  assert.match(row.lots[0].warnings.join(' '),/Left Corner/)
  assert.match(row.lots[1].useEvidence,/player tag/)
  assert.deepEqual(row.lots[1].manualTags,['Commercial'])
})

test('real Unsquare fitting runs on every shuffle and retains the pinned building and cage',{skip:!verify},async()=>{
  const opts={...options,end:[63,0],polygon:rect(63)}
  const pool=[asset(1),asset(2),asset(3)]
  const first=await previewBlock(city,plan,opts,pool,verify)
  const previous=first.lots.map(slot)
  assert.equal(previous.length,2)
  const next=await previewBlock(city,plan,{...opts,pinned:[previous[1]],previous,variant:3},pool,verify)
  assert.equal(next.fit.lots[1].unsquare.status,'Valid')
  assert.deepEqual(first.fit.lots[1].unsquare.steps,next.fit.lots[1].unsquare.steps)
  assert.deepEqual(slot(next.lots[1]),previous[1])
  assert.notEqual(next.lots[0].assetId,previous[0].assetId)
  assert.equal(next.action,null)
})
