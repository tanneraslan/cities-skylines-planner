import test from 'node:test'
import assert from 'node:assert/strict'
import {addRoutePoint,placingKnot,routePrompt,startRoute} from '../src/route-drawing.mjs'
import {evaluate,distance} from '../src/geometry/curves.mjs'
import {mutate} from '../src/plan.mjs'

const draw=(draft,mode,...points)=>points.reduce((d,p)=>addRoutePoint(d,mode,p,()=>true),draft)
const origin=draw(startRoute(),'straight',[0,0])
const street=draw(origin,'straight',[60,0])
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
