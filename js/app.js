import * as THREE from '../vendor/three.module.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { createOcean, skyTexture, waveHeight } from './water.js';

const C = window.BOAT_CONFIG;
const DEBUG = new URLSearchParams(location.search).has('debug');
const $ = (s, r = document) => r.querySelector(s);
const rub = v => Math.round(v).toLocaleString('ru-RU') + ' ₽';

/* ------------------------------------------------------------------ */
/*  состояние                                                          */
/* ------------------------------------------------------------------ */
const S = {
  color: 'original',
  furn: 'original',
  motor: '',
  opts: new Set(),
  rot: true, auto: false, dim: false, env: 'water',
  ready: false,
};

const allItems = C.groups.flatMap(g => g.items);
const itemById = id => allItems.find(i => i.id === id);
const colorById = id => C.colors.find(c => c.id === id) || C.colors[0];
const furnById = id => C.furniture.find(f => f.id === id) || C.furniture[0];

/* ------------------------------------------------------------------ */
/*  сцена                                                              */
/* ------------------------------------------------------------------ */
const canvas = $('#canvas');
const view = canvas.parentElement;
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
} catch (err) {
  document.getElementById('load').innerHTML = '<div style="text-align:center;max-width:320px"><b style="color:#ec1c24">Браузер не поддерживает WebGL</b><p style="font-size:12px;margin:6px 0 0">Откройте страницу в актуальном Chrome, Edge или Firefox с включённым аппаратным ускорением.</p></div>';
  throw err;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#eef1f5');

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
camera.position.set(8, 4.6, 8.6);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 3;
controls.maxDistance = 34;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.target.set(0, 0.55, 0);
/* пользователь сам двигал камеру — тогда не перекадровываем при resize */
let userMoved = false;
controls.addEventListener('start', () => { userMoved = true; });

const hemi = new THREE.HemisphereLight('#ffffff', '#c2c6cd', 1.05);
scene.add(hemi);
const key = new THREE.DirectionalLight('#ffffff', 2.1);
key.position.set(6, 12, 8);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
const sc = key.shadow.camera;
sc.left = -8; sc.right = 8; sc.top = 8; sc.bottom = -8; sc.near = 1; sc.far = 46;
key.shadow.bias = -0.0008;
key.shadow.radius = 3;
scene.add(key);
const fill = new THREE.DirectionalLight('#dfe8ff', 0.7);
fill.position.set(-8, 5, -7);
scene.add(fill);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(30, 64),
  new THREE.MeshStandardMaterial({ color: '#e4e7ec', roughness: 0.96, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const ocean = createOcean();
const waterGroup = new THREE.Group();
waterGroup.visible = false;
waterGroup.add(ocean.mesh);
waterGroup.add(ocean.foam);
scene.add(waterGroup);

const sky = skyTexture();
const studioBg = new THREE.Color('#eef1f5');
scene.fog = new THREE.Fog('#cfe1ec', 55, 160);
scene.fog.near = 1e9;
let boatSize = null;

const dimGroup = new THREE.Group();
dimGroup.visible = false;
scene.add(dimGroup);

const boat = new THREE.Group();
scene.add(boat);

/* ------------------------------------------------------------------ */
/*  загрузка модели                                                    */
/* ------------------------------------------------------------------ */
const mats = [];

new GLTFLoader().load('assets/model.glb?v=2', gltf => {
  const root = gltf.scene;

  /* линии в GLB — технические кривые (малиновые/циановые заготовки печати).
     Они искажают габариты модели, поэтому удаляем их из сцены, а не прячем. */
  const junk = [];
  root.traverse(o => { if (o.isLine || o.isPoints) junk.push(o); });
  junk.forEach(o => { if (o.parent) o.parent.remove(o); });

  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    list.forEach(m => {
      if (!m || mats.includes(m)) return;
      const raw = (m.name || '').toLowerCase().replace(/^\//, '').trim();
      m.userData.key = raw.replace(/\s*\[imported\]$/, '');
      m.userData.dup = /\[imported\]/.test(raw);
      m.userData.origColor = m.color ? m.color.clone() : null;
      if ('roughness' in m) m.userData.origRough = m.roughness;
      if ('metalness' in m) m.userData.origMetal = m.metalness;

      /* оставляем только одну правку: убираем глянец/лакировку и просвечивание.
         roughness, metalness, нормали и окружение — как в исходном GLB */
      if ('transmission' in m) m.transmission = 0;
      if ('clearcoat' in m) m.clearcoat = 0;
      if ('clearcoatRoughness' in m) m.clearcoatRoughness = 0;
      if ('sheen' in m) m.sheen = 0;
      if ('iridescence' in m) m.iridescence = 0;
      m.needsUpdate = true;

      mats.push(m);
    });
  });

  /* Старая правка для Mark-370_005 (безымянные вёсла) не нужна:
     в mark-boat.glb вёсла уже чёрные (veslo_black / metall_veslo). */

  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = 5.4 / Math.max(size.x, size.z);
  root.scale.setScalar(s);
  root.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  boat.add(root);

  const b2 = new THREE.Box3().setFromObject(root);
  boatSize = { length: b2.max.x - b2.min.x, width: b2.max.z - b2.min.z };
  boat.position.y = -(b2.max.y - b2.min.y) * 0.22;

  buildDimensions(b2);
  applyColors();

  if (DEBUG) {
    window.__scene = scene;
    window.__boat = root;
    window.__mats = mats;
    window.__camera = camera;
    window.__controls = controls;
  }
  /* убираем плашку ДО первого рендера: пока она накрывает канвас,
     браузер не перекрашивает сцену и кадр виден только после переключения */
  const loadEl0 = document.getElementById('load');
  if (loadEl0) { loadEl0.style.display = 'none'; loadEl0.hidden = true; }
  resize();
  S.ready = true;
  if (DEBUG) window.__ready = true;

  /* 3D-модель приходит асинхронно, уже после первичной раскладки страницы. */
  resize();
  fitCamera();
  renderer.render(scene, camera);

  /* Канвас, который был накрыт плашкой загрузки, браузер не перекрашивает,
     пока не изменится размер. Сначала рисуем готовый кадр, потом убираем плашку. */
  requestAnimationFrame(() => {
    resize();
    fitCamera();
    renderer.render(scene, camera);
    const loadEl = document.getElementById('load');
    loadEl.style.display = 'none';
    loadEl.hidden = true;
    loadEl.setAttribute('aria-hidden', 'true');
    resize();
    fitCamera();
    renderer.render(scene, camera);
  });
}, undefined, err => {
  console.error(err);
  $('#load').innerHTML = '<div style="text-align:center"><b style="color:#ec1c24">Не удалось загрузить 3D-модель</b>' +
    '<p style="font-size:12px;max-width:280px;margin:6px 0 0">Файл <code>assets/model.glb</code> должен открываться по http. ' +
    'Запустите <code>start.cmd</code> в папке проекта.</p></div>';
});

/* ------------------------------------------------------------------ */
/*  перекраска                                                         */
/* ------------------------------------------------------------------ */
const shade = (hex, k) => {
  const c = new THREE.Color(hex);
  const hsl = {};
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l * k, 0, 1));
  return c;
};

