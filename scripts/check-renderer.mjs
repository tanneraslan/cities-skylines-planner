// Render synthetic parcels and inspect their pixels in an isolated WebGL 2
// canvas. No live server or player inventory is needed.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {chromium} from 'playwright'

const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const executablePath=process.env.PLANNER_BROWSER||(existsSync(edge)?edge:undefined)
const source=readFileSync(new URL('../web/renderer.mjs',import.meta.url)).toString('base64')
const browser=await chromium.launch({executablePath})
try{
  const page=await browser.newPage({deviceScaleFactor:1})
  const report=await page.evaluate(async source=>{
    const {renderer}=await import('data:text/javascript;base64,'+source)
    const canvas=document.body.appendChild(document.createElement('canvas'))
    const width=480,height=320
    canvas.style.cssText='width:480px;height:320px'
    const engine=renderer(canvas),gl=canvas.getContext('webgl2')
    const camera={x:0,y:0,z:1,h:0,tilt:0,yaw:0,perspective:false,opacity:1}
    function make(i,color){
      const center=[20*(i%24)+10-width/2,20*Math.floor(i/24)+10-height/2]
      const tile=new Uint8Array(128*128*4)
      const pixels=new Uint32Array(tile.buffer)
      pixels.fill(0xff000000|(255<<(8*color)))
      return {i:i%12,zi:Math.floor(i/12),lot:{center,assetId:'model-'+i},color,
        model:{info:{triangles:2},parts:[{tile}]}}
    }
    const entries=Array.from({length:384},(_,i)=>make(i,(i*7+Math.floor(i/6))%3))
    function mesh(group){
      const vertices=[],tiles=[]
      for(const e of group){
        const layer=tiles.push(e.model.parts[0].tile)
        const [x,y]=e.lot.center
        for(const [dx,dy] of [[-7,-7],[7,-7],[7,7],[7,7],[-7,7],[-7,-7]]){
          vertices.push(x+dx,y+dy,1,1,1,1,.5,.5,layer)
        }
      }
      return {vertices:new Float32Array(vertices),tiles,surfaces:[],textured:group.length}
    }
    function check(){
      const stats=engine.buildings.sync(entries,mesh)
      engine.draw(camera)
      const pixels=new Uint8Array(width*height*4)
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      const mismatches=entries.filter(({lot:{center:[x,y]},color})=>{
        const offset=4*((height/2-y-1)*width+width/2+x)
        for(let i=0;i<3;i++)if(i===color?pixels[offset+i]<235:pixels[offset+i]>40)return true
        return false
      }).length
      return {...stats,mismatches,error:gl.getError()}
    }
    const first=check(),steady=check()
    entries[289]=make(289,(entries[289].color+1)%3)
    const changed=check()
    engine.buildings.clear()
    engine.draw(camera)
    const released=gl.getError()
    return {first,steady,changed,released}
  },source)
  for(const [name,rebuilt] of [['first',64],['steady',0],['changed',1]])
    assert.deepEqual(report[name],{batches:64,textured:384,rebuilt,mismatches:0,error:0})
  assert.equal(report.released,0)
  console.log('384 texture pages verified on initial draw, redraw and one-building change. Rebuilt 64, 0 and 1 groups.')
}finally{await browser.close()}
