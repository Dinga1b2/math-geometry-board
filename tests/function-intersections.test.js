/* F1.2 阶段3：函数交点选择、创建预览与几何点创建（纯逻辑 / 交互图层 / 面板 DOM / 静态接入） */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const core = require(path.join(__dirname, '..', 'js/functions/function-core.js'));
const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
const render = require(path.join(__dirname, '..', 'js/functions/function-render.js'));
const panel = require(path.join(__dirname, '..', 'js/functions/function-panel.js'));
const actionSchema = require(path.join(__dirname, '..', 'js/core/action-schema.js'));
const ROOT = path.resolve(__dirname, '..');
const PANEL_SRC = fs.readFileSync(path.join(ROOT, 'js/functions/function-panel.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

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

/* ============================ 辅助 ============================ */

function makeView(opts) {
  const o = opts || {};
  const width = o.width === undefined ? 800 : o.width;
  const height = o.height === undefined ? 600 : o.height;
  const scale = o.scale === undefined ? 50 : o.scale;
  const cx = o.cx === undefined ? 0 : o.cx;
  const cy = o.cy === undefined ? 0 : o.cy;
  const xMin = o.xMin === undefined ? cx - width / (2 * scale) : o.xMin;
  const xMax = o.xMax === undefined ? cx + width / (2 * scale) : o.xMax;
  return {
    width: width,
    height: height,
    xMin: xMin,
    xMax: xMax,
    toScreenX: function (x) { return (x - cx) * scale + width / 2; },
    toScreenY: function (y) { return height / 2 - (y - cy) * scale; }
  };
}

function sessionWith(exprs) {
  const s = panel.createSession();
  for (const expr of exprs) {
    const res = s.add(expr);
    assert.strictEqual(res.ok, true, 'add failed ' + expr + ': ' + JSON.stringify(res.error));
  }
  return s;
}

function countClass(text, cls) {
  const re = new RegExp('class="' + cls + '(?:[" ])', 'g');
  return (text.match(re) || []).length;
}

function makeFakeElement(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    _id: '',
    value: '',
    innerHTML: '',
    textContent: '',
    hidden: false,
    className: '',
    listeners: {},
    children: [],
    attributes: {},
    focused: 0,
    selected: 0,
    addEventListener: function (type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    appendChild: function (child) {
      this.children.push(child);
      return child;
    },
    getAttribute: function (name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    },
    setAttribute: function (name, value) {
      this.attributes[name] = String(value);
    },
    focus: function () { this.focused++; },
    select: function () { this.selected++; }
  };
}

function makeFakeDoc(ids, withCreate) {
  const byId = new Map();
  const doc = {
    getElementById: function (id) { return byId.has(id) ? byId.get(id) : null; },
    _byId: byId
  };
  function register(el) {
    Object.defineProperty(el, 'id', {
      get: function () { return this._id; },
      set: function (v) {
        this._id = String(v);
        if (this._id) byId.set(this._id, this);
      },
      configurable: true
    });
    return el;
  }
  if (withCreate) {
    doc.createElement = function (tag) { return register(makeFakeElement(tag)); };
    doc.head = register(makeFakeElement('head'));
  }
  for (const id of ids) {
    const el = register(makeFakeElement('div'));
    el.id = id;
  }
  return doc;
}

const BASE_PANEL_IDS = ['functionCard', 'fnInput', 'fnSaveBtn', 'fnCancelBtn', 'fnMsg', 'fnList'];

function makePhase3Panel(options) {
  const opts = options || {};
  const session = opts.session || panel.createSession();
  const doc = makeFakeDoc(BASE_PANEL_IDS, true);
  const changes = [];
  let geometryPoints = opts.points ? opts.points.slice() : [];
  let nextName = opts.nextName === undefined ? 'B' : opts.nextName;
  const createdCalls = [];
  const createResults = opts.createResults ? opts.createResults.slice() : null;
  const controller = panel.mount({
    document: doc,
    session: session,
    getPointContext: function () {
      return { points: geometryPoints.slice(), suggestedName: typeof nextName === 'function' ? nextName() : nextName };
    },
    onCreatePoint: function (preview) {
      createdCalls.push(preview);
      if (opts.onCreatePoint) return opts.onCreatePoint(preview, geometryPoints);
      if (createResults && createResults.length) return createResults.shift();
      geometryPoints.push({ name: preview.name, type: 'fixed', x: preview.x, y: preview.y });
      return { ok: true, name: preview.name, point: { name: preview.name, type: 'fixed', x: preview.x, y: preview.y }, warnings: preview.warnings || [] };
    },
    onChange: function (action, payload) { changes.push({ action: action, payload: payload }); }
  });
  return {
    session: session,
    doc: doc,
    controller: controller,
    changes: changes,
    calls: createdCalls,
    getPoints: function () { return geometryPoints; },
    setPoints: function (pts) { geometryPoints = pts.slice(); },
    get: function (id) { return doc.getElementById(id); }
  };
}

function clickStub(action, attrs) {
  const attributes = Object.assign({ 'data-fn-intersect-action': action }, attrs || {});
  return {
    target: {
      closest: function (sel) {
        if (sel !== '[data-fn-intersect-action]') return null;
        return { getAttribute: function (name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; } };
      }
    }
  };
}

/* ============================ 1. 交点候选与选择（会话） ============================ */

test('I01 候选交点保留函数对身份：三函数共点时三条函数对各自独立', () => {
  const s = sessionWith(['x', '2x', '3x']);
  const cands = s.getIntersectionCandidates();
  assert.strictEqual(cands.length, 3);
  const keys = cands.map((c) => c.key);
  assert.deepStrictEqual(keys.slice().sort(), ['fn1:fn2:0', 'fn1:fn3:0', 'fn2:fn3:0']);
  assert.strictEqual(new Set(keys).size, 3);
  const pairs = cands.map((c) => c.sources.join('|'));
  assert.deepStrictEqual(pairs.slice().sort(), ['y=2x|y=3x', 'y=x|y=2x', 'y=x|y=3x'].sort());
  for (const c of cands) {
    assert.strictEqual(c.x, 0);
    assert.strictEqual(c.y, 0);
    assert.strictEqual(c.pointIndex, 0);
    assert.ok(c.spec && c.spec.ok !== false);
    assert.strictEqual(c.i < c.j, true);
    assert.ok(c.pairLabel.indexOf(' 与 ') > -1);
  }
  assert.strictEqual(s.getStats().pairCount, 3);
  assert.strictEqual(s.getStats().solverCalls, 4);
});

test('I02 候选坐标严格来自 toPointSpec 的有限近似值', () => {
  const s = sessionWith(['x^2', '4']);
  const pair = s.getPairs()[0];
  const cands = s.getIntersectionCandidates();
  assert.strictEqual(cands.length, 2);
  const spec0 = solver.toPointSpec(pair.result, 0);
  const spec1 = solver.toPointSpec(pair.result, 1);
  assert.strictEqual(spec0.ok, true);
  assert.strictEqual(spec1.ok, true);
  assert.strictEqual(cands[0].x, spec0.spec.x);
  assert.strictEqual(cands[0].y, spec0.spec.y);
  assert.strictEqual(cands[1].x, spec1.spec.x);
  assert.strictEqual(cands[1].y, spec1.spec.y);
  assert.strictEqual(cands[0].x, -2);
  assert.strictEqual(cands[0].y, 4);
  assert.strictEqual(cands[1].x, 2);
  assert.strictEqual(cands[1].y, 4);
  assert.strictEqual(cands[0].exactXText, '-2');
  assert.strictEqual(cands[0].exactYText, '4');
  assert.strictEqual(cands[1].displayX, '2');
  assert.strictEqual(cands[0].kind, 'cross');
  assert.strictEqual(cands[0].multiplicity, 1);
  assert.strictEqual(cands[0].spec.source.kind, 'function-intersection');
});

test('I03 无理数交点：近似坐标来自数值接口，精确文本仅用于显示', () => {
  const s = sessionWith(['x^2-2', '0']);
  const cands = s.getIntersectionCandidates();
  assert.strictEqual(cands.length, 2);
  assert.strictEqual(cands[0].x, -Math.SQRT2);
  assert.strictEqual(cands[1].x, Math.SQRT2);
  assert.strictEqual(cands[0].y, 0);
  assert.strictEqual(cands[0].displayX, '-√2');
  assert.strictEqual(cands[1].displayX, '√2');
  const preview = panel.buildPointPreview(cands[1], { points: [], suggestedName: 'A' });
  assert.strictEqual(preview.ok, true);
  assert.strictEqual(preview.preview.x, Math.SQRT2);
  assert.strictEqual(preview.preview.exactXText, '√2');
  assert.strictEqual(preview.preview.displayText, '(√2, 0)');
  assert.ok(/不保留精确代数坐标/.test(preview.preview.disclaimer));
  assert.ok(/exactX\/exactY/.test(preview.preview.disclaimer));
});

test('I04 候选受显隐与定义域约束，且不重复调用求解', () => {
  const s = sessionWith(['x^2; x∈[-1,1]', '4']);
  assert.strictEqual(s.getIntersectionCandidates().length, 0, 'domain [-1,1] excludes x=±2');
  s.edit('fn1', 'x^2; x∈[-3,3]');
  assert.strictEqual(s.getIntersectionCandidates().length, 2);
  const calls = s.getStats().solverCalls;
  s.getIntersectionCandidates();
  s.getIntersectionCandidates();
  assert.strictEqual(s.getStats().solverCalls, calls, 'candidate reads must not re-solve');
  s.setVisible('fn2', false);
  assert.strictEqual(s.getIntersectionCandidates().length, 0);
  assert.strictEqual(s.getStats().solverCalls, calls, 'visibility must not re-solve');
  s.setVisible('fn2', true);
  assert.strictEqual(s.getIntersectionCandidates().length, 2);
});

test('I05 交点选择：有效 key 切换、非法 key 拒绝、唯一选中', () => {
  const s = sessionWith(['x^2', '4']);
  assert.strictEqual(s.getSelectedIntersectionKey(), null);
  const bad = s.selectIntersection('fn1:fn2:9');
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.error.code, 'NOT_FOUND');
  assert.strictEqual(s.getSelectedIntersectionKey(), null);

  const a = s.selectIntersection('fn1:fn2:0');
  assert.strictEqual(a.ok, true);
  assert.strictEqual(a.key, 'fn1:fn2:0');
  assert.strictEqual(a.candidate.x, -2);
  assert.strictEqual(s.getSelectedIntersectionKey(), 'fn1:fn2:0');
  assert.strictEqual(s.getStats().selectedIntersectionKey, 'fn1:fn2:0');

  const b = s.selectIntersection('fn1:fn2:1');
  assert.strictEqual(b.ok, true);
  assert.strictEqual(s.getSelectedIntersectionKey(), 'fn1:fn2:1');

  assert.strictEqual(s.clearIntersectionSelection().ok, true);
  assert.strictEqual(s.getSelectedIntersectionKey(), null);
});

test('I06 定义变化清空选择；显隐使候选不可见时清空选择；删除清空', () => {
  const s = sessionWith(['x^2', '4']);
  s.selectIntersection('fn1:fn2:0');
  s.edit('fn2', '5');
  assert.strictEqual(s.getSelectedIntersectionKey(), null, 'edit must clear selection');

  const s2 = sessionWith(['x^2', '4']);
  s2.selectIntersection('fn1:fn2:0');
  s2.add('x');
  assert.strictEqual(s2.getSelectedIntersectionKey(), null, 'add must clear selection');

  const s3 = sessionWith(['x^2', '4']);
  s3.selectIntersection('fn1:fn2:0');
  s3.setVisible('fn1', false);
  assert.strictEqual(s3.getSelectedIntersectionKey(), null, 'hiding pair must clear selection');
  s3.setVisible('fn1', true);
  s3.selectIntersection('fn1:fn2:1');
  s3.remove('fn2');
  assert.strictEqual(s3.getSelectedIntersectionKey(), null);
  assert.strictEqual(s3.getIntersectionCandidates().length, 0);
  s3.clear();
  assert.strictEqual(s3.getSelectedIntersectionKey(), null);
  assert.strictEqual(s3.getStats().selectedIntersectionKey, null);
});

test('I07 getSelectedIntersectionKey 对失效 key 自动清理', () => {
  const s = sessionWith(['x^2', '4']);
  s.selectIntersection('fn1:fn2:0');
  // 直接改可见性绕过正常清理路径后，读取应自动判失效
  s.setVisible('fn1', false);
  s.setVisible('fn1', true);
  s.setVisible('fn2', false);
  assert.strictEqual(s.getSelectedIntersectionKey(), null);
});

test('I08 getIntersectionCandidate 返回候选或 null，不暴露原数组可变引用', () => {
  const s = sessionWith(['x^2', '4']);
  const c = s.getIntersectionCandidate('fn1:fn2:0');
  assert.ok(c && c.key === 'fn1:fn2:0');
  assert.strictEqual(s.getIntersectionCandidate('nope'), null);
  assert.strictEqual(s.getIntersectionCandidate(null), null);
  const list = s.getIntersectionCandidates();
  list[0].x = 999;
  list.length = 0;
  assert.strictEqual(s.getIntersectionCandidates().length, 2);
  assert.strictEqual(s.getIntersectionCandidate('fn1:fn2:0').x, -2);
});

/* ============================ 2. 创建预览与重复判定（纯函数） ============================ */

test('I09 预览成功：点名、坐标、来源、显示声明与确认能力', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  const res = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 5, y: 5 }],
    suggestedName: 'B'
  });
  assert.strictEqual(res.ok, true);
  const p = res.preview;
  assert.strictEqual(p.key, 'fn1:fn2:0');
  assert.strictEqual(p.name, 'B');
  assert.strictEqual(p.x, -2);
  assert.strictEqual(p.y, 4);
  assert.strictEqual(p.exactXText, '-2');
  assert.strictEqual(p.exactYText, '4');
  assert.strictEqual(p.displayText, '(-2, 4)');
  assert.strictEqual(p.approxText, '(-2, 4)');
  assert.strictEqual(p.pairLabel, 'y=x^2 与 y=4');
  assert.deepStrictEqual(p.sources, ['y=x^2', 'y=4']);
  assert.deepStrictEqual(p.warnings, []);
  assert.strictEqual(p.canConfirm, true);
  assert.strictEqual(p.disclaimer, panel.DISPLAY_DISCLAIMER);
  assert.strictEqual(p.multiplicity, 1);
});