function applyColors() {
  const col = colorById(S.color);
  const furn = furnById(S.furn);
  const recolour = !col.orig;
  const refurn = !furn.orig;
  const A = col.a;
  const B = col.b || (A ? shade(A, 0.68).getStyle() : null);
  /* второй цвет пары — только если он реально задан в палитре */
  const accent = col.b;

  mats.forEach(m => {
    /* 1. всегда возвращаемся к цвету из файла */
    if (m.color && m.userData.origColor) m.color.copy(m.userData.origColor);
    m.needsUpdate = true;

    const k = m.userData.key || '';

    /* 2. баллон: в mark-boat.glb это ballon_centre / ballon_front,
          в старой модели — /Ballon и /Ballon [imported] */
    if (recolour) {
      if (k === 'ballon') m.color.set(m.userData.dup ? B : A);
      else if (k.indexOf('ballon') === 0) m.color.set(A);
      else if (k === 'red') m.color.set(B);
      else if (k === 'concevic' && accent) m.color.set(accent);
    }

    /* 3. фурнитура: ручки, крепления, ликтрос */
    if (refurn) {
      if (k === 'furnitur' || k === 'furnitur_p2' || k === 'ручки' || k === 'вксла') m.color.set(furn.a);
      else if (k === 'tranec' || k === 'ликтрос' || k === 'lictross' || k === 'концевики') m.color.set(furn.b || '#8a8d92');
    }
  });
}
let camAnim = null;
let baseDist = 12;
/* Дистанция, при которой модель гарантированно влезает в кадр:
   учитывает и вертикальный, и горизонтальный угол обзора, поэтому
   лодка не обрезается ни на широком экране, ни на узком телефоне. */
