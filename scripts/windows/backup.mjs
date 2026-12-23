// One-way offline copies. No game discovery, recursive source copy or archive extraction.
import { backup, DatabaseSync } from 'node:sqlite'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { parseArgs, isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { reviews } from '../../src/reviews.mjs'
import { dataRoot } from '../../src/base.mjs'
import { verify } from '../../tools/saves/publish.mjs'

const MiB=1024**2
const indexName='planner-backup.json'
const marker='planner-backup.sha256'
const id=/^[0-9a-f]{24}$/
const hash=z.string().regex(/^[0-9a-f]{64}$/)
const descriptor=z.strictObject({
  slot:z.union([z.literal('primary'),z.literal('windows-demo'),z.string().regex(id)]),
  database:hash.optional(),reviews:hash.optional(),snapshot:hash.optional()
})
const schema=z.strictObject({format:z.literal('planner-backup/1'),profiles:z.array(descriptor).min(1).max(256)})
const required=['network','water','terrain','waterways','prefabs']
const optional=['places','lines','districts','paths','zoning','utilities']
const sha=data=>createHash('sha256').update(data).digest('hex')
const fail=msg=>{throw Error(msg)}
const check=(ok,msg)=>{if(!ok)fail(msg)}
const pathFor=(root,slot)=>slot==='primary'?root:slot==='windows-demo'?join(root,slot):join(root,'profiles',slot)
const info=file=>lstat(file).catch(e=>{if(e.code==='ENOENT')return null;throw e})

async function directory(path) {
  check(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(path),'Use a local drive.')
  const root=parse(path).root
  let current=root
  for(const part of path.slice(root.length).split(sep).filter(Boolean)) {
    current=join(current,part)
    check((await info(current))?.isDirectory(),'Expected a local directory without links or junctions.')
  }
}
async function regular(path,max) {
  const s=await info(path)
  check(s?.isFile() && s.nlink===1 && s.size<=max,'Missing, linked or oversized backup member.')
  return s
}
async function bytes(path,max) {
  await regular(path,max)
  return readFile(path)
}
async function digest(path) {
  const h=createHash('sha256'), f=await open(path,'r')
  try { for await(const chunk of f.createReadStream({autoClose:false})) h.update(chunk) }
  finally { await f.close() }
  return h.digest('hex')
}
async function duplicate(source,target,max) {
  const a=await regular(source,max)
  await copyFile(source,target,constants.COPYFILE_EXCL)
  const b=await regular(source,max)
  check(a.dev===b.dev && a.ino===b.ino && a.size===b.size && a.mtimeMs===b.mtimeMs && a.ctimeMs===b.ctimeMs,
    'Source changed while copying. Stop all writers and retry.')
}
function inspectDatabase(path,normalize=false) {
  const db=new DatabaseSync(path,{readOnly:!normalize})
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    if(normalize) db.exec('PRAGMA journal_mode=DELETE')
    db.exec('PRAGMA query_only=ON')
    const ddl=db.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name').all()
      .map(row=>row.sql.replace(/\s+/g,'').toLowerCase())
    check(isDeepStrictEqual(ddl,[
      'createtablehistory(citytext,stepinteger,bodytextnotnull,primarykey(city,step))',
      'createtableplans(citytextprimarykey,revisioninteger,cursorinteger)'
    ]),'Unsupported planner database schema.')
    check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','Database integrity check failed.')
    check(!db.prepare("SELECT 1 FROM plans p WHERE NOT EXISTS (SELECT 1 FROM history h WHERE h.city=p.city AND h.step=p.cursor) OR typeof(p.revision)!='integer' OR p.revision<0 LIMIT 1").get(),
      'Missing history cursor or invalid revision.')
    check(!db.prepare("SELECT 1 FROM history h WHERE NOT EXISTS (SELECT 1 FROM plans p WHERE h.city=p.city) OR NOT json_valid(h.body) OR json_type(h.body)!='array' LIMIT 1").get(),
      'Invalid plan history.')
  } finally { db.close() }
}
async function copyHistory(src,dest,create) {
  await regular(src,2048*MiB)
  for(const suffix of ['-wal','-shm','-journal']) {
    if(!await info(src+suffix)) continue
    check(create,'Unexpected SQLite sidecar in backup.')
    await regular(src+suffix,2048*MiB)
  }
  if(create) {
    // Even a read-only WAL connection can create -shm and -wal files. Copy
    // the stable main file and any committed WAL to our private staging
    // directory first. SQLite rebuilds its own transient WAL index there.
    const scratch=dest+'.source'
    check(!(await info(src+'-journal'))?.size,'Recover the SQLite journal in the original planner before backup.')
    async function stamp() {
      return Promise.all(['','-wal','-journal'].map(async suffix=>{
        const s=await info(src+suffix)
        return s && [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs]
      }))
    }
    const start=await stamp()
    await duplicate(src,scratch,2048*MiB)
    if(start[1]) await duplicate(src+'-wal',scratch+'-wal',2048*MiB)
    check(isDeepStrictEqual(start,await stamp()),'Database changed during backup.')
    const db=new DatabaseSync(scratch,{readOnly:true})
    try {
      db.exec('PRAGMA trusted_schema=OFF')
      await backup(db,dest)
    } finally { db.close() }
    for (const suffix of ['','-shm','-wal']) if(await info(scratch+suffix)) await unlink(scratch+suffix)
    inspectDatabase(dest,true)
  } else {
    await duplicate(src,dest,2048*MiB)
  }
  await regular(dest,2048*MiB)
  return digest(dest)
}

