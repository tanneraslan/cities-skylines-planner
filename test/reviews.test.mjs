import test from 'node:test'
import assert from 'node:assert/strict'
import {reviews,attachEvidence} from '../src/reviews.mjs'
test('a cover never describes the members and a version change suppresses stale reviews',()=>{
  const pkg={id:'pdx_mods:4',version:'8',assets:[{id:'pdx_mods:4:member'}]}
  const card={packageId:pkg.id,version:'8',scope:'package-cover',sha256:'0'.repeat(64),reviewer:'Fixture',reviewedAt:new Date().toISOString(),method:'cs2-asset-review/1',visible:['gabled roof'],uses:[],style:[],era:null,access:[],uncertainty:['members unknown'],confidence:'moderate'}
  const specific={...card,assetId:pkg.assets[0].id,scope:'in-game'}
  assert.throws(()=>reviews.parse([{...card,assetId:specific.assetId}]))
  assert.throws(()=>reviews.parse([{...specific,assetId:'pdx_mods:5:member'}]))
  const a=attachEvidence(pkg,reviews.parse([card]))
  assert.deepEqual(a.coverReview,card);assert.equal(a.assets[0].visualReview,undefined)
  assert.equal(attachEvidence(pkg,[specific]).assets[0].visualReview.scope,'in-game')
  assert.equal(attachEvidence({...pkg,version:'9'},[card]).coverReview,undefined)
})
