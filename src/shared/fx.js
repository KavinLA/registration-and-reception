// 3D background: a spinning mirror ball over a neon grid dance floor, with twinkling lights.
// Loads three.js only when effects are on; pauses when the tab is hidden; static frame for reduced motion.
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} } };
const btn = document.getElementById('fxBtn');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const PRCAP = touch ? 1 : 1.25; // phones: lighter, still sharp enough for a background
let on = ls.get('od_fx') !== 'off';
const R0 = document.documentElement;
try { if (sessionStorage.getItem('rr_glass') === 'lite') R0.classList.add('glass-lite'); } catch (e) {} // this tab already found the glass blur too slow
const glassLite = () => { if (R0.classList.contains('glass-lite')) return; R0.classList.add('glass-lite'); try { sessionStorage.setItem('rr_glass', 'lite'); } catch (e) {} };
// with the 3D background off, watch frames only while the page scrolls or the mouse moves: if this laptop keeps dropping frames, drop the blur for the tab
// (with 3D on, the 3D watchdog below does the same after lowering the 3D quality)
(() => {
  let n = 0, bad = 0, last = 0, raf = 0, until = 0;
  const tick = now => {
    if (last) { const d = now - last; if (d < 250) { n++; if (d > 28) bad++; } }
    last = now;
    if (n >= 120) { if (bad > n * 0.4) glassLite(); n = bad = 0; }
    if (now < until && !R0.classList.contains('glass-lite')) raf = requestAnimationFrame(tick); else { raf = 0; last = 0; }
  };
  const wake = () => { if (on || document.hidden || R0.classList.contains('glass-lite')) return; until = performance.now() + 300; if (!raf) raf = requestAnimationFrame(tick); };
  for (const ev of ['scroll', 'wheel', 'pointermove']) addEventListener(ev, wake, { passive: true });
})();
let scene3 = null, loading = null;

function label() { if (!btn) return; btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? '3D on' : '3D off'; btn.title = on ? 'Turn 3D off: the plain retro look (lighter on slow laptops)' : 'Turn 3D on: back to the neon look'; }