async function copySnapshot(source,dest) {
  await directory(source)
  check(!await info(join(source,'.planner-sync.lock')),'Snapshot is locked. Stop the watcher first.')
  const manifest=join(source,'snapshot.json')
  const raw=await bytes(manifest,MiB), m=JSON.parse(raw)
  check(m?.version===1 && typeof m.id==='string' && /^[0-9a-f]{32}$/.test(m.id) &&
    typeof m.cityName==='string' && m.cityName.trim(),'Invalid snapshot metadata.')
  const keys=[...required,...optional.filter(k=>Object.hasOwn(m,k))]
  for(const [key,value] of Object.entries(m)) if(value?.path) check(keys.includes(key),'Unsupported snapshot member.')
  const from=join(source,'versions',m.id),to=join(dest,'versions',m.id)
  await directory(from)
  await mkdir(to,{recursive:true})
  for(const key of keys) {
    const file=key+(['terrain','water'].includes(key)?'.bin':'.json')
    check(m[key]?.path==='versions/'+m.id+'/'+file,'Unsafe snapshot member path.')
    await duplicate(join(from,file),join(to,file),512*MiB)
  }
  await writeFile(join(dest,'snapshot.json'),raw,{flag:'wx',flush:true})
  await verify(dest)
  check(raw.equals(await bytes(manifest,MiB)),'Active snapshot changed during copy.')
  await writeFile(join(to,'.planner-cache.json'),raw,{flag:'wx',flush:true})
  return sha(raw)
}

async function discover(root) {
  const slots=['primary']
  if(await info(join(root,'windows-demo'))) slots.push('windows-demo')
  const profiles=join(root,'profiles')
  if(await info(profiles)) {
    await directory(profiles)
    for(const slot of (await readdir(profiles)).sort()) if(id.test(slot)) slots.push(slot)
  }
  check(slots.length<=256,'Too many profiles. Back up individual homes separately.')
  return slots
}
async function readIndex(root) {
  const raw=await bytes(join(root,indexName),MiB)
  check((await bytes(join(root,marker),64)).toString()===sha(raw),'Backup index checksum mismatch.')
  const parsed=schema.safeParse(JSON.parse(raw))
  check(parsed.success,'Unrecognized backup manifest.')
  const list=parsed.data.profiles
  check(new Set(list.map(row=>row.slot)).size===list.length,'Duplicate profile identifier.')
  return list
}

