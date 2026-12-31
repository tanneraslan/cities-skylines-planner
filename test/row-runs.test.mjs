import test from 'node:test'
import assert from 'node:assert/strict'
import {planBlock} from '../src/block-plan.mjs'
import {facetsFor} from '../src/asset-tags.mjs'

const raster={height:2,width:2,scale:1}
const city={id:'test',bounds:{minX:-400,maxX:400,minZ:-400,maxZ:400},terrain:raster,water:raster,
  heights:[0,0,0,0],depths:[0,0,0,0],network:[],places:[]}
const plan={snapshot:city.id,revision:1,features:[]}
function asset(n,width=1,zoneName='NA Residential Medium Row'){
  const a={name:'Home '+n,role:'spawnable',zoneName,lotCells:{width,depth:3}}
  return {...a,packageId:'cs2:game',packageName:'Vanilla',version:'1',assetId:'cs2:game:'+String(n).padStart(24,'0'),facets:facetsFor({id:'cs2:game'},a)}
}
const row=asset(1),wide=asset(2,2),cottage=asset(3,1,'NA Residential Low')
const street=(length,matches=[row],options={},places=[])=>planBlock({...city,places},plan,
  {start:[0,0],end:[length,0],side:'right',depth:3,...options},matches)

test('an automatic row needs a neighbor, even if a single wide townhouse fits exactly',()=>{
  const gap=street(8)
  assert.equal(gap.lots.length,0)
  assert.match(gap.warnings.join(' '),/two neighboring/)
  assert.equal(street(16,[wide,row]).lots.length,2)
  assert.equal(street(17,[row],{spacingM:1}).lots.length,2)
  assert.equal(street(8,[row,cottage]).lots[0].assetId,cottage.assetId)
})
test('a building across an occupied lot cannot complete a row',()=>{
  const place={pos:[12,180,-12],rotation:[0,0,0,1],lot:[1,3],kind:'building'}
  const r=street(40,[row],{},[place])
  assert.deepEqual(r.lots.map(l=>l.offsetM),[16,24,32])
})
test('adjacent row homes favor a common depth over alternating tiny and deep variants',()=>{
  const homes=[1,2,3,4,5,6].map(i=>({...asset(i),lotCells:{width:1,depth:i<=3?5:2}}))
  for(const variant of [0,1,5,42]){
    const r=street(48,homes,{depth:5,variant})
    assert.equal(r.gapM,0)
    assert.ok(r.lots.every(l=>l.depthM===40))
  }
  const pinned=[{offsetM:16,assetId:homes[4].assetId}]
  assert.equal(street(48,homes,{depth:5,pinned}).lots[2].depthM,16)
})
test('player-specified single lots and pins are preserved',()=>{
  assert.equal(street(8,[row],{maxCount:1}).lots.length,1)
  const pinned=[{assetId:row.assetId,version:'1',offsetM:0}]
  assert.equal(street(8,[row],{pinned}).lots[0].pinned,true)
})
