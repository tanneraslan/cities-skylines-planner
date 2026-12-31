// CPU counterpart to the city vertex shader. Distances are CSS pixels.
export function projection({x,y,z,h,yaw,tilt,perspective,width,height,city},ground){
  const rad=Math.PI/180,c=Math.cos(yaw*rad),s=Math.sin(yaw*rad)
  const a=Math.cos(tilt*rad),b=Math.sin(tilt*rad),f=1.25*height,D=f/z,P=+perspective
  // Grazing rays can reach the far side of the city even at maximum zoom.
  // Parallel rays also cover ground behind the nominal camera origin.
  const box=city?.bounds
  const span=box?Math.hypot(box.maxX-box.minX,box.maxZ-box.minZ):32768
  const far=D+span+2048,near=P?Math.max(.5,D*.01):-far
  function screen(p,alt=ground(p)){
    const u=p[0]-x,v=p[1]-y,t=c*v-s*u,d=alt-h
    const scale=f/Math.max(D*.01,D-P*(t*b+d*a))
    return [width/2+scale*(c*u+s*v),height/2+scale*(a*t-b*d)]
  }
  function at([px,py],alt){
    const m=(py-height/2)/f,d=alt-h
    const t=(m*(D-P*d*a)+b*d)/Math.max(.01,a+m*b*P)
    const u=(px-width/2)*(D-P*(t*b+d*a))/f
    return [x+c*u-s*t,y+s*u+c*t]
  }
  function world(pixel){
    let q=at(pixel,h)
    for(let i=0;i<6;i++){
      const p=at(pixel,ground(q))
      if(Math.hypot(p[0]-q[0],p[1]-q[1])*z<.15)return p
      q=p
    }
    return q
  }
  // Measure along the view axis so near and far clipping match WebGL, even
  // when the camera is below a roof or a ray points above the horizon.
  function pick([px,py],entries){
    const r=(px-width/2)/f,m=(py-height/2)/f
    const right=r*D*(1-P),south=b*D+a*m*D*(1-P)
    const origin=[x+c*right-s*south,y+s*right+c*south,h+a*D-b*m*D*(1-P)]
    const t=a*m*P-b,dir=[c*r*P-s*t,s*r*P+c*t,-a-b*m*P]
    let best=null,depth=far
    for(const entry of entries){
      const hit=entry.surface
        ?surfaceDepth(entry.surface,origin,dir,near,depth)
        :envelopeDepth(entry,origin,dir,near,depth)
      if(hit<depth){depth=hit;best=entry}
    }
    return best
  }
  function inFront([u,v],alt){
    const depth=D-((c*(v-y)-s*(u-x))*b+(alt-h)*a)
    return depth>=near&&depth<=far
  }
  // Cull only if the entire building lies outside one clipping plane. In a
  // street view the foundation can be below the screen and the roof above it.
  // Test before dividing by depth, just as the renderer clips its triangles.
  function intersectsVolume(outline,base,top,padding=0){
    const dx=(width/2+padding)/f,dy=(height/2+padding)/f
    let outside=63
    for(const [u,v] of outline){
      const t=c*(v-y)-s*(u-x),right=c*(u-x)+s*(v-y)
      for(let i=0;i<2;i++){
        const d=(i?top:base)-h
        const depth=D-(t*b+d*a),w=P?depth:D,down=a*t-b*d
        outside&=(depth<near?1:0)|(depth>far?2:0)|
          (right< -dx*w?4:0)|(right>dx*w?8:0)|
          (down< -dy*w?16:0)|(down>dy*w?32:0)
        if(!outside)return true
      }
    }
    return false
  }
  return {screen,world,pick,at,inFront,intersectsVolume,far}
}

