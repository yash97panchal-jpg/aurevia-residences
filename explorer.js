import * as T from './assets/three.module.min.js';

let canvas = document.querySelector('#scene');
const side = document.querySelector('#side');
const crumb = document.querySelector('#crumb');

const TOTAL_FLOORS = 12;
let floor = 0, unit = '', mode = 'building';
let renderer, scene, root, camera, envRT = null;
let pickable = [], floorGroups = new Map(), hoveredFloor = 0;
let yaw = 0.05, pitch = 0.08, dist = 58;
let target = new T.Vector3(0, 11.4, 0), goal = new T.Vector3(0, 11.4, 0), goalDist = 58;
let drag = false, moved = false, px = 0, py = 0, topView = false;
let waterRings = [];

const ray = new T.Raycaster();
const pointer = new T.Vector2();
let viewerVisible = true, lastRenderKey = '', dirty = true, lastFrame = 0;

if ('IntersectionObserver' in window) {
  new IntersectionObserver(entries => {
    viewerVisible = entries[0].isIntersecting;
    if (viewerVisible) dirty = true;
  }, { threshold: 0 }).observe(document.querySelector('.canvaswrap'));
}

const startQuery = new URLSearchParams(location.search);
const initialFloor = Number(startQuery.get('floor'));
const initialUnit = startQuery.get('unit');

// ---------- Palette & Procedural PBR Materials ----------
const colors = {
  bronze: 0x9e7a52,
  bronzeLight: 0xc8a477,
  bronzeDark: 0x5c4630,
  champagne: 0xb9966c,
  stone: 0xd8cfc1,
  stoneDark: 0x45413a,
  asphalt: 0x383a38,
  white: 0xf1ece3,
  wood: 0x8f6642,
  dark: 0x22201c,
  metal: 0x3a3229,
  green: 0x3e5c34,
  lawn: 0x4d6b3c,
  lawnLight: 0x628046,
  water: 0x2e7f91,
  glassTint: 0x5f747d,
  soft: 0xcac4b5
};

const mats = {};
function mat(c, rough = 0.65, metal = 0, opts = {}) {
  const k = JSON.stringify([c, rough, metal, opts.emissive || 0, opts.emissiveIntensity || 0, opts.opacity ?? 1, opts.transparent || false]);
  if (mats[k]) return mats[k];
  mats[k] = new T.MeshStandardMaterial({
    color: c,
    roughness: rough,
    metalness: metal,
    ...opts
  });
  return mats[k];
}

