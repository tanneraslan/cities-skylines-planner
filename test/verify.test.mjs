import test from 'node:test'
import assert from 'node:assert/strict'
import {gameState,verifyIdle} from '../scripts/verify.mjs'

test('desktop detection defers on game, partial visibility, errors and other platforms',()=>{
  const csv='"explorer.exe","45","Console"\r\n"services.exe","7","Services"\r\n'
  const state=text=>gameState({platform:'win32',run:()=>text})
  assert.equal(state(csv),'idle')
  assert.equal(state(csv+'"CITIES2.EXE","20","Console"'),'playing')
  assert.equal(state('"node.exe","10","Console"'),'unknown')
  assert.equal(state('access denied'),'unknown')
  assert.equal(gameState({platform:'win32',run(){throw Error()}}),'unknown')
  assert.equal(gameState({platform:'darwin'}),'unsupported')
})

test('idle verification defers remaining checks when the game opens',async()=>{
  const calls=[],log=()=>{}
  const opts={snapshot:true,transit:true,run:async args=>calls.push(args),log}
  assert.equal(await verifyIdle({...opts,check:()=>calls.length?'playing':'idle'}),2)
  assert.deepEqual(calls,[['--test','--test-concurrency=2']])
  calls.length=0
  assert.equal(await verifyIdle({...opts,check:()=> 'unknown'}),2)
  assert.deepEqual(calls,[])
  assert.equal(await verifyIdle({...opts,check:()=> 'idle'}),0)
  assert.deepEqual(calls.slice(1),[['scripts/smoke.mjs'],['scripts/check-transit.mjs'],['scripts/smoke.mjs','--snapshot']])
  await assert.rejects(verifyIdle({check:()=> 'idle',log,run:async()=>{throw Error('failed')}}),/failed/)
})
