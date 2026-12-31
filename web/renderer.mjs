// The loader returns immutable geometry for each asset. A changed model,
// placement, or fitted outline affects only a short stretch of its street.
function geometryKey({lot,fit,base,i}){
  return [i,lot.assetId,lot.center,lot.outline,lot.spanM,lot.depthM,lot.namedFloors,
    base,fit?.blocked,fit?.adjusted,fit?.outline,lot.showFront].join(':')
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
    try{return update(entries,build)}
    catch(error){
      // Groups retire their old buffers as they finish. If a later group
      // fails, the previous draw list may already refer to released buffers.
      clear()
      for(const e of entries)e.surface=undefined
      throw error
    }
  }
  function update(entries,build){
    const live=new Set(),next=[]
    let textured=0,rebuilt=0
    for(let start=0;start<entries.length;){
      const first=entries[start],key=first.zi+':'+first.i
      if(live.has(key))throw Error('Duplicate lot in building preview.')
      // Anchor each six-lot group to street addresses, including slots still
      // loading. A detailed facade only splits the group containing that lot.
      const stop=first.i-first.i%6+6,pages=new Set()
      let end=start,triangles=0,resolution
      while(end<entries.length&&end-start<6){
        const e=entries[end]
        if(e.zi!==first.zi||e.i>=stop)break
        const faces=e.model?.info?.triangles??0
        if(end>start&&triangles+faces>65536)break
        // massMesh assigns layers by tile identity across all parts and lots.
        // A rejected candidate starts over with a fresh set in the next group.
        let bytes
        for(const part of e.model?.parts??[]){
          if(!part.tile)continue
          if(bytes&&bytes!==part.tile.byteLength)throw Error('Mismatched building texture dimensions.')
          bytes=part.tile.byteLength
          pages.add(part.tile)
        }
        if(end>start&&(pages.size>maxLayers||resolution&&bytes&&resolution!==bytes))break
        triangles+=faces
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
const cameraShader=`
uniform vec3 target;
uniform vec4 rotation;
uniform vec2 screen;
uniform float perspective;
uniform float distanceToTarget;
uniform float farPlane;
float project(vec3 position){
  vec3 p=position-target;
  float x=dot(p.xy,rotation.xy);
  float y=dot(p.xy,vec2(-rotation.y,rotation.x));
  float u=p.z*rotation.w-y*rotation.z;
  float z=distanceToTarget-(y*rotation.w+p.z*rotation.z);
  float f=farPlane;
  float n=max(0.5,distanceToTarget*.01);
  float w=mix(distanceToTarget,z,perspective);
  // Stay in homogeneous coordinates, including when a large triangle
  // straddles the camera. Dividing by a clamped depth clips its far half.
  float clipZ=mix(z*distanceToTarget/f,((f+n)*z-2.*f*n)/(f-n),perspective);
  gl_Position=vec4(vec2(x,u)*screen,clipZ,w);
  return smoothstep(1.4,3.7,z/distanceToTarget)*.75*perspective;
}`
const vertex=`#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 color;
layout(location=2) in vec3 uv;
out vec3 coords;
out vec3 paint;
${cameraShader}
void main(){
  coords=uv;
  float fog=project(position);
  paint=mix(color,vec3(.83,.90,.92),fog);
}`

// Bilinear filtering the low and high bytes independently reconstructs the
// same interpolated height as the CPU sampler. This keeps all 16 source bits
// without requiring optional floating-point texture filtering extensions.
const fields=`
uniform highp sampler2D heights;
uniform highp sampler2D depths;
uniform vec4 bounds;
uniform vec2 scales;
float land(vec2 uv){
  return dot(textureLod(heights,uv,0.).rg,vec2(255.,65280.))*scales.x;
}
float water(vec2 uv){
  return max(0.,textureLod(depths,uv,0.).r*scales.y);
}`
// A single viewport triangle shares the native height and depth textures
// with the orbit camera. The texture rows increase northward.
const flatVertex=`#version 300 es
uniform vec4 windowUV;
out vec2 uv;
void main(){
  vec2 corner=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  uv=windowUV.xy+corner*windowUV.zw;
  gl_Position=vec4(corner,0.,1.);
}`
const flatFragment=`#version 300 es
precision highp float;
in vec2 uv;
out vec4 rgba;
uniform float seaLevel;
uniform bool relief;
uniform bool contours;
${fields}
void main(){
  float h=land(uv),d=water(uv);
  vec3 paper=vec3(239.,236.,218.);
  if(relief){
    vec2 delta=vec2(.5,-.5)/vec2(textureSize(heights,0));
    float shade=clamp((land(uv+delta)-land(uv-delta))*5.,-25.,20.);
    paper+=shade-vec3(51.,24.,41.)*clamp((h-seaLevel-2.)/39.,0.,1.);
  }
  if(contours){
    // Keep contour weight in screen pixels and leave level surfaces blank.
    float stepM=fwidth(h);
    float edge=abs(mod(h+2.5,5.)-2.5)/max(.0001,stepM);
    float visible=smoothstep(.0001,.001,stepM)*(1.-smoothstep(1.,3.,stepM));
    paper-=32.*visible*(1.-smoothstep(.12,1.12,edge));
  }
  float aa=clamp(fwidth(d)*.5,.002,.1);
  vec3 lake=vec3(175.,211.,210.)-vec3(77.,44.,30.)*min(1.,sqrt(d/12.));
  rgba=vec4(mix(paper,lake,smoothstep(.1-aa,.1+aa,d))/255.,1.);
}`
const terrainVertex=`#version 300 es
layout(location=0) in vec2 xy;
out vec2 uv;
out float fog;
${fields}
${cameraShader}
void main(){
  uv=(xy-bounds.xy)*bounds.zw;
  fog=project(vec3(xy,land(uv)+water(uv)));
}`
const terrainFragment=`#version 300 es
precision highp float;
in vec2 uv;
in float fog;
out vec4 rgba;
uniform float seaLevel;
uniform bool relief;
${fields}
void main(){
  float h=land(uv),d=water(uv);
  float high=clamp((h-seaLevel)/40.,0.,1.);
  vec3 color=vec3(.92,.90,.8)-vec3(.23,.09,.16)*high;
  if(relief){
    // Sample the light gradient in world space per pixel, independent of the
    // terrain triangulation. Include half a native texel on either side.
    vec2 offset=.5/vec2(textureSize(heights,0));
    vec2 delta=vec2(offset.x,-offset.y);
    float slope=(land(uv+delta)-land(uv-delta))/length(delta/bounds.zw);
    color*=clamp(1.-.42*slope,.65,1.13);
  }
  vec3 lake=vec3(.38,.72,.76)-vec3(.20,.15,.12)*min(1.,d/10.);
  float aa=clamp(fwidth(d)*.5,.006,.12);
  color=mix(color,lake,smoothstep(.12-aa,.12+aa,d));
  rgba=vec4(mix(color,vec3(.83,.90,.92),fog),1.);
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
  function compile(vs,fs){
    const program=gl.createProgram()
    for(const [type,code] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,code);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader);gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    return program
  }
  const program=compile(vertex,fragment),landscape=compile(terrainVertex,terrainFragment)
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  const uniform=k=>gl.getUniformLocation(program,k),field=k=>gl.getUniformLocation(landscape,k)
  const atlas=gl.TEXTURE_2D_ARRAY
  // Roads and untextured buildings still need a complete default sampler.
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
  const batchOptions={upload:uploadGroup,release,maxLayers:Math.min(96,gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS))}
  const buildings=buildingBatches(batchOptions),pins=buildingBatches(batchOptions)
  const buffers=Array.from({length:5},()=>gl.createBuffer()),sizes=[0,0,0,0,0]
  const heightTexture=gl.createTexture(),waterTexture=gl.createTexture()
  let source
  function grid(texture,unit,{width,height},internal,format,type,data){
    gl.activeTexture(gl.TEXTURE0+unit)
    gl.bindTexture(gl.TEXTURE_2D,texture)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D,0,internal,width,height,0,format,type,data)
  }
  function textures(city){
    if(source!==city){
      const {terrain,water,heights,depths}=city
      if(Math.max(terrain.width,terrain.height,water.width,water.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))
        throw Error('The saved heightmap exceeds this GPU’s maximum texture size.')
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1)
      grid(heightTexture,1,terrain,gl.RG8,gl.RG,gl.UNSIGNED_BYTE,
        new Uint8Array(heights.buffer,heights.byteOffset,heights.byteLength))
      grid(waterTexture,2,water,gl.R16F,gl.RED,gl.FLOAT,depths)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,4)
      gl.activeTexture(gl.TEXTURE0)
      source=city
    }
  }
  function ground(vertices,city){
    textures(city)
    gl.bindBuffer(gl.ARRAY_BUFFER,buffers[0])
    gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW)
    sizes[0]=vertices.length/2
  }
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
  function terrainUniforms(at,layers){
    const {minX,maxX,minZ,maxZ}=source.bounds
    gl.uniform4f(at('bounds'),minX,-minZ,1/(maxX-minX),-1/(maxZ-minZ))
    gl.uniform2f(at('scales'),source.terrain.scale,layers.water?source.water.scale:0)
    gl.uniform1i(at('heights'),1)
    gl.uniform1i(at('depths'),2)
    gl.uniform1i(at('relief'),layers.relief?1:0)
    gl.uniform1f(at('seaLevel'),source.seaLevel||0)
  }
  let flatProgram
  function flat(city,{x,y,z},layers,w,h){
    flatProgram??=compile(flatVertex,flatFragment)
    textures(city)
    // Relief is copied under the vector map. Avoid a full high-DPI MSAA
    // buffer for this low-frequency base layer on a 4K display.
    const scale=Math.min(1,Math.sqrt(2400000/(w*h)))
    const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale))
    if(canvas.width!==width)canvas.width=width
    if(canvas.height!==height)canvas.height=height
    gl.viewport(0,0,width,height)
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(flatProgram)
    const at=k=>gl.getUniformLocation(flatProgram,k)
    terrainUniforms(at,layers)
    const {minX,maxX,minZ,maxZ}=city.bounds,dx=maxX-minX,dz=maxZ-minZ
    gl.uniform4f(at('windowUV'),(x-minX)/dx,(-y-minZ)/dz,w/(2*z*dx),h/(2*z*dz))
    for(let i=0;i<3;i++)gl.disableVertexAttribArray(i)
    gl.drawArrays(gl.TRIANGLES,0,3)
    return canvas
  }
  function draw({x,y,z,h,tilt,yaw,perspective,opacity,far,layers={}}){
    const w=canvas.clientWidth,v=canvas.clientHeight,dpr=Math.min(2,devicePixelRatio)
    if(!w||!v)return
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(v*dpr)){
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(v*dpr)
    }
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clearColor(.81,.88,.91,1)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    const focal=1.25*v
    function camera(id,at){
      gl.useProgram(id)
      gl.uniform3f(at('target'),x,y,h)
      gl.uniform4f(at('rotation'),Math.cos(yaw*rad),Math.sin(yaw*rad),Math.cos(tilt*rad),Math.sin(tilt*rad))
      gl.uniform2f(at('screen'),2*focal/w,2*focal/v)
      gl.uniform1f(at('distanceToTarget'),focal/z)
      gl.uniform1f(at('farPlane'),far??focal/z+34816)
      gl.uniform1f(at('perspective'),perspective?1:0)
    }
    gl.enable(gl.DEPTH_TEST)
    if(source&&sizes[0]){
      camera(landscape,field)
      terrainUniforms(field,layers)
      gl.bindBuffer(gl.ARRAY_BUFFER,buffers[0])
      gl.disableVertexAttribArray(1);gl.disableVertexAttribArray(2)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0)
      gl.drawArrays(gl.TRIANGLES,0,sizes[0])
    }
    camera(program,uniform)
    gl.uniform1f(uniform('opacity'),1)
    // Keep road cuts visible while preserving stacked ramp order.
    if(sizes[1]){
      gl.clear(gl.DEPTH_BUFFER_BIT)
      paint(buffers[1],sizes[1])
    }
    for(const {buffer,texture,count} of buildings.resources)paint(buffer,count,texture??blank,3)
    // A distant estimated building must not paint over a nearer facade.
    // Only the annotation layer bypasses the depth buffer.
    gl.uniform1f(uniform('opacity'),opacity)
    for(const {buffer,texture,count} of pins.resources)paint(buffer,count,texture??blank,3)
    if(sizes[4])paint(buffers[4],sizes[4])
    if(sizes[2])paint(buffers[2],sizes[2])
    if(sizes[3]){
      gl.disable(gl.DEPTH_TEST)
      paint(buffers[3],sizes[3])
    }
  }
  return {upload,ground,buildings,pins,draw,flat}
}
