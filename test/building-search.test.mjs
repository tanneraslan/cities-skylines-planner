import test from 'node:test'
import assert from 'node:assert/strict'
import { findBuildings } from '../src/building-search.mjs'

const building=(name,extra={})=>({
  type:'BuildingPrefab',id:name,name,lotCells:{width:3,depth:5},referencedBySave:false,
  saveEvidence:{status:'not-referenced',placedCount:null},...extra
})
const pkg=(id,assets,extra={})=>({
  id,name:'Example package',version:'1',status:'enabled',enabled:true,installed:true,
  readyForReview:true,requires:[],issues:[],assets,...extra
})
const find=(packages,options,reviews=[])=>findBuildings({packages,warnings:['sample-warning']},reviews,options)
const review={
  packageId:'p',version:'1',assetId:'Depot',scope:'asset-preview',reviewedAt:'2026-06-01T00:00:00Z',
  visible:['Red brick'],uses:['Freight handling'],style:['Industrial'],era:'1900s',access:['Service yard'],
  confidence:'moderate',reviewer:'private reviewer',sha256:'private digest'
}

test('reverse search uses names across packages, with exact matches first and deterministic paging',()=>{
  const packages=[pkg('z',[building('RailDepotLarge'),building('DEPOT')]),pkg('a',[building('DepotSouth')])]
  const first=find(packages,{query:'depot',limit:2})
  assert.deepEqual(first.matches.map(a=>a.name),['DEPOT','DepotSouth'])
  assert.equal(first.total,3)
  assert.equal(first.nextOffset,2)
  const second=find(packages.toReversed(),{query:'depot',offset:first.nextOffset,limit:2})
  assert.deepEqual(second.matches.map(a=>a.name),['RailDepotLarge'])
  assert.equal(second.nextOffset,null)
  assert.equal(find(packages,{query:'rail depot'}).total,1)
  assert.equal(find(packages,{query:'Example package'}).total,0)
  assert.equal(find(packages,{query:'depot',offset:3}).matches.length,0)
})

test('matches exact or maximum lot axes and explains when a quarter turn is necessary',()=>{
  const packages=[pkg('p',[building('Factory'),building('Unknown',{lotCells:null})])]
  assert.equal(find(packages,{width:5,depth:3,rotate:false}).total,0)
  assert.equal(find(packages,{width:5,depth:3}).matches[0].rotated,true)
  assert.equal(find(packages,{width:4,depth:6,fit:'within'}).matches[0].rotated,false)
  assert.equal(find(packages,{width:3}).total,1)
  assert.equal(find(packages,{width:2,fit:'within'}).total,0)
  assert.equal(find(packages,{query:'unknown'}).matches[0].lotCells,null)
})

test('uses only newest version-matched individual review and returns a bounded excerpt',()=>{
  const packages=[pkg('p',[building('Depot'),building('Other')])]
  const reviews=[review,{...review,visible:['Wrong asset'],assetId:'X'},
    {...review,visible:['Stale version'],version:'2'},
    {...review,visible:['Before correction'],reviewedAt:'2025-01-01T00:00:00Z'},
    {...review,scope:'package-cover',visible:['Cover only'],assetId:undefined}]
  const result=find(packages,{query:'Depot red freight'},reviews)
  assert.equal(result.total,1)
  assert.deepEqual(result.matches[0].matchedFields,['name','visible','uses'])
  assert.equal(result.matches[0].reviewExcerpt,'Red brick')
  assert.ok(!JSON.stringify(result).includes('private'))
  for(const query of ['wrong','stale','before','cover']) assert.equal(find(packages,{query},reviews).total,0)
  assert.equal(find(packages,{evidence:'reviewed'},reviews).total,1)
  assert.equal(find(packages,{query:'dépôt',evidence:'reviewed'},reviews).total,1)
})

test('requires evidence across all declared dependencies, excluding missing, cyclic and DLC-gated chains',()=>{
  const assets=[building('Depot')]
  const list=[pkg('a',assets,{requires:['b']}),pkg('b',[],{requires:['c']}),pkg('c',[],{dlc:['Unknown']}),
    pkg('d',assets,{requires:['missing']}),pkg('e',assets,{requires:['f']}),pkg('f',[],{requires:['e']}),
    pkg('g',assets,{status:'disabled',enabled:false}),pkg('h',assets,{issues:['missing-tag']}),
    pkg('i',assets,{assetScan:'partial'}),pkg('j',assets,{requires:['k']}),pkg('k',[],{requires:['l']}),pkg('l',[])]
  const result=find(list,{query:'Depot'})
  assert.deepEqual(result.matches.map(a=>a.packageId),['j'])
  for(const warning of ['dependency-chain-unconfirmed','unconfirmed-packages-excluded','sample-warning','building-name-collision'])
    assert.ok(result.warnings.includes(warning))
  assert.equal(result.matches[0].nameCollision,true)
})

test('preserves duplicate identities while withholding ambiguous mapped claims',()=>{
  const mapped={referencedBySave:true,saveEvidence:{status:'group-supported',placedCount:1}}
  const list=[pkg('a',[building('Depot',mapped),building('Foundry',mapped)]),
    pkg('b',[building('Depot',mapped),building('Shed',{referencedBySave:true,saveEvidence:{status:'conflicting',placedCount:1}})])]
  const dup=find(list,{query:'depot'})
  assert.equal(dup.total,2)
  assert.ok(dup.matches.every(m=>m.nameCollision && m.placementVerified===false))
  assert.equal(find(list,{evidence:'referenced'}).total,4)
  assert.equal(find(list,{evidence:'group-supported'}).total,1)
  assert.deepEqual(find(list,{evidence:'placed'}).matches.map(m=>m.name),['Foundry'])
  assert.ok(find(list,{query:'shed'}).warnings.includes('conflicting-save-evidence'))
})

test('rejects unfiltered and malformed catalog requests',()=>{
  for(const options of [{},{query:'%'},{query:'  '},{query:'ab'},{width:0},{limit:41,query:'abc'},
    {depth:1.5},{evidence:'verified'},{offset:-1,width:3},{query:'abc',gameRoot:'ignored'}])
    assert.throws(()=>find([],options))
})
