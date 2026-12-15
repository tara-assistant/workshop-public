/* Shared GLSL chunks. Everything visual in this project is generated in code. */
window.GLSL = {};

GLSL.noise = `
float hash13(vec3 p3){ p3 = fract(p3*.1031); p3 += dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
vec3 hash33(vec3 p3){ p3 = fract(p3*vec3(.1031,.1030,.0973)); p3 += dot(p3,p3.yxz+33.33); return fract((p3.xxy+p3.yxx)*p3.zyx); }
float gnoise(vec3 p){
  vec3 i=floor(p), f=fract(p);
  vec3 u=f*f*f*(f*(f*6.0-15.0)+10.0);
  float a=dot(hash33(i)*2.0-1.0, f);
  float b=dot(hash33(i+vec3(1,0,0))*2.0-1.0, f-vec3(1,0,0));
  float c=dot(hash33(i+vec3(0,1,0))*2.0-1.0, f-vec3(0,1,0));
  float d=dot(hash33(i+vec3(1,1,0))*2.0-1.0, f-vec3(1,1,0));
  float e=dot(hash33(i+vec3(0,0,1))*2.0-1.0, f-vec3(0,0,1));
  float g=dot(hash33(i+vec3(1,0,1))*2.0-1.0, f-vec3(1,0,1));
  float h=dot(hash33(i+vec3(0,1,1))*2.0-1.0, f-vec3(0,1,1));
  float k=dot(hash33(i+vec3(1,1,1))*2.0-1.0, f-vec3(1,1,1));
  return mix(mix(mix(a,b,u.x),mix(c,d,u.x),u.y), mix(mix(e,g,u.x),mix(h,k,u.x),u.y), u.z);
}
float fbm(vec3 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){ s+=a*gnoise(p); p=p*2.02+vec3(5.2,1.3,8.1); a*=0.5; } return clamp(0.5+s*1.15,0.0,1.0); }
float fbm3(vec3 p){ float s=0.0,a=0.5; for(int i=0;i<3;i++){ s+=a*gnoise(p); p=p*2.03+vec3(5.2,1.3,8.1); a*=0.5; } return clamp(0.5+s*1.3,0.0,1.0); }
`;

/* Procedural impact craters: negative bowls, raised rims. q is a point scaled by crater frequency. */
GLSL.craters = `
float craterLayer(vec3 q, float amt){
  vec3 i=floor(q), f=fract(q);
  float h=0.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec3 g=vec3(float(x),float(y),float(z));
    vec3 o=hash33(i+g);
    if(o.x>amt) continue;
    vec3 c=vec3(fract(o.y*7.31+o.z*3.17), fract(o.z*5.71+o.y*2.13), fract(o.x*91.7+o.y*11.3));
    vec3 d=g+c-f;
    float rad=0.16+0.30*fract(o.y*13.1+o.z*7.7);
    float t=length(d)/rad;
    if(t>1.7) continue;
    float bowl = t<1.0 ? (t*t-1.0)*0.85 : 0.0;
    float rim = exp(-pow((t-1.04)*5.5,2.0))*0.55;
    h += bowl + rim;
  }
  return h;
}
`;

/* Screen-space bump mapping from any procedural height (Mikkelsen). k is displacement in world units per unit height. */
GLSL.bump = `
vec3 bumpN(vec3 N, vec3 vpos, float h, float k){
  vec3 dpx=dFdx(vpos), dpy=dFdy(vpos);
  float dhx=dFdx(h), dhy=dFdy(h);
  vec3 r1=cross(dpy,N), r2=cross(N,dpx);
  float det=dot(dpx,r1);
  vec3 grad=sign(det)*(dhx*r1+dhy*r2);
  return normalize(abs(det)*N - k*grad);
}
`;

