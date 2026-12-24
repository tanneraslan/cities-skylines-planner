import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// base.mjs captures PLANNER_HOME at import time. Use a private root for both
// the map fixture and every SQLite connection, even with a real save installed.
const home = mkdtempSync(join(tmpdir(), 'planner-workspace-'))
const saved = { PLANNER_HOME: process.env.PLANNER_HOME, PLANNER_DEMO: process.env.PLANNER_DEMO }
process.env.PLANNER_HOME = home
beforeEach(() => { process.env.PLANNER_DEMO = '1' })
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
})
const { openWorkspace } = await import('../src/workspace.mjs')
const {reviewUpdates}=await import('../src/plan.mjs')
const {networkReport}=await import('../src/network-report.mjs')
const {loadCity}=await import('../src/base.mjs')

function fixture(t) {
  const directory = mkdtempSync(join(home, 'plan-'))
  const connections = new Set()
  const connect = () => {
    const db = openWorkspace(directory)
    connections.add(db)
    return db
  }
  t.after(() => { for (const db of connections) db.close() })
  const db = connect()
  const apply = (action, author, version = db.state()) =>
    db.apply({ revision: version.revision, snapshot: version.snapshot, action }, author)
  function reject(action, pattern, author, version) {
    const before = db.state()
    assert.throws(() => apply(action, author, version), pattern)
    assert.deepEqual(db.state(), before, 'failed operations must leave history and plan unchanged')
  }
  return { db, apply, reject, connect }
}

// Synthetic map with flat grade and three vertically separated alignments.
// The bounds also give one metre per legacy atlas pixel.
function activate(id, cityName = 'Cheboygan fixture') {
  process.env.PLANNER_DEMO = '0'
  const path = join(home, 'city')
  mkdirSync(path, { recursive: true })
  const write = (key, data) => writeFileSync(join(path, key), data)
  const network = [100, 110, 90].map((height, i) => ({
    kind: 'rails', pts: [-150, -50, 50, 150].flatMap(x => [x, height, -10 * i])
  }))
  write('edges.json', JSON.stringify(network))
  write('terrain.bin', Buffer.from(new Uint16Array(4).fill(100).buffer))
  write('water.bin', Buffer.from(new Float32Array(4).buffer))
  const dims = { width: 2, height: 2, scale: 1 }
  write('snapshot.json', JSON.stringify({
    version: 1, id, cityName, bounds: { minX: -532, maxX: 532, minZ: -533, maxZ: 533 },
    network: { path: 'edges.json', roads: 0, rails: network.length },
    terrain: { ...dims, path: 'terrain.bin', format: 'u16le' },
    water: { ...dims, path: 'water.bin', format: 'f32le' }
  }))
}

const pin = { op: 'create', name: 'Depot', kind: 'pin', points: [[0, 0]] }
const ink = { op: 'create', name: 'Siding', kind: 'sketch', points: [[0, 9], [0, 120]] }
const route = { op: 'propose', kind: 'rail', name: 'Lead', reason: 'Reach the grain elevator.' }
const statuses = state => state.features.map(f => f.status)
const get = (state, id) => state.features.find(f => f.id === id)

const dock={...pin,name:'Wharf',reason:'Serve barges.'}
const batch=(...items)=>({op:'proposeGroup',title:'Harbor',items})
const decision=(s,op='acceptGroup')=>({op,id:s.focus,members:get(s,s.focus).group.members})

test('coordinated review, decision and undo each occupy one revision',t=>{
  const {apply,reject}=fixture(t)
  const source=apply(ink)
  const lead={...route,sourceId:source.focus}
  reject(batch(lead,lead),/only once/i,'agent')
  reject(batch(lead,{...dock,points:[[1e9,0]]}),/boundary/i,'agent')
  reject(batch(...Array(13).fill(dock)),/12/,'agent')
  const s=apply(batch(lead,dock),'agent')
  assert.deepEqual(statuses(s),['draft','review','review'])
  assert.equal(s.revision,source.revision+1)
  reject(decision(s),/proposals only/i,'agent')
  reject(decision(s,'declineGroup'),/proposals only/i,'agent')
  reject({...decision(s),members:[s.focus]},/group changed/i)
  const a=apply(decision(s))
  assert.equal(a.revision,s.revision+1)
  assert.deepEqual(statuses(a),['archived','accepted','accepted'])
  assert.deepEqual(apply({op:'undo'}).features,s.features)
  assert.deepEqual(statuses(apply(decision(s,'declineGroup'))),['draft','declined','declined'])
  assert.deepEqual(apply({op:'undo'}).features,s.features)
  assert.deepEqual(apply({op:'undo'}).features,source.features)
})

