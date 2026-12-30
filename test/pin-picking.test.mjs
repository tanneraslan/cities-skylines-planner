import test from 'node:test'
import assert from 'node:assert/strict'
import {footprint,pinEnvelope,validFrontage,conflictingPin} from '../src/asset-pin.mjs'
import {pickPin,pinBearing,pinControl,pinDrag,rotationGrip} from '../web/pin-picking.mjs'
import {projection} from '../web/projection.mjs'

const raster={width:2,height:2,scale:1}
const city={bounds:{minX:-500,maxX:500,minZ:-500,maxZ:500},terrain:raster,water:raster,
  heights:[112,112,112,112],depths:[0,0,0,0]}
const pin={points:[[0,0]],assetRef:{lotCells:{width:4,depth:6},assetName:'Tower 18 floors',
  frontageOffsetM:[[24,-16],[24,16]]}}
const camera={x:0,y:0,z:3,h:112,width:1200,height:800}
test('party walls may touch while a rotated corner inside a neighboring plan triggers a warning',()=>{
  const other={...pin,id:'neighbor',points:[[48,0]]}
  const current={...pin,id:'draft'}
  assert.equal(conflictingPin(current,[structuredClone(current),other]),undefined)
  const tilted=pinDrag({item:{pin:current,x:0,y:0},rotate:true},[24,0],p=>p)([24,4])
  assert.equal(conflictingPin({...current,...tilted},[other]),other)
  assert.equal(conflictingPin(tilted,[{...other,status:'declined'}]),undefined)
  assert.equal(conflictingPin({...current,points:[[0,50]]},[other]),undefined)
})
for(const mode of ['flat','orthographic','perspective']){
  test(mode+' moves and turns a narrow lot around its center without changing the saved pin',()=>{
    const original={...pin,id:'narrow',points:[[20,-10]],assetRef:{lotCells:{width:1,depth:5}}}
    const view=mode==='flat'?null:projection({...camera,perspective:mode==='perspective',yaw:37,tilt:52},()=>112)
    const top=122,screen=q=>view?view.screen(q,top):[600+q[0]*3,400+q[1]*3]
    const world=([x,y])=>[(x-600)/3,(y-400)/3]
    const [x,y]=screen(original.points[0])
    const item={pin:original,top,base:112,corners:footprint(original).map(screen),x,y,r:12,markerY:y,outline:footprint(original)}
    const state={selection:original.id,tool:'pan',ink:[],layers:{},opacity:1,orbiting:!!view,projection:{showInk:true,view:()=>view}}
    const click=screen([22,-9]),target=screen([27,-3])
    const action=pinControl(state,[item],click)
    assert.equal(action.rotate,false)
    const move=pinDrag(action,click,world)
    const [a,b]=move(target).points[0]
    assert.ok(Math.abs(a-25)<1e-6&&Math.abs(b+4)<1e-6)
    assert.equal(move(target,true).points[0][1],-10)
    const grip=rotationGrip(item,view).center
    const handle=pinControl(state,[item],grip)
    assert(handle.rotate)
    const rotate=pinDrag(handle,grip,world)
    assert.equal(rotate([x,y]),undefined)
    const east=rotate(screen([40,-10]),true)
    assert.equal(pinBearing(east.assetRef),90)
    assert(validFrontage(east.assetRef))
    assert.deepEqual(east.points,original.points)
    assert.deepEqual(rotate(screen([40,-10]),true),east)
    assert(!original.assetRef.frontageOffsetM)
    const oblique=rotate(screen([37,-17]))
    assert(validFrontage(oblique.assetRef))
    assert(Math.abs(pinBearing(oblique.assetRef)-Math.atan2(17,7)*180/Math.PI)<1e-6)
    assert.equal(pinControl({...state,blockPick:{}},[item],click),undefined)
    assert.equal(pinControl({...state,selection:null},[item],grip),undefined)
    assert.equal(pinControl({...state,layers:{buildings:false}},[item],click),undefined)
  })
}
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