GLSL.ring = `
float ringDensity(float x){
  float d=0.0;
  d += smoothstep(0.0,0.06,x)*(1.0-smoothstep(0.25,0.29,x))*0.28;
  d += smoothstep(0.27,0.31,x)*(1.0-smoothstep(0.66,0.69,x))*0.95;
  d += smoothstep(0.765,0.79,x)*(1.0-smoothstep(0.97,1.0,x))*0.72;
  d *= 1.0-0.92*(smoothstep(0.915,0.92,x)*(1.0-smoothstep(0.93,0.935,x)));
  float rip = 0.62+0.38*(0.5+0.5*sin(x*430.0))*(0.5+0.5*sin(x*93.0+1.0));
  float n = hash13(vec3(floor(x*700.0),1.0,2.0));
  d *= 0.62*rip+0.38*(0.5+n);
  d *= 0.75+0.5*smoothstep(0.30,0.55,x);
  return clamp(d,0.0,1.0);
}
`;

/* ---------- planets ---------- */
GLSL.planetVS = `
varying vec3 vObj; varying vec3 vN; varying vec3 vV; varying vec3 vC;
void main(){
  vObj = position;
  vN = normalMatrix*normal;
  vec4 mv = modelViewMatrix*vec4(position,1.0);
  vV = mv.xyz;
  vC = (modelViewMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
  gl_Position = projectionMatrix*mv;
}`;

GLSL.planetFS = (surf) => `
uniform vec3 uSun; uniform float uSunI; uniform float uBump; uniform float uTime;
uniform vec3 uAtm; uniform float uAtmK; uniform float uWrap; uniform float uAmb;
uniform vec3 uRingAxis; uniform float uRingIn; uniform float uRingOut;
varying vec3 vObj; varying vec3 vN; varying vec3 vV; varying vec3 vC;
${GLSL.noise}
${GLSL.craters}
${GLSL.bump}
${GLSL.ring}
${surf}
#ifndef HAS_EMISSIVE
vec3 emissive(vec3 p){ return vec3(0.0); }
#endif
void main(){
  vec3 p = normalize(vObj);
  vec3 alb; float hgt=0.0; float spec=0.0;
  surface(p, alb, hgt, spec);
  alb = pow(alb, vec3(2.2));
  vec3 N0 = normalize(vN);
  vec3 N = bumpN(N0, vV, hgt, uBump);
  vec3 L = normalize(uSun - vV);
  vec3 V = normalize(-vV);
  float nd0 = dot(N0,L);
  float ndl = dot(N,L);
  float lit = clamp((ndl+uWrap)/(1.0+uWrap),0.0,1.0);
  float term = smoothstep(-0.05-uWrap*0.6, 0.16, nd0);
  float sh = 1.0;
  #ifdef RING
  {
    vec3 A = normalize(uRingAxis); float la = dot(L,A);
    if(abs(la)>0.02){
      float t = -dot(vV-vC,A)/la;
      if(t>0.0){ vec3 H = vV+L*t; float rr = length(H-vC);
        if(rr>uRingIn && rr<uRingOut){ sh = 1.0-0.88*ringDensity((rr-uRingIn)/(uRingOut-uRingIn)); } }
    }
  }
  #endif
  vec3 col = alb*(uSunI*lit*term*sh + uAmb);
  vec3 H2 = normalize(L+V);
  float sp = pow(max(dot(N,H2),0.0),85.0);
  col += vec3(1.0,0.95,0.85)*spec*sp*uSunI*term*sh*1.2;
  float mu = clamp(dot(N0,V),0.0,1.0);
  col += uAtm*spec*pow(1.0-mu,4.0)*0.5*term*uSunI;
  col += emissive(p)*(1.0-smoothstep(-0.14,0.06,nd0));
  float rim = pow(1.0-mu,3.0);
  float day = smoothstep(-0.30,0.45,nd0);
  col += uAtm*uAtmK*(rim + 0.10*pow(1.0-mu,1.5))*day*uSunI*0.65;
  gl_FragColor = vec4(col,1.0);
}`;

GLSL.surf = {};