test('a changed or individually resolved member disables group decisions',t=>{
  const {apply,reject}=fixture(t)
  const s=apply(batch(dock,dock),'agent')
  for(const op of ['edit','delete','accept','decline']){
    apply({op,id:s.focus,name:'Revision'})
    reject(decision(s),/group changed/i)
    reject(decision(s,'declineGroup'),/group changed/i)
    apply({op:'undo'})
  }
})

test('a stale second member rolls back the whole decision until rechecked',t=>{
  activate('first')
  const {apply,reject}=fixture(t)
  const s=apply(batch(dock,dock),'agent')
  activate('second')
  apply({op:'recheck',id:s.focus})
  reject(decision(s),/save changed/i)
  apply({op:'recheck',id:s.features[1].id})
  assert.deepEqual(statuses(apply(decision(s))),['accepted','accepted'])
})

test('complete imported groups remain reviewable and imports cannot expand a decision',t=>{
  const {apply}=fixture(t),other=fixture(t)
  const s=apply(batch(dock,dock),'agent')
  const restore=features=>other.apply({op:'import',document:{format:'city-plan/1',city:s.city,features}})
  restore(s.features)
  const more=restore([{...s.features[1],id:'injected'}])
  assert.equal(more.features[2].group,undefined)
  assert.deepEqual(statuses(other.apply(decision(s))),['accepted','accepted','review'])
})

test('a new group route never snaps to a host being replaced by a sibling',t=>{
  activate('retire')
  const {apply}=fixture(t)
  const host=apply({...route,points:[[-50,180],[50,180]],radius:0})
  apply({op:'accept',id:host.focus})
  const s=apply(batch({...route,sourceId:host.focus,points:[[-50,220],[50,220]]},
    {...route,points:[[50,181],[50,290]]}),'agent')
  assert.deepEqual(s.features.at(-1).snaps,[null,null])
})

test('a group preview sees sibling joins and crossings without writing history',t=>{
  activate('set-preview')
  const {apply,db}=fixture(t)
  const a=apply(batch(
    {...route,points:[[0,200],[160,200]],radius:0},
    {...route,points:[[160,200],[260,200]],radius:0},
    {...route,kind:'road',points:[[80,150],[80,250]],radius:0}
  ),'agent')
  const city=loadCity(),focusId=a.focus,original=structuredClone(a)
  const single=networkReport(city,a.features,{focusId,kind:'rail'})
  assert.equal(single.intersections.total,0)
  assert.equal(single.connections[1].degree,1)
  const check=networkReport(city,a.features,{focusId,kind:'rail',includeGroup:true})
  assert.deepEqual(check.scenario.members,a.features.map(f=>f.id))
  assert.equal(check.connections[1].degree,2)
  assert.equal(check.intersections.total,1)
  assert.equal(check.intersections.crossings[0].targetId,a.features[2].id)
  assert.equal(check.intersections.crossings[0].status,'at-grade')
  assert.deepEqual(a,original)
  assert.deepEqual(db.state().features,a.features)
  assert.equal(db.revision(),a.revision)
  const accepted=apply(decision(a))
  const real=networkReport(city,accepted.features,{focusId,kind:'rail'})
  assert.deepEqual(check.connections,real.connections)
  assert.deepEqual(check.intersections,real.intersections)
})

