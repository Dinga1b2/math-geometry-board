/* 统一 Action 执行引擎单元测试：注册、批量执行、异常、原子回滚 */
const path = require('path');
const ActionEngine = require(path.resolve(__dirname, '../js/core/action-engine.js'));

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

function createHarness(extra) {
  const state = { value: 0, log: [] };
  const snapshot = () => JSON.parse(JSON.stringify(state));
  const restore = (snap) => {
    state.value = snap.value;
    state.log = snap.log.slice();
  };
  const schema = {
    validateBatch(actions) {
      const errors = [];
      actions.forEach((action, index) => {
        if (action && action.type === 'add' && !Number.isFinite(action.amount)) {
          errors.push({ index, line: 'add', error: 'amount 必须是有限数值' });
        }
      });
      return { ok: errors.length === 0, errors };
    }
  };
  const engine = ActionEngine.create(Object.assign({
    snapshot,
    restore,
    schema,
    context: () => ({ value: state.value })
  }, extra || {}));
  engine.registerMany({
    add(action) {
      state.value += action.amount;
      state.log.push('add:' + action.amount);
      return { message: `加 ${action.amount}` };
    },
    fail() {
      state.log.push('fail');
      return { error: '故意失败' };
    },
    boom() {
      state.log.push('boom');
      throw new Error('处理器异常');
    }
  });
  return { engine, state, snapshot, restore };
}

test('Action 注册与元数据', () => {
  const { engine } = createHarness();
  assert(engine.has('add') && engine.has('fail') && !engine.has('missing'));
  assert(engine.types().includes('add'));
  assert(engine.validate({ type: 'add' }).ok);
  assert(!engine.validate({}).ok);
  assert(!engine.validate({ type: 'missing' }).ok);
  assert(!engine.validate(null).ok);
});

test('批量执行按顺序运行并汇总消息', () => {
  const { engine, state } = createHarness();
  const res = engine.execute([{ type: 'add', amount: 2 }, { type: 'add', amount: 3 }]);
  assert(state.value === 5, '状态应为 5');
  assert(res.added.length === 2 && res.errors.length === 0);
  assert(res.executed === 2 && res.total === 2);
});

test('未知 Action 在预验证阶段拦截整批', () => {
  const { engine, state } = createHarness();
  let res = engine.execute([{ type: 'missing' }, { type: 'add', amount: 1 }]);
  assert(res.preflight, '应标记为预验证失败');
  assert(res.errors.length === 1 && /未知 Action/.test(res.errors[0].error));
  assert(res.added.length === 0);
  assert(state.value === 0, '未知 Action 不应执行任何后续 Action');

  res = engine.execute([{ type: 'fail' }]);
  assert(res.errors.length === 1 && /故意失败/.test(res.errors[0].error));

  res = engine.execute([{ type: 'boom' }]);
  assert(res.errors.length === 1 && /处理器异常/.test(res.errors[0].error));
});

test('Schema 预验证阻止缺参 Action 执行', () => {
  const { engine, state } = createHarness();
  const res = engine.execute([{ type: 'add' }]);
  assert(res.preflight && /amount/.test(res.errors[0].error), JSON.stringify(res));
  assert(state.value === 0, '缺参 Action 不应执行');

  const checked = engine.validateBatch([{ type: 'add' }]);
  assert(!checked.ok && checked.errors.length === 1, JSON.stringify(checked));
});

test('未配置 Schema 时拒绝执行', () => {
  let called = false;
  const engine = ActionEngine.create({ snapshot: () => null, restore: () => {} });
  engine.register('probe', () => {
    called = true;
    return { message: '执行了' };
  });
  const res = engine.execute([{ type: 'probe' }]);
  assert(res.preflight && /Schema/.test(res.errors[0].error), JSON.stringify(res));
  assert(!called, '未配置 Schema 时不应调用处理器');
});

test('调用参数不能替换已配置的 Schema', () => {
  const { engine, state } = createHarness();
  const res = engine.execute([{ type: 'add' }], {
    schema: { validateBatch: () => ({ ok: true, errors: [] }) }
  });
  assert(res.preflight && /amount/.test(res.errors[0].error), JSON.stringify(res));
  assert(state.value === 0);
});

test('原子模式失败后整批回滚', () => {
  const { engine, state } = createHarness();
  const res = engine.execute([
    { type: 'add', amount: 5 },
    { type: 'fail' },
    { type: 'add', amount: 9 }
  ], { atomic: true });
  assert(res.rolledBack, '应报告已回滚');
  assert(res.errors.length === 1);
  assert(res.added.length === 0, '回滚后不应保留成功消息');
  assert(state.value === 0, '状态应恢复');
  assert(state.log.length === 0, '副作用日志应恢复');
});

test('非原子模式保留部分成功结果', () => {
  const { engine, state } = createHarness();
  const res = engine.execute([{ type: 'add', amount: 5 }, { type: 'fail' }], { atomic: false });
  assert(!res.rolledBack);
  assert(state.value === 5);
  assert(res.added.length === 1 && res.errors.length === 1);
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
