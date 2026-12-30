import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {demo} from '../src/base.mjs'
import {lotZones} from '../src/lot-zones.mjs'
import {draftHandlers,simplifyTrace,boundaryGesture,boundaryHit,mapHint} from '../web/lot-drawing.mjs'
import {contains} from '../src/records.mjs'

const points=[[-912,788],[-888,788],[-888,812],[-912,812]]
const snapshot=demo.manifest.id,revision=7

test('a held closing edge adds a movable vertex, cancellation restores it and right-click respects triangles',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const triangle=[[0,0],[100,0],[100,100]]
  const pts=structuredClone(triangle),s={buffer:{kind:'area',points:pts}}
  const map={screen:([x,y])=>[2*x,y/2],world:([x,y])=>[x/2,2*y]}
  let message
  const edit=(p,b=0)=>boundaryGesture(s,map,p,b,{inside:()=>true,update(){},notify:m=>message=m})
  assert.deepEqual(boundaryHit(pts,[100,25],map.screen),{index:3,vertex:false})
  const hold=edit([100,25])
  t.mock.timers.tick(319)
  assert.equal(pts.length,3)
  t.mock.timers.tick(1)
  assert.deepEqual(pts.at(-1),[50,50])
  assert(hold.move([80,25],[40,50]))
  assert(hold.end())
  assert.deepEqual(pts.at(-1),[40,50])
  const move=edit([80,25])
  assert(move.move([60,30],[30,60]))
  move.end(true)
  assert.deepEqual(pts.at(-1),[40,50])
  edit([80,25],2).end()
  edit([0,0],2).end()
  assert.match(message,/three corners/)
  assert.deepEqual(pts,triangle)
})

test('moving before a hold allows pan, right drag allows orbit and a short tap can still close a lot sketch',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const draft=[[0,0],[80,0],[80,80]]
  const s={blockPick:{drawing:'polygon',draft}}
  const map={screen:p=>p,world:p=>p}
  const edit=(p,b=0)=>boundaryGesture(s,map,p,b,{inside:()=>true,update(){},notify:assert.fail})
  assert.equal(edit([40,0]).move([50,0],[50,0]),false)
  assert.equal(edit([0,0],2).move([10,10],[10,10]),false)
  assert.equal(edit([0,0]).end(),false)
  t.mock.timers.tick(400)
  assert.equal(draft.length,3)
  assert.match(mapHint(s,map,[40,0],[40,0],contains),/insert/)
  edit([0,0],2).end()
  assert.equal(draft.length,2)
})

test('lot hover uses projected roofs in 3D and fitted outlines in plan view',()=>{
  const lot={displayName:'Corner shop',spanM:8,depthM:16,pinned:true,outline:[[0,0],[8,0],[8,16],[0,16]]}
  const report={lots:[lot]}
  const s={blockPick:{report,zones:[],fit:{lots:[{outline:[[0,0],[6,0],[6,16],[0,16]]}]}}}
  assert.match(mapHint(s,{},[],[2,2],contains),/Corner shop · 8 × 16 m · Pinned/)
  assert.equal(mapHint(s,{},[],[7,2],contains),undefined)
  s.orbiting=true;s.projection={pick:()=>({zi:0,i:0})}
  assert.match(mapHint(s,{},[100,100],[90,90],contains),/Pinned/)
})

test('a sketch works directly and a saved area can supply optional building preferences',()=>{
  const options={points,depth:3}
  const plan={snapshot,revision,features:[]}
  const sketch=lotZones(demo.manifest,plan,options)
  assert.equal(sketch.areaM2,576)
  assert.equal(sketch.zones[0].buildingStyle,undefined)
  const buildingStyle={character:'Shops'}
  plan.features.push({id:'a',kind:'area',name:'District',snapshot,status:'draft',points,buildingStyle})
  const saved=lotZones(demo.manifest,plan,{areaId:'a',depth:3})
  assert.deepEqual(saved.zones[0].polygon,sketch.zones[0].polygon)
  assert.deepEqual(saved.zones[0].buildingStyle,buildingStyle)
  assert.equal(lotZones(demo.manifest,plan,options).zones[0].styleSource,'District')
  assert.throws(()=>lotZones(demo.manifest,{...plan,snapshot:'other'},options),/Map changed/)
  plan.features[0].status='archived'
  assert.throws(()=>lotZones(demo.manifest,plan,{areaId:'a'}),/current area/)
  assert.equal(lotZones(demo.manifest,plan,options).zones[0].styleSource,undefined)
})

test('HTTP frontage preview is read-only and rejects stale cities and edits',async t=>{
  const original=process.env.PLANNER_DEMO
  process.env.PLANNER_DEMO='1'
  t.after(()=>{if(original===undefined)delete process.env.PLANNER_DEMO;else process.env.PLANNER_DEMO=original})
  const {makeServer}=await import('../src/server.mjs')
  const plan={snapshot,revision,features:[]}
  const server=makeServer({state:()=>plan,close(){}})
  server.listen(0,'127.0.0.1')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/api/lot-zones'
  const headers={'X-Planner':'1','Content-Type':'application/json'}
  const request=(frontageMode,extra={})=>fetch(url,{method:'POST',headers,
    body:JSON.stringify({snapshot,revision,options:{points,depth:3,frontageMode},...extra})})
  const res=await request('saved')
  assert.equal(res.status,200)
  const result=await res.json()
  assert.equal(result.gridSource,'saved-grid')
  assert.equal(result.zones.length,1)
  assert.deepEqual(result.zones[0].polygon,points)
  assert.equal(result.orientations[0].evidence,'saved-grid')
  const estimated=await (await request('estimated')).json()
  assert.equal(estimated.zones[0].evidence,'boundary')
  assert.equal((await request('saved',{snapshot:'other'})).status,409)
  assert.equal((await request('saved',{revision:6})).status,409)
  const {start,end,side,depth,polygon}=result.zones[0]
  const row=extra=>fetch(url.replace('lot-zones','block-plan'),{method:'POST',headers,
    body:JSON.stringify({snapshot,revision,options:{start,end,side,depth,polygon},...extra})})
  assert.equal((await row({revision:6})).status,409)
  assert.equal((await row({snapshot:'other'})).status,409)
  const unavailable=await row({unsquare:false})
  assert.equal(unavailable.status,400)
  assert.match((await unavailable.json()).error,/city snapshot/i)
  assert.deepEqual(plan,{snapshot,revision,features:[]})
})

test('polygon drawing preserves adjacent grid corners in a foreshortened view',()=>{
  const model={drawing:'polygon',draft:[]}
  const map={screen:([x,y])=>[x,y*.15],redraw(){}}
  let result
  const handlers=draftHandlers(model,map,{finish:pts=>{result=pts},notify:assert.fail,ready(){},inside:()=>true})
  const corners=[[0,0],[8,0],[8,8],[0,8]]
  for(const p of corners)handlers.addPoint(p)
  assert.equal(result,undefined)
  handlers.addPoint([0,0])
  assert.deepEqual(result,corners)
})

test('lasso simplification uses projected pixels but returns the original map coordinates',()=>{
  const line=[[0,0],[8,0],[16,0],[16,16],[8,8],[0,16]]
  assert.deepEqual(simplifyTrace(line,2,([x,y])=>[x*4,y*.5]),[line[0],...line.slice(2)])
  assert.deepEqual(simplifyTrace(line.slice(2),2,([x,y])=>[x,y*.1]),[line[2],line[5]])
})
