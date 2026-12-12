/* NL2Geometry 讲义导出：把 GeometryDocument 转成可离线打开的 HTML 讲义 */
(function (root, factory) {
  let solver = root.GeoSolver || null;
  if (!solver && typeof require === 'function') {
    try { solver = require('../core/geometry-solver.js'); } catch (err) { solver = null; }
  }
  const api = factory(solver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoHandout = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoSolver) {
  'use strict';

  const SPECIAL_SHAPES = {
    rightTriangle: '直角三角形',
    isoscelesTriangle: '等腰三角形',
    isoscelesRightTriangle: '等腰直角三角形',
    equilateralTriangle: '等边三角形',
    rectangle: '长方形',
    square: '正方形',
    parallelogram: '平行四边形',
    rhombus: '菱形',
    trapezoid: '梯形',
    rightTrapezoid: '直角梯形',
    isoscelesTrapezoid: '等腰梯形'
  };

  const SPECIAL_VERTEX = {
    thales: '直角三角形',
    isoPt: '等腰三角形',
    isoRightC: '等腰直角三角形',
    equiPt: '等边三角形',
    rectD: '长方形',
    rectC: '长方形',
    squareD: '正方形',
    squareC: '正方形',
    paraC: '平行四边形',
    rhombusD: '菱形',
    rhombusC: '菱形',
    trapC: '梯形',
    rtrapD: '直角梯形',
    rtrapC: '直角梯形',
    isoTrapD: '等腰梯形',
    isoTrapC: '等腰梯形'
  };

  const escapeHtml = (value) => String(value === null || value === undefined ? '' : value)
    .replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

  function fmt(n) {
    if (!Number.isFinite(n)) return '—';
    const rounded = Math.round(n * 1e6) / 1e6;
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  function refName(id) {
    return id ? String(id).replace(/^p:/, '') : '?';
  }

  function refNames(refs, keys) {
    return keys.map((key) => refName(refs ? refs[key] : null));
  }

  function valueText(value, exact) {
    if (exact !== null && exact !== undefined && exact !== '') return String(exact);
    return fmt(value);
  }

  function angleText(rad) {
    if (!Number.isFinite(rad)) return '—';
    return fmt(rad * 180 / Math.PI);
  }

  function describePoint(obj) {
    const name = obj.name;
    const refs = obj.refs || {};
    const params = obj.params || {};
    const type = obj.pointType;
    if (type === 'fixed') {
      const x = valueText(params.x, params.exactX);
      const y = valueText(params.y, params.exactY);
      return `取定点 ${name}(${x}, ${y})`;
    }
    if (type === 'free') return `取自由动点 ${name}（可用鼠标拖动）`;
    if (type === 'onSeg') return `在线段 ${refNames(refs, ['a', 'b']).join('')} 上取动点 ${name}`;
    if (type === 'onLine') return `在直线 ${refNames(refs, ['a', 'b']).join('')} 上取动点 ${name}`;
    if (type === 'onRay') return `在射线 ${refNames(refs, ['a', 'b']).join('')} 上取动点 ${name}`;
    if (type === 'onCircle') return `在圆 ${refName(refs.center)} 上取动点 ${name}`;
    if (type === 'mid') return `作线段 ${refNames(refs, ['a', 'b']).join('')} 的中点 ${name}`;
    if (type === 'inter') {
      return `作直线 ${refNames(refs, ['a', 'b']).join('')} 与 ${refNames(refs, ['c', 'd']).join('')} 的交点 ${name}`;
    }
    if (type === 'foot') {
      return `过点 ${refName(refs.from)} 作 ${refNames(refs, ['a', 'b']).join('')} 的垂线，垂足为 ${name}`;
    }
    if (type === 'bisectorPt') {
      const angle = `∠${refName(refs.a)}${refName(refs.v)}${refName(refs.b)}`;
      const distance = Number.isFinite(params.distance) ? `，距顶点 ${fmt(params.distance)}` : '';
      return `作 ${angle} 的角平分线，在平分线上取点 ${name}${distance}`;
    }
    if (type === 'dist') {
      return `以 ${refName(refs.center)} 为圆心、${fmt(params.radius)} 为半径作圆，在圆上取点 ${name}`;
    }
    if (type === 'anglePt') {
      const vertex = refName(refs.v);
      const side = refName(refs.p);
      return `作点 ${name}，使 ∠${side}${vertex}${name} = ${angleText(params.angle)}°`;
    }
    if (type === 'equalSegPt') {
      return `作点 ${name}，使 ${refNames(refs, ['a', 'b']).join('')} = ${refName(refs.c)}${name}`;
    }
    if (type === 'equalArcPt') {
      return `在圆 ${refName(refs.center)} 上取点 ${name}，使弧 ${refNames(refs, ['a', 'b']).join('')} = 弧 ${refName(refs.c)}${name}`;
    }
    if (SPECIAL_VERTEX[type]) {
      return `确定${SPECIAL_VERTEX[type]}的顶点 ${name}`;
    }
    return `确定点 ${name}`;
  }

  function describeShape(obj) {
    const refs = obj.refs || {};
    const params = obj.params || {};
    if (obj.shapeType === 'polygon') {
      if (params.special && SPECIAL_SHAPES[params.special]) {
        return `作${SPECIAL_SHAPES[params.special]} ${obj.name}`;
      }
      const pts = (refs.points || []).map(refName);
      if (pts.length === 3) return `连接 ${pts[0]}、${pts[1]}、${pts[2]}，得到三角形 ${obj.name}`;
      return `依次连接 ${pts.join('、')}，得到多边形 ${obj.name}`;
    }
    if (obj.shapeType === 'circle') {
      const radius = valueText(params.radius, params.exactRadius);
      return `以 ${refName(refs.center)} 为圆心、${radius} 为半径作圆`;
    }
    const a = refName(refs.a);
    const b = refName(refs.b);
    if (obj.shapeType === 'segment') return `连接 ${a}、${b}，得到线段 ${a}${b}`;
    if (obj.shapeType === 'line') return `过 ${a}、${b} 作直线 ${a}${b}`;
    if (obj.shapeType === 'ray') return `以 ${a} 为端点，作经过 ${b} 的射线 ${a}${b}`;
    return `构造图形 ${obj.name || ''}`.trim();
  }

  function describeConstraint(c) {
    const refs = (c.refs || []).map(refName);
    if (c.type === 'distance' || c.type === 'given-distance') {
      return `使 ${refs[0]}${refs[1]} = ${valueText(c.value, c.exact)}`;
    }
    if (c.type === 'angle' || c.type === 'given-angle') {
      return `使 ∠${refs[0]}${refs[1]}${refs[2]} = ${fmt(c.value)}°`;
    }
    if (c.type === 'right-angle') {
      return `使 ∠${refs[1]}${refs[0]}${refs[2]} = 90°`;
    }
    if (c.type === 'equal-length') return `使 ${refs[0]}${refs[1]} = ${refs[2]}${refs[3]}`;
    if (c.type === 'equal-arc') return `使弧 ${refs[0]}${refs[1]} = 弧 ${refs[2]}${refs[3]}`;
    if (c.type === 'parallel') return `使 ${refs[0]}${refs[1]} ∥ ${refs[2]}${refs[3]}`;
    if (c.type === 'perpendicular') return `使 ${refs[0]}${refs[1]} ⊥ ${refs[2]}${refs[3]}`;
    if (c.type === 'shape') {
      return `使 ${refs.join('')} 为${SPECIAL_SHAPES[c.shape] || '特殊图形'}`;
    }
    return c.label || '保持几何条件';
  }

  function objectPriority(obj) {
    if (obj.kind === 'shape') return 2;
    if (obj.kind === 'point') {
      if (obj.pointType === 'fixed' || obj.pointType === 'free') return 0;
      if (SPECIAL_VERTEX[obj.pointType]) return 1;
      return 3;
    }
    return 4;
  }

  function objectRefs(obj) {
    const refs = [];
    const collect = (value) => {
      if (Array.isArray(value)) value.forEach((v) => refs.push(refName(v)));
      else if (value) refs.push(refName(value));
    };
    if (obj.kind === 'point' || obj.kind === 'shape') {
      Object.keys(obj.refs || {}).forEach((key) => collect(obj.refs[key]));
    }
    return [...new Set(refs)];
  }

  /* 依赖排序：基础点 → 特殊图形顶点 → 图形 → 派生点（交点、中点等） */
  function orderObjects(doc) {
    const objects = (doc && doc.objects) || [];
    const byName = new Map();
    objects.forEach((obj, i) => {
      if (obj.kind === 'point') byName.set(obj.name, i);
    });
    const remaining = new Set(objects.map((_, i) => i));
    const placed = new Set();
    const ordered = [];
    while (remaining.size) {
      let best = -1;
      for (const i of remaining) {
        const ready = objectRefs(objects[i]).every((name) =>
          !byName.has(name) || placed.has(byName.get(name)));
        if (!ready) continue;
        if (best === -1) {
          best = i;
          continue;
        }
        const priority = objectPriority(objects[i]);
        const bestPriority = objectPriority(objects[best]);
        if (priority < bestPriority || (priority === bestPriority && i < best)) best = i;
      }
      if (best === -1) {
        remaining.forEach((i) => ordered.push(objects[i]));
        break;
      }
      ordered.push(objects[best]);
      placed.add(best);
      remaining.delete(best);
    }
    return ordered;
  }

  function planSteps(doc) {
    return orderObjects(doc)
      .filter((obj) => obj.kind === 'point' || obj.kind === 'shape')
      .map((obj) => ({
        text: obj.kind === 'point' ? describePoint(obj) : describeShape(obj),
        kind: obj.kind,
        id: obj.id || null,
        name: obj.name || null,
        pointType: obj.pointType || null,
        shapeType: obj.shapeType || null
      }));
  }

  function describeSteps(doc) {
    return planSteps(doc).map((step) => step.text);
  }

  function describeConstraints(doc) {
    return ((doc && doc.constraints) || []).map(describeConstraint);
  }

  const FIGURE_STYLE = [
    '#stage text, #geo-live text { paint-order: stroke; stroke: #fdfdfc; stroke-width: 3px; stroke-linejoin: round;',
    '  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }',
    '#stage .pt-name, #geo-live .pt-name { font-size: 13px; font-weight: 700; }',
    '#stage .pt-coord, #geo-live .pt-coord { font-size: 11.5px; font-weight: 500; fill: #6b7788; }',
    '#stage .measure, #geo-live .measure { font-size: 11.5px; font-weight: 600; }',
    '#stage .cond-measure, #geo-live .cond-measure { font-size: 11.5px; font-weight: 600; }',
    '#stage .angle-measure, #geo-live .angle-measure { font-size: 11.5px; font-weight: 600; fill: #111111; }',
    '#stage .axis-label, #geo-live .axis-label { font-size: 10.5px; fill: #94a3b8; stroke-width: 2.5px; }',
    '#stage .snap-hint { display: none; }'
  ].join('\n');

  function buildLiveFigure(snapshot, solverSource) {
    const data = JSON.stringify({
      points: (snapshot && snapshot.points) || [],
      shapes: (snapshot && snapshot.shapes) || [],
      conditions: (snapshot && snapshot.conditions) || [],
      extraAngles: (snapshot && snapshot.extraAngles) || [],
      marks: (snapshot && snapshot.marks) || {},
      settings: (snapshot && snapshot.settings) || {}
    }).replace(/</g, '\\u003c');
    const script = `
(function () {
  'use strict';
  var DATA = ${data};
  var W = 860, H = 520;
  var svg = document.getElementById('geo-live');
  if (!svg) return;
  var reset = document.getElementById('geo-reset');
  var zoomIn = document.getElementById('geo-zoom-in');
  var zoomOut = document.getElementById('geo-zoom-out');
  var fit = document.getElementById('geo-fit');
  var lengthBtn = document.getElementById('geo-lengths');
  var angleBtn = document.getElementById('geo-angles');
  var core = {
    dist: function (a, b) { return Math.hypot(b.x - a.x, b.y - a.y); },
    midpoint: function (a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; },
    footOfPerpendicular: function (p, a, b) {
      var dx = b.x - a.x, dy = b.y - a.y;
      var l2 = dx * dx + dy * dy;
      if (l2 < 1e-12) return { x: a.x, y: a.y };
      var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
      return { x: a.x + dx * t, y: a.y + dy * t };
    },
    angleBisector: function (v, a, b) {
      var la = Math.hypot(a.x - v.x, a.y - v.y);
      var lb = Math.hypot(b.x - v.x, b.y - v.y);
      if (la < 1e-9 || lb < 1e-9) return null;
      var ux = (a.x - v.x) / la, uy = (a.y - v.y) / la;
      var vx = (b.x - v.x) / lb, vy = (b.y - v.y) / lb;
      var dx = ux + vx, dy = uy + vy;
      var len = Math.hypot(dx, dy);
      if (len < 1e-9) return null;
      return { direction: { x: dx / len, y: dy / len } };
    },
    lineIntersection: function (a, b, c, d) {
      var rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
      var denom = rx * sy - ry * sx;
      if (Math.abs(denom) <= 1e-9) return { ok: false };
      var t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
      return { ok: true, point: { x: a.x + t * rx, y: a.y + t * ry } };
    }
  };
  var solve = ${String(solverSource || '')};
  var INTERACTIVE = ['free', 'onSeg', 'onLine', 'onRay', 'onCircle', 'dist', 'anglePt', 'equalSegPt', 'thales', 'isoPt', 'rectD', 'rhombusD'];
  var state = {
    points: DATA.points.map(function (p) { return Object.assign({}, p); }),
    shapes: (DATA.shapes || []).map(function (s) { return Object.assign({}, s); }),
    settings: DATA.settings || {}
  };
  var initial = JSON.stringify(state.points);
  var manualLengths = {};
  var manualAngles = {};
  ((DATA.marks && DATA.marks.lengths) || []).forEach(function (key) { manualLengths[key] = true; });
  ((DATA.marks && DATA.marks.angles) || []).forEach(function (key) { manualAngles[key] = true; });
  var showLengths = false;
  var showAngles = false;
  var view = null;
  var drag = null;
  var pan = null;

  function clamp(value, lo, hi) { return Math.min(hi, Math.max(lo, value)); }
  function solvePositions() {
    var map = new Map();
    state.points.forEach(function (p) { map.set(p.name, p); });
    return solve(map, core);
  }
  function num(n) {
    if (!isFinite(n)) return '0';
    var r = Math.round(n * 100) / 100;
    return String(Object.is(r, -0) ? 0 : r);
  }
  function esc(value) {
    return String(value).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function prepareView(pos) {
    var vals = [];
    pos.forEach(function (v) { if (v) vals.push(v); });
    if (!vals.length) { view = { cx: 0, cy: 0, scale: 70 }; return; }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    vals.forEach(function (v) {
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    });
    var spanX = Math.max(maxX - minX, 1);
    var spanY = Math.max(maxY - minY, 1);
    var scale = Math.min((W - 120) / spanX, (H - 100) / spanY);
    if (!isFinite(scale) || scale <= 0) scale = 60;
    view = { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, scale: scale * 0.9 };
  }
  function sx(x) { return W / 2 + (x - view.cx) * view.scale; }
  function sy(y) { return H / 2 - (y - view.cy) * view.scale; }
  function mathX(px) { return view.cx + (px - W / 2) / view.scale; }
  function mathY(py) { return view.cy - (py - H / 2) / view.scale; }
  function gridStep() {
    var candidates = [0.25, 0.5, 1, 2, 5, 10, 20, 50];
    for (var i = 0; i < candidates.length; i++) {
      var px = candidates[i] * view.scale;
      if (px >= 34 && px <= 90) return candidates[i];
    }
    return 50;
  }
  function drawGrid(parts) {
    var xMin = mathX(0), xMax = mathX(W), yMin = mathY(H), yMax = mathY(0);
    var step = gridStep();
    if (state.settings.grid !== false) {
      for (var x = Math.ceil(xMin / step) * step; x <= xMax + 1e-9; x += step) {
        parts.push('<line x1="' + sx(x) + '" y1="0" x2="' + sx(x) + '" y2="' + H + '" stroke="#eef2f7" stroke-width="1"/>');
      }
      for (var y = Math.ceil(yMin / step) * step; y <= yMax + 1e-9; y += step) {
        parts.push('<line x1="0" y1="' + sy(y) + '" x2="' + W + '" y2="' + sy(y) + '" stroke="#eef2f7" stroke-width="1"/>');
      }
    }
    if (state.settings.axes !== false) {
      if (0 >= yMin && 0 <= yMax) {
        parts.push('<line x1="0" y1="' + sy(0) + '" x2="' + W + '" y2="' + sy(0) + '" stroke="#cbd5e1" stroke-width="1"/>');
        parts.push('<text x="' + (W - 10) + '" y="' + (sy(0) - 7) + '" text-anchor="end" class="axis-label">x</text>');
      }
      if (0 >= xMin && 0 <= xMax) {
        parts.push('<line x1="' + sx(0) + '" y1="0" x2="' + sx(0) + '" y2="' + H + '" stroke="#cbd5e1" stroke-width="1"/>');
        parts.push('<text x="' + (sx(0) + 8) + '" y="14" class="axis-label">y</text>');
      }
    }
  }
  function drawShapes(parts, pos) {
    state.shapes.forEach(function (s) {
      var color = s.color || '#111111';
      if (s.type === 'polygon') {
        var pts = (s.pts || []).map(function (n) { return pos.get(n); });
        if (pts.length < 3 || pts.some(function (p) { return !p; })) return;
        var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + sx(p.x) + ' ' + sy(p.y); }).join(' ') + ' Z';
        parts.push('<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>');
      } else if (s.type === 'circle') {
        var c = pos.get(s.center);
        if (!c) return;
        parts.push('<circle cx="' + sx(c.x) + '" cy="' + sy(c.y) + '" r="' + (s.r * view.scale) + '" fill="none" stroke="' + color + '" stroke-width="1.9"/>');
      } else {
        var A = pos.get(s.a), B = pos.get(s.b);
        if (!A || !B) return;
        var dx = B.x - A.x, dy = B.y - A.y;
        var len = Math.hypot(dx, dy);
        if (len < 1e-9) return;
        var ux = dx / len, uy = dy / len;
        var ext = (W + H) / view.scale * 2;
        var x1 = A.x, y1 = A.y, x2 = B.x, y2 = B.y;
        if (s.type === 'line') {
          x1 = A.x - ux * ext; y1 = A.y - uy * ext;
          x2 = B.x + ux * ext; y2 = B.y + uy * ext;
        } else if (s.type === 'ray') {
          x2 = B.x + ux * ext; y2 = B.y + uy * ext;
        }
        parts.push('<line x1="' + sx(x1) + '" y1="' + sy(y1) + '" x2="' + sx(x2) + '" y2="' + sy(y2) + '" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round"/>');
      }
    });
  }
  function lengthKey(a, b) { return [a, b].sort().join('|'); }
  function angleKey(v, a, b) { return v + ':' + [a, b].sort().join('-'); }
  function buildEdges(pos) {
    var map = {};
    function add(a, b) {
      if (!a || !b || a === b) return;
      var A = pos.get(a), B = pos.get(b);
      if (!A || !B) return;
      var key = lengthKey(a, b);
      if (map[key]) return;
      map[key] = { a: a, b: b, key: key, A: A, B: B, color: '#334155' };
    }
    state.shapes.forEach(function (s) {
      if (s.type === 'segment') add(s.a, s.b);
      else if (s.type === 'polygon') {
        for (var i = 0; i < s.pts.length; i++) add(s.pts[i], s.pts[(i + 1) % s.pts.length]);
      }
    });
    DATA.conditions.forEach(function (c) {
      if (c.kind === 'length' || c.kind === 'givenLength') add(c.a, c.b);
    });
    var list = [];
    Object.keys(map).forEach(function (key) { list.push(map[key]); });
    return list;
  }
  function lengthCondition(a, b) {
    var key = lengthKey(a, b);
    var found = null;
    DATA.conditions.forEach(function (c) {
      if ((c.kind === 'length' || c.kind === 'givenLength') && lengthKey(c.a, c.b) === key) found = c;
    });
    return found;
  }
  function buildAngleCandidates(pos) {
    var adj = {};
    function addRay(v, other) {
      if (!v || !other || v === other) return;
      var V = pos.get(v), O = pos.get(other);
      if (!V || !O) return;
      var ang = Math.atan2(sy(O.y) - sy(V.y), sx(O.x) - sx(V.x));
      var list = adj[v] || (adj[v] = []);
      var exists = list.some(function (d) { return Math.abs(normalizeAngle(d.ang - ang)) < 0.0008; });
      if (!exists) list.push({ ang: ang, other: other });
    }
    state.shapes.forEach(function (s) {
      if (s.type === 'segment') {
        addRay(s.a, s.b);
        addRay(s.b, s.a);
      } else if (s.type === 'polygon') {
        var n = s.pts.length;
        for (var i = 0; i < n; i++) {
          addRay(s.pts[i], s.pts[(i + 1) % n]);
          addRay(s.pts[(i + 1) % n], s.pts[i]);
        }
      }
    });
    var out = [];
    var seenGeom = {};
    function geometryKey(v, V, A, B) {
      var a1 = Math.atan2(A.y - V.y, A.x - V.x);
      var a2 = Math.atan2(B.y - V.y, B.x - V.x);
      if (a1 < 0) a1 += Math.PI * 2;
      if (a2 < 0) a2 += Math.PI * 2;
      if (a1 > a2) {
        var swap = a1;
        a1 = a2;
        a2 = swap;
      }
      return v + ':' + Math.round(a1 * 1000) + ':' + Math.round(a2 * 1000);
    }
    function addCandidate(v, a, b, isCondition) {
      if (!v || !a || !b || a === b) return;
      var V = pos.get(v), A = pos.get(a), B = pos.get(b);
      if (!V || !A || !B) return;
      var deg = angleDeg(A, V, B);
      if (deg < 1.5 || deg > 178.5) return;
      var geom = geometryKey(v, V, A, B);
      if (seenGeom[geom]) {
        if (isCondition) seenGeom[geom].conditioned = true;
        return;
      }
      var cand = {
        key: angleKey(v, a, b),
        v: v, a: a, b: b, V: V, A: A, B: B, deg: deg,
        conditioned: !!isCondition
      };
      seenGeom[geom] = cand;
      out.push(cand);
    }
    Object.keys(adj).forEach(function (v) {
      var dirs = adj[v];
      for (var i = 0; i < dirs.length; i++) {
        for (var j = i + 1; j < dirs.length; j++) {
          addCandidate(v, dirs[i].other, dirs[j].other, false);
        }
      }
    });
    (DATA.extraAngles || []).forEach(function (entry) {
      if (entry && entry[1]) addCandidate(entry[1].v, entry[1].a, entry[1].b, false);
    });
    DATA.conditions.forEach(function (c) {
      if (c.kind === 'angle' || c.kind === 'givenAngle' || c.kind === 'rightAngle') {
        addCandidate(c.v, c.a, c.b, true);
      }
    });
    out.sort(function (p, q) { return p.key.localeCompare(q.key); });
    return out;
  }
  function angleDeg(A, V, B) {
    var a1 = Math.atan2(A.y - V.y, A.x - V.x);
    var a2 = Math.atan2(B.y - V.y, B.x - V.x);
    var d = Math.abs(a1 - a2) * 180 / Math.PI;
    return d > 180 ? 360 - d : d;
  }
  function normalizeAngle(a) {
    while (a <= -Math.PI) a += Math.PI * 2;
    while (a > Math.PI) a -= Math.PI * 2;
    return a;
  }
  function drawLengths(parts, pos) {
    buildEdges(pos).forEach(function (edge) {
      var key = edge.key;
      var cond = lengthCondition(edge.a, edge.b);
      if (!showLengths && !manualLengths[key] && !cond) return;
      var actual = core.dist(edge.A, edge.B);
      var text;
      if (cond) {
        var exact = cond.exact || num(cond.value);
        text = edge.a + edge.b + ' = ' + exact;
        if (/[√π]/.test(String(exact))) text += ' ≈ ' + num(actual);
      } else {
        text = edge.a + edge.b + ' = ' + num(actual);
      }
      var ax = sx(edge.A.x), ay = sy(edge.A.y);
      var bx = sx(edge.B.x), by = sy(edge.B.y);
      var mx = (ax + bx) / 2, my = (ay + by) / 2;
      var nx = -(by - ay), ny = bx - ax;
      var len = Math.hypot(nx, ny) || 1;
      var off = 16;
      var lx = clamp(mx + nx / len * off, 34, W - 34);
      var ly = clamp(my + ny / len * off, 16, H - 16);
      parts.push('<text x="' + lx + '" y="' + ly + '" text-anchor="middle" dominant-baseline="middle" class="measure" fill="#334155">' + esc(text) + '</text>');
    });
  }
  function drawAngles(parts, pos) {
    var vertexUse = {};
    buildAngleCandidates(pos).forEach(function (c) {
      if (!showAngles && !manualAngles[c.key] && !c.conditioned) return;
      var use = vertexUse[c.v] || 0;
      vertexUse[c.v] = use + 1;
      var Vx = sx(c.V.x), Vy = sy(c.V.y);
      var a1 = Math.atan2(sy(c.A.y) - Vy, sx(c.A.x) - Vx);
      var a2 = Math.atan2(sy(c.B.y) - Vy, sx(c.B.x) - Vx);
      var delta = normalizeAngle(a2 - a1);
      if (delta < 0) {
        var swap = a1;
        a1 = a2;
        a2 = swap;
        delta = -delta;
      }
      var r = 24 + (use % 3) * 12;
      var x1 = Vx + Math.cos(a1) * r, y1 = Vy + Math.sin(a1) * r;
      var x2 = Vx + Math.cos(a2) * r, y2 = Vy + Math.sin(a2) * r;
      parts.push('<path d="M' + x1 + ' ' + y1 + ' A' + r + ' ' + r + ' 0 0 1 ' + x2 + ' ' + y2 + '" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>');
      var mid = a1 + delta / 2;
      var tx = clamp(Vx + Math.cos(mid) * (r + 26), 42, W - 42);
      var ty = clamp(Vy + Math.sin(mid) * (r + 26), 18, H - 18);
      var label = '∠' + c.a + c.v + c.b + ' = ' + num(c.deg) + '°';
      parts.push('<text x="' + tx + '" y="' + ty + '" text-anchor="middle" dominant-baseline="middle" class="angle-measure">' + esc(label) + '</text>');
    });
  }
  function drawPoints(parts, pos) {
    var showCoords = state.settings.axes !== false && state.settings.coords !== false;
    state.points.forEach(function (p) {
      var v = pos.get(p.name);
      if (!v) return;
      var x = sx(v.x), y = sy(v.y);
      var interactive = INTERACTIVE.indexOf(p.type) !== -1;
      var color = p.color || '#111111';
      parts.push('<g data-point="' + esc(p.name) + '" style="cursor:' + (interactive ? 'grab' : 'default') + '">');
      parts.push('<circle cx="' + x + '" cy="' + y + '" r="13" fill="transparent"/>');
      if (interactive) {
        parts.push('<circle cx="' + x + '" cy="' + y + '" r="5.6" fill="#ffffff" stroke="' + color + '" stroke-width="2.4"/>');
      } else {
        parts.push('<circle cx="' + x + '" cy="' + y + '" r="4.4" fill="' + color + '" stroke="#ffffff" stroke-width="1.2"/>');
      }
      var anchor = v.x >= view.cx ? 'start' : 'end';
      var lx = anchor === 'start' ? x + 10 : x - 10;
      var label = '<tspan class="pt-name" fill="' + color + '">' + esc(p.name) + '</tspan>';
      if (showCoords) {
        label += '<tspan class="pt-coord" dx="2">(' + num(v.x) + ', ' + num(v.y) + ')</tspan>';
      }
      parts.push('<text x="' + lx + '" y="' + (y - 10) + '" text-anchor="' + anchor + '" class="point-label">' + label + '</text>');
      parts.push('</g>');
    });
  }
  function syncTools() {
    if (lengthBtn) {
      lengthBtn.classList.toggle('active', showLengths);
      lengthBtn.setAttribute('aria-pressed', showLengths ? 'true' : 'false');
    }
    if (angleBtn) {
      angleBtn.classList.toggle('active', showAngles);
      angleBtn.setAttribute('aria-pressed', showAngles ? 'true' : 'false');
    }
  }
  function render(refit) {
    var pos = solvePositions();
    if (refit || !view) prepareView(pos);
    var parts = ['<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#fdfdfc"/>'];
    drawGrid(parts);
    drawShapes(parts, pos);
    drawLengths(parts, pos);
    drawAngles(parts, pos);
    drawPoints(parts, pos);
    svg.innerHTML = parts.join('');
    syncTools();
  }
  function zoomAt(factor, px, py) {
    var mx = mathX(px), my = mathY(py);
    var next = clamp(view.scale * factor, 12, 500);
    view.scale = next;
    view.cx = mx - (px - W / 2) / next;
    view.cy = my + (py - H / 2) / next;
    render(false);
  }
  function pointAt(target) {
    var node = target && target.closest ? target.closest('[data-point]') : null;
    if (!node) return null;
    var name = node.getAttribute('data-point');
    var found = null;
    state.points.forEach(function (q) { if (q.name === name) found = q; });
    return found;
  }
  function clientToCanvas(evt) {
    var rect = svg.getBoundingClientRect();
    return {
      x: (evt.clientX - rect.left) * (W / rect.width),
      y: (evt.clientY - rect.top) * (H / rect.height)
    };
  }
  function clientToMath(evt) {
    var pt = clientToCanvas(evt);
    return { x: mathX(pt.x), y: mathY(pt.y) };
  }
  function distToSegment(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return Math.hypot(px - x1, py - y1);
    var t = ((px - x1) * dx + (py - y1) * dy) / l2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }
  function toggleAt(clientX, clientY) {
    var pt = clientToCanvas({ clientX: clientX, clientY: clientY });
    var pos = solvePositions();
    var bestEdge = null, bestDist = Infinity;
    buildEdges(pos).forEach(function (edge) {
      var d = distToSegment(pt.x, pt.y, sx(edge.A.x), sy(edge.A.y), sx(edge.B.x), sy(edge.B.y));
      if (d < bestDist) { bestDist = d; bestEdge = edge; }
    });
    if (bestEdge && bestDist <= 9) {
      manualLengths[bestEdge.key] = !manualLengths[bestEdge.key];
      render(false);
      return;
    }
    var bestAngle = null, bestVertex = Infinity;
    buildAngleCandidates(pos).forEach(function (c) {
      var d = Math.hypot(pt.x - sx(c.V.x), pt.y - sy(c.V.y));
      if (d <= 46 && d < bestVertex) { bestVertex = d; bestAngle = c; }
    });
    if (bestAngle) {
      manualAngles[bestAngle.key] = !manualAngles[bestAngle.key];
      render(false);
    }
  }
  function dragPoint(p, m) {
    var pos = solvePositions();
    if (p.type === 'free') {
      p.x = m.x; p.y = m.y;
      delete p.exactX; delete p.exactY;
    } else if (p.type === 'onSeg' || p.type === 'onLine' || p.type === 'onRay') {
      var A = pos.get(p.a), B = pos.get(p.b);
      if (!A || !B) return;
      var vx = B.x - A.x, vy = B.y - A.y;
      var l2 = vx * vx + vy * vy;
      if (l2 < 1e-12) return;
      var t = ((m.x - A.x) * vx + (m.y - A.y) * vy) / l2;
      if (p.type === 'onSeg') t = Math.max(0, Math.min(1, t));
      else if (p.type === 'onRay') t = Math.max(0, t);
      p.t = t;
    } else if (p.type === 'onCircle' || p.type === 'dist') {
      var C = pos.get(p.center);
      if (!C) return;
      p.theta = Math.atan2(m.y - C.y, m.x - C.x);
    } else if (p.type === 'anglePt') {
      var V = pos.get(p.v), R = pos.get(p.p);
      if (!V || !R) return;
      var dx = R.x - V.x, dy = R.y - V.y;
      var len = Math.hypot(dx, dy);
      if (len < 1e-9) return;
      var a = Math.atan2(dy, dx) + (p.side || 1) * p.angle;
      p.r = Math.max(0.2, (m.x - V.x) * Math.cos(a) + (m.y - V.y) * Math.sin(a));
    } else if (p.type === 'equalSegPt') {
      var C2 = pos.get(p.c);
      if (!C2) return;
      p.theta = Math.atan2(m.y - C2.y, m.x - C2.x);
    } else if (p.type === 'thales') {
      var A2 = pos.get(p.a), C3 = pos.get(p.c);
      if (!A2 || !C3) return;
      p.phi = Math.atan2(m.y - (A2.y + C3.y) / 2, m.x - (A2.x + C3.x) / 2);
    } else if (p.type === 'isoPt') {
      var A3 = pos.get(p.a);
      if (!A3) return;
      p.phi = Math.atan2(m.y - A3.y, m.x - A3.x);
    } else if (p.type === 'rectD') {
      var A4 = pos.get(p.a), B4 = pos.get(p.b);
      if (!A4 || !B4) return;
      var len4 = Math.hypot(B4.x - A4.x, B4.y - A4.y);
      if (len4 < 1e-9) return;
      var nx = -(B4.y - A4.y) / len4, ny = (B4.x - A4.x) / len4;
      var h = (m.x - A4.x) * nx + (m.y - A4.y) * ny;
      if (Math.abs(h) < 0.15) h = h < 0 ? -0.15 : 0.15;
      p.h = h;
    } else if (p.type === 'rhombusD') {
      var A5 = pos.get(p.a);
      if (!A5) return;
      p.phi = Math.atan2(m.y - A5.y, m.x - A5.x);
    }
  }
  svg.addEventListener('pointerdown', function (e) {
    var p = pointAt(e.target);
    if (p && INTERACTIVE.indexOf(p.type) !== -1) {
      drag = { name: p.name, id: e.pointerId };
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
      return;
    }
    var pt = clientToCanvas(e);
    pan = { id: e.pointerId, startX: pt.x, startY: pt.y, cx: view.cx, cy: view.cy, moved: false };
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  svg.addEventListener('pointermove', function (e) {
    if (drag && drag.id === e.pointerId) {
      var p = null;
      state.points.forEach(function (q) { if (q.name === drag.name) p = q; });
      if (p) {
        dragPoint(p, clientToMath(e));
        render(false);
      }
      e.preventDefault();
      return;
    }
    if (pan && pan.id === e.pointerId) {
      var pt = clientToCanvas(e);
      var dx = pt.x - pan.startX, dy = pt.y - pan.startY;
      if (Math.hypot(dx, dy) > 3) pan.moved = true;
      view.cx = pan.cx - dx / view.scale;
      view.cy = pan.cy + dy / view.scale;
      render(false);
      e.preventDefault();
    }
  });
  function endPointer(e) {
    if (drag && drag.id === e.pointerId) {
      try { svg.releasePointerCapture(drag.id); } catch (err) { /* ignore */ }
      drag = null;
      return;
    }
    if (pan && pan.id === e.pointerId) {
      try { svg.releasePointerCapture(pan.id); } catch (err) { /* ignore */ }
      var wasTap = !pan.moved;
      pan = null;
      if (wasTap) toggleAt(e.clientX, e.clientY);
    }
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('wheel', function (e) {
    e.preventDefault();
    var pt = clientToCanvas(e);
    zoomAt(Math.exp(-e.deltaY * 0.0014), pt.x, pt.y);
  }, { passive: false });
  if (zoomIn) zoomIn.addEventListener('click', function () { zoomAt(1.25, W / 2, H / 2); });
  if (zoomOut) zoomOut.addEventListener('click', function () { zoomAt(0.8, W / 2, H / 2); });
  if (fit) fit.addEventListener('click', function () { render(true); });
  if (lengthBtn) lengthBtn.addEventListener('click', function () { showLengths = !showLengths; render(false); });
  if (angleBtn) angleBtn.addEventListener('click', function () { showAngles = !showAngles; render(false); });
  if (reset) {
    reset.addEventListener('click', function () {
      state.points = JSON.parse(initial);
      manualLengths = {};
      manualAngles = {};
      ((DATA.marks && DATA.marks.lengths) || []).forEach(function (key) { manualLengths[key] = true; });
      ((DATA.marks && DATA.marks.angles) || []).forEach(function (key) { manualAngles[key] = true; });
      showLengths = false;
      showAngles = false;
      render(true);
    });
  }
  render(true);
})();
`;
    return [
      '<div class="live-figure">',
      `<svg id="geo-live" viewBox="0 0 860 520" role="img" aria-label="可拖动几何图形"></svg>`,
      '<div class="live-tools">',
      '<button type="button" id="geo-zoom-out" title="缩小">−</button>',
      '<button type="button" id="geo-zoom-in" title="放大">＋</button>',
      '<button type="button" id="geo-fit">适应</button>',
      '<span class="live-sep"></span>',
      '<button type="button" id="geo-lengths" title="显示全部边长" aria-pressed="false">长度</button>',
      '<button type="button" id="geo-angles" title="显示全部角度" aria-pressed="false">角度</button>',
      '<span class="live-sep"></span>',
      '<button type="button" id="geo-reset">重置图形</button>',
      '<span class="live-hint">拖动空心点改变图形 · 滚轮缩放 · 拖动画布平移 · 点击线段或顶点显示测量</span>',
      '</div>',
      '</div>',
      '<script>',
      script,
      '</script>'
    ].join('\n');
  }
  function build(doc, options) {
    const opts = options || {};
    const title = opts.title || (doc && doc.metadata && doc.metadata.name) || '未命名项目';
    const template = ['standard', 'classroom', 'compact'].includes(opts.template) ? opts.template : 'standard';
    const includeFigure = opts.includeFigure !== false;
    const includeConditions = opts.includeConditions !== false;
    const includePython = opts.includePython !== false;
    const printFriendly = opts.printFriendly !== false;
    const objects = (doc && doc.objects) || [];
    const steps = describeSteps(doc);
    const constraints = describeConstraints(doc);
    const points = objects.filter((o) => o.kind === 'point').length;
    const shapes = objects.filter((o) => o.kind === 'shape').length;
    const stamp = opts.generatedAt ? new Date(opts.generatedAt) : new Date();
    const timeText = stamp.toLocaleString('zh-CN', { hour12: false });
    const svg = opts.svg || '';
    const snapshot = opts.snapshot || null;
    const python = opts.python || '';
    const solverSource = GeoSolver && GeoSolver.solve ? GeoSolver.solve.toString() : '';

    const liveFigure = (includeFigure && snapshot && solverSource)
      ? buildLiveFigure(snapshot, solverSource)
      : '';
    const staticFigure = (includeFigure && !liveFigure && svg)
      ? `<section class="figure">${svg}<p class="caption">图形快照</p></section>`
      : '';
    const figureHtml = liveFigure ? `<section class="figure">${liveFigure}</section>` : staticFigure;

    const stepHtml = steps.length
      ? '<ol class="steps">' + steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('') + '</ol>'
      : '<p class="empty">当前画布还没有构造对象。</p>';

    const conditionHtml = constraints.length
      ? '<ul class="conditions">' + constraints.map((s) => `<li>${escapeHtml(s)}</li>`).join('') + '</ul>'
      : '<p class="empty">当前没有额外约束条件。</p>';

    const templateCss = [];
    if (template === 'classroom') {
      templateCss.push(
        '.tpl-classroom .sheet { max-width: 980px; }',
        '.tpl-classroom h1 { font-size: 32px; }',
        '.tpl-classroom .meta { font-size: 14px; }',
        '.tpl-classroom h2 { font-size: 19px; }',
        '.tpl-classroom ol.steps li { font-size: 15.5px; margin: 9px 0; line-height: 1.9; }',
        '.tpl-classroom ul.conditions li { font-size: 15px; margin: 6px 0; }',
        '.tpl-classroom .figure svg { max-height: 640px; }'
      );
    } else if (template === 'compact') {
      templateCss.push(
        '.tpl-compact .sheet { max-width: 760px; padding: 26px 34px 22px; }',
        '.tpl-compact h1 { font-size: 22px; }',
        '.tpl-compact .meta { margin-bottom: 14px; }',
        '.tpl-compact h2 { margin-top: 18px; }',
        '.tpl-compact ol.steps li { font-size: 12.5px; margin: 3px 0; }',
        '.tpl-compact ul.conditions li { font-size: 12.5px; }',
        '.tpl-compact .figure svg { max-height: 360px; }',
        '.tpl-compact .caption { display: none; }'
      );
    }

    const printCss = printFriendly ? [
      '@page { size: A4; margin: 16mm; }',
      '@media print { body { background: #fff; } .sheet { box-shadow: none; margin: 0; padding: 0;',
      '  max-width: none; border-radius: 0; } details { page-break-inside: avoid; }',
      '  .figure { page-break-inside: avoid; } h2 { page-break-after: avoid; }',
      '  .live-tools { display: none; } }'
    ] : [];

    return [
      '<!DOCTYPE html>',
      '<html lang="zh-CN">',
      '<head>',
      '<meta charset="UTF-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      `<title>${escapeHtml(title)} · 几何讲义</title>`,
      '<style>',
      ':root { color-scheme: light; }',
      '* { box-sizing: border-box; }',
      'body { margin: 0; background: #f1f5f9; color: #0f172a;',
      '  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; line-height: 1.7; }',
      '.sheet { max-width: 920px; margin: 32px auto; padding: 40px 48px 32px;',
      '  background: #fff; border-radius: 16px; box-shadow: 0 18px 50px rgba(15, 23, 42, .08); }',
      '.eyebrow { margin: 0; font-size: 12px; letter-spacing: .18em; color: #6366f1; font-weight: 700; }',
      'h1 { margin: 6px 0 4px; font-size: 26px; }',
      '.meta { margin: 0 0 22px; color: #64748b; font-size: 12.5px; }',
      '.figure { margin: 0 0 26px; padding: 14px; border: 1px solid #e2e8f0;',
      '  border-radius: 12px; background: #fdfdfc; }',
      '.figure svg { display: block; width: 100%; height: auto; max-height: 560px; }',
      '.caption { margin: 8px 2px 0; font-size: 11.5px; color: #94a3b8; }',
      'h2 { font-size: 16px; margin: 26px 0 10px; padding-bottom: 6px; border-bottom: 1px solid #eef2f7; }',
      'ol.steps { margin: 0; padding-left: 22px; }',
      'ol.steps li { margin: 5px 0; font-size: 13.5px; }',
      'ul.conditions { margin: 0; padding-left: 20px; font-size: 13.5px; }',
      '.empty { margin: 0; color: #94a3b8; font-size: 13px; }',
      'details { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px; background: #f8fafc; }',
      'summary { cursor: pointer; font-size: 13px; font-weight: 600; color: #3730a3; }',
      'pre { margin: 12px 0 0; overflow-x: auto; background: #0f172a; color: #e2e8f0;',
      '  padding: 14px 16px; border-radius: 8px; font-size: 12px; line-height: 1.55; }',
      'footer { margin-top: 30px; padding-top: 12px; border-top: 1px solid #eef2f7;',
      '  font-size: 11.5px; color: #94a3b8; }',
      '.live-figure svg { touch-action: none; user-select: none; -webkit-user-select: none; }',
      '.live-tools { display: flex; align-items: center; gap: 10px; margin-top: 10px;',
      '  flex-wrap: wrap; font-size: 11.5px; color: #94a3b8; }',
      '.live-tools button { border: 1px solid #dfe6ee; background: #fff; color: #475569;',
      '  border-radius: 7px; padding: 4px 9px; font-size: 11px; cursor: pointer; }',
      '.live-tools button:hover { border-color: #c7d2fe; color: #4338ca; }',
      '.live-tools button.active { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; font-weight: 600; }',
      '.live-sep { width: 1px; height: 16px; background: #e2e8f0; }',
      '.live-hint { flex: 1 1 100%; font-size: 11px; color: #94a3b8; }',
      FIGURE_STYLE,
      templateCss.join('\n'),
      printCss.join('\n'),
      '</style>',
      '</head>',
      `<body class="tpl-${template}">`,
      '<main class="sheet">',
      '<header>',
      '<p class="eyebrow">NL2Geometry 几何讲义</p>',
      `<h1>${escapeHtml(title)}</h1>`,
      `<p class="meta">生成时间 ${escapeHtml(timeText)} · 点 ${points} 个 · 线形 ${shapes} 个 · 条件 ${constraints.length} 条</p>`,
      '</header>',
      figureHtml,
      '<section>',
      '<h2>尺规构造步骤</h2>',
      stepHtml,
      '</section>',
      includeConditions ? '<section><h2>约束条件</h2>' + conditionHtml + '</section>' : '',
      (includePython && python) ? [
        '<section>',
        '<h2>Python 绘图程序</h2>',
        '<details>',
        '<summary>展开可独立运行的 Matplotlib 代码</summary>',
        `<pre><code>${escapeHtml(python)}</code></pre>`,
        '</details>',
        '</section>'
      ].join('\n') : '',
      '<footer>由 NL2Geometry 自动生成 · 本文件可离线打开，无需网络。</footer>',
      '</main>',
      '</body>',
      '</html>'
    ].filter(Boolean).join('\n');
  }

  return {
    build,
    orderObjects,
    planSteps,
    describePoint,
    describeShape,
    describeConstraint,
    describeSteps,
    describeConstraints,
    SPECIAL_SHAPES,
    SPECIAL_VERTEX
  };
});
