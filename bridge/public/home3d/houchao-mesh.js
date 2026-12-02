// 生成的文件，别手改。源头在 src/，改完跑 node scripts/build-world3d.ts。
// 3D 小岛：零件 → 三角形。纯计算，不依赖 Three.js，浏览器和测试用同一份（scripts/build-world3d.ts 去掉类型抄到 public/）。
// 照灯塔家（qq-bridge home3d/build.js）的做法：先有零件清单（纯数据），再按材质槽合成一块几何，顶点颜色，一个槽一次绘制。
// 低多边形：每个三角形自己的法线（平面着色），不共用顶点。
// 坐标：x 东、z 南、y 上，米。
                                                         
                                            

                       
                                                                                        
                                                 
                               
           
                                          
             
                               
              
                                                  
              
                
            
           
               
              
                                                                       
                            
                   
                
                                                                         
               
                                    
               
 

                           
                         
                       
                      
 
                                                       

/** sRGB 的 #rrggbb → 线性的 rgb（Three.js 的顶点颜色按线性算）。 */
export function linearColor(hex        )       {
  const n = /^#[0-9a-f]{6}$/i.test(hex)
    ? Number.parseInt(hex.slice(1), 16)
    : 0xff_00_ff;
  const lin = (v        )         => {
    const s = v / 255;

    return s <= 0.040_45 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };

  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
}

class Sink {
  pos           = [];
  nor           = [];
  col           = [];
  /** color 给一个是整面同色；给三个是每个角各自的颜色（地面用，颜色在面上渐变）。 */
  tri(a      , b      , c      , color                           , center             )       {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2];
    let nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);

    if (!(len > 1e-10)) return; // 退化的三角形（圆锥尖、球的两极）不要

    nx /= len;
    ny /= len;
    nz /= len;
    const p = a;
    let [q, r] = [b, c];

    // 凸的零件：法线要背着中心。地面这种没有中心的，照写的顺序。
    if (center) {
      const mx = (a[0] + b[0] + c[0]) / 3 - center[0],
        my = (a[1] + b[1] + c[1]) / 3 - center[1],
        mz = (a[2] + b[2] + c[2]) / 3 - center[2];

      if (nx * mx + ny * my + nz * mz < 0) {
        [q, r] = [r, q];
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }

    const perCorner = Array.isArray(color[0]);
    const cs = (perCorner ? (q === b ? color : [color[0], color[2], color[1]]) : [color, color, color])                      ;
    [p, q, r].forEach((v, k) => {
      this.pos.push(v[0], v[1], v[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(cs[k][0], cs[k][1], cs[k][2]);
    });
  }
  quad(
    a      ,
    b      ,
    c      ,
    d      ,
    color      ,
    center             ,
  )       {
    this.tri(a, b, c, color, center);
    this.tri(a, c, d, color, center);
  }
  done()           {
    return {
      position: new Float32Array(this.pos),
      normal: new Float32Array(this.nor),
      color: new Float32Array(this.col),
    };
  }
}

function placer(part      )                                            {
  const [cx, cy, cz] = part.at;
  const a = part.ry ?? 0,
    b = part.rz ?? 0;
  const cos = Math.cos(a),
    sin = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b);

  // 先抬头（绕 z），再从上往下看逆时针转（x 东 z 南，绕 y 转 a）
  return (x0, y0, z) => {
    const x = x0 * cb - y0 * sb,
      y = x0 * sb + y0 * cb;

    return [cx + x * cos + z * sin, cy + y, cz - x * sin + z * cos];
  };
}

const hash = (a        , b        , seed        )         => {
  const h = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43_758.5453;

  return h - Math.floor(h);
};

function emitBox(sink      , part      , color      )       {
  const P = placer(part);
  const [w, h, d] = part.size.map((v) => v / 2);
  const v = (i        )       =>
    P(i & 1 ? w : -w, i & 2 ? h : -h, i & 4 ? d : -d);
  const faces = [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ];

  for (const [a, b, c, e] of faces)
    sink.quad(v(a), v(b), v(c), v(e), color, part.at);
}

