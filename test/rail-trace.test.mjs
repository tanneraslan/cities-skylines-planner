import test from 'node:test'
import assert from 'node:assert/strict'
import {traceRail} from '../src/rail-trace.mjs'
import {lineCubics} from '../src/spatial.mjs'

function edge(a,b,nodes,height=0){
  return {kind:'rails',nodes,pts:lineCubics([a,b])[0].flatMap(([x,y])=>[x,height,-y])}
}
const start=edge([0,0],[10,0],[1,2]),end=edge([30,10],[30,0],[5,4])
const query=(network,from=0,to=1)=>traceRail({id:'v1',network},{fromId:'base-'+from,toId:'base-'+to,snapshot:'v1'})

test('shortest path chooses distance over segment count and handles reversed track',()=>{
  const network=[start,end,edge([20,0],[10,0],[3,2]),edge([20,0],[30,0],[3,4]),
    {...edge([10,0],[30,0],[2,4]),pts:[10,0,0,15,0,50,25,0,50,30,0,0]}]
  const r=query(network)
  assert.equal(r.connected,true)
  assert.deepEqual(r.path.map(s=>[s.id,s.reverse]),[['base-0',false],['base-2',true],['base-3',false],['base-1',true]])
  assert.equal(r.length,40)
  assert.equal(r.junctionCount,2)
  assert.equal(r.fallbackCount,0)
  assert.equal(r.largestTurn.deflection,90)
  assert.deepEqual(query(network,1,0).path.map(s=>s.id),r.path.map(s=>s.id).reverse())
  assert.equal(query(network,0,0).length,10)
})

test('shared IDs override offsets and unconnected geometry cannot invent a saved switch',()=>{
  const offset=edge([15,0],[40,0],[2,9])
  assert.equal(query([start,offset]).connected,true)
  assert.equal(query([start,edge([10,0],[20,0],[8,9])]).connected,false)
  assert.equal(query([start,edge([5,0],[5,30],[6,7])]).connected,false)
  assert.equal(query([{...start,nodes:[]},edge([10,0],[20,0],[],5)]).connected,false)
  assert.equal(query([{...start,nodes:[]},edge([10,0],[20,0],[])]).fallbackCount,1)
})

test('a trace is bound to a save, rejects roads, and supports inspecting one rail',()=>{
  const network=[start,{...end,kind:'roads'}]
  const city={id:'v1',network}
  assert.throws(()=>traceRail(city,{snapshot:'v0',fromId:'base-0'}),/changed/)
  assert.throws(()=>query(network),/railway/)
  const report=traceRail(city,{snapshot:'v1',fromId:'base-0'})
  assert.equal(report.path,undefined)
  assert.deepEqual(report.connections.map(c=>c.status),['open','open'])
})

test('connected cycles and zero length links terminate without duplicate geometry',()=>{
  const network=[start,end,edge([10,0],[10,0],[2,3]),edge([10,0],[30,0],[3,4]),edge([10,0],[0,0],[3,1])]
  const r=query(network)
  assert.equal(r.connected,true)
  assert.equal(r.length,40)
  assert.equal(new Set(r.path.map(s=>s.id)).size,r.path.length)
})

test('saved grades come from the rail deck and never from offsets between two segments',()=>{
  const ramp={...start,pts:start.pts.map((v,i)=>i%3===1?100+Math.floor(i/3)*.1:v)}
  const level=edge([18,0],[40,0],[2,9],220)
  const result=query([ramp,level])
  assert.ok(Math.abs(result.steepest.grade-3)<1e-6)
  assert.equal(result.steepest.id,'base-0')
  assert.equal(result.tightest,null)
  assert.equal(result.unknownGrades,0)
  assert.equal(result.path[1].maxGrade,0)
})