test('I10 预览动作：buildCreatePointAction 生成标准 createPoint 动作并通过 Schema', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  const p = panel.buildPointPreview(cand, { points: [], suggestedName: 'C' }).preview;
  const built = panel.buildCreatePointAction(p);
  assert.strictEqual(built.ok, true);
  const action = built.action;
  assert.strictEqual(action.type, 'createPoint');
  assert.strictEqual(action.name, 'C');
  assert.strictEqual(action.x, 2);
  assert.strictEqual(action.y, 4);
  assert.strictEqual(action.exactX, '2');
  assert.strictEqual(action.exactY, '4');
  assert.ok(typeof action.raw === 'string' && action.raw.indexOf('C') > -1);
  const valid = actionSchema.validate(action, { points: new Map(), shapes: [] });
  assert.strictEqual(valid.ok, true, JSON.stringify(valid));
  const schemaSrc = fs.readFileSync(path.join(ROOT, 'js/core/action-schema.js'), 'utf8');
  assert.ok(schemaSrc.indexOf("case 'createPoint'") > -1);
});

test('I11 精确重复：已有点与交点坐标严格相等时阻止创建（含 -0 归一）', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  const dup = panel.buildPointPreview(cand, {
    points: [
      { name: 'A', type: 'fixed', x: -2, y: 4 },
      { name: 'B', type: 'fixed', x: 2, y: 4 }
    ],
    suggestedName: 'C'
  });
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.error.code, 'DUPLICATE_POINT');
  assert.deepStrictEqual(dup.duplicateOf, ['A']);
  assert.ok(/A/.test(dup.error.message));
  assert.ok(/完全相同/.test(dup.error.message));

  const s0 = sessionWith(['x', '2x']);
  const origin = s0.getIntersectionCandidate('fn1:fn2:0');
  const dupZero = panel.buildPointPreview(origin, {
    points: [{ name: 'A', type: 'fixed', x: -0, y: 0 }],
    suggestedName: 'B'
  });
  assert.strictEqual(dupZero.ok, false);
  assert.strictEqual(dupZero.error.code, 'DUPLICATE_POINT');
});

test('I12 近似接近：仅提示风险并允许用户继续确认', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  const res = panel.buildPointPreview(cand, {
    points: [
      { name: 'A', type: 'fixed', x: -2.01, y: 4 },
      { name: 'B', type: 'fixed', x: -1.9, y: 4 }
    ],
    suggestedName: 'C'
  });
  assert.strictEqual(res.ok, true);
  const p = res.preview;
  assert.strictEqual(p.canConfirm, true);
  assert.strictEqual(p.warnings.length, 1);
  assert.deepStrictEqual(p.nearPoints.map((x) => x.name), ['A']);
  assert.ok(Math.abs(p.nearPoints[0].distance - 0.01) < 1e-12);
  assert.ok(/A/.test(p.warnings[0]));
  assert.ok(/0\.01/.test(p.warnings[0]));
  assert.strictEqual(p.warnings[0].indexOf('B'), -1);
  const built = panel.buildCreatePointAction(p);
  assert.strictEqual(built.ok, true);
});

test('I13 近似阈值边界与多近点排序、归一化过滤', () => {
  const tol = panel.nearToleranceForScale(140); // 7px / 140 = 0.05 坐标单位
  assert.strictEqual(tol, 0.05);
  assert.strictEqual(panel.nearToleranceForScale(70), 0.1);
  assert.strictEqual(panel.nearToleranceForScale(420), 7 / 420);
  assert.strictEqual(panel.nearToleranceForScale(undefined), 7 / panel.DEFAULT_PREVIEW_SCALE);
  const near = panel.nearExistingPoints(0, 0, [
    { name: 'A', x: 0.03, y: 0.04 },  // 距离恰为 0.05 → 命中
    { name: 'B', x: 0.01, y: 0 },
    { name: 'C', x: 0.0500001, y: 0 }, // 略超阈值 → 不命中
    { name: 'D', x: 0, y: 0 },         // 精确重复由 exact 处理，不在 near 中
    { name: 'E', x: NaN, y: 0 },
    { name: 'F', x: '0.02', y: 0 },
    null,
    {},
    { name: '', x: 0, y: 0 }
  ], 140);
  assert.deepStrictEqual(near.map((x) => x.name), ['B', 'A']);
  assert.ok(near[1].distance <= tol + 1e-12);
  assert.ok(Math.abs(near[1].screenDistance - near[1].distance * 140) < 1e-12);
  assert.deepStrictEqual(panel.normalizeExistingPoints(null), []);
  assert.deepStrictEqual(panel.normalizeExistingPoints([{ name: 'A', x: 1, y: 2 }]), [{ name: 'A', type: 'point', x: 1, y: 2 }]);
  assert.strictEqual(panel.exactPointNamesAt(NaN, 0, [{ name: 'A', x: 0, y: 0 }]).length, 0);
});

test('I14 点名规则：已存在点名冲突、无可用点名、非法点名与大小写归一', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  const conflict = panel.buildPointPreview(cand, { points: [{ name: 'A', x: 9, y: 9 }], suggestedName: 'A' });
  assert.strictEqual(conflict.ok, false);
  assert.strictEqual(conflict.error.code, 'NAME_CONFLICT');
  const conflictLower = panel.buildPointPreview(cand, { points: [{ name: 'A', x: 9, y: 9 }], suggestedName: 'a' });
  assert.strictEqual(conflictLower.ok, false);
  assert.strictEqual(conflictLower.error.code, 'NAME_CONFLICT');
  for (const missing of ['', '   ', null, undefined]) {
    const res = panel.buildPointPreview(cand, { points: [], suggestedName: missing });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'NO_FREE_NAME');
  }
  for (const bad of ['AB', '1', 'A1', '中', 'A B']) {
    const res = panel.buildPointPreview(cand, { points: [], suggestedName: bad });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'INVALID_NAME', 'expected INVALID_NAME for ' + JSON.stringify(bad));
  }
  const okLower = panel.buildPointPreview(cand, { points: [], suggestedName: 'c' });
  assert.strictEqual(okLower.ok, true);
  assert.strictEqual(okLower.preview.name, 'C');
});

