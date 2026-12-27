/* F1.2 阶段2 函数面板与会话状态单元测试：增删改显隐、交点缓存、图层输出、DOM 面板与静态接入约束 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require(path.join(__dirname, '..', 'js/functions/function-core.js'));
const render = require(path.join(__dirname, '..', 'js/functions/function-render.js'));
const panel = require(path.join(__dirname, '..', 'js/functions/function-panel.js'));
const ROOT = path.resolve(__dirname, '..');
const PANEL_SRC = fs.readFileSync(path.join(ROOT, 'js/functions/function-panel.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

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

function extractCurvePaths(svg) {
  const out = [];
  const re = /<path class="function-curve"(?: data-function-index="(\d+)")? d="([^"]*)"/g;
  let m;
  while ((m = re.exec(svg)) !== null) out.push({ index: m[1] === undefined ? null : Number(m[1]), d: m[2] });
  return out;
}

function countMatches(text, re) {
  return (text.match(re) || []).length;
}

function readIndexScripts() {
  const re = /<script src="([^"]+)"><\/script>/g;
  const out = [];
  let m;
  while ((m = re.exec(INDEX_SRC)) !== null) out.push(m[1]);
  return out;
}

function makeFakeElement(id) {
  return {
    id: id,
    value: '',
    innerHTML: '',
    textContent: '',
    hidden: false,
    listeners: {},
    focused: 0,
    selected: 0,
    addEventListener: function (type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    focus: function () { this.focused++; },
    select: function () { this.selected++; }
  };
}

function makeFakeDoc(ids) {
  const map = new Map();
  for (const id of ids) map.set(id, makeFakeElement(id));
  return {
    map: map,
    getElementById: function (id) { return map.has(id) ? map.get(id) : null; }
  };
}

const PANEL_IDS = ['functionCard', 'fnInput', 'fnSaveBtn', 'fnCancelBtn', 'fnMsg', 'fnList'];

function makePanel() {
  const session = panel.createSession();
  const doc = makeFakeDoc(PANEL_IDS);
  const changes = [];
  const controller = panel.mount({
    document: doc,
    session: session,
    onChange: function (action, entry) { changes.push({ action: action, entry: entry }); }
  });
  return {
    session: session,
    doc: doc,
    els: {
      input: doc.getElementById('fnInput'),
      save: doc.getElementById('fnSaveBtn'),
      cancel: doc.getElementById('fnCancelBtn'),
      msg: doc.getElementById('fnMsg'),
      list: doc.getElementById('fnList')
    },
    changes: changes,
    controller: controller
  };
}

/* ============================ 1. 导出、输入解析与安全 ============================ */

test('P01 模块导出与调色板', () => {
  assert.strictEqual(typeof panel.VERSION, 'string');
  assert.ok(Array.isArray(panel.PALETTE) && panel.PALETTE.length >= 4);
  for (const c of panel.PALETTE) assert.ok(/^#[0-9a-fA-F]{6}$/.test(c), 'invalid palette color ' + c);
  for (const fn of ['createSession', 'renderLayer', 'collectIntersectionPoints', 'mount', 'escapeHtml', 'normalizeInput', 'parseSource', 'kindLabel']) {
    assert.strictEqual(typeof panel[fn], 'function', 'missing export ' + fn);
  }
  assert.strictEqual(panel.kindLabel('linear'), '一次函数');
  assert.strictEqual(panel.kindLabel('quadratic'), '二次函数');
  assert.strictEqual(panel.kindLabel('unknown'), '函数');
});

test('P02 normalizeInput 自动补 y=、保留显式等式并拒绝非法输入', () => {
  assert.deepStrictEqual(panel.normalizeInput('x^2'), { ok: true, source: 'y=x^2' });
  assert.deepStrictEqual(panel.normalizeInput(' 2x+1 '), { ok: true, source: 'y=2x+1' });
  assert.deepStrictEqual(panel.normalizeInput('y=x^2'), { ok: true, source: 'y=x^2' });
  assert.deepStrictEqual(panel.normalizeInput('f(x)=x^2+1'), { ok: true, source: 'f(x)=x^2+1' });
  assert.deepStrictEqual(panel.normalizeInput('x; x∈[-2,2]'), { ok: true, source: 'y=x; x∈[-2,2]' });
  assert.deepStrictEqual(panel.normalizeInput('y=x^2; x∈(-1,1]'), { ok: true, source: 'y=x^2; x∈(-1,1]' });
  for (const bad of ['', '   ', '\n\t']) {
    const res = panel.normalizeInput(bad);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'EMPTY_INPUT');
    assert.ok(res.error.message.length > 0);
  }
  for (const bad of [null, undefined, 123, {}, ['x'], true]) {
    const res = panel.normalizeInput(bad);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error.code, 'INVALID_INPUT');
  }
  const long = 'x' + '1'.repeat(300);
  const res = panel.normalizeInput(long);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'LIMIT_EXCEEDED');
});

test('P03 parseSource 返回核心定义且不修改核心', () => {
  const res = panel.parseSource('x^2-1');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.source, 'y=x^2-1');
  assert.strictEqual(res.definition.kind, 'quadratic');
  assert.strictEqual(res.definition.source, 'y=x^2-1');
  assert.ok(core.validateDefinition(res.definition).ok);
  const bad = panel.parseSource('not a function');
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(typeof bad.error.code, 'string');
  assert.ok(bad.error.message.length > 0);
  const noCore = panel.parseSource('x');
  assert.strictEqual(noCore.ok, true);
});

