@group(0) @binding(0) var<uniform> params: vec4f;

@vertex fn vs(@builtin(vertex_index) id:u32) -> @builtin(position) vec4f {
  let corners = array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
  return vec4f(corners[id],0,1);
}

fn hash(n:f32) -> f32 { return fract(sin(n*13.312)*3968.7); }

@fragment fn fs(@builtin(position) pos:vec4f) -> @location(0) vec4f {
  let size = params.xy;
  let k = min(size.x/size.y,1.);
  let p = vec2f((pos.x-size.x*.5)/(size.y*k),.455-pos.y/size.y);
  let y = max(0.,p.y);
  var col = mix(vec3f(.98,.08,.44),vec3f(.055,.018,.22),smoothstep(.01,.41,y));
  let d = length(vec2f(p.x*k,p.y-.123));
  col += vec3f(.66,.28,.09)*exp(-d*6.);
  if(hash(floor(p.x*172.)+floor(p.y*172.)*221.)>.989){ col+=vec3f(.7); }
  if(d<.175 && (y>.18 || fract(y*54.)<y*3.+.28)){
    col = mix(vec3f(1.,.1,.36),vec3f(1.,.86,.51),y*3.);
  }
  for(var j=0;j<3;j++){
    let n=f32(j);
    let gx=p.x*(19.-n*3.)+n*4.;
    let h=hash(floor(gx))*.21*min(1.,abs(p.x)*4.)+.024;
    if(abs(p.x)>.08+n*.072 && y<h*(1.+n*.48)){
      col=vec3f(.24-.095*n,.045,.42-.12*n);
      if(fract(gx)<.03){ col+=vec3f(.25,.03,.32); }
      if(fract(gx*5.)<.37 && fract(y*85.)<.34 && hash(floor(gx*5.)+floor(y*85.)*7.)>.63){
        col+=select(vec3f(.79,.15,.39),vec3f(.0,.68,.85),n>1.);
      }
    }
  }
  if(p.y<0.){
    let z=1./max(.002,-p.y);
    let lane=abs(p.x*z);
    col=vec3f(.055,.034,.155)+vec3f(.3,.04,.44)/(.99-p.y*8.);
    let line=abs(fract(z*.86-params.z*3.)-.5);
    if(lane>1.47){
      col+=vec3f(.04,.08,.3)*.023/max(.011,line);
      if(fract(lane*.55)<.04){ col+=vec3f(.15,.06,.42); }
    }
    if(lane<1.44 && line<.012){ col+=vec3f(.18,.026,.2); }
    if(abs(lane-.48)<.012 && line<.32){ col+=vec3f(.3,.61,.99); }
    col+=vec3f(.02,.8,1.)*.017/max(.005,abs(lane-1.43));
    col+=vec3f(1.,.01,.5)*.03/max(.008,abs(lane-1.55));
  }
  return vec4f(col,1.);
}