function makeWoodTex() {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d');
  for (let i = 0; i < 16; i++) {
    const x = i * 32;
    c.fillStyle = ['#9e754c', '#ad8358', '#8e6641', '#ba9266'][i % 4];
    c.fillRect(x, 0, 31, 512);
    c.fillStyle = '#6f4f32';
    c.fillRect(x, 0, 1, 512);
    for (let j = 0; j < 12; j++) {
      c.strokeStyle = 'rgba(72,44,20,.11)';
      c.beginPath();
      c.moveTo(x + (j * 7 % 31), 0);
      c.bezierCurveTo(x + (j * 3 % 31), 160, x + (j * 9 % 31), 320, x + (j * 5 % 31), 512);
      c.stroke();
    }
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function makeFlutedBronzeTex() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 256;
  const c = cv.getContext('2d');
  for (let x = 0; x < 256; x += 8) {
    const g = c.createLinearGradient(x, 0, x + 8, 0);
    g.addColorStop(0, '#5a432d');
    g.addColorStop(0.28, '#ba9367');
    g.addColorStop(0.55, '#d4af81');
    g.addColorStop(0.85, '#7c5d3e');
    g.addColorStop(1, '#473422');
    c.fillStyle = g;
    c.fillRect(x, 0, 8, 256);
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

function makeFlutedBumpTex() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d');
  for (let x = 0; x < 256; x += 8) {
    const g = c.createLinearGradient(x, 0, x + 8, 0);
    g.addColorStop(0, '#101010');
    g.addColorStop(0.5, '#f0f0f0');
    g.addColorStop(1, '#101010');
    c.fillStyle = g;
    c.fillRect(x, 0, 8, 64);
  }
  const tex = new T.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

function makeInteriorWindowTex(warmLevel = 1) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d');
  const bg = c.createLinearGradient(0, 0, 0, 128);
  if (warmLevel > 0.65) {
    bg.addColorStop(0, '#ffe4a8');
    bg.addColorStop(0.45, '#e8a855');
    bg.addColorStop(1, '#5d391c');
  } else if (warmLevel > 0.3) {
    bg.addColorStop(0, '#9baab2');
    bg.addColorStop(0.55, '#595f5e');
    bg.addColorStop(1, '#2f2924');
  } else {
    bg.addColorStop(0, '#5a6e7c');
    bg.addColorStop(0.55, '#354046');
    bg.addColorStop(1, '#211f1c');
  }
  c.fillStyle = bg;
  c.fillRect(0, 0, 256, 128);
  // Subtle interior ceiling & furniture silhouettes
  c.fillStyle = warmLevel > 0.65 ? 'rgba(90,52,20,.26)' : 'rgba(20,22,24,.32)';
  c.fillRect(22, 86, 68, 42);
  c.fillRect(148, 76, 82, 52);
  c.fillStyle = 'rgba(255,236,195,' + (warmLevel > 0.65 ? '0.45' : '0.08') + ')';
  c.fillRect(16, 8, 224, 6);
  // Vertical shear curtains / mullions
  for (let i = 0; i < 6; i++) {
    c.fillStyle = 'rgba(24,20,16,.28)';
    c.fillRect(i * 44, 0, 3, 128);
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function makeLawnTex() {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d');
  const bg = c.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, '#364d27');
  bg.addColorStop(0.5, '#425d2f');
  bg.addColorStop(1, '#314622');
  c.fillStyle = bg;
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 600; i++) {
    c.fillStyle = `rgba(${46 + (i * 19 % 34)},${68 + (i * 13 % 38)},${28 + (i * 7 % 18)},0.18)`;
    c.beginPath();
    c.arc((i * 73) % 512, (i * 137) % 512, 10 + (i % 18), 0, Math.PI * 2);
    c.fill();
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

function makeGoldenSkyTex() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 512;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.00, '#2e5178');
  g.addColorStop(0.24, '#5c82aa');
  g.addColorStop(0.39, '#b8b0a3');
  g.addColorStop(0.47, '#ebc08c');
  g.addColorStop(0.52, '#eb9f5a');
  g.addColorStop(0.56, '#8d6c49');
  g.addColorStop(0.62, '#3c492f');
  g.addColorStop(1.00, '#212a1c');
  c.fillStyle = g;
  c.fillRect(0, 0, 1024, 512);

  // Soft solar glow on the left horizon (matching reference lighting)
  const sunGrad = c.createRadialGradient(240, 246, 10, 240, 246, 220);
  sunGrad.addColorStop(0, 'rgba(255,244,210,0.95)');
  sunGrad.addColorStop(0.25, 'rgba(255,196,120,0.58)');
  sunGrad.addColorStop(0.6, 'rgba(240,152,78,0.20)');
  sunGrad.addColorStop(1, 'rgba(240,152,78,0)');
  c.fillStyle = sunGrad;
  c.fillRect(0, 0, 1024, 512);

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.mapping = T.EquirectangularReflectionMapping;
  return tex;
}

const oak = new T.MeshStandardMaterial({ map: makeWoodTex(), color: 0xb79771, roughness: 0.62, metalness: 0.04 });
const flutedBronzeTex = makeFlutedBronzeTex();
const flutedBumpTex = makeFlutedBumpTex();
const flutedBronzeMat = new T.MeshStandardMaterial({
  map: flutedBronzeTex,
  bumpMap: flutedBumpTex,
  bumpScale: 0.1,
  color: 0xa47d52,
  roughness: 0.30,
  metalness: 0.86
});
const bronzeMat = new T.MeshStandardMaterial({ color: 0x7c5a37, roughness: 0.28, metalness: 0.88 });
const bronzeTrimMat = new T.MeshStandardMaterial({ color: 0xb68d5d, roughness: 0.22, metalness: 0.90 });
const bronzeDarkMat = new T.MeshStandardMaterial({ color: 0x312418, roughness: 0.36, metalness: 0.78 });
const soffitGlowMat = new T.MeshStandardMaterial({
  color: 0x9b7042,
  roughness: 0.55,
  metalness: 0.15,
  emissive: 0xffa84a,
  emissiveIntensity: 0.75
});
const glass = new T.MeshStandardMaterial({
  color: 0x4f6d7d,
  roughness: 0.06,
  metalness: 0.55,
  transparent: true,
  opacity: 0.44,
  depthWrite: false
});
const railGlass = new T.MeshStandardMaterial({
  color: 0x8fb0bd,
  roughness: 0.06,
  metalness: 0.35,
  transparent: true,
  opacity: 0.30,
  depthWrite: false
});
const warmCoreMats = [
  new T.MeshStandardMaterial({ map: makeInteriorWindowTex(0.95), emissive: 0xff9e38, emissiveIntensity: 0.88, roughness: 0.20, metalness: 0.35 }),
  new T.MeshStandardMaterial({ map: makeInteriorWindowTex(0.55), emissive: 0xff983c, emissiveIntensity: 0.24, roughness: 0.14, metalness: 0.62 }),
  new T.MeshStandardMaterial({ map: makeInteriorWindowTex(0.18), emissive: 0x1b262e, emissiveIntensity: 0.05, roughness: 0.10, metalness: 0.74 })
];
const skyLoungeGlowMat = new T.MeshStandardMaterial({
  color: 0xffe0aa,
  emissive: 0xffaa45,
  emissiveIntensity: 1.45,
  roughness: 0.35
});
const lobbyGlowMat = new T.MeshStandardMaterial({
  color: 0xffddb0,
  emissive: 0xffa844,
  emissiveIntensity: 1.25,
  roughness: 0.3
});
const retailGlowMat = new T.MeshStandardMaterial({
  color: 0xffdca8,
  emissive: 0xff9e3c,
  emissiveIntensity: 0.95,
  roughness: 0.35
});
const lawnMat = new T.MeshStandardMaterial({ map: makeLawnTex(), roughness: 0.95, metalness: 0.0 });
const waterMat = new T.MeshStandardMaterial({ color: 0x3ea4b5, roughness: 0.08, metalness: 0.45, emissive: 0x165e6d, emissiveIntensity: 0.35 });

// ---------- Geometry Helpers ----------
function roundedRectShape(w, d, r) {
  const hw = w / 2, hd = d / 2, rad = Math.min(r, hw * 0.48, hd * 0.48);
  const s = new T.Shape();
  s.moveTo(-hw + rad, -hd);
  s.lineTo(hw - rad, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  s.lineTo(hw, hd - rad);
  s.quadraticCurveTo(hw, hd, hw - rad, hd);
  s.lineTo(-hw + rad, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  s.lineTo(-hw, -hd + rad);
  s.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return s;
}

function roundedSlab(parent, w, h, d, r, x, y, z, material, tag) {
  const shape = roundedRectShape(w, d, r);
  const geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 10 });
  geo.rotateX(-Math.PI / 2);
  const mesh = new T.Mesh(geo, material?.isMaterial ? material : mat(material));
  mesh.position.set(x, y - h / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  if (tag) { mesh.userData.tag = tag; pickable.push(mesh); }
  return mesh;
}

function roundedRingRail(parent, w, h, d, r, thick, x, y, z, material, tag) {
  const outer = roundedRectShape(w, d, r);
  const inner = roundedRectShape(w - thick * 2, d - thick * 2, Math.max(0.1, r - thick));
  outer.holes.push(inner);
  const geo = new T.ExtrudeGeometry(outer, { depth: h, bevelEnabled: false, curveSegments: 10 });
  geo.rotateX(-Math.PI / 2);
  const mesh = new T.Mesh(geo, material?.isMaterial ? material : mat(material));
  mesh.position.set(x, y - h / 2, z);
  parent.add(mesh);
  if (tag) { mesh.userData.tag = tag; pickable.push(mesh); }
  return mesh;
}

function box(parent, w, h, d, x, y, z, material, tag) {
  const o = new T.Mesh(new T.BoxGeometry(w, h, d), material?.isMaterial ? material : mat(material));
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  if (tag) { o.userData.tag = tag; pickable.push(o); }
  return o;
}

function cylinder(parent, r1, r2, h, x, y, z, material, seg = 14) {
  const o = new T.Mesh(new T.CylinderGeometry(r1, r2, h, seg), material?.isMaterial ? material : mat(material));
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  return o;
}

function sphere(parent, r, x, y, z, c, sx = 1, sy = 1, sz = 1) {
  const o = new T.Mesh(new T.SphereGeometry(r, 12, 8), c?.isMaterial ? c : mat(c, 0.82));
  o.position.set(x, y, z);
  o.scale.set(sx, sy, sz);
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  return o;
}

function tree(p, x, y, z, s = 1, hue = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.scale.setScalar(s);
  p.add(g);
  cylinder(g, 0.06, 0.12, 1.4, 0, 0.7, 0, 0x5c432d, 8);
  const c1 = hue ? 0x3b582c : 0x456633;
  const c2 = hue ? 0x567a3e : 0x628241;
  const c3 = 0x2f4924;
  sphere(g, 0.68, 0, 1.65, 0, c1, 1.05, 0.92, 1.02);
  sphere(g, 0.50, 0.36, 1.92, 0.12, c2, 1.0, 0.85, 0.95);
  sphere(g, 0.48, -0.34, 1.78, 0.18, c3, 0.95, 0.85, 0.95);
  sphere(g, 0.36, 0.05, 2.18, -0.1, c2, 0.9, 0.75, 0.9);
}

function palmTree(p, x, y, z, s = 1, lean = 0.18) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.scale.setScalar(s);
  p.add(g);
  const trunkH = 3.2;
  const trunk = new T.Mesh(new T.CylinderGeometry(0.065, 0.13, trunkH, 8), mat(0x6c543e, 0.9));
  trunk.position.set(lean * 0.6, trunkH / 2, 0);
  trunk.rotation.z = -lean * 0.35;
  trunk.castShadow = true;
  g.add(trunk);
  const crown = new T.Group();
  crown.position.set(lean * 1.15, trunkH, 0);
  g.add(crown);
  const frondMat = mat(0x456631, 0.75, 0, { side: T.DoubleSide });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const fg = new T.Group();
    fg.rotation.y = angle;
    const frond = new T.Mesh(new T.BoxGeometry(0.22, 0.03, 1.65), frondMat);
    frond.position.set(0, -0.14, 0.78);
    frond.rotation.x = 0.38 + (i % 2) * 0.14;
    frond.castShadow = true;
    fg.add(frond);
    crown.add(fg);
  }
}

function shrub(p, x, y, z, s = 1) {
  sphere(p, 0.34 * s, x, y + 0.22 * s, z, 0x3b582d, 1.25, 0.72, 1.15);
  sphere(p, 0.24 * s, x + 0.22 * s, y + 0.26 * s, z + 0.1 * s, 0x5c7c3e, 1.1, 0.75, 1.0);
}

function luxuryCar(p, x, y, z, rotY = 0, bodyColor = 0x1e2226) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  p.add(g);
  const paint = mat(bodyColor, 0.22, 0.78);
  const cab = mat(0x13171a, 0.12, 0.85);
  box(g, 1.05, 0.28, 2.25, 0, 0.26, 0, paint);
  box(g, 0.90, 0.24, 1.15, 0, 0.49, -0.12, cab);
  for (const ax of [-0.48, 0.48]) {
    for (const az of [-0.72, 0.72]) {
      const w = cylinder(g, 0.17, 0.17, 0.12, ax, 0.17, az, 0x151515, 10);
      w.rotation.z = Math.PI / 2;
    }
  }
  const headMat = mat(0xfff0cc, 0.2, 0, { emissive: 0xffd98a, emissiveIntensity: 1.8 });
  const tailMat = mat(0xc92c24, 0.2, 0, { emissive: 0xff3b30, emissiveIntensity: 1.4 });
  for (const ax of [-0.36, 0.36]) {
    box(g, 0.22, 0.08, 0.04, ax, 0.31, 1.12, headMat);
    box(g, 0.24, 0.07, 0.04, ax, 0.31, -1.12, tailMat);
  }
}