async function build() {
  const THREE = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js');
  const cv = document.createElement('canvas'); cv.id = 'fx3d'; cv.setAttribute('aria-hidden', 'true'); document.body.prepend(cv);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'low-power' }); }
  catch (e) { cv.remove(); return null; }
  let pr = Math.min(devicePixelRatio || 1, PRCAP); renderer.setPixelRatio(pr);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0e0524, 8, 34);
  const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  cam.position.set(0, 1.4, 7);

  // neon grid floor (shader: scrolling lines, fading to the horizon)
  const floorMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { t: { value: 0 }, cA: { value: new THREE.Color(0x8338ec) }, cB: { value: new THREE.Color(0xff007f) }, dim: { value: 1 } },
    vertexShader: 'varying vec2 vUv; varying float vZ; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vZ=w.z; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform float t; uniform vec3 cA; uniform vec3 cB; uniform float dim; varying vec2 vUv; varying float vZ;
      float line(float x,float w){ float f=abs(fract(x)-0.5); return smoothstep(w,0.0,0.5-f); }
      void main(){ vec2 g=vec2(vUv.x*40.0, vUv.y*40.0 + t);
        float l=max(line(g.x,0.06), line(g.y,0.06));
        float fade=smoothstep(-30.0,-2.0,vZ)*smoothstep(8.0,1.0,vZ);
        float far=smoothstep(-2.0,-28.0,vZ);
        vec3 col=mix(cA,cB,far);
        gl_FragColor=vec4(col, l*fade*0.45*dim); }`
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 1, 1), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -2.2, -18); scene.add(floor);

  // horizon glow
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(80, 10), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { dim: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform float dim; varying vec2 vUv; void main(){ float d=1.0-abs(vUv.y-0.35)*2.2; d=clamp(d,0.0,1.0); vec3 c=mix(vec3(1.0,0.0,0.5),vec3(0.51,0.22,0.93),vUv.y); gl_FragColor=vec4(c, d*d*0.35*dim); }'
  }));
  glow.position.set(0, 1.2, -30); scene.add(glow);

  // synthwave sun on the horizon (pink to orange, striped), like the site's hero
  const sun = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, dim: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform float t; uniform float dim; varying vec2 vUv;
      void main(){ vec3 top=vec3(1.0,0.0,0.5), bot=vec3(1.0,0.33,0.0); vec3 c=mix(bot,top,vUv.y);
        float y=1.0-vUv.y; float band=step(0.5, fract((y*9.0+t*0.25)))*smoothstep(0.42,0.72,y);
        float a=(1.0-band)*0.85*dim; gl_FragColor=vec4(c,a); }`
  }));
  sun.position.set(-9, 0.2, -27); scene.add(sun);

  // neon wireframe mountains on both sides of the valley
  const mGeo = new THREE.PlaneGeometry(64, 16, 64, 16);
  { const p = mGeo.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i);
      const side = Math.min(1, Math.max(0, (Math.abs(x) - 4.5) / 10));
      const n = Math.sin(x * 0.55 + y * 0.3) * 0.9 + Math.sin(x * 1.3 - y * 0.7) * 0.45 + Math.sin(x * 0.21 + 1.7) * 1.2;
      const back = 0.35 + 0.65 * (1 - (y + 8) / 16);
      p.setZ(i, Math.max(0, (2.6 + n) * side * back * 1.6)); } mGeo.computeVertexNormals(); }
  const mMat = new THREE.ShaderMaterial({ wireframe: true, transparent: true, depthWrite: false, uniforms: { dim: { value: 1 } },
    vertexShader: 'varying float vH; varying float vD; void main(){ vH=position.z; vec4 mv=modelViewMatrix*vec4(position,1.0); vD=-mv.z; gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'uniform float dim; varying float vH; varying float vD; void main(){ vec3 lo=vec3(0.31,0.1,0.75), hi=vec3(1.0,0.0,0.5), ri=vec3(0.0,0.96,1.0); float h=clamp(vH/6.0,0.0,1.0); vec3 c=mix(lo,hi,h); c=mix(c,ri,smoothstep(0.75,1.0,h)); float f=smoothstep(40.0,10.0,vD); gl_FragColor=vec4(c,(0.25+0.6*h)*f*dim); }' });
  const mount = new THREE.Mesh(mGeo, mMat); mount.rotation.x = -Math.PI / 2; mount.position.set(0, -2.15, -22); scene.add(mount);

  // ===== disco ball: mirror tiles on a sphere, reflecting a neon room =====
  // a small procedural "room" for the tiles to reflect: dark purple walls with neon light spots
  const envFaces = [];
  for (let fi = 0; fi < 6; fi++) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    g.fillStyle = '#0b0418'; g.fillRect(0, 0, 128, 128);
    const cols = ['#00f5ff', '#ff007f', '#b8ff00', '#ffea00', '#ffffff', '#8338ec'];
    for (let k = 0; k < 7; k++) { const x = Math.random() * 128, y = Math.random() * 128, r = 6 + Math.random() * 22, col = cols[(fi + k) % cols.length];
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    if (fi === 2) { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 60); gr.addColorStop(0, '#ffffff'); gr.addColorStop(.25, '#dfe9ff'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
    envFaces.push(c);
  }
  const env = new THREE.CubeTexture(envFaces); env.colorSpace = THREE.SRGBColorSpace; env.needsUpdate = true;
  const ball = new THREE.Group(), spin = new THREE.Group(); ball.add(spin);
  const TILE = touch ? 0.24 : 0.17, R = 2;
  const tiles = [];
  { const rings = Math.max(12, Math.ceil(Math.PI * R / TILE)), up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), m4 = new THREE.Matrix4();
    for (let i = 0; i < rings; i++) { const th = (i + 0.5) / rings * Math.PI, rr = Math.sin(th); if (2 * rr < 0.21) continue;
      const n = Math.max(3, Math.ceil(2 * Math.PI * R * rr / TILE));
      for (let j = 0; j < n; j++) { const ph = j / n * Math.PI * 2 + (i % 2) * Math.PI / n;
        const nrm = new THREE.Vector3(Math.cos(ph) * rr, Math.cos(th), Math.sin(ph) * rr).normalize();
        a.crossVectors(up, nrm); if (a.lengthSq() < 1e-6) a.set(1, 0, 0); a.normalize(); b.crossVectors(nrm, a).normalize();
        const q = new THREE.Quaternion().setFromRotationMatrix(m4.makeBasis(a, b, nrm));
        q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((Math.random() - .5) * .05, (Math.random() - .5) * .05, 0)));
        tiles.push({ p: nrm.clone().multiplyScalar(R * 0.995), q, tint: 0.8 + 0.2 * Math.random() }); } } }
  const tileMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(TILE * 1.04, TILE * 1.04, 0.045), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.1, envMap: env, envMapIntensity: 1.1 }), tiles.length);
  { const m = new THREE.Matrix4(), s1 = new THREE.Vector3(1, 1, 1), c = new THREE.Color(); tiles.forEach((tl, i) => { m.compose(tl.p, tl.q, s1); tileMesh.setMatrixAt(i, m); tileMesh.setColorAt(i, c.setScalar(tl.tint)); }); tileMesh.instanceMatrix.needsUpdate = true; }
  spin.add(tileMesh);
  spin.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.975, 32, 24), new THREE.MeshStandardMaterial({ color: 0x0b0616, emissive: 0x05001a, roughness: 0.6 })));
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 9, 8), new THREE.MeshStandardMaterial({ color: 0x9bb1d0, metalness: 0.9, roughness: 0.2, envMap: env }));
  chain.position.y = R + 4.5; ball.add(chain);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.22, 16), chain.material); cap.position.y = R + 0.05; ball.add(cap);
  ball.position.set(0, 2.6, -4); scene.add(ball);

  scene.add(new THREE.AmbientLight(0x2a1660, 0.8));
  const key = new THREE.DirectionalLight(0xe0d8ff, 0.8); key.position.set(5, 8, 5); scene.add(key);
  const lights = [0x00f5ff, 0xff007f, 0xb8ff00, 0xffea00].map((c, i) => { const p = new THREE.PointLight(c, 26, 13, 2); scene.add(p); return { p, a: i * Math.PI / 2, d: [4.2, 4.8, 3.8, 5.2][i], y: [1.2, -0.6, 0.4, -1.1][i] }; });

  // twinkling light specks (the mirror-ball reflections)
  const pal0 = [0x00f5ff, 0xff007f, 0xb8ff00, 0xffea00, 0xffffff].map(c => new THREE.Color(c));
  const N = touch ? 90 : 170, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), ph = new Float32Array(N);
  const pal = [0x00f5ff, 0xff007f, 0xb8ff00, 0xffea00, 0xffffff].map(c => new THREE.Color(c));
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 26; pos[i * 3 + 1] = Math.random() * 9 - 1.2; pos[i * 3 + 2] = -Math.random() * 22 + 2;
    const c = pal[(Math.random() * pal.length) | 0]; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; ph[i] = Math.random() * 6.28;
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(col, 3)); pg.setAttribute('ph', new THREE.BufferAttribute(ph, 1));
  const pm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { t: { value: 0 }, px: { value: renderer.getPixelRatio() }, dim: { value: 1 } },
    vertexShader: 'attribute float ph; varying vec3 vC; varying float vA; uniform float t; uniform float px; void main(){ vC=color; vA=0.35+0.65*pow(0.5+0.5*sin(t*1.7+ph),3.0); vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=(5.0+9.0*vA)*px*(6.0/-mv.z); gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'varying vec3 vC; varying float vA; uniform float dim; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d); float a=smoothstep(0.5,0.0,r); float star=max(smoothstep(0.06,0.0,abs(d.x))*smoothstep(0.5,0.0,abs(d.y)), smoothstep(0.06,0.0,abs(d.y))*smoothstep(0.5,0.0,abs(d.x))); gl_FragColor=vec4(vC,(a*a+star*0.6)*vA*0.9*dim); }'
  });
  const specks = new THREE.Points(pg, pm); scene.add(specks);

  // light blades radiating from the ball, slowly sweeping
  const beams = new THREE.Group(); ball.add(beams);
  const bladeGeo = new THREE.BufferGeometry();
  bladeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.04, 0, 0, .04, 0, 0, .6, -9, 0, -.6, -9, 0]), 3));
  bladeGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); bladeGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const bladeMats = [];
  [[1, -.22, .1, 0x00f5ff, .5], [-1, -.16, .16, 0xff007f, .5], [.72, -.58, -.42, 0xb8ff00, .42], [-.66, .5, -.5, 0xffea00, .42], [.24, .6, -.8, 0x00f5ff, .38], [-.28, -.62, -.72, 0xff007f, .38], [.5, .3, .8, 0xb8ff00, .34], [-.4, -.3, .85, 0xffea00, .34]].forEach(([x, y, z, c, o]) => {
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(c) }, uOpacity: { value: o }, uBase: { value: o }, dim: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; uniform float dim; varying vec2 vUv; void main(){ float d=1.0-vUv.y; float along=smoothstep(0.0,0.06,d)*(1.0-smoothstep(0.45,0.95,d)); float across=abs(vUv.x-0.5)*2.0; float core=pow(max(0.0,1.0-across),2.6); float a=along*core*uOpacity*dim; if(a<0.002) discard; gl_FragColor=vec4(uColor,a); }' });
    bladeMats.push(mat);
    const g = new THREE.Group(); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(x, y, z).normalize());
    const m1 = new THREE.Mesh(bladeGeo, mat), m2 = new THREE.Mesh(bladeGeo, mat); m2.rotation.y = Math.PI / 2; g.add(m1, m2); beams.add(g);
  });

  // sparkles hugging the ball
  const SN = touch ? 120 : 220, sp = new Float32Array(SN * 3), sc = new Float32Array(SN * 3), sph = new Float32Array(SN);
  for (let i = 0; i < SN; i++) { const u = Math.random() * Math.PI * 2, v = Math.acos(2 * Math.random() - 1), r = 2.7 + 4.6 * Math.random();
    sp[i * 3] = r * Math.sin(v) * Math.cos(u); sp[i * 3 + 1] = r * Math.sin(v) * Math.sin(u); sp[i * 3 + 2] = r * Math.cos(v);
    const c = pal0[(Math.random() * pal0.length) | 0]; sc[i * 3] = c.r; sc[i * 3 + 1] = c.g; sc[i * 3 + 2] = c.b; sph[i] = Math.random() * 6.28; }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('color', new THREE.BufferAttribute(sc, 3)); sg.setAttribute('ph', new THREE.BufferAttribute(sph, 1));
  const sparkles = new THREE.Points(sg, pm); ball.add(sparkles);

  let mx = 0, my = 0;
  addEventListener('pointermove', e => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; }, { passive: true });
  // On phones the address bar slides in and out while scrolling, which changes the window height on every scroll.
  // Keep the background at the tallest height seen for this width, so it never re-sizes, stretches or jumps mid-scroll.
  // where the ball sits: centred in the page's hero band (like the site), or small at top-right on scanning pages
  let spinVel = 0.3, tiltX = 0, tiltZ = 0, flash = 0;
  const ndc = new THREE.Vector3(), dir = new THREE.Vector3(), tgt = new THREE.Vector3(), fwd = new THREE.Vector3(); let tScale = 1, first = true, sunFade = 1;
  // where the hero band and the header are: measured only when the page changes size or portal (and once a second),
  // not every frame, so the ball never forces the browser to lay the page out mid-frame
  let hbox = null, hdH = 0, hdSticky = true, boxDirty = true, boxAt = 0;
  const dirty = () => { boxDirty = true; };
  try { const ro = new ResizeObserver(dirty); ro.observe(document.body); const hd0 = document.querySelector('header'); if (hd0) ro.observe(hd0); } catch (e) {}
  addEventListener('rr-portal', dirty); addEventListener('hashchange', dirty); addEventListener('resize', dirty);
  function readBox(now) {
    boxDirty = false; boxAt = now; const sy0 = window.scrollY || 0;
    const hero = document.getElementById('hero'); const r = hero && hero.offsetParent ? hero.getBoundingClientRect() : null;
    hbox = r ? { top: r.top + sy0, left: r.left, width: r.width, height: r.height } : null;
    const hd = document.querySelector('header'); hdH = hd ? hd.offsetHeight : 0; hdSticky = hd ? getComputedStyle(hd).position === 'sticky' : true;
  }
  function placeBall(t) {
    const now = performance.now(); if (boxDirty || now - boxAt > 1000) readBox(now);
    const sY = window.scrollY || 0; let sx, sy, sz;
    const r = hbox ? { left: hbox.left, width: hbox.width, height: hbox.height, top: hbox.top - sY, bottom: hbox.top - sY + hbox.height } : null;
    const W = innerWidth, Hh = innerHeight;
    if (r && r.height > 40) { sx = r.left + r.width / 2; sy = r.top + r.height * 0.42; sz = Math.min(r.height * 0.62, W * 0.34); }
    else { const hb = hdSticky ? hdH : Math.max(0, hdH - sY);
      sz = Math.min(150, W * 0.2); sx = W - Math.max(sz * 0.75, Math.min(140, W * 0.12)); sy = hb + sz * 0.62 + 18; }
    // the scene is bright while the hero band is on screen, then quietens behind the content as you scroll
    const vis = r && r.height > 40 ? Math.min(1, Math.max(0, (r.bottom - 60) / r.height)) : 0;
    sunFade += (vis - sunFade) * 0.1;
    const lt = document.documentElement.dataset.theme === 'light' ? 0.55 : 1;
    sun.material.uniforms.dim.value = sunFade * lt;
    mMat.uniforms.dim.value = (0.18 + 0.82 * sunFade) * lt;
    floorMat.uniforms.dim.value = (0.35 + 0.65 * sunFade) * lt;
    glow.material.uniforms.dim.value = (0.3 + 0.7 * sunFade) * lt;
    bladeMats.forEach(m => m.uniforms.dim.value = (0.35 + 0.65 * sunFade) * lt);
    const depth = 9;
    ndc.set(sx / W * 2 - 1, -(sy / Hh) * 2 + 1, 0.5).unproject(cam); dir.copy(ndc).sub(cam.position).normalize();
    const dist = depth / Math.max(0.2, dir.dot(fwd.set(0, 0, -1).applyQuaternion(cam.quaternion)));
    tgt.copy(cam.position).addScaledVector(dir, dist);
    const worldPerPx = 2 * depth * Math.tan(cam.fov * Math.PI / 360) / Hh; const s = (sz * worldPerPx) / (2 * R);
    tgt.y += 0.04 * Math.sin(0.6 * t);
    if (first) { ball.position.copy(tgt); tScale = s; first = false; }
    ball.position.lerp(tgt, 0.18); tScale += (s - tScale) * 0.12; ball.scale.setScalar(tScale);
  }
  addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('input,select,textarea,label,.modal')) return;
    spinVel = Math.min(spinVel + 2.6, 6); flash = 1;
  }, { passive: true });

  let bw = 0, bh = 0, bpr = 0;
  const size = () => {
    const w = Math.max(1, Math.round(document.documentElement.clientWidth || innerWidth));
    let h = Math.max(1, Math.round(innerHeight));
    if (touch && w === bw) h = Math.max(h, bh);
    if (w === bw && h === bh && pr === bpr) return; bw = w; bh = h; bpr = pr;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false); cv.style.width = w + 'px'; cv.style.height = h + 'px'; pm.uniforms.px.value = pr; cam.aspect = w / h; cam.updateProjectionMatrix(); };
  let maxPr = Math.min(devicePixelRatio || 1, PRCAP);
  let rq = 0; addEventListener('resize', () => { if (rq) return; rq = requestAnimationFrame(() => { rq = 0; const m = Math.min(devicePixelRatio || 1, PRCAP); if (m !== maxPr) { maxPr = m; pr = Math.min(pr, m); } size(); }); });
  addEventListener('orientationchange', () => setTimeout(() => { bw = 0; size(); }, 300));
  size();
  const themeDim = () => { const light = document.documentElement.dataset.theme === 'light'; const d = light ? 0.55 : 1; floorMat.uniforms.dim.value = d; glow.material.uniforms.dim.value = d; pm.uniforms.dim.value = light ? 0.6 : 1; floorMat.uniforms.cA.value.set(light ? 0x6a26d6 : 0x8338ec); bladeMats.forEach(m => m.uniforms.dim.value = light ? 0.5 : 1); mMat.uniforms.dim.value = d; scene.fog.color.set(light ? 0xf4efff : 0x0e0524); };
  themeDim(); new MutationObserver(themeDim).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // every frame, time-based (no frame skipping = no stutter); quality drops automatically on slow laptops
  let raf = 0, last = 0, t = 0, slow = 0, fast = 0, avg = 16.7;
  const frame = now => {
    raf = requestAnimationFrame(frame);
    const raw = last ? now - last : 16.7; last = now;
    const dt = Math.min(raw, 50); t += dt / 1000;
    if (raw < 45) { // ignore hitches (tab switch, file upload, laptop waking up)
      avg += (raw - avg) * 0.05;
      if (avg > 24) { fast = 0; if (++slow > 180) { slow = 0; avg = 16.7;
          if (pr > 0.75) { pr = Math.max(0.75, pr - 0.25); size(); }
          else glassLite(); } } // still slow at the lowest 3D quality: drop the glass blur too
      else if (avg < 18) { slow = 0; if (++fast > 600 && pr < maxPr) { pr = Math.min(maxPr, pr + 0.25); size(); fast = 0; } }
      else { slow = Math.max(0, slow - 1); }
    }
    const k = 1 - Math.pow(0.001, dt / 1000); // frame-rate independent easing
    floorMat.uniforms.t.value = (t * 0.6) % 1; sun.material.uniforms.t.value = (t * 0.25) % 4; pm.uniforms.t.value = t % (Math.PI * 2 / 1.7 * 200);
    cam.position.x += (mx * 1.4 - cam.position.x) * k * 0.3; cam.position.y += (1.4 - my * 0.8 - cam.position.y) * k * 0.3; cam.lookAt(0, 0.8, -6); cam.updateMatrixWorld();
    // ball: steady spin + click impulses, tilts toward the cursor, bobs gently
    spinVel += (0.3 - spinVel) * (1 - Math.pow(0.25, dt / 1000));
    spin.rotation.y = (spin.rotation.y + spinVel * dt / 1000) % (Math.PI * 2);
    tiltX += ((my * 0.5 + 0.14 * Math.sin(0.22 * t)) - tiltX) * k * 0.25; tiltZ += (-mx * 0.45 - tiltZ) * k * 0.25;
    spin.rotation.x = tiltX; ball.rotation.z = tiltZ * 0.5;
    beams.rotation.y = (beams.rotation.y + (0.14 + (spinVel - 0.3) * 0.4) * dt / 1000) % (Math.PI * 2);
    flash *= Math.pow(0.05, dt / 1000);
    bladeMats.forEach(m => { m.uniforms.uOpacity.value = m.uniforms.uBase.value * (1 + flash * 1.6); });
    sparkles.rotation.y = 0.06 * t % (Math.PI * 2);
    placeBall(t);
    lights.forEach((l, i) => { const a = l.a + t * 0.5; l.p.position.set(ball.position.x + Math.cos(a) * l.d * ball.scale.x, ball.position.y + l.y * ball.scale.x, ball.position.z + Math.sin(a) * l.d * ball.scale.x); });
    specks.rotation.y = Math.sin(t * 0.05) * 0.25;
    renderer.render(scene, cam);
  };
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; }, false);
  cv.addEventListener('webglcontextrestored', () => { size(); if (on && !document.hidden) start(); }, false);
  const start = () => { last = 0; if (!raf) { if (reduce) { frame(performance.now() + 1000); cancelAnimationFrame(raf); raf = 0; } else raf = requestAnimationFrame(frame); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  document.addEventListener('visibilitychange', () => { if (!on) return; if (document.hidden) stop(); else { size(); start(); } });
  addEventListener('pageshow', () => { if (on) { size(); start(); } });
  return { cv, start, stop };
}

// 3D off = the retro look: paper, ink and brown, serif and typewriter letters, no light show (see the end of theme.css)
const RETRO_FONTS = 'https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&display=swap';
const retro = () => R0.classList.contains('retro');
function retroFonts() { if (document.getElementById('retroFonts')) return; const l = document.createElement('link'); l.id = 'retroFonts'; l.rel = 'stylesheet'; l.href = RETRO_FONTS; l.onload = () => document.fonts && document.fonts.ready.then(() => dispatchEvent(new Event('resize'))); document.head.appendChild(l); }
async function apply() {
  label(); R0.classList.toggle('fx-off', !on); R0.classList.toggle('retro', !on); if (!on) retroFonts();
  dispatchEvent(new Event('resize')); // the footer word and big numbers are sized for the letters in use
  if (on) {
    if (!scene3) { loading = loading || build().catch(() => null); scene3 = await loading; if (!scene3) { on = false; label(); return; } }
    if (!on) return;
    scene3.start(); requestAnimationFrame(() => scene3.cv.classList.add('on'));
  } else if (scene3) { scene3.cv.classList.remove('on'); setTimeout(() => { if (!on) scene3.stop(); }, 1200); }
}
if (btn) btn.addEventListener('click', () => { on = !on; ls.set('od_fx', on ? 'on' : 'off'); apply(); });
apply();

// 3D tilt on dashboard tiles and option cards, eased every frame so it glides instead of snapping
const TILT = '.tile,.fopt';
const tilts = new Map(); let tiltRaf = 0, hovered = null, lastT = 0;
function tiltLoop(now) {
  const dt = lastT ? Math.min(now - lastT, 50) : 16.7; lastT = now;
  const k = 1 - Math.pow(0.0004, dt / 1000);
  let busy = false;
  for (const [el, s] of tilts) {
    s.x += (s.tx - s.x) * k; s.y += (s.ty - s.y) * k; s.z += (s.tz - s.z) * k;
    if (Math.abs(s.tx - s.x) + Math.abs(s.ty - s.y) + Math.abs(s.tz - s.z) < 0.01 && s.tx === 0 && s.tz === 0) { el.style.transform = ''; tilts.delete(el); continue; }
    busy = true;
    el.style.transform = `perspective(800px) rotateX(${s.x.toFixed(3)}deg) rotateY(${s.y.toFixed(3)}deg) translate3d(0,0,${s.z.toFixed(2)}px)`;
  }
  tiltRaf = busy ? requestAnimationFrame(tiltLoop) : 0; if (!busy) lastT = 0;
}
const kick = () => { for (const el of tilts.keys()) if (!el.isConnected) tilts.delete(el); if (!tiltRaf) tiltRaf = requestAnimationFrame(tiltLoop); };
const state = el => { let s = tilts.get(el); if (!s) { s = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 }; tilts.set(el, s); } return s; };
document.addEventListener('pointermove', e => {
  if (reduce || e.pointerType === 'touch' || retro()) return;
  const el = e.target.closest && e.target.closest(TILT);
  if (hovered && hovered !== el) { const s = state(hovered); s.tx = s.ty = s.tz = 0; }
  hovered = el;
  if (el) { const r = el.getBoundingClientRect(), s = state(el); s.tx = -((e.clientY - r.top) / r.height - 0.5) * 9; s.ty = ((e.clientX - r.left) / r.width - 0.5) * 11; s.tz = 8; }
  kick();
}, { passive: true });
document.addEventListener('pointerleave', () => { if (hovered) { const s = state(hovered); s.tx = s.ty = s.tz = 0; hovered = null; kick(); } });

