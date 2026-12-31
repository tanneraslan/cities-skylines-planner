import {api,createImageURL} from './host.mjs'

// The shell, layer panel and asset browser share a small fixed icon set.
// The planner also runs away from a game installation. Leave the line icon
// or map swatch in place until a usable native image is available.
const gameImages=new Map()
export function gameImage(name){
  if(!gameImages.has(name))gameImages.set(name,api('game-icon?id='+encodeURIComponent(name))
    .then(b=>b instanceof Blob&&b.type==='image/svg+xml'?createImageURL(b):null).catch(()=>null))
  return gameImages.get(name)
}
function nativeImage(image,name){
  if(!name)return
  gameImage(name).then(url=>{
    if(!url||!image.isConnected)return
    image.classList.add('hud-native')
    image.src=url
  })
}
const curves={straight:'M3 17L21 3',curve:'M3 17Q20 17 21 3',
  complex:'M3 17C16 18 8 2 21 3',continuous:'M2 15C6 -2 16 22 22 5'}
export function curveIcon(mode){
  return '<svg width="24" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'+
    '<path d="'+curves[mode]+'"/>'+(mode==='continuous'?'<circle cx="12" cy="10" r="2"/>':'')+
    (mode==='continuous'?'<circle cx="2" cy="15" r="1"/><circle cx="22" cy="5" r="1"/>':
      '<circle cx="3" cy="17" r="1.6"/><circle cx="21" cy="3" r="1.6"/>')+'</svg>'
}
const dock={
  'tool-pan':['Select'],'tool-sketch':['Sketch'],'tool-pin':['Landmark','ZoneSignatureLandmarks'],
  'tool-area':['Area','Districts'],'tool-road':['Road','Roads'],'tool-rail':['Rail','DoubleTrainTrack'],
  'tool-transit':['Transit','Transportation'],'tool-measure':['Measure'],drawLots:['Lots','Zones'],infill:['Find']
}
const tabs={Layers:['layers','MapTile'],Projects:['folder','AreasCategory'],Plans:['map','CityStatistics'],
  Transit:['bus','Transportation'],Assets:['building-2','City']}
const layers={roads:'Roads',rails:'DoubleTrainTrack',cycle:'Bicycle',walk:'Pathways',lots:'BuildingLevel',
  zoneGrid:'ZoneToggle',zoning:'Zones',districts:'Districts',pipe:'WaterStorage',power:'Electricity',
  waterways:'Ship',water:'Water',relief:'Terraforming',contours:'TerrainHeight',names:'MapMarker',
  lines:'BusLine',stops:'BusStop',cargo:'CargoTrain',tracks:'DoubleTramTrack',facilities:'MapMarker',
  svc_transit:'Transportation',svc_utilities:'Electricity',svc_connection:'MarkerOutsideConnectionRoad'}

export function paintDock(bar,state){
  for(const button of bar.querySelectorAll('button')){
    const key=button.dataset.action,config=dock[key]
    if(!config)continue
    const [label,art]=config
    const pressed=key==='drawLots'?!!state.blockPick:!state.blockPick&&key==='tool-'+state.tool
    if(key!=='infill')button.setAttribute('aria-pressed',String(pressed))
    button.classList.toggle('active',pressed)
    let caption=button.querySelector('span')
    if(!caption)button.append(caption=document.createElement('span'))
    caption.textContent=key==='drawLots'&&state.parkedLots?'Resume':label
    nativeImage(button.querySelector('img'),art)
  }
}

const shortLabels={roads:'Roads',rails:'Rail',walk:'Paths',cycle:'Cycling',lots:'Buildings',
  zoneGrid:'Zone grid',zoning:'Zoning',districts:'Districts',power:'Power',pipe:'Pipes',waterways:'Shipping',
  water:'Depth',relief:'Terrain',contours:'Contours',names:'Labels',lines:'Routes',stops:'Stops',cargo:'Cargo',
  tracks:'Tram tracks',reach:'400 m',facilities:'Services',svc_connection:'Links'}

function layerTiles(contents){
  let grid
  for(const el of [...contents.children]){
    if(el.matches('.road-key')){
      // The road legend belongs under the complete base map, not between tiles.
      continue
    }
    const key=el.dataset.action?.slice(6)
    if(!el.matches('button.line[data-action^="layer-"]')||!(key in layers||key==='reach')){
      grid=null
      continue
    }
    if(!grid){
      grid=document.createElement('div')
      grid.className='layer-tiles'
      el.before(grid)
    }
    const label=[...el.childNodes].find(n=>n.nodeType===Node.TEXT_NODE)
    if(label){
      const full=label.textContent.trim()
      el.title=full
      el.setAttribute('aria-label',el.textContent.trim())
      label.textContent=shortLabels[key]||full
    }
    if(key==='reach'){
      const radius=document.createElement('img')
      radius.src='/icons/circle-dashed.svg'
      radius.alt=''
      el.querySelector('i').replaceWith(radius)
    }
    grid.append(el)
  }
}

export function paintSidebar(nav,contents){
  nav.setAttribute('aria-label','City panels')
  for(const button of nav.querySelectorAll('button')){
    const key=button.dataset.action.slice(4),config=tabs[key]
    if(!config)continue
    const image=document.createElement('img')
    image.src='/icons/'+config[0]+'.svg'
    image.alt=''
    button.prepend(image)
    if(button.classList.contains('chosen'))button.setAttribute('aria-current','page')
    nativeImage(image,config[1])
  }
  for(const button of contents.querySelectorAll(':scope > button.line[data-action^="layer-"]')){
    const name=layers[button.dataset.action.slice(6)]
    const swatch=button.querySelector('i')
    if(!swatch||!name)continue
    const image=document.createElement('img')
    image.alt=''
    image.className='hud-layer'
    button.prepend(image)
    nativeImage(image,name)
  }
  layerTiles(contents)
}
