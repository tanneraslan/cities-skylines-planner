import test from 'node:test'
import assert from 'node:assert/strict'
import {inflateSync} from 'node:zlib'
import {blockView} from '../src/block-view.mjs'

const building={name:'Narrow house',lotCells:{width:1,depth:2}}
const lot={spanM:8,depthM:16,item:{assetRef:{assetName:building.name,assetId:'one'}},
  center:[8,8],outline:[[0,12],[0,4],[16,4],[16,12]],pose:{center:[8,8],bearing:270}}
const placement={origin:[0,0],back:[0,1]}

// The internal PNG writer emits a single IDAT with unfiltered RGBA rows.
function pixels(image){
  const bytes=Buffer.from(image,'base64'),width=bytes.readUInt32BE(16)
  const raw=inflateSync(bytes.subarray(41,41+bytes.readUInt32BE(33)))
  return (x,y)=>raw.readUInt32BE(y*(width*4+1)+1+4*x)
}

test('a first lot turned toward a side street retains its actual empty footprint and frontage',async()=>{
  const view=await blockView([lot],async()=>null,null,placement)
  const color=pixels(view.png)
  // At 346 px for 12 m of depth, the front sits 4 m off the building line.
  // The 16 m long edge runs across the view and the 8 m frontage is vertical.
  assert.equal(color(760,600),0xdad9d5ff)
  assert.equal(color(576,740),0xf7f5edff)
  for(const y of [490,620])assert.equal(color(807,y),0x8a9092ff)
  assert.equal(color(576,800),0xabbabaff)
  const flip=([x,y])=>[-x,-y]
  const other=await blockView([{...lot,center:flip(lot.center),outline:lot.outline.map(flip),
    pose:{center:flip(lot.center),bearing:90}}],async()=>null,null,{origin:[0,0],back:[0,-1]})
  assert.ok(view.png===other.png)
})

test('model and frontage turn together with the street camera fixed',async()=>{
  const model={building,parts:[{positions:Float32Array.of(-4,4,0, 4,4,0, 4,4,-8, -4,4,-8),
    indices:Uint32Array.of(0,1,2,0,2,3)}]}
  const view=await blockView([lot],async()=>model,null,placement)
  const color=pixels(view.png)
  assert.equal(color(807,600),0xf3a13dff)
  assert.equal(color(740,600),0xcfddceff)
  assert.notEqual(color(420,600),0xcfddceff)
  assert.equal(color(420,600),color(420,500))
})