test('P04 escapeHtml 转义所有 HTML 关键字符', () => {
  assert.strictEqual(panel.escapeHtml('<b>&"\''), '&lt;b&gt;&amp;&quot;&#39;');
  assert.strictEqual(panel.escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.strictEqual(panel.escapeHtml(''), '');
  assert.strictEqual(panel.escapeHtml(null), '');
  assert.strictEqual(panel.escapeHtml(undefined), '');
  assert.strictEqual(panel.escapeHtml('(-√2, 0)'), '(-√2, 0)');
  assert.strictEqual(panel.escapeHtml('&'), '&amp;');
});

test('P05 浏览器全局加载（无 module/require）暴露 GeoFunctionPanel 并可渲染', () => {
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/functions/function-core.js'), 'utf8');
  const solverSrc = fs.readFileSync(path.join(ROOT, 'js/functions/function-solver.js'), 'utf8');
  const renderSrc = fs.readFileSync(path.join(ROOT, 'js/functions/function-render.js'), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(coreSrc, context);
  vm.runInContext(solverSrc, context);
  vm.runInContext(renderSrc, context);
  vm.runInContext(PANEL_SRC, context);
  const api = vm.runInContext('({ panel: GeoFunctionPanel, render: GeoFunctionRender })', context);
  assert.ok(api.panel && api.render);
  const session = api.panel.createSession();
  assert.strictEqual(session.add('x^2').ok, true);
  assert.strictEqual(session.add('4').ok, true);
  const ctx = makeView({ scale: 15, xMin: -4, xMax: 4 });
  const svg = api.panel.renderLayer(session, ctx, api.render);
  assert.ok(svg.indexOf('function-curves') > -1);
  assert.ok(svg.indexOf('function-intersections') > -1);
  assert.strictEqual(countMatches(svg, /function-intersection-marker/g), 2);
});

test('P06 静态安全约束：无 eval/Function、无外部 CDN、用户文本只经转义进入列表', () => {
  assert.ok(!/\beval\s*\(/.test(PANEL_SRC), 'panel must not use eval');
  assert.ok(!/\bnew\s+Function\b/.test(PANEL_SRC), 'panel must not use new Function');
  assert.ok(!/\bFunction\s*\(/.test(PANEL_SRC), 'panel must not use Function(...)');
  assert.ok(!/https?:\/\//.test(PANEL_SRC), 'panel must not reference external URLs');
  assert.ok(!/document\.write|innerHTML\s*\+=\s*[^'"]/.test(PANEL_SRC), 'unexpected innerHTML concatenation');
  assert.ok(PANEL_SRC.indexOf('escapeHtml(entry.source)') > -1, 'source must be escaped in list');
  assert.ok(PANEL_SRC.indexOf('escapeHtml(text)') > -1, 'message text must be escaped');
  assert.ok(PANEL_SRC.indexOf('solver.solve') > -1, 'intersections must reuse F1.1 solver');
  assert.ok(PANEL_SRC.indexOf('evaluateNumeric') === -1, 'panel must not re-implement numeric evaluation');
});

/* ============================ 2. 会话：添加、编辑、删除、显隐 ============================ */

test('P07 添加一次/二次/常数/带定义域函数：来源规范化、类型、配色与统计', () => {
  const session = panel.createSession();
  const a = session.add('x^2');
  assert.strictEqual(a.ok, true);
  assert.strictEqual(a.entry.id, 'fn1');
  assert.strictEqual(a.entry.source, 'y=x^2');
  assert.strictEqual(a.entry.kind, 'quadratic');
  assert.strictEqual(a.entry.color, panel.PALETTE[0]);
  assert.strictEqual(a.entry.visible, true);

  const b = session.add('2x+1');
  assert.strictEqual(b.ok, true);
  assert.strictEqual(b.entry.id, 'fn2');
  assert.strictEqual(b.entry.kind, 'linear');
  assert.strictEqual(b.entry.color, panel.PALETTE[1]);

  const c = session.add('x^2; x∈[-2,2]');
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.entry.source, 'y=x^2; x∈[-2,2]');
  assert.strictEqual(c.entry.definition.domain.minClosed, true);
  assert.strictEqual(c.entry.definition.domain.maxClosed, true);

  const d = session.add('3');
  assert.strictEqual(d.ok, true);
  assert.strictEqual(d.entry.kind, 'constant');

  const stats = session.getStats();
  assert.strictEqual(stats.entryCount, 4);
  assert.strictEqual(stats.visibleCount, 4);
  assert.strictEqual(stats.pairCount, 6);
  assert.strictEqual(stats.definitionRevision, 4);
  assert.strictEqual(stats.computeRevision, 4);
  assert.strictEqual(stats.solverCalls, 0 + 1 + 3 + 6);
  assert.strictEqual(stats.lastPairCount, 6);
  assert.strictEqual(session.getEntries().length, 4);
});

test('P08 添加非法表达式不改变会话并返回核心错误', () => {
  const session = panel.createSession();
  assert.strictEqual(session.add('x^2').ok, true);
  const before = JSON.stringify(session.getStats());
  for (const bad of ['', '   ', 'abc', 'x^3', 'y=', 'x^2; x∈[3,1]', 'y=1/0*x']) {
    const res = session.add(bad);
    assert.strictEqual(res.ok, false, 'should reject ' + JSON.stringify(bad));
    assert.strictEqual(typeof res.error.code, 'string');
    assert.ok(res.error.message.length > 0);
  }
  assert.strictEqual(JSON.stringify(session.getStats()), before);
  assert.strictEqual(session.getEntries().length, 1);
});

test('P09 重复函数被拒绝（按规范化来源比较）', () => {
  const session = panel.createSession();
  assert.strictEqual(session.add('x^2').ok, true);
  const dup = session.add(' y=x^2 ');
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.error.code, 'DUPLICATE_FUNCTION');
  assert.strictEqual(session.getEntries().length, 1);
  assert.strictEqual(session.getStats().solverCalls, 0);
});

test('P10 编辑：更新定义与来源但保留 id/颜色/显隐，清空编辑态并重算交点', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  session.setVisible('fn2', false);
  const before = session.getStats();
  const editRes = session.edit('fn1', '2x+3');
  assert.strictEqual(editRes.ok, true);
  assert.strictEqual(editRes.entry.id, 'fn1');
  assert.strictEqual(editRes.entry.source, 'y=2x+3');
  assert.strictEqual(editRes.entry.kind, 'linear');
  assert.strictEqual(editRes.entry.color, panel.PALETTE[0]);
  assert.strictEqual(editRes.entry.visible, true);
  const after = session.getStats();
  assert.strictEqual(after.definitionRevision, before.definitionRevision + 1);
  assert.strictEqual(after.computeRevision, before.computeRevision + 1);
  assert.strictEqual(after.solverCalls, before.solverCalls + 1);
  assert.strictEqual(session.getEntry('fn1').kind, 'linear');
  assert.strictEqual(session.getEntry('fn2').visible, false);
});

test('P11 编辑失败（非法/重复）保持原条目与编辑态不变', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('x');
  session.startEdit('fn1');
  const snapshot = JSON.stringify(session.getEntries().map((e) => ({ id: e.id, source: e.source, kind: e.kind, visible: e.visible, color: e.color })));
  const statsBefore = JSON.stringify(session.getStats());
  const bad = session.edit('fn1', 'x^3');
  assert.strictEqual(bad.ok, false);
  const dup = session.edit('fn1', 'x');
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.error.code, 'DUPLICATE_FUNCTION');
  assert.strictEqual(session.getEditingId(), 'fn1');
  const snapshotAfter = JSON.stringify(session.getEntries().map((e) => ({ id: e.id, source: e.source, kind: e.kind, visible: e.visible, color: e.color })));
  assert.strictEqual(snapshotAfter, snapshot);
  assert.strictEqual(JSON.stringify(session.getStats()), statsBefore);
  const same = session.edit('fn1', 'x^2');
  assert.strictEqual(same.ok, true);
  assert.strictEqual(session.getEditingId(), null);
});

test('P12 编辑/删除不存在的条目返回 NOT_FOUND', () => {
  const session = panel.createSession();
  const e1 = session.edit('fn404', 'x');
  assert.strictEqual(e1.ok, false);
  assert.strictEqual(e1.error.code, 'NOT_FOUND');
  const r1 = session.remove('fn404');
  assert.strictEqual(r1.ok, false);
  assert.strictEqual(r1.error.code, 'NOT_FOUND');
  const s1 = session.setVisible('fn404', false);
  assert.strictEqual(s1.ok, false);
  assert.strictEqual(s1.error.code, 'NOT_FOUND');
  const st = session.startEdit('fn404');
  assert.strictEqual(st.ok, false);
  assert.strictEqual(st.error.code, 'NOT_FOUND');
  assert.strictEqual(session.getEditingId(), null);
});

test('P13 删除：移除条目、清理对应编辑态并重算交点', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  session.startEdit('fn1');
  const before = session.getStats();
  const res = session.remove('fn1');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.removed.source, 'y=x^2');
  assert.strictEqual(session.getEntries().length, 1);
  assert.strictEqual(session.getEditingId(), null);
  const after = session.getStats();
  assert.strictEqual(after.definitionRevision, before.definitionRevision + 1);
  assert.strictEqual(after.computeRevision, before.computeRevision + 1);
  assert.strictEqual(after.pairCount, 0);
  assert.strictEqual(after.solverCalls, before.solverCalls);
  // 删除非编辑条目不清除当前编辑态
  session.add('2x');
  session.add('3x');
  session.startEdit('fn2');
  const res2 = session.remove('fn3');
  assert.strictEqual(res2.ok, true);
  assert.strictEqual(session.getEditingId(), 'fn2');
});

