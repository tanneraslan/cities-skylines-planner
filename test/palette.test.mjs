import test from 'node:test'
import assert from 'node:assert/strict'
import {infillOptions,infillPin,rankInfill} from '../src/palette.mjs'
import {validFrontage,footprint} from '../src/asset-pin.mjs'

const base={width:6,depth:4,angle:0,character:'brick industrial'}
const candidate=(id,w=6,d=4)=>({
  packageId:'pdx_mods:13',assetId:'pdx_mods:13:'+String(id).padStart(24,'0'),
  name:'Freight house',packageName:'Industry',version:'2',lotCells:{width:w,depth:d}
})
test('infill ranking prioritizes visible matching words and flags duplicate pins by exact asset',()=>{
  const a={...candidate(1),reviewExcerpt:'Weathered brick industrial warehouse'}
  const b={...candidate(2),name:'Brick hall'}
  const c={...candidate(3),name:'Brick hall',nameCollision:true}
  const pin=infillPin(rankInfill([b],[],base)[0])
  const pins=[{...pin,status:'review'},{...pin,status:'archived'}]
  const result=rankInfill([c,b,a,a,candidate(4),candidate(5,10),{...candidate(6),lotCells:null}],pins,base)
  assert.equal(result.length,4)
  assert.deepEqual(result[0].hits,['brick','industrial'])
  assert.equal(result[0].a,a)
  assert.equal(result[1].a,b)
  assert.deepEqual(result[1].repeats,['Brick hall'])
  assert.equal(result.find(v=>v.a===c).repeats.length,0)
  assert.equal(result.at(-1).a.assetId,candidate(4).assetId)
})
test('side-entry fit is opt-in and pins preserve original lot dimensions and valid rotated frontage',()=>{
  const a=candidate(5,4,6)
  assert.deepEqual(rankInfill([a],[],base),[])
  const [choice]=rankInfill([a],[],{...base,rotate:true})
  const pin=infillPin(choice)
  assert.equal(choice.span,6)
  assert.equal(choice.back,4)
  assert.equal(choice.bearing,90)
  assert.deepEqual(pin.assetRef.lotCells,{width:4,depth:6})
  assert(validFrontage(pin.assetRef))
  const vertices=footprint({...pin,points:[[0,0]]})
  assert(vertices.slice(0,2).every(([x])=>Math.abs(x-24)<1e-8))
  assert.match(pin.note,/side access/i)
  assert.equal(a.frontageOffsetM,undefined)
})
test('infill pins retain their individual prefab names behind their readable titles',()=>{
  const a={...candidate(1),name:'ACN01_PrairieSquare_B_4D_3x4',facets:{
    displayName:'Prairie Square B',groupName:'Heartland collection',zoneName:'North American residential'}}
  const [choice]=rankInfill([a],[],{...base,character:'prairie heartland residential'})
  assert.deepEqual(choice.hits,['prairie','heartland','residential'])
  assert.equal(infillPin(choice).name,'Prairie Square B')
  assert.equal(infillPin(choice).assetRef.assetName,a.name)
  a.facets.displayName='  '
  assert.equal(infillPin(choice).name,a.name)
  a.facets.displayName='A'.repeat(119)+'🏠'
  assert.equal(infillPin(choice).name,'A'.repeat(119))
})
test('rail-aligned street direction is retained and invalid inputs do not fabricate a fit',()=>{
  const [choice]=rankInfill([candidate(3)],[],{...base,angle:218.3})
  assert.equal(choice.bearing,218.3)
  const pin=infillPin(choice)
  assert(validFrontage(pin.assetRef))
  assert.equal(pin.assetRef.assetName,'Freight house')
  for(const settings of [{depth:-1},{width:2.5},{angle:360},{depth:NaN},{width:1024}]){
    assert.throws(()=>infillOptions({...base,...settings}))
  }
})
