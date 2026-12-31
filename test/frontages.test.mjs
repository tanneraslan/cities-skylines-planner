import test from 'node:test'
import assert from 'node:assert/strict'
import {detectFrontages} from '../src/frontages.mjs'
import {zoneOptions} from '../src/lot-zones.mjs'
import {selection} from '../src/region.mjs'
import {siteCheck} from '../src/site-check.mjs'
import {planBlock,previewBlock} from '../src/block-plan.mjs'
import {fitLots} from '../src/lot-fit.mjs'

const city={bounds:{minX:-1000,maxX:1000,minZ:-1000,maxZ:1000},network:[]}
const plan={features:[]}
const rectangle=(x,y,u,v)=>[[x,y],[u,y],[u,v],[x,v]]
const edge=([x,y],[u,v],prefab='Small Road',kind='roads')=>({
  kind,prefab,pts:[x,0,-y,x,0,-y,u,0,-v,u,0,-v]
})
const east=edge([-200,0],[200,0]),south=edge([0,-200],[0,200])
const detect=(points,network=[],depth=4,zoning)=>detectFrontages({...city,network},plan,{points,depth},zoning)

function verify(points,network,zones){
  const site=selection(city,{kind:'area',points})
  assert.equal(new Set(zones.map(z=>z.id)).size,zones.length)
  for(const [i,z] of zones.entries()){
    assert.deepEqual(z.polygon.slice(0,2),[z.start,z.end])
    assert.ok(z.lengthM>=8)
    assert.ok(z.polygon.every(p=>site.contains(p)))
    const area={kind:'area',points:z.polygon}
    assert.equal(siteCheck({...city,network},area).overlaps.length,0)
    const claim=selection(city,area)
    for(const other of zones.slice(0,i))assert.equal(claim.overlaps(other.polygon),false)
  }
}

function verifyTurnaround(network,r){
  const points=[[0,-90],[90,-90],[90,90],[0,90],[0,22],[22,22],[22,-22],[0,-22]]
  const {zones}=detect(points,network,3)
  verify(points,network,zones)
  assert.equal(zones.length,4)
  const house={name:'Detached home',lotCells:{width:2,depth:2},assetId:'pdx_mods:10:000000000000000000000001',
    packageId:'pdx_mods:10',packageName:'Test',version:'1'}
  const bearings=new Set()
  for(const {source,start,end,side,depth,polygon} of zones){
    assert.equal(source,'road')
    const row=planBlock({...city,id:'test',network},{...plan,revision:0,snapshot:'test'},
      {start,end,side,depth,polygon,setback:5},[house])
    assert.equal(row.lots.length,1)
    const {outline,center}=row.lots[0]
    assert(outline.every(p=>Math.hypot(...p)>r+8+4.5))
    assert(Math.hypot(...outline[0])<Math.hypot(...center))
    bearings.add(row.bearing)
  }
  assert.equal(bearings.size,4)
}

test('near-collinear curb joins stay on the land side of both road reserves',()=>{
  for(const bend of [-.014,.014])for(const reversed of [true,false]){
    const points=rectangle(-70,0,70,48)
    const roads=[edge([-90,0],[0,0]),edge([0,0],[90,bend])]
    const {zones}=detect(points,reversed?roads.reverse():roads)
    verify(points,roads,zones)
    assert.deepEqual(zones.map(z=>[z.lengthM,z.depth]),[[140,4]])
  }
})

test('automatic layout divides a narrow block before either side can take five cells',()=>{
  const points=rectangle(0,0,128,64)
  const network=points.map((p,i)=>edge(p,points[(i+1)%4]))
  const {zones}=detect(points,network,5)
  verify(points,network,zones)
  assert.deepEqual(zones.map(z=>[z.lengthM,z.depth]),[[112,3],[112,3]])
  const grid=[1,-1].map(sign=>({size:[14,5],pos:[64,0,-32+sign*4],direction:[0,sign],
    runs:Array.from({length:5},(_,i)=>[i,0,14])}))
  const saved=detect(points,network,5,{grid}).zones
  verify(points,network,saved)
  assert.deepEqual(saved.map(z=>[z.source,z.lengthM,z.depth]),[['zoning',112,3],['zoning',112,3]])
  grid[1].runs.length=1
  assert.equal(detect(points,network,5,{grid}).zones[0].depth,5)
})

