// Test the canvas that sits over both the flat and projected city.
import {strict as assert} from 'node:assert'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright'

const dir=mkdtempSync(join(tmpdir(),'planner-boundary-'))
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
  const p=await browser.newPage({viewport:{width:1440,height:920}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  p.setDefaultTimeout(6000)
  await p.addInitScript(()=>{
    const draw=CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText=function(label,...rest){
      if(this.canvas.id==='map'&&/ m² · |Edges cross/.test(label))window.reading=label
      return draw.call(this,label,...rest)
    }
  })
  const q=selector=>p.locator(selector).first(),m=p.mouse
  const readMove=async(x,y,expected)=>{
    await p.evaluate(()=>{window.reading=null})
    await m.move(x,y,{steps:3})
    await p.waitForFunction(text=>window.reading?.includes(text),expected)
  }
  const count=async n=>assert.match(await q('[data-draft] p').innerText(),new RegExp('^'+n+' corners'))
  const a=[640,310],b=[880,310],c=[880,520],d=[640,520]
  await p.goto(url)
  await q('[data-action=drawLots]').click()
  await q('[data-block=polygon]').click()
  await q('[data-snap]').uncheck()
  for(const point of [a,b,c,d])await m.click(...point)
  await count(4)
  await q('#commands [data-action=undo]').click()
  await count(3)
  await m.click(...d)
  await m.move(...b)
  await m.down()
  await readMove(760,590,'Edges cross')
  await m.up()
  // Insertion on the original flat edge also proves the bad drag rolled back.
  await m.move(760,310)
  await m.down()
  await p.waitForFunction(()=>document.querySelector('[data-draft] p').innerText.startsWith('5 corners'))
  await readMove(750,280,' ac')
  await m.up()
  await m.click(750,280,{button:'right'})
  await count(4)
  await m.move(...c)
  await m.down()
  await readMove(840,540,' ac')
  await p.keyboard.press('Escape')
  await m.up()
  await m.click(...c,{button:'right'})
  await count(3)
  await m.click(...a)
  await q('[name=spacingM]').waitFor()

  await p.reload()
  await q('#view3d').click()
  await q('[data-action=tool-area]').click()
  await m.click(...a)
  await m.click(...b)
  await readMove(...c,'Close ')
  await m.click(...c)
  await q('[data-orbit=ortho]').click()
  await readMove(...d,'Close ')
  await p.keyboard.press('Enter')
  await q('#name').waitFor()
  await p.reload()
  await q('[data-action=tool-area]').click()
  for(const point of [a,c,b,d,a])await m.click(...point)
  assert.equal(await q('#name').isVisible(),false)
  await p.keyboard.press('Control+z')
  await m.click(...a)
  await q('#name').waitFor()
  const plan=await (await fetch(url+'/api/plan',{headers:{'X-Planner':'1'}})).json()
  assert.equal(plan.revision,0)
  assert.deepEqual(errors,[])
  console.log('Passed lot and area measurement, invalid drop, hold, removal, cancel, closure and projection changes.')
}finally{
  await browser?.close()
  if(server?.listening)await new Promise(resolve=>server.close(resolve))
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