/* ----- Earth ----- */
GLSL.cloudFn = `
float cloudD(vec3 p){
  float a=uTime*0.004; p=vec3(p.x*cos(a)-p.z*sin(a),p.y,p.x*sin(a)+p.z*cos(a));
  vec3 q=vec3(p.x*2.4,p.y*3.8,p.z*2.4);
  float w=fbm3(q*1.2+3.0);
  float c=fbm(q*1.5+w*1.6+11.0);
  float lat=abs(p.y);
  float zone=0.5+0.5*cos(lat*7.0+0.4);
  c += (zone-0.5)*0.16 - lat*0.04;
  return smoothstep(0.50,0.70,c);
}`;
GLSL.surf.earth = `
#define HAS_EMISSIVE
${GLSL.cloudFn}
float landH(vec3 p){
  vec3 q=p*1.6+vec3(3.1,1.7,5.3);
  float w=fbm3(q*0.7+7.0);
  return fbm(q+w*1.1);
}
void surface(vec3 p, out vec3 alb, out float hgt, out float spec){
  float h=landH(p); float sea=0.5; float lat=abs(p.y);
  float ice=smoothstep(0.80,0.90,lat+(fbm3(p*6.0)-0.5)*0.2);
  vec3 col; hgt=0.0; spec=0.0;
  if(h<sea){
    float d=clamp((sea-h)/0.2,0.0,1.0);
    col=mix(vec3(0.07,0.36,0.58), vec3(0.01,0.06,0.25), pow(d,0.55));
    col=mix(col, vec3(0.86,0.93,1.0), ice*0.92);
    spec=1.0-ice;
  } else {
    float e=(h-sea)/0.35;
    float dry=fbm(p*3.0+vec3(9.0,2.0,4.0));
    float desert=smoothstep(0.46,0.62,dry)*smoothstep(0.85,0.35,lat);
    vec3 grass=mix(vec3(0.09,0.26,0.05), vec3(0.24,0.40,0.10), fbm3(p*14.0));
    col=mix(grass, vec3(0.66,0.52,0.30), desert);
    col=mix(col, vec3(0.34,0.30,0.26), smoothstep(0.30,0.65,e));
    col=mix(col, vec3(0.96), smoothstep(0.75,1.0,e));
    col=mix(col, vec3(0.95,0.97,1.0), ice);
    col=mix(vec3(0.72,0.66,0.46), col, smoothstep(0.0,0.012,h-sea));
    hgt=e*0.9;
  }
  float cl=cloudD(p);
  col*=1.0-0.45*cl;
  alb=col;
}
vec3 emissive(vec3 p){
  float h=landH(p); if(h<0.505) return vec3(0.0);
  float lat=abs(p.y);
  float pop=smoothstep(0.50,0.70,fbm(p*4.5+2.0));
  float sp=smoothstep(0.52,0.78,fbm(p*55.0));
  float cl=cloudD(p);
  return vec3(1.0,0.68,0.32)*pop*sp*2.3*(1.0-smoothstep(0.72,0.86,lat))*(1.0-cl*0.85);
}`;

/* ----- Venus ----- */
GLSL.surf.venus = `
void surface(vec3 p, out vec3 alb, out float hgt, out float spec){
  vec3 q=p*vec3(2.0,3.0,2.0); float a=uTime*0.01;
  vec3 w=vec3(fbm3(q+vec3(a,0.0,0.0)), fbm3(q+5.2+vec3(0.0,a,0.0)), fbm3(q+9.7));
  float c=fbm(q*1.7+w*2.4);
  float streak=fbm(vec3(p.x*1.4,p.y*7.0,p.z*1.4)+w*1.2);
  vec3 col=mix(vec3(0.86,0.64,0.32), vec3(0.98,0.88,0.60), c);
  col=mix(col, vec3(0.60,0.40,0.20), smoothstep(0.55,0.82,streak)*0.5);
  col=mix(col, vec3(1.0,0.96,0.82), smoothstep(0.7,0.9,c)*0.4);
  alb=col; hgt=0.0; spec=0.0;
}`;

/* ----- Mars ----- */
GLSL.surf.mars = `
void surface(vec3 p, out vec3 alb, out float hgt, out float spec){
  float lat=abs(p.y); float lon=atan(p.z,p.x);
  float n1=fbm(p*2.0+1.0); float n2=fbm(p*5.0+vec3(3.0,1.0,7.0)); float n3=fbm3(p*20.0);
  vec3 rust=vec3(0.66,0.29,0.13); vec3 dust=vec3(0.86,0.58,0.34); vec3 dark=vec3(0.27,0.14,0.10);
  vec3 col=mix(rust,dust,smoothstep(0.38,0.72,n1));
  float maria=smoothstep(0.50,0.62,fbm(p*2.6+vec3(7.0,3.0,1.0)))*smoothstep(0.95,0.35,lat);
  col=mix(col,dark,maria*0.8);
  col*=0.82+0.32*n3;
  float vm=exp(-pow((p.y+0.10+0.025*sin(lon*13.0))*30.0,2.0))*smoothstep(-1.5,-1.25,lon)*(1.0-smoothstep(-0.55,-0.3,lon));
  col=mix(col,vec3(0.22,0.10,0.07),vm*0.85);
  float cap=smoothstep(0.86,0.90,lat+(n2-0.5)*0.12);
  col=mix(col,vec3(0.96,0.96,0.98),cap);
  hgt=(n2*0.5+n3*0.3)+craterLayer(p*6.0,0.22)*0.35 - vm*0.8;
  alb=col; spec=0.0;
}`;