test('one extra rear cell does not split a saved street at a serialization seam',()=>{
  const points=rectangle(0,0,40,48)
  const grid=[0,1,2].map(i=>({size:[i===1?1:2,5],pos:[8+12*i,0,-28],direction:[0,1],
    runs:Array.from({length:i===1?5:4},(_,r)=>[r,0,i===1?1:2])}))
  const {zones}=detect(points,[east],5,{grid})
  verify(points,[east],zones)
  assert.deepEqual(zones.map(z=>[z.source,z.lengthM,z.depth]),[['zoning',40,4]])
  assert.deepEqual(detect(points,[east],5,{grid:[grid[0],grid[2]]}).zones.map(z=>z.lengthM),[16,16])
})

test('a short dead end holds both sides before the through street, unless the player chooses it',()=>{
  const points=rectangle(-40,0,40,80)
  const network=[edge([-100,0],[0,0]),edge([0,0],[100,0]),edge([0,0],[0,48])]
  network.forEach((e,i)=>{e.nodes=[[1,2],[2,3],[2,4]][i]})
  const {zones,orientations}=detect(points,network,5)
  verify(points,network,zones)
  assert.deepEqual(zones.map(z=>[z.segmentId,z.lengthM,z.depth]),[['base-2',40,4],['base-2',40,4]])
  const through=orientations.find(o=>o.segmentId!=='base-2')
  const picked=detectFrontages({...city,network},plan,{points,depth:5,preferred:[through.start,through.end]})
  assert.equal(picked.zones[0].preferred,true)
  assert.equal(picked.zones[0].segmentId,through.segmentId)
  assert.equal(detect(points,network,5,{grid:[]}).zones.length,0)
})

test('a tight cul-de-sac creates buildable lots facing the bulb instead of a street on the rear boundary',()=>{
  const r=28,k=.55228475*r
  const arcs=[[[0,-r],[k,-r],[r,-k],[r,0]],[[r,0],[r,k],[k,r],[0,r]]]
  const network=arcs.map(a=>({kind:'roads',prefab:'Small Road',pts:a.flatMap(([x,y])=>[x,0,-y])}))
  verifyTurnaround(network,r)
})

test('a subdivided turnaround keeps four detached-house frontages across short, reversed save edges',()=>{
  // Twelve 7.3 m segments. Even the longest edge is shorter than one cell.
  const bulb=Array.from({length:13},(_,i)=>[28*Math.sin(i*Math.PI/12),-28*Math.cos(i*Math.PI/12)])
  const segments=bulb.slice(1).map((p,i)=>{
    const [a,b]=i%2?[i+1,i]:[i,i+1]
    return {...edge(bulb[a],bulb[b]),nodes:[a+1,b+1]}
  })
  verifyTurnaround(segments,28)
  verifyTurnaround([...segments.slice(5),...segments.slice(0,5)],28)
})

test('one-cell edges around a bend support detached homes across confirmed joins and cubic subdivisions',()=>{
  // Each individual edge is 10.93 m, too narrow for a 16 m house.
  const bulb=Array.from({length:9},(_,i)=>[28*Math.sin(i*Math.PI/8),-28*Math.cos(i*Math.PI/8)])
  const network=bulb.slice(1).map((end,i)=>i%2?
    {...edge(end,bulb[i]),nodes:[i+2,i+1]}:{...edge(bulb[i],end),nodes:[i+1,i+2]})
  verifyTurnaround(network,28)
  verifyTurnaround(network.slice().reverse(),28)
  // A wider bulb cannot be split into four lots if each row stops at 24 m.
  const r=36,k=.55228475*r
  const arcs=[[[0,-r],[k,-r],[r,-k],[r,0]],[[r,0],[r,k],[k,r],[0,r]]]
  verifyTurnaround(arcs.map(a=>({kind:'roads',prefab:'Small Road',pts:a.flatMap(([x,y])=>[x,0,-y])})),r)
})