// ---------- scrolling: smooth inertia (Lenis) + content rising into view ----------
if (!reduce) {
  // smooth wheel scrolling, a soft, inertial feel (lerp 0.1)
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/lenis@1.1.13/dist/lenis.min.js';
  s.onload = () => {
    if (!window.Lenis) return;
    const lenis = new window.Lenis({ lerp: 0.1, wheelMultiplier: 1, smoothWheel: true, syncTouch: false });
    const loop = t => { lenis.raf(t); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    window.__lenis = lenis;
    // popups, dropdowns and inner tables keep their own native scrolling
    let pq = 0; const prevent = () => { pq = 0; document.querySelectorAll('.modal,.cb ul,.scroll,.dlg,textarea').forEach(el => { if (!el.hasAttribute('data-lenis-prevent')) el.setAttribute('data-lenis-prevent', ''); }); };
    prevent(); new MutationObserver(() => { if (!pq) pq = requestAnimationFrame(prevent); }).observe(document.body, { childList: true, subtree: true });
    // stop page scrolling while a popup is open
    const modal = document.querySelector('.modal');
    if (modal) new MutationObserver(() => modal.classList.contains('on') ? lenis.stop() : lenis.start()).observe(modal, { attributes: true, attributeFilter: ['class'] });
    addEventListener('hashchange', () => lenis.scrollTo(0, { immediate: true }));
  };
  document.head.appendChild(s);

  // reveal: panels below the fold start lowered and faded, then rise in as they scroll into view.
  // Only panels, never table rows or list items: lists with hundreds of rows re-render often, and measuring
  // each row one by one froze the page for seconds. New nodes are gathered and measured once per frame,
  // all reads first, then all writes, so the browser lays the page out once.
  const SEL = '.card,.pane,.upbar,.tiles .tile,.scroll:has(table),.lk,.fopt,.ptile';
  const SKIP = el => el.closest('.modal,.cb,header,.result');
  let batch = [], batchT = 0;
  const flush = () => {
    batchT = 0; const list = batch.splice(0).filter(el => el.isConnected);
    const at = new Map(list.map(el => { const r = el.getBoundingClientRect(); return [el, r.top * 4000 + r.left]; }));
    list.sort((a, b) => at.get(a) - at.get(b));
    list.forEach((el, i) => { const d = Math.min(i, 6) * 50; el.style.transitionDelay = d + 'ms'; el.classList.add('in'); setTimeout(() => { el.style.transitionDelay = ''; if (el.classList.contains('in')) el.classList.add('done'); }, 750 + d); });
  };
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const el = e.target;
      if (e.isIntersecting) { if (!el.classList.contains('in')) { batch.push(el); if (!batchT) batchT = requestAnimationFrame(flush); } }
      else if (e.boundingClientRect.top > innerHeight) el.classList.remove('in', 'done'); // went back below: rise again next time
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
  const seen = new WeakSet(); let roots = [], scanT = 0;
  const scanNow = () => {
    scanT = 0; const found = [];
    for (const root of roots.splice(0)) {
      if (!root.isConnected) continue;
      if (root.matches && root.matches(SEL)) found.push(root);
      if (root.querySelectorAll && root.firstElementChild) found.push(...root.querySelectorAll(SEL));
    }
    const fresh = found.filter(el => !seen.has(el) && !SKIP(el)); fresh.forEach(el => seen.add(el));
    const H = innerHeight, tops = fresh.map(el => { const r = el.getBoundingClientRect(); return r.height === 0 || r.top < H * 0.94; }); // reads
    fresh.forEach((el, i) => { // writes
      // anything already on screen (or hidden) just shows: no flicker when the data refreshes
      if (tops[i]) el.classList.add('rv', 'in', 'now', 'done'); else el.classList.add('rv');
      io.observe(el);
    });
    if (fresh.length) requestAnimationFrame(() => requestAnimationFrame(() => fresh.forEach(el => el.classList.remove('now'))));
  };
  const scan = root => { roots.push(root); if (!scanT) scanT = requestAnimationFrame(scanNow); };
  document.documentElement.classList.add('rv-on');
  scan(document.body);
  new MutationObserver(ms => { for (const m of ms) { for (const n of m.removedNodes) if (n.nodeType === 1 && n.tagName !== 'TR' && n.tagName !== 'TD') { if (n.classList.contains('rv')) io.unobserve(n); if (n.firstElementChild) n.querySelectorAll('.rv').forEach(x => io.unobserve(x)); }
    for (const n of m.addedNodes) if (n.nodeType === 1 && n.tagName !== 'TR' && n.tagName !== 'TD' && n.tagName !== 'LI' && n.tagName !== 'OPTION') scan(n); } }).observe(document.body, { childList: true, subtree: true });
}


// ---------- headings: section label above, last words in the neon gradient ----------
const EYEBROWS = ({
  hub: { 'v-sign-in': 'R&R · Access', 'v-home': 'R&R · Portals', 'v-my-code': 'R&R · My code' },
  od: { 'v-dashboard': 'Dashboard · Live', 'v-scan-poc': 'Counter · Event POCs', 'v-scan-rep': 'Counter · Club volunteers', 'v-records': 'Records · Registers', 'v-club-details': 'Club · Details', 'v-setup': 'Organiser · Settings', 'v-od-lookup': 'Students · OD lookup' },
  tg: { 'v-dashboard': 'Dashboard · Live', 'v-scan': 'Counter · Meal check', 'v-records': 'Records · Served', 'v-log': 'Activity · Log', 'v-setup': 'Organiser · Settings' },
  admin: { 'v-people': 'Admin · Codes', 'v-log': 'Admin · Activity log' }
});
const AN_EYEBROW = { upload: 'Organisers · Uploads', dashboard: 'Analytics · Live', eventreport: 'Reports · Event-wise', committees: 'Reports · Committees', clublookup: 'Clubs · Email lookup', participantmail: 'Mail · Participants', cancelledevents: 'Events · Cancelled', teamcountevents: 'Events · Team count', countadjustments: 'Events · Adjustments', mergedevents: 'Events · Merged', iitnit: 'Reports · IIT/NIT' };
const escH = s => s.replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;');
function dressHeadings() {
  if (document.body.dataset.page === 'analytics') {
    document.querySelectorAll('#anRoot section.page').forEach(sec => {
      const h = sec.querySelector('.page-heading h2'); if (!h) return;
      if (!sec.querySelector('.page-heading .eyebrow')) { const lab = AN_EYEBROW[sec.dataset.page]; if (lab) { const p = document.createElement('p'); p.className = 'eyebrow'; p.innerHTML = '<span class="ln" aria-hidden="true"></span>'; p.appendChild(document.createTextNode(lab)); h.parentElement.insertBefore(p, h); } }
      if (h.querySelector('.gw') || !h.textContent.trim()) return;
      const w = h.textContent.trim().split(/\s+/);
      h.innerHTML = w.length < 2 ? `<span class="gw">${escH(w[0])}</span>` : escH(w.slice(0, -1).join(' ')) + ' <span class="gw">' + escH(w[w.length - 1]) + '</span>';
    });
    return;
  }
  for (const [id, label] of Object.entries(EYEBROWS[document.body.dataset.page] || {})) {
    const v = document.getElementById(id); if (!v) continue;
    if (!v.querySelector(':scope > .eyebrow, :scope .eyebrow.vlab')) {
      const p = document.createElement('p'); p.className = 'eyebrow vlab'; p.innerHTML = '<span class="ln" aria-hidden="true"></span>'; p.appendChild(document.createTextNode(label));
      const h = v.querySelector('h2'); const host = h && h.parentElement !== v && h.parentElement.classList.contains('toolbar') ? h.parentElement : h;
      if (host) host.parentElement.insertBefore(p, host); else v.prepend(p);
    }
  }
  document.querySelectorAll('.view h2').forEach(h => {
    if (h.querySelector('.gw') || !h.textContent.trim()) return;
    const words = h.textContent.trim().split(/\s+/); const n = words.length > 2 ? 2 : 1;
    if (words.length < 2) { h.innerHTML = `<span class="gw">${words[0].replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;')}</span>`; return; }
    const esc = s => s.replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;');
    h.innerHTML = esc(words.slice(0, -n).join(' ')) + ' <span class="gw">' + esc(words.slice(-n).join(' ')) + '</span>';
  });
}
dressHeadings();
let dhq = 0; new MutationObserver(() => { if (!dhq) dhq = requestAnimationFrame(() => { dhq = 0; dressHeadings(); }); }).observe(document.getElementById('rrBody') || document.body, { childList: true, subtree: true, characterData: true });
addEventListener('rr-portal', () => setTimeout(dressHeadings, 0));

// ---------- floating decorations (own drawings), hidden on the two scanning pages ----------
const DECO = {
  vinyl: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="#0b0414" stroke="#00f5ff" stroke-width="2"/><circle cx="32" cy="32" r="22" fill="none" stroke="#ffffff22" stroke-width="1.5"/><circle cx="32" cy="32" r="16" fill="none" stroke="#ffffff1c" stroke-width="1.5"/><circle cx="32" cy="32" r="9" fill="#ff007f"/><circle cx="32" cy="32" r="4" fill="#ffea00"/><circle cx="32" cy="32" r="1.6" fill="#0b0414"/></svg>',
  note: '<svg viewBox="0 0 64 64"><path d="M22 46V14l28-6v32" fill="none" stroke="#b8ff00" stroke-width="4" stroke-linejoin="round"/><ellipse cx="16" cy="47" rx="8" ry="6" fill="#b8ff00"/><ellipse cx="44" cy="41" rx="8" ry="6" fill="#b8ff00"/><path d="M22 22l28-6" stroke="#b8ff00" stroke-width="4"/></svg>',
  guitar: '<svg viewBox="0 0 64 64"><path d="M40 8l6 6-12 14" fill="none" stroke="#ffea00" stroke-width="3" stroke-linecap="round"/><rect x="42" y="4" width="9" height="7" rx="2" transform="rotate(45 46 8)" fill="#ffea00"/><path d="M30 26c-4-4-12-3-14 2-1 3 1 5-1 7-4 3-9 4-9 11 0 7 8 13 14 10 6-2 6-7 9-9 3-2 5 0 8-2 5-3 5-11 1-15z" fill="#ff007f" stroke="#ff7ab8" stroke-width="1.5"/><circle cx="22" cy="42" r="4" fill="#2a0a1e"/><path d="M14 52l6-6" stroke="#fff" stroke-width="1.5"/></svg>',
  trophy: '<svg viewBox="0 0 64 64"><path d="M20 8h24v14a12 12 0 0 1-24 0z" fill="#ffea00"/><path d="M20 12h-8c0 9 4 13 9 14M44 12h8c0 9-4 13-9 14" fill="none" stroke="#ffea00" stroke-width="3"/><rect x="29" y="34" width="6" height="10" fill="#ffd000"/><rect x="20" y="44" width="24" height="7" rx="2" fill="#ffea00"/><path d="M32 13l2 4 4 .6-3 3 .7 4-3.7-2-3.7 2 .7-4-3-3 4-.6z" fill="#0b0414"/></svg>',
  mask: '<svg viewBox="0 0 64 64"><path d="M10 12c14-6 30-6 44 0 1 18-5 36-22 42C15 48 9 30 10 12z" fill="#b8ff00" stroke="#7acc00" stroke-width="1.5"/><ellipse cx="23" cy="26" rx="5" ry="3.5" fill="#0b0414"/><ellipse cx="41" cy="26" rx="5" ry="3.5" fill="#0b0414"/><path d="M21 38c6 6 16 6 22 0" fill="none" stroke="#0b0414" stroke-width="3.5" stroke-linecap="round"/></svg>',
  palette: '<svg viewBox="0 0 64 64"><path d="M32 8C17 8 7 19 7 32c0 12 9 22 20 22 4 0 6-3 5-6-1-4 1-7 5-7h8c7 0 12-5 12-12C57 17 46 8 32 8z" fill="#f2e9ff" stroke="#c9b8ff" stroke-width="1.5"/><circle cx="20" cy="26" r="4" fill="#ff007f"/><circle cx="31" cy="18" r="4" fill="#00f5ff"/><circle cx="43" cy="22" r="4" fill="#b8ff00"/><circle cx="18" cy="38" r="4" fill="#ff5400"/></svg>',
  star: '<svg viewBox="0 0 64 64"><path d="M32 4l5 23 23 5-23 5-5 23-5-23-23-5 23-5z" fill="#00f5ff"/></svg>',
  drum: '<svg viewBox="0 0 64 64"><ellipse cx="32" cy="26" rx="20" ry="7" fill="#fff" stroke="#b8ff00" stroke-width="2"/><path d="M12 26v14c0 4 9 8 20 8s20-4 20-8V26" fill="#b8ff00"/><path d="M12 32l40 0" stroke="#0b0414" stroke-width="2" opacity=".35"/><path d="M8 6l24 18M56 6L32 24" stroke="#ffea00" stroke-width="3" stroke-linecap="round"/></svg>',
  mic: '<svg viewBox="0 0 64 64"><circle cx="32" cy="16" r="10" fill="#e8e8f5" stroke="#00f5ff" stroke-width="1.5"/><path d="M24 24h16l-3 30a5 5 0 0 1-10 0z" fill="#ff007f"/><path d="M26 12h12M25 17h14M26 22h12" stroke="#9a9ab8" stroke-width="1"/></svg>',
  ball: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="#fff" stroke="#0b0414" stroke-width="2"/><path d="M32 20l9 6-3 11H26l-3-11z" fill="#0b0414"/><path d="M32 6v14M41 26l13-4M38 37l8 11M26 37l-8 11M23 26L10 22" stroke="#0b0414" stroke-width="2"/></svg>'
};
const SPOTS = [
  ['vinyl', 3, 16, 64, '-10deg', '14deg', 9, 'rgba(0,245,255,.5)'], ['mask', 92, 14, 58, '-6deg', '8deg', 7, 'rgba(184,255,0,.5)'],
  ['note', 10, 46, 30, '-12deg', '10deg', 6, 'rgba(184,255,0,.5)'], ['guitar', 94, 72, 60, '8deg', '-10deg', 8, 'rgba(255,0,127,.55)'],
  ['star', 26, 22, 22, '0deg', '90deg', 5, 'rgba(0,245,255,.7)'], ['trophy', 2, 78, 56, '-8deg', '6deg', 7.5, 'rgba(255,234,0,.5)'],
  ['palette', 88, 42, 46, '6deg', '-8deg', 8.5, 'rgba(255,255,255,.35)'], ['drum', 72, 88, 50, '-6deg', '8deg', 7, 'rgba(184,255,0,.45)'],
  ['mic', 50, 92, 40, '-10deg', '10deg', 6.5, 'rgba(255,0,127,.5)'], ['ball', 22, 90, 34, '0deg', '160deg', 10, 'rgba(255,255,255,.35)'],
  ['star', 66, 10, 16, '0deg', '-90deg', 4.5, 'rgba(255,0,127,.7)']
];
const deco = document.createElement('div'); deco.className = 'deco'; deco.setAttribute('aria-hidden', 'true');
deco.innerHTML = SPOTS.map(([k, x, y, s, r0, r1, d, g], i) => `<i style="left:${x}%;top:${y}%;--s:${s}px;--r0:${r0};--r1:${r1};--d:${d}s;--g:${g};animation-delay:-${(i * 1.3).toFixed(1)}s">${DECO[k]}</i>`).join('');
document.body.prepend(deco);
const listOf = k => (document.body.dataset[k] || '').split(/\s+/).filter(Boolean);
const decoView = () => { const v = (location.hash || '').replace('#', '').split('?')[0]; const R = document.documentElement; R.classList.toggle('deco-off', listOf('quiet').includes(v)); R.classList.toggle('hero-sm', listOf('small').includes(v)); };
decoView(); addEventListener('hashchange', decoView); addEventListener('rr-portal', () => setTimeout(decoView, 0));
// gentle parallax: decorations drift a little as the page scrolls
if (!reduce) { let dq = 0; addEventListener('scroll', () => { if (dq) return; dq = requestAnimationFrame(() => { dq = 0; deco.style.transform = `translate3d(0,${(-scrollY * 0.06).toFixed(1)}px,0)`; }); }, { passive: true }); }


// ---------- the page reacts to the mouse, like a club light show ----------
if (!reduce) {
  // click anywhere: a neon ring bursts out with a few sparks (the disco ball also spins faster)
  const ZC = ['#00f5ff', '#ff007f', '#b8ff00', '#ffea00'];
  let zi = 0;
  addEventListener('pointerdown', e => {
    if (e.button && e.button !== 0) return;
    if (retro() || e.target.closest && e.target.closest('input,select,textarea,.modal,.scanin')) return;
    const c = ZC[zi++ % ZC.length], frag = document.createDocumentFragment();
    const ring = document.createElement('i'); ring.className = 'zap'; ring.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;--zc:${c}`; frag.appendChild(ring);
    const made = [ring];
    for (let k = 0; k < 6; k++) { const d = document.createElement('i'), a = k / 6 * Math.PI * 2 + Math.random() * .5, r = 26 + Math.random() * 26;
      d.className = 'zap dot'; d.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;--zc:${ZC[(zi + k) % 4]};--dx:${(Math.cos(a) * r).toFixed(1)}px;--dy:${(Math.sin(a) * r).toFixed(1)}px`; frag.appendChild(d); made.push(d); }
    document.body.appendChild(frag);
    setTimeout(() => made.forEach(x => x.remove()), 800);
  }, { passive: true });

  if (!touch) {
    // magnetic buttons, menu links and logo: they lean toward the cursor and spring back
    const MAG = 'button.pri,nav a,.rmark,#fxBtn,#signOut,.homeb,.rtabs button';
    const mags = new Map(); let magRaf = 0, magLast = 0, magEl = null;
    const magLoop = now => {
      const dt = magLast ? Math.min(now - magLast, 50) : 16.7; magLast = now; const k = 1 - Math.pow(0.0008, dt / 1000); let busy = false;
      for (const [el, s] of mags) { if (!el.isConnected) { mags.delete(el); continue; }
        s.x += (s.tx - s.x) * k; s.y += (s.ty - s.y) * k;
        if (s.tx === 0 && s.ty === 0 && Math.abs(s.x) + Math.abs(s.y) < 0.05) { el.style.translate = ''; mags.delete(el); continue; }
        busy = true; el.style.translate = `${s.x.toFixed(2)}px ${s.y.toFixed(2)}px`; }
      magRaf = busy ? requestAnimationFrame(magLoop) : 0; if (!busy) magLast = 0;
    };
    const magKick = () => { if (!magRaf) magRaf = requestAnimationFrame(magLoop); };
    document.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      const el = retro() ? null : e.target.closest && e.target.closest(MAG);
      if (magEl && magEl !== el) { const s = mags.get(magEl); if (s) { s.tx = 0; s.ty = 0; } magEl = null; magKick(); }
      if (!el || el.disabled) return;
      magEl = el; let s = mags.get(el); if (!s) { s = { x: 0, y: 0, tx: 0, ty: 0 }; mags.set(el, s); }
      const r = el.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const f = el.classList.contains('rmark') ? 0.12 : 0.18; s.tx = dx * f; s.ty = dy * (f + 0.12) * 0.7; magKick();
    }, { passive: true });

    // floating decorations: drift with the mouse (each at its own depth) and get pushed away when the cursor comes close.
    // Their resting spots come from their own left / top percentages, so nothing is measured per frame,
    // and the loop stops once they settle.
    const items = SPOTS.map(([, x, y, s0], i) => ({ el: deco.children[i], fx: x / 100, fy: y / 100, half: s0 / 2, depth: 0.4 + (i % 4) * 0.35, x: 0, y: 0 }));
    let px = -9999, py = -9999, dRaf = 0, dLast = 0, vw = innerWidth, vh = innerHeight, small = innerWidth <= 760;
    addEventListener('resize', () => { vw = innerWidth; vh = innerHeight; small = innerWidth <= 760; }, { passive: true });
    const dLoop = now => {
      dRaf = 0;
      if (document.documentElement.classList.contains('deco-off') || retro() || document.hidden) { dLast = 0; return; }
      const dt = dLast ? Math.min(now - dLast, 50) : 16.7; dLast = now; const k = 1 - Math.pow(0.002, dt / 1000);
      const cx = vw / 2, cy = vh / 2, par = -(window.scrollY || 0) * 0.06; let moving = false;
      for (const it of items) {
        const half = small ? 17 : it.half, ex = it.fx * vw + half, ey = it.fy * vh + half + par;
        let tx = (px > -9000 ? (px - cx) : 0) * -0.025 * it.depth, ty = (py > -9000 ? (py - cy) : 0) * -0.025 * it.depth;
        const ddx = ex - px, ddy = ey - py, d = Math.hypot(ddx, ddy) || 1, push = 46 * Math.max(0, 1 - d / 220);
        tx += ddx / d * push; ty += ddy / d * push;
        const nx = it.x + (tx - it.x) * k, ny = it.y + (ty - it.y) * k;
        if (Math.abs(nx - it.x) + Math.abs(ny - it.y) > 0.02) moving = true;
        it.x = nx; it.y = ny; it.el.style.translate = `${nx.toFixed(1)}px ${ny.toFixed(1)}px`;
      }
      if (moving) dRaf = requestAnimationFrame(dLoop); else dLast = 0;
    };
    addEventListener('pointermove', e => { px = e.clientX; py = e.clientY; if (!dRaf) dRaf = requestAnimationFrame(dLoop); }, { passive: true });
    document.addEventListener('pointerleave', () => { px = py = -9999; if (!dRaf) dRaf = requestAnimationFrame(dLoop); });
  }
}
