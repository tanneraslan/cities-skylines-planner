// Generate the two inspection views inside the local MCP process. No browser,
// texture files, external service or persistent copy of the models is needed.
import {modelFaces,modelInfo,modelKey,roofMask,lotTransform} from './building-model.mjs'
import {png} from './png.mjs'
import {composeRow} from './composition.mjs'
import {fittedTransform} from './lot-fit.mjs'

export async function blockView(lots,read,fit,placement,layout){
  if(!lots.length)return null
  if(typeof read!=='function')throw TypeError('A building model reader is required.')
  // Keep the camera on the selected street even when the first building
  // turns to face a cross street. Back points into the block on either side.
  const reference=lots.find(l=>!l.pose)??lots[0]
  const [a,b]=reference.outline
  const [x0,y0]=placement?.origin??a
  const [nx,ny]=placement?.back??[(a[1]-b[1])/reference.spanM,(b[0]-a[0])/reference.spanM]
  const local=([u,v])=>[(v-y0)*nx-(u-x0)*ny,-(u-x0)*nx-(v-y0)*ny]
  const row=[],cache=new Map()
  let triangles=0
  for(const [index,lot] of lots.entries()){
    const ref=lot.item.assetRef
    const key=modelKey(ref)+':'+lot.spanM+':'+lot.depthM
    let model=cache.get(key)
    if(model===undefined){
      try{
        const data=await read(ref)
        if(data&&data.building.name===ref.assetName&&data.building.lotCells.width*8===lot.spanM&&
            data.building.lotCells.depth*8===lot.depthM)model={...data,info:modelInfo(data)}
      }catch{}
      cache.set(key,model??null)
    }
    if(model){
      if(triangles+model.info.triangles>420000)model=null
      else triangles+=model.info.triangles
    }
    const study=fit?.lots[index]
    const [x]=local(lot.center)
    const footprint=(study?.adjusted?study.outline:lot.outline).map(local)
    const transform=study?.adjusted?fittedTransform(lot,study.outline,0):lotTransform(lot,0)
    const warp=(p,i)=>local(transform(p,i))
    const parcel=lot.plot?.length>=3?lot.plot.map(local):null
    row.push({index,x,footprint,parcel,model,warp})
  }
  const details=row.slice().sort((a,b)=>a.x-b.x).map(({index,model})=>({lot:index+1,
    geometry:model?{...model.info,baseColor:model.parts.some(p=>p.tile),projectedLotPercent:roofMask(model)?.percent??null}:null}))
  return {details,png:render(row),composition:composeRow(lots,row.map(v=>v.model),layout)}
}

function render(row){
  const W=1152,H=832,half=H/2
  const buf=Buffer.alloc(W*H*4),depth=new Float32Array(W*H).fill(-Infinity)
  const corners=row.flatMap(v=>v.footprint)
  const left=Math.min(...corners.map(p=>p[0])),right=Math.max(...corners.map(p=>p[0]))
  const near=Math.max(0,...corners.map(p=>p[1])),far=Math.min(0,...corners.map(p=>p[1]))
  const back=near-far,high=Math.max(1,...row.map(v=>v.model?.info.heightM||0))
  const scale=Math.min((W-70)/(right-left),(half-70)/Math.max(back,high+.16*back))
  const origin=W/2-scale*(left+right)/2
  const floor=(half+(high-.16*(far+near))*scale)/2
  // Fit front and rear yards into the plan without shrinking the street elevation.
  // Keep the two scales identical for legacy rows without parcel geometry.
  const land=row.flatMap(v=>v.parcel??[])
  const low=Math.min(far,...land.map(p=>p[1])),highZ=Math.max(near,...land.map(p=>p[1]))
  const minX=Math.min(left,...land.map(p=>p[0])),maxX=Math.max(right,...land.map(p=>p[0]))
  const planScale=Math.min(scale,(W-70)/(maxX-minX),(half-70)/(highZ-low))
  const planOrigin=W/2-planScale*(minX+maxX)/2,front=half*1.5-(low+highZ)*planScale/2
  function rect(x,y,w,h,rgb){
    for(let v=Math.max(0,Math.round(y));v<Math.min(H,Math.round(y+h));v++)
      for(let u=Math.max(0,Math.round(x));u<Math.min(W,Math.round(x+w));u++)buf.writeUInt32BE(rgb,(v*W+u)*4)
  }
  rect(0,0,W,half,0xe6eff1ff);rect(0,half,W,half,0xf7f5edff)
  rect(0,half-1,W,2,0xb2c4c2ff)
  rect(0,floor,W,9,0xabbabaff);rect(0,front+(highZ-near)*planScale,W,9,0xabbabaff)
  function fillPlot(points,color){
    const quad=points.map(([x,z])=>[planOrigin+x*planScale,front+z*planScale])
    const top=Math.round(Math.min(...quad.map(p=>p[1])))
    const bottom=Math.round(Math.max(...quad.map(p=>p[1])))
    for(let y=top;y<bottom;y++){
      const v=y+.5
      const crossings=[]
      for(let j=0;j<quad.length;j++){
        const [x0,y0]=quad[j],[x1,y1]=quad[(j+1)%quad.length]
        if((v<y0)===(v<y1))continue
        crossings.push(x0+(x1-x0)*(v-y0)/(y1-y0))
      }
      crossings.sort((a,b)=>a-b)
      for(let k=1;k<crossings.length;k+=2){
        const lo=crossings[k-1],hi=crossings[k]
        rect(lo,y,hi-lo,1,0x55756eff)
        if(y>top)rect(lo+1,y,hi-lo-2,1,color)
      }
    }
  }
  for(const {parcel} of row)if(parcel)fillPlot(parcel,0xe4ecd6ff)
  for(const {footprint,model} of row)fillPlot(footprint,model?0xcfddceff:0xdad9d5ff)
  // Mark actual front edges after the parcel fills. A rotated edge can be
  // vertical in plan view or run opposite to the rest of the row.
  for(const {footprint:[[x,z],[u,v]],model} of row){
    for(const [ox,oy,sx,sy] of [[planOrigin,front,planScale,planScale],[origin,floor,scale,.16*scale]]){
      const steps=Math.ceil(Math.hypot(u-x,v-z)*sx)
      for(let i=1;i<steps;i++){
        const px=ox+(x+(u-x)*i/steps)*sx,py=oy+(z+(v-z)*i/steps)*sy
        rect(px-1,py-1,3,4,model?0xf3a13dff:0x8a9092ff)
      }
    }
  }
  const triangle=raster(W,H,buf,depth,half,75000000)
  for(const {model,warp} of row){
    if(!model)continue
    function project(p,i,top,uv){
      const h=Math.max(0,p[i+1]),[u,z]=warp(p,i)
      const l=i/3*2
      return [top?planOrigin+u*planScale:origin+u*scale,top?front+z*planScale:floor+(.16*z-h)*scale,top?h:z+.16*h,uv?.[l],uv?.[l+1]]
    }
    modelFaces(model,(p,a,b,c,tone,{tile,uv},light)=>{
      triangle(project(p,a,false,uv),project(p,b,false,uv),project(p,c,false,uv),tone,false,tile,light)
      triangle(project(p,a,true,uv),project(p,b,true,uv),project(p,c,true,uv),tone,true,tile,light)
    })
  }
  return finish(W,H,buf,depth)
}