test('joining short bends preserves single-cell sites and stops at forks',()=>{
  const points=rectangle(-5,-40,40,0)
  const rows=(length,fork=false)=>{
    const joint=[length,0],end=[length*(1+Math.cos(Math.PI/8)),length*Math.sin(Math.PI/8)]
    const network=[{...edge([0,0],joint),nodes:[1,2]},{...edge(joint,end),nodes:[2,3]}]
    if(fork)network.push({...edge(joint,[length,36]),nodes:[2,4]})
    const {zones}=detect(points,network,2)
    verify(points,network,zones)
    return zones.map(z=>z.lengthM)
  }
  assert.deepEqual(rows(8.1),[8.1,8.1])
  assert.deepEqual(rows(12),[23.54])
  assert.deepEqual(rows(12,true),[12,12])
})

test('short road segments never form one frontage across unconfirmed joins or intersections',()=>{
  const points=rectangle(-10,-35,40,35)
  const a={...edge([0,0],[6,0]),nodes:[1,2]},b={...edge([12,0],[6,0]),nodes:[3,2]}
  const roads=network=>detect(points,network,2).zones.filter(z=>z.source==='road')
  assert.deepEqual(roads([a,b]).map(z=>z.lengthM),[12,12])
  const raised={...b,pts:b.pts.map((v,i)=>i%3===1?4:v)}
  for(const network of [
    [a,{...b,nodes:[3,4]}],[a,raised],[a,{...b,width:10}],
    [a,{...edge([6,0],[6,6]),nodes:[2,3]}],
    [a,b,{...edge([6,0],[6,5]),nodes:[2,4]}]
  ])assert.deepEqual(roads(network),[])
})

test('street edge is offset once, two sides are independently selectable and crossings do not double claim corners',()=>{
  const points=rectangle(-80,-60,80,60),network=[east,south]
  const {zones}=detect(points,network)
  verify(points,network,zones)
  assert.ok(zones.some(z=>z.start[1]===8&&z.end[1]===8))
  assert.ok(zones.some(z=>z.start[1]===-8&&z.end[1]===-8))
  assert.ok(zones.some(z=>z.start[0]===8&&z.end[0]===8))
  assert.deepEqual(detect(points,network).zones,zones)
})

test('a short street that lost the whole corner can claim it by preferred alignment',()=>{
  const points=rectangle(8,8,104,40),network=[east,south]
  const named={networkTitles:[{title:'Railway Avenue',segmentIds:['base-1']}]}
  const run=preferred=>detectFrontages({...city,network},named,zoneOptions.parse({points,preferred}))
  const automatic=run()
  assert.deepEqual(automatic.zones.map(z=>z.segmentId),['base-0'])
  assert.equal(automatic.orientations.length,2)
  const short=automatic.orientations.find(o=>o.segmentId==='base-1')
  assert.deepEqual(short,{name:'Railway Avenue',source:'road',segmentId:'base-1',start:[8,40],end:[8,8]})
  const choice=run([short.start,short.end])
  verify(points,network,choice.zones)
  assert.deepEqual(choice.orientations,automatic.orientations)
  assert.deepEqual(choice.zones.map(z=>[z.segmentId,z.preferred,z.lengthM]),[['base-1',true,32],['base-0',undefined,64]])
  assert.deepEqual(run([short.end,short.start]),choice)
  assert.deepEqual(run([[0,20],[0,36]]),choice)
  assert.deepEqual(run([[300,300],[400,300]]).zones,automatic.zones)
  assert.throws(()=>run([short.start,short.start]),/different endpoints/)
  assert.throws(()=>run([short.start]))
})

