import { readFileSync, existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeDemo } from './demo.mjs'
export const root = fileURLToPath(new URL('../',import.meta.url))
export const dataRoot = resolve(process.env.PLANNER_HOME || resolve(root,'.local'))
export const cityDir = resolve(dataRoot, 'city')
export const manifest = resolve(cityDir,'snapshot.json')
export const demo = makeDemo()
export function readManifest(){
  if (process.env.PLANNER_DEMO==='1'||!existsSync(manifest)) return demo.manifest
  const m = JSON.parse(readFileSync(manifest,'utf8'))
  if (m.version!==1 || !m.cityName || !m.id || !m.bounds || !m.network || !m.terrain || !m.water) throw Error('Unsupported snapshot format.')
  return m
}
export function file(m,key){
  if (m.demo) return demo[key]
  const path=resolve(cityDir,m[key].path)
  if(!path.startsWith(cityDir+sep)) throw Error('Invalid snapshot path')
  return readFileSync(path)
}
export function publicInfo(m){
  const {id,cityName,bounds,seaLevel,createdAt,version,demo=false}=m
  const raster=({width,height,scale,format})=>({width,height,scale,format})
  return {id,cityName,bounds,seaLevel,createdAt,version,demo,terrain:raster(m.terrain),water:raster(m.water),
    roads:m.network.roads,rails:m.network.rails,waterways:!!m.waterways,utilityCount:m.utilities?.count??null,zonedCells:m.zoning?.count??null,districtCount:m.districts?.count??null,pathCount:m.paths?.count??null,
    observed:{lanePaths:m.lines?.pathCount??null,power:m.utilities?.power??null,pipe:m.utilities?.pipe??null,buildings:m.places?.buildings??null,stops:m.places?.stops??null,connections:m.places?.connections??null,
      shipping:m.waterways?.count??null,unresolved:m.network.unresolved??null,prefabs:m.prefabs?.count??null},
    placeCount:m.places?.count??null,lineCount:m.lines?.count??m.transit?.count??null}
}
let cached
export function loadCity(m=readManifest()){
  if (cached?.id===m.id) return cached
  const network=JSON.parse(file(m,'network')), terrain=file(m,'terrain'), water=file(m,'water')
  const heights=new Uint16Array(terrain.buffer.slice(terrain.byteOffset,terrain.byteOffset+terrain.byteLength))
  const depths=new Float32Array(water.buffer.slice(water.byteOffset,water.byteOffset+water.byteLength))
  if(heights.length!==m.terrain.width*m.terrain.height||depths.length!==m.water.width*m.water.height)throw Error('Incomplete raster')
  cached={...publicInfo(m),network,heights,depths}
  return cached
}
