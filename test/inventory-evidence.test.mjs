import test from 'node:test'
import assert from 'node:assert/strict'
import { evidenceIndex } from '../tools/inventory/evidence.mjs'

const asset={name:'Shed',type:'BuildingPrefab',lotCells:{width:4,depth:3}}
const track={name:'Siding',type:'TrackPrefab'}
const registry=[{...asset,originGroup:1},{...track,originGroup:1}]
const building={kind:'building',prefabType:asset.type,prefab:asset.name,originGroup:1,lot:[4,3]}

function assess(prefabs,places,otherPackage=[]) {
  const index=evidenceIndex(prefabs,places)
  index.collect('one',[asset,track])
  index.collect('two',otherPackage)
  index.finish()
  return index.assess('one',asset)
}

test('counts exact mapped building identities only, with declared width and depth in order',()=>{
  const r=assess(registry,[building,building,{...building,kind:'connection'},{...building,kind:'stop'},
    {...building,prefabType:'TrackPrefab'},{...building,prefab:'shed'}])
  assert.deepEqual(r,{status:'group-supported',supportingNames:1,placedCount:2,lotMatch:'same'})
  const different=assess(registry,[{...building,lot:[3,4]}])
  assert.equal(different.lotMatch,'different')
  assert.equal(different.status,'conflicting')
  assert.equal(assess(registry,[building,{...building,lot:[4,4]}]).status,'conflicting')
  assert.equal(assess(registry,[{...building,originGroup:2}]).placedCount,null)
})

test('old or absent snapshot fields never produce invented placement or origin evidence',()=>{
  assert.equal(assess(undefined,[]).status,'unavailable')
  assert.equal(assess([],[]).status,'not-referenced')
  assert.deepEqual(assess([asset,track],undefined),{status:'name-only',supportingNames:0,placedCount:null,lotMatch:'unknown'})
  assert.equal(assess(registry,[]).placedCount,0)
  assert.equal(assess([{...asset,originGroup:null},{...track,originGroup:null}],[]).supportingNames,0)
  assert.equal(assess([{...asset,originGroup:20},{...track,originGroup:20}],[]).status,'group-supported')
})

test('reports repeated names, split origins and conflicting ownership conservatively',()=>{
  assert.equal(assess([...registry,registry[0]],[building]).status,'ambiguous')
  assert.equal(assess(registry,[building],[asset]).status,'ambiguous')
  assert.equal(assess(registry,[building],[track]).status,'name-only')
  assert.equal(assess([registry[0],{...track,originGroup:2}],[building]).status,'conflicting')
  const other={type:'TrackPrefab',name:'Other siding',originGroup:1}
  assert.equal(assess([...registry,other],[building],[other]).status,'conflicting')
  assert.throws(()=>evidenceIndex({length:500001}),/bounds/)
})