async function stage(source,dest,create) {
  const expected=create?null:await readIndex(source)
  const slots=create?await discover(source):expected.map(row=>row.slot)
  const profiles=[]
  for(const slot of slots) {
    const src=pathFor(source,slot),to=pathFor(dest,slot)
    await directory(src)
    const row={slot},db=join(src,'plans.sqlite'),notes=join(src,'asset-reviews.json'),city=join(src,'city')
    const hasDb=!!await info(db),hasNotes=!!await info(notes)
    if(await info(city)) await directory(city)
    const hasCity=!!await info(join(city,'snapshot.json'))
    if(!hasDb && !hasNotes && !hasCity) continue
    await mkdir(to,{recursive:true})
    if(hasDb) row.database=await copyHistory(db,join(to,'plans.sqlite'),create)
    if(hasNotes) {
      const raw=await bytes(notes,32*MiB)
      check(reviews.safeParse(JSON.parse(raw.toString().replace(/^\uFEFF/,''))).success,'Invalid asset reviews.')
      await writeFile(join(to,'asset-reviews.json'),raw,{flag:'wx',flush:true})
      row.reviews=sha(raw)
    }
    if(hasCity) row.snapshot=await copySnapshot(city,join(to,'city'))
    profiles.push(row)
  }
  check(profiles.length,'No planner data found.')
  if(create) {
    const raw=Buffer.from(JSON.stringify(schema.parse({format:'planner-backup/1',profiles}),null,2))
    await writeFile(join(dest,indexName),raw,{flag:'wx',flush:true})
    await writeFile(join(dest,marker),sha(raw),{flag:'wx',flush:true})
  } else {
    check(isDeepStrictEqual(expected,profiles),'Backup contents do not match the index.')
    for(const row of profiles) if(row.database) inspectDatabase(join(pathFor(dest,row.slot),'plans.sqlite'))
  }
  return {profiles:profiles.length,databases:profiles.filter(p=>p.database).length,
    snapshots:profiles.filter(p=>p.snapshot).length,reviewFiles:profiles.filter(p=>p.reviews).length}
}

export async function runBackup(command,{home,from,out}={}) {
  const create=command==='create',verifyOnly=command==='verify'
  check(create?out&&!from:verifyOnly?from&&!home&&!out:command==='restore'&&from&&home&&!out,
    'Use create --out NEW [--home SOURCE], verify --from BACKUP or restore --from BACKUP --home NEW.')
  const source=resolve(create?home||dataRoot:from)
  const target=verifyOnly?null:resolve(create?out:home)
  const parent=target?dirname(target):resolve(tmpdir())
  await directory(source)
  await directory(parent)
  if(target) {
    const rel=relative(source,target)
    check(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep),'Choose a destination outside the source.')
    check(!await info(target),'Destination already exists. Choose a new folder.')
  }
  const prefix='.planner-stage-'
  const temp=await mkdtemp(join(parent,prefix))
  try {
    const summary=await stage(source,temp,create)
    if(target) {
      check(!await info(target),'Destination appeared while staging. Choose a new folder.')
      await rename(temp,target)
    }
    return summary
  } finally {
    if(dirname(temp)===parent && basename(temp).startsWith(prefix) && (await info(temp))?.isDirectory())
      await rm(temp,{recursive:true,force:true,maxRetries:3})
  }
}

if(import.meta.main) {
  try {
    const {positionals,values}=parseArgs({allowPositionals:true,options:{
      home:{type:'string'},out:{type:'string'},from:{type:'string'}
    }})
    check(positionals.length===1,'Choose create, verify or restore.')
    const result=await runBackup(positionals[0],values)
    console.log('Verified planner data',JSON.stringify(result))
  } catch(error) {
    console.error(error.code||error instanceof SyntaxError?'Backup operation failed. Check input format, access and free space.':error.message)
    process.exitCode=1
  }
}