function streetLamp(p, x, y, z) {
  cylinder(p, 0.035, 0.055, 2.7, x, y + 1.35, z, bronzeDarkMat, 8);
  const bulb = new T.Mesh(new T.SphereGeometry(0.11, 8, 6), mat(0xffe7b8, 0.2, 0, { emissive: 0xffbc62, emissiveIntensity: 2.0 }));
  bulb.position.set(x, y + 2.75, z);
  p.add(bulb);
}

function label(p, message, x, y, z, size = 1, style = 'dark') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 104;
  const ctx = c.getContext('2d');
  ctx.fillStyle = style === 'gold' ? 'rgba(24,20,16,0.82)' : 'rgba(20,42,34,0.88)';
  ctx.strokeStyle = style === 'gold' ? 'rgba(223,185,133,0.85)' : 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(10, 12, 236, 80, 16);
  ctx.fill();
  ctx.stroke();
  ctx.font = '700 44px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = style === 'gold' ? '#f3d5a5' : '#ffffff';
  ctx.fillText(message, 128, 53);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const s = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, transparent: true }));
  s.position.set(x, y, z);
  s.scale.set(size * 2.1, size * 0.85, 1);
  s.userData.label = message;
  p.add(s);
  return s;
}

// ---------- Sky Dome & Distant Skyline ----------
function addSkyAndHorizon() {
  const skyTex = makeGoldenSkyTex();
  const skyGeo = new T.SphereGeometry(140, 32, 20);
  const skyMat = new T.MeshBasicMaterial({ map: skyTex, side: T.BackSide, fog: false });
  const sky = new T.Mesh(skyGeo, skyMat);
  sky.rotation.y = Math.PI * 0.1;
  root.add(sky);

  // Expansive golf-course parkland
  const lawn = new T.Mesh(new T.CircleGeometry(125, 48), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.05;
  lawn.receiveShadow = true;
  root.add(lawn);

  // Distant atmospheric skyline silhouette (soft hazy towers farther back)
  const skylineMat = mat(0x6d696a, 0.95, 0.08, { emissive: 0x2c2829, emissiveIntensity: 0.08 });
  const leftCluster = [
    [-58, 13, 3.2, 2.8, -82], [-52, 19, 3.0, 2.6, -80], [-45, 11, 3.5, 2.8, -86],
    [-39, 24, 2.6, 2.6, -82], [-33, 14, 3.4, 2.5, -84], [-27, 9, 3.2, 2.6, -78],
    [-64, 9, 3.8, 2.8, -80], [-21, 13, 2.8, 2.4, -84]
  ];
  for (const [x, h, w, d, z] of leftCluster) {
    box(root, w, h, d, x, h / 2, z, skylineMat);
  }
  // Slender tapered landmark spire on left horizon (Dubai Hills silhouette nod)
  const spireX = -38, spireZ = -88;
  cylinder(root, 0.45, 2.2, 21, spireX, 10.5, spireZ, skylineMat, 6);
  cylinder(root, 0.22, 0.72, 18, spireX, 28, spireZ, skylineMat, 6);
  cylinder(root, 0.04, 0.24, 12, spireX, 42, spireZ, skylineMat, 6);

  // Right skyline cluster
  const rightCluster = [
    [22, 11, 3.2, 2.8, -82], [28, 16, 2.8, 2.6, -80], [34, 12, 3.4, 2.8, -78],
    [40, 20, 3.0, 2.8, -84], [47, 15, 3.2, 2.6, -81], [54, 17, 3.5, 2.8, -82],
    [61, 11, 3.6, 2.8, -78]
  ];
  for (const [x, h, w, d, z] of rightCluster) {
    box(root, w, h, d, x, h / 2, z, skylineMat);
  }
}

// ---------- Ground, Motor Court Roundabout & Landscaping ----------
function ground() {
  addSkyAndHorizon();

  // Foreground multi-lane avenue
  box(root, 96, 0.08, 7.2, 0, 0.01, 20.5, colors.asphalt);
  for (let x = -40; x <= 40; x += 4.5) {
    box(root, 2.1, 0.018, 0.14, x, 0.06, 20.5, 0xddd2bd);
  }
  box(root, 96, 0.14, 0.5, 0, 0.06, 16.75, colors.stoneDark);
  box(root, 96, 0.14, 0.5, 0, 0.06, 24.25, colors.stoneDark);

  // Curved arrival plaza & motor court
  roundedSlab(root, 36, 0.16, 16.5, 3.2, 0, 0.08, 7.2, 0x4b473e);
  // Circular roundabout pavement
  cylinder(root, 4.9, 5.1, 0.18, 0, 0.09, 11.4, 0x625a4e, 32);
  // Outer roundabout curb
  roundedRingRail(root, 8.6, 0.22, 8.6, 4.2, 0.26, 0, 0.17, 11.4, colors.stone);
  // Circular illuminated water fountain
  cylinder(root, 3.65, 3.75, 0.28, 0, 0.24, 11.4, 0x403b33, 32);
  cylinder(root, 3.35, 3.35, 0.12, 0, 0.34, 11.4, waterMat, 32);
  // Subtle animated concentric fountain ripple rings
  waterRings = [];
  for (let i = 0; i < 3; i++) {
    const ring = new T.Mesh(
      new T.RingGeometry(0.95 + i * 0.72, 1.04 + i * 0.72, 32),
      new T.MeshBasicMaterial({ color: 0xb7eef5, transparent: true, opacity: 0.45, side: T.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.42, 11.4);
    ring.userData.phase = i * 2.1;
    root.add(ring);
    waterRings.push(ring);
  }
  // Fountain central planter + sculpted olive tree
  cylinder(root, 1.05, 1.15, 0.45, 0, 0.45, 11.4, 0x3b362e, 20);
  tree(root, 0, 0.65, 11.4, 1.05, 1);

  // Luxury dark sedans around roundabout & avenue
  luxuryCar(root, -4.3, 0.16, 13.5, 0.95, 0x191d22);
  luxuryCar(root, 4.7, 0.16, 10.6, -1.65, 0x26292d);
  luxuryCar(root, -11.5, 0.05, 18.8, Math.PI / 2, 0xcbd0d4);
  luxuryCar(root, 10.5, 0.05, 22.1, -Math.PI / 2, 0x1c2026);

  // Warm architectural street lamps
  for (const [lx, lz] of [[-11, 16.0], [-6.2, 15.6], [6.2, 15.6], [11, 16.0], [-14.5, 10.5], [14.5, 10.5]]) {
    streetLamp(root, lx, 0.12, lz);
  }

  // Parkland trees & palms flanking tower (left/right & background)
  const treeSpots = [
    [-19, 8, 1.35], [-16.5, 12.8, 1.1], [-22, 1, 1.55], [-21, -7, 1.4],
    [19, 7, 1.3], [16.8, 13.2, 1.08], [22, -2, 1.5], [21, -9, 1.45],
    [-14, -12, 1.35], [-7, -15, 1.2], [5, -15, 1.3], [13, -12, 1.4],
    [-25, -16, 1.5], [24, -18, 1.45], [-12, -24, 1.6], [10, -25, 1.55]
  ];
  treeSpots.forEach(([tx, tz, ts], i) => tree(root, tx, 0, tz, ts, i % 2));

  const palmSpots = [
    [-17.5, 15.2, 1.25, 0.15], [-21.5, 14.2, 1.4, -0.18], [17.8, 15.4, 1.25, -0.16],
    [22.2, 13.6, 1.38, 0.14], [-18, -4, 1.35, 0.2], [19, -5, 1.3, -0.2],
    [-9.5, -10.5, 1.15, 0.12], [10.5, -10.5, 1.2, -0.14]
  ];
  for (const [px, pz, ps, lean] of palmSpots) palmTree(root, px, 0, pz, ps, lean);

  for (let i = -14; i <= 14; i += 2.8) {
    if (Math.abs(i) < 6.5) continue;
    shrub(root, i, 0.12, 14.7, 0.95);
  }
}

// ---------- 2-Level Fluted Bronze Podium ----------
function buildPodium() {
  const podH = 3.8;
  // Base plinth
  roundedSlab(root, 30.8, 0.35, 10.6, 1.1, 0, 0.22, -0.2, colors.stoneDark);

  // Left podium wing (warm glazed ground-floor retail + fluted bronze upper band)
  roundedSlab(root, 10.8, 1.9, 8.8, 0.7, -9.2, 1.3, 0.1, bronzeDarkMat);
  // Warm retail glazing bays on front of left wing
  for (let rx = -13.1; rx <= -5.4; rx += 2.55) {
    box(root, 2.22, 1.65, 0.10, rx, 1.22, 4.52, retailGlowMat);
    box(root, 0.08, 1.72, 0.16, rx - 1.12, 1.22, 4.54, bronzeDarkMat);
  }
  // Upper fluted bronze frieze
  roundedSlab(root, 11.1, 1.85, 9.1, 0.75, -9.2, 3.15, 0.1, flutedBronzeMat);
  roundedSlab(root, 11.35, 0.2, 9.35, 0.75, -9.2, 4.12, 0.1, bronzeTrimMat);

  // Right podium wing (fluted bronze mass with framed driveway portal cutout)
  roundedSlab(root, 10.2, 1.9, 8.8, 0.7, 9.5, 1.3, 0.1, bronzeDarkMat);
  // Framed vehicular portal recess
  box(root, 4.4, 2.0, 0.65, 9.6, 1.35, 4.35, mat(0x1f1c18, 0.9));
  box(root, 4.0, 0.12, 0.6, 9.6, 2.28, 4.35, lobbyGlowMat);
  box(root, 4.7, 0.18, 0.35, 9.6, 2.38, 4.56, bronzeTrimMat);
  box(root, 0.22, 2.1, 0.35, 7.25, 1.35, 4.56, bronzeTrimMat);
  box(root, 0.22, 2.1, 0.35, 11.95, 1.35, 4.56, bronzeTrimMat);
  // Upper fluted bronze frieze
  roundedSlab(root, 10.5, 1.85, 9.1, 0.75, 9.5, 3.15, 0.1, flutedBronzeMat);
  roundedSlab(root, 10.75, 0.2, 9.35, 0.75, 9.5, 4.12, 0.1, bronzeTrimMat);

  // Central grand double-height lobby
  roundedSlab(root, 11.8, 3.8, 9.0, 1.0, 0, 2.2, 0.0, bronzeDarkMat);
  box(root, 7.6, 3.3, 0.18, 0, 2.05, 4.42, lobbyGlowMat);
  box(root, 7.8, 3.4, 0.14, 0, 2.05, 4.52, glass);
  // Lobby vertical bronze fins & mullions
  for (let mx = -3.6; mx <= 3.6; mx += 1.2) {
    box(root, 0.09, 3.45, 0.24, mx, 2.05, 4.58, bronzeMat);
  }
  // Entrance canopy
  roundedSlab(root, 8.6, 0.24, 2.8, 0.55, 0, 3.65, 5.15, bronzeTrimMat);
  box(root, 7.8, 0.06, 2.2, 0, 3.51, 5.05, soffitGlowMat);

  // Podium rooftop garden landscaping (left & right wings)
  for (const gx of [-13.2, -10.8, -8.3, -6.2, 6.6, 9.0, 11.4, 13.4]) {
    tree(root, gx, 4.18, 2.8 + ((Math.abs(gx) * 3) % 1.4), 0.72 + (Math.abs(gx) % 3) * 0.1, gx > 0 ? 1 : 0);
    shrub(root, gx + 0.5, 4.18, 3.9, 0.85);
  }
  for (let bx = -13.8; bx <= 13.8; bx += 2.6) {
    if (Math.abs(bx) < 5.6) continue;
    const bollard = new T.Mesh(new T.BoxGeometry(0.14, 0.34, 0.14), mat(0xffdfb0, 0.2, 0, { emissive: 0xffaa44, emissiveIntensity: 1.5 }));
    bollard.position.set(bx, 4.35, 4.15);
    root.add(bollard);
  }

  label(root, 'AUREVIA', 0, 4.25, 6.45, 0.85, 'gold');
}

// ---------- Signature Rounded Twin-Bay Tower ----------
function buildBayTier(parent, cx, y, h, w, d, r, tag, opts = {}) {
  const { isCutout = false, isGarden = false, isLounge = false, warmSeed = 0 } = opts;
  // Continuous rounded bronze-edge slab
  roundedSlab(parent, w, 0.20, d, r, cx, y, 0, bronzeMat, tag);
  // Warm under-soffit trim line
  roundedSlab(parent, w - 0.12, 0.05, d - 0.12, Math.max(0.2, r - 0.06), cx, y - 0.12, 0, bronzeTrimMat, tag);

  if (isCutout) {
    // Open recessed double-height deck with perimeter slender bronze columns
    const coreMat = isLounge ? skyLoungeGlowMat : bronzeDarkMat;
    roundedSlab(parent, w - 1.3, h, d - 1.7, Math.max(0.25, r - 0.5), cx, y + h / 2, -0.35, coreMat, tag);
    // Warm ceiling glow
    roundedSlab(parent, w - 0.4, 0.08, d - 0.4, Math.max(0.25, r - 0.2), cx, y + h - 0.06, 0, soffitGlowMat, tag);
    // Slender exposed perimeter structural columns
    const colOffsets = [
      [-w / 2 + 0.45, d / 2 - 0.45],
      [w / 2 - 0.45, d / 2 - 0.45],
      [-w / 2 + 0.45, -d / 2 + 0.45],
      [w / 2 - 0.45, -d / 2 + 0.45],
      [0, d / 2 - 0.42]
    ];
    for (const [ox, oz] of colOffsets) {
      cylinder(parent, 0.095, 0.095, h, cx + ox, y + h / 2, oz, bronzeTrimMat, 10);
    }
    if (isGarden) {
      // Sculpted landscaped sky-garden trees & shrubs visibly framing the left-bay cutout
      tree(parent, cx - 1.35, y + 0.14, 2.05, 0.96, 1);
      tree(parent, cx + 0.95, y + 0.14, 2.15, 0.88, 0);
      tree(parent, cx - 0.15, y + 0.14, 1.55, 0.92, 1);
      shrub(parent, cx - 0.2, y + 0.14, 2.95, 1.25);
      shrub(parent, cx + 1.5, y + 0.14, 2.65, 1.1);
      shrub(parent, cx - 1.65, y + 0.14, 2.65, 1.05);
    }
    if (isLounge) {
      // Subtle warm lounge furniture silhouettes inside right-bay sky lounge
      box(parent, 2.8, 0.34, 0.95, cx - 0.8, y + 0.28, 1.6, mat(0x6c4c30, 0.65));
      box(parent, 1.3, 0.26, 0.75, cx - 0.8, y + 0.24, 2.6, mat(0xc29e70, 0.4));
      box(parent, 1.8, 0.34, 0.9, cx + 1.6, y + 0.28, 1.7, mat(0x5d4229, 0.65));
    }
    // Frameless glass parapet along open cutout
    roundedRingRail(parent, w - 0.06, 0.62, d - 0.06, r, 0.05, cx, y + 0.41, 0, railGlass, tag);
    return;
  }

  // Interior warm/reflective glazed core behind wrap-around balconies
  const innerMat = warmCoreMats[warmSeed % warmCoreMats.length];
  roundedSlab(parent, w - 0.72, h - 0.18, d - 0.76, Math.max(0.25, r - 0.32), cx, y + h / 2, 0, innerMat, tag);

  // Outer transparent reflective curtain glass layer
  roundedSlab(parent, w - 0.60, h - 0.18, d - 0.64, Math.max(0.25, r - 0.28), cx, y + h / 2, 0, glass, tag);

  // Frameless curved glass balustrade wrapping around cantilevered balcony
  roundedRingRail(parent, w - 0.05, 0.64, d - 0.05, r, 0.045, cx, y + 0.42, 0, railGlass, tag);
  // Slim bronze handrail edge
  roundedRingRail(parent, w - 0.02, 0.045, d - 0.02, r, 0.065, cx, y + 0.76, 0, bronzeTrimMat, tag);

  // Fine vertical bronze fins/mullions along front & rear faces
  const numFins = Math.max(2, Math.floor((w - 1.4) / 1.55));
  for (let i = 0; i <= numFins; i++) {
    const fx = cx - (w - 1.6) / 2 + (i / numFins) * (w - 1.6);
    box(parent, 0.075, h - 0.14, 0.11, fx, y + h / 2, d / 2 - 0.30, bronzeMat, tag);
    box(parent, 0.075, h - 0.14, 0.11, fx, y + h / 2, -d / 2 + 0.30, bronzeMat, tag);
  }
}

function tower() {
  ground();
  buildPodium();
  floorGroups.clear();

  const leftX = -3.45, leftW = 5.15, leftD = 7.45, leftR = 1.15;
  const rightX = 3.25, rightW = 6.35, rightD = 7.85, rightR = 1.25;
  const baseY = 4.28;
  const floorH = 1.68;

  // Central recessed vertical fluted bronze core spine running full height
  const spineH = TOTAL_FLOORS * floorH + 1.35;
  box(root, 1.55, spineH, 6.2, -0.32, baseY + spineH / 2 - 0.1, -0.15, flutedBronzeMat);
  // Vertical recessed shadow reveal between twin bays
  for (const sx of [-0.96, 0.32]) {
    box(root, 0.14, spineH + 0.15, 6.65, sx, baseY + spineH / 2 - 0.1, -0.05, bronzeDarkMat);
  }
  // Vertical warm architectural accent strips inside central spine
  for (let ry = baseY + 1.0; ry < baseY + spineH - 0.5; ry += 2.6) {
    box(root, 0.08, 1.1, 0.08, -0.32, ry, 2.98, soffitGlowMat);
  }

  // Build 12 clickable residential floors with signature double-height cutouts
  for (let f = 1; f <= TOTAL_FLOORS; f++) {
    const y = baseY + (f - 1) * floorH;
    const tag = { floor: f };
    const g = new T.Group();
    g.userData.floor = f;
    root.add(g);
    floorGroups.set(f, g);

    // Left bay architectural features:
    // F1-F2: open double-height colonnade void above podium
    // F7-F8: open double-height landscaped sky garden
    const leftCutout = (f === 1 || f === 2 || f === 7 || f === 8);
    const leftGarden = (f === 7);
    if (f !== 2 && f !== 8) {
      const h = (f === 1 || f === 7) ? floorH * 2 : floorH;
      buildBayTier(g, leftX, y, h, leftW, leftD, leftR, tag, {
        isCutout: leftCutout,
        isGarden: leftGarden,
        warmSeed: (f * 7 + 1) % 3
      });
    } else {
      // Invisible pick band so clicking F2 or F8 still opens the right floor!
      const hit = box(g, leftW, floorH, leftD, leftX, y + floorH / 2, 0, new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), tag);
      hit.castShadow = false; hit.receiveShadow = false;
    }

    // Right bay architectural features:
    // F5-F6: dramatic double-height warm-lit sky lounge / amenity deck
    const rightCutout = (f === 5 || f === 6);
    const rightLounge = (f === 5);
    if (f !== 6) {
      const h = (f === 5) ? floorH * 2 : floorH;
      buildBayTier(g, rightX, y, h, rightW, rightD, rightR, tag, {
        isCutout: rightCutout,
        isLounge: rightLounge,
        warmSeed: (f * 5 + 2) % 3
      });
    } else {
      const hit = box(g, rightW, floorH, rightD, rightX, y + floorH / 2, 0, new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), tag);
      hit.castShadow = false; hit.receiveShadow = false;
    }

    // Clean gold-trimmed floor tag pill on the right edge
    if (f === 1 || f === 3 || f === 5 || f === 7 || f === 9 || f === 12) {
      label(g, 'F' + f, rightX + rightW / 2 + 1.25, y + floorH / 2, rightD / 2 - 0.6, 0.56, 'gold');
    }
  }

  // Sculpted cantilevered champagne-bronze crown parapets
  // Left bay rises slightly taller than right bay (matching reference silhouette!)
  const rightTopY = baseY + TOTAL_FLOORS * floorH;
  const leftExtraH = 1.25;
  buildBayTier(root, leftX, rightTopY, leftExtraH, leftW, leftD, leftR, null, { warmSeed: 0 });
  roundedSlab(root, leftW + 0.36, 0.36, leftD + 0.36, leftR + 0.14, leftX, rightTopY + leftExtraH + 0.18, 0, bronzeTrimMat);
  roundedSlab(root, leftW - 0.45, 0.14, leftD - 0.45, leftR - 0.15, leftX, rightTopY + leftExtraH + 0.04, 0, soffitGlowMat);

  roundedSlab(root, rightW + 0.36, 0.36, rightD + 0.36, rightR + 0.14, rightX, rightTopY + 0.18, 0, bronzeTrimMat);
  roundedSlab(root, rightW - 0.45, 0.14, rightD - 0.45, rightR - 0.15, rightX, rightTopY + 0.04, 0, soffitGlowMat);
}

// ---------- Floorplan & Furnished Interior Modes (Upgraded Luxury Palette) ----------
function bed(p, x, z, wide = 1.8) {
  box(p, wide, 0.28, 2.12, x, 0.21, z, colors.wood);
  box(p, wide, 0.2, 2.02, x, 0.45, z, 0xf3f0e4);
  box(p, wide, 0.1, 1.28, x, 0.59, z + 0.35, 0xc9beab);
  box(p, wide + 0.15, 0.85, 0.14, x, 0.52, z - 1.04, 0xb59b7d);
  for (const a of [-0.43, 0.43]) box(p, 0.61, 0.12, 0.43, x + a, 0.64, z - 0.65, 0xfaf7f0);
  for (const a of [-1, 1]) {
    box(p, 0.43, 0.5, 0.46, x + a * (wide / 2 + 0.28), 0.25, z - 0.72, colors.wood);
    cylinder(p, 0.15, 0.09, 0.24, x + a * (wide / 2 + 0.28), 0.62, z - 0.72, mat(0xfff1d4, 0.4, 0, { emissive: 0xffb85c, emissiveIntensity: 0.45 }));
  }
}

function sofa(p, x, z) {
  box(p, 2.9, 0.28, 0.95, x, 0.27, z, 0xb9aa96);
  box(p, 2.8, 0.65, 0.22, x, 0.56, z - 0.43, 0x9f907c);
  for (let j = 0; j < 3; j++) box(p, 0.87, 0.19, 0.71, x - 0.9 + j * 0.9, 0.46, z + 0.03, 0xd8cec0);
  for (const a of [-1, 1]) box(p, 0.22, 0.48, 0.95, x + a * 1.47, 0.42, z, 0xa89782);
  for (let j = 0; j < 3; j++) {
    const q = box(p, 0.48, 0.35, 0.14, x - 0.8 + j * 0.8, 0.72, z - 0.25, j % 2 ? 0x9e7144 : 0xeee6d8);
    q.rotation.x = 0.24;
  }
}

function kitchen(p, x, z) {
  for (let i = 0; i < 5; i++) {
    box(p, 0.62, 0.78, 0.65, x + i * 0.67, 0.39, z, 0x876747);
    box(p, 0.65, 0.055, 0.7, x + i * 0.67, 0.81, z, 0xefe9dd);
    box(p, 0.2, 0.035, 0.05, x + i * 0.67, 0.64, z + 0.35, bronzeTrimMat);
  }
  box(p, 0.52, 0.03, 0.4, x + 0.7, 0.85, z, 0x829298);
  for (const a of [0, 1]) for (const b of [-1, 1]) cylinder(p, 0.12, 0.12, 0.022, x + 2.6 + a * 0.25, 0.86, z + b * 0.13, colors.dark);
  box(p, 0.65, 1.9, 0.65, x + 3.5, 0.95, z, bronzeDarkMat);
}

function dining(p, x, z) {
  box(p, 1.65, 0.08, 0.95, x, 0.81, z, colors.wood);
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(p, 0.08, 0.8, 0.08, x + a * 0.7, 0.4, z + b * 0.38, bronzeDarkMat);
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    box(p, 0.46, 0.09, 0.46, x + a * 0.48, 0.48, z + b * 0.75, 0xcab496);
    box(p, 0.46, 0.48, 0.08, x + a * 0.48, 0.7, z + b * 0.95, 0xb59b7d);
    for (const k of [-1, 1]) box(p, 0.06, 0.48, 0.06, x + a * 0.48 + k * 0.17, 0.24, z + b * 0.75, bronzeDarkMat);
  }
  cylinder(p, 0.13, 0.08, 0.25, x, 0.96, z, bronzeTrimMat);
}

