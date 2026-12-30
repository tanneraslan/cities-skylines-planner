import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {demo} from '../src/base.mjs'
import {lotZones} from '../src/lot-zones.mjs'
import {draftHandlers,simplifyTrace} from '../web/lot-drawing.mjs'

const points=[[-912,788],[-888,788],[-888,812],[-912,812]]
const snapshot=demo.manifest.id,revision=7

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
