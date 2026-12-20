/* 三入口一致性测试：命令（DSL）、自然语言、引导统一产出显式 Action */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoDSL = require(path.resolve(__dirname, '../js/core/dsl.js'));
const GeoNL = require(path.resolve(__dirname, '../js/nl/nl-parser.js'));
const GeoNLActions = require(path.resolve(__dirname, '../js/nl/nl-actions.js'));
const GeoGuide = require(path.resolve(__dirname, '../js/guide/guide.js'));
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

function emptyDoc() {
  return { version: GeoCore.VERSION, objects: [], constraints: [], constructions: [] };
}

function docWithPoints(points, shapes) {
  const state = {
    points: new Map(),
    shapes: (shapes || []).slice(),
    conditions: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: {},
    view: {},
    seq: 1,
    condSeq: 1
  };
  for (const p of points) state.points.set(p.name, p);
  return GeoCore.toDocument(state);
}

function signatures(actions) {
  const keys = ['type', 'name', 'a', 'b', 'c', 'd', 'v', 'from', 'center',
    'radius', 'chord', 'value', 'points', 'triangle', 'shapeType', 'mode', 'kind'];
  return actions.map((action) => {
    const out = {};
    for (const key of keys) {
      if (action[key] !== undefined) out[key] = action[key];
    }
    return out;
  });
}

function types(actions) {
  return actions.map((a) => a.type);
}

test('DSL 中文命令全部编译为显式 Action', () => {
  const samples = [
    '点 A (-4, -2)',
    '三角形 ABC',
    '等腰三角形 ABC',
    '直角三角形 ABC',
    '平行四边形 ABCD',
    '动点 P 在 AB 上',
    '动点 Q 在圆 O 上',
    '中点 M AB',
    '垂足 D A BC',
    '交点 P AB CD',
    '线段 CD',
    '直线 AB',
    '射线 AB',
    '圆 O 3',
    '角 OAP',
    'AB=7',
    'AB=CD',
    '弧AB=弧CD',
    '已知角∠ABC=60°',
    '∠BAC=50°',
    '垂径3,2√5'
  ];
  for (const sample of samples) {
    const result = GeoDSL.compileCommands([sample], emptyDoc());
    assert(result.errors.length === 0, sample + '：' + JSON.stringify(result.errors));
    assert(result.actions.length > 0, sample + ' 没有产出 Action');
    assert(result.actions.every((a) => a.type !== 'legacy'), sample + ' 仍产出 legacy');
  }
});

test('DSL 整段示例不再依赖 legacy', () => {
  const texts = [
    '点 A (-4, -2)\n点 B (4, -2)\n点 C (1, 3)\n三角形 ABC\n动点 P 在 AB 上\n线段 CP',
    '点 O (0, 0)\n圆 O 3\n点 A (-3, 0)\n动点 P 在圆 O 上\n线段 OA\n线段 OP\n线段 AP\n角 OAP',
    '直角三角形 ABC',
    '平行四边形 ABCD\n线段 AC\n线段 BD\n交点 O AC BD',
    '等腰三角形 ABC\n垂足 D A BC\n线段 AD',
    '垂径3,2√5'
  ];
  for (const text of texts) {
    const parsed = GeoDSL.parse(text, emptyDoc());
    assert(parsed.errors.length === 0, text + '：' + JSON.stringify(parsed.errors));
    assert(parsed.legacyCount === 0, text + ' 仍有 legacyCount=' + parsed.legacyCount);
    assert(parsed.actions.every((a) => a.type !== 'legacy'), text + ' 仍产出 legacy Action');
  }
});

test('自然语言通用构造不再产出 legacy', () => {
  const parser = GeoNL.create();
  const result = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const converted = GeoNLActions.toActions(result, { doc: emptyDoc() });
  assert(converted.errors.length === 0, JSON.stringify(converted.errors));
  assert(types(converted.actions).join(',') === 'createPolygon,createMidpoint,createSegment',
    JSON.stringify(types(converted.actions)));
});

test('自然语言与命令入口产出相同 Action', () => {
  const parser = GeoNL.create();
  const result = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const nlActions = GeoNLActions.toActions(result, { doc: emptyDoc() }).actions;
  const dslActions = GeoDSL.compileCommands(['三角形ABC', '中点DAB', '线段CD'], emptyDoc()).actions;
  assert(JSON.stringify(signatures(nlActions)) === JSON.stringify(signatures(dslActions)),
    JSON.stringify({ nl: signatures(nlActions), dsl: signatures(dslActions) }));
});

