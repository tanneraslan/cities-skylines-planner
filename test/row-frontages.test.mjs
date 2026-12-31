import test from 'node:test'
import assert from 'node:assert/strict'
import {detectFrontages} from '../src/frontages.mjs'
import {zoneOptions} from '../src/lot-zones.mjs'
import {selection} from '../src/region.mjs'

const bounds={minX:-5000,maxX:5000,minZ:-5000,maxZ:5000}
const city={bounds,network:[]},plan={features:[]}
const rectangle=(w,h)=>[[0,0],[w,0],[w,h],[0,h]]
const downtown=[[-1263,-3075],[-1241,-3179],[-1348,-3206],[-1373,-3105]]
function block(points,options={},sameWidth=false){
  const network=points.map(([x,y],i)=>{
    const [a,b]=points[(i+1)%points.length]
    return {kind:'roads',prefab:i%2&&!sameWidth?'Medium Road':'Small Road',
      pts:[x,0,-y,x,0,-y,a,0,-b,a,0,-b]}
  })
  return detectFrontages({bounds,network},plan,{points,depth:5,pattern:'rows',...options})
}
function check(points,zones){
  const site=selection(city,{kind:'area',points})
  for(const [index,z] of zones.entries()){
    assert.ok(z.lengthM>=16&&z.depth>=2)
    assert.ok(z.polygon.every(p=>site.contains(p)))
    const claim=selection(city,{kind:'area',points:z.polygon})
    for(const other of zones.slice(0,index))assert.equal(claim.overlaps(other.polygon),false)
  }
}

test('irregular downtown blocks prefer opposing terraces while preserving all four facing options',()=>{
  for(const equal of [true,false]){
    const {zones,orientations}=block(downtown,{},equal)
    check(downtown,zones)
    assert.equal(orientations.length,4)
    assert.deepEqual(zones.map(z=>[z.segmentId,z.depth]),[['base-3',5],['base-1',5]])
    assert.ok(zones.every(z=>z.lengthM>=88))
    for(const {start,end,segmentId} of orientations){
      const picked=block(downtown,{preferred:[end,start]},equal)
      check(downtown,picked.zones)
      assert.equal(picked.zones.length,2)
      assert.deepEqual(picked.orientations,orientations)
      assert.equal(picked.zones[0].preferred,true)
      assert.equal(picked.zones[0].segmentId,segmentId)
      assert.equal(picked.zones[1].segmentId,'base-'+((Number(segmentId.slice(5))+2)%4))
    }
  }
})

test('picking a side street turns both rows even if only the top and bottom have saved cells',()=>{
  const roads=rectangle(88,104)
  const network=roads.map(([x,y],i)=>{
    const [a,b]=roads[(i+1)%4]
    return {kind:'roads',prefab:'Small Road',pts:[x,0,-y,x,0,-y,a,0,-b,a,0,-b]}
  })
  const grid=[1,-1].map(sign=>({size:[9,5],pos:[44,0,-52+sign*24],direction:[0,sign],
    runs:Array.from({length:5},(_,i)=>[i,0,9])}))
  // Both sides of the outline nick the curb near one corner.
  const skew=[[12,1],[76,1],[80.15,99],[7.85,99]]
  for(const points of [roads,skew,[...skew].reverse()])for(const pattern of ['rows','auto']){
    const run=(opts={},extra=[])=>detectFrontages({bounds,network:[...network,...extra]},plan,
      {points,depth:5,pattern,...opts},{grid})
    const original=run()
    assert.deepEqual(original.zones.map(z=>z.source),['zoning','zoning'])
    assert.equal(run({frontageMode:'saved'}).orientations.length,2)
    assert.equal(original.orientations.length,4)
    for(const side of original.orientations.filter(o=>o.source==='road')){
      const preferred=[side.start,side.end]
      const {zones}=run({preferred})
      check(points,zones)
      assert.equal(zones[0].segmentId,side.segmentId)
      assert.equal(zones[0].preferred,true)
      assert.deepEqual(zones.map(z=>z.segmentId).sort(),['base-1','base-3'])
      assert.deepEqual(zones.map(z=>z.depth),points===roads?[5,4]:[4,4])
      assert.ok(zones.every(z=>z.lengthM===88))
      const rail={kind:'rails',prefab:'Rail',pts:[44,0,0,44,0,0,44,0,-104,44,0,-104]}
      assert.ok(!run({preferred},[rail]).zones.some(z=>z.source==='road'&&z.segmentId!==side.segmentId))
    }
  }
})