// An oblique view has no linear pixel-to-ground scale. Sample all four sides
// and clip the estimate to the loaded city, including near the horizon.
export function groundBounds({width,height,x,y,world},bounds){
  let l=x,t=y,r=x,b=y
  function include(u,v){
    const [a,d]=world([u,v])
    if(!Number.isFinite(a)||!Number.isFinite(d))return
    l=Math.min(l,a);r=Math.max(r,a);t=Math.min(t,d);b=Math.max(b,d)
  }
  for(let i=0;i<=8;i++){
    include(width*i/8,0);include(width*i/8,height)
    include(0,height*i/8);include(width,height*i/8)
  }
  return [Math.max(bounds.minX,l),Math.max(-bounds.maxZ,t),Math.min(bounds.maxX,r),Math.min(-bounds.minZ,b)]
}

// Keep only the transformed positions of the triangles actually drawn. This
// includes overhangs and fitted lots and releases the larger staging buffer.
export function pickSurface(vertices,stride=3){
  if(!Number.isInteger(stride)||stride<3||vertices.length%(3*stride))throw Error('Expected complete triangles')
  const xyz=new Float32Array(3*vertices.length/stride)
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity]
  for(let i=0,j=0;i<vertices.length;i+=stride){
    for(let k=0;k<3;k++){
      const value=xyz[j++]=vertices[i+k]
      if(value<min[k])min[k]=value
      if(value>max[k])max[k]=value
    }
  }
  return {xyz,min,max}
}

function surfaceDepth({xyz:p,min,max},origin,dir,near,far){
  // Reject whole buildings before testing their triangles.
  let lo=near,hi=far
  for(let k=0;k<3;k++){
    const a=min[k]-origin[k],b=max[k]-origin[k],d=dir[k]
    if(Math.abs(d)<1e-12){
      if(a>0||b<0)return Infinity
    }else{
      lo=Math.max(lo,Math.min(a/d,b/d))
      hi=Math.min(hi,Math.max(a/d,b/d))
      if(hi<lo-1e-8)return Infinity
    }
  }
  const [ox,oy,oz]=origin,[dx,dy,dz]=dir
  // Two-sided Möller–Trumbore intersection, without per-face allocations.
  let best=far
  for(let i=0;i<p.length;i+=9){
    const ax=p[i],ay=p[i+1],az=p[i+2]
    const ux=p[i+3]-ax,uy=p[i+4]-ay,uz=p[i+5]-az
    const vx=p[i+6]-ax,vy=p[i+7]-ay,vz=p[i+8]-az
    const px=dy*vz-dz*vy,py=dz*vx-dx*vz,pz=dx*vy-dy*vx
    const det=ux*px+uy*py+uz*pz
    if(Math.abs(det)<1e-10)continue
    const tx=ox-ax,ty=oy-ay,tz=oz-az
    const u=(tx*px+ty*py+tz*pz)/det
    if(u< -1e-8||u>1+1e-8)continue
    const qx=ty*uz-tz*uy,qy=tz*ux-tx*uz,qz=tx*uy-ty*ux
    const v=(dx*qx+dy*qy+dz*qz)/det
    if(v< -1e-8||u+v>1+1e-8)continue
    const distance=(vx*qx+vy*qy+vz*qz)/det
    if(distance>=near&&distance<best)best=distance
  }
  return best
}

// Still-loading lots have only a convex footprint and an estimated height.
function envelopeDepth({outline,top,base},origin,dir,near,far){
  const [x,y,z]=origin,[dx,dy,dz]=dir
  let lo=near,hi=far
  function clip(value,rate){
    if(Math.abs(rate)<1e-12)return value>=0
    if(rate>0)lo=Math.max(lo,-value/rate)
    else hi=Math.min(hi,-value/rate)
    return lo<=hi
  }
  if(!clip(z-base,dz)||!clip(top-z,-dz))return Infinity
  const [a,b,c]=outline
  const sign=Math.sign((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
  if(!sign)return Infinity
  for(let k=0;k<outline.length;k++){
    const [u,v]=outline[k],[r,t]=outline[(k+1)%outline.length]
    const nx=(v-t)*sign,ny=(r-u)*sign
    if(!clip((x-u)*nx+(y-v)*ny,dx*nx+dy*ny))return Infinity
  }
  return lo
}
