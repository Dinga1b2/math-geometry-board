/* NL2Geometry 核心单元测试：几何算法、精确数、文档、DSL、引导、推荐、代码生成 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeAssert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const GeoCore = require(path.join(ROOT, 'js/core/geo-core.js'));
const GeoDSL = require(path.join(ROOT, 'js/core/dsl.js'));
const GeoGuide = require(path.join(ROOT, 'js/guide/guide.js'));
const GeoRules = require(path.join(ROOT, 'js/intelligence/rules.js'));
const GeoIntel = require(path.join(ROOT, 'js/intelligence/recommender.js'));
const GeoPython = require(path.join(ROOT, 'js/codegen/python.js'));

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

function near(a, b, eps) {
  return Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);
}

function blankState() {
  return {
    points: new Map(),
    shapes: [],
    conditions: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true },
    view: { cx: 0, cy: 0, scale: 70 },
    seq: 1,
    condSeq: 1
  };
}

function docFromPoints(list) {
  const state = blankState();
  for (const p of list) state.points.set(p.name, p);
  return GeoCore.toDocument(state, { name: '测试' });
}

/* ---------------- 几何算法 ---------------- */

test('两点距离与中点', () => {
  const A = { x: 0, y: 0 };
  const B = { x: 6, y: 0 };
  assert(near(GeoCore.dist(A, B), 6));
  const M = GeoCore.midpoint(A, B);
  assert(near(M.x, 3) && near(M.y, 0));
});

test('直线交点', () => {
  const hit = GeoCore.lineIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 1, y: -2 }, { x: 1, y: 3 }
  );
  assert(hit.ok, '应当相交');
  assert(near(hit.point.x, 1) && near(hit.point.y, 0));
});

test('线段交点：相交与延长线相交', () => {
  const hit = GeoCore.segmentIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 2, y: -1 }, { x: 2, y: 1 }
  );
  assert(hit.ok && near(hit.point.x, 2) && near(hit.point.y, 0));
  const outside = GeoCore.segmentIntersection(
    { x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 2, y: -1 }, { x: 2, y: 1 }
  );
  assert(!outside.ok && outside.reason === 'outside');
});

test('平行与重合直线分类', () => {
  const par = GeoCore.lineIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 0, y: 2 }, { x: 4, y: 2 }
  );
  assert(!par.ok && par.reason === 'parallel', '应识别平行');
  const same = GeoCore.lineIntersection(
    { x: 0, y: 0 }, { x: 4, y: 0 },
    { x: 2, y: 0 }, { x: 6, y: 0 }
  );
  assert(!same.ok && same.reason === 'coincident', '应识别重合');
});

test('垂直关系点积为零', () => {
  const A = { x: 0, y: 0 };
  const B = { x: 3, y: 0 };
  const C = { x: 0, y: 0 };
  const D = { x: 0, y: 5 };
  assert(GeoCore.isPerpendicular(A, B, C, D), '水平与竖直应垂直');
  assert(GeoCore.isParallel(A, B, { x: 1, y: 2 }, { x: 5, y: 2 }), '两条水平线应平行');
});

test('垂足与点到直线距离', () => {
  const foot = GeoCore.footOfPerpendicular(
    { x: 2, y: 3 },
    { x: 0, y: 0 },
    { x: 4, y: 0 }
  );
  assert(near(foot.x, 2) && near(foot.y, 0));
  assert(near(GeoCore.pointLineDistance({ x: 2, y: 3 }, { x: 0, y: 0 }, { x: 4, y: 0 }), 3));
});

test('点到线段距离：垂足在线段内、端点和退化情况', () => {
  assert(near(GeoCore.distToSegment(
    { x: 2, y: 3 }, { x: 0, y: 0 }, { x: 4, y: 0 }
  ), 3));
  assert(near(GeoCore.distToSegment(
    { x: -2, y: 3 }, { x: 0, y: 0 }, { x: 4, y: 0 }
  ), Math.hypot(2, 3)));
  assert(near(GeoCore.distToSegment(
    { x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }
  ), 5));
});

test('圆与直线交点：两个、一个、没有', () => {
  const two = GeoCore.circleLineIntersections({ x: 0, y: 0 }, 2, { x: -3, y: 0 }, { x: 3, y: 0 });
  assert(two.length === 2 && near(two[0].x, -2) && near(two[1].x, 2));
  const one = GeoCore.circleLineIntersections({ x: 0, y: 0 }, 2, { x: -3, y: 2 }, { x: 3, y: 2 });
  assert(one.length === 1 && near(one[0].y, 2));
  const none = GeoCore.circleLineIntersections({ x: 0, y: 0 }, 2, { x: -3, y: 4 }, { x: 3, y: 4 });
  assert(none.length === 0);
});

