// Simplify in the active projection, returning the original map coordinates.
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
export function simplifyTrace(points,tolerance,project=p=>p){
  if(points.length<3)return points.slice()
  const pixels=points.map(p=>project(p))
  const keep=new Set([0,points.length-1]),stack=[[0,points.length-1]]
  while(stack.length){
    const [i,j]=stack.pop(),[x,y]=pixels[i],[u,v]=pixels[j]
    const dx=u-x,dy=v-y,n=dx*dx+dy*dy||1
    let best=tolerance,k=-1
    for(let a=i+1;a<j;a++){
      const [p,q]=pixels[a],t=Math.max(0,Math.min(1,((p-x)*dx+(q-y)*dy)/n))
      const d=Math.hypot(p-x-t*dx,q-y-t*dy)
      if(d>best){best=d;k=a}
    }
    if(k!==-1){keep.add(k);stack.push([i,k],[k,j])}
  }
  return points.filter((_,i)=>keep.has(i))
}

export function draftHandlers(model,map,{finish,notify,ready,inside}){
  const draft=()=>model.draft
  // Even a foreshortened 8 m grid square must remain drawable.
  const near=(p,q)=>dist(p,q)<4&&dist(map.screen(p),map.screen(q))<10
  function done(){
    if(!model.drawing)return
    const pts=draft().slice()
    if(pts.length>3&&near(pts[0],pts.at(-1)))pts.pop()
    if(pts.length<3)return notify('Add at least three corners to enclose a site.')
    if(pts.length>512)return notify('Trace a simpler outline, or zoom in and work on one block.')
    model.cursor=null
    finish(pts)
  }
  function update(){
    ready(draft().length)
    map.redraw()
  }
  return {
    finish:done,
    move(q){
      if(!model.drawing||model.drawing!=='polygon')return
      model.cursor=q;map.redraw()
    },
    undo(){if(model.drawing){draft().pop();update()}},
    addPoint(q){
      if(!inside(q))return notify('Keep the site inside the map.')
      const points=draft()
      if(points.length>=3&&near(points[0],q))return done()
      if(!points.length||!near(points.at(-1),q))points.push(q)
      update()
    },
    brushStart(q){
      if(model.drawing!=='lasso'||!inside(q))return false
      model.draft=[q];model.cursor=null;update();return true
    },
    brushMove(q){if(model.drawing==='lasso'&&inside(q)&&draft().length<3500)draft().push(q)},
    brushCancel(){if(model.drawing==='lasso'){model.draft=[];update()}},
    brushEnd(q){
      if(model.drawing!=='lasso')return
      if(inside(q))draft().push(q)
      model.draft=simplifyTrace(draft(),2,map.screen)
      update();done()
    }
  }
}
