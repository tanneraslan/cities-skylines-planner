import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveObjectURL} from 'node:buffer'
import {previewCache} from '../web/art.mjs'
import {memberRef,nearestLotGap} from '../src/asset-pin.mjs'

test('lot gap measures the nearest edge, including diagonal corners and legal party walls',()=>{
  const pin=(x,y,depth=1)=>({points:[[x,y]],assetRef:{lotCells:{width:1,depth}}})
  const long=pin(0,0,4),short=pin(11,3)
  const gap=nearestLotGap(long,[pin(-20,0),short])
  assert.equal(gap.other,short)
  assert.equal(gap.gapM,3)
  assert.equal(gap.from[0],4)
  assert.equal(gap.to[0],7)
  assert.equal(nearestLotGap(short,[long]).gapM,3)
  assert.equal(nearestLotGap(long,[pin(8,0)]).gapM,0)
  assert.equal(nearestLotGap(long,[pin(7.9,0)]).overlap,true)
  const diamond=pin(12,0),r=Math.sqrt(32)
  diamond.assetRef.frontageOffsetM=[[0,-r],[r,0]]
  assert(Math.abs(nearestLotGap(diamond,[long]).gapM-(8-r))<1e-6)
  assert.equal(nearestLotGap(long,[long,{...short,status:'archived'}]),undefined)
})

test('catalog and site presets retain the same member ID, dimensions and package version',()=>{
  const pkg={id:'pdx_mods:2',name:'Collection',version:'2'}
  const a={name:'Mill',id:pkg.id+':'+'a'.repeat(24),lotCells:{width:2,depth:3}}
  const member={assetId:a.id,name:a.name,packageId:pkg.id,version:pkg.version,packageName:pkg.name,lotCells:a.lotCells}
  assert.deepEqual(memberRef(a,pkg),memberRef(member))
  const frontageOffsetM=[[-8,12],[8,12]]
  assert.deepEqual(memberRef({...member,frontageOffsetM}).frontageOffsetM,frontageOffsetM)
})

test('artwork shares only verified covers within a version and evicts object URLs',async()=>{
  const a={packageId:'pdx_mods:42',version:'1',assetId:'A'}
  const b={...a,assetId:'B'}
  const calls=[]
  const cache=previewCache(async path=>{
    calls.push(path)
    if(path.startsWith('cover?')||path.endsWith('=C'))return new Blob(['pixel'],{type:'image/png'})
    return {source:path.includes('version=2')?'unavailable':'cover'}
  },3)
  const [one,two,again]=await Promise.all([a,b,a].map(cache.resolve))
  assert.equal(calls.length,3)
  assert.equal(one.label,'Package cover')
  assert.deepEqual(one,two)
  assert.deepEqual(one,again)
  const c=await cache.resolve({...a,assetId:'C'})
  assert.equal(c.label,'Building preview')
  assert.notEqual(c.url,one.url)
  assert.equal(await cache.resolve({...a,version:'2'}),null)
  assert.ok(resolveObjectURL(one.url))
  await cache.resolve({...b,version:'2'})
  assert.equal(resolveObjectURL(one.url),undefined)
  cache.clear()
  assert.equal(resolveObjectURL(c.url),undefined)
  const pending=cache.resolve(a)
  cache.clear()
  assert.equal(await pending,null)
})

test('a stale queued thumbnail is cancelled before reading the catalog',async()=>{
  let reads=0
  const cache=previewCache(async()=>{reads++;return {source:'cover'}})
  const pending=cache.resolve({packageId:'pdx_mods:3',version:'1',assetId:'A'})
  cache.clear()
  assert.equal(await pending,null)
  assert.equal(reads,0)
})