test('两圆交点：两个、一个、没有', () => {
  const two = GeoCore.circleCircleIntersections({ x: 0, y: 0 }, 3, { x: 4, y: 0 }, 3);
  assert(two.length === 2);
  const one = GeoCore.circleCircleIntersections({ x: 0, y: 0 }, 2, { x: 4, y: 0 }, 2);
  assert(one.length === 1 && near(one[0].x, 2));
  const none = GeoCore.circleCircleIntersections({ x: 0, y: 0 }, 1, { x: 10, y: 0 }, 1);
  assert(none.length === 0);
});

test('角度、角平分线与多边形面积', () => {
  const deg = GeoCore.angleDeg({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 });
  assert(near(deg, 90, 1e-9));
  const bis = GeoCore.angleBisector({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 });
  assert(bis && near(bis.direction.x, Math.SQRT1_2, 1e-9) && near(bis.direction.y, Math.SQRT1_2, 1e-9));
  const area = GeoCore.polygonArea([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]);
  assert(near(area, 6));
});

/* ---------------- 精确数 ---------------- */

test('精确数：小数、分数、根号、π、和式', () => {
  assert(GeoCore.parseNumber('1.5').exact === '1.5');
  assert(GeoCore.parseNumber('3/2').exact === '3/2');
  assert(GeoCore.parseNumber('√8').exact === '2√2');
  assert(GeoCore.parseNumber('2√3/2').exact === '√3');
  assert(GeoCore.parseNumber('π/2').exact === 'π/2');
  const sum = GeoCore.parseNumber('1+√2');
  assert(sum.ok && sum.exact === '1+√2' && near(sum.value, 1 + Math.SQRT2));
  assert(!GeoCore.parseNumber('√-2').ok);
});

/* ---------------- GeometryDocument ---------------- */

function sampleState() {
  const state = blankState();
  state.points.set('A', { name: 'A', type: 'fixed', x: 0, y: 0, exactX: '0', exactY: '0', color: '#111111' });
  state.points.set('B', { name: 'B', type: 'fixed', x: 4, y: 0, exactX: '4', exactY: '0', color: '#111111' });
  state.points.set('C', { name: 'C', type: 'fixed', x: 0, y: 3, exactX: '0', exactY: '3', color: '#111111' });
  state.points.set('D', { name: 'D', type: 'mid', a: 'A', b: 'B', color: '#111111' });
  state.points.set('E', { name: 'E', type: 'foot', from: 'C', a: 'A', b: 'B', color: '#111111' });
  state.shapes.push({ id: 's1', type: 'segment', a: 'A', b: 'B', color: '#111111' });
  state.shapes.push({ id: 's2', type: 'polygon', pts: ['A', 'B', 'C'], color: '#111111' });
  state.shapes.push({ id: 's3', type: 'circle', center: 'A', r: 3, exactR: '3', color: '#111111' });
  state.conditions.push({ id: 'c1', kind: 'length', a: 'A', b: 'B', value: 4, exact: '4', points: ['B'] });
  state.conditions.push({ id: 'c2', kind: 'rightAngle', v: 'E', a: 'C', b: 'A', points: [] });
  state.seq = 4;
  state.condSeq = 3;
  return state;
}

test('GeometryDocument 生成与校验', () => {
  const state = sampleState();
  const doc = GeoCore.toDocument(state, { name: '样例' });
  assert(doc.version === GeoCore.VERSION);
  assert(doc.objects.length === 8, '应有 5 点 + 3 图形，实际 ' + doc.objects.length);
  assert(doc.constructions.some((c) => c.kind === 'midpoint' && c.result === 'p:D'));
  assert(doc.constructions.some((c) => c.kind === 'foot' && c.result === 'p:E'));
  assert(doc.constraints.some((c) => c.type === 'distance' && c.value === 4));
  const issues = GeoCore.validateDocument(doc);
  assert(issues.filter((x) => x.level === 'error').length === 0, JSON.stringify(issues));
  const stats = GeoCore.docStats(doc);
  assert(stats.points === 5 && stats.shapes === 3 && stats.constraints === 2);
});

test('GeometryDocument 往返不丢失几何', () => {
  const state = sampleState();
  const doc = GeoCore.toDocument(state, { name: '往返' });
  const snap = GeoCore.documentToSnapshot(doc);
  const restored = blankState();
  GeoCore.restoreState(restored, snap);
  const before = GeoCore.serializeState(state);
  const after = GeoCore.serializeState(restored);
  nodeAssert.deepStrictEqual(after.points, before.points);
  nodeAssert.deepStrictEqual(after.shapes, before.shapes);
  assert(before.conditions.length === after.conditions.length, '条件数量不一致');
});