function wall(p, w, d, x, z, h = 0.55) { box(p, w, h, d, x, h / 2, z, colors.white); }

function bathroom(p, x, z) {
  box(p, 2, 0.02, 1.8, x, 0.02, z, 0xc8c2b4);
  box(p, 0.66, 0.55, 0.46, x - 0.55, 0.28, z - 0.48, 0xeeeae1);
  box(p, 0.65, 0.07, 0.46, x - 0.55, 0.59, z - 0.48, 0xffffff);
  cylinder(p, 0.18, 0.23, 0.37, x + 0.56, 0.21, z + 0.35, 0xf1f0e9);
  sphere(p, 0.22, x + 0.56, 0.43, z + 0.35, 0xffffff, 1, 0.35, 1.3);
  box(p, 0.75, 0.035, 0.72, x + 0.5, 0.04, z - 0.5, 0x8ca2a3);
  box(p, 0.03, 1.2, 0.7, x + 0.12, 0.61, z - 0.5, glass);
}

function planter(p, x, y, z, w = 1, d = 0.55) {
  box(p, w, 0.28, d, x, y + 0.14, z, bronzeDarkMat);
  for (let i = 0; i < Math.ceil(w * 3); i++) sphere(p, 0.18, x - w / 2 + 0.18 + i * 0.28, y + 0.39, z, 0x4a6f3a, 1, 1.2, 1);
}