function emitCyl(sink      , part      , color      )       {
  const P = placer(part);
  const n = Math.max(3, part.seg ?? 10);
  const [rx, hh, rz] = [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
  const rt = part.rt ?? 1;
  const ring = (y        , k        )         =>
    Array.from({ length: n }, (_, i) =>
      P(
        Math.cos((i / n) * Math.PI * 2) * rx * k,
        y,
        Math.sin((i / n) * Math.PI * 2) * rz * k,
      ),
    );
  const bot = ring(-hh, 1),
    top = ring(hh, rt);
  const center = P(0, 0, 0);

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;

    if (rt > 0) sink.quad(bot[i], bot[j], top[j], top[i], color, center);
    else sink.tri(bot[i], bot[j], P(0, hh, 0), color, center);

    sink.tri(P(0, -hh, 0), bot[i], bot[j], color, center);

    if (rt > 0) sink.tri(P(0, hh, 0), top[i], top[j], color, center);
  }
}

function emitSphere(sink      , part      , color      , rough        )       {
  const P = placer(part);
  const n = Math.max(4, part.seg ?? 10),
    m = Math.max(2, Math.round(n / 2));
  const [rx, ry, rz] = part.size.map((v) => v / 2);
  const seed = part.seed ?? 1;
  const vert = (i        , j        )       => {
    const th = (j / m) * Math.PI,
      ph = ((i % n) / n) * Math.PI * 2;
    // 两极只有一个点：抖动只按 j 取，不然两极会裂
    const k = rough
      ? 1 + (hash(j === 0 || j === m ? 0 : i % n, j, seed) - 0.5) * 2 * rough
      : 1;
    const pole = j === 0 || j === m;
    let y = (j === 0 ? 1 : j === m ? -1 : Math.cos(th)) * ry * k;

    if (rough && y < -ry * 0.35) y = -ry * 0.35 - (y + ry * 0.35) * 0.3; // 底下压平一点，坐得住

    const st = pole ? 0 : Math.sin(th); // 两极正好是一个点，不留 -0 的缝

    return P(st * Math.cos(ph) * rx * k, y, st * Math.sin(ph) * rz * k);
  };

  const center = P(0, 0, 0);

  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++)
      sink.quad(
        vert(i, j),
        vert(i + 1, j),
        vert(i + 1, j + 1),
        vert(i, j + 1),
        color,
        center,
      );
}

function emitPrism(sink      , part      , color      )       {
  const P = placer(part);
  const poly = part.poly ?? [];

  if (poly.length < 3) return;

  const alongX = part.axis === "x";
  const half = (alongX ? part.size[0] : part.size[2]) / 2;
  const pt = (u        , y        , t        )       =>
    alongX ? P(t, y, u) : P(u, y, t);
  const cu = poly.reduce((s, p) => s + p[0], 0) / poly.length,
    cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const center = pt(cu, cy, 0);
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    const [u0, y0] = poly[i],
      [u1, y1] = poly[(i + 1) % n];
    sink.quad(
      pt(u0, y0, -half),
      pt(u1, y1, -half),
      pt(u1, y1, half),
      pt(u0, y0, half),
      color,
      center,
    );
  }

  for (const t of [-half, half])
    for (let i = 1; i < n - 1; i++)
      sink.tri(
        pt(poly[0][0], poly[0][1], t),
        pt(poly[i][0], poly[i][1], t),
        pt(poly[i + 1][0], poly[i + 1][1], t),
        color,
        center,
      );
}

function emit(sink      , part      )       {
  const color = linearColor(part.c);

  switch (part.s) {
    case "box": {
      emitBox(sink, part, color);
      break;
    }

    case "cyl": {
      emitCyl(sink, part, color);
      break;
    }

    case "sphere": {
      emitSphere(sink, part, color, 0);
      break;
    }

    case "rock": {
      emitSphere(sink, part, color, 0.22);
      break;
    }

    case "prism": {
      emitPrism(sink, part, color);
      break;
    }

    default: {
      throw new Error(`不认识的零件形状：${String(part.s)}`);
    }
  }
}

/** 一个零件单独的三角形（测试拿来查封不封口）。 */
export function meshPart(part      )           {
  const sink = new Sink();
  emit(sink, part);

  return sink.done();
}

