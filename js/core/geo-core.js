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
    // 垂足范围语义：'line'=到无限直线的垂足（不限制在线段内），'segment'=到有限线段（要求落在线段上）；
    // 缺省仅出现在旧文档/手工文档中，由 Validator 按历史规则兼容推断。
    'scope',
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
      if (o.shapeType === 'polygon' || SPECIAL_SHAPE_TYPES.has(o.shapeType)) {
        const special = o.shapeType === 'polygon'
          ? (o.params && o.params.special ? o.params.special : undefined)
          : o.shapeType;
        shapes.push({
          id: String(o.id).replace(/^s:/, ''),
          type: 'polygon',
          pts: ((o.refs && o.refs.points) || []).map(refName),
          color: o.color || '#111111',
          shapeType: special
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
      const condId = String(c.objectId || c.id || '').replace(/^k:/, '');
      const legacy = c.legacy && typeof c.legacy === 'object' && !Array.isArray(c.legacy) ? c.legacy : null;
      const carryMeta = (cond, keys) => {
        if (!legacy) return cond;
        for (const key of keys || ['label', 'meta', 't']) {
          if (cond[key] === undefined && legacy[key] !== undefined) cond[key] = clonePlain(legacy[key]);
        }
        return cond;
      };
      const hasShapeId = (id, allowedTypes) => !!id && (doc.objects || []).some((o) =>
        o && o.kind === 'shape' && String(o.id).replace(/^s:/, '') === String(id) &&
        (!allowedTypes || allowedTypes.includes(o.shapeType)));
      // 规范字段优先：legacy 仅补充非语义元数据，不能覆盖约束的几何含义
      if (c.type === 'given-angle' && refs.length >= 3) {
        conditions.push(carryMeta({
          id: condId,
          kind: 'givenAngle',
          a: refs[0],
          v: refs[1],
          b: refs[2],
          value: c.value,
          label: c.label || (legacy && legacy.label) || null,
          points: []
        }));
      } else if (c.type === 'distance') {
        conditions.push(carryMeta({ id: condId, kind: 'length', a: refs[0], b: refs[1], value: c.value, exact: c.exact, points: [refs[1]] }));
      } else if (c.type === 'given-distance') {
        conditions.push(carryMeta({ id: condId, kind: 'givenLength', a: refs[0], b: refs[1], value: c.value, exact: c.exact, points: [] }));
      } else if (c.type === 'angle') {
        conditions.push(carryMeta({ id: condId, kind: 'angle', a: refs[0], v: refs[1], b: refs[2], value: c.value, points: [refs[2]] }));
      } else if (c.type === 'right-angle') {
        conditions.push(carryMeta({
          id: condId, kind: 'rightAngle', v: refs[0], a: refs[1], b: refs[2],
          label: c.label || (legacy && legacy.label) || null, points: []
        }));
      } else if (c.type === 'equal-length') {
        conditions.push(carryMeta({ id: condId, kind: 'equalSeg', a: refs[0], b: refs[1], c: refs[2], d: refs[3], points: [refs[3]] }));
      } else if (c.type === 'equal-arc') {
        const center = refName(c.center);
        let circleId;
        for (const o of doc.objects || []) {
          if (o && o.kind === 'shape' && o.shapeType === 'circle' &&
            refName(o.refs && o.refs.center) === center) {
            circleId = String(o.id).replace(/^s:/, '');
            break;
          }
        }
        const cond = carryMeta({
          id: condId, kind: 'equalArc', a: refs[0], b: refs[1], c: refs[2], d: refs[3],
          center, points: [refs[3]]
        });
        if (circleId === undefined && legacy && hasShapeId(legacy.circleId, ['circle'])) {
          circleId = String(legacy.circleId);
        }
        if (circleId !== undefined) cond.circleId = circleId;
        conditions.push(cond);
      } else if (c.type === 'parallel' || c.type === 'perpendicular') {
        conditions.push(carryMeta({
          id: condId, kind: c.type,
          a: refs[0], b: refs[1], c: refs[2], d: refs[3], points: []
        }));
      } else if (c.type === 'shape') {
        const pts = refs.slice();
        let polyId;
        for (const o of doc.objects || []) {
          if (o && o.kind === 'shape' && (o.shapeType === 'polygon' || SPECIAL_SHAPE_TYPES.has(o.shapeType)) &&
            Array.isArray(o.refs && o.refs.points) &&
            o.refs.points.map(refName).slice().sort().join('') === pts.slice().sort().join('')) {
            polyId = String(o.id).replace(/^s:/, '');
            break;
          }
        }
        const cond = carryMeta({
          id: condId, kind: 'shape', shapeType: c.shape || c.shapeType,
          pts, points: []
        });
        if (polyId === undefined && legacy && hasShapeId(legacy.polyId, ['polygon'].concat([...SPECIAL_SHAPE_TYPES]))) {
          polyId = String(legacy.polyId);
        }
        if (polyId !== undefined) cond.polyId = polyId;
        conditions.push(cond);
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

  /* ---------------- 项目载入校验（统一结构 + 语义，供 snapshot/document 入口共用） ---------------- */

  const VALID_POINT_TYPES = new Set(['fixed', 'free'].concat(Object.keys(CONSTRUCTION_KIND)));
  const POINT_REQUIRED_REFS = {
    fixed: [], free: [],
    onSeg: ['a', 'b'], onLine: ['a', 'b'], onRay: ['a', 'b'], onCircle: ['center'],
    mid: ['a', 'b'], inter: ['a', 'b', 'c', 'd'], foot: ['from', 'a', 'b'],
    bisectorPt: ['v', 'a', 'b'], dist: ['center'], anglePt: ['v', 'p'],
    equalSegPt: ['a', 'b', 'c'], equalArcPt: ['center', 'a', 'b', 'c'],
    thales: ['a', 'c'], isoPt: ['a', 'b'], isoRightC: ['a', 'b'], equiPt: ['a', 'b'],
    rectD: ['a', 'b'], rectC: ['a', 'b', 'd'], rtrapD: ['a', 'b'],
    squareD: ['a', 'b'], squareC: ['a', 'b'], paraC: ['a', 'b', 'd'],
    rhombusD: ['a', 'b'], rhombusC: ['a', 'b', 'd'],
    trapC: ['a', 'b', 'd'], rtrapC: ['a', 'b', 'd'],
    isoTrapD: ['a', 'b'], isoTrapC: ['a', 'b']
  };
  const POINT_REQUIRED_NUMBERS = {
    fixed: ['x', 'y'], free: ['x', 'y'],
    onSeg: ['t'], onLine: ['t'], onRay: ['t'],
    onCircle: ['radius', 'theta'], dist: ['radius', 'theta'],
    anglePt: ['r', 'angle'], equalSegPt: ['theta'], equalArcPt: ['radius'],
    thales: ['phi'], isoPt: ['phi'], rhombusD: ['phi'],
    rectD: ['h'], rtrapD: ['h'], trapC: ['k'], rtrapC: ['k'],
    isoTrapD: ['h', 'k'], isoTrapC: ['h', 'k']
  };
  const POINT_NUMERIC_FIELDS = ['x', 'y', 't', 'theta', 'radius', 'angle', 'r', 'phi', 'h', 'k', 'sign', 'side', 'distance'];
  const CONDITION_KINDS = new Set([
    'length', 'angle', 'givenAngle', 'givenLength', 'rightAngle',
    'equalSeg', 'equalArc', 'parallel', 'perpendicular', 'shape'
  ]);
  const SHAPE_KINDS = new Set(['segment', 'line', 'ray', 'circle', 'polygon']);
  const SPECIAL_SHAPE_TYPES = new Set([
    'rightTriangle', 'isoscelesTriangle', 'isoscelesRightTriangle', 'equilateralTriangle',
    'rectangle', 'square', 'parallelogram', 'rhombus',
    'trapezoid', 'rightTrapezoid', 'isoscelesTrapezoid'
  ]);

  function pushProjectError(issues, code, message) {
    issues.push({ level: 'error', code, message });
  }

  function validatePointData(entry, pointNames, issues, prefix) {
    const name = entry && entry.name;
    const tag = `${prefix}点 ${typeof name === 'string' && name ? name : '(空)'}`;
    if (typeof name !== 'string' || !/^[A-Z]$/.test(name)) {
      pushProjectError(issues, 'INVALID_POINT_NAME', `${tag} 名称不合法`);
    }
    let type = entry && entry.type;
    if ((type === undefined || type === null || type === '') && entry && entry.allowDefaultType) type = 'fixed';
    if (typeof type !== 'string' || !VALID_POINT_TYPES.has(type)) {
      pushProjectError(issues, 'INVALID_POINT_TYPE', `${tag} 的类型不合法：${String(type)}`);
      return;
    }
    const color = entry && entry.color !== undefined && entry.color !== null
      ? entry.color
      : (entry && entry.params ? entry.params.color : undefined);
    if (color !== undefined && color !== null && color !== '' &&
      (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color))) {
      pushProjectError(issues, 'INVALID_COLOR', `${tag} 的颜色值不合法：${String(color)}`);
    }
    const refs = entry.refs && typeof entry.refs === 'object' ? entry.refs : {};
    const requiredRefs = POINT_REQUIRED_REFS[type] || [];
    const checkedKeys = new Set();
    const checkRef = (key) => {
      checkedKeys.add(key);
      const val = refs[key];
      if (typeof val !== 'string' || !val) {
        pushProjectError(issues, 'POINT_REF_MISSING', `${tag} 缺少依赖 ${key}`);
        return;
      }
      if (!pointNames.has(val)) {
        pushProjectError(issues, 'POINT_REF_MISSING', `${tag} 的依赖 ${key} 引用了不存在的点 ${val}`);
      } else if (val === name) {
        pushProjectError(issues, 'POINT_REF_CYCLE', `${tag} 不能引用自身`);
      }
    };
    for (const key of requiredRefs) checkRef(key);
    for (const key of Object.keys(refs)) {
      if (checkedKeys.has(key) || !REF_KEYS.includes(key)) continue;
      if (refs[key] === undefined || refs[key] === null || refs[key] === '') continue;
      checkRef(key);
    }
    const params = entry.params && typeof entry.params === 'object' ? entry.params : {};
    const requiredNums = POINT_REQUIRED_NUMBERS[type] || [];
    for (const key of POINT_NUMERIC_FIELDS) {
      const has = Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined && params[key] !== null;
      const val = params[key];
      if (requiredNums.includes(key)) {
        if (!has || typeof val !== 'number' || !Number.isFinite(val)) {
          pushProjectError(issues, 'POINT_PARAM_INVALID', `${tag} 的参数 ${key} 必须为有限数值`);
          continue;
        }
      } else if (has && (typeof val !== 'number' || !Number.isFinite(val))) {
        pushProjectError(issues, 'POINT_PARAM_INVALID', `${tag} 的参数 ${key} 必须为有限数值`);
        continue;
      }
      if (has && (key === 'radius' || key === 'r') && typeof val === 'number' &&
        Number.isFinite(val) && !(val > 0)) {
        pushProjectError(issues, 'POINT_PARAM_RANGE', `${tag} 的参数 ${key} 必须大于 0`);
      }
      if (has && key === 'distance' && typeof val === 'number' && Number.isFinite(val) && !(val > 0)) {
        pushProjectError(issues, 'POINT_PARAM_RANGE', `${tag} 的参数 distance 必须大于 0`);
      }
    }
    if (params.scope !== undefined && params.scope !== null && params.scope !== '' &&
      params.scope !== 'line' && params.scope !== 'segment') {
      pushProjectError(issues, 'POINT_PARAM_INVALID', `${tag} 的 scope 取值不合法：${String(params.scope)}`);
    }
  }

  function validatePointCycles(entries, issues, prefix) {
    const byName = new Map();
    for (const entry of entries) {
      if (entry && typeof entry.name === 'string' && !byName.has(entry.name)) byName.set(entry.name, entry);
    }
    const visiting = new Set();
    const done = new Set();
    const reported = new Set();
    const visit = (name, path) => {
      if (done.has(name)) return;
      if (visiting.has(name)) {
        const cycle = path.concat(name).join(' → ');
        if (!reported.has(cycle)) {
          reported.add(cycle);
          pushProjectError(issues, 'POINT_REF_CYCLE', `${prefix}点依赖出现循环：${cycle}`);
        }
        return;
      }
      const entry = byName.get(name);
      if (!entry) return;
      visiting.add(name);
      const refs = entry.refs || {};
      for (const key of Object.keys(refs)) {
        const ref = refs[key];
        if (typeof ref === 'string' && ref !== name && byName.has(ref)) visit(ref, path.concat(name));
      }
      visiting.delete(name);
      done.add(name);
    };
    for (const name of byName.keys()) visit(name, []);
  }

  /* shape 条件 meta 的消费契约（buildConditionMarks）：
   * - meta 可缺失或为 null（按空对象处理）；
   * - rightAngles: 点名字符串数组（图形顶点）；
   * - equalSides: [点, 点] 二元数组的数组；
   * - parallelPairs: [[点, 点], [点, 点]] 的数组的数组；
   * - 未知扩展字段忽略，保持旧项目/legacy 元数据兼容；
   * - 字段值为 null/undefined 按未设置处理。 */
  function validateConditionMeta(cond, shapePts, pointNames, issues, prefix, label) {
    if (!cond || cond.meta === undefined || cond.meta === null) return;
    if (typeof cond.meta !== 'object' || Array.isArray(cond.meta)) {
      pushProjectError(issues, 'CONDITION_META_INVALID', `${prefix}${label} 的 meta 必须为对象`);
      return;
    }
    const meta = cond.meta;
    const vertices = new Set(Array.isArray(shapePts)
      ? shapePts.filter((pt) => typeof pt === 'string') : []);
    const checkPoint = (value, path) => {
      if (typeof value !== 'string' || !pointNames.has(value)) {
        pushProjectError(issues, 'CONDITION_META_REF_MISSING',
          `${prefix}${label} 的 meta.${path} 引用了不存在的点 ${String(value)}`);
        return;
      }
      if (vertices.size && !vertices.has(value)) {
        pushProjectError(issues, 'CONDITION_META_REF_INVALID',
          `${prefix}${label} 的 meta.${path} 必须是该图形的顶点（收到 ${value}）`);
      }
    };
    if (meta.rightAngles !== undefined && meta.rightAngles !== null) {
      if (!Array.isArray(meta.rightAngles)) {
        pushProjectError(issues, 'CONDITION_META_INVALID',
          `${prefix}${label} 的 meta.rightAngles 必须为点数组`);
      } else {
        meta.rightAngles.forEach((v, i) => checkPoint(v, `rightAngles[${i}]`));
      }
    }
    if (meta.equalSides !== undefined && meta.equalSides !== null) {
      if (!Array.isArray(meta.equalSides)) {
        pushProjectError(issues, 'CONDITION_META_INVALID',
          `${prefix}${label} 的 meta.equalSides 必须为 [点, 点] 数组`);
      } else {
        meta.equalSides.forEach((pair, i) => {
          if (!Array.isArray(pair) || pair.length !== 2) {
            pushProjectError(issues, 'CONDITION_META_INVALID',
              `${prefix}${label} 的 meta.equalSides[${i}] 必须为 [点, 点] 二元数组`);
            return;
          }
          pair.forEach((v, j) => checkPoint(v, `equalSides[${i}][${j}]`));
        });
      }
    }
    if (meta.parallelPairs !== undefined && meta.parallelPairs !== null) {
      if (!Array.isArray(meta.parallelPairs)) {
        pushProjectError(issues, 'CONDITION_META_INVALID',
          `${prefix}${label} 的 meta.parallelPairs 必须为 [[点, 点], [点, 点]] 数组`);
      } else {
        meta.parallelPairs.forEach((item, i) => {
          if (!Array.isArray(item) || item.length !== 2) {
            pushProjectError(issues, 'CONDITION_META_INVALID',
              `${prefix}${label} 的 meta.parallelPairs[${i}] 必须为 [[点, 点], [点, 点]] 二元数组`);
            return;
          }
          item.forEach((pair, j) => {
            if (!Array.isArray(pair) || pair.length !== 2) {
              pushProjectError(issues, 'CONDITION_META_INVALID',
                `${prefix}${label} 的 meta.parallelPairs[${i}][${j}] 必须为 [点, 点] 二元数组`);
              return;
            }
            pair.forEach((v, k) => checkPoint(v, `parallelPairs[${i}][${j}][${k}]`));
          });
        });
      }
    }
  }

  function validateConditionData(cond, pointNames, issues, prefix) {    if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
      pushProjectError(issues, 'INVALID_CONDITION', `${prefix}条件不是有效对象`);
      return;
    }
    const label = cond.id !== undefined && cond.id !== null && cond.id !== ''
      ? `条件 ${String(cond.id)}` : '条件';
    const kind = cond.kind;
    if (typeof kind !== 'string' || !CONDITION_KINDS.has(kind)) {
      pushProjectError(issues, 'INVALID_CONDITION_KIND', `${prefix}${label} 的类型不合法：${String(kind)}`);
      return;
    }
    const refFields = [];
    if (kind === 'length' || kind === 'givenLength' || kind === 'parallel' || kind === 'perpendicular' ||
      kind === 'equalSeg' || kind === 'equalArc') {
      refFields.push('a', 'b');
      if (kind === 'parallel' || kind === 'perpendicular' || kind === 'equalSeg' || kind === 'equalArc') {
        refFields.push('c', 'd');
      }
    } else if (kind === 'angle' || kind === 'givenAngle') {
      refFields.push('a', 'v', 'b');
    } else if (kind === 'rightAngle') {
      refFields.push('v', 'a', 'b');
    }
    const names = {};
    for (const field of refFields) {
      const val = cond[field];
      if (typeof val !== 'string' || !val) {
        pushProjectError(issues, 'CONDITION_REF_MISSING', `${prefix}${label} 缺少点 ${field}`);
      } else if (!pointNames.has(val)) {
        pushProjectError(issues, 'CONDITION_REF_MISSING', `${prefix}${label} 的 ${field} 引用了不存在的点 ${val}`);
      } else {
        names[field] = val;
      }
    }
    if (kind === 'length' || kind === 'givenLength') {
      if (names.a && names.b && names.a === names.b) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 需要两个不同的点`);
      }
      if (typeof cond.value !== 'number' || !Number.isFinite(cond.value) || !(cond.value > 0)) {
        pushProjectError(issues, 'CONDITION_VALUE_INVALID', `${prefix}${label} 的长度必须为大于 0 的有限数值`);
      }
      if (kind === 'givenLength' && cond.t !== undefined && cond.t !== null &&
        (typeof cond.t !== 'number' || !Number.isFinite(cond.t))) {
        pushProjectError(issues, 'CONDITION_VALUE_INVALID', `${prefix}${label} 的位置参数 t 必须为有限数值`);
      }
    } else if (kind === 'angle' || kind === 'givenAngle') {
      if (names.a && names.v && names.b && new Set([names.a, names.v, names.b]).size !== 3) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 需要三个不同的点`);
      }
      if (typeof cond.value !== 'number' || !Number.isFinite(cond.value) ||
        !(cond.value > 0) || !(cond.value < 180)) {
        pushProjectError(issues, 'CONDITION_VALUE_INVALID', `${prefix}${label} 的角度必须在 0° 到 180° 之间`);
      }
    } else if (kind === 'rightAngle') {
      if (names.v && names.a && names.b && new Set([names.v, names.a, names.b]).size !== 3) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 需要三个不同的点`);
      }
    } else if (kind === 'equalSeg') {
      if (names.a && names.b && names.a === names.b) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的第一条线段需要两个不同的点`);
      }
      if (names.c && names.d && names.c === names.d) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的第二条线段需要两个不同的点`);
      }
      if (names.a && names.b && names.c && names.d &&
        [names.a, names.b].sort().join('') === [names.c, names.d].sort().join('')) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 不能比较同一条线段`);
      }
    } else if (kind === 'equalArc') {
      if (names.a && names.b && names.c && names.d &&
        new Set([names.a, names.b, names.c, names.d]).size !== 4) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 需要四个不同的点`);
      }
      if (cond.center !== undefined && cond.center !== null && cond.center !== '') {
        if (typeof cond.center !== 'string' || !pointNames.has(cond.center)) {
          pushProjectError(issues, 'CONDITION_REF_MISSING',
            `${prefix}${label} 的圆心引用了不存在的点 ${String(cond.center)}`);
        }
      }
    } else if (kind === 'parallel' || kind === 'perpendicular') {
      if (names.a && names.b && names.a === names.b) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的第一条线需要两个不同的点`);
      }
      if (names.c && names.d && names.c === names.d) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的第二条线需要两个不同的点`);
      }
    } else if (kind === 'shape') {
      const shapeType = cond.shapeType;
      if (typeof shapeType !== 'string' || !SPECIAL_SHAPE_TYPES.has(shapeType)) {
        pushProjectError(issues, 'CONDITION_SHAPE_INVALID', `${prefix}${label} 的特殊图形类型不合法：${String(shapeType)}`);
      }
      const pts = cond.pts;
      if (!Array.isArray(pts) || pts.length < 3) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 缺少有效的顶点列表`);
      } else {
        if (new Set(pts).size !== pts.length) {
          pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的顶点不能重复`);
        }
        for (const pt of pts) {
          if (typeof pt !== 'string' || !pointNames.has(pt)) {
            pushProjectError(issues, 'CONDITION_REF_MISSING',
              `${prefix}${label} 的顶点引用了不存在的点 ${String(pt)}`);
          }
        }
      }
      validateConditionMeta(cond, pts, pointNames, issues, prefix, label);
    }
    if (cond.points !== undefined && cond.points !== null) {
      if (!Array.isArray(cond.points)) {
        pushProjectError(issues, 'CONDITION_INVALID', `${prefix}${label} 的 points 字段必须为数组`);
      } else {
        for (const pt of cond.points) {
          if (typeof pt !== 'string' || !pointNames.has(pt)) {
            pushProjectError(issues, 'CONDITION_REF_MISSING',
              `${prefix}${label} 的关联点引用了不存在的点 ${String(pt)}`);
          }
        }
      }
    }
  }

  function validateShapeData(shape, pointNames, issues, prefix, seenIds) {
    const id = shape && shape.id;
    const idText = id !== undefined && id !== null && id !== '' ? String(id) : '(空)';
    const label = `${prefix}图形 ${idText}`;
    if (id === undefined || id === null || id === '' || (typeof id !== 'string' && typeof id !== 'number')) {
      pushProjectError(issues, 'INVALID_SHAPE_ID', `${label} 缺少有效 id`);
    } else if (seenIds) {
      if (seenIds.has(String(id))) pushProjectError(issues, 'DUPLICATE_SHAPE_ID', `${label} 的 id 重复`);
      seenIds.add(String(id));
    }
    if (shape && shape.color !== undefined && shape.color !== null && shape.color !== '' &&
      (typeof shape.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(shape.color))) {
      pushProjectError(issues, 'INVALID_COLOR', `${label} 的颜色值不合法：${String(shape.color)}`);
    }
    const type = shape && shape.type;
    if (typeof type !== 'string' || !SHAPE_KINDS.has(type)) {
      pushProjectError(issues, 'INVALID_SHAPE_TYPE', `${label} 的类型不合法：${String(type)}`);
      return;
    }
    const checkPoint = (field) => {
      const val = shape[field];
      if (typeof val !== 'string' || !val) {
        pushProjectError(issues, 'SHAPE_REF_MISSING', `${label} 缺少顶点 ${field}`);
        return null;
      }
      if (!pointNames.has(val)) {
        pushProjectError(issues, 'SHAPE_REF_MISSING', `${label} 的 ${field} 引用了不存在的点 ${val}`);
        return null;
      }
      return val;
    };
    if (type === 'segment' || type === 'line' || type === 'ray') {
      const a = checkPoint('a');
      const b = checkPoint('b');
      if (a && b && a === b) pushProjectError(issues, 'SHAPE_INVALID', `${label} 需要两个不同的点`);
    } else if (type === 'circle') {
      checkPoint('center');
      if (typeof shape.r !== 'number' || !Number.isFinite(shape.r) || !(shape.r > 0)) {
        pushProjectError(issues, 'SHAPE_PARAM_INVALID', `${label} 的半径必须为大于 0 的有限数值`);
      }
    } else if (type === 'polygon') {
      const pts = shape.pts;
      if (!Array.isArray(pts) || pts.length < 3) {
        pushProjectError(issues, 'SHAPE_INVALID', `${label} 至少需要 3 个顶点`);
      } else {
        if (new Set(pts).size !== pts.length) {
          pushProjectError(issues, 'SHAPE_INVALID', `${label} 的顶点不能重复`);
        }
        for (const pt of pts) {
          if (typeof pt !== 'string' || !pointNames.has(pt)) {
            pushProjectError(issues, 'SHAPE_REF_MISSING', `${label} 的顶点引用了不存在的点 ${String(pt)}`);
          }
        }
      }
      const special = shape.shapeType;
      if (special !== undefined && special !== null && special !== '' &&
        special !== 'polygon' && !SPECIAL_SHAPE_TYPES.has(special)) {
        pushProjectError(issues, 'INVALID_SHAPE_TYPE', `${label} 的特殊图形类型不合法：${String(special)}`);
      }
    }
  }

  function validateSnapshot(snapshot) {
    const issues = [];
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照不是有效对象');
      return issues;
    }
    if (!Array.isArray(snapshot.points)) {
      pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照缺少 points 数组');
      return issues;
    }
    const pointNames = new Set();
    const pointEntries = [];
    for (const p of snapshot.points) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) {
        pushProjectError(issues, 'INVALID_POINT', '项目快照中存在无效的点对象');
        continue;
      }
      if (typeof p.name === 'string' && /^[A-Z]$/.test(p.name)) {
        if (pointNames.has(p.name)) {
          pushProjectError(issues, 'DUPLICATE_POINT_NAME', `点名称重复：${p.name}`);
        }
        pointNames.add(p.name);
      }
      const refs = {};
      for (const key of REF_KEYS) {
        if (p[key] !== undefined && p[key] !== null && p[key] !== '') refs[key] = p[key];
      }
      pointEntries.push({ name: p.name, type: p.type, refs, params: p });
    }
    for (const entry of pointEntries) {
      validatePointData(entry, pointNames, issues, '项目快照');
    }
    validatePointCycles(pointEntries, issues, '项目快照');
    const shapes = snapshot.shapes === undefined || snapshot.shapes === null ? [] : snapshot.shapes;
    if (!Array.isArray(shapes)) {
      pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 shapes 必须为数组');
    } else {
      const seenShapeIds = new Set();
      for (const s of shapes) {
        if (!s || typeof s !== 'object' || Array.isArray(s)) {
          pushProjectError(issues, 'INVALID_SHAPE', '项目快照中存在无效的图形对象');
          continue;
        }
        validateShapeData({
          id: s.id,
          type: s.type,
          a: s.a,
          b: s.b,
          center: s.center,
          r: s.r,
          color: s.color,
          pts: s.pts,
          shapeType: s.shapeType
        }, pointNames, issues, '项目快照', seenShapeIds);
      }
    }
    const conditions = snapshot.conditions === undefined || snapshot.conditions === null ? [] : snapshot.conditions;
    if (!Array.isArray(conditions)) {
      pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 conditions 必须为数组');
    } else {
      for (const c of conditions) validateConditionData(c, pointNames, issues, '项目快照');
    }
    if (snapshot.marks !== undefined && snapshot.marks !== null) {
      if (typeof snapshot.marks !== 'object' || Array.isArray(snapshot.marks)) {
        pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 marks 必须为对象');
      } else {
        for (const key of ['lengths', 'angles', 'lengthExact']) {
          const list = snapshot.marks[key];
          if (list === undefined) continue;
          if (!Array.isArray(list)) {
            pushProjectError(issues, 'INVALID_SNAPSHOT', `项目快照的 marks.${key} 必须为数组`);
            continue;
          }
          for (const item of list) {
            if (typeof item !== 'string' || !item.trim()) {
              pushProjectError(issues, 'INVALID_SNAPSHOT', `项目快照的 marks.${key} 条目必须为非空字符串`);
            }
          }
        }
      }
    }
    if (snapshot.extraAngles !== undefined && snapshot.extraAngles !== null) {
      if (!Array.isArray(snapshot.extraAngles)) {
        pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 extraAngles 必须为数组');
      } else {
        snapshot.extraAngles.forEach((entry, index) => {
          if (!Array.isArray(entry) || entry.length !== 2) {
            pushProjectError(issues, 'INVALID_SNAPSHOT',
              `项目快照的 extraAngles[${index}] 必须为 [key, value] 二元数组`);
            return;
          }
          const [key, value] = entry;
          if (typeof key !== 'string' || !key.trim()) {
            pushProjectError(issues, 'INVALID_SNAPSHOT',
              `项目快照的 extraAngles[${index}] 的 key 必须为非空字符串`);
          }
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            pushProjectError(issues, 'INVALID_SNAPSHOT',
              `项目快照的 extraAngles[${index}] 的 value 必须为对象`);
            return;
          }
          for (const field of ['v', 'a', 'b']) {
            if (typeof value[field] !== 'string' || !pointNames.has(value[field])) {
              pushProjectError(issues, 'INVALID_SNAPSHOT',
                `项目快照的 extraAngles[${index}] 的 ${field} 引用了不存在的点 ${String(value[field])}`);
            }
          }
        });
      }
    }
    if (snapshot.view !== undefined && snapshot.view !== null) {
      if (typeof snapshot.view !== 'object' || Array.isArray(snapshot.view)) {
        pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 view 必须为对象');
      } else {
        for (const key of ['cx', 'cy', 'scale']) {
          if (snapshot.view[key] !== undefined &&
            (typeof snapshot.view[key] !== 'number' || !Number.isFinite(snapshot.view[key]))) {
            pushProjectError(issues, 'INVALID_SNAPSHOT', `项目快照的 view.${key} 必须为有限数值`);
          }
        }
        if (Number.isFinite(snapshot.view.scale) && !(snapshot.view.scale > 0)) {
          pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 view.scale 必须大于 0');
        }
      }
    }
    if (snapshot.settings !== undefined && snapshot.settings !== null &&
      (typeof snapshot.settings !== 'object' || Array.isArray(snapshot.settings))) {
      pushProjectError(issues, 'INVALID_SNAPSHOT', '项目快照的 settings 必须为对象');
    }
    for (const key of ['seq', 'condSeq']) {
      if (snapshot[key] !== undefined && snapshot[key] !== null &&
        (typeof snapshot[key] !== 'number' || !Number.isFinite(snapshot[key]) || snapshot[key] < 0)) {
        pushProjectError(issues, 'INVALID_SNAPSHOT', `项目快照的 ${key} 必须为非负有限数值`);
      }
    }
    return issues;
  }

  function snapshotPointProjection(p) {
    if (!p || typeof p !== 'object') return { invalid: true };
    const out = { name: p.name, type: p.type };
    for (const key of REF_KEYS) {
      if (p[key] !== undefined && p[key] !== null && p[key] !== '') out[key] = p[key];
    }
    for (const key of [...PARAM_KEYS, 'side']) {
      if (p[key] !== undefined) out[key] = p[key];
    }
    return out;
  }

  function snapshotShapeProjection(s) {
    if (!s || typeof s !== 'object') return { invalid: true };
    const out = { id: s.id === undefined ? null : String(s.id), type: s.type };
    if (s.type === 'polygon') {
      out.pts = Array.isArray(s.pts) ? s.pts.slice() : [];
      out.shapeType = s.shapeType === undefined ? null : s.shapeType;
    } else if (s.type === 'circle') {
      out.center = s.center;
      out.r = s.r;
      if (s.exactR !== undefined) out.exactR = s.exactR;
    } else {
      out.a = s.a;
      out.b = s.b;
    }
    return out;
  }

  function conditionProjection(c) {
    if (!c || typeof c !== 'object') return { invalid: true };
    const out = { kind: c.kind };
    const kind = c.kind;
    const fields = kind === 'length' || kind === 'givenLength' ? ['a', 'b', 'value', 'exact']
      : kind === 'angle' || kind === 'givenAngle' ? ['a', 'v', 'b', 'value']
        : kind === 'rightAngle' ? ['v', 'a', 'b']
          : kind === 'equalSeg' ? ['a', 'b', 'c', 'd']
            : kind === 'equalArc' ? ['a', 'b', 'c', 'd', 'center']
              : kind === 'parallel' || kind === 'perpendicular' ? ['a', 'b', 'c', 'd']
                : kind === 'shape' ? ['shapeType', 'pts']
                  : [];
    for (const key of fields) {
      if (c[key] !== undefined && c[key] !== null) {
        out[key] = Array.isArray(c[key]) ? c[key].slice() : c[key];
      }
    }
    return out;
  }

  function documentPointEntryForProjection(o) {
    const refs = {};
    const rawRefs = o && o.refs && typeof o.refs === 'object' ? o.refs : {};
    for (const key of REF_KEYS) {
      const raw = rawRefs[key];
      if (typeof raw === 'string' && raw.startsWith('p:')) refs[key] = raw.slice(2);
    }
    return {
      name: o && o.name,
      type: o && (o.pointType === undefined || o.pointType === null || o.pointType === '' ? 'fixed' : o.pointType),
      refs,
      params: o && o.params && typeof o.params === 'object' ? o.params : {},
      color: o && o.color
    };
  }

  function documentShapeEntryForProjection(o) {
    const rawRefs = o && o.refs && typeof o.refs === 'object' ? o.refs : {};
    const params = o && o.params && typeof o.params === 'object' ? o.params : {};
    const rawType = o && o.shapeType;
    const refNameOf = (v) => (typeof v === 'string' && v.startsWith('p:') ? v.slice(2) : v);
    if (rawType === 'circle') {
      return {
        id: o && o.id !== undefined && o.id !== null ? String(o.id).replace(/^s:/, '') : null,
        type: 'circle', center: refNameOf(rawRefs.center), r: params.radius, exactR: params.exactRadius
      };
    }
    if (rawType === 'polygon' || SPECIAL_SHAPE_TYPES.has(rawType)) {
      return {
        id: o && o.id !== undefined && o.id !== null ? String(o.id).replace(/^s:/, '') : null,
        type: 'polygon',
        pts: Array.isArray(rawRefs.points) ? rawRefs.points.map(refNameOf) : [],
        shapeType: rawType === 'polygon' ? (params.special === undefined ? null : params.special) : rawType
      };
    }
    return {
      id: o && o.id !== undefined && o.id !== null ? String(o.id).replace(/^s:/, '') : null,
      type: rawType,
      a: refNameOf(rawRefs.a),
      b: refNameOf(rawRefs.b)
    };
  }

  function documentConditionEntryForProjection(c) {
    const refs = Array.isArray(c && c.refs) ? c.refs.map((r) => (typeof r === 'string' ? r.replace(/^p:/, '') : r)) : [];
    if (!c || typeof c.type !== 'string') return c || {};
    const out = {};
    switch (c.type) {
      case 'distance':
        return { kind: 'length', a: refs[0], b: refs[1], value: c.value, exact: c.exact };
      case 'given-distance':
        return { kind: 'givenLength', a: refs[0], b: refs[1], value: c.value, exact: c.exact };
      case 'angle':
        return { kind: 'angle', a: refs[0], v: refs[1], b: refs[2], value: c.value };
      case 'given-angle':
        return { kind: 'givenAngle', a: refs[0], v: refs[1], b: refs[2], value: c.value };
      case 'right-angle':
        return { kind: 'rightAngle', v: refs[0], a: refs[1], b: refs[2] };
      case 'equal-length':
        return { kind: 'equalSeg', a: refs[0], b: refs[1], c: refs[2], d: refs[3] };
      case 'equal-arc':
        return { kind: 'equalArc', a: refs[0], b: refs[1], c: refs[2], d: refs[3], center: typeof c.center === 'string' ? c.center.replace(/^p:/, '') : c.center };
      case 'parallel':
      case 'perpendicular':
        return { kind: c.type, a: refs[0], b: refs[1], c: refs[2], d: refs[3] };
      case 'shape':
        return { kind: 'shape', shapeType: c.shape || c.shapeType, pts: refs };
      default:
        return Object.assign(out, { kind: c.type, refs });
    }
  }

  function canonicalProjectJson(value) {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    const type = typeof value;
    if (type === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    if (type === 'string' || type === 'boolean') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalProjectJson).join(',') + ']';
    if (type === 'object') {
      return '{' + Object.keys(value).sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonicalProjectJson(value[k])).join(',') + '}';
    }
    return JSON.stringify(String(value));
  }

  /* 比较 GeometryDocument 与 snapshot 的核心几何模型（点/图形/条件）是否一致，
   * 防止载入时静默丢弃任意一侧；不比较 UI 标记等非几何字段。 */
  function compareDocumentSnapshot(doc, snapshot) {
    const issues = [];
    if (!doc || !snapshot) {
      pushProjectError(issues, 'PROJECT_MISMATCH', '项目文件 document 与 snapshot 不一致：缺少可比对内容');
      return issues;
    }
    const snapPointMap = new Map();
    for (const p of (Array.isArray(snapshot.points) ? snapshot.points : [])) {
      if (p && typeof p.name === 'string') snapPointMap.set(p.name, snapshotPointProjection(p));
    }
    const docPointMap = new Map();
    for (const o of (Array.isArray(doc.objects) ? doc.objects : [])) {
      if (!o || o.kind !== 'point') continue;
      const entry = documentPointEntryForProjection(o);
      if (typeof entry.name === 'string') {
        const out = { name: entry.name, type: entry.type };
        for (const key of REF_KEYS) {
          if (entry.refs[key] !== undefined) out[key] = entry.refs[key];
        }
        for (const key of [...PARAM_KEYS, 'side']) {
          if (entry.params[key] !== undefined) out[key] = entry.params[key];
        }
        docPointMap.set(entry.name, out);
      }
    }
    const pointMatch = docPointMap.size === snapPointMap.size &&
      [...docPointMap.keys()].every((name) => snapPointMap.has(name) &&
        canonicalProjectJson(docPointMap.get(name)) === canonicalProjectJson(snapPointMap.get(name)));
    if (!pointMatch) {
      pushProjectError(issues, 'PROJECT_MISMATCH', '项目文件 document 与 snapshot 不一致：点定义不同');
    }
    const docShapes = (Array.isArray(doc.objects) ? doc.objects : [])
      .filter((o) => o && o.kind === 'shape').map(documentShapeEntryForProjection)
      .map((s) => ({ id: s.id, type: s.type, a: s.a, b: s.b, center: s.center, r: s.r, exactR: s.exactR, pts: s.pts, shapeType: s.shapeType }))
      .map(canonicalProjectJson).sort();
    const snapShapes = (Array.isArray(snapshot.shapes) ? snapshot.shapes : [])
      .map(snapshotShapeProjection)
      .map((s) => ({ id: s.id, type: s.type, a: s.a, b: s.b, center: s.center, r: s.r, exactR: s.exactR, pts: s.pts, shapeType: s.shapeType }))
      .map(canonicalProjectJson).sort();
    if (canonicalProjectJson(docShapes) !== canonicalProjectJson(snapShapes)) {
      pushProjectError(issues, 'PROJECT_MISMATCH', '项目文件 document 与 snapshot 不一致：图形不同');
    }
    const docConds = (Array.isArray(doc.constraints) ? doc.constraints : [])
      .map(documentConditionEntryForProjection).map(conditionProjection)
      .map(canonicalProjectJson).sort();
    const snapConds = (Array.isArray(snapshot.conditions) ? snapshot.conditions : [])
      .map(conditionProjection).map(canonicalProjectJson).sort();
    if (canonicalProjectJson(docConds) !== canonicalProjectJson(snapConds)) {
      pushProjectError(issues, 'PROJECT_MISMATCH', '项目文件 document 与 snapshot 不一致：条件不同');
    }
    return issues;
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
    const pointEntries = [];
    const seenShapeIds = new Set();
    for (const o of doc.objects || []) {
      if (!o || typeof o !== 'object' || Array.isArray(o)) {
        pushProjectError(issues, 'INVALID_OBJECT', '项目文件存在无效对象');
        continue;
      }
      if (o.kind === 'point') {
        const rawRefs = o.refs && typeof o.refs === 'object' ? o.refs : {};
        for (const key of REF_KEYS) {
          const raw = rawRefs[key];
          if (raw !== undefined && raw !== null && raw !== '') {
            if (typeof raw !== 'string' || !raw.startsWith('p:')) {
              pushProjectError(issues, 'POINT_REF_INVALID', `点 ${o.name || o.id} 的引用 ${key} 格式不合法`);
            }
          }
        }
        const entry = documentPointEntryForProjection(o);
        entry.allowDefaultType = true;
        pointEntries.push(entry);
        validatePointData(entry, pointNames, issues, '');
      } else if (o.kind === 'shape') {
        const rawRefs = o.refs && typeof o.refs === 'object' ? o.refs : {};
        const params = o.params && typeof o.params === 'object' ? o.params : {};
        const rawType = o.shapeType;
        const refNameOf = (v) => (typeof v === 'string' && v.startsWith('p:') ? v.slice(2) : v);
        const normalized = {
          id: o.id,
          type: rawType,
          a: refNameOf(rawRefs.a),
          b: refNameOf(rawRefs.b),
          center: refNameOf(rawRefs.center),
          r: params.radius,
          exactR: params.exactRadius,
          color: o.color,
          pts: Array.isArray(rawRefs.points) ? rawRefs.points.map(refNameOf) : undefined,
          shapeType: rawType
        };
        if (rawType === 'polygon' || SPECIAL_SHAPE_TYPES.has(rawType)) {
          normalized.type = 'polygon';
          normalized.shapeType = rawType === 'polygon' ? (params.special === undefined ? null : params.special) : rawType;
        }
        validateShapeData(normalized, pointNames, issues, '', seenShapeIds);
      } else {
        pushProjectError(issues, 'INVALID_OBJECT_KIND', `未知对象类型：${String(o.kind)}`);
      }
    }
    validatePointCycles(pointEntries, issues, '');
    const VALID_CONSTRAINT_TYPES = new Set([
      'distance', 'given-distance', 'angle', 'given-angle', 'right-angle',
      'equal-length', 'equal-arc', 'parallel', 'perpendicular', 'shape'
    ]);
    for (const c of doc.constraints || []) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        pushProjectError(issues, 'INVALID_CONSTRAINT', '项目文件存在无效约束对象');
        continue;
      }
      if (typeof c.type !== 'string' || !VALID_CONSTRAINT_TYPES.has(c.type)) {
        pushProjectError(issues, 'INVALID_CONSTRAINT_TYPE', `约束 ${c.id || ''} 的类型不合法：${String(c.type)}`);
        continue;
      }
      validateConditionData(documentConditionEntryForProjection(c), pointNames, issues, '约束校验：');
    }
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
    validateSnapshot,
    compareDocumentSnapshot,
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