function frameDistance(box) {
  const size = box.getSize(new THREE.Vector3());
  const radius = 0.5 * Math.hypot(size.x, size.y, size.z);
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(camera.aspect, 0.2));
  const fov = Math.min(vFov, hFov);
  return (radius / Math.sin(fov / 2)) * 0.98;
}

function fitCamera(dur = 0) {
  const b = new THREE.Box3().setFromObject(boat);
  if (!isFinite(b.min.x) || b.isEmpty()) return;
  const center = b.getCenter(new THREE.Vector3());
  const dist = frameDistance(b);
  baseDist = dist;
  const dir = new THREE.Vector3(0.62, 0.38, 0.66).normalize();
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  controls.update();
  if (dur) animateCam({ pos: camera.position.clone(), tgt: center.clone() }, dur);
  updateZoomLabel();
}

function animateCam(v, dur = 0.8) {
  camAnim = {
    from: { pos: camera.position.clone(), tgt: controls.target.clone() },
    to: { pos: v.pos.clone(), tgt: v.tgt.clone() },
    t0: performance.now(), dur: dur * 1000,
  };
}

function viewPoint(kind) {
  const b = new THREE.Box3().setFromObject(boat);
  const c = b.getCenter(new THREE.Vector3());
  const d = frameDistance(b);
  const dirs = {
    iso:     [0.62, 0.38, 0.66],
    bow:     [1.0, 0.16, 0.001],
    side:    [0.001, 0.12, 0.99],
    stern:   [-1.0, 0.2, 0.001],
    top:     [0.001, 1.0, 0.001],
    cockpit: [0.55, 0.62, 0.56],
  };
  const dir = new THREE.Vector3(...(dirs[kind] || dirs.iso)).normalize();
  return { pos: c.clone().addScaledVector(dir, d), tgt: c };
}

/* ------------------------------------------------------------------ */
/*  габариты                                                           */
/* ------------------------------------------------------------------ */
function buildDimensions(box) {
  dimGroup.clear();
  const size = box.getSize(new THREE.Vector3());
  const cx = box.getCenter(new THREE.Vector3()).x;
  const y = box.min.y + 0.01;

  const lineMat = new THREE.LineBasicMaterial({ color: '#ec1c24', depthTest: false, transparent: true });
  const mkLine = (ax, az, bx, bz) => {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(ax, y, az), new THREE.Vector3(bx, y, bz),
    ]);
    const l = new THREE.Line(g, lineMat);
    l.renderOrder = 999;
    dimGroup.add(l);
  };

  const zSide = box.max.z + 0.45;
  mkLine(box.min.x, zSide, box.max.x, zSide);
  mkLine(box.min.x, zSide - 0.18, box.min.x, zSide + 0.18);
  mkLine(box.max.x, zSide - 0.18, box.max.x, zSide + 0.18);
  const l1 = makeLabel(`Длина ${Math.round(3730)} мм`);
  l1.position.set(cx, y + 0.28, zSide);
  dimGroup.add(l1);

  mkLine(box.min.x + 0.35, box.min.z, box.min.x + 0.35, box.max.z);
  const l2 = makeLabel('Ширина 1 730 мм');
  l2.position.set(box.min.x + 0.35, y + 0.28, box.min.z - 0.35);
  dimGroup.add(l2);

  const l3 = makeLabel('Высота борта 570 мм');
  l3.position.set(box.max.x - 0.4, y + 0.95, zSide);
  dimGroup.add(l3);
}

function makeLabel(text) {
  const cv = document.createElement('canvas');
  const pad = 24, fs = 54;
  const ctx0 = cv.getContext('2d');
  ctx0.font = `700 ${fs}px Inter, Segoe UI, Arial`;
  const w = Math.ceil(ctx0.measureText(text).width) + pad * 2;
  cv.width = w; cv.height = 104;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ec1c24';
  roundRect(ctx, 0, 0, w, 104, 28);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${fs}px Inter, Segoe UI, Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, 54);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = 0.3;
  sp.scale.set(h * (w / 104), h, 1);
  sp.renderOrder = 1000;
  return sp;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ------------------------------------------------------------------ */
