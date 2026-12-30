import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const cwd=fileURLToPath(new URL('../',import.meta.url))

test('MCP roundtrip keeps player ink and decisions separate from review proposals',{timeout:25000},async t=>{
  const home=await mkdtemp(join(tmpdir(),'planner-mcp-'))
  const env={PLANNER_HOME:home,PLANNER_DEMO:'1'}
  const client=new Client({name:'planner-test',version:'1.0.0'})
  const transport=new StdioClientTransport({command:process.execPath,args:['src/mcp.mjs'],cwd,env,stderr:'pipe'})
  t.after(async()=>{
    await client.close()
    await rm(home,{recursive:true,force:true,maxRetries:4,retryDelay:100})
  })
  // The player writes via the companion's normal storage boundary, in another
  // process so no caller env overrides or cached modules can affect the test.
  function player(action) {
    const script=[
      "import { openWorkspace } from './src/workspace.mjs'",
      "const store=openWorkspace()",
      "const {snapshot,revision}=store.state()",
      "const result=store.apply({snapshot,revision,action:JSON.parse(process.argv[1])})",
      "store.close()",
      "console.log(JSON.stringify(result))"
    ].join('\n')
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,JSON.stringify(action)],
      {cwd,env:{...process.env,...env},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}))
  }
  await client.connect(transport)
  async function read(name,args={}) {
    const response=await client.callTool({name,arguments:args})
    assert.ok(!response.isError,response.content[0]?.text)
    return JSON.parse(response.content[0].text)
  }
  async function reject(name,args,pattern) {
    const response=await client.callTool({name,arguments:args})
    assert.equal(response.isError,true)
    assert.match(response.content[0].text,pattern)
  }
  const {tools}=await client.listTools()
  assert.equal(tools.find(t=>t.name==='plan_block').inputSchema.properties.includeImage.default,false)
  assert.deepEqual(tools.filter(tool=>!tool.annotations?.readOnlyHint).map(tool=>tool.name),['propose_feature','propose_group'])
  assert.ok(!tools.some(tool=>/accept|delete|edit|import|execute|undo|publish/.test(tool.name)))
  const start=await read('planner_context')
  assert.equal(start.city.demo,true)
  const footprint=[[-912,788],[-888,788],[-888,812],[-912,812]]
  const strips=await read('lot_zones',{points:footprint,frontageMode:'saved',depth:3})
  assert.equal(strips.snapshot,start.snapshot)
  assert.equal(strips.revision,start.revision)
  assert.equal(strips.gridSource,'saved-grid')
  assert.equal(strips.zones.length,1)
  assert.deepEqual(strips.zones[0].polygon,footprint)
  assert.equal(strips.zones[0].evidence,'saved-grid')
  await reject('lot_zones',{areaId:'missing',points:footprint},/Choose one/)
  const guessed=await read('lot_zones',{points:footprint,frontageMode:'estimated',depth:3})
  assert.equal(guessed.zones[0].evidence,'boundary')
  assert.equal((await read('planner_context')).revision,start.revision)
  const lines=await read('transit_lines',{type:'bus'})
  assert.equal(lines.total,2)
  const stops=await read('transit_lines',{id:lines.lines[0].id,limit:2})
  assert.equal(stops.stops.length,2)
  const places=await read('city_places',{bbox:[-2000,-2000,2000,2000],service:'health'})
  assert.deepEqual(places.places[0].point,[-950,285])
  const zoning=await read('saved_zoning',{bbox:[0,-1100,1200,1100],limit:2})
  assert.equal(zoning.runs.length,2)
  const run=zoning.runs[0]
  const middle=[0,1].map(i=>(run.points[0][i]+run.points[2][i])/2)
  assert.equal((await read('saved_zoning',{point:middle})).zone.id,run.zone.id)
  assert.equal((await read('saved_zoning',{point:[-900,800]})).zone,null)
  const cell=await read('saved_zoning',{point:[-900,800],grid:true})
  assert.equal(cell.gridAvailable,true)
  assert.equal(cell.zone,null)
  assert.deepEqual(cell.cell,{points:[[-896,796],[-904,796],[-904,804],[-896,804]],depthFromStreet:2})
  const grid=await read('saved_zoning',{bbox:[-909,790,-890,810],grid:true,offset:1,limit:1})
  assert.equal(grid.total,3)
  assert.equal(grid.runs[0].depthFromStreet,2)
  assert.equal(grid.runs[0].count,3)
  const districts=await read('district_boundaries',{bbox:[-1000,0,-800,300]})
  assert.equal(districts.total,1)
  assert.equal(districts.districts[0].id,places.places[0].district)
  const boundary=await read('district_boundaries',{id:places.places[0].district,offset:1,limit:2})
  assert.deepEqual(boundary.points,[[-400,-470],[-400,820]])
  for(const layer of ['power','pipe']){
    const grid=await read('map_window',{bbox:[-2000,-2000,2000,2000],layer})
    assert.equal(grid.total,1)
    assert.equal(grid.segments[0].kind,layer)
    assert.equal(grid.segments[0].form||grid.segments[0].contents,layer==='power'?'overhead':'combined')
    const all=await read('map_window',{bbox:[-2000,-2000,2000,2000],limit:60,offset:60})
    assert.equal(all.segments.find(s=>s.kind===layer).id,grid.segments[0].id)
  }
  const paths=await read('map_window',{bbox:[0,-1000,1600,0],layer:'paths'})
  assert.deepEqual(paths.segments.map(e=>e.kind),['walk','shared','cycle'])
  await reject('site_candidates',{id:'none',query:'park'},/snapshot/i)
  assert.equal(start.total,0)
  assert.equal(start.revision,0)
  const window=await read('map_window',{bbox:[-2000,-2000,2000,2000],layer:'rails',limit:1})
  assert.equal(window.snapshot,start.snapshot)
  assert.ok(window.total>1)
  assert.equal(window.segments.length,1)
  assert.equal(window.segments[0].kind,'rails')
  assert.equal(window.segments[0].controls[0].length,3)
  const design={limit:1,clearance:5,points:[0,1].map(fraction=>({fraction,height:130+fraction,transition:0}))}
  const elevated=await read('check_alignment',{kind:'rail',mode:'bridge',points:[[-500,0],[500,0]],radius:0,design})
  assert.equal(elevated.analysis.designed,true)
  assert.ok(Math.abs(elevated.analysis.maxGrade-.1)<1e-6)
  assert.ok(elevated.analysis.minClearance>25)
  assert.equal((await read('planner_context')).revision,0)
  const terrain=await read('sample_terrain',{points:[[-100,0],[9000,9000]]})
  assert.ok(terrain.samples[0].depth>0 && Number.isFinite(terrain.samples[0].ground))
  assert.equal(terrain.samples[1].ground,null)
  const rails=await read('map_window',{bbox:[-2048,-2048,2048,2048],layer:'rails'})
  const traceQuery={snapshot:rails.snapshot,fromId:rails.segments[0].id,toId:rails.segments[1].id}
  const trace=await read('trace_rail',{...traceQuery,offset:1,limit:1})
  assert.equal(trace.connected,true)
  assert.equal(trace.total,2)
  assert.equal(trace.path[0].id,traceQuery.toId)
  await reject('trace_rail',{...traceQuery,snapshot:'earlier'},/changed/i)
  await reject('map_window',{bbox:[100,0,0,0]},/left/i)
  await reject('search_packages',{query:'x'},/invalid|small|character/i)

  const ink={op:'create',kind:'sketch',name:'Old siding',points:[[-680,60],[-580,40],[-475,60]]}
  const draft=player(ink)
  const ctx=await read('planner_context',{status:'draft'})
  assert.equal(ctx.features[0].id,draft.focus)
  const sourceId=draft.focus
  function share(view){
    const script=[
      "import {setView} from './src/agent-view.mjs'",
      "import {readManifest} from './src/base.mjs'",
      "import {openWorkspace} from './src/workspace.mjs'",
      "const w=openWorkspace()",
      "console.log(JSON.stringify(setView(readManifest(),w.state(),JSON.parse(process.argv[1]))))",
      "w.close()"
    ].join('\n')
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,JSON.stringify(view)],{cwd,env:{...process.env,...env},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}))
  }
  const view={selection:sourceId,question:'Can this connect?',width:2,height:1,bbox:[-750,0,-420,165],layers:['rails'],
    importedRoutes:false,comparison:false,snapshot:ctx.snapshot,revision:ctx.revision,rgba:Buffer.from([0,0,0,255,255,255,255,255]).toString('base64')}
  const camera={kind:'perspective',yawDegrees:218,tiltDegrees:49,target:[-580,60,30],plansVisible:true,isolated:false}
  assert.throws(()=>share({...view,camera:{...camera,tiltDegrees:100}}))
  share({...view,camera})
  const rotated=await read('get_map_view',{includeImage:false})
  assert.deepEqual(rotated.shared.camera,camera)
  assert.match(rotated.coordinates,/Do not interpolate/)
  const shared=share(view).shared
  assert.equal(shared.camera,undefined)
  const image=await client.callTool({name:'get_map_view',arguments:{}})
  assert.equal(image.content[1].mimeType,'image/png')
  assert.equal(Buffer.from(image.content[1].data,'base64').readUInt32BE(16),2)
  assert.equal((await read('get_map_view',{includeImage:false})).shared.question,view.question)
  const region=await read('survey_region',{sharedView:true})
  assert.equal(region.viewId,shared.id)
  assert.deepEqual(region.bounds,view.bbox)
  assert.ok(region.terrain.samples>5)
  await reject('survey_region',{bbox:view.bbox,sharedView:true},/choose one/i)
  await reject('search_buildings',{query:'Roundhouse'},/city snapshot/i)
  await reject('building_facets',{},/city snapshot/i)
  await reject('search_buildings',{filters:{infill:true,use:'mixed'}},/city snapshot/i)
  const edge={start:[0,0],end:[64,0],side:'right',depth:4}
  await reject('plan_block',{...edge,selectedOffsets:[0]},/existing row/i)
  await reject('plan_block',{...edge,snapshot:'earlier'},/Map changed/i)
  await reject('plan_block',{...edge,filters:{use:'mixed'}},/city snapshot/i)
  assert.equal((await read('planner_context')).sharedView.selection,sourceId)
  assert.equal((await read('planner_context')).sharedView.png,undefined)
  assert.throws(()=>share({...view,rgba:'abcd'}))
  assert.throws(()=>share({clear:true,id:'old'}))
  const check=await read('check_alignment',{kind:'rail',sourceId,radius:0})
  assert.equal(check.revision,draft.revision)
  assert.ok(check.analysis.length>100 && check.cubics.length)
  const input={
    revision:ctx.revision,snapshot:ctx.snapshot,sourceId,kind:'rail',name:'Freight connection',
    reason:'Serve the warehouse frontage.',radius:0,cubics:check.cubics
  }
  await reject('propose_feature',{...input,snapshot:'old-city'},/refresh|changed/i)
  await reject('propose_feature',{...input,sourceId:'unknown'},/draft|source/i)
  const result=await read('propose_feature',input)
  assert.equal(result.revision,draft.revision+1)
  const id=result.proposal.id
  assert.equal((await read('planner_context')).sharedView.stale,true)
  assert.throws(()=>share(view))
  share({clear:true,id:shared.id})
  assert.equal((await read('planner_context')).sharedView,null)
  const audit=await read('route_corridor',{id,halfWidth:7,minRadius:50})
  assert.equal(audit.summary.halfWidth,7)
  assert.equal(audit.summary.waterLength,0)
  assert.equal(audit.samples,undefined)
  await reject('route_corridor',{id,halfWidth:-1},/invalid|small/i)
  const junctions=await read('network_junctions',{focusId:id,kind:'rail'})
  assert.equal(junctions.connections.length,2)
  assert.ok(Array.isArray(junctions.intersections.crossings))
  const profile=await read('grade_profile',{id,limit:1,start:106,end:106})
  assert.ok(profile.feasible&&profile.samples>5)
  const {drawing}=await read('get_drawing',{id})
  assert.equal(drawing.status,'review')
  assert.equal(drawing.author,'agent')
  assert.equal(drawing.sourceId,sourceId)
  assert.equal(drawing.reason,input.reason)
  assert.deepEqual(drawing.cubics,check.cubics)
  await reject('propose_feature',input,/refresh|changed/i)
  assert.equal((await read('planner_context')).revision,result.revision)
  assert.equal((await read('get_drawing',{id:sourceId})).drawing.status,'draft')
  // Unrecognized player-only fields may be stripped or rejected by the SDK.
  const spoof=await client.callTool({name:'propose_feature',arguments:{
    ...input,revision:result.revision,author:'player',status:'accepted',op:'accept',id:sourceId
  }})
  if (!spoof.isError) {
    const proposal=JSON.parse(spoof.content[0].text).proposal
    assert.equal(proposal.author,'agent')
    assert.equal(proposal.status,'review')
    assert.notEqual(proposal.id,sourceId)
  }
  assert.equal((await read('planner_context',{status:'accepted'})).total,0)
  assert.deepEqual((await read('get_drawing',{id:sourceId})).drawing.points,ink.points)
  const accepted=player({op:'accept',id})
  const after=await read('planner_context')
  assert.equal(after.revision,accepted.revision)
  assert.deepEqual(after.features.map(f=>[f.id,f.status]),[[id,'accepted']])
  assert.equal((await read('get_drawing',{id:sourceId})).drawing.status,'archived')
  const group={title:'Port',revision:after.revision,snapshot:after.snapshot,items:[
    {kind:'pin',name:'Freight office',points:[[5,5]],reason:'Frontage'},
    {kind:'area',name:'Stockyard',points:[[0,0],[40,0],[40,40]],reason:'Access'}]}
  await reject('propose_group',{...group,items:[group.items[0],{...group.items[1],points:[[0,0]]}]},/points/i)
  assert.equal((await read('planner_context')).revision,after.revision)
  const batch=await read('propose_group',group)
  assert.equal(batch.revision,after.revision+1)
  assert.deepEqual(batch.proposals.map(f=>f.status),['review','review'])
  const pending=await read('planner_context',{status:'review'})
  assert.deepEqual(pending.features.map(f=>f.id),batch.group.members)
  assert.ok(pending.features.every(f=>f.group.id===batch.group.id&&f.author==='agent'))
  await reject('propose_group',group,/refresh|changed/i)
  await reject('network_junctions',{focusId:batch.group.members[0],includeGroup:true},/pending road/i)
  const tracks=await read('propose_group',{...group,revision:batch.revision,items:[
    {kind:'rail',name:'Lead',points:[[0,40],[100,40]],radius:0,reason:'Review join'},
    {kind:'rail',name:'Stub',points:[[100,40],[190,40]],openEnds:['end'],radius:0,reason:'Serve terminal'}]})
  const scenario=await read('network_junctions',{focusId:tracks.group.members[0],kind:'rail',includeGroup:true})
  assert.equal(scenario.scenario.id,tracks.group.id)
  assert.equal(scenario.connections[1].degree,2)
  assert.equal(scenario.connections[1].continuations[0].deflection,0)
  const branch=await read('get_drawing',{id:tracks.group.members[1]})
  assert.deepEqual(branch.drawing.openEnds,['end'])
  const preserve=await read('check_alignment',{kind:'rail',points:[[100,40],[190,40]],openEnds:['end']})
  assert.deepEqual(preserve.openEnds,['end'])
  assert.equal(preserve.snaps[1],null)
  assert.equal((await read('planner_context',{status:'review'})).total,4)
  assert.equal((await read('planner_context')).revision,tracks.revision)
})
