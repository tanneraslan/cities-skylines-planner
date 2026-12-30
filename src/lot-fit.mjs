// Pure preview in a common frontage frame. Polygon x runs along the street,
// y away from it. Original rectangles and pins are never rewritten.
const EPS=1e-6
const error=message=>{throw Error(message)}
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)
const delta=([x,y],[u,v])=>Math.hypot(x-u,y-v)
const clamp=(a,v,b)=>Math.min(b,Math.max(a,v))
const round=v=>Math.round(100*v)/100
function area(points){
  let sum=0
  for(let i=0;i<points.length;i++){
    const [x,y]=points[i],[u,v]=points[(i+1)%points.length]
    sum+=x*v-y*u
  }
  return sum/2
}

// Keep every corner inside every inward half-plane. Only a convex boundary
// permits this proof on the four corners without missing a cut through a lot.
export function boundary(vertices,margin){
  const poly=vertices.slice()
  if(delta(poly[0],poly.at(-1))<EPS)poly.pop()
  const size=area(poly)
  if(Math.abs(size)<.01)error('Choose a boundary with a usable interior.')
  if(size<0)poly.reverse()
  return poly.map(([x,y],i)=>{
    const [u,v]=poly[(i+1)%poly.length],length=Math.hypot(u-x,v-y)
    if(length<EPS||poly.some((p,j)=>j!==i&&delta(p,[x,y])<EPS))
      error('Remove duplicate points from the boundary.')
    const a=(y-v)/length,b=(u-x)/length,c=a*x+b*y
    if(poly.some(([s,t])=>a*s+b*t<c-EPS))
      error('Split this boundary into convex pieces. A triangle or trapezoid works well.')
    // An existing frontage setback already handles the road-facing edge.
    return {a,b,c:c+(Math.abs(a)<EPS&&b>0?0:margin)}
  })
}

function section(planes,y){
  let lo=-Infinity,hi=Infinity
  for(const {a,b,c} of planes){
    const s=c-b*y
    if(Math.abs(a)<1e-10){
      if(s>EPS)return null
    }else if(a>0)lo=Math.max(lo,s/a)
    else hi=Math.min(hi,s/a)
  }
  return lo>hi+EPS?null:[lo,hi]
}

// Clip a candidate rectangle to the inset polygon, preserving the intervening
// party walls and any holes deliberately left in the row by obstruction checks.
function clip(poly,{a,b,c}){
  const out=[]
  let [x,y]=poly.at(-1),s=a*x+b*y-c
  for(const [u,v] of poly){
    const t=a*u+b*v-c
    if((s>=0)!==(t>=0))out.push([x+(u-x)*s/(s-t),y+(v-y)*s/(s-t)])
    if(t>=0)out.push([u,v])
    x=u;y=v;s=t
  }
  return out
}

// Distances are in the street's own frame, regardless of camera or road
// direction. Report the deepest intrusion and its perpendicular to the
// limiting edge. Touching the edge is legal, as on an attached street.
export function placementCheck({origin,along,back,planes,reserved},outline){
  const local=outline.map(([x,y])=>{
    const dx=x-origin[0],dy=y-origin[1]
    return [dx*along[0]+dy*along[1],dx*back[0]+dy*back[1]]
  })
  const world=(x,y)=>origin.map((v,i)=>v+x*along[i]+y*back[i])
  const gapM=Math.min(...local.map(q=>q[1]))
  let violation=null
  for(const {a,b,c} of planes){
    for(const [x,y] of local){
      const overM=c-a*x-b*y
      if(overM<=(violation?.overM??EPS))continue
      const kind=Math.abs(a)<EPS&&b>0&&Math.abs(c)<EPS?'setback':'boundary'
      violation={kind,overM,from:world(x,y),to:world(x+a*overM,y+b*overM)}
    }
  }
  if(violation)return {gapM,violation}
  // A rotated lot may straddle a narrow reservation without any corner in it.
  const left=Math.min(...local.map(q=>q[0])),right=Math.max(...local.map(q=>q[0]))
  for(const [start,end,depth] of reserved){
    if(start>=right-EPS)break
    if(end<=left+EPS)continue
    const slice=clip(clip(local,{a:1,b:0,c:start}),{a:-1,b:0,c:-end})
    for(const [x,y] of slice){
      const overM=y-depth
      if(overM>(violation?.overM??EPS))
        violation={kind:'reserved',overM,from:world(x,y),to:world(x,depth)}
    }
  }
  return {gapM,violation}
}

function rearCorner(poly,x,w,d){
  // Closest point in lot-relative units, so a metre on a narrow storefront
  // costs more than a metre removed from a long service yard.
  let best=Infinity,corner
  for(let i=0;i<poly.length;i++){
    const [u,v]=poly[i],[a,b]=poly[(i+1)%poly.length]
    const dx=(a-u)/w,dy=(b-v)/d
    const t=clamp(0,((x-u)*dx/w+(d-v)*dy/d)/(dx*dx+dy*dy||1),1)
    const p=[u+(a-u)*t,v+(b-v)*t],cost=Math.hypot((p[0]-x)/w,(p[1]-d)/d)
    if(cost<best){best=cost;corner=p}
  }
  return corner
}

