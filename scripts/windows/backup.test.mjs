import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile, link, unlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openWorkspace } from '../../src/workspace.mjs'
import { publish,verify } from '../../tools/saves/publish.mjs'
import { runBackup } from './backup.mjs'

const script=fileURLToPath(new URL('backup.mjs',import.meta.url))
async function fixture(t) {
  const base=await mkdtemp(join(tmpdir(),'planner-recovery-'))
  t.after(()=>rm(base,{recursive:true,force:true,maxRetries:3}))
  const home=join(base,'old'), out=join(base,'backup'), next=join(base,'new')
  await mkdir(home)
  return {base,home,out,next}
}
async function snapshot(home) {
  const decodeFn=()=>({terrain:Buffer.alloc(32),water:Buffer.alloc(64),bounds:{minX:-2,maxX:2,minZ:-2,maxZ:2},
    seaLevel:0,network:[],prefabs:[],waterways:[],unresolved:0})
  const {manifest}=await publish(join(home,'city'),{cityName:'Example',data:Buffer.from('example')},{modifiedMs:1,decodeFn})
  Object.assign(manifest.terrain,{width:4,height:4})
  Object.assign(manifest.water,{width:4,height:4})
  await writeFile(join(home,'city','snapshot.json'),JSON.stringify(manifest))
  return manifest
}

test('Windows bundle rehearsal preserves active snapshot, separate profiles, notes, SQLite WAL and undo/redo',async t=>{
  const {home,out,next}=await fixture(t)
  const profile=join(home,'profiles','a'.repeat(24))
  openWorkspace(profile).close()
  openWorkspace(join(home,'windows-demo')).close()
  openWorkspace(home).close()
  const m=await snapshot(home)
  const notes='[]\n'
  await writeFile(join(home,'asset-reviews.json'),notes)
  await writeFile(join(home,'example.cok'),'synthetic save must stay out')
  await mkdir(join(home,'city','versions','unrelated'))
  await writeFile(join(home,'city','versions','unrelated','old.txt'),'unused')
  const key=JSON.stringify([false,'Example',-2,2,-2,2])
  const db=new DatabaseSync(join(home,'plans.sqlite'))
  try {
    db.exec('PRAGMA wal_autocheckpoint=0')
    db.prepare('INSERT INTO plans VALUES(?,?,?)').run(key,8,1)
    for(const [i,body] of ['[]','[{"name":"Sketch"}]','[{"name":"Revision"}]'].entries())
      db.prepare('INSERT INTO history VALUES(?,?,?)').run(key,i,body)
    const report=execFileSync(process.execPath,[script,'create','--home',home,'--out',out],{encoding:'utf8'})
    assert.match(report,/"databases":3/)
  } finally { db.close() }
  assert.deepEqual(await readdir(profile),['plans.sqlite'])
  assert.deepEqual(await readdir(join(home,'windows-demo')),['plans.sqlite'])
  assert.deepEqual(await runBackup('verify',{from:out}),{databases:3,profiles:3,snapshots:1,reviewFiles:1})
  execFileSync(process.execPath,[script,'restore','--from',out,'--home',next])
  assert.equal((await verify(join(next,'city'))).id,m.id)
  assert.deepEqual(await readdir(join(next,'city','versions')),[m.id])
  assert.equal(await readFile(join(next,'asset-reviews.json'),'utf8'),notes)
  for(const dir of [out,next]) assert.ok(!(await readdir(dir,{recursive:true})).some(f=>/\.cok$|-wal$|-shm$/.test(f)))
  const restored=openWorkspace(next)
  try {
    const state=restored.state(m)
    assert.equal(state.revision,8)
    assert.equal(state.features[0].name,'Sketch')
    assert.ok(state.undo && state.redo)
  } finally { restored.close() }
  const history=new DatabaseSync(join(next,'plans.sqlite'),{readOnly:true})
  try { assert.equal(history.prepare('SELECT count(*) AS n FROM history').get().n,3) }
  finally { history.close() }
})

test('rejects existing and nested destinations and corrupt members without partial publication',async t=>{
  const {base,home,out,next}=await fixture(t)
  const m=await snapshot(home)
  await runBackup('create',{home,out})
  await assert.rejects(runBackup('create',{home,out}),/exists/)
  await assert.rejects(runBackup('create',{home,out:join(home,'inside')}),/outside/)
  await mkdir(next)
  await writeFile(join(next,'keep'),'safe')
  await assert.rejects(runBackup('restore',{from:out,home:next}),/exists/)
  assert.equal(await readFile(join(next,'keep'),'utf8'),'safe')
  await writeFile(join(out,'city',m.water.path),'bad')
  await assert.rejects(runBackup('verify',{from:out}),/Corrupt/)
  await assert.rejects(runBackup('restore',{from:out,home:join(base,'never')}),/Corrupt/)
  assert.deepEqual((await readdir(base)).sort(),['backup','new','old'])
})

test('rejects untrusted paths even when the backup index checksum was recomputed',async t=>{
  const {home,out,next}=await fixture(t)
  await snapshot(home)
  await runBackup('create',{home,out})
  const manifest=join(out,'city','snapshot.json')
  const m=JSON.parse(await readFile(manifest))
  m.network.path='../../other.json'
  await writeFile(manifest,JSON.stringify(m))
  await assert.rejects(runBackup('restore',{from:out,home:next}),/Unsafe/)
  const index=join(out,'planner-backup.json')
  const data=JSON.parse(await readFile(index))
  data.profiles[0].slot='../old'
  const raw=JSON.stringify(data)
  await writeFile(index,raw)
  await writeFile(join(out,'planner-backup.sha256'),createHash('sha256').update(raw).digest('hex'))
  await assert.rejects(runBackup('verify',{from:out}),/manifest/)
})

test('refuses linked members, junctions, inconsistent SQLite cursors and broken reviews',async t=>{
  const {base,home,out}=await fixture(t)
  const outside=join(base,'other')
  await mkdir(outside)
  await symlink(outside,join(home,'city'),process.platform==='win32'?'junction':'dir')
  await assert.rejects(runBackup('create',{home,out}),/junctions/)
  await unlink(join(home,'city'))
  const notes=join(home,'asset-reviews.json')
  await writeFile(notes,'[]')
  await link(notes,join(outside,'alias'))
  await assert.rejects(runBackup('create',{home,out}),/linked/)
  await unlink(join(outside,'alias'))
  await writeFile(notes,'[{}]')
  await assert.rejects(runBackup('create',{home,out}),/reviews/)
  await unlink(notes)
  openWorkspace(home).close()
  const db=new DatabaseSync(join(home,'plans.sqlite'))
  try { db.exec("INSERT INTO plans VALUES('row',2,2)") } finally { db.close() }
  await assert.rejects(runBackup('create',{home,out}),/cursor/)
})

test('detects modified databases, index corruption and an active snapshot lock before publication',async t=>{
  const {base,home,out,next}=await fixture(t)
  openWorkspace(home).close()
  await snapshot(home)
  const lock=join(home,'city','.planner-sync.lock')
  await writeFile(lock,'active')
  await assert.rejects(runBackup('create',{home,out}),/locked/)
  await unlink(lock)
  await runBackup('create',{home,out})
  await writeFile(join(out,'plans.sqlite'),'modified')
  await assert.rejects(runBackup('restore',{from:out,home:next}),/index/)
  await writeFile(join(out,'planner-backup.sha256'),'0'.repeat(64))
  await assert.rejects(runBackup('verify',{from:out}),/checksum/)
  assert.deepEqual((await readdir(base)).sort(),['backup','old'])
})