/* ----- generic rocky bodies (Mercury, Moon, Io, Europa...) ----- */
GLSL.surf.rocky = `
uniform vec3 uColA; uniform vec3 uColB; uniform float uCr; uniform float uMaria; uniform float uCrack; uniform float uSpots; uniform float uPole;
void surface(vec3 p, out vec3 alb, out float hgt, out float spec){
  float pxw=length(fwidth(p));
  float n=fbm(p*3.0+vec3(2.0,5.0,1.0)); float f=fbm3(p*16.0);
  vec3 col=mix(uColA,uColB,smoothstep(0.35,0.7,n));
  float h=0.0;
  if(uCr>0.001){
    float c1=craterLayer(p*3.5,uCr);
    float c2=craterLayer(p*9.0+4.0,uCr)*(1.0-smoothstep(0.35,0.9,9.0*pxw));
    float c3=craterLayer(p*22.0+9.0,uCr)*(1.0-smoothstep(0.30,0.75,22.0*pxw));
    h=c1+0.7*c2+0.45*c3;
    col*=1.0+0.28*clamp(h,-1.0,1.0);
  }
  col*=0.86+0.28*f;
  float m=smoothstep(0.50,0.60,fbm(p*1.6+vec3(4.0,9.0,2.0)))*uMaria;
  col=mix(col,col*vec3(0.40,0.42,0.47),m);
  float hb=h;
  if(uCrack>0.0){
    float c1=abs(gnoise(p*6.0)); float c2=abs(gnoise(p*11.0+3.0)); float c3=abs(gnoise(p*17.0+8.0));
    float cr=1.0-smoothstep(0.0,0.045,min(min(c1,c2),c3));
    col=mix(col,vec3(0.50,0.28,0.17),cr*0.85*uCrack*(1.0-smoothstep(0.12,0.45,17.0*pxw)));
    float pt=smoothstep(0.55,0.75,fbm(p*7.0+1.0));
    col=mix(col,vec3(0.62,0.45,0.32),pt*0.30*uCrack);
    hb*=0.2;
  }
  if(uSpots>0.0){
    float s1=smoothstep(0.60,0.68,fbm(p*8.0+2.0));
    float s2=smoothstep(0.50,0.64,fbm(p*5.0+11.0));
    col=mix(col,vec3(0.78,0.52,0.14),s2*0.55);
    col=mix(col,vec3(0.16,0.05,0.03),s1);
    float s3=smoothstep(0.72,0.80,fbm(p*14.0+5.0));
    col=mix(col,vec3(0.95,0.95,0.75),s3*0.6);
    hb*=0.15;
  }
  if(uPole>0.0){ col=mix(col,vec3(0.92,0.85,0.82),smoothstep(0.55,0.8,-p.y+0.3*fbm3(p*5.0))*uPole); }
  hgt=hb; spec=0.0; alb=col;
}`;