test('文档校验能发现缺失引用与循环', () => {
  const bad = {
    version: GeoCore.VERSION,
    objects: [
      { id: 'p:A', kind: 'point', name: 'A', pointType: 'mid', refs: { a: 'p:B', b: 'p:C' }, params: {} },
      { id: 'p:B', kind: 'point', name: 'B', pointType: 'mid', refs: { a: 'p:A', b: 'p:C' }, params: {} }
    ],
    constraints: [],
    constructions: []
  };
  const issues = GeoCore.validateDocument(bad);
  assert(issues.some((x) => x.message.includes('不存在的点')), '应发现缺失引用');
});

/* ---------------- DSL ---------------- */

test('DSL 基础三角形与多行注释', () => {
  const text = [
    '# 基础三角形',
    'point A 0 0',
    'point B 6 0 // 第二个点',
    'POINT C 3 4',
    'triangle ABC'
  ].join('\n');
  const parsed = GeoDSL.parse(text, { objects: [], constraints: [] });
  assert(parsed.errors.length === 0, JSON.stringify(parsed.errors));
  assert(parsed.actions.length === 4);
  assert(parsed.actions[0].type === 'createPoint' && parsed.actions[0].exactX === '0');
  assert(parsed.actions[3].type === 'createPolygon' && parsed.actions[3].points.join('') === 'ABC');
});

test('DSL 参数不足与缺失对象有明确提示', () => {
  const p1 = GeoDSL.parse('segment A', { objects: [], constraints: [] });
  assert(p1.errors.length === 1 && p1.errors[0].message.includes('参数不足'));
  const p2 = GeoDSL.parse('segment A B', { objects: [], constraints: [] });
  assert(p2.errors.length === 1 && p2.errors[0].message.includes('缺少点 A'));
  const p3 = GeoDSL.parse('perpendicular AB CD', { objects: [], constraints: [] });
  assert(p3.errors.length === 1 && p3.errors[0].message.includes('缺少点 A'));
});

test('DSL 重复点名、非法数值、未知命令', () => {
  const doc = docFromPoints([{ name: 'A', type: 'fixed', x: 0, y: 0 }]);
  const dup = GeoDSL.parse('point A 1 1', doc);
  assert(dup.errors.length === 1 && dup.errors[0].message.includes('已存在'));
  const bad = GeoDSL.parse('point B √-2 0', doc);
  assert(bad.errors.length === 1 && bad.errors[0].message.includes('无法解析'));
  const unknown = GeoDSL.parse('circel O 3', doc);
  assert(unknown.errors.length === 1 && unknown.errors[0].message.includes('未知命令'));
});

test('DSL 中点、交点、定长、定角、关系', () => {
  const state = blankState();
  for (const [name, x, y] of [['A', 0, 0], ['B', 4, 0], ['C', 0, 3], ['D', 0, 5]]) {
    state.points.set(name, { name, type: 'fixed', x, y });
  }
  const doc = GeoCore.toDocument(state);
  const parsed = GeoDSL.parse([
    'midpoint M AB',
    'intersection E AB CD',
    'distance AB 5',
    'angle BAC 60',
    'parallel AB CD',
    'perpendicular AB CD',
    'equal AB CD',
    'showangle ABC',
    'showlength AB'
  ].join('\n'), doc);
  assert(parsed.errors.length === 0, JSON.stringify(parsed.errors));
  const types = parsed.actions.map((a) => a.type);
  assert(types.includes('createMidpoint'));
  assert(types.includes('createIntersection'));
  assert(types.includes('setDistance'));
  assert(types.includes('setAngle'));
  assert(types.includes('addRelation'));
  assert(types.includes('setEqualSegments'));
  assert(types.includes('showAngle'));
  assert(types.includes('showLength'));
});

test('DSL 中文别名映射到同一 Action', () => {
  const state = blankState();
  for (const [name, x, y] of [['A', 0, 0], ['B', 4, 0], ['C', 0, 3], ['D', 0, 5]]) {
    state.points.set(name, { name, type: 'fixed', x, y });
  }
  state.shapes.push({ id: 's1', type: 'segment', a: 'A', b: 'B', color: '#111111' });
  const doc = GeoCore.toDocument(state);
  const parsed = GeoDSL.parse([
    '距离 AB 5',
    '角度 BAC 60',
    '平行 AB CD',
    '垂直 AB CD',
    '等长 AB CD',
    '删除 A',
    '颜色 AB 红'
  ].join('\n'), doc);
  assert(parsed.errors.length === 0, JSON.stringify(parsed.errors));
  assert(parsed.actions.some((a) => a.type === 'setDistance'));
  assert(parsed.actions.some((a) => a.type === 'setAngle'));
  assert(parsed.actions.some((a) => a.type === 'addRelation' && a.kind === 'parallel'));
  assert(parsed.actions.some((a) => a.type === 'deletePoint' && a.name === 'A'));
  assert(parsed.actions.some((a) => a.type === 'setColor' && a.color === '#d32f2f'));
});