function apartment(p, beds = 2, tag = null, h = 1.05) {
  const w = 11, d = 8;
  roundedSlab(p, w, 0.24, d, 0.55, 0, -0.11, 0, oak, tag);
  wall(p, w, 0.14, 0, -4, h);
  wall(p, 0.14, d, -5.5, 0, h);
  wall(p, 0.14, d, 5.5, 0, h);
  wall(p, 2, 0.14, -4.5, 4, 0.5);
  wall(p, 0.8, 0.14, 0, 4, 0.5);
  wall(p, 2, 0.14, 4.5, 4, 0.5);
  wall(p, 0.14, 4, -1.45, -2, h);
  wall(p, 2.6, 0.14, -4.2, 0, h);
  wall(p, 0.55, 0.14, -1.75, 0, h);
  wall(p, 1.9, 0.14, 4.55, 0, h);
  wall(p, 0.35, 0.14, 2.4, 0, h);
  wall(p, 0.14, 2.8, 1.65, -2.6, h);
  wall(p, 2.5, 0.14, 4.25, -2, h);
  wall(p, 0.32, 0.14, 1.9, -2, h);

  bed(p, -3.65, -1.75, 1.8);
  bed(p, 3.65, -0.97, 1.55);
  if (beds === 3) {
    bed(p, 0, -2.5, 1.35);
  } else {
    box(p, 1.2, 0.06, 1.4, 0, 0.04, -2.6, 0xded5c3);
    box(p, 1.35, 0.72, 0.5, 0, 0.36, -3.55, colors.wood);
    box(p, 0.4, 0.45, 0.4, 0, 0.23, -2.75, 0xc1b6a5);
  }
  bathroom(p, 3.7, -3.03);
  sofa(p, -3.4, 1.2);
  box(p, 2.8, 0.025, 1.8, -3.4, 0.02, 2.4, 0xc6baa5);
  box(p, 1.15, 0.1, 0.64, -3.4, 0.43, 2.45, colors.wood);
  for (const a of [-1, 1]) box(p, 0.1, 0.42, 0.1, -3.4 + a * 0.45, 0.21, 2.45, bronzeDarkMat);
  box(p, 2.2, 0.45, 0.35, -3.5, 0.24, 3.72, colors.wood);
  box(p, 1.55, 0.86, 0.07, -3.5, 0.94, 3.69, 0x1e2428);
  kitchen(p, -0.8, 0.45);
  dining(p, 2.9, 2.7);
  planter(p, 4.9, 0, 3.35, 0.55, 0.55);

  // Curved champagne-bronze balcony terrace
  roundedSlab(p, 9.8, 0.18, 1.3, 0.45, 0, -0.05, 4.55, bronzeMat);
  box(p, 9.4, 0.66, 0.055, 0, 0.39, 5.14, railGlass);
  box(p, 9.4, 0.05, 0.075, 0, 0.75, 5.14, bronzeTrimMat);
  planter(p, 3.9, 0.04, 4.6, 1.45, 0.45);
  planter(p, -4.0, 0.04, 4.6, 1.2, 0.45);
}

