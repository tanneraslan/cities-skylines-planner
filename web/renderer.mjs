// The loader returns immutable geometry for each asset. A changed model,
// placement, or fitted outline affects only a short stretch of its street.
function geometryKey({lot,fit,base,i}){
  return [i,lot.assetId,lot.center,lot.outline,lot.spanM,lot.depthM,lot.namedFloors,
    base,fit?.blocked,fit?.adjusted,fit?.outline].join(':')
}

// Each texture array must have one resolution. Work in small groups so both
// late model arrivals and interactive shuffles can reuse other GPU buffers.
export function buildingBatches({upload,release,maxLayers=96}){
  const cached=new Map()
  let active=[]
  function clear(){
    for(const item of cached.values())release(item.resource)
    cached.clear()
    active=[]
  }
  function sync(entries,build){
    const live=new Set(),next=[]
    let textured=0,rebuilt=0
    for(let start=0;start<entries.length;){
      const first=entries[start],key=first.zi+':'+first.i
      if(live.has(key))throw Error('Duplicate lot in building preview.')
      let end=start,triangles=0,pages=0,resolution
      while(end<entries.length&&end-start<6){
        const e=entries[end]
        if(e.zi!==first.zi)break
        let count=0,bytes
        for(const part of e.model?.parts??[]){
          if(!part.tile)continue
          bytes=part.tile.byteLength
          count++
        }
        const faces=e.model?.info?.triangles??0
        if(end>start&&(triangles+faces>65536||pages+count>maxLayers||
          (resolution&&bytes&&resolution!==bytes)))break
        triangles+=faces
        pages+=count
        resolution??=bytes
        end++
      }
      const group=entries.slice(start,end)
      const signature=group.map(geometryKey).join('|')
      let item=cached.get(key)
      if(!item||item.signature!==signature||group.some((e,i)=>item.models[i]!==e.model)){
        const mesh=build(group)
        if(mesh.tiles.length>maxLayers)throw Error('Building exceeds texture array capacity.')
        const resource=upload(mesh)
        if(item)release(item.resource)
        item={resource,signature,models:group.map(e=>e.model),surfaces:mesh.surfaces,textured:mesh.textured}
        cached.set(key,item)
        rebuilt++
      }
      for(let i=0;i<group.length;i++)group[i].surface=item.surfaces[i]
      textured+=item.textured
      live.add(key)
      next.push(item.resource)
      start=end
    }
    for(const [key,item] of cached)if(!live.has(key)){
      release(item.resource)
      cached.delete(key)
    }
    active=next
    return {rebuilt,textured,batches:active.length}
  }
  return {sync,clear,get resources(){return active}}
}

