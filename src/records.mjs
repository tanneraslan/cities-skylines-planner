const active=f=>f?.kind==='area'&&!['declined','archived'].includes(f.status)
export function styleAt(plan,point){
  return plan.features.filter(a=>active(a)&&a.buildingStyle&&a.snapshot===plan.snapshot&&
    (a.status==='draft'||a.status==='accepted')&&contains(a.points,point)).sort((a,b)=>surface(a.points)-surface(b.points))[0]
}
export function contains(poly,[x,y]){
  let inside=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [a,b]=poly[j],[c,d]=poly[i]
    if(Math.abs((x-a)*(d-b)-(y-b)*(c-a))<1e-7&&x>=Math.min(a,c)&&x<=Math.max(a,c)&&y>=Math.min(b,d)&&y<=Math.max(b,d))return true
    if((b>y)!==(d>y)&&x<a+(c-a)*(y-b)/(d-b))inside=!inside
  }
  return inside
}
function surface(poly){
  let twice=0
  for(let i=0,j=poly.length-1;i<poly.length;j=i++)twice+=poly[j][0]*poly[i][1]-poly[j][1]*poly[i][0]
  return Math.abs(twice)*.5
}