function floorplan() {
  roundedSlab(root, 26.8, 0.32, 12.6, 1.2, 0, -0.34, 0, bronzeDarkMat);
  box(root, 2.7, 0.24, 9.1, 0, -0.06, 0, 0xcabfae);
  box(root, 2.1, 0.15, 2.7, 0, 0.02, -4.2, bronzeMat);
  label(root, 'LIFT', 0, 0.67, -3, 0.68, 'gold');
  for (const [i, x] of [[0, -7.05], [1, 7.05]]) {
    const g = new T.Group();
    g.position.x = x;
    root.add(g);
    apartment(g, i ? 3 : 2, { unit: i ? 'B' : 'A' }, 0.52);
    const hitmesh = box(g, 11.1, 0.015, 9.3, 0, 0.93, 0.5, new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), { unit: i ? 'B' : 'A' });
    hitmesh.castShadow = false; hitmesh.receiveShadow = false;
    label(g, i ? 'B · 3 BHK' : 'A · 2 BHK', 0, 2, 0, 1.25, 'gold');
  }
  label(root, 'FLOOR ' + floor, 0, 0.85, 5.6, 1.05, 'gold');
}

function detailFurniture(p) {
  const linen = 0xe7dfd1;
  for (const x of [-4.2, -3.2, 3.1, 4.1]) {
    box(p, 0.85, 0.8, 0.045, x, 1.32, -3.91, glass);
    box(p, 0.04, 0.8, 0.07, x, 1.32, -3.88, bronzeDarkMat);
    box(p, 0.88, 0.05, 0.07, x, 1.72, -3.88, bronzeDarkMat);
  }
  for (const x of [-4.75, -2.65, 2.55, 4.75]) box(p, 0.13, 1.1, 0.12, x, 0.76, -3.65, linen);
  for (const x of [-5.0, -2.25]) {
    box(p, 0.55, 0.9, 0.55, x, 0.45, -0.55, colors.wood);
    box(p, 0.025, 0.68, 0.05, x + 0.1, 0.52, -0.25, bronzeTrimMat);
  }
  box(p, 1.75, 0.025, 1.45, -3.65, 0.02, -0.83, 0xcab9a3);
  box(p, 1.6, 0.025, 1.3, 3.65, 0.02, -0.15, 0xbec0b4);
  for (const x of [-4.25, -3.55, -2.85]) box(p, 0.45, 0.08, 0.03, x, 0.98, 0.64, bronzeMat);
  box(p, 1.0, 0.16, 0.45, -3.4, 0.55, 2.45, 0xc4a981);
  box(p, 0.32, 0.04, 0.24, -3.6, 0.67, 2.45, 0x3b4d44);
  box(p, 0.25, 0.045, 0.2, -3.2, 0.67, 2.45, 0xf0dfbd);
  cylinder(p, 0.18, 0.25, 0.2, -2.98, 0.75, 2.45, 0x7b604a);
  for (const x of [2.4, 3.4]) {
    cylinder(p, 0.17, 0.22, 0.035, x, 0.87, 2.7, 0xf1ede3);
    cylinder(p, 0.065, 0.065, 0.16, x, 0.96, 2.47, 0x8f7a62);
  }
  for (let i = 0; i < 5; i++) {
    box(p, 0.61, 0.48, 0.34, -0.8 + i * 0.67, 1.5, 0.28, 0x9b8267);
    box(p, 0.18, 0.03, 0.025, -0.8 + i * 0.67, 1.35, 0.46, bronzeTrimMat);
  }
  for (let i = 0; i < 10; i++) box(p, 0.3, 0.014, 0.3, 3.15 + (i % 5) * 0.28, 0.05, -3.64 + Math.floor(i / 5) * 0.3, 0xd8d2c6);
  for (const x of [-5.23, 5.23]) {
    box(p, 0.05, 0.68, 1.25, x, 0.85, 1.25, glass);
    box(p, 0.09, 0.04, 1.28, x, 1.22, 1.25, bronzeDarkMat);
  }
  for (let i = 0; i < 8; i++) box(p, 0.03, 0.95, 0.085, -5.42, 0.55, -2.8 + i * 0.26, bronzeMat);
  // Balcony lounge chairs & table
  for (const x of [-1.2, 0.25]) {
    box(p, 0.68, 0.11, 0.59, x, 0.27, 4.55, 0x8f6a4b);
    box(p, 0.65, 0.5, 0.08, x, 0.5, 4.93, 0x9c7757);
    for (const a of [-1, 1]) box(p, 0.06, 0.25, 0.06, x + a * 0.28, 0.13, 4.78, bronzeDarkMat);
  }
  cylinder(p, 0.32, 0.32, 0.08, 0.95, 0.41, 4.55, colors.wood);
  cylinder(p, 0.055, 0.08, 0.35, 0.95, 0.2, 4.55, bronzeDarkMat);
}

