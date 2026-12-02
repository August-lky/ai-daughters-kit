// 渲染拍照参考图（开发时在浏览器里跑一次，运行时不用打开 3D 页面）。户型或家具改了要重新跑，办法见 scripts/test-home-state-sync.mjs 开头。
// 整面墙、有天花板、没有人；窗外一律一块浅色，光和天色由拍照那一刻决定，图里不带。
import * as THREE from 'three';
import { setSolidWalls } from './interior.js';
import { photoViews, PHOTO_CAM } from './photo-views.js';

const NEUTRAL_SKY = '#d6e4ee';

/** h：window.__home3d；save(key, dataUrl)：存一张。only：只拍这几个 key。返回拍了多少张。 */
export async function renderPhotoRefs(h, save, { only = null } = {}) {
  const { renderer: r, camera: c, scene: s, rooms } = h;
  const byName = (n) => s.getObjectByName(n);
  const set = (names, on) => { for (const n of names) { const o = byName(n);

 if (o) o.visible = on; } };

  const ray = new THREE.Raycaster();

  ray.camera = c; // 2026-11-28 屋里有了小精灵（灰点、苍蝇这类 Sprite），射线要带相机

  setSolidWalls(true);
  rooms.rebuild();
  s.traverse((o) => { if (o.isHemisphereLight) { o.color.set('#ffffff'); o.groundColor.set('#d8d0c2'); o.intensity = 2; } });
  s.background = new THREE.Color(NEUTRAL_SKY);
  s.fog = null;
  r.setPixelRatio(1);
  r.setSize(PHOTO_CAM.w, PHOTO_CAM.h, false);
  c.aspect = PHOTO_CAM.w / PHOTO_CAM.h; c.fov = PHOTO_CAM.fov; c.near = 0.05; c.updateProjectionMatrix();
  let n = 0;

  for (const v of photoViews()) {
    if (only && !only.includes(v.key)) continue;

    set(['people', 'sky', 'sealife'], false);
    set(['lighthouse', 'land', 'sea'], Boolean(v.outdoor));
    rooms.open(v.outdoor ? null : v.floor);

    if (!v.outdoor) { rooms.light.intensity = 7; rooms.light.position.set(v.at[0] + 0.6, v.y + 2.6, v.at[1] - 0.6); }

    const a = (v.face * Math.PI) / 180, dx = Math.sin(a), dz = -Math.cos(a);

    if (v.lying) {
      c.position.set(v.at[0], v.eye, v.at[1] + 0.5);
      c.lookAt(v.at[0], v.eye - 0.25, v.at[1] - 2);
    } else {
      // 手机在她眼前伸长胳膊的地方，往她身后拍；眼前有墙、有家具就收近一点，别把机位放到墙外面去
      ray.set(new THREE.Vector3(v.at[0], v.eye, v.at[1]), new THREE.Vector3(dx, 0, dz));
      ray.far = PHOTO_CAM.off + 0.15;
      const hit = ray.intersectObjects([rooms.group, ...(v.outdoor ? [byName('lighthouse')] : [])], true).find((x) => x.object.visible);
      const off = hit ? Math.max(0.12, hit.distance - 0.12) : PHOTO_CAM.off;

      c.position.set(v.at[0] + dx * off, v.eye, v.at[1] + dz * off);
      c.lookAt(v.at[0] - dx * 3, v.eye - 0.06, v.at[1] - dz * 3);
    }

    c.updateMatrixWorld();
    r.render(s, c);
    await save(v.key, r.domElement.toDataURL('image/jpeg', 0.86));
    n++;
  }

  return n;
}
