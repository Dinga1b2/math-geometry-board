/* 可视化构造工具箱单元测试：工具清单、步骤校验、Action 生成及与 Guide 一致性 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoDSL = require(path.resolve(__dirname, '../js/core/dsl.js'));
const GeoGuide = require(path.resolve(__dirname, '../js/guide/guide.js'));
const GeoToolbox = require(path.resolve(__dirname, '../js/toolbox/toolbox.js'));
const GeoActionSchema = require(path.resolve(__dirname, '../js/core/action-schema.js'));
const GeoValidator = require(path.resolve(__dirname, '../js/core/geometry-validator.js'));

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

function docWith(points, shapes) {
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

function point(name, x, y) {
  return { name, type: 'fixed', x, y, color: '#111111' };
}

function sampleDoc() {
  return docWith(
    [point('A', -4, -2), point('B', 4, -2), point('C', 0, 3), point('D', 1, 1), point('O', 0, 0)],
    [
      { id: 's1', type: 'segment', a: 'A', b: 'B', color: '#111111' },
      { id: 's2', type: 'segment', a: 'C', b: 'D', color: '#111111' }
    ]
  );
}

function guideActions(opId, values, doc, sessionValues) {
  const session = GeoGuide.createSession(opId, doc);
  assert(session, '无法创建引导会话：' + opId);
  for (const [key, value] of Object.entries(sessionValues || values)) GeoGuide.setValue(session, key, value);
  const built = GeoGuide.build(session, doc);
  assert(built.ok, `${opId} 引导构建失败：${JSON.stringify(built)}`);
  return built.actions;
}

function sameActions(a, b, label) {
  const clean = (list) => list.map((action) => {
    const copy = Object.assign({}, action);
    delete copy.line;
    delete copy.column;
    delete copy.raw;
    delete copy.normalized;
    return copy;
  });
  assert(JSON.stringify(clean(a)) === JSON.stringify(clean(b)),
    `${label} 与 Guide Action 不一致：\n工具=${JSON.stringify(a)}\n引导=${JSON.stringify(b)}`);
}

test('工具箱类别与工具清单只展示实际支持的能力', () => {
  assert(JSON.stringify(GeoToolbox.CATEGORIES.map((c) => c.title)) === JSON.stringify(['基础对象', '几何操作', '条件设置']),
    JSON.stringify(GeoToolbox.CATEGORIES));
  const ids = GeoToolbox.TOOLS.map((t) => t.id);
  assert(JSON.stringify(ids) === JSON.stringify([
    'point', 'segment', 'line', 'circle', 'triangle',
    'midpoint', 'median', 'altitude', 'bisector', 'perpLine',
    'length', 'angle', 'parallel', 'perpendicular'
  ]), JSON.stringify(ids));
  assert(!ids.includes('parallelLine'), '暂不支持的平行线构造不应展示');
  assert(GeoToolbox.UNSUPPORTED.some((u) => u.id === 'parallelLine' && /平行线/.test(u.title)),
    JSON.stringify(GeoToolbox.UNSUPPORTED));
  assert(JSON.stringify(GeoToolbox.toolsByCategory('basic').map((t) => t.title)) ===
    JSON.stringify(['点', '线段', '直线', '圆', '三角形']));
  assert(JSON.stringify(GeoToolbox.toolsByCategory('ops').map((t) => t.title)) ===
    JSON.stringify(['中点', '中线', '高', '角平分线', '垂线']));
  assert(JSON.stringify(GeoToolbox.toolsByCategory('conditions').map((t) => t.title)) ===
    JSON.stringify(['长度', '角度', '平行', '垂直']));
});

test('基础对象 Action 与 Guide 同一操作一致', () => {
  const doc = sampleDoc();
  const cases = [
    ['point', { x: '-1', y: '3/2' }, { name: 'E', x: '-1', y: '3/2' }],
    ['segment', { a: 'A', b: 'B' }, { a: 'A', b: 'B' }],
    ['line', { a: 'A', b: 'C' }, { a: 'A', b: 'C' }],
    ['circle', { center: 'O', radius: '3' }, { center: 'O', radius: '3' }],
    ['triangle', { a: 'A', b: 'B', c: 'C' }, { a: 'A', b: 'B', c: 'C' }]
  ];
  for (const [id, values, guideValues] of cases) {
    const built = GeoToolbox.build(id, values, doc);
    assert(built.ok, `${id} 构建失败：${JSON.stringify(built)}`);
    sameActions(built.actions, guideActions(id, values, doc, guideValues), id);
  }
});

test('几何操作：中点/角平分线与 Guide 一致，中线/高/垂线按既有动作组合', () => {
  const doc = sampleDoc();
  const midBuilt = GeoToolbox.build('midpoint', { a: 'A', b: 'B' }, doc);
  assert(midBuilt.ok, JSON.stringify(midBuilt));
  sameActions(midBuilt.actions, guideActions('midpoint', null, doc, { segment: 'AB', name: 'E' }), 'midpoint');

  const bisBuilt = GeoToolbox.build('bisector', { v: 'A', a: 'B', b: 'C' }, doc);
  assert(bisBuilt.ok, JSON.stringify(bisBuilt));
  sameActions(bisBuilt.actions, guideActions('bisector', null, doc, { v: 'A', a: 'B', b: 'C', name: 'E' }), 'bisector');

  const footGuide = guideActions('foot', null, doc, { from: 'C', segment: 'AB', name: 'E' });
  const midGuide = guideActions('midpoint', null, doc, { segment: 'AB', name: 'E' });

  const median = GeoToolbox.build('median', { vertex: 'C', a: 'A', b: 'B' }, doc);
  assert(median.ok, JSON.stringify(median));
  assert(median.actions.map((a) => a.type).join(',') === 'createMidpoint,createSegment', JSON.stringify(median.actions));
  sameActions([median.actions[0]], midGuide, 'median.midpoint');
  sameActions([median.actions[1]], [{ type: 'createSegment', a: 'C', b: 'E' }], 'median.segment');

  const altitude = GeoToolbox.build('altitude', { vertex: 'C', a: 'A', b: 'B' }, doc);
  assert(altitude.ok, JSON.stringify(altitude));
  assert(altitude.actions.map((a) => a.type).join(',') === 'createFoot,createSegment', JSON.stringify(altitude.actions));
  sameActions([altitude.actions[0]], footGuide, 'altitude.foot');
  sameActions([altitude.actions[1]], [{ type: 'createSegment', a: 'C', b: 'E' }], 'altitude.segment');

  const perp = GeoToolbox.build('perpLine', { from: 'D', a: 'A', b: 'B' }, doc);
  assert(perp.ok, JSON.stringify(perp));
  assert(perp.actions.map((a) => a.type).join(',') === 'createFoot,createLine', JSON.stringify(perp.actions));
  sameActions([perp.actions[0]], guideActions('foot', null, doc, { from: 'D', segment: 'AB', name: 'E' }), 'perpLine.foot');
  sameActions([perp.actions[1]], [{ type: 'createLine', a: 'D', b: 'E' }], 'perpLine.line');
});

test('条件设置 Action 与 Guide / DSL 同一操作一致', () => {
  const doc = sampleDoc();
  const length = GeoToolbox.build('length', { a: 'A', b: 'B', value: '5' }, doc);
  assert(length.ok, JSON.stringify(length));
  sameActions(length.actions, guideActions('distance', null, doc, { segment: 'AB', value: '5' }), 'length');
  const dslLen = GeoDSL.compileCommands(['AB=5'], doc).actions;
  sameActions(length.actions, dslLen, 'length/DSL');

  const angle = GeoToolbox.build('angle', { v: 'B', a: 'A', b: 'C', value: '60' }, doc);
  assert(angle.ok, JSON.stringify(angle));
  sameActions(angle.actions, guideActions('angle', null, doc, { a: 'A', v: 'B', b: 'C', value: '60' }), 'angle');
  const dslAngle = GeoDSL.compileCommands(['∠ABC=60°'], doc).actions;
  sameActions(angle.actions, dslAngle, 'angle/DSL');

  const parallel = GeoToolbox.build('parallel', { line1: 'AB', line2: 'CD' }, doc);
  assert(parallel.ok, JSON.stringify(parallel));
  sameActions(parallel.actions, guideActions('parallel', null, doc, { line1: 'AB', line2: 'CD' }), 'parallel');

  const perpendicular = GeoToolbox.build('perpendicular', { line1: 'AB', line2: 'CD' }, doc);
  assert(perpendicular.ok, JSON.stringify(perpendicular));
  sameActions(perpendicular.actions, guideActions('perpendicular', null, doc, { line1: 'AB', line2: 'CD' }), 'perpendicular');
});

test('无法生成的构造不会伪造：缺对象/重复点/非法数值给出清晰错误', () => {
  const doc = sampleDoc();
  let r = GeoToolbox.build('segment', { a: 'A', b: 'A' }, doc);
  assert(!r.ok && /不能是同一个点/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('triangle', { a: 'A', b: 'B', c: 'A' }, doc);
  assert(!r.ok && /三个顶点不能相同/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('segment', { a: 'A', b: 'Z' }, doc);
  assert(!r.ok && /点 Z 不存在/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('circle', { center: 'O', radius: '0' }, doc);
  assert(!r.ok && /大于 0/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('circle', { center: 'O', radius: 'abc' }, doc);
  assert(!r.ok && /无法解析|数值/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('length', { a: 'A', b: 'B', value: '-2' }, doc);
  assert(!r.ok && /大于 0/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('angle', { v: 'B', a: 'A', b: 'C', value: '180' }, doc);
  assert(!r.ok && /0° 到 180°/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('angle', { v: 'B', a: 'A', b: 'C', value: '0' }, doc);
  assert(!r.ok && /0° 到 180°/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('parallel', { line1: 'AB', line2: 'BA' }, doc);
  assert(!r.ok && /两条线不能相同/.test(r.error), JSON.stringify(r));
  r = GeoToolbox.build('parallel', { line1: 'AB', line2: 'AC' }, doc);
  assert(!r.ok && /不存在/.test(r.error), JSON.stringify(r));
});

test('步骤提示与对象不足提示', () => {
  const doc = sampleDoc();
  const session = GeoToolbox.createSession('segment', doc);
  assert(session && session.values.a === '' && session.values.b === '', JSON.stringify(session));
  const pending = GeoToolbox.pendingStep('segment', session.values);
  assert(pending && pending.key === 'a' && /第一个端点/.test(pending.prompt), JSON.stringify(pending));
  const incomplete = GeoToolbox.build('segment', session.values, doc);
  assert(!incomplete.ok && /第一个端点/.test(incomplete.error), JSON.stringify(incomplete));

  const twoPoints = docWith([point('A', 0, 0), point('B', 2, 0)], []);
  assert(/至少需要 3 个已有点，当前只有 2 个/.test(GeoToolbox.objectShortage('triangle', twoPoints)),
    GeoToolbox.objectShortage('triangle', twoPoints));
  assert(/至少需要 2 条线段\/直线\/射线/.test(GeoToolbox.objectShortage('parallel', twoPoints)),
    GeoToolbox.objectShortage('parallel', twoPoints));
  assert(GeoToolbox.objectShortage('point', twoPoints) === null);

  const fullPoints = [];
  for (let i = 0; i < 26; i += 1) fullPoints.push(point(String.fromCharCode(65 + i), i, 0));
  const fullDoc = docWith(fullPoints, []);
  const noName = GeoToolbox.build('point', { x: '1', y: '2' }, fullDoc);
  assert(!noName.ok && /A–Z 已用完/.test(noName.error), JSON.stringify(noName));
});

test('工具箱 Actions 通过 ActionSchema 预验证（含重复图形冲突）', () => {
  const doc = sampleDoc();
  const schemaCtx = {
    points: new Map(GeoCore.pointObjects(doc).map((o) => [o.name, o.pointType || 'fixed'])),
    shapes: GeoCore.shapeObjects(doc).map((s) => ({
      id: s.id,
      type: s.shapeType === 'polygon' ? 'polygon' : s.shapeType,
      shapeType: s.shapeType,
      a: s.refs && GeoCore.refName(s.refs.a),
      b: s.refs && GeoCore.refName(s.refs.b),
      center: s.refs && GeoCore.refName(s.refs.center),
      r: s.params && s.params.radius,
      pts: s.refs && s.refs.points ? s.refs.points.map(GeoCore.refName) : []
    }))
  };
  const samples = {
    point: { x: '1', y: '2' },
    segment: { a: 'A', b: 'C' },
    line: { a: 'A', b: 'C' },
    circle: { center: 'O', radius: '2' },
    triangle: { a: 'A', b: 'B', c: 'C' },
    midpoint: { a: 'A', b: 'B' },
    median: { vertex: 'C', a: 'A', b: 'B' },
    altitude: { vertex: 'C', a: 'A', b: 'B' },
    bisector: { v: 'A', a: 'B', b: 'C' },
    perpLine: { from: 'D', a: 'A', b: 'B' },
    length: { a: 'A', b: 'B', value: '5' },
    angle: { v: 'B', a: 'A', b: 'C', value: '60' },
    parallel: { line1: 'AB', line2: 'CD' },
    perpendicular: { line1: 'AB', line2: 'CD' }
  };
  for (const tool of GeoToolbox.TOOLS) {
    const built = GeoToolbox.build(tool.id, samples[tool.id], doc);
    assert(built.ok, `${tool.id} 构建失败：${JSON.stringify(built)}`);
    const pass = GeoActionSchema.validateBatch(built.actions, schemaCtx);
    assert(pass.ok, `${tool.id} 未通过 Schema：${JSON.stringify(pass.errors)}`);
  }

  const dup = GeoToolbox.build('segment', { a: 'A', b: 'B' }, doc);
  assert(dup.ok, JSON.stringify(dup));
  const fail = GeoActionSchema.validateBatch(dup.actions, schemaCtx);
  assert(!fail.ok && /已存在/.test(fail.errors.map((e) => e.error).join('；')), JSON.stringify(fail.errors));
});

test('边候选去重：AB/BA 与多边形边/显式线段合并，真正不同线仍保留', () => {
  const one = GeoToolbox.dedupeLineHits([
    { a: 'A', b: 'B', d: 2 },
    { a: 'B', b: 'A', d: 1 }
  ]);
  assert(one.length === 1 && one[0].d === 1, JSON.stringify(one));

  const polyAndSeg = GeoToolbox.dedupeLineHits([
    { a: 'B', b: 'C', d: 3 },
    { a: 'C', b: 'B', d: 3 }
  ]);
  assert(polyAndSeg.length === 1, JSON.stringify(polyAndSeg));
  assert(polyAndSeg[0].a === 'B' && polyAndSeg[0].b === 'C', JSON.stringify(polyAndSeg));

  const different = GeoToolbox.dedupeLineHits([
    { a: 'A', b: 'B', d: 2 },
    { a: 'C', b: 'D', d: 2 }
  ]);
  assert(different.length === 2, JSON.stringify(different));
  assert(JSON.stringify(different.map((h) => h.a + h.b)) === JSON.stringify(['AB', 'CD']), JSON.stringify(different));

  const filtered = GeoToolbox.dedupeLineHits([
    { a: 'A', b: 'A', d: 0 },
    { a: '', b: 'B', d: 0 },
    null
  ]);
  assert(filtered.length === 0, JSON.stringify(filtered));
});

test('预览失效判定：模型令牌或 Action 不一致都视为失效', () => {
  const actions = [{ type: 'createMidpoint', name: 'C', a: 'A', b: 'B' }];
  assert(GeoToolbox.actionsEqual(actions, JSON.parse(JSON.stringify(actions))));
  assert(!GeoToolbox.actionsEqual(actions, [{ type: 'createMidpoint', name: 'D', a: 'A', b: 'B' }]));

  assert(!GeoToolbox.previewIsStale(
    { ok: true, token: 't1', actions },
    { ok: true, token: 't1', actions: JSON.parse(JSON.stringify(actions)) }
  ));
  assert(GeoToolbox.previewIsStale(
    { ok: true, token: 't1', actions },
    { ok: true, token: 't2', actions }
  ), '模型令牌变化应判失效');
  assert(GeoToolbox.previewIsStale(
    { ok: true, token: 't1', actions },
    { ok: true, token: 't1', actions: [{ type: 'createMidpoint', name: 'D', a: 'A', b: 'B' }] }
  ), 'Action 不一致应判失效');
  assert(GeoToolbox.previewIsStale(
    { ok: true, token: 't1', actions },
    { ok: false, token: 't1', actions: [], error: 'x' }
  ), '当前构建失败应判失效');
  assert(GeoToolbox.previewIsStale(null, { ok: true, token: 't1', actions }), '没有预览应判失效');
});

test('会话清理规范状态清空全部待定字段', () => {
  const cleared = GeoToolbox.clearedSessionState();
  assert(cleared.session === null && cleared.built === null && cleared.notice === '' &&
    cleared.previewToken === null, JSON.stringify(cleared));
  assert(Object.keys(cleared).sort().join(',') === 'built,notice,previewToken,session', JSON.stringify(cleared));
});

test('预检查分类：按结构化状态区分几何冲突、构造失败、警告与不可预检', () => {
  const conflict = GeoToolbox.classifyPrecheck({
    introducedErrors: [
      { code: 'SOME_FUTURE_CODE', status: 'conflict', level: 'error', message: '两个对象重合', refs: ['A', 'B'] },
      { code: 'ANOTHER_CODE', status: 'unresolved', level: 'error', message: '坐标无法确定', refs: ['C'] }
    ],
    warnings: [{ code: 'W', status: 'underconstrained', level: 'warning', message: '存在自由点', refs: [] }]
  });
  assert(!conflict.ok && conflict.status === 'blocked' && conflict.category === 'geometry-conflict',
    JSON.stringify(conflict));
  assert(conflict.message.includes('几何冲突或退化') && conflict.message.includes('两个对象重合'),
    conflict.message);
  assert(conflict.issues.length === 2 && conflict.warnings.length === 1, JSON.stringify(conflict));

  const unresolved = GeoToolbox.classifyPrecheck({
    introducedErrors: [{ code: 'X', status: 'unresolved', level: 'error', message: '交点无法确定', refs: [] }]
  });
  assert(!unresolved.ok && unresolved.category === 'geometry-unresolved', JSON.stringify(unresolved));

  const construction = GeoToolbox.classifyPrecheck({
    executionErrors: [{ code: 'E_X', error: '点 A 已在直线 BC 上' }]
  });
  assert(!construction.ok && construction.category === 'construction-failure' &&
    /构造失败/.test(construction.message) && /已在直线/.test(construction.message),
    JSON.stringify(construction));

  // 普通警告（即使在警告文案/代码里出现“退化”字样）不阻止执行
  const warning = GeoToolbox.classifyPrecheck({
    introducedErrors: [],
    warnings: [{ code: 'POLYGON_DEGENERATE', status: 'conflict', level: 'warning', message: '文案里出现退化也不应阻止' }]
  });
  assert(warning.ok && warning.status === 'warning' && warning.category === 'warning' &&
    warning.issues.length === 0, JSON.stringify(warning));

  const passed = GeoToolbox.classifyPrecheck({ introducedErrors: [], warnings: [] });
  assert(passed.ok && passed.status === 'passed' && passed.category === null, JSON.stringify(passed));

  const unsupported = GeoToolbox.classifyPrecheck({ unsupported: true });
  assert(!unsupported.ok && unsupported.status === 'blocked' && unsupported.category === 'unsupported' &&
    /暂不支持预检查/.test(unsupported.message), JSON.stringify(unsupported));

  // 错误项按结构化 status 判定：未知状态不会被误判为几何冲突，但仍会阻止确认
  const other = GeoToolbox.classifyPrecheck({
    introducedErrors: [{ code: 'POLYGON_DEGENERATE', status: 'pending', level: 'error', message: '待定错误' }]
  });
  assert(!other.ok && other.category === 'geometry-error', JSON.stringify(other));
});

test('P3-D 失败分类：按结构化来源/错误对象/错误码归类，不按文案猜测，未知归入 error', () => {
  // 普通异常：无结构化信息 → error（不得误报 unsupported）
  const plain = GeoToolbox.classifyFailure({
    source: 'baseline',
    error: new Error('internal-boom'),
    message: '预演运行异常（internal-boom）'
  });
  assert(!plain.ok && plain.status === 'blocked' && plain.category === 'error' &&
    plain.category !== 'unsupported' && plain.message.includes('internal-boom') &&
    plain.issues[0].message.includes('预演运行异常（internal-boom）'), JSON.stringify(plain));

  // 仅文案包含“不支持”但无结构化信息：不猜测类型，仍归 error
  const textOnly = GeoToolbox.classifyFailure({ message: '该操作暂不支持预检查：猜测文案' });
  assert(!textOnly.ok && textOnly.category === 'error', JSON.stringify(textOnly));

  // 显式类别/错误对象 status/code 优先
  const explicitUnsupported = GeoToolbox.classifyFailure({ category: 'unsupported', message: '功能未提供' });
  assert(explicitUnsupported.category === 'unsupported' &&
    /暂不支持预检查/.test(explicitUnsupported.message), JSON.stringify(explicitUnsupported));
  const codeUnsupported = GeoToolbox.classifyFailure({ error: { code: 'E_DOWNGRADE_UNSUPPORTED', message: '降级不支持' } });
  assert(codeUnsupported.category === 'unsupported', JSON.stringify(codeUnsupported));
  const conflict = GeoToolbox.classifyFailure({
    error: { status: 'conflict', code: 'CONSTRAINT_PARALLEL_UNSATISFIED', message: '不满足平行关系' }
  });
  assert(conflict.category === 'geometry-conflict' && /几何冲突或退化/.test(conflict.message) &&
    /不满足平行关系/.test(conflict.message), JSON.stringify(conflict));
  const unresolved = GeoToolbox.classifyFailure({
    error: { status: 'unresolved', code: 'CONSTRAINT_UNRESOLVED', message: '缺少条件点' }
  });
  assert(unresolved.category === 'geometry-unresolved' && /几何结果无法确定/.test(unresolved.message) &&
    /缺少条件点/.test(unresolved.message), JSON.stringify(unresolved));
  const construction = GeoToolbox.classifyFailure({
    error: { code: 'E_ACTION_FAILED', message: '点 A 已在直线 BC 上' }
  });
  assert(construction.category === 'construction-failure' && /构造失败/.test(construction.message), JSON.stringify(construction));
  const unknownCode = GeoToolbox.classifyFailure({ error: { code: 'E_UNKNOWN_NEW', message: '未知错误码' } });
  assert(unknownCode.category === 'error' && /未知错误码/.test(unknownCode.message), JSON.stringify(unknownCode));
});

test('预演只拦截相对基线新增的验证错误，不重复拦截既有问题', () => {
  const baseline = {
    errors: [{ code: 'OLD', status: 'conflict', level: 'error', message: '旧问题', refs: ['A', 'B'] }],
    warnings: [{ code: 'W', status: 'underconstrained', level: 'warning', message: '旧警告', refs: ['A'] }]
  };
  const current = {
    errors: [
      { code: 'OLD', status: 'conflict', level: 'error', message: '旧问题文案变化', refs: ['A', 'B'] },
      { code: 'NEW', status: 'conflict', level: 'error', message: '新退化', refs: ['A', 'C'] }
    ],
    warnings: [
      { code: 'W', status: 'underconstrained', level: 'warning', message: '旧警告', refs: ['A'] },
      { code: 'NW', status: 'underconstrained', level: 'warning', message: '新警告', refs: ['B'] }
    ]
  };
  const diff = GeoToolbox.introducedValidationIssues(baseline, current);
  assert(diff.errors.length === 1 && diff.errors[0].code === 'NEW', JSON.stringify(diff.errors));
  assert(diff.warnings.length === 1 && diff.warnings[0].code === 'NW', JSON.stringify(diff.warnings));
  const pc = GeoToolbox.classifyPrecheck({ introducedErrors: diff.errors, warnings: diff.warnings });
  assert(!pc.ok && pc.category === 'geometry-conflict', JSON.stringify(pc));
  assert(GeoToolbox.validationIssueKey({ code: 'X', refs: ['A', 'B'], message: '一' }) ===
    GeoToolbox.validationIssueKey({ code: 'X', refs: ['A', 'B'], message: '二' }), '同一问题应只由 code 与 refs 判定');
});

test('真实验证器：共线三角形与重合点线段产生 conflict，分类为几何冲突', () => {
  const basePts = [point('A', 0, 0), point('B', 2, 0), point('C', 4, 0)];
  const baseVal = GeoValidator.validateDocument(docWith(basePts, []));
  assert(baseVal.status === 'valid', JSON.stringify(baseVal.summary));

  const polyVal = GeoValidator.validateDocument(docWith(basePts, [
    { id: 's1', type: 'polygon', pts: ['A', 'B', 'C'], color: '#111111' }
  ]));
  const polyDiff = GeoToolbox.introducedValidationIssues(baseVal, polyVal);
  assert(polyDiff.errors.some((e) => e.code === 'POLYGON_DEGENERATE' && e.status === 'conflict'),
    JSON.stringify(polyDiff.errors));
  const polyPc = GeoToolbox.classifyPrecheck({ introducedErrors: polyDiff.errors, warnings: polyDiff.warnings });
  assert(!polyPc.ok && polyPc.category === 'geometry-conflict', JSON.stringify(polyPc));

  const samePts = [point('A', 1, 1), point('B', 1, 1)];
  const sameBase = GeoValidator.validateDocument(docWith(samePts, []));
  assert(sameBase.status === 'valid', JSON.stringify(sameBase.summary));
  const segVal = GeoValidator.validateDocument(docWith(samePts, [
    { id: 's2', type: 'segment', a: 'A', b: 'B', color: '#111111' }
  ]));
  const segDiff = GeoToolbox.introducedValidationIssues(sameBase, segVal);
  assert(segDiff.errors.some((e) => e.code === 'SEGMENT_DEGENERATE' && e.status === 'conflict'),
    JSON.stringify(segDiff.errors));
  const segPc = GeoToolbox.classifyPrecheck({ introducedErrors: segDiff.errors, warnings: segDiff.warnings });
  assert(!segPc.ok && segPc.category === 'geometry-conflict', JSON.stringify(segPc));
});

test('授权绑定快照：会话、工具、参数、Action、模型或版本任一变化都不匹配', () => {
  const actions = [{ type: 'setDistance', a: 'A', b: 'B', value: 5, exact: '5' }];
  const baseInput = {
    sessionId: 1, toolId: 'length', values: { a: 'A', b: 'B', value: '5' },
    modelToken: 'm1', actions, epoch: 1
  };
  const base = GeoToolbox.createPreviewBinding(baseInput);
  assert(GeoToolbox.samePreviewBinding(base, GeoToolbox.createPreviewBinding(Object.assign({}, baseInput, {
    values: { value: '5', b: 'B', a: 'A' }
  }))), '字段顺序不同但内容相同的参数快照应匹配');
  assert(GeoToolbox.samePreviewBinding(base, base), '同一绑定应与自身匹配');
  assert(!GeoToolbox.samePreviewBinding(base, null), '空绑定不匹配');

  // 修改原 actions 对象不应污染已捕获绑定的深拷贝快照
  const separate = GeoToolbox.createPreviewBinding(Object.assign({}, baseInput, { actions }));
  actions[0].value = 7;
  actions[0].exact = '7';
  assert(GeoToolbox.samePreviewBinding(base, separate), '绑定应保存独立的 Action 快照');

  const variants = [
    ['参数变化', { values: { a: 'A', b: 'B', value: '7' } }],
    ['参数类型变化（数字与字符串严格区分）', { values: { a: 'A', b: 'B', value: 5 } }],
    ['选择变化', { values: { a: 'A', b: 'C', value: '5' } }],
    ['模型变化', { modelToken: 'm2' }],
    ['Action 变化', { actions: [{ type: 'setDistance', a: 'A', b: 'B', value: 5, exact: '5' }, { type: 'createPoint', name: 'Q' }] }],
    ['会话标识变化', { sessionId: 2 }],
    ['工具变化', { toolId: 'angle' }],
    ['版本变化（改回原值后旧授权仍失效）', { epoch: 2 }]
  ];
  for (const [label, patch] of variants) {
    const other = GeoToolbox.createPreviewBinding(Object.assign({}, baseInput, patch));
    assert(!GeoToolbox.samePreviewBinding(base, other), label + ' 应判定为不同绑定');
  }
});

test('Action 结构化比较：忽略对象键顺序、保留数组顺序、严格区分字段与类型', () => {
  const base = [{ type: 'setDistance', a: 'A', b: 'B', value: 5, exact: '5' }];
  assert(GeoToolbox.actionsEqual(base, [{ exact: '5', value: 5, b: 'B', a: 'A', type: 'setDistance' }]),
    '顶层对象键顺序不应影响比较');
  assert(GeoToolbox.actionsEqual(
    [{ type: 'x', meta: { p: 1, q: { r: 2, s: 3 } }, list: [1, 2] }],
    [{ list: [1, 2], meta: { q: { s: 3, r: 2 }, p: 1 }, type: 'x' }]
  ), '嵌套对象键顺序不应影响比较');
  assert(!GeoToolbox.actionsEqual(
    [{ type: 'x', list: [1, 2] }],
    [{ type: 'x', list: [2, 1] }]
  ), '嵌套数组顺序变化应判定不一致');
  assert(!GeoToolbox.actionsEqual(
    [{ type: 'a' }, { type: 'b' }],
    [{ type: 'b' }, { type: 'a' }]
  ), 'Action 数组元素顺序变化应判定不一致');
  assert(!GeoToolbox.actionsEqual(base, [{ type: 'setDistance', a: 'A', b: 'B', value: 6, exact: '5' }]),
    '字段值变化应判定不一致');
  assert(!GeoToolbox.actionsEqual([{ type: 'x', value: 5 }], [{ type: 'x', value: '5' }]), '数字与字符串应区分');
  assert(!GeoToolbox.actionsEqual([{ type: 'x', value: true }], [{ type: 'x', value: 'true' }]), '布尔与字符串应区分');
  assert(!GeoToolbox.actionsEqual([{ type: 'x', value: null }], [{ type: 'x', value: '' }]), 'null 与空字符串应区分');
  assert(!GeoToolbox.actionsEqual([{ type: 'x', value: null }], [{ type: 'x', value: undefined }]), 'null 与 undefined 应区分');
  assert(!GeoToolbox.actionsEqual([{ type: 'x' }], [{ type: 'x', value: undefined }]), '缺失字段与 undefined 应区分');
  assert(!GeoToolbox.actionsEqual([{ type: 'x', value: 1 }], [{ type: 'x', value: 1, extra: 2 }]), '不得忽略额外字段');
});

test('参数快照：保留原始类型、null/空串/数字/布尔严格区分、键序稳定', () => {
  const snap = (v) => GeoToolbox.valuesSnapshot(v);
  assert(snap({ a: 'A', b: '' }) !== snap({ b: null, a: 'A' }), '空字符串与 null 应区分');
  assert(snap({ v: null }) !== snap({ v: undefined }), 'null 与 undefined 应区分');
  assert(snap({ value: 5 }) !== snap({ value: '5' }), '数字与字符串应区分');
  assert(snap({ value: true }) !== snap({ value: 'true' }), '布尔与字符串应区分');
  assert(snap({ value: 0 }) !== snap({ value: false }), '数字 0 与布尔 false 应区分');
  assert(snap({ value: 5 }) === snap({ value: 5 }), '相同类型与值应一致');
  assert(snap({ a: 'A', b: '' }) === snap({ b: '', a: 'A' }), '字段顺序不应影响快照');
  assert(snap({ value: '5' }) !== snap({ value: '7' }), '不同参数值应可区分');
  assert(snap({ a: { y: 2, x: 1 } }) === snap({ a: { x: 1, y: 2 } }), '嵌套对象键序不应影响快照');
  assert(snap({ a: [1, 2] }) !== snap({ a: [2, 1] }), '数组顺序应区分');
  assert(snap(null) === '[]' && snap(undefined) === '[]', '空参数应得到稳定快照');
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