const rad=Math.PI/180
// Target-centred camera. At the target the pixel scale is the same in all
// three views. Positive Y points south. Pitch is measured away from vertical.
const vertex=`#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 color;
layout(location=2) in vec3 uv;
out vec3 coords;
uniform vec3 target;
uniform vec4 rotation;
uniform vec2 screen;
uniform float perspective;
uniform float distanceToTarget;
out vec3 paint;
void main(){
  coords=uv;
  vec3 p=position-target;
  float x=dot(p.xy,rotation.xy);
  float y=dot(p.xy,vec2(-rotation.y,rotation.x));
  float u=p.z*rotation.w-y*rotation.z;
  float z=distanceToTarget-(y*rotation.w+p.z*rotation.z);
  float f=distanceToTarget*6.+1000.;
  float n=max(0.5,distanceToTarget*.01);
  float w=mix(distanceToTarget,z,perspective);
  float depth=mix(1.-2.*(f-z)/f,((f+n)*z-2.*f*n)/((f-n)*max(.001,z)),perspective);
  gl_Position=vec4(vec2(x,u)*screen,depth*w,w);
  paint=mix(color,vec3(.83,.90,.92),smoothstep(1.4,3.7,z/distanceToTarget)*.75*perspective);
}`
const fragment=`#version 300 es
precision highp float;
in vec3 paint;
in vec3 coords;
uniform highp sampler2DArray facades;
uniform float opacity;
out vec4 rgba;
void main(){
  vec3 tone=paint;
  if(coords.z>.5){
    vec3 albedo=texture(facades,vec3(coords.xy,coords.z-1.)).rgb;
    tone*=albedo*.92+vec3(.067);
  }
  rgba=vec4(tone,opacity);
}`
export function renderer(canvas){
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'low-power'})
  if(!gl)throw Error('3D needs WebGL 2. Open this planner in a browser with hardware acceleration enabled.')
  const program=gl.createProgram()
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,code);gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  const uniform=k=>gl.getUniformLocation(program,k)
  const atlas=gl.TEXTURE_2D_ARRAY
  // The terrain and untextured buildings still use the same shader. Keep a
  // complete default sampler bound even when no building texture is loaded.
  const blank=gl.createTexture()
  gl.bindTexture(atlas,blank)
  gl.texImage3D(atlas,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
  function release({buffer,texture}){
    gl.deleteBuffer(buffer)
    if(texture)gl.deleteTexture(texture)
  }
  function uploadGroup({tiles,vertices}){
    const buffer=gl.createBuffer(),texture=tiles.length?gl.createTexture():null
    try{
      if(!buffer||tiles.length&&!texture)throw Error('No graphics memory for this area. Try a smaller selection.')
      if(tiles.length){
        const size=Math.sqrt(tiles[0].byteLength/4)
        if(!Number.isInteger(size)||!size||tiles.some(t=>t.byteLength!==4*size*size))
          throw Error('Mismatched building texture dimensions.')
        gl.bindTexture(atlas,texture)
        gl.texParameteri(atlas,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
        gl.texImage3D(atlas,0,gl.RGBA8,size,size,tiles.length,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
        tiles.forEach((pixels,i)=>gl.texSubImage3D(atlas,0,0,0,i,size,size,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels))
        gl.generateMipmap(atlas)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW)
      return {buffer,texture,count:vertices.length/9}
    }catch(error){
      release({buffer,texture})
      throw error
    }
  }
  const buildings=buildingBatches({upload:uploadGroup,release,maxLayers:Math.min(96,gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS))})
  const buffers=Array.from({length:4},()=>gl.createBuffer()),sizes=[0,0,0,0]
  function upload(n,vertices){
    gl.bindBuffer(gl.ARRAY_BUFFER,buffers[n])
    gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW)
    sizes[n]=vertices.length/6
  }
  function paint(buffer,count,texture=blank,attributes=2){
    gl.bindTexture(atlas,texture)
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
    if(attributes===2)gl.disableVertexAttribArray(2)
    for(let k=0;k<attributes;k++){
      gl.enableVertexAttribArray(k)
      gl.vertexAttribPointer(k,3,gl.FLOAT,false,attributes*12,k*12)
    }
    gl.drawArrays(gl.TRIANGLES,0,count)
  }
  function draw({x,y,z,h,tilt,yaw,perspective,opacity}){
    const w=canvas.clientWidth,v=canvas.clientHeight,dpr=Math.min(2,devicePixelRatio)
    if(!w||!v)return
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(v*dpr)){
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(v*dpr)
    }
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clearColor(.81,.88,.91,1)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    const focal=1.25*v
    gl.uniform3f(uniform('target'),x,y,h)
    gl.uniform4f(uniform('rotation'),Math.cos(yaw*rad),Math.sin(yaw*rad),Math.cos(tilt*rad),Math.sin(tilt*rad))
    gl.uniform2f(uniform('screen'),2*focal/w,2*focal/v)
    gl.uniform1f(uniform('distanceToTarget'),focal/z)
    gl.uniform1f(uniform('perspective'),perspective?1:0)
    gl.enable(gl.DEPTH_TEST)
    gl.uniform1f(uniform('opacity'),1)
    if(sizes[0])paint(buffers[0],sizes[0])
    // Keep road cuts visible while preserving stacked ramp order.
    if(sizes[1]){
      gl.clear(gl.DEPTH_BUFFER_BIT)
      paint(buffers[1],sizes[1])
    }
    for(const {buffer,texture,count} of buildings.resources)paint(buffer,count,texture??blank,3)
    if(sizes[3]||sizes[2]){
      gl.disable(gl.DEPTH_TEST)
      gl.uniform1f(uniform('opacity'),opacity)
      if(sizes[3])paint(buffers[3],sizes[3])
      if(sizes[2])paint(buffers[2],sizes[2])
    }
  }
  return {upload,buildings,draw}
}
