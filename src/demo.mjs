// Small synthetic river city. No game or player data ships in this fixture.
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
  const spec={width:n,height:n}
  return {manifest:{version:1,id:'demo-v1',demo:true,cityName:'Riverport',bounds:{minX:-half,maxX:half,minZ:-half,maxZ:half},
    seaLevel:100,createdAt:null,network:{roads:streets.length-3,rails:3},terrain:{...spec,scale:1/16,format:'u16le'},water:{...spec,scale:1,format:'f32le'}},
    network:Buffer.from(JSON.stringify(streets)),terrain:Buffer.from(z.buffer),water:Buffer.from(w.buffer)}
}
