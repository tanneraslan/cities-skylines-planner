// Layouts carry dimensions only. Never persist map coordinates, building
// identities, preferences or pins in a reusable street template.
export function lotLayout({name,depth,setback,spacingM,maxCount}={}){
  if(typeof name!=='string'||!name.trim()||name.trim().length>48)return null
  if(!Number.isInteger(depth)||depth<1||depth>128||
    !Number.isInteger(maxCount)||maxCount<1||maxCount>12)return null
  if(![setback,spacingM].every(n=>Number.isFinite(n)&&n>=0&&n%.5===0)||
    setback>1000||spacingM>100)return null
  return {name:name.trim(),depth,setback,spacingM,maxCount}
}

export function readLayouts(text){
  try{
    const entries=JSON.parse(text)
    if(!Array.isArray(entries))return []
    const layouts=new Map()
    for(const entry of entries){
      const layout=entry&&lotLayout(entry)
      if(layout)layouts.set(layout.name.toLowerCase(),layout)
    }
    return [...layouts.values()]
  }catch{return []}
}

// Keep permanent locks distinct from the temporary hold on unselected lots.
// Use only catalog identities here. Labels and inferred traits can change.
export function rowShuffle(lots,{variant=0,selectedOnly=false,snapshot,revision}={}){
  const previous=lots.map(lot=>({
    assetId:lot.assetId,offsetM:lot.offsetM,version:lot.version??lot.item?.assetRef.version
  }))
  const pinned=[],locks=[],selectedOffsets=[]
  for(const [i,lot] of lots.entries()){
    if(lot.pinned)pinned.push(lot.pose?{...previous[i],pose:lot.pose}:previous[i])
    else if(lot.selected)selectedOffsets.push(lot.offsetM)
    if(lot.lockedFields?.length)locks.push({...previous[i],fields:[...lot.lockedFields]})
  }
  return {snapshot,revision,variant:(variant+1)%10000,previous,pinned,locks,
    ...(selectedOnly?{selectedOffsets}:{})}
}