test('turning a block leaves the one-cell gap between back yards open without hiding the original curb',()=>{
  const points=rectangle(104,104)
  const network=points.map(([x,y],i)=>{
    const [a,b]=points[(i+1)%4]
    return {kind:'roads',width:16,pts:[x,0,-y,x,0,-y,a,0,-b,a,0,-b]}
  })
  const grid=[{size:[11,5],pos:[28,0,-52],direction:[-1,0],
    runs:Array.from({length:5},(_,i)=>[i,0,11])}]
  const run=preferred=>detectFrontages({bounds,network},plan,{points,depth:5,preferred},{grid})
  const original=run()
  assert.equal(original.zones[0].lengthM,88)
  for(const choice of original.orientations.filter(o=>o.start[1]===o.end[1])){
    const turned=run([choice.start,choice.end])
    assert.deepEqual(turned.zones.map(z=>z.lengthM),[88,88])
    assert.equal(turned.zones[0].segmentId,choice.segmentId)
    assert.deepEqual(turned.orientations,original.orientations)
  }
  assert.equal(original.orientations.length,4)
})

test('a short saved curb does not hide the full street when intentionally turning a block',()=>{
  const points=rectangle(96,96)
  const network=points.map(([x,y],i)=>{
    const [a,b]=points[(i+1)%4]
    return {kind:'roads',prefab:'Small Road',pts:[x,0,-y,x,0,-y,a,0,-b,a,0,-b]}
  })
  const grid=[1,-1].map(sign=>({size:[10,5],pos:[48,0,-48+sign*20],direction:[0,sign],
    runs:Array.from({length:5},(_,i)=>[i,0,10])}))
  grid.push({size:[2,2],pos:[80,0,-48],direction:[1,0],runs:[[0,0,2],[1,0,2]]})
  for(const pattern of ['rows','auto']){
    const run=opts=>detectFrontages({bounds,network},plan,{points,depth:5,pattern,...opts},{grid})
    const initial=run({})
    assert.ok(initial.zones.every(z=>z.source==='zoning'))
    assert.equal(initial.orientations.length,4)
    const {start,end,source}=initial.orientations.find(o=>o.segmentId==='base-1')
    assert.equal(source,'road')
    const turned=run({preferred:[start,end]})
    assert.deepEqual(turned.zones.map(z=>[z.segmentId,z.source,z.lengthM]),[['base-1','road',80],['base-3','road',80]])
    check(points,turned.zones)
    assert.deepEqual(run({}),initial)
    assert.ok(run({frontageMode:'saved'}).orientations.every(o=>o.source==='zoning'))
  }
})

test('balance shallow back-to-back lots along the local long axis, leaving narrow yards open',()=>{
  for(const [height,depths] of [[64,[3,3]],[72,[4,3]],[80,[4,4]],[120,[5,5]]]){
    const points=rectangle(128,height).map(([x,y])=>[.6*x-.8*y,.8*x+.6*y])
    const {zones}=block(points,{},true)
    check(points,zones)
    assert.deepEqual(zones.map(z=>z.depth),depths)
    assert.deepEqual(zones.map(z=>z.lengthM),[112,112])
  }
})

test('saved rows honor a missing cell and do not invent frontage at a one-cell remnant',()=>{
  const grid=[1,-1].map(sign=>({size:[12,5],pos:[48,0,-32+sign*12],direction:[0,sign],
    runs:Array.from({length:5},(_,i)=>[i,0,12])}))
  grid[0].runs[1]=[1,0,11]
  const points=rectangle(96,64)
  const options=zoneOptions.parse({points,depth:5,pattern:'rows',frontageMode:'saved'})
  const {zones}=detectFrontages(city,plan,options,{grid})
  check(points,zones)
  assert.deepEqual(zones.map(z=>[z.source,z.lengthM,z.depth]),[['zoning',96,4],['zoning',88,4]])
  assert.deepEqual(detectFrontages(city,plan,options,{grid:[]}).zones,[])
})

test('a tapered block can trade depth for a continuous run, with compact auto plots unchanged by default',()=>{
  const triangle=[[0,0],[110,0],[17,70]]
  const {zones}=block(triangle,{},true)
  check(triangle,zones)
  assert.ok(zones.some(z=>z.lengthM>=48))
  const options={points:rectangle(8,32),depth:4}
  assert.equal(zoneOptions.parse(options).pattern,'auto')
  assert.throws(()=>zoneOptions.parse({...options,pattern:'unknown'}))
  const narrow=detectFrontages(city,plan,options)
  assert.deepEqual(narrow,detectFrontages(city,plan,{...options,pattern:'auto'}))
  assert.equal(narrow.zones[0].lengthM,8)
  assert.deepEqual(detectFrontages(city,plan,{...options,pattern:'rows'}).zones,[])
})
