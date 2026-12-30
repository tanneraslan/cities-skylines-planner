// Exercise the shared editor in an isolated synthetic workspace. No save
// reader, live watcher, installed building catalog or persistent captures.
import {strict as assert} from 'node:assert'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright'

const dir=mkdtempSync(join(tmpdir(),'planner-camera-'))
process.env.PLANNER_HOME=dir
process.env.PLANNER_DEMO='1'
let server,browser
try{
  const {makeServer}=await import('../src/server.mjs')
  server=makeServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const read=async path=>(await fetch(url+'/api/'+path,{headers:{'X-Planner':'1'}})).json()
  browser=await chromium.launch({executablePath:process.env.PLANNER_BROWSER||
    (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)})
  const p=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  p.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname)})
  p.setDefaultTimeout(8000)
  const q=selector=>p.locator(selector).first()
  const act=id=>q('[data-action="'+id+'"]').click()
  const camera=id=>q('[data-orbit="'+id+'"]').click()
  const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await p.goto(url)
  await p.waitForFunction(()=>document.querySelector('#scale span').textContent.length>0)
  assert.equal((await read('plan')).revision,0)
  const box=await q('#map').boundingBox()
  const x=box.x+box.width/2,y=box.y+box.height/2
  await q('#view3d').click()
  await settle()
  assert.ok(await q('#model').isVisible())
  await p.keyboard.press('ArrowRight')
  await p.mouse.move(x,y)
  await p.mouse.down({button:'right'})
  await p.mouse.move(x-320,y-30,{steps:6})
  await p.mouse.up({button:'right'})
  await settle()

  async function share(mode){
    await act('agent')
    await q('#viewPreview').waitFor()
    // Every pixel should include the opaque WebGL base, even on a map with
    // no drawings. Sampling color variation catches a cleared canvas too.
    const picture=await q('#viewPreview').evaluate(canvas=>{
      const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
      const colors=new Set()
      let transparent=0
      for(let i=0;i<data.length;i+=4*37){
        if(data[i+3]<250)transparent++
        colors.add((data[i]<<16)+(data[i+1]<<8)+data[i+2])
      }
      return {transparent,colors:colors.size}
    })
    assert.equal(picture.transparent,0)
    assert.ok(picture.colors>6)
    assert.equal((await read('agent-view')).shared,null)
    await q('#shareView').click()
    await q('#copyView').waitFor()
    const {shared}=await read('agent-view')
    assert.equal(shared.camera?.kind,mode)
    const [l,t,r,b]=shared.bbox
    assert.ok(l<r&&t<b)
    if(mode){
      assert.ok(shared.camera.yawDegrees>90&&shared.camera.yawDegrees<180)
      assert.ok(shared.camera.tiltDegrees>0)
      assert.match(await q('#viewPrompt').inputValue(),/approximate/)
    }
    await q('#clearView').click()
    await p.waitForFunction(()=>document.querySelector('#clearView').disabled&&document.querySelector('#viewReady').hidden)
    await p.keyboard.press('Escape')
    assert.equal(await q('#model').isVisible(),!!mode)
    console.log(mode||'Flat',picture.colors,'sampled colors, ordered bounds and explicit sharing verified')
  }
  await share('perspective')
  await act('layer-roads')
  await act('layer-roads')
  await act('tool-road')
  await p.mouse.click(x-120,y-50)
  await camera('ortho')
  await p.mouse.click(x+65,y+45)
  await act('finish')
  await q('#name').fill('Camera check')
  await camera('perspective')
  assert.equal(await q('#name').inputValue(),'Camera check')
  await act('save')
  await q('[data-action=edit]').waitFor()
  const plan=await read('plan')
  assert.equal(plan.features.length,1)
  const [road]=plan.features
  assert.equal(road.name,'Camera check')
  assert.equal(road.points.length,2)
  assert.ok(road.points.flat().every(Number.isFinite))
  await camera('ortho')
  await share('orthographic')
  await act('edit')
  await q('#name').fill('Still editing')
  await camera('flat')
  assert.equal(await q('#name').inputValue(),'Still editing')
  await act('save')
  await q('[data-action=edit]').waitFor()
  assert.deepEqual((await read('plan')).features[0].points,road.points)
  await share(undefined)
  assert.deepEqual(errors,[])
  console.log('Projection changes preserved the draft, edit fields and alignment.')
}finally{
  await browser?.close()
  if(server?.listening)await new Promise(resolve=>server.close(resolve))
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
