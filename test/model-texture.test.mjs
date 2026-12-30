import test from 'node:test'
import assert from 'node:assert/strict'
import {zstdCompressSync} from 'node:zlib'
import {textureReader} from '../tools/inventory/texture.mjs'
import {packModel,unpackModel} from '../src/building-model.mjs'
import {blockView} from '../src/block-view.mjs'

const key=Buffer.alloc(16,0x42)
const surface=Buffer.concat([Buffer.from('_BaseColorMap\xff','latin1'),key])
const entry={name:'sheet.VTTexture',method:0}
function fixture(){
  const page=Buffer.alloc(348480)
  for(let k=0;k<page.length;k+=16)page[k]=64
  const frame=zstdCompressSync(page)
  const h=Buffer.alloc(1450)
  h[0]=1;h[2]=255;key.copy(h,3);h[30]=108
  h.writeUInt16LE(512,23);h.writeUInt16LE(512,25)
  h.writeUInt32LE(1,1430);h.writeUInt32LE(12+frame.length,1434)
  h.writeUInt32LE(2147483647,1438);h.writeUInt32LE(page.length,1442);h.writeUInt32LE(frame.length,1446)
  return Buffer.concat([h,frame])
}
async function read(bytes,count=1){
  return textureReader(Array(count).fill({...entry,plain:bytes.length}),(_,k,n)=>bytes.subarray(k,k+n))
}
test('one exact base-color page, cropped and shared by parts in transit',async()=>{
  const lookup=await read(fixture())
  const tile=await lookup(surface)
  assert.equal(tile.length,512*512*4)
  assert.equal(await lookup(surface),tile)
  const building={name:'Cottage',lotCells:{width:1,depth:1}}
  const part={positions:Float32Array.of(-1,0,1, 2,3,1, 0,3,-1),indices:Uint32Array.of(0,1,2),uv:Float32Array.of(0,.5,1,1,0,1),tile}
  const packed=packModel({building,parts:[part,part]})
  assert.ok(packed.length<tile.length+512)
  const model=unpackModel(packed.buffer,{assetName:building.name,lotCells:building.lotCells})
  assert.deepEqual(model.parts[0].uv,part.uv)
  assert.equal(model.parts[1].tile,model.parts[0].tile)
  const lot={spanM:8,depthM:8,outline:[[0,0],[8,0],[8,8],[0,8]],center:[4,4],item:{assetRef:{assetId:'id',assetName:'Cottage'}}}
  const v=await blockView([lot],async()=>model)
  assert.equal(v.details[0].geometry.baseColor,true)
  const fitted=await blockView([lot],async()=>model,{lots:[{adjusted:true,outline:[[0,0],[8,0],[7,8],[0,8]]}]})
  assert.notEqual(v.png,fitted.png)
  assert.deepEqual(v.composition,fitted.composition)
})
test('other channels, nonunique IDs and wrong frame offsets cannot supply color',async()=>{
  const raw=fixture()
  assert.equal(await (await read(raw,2))(surface),null)
  assert.equal(await (await read(raw))(key),null)
  raw.writeUInt32LE(0xffffffff,1434)
  assert.equal(await (await read(raw))(surface),null)
})
test('area textures use one 128px page per material and preserve identity checks',async()=>{
  const raw=fixture()
  const lookup=await textureReader([{...entry,plain:raw.length}],(_,k,n)=>raw.subarray(k,k+n),null,'area')
  const tile=await lookup(surface)
  assert.equal(tile.length,128*128*4)
  const building={name:'Row',lotCells:{width:2,depth:3}}
  const part={positions:Float32Array.of(0,0,0, 2,1,1, 1,4,2),indices:Uint32Array.of(0,1,2),uv:Float32Array.of(0,0,1,0,1,1),tile}
  const packed=packModel({building,parts:[part,part]})
  assert.ok(packed.byteLength<tile.byteLength+512)
  const model=unpackModel(packed.buffer,{assetName:building.name,lotCells:building.lotCells})
  assert.deepEqual(model.parts[0].tile,tile)
  assert.equal(model.parts[0].tile,model.parts[1].tile)
  assert.equal(unpackModel(packed.buffer,{assetName:'Other',lotCells:building.lotCells}),null)
  assert.throws(()=>packModel({building,parts:[part,{...part,tile:new Uint8Array(512*512*4)}]}))
})
