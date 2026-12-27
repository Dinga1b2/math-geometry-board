/* F1.2 阶段 1 函数渲染模块单元测试：采样、定义域、裁剪、断线、采样上限、交点标记与 SVG 安全 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require(path.join(__dirname, '..', 'js/functions/function-core.js'));
const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
const render = require(path.join(__dirname, '..', 'js/functions/function-render.js'));
const exact = core.exact;
const RENDER_SRC = fs.readFileSync(path.join(__dirname, '..', 'js/functions/function-render.js'), 'utf8');
const CORE_SRC = fs.readFileSync(path.join(__dirname, '..', 'js/functions/function-core.js'), 'utf8');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + ' :: ' + (err && err.message ? err.message : err));
  }
}

/* ============================ 辅助函数 ============================ */

function makeDef(expr) {
  const res = core.parseFunction('y=' + expr);
  assert.ok(res.ok, 'parse failed y=' + expr + ': ' + JSON.stringify(res.error));
  return res.definition;
}

function parseFn(text) {
  const res = core.parseFunction(text);
  assert.ok(res.ok, 'parse failed ' + text + ': ' + JSON.stringify(res.error));
  return res.definition;
}

function makeView(opts) {
  const o = opts || {};
  const width = o.width === undefined ? 800 : o.width;
  const height = o.height === undefined ? 600 : o.height;
  const scale = o.scale === undefined ? 50 : o.scale;
  const cx = o.cx === undefined ? 0 : o.cx;
  const cy = o.cy === undefined ? 0 : o.cy;
  const xMin = o.xMin === undefined ? cx - width / (2 * scale) : o.xMin;
  const xMax = o.xMax === undefined ? cx + width / (2 * scale) : o.xMax;
  return {
    width: width,
    height: height,
    xMin: xMin,
    xMax: xMax,
    toScreenX: function (x) { return (x - cx) * scale + width / 2; },
    toScreenY: function (y) { return height / 2 - (y - cy) * scale; }
  };
}

/* 独立解析 path 字符串：返回子路径数组，每个子路径为 [{x,y}, ...] */
function parsePath(d) {
  assert.strictEqual(typeof d, 'string', 'path must be string');
  if (!d) return [];
  const subpaths = [];
  const re = /([ML])(-?\d+(?:\.\d+)?)[ \t]+(-?\d+(?:\.\d+)?)/g;
  let m;
  let cursor = 0;
  let current = null;
  while ((m = re.exec(d)) !== null) {
    const between = d.slice(cursor, m.index);
    assert.ok(/^\s*$/.test(between), 'unexpected path content: ' + JSON.stringify(between));
    cursor = re.lastIndex;
    const pt = { x: Number(m[2]), y: Number(m[3]) };
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), 'non-finite path coordinate');
    if (m[1] === 'M') {
      current = [pt];
      subpaths.push(current);
    } else {
      assert.ok(current && current.length >= 1, 'L without preceding M');
      current.push(pt);
    }
  }
  assert.ok(/^\s*$/.test(d.slice(cursor)), 'unexpected trailing path content: ' + JSON.stringify(d.slice(cursor)));
  return subpaths;
}

function allSamples(result) {
  const out = [];
  for (const run of result.runs || []) {
    for (const s of run) out.push(s);
  }
  return out;
}

function assertSafeSvg(svg) {
  assert.strictEqual(typeof svg, 'string');
  assert.ok(!/NaN/.test(svg), 'SVG contains NaN: ' + svg.slice(0, 200));
  assert.ok(!/Infinity/.test(svg), 'SVG contains Infinity: ' + svg.slice(0, 200));
  assert.ok(!/undefined/.test(svg), 'SVG contains undefined: ' + svg.slice(0, 200));
  assert.ok(!/\be[+-]?\d{4,}/.test(svg), 'SVG contains runaway numeric magnitude');
}

function assertFlat(def, ctx, result, flatness) {
  let checked = 0;
  for (const run of result.runs) {
    for (let i = 1; i < run.length; i++) {
      const p1 = run[i - 1];
      const p2 = run[i];
      if (!p1.ok || !p2.ok) continue;
      const xm = (p1.x + p2.x) / 2;
      const ev = core.evaluateNumeric(def, xm);
      assert.ok(ev.ok, 'midpoint evaluation failed at x=' + xm);
      const mx = ctx.toScreenX(xm);
      const my = ctx.toScreenY(ev.value);
      const dx = p2.sx - p1.sx;
      const dy = p2.sy - p1.sy;
      const len2 = dx * dx + dy * dy;
      let dev;
      if (!(len2 > 1e-18)) {
        dev = Math.hypot(mx - p1.sx, my - p1.sy);
      } else {
        let t = ((mx - p1.sx) * dx + (my - p1.sy) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        dev = Math.hypot(mx - (p1.sx + dx * t), my - (p1.sy + dy * t));
      }
      assert.ok(dev <= flatness + 1e-6, 'adaptive sagitta ' + dev + ' exceeds ' + flatness + ' at x=' + xm);
      checked++;
    }
  }
  return checked;
}

/* ============================ 1. 模块导出与 UMD ============================ */

test('T01 公开 API 导出与 LIMITS 冻结', () => {
  assert.strictEqual(typeof render.VERSION, 'string');
  assert.ok(render.LIMITS && Object.isFrozen(render.LIMITS));
  for (const key of ['MAX_DEPTH', 'DEFAULT_MAX_DEPTH', 'MAX_SAMPLES', 'DEFAULT_MAX_SAMPLES', 'FLATNESS_PX', 'VIEWPORT_PADDING', 'MAX_CANVAS_SIZE', 'COORD_CLAMP']) {
    assert.ok(typeof render.LIMITS[key] === 'number' && Number.isFinite(render.LIMITS[key]), 'missing limit ' + key);
  }
  assert.ok(render.LIMITS.MAX_DEPTH <= 16 && render.LIMITS.MAX_SAMPLES <= 1024, 'limits must be bounded');
  for (const fn of ['sampleCurve', 'renderCurve', 'renderCurves', 'renderIntersections', 'renderScene', 'clipSegmentToRect', 'escapeXml']) {
    assert.strictEqual(typeof render[fn], 'function', 'missing export ' + fn);
  }
});

test('T02 浏览器普通 script 加载（无 module/require）暴露全局 GeoFunctionRender', () => {
  const context = vm.createContext({});
  vm.runInContext(CORE_SRC, context, { filename: 'function-core.js' });
  vm.runInContext(RENDER_SRC, context, { filename: 'function-render.js' });
  const g = vm.runInContext('({ core: GeoFunctionCore, render: GeoFunctionRender })', context);
  assert.ok(g.core && g.render, 'globals not exposed');
  const def = g.core.parseFunction('y=x^2').definition;
  const ctx = makeView({ scale: 15, xMin: -4, xMax: 4 });
  const res = g.render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.path.indexOf('M') === 0);
  const svg = g.render.renderCurve(def, ctx, { color: '#123456' });
  assert.ok(svg.indexOf('<path class="function-curve"') === 0);
  assert.ok(svg.indexOf('stroke="#123456"') > -1);
});

/* ============================ 2. 坐标映射与视口变化 ============================ */

