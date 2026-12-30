import test from 'node:test'
import assert from 'node:assert/strict'
import {addRoutePoint,placingKnot,routePrompt,startRoute,terrainPreview,routeTargets} from '../src/route-drawing.mjs'
import {evaluate,distance} from '../src/geometry/curves.mjs'
import {mutate} from '../src/plan.mjs'

const draw=(draft,mode,...points)=>points.reduce((d,p)=>addRoutePoint(d,mode,p,()=>true),draft)
const origin=draw(startRoute(),'straight',[0,0])
const street=draw(origin,'straight',[60,0])

const flat=(pixel=[0,0])=>routeTargets(pixel,pixel,q=>q,()=>100)

test('parallel drives require a clear pointer preference, regardless of road ordering',()=>{
  for(const order of [[-4,4],[4,-4]]){
    const center=flat(),near=flat([3,0])
    for(const x of order){
      center.saved([x,0],100,10+x)
      near.saved([x,0],100,10+x)
    }
    assert.match(center.resolve().warning,/Multiple endpoints/)
    assert.deepEqual(near.resolve(),{point:[4,0]})
  }
})

test('duplicate junction arms are safe, unrelated coincident nodes and missing heights are not',()=>{
  const targets=flat()
  targets.plan([0,0])
  targets.saved([0,0],100,2)
  targets.saved([0,0],100,2)
  assert.deepEqual(targets.resolve(),{point:[0,0]})
  targets.saved([0,0],100,3)
  assert.match(targets.resolve().warning,/Multiple endpoints/)
  for(const missing of [null,undefined,NaN]){
    const unknown=flat()
    unknown.saved([0,0],missing,2)
    assert.match(unknown.resolve().warning,/Height unknown/)
  }
})

test('stacked crossings use projected deck heights and cannot silently select a lower road',()=>{
  const plan=flat(),side=routeTargets([0,0],[0,0],([x,y],z=100)=>[x,y-(z-100)],()=>100)
  for(const t of [plan,side]){
    t.saved([0,0],100,1)
    t.saved([0,0],108,2)
  }
  assert.match(plan.resolve().warning,/deck level/)
  assert.deepEqual(side.resolve(),{point:[0,0]})
  side.saved([0,8],108,3)
  assert.match(side.resolve().warning,/deck level/)
  const planned=flat()
  planned.plan([0,0],'tunnel')
  assert.match(planned.resolve().warning,/deck level/)
})

test('far endpoints never sample terrain and screen misses never attract the route',()=>{
  const far=routeTargets([0,0],[0,0],()=>assert.fail('projected distant target'),()=>assert.fail('sampled distant target'))
  far.saved([21,0],100,1)
  assert.equal(far.resolve(),undefined)
  const miss=flat()
  miss.plan([12,0])
  assert.equal(miss.resolve(),undefined)
})

test('level endpoints can conceal separate steep climbs and descents on a curved rail approach',()=>{
  const [curve]=draw(origin,'curve',[30,40],[60,0]).cubics
  const elevation=(x,y)=>Math.max(0,y-4)*.05
  const rail=terrainPreview(curve,'rail',elevation)
  const road=terrainPreview(curve,'road',elevation)
  assert.equal(elevation(...curve[0]),elevation(...curve[3]))
  assert(rail.peak>1&&rail.peak<6)
  assert.equal(rail.steep.length,2)
  assert(rail.steep[0].at(-1)[0]<30)
  assert(rail.steep[1][0][0]>30)
  assert.equal(road.peak,rail.peak)
  assert.deepEqual(road.steep,[])
  assert.deepEqual(rail.unknown,[])
})

