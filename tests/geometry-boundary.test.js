/* 阶段 4：几何边界、圆锥曲线式关系与约束组合测试 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const Validator = require(path.resolve(__dirname, '../js/core/geometry-validator.js'));
const GeoSolver = require(path.resolve(__dirname, '../js/core/geometry-solver.js'));
const GeoDSL = require(path.resolve(__dirname, '../js/core/dsl.js'));
const GeoNLActions = require(path.resolve(__dirname, '../js/nl/nl-actions.js'));
const GeoActionSchema = require(path.resolve(__dirname, '../js/core/action-schema.js'));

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

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}

function assertClose(actual, expected, eps, message) {
  assert(Math.abs(actual - expected) <= (eps === undefined ? 1e-9 : eps),
    (message || '数值不接近') + `：${actual} vs ${expected}`);
}

let shapeSeq = 1;
function pt(name, x, y, extra) {
  return Object.assign({
    id: 'p:' + name,
    kind: 'point',
    name,
    pointType: 'fixed',
    refs: {},
    params: { x, y },
    color: '#111111'
  }, extra || {});
}

function derived(name, pointType, refs, params) {
  return {
    id: 'p:' + name,
    kind: 'point',
    name,
    pointType,
    refs,
    params: params || {},
    color: '#111111'
  };
}

function shape(shapeType, refs, params) {
  return {
    id: 's:s' + (shapeSeq++),
    kind: 'shape',
    shapeType,
    refs,
    params: params || {},
    color: '#111111',
    type: 'shape'
  };
}

function doc(objects, constraints) {
  return {
    version: '2.0.0',
    objects,
    constraints: constraints || [],
    constructions: [],
    settings: { grid: true, axes: true, snap: false, snapInt: false, angleSnap: true },
    view: { cx: 0, cy: 0, scale: 70 },
    metadata: { name: '边界测试' }
  };
}

function codes(result) {
  return (result.results || []).map((item) => item.code);
}

/* ---------------- 5.1 圆与直线 ---------------- */

test('两圆相离、相交、外切、内切、同心、重合', () => {
  const O1 = { x: 0, y: 0 };
  const O2 = { x: 4, y: 0 };
  assert(GeoCore.circleCircleIntersections(O1, 1, { x: 10, y: 0 }, 2).length === 0, '相离');
  assert(GeoCore.circleCircleIntersections(O1, 3, O2, 3).length === 2, '相交');
  const external = GeoCore.circleCircleIntersections(O1, 2, O2, 2);
  assert(external.length === 1, '外切');
  assertClose(external[0].x, 2);
  assertClose(external[0].y, 0);
  const internal = GeoCore.circleCircleIntersections(O1, 5, { x: 3, y: 0 }, 2);
  assert(internal.length === 1, '内切');
  assertClose(internal[0].x, 5);
  assert(GeoCore.circleCircleIntersections(O1, 3, O1, 5).length === 0, '同心');
  assert(GeoCore.circleCircleIntersections(O1, 3, O1, 3).length === 0, '重合');
});

test('直线与圆相离、相切、相交', () => {
  const O = { x: 0, y: 0 };
  assert(GeoCore.circleLineIntersections(O, 1, { x: -2, y: 2 }, { x: 2, y: 2 }).length === 0, '相离');
  const tangent = GeoCore.circleLineIntersections(O, 1, { x: -2, y: 1 }, { x: 2, y: 1 });
  assert(tangent.length === 1, '相切');
  assertClose(tangent[0].x, 0);
  assertClose(tangent[0].y, 1);
  const cross = GeoCore.circleLineIntersections(O, 1, { x: -2, y: 0 }, { x: 2, y: 0 });
  assert(cross.length === 2, '相交');
  assertClose(Math.min(cross[0].x, cross[1].x), -1);
  assertClose(Math.max(cross[0].x, cross[1].x), 1);
});

/* ---------------- 5.2 线段与射线 ---------------- */

test('线段相交、平行与重合', () => {
  const hit = GeoCore.segmentIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 2, y: -2 }, { x: 2, y: 2 }
  );
  assert(hit.ok, JSON.stringify(hit));
  assertClose(hit.point.x, 2);
  const parallel = GeoCore.segmentIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 0, y: 1 }, { x: 4, y: 1 }
  );
  assert(!parallel.ok && parallel.reason === 'parallel', JSON.stringify(parallel));
  const coincident = GeoCore.segmentIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 1, y: 0 }, { x: 3, y: 0 }
  );
  assert(!coincident.ok && coincident.reason === 'coincident', JSON.stringify(coincident));
});

