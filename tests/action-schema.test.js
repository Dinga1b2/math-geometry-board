/* Action Schema 单元测试：参数、语义、依赖与批次预验证 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const Schema = require(path.join(ROOT, 'js/core/action-schema.js'));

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

function context() {
  return {
    points: { A: 'fixed', B: 'fixed', O: 'fixed' },
    shapes: [
      { id: 's1', type: 'segment', a: 'A', b: 'B' },
      { id: 's2', type: 'circle', center: 'O', r: 3 }
    ]
  };
}

function messages(result) {
  return (result.errors || []).map((e) => e.error).join(' | ');
}

test('批次预验证允许引用前序 Action 创建的点', () => {
  const res = Schema.validateBatch([
    { type: 'createPoint', name: 'C', x: 1, y: 2 },
    { type: 'createSegment', a: 'B', b: 'C' },
    { type: 'createMidpoint', name: 'M', a: 'A', b: 'C' }
  ], context());
  assert(res.ok, messages(res));
});

test('引用不存在的点会阻止整批', () => {
  const res = Schema.validateBatch([
    { type: 'createPoint', name: 'C', x: 1, y: 2 },
    { type: 'createSegment', a: 'C', b: 'Q' }
  ], context());
  assert(!res.ok && /点 Q 不存在/.test(messages(res)), messages(res));
  assert(res.errors.length === 1 && res.errors[0].index === 1, JSON.stringify(res.errors));
});

test('批次内点名重复会报错', () => {
  const res = Schema.validateBatch([
    { type: 'createPoint', name: 'C', x: 1, y: 2 },
    { type: 'createPoint', name: 'C', x: 3, y: 4 }
  ], context());
  assert(!res.ok && /点 C 已存在/.test(messages(res)), messages(res));
});

test('重复线段与重复圆会报错', () => {
  let res = Schema.validateBatch([{ type: 'createSegment', a: 'B', b: 'A' }], context());
  assert(!res.ok && /已存在/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'createCircle', center: 'O', radius: 3 }], context());
  assert(!res.ok && /已存在/.test(messages(res)), messages(res));
});

test('半径与角度范围校验', () => {
  let res = Schema.validateBatch([{ type: 'createCircle', center: 'O', radius: 0 }], context());
  assert(!res.ok && /半径/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'createCircle', center: 'O', radius: -2 }], context());
  assert(!res.ok && /半径/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'setAngle', a: 'A', v: 'O', b: 'B', value: 180 }], context());
  assert(!res.ok && /0° 到 180°/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'setAngle', a: 'A', v: 'O', b: 'B', value: 0 }], context());
  assert(!res.ok && /0° 到 180°/.test(messages(res)), messages(res));
});

test('交点要求四条不同的定义线', () => {
  let res = Schema.validateBatch([{
    type: 'createIntersection', name: 'P', a: 'A', b: 'B', c: 'B', d: 'A'
  }], context());
  assert(!res.ok && /同一条/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{
    type: 'createIntersection', name: 'A', a: 'A', b: 'B', c: 'B', d: 'O'
  }], context());
  assert(!res.ok && /名称不能/.test(messages(res)), messages(res));
});

test('clear 后引用已清空的点会报错', () => {
  const res = Schema.validateBatch([
    { type: 'clear' },
    { type: 'createSegment', a: 'A', b: 'B' }
  ], context());
  assert(!res.ok && /点 A 不存在/.test(messages(res)), messages(res));
});

test('legacy 兼容层后续引用不再做严格存在性预判', () => {
  const res = Schema.validateBatch([
    { type: 'legacy', command: '三角形XYZ', compat: 'legacy-migration' },
    { type: 'createSegment', a: 'X', b: 'Y' }
  ], context());
  assert(res.ok, messages(res));
});

test('普通 legacy Action 在预验证阶段被拒绝', () => {
  const res = Schema.validateBatch([
    { type: 'legacy', command: '三角形XYZ' }
  ], context());
  assert(!res.ok && /旧项目迁移/.test(messages(res)), messages(res));
});

test('特殊图形允许自动生成缺失顶点', () => {
  const res = Schema.validateBatch([{
    type: 'setShape', shapeType: 'equilateralTriangle', points: ['A', 'B', 'C']
  }], context());
  assert(res.ok, messages(res));
});

test('单个 Action 校验暴露具体参数错误', () => {
  assert(!Schema.validate({ type: 'createSegment', a: 'A' }, context()).ok);
  assert(!Schema.validate({ type: 'createPoint', name: 'AA', x: 0, y: 0 }, context()).ok);
  assert(Schema.validate({ type: 'createPoint', name: 'C', x: 0, y: 0 }, context()).ok);
});

test('角度断言要求三个已有点且不自动补点', () => {
  let res = Schema.validateBatch([{ type: 'assertAngle', a: 'A', v: 'O', b: 'B', value: 60 }], context());
  assert(res.ok, messages(res));
  res = Schema.validateBatch([{ type: 'assertAngle', a: 'A', v: 'O', b: 'C', value: 60 }], context());
  assert(!res.ok && /角度断言中的点 C 不存在/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'assertAngle', a: 'A', v: 'O', b: 'B', value: 180 }], context());
  assert(!res.ok && /0° 到 180°/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'assertAngle', a: 'A', v: 'A', b: 'B', value: 60 }], context());
  assert(!res.ok && /三个不同的点/.test(messages(res)), messages(res));
});

test('createFoot 的 scope 仅允许 line/segment', () => {
  const base = { type: 'createFoot', name: 'C', from: 'A', a: 'B', b: 'O' };
  let res = Schema.validateBatch([base], context());
  assert(res.ok, messages(res));
  res = Schema.validateBatch([Object.assign({}, base, { scope: 'line' })], context());
  assert(res.ok, messages(res));
  res = Schema.validateBatch([Object.assign({}, base, { scope: 'segment' })], context());
  assert(res.ok, messages(res));
  res = Schema.validateBatch([Object.assign({}, base, { scope: 'ray' })], context());
  assert(!res.ok && /scope 必须是 line 或 segment/.test(messages(res)), messages(res));
});

test('movePoint patch 校验：仅允许移动字段、有限数值与合法引用', () => {
  let res = Schema.validateBatch([
    { type: 'movePoint', name: 'A', patch: { x: 2, y: 3, exactX: '2', exactY: '3' } }
  ], context());
  assert(res.ok, messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: NaN, y: 0 } }], context());
  assert(!res.ok && /有限数值/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, type: 'free' } }], context());
  assert(!res.ok && /不能修改点类型/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, evil: 1 } }], context());
  assert(!res.ok && /不支持的字段/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: 1 } }], context());
  assert(!res.ok && /x 与 y 必须同时提供/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, a: 'A' } }], context());
  assert(!res.ok && /不能引用自身/.test(messages(res)), messages(res));
  res = Schema.validateBatch([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, radius: -1 } }], context());
  assert(!res.ok && /大于 0/.test(messages(res)), messages(res));
});

console.log(failures.length ? '\n' + failures.length + ' FAILURE(S)' : '\nALL PASS  (' + passed + ' passed)');
if (failures.length) process.exit(1);
