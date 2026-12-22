import type { RendererFactory } from '@mini/game-sdk'

const vertex = 'attribute vec2 a; void main(){gl_Position=vec4(a,0.,1.);}'
const fragment = `
precision highp float;
uniform vec2 size;
uniform float time;
float hash(float n){return fract(sin(n*13.312)*3968.7);}
void main(){
 vec2 p=(gl_FragCoord.xy-size*.5)/size.y;
 p.y-=.045;
 float k=min(size.x/size.y,1.);
 p.x/=k;
 #ifdef RACE
 if(gl_FragCoord.y>=skyRow && skyRow>0.){
   gl_FragColor=texelFetch(sky,ivec2(gl_FragCoord.xy)-ivec2(0,int(skyRow)),0);
   return;
 }
 #endif
 vec3 col;
 if(p.y>=0.){
 float y=p.y;
 col=mix(vec3(.98,.08,.44),vec3(.055,.018,.22),smoothstep(.01,.41,y));
 float d=length(vec2(p.x*k,p.y-.123));
 col+=vec3(.66,.28,.09)*exp(-d*6.);
 if(hash(floor(p.x*172.)+floor(p.y*172.)*221.)>.989)col+=vec3(.7);
 if(d<.175 && (y>.18||fract(y*54.)<y*3.+.28))
    col=mix(vec3(1.,.1,.36),vec3(1.,.86,.51),y*3.);
 for(int j=0;j<3;j++){
   float n=float(j), gx=p.x*(19.-n*3.)+n*4.;
   float h=hash(floor(gx))*.21*min(1.,abs(p.x)*4.)+.024;
   if(abs(p.x)>.08+n*.072 && y<h*(1.+n*.48)){
     col=vec3(.24-.095*n,.045,.42-.12*n);
     if(fract(gx)<.03) col+=vec3(.25,.03,.32);
     if(fract(gx*5.)<.37 && fract(y*85.)<.34 && hash(floor(gx*5.)+floor(y*85.)*7.)>.63)
       col+=n>1.?vec3(.0,.68,.85):vec3(.79,.15,.39);
   }
 }
 }else{
   float z=1./max(.002,-p.y);
   float lane=abs(p.x*z);
   col=vec3(.055,.034,.155)+vec3(.3,.04,.44)/(.99-p.y*8.);
   float line=abs(fract(z*.86-time*3.)-.5);
   if(lane>1.47){
     col+=vec3(.04,.08,.3)*.023/max(.011,line);
     if(fract(lane*.55)<.04)col+=vec3(.15,.06,.42);
   }
   if(lane<1.44&&line<.012)col+=vec3(.18,.026,.2);
   if(abs(lane-.48)<.012 && line<.32)col+=vec3(.3,.61,.99);
   col+=vec3(.02,.8,1.)*.017/max(.005,abs(lane-1.43));
   col+=vec3(1.,.01,.5)*.03/max(.008,abs(lane-1.55));
 }
 #ifdef RACE
 col=compose(col);
 #endif
 gl_FragColor=vec4(col,1.);
}`