test('grid-derived preferred orientation only assigns complete available zoning cells',()=>{
  const points=rectangle(8,8,104,40),network=[east,south]
  const row=(x,width,direction)=>({size:[width,4],pos:[x,0,-24],direction,
    runs:Array.from({length:4},(_,i)=>[i,0,width])})
  const grid=[row(56,12,[0,1]),row(24,4,[-1,0])]
  grid[1].runs[3][2]=3
  const run=preferred=>detectFrontages({...city,network},plan,{points,preferred},{grid})
  const all=run().orientations
  assert.equal(all.length,2)
  assert.ok(all.every(o=>o.source==='zoning'))
  const selected=all.find(o=>o.segmentId==='base-1')
  const {zones}=run([selected.start,selected.end])
  verify(points,network,zones)
  assert.ok(zones.every(z=>z.source==='zoning'&&z.lengthM%8===0))
  assert.deepEqual(zones.filter(z=>z.preferred).map(z=>[z.lengthM,z.depth]),[[24,4],[8,3]])
})

test('orientation selection works for both manual boundaries and slightly inset street edges',()=>{
  const points=rectangle(8,12,48,112)
  const manual=detect(points)
  assert.equal(manual.orientations.length,4)
  const preferred=[points[0],points[1]]
  const selected=detectFrontages(city,plan,{points,preferred})
  assert.deepEqual(selected.zones.map(z=>[z.source,z.start,z.end,z.preferred]),[['boundary',...preferred,true]])
  const result=detectFrontages({...city,network:[east]},plan,{points,preferred})
  assert.deepEqual(result.zones.map(z=>[z.source,z.start,z.end,z.preferred]),[['road',...preferred,true]])
})

test('collinear segments join, title is preserved, rail and freeway remain obstructions only',()=>{
  const network=[edge([-120,0],[0,0]),edge([120,0],[0,0]),edge([54,0],[54,80],'Track','rails'),
    edge([-60,0],[-60,80],'Highway Oneway - 2 lanes')]
  const points=rectangle(-110,0,110,40)
  const p={...plan,networkTitles:[{title:'Depot Street',segmentIds:['base-0','base-1']}]}
  const {zones}=detectFrontages({...city,network},p,{points})
  verify(points,network,zones)
  assert.equal(zones.length,3)
  assert.ok(zones.every(z=>z.name==='Depot Street'))
  assert.deepEqual(zones.map(z=>z.lengthM),[101,51,42])
})

test('clipping handles a concave brush and a blocked interior between apparently free corners',()=>{
  const points=[[0,8],[96,8],[96,50],[50,50],[50,25],[40,25],[40,50],[0,50]]
  const {zones}=detect(points,[east])
  verify(points,[east],zones)
  assert.deepEqual(zones.map(z=>[z.lengthM,z.depth]),[[46,4],[40,4],[10,2]])
})

test('angled outer wall is available to Unsquare on road and free boundary, independent of winding',()=>{
  const points=[[0,8],[96,8],[93,40],[0,40]]
  for(const network of [[],[east]]){
    const {zones,warnings}=detect([...points].reverse(),network)
    assert.deepEqual(zones[0].polygon,points)
    assert.equal(zones[0].source,network.length?'road':'boundary')
    assert.ok(warnings.length)
  }
})

test('a triangular frontage keeps full addresses across depth changes, on either end of the street',()=>{
  const shop={name:'Store',lotCells:{width:2,depth:2},assetId:'pdx_mods:10:000000000000000000000001',
    packageId:'pdx_mods:10',packageName:'Test',version:'1'}
  for(const x of [0,96])for(const reverse of [false,true]){
    const points=[[0,8],[96,8],[x,56]]
    if(reverse)points.reverse()
    const network=[east]
    const {zones}=detectFrontages({...city,network},plan,{points,depth:4,preferred:[[96,8],[0,8]]})
    verify(points,network,zones)
    const lots=zones.flatMap(({start,end,depth,polygon,side,preferred})=>{
      assert.ok(preferred)
      return planBlock({...city,id:'test',network},{...plan,revision:0,snapshot:'test'},
        {start,end,side,depth,polygon},[shop]).lots
    })
    assert.equal(lots.length,4)
    assert.deepEqual(lots.map(l=>l.center[0]).sort((a,b)=>a-b),x?[40,56,72,88]:[8,24,40,56])
  }
})