function trial(lot,planes,x0,x1,outerLeft,outerRight,grow){
  const w=lot.spanM,d=lot.depthM,original=[[x0,0],[x1,0],[x1,d],[x0,d]]
  const front=section(planes,0),back=section(planes,d)
  if(!front)return null
  const [l,r]=front
  if(l>=x1-EPS||r<=x0+EPS)return null
  // Expansion may take a *small* sliver up to the edge. A wider service
  // gap is left open, and an end building never grows through its neighbor.
  const left=bound=>outerLeft&&x0-bound<=grow+EPS?Math.min(bound,x0):x0
  const right=bound=>outerRight&&bound-x1<=grow+EPS?Math.max(bound,x1):x1
  const a=[Math.max(l,left(l)),0],b=[Math.min(r,right(r)),0]
  const min=back?left(back[0]):x0,max=back?right(back[1]):x1
  let allowed=[[min,0],[max,0],[max,d],[min,d]]
  for(const plane of planes){
    allowed=clip(allowed,plane)
    if(!allowed.length)return null
  }
  const c=rearCorner(allowed,max,w,d),e=rearCorner(allowed,min,w,d)
  const quad=[a,b,c,e]
  if(quad.some(([x,y])=>planes.some(p=>p.a*x+p.b*y<p.c-EPS)))return null
  for(let i=0;i<4;i++){
    const [x,y]=quad[i],[u,v]=quad[(i+1)%4],[m,n]=quad[(i+2)%4]
    if((u-x)*(n-y)-(v-y)*(m-x)<=EPS)return null
  }
  const ratio=Math.max(...quad.map(([x,y],i)=>Math.hypot((x-original[i][0])/w,(y-original[i][1])/d)),
    Math.abs(1-(b[0]-a[0])/w),Math.abs(1-(c[0]-e[0])/w))
  return {quad,ratio,areaChangeM2:round(area(quad)-w*d)}
}

export function fitLots(lots,{polygon,maxDistortionPercent=12,overflowM=2,clearanceM=0}={}){
  if(!Array.isArray(polygon)||polygon.length<3||polygon.length>512||!polygon.every(point))
    error('Use a simple area with 3 to 512 boundary points.')
  if(![maxDistortionPercent,overflowM,clearanceM].every(Number.isFinite)||maxDistortionPercent<0||
    maxDistortionPercent>25||clearanceM<0||clearanceM>4||overflowM<0||overflowM>4)
    error('Use 0–25% distortion and a gap and clearance of 0–4 m.')
  if(!Array.isArray(lots)||lots.length>12||lots.some(l=>!Array.isArray(l?.outline)||l.outline.length!==4||
    !l.outline.every(point)||![l.spanM,l.depthM].every(n=>Number.isFinite(n)&&n>0)))
    error('Choose a straight row of up to 12 rectangular lots.')
  const result={previewOnly:true,maxDistortionPercent,overflowM,clearanceM,adjustedCount:0,blockedCount:0,lots:[]}
  if(!lots.length)return result
  const [[x,y],[u,v]]=lots[0].outline
  const w=lots[0].spanM,dx=(u-x)/w,dy=(v-y)/w
  const local=([a,b])=>[(a-x)*dx+(b-y)*dy,(b-y)*dx-(a-x)*dy]
  const world=([a,b])=>[x+dx*a-dy*b,y+dy*a+dx*b]
  const planes=boundary(polygon.map(local),clearanceM)
  const ranges=lots.map((lot,i)=>{
    const s=local(lot.outline[0])[0],t=s+lot.spanM,d=lot.depthM
    const shape=[[s,0],[t,0],[t,d],[s,d]]
    if(lot.outline.some((p,j)=>delta(local(p),shape[j])>EPS))
      error('Use lots facing the same street on a single building line.')
    return {s,t,lot,i}
  }).sort((a,b)=>a.s-b.s)
  for(const [k,{s,t,lot,i}] of ranges.entries()){
    if(k&&s<ranges[k-1].t-EPS)error('Resolve overlapping lots before trying a fit.')
    const attempt=grow=>trial(lot,planes,s,t,k===0,k===lots.length-1,grow)
    const ok=trial=>trial&&trial.ratio<=maxDistortionPercent/100+1e-9
    const expanded=attempt(overflowM)
    const fit=ok(expanded)||!overflowM?expanded:attempt(0)
    if(!ok(fit)){
      result.blockedCount++
      const needed=fit?Math.ceil(fit.ratio*100-1e-7):null
      result.lots[i]={adjusted:false,blocked:true,outline:lot.outline.map(p=>p.slice()),
        reason:needed&&needed<=25?'Proposed fit needs a '+needed+'% limit.':
          'Try a shallower building or leave this end open.'}
    }else{
      const adjusted=fit.ratio>1e-8
      if(adjusted)result.adjustedCount++
      result.lots[i]={adjusted,blocked:false,outline:fit.quad.map(world),
        ...(expanded&&fit!==expanded?{fillLimitPercent:Math.ceil(expanded.ratio*100-1e-7)}:{}),
        distortionPercent:round(100*fit.ratio),areaChangeM2:fit.areaChangeM2}
    }
  }
  return result
}

// Same bilinear interpolation for the clipped roof mask and each mesh vertex.
// Mesh details outside the nominal envelope are extrapolated, never cropped.
export function quadPoint([a,b,c,d],u,v){
  const x=a[0]+u*(b[0]-a[0]),y=a[1]+u*(b[1]-a[1])
  return [x+v*(d[0]+u*(c[0]-d[0])-x),y+v*(d[1]+u*(c[1]-d[1])-y)]
}

export function fittedTransform(lot,outline,ground){
  return (p,i)=>{
    const [x,y]=quadPoint(outline,.5+p[i]/lot.spanM,.5-p[i+2]/lot.depthM)
    return [x,y,ground+Math.max(0,p[i+1])]
  }
}
