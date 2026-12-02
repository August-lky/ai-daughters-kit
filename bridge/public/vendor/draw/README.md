# 画画用的三支笔（2026-11-06 老大批的）

`src/draw-picture.js` 画画时把这三个文件原样内联进页面（页面照旧不联网），在页面里是全局变量。
都是 MIT，许可证放在旁边的 `*.LICENSE`。文件是从 npm 包里原样拷出来的浏览器能直接跑的那份，没改过。

| 文件 | 来源（npm 包里的路径） | 页面里的全局 | sha256 |
|---|---|---|---|
| rough.js | roughjs@4.6.6 `bundled/rough.js` | `rough` | 6853af8619532f3939b156cd16824d2e14f31e71d3df306ad5558eeafacab194 |
| perfect-freehand.cjs.js | perfect-freehand@1.2.2 `dist/cjs/index.js` | `getStroke`、`getStrokePoints`、`getStrokeOutlinePoints` | 34f7a6ee87cf16446c5608179a4f94022126b50216066f8dd57bb16138eee710 |
| simplex-noise.cjs.js | simplex-noise@4.0.3 `dist/cjs/simplex-noise.js` | `createNoise2D`、`createNoise3D`、`createNoise4D` | 99c7c2aad863a20aa9b544b88f2223a6c53435fe7e43bc21b8dd1f8de78ff107 |

后两个是 CommonJS 写法，内联时套一层 `module / exports` 再挂到 `window` 上（见 `vendorScripts()`）。
升级：`npm pack 包名@版本` 取包，只拷上面这几个文件和 LICENSE，改这张表和 `scripts/test-draw.mjs` 里的版本检查。