test('saved grid is authoritative, honors unpainted slots, joins adjacent blocks and stops at missing cells',()=>{
  const block=(x,runs)=>({size:[4,4],pos:[x,0,-24],direction:[0,1],runs})
  const rows=[0,1,2,3].map(row=>[row,0,4])
  const grid=[block(16,rows),block(48,[[0,0,4],[1,0,4],[2,2,2],[3,0,4]])]
  const points=rectangle(0,0,64,40)
  const {zones}=detect(points,[east],4,{grid,blocks:[]})
  verify(points,[east],zones)
  assert.deepEqual(zones.map(z=>[z.source,z.start[0],z.lengthM,z.depth]),[['zoning',0,48,4],['zoning',48,16,2]])
  const old=detect(points,[east],4,{blocks:[block(16,rows.map(r=>[...r,21]))]})
  assert.deepEqual(old.zones.map(z=>z.source),['zoning','road'])
})

test('existing land claims, water and unavailable frontage are respected',()=>{
  const points=rectangle(0,0,96,40)
  const p={features:[{kind:'pin',status:'draft',points:[[48,24]],assetRef:{lotCells:{width:2,depth:4}}}]}
  const map={...city,network:[east],places:[{kind:'building',rotation:[0,0,0,1],lot:[1,2],pos:[4,0,-24]}]}
  assert.deepEqual(detectFrontages(map,p,{points}).zones.map(z=>z.lengthM),[40,32])
  assert.equal(detectFrontages({...map,water:{width:1,height:1,scale:1},depths:[1]},p,{points}).zones.length,0)
  assert.equal(detect(rectangle(0,0,6,16),[east]).zones.length,0)
  assert.throws(()=>detect(points,[east],0),/depth/)
  assert.throws(()=>detect([[0,0],[1,1],[0,1],[1,0]]),/intersections/)
})

test('lasso slightly inside a road selects the short street frontage before a longer inner side',()=>{
  const {zones}=detect(rectangle(8,12,48,112),[east])
  assert.deepEqual(zones.map(z=>[z.source,z.start,z.end]),[['road',[8,12],[48,12]]])
})

test('a skewed lasso touching one curb keeps the three slightly inset streets available',()=>{
  const network=[east,south,edge([104,-200],[104,200]),edge([200,80],[-200,80])]
  const points=[[10,10],[101,10],[92,70],[13,69]]
  for(const ring of [points,[...points].reverse()]){
    const run=preferred=>detectFrontages({...city,network},plan,{points:ring,preferred,pattern:'rows'})
    const {orientations,zones}=run()
    assert.deepEqual(orientations.map(o=>o.segmentId).sort(),['base-0','base-1','base-2','base-3'])
    assert.deepEqual(zones.map(z=>[z.segmentId,z.lengthM,z.depth]),[['base-0',86,4],['base-3',79,3]])
    verify(points,network,zones)
    for(const {start,end,segmentId} of orientations){
      const selected=run([end,start])
      assert.equal(selected.zones[0].segmentId,segmentId)
      assert.ok(selected.zones[0].preferred)
      verify(points,network,selected.zones)
    }
  }
})

test('a missed curb requires dry, unobstructed access within one cell of the lasso',()=>{
  const network=[east,south]
  const spans=(extra={},y=16)=>detectFrontages({...city,network,...extra},plan,{points:rectangle(8,y,94,48)})
    .orientations.filter(o=>o.segmentId==='base-0').map(o=>[o.start[0],o.end[0]])
  assert.deepEqual(spans(),[[8,94]])
  assert.deepEqual(spans({},17),[])
  const rail={...edge([27,12],[53,12],'Track','rails'),width:4}
  assert.deepEqual(spans({network:[...network,rail]}),[[8,27],[53,94]])
  const places=[{kind:'building',lot:[1,1],rotation:[0,0,0,1],pos:[44,0,-10]}]
  assert.deepEqual(spans({places}),[[8,40],[48,94]])
  const depths=Array.from({length:80},(_,i)=>Math.abs(i-68)<=2?2:0)
  assert.deepEqual(spans({bounds:{minX:0,maxX:104,minZ:-80,maxZ:0},depths,water:{width:1,height:80,scale:1}}),[])
})

