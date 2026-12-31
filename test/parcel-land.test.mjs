import test from 'node:test'
import assert from 'node:assert/strict'
import {compareLand,parcels} from '../scripts/parcel-land.mjs'

const rect=(x,y,right,bottom)=>[[x,y],[right,y],[right,bottom],[x,bottom],[x,y]]
const site={points:rect(0,0,20,10),sides:[{name:'East Main Street'}]}
const half=rect(0,0,10,10),other=rect(10,0,20,10)
const feature=(ring,properties={},holes=[])=>({properties,geometry:{type:'Polygon',coordinates:[ring,...holes]}})
const read=(features,key='ward')=>parcels(key,{features},({lon,lat})=>[lon,lat])
const plot=poly=>({poly,name:'East Main Street'})

test('covering the same land cannot hide merged or split properties',()=>{
  const two=read([feature(half),feature(other)])
  const one=read([feature(site.points)])
  const score=(land,lots)=>compareLand(site,land,lots.map(plot)).stats
  const exact=score(two,[other,half])
  assert.equal(exact.divisions,1)
  assert.equal(exact.landM2,200)
  assert.equal(exact.alignment,null)
  assert.deepEqual(exact.flags,{split:[],merged:[]})
  const merged=score(two,[site.points]),split=score(one,[half,other])
  assert.deepEqual(merged.flags,{split:[],merged:[0]})
  assert.deepEqual(split.flags,{split:[0],merged:[]})
  for(const s of [merged,split]){
    assert.equal(s.coverage,1)
    assert.equal(s.overlap,1)
    assert.equal(s.divisions,.5)
  }
  assert.equal(score(two,[]).divisions,0)
  assert.equal(score(two,[half]).coverage,.5)
})

test('equal counts can conceal a split and a merge on the same block',()=>{
  const land=read([feature(half),feature(rect(10,0,15,10)),feature(rect(15,0,20,10))])
  const lots=[rect(0,0,5,10),other,rect(5,0,10,10)].map(plot)
  const {stats}=compareLand(site,land,lots)
  assert.equal(stats.coverage,1)
  assert.equal(stats.parcels,stats.lots)
  assert.equal(stats.splitParcels,1)
  assert.equal(stats.mergedLots,1)
  assert.deepEqual(stats.flags,{split:[0],merged:[1]})
})

test('an offset lot or a clipped edge sliver does not signal consolidation',()=>{
  const land=read([feature(half),feature(other)])
  const shifted=compareLand(site,land,[plot(rect(5,0,15,10))]).stats
  assert.deepEqual(shifted.flags,{split:[],merged:[]})
  const edge=rect(19.5,0,30,10)
  const clipped=read([feature(half),feature(edge)])
  assert.equal(compareLand(site,clipped,[plot(site.points)]).stats.mergedLots,0)
  assert.equal(compareLand(site,read([feature(site.points)]),[plot(half),plot(edge)]).stats.splitParcels,0)
})

test('stacked condos, rights of way and holes never count as additional properties',()=>{
  const hole=rect(2,2,7,6)
  const land=read([feature(half,{poly_type:'FEE'},[hole]),
    feature([...half].reverse(),{poly_type:'FEE'},[hole]),feature(other,{poly_type:'ROW'})],'boston')
  assert.equal(land.length,1)
  const {stats}=compareLand(site,land,[plot(site.points)])
  assert.equal(stats.landM2,80)
  assert.equal(stats.outside,.6)
  assert.equal(stats.divisions,.4)
})

test('a multipart parcel is one property and only land inside the study area counts',()=>{
  const land=read([{geometry:{type:'MultiPolygon',coordinates:[[rect(-10,0,5,10)],[other]]},
    properties:{SDIR:'E',STREET:'MAIN',STTYPE:'ST'}}])
  const {stats}=compareLand(site,land,[plot(half),{poly:other,name:'Market Street'}])
  assert.equal(stats.parcels,1)
  assert.equal(stats.landM2,150)
  assert.equal(stats.checkedM2,150)
  assert.equal(stats.alignment,1/3)
})

test('inactive and non-base records cannot fill a vacant reference area',()=>{
  assert.equal(read([feature(half,{status:1,inactdate:100})],'philly').length,0)
  assert.equal(read([feature(half,{PARCELTYPE:'CondominiumParcel'})],'chicago').length,0)
  assert.equal(read([feature(half,{PARCELTYPE:'BaseParcel'})],'chicago').length,1)
})
