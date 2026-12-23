// Optional local evidence only. Game content may be installed without being
// unlocked, owned or active. Keep it out of the playset recommendation pool.
import { lstat, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildingAssets } from './prefabs.mjs'

export async function scanGameContent({installDir,prefabs}={}) {
  if (typeof installDir!=='string' || !installDir.trim()) throw Error('Choose the game installation directory.')
  const root=resolve(installDir), data=join(root,'Cities2_Data'), content=join(data,'Content')
  for(const dir of [root,data,content]) {
    if (!(await lstat(dir).catch(()=>null))?.isDirectory()) throw Error('Game content directory is unavailable.')
  }
  const records=[], warnings=new Set(['partial-content-index','activation-and-entitlement-unknown'])
  const names=Array.isArray(prefabs)?new Set(prefabs.filter(p=>p.type==='BuildingPrefab').map(p=>p.name)):null
  let archives=0
  const folders=(await readdir(content,{withFileTypes:true})).filter(e=>e.isDirectory()).map(e=>e.name).sort()
  if (folders.length>256) warnings.add('folder-budget-reached')
  for(const folder of folders.slice(0,256)) {
    const directory=join(content,folder)
    const entries=await readdir(directory,{withFileTypes:true}).catch(()=>null)
    if (!entries) { warnings.add('content-folder-unavailable'); continue }
    const files=entries.filter(e=>e.isFile() && /^Prefabs(?:_[^/\\]*)?\.cok$/i.test(e.name)).map(e=>e.name).sort()
    if (!files.length) continue
    const id='game-content:'+createHash('sha256').update(folder).digest('hex').slice(0,20)
    const record={id,name:folder.slice(0,120),status:'unknown',installed:true,enabled:null,version:null,
      readyForReview:false,placementVerified:false,issues:['activation-and-entitlement-unknown'],assets:[]}
    for(const name of files) {
      if(archives>=256) { warnings.add('archive-budget-reached'); break }
      archives++
      try {
        const result=await buildingAssets(join(directory,name),id,name)
        if(result.limited) warnings.add('content-archive-incomplete')
        for (const a of result.assets) record.assets.push({...a,referencedBySave:names?names.has(a.name):null})
      } catch { warnings.add('content-archive-incomplete') }
    }
    records.push(record)
    if(archives>=256) break
  }
  return {schemaVersion:1,warnings:[...warnings],summary:{archives,buildingPrefabs:records.reduce((n,p)=>n+p.assets.length,0)},
    packages:records}
}

if(import.meta.main) {
  try {
    const {values}=parseArgs({options:{install:{type:'string'},json:{type:'boolean'}}})
    const result=await scanGameContent({installDir:values.install})
    console.log(JSON.stringify(values.json?result:{summary:result.summary,warnings:result.warnings},null,2))
  } catch {
    console.error('Content scan unavailable. Supply --install with the local game installation folder.')
    process.exitCode=1
  }
}
