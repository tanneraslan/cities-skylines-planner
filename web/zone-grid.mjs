// Align a translated building by its frontage corner. Centers of odd-sized
// lots are half a cell off the game lattice. Never change a manual rotation.
export function snapFrontage(zone,outline,project,slide=false){
  if(zone?.evidence!=='saved-grid'||!outline)return
  const [[x,y],[u,v]]=outline,[a,b]=zone.start,[c,d]=zone.end
  const len=Math.hypot(c-a,d-b),dx=(c-a)/len,dy=(d-b)/len
  if(Math.abs((v-y)*dx-(u-x)*dy)>.01)return
  const along=(x-a)*dx+(y-b)*dy,back=(y-b)*dx-(x-a)*dy
  const offset=Math.round(along/8)*8-along
  const depth=slide?0:Math.round(back/8)*8-back
  const move=[offset*dx-depth*dy,offset*dy+depth*dx]
  const p=project([x,y]),q=project([x+move[0],y+move[1]])
  if(Math.hypot(p[0]-q[0],p[1]-q[1])<=9)return move
}

// Visible cell corners drive both the grid and snapping. An older save has
// only painted cells, so estimate guides separately from street tangents.
export function zoningGuide({runCorners,intersects,cubicOf,networkHalfWidth}){
  const buckets=new Map(),bin=x=>Math.floor(x/16)
  let cache,source
  const near=(pixel,limit=9)=>{
    let best,distance=limit*limit
    const [u,v]=pixel
    if(![u,v,limit].every(Number.isFinite)||limit<=0||limit>64||Math.max(Math.abs(u),Math.abs(v))>1e7)return
    for(let j=bin(v-limit);j<=bin(v+limit);j++)for(let i=bin(u-limit);i<=bin(u+limit);i++){
      const points=buckets.get(i+','+j)
      if(!points)continue
      for(const {x,y,p} of points){
        const d=(x-u)**2+(y-v)**2
        if(d<distance){best=p;distance=d}
      }
    }
    return best
  }
  function paint(ctx,s,screen,box,z,w,h){
    buckets.clear()
    const model=s.blockPick,city=s.city
    if(!(model?model.cells:s.layers.zoneGrid)||z<.54)return
    if(source!==city){
      source=city
      cache=(city.zoning?.grid??city.zoning?.blocks??[]).map(b=>{
        const [x,,r]=b.pos,d=Math.hypot(...b.size)*4
        return {b,box:[x-d,-r-d,x+d,-r+d]}
      })
    }
    ctx.save()
    const saved=new Path2D(),estimate=new Path2D()
    function corner(p){
      const [x,y]=screen(p)
      if(!model?.zones.length&&x>=0&&x<=w&&y>=0&&y<=h){
        const key=bin(x)+','+bin(y)
        if(!buckets.has(key))buckets.set(key,[])
        buckets.get(key).push({x,y,p})
      }
      return [x,y]
    }
    // In a tilted view the ground bounds can extend to the far end of
    // town. Test the strip before sampling every corner against terrain.
    function distant(at,n,depth){
      const a=screen(at(0,0)),b=screen(at(n,0)),c=screen(at(n,depth)),d=screen(at(0,depth))
      const corners=[a,b,c,d]
      if(corners.every(([x])=>x< -64)||corners.every(([x])=>x>w+64)||
         corners.every(([,y])=>y< -64)||corners.every(([,y])=>y>h+64))return true
      const tiny=(p,q,k)=>(p[0]-q[0])**2+(p[1]-q[1])**2<4*k*k
      return tiny(a,b,n)&&tiny(c,d,n)&&tiny(a,d,depth)&&tiny(b,c,depth)
    }
    function strip(start,end,depth,path,count){
      const dx=end[0]-start[0],dy=end[1]-start[1],len=Math.hypot(dx,dy)
      const n=count??Math.floor((len+.0001)/8)
      if(!n||n>1023)return
      // Saved directions are stored as floats. Normalizing their lengths
      // can shift a seam or drop the final column on a rotated block.
      const scale=count?1/count:8/len
      const at=(i,j)=>[start[0]+scale*(dx*i-dy*j),start[1]+scale*(dy*i+dx*j)]
      if(s.orbiting&&!model?.zones.length&&distant(at,n,depth))return
      const previous=[]
      for(let j=0;j<=depth;j++){
        let left
        for(let i=0;i<=n;i++){
          const here=corner(at(i,j))
          if(left){path.moveTo(...left);path.lineTo(...here)}
          if(j){path.moveTo(...previous[i]);path.lineTo(...here)}
          previous[i]=left=here
        }
      }
    }
    if(model?.zones.length){
      for(const zone of model.zones){
        ctx.save()
        const path=new Path2D()
        path.moveTo(...screen(zone.polygon[0]))
        for(const p of zone.polygon.slice(1))path.lineTo(...screen(p))
        ctx.clip(path)
        const grid=new Path2D()
        strip(zone.start,zone.end,zone.depth,grid)
        ctx.setLineDash(zone.source==='zoning'?[]:[3,2])
        ctx.strokeStyle=zone.source==='zoning'?'#18604988':'#4a657969'
        ctx.lineWidth=.8;ctx.stroke(grid);ctx.restore()
      }
      ctx.restore();return
    }
    for(const entry of cache){
      if(!intersects(box,entry.box))continue
      // Consecutive equal runs share every corner along their seam. Draw
      // those lines and index the snap points just once, preserving gaps.
      const {runs}=entry.b
      for(let k=0;k<runs.length;){
        const [j,i,n]=runs[k++]
        let depth=1
        while(k<runs.length&&runs[k][0]===j+depth&&runs[k][1]===i&&runs[k][2]===n){
          k++;depth++
        }
        const [b,a]=runCorners(entry.b,[j,i,n])
        strip(a,b,depth,saved,n)
      }
    }
    if(!city.zoning?.grid){
      for(const r of city.network){
        if(r.kind!=='roads'||/highway|motorway|freeway|ramp|bridge|tunnel/i.test(r.prefab))continue
        const [a,b,c,d]=cubicOf(r),dx=d[0]-a[0],dy=d[1]-a[1],len=Math.hypot(dx,dy)
        if(len<8||!intersects(box,[Math.min(a[0],d[0])-80,Math.min(a[1],d[1])-80,Math.max(a[0],d[0])+80,Math.max(a[1],d[1])+80]))continue
        if([b,c].some(p=>Math.abs((p[0]-a[0])*dy-(p[1]-a[1])*dx)>len*1.8))continue
        const half=networkHalfWidth(r)
        const shift=(p,sign)=>[p[0]-sign*dy/len*half,p[1]+sign*dx/len*half]
        strip(shift(a,1),shift(d,1),6,estimate)
        strip(shift(d,-1),shift(a,-1),6,estimate)
      }
    }
    ctx.lineWidth=.8;ctx.strokeStyle='#3158795a';ctx.setLineDash([3,2]);ctx.stroke(estimate)
    ctx.setLineDash([]);ctx.strokeStyle='#27665488';ctx.stroke(saved);ctx.restore()
  }
  return {near,paint}
}
