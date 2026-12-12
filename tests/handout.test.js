/* NL2Geometry 讲义导出单元测试：构造步骤描述、条件描述与 HTML 结构 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GeoHandout = require(path.join(ROOT, 'js/doc/handout.js'));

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

function sampleDoc() {
  return {
    metadata: { name: '测试 <讲义>' },
    objects: [
      { kind: 'point', name: 'A', pointType: 'fixed', refs: {}, params: { x: 0, y: 0, exactX: '0', exactY: '0' } },
      { kind: 'point', name: 'B', pointType: 'fixed', refs: {}, params: { x: 4, y: 0 } },
      { kind: 'point', name: 'C', pointType: 'fixed', refs: {}, params: { x: 0, y: 3 } },
      { kind: 'point', name: 'D', pointType: 'mid', refs: { a: 'p:A', b: 'p:B' }, params: {} },
      { kind: 'point', name: 'E', pointType: 'foot', refs: { from: 'p:C', a: 'p:A', b: 'p:B' }, params: {} },
      { kind: 'shape', shapeType: 'polygon', name: 'ABC', refs: { points: ['p:A', 'p:B', 'p:C'] }, params: {} },
      { kind: 'shape', shapeType: 'circle', refs: { center: 'p:A' }, params: { radius: 3, exactRadius: '√5' } },
      {
        kind: 'shape', shapeType: 'polygon', name: 'ABCD',
        refs: { points: ['p:A', 'p:B', 'p:C', 'p:D'] }, params: { special: 'rectangle' }
      },
      { kind: 'shape', shapeType: 'segment', refs: { a: 'p:C', b: 'p:E' }, params: {} }
    ],
    constraints: [
      { type: 'given-distance', refs: ['p:A', 'p:B'], value: 4, exact: '√2' },
      { type: 'right-angle', refs: ['p:E', 'p:A', 'p:C'] },
      { type: 'equal-arc', refs: ['p:A', 'p:B', 'p:C', 'p:D'], center: 'p:O' },
      { type: 'shape', shape: 'rectangle', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
      { type: 'parallel', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
      { type: 'perpendicular', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
      { type: 'custom', refs: [], label: '自定义<条件>' }
    ]
  };
}

test('点步骤：定点、中点、垂足与精确坐标', () => {
  const doc = sampleDoc();
  const steps = GeoHandout.describeSteps(doc);
  assert(steps.includes('取定点 A(0, 0)'), steps[0]);
  assert(steps.includes('取定点 B(4, 0)'), steps[1]);
  assert(steps.includes('作线段 AB 的中点 D'), steps.join(' | '));
  assert(steps.includes('过点 C 作 AB 的垂线，垂足为 E'), steps.join(' | '));
  assert(steps.indexOf('连接 A、B、C，得到三角形 ABC') < steps.indexOf('作线段 AB 的中点 D'),
    '图形应排在派生点之前');
});

test('步骤顺序：交点排在图形与对角线之后', () => {
  const doc = {
    objects: [
      { kind: 'point', name: 'A', pointType: 'free', refs: {}, params: {} },
      { kind: 'point', name: 'B', pointType: 'free', refs: {}, params: {} },
      { kind: 'point', name: 'D', pointType: 'free', refs: {}, params: {} },
      { kind: 'point', name: 'C', pointType: 'paraC', refs: { a: 'p:A', b: 'p:B', d: 'p:D' }, params: {} },
      { kind: 'point', name: 'O', pointType: 'inter', refs: { a: 'p:A', b: 'p:C', c: 'p:B', d: 'p:D' }, params: {} },
      { kind: 'shape', shapeType: 'polygon', name: 'ABCD', refs: { points: ['p:A', 'p:B', 'p:C', 'p:D'] }, params: { special: 'parallelogram' } },
      { kind: 'shape', shapeType: 'segment', refs: { a: 'p:A', b: 'p:C' }, params: {} },
      { kind: 'shape', shapeType: 'segment', refs: { a: 'p:B', b: 'p:D' }, params: {} }
    ],
    constraints: []
  };
  const steps = GeoHandout.describeSteps(doc);
  assert(steps.indexOf('作平行四边形 ABCD') < steps.indexOf('作直线 AC 与 BD 的交点 O'), steps.join(' | '));
  assert(steps.indexOf('连接 A、C，得到线段 AC') < steps.indexOf('作直线 AC 与 BD 的交点 O'), steps.join(' | '));
  assert(steps.indexOf('连接 B、D，得到线段 BD') < steps.indexOf('作直线 AC 与 BD 的交点 O'), steps.join(' | '));
});

test('图形步骤：三角形、圆、特殊图形与线段', () => {
  const doc = sampleDoc();
  const shapes = doc.objects.filter((o) => o.kind === 'shape').map(GeoHandout.describeShape);
  assert(shapes[0] === '连接 A、B、C，得到三角形 ABC', shapes[0]);
  assert(shapes[1] === '以 A 为圆心、√5 为半径作圆', shapes[1]);
  assert(shapes[2] === '作长方形 ABCD', shapes[2]);
  assert(shapes[3] === '连接 C、E，得到线段 CE', shapes[3]);
});

test('条件描述：定长、直角、等弧、特殊图形、平行与垂直', () => {
  const doc = sampleDoc();
  const texts = GeoHandout.describeConstraints(doc);
  assert(texts[0] === '使 AB = √2', texts[0]);
  assert(texts[1] === '使 ∠AEC = 90°', texts[1]);
  assert(texts[2] === '使弧 AB = 弧 CD', texts[2]);
  assert(texts[3] === '使 ABCD 为长方形', texts[3]);
  assert(texts[4] === '使 AB ∥ CD', texts[4]);
  assert(texts[5] === '使 AB ⊥ CD', texts[5]);
  assert(texts[6] === '自定义<条件>', texts[6]);
});

test('动点、角平分点与派生点描述', () => {
  const doc = {
    objects: [
      { kind: 'point', name: 'P', pointType: 'onSeg', refs: { a: 'p:A', b: 'p:B' }, params: {} },
      { kind: 'point', name: 'Q', pointType: 'onCircle', refs: { center: 'p:O' }, params: {} },
      { kind: 'point', name: 'M', pointType: 'bisectorPt', refs: { v: 'p:A', a: 'p:B', b: 'p:C' }, params: { distance: 2 } },
      { kind: 'point', name: 'N', pointType: 'dist', refs: { center: 'p:A' }, params: { radius: 3 } }
    ]
  };
  const steps = GeoHandout.describeSteps(doc);
  assert(steps[0] === '在线段 AB 上取动点 P', steps[0]);
  assert(steps[1] === '在圆 O 上取动点 Q', steps[1]);
  assert(steps[2] === '作 ∠BAC 的角平分线，在平分线上取点 M，距顶点 2', steps[2]);
  assert(steps[3] === '以 A 为圆心、3 为半径作圆，在圆上取点 N', steps[3]);
});

test('讲义 HTML：标题转义、统计、图形与代码', () => {
  const html = GeoHandout.build(sampleDoc(), {
    title: '测试 <讲义>',
    svg: '<svg viewBox="0 0 100 100"><line x1="0" y1="0" x2="9" y2="9"/></svg>',
    python: "print('a < b')",
    generatedAt: Date.UTC(2026, 11, 6, 12, 0, 0)
  });
  assert(html.includes('<!DOCTYPE html>'), '缺少 DOCTYPE');
  assert(html.includes('<h1>测试 &lt;讲义&gt;</h1>'), '标题未转义');
  assert(html.includes('点 5 个 · 线形 4 个 · 条件 7 条'), '统计数量不正确');
  assert(html.includes('<ol class="steps">') && html.includes('<li>取定点 A(0, 0)</li>'), '步骤缺失');
  assert(html.includes('<svg viewBox="0 0 100 100">'), 'SVG 未嵌入');
  assert(html.includes('print(&#39;a &lt; b&#39;)'), '代码未转义');
  assert(html.includes('自定义&lt;条件&gt;'), '条件未转义');
  assert(html.includes('Python 绘图程序') && html.includes('本文件可离线打开'), '缺少讲义结构');
});

test('空文档讲义给出空状态提示', () => {
  const html = GeoHandout.build({ objects: [], constraints: [] }, { title: '空白', svg: '', python: '# empty' });
  assert(html.includes('当前画布还没有构造对象。'), '缺少空状态');
  assert(html.includes('当前没有额外约束条件。'), '缺少条件空状态');
  assert(!html.includes('<section class="figure">'), '无图形时不应输出图形区');
});

test('构造计划：每条步骤带对象类型与编号', () => {
  const doc = sampleDoc();
  const plan = GeoHandout.planSteps(doc);
  assert(plan.length === 9, String(plan.length));
  assert(plan[0].kind === 'point' && plan[0].name === 'A' && plan[0].text === '取定点 A(0, 0)', JSON.stringify(plan[0]));
  const shapeStep = plan.find((step) => step.name === 'ABC');
  assert(shapeStep && shapeStep.kind === 'shape' && shapeStep.text.includes('三角形 ABC'), JSON.stringify(shapeStep));
  assert(plan.some((step) => step.kind === 'point' && step.pointType === 'foot'), '缺少垂足步骤');
});

test('讲义模板与内容/打印选项', () => {
  const doc = sampleDoc();
  const base = { title: '模板测试', svg: '<svg viewBox="0 0 10 10"></svg>', python: 'print(1)' };
  const classroom = GeoHandout.build(doc, Object.assign({ template: 'classroom' }, base));
  assert(classroom.includes('<body class="tpl-classroom">'), '缺少课堂模板类');
  assert(classroom.includes('.tpl-classroom ol.steps li'), '缺少课堂模板样式');
  const compact = GeoHandout.build(doc, Object.assign({ template: 'compact' }, base));
  assert(compact.includes('<body class="tpl-compact">'), '缺少紧凑模板类');
  const minimal = GeoHandout.build(doc, Object.assign({
    includeFigure: false,
    includeConditions: false,
    includePython: false,
    printFriendly: false
  }, base));
  assert(!minimal.includes('<section class="figure">'), '不应包含图形');
  assert(!minimal.includes('约束条件'), '不应包含条件');
  assert(!minimal.includes('Python 绘图程序'), '不应包含代码');
  assert(!minimal.includes('@page'), '不应包含打印分页');
  assert(minimal.includes('尺规构造步骤'), '步骤应保留');
});

test('讲义内嵌可拖动图形与共享求解器', () => {
  const snapshot = {
    points: [
      { name: 'A', type: 'free', x: 0, y: 0, color: '#111111' },
      { name: 'B', type: 'fixed', x: 4, y: 0, color: '#111111' },
      { name: 'M', type: 'mid', a: 'A', b: 'B', color: '#111111' }
    ],
    shapes: [{ id: 's1', type: 'segment', a: 'A', b: 'M', color: '#111111' }],
    conditions: [{ kind: 'givenLength', a: 'A', b: 'B', value: 4, exact: '4' }],
    extraAngles: [],
    marks: { lengths: [], angles: [] },
    settings: { axes: true, grid: true, coords: true }
  };
  const html = GeoHandout.build(sampleDoc(), {
    title: '交互讲义',
    snapshot,
    python: '',
    includePython: false
  });
  assert(html.includes('id="geo-live"'), '缺少交互图形容器');
  assert(html.includes('data-point'), '缺少可拖动点数据');
  assert(html.includes('var solve = function solve'), '缺少内嵌求解器');
  assert(html.includes('id="geo-reset"'), '缺少重置按钮');
  assert(html.includes('id="geo-zoom-in"') && html.includes('id="geo-zoom-out"'), '缺少缩放按钮');
  assert(html.includes('id="geo-fit"'), '缺少适应窗口按钮');
  assert(html.includes('id="geo-lengths"') && html.includes('id="geo-angles"'), '缺少测量开关');
  assert(html.includes('"conditions"') && html.includes('"extraAngles"'), '缺少条件与角度数据');
  assert(html.includes('"A"') && html.includes('"M"') && html.includes('"segment"'), '缺少图形快照数据');
});

console.log(failures.length ? '\n' + failures.length + ' FAILURE(S)' : '\nALL PASS  (' + passed + ' passed)');
if (failures.length) process.exit(1);