test('I15 无效坐标：NaN/Infinity/超安全范围/缺少 toPointSpec 规格均被拒绝', () => {
  const base = { key: 'fn1:fn2:0', x: 1, y: 2, spec: { x: 1, y: 2 }, exactXText: '1', exactYText: '2', pairLabel: 'a 与 b', sources: ['y=a', 'y=b'] };
  const ctx = { points: [], suggestedName: 'A' };
  assert.strictEqual(panel.buildPointPreview(null, ctx).error.code, 'INVALID_CANDIDATE');
  assert.strictEqual(panel.buildPointPreview({}, ctx).error.code, 'INVALID_CANDIDATE');
  assert.strictEqual(panel.buildPointPreview(Object.assign({}, base, { spec: null, specError: { code: 'NOT_FINITE_APPROX', message: '交点近似坐标不是有限数值' } }), ctx).error.code, 'SPEC_UNAVAILABLE');
  assert.ok(/有限/.test(panel.buildPointPreview(Object.assign({}, base, { spec: null, specError: { code: 'X', message: '交点近似坐标不是有限数值' } }), ctx).error.message));
  for (const badX of [NaN, Infinity, -Infinity]) {
    const res = panel.buildPointPreview(Object.assign({}, base, { x: badX }), ctx);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'INVALID_COORDINATES');
  }
  assert.strictEqual(panel.buildPointPreview(Object.assign({}, base, { y: NaN }), ctx).error.code, 'INVALID_COORDINATES');
  for (const huge of [1e9 + 1, -1e9 - 1, 1e300, -1e300]) {
    const res = panel.buildPointPreview(Object.assign({}, base, { x: huge }), ctx);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'COORD_OUT_OF_RANGE');
    const resY = panel.buildPointPreview(Object.assign({}, base, { y: huge }), ctx);
    assert.strictEqual(resY.ok, false);
    assert.strictEqual(resY.error.code, 'COORD_OUT_OF_RANGE');
  }
  const edge = panel.buildPointPreview(Object.assign({}, base, { x: 1e9, y: -1e9 }), ctx);
  assert.strictEqual(edge.ok, true, 'boundary ±1e9 should be accepted');
});

test('I16 buildCreatePointAction 拒绝非法预览与非法坐标', () => {
  assert.strictEqual(panel.buildCreatePointAction(null).error.code, 'INVALID_PREVIEW');
  assert.strictEqual(panel.buildCreatePointAction({}).error.code, 'INVALID_NAME');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'AB', x: 1, y: 2 }).error.code, 'INVALID_NAME');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'A', x: NaN, y: 2 }).error.code, 'INVALID_COORDINATES');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'A', x: Infinity, y: 2 }).error.code, 'INVALID_COORDINATES');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'A', x: 1, y: Infinity }).error.code, 'INVALID_COORDINATES');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'A', x: 1e10, y: 2 }).error.code, 'COORD_OUT_OF_RANGE');
  assert.strictEqual(panel.buildCreatePointAction({ name: 'A', x: 1, y: -1e10 }).error.code, 'COORD_OUT_OF_RANGE');
  const ok = panel.buildCreatePointAction({ name: 'a', x: 1, y: 2, exactXText: '1', exactYText: '2' });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.action.name, 'A');
  const noExact = panel.buildCreatePointAction({ name: 'A', x: 0.5, y: -0.25 });
  assert.strictEqual(noExact.action.exactX, '0.5');
  assert.strictEqual(noExact.action.exactY, '-0.25');
});

/* ============================ 3. 交互图层 ============================ */

test('I17 交互图层：曲线、非交互交点标记、命中圆与选中环', () => {
  const s = sessionWith(['x^2', '4']);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [] });
  assert.ok(svg.indexOf('<g class="function-layer function-curves" pointer-events="none">') > -1);
  assert.ok(svg.indexOf('<g class="function-layer function-intersections" pointer-events="none">') > -1);
  assert.strictEqual(countClass(svg, 'function-intersection-marker'), 2);
  assert.strictEqual(countClass(svg, 'function-intersection-hit'), 2);
  assert.ok(svg.indexOf('function-intersection-selection-ring') === -1);
  assert.ok(svg.indexOf('data-fn-intersection-keys="fn1:fn2:0"') > -1);
  assert.ok(svg.indexOf('data-fn-intersection-keys="fn1:fn2:1"') > -1);
  assert.ok(svg.indexOf('pointer-events="all"') > -1);
  assert.ok(svg.indexOf('cx="300" cy="100"') > -1);
  assert.ok(svg.indexOf('cx="500" cy="100"') > -1);
  assert.ok(!/NaN|Infinity|undefined/.test(svg));

  s.selectIntersection('fn1:fn2:1');
  const selected = panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [] });
  assert.strictEqual(countClass(selected, 'function-intersection-selection-ring'), 1);
  assert.ok(selected.indexOf('function-intersection-selection-ring" cx="500" cy="100"') > -1);
  assert.ok(selected.indexOf('function-intersection-hit-selected') > -1);
  assert.ok(selected.indexOf('data-selected="true"') > -1);
  // 显式 selectedKey 覆盖会话选择
  const explicit = panel.renderInteractiveLayer(s, ctx, render, { selectedKey: 'fn1:fn2:0', existingPoints: [] });
  assert.ok(explicit.indexOf('function-intersection-selection-ring" cx="300" cy="100"') > -1);
  // 不存在的选中 key 不绘制环
  const stale = panel.renderInteractiveLayer(s, ctx, render, { selectedKey: 'nope', existingPoints: [] });
  assert.strictEqual(stale.indexOf('function-intersection-selection-ring'), -1);
});

test('I18 已创建坐标：隐去普通标记与命中圆，撤销后（无已有点）自动恢复', () => {
  const s = sessionWith(['x^2', '4']);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const withPoint = panel.renderInteractiveLayer(s, ctx, render, {
    existingPoints: [{ name: 'A', type: 'fixed', x: -2, y: 4 }]
  });
  assert.strictEqual(countClass(withPoint, 'function-intersection-marker'), 1, 'created coordinate marker should hide');
  assert.strictEqual(countClass(withPoint, 'function-intersection-hit'), 1, 'created coordinate hit should hide');
  assert.ok(withPoint.indexOf('data-fn-intersection-keys="fn1:fn2:1"') > -1);
  assert.ok(withPoint.indexOf('data-fn-intersection-keys="fn1:fn2:0"') === -1);

  const both = panel.renderInteractiveLayer(s, ctx, render, {
    existingPoints: [
      { name: 'A', x: -2, y: 4 },
      { name: 'B', x: 2, y: 4 }
    ]
  });
  assert.strictEqual(countClass(both, 'function-intersection-marker'), 0);
  assert.strictEqual(countClass(both, 'function-intersection-hit'), 0);
  assert.ok(both.indexOf('function-intersections-interactive') === -1);
  assert.ok(both.indexOf('function-curves') > -1);

  // 撤销删除点后恢复
  assert.strictEqual(countClass(panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [] }), 'function-intersection-marker'), 2);
});

test('I19 共点候选共享一个命中圆，data-keys 保留全部函数对并可轮选', () => {
  const s = sessionWith(['x', '2x', '3x']);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const svg = panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [] });
  assert.strictEqual(countClass(svg, 'function-intersection-marker'), 1, 'renderer markers deduped');
  assert.strictEqual(countClass(svg, 'function-intersection-hit'), 1);
  const m = /data-fn-intersection-keys="([^"]+)"/.exec(svg);
  assert.ok(m);
  const keys = m[1].split('|');
  assert.strictEqual(keys.length, 3);
  assert.deepStrictEqual(keys.slice().sort(), ['fn1:fn2:0', 'fn1:fn3:0', 'fn2:fn3:0']);
  assert.strictEqual(svg.indexOf('cx="400" cy="300"') > -1, true);
  // 选中其中任意一对都点亮同一坐标的选中环
  s.selectIntersection('fn2:fn3:0');
  const sel = panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [] });
  assert.strictEqual(countClass(sel, 'function-intersection-selection-ring'), 1);
});

test('I20 视口外候选不出现在命中层；极端坐标不输出 NaN/Infinity', () => {
  const s = sessionWith(['x^2', '4']);
  const off = panel.renderInteractiveLayer(s, makeView({ width: 800, height: 600, scale: 50, cx: 100, cy: 100, xMin: 92, xMax: 108 }), render, { existingPoints: [] });
  assert.strictEqual(off.indexOf('function-intersection-hit'), -1);
  assert.strictEqual(countClass(off, 'function-intersection-marker'), 0);

  const badCtx = {
    width: 800, height: 600, xMin: -8, xMax: 8,
    toScreenX: function () { return Infinity; },
    toScreenY: function () { return 300; }
  };
  const bad = panel.renderInteractiveLayer(s, badCtx, render, { existingPoints: [] });
  assert.ok(!/NaN|Infinity/.test(bad));
  assert.strictEqual(bad.indexOf('function-intersection-hit'), -1);
  const throwingCtx = {
    width: 800, height: 600, xMin: -8, xMax: 8,
    toScreenX: function () { throw new Error('boom'); },
    toScreenY: function () { return 300; }
  };
  assert.strictEqual(panel.renderInteractiveLayer(s, throwingCtx, render, { existingPoints: [] }).indexOf('function-intersection-hit'), -1);
});

test('I21 交互图层异常隔离与空输入', () => {
  const s = sessionWith(['x^2', '4']);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  assert.strictEqual(panel.renderInteractiveLayer(null, ctx, render), '');
  assert.strictEqual(panel.renderInteractiveLayer(s, ctx, null), '');
  const throwingRender = {
    renderCurves: function () { return ''; },
    renderIntersections: function () { throw new Error('boom'); }
  };
  const svg = panel.renderInteractiveLayer(s, ctx, throwingRender, { existingPoints: [] });
  assert.ok(svg.indexOf('function-intersection-hit') > -1, 'hit overlay should still render');
  assert.strictEqual(svg.indexOf('function-intersection-marker'), -1);

  const empty = panel.createSession();
  assert.strictEqual(panel.renderInteractiveLayer(empty, ctx, render), '');
  empty.add('x');
  empty.setVisible('fn1', false);
  assert.strictEqual(panel.renderInteractiveLayer(empty, ctx, render), '');
});

test('I22 交互图层不修改会话状态且不触发求解', () => {
  const s = sessionWith(['x^2', '4']);
  const ctx = makeView({ width: 800, height: 600, scale: 50, xMin: -8, xMax: 8 });
  const statsBefore = JSON.stringify(s.getStats());
  const entriesBefore = JSON.stringify(s.getEntries().map((e) => ({ id: e.id, source: e.source, visible: e.visible })));
  for (let i = 0; i < 5; i++) panel.renderInteractiveLayer(s, ctx, render, { existingPoints: [{ name: 'A', x: 5, y: 5 }] });
  assert.strictEqual(JSON.stringify(s.getStats()), statsBefore);
  assert.strictEqual(JSON.stringify(s.getEntries().map((e) => ({ id: e.id, source: e.source, visible: e.visible }))), entriesBefore);
});

/* ============================ 4. 面板：选择、预览、取消、确认（假 DOM） ============================ */

function setupPanel() {
  const p = makePhase3Panel();
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.changes.length = 0;
  p.calls.length = 0;
  return p;
}

