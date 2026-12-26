/* NL2Geometry 几何验证器：退化图形、交点、垂足与约束冲突 */
(function (root, factory) {
  let core = root.GeoCore || null;
  let solver = root.GeoSolver || null;
  if (!core && typeof require === 'function') {
    try { core = require('./geo-core.js'); } catch (err) { core = null; }
  }
  if (!solver && typeof require === 'function') {
    try { solver = require('./geometry-solver.js'); } catch (err) { solver = null; }
  }
  const api = factory(core, solver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoValidator = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore, GeoSolver) {
  'use strict';

  const STATUS = {
    VALID: 'valid',
    UNDERCONSTRAINED: 'underconstrained',
    CONFLICT: 'conflict',
    UNRESOLVED: 'unresolved',
    PENDING: 'pending'
  };

  const LEVEL = {
    INFO: 'info',
    WARNING: 'warning',
    ERROR: 'error'
  };

  const DEFAULT_TOLERANCE = {
    point: 1e-9,
    length: 1e-6,
    area: 1e-6,
    angleDeg: 1e-3,
    relation: 1e-4,
    equalLength: 1e-4,
    arcAngle: 1e-4,
    constraint: 1e-4,
    constraintLoose: 1e-3,
    triangleInequality: 1e-6
  };
  const TOLERANCE = Object.assign({}, DEFAULT_TOLERANCE,
    GeoCore && GeoCore.TOLERANCE ? GeoCore.TOLERANCE : {});
  const EPS = TOLERANCE.length;
  const NAME_RE = /^[A-Z]$/;
  const DRAGGABLE_POINT_TYPES = [
    'free', 'onSeg', 'onLine', 'onRay', 'onCircle',
    'dist', 'anglePt', 'equalSegPt', 'thales', 'isoPt', 'rectD', 'rhombusD'
  ];
  const SPECIAL_POLYGON_TYPES = [
    'rightTriangle', 'isoscelesTriangle', 'isoscelesRightTriangle', 'equilateralTriangle',
    'rectangle', 'square', 'parallelogram', 'rhombus',
    'trapezoid', 'rightTrapezoid', 'isoscelesTrapezoid'
  ];

  function isPolygonShape(shape) {
    if (!shape) return false;
    return shape.shapeType === 'polygon' ||
      SPECIAL_POLYGON_TYPES.includes(shape.shapeType) ||
      !!(shape.params && shape.params.special);
  }

  function specialShapeType(shape) {
    if (shape && shape.params && shape.params.special) return shape.params.special;
    if (shape && SPECIAL_POLYGON_TYPES.includes(shape.shapeType)) return shape.shapeType;
    return null;
  }

  function result(status, level, code, message, refs) {
    return {
      status,
      level,
      code,
      message,
      refs: refs || []
    };
  }

  function refName(ref) {
    return typeof ref === 'string' ? ref.replace(/^p:/, '') : '';
  }

  function pointObjects(doc) {
    if (GeoCore && GeoCore.pointObjects) return GeoCore.pointObjects(doc);
    return ((doc && doc.objects) || []).filter((o) => o && o.kind === 'point');
  }

  function shapeObjects(doc) {
    if (GeoCore && GeoCore.shapeObjects) return GeoCore.shapeObjects(doc);
    return ((doc && doc.objects) || []).filter((o) => o && o.kind === 'shape');
  }

  function normalizePositions(input) {
    if (!input) return null;
    const map = new Map();
    if (input instanceof Map) {
      input.forEach((value, key) => { if (value) map.set(key, value); });
      return map;
    }
    Object.keys(input).forEach((name) => {
      if (input[name]) map.set(name, input[name]);
    });
    return map;
  }

  function positionOf(positions, name) {
    if (!positions) return null;
    return positions.get ? (positions.get(name) || null) : (positions[name] || null);
  }

  function finitePoint(point) {
    return point && typeof point.x === 'number' && Number.isFinite(point.x) &&
      typeof point.y === 'number' && Number.isFinite(point.y);
  }

  function nearlyZero(value, tolerance) {
    return Math.abs(value) <= (tolerance === undefined ? EPS : tolerance);
  }

  function nearlyEqual(a, b, tolerance) {
    return Math.abs(a - b) <= (tolerance === undefined ? EPS : tolerance);
  }

  function normalizeAngle(angle) {
    let value = angle;
    while (value <= -Math.PI) value += Math.PI * 2;
    while (value > Math.PI) value -= Math.PI * 2;
    return value;
  }

  function dist(A, B) {
    return GeoCore ? GeoCore.dist(A, B) : Math.hypot(B.x - A.x, B.y - A.y);
  }

  function pointMapOf(doc) {
    const map = new Map();
    pointObjects(doc).forEach((p) => {
      if (p && p.name) map.set(p.name, p);
    });
    return map;
  }

  function shapeKindForPair(a, b, shapes) {
    const A = String(a).toUpperCase();
    const B = String(b).toUpperCase();
    const kinds = new Set();
    (shapes || []).forEach((shape) => {
      if (!shape || !['segment', 'line', 'ray'].includes(shape.shapeType)) return;
      const sa = String(refName(shape.refs && shape.refs.a)).toUpperCase();
      const sb = String(refName(shape.refs && shape.refs.b)).toUpperCase();
      if ((sa === A && sb === B) || (sa === B && sb === A)) kinds.add(shape.shapeType);
    });
    if (kinds.has('line')) return 'line';
    if (kinds.has('ray')) return 'ray';
    if (kinds.has('segment')) return 'segment';
    return 'line';
  }

  function inRange(t, kind) {
    if (kind === 'segment') return t >= -EPS && t <= 1 + EPS;
    if (kind === 'ray') return t >= -EPS;
    return true;
  }

  function intersectionParams(A, B, C, D) {
    const rx = B.x - A.x;
    const ry = B.y - A.y;
    const sx = D.x - C.x;
    const sy = D.y - C.y;
    const denom = GeoCore ? GeoCore.cross(rx, ry, sx, sy) : rx * sy - ry * sx;
    if (Math.abs(denom) <= EPS) return null;
    return {
      t: ((C.x - A.x) * sy - (C.y - A.y) * sx) / denom,
      u: ((C.x - A.x) * ry - (C.y - A.y) * rx) / denom
    };
  }

  function solvePositions(doc, options, push) {
    if (options.positions) return normalizePositions(options.positions);
    const points = pointObjects(doc);
    const needsDerived = points.some((p) =>
      p && p.pointType && p.pointType !== 'fixed' && p.pointType !== 'free');
    const fixed = new Map();
    points.forEach((p) => {
      if (!p || (p.pointType !== 'fixed' && p.pointType !== 'free')) return;
      const params = p.params || {};
      if (finitePoint({ x: params.x, y: params.y })) {
        fixed.set(p.name, { x: params.x, y: params.y });
      }
    });
    if (!needsDerived) return fixed;
    if (options.solvePositions === false) {
      push(result(STATUS.PENDING, LEVEL.WARNING, 'POSITIONS_PENDING',
        '存在派生点，但本次验证未启用坐标求解', []));
      return null;
    }
    if (!GeoCore || !GeoSolver) {
      push(result(STATUS.PENDING, LEVEL.WARNING, 'POSITIONS_PENDING',
        '几何求解器未加载，无法验证派生点与图形', []));
      return null;
    }
    try {
      const snapshot = GeoCore.documentToSnapshot(doc);
      return GeoSolver.solve(snapshot.points, GeoCore);
    } catch (err) {
      push(result(STATUS.PENDING, LEVEL.WARNING, 'POSITION_SOLVE_FAILED',
        '坐标求解失败：' + (err && err.message ? err.message : String(err)), []));
      return null;
    }
  }

  function mapStructuralIssue(issue) {
    const message = issue && issue.message ? issue.message : '文档结构问题';
    if (/循环/.test(message)) {
      return result(STATUS.CONFLICT, LEVEL.ERROR, 'DEPENDENCY_CYCLE', message, []);
    }
    if (/不存在/.test(message)) {
      return result(STATUS.UNRESOLVED, LEVEL.ERROR, 'MISSING_REFERENCE', message, []);
    }
    if (/重复|不合法|没有 id/.test(message)) {
      return result(STATUS.CONFLICT, LEVEL.ERROR, 'OBJECT_CONFLICT', message, []);
    }
    if (/不是有效|缺少 objects/.test(message)) {
      return result(STATUS.CONFLICT, LEVEL.ERROR, 'INVALID_DOCUMENT', message, []);
    }
    const error = issue && issue.level === 'error';
    return result(error ? STATUS.CONFLICT : STATUS.PENDING,
      error ? LEVEL.ERROR : LEVEL.WARNING, 'DOCUMENT_ISSUE', message, []);
  }

  function intersectionCheck(point, shapes, positions, push, options) {
    const refs = point.refs || {};
    const names = ['a', 'b', 'c', 'd'].map((key) => refName(refs[key]));
    if (names.some((name) => !name)) {
      push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'INTERSECTION_UNRESOLVED',
        `交点 ${point.name} 的直线定义不完整`, [point.name]));
      return;
    }
    const [A, B, C, D] = names.map((name) => positionOf(positions, name));
    if (!A || !B || !C || !D) {
      push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'INTERSECTION_UNRESOLVED',
        `交点 ${point.name} 依赖的点坐标无法确定`, [point.name].concat(names)));
      return;
    }
    if (dist(A, B) <= EPS || dist(C, D) <= EPS) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'INTERSECTION_DEGENERATE',
        `交点 ${point.name} 的定义直线退化为一个点`, [point.name].concat(names)));
      return;
    }
    const hit = GeoCore ? GeoCore.lineIntersection(A, B, C, D) : null;
    if (!hit || !hit.ok) {
      const coincident = hit && hit.reason === 'coincident';
      push(result(STATUS.CONFLICT, LEVEL.ERROR,
        coincident ? 'INTERSECTION_COINCIDENT' : 'INTERSECTION_PARALLEL',
        `交点 ${point.name} 不存在：${hit && hit.message ? hit.message : '两条直线没有唯一交点'}`,
        [point.name].concat(names)));
      return;
    }
    if (options.strictRange === false) return;
    const kindA = shapeKindForPair(names[0], names[1], shapes);
    const kindB = shapeKindForPair(names[2], names[3], shapes);
    if (kindA === 'line' && kindB === 'line') return;
    const params = intersectionParams(A, B, C, D);
    if (!params) return;
    if (!inRange(params.t, kindA)) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'INTERSECTION_OUT_OF_RANGE',
        `交点 ${point.name} 落在线段/射线 ${names[0]}${names[1]} 的范围之外`,
        [point.name].concat(names)));
    }
    if (!inRange(params.u, kindB)) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'INTERSECTION_OUT_OF_RANGE',
        `交点 ${point.name} 落在线段/射线 ${names[2]}${names[3]} 的范围之外`,
        [point.name].concat(names)));
    }
  }

  function footCheck(point, shapes, positions, push, options) {
    const refs = point.refs || {};
    const from = refName(refs.from);
    const a = refName(refs.a);
    const b = refName(refs.b);
    if (!from || !a || !b) {
      push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'FOOT_UNRESOLVED',
        `垂足 ${point.name} 的定义不完整`, [point.name]));
      return;
    }
    const P = positionOf(positions, from);
    const A = positionOf(positions, a);
    const B = positionOf(positions, b);
    if (!P || !A || !B) {
      push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'FOOT_UNRESOLVED',
        `垂足 ${point.name} 依赖的点坐标无法确定`, [point.name, from, a, b]));
      return;
    }
    if (dist(A, B) <= EPS) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'FOOT_LINE_DEGENERATE',
        `垂足 ${point.name} 所在直线 ${a}${b} 退化为一个点`, [point.name, a, b]));
      return;
    }
    const foot = GeoCore ? GeoCore.footOfPerpendicular(P, A, B) : null;
    if (!foot) {
      push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'FOOT_UNDEFINED',
        `垂足 ${point.name} 无法确定`, [point.name, from, a, b]));
      return;
    }
    if (options.strictRange === false) return;
    // 垂足范围语义优先看显式 scope：
    // - 'line'：到无限直线的垂足，即使文档里存在同名线段也不限制范围；
    // - 'segment'：显式要求垂足落在线段 [0,1] 内（不依赖是否另有线段图形对象）；
    // - 缺省：旧文档/手工文档，沿用按图形对象推断的历史兼容规则。
    const explicitScope = (point.params && point.params.scope) || point.scope;
    if (explicitScope === 'line') return;
    if (explicitScope === 'segment') {
      if (!inRange(foot.t, 'segment')) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'FOOT_OUT_OF_RANGE',
          `垂足 ${point.name} 落在要求范围内的线段 ${a}${b} 之外`,
          [point.name, from, a, b]));
      }
      return;
    }
    const kind = shapeKindForPair(a, b, shapes);
    if (!inRange(foot.t, kind)) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'FOOT_OUT_OF_RANGE',
        `垂足 ${point.name} 落在${kind === 'segment' ? '线段' : '射线'} ${a}${b} 的范围之外`,
        [point.name, from, a, b]));
    }
  }

  function validatePoints(doc, shapes, positions, push, options) {
    const points = pointObjects(doc);
    const draggable = [];
    points.forEach((point) => {
      if (!point || !point.name) return;
      const type = point.pointType || 'fixed';
      if (DRAGGABLE_POINT_TYPES.includes(type)) draggable.push(point.name);
      const v = positionOf(positions, point.name);
      const positionsKnown = !!positions;
      if (positionsKnown && !v) {
        push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'POINT_UNRESOLVED',
          `点 ${point.name} 的坐标无法确定`, [point.name]));
      }
      if (v && !finitePoint(v)) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POINT_COORD_INVALID',
          `点 ${point.name} 的坐标不是有限数值`, [point.name]));
      }
      const params = point.params || {};
      if ((type === 'fixed' || type === 'free') &&
        (!Number.isFinite(params.x) || !Number.isFinite(params.y))) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POINT_COORD_INVALID',
          `点 ${point.name} 缺少有效坐标`, [point.name]));
      }
      if (type === 'onSeg' && Number.isFinite(params.t) && (params.t < -EPS || params.t > 1 + EPS)) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POINT_PARAM_OUT_OF_RANGE',
          `线段动点 ${point.name} 的参数 t 超出 [0,1]`, [point.name]));
      }
      if (type === 'onRay' && Number.isFinite(params.t) && params.t < -EPS) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POINT_PARAM_OUT_OF_RANGE',
          `射线动点 ${point.name} 的参数 t 不能为负`, [point.name]));
      }
      if (type === 'onCircle') {
        const center = refName(point.refs && point.refs.center);
        const circle = (doc.objects || []).find((o) =>
          o && o.kind === 'shape' && o.shapeType === 'circle' &&
          refName(o.refs && o.refs.center) === center);
        if (!circle) {
          push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'POINT_CIRCLE_MISSING',
            `圆周动点 ${point.name} 依赖的圆 ${center} 不存在`, [point.name, center]));
        } else if (v && Number.isFinite(params.radius) &&
          !nearlyEqual(params.radius, Number(circle.params && circle.params.radius), TOLERANCE.equalLength)) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POINT_CIRCLE_RADIUS_MISMATCH',
            `圆周动点 ${point.name} 的半径与圆 ${center} 不一致`, [point.name, center]));
        }
      }
      if (type === 'inter' && positions) intersectionCheck(point, shapes, positions, push, options);
      if (type === 'foot' && positions) footCheck(point, shapes, positions, push, options);
    });
    if (draggable.length) {
      push(result(STATUS.UNDERCONSTRAINED, LEVEL.WARNING, 'UNDERCONSTRAINED_POINTS',
        `存在 ${draggable.length} 个可自由拖动的点，构造不是唯一确定的`,
        draggable.slice()));
    }
  }

  function polygonPoints(shape) {
    return ((shape.refs && shape.refs.points) || []).map(refName);
  }

  function localPolygonPoints(pts) {
    if (!pts || !pts.length) return [];
    const ox = pts[0].x;
    const oy = pts[0].y;
    return pts.map((p) => ({ x: p.x - ox, y: p.y - oy }));
  }

  function polygonSelfIntersects(pts) {
    if (!GeoCore || pts.length < 4) return false;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a1 = pts[i];
      const a2 = pts[(i + 1) % n];
      for (let j = i + 1; j < n; j++) {
        if (j === i) continue;
        if (j === (i + 1) % n || i === (j + 1) % n) continue;
        const b1 = pts[j];
        const b2 = pts[(j + 1) % n];
        const hit = GeoCore.segmentIntersection(a1, a2, b1, b2);
        if (hit && hit.ok) return true;
      }
    }
    return false;
  }

  function checkSpecialShape(shapeType, pts, tolerance) {
    if (!shapeType || !pts || pts.length < 3) return { ok: true };
    const tol = tolerance === undefined ? EPS : tolerance;
    const d = (i, j) => dist(pts[i], pts[j]);
    const ang = (i, j, k) => GeoCore ? GeoCore.angleDeg(pts[j], pts[i], pts[k]) : 0;
    const eq = (a, b) => nearlyEqual(a, b, tol);
    const right = (v, a, b) => Math.abs(ang(a, v, b) - 90) <= TOLERANCE.angleDeg;
    const parallel = (i, j, k, l) => {
      const rx = pts[j].x - pts[i].x;
      const ry = pts[j].y - pts[i].y;
      const sx = pts[l].x - pts[k].x;
      const sy = pts[l].y - pts[k].y;
      return Math.abs(rx * sy - ry * sx) <= tol * Math.max(1, Math.hypot(rx, ry) * Math.hypot(sx, sy));
    };
    const sameMid = () => {
      const mx1 = (pts[0].x + pts[2].x) / 2;
      const my1 = (pts[0].y + pts[2].y) / 2;
      const mx2 = (pts[1].x + pts[3].x) / 2;
      const my2 = (pts[1].y + pts[3].y) / 2;
      return nearlyEqual(mx1, mx2, tol) && nearlyEqual(my1, my2, tol);
    };
    if (shapeType === 'rightTriangle') {
      return right(1, 0, 2) ? { ok: true } : { ok: false, message: '直角三角形的直角顶点不在第二个顶点' };
    }
    if (shapeType === 'isoscelesTriangle') {
      return eq(d(0, 1), d(0, 2)) ? { ok: true } : { ok: false, message: '等腰三角形的两腰不相等' };
    }
    if (shapeType === 'isoscelesRightTriangle') {
      return right(0, 1, 2) && eq(d(0, 1), d(0, 2))
        ? { ok: true } : { ok: false, message: '等腰直角三角形不满足直角与两腰相等' };
    }
    if (shapeType === 'equilateralTriangle') {
      return eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 0))
        ? { ok: true } : { ok: false, message: '等边三角形三边不相等' };
    }
    if (shapeType === 'rectangle') {
      return right(1, 0, 2) && right(2, 1, 3) && right(3, 2, 0)
        ? { ok: true } : { ok: false, message: '长方形的角不是直角' };
    }
    if (shapeType === 'square') {
      return right(1, 0, 2) && right(2, 1, 3) &&
        eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 3))
        ? { ok: true } : { ok: false, message: '正方形不满足四边相等且四角为直角' };
    }
    if (shapeType === 'parallelogram') {
      return sameMid() ? { ok: true } : { ok: false, message: '平行四边形对角线不互相平分' };
    }
    if (shapeType === 'rhombus') {
      return eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 3)) && eq(d(2, 3), d(3, 0))
        ? { ok: true } : { ok: false, message: '菱形四边不相等' };
    }
    if (shapeType === 'trapezoid') {
      return parallel(0, 1, 2, 3) ? { ok: true } : { ok: false, message: '梯形不满足 AB∥CD' };
    }
    if (shapeType === 'rightTrapezoid') {
      return parallel(0, 1, 2, 3) && right(0, 1, 3) && right(3, 0, 2)
        ? { ok: true } : { ok: false, message: '直角梯形不满足 AB∥CD 或直角条件' };
    }
    if (shapeType === 'isoscelesTrapezoid') {
      return parallel(0, 1, 2, 3) && eq(d(0, 3), d(1, 2))
        ? { ok: true } : { ok: false, message: '等腰梯形不满足 AB∥CD 或两腰相等' };
    }
    return { ok: true };
  }

  function validateShapes(doc, positions, push, options) {
    if (!positions) return;
    const tolerance = options.tolerance === undefined ? EPS : options.tolerance;
    shapeObjects(doc).forEach((shape) => {
      if (!shape) return;
      const type = shape.shapeType;
      if (type === 'segment' || type === 'line' || type === 'ray') {
        const a = refName(shape.refs && shape.refs.a);
        const b = refName(shape.refs && shape.refs.b);
        if (!a || !b) {
          push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'SHAPE_REFERENCE_MISSING',
            `${type === 'segment' ? '线段' : type === 'line' ? '直线' : '射线'}缺少定义点`, [shape.id]));
          return;
        }
        const A = positionOf(positions, a);
        const B = positionOf(positions, b);
        if (!A || !B) {
          push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'SHAPE_UNRESOLVED',
            `${a}${b} 的端点坐标无法确定`, [a, b]));
          return;
        }
        if (dist(A, B) <= EPS) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR,
            type === 'segment' ? 'SEGMENT_DEGENERATE' : 'LINE_DEGENERATE',
            `${a}${b} 的两个定义点重合，图形退化`, [a, b]));
        }
        return;
      }
      if (type === 'circle') {
        const center = refName(shape.refs && shape.refs.center);
        const radius = Number(shape.params && shape.params.radius);
        if (!Number.isFinite(radius) || radius <= EPS) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CIRCLE_INVALID_RADIUS',
            `圆 ${center} 的半径必须是大于容差 ${EPS} 的有限数值`, [center]));
        }
        if (!center || !positionOf(positions, center)) {
          push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CIRCLE_UNRESOLVED',
            `圆 ${center} 的圆心坐标无法确定`, [center]));
        }
        return;
      }
      if (type === 'polygon' || SPECIAL_POLYGON_TYPES.includes(type) ||
        (shape.params && shape.params.special)) {
        const names = polygonPoints(shape);
        if (names.length < 3) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POLYGON_TOO_FEW_VERTICES',
            '多边形少于 3 个顶点', names));
          return;
        }
        if (new Set(names).size !== names.length) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POLYGON_DUPLICATE_VERTEX',
            '多边形存在重复顶点', names));
          return;
        }
        const pts = names.map((name) => positionOf(positions, name));
        if (pts.some((p) => !p)) {
          push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'POLYGON_UNRESOLVED',
            `多边形 ${names.join('')} 的顶点坐标无法确定`, names));
          return;
        }
        const area = GeoCore
          ? GeoCore.polygonArea(localPolygonPoints(pts))
          : 0;
        if (area <= EPS) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POLYGON_DEGENERATE',
            `多边形 ${names.join('')} 面积为 0，顶点共线或重合`, names));
          return;
        }
        if (polygonSelfIntersects(localPolygonPoints(pts))) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'POLYGON_SELF_INTERSECT',
            `多边形 ${names.join('')} 的边发生自相交`, names));
        }
        const special = checkSpecialShape(specialShapeType(shape), pts, tolerance);
        if (!special.ok) {
          push(result(STATUS.CONFLICT, LEVEL.ERROR, 'SHAPE_CONSTRAINT_VIOLATED',
            `图形 ${names.join('')}：${special.message}`, names));
        }
      }
    });
  }

  function constraintNames(constraint) {
    if (Array.isArray(constraint.refs)) return constraint.refs.map(refName);
    return ['a', 'b', 'c', 'd']
      .map((key) => constraint[key])
      .filter(Boolean)
      .map((value) => refName(value) || String(value));
  }

  function pairKey(a, b) {
    return [String(a).toUpperCase(), String(b).toUpperCase()].sort().join('|');
  }

  function createDsu() {
    const parent = new Map();
    function find(k) {
      if (!parent.has(k)) parent.set(k, k);
      let root = k;
      while (parent.get(root) !== root) root = parent.get(root);
      while (parent.get(k) !== root) {
        const next = parent.get(k);
        parent.set(k, root);
        k = next;
      }
      return root;
    }
    return {
      union(a, b) {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(ra, rb);
      },
      find
    };
  }

  function validateConstraints(doc, positions, shapes, push, options) {
    const constraints = doc.constraints || [];
    const tolerance = options.tolerance === undefined ? TOLERANCE.constraint : options.tolerance;
    const knownLengths = new Map();
    const angles = new Map();
    const relations = new Map();
    const shapesByPoints = new Map();
    const dsu = createDsu();
    const equalLengthPairs = [];

    const addUnique = (map, key, value, conflictCode, message, refs) => {
      if (!map.has(key)) {
        map.set(key, value);
        return;
      }
      const previous = map.get(key);
      if (previous !== value) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, conflictCode, message, refs));
      }
    };

    constraints.forEach((constraint) => {
      if (!constraint || !constraint.type) return;
      const names = constraintNames(constraint);
      const refs = names.filter(Boolean);
      switch (constraint.type) {
        case 'distance':
        case 'given-distance': {
          if (names.length < 2) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '定长约束缺少两个端点', refs));
            return;
          }
          if (!(Number(constraint.value) > 0) || !Number.isFinite(Number(constraint.value))) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_LENGTH_INVALID',
              `定长 ${names[0]}${names[1]} 的长度必须是大于 0 的有限数值`, refs));
            return;
          }
          const key = pairKey(names[0], names[1]);
          addUnique(knownLengths, key, Number(constraint.value),
            'CONSTRAINT_LENGTH_CONFLICT',
            `线段 ${names[0]}${names[1]} 同时被指定为不同长度`, refs);
          const A = positionOf(positions, names[0]);
          const B = positionOf(positions, names[1]);
          if (A && B && Math.abs(dist(A, B) - Number(constraint.value)) > Math.max(tolerance, TOLERANCE.constraintLoose)) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_LENGTH_UNSATISFIED',
              `定长 ${names[0]}${names[1]} 要求 ${constraint.value}，但当前长度为 ${dist(A, B).toFixed(4)}`, refs));
          }
          break;
        }
        case 'angle':
        case 'given-angle': {
          if (names.length < 3) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '定角约束缺少三个点', refs));
            return;
          }
          const value = Number(constraint.value);
          if (!(value > 0) || !(value < 180)) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_ANGLE_INVALID',
              '定角必须在 0° 到 180° 之间', refs));
            return;
          }
          const key = `${names[1]}:${pairKey(names[0], names[2])}`;
          addUnique(angles, key, value, 'CONSTRAINT_ANGLE_CONFLICT',
            `角 ${names[0]}${names[1]}${names[2]} 同时被指定为不同角度`, refs);
          const A = positionOf(positions, names[0]);
          const V = positionOf(positions, names[1]);
          const B = positionOf(positions, names[2]);
          if (A && V && B && GeoCore &&
            Math.abs(GeoCore.angleDeg(V, A, B) - value) > TOLERANCE.angleDeg) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_ANGLE_UNSATISFIED',
              `角 ${names[0]}${names[1]}${names[2]} 要求 ${value}°，但当前为 ${GeoCore.angleDeg(V, A, B).toFixed(2)}°`, refs));
          }
          break;
        }
        case 'right-angle': {
          if (names.length < 3) return;
          const key = `${names[0]}:${pairKey(names[1], names[2])}`;
          if (angles.has(key) && !nearlyEqual(angles.get(key), 90, TOLERANCE.angleDeg)) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_ANGLE_CONFLICT',
              `角 ${names[1]}${names[0]}${names[2]} 同时被指定为直角和非直角`, refs));
          } else {
            angles.set(key, 90);
          }
          const V = positionOf(positions, names[0]);
          const A = positionOf(positions, names[1]);
          const B = positionOf(positions, names[2]);
          if (V && A && B && GeoCore &&
            Math.abs(GeoCore.angleDeg(V, A, B) - 90) > TOLERANCE.angleDeg) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_RIGHT_ANGLE_UNSATISFIED',
              `角 ${names[1]}${names[0]}${names[2]} 应为直角，但当前不是`, refs));
          }
          break;
        }
        case 'equal-length': {
          if (names.length < 4) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '等长约束缺少四个点', refs));
            return;
          }
          const k1 = pairKey(names[0], names[1]);
          const k2 = pairKey(names[2], names[3]);
          if (k1 === k2) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_EQUAL_LENGTH_INVALID',
              '等长约束的两条线段不能是同一条', refs));
            return;
          }
          dsu.union(k1, k2);
          equalLengthPairs.push({ k1, k2, refs });
          const A = positionOf(positions, names[0]);
          const B = positionOf(positions, names[1]);
          const C = positionOf(positions, names[2]);
          const D = positionOf(positions, names[3]);
          if (A && B && C && D && Math.abs(dist(A, B) - dist(C, D)) > tolerance) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_EQUAL_LENGTH_UNSATISFIED',
              `等长约束 ${names[0]}${names[1]}=${names[2]}${names[3]} 当前不成立`, refs));
          }
          break;
        }
        case 'parallel':
        case 'perpendicular': {
          if (names.length < 4) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '关系约束缺少四个点', refs));
            return;
          }
          const key = [pairKey(names[0], names[1]), pairKey(names[2], names[3])].sort().join('||');
          const kinds = relations.get(key) || new Set();
          kinds.add(constraint.type);
          relations.set(key, kinds);
          if (kinds.has('parallel') && kinds.has('perpendicular')) {
            push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_RELATION_CONFLICT',
              `线段 ${names[0]}${names[1]} 与 ${names[2]}${names[3]} 不能同时平行又垂直`, refs));
          }
          const A = positionOf(positions, names[0]);
          const B = positionOf(positions, names[1]);
          const C = positionOf(positions, names[2]);
          const D = positionOf(positions, names[3]);
          if (A && B && C && D && GeoCore) {
            const rx = B.x - A.x;
            const ry = B.y - A.y;
            const sx = D.x - C.x;
            const sy = D.y - C.y;
            const len = Math.hypot(rx, ry) * Math.hypot(sx, sy);
            if (len > EPS) {
              const cross = Math.abs(rx * sy - ry * sx) / len;
              const dot = Math.abs(rx * sx + ry * sy) / len;
              const bad = constraint.type === 'parallel'
                ? cross > TOLERANCE.relation
                : dot > TOLERANCE.relation;
              if (bad) {
                push(result(STATUS.CONFLICT, LEVEL.ERROR,
                  constraint.type === 'parallel' ? 'CONSTRAINT_PARALLEL_UNSATISFIED' : 'CONSTRAINT_PERPENDICULAR_UNSATISFIED',
                  `${names[0]}${names[1]} 与 ${names[2]}${names[3]} 当前不满足${constraint.type === 'parallel' ? '平行' : '垂直'}关系`, refs));
              }
            }
          }
          break;
        }
        case 'shape': {
          if (!Array.isArray(constraint.refs) || constraint.refs.length < 3) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '特殊图形约束缺少顶点', refs));
            return;
          }
          const key = refs.slice().map((n) => n.toUpperCase()).sort().join('');
          addUnique(shapesByPoints, key, constraint.shape,
            'CONSTRAINT_SHAPE_CONFLICT',
            `同一组顶点同时被指定为不同特殊图形`, refs);
          const pts = refs.map((name) => positionOf(positions, name));
          if (pts.every(Boolean)) {
            const check = checkSpecialShape(constraint.shape, pts, options.tolerance);
            if (!check.ok) {
              push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_SHAPE_UNSATISFIED',
                `特殊图形 ${refs.join('')}：${check.message}`, refs));
            }
          }
          break;
        }
        case 'equal-arc': {
          if (names.length < 4) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
              '等弧约束缺少四个点', refs));
            return;
          }
          const circles = shapeObjects(doc).filter((s) => s && s.shapeType === 'circle');
          if (!circles.length) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_EQUAL_ARC_UNRESOLVED',
              '等弧约束需要先有圆', refs));
            return;
          }
          const onCircle = (name) => {
            const P = positionOf(positions, name);
            if (!P) return false;
            return circles.some((circle) => {
              const center = positionOf(positions, refName(circle.refs && circle.refs.center));
              const radius = Number(circle.params && circle.params.radius);
              return center && Number.isFinite(radius) &&
                nearlyEqual(dist(center, P), radius, TOLERANCE.equalLength);
            });
          };
          if (positions && (!onCircle(names[0]) || !onCircle(names[1]) ||
            !onCircle(names[2]) || !onCircle(names[3]))) {
            push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_EQUAL_ARC_UNRESOLVED',
              '等弧约束中的点不在同一圆或已有圆上', refs));
          }
          if (positions) {
            const arcOf = (a, b) => {
              for (const circle of circles) {
                const center = positionOf(positions, refName(circle.refs && circle.refs.center));
                const radius = Number(circle.params && circle.params.radius);
                const A = positionOf(positions, a);
                const B = positionOf(positions, b);
                if (!center || !A || !B || !Number.isFinite(radius)) continue;
                if (!nearlyEqual(dist(center, A), radius, TOLERANCE.equalLength) ||
                  !nearlyEqual(dist(center, B), radius, TOLERANCE.equalLength)) continue;
                const angle = Math.abs(normalizeAngle(
                  Math.atan2(B.y - center.y, B.x - center.x) -
                  Math.atan2(A.y - center.y, A.x - center.x)
                ));
                return { radius, angle };
              }
              return null;
            };
            const arc1 = arcOf(names[0], names[1]);
            const arc2 = arcOf(names[2], names[3]);
            if (arc1 && arc2) {
              if (!nearlyEqual(arc1.radius, arc2.radius, TOLERANCE.equalLength)) {
                push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_EQUAL_ARC_UNSATISFIED',
                  '等弧约束对应的两圆半径不同', refs));
              } else if (Math.abs(arc1.angle - arc2.angle) > TOLERANCE.arcAngle) {
                push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_EQUAL_ARC_UNSATISFIED',
                  '等弧约束对应的两段圆心角不相等', refs));
              }
            }
          }
          break;
        }
        default:
          break;
      }
    });

    // 等长关系与已知长度是否矛盾
    const groups = new Map();
    knownLengths.forEach((value, key) => {
      const root = dsu.find(key);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push({ value, key });
    });
    groups.forEach((items) => {
      if (items.length < 2) return;
      const values = items.map((item) => item.value);
      const min = Math.min(...values);
      const max = Math.max(...values);
      if (max - min > TOLERANCE.equalLength) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_EQUAL_LENGTH_CONFLICT',
          `等长关系与已知长度矛盾：${items.map((item) => item.key.replace('|', '')).join('、')}`,
          items.map((item) => item.key)));
      }
    });

    // 三角形三边长度约束是否违反三角形不等式
    shapeObjects(doc).forEach((shape) => {
      if (!isPolygonShape(shape)) return;
      const names = polygonPoints(shape);
      if (names.length !== 3) return;
      const keys = [pairKey(names[0], names[1]), pairKey(names[1], names[2]), pairKey(names[2], names[0])];
      if (!keys.every((key) => knownLengths.has(key))) return;
      const values = keys.map((key) => knownLengths.get(key));
      if (values[0] + values[1] <= values[2] + TOLERANCE.triangleInequality ||
        values[1] + values[2] <= values[0] + TOLERANCE.triangleInequality ||
        values[2] + values[0] <= values[1] + TOLERANCE.triangleInequality) {
        push(result(STATUS.CONFLICT, LEVEL.ERROR, 'CONSTRAINT_TRIANGLE_INEQUALITY',
          `三角形 ${names.join('')} 的三边长度不满足三角形不等式`, names));
      }
    });

    // 等长约束本身的引用点是否已解析
    equalLengthPairs.forEach((pair) => {
      if (!positions) return;
      const names = pair.refs;
      if (names.some((name) => !positionOf(positions, name))) {
        push(result(STATUS.UNRESOLVED, LEVEL.ERROR, 'CONSTRAINT_UNRESOLVED',
          '等长约束中的点坐标无法确定', names));
      }
    });
  }

  function finish(results) {
    const has = (status) => results.some((item) => item.status === status);
    let status = STATUS.VALID;
    if (has(STATUS.CONFLICT)) status = STATUS.CONFLICT;
    else if (has(STATUS.UNRESOLVED)) status = STATUS.UNRESOLVED;
    else if (has(STATUS.PENDING)) status = STATUS.PENDING;
    else if (has(STATUS.UNDERCONSTRAINED)) status = STATUS.UNDERCONSTRAINED;

    const level = status === STATUS.CONFLICT || status === STATUS.UNRESOLVED
      ? LEVEL.ERROR
      : status === STATUS.VALID ? LEVEL.INFO : LEVEL.WARNING;
    const message = status === STATUS.VALID
      ? '构造有效，未发现退化或冲突'
      : status === STATUS.UNDERCONSTRAINED
        ? '构造有效，但存在自由参数，结果不是唯一确定的'
        : status === STATUS.PENDING
          ? '验证尚未完成：缺少坐标或求解条件'
          : status === STATUS.UNRESOLVED
            ? '存在无法确定的对象或依赖'
            : '存在几何冲突或退化图形';
    const summary = result(status, level, 'GEOMETRY_' + status.toUpperCase(), message, []);
    return {
      ok: status === STATUS.VALID || status === STATUS.UNDERCONSTRAINED,
      status,
      results,
      summary,
      errors: results.filter((item) => item.level === LEVEL.ERROR),
      warnings: results.filter((item) => item.level === LEVEL.WARNING)
    };
  }

  function validateDocument(doc, options) {
    const opts = options || {};
    const results = [];
    const seen = new Set();
    const push = (item) => {
      const key = item.code + '|' + item.refs.join(',') + '|' + item.message;
      if (seen.has(key)) return;
      seen.add(key);
      results.push(item);
    };

    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.objects)) {
      push(result(STATUS.CONFLICT, LEVEL.ERROR, 'INVALID_DOCUMENT',
        '项目文件不是有效的 GeometryDocument', []));
      return finish(results);
    }

    if (GeoCore && GeoCore.validateDocument) {
      GeoCore.validateDocument(doc).forEach((issue) => push(mapStructuralIssue(issue)));
    }

    const shapes = shapeObjects(doc);
    const positions = solvePositions(doc, opts, push);
    validatePoints(doc, shapes, positions, push, opts);
    validateShapes(doc, positions, push, opts);
    validateConstraints(doc, positions, shapes, push, opts);

    return finish(results);
  }

  return {
    STATUS,
    LEVEL,
    EPS,
    TOLERANCE,
    validateDocument,
    validatePoint(point, context) {
      const results = [];
      const seen = new Set();
      const push = (item) => {
        const key = item.code + '|' + item.refs.join(',') + '|' + item.message;
        if (seen.has(key)) return;
        seen.add(key);
        results.push(item);
      };
      const ctx = context || {};
      const points = (ctx.points || []).map((p) => Object.assign({ kind: 'point' }, p));
      const shapes = (ctx.shapes || []).map((s) => Object.assign({ kind: 'shape' }, s));
      const doc = { objects: points.concat(shapes), constraints: [] };
      const positions = normalizePositions(ctx.positions);
      validatePoints(doc, shapes, positions, push, ctx);
      return results;
    },
    checkSpecialShape,
    intersectionParams,
    shapeKindForPair
  };
});
