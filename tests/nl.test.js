/* 自然语言模块测试：场景解析、中间语义、Action 转换与整批预验证 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoNL = require(path.resolve(__dirname, '../js/nl/nl-parser.js'));
const GeoNLActions = require(path.resolve(__dirname, '../js/nl/nl-actions.js'));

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

function docWithPoints(points) {
  const state = {
    points: new Map(),
    shapes: [],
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

const parser = GeoNL.create();

test('自然语言归一化与角度缩写', () => {
  const s = parser.normalizeText('在Rt△ABC中，角C=90度，SQRT(2)');
  assert(/直角三角形ABC/.test(s), s);
  assert(/∠C=90°/.test(s), s);
  assert(/√\(2\)/.test(s), s);
});

test('弦与垂径：中间语义完整', () => {
  const r = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  assert(r.kind === 'chord' && !r.hasError && !r.hasBlocker);
  assert(r.recognized.objects.some((o) => o.label === '弦 AB'));
  assert(r.recognized.conditions.some((c) => c.label.includes('AB = 2√5')));
  assert(r.recognized.conditions.some((c) => c.label.includes('OC ⊥ AB')));
  assert(r.unresolved.length === 0);
});

test('内接 30-60-90：参数与条件', () => {
  const r = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  assert(r.kind === 'inscribed' && !r.hasError && !r.hasBlocker);
  assert(r.params.length === 1 && r.params[0].id === 'd');
  assert(r.recognized.conditions.some((c) => c.label.includes('∠EFD = 30')));
  assert(r.recognized.objects.some((o) => o.label.includes('等腰直角三角形')));
});

test('通用语句：等腰 + 中点，识别对象与条件', () => {
  const r = parser.parse('如图，在△ABC中，AB=AC，D为BC边的中点，连接AD。');
  assert(r.kind === 'generic' && !r.hasError && !r.hasBlocker);
  assert(r.commands.includes('等腰三角形ABC'));
  assert(r.commands.includes('中点DBC'));
  assert(r.commands.includes('线段AD'));
  assert(r.recognized.objects.some((o) => o.label.includes('等腰三角形 ABC')));
  assert(r.recognized.conditions.some((c) => c.label.includes('D 是 BC 的中点')));
});

test('Rt 三角形不会被角度表达式误报为未识别条件', () => {
  const r = parser.parse('在Rt△ABC中，∠C=90°，AB=4，AC=3。');
  assert(r.kind === 'generic' && !r.hasError);
  assert(!r.unresolved.some((x) => /CB=90/.test(x.text)), JSON.stringify(r.unresolved));
  assert(r.recognized.conditions.some((c) => c.label.includes('∠ACB = 90°')));
});

test('未识别条件会阻塞应用', () => {
  const tangent = parser.parse('在△ABC中，AB=5，圆O与AB相切。');
  assert(tangent.hasBlocker, JSON.stringify(tangent.unresolved));
  assert(tangent.unresolved.some((x) => x.blocking && /切/.test(x.reason)));
  const angle = parser.parse('在△ABC中，AB=5，∠D=90°。');
  assert(angle.hasBlocker);
  assert(angle.unresolved.some((x) => x.blocking && /角度/.test(x.reason)));
});

test('非条件性未识别内容只警告不阻塞', () => {
  const area = parser.parse('在△ABC中，AB=5，求阴影面积。');
  assert(!area.hasError && !area.hasBlocker);
  assert(area.unresolved.some((x) => !x.blocking && /面积/.test(x.reason)));
});

test('完全无法识别时返回错误', () => {
  const r = parser.parse('随便写一段没有几何条件的文字');
  assert(r.hasError);
  assert(r.recognized && Array.isArray(r.recognized.objects));
});

test('中间语义转换为 Action', () => {
  const chord = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  const ca = GeoNLActions.toActions(chord);
  assert(ca.actions.length === 1 && ca.actions[0].type === 'chordPerpendicular');

  const ins = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  const ia = GeoNLActions.toActions(ins);
  assert(ia.actions.length === 1 && ia.actions[0].type === 'inscribed306090');

  const gen = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const ga = GeoNLActions.toActions(gen);
  assert(ga.errors.length === 0, JSON.stringify(ga.errors));
  assert(ga.actions.length === 3 && ga.actions.every((a) => a.type !== 'legacy'),
    JSON.stringify(ga.actions));
  assert(ga.actions.map((a) => a.type).join(',') === 'createPolygon,createMidpoint,createSegment',
    JSON.stringify(ga.actions.map((a) => a.type)));
});

test('整批预验证：点名冲突', () => {
  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 1, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 1 }
  ]);
  const chord = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  const ca = GeoNLActions.toActions(chord);
  const v = GeoNLActions.validate(chord, ca.actions, doc, {});
  assert(!v.ok && v.errors.some((e) => e.error.includes('已被占用')), JSON.stringify(v));

  const ins = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  const ia = GeoNLActions.toActions(ins);
  const vi = GeoNLActions.validate(ins, ia.actions, doc, {});
  assert(!vi.ok && vi.errors.some((e) => e.error.includes('已被占用')), JSON.stringify(vi));
});

test('整批预验证：重复图形与非法参数', () => {
  const dupDoc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 1, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 1 },
    { name: 'M', type: 'fixed', x: 0.5, y: 0 }
  ]);
  const r = parser.parse('M是AB中点，作三角形ABC');
  const a = GeoNLActions.toActions(r);
  const v = GeoNLActions.validate(r, a.actions, dupDoc, {});
  assert(!v.ok, JSON.stringify(v));
  assert(v.errors.some((e) => /M 已存在/.test(e.error)), JSON.stringify(v));
});

test('阻塞性未识别条件会阻止应用', () => {
  const r = parser.parse('在△ABC中，AB=5，圆O与AB相切。');
  const a = GeoNLActions.toActions(r);
  const v = GeoNLActions.validate(r, a.actions, emptyDoc(), {});
  assert(!v.ok && v.errors.some((e) => e.error.includes('相切') || e.error.includes('切')), JSON.stringify(v));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