test('I23 面板动态创建交点区域：候选列表区分函数对并显示坐标与数量', () => {
  const p = setupPanel();
  const section = p.get('fnInteractionSection');
  assert.ok(section, 'interaction section should be created dynamically');
  assert.ok(p.get('fnIntersectionList'));
  assert.ok(p.get('fnPreviewBox'));
  assert.strictEqual(p.get('fnIntersectionCount').textContent, '2');
  const html = p.get('fnIntersectionList').innerHTML;
  assert.strictEqual((html.match(/data-fn-intersect-action="select"/g) || []).length, 2);
  assert.ok(html.indexOf('data-fn-candidate="fn1:fn2:0"') > -1);
  assert.ok(html.indexOf('data-fn-candidate="fn1:fn2:1"') > -1);
  assert.ok(html.indexOf('y=x^2 与 y=4') > -1);
  assert.ok(html.indexOf('(-2, 4)') > -1);
  assert.ok(html.indexOf('(2, 4)') > -1);
  assert.ok(html.indexOf('相交') > -1);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  assert.ok(p.get('fnList').innerHTML.indexOf('y=x^2') > -1);

  const empty = makePhase3Panel();
  const emptyHtml = empty.get('fnIntersectionList').innerHTML;
  assert.ok(emptyHtml.indexOf('当前没有可创建的交点') > -1);
  assert.strictEqual(empty.get('fnIntersectionCount').textContent, '0');
});

test('I24 选择交点：高亮列表项、显示“创建几何点”入口并通知画布重绘', () => {
  const p = setupPanel();
  const res = p.controller.selectCandidate('fn1:fn2:0');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), 'fn1:fn2:0');
  assert.strictEqual(p.controller.getSelectedCandidateKey(), 'fn1:fn2:0');
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(/fn-intersection-item selected/.test(list));
  assert.ok(list.indexOf('data-fn-candidate="fn1:fn2:0" aria-pressed="true"') > -1);
  assert.strictEqual((list.match(/aria-pressed="true"/g) || []).length, 1);
  const box = p.get('fnPreviewBox');
  assert.strictEqual(box.hidden, false);
  assert.ok(box.innerHTML.indexOf('已选交点') > -1);
  assert.ok(box.innerHTML.indexOf('y=x^2 与 y=4') > -1);
  assert.ok(box.innerHTML.indexOf('(-2, 4)') > -1);
  assert.ok(box.innerHTML.indexOf('data-fn-intersect-action="preview"') > -1);
  assert.ok(box.innerHTML.indexOf('创建几何点') > -1);
  assert.strictEqual(p.calls.length, 0, 'selection must not create geometry point');
  assert.strictEqual(p.changes.length, 1);
  assert.strictEqual(p.changes[0].action, 'intersection-select');
  assert.strictEqual(p.changes[0].payload.key, 'fn1:fn2:0');

  const bad = p.controller.selectCandidate('missing');
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), 'fn1:fn2:0');
  assert.strictEqual(p.calls.length, 0);
});

test('I25 生成创建预览：不调用创建接口，展示点名/坐标/显示声明与确认取消按钮', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  const res = p.controller.requestPreview();
  assert.strictEqual(res.ok, true);
  const st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.key, 'fn1:fn2:0');
  assert.strictEqual(st.preview.name, 'B');
  assert.strictEqual(st.preview.x, -2);
  assert.strictEqual(st.preview.y, 4);
  assert.strictEqual(p.calls.length, 0, 'preview must not create geometry point');
  assert.strictEqual(p.getPoints().length, 0);
  const box = p.get('fnPreviewBox');
  assert.strictEqual(box.hidden, false);
  const html = box.innerHTML;
  assert.ok(html.indexOf('创建几何点预览（尚未写入几何数据）') > -1);
  assert.ok(html.indexOf('新建点：<b>B</b>') > -1);
  assert.ok(html.indexOf('坐标显示：(-2, 4)') > -1);
  assert.ok(html.indexOf('近似坐标：(-2, 4)') > -1);
  assert.ok(/exactX\/exactY/.test(html));
  assert.ok(/不保留精确代数坐标/.test(html));
  assert.ok(html.indexOf('data-fn-intersect-action="confirm"') > -1);
  assert.ok(html.indexOf('确认创建') > -1);
  assert.ok(html.indexOf('data-fn-intersect-action="cancel-preview"') > -1);
  assert.ok(html.indexOf('取消') > -1);
  assert.strictEqual(html.indexOf('fn-preview-warn'), -1);
});

test('I26 取消预览：回到已选交点状态，保留选择且不创建点', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  const canceled = p.controller.cancelPreview();
  assert.strictEqual(canceled.ok, true);
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), 'fn1:fn2:0');
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.getPoints().length, 0);
  const box = p.get('fnPreviewBox');
  assert.ok(box.innerHTML.indexOf('创建几何点') > -1);
  assert.ok(box.innerHTML.indexOf('创建几何点预览') === -1);
  assert.strictEqual(box.hidden, false);
});

test('I27 取消选择：清空选中与预览框并通知画布', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:1');
  p.changes.length = 0;
  p.controller.cancelSelection();
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  assert.strictEqual(p.get('fnPreviewBox').innerHTML, '');
  assert.strictEqual((p.get('fnIntersectionList').innerHTML.match(/selected/g) || []).length, 0);
  assert.strictEqual(p.changes.length, 1);
  assert.strictEqual(p.changes[0].payload, null);
});

test('I28 确认创建：调用 onCreatePoint 一次，成功后清空选中、预览、显示已创建徽标', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.changes.length = 0;
  const res = p.controller.confirmPreview();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.name, 'B');
  assert.strictEqual(p.calls.length, 1, 'create handler must be called exactly once');
  assert.strictEqual(p.calls[0].key, 'fn1:fn2:0');
  assert.strictEqual(p.calls[0].name, 'B');
  assert.strictEqual(p.calls[0].x, -2);
  assert.strictEqual(p.calls[0].y, 4);
  assert.strictEqual(p.calls[0].exactXText, '-2');
  assert.strictEqual(p.getPoints().length, 1);
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  const box = p.get('fnPreviewBox');
  assert.strictEqual(box.hidden, true);
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('已创建：点 B') > -1);
  assert.ok(/fn-intersection-item is-created/.test(list));
  assert.ok(p.get('fnMsg').innerHTML.indexOf('已创建几何点 B：(-2, 4)') > -1);
  assert.strictEqual(p.changes.length, 1);
  assert.strictEqual(p.changes[0].action, 'point-created');
  assert.strictEqual(p.changes[0].payload.name, 'B');
  // 已创建的候选仍可被选中，但不再提供创建按钮
  p.controller.selectCandidate('fn1:fn2:0');
  const selectedBox = p.get('fnPreviewBox').innerHTML;
  assert.ok(selectedBox.indexOf('已创建为几何点') > -1);
  assert.strictEqual(selectedBox.indexOf('data-fn-intersect-action="preview"'), -1);
});

test('I29 确认失败：展示错误、不标记成功、不重复创建', () => {
  const p = makePhase3Panel({
    points: [],
    nextName: 'B',
    onCreatePoint: function () {
      return { ok: false, error: { code: 'DUPLICATE_POINT', message: '交点坐标与已有点 A 完全相同，视为重复点，不能重复创建' } };
    }
  });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  const res = p.controller.confirmPreview();
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'DUPLICATE_POINT');
  const st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, false);
  assert.strictEqual(st.error.code, 'DUPLICATE_POINT');
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(html.indexOf('无法创建几何点') > -1);
  assert.ok(html.indexOf('data-fn-preview-error="DUPLICATE_POINT"') > -1);
  assert.ok(html.indexOf('确认创建') === -1);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.getPoints().length, 0);
  assert.strictEqual(p.changes.filter((c) => c.action === 'point-created').length, 0);
});

test('I30 预览阶段即拦截精确重复点并允许关闭提示', () => {
  const p = makePhase3Panel({ points: [{ name: 'A', type: 'fixed', x: -2, y: 4 }], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  const res = p.controller.requestPreview();
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'DUPLICATE_POINT');
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.controller.getPreviewState().ok, false);
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(html.indexOf('完全相同') > -1);
  assert.ok(html.indexOf('确认创建') === -1);
  assert.ok(html.indexOf('data-fn-intersect-action="cancel-preview"') > -1);
  p.controller.cancelPreview();
  const back = p.get('fnPreviewBox').innerHTML;
  assert.ok(back.indexOf('与已有点') > -1, 'pre-existing duplicate should be labeled as coincident, not created');
  assert.ok(back.indexOf('重合') > -1);
  assert.strictEqual(back.indexOf('已创建为几何点'), -1, 'manual point must not be marked as intersection-created');
  assert.strictEqual(back.indexOf('data-fn-intersect-action="preview"'), -1);
  assert.strictEqual(back.indexOf('确认创建'), -1);
});

test('I31 近似重合仅产生警告样式，仍允许确认创建', () => {
  const p = makePhase3Panel({ points: [{ name: 'A', type: 'fixed', x: 2.01, y: 4 }], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:1');
  const res = p.controller.requestPreview();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.preview.warnings.length, 1);
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(html.indexOf('fn-preview-warn') > -1);
  assert.ok(html.indexOf('A') > -1);
  assert.ok(html.indexOf('data-fn-intersect-action="confirm"') > -1);
  const confirmed = p.controller.confirmPreview();
  assert.strictEqual(confirmed.ok, true);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.calls[0].warnings.length, 1);
});

test('I32 点名冲突与无可用点名在预览阶段报错且不显示确认按钮', () => {
  const p = makePhase3Panel({ points: [{ name: 'B', type: 'fixed', x: 9, y: 9 }], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  const conflict = p.controller.requestPreview();
  assert.strictEqual(conflict.ok, false);
  assert.strictEqual(conflict.error.code, 'NAME_CONFLICT');
  assert.ok(p.get('fnPreviewBox').innerHTML.indexOf('已存在') > -1);
  assert.ok(p.get('fnPreviewBox').innerHTML.indexOf('确认创建') === -1);
  p.controller.cancelPreview();

  const p2 = makePhase3Panel({ points: [], nextName: '' });
  p2.get('fnInput').value = 'x^2';
  p2.controller.save();
  p2.get('fnInput').value = '4';
  p2.controller.save();
  p2.controller.selectCandidate('fn1:fn2:0');
  const noName = p2.controller.requestPreview();
  assert.strictEqual(noName.ok, false);
  assert.strictEqual(noName.error.code, 'NO_FREE_NAME');
  assert.ok(p2.get('fnPreviewBox').innerHTML.indexOf('点名') > -1);
});

test('I33 缺少创建接口时确认返回错误并进入失败态', () => {
  const session = panel.createSession();
  const doc = makeFakeDoc(BASE_PANEL_IDS, true);
  const controller = panel.mount({ document: doc, session: session, getPointContext: function () { return { points: [], suggestedName: 'A' }; } });
  doc.getElementById('fnInput').value = 'x^2';
  controller.save();
  doc.getElementById('fnInput').value = '4';
  controller.save();
  controller.selectCandidate('fn1:fn2:0');
  assert.strictEqual(controller.requestPreview().ok, true);
  const res = controller.confirmPreview();
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'INTERNAL_INVARIANT');
  assert.ok(doc.getElementById('fnPreviewBox').innerHTML.indexOf('无法创建几何点') > -1);
});

test('I34 函数定义变化与显隐切换会清空预览与选择并刷新候选列表', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  assert.ok(p.controller.getPreviewState());
  // 编辑函数：定义变化
  p.controller.edit('fn1');
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  // 显隐：选择被隐藏清空
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.controller.toggle('fn1');
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  assert.strictEqual(p.get('fnIntersectionCount').textContent, '0');
  assert.ok(p.get('fnIntersectionList').innerHTML.indexOf('当前没有可创建的交点') > -1);
  p.controller.toggle('fn1');
  assert.strictEqual(p.get('fnIntersectionCount').textContent, '2');
});

