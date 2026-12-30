// Browser regression for saved planner pins. Uses a disposable demo only.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {chromium} from 'playwright'

const dir=mkdtempSync(join(tmpdir(),'planner-pin-camera-'))
process.env.PLANNER_HOME=dir
process.env.PLANNER_DEMO='1'
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const headers={'X-Planner':'1','Content-Type':'application/json'}
  const read=async()=>await (await fetch(url+'/api/plan',{headers})).json()
  const {snapshot,revision}=await read()
  const ref={packageId:'pdx_mods:3',assetId:'pdx_mods:3:'+'a'.repeat(24),version:'2',
    packageName:'Sample pack',assetName:'Example 18 floors',siteNumber:12,
    lotCells:{width:8,depth:6},frontageOffsetM:[[-32,-24],[32,-24]]}
  const action={op:'create',kind:'pin',name:'Example tower',points:[[-900,800]],assetRef:ref}
  const edit=await fetch(url+'/api/edit',{method:'POST',headers,body:JSON.stringify({snapshot,revision,action})})
  assert.ok(edit.ok,await edit.text())
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||
    (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)})
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1.25})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.on('response',r=>{if(r.status()>=400&&r.request().resourceType()==='script')console.error('Missing module',r.url())})
  page.setDefaultTimeout(6000)
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const act=id=>page.locator('[data-action="'+id+'"]').first().click()
  const orbit=id=>page.click('[data-orbit="'+id+'"]')
  const card=page.locator('#inspector .pinDetails')
  const hover=page.locator('#buildingTip')
  // Simulate a local city in the client only. The server stays in demo mode.
  assert.equal((await fetch(url+'/api/building-preview',{headers})).status,404)
  const city=await (await fetch(url+'/api/city',{headers})).json()
  await page.route('**/api/city',r=>r.fulfill({json:{...city,demo:false}}))
  const images=[]
  await page.route('**/api/building-preview?*',r=>{
    images.push(Object.fromEntries(new URL(r.request().url()).searchParams))
    return r.fulfill({json:{source:'cover'}})
  })
  await page.route('**/api/cover?*',r=>{
    images.push(Object.fromEntries(new URL(r.request().url()).searchParams))
    return r.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
  })
  await page.goto(url)
  await act('fitPins')
  await settle()
  const box=await page.locator('#map').boundingBox()
  const x=box.x+box.width/2,y=box.y+box.height/2
  async function select(dx,dy){
    await page.mouse.move(x+dx,y+dy)
    await hover.waitFor()
    assert.match(await hover.innerText(),/Example tower/)
    await hover.locator('img').waitFor()
    assert.equal(await hover.locator('figcaption').innerText(),'Package cover')
    await page.mouse.click(x+dx,y+dy)
    await card.waitFor()
    await card.locator('figure img').waitFor()
    assert.equal(await card.locator('figure img').getAttribute('alt'),'Package cover · Sample pack')
    assert.match(await card.innerText(),/8 × 6 cells/)
    assert.match(await card.innerText(),/Example 18 floors/)
    await page.keyboard.press('Escape')
    await card.waitFor({state:'hidden'})
    await settle()
  }
  await select(40,18)
  await page.click('#view3d')
  await settle()
  await select(32,-54)
  await orbit('ortho')
  await settle()
  await select(-34,-55)
  await orbit('roof')
  await settle()
  await select(-38,16)
  await orbit('ink')
  await settle()
  await page.mouse.click(x,y)
  await settle()
  assert.equal(await card.isVisible(),false)
  await act('fitPins')
  await settle()
  await select(30,0)
  await act('layer-buildings')
  await settle()
  await page.mouse.click(x,y)
  await settle()
  assert.equal(await card.isVisible(),false)
  await orbit('flat')
  await settle()
  await page.mouse.click(x,y)
  await settle()
  assert.equal(await card.isVisible(),false)
  assert.equal((await read()).revision,revision+1)
  assert.deepEqual(images,[{id:ref.packageId,version:ref.version,assetId:ref.assetId},{id:ref.packageId,version:ref.version}])
  assert.deepEqual(errors,[])
  console.log('Passed parcel, facade, overhead, hidden plans, fit and layer controls.')
}finally{
  await browser?.close()
  if(server)await new Promise(resolve=>server.close(resolve))
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
