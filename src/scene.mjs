// A display contract in plan metres. Never serialize a workspace row by spreading it.
export const sceneFormat='city-guide/1'
export const colors={sketch:'#b73464',rail:'#9f331d',road:'#205dc3',area:'#207958',pin:'#673eab',transit:'#147e68',review:'#d67313'}
export const guideLayers={rail:'Railways',road:'Roads',area:'Areas',pin:'Landmarks',transit:'Transit',sketch:'Sketches'}

export function planBounds({minX,maxX,minZ,maxZ}){
  if(![minX,maxX,minZ,maxZ].every(Number.isFinite)||maxX<=minX||maxZ<=minZ)
    throw Error('The map needs valid bounds.')
  return [minX,-maxZ,maxX,-minZ]
}
export function projectToImage(bounds,width,height=width){
  const [left,top,right,bottom]=planBounds(bounds)
  return ([x,y])=>[(x-left)*width/(right-left),(y-top)*height/(bottom-top)]
}
const layer=f=>f.kind==='area'?0:f.kind==='pin'?4:f.mode==='bridge'?3:f.mode==='tunnel'?1:2
export function buildScene(city,plan){
  if(city.id!==plan.snapshot)throw Error('Map changed. Reload the guide.')
  const {minX,maxX,minZ,maxZ}=city.bounds
  const bounds={minX,maxX,minZ,maxZ}
  planBounds(bounds)
  const features=plan.features.filter(f=>f.status==='accepted'&&Object.hasOwn(guideLayers,f.kind)).map(f=>{
    const item={kind:f.kind,name:f.name,mode:f.mode??'ground',older:f.snapshot!==city.id}
    if(f.design)item.design={points:f.design.points.map(({fraction,height,transition})=>({fraction,height,transition}))}
    if(f.cubics?.length)item.cubics=f.cubics
    else item.points=f.points
    if(f.kind==='transit')item.transport={color:f.transport.color,stops:f.transport.stops.map(({index})=>({index}))}
    return item
  }).sort((a,b)=>layer(a)-layer(b))
  return {format:sceneFormat,snapshot:city.id,revision:plan.revision,bounds,axes:['east','south'],unit:'m',features}
}

export function filterScene(scene,layers={},labels=true){
  if(scene.format!==sceneFormat)throw Error('Unsupported guide format.')
  const features=scene.features.filter(f=>layers[f.kind]!==false)
  return {...scene,features:labels?features:features.map(({name,...rest})=>rest)}
}