// Build only the levels used by this image. Repeated windows and fine trim
// should average into a stable color when several texels occupy one pixel.
function materialLevels(){
  const cache=new Map()
  let remaining=8*1024*1024
  return (tile,size,level)=>{
    let pages=cache.get(tile)
    if(!pages){pages=[tile];cache.set(tile,pages)}
    while(pages.length<=level){
      const src=pages.at(-1),width=size>>(pages.length-1)
      const bytes=src.length/4
      if(bytes>remaining||width<2)break
      remaining-=bytes
      const dst=new Uint8Array(bytes),stride=width*4
      let out=0
      for(let row=0;row<src.length;row+=2*stride){
        for(let i=row;i<row+stride;i+=8){
          for(let j=i;j<i+3;j++)dst[out++]=(src[j]+src[j+4]+src[j+stride]+src[j+stride+4]+2)>>2
          out++ // Base color uses RGB only, as in the WebGL facade shader.
        }
      }
      pages.push(dst)
    }
    return pages[Math.min(level,pages.length-1)]
  }
}

function raster(W,H,buf,depth,half,budget){
  const material=materialLevels()
  // Barycentric z-buffer. Limit total work even for overlapping huge faces.
  function triangle(a,b,c,tone,overhead,tile,light){
    const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))),x1=Math.min(W-1,Math.floor(Math.max(a[0],b[0],c[0])))
    const y0=Math.max(overhead?half:0,Math.ceil(Math.min(a[1],b[1],c[1]))),y1=Math.min(overhead?H-1:half-1,Math.floor(Math.max(a[1],b[1],c[1])))
    const u=b[0]-a[0],v=b[1]-a[1],p=c[0]-a[0],q=c[1]-a[1],det=u*q-p*v
    if(Math.abs(det)<1e-6||x1<x0||y1<y0)return
    budget-=(x1-x0+1)*(y1-y0+1)
    if(budget<0)throw Error('This block is too complex for a picture. Try fewer buildings.')
    // Both detail tiers use square power-of-two RGBA pages. Repeat negative UVs too.
    let size=tile?Math.sqrt(tile.byteLength/4):0
    if(tile){
      // Both cameras are orthographic, so UV derivatives are constant on
      // a face. Choose one resolution per triangle, then filter within it.
      const du=b[3]-a[3],dv=b[4]-a[4],eu=c[3]-a[3],ev=c[4]-a[4]
      const dx=(q*du-v*eu)**2+(q*dv-v*ev)**2
      const dy=(u*eu-p*du)**2+(u*ev-p*dv)**2
      const density=Math.max(dx,dy)*size*size/(det*det)
      if(density>=2){
        tile=material(tile,size,Math.round(.5*Math.log2(density)))
        size=Math.sqrt(tile.byteLength/4)
      }
    }
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const r=((x-a[0])*q-(y-a[1])*p)/det,s=((y-a[1])*u-(x-a[0])*v)/det
      if(r<0||s<0||r+s>1)continue
      const k=y*W+x,z=a[2]+r*(b[2]-a[2])+s*(c[2]-a[2])
      if(z<depth[k])continue
      depth[k]=z
      if(tile){
        const tx=(a[3]+r*(b[3]-a[3])+s*(c[3]-a[3]))*size-.5
        const ty=(a[4]+r*(b[4]-a[4])+s*(c[4]-a[4]))*size-.5
        const ix=Math.floor(tx),iy=Math.floor(ty),fx=tx-ix,fy=ty-iy,mask=size-1
        const left=(ix&mask)*4,right=((ix+1)&mask)*4
        const top=(iy&mask)*size*4,bottom=((iy+1)&mask)*size*4
        for(let j=0;j<3;j++){
          const hi=tile[top+left+j]*(1-fx)+tile[top+right+j]*fx
          const lo=tile[bottom+left+j]*(1-fx)+tile[bottom+right+j]*fx
          buf[4*k+j]=Math.min(255,Math.round(((hi*(1-fy)+lo*fy)*.92+17)*light))
        }
      }else for(let j=0;j<3;j++)buf[4*k+j]=Math.round(tone[j]*255)
    }
  }
  return triangle
}

