/**
 * The two planet shaders. BAKE draws a bot's surface once, onto a cube around the planet: colour in
 * rgb, height (or cloud, on planets with land) in alpha. DRAW is the cheap one that runs each frame:
 * it turns that cube, lights it, and adds the air, the ring, the moons and the "needs you" eclipse.
 * The cube is mip-mapped, so a planet stays clean at 24 pixels and detailed at 200.
 */
export const MAX_MOONS = 6;
/** Helpers' moons, and the two a "Twin moons" skin adds in the planet's own colour. */
export const MOON_SLOTS = MAX_MOONS + 2;

export const VERTEX = `#version 300 es
in vec2 p;out vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}`;

export const BAKE = `#version 300 es
precision highp float;
in vec2 v;out vec4 color;
uniform int face,surface,skin;
uniform float seed;
uniform vec3 deep,light;

float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+1.7;a*=.5;}return s;}

vec3 direction(){
  if(face==0)return vec3(1.,-v.y,-v.x);
  if(face==1)return vec3(-1.,-v.y,v.x);
  if(face==2)return vec3(v.x,1.,v.y);
  if(face==3)return vec3(v.x,-1.,-v.y);
  if(face==4)return vec3(v.x,-v.y,1.);
  return vec3(-v.x,-v.y,-1.);
}

/* Land, sea and cloud. */
vec4 land(vec3 S){
  float a=fbm(S*1.1),shore=smoothstep(.44,.52,a);
  vec3 c=mix(deep*(.55+.5*a),light*(.62+.5*fbm(S*3.)),shore);
  return vec4(c,.72*smoothstep(.54,.72,fbm(S*1.7+vec3(0.,0.,3.))));
}
/* Ice, with darker cracks that run in lines. */
vec4 ice(vec3 S){
  float w=fbm(S*1.4+fbm(S*2.2)*1.6),crack=smoothstep(.045,0.,abs(fbm(S*2.6)-.5));
  return vec4(mix(mix(deep,light,smoothstep(.3,.72,w)),deep*.5,.55*crack),.55+.3*w-.4*crack);
}
/* Rock with craters: a dark floor, a bright rim. */
vec4 rock(vec3 S){
  vec3 c=mix(deep*.72,light,fbm(S*1.8)),g=S*2.4,i=floor(g);float d=1.;
  for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int w=-1;w<2;w++){
    vec3 e=i+vec3(float(x),float(y),float(w));
    vec3 at=e+.5+.35*(vec3(hash(e),hash(e+7.),hash(e+13.))-.5);
    d=min(d,length(g-at)/(.24+.32*hash(e+3.)));}
  float floorOf=smoothstep(.55,.98,d),rim=smoothstep(1.,.92,d)*smoothstep(.84,.94,d);
  return vec4(c*mix(.6,1.,floorOf)*(1.+.28*rim),.45*floorOf+.3*rim+.2*fbm(S*4.));
}
/* Gas in bands that swirl where they meet. */
vec4 gas(vec3 P,vec3 S){
  float y=P.y*5.2+fbm(S*1.5)*1.25;
  return vec4(mix(deep,light,.85*(.5+.5*sin(y*2.4+sin(y*5.)*.5))+.15*fbm(S*vec3(1.,6.,1.))),.5);
}

/* Season skins, laid over whatever the planet is made of. */
vec4 dunes(vec4 c,vec3 P,vec3 S){
  float bend=fbm(S*1.3)*7.,wave=.5+.5*sin(P.y*26.+P.x*5.+bend),crest=pow(wave,3.);
  vec3 sand=mix(deep,light,.35+.4*fbm(S*2.));
  return vec4(mix(sand*.74,mix(sand,light,.6),crest),.25+.6*wave);
}
vec4 sadu(vec4 c,vec3 P){
  float turn=atan(P.z,P.x)/6.2831853*18.,h=P.y/.3;
  if(abs(h)>1.)return c;
  float x=abs(fract(turn)-.5)*2.,edge=step(.84,abs(h));
  float tooth=step(abs(h),.78*x),core=step(abs(h),.78*x-.36);
  vec3 band=mix(mix(deep*.32,light,tooth),deep*.8,core);
  return vec4(mix(band,light,edge),.5);
}

void main(){
  vec3 P=normalize(direction()),S=P*2.+seed;
  vec4 c=surface==0?land(S):surface==1?ice(S):surface==2?rock(S):gas(P,S);
  if(skin==1)c=dunes(c,P,S);
  if(skin==2)c=sadu(c,P);
  color=clamp(c,0.,1.);
}`;