test('引导入口与命令入口产出相同 Action', () => {
  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: -4, y: -2 },
    { name: 'B', type: 'fixed', x: 4, y: -2 },
    { name: 'C', type: 'fixed', x: 0, y: 3 }
  ], [
    { id: 's1', type: 'segment', a: 'A', b: 'B' }
  ]);
  const session = GeoGuide.createSession('midpoint', doc);
  GeoGuide.setValue(session, 'segment', 'AB');
  GeoGuide.setValue(session, 'name', 'D');
  const mid = GeoGuide.build(session, doc);
  assert(mid.ok, JSON.stringify(mid));
  const dslMid = GeoDSL.compileCommands(['中点 D AB'], doc);
  assert(dslMid.errors.length === 0, JSON.stringify(dslMid.errors));
  assert(JSON.stringify(signatures(mid.actions)) === JSON.stringify(signatures(dslMid.actions)),
    JSON.stringify({ guide: signatures(mid.actions), dsl: signatures(dslMid.actions) }));

  const triSession = GeoGuide.createSession('triangle', doc);
  GeoGuide.setValue(triSession, 'a', 'A');
  GeoGuide.setValue(triSession, 'b', 'B');
  GeoGuide.setValue(triSession, 'c', 'C');
  const tri = GeoGuide.build(triSession, doc);
  assert(tri.ok, JSON.stringify(tri));
  const dslTri = GeoDSL.compileCommands(['三角形 ABC'], doc);
  assert(dslTri.errors.length === 0, JSON.stringify(dslTri.errors));
  assert(JSON.stringify(signatures(tri.actions)) === JSON.stringify(signatures(dslTri.actions)),
    JSON.stringify({ guide: signatures(tri.actions), dsl: signatures(dslTri.actions) }));
});

test('自然语言编译结果通过 Schema 批次预验证', () => {
  const parser = GeoNL.create();
  const result = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const converted = GeoNLActions.toActions(result, { doc: emptyDoc() });
  const batch = GeoActionSchema.validateBatch(converted.actions, { points: new Map(), shapes: [] });
  assert(batch.ok, JSON.stringify(batch.errors));
});

test('已知角与定角分别编译为独立 Action', () => {
  const given = GeoDSL.compileCommands(['已知角∠ABC=60°'], emptyDoc());
  assert(given.actions.length === 1 && given.actions[0].type === 'setGivenAngle',
    JSON.stringify(given));
  const constraint = GeoDSL.compileCommands(['∠ABC=60°'], emptyDoc());
  assert(constraint.actions.length === 1 && constraint.actions[0].type === 'setAngle',
    JSON.stringify(constraint));
});

test('autoPoints 只放宽声明过的自动建点', () => {
  const context = { points: new Map([['A', 'fixed']]), shapes: [] };
  const strict = GeoActionSchema.validateBatch(
    [{ type: 'createSegment', a: 'A', b: 'Q' }],
    context
  );
  assert(!strict.ok && /Q/.test(strict.errors[0].error), JSON.stringify(strict));

  const auto = GeoActionSchema.validateBatch(
    [{ type: 'createSegment', a: 'A', b: 'Q', autoPoints: ['A', 'Q'] }],
    context
  );
  assert(auto.ok, JSON.stringify(auto.errors));
});

test('自然语言特殊图形与四边形编译为 setShape', () => {
  const parser = GeoNL.create();
  const cases = {
    等边三角形ABC: 'equilateralTriangle',
    等腰三角形ABC: 'isoscelesTriangle',
    直角三角形ABC: 'rightTriangle',
    正方形ABCD: 'square',
    长方形ABCD: 'rectangle',
    平行四边形ABCD: 'parallelogram',
    菱形ABCD: 'rhombus',
    直角梯形ABCD: 'rightTrapezoid',
    等腰梯形ABCD: 'isoscelesTrapezoid'
  };
  for (const [text, shapeType] of Object.entries(cases)) {
    const result = parser.parse(text);
    assert(!result.hasError, text + '：' + result.error);
    const converted = GeoNLActions.toActions(result, { doc: emptyDoc() });
    assert(converted.errors.length === 0, text + '：' + JSON.stringify(converted.errors));
    assert(converted.actions.length === 1 && converted.actions[0].type === 'setShape',
      text + '：' + JSON.stringify(converted.actions));
    assert(converted.actions[0].shapeType === shapeType,
      text + '：' + converted.actions[0].shapeType);
    const batch = GeoActionSchema.validateBatch(converted.actions, { points: new Map(), shapes: [] });
    assert(batch.ok, text + '：' + JSON.stringify(batch.errors));
  }
});