test('the set preview removes a replaced road and refuses stale or partial sets',t=>{
  activate('original')
  const {apply}=fixture(t)
  const road={...route,kind:'road',radius:0}
  const id=apply({...road,points:[[80,150],[80,250]]}).focus
  apply({op:'accept',id})
  const a=apply(batch({...route,points:[[0,200],[160,200]],radius:0},
    {...road,sourceId:id,points:[[170,150],[170,250]]}),'agent')
  const opts={focusId:a.focus,includeGroup:true}
  assert.equal(networkReport(loadCity(),a.features,{focusId:a.focus}).intersections.total,1)
  assert.equal(networkReport(loadCity(),a.features,opts).intersections.total,0)
  assert.throws(()=>networkReport(loadCity(),a.features.slice(0,-1),opts),/group changed/i)
  activate('newer')
  assert.throws(()=>networkReport(loadCity(),a.features,opts),/save changed/i)
})

test('SQLite writers reject stale reads and undo branches retain monotonic revisions', t => {
  const { db, apply, reject, connect } = fixture(t)
  const second = connect(), initial = second.state()
  assert.equal(initial.revision, 0)
  assert.equal(initial.undo || initial.redo, false)
  reject({ op: 'undo' }, /history/i)
  const a = apply(pin)
  assert.equal(a.revision, 1)
  assert.equal(second.revision(), 1)
  assert.throws(() => second.apply({ ...initial, action: ink }), /refresh|changed/i)
  assert.deepEqual(second.state().features, a.features)
  const b = second.apply({ ...second.state(), action: ink })
  const undo = apply({ op: 'undo' })
  assert.equal(undo.revision, 3)
  assert.deepEqual(undo.features, a.features)
  assert.ok(undo.redo && undo.undo)
  reject(pin, /refresh|changed/i, undefined, a)
  reject({ ...pin, points: [] }, /point|small/i)
  const redo = apply({ op: 'redo' })
  assert.deepEqual(redo.features, b.features)
  apply({ op: 'undo' })
  const branch = apply({ ...pin, name: 'A different depot' })
  assert.equal(branch.redo, false)
  assert.equal(branch.revision, 6)
  reject({ op: 'redo' }, /history/i)
  assert.deepEqual(connect().state(), db.state())
})

test('history retains the last 50 backward steps and can redo all retained changes', t => {
  const { db, apply, reject } = fixture(t)
  for (let i = 0; i < 52; i++) apply({ ...pin, name: 'Depot ' + i })
  const before = db.state()
  for (let i = 0; i < 50; i++) apply({ op: 'undo' })
  assert.equal(db.state().features.length, 2)
  assert.equal(db.state().undo, false)
  reject({ op: 'undo' }, /history/i)
  for (let i = 0; i < 50; i++) apply({ op: 'redo' })
  assert.deepEqual(db.state().features, before.features)
  assert.equal(db.revision(), 152)
})

test('declining keeps the source, accepting archives it and closes sibling reviews together', t => {
  const { apply, reject } = fixture(t)
  const source = apply(ink)
  const proposal = { ...route, sourceId: source.focus, radius: 0 }
  const first = apply({ ...proposal, author: 'player', status: 'accepted' }, 'agent')
  assert.equal(get(first, first.focus).author, 'agent')
  assert.deepEqual(statuses(first), ['draft', 'review'])
  for (const op of ['accept', 'decline', 'edit', 'delete', 'undo', 'import', 'create'])
    reject({ op, id: first.focus }, /proposal/i, 'agent')
  reject({ ...proposal, sourceId: first.focus }, /draft|source/i, 'agent')
  const declined = apply({ op: 'decline', id: first.focus })
  assert.equal(declined.focus, source.focus)
  assert.deepEqual(declined.features[0], source.features[0])
  assert.deepEqual(statuses(declined), ['draft', 'declined'])
  reject({ op: 'accept', id: first.focus }, /resolved/i)
  const winner = apply(proposal, 'agent')
  const sibling = apply({ ...proposal, name: 'Alternative' })
  const accepted = apply({ op: 'accept', id: winner.focus })
  assert.deepEqual(statuses(accepted), ['archived', 'declined', 'accepted', 'declined'])
  reject({ op: 'accept', id: sibling.focus }, /resolved/i)
  reject(proposal, /draft|source/i, 'agent')
  assert.deepEqual(apply({ op: 'undo' }).features, sibling.features)
  assert.deepEqual(apply({ op: 'redo' }).features, accepted.features)
})