test('I35 交互区点击委托：选择、预览、确认、取消与关闭', () => {
  const p = setupPanel();
  const section = p.get('fnInteractionSection');
  const fire = (action, attrs) => {
    const handlers = section.listeners.click;
    assert.ok(handlers && handlers.length === 1);
    handlers[0](clickStub(action, attrs));
  };
  fire('select', { 'data-fn-candidate': 'fn1:fn2:1' });
  assert.strictEqual(p.session.getSelectedIntersectionKey(), 'fn1:fn2:1');
  fire('preview');
  assert.ok(p.controller.getPreviewState() && p.controller.getPreviewState().ok);
  fire('cancel-preview');
  assert.strictEqual(p.controller.getPreviewState(), null);
  fire('preview');
  fire('confirm');
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.calls[0].x, 2);
  assert.strictEqual(p.calls[0].y, 4);
  // 取消选择
  p.controller.selectCandidate('fn1:fn2:0');
  fire('cancel-selection');
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  // 无效点击不抛错
  section.listeners.click[0](null);
  section.listeners.click[0]({ target: { closest: function () { return null; } } });
});

test('I36 外部几何变化通过 refreshIntersections 同步已有点/预览重算；失效预览自动清除', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.setPoints([{ name: 'A', type: 'fixed', x: -2, y: 4 }]);
  p.controller.refreshIntersections();
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 A 重合') > -1);
  assert.ok(list.indexOf('已创建') === -1, 'externally added point is coincident, not intersection-created');
  assert.ok(/class="fn-intersection-item[^"]*is-coincident/.test(list));
  assert.ok(/class="fn-intersection-item[^"]*is-coincident/.test(list) && !/class="fn-intersection-item[^"]*is-created/.test(list));
  // 预览已按最新几何重算：出现精确重复后进入不可确认的错误态
  const st = p.controller.getPreviewState();
  assert.ok(st && st.ok === false && st.error && st.error.code === 'DUPLICATE_POINT');
  assert.ok(p.get('fnPreviewBox').innerHTML.indexOf('无法创建几何点') > -1);
  // 会话变化使候选消失：外部隐藏函数后刷新
  p.setPoints([]);
  p.session.setVisible('fn1', false);
  p.controller.refreshIntersections();
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  assert.strictEqual(p.get('fnIntersectionCount').textContent, '0');
});

test('I37 面板 reset 清空交互区选择、预览与列表', () => {
  const p = setupPanel();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.session.clear();
  p.controller.reset();
  assert.strictEqual(p.controller.getPreviewState(), null);
  assert.strictEqual(p.session.getSelectedIntersectionKey(), null);
  assert.strictEqual(p.get('fnPreviewBox').hidden, true);
  assert.strictEqual(p.get('fnIntersectionCount').textContent, '0');
  assert.ok(p.get('fnIntersectionList').innerHTML.indexOf('当前没有可创建的交点') > -1);
});

test('I38 创建失败消息与错误文本经过转义，不注入 HTML', () => {
  const p = makePhase3Panel({
    points: [],
    nextName: 'B',
    onCreatePoint: function () {
      return { ok: false, error: { code: 'X', message: '<img src=x onerror=alert(1)>' } };
    }
  });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.controller.confirmPreview();
  const html = p.get('fnPreviewBox').innerHTML;
  assert.strictEqual(html.indexOf('<img'), -1);
  assert.ok(html.indexOf('&lt;img') > -1);
});

test('I39 候选列表与预览中的用户文本全部转义（假会话注入恶意 pairLabel）', () => {
  const fakeSession = {
    getEntries: function () { return []; },
    getEditingId: function () { return null; },
    cancelEdit: function () {},
    getIntersectionCandidates: function () {
      return [{
        key: 'x:y:0', pairLabel: '<img src=x onerror=alert(1)> 与 y', sources: ['<script>', 'y'],
        displayX: '<b>-2</b>', displayY: '4', approxX: -2, approxY: 4, x: -2, y: 4,
        spec: { x: -2, y: 4 }, exactXText: '-2', exactYText: '4', kind: 'cross', multiplicity: 1, pointIndex: 0
      }];
    },
    getSelectedIntersectionKey: function () { return null; },
    selectIntersection: function (key) { return { ok: true, key: key }; },
    getIntersectionCandidate: function () { return null; }
  };
  const doc = makeFakeDoc(BASE_PANEL_IDS, true);
  const controller = panel.mount({ document: doc, session: fakeSession });
  const html = doc.getElementById('fnIntersectionList').innerHTML;
  assert.strictEqual(html.indexOf('<img'), -1);
  assert.strictEqual(html.indexOf('<script'), -1);
  assert.ok(html.indexOf('&lt;img') > -1);
  assert.ok(html.indexOf('&lt;b&gt;') > -1);
  assert.ok(controller);
});

/* ============================ 5. 静态接入约束 ============================ */

test('I40 app.js 创建动作：仅通过 executeActions(createPoint) 且不在预览/创建函数中直接改 state.points', () => {
  assert.ok(APP_SRC.indexOf('function confirmFunctionPointCreation(preview)') > -1);
  assert.ok(APP_SRC.indexOf('const actionRes = FN_PANEL.buildCreatePointAction(fresh);') > -1);
  assert.ok(APP_SRC.indexOf('const res = executeActions([actionRes.action], {') > -1);
  assert.ok(APP_SRC.indexOf("label: '创建函数交点 ' + fresh.name") > -1);
  const start = APP_SRC.indexOf('function confirmFunctionPointCreation(preview)');
  const end = APP_SRC.indexOf('function onStageFunctionPointerDown(ev)', start);
  assert.ok(start > -1 && end > start);
  const block = APP_SRC.slice(start, end);
  assert.strictEqual(block.indexOf('state.points.set('), -1, 'must not write state.points directly');
  assert.strictEqual(block.indexOf('state.points.delete('), -1);
  assert.ok(block.indexOf('functionExistingPoints()') > -1, 'must re-check name/coordinate against current points');
  assert.ok(block.indexOf("code: 'INTERSECTION_GONE'") > -1);
  assert.ok(block.indexOf("code: 'INTERSECTION_CHANGED'") > -1);
  assert.ok(block.indexOf("code: 'DUPLICATE_POINT'") === -1, 'duplicate check reuses buildPointPreview');
  assert.ok(block.indexOf('FN_PANEL.buildPointPreview') > -1);
});

test('I41 app.js 交互接入：render 使用交互图层、捕获交点点击、撤销/执行后同步', () => {
  assert.ok(APP_SRC.indexOf('FN_PANEL.renderInteractiveLayer(functionSession, ctx, FN_RENDER, {') > -1);
  assert.ok(APP_SRC.indexOf('existingPoints: functionExistingPoints()') > -1);
  assert.ok(APP_SRC.indexOf('function onStageFunctionPointerDown(ev)') > -1);
  assert.ok(APP_SRC.indexOf("els.stage.addEventListener('pointerdown', onStageFunctionPointerDown, true);") > -1);
  assert.ok(APP_SRC.indexOf('function selectFunctionIntersection(key)') > -1);
  assert.ok(APP_SRC.indexOf('function syncFunctionPanelIntersections()') > -1);
  const afterRestoreStart = APP_SRC.indexOf('function afterRestore(label)');
  const afterRestoreEnd = APP_SRC.indexOf('function undo()', afterRestoreStart);
  assert.ok(APP_SRC.slice(afterRestoreStart, afterRestoreEnd).indexOf('syncFunctionPanelIntersections();') > -1, 'undo/redo must sync created badges');
  const execStart = APP_SRC.indexOf('function executeActions(actions, opts)');
  assert.ok(APP_SRC.slice(execStart).indexOf('syncFunctionPanelIntersections();') > -1);
  const initStart = APP_SRC.indexOf('function initFunctionPanel()');
  const initEnd = APP_SRC.indexOf('function resetFunctionSession()', initStart);
  const initBlock = APP_SRC.slice(initStart, initEnd);
  assert.ok(initBlock.indexOf('getPointContext:') > -1);
  assert.ok(initBlock.indexOf('onCreatePoint:') > -1);
  assert.ok(initBlock.indexOf('nextPointName()') > -1);
});