/** 一串零件按材质槽合成：一个槽一块几何。 */
export function compile(parts                 )           {
  const sinks = new Map            ();

  for (const part of parts) {
    const slot = part.m ?? "solid";

    if (!sinks.has(slot)) sinks.set(slot, new Sink());

    emit(sinks.get(slot) , part);
  }

  const out           = {};

  for (const [slot, sink] of sinks) out[slot] = sink.done();

  return out;
}

/** 高度场 → 地面三角形。colorAt 按三角形中心给颜色（低多边形，一个三角形一个颜色）。 */
export function heightfield(o   
             
             
               
             
             
                                           
                                                                      
 )           {
  const sink = new Sink();
  const { x0, z0, cell, nx, nz } = o;
  const H           = [];

  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++)
      H.push(o.height(x0 + i * cell, z0 + j * cell));

  const v = (i        , j        )       => [
    x0 + i * cell,
    H[j * (nx + 1) + i],
    z0 + j * cell,
  ];
  const cache = new Map              ();
  const rgbOf = (hex        )       => {
    let rgb = cache.get(hex);
    if (!rgb) {
      rgb = linearColor(hex);
      cache.set(hex, rgb);
    }
    return rgb;
  };
  // 每个格点一个颜色（坡度看它和四邻的高差），面上按三个角渐变：沙滩、草地、岩石之间是过渡，不是一格一格的锯齿
  const C         = [];
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const h = H[j * (nx + 1) + i];
      let rise = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && ii <= nx && jj >= 0 && jj <= nz) rise = Math.max(rise, Math.abs(H[jj * (nx + 1) + ii] - h));
      }
      C.push(rgbOf(o.colorAt(x0 + i * cell, h, z0 + j * cell, rise / cell)));
    }
  const c3 = (i        , j        )       => C[j * (nx + 1) + i];

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = v(i, j),
        b = v(i + 1, j),
        c = v(i + 1, j + 1),
        d = v(i, j + 1);
      const [ka, kb, kc, kd] = [c3(i, j), c3(i + 1, j), c3(i + 1, j + 1), c3(i, j + 1)];
      // 朝上：从上往下看是顺时针写（z 往南），所以 a d c、a c b
      sink.tri(a, d, c, [ka, kd, kc], null);
      sink.tri(a, c, b, [ka, kc, kb], null);
    }
  }

  return sink.done();
}

/** 贴着地面的带子（路）：沿一串点每隔 step 米取一次地面高度，抬高 lift。 */
export function ribbons(
  list            
                                     
                  
                  
                                            
                  
     ,
  height                                  ,
  lift = 0.06,
  step = 1,
)           {
  const sink = new Sink();

  for (const r of list) {
    const color = linearColor(r.color);
    const samples                                     = []; // x, z, 方向 x, 方向 z

    for (let i = 0; i + 1 < r.pts.length; i++) {
      const [ax, az] = r.pts[i],
        [bx, bz] = r.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);

      if (len < 1e-6) continue;

      const n = Math.max(1, Math.ceil(len / step));

      for (let k = i === 0 ? 0 : 1; k <= n; k++)
        samples.push([
          ax + ((bx - ax) * k) / n,
          az + ((bz - az) * k) / n,
          (bx - ax) / len,
          (bz - az) / len,
        ]);
    }

    const half = r.width / 2;
    const up = r.lift ?? lift;
    const edge = (s                                  , side        )       => {
      const x = s[0] - s[3] * half * side,
        z = s[1] + s[2] * half * side;

      return [x, Math.max(height(x, z), height(s[0], s[1])) + up, z];
    };

    for (let i = 0; i + 1 < samples.length; i++) {
      const a = edge(samples[i], 1),
        b = edge(samples[i], -1),
        c = edge(samples[i + 1], -1),
        d = edge(samples[i + 1], 1);

      for (const [p, q, t] of [
        [a, b, c],
        [a, c, d],
      ]                        ) {
        // 路面朝上
        const ux = q[0] - p[0],
          uz = q[2] - p[2],
          vx = t[0] - p[0],
          vz = t[2] - p[2];

        if (uz * vx - ux * vz >= 0) sink.tri(p, q, t, color, null);
        else sink.tri(p, t, q, color, null);
      }
    }
  }

  return sink.done();
}

/** 合起来一共几个三角形。 */
export function triangleCount(c          )         {
  return Object.values(c).reduce(
    (sum, m) => sum + (m ? m.position.length / 9 : 0),
    0,
  );
}
