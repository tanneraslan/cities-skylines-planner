// Run with node scripts/check-lot-drag.mjs. Exercise real planner gestures
// and street solver against synthetic homes, without a save or inventory.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {chromium} from 'playwright'

const dir=mkdtempSync(join(tmpdir(),'planner-lot-drag-'))
process.env.PLANNER_HOME=dir
process.env.PLANNER_DEMO='1'
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  const {planBlock}=await import('../src/block-plan.mjs')
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||
    (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)})
  const page=await browser.newPage({viewport:{width:1440,height:920}})
  const errors=[],reports=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(6000)
  const raster={height:2,width:2,scale:1}
  const homes=[1,2,3].map(i=>({assetId:'pdx_mods:10:'+String(i).padStart(24,'0'),
    packageId:'pdx_mods:10',packageName:'Test',version:'1',name:'Home '+i,lotCells:{width:2,depth:2}}))
  await page.route('**/api/block-plan',async route=>{
    const {options,snapshot,revision}=route.request().postDataJSON()
    const city={id:snapshot,bounds:{minX:-100000,maxX:100000,minZ:-100000,maxZ:100000},
      terrain:raster,water:raster,heights:[0,0,0,0],depths:[0,0,0,0],network:[],places:[]}
    const row=planBlock(city,{snapshot,revision,features:[]},options,homes)
    reports.push(row)
    await route.fulfill({json:row})
  })
  await page.addInitScript(()=>{
    window.labels={}
    const draw=CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...args){
      if(this.canvas.id==='map'){
        const {left,top}=this.canvas.getBoundingClientRect()
        window.labels[text]=[x+left,y+top]
        if(/from street edge|past |Overlaps lot/.test(text))window.guide=text
      }
      return draw.call(this,text,x,y,...args)
    }
  })
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const mouse=page.mouse
  const pick=page.locator('[data-lot="2"] [data-block=pick]')
  const reset=page.locator('[data-block=resetSelected]')
  const active=()=>reports.at(-1).lots[2]
  async function drag(label,dx,dy,expected,cancel=false){
    await settle()
    const [x,y]=await page.evaluate(key=>window.labels[key],label)
    await mouse.move(x,y)
    await mouse.down()
    await mouse.move(x+dx,y+dy,{steps:6})
    await settle()
    const hint=await page.evaluate(()=>{const h=window.guide;window.guide=null;return h})
    assert.match(hint,expected)
    if(cancel)await page.keyboard.press('Escape')
    await mouse.up()
    await settle()
  }
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.locator('[data-action=drawLots]').first().click()
  await page.click('[data-block=draw]')
  await page.locator('[data-snap]').uncheck()
  await mouse.move(740,340)
  for(let i=0;i<14;i++){await mouse.wheel(0,-110);await settle()}
  await mouse.click(630,310);await mouse.click(880,310)
  await page.fill('[name=spacingM]','10')
  await page.click('.frontage [type=submit]')
  await pick.click()
  await drag('3',0,45,/from street edge · 10 m to lot/)
  await reset.waitFor()
  assert.match(await page.locator('[data-lot="2"]').innerText(),/from street edge/)
  const moved=active().pose.center
  await drag('◆',0,-90,/past setback/)
  await drag('◆',120,0,/Overlaps lot 4/)
  assert.equal(reports.length,2,'Known conflicts should roll back without another request')
  await page.click('#view3d')
  await page.keyboard.down('Shift')
  await drag('↻',22,0,/15° · .*from street edge/)
  await page.keyboard.up('Shift')
  await page.locator('[data-lot="2"]').getByText(/15°/).first().waitFor()
  assert.deepEqual(active().pose,{center:moved,bearing:15})
  await page.click('[data-orbit=ortho]')
  await drag('↻',-22,0,/from street edge/,true)
  assert.equal(reports.length,3)
  await drag('↻',-15,0,/from street edge/)
  await page.locator('[data-lot="2"]').getByText(/15°/).first().waitFor({state:'detached'})
  const chosen=active().pose
  assert.notEqual(chosen.bearing,15)
  await page.click('[data-block=again]')
  await reset.waitFor({state:'detached'})
  assert.deepEqual(active().pose,chosen)
  assert.equal(reports.at(-1).lots.filter(l=>l.pinned).length,1)
  await pick.click()
  await reset.click()
  await reset.waitFor({state:'detached'})
  assert.equal(reports.length,6)
  assert(!active().pose)
  assert.equal(await page.locator('[data-block=pin][aria-pressed=true]').count(),0)
  assert.deepEqual(errors,[])
  console.log('Passed live measurements, setback, overlap, rotation, cancel, shuffle and reset.')
}finally{
  await browser?.close()
  if(server)await new Promise(resolve=>server.close(resolve))
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
