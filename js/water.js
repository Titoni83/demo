import * as THREE from '../vendor/three.module.js';

/* ------------------------------------------------------------------ */
/*  волны: параметры общие для GLSL и JS (чтобы лодка качалась по воде) */
/* ------------------------------------------------------------------ */
const WAVES = [
  { dx: 1.0, dz: 0.32, k: 1.35, a: 0.045, w: 0.95 },
  { dx: -0.5, dz: 1.0, k: 2.1, a: 0.026, w: 1.35 },
  { dx: 0.8, dz: -0.85, k: 3.6, a: 0.011, w: 2.0 },
  { dx: -0.9, dz: -0.35, k: 6.4, a: 0.0045, w: 2.8 },
].map(w => {
  const l = Math.hypot(w.dx, w.dz);
  return { dx: w.dx / l, dz: w.dz / l, k: w.k, a: w.a, w: w.w };
});

export function waveHeight(x, z, t) {
  let h = 0;
  for (const w of WAVES) {
    h += w.a * Math.sin(w.k * (w.dx * x + w.dz * z) - w.w * t);
  }
  return h;
}

/* ------------------------------------------------------------------ */
/*  небо                                                               */
/* ------------------------------------------------------------------ */
export function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0.00, '#3f83bd');
  grd.addColorStop(0.18, '#6ba6d3');
  grd.addColorStop(0.34, '#9cc4e2');
  grd.addColorStop(0.46, '#c8dded');
  grd.addColorStop(0.505, '#e9f2f8');
  grd.addColorStop(0.55, '#dfeaf1');
  grd.addColorStop(0.62, '#c4d6e0');
  grd.addColorStop(1.00, '#96b3c1');
  g.fillStyle = grd;
  g.fillRect(0, 0, 8, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------------ */
/*  пена под лодкой                                                    */
/* ------------------------------------------------------------------ */
function foamTexture() {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.clearRect(0, 0, s, s);

  /* гало вокруг корпуса */
  const rg = g.createRadialGradient(s / 2, s / 2, s * 0.12, s / 2, s / 2, s * 0.5);
  rg.addColorStop(0, 'rgba(255,255,255,0.30)');
  rg.addColorStop(0.6, 'rgba(255,255,255,0.34)');
  rg.addColorStop(0.88, 'rgba(255,255,255,0.16)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg;
  g.beginPath();
  g.ellipse(s / 2, s / 2, s * 0.5, s * 0.34, 0, 0, Math.PI * 2);
  g.fill();

  /* пузыри и разрывы */
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 1400; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.pow(Math.random(), 0.5) * s * 0.5;
    const x = s / 2 + Math.cos(a) * r;
    const y = s / 2 + Math.sin(a) * r * 0.68;
    const rr = 1 + Math.random() * 9;
    g.beginPath();
    g.arc(x, y, rr, 0, Math.PI * 2);
    g.fillStyle = `rgba(0,0,0,${0.3 + Math.random() * 0.6})`;
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* ------------------------------------------------------------------ */
/*  шейдеры воды                                                       */
/* ------------------------------------------------------------------ */
const bigWaves = WAVES.map(w => `
  { float ph = ${w.k.toFixed(3)} * dot(vec2(${w.dx.toFixed(4)}, ${w.dz.toFixed(4)}), p) - ${w.w.toFixed(3)} * uTime;
    h += ${w.a.toFixed(4)} * sin(ph); }`).join('');

const waveChunk = `
uniform float uTime;
uniform vec3 uCamPos;
float bigWaves(vec2 p) {
  float h = 0.0;
  ${bigWaves}
  return h;
}
/* мелкая рябь: гаснет вдали, чтобы не было муара */
float ripple(vec2 p, float damp) {
  float r1 = sin(p.x * 3.1 + p.y * 1.7 + uTime * 0.9) * sin(p.x * -1.3 + p.y * 2.9 - uTime * 0.7);
  float r2 = sin(p.x * 6.7 - uTime * 1.4 + p.y * 4.1) * cos(p.y * 5.3 + p.x * 2.2 - uTime * 1.1);
  float r3 = sin((p.x + p.y) * 9.7 + uTime * 1.8) * sin((p.x - p.y) * 7.3 - uTime * 1.5);
  return (r1 * 0.024 + r2 * 0.013 + r3 * 0.006) * damp;
}
float surface(vec2 p, float damp) {
  return bigWaves(p) + ripple(p, damp);
}
`;

const vert = `
${waveChunk}
varying vec3 vWorld;
varying float vH;
void main() {
  vec3 p = position;
  vec2 xz = p.xz + uCamPos.xz * 0.0;
  float d = length(uCamPos.xz - xz);
  float damp = smoothstep(90.0, 10.0, d);
  float h = surface(xz, damp);
  p.y += h;
  vH = h;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const frag = `
${waveChunk}
uniform vec3 uSun;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSkyTop;
uniform vec3 uSkyLow;
uniform vec3 uFog;
uniform vec3 uFoamCol;
uniform float uFadeStart;
uniform float uFadeEnd;
varying vec3 vWorld;
varying float vH;

void main() {
  vec2 p = vWorld.xz;
  float dist = length(uCamPos.xz - p);
  float damp = smoothstep(90.0, 10.0, dist);

  /* нормаль по конечным разностям — учитывает и волны, и рябь */
  float e = 0.07;
  float hL = surface(p - vec2(e, 0.0), damp);
  float hR = surface(p + vec2(e, 0.0), damp);
  float hD = surface(p - vec2(0.0, e), damp);
  float hU = surface(p + vec2(0.0, e), damp);
  vec3 N = normalize(vec3((hL - hR) / (2.0 * e), 1.0, (hD - hU) / (2.0 * e)));

  vec3 V = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  fres = mix(0.02, 1.0, fres);

  vec3 R = reflect(-V, N);
  vec3 sky = mix(uSkyLow, uSkyTop, clamp(R.y * 1.9, 0.0, 1.0));

  vec3 L = normalize(uSun);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float sharp = pow(ndh, 420.0) * 1.9;
  float wide = pow(ndh, 48.0) * 0.22;

  float crest = clamp((vH + 0.055) * 8.0, 0.0, 1.0);
  vec3 body = mix(uDeep, uShallow, crest);

  vec3 col = mix(body, sky, fres * 0.88);
  col += vec3(1.0, 0.97, 0.9) * (sharp + wide);

  /* светлая пена на гребнях вблизи */
  float foamCrest = smoothstep(0.030, 0.052, vH) * damp;
  col = mix(col, uFoamCol, foamCrest * 0.28);

  col = mix(col, uFog, smoothstep(uFadeStart, uFadeEnd, dist));

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createOcean() {
  const size = 240;
  const geo = new THREE.PlaneGeometry(size, size, 360, 360);
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingSphere();

  const uniforms = {
    uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(0.42, 0.55, 0.72).normalize() },
    uDeep: { value: new THREE.Color('#123f52') },
    uShallow: { value: new THREE.Color('#3e90a4') },
    uSkyTop: { value: new THREE.Color('#8cbad9') },
    uSkyLow: { value: new THREE.Color('#e8f2f8') },
    uFog: { value: new THREE.Color('#d3e3ee') },
    uFoamCol: { value: new THREE.Color('#dfeef5') },
    uCamPos: { value: new THREE.Vector3() },
    uFadeStart: { value: 26 },
    uFadeEnd: { value: 84 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vert,
    fragmentShader: frag,
    fog: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  const foam = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: foamTexture(),
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      blending: THREE.NormalBlending,
    })
  );
  foam.rotation.x = -Math.PI / 2;
  foam.renderOrder = 2;

  return {
    mesh,
    foam,
    uniforms,
    update(t, camera, boatSize, boatState) {
      uniforms.uTime.value = t;
      uniforms.uCamPos.value.copy(camera.position);

      if (boatSize) {
        foam.scale.set(boatSize.length * 1.55, boatSize.width * 2.2, 1);
        foam.position.set(boatState.x, 0.03, boatState.z);
        foam.rotation.z = -boatState.heading;
        foam.material.opacity = 0.2 + Math.sin(t * 1.3) * 0.035;
      }
    },
  };
}