/*  цикл рендера                                                       */
/* ------------------------------------------------------------------ */
let autoAngle = 0;
const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  /* страховка от пропущенного ResizeObserver: канвас всегда равен области */
  if (view.clientWidth !== lastW || view.clientHeight !== lastH) resize();
  const dt = Math.min(clock.getDelta(), 0.05);

  if (camAnim) {
    const p = Math.min(1, (performance.now() - camAnim.t0) / camAnim.dur);
    const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    camera.position.lerpVectors(camAnim.from.pos, camAnim.to.pos, e);
    controls.target.lerpVectors(camAnim.from.tgt, camAnim.to.tgt, e);
    if (p >= 1) camAnim = null;
  }

  if (S.auto && !camAnim) {
    autoAngle += dt * 0.32;
    /* радиус берём по горизонтали: полная 3D-дистанция давала спираль
       и постепенное приближение камеры */
    const off = camera.position.clone().sub(controls.target);
    const horiz = Math.hypot(off.x, off.z);
    const h = off.y;
    camera.position.set(
      controls.target.x + Math.sin(autoAngle) * horiz,
      controls.target.y + h,
      controls.target.z + Math.cos(autoAngle) * horiz
    );
  }

  const t = performance.now() * 0.001;
  if (waterGroup.visible) {
    const L = boatSize ? boatSize.length * 0.45 : 2.2;
    const W = boatSize ? boatSize.width * 0.42 : 0.9;
    const hBow = waveHeight(L, 0, t);
    const hStern = waveHeight(-L, 0, t);
    const hPort = waveHeight(0, W, t);
    const hStb = waveHeight(0, -W, t);
    const hC = waveHeight(0, 0, t);
    const bob = (hBow + hStern + hPort + hStb + hC * 2) / 6;
    boat.position.y = bob;
    boat.rotation.z = (hPort - hStb) * 0.55;
    boat.rotation.x = (hBow - hStern) * 0.35;
    boat.position.x = (hPort - hStb) * 0.25;
    ocean.update(t, camera, boatSize, { x: 0, z: 0, heading: 0 });
  } else {
    boat.position.y *= 0.9;
    boat.position.x *= 0.9;
    boat.rotation.z *= 0.9;
    boat.rotation.x *= 0.9;
  }

  controls.update();
  renderer.render(scene, camera);
}

let lastAspect = 0;
let lastW = 0, lastH = 0;
function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  if (!w || !h) return;
  /* renderer.setSize с updateStyle=false оставлял CSS-размер канваса
     дефолтным (300x150), поэтому первая отрисовка уходила мимо области.
     Третий аргумент true синхронизирует стиль канваса с реальным размером. */
  renderer.setSize(w, h, false);
  lastW = w; lastH = h;
  const a = w / h;
  if (Math.abs(a - lastAspect) > 0.001) {
    lastAspect = a;
    camera.aspect = a;
    camera.updateProjectionMatrix();
    /* если камеру ещё не трогали, при смене пропорций перекадровываем:
       иначе на узком экране лодка окажется за краем кадра */
    if (!userMoved) fitCamera();
  }
}
requestAnimationFrame(tick);

/* Страховка от «пустого» первого кадра: ResizeObserver срабатывает по своей
   частоте, а модель приходит асинхронно. Несколько ранних пересчётов
   гарантируют, что канвас получил реальный размер до первого рендера. */
[0, 50, 150, 400, 1000].forEach(ms => setTimeout(() => {
  resize();
  if (S.ready) renderer.render(scene, camera);
}, ms));
new ResizeObserver(() => { resize(); }).observe(view);
/* окно может менять размер без срабатывания observer (мобильные браузеры, DevTools) */
window.addEventListener('resize', () => resize());
/* последняя страховка: даже если событий нет (фоновая вкладка, превью),
   раз в полсекунды сверяем размеры и пересчитываем буфер */
setInterval(() => { if (view.clientWidth !== lastW || view.clientHeight !== lastH) resize(); }, 500);
resize();
/* первый принудительный кадр: без него браузер держит канвас пустым,
   пока не произойдёт изменение размера */
renderer.render(scene, camera);