export const DRAW = `#version 300 es
precision highp float;
in vec2 v;out vec4 color;
uniform highp samplerCube map;
uniform float spin,ring,eclipse,rest,px,texels,cloud,relief;
uniform int moonCount;
uniform vec3 deep,light;
uniform vec2 sun;
uniform vec4 moons[${MOON_SLOTS}];

const vec3 RING=vec3(-.347,.896,.277);

vec3 turned(vec3 N,float a){
  vec3 P=vec3(N.x*.94-N.y*.34,N.x*.34+N.y*.94,N.z);float c=cos(a),s=sin(a);
  return vec3(P.x*c+P.z*s,P.y,-P.x*s+P.z*c);
}
vec4 over(vec4 a,vec4 b){return a+b*(1.-a.a);}
float grey(vec3 c){return dot(c,vec3(.3,.6,.1));}

/* How much of the ring there is at this distance from the planet's centre, in planet radii. */
float band(float r,float soft){
  float grooves=mix(.55+.45*sin(r*46.),.6,smoothstep(.03,.09,soft));
  return smoothstep(1.32-soft*.3,1.37+soft*.3,r)*(1.-smoothstep(1.86-soft*.3,1.92+soft*.3,r))*grooves
    *(1.-.8*smoothstep(.02,0.,abs(r-1.66))*(1.-smoothstep(.02,.06,soft)));
}

vec4 moonsAt(bool front,vec3 L){
  vec4 o=vec4(0.);
  for(int i=0;i<moonCount;i++){
    vec4 m=moons[i];
    if((m.z>0.)!=front)continue;
    float r=.058+.018*m.z,own=step(m.w,0.);vec2 q=(v-m.xy)/r;float d=length(q);
    if(d>1.+px/r)continue;
    float lit=.42+.62*max(0.,dot(vec3(q,sqrt(max(0.,1.-d*d))),L));
    vec3 c=mix(vec3(.95,.96,.97),light,own)*lit*mix(.62,1.,.5+.5*m.z);
    float a=abs(m.w)*(1.-smoothstep(1.-px/r,1.+px/r,d));
    o=over(vec4(min(c,1.)*a,a),o);
  }
  return o;
}

void main(){
  float R=ring>.5?.50:.66;vec2 q=v/R;float r=length(q),aa=px/R;
  vec3 L=normalize(vec3(sun,.62));vec4 body=vec4(0.);
  if(r<1.+aa){
    float z=sqrt(max(0.,1.-r*r));vec3 N=normalize(vec3(q,z));
    float lod=max(0.,log2(texels*aa/max(z,.4))-.35);
    vec3 P=turned(N,spin);vec4 ground=textureLod(map,P,lod);vec3 col=ground.rgb;
    vec3 B=N;
    /* Bumps smaller than a pixel would only be noise. */
    float bumps=relief*(1.-smoothstep(.035,.1,aa));
    if(bumps>0.){
      float e=max(aa*1.5,.012);
      B=normalize(N-bumps*(vec3(textureLod(map,turned(N+vec3(e,0.,0.),spin),lod).a,
        textureLod(map,turned(N+vec3(0.,e,0.),spin),lod).a,0.)-vec3(ground.a,ground.a,0.))/e);
    }
    if(cloud>0.)col=mix(col,vec3(1.),cloud*textureLod(map,turned(N,spin*.8),lod).a);
    float d=dot(B,L),day=smoothstep(-.16,.62,dot(N,L)*.5+d*.5);
    if(ring>.5){
      float t=-dot(N,RING)/dot(L,RING);
      if(t>0.)day*=1.-.6*band(length(N+L*t),max(aa*2.,.04))*(1.-eclipse);
    }
    col=mix(col*vec3(.045,.055,.08),col*(.32+.92*max(d,0.)),day);
    col+=light*pow(1.-z,3.)*.75*smoothstep(-.3,.5,dot(N,L));
    /* The eclipse: a dark face, a crescent in the bot's own colour, and the sun behind it. */
    float crescent=smoothstep(.55,1.15,length(q-vec2(.42,-.36)));
    vec3 own=mix(deep,light,.5);
    vec3 dark=col*.05+own*crescent*smoothstep(-.16,.62,dot(N,L))*.78+vec3(1.,.80,.36)*pow(1.-z,2.4)*1.05;
    col=mix(col,dark,eclipse);
    col=mix(col,vec3(grey(col))*.72,rest);
    float a=1.-smoothstep(1.-aa,1.+aa,r);body=vec4(pow(min(col,1.),vec3(.86))*a,a);
  }
  float fall=exp(-max(r-1.,0.)*6.5)*max(0.,1.-smoothstep(.9,1.,length(v)));
  vec3 glow=mix(light*.24*(.5+.5*dot(normalize(q+1e-4),normalize(sun)))*(1.-rest),
                vec3(1.,.78,.32)*(.78+.16*sin(spin*3.+atan(q.y,q.x)*3.)),eclipse)*fall;
  vec4 o=over(body,vec4(glow,clamp(max(glow.r,max(glow.g,glow.b)),0.,1.)));
  if(ring>.5){
    vec2 e=vec2(v.x*.93+v.y*.36,(v.y*.93-v.x*.36)/.277);float er=length(e)/R;
    float soft=aa*mix(1.,3.4,abs(e.y)/max(length(e),1e-4));
    bool seen=e.y<0.||r>1.;float a=seen?band(er,soft)*.82*(1.-eclipse*.6):0.;
    vec3 rc=mix(light,deep,.35);
    vec3 Q=vec3(q,-e.y/R*.961);float behind=dot(Q,L);
    if(behind<0.)rc*=1.-.72*(1.-smoothstep(.92,1.04,length(Q-L*behind)))*(1.-eclipse);
    rc=mix(rc,vec3(grey(rc))*.72,rest);
    o=over(vec4(rc*a,a),o);
  }
  color=over(moonsAt(true,L),over(o,moonsAt(false,L)));
}`;
