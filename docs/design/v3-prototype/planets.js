// One hidden WebGL canvas draws every planet; each <canvas class="pl"> gets a copy of its own frame.
const BOTS={general:{name:'General',hue:'#8fc4ff',a:[.42,.68,1],b:[.93,.97,1],k:1,s:3.1},research:{name:'Researcher',hue:'#6fd6b0',a:[.16,.52,.44],b:[.72,.95,.78],k:0,s:7.7},operator:{name:'Operator',hue:'#f59abb',a:[.80,.36,.52],b:[1,.80,.84],k:2,s:1.4},builder:{name:'Builder',hue:'#f3b26a',a:[.74,.40,.16],b:[1,.86,.60],k:3,s:5.2,ring:1}};
const state={general:'idle',research:'work',operator:'wait',builder:'work'},moons={general:0,research:2,operator:0,builder:3};
const still=matchMedia('(prefers-reduced-motion:reduce)');
const Sky=(()=>{const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('webgl',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true});if(!g)return null;
const vs='attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
const fs=`precision highp float;varying vec2 v;uniform float t,seed,kind,ring,ecl,dim,px;uniform vec3 ca,cb;uniform vec2 L;
float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fb(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+1.7;a*=.5;}return s;}
void main(){float R=ring>.5?.50:.66;vec2 q=v/R;float r=length(q);vec3 lit=normalize(vec3(L,.62));vec4 o=vec4(0);float aa=px/R;
 if(r<1.+aa){float z=sqrt(max(0.,1.-r*r));vec3 N=vec3(q,z);float ct=.94,st=.34;vec3 P=vec3(N.x*ct-N.y*st,N.x*st+N.y*ct,N.z);float c=cos(t),s=sin(t);P=vec3(P.x*c+P.z*s,P.y,-P.x*s+P.z*c);vec3 S=P*2.+seed;
 float m;vec3 col;
 if(kind<.5){float a=fb(S*1.1);float l=smoothstep(.44,.52,a);col=mix(ca*(.55+.5*a),cb*(.62+.5*fb(S*3.)),l);float cl=smoothstep(.54,.72,fb(S*1.7+vec3(t*.18,0,3.)));col=mix(col,vec3(1),cl*.72);}
 else if(kind<1.5){float w=fb(S*1.4+fb(S*2.2)*1.6);col=mix(ca,cb,smoothstep(.3,.72,w));float cr=abs(fb(S*2.6)-.5);col=mix(col,ca*.5,smoothstep(.045,.0,cr)*.55);}
 else if(kind<2.5){float a=fb(S*1.8);col=mix(ca*.72,cb,a);vec3 g=S*2.4,i=floor(g);float d=1.;for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int w=-1;w<2;w++){vec3 e=vec3(float(x),float(y),float(w));vec3 cn=i+e+.5+.35*(vec3(h(i+e),h(i+e+7.),h(i+e+13.))-.5);d=min(d,length(g-cn)/(.24+.32*h(i+e+3.)));}col*=mix(.6,1.,smoothstep(.55,.98,d));col*=1.+.28*smoothstep(1.,.92,d)*smoothstep(.84,.94,d);}
 else{float y=P.y*5.2+fb(S*1.5)*1.25;float b=.5+.5*sin(y*2.4+sin(y*5.)*.5);col=mix(ca,cb,b*.85+.15*fb(S*vec3(1.,6.,1.)));}
 float d=dot(N,lit);float day=smoothstep(-.16,.62,d);vec3 night=col*vec3(.045,.055,.08);col=mix(night,col*(.32+.92*max(d,0.)),day);
 float fr=pow(1.-z,3.);col+=cb*fr*.75*smoothstep(-.3,.5,d);
 float cres=smoothstep(.55,1.15,length(q-vec2(-.42,.36)*-1.));vec3 ec=col*.05+cb*cres*day*.55+vec3(1.,.80,.36)*pow(1.-z,2.4)*1.05;col=mix(col,ec,ecl);float g=dot(col,vec3(.3,.6,.1));col=mix(col,vec3(g)*.8,dim);
 float al=1.-smoothstep(1.-aa,1.+aa,r);o=vec4(pow(col,vec3(.86))*al,al);}
 float ho=exp(-(max(r-1.,0.))*6.5)*step(1.,r)*max(0.,1.-smoothstep(.9,1.,length(v)));vec3 hc=mix(cb*.24*(.5+.5*dot(normalize(q),normalize(L))),vec3(1.,.78,.32)*(.78+.16*sin(t*3.+atan(q.y,q.x)*3.)),ecl);float hl=clamp(max(hc.r,max(hc.g,hc.b))*ho,0.,1.);o+=vec4(hc*ho,hl)*(1.-o.a);
 if(ring>.5){float ca2=.93,sa=-.36;vec2 e=vec2(v.x*ca2-v.y*sa,(v.x*sa+v.y*ca2)/.27);float er=length(e)/R;float b=smoothstep(1.32,1.37,er)*(1.-smoothstep(1.86,1.92,er))*(.55+.45*sin(er*46.))*(1.-.8*smoothstep(.02,.0,abs(er-1.66)));float front=step(e.y,0.);float vis=(front>.5||r>1.)?1.:0.;float ra=b*vis*.82*(1.-ecl*.6);o=vec4(mix(cb,ca,.35)*ra+o.rgb*(1.-ra),ra+o.a*(1.-ra));}
 gl_FragColor=o;}`;
const sh=(t,s)=>{const x=g.createShader(t);g.shaderSource(x,s);g.compileShader(x);if(!g.getShaderParameter(x,g.COMPILE_STATUS))console.error(g.getShaderInfoLog(x));return x};
const p=g.createProgram();g.attachShader(p,sh(g.VERTEX_SHADER,vs));g.attachShader(p,sh(g.FRAGMENT_SHADER,fs));g.linkProgram(p);g.useProgram(p);g.bindBuffer(g.ARRAY_BUFFER,g.createBuffer());g.bufferData(g.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),g.STATIC_DRAW);g.enableVertexAttribArray(0);g.bindAttribLocation(p,0,'p');g.vertexAttribPointer(g.getAttribLocation(p,'p'),2,g.FLOAT,false,0,0);
const u=k=>g.getUniformLocation(p,k),U={};for(const k of['t','seed','kind','ring','ecl','dim','px','ca','cb','L'])U[k]=u(k);
return{c,draw(b,n,t,ecl,L){g.viewport(0,0,n,n);g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);g.uniform1f(U.t,t);g.uniform1f(U.seed,b.s);g.uniform1f(U.kind,b.k);g.uniform1f(U.ring,b.ring||0);g.uniform1f(U.ecl,ecl);g.uniform1f(U.dim,0);g.uniform1f(U.px,2.4/n);g.uniform3fv(U.ca,b.a);g.uniform3fv(U.cb,b.b);g.uniform2fv(U.L,L);g.drawArrays(g.TRIANGLES,0,3)}}})();
const live={};for(const k in BOTS)live[k]={spin:Math.random()*6,v:.12,ecl:state[k]==='wait'?1:0,m:moons[k]};
let last=performance.now(),acc=0;
function tick(now){requestAnimationFrame(tick);const dt=Math.min(.05,(now-last)/1000);last=now;acc+=dt;if(acc<1/40)return;const d=acc;acc=0;
 for(const k in live){const l=live[k],s=state[k],e=s==='wait'?1:0;l.v+=((s==='work'?.75:.12)-l.v)*d*2;l.ecl+=(e-l.ecl)*Math.min(1,d*3);if(!still.matches)l.spin+=l.v*d;l.m+=(moons[k]-l.m)*Math.min(1,d*3)}
 if(!Sky)return;const dpr=Math.min(2,devicePixelRatio||1);
 for(const c of document.querySelectorAll('canvas.pl')){const k=c.dataset.b,b=BOTS[k];if(!b||!c.offsetParent)continue;const z=+c.dataset.z,n=Math.min(256,Math.round(z*dpr));if(c.width!==n){c.width=c.height=n;c.style.width=c.style.height=z+'px'}
  const l=live[k],x=c.getContext('2d');x.clearRect(0,0,n,n);const lx=c.dataset.lx?[+c.dataset.lx,+c.dataset.ly]:[-.62,.55];Sky.draw(b,n,l.spin,l.ecl,lx);
  const big=z>=40,mo=[];if(big&&l.m>.05)for(let i=0;i<Math.ceil(l.m);i++){const a=l.spin*1.5+i*6.283/Math.max(1,Math.round(l.m)),R=n*(b.ring?.47:.43);mo.push([n/2+Math.cos(a)*R,n/2+Math.sin(a)*R*.36,Math.sin(a),Math.min(1,l.m-i)])}
  const dot=m=>{x.globalAlpha=m[3];x.fillStyle=m[2]>0?'#f3f5f7':'#8a929b';x.beginPath();x.arc(m[0],m[1],n*(.026+.009*m[2]),0,7);x.fill();x.globalAlpha=1};
  mo.filter(m=>m[2]<=0).forEach(dot);x.drawImage(Sky.c,0,256-n,n,n,0,0,n,n);mo.filter(m=>m[2]>0).forEach(dot)}
 skyFrame(now)}
