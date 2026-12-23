import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { dataRoot, loadCity, readManifest } from './base.mjs'
import { mutate } from './plan.mjs'

export function openWorkspace(dir=dataRoot){
  mkdirSync(dir,{recursive:true})
  const db=new DatabaseSync(join(dir,'plans.sqlite'))
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
  db.exec('CREATE TABLE IF NOT EXISTS plans(city TEXT PRIMARY KEY, revision INTEGER, cursor INTEGER); CREATE TABLE IF NOT EXISTS history(city TEXT, step INTEGER, body TEXT NOT NULL, PRIMARY KEY(city,step));')
  const cityKey=m=>JSON.stringify([!!m.demo,m.cityName,m.bounds.minX,m.bounds.maxX,m.bounds.minZ,m.bounds.maxZ])
  function state(m=readManifest()){
    const key=cityKey(m)
    const row=db.prepare('SELECT p.revision,p.cursor,h.body,EXISTS(SELECT 1 FROM history WHERE city=p.city AND step=p.cursor+1) AS redo,EXISTS(SELECT 1 FROM history WHERE city=p.city AND step=p.cursor-1) AS undo FROM plans p JOIN history h ON p.city=h.city AND p.cursor=h.step WHERE p.city=?').get(key)
    return {city:m.cityName,snapshot:m.id,revision:row?.revision??0,features:JSON.parse(row?.body??'[]'),undo:!!row?.undo,redo:!!row?.redo}
  }
  function apply({revision,snapshot,action},author='player'){
    if(author==='agent'&&!['propose','proposeGroup'].includes(action?.op))throw Error('Proposals only.')
    db.exec('BEGIN IMMEDIATE')
    try{
      const m=readManifest(),key=cityKey(m),prev=state(m)
      if(snapshot!==m.id||revision!==prev.revision)throw Error('Map changed. Refresh the current revision before retrying.')
      db.prepare('INSERT OR IGNORE INTO plans VALUES(?,0,0)').run(key)
      db.prepare("INSERT OR IGNORE INTO history VALUES(?,0,'[]')").run(key)
      let {cursor}=db.prepare('SELECT cursor FROM plans WHERE city=?').get(key),focus
      if(action?.op==='undo'||action?.op==='redo'){
        if(!prev[action.op])throw Error('No history in that direction.')
        cursor+=action.op==='undo'?-1:1
      }else{
        const result=mutate(loadCity(m),prev.features,action,author)
        focus=result.focus
        db.prepare('DELETE FROM history WHERE city=? AND step>?').run(key,cursor)
        db.prepare('INSERT INTO history VALUES(?,?,?)').run(key,++cursor,JSON.stringify(result.features))
        db.prepare('DELETE FROM history WHERE city=? AND step<?').run(key,cursor-50)
      }
      if(readManifest().id!==snapshot)throw Error('Map changed during edit. Review the new save and retry.')
      db.prepare('UPDATE plans SET cursor=?, revision=revision+1 WHERE city=?').run(cursor,key)
      const result={...state(m),focus}
      db.exec('COMMIT')
      return result
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  function revision(m=readManifest()){
    return db.prepare('SELECT revision FROM plans WHERE city=?').get(cityKey(m))?.revision??0
  }
  return {state,apply,revision,close:()=>db.close()}
}
