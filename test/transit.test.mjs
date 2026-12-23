import test from 'node:test'
import assert from 'node:assert/strict'
import {makeLine,fromWaypoints,lotOutline,stopGroups,showLine,stopPoints,placesFor} from '../src/transit.mjs'
import {mutate} from '../src/plan.mjs'
const city={id:'saved',cityName:'Fixture',bounds:{minX:-1024,maxX:1024,minZ:-1024,maxZ:1024}}
const example=makeLine('bus','B1','Bridge',[[0,-30],[90,-40],[100,80]],[[0,'Station'],[2,'School']])
test('a player and agent can plan a transit line with bend-only vertices',()=>{
  const draft=mutate(city,[],{op:'create',...example}).features[0]
  assert.equal(draft.status,'draft')
  const proposal=mutate(city,[draft],{op:'propose',sourceId:draft.id,kind:'transit',name:'North spur',reason:'Improve access'},'agent')
  const accepted=mutate(city,proposal.features,{op:'accept',id:proposal.focus}).features
  assert.deepEqual(accepted.map(f=>f.status),['archived','accepted'])
  assert.deepEqual(stopPoints(accepted[1]).map(v=>v.point),[[0,-30],[100,80]])
  const incoming=mutate(city,[],{op:'import',document:{format:'city-plan/1',city:city.cityName,features:accepted}})
  assert.deepEqual(incoming.features[1].transport,example.transport)
})
test('reject misordered, missing and out-of-bounds stops and invalid colors',()=>{
  const create=transport=>mutate(city,[],{...example,op:'create',transport})
  for(const ix of [[2,1],[0,4],[0,0],[1]])assert.throws(()=>create({...example.transport,stops:ix.map(index=>({index,name:'Stop'}))}))
  assert.throws(()=>create({...example.transport,color:'url(foo)'}))
  assert.throws(()=>create(undefined))
  assert.throws(()=>mutate(city,[],{op:'create',kind:'area',transport:example.transport,points:example.points,name:'bad'}))
})
test('saved observations respect Z, route order, unlinked bends and cargo filters',()=>{
  const places=[{kind:'stop',prefab:'West',pos:[-4,1,10]},{kind:'stop',prefab:'Lake',pos:[10,2,30]}]
  const [line]=fromWaypoints([{id:'test',cargo:true,type:'ship',color:'#444444',number:3,waypoints:[
    {pos:places[0].pos,place:0},{pos:[3,1,20],place:null},{pos:places[1].pos,place:1}
  ]}],places)
  assert.equal(line.approximate,true)
  assert.deepEqual(line.points,[[-4,-10],[3,-20],[10,-30]])
  assert.deepEqual(line.transport.stops,[{index:0,name:'West'},{index:2,name:'Lake'}])
  assert.equal(placesFor({places})[0].service,'transit')
  const layers={lines:true,cargo:false}
  assert.equal(showLine({layers},line),false)
  layers.cargo=true
  assert.equal(showLine({layers},line),true)
  layers.type_ship=false
  assert.equal(showLine({layers},line),false)
})
test('complete paths follow saved lane curves and stops retain their independent boarding positions',()=>{
  const outward=[0,100,0,30,100,40,60,100,40,100,100,0]
  const inward=[100,100,0,60,100,-40,30,100,-40,0,100,0]
  const line={id:'loop',type:'tram',waypoints:[{pos:[0,100,10],place:0},{pos:[100,100,10],place:1}],
    path:[{from:0,to:1,cubics:[outward]},{from:1,to:0,cubics:[inward]}]}
  const [f]=fromWaypoints([line],[{prefab:'A'},{prefab:'B'}])
  assert.equal(f.approximate,false)
  assert.equal(f.curves[0][1][1],-40)
  assert.ok(f.curveLength>200)
  assert.deepEqual(stopPoints(f).map(s=>s.point),[[0,-10],[100,-10]])
  inward[0]=120
  assert.equal(fromWaypoints([line],[])[0].approximate,true)
})

test('merging nearby symbols on screen does not collapse the stops themselves',()=>{
  const a=stopPoints(example)[0],b={...a,line:{...example,id:'other'},point:[10,-30]}
  const close=stopGroups([a,b],p=>p,14)
  assert.equal(close[0].lines.size,2)
  assert.equal(stopGroups([a,b],p=>p.map(x=>x*2),14).length,2)
  assert.deepEqual(b.point,[10,-30])
})
test('oriented lot corners use eight metre cells and the saved rotation',()=>{
  const place={kind:'building',lot:[2,4],pos:[30,10,65],rotation:[0,0,0,1]}
  assert.deepEqual(lotOutline(place)[0],[22,-49])
  const q=Math.SQRT1_2
  const [[x,y]]=lotOutline({...place,rotation:[0,q,0,q]})
  assert.ok(Math.abs(x-14)<1e-8&&Math.abs(y+73)<1e-8)
  assert.equal(lotOutline({...place,lot:null}),null)
})