test('editing the source invalidates its pending revisions, deleting removes only live dependants', t => {
  const { apply, reject } = fixture(t)
  const id = apply(ink).focus
  const proposal = { ...route, sourceId: id }
  const first = apply(proposal, 'agent')
  const edited = apply({ op: 'edit', id, name: 'West spur', points: [[30, 30], [60, 60]], note: 'Shift east' })
  assert.deepEqual(statuses(edited), ['draft', 'declined'])
  assert.equal(get(edited, id).note, 'Shift east')
  reject({ op: 'accept', id: first.focus }, /resolved/i)
  apply(proposal, 'agent')
  const kept = apply(pin)
  const removed = apply({ op: 'delete', id })
  assert.deepEqual(removed.features.map(f => f.id), [first.focus, kept.focus])
  reject(proposal, /draft|source/i, 'agent')
  assert.deepEqual(apply({ op: 'undo' }).features, kept.features)
})

test('invalid proposals never advance the revision, including out-of-bounds handles and disconnected cubics', t => {
  const { reject } = fixture(t)
  const c = [[0, 0], [10, 0], [20, 0], [30, 0]]
  for (const [properties, message] of [
    [{}, /supply|source/i],
    [{ sourceId: 'gone' }, /draft|source/i],
    [{ points: [[1, 1], [1, 1]] }, /route/i],
    [{ points: [[0, 0], [4000, 0]] }, /boundary/i],
    [{ points: ink.points, reason: ' ' }, /small|reason/i],
    [{ kind: 'pin', points: ink.points }, /number|point/i],
    [{ kind: 'area', cubics: [c] }, /control|curve/i],
    [{ cubics: [c, c] }, /gap/i],
    [{ cubics: [[c[0], [0, 4000], c[2], c[3]]] }, /handle/i],
    [{ cubics: [c], radius: 60 }, /radius|big/i]
  ]) reject({ ...route, ...properties }, message, 'agent')
})

test('route edits rebuild anchors and review checks, then remove stale snap references', t => {
  const { apply, reject } = fixture(t)
  const pending = apply({ ...route, points: [[-809, 0], [-520, 0]] })
  const id = pending.focus
  const before = get(pending, id)
  assert.ok(before.analysis.length > 250)
  assert.equal(before.analysis.waterLength, 0)
  reject({ op: 'edit', id, name: before.name, points: ink.points }, /handle/i)
  const cubics = [[[-400, 0], [-100, 0], [0, 0], [200, 0]]]
  const edit = { op: 'edit', id, name: 'Crossing', cubics }
  const edited = get(apply(edit), id)
  assert.deepEqual(edited.points, [cubics[0][0], cubics[0][3]])
  assert.equal(edited.snaps, undefined)
  assert.equal(edited.analysis.length, 600)
  assert.ok(edited.analysis.issues.some(i => i.code === 'water'))
  const bridge = get(apply({ op: 'edit', id, mode: 'bridge', name: 'Lift bridge' }), id)
  assert.equal(bridge.analysis.maxGrade, null)
  assert.ok(bridge.analysis.waterLength > 0)
  assert.ok(!bridge.analysis.issues.some(i => i.code === 'water'))
})

test('saved rails snap by level and kind, and disabling snaps preserves the input', t => {
  activate('levels')
  const { apply } = fixture(t)
  const input = { ...route, radius: 15, points: ink.points }
  for (const [index, mode] of ['ground', 'bridge', 'tunnel'].entries()) {
    const result = apply({ ...input, mode }, 'agent')
    const f = get(result, result.focus)
    assert.equal(f.snaps[0].id, 'base-' + index)
    assert.equal(f.points[0][1], index * 10)
    assert.equal(f.snaps[1], null)
    assert.ok(f.analysis.issues.some(i=>i.code==='tee'))
    assert.ok(f.analysis.issues.some(i=>i.code==='open'))
    assert.equal(f.analysis.maxGrade, index === 0 ? 0 : null)
  }
  assert.deepEqual(apply({ ...input, kind: 'road' }).features.at(-1).snaps, [null, null])
  assert.deepEqual(apply({ ...input, radius: 0 }).features.at(-1).points, ink.points)
})

