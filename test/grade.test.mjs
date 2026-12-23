import test from 'node:test'
import assert from 'node:assert/strict'
import {gradeEnvelope} from '../src/grade.mjs'
const profile=a=>a.map((elevation,i)=>({distance:i*100,elevation}))
test('flat, steep and endpoint-constrained grade envelopes',()=>{
  const flat=gradeEnvelope(profile([3,3,3]))
  assert.equal(flat.minPeak,0)
  const hill=gradeEnvelope(profile([0,10,0]),{limit:1})
  assert.ok(Math.abs(hill.minPeak-9)<1e-6)
  assert.equal(hill.cut.distance,100)
  const ramp=gradeEnvelope(profile([1,1,3]),{limit:1})
  assert.ok(Math.abs(ramp.fill.delta-1)<1e-6)
  const impossible=gradeEnvelope(profile([1,1,4]),{limit:1})
  assert.equal(impossible.feasible,false)
  assert.equal(impossible.minimumLength,300)
  assert.throws(()=>gradeEnvelope(profile([0,null,3])))
})
test('a candidate profile respects fixed heights, grade and reported peak',()=>{
  const rows=profile([4,12,15,0,3,9,3,0,3,4,9])
  const result=gradeEnvelope(rows,{limit:.9,start:6,end:7})
  const p=result.profile
  assert.ok(Math.abs(p[0].height-6)<1e-6&&Math.abs(p.at(-1).height-7)<1e-6)
  for(const [i,r] of p.entries()){
    if(i)assert.ok(Math.abs(r.height-p[i-1].height)<=.900001)
    assert.ok(Math.abs(r.delta)<=result.minPeak+1e-6)
  }
})