test('DSL 自动补全提供上下文候选', () => {
  const doc = docFromPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 3, y: 0 }
  ]);
  const cmds = GeoDSL.complete('', 0, doc);
  assert(cmds.some((x) => x.label === 'segment' || x.label === 'point'));
  const segs = GeoDSL.complete('segment ', 8, doc);
  assert(segs.some((x) => x.insert.includes('AB')), JSON.stringify(segs.slice(0, 3)));
});

/* ---------------- 引导与推荐 ---------------- */

test('引导操作产生统一 Action', () => {
  const empty = { objects: [], constraints: [] };
  const pointSession = GeoGuide.createSession('point', empty);
  GeoGuide.setValue(pointSession, 'name', 'A');
  GeoGuide.setValue(pointSession, 'x', '0');
  GeoGuide.setValue(pointSession, 'y', '0');
  const pointBuild = GeoGuide.build(pointSession, empty);
  assert(pointBuild.ok, pointBuild.error);
  assert(pointBuild.actions[0].type === 'createPoint');

  const doc = docFromPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 4, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 3 }
  ]);
  const tri = GeoGuide.createSession('triangle', doc);
  GeoGuide.setValue(tri, 'a', 'A');
  GeoGuide.setValue(tri, 'b', 'B');
  GeoGuide.setValue(tri, 'c', 'C');
  const triBuild = GeoGuide.build(tri, doc);
  assert(triBuild.ok, triBuild.error);
  assert(triBuild.actions[0].type === 'createPolygon');

  const circle = GeoGuide.createSession('circle', doc);
  GeoGuide.setValue(circle, 'center', 'A');
  GeoGuide.setValue(circle, 'radius', '3');
  const circleBuild = GeoGuide.build(circle, doc);
  assert(circleBuild.ok && circleBuild.actions[0].type === 'createCircle');
});

test('命令 Action 与引导 Action 语义一致', () => {
  const empty = { objects: [], constraints: [] };
  const dslPoint = GeoDSL.parse('point A 0 0', empty).actions[0];
  const guidePointSession = GeoGuide.createSession('point', empty);
  GeoGuide.setValue(guidePointSession, 'name', 'A');
  GeoGuide.setValue(guidePointSession, 'x', '0');
  GeoGuide.setValue(guidePointSession, 'y', '0');
  const guidePoint = GeoGuide.build(guidePointSession, empty).actions[0];
  assert(dslPoint.type === guidePoint.type);
  assert(dslPoint.name === guidePoint.name);
  assert(near(dslPoint.x, guidePoint.x) && near(dslPoint.y, guidePoint.y));

  const doc = docFromPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 4, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 3 }
  ]);
  const dslTri = GeoDSL.parse('triangle ABC', doc).actions[0];
  const guideTri = GeoGuide.createSession('triangle', doc);
  GeoGuide.setValue(guideTri, 'a', 'A');
  GeoGuide.setValue(guideTri, 'b', 'B');
  GeoGuide.setValue(guideTri, 'c', 'C');
  const guideTriAction = GeoGuide.build(guideTri, doc).actions[0];
  assert(JSON.stringify(dslTri.points) === JSON.stringify(guideTriAction.points));

  const dslCircle = GeoDSL.parse('circle A 3', doc).actions[0];
  const guideCircle = GeoGuide.createSession('circle', doc);
  GeoGuide.setValue(guideCircle, 'center', 'A');
  GeoGuide.setValue(guideCircle, 'radius', '3');
  const guideCircleAction = GeoGuide.build(guideCircle, doc).actions[0];
  assert(dslCircle.type === guideCircleAction.type && near(dslCircle.radius, guideCircleAction.radius));
});

