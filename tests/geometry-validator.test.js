/* Geometry Validator 单元测试：退化图形、交点、垂足与约束冲突 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const Validator = require(path.join(ROOT, 'js/core/geometry-validator.js'));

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

function shape(shapeType, refs, params, type) {
  return {
    id: 's:s' + (shapeSeq++),
    kind: 'shape',
    shapeType,
    refs,
    params: params || {},
    color: '#111111',
    type: type || 'shape'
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
    metadata: { name: '验证测试' }
  };
}

function codes(result) {
  return (result.results || []).map((item) => item.code);
}

test('固定三角形构造有效', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 0, 3),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(res.status === 'valid', JSON.stringify(res));
  assert(res.ok, JSON.stringify(res.summary));
});

test('自由点使构造处于欠约束状态', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0, { pointType: 'free', params: { x: 0, y: 0 } })
  ]));
  assert(res.status === 'underconstrained', JSON.stringify(res));
  assert(codes(res).includes('UNDERCONSTRAINED_POINTS'), codes(res).join(','));
});

test('线段端点重合判定为退化', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 0, 0),
    shape('segment', { a: 'p:A', b: 'p:B' })
  ]));
  assert(res.status === 'conflict', JSON.stringify(res));
  assert(codes(res).includes('SEGMENT_DEGENERATE'), codes(res).join(','));
});

test('共线三角形面积为 0', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 2, 0),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(codes(res).includes('POLYGON_DEGENERATE'), codes(res).join(','));
});

test('多边形重复顶点', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 1),
    shape('polygon', { points: ['p:A', 'p:B', 'p:A'] })
  ]));
  assert(codes(res).includes('POLYGON_DUPLICATE_VERTEX'), codes(res).join(','));
});

test('自相交多边形', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 3), pt('C', 0, 4), pt('D', 4, 0),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C', 'p:D'] })
  ]));
  assert(codes(res).includes('POLYGON_SELF_INTERSECT'), codes(res).join(','));
});

test('非法圆半径', () => {
  const res = Validator.validateDocument(doc([
    pt('O', 0, 0),
    shape('circle', { center: 'p:O' }, { radius: 0 })
  ]));
  assert(codes(res).includes('CIRCLE_INVALID_RADIUS'), codes(res).join(','));
});

test('平行线没有交点', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 0, 1), pt('D', 1, 1),
    derived('E', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:D' })
  ]));
  assert(res.status === 'conflict', JSON.stringify(res));
  assert(codes(res).includes('INTERSECTION_PARALLEL'), codes(res).join(','));
});

test('线段交点落在线段范围外', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 2, -1), pt('D', 2, 1),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    shape('segment', { a: 'p:C', b: 'p:D' }),
    derived('E', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:D' })
  ]));
  assert(codes(res).includes('INTERSECTION_OUT_OF_RANGE'), codes(res).join(','));
});

test('垂足在直线上有效', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 1, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('D', 'foot', { from: 'p:C', a: 'p:A', b: 'p:B' })
  ]));
  assert(res.status === 'valid', JSON.stringify(res));
});

test('线段上的垂足超出范围', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 5, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('D', 'foot', { from: 'p:C', a: 'p:A', b: 'p:B' })
  ]));
  assert(codes(res).includes('FOOT_OUT_OF_RANGE'), codes(res).join(','));
});

test('同一条线段被指定不同定长', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 0)
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 3 },
    { id: 'k2', type: 'distance', refs: ['p:A', 'p:B'], value: 5 }
  ]));
  assert(codes(res).includes('CONSTRAINT_LENGTH_CONFLICT'), codes(res).join(','));
});

test('等长关系与已知长度矛盾', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 3, 0), pt('C', 0, 1), pt('D', 5, 1)
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 3 },
    { id: 'k2', type: 'distance', refs: ['p:C', 'p:D'], value: 5 },
    { id: 'k3', type: 'equal-length', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
  ]));
  assert(codes(res).includes('CONSTRAINT_EQUAL_LENGTH_CONFLICT'), codes(res).join(','));
});

test('三角形三边违反三角形不等式', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 3, 0),
    shape('polygon', { points: ['p:A', 'p:B', 'p:C'] })
  ], [
    { id: 'k1', type: 'distance', refs: ['p:A', 'p:B'], value: 1 },
    { id: 'k2', type: 'distance', refs: ['p:B', 'p:C'], value: 2 },
    { id: 'k3', type: 'distance', refs: ['p:C', 'p:A'], value: 3 }
  ]));
  assert(codes(res).includes('CONSTRAINT_TRIANGLE_INEQUALITY'), codes(res).join(','));
});

test('直角与定角冲突', () => {
  const res = Validator.validateDocument(doc([
    pt('V', 0, 0), pt('A', 1, 0), pt('B', 0, 1)
  ], [
    { id: 'k1', type: 'right-angle', refs: ['p:V', 'p:A', 'p:B'], value: 90 },
    { id: 'k2', type: 'angle', refs: ['p:A', 'p:V', 'p:B'], value: 60 }
  ]));
  assert(codes(res).includes('CONSTRAINT_ANGLE_CONFLICT'), codes(res).join(','));
});

test('平行与垂直同时作用于同一对线', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 0, 1), pt('D', 1, 1)
  ], [
    { id: 'k1', type: 'parallel', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
    { id: 'k2', type: 'perpendicular', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
  ]));
  assert(codes(res).includes('CONSTRAINT_RELATION_CONFLICT'), codes(res).join(','));
});

test('同一组顶点被指定为不同特殊图形', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 2, 0), pt('C', 2, 1), pt('D', 0, 1)
  ], [
    { id: 'k1', type: 'shape', shape: 'rectangle', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
    { id: 'k2', type: 'shape', shape: 'square', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
  ]));
  assert(codes(res).includes('CONSTRAINT_SHAPE_CONFLICT'), codes(res).join(','));
});

test('特殊图形实际不满足等边约束', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 0, 1),
    shape('equilateralTriangle', { points: ['p:A', 'p:B', 'p:C'] })
  ]));
  assert(codes(res).includes('SHAPE_CONSTRAINT_VIOLATED'), codes(res).join(','));
});

test('直角梯形合法', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('C', 2, 3), pt('D', 0, 3),
    shape('rightTrapezoid', { points: ['p:A', 'p:B', 'p:C', 'p:D'] })
  ]));
  assert(res.status === 'valid', JSON.stringify(res));
});

test('缺失引用导致无法确定', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 1, 0), pt('C', 0, 1),
    derived('E', 'inter', { a: 'p:A', b: 'p:B', c: 'p:C', d: 'p:Q' })
  ]));
  assert(res.status === 'unresolved', JSON.stringify(res));
  assert(codes(res).includes('MISSING_REFERENCE'), codes(res).join(','));
});

test('未启用坐标求解时返回 pending', () => {
  const res = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0),
    derived('M', 'mid', { a: 'p:A', b: 'p:B' })
  ]), { solvePositions: false });
  assert(res.status === 'pending', JSON.stringify(res));
  assert(codes(res).includes('POSITIONS_PENDING'), codes(res).join(','));
});

test('显式 scope=line 的垂足在内部/端点/延长线均合法，且与是否存在线段对象无关', () => {
  const cases = [
    { p: [2, 3], label: '内部' },
    { p: [0, 3], label: '端点A' },
    { p: [4, 3], label: '端点B' },
    { p: [6, 3], label: '延长线' }
  ];
  for (const item of cases) {
    const withSeg = Validator.validateDocument(doc([
      pt('A', 0, 0), pt('B', 4, 0), pt('C', item.p[0], item.p[1]),
      shape('segment', { a: 'p:A', b: 'p:B' }),
      derived('D', 'foot', { from: 'p:C', a: 'p:A', b: 'p:B' }, { scope: 'line' })
    ]));
    const withoutSeg = Validator.validateDocument(doc([
      pt('A', 0, 0), pt('B', 4, 0), pt('C', item.p[0], item.p[1]),
      derived('D', 'foot', { from: 'p:C', a: 'p:A', b: 'p:B' }, { scope: 'line' })
    ]));
    assert(!codes(withSeg).includes('FOOT_OUT_OF_RANGE'), `${item.label}(有线段)：` + codes(withSeg).join(','));
    assert(!codes(withoutSeg).includes('FOOT_OUT_OF_RANGE'), `${item.label}(无线段)：` + codes(withoutSeg).join(','));
    assert(withSeg.status === withoutSeg.status, `${item.label} 状态不一致：${withSeg.status} vs ${withoutSeg.status}`);
    assert(JSON.stringify(codes(withSeg)) === JSON.stringify(codes(withoutSeg)),
      `${item.label} 校验结果不一致：${codes(withSeg)} vs ${codes(withoutSeg)}`);
  }
});

test('显式 scope=segment 的垂足即使没有线段对象仍检查范围', () => {
  const cases = [
    { p: [2, 3], ok: true, label: '内部' },
    { p: [0, 3], ok: true, label: '端点A' },
    { p: [4, 3], ok: true, label: '端点B' },
    { p: [6, 3], ok: false, label: '延长线' },
    { p: [-2, 3], ok: false, label: '反向延长线' }
  ];
  for (const item of cases) {
    const res = Validator.validateDocument(doc([
      pt('A', 0, 0), pt('B', 4, 0), pt('C', item.p[0], item.p[1]),
      derived('D', 'foot', { from: 'p:C', a: 'p:A', b: 'p:B' }, { scope: 'segment' })
    ]));
    const has = codes(res).includes('FOOT_OUT_OF_RANGE');
    assert(has !== item.ok, `${item.label} 期望${item.ok ? '合法' : 'FOOT_OUT_OF_RANGE'}，实际：${codes(res).join(',')}`);
  }
});

test('缺少 scope 的旧文档仍按历史线段对象规则检查范围（兼容）', () => {
  const inside = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('P', 2, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('F', 'foot', { from: 'p:P', a: 'p:A', b: 'p:B' })
  ]));
  const outside = Validator.validateDocument(doc([
    pt('A', 0, 0), pt('B', 4, 0), pt('P', 6, 3),
    shape('segment', { a: 'p:A', b: 'p:B' }),
    derived('F', 'foot', { from: 'p:P', a: 'p:A', b: 'p:B' })
  ]));
  assert(!codes(inside).includes('FOOT_OUT_OF_RANGE'), codes(inside).join(','));
  assert(codes(outside).includes('FOOT_OUT_OF_RANGE'), codes(outside).join(','));
});

console.log(failures.length ? '\n' + failures.length + ' FAILURE(S)' : '\nALL PASS  (' + passed + ' passed)');
if (failures.length) process.exit(1);
