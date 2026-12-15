/* Post-processing shaders: black-hole gravitational lensing + accretion disk, final grade, warp streaks. */
window.POST = {};

POST.fsVS = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`;

/* Null geodesics around a Schwarzschild black hole (rs = 1 world unit), integrated per pixel.
   Rays that hit the disk plane pick up emission with Doppler beaming; escaping rays sample the already-rendered galaxy. */
POST.lensFS = `
uniform sampler2D tScene; uniform vec3 uBH; uniform vec3 uN; uniform vec2 uTan; uniform float uTime; uniform float uOn;
varying vec2 vUv;
${window.GLSL.noise}
vec3 bbColor(float t){
  vec3 c=mix(vec3(0.85,0.10,0.02),vec3(1.0,0.50,0.14),smoothstep(0.0,0.55,t));
  c=mix(c,vec3(1.0,0.86,0.62),smoothstep(0.45,1.05,t));
  c=mix(c,vec3(0.80,0.88,1.0),smoothstep(1.15,2.0,t));
  return c;
}
vec2 mirror(vec2 uv){ vec2 m=mod(uv,2.0); return 1.0-abs(1.0-m); }
void main(){
  vec4 base=texture2D(tScene,vUv);
  if(uOn<0.5){ gl_FragColor=base; return; }
  vec2 ndc=vUv*2.0-1.0;
  vec3 dir=normalize(vec3(ndc.x*uTan.x,ndc.y*uTan.y,-1.0));
  float tc=dot(uBH,dir);
  vec3 qv=dir*tc-uBH;
  float b=length(qv);
  if(tc<=0.0 || b>90.0){ gl_FragColor=base; return; }
  const float RIN=3.0; const float ROUT=15.0;
  vec3 pos=-uBH; vec3 vel=dir;
  vec3 hv=cross(pos,vel); float h2=dot(hv,hv);
  float R0=length(pos);
  float rmax=max(R0*1.15,70.0);
  vec3 e1=normalize(cross(uN,abs(uN.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0)));
  vec3 e2=cross(uN,e1);
  vec3 col=vec3(0.0); float trans=1.0; float minr=1e9; bool hit=false;
  float prevd=dot(pos,uN); vec3 prev=pos;
  for(int i=0;i<170;i++){
    float r2=dot(pos,pos); float r=sqrt(r2);
    minr=min(minr,r);
    if(r<1.0){ hit=true; break; }
    float dt=max(0.05*r,0.03);
    vec3 acc=-1.5*h2*pos/(r2*r2*r);
    vel+=acc*dt;
    prev=pos; pos+=vel*dt;
    float d1=dot(pos,uN);
    if(prevd*d1<0.0){
      float tt=prevd/(prevd-d1); vec3 cp=mix(prev,pos,tt); float rr=length(cp);
      if(rr>RIN && rr<ROUT){
        float x=dot(cp,e1), y=dot(cp,e2);
        float om=2.2/(rr*sqrt(rr)); float ang=uTime*om; float cA=cos(ang), sA=sin(ang);
        vec2 xy=vec2(cA*x-sA*y,sA*x+cA*y);
        float n1=fbm(vec3(xy*0.85,rr*0.2));
        float n2=fbm3(vec3(xy*2.6,3.0));
        float ringsM=0.72+0.28*sin(rr*6.5+n1*5.0);
        float dens=clamp((0.30+n1*0.95+n2*0.55)*ringsM,0.0,1.5);
        float temp=pow(RIN/rr,0.75);
        float edge=smoothstep(RIN,RIN+0.6,rr)*(1.0-smoothstep(ROUT-4.0,ROUT,rr));
        vec3 vd=normalize(cross(uN,cp)); float beta=sqrt(0.5/rr);
        vec3 toCam=-normalize(vel);
        float gam=1.0/sqrt(1.0-beta*beta);
        float Dp=1.0/(gam*(1.0-beta*dot(vd,toCam)));
        float inten=pow(temp,2.0)*2.3*pow(Dp,2.6)*dens*edge;
        vec3 c0=bbColor(temp*Dp*1.05);
        col+=trans*c0*inten;
        trans*=1.0-clamp(dens*edge*0.8,0.0,0.96);
      }
    }
    prevd=d1;
    if(r>rmax && dot(pos,vel)>0.0) break;
  }
  vec3 bg=vec3(0.0);
  if(!hit){
    vec3 ev=normalize(vel);
    vec2 uv;
    if(ev.z<-0.03){ uv=vec2(ev.x/(-ev.z)/uTan.x, ev.y/(-ev.z)/uTan.y)*0.5+0.5; }
    else { uv=vUv; }
    bg=texture2D(tScene,mirror(uv)).rgb;
    bg*=1.0+2.2*exp(-pow((minr-1.5)*3.0,2.0));
  } else { trans=0.0; }
  vec3 outc=col+trans*bg;
  float w=1.0-smoothstep(55.0,90.0,b);
  gl_FragColor=vec4(mix(base.rgb,outc,w),1.0);
}`;

POST.finalFS = `
uniform sampler2D tDiffuse; uniform float uWarp; uniform float uTime; uniform vec2 uRes; uniform float uFade;
varying vec2 vUv;
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
void main(){
  vec2 c=vUv-0.5; float r=length(c);
  vec3 acc=vec3(0.0);
  float k=uWarp*0.07;
  for(int i=0;i<8;i++){ float f=float(i)/7.0; acc+=texture2D(tDiffuse,vUv-c*k*f).rgb; }
  vec3 col=acc/8.0;
  float ca=uWarp*0.006+r*0.0002;
  col.r=mix(col.r,texture2D(tDiffuse,vUv-c*ca*2.0).r,1.0);
  col.b=mix(col.b,texture2D(tDiffuse,vUv+c*ca*2.0).b,1.0);
  col*=1.0-smoothstep(0.42,1.0,r*1.35)*0.5;
  col+=(hash12(vUv*uRes+fract(uTime)*91.7)-0.5)*0.010;
  col*=uFade;
  gl_FragColor=vec4(max(col,0.0),1.0);
}`;

/* Warp streaks: radial lines flowing past the camera. Lives in view space (child of the camera). */
POST.makeWarp = function(THREE){
  const N = 1800; const pos = new Float32Array(N * 2 * 3); const seed = new Float32Array(N * 2 * 4);
  for (let i = 0; i < N; i++){
    const a = Math.random() * Math.PI * 2, rad = Math.pow(Math.random(), 0.7), ph = Math.random(), sp = 0.6 + Math.random() * 0.8;
    for (let e = 0; e < 2; e++){
      const o = i * 2 + e; seed[o * 4] = a; seed[o * 4 + 1] = rad; seed[o * 4 + 2] = ph; seed[o * 4 + 3] = e + sp * 0.01;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: { uW: { value: 0 }, uOff: { value: 0 }, uK: { value: 1 } },
    vertexShader: `attribute vec4 aS; uniform float uW; uniform float uOff; uniform float uK; varying float vA;
      void main(){
        float end=step(0.5,aS.w);
        float depth=fract(aS.z-uOff*(0.6+fract(aS.w)*80.0));
        float d=mix(3.0,150.0,depth);
        float R=mix(1.5,70.0,aS.y*aS.y);
        float len=uW*(6.0+40.0*depth);
        float z=-(d-end*len); z=min(z,-1.2);
        vec3 p=vec3(cos(aS.x)*R,sin(aS.x)*R,z)*uK;
        vA=uW*(1.0-depth)*(0.35+0.65*end)*smoothstep(0.0,0.08,depth);
        gl_Position=projectionMatrix*vec4(p,1.0);
      }`,
    fragmentShader: `varying float vA; void main(){ gl_FragColor=vec4(vec3(0.62,0.78,1.0)*vA*1.6,1.0); }`,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const lines = new THREE.LineSegments(g, m); lines.frustumCulled = false; lines.renderOrder = 1000;
  return lines;
};