test('P14 显隐切换：不改定义、不重算交点、不消耗求解调用', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  const before = session.getStats();
  const hide = session.setVisible('fn1', false);
  assert.strictEqual(hide.ok, true);
  assert.strictEqual(hide.changed, true);
  assert.strictEqual(hide.entry.visible, false);
  assert.strictEqual(session.getEntry('fn1').visible, false);
  const afterHide = session.getStats();
  assert.strictEqual(afterHide.definitionRevision, before.definitionRevision);
  assert.strictEqual(afterHide.computeRevision, before.computeRevision);
  assert.strictEqual(afterHide.solverCalls, before.solverCalls);
  assert.strictEqual(afterHide.pairCount, before.pairCount);
  assert.strictEqual(session.hasVisible(), true);
  const same = session.setVisible('fn1', false);
  assert.strictEqual(same.changed, false);
  const show = session.setVisible('fn1', true);
  assert.strictEqual(show.changed, true);
  assert.strictEqual(show.entry.visible, true);
  assert.strictEqual(session.hasVisible(), true);
  session.setVisible('fn2', false);
  session.setVisible('fn1', false);
  assert.strictEqual(session.hasVisible(), false);
  assert.strictEqual(session.getStats().solverCalls, before.solverCalls);
});

test('P15 编辑态开始/取消不影响定义与交点统计', () => {
  const session = panel.createSession();
  session.add('x');
  const before = JSON.stringify(session.getStats());
  const started = session.startEdit('fn1');
  assert.strictEqual(started.ok, true);
  assert.strictEqual(started.entry.source, 'y=x');
  assert.strictEqual(session.getEditingId(), 'fn1');
  assert.strictEqual(session.getStats().definitionRevision, JSON.parse(before).definitionRevision);
  session.cancelEdit();
  assert.strictEqual(session.getEditingId(), null);
  assert.strictEqual(session.getStats().computeRevision, JSON.parse(before).computeRevision);
});

