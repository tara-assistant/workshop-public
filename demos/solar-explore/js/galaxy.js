/* The Milky Way (hundreds of thousands of particles), the sky dome, a local starfield and the Sun marker. */
window.buildGalaxy = function(THREE, U){
  const GLSL = window.GLSL, GAL = window.DATA.GAL;
  const V3 = THREE.Vector3;
  const R = GAL.R, D = GAL.D;

  // galaxy plane is tilted ~60 degrees against the ecliptic; Sun sits at local (D,0,0)
  const Rg = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.7, 0, 'YXZ'));
  const sunLocal = new V3(D, 0, 0);
  const G = sunLocal.clone().applyQuaternion(Rg).negate();            // galaxy centre in Sun-frame world coords
  const normal = new V3(0, 1, 0).applyQuaternion(Rg);
  const centerDir = G.clone().normalize();

  let seed = 987654321;
  const rng = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = () => { let u = 0; while (u === 0) u = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()); };

  const STAR_VS = `
    attribute vec3 aColor; attribute float aW; attribute float aA;
    uniform float uPx; uniform float uTime; uniform float uRot; uniform float uMinPx; uniform float uMaxPx; uniform float uGain; uniform float uLocal;
    varying vec3 vC; varying float vA;
    void main(){
      vec3 p=position;
      if(uRot>0.0){ float r=length(p.xz); float om=uRot/(r+250.0); float a=om*uTime; float c=cos(a), s=sin(a); p.xz=vec2(c*p.x-s*p.z, s*p.x+c*p.z); }
      vec4 mv=modelViewMatrix*vec4(p,1.0);
      float d=max(-mv.z,1e-3);
      float px=aW/d*uPx;
      gl_PointSize=clamp(px,uMinPx,uMaxPx);
      float fade=1.0-smoothstep(uMaxPx*0.5,uMaxPx*1.5,px);
      vC=pow(aColor,vec3(2.2)); vA=aA*fade*uGain;
      if(uLocal>0.0){ float dc=length((modelViewMatrix*vec4(0.0,0.0,0.0,1.0)).xyz); vA*=1.0-smoothstep(uLocal,uLocal*5.0,dc); }
      gl_Position=projectionMatrix*mv;
    }`;
  const STAR_FS = `
    varying vec3 vC; varying float vA;
    void main(){ float d=length(gl_PointCoord-0.5)*2.0; float a=max(1.0-d,0.0); a=a*a; gl_FragColor=vec4(vC*vA*a,1.0); }`;
  const DUST_FS = `
    varying vec3 vC; varying float vA;
    void main(){ float d=length(gl_PointCoord-0.5)*2.0; float a=max(1.0-d,0.0); a=a*a; gl_FragColor=vec4(vC,vA*a); }`;

  function starMat(o){
    const dust = !!o.dust;
    const m = new THREE.ShaderMaterial({
      uniforms: { uPx: U.px, uTime: U.time, uRot: { value: o.rot || 0 }, uMinPx: { value: o.minPx === undefined ? 1.2 : o.minPx }, uMaxPx: { value: o.maxPx || 12 }, uGain: { value: o.gain || 1 }, uLocal: { value: o.local || 0 } },
      vertexShader: STAR_VS, fragmentShader: dust ? DUST_FS : STAR_FS, transparent: false, depthTest: false, depthWrite: false,
      blending: dust ? THREE.CustomBlending : THREE.AdditiveBlending
    });
    if (dust){ m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendEquation = THREE.AddEquation; }
    return m;
  }
  function makeBuf(n){ return { n: 0, pos: new Float32Array(n * 3), col: new Float32Array(n * 3), w: new Float32Array(n), a: new Float32Array(n), cap: n }; }
  function push(b, x, y, z, c, w, a){ const i = b.n++; b.pos[i * 3] = x; b.pos[i * 3 + 1] = y; b.pos[i * 3 + 2] = z; b.col[i * 3] = c[0]; b.col[i * 3 + 1] = c[1]; b.col[i * 3 + 2] = c[2]; b.w[i] = w; b.a[i] = a; }
  function toPoints(b, mat, order){
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.pos.subarray(0, b.n * 3), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(b.col.subarray(0, b.n * 3), 3));
    g.setAttribute('aW', new THREE.BufferAttribute(b.w.subarray(0, b.n), 1));
    g.setAttribute('aA', new THREE.BufferAttribute(b.a.subarray(0, b.n), 1));
    const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = order; return p;
  }

  /* ---------- spiral structure ---------- */
  const WIND = 2.75, ARMS = 4, armW = [1.0, 0.62, 1.0, 0.62];
  const armTot = armW.reduce((a, b) => a + b, 0);
  function pickArm(){ let u = rng() * armTot; for (let k = 0; k < ARMS; k++){ u -= armW[k]; if (u <= 0) return k; } return 0; }
  function armAngle(r, k){ return k * Math.PI * 2 / ARMS + WIND * Math.log(1 + r / (0.06 * R)); }
  function diskRadius(scale){ const u = rng(); return -scale * R * Math.log(1 - u * (1 - Math.exp(-1 / scale))); }
  function starColor(rn, arm){
    const u = rng(); let c;
    if (arm && u < 0.5) c = [0.60 + 0.22 * rng(), 0.72 + 0.16 * rng(), 1.0];
    else if (u < 0.78) c = [1.0, 0.90 + 0.08 * rng(), 0.72 + 0.18 * rng()];
    else c = [1.0, 0.62 + 0.18 * rng(), 0.38 + 0.18 * rng()];
    const k = Math.exp(-rn * 4); c[1] *= 1 - 0.1 * k; c[2] *= 1 - 0.3 * k; return c;
  }

  const root = new THREE.Group(); root.name = 'galaxyRoot';

  // --- disk stars
  const stars = makeBuf(470000);
  for (let i = 0; i < 340000; i++){
    const arm = rng() < 0.74;
    const r = Math.max(30, diskRadius(0.30));
    const rn = r / R;
    let th;
    if (arm){ const k = pickArm(); th = armAngle(r, k) + gauss() * (R * (0.030 + 0.050 * rn)) / Math.max(r, 0.09 * R); }
    else th = rng() * Math.PI * 2;
    const hy = R * (0.0035 + 0.022 * Math.exp(-r / (0.11 * R)));
    const y = gauss() * hy;
    const c = starColor(rn, arm);
    const bright = 0.10 + 0.55 * Math.pow(rng(), 3);
    push(stars, r * Math.cos(th), y, r * Math.sin(th), c, 1.4 + 3 * rng(), bright * (arm ? 1.5 : 0.8) * (1.15 - 0.5 * rn));
  }
  // --- bulge
  for (let i = 0; i < 90000; i++){
    const r = 45 + 0.115 * R * Math.pow(rng(), 2.3);
    const u = rng() * 2 - 1, ph = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const c = [1.0, 0.80 + 0.12 * rng(), 0.52 + 0.22 * rng()];
    push(stars, r * s * Math.cos(ph), r * u * 0.62, r * s * Math.sin(ph), c, 1.2 + 1.5 * rng(), 0.03 + 0.22 * Math.pow(rng(), 3));
  }
  // --- nuclear star cluster around the black hole
  for (let i = 0; i < 9000; i++){
    const r = 44 + 190 * Math.pow(rng(), 1.7);
    const u = rng() * 2 - 1, ph = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const c = rng() < 0.55 ? [0.78, 0.88, 1.0] : [1.0, 0.88, 0.66];
    push(stars, r * s * Math.cos(ph), r * u * 0.7, r * s * Math.sin(ph), c, 0.28 + 0.4 * rng(), 0.35 + 0.65 * rng());
  }
  const starPoints = toPoints(stars, starMat({ rot: 6, minPx: 1.15, maxPx: 14, gain: 1 }), -180);
  root.add(starPoints);

  // --- haze: big soft blobs that give the arms their glow
  const haze = makeBuf(16000);
  for (let i = 0; i < 11000; i++){
    const arm = rng() < 0.85; const r = Math.max(400, diskRadius(0.30)); const rn = r / R;
    const th = arm ? armAngle(r, pickArm()) + gauss() * (R * (0.03 + 0.045 * rn)) / Math.max(r, 0.1 * R) : rng() * Math.PI * 2;
    const pink = rng() < 0.18;
    const c = pink ? [1.0, 0.42, 0.68] : [0.36 + 0.2 * rng(), 0.52 + 0.15 * rng(), 1.0];
    push(haze, r * Math.cos(th), gauss() * R * 0.006, r * Math.sin(th), c, 1500 + 2500 * rng(), (pink ? 0.026 : 0.040) * (1.2 - rn));
  }
  for (let i = 0; i < 1800; i++){
    const r = 0.1 * R * Math.pow(rng(), 0.9) + 100; const u = rng() * 2 - 1, ph = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    push(haze, r * s * Math.cos(ph), r * u * 0.55, r * s * Math.sin(ph), [1.0, 0.78 + 0.1 * rng(), 0.5 + 0.2 * rng()], 1800 + 2600 * rng(), 0.028);
  }
  const hazePoints = toPoints(haze, starMat({ rot: 6, minPx: 0, maxPx: 80, gain: 1 }), -175);
  root.add(hazePoints);

  // --- dust lanes
  const dust = makeBuf(26000);
  for (let i = 0; i < 22000; i++){
    const r = Math.max(0.05 * R, diskRadius(0.34)); const rn = r / R;
    const th = armAngle(r, pickArm()) - 0.11 + gauss() * (R * (0.010 + 0.016 * rn)) / Math.max(r, 0.09 * R);
    push(dust, r * Math.cos(th), gauss() * R * (0.0018 + 0.004 * Math.exp(-r / (0.15 * R))), r * Math.sin(th), [0.05, 0.022, 0.012], 800 + 1100 * rng(), 0.10 + 0.14 * rng());
  }
  const dustPoints = toPoints(dust, starMat({ rot: 6, minPx: 0, maxPx: 50, dust: true, gain: 1 }), -160);
  root.add(dustPoints);

  // --- Sun marker at galactic scale
  const smGeo = new THREE.BufferGeometry();
  smGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([D, 0, 0]), 3));
  const sunMarkMat = new THREE.ShaderMaterial({
    uniforms: { uFade: { value: 0 }, uTime: U.time },
    vertexShader: `uniform float uFade; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=34.0; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform float uFade; uniform float uTime; void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float core=exp(-d*d*38.0)*(1.0-smoothstep(0.5,0.9,d)); float halo=exp(-d*d*5.0)*0.25*(1.0-smoothstep(0.6,1.0,d)); float cross=(exp(-abs(q.x)*60.0)*exp(-abs(q.y)*5.0)+exp(-abs(q.y)*60.0)*exp(-abs(q.x)*5.0))*0.35*(1.0-smoothstep(0.7,1.0,d)); float ring=exp(-pow((d-0.82)*14.0,2.0))*0.22; vec3 c=vec3(1.0,0.86,0.55); gl_FragColor=vec4(c*(core*3.0+halo+cross+ring)*uFade,1.0); }`,
    transparent: false, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const sunMarker = new THREE.Points(smGeo, sunMarkMat); sunMarker.frustumCulled = false; sunMarker.renderOrder = -150;
  root.add(sunMarker);

  root.quaternion.copy(Rg);

  /* ---------- local starfield (parallax while flying through the Solar System) ---------- */
  const loc = makeBuf(10000);
  for (let i = 0; i < 9000; i++){
    const r = 450 + 5200 * Math.pow(rng(), 0.85);
    const u = rng() * 2 - 1, ph = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const t = rng(); const c = t < 0.35 ? [0.7, 0.8, 1.0] : t < 0.75 ? [1.0, 0.95, 0.85] : [1.0, 0.72, 0.5];
    push(loc, r * s * Math.cos(ph), r * u, r * s * Math.sin(ph), c, 1.2 + 2.2 * rng(), 0.18 + 0.9 * Math.pow(rng(), 2));
  }
  const localMat = starMat({ rot: 0, minPx: 1.3, maxPx: 10, gain: 1, local: 9000 });
  const localStars = toPoints(loc, localMat, -178);

  /* ---------- sky dome: Milky Way band and far stars (centred on the camera) ---------- */
  const dome = new THREE.Group();
  const domeR = 3.0e5;
  const domeMat = new THREE.ShaderMaterial({
    uniforms: { uN: { value: normal.clone() }, uC: { value: centerDir.clone() }, uFade: { value: 1 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uN; uniform vec3 uC; uniform float uFade; varying vec3 vDir;
      ${GLSL.noise}
      void main(){
        vec3 d=normalize(vDir);
        float lat=dot(d,uN); float cd=dot(d,uC);
        float band=exp(-lat*lat*48.0);
        float core=exp(-(1.0-cd)*4.0);
        float n=fbm(d*6.0)+0.6*fbm3(d*18.0);
        float dustA=smoothstep(0.42,0.78,fbm(d*9.0+vec3(2.0,5.0,1.0)));
        float lane=exp(-pow((lat-0.02*sin(d.x*9.0))*26.0,2.0));
        float I=band*(0.05+0.30*core)*(0.45+0.9*n);
        I+=exp(-lat*lat*6.0)*0.03*(0.5+n)*(0.4+core);
        I*=1.0-0.6*lane*dustA;
        vec3 col=mix(vec3(0.50,0.62,0.95),vec3(1.0,0.80,0.52),clamp(core*1.2,0.0,1.0))*I*uFade;
        gl_FragColor=vec4(col,1.0);
      }`,
    side: THREE.BackSide, transparent: false, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const glowMesh = new THREE.Mesh(new THREE.SphereGeometry(domeR, 48, 32), domeMat); glowMesh.renderOrder = -200; glowMesh.frustumCulled = false;
  dome.add(glowMesh);

  const sky = makeBuf(34000);
  const toSky = (lon, lat) => new V3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
  for (let i = 0; i < 30000; i++){
    let v;
    const band = rng() < 0.48;
    if (band){
      const lat = gauss() * 0.16; let lon = rng() * Math.PI * 2;
      if (rng() < 0.45) lon = gauss() * 0.9; // concentrate towards the centre (lon 0 maps to -x local)
      v = toSky(lon, lat);
      v.set(-v.x, v.y, v.z); // galactic centre lies along local -x from the Sun
    } else {
      const u = rng() * 2 - 1, ph = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u); v = new V3(s * Math.cos(ph), u, s * Math.sin(ph));
    }
    v.applyQuaternion(Rg).multiplyScalar(domeR * 0.98);
    const t = rng(); const c = t < 0.3 ? [0.66, 0.78, 1.0] : t < 0.72 ? [1.0, 0.95, 0.88] : [1.0, 0.70, 0.46];
    const bright = Math.pow(rng(), 4.5);
    push(sky, v.x, v.y, v.z, c, 1, 0.12 + 1.9 * bright);
    sky.w[sky.n - 1] = 1.0 + 2.8 * bright; // reused as pixel size
  }
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uGain: { value: 1 } },
    vertexShader: `attribute vec3 aColor; attribute float aW; attribute float aA; uniform float uTime; uniform float uGain; varying vec3 vC; varying float vA;
      void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=aW; float tw=0.88+0.12*sin(uTime*(1.0+fract(aW*37.0)*3.0)+aA*91.0); vC=pow(aColor,vec3(2.2)); vA=aA*tw*uGain; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: STAR_FS, transparent: false, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const skyPoints = toPoints(sky, skyMat, -190);
  dome.add(skyPoints);

  /* ---------- per-frame ---------- */
  const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function update(distSun){
    domeMat.uniforms.uFade.value = 1 - 0.92 * smooth(distSun, 500, 9000);
    localMat.uniforms.uGain.value = 1 - smooth(distSun, 2500, 14000);
    sunMarkMat.uniforms.uFade.value = smooth(distSun, 1500, 12000);
  }

  return { root, dome, localStars, Rg, G, normal, centerDir, update, R, D };
};