test('saved cells keep priority over a nearby inset street unless the player picks it',()=>{
  const points=rectangle(8,12,96,60),network=[east,south]
  const grid=[{size:[6,4],pos:[24,0,-36],direction:[-1,0],runs:[0,1,2,3].map(i=>[i,0,6])}]
  const run=opts=>detectFrontages({...city,network},plan,{points,...opts},{grid})
  assert.deepEqual(run({frontageMode:'saved'}).orientations.map(o=>o.segmentId),['base-1'])
  assert.deepEqual(run().zones.map(z=>z.source),['zoning'])
  const selected=run({preferred:points.slice(0,2)})
  assert.deepEqual(selected.zones.map(z=>[z.source,z.lengthM]),[['road',88],['zoning',16]])
  assert.equal(selected.zones[0].preferred,true)
  verify(points,network,selected.zones)
})

test('curved roads and oblique area boundaries do not cross road centerlines',()=>{
  const curve={kind:'roads',prefab:'Small Road',pts:[-80,0,0,-40,0,40,40,0,0,80,0,20]}
  const points=[[-70,-60],[88,-50],[76,60],[-64,45]]
  const {zones}=detect(points,[curve],3)
  assert.ok(zones.length>2)
  verify(points,[curve],zones)
})

test('saved-only never invents frontage in an excluded block and legacy paint remains usable',()=>{
  const points=rectangle(0,8,32,40)
  const run=(zoning,frontageMode)=>detectFrontages({...city,network:[east]},plan,{points,frontageMode},zoning)
  const block={size:[4,4],pos:[16,0,-24],direction:[0,1],runs:[[0,0,4],[1,0,4]]}
  assert.deepEqual(run({grid:[],blocks:[block]},'saved').zones,[])
  assert.deepEqual(run(null,'saved').orientations,[])
  const auto=run({grid:[]},'auto')
  assert.deepEqual(auto.zones,[])
  assert.equal(auto.orientations[0].source,'road')
  assert.match(auto.warnings.join(' '),/Face street/)
  const {start,end}=auto.orientations[0]
  const override=detectFrontages({...city,network:[east]},plan,{points,preferred:[start,end]},{grid:[]})
  assert.equal(override.zones[0].source,'road')
  assert.equal(override.zones[0].preferred,true)
  assert.deepEqual(detectFrontages(city,plan,{points},{grid:[]}).zones,[])
  const legacy=run({blocks:[block]},'saved')
  assert.equal(legacy.zones[0].depth,2)
  assert.match(legacy.warnings.join(' '),/painted/)
  assert.equal(run({grid:[block]},'estimated').zones[0].source,'road')
  assert.throws(()=>run(null,'whatever'),/frontage/)
})

test('Face street offers a continuous curb across missing interior cells only by explicit choice',()=>{
  const points=rectangle(0,8,72,40)
  const block=(x,width=4)=>({size:[width,4],pos:[x,0,-24],direction:[0,1],
    runs:[0,1,2,3].map(i=>[i,0,width])})
  const grid=[block(56),block(16)]
  const run=(opts={},blocks=grid,network=[east])=>detectFrontages({...city,network},plan,{points,...opts},{grid:blocks})
  const auto=run()
  assert.deepEqual(auto.zones.map(z=>[z.source,z.lengthM]),[['zoning',32],['zoning',32]])
  assert.deepEqual(auto.orientations.map(o=>o.source),['road'])
  assert.match(auto.warnings.join(' '),/partial game zoning/)
  const {start,end}=auto.orientations[0],preferred=[end,start]
  const custom=run({preferred})
  assert.deepEqual(custom.zones.map(z=>[z.source,z.lengthM,z.preferred]),[['road',72,true]])
  verify(points,[east],custom.zones)
  assert.deepEqual(run({preferred,frontageMode:'saved'}).zones.map(z=>z.lengthM),[32,32])
  assert.deepEqual(run({},[...grid,block(36,1)]).orientations.map(o=>o.source),['zoning'])
  // A physical crossing must continue to split even an explicitly chosen street.
  const crossing={...edge([36,-30],[36,70],'Rail','rails'),width:8}
  const blocked=run({preferred},grid,[east,crossing])
  assert.ok(blocked.zones.length)
  assert.ok(blocked.zones.every(z=>z.polygon.every(([x])=>x<=32)||z.polygon.every(([x])=>x>=40)))
})

