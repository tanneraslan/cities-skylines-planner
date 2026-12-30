import test from 'node:test'
import assert from 'node:assert/strict'
import {fitLots,fittedTransform,quadPoint} from '../src/lot-fit.mjs'
import {lotTransform} from '../src/building-model.mjs'

function lot(start=0,w=16,d=16){
  return {spanM:w,depthM:d,center:[start+w/2,d/2],
    outline:[[start,0],[start+w,0],[start+w,d],[start,d]]}
}
const rectangle=(w,d)=>[[0,0],[w,0],[w,d],[0,d]]
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' should match '+b)
const same=(a,b)=>a.forEach((v,i)=>near(v,b[i]))

test('a small outside sliver closes without changing the candidate or party wall',()=>{
  const row=[lot(16),lot()],saved=structuredClone(row)
  const r=fitLots(row,{polygon:rectangle(33,16)})
  assert.deepEqual(row,saved)
  assert.equal(r.previewOnly,true)
  assert.equal(r.adjustedCount,1)
  assert.equal(r.blockedCount,0)
  assert.equal(r.lots[0].distortionPercent,6.25)
  assert.equal(r.lots[0].areaChangeM2,16)
  assert.deepEqual(r.lots[0].outline,[[16,0],[33,0],[33,16],[16,16]])
  assert.deepEqual(r.lots[1].outline,row[1].outline)
  assert.equal(r.action,undefined)
})

test('respects the growth limit, disabled growth, large gaps and intervening space',()=>{
  const tight=fitLots([lot(0,8)],{polygon:rectangle(9,16)})
  assert.equal(tight.lots[0].fillLimitPercent,13)
  assert.equal(tight.lots[0].adjusted,false)
  assert.equal(tight.lots[0].blocked,false)
  const first=lot(),last=lot(17)
  const row=[first,last]
  for(const options of [{overflowM:0},{maxDistortionPercent:4},{maxDistortionPercent:0}]){
    const r=fitLots(row,{polygon:rectangle(34,16),...options})
    assert.equal(r.adjustedCount,0)
    assert.equal(r.blockedCount,0)
  }
  const noExtension=fitLots(row,{polygon:rectangle(36,16)})
  assert.equal(noExtension.adjustedCount,0)
  const r=fitLots(row,{polygon:rectangle(34,16)})
  assert.equal(r.adjustedCount,1)
  assert.equal(r.lots[0].outline[1][0],16)
  assert.equal(r.lots[1].outline[0][0],17)
})

test('a triangular parcel keeps a clipped rear corner inside and flags an impossible tip',()=>{
  const polygon=[[0,0],[48,0],[0,48]]
  const r=fitLots([lot(0),lot(16,16,18),lot(32)],{polygon})
  assert.equal(r.adjustedCount,1)
  assert.equal(r.blockedCount,1)
  assert.equal(r.lots[0].adjusted,false)
  assert.equal(r.lots[1].adjusted,true)
  assert.ok(r.lots[1].distortionPercent<=12)
  assert.ok(r.lots[1].areaChangeM2<0)
  for(const [x,y] of r.lots[1].outline)assert.ok(x+y<=48.00001)
  assert.equal(r.lots[2].blocked,true)
  assert.deepEqual(r.lots[2].outline,lot(32).outline)
  assert.ok(r.lots[2].reason)
})

test('rear and side insets leave the street setback intact in either winding',()=>{
  const poly=[[0,-6],[16,-6],[16,16],[0,16]]
  for(const polygon of [poly,poly.slice().reverse(),poly.concat([poly[0]])]){
    const r=fitLots([lot()],{polygon,clearanceM:1,maxDistortionPercent:15})
    const [item]=r.lots
    assert.equal(item.blocked,false)
    assert.deepEqual(item.outline,[[1,0],[15,0],[15,15],[1,15]])
    assert.equal(item.distortionPercent,12.5)
  }
  const r=fitLots([lot()],{polygon:poly,clearanceM:1,maxDistortionPercent:10})
  assert.equal(r.blockedCount,1)
  assert.match(r.lots[0].reason,/13%/)
})

test('fitted transform respects corner order, depth, overhang and model height',()=>{
  const l=lot()
  const outline=[[0,0],[16,0],[15,16],[1,16]]
  const t=fittedTransform(l,outline,3)
  same(t([-8,9,8],0),[0,0,12])
  same(t([1,1,1,8,3,-8],3),[15,16,6])
  same(t([0,0,0],0),[8,8,3])
  same(t([0,.5,9],0),[8,-1,3.5])
  same(quadPoint(outline,.25,.25),[4.125,4])
  const ref=lotTransform(l,3),original=fittedTransform(l,l.outline,3)
  for(const p of [[-9,2,10],[3,1,7],[4,-1,8]])same(ref(p,0),original(p,0))
})

test('side fit is invariant under translating and rotating the row',()=>{
  const poly=[[0,0],[16,0],[15,16],[0,16]]
  const ref=fitLots([lot()],{polygon:poly}).lots[0]
  const turn=([x,y])=>[3400+x*.6-y*.8,-5100+x*.8+y*.6]
  const l=lot()
  const [item]=fitLots([{...l,outline:l.outline.map(turn)}],{polygon:poly.map(turn)}).lots
  assert.equal(item.adjusted,true)
  item.outline.forEach((p,i)=>same(p,turn(ref.outline[i])))
})

test('rejects concave, crossed or degenerate sites, impossible settings and overlapping input',()=>{
  const polygon=rectangle(16,16)
  for(const invalid of [[],[[0,0],[1,0],[2,0]],[[0,0],[16,0],[7,7],[16,16],[0,16]],
      [[0,0],[16,16],[0,16],[16,0]],[[0,0],[16,0],[16,0],[1,16]]])
    assert.throws(()=>fitLots([lot()],{polygon:invalid}))
  for(const input of [{maxDistortionPercent:26},{clearanceM:NaN},{overflowM:5},{overflowM:-1}]){
    assert.throws(()=>fitLots([lot()],{polygon,...input}))
  }
  assert.throws(()=>fitLots([lot(),lot(12)],{polygon}),/overlapping/)
  assert.throws(()=>fitLots([{...lot(),spanM:8}],{polygon}),/same street/)
})