test('only accepted plan geometry is a snap target and replacements exclude their own source', t => {
  activate('in-plan')
  const { apply } = fixture(t)
  const trunk = apply({ ...ink, kind: 'rail', points: [[-150, 250], [150, 250]] })
  const input = { ...route, points: [[0, 253], [0, 425]], radius: 5 }
  const before = apply(input, 'agent')
  assert.deepEqual(get(before, before.focus).snaps, [null, null])
  apply({ op: 'accept', id: trunk.focus })
  const after = apply(input, 'agent')
  const tap = get(after, after.focus).snaps[0]
  assert.equal(tap.id, trunk.focus)
  assert.equal(tap.endpoint, null)
  assert.ok(Math.abs(tap.distance - 3) < 1e-6)
  const replacement = apply({ ...route, sourceId: trunk.focus }, 'agent')
  assert.deepEqual(get(replacement, replacement.focus).snaps, [null, null])
  assert.deepEqual(get(replacement, replacement.focus).points, trunk.features[0].points)
})

test('a review cannot silently retain a removed snap target', t => {
  activate('deleted-target')
  const {apply,reject}=fixture(t)
  const trunk=apply({...ink,kind:'rail',points:[[-150,250],[150,250]]})
  apply({op:'accept',id:trunk.focus})
  const branch=apply({...route,points:[[0,253],[0,425]],radius:5},'agent')
  apply({op:'delete',id:trunk.focus})
  reject({op:'accept',id:branch.focus},/target/)
})

function revise(id,alter){
  activate(id)
  const file=join(home,'city','edges.json')
  const edges=JSON.parse(readFileSync(file))
  writeFileSync(file,JSON.stringify(alter(edges)))
}

test('review refresh preview is read-only and selected checks are one player decision',t=>{
  activate('older')
  const {apply,db,reject}=fixture(t)
  const source=apply(ink)
  const s=apply(batch({...route,sourceId:source.focus},dock,dock),'agent')
  activate('latest')
  const before=db.state(),copy=structuredClone(before)
  const report=reviewUpdates(loadCity(),before)
  assert.deepEqual(before,copy)
  assert.equal(report.total,3)
  assert.equal(report.items[0].checks.previous,s.features[1].analysis.issueCount)
  assert.equal(report.items[1].checks,null)
  assert.ok(report.items.every(v=>v.canRefresh))
  const ids=report.items.slice(0,2).map(v=>v.id)
  const action={op:'refreshReviews',ids}
  reject(action,/only/i,'agent')
  reject({...action,ids:[...ids,source.focus]},/pending/)
  reject({...action,ids:ids.concat(ids)},/distinct/)
  const checked=apply(action)
  assert.equal(checked.revision,before.revision+1)
  assert.deepEqual(statuses(checked),['draft','review','review','review'])
  assert.deepEqual(checked.features.map(f=>f.snapshot),['older','latest','latest','older'])
  assert.deepEqual(checked.features[1].cubics,s.features[1].cubics)
  assert.deepEqual(checked.features[1].group,s.features[1].group)
  assert.equal(checked.features[1].sourceId,source.focus)
  assert.equal(reviewUpdates(loadCity(),checked).total,1)
  reject(action,/earlier/)
  assert.deepEqual(apply({op:'undo'}).features,before.features)
})

test('unmatched ties stay blocked even when a refresh requests dropped ties',t=>{
  activate('old-host')
  const {apply,db,reject}=fixture(t)
  const s=apply(batch(dock,{...route,points:[[-150,1],[-200,115]],radius:5}),'agent')
  revise('absent-host',([first,...rest])=>rest)
  const report=reviewUpdates(loadCity(),db.state())
  assert.equal(report.items[1].canRefresh,false)
  assert.match(report.items[1].reason,/moved|disappeared/i)
  reject({op:'refreshReviews',ids:s.features.map(f=>f.id),dropTies:true},/moved|disappeared/i)
  assert.deepEqual(db.state().features,s.features)
})