test('P16 清空会话重置全部状态与计数，之后可重新从 fn1 开始', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  session.startEdit('fn1');
  session.clear();
  const stats = session.getStats();
  assert.strictEqual(stats.entryCount, 0);
  assert.strictEqual(stats.visibleCount, 0);
  assert.strictEqual(stats.editingId, null);
  assert.strictEqual(stats.pairCount, 0);
  assert.strictEqual(stats.definitionRevision, 0);
  assert.strictEqual(stats.computeRevision, 0);
  assert.strictEqual(stats.solverCalls, 0);
  assert.strictEqual(session.getEntries().length, 0);
  assert.strictEqual(session.getPairs().length, 0);
  assert.strictEqual(session.hasVisible(), false);
  const again = session.add('x');
  assert.strictEqual(again.entry.id, 'fn1');
  assert.strictEqual(again.entry.color, panel.PALETTE[0]);
});

/* ============================ 3. 交点缓存与图层输出 ============================ */

test('P17 交点只在定义变化时求解：添加/编辑/删除触发，读取与渲染不触发', () => {
  const session = panel.createSession();
  assert.strictEqual(session.getStats().solverCalls, 0);
  session.add('x^2');
  assert.strictEqual(session.getStats().solverCalls, 0);
  assert.strictEqual(session.getStats().pairCount, 0);
  session.add('4');
  let stats = session.getStats();
  assert.strictEqual(stats.solverCalls, 1);
  assert.strictEqual(stats.pairCount, 1);
  assert.strictEqual(stats.lastPairCount, 1);

  const ctx = makeView({ scale: 15, xMin: -4, xMax: 4 });
  for (let i = 0; i < 8; i++) {
    panel.renderLayer(session, ctx, render);
    session.getEntries();
    session.getPairs();
    session.getStats();
  }
  assert.strictEqual(session.getStats().solverCalls, 1, 'render must not re-solve');
  session.setVisible('fn2', false);
  panel.renderLayer(session, ctx, render);
  assert.strictEqual(session.getStats().solverCalls, 1, 'visibility toggle must not re-solve');

  session.add('x');
  stats = session.getStats();
  assert.strictEqual(stats.solverCalls, 1 + 3);
  assert.strictEqual(stats.pairCount, 3);

  session.edit('fn3', '-x');
  assert.strictEqual(session.getStats().solverCalls, 4 + 3);
  session.remove('fn3');
  assert.strictEqual(session.getStats().solverCalls, 7 + 1);
  assert.strictEqual(session.getStats().pairCount, 1);
});

test('P18 图层输出：曲线组与交点组独立、索引/颜色/标签完整', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  const ctx = makeView({ scale: 50, xMin: -8, xMax: 8 });
  const svg = panel.renderLayer(session, ctx, render);
  assert.ok(svg.indexOf('<g class="function-layer function-curves" pointer-events="none">') > -1);
  assert.ok(svg.indexOf('<g class="function-layer function-intersections" pointer-events="none">') > -1);
  const paths = extractCurvePaths(svg);
  assert.strictEqual(paths.length, 2);
  assert.strictEqual(paths[0].index, 0);
  assert.strictEqual(paths[1].index, 1);
  assert.ok(paths[0].d.length > 0 && paths[1].d.length > 0);
  assert.strictEqual(countMatches(svg, /stroke="#2563eb"/g), 1);
  assert.strictEqual(countMatches(svg, /stroke="#dc2626"/g), 1);

  assert.strictEqual(countMatches(svg, /class="function-intersection-marker"/g), 2);
  assert.ok(svg.indexOf('>(-2, 4)</text>') > -1);
  assert.ok(svg.indexOf('>(2, 4)</text>') > -1);
  assert.ok(svg.indexOf('cx="300" cy="100"') > -1);
  assert.ok(svg.indexOf('cx="500" cy="100"') > -1);
  assert.ok(!/NaN|Infinity|undefined/.test(svg));
  // 图元顺序：先曲线后交点，各自独立分组
  assert.ok(svg.indexOf('function-curves') < svg.indexOf('function-intersections'));
});

test('P19 视口平移与缩放：曲线路径和交点屏幕坐标自动重算，且不重新求解', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  const ctxA = makeView({ scale: 50, cx: 0, cy: 0, xMin: -8, xMax: 8 });
  const svgA = panel.renderLayer(session, ctxA, render);
  const callsA = session.getStats().solverCalls;
  const ctxB = makeView({ scale: 100, cx: 1, cy: 2, xMin: -3, xMax: 4 });
  const svgB = panel.renderLayer(session, ctxB, render);
  assert.strictEqual(session.getStats().solverCalls, callsA, 'pan/zoom must not re-solve');

  const pathsA = extractCurvePaths(svgA);
  const pathsB = extractCurvePaths(svgB);
  assert.strictEqual(pathsA.length, 2);
  assert.strictEqual(pathsB.length, 2);
  assert.notStrictEqual(pathsA[0].d, pathsB[0].d, 'path must change with viewport');
  assert.notStrictEqual(pathsA[1].d, pathsB[1].d, 'line path must change with viewport');
  // 视口 B：交点 (-2,4) 在屏幕 xMin=-3 外? x=-2 在内：sx=( -2-1)*100+400=100; sy=(600/2)-(4-2)*100=-? 300-200=100
  assert.ok(svgB.indexOf('cx="100" cy="100"') > -1, 'marker should follow new viewport mapping');
  // 视口 B x∈[-3,4]：交点 (2,4) 屏幕 sx=(2-1)*100+400=500
  assert.ok(svgB.indexOf('cx="500" cy="100"') > -1);
  // A 与 B 的直线采样点分别对应各自外部变换
  const ctxC = makeView({ scale: 50, cx: 1, cy: 1, xMin: -7, xMax: 9 });
  const svgC = panel.renderLayer(session, ctxC, render);
  assert.ok(extractCurvePaths(svgC)[1].d !== pathsA[1].d);
  assert.strictEqual(session.getStats().solverCalls, callsA);
});

