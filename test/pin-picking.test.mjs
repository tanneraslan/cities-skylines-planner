import test from 'node:test'
import assert from 'node:assert/strict'
import {pinEnvelope} from '../src/asset-pin.mjs'
import {pickPin} from '../web/pin-picking.mjs'
import {projection} from '../web/projection.mjs'

const raster={width:2,height:2,scale:1}
const city={bounds:{minX:-500,maxX:500,minZ:-500,maxZ:500},terrain:raster,water:raster,
  heights:[112,112,112,112],depths:[0,0,0,0]}
const pin={points:[[0,0]],assetRef:{lotCells:{width:4,depth:6},assetName:'Tower 18 floors',
  frontageOffsetM:[[24,-16],[24,16]]}}
const camera={x:0,y:0,z:3,h:112,width:1200,height:800}
test('a tilted or rotated camera can select the shared pin roof and facade away from its center',()=>{
  const box=pinEnvelope(city,pin,3)
  assert.equal(box.top,177)
  assert.deepEqual(box.outline[0],[24,-16])
  for(const perspective of [true,false])for(const yaw of [0,90,210]){
    const view=projection({...camera,perspective,yaw,tilt:58},()=>112)
    const [x,y]=view.screen([0,0],box.top)
    const item={pin,...box,x,y,markerY:y,r:11}
    const wall=view.screen([0,0],140)
    assert.ok(Math.hypot(x-wall[0],y-wall[1])>14)
    assert.equal(pickPin([item],wall,view),item)
    assert.equal(pickPin([item],view.screen([16,0],box.top),view),item)
    assert.ok(!pickPin([item],[10,10],view))
  }
})
test('nearest visible envelope wins even when a second pin is later in the drawing order',()=>{
  const view=projection({...camera,perspective:true,yaw:0,tilt:58},()=>112)
  const front={...pinEnvelope(city,pin,3),r:0}
  const back={...pinEnvelope(city,{...pin,points:[[0,-40]]},3),r:0}
  const target=view.screen([0,-40],125)
  assert.equal(pickPin([back],target,view),back)
  assert.equal(pickPin([front,back],target,view),front)
  assert.ok(!view.inFront([0,1000],112))
})
test('flat picking handles rotated parcels, small raised markers and missing dimensions',()=>{
  const item={corners:[[100,50],[150,100],[100,150],[50,100]],x:100,y:100,r:10,markerY:32}
  assert.equal(pickPin([item],[100,32]),item)
  assert.equal(pickPin([item],[100,100]),item)
  assert.equal(pickPin([item],[70,100]),item)
  assert.ok(!pickPin([item],[52,52]))
  const marker=pinEnvelope(city,{points:[[0,0]],assetRef:{}},3)
  assert.ok(marker.top>marker.base)
  assert.ok(marker.outline.flat().every(Number.isFinite))
})
