import {chromium} from 'playwright'
import {strict as assert} from 'node:assert'
import {mkdtempSync,rmSync,existsSync,mkdirSync,cpSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
const real=process.argv.includes('--snapshot')
const temp=mkdtempSync(join(tmpdir(),'planner-browser-'))
process.env.PLANNER_HOME=temp
if(!real)process.env.PLANNER_DEMO='1'
else cpSync('.local/city',join(temp,'city'),{recursive:true})
const {makeServer}=await import('../src/server.mjs')
const server=makeServer()
server.listen(0,'127.0.0.1');await once(server,'listening')
const local='http://127.0.0.1:'+server.address().port
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
let browser
try{
  mkdirSync('.local',{recursive:true})
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||(existsSync(edge)?edge:undefined)})
  const page=await browser.newPage({viewport:{width:1440,height:920}})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)})
  page.on('response',r=>{if(r.status()>=400){console.log('HTTP',r.status(),r.url());errors.push(r.url())}})
  const btn=a=>page.locator('[data-action="'+a+'"]').first().click()
  const shot=async name=>page.screenshot({path:'.local/'+(real?'save-':'demo-')+name+'.png'})
  const wait=()=>page.waitForFunction(()=>document.querySelector('#scale span').textContent.length>0)
  const plan=async()=>fetch(local+'/api/plan',{headers:{'X-Planner':'1'}}).then(r=>r.json())
  await page.goto(local);await wait();await shot('map')
  await btn('tab-Transit')
  if(!real){
    await btn('route-sample-12');await btn('isolate');await btn('station-2')
    await page.locator('#inspector [data-action=showall]').click()
    await btn('close')
    await btn('full');await shot('transit')
  }else{
    await btn('layer-tracks')
  }
  await btn('tab-Layers')
  if(!real){
    for(const layer of ['districts','walk','cycle','zoning','power','pipe']){
      await btn('layer-'+layer)
      assert.equal(await page.locator('[data-action="layer-'+layer+'"]').getAttribute('aria-pressed'),'true')
    }
    await btn('layer-zone_industrial')
    assert.equal(await page.locator('[data-action="layer-zone_industrial"]').getAttribute('aria-pressed'),'false')
    await page.locator('#contents .audit summary').click()
    assert.match(await page.locator('#contents .audit').textContent(),/Painted zone cells/)
    await shot('districts')
  }
  await btn('view-1')
  await btn('tool-sketch')
  await page.mouse.move(560,412);await page.mouse.down()
  await page.mouse.move(690,450,{steps:24});await page.mouse.move(980,570,{steps:22});await page.mouse.up()
  await page.fill('#name','Test line');await page.fill('#note','Follow the shore')
  await btn('save');await btn('fit-rail')
  await page.waitForSelector('[data-action="decline"]')
  await btn('grade');await page.waitForSelector('#estimate :is(svg,.notice)')
  await shot('review')
  const p=await plan()
  assert.equal(p.features.length,2);assert.equal(p.features[1].status,'review')
  assert.ok(p.features[1].analysis.length>100)
  await btn('topology');await page.waitForSelector('#junctions button')
  assert.equal(await page.locator('[data-action^=junction-].outline').count(),2)
  await btn('accept');await page.waitForSelector('[data-action="fit-road"]')
  await btn('edit');await page.fill('#name','Accepted test');await btn('save')
  await page.waitForSelector('#inspector h2:text("Accepted test")')
  await btn('undo');await page.waitForSelector('#inspector[hidden]',{state:'attached'})
  await btn('redo')
  await page.waitForFunction(()=>document.querySelector('#revision').textContent.includes('Revision 6'))
  await btn('tool-area')
  for(const [x,y] of [[480,500],[520,650],[650,600]])await page.mouse.click(x,y)
  await btn('finish');await btn('save');await btn('accept')
  await page.waitForFunction(()=>document.querySelector('#revision').textContent.includes('Revision 8'))
  await btn('tool-pin');await page.mouse.click(650,300);await btn('save')
  await page.waitForSelector('[data-action="accept"]')
  await btn('close');await btn('layer-contours')
  await page.reload();await wait()
  assert.equal((await plan()).features.length,4)
  assert.equal(await page.locator('[data-action="layer-contours"]').getAttribute('aria-pressed'),'true')
  for(const action of ['export','overlay']){
    const pending=page.waitForEvent('download');await btn(action)
    const d=await pending
    assert.equal(await d.failure(),null)
    assert.ok(d.suggestedFilename().endsWith(action==='export'?'.json':'.png'))
  }
  if(real){
    // Simulate an atomic resave in the temporary copy only. A paused drawing
    // must survive a subsequent refresh without overwriting its source.
    const manifest=join(temp,'city','snapshot.json')
    const second={...JSON.parse(readFileSync(manifest,'utf8')),id:'browser-snapshot-two'}
    const previous=await plan()
    const camera=await page.locator('#scale span').textContent()
    await btn('tool-area')
    await page.mouse.click(660,370)
    writeFileSync(manifest+'.new',JSON.stringify(second))
    renameSync(manifest+'.new',manifest)
    await page.waitForFunction(()=>document.querySelector('#sync').textContent==='Update waiting')
    await btn('cancel')
    await page.waitForFunction(()=>document.querySelector('#sync').textContent==='Local snapshot')
    const after=await plan()
    assert.equal(after.snapshot,second.id)
    assert.deepEqual(after.features,previous.features)
    assert.equal(await page.locator('#scale span').textContent(),camera)
    await btn('tab-Assets');await page.fill('#query','Roundhouse');await page.locator('#search button').click()
    await page.waitForSelector('#results article',{timeout:30000});await btn('cover-0');await page.waitForFunction(()=>document.querySelector('#cover0 img')?.naturalWidth>0)
    await btn('asset-0-0');await page.mouse.click(670,450);assert.ok((await page.inputValue('#note')).includes('16 × 16'))
    await btn('cancel')
    await btn('tab-Plans')
    const area=(await plan()).features.find(f=>f.kind==='area')
    await btn('select-'+area.id);await page.fill('#siteQuery','Roundhouse')
    await page.selectOption('#access','road+rail');await page.locator('#siteForm button').click()
    await page.waitForSelector('#siteResults .tile',{timeout:30000})
    await btn('preview-0');await shot('matching')
    await btn('close')
    if(existsSync('.local/legacy.plan.json')){
      await page.setInputFiles('#file','.local/legacy.plan.json')
      await page.waitForFunction(()=>document.querySelector('#revision').textContent.includes('Revision 10'))
      await btn('tab-Plans');await shot('legacy')
    }
  }
  await btn('tool-transit')
  for(const [x,y] of [[530,350],[648,404],[780,550]])await page.mouse.click(x,y)
  await btn('finish');await page.fill('#name','Shoreline');await page.selectOption('#vehicle','tram')
  await page.fill('#routeCode','T7');await page.fill('[data-stop="1"]','')
  await btn('save');await page.waitForSelector('#inspector .stop')
  assert.equal(await page.locator('#inspector .stop').count(),2)
  const route=(await plan()).features.at(-1)
  assert.equal(route.transport.type,'tram');assert.equal(route.transport.code,'T7')
  await btn('accept');await page.waitForSelector('#inspector .mark:text("accepted")')
  await btn('close');await btn('tab-Plans')
  const line=(await plan()).features.find(f=>f.kind==='rail'&&f.status==='accepted')
  await btn('select-'+line.id);await btn('vertical')
  await page.waitForSelector('#chart')
  const chart=await page.locator('#chart').boundingBox()
  await page.mouse.click(chart.x+.5*chart.width,chart.y+.34*chart.height)
  await page.waitForSelector('[data-remove="1"]')
  await page.selectOption('#vMode','bridge')
  await page.locator('[data-key="transition"][data-v="1"]').fill('75')
  await shot('profile')
  await btn('keepProfile')
  await page.waitForSelector('#inspector .mark:text("review")')
  const alt=(await plan()).features.at(-1)
  assert.equal(alt.design.points.length,3)
  assert.equal(alt.analysis.designed,true)
  assert.equal(alt.mode,'bridge')
  assert.deepEqual(alt.cubics,line.cubics)
  await page.locator('.audit summary').click()
  await page.fill('#auditForm [name=width]','22')
  await page.fill('#auditForm [name=maxSpan]','50')
  await page.locator('#auditForm button').click()
  await page.waitForSelector('#auditResults h3')
  await shot('corridor')
  await btn('decline')
  assert.deepEqual(errors,[])
  console.log('Browser checks passed on '+(real?'local snapshot':'demo')+'.')
}finally{
  await browser?.close();server.close();await once(server,'close')
  rmSync(temp,{recursive:true,force:true})
}