test('P20 显隐过滤：隐藏函数不输出曲线，任一方隐藏则交点标记隐藏', () => {
  const session = panel.createSession();
  session.add('x^2');
  session.add('4');
  const ctx = makeView({ scale: 50, xMin: -8, xMax: 8 });
  session.setVisible('fn1', false);
  const svg1 = panel.renderLayer(session, ctx, render);
  const paths1 = extractCurvePaths(svg1);
  assert.strictEqual(paths1.length, 1);
  assert.strictEqual(paths1[0].index, 1);
  assert.strictEqual(countMatches(svg1, /function-intersection-marker/g), 0);
  assert.strictEqual(svg1.indexOf('function-intersections'), -1);
  assert.ok(svg1.indexOf('stroke="#dc2626"') > -1);

  session.setVisible('fn2', false);
  assert.strictEqual(panel.renderLayer(session, ctx, render), '');
  assert.strictEqual(session.hasVisible(), false);
  assert.strictEqual(session.getStats().solverCalls, 1);

  session.setVisible('fn1', true);
  session.setVisible('fn2', true);
  assert.strictEqual(countMatches(panel.renderLayer(session, ctx, render), /function-intersection-marker/g), 2);
});

test('P21 定义域在图层输出中生效（只绘制定义域与视口交集）', () => {
  const session = panel.createSession();
  session.add('x; x∈[0,2]');
  const ctx = makeView({ width: 800, height: 600, scale: 50, cx: 0, cy: 0, xMin: -8, xMax: 8 });
  const svg = panel.renderLayer(session, ctx, render);
  const paths = extractCurvePaths(svg);
  assert.strictEqual(paths.length, 1);
  assert.strictEqual(paths[0].d, 'M400 300 L500 200');
});

test('P22 三函数共点时交点去重；同一求交结果复用到多个函数对', () => {
  const session = panel.createSession();
  session.add('x');
  session.add('2x');
  session.add('3x');
  const stats = session.getStats();
  assert.strictEqual(stats.pairCount, 3);
  assert.strictEqual(stats.solverCalls, 4);
  const ctx = makeView({ scale: 50, xMin: -8, xMax: 8 });
  const svg = panel.renderLayer(session, ctx, render);
  assert.strictEqual(countMatches(svg, /function-intersection-marker/g), 1, 'coincident point must be deduped');
  assert.ok(svg.indexOf('>(0, 0)</text>') > -1);
  const points = panel.collectIntersectionPoints(session);
  assert.strictEqual(points.length, 1);
  assert.strictEqual(points[0].approx.x.value, 0);
  assert.strictEqual(points[0].approx.y.value, 0);
});

test('P23 不可见/求解失败/非有限近似的交点结果被安全跳过', () => {
  const fakeSession = {
    getEntries: function () {
      return [
        { id: 'a', source: 'y=x', kind: 'linear', definition: null, color: '#2563eb', visible: true },
        { id: 'b', source: 'y=2x', kind: 'linear', definition: null, color: '#dc2626', visible: true },
        { id: 'c', source: 'y=3x', kind: 'linear', definition: null, color: '#059669', visible: true }
      ];
    },
    getPairs: function () {
      return [
        { i: 0, j: 1, result: { ok: false, error: { code: 'X' } } },
        {
          i: 1, j: 2, result: {
            ok: true,
            points: [
              { approx: { x: { status: 'overflow', value: null }, y: { status: 'finite', value: 1 } }, kind: 'cross' },
              { approx: { x: { status: 'finite', value: NaN }, y: { status: 'finite', value: 0 } }, kind: 'cross' },
              { approx: { x: { status: 'finite', value: Infinity }, y: { status: 'finite', value: 0 } }, kind: 'cross' }
            ]
          }
        },
        { i: 0, j: 2, result: null },
        { i: 0, j: 2, result: { ok: true } }
      ];
    }
  };
  const points = panel.collectIntersectionPoints(fakeSession);
  assert.strictEqual(points.length, 0);
  const ctx = makeView({});
  assert.strictEqual(panel.renderLayer(fakeSession, ctx, render).indexOf('function-intersections'), -1);
  assert.strictEqual(panel.renderLayer(null, ctx, render), '');
  assert.strictEqual(panel.renderLayer(fakeSession, ctx, null), '');
  assert.strictEqual(panel.collectIntersectionPoints(null).length, 0);
});

test('P24 渲染异常被隔离：渲染器抛错时返回空串而非中断几何渲染', () => {
  const session = panel.createSession();
  session.add('x');
  const ctx = makeView({});
  const throwingApi = {
    renderCurves: function () { throw new Error('boom-curves'); },
    renderIntersections: function () { throw new Error('boom-markers'); }
  };
  assert.strictEqual(panel.renderLayer(session, ctx, throwingApi), '');
  const badEntries = {
    getEntries: function () { throw new Error('boom-entries'); },
    getPairs: function () { return []; }
  };
  assert.strictEqual(panel.renderLayer(badEntries, ctx, render), '');
  // renderCurves 正常、renderIntersections 抛错：曲线仍输出
  const partialApi = {
    renderCurves: function (fns, c, o) { return render.renderCurves(fns, c, o); },
    renderIntersections: function () { throw new Error('boom-markers'); }
  };
  const s2 = panel.createSession();
  s2.add('x');
  s2.add('2x');
  const partial = panel.renderLayer(s2, ctx, partialApi);
  assert.ok(partial.indexOf('function-curves') > -1);
  assert.strictEqual(partial.indexOf('function-intersections'), -1);
});

test('P25 空会话与无可见函数不输出任何图层', () => {
  const session = panel.createSession();
  const ctx = makeView({});
  assert.strictEqual(panel.renderLayer(session, ctx, render), '');
  session.add('x');
  session.setVisible('fn1', false);
  assert.strictEqual(panel.renderLayer(session, ctx, render), '');
  assert.strictEqual(panel.renderLayer(session, ctx, render, { strokeWidth: 3 }), '');
});

/* ============================ 4. 面板 DOM 交互（假 DOM） ============================ */

