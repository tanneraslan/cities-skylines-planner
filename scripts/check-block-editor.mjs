// Disposable demo city with an injected synthetic building catalog. Real
// frontage detection, packing, camera, selection, grouping and undo.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {chromium} from 'playwright'
import {packModel} from '../src/building-model.mjs'

const dir=mkdtempSync(join(tmpdir(),'planner-block-editor-'))
process.env.PLANNER_HOME=dir
process.env.PLANNER_DEMO='1'
process.env.PLANNER_EXTENSIONS=''
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  const {planBlock}=await import('../src/block-plan.mjs')
  const {demo,loadCity}=await import('../src/base.mjs')
  const city=loadCity(demo.manifest)
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const headers={'X-Planner':'1','Content-Type':'application/json'}
  const read=()=>fetch(url+'/api/plan',{headers}).then(r=>r.json())
  const before=await read()
  const action={op:'create',kind:'area',name:'Test square',points:[[350,-560],[550,-560],[550,-330],[350,-330]]}
  const edit=await fetch(url+'/api/edit',{headers,method:'POST',body:JSON.stringify({snapshot:before.snapshot,revision:before.revision,action})})
  assert.ok(edit.ok,await edit.text())
  let plan=await read()
  const assets=Array.from({length:9},(_,i)=>({
    assetId:'pdx_mods:13:'+String(i).padStart(24,'0'),packageId:'pdx_mods:13',packageName:'Test pack',
    version:'1',name:'Shop '+i,lotCells:{width:2,depth:4}
  }))
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||
    (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)})
  const page=await browser.newPage({viewport:{width:1470,height:900}})
  const errors=[],rows=[]
  const models=process.argv.includes('--models')
  let generation=0,polled=false,modelReads=0
  if(models){
    // Count distinct projected roof placements on the real map canvas.
    await page.addInitScript(()=>{
      const draw=CanvasRenderingContext2D.prototype.drawImage
      const text=CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText=function(label,...args){
        if(this.canvas.id==='map'&&/^≈ .* m gap$/.test(label))window.lastGap=label
        return text.call(this,label,...args)
      }
      window.roofs=new Set()
      CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
        if(this.canvas.id==='map'&&image.width===160&&image.height===160){
          const m=this.getTransform()
          window.roofs.add([m.a,m.b,m.c,m.d,m.e,m.f].join())
        }
        return draw.call(this,image,...args)
      }
    })
    const meta=await (await fetch(url+'/api/city',{headers})).json()
    assert.equal(meta.buildingModels,false)
    assert.equal((await fetch(url+'/api/building-model',{headers})).status,404)
    await page.route('**/api/city',r=>r.fulfill({json:{...meta,buildingModels:true}}))
    await page.route('**/api/status',async r=>{
      const status=await (await fetch(url+'/api/status',{headers})).json()
      polled=true
      await r.fulfill({json:{...status,inventoryStamp:'test-'+generation}})
    })
  }
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(6500)
  await page.route('**/api/building-facets',r=>r.fulfill({json:{snapshot:plan.snapshot,collections:[],groups:[],tags:[],total:9,rowEligible:9}}))
  await page.route('**/api/building-preview?*',r=>r.fulfill({json:{source:'unavailable'}}))
  await page.route('**/api/building-model?*',r=>{
    modelReads++
    if(!models)errors.push('Read attempted on a companion without model support')
    const q=Object.fromEntries(new URL(r.request().url()).searchParams)
    const ref=assets.find(a=>a.assetId===q.assetId&&a.version===q.version&&a.packageId===q.id)
    if(!ref||!['area','full'].includes(q.detail))errors.push('Unexpected building query')
    if(!ref||generation===1)return r.fulfill({json:{source:'unavailable'}})
    // A narrow triangular prism with a pitched roof and a real lot setback.
    const h=generation===0?10:15
    const positions=Float32Array.of(-5,0,-10,5,0,-10,0,h,-10,-5,0,10,5,0,10,0,h,10)
    const indices=Uint32Array.of(0,2,1,3,4,5,0,3,5,0,5,2,1,2,5,1,5,4)
    const data=packModel({building:ref,parts:[{positions,indices}]},ref)
    return r.fulfill({contentType:'application/octet-stream',body:Buffer.from(data)})
  })
  const nextStreet=Promise.withResolvers()
  await page.route('**/api/block-plan',async r=>{
    try{
      if(rows.length===1)await nextStreet.promise
      const {options}=r.request().postDataJSON()
      const row=planBlock(city,plan,options,assets)
      rows.push(row)
      return r.fulfill({json:row})
    }catch(e){errors.push(e.message);console.error(e.message);return r.fulfill({status:400,json:{error:e.message}})}
  })
  const act=id=>page.locator('[data-action="'+id+'"]').first().click()
  const op=id=>page.locator('[data-block="'+id+'"]').first().click()
  const wait=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const lots=page.locator('.frontage')
  await page.goto(url)
  await act('drawLots')
  const box=await page.locator('#map').boundingBox()
  for(const x of [200,300])await page.mouse.click(box.x+x,box.y+290)
  await page.keyboard.press('Escape')
  await lots.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Resume lots'}).click()
  assert.match(await page.innerText('[data-draft] p'),/2 corners/)
  await op('close')
  await act('tab-Plans')
  await act('select-'+plan.features.find(f=>f.name==='Test square').id)
  await act('planBlock')
  await page.waitForSelector('.frontage [data-lot]')
  assert.equal(await page.locator('[data-orient] option').count(),5)
  if(models)await page.waitForFunction(()=>window.roofs.size>=5)
  // Enter 3D midway through the fill. No interaction with a street or the
  // queue should be needed to see the other three rows arrive.
  const focus=text=>page.locator('#modelFocus').filter({hasText:text}).waitFor()
  await page.click('#view3d')
  try{await focus(models?'5 of 5 models':'5 estimated boxes')}
  finally{nextStreet.resolve()}
  const filled=()=>page.locator('.frontage output').filter({hasText:'across'}).waitFor()
  await filled()
  assert.equal(rows.length,4)
  assert.ok(rows.every(r=>r.lots.length===5))
  await focus(models?'20 of 20 models':'20 estimated boxes')
  const first=page.locator('[data-lot="0"]'),second=page.locator('[data-lot="1"]')
  const photos=page.locator('.lot-photo [data-block=pick]')
  await wait()
  const [a,b]=await Promise.all([photos.nth(0).boundingBox(),photos.nth(1).boundingBox()])
  assert(a.width>=120&&a.height>=110&&a.y===b.y&&b.x>a.x)
  assert.equal(await page.locator('.lot-gallery [data-model]:visible').count(),0)
  assert(await page.locator('[data-block=gallery]').evaluate(el=>el.classList.contains('at-gallery')))
  await second.locator('.lot-info > summary').click()
  assert(await second.locator('[data-model]').isVisible())
  assert(await lots.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await first.locator('.lot-locks summary').click()
  assert(!await second.locator('[data-model]').isVisible())
  const sizeLock=first.locator('[data-lock=size]')
  await sizeLock.check()
  assert(await first.locator('[data-block=swap]').isDisabled())
  await sizeLock.uncheck()
  await first.locator('.lot-locks summary').click()
  const beforePick=await photos.first().boundingBox()
  await photos.first().click()
  assert.equal(await photos.first().getAttribute('aria-pressed'),'true')
  await wait()
  assert(Math.abs((await photos.first().boundingBox()).y-beforePick.y)<=1)
  await photos.first().click()
  await op('gallery')
  await wait()
  assert.equal(await lots.evaluate(el=>el.scrollTop),0)
  const reads=modelReads
  if(models)await page.evaluate(()=>window.roofs.clear())
  await page.click('[data-orbit=flat]')
  if(models)await page.waitForFunction(()=>window.roofs.size>=20)
  await page.click('#view3d')
  await wait()
  await focus(models?'20 of 20 models':'20 estimated boxes')
  if(models)assert.equal(modelReads,reads,'Toggling projections reuses the block models')
  await op('face')
  assert.equal(await page.getAttribute('[data-block=face]','aria-pressed'),'true')
  await page.keyboard.press('Escape')
  assert.equal(await page.getAttribute('[data-block=face]','aria-pressed'),'false')
  assert.ok(await lots.isVisible())
  await page.click('[data-orbit=roof]')
  await wait()
  const z=Math.min((box.width-354)/200,box.height/230)/1.2
  const clickLot=async(i,key)=>{
    const [x,y]=rows[0].lots[i].center
    if(key)await page.keyboard.down(key)
    await page.mouse.click(box.x+(box.width-354)/2+(x-450)*z,box.y+box.height/2+(y+445)*z)
    if(key)await page.keyboard.up(key)
  }
  await clickLot(0,'Control')
  await clickLot(1)
  if(models){
    const height=text=>page.locator('[data-height]').filter({hasText:text}).waitFor()
    await height('10 m tall')
    if(!polled)await page.waitForResponse(r=>r.url().endsWith('/api/status'))
    generation=1
    await focus('20 estimated boxes')
    await height('Estimated volume')
    generation=2
    await focus('20 of 20 models')
    await height('15 m tall')
    assert.equal(await page.locator('[data-block=pin]').first().getAttribute('aria-pressed'),'true')
  }
  await clickLot(2,'Shift')
  assert.match(await page.innerText('[data-block=reroll]'),/2/)
  await page.click('[data-keep=size]')
  await op('reroll')
  await page.locator('.frontage output').filter({hasText:'selected'}).waitFor()
  const after=rows.at(-1)
  assert.equal(after.lots[0].pinned,true)
  assert.equal(after.lots[0].assetId,rows[0].lots[0].assetId)
  assert.ok(after.lots[1].lockedFields.includes('size'))
  assert.deepEqual(after.lots.slice(3).map(l=>l.assetId),rows[0].lots.slice(3).map(l=>l.assetId))
  const prompt=page.waitForEvent('dialog',{timeout:3000}).then(dialog=>dialog.dismiss())
  await op('polygon')
  await prompt
  assert.equal(await page.locator('.frontage [data-lot]').count(),5)
  await act('tool-road')
  await lots.waitFor({state:'hidden'})
  await act('tab-Layers')
  await act('layer-zoneGrid')
  await act('drawLots')
  await lots.waitFor()
  assert.equal(await page.locator('[data-block=pin]').first().getAttribute('aria-pressed'),'true')
  assert.ok(await page.locator('#model').isVisible())
  assert.equal((await read()).revision,plan.revision)
  await op('save')
  await page.locator('[data-count]').filter({hasText:'3 street edges'}).waitFor()
  assert.equal((await read()).features.filter(f=>f.status==='review'&&f.assetRef).length,5)
  await op('pause')
  if(models){
    await focus('5 planned models')
    await page.click('[data-orbit=ortho]')
    await wait()
    await focus('5 planned models')
  }
  assert.equal(await page.locator('[data-action=layer-zoneGrid]').getAttribute('aria-pressed'),'true')
  const undone=page.waitForResponse(r=>r.url().endsWith('/api/edit'))
  await act('undo');await undone
  const restored=await read()
  assert.deepEqual(restored.features,plan.features)
  // The mock solver must use the undo's new revision, just like the server.
  plan=restored
  await page.reload()
  await act('tab-Plans')
  await act('select-'+plan.features.find(f=>f.name==='Test square').id)
  await act('planBlock')
  await filled()
  if(await page.locator('#view3d').isVisible())await page.click('#view3d')
  await op('next')
  const start=rows.length
  await page.locator('[name=maxCount]').evaluate(input=>{
    input.form.elements.spacingM.value='3'
    input.value='2'
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.form.requestSubmit()
  })
  await filled()
  await focus(models?'8 of 8 models':'8 estimated boxes')
  assert.equal(rows.length,start+4,'Changing shared preferences updates other streets too')
  assert.ok(rows.slice(start).every(r=>r.lots.length===2))
  if(models){
    const spacing=lots.locator('[data-composition] summary')
    await spacing.filter({hasText:'Building spacing ·'}).waitFor()
    await spacing.click()
    await page.waitForFunction(()=>window.lastGap)
    const gap=await page.evaluate(()=>window.lastGap)
    assert.ok(parseFloat(gap.slice(2))>3,'The projected gap includes both side yards')
    await page.evaluate(()=>{window.lastGap=null})
    await page.click('[data-orbit=flat]')
    await page.waitForFunction(()=>window.lastGap)
    assert.equal(await page.evaluate(()=>window.lastGap),gap)
    await page.click('#view3d')
  }
  const aligned=page.waitForRequest(r=>r.url().endsWith('/api/lot-zones'))
  await page.selectOption('[data-orient]',{index:1})
  assert.equal((await aligned).postDataJSON().options.preferred.length,2)
  assert.deepEqual(errors,[])
  console.log('Passed draft resume, 4 frontages, '+(models?'20 meshes and playset changes':'20 selectable boxes')+', locks, selected shuffle, tool switch, review and undo.')
}finally{
  await browser?.close()
  if(server?.listening)await new Promise(done=>server.close(done))
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
