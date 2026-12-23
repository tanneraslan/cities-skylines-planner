// Optional integration check. Reads an existing populated snapshot. All test
// database writes go to a disposable profile with no reference to the live plan.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync,mkdtempSync,rmSync,mkdirSync,writeFileSync,cpSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { verify } from '../tools/saves/publish.mjs'

const source=resolve(process.argv[2]||'.local/coverage/routes/city')
const m=await verify(source)
assert.ok(m.lines?.pathCount,'Provide a snapshot directory with complete transit geometry.')
const tmp=mkdtempSync(join(tmpdir(),'planner-transit-'))
const env={PLANNER_HOME:tmp,PLANNER_DEMO:'0'}
Object.assign(process.env,env)
let browser,server,client
try{
  const dest=join(tmp,'city')
  mkdirSync(join(dest,'versions'),{recursive:true})
  cpSync(join(source,'versions',m.id),join(dest,'versions',m.id),{recursive:true})
  writeFileSync(join(dest,'snapshot.json'),JSON.stringify(m))
  await verify(dest)
  const {makeServer}=await import('../src/server.mjs')
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||(existsSync(edge)?edge:undefined)})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(base)
  const click=id=>page.locator('[data-action="'+id+'"]').first().click()
  await click('tab-Transit')
  await page.locator('.routeCard').filter({hasText:'Saved lane path'}).first().click()
  await page.waitForSelector('#inspector .stop')
  await click('isolate')
  await page.screenshot({path:'.local/transit-observed.png'})
  await click('agent')
  await page.click('#shareView')
  await page.waitForSelector('#copyView')
  client=new Client({name:'planner-transit-test',version:'1'})
  await client.connect(new StdioClientTransport({command:process.execPath,args:['src/mcp.mjs'],env,stderr:'pipe'}))
  const read=async(name,args={})=>{
    const r=await client.callTool({name,arguments:args})
    assert.ok(!r.isError,r.content[0]?.text)
    return JSON.parse(r.content[0].text)
  }
  const shared=await client.callTool({name:'get_map_view',arguments:{}})
  assert.equal(shared.content[1].mimeType,'image/png')
  const png=Buffer.from(shared.content[1].data,'base64')
  const {shared:meta}=JSON.parse(shared.content[0].text)
  assert.equal(meta.snapshot,m.id)
  assert.equal(meta.stale,false)
  assert.equal(meta.focus.kind,'transit')
  assert.equal(png.readUInt32BE(16),meta.width)
  assert.equal(png.readUInt32BE(20),meta.height)
  assert.ok((await read('survey_region',{sharedView:true})).terrain.samples)
  const lines=await read('transit_lines',{includeCargo:true,limit:60})
  const lane=lines.lines.find(l=>l.curveCount)
  assert.ok(lane.curveLength>0)
  const geo=await read('transit_lines',{id:lane.id,includeCargo:true,geometry:true,limit:2})
  assert.equal(geo.curves[0].length,4)
  await page.keyboard.press('Escape')
  await click('tab-Plans')
  const {snapshot,revision}=await read('planner_context')
  // The selected line can be a ferry. Exercise a separate, dry rail-side site.
  const {loadCity}=await import('../src/base.mjs')
  const {sample,cubicOf}=await import('../src/spatial.mjs')
  const city=loadCity()
  function dry([cx,cy]){
    for(let i=-200;i<=240;i+=10)for(let j=0;j<=130;j+=10){
      const water=sample(city,'water',cx+i,cy+j)
      if(water==null||water>.02)return false
    }
    return true
  }
  const sites=city.network.filter(s=>s.kind==='rails').map(s=>cubicOf(s)[0])
  // Use a flat approach when the snapshot has one. This is test geometry.
  const site=sites.find(([x,y])=>dry([x,y])&&Math.abs(sample(city,'terrain',x-200,y)-sample(city,'terrain',x+240,y))<3)
    ??sites.find(dry)
  assert.ok(site,'Expected a dry site near a saved rail for group review.')
  const [x,y]=site
  const result=await read('propose_group',{revision,snapshot,title:'Harbor works',items:[
    {kind:'rail',name:'Port lead',reason:'Reserve access for bulk freight.',points:[[x,y],[x+240,y]],radius:0},
    {kind:'area',name:'Grain terminal',reason:'Keep the waterfront clear.',points:[[x-200,y+20],[x+180,y+20],[x+180,y+130],[x-200,y+130]]},
    {kind:'pin',name:'Freight house',reason:'Mark the loading entrance.',points:[[x+190,y+90]]}
  ]})
  const corridor=await read('route_corridor',{id:result.group.members[0],halfWidth:5})
  assert.equal(corridor.summary.waterLength,0)
  await click('select-'+result.group.members[0])
  await click('groupTopology')
  await page.locator('#junctions').getByText('With all 3 items').waitFor()
  assert.equal((await read('planner_context')).revision,result.revision)
  await click('select-'+result.group.members[1])
  await click('locateGroup')
  assert.equal(await page.locator('.proposalSet .member').count(),3)
  await page.locator('#toast').waitFor({state:'hidden'})
  await page.screenshot({path:'.local/proposal-set.png'})
  page.once('dialog',d=>d.accept())
  await click('acceptGroup')
  await page.waitForSelector('#drawings .accepted')
  assert.equal((await read('planner_context',{status:'accepted'})).total,3)
  await click('undo')
  await page.waitForSelector('#drawings .review')
  assert.equal((await read('planner_context',{status:'review'})).total,3)
  await click('select-'+result.group.members[0])
  page.once('dialog',d=>d.accept())
  await click('declineGroup')
  await page.waitForSelector('#drawings .review',{state:'detached'})
  assert.equal((await read('planner_context')).total,0)
  // Simulate an older export within this disposable profile only.
  const {openWorkspace}=await import('../src/workspace.mjs')
  const db=openWorkspace(tmp)
  try{
    const state=db.state()
    const features=state.features.map((f,i)=>({...f,id:'older-'+i,status:'review',snapshot:'prior',group:undefined}))
    db.apply({...state,action:{op:'import',document:{format:'city-plan/1',city:state.city,features}}})
  }finally{db.close()}
  const earlier=await read('review_updates')
  assert.equal(earlier.total,3)
  await click('updates-0')
  await page.waitForSelector('#updates[open]')
  assert.equal(await page.locator('#updateList :checked').count(),3)
  await page.locator('#updateList input').last().uncheck()
  await page.screenshot({path:'.local/update-preview.png'})
  await click('applyUpdates')
  await page.getByRole('button',{name:'Check 1 older proposal',exact:false}).waitFor()
  const refreshed=await read('review_updates')
  assert.equal(refreshed.total,1)
  assert.equal(refreshed.revision,earlier.revision+1)
  await click('undo')
  await page.getByRole('button',{name:'Check 3 older proposals'}).waitFor()
  assert.equal((await read('review_updates')).total,3)
  assert.deepEqual(errors,[])
  console.log('Observed lane paths and MCP map preview verified.',m.lines.pathCount,'complete lines.')
}finally{
  await client?.close()
  await browser?.close()
  if(server?.listening){server.close();await once(server,'close')}
  rmSync(tmp,{recursive:true,force:true,maxRetries:4})
}
