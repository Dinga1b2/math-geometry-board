/* NL2Geometry 练习模式单元测试：任务定义与答案校验 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GeoPractice = require(path.join(ROOT, 'js/practice/practice.js'));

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

function basePoints() {
  return [
    { name: 'A', type: 'fixed', x: -4, y: 0 },
    { name: 'B', type: 'fixed', x: 4, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 3 },
    { name: 'D', type: 'fixed', x: 4, y: -3 }
  ];
}

test('任务列表完整且每题有起止状态', () => {
  assert(GeoPractice.TASKS.length === 5, String(GeoPractice.TASKS.length));
  const ids = new Set();
  GeoPractice.TASKS.forEach((task) => {
    assert(task.id && !ids.has(task.id), '任务 id 重复：' + task.id);
    ids.add(task.id);
    assert(task.title && task.prompt && task.given && task.require && task.hint, task.id + ' 缺少说明');
    assert(task.setup && task.answer, task.id + ' 缺少 setup/answer');
  });
  assert(GeoPractice.getTask('midpoint').title === '作线段的中点');
});

test('中点：正确构造通过，普通点/错误依赖不通过', () => {
  const mid = GeoPractice.getTask('midpoint');
  let res = GeoPractice.check(mid, {
    points: basePoints().concat([{ name: 'M', type: 'mid', a: 'A', b: 'B', x: 0, y: 0 }]),
    shapes: [{ type: 'segment', a: 'A', b: 'B' }]
  });
  assert(res.ok && /M/.test(res.message), res.message);

  res = GeoPractice.check(mid, { points: basePoints(), shapes: [] });
  assert(!res.ok && /还没有/.test(res.message), res.message);

  res = GeoPractice.check(mid, {
    points: basePoints().concat([{ name: 'P', type: 'free', x: 0, y: 0 }])
  });
  assert(!res.ok && /中点位置/.test(res.message), res.message);

  res = GeoPractice.check(mid, {
    points: basePoints().concat([{ name: 'M', type: 'mid', a: 'C', b: 'D', x: 0, y: 0 }])
  });
  assert(!res.ok && /依赖的点/.test(res.message), res.message);
});

test('垂足：从 C 到 AB 通过，方向错误不通过', () => {
  const foot = GeoPractice.getTask('foot');
  let res = GeoPractice.check(foot, {
    points: basePoints().concat([{ name: 'D', type: 'foot', from: 'C', a: 'A', b: 'B', x: 0, y: 0 }])
  });
  assert(res.ok && /垂足/.test(res.message), res.message);

  res = GeoPractice.check(foot, {
    points: basePoints().concat([{ name: 'D', type: 'foot', from: 'A', a: 'C', b: 'B', x: 0, y: 0 }])
  });
  assert(!res.ok && /不是从 C/.test(res.message), res.message);

  res = GeoPractice.check(foot, { points: basePoints() });
  assert(!res.ok && /还没有/.test(res.message), res.message);
});

test('交点：AB 与 CD 通过，顺序无关', () => {
  const inter = GeoPractice.getTask('intersection');
  let res = GeoPractice.check(inter, {
    points: basePoints().concat([{ name: 'E', type: 'inter', a: 'B', b: 'A', c: 'D', d: 'C', x: 0, y: 0 }])
  });
  assert(res.ok && /交点/.test(res.message), res.message);

  res = GeoPractice.check(inter, {
    points: basePoints().concat([{ name: 'E', type: 'inter', a: 'A', b: 'D', c: 'B', d: 'C', x: 0, y: 0 }])
  });
  assert(!res.ok && /依赖的直线/.test(res.message), res.message);
});

test('圆：圆心与半径同时匹配才通过', () => {
  const circle = GeoPractice.getTask('circle');
  let res = GeoPractice.check(circle, {
    points: [{ name: 'O', type: 'fixed', x: 0, y: 0 }],
    shapes: [{ type: 'circle', center: 'O', r: 3 }]
  });
  assert(res.ok && /半径 3/.test(res.message), res.message);

  res = GeoPractice.check(circle, {
    points: [{ name: 'O', type: 'fixed', x: 0, y: 0 }],
    shapes: [{ type: 'circle', center: 'O', r: 2.5 }]
  });
  assert(!res.ok && /半径应为 3/.test(res.message), res.message);

  res = GeoPractice.check(circle, {
    points: [{ name: 'O', type: 'fixed', x: 0, y: 0 }],
    shapes: [{ type: 'circle', center: 'A', r: 3 }]
  });
  assert(!res.ok && /圆心应为 O/.test(res.message), res.message);
});

test('等边三角形：带等边约束通过，普通三角形不通过', () => {
  const task = GeoPractice.getTask('equilateral');
  let res = GeoPractice.check(task, {
    points: basePoints().concat([{ name: 'F', type: 'fixed', x: 0, y: 5 }]),
    shapes: [{ type: 'polygon', shapeType: 'equilateralTriangle', pts: ['A', 'B', 'F'] }]
  });
  assert(res.ok && /等边三角形/.test(res.message), res.message);

  res = GeoPractice.check(task, {
    points: basePoints().concat([{ name: 'F', type: 'fixed', x: 0, y: 5 }]),
    shapes: [{ type: 'polygon', pts: ['A', 'B', 'F'] }]
  });
  assert(!res.ok && /没有等边约束/.test(res.message), res.message);
});

test('未知任务给出明确错误', () => {
  const res = GeoPractice.check('not-exist', { points: [] });
  assert(!res.ok && /无效/.test(res.message), res.message);
});

console.log(failures.length ? '\n' + failures.length + ' FAILURE(S)' : '\nALL PASS  (' + passed + ' passed)');
if (failures.length) process.exit(1);