test('older review pages stay bounded',t=>{
  activate('prior')
  const {apply,db}=fixture(t)
  for(let i=0;i<3;i++)apply(batch(...Array(10).fill(dock)),'agent')
  activate('today')
  const city=loadCity(),s=db.state()
  assert.equal(reviewUpdates(city,s).items.length,25)
  assert.equal(reviewUpdates(city,s,25).items.length,5)
  assert.throws(()=>reviewUpdates(city,s,-1),/offset/)
})

test('recheck preserves design and rematches a reordered and reversed host without approving', t=>{
  activate('old-layout')
  const {apply,reject}=fixture(t)
  const design={limit:1,clearance:0,points:[0,1].map(fraction=>({fraction,height:100,transition:0}))}
  const original=apply({...route,points:[[-150,1],[-200,115]],radius:5,design},'agent')
  const id=original.focus,f=get(original,id)
  assert.equal(f.snaps[0].endpoint,'start')
  revise('reordered',([first,...other])=>[...other,{...first,pts:[9,6,3,0].flatMap(i=>first.pts.slice(i,i+3))}])
  reject({op:'recheck',id},/only/i,'agent')
  reject({op:'accept',id},/updated/)
  const checked=get(apply({op:'recheck',id}),id)
  assert.equal(checked.status,'review')
  assert.equal(checked.snapshot,'reordered')
  assert.equal(checked.snaps[0].id,'base-2')
  assert.equal(checked.snaps[0].endpoint,'end')
  assert.deepEqual(checked.cubics,f.cubics)
  assert.deepEqual(checked.design,design)
  assert.deepEqual(get(apply({op:'undo'}),id),f)
  apply({op:'redo'})
  assert.equal(get(apply({op:'accept',id}),id).status,'accepted')
})

test('ambiguous or displaced saved decks cannot inherit a junction via their array position', t=>{
  activate('old-host')
  const {apply,reject}=fixture(t)
  const original=apply({...route,points:ink.points,radius:15},'agent')
  const id=original.focus
  revise('ambiguous',([a,b])=>[a,b,a])
  reject({op:'recheck',id},/multiple/i)
  revise('displaced',([a,b])=>[{...a,pts:a.pts.map((n,i)=>i%3===1?n+1:n)},b])
  reject({op:'recheck',id},/moved/)
  const detached=get(apply({op:'recheck',id,dropTies:true}),id)
  assert.equal(detached.snaps,undefined)
  assert.equal(detached.status,'review')
  assert.deepEqual(detached.cubics,get(original,id).cubics)
})

test('accept rejects a design that misses a tied deck vertically',t=>{
  activate('invalid-tie')
  const {apply,reject}=fixture(t)
  const design={limit:1,clearance:0,points:[0,1].map(fraction=>({fraction,height:105,transition:0}))}
  const proposal=apply({...route,points:ink.points,radius:15,design},'agent')
  reject({op:'accept',id:proposal.focus},/height/)
})

test('an updated save preserves city history and rejects both stale writes and outstanding reviews', t => {
  activate('save-one')
  const { db, apply, reject } = fixture(t)
  const id = apply(ink).focus
  const proposal = { ...route, sourceId: id }
  const review = apply(proposal, 'agent')
  activate('save-two')
  assert.deepEqual(db.state().features, review.features)
  assert.equal(db.revision(), review.revision)
  reject(proposal, /refresh|changed/i, 'agent', review)
  reject({ op: 'accept', id: review.focus }, /save|updated/i)
  const fresh = apply(proposal, 'agent')
  const done = apply({ op: 'accept', id: fresh.focus })
  assert.deepEqual(statuses(done), ['archived', 'declined', 'accepted'])
  activate('other-save', 'Other city')
  assert.equal(db.state().revision, 0)
  assert.deepEqual(db.state().features, [])
  apply(pin)
  activate('save-three')
  assert.deepEqual(db.state().features, done.features)
})

