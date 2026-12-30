import {DatabaseSync} from 'node:sqlite'
import {existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {z} from 'zod'
import {assetKey,tagText,uniqueTags} from './asset-tags.mjs'

export const editTags=z.strictObject({
  snapshot:z.string().min(1).max(128),
  packageId:z.string().regex(/^(?:pdx_mods:\d{1,16}|cs2:game)$/),
  version:z.string().regex(/^\d{1,16}$/),
  assetId:z.string().regex(/^(?:pdx_mods:\d{1,16}|cs2:game):[a-f0-9]{24}$/),
  tags:z.array(tagText).max(16),previous:z.array(tagText).max(16)
})

const file=dir=>join(dir,'building-tags.sqlite')
export function readTags(dir){
  if(!existsSync(file(dir)))return new Map()
  const db=new DatabaseSync(file(dir),{readOnly:true})
  try{
    return new Map(db.prepare('SELECT identity,tags FROM building_tags').all().map(
      row=>[row.identity,z.array(tagText).max(16).parse(JSON.parse(row.tags))]))
  }finally{db.close()}
}

// Keep the user's tags independent of the city undo log and per-image visual
// reviews. A pending edit cannot overwrite another tab's changes.
export function writeTags(dir,input){
  const edit=editTags.parse(input),key=assetKey(edit),tags=uniqueTags(edit.tags)
  if(!edit.assetId.startsWith(edit.packageId+':'))throw Error('Asset identity does not match the package.')
  mkdirSync(dir,{recursive:true})
  const db=new DatabaseSync(file(dir))
  try{
    db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS building_tags(identity TEXT PRIMARY KEY,tags TEXT NOT NULL); BEGIN IMMEDIATE')
    const previous=db.prepare('SELECT tags FROM building_tags WHERE identity=?').get(key)?.tags??'[]'
    if(previous!==JSON.stringify(edit.previous))throw Error('Tags changed elsewhere. Search again before saving.')
    if(tags.length)db.prepare('INSERT OR REPLACE INTO building_tags VALUES(?,?)').run(key,JSON.stringify(tags))
    else db.prepare('DELETE FROM building_tags WHERE identity=?').run(key)
    db.exec('COMMIT')
    return {tags}
  }finally{db.close()}
}