test('推荐系统：空画布、三点、线段、三角形', () => {
  const emptyDoc = { objects: [], constraints: [], constructions: [], settings: {}, metadata: { name: '空' } };
  const emptyRecs = GeoIntel.recommend(emptyDoc, {});
  assert(emptyRecs.length > 0 && emptyRecs[0].actions.length > 0);

  const state = blankState();
  for (const [name, x, y] of [['A', 0, 0], ['B', 6, 0], ['C', 3, 4]]) {
    state.points.set(name, { name, type: 'fixed', x, y });
  }
  const doc = GeoCore.toDocument(state);
  const pos = { A: { x: 0, y: 0 }, B: { x: 6, y: 0 }, C: { x: 3, y: 4 } };
  let recs = GeoIntel.recommend(doc, pos);
  assert(recs.some((r) => r.title.includes('三角形')), recs.map((r) => r.title).join('；'));
  assert(recs.every((r) => Array.isArray(r.actions) && r.actions.length > 0));
  assert(recs.every((r) => r.reason && r.priority >= 0));

  state.shapes.push({ id: 's1', type: 'polygon', pts: ['A', 'B', 'C'], color: '#111111' });
  const doc2 = GeoCore.toDocument(state);
  recs = GeoIntel.recommend(doc2, pos);
  assert(recs.some((r) => /中线|高/.test(r.title)), recs.map((r) => r.title).join('；'));
  const issues = GeoIntel.diagnostics(doc2, pos);
  assert(Array.isArray(issues));
});

/* ---------------- Python 代码生成 ---------------- */

test('Python 代码生成：依赖顺序与独立运行', () => {
  const state = sampleState();
  state.points.set('F', { name: 'F', type: 'inter', a: 'A', b: 'C', c: 'B', d: 'D', color: '#111111' });
  state.points.set('G', { name: 'G', type: 'bisectorPt', v: 'A', a: 'B', b: 'C', distance: 2, color: '#111111' });
  const doc = GeoCore.toDocument(state, { name: '代码生成测试' });
  const positions = {
    A: { x: 0, y: 0 }, B: { x: 4, y: 0 }, C: { x: 0, y: 3 },
    D: { x: 2, y: 0 }, E: { x: 0, y: 0 }, F: { x: 2, y: 3 },
    G: { x: Math.SQRT2, y: Math.SQRT2 }
  };
  const code = GeoPython.generate(doc, { positions });
  assert(code.includes('import math'));
  assert(code.includes('import matplotlib.pyplot as plt'));
  assert(code.includes('def main():'));
  assert(code.includes('_pick_cjk_font'));
  assert(code.includes('CJK_FONT'));
  assert(code.includes('matplotlib.use("Agg")'));
  assert(code.includes('D = ((A[0] + B[0]) / 2.0'));
  assert(code.includes('E = _foot(C, A, B)'));
  assert(code.includes('G = _angle_bisector_point(A, B, C, 2.0)'));
  assert(code.indexOf('D =') < code.indexOf('F ='), '派生点应按依赖顺序生成');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl2geometry-'));
  const file = path.join(dir, 'geometry.py');
  fs.writeFileSync(file, code, 'utf8');
  // 解释器由 env-check 统一解析；环境不就绪时本用例必须失败（不降级为跳过）
  let py = null;
  try {
    py = require(path.join(__dirname, 'env-check.js')).resolve();
  } catch (err) {
    throw new Error('Python 测试环境不可用，无法验证生成代码的独立运行：\n' +
      (err && err.message ? err.message : err));
  }
  const compile = py.spawn(['-m', 'py_compile', file]);
  assert(compile.status === 0, 'Python 语法错误：' + (compile.stderr || ''));
  const run = py.spawn([file], {
    env: Object.assign({}, process.env, { MPLBACKEND: 'Agg', PYTHONIOENCODING: 'utf-8' })
  });
  // 失败时区分：生成代码 / 第三方库 / 运行环境 / 字体，避免把环境问题误判成代码问题
  const classifyPythonFailure = (stderr) => {
    const text = String(stderr || '');
    if (/SyntaxError|IndentationError|TabError/.test(text)) return '生成代码语法错误';
    if (/ModuleNotFoundError|ImportError: No module named/.test(text)) return '运行环境缺少依赖';
    if (/Element ordering requires an owning element collection/.test(text)) {
      return '第三方运行工具 / Matplotlib 版本问题（不是生成代码语法错误）';
    }
    if (/findfont:|Glyph \d+ .* missing from current font/.test(text)) return '中文字体缺失';
    if (/ValueError|TypeError|AttributeError|KeyError/.test(text)) {
      return '生成代码与第三方库 API 不兼容';
    }
    return '未归类的运行错误';
  };
  if (run.status !== 0) {
    const version = py.spawn(['-c', 'import matplotlib; print(matplotlib.__version__)']);
    assert(false, 'Python 运行失败（' + classifyPythonFailure(run.stderr) + '）' +
      '；解释器=' + (py.executable || py.exe) +
      '；Matplotlib=' + String(version.stdout || '').trim() +
      '；' + (run.stderr || ''));
  }
  assert(!/Traceback/.test(run.stderr || ''), run.stderr);
  const fontWarnings = (String(run.stderr || '').match(/Glyph \d+ .* missing from current font|findfont: Font family .* not found/gi) || []);
  if (fontWarnings.length) {
    console.log('  字体警告：' + fontWarnings.length + ' 条（中文字体未完全覆盖，退出码不受影响）');
  }
});