function interior() {
  apartment(root, unit === 'B' ? 3 : 2, null, 1.3);
  detailFurniture(root);
  label(root, 'LIVING', -3.3, 1.65, 1.6, 0.56, 'gold');
  label(root, 'DINING', 2.9, 1.65, 2.7, 0.56, 'gold');
  label(root, 'BEDROOM', -3.6, 1.65, -1.7, 0.56, 'gold');
  label(root, 'KITCHEN', 0.4, 1.8, 0.7, 0.56, 'gold');
  label(root, 'BALCONY', 0.2, 1.1, 4.8, 0.56, 'gold');
}

// ---------- UI Side Panel ----------
function drawPanel() {
  document.querySelector('#viewer-tip').textContent =
    mode === 'building' ? 'Click any floor on the tower or choose below.' :
    mode === 'floor' ? 'Select a residence to step inside.' :
    'Choose a room for a closer look.';
  document.querySelector('#view-label').textContent =
    mode === 'building' ? `Exterior · ${TOTAL_FLOORS} floors + 2-level podium` :
    mode === 'floor' ? `Floor ${floor} · 2 apartments` :
    `Apartment ${floor}0${unit === 'A' ? 1 : 2} · furnished cutaway`;

  crumb.innerHTML =
    '<button data-go="building">Aurevia Tower</button>' +
    (floor ? ` / <button data-go="floor">Floor ${floor}</button>` : '') +
    (unit ? ` / Apartment ${floor}0${unit === 'A' ? 1 : 2}` : '');

  if (mode === 'building') {
    side.innerHTML =
      '<div class="step">Select a floor</div>' +
      '<h3>Aurevia Tower</h3>' +
      '<p>Twin rounded bronze &amp; glass bays with sky garden, warm-lit sky lounge, and 2-level podium.</p>' +
      '<div class="floor-list">' +
      Array.from({ length: TOTAL_FLOORS }, (_, i) => {
        const fn = i + 1;
        const badge = fn === 5 || fn === 6 ? ' ★' : (fn === 7 || fn === 8 ? ' 🌿' : '');
        return `<button data-floor="${fn}" title="${fn === 5 || fn === 6 ? 'Sky lounge floor' : (fn === 7 || fn === 8 ? 'Sky garden floor' : 'Residential floor')}">Floor ${fn}${badge}</button>`;
      }).join('') +
      '</div>' +
      '<img class="tour-img" src="assets/tower.jpg" alt="Architectural inspiration">' +
      '<span class="notice">12 floors · ★ Sky lounge (F5–6) · 🌿 Sky garden (F7–8)</span>';
  }
  if (mode === 'floor') {
    side.innerHTML =
      '<div class="step">Select an apartment</div>' +
      `<h3>Floor ${floor}</h3>` +
      '<p>Click a home on the cutaway floor layout or select a configuration.</p>' +
      `<button class="unitbtn" data-unit="A">Apartment ${floor}01<br>2 BHK · 1,180 sq.ft.<br><span class="status">Demo unit</span></button>` +
      `<button class="unitbtn" data-unit="B">Apartment ${floor}02<br>3 BHK · 1,860 sq.ft.<br><span class="status">Demo unit</span></button>` +
      '<button class="btn outline" data-go="building">Back to building</button>';
  }
  if (mode === 'interior') {
    side.innerHTML =
      '<div class="step">Inside your apartment</div>' +
      `<h3>Apartment ${floor}0${unit === 'A' ? 1 : 2}</h3>` +
      `<div class="facts"><div class="fact">Bedrooms<strong>${unit === 'A' ? 2 : 3}</strong></div><div class="fact">Concept area<strong>${unit === 'A' ? '1,180' : '1,860'} sq.ft.</strong></div></div>` +
      '<p>Choose an area for a closer view, or rotate the model freely.</p>' +
      '<div class="room-controls" aria-label="Explore rooms"><button data-room="full" class="active">Whole home</button><button data-room="living">Living</button><button data-room="bedroom">Bedroom</button><button data-room="kitchen">Kitchen</button><button data-room="dining">Dining</button><button data-room="balcony">Balcony</button></div>' +
      '<div class="room-photo"><img id="room-photo" src="assets/interior.jpg" alt="Illustrative interior inspiration"><small id="room-caption">Interior photography inspiration</small></div>' +
      `<a class="btn" href="contact.html?property=grove&unit=${floor}0${unit === 'A' ? 1 : 2}">Enquire about this unit</a>` +
      '<button class="btn outline" data-go="floor">Back to floor</button>';
  }

  document.querySelectorAll('[data-floor]').forEach(b => b.onclick = () => { floor = Number(b.dataset.floor); unit = ''; change('floor'); });
  document.querySelectorAll('[data-unit]').forEach(b => b.onclick = () => { unit = b.dataset.unit; change('interior'); });
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    if (b.dataset.go === 'building') { floor = 0; unit = ''; } else unit = '';
    change(b.dataset.go);
  });

  const rooms = {
    full: { view: [0, 0, 0], distance: 22, photo: 'interior.jpg', caption: 'Whole home inspiration' },
    living: { view: [-3.4, 0.3, 2.1], distance: 10, photo: 'living.jpg', caption: 'Living area inspiration' },
    bedroom: { view: [-3.65, 0.3, -1.7], distance: 10, photo: 'bedroom.jpg', caption: 'Bedroom inspiration' },
    kitchen: { view: [0.6, 0.4, 0.5], distance: 10, photo: 'kitchen.jpg', caption: 'Kitchen inspiration' },
    dining: { view: [2.9, 0.3, 2.7], distance: 10, photo: 'interior.jpg', caption: 'Dining area inspiration' },
    balcony: { view: [0, 0.3, 4.3], distance: 10, photo: 'villa.jpg', caption: 'Outdoor living inspiration' }
  };
  document.querySelectorAll('[data-room]').forEach(b => b.onclick = () => {
    const r = rooms[b.dataset.room];
    goal.set(...r.view); goalDist = r.distance; dirty = true;
    yaw = 0.62; pitch = 0.78;
    document.querySelectorAll('[data-room]').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b); });
    const img = document.querySelector('#room-photo');
    img.src = 'assets/' + r.photo; img.alt = r.caption;
    document.querySelector('#room-caption').textContent = r.caption;
  });
}

function setHoverFloor(nextFloor) {
  if (hoveredFloor === nextFloor) return;
  if (hoveredFloor && floorGroups.has(hoveredFloor)) {
    floorGroups.get(hoveredFloor).scale.setScalar(1);
  }
  hoveredFloor = nextFloor;
  if (hoveredFloor && floorGroups.has(hoveredFloor)) {
    floorGroups.get(hoveredFloor).scale.set(1.018, 1.0, 1.018);
  }
  dirty = true;
}

