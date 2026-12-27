/* NL2Geometry F1.2 函数渲染模块：SVG 字符串生成、采样、裁剪与交点标记
 * 纯渲染模块：不操作 DOM、不修改 GeometryDocument、不参与精确交点求解、无动态代码执行。
 * 坐标转换完全通过调用方传入的 toScreenX / toScreenY；本模块不复制 app 的坐标变换公式。
 */
(function (root, factory) {
  let core = root.GeoFunctionCore || null;
  if (!core && typeof require === 'function') {
    try { core = require('./function-core.js'); } catch (err) { core = null; }
  }
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoFunctionRender = api;
})(typeof window !== 'undefined' ? window : globalThis, function (core) {
  'use strict';

  const VERSION = '1.0.0';
  const LIMITS = Object.freeze({
    MAX_DEPTH: 10,
    DEFAULT_MAX_DEPTH: 8,
    MAX_SAMPLES: 512,
    DEFAULT_MAX_SAMPLES: 256,
    FLATNESS_PX: 0.75,
    VIEWPORT_PADDING: 2,
    MAX_CANVAS_SIZE: 100000,
    COORD_CLAMP: 1e9
  });

  const DEFAULT_COLORS = ['#2563eb', '#dc2626'];
  const DEFAULT_STROKE = '#2563eb';
  const DEFAULT_MARKER_COLOR = '#111827';
  const DEFAULT_SELECTED_COLOR = '#4f46e5';
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const POINT_KINDS = new Set(['cross', 'tangent', 'coincident-point']);

  /* ============================ 基础安全/格式化 ============================ */

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clampNumber(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function safeColor(value, fallback) {
    return typeof value === 'string' && HEX_COLOR_RE.test(value) ? value : fallback;
  }

  function safeStrokeWidth(value, fallback) {
    return isFiniteNum(value) && value > 0 ? clampNumber(value, 0.1, 20) : fallback;
  }

  function escapeXml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function formatCoord(value) {
    // 仅用于 SVG 坐标输出：所有调用前应已完成视口裁剪/有限性检查
    if (!isFiniteNum(value)) return '0';
    const rounded = Math.round(value * 100) / 100;
    const clean = Object.is(rounded, -0) ? 0 : rounded;
    return String(clean);
  }

  function clampScreen(v) {
    if (!isFiniteNum(v)) return NaN;
    const lim = LIMITS.COORD_CLAMP;
    if (v > lim) return lim;
    if (v < -lim) return -lim;
    return v;
  }

  function normalizeOptions(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxDepthRaw = Number.isInteger(opts.maxDepth) ? opts.maxDepth : LIMITS.DEFAULT_MAX_DEPTH;
    const maxSamplesRaw = Number.isFinite(opts.maxSamples) ? Math.floor(opts.maxSamples) : LIMITS.DEFAULT_MAX_SAMPLES;
    const flatRaw = Number.isFinite(opts.flatnessPx) ? opts.flatnessPx : LIMITS.FLATNESS_PX;
    const padRaw = Number.isFinite(opts.padding) ? opts.padding : LIMITS.VIEWPORT_PADDING;
    return {
      maxDepth: clampNumber(maxDepthRaw, 0, LIMITS.MAX_DEPTH),
      maxSamples: clampNumber(maxSamplesRaw, 1, LIMITS.MAX_SAMPLES),
      flatnessPx: Math.max(0, flatRaw),
      padding: clampNumber(padRaw, 0, 50),
      strokeWidth: safeStrokeWidth(opts.strokeWidth, 1.9),
      color: opts.color,
      selectedIndex: Number.isInteger(opts.selectedIndex) ? opts.selectedIndex : null,
      selectedColor: safeColor(opts.selectedColor, DEFAULT_SELECTED_COLOR),
      markerColor: safeColor(opts.markerColor || opts.color, DEFAULT_MARKER_COLOR),
      showLabels: opts.showLabels !== false,
      labelFormatter: typeof opts.labelFormatter === 'function' ? opts.labelFormatter : null,
      includeIsolatedPoint: opts.includeIsolatedPoint !== false
    };
  }

  function normalizeContext(ctx, requireXRange) {
    if (!ctx || typeof ctx !== 'object') return null;
    if (typeof ctx.toScreenX !== 'function' || typeof ctx.toScreenY !== 'function') return null;
    if (!isFiniteNum(ctx.width) || !isFiniteNum(ctx.height)) return null;
    if (!(ctx.width > 0) || !(ctx.height > 0)) return null;
    if (ctx.width > LIMITS.MAX_CANVAS_SIZE || ctx.height > LIMITS.MAX_CANVAS_SIZE) return null;
    let xMin = ctx.xMin;
    let xMax = ctx.xMax;
    if (requireXRange) {
      if (!isFiniteNum(xMin) || !isFiniteNum(xMax) || !(xMin < xMax)) return null;
    }
    if (ctx.padding !== undefined && (!isFiniteNum(ctx.padding) || ctx.padding < 0 || ctx.padding > 50)) return null;
    const padding = ctx.padding === undefined ? LIMITS.VIEWPORT_PADDING : ctx.padding;
    return {
      toScreenX: ctx.toScreenX,
      toScreenY: ctx.toScreenY,
      width: ctx.width,
      height: ctx.height,
      xMin: xMin,
      xMax: xMax,
      padding: padding,
      rect: { x1: -padding, y1: -padding, x2: ctx.width + padding, y2: ctx.height + padding }
    };
  }

  function hasCore() {
    return !!(core && typeof core.evaluateNumeric === 'function' && typeof core.validateDefinition === 'function');
  }

  /* ============================ 视口线段裁剪 ============================ */

  function clipSegmentToRect(x1, y1, x2, y2, rect) {
    if (!isFiniteNum(x1) || !isFiniteNum(y1) || !isFiniteNum(x2) || !isFiniteNum(y2)) return null;
    if (!rect || !isFiniteNum(rect.x1) || !isFiniteNum(rect.y1) || !isFiniteNum(rect.x2) || !isFiniteNum(rect.y2)) return null;
    const dx = x2 - x1;
    const dy = y2 - y1;
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - rect.x1, rect.x2 - x1, y1 - rect.y1, rect.y2 - y1];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const r = q[i] / p[i];
        if (!Number.isFinite(r)) return null;
        if (p[i] < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    if (t0 > t1) return null;
    const ax = x1 + dx * t0;
    const ay = y1 + dy * t0;
    const bx = x1 + dx * t1;
    const by = y1 + dy * t1;
    if (!isFiniteNum(ax) || !isFiniteNum(ay) || !isFiniteNum(bx) || !isFiniteNum(by)) return null;
    return [
      { x: clampNumber(ax, rect.x1, rect.x2), y: clampNumber(ay, rect.y1, rect.y2) },
      { x: clampNumber(bx, rect.x1, rect.x2), y: clampNumber(by, rect.y1, rect.y2) }
    ];
  }

  function pointInRect(x, y, rect) {
    return x >= rect.x1 && x <= rect.x2 && y >= rect.y1 && y <= rect.y2;
  }

  function distancePointToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (!(len2 > 1e-18)) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = clampNumber(t, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  /* ============================ 定义域/系数辅助 ============================ */

  function approxOf(exactValue) {
    if (!core || !core.toApprox) return null;
    try {
      const a = core.toApprox(exactValue);
      return a && a.status === 'finite' && isFiniteNum(a.value) ? a.value : null;
    } catch (err) {
      return null;
    }
  }

  function domainNumericBounds(def) {
    const domain = def && def.domain;
    if (!domain) return { ok: true, min: null, max: null };
    let min = null;
    let max = null;
    if (domain.min !== null && domain.min !== undefined) {
      min = approxOf(domain.min);
      if (min === null) return { ok: false };
    }
    if (domain.max !== null && domain.max !== undefined) {
      max = approxOf(domain.max);
      if (max === null) return { ok: false };
    }
    return { ok: true, min: min, max: max };
  }

  function coefficientNumeric(def) {
    if (!core || !def || !def.exact) return null;
    const a = approxOf(def.exact.a);
    const b = approxOf(def.exact.b);
    const c = approxOf(def.exact.c);
    if (a === null || b === null || c === null) return null;
    return { a: a, b: b, c: c };
  }

  function domainAllows(def, x) {
    if (!core || typeof core.domainContainsApprox !== 'function') return true;
    try {
      return core.domainContainsApprox(def.domain, x);
    } catch (err) {
      return false;
    }
  }

  function nudgeInside(def, from, other, leftSide) {
    const width = Math.abs(other - from);
    let delta = Math.max(width * 1e-9, Number.EPSILON * Math.max(1, Math.abs(from)) * 16);
    if (!isFiniteNum(delta) || delta <= 0) delta = width * 1e-6;
    if (!isFiniteNum(delta) || delta <= 0) return from;
    const step = Math.min(delta, width * 0.25);
    let candidate = leftSide ? from + step : from - step;
    for (let i = 0; i < 6 && !domainAllows(def, candidate); i++) {
      candidate = leftSide ? from + step * Math.pow(4, i + 1) : from - step * Math.pow(4, i + 1);
      if (leftSide ? candidate >= other : candidate <= other) break;
    }
    return domainAllows(def, candidate) ? candidate : from;
  }

  function computeRange(def, ctx) {
    const bounds = domainNumericBounds(def);
    if (!bounds.ok) return { ok: false, empty: true };
    let lo = ctx.xMin;
    let hi = ctx.xMax;
    if (bounds.min !== null) lo = Math.max(lo, bounds.min);
    if (bounds.max !== null) hi = Math.min(hi, bounds.max);
    if (!isFiniteNum(lo) || !isFiniteNum(hi) || lo > hi) {
      return { ok: true, empty: true, lo: null, hi: null };
    }
    if (lo === hi) {
      return { ok: true, empty: false, lo: lo, hi: hi };
    }
    if (!domainAllows(def, lo)) {
      const nudged = nudgeInside(def, lo, hi, true);
      if (nudged > lo) lo = nudged;
    }
    if (!domainAllows(def, hi)) {
      const nudged = nudgeInside(def, hi, lo, false);
      if (nudged < hi) hi = nudged;
    }
    if (!(lo < hi)) {
      if (lo === hi) return { ok: true, empty: false, lo: lo, hi: hi };
      return { ok: true, empty: true, lo: null, hi: null };
    }
    return { ok: true, empty: false, lo: lo, hi: hi };
  }

  /* ============================ 采样与自适应路径 ============================ */

  function errorResult(code, message, kind) {
    const err = { code: code, message: message };
    return { ok: false, error: err, kind: kind || null, path: '', segments: [], runs: [], samples: 0, truncated: false, range: null };
  }

  function makeSampler(def, ctx, options) {
    const cache = new Map();
    let samples = 0;
    let truncated = false;

    function getSample(x) {
      if (cache.has(x)) return cache.get(x);
      if (samples >= options.maxSamples) {
        truncated = true;
        return null;
      }
      samples += 1;
      let result;
      try {
        result = core.evaluateNumeric(def, x);
      } catch (err) {
        result = { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '数值求值异常' } };
      }
      if (!result || !result.ok || !isFiniteNum(result.value)) {
        const sample = {
          x: x,
          y: null,
          sx: null,
          sy: null,
          ok: false,
          reason: result && result.error && result.error.code ? result.error.code : 'NON_FINITE_RESULT'
        };
        cache.set(x, sample);
        return sample;
      }
      let sx;
      let sy;
      try {
        sx = ctx.toScreenX(x);
        sy = ctx.toScreenY(result.value);
      } catch (err) {
        sx = NaN;
        sy = NaN;
      }
      if (!isFiniteNum(sx) || !isFiniteNum(sy)) {
        const sample = { x: x, y: result.value, sx: null, sy: null, ok: false, reason: 'NON_FINITE_SCREEN' };
        cache.set(x, sample);
        return sample;
      }
      const sample = {
        x: x,
        y: result.value,
        sx: clampScreen(sx),
        sy: clampScreen(sy),
        ok: true,
        reason: null
      };
      cache.set(x, sample);
      return sample;
    }

    function sampleOrInvalid(x) {
      const s = getSample(x);
      if (s) return s;
      return { x: x, y: null, sx: null, sy: null, ok: false, reason: 'BUDGET_EXHAUSTED' };
    }

    return {
      getSample: getSample,
      sampleOrInvalid: sampleOrInvalid,
      get samples() { return samples; },
      get truncated() { return truncated; }
    };
  }

  function mergeAtPoint(leftRuns, rightRuns, sharedSample) {
    if (!leftRuns.length) return rightRuns;
    if (!rightRuns.length) return leftRuns;
    if (sharedSample && sharedSample.ok) {
      const leftLast = leftRuns[leftRuns.length - 1];
      const rightFirst = rightRuns[0];
      const lp = leftLast[leftLast.length - 1];
      const rp = rightFirst[0];
      if (lp && rp && lp.x === sharedSample.x && rp.x === sharedSample.x) {
        const merged = leftLast.concat(rightFirst.slice(1));
        return leftRuns.slice(0, -1).concat([merged], rightRuns.slice(1));
      }
    }
    return leftRuns.concat(rightRuns);
  }

  function buildRuns(def, ctx, options, sampler, lo, hi, anchors) {
    function build(x1, s1, x2, s2, depth) {
      if (depth >= options.maxDepth) {
        if (s1.ok && s2.ok) return [[s1, s2]];
        if (s1.ok) return [[s1]];
        if (s2.ok) return [[s2]];
        return [];
      }
      const xm = (x1 + x2) / 2;
      if (!(xm > x1 && xm < x2) || !isFiniteNum(xm)) {
        if (s1.ok && s2.ok) return [[s1, s2]];
        if (s1.ok) return [[s1]];
        if (s2.ok) return [[s2]];
        return [];
      }
      if (s1.ok && s2.ok) {
        const sm = sampler.getSample(xm);
        if (!sm) return [[s1, s2]];
        if (sm.ok) {
          const dev = distancePointToSegment(sm.sx, sm.sy, s1.sx, s1.sy, s2.sx, s2.sy);
          if (dev <= options.flatnessPx) return [[s1, s2]];
          const left = build(x1, s1, xm, sm, depth + 1);
          const right = build(xm, sm, x2, s2, depth + 1);
          return mergeAtPoint(left, right, sm);
        }
        // 端点有效但中点无效：分别探测两侧，绝不跨越无效点连接
        const left = build(x1, s1, xm, sm, depth + 1);
        const right = build(xm, sm, x2, s2, depth + 1);
        return left.concat(right);
      }
      // 至少一个端点无效（越界/非有限/溢出）：继续探测内部，而非直接丢弃区间
      const sm = sampler.getSample(xm);
      if (!sm) {
        const runs = [];
        if (s1.ok) runs.push([s1]);
        if (s2.ok) runs.push([s2]);
        return runs;
      }
      const left = build(x1, s1, xm, sm, depth + 1);
      const right = build(xm, sm, x2, s2, depth + 1);
      return mergeAtPoint(left, right, sm);
    }

    let allRuns = [];
    for (let i = 0; i < anchors.length - 1; i++) {
      const x1 = anchors[i];
      const x2 = anchors[i + 1];
      if (!(x2 > x1)) continue;
      const s1 = sampler.sampleOrInvalid(x1);
      const s2 = sampler.sampleOrInvalid(x2);
      const sub = build(x1, s1, x2, s2, 0);
      if (allRuns.length && sub.length && s1.ok) {
        allRuns = mergeAtPoint(allRuns, sub, s1);
      } else {
        allRuns = allRuns.concat(sub);
      }
    }
    return allRuns;
  }

  function runsToPath(runs, rect) {
    const subpaths = [];
    for (const run of runs) {
      if (!run || !run.length) continue;
      if (run.length === 1) {
        const p = run[0];
        if (p.ok && pointInRect(p.sx, p.sy, rect)) {
          subpaths.push([{ x: p.sx, y: p.sy }]);
        }
        continue;
      }
      let current = null;
      for (let i = 1; i < run.length; i++) {
        const p1 = run[i - 1];
        const p2 = run[i];
        if (!p1.ok || !p2.ok) {
          current = null;
          continue;
        }
        const clipped = clipSegmentToRect(p1.sx, p1.sy, p2.sx, p2.sy, rect);
        if (!clipped) {
          current = null;
          continue;
        }
        const a = clipped[0];
        const b = clipped[1];
        if (!current) {
          current = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
          subpaths.push(current);
        } else {
          const last = current[current.length - 1];
          if (formatCoord(last.x) === formatCoord(a.x) && formatCoord(last.y) === formatCoord(a.y)) {
            current.push({ x: b.x, y: b.y });
          } else {
            current = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
            subpaths.push(current);
          }
        }
      }
    }
    const parts = [];
    for (const pts of subpaths) {
      if (!pts.length) continue;
      if (pts.length === 1) {
        parts.push(`M${formatCoord(pts[0].x)} ${formatCoord(pts[0].y)}`);
        continue;
      }
      let d = `M${formatCoord(pts[0].x)} ${formatCoord(pts[0].y)}`;
      for (let i = 1; i < pts.length; i++) {
        d += ` L${formatCoord(pts[i].x)} ${formatCoord(pts[i].y)}`;
      }
      parts.push(d);
    }
    return { path: parts.join(' '), subpaths: subpaths };
  }

  function sampleCurve(def, ctx, options) {
    if (!hasCore()) return errorResult('INTERNAL_INVARIANT', 'GeoFunctionCore 未加载');
    if (!def || typeof def !== 'object') return errorResult('INVALID_DEFINITION', '函数定义无效');
    let vd;
    try {
      vd = core.validateDefinition(def);
    } catch (err) {
      return errorResult('INTERNAL_INVARIANT', '函数定义校验异常');
    }
    if (!vd || !vd.ok) {
      const e = vd && vd.errors && vd.errors[0] ? vd.errors[0] : null;
      return errorResult(e && e.code ? e.code : 'INVALID_DEFINITION', e && e.message ? e.message : '函数定义无效');
    }
    if (def.kind !== 'linear' && def.kind !== 'quadratic' && def.kind !== 'constant') {
      return errorResult('UNSUPPORTED_DEFINITION', '仅支持一次/二次/常数函数');
    }
    const c = normalizeContext(ctx, true);
    if (!c) return errorResult('INVALID_CONTEXT', '缺少有效的 toScreenX/toScreenY/width/height/xMin/xMax');
    const opts = normalizeOptions(options);
    const range = computeRange(def, c);
    if (!range.ok) return errorResult('INVALID_DOMAIN', '定义域数值边界无法转换');
    if (range.empty) {
      return {
        ok: true,
        kind: def.kind,
        path: '',
        segments: [],
        runs: [],
        samples: 0,
        truncated: false,
        range: { min: null, max: null }
      };
    }

    const lo = range.lo;
    const hi = range.hi;
    const sampler = makeSampler(def, c, opts);

    if (lo === hi) {
      const single = sampler.sampleOrInvalid(lo);
      const result = {
        ok: true,
        kind: def.kind,
        path: '',
        segments: [],
        runs: single.ok ? [[single]] : [],
        samples: sampler.samples,
        truncated: sampler.truncated,
        range: { min: lo, max: hi }
      };
      if (single.ok && opts.includeIsolatedPoint) {
        const built = runsToPath(result.runs, c.rect);
        result.path = built.path;
        result.segments = built.subpaths;
      }
      return result;
    }

    // 端点先求值；端点失败时在预算内探测内部（线性求根点 / 二次顶点）
    const startSample = sampler.getSample(lo);
    const endSample = sampler.getSample(hi);
    const anchors = [lo];
    const coeffs = coefficientNumeric(def);
    if (def.kind === 'quadratic' && coeffs && coeffs.a !== 0 && isFiniteNum(coeffs.a)) {
      const vertex = -coeffs.b / (2 * coeffs.a);
      if (isFiniteNum(vertex) && vertex > lo && vertex < hi) {
        anchors.push(vertex);
      }
    } else if ((def.kind === 'linear' || def.kind === 'constant') && coeffs && coeffs.b !== 0) {
      const endpointFailed = !startSample || !startSample.ok || !endSample || !endSample.ok;
      if (endpointFailed) {
        const root = -coeffs.c / coeffs.b;
        if (isFiniteNum(root) && root > lo && root < hi) anchors.push(root);
      }
    }
    anchors.push(hi);
    anchors.sort((a, b) => a - b);
    const uniq = [];
    for (const x of anchors) {
      if (!uniq.length || x !== uniq[uniq.length - 1]) uniq.push(x);
    }

    const runs = buildRuns(def, c, opts, sampler, lo, hi, uniq);
    const built = runsToPath(runs, c.rect);
    return {
      ok: true,
      kind: def.kind,
      path: built.path,
      segments: built.subpaths,
      runs: runs,
      samples: sampler.samples,
      truncated: sampler.truncated,
      range: { min: lo, max: hi }
    };
  }

  function renderCurve(def, ctx, options) {
    const opts = normalizeOptions(options);
    const normalized = normalizeContext(ctx, true);
    if (!normalized) return '';
    const result = sampleCurve(def, ctx, options);
    if (!result.ok || !result.path) return '';
    const color = safeColor(opts.color, DEFAULT_STROKE);
    return `<path class="function-curve" d="${result.path}" fill="none" stroke="${color}" stroke-width="${formatCoord(opts.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }

  function normalizeFunctionEntry(entry, index) {
    if (!entry || typeof entry !== 'object') return null;
    if (entry.definition && typeof entry.definition === 'object') {
      return {
        definition: entry.definition,
        color: safeColor(entry.color, DEFAULT_COLORS[index % DEFAULT_COLORS.length]),
        visible: entry.visible !== false
      };
    }
    return {
      definition: entry,
      color: safeColor(entry.color, DEFAULT_COLORS[index % DEFAULT_COLORS.length]),
      visible: true
    };
  }

  function renderCurves(functions, ctx, options) {
    const c = normalizeContext(ctx, true);
    if (!c || !Array.isArray(functions) || !functions.length) return '';
    const opts = normalizeOptions(options);
    const paths = [];
    for (let i = 0; i < functions.length; i++) {
      const entry = normalizeFunctionEntry(functions[i], i);
      if (!entry || !entry.visible) continue;
      const result = sampleCurve(entry.definition, ctx, options);
      if (!result.ok || !result.path) continue;
      const color = safeColor(entry.color, DEFAULT_COLORS[i % DEFAULT_COLORS.length]);
      paths.push(
        `<path class="function-curve" data-function-index="${i}" d="${result.path}" fill="none" stroke="${color}" stroke-width="${formatCoord(opts.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"/>`
      );
    }
    if (!paths.length) return '';
    return '<g class="function-layer function-curves" pointer-events="none">' + paths.join('') + '</g>';
  }

  /* ============================ 交点标记 ============================ */

  function approxValueExact(exactValue, fallbackText) {
    try {
      if (core && core.exact && typeof core.exact.format === 'function' && exactValue) {
        const text = core.exact.format(exactValue);
        if (typeof text === 'string' && text) return text;
      }
    } catch (err) {
      /* fall through to approximate text */
    }
    return fallbackText;
  }

  function pointApproxPair(point) {
    if (!point || typeof point !== 'object' || !point.approx) return null;
    const ax = point.approx.x;
    const ay = point.approx.y;
    if (!ax || ax.status !== 'finite' || !isFiniteNum(ax.value)) return null;
    if (!ay || ay.status !== 'finite' || !isFiniteNum(ay.value)) return null;
    return { x: ax.value, y: ay.value };
  }

  function renderIntersections(result, ctx, options) {
    if (!result || result.ok !== true || !Array.isArray(result.points) || !result.points.length) return '';
    const c = normalizeContext(ctx, false);
    if (!c) return '';
    const opts = normalizeOptions(options);
    const markerColor = safeColor(opts.color || opts.markerColor, DEFAULT_MARKER_COLOR);
    const selectedColor = safeColor(opts.selectedColor, DEFAULT_SELECTED_COLOR);
    const selectedIndex = Number.isInteger(opts.selectedIndex) ? opts.selectedIndex : null;
    const width = c.width;
    const height = c.height;
    const parts = [];

    for (let i = 0; i < result.points.length; i++) {
      const p = result.points[i];
      const ap = pointApproxPair(p);
      if (!ap) continue;
      let sx;
      let sy;
      try {
        sx = c.toScreenX(ap.x);
        sy = c.toScreenY(ap.y);
      } catch (err) {
        continue;
      }
      if (!isFiniteNum(sx) || !isFiniteNum(sy)) continue;
      if (sx < -c.padding || sx > width + c.padding || sy < -c.padding || sy > height + c.padding) continue;
      const selected = selectedIndex !== null && selectedIndex === i;
      const kind = POINT_KINDS.has(p.kind) ? p.kind : 'cross';
      const exactX = approxValueExact(p.x, formatCoord(ap.x));
      const exactY = approxValueExact(p.y, formatCoord(ap.y));
      let label = `(${exactX}, ${exactY})`;
      if (typeof opts.labelFormatter === 'function') {
        try {
          const custom = opts.labelFormatter(p, i, result);
          if (custom !== undefined && custom !== null) label = String(custom);
        } catch (err) {
          label = `(${exactX}, ${exactY})`;
        }
      }
      const labelText = escapeXml(label);
      const labelX = sx > width - 90 ? sx - 8 : sx + 8;
      const anchor = sx > width - 90 ? 'end' : 'start';
      const labelY = sy > 20 ? sy - 9 : sy + 15;
      const cls = 'function-intersection-marker' + (selected ? ' function-intersection-selected' : '');
      const circleColor = selected ? selectedColor : markerColor;
      let group = `<g class="${cls}" data-index="${i}" data-kind="${kind}">`;
      if (selected) {
        group += `<circle class="function-intersection-halo" cx="${formatCoord(sx)}" cy="${formatCoord(sy)}" r="10" fill="none" stroke="${selectedColor}" stroke-width="2" opacity="0.55"/>`;
      }
      group += `<circle class="function-intersection-dot" cx="${formatCoord(sx)}" cy="${formatCoord(sy)}" r="4" fill="#ffffff" stroke="${circleColor}" stroke-width="2"/>`;
      if (opts.showLabels) {
        group += `<text class="function-intersection-label" x="${formatCoord(labelX)}" y="${formatCoord(labelY)}" text-anchor="${anchor}" dominant-baseline="middle" fill="${circleColor}">${labelText}</text>`;
      }
      group += '</g>';
      parts.push(group);
    }
    if (!parts.length) return '';
    return '<g class="function-layer function-intersections" pointer-events="none">' + parts.join('') + '</g>';
  }

  function renderScene(scene, ctx, options) {
    const s = scene && typeof scene === 'object' ? scene : {};
    return {
      curves: renderCurves(s.functions || [], ctx, options),
      intersections: renderIntersections(s.intersections || s.intersectionResult || null, ctx, options)
    };
  }

  return {
    VERSION: VERSION,
    LIMITS: LIMITS,
    sampleCurve: sampleCurve,
    renderCurve: renderCurve,
    renderCurves: renderCurves,
    renderIntersections: renderIntersections,
    renderScene: renderScene,
    clipSegmentToRect: clipSegmentToRect,
    escapeXml: escapeXml
  };
});