test('射线与线段相交、延长线相交但范围不相交', () => {
  const hitRes = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0),
    pt('C', 2, -1), pt('D', 2, 1),
    shape('ray', { a: 'p:A', b: 'p:B' }),
    shape('segment', { a: 'p:C', b: 'p:D' }),
    derived('P', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:D' })
  ]));
  assert(!codes(hitRes).includes('INTERSECTION_OUT_OF_RANGE'), codes(hitRes).join(','));

  const missRes = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0),
    pt('C', -2, -1), pt('D', -2, 1),
    shape('ray', { a: 'p:A', b: 'p:B' }),
    shape('segment', { a: 'p:C', b: 'p:D' }),
    derived('P', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:D' })
  ]));
  assert(codes(missRes).includes('INTERSECTION_OUT_OF_RANGE'), codes(missRes).join(','));
});

test('两条射线没有交点', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0),
    pt('C', 0, 1), pt('D', 1, 1),
    shape('ray', { a: 'p:A', b: 'p:B' }),
    shape('ray', { a: 'p:C', b: 'p:D' }),
    derived('P', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:D' })
  ]));
  assert(codes(res).includes('INTERSECTION_PARALLEL'), codes(res).join(','));
});

test('线段上的垂足在范围内与超出范围', () => {
  const inside = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('P', 2, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('F', 'foot', { from: 'p:P', a: 'p:A', b: 'p:B' })
  ]));
  assert(!codes(inside).includes('FOOT_OUT_OF_RANGE'), codes(inside).join(','));

  const outside = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('P', 6, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('F', 'foot', { from: 'p:P', a: 'p:A', b: 'p:B' })
  ]));
  assert(codes(outside).includes('FOOT_OUT_OF_RANGE'), codes(outside).join(','));
});

/* ---------------- 5.3 数值边界与统一容差 ---------------- */

test('统一 EPS 策略由 GeoCore 与 Validator 共享', () => {
  assert(Validator.EPS === Validator.TOLERANCE.length, 'Validator EPS 应等于长度容差');
  for (const key of Object.keys(GeoCore.TOLERANCE)) {
    assert(Validator.TOLERANCE[key] === GeoCore.TOLERANCE[key], '容差不一致：' + key);
  }
  assert(GeoCore.TOLERANCE.point > 0 && GeoCore.TOLERANCE.length > 0 &&
    GeoCore.TOLERANCE.area > 0 && GeoCore.TOLERANCE.angleDeg > 0, JSON.stringify(GeoCore.TOLERANCE));
});

test('DSL / NL / Action Schema 与 GeoCore 共享同一 EPS', () => {
  assert(GeoDSL.EPS === GeoCore.EPS, `DSL EPS=${GeoDSL.EPS} Core EPS=${GeoCore.EPS}`);
  assert(GeoNLActions.EPS === GeoCore.EPS, `NL EPS=${GeoNLActions.EPS} Core EPS=${GeoCore.EPS}`);
  assert(GeoActionSchema.EPS === GeoCore.EPS, `Schema EPS=${GeoActionSchema.EPS} Core EPS=${GeoCore.EPS}`);
});

test('求解器按 GeoCore.EPS 判定退化基线', () => {
  const build = (len) => new Map([
    ['A', { name: 'A', type: 'fixed', x: 0, y: 0 }],
    ['B', { name: 'B', type: 'fixed', x: len, y: 0 }],
    ['P', { name: 'P', type: 'rectD', a: 'A', b: 'B', h: 1 }]
  ]);
  const tiny = GeoSolver.solve(build(GeoCore.EPS * 0.5), GeoCore);
  assert(!tiny.get('P'), '短于 EPS 的基线不应解出坐标');
  const normal = GeoSolver.solve(build(GeoCore.EPS * 10), GeoCore);
  assert(normal.get('P') && Number.isFinite(normal.get('P').x),
    JSON.stringify(normal.get('P')));
});

test('近似共线与极小三角形', () => {
  const nearly = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 2, 1e-8),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(codes(nearly).includes('POLYGON_DEGENERATE'), codes(nearly).join(','));

  const tinyValid = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 2, 1e-3),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(tinyValid.status === 'valid', JSON.stringify(tinyValid.summary));
});

