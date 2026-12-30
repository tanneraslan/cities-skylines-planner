// Synthetic playset only. All inventory and tag routes are intercepted.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {chromium} from 'playwright'

const home=mkdtempSync(join(tmpdir(),'planner-finder-'))
process.env.PLANNER_DEMO='1'
process.env.PLANNER_HOME=home
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  const {catalogFacets,findBuildings}=await import('../src/building-search.mjs')
  const {assetKey}=await import('../src/asset-tags.mjs')
  const {demo}=await import('../src/base.mjs')
  const snapshot=demo.manifest.id
  const tags=new Map()
  const pkg=(id,name,zoneName,asset)=>({id,name,version:'1',enabled:true,status:'enabled',
    installed:true,readyForReview:true,assets:[{type:'BuildingPrefab',role:'spawnable',
      zoneName,id:id+':'+ 'a'.repeat(24),name:asset,access:'Front',lotCells:{width:3,depth:4}}]})
  const catalog={packages:[
    pkg('cs2:game','Vanilla','NA Residential Low','ACN01_PrairieSquare_B_4D_3x4'),
    pkg('pdx_mods:2','City Collection','Commercial High','GlassTower_L5_3x4')
  ]}
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
  const page=await browser.newPage({viewport:{width:1350,height:850}})
  page.setDefaultTimeout(7000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/api/building-facets',r=>r.fulfill({json:{snapshot,...catalogFacets(catalog,[],tags)}}))
  await page.route('**/api/asset-tags',r=>{
    const edit=r.request().postDataJSON()
    tags.set(assetKey(edit),edit.tags)
    return r.fulfill({json:{snapshot,tags:edit.tags}})
  })
  await page.route('**/api/buildings?*',r=>{
    const options=Object.fromEntries(new URL(r.request().url()).searchParams)
    options.rotate=options.rotate==='true'
    options.filters=JSON.parse(options.filters)
    options.offset=Number(options.offset)
    return r.fulfill({json:{snapshot,...findBuildings(catalog,[],options,tags)}})
  })
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.click('[data-action=tab-Assets]')
  await page.click('[data-action=byBuilding]')
  await page.click('.buildingFilters summary')
  await page.fill('[data-bf-search]','North American')
  await page.click('[data-pick-filter=groups]')
  await page.fill('[data-bf-search]','City Collection')
  await page.click('[data-pick-filter=collections]')
  assert.equal(await page.locator('.bf-selection').count(),2)
  await page.selectOption('[data-filter=infill]','true')
  await page.selectOption('[data-filter=use]','residential')
  const submit=()=>page.click('#memberSearch [type=submit]')
  await submit()
  assert.equal(await page.textContent('#members article b'),'Prairie Square B')
  assert.equal(await page.locator('#members article').count(),1)
  assert.equal(await page.locator('#members article details small').first().isVisible(),false)
  await page.click('#members .assetTagEditor summary')
  await page.fill('.assetTagEditor input','manual only')
  await page.click('[data-save-tags]')
  await page.waitForSelector('#members strong:text("0 candidates")')
  assert.equal(tags.size,1)
  await page.click('[data-clear-filters]')
  await page.selectOption('[data-filter=infill]','false')
  await submit()
  await page.waitForSelector('#members article small:text("Manual only")')
  assert.equal(await page.textContent('#members article b'),'Prairie Square B')
  assert.ok(await page.locator('#contents').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  assert.deepEqual(errors,[])
  console.log('Finder passed group + pack, use, exact version tags, placement and sidebar width.')
}finally{
  await browser?.close()
  if(server)await new Promise(resolve=>server.close(resolve))
  rmSync(home,{recursive:true,force:true,maxRetries:4})
}
