import test from 'node:test'
import assert from 'node:assert/strict'
import {samples,streetSample} from '../scripts/street-samples.mjs'

function fixture(key){
  const [,s,w,n,e]=samples[key],lat=(s+n)/2,lon=(w+e)/2
  const point=([x,y])=>({lat:lat-y/111320,lon:lon+x/(111320*Math.cos(lat*Math.PI/180))})
  const road=(nodes,path,name)=>({type:'way',nodes,geometry:path.map(point),tags:{highway:'residential',name}})
  const home=(x,y,building='house')=>({type:'way',nodes:[11,12,13,14,11],tags:{building},
    geometry:[[x,y],[x+7,y],[x+7,y+10],[x,y+10],[x,y]].map(point)})
  return {road,homes:[home(8,8),home(26,8),home(44,8),home(8,23,'garage')]}
}
test('the public street importer separates neighboring faces and withholds buildings from generation',()=>{
  const {road,homes}=fixture('chicago')
  const elements=[
    road([1,2,3,4,5,6,1],[[0,0],[100,0],[200,0],[200,80],[100,80],[0,80],[0,0]],'Loop'),
    road([2,5],[[100,0],[100,80]],'Cross'),...homes]
  const {city,sites}=streetSample('chicago',{elements})
  assert.equal(sites.length,2)
  const empty=streetSample('chicago',{elements:elements.slice(0,2)})
  assert.deepEqual(sites.map(s=>s.points),empty.sites.map(s=>s.points))
  assert.equal(sites[0].sides.length,4)
  assert.equal(city.network.length,7)
  assert.equal(city.places,undefined)
  assert.ok(Math.abs(sites[0].sides[0].length-100)<.01)
})
test('a road ending at the download boundary is not a mapped turning circle',()=>{
  const {road,homes}=fixture('waukesha')
  const elements=[road([1,2],[[0,0],[80,0]],'Court'),...homes]
  assert.equal(streetSample('waukesha',{elements}).sites.length,0)
  elements.push({type:'node',id:1,tags:{highway:'turning_circle'}})
  assert.equal(streetSample('waukesha',{elements}).sites.length,1)
})
