// Exercise the HUD with no game installation, watcher or user workspace.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright'

const dir=mkdtempSync(join(tmpdir(),'planner-hud-'))
process.env.PLANNER_HOME=dir
process.env.PLANNER_DEMO='1'
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||
    (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname)})
  page.setDefaultTimeout(5500)
  const act=key=>page.locator('[data-action="'+key+'"]').first().click()
  const size=async width=>{
    await page.setViewportSize({width,height:width<960?740:900})
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  }
  const visible=async selector=>{
    const state=await page.locator(selector).evaluate(el=>{
      const box=el.getBoundingClientRect(),target=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
      return box.width>0&&box.height>0&&el.contains(target)?'clear':target?.outerHTML.slice(0,100)
    })
    assert.equal(state,'clear',selector+' obstructed by '+state)
  }
  await page.goto(url)
  await page.waitForSelector('#toolbar button.active')
  assert.equal(await page.locator('#toolbar .hud-native').count(),0)
  for(const width of [1440,1100,960,820]){
    await size(width)
    const side=await page.locator('#side').boundingBox()
    for(const tab of ['Transit','Assets','Plans','Layers']){
      await act('tab-'+tab)
      assert.deepEqual(await page.locator('#side').boundingBox(),side)
      assert(await page.locator('#contents').evaluate(el=>el.scrollWidth<=el.clientWidth+1),tab+' overflow at '+width)
      assert.equal(await page.getAttribute('#tabs [aria-current]','data-action'),'tab-'+tab)
    }
    await visible('#view3d')
    const mapTiles=page.locator('.layer-tiles [data-action^="layer-"]')
    const [first,third]=await Promise.all([mapTiles.first().boundingBox(),mapTiles.nth(2).boundingBox()])
    assert.equal(first.y,third.y)
    const relief=page.locator('[data-action=layer-relief]')
    const wasOn=await relief.getAttribute('aria-pressed')
    await relief.click()
    assert.notEqual(await relief.getAttribute('aria-pressed'),wasOn)
    await relief.click()
    await visible('#toolbar [data-action=tool-road]')
    await act('tool-road')
    await visible('#hint [data-action=curve-complex]')
    assert.equal(await page.locator('#hint [data-action^="curve-"] svg').count(),4)
    await act('cancel')
  }
  await size(1440)
  await act('drawLots')
  await page.waitForSelector('.frontage')
  for(const width of [1440,1100,960,820,1440]){await size(width);await visible('#view3d')}
  await page.click('#view3d')
  await page.waitForSelector('#modelTools')
  for(const width of [1440,1100,960,820,1440]){
    await size(width)
    await visible('#modelTools [data-orbit=flat]')
    await visible('#modelTools [data-orbit=ortho]')
    await visible('#toolbar [data-action=tool-road]')
  }
  await page.click('[data-orbit=flat]')
  await page.click('#toggle')
  for(const width of [700,390]){
    await size(width)
    await visible('#view3d')
    await visible('#toolbar [data-action=tool-road]')
  }
  await page.goto(url+'/guide')
  await size(1220)
  await visible('#zoom [data-action=plus]')
  assert.deepEqual(errors,[])
  console.log('HUD passed sidebar, docking, fallback art, 3D controls, lots and construction guide checks.')
}finally{
  await browser?.close()
  if(server?.listening)await new Promise(resolve=>server.close(resolve))
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