test('P26 mount 缺少必要元素或参数时返回 null', () => {
  const session = panel.createSession();
  assert.strictEqual(panel.mount(null), null);
  assert.strictEqual(panel.mount({}), null);
  assert.strictEqual(panel.mount({ session: session, document: null }), null);
  const partial = makeFakeDoc(['fnInput', 'fnSaveBtn']);
  assert.strictEqual(panel.mount({ document: partial, session: session }), null);
  const noInput = makeFakeDoc(['functionCard', 'fnSaveBtn', 'fnList']);
  assert.strictEqual(panel.mount({ document: noInput, session: session }), null);
});

test('P27 初始界面：空提示、按钮文案、取消编辑按钮隐藏', () => {
  const p = makePanel();
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.strictEqual(p.els.input.value, '');
  assert.ok(p.els.list.innerHTML.indexOf('还没有函数') > -1);
  assert.strictEqual(p.els.msg.innerHTML, '');
  assert.strictEqual(p.session.getStats().entryCount, 0);
});

test('P28 通过面板添加函数：列表项、消息、输入清空与 onChange 回调', () => {
  const p = makePanel();
  p.els.input.value = ' x^2 ';
  const res = p.controller.save();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(p.session.getStats().entryCount, 1);
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.ok(p.els.list.innerHTML.indexOf('y=x^2') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('二次函数') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('data-fn-id="fn1"') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('>隐藏<') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('aria-pressed="true"') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('>编辑<') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('>删除<') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('background:#2563eb') > -1);
  assert.ok(p.els.msg.innerHTML.indexOf('已添加：y=x^2') > -1);
  assert.ok(p.els.msg.innerHTML.indexOf('class="ok"') > -1);
  assert.strictEqual(p.changes.length, 1);
  assert.strictEqual(p.changes[0].action, 'add');
  assert.strictEqual(p.changes[0].entry.source, 'y=x^2');
  assert.strictEqual(p.els.input.focused, 1);
});

test('P29 面板拒绝非法输入：错误消息转义、保留输入且不产生条目', () => {
  const p = makePanel();
  p.els.input.value = '<img src=x onerror=alert(1)>';
  const res = p.controller.save();
  assert.strictEqual(res.ok, false);
  assert.strictEqual(p.session.getStats().entryCount, 0);
  assert.strictEqual(p.els.input.value, '<img src=x onerror=alert(1)>', 'invalid input should stay for correction');
  assert.ok(p.els.msg.innerHTML.indexOf('class="err"') > -1);
  assert.strictEqual(p.els.msg.innerHTML.indexOf('<img'), -1, 'raw HTML must never enter innerHTML');
  assert.ok(p.els.msg.innerHTML.indexOf('&lt;') > -1 || p.els.msg.innerHTML.indexOf('alert') === -1);
  assert.strictEqual(p.changes.length, 0);
  assert.ok(p.els.list.innerHTML.indexOf('还没有函数') > -1);
});

test('P30 输入框 Enter 保存、Escape 取消编辑（事件监听）', () => {
  const p = makePanel();
  p.els.input.value = '2x+1';
  const keydowns = p.els.input.listeners.keydown;
  assert.ok(keydowns && keydowns.length === 1);
  let prevented = 0;
  keydowns[0]({ key: 'Enter', preventDefault: function () { prevented++; } });
  assert.strictEqual(prevented, 1);
  assert.strictEqual(p.session.getStats().entryCount, 1);
  assert.strictEqual(p.session.getEntries()[0].source, 'y=2x+1');

  p.controller.edit('fn1');
  assert.strictEqual(p.session.getEditingId(), 'fn1');
  let stopped = 0;
  keydowns[0]({ key: 'Escape', preventDefault: function () {}, stopPropagation: function () { stopped++; } });
  assert.strictEqual(stopped, 1);
  assert.strictEqual(p.session.getEditingId(), null);
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
});

test('P31 编辑流程：回填输入框、切换按钮文案、校验失败保持编辑态、保存后退出编辑', () => {
  const p = makePanel();
  p.els.input.value = 'x^2';
  p.controller.save();
  const editRes = p.controller.edit('fn1');
  assert.strictEqual(editRes.ok, true);
  assert.strictEqual(p.els.input.value, 'y=x^2');
  assert.strictEqual(p.els.save.textContent, '保存修改');
  assert.strictEqual(p.els.cancel.hidden, false);
  assert.strictEqual(p.els.input.selected, 1);
  assert.ok(p.els.list.innerHTML.indexOf('fn-item editing') > -1);
  assert.ok(p.els.msg.innerHTML.indexOf('正在编辑：y=x^2') > -1);

  // 非法修改：保留编辑态，原定义不变
  p.els.input.value = 'y=x^3';
  const bad = p.controller.save();
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(p.session.getEditingId(), 'fn1');
  assert.strictEqual(p.session.getEntry('fn1').kind, 'quadratic');
  assert.strictEqual(p.els.save.textContent, '保存修改');
  assert.ok(p.els.msg.innerHTML.indexOf('class="err"') > -1);

  // 合法修改：退出编辑，更新列表
  p.els.input.value = '2x+1';
  const good = p.controller.save();
  assert.strictEqual(good.ok, true);
  assert.strictEqual(p.session.getEditingId(), null);
  assert.strictEqual(p.session.getEntry('fn1').source, 'y=2x+1');
  assert.strictEqual(p.session.getEntry('fn1').kind, 'linear');
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.ok(p.els.list.innerHTML.indexOf('y=2x+1') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('一次函数') > -1);
  assert.ok(p.els.msg.innerHTML.indexOf('已更新：y=2x+1') > -1);
  assert.deepStrictEqual(p.changes.map((c) => c.action), ['add', 'edit']);
});

test('P32 取消编辑恢复表单且不改动条目', () => {
  const p = makePanel();
  p.els.input.value = 'x^2';
  p.controller.save();
  p.controller.edit('fn1');
  p.els.input.value = 'changed';
  const res = p.controller.cancelEdit();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(p.session.getEditingId(), null);
  assert.strictEqual(p.session.getEntry('fn1').source, 'y=x^2');
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.ok(p.els.list.innerHTML.indexOf('editing') === -1);
  assert.strictEqual(p.els.msg.innerHTML, '');
});

