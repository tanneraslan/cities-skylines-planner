import test from 'node:test'
import assert from 'node:assert/strict'
import {siteCheck} from '../src/site-check.mjs'
const line=(kind,p,q)=>({kind,pts:[0,1/3,2/3,1].flatMap(t=>[p[0]*(1-t)+q[0]*t,42,-p[1]*(1-t)-q[1]*t])})
const grid={width:2,height:2,scale:1}
const city=(...network)=>({id:'demo',network,terrain:grid,water:grid,heights:[10,20,10,20],depths:[0,0,0,0],
  bounds:{minX:-100,minZ:-100,maxX:100,maxZ:100}})
const rectangle={kind:'area',points:[[-122,12],[122,12],[122,76],[-122,76]]}
const warehouse={kind:'pin',points:[[0,0]],assetRef:{lotCells:{width:4,depth:5},
  frontageOffsetM:[[-16,-20],[16,-20]]}}

test('W3-like reserve counts interior centerline length only, excluding edge and corner contacts',()=>{
  const c=city(line('rails',[-140,40],[7,40]),line('rails',[7,40],[144,40]),
    line('roads',[-123,12],[123,12]),line('roads',[-122,76],[-200,90]))
  const r=siteCheck(c,rectangle)
  assert.equal(r.railsM,244)
  assert.equal(r.roadsM,0)
  assert.equal(r.planarOnly,true)
  assert.equal(r.terrain.unknown,true)
  assert.deepEqual(r.overlaps.map(o=>o.segmentId),['base-0','base-1'])
  assert.equal(Math.round(r.overlaps[0].paths[0][0][0]),-122)
})
test('Rosemere-like two-cell move brings the street inside while retaining frontage',()=>{
  const c=city(line('roads',[-40,-32],[40,-32]))
  const r=siteCheck(c,warehouse)
  assert.equal(r.roadsM,0)
  assert.equal(r.frontage.distanceM,12)
  assert.ok(r.terrain.relief>0)
  const moved=siteCheck(c,{...warehouse,points:[[0,-16]]})
  assert.equal(moved.roadsM,32)
  assert.equal(moved.frontage.distanceM,null)
  assert.deepEqual(warehouse.points,[[0,0]])
})
test('concave outline clips the same road into two paths and excludes the notch',()=>{
  const c=city(line('roads',[-10,10],[40,10]))
  const r=siteCheck(c,{kind:'area',points:[[0,0],[10,0],[10,20],[20,20],[20,0],[30,0],[30,30],[0,30],[0,0]]})
  assert.equal(r.roadsM,20)
  assert.equal(r.overlaps[0].paths.length,2)
})
test('a curved rail can enter with both endpoints outside; invalid lots do not pass',()=>{
  const c=city({kind:'rails',pts:[-40,180,-40,-10,180,20,10,180,20,40,180,-40]})
  assert.ok(siteCheck(c,warehouse).railsM>32)
  assert.equal(siteCheck(c,{kind:'pin',points:[[0,0]]}),null)
  assert.equal(siteCheck(c,{kind:'area',points:[[0,0],[8,8],[0,8],[8,0]]}).unknown,true)
})
