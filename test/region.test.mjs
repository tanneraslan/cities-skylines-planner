import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectRegion } from '../src/region.mjs'
import { lineCubics } from '../src/spatial.mjs'

function city() {
  return {bounds:{minX:-128,maxX:128,minZ:-128,maxZ:128},
    terrain:{width:256,height:256,scale:1},water:{width:256,height:256,scale:1},
    heights:new Float32Array(65536).fill(100),depths:new Float32Array(65536),
    network:[],places:[],utilities:[],zoning:{zones:[],blocks:[]}}
}
const edge=(kind,a,b,h=100,prefab='Test')=>({kind,prefab,pts:lineCubics([a,b])[0].flatMap(([x,y])=>[x,h,-y])})
const area={kind:'area',points:[[0,0],[80,0],[80,20],[20,20],[20,80],[0,80]]}
const close=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,a+' differs from '+b)

test('measure relief plus dry slopes and water using only in-polygon samples',()=>{
  const c=city()
  for(let i=0;i<65536;i++){
    const x=i%256-127.5,y=127.5-Math.floor(i/256)
    c.heights[i]=100+x*.03+y*.04
    c.depths[i]=y>20?1:0
  }
  const r=inspectRegion(c,area,{step:10,flatGrade:6})
  assert.equal(r.area,2800)
  assert.equal(r.terrain.samples,28)
  assert.equal(r.terrain.gradeSamples,16)
  close(r.terrain.waterPercent,1200/28)
  close(r.terrain.maxGrade,5,.001)
  close(r.terrain.flatPercent,100)
  close(r.terrain.relief,3.1)
  assert.deepEqual(r.terrain.low,[5,5])
  assert.deepEqual(r.terrain.high,[15,75])
  assert.equal(inspectRegion(c,area,{step:10,flatGrade:4}).terrain.flatPercent,0)
})

test('building lot overlap includes an outside center, excludes tangency and respects a notch',()=>{
  const c=city()
  const building=(x,y)=>({kind:'building',pos:[x,100,-y],service:'health',lot:[4,2],rotation:[0,0,0,1]})
  c.places=[building(-14,30),building(-16,20),building(50,50),{...building(10,40),lot:null},
    {...building(10,40),kind:'stop'},{...building(10,91),rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2]}]
  const before=structuredClone(c.places)
  const r=inspectRegion(c,area,{limit:1})
  assert.equal(r.buildings.count,3)
  assert.equal(r.buildings.pointOnly,1)
  assert.deepEqual(r.buildings.byService,{health:3})
  assert.equal(r.buildings.examples.length,1)
  assert.equal(r.buildings.examples[0].id,'place-0')
  assert.deepEqual(c.places,before)
})

test('zoning counts only individual cells with positive overlap, including rotated runs',()=>{
  const c=city()
  c.zoning={zones:[{id:2,kind:'industrial'}],blocks:[
    {pos:[0,0,0],direction:[0,1],size:[8,1],runs:[[0,0,8,2]]},
    {pos:[0,0,0],direction:[1,0],size:[8,1],runs:[[0,0,8,2]]}]}
  const r=inspectRegion(c,[0,0,8,8])
  assert.equal(r.zoning.cells,2)
  assert.deepEqual(r.zoning.byKind,{industrial:2})
  assert.equal(inspectRegion(c,[0,0,8.5,8.5]).zoning.cells,4)
})

test('surface approaches skip viaducts and controlled access, measure from polygon, and support search limits',()=>{
  const c=city()
  c.network=[edge('roads',[30,30],[50,30]),edge('roads',[0,10],[80,10],110),
    edge('roads',[0,15],[80,15],100,'Highway'),edge('rails',[-50,5],[90,5])]
  const r=inspectRegion(c,area)
  assert.equal(r.access.road.id,'base-0')
  close(r.access.road.distance,10)
  assert.equal(r.access.rail.id,'base-3')
  assert.equal(r.access.rail.distance,0)
  assert.equal(inspectRegion(c,area,{reach:5}).access.road,null)
  c.depths.fill(8)
  assert.equal(inspectRegion(c,area).access.rail,null)
})

test('utilities must touch actual polygon geometry, not just overlap its box',()=>{
  const c=city()
  c.utilities=[edge('power',[30,30],[70,30]),edge('power',[-10,15],[90,15]),
    edge('pipe',[20,40],[70,40]),edge('pipe',[10,35],[9,75]),
    {kind:'pipe',pts:[40,100,-40,40,100,10,75,100,10,75,100,-40]}]
  const r=inspectRegion(c,area,{limit:2})
  assert.equal(r.utilities.power,1)
  assert.equal(r.utilities.pipe,3)
  assert.equal(r.utilities.examples.length,2)
})

test('cap samples, distinguish absent layers and reject invalid or stale shapes',()=>{
  const c=city()
  delete c.places;delete c.zoning;delete c.utilities;delete c.depths
  const r=inspectRegion(c,[-128,-128,128,128],{step:.25})
  assert.equal(r.buildings,null)
  assert.equal(r.zoning,null)
  assert.equal(r.utilities,null)
  assert.equal(r.terrain.waterPercent,null)
  assert.equal(r.terrain.flatPercent,null)
  assert.ok(r.terrain.samples<=16384)
  assert.ok(r.terrain.step>.25)
  for(const bad of [[10,0,0,20],[0,0,200,200],{...area,status:'archived'},
    {...area,points:[[0,0],[10,10],[0,10],[10,0]]}]) assert.throws(()=>inspectRegion(c,bad))
  for(const bad of [{step:0},{reach:Infinity},{limit:51},{flatGrade:-1}])
    assert.throws(()=>inspectRegion(c,area,bad))
})