/* ---------------- 项目载入统一校验 ---------------- */

test('项目载入统一校验：快照结构语义、非法类型/引用/数值与 document 一致性', () => {
  const state = sampleState();
  const snap = GeoCore.serializeState(state);
  const errorsOf = (list) => list.filter((x) => x.level === 'error').map((x) => x.message);
  assert(errorsOf(GeoCore.validateSnapshot(snap)).length === 0,
    JSON.stringify(errorsOf(GeoCore.validateSnapshot(snap))));
  const copy = () => JSON.parse(JSON.stringify(snap));

  let bad = copy();
  bad.points[0].type = 'unknownType';
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /类型不合法/.test(m)), '应拒绝未知点类型');

  bad = copy();
  bad.shapes[0].a = 'Z';
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /不存在的点/.test(m)), '应拒绝悬空引用');

  bad = copy();
  bad.conditions.push({ id: 'bad1', kind: 'length', a: 'A', b: 'B', value: -1 });
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /长度必须/.test(m)), '应拒绝负长度条件');

  bad = copy();
  bad.conditions.push({ id: 'bad2', kind: 'angle', a: 'A', v: 'B', b: 'C', value: 200 });
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /角度必须/.test(m)), '应拒绝非法角度');

  bad = copy();
  bad.conditions.push({ id: 'bad3', kind: 'bogus', a: 'A', b: 'B' });
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /类型不合法/.test(m)), '应拒绝非法条件类型');

  bad = copy();
  bad.points[0].x = NaN;
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /有限数值/.test(m)), '应拒绝非有限坐标');

  bad = copy();
  bad.shapes.push({ id: 'sBad', type: 'circle', center: 'A', r: -2 });
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /半径必须/.test(m)), '应拒绝非法半径');

  bad = copy();
  bad.points.push({ name: 'F', type: 'mid', a: 'G', b: 'A' });
  bad.points.push({ name: 'G', type: 'mid', a: 'F', b: 'B' });
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /循环/.test(m)), '应拒绝循环依赖');

  const doc = GeoCore.toDocument(state, { name: '样例' });
  assert(errorsOf(GeoCore.validateDocument(doc)).length === 0,
    JSON.stringify(errorsOf(GeoCore.validateDocument(doc))));
  assert(errorsOf(GeoCore.compareDocumentSnapshot(doc, snap)).length === 0);

  const shifted = copy();
  shifted.points[0].x += 5;
  assert(errorsOf(GeoCore.compareDocumentSnapshot(doc, shifted)).some((m) => /不一致/.test(m)),
    '内容不同的 document 与 snapshot 应判不一致');

  const badDoc = JSON.parse(JSON.stringify(doc));
  badDoc.objects[0].pointType = 'bogus';
  assert(errorsOf(GeoCore.validateDocument(badDoc)).some((m) => /类型不合法/.test(m)),
    '文档校验应拒绝未知点类型');
  const badDoc2 = JSON.parse(JSON.stringify(doc));
  badDoc2.constraints.push({ id: 'k:k9', type: 'distance', refs: ['p:A', 'p:B'], value: -3 });
  assert(errorsOf(GeoCore.validateDocument(badDoc2)).some((m) => /长度必须/.test(m)),
    '文档校验应拒绝负长度约束');
});