function restore(city, features) {
  return { op: 'import', document: { format: 'city-plan/1', city, features } }
}

test('vertical revisions keep horizontal geometry and validated snap intent through export', t => {
  activate('vertical-roundtrip')
  const {apply,reject}=fixture(t)
  const input=apply({...route,mode:'bridge',points:ink.points,radius:15},'agent')
  const original=get(apply({op:'accept',id:input.focus}),input.focus)
  const design={limit:1,clearance:5,points:[0,1].map(fraction=>({height:110,transition:0,fraction}))}
  const revision=apply({...route,sourceId:original.id,design},'agent')
  const edited=get(revision,revision.focus)
  assert.equal(edited.mode,'bridge')
  assert.deepEqual(edited.cubics,original.cubics)
  assert.deepEqual(edited.snaps,original.snaps)
  assert.equal(edited.analysis.maxGrade,0)
  apply({op:'delete',id:original.id})
  const bad=structuredClone(revision.features)
  bad[0].snaps[0].point=[0,80]
  reject(restore(revision.city,bad),/detached/)
  const imported=apply(restore(revision.city,revision.features))
  assert.deepEqual(get(imported,edited.id).snaps,edited.snaps)
  assert.deepEqual(get(imported,edited.id).design,design)
  assert.deepEqual(statuses(apply({op:'accept',id:edited.id})),['archived','accepted'])
  reject({...route,kind:'pin',points:[[0,0]],design},/Vertical/)
})

test('native imports merge by ID without overwrites, fail atomically and undo as one change', t => {
  const { apply, reject } = fixture(t)
  const { city, features: [depot] } = apply(pin)
  const east = { ...depot, id: 'east', name: 'East station' }
  const west = { ...depot, id: 'west', name: 'West station' }
  const importPlan = restore(city, [{ ...depot, name: 'Old name' }, east, east, west])
  reject(restore('Other city', [east]), /match|city/i)
  reject({ op: 'import', document: { ...importPlan.document, bounds: { minX: -999 } } }, /bounds/i)
  reject(restore(city, [east, { ...west, points: [[5000, 0]] }]), /boundary/i)
  const imported = apply(importPlan)
  assert.deepEqual(imported.features, [depot, east, west])
  reject(importPlan, /no new|existing/i)
  assert.deepEqual(apply({ op: 'undo' }).features, [depot])
  assert.deepEqual(apply({ op: 'redo' }).features, imported.features)
})

test('import cannot relink a review to a missing, resolved, self-referencing or changed source', t => {
  const origin = fixture(t)
  const original = origin.apply(ink)
  const id = original.focus
  const { city, features: [source, review] } = origin.apply({ ...route, sourceId: id }, 'agent')
  const { apply, reject } = fixture(t)
  reject(restore(city, [review]), /source/i)
  reject(restore(city, [{ ...source, status: 'archived' }, review]), /source/i)
  reject(restore(city, [{ ...review, sourceId: review.id }]), /source/i)
  const current = { ...source, points: [[0, 99], [10, 100]] }
  apply(restore(city, [current]))
  reject(restore(city, [source, review]), /source/i)
  assert.deepEqual(apply({ op: 'undo' }).features, [])
  const valid = apply(restore(city, [source, { ...review, analysis: { length: -1 } }]))
  assert.deepEqual(statuses(valid), ['draft', 'review'])
  assert.deepEqual(get(valid, review.id).analysis, review.analysis)
  assert.deepEqual(statuses(apply({ op: 'accept', id: review.id })), ['archived', 'accepted'])
})