test('极短线段与极小圆半径', () => {
  const short = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1e-7, 0),
    shape('segment', { a: 'p:A', b: 'p:B' })
  ]));
  assert(codes(short).includes('SEGMENT_DEGENERATE'), codes(short).join(','));

  const shortOk = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1e-5, 0),
    shape('segment', { a: 'p:A', b: 'p:B' })
  ]));
  assert(!codes(shortOk).includes('SEGMENT_DEGENERATE'), codes(shortOk).join(','));

  const tinyCircle = Validator.validateDocument(doc([
    pt('O', 0, 0),
    shape('circle', { center: 'p:O' }, { radius: 1e-7 })
  ]));
  assert(codes(tinyCircle).includes('CIRCLE_INVALID_RADIUS'), codes(tinyCircle).join(','));

  const smallCircle = Validator.validateDocument(doc([
    pt('O', 0, 0),
    shape('circle', { center: 'p:O' }, { radius: 1e-4 })
  ]));
  assert(smallCircle.status === 'valid', JSON.stringify(smallCircle.summary));
});

test('极大坐标三角形仍能正确计算面积', () => {
  const base = 1e12;
  const res = Validator.validateDocument(doc([
    pt('A', base, base), pt('B', base + 4, base), pt('C', base, base + 3),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(res.status === 'valid', JSON.stringify(res.summary));
  assert(!codes(res).includes('POLYGON_DEGENERATE'), codes(res).join(','));
});

test('非有限坐标与浮点近相等', () => {
  const infinite = Validator.validateDocument(doc([
    pt('A', Infinity, 0)
  ]));
  assert(codes(infinite).includes('POINT_COORD_INVALID'), codes(infinite).join(','));

  const nearRectangle = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 4, 2 + 1e-9), pt('D', 0, 2),
    shape('rectangle', { points: ['p:A', 'p:B', 'p:C', 'p:D'] })
  ]));
  assert(!codes(nearRectangle).includes('SHAPE_CONSTRAINT_VIOLATED'),
    codes(nearRectangle).join(','));
});

/* ---------------- 5.4 约束组合 ---------------- */

test('同一个点被多个一致约束确定时有效', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 0), pt('C', 0, 4),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 3 },
    { id: 'k2', type: 'distance', refs: ['p:A', 'p:C'], value: 4 },
    { id: 'k3', type: 'distance', refs: ['p:B', 'p:C'], value: 5 },
    { id: 'k4', type: 'right-angle', refs: ['p:A', 'p:B', 'p:C'], value: 90 }
  ]));
  assert(res.status === 'valid', JSON.stringify(res.summary));
});

test('同一线段冲突定长与角度闭环冲突', () => {
  const lengths = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 0)
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 3 },
    { id: 'k2', type: 'given-distance', refs: ['p:A', 'p:B'], value: 5 }
  ]));
  assert(codes(lengths).includes('CONSTRAINT_LENGTH_CONFLICT'), codes(lengths).join(','));

  const angles = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 0, 3),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ], [
    { id: 'a1', type: 'angle', refs: ['p:B', 'p:A', 'p:C'], value: 90 },
    { id: 'a2', type: 'angle', refs: ['p:A', 'p:B', 'p:C'], value: 45 },
    { id: 'a3', type: 'angle', refs: ['p:A', 'p:C', 'p:B'], value: 45 }
  ]));
  const unsatisfied = codes(angles).filter((code) => code === 'CONSTRAINT_ANGLE_UNSATISFIED');
  assert(unsatisfied.length >= 2, codes(angles).join(','));
});

test('平行与垂直冲突、特殊图形与边长冲突', () => {
  const relation = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 0, 1), pt('D', 4, 1)
  ], [
    { id: 'r1', type: 'parallel', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
    { id: 'r2', type: 'perpendicular', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
  ]));
  assert(codes(relation).includes('CONSTRAINT_RELATION_CONFLICT'), codes(relation).join(','));

  const shapeConflict = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 2, 0), pt('C', 3, 1),
    shape('equilateralTriangle', { points: ['p:A', 'p:B', 'p:C'] })
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 2 },
    { id: 'k2', type: 'distance', refs: ['p:B', 'p:C'], value: 2 },
    { id: 'k3', type: 'distance', refs: ['p:A', 'p:C'], value: 2 }
  ]));
  assert(codes(shapeConflict).includes('SHAPE_CONSTRAINT_VIOLATED'), codes(shapeConflict).join(','));
  assert(codes(shapeConflict).includes('CONSTRAINT_LENGTH_UNSATISFIED'), codes(shapeConflict).join(','));
});

test('拖动自由点导致约束失效，撤销约束后恢复有效', () => {
  const constraints = [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 3 }
  ];
  const valid = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 0)
  ], constraints));
  assert(valid.status === 'valid', JSON.stringify(valid.summary));

  const dragged = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0)
  ], constraints));
  assert(codes(dragged).includes('CONSTRAINT_LENGTH_UNSATISFIED'), codes(dragged).join(','));

  const undone = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0)
  ], []));
  assert(undone.status === 'valid', JSON.stringify(undone.summary));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