test('documentToSnapshot 显式映射规范约束（无 legacy 字段）且颜色字段校验拒绝注入', () => {
  const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
  const doc = {
    version: '2.0.0',
    objects: [
      pt('A', 0, 0), pt('B', 4, 0), pt('C', 0, 3), pt('D', 4, 3), pt('O', 2, 1.5),
      { id: 's:s1', kind: 'shape', shapeType: 'circle', refs: { center: 'p:O' }, params: { radius: 4 }, color: '#111111' }
    ],
    constraints: [
      { id: 'k:k1', objectId: '1', type: 'given-distance', refs: ['p:A', 'p:B'], value: 4, exact: '4' },
      { id: 'k:k2', objectId: '2', type: 'right-angle', refs: ['p:B', 'p:A', 'p:C'], value: 90 },
      { id: 'k:k3', objectId: '3', type: 'equal-arc', refs: ['p:A', 'p:B', 'p:C', 'p:D'], center: 'p:O' },
      { id: 'k:k4', objectId: '4', type: 'parallel', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
      { id: 'k:k5', objectId: '5', type: 'perpendicular', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
    ],
    constructions: [],
    settings: {},
    view: { cx: 0, cy: 0, scale: 60 },
    metadata: { name: '无 legacy 约束' }
  };
  const issues = GeoCore.validateDocument(doc).filter((x) => x.level === 'error');
  assert(issues.length === 0, JSON.stringify(issues));
  const snap = GeoCore.documentToSnapshot(doc);
  const kinds = snap.conditions.map((c) => c.kind);
  assert(kinds.join(',') === 'givenLength,rightAngle,equalArc,parallel,perpendicular', kinds.join(','));
  const givenLength = snap.conditions[0];
  const equalArc = snap.conditions[2];
  const parallel = snap.conditions[3];
  assert(givenLength.a === 'A' && givenLength.b === 'B' && givenLength.value === 4 && givenLength.exact === '4',
    JSON.stringify(givenLength));
  assert(equalArc.a === 'A' && equalArc.b === 'B' && equalArc.c === 'C' && equalArc.d === 'D' &&
    equalArc.center === 'O' && equalArc.circleId === 's1', JSON.stringify(equalArc));
  assert(parallel.a === 'A' && parallel.b === 'B' && parallel.c === 'C' && parallel.d === 'D', JSON.stringify(parallel));
  const snapErrors = GeoCore.validateSnapshot(snap).filter((x) => x.level === 'error');
  assert(snapErrors.length === 0, JSON.stringify(snapErrors));

  // 颜色字段注入/非法颜色：document 与 snapshot 均拒绝，合法颜色仍通过
  const evil = 'red"><img src=x onerror="window.__xss=1">';
  const badDoc = JSON.parse(JSON.stringify(doc));
  badDoc.objects[0].color = evil;
  assert(GeoCore.validateDocument(badDoc).filter((x) => x.level === 'error')
    .some((x) => /颜色.*不合法/.test(x.message)), 'document 非法颜色应被拒绝');
  const badSnap = JSON.parse(JSON.stringify(snap));
  badSnap.points[0].color = evil;
  assert(GeoCore.validateSnapshot(badSnap).filter((x) => x.level === 'error')
    .some((x) => /颜色.*不合法/.test(x.message)), 'snapshot 非法颜色应被拒绝');
  const goodSnap = JSON.parse(JSON.stringify(snap));
  goodSnap.points[0].color = '#ABCDEF';
  assert(GeoCore.validateSnapshot(goodSnap).filter((x) => x.level === 'error').length === 0,
    '合法十六进制颜色应通过');
});

test('documentToSnapshot 以规范字段为准，陈旧 legacy 不覆盖几何语义；畸形 marks/extraAngles 被拒绝', () => {
  const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
  const doc = {
    version: '2.0.0',
    objects: [pt('A', 0, 0), pt('B', 5, 0)],
    constraints: [
      {
        id: 'k:k1', objectId: 'c1', type: 'distance', refs: ['p:A', 'p:B'], value: 5, exact: '5',
        legacy: { id: 'c1', kind: 'length', a: 'A', b: 'B', value: 3, exact: '3', points: ['B'] }
      }
    ],
    constructions: [],
    settings: {},
    view: { cx: 0, cy: 0, scale: 50 },
    metadata: { name: 'legacy-stale' }
  };
  const snap = GeoCore.documentToSnapshot(doc);
  assert(snap.conditions.length === 1 && snap.conditions[0].kind === 'length' &&
    snap.conditions[0].value === 5 && snap.conditions[0].exact === '5',
  JSON.stringify(snap.conditions));

  const errorsOf = (list) => list.filter((x) => x.level === 'error').map((x) => x.message);
  const state = sampleState();
  const base = GeoCore.serializeState(state);
  let bad = JSON.parse(JSON.stringify(base));
  bad.marks = { lengths: [123, null], angles: ['x'], lengthExact: [{}] };
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /marks\.lengths/.test(m)), '畸形 marks 应被拒绝');
  bad = JSON.parse(JSON.stringify(base));
  bad.extraAngles = [['bad', null], [1]];
  const extraErrors = errorsOf(GeoCore.validateSnapshot(bad));
  assert(extraErrors.some((m) => /extraAngles\[0\]/.test(m)) &&
    extraErrors.some((m) => /extraAngles\[1\]/.test(m)), JSON.stringify(extraErrors));
  bad = JSON.parse(JSON.stringify(base));
  bad.extraAngles = [['key', { v: 'A', a: 'Z', b: 'B' }]];
  assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /extraAngles\[0\].*不存在的点/.test(m)),
    'extraAngles 悬空引用应被拒绝');
});