/* если модель так и не пришла — показываем понятный текст вместо вечного спиннера */
setTimeout(() => {
  if (S.ready) return;
  const el = document.getElementById('load');
  if (!el || el.hidden) return;
  el.innerHTML = '<div style="max-width:320px;text-align:center"><b style="color:#ec1c24">Модель не загрузилась</b>' +
    '<p style="font-size:12px;margin:8px 0 0">Откройте страницу через <code>start.cmd</code> (http://127.0.0.1:8123/) и обновите её.</p></div>';
}, 20000);

/* подстраховка: пересчёт после полной загрузки страницы и при возврате
   из фоновой вкладки, где браузер мог приостановить отрисовку */
window.addEventListener('load', () => setTimeout(() => { resize(); if (S.ready) renderer.render(scene, camera); }, 60));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { resize(); if (S.ready) renderer.render(scene, camera); }
});

/* ------------------------------------------------------------------ */
/*  ссылка на комплектацию                                             */
/* ------------------------------------------------------------------ */
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get('c') && C.colors.some(c => c.id === p.get('c'))) S.color = p.get('c');
  if (p.get('f') && C.furniture.some(f => f.id === p.get('f'))) S.furn = p.get('f');
  /* старые ссылки со стандартными цветами открываем как в исходном файле */
  if (!p.get('c')) S.color = 'original';
  if (!p.get('f')) S.furn = 'original';
  if (p.get('m') && C.motors.some(m => m.id === p.get('m'))) S.motor = p.get('m');
  if (p.get('o')) p.get('o').split(',').forEach(id => {
    if (allItems.some(i => i.id === id)) S.opts.add(id);
  });
}
function writeHash() {
  const p = new URLSearchParams();
  p.set('c', S.color);
  p.set('f', S.furn);
  if (S.motor) p.set('m', S.motor);
  if (S.opts.size) p.set('o', [...S.opts].join(','));
  history.replaceState(null, '', '#' + p.toString());
}
readHash();

/* смена hash без перезагрузки (ссылка из мессенджера в открытой вкладке,
   кнопки «назад/вперёд») должна применять комплектацию */
window.addEventListener('hashchange', () => {
  S.opts.clear();
  S.motor = '';
  readHash();
  refreshUI();

});

/* ------------------------------------------------------------------ */
/*  панель                                                             */
/* ------------------------------------------------------------------ */
$('#mName').textContent = C.model.name;
$('#mType').textContent = C.model.type;
$('#mSize').textContent = C.model.size;
$('#mNote').textContent = C.model.note;
$('#title').textContent = C.model.name;
$('#mBase').innerHTML = C.model.base.map(x => `<li>${x}</li>`).join('');
$('#mPrice').innerHTML = `${rub(C.model.priceSale)} <s style="font-size:13px;font-weight:500">${rub(C.model.price)}</s>`;

function renderColors() {
  $('#colors').innerHTML = C.colors.map(c => {
    const bg = c.b ? `linear-gradient(to bottom, ${c.a} 0 50%, ${c.b} 50% 100%)` : c.a;
    return `<button type="button" role="radio" aria-checked="${c.id === S.color}" tabindex="${c.id === S.color ? 0 : -1}" data-c="${c.id}" aria-label="${c.name}">
      <i style="background:${bg}"></i><span>${c.name}</span></button>`;
  }).join('');
  $('#colorName').textContent = colorById(S.color).name;
}

function renderFurn() {
  $('#furn').innerHTML = C.furniture.map(f => {
    const bg = f.b ? `linear-gradient(to right, ${f.a} 0 50%, ${f.b} 50% 100%)` : f.a;
    return `<button type="button" role="radio" aria-checked="${f.id === S.furn}" tabindex="${f.id === S.furn ? 0 : -1}" data-f="${f.id}"><i style="background:${bg}"></i>${f.name}</button>`;
  }).join('');
}

function renderMotors() {
  $('#motors').innerHTML = C.motors.map(m =>
    `<button type="button" role="radio" aria-checked="${m.id === S.motor}" tabindex="${m.id === S.motor ? 0 : -1}" data-m="${m.id}">${m.name}</button>`
  ).join('');
}

