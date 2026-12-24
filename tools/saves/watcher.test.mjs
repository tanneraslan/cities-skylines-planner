import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as next} from 'node:timers/promises'
import {createWatcher} from './watcher.mjs'

test('pause interrupts the wait, resume scans immediately, stop releases a paused loop',async()=>{
  const calls=[],stop=new AbortController()
  const candidate={path:'private',stamp:'t1'}
  const watcher=createWatcher({city:'example'},{interval:60000,log(){},poll:async options=>{
    calls.push(options)
    return {candidate,manifest:{id:'first'},status:'published'}
  }})
  const task=watcher.run(stop.signal)
  try{
    await next()
    assert.equal(calls.length,1)
    assert.equal(calls[0].watch,true)
    assert.throws(()=>watcher.setPaused(1),/boolean/)
    watcher.setPaused(true)
    await next()
    assert.deepEqual(watcher.state(),{paused:true,status:'paused'})
    watcher.setPaused(true)
    await next()
    assert.equal(calls.length,1)
    watcher.setPaused(false)
    await next()
    assert.equal(calls.length,2)
    assert.equal(calls[1].previous,candidate)
    assert.deepEqual(watcher.state(),{paused:false,status:'watching'})
    watcher.setPaused(true)
    await next()
  }finally{stop.abort();await task}
})

test('an interrupted import finishes before the next scan and cannot reset pause state',async()=>{
  const started=[],stop=new AbortController()
  const watcher=createWatcher({},{interval:60000,poll:({signal})=>new Promise((resolve,reject)=>{
    started.push({signal,resolve,reject})
  })})
  const task=watcher.run(stop.signal)
  try{
    watcher.setPaused(true)
    assert.equal(watcher.state().status,'pausing')
    assert.equal(started[0].signal.aborted,true)
    watcher.setPaused(false)
    watcher.setPaused(true)
    started[0].reject(Error('interrupted'))
    await next()
    assert.equal(started.length,1)
    assert.equal(watcher.state().status,'paused')
    watcher.setPaused(false)
    await next()
    assert.equal(started.length,2)
    assert.equal(started[1].signal.aborted,false)
  }finally{stop.abort();started.at(-1).resolve(null);await task}
})