test('grade feedback respects the threshold and never bridges a hole in the terrain',()=>{
  const [curve]=street.cubics
  const flat=terrainPreview(curve,'rail',x=>x*.01)
  assert.deepEqual(flat.steep,[])
  const missing=terrainPreview(curve,'road',x=>x===30?null:x<30?0:20)
  assert.equal(missing.peak,0)
  assert.deepEqual(missing.steep,[])
  assert.deepEqual(missing.unknown,[[[25,0],[30,0],[35,0]]])
  assert.equal(terrainPreview(curve,'rail',()=>null).peak,null)
})

test('very long live previews cap terrain reads and flag the coarser estimate',()=>{
  const [curve]=draw(origin,'straight',[22000,0]).cubics
  let reads=0
  const report=terrainPreview(curve,'rail',x=>{reads++;return x*.02})
  assert(report.coarse)
  assert(reads<=514)
  assert.equal(report.steep.length,1)
  assert.deepEqual(report.steep[0].at(-1),curve[3])
})
const raster={height:2,width:2,scale:1}
const city={id:'demo',bounds:{minX:-500,maxX:500,minZ:-500,maxZ:500},terrain:raster,water:raster,
  heights:[0,1,2,3],depths:[0,0,0,0],network:[],places:[]}

test('downtown corner and compound rail bends preserve exact handles and undo one click',()=>{
  const bend=draw(street,'curve',[90,0])
  assert(placingKnot(bend,'curve'))
  assert(!placingKnot(street,'curve'))
  assert.equal(bend.cubics.length,1)
  const corner=draw(bend,'curve',[90,30])
  assert.deepEqual(corner.cubics[1],[[60,0],[80,0],[90,10],[90,30]])
  assert.equal(corner.previous,bend)
  assert.equal(corner.previous.previous,street)
  const rail=draw(corner,'complex',[90,80],[120,60],[120,110])
  assert.deepEqual(rail.cubics[2],[[90,30],[90,80],[120,60],[120,110]])
  assert.equal(rail.points.length,4)
  assert.equal(routePrompt(rail.previous.previous,'complex'),'Set the arrival handle')
  assert.equal(draw(rail,'complex',[120,110]),rail)
  assert.equal(rail.previous.previous.previous,corner)
})

test('a continuous suburban turn keeps the tangent and approximates a constant radius',()=>{
  const loop=draw(street,'continuous',[90,30],[60,60],[30,30])
  for(const c of loop.cubics.slice(1))for(let i=0;i<=20;i++)
    assert(Math.abs(distance(evaluate(c,i/20),[60,30])-30)<.01)
  assert(Math.abs(loop.length-(60+45*Math.PI))<.04)
  assert.throws(()=>draw(street,'continuous',[20,0]),/ahead/)
  assert.throws(()=>addRoutePoint(street,'continuous',[60,60],p=>p[0]<=60),/tangent leaves/)
  const fresh=draw(origin,'continuous',[10,0],[20,20])
  assert.deepEqual(fresh.cubics,draw(origin,'curve',[10,0],[20,20]).cubics)
})

test('a new road or rail stores authored curves without fitting through the anchors again',()=>{
  const {points,cubics}=draw(street,'complex',[90,0],[75,45],[120,50])
  for(const kind of ['road','rail']){
    const request={op:'create',kind,points,cubics,name:'Crossing'}
    const [route]=mutate(city,[],request).features
    assert.deepEqual(route.cubics,cubics)
    assert.deepEqual(route.points,points)
    assert.equal(route.status,'draft')
    assert.throws(()=>mutate(city,[],{...request,points:points.slice(1)}),/endpoints/)
    assert.throws(()=>mutate(city,[],{...request,kind:'sketch'}),/Only roads and rails/)
    const disconnected=structuredClone(cubics)
    disconnected[1][0]=[59,0]
    assert.throws(()=>mutate(city,[],{...request,cubics:disconnected}),/gap/)
    const outside=structuredClone(cubics)
    outside[0][1]=[900,0]
    assert.throws(()=>mutate(city,[],{...request,cubics:outside}),/handle/)
    assert.throws(()=>mutate(city,[],request,'agent'),/only submit review/)
  }
})