test('an isolated one-cell row remains available beside a deeper run',()=>{
  const grid=[{size:[4,4],pos:[16,0,-24],direction:[0,1],runs:[[0,0,4],[1,0,3],[2,0,3],[3,0,3]]}]
  const points=rectangle(0,8,32,40)
  const {zones}=detect(points,[east],4,{grid})
  verify(points,[east],zones)
  assert.deepEqual(zones.map(z=>[z.lengthM,z.depth]),[[24,4],[8,1]])
})

test('saved cells match the closest parallel curb rather than the first road in the array',()=>{
  const grid=[{size:[4,4],pos:[16,0,-24],direction:[0,1],runs:[[0,0,4],[1,0,4]]}]
  const drive=edge([-200,-5],[200,-5],'Service drive')
  for(const roads of [[drive,east],[east,drive]]){
    const {zones}=detect(rectangle(0,8,32,40),roads,2,{grid})
    assert.equal(zones[0].name,east.prefab)
    assert.equal(zones[0].segmentId,'base-'+roads.indexOf(east))
  }
})

test('a shoreline in the last partial cell shortens the estimate',()=>{
  const water={width:24,height:1,scale:1}
  const depths=Array.from({length:24},(_,x)=>x>=20?2:0)
  const map={bounds:{minX:0,maxX:24,minZ:-20,maxZ:0},network:[east],depths,water}
  const points=rectangle(0,8,22,16)
  const {zones}=detectFrontages(map,plan,{points,depth:1})
  assert.equal(zones.length,1)
  assert.equal(zones[0].lengthM,16)
})

const site=rectangle(0,8,96,40)
const saved={grid:[{size:[12,4],pos:[48,0,-24],direction:[0,1],runs:[0,1,2,3].map(i=>[i,0,12])}]}
function rowAcross(network,features=[]){
  const house={name:'Townhouse',lotCells:{width:1,depth:2},assetId:'pdx_mods:10:000000000000000000000001',
    packageId:'pdx_mods:10',packageName:'Test',version:'1'}
  return planBlock({...city,id:'test',network},{features,revision:0,snapshot:'test'},
    {start:site[0],end:site[1],side:'right',depth:4,polygon:site},[house])
}

test('cross streets cut their full width from saved cells, manual rows and movement guides',()=>{
  const network=[east,edge([43,-80],[43,80])]
  const run=options=>detectFrontages({...city,network},plan,{points:site,...options},saved)
  const auto=run()
  // The side street spans x=35..51, cutting three 8 m columns.
  assert.deepEqual(auto.zones.map(z=>[z.start[0],z.end[0]]),[[56,96],[0,32]])
  assert.ok(auto.zones.every(z=>z.source==='zoning'))
  const row=rowAcross(network)
  assert.deepEqual(row.placement.reserved,[[32,56,0]])
  assert.deepEqual(row.lots.map(l=>l.offsetM),[0,8,16,24,56,64,72,80,88])
  // Only the east-west grid was saved. Selecting a different street is
  // opt-in and must not invent any alternative in the saved-only view.
  const alternatives=auto.orientations.filter(o=>o.source==='road')
  assert.deepEqual(alternatives.map(o=>o.start[0]),[35,51])
  assert.ok(run({frontageMode:'saved'}).orientations.every(o=>o.source==='zoning'))
  for(const {start,end} of alternatives){
    const {zones}=run({preferred:[start,end]})
    assert.ok(zones[0].preferred)
    assert.deepEqual([zones[0].start,zones[0].end],[start,end])
    verify(site,network,zones)
  }
})

