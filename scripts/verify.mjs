// Serial verification for unattended development. Does not start the live companion.
import {execFileSync, spawn} from 'node:child_process'
import {parseArgs} from 'node:util'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {join, resolve} from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))

export function gameState({platform=process.platform,run=execFileSync}={}){
  if(platform!=='win32')return 'unsupported'
  try{
    // Require evidence that we can see outside our own process tree.
    const windows=process.env.SystemRoot||'C:\\Windows'
    const csv=run(join(windows,'System32','tasklist.exe'),['/FO','CSV','/NH'],{
      windowsHide:true,encoding:'utf8',timeout:7000,maxBuffer:4*1024*1024
    })
    const images=new Set([...csv.matchAll(/^"([^"]+)","\d+",/gm)].map(m=>m[1].toLowerCase()))
    if(images.has('cities2.exe'))return 'playing'
    return images.has('explorer.exe')&&images.has('services.exe')?'idle':'unknown'
  }catch{return 'unknown'}
}

function execute(args){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,args,{cwd:root,stdio:'inherit',windowsHide:true})
    child.once('error',reject)
    child.once('exit',(code,signal)=>code===0?resolve():reject(Error('Check failed ('+(signal||code)+')')))
  })
}

export async function verifyIdle({snapshot=false,transit=false,check=gameState,run=execute,log=console.log}={}){
  const phases=[['unit tests',['--test','--test-concurrency=2']],['demo',['scripts/smoke.mjs']]]
  if(transit)phases.push(['local transit copy',['scripts/check-transit.mjs']])
  if(snapshot)phases.push(['local snapshot copy',['scripts/smoke.mjs','--snapshot']])
  for(const [label,args] of phases){
    const state=check()
    if(state!=='idle'){
      log('Deferred before '+label+' ('+state+'). Re-run on an idle Windows desktop.')
      return 2
    }
    log('Checking '+label)
    await run(args)
  }
  return 0
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const {values}=parseArgs({options:{snapshot:{type:'boolean'},transit:{type:'boolean'},probe:{type:'boolean'}}})
  if(values.probe){
    const state=gameState()
    console.log(state)
    process.exitCode=state==='idle'?0:2
  }else process.exitCode=await verifyIdle(values)
}