test('T03 一次函数路径与外部坐标变换严格一致', () => {
  const def = makeDef('2x+1');
  const ctx = makeView({ width: 800, height: 600, scale: 10, xMin: -10, xMax: 10 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.kind, 'linear');
  assert.deepStrictEqual(res.range, { min: -10, max: 10 });
  assert.strictEqual(res.path, 'M300 490 L500 90');
  assert.strictEqual(res.segments.length, 1);
  assert.strictEqual(res.segments[0].length, 2);
  assert.deepStrictEqual(res.segments[0][0], { x: 300, y: 490 });
  assert.deepStrictEqual(res.segments[0][1], { x: 500, y: 90 });
  assert.strictEqual(res.truncated, false);
});

test('T04 坐标转换经由外部 toScreenX/toScreenY，且 y 来自核心求值', () => {
  const def = makeDef('2x+1');
  const base = makeView({ width: 800, height: 600, scale: 10, xMin: -10, xMax: 10 });
  const xs = [];
  const ys = [];
  const spy = {
    width: base.width,
    height: base.height,
    xMin: base.xMin,
    xMax: base.xMax,
    toScreenX: function (x) { xs.push(x); return base.toScreenX(x); },
    toScreenY: function (y) { ys.push(y); return base.toScreenY(y); }
  };
  const res = render.sampleCurve(def, spy);
  assert.strictEqual(res.ok, true);
  assert.ok(xs.length >= 2);
  assert.strictEqual(xs.length, ys.length, 'toScreenY should be called once per toScreenX');
  for (let i = 0; i < xs.length; i++) {
    assert.ok(Number.isFinite(xs[i]) && Number.isFinite(ys[i]));
    assert.strictEqual(ys[i], 2 * xs[i] + 1, 'toScreenY input must equal y=2x+1 evaluated from core');
  }
});

test('T05 视口平移缩放变化：范围与屏幕坐标随上下文改变', () => {
  const def = makeDef('x');
  const viewA = makeView({ width: 800, height: 600, scale: 10, cx: 0, cy: 0, xMin: -10, xMax: 10 });
  const viewB = makeView({ width: 600, height: 400, scale: 20, cx: 2, cy: -1, xMin: -10, xMax: 10 });
  const a = render.sampleCurve(def, viewA);
  const b = render.sampleCurve(def, viewB);
  assert.strictEqual(a.ok, true);
  assert.strictEqual(b.ok, true);
  assert.deepStrictEqual(a.range, { min: -10, max: 10 });
  assert.deepStrictEqual(b.range, { min: -10, max: 10 });
  const sa = allSamples(a);
  const sb = allSamples(b);
  assert.ok(sa.length >= 2 && sb.length >= 2);
  for (const s of sa) {
    assert.strictEqual(s.sx, viewA.toScreenX(s.x));
    assert.strictEqual(s.sy, viewA.toScreenY(s.x));
  }
  for (const s of sb) {
    assert.strictEqual(s.sx, viewB.toScreenX(s.x));
    assert.strictEqual(s.sy, viewB.toScreenY(s.x));
  }
  // 相同数学点在不同缩放/平移下映射关系：(sx_B - W_B/2)/scale_B + cx_B == (sx_A - W_A/2)/scale_A + cx_A
  const backA = (sa[0].sx - 800 / 2) / 10 + 0;
  const backB = (sb[0].sx - 600 / 2) / 20 + 2;
  assert.ok(Math.abs(backA - backB) < 1e-9, 'viewport mapping mismatch');
});

test('T06 默认视口范围来自上下文 xMin/xMax 且与屏幕宽度一致', () => {
  const def = makeDef('x^2-1');
  const ctxDefault = makeView({ width: 800, height: 600, scale: 50 });
  assert.strictEqual(ctxDefault.xMin, -8);
  assert.strictEqual(ctxDefault.xMax, 8);
  const res = render.sampleCurve(def, ctxDefault);
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.range, { min: -8, max: 8 });
  const samples = allSamples(res);
  assert.ok(samples.length >= 2);
  assert.strictEqual(Math.min.apply(null, samples.map((s) => s.x)), -8);
  assert.strictEqual(Math.max.apply(null, samples.map((s) => s.x)), 8);
});

test('T07 无效上下文返回 INVALID_CONTEXT 且不抛异常', () => {
  const def = makeDef('x');
  const good = makeView({});
  const cases = [
    null,
    undefined,
    {},
    { width: 800, height: 600, toScreenX: good.toScreenX },
    { width: 800, height: 600, toScreenY: good.toScreenY, xMin: -1, xMax: 1 },
    { width: 0, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1 },
    { width: -10, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1 },
    { width: 800, height: Infinity, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1 },
    { width: 800, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: 1, xMax: 1 },
    { width: 800, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: 2, xMax: -2 },
    { width: 800, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY },
    { width: 800, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1, padding: -1 },
    { width: 800, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1, padding: 500 },
    { width: 1e9, height: 600, toScreenX: good.toScreenX, toScreenY: good.toScreenY, xMin: -1, xMax: 1 }
  ];
  for (const ctx of cases) {
    const res = render.sampleCurve(def, ctx);
    assert.strictEqual(res.ok, false, 'expected failure for ctx ' + JSON.stringify(ctx && { w: ctx.width, h: ctx.height }));
    assert.strictEqual(res.error.code, 'INVALID_CONTEXT');
    assert.strictEqual(res.path, '');
    assert.strictEqual(render.renderCurve(def, ctx), '');
  }
});

/* ============================ 3. 一次、二次函数采样与自适应 ============================ */

test('T08 常数函数输出单一线段并覆盖完整视口', () => {
  const def = makeDef('3');
  assert.strictEqual(def.kind, 'constant');
  const ctx = makeView({ width: 800, height: 600, scale: 20 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.kind, 'constant');
  // xMin=-20 -> sx=0? width=800 scale=20 => xMin=-20, xMax=20 -> sx 0..800; y=3 -> sy=300-60=240
  assert.strictEqual(res.path, 'M0 240 L800 240');
  assert.strictEqual(res.samples, 3);
  assert.strictEqual(res.truncated, false);
});

test('T09 二次函数 y=x^2 顶点采样且自适应细分满足弦偏差阈值', () => {
  const def = makeDef('x^2');
  assert.strictEqual(def.kind, 'quadratic');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.kind, 'quadratic');
  assert.ok(res.samples >= 10 && res.samples <= render.LIMITS.DEFAULT_MAX_SAMPLES, 'samples=' + res.samples);
  assert.strictEqual(res.truncated, false);
  const samples = allSamples(res);
  const vertex = samples.filter((s) => s.x === 0);
  assert.strictEqual(vertex.length, 1, 'vertex x=0 must be sampled exactly');
  assert.strictEqual(vertex[0].y, 0);
  assert.strictEqual(vertex[0].sx, 400);
  assert.strictEqual(vertex[0].sy, 300);
  assert.ok(res.path.indexOf('400 300') > -1, 'vertex must appear in path');
  // 对称性：样本 x 正负配对
  const xs = samples.map((s) => s.x).sort((a, b) => a - b);
  assert.strictEqual(xs[0], -4);
  assert.strictEqual(xs[xs.length - 1], 4);
  for (const x of xs) {
    assert.ok(xs.some((v) => Math.abs(v + x) < 1e-12), 'sample set not symmetric at x=' + x);
  }
  const checked = assertFlat(def, ctx, res, render.LIMITS.FLATNESS_PX);
  assert.ok(checked >= 8, 'expected enough sagitta checks, got ' + checked);
});

