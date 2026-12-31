import test from 'node:test'
import assert from 'node:assert/strict'
import {composeRow} from '../src/composition.mjs'

const lot=(assetId,offsetM=0,side=1)=>({
  item:{assetRef:{assetId}},spanM:8,depthM:8,offsetM,
  center:[offsetM+4,4*side],
  outline:side>0?[[offsetM,0],[offsetM+8,0]]:[[offsetM+8,0],[offsetM,0]]
})

// Each panel is a pair of triangles, with independently set ends for a
// sloping street wall or one spanning only part of the lot.
function wall(x0=-4,x1=4,z0=4,z1=z0,y0=0,y1=12){
  return {positions:new Float32Array([x0,y0,z0,x1,y0,z1,x1,y1,z1,x0,y1,z0]),
    indices:new Uint32Array([0,1,2,0,2,3])}
}
function model(parts=[wall()],heightM=12){
  return {parts,info:{heightM}}
}
const pair=[lot('A'),lot('B',8)]

test('a spaced street reports measured fronts including yards rather than a downtown penalty',()=>{
  const models=[model([wall(-4,2,1)]),model([wall(-2,4,0)])]
  const measure=side=>composeRow([lot('A',0,side),lot('B',10.5,side)],models,{spacingM:2.5,setback:4})
  const right=measure(1),left=measure(-1)
  assert.equal(right.score,null)
  assert.equal(right.wallPercent,null)
  assert.deepEqual(right.spacing.fronts,[{startM:0,endM:6,setbackM:7},{startM:12.5,endM:18.5,setbackM:8}])
  assert.deepEqual(right.spacing.betweenM,[6.5])
  assert.deepEqual(left.spacing.betweenM,[2.5])
  assert.equal(left.spacing.minimumLotGapM,2.5)
  assert.doesNotMatch(right.reasons.join(' '),/shallower|unintended gap/)
})

test('low residential yards keep unknown gaps for missing or protruding geometry and exclude moved addresses',()=>{
  const facets={rowUse:'residential',density:'low'}
  const lots=['A','B','C','D'].map((id,i)=>({...lot(id,i*8),facets}))
  const house=model([wall(-3,3,1)]),over=model()
  over.info.overhangM=1
  const measured=composeRow(lots,[house,house,null,over])
  assert.deepEqual(measured.spacing.betweenM,[2,null,null])
  assert.equal(measured.spacing.fronts[3],null)
  assert.equal(measured.score,null)
  const moved=composeRow([{...lots[0],pose:{center:[4,6]}},lots[1]],[house,house])
  assert.deepEqual(moved.spacing.fronts,[])
  const attached=lots.slice(0,2).map(l=>({...l,facets:{...facets,housing:'row'}}))
  assert.equal(composeRow(attached,[model(),model()]).score,100)
})

test('a moved building keeps its height but cannot earn the old street-wall score',()=>{
  const pose={center:[16,10],bearing:0}
  const edited=[pair[0],{...pair[1],pose,center:pose.center,outline:[[12,6],[20,6]]}]
  const models=new Map([['A',model()],['B',model()]])
  const result=composeRow(edited,models)
  assert.deepEqual(result,composeRow(edited,[...models.values()]))
  assert.equal(result.score,null)
  assert.equal(result.largestGapM,null)
  assert.equal(result.wallPercent,null)
  assert.equal(result.lots[1].heightM,12)
  assert.equal(result.lots[1].setbackM,null)
  assert.match(result.reasons[0],/move or rotation/)
})

test('two fully aligned buildings earn the full downtown continuity score',()=>{
  const result=composeRow(pair,new Map([['A',model()],['B',model()]]))
  assert.equal(result.score,100)
  assert.equal(result.wallPercent,100)
  assert.equal(result.largestGapM,0)
  assert.equal(result.maxHeightStepM,0)
  assert.deepEqual(result.lots[0],{lot:1,setbackM:0,wallPercent:100,heightM:12})
  assert.ok(!JSON.stringify(result).includes('positions'))
})

test('an awning and a low step do not fill a deep recess at street level',()=>{
  const recess=model([wall(-4,-2),wall(2,4),wall(-2,2,0),wall(-4,4,4,4,2,3),wall(-4,4,4,4,0,1)])
  const result=composeRow(pair,new Map([['A',recess],['B',model()]]))
  assert.equal(result.wallPercent,75)
  assert.equal(result.largestGapM,4)
  assert.equal(result.lots[0].wallPercent,50)
  assert.match(result.reasons[0],/4 m break at lot 1/)
  assert.ok(result.score<100)
})

test('setbacks come from a mesh slice, not from a roof edge or the nominal lot',()=>{
  const slant=model([wall(-4,4,4,0)])
  const result=composeRow(pair,new Map([['A',slant],['B',model([wall(-4,4,0)])]]))
  assert.equal(result.lots[0].setbackM,2)
  assert.equal(result.lots[0].wallPercent,50)
  assert.equal(result.lots[1].setbackM,4)
  assert.match(result.reasons[0],/Lot 2.*4 m back/)
  assert.equal(result.wallPercent,25)
  assert.equal(result.largestGapM,12)
})

test('mirroring the street changes which ends of two asymmetric buildings meet',()=>{
  const models=new Map([['A',model([wall(-4,2)])],['B',model([wall(-2,4)])]])
  const right=composeRow(pair,models)
  const left=composeRow([lot('A',0,-1),lot('B',8,-1)],models)
  assert.equal(right.wallPercent,75)
  assert.equal(left.wallPercent,75)
  assert.equal(right.largestGapM,4)
  assert.equal(left.largestGapM,2)
  assert.ok(left.score>right.score)
})

test('internal open space counts, with outer frontage excluded',()=>{
  const result=composeRow([lot('A',8),lot('B',24)],new Map([['A',model()],['B',model()]]))
  assert.equal(result.wallPercent,67)
  assert.equal(result.largestGapM,8)
  assert.match(result.reasons[0],/between lots 1 and 2/)
  assert.equal(result.score,65)
})

test('an exact adjacent repeat and a large change of height have independent penalties',()=>{
  const models=new Map([['A',model()],['B',model([wall(-4,4,4,4,0,30)],30)]])
  const result=composeRow([lot('A'),lot('A',8),lot('B',16)],models)
  assert.equal(result.repeatedPairs,1)
  assert.equal(result.maxHeightStepM,18)
  assert.equal(result.score,80)
  assert.match(result.reasons[0],/Lots 2 and 3.*18 m/)
  assert.match(result.reasons[1],/Lots 1 and 2 repeat/)
})

test('missing and elevated geometry stay unknown, never inferred from schematic boxes',()=>{
  const models=new Map([['A',model()],['B',model([wall(-4,4,4,4,3)])]])
  const result=composeRow([...pair,lot('C',16),lot('A',24)],models)
  assert.equal(result.total,4)
  assert.equal(result.measured,2)
  assert.equal(result.score,null)
  assert.equal(result.wallPercent,null)
  assert.equal(result.largestGapM,null)
  assert.equal(result.lots[1].wallPercent,null)
  assert.equal(result.lots[2].heightM,null)
  assert.match(result.reasons[0],/2 of 4/)
  assert.equal(composeRow([],models).score,null)
  const single=composeRow([lot('A')],models)
  assert.equal(single.wallPercent,100)
  assert.equal(single.score,null)
  assert.equal(single.maxHeightStepM,null)
})
