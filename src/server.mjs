import {extensions,capabilities,preview} from './extensions.mjs'
import {worldGuide} from './world-guide.mjs'
import {buildScene} from './scene.mjs'
import {survey} from './survey.mjs'
import {searchBuildings,buildingFacets,buildingFacetCounts,saveAssetTags} from './building-search.mjs'
import {gameIcon} from '../tools/inventory/game-icons.mjs'
import {getView,setView} from './agent-view.mjs'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readManifest,publicInfo,file,root,loadCity } from './base.mjs'
import {routeAudit} from './route-audit.mjs'
import { gradeCheck } from './grade.mjs'
import {fromWaypoints} from './transit.mjs'
import {reviewUpdates} from './plan.mjs'
import {networkReport} from './network-report.mjs'
import {siteCandidates} from './sites.mjs'
import { openWorkspace } from './workspace.mjs'
import {inventoryStamp,readBuildingPreview,readThumbnail,readBuildingModel} from '../tools/inventory/index.mjs'
import {packModel} from './building-model.mjs'
import { inventory } from './catalog.mjs'

const types={'.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'}
function staticFile(path){
  if(path==='/')return join(root,'web','index.html')
  if(path==='/guide')return join(root,'web','guide.html')
  if(['/renderer.mjs','/camera.mjs','/camera.css','/projection.mjs','/network.mjs','/city-mesh.mjs'].includes(path))return join(root,'web',path.slice(1))
  if(path==='/records.mjs')return join(root,'src','records.mjs')
  if(path==='/lot-fit-ui.mjs')return join(root,'web','lot-fit.mjs')
  if(['/block.mjs','/block.css','/lot-fit.css'].includes(path))return join(root,'web',path.slice(1))
  if(path==='/building-model.mjs')return join(root,'src','building-model.mjs')
  if(path==='/route-drawing.mjs')return join(root,'src','route-drawing.mjs')
  if(path==='/composition.mjs'||path==='/lot-fit.mjs'||path==='/row-state.mjs')return join(root,'src',path.slice(1))
  if(path==='/building-filters.mjs'||path==='/building-filters.css'||path==='/lot-drawing.mjs')return join(root,'web',path.slice(1))
  if(path==='/zone-grid.mjs')return join(root,'web','zone-grid.mjs')
  if(path==='/src/network-joins.mjs')return join(root,'src','network-joins.mjs')
  if(path==='/mapview.mjs')return join(root,'tools/mapview/reader.mjs')
  if(/^\/(app|map|overlay|ui|style|hud|pins|pin-picking|art|services|transport|vertical|audit|handoff|explore|host|canvas|guide|controls)\.(mjs|css)$/.test(path))return join(root,'web',path.slice(1))
  if(/^\/(scene|world-guide|asset-pin|rail-trace|session|spatial|transit|zoning|comparison|geometry\/(index|analysis|curves|snapping|profile|topology))\.mjs$/.test(path))return join(root,'src',path.slice(1))
  if(/^\/icons\/[a-z0-9-]+\.svg$/.test(path))return join(root,'node_modules','lucide-static',path.slice(1))
}
export function makeServer(workspace=openWorkspace(),watch=null){
  const server=createServer(async(req,res)=>{
    const port=server.address().port
    const allowed=['127.0.0.1:'+port,'localhost:'+port]
    function send(status,data,type='application/json'){
      const payload=type==='application/json'&&!Buffer.isBuffer(data)?JSON.stringify(data):data
      res.writeHead(status,{'Content-Type':type,'Content-Length':Buffer.byteLength(payload),'X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
      res.end(payload)
    }
    const ok=(data,type)=>send(200,data,type)
    try{
      if(!allowed.includes(req.headers.host)||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host||
        req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'Local access only.'})
      const url=new URL(req.url,'http://127.0.0.1'),path=url.pathname
      if(req.method==='GET'){
        const p=staticFile(path)
        if(p&&existsSync(p))return ok(readFileSync(p),types[extname(p)])
      }
      if(!path.startsWith('/api/'))return send(404,{error:'Unknown route.'})
      if(req.headers['x-planner']!=='1')return send(403,{error:'Use the planner client.'})
      if(path==='/api/game-icon'&&req.method==='GET'){
        const image=!readManifest().demo&&await gameIcon(url.searchParams.get('id'))
        return image?ok(image,'image/svg+xml'):ok({available:false})
      }
      if(path==='/api/pack-icon'&&req.method==='GET'){
        const {readPackIcon}=await import('../tools/inventory/index.mjs')
        const opts={id:url.searchParams.get('id'),version:url.searchParams.get('version')}
        if(readManifest().demo||!opts.version)return ok({available:false})
        const image=await readPackIcon(opts)??await readThumbnail(opts)
        return image?ok(image.bytes,image.mimeType):ok({available:false})
      }
      if(req.method==='POST'&&['/api/extension','/api/block-plan','/api/asset-tags','/api/lot-zones','/api/edit','/api/agent-view','/api/watch'].includes(path)){
        if(req.headers['content-type']!=='application/json')return send(415,{error:'Expected JSON.'})
        const chunks=[];let n=0
        const max=['/api/extension','/api/block-plan','/api/asset-tags','/api/lot-zones'].includes(path)?128000:path==='/api/watch'?128:16000000
        for await(const c of req){n+=c.length;if(n>max)return send(413,{error:'Request is too large.'});chunks.push(c)}
        const input=JSON.parse(Buffer.concat(chunks).toString())
        if(path==='/api/extension')return ok(await preview(input.id,input.options,workspace,input))
        if(path==='/api/asset-tags')return ok(await saveAssetTags(input))
        if(path==='/api/block-plan'){
          const m=readManifest(),plan=workspace.state(m)
          if(m.id!==input.snapshot||plan.revision!==input.revision)return send(409,{error:'Map changed. Reopen this block.'})
          if(input.unsquare===true&&!extensions.has('unsquare'))return send(409,{error:'Unsquare is unavailable. Retry with rectangular lots.'})
          const {searchBlock}=await import('./block-plan.mjs')
          const result=await searchBlock(loadCity(m),plan,input.options,input.unsquare===false?undefined:extensions.get('unsquare')?.fitRow)
          if(readManifest().id!==m.id||workspace.revision(m)!==plan.revision)return send(409,{error:'Map changed. Run the search again.'})
          return ok(result)
        }
        if(path==='/api/lot-zones'){
          const {lotZones}=await import('./lot-zones.mjs')
          const m=readManifest(),plan=workspace.state(m)
          if(m.id!==input.snapshot||plan.revision!==input.revision)return send(409,{error:'Map changed. Reopen this area.'})
          return ok(lotZones(m,plan,input.options))
        }
        if(path==='/api/watch'){
          if(!watch)return send(409,{error:'Save watching is off for this companion.'})
          if(typeof input?.paused!=='boolean'||Object.keys(input).length!==1)
            return send(400,{error:'Send only the boolean paused setting.'})
          return ok(watch.setPaused(input.paused))
        }
        if(path==='/api/agent-view'){
          const m=readManifest()
          return ok(setView(m,workspace.state(m),input))
        }
        return ok(workspace.apply(input))
      }
      if(req.method!=='GET')return send(405,{error:'Unsupported request.'})
      const m=readManifest()
      if(path==='/api/agent-view')return ok({shared:getView(m,workspace.state(m))})
      if(path==='/api/extensions')return ok(capabilities())
      if(path==='/api/status')return ok({snapshot:m.id,revision:workspace.revision(m),watch:watch?.state()??null,
        inventoryStamp:m.demo?null:await inventoryStamp()})
      if(path==='/api/scene'||path==='/api/world-guide'){
        const plan=workspace.state(m)
        if(path==='/api/scene')return ok(buildScene(m,plan))
        // A native reader has to name the version it expects. Do not substitute
        // a new map while a renderer is still registered against the old one.
        if(url.searchParams.get('snapshot')!==m.id||url.searchParams.get('revision')!==String(plan.revision))
          return send(409,{error:'Map changed. Request the current snapshot and revision.'})
        return ok(worldGuide(loadCity(m),buildScene(m,plan)))
      }
      if(path==='/api/plan')return ok(workspace.state(m))
      if(path==='/api/review-updates')return ok(reviewUpdates(loadCity(m),workspace.state(m),Number(url.searchParams.get('offset'))))
      if(path==='/api/region'){
        const q=url.searchParams
        const input={id:q.get('id')??undefined}
        if(q.has('bbox'))input.bbox=q.get('bbox').split(',').map(Number)
        return ok(survey(m,workspace.state(m),input))
      }
      if(path==='/api/building-facets')return ok(await buildingFacets())
      if(path==='/api/building-facet-counts')return ok(await buildingFacetCounts(JSON.parse(url.searchParams.get('filters')??'{}')))
      if(path==='/api/buildings'){
        const input=Object.fromEntries(url.searchParams)
        for(const key of ['width','depth','limit','offset'])if(key in input)input[key]=Number(input[key])
        if('rotate' in input)input.rotate=input.rotate==='true'
        if('filters' in input)input.filters=JSON.parse(input.filters)
        return ok(await searchBuildings(input))
      }
      if(path==='/api/corridor'){
        const p=workspace.state(m),q=url.searchParams
        const f=p.features.find(a=>a.id===q.get('id'))
        const options=Object.fromEntries([...q].filter(([k])=>k!=='id').map(([k,v])=>[k,Number(v)]))
        return ok({snapshot:m.id,revision:p.revision,...routeAudit(loadCity(m),f,options)})
      }
      if(path==='/api/topology'||path==='/api/sites'){
        const p=workspace.state(m),q=url.searchParams,id=q.get('id'),f=p.features.find(f=>f.id===id)
        if(!f)throw Error('Choose a plan feature.')
        let details
        if(path==='/api/topology'){
          const clearance=Number(q.get('clearance')??5)
          if(!(clearance>0&&clearance<=200))throw Error('Set crossing clearance above zero and at most 200 m.')
          details=networkReport(loadCity(m),p.features,{focusId:id,kind:f.kind,clearance,limit:100,includeGroup:q.get('includeGroup')==='1'})
        }else{
          details=await siteCandidates(loadCity(m),f,{query:q.get('q'),access:q.get('access')||'road',asset:(q.get('asset')||'').slice(0,100)})
        }
        return ok({revision:p.revision,snapshot:m.id,...details})
      }
      if(path==='/api/grade'){
        const limit=Number(url.searchParams.get('limit'))
        if(!(limit>=.05&&limit<=30))throw Error('Choose a grade between 0.05% and 30%.')
        const p=workspace.state(m)
        return ok({revision:p.revision,snapshot:m.id,...gradeCheck(loadCity(m),p.features.find(f=>f.id===url.searchParams.get('id')),{limit})})
      }
      if(path==='/api/city')return ok({...publicInfo(m),buildingModels:!m.demo})
      if(path==='/api/building-model'){
        if(m.demo)return send(404,{error:'Demo mode has no local inventory.'})
        const q=url.searchParams
        const ref={packageId:q.get('id'),version:q.get('version'),assetId:q.get('assetId')}
        const model=await readBuildingModel({...ref,detail:q.get('detail')==='area'?'area':'full'})
        if(!model)return ok({source:'unavailable'})
        return ok(packModel(model,ref),'application/octet-stream')
      }
      if(path==='/api/building-preview'){
        if(m.demo)return send(404,{error:'Demo mode has no local inventory.'})
        const q=url.searchParams
        const result=await readBuildingPreview({packageId:q.get('id'),version:q.get('version'),assetId:q.get('assetId')})
        if(!result)return ok({source:'unavailable'})
        if(result.source==='study')res.setHeader('X-Planner-Preview','study')
        return result.image?ok(result.image.bytes,result.image.mimeType):ok({source:'cover'})
      }
      if(path==='/api/cover'){
        if(m.demo)return send(404,{error:'Demo mode has no local inventory.'})
        const thumb=await readThumbnail({id:url.searchParams.get('id'),version:url.searchParams.get('version')??undefined})
        if(!thumb)return send(404,{error:'No verified local cover.'})
        return ok(thumb.bytes,thumb.mimeType)
      }
      if(path==='/api/inventory')return ok(await inventory((url.searchParams.get('q')||'').slice(0,120),url.searchParams.has('detail'),{
        asset:(url.searchParams.get('asset')||'').slice(0,120),offset:Math.max(0,Number.parseInt(url.searchParams.get('offset'),10)||0)
      }))
      const k=path.slice(5)
      if(k==='transit'&&m.lines){
        if(url.searchParams.get('id')!==m.id)return send(409,{error:'Snapshot changed.'})
        return ok(fromWaypoints(JSON.parse(file(m,'lines')),m.places?JSON.parse(file(m,'places')):[]))
      }
      if(['network','terrain','water','waterways','places','transit','districts','paths','zoning','utilities'].includes(k)&&m[k]){
        if(url.searchParams.get('id')!==m.id)return send(409,{error:'Save changed. Reload the map.'})
        return ok(file(m,k),['network','waterways','places','transit','districts','paths','zoning','utilities'].includes(k)?'application/json':'application/octet-stream')
      }
      send(404,{error:'Unknown route.'})
    }catch(e){
      if(e.code?.startsWith('E'))return send(500,{error:'Could not read local data. Check the companion console.'})
      send(e.message?.includes('Map changed')?409:400,{error:(e.issues?.[0]?.message??e.message??'Operation failed').slice(0,260)})
    }
  })
  server.once('close',workspace.close)
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const port=Number(process.env.PORT||4173)
  const server=makeServer()
  server.listen(port,'127.0.0.1',()=>console.log('Planner ready at http://127.0.0.1:'+server.address().port))
}
