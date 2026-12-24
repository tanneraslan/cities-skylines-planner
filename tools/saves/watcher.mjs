import {setTimeout as wait} from 'node:timers/promises'
import {sync} from './sync.mjs'

// One serial loop per companion, shared by all editor tabs. Only the public
// state goes over HTTP. The last candidate and filesystem errors stay local.
export function createWatcher(options,{poll=sync,interval=5000,log=console.log,warn=console.warn}={}){
  let paused=false,status='waiting',cycle,previous,warning,started=false
  const state=()=>({paused,status})
  function setPaused(value){
    if(typeof value!=='boolean')throw Error('Expected a boolean pause setting.')
    if(paused!==value){
      paused=value
      status=paused?(cycle?'pausing':'paused'):'waiting'
      cycle?.abort()
    }
    return state()
  }
  async function run(stop){
    if(started)throw Error('Watcher already started.')
    started=true
    while(!stop.aborted){
      cycle=new AbortController()
      const signal=AbortSignal.any([stop,cycle.signal])
      if(paused){
        status='paused'
        await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
        continue
      }
      try{
        const result=await poll({...options,watch:true,signal,previous})
        if(result){
          previous=result.candidate
          log(result.status,result.manifest.id)
        }
        warning=null
        if(!signal.aborted)status='watching'
      }catch(error){
        if(signal.aborted)continue
        status='waiting'
        if(warning!==error.message)warn('Keeping prior snapshot.',error.message)
        warning=error.message
      }
      if(!signal.aborted)await wait(interval,undefined,{signal}).catch(error=>{
        if(!signal.aborted)throw error
      })
    }
    cycle=null
  }
  return {state,setPaused,run}
}
