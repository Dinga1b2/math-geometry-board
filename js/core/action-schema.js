/* NL2Geometry Action Schema：参数、语义与批次预验证 */
(function (root, factory) {
  let core = root.GeoCore || null;
  if (!core && typeof require === 'function') {
    try { core = require('./geo-core.js'); } catch (err) { core = null; }
  }
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoActionSchema = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  // 统一 EPS：与 GeoCore.EPS 同源，避免 Schema 判等与几何/验证阈值不一致
  const EPS = (GeoCore && Number.isFinite(GeoCore.EPS)) ? GeoCore.EPS : 1e-9;

  const NAME_RE = /^[A-Z]$/;
  const POINT_MODES = ['onSeg', 'onLine', 'onRay', 'onCircle', 'free'];
  const RELATION_KINDS = ['parallel', 'perpendicular'];
  const SHAPE_TYPES = [
    'rightTriangle', 'isoscelesTriangle', 'isoscelesRightTriangle', 'equilateralTriangle',
    'rectangle', 'square', 'parallelogram', 'rhombus',
    'trapezoid', 'rightTrapezoid', 'isoscelesTrapezoid'
  ];
  const MOVE_PATCH_KEYS = new Set([
    'name', 'type', 'color', 'manual', 'exactX', 'exactY',
    'x', 'y', 't', 'theta', 'radius', 'angle', 'r', 'phi', 'h', 'k', 'sign', 'side', 'distance',
    'a', 'b', 'c', 'd', 'center', 'v', 'p', 'from'
  ]);
  const MOVE_PATCH_NUMERIC_KEYS = [
    'x', 'y', 't', 'theta', 'radius', 'angle', 'r', 'phi', 'h', 'k', 'sign', 'side', 'distance'
  ];
  const MOVE_PATCH_REF_KEYS = ['a', 'b', 'c', 'd', 'center', 'v', 'p', 'from'];

  function upper(name) {
    return typeof name === 'string' ? name.toUpperCase() : '';
  }

  function validName(name) {
    return NAME_RE.test(upper(name));
  }

  function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function pointMap(input) {
    const map = new Map();
    if (input instanceof Map) {
      input.forEach((value, key) => map.set(upper(key), typeof value === 'string' ? value : ''));
      return map;
    }
    if (Array.isArray(input)) {
      input.forEach((p) => {
        if (p && p.name) map.set(upper(p.name), p.type || p.pointType || '');
      });
      return map;
    }
    if (input && typeof input === 'object') {
      Object.keys(input).forEach((key) => map.set(upper(key), input[key]));
    }
    return map;
  }

  function shapeList(input) {
    return (Array.isArray(input) ? input : []).map((shape) => Object.assign({}, shape, {
      type: shape && shape.type ? String(shape.type) : '',
      id: shape && shape.id !== undefined ? String(shape.id) : ''
    }));
  }

  function createContext(context) {
    const ctx = context || {};
    return {
      points: pointMap(ctx.points),
      shapes: shapeList(ctx.shapes),
      opaque: !!ctx.opaque
    };
  }

  function hasPoint(ctx, name) {
    return ctx.points.has(upper(name));
  }

  function requireName(action, field) {
    if (!validName(action[field])) return `参数 ${field} 必须是单个字母的点名`;
    return '';
  }

  function requirePoints(ctx, names, strict, label) {
    if (!strict) return '';
    for (const name of names) {
      if (!hasPoint(ctx, name)) return `${label || '依赖对象'}中的点 ${upper(name)} 不存在`;
    }
    return '';
  }

  function hasShape(ctx, type, a, b) {
    const A = upper(a);
    const B = upper(b);
    return ctx.shapes.some((s) => s.type === type &&
      ((upper(s.a) === A && upper(s.b) === B) || (upper(s.a) === B && upper(s.b) === A)));
  }

  function polygonSignature(points) {
    return points.map(upper).slice().sort().join('');
  }

  function hasPolygon(ctx, points) {
    const sig = polygonSignature(points);
    return ctx.shapes.some((s) => s.type === 'polygon' && polygonSignature(s.pts || []) === sig);
  }

  function hasCircle(ctx, center, radius) {
    const C = upper(center);
    return ctx.shapes.some((s) => s.type === 'circle' && upper(s.center) === C &&
      Math.abs(Number(s.r) - radius) < EPS);
  }

  function hasShapeId(ctx, id) {
    return ctx.shapes.some((s) => s.id === String(id));
  }

  function validateOne(action, ctx, strict) {
    if (!action || typeof action !== 'object' || Array.isArray(action)) {
      return { ok: false, error: 'Action 必须是对象' };
    }
    if (!action.type || typeof action.type !== 'string') {
      return { ok: false, error: 'Action 缺少 type' };
    }
    const type = action.type;
    let err = '';

    switch (type) {
      case 'legacy':
        if (action.compat !== 'legacy-migration') {
          return { ok: false, error: 'legacy Action 只能由旧项目迁移入口使用' };
        }
        if (!action.command || typeof action.command !== 'string' || !action.command.trim()) {
          return { ok: false, error: 'legacy Action 缺少 command' };
        }
        return { ok: true };

      case 'createPoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        const hasX = action.x !== undefined && action.x !== null;
        const hasY = action.y !== undefined && action.y !== null;
        if (hasX || hasY) {
          if (!finite(action.x) || !finite(action.y)) return { ok: false, error: '点坐标必须是有限数值' };
        }
        if (strict && hasPoint(ctx, action.name)) {
          return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        }
        return { ok: true };
      }

      case 'createFreePoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        const hasX = action.x !== undefined && action.x !== null;
        const hasY = action.y !== undefined && action.y !== null;
        if (hasX || hasY) {
          if (!finite(action.x) || !finite(action.y)) return { ok: false, error: '自由动点坐标必须是有限数值' };
        }
        if (strict && hasPoint(ctx, action.name)) {
          return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        }
        return { ok: true };
      }

      case 'createDynamicPoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        if (strict && hasPoint(ctx, action.name)) {
          return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        }
        if (!POINT_MODES.includes(action.mode)) return { ok: false, error: `不支持的动点类型：${action.mode}` };
        if (action.mode === 'onCircle') {
          err = requireName(action, 'center');
          if (err) return { ok: false, error: err };
          if (upper(action.center) === upper(action.name)) return { ok: false, error: '动点不能与圆心重名' };
          if (strict) {
            if (!hasPoint(ctx, action.center)) return { ok: false, error: `圆心 ${upper(action.center)} 不存在` };
            if (!ctx.shapes.some((s) => s.type === 'circle' && upper(s.center) === upper(action.center))) {
              return { ok: false, error: `圆 ${upper(action.center)} 不存在` };
            }
          }
        } else if (action.mode === 'free') {
          const hasX = action.x !== undefined && action.x !== null;
          const hasY = action.y !== undefined && action.y !== null;
          if ((hasX || hasY) && (!finite(action.x) || !finite(action.y))) {
            return { ok: false, error: '自由动点坐标必须是有限数值' };
          }
        } else {
          for (const field of ['a', 'b']) {
            err = requireName(action, field);
            if (err) return { ok: false, error: err };
          }
          if (upper(action.a) === upper(action.b)) return { ok: false, error: '动点所在线的两个定义点不能相同' };
          if (upper(action.name) === upper(action.a) || upper(action.name) === upper(action.b)) {
            return { ok: false, error: '动点不能与定义点重名' };
          }
          err = requirePoints(ctx, [action.a, action.b], strict, '动点所在线');
          if (err) return { ok: false, error: err };
        }
        return { ok: true };
      }

      case 'createSegment':
      case 'createLine':
      case 'createRay': {
        for (const field of ['a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b)) return { ok: false, error: '需要两个不同的点' };
        err = requirePoints(ctx, [action.a, action.b], strict, '线对象');
        if (err) return { ok: false, error: err };
        const shapeType = type === 'createSegment' ? 'segment' : type === 'createLine' ? 'line' : 'ray';
        if (strict && hasShape(ctx, shapeType, action.a, action.b)) {
          return { ok: false, error: `${shapeType === 'segment' ? '线段' : shapeType === 'line' ? '直线' : '射线'} ${upper(action.a)}${upper(action.b)} 已存在` };
        }
        return { ok: true };
      }

      case 'createPolygon': {
        const points = action.points;
        if (!Array.isArray(points) || points.length < 3) return { ok: false, error: '多边形至少需要 3 个顶点' };
        if (new Set(points.map(upper)).size !== points.length) return { ok: false, error: '多边形顶点不能重名' };
        for (const name of points) {
          if (!validName(name)) return { ok: false, error: `顶点 ${name} 必须是单个字母的点名` };
        }
        err = requirePoints(ctx, points, strict, '多边形顶点');
        if (err) return { ok: false, error: err };
        if (strict && hasPolygon(ctx, points)) return { ok: false, error: `多边形 ${points.map(upper).join('')} 已存在` };
        return { ok: true };
      }

      case 'createCircle': {
        err = requireName(action, 'center');
        if (err) return { ok: false, error: err };
        err = requirePoints(ctx, [action.center], strict, '圆心');
        if (err) return { ok: false, error: err };
        if (!finite(action.radius) || action.radius <= 0) return { ok: false, error: '圆的半径必须是大于 0 的有限数值' };
        if (strict && hasCircle(ctx, action.center, action.radius)) {
          return { ok: false, error: `圆 ${upper(action.center)}（半径 ${action.radius}）已存在` };
        }
        return { ok: true };
      }

      case 'createMidpoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        for (const field of ['a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b)) return { ok: false, error: '中点需要两个不同的点' };
        if (strict && hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        err = requirePoints(ctx, [action.a, action.b], strict, '中点');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'createIntersection': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        const refs = [action.a, action.b, action.c, action.d];
        for (const field of ['a', 'b', 'c', 'd']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b) || upper(action.c) === upper(action.d)) {
          return { ok: false, error: '交点的每条直线需要两个不同的点' };
        }
        const lineA = [upper(action.a), upper(action.b)].sort().join('');
        const lineB = [upper(action.c), upper(action.d)].sort().join('');
        if (lineA === lineB) return { ok: false, error: '两条直线不能是同一条' };
        if (refs.map(upper).includes(upper(action.name))) return { ok: false, error: '交点名称不能与定义点重复' };
        if (strict && hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        err = requirePoints(ctx, refs, strict, '交点');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'createFoot': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        for (const field of ['from', 'a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b)) return { ok: false, error: '垂足所在的直线需要两个不同的点' };
        if (action.scope !== undefined && action.scope !== null &&
          action.scope !== 'line' && action.scope !== 'segment') {
          return { ok: false, error: '垂足范围语义 scope 必须是 line 或 segment' };
        }
        if (strict && hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        err = requirePoints(ctx, [action.from, action.a, action.b], strict, '垂足');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'createBisectorPoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        for (const field of ['v', 'a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        const names = [action.v, action.a, action.b].map(upper);
        if (new Set(names).size !== 3) return { ok: false, error: '角平分线需要三个不同的点' };
        if (strict && hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 已存在` };
        err = requirePoints(ctx, names, strict, '角平分线');
        if (err) return { ok: false, error: err };
        if (action.distance !== undefined && (!finite(action.distance) || action.distance <= 0)) {
          return { ok: false, error: '角平分点距离必须是大于 0 的有限数值' };
        }
        return { ok: true };
      }

      case 'setDistance': {
        for (const field of ['a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b)) return { ok: false, error: '定长需要两个不同的点' };
        if (!finite(action.value) || action.value <= 0) return { ok: false, error: '线段长度必须是大于 0 的有限数值' };
        err = requirePoints(ctx, [action.a, action.b], strict, '定长');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'setAngle': {
        for (const field of ['a', 'v', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (new Set([action.a, action.v, action.b].map(upper)).size !== 3) {
          return { ok: false, error: '定角需要三个不同的点' };
        }
        if (!finite(action.value) || action.value <= 0 || action.value >= 180) {
          return { ok: false, error: '角度必须在 0° 到 180° 之间' };
        }
        err = requirePoints(ctx, [action.a, action.v, action.b], strict, '定角');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'setGivenAngle': {
        for (const field of ['a', 'v', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (new Set([action.a, action.v, action.b].map(upper)).size !== 3) {
          return { ok: false, error: '已知角需要三个不同的点' };
        }
        if (!finite(action.value) || action.value <= 0 || action.value >= 180) {
          return { ok: false, error: '已知角必须在 0° 到 180° 之间' };
        }
        err = requirePoints(ctx, [action.a, action.v, action.b], strict, '已知角');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'assertAngle': {
        for (const field of ['a', 'v', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (new Set([action.a, action.v, action.b].map(upper)).size !== 3) {
          return { ok: false, error: '角度断言需要三个不同的点' };
        }
        if (!finite(action.value) || action.value <= 0 || action.value >= 180) {
          return { ok: false, error: '角度断言必须在 0° 到 180° 之间' };
        }
        err = requirePoints(ctx, [action.a, action.v, action.b], strict, '角度断言');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'setEqualSegments':
      case 'setEqualArcs': {
        const names = [action.a, action.b, action.c, action.d];
        for (const field of ['a', 'b', 'c', 'd']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b) || upper(action.c) === upper(action.d)) {
          return { ok: false, error: '等长/等弧的每条线段需要两个不同的点' };
        }
        if ([action.a, action.b].map(upper).sort().join('') === [action.c, action.d].map(upper).sort().join('')) {
          return { ok: false, error: '两条线段不能是同一条' };
        }
        err = requirePoints(ctx, names, strict, type === 'setEqualSegments' ? '等长' : '等弧');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'addRelation': {
        if (!RELATION_KINDS.includes(action.kind)) return { ok: false, error: '关系类型必须是平行或垂直' };
        const names = [action.a, action.b, action.c, action.d];
        for (const field of ['a', 'b', 'c', 'd']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b) || upper(action.c) === upper(action.d)) {
          return { ok: false, error: '关系中的线段需要两个不同的点' };
        }
        err = requirePoints(ctx, names, strict, '平行/垂直关系');
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      case 'setShape': {
        if (!action.shapeType || typeof action.shapeType !== 'string') return { ok: false, error: '缺少特殊图形类型' };
        if (!SHAPE_TYPES.includes(action.shapeType)) return { ok: false, error: `不支持的特殊图形：${action.shapeType}` };
        const points = action.points;
        if (!Array.isArray(points) || (points.length !== 3 && points.length !== 4)) {
          return { ok: false, error: '特殊图形需要 3 或 4 个顶点' };
        }
        if (new Set(points.map(upper)).size !== points.length) return { ok: false, error: '特殊图形顶点不能重名' };
        for (const name of points) {
          if (!validName(name)) return { ok: false, error: `顶点 ${name} 必须是单个字母的点名` };
        }
        return { ok: true };
      }

      case 'showAngle': {
        for (const field of ['a', 'v', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (new Set([action.a, action.v, action.b].map(upper)).size !== 3) {
          return { ok: false, error: '角需要三个不同的点' };
        }
        return { ok: true };
      }

      case 'showLength': {
        for (const field of ['a', 'b']) {
          err = requireName(action, field);
          if (err) return { ok: false, error: err };
        }
        if (upper(action.a) === upper(action.b)) return { ok: false, error: '线段需要两个不同的点' };
        return { ok: true };
      }

      case 'setColor': {
        if (!action.color || typeof action.color !== 'string') return { ok: false, error: '缺少颜色值' };
        if (action.targetKind === 'point') {
          err = requireName(action, 'name');
          if (err) return { ok: false, error: err };
          if (strict && !hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 不存在` };
        } else if (action.targetKind === 'shape') {
          if (action.id === undefined || action.id === null || action.id === '') return { ok: false, error: '缺少图形 id' };
          if (strict && !hasShapeId(ctx, action.id)) return { ok: false, error: `图形 ${action.id} 不存在` };
        } else {
          return { ok: false, error: 'setColor 的 targetKind 必须是 point 或 shape' };
        }
        return { ok: true };
      }

      case 'movePoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        const patch = action.patch;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          return { ok: false, error: '缺少点位置数据' };
        }
        if (strict && !hasPoint(ctx, action.name)) {
          return { ok: false, error: `点 ${upper(action.name)} 不存在` };
        }
        for (const key of Object.keys(patch)) {
          if (!MOVE_PATCH_KEYS.has(key)) {
            return { ok: false, error: `点位置数据包含不支持的字段：${key}` };
          }
        }
        if (patch.name !== undefined && upper(patch.name) !== upper(action.name)) {
          return { ok: false, error: 'movePoint 不能修改点名称' };
        }
        const existingType = ctx.points.get(upper(action.name));
        if (patch.type !== undefined) {
          if (typeof patch.type !== 'string' || !patch.type) return { ok: false, error: '点类型不合法' };
          if (strict && existingType && patch.type !== existingType) {
            return { ok: false, error: 'movePoint 不能修改点类型' };
          }
        }
        if ((patch.x !== undefined || patch.y !== undefined) &&
          (patch.x === undefined || patch.y === undefined)) {
          return { ok: false, error: 'movePoint 的 x 与 y 必须同时提供' };
        }
        for (const key of MOVE_PATCH_NUMERIC_KEYS) {
          if (patch[key] === undefined) continue;
          if (!finite(patch[key])) return { ok: false, error: `点参数 ${key} 必须为有限数值` };
          if ((key === 'radius' || key === 'r' || key === 'distance') && !(patch[key] > 0)) {
            return { ok: false, error: `点参数 ${key} 必须大于 0` };
          }
        }
        for (const key of MOVE_PATCH_REF_KEYS) {
          if (patch[key] === undefined) continue;
          if (typeof patch[key] !== 'string' || !validName(patch[key])) {
            return { ok: false, error: `点位置数据的引用 ${key} 必须为合法的单字母点名` };
          }
          if (upper(patch[key]) === upper(action.name)) {
            return { ok: false, error: '点不能引用自身' };
          }
          if (strict && !hasPoint(ctx, patch[key])) {
            return { ok: false, error: `点位置数据的引用${key} 引用了不存在的点 ${upper(patch[key])}` };
          }
        }
        if (patch.manual !== undefined && typeof patch.manual !== 'boolean') {
          return { ok: false, error: '点位置数据的 manual 必须为布尔值' };
        }
        if (patch.color !== undefined && typeof patch.color !== 'string') {
          return { ok: false, error: '点位置数据的颜色必须为字符串' };
        }
        for (const key of ['exactX', 'exactY']) {
          if (patch[key] !== undefined &&
            typeof patch[key] !== 'string' &&
            !(typeof patch[key] === 'number' && Number.isFinite(patch[key]))) {
            return { ok: false, error: `点位置数据的 ${key} 必须为字符串或有限数值` };
          }
        }
        return { ok: true };
      }

      case 'deletePoint': {
        err = requireName(action, 'name');
        if (err) return { ok: false, error: err };
        if (strict && !hasPoint(ctx, action.name)) return { ok: false, error: `点 ${upper(action.name)} 不存在` };
        return { ok: true };
      }

      case 'deleteShape': {
        if (action.id === undefined || action.id === null || action.id === '') return { ok: false, error: '缺少图形 id' };
        if (strict && !hasShapeId(ctx, action.id)) return { ok: false, error: `图形 ${action.id} 不存在` };
        return { ok: true };
      }

      case 'deleteCondition': {
        if (action.id === undefined || action.id === null || action.id === '') return { ok: false, error: '缺少条件 id' };
        return { ok: true };
      }

      case 'deleteConditionByKey': {
        if (!action.kind) return { ok: false, error: '缺少条件类型' };
        return { ok: true };
      }

      case 'chordPerpendicular': {
        if (!action.radius || !action.chord) return { ok: false, error: '弦与垂径构造缺少半径或弦长' };
        if (action.names !== undefined && action.names !== null) {
          if (!Array.isArray(action.names) || action.names.length !== 5) {
            return { ok: false, error: '弦与垂径构造需要 5 个点名' };
          }
          if (new Set(action.names.map(upper)).size !== 5) {
            return { ok: false, error: '弦与垂径构造的点名不能重复' };
          }
        }
        return { ok: true };
      }

      case 'inscribed306090': {
        if (!finite(action.L) || action.L <= 0) return { ok: false, error: '内接三角形的边长必须是大于 0 的有限数值' };
        if (!finite(action.d) || action.d < 0) return { ok: false, error: '内接三角形参数必须是非负有限数值' };
        return { ok: true };
      }

      case 'clear':
        return { ok: true };

      default:
        /* 未在 Schema 中声明的 Action 交由 Action Engine 的注册表与处理器验证 */
        return { ok: true };
    }
  }

  function applyShadow(action, ctx) {
    const type = action.type;
    if (type === 'legacy') {
      ctx.opaque = true;
      return;
    }
    if (type === 'clear') {
      ctx.points.clear();
      ctx.shapes.length = 0;
      return;
    }
    if (type === 'createPoint') {
      ctx.points.set(upper(action.name), 'fixed');
      return;
    }
    if (type === 'createFreePoint') {
      ctx.points.set(upper(action.name), 'free');
      return;
    }
    if (type === 'createDynamicPoint') {
      ctx.points.set(upper(action.name), action.mode || 'onSeg');
      return;
    }
    if (type === 'createMidpoint') {
      ctx.points.set(upper(action.name), 'mid');
      return;
    }
    if (type === 'createIntersection') {
      ctx.points.set(upper(action.name), 'inter');
      return;
    }
    if (type === 'createFoot') {
      ctx.points.set(upper(action.name), 'foot');
      return;
    }
    if (type === 'createBisectorPoint') {
      ctx.points.set(upper(action.name), 'bisectorPt');
      return;
    }
    if (type === 'createSegment' || type === 'createLine' || type === 'createRay') {
      const shapeType = type === 'createSegment' ? 'segment' : type === 'createLine' ? 'line' : 'ray';
      ctx.shapes.push({ type: shapeType, a: upper(action.a), b: upper(action.b) });
      return;
    }
    if (type === 'createCircle') {
      ctx.shapes.push({ type: 'circle', center: upper(action.center), r: action.radius });
      return;
    }
    if (type === 'createPolygon') {
      ctx.shapes.push({ type: 'polygon', pts: (action.points || []).map(upper) });
      return;
    }
    if (type === 'setShape') {
      const pts = (action.points || []).map(upper);
      pts.forEach((name) => { if (!ctx.points.has(name)) ctx.points.set(name, 'fixed'); });
      const sig = polygonSignature(pts);
      const existing = ctx.shapes.find((s) => s.type === 'polygon' && polygonSignature(s.pts || []) === sig);
      if (existing) existing.shapeType = action.shapeType;
      else ctx.shapes.push({ type: 'polygon', pts, shapeType: action.shapeType });
      return;
    }
    if (type === 'showAngle') {
      [action.a, action.v, action.b].forEach((name) => {
        const key = upper(name);
        if (!ctx.points.has(key)) ctx.points.set(key, 'fixed');
      });
      return;
    }
    if (type === 'deletePoint') {
      const name = upper(action.name);
      ctx.points.delete(name);
      ctx.shapes = ctx.shapes.filter((s) => {
        if (s.pts) return !s.pts.map(upper).includes(name);
        return upper(s.a) !== name && upper(s.b) !== name && upper(s.center) !== name;
      });
      return;
    }
    if (type === 'deleteShape') {
      ctx.shapes = ctx.shapes.filter((s) => s.id !== String(action.id));
      return;
    }
    if (type === 'setGivenAngle') {
      [action.a, action.v, action.b].forEach((name) => {
        const key = upper(name);
        if (key && !ctx.points.has(key)) ctx.points.set(key, 'fixed');
      });
      return;
    }
    if (type === 'chordPerpendicular') {
      if (Array.isArray(action.names) && action.names.length === 5) {
        action.names.forEach((name) => ctx.points.set(upper(name), 'fixed'));
      } else {
        /* 未指定点名时由处理器按当前画布自动命名，后续存在性检查退化为宽松模式 */
        ctx.opaque = true;
      }
      return;
    }
    if (type === 'inscribed306090') {
      ['A', 'B', 'C', 'D', 'E', 'F'].forEach((name) => ctx.points.set(name, 'fixed'));
    }
  }

  function validateBatch(actions, context) {
    const list = actions == null ? [] : (Array.isArray(actions) ? actions : [actions]);
    const ctx = createContext(context);
    const errors = [];
    list.forEach((action, index) => {
      /* autoPoints 声明该 Action 会按既有语义自动补建的点，预验证时先行计入 */
      const auto = action && Array.isArray(action.autoPoints) ? action.autoPoints : [];
      auto.forEach((name) => {
        if (name && !ctx.points.has(upper(name))) ctx.points.set(upper(name), 'auto');
      });
      const strict = !ctx.opaque;
      const result = validateOne(action, ctx, strict);
      if (!result.ok) {
        errors.push({
          index,
          line: (action && (action.raw || action.command || action.type)) || '操作',
          error: result.error,
          action: action || null
        });
        return;
      }
      applyShadow(action, ctx);
    });
    return { ok: errors.length === 0, errors };
  }

  function validate(action, context) {
    const result = validateOne(action, createContext(context), true);
    return result;
  }

  return {
    validate,
    validateBatch,
    createContext,
    EPS,
    SHAPE_TYPES,
    POINT_MODES
  };
});