test('shared-node intersection gaps protect their street corridor but never invent a building line',()=>{
  const left={...edge([48,-80],[48,-12],'Medium Road'),nodes:[1,2]}
  const right={...edge([48,60],[48,90],'Medium Road'),nodes:[2,3]}
  const network=[east,left,right]
  const {zones,orientations}=detect(site,network,4,saved)
  assert.deepEqual(zones.map(z=>[z.start[0],z.end[0]]),[[0,32],[64,96]])
  assert.ok(orientations.every(o=>o.segmentId==='base-0'))
  assert.deepEqual(rowAcross(network).placement.reserved,[[32,64,0]])
  const disconnected=[east,left,{...right,nodes:[4,3]}]
  assert.equal(detect(site,disconnected,4,saved).zones[0].lengthM,96)
  assert.deepEqual(rowAcross(disconnected).placement.reserved,[])
})

test('irregular downtown lots stop at both curbs of an oblique avenue even with no interior centerline',()=>{
  const points=[[0,8],[96,8],[89,40],[12,40]]
  const avenue=edge([24,-50],[72,100],'Custom four-lane boulevard')
  const network=[east,avenue]
  const distance=([x,y])=>((x-24)*150-(y+50)*48)/Math.hypot(150,48)
  for(const zoning of [saved,undefined]){
    const {zones}=detect(points,network,4,zoning)
    assert.ok(zones.length>=2)
    for(const {polygon} of zones){
      const d=polygon.map(distance)
      assert.ok(Math.min(...d)>=12-1e-6||Math.max(...d)<=-12+1e-6)
    }
  }
  // The road centre is outside, but its 10 m half-width enters the last
  // six metres of the site. An explicit width takes priority over type.
  const beyond={...edge([100,-80],[100,80],'Large Road'),width:20}
  assert.deepEqual(rowAcross([east,beyond]).placement.reserved,[[88,96,0]])
})

test('millimetre-level float errors on a saved curb do not erase a whole block',()=>{
  const network=[edge([-150,.002],[150,.002])]
  const {zones}=detect(site,network,4,saved)
  assert.equal(zones[0].source,'zoning')
  assert.equal(zones[0].lengthM,96)
  assert.deepEqual(rowAcross(network).placement.reserved,[])
})

test('an end lot may shrink to the cross street curb but cannot extend across it',async()=>{
  const points=rectangle(0,8,31,40)
  const corner={name:'Corner',lotCells:{width:4,depth:2},assetId:'pdx_mods:10:000000000000000000000001',
    packageId:'pdx_mods:10',packageName:'Test',version:'1'}
  const request={start:points[0],end:points[1],side:'right',depth:4,polygon:points}
  const run=async x=>previewBlock({...city,id:'test',network:[east,edge([x,-80],[x,80])]},
    {...plan,revision:0,snapshot:'test'},request,[corner],({lots,...options})=>fitLots(lots,options))
  const fitted=await run(39)
  assert.equal(fitted.fit?.adjustedCount,1)
  assert.equal(Math.max(...fitted.fit.lots[0].outline.map(p=>p[0])),31)
  assert.equal(fitted.action,null)
  assert.equal((await run(38)).lots.length,0)
})

test('active planned streets protect their future right of way without treating alternatives as built',()=>{
  const street={id:'new',name:'West Street',kind:'road',status:'accepted',mode:'ground',
    cubics:[[[48,-50],[48,0],[48,40],[48,90]]]}
  const result=detectFrontages({...city,network:[east]},{features:[street]},{points:site},saved)
  assert.ok(result.orientations.some(o=>o.name===street.name&&o.segmentId==='new'))
  assert.deepEqual(result.zones.map(z=>z.lengthM),[40,40])
  assert.deepEqual(rowAcross([east],[street]).placement.reserved,[[40,56,0]])
  for(const delta of [{status:'review'},{status:'archived'},{mode:'tunnel'},{mode:'bridge'},{snapshot:'other'}])
    assert.deepEqual(rowAcross([east],[{...street,...delta}]).placement.reserved,[])
})