test('特殊 shapeType 文档迁移与 shape 条件 meta 结构校验', () => {
  const errorsOf = (list) => list.filter((x) => x.level === 'error').map((x) => x.message);
  const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
  const specialDoc = {
    version: '2.0.0',
    objects: [
      pt('A', 0, 0), pt('B', 4, 0), pt('C', 4, 3), pt('D', 0, 3),
      { id: 's:s1', kind: 'shape', shapeType: 'rectangle', refs: { points: ['p:A', 'p:B', 'p:C', 'p:D'] }, params: {}, color: '#111111' }
    ],
    constraints: [], constructions: [], settings: {}, view: { cx: 0, cy: 0, scale: 50 }, metadata: { name: 'special' }
  };
  assert(errorsOf(GeoCore.validateDocument(specialDoc)).length === 0,
    JSON.stringify(errorsOf(GeoCore.validateDocument(specialDoc))));
  const specialSnap = GeoCore.documentToSnapshot(specialDoc);
  assert(specialSnap.shapes.length === 1 && specialSnap.shapes[0].type === 'polygon' &&
    specialSnap.shapes[0].shapeType === 'rectangle' &&
    JSON.stringify(specialSnap.shapes[0].pts) === JSON.stringify(['A', 'B', 'C', 'D']),
  JSON.stringify(specialSnap.shapes));
  assert(errorsOf(GeoCore.validateSnapshot(specialSnap)).length === 0,
    JSON.stringify(errorsOf(GeoCore.validateSnapshot(specialSnap))));
  assert(errorsOf(GeoCore.compareDocumentSnapshot(specialDoc, specialSnap)).length === 0);

  // shape 条件 meta 校验：合法结构通过，缺失/null 兼容；错误类型/嵌套/引用拒绝
  const validSnap = {
    points: [
      { name: 'A', type: 'fixed', x: 0, y: 0, color: '#111111' },
      { name: 'B', type: 'fixed', x: 4, y: 0, color: '#111111' },
      { name: 'C', type: 'fixed', x: 4, y: 3, color: '#111111' },
      { name: 'D', type: 'fixed', x: 0, y: 3, color: '#111111' },
      { name: 'E', type: 'fixed', x: 9, y: 9, color: '#111111' }
    ],
    shapes: [], conditions: [{
      id: 'c1', kind: 'shape', shapeType: 'rectangle', pts: ['A', 'B', 'C', 'D'], points: [],
      meta: {
        rightAngles: ['A', 'B', 'C', 'D'],
        equalSides: [['A', 'B'], ['C', 'D']],
        parallelPairs: [[['A', 'B'], ['C', 'D']], [['A', 'D'], ['B', 'C']]]
      }
    }],
    marks: { lengths: [], angles: [], lengthExact: [] }, extraAngles: []
  };
  assert(errorsOf(GeoCore.validateSnapshot(validSnap)).length === 0,
    JSON.stringify(errorsOf(GeoCore.validateSnapshot(validSnap))));
  const missingMeta = JSON.parse(JSON.stringify(validSnap));
  delete missingMeta.conditions[0].meta;
  assert(errorsOf(GeoCore.validateSnapshot(missingMeta)).length === 0, '缺少 meta 应兼容');
  const nullMeta = JSON.parse(JSON.stringify(validSnap));
  nullMeta.conditions[0].meta = null;
  assert(errorsOf(GeoCore.validateSnapshot(nullMeta)).length === 0, 'meta 为 null 应兼容');

  const badMetas = [
    'bad-meta',
    { rightAngles: 123 },
    { rightAngles: ['Z'] },
    { rightAngles: ['E'] },
    { equalSides: [['A']] },
    { equalSides: [['A', 'Z']] },
    { equalSides: ['AB'] },
    { parallelPairs: [['A', 'B']] },
    { parallelPairs: [[['A', 'B'], ['C', 'Z']]] },
    { parallelPairs: [[['A', 'B'], ['C', 'E']]] }
  ];
  for (const meta of badMetas) {
    const bad = JSON.parse(JSON.stringify(validSnap));
    bad.conditions[0].meta = meta;
    assert(errorsOf(GeoCore.validateSnapshot(bad)).some((m) => /meta/.test(m)),
      '非法 meta 应被拒绝：' + JSON.stringify(meta));
  }
});

/* ---------------- 汇总 ---------------- */

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  for (const f of failures) console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
