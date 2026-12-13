/* 引导系统测试：严格对象类型、约束/关系/角平分线/动点/特殊图形 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoGuide = require(path.resolve(__dirname, '../js/guide/guide.js'));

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

function buildDoc() {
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
  const coords = {
    O: [0, 0], A: [0, 0], B: [4, 0], C: [0, 3], D: [4, 3],
    E: [-2, 1], F: [2, 1], G: [0, -2], H: [0, 2], V: [1, 1]
  };
  for (const [name, [x, y]] of Object.entries(coords)) {
    state.points.set(name, { name, type: 'fixed', x, y, color: '#111111' });
  }
  state.shapes.push({ id: 's1', type: 'segment', a: 'A', b: 'B', color: '#111111' });
  state.shapes.push({ id: 's2', type: 'segment', a: 'C', b: 'D', color: '#111111' });
  state.shapes.push({ id: 's3', type: 'line', a: 'E', b: 'F', color: '#111111' });
  state.shapes.push({ id: 's4', type: 'ray', a: 'G', b: 'H', color: '#111111' });
  state.shapes.push({ id: 's5', type: 'circle', center: 'O', r: 2, exactR: '2', color: '#111111' });
  return GeoCore.toDocument(state, { name: '引导测试' });
}

const doc = buildDoc();

function session(opId) {
  const s = GeoGuide.createSession(opId, doc);
  assert(s, '无法创建会话：' + opId);
  return s;
}

test('严格区分有限线段、直线、射线', () => {
  const segs = GeoGuide.finiteSegmentsOf(doc).map((x) => x.value).sort();
  const lines = GeoGuide.linesOf(doc).map((x) => x.value);
  const rays = GeoGuide.raysOf(doc).map((x) => x.value);
  const all = GeoGuide.lineLikeOf(doc).map((x) => x.value).sort();
  assert(JSON.stringify(segs) === JSON.stringify(['AB', 'CD']), JSON.stringify(segs));
  assert(JSON.stringify(lines) === JSON.stringify(['EF']), JSON.stringify(lines));
  assert(JSON.stringify(rays) === JSON.stringify(['GH']), JSON.stringify(rays));
  assert(['AB', 'CD', 'EF', 'GH'].every((v) => all.includes(v)), JSON.stringify(all));
});

test('中点只接受有限线段', () => {
  const s = session('midpoint');
  const opts = GeoGuide.stepOptions(GeoGuide.getOperation('midpoint').steps[0], s, doc).map((x) => x.value);
  assert(opts.includes('AB') && opts.includes('CD'));
  assert(!opts.includes('EF') && !opts.includes('GH'), JSON.stringify(opts));
  const err = GeoGuide.validateStep(GeoGuide.getOperation('midpoint').steps[0], 'EF', s, doc);
  assert(err && /类型不符|不存在/.test(err), err);
});

test('直线动点只接受直线，射线动点只接受射线', () => {
  const onLine = session('onLine');
  const lineStep = GeoGuide.getOperation('onLine').steps[1];
  const lineOpts = GeoGuide.stepOptions(lineStep, onLine, doc).map((x) => x.value);
  assert(JSON.stringify(lineOpts) === JSON.stringify(['EF']), JSON.stringify(lineOpts));
  assert(GeoGuide.validateStep(lineStep, 'AB', onLine, doc));

  const onRay = session('onRay');
  const rayStep = GeoGuide.getOperation('onRay').steps[1];
  const rayOpts = GeoGuide.stepOptions(rayStep, onRay, doc).map((x) => x.value);
  assert(JSON.stringify(rayOpts) === JSON.stringify(['GH']), JSON.stringify(rayOpts));
  assert(GeoGuide.validateStep(rayStep, 'EF', onRay, doc));
});

test('定长与定角引导生成 Action', () => {
  const d = session('distance');
  GeoGuide.setValue(d, 'segment', 'AB');
  GeoGuide.setValue(d, 'value', '5');
  const db = GeoGuide.build(d, doc);
  assert(db.ok && db.actions[0].type === 'setDistance' && db.actions[0].exact === '5');

  const a = session('angle');
  GeoGuide.setValue(a, 'a', 'A');
  GeoGuide.setValue(a, 'v', 'V');
  GeoGuide.setValue(a, 'b', 'B');
  GeoGuide.setValue(a, 'value', '60');
  const ab = GeoGuide.build(a, doc);
  assert(ab.ok && ab.actions[0].type === 'setAngle' && ab.actions[0].value === 60);
});

test('引导选择：唯一候选自动填入，多候选必须由用户选择', () => {
  // doc 内有 AB、CD 两条线段 → 中点步骤有多个候选，不得自动取第一个
  const multi = session('midpoint');
  assert(multi.values.segment === '', '多候选不应自动选择：' + JSON.stringify(multi.values));
  const err = GeoGuide.validateStep(GeoGuide.getOperation('midpoint').steps[0], multi.values.segment, multi, doc);
  assert(err && /请填写/.test(err), err);

  // 只有一个候选时仍自动填入，避免无谓点击
  const single = session('onLine');
  assert(single.values.line === 'EF', JSON.stringify(single.values));

  // 特殊三角形有多条类型、线段有多个点，都应留空
  const shape = session('specialTriangle');
  assert(shape.values.shape === '', JSON.stringify(shape.values));
  const seg = session('segment');
  assert(seg.values.a === '' && seg.values.b === '', JSON.stringify(seg.values));

  // 点名属于"新建名字"，仍自动建议
  assert(/^[A-Z]$/.test(multi.values.name), JSON.stringify(multi.values.name));
});

test('交点两条线互斥：候选排除与当前步校验', () => {
  const op = GeoGuide.getOperation('intersection');
  const s = session('intersection');
  GeoGuide.setValue(s, 'line1', 'AB');
  const second = GeoGuide.stepOptions(op.steps[1], s, doc).map((o) => o.value);
  assert(!second.includes('AB'), '第二条线不应再出现 AB：' + JSON.stringify(second));
  const err = GeoGuide.validateStep(op.steps[1], 'AB', s, doc);
  assert(err && /不能相同/.test(err), err);

  GeoGuide.setValue(s, 'line2', 'AB');
  assert(s.values.line2 === '', '重复选择应被拒绝：' + JSON.stringify(s.values));
  assert(s.values.line1 === 'AB', '先前选择应保留：' + JSON.stringify(s.values));

  GeoGuide.setValue(s, 'line2', 'CD');
  const built = GeoGuide.build(s, doc);
  assert(built.ok, JSON.stringify(built));
});

test('同心圆必须明确指定半径', () => {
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
  state.points.set('O', { name: 'O', type: 'fixed', x: 0, y: 0, color: '#111111' });
  state.shapes.push({ id: 's1', type: 'circle', center: 'O', r: 3, exactR: '3', color: '#111111' });
  state.shapes.push({ id: 's2', type: 'circle', center: 'O', r: 4, exactR: '4', color: '#111111' });
  const concentric = GeoCore.toDocument(state, { name: '同心圆' });
  const opts = GeoGuide.circlesOf(concentric);
  assert(opts.length === 2, JSON.stringify(opts));
  assert(opts.every((o) => /^O\|[34]$/.test(o.value) && /半径/.test(o.label)), JSON.stringify(opts));

  const s = GeoGuide.createSession('onCircle', concentric);
  assert(s.values.center === '', '同心圆不应自动选择：' + JSON.stringify(s.values));
  const built = GeoGuide.build(Object.assign({}, s, { values: { name: 'P', center: 'O|4' } }), concentric);
  assert(built.ok && built.actions[0].radius === 4, JSON.stringify(built));
});

test('平行、垂直、等长引导生成 Action', () => {
  for (const [opId, kind] of [['parallel', 'parallel'], ['perpendicular', 'perpendicular']]) {
    const s = session(opId);
    GeoGuide.setValue(s, 'line1', 'AB');
    GeoGuide.setValue(s, 'line2', 'EF');
    const b = GeoGuide.build(s, doc);
    assert(b.ok && b.actions[0].type === 'addRelation' && b.actions[0].kind === kind, JSON.stringify(b));
  }
  const eq = session('equalLength');
  GeoGuide.setValue(eq, 'seg1', 'AB');
  GeoGuide.setValue(eq, 'seg2', 'CD');
  const eb = GeoGuide.build(eq, doc);
  assert(eb.ok && eb.actions[0].type === 'setEqualSegments');
});

test('角平分线生成派生点与射线', () => {
  const s = session('bisector');
  GeoGuide.setValue(s, 'v', 'V');
  GeoGuide.setValue(s, 'a', 'A');
  GeoGuide.setValue(s, 'b', 'B');
  GeoGuide.setValue(s, 'name', 'P');
  const b = GeoGuide.build(s, doc);
  assert(b.ok && b.actions.length === 2, JSON.stringify(b));
  assert(b.actions[0].type === 'createBisectorPoint');
  assert(b.actions[1].type === 'createRay' && b.actions[1].a === 'V' && b.actions[1].b === 'P');
});

test('圆周、直线、射线动点引导生成 Action', () => {
  const c = session('onCircle');
  GeoGuide.setValue(c, 'name', 'P');
  GeoGuide.setValue(c, 'center', 'O');
  const cb = GeoGuide.build(c, doc);
  assert(cb.ok && cb.actions[0].mode === 'onCircle' && cb.actions[0].center === 'O');

  const l = session('onLine');
  GeoGuide.setValue(l, 'name', 'P');
  GeoGuide.setValue(l, 'line', 'EF');
  const lb = GeoGuide.build(l, doc);
  assert(lb.ok && lb.actions[0].mode === 'onLine' && lb.actions[0].a === 'E' && lb.actions[0].b === 'F');

  const r = session('onRay');
  GeoGuide.setValue(r, 'name', 'P');
  GeoGuide.setValue(r, 'ray', 'GH');
  const rb = GeoGuide.build(r, doc);
  assert(rb.ok && rb.actions[0].mode === 'onRay' && rb.actions[0].a === 'G' && rb.actions[0].b === 'H');
});

test('特殊三角形与常见四边形引导生成 Action', () => {
  const tri = session('specialTriangle');
  GeoGuide.setValue(tri, 'shape', 'rightTriangle');
  GeoGuide.setValue(tri, 'a', 'A');
  GeoGuide.setValue(tri, 'b', 'B');
  GeoGuide.setValue(tri, 'c', 'C');
  const tb = GeoGuide.build(tri, doc);
  assert(tb.ok && tb.actions[0].type === 'setShape' && tb.actions[0].shapeType === 'rightTriangle');

  const quad = session('quadrilateral');
  GeoGuide.setValue(quad, 'shape', 'rectangle');
  GeoGuide.setValue(quad, 'a', 'A');
  GeoGuide.setValue(quad, 'b', 'B');
  GeoGuide.setValue(quad, 'c', 'C');
  GeoGuide.setValue(quad, 'd', 'D');
  const qb = GeoGuide.build(quad, doc);
  assert(qb.ok && qb.actions[0].type === 'setShape' && qb.actions[0].points.length === 4);
});

test('重复点名与非法操作有校验', () => {
  const s = session('bisector');
  GeoGuide.setValue(s, 'v', 'A');
  GeoGuide.setValue(s, 'a', 'A');
  GeoGuide.setValue(s, 'b', 'B');
  GeoGuide.setValue(s, 'name', 'A');
  const b = GeoGuide.build(s, doc);
  assert(!b.ok && /不能重复|重名|已存在/.test(b.error), JSON.stringify(b));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
