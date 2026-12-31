import test from 'node:test'
import assert from 'node:assert/strict'
import {runCorners,gridCellAt,networkHalfWidth} from '../src/zoning.mjs'
import {intersects,cubicOf} from '../src/spatial.mjs'
import {projection} from '../web/projection.mjs'
import {snapFrontage,zoningGuide} from '../web/zone-grid.mjs'

test('a moving lot snaps by its front corner on a rotated game grid, preserving free edits',()=>{
  const zone={start:[10,12],end:[58,76],evidence:'saved-grid'}
  const world=(u,v)=>[10+.6*u-.8*v,12+.8*u+.6*v]
  const outline=[world(8.4,1.2),world(32.4,1.2)]
  const project=([x,y])=>[x*2,y*2]
  const snapped=shift=>outline[0].map((x,i)=>x+snapFrontage(zone,outline,project,shift)[i])
  const near=(a,b)=>assert.ok(Math.hypot(...a.map((x,i)=>x-b[i]))<1e-7)
  near(snapped(false),world(8,0))
  near(snapped(true),world(8,1.2))
  assert.equal(snapFrontage({...zone,evidence:'road-estimate'},outline,project),undefined)
  assert.equal(snapFrontage(zone,[outline[0],world(32.4,3)],project),undefined)
  assert.equal(snapFrontage(zone,outline,([x,y])=>[x*10,y*10]),undefined)
})

function drawing(t,zoning,network=[]){
  const prior=globalThis.Path2D
  t.after(()=>{if(prior)globalThis.Path2D=prior;else delete globalThis.Path2D})
  globalThis.Path2D=class{
    lines=[]
    moveTo(...p){this.from=p}
    lineTo(...p){this.lines.push([this.from,p]);this.from=p}
  }
  const guide=zoningGuide({runCorners,intersects,cubicOf,networkHalfWidth})
  const state={layers:{zoneGrid:true},city:{zoning,network}}
  const strokes=[]
  const ctx={save(){},restore(){},clip(){},setLineDash(d){this.dash=d},stroke(path){
    if(path.lines.length)strokes.push({...path,dash:this.dash})
  }}
  const paint=(screen=p=>p,z=3)=>{
    strokes.length=0
    guide.paint(ctx,state,screen,[-300,-300,700,700],z,1000,800)
    return strokes
  }
  return {paint,state,near:guide.near}
}

for(const perspective of [false,true]){
  test('rotated empty cells keep their final column, gaps and exact projected corners in '+(perspective?'perspective':'orthographic'),t=>{
    const block={pos:[130,25,-80],direction:[.59994,.79992],size:[12,1],runs:[[0,0,4],[0,7,5]]}
    const zoning={count:0,blocks:[],zones:[],grid:[block]}
    const {paint,near,state}=drawing(t,zoning)
    const {screen}=projection({x:130,y:80,z:4,h:25,yaw:38,tilt:49,perspective,width:1000,height:800},([x])=>25+Math.sin(x/6))
    const [lines]=paint(screen)
    assert.deepEqual(lines.dash,[])
    assert.equal(lines.lines.length,29)
    for(const run of block.runs)for(const corner of runCorners(block,run)){
      const [x,y]=screen(corner)
      const snapped=near([x+1,y-1])
      assert.ok(Math.hypot(snapped[0]-corner[0],snapped[1]-corner[1])<1e-8)
      assert.ok(lines.lines.flat().some(([a,b])=>Math.hypot(a-x,b-y)<1e-8))
    }
    const [a,,c]=runCorners(block,[0,5,1])
    const gap=[(a[0]+c[0])/2,(a[1]+c[1])/2]
    assert.equal(gridCellAt(zoning,gap),null)
    assert.equal(near(screen(gap)),undefined)
    const point=screen(runCorners(block,[0,0,1])[0])
    paint(screen,.3)
    assert.equal(near(point),undefined)
    state.layers.zoneGrid=false
    paint(screen)
    assert.equal(near(point),undefined)
  })
}

test('3D guides reuse shared corners and skip offscreen and subpixel strips before indexing',t=>{
  const block={pos:[150,2,-150],direction:[0,1],size:[10,6],runs:Array.from({length:6},(_,j)=>[j,0,10])}
  const {paint,near,state}=drawing(t,{grid:[block]})
  state.orbiting=true
  state.blockPick={cells:true,zones:[]}
  let calls=0
  const [lines]=paint(p=>{calls++;return p})
  assert.equal(calls,4+11*7)
  assert.equal(lines.lines.length,10*7+11*6)
  for(const run of block.runs)for(const corner of runCorners(block,run))assert.deepEqual(near(corner),corner)
  for(const project of [([x,y])=>[x+1200,y],([x,y])=>[x/10,y/10]]){
    calls=0
    assert.deepEqual(paint(p=>{calls++;return project(p)}),[])
    assert.equal(calls,4)
    assert.equal(near([110,126]),undefined)
  }
})

test('painted evidence stays solid while estimated guides are dashed and never replace an empty authoritative grid',t=>{
  const block={pos:[150,2,-150],direction:[0,1],size:[2,1],runs:[[0,0,2,1]]}
  const road={kind:'roads',prefab:'Small Road',pts:[20,0,-30,36,0,-30,52,0,-30,68,0,-30]}
  const {paint,near,state}=drawing(t,{blocks:[block]},[road])
  assert.deepEqual(paint().map(s=>s.dash),[[3,2],[]])
  assert.deepEqual(near([21,39]),[20,38])
  state.city={zoning:{grid:[],blocks:[]},network:[road]}
  assert.deepEqual(paint(),[])
  assert.equal(near([21,39]),undefined)
})

test('lot previews distinguish clipped road estimates from saved street edges',t=>{
  const {paint,state}=drawing(t,{blocks:[]})
  const zone={start:[0,0],end:[16,0],depth:1,polygon:[[0,0],[16,0],[16,8],[0,8]]}
  state.blockPick={cells:true,zones:[{...zone,source:'road'},{...zone,source:'zoning'}]}
  assert.deepEqual(paint().map(s=>s.dash),[[3,2],[]])
})