/* ----- gas and ice giants ----- */
GLSL.surf.gas = `
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
uniform float uBandF; uniform float uTurb; uniform float uGRS; uniform float uDS; uniform float uHaze; uniform float uPoleTint;
void surface(vec3 p, out vec3 alb, out float hgt, out float spec){
  float lat=asin(clamp(p.y,-1.0,1.0)); float lon=atan(p.z,p.x);
  vec2 cs=vec2(cos(lon),sin(lon));
  float t=uTime*0.02;
  float w1=fbm3(vec3(cs*1.4, lat*8.0)+vec3(t,0.0,0.0));
  float w2=fbm(vec3(cs*3.2, lat*17.0)+5.0+vec3(0.0,t,0.0));
  float warp=(w1-0.5)*uTurb+(w2-0.5)*uTurb*0.55;
  // Great Red Spot / dark spot geometry
  float lat0=-0.40; float lon0=0.9;
  float dl=atan(sin(lon-lon0),cos(lon-lon0));
  vec2 su=vec2(dl*cos(lat)/0.27,(lat-lat0)/0.13);
  float e=length(su);
  warp += sign(lat-lat0)*exp(-e*e*0.7)*1.1*(uGRS+uDS);
  float bc=lat*uBandF+warp;
  float b1=0.5+0.5*sin(bc);
  float b2=0.5+0.5*sin(bc*2.7+1.3+w2*2.2);
  float bandV=mix(b1,b2,0.32);
  float fine=fbm(vec3(cs*5.0,lat*55.0)+3.0);
  vec3 col=mix(uC0,uC1,smoothstep(0.28,0.72,bandV));
  col=mix(col,uC2,smoothstep(0.55,0.95,b2)*0.55);
  col=mix(col,uC3,smoothstep(0.62,0.9,w2)*uHaze);
  col*=0.9+0.2*fine;
  col=mix(col,col*vec3(0.9,1.0,1.05)+uC3*0.05,smoothstep(0.9,1.45,abs(lat))*uPoleTint);
  if(uGRS>0.5){
    float ang=e*2.4;
    vec2 ru=vec2(su.x*cos(ang)-su.y*sin(ang), su.x*sin(ang)+su.y*cos(ang));
    float sw=fbm3(vec3(ru*2.2,4.0));
    vec3 spot=mix(vec3(0.70,0.24,0.14),vec3(0.88,0.50,0.34),sw);
    spot=mix(spot,vec3(0.55,0.17,0.10),smoothstep(0.55,0.2,e)*0.6);
    float collar=smoothstep(1.55,1.05,e)*smoothstep(0.9,1.1,e);
    col=mix(col,vec3(0.96,0.90,0.80),collar*0.55);
    col=mix(col,spot,smoothstep(1.02,0.82,e));
  }
  if(uDS>0.5){
    vec2 su2=vec2(dl*cos(lat)/0.30,(lat-lat0)/0.16);
    float e2=length(su2);
    col=mix(col,vec3(0.03,0.07,0.28),smoothstep(1.0,0.5,e2)*0.9);
    float st=smoothstep(0.62,0.80,fbm(vec3(cs*7.0+vec2(lon0),lat*30.0)+8.0));
    col=mix(col,vec3(0.85,0.92,1.0),st*smoothstep(1.8,1.0,e2)*0.8);
    float st2=smoothstep(0.70,0.85,fbm(vec3(cs*4.0,lat*40.0)+2.0))*smoothstep(0.1,0.5,abs(lat))*0.5;
    col=mix(col,vec3(0.8,0.9,1.0),st2);
  }
  alb=col; hgt=0.0; spec=0.0;
}`;

/* ---------- atmosphere shell (outside the limb) ---------- */
GLSL.atmVS = `
varying vec3 vV; varying vec3 vC;
void main(){
  vec4 mv = modelViewMatrix*vec4(position,1.0);
  vV = mv.xyz; vC = (modelViewMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
  gl_Position = projectionMatrix*mv;
}`;
GLSL.atmFS = `
uniform vec3 uSun; uniform vec3 uColor; uniform float uK; uniform float uRp; uniform float uRs; uniform float uFall; uniform float uSunI;
varying vec3 vV; varying vec3 vC;
void main(){
  vec3 dir=normalize(vV);
  float t=max(dot(vC,dir),0.0);
  vec3 q=dir*t;
  float h=length(q-vC);
  float x=clamp((h-uRp)/(uRs-uRp),0.0,1.0);
  float g=pow(1.0-x,uFall);
  vec3 nc=normalize(q-vC);
  vec3 L=normalize(uSun-vC);
  float lit=smoothstep(-0.35,0.5,dot(nc,L));
  float twi=exp(-pow(dot(nc,L)*3.0,2.0));
  vec3 col=uColor*g*uK*lit*uSunI*0.65 + vec3(1.0,0.45,0.2)*twi*g*uK*0.25*uSunI;
  gl_FragColor=vec4(col,1.0);
}`;