test('Cheboygan v1 atlas migration maps corners and retains planned corridors and player changes', t => {
  const { apply, reject } = fixture(t)
  const line = {
    id: 'original', status: 'Built', kind: 'line', layer: 'rail', name: 'South main',
    pts: [[109, 62], [641, 595], [1173, 1128]]
  }
  const document = {
    type: 'cheboygan-plan', version: 1, changes: { revised: true },
    features: [
      line,
      { ...line, id: 'revised', layer: 'streets' },
      { ...line, id: 'station', kind: 'point', pts: [[641, 595]] },
      { ...line, id: 'pier', layer: 'former', status: 'Abandoned', note: 'Keep the row' },
      { ...line, id: 'dock', kind: 'area', status: 'Planned', pts: [[600, 590], [640, 590], [600, 650]] },
      { ...line, id: 'trace', layer: 'other', status: 'Proposed' }
    ]
  }
  const migrate = { op: 'import', document }
  reject(migrate, /cheboygan/i)
  activate('wrong', 'Other city')
  reject(migrate, /cheboygan/i)
  activate('legacy')
  reject({ ...migrate, document: { ...document, version: 2 } }, /version/i)
  const imported = apply(migrate)
  assert.deepEqual(imported.features.map(f => [f.id, f.kind, f.status]), [
    ['legacy-revised', 'road', 'accepted'],
    ['legacy-station', 'pin', 'accepted'],
    ['legacy-pier', 'rail', 'draft'],
    ['legacy-dock', 'area', 'draft'],
    ['legacy-trace', 'sketch', 'draft']
  ])
  assert.ok(imported.features.every(f => f.author === 'legacy' && f.snapshot === 'legacy'))
  const pier = get(imported, 'legacy-pier')
  assert.match(pier.note, /approximate registration.*Keep the row/i)
  assert.equal(pier.category, 'former')
  assert.deepEqual(pier.points, [[-532, -533], [0, 0], [532, 533]])
  assert.equal(pier.cubics.length, 2)
  assert.deepEqual(pier.cubics[0][3], pier.cubics[1][0])
  reject(migrate, /no new|existing/i)
})

test('intentional ends survive fitting, approval, save changes and plan round trips',t=>{
  activate('stubs')
  const {apply,reject}=fixture(t)
  const points=[[-120,3],[0,80],[120,4]]
  const draft=apply({op:'create',kind:'rail',name:'Bulk siding',points,openEnds:['end']})
  const proposed=apply({...route,sourceId:draft.focus},'agent')
  const item=get(proposed,proposed.focus)
  assert.equal(item.snaps[0].id,'base-0')
  assert.equal(item.snaps[1],null)
  assert.deepEqual(item.cubics.at(-1)[3],points[2])
  assert.ok(!item.analysis.issues.some(i=>i.code==='gap'))
  reject({op:'edit',id:item.id,name:item.name,openEnds:['start']},/attached/)
  const accepted=apply({op:'accept',id:item.id})
  const other=fixture(t)
  const imported=other.apply({op:'import',document:{format:'city-plan/1',city:accepted.city,features:accepted.features}})
  assert.deepEqual(get(imported,item.id).openEnds,['end'])
  activate('stubs-2')
  const refreshed=apply({op:'recheck',id:item.id})
  assert.deepEqual(get(refreshed,item.id).openEnds,['end'])
  const reset=apply({...route,sourceId:item.id,openEnds:[]},'agent')
  assert.equal(get(reset,reset.focus).snaps[1].id,'base-0')
  assert.deepEqual(apply({op:'undo'}).features,refreshed.features)
})

test('stub flags reject loops, duplicate selections and non-routes, without hiding track conflicts',t=>{
  activate('stub-contact')
  const {apply,reject}=fixture(t)
  reject({...pin,openEnds:['end']},/rail/)
  reject({...route,points:[[0,0],[50,40],[0,0]],openEnds:['start']},/closed/)
  reject({...route,points:ink.points,openEnds:['end','end']},/distinct/)
  const review=apply({...route,points:[[-150,0],[-150,200]],openEnds:['start','end']})
  assert.ok(get(review,review.focus).analysis.issues.some(i=>i.code==='stub-contact'))
  const edit=apply({op:'edit',id:review.focus,name:route.name,openEnds:[]})
  assert.ok(get(edit,review.focus).analysis.issues.some(i=>i.code==='open'))
})