function renderGroups() {
  $('#groups').innerHTML = C.groups.map((g, gi) => `
    <section class="blk">
      <h2><i>0${gi + 5}</i>${g.title}<span class="cnt" data-cnt="${gi}"></span></h2>
      ${g.items.map(i => `
        <button type="button" class="opt" data-o="${i.id}" aria-pressed="${S.opts.has(i.id)}">
          <b>${i.name}</b><em>+${rub(i.price)}</em>
          <span class="sw" aria-hidden="true"></span>
          <small>${i.qty}${i.hint ? ' · ' + i.hint : ''}</small>
        </button>`).join('')}
    </section>`).join('');
}

$('#colors').addEventListener('click', e => {
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  S.color = b.dataset.c;
  applyColors(); renderColors(); sync();
});

$('#furn').addEventListener('click', e => {
  const b = e.target.closest('button[data-f]');
  if (!b) return;
  S.furn = b.dataset.f;
  applyColors(); renderFurn(); sync();
});

$('#motors').addEventListener('click', e => {
  const b = e.target.closest('button[data-m]');
  if (!b) return;
  S.motor = b.dataset.m;
  const m = C.motors.find(x => x.id === S.motor);
  $('#motorNote').textContent = m && m.note
    ? `Выбрано: ${m.name} — ${m.note}.`
    : 'Без мотора. Рекомендуемая мощность — 10–15 л.с., максимум 20 л.с.';
  renderMotors(); sync();
});

$('#groups').addEventListener('click', e => {
  const b = e.target.closest('button[data-o]');
  if (!b) return;
  const id = b.dataset.o;
  const it = itemById(id);
  if (!it) return;
  if (S.opts.has(id)) S.opts.delete(id);
  else {
    S.opts.add(id);
    if (it.off) S.opts.delete(it.off);
  }
  b.setAttribute('aria-pressed', String(S.opts.has(id)));
  if (it.off) {
    const o = document.querySelector(`[data-o="${it.off}"]`);
    if (o) o.setAttribute('aria-pressed', 'false');
  }
  sync();
});

$('#specs').innerHTML = C.specs.map(([k, v]) => `<li><span>${k}</span><span>${v}</span></li>`).join('');

function sync() {
  const optsSum = [...S.opts].reduce((s, id) => s + (itemById(id)?.price || 0), 0);
  const base = C.model.priceSale;
  const disc = optsSum * C.discountOptions;
  const total = base + optsSum - disc;

  $('#total').textContent = rub(total);
  $('#tOldRow').hidden = !optsSum;
  if (optsSum) $('#tOldRow').querySelector('b').textContent = rub(C.model.price + optsSum);
  $('#tDiscRow').hidden = !optsSum;
  if (optsSum) $('#tDisc').textContent = `−${rub(disc)}`;
  $('#tnote').textContent = `Лодка ${rub(base)} (без скидки ${rub(C.model.price)})`
    + (optsSum ? ` · опции ${rub(optsSum)} со скидкой 15%: ${rub(optsSum - disc)}` : ' · опции не выбраны');

  $('#comp').innerHTML = [
    `<li><span>Лодка Mark 370</span><span>${rub(base)}</span></li>`,
    ...[...S.opts].map(id => {
      const it = itemById(id);
      return `<li><span>${it.name}</span><span>${rub(it.price)}</span></li>`;
    }),
    ...(optsSum ? [`<li><span>Скидка 15% на опции</span><span>−${rub(disc)}</span></li>`] : []),
    `<li><span>Цвет</span><span>${colorById(S.color).name}</span></li>`,
    `<li><span>Фурнитура</span><span>${furnById(S.furn).name}</span></li>`,
    `<li><span>Мотор</span><span>${C.motors.find(m => m.id === S.motor).name}</span></li>`,
  ].join('');

  const cnt = S.opts.size;
  $('#summary').textContent = `цвет: ${colorById(S.color).name} · ${cnt ? cnt + ' доп. опц.' : 'без доп. опций'}`;

  C.groups.forEach((g, gi) => {
    const n = g.items.filter(i => S.opts.has(i.id)).length;
    const el = document.querySelector(`[data-cnt="${gi}"]`);
    if (el) el.textContent = n ? `${n} выбрано` : '';
  });

  $('#sumBox').textContent = `Итого: ${rub(total)} · ${colorById(S.color).name} · ${C.motors.find(m => m.id === S.motor).name}`;
  writeHash();
}