const pl=(b,z,x='')=>`<canvas class="pl" data-b="${b}" data-z="${z}" width="${z}" height="${z}" style="width:${z}px;height:${z}px" aria-hidden="true" ${x}></canvas>`;
// The home sky: stars, the galaxy's band, you in the middle, one orbit per bot.
const orbit={research:[.23,.30,2.5],general:[.33,.55,5.45],operator:[.40,.72,.42],builder:[.43,.92,3.35]};let stars=null,skyT=0;
function skyFrame(now){const s=document.querySelector('.sky');if(!s)return;const c=s.querySelector('.st'),dpr=Math.min(2,devicePixelRatio||1),W=s.clientWidth,H=s.clientHeight;if(!W)return;if(c.width!==Math.round(W*dpr)||c.height!==Math.round(H*dpr)||!stars){c.width=W*dpr;c.height=H*dpr;let r=9;const rnd=()=>(r=(r*16807)%2147483647)/2147483647;stars=[];for(let i=0;i<1500;i++){const a=rnd()*2-1,off=(rnd()+rnd()+rnd()-1.5)*.34;const band=i<1240;const x=band?.5+a*.62:rnd(),y=band?.5-a*.42+off:rnd();stars.push([x,y,band?.35+rnd()*.6:.5+rnd()*.7,rnd()*6.28,band?.22+rnd()*.5:.25+rnd()*.5,rnd()])}}
 const x=c.getContext('2d');x.setTransform(dpr,0,0,dpr,0,0);x.clearRect(0,0,W,H);if(!still.matches)skyT+=.025;const cx=W/2,cy=H*.5;
 for(const q of stars){const tw=still.matches?1:.75+.25*Math.sin(skyT*1.4+q[3]);x.globalAlpha=q[4]*tw;x.fillStyle=q[5]>.86?'#ffdf9e':q[5]>.74?'#a9cdff':'#e6eaee';x.beginPath();x.arc(q[0]*W,q[1]*H,q[2],0,7);x.fill()}x.globalAlpha=1;const hz=x.createLinearGradient(W*.32,H*.02,W*.68,H*.98);hz.addColorStop(0,'#aebbd000');hz.addColorStop(.5,'#aebbd012');hz.addColorStop(1,'#aebbd000');x.fillStyle=hz;x.fillRect(0,0,W,H);
 const RX=Math.min(W*(W<700?.86:1.02),1120),RY=H*.86;for(const k in orbit){const o=orbit[k];x.strokeStyle='#ffffff14';x.lineWidth=1;x.beginPath();x.ellipse(cx,cy,RX*o[0],RY*o[1]*.5,-.09,0,7);x.stroke()}
 const pu=still.matches?1:1+.03*Math.sin(skyT*1.1),g=x.createRadialGradient(cx,cy,0,cx,cy,74*pu);g.addColorStop(0,'#fffdf4');g.addColorStop(.13,'#fff3cf');g.addColorStop(.2,'#ffcf5c88');g.addColorStop(.45,'#ffb53a22');g.addColorStop(1,'#ffb53a00');x.fillStyle=g;x.fillRect(cx-80,cy-80,160,160);
 for(const k in orbit){const o=orbit[k],a=o[2]+(still.matches?0:skyT*.012/(o[0]*2)),ex=Math.cos(a)*RX*o[0],ey=Math.sin(a)*RY*o[1]*.5,ca=Math.cos(-.09),sa=Math.sin(-.09),px=ex*ca-ey*sa,py=ex*sa+ey*ca,e=s.querySelector(`[data-o="${k}"]`);if(!e)continue;e.style.left=cx+px+'px';e.style.top=cy+py+16+'px';const cv=e.querySelector('canvas'),m=Math.hypot(px,py)||1;cv.dataset.lx=-px/m;cv.dataset.ly=py/m}}