test('T10 高曲率二次函数按 flatnessPx 自适应加密且不超预算', () => {
  const def = makeDef('5x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 30, xMin: -1, xMax: 1 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.truncated, false);
  assert.ok(res.samples > 12 && res.samples <= render.LIMITS.DEFAULT_MAX_SAMPLES, 'samples=' + res.samples);
  const checked = assertFlat(def, ctx, res, render.LIMITS.FLATNESS_PX);
  assert.ok(checked > 8, 'curved parabola should have many chords, got ' + checked);
  // 提高精度要求后采样点应增加
  const finer = render.sampleCurve(def, ctx, { flatnessPx: 0.1 });
  assert.strictEqual(finer.ok, true);
  assert.strictEqual(finer.truncated, false);
  assert.ok(finer.samples > res.samples, 'smaller flatness must refine more: ' + finer.samples + ' vs ' + res.samples);
  assertFlat(def, ctx, finer, 0.1);
});

test('T11 顶点锚点使左右分支在顶点处连续且不跨越顶点丢弃', () => {
  const def = makeDef('x^2-2x');
  // 顶点 x=1, y=-1；视口 x∈[1.5,4] 时顶点在视口外；x∈[-2,4] 时顶点在视口内
  const outside = render.sampleCurve(def, makeView({ scale: 30, xMin: 1.5, xMax: 4 }));
  assert.strictEqual(outside.ok, true);
  assert.deepStrictEqual(outside.range, { min: 1.5, max: 4 });
  const inside = render.sampleCurve(def, makeView({ scale: 30, xMin: -2, xMax: 4 }));
  assert.strictEqual(inside.ok, true);
  const samples = allSamples(inside);
  assert.ok(samples.some((s) => Math.abs(s.x - 1) < 1e-12 && Math.abs(s.y + 1) < 1e-12), 'vertex (1,-1) not sampled');
  assert.strictEqual(inside.segments.length, 1);
});

test('T12 maxDepth=0 退化为单弦，不进行递归细分', () => {
  const def = makeDef('x');
  const ctx = makeView({ width: 800, height: 600, scale: 10, xMin: -10, xMax: 10 });
  const res = render.sampleCurve(def, ctx, { maxDepth: 0 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.samples, 2);
  assert.strictEqual(res.segments.length, 1);
  assert.strictEqual(res.segments[0].length, 2);
  assert.strictEqual(res.path, 'M300 400 L500 200');
});

test('T13 非法的 maxDepth/maxSamples 被钳制而不抛异常', () => {
  const def = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const neg = render.sampleCurve(def, ctx, { maxDepth: -5, maxSamples: -5 });
  assert.strictEqual(neg.ok, true);
  assert.ok(neg.samples <= 1, 'maxSamples=-5 must clamp to 1, got ' + neg.samples);
  assert.strictEqual(neg.truncated, true);
  assertSafeSvg(neg.path);

  const huge = render.sampleCurve(def, ctx, { maxDepth: 1000, maxSamples: 1e9 });
  assert.strictEqual(huge.ok, true);
  assert.ok(huge.samples <= render.LIMITS.MAX_SAMPLES, 'samples must be capped by LIMITS.MAX_SAMPLES');
  assert.ok(huge.samples >= 10);
});

/* ============================ 4. 定义域与开闭端点 ============================ */

test('T14 闭区间 [1,3] 端点包含，路径端点与视口一致', () => {
  const def = parseFn('y=x^2; x∈[1,3]');
  const ctx = makeView({ width: 800, height: 600, scale: 30, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.range, { min: 1, max: 3 });
  const samples = allSamples(res);
  assert.strictEqual(samples[0].x, 1);
  assert.strictEqual(samples[0].y, 1);
  assert.strictEqual(samples[samples.length - 1].x, 3);
  assert.strictEqual(samples[samples.length - 1].y, 9);
  assert.strictEqual(res.path.indexOf('M430 270'), 0);
  assert.ok(/ L490 30$/.test(res.path), 'closed right endpoint expected: ' + res.path);
  assert.strictEqual(res.truncated, false);
});

test('T15 开区间 (1,3) 端点向内微移，所有采样严格位于定义域内部', () => {
  const def = parseFn('y=x^2; x∈(1,3)');
  const ctx = makeView({ width: 800, height: 600, scale: 30, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.range.min > 1 && res.range.min < 1.001, 'open left bound not nudged: ' + res.range.min);
  assert.ok(res.range.max < 3 && res.range.max > 2.999, 'open right bound not nudged: ' + res.range.max);
  const samples = allSamples(res);
  assert.ok(samples.length >= 2);
  for (const s of samples) {
    assert.ok(core.domainContainsApprox(def.domain, s.x), 'sample outside open domain: ' + s.x);
    assert.ok(s.x > 1 && s.x < 3);
  }
  assert.ok(res.path.indexOf('M') === 0 && res.path.length > 0);
  const last = samples[samples.length - 1];
  assert.ok(last.x < 3 && last.y < 9, 'open right endpoint must not reach x=3 exactly');
  assert.ok(last.sy > 30, 'right endpoint must remain strictly above y=9 boundary');
});

test('T16 半开区间 [1,3) 左闭右开', () => {
  const def = parseFn('y=x^2; x∈[1,3)');
  const ctx = makeView({ width: 800, height: 600, scale: 30, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.range.min, 1);
  assert.ok(res.range.max < 3 && res.range.max > 2.999);
  const samples = allSamples(res);
  assert.strictEqual(samples[0].x, 1);
  assert.strictEqual(samples[0].ok, true);
  for (const s of samples) assert.ok(s.x >= 1 && s.x < 3);
  assert.strictEqual(res.path.indexOf('M430 270'), 0);
});

test('T17 定义域与视口无交集时返回空路径且不采样', () => {
  const def = parseFn('y=x^2; x∈[20,30]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.path, '');
  assert.strictEqual(res.samples, 0);
  assert.strictEqual(res.runs.length, 0);
  assert.strictEqual(res.segments.length, 0);
  assert.deepStrictEqual(res.range, { min: null, max: null });
  assert.strictEqual(render.renderCurve(def, ctx), '');
});

test('T18 定义域部分超出视口时仅绘制交集区间', () => {
  const def = parseFn('y=x; x∈[-20,2]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.range, { min: -8, max: 2 });
  const samples = allSamples(res);
  for (const s of samples) assert.ok(s.x >= -8 && s.x <= 2);
  assert.strictEqual(samples[0].x, -8);
  assert.strictEqual(samples[samples.length - 1].x, 2);
});

test('T19 单点闭定义域 [2,2] 支持孤立点输出开关', () => {
  const def = parseFn('y=x^2; x∈[2,2]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.range, { min: 2, max: 2 });
  assert.strictEqual(res.samples, 1);
  assert.strictEqual(res.path, 'M500 100');
  assert.strictEqual(res.segments.length, 1);
  assert.strictEqual(res.segments[0].length, 1);

  const off = render.sampleCurve(def, ctx, { includeIsolatedPoint: false });
  assert.strictEqual(off.ok, true);
  assert.strictEqual(off.path, '');
  assert.strictEqual(off.samples, 1);
});

test('T20 单点定义域本身在视口外时不输出', () => {
  const def = parseFn('y=x^2; x∈[20,20]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.path, '');
  assert.strictEqual(res.samples, 0, 'domain outside viewport intersects to empty range before sampling');
  assert.deepStrictEqual(res.range, { min: null, max: null });
});

/* ============================ 5. 裁剪、断线、异常数值 ============================ */

test('T21 clipSegmentToRect 独立线段裁剪行为', () => {
  const rect = { x1: 0, y1: 0, x2: 100, y2: 100 };
  const inside = render.clipSegmentToRect(10, 10, 90, 90, rect);
  assert.deepStrictEqual(inside, [{ x: 10, y: 10 }, { x: 90, y: 90 }]);

  const crossing = render.clipSegmentToRect(-50, 50, 150, 50, rect);
  assert.deepStrictEqual(crossing, [{ x: 0, y: 50 }, { x: 100, y: 50 }]);

  const diag = render.clipSegmentToRect(-100, -100, 200, 200, rect);
  assert.deepStrictEqual(diag, [{ x: 0, y: 0 }, { x: 100, y: 100 }]);

  const corner = render.clipSegmentToRect(-10, 50, 50, -10, rect);
  assert.deepStrictEqual(corner, [{ x: 0, y: 40 }, { x: 40, y: 0 }]);

  assert.strictEqual(render.clipSegmentToRect(-10, -10, -1, -1, rect), null);
  assert.strictEqual(render.clipSegmentToRect(110, 10, 200, 200, rect), null);
  assert.strictEqual(render.clipSegmentToRect(10, 110, 200, 200, rect), null);
  assert.strictEqual(render.clipSegmentToRect(NaN, 1, 2, 3, rect), null);
  assert.strictEqual(render.clipSegmentToRect(1, 1, Infinity, 3, rect), null);
  assert.strictEqual(render.clipSegmentToRect(1, 1, 2, 2, null), null);
  assert.strictEqual(render.clipSegmentToRect(1, 1, 2, 2, { x1: 5, y1: 0, x2: 1, y2: 10 }), null);
  const point = render.clipSegmentToRect(50, 50, 50, 50, rect);
  assert.deepStrictEqual(point, [{ x: 50, y: 50 }, { x: 50, y: 50 }]);
  assert.strictEqual(render.clipSegmentToRect(100, 0, 100, 100, rect).length, 2);
});

test('T22 曲线超出视口部分被裁剪，所有输出坐标位于视口矩形内', () => {
  const def = makeDef('x');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  const subs = parsePath(res.path);
  assert.strictEqual(subs.length, 1);
  assert.ok(subs[0].length >= 2);
  for (const pt of subs[0]) {
    assert.ok(pt.x >= -2 - 1e-9 && pt.x <= 802 + 1e-9, 'sx out of padded rect: ' + pt.x);
    assert.ok(pt.y >= -2 - 1e-9 && pt.y <= 602 + 1e-9, 'sy out of padded rect: ' + pt.y);
  }
  // 直线 y=x 在视口 [-8,8] 下应被上下边界裁剪：sy 触及 602 与 -2
  const ys = subs[0].map((p) => p.y);
  assert.ok(Math.abs(Math.max.apply(null, ys) - 602) < 1e-6, 'bottom clip missing');
  assert.ok(Math.abs(Math.min.apply(null, ys) - (-2)) < 1e-6, 'top clip missing');
});

test('T23 完全位于视口外的曲线返回空路径但采样正常', () => {
  const def = makeDef('x^2+100');
  const ctx = makeView({ width: 800, height: 600, scale: 20, xMin: -8, xMax: 8 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.path, '');
  assert.strictEqual(res.segments.length, 0);
  assert.ok(res.samples > 3, 'sampling should still happen');
  assert.ok(res.runs.length === 1 && res.runs[0].every((s) => s.ok), 'all samples valid, only off-screen');
  assert.strictEqual(render.renderCurve(def, ctx), '');
});

test('T24 U 形曲线在视口内被裁剪为单段连通子路径', () => {
  const def = makeDef('x^2-1');
  // 视口 y∈[-3,3]，y=x^2-1 可见部分 |x|<=2（含 2px padding 后略超出）
  const ctx = makeView({ width: 800, height: 600, scale: 100, xMin: -4, xMax: 4 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  const subs = parsePath(res.path);
  assert.strictEqual(subs.length, 1, 'clipped parabola should stay one subpath');
  for (const pt of subs[0]) {
    assert.ok(pt.x >= -2 - 1e-9 && pt.x <= 802 + 1e-9);
    assert.ok(pt.y >= -2 - 1e-9 && pt.y <= 602 + 1e-9);
  }
  const xs = subs[0].map((p) => p.x);
  // 可见区间 x≈[-2.005,2.005] → 屏幕 ≈[199.5,600.5]
  assert.ok(Math.abs(Math.min.apply(null, xs) - 200) < 1, 'left clip edge ~200, got ' + Math.min.apply(null, xs));
  assert.ok(Math.abs(Math.max.apply(null, xs) - 600) < 1, 'right clip edge ~600, got ' + Math.max.apply(null, xs));
  const ys = subs[0].map((p) => p.y);
  assert.ok(Math.max.apply(null, ys) > 390 && Math.min.apply(null, ys) <= 0, 'vertex and top edges should be present');
});

test('T25 端点求值失败（溢出）不丢弃区间内部可绘制部分', () => {
  const def = makeDef('900000000000000000000000*x');
  assert.strictEqual(def.kind, 'linear');
  const ctx = {
    width: 800,
    height: 600,
    xMin: -1e300,
    xMax: 1e300,
    toScreenX: function (x) { return 400 + x * 1e-297; },
    toScreenY: function (y) { return 300 - Math.max(-1e6, Math.min(1e6, y)); }
  };
  assert.strictEqual(core.evaluateNumeric(def, -1e300).ok, false, 'left endpoint evaluation should overflow');
  assert.strictEqual(core.evaluateNumeric(def, 1e300).ok, false, 'right endpoint evaluation should overflow');
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.path.length > 0, 'interior valid part must not be discarded');
  assert.strictEqual(res.path, 'M400 300', 'only x=0 is representable inside budget');
  assert.ok(res.samples <= render.LIMITS.MAX_SAMPLES);
  assert.ok(res.runs.length >= 1);
  const flat = allSamples(res);
  assert.ok(flat.some((s) => s.x === 0 && s.y === 0));
  assertSafeSvg(res.path);
});

test('T26 一非有限屏幕值导致断线：不跨越无效区间连线', () => {
  const def = makeDef('x^2');
  const ctx = {
    width: 800,
    height: 600,
    xMin: -4,
    xMax: 4,
    toScreenX: function (x) { return 400 + 15 * x; },
    toScreenY: function (y) { return y > 2 ? NaN : 300 - 15 * y; }
  };
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.path.length > 0, 'valid arc must still be rendered');
  const subs = parsePath(res.path);
  assert.strictEqual(subs.length, 1, 'valid arc around vertex should be connected');
  for (const pt of subs[0]) {
    // y <= 2 => sy >= 270；只允许 0.01 舍入误差
    assert.ok(pt.y >= 269.99, 'segment crosses invalid region: sy=' + pt.y);
    assert.ok(pt.x >= 360 && pt.x <= 440, 'arc should stay around vertex');
  }
  const xs = subs[0].map((p) => p.x);
  assert.ok(Math.min.apply(null, xs) < 381 && Math.max.apply(null, xs) > 419, 'both sides of vertex must render');
});

test('T27 屏幕坐标非有限时按无效样本处理且不输出非有限值', () => {
  const def = makeDef('x');
  const ctx = {
    width: 800,
    height: 600,
    xMin: -8,
    xMax: 8,
    toScreenX: function () { return Infinity; },
    toScreenY: function (y) { return 300 - 50 * y; }
  };
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.path, '');
  assert.ok(res.samples >= 2);
  assert.ok(allSamples(res).every((s) => !s.ok && s.reason === 'NON_FINITE_SCREEN'));
  assertSafeSvg(render.renderCurve(def, ctx));
});

test('T28 视口极端缩放时坐标被限制在上限内且不出现失控数字', () => {
  const def = makeDef('x');
  const ctx = {
    width: 800,
    height: 600,
    xMin: -8,
    xMax: 8,
    toScreenX: function (x) { return x * 1e300; },
    toScreenY: function (y) { return 300 - y * 1e300; }
  };
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  const lim = render.LIMITS.COORD_CLAMP;
  for (const s of allSamples(res)) {
    assert.ok(Math.abs(s.sx) <= lim && Math.abs(s.sy) <= lim, 'coordinate not clamped: ' + s.sx + ',' + s.sy);
  }
  const subs = parsePath(res.path);
  for (const sub of subs) {
    for (const pt of sub) {
      assert.ok(Math.abs(pt.x) <= lim && Math.abs(pt.y) <= lim);
      assert.ok(pt.x >= -2 - 1e-9 && pt.x <= 802 + 1e-9 && pt.y >= -2 - 1e-9 && pt.y <= 602 + 1e-9);
    }
  }
  assertSafeSvg(render.renderCurve(def, ctx));
});

/* ============================ 6. 采样上限与性能 ============================ */

test('T29 maxSamples 预算耗尽时截断并保留已有路径', () => {
  const def = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const res = render.sampleCurve(def, ctx, { maxSamples: 5 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.truncated, true);
  assert.strictEqual(res.samples, 5, 'budget should be consumed exactly');
  const subs = parsePath(res.path);
  assert.ok(subs.length >= 1, 'partial path expected');
  assertSafeSvg(res.path);
  const svg = render.renderCurve(def, ctx, { maxSamples: 5 });
  assert.ok(svg.indexOf('<path class="function-curve"') === 0);
  assertSafeSvg(svg);
});

test('T30 maxSamples=1 极端预算下不崩溃且输出合法', () => {
  const def = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const res = render.sampleCurve(def, ctx, { maxSamples: 1 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.truncated, true);
  assert.ok(res.samples <= 1);
  assertSafeSvg(res.path);
  parsePath(res.path);
});

test('T31 默认采样上限内高曲率函数路径点数量受控', () => {
  const def = makeDef('1000x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 20, xMin: -0.2, xMax: 0.2 });
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.samples <= render.LIMITS.DEFAULT_MAX_SAMPLES, 'samples=' + res.samples);
  assert.ok(res.samples <= render.LIMITS.MAX_SAMPLES);
  const subs = parsePath(res.path);
  let total = 0;
  for (const s of subs) total += s.length;
  assert.ok(total <= render.LIMITS.MAX_SAMPLES + 4, 'path vertices should be bounded');
  assertSafeSvg(res.path);
});

test('T32 性能基线：默认参数渲染二次函数单次平均耗时受控', () => {
  const def = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const runs = 30;
  const start = process.hrtime.bigint();
  let last = null;
  for (let i = 0; i < runs; i++) {
    last = render.renderCurve(def, ctx);
    assert.ok(last.length > 0);
  }
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  const perCall = elapsedMs / runs;
  const sampleRes = render.sampleCurve(def, ctx);
  console.log('PERF  renderCurve(y=x^2, default): total=' + elapsedMs.toFixed(2) + 'ms avg=' + perCall.toFixed(3) + 'ms samples=' + sampleRes.samples);
  assert.ok(perCall < 100, 'renderCurve too slow: ' + perCall.toFixed(3) + 'ms');
});

/* ============================ 7. 交点标记与选中高亮 ============================ */

function approxPoint(x, y, kind) {
  return {
    x: x,
    y: y,
    approx: {
      x: { status: 'finite', value: x },
      y: { status: 'finite', value: y }
    },
    multiplicity: 1,
    kind: kind || 'cross'
  };
}

test('T33 两交点标记：数量、索引、精确标签与属性', () => {
  const a = makeDef('x^2');
  const b = makeDef('4');
  const result = solver.solve(a, b);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.points.length, 2);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderIntersections(result, ctx);
  assert.ok(svg.indexOf('<g class="function-layer function-intersections" pointer-events="none">') === 0);
  assert.ok(svg.indexOf('</g>') > 0);
  assert.strictEqual((svg.match(/class="function-intersection-marker"/g) || []).length, 2);
  const ids = svg.match(/data-index="\d+"/g);
  assert.deepStrictEqual(ids, ['data-index="0"', 'data-index="1"']);
  assert.strictEqual((svg.match(/data-kind="cross"/g) || []).length, 2);
  assert.ok(svg.indexOf('>(-2, 4)</text>') > -1, 'first exact label missing');
  assert.ok(svg.indexOf('>(2, 4)</text>') > -1, 'second exact label missing');
  assert.ok(svg.indexOf('cx="300" cy="100"') > -1, 'first marker mapped position');
  assert.ok(svg.indexOf('cx="500" cy="100"') > -1, 'second marker mapped position');
  assert.ok(svg.indexOf('function-intersection-selected') === -1, 'no selection by default');
  assert.ok(svg.indexOf('function-intersection-halo') === -1, 'no halo without selection');
  assertSafeSvg(svg);
});

test('T34 选中高亮：仅选中索引带 selected 类与光环，并使用选中颜色', () => {
  const result = solver.solve(makeDef('x^2'), makeDef('4'));
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderIntersections(result, ctx, { selectedIndex: 1 });
  assert.strictEqual((svg.match(/function-intersection-selected/g) || []).length, 1);
  assert.strictEqual((svg.match(/function-intersection-halo/g) || []).length, 1);
  const selectedGroup = /<g class="function-intersection-marker function-intersection-selected" data-index="1"[^>]*>([\s\S]*?)<\/g>/.exec(svg);
  assert.ok(selectedGroup, 'selected group not found');
  assert.ok(selectedGroup[1].indexOf('function-intersection-halo') > -1);
  assert.ok(selectedGroup[1].indexOf('stroke="#4f46e5"') > -1, 'default selected color expected');
  const firstGroup = /<g class="function-intersection-marker" data-index="0"[^>]*>([\s\S]*?)<\/g>/.exec(svg);
  assert.ok(firstGroup && firstGroup[1].indexOf('function-intersection-halo') === -1);
  assert.ok(firstGroup[1].indexOf('stroke="#111827"') > -1, 'default marker color expected');

  const custom = render.renderIntersections(result, ctx, { selectedIndex: 0, selectedColor: '#ff8800', markerColor: '#123456' });
  assert.ok(custom.indexOf('stroke="#ff8800"') > -1);
  assert.ok(custom.indexOf('stroke="#123456"') > -1);
  assert.strictEqual((custom.match(/function-intersection-selected/g) || []).length, 1);
});

test('T35 无理数交点使用精确格式标签（根式）', () => {
  const result = solver.solve(makeDef('x^2-2'), makeDef('0'));
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.points.length, 2);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderIntersections(result, ctx);
  const ex0 = exact.format(result.points[0].x);
  const ex1 = exact.format(result.points[1].x);
  assert.ok(svg.indexOf('(' + ex0 + ', 0)') > -1, 'first surd label missing: ' + svg);
  assert.ok(svg.indexOf('(' + ex1 + ', 0)') > -1, 'second surd label missing');
  assert.ok(ex0.indexOf('√') > -1 || ex1.indexOf('√') > -1, 'expected radical in exact labels');
});

test('T36 相切交点按求解结果 kind 输出并保留索引', () => {
  const result = solver.solve(makeDef('x^2'), makeDef('0'));
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.points.length, 1);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderIntersections(result, ctx, { selectedIndex: 0 });
  assert.ok(svg.indexOf('data-kind="' + result.points[0].kind + '"') > -1);
  assert.ok(svg.indexOf('data-index="0"') > -1);
  assert.ok(svg.indexOf('(0, 0)') > -1);
  assert.strictEqual((svg.match(/function-intersection-selected/g) || []).length, 1);

  const fake = {
    ok: true,
    points: [approxPoint(1, 2, 'weird" onclick="alert(1)')]
  };
  const fakeSvg = render.renderIntersections(fake, ctx);
  assert.ok(fakeSvg.indexOf('data-kind="cross"') > -1, 'unknown kind must fall back to cross');
  assert.ok(fakeSvg.indexOf('onclick') === -1, 'kind must never be echoed raw');
});

test('T37 selectedIndex 越界或非法时不高亮任何标记', () => {
  const result = solver.solve(makeDef('x^2'), makeDef('4'));
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  for (const idx of [2, 99, -1, 0.5, '1', null, NaN]) {
    const svg = render.renderIntersections(result, ctx, { selectedIndex: idx });
    assert.strictEqual((svg.match(/function-intersection-selected/g) || []).length, 0, 'unexpected selection for ' + String(idx));
    assert.strictEqual((svg.match(/function-intersection-marker/g) || []).length, 2);
  }
});

test('T38 视口外交点被跳过，索引与选中判定仍按原始数组', () => {
  const fake = {
    ok: true,
    points: [approxPoint(0, 0), approxPoint(0, 4), approxPoint(0, 6)]
  };
  const ctx = {
    width: 800,
    height: 600,
    toScreenX: function () { return 400; },
    toScreenY: function (y) { return 300 - 100 * y; }
  };
  // y=4 -> -100（视口外），y=6 -> -300（视口外）
  const svg = render.renderIntersections(fake, ctx, { selectedIndex: 1 });
  assert.strictEqual((svg.match(/function-intersection-marker/g) || []).length, 1);
  assert.ok(svg.indexOf('data-index="0"') > -1);
  assert.ok(svg.indexOf('data-index="1"') === -1);
  assert.strictEqual((svg.match(/function-intersection-selected/g) || []).length, 0);

  const ctxFar = makeView({ width: 800, height: 600, scale: 50, cx: 100, cy: 100, xMin: 92, xMax: 108 });
  assert.strictEqual(render.renderIntersections(fake, ctxFar), '');
});

test('T39 非有限近似坐标的交点跳过，其余交点保留原索引', () => {
  const fake = {
    ok: true,
    points: [
      { approx: { x: { status: 'overflow', value: null }, y: { status: 'finite', value: 0 } }, kind: 'cross' },
      { approx: { x: { status: 'finite', value: 0 }, y: { status: 'finite', value: 0 } }, kind: 'cross' },
      { approx: { x: { status: 'finite', value: 1 }, y: { status: 'underflow', value: 0 } }, kind: 'cross' }
    ]
  };
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderIntersections(fake, ctx, { selectedIndex: 1 });
  assert.strictEqual((svg.match(/function-intersection-marker/g) || []).length, 1);
  assert.ok(svg.indexOf('data-index="1"') > -1);
  assert.ok(svg.indexOf('function-intersection-selected') > -1, 'selected index must be original array index');
  assert.ok(svg.indexOf('(0, 0)') > -1);
  assertSafeSvg(svg);
});

test('T40 空/无效交点结果返回空字符串', () => {
  const ctx = makeView({});
  const cases = [
    null,
    undefined,
    {},
    { ok: false, error: { code: 'X' } },
    { ok: true, points: [] },
    { ok: true, points: null }
  ];
  for (const c of cases) assert.strictEqual(render.renderIntersections(c, ctx), '');
  const badCtx = { width: 800, height: 600 };
  assert.strictEqual(render.renderIntersections({ ok: true, points: [approxPoint(1, 1)] }, badCtx), '');
});

test('T41 交点标签转义与格式化器回退', () => {
  const result = solver.solve(makeDef('x^2'), makeDef('4'));
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });

  const evil = render.renderIntersections(result, ctx, {
    labelFormatter: function () { return '<script>alert("x&y")</script>'; }
  });
  assert.ok(evil.indexOf('<script>') === -1, 'raw script tag leaked');
  assert.ok(evil.indexOf('&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;') > -1, 'expected escaped label text');
  assert.strictEqual((evil.match(/<text /g) || []).length, 2, 'each label should be escaped inside a single text node');

  const throwing = render.renderIntersections(result, ctx, {
    labelFormatter: function () { throw new Error('boom'); }
  });
  assert.ok(throwing.indexOf('>(-2, 4)</text>') > -1, 'formatter exception must fall back to exact label');
  assert.ok(throwing.indexOf('>(2, 4)</text>') > -1);

  const nullish = render.renderIntersections(result, ctx, {
    labelFormatter: function () { return null; }
  });
  assert.ok(nullish.indexOf('>(-2, 4)</text>') > -1, 'null formatter output must fall back');

  const custom = render.renderIntersections(result, ctx, {
    labelFormatter: function (p, i) { return 'P' + i + ' @ ' + p.approx.x.value; }
  });
  assert.ok(custom.indexOf('>P0 @ -2</text>') > -1);
  assert.ok(custom.indexOf('>P1 @ 2</text>') > -1);

  const noLabels = render.renderIntersections(result, ctx, { showLabels: false });
  assert.strictEqual((noLabels.match(/<text /g) || []).length, 0);
  assert.strictEqual((noLabels.match(/function-intersection-marker/g) || []).length, 2);
});

test('T42 交点颜色仅接受合法十六进制颜色，拒绝注入', () => {
  const result = solver.solve(makeDef('x^2'), makeDef('4'));
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const injected = render.renderIntersections(result, ctx, {
    color: '#111827" onload="alert(1)',
    markerColor: 'url(#evil)',
    selectedIndex: 0,
    selectedColor: 'red'
  });
  assert.ok(injected.indexOf('onload') === -1);
  assert.ok(injected.indexOf('url(#evil)') === -1);
  assert.ok(injected.indexOf('"red"') === -1);
  assert.ok(injected.indexOf('stroke="#111827"') > -1, 'marker color should fall back');
  assert.ok(injected.indexOf('stroke="#4f46e5"') > -1, 'selected color should fall back');
  assertSafeSvg(injected);
});

test('T43 交点标签靠右/靠上时自动避让', () => {
  const ctxRight = {
    width: 800,
    height: 600,
    toScreenX: function () { return 780; },
    toScreenY: function () { return 10; }
  };
  const svg = render.renderIntersections({ ok: true, points: [approxPoint(0, 0)] }, ctxRight);
  assert.ok(svg.indexOf('x="772"') > -1, 'label should shift left near right edge');
  assert.ok(svg.indexOf('text-anchor="end"') > -1);
  assert.ok(svg.indexOf('y="25"') > -1, 'label should shift below near top edge');

  const ctxLeft = {
    width: 800,
    height: 600,
    toScreenX: function () { return 100; },
    toScreenY: function () { return 300; }
  };
  const svg2 = render.renderIntersections({ ok: true, points: [approxPoint(0, 0)] }, ctxLeft);
  assert.ok(svg2.indexOf('x="108"') > -1);
  assert.ok(svg2.indexOf('text-anchor="start"') > -1);
  assert.ok(svg2.indexOf('y="291"') > -1);
});

/* ============================ 8. renderCurve / renderCurves / renderScene ============================ */

test('T44 renderCurve 输出结构、颜色与线宽校验', () => {
  const def = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const svg = render.renderCurve(def, ctx, { color: '#00aa00', strokeWidth: 2.5 });
  assert.ok(svg.indexOf('<path class="function-curve" ') === 0);
  assert.ok(/\/>$/.test(svg));
  assert.ok(svg.indexOf('fill="none"') > -1);
  assert.ok(svg.indexOf('stroke="#00aa00"') > -1);
  assert.ok(svg.indexOf('stroke-width="2.5"') > -1);
  assert.ok(svg.indexOf('stroke-linejoin="round"') > -1);
  assert.ok(svg.indexOf('stroke-linecap="round"') > -1);
  assert.ok(!/pointer-events/.test(svg), 'single path has no event attributes');

  const fallback = render.renderCurve(def, ctx, { color: 'red;stroke:url(#x)', strokeWidth: -5 });
  assert.ok(fallback.indexOf('stroke="#2563eb"') > -1, 'invalid color should fall back to default');
  assert.ok(fallback.indexOf('stroke-width="1.9"') > -1, 'invalid width should fall back to 1.9');
  assert.ok(fallback.indexOf('red;stroke') === -1);

  const clamped = render.renderCurve(def, ctx, { strokeWidth: 1000 });
  assert.ok(clamped.indexOf('stroke-width="20"') > -1, 'stroke width must clamp to 20');
  const tiny = render.renderCurve(def, ctx, { strokeWidth: 0.0001 });
  assert.ok(tiny.indexOf('stroke-width="0.1"') > -1, 'stroke width must clamp to 0.1');
  const nanWidth = render.renderCurve(def, ctx, { strokeWidth: NaN });
  assert.ok(nanWidth.indexOf('stroke-width="1.9"') > -1);
});

test('T45 renderCurves 组合图层、索引保持、隐藏与无效条目跳过', () => {
  const linear = makeDef('x');
  const quad = makeDef('x^2');
  const constant = makeDef('1');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const svg = render.renderCurves([
    linear,
    { definition: quad, color: '#ff0000', visible: false },
    { definition: quad, color: '#00aa00' },
    null,
    { definition: { sound: true } },
    { definition: constant }
  ], ctx, { strokeWidth: 2 });
  assert.ok(svg.indexOf('<g class="function-layer function-curves" pointer-events="none">') === 0);
  assert.ok(/<\/g>$/.test(svg));
  const idx = svg.match(/data-function-index="\d+"/g);
  assert.deepStrictEqual(idx, ['data-function-index="0"', 'data-function-index="2"', 'data-function-index="5"']);
  assert.ok(svg.indexOf('stroke="#2563eb"') > -1);
  assert.ok(svg.indexOf('stroke="#00aa00"') > -1);
  assert.ok(svg.indexOf('stroke="#ff0000"') === -1, 'hidden curve rendered');
  assert.strictEqual((svg.match(/<path /g) || []).length, 3);
  assert.ok(svg.indexOf('stroke-width="2"') > -1);
  assertSafeSvg(svg);

  assert.strictEqual(render.renderCurves([], ctx), '');
  assert.strictEqual(render.renderCurves(null, ctx), '');
  assert.strictEqual(render.renderCurves([quad], makeView({ width: 800, height: 600, scale: 15, xMin: 100, xMax: 101 })), '');
  assert.strictEqual(render.renderCurves([{ definition: quad, visible: false }], ctx), '');
});

test('T46 renderCurves 非法颜色回退到默认调色板', () => {
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const svg = render.renderCurves([
    { definition: makeDef('x'), color: 'blue' },
    { definition: makeDef('x^2'), color: '#abc" onmouseover="x' }
  ], ctx);
  assert.strictEqual((svg.match(/stroke="#2563eb"/g) || []).length, 1);
  assert.strictEqual((svg.match(/stroke="#dc2626"/g) || []).length, 1);
  assert.ok(svg.indexOf('onmouseover') === -1);
  assertSafeSvg(svg);
});

test('T47 renderScene 汇总曲线与交点图层', () => {
  const q = makeDef('x^2');
  const four = makeDef('4');
  const result = solver.solve(q, four);
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const scene = { functions: [q, { definition: four, color: '#00aa00' }], intersections: result };
  const out = render.renderScene(scene, ctx, { selectedIndex: 0 });
  assert.deepStrictEqual(Object.keys(out).sort(), ['curves', 'intersections']);
  assert.strictEqual(out.curves, render.renderCurves(scene.functions, ctx, { selectedIndex: 0 }));
  assert.strictEqual(out.intersections, render.renderIntersections(result, ctx, { selectedIndex: 0 }));
  assert.ok(out.curves.indexOf('function-curves') > -1);
  assert.ok(out.intersections.indexOf('function-intersection-selected') > -1);
  const empty = render.renderScene({}, ctx);
  assert.strictEqual(empty.curves, '');
  assert.strictEqual(empty.intersections, '');
  const alt = render.renderScene({ functions: [q], intersectionResult: result }, ctx);
  assert.ok(alt.curves.length > 0 && alt.intersections.length > 0, 'intersectionResult alias should be accepted');
  assert.strictEqual(render.renderScene(null, ctx).curves, '');
});

/* ============================ 9. 安全性、纯函数性与健壮性 ============================ */

test('T48 静态安全约束：无 eval/Function、无 DOM 操作、不自行解析或求值公式', () => {
  assert.ok(!/\beval\s*\(/.test(RENDER_SRC), 'eval must not be used');
  assert.ok(!/\bnew\s+Function\b/.test(RENDER_SRC), 'new Function must not be used');
  assert.ok(!/\bFunction\s*\(/.test(RENDER_SRC), 'Function(...) must not be used');
  assert.ok(!/\bdocument\b/.test(RENDER_SRC), 'renderer must not touch document');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|querySelector|createElementNS/.test(RENDER_SRC));
  assert.ok(!/parseFunction\s*\(/.test(RENDER_SRC), 'renderer must reuse core, not re-implement parsing');
  assert.ok(!/solve\s*\(/.test(RENDER_SRC), 'renderer must not solve intersections');
  assert.ok(RENDER_SRC.indexOf('evaluateNumeric') > -1, 'must reuse core.evaluateNumeric');
  assert.ok(RENDER_SRC.indexOf('toScreenX') > -1 && RENDER_SRC.indexOf('toScreenY') > -1);
  assert.ok(!/\.scale\b/.test(RENDER_SRC), 'renderer must not duplicate view scale formula');
  assert.ok(!/\bstate\.view\b/.test(RENDER_SRC), 'renderer must not read app state');
});

test('T49 渲染不修改函数定义、上下文对象与场景数组', () => {
  const snap = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() + 'n' : x));
  const q = makeDef('x^2');
  const linear = makeDef('x');
  const result = solver.solve(q, makeDef('4'));
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const defSnapshot = snap(q);
  const linearSnapshot = snap(linear);
  const ctxKeys = Object.keys(ctx).sort();
  const functions = [{ definition: q }, { definition: linear, color: '#00aa00' }];
  const scene = { functions: functions, intersections: result };
  const functionsSnapshot = snap(functions.map((f) => ({ color: f.color === undefined ? null : f.color, source: f.definition.source })));

  render.sampleCurve(q, ctx);
  render.renderCurve(q, ctx, { color: '#00aa00' });
  render.renderCurves(functions, ctx);
  render.renderIntersections(result, ctx, { selectedIndex: 0 });
  render.renderScene(scene, ctx);

  assert.strictEqual(snap(q), defSnapshot, 'definition mutated');
  assert.strictEqual(snap(linear), linearSnapshot, 'definition mutated');
  assert.deepStrictEqual(Object.keys(ctx).sort(), ctxKeys, 'context keys mutated');
  assert.strictEqual(functions.length, 2, 'functions array mutated');
  assert.strictEqual(functions[0].definition, q, 'entry replaced');
  assert.strictEqual(functions[1].color, '#00aa00', 'entry color mutated');
  assert.strictEqual(functions[0].color, undefined, 'entry gained color');
  assert.strictEqual(snap(functions.map((f) => ({ color: f.color === undefined ? null : f.color, source: f.definition.source }))), functionsSnapshot);
  assert.strictEqual(result.points.length, 2);
  assert.strictEqual(scene.functions, functions);
  assert.strictEqual(scene.intersections, result);
});

test('T50 相同输入重复渲染结果完全确定', () => {
  const q = makeDef('x^2');
  const ctx = makeView({ width: 800, height: 600, scale: 15, xMin: -4, xMax: 4 });
  const a1 = render.sampleCurve(q, ctx);
  const a2 = render.sampleCurve(q, ctx);
  assert.strictEqual(a1.path, a2.path);
  assert.strictEqual(a1.samples, a2.samples);
  assert.strictEqual(render.renderCurve(q, ctx), render.renderCurve(q, ctx));
  const result = solver.solve(q, makeDef('4'));
  assert.strictEqual(render.renderIntersections(result, ctx, { selectedIndex: 0 }), render.renderIntersections(result, ctx, { selectedIndex: 0 }));
});

test('T51 非法函数定义返回错误对象，不抛出并给出明确错误码', () => {
  const ctx = makeView({});
  assert.strictEqual(render.sampleCurve(null, ctx).ok, false);
  assert.strictEqual(render.sampleCurve(null, ctx).error.code, 'INVALID_DEFINITION');
  assert.strictEqual(render.sampleCurve('y=x', ctx).ok, false);
  assert.strictEqual(render.sampleCurve('y=x', ctx).error.code, 'INVALID_DEFINITION');
  const missing = render.sampleCurve({ schemaVersion: 1 }, ctx);
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(typeof missing.error.code, 'string');
  assert.strictEqual(missing.path, '');
  assert.strictEqual(render.renderCurve({}, ctx), '');
  assert.strictEqual(render.renderCurves([{ definition: {} }], ctx), '');

  const evil = {};
  Object.defineProperty(evil, 'schemaVersion', {
    get: function () { throw new Error('render-internal-boom'); }
  });
  const res = render.sampleCurve(evil, ctx);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'INTERNAL_INVARIANT');
  assert.ok(typeof res.error.message === 'string' && res.error.message.length > 0);
  assert.ok(!/\s+at\s/.test(res.error.message), 'error message must not contain stack trace');
});

test('T52 escapeXml 覆盖全部关键字符与空值', () => {
  assert.strictEqual(render.escapeXml('&'), '&amp;');
  assert.strictEqual(render.escapeXml('<'), '&lt;');
  assert.strictEqual(render.escapeXml('>'), '&gt;');
  assert.strictEqual(render.escapeXml('"'), '&quot;');
  assert.strictEqual(render.escapeXml("'"), '&#39;');
  assert.strictEqual(render.escapeXml('a<b>&"\'c'), 'a&lt;b&gt;&amp;&quot;&#39;c');
  assert.strictEqual(render.escapeXml(''), '');
  assert.strictEqual(render.escapeXml(null), '');
  assert.strictEqual(render.escapeXml(undefined), '');
  assert.strictEqual(render.escapeXml('(-√2, 0)'), '(-√2, 0)');
});

test('T53 长定义域字符串与用户输入不进入 SVG 文本', () => {
  const def = parseFn('y=x^2; x∈[-2,2]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = render.renderCurve(def, ctx);
  assert.ok(svg.indexOf('x^2') === -1, 'raw user expression must not be embedded');
  assert.ok(svg.indexOf('∈') === -1);
  assert.ok(/^<path class="function-curve" d="[ML0-9. \-]+" fill="none" stroke="#2563eb" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"\/>$/.test(svg), 'path element contains only whitelisted numbers: ' + svg);
});

test('T54 大范围定义域（>2^32 区间）采样仍有界且路径有限', () => {
  const def = parseFn('y=x; x∈[-1000000000,1000000000]');
  const ctx = {
    width: 800,
    height: 600,
    xMin: -1000000000,
    xMax: 1000000000,
    toScreenX: function (x) { return 400 + x / 1000000000 * 400; },
    toScreenY: function (y) { return 300 - Math.max(-1e4, Math.min(1e4, y / 1000000)); }
  };
  const res = render.sampleCurve(def, ctx);
  assert.strictEqual(res.ok, true);
  assert.ok(res.samples <= render.LIMITS.DEFAULT_MAX_SAMPLES);
  const subs = parsePath(res.path);
  for (const sub of subs) {
    for (const pt of sub) {
      assert.ok(pt.x >= -2 - 1e-9 && pt.x <= 802 + 1e-9);
      assert.ok(Number.isFinite(pt.y));
    }
  }
  assertSafeSvg(res.path);
});

/* ============================ 汇总 ============================ */

console.log('\n===== function-render 单元测试结果 =====');
console.log('通过：' + passed + '，失败：' + failures.length);
if (failures.length) {
  for (const f of failures) console.log(' - ' + f.name + ' :: ' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
process.exit(0);