/* ------------------------------------------------------------------ */
/*  инструменты                                                        */
/* ------------------------------------------------------------------ */
$('#views').addEventListener('click', e => {
  const b = e.target.closest('button[data-view]');
  if (!b) return;
  S.auto = false;
  $('#mAuto').classList.remove('on');
  $('#mAuto').setAttribute('aria-pressed', 'false');
  const p = viewPoint(b.dataset.view);
  animateCam(p, 0.85);
  [...$('#views').children].forEach(x => {
    const on = x === b;
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', String(on));
  });
});

$('#mRot').addEventListener('click', e => {
  S.rot = !S.rot;
  controls.enableRotate = S.rot;
  e.currentTarget.classList.toggle('on', S.rot);
  e.currentTarget.setAttribute('aria-pressed', String(S.rot));
});

$('#mAuto').addEventListener('click', e => {
  S.auto = !S.auto;
  if (S.auto) {
    autoAngle = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
  }
  e.currentTarget.classList.toggle('on', S.auto);
  e.currentTarget.setAttribute('aria-pressed', String(S.auto));
});

$('#mDim').addEventListener('click', e => {
  if (S.env === 'water') return;
  S.dim = !S.dim;
  dimGroup.visible = S.dim;
  e.currentTarget.classList.toggle('on', S.dim);
  e.currentTarget.setAttribute('aria-pressed', String(S.dim));
});

function setEnv(kind) {
  const isWater = kind === 'water';
  S.env = isWater ? 'water' : 'studio';

  waterGroup.visible = isWater;
  ground.visible = !isWater;
  [...document.querySelector('.envs').children].forEach(x => {
    const on = x.dataset.env === S.env;
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', String(on));
  });

  if (isWater) {
    S.dim = false;
    dimGroup.visible = false;
    const dimBtn = document.getElementById('mDim');
    dimBtn.classList.remove('on');
    dimBtn.setAttribute('aria-pressed', 'false');
    dimBtn.disabled = true;
    dimBtn.title = 'Габариты доступны в студии';
    scene.background = sky;
    scene.fog.near = 26; scene.fog.far = 88;
    hemi.intensity = 1.5;
    hemi.color.set('#eaf4ff');
    hemi.groundColor.set('#5d8ea0');
    key.intensity = 3.1;
    key.color.set('#fff4e2');
    fill.intensity = 0.5;
    renderer.toneMappingExposure = 1.02;
  } else {
    dimGroup.visible = S.dim;
    const dimBtn = document.getElementById('mDim');
    dimBtn.disabled = false;
    dimBtn.title = 'Габариты';
    scene.background = studioBg;
    scene.fog.near = 1e9; scene.fog.far = 1e10;
    hemi.intensity = 1.05;
    hemi.color.set('#ffffff');
    hemi.groundColor.set('#c2c6cd');
    key.intensity = 2.1;
    key.color.set('#ffffff');
    fill.intensity = 0.7;
    renderer.toneMappingExposure = 1.15;
  }
}

document.querySelector('.envs').addEventListener('click', e => {
  const b = e.target.closest('button[data-env]');
  if (!b) return;
  setEnv(b.dataset.env);
  if (S.ready) { resize(); fitCamera(0.5); }
});

/* по умолчанию лодка открывается на воде */
setEnv('water');

function updateZoomLabel() {
  const r = camera.position.distanceTo(controls.target);
  const pct = Math.round(THREE.MathUtils.clamp((baseDist / r) * 100, 20, 400));
  $('#zoomVal').textContent = pct + '%';
}

function zoom(dir) {
  const off = camera.position.clone().sub(controls.target);
  const r = THREE.MathUtils.clamp(off.length() * (dir > 0 ? 0.84 : 1.19), controls.minDistance, controls.maxDistance);
  camera.position.copy(controls.target).add(off.setLength(r));
  controls.update();
  updateZoomLabel();
}
$('#zIn').addEventListener('click', () => zoom(-1));
$('#zOut').addEventListener('click', () => zoom(1));
canvas.addEventListener('wheel', () => setTimeout(updateZoomLabel, 40), { passive: true });

$('#mShare').addEventListener('click', async () => {
  writeHash();
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    toast('Ссылка на комплектацию скопирована');
  } catch {
    toast('Ссылка в адресной строке — скопируйте её вручную');
  }
});

