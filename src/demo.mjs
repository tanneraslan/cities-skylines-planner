// Small synthetic river city. No game or player data ships in this fixture.
import {makeLine} from './transit.mjs'
export function makeDemo(){
  const n=512, half=2048, streets=[],z=new Uint16Array(n*n),w=new Float32Array(n*n)
  const river=y=>180*Math.sin(y/440)-100
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=i*8-half+4,y=half-j*8-4,d=Math.abs(x-river(y))
    const water=Math.max(0,Math.min(9,(95-d)/4),Math.min(18,(-1050-y+130*Math.sin(x/400))/6))
    z[j*n+i]=Math.round(16*(water?100-water:101+d/85+6*(1+Math.cos(x/170)*Math.sin(y/260))))
    w[j*n+i]=water
  }
  function edge(ax,ay,bx,by,kind='roads',prefab='Local street'){
    const pts=[0,1/3,2/3,1].flatMap(t=>[ax+(bx-ax)*t,106,-ay-(by-ay)*t])
    streets.push({kind,pts,nodes:[],prefab})
  }
  for(let side of [-1,1]){
    for(let i=0;i<11;i++){
      const x=side===1?250+i*100:-450-i*100
      edge(x,-790,x,1270)
    }
    for(let y=-790;y<=1270;y+=115)edge(side>0?1250:-1450,y,side>0?250:-450,y)
  }
  for(let y of [-330,360,935])edge(-450,y,250,y,'roads','Bridge')
  edge(-1850,-1650,-810,-720,'rails','Main line')
  edge(-810,-720,-810,2020,'rails','Main line')
  edge(-810,1440,2050,1540,'rails','Main line')
  const paths=[
    {kind:'walk',pts:[250,106,790,300,106,840,400,106,840,450,106,790],nodes:[1,2],prefab:'Garden path'},
    {kind:'shared',pts:[450,106,790,500,106,890,600,106,900,650,106,855],nodes:[2,3],prefab:'Lakefront trail'},
    {kind:'cycle',pts:[650,106,855,730,106,860,1180,106,810,1250,106,790],nodes:[3,4],prefab:'Cycleway'}
  ]
  const districts=[{id:'district-1',points:[[-1500,106,470],[-400,106,470],[-400,106,-820],[-1500,106,-820]]}]
  const transit=[
    makeLine('tram','T1','Harbor tram',[[-1350,-790],[-810,-790],[-550,-790],[-550,-330],[450,-330],[850,-330],[1150,-330]],
      [[0,'West Pier'],[1,'Union Station'],[3,'Market'],[4,'City Hall'],[5,'Arts District'],[6,'Harbor East']]),
    makeLine('bus','12','Crosstown',[[-1350,1050],[-1350,360],[-850,360],[-550,360],[-550,-330],[450,-330],[450,-675],[450,-790]],
      [[0,'Parkside'],[1,'West Square'],[2,'Medical Center'],[3,'University'],[4,'Market'],[5,'City Hall'],[7,'North Pier']]),
    makeLine('train','R2','Valley local',[[-810,1550],[-810,935],[-810,360],[-810,-330],[-810,-790]],
      [[0,'South Yard'],[2,'Medical Center'],[3,'Central'],[4,'Union Station']]),
    makeLine('bus','5','Museum loop',[[450,-790],[850,-790],[850,-330],[850,360],[850,935],[450,935],[450,360],[450,-330],[450,-790]],
      [[0,'North Pier'],[2,'Arts District'],[3,'Museum'],[4,'Stadium'],[6,'Riverside'],[7,'City Hall'],[8,'North Pier']],'#b6366d')
  ]
  const places=[['education','West College',-640,475],['health','Riverport Hospital',-950,285],['fire','Station 1',550,475],['park','Lakefront Park',650,-855],['police','South Precinct',650,1050],['administration','City Hall',350,-215]].map(([service,prefab,x,y])=>({kind:'building',district:x<0?'district-1':undefined,service,prefab,pos:[x,106,-y],flags:[]}))
  const spec={width:n,height:n}
  return {manifest:{version:1,id:'demo-v1',demo:true,cityName:'Riverport',bounds:{minX:-half,maxX:half,minZ:-half,maxZ:half},
    seaLevel:100,createdAt:null,paths:{count:paths.length},districts:{count:districts.length},places:{count:places.length},transit:{count:transit.length},network:{roads:streets.length-3,rails:3},terrain:{...spec,scale:1/16,format:'u16le'},water:{...spec,scale:1,format:'f32le'}},
    districts:Buffer.from(JSON.stringify(districts)),paths:Buffer.from(JSON.stringify(paths)),
    transit:Buffer.from(JSON.stringify(transit)),places:Buffer.from(JSON.stringify(places)),
    network:Buffer.from(JSON.stringify(streets)),terrain:Buffer.from(z.buffer),water:Buffer.from(w.buffer)}
}
