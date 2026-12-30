import test from 'node:test'
import assert from 'node:assert/strict'
import {modelInfo,packModel,unpackModel,roofMask,lotTransform} from '../src/building-model.mjs'
import {blockView} from '../src/block-view.mjs'

const ref={assetName:'Courtyard',lotCells:{width:2,depth:2},assetId:'demo'}
const model={building:{name:ref.assetName,lotCells:ref.lotCells},parts:[{
  positions:new Float32Array([-8,9,8, 8,9,8, 8,9,0, 0,9,0, 0,9,-8, -8,9,-8]),
  indices:new Uint32Array([0,1,2, 0,2,3, 0,3,4, 0,4,5])
}]}
const lot={outline:[[2,2],[18,2],[18,18],[2,18]],spanM:16,depthM:16,center:[10,10],item:{assetRef:ref}}

test('an L plan keeps the missing corner and measures projected cover separately from its span',()=>{
  const data=packModel(model).buffer
  const read=unpackModel(data,ref)
  assert.equal(unpackModel(data,{...ref,assetName:'Another'}),null)
  assert.deepEqual(read.info,{heightM:9,widthM:16,depthM:16,frontGapM:0,rearGapM:0,triangles:4,overhangM:0})
  const {mask,n,percent}=roofMask(read)
  assert.equal(percent,75)
  assert.equal(mask[0],1);assert.equal(mask[n*n-1],0)
  const extended=structuredClone(read)
  extended.parts[0].positions[0]=-9.25
  assert.equal(modelInfo(extended).overhangM,1.3)
})

test('proposed front follows a rotated lot without resizing or mirroring',()=>{
  const turn=lotTransform({...lot,outline:[[18,2],[18,18],[2,18],[2,2]]},30)
  assert.deepEqual(turn([-8,3,8],0),[18,2,33])
  assert.deepEqual(turn([3,1,-4],0),[6,13,31])
})

test('MCP picture reports street order, leaves unknown models open and contains no mesh arrays',async()=>{
  const missing={...lot,center:[26,10],item:{assetRef:{...ref,assetId:'missing'}}}
  const result=await blockView([lot,missing],async r=>r===ref?model:null)
  assert.deepEqual(result.details.map(d=>d.lot),[2,1])
  assert.equal(result.details[0].geometry,null)
  assert.equal(result.details[1].geometry.projectedLotPercent,75)
  assert.ok(!JSON.stringify(result.details).includes('positions'))
  assert.equal(Buffer.from(result.png,'base64').subarray(1,4).toString(),'PNG')
})

test('preview responses bind to the exact asset version and omit unrelated metadata',()=>{
  const source={...ref,packageId:'demo-pack',version:'7',path:'private-entry'}
  const data=packModel({...model,building:{...model.building,lotCells:{...ref.lotCells,path:source.path}}},source).buffer
  assert.equal(Buffer.from(data).includes(source.path),false)
  assert.equal(unpackModel(data,source).info.triangles,4)
  for(const change of [{version:'8'},{packageId:'other'},{assetId:'other'},{lotCells:{width:1,depth:2}}])
    assert.equal(unpackModel(data,{...source,...change}),null)
})

test('incomplete or corrupt buffers fall back without losing the rest of the block',()=>{
  const data=packModel(model).buffer
  const header=new DataView(data).getUint32(0,true),start=4+Math.ceil(header/4)*4
  for(const n of [0,3,4,start-1,data.byteLength-1])assert.equal(unpackModel(data.slice(0,n),ref),null)
  for(const [pos,v] of [[0,0xffffffff],[4,0],[start,0x7fc00000],[data.byteLength-4,999]]){
    const changed=data.slice(0)
    new DataView(changed).setUint32(pos,v,true)
    assert.equal(unpackModel(changed,ref),null)
  }
  const extra=new Uint8Array(data.byteLength+4)
  extra.set(new Uint8Array(data))
  assert.equal(unpackModel(extra.buffer,ref),null)
  const badTile=Buffer.from(data.slice(0))
  const at=badTile.indexOf('-1]')
  assert.ok(at>0)
  badTile.write(' 0]',at)
  assert.equal(unpackModel(badTile.buffer,ref),null)
})

test('area and full textures sample the same swatch across wrap boundaries',async()=>{
  async function picture(size,u){
    const tile=new Uint8Array(size*size*4)
    for(let y=size/2;y<size;y++)for(let x=size/2;x<size;x++)tile[(y*size+x)*4]=255
    const uv=Float32Array.from({length:12},(_,i)=>i%2?1.75:u)
    const part={...model.parts[0],uv,tile}
    const data=packModel({...model,parts:[part]}).buffer
    return (await blockView([lot],async()=>unpackModel(data,ref))).png
  }
  const area=await picture(128,-.25)
  assert.ok(area===await picture(512,.75))
  assert.ok(area!==await picture(128,.25))
})

test('two revisions of one building are measured independently in the same row',async()=>{
  const other={...lot,center:[26,10],outline:lot.outline.map(([x,y])=>[x+16,y]),
    item:{assetRef:{...ref,version:2}}}
  const read=async r=>r.version===2?null:model
  const result=await blockView([lot,other],read)
  assert.deepEqual(result.details.map(d=>d.geometry?.heightM??null),[null,9])
  assert.deepEqual(result.composition.lots.map(d=>d.heightM),[9,null])
})

test('the fitted parcel remains legible when its mesh is unavailable, including after rotation',async()=>{
  const outline=[[2,2],[18,2],[16,18],[2,18]]
  const fit=outline=>({lots:[{adjusted:true,outline}]})
  const read=async()=>null
  const original=await blockView([lot],read)
  const adjusted=await blockView([lot],read,fit(outline))
  assert.ok(original.png!==adjusted.png)
  const rotate=([x,y])=>[20-y,x]
  const rotated=await blockView([{...lot,outline:lot.outline.map(rotate)}],read,fit(outline.map(rotate)))
  assert.ok(rotated.png===adjusted.png)
  assert.equal(rotated.details[0].geometry,null)
})
