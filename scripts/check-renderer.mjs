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
    // A single broad quad whose vertices all lie on dry land. The small
    // inland lake can only appear if depth is sampled in the fragment shader.
    const b=7168
    const city={bounds:{minX:-b,maxX:b,minZ:-b,maxZ:b},seaLevel:130,
      terrain:{width:3,height:3,scale:1/16},water:{width:3,height:3,scale:1},
      heights:new Uint16Array(9).fill(130*16),
      depths:Float32Array.of(0,0,0,0,10,0,0,0,0)}
    const texImage=gl.texImage2D.bind(gl)
    let uploads=0
    gl.texImage2D=(...args)=>{uploads++;return texImage(...args)}
    engine.flat(city,camera,{water:true},width,height)
    engine.ground(Float32Array.of(-b,-b,b,-b,b,b,b,b,-b,b,-b,-b),city)
    function pixel(y,options){
      engine.draw({...camera,h:city.seaLevel,z:4,...options})
      const rgb=new Uint8Array(4)
      gl.readPixels(width/2,height-y-1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgb)
      return [...rgb]
    }
    const report={first,steady,changed,released,uploads,
      lake:pixel(160,{layers:{water:true}}),dry:pixel(160,{}),
      distant:pixel(42,{tilt:73,perspective:true}),near:pixel(305,{tilt:73}),
      terrainError:gl.getError()}
    // A non-square off-centre map with a single northern water texel.
    // At 7 px/m the near bank should retain a smooth sub-texel gradient.
    const lake={...city,bounds:{minX:100,maxX:140,minZ:200,maxZ:260},
      water:{width:5,height:3,scale:1},depths:new Float32Array(15)}
    lake.depths[12]=10
    function flat(y,water){
      engine.flat(lake,{x:120,y,z:7},{water,relief:true,contours:true},width,height)
      const rgba=new Uint8Array(width*4)
      gl.readPixels(0,height/2,width,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
      const reds=Array.from({length:55},(_,i)=>rgba[(width/2+i)*4])
      return {center:reds[0],shades:new Set(reds).size}
    }
    return {...report,north:flat(-250,true),south:flat(-230,true),hidden:flat(-250,false),
      flatUploads:uploads,flatError:gl.getError()}
  },source)
  for(const [name,rebuilt] of [['first',64],['steady',0],['changed',1]])
    assert.deepEqual(report[name],{batches:64,textured:384,rebuilt,mismatches:0,error:0})
  assert.equal(report.released,0)
  assert.equal(report.terrainError,0)
  assert.equal(report.flatError,0)
  assert.equal(report.uploads,2,'Share the height and water uploads across flat and 3D')
  assert.equal(report.flatUploads,4,'Only a new city uploads a second pair')
  assert.ok(report.north.center<125&&report.north.shades>24,'Water shading should be smooth at street zoom')
  assert.ok(report.south.center>230&&report.hidden.center>230,'Respect north, camera motion and the water toggle')
  assert.ok(report.lake[0]<60&&report.lake[2]>150)
  assert.ok(report.dry[0]>230)
  assert.ok(report.distant[0]>212,'Perspective should show land beyond the former far plane')
  assert.deepEqual(report.near,report.dry,'Orthographic foreground should extend to the viewport edge')
  console.log('Verified 384 texture pages, fragment-level water, distant perspective terrain and near orthographic ground.')
}finally{await browser.close()}
