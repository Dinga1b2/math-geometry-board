/* NL2Geometry F1.2 阶段2：独立函数面板与会话状态
 * - 函数条目、交点缓存只存在于本模块的临时会话中：不写入 GeometryDocument、不参与撤销历史与持久化。
 * - 仅复用 F1.1 核心解析/求解与 F1.2 阶段1 渲染器输出 SVG 字符串；自身不操作画布 SVG。
 * - 交点只在函数定义发生变化（添加/编辑/删除）时重新求解；显隐切换与普通视口重绘不触发求解。
 */
(function (root, factory) {
  let core = root.GeoFunctionCore || null;
  let solver = root.GeoFunctionSolver || null;
  let exactLib = root.GeoExact || null;
  if ((!core || !solver || !exactLib) && typeof require === 'function') {
    try { if (!core) core = require('./function-core.js'); } catch (err) { core = core || null; }
    try { if (!solver) solver = require('./function-solver.js'); } catch (err) { solver = solver || null; }
    try { if (!exactLib) exactLib = require('../app/exact-number.js'); } catch (err) { exactLib = exactLib || null; }
  }
  const api = factory(core, solver, exactLib);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoFunctionPanel = api;
})(typeof window !== 'undefined' ? window : globalThis, function (core, solver, exactLib) {
  'use strict';

  const VERSION = '1.0.0';
  const PALETTE = Object.freeze(['#2563eb', '#dc2626', '#059669', '#7c3aed', '#d97706', '#0891b2']);
  const KIND_LABEL = Object.freeze({ linear: '一次函数', quadratic: '二次函数', constant: '常数函数' });
  const MAX_SOURCE_LENGTH = core && core.LIMITS && core.LIMITS.INPUT_MAX_LENGTH ? core.LIMITS.INPUT_MAX_LENGTH : 256;
  const MAX_POINT_COORD = 1e9;
  const NEAR_POINT_PIXELS = 7;
  const DEFAULT_PREVIEW_SCALE = 70;
  const DISPLAY_DISCLAIMER = '精确值仅作为显示信息（exactX/exactY）；几何点按有限近似坐标存储，普通几何内核不保留精确代数坐标。';

  function formatNumber(value, digits) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const f = Math.pow(10, digits === undefined ? 4 : digits);
    const r = Math.round(value * f) / f;
    return String(Object.is(r, -0) ? 0 : r);
  }

  // 距离显示：极小值使用科学计数法，避免四舍五入成“0”
  function formatDistance(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
    if (value === 0) return '0';
    if (value < 0.0001) return value.toExponential(2);
    return formatNumber(value, 6);
  }

  function normalizePreviewScale(scale) {
    return typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_PREVIEW_SCALE;
  }

  function nearToleranceForScale(scale) {
    return NEAR_POINT_PIXELS / normalizePreviewScale(scale);
  }

  function isSafePointCoord(value) {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_POINT_COORD;
  }

  /* ============================ 安全转义与输入规范化 ============================ */

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function kindLabel(kind) {
    return KIND_LABEL[kind] || '函数';
  }

  function fail(code, message) {
    return { ok: false, error: { code: code, message: message } };
  }

  // 允许用户省略 y=：输入含等号时原样解析，否则自动补 y=；不改变定义域分号写法的语义
  function normalizeInput(raw) {
    if (typeof raw !== 'string') return fail('INVALID_INPUT', '请输入函数表达式');
    const trimmed = raw.trim();
    if (!trimmed) return fail('EMPTY_INPUT', '请输入函数表达式');
    if (trimmed.length > MAX_SOURCE_LENGTH) {
      return fail('LIMIT_EXCEEDED', '输入长度超过上限 ' + MAX_SOURCE_LENGTH + ' 字符');
    }
    const source = trimmed.indexOf('=') >= 0 ? trimmed : 'y=' + trimmed;
    return { ok: true, source: source };
  }

  function parseSource(raw) {
    const norm = normalizeInput(raw);
    if (!norm.ok) return norm;
    if (!core || typeof core.parseFunction !== 'function') {
      return fail('INTERNAL_INVARIANT', '函数核心模块未加载');
    }
    let parsed;
    try {
      parsed = core.parseFunction(norm.source);
    } catch (err) {
      return fail('INTERNAL_INVARIANT', '函数解析异常');
    }
    if (!parsed || !parsed.ok) {
      const e = parsed && parsed.error ? parsed.error : null;
      return fail(e && e.code ? e.code : 'INVALID_FUNCTION', e && e.message ? e.message : '函数表达式无效');
    }
    const def = parsed.definition;
    if (!def || (def.kind !== 'linear' && def.kind !== 'quadratic' && def.kind !== 'constant')) {
      return fail('UNSUPPORTED_FUNCTION', '仅支持一次函数或二次函数');
    }
    return { ok: true, source: norm.source, definition: def };
  }

  function cloneEntry(entry) {
    return {
      id: entry.id,
      source: entry.source,
      kind: entry.definition.kind,
      definition: entry.definition,
      color: entry.color,
      visible: entry.visible
    };
  }

  /* ============================ 临时函数会话（纯状态，无 DOM） ============================ */

  function createSession() {
    let seq = 1;
    let colorSeq = 0;
    let entries = [];
    let editingId = null;
    let pairs = [];
    let definitionRevision = 0;
    let computeRevision = 0;
    let solverCalls = 0;
    let lastPairCount = 0;
    let selectedKey = null;

    function indexOf(id) {
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].id === id) return i;
      }
      return -1;
    }

    function formatExactText(exactValue) {
      try {
        if (core && core.exact && typeof core.exact.format === 'function' && exactValue) {
          const text = core.exact.format(exactValue);
          if (typeof text === 'string' && text) return text;
        }
      } catch (err) { /* 仅显示信息，格式化失败回退为近似文本 */ }
      return null;
    }

    // 候选交点保留“函数对 + 结果内索引”来源；坐标严格取自 solver.toPointSpec 的有限近似值
    function buildCandidate(pairIndex, pair, pointIndex, point) {
      if (!point || !point.approx) return null;
      const ax = point.approx.x;
      const ay = point.approx.y;
      if (!ax || ax.status !== 'finite' || typeof ax.value !== 'number' || !Number.isFinite(ax.value)) return null;
      if (!ay || ay.status !== 'finite' || typeof ay.value !== 'number' || !Number.isFinite(ay.value)) return null;
      const entryA = entries[pair.i];
      const entryB = entries[pair.j];
      if (!entryA || !entryB) return null;
      let spec = null;
      let specError = null;
      if (solver && typeof solver.toPointSpec === 'function') {
        let out;
        try {
          out = solver.toPointSpec(pair.result, pointIndex);
        } catch (err) {
          out = { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '交点规格转换异常' } };
        }
        if (out && out.ok && out.spec && typeof out.spec.x === 'number' && typeof out.spec.y === 'number' &&
          Number.isFinite(out.spec.x) && Number.isFinite(out.spec.y)) {
          spec = out.spec;
        } else {
          specError = out && out.error ? out.error : { code: 'NOT_FINITE_APPROX', message: '交点无法转换为有限坐标' };
        }
      } else {
        specError = { code: 'INTERNAL_INVARIANT', message: '函数求解模块未加载' };
      }
      const x = spec ? spec.x : null;
      const y = spec ? spec.y : null;
      const exactXText = formatExactText(point.x);
      const exactYText = formatExactText(point.y);
      return {
        key: entryA.id + ':' + entryB.id + ':' + pointIndex,
        pairIndex: pairIndex,
        pairKey: entryA.id + ':' + entryB.id,
        i: pair.i,
        j: pair.j,
        entryIds: [entryA.id, entryB.id],
        sources: [entryA.source, entryB.source],
        colors: [entryA.color, entryB.color],
        pairLabel: entryA.source + ' 与 ' + entryB.source,
        pointIndex: pointIndex,
        point: point,
        spec: spec,
        specError: specError,
        x: x,
        y: y,
        approxX: ax.value,
        approxY: ay.value,
        displayX: exactXText !== null ? exactXText : formatNumber(ax.value, 4),
        displayY: exactYText !== null ? exactYText : formatNumber(ay.value, 4),
        exactXText: exactXText,
        exactYText: exactYText,
        kind: point.kind || 'cross',
        multiplicity: point.multiplicity === undefined ? null : point.multiplicity
      };
    }

    function collectCandidates() {
      const out = [];
      for (let p = 0; p < pairs.length; p++) {
        const pair = pairs[p];
        if (!pair) continue;
        const entryA = entries[pair.i];
        const entryB = entries[pair.j];
        if (!entryA || !entryB || !entryA.visible || !entryB.visible) continue;
        const res = pair.result;
        if (!res || res.ok !== true || !Array.isArray(res.points)) continue;
        for (let n = 0; n < res.points.length; n++) {
          const cand = buildCandidate(p, pair, n, res.points[n]);
          if (cand) out.push(cand);
        }
      }
      return out;
    }

    function getIntersectionCandidates() {
      return collectCandidates();
    }

    function getIntersectionCandidate(key) {
      if (typeof key !== 'string' || !key) return null;
      const all = collectCandidates();
      for (let i = 0; i < all.length; i++) {
        if (all[i].key === key) return all[i];
      }
      return null;
    }

    function selectIntersection(key) {
      const candidate = getIntersectionCandidate(key);
      if (!candidate) return fail('NOT_FOUND', '交点不存在或不可见');
      selectedKey = key;
      return { ok: true, key: key, candidate: candidate };
    }

    function clearIntersectionSelection() {
      selectedKey = null;
      return { ok: true };
    }

    function getSelectedIntersectionKey() {
      if (selectedKey === null || selectedKey === undefined) return null;
      if (!getIntersectionCandidate(selectedKey)) {
        selectedKey = null;
        return null;
      }
      return selectedKey;
    }

    function recomputeIntersections() {
      const next = [];
      let calls = 0;
      if (entries.length > 1) {
        for (let i = 0; i < entries.length; i++) {
          for (let j = i + 1; j < entries.length; j++) {
            let result;
            if (solver && typeof solver.solve === 'function') {
              calls += 1;
              try {
                result = solver.solve(entries[i].definition, entries[j].definition);
              } catch (err) {
                result = { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '交点求解异常' } };
              }
            } else {
              result = { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '函数求解模块未加载' } };
            }
            if (!result || typeof result !== 'object' || result.ok !== true) {
              result = {
                ok: false,
                error: result && result.error ? result.error : { code: 'INTERNAL_INVARIANT', message: '交点求解失败' }
              };
            }
            next.push({ i: i, j: j, result: result });
          }
        }
      }
      pairs = next;
      solverCalls += calls;
      lastPairCount = next.length;
      computeRevision += 1;
      selectedKey = null;
    }

    function add(raw) {
      const parsed = parseSource(raw);
      if (!parsed.ok) return parsed;
      if (entries.some((item) => item.source === parsed.source)) {
        return fail('DUPLICATE_FUNCTION', '该函数已存在，请直接编辑原函数');
      }
      const entry = {
        id: 'fn' + seq,
        source: parsed.source,
        definition: parsed.definition,
        color: PALETTE[colorSeq % PALETTE.length],
        visible: true
      };
      seq += 1;
      colorSeq += 1;
      entries.push(entry);
      definitionRevision += 1;
      recomputeIntersections();
      return { ok: true, entry: cloneEntry(entry) };
    }

    function edit(id, raw) {
      const idx = indexOf(id);
      if (idx < 0) return fail('NOT_FOUND', '函数不存在，可能已被删除');
      const parsed = parseSource(raw);
      if (!parsed.ok) return parsed;
      for (let i = 0; i < entries.length; i++) {
        if (i !== idx && entries[i].source === parsed.source) {
          return fail('DUPLICATE_FUNCTION', '该函数已存在，请直接编辑原函数');
        }
      }
      const entry = entries[idx];
      entry.source = parsed.source;
      entry.definition = parsed.definition;
      editingId = null;
      definitionRevision += 1;
      recomputeIntersections();
      return { ok: true, entry: cloneEntry(entry) };
    }

    function remove(id) {
      const idx = indexOf(id);
      if (idx < 0) return fail('NOT_FOUND', '函数不存在，可能已被删除');
      const removed = entries.splice(idx, 1)[0];
      if (editingId === id) editingId = null;
      definitionRevision += 1;
      recomputeIntersections();
      return { ok: true, removed: cloneEntry(removed) };
    }

    function setVisible(id, visible) {
      const idx = indexOf(id);
      if (idx < 0) return fail('NOT_FOUND', '函数不存在，可能已被删除');
      const entry = entries[idx];
      const next = !!visible;
      const changed = entry.visible !== next;
      entry.visible = next;
      if (selectedKey && !getIntersectionCandidate(selectedKey)) selectedKey = null;
      return { ok: true, entry: cloneEntry(entry), changed: changed };
    }

    function startEdit(id) {
      const idx = indexOf(id);
      if (idx < 0) return fail('NOT_FOUND', '函数不存在，可能已被删除');
      editingId = id;
      return { ok: true, entry: cloneEntry(entries[idx]) };
    }

    function cancelEdit() {
      editingId = null;
      return { ok: true };
    }

    function getEntry(id) {
      const idx = indexOf(id);
      return idx < 0 ? null : cloneEntry(entries[idx]);
    }

    function getEntries() {
      return entries.map(cloneEntry);
    }

    function getPairs() {
      return pairs.map((pair) => ({ i: pair.i, j: pair.j, result: pair.result }));
    }

    function getEditingId() {
      return editingId;
    }

    function hasVisible() {
      return entries.some((entry) => entry.visible);
    }

    function clear() {
      seq = 1;
      colorSeq = 0;
      entries = [];
      editingId = null;
      pairs = [];
      definitionRevision = 0;
      computeRevision = 0;
      solverCalls = 0;
      lastPairCount = 0;
      selectedKey = null;
      return { ok: true };
    }

    function getStats() {
      return {
        version: VERSION,
        entryCount: entries.length,
        visibleCount: entries.filter((entry) => entry.visible).length,
        editingId: editingId,
        pairCount: pairs.length,
        definitionRevision: definitionRevision,
        computeRevision: computeRevision,
        solverCalls: solverCalls,
        lastPairCount: lastPairCount,
        selectedIntersectionKey: selectedKey
      };
    }

    return {
      add: add,
      edit: edit,
      remove: remove,
      setVisible: setVisible,
      startEdit: startEdit,
      cancelEdit: cancelEdit,
      getEntry: getEntry,
      getEntries: getEntries,
      getPairs: getPairs,
      getEditingId: getEditingId,
      hasVisible: hasVisible,
      clear: clear,
      getStats: getStats,
      getIntersectionCandidates: getIntersectionCandidates,
      getIntersectionCandidate: getIntersectionCandidate,
      selectIntersection: selectIntersection,
      clearIntersectionSelection: clearIntersectionSelection,
      getSelectedIntersectionKey: getSelectedIntersectionKey
    };
  }

  /* ============================ 图层输出（复用阶段1渲染器） ============================ */

  function exactPointKey(point, ax, ay) {
    try {
      if (core && core.exact && typeof core.exact.format === 'function' && point && point.x && point.y) {
        return core.exact.format(point.x) + '\u0001' + core.exact.format(point.y);
      }
    } catch (err) { /* 回退到近似键 */ }
    return Number(ax).toPrecision(15) + '\u0001' + Number(ay).toPrecision(15);
  }

  // 仅读取会话缓存的交点结果：不调用 solver；仅保留可见函数对且两个近似坐标均有限的离散交点，并去重
  function collectIntersectionPoints(session) {
    if (!session || typeof session.getEntries !== 'function' || typeof session.getPairs !== 'function') return [];
    const entries = session.getEntries();
    const pairs = session.getPairs();
    const visible = entries.map((entry) => entry.visible === true);
    const seen = new Set();
    const points = [];
    for (let k = 0; k < pairs.length; k++) {
      const pair = pairs[k];
      if (!pair || !visible[pair.i] || !visible[pair.j]) continue;
      const res = pair.result;
      if (!res || res.ok !== true || !Array.isArray(res.points)) continue;
      for (let n = 0; n < res.points.length; n++) {
        const point = res.points[n];
        if (!point || !point.approx) continue;
        const ax = point.approx.x;
        const ay = point.approx.y;
        if (!ax || ax.status !== 'finite' || typeof ax.value !== 'number' || !Number.isFinite(ax.value)) continue;
        if (!ay || ay.status !== 'finite' || typeof ay.value !== 'number' || !Number.isFinite(ay.value)) continue;
        const key = exactPointKey(point, ax.value, ay.value);
        if (seen.has(key)) continue;
        seen.add(key);
        points.push(point);
      }
    }
    return points;
  }

  function renderLayer(session, ctx, renderApi, options) {
    if (!session || typeof session.getEntries !== 'function' || !renderApi) return '';
    let entries;
    try {
      entries = session.getEntries();
    } catch (err) {
      return '';
    }
    if (!entries.length) return '';
    const opts = options || {};
    let out = '';
    if (entries.some((entry) => entry.visible)) {
      const functions = entries.map((entry) => ({
        definition: entry.definition,
        color: entry.color,
        visible: entry.visible
      }));
      try {
        if (typeof renderApi.renderCurves === 'function') {
          const curves = renderApi.renderCurves(functions, ctx, opts);
          if (typeof curves === 'string') out += curves;
        }
      } catch (err) { /* 单条曲线渲染异常不得影响几何画布 */ }
    }
    let points = [];
    try {
      points = collectIntersectionPoints(session);
    } catch (err) {
      points = [];
    }
    if (points.length && typeof renderApi.renderIntersections === 'function') {
      try {
        const markers = renderApi.renderIntersections({ ok: true, points: points }, ctx, opts);
        if (typeof markers === 'string') out += markers;
      } catch (err) { /* ignore */ }
    }
    return out;
  }

  /* ============================ 交点创建：预览、重复检测与交互图层 ============================ */

  function normalizeExistingPoints(points) {
    const out = [];
    if (!Array.isArray(points)) return out;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p || typeof p.name !== 'string' || !p.name) continue;
      if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const item = { name: p.name, type: typeof p.type === 'string' ? p.type : 'point', x: p.x, y: p.y };
      if (typeof p.exactX === 'string' && p.exactX) item.exactX = p.exactX;
      if (typeof p.exactY === 'string' && p.exactY) item.exactY = p.exactY;
      out.push(item);
    }
    return out;
  }

  // 创建来源记录与当前几何点的身份匹配：仅用于当前会话内“同一次创建的固定点”
  function provenanceMatchesPoint(record, point) {
    if (!record || !point) return false;
    if (point.type !== 'fixed') return false;
    if (point.x !== record.x || point.y !== record.y) return false;
    if (record.exactX && point.exactX && record.exactX !== point.exactX) return false;
    if (record.exactY && point.exactY && record.exactY !== point.exactY) return false;
    return true;
  }

  function exactPointNamesAt(x, y, points) {
    const names = [];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return names;
    const list = normalizeExistingPoints(points);
    for (let i = 0; i < list.length; i++) {
      if (list[i].x === x && list[i].y === y) names.push(list[i].name);
    }
    return names;
  }

  /* ---------- 可信精确表示比较 ----------
   * 背景：应用内精确输入经 GeoCore.parseNumber 存储为 12 位小数近似值（exactX/exactY 保留规范精确文本），
   * 而 F1.1 交点的有限近似值由 BigInt 精确开方得到，可能相差 1e-13 量级。
   * 因此精确判重采用“可信精确表示”：
   * 1) 浮点坐标严格相等（===）仍直接视为同一点；
   * 2) 否则要求数值差落在 12 位存储舍入导致的极小误差界内（非宽泛容差），
   *    并把现有 exactX/exactY 文本经 GeoExact 规范化、候选文本经 F1.1 exact.format 产出后，
   *    各自归一化为“有理数部分 + 各整数被开方数根式系数”的代数结构进行严格比较；
   * 3) 任一侧无法规范化（如含 π、格式不明）时返回未知，不判为重复，仅按近似风险提示。 */

  function gcdBig(a, b) {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  function makeRat(n, d) {
    if (typeof n !== 'bigint' || typeof d !== 'bigint' || d === 0n) return null;
    let num = n;
    let den = d;
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcdBig(num, den);
    return { n: num / g, d: den / g };
  }

  function addRat(a, b) {
    return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function ratEquals(a, b) {
    return !!(a && b && a.n === b.n && a.d === b.d);
  }

  function isqrtBigInt(n) {
    if (n < 2n) return n;
    let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
    for (let i = 0; i < 200; i++) {
      const y = (x + n / x) >> 1n;
      if (y >= x) break;
      x = y;
    }
    return x;
  }

  function parsePlainRational(text) {
    if (typeof text !== 'string' || !text) return null;
    let m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
    if (m) {
      const sign = m[1] === '-' ? -1n : 1n;
      const frac = m[3] || '';
      const digits = (m[2] + frac).replace(/^0+(?=\d)/, '');
      return makeRat(BigInt(digits || '0') * sign, 10n ** BigInt(frac.length));
    }
    m = /^([+-]?)(\d+)\/(\d+)$/.exec(text);
    if (m) {
      const den = BigInt(m[3]);
      if (den === 0n) return null;
      return makeRat((m[1] === '-' ? -1n : 1n) * BigInt(m[2]), den);
    }
    return null;
  }

  // 只提取小整数平方因子与整体完全平方，和 F1.1/应用解析器的规范化规则保持一致；
  // 无法完全化简时仍保留可比较的等价形式（不能化简只会导致不同表示不相等，不会误判重复）。
  function normalizeSmallSquareFactors(radInt, coef) {
    let remaining = radInt;
    let outside = 1n;
    for (let p = 2n; p <= 4096n && p * p <= remaining; p += (p === 2n ? 1n : 2n)) {
      const sq = p * p;
      while (remaining % sq === 0n) {
        remaining /= sq;
        outside *= p;
      }
    }
    if (remaining > 1n) {
      const rt = isqrtBigInt(remaining);
      if (rt * rt === remaining) {
        outside *= rt;
        remaining = 1n;
      }
    }
    return { remaining: remaining, coef: makeRat(coef.n * outside, coef.d) };
  }

  function normalizeRadicalTerm(content, sign) {
    if (!content || content.indexOf('√') < 0 || content.indexOf('√') !== content.lastIndexOf('√')) return null;
    let coef = makeRat(sign, 1n);
    let rad = null;
    let m = /^(\d+)\/(\d+)√(?:\((\d+)\/(\d+)\)|(\d+))$/.exec(content);
    if (m) {
      coef = makeRat(sign * BigInt(m[1]), BigInt(m[2]));
      const a = m[3] !== undefined ? BigInt(m[3]) : BigInt(m[5]);
      const b = m[4] !== undefined ? BigInt(m[4]) : 1n;
      rad = makeRat(a, b);
    } else {
      m = /^(\d*)√(?:\((\d+)\/(\d+)\)|(\d+))(?:\/(\d+))?$/.exec(content);
      if (!m) return null;
      const num = m[1] ? BigInt(m[1]) : 1n;
      const den = m[5] ? BigInt(m[5]) : 1n;
      coef = makeRat(sign * num, den);
      const a = m[2] !== undefined ? BigInt(m[2]) : BigInt(m[4]);
      const b = m[3] !== undefined ? BigInt(m[3]) : 1n;
      rad = makeRat(a, b);
    }
    if (!coef || !rad || rad.n <= 0n || rad.d <= 0n) return null;
    // sqrt(a/b) = sqrt(a*b) / b
    const coefAfter = makeRat(coef.n, coef.d * rad.d);
    if (!coefAfter) return null;
    const norm = normalizeSmallSquareFactors(rad.n * rad.d, coefAfter);
    return { radKey: norm.remaining === 1n ? null : norm.remaining.toString(), coef: norm.coef };
  }

  // 将规范精确文本归一化为 { rational, radicals: Map<radicand, coefficient> }；无法可靠解析返回 null
  function normalizeCanonicalAlgebra(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    const s = raw.replace(/\s+/g, '');
    if (!s || s.indexOf('π') >= 0) return null;
    const tokens = s.match(/[+-]?[^+-]+/g);
    if (!tokens || !tokens.length || tokens.join('') !== s) return null;
    let rational = makeRat(0n, 1n);
    const radicals = new Map();
    for (let i = 0; i < tokens.length; i++) {
      let token = tokens[i];
      let sign = 1n;
      if (token.charAt(0) === '+') token = token.slice(1);
      else if (token.charAt(0) === '-') {
        sign = -1n;
        token = token.slice(1);
      }
      if (!token) return null;
      if (token.indexOf('√') >= 0) {
        const term = normalizeRadicalTerm(token, sign);
        if (!term) return null;
        if (term.radKey === null) {
          rational = addRat(rational, term.coef);
        } else {
          const prev = radicals.get(term.radKey) || makeRat(0n, 1n);
          const next = addRat(prev, term.coef);
          if (next.n === 0n) radicals.delete(term.radKey);
          else radicals.set(term.radKey, next);
        }
      } else {
        const r = parsePlainRational(token);
        if (!r) return null;
        rational = addRat(rational, makeRat(sign * r.n, r.d));
      }
    }
    return { rational: rational, radicals: radicals };
  }

  function normalizeExactTextToAlgebra(text) {
    if (typeof text !== 'string' || !text.trim()) return null;
    let canonical = text;
    if (exactLib && typeof exactLib.parseExactNumber === 'function') {
      try {
        const parsed = exactLib.parseExactNumber(text);
        if (parsed && typeof parsed.exact === 'string' && parsed.exact) canonical = parsed.exact;
        else if (parsed === null || parsed === undefined) {
          // 候选文本由 F1.1 exact.format 直接产出（如 2/3√2），应用解析器不识别时保留原文做代数规范化
          canonical = text;
        }
      } catch (err) {
        canonical = text;
      }
    }
    return normalizeCanonicalAlgebra(canonical);
  }

  // 公开语义：仅当两侧均为规范可识别精确值且代数结构严格相等时返回 true；无法判断返回 null
  function exactDisplayEquivalent(textA, textB) {
    const a = normalizeExactTextToAlgebra(textA);
    const b = normalizeExactTextToAlgebra(textB);
    if (!a || !b) return null;
    if (!ratEquals(a.rational, b.rational)) return false;
    if (a.radicals.size !== b.radicals.size) return false;
    let equal = true;
    a.radicals.forEach((coef, key) => {
      const other = b.radicals.get(key);
      if (!other || !ratEquals(coef, other)) equal = false;
    });
    return equal;
  }

  // 仅验证精确表示一致时坐标数值是否与 12 位存储舍入后的真值相容；不用于替代精确比较
  function numericConsistentForExact(existingValue, candidateValue) {
    if (typeof existingValue !== 'number' || typeof candidateValue !== 'number') return false;
    if (!Number.isFinite(existingValue) || !Number.isFinite(candidateValue)) return false;
    if (existingValue === candidateValue) return true;
    const tol = 1e-11 + 16 * Number.EPSILON * Math.max(1, Math.abs(existingValue), Math.abs(candidateValue));
    return Math.abs(existingValue - candidateValue) <= tol;
  }

  function coordinateMatchesExact(existingPoint, candidate, axis) {
    const existingValue = axis === 'x' ? existingPoint.x : existingPoint.y;
    const rawCandidate = axis === 'x' ? candidate.x : candidate.y;
    const candidateValue = typeof rawCandidate === 'number'
      ? rawCandidate
      : (axis === 'x' ? candidate.approxX : candidate.approxY);
    if (existingValue === candidateValue) return true;
    if (typeof existingValue !== 'number' || typeof candidateValue !== 'number') return false;
    if (!Number.isFinite(existingValue) || !Number.isFinite(candidateValue)) return false;
    if (!numericConsistentForExact(existingValue, candidateValue)) return false;
    const existingText = axis === 'x' ? existingPoint.exactX : existingPoint.exactY;
    const candidateText = axis === 'x' ? candidate.exactXText : candidate.exactYText;
    if (typeof existingText !== 'string' || typeof candidateText !== 'string' || !existingText.trim() || !candidateText.trim()) return false;
    return exactDisplayEquivalent(existingText, candidateText) === true;
  }

  function isExactDuplicatePoint(existingPoint, candidate) {
    if (!existingPoint || !candidate) return false;
    return coordinateMatchesExact(existingPoint, candidate, 'x') &&
      coordinateMatchesExact(existingPoint, candidate, 'y');
  }

  function findExactDuplicateNames(candidate, points) {
    const out = [];
    if (!candidate || typeof candidate !== 'object') return out;
    const list = normalizeExistingPoints(points);
    for (let i = 0; i < list.length; i++) {
      if (isExactDuplicatePoint(list[i], candidate)) out.push(list[i].name);
    }
    return out;
  }

  function candidateCoords(candidate) {
    if (!candidate || typeof candidate !== 'object') return null;
    const x = typeof candidate.x === 'number' ? candidate.x : candidate.approxX;
    const y = typeof candidate.y === 'number' ? candidate.y : candidate.approxY;
    if (typeof x !== 'number' || typeof y !== 'number') return null;
    return { x: x, y: y };
  }

  // 近似风险按屏幕像素判定：阈值 = NEAR_POINT_PIXELS / 当前视口 scale
  function nearExistingPoints(x, y, points, scale) {
    const effectiveScale = normalizePreviewScale(scale);
    const tolerance = NEAR_POINT_PIXELS / effectiveScale;
    const list = normalizeExistingPoints(points);
    const near = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.x === x && p.y === y) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (Number.isFinite(d) && d > 0 && d <= tolerance) {
        near.push({ name: p.name, distance: d, screenDistance: d * effectiveScale });
      }
    }
    near.sort((a, b) => (a.distance - b.distance) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return near;
  }

  // 纯函数：根据交点候选与当前几何点/点名单生成创建预览；不修改任何几何状态
  function buildPointPreview(candidate, context) {
    if (!candidate || typeof candidate !== 'object' || typeof candidate.key !== 'string' || !candidate.key) {
      return fail('INVALID_CANDIDATE', '没有可预览的交点');
    }
    if (!candidate.spec || typeof candidate.x !== 'number' || typeof candidate.y !== 'number') {
      return fail('SPEC_UNAVAILABLE',
        (candidate.specError && candidate.specError.message) || '交点坐标无法转换为有限数值');
    }
    const x = candidate.x;
    const y = candidate.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return fail('INVALID_COORDINATES', '交点坐标不是有限数值，不能创建几何点');
    }
    if (!isSafePointCoord(x) || !isSafePointCoord(y)) {
      return fail('COORD_OUT_OF_RANGE', '交点坐标超出安全范围（|x|、|y| ≤ ' + MAX_POINT_COORD + '），不能创建几何点');
    }
    const ctx = context && typeof context === 'object' ? context : {};
    const points = normalizeExistingPoints(ctx.points);
    const rawName = ctx.suggestedName === undefined || ctx.suggestedName === null
      ? ''
      : String(ctx.suggestedName).trim().toUpperCase();
    if (!rawName) return fail('NO_FREE_NAME', '可用点名 A–Z 已用完，无法创建新点');
    if (!/^[A-Z]$/.test(rawName)) return fail('INVALID_NAME', '点名必须为单个字母 A–Z');
    if (points.some((p) => p.name.toUpperCase() === rawName)) {
      return fail('NAME_CONFLICT', '点 ' + rawName + ' 已存在，请先释放该点名或重新生成预览');
    }
    const duplicateNames = findExactDuplicateNames(candidate, points);
    if (duplicateNames.length) {
      const dupErr = fail('DUPLICATE_POINT', '交点坐标与已有点 ' + duplicateNames.join('、') + ' 完全相同（数值坐标相同或可信精确值一致），视为重复点，不能重复创建');
      dupErr.duplicateOf = duplicateNames;
      return dupErr;
    }
    const scale = normalizePreviewScale(ctx.scale);
    const near = nearExistingPoints(x, y, points, scale);
    const warnings = near.map((item) =>
      '已有点 ' + item.name + ' 与交点非常接近（坐标距离约 ' + formatDistance(item.distance) +
      '，屏幕距离约 ' + formatDistance(item.screenDistance) + 'px，当前缩放约 ' + formatNumber(scale, 2) +
      'px/单位），可能造成视觉或后续构造重合；继续将创建新的点 ' + rawName);
    const exactXText = typeof candidate.exactXText === 'string' && candidate.exactXText
      ? candidate.exactXText
      : formatNumber(x, 4);
    const exactYText = typeof candidate.exactYText === 'string' && candidate.exactYText
      ? candidate.exactYText
      : formatNumber(y, 4);
    return {
      ok: true,
      preview: {
        key: candidate.key,
        name: rawName,
        x: x,
        y: y,
        exactXText: exactXText,
        exactYText: exactYText,
        displayText: '(' + exactXText + ', ' + exactYText + ')',
        approxText: '(' + formatNumber(x, 6) + ', ' + formatNumber(y, 6) + ')',
        pairLabel: typeof candidate.pairLabel === 'string' ? candidate.pairLabel : '',
        sources: Array.isArray(candidate.sources) ? candidate.sources.slice() : [],
        pointIndex: candidate.pointIndex,
        pointKind: candidate.kind || 'cross',
        multiplicity: candidate.multiplicity === undefined ? null : candidate.multiplicity,
        scale: scale,
        nearTolerance: NEAR_POINT_PIXELS / scale,
        nearPixels: NEAR_POINT_PIXELS,
        warnings: warnings,
        nearPoints: near.map((item) => ({ name: item.name, distance: item.distance, screenDistance: item.screenDistance })),
        duplicateOf: [],
        disclaimer: DISPLAY_DISCLAIMER,
        canConfirm: true
      }
    };
  }

  // 纯函数：将已确认的预览转为标准 createPoint Action；坐标只取预览里的 toPointSpec 有限近似值
  function buildCreatePointAction(preview) {
    if (!preview || typeof preview !== 'object') return fail('INVALID_PREVIEW', '缺少创建预览');
    const name = String(preview.name === undefined || preview.name === null ? '' : preview.name).trim().toUpperCase();
    if (!/^[A-Z]$/.test(name)) return fail('INVALID_NAME', '点名必须为单个字母 A–Z');
    const x = preview.x;
    const y = preview.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return fail('INVALID_COORDINATES', '交点坐标不是有限数值，不能创建几何点');
    }
    if (!isSafePointCoord(x) || !isSafePointCoord(y)) {
      return fail('COORD_OUT_OF_RANGE', '交点坐标超出安全范围（|x|、|y| ≤ ' + MAX_POINT_COORD + '），不能创建几何点');
    }
    const exactX = typeof preview.exactXText === 'string' && preview.exactXText ? preview.exactXText : formatNumber(x, 4);
    const exactY = typeof preview.exactYText === 'string' && preview.exactYText ? preview.exactYText : formatNumber(y, 4);
    return {
      ok: true,
      action: {
        type: 'createPoint',
        name: name,
        x: x,
        y: y,
        exactX: exactX,
        exactY: exactY,
        raw: '函数交点 ' + name
      }
    };
  }

  function safeScreenOf(ctx, x, y) {
    if (!ctx || typeof ctx.toScreenX !== 'function' || typeof ctx.toScreenY !== 'function') return null;
    if (typeof ctx.width !== 'number' || typeof ctx.height !== 'number' || !Number.isFinite(ctx.width) || !Number.isFinite(ctx.height)) return null;
    if (!(ctx.width > 0) || !(ctx.height > 0)) return null;
    let sx;
    let sy;
    try {
      sx = ctx.toScreenX(x);
      sy = ctx.toScreenY(y);
    } catch (err) {
      return null;
    }
    if (typeof sx !== 'number' || typeof sy !== 'number' || !Number.isFinite(sx) || !Number.isFinite(sy)) return null;
    const pad = typeof ctx.padding === 'number' && Number.isFinite(ctx.padding)
      ? Math.max(0, Math.min(50, ctx.padding))
      : 2;
    if (sx < -pad || sx > ctx.width + pad || sy < -pad || sy > ctx.height + pad) return null;
    return { sx: sx, sy: sy };
  }

  /* 阶段3 交互图层：
   * - 复用渲染器绘制曲线与未被创建的非交互交点标记；
   * - 已创建的坐标从普通标记中隐去（新建几何点由几何图层显示），撤销后自动恢复；
   * - 追加 pointer-events="all" 的透明命中圆与选中环，用于区分并选择交点候选。 */
  function renderInteractiveLayer(session, ctx, renderApi, options) {
    if (!session || typeof session.getEntries !== 'function' || !renderApi) return '';
    let entries;
    try {
      entries = session.getEntries();
    } catch (err) {
      return '';
    }
    if (!entries.length) return '';
    const opts = options && typeof options === 'object' ? options : {};
    const existingPoints = normalizeExistingPoints(opts.existingPoints);
    let selectedKey = opts.selectedKey;
    if (selectedKey === undefined && typeof session.getSelectedIntersectionKey === 'function') {
      selectedKey = session.getSelectedIntersectionKey();
    }
    let out = '';
    if (entries.some((entry) => entry.visible)) {
      const functions = entries.map((entry) => ({
        definition: entry.definition,
        color: entry.color,
        visible: entry.visible
      }));
      try {
        if (typeof renderApi.renderCurves === 'function') {
          const curves = renderApi.renderCurves(functions, ctx, opts);
          if (typeof curves === 'string') out += curves;
        }
      } catch (err) { /* 单条曲线渲染异常不得影响几何画布 */ }
    }
    let candidates = [];
    try {
      candidates = typeof session.getIntersectionCandidates === 'function' ? session.getIntersectionCandidates() : [];
    } catch (err) {
      candidates = [];
    }
    if (!candidates.length) return out;

    const markerPoints = [];
    const seenMarker = new Set();
    const hitGroups = new Map();
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const coords = candidateCoords(cand);
      if (!coords) continue;
      const createdNames = findExactDuplicateNames(cand, existingPoints);
      if (createdNames.length) continue;
      const markerKey = exactPointKey(cand.point, cand.approxX, cand.approxY);
      if (!seenMarker.has(markerKey)) {
        seenMarker.add(markerKey);
        markerPoints.push(cand.point);
      }
      const pos = safeScreenOf(ctx, cand.approxX, cand.approxY);
      if (!pos) continue;
      let group = hitGroups.get(markerKey);
      if (!group) {
        group = { sx: pos.sx, sy: pos.sy, keys: [] };
        hitGroups.set(markerKey, group);
      }
      group.keys.push(cand.key);
    }
    if (markerPoints.length && typeof renderApi.renderIntersections === 'function') {
      try {
        const markers = renderApi.renderIntersections({ ok: true, points: markerPoints }, ctx, opts);
        if (typeof markers === 'string') out += markers;
      } catch (err) { /* ignore */ }
    }
    if (!hitGroups.size) return out;
    const overlay = [];
    hitGroups.forEach((group) => {
      const selected = selectedKey !== null && selectedKey !== undefined && group.keys.indexOf(selectedKey) >= 0;
      if (selected) {
        overlay.push('<circle class="function-intersection-selection-ring" cx="' + formatNumber(group.sx, 2) +
          '" cy="' + formatNumber(group.sy, 2) + '" r="10" fill="none" stroke="#4f46e5" stroke-width="2" opacity="0.75" pointer-events="none"/>');
      }
      overlay.push('<circle class="function-intersection-hit' + (selected ? ' function-intersection-hit-selected' : '') +
        '" data-fn-intersection-key="' + escapeHtml(group.keys[0]) +
        '" data-fn-intersection-keys="' + escapeHtml(group.keys.join('|')) +
        '" data-selected="' + (selected ? 'true' : 'false') +
        '" cx="' + formatNumber(group.sx, 2) + '" cy="' + formatNumber(group.sy, 2) +
        '" r="11" fill="transparent" stroke="transparent" pointer-events="all" style="cursor:pointer"/>');
    });
    out += '<g class="function-layer function-intersections-interactive">' + overlay.join('') + '</g>';
    return out;
  }

  /* ============================ 面板 DOM 绑定（仅操作左侧卡片） ============================ */

  const INTERACTION_STYLE_ID = 'fnInteractionStyle';
  const INTERACTION_STYLE_TEXT = [
    '.function-card .fn-interaction { margin-top: 10px; border-top: 1px dashed var(--line-soft); padding-top: 8px; }',
    '.function-card .fn-subtitle { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 6px; }',
    '.function-card .fn-count { font-size: 10px; font-weight: 600; color: var(--accent); background: var(--accent-soft); border-radius: 999px; padding: 1px 6px; }',
    '.function-card .fn-intersection-list { display: flex; flex-direction: column; gap: 4px; }',
    '.function-card .fn-intersection-item { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; text-align: left; border: 1px solid var(--line-soft); background: #fbfdff; border-radius: 8px; padding: 5px 8px; cursor: pointer; font-size: 11.5px; color: var(--text); }',
    '.function-card .fn-intersection-item:hover { border-color: #c7d2fe; }',
    '.function-card .fn-intersection-item.selected { border-color: var(--accent); background: var(--accent-soft); }',
    '.function-card .fn-intersection-item.is-created { opacity: .78; }',
    '.function-card .fn-intersection-item.is-coincident { opacity: .85; }',
    '.function-card .fn-intersection-badge { color: #15803d; font-size: 10px; font-weight: 600; margin-left: 4px; }',
    '.function-card .fn-intersection-badge.is-coincident { color: #b45309; }',
    '.function-card .fn-intersection-pair { color: var(--muted); font-size: 10.5px; overflow-wrap: anywhere; }',
    '.function-card .fn-intersection-coord { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }',
    '.function-card .fn-intersection-badge { color: #15803d; font-size: 10px; font-weight: 600; margin-left: 4px; }',
    '.function-card .fn-intersection-empty { margin: 0; }',
    '.function-card .fn-preview { margin-top: 8px; border: 1px solid var(--line); border-radius: 9px; padding: 8px; background: #fbfdff; font-size: 11.5px; line-height: 1.55; }',
    '.function-card .fn-preview[hidden] { display: none !important; }',
    '.function-card .fn-preview-title { font-weight: 700; color: #334155; margin-bottom: 4px; }',
    '.function-card .fn-preview-row { color: var(--text); overflow-wrap: anywhere; }',
    '.function-card .fn-preview-warn { color: #b45309; background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 4px 6px; margin-top: 4px; overflow-wrap: anywhere; }',
    '.function-card .fn-preview-note { color: var(--muted); font-size: 10.5px; margin-top: 4px; overflow-wrap: anywhere; }',
    '.function-card .fn-preview-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }',
    '.function-card .fn-preview-err { color: #b91c1c; }'
  ].join('\n');

  // 若页面已有交点区域则复用；否则在函数卡片内动态创建（不改动 index.html 结构）
  function ensureInteractionDom(doc, card) {
    let section = doc.getElementById('fnInteractionSection');
    if (section) {
      return {
        section: section,
        list: doc.getElementById('fnIntersectionList'),
        preview: doc.getElementById('fnPreviewBox'),
        count: doc.getElementById('fnIntersectionCount')
      };
    }
    if (!card || typeof doc.createElement !== 'function' || typeof card.appendChild !== 'function') return null;
    section = doc.createElement('div');
    section.id = 'fnInteractionSection';
    section.className = 'fn-interaction';
    const title = doc.createElement('div');
    title.className = 'fn-subtitle';
    title.textContent = '交点';
    const count = doc.createElement('span');
    count.id = 'fnIntersectionCount';
    count.className = 'fn-count';
    count.textContent = '0';
    if (typeof title.appendChild === 'function') title.appendChild(count);
    const list = doc.createElement('div');
    list.id = 'fnIntersectionList';
    list.className = 'fn-intersection-list';
    const preview = doc.createElement('div');
    preview.id = 'fnPreviewBox';
    preview.className = 'fn-preview';
    preview.hidden = true;
    if (typeof section.appendChild !== 'function') return null;
    section.appendChild(title);
    section.appendChild(list);
    section.appendChild(preview);
    card.appendChild(section);
    if (doc.head && typeof doc.head.appendChild === 'function' && !doc.getElementById(INTERACTION_STYLE_ID)) {
      const styleEl = doc.createElement('style');
      styleEl.id = INTERACTION_STYLE_ID;
      styleEl.textContent = INTERACTION_STYLE_TEXT;
      doc.head.appendChild(styleEl);
    }
    return { section: section, list: list, preview: preview, count: count };
  }

  function mount(options) {
    const opts = options || {};
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    const session = opts.session;
    if (!doc || !session || typeof doc.getElementById !== 'function') return null;
    const byId = (id) => doc.getElementById(id);
    const els = {
      card: byId('functionCard'),
      input: byId('fnInput'),
      save: byId('fnSaveBtn'),
      cancel: byId('fnCancelBtn'),
      msg: byId('fnMsg'),
      list: byId('fnList')
    };
    if (!els.input || !els.save || !els.list) return null;
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : function () {};
    const getPointContext = typeof opts.getPointContext === 'function'
      ? opts.getPointContext
      : function () { return { points: [], suggestedName: '' }; };
    const createPointHandler = typeof opts.onCreatePoint === 'function' ? opts.onCreatePoint : null;
    let previewState = null;
    const createdProvenance = Object.create(null);
    const interaction = ensureInteractionDom(doc, els.card);

    function setMsg(text, kind) {
      if (!els.msg) return;
      if (!text) {
        els.msg.innerHTML = '';
        return;
      }
      const cls = kind === 'err' ? 'err' : (kind === 'ok' ? 'ok' : 'info');
      els.msg.innerHTML = '<div class="' + cls + '">' + escapeHtml(text) + '</div>';
    }

    function resetForm() {
      els.input.value = '';
      els.save.textContent = '添加函数';
      if (els.cancel) els.cancel.hidden = true;
    }

    function syncEditForm() {
      const editingId = session.getEditingId();
      if (editingId === null || editingId === undefined) {
        resetForm();
        return;
      }
      const entry = session.getEntry(editingId);
      if (!entry) {
        session.cancelEdit();
        resetForm();
        return;
      }
      els.input.value = entry.source;
      els.save.textContent = '保存修改';
      if (els.cancel) els.cancel.hidden = false;
    }

    function renderList() {
      const entries = session.getEntries();
      if (!entries.length) {
        els.list.innerHTML = '<p class="hint fn-empty">还没有函数。输入如 y=x^2、2x+1 或 x^2; x∈[-2,2]，点击“添加函数”即可绘制。</p>';
        return;
      }
      const editingId = session.getEditingId();
      els.list.innerHTML = entries.map((entry) => {
        const editing = editingId !== null && editingId === entry.id;
        const hiddenCls = entry.visible ? '' : ' is-hidden';
        const pressed = entry.visible ? 'true' : 'false';
        const toggleText = entry.visible ? '隐藏' : '显示';
        return '<div class="fn-item' + (editing ? ' editing' : '') + hiddenCls + '" data-fn-id="' + escapeHtml(entry.id) + '">' +
          '<span class="fn-dot" style="background:' + entry.color + '" aria-hidden="true"></span>' +
          '<span class="fn-expr">' + escapeHtml(entry.source) + '</span>' +
          '<span class="fn-kind">' + escapeHtml(kindLabel(entry.kind)) + '</span>' +
          '<span class="fn-actions">' +
          '<button type="button" class="btn mini" data-fn-action="toggle" data-fn-id="' + escapeHtml(entry.id) + '" aria-pressed="' + pressed + '">' + toggleText + '</button>' +
          '<button type="button" class="btn mini" data-fn-action="edit" data-fn-id="' + escapeHtml(entry.id) + '">编辑</button>' +
          '<button type="button" class="btn mini danger" data-fn-action="remove" data-fn-id="' + escapeHtml(entry.id) + '">删除</button>' +
          '</span></div>';
      }).join('');
    }

    function focusInput() {
      if (typeof els.input.focus === 'function') els.input.focus();
    }

    /* ---------------- 阶段3：交点选择、创建预览与确认 ---------------- */

    function currentPointContext() {
      try {
        const ctx = getPointContext();
        if (!ctx || typeof ctx !== 'object') return { points: [], suggestedName: '', scale: undefined };
        return { points: ctx.points || [], suggestedName: ctx.suggestedName, scale: ctx.scale };
      } catch (err) {
        return { points: [], suggestedName: '', scale: undefined };
      }
    }

    function pruneCreatedProvenance(points) {
      const list = normalizeExistingPoints(points);
      const names = Object.keys(createdProvenance);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const rec = createdProvenance[name];
        let found = null;
        for (let k = 0; k < list.length; k++) {
          if (list[k].name === name) {
            found = list[k];
            break;
          }
        }
        if (!found) continue; // 暂存：历史撤销/重做恢复同一点时仍可恢复“已创建”来源
        if (!provenanceMatchesPoint(rec, found)) delete createdProvenance[name];
      }
    }

    // 新几何编辑（非撤销/重做）后刷新来源：
    // 若来源点在编辑前不存在或已不匹配，编辑后却出现匹配点，说明是同名同坐标的手工重建，来源必须失效。
    function invalidateCreatedProvenanceForEdit(beforePoints, afterPoints) {
      const beforeList = normalizeExistingPoints(beforePoints);
      const afterList = normalizeExistingPoints(afterPoints);
      const names = Object.keys(createdProvenance);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const rec = createdProvenance[name];
        let afterPoint = null;
        for (let k = 0; k < afterList.length; k++) {
          if (afterList[k].name === name) {
            afterPoint = afterList[k];
            break;
          }
        }
        if (!afterPoint) continue; // 被本次编辑删除：保留记录供撤销删除后恢复身份
        if (!provenanceMatchesPoint(rec, afterPoint)) {
          delete createdProvenance[name];
          continue;
        }
        let beforePoint = null;
        for (let k = 0; k < beforeList.length; k++) {
          if (beforeList[k].name === name) {
            beforePoint = beforeList[k];
            break;
          }
        }
        if (!beforePoint || !provenanceMatchesPoint(rec, beforePoint)) {
          delete createdProvenance[name];
        }
      }
    }

    function classifyCandidateDuplicates(candidate, points) {
      const names = findExactDuplicateNames(candidate, points);
      const list = normalizeExistingPoints(points);
      const createdNames = [];
      const coincidentNames = [];
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        let p = null;
        for (let k = 0; k < list.length; k++) {
          if (list[k].name === name) {
            p = list[k];
            break;
          }
        }
        const rec = createdProvenance[name];
        if (rec && provenanceMatchesPoint(rec, p)) createdNames.push(name);
        else coincidentNames.push(name);
      }
      return { names: names, createdNames: createdNames, coincidentNames: coincidentNames };
    }

    function renderCandidates() {
      if (!interaction || !interaction.list) return;
      const candidates = session.getIntersectionCandidates();
      const selectedKey = session.getSelectedIntersectionKey();
      const rawCtx = currentPointContext();
      const points = normalizeExistingPoints(rawCtx.points);
      pruneCreatedProvenance(points);
      if (interaction.count) interaction.count.textContent = String(candidates.length);
      if (!candidates.length) {
        interaction.list.innerHTML = '<p class="hint fn-intersection-empty">当前没有可创建的交点（需要两条可见函数相交且存在离散交点）。</p>';
        return;
      }
      interaction.list.innerHTML = candidates.map((cand) => {
        const dup = classifyCandidateDuplicates(cand, points);
        const selected = selectedKey !== null && selectedKey === cand.key;
        const kindText = cand.kind === 'tangent' ? '相切' : (cand.kind === 'coincident-point' ? '重合点' : '相交');
        let badge = '';
        if (dup.createdNames.length) {
          badge += '<span class="fn-intersection-badge">已创建：点 ' + escapeHtml(dup.createdNames.join('、')) + '</span>';
        }
        if (dup.coincidentNames.length) {
          badge += '<span class="fn-intersection-badge is-coincident">与已有点 ' + escapeHtml(dup.coincidentNames.join('、')) + ' 重合</span>';
        }
        return '<button type="button" class="fn-intersection-item' + (selected ? ' selected' : '') +
          (dup.createdNames.length ? ' is-created' : '') +
          (dup.coincidentNames.length ? ' is-coincident' : '') +
          '" data-fn-intersect-action="select" data-fn-candidate="' + escapeHtml(cand.key) +
          '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="fn-intersection-pair">' + escapeHtml(cand.pairLabel) + ' · ' + kindText + '</span>' +
          '<span class="fn-intersection-coord">(' + escapeHtml(cand.displayX) + ', ' + escapeHtml(cand.displayY) + ')' +
          badge + '</span></button>';
      }).join('');
    }

    function renderPreviewBox() {
      if (!interaction || !interaction.preview) return;
      const box = interaction.preview;
      if (!previewState) {
        const selectedKey = session.getSelectedIntersectionKey();
        if (!selectedKey) {
          box.hidden = true;
          box.innerHTML = '';
          return;
        }
        const cand = session.getIntersectionCandidate(selectedKey);
        if (!cand) {
          box.hidden = true;
          box.innerHTML = '';
          return;
        }
        const rawCtx = currentPointContext();
        const points = normalizeExistingPoints(rawCtx.points);
        pruneCreatedProvenance(points);
        const dup = classifyCandidateDuplicates(cand, points);
        const kindText = cand.kind === 'tangent' ? '相切' : (cand.kind === 'coincident-point' ? '重合点' : '相交');
        box.hidden = false;
        let html = '<div class="fn-preview-title">已选交点</div>' +
          '<div class="fn-preview-row">函数对：' + escapeHtml(cand.pairLabel) + '</div>' +
          '<div class="fn-preview-row">显示坐标：(' + escapeHtml(cand.displayX) + ', ' + escapeHtml(cand.displayY) + ') · ' + kindText + '</div>';
        if (dup.createdNames.length || dup.coincidentNames.length) {
          if (dup.createdNames.length) {
            html += '<div class="fn-preview-row">该交点已创建为几何点：<b>' + escapeHtml(dup.createdNames.join('、')) + '</b>；不会重复创建。</div>';
          }
          if (dup.coincidentNames.length) {
            html += '<div class="fn-preview-row">交点与已有点 <b>' + escapeHtml(dup.coincidentNames.join('、')) + '</b> 坐标重合，视为重复点；不会重复创建。</div>';
          }
          html += '<div class="fn-preview-actions"><button type="button" class="btn mini" data-fn-intersect-action="cancel-selection">取消选择</button></div>';
        } else {
          html += '<div class="fn-preview-actions">' +
            '<button id="fnCreatePointBtn" type="button" class="btn mini primary" data-fn-intersect-action="preview">创建几何点</button>' +
            '<button type="button" class="btn mini" data-fn-intersect-action="cancel-selection">取消选择</button></div>';
        }
        box.innerHTML = html;
        return;
      }
      box.hidden = false;
      if (!previewState.ok) {
        const msg = previewState.error && previewState.error.message ? previewState.error.message : '无法创建几何点';
        const code = previewState.error && previewState.error.code ? previewState.error.code : 'ERROR';
        box.innerHTML = '<div class="fn-preview-title">无法创建几何点</div>' +
          '<div class="fn-preview-row fn-preview-err" data-fn-preview-error="' + escapeHtml(code) + '">' + escapeHtml(msg) + '</div>' +
          '<div class="fn-preview-actions"><button type="button" class="btn mini" data-fn-intersect-action="cancel-preview">关闭</button></div>';
        return;
      }
      const p = previewState.preview;
      let html = '<div class="fn-preview-title">创建几何点预览（尚未写入几何数据）</div>' +
        '<div class="fn-preview-row">来源函数对：' + escapeHtml(p.pairLabel || '') + '</div>' +
        '<div class="fn-preview-row">新建点：<b>' + escapeHtml(p.name) + '</b></div>' +
        '<div class="fn-preview-row">坐标显示：(' + escapeHtml(p.exactXText) + ', ' + escapeHtml(p.exactYText) + ')</div>' +
        '<div class="fn-preview-row">近似坐标：(' + escapeHtml(formatNumber(p.x, 6)) + ', ' + escapeHtml(formatNumber(p.y, 6)) + ')</div>' +
        '<div class="fn-preview-note" data-fn-preview-disclaimer="true">' + escapeHtml(p.disclaimer || DISPLAY_DISCLAIMER) + '</div>';
      if (previewState.riskNotice) {
        html += '<div class="fn-preview-warn" data-fn-preview-notice="risk-updated">' + escapeHtml(previewState.riskNotice) + '</div>';
      }
      for (let i = 0; i < p.warnings.length; i++) {
        html += '<div class="fn-preview-warn">提示：' + escapeHtml(p.warnings[i]) + '</div>';
      }
      const confirmLabel = previewState.reconfirmRequired ? '再次确认创建' : '确认创建';
      html += '<div class="fn-preview-actions">' +
        '<button id="fnConfirmCreateBtn" type="button" class="btn mini primary" data-fn-intersect-action="confirm">' + confirmLabel + '</button>' +
        '<button id="fnCancelPreviewBtn" type="button" class="btn mini" data-fn-intersect-action="cancel-preview">取消</button></div>';
      box.innerHTML = html;
    }

    function handleCandidateSelect(key) {
      const result = session.selectIntersection(key);
      if (!result.ok) {
        setMsg(result.error && result.error.message ? result.error.message : '交点不存在或不可见', 'err');
        renderCandidates();
        renderPreviewBox();
        return result;
      }
      previewState = null;
      renderCandidates();
      renderPreviewBox();
      try { onChange('intersection-select', result.candidate, session); } catch (err) { /* ignore */ }
      return result;
    }

    function handlePreviewRequest() {
      const key = session.getSelectedIntersectionKey();
      if (!key) {
        const err = fail('NO_SELECTION', '请先选择一个交点');
        setMsg(err.error.message, 'err');
        renderPreviewBox();
        return err;
      }
      const candidate = session.getIntersectionCandidate(key);
      if (!candidate) {
        previewState = null;
        renderCandidates();
        renderPreviewBox();
        return fail('INTERSECTION_GONE', '交点已不存在，请重新选择');
      }
      const result = buildPointPreview(candidate, currentPointContext());
      if (!result.ok) {
        previewState = { ok: false, key: key, error: result.error };
        renderCandidates();
        renderPreviewBox();
        return result;
      }
      previewState = { ok: true, key: key, preview: result.preview, riskNotice: '' };
      renderCandidates();
      renderPreviewBox();
      return result;
    }

    function handleConfirmPreview() {
      if (!previewState || !previewState.ok) {
        const err = fail('NO_PREVIEW', '没有待确认的创建预览');
        renderPreviewBox();
        return err;
      }
      const preview = previewState.preview;
      if (previewState.reconfirmRequired) {
        previewState.reconfirmRequired = false;
        previewState.riskNotice = '已核对最新的近似重合风险；请再次点击“确认创建”完成创建。';
        setMsg('检测到新的风险提示，请核对后再次点击“确认创建”', 'info');
        renderPreviewBox();
        return {
          ok: false,
          error: { code: 'RECONFIRM_REQUIRED', message: '检测到新的近似重合风险，请核对后再次点击“确认创建”' }
        };
      }
      if (!createPointHandler) {
        const error = { code: 'INTERNAL_INVARIANT', message: '创建几何点接口未接入' };
        previewState = { ok: false, key: preview.key, error: error };
        renderPreviewBox();
        return { ok: false, error: error };
      }
      let result;
      try {
        result = createPointHandler(preview);
      } catch (err) {
        result = fail('INTERNAL_INVARIANT', '创建几何点失败');
      }
      if (!result || !result.ok) {
        const error = result && result.error
          ? result.error
          : { code: 'CREATE_POINT_FAILED', message: '创建几何点失败' };
        if (error.code === 'PREVIEW_RISK_CHANGED' && result && result.preview) {
          previewState = {
            ok: true,
            key: result.preview.key,
            preview: result.preview,
            riskNotice: error.message || '几何已变化并出现新的风险，预览已刷新，请再次确认'
          };
          setMsg(error.message || '几何已变化并出现新的风险，请再次确认', 'err');
          renderCandidates();
          renderPreviewBox();
          return { ok: false, error: error };
        }
        previewState = { ok: false, key: preview.key, error: error };
        renderCandidates();
        renderPreviewBox();
        return { ok: false, error: error };
      }
      createdProvenance[result.name] = {
        x: preview.x,
        y: preview.y,
        exactX: preview.exactXText,
        exactY: preview.exactYText
      };
      previewState = null;
      session.clearIntersectionSelection();
      setMsg('已创建几何点 ' + result.name + '：(' + preview.exactXText + ', ' + preview.exactYText + ')', 'ok');
      renderCandidates();
      renderPreviewBox();
      try { onChange('point-created', result, session); } catch (err) { /* ignore */ }
      return result;
    }

    function handleCancelPreview() {
      previewState = null;
      renderPreviewBox();
      return { ok: true };
    }

    function handleCancelSelection() {
      previewState = null;
      session.clearIntersectionSelection();
      renderCandidates();
      renderPreviewBox();
      try { onChange('intersection-select', null, session); } catch (err) { /* ignore */ }
      return { ok: true };
    }

    function handleInteractionClick(ev) {
      const target = ev && ev.target && typeof ev.target.closest === 'function'
        ? ev.target.closest('[data-fn-intersect-action]')
        : null;
      if (!target || typeof target.getAttribute !== 'function') return;
      const action = target.getAttribute('data-fn-intersect-action');
      if (action === 'select') {
        handleCandidateSelect(target.getAttribute('data-fn-candidate'));
      } else if (action === 'preview') {
        handlePreviewRequest();
      } else if (action === 'confirm') {
        handleConfirmPreview();
      } else if (action === 'cancel-preview') {
        handleCancelPreview();
      } else if (action === 'cancel-selection') {
        handleCancelSelection();
      }
    }

    function handleSave() {
      const raw = els.input.value;
      const editingId = session.getEditingId();
      const isEdit = editingId !== null && editingId !== undefined;
      const result = isEdit ? session.edit(editingId, raw) : session.add(raw);
      if (!result.ok) {
        setMsg(result.error && result.error.message ? result.error.message : '函数表达式无效', 'err');
        renderList();
        focusInput();
        return result;
      }
      setMsg((isEdit ? '已更新：' : '已添加：') + result.entry.source, 'ok');
      resetForm();
      renderList();
      previewState = null;
      renderCandidates();
      renderPreviewBox();
      focusInput();
      try {
        onChange(isEdit ? 'edit' : 'add', result.entry, session);
      } catch (err) { /* 回调异常不得破坏面板状态 */ }
      return result;
    }

    function handleCancel() {
      session.cancelEdit();
      resetForm();
      setMsg('', null);
      renderList();
      return { ok: true };
    }

    function handleEdit(id) {
      const result = session.startEdit(id);
      if (!result.ok) {
        setMsg(result.error && result.error.message ? result.error.message : '函数不存在', 'err');
        renderList();
        return result;
      }
      syncEditForm();
      setMsg('正在编辑：' + result.entry.source, 'info');
      renderList();
      focusInput();
      if (typeof els.input.select === 'function') els.input.select();
      return result;
    }

    function handleToggle(id) {
      const entry = session.getEntry(id);
      if (!entry) {
        renderList();
        return fail('NOT_FOUND', '函数不存在，可能已被删除');
      }
      const result = session.setVisible(id, !entry.visible);
      if (!result.ok) {
        setMsg(result.error && result.error.message ? result.error.message : '函数不存在', 'err');
        renderList();
        return result;
      }
      renderList();
      previewState = null;
      renderCandidates();
      renderPreviewBox();
      try {
        onChange('toggle', result.entry, session);
      } catch (err) { /* ignore */ }
      return result;
    }

    function handleRemove(id) {
      const wasEditing = session.getEditingId() === id;
      const result = session.remove(id);
      if (!result.ok) {
        setMsg(result.error && result.error.message ? result.error.message : '函数不存在', 'err');
        renderList();
        return result;
      }
      if (wasEditing) {
        resetForm();
      }
      setMsg('已删除：' + result.removed.source, 'ok');
      renderList();
      previewState = null;
      renderCandidates();
      renderPreviewBox();
      try {
        onChange('remove', result.removed, session);
      } catch (err) { /* 回调异常不得破坏面板状态 */ }
      return result;
    }

    function handleListClick(ev) {
      const target = ev && ev.target && typeof ev.target.closest === 'function'
        ? ev.target.closest('[data-fn-action]')
        : null;
      if (!target || typeof target.getAttribute !== 'function') return;
      const action = target.getAttribute('data-fn-action');
      const id = target.getAttribute('data-fn-id');
      if (!id) return;
      if (action === 'edit') handleEdit(id);
      else if (action === 'toggle') handleToggle(id);
      else if (action === 'remove') handleRemove(id);
    }

    function handleInputKeydown(ev) {
      if (!ev) return;
      if (ev.key === 'Enter') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        handleSave();
      } else if (ev.key === 'Escape') {
        const editingId = session.getEditingId();
        if (editingId !== null && editingId !== undefined) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          handleCancel();
        }
      }
    }

    if (typeof els.save.addEventListener === 'function') els.save.addEventListener('click', handleSave);
    if (els.cancel && typeof els.cancel.addEventListener === 'function') els.cancel.addEventListener('click', handleCancel);
    if (typeof els.list.addEventListener === 'function') els.list.addEventListener('click', handleListClick);
    if (typeof els.input.addEventListener === 'function') els.input.addEventListener('keydown', handleInputKeydown);
    if (interaction && interaction.section && typeof interaction.section.addEventListener === 'function') {
      interaction.section.addEventListener('click', handleInteractionClick);
    }

    resetForm();
    renderList();
    renderCandidates();
    renderPreviewBox();

    return {
      refresh: function () {
        renderList();
        renderCandidates();
        renderPreviewBox();
      },
      refreshIntersections: function (options) {
        const ctx = currentPointContext();
        const points = normalizeExistingPoints(ctx.points);
        const opts = options && typeof options === 'object' ? options : null;
        if (opts && Array.isArray(opts.beforePoints)) {
          invalidateCreatedProvenanceForEdit(opts.beforePoints, points);
        }
        pruneCreatedProvenance(points);
        renderCandidates();
        if (!previewState) {
          renderPreviewBox();
          return;
        }
        const key = previewState.key || (previewState.preview && previewState.preview.key);
        const candidate = key ? session.getIntersectionCandidate(key) : null;
        if (!candidate) {
          previewState = null;
          renderPreviewBox();
          return;
        }
        const wasOk = previewState.ok === true;
        const pendingBefore = !!previewState.reconfirmRequired;
        const oldNearNames = Array.isArray(previewState.lastNearNames)
          ? previewState.lastNearNames.slice()
          : (wasOk && previewState.preview && Array.isArray(previewState.preview.nearPoints)
            ? previewState.preview.nearPoints.map((item) => item.name)
            : []);
        const oldSet = new Set(oldNearNames);
        const previousNotice = previewState.riskNotice || '';
        const refreshCtx = Object.assign({}, ctx, {
          suggestedName: wasOk && previewState.preview ? previewState.preview.name : ctx.suggestedName
        });
        const fresh = buildPointPreview(candidate, refreshCtx);
        if (!fresh.ok) {
          previewState = {
            ok: false,
            key: key,
            error: fresh.error,
            reconfirmRequired: pendingBefore,
            riskNotice: previousNotice,
            lastNearNames: oldNearNames
          };
          renderPreviewBox();
          return;
        }
        const freshNearNames = fresh.preview.nearPoints.map((item) => item.name);
        const newRisks = fresh.preview.nearPoints.filter((item) => !oldSet.has(item.name));
        const removedRisks = oldNearNames.filter((name) => freshNearNames.indexOf(name) === -1);
        let notice = '';
        if ((wasOk || pendingBefore) && newRisks.length) {
          notice = '几何对象已变化，出现新的近似重合风险（已有点 ' +
            newRisks.map((item) => item.name).join('、') +
            '），预览与风险提示已刷新，请核对后再次确认。';
        } else if ((wasOk || pendingBefore) && removedRisks.length) {
          notice = '几何对象已变化，近似重合风险内容已更新，预览与风险提示已刷新，请核对后再次确认。';
        } else if (pendingBefore) {
          // 风险尚未得到用户确认：保留待确认状态与提示文案，不因无关刷新自动视为已确认
          notice = previousNotice || '存在尚未确认的近似重合风险，请核对后再次确认。';
        }
        previewState = {
          ok: true,
          key: key,
          preview: fresh.preview,
          riskNotice: notice,
          // 已进入待确认后只能由用户确认解除；无关刷新或风险集合变化都不能自动视为已确认
          reconfirmRequired: pendingBefore || (wasOk && newRisks.length > 0),
          lastNearNames: freshNearNames
        };
        renderPreviewBox();
      },
      reset: function () {
        session.cancelEdit();
        previewState = null;
        Object.keys(createdProvenance).forEach((name) => { delete createdProvenance[name]; });
        resetForm();
        setMsg('', null);
        renderList();
        renderCandidates();
        renderPreviewBox();
      },
      save: handleSave,
      cancelEdit: handleCancel,
      edit: handleEdit,
      toggle: handleToggle,
      remove: handleRemove,
      setMessage: setMsg,
      getSelectedCandidateKey: function () { return session.getSelectedIntersectionKey(); },
      selectCandidate: handleCandidateSelect,
      requestPreview: handlePreviewRequest,
      confirmPreview: handleConfirmPreview,
      cancelPreview: handleCancelPreview,
      cancelSelection: handleCancelSelection,
      getPreviewState: function () { return previewState; },
      getInteractionElements: function () { return interaction; }
    };
  }

  return {
    VERSION: VERSION,
    PALETTE: PALETTE,
    MAX_POINT_COORD: MAX_POINT_COORD,
    NEAR_POINT_PIXELS: NEAR_POINT_PIXELS,
    DEFAULT_PREVIEW_SCALE: DEFAULT_PREVIEW_SCALE,
    DISPLAY_DISCLAIMER: DISPLAY_DISCLAIMER,
    escapeHtml: escapeHtml,
    normalizeInput: normalizeInput,
    parseSource: parseSource,
    kindLabel: kindLabel,
    createSession: createSession,
    collectIntersectionPoints: collectIntersectionPoints,
    renderLayer: renderLayer,
    renderInteractiveLayer: renderInteractiveLayer,
    normalizeExistingPoints: normalizeExistingPoints,
    exactPointNamesAt: exactPointNamesAt,
    exactDisplayEquivalent: exactDisplayEquivalent,
    nearToleranceForScale: nearToleranceForScale,
    formatDistance: formatDistance,
    nearExistingPoints: nearExistingPoints,
    buildPointPreview: buildPointPreview,
    buildCreatePointAction: buildCreatePointAction,
    mount: mount
  };
});