/* ---------- clouds shell (Earth) ---------- */
GLSL.cloudFS = `
uniform vec3 uSun; uniform float uSunI; uniform float uTime;
varying vec3 vObj; varying vec3 vN; varying vec3 vV; varying vec3 vC;
${GLSL.noise}
${GLSL.cloudFn}
void main(){
  vec3 p=normalize(vObj);
  float c=cloudD(p);
  vec3 N=normalize(vN); vec3 L=normalize(uSun-vV);
  float nd=dot(N,L);
  float lit=smoothstep(-0.08,0.5,nd);
  vec3 warm=mix(vec3(1.0,0.55,0.35),vec3(1.0),smoothstep(0.0,0.35,nd));
  vec3 col=warm*(uSunI*lit*0.92+0.006);
  float shade=0.78+0.22*fbm3(p*25.0);
  gl_FragColor=vec4(col*shade,c*0.93);
}`;

/* ---------- Saturn / Uranus rings ---------- */
GLSL.ringVS = `
varying vec3 vV; varying vec3 vC; varying float vRad;
void main(){
  vRad = length(position.xy);
  vec4 mv = modelViewMatrix*vec4(position,1.0);
  vV = mv.xyz; vC = (modelViewMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
  gl_Position = projectionMatrix*mv;
}`;
GLSL.ringFS = `
uniform vec3 uSun; uniform vec3 uAxis; uniform float uIn; uniform float uOut; uniform float uRp; uniform float uSunI; uniform float uThin;
varying vec3 vV; varying vec3 vC; varying float vRad;
${GLSL.noise}
${GLSL.ring}
void main(){
  float x=(vRad-uIn)/(uOut-uIn);
  float dens; vec3 base;
  if(uThin>0.5){
    dens=0.0;
    dens=max(dens,exp(-pow((x-0.10)*55.0,2.0))*0.35);
    dens=max(dens,exp(-pow((x-0.28)*60.0,2.0))*0.30);
    dens=max(dens,exp(-pow((x-0.55)*70.0,2.0))*0.35);
    dens=max(dens,exp(-pow((x-0.92)*90.0,2.0))*0.75);
    base=vec3(0.45,0.55,0.58);
  } else {
    dens=ringDensity(x);
    float v=fbm3(vec3(x*14.0,1.0,3.0));
    base=mix(vec3(0.58,0.48,0.37),vec3(0.90,0.80,0.64),smoothstep(0.2,0.8,v*0.7+x*0.3));
    base=mix(base,vec3(0.78,0.66,0.52),smoothstep(0.27,0.35,x)*0.3);
  }
  base=pow(base,vec3(2.2));
  vec3 L=normalize(uSun-vV); vec3 V=normalize(-vV); vec3 A=normalize(uAxis);
  float ndl=dot(A,L), ndv=dot(A,V);
  float lit=(ndl*ndv>0.0)?1.0:(0.18+0.5*(1.0-dens));
  vec3 oc=vV-vC; float b=dot(oc,L); float dmin=sqrt(max(dot(oc,oc)-b*b,0.0));
  float sh=1.0; if(b<0.0) sh=smoothstep(uRp*0.985,uRp*1.015,dmin);
  vec3 col=base*(uSunI*lit*sh+0.012);
  float a=dens*(uThin>0.5?1.0:0.94);
  if(a<0.004) discard;
  gl_FragColor=vec4(col,a);
}`;

