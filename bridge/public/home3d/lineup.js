// Q 版样图：同一个小人摆三份（正面、她的右侧、背面），并排画在一张画布上。
import * as THREE from 'three';
import { CHIBI } from '/home3d/chibi.js';
import { buildFigure } from '/home3d/build.js';

const qs = new URLSearchParams(location.search);
const who = ['sister', 'sanmei'].includes(qs.get('who')) ? qs.get('who') : 'fish';
const W = 1500, H = 760;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(qs.get('hi') ? 2 : 1);
renderer.setSize(W, H);
renderer.setClearColor('#ffffff');
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#ffffff', '#c9c2b8', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 1.6);
sun.position.set(1.2, 2.2, 2.5);
scene.add(sun);

const parts = CHIBI[who]();
const views = [0, Math.PI / 2, Math.PI]; // 正面、侧面（她朝画面左，看到的是她左边：向日葵、鲸尾那一侧）、背面
const figs = views.map((yaw, i) => {
  const f = buildFigure(parts, { name: `${who}${i}` });
  f.rotation.y = -yaw;
  f.position.x = (i - 1) * 0.95;
  scene.add(f);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.26, 32), new THREE.MeshBasicMaterial({ color: '#d8dbe3' }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.set(f.position.x, 0.001, 0);
  scene.add(shadow);
  return f;
});

const cam = new THREE.OrthographicCamera(-1.5, 1.5, 0.76, -0.76, 0.1, 20);
cam.position.set(0, 0.62, 6);
cam.lookAt(0, 0.52, 0);

function frame(t) {
  if (qs.get('spin')) for (const f of figs) f.rotation.y += 0.01;
  renderer.render(scene, cam);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.getElementById('tip').textContent = `${({ fish: '妹妹 小鲸鱼', sister: '姐姐 克劳德姐姐', sanmei: '三妹 白珑' })[who]}：正面 · 侧面 · 背面　绘制 ${renderer.info.render.calls}`;
window.__lineup = { renderer, scene, cam, figs, shot: () => { renderer.render(scene, cam); return renderer.domElement.toDataURL('image/png'); } };
