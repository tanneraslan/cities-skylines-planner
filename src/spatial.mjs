// Plan coordinates are [east, south] in metres, measured from map centre.
export function inside(city,[x,y]){
  const b=city.bounds
  return x>=b.minX && x<=b.maxX && -y>=b.minZ && -y<=b.maxZ
}
export function sample(city, key, x, y){
  if(!inside(city,[x,y]))return null
  const b=city.bounds,{width:w,height:h,scale}=city[key],values=key==='water'?city.depths:city.heights
  const col=Math.max(0,Math.min(w-1,(x-b.minX)/(b.maxX-b.minX)*w-.5))
  const row=Math.max(0,Math.min(h-1,(-y-b.minZ)/(b.maxZ-b.minZ)*h-.5))
  const i=Math.floor(col),j=Math.floor(row),u=col-i,v=row-j
  const read=(a,c)=>values[Math.min(j+c,h-1)*w+Math.min(i+a,w-1)]
  const result=((1-u)*((1-v)*read(0,0)+v*read(0,1))+u*((1-v)*read(1,0)+v*read(1,1)))*scale
  return Number.isFinite(result)?(key==='water'?Math.max(0,result):result):null
}
export function cubicOf({pts}) {return [0,3,6,9].map(i=>[pts[i],-pts[i+2]])}
export function lineCubics(points) {
  return points.slice(1).map((p,i)=>[points[i],[1/3,2/3].map(t=>points[i].map((a,k)=>a*(1-t)+p[k]*t)),p].flatMap((q,k)=>k===1?q:[q]))
}
export function extents(pts){
  return pts.reduce(([x0,y0,x1,y1],[x,y])=>[Math.min(x0,x),Math.min(y0,y),Math.max(x1,x),Math.max(y1,y)],[Infinity,Infinity,-Infinity,-Infinity])
}
export function intersects(a,b){return a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3]}
export function featureBounds(f){if(f.curves?.length)return extents(f.curves.flat().concat(f.transport?.stops?.flatMap(s=>s.point?[s.point]:[])??[]));return extents(f.cubics?.length?f.cubics.flat():f.points)}
export function legacyToPlan(p,bounds){
  const {minX,maxX,minZ,maxZ}=bounds
  return [minX+(p[0]-109)*(maxX-minX)/1064,-maxZ+(p[1]-62)*(maxZ-minZ)/1066]
}