test('自然语言直角位置不符时不强行套用特殊图形', () => {
  const parser = GeoNL.create();
  const result = parser.parse('在Rt△ABC中，∠C=90°，AB=4，AC=3。');
  assert(!result.commands.includes('直角三角形ABC'), JSON.stringify(result.commands));
  assert(result.commands.includes('三角形ABC'), JSON.stringify(result.commands));
});

test('无法编译的命令给出明确错误而不是 legacy', () => {
  const result = GeoDSL.compileCommands(['随便构造XYZ'], emptyDoc());
  assert(result.actions.length === 0, JSON.stringify(result.actions));
  assert(result.errors.length === 1 && /标准 Action/.test(result.errors[0].error),
    JSON.stringify(result.errors));
});

test('同心圆动点可用“（半径）”显式指定', () => {
  const plain = GeoDSL.compileCommands(['动点 P 在圆 O 上'], emptyDoc());
  assert(plain.errors.length === 0 && plain.actions[0].type === 'createDynamicPoint', JSON.stringify(plain.errors));
  assert(plain.actions[0].radius === undefined, JSON.stringify(plain.actions[0]));

  const scoped = GeoDSL.compileCommands(['动点 P 在圆 O (4) 上'], emptyDoc());
  assert(scoped.errors.length === 0, JSON.stringify(scoped.errors));
  assert(scoped.actions[0].radius === 4, JSON.stringify(scoped.actions[0]));

  const bad = GeoDSL.compileCommands(['动点 P 在圆 O (0) 上'], emptyDoc());
  assert(bad.errors.length === 1 && /大于 0/.test(bad.errors[0].error), JSON.stringify(bad.errors));
});

test('角度三语义：NL 与 DSL 对显式写法产出相同 Action', () => {
  const parser = GeoNL.create();
  const cases = [
    ['已知∠ABC=60°', 'assertAngle'],
    ['构造∠ABC=60°', 'setAngle'],
    ['显示角∠ABC', 'showAngle']
  ];
  const sig = (a) => ({
    type: a.type, a: a.a, v: a.v, b: a.b,
    value: a.value === undefined ? null : a.value,
    autoPoints: a.autoPoints || null,
    noAutoPoints: a.noAutoPoints === true
  });
  for (const [text, type] of cases) {
    const dsl = GeoDSL.compileCommands([text], emptyDoc());
    assert(dsl.errors.length === 0, text + ' DSL：' + JSON.stringify(dsl.errors));
    const nl = parser.parse(text);
    const converted = GeoNLActions.toActions(nl, { doc: emptyDoc() });
    assert(converted.errors.length === 0, text + ' NL：' + JSON.stringify(converted.errors));
    assert(dsl.actions.length === 1 && dsl.actions[0].type === type, text + '：' + JSON.stringify(dsl.actions));
    assert(JSON.stringify(dsl.actions.map(sig)) === JSON.stringify(converted.actions.map(sig)),
      text + ' NL/DSL 不一致：' + JSON.stringify({ dsl: dsl.actions.map(sig), nl: converted.actions.map(sig) }));
  }
  // 显式断言/构造都不自动补顶点；显示角沿用既有自动补点
  const missing = GeoDSL.compileCommands(['已知∠ABC=60°', '构造∠ABC=60°'], emptyDoc());
  assert(missing.errors.length === 0 && missing.actions.every((a) => !a.autoPoints),
    JSON.stringify(missing.actions));
  // 既有兼容写法保持独立
  const legacy = GeoDSL.compileCommands(['已知角∠ABC=60°', '∠ABC=60°'], emptyDoc());
  assert(legacy.actions.map((a) => a.type).join(',') === 'setGivenAngle,setAngle', JSON.stringify(legacy.actions));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