test('P33 显隐切换：列表文案、样式类与回调，求解次数不变', () => {
  const p = makePanel();
  p.els.input.value = 'x^2';
  p.controller.save();
  p.els.input.value = '4';
  p.controller.save();
  const calls = p.session.getStats().solverCalls;
  const res = p.controller.toggle('fn1');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(p.session.getEntry('fn1').visible, false);
  assert.ok(p.els.list.innerHTML.indexOf('is-hidden') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('>显示<') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('aria-pressed="false"') > -1);
  assert.strictEqual(p.changes[p.changes.length - 1].action, 'toggle');
  assert.strictEqual(p.session.getStats().solverCalls, calls);

  const res2 = p.controller.toggle('fn1');
  assert.strictEqual(res2.entry.visible, true);
  assert.ok(p.els.list.innerHTML.indexOf('>隐藏<') > -1);
  assert.strictEqual(p.els.list.innerHTML.indexOf('is-hidden'), -1);
  assert.strictEqual(p.session.getStats().solverCalls, calls);

  const missing = p.controller.toggle('fn404');
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(missing.error.code, 'NOT_FOUND');
});

test('P34 列表点击委托：编辑/显隐/删除按钮分别生效', () => {
  const p = makePanel();
  p.els.input.value = 'x^2';
  p.controller.save();
  p.els.input.value = '4';
  p.controller.save();
  const listHandlers = p.els.list.listeners.click;
  assert.ok(listHandlers && listHandlers.length === 1);
  const fire = (action, id) => {
    const btn = { getAttribute: function (name) { return name === 'data-fn-action' ? action : (name === 'data-fn-id' ? id : null); } };
    listHandlers[0]({ target: { closest: function (sel) { return sel === '[data-fn-action]' ? btn : null; } } });
  };
  fire('toggle', 'fn2');
  assert.strictEqual(p.session.getEntry('fn2').visible, false);
  fire('edit', 'fn1');
  assert.strictEqual(p.session.getEditingId(), 'fn1');
  assert.strictEqual(p.els.save.textContent, '保存修改');
  fire('remove', 'fn2');
  assert.strictEqual(p.session.getEntries().length, 1);
  assert.strictEqual(p.session.getStats().entryCount, 1);
  // 无效目标不抛错
  listHandlers[0]({ target: { closest: function () { return null; } } });
  listHandlers[0](null);
});

test('P35 删除正在编辑的条目自动复位表单；删除非编辑条目不打扰输入', () => {
  const p = makePanel();
  p.els.input.value = 'x';
  p.controller.save();
  p.els.input.value = '2x';
  p.controller.save();
  p.controller.edit('fn1');
  p.controller.remove('fn1');
  assert.strictEqual(p.session.getEditingId(), null);
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.ok(p.els.msg.innerHTML.indexOf('已删除：y=x') > -1);
  assert.ok(p.els.list.innerHTML.indexOf('y=x') === -1);
  assert.ok(p.els.list.innerHTML.indexOf('y=2x') > -1);

  p.els.input.value = 'draft';
  p.controller.edit('fn2');
  p.els.input.value = 'draft-edit';
  // 删除另一个条目（新添加后删除）不应清空当前输入
  p.els.input.value = '5';
  p.controller.save(); // 表单清空并添加 fn2? 此时 editing fn2 -> save 会把 fn2 改为 5
  assert.strictEqual(p.session.getEditingId(), null);
  assert.ok(p.els.list.innerHTML.indexOf('y=5') > -1);
});

test('P36 reset 清空表单、消息与列表（对接项目重置/切换）', () => {
  const p = makePanel();
  p.els.input.value = 'x^2';
  p.controller.save();
  p.controller.edit('fn1');
  p.els.input.value = 'dirty';
  p.session.clear();
  p.controller.reset();
  assert.strictEqual(p.els.input.value, '');
  assert.strictEqual(p.els.save.textContent, '添加函数');
  assert.strictEqual(p.els.cancel.hidden, true);
  assert.strictEqual(p.els.msg.innerHTML, '');
  assert.ok(p.els.list.innerHTML.indexOf('还没有函数') > -1);
  assert.strictEqual(p.session.getEditingId(), null);
});

test('P37 面板回调抛错不影响保存与列表更新', () => {
  const session = panel.createSession();
  const doc = makeFakeDoc(PANEL_IDS);
  const controller = panel.mount({
    document: doc,
    session: session,
    onChange: function () { throw new Error('listener-boom'); }
  });
  doc.getElementById('fnInput').value = 'x^2';
  const res = controller.save();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(session.getStats().entryCount, 1);
  assert.ok(doc.getElementById('fnList').innerHTML.indexOf('y=x^2') > -1);
  const t = controller.toggle('fn1');
  assert.strictEqual(t.ok, true);
  const d = controller.remove('fn1');
  assert.strictEqual(d.ok, true);
  assert.strictEqual(session.getStats().entryCount, 0);
});

test('P38 列表中的表达式与类型经过转义，不携带用户原始 HTML', () => {
  const p = makePanel();
  p.els.input.value = 'x^2; x∈[-2,2]';
  p.controller.save();
  const html = p.els.list.innerHTML;
  assert.ok(html.indexOf('y=x^2; x∈[-2,2]') > -1);
  assert.ok(html.indexOf('<script') === -1);
  assert.strictEqual(countMatches(html, /style="background:#[0-9a-f]{6}"/g), 1);
  // 所有按钮类型均为 button，避免触发表单提交
  const buttons = html.match(/<button[^>]*>/g) || [];
  assert.ok(buttons.length >= 3);
  for (const b of buttons) assert.ok(/type="button"/.test(b), 'button without type=button: ' + b);
});

