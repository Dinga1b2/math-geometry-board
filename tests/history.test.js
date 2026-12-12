/* 历史模块测试：快照栈、撤销重做、上限与拖动手势 */
const path = require('path');
const GeoHistory = require(path.resolve(__dirname, '../js/history/history.js'));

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

function createManager(limit) {
  let changes = 0;
  const manager = GeoHistory.create({
    limit,
    equal: (a, b) => a && b && a.value === b.value,
    onChange: () => { changes++; }
  });
  return { manager, changes: () => changes };
}

test('初始化与推送历史', () => {
  const { manager, changes } = createManager(80);
  manager.init({ value: 0 });
  assert(changes() === 1, '初始化应通知一次');
  assert(manager.state().count === 1 && manager.state().index === 0);
  assert(!manager.canUndo() && !manager.canRedo());

  assert(manager.push('加一', { value: 1 }));
  assert(manager.push('加二', { value: 2 }));
  assert(manager.state().count === 3 && manager.state().index === 2);
  assert(manager.canUndo() && !manager.canRedo());
  assert(changes() === 3, String(changes()));
});

test('相同快照不会重复入栈', () => {
  const { manager } = createManager(80);
  manager.init({ value: 0 });
  assert(!manager.push('重复', { value: 0 }));
  assert(manager.state().count === 1);
});

test('撤销、重做与跳转', () => {
  const { manager } = createManager(80);
  manager.init({ value: 0 });
  manager.push('一', { value: 1 });
  manager.push('二', { value: 2 });

  const undo = manager.undo();
  assert(undo && undo.index === 1 && undo.snapshot.value === 1 && undo.label === '一');
  assert(manager.canRedo());
  const redo = manager.redo();
  assert(redo && redo.index === 2 && redo.snapshot.value === 2);
  assert(!manager.redo(), '末尾重做应返回 null');
  const undoAgain = manager.undo();
  assert(undoAgain && undoAgain.index === 1 && undoAgain.snapshot.value === 1);

  const jump = manager.goTo(0);
  assert(jump && jump.index === 0 && jump.snapshot.value === 0 && jump.label === '初始状态');
  assert(!manager.goTo(99), '越界跳转应返回 null');
});

test('历史长度上限生效', () => {
  const { manager } = createManager(3);
  manager.init({ value: 0 });
  manager.push('一', { value: 1 });
  manager.push('二', { value: 2 });
  manager.push('三', { value: 3 });
  assert(manager.state().count === 3, String(manager.state().count));
  assert(manager.state().items[0].label === '一', JSON.stringify(manager.state().items));
  assert(manager.state().items[2].label === '三', JSON.stringify(manager.state().items));
});

test('拖动手势快照独立管理', () => {
  const { manager } = createManager(80);
  manager.init({ value: 0 });
  assert(!manager.pendingGesture());
  manager.beginGesture({ value: 0 });
  assert(manager.pendingGesture() && manager.pendingGesture().value === 0);
  manager.beginGesture({ value: 99 });
  assert(manager.pendingGesture().value === 0, '第二次 beginGesture 不应覆盖');
  manager.clearGesture();
  assert(!manager.pendingGesture());
});

test('状态视图不暴露快照内容', () => {
  const { manager } = createManager(80);
  manager.init({ value: 0 });
  manager.push('一', { value: 1 });
  const view = manager.state();
  assert(view.items.every((item) => item.snapshot === undefined), JSON.stringify(view.items));
  assert(typeof view.items[0].label === 'string' && typeof view.items[0].time === 'number');
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