function change(next) {
  mode = next; topView = false; hoveredFloor = 0; dirty = true;
  drawPanel();
  if (!renderer) return;
  if (root) {
    scene.remove(root);
    root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.isSprite) { o.material.map.dispose(); o.material.dispose(); }
    });
  }
  root = new T.Group();
  scene.add(root);
  pickable = [];
  waterRings = [];

  if (mode === 'building') {
    scene.background = new T.Color(0xc2a98d);
    scene.fog = new T.FogExp2(0xdab891, 0.0042);
    tower();
    goal.set(0, 11.4, 0);
    goalDist = canvas.clientWidth < 520 ? 66 : 58;
    yaw = 0.06;
    pitch = 0.08;
  } else if (mode === 'floor') {
    scene.background = new T.Color(0xece6db);
    scene.fog = null;
    floorplan();
    goal.set(0, 0, 0);
    goalDist = canvas.clientWidth < 520 ? 45 : 35;
    yaw = 0.12;
    pitch = 1.05;
  } else {
    scene.background = new T.Color(0xece6db);
    scene.fog = null;
    interior();
    goal.set(0, 0, 0);
    goalDist = canvas.clientWidth < 520 ? 24 : 21;
    yaw = 0.62;
    pitch = 0.84;
  }
  root.scale.setScalar(1);
  if (camera) {
    target.copy(goal);
    dist = goalDist;
    camera.position.set(
      target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      Math.max(1.2, target.y + Math.sin(pitch) * dist),
      target.z + Math.cos(yaw) * Math.cos(pitch) * dist
    );
    camera.lookAt(target);
    renderer.render(scene, camera);
  }
}

drawPanel();

function canRender() {
  if (document.hidden || !viewerVisible || !renderer || !root) return false;
  if (mode === 'building' && waterRings.length) return true;
  const key = [yaw.toFixed(4), pitch.toFixed(4), dist.toFixed(3), goalDist.toFixed(3), target.x.toFixed(3), target.y.toFixed(3), target.z.toFixed(3), goal.x, goal.y, goal.z, root.scale.x.toFixed(3), canvas.clientWidth, canvas.clientHeight, mode, floor, unit, hoveredFloor].join('/');
  if (!dirty && key === lastRenderKey) return false;
  lastRenderKey = key;
  dirty = false;
  return true;
}

try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.outputColorSpace = T.SRGBColorSpace;

  scene = new T.Scene();
  scene.background = new T.Color(0xcabca6);

  // Real golden-hour environment reflections for bronze & glass
  const pmrem = new T.PMREMGenerator(renderer);
  const envTex = makeGoldenSkyTex();
  envRT = pmrem.fromEquirectangular(envTex);
  scene.environment = envRT.texture;
  envTex.dispose();
  pmrem.dispose();

  camera = new T.PerspectiveCamera(38, 1, 0.2, 240);

  // Golden-hour lighting rig
  scene.add(new T.HemisphereLight(0xaecae8, 0x5d4c37, 1.15));

  const sun = new T.DirectionalLight(0xffcf93, 3.1);
  sun.position.set(-24, 22, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 34, bottom: -18, near: 1, far: 95 });
  sun.shadow.bias = -0.00045;
  scene.add(sun);

  const rim = new T.DirectionalLight(0x8bb6df, 0.95);
  rim.position.set(22, 16, -20);
  scene.add(rim);

  // Subtle warm practical lights at lobby & sky lounge
  const lobbyPt = new T.PointLight(0xffaa48, 12, 14, 1.5);
  lobbyPt.position.set(0, 2.6, 5.2);
  scene.add(lobbyPt);

  const loungePt = new T.PointLight(0xffb04c, 16, 15, 1.4);
  loungePt.position.set(3.2, 12.6, 4.4);
  scene.add(loungePt);

  change('building');
  if (Number.isInteger(initialFloor) && initialFloor >= 1 && initialFloor <= TOTAL_FLOORS) {
    floor = initialFloor;
    unit = initialUnit === 'A' || initialUnit === 'B' ? initialUnit : '';
    change(unit ? 'interior' : 'floor');
  }

  const resize = () => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  function render(now = 0) {
    requestAnimationFrame(render);
    if (!canRender(now)) return;
    target.lerp(goal, 0.09);
    dist += (goalDist - dist) * 0.09;
    root.scale.lerp(new T.Vector3(1, 1, 1), 0.12);
    if (root.scale.x > 0.999) root.scale.setScalar(1);
    if (target.distanceTo(goal) < 0.005) target.copy(goal);
    if (Math.abs(dist - goalDist) < 0.005) dist = goalDist;

    if (mode === 'building' && waterRings.length) {
      const t = now * 0.0014;
      for (const ring of waterRings) {
        const s = 0.65 + ((t + ring.userData.phase) % 2.1) * 0.38;
        ring.scale.setScalar(s);
        ring.material.opacity = Math.max(0, 0.42 - (s - 0.65) * 0.48);
      }
    }

    camera.position.set(
      target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      Math.max(1.2, target.y + Math.sin(pitch) * dist),
      target.z + Math.cos(yaw) * Math.cos(pitch) * dist
    );
    camera.lookAt(target);
    renderer.render(scene, camera);
  }
  render();
} catch (e) {
  renderer = null;
  document.querySelector('#model-error').classList.remove('hidden');
}

function zoom(mult) {
  dirty = true;
  goalDist = Math.max(mode === 'interior' ? 8 : 16, Math.min(82, goalDist * mult));
}

document.querySelector('#zoomin').onclick = () => zoom(0.85);
document.querySelector('#zoomout').onclick = () => zoom(1.17);
document.querySelector('#resetview').onclick = () => change(mode);
document.querySelector('#topview').onclick = () => {
  topView = !topView;
  dirty = true;
  pitch = topView ? 1.48 : mode === 'building' ? 0.11 : mode === 'floor' ? 1.05 : 0.84;
};

canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !renderer) return;
  drag = true; moved = false; px = e.clientX; py = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener('pointermove', e => {
  if (!renderer) return;
  if (drag) {
    const dx = e.clientX - px, dy = e.clientY - py;
    if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    if (moved) {
      dirty = true;
      yaw -= dx * 0.0065;
      pitch = Math.min(1.48, Math.max(0.04, pitch + dy * 0.0065));
      px = e.clientX; py = e.clientY;
    }
  } else if (mode !== 'interior') {
    const r = canvas.getBoundingClientRect();
    pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hits = ray.intersectObjects(pickable, false);
    if (hits.length) {
      canvas.style.cursor = 'pointer';
      if (mode === 'building' && hits[0].object.userData.tag?.floor) {
        setHoverFloor(hits[0].object.userData.tag.floor);
      }
    } else {
      canvas.style.cursor = 'grab';
      setHoverFloor(0);
    }
  }
});
canvas.addEventListener('pointerup', e => {
  drag = false;
  if (!renderer || moved || mode === 'interior') return;
  const r = canvas.getBoundingClientRect();
  pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(pointer, camera);
  const hit = ray.intersectObjects(pickable, false)[0];
  if (hit) {
    const t = hit.object.userData.tag;
    if (t?.floor) { floor = t.floor; change('floor'); }
    else if (t?.unit) { unit = t.unit; change('interior'); }
  }
});
canvas.addEventListener('pointercancel', () => { drag = false; moved = false; });
canvas.addEventListener('lostpointercapture', () => { drag = false; });
canvas.addEventListener('wheel', e => {
  if (!e.ctrlKey || !renderer) return;
  e.preventDefault();
  zoom(e.deltaY > 0 ? 1.08 : 0.92);
}, { passive: false });
canvas.addEventListener('keydown', e => {
  if (!renderer) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-'].includes(e.key)) {
    e.preventDefault();
    dirty = true;
    if (e.key === 'ArrowLeft') yaw += 0.12;
    if (e.key === 'ArrowRight') yaw -= 0.12;
    if (e.key === 'ArrowUp') pitch = Math.min(1.48, pitch + 0.08);
    if (e.key === 'ArrowDown') pitch = Math.max(0.04, pitch - 0.08);
    if (e.key === '+' || e.key === '=') zoom(0.90);
    if (e.key === '-') zoom(1.10);
  }
});
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  renderer = null;
  const error = document.querySelector('#model-error');
  error.classList.remove('hidden');
  error.textContent = 'Graphics context interrupted. Reload this page to restore the 3D view, or keep using the floor and apartment options.';
});
