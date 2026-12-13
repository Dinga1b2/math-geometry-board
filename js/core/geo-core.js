/* NL2Geometry 统一几何核心：精确数、几何算法、GeometryDocument、快照 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '2.0.0';
  const EPS = 1e-9;
  /* 统一误差策略：不同量纲使用命名容差，避免各模块散落魔法数字 */
  const TOLERANCE = {
    point: EPS,
    length: 1e-6,
    area: 1e-6,
    angleDeg: 1e-3,
    relation: 1e-4,
    equalLength: 1e-4,
    arcAngle: 1e-4,
    constraint: 1e-4,
    constraintLoose: 1e-3,
    triangleInequality: 1e-6,
    relative: 1e-7
  };
  const REF_KEYS = ['a', 'b', 'c', 'd', 'center', 'v', 'p', 'from'];
  const PARAM_KEYS = [
    'x', 'y', 't', 'theta', 'radius', 'angle', 'side', 'r', 'phi',
    'h', 'k', 'sign', 'distance', 'exactX', 'exactY',
    // 点来源标记：true=用户手绘/显式建点，false/缺省=构造自动补点。随项目持久化，
    // 避免仅凭 exactX 推断来源而在旧项目里把手绘点降级成自动点。
    'manual'
  ];

  const CONSTRUCTION_KIND = {
    mid: 'midpoint',
    inter: 'intersection',
    foot: 'foot',
    bisectorPt: 'angle-bisector-point',
    onSeg: 'point-on-segment',
    onLine: 'point-on-line',
    onRay: 'point-on-ray',
    onCircle: 'point-on-circle',
    dist: 'fixed-distance-point',
    anglePt: 'fixed-angle-point',
    equalSegPt: 'equal-length-point',
    equalArcPt: 'equal-arc-point',
    thales: 'right-angle-vertex',
    isoPt: 'isosceles-vertex',
    isoRightC: 'isosceles-right-vertex',
    equiPt: 'equilateral-vertex',
    rectD: 'rectangle-vertex',
    rectC: 'rectangle-vertex',
    squareD: 'square-vertex',
    squareC: 'square-vertex',
    paraC: 'parallelogram-vertex',
    rhombusD: 'rhombus-vertex',
    rhombusC: 'rhombus-vertex',
    trapC: 'trapezoid-vertex',
    rtrapD: 'right-trapezoid-vertex',
    rtrapC: 'right-trapezoid-vertex',
    isoTrapD: 'isosceles-trapezoid-vertex',
    isoTrapC: 'isosceles-trapezoid-vertex'
  };

  const POINT_TYPE_TEXT = {
    fixed: '定点',
    free: '自由动点',
    onSeg: '线段动点',
    onLine: '直线动点',
    onRay: '射线动点',
    onCircle: '圆周动点',
    mid: '中点',
    inter: '交点',
    foot: '垂足',
    bisectorPt: '角平分点',
    dist: '定长点',
    anglePt: '定角点',
    equalSegPt: '等长点',
    equalArcPt: '等弧点',
    thales: '直角顶点',
    isoPt: '等腰顶点',
    isoRightC: '等腰直角顶点',
    equiPt: '等边顶点'
  };

  /* ---------------- 基础数学 ---------------- */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  function cross(ax, ay, bx, by) {
    return ax * by - ay * bx;
  }

  function round12(v) {
    return Math.round(v * 1e12) / 1e12;
  }

  function nearlyEqual(a, b, eps) {
    return Math.abs(a - b) <= (eps === undefined ? 1e-7 : eps);
  }

  function lineIntersection(a, b, c, d, eps) {
    const e = eps === undefined ? EPS : eps;
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const denom = cross(rx, ry, sx, sy);
    if (Math.abs(denom) <= e) {
      const onLine = Math.abs(cross(c.x - a.x, c.y - a.y, rx, ry)) <= e;
      return {
        ok: false,
        reason: onLine ? 'coincident' : 'parallel',
        message: onLine ? '两条直线重合，没有唯一交点' : '两条直线平行，没有交点'
      };
    }
    const t = cross(c.x - a.x, c.y - a.y, sx, sy) / denom;
    return { ok: true, point: { x: a.x + t * rx, y: a.y + t * ry } };
  }

  function segmentIntersection(a, b, c, d, eps) {
    const hit = lineIntersection(a, b, c, d, eps);
    if (!hit.ok) return hit;
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const denom = cross(rx, ry, sx, sy);
    const t = cross(c.x - a.x, c.y - a.y, sx, sy) / denom;
    const u = cross(c.x - a.x, c.y - a.y, rx, ry) / denom;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) {
      return {
        ok: false,
        reason: 'outside',
        message: '两条线段所在直线相交，但交点不在两条线段上'
      };
    }
    return { ok: true, point: hit.point, t, u };
  }

  function footOfPerpendicular(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const den = dx * dx + dy * dy;
    if (den <= EPS) return null;
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / den;
    return { x: a.x + t * dx, y: a.y + t * dy, t };
  }

  function pointLineDistance(p, a, b) {
    const f = footOfPerpendicular(p, a, b);
    return f ? dist(p, f) : dist(p, a);
  }

  function distToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 <= EPS) return dist(p, a);
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1);
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function angleDeg(v, a, b) {
    const v1x = a.x - v.x;
    const v1y = a.y - v.y;
    const v2x = b.x - v.x;
    const v2y = b.y - v.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 <= EPS || l2 <= EPS) return 0;
    const cos = clamp((v1x * v2x + v1y * v2y) / (l1 * l2), -1, 1);
    return Math.acos(cos) * 180 / Math.PI;
  }

  function angleBisector(v, a, b) {
    const ax = a.x - v.x;
    const ay = a.y - v.y;
    const bx = b.x - v.x;
    const by = b.y - v.y;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la <= EPS || lb <= EPS) return null;
    const dx = ax / la + bx / lb;
    const dy = ay / la + by / lb;
    const len = Math.hypot(dx, dy);
    if (len <= EPS) return null;
    return { x: v.x + dx / len, y: v.y + dy / len, direction: { x: dx / len, y: dy / len } };
  }

  function circleLineIntersections(center, radius, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - center.x;
    const fy = a.y - center.y;
    const A = dx * dx + dy * dy;
    if (A <= EPS) return [];
    const B = 2 * (fx * dx + fy * dy);
    const C = fx * fx + fy * fy - radius * radius;
    const disc = B * B - 4 * A * C;
    if (disc < -EPS) return [];
    const sq = Math.sqrt(Math.max(0, disc));
    const t1 = (-B - sq) / (2 * A);
    const t2 = (-B + sq) / (2 * A);
    const pts = [{ x: a.x + t1 * dx, y: a.y + t1 * dy }];
    if (Math.abs(t1 - t2) > 1e-10) pts.push({ x: a.x + t2 * dx, y: a.y + t2 * dy });
    return pts;
  }

  function circleCircleIntersections(c1, r1, c2, r2) {
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);
    if (d <= EPS) return [];
    if (d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h2 = r1 * r1 - a * a;
    const mx = c1.x + a * dx / d;
    const my = c1.y + a * dy / d;
    if (Math.abs(h2) <= EPS) return [{ x: mx, y: my }];
    const h = Math.sqrt(Math.max(0, h2));
    return [
      { x: mx - h * dy / d, y: my + h * dx / d },
      { x: mx + h * dy / d, y: my - h * dx / d }
    ];
  }

  function polygonArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      s += a.x * b.y - b.x * a.y;
    }
    return Math.abs(s) / 2;
  }

  function polygonPerimeter(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) s += dist(pts[i], pts[(i + 1) % pts.length]);
    return s;
  }

  function isParallel(a, b, c, d, eps) {
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    return Math.abs(cross(rx, ry, sx, sy)) <= (eps === undefined ? 1e-7 : eps) *
      Math.max(1e-9, Math.hypot(rx, ry) * Math.hypot(sx, sy));
  }

  function isPerpendicular(a, b, c, d, eps) {
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    return Math.abs(rx * sx + ry * sy) <= (eps === undefined ? 1e-7 : eps) *
      Math.max(1e-9, Math.hypot(rx, ry) * Math.hypot(sx, sy));
  }

  /* ---------------- 精确数解析 ---------------- */

  function gcdInt(a, b) {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a || 1;
  }

  function normalizeMathInput(raw) {
    return String(raw == null ? '' : raw)
      .trim()
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/，/g, ',')
      .replace(/[－—–−]/g, '-')
      .replace(/[＋]/g, '+')
      .replace(/[×·]/g, '*')
      .replace(/÷/g, '/')
      .replace(/\s+/g, '')
      .replace(/sqrt/gi, '√')
      .replace(/pi/gi, 'π')
      .replace(/√\((\d+)\)/g, '√$1');
  }

  function simplifyRadicand(n) {
    if (!Number.isInteger(n) || n < 0) return null;
    let outside = 1;
    let inside = n;
    for (let i = 2; i * i <= inside; i++) {
      while (inside % (i * i) === 0) {
        inside /= i * i;
        outside *= i;
      }
    }
    return { outside, inside };
  }

  function parseTerm(text) {
    let m = text.match(/^(\d+(?:\.\d+)?|\.\d+)(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (m) {
      const n = Number(m[1]);
      const d = m[2] !== undefined ? Number(m[2]) : 1;
      if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
      const value = n / d;
      let exact;
      if (Number.isInteger(n) && Number.isInteger(d)) {
        const g = gcdInt(n, d);
        exact = d / g === 1 ? String(n / g) : `${n / g}/${d / g}`;
      } else {
        exact = d === 1 ? String(n) : `${n}/${d}`;
      }
      return { value, exact };
    }
    m = text.match(/^(?:(\d+(?:\.\d+)?|\.\d+))?√(\d+)(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (m) {
      const coef0 = m[1] !== undefined ? Number(m[1]) : 1;
      const rad = Number(m[2]);
      const den = m[3] !== undefined ? Number(m[3]) : 1;
      if (!Number.isFinite(coef0) || !Number.isFinite(den) || den === 0) return null;
      let coef = coef0;
      let inside = rad;
      let simp = null;
      if (Number.isInteger(rad)) {
        simp = simplifyRadicand(rad);
        coef = coef0 * simp.outside;
        inside = simp.inside;
      }
      if (inside === 1) {
        return parseTerm(`${coef}${den === 1 ? '' : '/' + den}`);
      }
      let exact;
      if (Number.isInteger(coef) && Number.isInteger(den)) {
        const g = gcdInt(coef, den);
        coef /= g;
        const d2 = den / g;
        const coefText = coef === 1 ? '' : String(coef);
        exact = `${coefText}√${inside}${d2 === 1 ? '' : '/' + d2}`;
        return { value: coef * Math.sqrt(inside) / d2, exact };
      }
      exact = `${coef}√${inside}${den === 1 ? '' : '/' + den}`;
      return { value: coef * Math.sqrt(inside) / den, exact };
    }
    m = text.match(/^(?:(\d+(?:\.\d+)?|\.\d+))?π(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (m) {
      const coef0 = m[1] !== undefined ? Number(m[1]) : 1;
      const den = m[2] !== undefined ? Number(m[2]) : 1;
      if (!Number.isFinite(coef0) || !Number.isFinite(den) || den === 0) return null;
      let coef = coef0;
      let exact;
      if (Number.isInteger(coef) && Number.isInteger(den)) {
        const g = gcdInt(coef, den);
        coef /= g;
        const d2 = den / g;
        exact = `${coef === 1 ? '' : coef}π${d2 === 1 ? '' : '/' + d2}`;
        return { value: coef * Math.PI / d2, exact };
      }
      exact = `${coef === 1 ? '' : coef}π${den === 1 ? '' : '/' + den}`;
      return { value: coef * Math.PI / den, exact };
    }
    return null;
  }

  function parseNumber(raw) {
    const s = normalizeMathInput(raw);
    if (!s) return { ok: false, error: '数值为空' };
    const pieces = [];
    let sign = 1;
    let i = 0;
    if (s[0] === '+') i = 1;
    else if (s[0] === '-') {
      sign = -1;
      i = 1;
    }
    let start = i;
    let depth = 0;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (depth === 0 && (ch === '+' || ch === '-') && i > start) {
        pieces.push({ sign, text: s.slice(start, i) });
        sign = ch === '+' ? 1 : -1;
        start = i + 1;
      }
    }
    pieces.push({ sign, text: s.slice(start) });
    let value = 0;
    const exactParts = [];
    for (const piece of pieces) {
      if (!piece.text) return { ok: false, error: `无法解析数值「${raw}」` };
      const term = parseTerm(piece.text);
      if (!term) return { ok: false, error: `无法解析数值「${raw}」` };
      value += piece.sign * term.value;
      const negative = piece.sign < 0;
      if (exactParts.length === 0) {
        exactParts.push((negative ? '-' : '') + term.exact);
      } else {
        exactParts.push((negative ? '-' : '+') + term.exact);
      }
    }
    value = round12(value);
    let exact = exactParts.join('');
    if (Math.abs(value) < 1e-12) exact = '0';
    return { ok: true, value, exact, source: String(raw) };
  }

  function formatNumber(value, digits) {
    if (!isNum(value)) return '—';
    const d = digits === undefined ? 6 : digits;
    const r = Math.round(value * Math.pow(10, d)) / Math.pow(10, d);
    return String(Object.is(r, -0) ? 0 : r);
  }

  /* ---------------- 快照 ---------------- */

  const DEFAULT_SETTINGS = {
    axes: true,
    grid: true,
    coords: true,
    snap: false,
    snapInt: false,
    angleSnap: true
  };

  function clonePlain(value) {
    if (value === null || typeof value !== 'object') return value;
    return JSON.parse(JSON.stringify(value));
  }

  function serializeState(state) {
    return {
      points: [...state.points.values()].map((p) => clonePlain(p)),
      shapes: (state.shapes || []).map((s) => clonePlain(s)),
      conditions: (state.conditions || []).map((c) => clonePlain(c)),
      marks: {
        lengths: [...(state.marks && state.marks.lengths ? state.marks.lengths : [])],
        angles: [...(state.marks && state.marks.angles ? state.marks.angles : [])],
        lengthExact: [...(state.marks && state.marks.lengthExact ? state.marks.lengthExact : [])]
      },
      extraAngles: [...(state.extraAngles || new Map()).entries()].map(([k, v]) => [k, clonePlain(v)]),
      settings: Object.assign({}, DEFAULT_SETTINGS, clonePlain(state.settings || {})),
      view: clonePlain(state.view || { cx: 0, cy: 0, scale: 70 }),
      seq: state.seq || 1,
      condSeq: state.condSeq || 1
    };
  }

  function restoreState(state, snapshot) {
    const snap = snapshot || {};
    state.points.clear();
    for (const p of snap.points || []) {
      if (p && p.name) state.points.set(p.name, clonePlain(p));
    }
    state.shapes = (snap.shapes || []).map((s) => clonePlain(s));
    state.conditions = (snap.conditions || []).map((c) => clonePlain(c));
    if (!state.marks) state.marks = {};
    const marks = snap.marks || {};
    state.marks.lengths = new Set(marks.lengths || []);
    state.marks.angles = new Set(marks.angles || []);
    state.marks.lengthExact = new Set(marks.lengthExact || []);
    state.extraAngles = new Map();
    for (const entry of snap.extraAngles || []) {
      if (Array.isArray(entry) && entry.length === 2) {
        state.extraAngles.set(entry[0], clonePlain(entry[1]));
      }
    }
    state.settings = Object.assign({}, DEFAULT_SETTINGS, clonePlain(snap.settings || {}));
    state.view = Object.assign({ cx: 0, cy: 0, scale: 70 }, clonePlain(snap.view || {}));
    state.seq = snap.seq || nextSequence(state);
    state.condSeq = snap.condSeq || 1;
    state.selection = null;
    state.hoverVertex = null;
    state.snapHint = null;
    state.create = { mode: null, points: [], center: null, pointer: null };
    state.nlActive = null;
  }

  function nextSequence(state) {
    let max = 0;
    for (const s of state.shapes || []) {
      const n = parseInt(String(s.id).replace(/^s/, ''), 10);
      if (Number.isFinite(n)) max = Math.max(max, n);
    }
    return max + 1;
  }

  function snapshotEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /* ---------------- GeometryDocument ---------------- */

  function pointRef(name) {
    return name ? 'p:' + name : null;
  }

  function refName(id) {
    if (!id) return null;
    return String(id).replace(/^p:/, '');
  }

  function pointToObject(name, p) {
    const refs = {};
    for (const key of REF_KEYS) {
      if (p[key]) refs[key] = pointRef(p[key]);
    }
    const params = {};
    for (const key of PARAM_KEYS) {
      if (p[key] !== undefined && p[key] !== null) params[key] = p[key];
    }
    return {
      id: pointRef(name),
      kind: 'point',
      name,
      pointType: p.type || 'fixed',
      typeText: POINT_TYPE_TEXT[p.type] || p.type || '点',
      color: p.color || '#111111',
      refs,
      params
    };
  }

  function shapeToObject(s) {
    const obj = {
      id: 's:' + s.id,
      kind: 'shape',
      shapeType: s.type,
      color: s.color || '#111111'
    };
    if (s.type === 'polygon') {
      obj.name = (s.pts || []).join('');
      obj.refs = { points: (s.pts || []).map(pointRef) };
      obj.params = s.shapeType ? { special: s.shapeType } : {};
    } else if (s.type === 'circle') {
      obj.name = '圆 ' + s.center;
      obj.refs = { center: pointRef(s.center) };
      obj.params = { radius: s.r, exactRadius: s.exactR || null };
    } else {
      obj.name = `${s.a}${s.b}`;
      obj.refs = { a: pointRef(s.a), b: pointRef(s.b) };
      obj.params = {};
    }
    return obj;
  }

  function constraintToObject(c) {
    const base = {
      id: 'k:' + c.id,
      objectId: c.id,
      label: c.label || null,
      legacy: clonePlain(c)
    };
    if (c.kind === 'length') {
      return Object.assign(base, {
        type: 'distance',
        refs: [pointRef(c.a), pointRef(c.b)],
        target: pointRef(c.b),
        value: c.value,
        exact: c.exact || null
      });
    }
    if (c.kind === 'givenLength') {
      return Object.assign(base, {
        type: 'given-distance',
        refs: [pointRef(c.a), pointRef(c.b)],
        value: c.value,
        exact: c.exact || null
      });
    }
    if (c.kind === 'angle') {
      return Object.assign(base, {
        type: 'angle',
        refs: [pointRef(c.a), pointRef(c.v), pointRef(c.b)],
        target: pointRef(c.b),
        value: c.value
      });
    }
    if (c.kind === 'givenAngle') {
      return Object.assign(base, {
        type: 'given-angle',
        refs: [pointRef(c.a), pointRef(c.v), pointRef(c.b)],
        value: c.value
      });
    }
    if (c.kind === 'rightAngle') {
      return Object.assign(base, {
        type: 'right-angle',
        refs: [pointRef(c.v), pointRef(c.a), pointRef(c.b)],
        value: 90
      });
    }
    if (c.kind === 'equalSeg') {
      return Object.assign(base, {
        type: 'equal-length',
        refs: [pointRef(c.a), pointRef(c.b), pointRef(c.c), pointRef(c.d)]
      });
    }
    if (c.kind === 'equalArc') {
      return Object.assign(base, {
        type: 'equal-arc',
        refs: [pointRef(c.a), pointRef(c.b), pointRef(c.c), pointRef(c.d)],
        center: pointRef(c.center)
      });
    }
    if (c.kind === 'shape') {
      return Object.assign(base, {
        type: 'shape',
        shape: c.shapeType,
        refs: (c.pts || []).map(pointRef)
      });
    }
    if (c.kind === 'parallel' || c.kind === 'perpendicular') {
      return Object.assign(base, {
        type: c.kind,
        refs: [pointRef(c.a), pointRef(c.b), pointRef(c.c), pointRef(c.d)]
      });
    }
    return Object.assign(base, { type: c.kind || 'unknown', refs: [] });
  }

  function constructionOfPoint(name, p) {
    const kind = CONSTRUCTION_KIND[p.type];
    if (!kind) return null;
    const refs = [];
    for (const key of REF_KEYS) {
      if (p[key]) refs.push(pointRef(p[key]));
    }
    const params = {};
    for (const key of PARAM_KEYS) {
      if (p[key] !== undefined && p[key] !== null) params[key] = p[key];
    }
    return {
      id: 'c:' + name,
      kind,
      result: pointRef(name),
      refs,
      params
    };
  }

  function toDocument(state, meta) {
    const snap = serializeState(state);
    const objects = [];
    const constructions = [];
    for (const p of snap.points) {
      objects.push(pointToObject(p.name, p));
      const c = constructionOfPoint(p.name, p);
      if (c) constructions.push(c);
    }
    for (const s of snap.shapes) objects.push(shapeToObject(s));
    const constraints = snap.conditions.map(constraintToObject);
    const m = Object.assign({
      name: '未命名项目',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }, meta || {});
    return {
      version: VERSION,
      objects,
      constraints,
      constructions,
      settings: {
        grid: !!snap.settings.grid,
        axes: !!snap.settings.axes,
        showLabels: !!snap.settings.coords,
        precision: 2,
        snap: !!snap.settings.snap,
        snapInt: !!snap.settings.snapInt,
        angleSnap: !!snap.settings.angleSnap
      },
      view: snap.view,
      metadata: m
    };
  }

  function objectById(doc, id) {
    return (doc.objects || []).find((o) => o.id === id) || null;
  }

  function pointObjects(doc) {
    return (doc.objects || []).filter((o) => o.kind === 'point');
  }

  function shapeObjects(doc) {
    return (doc.objects || []).filter((o) => o.kind === 'shape');
  }

  function documentToSnapshot(doc) {
    if (!doc || !Array.isArray(doc.objects)) {
      return { points: [], shapes: [], conditions: [], marks: {}, settings: {}, view: {} };
    }
    const byId = new Map();
    const points = [];
    const shapes = [];
    for (const o of doc.objects) {
      byId.set(o.id, o);
      if (o.kind !== 'point') continue;
      const p = Object.assign({}, o.params || {}, {
        name: o.name,
        type: o.pointType || 'fixed',
        color: o.color || '#111111'
      });
      for (const key of REF_KEYS) {
        if (o.refs && o.refs[key]) p[key] = refName(o.refs[key]);
      }
      points.push(p);
    }
    for (const o of doc.objects) {
      if (o.kind !== 'shape') continue;
      if (o.shapeType === 'polygon') {
        shapes.push({
          id: String(o.id).replace(/^s:/, ''),
          type: 'polygon',
          pts: ((o.refs && o.refs.points) || []).map(refName),
          color: o.color || '#111111',
          shapeType: o.params && o.params.special ? o.params.special : undefined
        });
      } else if (o.shapeType === 'circle') {
        shapes.push({
          id: String(o.id).replace(/^s:/, ''),
          type: 'circle',
          center: refName(o.refs && o.refs.center),
          r: o.params ? o.params.radius : 0,
          exactR: o.params ? o.params.exactRadius : null,
          color: o.color || '#111111'
        });
      } else {
        shapes.push({
          id: String(o.id).replace(/^s:/, ''),
          type: o.shapeType,
          a: refName(o.refs && o.refs.a),
          b: refName(o.refs && o.refs.b),
          color: o.color || '#111111'
        });
      }
    }
    const conditions = [];
    for (const c of doc.constraints || []) {
      const refs = (c.refs || []).map(refName);
      // given-angle 走显式分支（此前只靠 legacy 兜底，属隐式依赖）
      if (c.type === 'given-angle' && refs.length >= 3) {
        conditions.push({
          id: String(c.objectId || c.id).replace(/^k:/, ''),
          kind: 'givenAngle',
          a: refs[0],
          v: refs[1],
          b: refs[2],
          value: c.value,
          label: c.label || null,
          points: []
        });
        continue;
      }
      if (c.legacy) {
        conditions.push(clonePlain(c.legacy));
        continue;
      }
      if (c.type === 'distance') {
        conditions.push({ id: String(c.objectId || c.id).replace(/^k:/, ''), kind: 'length', a: refs[0], b: refs[1], value: c.value, exact: c.exact, points: [refs[1]] });
      } else if (c.type === 'angle') {
        conditions.push({ id: String(c.objectId || c.id).replace(/^k:/, ''), kind: 'angle', a: refs[0], v: refs[1], b: refs[2], value: c.value, points: [refs[2]] });
      } else if (c.type === 'equal-length') {
        conditions.push({ id: String(c.objectId || c.id).replace(/^k:/, ''), kind: 'equalSeg', a: refs[0], b: refs[1], c: refs[2], d: refs[3], points: [refs[3]] });
      } else if (c.type === 'shape') {
        conditions.push({ id: String(c.objectId || c.id).replace(/^k:/, ''), kind: 'shape', shapeType: c.shape, pts: refs, points: [], meta: {} });
      }
    }
    const settings = Object.assign({}, DEFAULT_SETTINGS, {
      grid: !!(doc.settings && doc.settings.grid),
      axes: !!(doc.settings && doc.settings.axes),
      coords: !!(doc.settings && doc.settings.showLabels),
      snap: !!(doc.settings && doc.settings.snap),
      snapInt: !!(doc.settings && doc.settings.snapInt),
      angleSnap: doc.settings && doc.settings.angleSnap !== false
    });
    return {
      points,
      shapes,
      conditions,
      marks: { lengths: [], angles: [], lengthExact: [] },
      extraAngles: [],
      settings,
      view: doc.view || { cx: 0, cy: 0, scale: 70 },
      seq: nextSequence({ shapes }),
      condSeq: conditions.length + 1
    };
  }

  function validateDocument(doc) {
    const issues = [];
    if (!doc || typeof doc !== 'object') {
      return [{ level: 'error', message: '项目文件不是有效的 JSON 对象' }];
    }
    if (!Array.isArray(doc.objects)) issues.push({ level: 'error', message: '缺少 objects 数组' });
    if (!Array.isArray(doc.constraints)) issues.push({ level: 'warning', message: '缺少 constraints 数组，已按空处理' });
    if (!Array.isArray(doc.constructions)) issues.push({ level: 'warning', message: '缺少 constructions 数组，已按空处理' });
    const ids = new Set();
    const pointNames = new Set();
    for (const o of doc.objects || []) {
      if (!o.id) issues.push({ level: 'error', message: '存在没有 id 的对象' });
      if (ids.has(o.id)) issues.push({ level: 'error', message: `对象 id 重复：${o.id}` });
      ids.add(o.id);
      if (o.kind === 'point') {
        if (!/^[A-Z]$/.test(o.name || '')) {
          issues.push({ level: 'error', message: `点名称不合法：${o.name || '(空)'}` });
        }
        if (pointNames.has(o.name)) issues.push({ level: 'error', message: `点名称重复：${o.name}` });
        pointNames.add(o.name);
      }
    }
    for (const o of doc.objects || []) {
      const rawRefs = Object.values(o.refs || {});
      const refs = rawRefs.reduce((acc, item) => acc.concat(Array.isArray(item) ? item : [item]), []);
      for (const ref of refs) {
        if (typeof ref !== 'string' || !ref.startsWith('p:')) continue;
        if (!pointNames.has(ref.slice(2))) {
          issues.push({ level: 'error', message: `${o.name || o.id} 引用了不存在的点 ${ref}` });
        }
      }
    }
    for (const c of doc.constraints || []) {
      for (const ref of c.refs || []) {
        if (typeof ref === 'string' && ref.startsWith('p:') && !pointNames.has(ref.slice(2))) {
          issues.push({ level: 'error', message: `约束 ${c.id || ''} 引用了不存在的点 ${ref}` });
        }
      }
    }
    const graph = new Map();
    for (const c of doc.constructions || []) {
      graph.set(c.result, (c.refs || []).filter((r) => r && r.startsWith('p:')));
    }
    const visiting = new Set();
    const done = new Set();
    const visit = (id) => {
      if (done.has(id)) return;
      if (visiting.has(id)) {
        issues.push({ level: 'error', message: `构造依赖出现循环：${id}` });
        return;
      }
      visiting.add(id);
      for (const r of graph.get(id) || []) visit(r);
      visiting.delete(id);
      done.add(id);
    };
    for (const id of graph.keys()) visit(id);
    return issues;
  }

  function docStats(doc) {
    const points = pointObjects(doc).length;
    const shapes = shapeObjects(doc).length;
    const constraints = (doc.constraints || []).length;
    const constructions = (doc.constructions || []).length;
    return { points, shapes, constraints, constructions };
  }

  function normalizeColor(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(String(hex || '')) ? String(hex).toLowerCase() : '#111111';
  }

  return {
    VERSION,
    EPS,
    TOLERANCE,
    REF_KEYS,
    PARAM_KEYS,
    CONSTRUCTION_KIND,
    POINT_TYPE_TEXT,
    clamp,
    isNum,
    dist,
    midpoint,
    cross,
    round12,
    nearlyEqual,
    lineIntersection,
    segmentIntersection,
    footOfPerpendicular,
    pointLineDistance,
    distToSegment,
    angleDeg,
    angleBisector,
    circleLineIntersections,
    circleCircleIntersections,
    polygonArea,
    polygonPerimeter,
    isParallel,
    isPerpendicular,
    gcdInt,
    normalizeMathInput,
    parseNumber,
    formatNumber,
    serializeState,
    restoreState,
    snapshotEqual,
    toDocument,
    documentToSnapshot,
    validateDocument,
    docStats,
    pointObjects,
    shapeObjects,
    objectById,
    pointRef,
    refName,
    normalizeColor,
    DEFAULT_SETTINGS
  };
});
