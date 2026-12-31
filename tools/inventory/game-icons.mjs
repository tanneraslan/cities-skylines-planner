// Local game UI only. Do not ship or index a player's installation.
import {join} from 'node:path'
import {lstat,readFile} from 'node:fs/promises'
import {defaultRoots} from './vanilla.mjs'

const themes={NA:'North American',EU:'European'}
const tools=new Set(['Roads','DoubleTrainTrack','Transportation','Zones','Districts','ZoneSignatureLandmarks',
  'City','AreasCategory','CityStatistics','BuildingLevel','Pathways','Bicycle','Water','TerrainHeight',
  'Terraforming','MapMarker','ZoneToggle','Electricity','WaterStorage','Ship','MapTile',
  'BusLine','BusStop','CargoTrain','DoubleTramTrack','MarkerOutsideConnectionRoad'])
const zone=/^Zone(?:NA)?(?:Residential(?:Low|LowRent|Medium|MediumRow|High|Mixed)?|Commercial(?:Low|High)?|Industrial|Office(?:Low|High)?)$/
const roots=defaultRoots()
export async function gameIcon(id,locations=roots){
  if(typeof id!=='string'||!Object.hasOwn(themes,id)&&!zone.test(id)&&!tools.has(id))return
  const name=themes[id]??id
  for(const root of locations)for(const folder of ['Content/Game/UI','StreamingAssets/~UI~/HookUI']){
    const file=join(root,'Cities2_Data',folder,'Media','Game',
      themes[id]?'Themes':'Icons',name+'.svg')
    try{
      const info=await lstat(file)
      if(!info.isFile()||info.size>512*1024)continue
      const data=await readFile(file)
      if(/<svg[\s>]/i.test(data.toString('utf8',0,1200)))return data
    }catch{/* Different game versions or no local UI. */}
  }
}