test('I42 面板模块边界：复用 toPointSpec、不直接写几何状态、不解析根式字符串、无 eval/Function', () => {
  assert.ok(PANEL_SRC.indexOf('solver.toPointSpec(pair.result, pointIndex)') > -1);
  assert.ok(PANEL_SRC.indexOf('state.points') === -1, 'panel must not touch geometry state');
  assert.ok(PANEL_SRC.indexOf('executeActions') === -1, 'panel must delegate creation via callback');
  assert.ok(PANEL_SRC.indexOf('parseFloat') === -1 && PANEL_SRC.indexOf('parseInt') === -1);
  assert.ok(PANEL_SRC.indexOf('√') === -1 || PANEL_SRC.indexOf('parseRadical') === -1);
  assert.ok(!/\beval\s*\(/.test(PANEL_SRC) && !/\bnew\s+Function\b/.test(PANEL_SRC));
  assert.ok(PANEL_SRC.indexOf('exactX/exactY') > -1);
  assert.ok(PANEL_SRC.indexOf('普通几何内核不保留精确代数坐标') > -1);
  assert.ok(APP_SRC.indexOf('state.points.set(fresh.name') === -1);
  assert.ok(PANEL_SRC.indexOf('x: spec.x') > -1 || PANEL_SRC.indexOf('out.spec.x') > -1);
});

test('I43 新建几何点不携带函数绑定：动作仅含 createPoint 所需字段', () => {
  const s = sessionWith(['x^2', '4']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  const p = panel.buildPointPreview(cand, { points: [], suggestedName: 'A' }).preview;
  const action = panel.buildCreatePointAction(p).action;
  assert.deepStrictEqual(Object.keys(action).sort(), ['exactX', 'exactY', 'name', 'raw', 'type', 'x', 'y']);
  assert.strictEqual('functionKey' in action, false);
  assert.strictEqual('definition' in action, false);
  const schemaText = fs.readFileSync(path.join(ROOT, 'js/core/action-schema.js'), 'utf8');
  assert.ok(schemaText.indexOf("case 'createPoint'") > -1);
});

/* ============================ 6. 发布前缺陷修复回归（P1-1 / P2-1 / P2-2 / P3） ============================ */

test('I44 P1-1 应用精确输入 √2 已有点与交点判为精确重复，近似小数仍只警告', () => {
  const s = sessionWith(['x^2-2', '0']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  assert.strictEqual(cand.exactXText, '√2');
  // 应用内 GeoCore.parseNumber('√2') 的 12 位存储值 + exactX='√2'
  const typed = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 1.414213562373, y: 0, exactX: '√2', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(typed.ok, false);
  assert.strictEqual(typed.error.code, 'DUPLICATE_POINT');
  assert.deepStrictEqual(typed.duplicateOf, ['A']);
  assert.ok(/完全相同/.test(typed.error.message));
  // 浮点严格相等仍直接判重（无 exact 文本也可）
  const exactNumeric = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: Math.SQRT2, y: 0 }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(exactNumeric.ok, false);
  assert.strictEqual(exactNumeric.error.code, 'DUPLICATE_POINT');
  // 普通近似小数（即使数值差约 9.5e-14）不判精确重复，只提示风险且允许继续
  const approx = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 1.414213562373, y: 0, exactX: '1.414213562373', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(approx.ok, true);
  assert.strictEqual(approx.preview.warnings.length, 1);
  assert.deepStrictEqual(approx.preview.nearPoints.map((x) => x.name), ['A']);
  assert.ok(/e-/.test(approx.preview.warnings[0]), 'warning should use scientific notation for tiny distance');
  assert.strictEqual(approx.preview.canConfirm, true);
});

test('I45 P1-1 应用精确输入 1/3 已有点判为精确重复，2/6 等价形式同样识别，近似小数不误判', () => {
  const s = sessionWith(['3x-1', '0']);
  const cand = s.getIntersectionCandidate('fn1:fn2:0');
  assert.strictEqual(cand.x, 1 / 3);
  assert.strictEqual(cand.exactXText, '1/3');
  for (const exactText of ['1/3', '2/6']) {
    const res = panel.buildPointPreview(cand, {
      points: [{ name: 'A', type: 'fixed', x: 0.333333333333, y: 0, exactX: exactText, exactY: '0' }],
      suggestedName: 'B', scale: 70
    });
    assert.strictEqual(res.ok, false, 'should duplicate for exactX ' + exactText);
    assert.strictEqual(res.error.code, 'DUPLICATE_POINT');
    assert.deepStrictEqual(res.duplicateOf, ['A']);
  }
  const approx = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 0.333333333333, y: 0, exactX: '0.333333333333', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(approx.ok, true);
  assert.strictEqual(approx.preview.warnings.length, 1);
  assert.ok(/e-/.test(approx.preview.warnings[0]));
});

test('I46 P1-1 应用精确输入 2√2/3 已有点与交点格式 2/3√2 精确判重', () => {
  const s = sessionWith(['x^2', '8/9']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  assert.strictEqual(cand.exactXText, '2/3√2');
  const yTyped = Math.round((8 / 9) * 1e12) / 1e12;
  for (const exactText of ['2√2/3', '2/3√2']) {
    const res = panel.buildPointPreview(cand, {
      points: [{ name: 'A', type: 'fixed', x: 0.942809041582, y: yTyped, exactX: exactText, exactY: '8/9' }],
      suggestedName: 'B', scale: 70
    });
    assert.strictEqual(res.ok, false, 'should duplicate for exactX ' + exactText);
    assert.strictEqual(res.error.code, 'DUPLICATE_POINT');
    assert.deepStrictEqual(res.duplicateOf, ['A']);
  }
  const approx = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 0.942809041582, y: yTyped, exactX: '0.942809041582', exactY: yTyped }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(approx.ok, true);
  assert.strictEqual(approx.preview.warnings.length, 1);
});

test('I47 P1-1 精确文本不能单独判重：数值不一致不判重；数值严格相等仍直接判重；无法解析仅警告', () => {
  const s = sessionWith(['x^2-2', '0']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  // exactX 显示文本与交点一致，但实际坐标相距很远：不能仅凭字符串判重
  const tampered = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 5, y: 0, exactX: '√2', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(tampered.ok, true);
  assert.strictEqual(tampered.preview.warnings.length, 0);
  // 数值严格相等，即使 exact 文本陈旧也保留直接判重
  const numericEqual = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: Math.SQRT2, y: 0, exactX: '999', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(numericEqual.ok, false);
  assert.strictEqual(numericEqual.error.code, 'DUPLICATE_POINT');
  // π 等无法归入代数结构：无法可靠判断 → 不判重，仅风险提示
  const piPoint = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 1.414213562373, y: 0, exactX: 'π/2', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(piPoint.ok, true);
  assert.strictEqual(piPoint.preview.warnings.length, 1);
});

test('I48 P1-1 exactDisplayEquivalent 精确规范化等价与未知语义', () => {
  assert.strictEqual(panel.exactDisplayEquivalent('√2', '√2'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('2√2/3', '2/3√2'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('1/3', '2/6'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('√8', '2√2'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('√6/6', '1/2√(2/3)'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('1+√2', '√2+1'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('1.5', '3/2'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('1/2', '0.5'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('0', '-0'), true);
  assert.strictEqual(panel.exactDisplayEquivalent('1.414213562373', '√2'), false);
  assert.strictEqual(panel.exactDisplayEquivalent('√2', '1.42'), false);
  assert.strictEqual(panel.exactDisplayEquivalent('π', '√2'), null);
  assert.strictEqual(panel.exactDisplayEquivalent('abc', '√2'), null);
  assert.strictEqual(panel.exactDisplayEquivalent('', '√2'), null);
  assert.strictEqual(panel.exactDisplayEquivalent(null, '√2'), null);
});

test('I49 P2-1 近似风险阈值按屏幕像素（默认 7px）随缩放变化', () => {
  const s = sessionWith(['x^2-2', '0']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  const baseY = 0;
  function check(dx, scale) {
    return panel.buildPointPreview(cand, {
      points: [{ name: 'A', type: 'fixed', x: Math.SQRT2 + dx, y: baseY }],
      suggestedName: 'B', scale: scale
    });
  }
  // 高倍缩放 scale=420：0.04 单位 = 16.8px 不警告；0.01 单位 = 4.2px 警告
  const highFar = check(0.04, 420);
  assert.strictEqual(highFar.ok, true);
  assert.strictEqual(highFar.preview.warnings.length, 0);
  assert.strictEqual(highFar.preview.scale, 420);
  assert.strictEqual(highFar.preview.nearPixels, 7);
  assert.ok(Math.abs(highFar.preview.nearTolerance - 7 / 420) < 1e-15);
  const highNear = check(0.01, 420);
  assert.strictEqual(highNear.preview.warnings.length, 1);
  assert.ok(Math.abs(highNear.preview.nearPoints[0].screenDistance - 4.2) < 1e-9);
  // 低倍缩放 scale=14：0.06 单位 = 0.84px 仍警告；0.6 单位 = 8.4px 不警告
  const lowNear = check(0.06, 14);
  assert.strictEqual(lowNear.preview.warnings.length, 1);
  assert.ok(Math.abs(lowNear.preview.nearPoints[0].screenDistance - 0.84) < 1e-9);
  const lowFar = check(0.6, 14);
  assert.strictEqual(lowFar.preview.warnings.length, 0);
  // 同一几何距离在不同缩放下结果不同（证明不再使用固定坐标阈值）
  const dx = 0.06;
  assert.strictEqual(check(dx, 70).preview.warnings.length, 1); // 4.2px
  assert.strictEqual(check(dx, 420).preview.warnings.length, 0); // 25.2px
  // 缺失/非法缩放回退默认预览比例
  assert.strictEqual(panel.nearToleranceForScale(0), 7 / panel.DEFAULT_PREVIEW_SCALE);
  assert.strictEqual(panel.nearToleranceForScale(NaN), 7 / panel.DEFAULT_PREVIEW_SCALE);
});

test('I50 P3-1 距离格式化：极小距离使用科学计数法，正常距离保留有效精度', () => {
  assert.strictEqual(panel.formatDistance(0), '0');
  assert.strictEqual(panel.formatDistance(0.01), '0.01');
  assert.strictEqual(panel.formatDistance(0.0123456), '0.012346');
  assert.strictEqual(panel.formatDistance(1e-5), '1.00e-5');
  assert.ok(/e-/.test(panel.formatDistance(9.54e-14)));
  assert.strictEqual(panel.formatDistance(-1), '—');
  assert.strictEqual(panel.formatDistance(NaN), '—');
  assert.strictEqual(panel.formatDistance(Infinity), '—');
  const s = sessionWith(['x^2-2', '0']);
  const cand = s.getIntersectionCandidate('fn1:fn2:1');
  const res = panel.buildPointPreview(cand, {
    points: [{ name: 'A', type: 'fixed', x: 1.414213562373, y: 0, exactX: '0.000', exactY: '0' }],
    suggestedName: 'B', scale: 70
  });
  assert.strictEqual(res.ok, true);
  assert.ok(res.preview.warnings.length === 1);
  assert.strictEqual(res.preview.warnings[0].indexOf('距离约 0）'), -1);
  assert.ok(/e-/.test(res.preview.warnings[0]));
});

test('I51 P3-2 区分“交点已创建”与“与已有点重合”，并保留撤销/重做来源', () => {
  // A：手工预置同坐标点 → 只能标记“与已有点重合”
  const manual = makePhase3Panel({ points: [{ name: 'A', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' }], nextName: 'B' });
  manual.get('fnInput').value = 'x^2';
  manual.controller.save();
  manual.get('fnInput').value = '4';
  manual.controller.save();
  let list = manual.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 A 重合') > -1);
  assert.strictEqual(list.indexOf('已创建'), -1);
  assert.ok(/class="fn-intersection-item[^"]*is-coincident/.test(list));
  assert.strictEqual(/class="fn-intersection-item[^"]*is-created/.test(list), false);
  manual.controller.selectCandidate('fn1:fn2:0');
  const prompt = manual.get('fnPreviewBox').innerHTML;
  assert.ok(prompt.indexOf('与已有点') > -1 && prompt.indexOf('坐标重合') > -1);
  assert.strictEqual(prompt.indexOf('已创建为几何点'), -1);

  // B：通过面板确认创建 → 标记“已创建”，撤销暂存后重做仍显示已创建
  const created = makePhase3Panel({ points: [], nextName: 'B' });
  created.get('fnInput').value = 'x^2';
  created.controller.save();
  created.get('fnInput').value = '4';
  created.controller.save();
  created.controller.selectCandidate('fn1:fn2:0');
  created.controller.requestPreview();
  const done = created.controller.confirmPreview();
  assert.strictEqual(done.ok, true);
  list = created.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('已创建：点 B') > -1);
  assert.ok(/class="fn-intersection-item[^"]*is-created/.test(list));
  assert.strictEqual(list.indexOf('与已有点'), -1);
  created.controller.selectCandidate('fn1:fn2:0');
  assert.ok(created.get('fnPreviewBox').innerHTML.indexOf('该交点已创建为几何点') > -1);

  // 模拟撤销移除点：徽标消失、命中恢复；重做恢复同点：来源仍在
  created.setPoints([]);
  created.controller.refreshIntersections();
  list = created.get('fnIntersectionList').innerHTML;
  assert.strictEqual(list.indexOf('已创建'), -1);
  assert.strictEqual(list.indexOf('重合'), -1);
  created.setPoints([{ name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' }]);
  created.controller.refreshIntersections();
  list = created.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('已创建：点 B') > -1);
  assert.ok(/class="fn-intersection-item[^"]*is-created/.test(list));

  // C：reset（切项目/清空）后来源清空：同坐标已有点只显示重合
  created.session.clear();
  created.controller.reset();
  assert.ok(created.get('fnIntersectionList').innerHTML.indexOf('当前没有可创建的交点') > -1);
  created.get('fnInput').value = 'x^2';
  created.controller.save();
  created.get('fnInput').value = '4';
  created.controller.save();
  created.setPoints([{ name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' }]);
  created.controller.refreshIntersections();
  list = created.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 B 重合') > -1);
  assert.strictEqual(/class="fn-intersection-item[^"]*is-created/.test(list), false);
});

test('I52 P2-2 预览期间几何变化：自动重算预览与风险警告并提示再次确认', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  const first = p.controller.requestPreview();
  assert.strictEqual(first.ok, true);
  assert.strictEqual(first.preview.warnings.length, 0);
  // 几何变化：出现近似点 A（dx=0.01 < 7px/70=0.1）
  p.setPoints([{ name: 'A', type: 'fixed', x: -2.01, y: 4, exactX: '-2.01', exactY: '4' }]);
  p.controller.refreshIntersections();
  const st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.preview.warnings.length, 1);
  assert.deepStrictEqual(st.preview.nearPoints.map((x) => x.name), ['A']);
  assert.ok(/几何对象已变化/.test(st.riskNotice));
  assert.ok(/新的近似重合风险/.test(st.riskNotice));
  assert.ok(/A/.test(st.riskNotice));
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(html.indexOf('data-fn-preview-notice="risk-updated"') > -1);
  assert.ok(html.indexOf('fn-preview-warn') > -1);
  assert.ok(html.indexOf('A') > -1);
  assert.ok(html.indexOf('data-fn-intersect-action="confirm"') > -1);
  assert.ok(html.indexOf('再次确认创建') > -1);
  assert.strictEqual(st.reconfirmRequired, true);
  // 第一次确认：只确认新风险，不创建点
  const firstConfirm = p.controller.confirmPreview();
  assert.strictEqual(firstConfirm.ok, false);
  assert.strictEqual(firstConfirm.error.code, 'RECONFIRM_REQUIRED');
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.getPoints().length, 1, 'only the pre-existing near point A remains');
  const afterAck = p.controller.getPreviewState();
  assert.strictEqual(afterAck.reconfirmRequired, false);
  assert.ok(/再次点击/.test(afterAck.riskNotice));
  // 再次确认：使用包含最新风险的预览创建成功
  const res = p.controller.confirmPreview();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.calls[0].warnings.length, 1);
});

test('I53 P2-2 确认时发现未展示的新风险：拒绝直接创建并刷新预览，须再次确认', () => {
  let callCount = 0;
  const p = makePhase3Panel({
    points: [],
    nextName: 'B',
    onCreatePoint: function (preview) {
      callCount += 1;
      if (callCount === 1) {
        const fresh = Object.assign({}, preview, {
          nearPoints: [{ name: 'A', distance: 0.01, screenDistance: 0.7 }],
          warnings: ['已有点 A 与交点非常接近（坐标距离约 0.01，屏幕距离约 0.7px）']
        });
        return {
          ok: false,
          error: { code: 'PREVIEW_RISK_CHANGED', message: '几何已变化并出现新的近似重合风险（已有点 A），预览已刷新，请再次确认后再创建' },
          preview: fresh
        };
      }
      return { ok: true, name: preview.name, warnings: preview.warnings };
    }
  });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.changes.length = 0;
  const first = p.controller.confirmPreview();
  assert.strictEqual(first.ok, false);
  assert.strictEqual(first.error.code, 'PREVIEW_RISK_CHANGED');
  assert.strictEqual(callCount, 1);
  const st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.preview.warnings.length, 1);
  assert.deepStrictEqual(st.preview.nearPoints.map((x) => x.name), ['A']);
  assert.ok(/已刷新|再次确认/.test(st.riskNotice));
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(html.indexOf('data-fn-preview-notice="risk-updated"') > -1);
  assert.ok(html.indexOf('已有点 A') > -1);
  assert.ok(html.indexOf('data-fn-intersect-action="confirm"') > -1);
  assert.strictEqual(p.changes.filter((c) => c.action === 'point-created').length, 0);
  assert.strictEqual(p.getPoints().length, 0);
  // 再次点击确认：传入包含新风险的预览，创建成功
  const second = p.controller.confirmPreview();
  assert.strictEqual(second.ok, true);
  assert.strictEqual(callCount, 2);
  assert.strictEqual(p.changes.filter((c) => c.action === 'point-created').length, 1);
});

test('I54 P2-2 预览后新增精确重复点自动转为阻止态，撤销该点后可重新预览', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  const okState = p.controller.getPreviewState();
  assert.strictEqual(okState.ok, true);
  p.setPoints([{ name: 'A', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' }]);
  p.controller.refreshIntersections();
  const dupState = p.controller.getPreviewState();
  assert.strictEqual(dupState.ok, false);
  assert.strictEqual(dupState.error.code, 'DUPLICATE_POINT');
  assert.ok(p.get('fnPreviewBox').innerHTML.indexOf('确认创建') === -1);
  assert.strictEqual(p.controller.confirmPreview().ok, false);
  assert.strictEqual(p.calls.length, 0);
  // 撤销该近似点后恢复可确认预览
  p.setPoints([]);
  p.controller.refreshIntersections();
  const back = p.controller.getPreviewState();
  assert.strictEqual(back.ok, true);
  assert.strictEqual(back.preview.warnings.length, 0);
  assert.ok(p.get('fnPreviewBox').innerHTML.indexOf('data-fn-intersect-action="confirm"') > -1);
});

test('I55 静态核查：应用传入视口比例与精确显示文本，判重不使用宽泛浮点容差', () => {
  assert.ok(APP_SRC.indexOf('scale: state.view.scale') > -1);
  assert.ok(APP_SRC.indexOf('exactX: p.exactX') > -1 || APP_SRC.indexOf('item.exactX = p.exactX') > -1);
  assert.ok(APP_SRC.indexOf('PREVIEW_RISK_CHANGED') > -1);
  assert.ok(APP_SRC.indexOf('preview.nearPoints') > -1);
  assert.ok(PANEL_SRC.indexOf('exactLib.parseExactNumber') > -1);
  assert.ok(PANEL_SRC.indexOf('exactDisplayEquivalent') > -1);
  assert.ok(PANEL_SRC.indexOf('NEAR_POINT_PIXELS = 7') > -1);
  assert.ok(PANEL_SRC.indexOf('nearToleranceForScale') > -1);
  assert.ok(PANEL_SRC.indexOf('numericConsistentForExact') > -1);
  assert.ok(PANEL_SRC.indexOf('1e-11 + 16 * Number.EPSILON') > -1);
  assert.strictEqual(PANEL_SRC.indexOf('NEAR_POINT_TOLERANCE'), -1);
});

test('I56 P2 待确认状态在无关几何刷新后持续保留，首次确认不创建', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  // 出现近似风险 → 进入待再次确认
  p.setPoints([{ name: 'A', type: 'fixed', x: -2.01, y: 4, exactX: '-2.01', exactY: '4' }]);
  p.controller.refreshIntersections({ beforePoints: [] });
  let st = p.controller.getPreviewState();
  assert.strictEqual(st.reconfirmRequired, true);
  assert.ok(/新的近似重合风险/.test(st.riskNotice));
  // 不改变风险集合的无关几何操作（新增远点 C）
  const beforeC = p.getPoints();
  p.setPoints(beforeC.concat([{ name: 'C', type: 'fixed', x: 5, y: 5, exactX: '5', exactY: '5' }]));
  p.controller.refreshIntersections({ beforePoints: beforeC });
  st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.reconfirmRequired, true, 'pending confirmation must survive unrelated geometry refresh');
  assert.ok(/再次确认/.test(st.riskNotice), 'pending notice must be retained');
  assert.strictEqual(st.preview.warnings.length, 1);
  const html = p.get('fnPreviewBox').innerHTML;
  assert.ok(/data-fn-preview-notice="risk-updated"/.test(html));
  assert.ok(/再次确认创建/.test(html));
  // 一次无关删除/新增同样不解除
  const beforeD = p.getPoints();
  p.setPoints(beforeD.concat([{ name: 'D', type: 'fixed', x: 6, y: 6, exactX: '6', exactY: '6' }]));
  p.controller.refreshIntersections({ beforePoints: beforeD });
  assert.strictEqual(p.controller.getPreviewState().reconfirmRequired, true);
  // 首次确认只确认风险，不创建点
  const first = p.controller.confirmPreview();
  assert.strictEqual(first.ok, false);
  assert.strictEqual(first.error.code, 'RECONFIRM_REQUIRED');
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.getPoints().length, 3);
  const ack = p.controller.getPreviewState();
  assert.strictEqual(ack.reconfirmRequired, false);
  assert.ok(/再次点击/.test(ack.riskNotice));
  // 后续确认才创建
  const second = p.controller.confirmPreview();
  assert.strictEqual(second.ok, true);
  assert.strictEqual(p.calls.length, 1);
  assert.strictEqual(p.calls[0].warnings.length, 1);
});

test('I57 P2 待确认期间风险集合变化：更新风险内容并继续保持待确认', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  p.setPoints([{ name: 'A', type: 'fixed', x: -2.01, y: 4, exactX: '-2.01', exactY: '4' }]);
  p.controller.refreshIntersections({ beforePoints: [] });
  assert.strictEqual(p.controller.getPreviewState().reconfirmRequired, true);
  // 风险集合增加 C（仍在近似范围）
  const beforeC = p.getPoints();
  p.setPoints(beforeC.concat([{ name: 'C', type: 'fixed', x: -1.99, y: 4, exactX: '-1.99', exactY: '4' }]));
  p.controller.refreshIntersections({ beforePoints: beforeC });
  let st = p.controller.getPreviewState();
  assert.strictEqual(st.reconfirmRequired, true);
  assert.strictEqual(st.preview.warnings.length, 2);
  assert.ok(/C/.test(st.riskNotice));
  assert.ok(/再次确认/.test(st.riskNotice));
  // 风险集合减少（A 移远）但仍待确认
  const beforeMove = p.getPoints();
  p.setPoints([{ name: 'A', type: 'fixed', x: 5, y: 4, exactX: '5', exactY: '4' }, { name: 'C', type: 'fixed', x: -1.99, y: 4, exactX: '-1.99', exactY: '4' }]);
  p.controller.refreshIntersections({ beforePoints: beforeMove });
  st = p.controller.getPreviewState();
  assert.strictEqual(st.reconfirmRequired, true);
  assert.strictEqual(st.preview.warnings.length, 1);
  assert.ok(/风险内容已更新|再次确认/.test(st.riskNotice));
  // 风险全部消失：仍等待用户确认，不自动视为已确认
  const beforeGone = p.getPoints();
  p.setPoints([{ name: 'A', type: 'fixed', x: 5, y: 4, exactX: '5', exactY: '4' }, { name: 'C', type: 'fixed', x: 6, y: 4, exactX: '6', exactY: '4' }]);
  p.controller.refreshIntersections({ beforePoints: beforeGone });
  st = p.controller.getPreviewState();
  assert.strictEqual(st.reconfirmRequired, true);
  assert.strictEqual(st.preview.warnings.length, 0);
  const first = p.controller.confirmPreview();
  assert.strictEqual(first.ok, false);
  assert.strictEqual(first.error.code, 'RECONFIRM_REQUIRED');
  assert.strictEqual(p.calls.length, 0);
  const second = p.controller.confirmPreview();
  assert.strictEqual(second.ok, true);
  assert.strictEqual(p.calls.length, 1);
});

test('I58 P2 待确认期间出现阻止态错误再恢复，待确认状态不丢失', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  const nearA = { name: 'A', type: 'fixed', x: -2.01, y: 4, exactX: '-2.01', exactY: '4' };
  p.setPoints([nearA]);
  p.controller.refreshIntersections({ beforePoints: [] });
  assert.strictEqual(p.controller.getPreviewState().reconfirmRequired, true);
  // 预览后在同坐标新增精确重复点 C：进入阻止态
  const dupC = { name: 'C', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' };
  const beforeC = p.getPoints();
  p.setPoints(beforeC.concat([dupC]));
  p.controller.refreshIntersections({ beforePoints: beforeC });
  let st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, false);
  assert.strictEqual(st.error.code, 'DUPLICATE_POINT');
  assert.strictEqual(st.reconfirmRequired, true, 'pending confirmation should be kept in blocked state');
  // 删除重复点后恢复预览：仍保持待确认
  const beforeRemove = p.getPoints();
  p.setPoints([nearA]);
  p.controller.refreshIntersections({ beforePoints: beforeRemove });
  st = p.controller.getPreviewState();
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.reconfirmRequired, true);
  assert.ok(/再次确认/.test(st.riskNotice || '') || st.preview.warnings.length === 1);
  const first = p.controller.confirmPreview();
  assert.strictEqual(first.ok, false);
  assert.strictEqual(first.error.code, 'RECONFIRM_REQUIRED');
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.controller.confirmPreview().ok, true);
  assert.strictEqual(p.calls.length, 1);
});

test('I59 P3 创建→删除→同名同坐标手工重建：来源失效，显示普通已有点', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  assert.strictEqual(p.controller.confirmPreview().ok, true);
  const createdB = { name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' };
  assert.ok(p.get('fnIntersectionList').innerHTML.indexOf('已创建：点 B') > -1);
  // 真实删除（新编辑：before 有点，after 无点）
  p.setPoints([]);
  p.controller.refreshIntersections({ beforePoints: [createdB] });
  assert.strictEqual(p.get('fnIntersectionList').innerHTML.indexOf('已创建'), -1);
  // 同名同坐标手工重建（新编辑：before 无点，after 有匹配点）
  p.setPoints([createdB]);
  p.controller.refreshIntersections({ beforePoints: [] });
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 B 重合') > -1);
  assert.strictEqual(list.indexOf('已创建'), -1);
  assert.ok(/class="fn-intersection-item[^"]*is-coincident/.test(list));
  assert.strictEqual(/class="fn-intersection-item[^"]*is-created/.test(list), false);
  p.controller.selectCandidate('fn1:fn2:0');
  const box = p.get('fnPreviewBox').innerHTML;
  assert.ok(box.indexOf('与已有点') > -1 && box.indexOf('坐标重合') > -1);
  assert.strictEqual(box.indexOf('已创建为几何点'), -1);
});

test('I60 P3 创建→撤销→重做：来源保持；创建→撤销→手工重建：来源失效', () => {
  // 创建 → 撤销 → 重做（历史导航，不带编辑前快照）
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  assert.strictEqual(p.controller.confirmPreview().ok, true);
  const restoredB = { name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' };
  // 撤销创建
  p.setPoints([]);
  p.controller.refreshIntersections();
  assert.strictEqual(p.get('fnIntersectionList').innerHTML.indexOf('已创建'), -1);
  // 重做恢复原点
  p.setPoints([restoredB]);
  p.controller.refreshIntersections();
  let list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('已创建：点 B') > -1);
  assert.ok(/class="fn-intersection-item[^"]*is-created/.test(list));

  // 重新创建另一场景：创建 → 撤销 → 手工重建
  const p2 = makePhase3Panel({ points: [], nextName: 'B' });
  p2.get('fnInput').value = 'x^2';
  p2.controller.save();
  p2.get('fnInput').value = '4';
  p2.controller.save();
  p2.controller.selectCandidate('fn1:fn2:0');
  p2.controller.requestPreview();
  assert.strictEqual(p2.controller.confirmPreview().ok, true);
  // 撤销创建
  p2.setPoints([]);
  p2.controller.refreshIntersections();
  // 用户手工重建同名同坐标点（新编辑，非历史重做）
  p2.setPoints([{ name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' }]);
  p2.controller.refreshIntersections({ beforePoints: [] });
  list = p2.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 B 重合') > -1);
  assert.strictEqual(list.indexOf('已创建'), -1);
  assert.strictEqual(/class="fn-intersection-item[^"]*is-created/.test(list), false);
});

test('I61 P3 无关编辑保留来源；删除后撤销删除可恢复来源；类型/精确显示变化使来源失效', () => {
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  assert.strictEqual(p.controller.confirmPreview().ok, true);
  const bPoint = { name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2', exactY: '4' };
  // 无关编辑：新增远点 C，B 在编辑前后都存在且匹配 → 保留来源
  const cPoint = { name: 'C', type: 'fixed', x: 5, y: 5, exactX: '5', exactY: '5' };
  p.setPoints([bPoint, cPoint]);
  p.controller.refreshIntersections({ beforePoints: [bPoint] });
  assert.ok(p.get('fnIntersectionList').innerHTML.indexOf('已创建：点 B') > -1);
  // 新编辑删除 B：来源暂存，不显示徽标
  p.setPoints([cPoint]);
  p.controller.refreshIntersections({ beforePoints: [bPoint, cPoint] });
  assert.strictEqual(p.get('fnIntersectionList').innerHTML.indexOf('已创建'), -1);
  // 撤销删除（历史导航恢复 B）：来源恢复
  p.setPoints([bPoint, cPoint]);
  p.controller.refreshIntersections();
  assert.ok(p.get('fnIntersectionList').innerHTML.indexOf('已创建：点 B') > -1);
  // B 被改成自由点（类型变化）：来源失效，仅作已有点重合
  p.setPoints([{ name: 'B', type: 'free', x: -2, y: 4 }, cPoint]);
  p.controller.refreshIntersections({ beforePoints: [bPoint, cPoint] });
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 B 重合') > -1);
  assert.strictEqual(list.indexOf('已创建'), -1);
});

test('I62 P3 来源匹配要求固定点身份与精确显示一致，且不走宽泛容差', () => {
  assert.strictEqual(panel.normalizeExistingPoints([{ name: 'A', x: 1, y: 2, exactX: '1', exactY: '2' }])[0].exactX, '1');
  // provenanceMatchesPoint 未导出时通过面板行为验证：精确文本不同即失效
  const p = makePhase3Panel({ points: [], nextName: 'B' });
  p.get('fnInput').value = 'x^2';
  p.controller.save();
  p.get('fnInput').value = '4';
  p.controller.save();
  p.controller.selectCandidate('fn1:fn2:0');
  p.controller.requestPreview();
  assert.strictEqual(p.controller.confirmPreview().ok, true);
  // 编辑后同坐标同类型的点带着不同 exactX（说明已被替换/改写）
  const changed = { name: 'B', type: 'fixed', x: -2, y: 4, exactX: '-2.0', exactY: '4' };
  p.setPoints([changed]);
  p.controller.refreshIntersections({ beforePoints: [] });
  const list = p.get('fnIntersectionList').innerHTML;
  assert.ok(list.indexOf('与已有点 B 重合') > -1);
  assert.strictEqual(list.indexOf('已创建'), -1);
});

test('I63 静态核查：待确认状态保留与来源失效逻辑已接入应用刷新链路', () => {
  assert.ok(APP_SRC.indexOf('functionEditBeforeSnapshot') > -1);
  assert.ok(APP_SRC.indexOf('functionEditBeforeSnapshot = before;') > -1);
  assert.ok(APP_SRC.indexOf('beforePoints: beforeSnapshot.points') > -1);
  assert.ok(PANEL_SRC.indexOf('invalidateCreatedProvenanceForEdit') > -1);
  assert.ok(PANEL_SRC.indexOf('pendingBefore || (wasOk && newRisks.length > 0)') > -1);
  assert.ok(PANEL_SRC.indexOf('provenanceMatchesPoint') > -1);
  assert.ok(PANEL_SRC.indexOf('lastNearNames') > -1);
});

/* ============================ 汇总 ============================ */

console.log('\n===== function-intersections 单元测试结果 =====');
console.log('通过：' + passed + '，失败：' + failures.length);
if (failures.length) {
  for (const f of failures) console.log(' - ' + f.name + ' :: ' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
process.exit(0);
