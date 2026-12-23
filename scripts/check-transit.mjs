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
  assert.deepEqual(errors,[])
  console.log('Observed lane paths and MCP map preview verified.',m.lines.pathCount,'complete lines.')
}finally{
  await client?.close()
  await browser?.close()
  if(server?.listening){server.close();await once(server,'close')}
  rmSync(tmp,{recursive:true,force:true,maxRetries:4})
}