/* ---------- the Sun ---------- */
GLSL.sunFS = `
uniform float uTime;
varying vec3 vObj; varying vec3 vN; varying vec3 vV; varying vec3 vC;
${GLSL.noise}
vec2 cellular(vec3 p, float t){
  vec3 i=floor(p), f=fract(p); float d1=8.0, d2=8.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec3 g=vec3(float(x),float(y),float(z));
    vec3 o=hash33(i+g);
    o=0.5+0.5*sin(t*(0.4+o)+6.2831*o);
    vec3 r=g+o-f; float d=dot(r,r);
    if(d<d1){ d2=d1; d1=d; } else if(d<d2){ d2=d; }
  }
  return sqrt(vec2(d1,d2));
}
void main(){
  vec3 p=normalize(vObj);
  float t=uTime*0.22;
  vec2 c1=cellular(p*11.0, t);
  vec2 c2=cellular(p*34.0+3.0, t*1.7);
  float g1=smoothstep(0.0,0.55,c1.y-c1.x);
  float g2=smoothstep(0.0,0.45,c2.y-c2.x);
  float turb=fbm(p*5.0+vec3(0.0,t*0.15,0.0));
  float gran=0.45*g1+0.30*g2+0.45*turb;
  vec3 hot=vec3(1.0,0.80,0.42); vec3 cool=vec3(0.92,0.30,0.04);
  vec3 col=mix(cool,hot,clamp(gran*1.15,0.0,1.0));
  float lat=abs(p.y);
  float sp=smoothstep(0.64,0.74,fbm(p*3.2+vec3(t*0.03,0.0,0.0)))*smoothstep(0.08,0.3,lat)*(1.0-smoothstep(0.55,0.75,lat));
  col*=1.0-0.82*sp;
  float fac=smoothstep(0.7,0.8,fbm(p*9.0+vec3(2.0,t*0.1,1.0)));
  col+=vec3(0.5,0.35,0.15)*fac*0.5;
  vec3 N=normalize(vN); vec3 V=normalize(-vV);
  float mu=clamp(dot(N,V),0.0,1.0);
  col*=mix(0.62,1.0,pow(mu,0.35));
  float rim=pow(1.0-mu,3.2);
  col+=vec3(1.0,0.62,0.25)*rim*0.9;
  gl_FragColor=vec4(col*1.25,1.0);
}`;

GLSL.coronaVS = `
varying vec2 vUv; uniform float uScale;
void main(){
  vUv=position.xy;
  vec4 mv=modelViewMatrix*vec4(0.0,0.0,0.0,1.0);
  mv.xy+=position.xy*uScale;
  gl_Position=projectionMatrix*mv;
}`;
GLSL.coronaFS = `
uniform float uTime; uniform float uSunRq;
varying vec2 vUv;
${GLSL.noise}
void main(){
  float r=length(vUv); float a=atan(vUv.y,vUv.x);
  float rr=r/uSunRq;
  if(rr<0.97){ discard; }
  float fall=exp(-(rr-1.0)*1.55);
  float s1=fbm(vec3(cos(a)*2.2,sin(a)*2.2,uTime*0.05+rr*0.25));
  float s2=fbm(vec3(cos(a*3.0)*3.0,sin(a*3.0)*3.0,uTime*0.08-rr*0.4)+7.0);
  float streak=pow(clamp(s1*1.35-0.18,0.0,1.0),2.2)*(1.0+1.2*s2);
  float corona=fall*(0.30+1.55*streak);
  float inner=exp(-(rr-1.0)*9.0)*1.2;
  float glow=0.20/(rr*rr);
  vec3 col=mix(vec3(1.0,0.80,0.50),vec3(1.0,0.42,0.14),clamp((rr-1.0)*0.28,0.0,1.0));
  float edge=1.0-smoothstep(0.78,1.0,r);
  float v=(corona+inner+glow)*edge;
  gl_FragColor=vec4(col*v*0.55,1.0);
}`;

/* ---------- body markers (dots when a body is sub-pixel) ---------- */
GLSL.markVS = `
attribute float aRadius; attribute vec3 aColor; attribute float aVis; attribute float aSize;
uniform float uPx; varying vec3 vC; varying float vA;
void main(){
  vec4 mv=modelViewMatrix*vec4(position,1.0);
  float d=max(-mv.z,1e-4);
  float rpx=aRadius/d*uPx;
  vA=(1.0-smoothstep(1.2,5.0,rpx))*aVis;
  gl_PointSize=aSize;
  vC=aColor;
  gl_Position=projectionMatrix*mv;
}`;
GLSL.markFS = `
varying vec3 vC; varying float vA;
void main(){
  float d=length(gl_PointCoord-0.5)*2.0;
  float a=exp(-d*d*4.0)*(1.0-smoothstep(0.85,1.0,d));
  gl_FragColor=vec4(vC*a*vA*1.6,1.0);
}`;
