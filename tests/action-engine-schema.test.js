/* Action Engine 内置批量 Schema 预验证：依赖、清空、未知类型与事务 */
const path = require('path');
const ActionEngine = require(path.resolve(__dirname, '../js/core/action-engine.js'));
const ActionSchema = require(path.resolve(__dirname, '../js/core/action-schema.js'));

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

function createGeometryHarness() {
  const state = { points: new Map(), shapes: [], log: [], seq: 1 };
  const snapshot = () => ({
    points: [...state.points.entries()],
    shapes: JSON.parse(JSON.stringify(state.shapes)),
    log: state.log.slice(),
    seq: state.seq
  });
  const restore = (snap) => {
    state.points = new Map(snap.points);
    state.shapes = JSON.parse(JSON.stringify(snap.shapes));
    state.log = snap.log.slice();
    state.seq = snap.seq;
  };
  const context = () => ({
    points: new Map([...state.points.entries()]),
    shapes: state.shapes.map((shape) => ({
      id: shape.id,
      type: shape.type,
      a: shape.a,
      b: shape.b,
      center: shape.center,
      r: shape.r,
      pts: shape.pts
    }))
  });
  const engine = ActionEngine.create({
    schema: ActionSchema,
    context,
    snapshot,
    restore
  });
  engine.registerMany({
    createPoint(action) {
      if (state.points.has(action.name)) return { error: `点 ${action.name} 已存在` };
      state.points.set(action.name, 'fixed');
      state.log.push('point:' + action.name);
      return { message: `点 ${action.name}` };
    },
    createSegment(action) {
      if (!state.points.has(action.a) || !state.points.has(action.b)) {
        return { error: '线段端点不存在' };
      }
      state.shapes.push({ id: 's' + (state.seq++), type: 'segment', a: action.a, b: action.b });
      state.log.push('segment:' + action.a + action.b);
      return { message: `线段 ${action.a}${action.b}` };
    },
    clear() {
      state.points.clear();
      state.shapes.length = 0;
      state.log.push('clear');
      return { message: '已清空' };
    },
    fail() {
      state.log.push('fail');
      return { error: '故意失败' };
    },
    legacy(action) {
      state.log.push('legacy:' + action.command);
      return { message: '旧式执行' };
    }
  });
  return { engine, state };
}

test('批量依赖按执行顺序验证', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([
    { type: 'createPoint', name: 'A', x: 0, y: 0 },
    { type: 'createPoint', name: 'B', x: 4, y: 0 },
    { type: 'createSegment', a: 'A', b: 'B' }
  ], { context: { points: new Map(), shapes: [] } });
  assert(!res.preflight && res.errors.length === 0, JSON.stringify(res));
  assert(state.points.size === 2 && state.shapes.length === 1, JSON.stringify(state));
  assert(res.before && res.validated, JSON.stringify(res));
});

test('缺失引用在预验证阶段被拦截', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([{ type: 'createSegment', a: 'X', b: 'Y' }], {
    context: { points: new Map(), shapes: [] }
  });
  assert(res.preflight && /点 X 不存在/.test(res.errors[0].error), JSON.stringify(res));
  assert(state.points.size === 0 && state.shapes.length === 0 && state.log.length === 0,
    JSON.stringify(state));
});

test('clear 后不能引用已清空的点', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([
    { type: 'createPoint', name: 'A', x: 0, y: 0 },
    { type: 'createPoint', name: 'B', x: 1, y: 0 },
    { type: 'clear' },
    { type: 'createSegment', a: 'A', b: 'B' }
  ], { context: { points: new Map(), shapes: [] } });
  assert(res.preflight && /点 A 不存在/.test(res.errors[0].error), JSON.stringify(res));
  assert(res.errors[0].index === 3, JSON.stringify(res.errors));
  assert(state.log.length === 0, JSON.stringify(state.log));
});

test('未知 Action 类型在预验证阶段被拦截', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([
    { type: 'createPoint', name: 'A', x: 0, y: 0 },
    { type: 'notARealAction' }
  ], { context: { points: new Map(), shapes: [] } });
  assert(res.preflight && /未知 Action 类型/.test(res.errors[0].error), JSON.stringify(res));
  assert(res.errors[0].index === 1, JSON.stringify(res.errors));
  assert(state.points.size === 0 && state.log.length === 0, JSON.stringify(state));
});

test('缺少 Action 结构在预验证阶段被拦截', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([{}], { context: { points: new Map(), shapes: [] } });
  assert(res.preflight && /type/.test(res.errors[0].error), JSON.stringify(res));
  assert(state.log.length === 0);
});

test('原子模式处理器失败完整回滚', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([
    { type: 'createPoint', name: 'A', x: 0, y: 0 },
    { type: 'fail' },
    { type: 'createPoint', name: 'B', x: 1, y: 0 }
  ], { context: { points: new Map(), shapes: [] }, atomic: true });
  assert(res.rolledBack && res.added.length === 0, JSON.stringify(res));
  assert(state.points.size === 0 && state.log.length === 0, JSON.stringify(state));
});

test('非原子模式必须显式开启', () => {
  const { engine, state } = createGeometryHarness();
  const res = engine.execute([
    { type: 'createPoint', name: 'A', x: 0, y: 0 },
    { type: 'fail' }
  ], { context: { points: new Map(), shapes: [] }, atomic: false });
  assert(!res.rolledBack && res.atomic === false, JSON.stringify(res));
  assert(state.points.size === 1 && state.log.includes('point:A'), JSON.stringify(state));
});

test('普通 legacy Action 预验证失败，迁移标记可执行', () => {
  const { engine } = createGeometryHarness();
  let res = engine.execute([{ type: 'legacy', command: '三角形ABC' }], {
    context: { points: new Map(), shapes: [] }
  });
  assert(res.preflight && /旧项目迁移/.test(res.errors[0].error), JSON.stringify(res));

  res = engine.execute([{
    type: 'legacy',
    command: '三角形ABC',
    compat: 'legacy-migration'
  }], { context: { points: new Map(), shapes: [] } });
  assert(!res.preflight && res.errors.length === 0, JSON.stringify(res));
});

test('validateBatch 公开方法与执行预验证一致', () => {
  const { engine } = createGeometryHarness();
  const checked = engine.validateBatch([{ type: 'createSegment', a: 'X', b: 'Y' }], {
    points: new Map(),
    shapes: []
  });
  assert(!checked.ok && /点 X 不存在/.test(checked.errors[0].error), JSON.stringify(checked));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
