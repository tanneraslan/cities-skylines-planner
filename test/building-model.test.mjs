import test from 'node:test'
import assert from 'node:assert/strict'
import {modelInfo,modelFaces,packModel,unpackModel,roofMask,lotTransform} from '../src/building-model.mjs'
import {blockView} from '../src/block-view.mjs'
import {vanillaTiles} from '../tools/inventory/vanilla-model.mjs'

const ref={assetName:'Courtyard',lotCells:{width:2,depth:2},assetId:'demo'}
const model={building:{name:ref.assetName,lotCells:ref.lotCells},parts:[{
  positions:new Float32Array([-8,9,8, 8,9,8, 8,9,0, 0,9,0, 0,9,-8, -8,9,-8]),
  indices:new Uint32Array([0,1,2, 0,2,3, 0,3,4, 0,4,5])
}]}
const lot={outline:[[2,2],[18,2],[18,18],[2,18]],spanM:16,depthM:16,center:[10,10],item:{assetRef:ref}}

test('shared vanilla pages retain the exact surface and survive earlier missing materials',async()=>{
  const [brick,roof,trim,missing]=['1','2','3','4'].map(c=>c.repeat(32))
  const page=new Uint8Array(128*128*4)
  const files={
    'VT.cok':{colors:new Map([[brick,{}],[trim,{}]])},
    'VT_OldTown.cok':{colors:new Map([[roof,{}]])}
  }
  const loaded=[],reads=[]
  const tile=vanillaTiles(async file=>{loaded.push(file);return files[file]},'area',async(index,key,detail)=>{
    reads.push([index===files['VT.cok']?'base':'old',key,detail])
    return page
  })
  assert.equal(await tile(1,missing),null)
  assert.equal(await tile(1,'5'.repeat(32)),null)
  assert.equal(await tile(1,brick),page)
  assert.equal(await tile(0,brick),page)
  assert.equal(await tile(0,roof),page)
  assert.equal(await tile(0,trim),null)
  assert.deepEqual(reads,[['base',brick,'area'],['old',roof,'area']])
  assert.deepEqual(loaded,['VT_OldTown.cok','VT.cok'])
  const part={...model.parts[0],tile:await tile(1,brick),uv:new Float32Array(12)}
  const read=unpackModel(packModel({...model,parts:[part]}).buffer,ref)
  assert.equal(read.parts[0].tile.length,page.length)
  assert.equal(roofMask(read).percent,75)
})

test('paired vanilla materials take priority and ambiguous or broken pages never redirect',async()=>{
  const [same,duplicate,broken]=['a','b','c'].map(c=>c.repeat(32))
  const primary={colors:new Map([[same,{}],[duplicate,null],[broken,{}]])}
  const other={colors:new Map([[same,{}],[duplicate,{}],[broken,{}]])}
  const loaded=[]
  const tile=vanillaTiles(async file=>{loaded.push(file);return file==='VT.cok'?primary:other},'full',
    async index=>index)
  assert.equal(await tile(0,duplicate),null)
  assert.equal(await tile(0,same),primary)
  assert.deepEqual(loaded,['VT.cok'])
  assert.equal(await tile(1,same),other)
  const empty=vanillaTiles(async file=>file==='VT.cok'?{colors:new Map()}:other,'area',async index=>index)
  assert.equal(await empty(0,same),null)
  const fail=vanillaTiles(async file=>file==='VT.cok'?primary:other,'area',async index=>{
    if(index===primary)throw Error('Corrupt page')
    return other
  })
  await assert.rejects(fail(0,broken),/Corrupt page/)
  await assert.rejects(fail(0,same),/Corrupt page/)
  assert.equal(await fail(1,same),null)
})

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

test('a sloping foundation only contributes its above-grade section to the projected roof',async()=>{
  // The full rectangle spans the lot. Its first half is below the 10 cm
  // projection plane. Both triangulations cross that plane.
  const positions=Float32Array.of(-8,-.9,8, 8,-.9,8, 8,1.1,-8, -8,1.1,-8)
  const rearWing={positions:Float32Array.of(-8,9,-8,8,9,-8,8,9,-4,-8,9,-4),indices:Uint32Array.of(0,1,2,0,2,3)}
  const roof=indices=>({...model,parts:[{positions,indices:Uint32Array.from(indices)},rearWing]})
  const slope=roof([0,1,2,0,2,3])
  const {mask,n,percent}=roofMask(slope)
  assert.equal(percent,50)
  assert.ok(mask.subarray(0,n*n/2).every(v=>v===0))
  assert.ok(mask.subarray(n*n/2).every(v=>v===1))
  assert.deepEqual(roofMask(roof([3,2,1,3,1,0])).mask,mask)
  const view=await blockView([lot],async()=>slope)
  assert.equal(view.details[0].geometry.projectedLotPercent,50)
})

test('a sloped foundation ends at grade in both preview geometry and material coordinates',()=>{
  const positions=Float32Array.of(-4,-2,12, 4,-2,12, 4,2,-4, -4,2,-4)
  const uv=Float32Array.of(0,0, 1,0, 1,1, 0,1)
  const tile=new Uint8Array(128*128*4)
  for(const order of [[0,1,2,0,2,3],[3,2,0,2,1,0]]){
    const data={...model,parts:[{positions,indices:Uint32Array.from(order),uv,tile}]}
    // Only two of the original vertices are above ground. The clipped
    // footprint still has eight metres of depth and no street overhang.
    const read=unpackModel(packModel(data).buffer,ref)
    assert.equal(read.info.frontGapM,4)
    assert.equal(read.info.depthM,8)
    assert.equal(read.info.overhangM,0)
    assert.equal(read.info.triangles,3)
    let area=0,faces=0
    modelFaces(read,(p,a,b,c,tone,part)=>{
      faces++
      assert.equal(part.tile,read.parts[0].tile)
      for(const i of [a,b,c]){
        assert.ok(p[i+1]>=0&&p[i+2]<=4)
        assert.equal(part.uv[i/3*2],(p[i]+4)/8)
        assert.equal(part.uv[i/3*2+1],(12-p[i+2])/16)
      }
      area+=Math.abs((p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2]))/2
    })
    assert.equal(faces,3)
    assert.equal(area,64)
    assert.deepEqual(read.parts[0].positions,positions)
    assert.deepEqual(read.parts[0].uv,uv)
  }
})

test('a buried wing touching grade at one edge adds no overhang or flattened triangles',()=>{
  const wing={positions:Float32Array.of(-20,0,18, 20,0,18, 0,-3,25),indices:Uint32Array.of(0,1,2)}
  const data={...model,parts:[...model.parts,wing]}
  const info=modelInfo(data)
  assert.equal(info.overhangM,0)
  let faces=0
  modelFaces({...data,info},()=>faces++)
  assert.equal(faces,4)
  wing.positions[7]=NaN
  assert.throws(()=>modelInfo(data),/Invalid building vertex/)
})

test('vertical facade triangles do not exhaust the mask budget before a roof arrives',()=>{
  const positions=Float32Array.of(-8,0,8, -8,0,-8, -8,9,-8)
  const indices=Uint32Array.from({length:12501*3},(_,i)=>i%3)
  assert.equal(roofMask({...model,parts:[{positions,indices},...model.parts]})?.percent,75)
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