function finish(W,H,buf,depth){
  // Trace depth breaks to distinguish adjacent wings and roof steps.
  for(let i=W;i<depth.length-W;i++){
    if(!Number.isFinite(depth[i]))continue
    if(depth[i]-Math.min(depth[i-1],depth[i+1],depth[i-W],depth[i+W])>.38)
      for(let k=0;k<3;k++)buf[i*4+k]*=.68
  }
  return png(W,H,buf)
}

// A three-quarter view of the local mesh, not an in-game thumbnail.
// Frame the geometry itself, avoiding excess whitespace on deep or odd lots.
export function studyThumbnail(data){
  const model={...data,info:modelInfo(data)}
  if(model.info.triangles>50000)return null
  // Two samples per axis keep narrow trim and sloping roof edges legible.
  const W=352,H=304,buf=Buffer.alloc(W*H*4),depth=new Float32Array(W*H).fill(-Infinity)
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity
  const c=Math.cos(.54),s=Math.sin(.54),up=Math.sin(.43),front=Math.cos(.43)
  function project(p,i){
    const x=-p[i]*c+p[i+2]*s,z=p[i]*s+p[i+2]*c,h=Math.max(0,p[i+1])
    return [x,up*z-h*front,front*z+h*up]
  }
  modelFaces(model,(p,a,d,e)=>{
    for(const i of [a,d,e]){
      const [x,y]=project(p,i)
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
    }
  })
  const scale=Math.min((W-28)/(r-l),(H-28)/(b-t))
  if(!Number.isFinite(scale))return null
  function point(p,i,uv){
    const [x,y,z]=project(p,i)
    const j=i/3*2
    return [W*.5+(x-.5*(l+r))*scale,H*.5+(y-.5*(t+b))*scale,z,uv?.[j],uv?.[j+1]]
  }
  const draw=raster(W,H,buf,depth,H,10000000)
  modelFaces(model,(p,i,j,k,_,{tile,uv})=>{
    // Two-sided daylight. A reversed winding in a lower LOD shouldn't
    // turn the entire street-facing wall black. Leave untextured clay neutral.
    const ux=p[j]-p[i],uy=p[j+1]-p[i+1],uz=p[j+2]-p[i+2]
    const vx=p[k]-p[i],vy=p[k+1]-p[i+1],vz=p[k+2]-p[i+2]
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
    const sign=front*(s*x+c*z)+up*y<0?-1:1
    const light=.66+.46*Math.max(0,sign*(-.37*x+.72*y+.57*z)/Math.hypot(x,y,z))
    draw(point(p,i,uv),point(p,j,uv),point(p,k,uv),
      [.86*light,.87*light,.85*light],false,tile,light)
  })
  const image=Buffer.alloc(W*H)
  let visible=false
  for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2){
    const out=y*W+2*x
    let red=0,green=0,blue=0,n=0
    for(let j=0;j<4;j++){
      const q=(y+(j>>1))*W+x+(j&1)
      if(!Number.isFinite(depth[q]))continue
      red+=buf[4*q];green+=buf[4*q+1];blue+=buf[4*q+2];n++
    }
    if(!n)continue
    visible=true
    // Average only covered samples for straight-alpha PNG output.
    image[out]=Math.round(red/n);image[out+1]=Math.round(green/n)
    image[out+2]=Math.round(blue/n);image[out+3]=Math.round(n*255/4)
  }
  return visible?{mimeType:'image/png',bytes:Buffer.from(png(W/2,H/2,image),'base64')}:null
}
