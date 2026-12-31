import test from 'node:test'
import assert from 'node:assert/strict'
import {buildingBatches} from '../web/renderer.mjs'

const entry=(index,parts=1,bytes=128*128*4)=>({
  zi:Math.floor(index/12),i:index%12,base:120,
  lot:{assetId:'house-'+index,center:[index*16,0],spanM:16,depthM:24,
    outline:[[0,0],[16,0],[16,24],[0,24]]},
  model:{info:{triangles:300},parts:Array.from({length:parts},()=>({tile:{byteLength:bytes}}))}
})
function build(entries){
  const tiles=new Set()
  for(const e of entries)for(const {tile} of e.model?.parts??[])if(tile)tiles.add(tile)
  return {tiles:[...tiles],surfaces:entries.map(e=>e.model?{id:e.lot.assetId}:undefined),
    textured:entries.filter(e=>e.model?.parts.some(p=>p.tile)).length}
}
function fixture(maxLayers){
  const released=[]
  const gpu=buildingBatches({upload:mesh=>({pages:mesh.tiles.length}),release:m=>released.push(m),maxLayers})
  return {gpu,released}
}
test('384 distinct textures load across streets and changing one lot keeps the other 63 draws intact',()=>{
  const list=Array.from({length:384},(_,i)=>entry(i))
  const {gpu,released}=fixture()
  assert.deepEqual(gpu.sync(list,build),{rebuilt:64,textured:384,batches:64})
  const before=gpu.resources
  assert.equal(before.reduce((n,b)=>n+b.pages,0),384)
  const fresh=list.map(e=>({...e,lot:{...e.lot,selected:true,pinned:true}}))
  assert.equal(gpu.sync(fresh,build).rebuilt,0)
  assert.equal(fresh[257].surface,list[257].surface)
  fresh[257]=entry(257)
  fresh[257].lot.assetId='new facade'
  assert.equal(gpu.sync(fresh,build).rebuilt,1)
  assert.equal(fresh[257].surface.id,'new facade')
  assert.equal(gpu.resources.filter((b,i)=>b===before[i]).length,63)
  assert.deepEqual(released,[before[42]])
  gpu.clear()
  gpu.clear()
  assert.equal(gpu.resources.length,0)
  assert.equal(new Set(released).size,65)
  assert.equal(released.length,65)
})
test('chunking splits at street, array capacity, detail and triangle boundaries',()=>{
  const {gpu}=fixture(4)
  const list=[entry(0,3),entry(1,2),entry(2,1),entry(3,1,512*512*4),entry(4),entry(5),entry(12)]
  list[4].model.info.triangles=80000
  assert.deepEqual(gpu.sync(list,build),{batches:6,rebuilt:6,textured:7})
  assert.deepEqual(gpu.resources.map(g=>g.pages),[3,3,1,1,1,1])
  assert.throws(()=>gpu.sync([entry(0,5)],build),/capacity/)
  gpu.clear()
})
test('repeated wings and neighbors spend one layer per shared page, but still spend their triangles',()=>{
  const {gpu}=fixture(2)
  const shared=entry(0,2).model
  shared.parts.push(shared.parts[0])
  const list=Array.from({length:6},(_,i)=>({...entry(i),model:shared}))
  assert.deepEqual(gpu.sync(list,build),{batches:1,rebuilt:1,textured:6})
  assert.equal(gpu.resources[0].pages,2)
  assert.deepEqual(list.map(e=>e.surface.id),list.map(e=>e.lot.assetId))
  list[2].model={...shared,info:{triangles:65400}}
  gpu.sync(list,build)
  assert.deepEqual(gpu.resources.map(r=>r.pages),[2,2,2])
  // Same size and appearance do not prove identity.
  list[2].model=entry(2,1).model
  gpu.sync(list,build)
  assert.deepEqual(gpu.resources.map(r=>r.pages),[2,1,2])
})
test('inspecting a facade or filling a missing slot leaves neighboring groups and picks intact',()=>{
  const {gpu,released}=fixture()
  const list=Array.from({length:12},(_,i)=>entry(i))
  gpu.sync(list,build)
  const [first,second]=gpu.resources
  const pick=list[8].surface
  const detail=list.map(e=>({...e,surface:undefined}))
  detail[1]=entry(1,1,512*512*4)
  assert.deepEqual(gpu.sync(detail,build),{batches:4,rebuilt:3,textured:12})
  assert.deepEqual(released,[first])
  assert.equal(gpu.resources.at(-1),second)
  assert.equal(detail[8].surface,pick)
  assert.equal(gpu.sync(list.slice(1),build).rebuilt,1)
  assert.equal(gpu.sync(list,build).rebuilt,1)
  assert.equal(gpu.resources[1],second)
  assert.equal(released.includes(second),false)
  gpu.clear()
  assert.equal(released.length,new Set(released).size)
})
test('a later texture mismatch retires partial groups without exposing a released draw or stale picks',()=>{
  const {gpu,released}=fixture()
  const list=[entry(0),entry(12)]
  gpu.sync(list,build)
  list[0].base++
  list[1].model=entry(12,2).model
  list[1].model.parts[0].tile.byteLength=512*512*4
  assert.throws(()=>gpu.sync(list,build),/texture dimensions/)
  assert.equal(gpu.resources.length,0)
  assert.ok(list.every(e=>!e.surface))
  assert.equal(released.length,3)
  assert.equal(new Set(released).size,3)
  list[1].model=entry(12).model
  assert.equal(gpu.sync(list,build).rebuilt,2)
  assert.equal(list[1].surface.id,'house-12')
})
test('late geometry, fitted outlines, elevations and disappearing rows update picks and retire resources',()=>{
  const {gpu,released}=fixture()
  const list=[entry(0),entry(1),entry(12)]
  list[0].model=undefined
  assert.equal(gpu.sync(list,build).textured,2)
  assert.equal(list[0].surface,undefined)
  list[0].model=entry(0).model
  assert.equal(gpu.sync(list,build).rebuilt,1)
  assert.ok(list[0].surface)
  list[0].fit={adjusted:true,outline:structuredClone(list[0].lot.outline)}
  assert.equal(gpu.sync(list,build).rebuilt,1)
  list[0].fit.outline[0][1]=1
  assert.equal(gpu.sync(list,build).rebuilt,1)
  list[1].base+=1
  assert.equal(gpu.sync(list,build).rebuilt,1)
  list.pop()
  assert.deepEqual(gpu.sync(list,build),{batches:1,rebuilt:0,textured:2})
  assert.equal(released.length,5)
  gpu.sync([],build)
  assert.equal(released.length,6)
})
