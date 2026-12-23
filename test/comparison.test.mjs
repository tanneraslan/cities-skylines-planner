import test from 'node:test'
import assert from 'node:assert/strict'
import {compareNetworks} from '../src/comparison.mjs'

const a=[[.01,2],[1,3],[2,4],[3,8]]
const reversed=a.toReversed().map(([x,y])=>[x-.02,y])
const segment=(kind,curve)=>({kind,pts:curve.flatMap(([x,y])=>[x,100,-y])})
const city={network:[segment('roads',a),segment('rails',a)]}

test('comparison handles reversal, cell boundaries and duplicated centerlines',()=>{
  const result=compareNetworks(city,{roads:[reversed,a],rails:[a]})
  assert.deepEqual(result.groups.map(g=>g.matched),[1,1])
  assert.equal(result.differences.length,1)
  assert.equal(result.differences[0].side,'export')
})

test('moving a handle changes geometry and matching requires the same network kind',()=>{
  const different=structuredClone(a)
  different[1][0]+=.05
  const result=compareNetworks(city,{roads:[different],rails:[a,a]})
  assert.deepEqual(result.groups.map(g=>g.matched),[0,1])
  assert.deepEqual(result.differences.map(d=>d.side),['export','save','export'])
})

test('the local earlier city alias requires corroborating geometry',()=>{
  assert.throws(()=>compareNetworks(city,{roads:[a],rails:[a],alias:true}),/too few/i)
})
