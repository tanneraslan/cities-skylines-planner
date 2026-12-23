import { readManifest, file } from './base.mjs'
import {readReviews,attachEvidence} from './reviews.mjs'
export async function inventory(query,detail=false,{asset='',offset=0}={}){
  const {scanInventory}=await import('../tools/inventory/index.mjs')
  const m=readManifest()
  if(m.demo)throw Error('Demo mode has no local inventory. Load a snapshot first.')
  const prefabs=m.prefabs?JSON.parse(file(m,'prefabs')):undefined
  const search=query.trim().toLowerCase()
  if(detail&&search.length<3)throw Error('Use at least three characters for a detailed search.')
  const places=detail&&m.places?JSON.parse(file(m,'places')):undefined
  const data=await scanInventory({query:search||undefined,includeAssets:detail,prefabs,places,originEvidence:detail})
  if(readManifest().id!==m.id)throw Error('Map changed. Repeat the search on the latest snapshot.')
  const needle=asset.toLowerCase().trim()
  const result=needle?data.packages.map(p=>({...p,assets:p.assets.filter(a=>a.name?.toLowerCase().includes(needle))})).filter(p=>p.assets.length):data.packages
  const reviews=readReviews()
  return {snapshot:m.id,warnings:data.warnings,total:result.length,offset,packages:result.slice(0,40).map(p=>attachEvidence({
    id:p.id,name:p.name,status:p.status,installed:p.installed,enabled:p.enabled,version:p.version,hasThumbnail:p.hasThumbnail,
    issues:p.issues,assetScan:p.assetScan,readyForReview:p.readyForReview,placementVerified:false,assetCount:p.assets?.length,assets:detail?p.assets?.slice(offset,offset+40).map(a=>({id:a.id,name:a.name,type:a.type,lotCells:a.lotCells,referencedBySave:a.referencedBySave,saveEvidence:a.saveEvidence})):undefined
  },reviews))}
}
