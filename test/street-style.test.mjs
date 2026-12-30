import test from 'node:test'
import assert from 'node:assert/strict'
import {facetsFor} from '../src/asset-tags.mjs'
import {streetStyle} from '../src/street-style.mjs'
import {planBlock} from '../src/block-plan.mjs'

const asset=(n,zone,width=2,pack='cs2:game',name='Home '+n)=>{
  const item={name,zoneName:zone,role:'spawnable'}
  return {name,packageId:pack,assetId:pack+':'+String(n).padStart(24,'0'),version:'1',
    packageName:pack==='cs2:game'?'Vanilla':'Lakeview',facets:facetsFor({id:pack},item),
    lotCells:{width,depth:3}}
}
const a=asset(1,'NA Residential Medium'),b=asset(2,'NA Residential Medium',3)
const small=asset(3,'NA Residential Low',1),tower=asset(4,'NA Residential High')
const euro=asset(5,'EU Residential Medium'),shop=asset(6,'NA Commercial Low')
const brick=asset(7,'NA Residential Medium',2,'pdx_mods:14','Brick Rowhouse')
const catalog=[small,shop,euro,tower,brick,a,b]
const p={width:7,depth:4,anchors:[],start:[0,0],end:[56,0],side:'right'}
const raster={height:2,width:2,scale:1}
const city={id:'test',bounds:{minX:-400,maxX:400,minZ:-400,maxZ:400},terrain:raster,water:raster,
  heights:[0,0,0,0],depths:[0,0,0,0],network:[],places:[]}
const plan={snapshot:city.id,revision:1,features:[]}
const street=(matches,options={})=>planBlock(city,plan,
  {start:p.start,end:p.end,side:p.side,depth:p.depth,...options},matches)

test('the default is one US vanilla residential group with varied widths and compatible shuffles',()=>{
  const {matches,autoStyle}=streetStyle(catalog,p)
  assert.deepEqual(matches,[a,b])
  assert.equal(autoStyle.name,'North American Medium-density Residential')
  assert.equal(autoStyle.source,'default')
  const row=street(matches)
  assert.equal(row.gapM,0)
  assert.equal(row.lots.length,3)
  assert.ok(row.lots.every(l=>l.facets.groupId===a.facets.groupId))
  assert.deepEqual(streetStyle(catalog,{...p,previous:row.nextShuffle.previous}).matches,matches)
  assert.deepEqual(streetStyle(catalog,{...p,filters:{collections:['cs2:game']}}).matches,matches)
})

test('a fresh narrow site can use a smaller group, a neighboring row leaves a consistent gap',()=>{
  const narrow={...p,width:1}
  assert.deepEqual(streetStyle(catalog,narrow).matches,[small])
  const {matches,autoStyle}=streetStyle(catalog,{...narrow,nearby:[small.assetId,b.assetId,a.assetId]})
  assert.equal(autoStyle.source,'nearby')
  assert.deepEqual(matches,[a,b])
  assert.equal(street(matches,{end:[8,0]}).lots.length,0)
})

test('explicit search and style preferences beat automatic and nearby defaults',()=>{
  const nearby=[a.assetId,b.assetId]
  const palette=streetStyle(catalog,{...p,nearby,character:'brick'})
  assert.deepEqual(palette.matches,[brick])
  assert.match(palette.autoStyle.name,/Lakeview/)
  const exact={...shop,matchBoost:7}
  assert.deepEqual(streetStyle([a,b,exact],{...p,nearby,query:'shop'}).matches,[exact])
  assert.deepEqual(streetStyle(catalog,{...p,nearby,character:'storefronts',requestedUse:'commercial'}).matches,[shop])
  for(const filters of [{groups:['chosen']},{collections:['one','two']}]){
    assert.equal(streetStyle(catalog,{...p,filters}).autoStyle,null)
  }
  for(const mix of [{uses:{commercial:1,residential:2}},{groups:{x:55}},{collections:{one:2}}]){
    assert.deepEqual(streetStyle(catalog,{...p,mix}),{matches:catalog,autoStyle:null})
  }
})

test('held selections and property locks anchor the row, foreign pins do not leak into spare lots',()=>{
  const slot={assetId:tower.assetId,offsetM:0,version:'1'}
  for(const details of [{held:true},{pinned:true},{fields:['density']}]){
    const {matches}=streetStyle(catalog,{...p,nearby:[a.assetId,b.assetId],anchors:[{...slot,...details}]})
    assert.deepEqual(matches,[tower])
  }
  const {matches}=streetStyle(catalog,{...p,anchors:[{...slot,pinned:true}],character:'brick'})
  assert.equal(matches.find(m=>m.assetId===tower.assetId).pinnedOnly,true)
  assert.equal(tower.pinnedOnly,undefined)
  const row=street(matches,{pinned:[slot],end:[48,0]})
  assert.deepEqual(row.lots.map(l=>l.assetId),[tower.assetId,brick.assetId,brick.assetId])
  assert.equal(row.lots[0].pinned,true)
})

test('a shared source ID never overrides density, resolved use, region or manual-only status',()=>{
  const override=(fields)=>({...a,facets:{...a.facets,...fields},assetId:'different'})
  const other=[override({rowUse:'commercial'}),override({density:'high'}),override({rowEligible:false})]
  assert.deepEqual(streetStyle([a,b,...other],p).matches,[a,b])
  const eu=asset(8,undefined,2,'cs2:game','EU_ResidentialMedium01')
  const na=asset(9,undefined,2,'cs2:game','NA_ResidentialMedium01')
  assert.deepEqual(streetStyle([eu,na],p).matches,[na])
})