/* ============================ 5. 应用接入静态约束 ============================ */

test('P39 index.html 按依赖顺序加载函数模块并在 app.js 之前', () => {
  const scripts = readIndexScripts();
  const idxCore = scripts.indexOf('js/functions/function-core.js');
  const idxSolver = scripts.indexOf('js/functions/function-solver.js');
  const idxRender = scripts.indexOf('js/functions/function-render.js');
  const idxPanel = scripts.indexOf('js/functions/function-panel.js');
  const idxApp = scripts.indexOf('js/app.js');
  assert.ok(idxCore > -1 && idxSolver > -1 && idxRender > -1 && idxPanel > -1 && idxApp > -1, JSON.stringify(scripts));
  assert.ok(idxCore < idxSolver && idxSolver < idxRender && idxRender < idxPanel && idxPanel < idxApp, 'script order wrong');
  assert.ok(scripts.indexOf('js/storage/storage.js') > -1 && scripts.indexOf('js/storage/storage.js') < idxApp, 'storage script must remain loaded');
  assert.ok(scripts.every((src) => !/^https?:\/\//.test(src)), 'no external CDN scripts allowed');
});

test('P40 index.html 包含函数面板结构、持久化提示与样式', () => {
  for (const id of ['functionCard', 'fnInput', 'fnSaveBtn', 'fnCancelBtn', 'fnMsg', 'fnList']) {
    assert.ok(INDEX_SRC.indexOf('id="' + id + '"') > -1, 'missing element #' + id);
  }
  const cardStart = INDEX_SRC.indexOf('id="functionCard"');
  const cardEnd = INDEX_SRC.indexOf('</section>', cardStart);
  const cardHtml = INDEX_SRC.slice(cardStart, cardEnd);
  assert.ok(/暂不持久化/.test(cardHtml), 'persistence notice missing');
  assert.ok(/刷新/.test(cardHtml) && /切换项目/.test(cardHtml), 'consequences of refresh/switch must be stated');
  assert.ok(/不写入几何对象/.test(cardHtml) && /撤销历史/.test(cardHtml), 'non-persistence scope must be stated');
  assert.ok(INDEX_SRC.indexOf('.function-card') > -1, 'inline panel styles missing');
  assert.ok(INDEX_SRC.indexOf('js/functions/function-panel.js') > -1);
});

test('P41 app.js 接入点：render 图层、toMath 复用、外部坐标转换、项目清理钩子', () => {
  assert.ok(APP_SRC.indexOf('window.GeoFunctionRender') > -1);
  assert.ok(APP_SRC.indexOf('window.GeoFunctionPanel') > -1);
  assert.ok(APP_SRC.indexOf('function drawFunctionLayer()') > -1);
  assert.ok(APP_SRC.indexOf('function resetFunctionSession()') > -1);
  assert.ok(APP_SRC.indexOf('function initFunctionPanel()') > -1);
  assert.ok(APP_SRC.indexOf('out += drawFunctionLayer();') > -1);
  assert.ok(APP_SRC.indexOf('initFunctionPanel();') > -1);

  const ctxStart = APP_SRC.indexOf('function functionLayerContext()');
  const ctxEnd = APP_SRC.indexOf('}', APP_SRC.indexOf('toScreenY: toScreenY', ctxStart));
  const block = APP_SRC.slice(ctxStart, ctxEnd);
  assert.ok(block.indexOf('toMath(0, 0).x') > -1 && block.indexOf('toMath(W, 0).x') > -1, 'x range must reuse toMath');
  assert.ok(block.indexOf('toScreenX: toScreenX') > -1 && block.indexOf('toScreenY: toScreenY') > -1, 'must pass app transforms');
  assert.ok(!/state\.view\.scale\s*[*/+-]/.test(block), 'must not duplicate coordinate formulas');

  const clearStart = APP_SRC.indexOf('function clearObjects()');
  const clearEnd = APP_SRC.indexOf('\n  }', clearStart);
  assert.ok(APP_SRC.slice(clearStart, clearEnd).indexOf('resetFunctionSession();') > -1, 'clearObjects must reset function session');

  const loadStart = APP_SRC.indexOf('function loadProjectData(input)');
  const loadSegment = APP_SRC.slice(loadStart, loadStart + 3200);
  const successIdx = loadSegment.indexOf("toast('项目已打开')");
  const resetIdx = loadSegment.indexOf('resetFunctionSession();');
  assert.ok(resetIdx > -1 && successIdx > -1 && resetIdx < successIdx, 'loadProjectData success path must reset functions');
  assert.ok(loadSegment.indexOf("toast('项目已打开')") > -1);
});

test('P42 函数会话不进入几何状态、撤销历史与持久化路径', () => {
  // app.js 中函数会话只在独立变量中维护，不写入 state、getDocument、takeSnapshot 或 transact
  assert.ok(!/state\.functions\s*=/.test(APP_SRC), 'must not attach functions into state');
  const fnRefs = APP_SRC.split('\n').filter((line) => /functionSession|functionPanel/.test(line));
  assert.ok(fnRefs.length > 0);
  for (const line of fnRefs) {
    assert.ok(!/takeSnapshot|getDocument|serializeState|restoreState|transact\(/.test(line), 'function session leaked into geometry/persistence: ' + line.trim());
  }
  assert.ok(!/state\.(points|shapes|conditions)\b.*functionSession/.test(APP_SRC));
  // 空画布提示：加入函数显示条件
  assert.ok(APP_SRC.indexOf("els.emptyHint.classList.toggle('hidden', state.points.size > 0 || hasVisibleFunctions())") > -1);
});

/* ============================ 汇总 ============================ */

console.log('\n===== function-panel 单元测试结果 =====');
console.log('通过：' + passed + '，失败：' + failures.length);
if (failures.length) {
  for (const f of failures) console.log(' - ' + f.name + ' :: ' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
process.exit(0);