/* смета на печать */
function estimateHTML() {
  const optsSum = [...S.opts].reduce((s, id) => s + (itemById(id)?.price || 0), 0);
  const disc = optsSum * C.discountOptions;
  const total = C.model.priceSale + optsSum - disc;
  const rows = [...S.opts].map(id => {
    const it = itemById(id);
    return `<tr><td>${it.name}</td><td>${it.qty}</td><td>${rub(it.price)}</td></tr>`;
  }).join('') || '<tr><td colspan="3" style="color:#888">Доп. оборудование не выбрано</td></tr>';
  const discRow = optsSum
    ? `<tr><td>Скидка 15% на доп. оборудование</td><td>—</td><td>−${rub(disc)}</td></tr>`
    : '';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Смета Mark 370</title>
<style>
body{font:14px/1.55 "Segoe UI",Arial,sans-serif;color:#333;max-width:720px;margin:36px auto;padding:0 18px}
h1{font-size:22px;margin:0 0 2px;color:#212121}.sub{color:#777;font-size:12px;margin:0 0 18px}
table{width:100%;border-collapse:collapse;margin:14px 0}
th,td{padding:8px 6px;border-bottom:1px solid #e9e7e7;text-align:left;font-size:13px}
th{font-size:11px;color:#777;text-transform:uppercase;letter-spacing:.05em}
td:last-child,th:last-child{text-align:right;white-space:nowrap}
.line{display:flex;justify-content:space-between;margin:5px 0;font-size:13px}
.total{display:flex;justify-content:space-between;align-items:baseline;border-top:2px solid #ec1c24;margin-top:12px;padding-top:10px;font-size:15px}
.total b{font-size:22px;color:#ec1c24}
.foot{margin-top:18px;font-size:11px;color:#777}
@media print{body{margin:0}}
</style></head><body>
<h1>Mark 370 — комплектация</h1>
<p class="sub">X-RIVER · лодка НДНД, 3 730 × 1 730 мм · до 5 человек · до 700 кг</p>
<div class="line"><span>Цвет</span><b>${colorById(S.color).name}</b></div>
<div class="line"><span>Цвет фурнитуры</span><b>${furnById(S.furn).name}</b></div>
<div class="line"><span>Мотор</span><b>${C.motors.find(m => m.id === S.motor).name}</b></div>
<table><thead><tr><th>Позиция</th><th>Кол-во</th><th>Цена</th></tr></thead><tbody>
<tr><td>Лодка Mark 370 (цена со скидкой)</td><td>1 шт.</td><td>${rub(C.model.priceSale)}</td></tr>${rows}${discRow}
</tbody></table>
<div class="total"><span>Итого</span><b>${rub(total)}</b></div>
<p class="foot">Цены и характеристики — по данным страницы модели на x-river.ru. Скидка на лодку и 15% на доп. оборудование уже учтены в итоге.</p>
<script>window.onload=()=>window.print()<\/script></body></html>`;
}

$('#pdf').addEventListener('click', () => {
  const w = window.open('', '_blank');
  if (!w) { toast('Разрешите всплывающие окна, чтобы открыть смету'); return; }
  w.document.open();
  w.document.write(estimateHTML());
  w.document.close();
});

$('#lead').addEventListener('click', () => {
  sync();
  $('#dlg').showModal();
});
$('#dlgClose').addEventListener('click', () => $('#dlg').close());
$('#leadForm').addEventListener('submit', e => {
  e.preventDefault();
  $('#dlg').close();
  toast('Спасибо! В рабочей версии заявка уходит менеджеру.');
});

let toastT;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), 2800);
}

/* ------------------------------------------------------------------ */
/*  перерисовка панели целиком (старт и переход по ссылке)             */
/* ------------------------------------------------------------------ */
function refreshUI() {
  renderColors();
  renderFurn();
  renderMotors();
  renderGroups();
  applyColors();
  sync();
}

/* клавиатура для радиогрупп: стрелки, Home, End */
function radioNav(root) {
  root.addEventListener('keydown', e => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const btn = e.target.closest('[role="radio"]');
    if (!btn) return;
    const items = [...root.querySelectorAll('[role="radio"]')];
    let i = items.indexOf(btn);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') i = (i + 1) % items.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') i = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = items.length - 1;
    e.preventDefault();
    items[i].focus();
    items[i].click();
  });
}
['#colors', '#furn', '#motors'].forEach(sel => {
  const el = document.querySelector(sel);
  if (el) radioNav(el);
});

refreshUI();

document.querySelectorAll('#views button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === 0)));
