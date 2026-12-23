/** The planet shader: one lit sphere with its surface, ring, moons and the "needs you" eclipse. */
export const MAX_MOONS = 6;

export const VERTEX = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';

export const FRAGMENT = `precision highp float;
varying vec2 v;
uniform float spin,seed,surface,ring,eclipse,rest,px,moonCount;
uniform vec3 deep,light;
uniform vec2 sun;
uniform vec4 moons[${MAX_MOONS}];

float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+1.7;a*=.5;}return s;}

vec3 ground(vec3 P,vec3 S){
  if(surface<.5){
    float a=fbm(S*1.1);
    vec3 c=mix(deep*(.55+.5*a),light*(.62+.5*fbm(S*3.)),smoothstep(.44,.52,a));
    return mix(c,vec3(1.),.72*smoothstep(.54,.72,fbm(S*1.7+vec3(spin*.18,0.,3.))));
  }
  if(surface<1.5){
    vec3 c=mix(deep,light,smoothstep(.3,.72,fbm(S*1.4+fbm(S*2.2)*1.6)));
    return mix(c,deep*.5,.55*smoothstep(.045,0.,abs(fbm(S*2.6)-.5)));
  }
  if(surface<2.5){
    vec3 c=mix(deep*.72,light,fbm(S*1.8)),g=S*2.4,i=floor(g);float d=1.;
    for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int w=-1;w<2;w++){
      vec3 e=i+vec3(float(x),float(y),float(w));
      vec3 at=e+.5+.35*(vec3(hash(e),hash(e+7.),hash(e+13.))-.5);
      d=min(d,length(g-at)/(.24+.32*hash(e+3.)));}
    return c*mix(.6,1.,smoothstep(.55,.98,d))*(1.+.28*smoothstep(1.,.92,d)*smoothstep(.84,.94,d));
  }
  float y=P.y*5.2+fbm(S*1.5)*1.25;
  return mix(deep,light,.85*(.5+.5*sin(y*2.4+sin(y*5.)*.5))+.15*fbm(S*vec3(1.,6.,1.)));
}

vec4 over(vec4 a,vec4 b){return a+b*(1.-a.a);}

vec4 moonsAt(float front){
  vec4 o=vec4(0.);
  for(int i=0;i<${MAX_MOONS};i++){
    if(float(i)>=moonCount)break;
    vec4 m=moons[i];
    if((m.z>0.?1.:0.)!=front)continue;
    float r=.058+.018*m.z,a=m.w*(1.-smoothstep(r-px,r+px,length(v-m.xy)));
    o=over(vec4(mix(vec3(.5,.54,.58),vec3(.95,.96,.97),.5+.5*m.z)*a,a),o);
  }
  return o;
}

void main(){
  float R=ring>.5?.50:.66;vec2 q=v/R;float r=length(q),aa=px/R;
  vec3 L=normalize(vec3(sun,.62));vec4 body=vec4(0.);
  if(r<1.+aa){
    float z=sqrt(max(0.,1.-r*r));vec3 N=vec3(q,z);
    vec3 P=vec3(N.x*.94-N.y*.34,N.x*.34+N.y*.94,N.z);float c=cos(spin),s=sin(spin);
    P=vec3(P.x*c+P.z*s,P.y,-P.x*s+P.z*c);
    vec3 col=ground(P,P*2.+seed);
    float d=dot(N,L),day=smoothstep(-.16,.62,d);
    col=mix(col*vec3(.045,.055,.08),col*(.32+.92*max(d,0.)),day);
    col+=light*pow(1.-z,3.)*.75*smoothstep(-.3,.5,d);
    float crescent=smoothstep(.55,1.15,length(q-vec2(.42,-.36)));
    vec3 dark=col*.05+light*crescent*day*.55+vec3(1.,.80,.36)*pow(1.-z,2.4)*1.05;
    col=mix(col,dark,eclipse);
    col=mix(col,vec3(dot(col,vec3(.3,.6,.1)))*.72,rest);
    float a=1.-smoothstep(1.-aa,1.+aa,r);body=vec4(pow(col,vec3(.86))*a,a);
  }
  float fall=exp(-max(r-1.,0.)*6.5)*step(1.,r)*max(0.,1.-smoothstep(.9,1.,length(v)));
  vec3 glow=mix(light*.24*(.5+.5*dot(normalize(q+1e-4),normalize(sun)))*(1.-rest),
                vec3(1.,.78,.32)*(.78+.16*sin(spin*3.+atan(q.y,q.x)*3.)),eclipse)*fall;
  vec4 o=over(body,vec4(glow,clamp(max(glow.r,max(glow.g,glow.b)),0.,1.)));
  if(ring>.5){
    vec2 e=vec2(v.x*.93+v.y*.36,(v.y*.93-v.x*.36)/.27);float er=length(e)/R;
    float band=smoothstep(1.32,1.37,er)*(1.-smoothstep(1.86,1.92,er))*(.55+.45*sin(er*46.))*(1.-.8*smoothstep(.02,0.,abs(er-1.66)));
    float seen=(e.y<0.||r>1.)?1.:0.;float a=band*seen*.82*(1.-eclipse*.6);
    vec3 rc=mix(light,deep,.35);rc=mix(rc,vec3(dot(rc,vec3(.3,.6,.1)))*.72,rest);
    o=over(vec4(rc*a,a),o);
  }
  gl_FragColor=over(moonsAt(1.),over(o,moonsAt(0.)));
}`;
