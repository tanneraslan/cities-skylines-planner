import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createProject, commit, projectDrawing } from './resolver.mjs'

const bounds=[-50,-50,50,50]
const pin=name=>({name,kind:'pin',mode:'ground',points:[[4,5]]})
function fixture() {
  const p=createProject({projectId:randomUUID(),frameId:randomUUID(),bounds})
  const featureId=randomUUID()
  for(const [who,role] of [['a','owner'],['b','editor'],['c','viewer']]) p.members.set(who,{role,grantId:randomUUID()})
  const op=(who,base,name,extra={})=>({
    v:1,projectId:p.projectId,frameId:p.frameId,grantId:p.members.get(who).grantId,
    opId:randomUUID(),featureId,base,...(name?{action:'put',drawing:pin(name)}:{action:'delete'}),...extra
  })
  return {p,op,featureId}
}

test('projection strips private fields at every level and rejects unapproved data',()=>{
  const source={...pin('Line'),kind:'transit',status:'accepted',id:'local',note:'private',
    points:[[0,1],[2,3]],analysis:{},transport:{type:'bus',code:'7',color:'#000000',cargo:false,
      stops:[{index:0,name:'A',localId:'private'},{index:1,name:'B'}],internal:'private'}}
  const drawing=projectDrawing(source,bounds)
  assert.deepEqual(Object.keys(drawing).sort(),['kind','mode','name','points','transport'])
  assert.ok(!JSON.stringify(drawing).includes('private'))
  assert.throws(()=>projectDrawing({...source,status:'review'},bounds),/approval-required/)
  const {p,op}=fixture()
  drawing.transport.stops[0].path='unexpected'
  assert.throws(()=>commit(p,'a',op('a',0,null,{action:'put',drawing})))
  assert.throws(()=>commit(p,'a',op('a',0,'A',{actor:'owner'})))
  assert.throws(()=>commit(p,'a',op('a',0,null,{action:'put',drawing:{...pin('x'),points:[[55,1]]}})),/outside-frame/)
  assert.equal(p.sequence,0)
})

test('lost reply after another edit returns the original receipt without reverting the head',()=>{
  const {p,op,featureId}=fixture()
  const original=op('a',0,'A'), receipt=commit(p,'a',original)
  receipt.version=99
  commit(p,'b',op('b',1,'B'))
  assert.deepEqual(commit(p,'a',structuredClone(original)),{outcome:'applied',version:1,sequence:1})
  assert.throws(()=>commit(p,'a',{...original,drawing:pin('Changed')}),/operation-id-reused/)
  assert.equal(p.heads.get(featureId).value.name,'B')
  assert.equal(commit(p,'a',op('a',1,'B')).outcome,'identical')
  assert.equal(p.sequence,2)
  assert.throws(()=>commit(p,'a',op('a',4,'Future')),/future-version/)
})

test('concurrent offline edits fork once, explicit resolution uses the latest version',()=>{
  const {p,op,featureId}=fixture()
  commit(p,'a',op('a',0,'A'))
  commit(p,'a',op('a',1,'West'))
  const east=op('b',1,'East'), r=commit(p,'b',east)
  assert.equal(r.outcome,'conflict')
  assert.deepEqual(commit(p,'b',east),r)
  assert.equal(p.conflicts.size,1)
  assert.equal(p.heads.get(featureId).value.name,'West')
  const resolve={action:'resolve',conflictId:r.conflictId,choice:'apply'}
  commit(p,'a',op('a',2,'North'))
  assert.throws(()=>commit(p,'b',op('b',2,null,resolve)),/refresh-conflict/)
  const chosen=op('a',3,null,resolve)
  assert.equal(commit(p,'a',chosen).version,4)
  assert.equal(commit(p,'a',chosen).version,4)
  assert.equal(p.conflicts.size,0)
  assert.equal(p.heads.get(featureId).value.name,'East')
  assert.deepEqual(commit(p,'b',east),r)
  assert.equal(p.conflicts.size,0)
})

test('delete versus edit retains both intentions and disallows accidental resurrection',()=>{
  const {p,op,featureId}=fixture()
  commit(p,'a',op('a',0,'First'))
  commit(p,'a',op('a',1,'Updated'))
  const stale=commit(p,'b',op('b',1,null))
  assert.equal(p.conflicts.get(stale.conflictId).proposed,null)
  commit(p,'a',op('a',2,null,{action:'resolve',conflictId:stale.conflictId,choice:'apply'}))
  assert.equal(p.heads.get(featureId).value,null)
  assert.equal(commit(p,'b',op('b',1,null)).outcome,'identical')
  const edit=commit(p,'b',op('b',2,'Offline copy'))
  assert.equal(edit.outcome,'conflict')
  const resolve={action:'resolve',conflictId:edit.conflictId,choice:'apply'}
  assert.throws(()=>commit(p,'b',op('b',3,null,resolve)),/use-new-feature-id/)
  const next=randomUUID()
  commit(p,'b',op('b',0,'Offline copy',{featureId:next}))
  commit(p,'b',op('b',3,null,{...resolve,choice:'keep'}))
  assert.equal(p.heads.get(featureId).value,null)
  assert.equal(p.heads.get(next).value.name,'Offline copy')
  assert.equal(p.conflicts.size,0)
})

test('authorization precedes replay and old grants stay invalid after rejoining',()=>{
  const {p,op}=fixture()
  const msg=op('b',0,'A')
  commit(p,'b',msg)
  assert.throws(()=>commit(p,'c',op('c',0,'Viewer')),/access-denied/)
  assert.throws(()=>commit(p,'a',{...msg,grantId:p.members.get('a').grantId}),/operation-id-reused/)
  assert.throws(()=>commit(p,'b',{...msg,projectId:randomUUID()}),/access-denied/)
  assert.throws(()=>commit(p,'b',{...msg,frameId:randomUUID()}),/frame-changed/)
  p.members.delete('b')
  assert.throws(()=>commit(p,'b',msg),/access-denied/)
  p.members.set('b',{role:'editor',grantId:randomUUID()})
  assert.throws(()=>commit(p,'b',msg),/access-denied/)
  assert.equal(p.sequence,1)
})
