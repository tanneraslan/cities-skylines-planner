import test from 'node:test'
import assert from 'node:assert/strict'
import {buildingFilters,facetsFor,hasFilters,matchesFilters} from '../src/asset-tags.mjs'
import {catalogFacetCounts,catalogFacets,findBuildings} from '../src/building-search.mjs'

const asset=(name,extra={})=>({name,id:name,type:'BuildingPrefab',role:'spawnable',lotCells:{width:1,depth:5},...extra})
const pack=(id,assets)=>({id,name:'Low Rent Townhouse Pack',version:'2',status:'enabled',enabled:true,installed:true,
  readyForReview:true,requires:[],issues:[],assets,tags:['townhouse']})
const traits=(name,extra,tags)=>facetsFor(pack('id',[]),asset(name,extra),null,tags)
const rule=(op,value)=>({op,value})
const samples={packages:[
  pack('a',[asset('CHI_ResidentialMediumRow01_L1_1x5',{access:'LeftCorner'}),
    asset('Townhouse_L2',{access:'RightCorner',lotCells:{width:2,depth:5}})]),
  pack('b',[asset('NA_ResidentialLowRent_L3_3x3',{access:'All',lotCells:{width:3,depth:3}}),
    asset('Front house',{access:'Front'}),asset('Clinic',{role:'service'})])
]}
const find=filters=>findBuildings(samples,[],{filters})

test('row housing and low rent require positive building-specific evidence',()=>{
  for(const name of ['CHI_ResidentialMediumRow01_L1_1x5','Row House','Townhomes','South Rowhouses','NA_ResidentialRow_01'])
    assert.equal(traits(name).housing,'row',name)
  assert.equal(traits('Apartments',{zoneName:'NA Residential Low Rent'}).housing,'low-rent')
  assert.equal(traits('Unit',{creatorTags:['low-rent']}).housing,'low-rent')
  assert.equal(traits('Unit',{},['row homes']).housingSource,'player')
  assert.equal(traits('NA_ResidentialLowRent_L3').density,'unknown')
  assert.equal(traits('CHI_ResidentialMediumRow01_L1_1x5').density,'medium')
  for(const name of ['NA_ResidentialLow01_L1_1x5','Narrow Apartments','Rental house','Affordable','Warehouse Row','Not a Townhouse','Row 3','Market-rate apartments'])
    assert.equal(traits(name).housing,null,name)
  assert.equal(traits('Row house clinic',{role:'service'}).housing,null)
  assert.equal(traits('Former low-rent apartments').housing,null)
})

test('left and right mean compatible corner access, including dual access',()=>{
  const matches=(access,position)=>matchesFilters(traits('Unit',{access}),'id',{position})
  for(const access of ['LeftCorner','LeftAndBackCorner','LeftAndRightCorner','All'])assert.ok(matches(access,'left'))
  for(const access of ['RightCorner','RightAndBackCorner','LeftAndRightCorner','All'])assert.ok(matches(access,'right'))
  assert.ok(matches('All','center'))
  assert.ok(matches('LeftCorner','corner'))
  assert.ok(matches('FrontAndBack','center'))
  assert.ok(!matches('RightCorner','left'))
  assert.ok(!matches('Front','right'))
  assert.equal(matchesFilters(traits('Residential Corner L'),'id',{position:'left'}),false)
})

test('comparisons use actual lot cells and known levels independently of floor count',()=>{
  for(const x of ['House_L3','House (Lv3)','House Level 3'])assert.equal(traits(x).level,3)
  assert.equal(traits('House L1',{level:4}).level,4)
  for(const x of ['House 3 floors','House L1 L3','House XL4','House L8','Corner L 3x5'])
    assert.equal(traits(x).level,null,x)
  assert.equal(find({level:rule('lte',3)}).total,3)
  assert.equal(find({lotWidth:rule('gte',2),lotDepth:rule('eq',5)}).total,1)
  assert.equal(find({lotWidth:rule('eq',5)}).total,0)
  assert.equal(find({housing:'row',level:rule('gte',2),position:'right'}).matches[0].name,'Townhouse_L2')
  assert.equal(matchesFilters(traits('Unknown',{lotCells:null}),'id',{lotDepth:rule('lte',5)}),false)
  for(const filters of [{lotWidth:rule('eq',129)},{lotDepth:rule('eq',0)},{level:rule('gte',6)},
    {level:rule('eq',2.5)},{lotWidth:rule('no',2)},{housing:'cheap'}])assert.throws(()=>buildingFilters.parse(filters))
  for(const filters of [{level:rule('eq',2)},{lotWidth:rule('eq',1)},{housing:'low-rent'}])assert.ok(hasFilters(filters))
})

test('homogeneous groups are distinct from mixed packs and counts match filtered searches',()=>{
  const facets=catalogFacets(samples)
  const [a,b]=['a','b'].map(id=>facets.collections.find(p=>p.id===id))
  assert.equal(a.housing,'row')
  assert.deepEqual(a.housingTypes,['row'])
  assert.equal(b.housing,null)
  assert.deepEqual(b.housingTypes,['low-rent'])
  assert.equal(facets.groups.find(g=>g.packageId==='a').housing,'row')
  const filtered=catalogFacetCounts(samples,{housing:'row',lotWidth:rule('eq',2)})
  assert.deepEqual(Object.values(filtered.examples).map(e=>e.assetName),['Townhouse_L2'])
  for(const filters of [{housing:'low-rent'},{infill:true,position:'right'},{level:rule('lte',1)},{housing:'row',lotWidth:rule('eq',2)}]){
    const counts=catalogFacetCounts(samples,filters)
    assert.equal(counts.total,find(filters).total)
    for(const g of facets.groups)assert.equal(counts.groups[g.id]??0,find({...filters,groups:[g.id]}).total)
    for(const p of facets.collections)assert.equal(counts.collections[p.id]??0,find({...filters,collections:[p.id]}).total)
    assert.equal(counts.tags.townhouse,counts.total)
  }
})
