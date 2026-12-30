import test from 'node:test'
import assert from 'node:assert/strict'
import {pickSurface,projection,groundBounds} from '../web/projection.mjs'

const camera={x:62,y:-122,z:2.2,h:140,width:1420,height:860}
test('a rotated handoff includes all four ground corners and clips the horizon to the city',()=>{
  const bounds={minX:-1000,maxX:1000,minZ:-900,maxZ:900}
  for(const perspective of [false,true])for(const yaw of [45,90,160,270])for(const tilt of [0,45,73]){
    const v={...camera,perspective,yaw,tilt}
    const {world}=projection(v,()=>camera.h)
    const [l,t,r,b]=groundBounds({...v,world},bounds)
    assert.ok(l<camera.x&&camera.x<r&&t<camera.y&&camera.y<b)
    assert.ok(l>=-1000&&r<=1000&&t>=-900&&b<=900)
    for(const x of [0,v.width])for(const y of [0,v.height]){
      const [u,w]=world([x,y])
      if(Math.abs(u)<=1000&&Math.abs(w)<=900)assert.ok(u>=l&&u<=r&&w>=t&&w<=b)
    }
  }
})
const quad=(a,b,c,d)=>[...a,...b,...c,...c,...d,...a]
const roof=(x,y,z,w,d)=>quad([x-w,y-d,z],[x+w,y-d,z],[x+w,y+d,z],[x-w,y+d,z])
const wall=(x,y,w,h)=>quad([x-w,y,140],[x-w,y,140+h],[x+w,y,140+h],[x+w,y,140])
const object=vertices=>({surface:pickSurface(vertices)})
test('grazing views keep far ground and the near orthographic foreground visible and selectable',()=>{
  for(const perspective of [true,false]){
    const view=projection({...camera,z:10,yaw:0,tilt:73,perspective},()=>140)
    const y=perspective?-5500:13
    const point=[62,y],pixel=view.screen(point,140)
    assert.ok(pixel[1]>=0&&pixel[1]<camera.height)
    const hit=object(roof(...point,140,8,8))
    assert.ok(view.inFront(point,140))
    assert.equal(view.pick(pixel,[hit]),hit)
  }
})
for(const perspective of [false,true]){
  const mode=perspective?'Perspective':'Orthographic'
  test(mode+' keeps edits aligned over sloping terrain after rotation',()=>{
    const ground=([x,y])=>140+.035*(x-62)-.02*(y+122)
    for(const tilt of [0,36,70])for(const yaw of [0,137,-85]){
      const view=projection({...camera,yaw,tilt,perspective},ground)
      for(const p of [[-60,-73],[189,-180],[9,-198],[62,-122]]){
        const [x,y]=view.world(view.screen(p))
        assert.ok(Math.hypot(x-p[0],y-p[1])<.08)
      }
    }
  })
  test(mode+' selects the visible roof before the lot behind it',()=>{
    const view=projection({...camera,yaw:0,tilt:45,perspective},()=>140)
    const lot=(y,h)=>({outline:[[52,y-10],[72,y-10],[72,y+10],[52,y+10]],top:140+h,base:140})
    const front=lot(-122,40),rear=lot(-162,4)
    rear.outline.reverse()
    const pixel=view.screen([62,-122],180)
    assert.equal(view.pick(pixel,[rear]),rear)
    assert.equal(view.pick(pixel,[rear,front]),front)
    assert.equal(view.pick(pixel,[front,rear]),front)
    assert.equal(view.pick(view.screen([125,-122]),[front,rear]),null)
  })
  test(mode+' clicks through a courtyard, but stops at the nearest rendered facade',()=>{
    const view=projection({...camera,yaw:0,tilt:45,perspective},()=>140)
    const wings=object([...wall(49,-122,8,55),...wall(75,-122,8,55)])
    const behind=object(roof(62,-162,144,20,12))
    const hole=view.screen([62,-162],144)
    assert.equal(view.pick(hole,[wings]),null)
    assert.equal(view.pick(hole,[wings,behind]),behind)
    const facade=view.screen([73,-122],177)
    assert.equal(view.pick(facade,[behind,wings]),wings)
    assert.equal(view.pick(facade,[wings,behind]),wings)
  })
  test(mode+' uses transformed triangle edges, overhangs and either winding in rotated views',()=>{
    const roof=object([50,-134,164,84,-134,164,50,-110,164])
    const reversed=object([50,-134,164,50,-110,164,84,-134,164])
    for(const yaw of [0,90,143,-73]){
      const view=projection({...camera,yaw,tilt:63,perspective},()=>140)
      const inside=view.screen([77,-132],164),outside=view.screen([77,-120],164)
      assert.equal(view.pick(inside,[roof]),roof)
      assert.equal(view.pick(inside,[reversed]),reversed)
      assert.equal(view.pick(outside,[roof]),null)
    }
  })
  test(mode+' picks a building across a large block without testing unrelated faces',()=>{
    const view=projection({...camera,yaw:28,tilt:52,perspective},()=>140)
    const entries=Array.from({length:400},(_,i)=>object(roof(62+(i%20-10)*32,-122+(Math.floor(i/20)-10)*32,172,8,10)))
    let reads=0
    for(const {surface} of entries){
      const {xyz}=surface
      surface.xyz=new Proxy(xyz,{get(a,k){if(k==='0')reads++;return a[k]}})
    }
    assert.equal(view.pick(view.screen([62,-122],172),entries),entries[210])
    assert.equal(reads,1)
  })
}

test('Interleaved buffers retain only world positions and reject incomplete faces',()=>{
  const vertices=new Float32Array([0,1,2,200,5,6,7,300,10,11,12,400])
  const surface=pickSurface(vertices,4)
  vertices.fill(-1)
  assert.deepEqual([...surface.xyz],[0,1,2,5,6,7,10,11,12])
  assert.deepEqual(surface.min,[0,1,2])
  assert.deepEqual(surface.max,[10,11,12])
  assert.throws(()=>pickSurface(vertices,5))
})

test('Perspective can select the part of a tower above the horizon without hitting objects behind the camera',()=>{
  const view=projection({...camera,z:10,yaw:0,tilt:73,perspective:true},()=>140)
  const tower=object(wall(62,-122,10,100))
  const back=object(wall(62,30,10,100))
  const sky=view.screen([62,-122],179)
  assert.ok(sky[1]>=0&&sky[1]<80)
  assert.equal(view.pick(sky,[back,tower]),tower)
  assert.equal(view.pick([710,430],[back]),null)
})
