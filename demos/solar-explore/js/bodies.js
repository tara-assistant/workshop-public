/* Builds the Sun, planets, moons, rings, atmospheres, asteroid belt, orbit lines and distance markers. */
window.buildSolar = function(THREE, U){
  const DATA = window.DATA, GLSL = window.GLSL;
  const V3 = THREE.Vector3;
  const root = new THREE.Group(); root.name = 'solarRoot';
  const bodies = []; const byId = {};
  const sphereGeo = new THREE.SphereGeometry(1, 128, 96);
  const rad = d => d * Math.PI / 180;
  const lin = (r,g,b) => new V3(r,g,b);

  function sunI(r){ return Math.min(2.0, Math.max(0.95, 1.55 * Math.pow(23 / r, 0.3))); }

  function planetMaterial(surfKey, uni, defs){
    const uniforms = Object.assign({
      uSun: U.sun, uTime: U.time, uSunI: { value: 2.4 }, uBump: { value: 0.02 },
      uAtm: { value: new V3(0.3, 0.5, 1) }, uAtmK: { value: 0 }, uWrap: { value: 0 }, uAmb: { value: 0.010 },
      uRingAxis: { value: new V3(0, 1, 0) }, uRingIn: { value: 0 }, uRingOut: { value: 0 }
    }, uni);
    return new THREE.ShaderMaterial({ uniforms, vertexShader: GLSL.planetVS, fragmentShader: GLSL.planetFS(GLSL.surf[surfKey]), defines: defs || {} });
  }

  function atmosphere(body, color, K, shell, fall, sI){
    const mat = new THREE.ShaderMaterial({
      uniforms: { uSun: U.sun, uColor: { value: new V3(color[0], color[1], color[2]) }, uK: { value: K }, uRp: { value: body.R }, uRs: { value: body.R * shell }, uFall: { value: fall }, uSunI: { value: sI } },
      vertexShader: GLSL.atmVS, fragmentShader: GLSL.atmFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide
    });
    const m = new THREE.Mesh(sphereGeo, mat); m.scale.setScalar(body.R * shell); m.renderOrder = 5; m.frustumCulled = false;
    body.group.add(m); body.atmMesh = m;
  }

  function makeBody(def, kind){
    const b = { id: def.id, name: def.name, kind, def, R: def.R, frame: def.frame || def.R * 7.2, color: def.color,
      pos: new V3(), group: new THREE.Group(), tilt: new THREE.Group(), realR: def.realR, upQ: new THREE.Quaternion() };
    b.group.add(b.tilt); root.add(b.group);
    bodies.push(b); byId[b.id] = b;
    return b;
  }
  function finishMesh(b, mat, tiltDeg){
    const mesh = new THREE.Mesh(sphereGeo, mat);
    mesh.scale.setScalar(b.R); mesh.frustumCulled = false;
    b.mesh = mesh; b.tilt.add(mesh);
    b.tilt.rotation.z = rad(tiltDeg || 0);
    return mesh;
  }

  /* ---------------- Sun ---------------- */
  const sun = makeBody(DATA.sun, 'star'); sun.frame = DATA.sun.frame; sun.orbitR = 0;
  finishMesh(sun, new THREE.ShaderMaterial({ uniforms: { uTime: U.time }, vertexShader: GLSL.planetVS, fragmentShader: GLSL.sunFS }), 7.25);
  const corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uScale: { value: sun.R * 10 }, uSunRq: { value: 0.1 } },
    vertexShader: GLSL.coronaVS, fragmentShader: GLSL.coronaFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  corona.frustumCulled = false; corona.renderOrder = 6; sun.group.add(corona);
  sun.corona = corona;

  /* ---------------- planets ---------------- */
  const ATM = {
    earth:   { c: [0.30, 0.55, 1.0], K: 1.15, shell: 1.075, fall: 2.8 },
    venus:   { c: [1.0, 0.82, 0.45], K: 0.85, shell: 1.07, fall: 2.3 },
    mars:    { c: [0.92, 0.55, 0.38], K: 0.40, shell: 1.04, fall: 3.0 },
    jupiter: { c: [0.85, 0.72, 0.55], K: 0.30, shell: 1.04, fall: 3.0 },
    saturn:  { c: [0.95, 0.85, 0.60], K: 0.30, shell: 1.04, fall: 3.0 },
    uranus:  { c: [0.50, 0.90, 1.00], K: 0.70, shell: 1.07, fall: 2.5 },
    neptune: { c: [0.30, 0.50, 1.00], K: 0.80, shell: 1.07, fall: 2.5 },
    titan:   { c: [1.00, 0.62, 0.25], K: 0.90, shell: 1.14, fall: 1.9 }
  };
  function applyAtm(b, key, sI){
    const a = ATM[key]; if (!a) return;
    b.mesh.material.uniforms.uAtm.value.set(a.c[0], a.c[1], a.c[2]);
    b.mesh.material.uniforms.uAtmK.value = a.K;
    atmosphere(b, a.c, a.K, a.shell, a.fall, sI);
  }
  const gasSets = {
    jupiter: { C0: [0.91, 0.83, 0.70], C1: [0.60, 0.36, 0.21], C2: [0.80, 0.52, 0.33], C3: [0.98, 0.95, 0.88], band: 13.0, turb: 1.5, grs: 1, ds: 0, haze: 0.55, pole: 0.5 },
    saturn:  { C0: [0.93, 0.85, 0.63], C1: [0.78, 0.66, 0.44], C2: [0.87, 0.74, 0.50], C3: [0.97, 0.92, 0.80], band: 11.0, turb: 0.65, grs: 0, ds: 0, haze: 0.3, pole: 0.8 },
    uranus:  { C0: [0.66, 0.89, 0.91], C1: [0.57, 0.82, 0.88], C2: [0.72, 0.92, 0.93], C3: [0.88, 0.98, 0.98], band: 8.0, turb: 0.25, grs: 0, ds: 0, haze: 0.2, pole: 1.0 },
    neptune: { C0: [0.20, 0.36, 0.86], C1: [0.11, 0.23, 0.68], C2: [0.26, 0.46, 0.93], C3: [0.78, 0.88, 1.0], band: 10.0, turb: 0.85, grs: 0, ds: 1, haze: 0.35, pole: 0.5 },
    titan:   { C0: [0.88, 0.58, 0.24], C1: [0.74, 0.46, 0.17], C2: [0.92, 0.66, 0.30], C3: [0.96, 0.78, 0.45], band: 5.0, turb: 0.35, grs: 0, ds: 0, haze: 0.2, pole: 0.3 }
  };
  function gasUniforms(g){
    return { uC0: { value: lin(...g.C0) }, uC1: { value: lin(...g.C1) }, uC2: { value: lin(...g.C2) }, uC3: { value: lin(...g.C3) },
      uBandF: { value: g.band }, uTurb: { value: g.turb }, uGRS: { value: g.grs }, uDS: { value: g.ds }, uHaze: { value: g.haze }, uPoleTint: { value: g.pole } };
  }
  function rockyUniforms(o){
    return { uColA: { value: lin(...o.A) }, uColB: { value: lin(...o.B) }, uCr: { value: o.cr || 0 }, uMaria: { value: o.maria || 0 }, uCrack: { value: o.crack || 0 }, uSpots: { value: o.spots || 0 }, uPole: { value: o.pole || 0 } };
  }

  DATA.planets.forEach(def => {
    const b = makeBody(def, 'planet'); b.orbitR = def.orbit; b.realR = def.realR;
    const sI = sunI(def.orbit);
    let mat;
    switch (def.id){
      case 'mercury': mat = planetMaterial('rocky', rockyUniforms({ A: [0.52, 0.48, 0.44], B: [0.33, 0.30, 0.29], cr: 0.45, maria: 0.25 })); mat.uniforms.uBump.value = def.R * 0.035; break;
      case 'venus': mat = planetMaterial('venus', {}); mat.uniforms.uWrap.value = 0.25; break;
      case 'earth': mat = planetMaterial('earth', {}); mat.uniforms.uBump.value = def.R * 0.012; mat.uniforms.uAmb.value = 0.006; break;
      case 'mars': mat = planetMaterial('mars', {}); mat.uniforms.uBump.value = def.R * 0.03; break;
      case 'saturn': mat = planetMaterial('gas', gasUniforms(gasSets.saturn), { RING: 1 }); break;
      default: mat = planetMaterial('gas', gasUniforms(gasSets[def.id]));
    }
    mat.uniforms.uSunI.value = sI;
    finishMesh(b, mat, def.tilt);
    applyAtm(b, def.id, sI);
    if (def.id === 'earth'){
      const cm = new THREE.ShaderMaterial({ uniforms: { uSun: U.sun, uSunI: { value: sI }, uTime: U.time }, vertexShader: GLSL.planetVS, fragmentShader: GLSL.cloudFS, transparent: true, depthWrite: false });
      const clouds = new THREE.Mesh(sphereGeo, cm); clouds.scale.setScalar(1.014); clouds.renderOrder = 4; clouds.frustumCulled = false;
      b.mesh.add(clouds); b.clouds = clouds;
    }
    if (def.id === 'saturn' || def.id === 'uranus'){
      const sat = def.id === 'saturn';
      const inner = def.R * (sat ? 1.24 : 1.55), outer = def.R * (sat ? 2.27 : 2.05);
      const rg = new THREE.RingGeometry(inner, outer, 192, 4);
      const rm = new THREE.ShaderMaterial({
        uniforms: { uSun: U.sun, uAxis: { value: new V3(0, 1, 0) }, uIn: { value: inner }, uOut: { value: outer }, uRp: { value: def.R }, uSunI: { value: sI }, uThin: { value: sat ? 0 : 1 } },
        vertexShader: GLSL.ringVS, fragmentShader: GLSL.ringFS, transparent: true, depthWrite: false, side: THREE.DoubleSide
      });
      const ring = new THREE.Mesh(rg, rm); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 3; ring.frustumCulled = false;
      b.tilt.add(ring); b.ring = ring; b.ringMat = rm; b.frame = sat ? outer * 3.0 : def.R * 7;
      if (sat){ mat.uniforms.uRingIn.value = inner; mat.uniforms.uRingOut.value = outer; }
    }
    if (def.id === 'jupiter') b.frame = def.R * 7.0;
  });

  /* ---------------- moons ---------------- */
  const moonSets = {
    moon:     { A: [0.66, 0.66, 0.67], B: [0.46, 0.46, 0.48], cr: 0.40, maria: 1.0 },
    io:       { A: [0.92, 0.82, 0.38], B: [0.86, 0.62, 0.26], cr: 0, spots: 1 },
    europa:   { A: [0.88, 0.84, 0.76], B: [0.78, 0.72, 0.64], cr: 0.05, crack: 1 },
    ganymede: { A: [0.52, 0.47, 0.43], B: [0.78, 0.75, 0.70], cr: 0.32, maria: 0.9 },
    callisto: { A: [0.30, 0.26, 0.23], B: [0.45, 0.41, 0.37], cr: 0.6 },
    triton:   { A: [0.86, 0.76, 0.75], B: [0.93, 0.87, 0.85], cr: 0.05, pole: 1 }
  };
  DATA.moons.forEach(def => {
    const parent = byId[def.parent];
    const b = makeBody(def, 'moon'); b.parent = parent; b.orbitR = parent.orbitR; b.def = def;
    b.frame = def.R * 8.5;
    const sI = sunI(parent.orbitR);
    let mat;
    if (def.surf === 'titan'){ mat = planetMaterial('gas', gasUniforms(gasSets.titan)); mat.uniforms.uWrap.value = 0.2; }
    else { mat = planetMaterial('rocky', rockyUniforms(moonSets[def.surf])); mat.uniforms.uBump.value = def.R * 0.03; }
    mat.uniforms.uSunI.value = sI;
    finishMesh(b, mat, 0);
    if (def.surf === 'titan') applyAtm(b, 'titan', sI);
  });

  /* ---------------- asteroid belt ---------------- */
  const belt = { holders: [], pseudo: null };
  {
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    const pa = rockGeo.attributes.position;
    for (let i = 0; i < pa.count; i++){
      const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
      const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; const f = 0.72 + 0.5 * (s - Math.floor(s));
      pa.setXYZ(i, x * f, y * f * 0.8, z * f * 1.1);
    }
    rockGeo.computeVertexNormals();
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8c8176, roughness: 0.95, metalness: 0.0, flatShading: true });
    const dotMat = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new V3(0.30, 0.27, 0.23) }, uFar: { value: 1 } },
      vertexShader: `varying float vD; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vD=-mv.z; gl_PointSize=1.7; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uCol; uniform float uFar; varying float vD; void main(){ float d=length(gl_PointCoord-0.5)*2.0; float a=1.0-smoothstep(0.3,1.0,d); a*=smoothstep(4.0,14.0,vD)*uFar; gl_FragColor=vec4(uCol*a*1.2,1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    belt.dotMat = dotMat;
    let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const gauss = () => { let u = 0; for (let i = 0; i < 4; i++) u += rnd(); return (u - 2) * 1.7; };
    const groups = [{ a: DATA.belt.inner, b: 42.5 }, { a: 42.5, b: 46.5 }, { a: 46.5, b: DATA.belt.outer }];
    const dummy = new THREE.Object3D();
    groups.forEach(g => {
      const holder = new THREE.Group();
      const nRock = 900, nDot = 7000;
      const inst = new THREE.InstancedMesh(rockGeo, rockMat, nRock); inst.frustumCulled = false;
      const pts = new Float32Array(nDot * 3);
      const place = () => {
        const r = g.a + (g.b - g.a) * (0.5 + 0.5 * Math.max(-1, Math.min(1, gauss() * 0.55)));
        const th = rnd() * Math.PI * 2; const y = gauss() * 0.55;
        return [r * Math.cos(th), y, -r * Math.sin(th)];
      };
      for (let i = 0; i < nRock; i++){
        const p = place(); dummy.position.set(p[0], p[1], p[2]);
        const sc = 0.04 + Math.pow(rnd(), 3) * 0.2; dummy.scale.set(sc * (0.7 + rnd() * 0.6), sc * (0.7 + rnd() * 0.5), sc * (0.7 + rnd() * 0.6));
        dummy.rotation.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
      }
      for (let i = 0; i < nDot; i++){ const p = place(); pts[i * 3] = p[0]; pts[i * 3 + 1] = p[1]; pts[i * 3 + 2] = p[2]; }
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const points = new THREE.Points(pg, dotMat); points.frustumCulled = false;
      holder.add(inst); holder.add(points);
      const mid = (g.a + g.b) / 2; const au = 1.52 + (mid - 31) / 35 * 3.68;
      holder.userData.period = Math.pow(au, 1.5) * 365.25;
      root.add(holder); belt.holders.push(holder);
    });
    const bp = Object.assign({}, DATA.belt); bp.pos = new V3(0, 0, 0); bp.group = null; bp.kind = 'special'; bp.upQ = new THREE.Quaternion(); bp.orbitR = 44; bp.special = true; bp.name = DATA.belt.name;
    belt.pseudo = bp; byId.belt = bp;
  }

  /* ---------------- orbit lines ---------------- */
  const lines = []; const orbitGroup = new THREE.Group(); root.add(orbitGroup);
  function circle(r, seg, incl){
    const pts = []; const ci = Math.cos(rad(incl || 0)), si = Math.sin(rad(incl || 0));
    for (let i = 0; i < seg; i++){ const a = i / seg * Math.PI * 2; const x = r * Math.cos(a), z = -r * Math.sin(a); pts.push(new V3(x, z * si, z * ci)); }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }
  DATA.planets.forEach(def => {
    const l = new THREE.LineLoop(circle(def.orbit, 720, 0), new THREE.LineBasicMaterial({ color: new THREE.Color(def.color), transparent: true, opacity: 0.38, depthWrite: false }));
    l.frustumCulled = false; orbitGroup.add(l); lines.push(l);
  });
  const moonLines = [];
  bodies.filter(b => b.kind === 'moon').forEach(b => {
    const l = new THREE.LineLoop(circle(b.def.a, 180, b.def.incl), new THREE.LineBasicMaterial({ color: 0x8fb0ff, transparent: true, opacity: 0.22, depthWrite: false }));
    l.frustumCulled = false; orbitGroup.add(l); b.line = l; moonLines.push(l);
  });

  /* ---------------- markers ---------------- */
  const mk = bodies; const mN = mk.length;
  const mPos = new Float32Array(mN * 3), mRad = new Float32Array(mN), mCol = new Float32Array(mN * 3), mVis = new Float32Array(mN).fill(1), mSize = new Float32Array(mN);
  mk.forEach((b, i) => {
    const c = new THREE.Color(b.color); mCol[i * 3] = c.r; mCol[i * 3 + 1] = c.g; mCol[i * 3 + 2] = c.b;
    mRad[i] = b.R; mSize[i] = b.kind === 'star' ? 12 : (b.kind === 'moon' ? 4.5 : 7);
  });
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.BufferAttribute(mPos, 3).setUsage(THREE.DynamicDrawUsage));
  mg.setAttribute('aRadius', new THREE.BufferAttribute(mRad, 1));
  mg.setAttribute('aColor', new THREE.BufferAttribute(mCol, 3));
  mg.setAttribute('aVis', new THREE.BufferAttribute(mVis, 1).setUsage(THREE.DynamicDrawUsage));
  mg.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
  const markers = new THREE.Points(mg, new THREE.ShaderMaterial({ uniforms: { uPx: U.px }, vertexShader: GLSL.markVS, fragmentShader: GLSL.markFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  markers.frustumCulled = false; markers.renderOrder = 8; root.add(markers);

  /* ---------------- light for rocks ---------------- */
  const light = new THREE.PointLight(0xfff2e0, 5.2, 0, 0); root.add(light);

  /* ---------------- per-frame ---------------- */
  const tmp = new V3();
  function update(simDays, spinDays, camPos){
    bodies.forEach((b, i) => {
      const d = b.def;
      if (b.kind === 'planet'){
        const ang = rad(d.L0) + 2 * Math.PI * simDays / d.period;
        b.pos.set(d.orbit * Math.cos(ang), 0, -d.orbit * Math.sin(ang));
        b.mesh.rotation.y = 2 * Math.PI * spinDays * 24 / d.spinH;
      } else if (b.kind === 'moon'){
        const ang = d.phase + 2 * Math.PI * simDays / d.period;
        const x = d.a * Math.cos(ang), z0 = -d.a * Math.sin(ang);
        const ci = Math.cos(rad(d.incl)), si = Math.sin(rad(d.incl));
        b.pos.set(b.parent.pos.x + x, b.parent.pos.y + z0 * si, b.parent.pos.z + z0 * ci);
        b.mesh.rotation.y = d.period > 0 ? ang + Math.PI : -ang - Math.PI;
        b.line.position.copy(b.parent.pos);
      } else {
        b.pos.set(0, 0, 0);
        b.mesh.rotation.y = 2 * Math.PI * spinDays / 25.4;
      }
      b.group.position.copy(b.pos);
      mPos[i * 3] = b.pos.x; mPos[i * 3 + 1] = b.pos.y; mPos[i * 3 + 2] = b.pos.z;
      if (b.kind === 'moon'){
        const dist = tmp.copy(camPos).sub(b.parent.pos).length();
        const s = THREE.MathUtils.smoothstep(dist, b.def.a * 16, b.def.a * 55);
        mVis[i] = 1 - s;
      }
    });
    mg.attributes.position.needsUpdate = true; mg.attributes.aVis.needsUpdate = true;
    const cd = camPos.length();
    const farF = 1 - THREE.MathUtils.smoothstep(cd, 260, 1100);
    if (belt.dotMat) belt.dotMat.uniforms.uFar.value = farF;
    belt.holders.forEach(h => { h.rotation.y = 2 * Math.PI * simDays / h.userData.period; h.visible = farF > 0.002; h.children[0].visible = cd < 500; });
  }
  const qInv = new THREE.Quaternion(); const ax = new V3();
  function updateView(camQ){
    qInv.copy(camQ).invert();
    ['saturn', 'uranus'].forEach(id => {
      const b = byId[id]; ax.set(0, 1, 0).applyQuaternion(b.tilt.quaternion).applyQuaternion(qInv);
      b.ringMat.uniforms.uAxis.value.copy(ax);
      if (id === 'saturn') b.mesh.material.uniforms.uRingAxis.value.copy(ax);
    });
  }

  return { root, bodies, byId, belt, update, updateView, orbitLines: lines, moonLines, orbitGroup, light };
};