type Sprites = {
  nearest: boolean
  atlas: () => HTMLCanvasElement
  focus: Float32Array
  pickup: Float32Array
  flash: number
}
// The background and sprites share a single opaque drawing buffer on WebGL2.
const sprites = `
#define RACE
uniform sampler2D sky;
uniform float skyRow;
uniform sampler2D sheet;
uniform vec4 vehicle;
uniform vec4 gem;
uniform float flash;
vec2 localOffset(vec2 pixel, vec4 pose){
 float c=cos(pose.w),s=sin(pose.w);
 return mat2(c,-s,s,c)*(pixel-pose.xy);
}
vec3 compose(vec3 rgb){
 vec2 pixel=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
 if(gem.z>0. && abs(pixel.y-gem.y)<gem.z*1.5+20.){
  vec2 pos=abs(localOffset(pixel,gem));
  float d=max(pos.x,pos.y)/gem.z;
  rgb+=vec3(.1,.55,.53)*exp(-dot(pos,pos)/max(3.,gem.z*gem.z*2.8));
  if(d<1.) rgb=d<.5?vec3(.925,1.,.99):vec3(.216,1.,.976);
 }
 if(vehicle.z>0. && abs(pixel.y-vehicle.y)<vehicle.z*90.){
  vec2 uv=localOffset(pixel,vehicle)*1.6/vehicle.z/vec2(256.,192.)+.5;
  if(all(lessThan(abs(uv-.5),vec2(.498)))){
    vec4 car=texture(sheet,vec2((uv.x+flash)*.5,uv.y));
    rgb=mix(rgb,car.rgb,car.a);
  }
 }
 return rgb;
}`
export function webgl(version: 'webgl' | 'webgl2', race?: Sprites): RendererFactory {
  return (canvas, lost) => {
    const options = { alpha: false, antialias: false, depth: false, stencil: false }
    const gl = canvas.getContext(version, options) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null
    if (!gl) throw Error('Context unavailable')
    let sheet: WebGLTexture | null = null,
      sky: WebGLTexture | null = null
    let previousW = 0,
      previousH = 0
    let program: WebGLProgram | null = null,
      buffer: WebGLBuffer | null = null
    function dispose() {
      canvas.removeEventListener('webglcontextlost', lost)
      gl!.deleteTexture(sheet)
      gl!.deleteTexture(sky)
      gl!.deleteBuffer(buffer)
      gl!.deleteProgram(program)
      if (!gl!.isContextLost()) gl!.getExtension('WEBGL_lose_context')?.loseContext()
    }
    try {
      const modern = version === 'webgl2'
      const vs = modern ? '#version 300 es\n' + vertex.replace('attribute', 'in') : vertex
      const fs = modern
        ? '#version 300 es\n' +
          (race ? fragment.replace('void main(){', sprites + '\nvoid main(){') : fragment)
            .replace('uniform vec2', 'out vec4 color;\nuniform vec2')
            .replaceAll('gl_FragColor', 'color')
        : gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision
          ? fragment
          : fragment.replace('highp', 'mediump').replace('n*13.312', 'mod(n,4096.)*13.312')
      program = gl.createProgram()
      if (!program) throw Error('No program')
      for (const [type, source] of [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ] as const) {
        const shader = gl.createShader(type)
        if (!shader) throw Error('No shader')
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
        gl.deleteShader(shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program) ?? 'Link failed')
      gl.useProgram(program)
      buffer = gl.createBuffer()
      if (!buffer) throw Error('No buffer')
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      const a = gl.getAttribLocation(program, 'a')
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
      gl.enableVertexAttribArray(a)
      const size = gl.getUniformLocation(program, 'size'),
        time = gl.getUniformLocation(program, 'time')
      const vehicle = gl.getUniformLocation(program, 'vehicle'),
        gem = gl.getUniformLocation(program, 'gem'),
        flash = gl.getUniformLocation(program, 'flash')
      const row = gl.getUniformLocation(program, 'skyRow')
      if (race) {
        sky = gl.createTexture()
        if (!sky) throw Error('Missing sky cache')
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, sky)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.uniform1i(gl.getUniformLocation(program, 'sky'), 1)
        gl.activeTexture(gl.TEXTURE0)
        sheet = gl.createTexture()
        if (!sheet) throw Error('Missing sprite buffer')
        gl.bindTexture(gl.TEXTURE_2D, sheet)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, race.atlas())
      }
      canvas.addEventListener('webglcontextlost', lost)
      let first = true
      return {
        draw(w, h, t) {
          if (gl.isContextLost()) throw Error('Lost context')
          gl.viewport(0, 0, w, h)
          gl.uniform2f(size, w, h)
          gl.uniform1f(time, t)
          if (race) {
            gl.uniform4fv(vehicle, race.focus)
            gl.uniform4fv(gem, race.pickup)
            gl.uniform1f(flash, race.flash)
          }
          // The skyline is static. Only cache pixels outside the sprite envelope.
          const horizon = Math.ceil(h * 0.61)
          const rebuild = previousW !== w || previousH !== h
          if (race && rebuild) canvas.style.imageRendering = race.nearest ? 'pixelated' : 'auto'
          if (race) gl.uniform1f(row, rebuild ? 0 : horizon)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          if (race && rebuild && h > horizon) {
            gl.activeTexture(gl.TEXTURE1)
            gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, horizon, w, h - horizon, 0)
            gl.activeTexture(gl.TEXTURE0)
            previousW = w
            previousH = h
          }
          if (first && gl.getError() !== gl.NO_ERROR) throw Error('First draw failed')
          first = false
        },
        dispose,
      }
    } catch (error) {
      dispose()
      throw error
    }
  }
}
