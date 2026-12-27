
(() => {
  'use strict';

  /* ============================ 模块与界面元数据 ============================ */

  const UI_META = window.GeoUiMeta;
  const PRESET_DATA = window.GeoPresets;
  const EXACT = window.GeoExact;
  const HISTORY = window.GeoHistory;
  const STORAGE = window.GeoStorage;
  const FN_RENDER = window.GeoFunctionRender || null;
  const FN_PANEL = window.GeoFunctionPanel || null;
  if (!UI_META || !PRESET_DATA || !EXACT || !HISTORY || !STORAGE) {
    throw new Error('app 依赖模块未加载：GeoUiMeta / GeoPresets / GeoExact / GeoHistory / GeoStorage');
  }

  const { safeFilename, downloadText } = STORAGE;

  const {
    DEFAULT_COLOR, SPECIAL_ANGLES, ANGLE_SNAP_TOL, COLORS, COLOR_WORDS,
    COLOR_KEY_HEX, POINT_TYPE, SPECIAL_SHAPES, SHAPE_TYPE, AUTO_SLOTS,
    CANVAS_TOOL_REGISTRY
  } = UI_META;

  const { PRESETS, PRESET_CATEGORIES, PRESET_META, presetMatches } = PRESET_DATA;

  const {
    gcdInt, rationalApprox, radicalFromFraction, formatRadical, exactLengthInfo,
    exactFromValue, parseRationalToken, parseRadicalToken, parsePiToken,
    parseExactTerm, parseExactNumber, radicalSuggestion, checkExactNumber
  } = EXACT;

  /* ============================ 状态 ============================ */

  const state = {
    points: new Map(),
    shapes: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true },
    view: { cx: 0, cy: 0, scale: 70 },
    selection: null,
    hoverVertex: null,
    snapHint: null,
    create: { mode: null, points: [], center: null, pointer: null },
    nlActive: null,
    conditions: [],
    seq: 1,
    condSeq: 1,
    meta: { name: '未命名项目', createdAt: Date.now(), updatedAt: Date.now() },
    guidePick: null
  };

  let W = 0;
  let H = 0;
  let els = {};
  let dragState = null;
  let pinchState = null;
  const touchPointers = new Map();
  let toastTimer = null;
  let viewSyncTimer = null;
  let clearArmed = false;
  let clearTimer = null;
  let validationTimer = null;
  // 函数图像会话只存在于内存：不进入 state、GeometryDocument、撤销历史或自动保存
  let functionSession = null;
  let functionPanel = null;
  try {
    if (FN_PANEL && FN_RENDER && typeof FN_PANEL.createSession === 'function') {
      functionSession = FN_PANEL.createSession();
    }
  } catch (err) {
    functionSession = null;
  }
  // 本批次是否已获授权改写已有点（fixed/free）的定义；由 executeActions 按 options.allowRedefine 设置
  let allowRedefineInBatch = false;
  // 批次开始时的点快照：判断“批次前已存在 / 批次内新建 / ensure 引用”的唯一依据
  let batchPointSnapshot = null;
  const batchCreatedByAction = new Set();
  const batchEnsured = new Set();
  let batchRedefinePlans = [];
  let batchGivenAngleIds = [];
  // 需要用户确认才能改写的错误前缀，供执行层识别
  const REDEFINE_PREFIX = '需要确认：';
  let validationState = {
    status: 'pending',
    results: [],
    errors: [],
    warnings: [],
    summary: null,
    updatedAt: 0
  };

  const VALIDATION_STATUS_TEXT = {
    valid: '构造有效',
    underconstrained: '欠约束',
    conflict: '存在冲突',
    unresolved: '无法确定',
    pending: '待验证'
  };

  /* ============================ 工具函数 ============================ */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // 统一几何判等阈值：与 GeoCore.EPS 同源（各模块不再各写一套误差常量）
  const GEOM_EPS = (window.GeoCore && Number.isFinite(window.GeoCore.EPS)) ? window.GeoCore.EPS : 0.000000001;

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function fmt(n, digits = 2) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const f = Math.pow(10, digits);
    const r = Math.round(n * f) / f;
    return String(Object.is(r, -0) ? 0 : r);
  }

  const fmtCoord = (n) => fmt(n, 2);
  const px = (v) => Math.round(v * 100) / 100;

  function analyzeIrrInput(text) {
    const lines = text.split(/\n|;|；/).map((l) => l.trim()).filter(Boolean);
    let sawMarker = false;
    const found = [];

    const add = (expr) => {
      if (!expr || !/[√π]|sqrt/i.test(expr)) return;
      const diag = checkExactNumber(expr);
      found.push(Object.assign({ expr: expr.trim() }, diag));
    };

    for (const line of lines) {
      if (/[√π]|sqrt/i.test(line)) sawMarker = true;
      const norm = normalizeCommand(line).s;
      let matched = false;
      let m;
      if ((m = norm.match(/^(?:定点|点)?([A-Za-z])\(([^,]+),([^,]+)\)$/))) {
        matched = true;
        add(m[2]);
        add(m[3]);
      } else if ((m = norm.match(/^动点([A-Za-z])(?:自由)?\(([^,]+),([^,]+)\)$/))) {
        matched = true;
        add(m[2]);
        add(m[3]);
      } else if ((m = norm.match(/^(?:线段)?([A-Za-z])([A-Za-z])=(.+)$/))) {
        matched = true;
        add(m[3].replace(/(?:cm|厘米)$/i, ''));
      } else if ((m = norm.match(/^(?:圆|圆形)([A-Za-z])(?:半径|r)?=?(.+)$/))) {
        matched = true;
        add(m[2]);
      }
      if (!matched && /[√π]|sqrt/i.test(line)) {
        const open = (norm.match(/\(/g) || []).length;
        const close = (norm.match(/\)/g) || []).length;
        found.push({
          expr: line.trim(),
          ok: false,
          error: open !== close
            ? '括号不匹配，请补全坐标括号'
            : '命令格式不完整，支持 点A(√2,√3)、AB=√5、圆O√2'
        });
      }
    }

    const seen = new Set();
    const entries = [];
    for (const entry of found) {
      const key = entry.expr + '|' + (entry.ok ? entry.exact : entry.error);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entry);
    }
    return { sawMarker, entries };
  }

  function autoConvertSqrt() {
    const el = els.cmdInput;
    if (!el) return;
    const value = el.value;
    if (!/sqrt/i.test(value)) return;
    const cursor = el.selectionStart === null ? value.length : el.selectionStart;
    let newCursor = cursor;
    const replaced = value.replace(/sqrt/gi, (match, offset) => {
      if (offset + match.length <= cursor) newCursor -= match.length - 1;
      else if (offset < cursor && cursor < offset + match.length) newCursor = offset + 1;
      return '√';
    });
    el.value = replaced;
    if (typeof el.setSelectionRange === 'function') {
      el.setSelectionRange(newCursor, newCursor);
    }
  }

  const QUICK_SPECIAL_SHAPES = {
    rightTriangle: { keyword: '直角三角形', count: 3 },
    isoscelesTriangle: { keyword: '等腰三角形', count: 3 },
    equilateralTriangle: { keyword: '等边三角形', count: 3 },
    isoscelesRightTriangle: { keyword: '等腰直角三角形', count: 3 },
    rectangle: { keyword: '长方形', count: 4 },
    square: { keyword: '正方形', count: 4 },
    parallelogram: { keyword: '平行四边形', count: 4 },
    rhombus: { keyword: '菱形', count: 4 },
    trapezoid: { keyword: '梯形', count: 4 },
    rightTrapezoid: { keyword: '直角梯形', count: 4 },
    isoscelesTrapezoid: { keyword: '等腰梯形', count: 4 }
  };

  function nextPointName() {
    for (let i = 0; i < 26; i++) {
      const c = String.fromCharCode(65 + i);
      if (!state.points.has(c)) return c;
    }
    return '';
  }

  function nextPointNames(count, extraUsed) {
    const used = new Set(state.points.keys());
    if (extraUsed) for (const n of extraUsed) used.add(n);
    const out = [];
    for (let i = 0; i < 26 && out.length < count; i++) {
      const c = String.fromCharCode(65 + i);
      if (!used.has(c)) {
        out.push(c);
        used.add(c);
      }
    }
    return out;
  }

  function pointOptionsHtml(selected) {
    const names = [...state.points.keys()];
    return '<option value="">自动</option>' + names.map((n) =>
      `<option value="${n}"${n === selected ? ' selected' : ''}>${n}</option>`
    ).join('');
  }

  function circleOptionsHtml(selected) {
    const circles = state.shapes.filter((s) => s.type === 'circle');
    if (!circles.length) return '<option value="">请先画圆</option>';
    const counts = new Map();
    circles.forEach((c) => counts.set(c.center, (counts.get(c.center) || 0) + 1));
    // 存在同心圆时不预选，避免用户没留意就绑到其中一个
    const head = circles.some((c) => (counts.get(c.center) || 0) > 1)
      ? '<option value="">请选择圆</option>'
      : '';
    return head + circles.map((c) => {
      // 同心圆不唯一时取值带半径，要求用户明确指定
      const ambiguous = (counts.get(c.center) || 0) > 1;
      const value = ambiguous ? `${c.center}|${fmt(c.r)}` : c.center;
      const label = ambiguous ? `圆 ${c.center}（半径 ${fmt(c.r)}）` : `圆 ${c.center}`;
      return `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;
    }).join('');
  }

  function quickRow(label, inner) {
    return `<div class="qf-row"><span class="qf-label">${label}</span>${inner}</div>`;
  }

  function quickPointRow(label, id, circleOnly) {
    const kind = circleOnly ? 'circles' : 'points';
    const options = circleOnly ? circleOptionsHtml('') : pointOptionsHtml('');
    return quickRow(label, `<select id="${id}" class="qf-select" data-kind="${kind}">${options}</select>`);
  }

  function quickInput(id, placeholder, value) {
    return `<input id="${id}" class="qf-input" value="${value || ''}" placeholder="${placeholder || ''}">`;
  }

  function renderQuickForm() {
    if (!els.quickFields || !els.quickType) return;
    const type = els.quickType.value;
    const special = QUICK_SPECIAL_SHAPES[type];
    let html = '';
    if (type === 'point') {
      html += quickRow('点名', quickInput('qf-name', 'A', nextPointName()));
      html += quickRow('坐标', `<div class="qf-pair">${quickInput('qf-x', 'x，如 √2')}${quickInput('qf-y', 'y，如 π')}</div>`);
    } else if (type === 'segment' || type === 'line' || type === 'ray') {
      html += quickPointRow('端点1', 'qf-a');
      html += quickPointRow('端点2', 'qf-b');
    } else if (type === 'triangle') {
      html += quickPointRow('顶点1', 'qf-a');
      html += quickPointRow('顶点2', 'qf-b');
      html += quickPointRow('顶点3', 'qf-c');
    } else if (type === 'quad') {
      html += quickPointRow('顶点1', 'qf-a');
      html += quickPointRow('顶点2', 'qf-b');
      html += quickPointRow('顶点3', 'qf-c');
      html += quickPointRow('顶点4', 'qf-d');
    } else if (type === 'circle') {
      html += quickPointRow('圆心', 'qf-central');
      html += quickRow('半径', quickInput('qf-value', '3 或 √2'));
    } else if (type === 'chordPerp') {
      html += quickRow('半径', quickInput('qf-radius', '3'));
      html += quickRow('弦长', quickInput('qf-chord', '2√5'));
      html += '<div class="qf-note">自动生成圆心 O、弦 AB、半径 OC 和垂足 D；点名被占用时改用其他字母。</div>';
    } else if (special) {
      for (let i = 0; i < special.count; i++) {
        html += quickPointRow(`顶点${i + 1}`, 'qf-' + String.fromCharCode(97 + i));
      }
    } else if (type === 'freePoint') {
      html += quickRow('点名', quickInput('qf-name', 'P', nextPointName()));
      html += quickRow('坐标', `<div class="qf-pair">${quickInput('qf-x', 'x（可留空）')}${quickInput('qf-y', 'y（可留空）')}</div>`);
    } else if (type === 'onSeg' || type === 'onLine' || type === 'onRay') {
      html += quickRow('点名', quickInput('qf-name', 'P', nextPointName()));
      html += quickPointRow('点1', 'qf-a');
      html += quickPointRow('点2', 'qf-b');
    } else if (type === 'onCircle') {
      html += quickRow('点名', quickInput('qf-name', 'P', nextPointName()));
      html += quickPointRow('圆心', 'qf-central', true);
      if (!state.shapes.some((s) => s.type === 'circle')) {
        html += '<div class="qf-note">还没有圆，可先在关键字输入中画圆，或使用表单的“圆”。</div>';
      }
    } else if (type === 'lengthCond') {
      html += quickPointRow('端点1', 'qf-a');
      html += quickPointRow('端点2', 'qf-b');
      html += quickRow('长度', quickInput('qf-value', '5 或 √5'));
    } else if (type === 'angleCond') {
      html += quickPointRow('边点1', 'qf-a');
      html += quickPointRow('顶点', 'qf-v');
      html += quickPointRow('边点2', 'qf-b');
      html += quickRow('角度', quickInput('qf-value', '60'));
    } else if (type === 'equalSegCond') {
      html += quickPointRow('线段1点1', 'qf-a');
      html += quickPointRow('线段1点2', 'qf-b');
      html += quickPointRow('线段2点1', 'qf-c');
      html += quickPointRow('线段2点2', 'qf-d');
    } else if (type === 'equalArcCond') {
      html += quickPointRow('弧1点1', 'qf-a');
      html += quickPointRow('弧1点2', 'qf-b');
      html += quickPointRow('弧2点1', 'qf-c');
      html += quickPointRow('弧2点2', 'qf-d');
      html += '<div class="qf-note">四个点需要位于同一个圆上。</div>';
    }
    els.quickFields.innerHTML = html;
    els.quickMsg.innerHTML = '';
  }

  function quickValue(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  function quickPointValues(ids) {
    const values = ids.map((id) => quickValue(id).toUpperCase());
    const used = new Set(state.points.keys());
    for (const v of values) if (v) used.add(v);
    const blanks = values.filter((v) => !v).length;
    const fresh = nextPointNames(blanks, used);
    if (fresh.length < blanks) return { error: '点名 A–Z 已用完，请先删除部分点' };
    let idx = 0;
    return {
      values: values.map((v) => v || fresh[idx++])
    };
  }

  function buildQuickCommand() {
    const type = els.quickType.value;
    const special = QUICK_SPECIAL_SHAPES[type];
    if (type === 'point') {
      let name = quickValue('qf-name').toUpperCase();
      if (name && !/^[A-Z]$/.test(name)) return { error: '点名请用一个字母 A–Z' };
      name = name || nextPointName();
      if (!name) return { error: '点名已用完' };
      const x = quickValue('qf-x');
      const y = quickValue('qf-y');
      if ((x && !y) || (!x && y)) return { error: 'x、y 坐标需要同时填写' };
      return { cmd: x ? `点${name}(${x},${y})` : `点${name}` };
    }
    if (type === 'segment' || type === 'line' || type === 'ray') {
      const p = quickPointValues(['qf-a', 'qf-b']);
      if (p.error) return p;
      const kw = type === 'segment' ? '线段' : type === 'line' ? '直线' : '射线';
      return { cmd: `${kw}${p.values[0]}${p.values[1]}` };
    }
    if (type === 'triangle' || type === 'quad') {
      const ids = type === 'triangle' ? ['qf-a', 'qf-b', 'qf-c'] : ['qf-a', 'qf-b', 'qf-c', 'qf-d'];
      const p = quickPointValues(ids);
      if (p.error) return p;
      return { cmd: `${type === 'triangle' ? '三角形' : '四边形'}${p.values.join('')}` };
    }
    if (type === 'circle') {
      let center = quickValue('qf-central').toUpperCase();
      if (!center) {
        center = nextPointName();
        if (!center) return { error: '点名已用完' };
      }
      const r = quickValue('qf-value');
      if (!r) return { error: '请填写半径' };
      return { cmd: `圆${center}${r}` };
    }
    if (type === 'chordPerp') {
      const r = quickValue('qf-radius');
      const chord = quickValue('qf-chord');
      if (!r) return { error: '请填写半径' };
      if (!chord) return { error: '请填写弦长' };
      return { cmd: `垂径${r},${chord}` };
    }
    if (special) {
      const ids = [];
      for (let i = 0; i < special.count; i++) ids.push('qf-' + String.fromCharCode(97 + i));
      const p = quickPointValues(ids);
      if (p.error) return p;
      return { cmd: `${special.keyword}${p.values.join('')}` };
    }
    if (type === 'freePoint') {
      let name = quickValue('qf-name').toUpperCase();
      if (name && !/^[A-Z]$/.test(name)) return { error: '点名请用一个字母 A–Z' };
      name = name || nextPointName();
      if (!name) return { error: '点名已用完' };
      const x = quickValue('qf-x');
      const y = quickValue('qf-y');
      if ((x && !y) || (!x && y)) return { error: 'x、y 坐标需要同时填写' };
      return { cmd: x ? `动点${name}(${x},${y})` : `动点${name}` };
    }
    if (type === 'onSeg' || type === 'onLine' || type === 'onRay') {
      let name = quickValue('qf-name').toUpperCase();
      if (name && !/^[A-Z]$/.test(name)) return { error: '点名请用一个字母 A–Z' };
      name = name || nextPointName();
      if (!name) return { error: '点名已用完' };
      const p = quickPointValues(['qf-a', 'qf-b']);
      if (p.error) return p;
      const kw = type === 'onSeg' ? '在线段' : type === 'onLine' ? '在直线' : '在射线';
      return { cmd: `动点${name}${kw}${p.values[0]}${p.values[1]}上` };
    }
    if (type === 'onCircle') {
      let name = quickValue('qf-name').toUpperCase();
      if (name && !/^[A-Z]$/.test(name)) return { error: '点名请用一个字母 A–Z' };
      name = name || nextPointName();
      if (!name) return { error: '点名已用完' };
      const raw = quickValue('qf-central').toUpperCase();
      if (!raw) {
        const hasCircle = state.shapes.some((s) => s.type === 'circle');
        return { error: hasCircle ? '请选择要使用的圆（存在同心圆时需指定半径）' : '请先在表单中画一个圆' };
      }
      const parts = raw.split('|');
      const center = parts[0];
      const radius = parts[1];
      return { cmd: radius ? `动点${name}在圆${center}(${radius})上` : `动点${name}在圆${center}上` };
    }
    if (type === 'lengthCond') {
      const p = quickPointValues(['qf-a', 'qf-b']);
      if (p.error) return p;
      const value = quickValue('qf-value');
      if (!value) return { error: '请填写长度' };
      return { cmd: `${p.values[0]}${p.values[1]}=${value}` };
    }
    if (type === 'angleCond') {
      const p = quickPointValues(['qf-a', 'qf-v', 'qf-b']);
      if (p.error) return p;
      const value = quickValue('qf-value').replace(/[°度]$/, '');
      if (!value) return { error: '请填写角度' };
      return { cmd: `∠${p.values[0]}${p.values[1]}${p.values[2]}=${value}°` };
    }
    if (type === 'equalSegCond' || type === 'equalArcCond') {
      const p = quickPointValues(['qf-a', 'qf-b', 'qf-c', 'qf-d']);
      if (p.error) return p;
      if (type === 'equalSegCond') {
        return { cmd: `${p.values[0]}${p.values[1]}=${p.values[2]}${p.values[3]}` };
      }
      return { cmd: `弧${p.values[0]}${p.values[1]}=弧${p.values[2]}${p.values[3]}` };
    }
    return { error: '不支持的快速添加类型' };
  }

  function showQuickMessages(added, errors) {
    if (!els.quickMsg) return;
    let html = '';
    (added || []).slice(0, 3).forEach((t) => {
      html += `<div class="ok">${escapeHtml(t)}</div>`;
    });
    (errors || []).slice(0, 3).forEach((e) => {
      html += `<div class="err">${escapeHtml(e.line)}：${escapeHtml(e.error)}</div>`;
    });
    els.quickMsg.innerHTML = html;
  }

  function handleQuickAdd(allowRedefine, pendingCmd) {
    const built = typeof pendingCmd === 'string' ? { cmd: pendingCmd } : buildQuickCommand();
    if (built.error) {
      showQuickMessages([], [{ line: '快速添加', error: built.error }]);
      return;
    }
    const res = executeText(built.cmd, { label: '快速添加', allowRedefine: allowRedefine === true });
    if (!res.errors.length) {
      renderQuickForm();
      showQuickMessages(res.added, []);
      toast('已按表单添加');
    } else {
      showQuickMessages(res.added, res.errors);
      offerRedefine(res, els.quickMsg, () => handleQuickAdd(true, built.cmd));
      offerParamAuth(res, els.quickMsg);
      refresh();
    }
  }

  function refreshQuickSelectOptions() {
    if (!els.quickFields) return;
    for (const sel of els.quickFields.querySelectorAll('select.qf-select')) {
      const current = sel.value;
      const kind = sel.dataset.kind;
      if (kind === 'circles') sel.innerHTML = circleOptionsHtml(current);
      else sel.innerHTML = pointOptionsHtml(current);
    }
  }

  let nlPlan = null;

  let nlParserInstance = null;

  function getNlParser() {
    if (!nlParserInstance && window.GeoNL) {
      nlParserInstance = window.GeoNL.create({
        parseNumber: checkExactNumber,
        format: fmt
      });
    }
    return nlParserInstance;
  }

  function buildInscribedFigure(L, d) {
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];
    if (names.some((n) => state.points.has(n))) {
      return { error: '点名 A–F 已被占用，请先清空画布或更换描述中的点名。' };
    }
    const dMin = L * (2 - Math.sqrt(3));
    const dMax = L * ((3 - Math.sqrt(3)) / 2);
    if (d < dMin - GEOM_EPS || d > dMax + GEOM_EPS) {
      return { error: 'AD 超出该图形的有效范围。' };
    }
    const half = L / 2;
    const f = Math.sqrt(3) * (L - d) - d;
    const s = L - d / Math.sqrt(3);
    if (f < -GEOM_EPS || f > L + GEOM_EPS) {
      return { error: '当前 AD 无法让 F 落在线段 AC 上。' };
    }
    const ox = 0.5;
    const oy = 0.5;
    const coords = {
      A: { x: ox, y: oy },
      B: { x: ox + L, y: oy },
      C: { x: ox, y: oy + L },
      D: { x: ox + d, y: oy },
      F: { x: ox, y: oy + f },
      E: { x: ox + s, y: oy + L - s }
    };
    for (const name of names) {
      state.points.set(name, {
        name, type: 'fixed', x: coords[name].x, y: coords[name].y, color: DEFAULT_COLOR
      });
    }
    state.shapes.push({
      id: nextId(), type: 'polygon', pts: ['A', 'B', 'C'], color: DEFAULT_COLOR
    });
    for (const [a, b] of [['D', 'E'], ['E', 'F'], ['F', 'D']]) {
      state.shapes.push({
        id: nextId(), type: 'segment', a, b, color: DEFAULT_COLOR
      });
    }
    addConditionRecord({
      kind: 'givenLength', a: 'A', b: 'B', value: L, exact: exactFromValue(L) || fmt(L),
      t: 0.5, points: []
    });
    addConditionRecord({
      kind: 'givenLength', a: 'A', b: 'C', value: L, exact: exactFromValue(L) || fmt(L),
      t: 0.5, points: []
    });
    addConditionRecord({
      kind: 'rightAngle', v: 'A', a: 'B', b: 'C', label: '∠A=90°', points: []
    });
    addConditionRecord({
      kind: 'rightAngle', v: 'D', a: 'E', b: 'F', label: '∠EDF=90°', points: []
    });
    addConditionRecord({
      kind: 'givenAngle', v: 'F', a: 'E', b: 'D', value: 30,
      label: '∠EFD=30°', points: []
    });
    state.nlActive = { kind: 'inscribed', L, d, half };
    return { ok: true };
  }

  function updateInscribedNl(d) {
    const act = state.nlActive;
    if (!act || act.kind !== 'inscribed') return;
    const L = act.L;
    const dMin = L * (2 - Math.sqrt(3));
    const dMax = L * ((3 - Math.sqrt(3)) / 2);
    if (d < dMin || d > dMax) return;
    const f = Math.sqrt(3) * (L - d) - d;
    const s = L - d / Math.sqrt(3);
    const ox = 0.5;
    const oy = 0.5;
    const pos = {
      D: { x: ox + d, y: oy },
      F: { x: ox, y: oy + f },
      E: { x: ox + s, y: oy + L - s }
    };
    for (const name of Object.keys(pos)) {
      const p = state.points.get(name);
      if (!p) continue;
      p.x = pos[name].x;
      p.y = pos[name].y;
      delete p.exactX;
      delete p.exactY;
    }
    act.d = d;
    refresh();
  }

  function parseNaturalLanguage(text) {
    const parser = getNlParser();
    if (!parser) {
      return {
        hasError: true,
        error: '自然语言模块未加载',
        statements: [],
        recognized: { objects: [], conditions: [] },
        unresolved: [],
        hasBlocker: true
      };
    }
    return parser.parse(text);
  }

  function dedupeNlErrors(errors) {
    const out = [];
    for (const e of errors || []) {
      if (!out.some((x) => x.line === e.line && x.error === e.error)) out.push(e);
    }
    return out;
  }

  function emptyNlDoc() {
    return {
      version: window.GeoCore ? window.GeoCore.VERSION : '2.0.0',
      objects: [],
      constraints: [],
      constructions: [],
      settings: {},
      metadata: { name: '未命名项目' }
    };
  }

  function renderNlPreview(plan) {
    if (!els.nlPreview) return;
    els.nlPreview.classList.remove('hidden');
    let html = '';
    for (const st of plan.statements || []) {
      html += `<div class="nl-statement ${st.tone || 'ok'}">${escapeHtml(st.text)}</div>`;
    }
    if (plan.error) {
      html += `<div class="nl-statement err">${escapeHtml(plan.error)}</div>`;
    }
    if (plan.clearFirst) {
      html += '<div class="nl-statement warn">已勾选“先清空画布”：应用前会移除当前图形。</div>';
    }

    const objects = (plan.recognized && plan.recognized.objects) || [];
    const conditions = (plan.recognized && plan.recognized.conditions) || [];
    if (objects.length) {
      html += '<div class="nl-section-title">已识别对象</div><div class="nl-tags">';
      for (const obj of objects) {
        html += `<span class="nl-tag" title="${escapeHtml(obj.detail || '')}">${escapeHtml(obj.label || obj.name)}</span>`;
      }
      html += '</div>';
    }
    if (conditions.length) {
      html += '<div class="nl-section-title">已识别条件</div><div class="nl-tags">';
      for (const cond of conditions) {
        html += `<span class="nl-tag cond">${escapeHtml(cond.label)}</span>`;
      }
      html += '</div>';
    }
    if (plan.unresolved && plan.unresolved.length) {
      html += '<div class="nl-section-title err">未识别内容</div>';
      for (const item of plan.unresolved) {
        html += `<div class="nl-unresolved ${item.blocking ? 'blocking' : ''}">` +
          `<span>${escapeHtml(item.text)}</span>` +
          `<em>${escapeHtml(item.reason)}${item.blocking ? '（会阻止应用）' : '（不参与构造）'}</em>` +
          '</div>';
      }
    }
    const validation = plan.validationErrors || [];
    if (validation.length) {
      html += '<div class="nl-section-title err">应用前检查</div>';
      for (const e of validation) {
        html += `<div class="nl-statement err">${escapeHtml(e.line)}：${escapeHtml(e.error)}</div>`;
      }
    }
    if (plan.actions && plan.actions.length && !plan.hasError && !plan.hasBlocker && !validation.length) {
      html += `<div class="nl-section-title">将执行</div><div class="nl-tags">` +
        plan.actions.map((a) => `<span class="nl-tag action">${escapeHtml(a.raw || a.type)}</span>`).join('') +
        '</div>';
    }

    if (plan.params && plan.params.length) {
      for (const p of plan.params) {
        html += `<div class="nl-param">
          <div class="nl-param-head"><span>${escapeHtml(p.label)}</span><b id="nlParamVal">${fmt(p.value, 3)}</b></div>
          <input id="nlParamRange" type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${p.value}">
        </div>`;
      }
    }
    html += '<div id="nlStatus" class="nl-statement"></div>';
    els.nlPreview.innerHTML = html;
    els.nlApplyBtn.disabled = !!plan.hasError || !!plan.hasBlocker || validation.length > 0;
    const range = document.getElementById('nlParamRange');
    if (range && plan.params && plan.params[0]) {
      const p = plan.params[0];
      range.addEventListener('input', () => {
        p.value = Number(range.value);
        const val = document.getElementById('nlParamVal');
        if (val) val.textContent = fmt(p.value, 3);
        if (state.nlActive && state.nlActive.kind === 'inscribed') {
          updateInscribedNl(p.value);
        }
      });
      range.addEventListener('change', () => {
        pushHistory('调整内接图形参数', takeSnapshot());
        scheduleAutosave();
      });
    }
  }

  function handleNlParse() {
    state.nlActive = null;
    const plan = parseNaturalLanguage(els.nlInput.value);
    plan.actions = [];
    plan.validationErrors = [];
    plan.clearFirst = !!els.nlClear.checked;
    const validationDoc = plan.clearFirst ? emptyNlDoc() : getDocument();
    if (window.GeoNLActions && !plan.hasError) {
      const converted = window.GeoNLActions.toActions(plan, {
        doc: validationDoc,
        compileCommands: window.GeoDSL
          ? (commands) => window.GeoDSL.compileCommands(commands, validationDoc)
          : undefined
      });
      const validation = window.GeoNLActions.validate(
        plan,
        converted.actions,
        validationDoc,
        { parseNumber: checkExactNumber }
      );
      plan.actions = converted.actions;
      plan.validationErrors = dedupeNlErrors([].concat(converted.errors, validation.errors));
    }
    if (plan.hasError && !plan.validationErrors.length) {
      plan.validationErrors = [{ line: '自然语言', error: plan.error }];
    }
    nlPlan = plan;
    renderNlPreview(nlPlan);
  }

  function handleNlApply(allowRedefine, plan) {
    const target = plan || nlPlan;
    if (!target || target.hasError || target.hasBlocker) return;
    const authorized = allowRedefine === true;
    const clearFirst = !!els.nlClear.checked;
    const validationDoc = clearFirst ? emptyNlDoc() : getDocument();
    const converted = window.GeoNLActions
      ? window.GeoNLActions.toActions(target, {
        doc: validationDoc,
        compileCommands: window.GeoDSL
          ? (commands) => window.GeoDSL.compileCommands(commands, validationDoc)
          : undefined
      })
      : { actions: target.actions || [], errors: [] };
    const validation = window.GeoNLActions
      ? window.GeoNLActions.validate(target, converted.actions, validationDoc, { parseNumber: checkExactNumber })
      : { errors: [], warnings: [] };
    const checkErrors = dedupeNlErrors([].concat(converted.errors, validation.errors));
    if (checkErrors.length) {
      target.actions = converted.actions;
      target.validationErrors = checkErrors;
      renderNlPreview(target);
      const status = document.getElementById('nlStatus');
      if (status) {
        status.className = 'nl-statement err';
        status.textContent = checkErrors.map((e) => `${e.line}：${e.error}`).join('；');
      }
      toast('自然语言构造未通过应用前检查');
      return;
    }

    const actions = converted.actions;
    if (!actions.length) {
      const status = document.getElementById('nlStatus');
      if (status) {
        status.className = 'nl-statement warn';
        status.textContent = '没有可应用的构造。';
      }
      return;
    }

    let label = '自然语言构造';
    let successText = `已应用 ${actions.length} 条构造。`;
    if (target.kind === 'inscribed') {
      const d = target.params && target.params[0] ? target.params[0].value : 0;
      label = '自然语言构造：内接 30-60-90';
      successText = `已应用：内接 30-60-90，当前 AD=${fmt(d, 3)}。拖动滑块可实时改变图形。`;
    } else if (target.kind === 'chord') {
      label = '自然语言构造：弦与垂径';
      successText = '已应用：弦与垂径构造。';
    }

    const nlBefore = takeSnapshot();
    if (els.nlClear.checked) clearObjects();
    const res = executeActions(actions, {
      label,
      recordHistory: false,
      atomic: true,
      allowRedefine: authorized,
      beforeSnapshot: nlBefore
    });

    if (res.errors.length) {
      if (!res.rolledBack && nlBefore && window.GeoCore) window.GeoCore.restoreState(state, nlBefore);
      const status = document.getElementById('nlStatus');
      if (status) {
        status.className = 'nl-statement ' + (res.needConfirm ? 'warn' : 'err');
        status.textContent = res.errors.map((e) => `${e.line}：${e.error}`).join('；') +
          (res.needConfirm ? '；需要确认后才能改写已有点。' : '；已整批回滚，画布未改变。');
      }
      offerRedefine(res, status, () => handleNlApply(true, target));
      offerParamAuth(res, status);
      toast(res.needConfirm ? '改写已有点需要确认' : '自然语言构造失败，已整批回滚');
      return;
    }

    if (target.kind !== 'inscribed') state.nlActive = null;
    pushHistory(label, takeSnapshot());
    refresh();
    fitView(false);
    const leftovers = (target.unresolved || []).filter((x) => !x.blocking);
    if (leftovers.length) {
      successText += ` 未处理：${leftovers.map((x) => x.reason).join('；')}。`;
    }
    const status = document.getElementById('nlStatus');
    if (status) {
      status.className = 'nl-statement ' + (leftovers.length ? 'warn' : 'ok');
      status.textContent = successText;
    }
    toast(leftovers.length ? '已应用自然语言构造，部分内容未处理' : '已应用自然语言构造');
  }

  function updateCreateUI() {
    if (!els.createTools) return;
    const mode = state.create.mode;
    els.createTools.querySelectorAll('[data-create]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.create === mode);
    });
    const hasMode = !!mode;
    els.createCancel.classList.toggle('hidden', !hasMode);
    els.createFinish.classList.toggle('hidden', mode !== 'polygon');
    els.createFinish.disabled = state.create.points.length < 3;
    if (!hasMode) {
      els.createHint.classList.add('hidden');
      els.createHint.textContent = '';
      return;
    }
    els.createHint.classList.remove('hidden');
    if (mode === 'point') {
      els.createHint.textContent = '点击画布放置定点；点击已有点可选中';
    } else if (mode === 'segment') {
      els.createHint.textContent = state.create.points.length
        ? `已选起点 ${state.create.points[0]}，再点一个点或空白处`
        : '依次点击两个点或空白处连成线段';
    } else if (mode === 'polygon') {
      els.createHint.textContent = state.create.points.length
        ? `已选 ${state.create.points.join('、')}；按 Enter 或“完成”闭合`
        : '依次点击顶点，按 Enter 或“完成”闭合';
    } else if (mode === 'circle') {
      els.createHint.textContent = state.create.center
        ? `圆心 ${state.create.center}，点击半径位置`
        : '先点击圆心';
    }
  }

  function setCreateMode(mode) {
    const next = state.create.mode === mode ? null : mode;
    if (next && toolboxSession) dropToolboxSession(false);
    state.create = { mode: next, points: [], center: null, pointer: null };
    state.hoverVertex = null;
    state.snapHint = null;
    state.selection = null;
    els.stage.style.cursor = next ? 'crosshair' : 'grab';
    updateCreateUI();
    render();
  }

  function cancelCreateMode() {
    state.create = { mode: null, points: [], center: null, pointer: null };
    els.stage.style.cursor = 'grab';
    updateCreateUI();
    render();
  }

  function createMathPoint(sx, sy) {
    const m = toMath(sx, sy);
    if (state.settings.snapInt) {
      m.x = Math.round(m.x);
      m.y = Math.round(m.y);
    } else if (state.settings.snap) {
      m.x = Math.round(m.x * 2) / 2;
      m.y = Math.round(m.y * 2) / 2;
    }
    return m;
  }

  function createFixedPointAt(sx, sy) {
    const name = nextPointName();
    if (!name) {
      toast('点名 A–Z 已用完');
      return null;
    }
    const m = createMathPoint(sx, sy);
    const res = executeActions([{
      type: 'createPoint',
      name,
      x: m.x,
      y: m.y,
      raw: `画布放置点 ${name}`
    }], { label: `画布放置点 ${name}`, fitOnFirst: false });
    if (res.errors.length) {
      toast(res.errors[0].error);
      return null;
    }
    toast(`已放置点 ${name}(${fmt(m.x)}, ${fmt(m.y)})`);
    return name;
  }

  function pointAtOrCreate(sx, sy, pos) {
    const hit = findNearestPoint(sx, sy, pos);
    return hit ? hit.name : createFixedPointAt(sx, sy);
  }

  function applyCreateAction(action, label) {
    const res = executeActions([action], { label, fitOnFirst: false });
    if (res.errors.length) {
      toast(res.errors[0].error);
      return false;
    }
    toast(res.added[0] || '已创建');
    return true;
  }

  function finishCreatePolygon() {
    if (state.create.mode !== 'polygon') return;
    const pts = state.create.points;
    if (pts.length < 3) {
      toast('至少需要 3 个顶点');
      return;
    }
    applyCreateAction({
      type: 'createPolygon',
      points: pts.slice(),
      triangle: pts.length === 3,
      raw: `画布多边形 ${pts.join('')}`
    }, '画布创建多边形');
    state.create.points = [];
    updateCreateUI();
    render();
  }

  function handleCreateClick(sx, sy) {
    const mode = state.create.mode;
    if (!mode) return;
    const pos = computePositions();

    if (mode === 'point') {
      const hit = findNearestPoint(sx, sy, pos);
      if (hit) {
        state.selection = { kind: 'point', name: hit.name };
        refresh();
        return;
      }
      const name = createFixedPointAt(sx, sy);
      if (name) {
        state.selection = { kind: 'point', name };
        refresh();
      }
      return;
    }

    if (mode === 'segment') {
      const name = pointAtOrCreate(sx, sy, pos);
      if (!name) return;
      if (!state.create.points.length) {
        state.create.points = [name];
        updateCreateUI();
        refresh();
        return;
      }
      const start = state.create.points[0];
      if (start === name) {
        toast('请选择另一个点');
        return;
      }
      applyCreateAction({
        type: 'createSegment',
        a: start,
        b: name,
        raw: `画布线段 ${start}${name}`
      }, '画布创建线段');
      state.create.points = [];
      updateCreateUI();
      refresh();
      return;
    }

    if (mode === 'polygon') {
      const name = pointAtOrCreate(sx, sy, pos);
      if (!name) return;
      if (state.create.points.includes(name)) {
        if (name === state.create.points[0] && state.create.points.length >= 3) {
          finishCreatePolygon();
        } else {
          toast('该点已经在多边形中');
        }
        return;
      }
      state.create.points.push(name);
      updateCreateUI();
      refresh();
      return;
    }

    if (mode === 'circle') {
      if (!state.create.center) {
        const name = pointAtOrCreate(sx, sy, pos);
        if (!name) return;
        state.create.center = name;
        updateCreateUI();
        refresh();
        return;
      }
      const center = state.create.center;
      const C = pos.get(center);
      if (!C) {
        cancelCreateMode();
        return;
      }
      const hit = findNearestPoint(sx, sy, pos);
      let target = null;
      if (hit) {
        target = pos.get(hit.name);
      } else {
        target = createMathPoint(sx, sy);
      }
      if (!target) return;
      const r = window.GeoCore.dist(C, target);
      if (r < 0.2) {
        toast('半径太小，请点远一点');
        return;
      }
      applyCreateAction({
        type: 'createCircle',
        center,
        radius: r,
        exact: fmt(r, 10),
        raw: `画布圆 ${center}`
      }, '画布创建圆');
      state.create.center = null;
      updateCreateUI();
      refresh();
    }
  }

  function drawCreatePreview(pos) {
    const c = state.create;
    if (!c.mode) return '';
    const accent = '#4f46e5';
    const ring = (name) => {
      const p = pos.get(name);
      if (!p) return '';
      const s = screen(p);
      return `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="9" fill="none" stroke="${accent}" stroke-width="1.4" stroke-dasharray="3 3" opacity=".8"/>`;
    };
    const dash = (x1, y1, x2, y2) =>
      `<line x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}" stroke="${accent}" stroke-width="1.4" stroke-dasharray="4 4" opacity=".75"/>`;
    let out = '';

    if (c.mode === 'segment') {
      for (const n of c.points) out += ring(n);
      if (c.points.length && c.pointer) {
        const p = pos.get(c.points[0]);
        if (p) {
          const s = screen(p);
          out += dash(s.x, s.y, c.pointer.x, c.pointer.y);
        }
      }
    } else if (c.mode === 'polygon') {
      const screens = c.points.map((n) => pos.get(n)).filter(Boolean).map(screen);
      for (const n of c.points) out += ring(n);
      for (let i = 0; i + 1 < screens.length; i++) {
        out += dash(screens[i].x, screens[i].y, screens[i + 1].x, screens[i + 1].y);
      }
      if (screens.length && c.pointer) {
        const last = screens[screens.length - 1];
        out += dash(last.x, last.y, c.pointer.x, c.pointer.y);
      }
    } else if (c.mode === 'circle') {
      if (c.center) {
        const p = pos.get(c.center);
        if (p) {
          const s = screen(p);
          out += ring(c.center);
          if (c.pointer) {
            const r = Math.hypot(c.pointer.x - s.x, c.pointer.y - s.y);
            out += `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="${px(r)}" fill="none" stroke="${accent}" stroke-width="1.4" stroke-dasharray="4 4" opacity=".75"/>`;
            out += dash(s.x, s.y, c.pointer.x, c.pointer.y);
          }
        }
      }
    }
    return out;
  }

  function updateIrrHint() {
    if (!els.irrHint) return;
    const text = els.cmdInput.value;
    if (!text.trim() || !/[√π]|sqrt/i.test(text)) {
      els.irrHint.classList.add('hidden');
      els.irrHint.classList.remove('has-err');
      els.irrHint.innerHTML = '';
      return;
    }
    const { entries } = analyzeIrrInput(text);
    if (!entries.length) {
      els.irrHint.innerHTML =
        '<div class="irr-title">无理数输入提示</div>' +
        '<div class="irr-item hint">支持：点 A(√2, √3)、AB=√5、圆 O √2；也可写 2√3/2、π/2、1+√2。</div>';
      els.irrHint.classList.remove('has-err');
      els.irrHint.classList.remove('hidden');
      return;
    }
    const hasErr = entries.some((e) => !e.ok);
    let html = '<div class="irr-title">无理数识别</div>';
    entries.slice(0, 3).forEach((entry) => {
      if (entry.ok) {
        let text;
        if (entry.exact === entry.expr) {
          text = `${entry.expr} ≈ ${fmt(entry.value, 3)}`;
        } else if (/[√π]/.test(entry.exact)) {
          text = `${entry.expr} = ${entry.exact} ≈ ${fmt(entry.value, 3)}`;
        } else {
          text = `${entry.expr} = ${entry.exact}`;
        }
        html += `<div class="irr-item ok">${escapeHtml(text)}</div>`;
      } else {
        html += `<div class="irr-item err">${escapeHtml(entry.expr)}：${escapeHtml(entry.error)}</div>`;
      }
    });
    if (entries.length > 3) {
      html += `<div class="irr-item hint">另有 ${entries.length - 3} 个表达式</div>`;
    }
    els.irrHint.innerHTML = html;
    els.irrHint.classList.toggle('has-err', hasErr);
    els.irrHint.classList.remove('hidden');
  }

  function normalizeAngle(a) {
    while (a <= -Math.PI) a += Math.PI * 2;
    while (a > Math.PI) a -= Math.PI * 2;
    return a;
  }

  function nextId() {
    return 's' + (state.seq++);
  }

  function polygonKind(n) {
    if (n === 3) return '三角形';
    if (n === 4) return '四边形';
    return n + ' 边形';
  }

  function shapeTypeText(s) {
    return s.type === 'polygon' ? polygonKind(s.pts.length) : (SHAPE_TYPE[s.type] || '图形');
  }

  function shapeShortLabel(s) {
    switch (s.type) {
      case 'segment': return `线段 ${s.a}${s.b}`;
      case 'line': return `直线 ${s.a}${s.b}`;
      case 'ray': return `射线 ${s.a}${s.b}`;
      case 'polygon': {
        const special = s.shapeType ? SPECIAL_SHAPES[s.shapeType] : null;
        return `${special || polygonKind(s.pts.length)} ${s.pts.join('')}`;
      }
      case 'circle': return `圆 ${s.center}`;
      default: return '图形';
    }
  }

  function shapeTitle(s) {
    if (s.type === 'polygon') return s.pts.join('');
    if (s.type === 'circle') return `圆 ${s.center}`;
    return `${s.a}${s.b}`;
  }

  function isDraggablePoint(p) {
    return !!p && [
      'free', 'onSeg', 'onLine', 'onRay', 'onCircle',
      'dist', 'anglePt', 'equalSegPt', 'thales', 'isoPt', 'rectD', 'rhombusD'
    ].includes(p.type);
  }

  function shapeRefs(s) {
    if (s.type === 'polygon') return s.pts.slice();
    if (s.type === 'circle') return [s.center];
    return [s.a, s.b];
  }

  function pointRefs(p) {
    if (!p) return [];
    return [p.a, p.b, p.c, p.d, p.center, p.v, p.p, p.from].filter(Boolean);
  }

  function pointDependsOn(start, target, seen) {
    if (start === target) return true;
    const visited = seen || new Set();
    if (visited.has(start)) return false;
    visited.add(start);
    const p = state.points.get(start);
    if (!p) return false;
    return pointRefs(p).some((r) => pointDependsOn(r, target, visited));
  }

  function shapeIsDynamic(s) {
    return shapeRefs(s).some((n) => isDraggablePoint(state.points.get(n)));
  }

  function shapeBadge(s) {
    if (s.type === 'polygon' && s.shapeType) {
      return { text: SPECIAL_SHAPES[s.shapeType], dynamic: false };
    }
    const dyn = shapeIsDynamic(s);
    if (dyn) {
      if (s.type === 'segment') return { text: '动线', dynamic: true };
      if (s.type === 'polygon') return { text: '动形', dynamic: true };
      if (s.type === 'circle') return { text: '动圆', dynamic: true };
      return { text: '动态', dynamic: true };
    }
    return { text: shapeTypeText(s), dynamic: false };
  }

  function lengthKey(a, b) {
    return [a, b].sort().join('|');
  }

  function angleKey(v, a, b) {
    return `${v}:${[a, b].sort().join('-')}`;
  }

  /* ============================ 视图坐标 ============================ */

  function toScreenX(x) {
    return (x - state.view.cx) * state.view.scale + W / 2;
  }

  function toScreenY(y) {
    return H / 2 - (y - state.view.cy) * state.view.scale;
  }

  function screen(p) {
    return { x: toScreenX(p.x), y: toScreenY(p.y) };
  }

  function toMath(sx, sy) {
    return {
      x: (sx - W / 2) / state.view.scale + state.view.cx,
      y: state.view.cy - (sy - H / 2) / state.view.scale
    };
  }

  /* ============================ 函数图像（独立临时图层） ============================ */

  // 视口范围复用 toMath 得到，坐标转换直接透传 toScreenX/toScreenY，不复制公式
  function functionLayerContext() {
    return {
      width: W,
      height: H,
      xMin: toMath(0, 0).x,
      xMax: toMath(W, 0).x,
      toScreenX: toScreenX,
      toScreenY: toScreenY
    };
  }

  function hasVisibleFunctions() {
    return !!(functionSession && FN_PANEL && typeof functionSession.hasVisible === 'function' && functionSession.hasVisible());
  }

  function drawFunctionLayer() {
    if (!functionSession || !FN_PANEL || !FN_RENDER) return '';
    if (!hasVisibleFunctions()) return '';
    try {
      const ctx = functionLayerContext();
      const selectedKey = functionPanel && typeof functionPanel.getSelectedCandidateKey === 'function'
        ? functionPanel.getSelectedCandidateKey()
        : (typeof functionSession.getSelectedIntersectionKey === 'function'
          ? functionSession.getSelectedIntersectionKey()
          : null);
      if (typeof FN_PANEL.renderInteractiveLayer === 'function') {
        return FN_PANEL.renderInteractiveLayer(functionSession, ctx, FN_RENDER, {
          selectedKey: selectedKey,
          existingPoints: functionExistingPoints()
        });
      }
      return FN_PANEL.renderLayer(functionSession, ctx, FN_RENDER);
    } catch (err) {
      return '';
    }
  }

  function functionExistingPoints() {
    const pos = computePositions();
    const out = [];
    for (const [name, v] of pos) {
      if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
      const p = state.points.get(name);
      const item = { name: name, type: p && p.type ? p.type : 'point', x: v.x, y: v.y };
      if (p && typeof p.exactX === 'string' && p.exactX) item.exactX = p.exactX;
      if (p && typeof p.exactY === 'string' && p.exactY) item.exactY = p.exactY;
      out.push(item);
    }
    return out;
  }

  let functionEditBeforeSnapshot = null;

  function syncFunctionPanelIntersections() {
    const beforeSnapshot = functionEditBeforeSnapshot;
    functionEditBeforeSnapshot = null;
    if (!functionPanel || typeof functionPanel.refreshIntersections !== 'function') return;
    try {
      const options = beforeSnapshot && Array.isArray(beforeSnapshot.points)
        ? { beforePoints: beforeSnapshot.points }
        : undefined;
      functionPanel.refreshIntersections(options);
    } catch (err) { /* ignore */ }
  }

  function selectFunctionIntersection(key) {
    if (!functionSession || typeof key !== 'string' || !key) {
      return { ok: false, error: { code: 'INVALID_KEY', message: '无效交点' } };
    }
    if (functionPanel && typeof functionPanel.selectCandidate === 'function') {
      return functionPanel.selectCandidate(key);
    }
    const res = functionSession.selectIntersection(key);
    if (res.ok) render();
    return res;
  }

  // 仅通过标准 createPoint Action 创建几何点；在此之前的所有检查都只读，不写入 state
  function confirmFunctionPointCreation(preview) {
    if (!functionSession || !FN_PANEL) {
      return { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '函数模块未加载' } };
    }
    if (!preview || typeof preview !== 'object' || typeof preview.key !== 'string' || !preview.key) {
      return { ok: false, error: { code: 'INVALID_PREVIEW', message: '缺少有效的创建预览' } };
    }
    const candidate = functionSession.getIntersectionCandidate(preview.key);
    if (!candidate) {
      return { ok: false, error: { code: 'INTERSECTION_GONE', message: '交点已不存在（函数定义或显隐已变化），请重新选择' } };
    }
    if (typeof FN_PANEL.buildPointPreview !== 'function') {
      return { ok: false, error: { code: 'INTERNAL_INVARIANT', message: '创建预览校验接口未加载' } };
    }
    const freshCheck = FN_PANEL.buildPointPreview(candidate, {
      points: functionExistingPoints(),
      suggestedName: preview.name,
      scale: state.view.scale
    });
    if (!freshCheck.ok) return freshCheck;
    const fresh = freshCheck.preview;
    if (fresh.x !== preview.x || fresh.y !== preview.y ||
      fresh.exactXText !== preview.exactXText || fresh.exactYText !== preview.exactYText) {
      return { ok: false, error: { code: 'INTERSECTION_CHANGED', message: '函数定义已变化，交点坐标已改变，请重新生成预览' } };
    }
    if (fresh.name !== preview.name) {
      return { ok: false, error: { code: 'NAME_CHANGED', message: '可用点名已变化，请重新生成预览' } };
    }
    // 预览打开后若出现用户尚未看到的新近似重合风险，不得直接创建：返回最新预览要求再次确认
    const shownNear = new Set((Array.isArray(preview.nearPoints) ? preview.nearPoints : []).map((item) => item.name));
    const freshNear = Array.isArray(fresh.nearPoints) ? fresh.nearPoints : [];
    const newRiskNames = freshNear.map((item) => item.name).filter((name) => !shownNear.has(name));
    if (newRiskNames.length) {
      return {
        ok: false,
        error: {
          code: 'PREVIEW_RISK_CHANGED',
          message: '几何已变化并出现新的近似重合风险（已有点 ' + newRiskNames.join('、') + '），预览已刷新，请再次确认后再创建'
        },
        preview: fresh
      };
    }
    const actionRes = FN_PANEL.buildCreatePointAction(fresh);
    if (!actionRes.ok) return actionRes;
    const res = executeActions([actionRes.action], {
      label: '创建函数交点 ' + fresh.name,
      fitOnFirst: false
    });
    if (res.errors && res.errors.length) {
      const first = res.errors[0];
      return {
        ok: false,
        error: { code: 'CREATE_POINT_FAILED', message: first && first.error ? first.error : '创建几何点失败' }
      };
    }
    if (!res.changed) {
      return { ok: false, error: { code: 'CREATE_POINT_FAILED', message: '创建几何点未生效' } };
    }
    const point = state.points.get(fresh.name) || null;
    return {
      ok: true,
      name: fresh.name,
      point: point ? {
        name: point.name,
        type: point.type,
        x: point.x,
        y: point.y,
        exactX: point.exactX,
        exactY: point.exactY
      } : null,
      preview: fresh,
      warnings: fresh.warnings.slice(),
      action: actionRes.action,
      executed: res.executed,
      changed: res.changed
    };
  }

  function onStageFunctionPointerDown(ev) {
    if (!functionSession || !ev || !ev.target || typeof ev.target.closest !== 'function') return;
    const hit = ev.target.closest('[data-fn-intersection-key]');
    if (!hit) return;
    const keysAttr = (hit.getAttribute && (hit.getAttribute('data-fn-intersection-keys') || hit.getAttribute('data-fn-intersection-key'))) || '';
    const keys = String(keysAttr).split('|').filter(Boolean);
    if (!keys.length) return;
    if (typeof ev.preventDefault === 'function') ev.preventDefault();
    if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
    const selected = functionPanel && typeof functionPanel.getSelectedCandidateKey === 'function'
      ? functionPanel.getSelectedCandidateKey()
      : (typeof functionSession.getSelectedIntersectionKey === 'function'
        ? functionSession.getSelectedIntersectionKey()
        : null);
    let nextKey = keys[0];
    const idx = keys.indexOf(selected);
    if (idx >= 0 && keys.length > 1) nextKey = keys[(idx + 1) % keys.length];
    selectFunctionIntersection(nextKey);
  }

  function initFunctionPanel() {
    if (!functionSession || !FN_PANEL || functionPanel) return null;
    try {
      functionPanel = FN_PANEL.mount({
        session: functionSession,
        getPointContext: function () {
          return { points: functionExistingPoints(), suggestedName: nextPointName(), scale: state.view.scale };
        },
        onCreatePoint: function (preview) {
          return confirmFunctionPointCreation(preview);
        },
        onChange: function () {
          render();
        }
      });
    } catch (err) {
      functionPanel = null;
    }
    return functionPanel;
  }

  function resetFunctionSession() {
    if (functionSession) {
      try { functionSession.clear(); } catch (err) { /* ignore */ }
    }
    if (functionPanel && typeof functionPanel.reset === 'function') {
      try { functionPanel.reset(); } catch (err) { /* ignore */ }
    }
  }

  /* ============================ 点的坐标求解 ============================ */

  function lineIntersection(a, b, c, d) {
    const hit = window.GeoCore.lineIntersection(a, b, c, d);
    return hit && hit.ok ? hit.point : null;
  }

  function angleDeg(v, a, b) {
    return window.GeoCore.angleDeg(v, a, b);
  }

  function computePositions() {
    if (!window.GeoSolver) return new Map();
    return window.GeoSolver.solve(state.points, window.GeoCore);
  }

  /* ============================ 创建图形 ============================ */

  function autoSlot() {
    const occupied = [];
    for (const p of state.points.values()) {
      if (p.type === 'fixed' || p.type === 'free') occupied.push([p.x, p.y]);
    }
    for (const s of AUTO_SLOTS) {
      if (!occupied.some(([x, y]) => Math.abs(x - s[0]) < 1e-6 && Math.abs(y - s[1]) < 1e-6)) {
        return { x: s[0], y: s[1] };
      }
    }
    return { x: 0, y: -4 };
  }

  function ensurePoint(name, created, preferOrigin) {
    const p = state.points.get(name);
    if (p) return p;
    let pos;
    if (preferOrigin) {
      const originUsed = [...state.points.values()].some((q) =>
        (q.type === 'fixed' || q.type === 'free') && Math.abs(q.x) < 1e-6 && Math.abs(q.y) < 1e-6
      );
      pos = originUsed ? autoSlot() : { x: 0, y: 0 };
    } else {
      pos = autoSlot();
    }
    const np = {
      name,
      type: 'fixed',
      x: pos.x,
      y: pos.y,
      manual: false,
      color: DEFAULT_COLOR
    };
    state.points.set(name, np);
    // 记录“本批次内由 ensure 补出的点”，但不覆盖快照里已有历史点的判定
    if (batchPointSnapshot) batchEnsured.add(name);
    if (created) created.push(name);
    return np;
  }

  /* 点来源：批次快照优先，确保 ensure 不会把历史点误判成本批次新建 */
  function markBatchCreated(name) {
    if (batchPointSnapshot) batchCreatedByAction.add(name);
  }

  function pointSourceOf(name) {
    const before = batchPointSnapshot ? batchPointSnapshot.get(name) : null;
    if (before) {
      return {
        origin: 'history',
        priorType: before.type,
        priorManual: before.manual
      };
    }
    if (batchCreatedByAction.has(name)) return { origin: 'batch-created', priorType: null, priorManual: false };
    if (batchEnsured.has(name)) return { origin: 'ensure-referenced', priorType: null, priorManual: false };
    return { origin: 'batch-created', priorType: null, priorManual: false };
  }

  function beginBatchSourceTracking() {
    const snapshot = new Map();
    for (const [name, p] of state.points) {
      snapshot.set(name, {
        type: p.type,
        manual: p.manual === true
      });
    }
    batchPointSnapshot = snapshot;
    batchCreatedByAction.clear();
    batchEnsured.clear();
    batchRedefinePlans = [];
    batchGivenAngleIds = [];
  }

  function endBatchSourceTracking() {
    batchPointSnapshot = null;
    batchCreatedByAction.clear();
    batchEnsured.clear();
    batchRedefinePlans = [];
    batchGivenAngleIds = [];
  }

  function createdNote(created) {
    if (!created || !created.length) return '';
    return `（自动创建点 ${[...new Set(created)].join('、')}）`;
  }

  function circlesAtCenter(center) {
    return state.shapes.filter((s) => s.type === 'circle' && s.center === center);
  }

  function initialCircleTheta(circle) {
    const pos = computePositions();
    const O = pos.get(circle.center);
    const used = [];
    if (O) {
      for (const [name] of state.points) {
        if (name === circle.center) continue;
        const v = pos.get(name);
        if (!v) continue;
        if (Math.abs(window.GeoCore.dist(v, O) - circle.r) < 0.02) {
          used.push(Math.atan2(v.y - O.y, v.x - O.x));
        }
      }
    }
    const slots = [
      Math.PI / 3, 2 * Math.PI / 3, Math.PI, 4 * Math.PI / 3, 5 * Math.PI / 3,
      0, Math.PI / 6, 5 * Math.PI / 6, 7 * Math.PI / 6, 11 * Math.PI / 6,
      Math.PI / 2, 3 * Math.PI / 2
    ];
    for (const s of slots) {
      if (!used.some((a) => Math.abs(normalizeAngle(a - s)) < 0.22)) return s;
    }
    return slots[0];
  }

  function initialSegmentT(a, b) {
    const used = [];
    for (const p of state.points.values()) {
      if ((p.type === 'onSeg' || p.type === 'onLine' || p.type === 'onRay') &&
        p.a === a && p.b === b) used.push(p.t);
    }
    const slots = [0.5, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6, 0.1, 0.9];
    for (const s of slots) {
      if (!used.some((t) => Math.abs(t - s) < 0.06)) return s;
    }
    return 0.5;
  }

  /* ============================ 约束点工具 ============================ */

  function pointDefRefs(def) {
    return [def.a, def.b, def.c, def.d, def.center, def.v, def.p, def.from].filter(Boolean);
  }

  function samePointDef(p, def) {
    if (!p || p.type !== def.type) return false;
    const keys = ['a', 'b', 'c', 'd', 'center', 'v', 'p', 'from'];
    return keys.every((k) => (p[k] || null) === (def[k] || null));
  }

  function validatePointDef(name, def, allowTypes, extraNames) {
    const allowed = allowTypes || [];
    const planned = new Set(state.points.keys());
    if (extraNames) extraNames.forEach((n) => planned.add(n));
    const p = state.points.get(name);
    if (p) {
      const src = pointSourceOf(name);
      const same = samePointDef(p, def);
      // 判定依据是“批次开始时的来源”：本批次内已被别的条件改过的点，仍按历史来源处理
      const manual = src.origin === 'history' ? !!src.priorManual : p.manual === true;
      const historyFixed = src.origin === 'history' && (src.priorType === 'fixed' || src.priorType === 'free');
      const protectedPoint = manual || historyFixed;
      if (protectedPoint && !same && !allowRedefineInBatch) {
        batchRedefinePlans.push({ point: name, def, kind: manual ? 'manual' : 'history-upgrade', priorType: src.priorType || p.type });
        const label = manual
          ? `手动放置的${p.type === 'free' ? '自由动点' : '定点'}`
          : '批次前已有的定点（历史模型）';
        return REDEFINE_PREFIX + `点 ${name} 是${label}，改为约束点会移动它并覆盖当前坐标。`;
      }
      if (!protectedPoint && !['fixed', 'free'].includes(p.type) && !allowed.includes(p.type) && !same) {
        return `点 ${name} 已由${POINT_TYPE[p.type] || '其他关系'}确定，不能再添加冲突条件`;
      }
    }
    for (const r of pointDefRefs(def)) {
      if (!planned.has(r)) return `依赖点 ${r} 不存在`;
      if (r === name) return '条件会造成循环依赖';
      if (state.points.has(r) && pointDependsOn(r, name)) return '条件会造成循环依赖';
    }
    return null;
  }

  function setPointDef(name, def) {
    let p = state.points.get(name);
    if (!p) {
      p = { name, color: DEFAULT_COLOR };
      state.points.set(name, p);
    }
    const color = p.color || DEFAULT_COLOR;
    for (const k of Object.keys(p)) {
      if (k !== 'name' && k !== 'color') delete p[k];
    }
    Object.assign(p, def, { name, color });
    // 来源随定义变化：被约束接管 → 自动点；释放成自由动点 → 交回用户
    p.manual = def.type === 'free';
    return p;
  }

  function ensureBasePoint(name, pos) {
    const p = state.points.get(name);
    if (p) return p;
    const np = {
      name,
      type: 'free',
      x: pos.x,
      y: pos.y,
      manual: false,
      color: DEFAULT_COLOR
    };
    state.points.set(name, np);
    return np;
  }

  function freePointAtCurrent(name) {
    const p = state.points.get(name);
    if (!p) return;
    const v = computePositions().get(name);
    if (!v) return;
    setPointDef(name, { type: 'free', x: v.x, y: v.y });
  }

  function findPolygonByPoints(pts) {
    const sig = pts.slice().sort().join('');
    return state.shapes.find((s) =>
      s.type === 'polygon' && s.pts.length === pts.length && s.pts.slice().sort().join('') === sig
    );
  }

  function conditionById(id) {
    return state.conditions.find((c) => c.id === id);
  }

  function conditionRefs(c) {
    if (c.kind === 'length') return [c.a, c.b];
    if (c.kind === 'givenLength') return [c.a, c.b];
    if (c.kind === 'angle') return [c.a, c.v, c.b];
    if (c.kind === 'givenAngle') return [c.v, c.a, c.b];
    if (c.kind === 'rightAngle') return [c.v, c.a, c.b];
    if (c.kind === 'equalSeg') return [c.a, c.b, c.c, c.d];
    if (c.kind === 'equalArc') return [c.center, c.a, c.b, c.c, c.d];
    if (c.kind === 'parallel' || c.kind === 'perpendicular') return [c.a, c.b, c.c, c.d];
    if (c.kind === 'shape') return c.pts.slice();
    return [];
  }

  function removeConditionInternal(c, freePoints) {
    state.conditions = state.conditions.filter((x) => x.id !== c.id);
    if (c.kind === 'shape' && c.polyId) {
      const poly = state.shapes.find((s) => s.id === c.polyId);
      if (poly && !state.conditions.some((x) => x.kind === 'shape' && x.polyId === poly.id)) {
        poly.shapeType = null;
      }
    }
    if (freePoints) {
      for (const n of c.points || []) freePointAtCurrent(n);
    }
  }

  function pruneConditions(dead) {
    const removed = [];
    state.conditions = state.conditions.filter((c) => {
      const refs = conditionRefs(c).concat(c.points || []);
      if (refs.some((n) => dead.has(n))) {
        removed.push(c);
        return false;
      }
      return true;
    });
    for (const c of removed) {
      if (c.kind === 'shape' && c.polyId) {
        const poly = state.shapes.find((s) => s.id === c.polyId);
        if (poly && !state.conditions.some((x) => x.kind === 'shape' && x.polyId === poly.id)) {
          poly.shapeType = null;
        }
      }
      for (const n of c.points || []) {
        if (!dead.has(n) && state.points.has(n)) freePointAtCurrent(n);
      }
    }
  }

  function deleteCondition(id) {
    const c = conditionById(id);
    if (!c) return;
    const insideBatch = !!actionBatchContext;
    removeConditionInternal(c, true);
    if (insideBatch) return;
    // 直接调用（非 Action 批处理）时同样要重新验证：删除条件会改变约束闭环
    validateGeometry();
    refresh();
    pushHistory(`移除条件：${conditionLabel(c)}`, takeSnapshot());
    toast(`已移除条件：${conditionLabel(c)}`);
  }

  function segmentExactHint(a, b) {
    const c = state.conditions.find((x) =>
      x.kind === 'length' && (
        (x.a === a && x.b === b) || (x.a === b && x.b === a)
      )
    );
    return c && c.exact ? c.exact : null;
  }

  function conditionLabel(c) {
    switch (c.kind) {
      case 'length':
        return `${c.a}${c.b} = ${c.exact || fmt(c.value)}`;
      case 'givenLength':
        return `${c.a}${c.b} = ${c.exact || fmt(c.value)}`;
      case 'angle':
        return `∠${c.a}${c.v}${c.b} = ${fmt(c.value, 1)}°`;
      case 'givenAngle':
        return c.label || `∠${c.a}${c.v}${c.b} = ${fmt(c.value, 1)}°`;
      case 'rightAngle':
        return c.label || '垂直';
      case 'equalSeg':
        return `${c.a}${c.b} = ${c.c}${c.d}`;
      case 'equalArc':
        return `弧${c.a}${c.b} = 弧${c.c}${c.d}`;
      case 'parallel':
        return `${c.a}${c.b} ∥ ${c.c}${c.d}`;
      case 'perpendicular':
        return `${c.a}${c.b} ⊥ ${c.c}${c.d}`;
      case 'shape':
        return `${SPECIAL_SHAPES[c.shapeType]} ${c.pts.join('')}`;
      default:
        return '条件';
    }
  }

  function shapeSatisfied(type, pts, pos) {
    const P = pts.map((n) => pos.get(n));
    if (P.some((p) => !p)) return false;
    const d = (i, j) => window.GeoCore.dist(P[i], P[j]);
    const rightAt = (v, a, b) => Math.abs(angleDeg(P[v], P[a], P[b]) - 90) < 0.25;
    const parallel = (i, j, k, l) => window.GeoCore.isParallel(P[i], P[j], P[k], P[l], 0.002);
    const eq = (a, b) => Math.abs(a - b) < 0.02;

    if (type === 'rightTriangle') return rightAt(1, 0, 2);
    if (type === 'isoscelesTriangle') return eq(d(0, 1), d(0, 2));
    if (type === 'isoscelesRightTriangle') {
      return eq(d(0, 1), d(0, 2)) && rightAt(0, 1, 2);
    }
    if (type === 'equilateralTriangle') {
      return eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 0));
    }
    if (type === 'rectangle') {
      return rightAt(0, 1, 3) && rightAt(1, 0, 2) && rightAt(2, 1, 3) && rightAt(3, 0, 2);
    }
    if (type === 'square') {
      return rightAt(0, 1, 3) && rightAt(1, 0, 2) && rightAt(2, 1, 3) && rightAt(3, 0, 2) &&
        eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 3)) && eq(d(2, 3), d(3, 0));
    }
    if (type === 'parallelogram') {
      return parallel(0, 1, 3, 2) && parallel(1, 2, 0, 3) &&
        eq(d(0, 1), d(3, 2)) && eq(d(1, 2), d(0, 3));
    }
    if (type === 'rhombus') {
      return eq(d(0, 1), d(1, 2)) && eq(d(1, 2), d(2, 3)) && eq(d(2, 3), d(3, 0));
    }
    if (type === 'trapezoid') return parallel(0, 1, 3, 2);
    if (type === 'rightTrapezoid') {
      return parallel(0, 1, 3, 2) && rightAt(0, 1, 3) && rightAt(3, 0, 2);
    }
    if (type === 'isoscelesTrapezoid') {
      return parallel(0, 1, 3, 2) && eq(d(0, 3), d(1, 2));
    }
    return false;
  }

  function conditionSatisfied(c, pos) {
    const get = (n) => pos.get(n);
    if (c.kind === 'length') {
      const A = get(c.a);
      const B = get(c.b);
      if (!A || !B) return false;
      return Math.abs(window.GeoCore.dist(A, B) - c.value) < 0.005;
    }
    if (c.kind === 'givenLength') {
      const A = get(c.a);
      const B = get(c.b);
      if (!A || !B) return false;
      return Math.abs(window.GeoCore.dist(A, B) - c.value) < 0.01;
    }
    if (c.kind === 'rightAngle') {
      const V = get(c.v);
      const A = get(c.a);
      const B = get(c.b);
      if (!V || !A || !B) return false;
      return Math.abs(angleDeg(V, A, B) - 90) < 0.3;
    }
    if (c.kind === 'givenAngle') {
      const V = get(c.v);
      const A = get(c.a);
      const B = get(c.b);
      if (!V || !A || !B) return false;
      return Math.abs(angleDeg(V, A, B) - c.value) < 0.3;
    }
    if (c.kind === 'angle') {
      const A = get(c.a);
      const V = get(c.v);
      const B = get(c.b);
      if (!A || !V || !B) return false;
      return Math.abs(angleDeg(V, A, B) - c.value) < 0.2;
    }
    if (c.kind === 'equalSeg') {
      const A = get(c.a);
      const B = get(c.b);
      const C = get(c.c);
      const D = get(c.d);
      if (!A || !B || !C || !D) return false;
      const l1 = window.GeoCore.dist(A, B);
      const l2 = window.GeoCore.dist(C, D);
      return Math.abs(l1 - l2) < 0.005;
    }
    if (c.kind === 'equalArc') {
      const circle = state.shapes.find((s) => s.id === c.circleId);      if (!circle) return false;
      const O = get(c.center);
      const A = get(c.a);
      const B = get(c.b);
      const C = get(c.c);
      const D = get(c.d);
      if (!O || !A || !B || !C || !D) return false;
      const onCircle = [A, B, C, D].every((P) =>
        Math.abs(window.GeoCore.dist(P, O) - circle.r) < 0.04
      );
      if (!onCircle) return false;
      const tA = Math.atan2(A.y - O.y, A.x - O.x);
      const tB = Math.atan2(B.y - O.y, B.x - O.x);
      const tC = Math.atan2(C.y - O.y, C.x - O.x);
      const tD = Math.atan2(D.y - O.y, D.x - O.x);
      const d1 = Math.abs(normalizeAngle(tB - tA));
      const d2 = Math.abs(normalizeAngle(tD - tC));
      return Math.abs(d1 - d2) < 0.015;
    }
    if (c.kind === 'parallel' || c.kind === 'perpendicular') {
      const A = get(c.a);
      const B = get(c.b);
      const C = get(c.c);
      const D = get(c.d);
      if (!A || !B || !C || !D) return false;
      if (c.kind === 'parallel') {
        return GeoCore.isParallel(A, B, C, D, 2e-3);
      }
      return GeoCore.isPerpendicular(A, B, C, D, 2e-3);
    }
    if (c.kind === 'shape') return shapeSatisfied(c.shapeType, c.pts, pos);
    return true;
  }

  /* ============================ 命令解析 ============================ */

  const COLOR_SUFFIX_RE = new RegExp(
    '(' + Object.keys(COLOR_WORDS).sort((a, b) => b.length - a.length).join('|') + ')\\s*$',
    'i'
  );

  function normalizeCommand(raw) {
    let s = raw.trim()
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/，/g, ',')
      .replace(/：/g, ':')
      .replace(/；/g, ';')
      .replace(/　/g, ' ')
      .replace(/[－—–]/g, '-')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[＋]/g, '+')
      .replace(/[＝]/g, '=')
      .replace(/．/g, '.');
    let color = null;
    const m = s.match(COLOR_SUFFIX_RE);
    if (m) {
      const key = m[1].toLowerCase();
      const colorKey = COLOR_WORDS[m[1]] || COLOR_WORDS[key] || null;
      color = colorKey ? (COLOR_KEY_HEX[colorKey] || null) : null;
      if (color) s = s.slice(0, m.index);
    }
    s = s.replace(/\s+/g, '');
    return { s, color };
  }

  function createTwoPointShape(type, rawA, rawB, color) {
    const a = rawA.toUpperCase();
    const b = rawB.toUpperCase();
    if (a === b) return { error: '需要两个不同的点' };
    const created = [];
    ensurePoint(a, created);
    ensurePoint(b, created);
    const typeLabel = type === 'segment' ? '线段' : type === 'line' ? '直线' : '射线';
    if (state.shapes.some((s) => {
      if (s.type !== type) return false;
      return (s.a === a && s.b === b) || (s.a === b && s.b === a);
    })) {
      return { error: `${typeLabel} ${a}${b} 已存在` };
    }
    state.shapes.push({
      id: nextId(), type, a, b, color: color || DEFAULT_COLOR
    });
    return { message: `${typeLabel} ${a}${b}${createdNote(created)}` };
  }

  /* ============================ 条件构造 ============================ */

  function nextCondId() {
    return 'c' + (state.condSeq++);
  }

  function addConditionRecord(cond) {
    const c = Object.assign({ id: nextCondId() }, cond);
    state.conditions.push(c);
    return c;
  }

  function addLengthCondition(a, b, value, exactText) {
    if (!(value > 0) || !Number.isFinite(value)) return { error: '线段长度要大于 0' };
    if (a === b) return { error: '线段需要两个不同的点' };
    // 同一线段（字母顺序无关）已有定长时不得静默覆盖：值相同视为重复，值不同按冲突报错
    const existing = state.conditions.find((c) => c.kind === 'length' &&
      ((c.a === a && c.b === b) || (c.a === b && c.b === a)));
    if (existing) {
      const oldText = existing.exact || fmt(existing.value);
      if (Math.abs(existing.value - value) <= GEOM_EPS) {
        return { message: `线段 ${a}${b} 已有长度条件 ${oldText}，未重复添加` };
      }
      return {
        error: `线段 ${a}${b} 已有长度条件 ${oldText}，与新的 ${exactText || fmt(value)} 冲突；` +
          '请先移除原来的定长条件再设置。'
      };
    }
    ensurePoint(a);
    ensurePoint(b);
    const pos = computePositions();
    const A = pos.get(a);
    const B = pos.get(b);
    if (!A || !B) return { error: '点坐标暂时无法确定' };
    const theta = window.GeoCore.dist(A, B) < GEOM_EPS
      ? 0
      : Math.atan2(B.y - A.y, B.x - A.x);
    const def = { type: 'dist', center: a, radius: value, theta };
    const err = validatePointDef(b, def);
    if (err) return { error: err };
    setPointDef(b, def);
    addConditionRecord({ kind: 'length', a, b, value, exact: exactText, points: [b] });
    return { message: `条件：${a}${b} = ${exactText || fmt(value)}（点 ${b} 可沿圆周拖动）` };
  }

  function addAngleCondition(a, v, b, value) {
    if (!(value > 0) || value >= 180) return { error: '角度要在 0° 到 180° 之间' };
    if (a === v || v === b || a === b) return { error: '角需要三个不同的点' };
    const existing = state.conditions.find((c) => c.kind === 'angle' && c.a === a && c.v === v && c.b === b);
    ensurePoint(a);
    ensurePoint(v);
    ensurePoint(b);
    const pos = computePositions();
    const A = pos.get(a);
    const V = pos.get(v);
    const B = pos.get(b);
    if (!A || !V || !B) return { error: '点坐标暂时无法确定' };
    const cross = window.GeoCore.cross(A.x - V.x, A.y - V.y, B.x - V.x, B.y - V.y);
    const side = cross >= 0 ? 1 : -1;
    let r = window.GeoCore.dist(V, B);
    if (r < 0.2) r = 2;
    const def = {
      type: 'anglePt', v, p: a, r,
      angle: value * Math.PI / 180, side
    };
    const err = validatePointDef(b, def);
    if (err) return { error: err };
    setPointDef(b, def);
    if (existing) existing.value = value;
    else addConditionRecord({ kind: 'angle', a, v, b, value, points: [b] });
    return { message: `条件：∠${a}${v}${b} = ${fmt(value, 1)}°（点 ${b} 被约束在定角边上）` };
  }

  function addEqualSegCondition(a, b, c, d) {
    if (a === b || c === d) return { error: '线段需要两个不同的点' };
    const sig1 = [a, b].sort().join('');
    const sig2 = [c, d].sort().join('');
    if (sig1 === sig2) return { error: '两条线段不能是同一条' };
    ensurePoint(a);
    ensurePoint(b);
    ensurePoint(c);
    ensurePoint(d);
    const pos = computePositions();
    const A = pos.get(a);
    const B = pos.get(b);
    const C = pos.get(c);
    const D = pos.get(d);
    if (!A || !B || !C || !D) return { error: '点坐标暂时无法确定' };
    if (window.GeoCore.dist(A, B) < GEOM_EPS) return { error: '第一条线段长度不能为 0' };
    const theta = window.GeoCore.dist(C, D) < GEOM_EPS
      ? Math.atan2(B.y - A.y, B.x - A.x)
      : Math.atan2(D.y - C.y, D.x - C.x);
    const def = { type: 'equalSegPt', a, b, c, theta };
    const existing = state.conditions.find((x) =>
      x.kind === 'equalSeg' && x.a === a && x.b === b && x.c === c && x.d === d
    );
    const err = validatePointDef(d, def);
    if (err) return { error: err };
    setPointDef(d, def);
    if (!existing) addConditionRecord({ kind: 'equalSeg', a, b, c, d, points: [d] });
    return { message: `条件：${a}${b} = ${c}${d}（点 ${d} 与 ${a}${b} 保持等长）` };
  }

  function findArcCircle(a, b, c, d) {
    const pos = computePositions();
    for (const s of state.shapes) {
      if (s.type !== 'circle') continue;
      const O = pos.get(s.center);
      if (!O) continue;
      const names = [a, b, c, d];
      const all = names.every((n) => {
        const P = pos.get(n);
        return P && Math.abs(window.GeoCore.dist(P, O) - s.r) <= 0.04;
      });
      if (all) return s;
    }
    return null;
  }

  function addEqualArcCondition(a, b, c, d) {
    if ([a, b, c, d].some((n, i, arr) => arr.indexOf(n) !== i)) {
      return { error: '等弧条件需要四个不同的点' };
    }
    for (const n of [a, b, c, d]) {
      if (!state.points.has(n)) return { error: `点 ${n} 不存在，请先在圆上创建点` };
    }
    const circle = findArcCircle(a, b, c, d);
    if (!circle) {
      return { error: '四个点必须在同一个圆上；请先画圆，并用圆上的点' };
    }
    const pos = computePositions();
    const O = pos.get(circle.center);
    const A = pos.get(a);
    const B = pos.get(b);
    const C = pos.get(c);
    const D = pos.get(d);
    if (!O || !A || !B || !C || !D) return { error: '点坐标暂时无法确定' };
    const tA = Math.atan2(A.y - O.y, A.x - O.x);
    const tB = Math.atan2(B.y - O.y, B.x - O.x);
    const tC = Math.atan2(C.y - O.y, C.x - O.x);
    const tD = Math.atan2(D.y - O.y, D.x - O.x);
    const delta = normalizeAngle(tB - tA);
    if (Math.abs(delta) < 1e-4) return { error: '弧 AB 不能为 0' };
    const cand1 = normalizeAngle(tC + Math.abs(delta));
    const cand2 = normalizeAngle(tC - Math.abs(delta));
    const d1 = Math.abs(normalizeAngle(cand1 - tD));
    const d2 = Math.abs(normalizeAngle(cand2 - tD));
    const side = d1 <= d2 ? 1 : -1;
    const def = {
      type: 'equalArcPt', center: circle.center,
      a, b, c, radius: circle.r, side
    };
    const dp = state.points.get(d);
    if (dp && dp.type === 'onCircle' && dp.center !== circle.center) {
      return { error: `点 ${d} 不在圆 ${circle.center} 上` };
    }
    const err = validatePointDef(d, def, ['onCircle']);
    if (err) return { error: err };
    const existing = state.conditions.find((x) =>
      x.kind === 'equalArc' && x.a === a && x.b === b && x.c === c && x.d === d
    );
    setPointDef(d, def);
    if (existing) {
      existing.circleId = circle.id;
      existing.center = circle.center;
    } else {
      addConditionRecord({
        kind: 'equalArc', a, b, c, d,
        center: circle.center, circleId: circle.id,
        points: [d]
      });
    }
    return { message: `条件：弧${a}${b} = 弧${c}${d}（点 ${d} 由等弧条件确定）` };
  }

  const SHAPE_DEF = {
    rightTriangle: {
      count: 3, bases: [0, 2],
      defaults: { 0: [-4, -2], 2: [4, -2] }
    },
    isoscelesTriangle: {
      count: 3, bases: [0, 1],
      defaults: { 0: [0, 3], 1: [-3, -2] }
    },
    isoscelesRightTriangle: {
      count: 3, bases: [0, 1],
      defaults: { 0: [0, 2], 1: [-3, -1] }
    },
    equilateralTriangle: {
      count: 3, bases: [0, 1],
      defaults: { 0: [-3, -2], 1: [3, -2] }
    },
    rectangle: {
      count: 4, bases: [0, 1],
      defaults: { 0: [-3, -2], 1: [3, -2] }
    },
    square: {
      count: 4, bases: [0, 1],
      defaults: { 0: [-2.5, -2.5], 1: [2.5, -2.5] }
    },
    parallelogram: {
      count: 4, bases: [0, 1, 3],
      defaults: { 0: [-4, -2], 1: [2, -2], 3: [-2, 2] }
    },
    rhombus: {
      count: 4, bases: [0, 1],
      defaults: { 0: [-3, 0], 1: [0, -3] }
    },
    trapezoid: {
      count: 4, bases: [0, 1, 3],
      defaults: { 0: [-4, -2], 1: [4, -2], 3: [-2, 2] }
    },
    rightTrapezoid: {
      count: 4, bases: [0, 1],
      defaults: { 0: [-3, -2], 1: [3, -2] }
    },
    isoscelesTrapezoid: {
      count: 4, bases: [0, 1],
      defaults: { 0: [-4, -2], 1: [4, -2] }
    }
  };

  function addSpecialShape(type, pts, color) {
    const cfg = SHAPE_DEF[type];
    if (!cfg) return { error: '不支持的图形' };
    if (pts.length !== cfg.count) return { error: `${SPECIAL_SHAPES[type]}需要 ${cfg.count} 个点` };
    if (new Set(pts).size !== pts.length) return { error: '顶点不能重名' };

    const poly0 = findPolygonByPoints(pts);
    if (poly0 && poly0.shapeType && poly0.shapeType !== type) {
      return { error: `该图形已有形状条件：${SPECIAL_SHAPES[poly0.shapeType]}` };
    }
    const sig = pts.slice().sort().join('');
    const cond0 = state.conditions.find((c) =>
      c.kind === 'shape' && (
        (poly0 && c.polyId === poly0.id) ||
        (c.pts && c.pts.length === pts.length && c.pts.slice().sort().join('') === sig)
      )
    );
    if (cond0 && cond0.shapeType !== type) {
      return { error: `该图形已有形状条件：${SPECIAL_SHAPES[cond0.shapeType]}` };
    }

    const createdBase = [];
    for (const idx of cfg.bases) {
      const name = pts[idx];
      if (!state.points.has(name)) {
        const def = cfg.defaults[idx] || [0, 0];
        ensureBasePoint(name, { x: def[0], y: def[1] });
        createdBase.push(name);
      }
    }
    const fail = (msg) => {
      for (const n of createdBase) state.points.delete(n);
      return { error: msg };
    };

    const pos = computePositions();
    const P = (idx) => pos.get(pts[idx]);
    for (const idx of cfg.bases) {
      if (!P(idx)) return fail(`点 ${pts[idx]} 的坐标无法确定`);
    }
    const dist = (p, q) => window.GeoCore.dist(p, q);
    const cross = (ax, ay, bx, by) => window.GeoCore.cross(ax, ay, bx, by);
    let deps = [];
    let meta = {};

    if (type === 'rightTriangle') {
      const A = P(0);
      const C = P(2);
      if (dist(A, C) < 0.1) return fail('点 A 与 C 不能重合');
      const M = window.GeoCore.midpoint(A, C);
      const B0 = P(1);
      let phi = B0 ? Math.atan2(B0.y - M.y, B0.x - M.x) : Math.PI / 2;
      if (!Number.isFinite(phi)) phi = Math.PI / 2;
      deps = [{ name: pts[1], def: { type: 'thales', a: pts[0], c: pts[2], phi } }];
      meta = { rightAngles: [pts[1]] };
    } else if (type === 'isoscelesTriangle') {
      const A = P(0);
      const B = P(1);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      const C0 = P(2);
      let phi;
      if (C0) {
        phi = Math.atan2(C0.y - A.y, C0.x - A.x);
      } else {
        const angB = Math.atan2(B.y - A.y, B.x - A.x);
        phi = Math.PI - angB;
        if (Math.abs(normalizeAngle(phi - angB)) < 0.4) phi = angB + Math.PI / 3;
      }
      deps = [{ name: pts[2], def: { type: 'isoPt', a: pts[0], b: pts[1], phi } }];
      meta = { equalSides: [[pts[0], pts[1]], [pts[0], pts[2]]] };
    } else if (type === 'isoscelesRightTriangle') {
      const A = P(0);
      const B = P(1);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      let sign = 1;
      const C0 = P(2);
      if (C0) {
        sign = cross(B.x - A.x, B.y - A.y, C0.x - A.x, C0.y - A.y) >= 0 ? 1 : -1;
      }
      deps = [{ name: pts[2], def: { type: 'isoRightC', a: pts[0], b: pts[1], sign } }];
      meta = {
        rightAngles: [pts[0]],
        equalSides: [[pts[0], pts[1]], [pts[0], pts[2]]]
      };
    } else if (type === 'equilateralTriangle') {
      const A = P(0);
      const B = P(1);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      let sign = 1;
      const C0 = P(2);
      if (C0) {
        sign = cross(B.x - A.x, B.y - A.y, C0.x - A.x, C0.y - A.y) >= 0 ? 1 : -1;
      }
      deps = [{ name: pts[2], def: { type: 'equiPt', a: pts[0], b: pts[1], sign } }];
      meta = {
        equalSides: [
          [pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[0]]
        ]
      };
    } else if (type === 'rectangle') {
      const A = P(0);
      const B = P(1);
      const len = dist(A, B);
      if (len < 0.1) return fail('点 A 与 B 不能重合');
      const nx = -(B.y - A.y) / len;
      const ny = (B.x - A.x) / len;
      const D0 = P(3);
      let h = 4;
      if (D0) {
        h = (D0.x - A.x) * nx + (D0.y - A.y) * ny;
        if (Math.abs(h) < 0.15) h = 4;
      }
      deps = [
        { name: pts[3], def: { type: 'rectD', a: pts[0], b: pts[1], h } },
        { name: pts[2], def: { type: 'rectC', a: pts[0], b: pts[1], d: pts[3] } }
      ];
      meta = { rightAngles: pts.slice() };
    } else if (type === 'square') {
      const A = P(0);
      const B = P(1);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      let sign = 1;
      const R0 = P(3) || P(2);
      if (R0) {
        sign = cross(B.x - A.x, B.y - A.y, R0.x - A.x, R0.y - A.y) >= 0 ? 1 : -1;
      }
      deps = [
        { name: pts[3], def: { type: 'squareD', a: pts[0], b: pts[1], sign } },
        { name: pts[2], def: { type: 'squareC', a: pts[0], b: pts[1], sign } }
      ];
      meta = {
        rightAngles: pts.slice(),
        equalSides: [
          [pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[3]], [pts[3], pts[0]]
        ]
      };
    } else if (type === 'parallelogram') {
      const A = P(0);
      const B = P(1);
      const D = P(3);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      if (Math.abs(cross(B.x - A.x, B.y - A.y, D.x - A.x, D.y - A.y)) < 1e-4) {
        return fail('点 A、B、D 共线，无法构成平行四边形');
      }
      deps = [{ name: pts[2], def: { type: 'paraC', a: pts[0], b: pts[1], d: pts[3] } }];
      meta = {
        parallelPairs: [
          [[pts[0], pts[1]], [pts[3], pts[2]]],
          [[pts[1], pts[2]], [pts[0], pts[3]]]
        ]
      };
    } else if (type === 'rhombus') {
      const A = P(0);
      const B = P(1);
      if (dist(A, B) < 0.1) return fail('点 A 与 B 不能重合');
      const D0 = P(3);
      let phi = Math.PI / 4;
      if (D0 && dist(D0, A) > 0.05) {
        phi = Math.atan2(D0.y - A.y, D0.x - A.x);
      }
      deps = [
        { name: pts[3], def: { type: 'rhombusD', a: pts[0], b: pts[1], phi } },
        { name: pts[2], def: { type: 'rhombusC', a: pts[0], b: pts[1], d: pts[3] } }
      ];
      meta = {
        equalSides: [
          [pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[3]], [pts[3], pts[0]]
        ],
        parallelPairs: [
          [[pts[0], pts[1]], [pts[3], pts[2]]],
          [[pts[1], pts[2]], [pts[0], pts[3]]]
        ]
      };
    } else if (type === 'trapezoid') {
      const A = P(0);
      const B = P(1);
      const D = P(3);
      const len2 = (B.x - A.x) ** 2 + (B.y - A.y) ** 2;
      if (len2 < 0.01) return fail('点 A 与 B 不能重合');
      if (Math.abs(cross(B.x - A.x, B.y - A.y, D.x - A.x, D.y - A.y)) < 1e-4) {
        return fail('点 A、B、D 共线，无法构成梯形');
      }
      let k = 0.5;
      const C0 = P(2);
      if (C0) {
        const kk = ((C0.x - D.x) * (B.x - A.x) + (C0.y - D.y) * (B.y - A.y)) / len2;
        if (kk > 0.08 && kk < 2.5) k = kk;
      }
      deps = [{ name: pts[2], def: { type: 'trapC', a: pts[0], b: pts[1], d: pts[3], k } }];
      meta = { parallelPairs: [[[pts[0], pts[1]], [pts[3], pts[2]]]] };
    } else if (type === 'rightTrapezoid') {
      const A = P(0);
      const B = P(1);
      const len = dist(A, B);
      if (len < 0.1) return fail('点 A 与 B 不能重合');
      const nx = -(B.y - A.y) / len;
      const ny = (B.x - A.x) / len;
      const D0 = P(3);
      let h = 4;
      if (D0) {
        h = (D0.x - A.x) * nx + (D0.y - A.y) * ny;
        if (Math.abs(h) < 0.15) h = 4;
      }
      let k = 0.5;
      const C0 = P(2);
      if (C0 && D0) {
        const kk = ((C0.x - D0.x) * (B.x - A.x) + (C0.y - D0.y) * (B.y - A.y)) / (len * len);
        if (kk > 0.08 && kk < 2.5) k = kk;
      }
      deps = [
        { name: pts[3], def: { type: 'rtrapD', a: pts[0], b: pts[1], h } },
        { name: pts[2], def: { type: 'rtrapC', a: pts[0], b: pts[1], d: pts[3], k } }
      ];
      meta = {
        rightAngles: [pts[0], pts[3]],
        parallelPairs: [[[pts[0], pts[1]], [pts[3], pts[2]]]]
      };
    } else if (type === 'isoscelesTrapezoid') {
      const A = P(0);
      const B = P(1);
      const len = dist(A, B);
      if (len < 0.1) return fail('点 A 与 B 不能重合');
      const nx = -(B.y - A.y) / len;
      const ny = (B.x - A.x) / len;
      const D0 = P(3);
      const C0 = P(2);
      let h = 4;
      if (D0) {
        h = (D0.x - A.x) * nx + (D0.y - A.y) * ny;
        if (Math.abs(h) < 0.15) h = 4;
      }
      let k = 0.4;
      if (D0 && C0) {
        const kk = dist(C0, D0) / len;
        if (kk > 0.08 && kk < 1.6) k = kk;
      }
      deps = [
        { name: pts[3], def: { type: 'isoTrapD', a: pts[0], b: pts[1], h, k } },
        { name: pts[2], def: { type: 'isoTrapC', a: pts[0], b: pts[1], h, k } }
      ];
      meta = {
        equalSides: [[pts[0], pts[3]], [pts[1], pts[2]]],
        parallelPairs: [[[pts[0], pts[1]], [pts[3], pts[2]]]]
      };
    }

    for (const dep of deps) {
      const err = validatePointDef(dep.name, dep.def, [], deps.map((d) => d.name));
      if (err) return fail(err);
    }
    const adjusted = deps
      .filter((d) => {
        const p = state.points.get(d.name);
        return p && p.type !== d.def.type;
      })
      .map((d) => d.name);
    for (const dep of deps) setPointDef(dep.name, dep.def);

    let poly = findPolygonByPoints(pts);
    if (poly) {
      poly.pts = pts.slice();
      poly.shapeType = type;
      if (color) poly.color = color;
    } else {
      poly = {
        id: nextId(), type: 'polygon', pts: pts.slice(),
        color: color || DEFAULT_COLOR, shapeType: type
      };
      state.shapes.push(poly);
    }

    if (cond0) {
      cond0.shapeType = type;
      cond0.pts = pts.slice();
      cond0.points = deps.map((d) => d.name);
      cond0.meta = meta;
      cond0.polyId = poly.id;
    } else {
      addConditionRecord({
        kind: 'shape', shapeType: type, pts: pts.slice(),
        points: deps.map((d) => d.name), meta, polyId: poly.id
      });
    }

    const adjustedNames = [...new Set([...createdBase, ...adjusted])];
    const note = adjustedNames.length ? `（已创建/调整点 ${adjustedNames.join('、')}）` : '';
    return { message: `${SPECIAL_SHAPES[type]} ${pts.join('')}${note}` };
  }

  function addChordPerpendicular(radiusText, chordText, explicitNames) {
    const R = checkExactNumber(radiusText);
    if (!R.ok) return { error: `半径 ${radiusText}：${R.error}` };
    const L = checkExactNumber(chordText);
    if (!L.ok) return { error: `弦长 ${chordText}：${L.error}` };
    if (!(R.value > 0)) return { error: '半径要大于 0' };
    if (!(L.value > 0)) return { error: '弦长要大于 0' };
    if (L.value >= 2 * R.value - GEOM_EPS) {
      return { error: '弦长必须小于直径（2 × 半径）' };
    }

    let names;
    if (explicitNames && explicitNames.length === 5) {
      if (explicitNames.some((n) => state.points.has(n))) {
        return { error: `点名 ${explicitNames.join('、')} 已被占用，请先清空画布或更换点名` };
      }
      names = explicitNames.slice();
    } else {
      const preferred = ['O', 'A', 'B', 'C', 'D'];
      if (preferred.every((n) => !state.points.has(n))) {
        names = preferred;
      } else {
        names = nextPointNames(5);
        if (names.length < 5) return { error: '点名 A–Z 已用完，无法自动命名' };
      }
    }
    const [o, a, b, c, d] = names;
    const radius = R.value;
    const chord = L.value;
    const half = chord / 2;
    const dist = Math.sqrt(Math.max(0, radius * radius - half * half));
    const exactR = R.exact || exactFromValue(radius);
    const exactHalf = exactFromValue(half);
    const exactDist = exactFromValue(dist);

    state.points.set(o, {
      name: o, type: 'fixed', x: 0, y: 0, color: DEFAULT_COLOR,
      exactX: '0', exactY: '0'
    });
    state.points.set(a, {
      name: a, type: 'fixed', x: -half, y: dist, color: DEFAULT_COLOR,
      exactX: exactHalf ? `-${exactHalf}` : undefined,
      exactY: exactDist || undefined
    });
    state.points.set(b, {
      name: b, type: 'fixed', x: half, y: dist, color: DEFAULT_COLOR,
      exactX: exactHalf || undefined,
      exactY: exactDist || undefined
    });
    state.points.set(c, {
      name: c, type: 'fixed', x: 0, y: radius, color: DEFAULT_COLOR,
      exactX: '0', exactY: exactR || undefined
    });
    state.points.set(d, {
      name: d, type: 'mid', a, b, color: DEFAULT_COLOR
    });

    state.shapes.push({
      id: nextId(), type: 'circle', center: o, r: radius, exactR, color: DEFAULT_COLOR
    });
    state.shapes.push({
      id: nextId(), type: 'segment', a, b, color: DEFAULT_COLOR
    });
    state.shapes.push({
      id: nextId(), type: 'segment', a: o, b: c, color: DEFAULT_COLOR
    });

    addConditionRecord({
      kind: 'givenLength', a, b, value: chord, exact: L.exact, t: 0.28, points: []
    });
    addConditionRecord({
      kind: 'givenLength', a: o, b: c, value: radius, exact: exactR, t: 0.5, points: []
    });
    addConditionRecord({
      kind: 'rightAngle', v: d, a: o, b,
      label: `${o}${c} ⟂ ${a}${b}`, points: []
    });

    return {
      message: `弦与垂径：${a}${b}=${L.exact}，${o}${c}=${exactR}，垂足 ${d}（点名 ${names.join('、')}）`
    };
  }

  function addPerpendicularFoot(foot, from, lineA, lineB, scope) {
    if ([foot, from, lineA, lineB].some((n) => !/^[A-Z]$/.test(n))) {
      return { error: '垂足命令需要四个点名，例如 垂足EDAB' };
    }
    if (state.points.has(foot)) {
      return { error: `点 ${foot} 已存在，不能直接作为新垂足` };
    }
    ensurePoint(from);
    ensurePoint(lineA);
    ensurePoint(lineB);
    const pos = computePositions();
    const P = pos.get(from);
    const A = pos.get(lineA);
    const B = pos.get(lineB);
    if (!P || !A || !B) return { error: '垂足构造的点暂时无法确定' };
    const footPoint = window.GeoCore.footOfPerpendicular(P, A, B);
    if (!footPoint) {
      return { error: '直线两个端点不能重合' };
    }
    // 起点本身在直线上时垂足与起点重合：再生成垂足/线段会得到零长度退化对象
    if (Math.hypot(footPoint.x - P.x, footPoint.y - P.y) <= 1e-7) {
      return { error: `点 ${from} 已在直线 ${lineA}${lineB} 上，垂足与起点重合，无法生成非退化垂足` };
    }
    // 按坐标（而非点名）判断垂足是否与端点重合：
    // 若重合在 lineA 上，直角条件改用 lineB 作角臂；重合在 lineB 上仍用 lineA，避免顶点与角臂端点重合。
    const atA = Math.hypot(footPoint.x - A.x, footPoint.y - A.y) <= 1e-7;
    const arm = atA ? lineB : lineA;
    const resolvedScope = scope === 'segment' ? 'segment' : 'line';
    state.points.set(foot, {
      name: foot, type: 'foot', from, a: lineA, b: lineB, scope: resolvedScope, color: DEFAULT_COLOR
    });
    markBatchCreated(foot);
    addConditionRecord({
      kind: 'rightAngle', v: foot, a: from, b: arm,
      label: `${from}${foot}⊥${lineA}${lineB}`, points: []
    });
    return { message: `垂足 ${foot}：${from}${foot}⊥${lineA}${lineB}` };
  }

  /* ============================ 绘制：坐标系 ============================ */

  function niceStep(target) {
    const p = Math.pow(10, Math.floor(Math.log10(target)));
    const n = target / p;
    const mult = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return mult * p;
  }

  function decimalsFor(step) {
    const s = String(step);
    if (s.includes('e')) return 2;
    const i = s.indexOf('.');
    return i < 0 ? 0 : Math.min(3, s.length - i - 1);
  }

  function drawAxes(pos) {
    const { cx, cy, scale } = state.view;
    const xMin = cx - W / (2 * scale);
    const xMax = cx + W / (2 * scale);
    const yMin = cy - H / (2 * scale);
    const yMax = cy + H / (2 * scale);
    const step = niceStep(56 / scale);
    const i0 = Math.ceil(xMin / step);
    const i1 = Math.floor(xMax / step);
    const j0 = Math.ceil(yMin / step);
    const j1 = Math.floor(yMax / step);
    const decimals = decimalsFor(step);
    let out = '';

    if (state.settings.grid) {
      for (let i = i0; i <= i1; i++) {
        const x = i * step;
        if (Math.abs(x) < step * GEOM_EPS) continue;
        const sx = px(toScreenX(x));
        out += `<line x1="${sx}" y1="0" x2="${sx}" y2="${H}" stroke="#e9eef4" stroke-width="1"/>`;
      }
      for (let j = j0; j <= j1; j++) {
        const y = j * step;
        if (Math.abs(y) < step * GEOM_EPS) continue;
        const sy = px(toScreenY(y));
        out += `<line x1="0" y1="${sy}" x2="${W}" y2="${sy}" stroke="#e9eef4" stroke-width="1"/>`;
      }
    }

    const axisColor = '#9aa7b4';
    const ox = toScreenX(0);
    const oy = toScreenY(0);
    const xAxisVisible = oy >= -1 && oy <= H + 1;
    const yAxisVisible = ox >= -1 && ox <= W + 1;

    if (xAxisVisible) {
      out += `<line x1="0" y1="${px(oy)}" x2="${W}" y2="${px(oy)}" stroke="${axisColor}" stroke-width="1.3"/>`;
      for (let i = i0; i <= i1; i++) {
        const x = i * step;
        if (Math.abs(x) < step * GEOM_EPS) continue;
        const sx = px(toScreenX(x));
        out += `<line x1="${sx}" y1="${px(oy - 4)}" x2="${sx}" y2="${px(oy + 4)}" stroke="${axisColor}" stroke-width="1"/>`;
        out += `<text x="${sx}" y="${px(oy + 17)}" text-anchor="middle" class="axis-label">${fmt(x, decimals)}</text>`;
      }
      out += `<text x="${W - 12}" y="${px(oy - 8)}" text-anchor="end" class="axis-label">x</text>`;
    }

    if (yAxisVisible) {
      out += `<line x1="${px(ox)}" y1="0" x2="${px(ox)}" y2="${H}" stroke="${axisColor}" stroke-width="1.3"/>`;
      for (let j = j0; j <= j1; j++) {
        const y = j * step;
        if (Math.abs(y) < step * GEOM_EPS) continue;
        const sy = px(toScreenY(y));
        out += `<line x1="${px(ox - 4)}" y1="${sy}" x2="${px(ox + 4)}" y2="${sy}" stroke="${axisColor}" stroke-width="1"/>`;
        out += `<text x="${px(ox - 8)}" y="${px(sy + 4)}" text-anchor="end" class="axis-label">${fmt(y, decimals)}</text>`;
      }
      out += `<text x="${px(ox + 9)}" y="16" class="axis-label">y</text>`;
    }

    if (xAxisVisible && yAxisVisible) {
      let pointAtOrigin = false;
      for (const p of state.points.values()) {
        const v = pos.get(p.name);
        if (v && Math.abs(toScreenX(v.x) - ox) < 10 && Math.abs(toScreenY(v.y) - oy) < 10) {
          pointAtOrigin = true;
          break;
        }
      }
      if (!pointAtOrigin) {
        out += `<text x="${px(ox + 8)}" y="${px(oy + 15)}" class="axis-label">O</text>`;
      }
    }

    return out;
  }

  /* ============================ 绘制：图形 ============================ */

  function extendScreen(a, b, type) {
    if (type === 'segment') {
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const ux = dx / len;
    const uy = dy / len;
    const ext = (W + H) * 2;
    if (type === 'ray') {
      return { x1: a.x, y1: a.y, x2: b.x + ux * ext, y2: b.y + uy * ext };
    }
    return {
      x1: a.x - ux * ext, y1: a.y - uy * ext,
      x2: b.x + ux * ext, y2: b.y + uy * ext
    };
  }

  function isSelected(kind, id) {
    const sel = state.selection;
    if (!sel || sel.kind !== kind) return false;
    return kind === 'point' ? sel.name === id : sel.id === id;
  }

  function drawShapes(pos) {
    if (!state.shapes.length) return '';
    const halo = '#4f46e5';
    let out = '';

    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type !== 'polygon') continue;
      const pts = s.pts.map((n) => pos.get(n));
      if (pts.length < 3 || pts.some((p) => !p)) continue;
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${px(toScreenX(p.x))} ${px(toScreenY(p.y))}`).join(' ') + ' Z';
      if (isSelected('shape', s.id)) {
        out += `<path d="${d}" fill="none" stroke="${halo}" stroke-width="9" stroke-opacity=".16" stroke-linejoin="round"/>`;
      }
      out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>`;
    }

    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type !== 'circle') continue;
      const c = pos.get(s.center);
      if (!c) continue;
      const sc = screen(c);
      const r = s.r * state.view.scale;
      if (isSelected('shape', s.id)) {
        out += `<circle cx="${px(sc.x)}" cy="${px(sc.y)}" r="${px(r)}" fill="none" stroke="${halo}" stroke-width="9" stroke-opacity=".16"/>`;
      }
      out += `<circle cx="${px(sc.x)}" cy="${px(sc.y)}" r="${px(r)}" fill="none" stroke="${s.color}" stroke-width="1.9"/>`;
    }

    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type !== 'line' && s.type !== 'ray') continue;
      const A = pos.get(s.a);
      const B = pos.get(s.b);
      if (!A || !B) continue;
      const ext = extendScreen(screen(A), screen(B), s.type);
      if (!ext) continue;
      if (isSelected('shape', s.id)) {
        out += `<line x1="${px(ext.x1)}" y1="${px(ext.y1)}" x2="${px(ext.x2)}" y2="${px(ext.y2)}" stroke="${halo}" stroke-width="9" stroke-opacity=".14"/>`;
      }
      out += `<line x1="${px(ext.x1)}" y1="${px(ext.y1)}" x2="${px(ext.x2)}" y2="${px(ext.y2)}" stroke="${s.color}" stroke-width="1.7"/>`;
    }

    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type !== 'segment') continue;
      const A = pos.get(s.a);
      const B = pos.get(s.b);
      if (!A || !B) continue;
      const sa = screen(A);
      const sb = screen(B);
      if (isSelected('shape', s.id)) {
        out += `<line x1="${px(sa.x)}" y1="${px(sa.y)}" x2="${px(sb.x)}" y2="${px(sb.y)}" stroke="${halo}" stroke-width="9" stroke-opacity=".16" stroke-linecap="round"/>`;
      }
      out += `<line x1="${px(sa.x)}" y1="${px(sa.y)}" x2="${px(sb.x)}" y2="${px(sb.y)}" stroke="${s.color}" stroke-width="1.9" stroke-linecap="round"/>`;
    }

    return out;
  }

  /* ============================ 绘制：测量 ============================ */

  function buildEdges(pos) {
    const edges = [];
    for (const s of state.shapes) {
      if (s.type === 'segment' || s.type === 'line' || s.type === 'ray') {
        const A = pos.get(s.a);
        const B = pos.get(s.b);
        if (!A || !B) continue;
        const ext = extendScreen(screen(A), screen(B), s.type);
        if (!ext) continue;
        edges.push({
          shape: s, a: s.a, b: s.b, type: s.type, color: s.color,
          canMeasure: s.type === 'segment', ...ext
        });
      } else if (s.type === 'polygon') {
        const n = s.pts.length;
        for (let i = 0; i < n; i++) {
          const a = s.pts[i];
          const b = s.pts[(i + 1) % n];
          const A = pos.get(a);
          const B = pos.get(b);
          if (!A || !B) continue;
          const sa = screen(A);
          const sb = screen(B);
          edges.push({
            shape: s, a, b, type: 'side', color: s.color,
            canMeasure: true,
            x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y
          });
        }
      }
    }
    return edges;
  }

  function buildAngleCandidates(pos) {
    const adj = new Map();

    const addRay = (v, other) => {
      const V = pos.get(v);
      const T = pos.get(other);
      if (!V || !T) return;
      const dx = toScreenX(T.x) - toScreenX(V.x);
      const dy = toScreenY(T.y) - toScreenY(V.y);
      if (Math.hypot(dx, dy) < 1e-6) return;
      const ang = Math.atan2(dy, dx);
      const list = adj.get(v) || [];
      if (!list.some((d) => Math.abs(normalizeAngle(d.ang - ang)) < 0.0008)) {
        list.push({ ang, other });
        adj.set(v, list);
      }
    };

    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type === 'segment') {
        addRay(s.a, s.b);
        addRay(s.b, s.a);
      } else if (s.type === 'polygon') {
        const n = s.pts.length;
        for (let i = 0; i < n; i++) {
          addRay(s.pts[i], s.pts[(i + 1) % n]);
          addRay(s.pts[(i + 1) % n], s.pts[i]);
        }
      }
    }

    const cands = [];
    for (const [v, dirs] of adj) {
      if (dirs.length < 2) continue;
      const Vp = pos.get(v);
      if (!Vp) continue;
      const V = screen(Vp);
      const pairs = [];
      for (let i = 0; i < dirs.length; i++) {
        for (let j = i + 1; j < dirs.length; j++) {
          const a1 = dirs[i].ang;
          const a2 = dirs[j].ang;
          let delta = normalizeAngle(a2 - a1);
          const Ap = pos.get(dirs[i].other);
          const Bp = pos.get(dirs[j].other);
          const deg = Ap && Bp ? angleDeg(Vp, Ap, Bp) : Math.abs(delta) * 180 / Math.PI;
          if (deg < 1.5 || deg > 178.5) continue;
          pairs.push({
            key: angleKey(v, dirs[i].other, dirs[j].other),
            v,
            a: dirs[i].other,
            b: dirs[j].other,
            V,
            a1,
            delta,
            deg,
            explicit: false
          });
        }
      }
      pairs.sort((p, q) => p.key.localeCompare(q.key));
      pairs.forEach((p, idx) => {
        p.r = 28 + idx * 14;
        cands.push(p);
      });
    }

    for (const [key, ex] of state.extraAngles) {
      if (cands.some((c) => c.key === key)) continue;
      const Vp = pos.get(ex.v);
      const Ap = pos.get(ex.a);
      const Bp = pos.get(ex.b);
      if (!Vp || !Ap || !Bp) continue;
      const V = screen(Vp);
      const A = screen(Ap);
      const B = screen(Bp);
      const a1 = Math.atan2(A.y - V.y, A.x - V.x);
      const a2 = Math.atan2(B.y - V.y, B.x - V.x);
      const delta = normalizeAngle(a2 - a1);
      const deg = angleDeg(Vp, Ap, Bp);
      if (deg < 0.1) continue;
      const count = cands.filter((c) => c.v === ex.v).length;
      cands.push({
        key, v: ex.v, a: ex.a, b: ex.b, V, a1, delta, deg,
        r: 28 + count * 14, explicit: true
      });
    }

    return cands;
  }

  function anglePath(c, r) {
    const start = c.a1;
    const end = c.a1 + c.delta;
    const x1 = c.V.x + Math.cos(start) * r;
    const y1 = c.V.y + Math.sin(start) * r;
    const x2 = c.V.x + Math.cos(end) * r;
    const y2 = c.V.y + Math.sin(end) * r;
    return {
      x1: px(x1), y1: px(y1), x2: px(x2), y2: px(y2),
      sweep: c.delta > 0 ? 1 : 0
    };
  }

  function rightAngleMarkSvg(V, A, B, color, size) {
    const ux = A.x - V.x;
    const uy = A.y - V.y;
    const vx = B.x - V.x;
    const vy = B.y - V.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu < 1e-6 || lv < 1e-6) return '';
    const s = size || 9;
    const ax = V.x + (ux / lu) * s;
    const ay = V.y + (uy / lu) * s;
    const bx = V.x + (vx / lv) * s;
    const by = V.y + (vy / lv) * s;
    const cx = ax + (vx / lv) * s;
    const cy = ay + (vy / lv) * s;
    return `<path d="M${px(ax)} ${px(ay)} L${px(cx)} ${px(cy)} L${px(bx)} ${px(by)} Z" fill="none" stroke="${color}" stroke-width="1.35" stroke-linejoin="round"/>`;
  }

  function tickMarkSvg(A, B, count, color) {
    const sa = screen(A);
    const sb = screen(B);
    const dx = sb.x - sa.x;
    const dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return '';
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const mx = (sa.x + sb.x) / 2;
    const my = (sa.y + sb.y) / 2;
    let out = '';
    const n = count || 1;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 5;
      const cx = mx + ux * off;
      const cy = my + uy * off;
      out += `<line x1="${px(cx - nx * 5)}" y1="${px(cy - ny * 5)}" x2="${px(cx + nx * 5)}" y2="${px(cy + ny * 5)}" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>`;
    }
    return out;
  }

  function parallelMarkSvg(A, B, color) {
    const sa = screen(A);
    const sb = screen(B);
    const dx = sb.x - sa.x;
    const dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return '';
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const mx = (sa.x + sb.x) / 2;
    const my = (sa.y + sb.y) / 2;
    const p1x = mx - ux * 6 - nx * 4;
    const p1y = my - uy * 6 - ny * 4;
    const p2x = mx;
    const p2y = my;
    const p3x = mx - ux * 6 + nx * 4;
    const p3y = my - uy * 6 + ny * 4;
    return `<path d="M${px(p1x)} ${px(p1y)} L${px(p2x)} ${px(p2y)} L${px(p3x)} ${px(p3y)}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  function arcTickSvg(center, radiusPx, angle, color) {
    const r1 = radiusPx - 5;
    const r2 = radiusPx + 5;
    const x1 = center.x + Math.cos(angle) * r1;
    const y1 = center.y + Math.sin(angle) * r1;
    const x2 = center.x + Math.cos(angle) * r2;
    const y2 = center.y + Math.sin(angle) * r2;
    return `<line x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>`;
  }

  function sideLabelPoint(A, B, offset) {
    const sa = screen(A);
    const sb = screen(B);
    let nx = -(sb.y - sa.y);
    let ny = sb.x - sa.x;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len;
    ny /= len;
    return {
      x: clamp((sa.x + sb.x) / 2 + nx * offset, 40, W - 40),
      y: clamp((sa.y + sb.y) / 2 + ny * offset, 18, H - 18)
    };
  }

  function drawConditionMarks(pos) {
    if (state.replay) return '';
    if (!state.conditions.length) return '';
    let out = '';
    let equalSegIndex = 0;
    for (const c of state.conditions) {
      const ok = conditionSatisfied(c, pos);
      const accent = ok ? '#4f46e5' : '#d97706';

      if (c.kind === 'length') {
        const A = pos.get(c.a);
        const B = pos.get(c.b);
        if (!A || !B) continue;
        const sa = screen(A);
        const sb = screen(B);
        let nx = -(sb.y - sa.y);
        let ny = sb.x - sa.x;
        const len = Math.hypot(nx, ny) || 1;
        nx /= len;
        ny /= len;
        const mx = (sa.x + sb.x) / 2;
        const my = (sa.y + sb.y) / 2;
        const lx = clamp(mx - nx * 18, 40, W - 40);
        const ly = clamp(my - ny * 18, 18, H - 18);
        const valueText = c.exact || fmt(c.value);
        const approx = /[√π]/.test(valueText) ? ` ≈ ${fmt(c.value, 3)}` : '';
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">${c.a}${c.b} = ${valueText}${approx}</text>`;
      } else if (c.kind === 'givenLength') {
        const A = pos.get(c.a);
        const B = pos.get(c.b);
        if (!A || !B) continue;
        const t = Number.isFinite(c.t) ? c.t : 0.5;
        const sa = screen(A);
        const sb = screen(B);
        const mx = sa.x + (sb.x - sa.x) * t;
        const my = sa.y + (sb.y - sa.y) * t;
        let nx = -(sb.y - sa.y);
        let ny = sb.x - sa.x;
        const len = Math.hypot(nx, ny) || 1;
        nx /= len;
        ny /= len;
        const lx = clamp(mx + nx * 22, 40, W - 40);
        const ly = clamp(my + ny * 22, 18, H - 18);
        const valueText = c.exact || fmt(c.value);
        const approx = /[√π]/.test(valueText) ? ` ≈ ${fmt(c.value, 3)}` : '';
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">${c.a}${c.b} = ${valueText}${approx}</text>`;
      } else if (c.kind === 'rightAngle') {
        const V = pos.get(c.v);
        const A = pos.get(c.a);
        const B = pos.get(c.b);
        if (!V || !A || !B) continue;
        out += rightAngleMarkSvg(screen(V), screen(A), screen(B), accent, 11);
      } else if (c.kind === 'givenAngle') {
        const A = pos.get(c.a);
        const V = pos.get(c.v);
        const B = pos.get(c.b);
        if (!A || !V || !B) continue;
        const sv = screen(V);
        const sa = screen(A);
        const sb = screen(B);
        const a1 = Math.atan2(sa.y - sv.y, sa.x - sv.x);
        const a2 = Math.atan2(sb.y - sv.y, sb.x - sv.x);
        const delta = normalizeAngle(a2 - a1);
        const deg = Math.abs(delta) * 180 / Math.PI;
        if (deg < 0.1) continue;
        const r = 20;
        const x1 = sv.x + Math.cos(a1) * r;
        const y1 = sv.y + Math.sin(a1) * r;
        const x2 = sv.x + Math.cos(a1 + delta) * r;
        const y2 = sv.y + Math.sin(a1 + delta) * r;
        const sweep = delta > 0 ? 1 : 0;
        out += `<path d="M${px(x1)} ${px(y1)} A${r} ${r} 0 0 ${sweep} ${px(x2)} ${px(y2)}" fill="none" stroke="${accent}" stroke-width="1.5" stroke-linecap="round"/>`;
        const mid = a1 + delta / 2;
        const lx = clamp(sv.x + Math.cos(mid) * 48, 46, W - 46);
        const ly = clamp(sv.y + Math.sin(mid) * 48, 18, H - 18);
        const label = c.label || `∠${c.a}${c.v}${c.b} = ${fmt(c.value, 1)}°`;
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">${label}</text>`;
      } else if (c.kind === 'angle') {
        const A = pos.get(c.a);
        const V = pos.get(c.v);
        const B = pos.get(c.b);
        if (!A || !V || !B) continue;
        const sv = screen(V);
        const sa = screen(A);
        const sb = screen(B);
        const a1 = Math.atan2(sa.y - sv.y, sa.x - sv.x);
        const a2 = Math.atan2(sb.y - sv.y, sb.x - sv.x);
        const delta = normalizeAngle(a2 - a1);
        const deg = Math.abs(delta) * 180 / Math.PI;
        if (deg < 0.1) continue;
        if (Math.abs(deg - 90) < 0.2) {
          out += rightAngleMarkSvg(sv, sa, sb, accent, 10);
        } else {
          const r = 20;
          const x1 = sv.x + Math.cos(a1) * r;
          const y1 = sv.y + Math.sin(a1) * r;
          const x2 = sv.x + Math.cos(a1 + delta) * r;
          const y2 = sv.y + Math.sin(a1 + delta) * r;
          const sweep = delta > 0 ? 1 : 0;
          out += `<path d="M${px(x1)} ${px(y1)} A${r} ${r} 0 0 ${sweep} ${px(x2)} ${px(y2)}" fill="none" stroke="${accent}" stroke-width="1.5" stroke-linecap="round"/>`;
        }
        const mid = a1 + delta / 2;
        const lr = Math.abs(deg - 90) < 0.2 ? 38 : 50;
        const lx = clamp(sv.x + Math.cos(mid) * lr, 46, W - 46);
        const ly = clamp(sv.y + Math.sin(mid) * lr, 18, H - 18);
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">∠${c.a}${c.v}${c.b} = ${fmt(c.value, 1)}°</text>`;
      } else if (c.kind === 'equalSeg') {
        const A = pos.get(c.a);
        const B = pos.get(c.b);
        const C = pos.get(c.c);
        const D = pos.get(c.d);
        if (!A || !B || !C || !D) continue;
        const count = (equalSegIndex % 3) + 1;
        equalSegIndex++;
        out += tickMarkSvg(A, B, count, accent);
        out += tickMarkSvg(C, D, count, accent);
        const lp = sideLabelPoint(A, B, -32);
        out += `<text x="${px(lp.x)}" y="${px(lp.y)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">${c.a}${c.b} = ${c.c}${c.d}</text>`;
      } else if (c.kind === 'equalArc') {
        const circle = state.shapes.find((s) => s.id === c.circleId);
        if (!circle) continue;
        const O = pos.get(c.center);
        const A = pos.get(c.a);
        const B = pos.get(c.b);
        const C = pos.get(c.c);
        const D = pos.get(c.d);
        if (!O || !A || !B || !C || !D) continue;
        const so = screen(O);
        const rad = circle.r * state.view.scale;
        const tA = Math.atan2(toScreenY(A.y) - so.y, toScreenX(A.x) - so.x);
        const tB = Math.atan2(toScreenY(B.y) - so.y, toScreenX(B.x) - so.x);
        const tC = Math.atan2(toScreenY(C.y) - so.y, toScreenX(C.x) - so.x);
        const tD = Math.atan2(toScreenY(D.y) - so.y, toScreenX(D.x) - so.x);
        const d1 = normalizeAngle(tB - tA);
        const d2 = normalizeAngle(tD - tC);
        const mid1 = tA + d1 / 2;
        const mid2 = tC + d2 / 2;
        out += arcTickSvg(so, rad, mid1 - 0.025, accent);
        out += arcTickSvg(so, rad, mid1 + 0.025, accent);
        out += arcTickSvg(so, rad, mid2 - 0.025, accent);
        out += arcTickSvg(so, rad, mid2 + 0.025, accent);
        const lr = rad > 92 ? rad - 28 : rad + 28;
        const lx = clamp(so.x + Math.cos(mid1) * lr, 50, W - 50);
        const ly = clamp(so.y + Math.sin(mid1) * lr, 18, H - 18);
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="cond-measure" fill="${accent}">弧${c.a}${c.b} = 弧${c.c}${c.d}</text>`;
      } else if (c.kind === 'shape') {
        const meta = c.meta || {};
        const poly = state.shapes.find((s) => s.id === c.polyId);
        const markColor = ok ? (poly && poly.color ? poly.color : '#111111') : '#d97706';
        if (meta.rightAngles) {
          const n = c.pts.length;
          for (const v of meta.rightAngles) {
            const idx = c.pts.indexOf(v);
            if (idx < 0) continue;
            const A = pos.get(c.pts[(idx - 1 + n) % n]);
            const V = pos.get(v);
            const B = pos.get(c.pts[(idx + 1) % n]);
            if (!A || !V || !B) continue;
            out += rightAngleMarkSvg(screen(V), screen(A), screen(B), markColor, 13);
          }
        }
        if (meta.equalSides) {
          for (const [a, b] of meta.equalSides) {
            const A = pos.get(a);
            const B = pos.get(b);
            if (!A || !B) continue;
            out += tickMarkSvg(A, B, 1, markColor);
          }
        }
        if (meta.parallelPairs) {
          for (const pair of meta.parallelPairs) {
            for (const [a, b] of pair) {
              const A = pos.get(a);
              const B = pos.get(b);
              if (!A || !B) continue;
              out += parallelMarkSvg(A, B, markColor);
            }
          }
        }
      }
    }
    return out;
  }

  function drawAngles(pos) {
    if (state.replay) return '';
    const cands = buildAngleCandidates(pos);
    let out = '';
    for (const c of cands) {
      const active = state.marks.angles.has(c.key);
      const hover = state.hoverVertex === c.v;
      if (!active && !hover) continue;
      const p = anglePath(c, c.r);
      if (active) {
        out += `<path d="M${p.x1} ${p.y1} A${c.r} ${c.r} 0 0 ${p.sweep} ${p.x2} ${p.y2}" fill="none" stroke="#111111" stroke-width="1.6" stroke-linecap="round"/>`;
        const mid = c.a1 + c.delta / 2;
        const lx = clamp(c.V.x + Math.cos(mid) * (c.r + 30), 46, W - 46);
        const ly = clamp(c.V.y + Math.sin(mid) * (c.r + 30), 18, H - 18);
        out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="middle" class="angle-measure">∠${c.a}${c.v}${c.b} = ${fmt(c.deg, 1)}°</text>`;
      } else {
        out += `<path d="M${p.x1} ${p.y1} A${c.r} ${c.r} 0 0 ${p.sweep} ${p.x2} ${p.y2}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="4 4" opacity=".8"/>`;
      }
    }
    return out;
  }

  function lengthLabelPoint(A, B) {
    const sa = screen(A);
    const sb = screen(B);
    const mx = (sa.x + sb.x) / 2;
    const my = (sa.y + sb.y) / 2;
    let nx = -(sb.y - sa.y);
    let ny = sb.x - sa.x;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len;
    ny /= len;
    return {
      x: clamp(mx + nx * 17, 40, W - 40),
      y: clamp(my + ny * 17, 18, H - 18)
    };
  }

  function buildPointAdjacency() {
    const adj = new Map();
    const add = (a, b) => {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a).add(b);
    };
    for (const s of state.shapes) {
      if (s.type === 'segment' || s.type === 'line' || s.type === 'ray') {
        add(s.a, s.b);
        add(s.b, s.a);
      } else if (s.type === 'polygon') {
        const n = s.pts.length;
        for (let i = 0; i < n; i++) {
          const a = s.pts[i];
          const b = s.pts[(i + 1) % n];
          add(a, b);
          add(b, a);
        }
      }
    }
    return adj;
  }

  function findNearestSpecialAngle(deg) {
    let best = null;
    for (const target of SPECIAL_ANGLES) {
      const dev = Math.abs(deg - target);
      if (dev <= ANGLE_SNAP_TOL && (!best || dev < best.dev)) best = { target, dev };
    }
    return best;
  }

  function applyFreeAngleSnap(name) {
    const p = state.points.get(name);
    if (!p || p.type !== 'free' || !state.settings.angleSnap || state.settings.snapInt) {
      state.snapHint = null;
      return;
    }
    const pos = computePositions();
    const P = pos.get(name);
    const adj = buildPointAdjacency();
    const nbrs = adj.get(name);
    if (!P || !nbrs || !nbrs.size) {
      state.snapHint = null;
      return;
    }
    let best = null;
    for (const vName of nbrs) {
      if (vName === name || pointDependsOn(vName, name)) continue;
      const V = pos.get(vName);
      const others = adj.get(vName);
      if (!V || !others) continue;
      for (const rName of others) {
        if (rName === name || pointDependsOn(rName, name)) continue;
        const R = pos.get(rName);
        if (!R) continue;
        const a1 = Math.atan2(R.y - V.y, R.x - V.x);
        const a2 = Math.atan2(P.y - V.y, P.x - V.x);
        const delta = normalizeAngle(a2 - a1);
        const deg = Math.abs(delta) * 180 / Math.PI;
        if (deg < 0.5 || deg > 179.5) continue;
        const near = findNearestSpecialAngle(deg);
        if (near && (!best || near.dev < best.dev)) {
          best = {
            vName, rName, target: near.target, dev: near.dev,
            sign: delta >= 0 ? 1 : -1, radius: window.GeoCore.dist(V, P)
          };
        }
      }
    }
    if (!best) {
      state.snapHint = null;
      return;
    }
    const V = pos.get(best.vName);
    const R = pos.get(best.rName);
    if (!V || !R) {
      state.snapHint = null;
      return;
    }
    const a1 = Math.atan2(R.y - V.y, R.x - V.x);
    const targetAngle = a1 + best.sign * best.target * Math.PI / 180;
    p.x = V.x + best.radius * Math.cos(targetAngle);
    p.y = V.y + best.radius * Math.sin(targetAngle);
    state.snapHint = { v: best.vName, a: best.rName, b: name, deg: best.target };
  }

  function applyCentralAngleSnap(name) {
    const p = state.points.get(name);
    if (!p || p.type !== 'onCircle' || !state.settings.angleSnap) {
      state.snapHint = null;
      return;
    }
    const pos = computePositions();
    const O = pos.get(p.center);
    const P = pos.get(name);
    if (!O || !P) {
      state.snapHint = null;
      return;
    }
    let best = null;
    for (const [n] of state.points) {
      if (n === name || n === p.center || pointDependsOn(n, name)) continue;
      const Q = pos.get(n);
      if (!Q) continue;
      if (Math.abs(window.GeoCore.dist(Q, O) - p.radius) > 0.03) continue;
      const a1 = Math.atan2(Q.y - O.y, Q.x - O.x);
      const a2 = Math.atan2(P.y - O.y, P.x - O.x);
      const delta = normalizeAngle(a2 - a1);
      const deg = Math.abs(delta) * 180 / Math.PI;
      if (deg < 0.5 || deg > 179.5) continue;
      const near = findNearestSpecialAngle(deg);
      if (near && (!best || near.dev < best.dev)) {
        best = { ref: n, target: near.target, dev: near.dev, sign: delta >= 0 ? 1 : -1, a1 };
      }
    }
    if (!best) {
      state.snapHint = null;
      return;
    }
    p.theta = best.a1 + best.sign * best.target * Math.PI / 180;
    state.snapHint = { v: p.center, a: best.ref, b: name, deg: best.target };
  }

  function drawSnapHint(pos) {
    if (!state.snapHint) return '';
    const p = pos.get(state.snapHint.b);
    if (!p) return '';
    const s = screen(p);
    const lx = clamp(s.x + 13, 30, W - 100);
    const ly = clamp(s.y - 30, 18, H - 18);
    return `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="10" fill="none" stroke="#4f46e5" stroke-width="1.1" stroke-dasharray="3 3" opacity=".75"/>` +
      `<text x="${px(lx)}" y="${px(ly)}" class="snap-hint" fill="#4f46e5" text-anchor="start">吸附 ${state.snapHint.deg}°</text>`;
  }

  function drawLengthLabels(pos) {
    if (state.replay) return '';
    if (!state.marks.lengths.size) return '';
    const edges = buildEdges(pos);
    let out = '';
    for (const key of state.marks.lengths) {
      const parts = key.split('|');
      const a = parts[0];
      const b = parts[1];
      const A = pos.get(a);
      const B = pos.get(b);
      if (!A || !B) continue;
      const edge = edges.find((e) =>
        e.canMeasure && ((e.a === a && e.b === b) || (e.a === b && e.b === a))
      );
      if (!edge) continue;
      const lp = lengthLabelPoint(A, B);
      const value = window.GeoCore.dist(A, B);
      let text;
      if (state.marks.lengthExact.has(key)) {
        const hint = segmentExactHint(a, b);
        const info = exactLengthInfo(A, B);
        if (hint) {
          text = `${a}${b} = ${hint}` + (/[√π]/.test(hint) ? ` ≈ ${fmt(value, 3)}` : '');
        } else if (info.exact) {
          text = `${a}${b} = ${info.exact}` + (info.irrational ? ` ≈ ${fmt(value, 3)}` : '');
        } else {
          text = `${a}${b} ≈ ${fmt(value, 5)}`;
        }
      } else {
        text = `${a}${b} = ${fmt(value, 2)}`;
      }
      out += `<text x="${px(lp.x)}" y="${px(lp.y)}" text-anchor="middle" dominant-baseline="middle" class="measure" fill="${edge.color}">${text}</text>`;
    }
    return out;
  }

  /* ============================ 绘制：点 ============================ */

  function drawPoints(pos) {
    const showCoords = state.settings.axes && state.settings.coords;
    let centerX = 0;
    let centerY = 0;
    let count = 0;
    for (const name of state.points.keys()) {
      if (!replayPointVisible(name)) continue;
      const v = pos.get(name);
      if (!v) continue;
      centerX += v.x;
      centerY += v.y;
      count++;
    }
    if (count) {
      centerX /= count;
      centerY /= count;
    }

    let out = '';
    for (const [name, p] of state.points) {
      if (!replayPointVisible(name)) continue;
      const v = pos.get(name);
      if (!v) continue;
      const s = screen(v);
      if (s.x < -80 || s.x > W + 80 || s.y < -80 || s.y > H + 80) continue;
      const draggable = isDraggablePoint(p);
      const selected = isSelected('point', name);

      if (selected) {
        out += `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="11" fill="none" stroke="#4f46e5" stroke-width="2" opacity=".45"/>`;
      }
      if (draggable) {
        out += `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="5.6" fill="#ffffff" stroke="${p.color}" stroke-width="2.4"/>`;
      } else {
        out += `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="4.4" fill="${p.color}" stroke="#ffffff" stroke-width="1.2"/>`;
      }

      const toRight = v.x >= centerX;
      let anchor = toRight ? 'start' : 'end';
      let lx = toRight ? s.x + 10 : s.x - 10;
      let below = v.y < centerY;
      let ly = below ? s.y + 22 : s.y - 10;
      if (anchor === 'start' && s.x > W - 110) {
        anchor = 'end';
        lx = s.x - 10;
      } else if (anchor === 'end' && s.x < 100) {
        anchor = 'start';
        lx = s.x + 10;
      }
      if (below && s.y > H - 44) ly = s.y - 10;
      else if (!below && s.y < 26) ly = s.y + 22;

      const coord = showCoords
        ? `(${p.exactX || fmtCoord(v.x)}, ${p.exactY || fmtCoord(v.y)})`
        : '';
      out += `<text x="${px(lx)}" y="${px(ly)}" text-anchor="${anchor}" class="point-label">` +
        `<tspan class="pt-name" fill="${p.color}">${name}</tspan>` +
        (coord ? `<tspan class="pt-coord" dx="2">${coord}</tspan>` : '') +
        '</text>';
    }
    return out;
  }

  function replayShapeVisible(shape) {
    return !state.replay || state.replay.shapes.has(shape.id);
  }

  function replayPointVisible(name) {
    return !state.replay || state.replay.points.has(name);
  }

  function drawReplayFocus(pos) {
    const replay = state.replay;
    if (!replay || !replay.current) return '';
    const cur = replay.current;
    const color = '#f59e0b';
    if (cur.kind === 'point') {
      const v = pos.get(cur.name);
      if (!v) return '';
      const s = screen(v);
      return '<g class="replay-focus">' +
        `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="12" fill="none" stroke="${color}" stroke-width="2.2" opacity=".85"/>` +
        `<circle cx="${px(s.x)}" cy="${px(s.y)}" r="3.2" fill="${color}"/>` +
        '</g>';
    }
    const shape = state.shapes.find((item) => item.id === cur.shapeId);
    if (!shape) return '';
    if (shape.type === 'circle') {
      const c = pos.get(shape.center);
      if (!c) return '';
      const sc = screen(c);
      return `<circle class="replay-focus" cx="${px(sc.x)}" cy="${px(sc.y)}" r="${px(shape.r * state.view.scale)}" fill="none" stroke="${color}" stroke-width="3.2"/>`;
    }
    if (shape.type === 'polygon') {
      const pts = shape.pts.map((name) => pos.get(name));
      if (pts.some((p) => !p)) return '';
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${px(toScreenX(p.x))} ${px(toScreenY(p.y))}`).join(' ') + ' Z';
      return `<path class="replay-focus" d="${d}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linejoin="round"/>`;
    }
    const A = pos.get(shape.a);
    const B = pos.get(shape.b);
    if (!A || !B) return '';
    const ext = extendScreen(screen(A), screen(B), shape.type);
    if (!ext) return '';
    return `<line class="replay-focus" x1="${px(ext.x1)}" y1="${px(ext.y1)}" x2="${px(ext.x2)}" y2="${px(ext.y2)}" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/>`;
  }

  /* ============================ 渲染主流程 ============================ */

  function render() {
    if (!els.stage || !W || !H) return;
    const pos = computePositions();
    let out = '';
    if (state.settings.axes) out += drawAxes(pos);
    out += drawFunctionLayer();
    out += drawShapes(pos);
    out += drawConditionMarks(pos);
    out += drawAngles(pos);
    out += drawLengthLabels(pos);
    out += drawPoints(pos);
    out += drawReplayFocus(pos);
    out += drawSnapHint(pos);
    out += drawCreatePreview(pos);
    out += drawToolboxPreview(pos);
    els.stage.innerHTML = out;
    els.emptyHint.classList.toggle('hidden', state.points.size > 0 || hasVisibleFunctions());
    updateInfoCard();
  }

  function refresh() {
    render();
    renderPanel();
    renderValidationPanel();
  }

  /* ============================ 侧栏 ============================ */

  function renderPanel() {
    if (!els.selectedBar) return;
    const sel = state.selection;
    let selObj = null;
    let selKind = '';

    if (sel) {
      if (sel.kind === 'point') {
        selObj = state.points.get(sel.name);
        selKind = 'point';
      } else {
        selObj = state.shapes.find((s) => s.id === sel.id);
        selKind = 'shape';
      }
    }

    if (!selObj) {
      els.selectedBar.className = 'selected-bar';
      els.selectedBar.innerHTML = '<div class="selected-title">未选中对象 · 点击画布中的点、线或图形，可修改颜色</div>';
    } else {
      els.selectedBar.className = 'selected-bar active';
      const color = (selObj.color || DEFAULT_COLOR).toLowerCase();
      const label = selKind === 'point' ? `点 ${selObj.name}` : shapeShortLabel(selObj);
      const type = selKind === 'point' ? POINT_TYPE[selObj.type] : shapeBadge(selObj).text;
      els.selectedBar.innerHTML =
        `<div class="selected-title">选中：<b>${label}</b><span class="sel-type">${type}</span></div>` +
        '<div class="swatches">' +
        COLORS.map((c) =>
          `<button type="button" class="swatch${c.hex.toLowerCase() === color ? ' active' : ''}" ` +
          `style="background:${c.hex}" data-color="${c.hex}" title="${c.name}色" aria-label="${c.name}色"></button>`
        ).join('') +
        '</div>';
    }

    let html = '';
    const points = [...state.points.values()];
    if (!points.length && !state.shapes.length) {
      html = '<p class="hint" style="margin:0">还没有图形，先在上方输入关键字吧。</p>';
    } else {
      if (points.length) {
        html += `<div class="group-label">点 · ${points.length}</div>`;
        for (const p of points) {
          const selected = sel && sel.kind === 'point' && sel.name === p.name;
          const dynamic = isDraggablePoint(p);
          html += `<div class="obj-row${selected ? ' selected' : ''}" data-kind="point" data-name="${p.name}" role="button" tabindex="0">` +
            `<span class="dot" style="background:${p.color}"></span>` +
            `<span class="obj-name">${p.name}</span>` +
            `<span class="obj-type${dynamic ? ' dynamic' : ''}">${POINT_TYPE[p.type]}</span>` +
            `<button class="icon-btn" type="button" data-del-point="${p.name}" title="删除点 ${p.name}" aria-label="删除点 ${p.name}">✕</button>` +
            '</div>';
        }
      }
      if (state.shapes.length) {
        html += `<div class="group-label">线 / 形 · ${state.shapes.length}</div>`;
        for (const s of state.shapes) {
          const selected = sel && sel.kind === 'shape' && sel.id === s.id;
          const badge = shapeBadge(s);
          html += `<div class="obj-row${selected ? ' selected' : ''}" data-kind="shape" data-id="${s.id}" role="button" tabindex="0">` +
            `<span class="dot" style="background:${s.color}"></span>` +
            `<span class="obj-name">${shapeShortLabel(s)}</span>` +
            `<span class="obj-type${badge.dynamic ? ' dynamic' : ''}">${badge.text}</span>` +
            `<button class="icon-btn" type="button" data-del-shape="${s.id}" title="删除" aria-label="删除 ${shapeShortLabel(s)}">✕</button>` +
            '</div>';
        }
      }
    }
    els.objectList.innerHTML = html;

    const pos = computePositions();
    els.conditionList.innerHTML = state.conditions.map((c) => {
      const ok = conditionSatisfied(c, pos);
      return `<div class="cond-row${ok ? '' : ' bad'}">` +
        `<span class="cond-status">${ok ? '✓' : '✕'}</span>` +
        `<span class="cond-label">${conditionLabel(c)}</span>` +
        `<button class="cond-del" type="button" data-del-cond="${c.id}" title="移除条件" aria-label="移除条件 ${conditionLabel(c)}">✕</button>` +
        '</div>';
    }).join('');
    els.condCount.textContent = state.conditions.length;

    const nl = state.marks.lengths.size;
    const na = state.marks.angles.size;
    els.markSummary.textContent = (nl || na) ? `已标注 ${nl} 条线段、${na} 个角` : '';
    refreshQuickSelectOptions();
    updateCreateUI();
    renderInspector();
    scheduleAux();
  }

  /* ============================ 信息卡 ============================ */

  function lineEquation(A, B) {
    if (!A || !B) return '—';
    if (Math.abs(A.x - B.x) < GEOM_EPS) return `x = ${fmt(A.x)}`;
    const k = (B.y - A.y) / (B.x - A.x);
    const b = A.y - k * A.x;
    if (Math.abs(k) < GEOM_EPS) return `y = ${fmt(b)}`;
    let text = `y = ${fmt(k)}x`;
    if (Math.abs(b) > GEOM_EPS) {
      text += b > 0 ? ` + ${fmt(b)}` : ` - ${fmt(Math.abs(b))}`;
    }
    return text;
  }

  function polygonPerimeterArea(pts) {
    return {
      perimeter: window.GeoCore.polygonPerimeter(pts),
      area: window.GeoCore.polygonArea(pts)
    };
  }

  function updateInfoCard() {
    if (!els.infoCard) return;
    const sel = state.selection;
    if (!sel) {
      els.infoCard.classList.add('hidden');
      return;
    }
    const pos = computePositions();
    let title = '';
    let badge = '';
    let color = DEFAULT_COLOR;
    const rows = [];
    let tip = '';

    if (sel.kind === 'point') {
      const p = state.points.get(sel.name);
      if (!p) {
        els.infoCard.classList.add('hidden');
        return;
      }
      const v = pos.get(p.name);
      title = p.name;
      badge = POINT_TYPE[p.type];
      color = p.color;
      if (v) {
        const xText = p.exactX || fmtCoord(v.x);
        const yText = p.exactY || fmtCoord(v.y);
        rows.push(['坐标', `(${xText}, ${yText})`]);
        if (/[√π]/.test((p.exactX || '') + (p.exactY || ''))) {
          rows.push(['近似', `(${fmt(v.x, 3)}, ${fmt(v.y, 3)})`]);
        }
      } else {
        rows.push(['坐标', '当前无法确定']);
      }
      if (p.type === 'free') tip = '按住并拖动这个空心圆点，可以自由移动。';
      else if (p.type === 'onSeg') tip = `按住拖动，可在线段 ${p.a}${p.b} 上滑动。`;
      else if (p.type === 'onLine') tip = `按住拖动，可在直线 ${p.a}${p.b} 上滑动。`;
      else if (p.type === 'onRay') tip = `按住拖动，可在射线 ${p.a}${p.b} 上滑动。`;
      else if (p.type === 'onCircle') tip = `按住拖动，可在圆 ${p.center} 上滑动。`;
      else if (p.type === 'mid') tip = '中点由两端点决定，不能直接拖动。';
      else if (p.type === 'inter') tip = '交点由两条直线决定，不能直接拖动。';
      else if (p.type === 'foot') tip = `垂足由 ${p.from} 与 ${p.a}${p.b} 的垂直关系决定，会随基础点自动更新。`;
      else if (p.type === 'bisectorPt') tip = `角平分点由 ∠${p.a}${p.v}${p.b} 决定，会随角的边自动更新。`;
      else if (p.type === 'dist') tip = `与点 ${p.center} 的距离保持 ${fmt(p.radius)}，拖动可改变方向。`;
      else if (p.type === 'anglePt') tip = `角度被约束为 ${fmt(p.angle * 180 / Math.PI, 1)}°，拖动可改变该边的长度。`;
      else if (p.type === 'equalSegPt') tip = `与线段 ${p.a}${p.b} 等长，拖动可改变方向。`;
      else if (p.type === 'equalArcPt') tip = '由等弧条件确定，不能直接拖动。';
      else if (p.type === 'thales') tip = '由直角条件确定，可在以 AC 为直径的圆上拖动。';
      else if (p.type === 'isoPt') tip = '到顶点的距离等于另一腰，拖动可改变方向。';
      else if (p.type === 'equiPt') tip = '由等边三角形条件确定，不能直接拖动。';
      else if (p.type === 'rectD') tip = '拖动可改变长方形的高。';
      else if (p.type === 'rhombusD') tip = '拖动可改变菱形的方向。';
      else if (['rectC', 'squareC', 'squareD', 'paraC', 'rhombusC', 'trapC',
        'rtrapD', 'rtrapC', 'isoTrapD', 'isoTrapC'].includes(p.type)) {
        tip = '由特殊图形条件确定，不能直接拖动。';
      }
    } else {
      const s = state.shapes.find((x) => x.id === sel.id);
      if (!s) {
        els.infoCard.classList.add('hidden');
        return;
      }
      title = shapeTitle(s);
      badge = shapeBadge(s).text;
      color = s.color;

      if (s.type === 'segment') {
        const A = pos.get(s.a);
        const B = pos.get(s.b);
        if (A && B) {
          const value = window.GeoCore.dist(A, B);
          const info = exactLengthInfo(A, B);
          rows.push(['长度', fmt(value, 2)]);
          rows.push(['精确值', segmentExactHint(s.a, s.b) || info.exact || `≈ ${fmt(value, 6)}`]);
          const mid = window.GeoCore.midpoint(A, B);
          rows.push(['中点', `(${fmtCoord(mid.x)}, ${fmtCoord(mid.y)})`]);
        }
      } else if (s.type === 'line' || s.type === 'ray') {
        const A = pos.get(s.a);
        const B = pos.get(s.b);
        rows.push(['方程', lineEquation(A, B)]);
        if (s.type === 'ray' && A) rows.push(['起点', `${s.a}(${fmtCoord(A.x)}, ${fmtCoord(A.y)})`]);
      } else if (s.type === 'polygon') {
        const pts = s.pts.map((n) => pos.get(n));
        if (pts.every(Boolean)) {
          const info = polygonPerimeterArea(pts);
          rows.push(['周长', fmt(info.perimeter, 2)]);
          rows.push(['面积', fmt(info.area, 2)]);
        }
      } else if (s.type === 'circle') {
        const C = pos.get(s.center);
        rows.push(['半径', s.exactR || fmt(s.r, 2)]);
        if (C) rows.push(['圆心', `(${fmtCoord(C.x)}, ${fmtCoord(C.y)})`]);
        rows.push(['周长', fmt(2 * Math.PI * s.r, 2)]);
        rows.push(['面积', fmt(Math.PI * s.r * s.r, 2)]);
      }
      if (s.shapeType) {
        tip = `${SPECIAL_SHAPES[s.shapeType]}条件已生效；拖动空心顶点可改变图形。`;
      } else if (shapeIsDynamic(s)) {
        tip = '拖动图形中的空心圆点，图形会实时变化。';
      }
    }

    els.infoCard.innerHTML =
      `<div class="info-head"><span class="dot" style="background:${color}"></span>` +
      `<span class="info-name">${title}</span>` +
      `<span class="info-badge">${badge}</span>` +
      '<button type="button" class="info-close" aria-label="关闭">×</button></div>' +
      rows.map(([k, v]) => `<div class="info-row"><span>${k}</span><b>${v}</b></div>`).join('') +
      (tip ? `<p class="info-tip">${tip}</p>` : '');
    els.infoCard.classList.remove('hidden');
  }

  /* ============================ 命中测试 ============================ */

  function distToSegment(sx, sy, x1, y1, x2, y2) {
    return window.GeoCore.distToSegment(
      { x: sx, y: sy },
      { x: x1, y: y1 },
      { x: x2, y: y2 }
    );
  }

  function findNearestPoint(sx, sy, pos) {
    // 命中半径与可拖动点优先级（像素）：动点与定点重合或几乎重合时优先选动点，
    // 否则按最近距离命中。若采用“动点无条件优先”，距光标 10px 的动点会抢走正下方的定点；
    // 这里用等效距离扣减（仅 2px 权重）实现优先级，既修复重合时无法拖动动点，
    // 又保留定点在明显更近时仍可被选中的能力。
    const POINT_HIT_RADIUS = 14;
    const DRAGGABLE_PRIORITY = 2;
    let best = null;
    for (const name of state.points.keys()) {
      if (!replayPointVisible(name)) continue;
      const v = pos.get(name);
      if (!v) continue;
      const s = screen(v);
      const d = Math.hypot(sx - s.x, sy - s.y);
      if (d > POINT_HIT_RADIUS) continue;
      const movable = isDraggablePoint(state.points.get(name));
      const score = d - (movable ? DRAGGABLE_PRIORITY : 0);
      if (!best || score < best.score || (score === best.score && movable && !best.movable)) {
        best = { name, d, s, score, movable };
      }
    }
    return best ? { name: best.name, d: best.d, s: best.s } : null;
  }

  function hitEdge(sx, sy, pos) {
    let best = null;
    for (const e of buildEdges(pos)) {
      if (!replayShapeVisible(e.shape)) continue;
      const d = distToSegment(sx, sy, e.x1, e.y1, e.x2, e.y2);
      if (d <= 8.5 && (!best || d < best.d)) best = { edge: e, d };
    }
    return best;
  }

  function hitCircle(sx, sy, pos) {
    let best = null;
    for (const s of state.shapes) {
      if (!replayShapeVisible(s)) continue;
      if (s.type !== 'circle') continue;
      const c = pos.get(s.center);
      if (!c) continue;
      const sc = screen(c);
      const d = Math.abs(Math.hypot(sx - sc.x, sy - sc.y) - s.r * state.view.scale);
      if (d <= 7.5 && (!best || d < best.d)) best = { shape: s, d };
    }
    return best;
  }

  function hitLengthLabel(sx, sy, pos) {
    if (state.replay) return null;
    if (!state.marks.lengths.size) return null;
    const edges = buildEdges(pos);
    for (const key of state.marks.lengths) {
      const parts = key.split('|');
      const a = parts[0];
      const b = parts[1];
      const A = pos.get(a);
      const B = pos.get(b);
      if (!A || !B) continue;
      const edge = edges.find((e) =>
        e.canMeasure && ((e.a === a && e.b === b) || (e.a === b && e.b === a))
      );
      if (!edge) continue;
      const lp = lengthLabelPoint(A, B);
      if (Math.hypot(sx - lp.x, sy - lp.y) <= 24) {
        return { key, shape: edge.shape };
      }
    }
    return null;
  }

  function hitAngle(sx, sy, pos) {
    const cands = buildAngleCandidates(pos);
    let best = null;
    for (const c of cands) {
      const dx = sx - c.V.x;
      const dy = sy - c.V.y;
      const dist = Math.hypot(dx, dy);
      const labelAngle = c.a1 + c.delta / 2;
      const lx = clamp(c.V.x + Math.cos(labelAngle) * (c.r + 30), 46, W - 46);
      const ly = clamp(c.V.y + Math.sin(labelAngle) * (c.r + 30), 18, H - 18);
      const labelDist = Math.hypot(sx - lx, sy - ly);
      const onArc = Math.abs(dist - c.r) <= 11;
      let inside = false;
      if (onArc) {
        const off = normalizeAngle(Math.atan2(dy, dx) - c.a1);
        const eps = 0.12;
        if (c.delta >= 0) inside = off >= -eps && off <= c.delta + eps;
        else inside = off <= eps && off >= c.delta - eps;
      }
      if (!inside && labelDist > 22) continue;
      const score = inside ? Math.abs(dist - c.r) : labelDist + 4;
      if (!best || score < best.score) best = { c, score };
    }
    return best ? best.c : null;
  }

  function toggleAngle(c) {
    const key = c.key;
    if (state.marks.angles.has(key)) {
      state.marks.angles.delete(key);
      state.extraAngles.delete(key);
    } else {
      state.marks.angles.add(key);
      if (c.explicit) state.extraAngles.set(key, { v: c.v, a: c.a, b: c.b });
    }
    refresh();
  }

  /* ============================ 交互 ============================ */

  function eventScreen(e) {
    const rect = els.stage.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function handleClick(sx, sy) {
    const pos = computePositions();
    if (toolboxSession) {
      handleToolboxCanvasClick(sx, sy, pos);
      return;
    }
    if (state.guidePick) {
      const pt = findNearestPoint(sx, sy, pos);
      if (pt) {
        handleGuidePick({ kind: 'point', name: pt.name });
        return;
      }
      const edge = hitEdge(sx, sy, pos);
      if (edge) {
        handleGuidePick({ kind: 'segment', a: edge.edge.a, b: edge.edge.b, id: edge.edge.shape.id });
        return;
      }
      toast(state.guidePick.kind === 'point' ? '这里没有点，请点选一个点' : '这里没有线段，请点选一条线段');
      return;
    }
    const pt = findNearestPoint(sx, sy, pos);
    if (pt) {
      state.selection = { kind: 'point', name: pt.name };
      refresh();
      return;
    }

    const circle = hitCircle(sx, sy, pos);
    if (circle) {
      state.selection = { kind: 'shape', id: circle.shape.id };
      refresh();
      return;
    }

    const lengthLabel = hitLengthLabel(sx, sy, pos);
    const edge = hitEdge(sx, sy, pos);
    if (edge) {
      state.selection = { kind: 'shape', id: edge.edge.shape.id };
      if (edge.edge.canMeasure) {
        const key = lengthKey(edge.edge.a, edge.edge.b);
        if (state.marks.lengths.has(key)) {
          state.marks.lengths.delete(key);
          state.marks.lengthExact.delete(key);
        } else {
          state.marks.lengths.add(key);
          state.marks.lengthExact.delete(key);
        }
      }
      refresh();
      return;
    }

    if (lengthLabel) {
      state.selection = { kind: 'shape', id: lengthLabel.shape.id };
      if (state.marks.lengthExact.has(lengthLabel.key)) state.marks.lengthExact.delete(lengthLabel.key);
      else state.marks.lengthExact.add(lengthLabel.key);
      refresh();
      return;
    }

    const ang = hitAngle(sx, sy, pos);
    if (ang) {
      toggleAngle(ang);
      return;
    }

    state.selection = null;
    state.hoverVertex = null;
    refresh();
  }

  function dragPointTo(name, sx, sy) {
    const p = state.points.get(name);
    if (!p) return;
    const m = toMath(sx, sy);
    const pos = computePositions();
    state.snapHint = null;

    if (p.type === 'free') {
      let x = m.x;
      let y = m.y;
      if (state.settings.snapInt) {
        x = Math.round(x);
        y = Math.round(y);
      } else if (state.settings.snap) {
        x = Math.round(x * 2) / 2;
        y = Math.round(y * 2) / 2;
      }
      p.x = x;
      p.y = y;
      delete p.exactX;
      delete p.exactY;
      applyFreeAngleSnap(name);
    } else if (p.type === 'onSeg' || p.type === 'onLine' || p.type === 'onRay') {
      const A = pos.get(p.a);
      const B = pos.get(p.b);
      if (!A || !B) return;
      const vx = B.x - A.x;
      const vy = B.y - A.y;
      const l2 = vx * vx + vy * vy;
      if (l2 < 1e-12) return;
      let t = ((m.x - A.x) * vx + (m.y - A.y) * vy) / l2;
      if (p.type === 'onSeg') t = clamp(t, 0, 1);
      else if (p.type === 'onRay') t = Math.max(0, t);
      p.t = t;
    } else if (p.type === 'onCircle') {
      const C = pos.get(p.center);
      if (!C) return;
      p.theta = Math.atan2(m.y - C.y, m.x - C.x);
      applyCentralAngleSnap(name);
    } else if (p.type === 'dist') {
      const C = pos.get(p.center);
      if (!C) return;
      p.theta = Math.atan2(m.y - C.y, m.x - C.x);
    } else if (p.type === 'anglePt') {
      const V = pos.get(p.v);
      const R = pos.get(p.p);
      if (!V || !R) return;
      const dx = R.x - V.x;
      const dy = R.y - V.y;
      const len = window.GeoCore.dist(V, R);
      if (len < GEOM_EPS) return;
      const a = Math.atan2(dy, dx) + (p.side || 1) * p.angle;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      p.r = Math.max(0.2, (m.x - V.x) * ux + (m.y - V.y) * uy);
    } else if (p.type === 'equalSegPt') {
      const C = pos.get(p.c);
      if (!C) return;
      p.theta = Math.atan2(m.y - C.y, m.x - C.x);
    } else if (p.type === 'thales') {
      const A = pos.get(p.a);
      const C = pos.get(p.c);
      if (!A || !C) return;
      const mid = window.GeoCore.midpoint(A, C);
      p.phi = Math.atan2(m.y - mid.y, m.x - mid.x);
    } else if (p.type === 'isoPt') {
      const A = pos.get(p.a);
      if (!A) return;
      p.phi = Math.atan2(m.y - A.y, m.x - A.x);
    } else if (p.type === 'rectD') {
      const A = pos.get(p.a);
      const B = pos.get(p.b);
      if (!A || !B) return;
      const len = window.GeoCore.dist(A, B);
      if (len < GEOM_EPS) return;
      const nx = -(B.y - A.y) / len;
      const ny = (B.x - A.x) / len;
      let h = (m.x - A.x) * nx + (m.y - A.y) * ny;
      if (Math.abs(h) < 0.15) h = h < 0 ? -0.15 : 0.15;
      p.h = h;
    } else if (p.type === 'rhombusD') {
      const A = pos.get(p.a);
      if (!A) return;
      p.phi = Math.atan2(m.y - A.y, m.x - A.x);
    }
    render();
    // 拖动过程中不做完整几何验证：鼠标每动一次就跑一遍 Validator 会明显掉帧。
    // 松手时由 onPointerUp → endGesture（Action 事务）统一验证一次。
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const { x: sx, y: sy } = eventScreen(e);
    if (e.pointerType === 'touch') {
      touchPointers.set(e.pointerId, { x: sx, y: sy });
      if (touchPointers.size >= 2) {
        try { els.stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        beginPinch();
        e.preventDefault();
        return;
      }
    }
    if (state.create.mode && document.activeElement &&
      document.activeElement.tagName === 'BUTTON') {
      document.activeElement.blur();
    }
    const pos = computePositions();
    const pt = findNearestPoint(sx, sy, pos);
    state.hoverVertex = null;
    state.snapHint = null;

    if (pt && !toolboxSession && isDraggablePoint(state.points.get(pt.name))) {
      state.selection = { kind: 'point', name: pt.name };
      beginGesture();
      dragState = {
        mode: 'point', name: pt.name,
        startX: sx, startY: sy, moved: false
      };
      els.stage.style.cursor = 'grabbing';
    } else {
      dragState = {
        mode: 'pan',
        startX: sx, startY: sy,
        cx: state.view.cx, cy: state.view.cy,
        moved: false,
        lastX: sx, lastY: sy
      };
    }

    try {
      els.stage.setPointerCapture(e.pointerId);
    } catch (err) { /* ignore */ }
    render();
    e.preventDefault();
  }

  function onPointerMove(e) {
    const { x: sx, y: sy } = eventScreen(e);
    if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
      touchPointers.set(e.pointerId, { x: sx, y: sy });
      if (pinchState && touchPointers.size >= 2) {
        updatePinch();
        e.preventDefault();
        return;
      }
    }

    if (dragState) {
      const dx = sx - dragState.startX;
      const dy = sy - dragState.startY;
      if (Math.hypot(dx, dy) > 2.5) dragState.moved = true;

      if (dragState.mode === 'pan') {
        state.view.cx = dragState.cx - dx / state.view.scale;
        state.view.cy = dragState.cy + dy / state.view.scale;
        dragState.lastX = sx;
        dragState.lastY = sy;
        render();
      } else {
        dragPointTo(dragState.name, sx, sy);
      }
      return;
    }

    if (state.create.mode) {
      state.create.pointer = { x: sx, y: sy };
      state.hoverVertex = null;
      render();
      return;
    }

    updateHover(sx, sy);
  }

  function onPointerUp(e) {
    if (e.pointerType === 'touch') {
      touchPointers.delete(e.pointerId);
      try { els.stage.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (pinchState) {
        if (touchPointers.size >= 2) return;
        endPinch();
        syncViewInputs();
        return;
      }
    }
    if (!dragState) return;
    const { x: sx, y: sy } = eventScreen(e);
    const ds = dragState;
    dragState = null;
    state.snapHint = null;

    try {
      els.stage.releasePointerCapture(e.pointerId);
    } catch (err) { /* ignore */ }

    if (!ds.moved) {
      if (ds.mode === 'point') historyManager.clearGesture();
      if (ds.fromPinch) { /* 捏合结束后的抬手不触发点击 */ }
      else if (state.create.mode) handleCreateClick(sx, sy);
      else handleClick(sx, sy);
    } else {
      if (ds.mode === 'pan') syncViewInputs();
      else if (ds.mode === 'point') {
        endGesture(`拖动点 ${ds.name}`, ds.name);
        // 拖动期间的验证被跳过（见 dragPointTo），松手后统一补一次，
        // 保证即使本次拖动没有产生历史条目，验证状态也与最终几何一致。
        validateGeometry();
      }
      refresh();
    }
    els.stage.style.cursor = state.create.mode ? 'crosshair' : 'grab';
  }

  function beginPinch() {
    const pts = [...touchPointers.values()];
    if (pts.length < 2 || !W || !H) return;
    const [p1, p2] = pts;
    pinchState = {
      startDist: Math.max(1, Math.hypot(p1.x - p2.x, p1.y - p2.y)),
      startMid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      startView: { cx: state.view.cx, cy: state.view.cy, scale: state.view.scale }
    };
    if (dragState) {
      const gesture = historyManager.pendingGesture();
      if (dragState.mode === 'point' && gesture && window.GeoCore) {
        /* 双指落下时中止单指拖动，避免点被意外移动 */
        window.GeoCore.restoreState(state, gesture);
        refresh();
      }
      historyManager.clearGesture();
      dragState = null;
    }
    state.snapHint = null;
    els.stage.style.cursor = 'grab';
    updatePinch();
  }

  function updatePinch() {
    if (!pinchState || !W || !H) return;
    const pts = [...touchPointers.values()];
    if (pts.length < 2) return;
    const [p1, p2] = pts;
    const distance = Math.max(1, Math.hypot(p1.x - p2.x, p1.y - p2.y));
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const view = pinchState.startView;
    const nextScale = clamp(view.scale * (distance / pinchState.startDist), 14, 420);
    if (!Number.isFinite(nextScale) || nextScale <= 0) return;
    const anchor = {
      x: view.cx + (pinchState.startMid.x - W / 2) / view.scale,
      y: view.cy + (H / 2 - pinchState.startMid.y) / view.scale
    };
    state.view.scale = nextScale;
    state.view.cx = anchor.x - (mid.x - W / 2) / nextScale;
    state.view.cy = anchor.y - (H / 2 - mid.y) / nextScale;
    render();
    clearTimeout(viewSyncTimer);
    viewSyncTimer = setTimeout(syncViewInputs, 180);
  }

  function endPinch() {
    pinchState = null;
    const remaining = [...touchPointers.values()][0] || null;
    dragState = remaining ? {
      mode: 'pan',
      startX: remaining.x,
      startY: remaining.y,
      cx: state.view.cx,
      cy: state.view.cy,
      moved: false,
      lastX: remaining.x,
      lastY: remaining.y,
      fromPinch: true
    } : null;
    els.stage.style.cursor = 'grab';
  }

  function onPointerLeave(e) {
    if (e && e.pointerType === 'touch') return;
    if (dragState) return;
    state.snapHint = null;
    if (state.create.mode) {
      if (state.create.pointer) {
        state.create.pointer = null;
        render();
      }
      return;
    }
    if (state.hoverVertex) {
      state.hoverVertex = null;
      render();
    }
  }

  function updateHover(sx, sy) {
    if (!W) return;
    const pos = computePositions();
    const pt = findNearestPoint(sx, sy, pos);
    let cursor = 'grab';
    let hv = null;

    if (pt) {
      cursor = isDraggablePoint(state.points.get(pt.name)) ? 'grab' : 'pointer';
      hv = pt.name;
    } else {
      if (hitEdge(sx, sy, pos) || hitCircle(sx, sy, pos) || hitLengthLabel(sx, sy, pos)) cursor = 'pointer';
      const cands = buildAngleCandidates(pos);
      let best = Infinity;
      for (const c of cands) {
        const d = Math.hypot(sx - c.V.x, sy - c.V.y);
        if (d < best && d < 70) {
          best = d;
          hv = c.v;
        }
      }
      if (hv) cursor = 'pointer';
    }

    if (hv !== state.hoverVertex) {
      state.hoverVertex = hv;
      render();
    }
    els.stage.style.cursor = cursor;
  }

  function onWheel(e) {
    e.preventDefault();
    const { x: sx, y: sy } = eventScreen(e);
    const before = toMath(sx, sy);
    const factor = Math.exp(-e.deltaY * 0.0014);
    const nextScale = clamp(state.view.scale * factor, 14, 420);
    if (nextScale === state.view.scale) return;
    state.view.scale = nextScale;
    state.view.cx = before.x - (sx - W / 2) / nextScale;
    state.view.cy = before.y - (H / 2 - sy) / nextScale;
    render();
    clearTimeout(viewSyncTimer);
    viewSyncTimer = setTimeout(syncViewInputs, 180);
  }

  function zoomBy(factor) {
    const before = { x: state.view.cx, y: state.view.cy };
    state.view.scale = clamp(state.view.scale * factor, 14, 420);
    state.view.cx = before.x;
    state.view.cy = before.y;
    syncViewInputs();
    render();
  }

  /* ============================ 删除与清理 ============================ */

  function clearSelectionIfGone(dead) {
    const sel = state.selection;
    if (!sel) return;
    if (sel.kind === 'point' && dead.has(sel.name)) state.selection = null;
    if (sel.kind === 'shape' && !state.shapes.some((s) => s.id === sel.id)) state.selection = null;
  }

  function pruneMarks() {
    const pos = computePositions();
    const edges = buildEdges(pos);
    const edgeKeys = new Set(edges.filter((e) => e.canMeasure).map((e) => lengthKey(e.a, e.b)));
    for (const key of [...state.marks.lengths]) {
      if (!edgeKeys.has(key)) state.marks.lengths.delete(key);
    }
    for (const key of [...state.marks.lengthExact]) {
      if (!state.marks.lengths.has(key)) state.marks.lengthExact.delete(key);
    }
    for (const key of [...state.extraAngles.keys()]) {
      if (!state.marks.angles.has(key)) state.extraAngles.delete(key);
    }
    const candKeys = new Set(buildAngleCandidates(pos).map((c) => c.key));
    for (const key of [...state.marks.angles]) {
      if (!candKeys.has(key)) state.marks.angles.delete(key);
    }
  }

  function removePointsCascade(initial) {
    const dead = new Set(initial);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [name, p] of state.points) {
        if (dead.has(name)) continue;
        if (pointRefs(p).some((r) => dead.has(r))) {
          dead.add(name);
          grew = true;
        }
      }
    }
    const beforeShapes = state.shapes.length;
    state.shapes = state.shapes.filter((s) => !shapeRefs(s).some((r) => dead.has(r)));
    const removedShapes = beforeShapes - state.shapes.length;
    for (const name of dead) state.points.delete(name);
    pruneConditions(dead);

    for (const key of [...state.marks.lengths]) {
      const [a, b] = key.split('|');
      if (dead.has(a) || dead.has(b)) state.marks.lengths.delete(key);
    }
    for (const key of [...state.marks.angles]) {
      const [v, pair] = key.split(':');
      const [a, b] = (pair || '').split('-');
      if (dead.has(v) || dead.has(a) || dead.has(b)) {
        state.marks.angles.delete(key);
        state.extraAngles.delete(key);
      }
    }
    clearSelectionIfGone(dead);
    pruneMarks();
    return { dead, removedShapes };
  }

  function deletePoint(name) {
    if (!state.points.has(name)) return;
    const insideBatch = !!actionBatchContext;
    const result = removePointsCascade([name]);
    state.hoverVertex = null;
    if (insideBatch) return;
    validateGeometry();
    refresh();
    pushHistory(`删除点 ${name}`, takeSnapshot());
    const extra = result.dead.size > 1 ? `，同时移除 ${result.dead.size - 1} 个关联点` : '';
    const shapes = result.removedShapes ? `，${result.removedShapes} 个关联图形` : '';
    toast(`已删除点 ${name}${extra}${shapes}`);
  }

  function deleteShape(id) {
    const shape = state.shapes.find((s) => s.id === id);
    if (!shape) return;
    const insideBatch = !!actionBatchContext;

    if (shape.type === 'circle') {
      for (const c of [...state.conditions]) {
        if (c.kind === 'equalArc' && c.circleId === shape.id) removeConditionInternal(c, true);
      }
    }
    if (shape.type === 'polygon') {
      for (const c of [...state.conditions]) {
        if (c.kind === 'shape' && c.polyId === shape.id) removeConditionInternal(c, true);
      }
    }

    state.shapes = state.shapes.filter((s) => s.id !== id);

    if (shape.type === 'circle') {
      const dead = [];
      for (const [name, p] of state.points) {
        if (p.type === 'onCircle' && p.center === shape.center && Math.abs(p.radius - shape.r) < GEOM_EPS) {
          dead.push(name);
        }
      }
      if (dead.length) {
        removePointsCascade(dead);
      }
    }

    if (state.selection && state.selection.kind === 'shape' && state.selection.id === id) {
      state.selection = null;
    }
    pruneMarks();
    if (insideBatch) return;
    validateGeometry();
    refresh();
    pushHistory(`删除${shapeShortLabel(shape)}`, takeSnapshot());
    toast(`已删除${shapeShortLabel(shape)}`);
  }

  function clearObjects() {
    if (replayState) stopReplay();
    if (toolboxSession) dropToolboxSession(false);
    state.points.clear();
    state.shapes = [];
    state.marks.lengths.clear();
    state.marks.angles.clear();
    state.marks.lengthExact.clear();
    state.extraAngles.clear();
    state.conditions = [];
    state.condSeq = 1;
    state.seq = 1;
    state.create = { mode: null, points: [], center: null, pointer: null };
    state.nlActive = null;
    state.selection = null;
    state.hoverVertex = null;
    state.guidePick = null;
    resetFunctionSession();
  }

  function resetClearButton() {
    clearTimeout(clearTimer);
    clearArmed = false;
    if (els.clearAll) {
      els.clearAll.textContent = '清空画布';
      els.clearAll.classList.remove('confirm');
    }
  }

  function clearAll() {
    if (practiceState) exitPractice(true);
    transact('清空画布', () => {
      executeActions([{ type: 'clear', raw: '清空画布' }], {
        label: '清空画布',
        recordHistory: false,
        fitOnFirst: false
      });
      state.view = { cx: 0, cy: 0, scale: 70 };
    });
    syncViewInputs();
    showMessages([], []);
    toast('画布已清空');
  }

  /* ============================ 视角 ============================ */

  function fitView(doRender) {
    if (!W || !H) return;
    const pos = computePositions();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let count = 0;

    for (const [name] of state.points) {
      const v = pos.get(name);
      if (!v) continue;
      minX = Math.min(minX, v.x);
      maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
      count++;
    }

    for (const s of state.shapes) {
      if (s.type !== 'circle') continue;
      const c = pos.get(s.center);
      if (!c) continue;
      minX = Math.min(minX, c.x - s.r);
      maxX = Math.max(maxX, c.x + s.r);
      minY = Math.min(minY, c.y - s.r);
      maxY = Math.max(maxY, c.y + s.r);
    }

    if (!count && !Number.isFinite(minX)) {
      state.view = { cx: 0, cy: 0, scale: 70 };
    } else {
      const pad = 92;
      const width = Math.max(maxX - minX, 1);
      const height = Math.max(maxY - minY, 1);
      let scale = Math.min((W - pad * 2) / width, (H - pad * 2) / height);
      if (!Number.isFinite(scale) || scale <= 0) scale = 70;
      scale = clamp(scale, 16, 160);
      if (count === 1 && state.shapes.length === 0) scale = 70;
      state.view.scale = scale;
      state.view.cx = (minX + maxX) / 2;
      state.view.cy = (minY + maxY) / 2;
    }

    syncViewInputs();
    if (doRender !== false) render();
  }

  function syncViewInputs() {
    if (!els.originX) return;
    els.originX.value = fmt(state.view.cx, 2);
    els.originY.value = fmt(state.view.cy, 2);
  }

  function setViewFromInputs() {
    const x = parseFloat(els.originX.value);
    const y = parseFloat(els.originY.value);
    if (Number.isFinite(x)) state.view.cx = x;
    if (Number.isFinite(y)) state.view.cy = y;
    render();
  }

  function resetView() {
    state.view = { cx: 0, cy: 0, scale: 70 };
    syncViewInputs();
    render();
  }

  function resizeStage() {
    if (!els.stage) return;
    const rect = els.stage.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(320, Math.round(rect.height));
    if (w === W && h === H) return;
    const oldAspect = W && H ? W / H : 0;
    W = w;
    H = h;
    els.stage.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (oldAspect && Math.abs(W / H - oldAspect) > 0.15 && state.points.size > 0) {
      fitView(false);
    }
    render();
  }

  /* ============================ 面板事件 ============================ */

  function showMessages(added, errors) {
    if (!els.msg) return;
    let html = '';
    (added || []).slice(0, 4).forEach((t) => {
      html += `<div class="ok">${escapeHtml(t)}</div>`;
    });
    (errors || []).slice(0, 4).forEach((e) => {
      html += `<div class="err">${escapeHtml(e.line)}：${escapeHtml(e.error)}</div>`;
    });
    const more = (added || []).length + (errors || []).length - 8;
    if (more > 0) html += `<div>另有 ${more} 条结果未显示</div>`;
    els.msg.innerHTML = html;
  }

  function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
  }

  /* ---------------- 改写已有点的确认 ---------------- */

  let redefineSeq = 0;
  const pendingRedefines = new Map();

  function redefineReason(def) {
    if (!def) return '改写点定义';
    if (def.type === 'dist') return `升级为定长约束：绕 ${def.center} 旋转，半径 ${fmt(def.radius)}`;
    if (def.type === 'anglePt') return `升级为定角约束：顶点 ${def.v}，基准臂 ${def.p}`;
    if (def.type === 'equalSegPt') return `升级为等长约束：基准 ${def.c}`;
    if (def.type === 'equalArcPt') return '升级为等弧约束';
    if (def.type === 'isoPt') return '升级为等腰顶点约束';
    return `升级为${POINT_TYPE[def.type] || def.type}约束`;
  }

  /* 在模型副本上预演升级后的位置：不改 state，只用于展示“原坐标 → 新坐标 / 位移”。
   * 返回 { rows, blockers }：rows 覆盖全部待提交定义；blockers 非空时禁止确认。 */
  function defSignature(def) {
    const keys = ['type', 'a', 'b', 'c', 'd', 'center', 'v', 'p', 'from', 'radius', 'angle', 'side', 'r', 'theta', 'h', 'k'];
    return keys.map((k) => `${k}:${def && def[k] !== undefined && def[k] !== null ? def[k] : ''}`).join('|');
  }

  function buildRedefinePreview(plans) {
    if (!plans || !plans.length || !window.GeoSolver || !window.GeoCore) return { rows: [], blockers: [] };
    const blockers = [];
    const byPoint = new Map();
    for (const plan of plans) {
      if (!byPoint.has(plan.point)) byPoint.set(plan.point, []);
      byPoint.get(plan.point).push(plan);
    }
    for (const [name, list] of byPoint) {
      const sigs = new Set(list.map((x) => defSignature(x.def)));
      if (sigs.size > 1) {
        blockers.push(`点 ${name} 在同一批里被 ${list.length} 个不同定义同时要求，提交后会互相覆盖`);
      }
    }
    const clone = new Map();
    for (const [name, p] of state.points) clone.set(name, JSON.parse(JSON.stringify(p)));
    for (const plan of plans) {
      const p = clone.get(plan.point);
      if (!p) {
        blockers.push(`点 ${plan.point} 不在当前模型中，无法预览其新位置`);
        continue;
      }
      for (const k of Object.keys(p)) {
        if (k !== 'name' && k !== 'color') delete p[k];
      }
      Object.assign(p, plan.def, { name: plan.point, color: p.color || DEFAULT_COLOR });
    }
    const before = computePositions();
    let after;
    try {
      after = window.GeoSolver.solve(clone, window.GeoCore);
    } catch (err) {
      return { rows: [], blockers: blockers.concat('升级后的位置无法求解') };
    }
    const rows = [];
    for (const plan of plans) {
      const from = before.get(plan.point);
      const to = after.get(plan.point);
      if (!from || !to) {
        blockers.push(`点 ${plan.point} 的新位置无法确定，升级后图形不可解`);
        continue;
      }
      rows.push({
        point: plan.point,
        kind: plan.kind,
        priorType: plan.priorType,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        delta: Math.hypot(to.x - from.x, to.y - from.y),
        reason: redefineReason(plan.def)
      });
    }
    return { rows, blockers: [...new Set(blockers)] };
  }

  function redefinePreviewHtml(res) {
    const rows = res.redefinePreview || [];
    const blockers = res.redefineBlockers || [];
    const items = rows.map((row) => {
      const tag = row.kind === 'manual' ? '手绘点改写' : '历史定点升级';
      return '<div class="redefine-row">' +
        `<em>${escapeHtml(tag)}</em>` +
        `<b>${escapeHtml(row.point)}</b>` +
        `<span class="redefine-from">(${fmt(row.from.x)}, ${fmt(row.from.y)})</span>` +
        '<span class="redefine-arrow">→</span>' +
        `<span class="redefine-to">(${fmt(row.to.x)}, ${fmt(row.to.y)})</span>` +
        `<span class="redefine-delta">位移 ${fmt(row.delta, 3)}</span>` +
        `<span class="redefine-reason">${escapeHtml(row.reason)}</span>` +
        '</div>';
    }).join('');
    const blocked = blockers.map((text) =>
      `<div class="redefine-blocker">${escapeHtml(text)}</div>`).join('');
    if (!items && !blocked) return '';
    return `<div class="redefine-preview">${items}${blocked}</div>`;
  }

  function redefineHtml(res, id) {
    const names = [];
    for (const e of res.errors || []) {
      if (typeof e.error !== 'string' || e.error.indexOf(REDEFINE_PREFIX) !== 0) continue;
      const m = e.error.match(/点 ([A-Z])/);
      if (m) names.push(m[1]);
    }
    const label = names.length ? [...new Set(names)].join('、') : '已有点';
    const rows = res.redefinePreview || [];
    const blockers = res.redefineBlockers || [];
    const hasHistory = rows.some((row) => row.kind === 'history-upgrade');
    if (blockers.length) {
      return `<div class="redefine-confirm blocked" data-redefine-id="${id}">` +
        `<span>这批操作无法安全提交，已阻止确认（画布未改变）：</span>` +
        redefinePreviewHtml(res) +
        `<button type="button" class="btn mini" data-redefine="cancel" data-redefine-id="${id}">知道了</button>` +
        '</div>';
    }
    const title = rows.length
      ? `将按下列方案改写点 ${escapeHtml(label)} 的定义（仅对这一次操作生效）：`
      : `将改写点 ${escapeHtml(label)} 的定义，原来手动放置的坐标会被覆盖；仅对这一次操作生效。`;
    return `<div class="redefine-confirm" data-redefine-id="${id}">` +
      `<span>${title}</span>` +
      redefinePreviewHtml(res) +
      `<button type="button" class="btn mini" data-redefine="confirm" data-redefine-id="${id}">` +
      `${hasHistory ? '确认升级并提交' : '确认改写'}</button>` +
      `<button type="button" class="btn mini" data-redefine="cancel" data-redefine-id="${id}">取消</button>` +
      '</div>';
  }

  /* ---------------- 手动点坐标调整的确认（E_NEED_AUTH） ---------------- */
  let paramAuthSeq = 0;
  const pendingParamAuths = new Map();

  function paramAuthHtml(rows, id) {
    const items = rows.map((row) => {
      const roleText = row.role === 'vertex' ? '顶点' : row.role === 'anchor' ? '基准臂' : '目标点';
      return '<div class="redefine-row">' +
        `<em>${escapeHtml(roleText)}</em>` +
        `<b>${escapeHtml(row.point)}</b>` +
        `<span class="redefine-from">(${fmt(row.from.x)}, ${fmt(row.from.y)})</span>` +
        '<span class="redefine-arrow">→</span>' +
        `<span class="redefine-to">(${fmt(row.to.x)}, ${fmt(row.to.y)})</span>` +
        `<span class="redefine-delta">位移 ${fmt(row.delta, 3)}</span>` +
        `<span class="redefine-reason">为满足 ${escapeHtml(row.label)}</span>` +
        '</div>';
    }).join('');
    return `<div class="param-confirm" data-param-id="${id}">` +
      '<span>这些点是你手动放置的，满足已知条件需要移动它们（仅本次操作生效）：</span>' +
      `<div class="redefine-preview">${items}</div>` +
      `<button type="button" class="btn mini" data-param-auth="confirm" data-param-id="${id}">确认调整</button>` +
      `<button type="button" class="btn mini" data-param-auth="cancel" data-param-id="${id}">取消</button>` +
      '</div>';
  }

  function offerParamAuth(res, container) {
    const rows = res && res.pendingParamAuth;
    if (!rows || !rows.length || !container) return null;
    const id = 'p' + (++paramAuthSeq);
    pendingParamAuths.set(id, rows.slice());
    container.classList.remove('hidden');
    container.insertAdjacentHTML('beforeend', paramAuthHtml(rows, id));
    return id;
  }

  /* 确认后按同一份计划写入坐标；任一条件被破坏则整体回滚 */
  function applyParamAuth(rows) {
    if (!rows || !rows.length) return { ok: false, error: '没有待确认的调整' };
    const before = takeSnapshot();
    const baseline = phaseCErrorSignature(computeGeometryValidation());
    // 依赖校验：相关点坐标/定义/条件任一变化即判定计划失效，要求重新预览
    const posNow = computePositions();
    for (const row of rows) {
      const currentKey = phaseCDepsKey(row.deps ? row.deps.points : [row.point], posNow);
      const diff = phaseCDepsDiff(row, currentKey);
      if (diff) {
        return { ok: false, error: `点 ${row.point} 的相关输入（${diff}）已变化，本次调整已失效，请重新预览` };
      }
    }
    // 计划可能已过期：只对仍是定点的目标生效，其余情况整体放弃
    for (const row of rows) {
      const p = state.points.get(row.point);
      if (!p || (p.type !== 'fixed' && p.type !== 'free')) {
        if (window.GeoCore && before) window.GeoCore.restoreState(state, before);
        validateGeometry();
        refresh();
        return { ok: false, error: `点 ${row.point} 的定义已变化，本次调整已失效` };
      }
    }
    rows.forEach((row) => {
      const p = state.points.get(row.point);
      p.x = row.to.x;
      p.y = row.to.y;
      p.exactX = fmt(row.to.x);
      p.exactY = fmt(row.to.y);
    });
    const now = phaseCErrorSignature(computeGeometryValidation());
    const introduced = [...now].filter((key) => !baseline.has(key));
    if (introduced.length) {
      if (window.GeoCore && before) window.GeoCore.restoreState(state, before);
      validateGeometry();
      refresh();
      return { ok: false, error: '调整后会破坏已有条件，已回滚本次调整' };
    }
    const after = takeSnapshot();
    const names = rows.map((row) => row.point).join('、');
    pushHistory(`确认调整点 ${names}`, after);
    if (toolboxSession && !toolboxExecuting) dropToolboxSession(false);
    validateGeometry();
    refresh();
    scheduleAux();
    scheduleAutosave();
    return { ok: true, names };
  }

  function settleParamAuth(id, confirmed) {
    const rows = pendingParamAuths.get(id);
    pendingParamAuths.delete(id);
    toolboxParamAuthIds.delete(id);
    document.querySelectorAll(`.param-confirm[data-param-id="${id}"]`).forEach((el) => el.remove());
    if (!rows) return;
    if (!confirmed) {
      toast('已取消调整');
      return;
    }
    const res = applyParamAuth(rows);
    if (res.ok) toast(`已按确认调整点 ${res.names}`);
    else toast(res.error);
  }

  /* 把"需要确认"的结果渲染成可点击的确认条。
   * 每个待确认请求各自持有一条记录与自己的重跑函数，互不覆盖，授权范围与这条提示一一对应。 */
  function offerRedefine(res, container, retry) {
    if (!res || !res.needConfirm || typeof retry !== 'function' || !container) return null;
    const id = 'r' + (++redefineSeq);
    pendingRedefines.set(id, retry);
    container.classList.remove('hidden');
    container.insertAdjacentHTML('beforeend', redefineHtml(res, id));
    return id;
  }

  function settleRedefine(id, confirmed) {
    const retry = pendingRedefines.get(id);
    pendingRedefines.delete(id);
    toolboxAuthIds.delete(id);
    document.querySelectorAll(`.redefine-confirm[data-redefine-id="${id}"]`).forEach((el) => el.remove());
    if (!retry) return;
    if (!confirmed) {
      toast('已取消改写');
      return;
    }
    retry();
  }

  function syncControls() {
    els.axesToggle.checked = state.settings.axes;
    els.gridToggle.checked = state.settings.grid;
    els.gridToggle.disabled = !state.settings.axes;
    els.coordsToggle.checked = state.settings.coords;
    els.coordsToggle.disabled = !state.settings.axes;
    els.snapToggle.checked = state.settings.snap;
    els.snapIntToggle.checked = state.settings.snapInt;
    els.angleSnapToggle.checked = state.settings.angleSnap;
    els.originX.disabled = !state.settings.axes;
    els.originY.disabled = !state.settings.axes;
    els.centerOrigin.disabled = !state.settings.axes;
    syncViewInputs();
  }

  function loadPreset(key) {
    const preset = PRESETS[key];
    if (!preset) return;
    if (practiceState) exitPractice(true);
    resetClearButton();
    transact(`载入示例：${preset.name}`, () => {
      clearObjects();
      state.settings = { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true };
      state.view = { cx: 0, cy: 0, scale: 70 };
      executeText(preset.commands.join('\n'), {
        label: `载入示例：${preset.name}`,
        recordHistory: false,
        allowRedefine: true
      });
    });
    syncControls();
    fitView(false);
    showMessages([], []);
    toast(`已载入示例：${preset.name}`);
  }

  function handleAdd(allowRedefine, pendingText) {
    const text = typeof pendingText === 'string' ? pendingText : els.cmdInput.value;
    if (!text.trim()) {
      els.cmdInput.focus();
      return;
    }
    const result = executeText(text, { label: '命令构造', allowRedefine: allowRedefine === true });
    if (!result.errors.length) els.cmdInput.value = '';
    showMessages(result.added, result.errors);
    offerRedefine(result, els.msg, () => handleAdd(true, text));
    offerParamAuth(result, els.msg);
    hideAuto();
    updateIrrHint();
    if (result.changed) refresh();
  }

  function applySelectedColor(hex) {
    const sel = state.selection;
    if (!sel) return;
    const action = sel.kind === 'point'
      ? { type: 'setColor', targetKind: 'point', name: sel.name, color: hex }
      : { type: 'setColor', targetKind: 'shape', id: sel.id, color: hex };
    const res = executeActions([action], { label: '修改颜色' });
    if (res.errors.length) toast(res.errors[0].error);
  }

  function bindEvents() {
    // 改写已有点的确认条是动态插入的，用委托统一处理
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-redefine]');
      if (!btn) return;
      ev.preventDefault();
      settleRedefine(btn.dataset.redefineId, btn.dataset.redefine === 'confirm');
    });
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-param-auth]');
      if (!btn) return;
      ev.preventDefault();
      settleParamAuth(btn.dataset.paramId, btn.dataset.paramAuth === 'confirm');
    });
    els.nlParseBtn.addEventListener('click', handleNlParse);
    els.nlApplyBtn.addEventListener('click', handleNlApply);
    els.nlInput.addEventListener('input', () => {
      nlPlan = null;
      state.nlActive = null;
      els.nlApplyBtn.disabled = true;
      els.nlPreview.classList.add('hidden');
      els.nlPreview.innerHTML = '';
    });
    els.nlClear.addEventListener('change', () => {
      if (nlPlan && els.nlInput.value.trim()) handleNlParse();
    });
    document.querySelectorAll('[data-nl-example]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const examples = {
          chord: '圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。',
          inscribed: '在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。',
          midpoint: '如图，在△ABC中，AB=AC，D为BC边的中点，连接AD。',
          rightTriangle: '在Rt△ABC中，∠C=90°，AB=4，AC=3。',
          foot: '在△ABC中，D为BC边的中点，过点D作DE⊥AB，垂足为E。'
        };
        els.nlInput.value = examples[btn.dataset.nlExample] || '';
        handleNlParse();
      });
    });

    els.quickType.addEventListener('change', renderQuickForm);
    els.quickAddBtn.addEventListener('click', handleQuickAdd);
    els.quickFields.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleQuickAdd();
      }
    });

    els.addBtn.addEventListener('click', handleAdd);
    els.clearInputBtn.addEventListener('click', () => {
      els.cmdInput.value = '';
      els.msg.innerHTML = '';
      updateIrrHint();
      els.cmdInput.focus();
    });
    els.cmdInput.addEventListener('input', () => {
      autoConvertSqrt();
      updateIrrHint();
    });
    els.cmdInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleAdd();
      }
    });

    const insertChip = (e) => {
      const chip = e.target.closest('[data-chip]');
      if (!chip) return;
      const piece = chip.dataset.chip;
      const current = els.cmdInput.value.trim();
      els.cmdInput.value = current ? current + '\n' + piece : piece;
      els.cmdInput.focus();
      els.cmdInput.scrollTop = els.cmdInput.scrollHeight;
      autoConvertSqrt();
      updateIrrHint();
    };
    els.chips.addEventListener('click', insertChip);
    if (els.condChips) els.condChips.addEventListener('click', insertChip);

    els.conditionList.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del-cond]');
      if (!del) return;
      const res = executeActions([{
        type: 'deleteCondition',
        id: del.dataset.delCond,
        raw: '移除条件'
      }], { label: '移除条件' });
      if (res.errors.length) toast(res.errors[0].error);
    });

    els.axesToggle.addEventListener('change', () => {
      state.settings.axes = els.axesToggle.checked;
      syncControls();
      render();
      renderPanel();
      pushHistory('显示设置', takeSnapshot());
    });
    els.gridToggle.addEventListener('change', () => {
      state.settings.grid = els.gridToggle.checked;
      render();
      pushHistory('显示设置', takeSnapshot());
    });
    els.coordsToggle.addEventListener('change', () => {
      state.settings.coords = els.coordsToggle.checked;
      render();
      pushHistory('显示设置', takeSnapshot());
    });
    els.snapToggle.addEventListener('change', () => {
      state.settings.snap = els.snapToggle.checked;
      if (state.settings.snap) {
        state.settings.snapInt = false;
        els.snapIntToggle.checked = false;
      }
      pushHistory('吸附设置', takeSnapshot());
    });
    els.snapIntToggle.addEventListener('change', () => {
      state.settings.snapInt = els.snapIntToggle.checked;
      if (state.settings.snapInt) {
        state.settings.snap = false;
        els.snapToggle.checked = false;
      }
      pushHistory('吸附设置', takeSnapshot());
    });
    els.angleSnapToggle.addEventListener('change', () => {
      state.settings.angleSnap = els.angleSnapToggle.checked;
      if (!state.settings.angleSnap) {
        state.snapHint = null;
        render();
      }
      pushHistory('角度吸附设置', takeSnapshot());
    });
    els.originX.addEventListener('change', setViewFromInputs);
    els.originY.addEventListener('change', setViewFromInputs);
    els.centerOrigin.addEventListener('click', () => {
      state.view.cx = 0;
      state.view.cy = 0;
      syncViewInputs();
      render();
    });

    els.selectedBar.addEventListener('click', (e) => {
      const swatch = e.target.closest('[data-color]');
      if (swatch) applySelectedColor(swatch.dataset.color);
    });

    els.objectList.addEventListener('click', (e) => {
      const delPoint = e.target.closest('[data-del-point]');
      if (delPoint) {
        e.stopPropagation();
        const name = delPoint.dataset.delPoint;
        const res = executeActions([{
          type: 'deletePoint',
          name,
          raw: `删除点 ${name}`
        }], { label: `删除点 ${name}` });
        if (res.errors.length) toast(res.errors[0].error);
        else if (res.added.length) toast(res.added[0]);
        return;
      }
      const delShape = e.target.closest('[data-del-shape]');
      if (delShape) {
        e.stopPropagation();
        const id = delShape.dataset.delShape;
        const res = executeActions([{
          type: 'deleteShape',
          id,
          raw: '删除图形'
        }], { label: '删除图形' });
        if (res.errors.length) toast(res.errors[0].error);
        else if (res.added.length) toast(res.added[0]);
        return;
      }
      const row = e.target.closest('.obj-row');
      if (!row) return;
      if (row.dataset.kind === 'point') {
        state.selection = { kind: 'point', name: row.dataset.name };
      } else {
        state.selection = { kind: 'shape', id: row.dataset.id };
      }
      refresh();
    });

    els.objectList.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('.obj-row');
      if (!row || e.target !== row) return;
      e.preventDefault();
      row.click();
    });

    els.infoCard.addEventListener('click', (e) => {
      if (e.target.closest('.info-close')) {
        state.selection = null;
        refresh();
      }
    });

    els.measureAllLengths.addEventListener('click', () => {
      const pos = computePositions();
      for (const e of buildEdges(pos)) {
        if (e.canMeasure) state.marks.lengths.add(lengthKey(e.a, e.b));
      }
      state.marks.lengthExact.clear();
      refresh();
      toast(`已标注 ${state.marks.lengths.size} 条线段`);
    });

    els.measureAllAngles.addEventListener('click', () => {
      const pos = computePositions();
      const cands = buildAngleCandidates(pos);
      cands.forEach((c) => state.marks.angles.add(c.key));
      refresh();
      toast(`已标注 ${state.marks.angles.size} 个角`);
    });

    els.clearMarks.addEventListener('click', () => {
      state.marks.lengths.clear();
      state.marks.angles.clear();
      state.marks.lengthExact.clear();
      state.extraAngles.clear();
      refresh();
      toast('已清除全部标注');
    });

    if (els.clearAll) {
      els.clearAll.addEventListener('click', () => {
        if (!clearArmed) {
          clearArmed = true;
          els.clearAll.textContent = '再次点击确认清空';
          els.clearAll.classList.add('confirm');
          clearTimer = setTimeout(() => {
            clearArmed = false;
            els.clearAll.textContent = '清空画布';
            els.clearAll.classList.remove('confirm');
          }, 2800);
          return;
        }
        clearTimeout(clearTimer);
        clearArmed = false;
        els.clearAll.textContent = '清空画布';
        els.clearAll.classList.remove('confirm');
        clearAll();
      });
    }

    els.zoomIn.addEventListener('click', () => zoomBy(1.25));
    els.zoomOut.addEventListener('click', () => zoomBy(0.8));
    els.fitView.addEventListener('click', () => fitView(true));
    els.resetView.addEventListener('click', resetView);

    els.createTools.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-create]');
      if (!btn) return;
      startCanvasTool(btn.dataset.create);
    });
    els.createFinish.addEventListener('click', finishCreatePolygon);
    els.createCancel.addEventListener('click', cancelCreateMode);

    els.stage.addEventListener('pointerdown', onPointerDown);
    els.stage.addEventListener('pointerdown', onStageFunctionPointerDown, true);
    els.stage.addEventListener('pointermove', onPointerMove);
    els.stage.addEventListener('pointerup', onPointerUp);
    els.stage.addEventListener('pointercancel', onPointerUp);
    els.stage.addEventListener('pointerleave', onPointerLeave);
    els.stage.addEventListener('wheel', onWheel, { passive: false });

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
      const editing = ['input', 'textarea', 'select'].includes(tag);
      const onButton = tag === 'button';
      if (e.key === 'Escape') {
        if (!editing && state.create.mode) {
          cancelCreateMode();
          return;
        }
        if (editing || onButton) return;
        state.selection = null;
        state.hoverVertex = null;
        refresh();
        return;
      }
      if (e.key === 'Enter' && !editing && !onButton && state.create.mode === 'polygon') {
        e.preventDefault();
        finishCreatePolygon();
      }
    });

    els.stage.addEventListener('contextmenu', (e) => {
      if (state.create.mode) {
        e.preventDefault();
        cancelCreateMode();
      }
    });
  }

  /* ============================ 统一 Action / 历史 / 工程层 ============================ */

  const historyManager = HISTORY.create({
    limit: 80,
    equal: (a, b) => (window.GeoCore
      ? window.GeoCore.snapshotEqual(a, b)
      : JSON.stringify(a) === JSON.stringify(b)),
    onChange() {
      renderHistory();
      updateToolbar();
      scheduleAux();
      scheduleAutosave();
    }
  });

  const autosave = STORAGE.createAutosave({
    key: 'nl2geometry.autosave.v2',
    delay: 600,
    build() {
      return {
        format: 'nl2geometry',
        version: window.GeoCore ? window.GeoCore.VERSION : '2.0.0',
        document: getDocument(),
        snapshot: takeSnapshot(),
        savedAt: Date.now()
      };
    }
  });
  let auxTimer = null;
  let guideSession = null;
  let toolboxSession = null;
  let toolboxSessionId = 0;
  let toolboxSessionSeq = 0;
  let toolboxAuthEpoch = 0;
  const toolboxAuthIds = new Set();
  const toolboxParamAuthIds = new Set();
  let toolboxPreviewSeq = 0;
  let toolboxBuildCount = 0;
  let toolboxTrialCount = 0;
  let toolboxBuilt = null;
  let toolboxNotice = '';
  let toolboxPreviewToken = null;
  let toolboxExecuting = false;
  let recommendCache = [];
  let presetCategory = 'all';
  let presetQuery = '';
  let replayState = null;
  let replayTimer = null;
  let practiceState = null;
  let autoItems = [];
  let autoActive = -1;
  let activeDock = 'input';
  let activeMode = 'command';
  let changeListeners = [];

  const SHAPE_COMMAND = {
    rightTriangle: '直角三角形',
    isoscelesTriangle: '等腰三角形',
    isoscelesRightTriangle: '等腰直角三角形',
    equilateralTriangle: '等边三角形',
    rectangle: '长方形',
    square: '正方形',
    parallelogram: '平行四边形',
    rhombus: '菱形',
    trapezoid: '梯形',
    rightTrapezoid: '直角梯形',
    isoscelesTrapezoid: '等腰梯形'
  };

  function takeSnapshot() {
    if (!window.GeoCore) return null;
    return window.GeoCore.serializeState(state);
  }

  /* 纯读取当前文档快照：只序列化当前状态，不修改任何项目元数据（updatedAt 等）。
   * 渲染、校验、导出、工具箱预览与取消等只读路径均使用此函数。 */
  function getDocument() {
    if (!window.GeoCore) return { version: '2.0.0', objects: [], constraints: [], constructions: [] };
    return window.GeoCore.toDocument(state, state.meta);
  }

  /* 仅当项目内容真实发生变化时更新项目元数据时间戳。 */
  function touchProjectUpdatedAt() {
    state.meta.updatedAt = Date.now();
  }

  function getPositionsPlain() {
    const pos = computePositions();
    const out = {};
    for (const [name, v] of pos) {
      if (v) out[name] = { x: v.x, y: v.y };
    }
    return out;
  }

  function computeGeometryValidation(options) {
    if (!window.GeoValidator) return null;
    const doc = window.GeoCore
      ? window.GeoCore.toDocument(state, Object.assign({}, state.meta))
      : getDocument();
    return window.GeoValidator.validateDocument(doc, options || {});
  }

  function applyValidationResult(result) {
    if (!result) {
      validationState = {
        status: 'pending',
        results: [],
        errors: [],
        warnings: [],
        summary: null,
        updatedAt: Date.now()
      };
    } else {
      validationState = {
        status: result.status || 'pending',
        results: result.results || [],
        errors: result.errors || [],
        warnings: result.warnings || [],
        summary: result.summary || null,
        updatedAt: Date.now()
      };
    }
    renderValidationPanel();
  }

  function validateGeometry(options) {
    const result = computeGeometryValidation(options);
    applyValidationResult(result);
    return result;
  }

  function scheduleValidation(delay) {
    clearTimeout(validationTimer);
    validationTimer = setTimeout(() => {
      validationTimer = null;
      validateGeometry();
    }, delay === undefined ? 140 : delay);
  }

  function validationItemHtml(item, level) {
    const refs = (item && item.refs ? item.refs : []).map(String).filter(Boolean);
    const message = escapeHtml(item && item.message ? item.message : '未知问题');
    const refsText = refs.length
      ? `<span class="validation-refs">${escapeHtml(refs.join('、'))}</span>`
      : '';
    if (!refs.length) {
      return `<div class="validation-item ${level}"><span class="validation-msg">${message}</span>${refsText}</div>`;
    }
    return `<button type="button" class="validation-item ${level}" data-validation-ref="${escapeHtml(refs[0])}">` +
      `<span class="validation-msg">${message}</span>${refsText}</button>`;
  }

  function renderValidationPanel() {
    const el = els.validationPanel;
    if (!el) return;
    const status = validationState.status || 'pending';
    const label = VALIDATION_STATUS_TEXT[status] || '待验证';
    const errors = validationState.errors || [];
    const warnings = validationState.warnings || [];
    let html = '<div class="validation-head">' +
      `<span class="validation-status ${escapeHtml(status)}">${escapeHtml(label)}</span>` +
      `<span class="validation-counts">错误 ${errors.length} · 警告 ${warnings.length}</span>` +
      '</div>';

    if (status === 'valid' && !errors.length && !warnings.length) {
      html += '<div class="validation-ok">构造有效，未发现退化或冲突。</div>';
    } else if (status === 'pending' && !errors.length) {
      html += `<div class="validation-note">${escapeHtml(
        validationState.summary && validationState.summary.message
          ? validationState.summary.message
          : '坐标尚未求解，等待构造稳定后再验证。'
      )}</div>`;
    } else {
      const errorLimit = 8;
      const warningLimit = 6;
      if (errors.length) {
        html += '<div class="validation-group-title">错误</div>';
        html += errors.slice(0, errorLimit).map((item) => validationItemHtml(item, 'error')).join('');
        if (errors.length > errorLimit) {
          html += `<div class="validation-more">还有 ${errors.length - errorLimit} 条错误</div>`;
        }
      }
      if (warnings.length) {
        html += '<div class="validation-group-title">警告</div>';
        html += warnings.slice(0, warningLimit).map((item) => validationItemHtml(item, 'warning')).join('');
        if (warnings.length > warningLimit) {
          html += `<div class="validation-more">还有 ${warnings.length - warningLimit} 条警告</div>`;
        }
      }
      if (status === 'underconstrained') {
        html += '<div class="validation-note">自由动点或未锁定参数不算错误，可拖动观察几何变化。</div>';
      }
      if (!errors.length && !warnings.length && validationState.summary) {
        html += `<div class="validation-note">${escapeHtml(validationState.summary.message)}</div>`;
      }
    }
    el.innerHTML = html;
  }

  function selectValidationRef(ref) {
    const raw = String(ref || '');
    if (!raw) return false;
    const name = raw.toUpperCase();
    if (state.points.has(name)) {
      state.selection = { kind: 'point', name };
      refresh();
      return true;
    }
    const shape = state.shapes.find((s) =>
      String(s.id) === raw || `s:${s.id}` === raw || `s${s.id}` === raw);
    if (shape) {
      state.selection = { kind: 'shape', id: shape.id };
      refresh();
      return true;
    }
    return false;
  }

  function updateToolbar() {
    if (els.undoBtn) els.undoBtn.disabled = !historyManager.canUndo();
    if (els.redoBtn) els.redoBtn.disabled = !historyManager.canRedo();
    if (els.projectName && document.activeElement !== els.projectName) {
      els.projectName.value = state.meta.name || '未命名项目';
    }
    document.title = `${state.meta.name || '未命名项目'} · NL2Geometry 几何小画板`;
    if (els.stage) els.stage.dataset.guidePick = state.guidePick ? state.guidePick.kind : '';
  }

  function renderHistory() {
    if (!els.historyList) return;
    const view = historyManager.state();
    if (!view.count) {
      els.historyList.innerHTML = '<p class="inspector-empty">还没有操作记录。</p>';
      return;
    }
    const rows = [];
    for (let i = view.count - 1; i >= 0; i--) {
      const item = view.items[i];
      const time = new Date(item.time);
      const hh = String(time.getHours()).padStart(2, '0');
      const mm = String(time.getMinutes()).padStart(2, '0');
      const ss = String(time.getSeconds()).padStart(2, '0');
      rows.push(
        `<div class="history-row${i === view.index ? ' current' : ''}" data-history-index="${i}" role="button" tabindex="0">` +
        `<span class="history-index">${i}</span>` +
        `<span>${escapeHtml(item.label || '操作')}</span>` +
        `<span class="history-time">${hh}:${mm}:${ss}</span>` +
        '</div>'
      );
    }
    els.historyList.innerHTML = rows.join('');
  }

  function pushHistory(label, snapshot) {
    touchProjectUpdatedAt();
    historyManager.push(label, snapshot);
  }

  function initHistory() {
    historyManager.init(takeSnapshot());
  }

  function afterRestore(label) {
    if (toolboxSession) dropToolboxSession(false);
    touchProjectUpdatedAt();
    syncControls();
    syncViewInputs();
    validateGeometry();
    refresh();
    syncFunctionPanelIntersections();
    renderQuickForm();
    renderHistory();
    updateToolbar();
    scheduleAux();
    scheduleAutosave();
    if (label) toast(label);
  }

  function undo() {
    const step = historyManager.undo();
    if (!step) return;
    window.GeoCore.restoreState(state, step.snapshot);
    afterRestore(`已撤销，回到：${step.label}`);
  }

  function redo() {
    const step = historyManager.redo();
    if (!step) return;
    window.GeoCore.restoreState(state, step.snapshot);
    afterRestore(`已重做：${step.label}`);
  }

  function restoreHistoryAt(index) {
    const step = historyManager.goTo(index);
    if (!step) return;
    window.GeoCore.restoreState(state, step.snapshot);
    afterRestore(`已回到：${step.label}`);
  }

  function beginGesture() {
    historyManager.beginGesture(takeSnapshot());
  }

  function endGesture(label, pointName) {
    const before = historyManager.pendingGesture();
    if (!before) return;
    historyManager.clearGesture();
    if (!pointName) return;
    const point = state.points.get(pointName);
    if (!point) return;
    const patch = JSON.parse(JSON.stringify(point));
    const after = takeSnapshot();
    if (!before || !after || window.GeoCore.snapshotEqual(before, after)) return;
    window.GeoCore.restoreState(state, before);
    const res = executeActions([{
      type: 'movePoint',
      name: pointName,
      patch,
      raw: label || `拖动点 ${pointName}`
    }], {
      label: label || `拖动点 ${pointName}`,
      fitOnFirst: false
    });
    state.selection = { kind: 'point', name: pointName };
    if (res.errors.length) toast(res.errors[0].error);
    refresh();
  }

  function transact(label, fn) {
    const before = takeSnapshot();
    const toolboxTokenBefore = toolboxSession && !toolboxExecuting ? toolboxModelToken() : null;
    let result;
    try {
      result = fn();
    } finally {
      const after = takeSnapshot();
      if (before && after && !window.GeoCore.snapshotEqual(before, after)) {
        pushHistory(label, after);
      }
      if (toolboxTokenBefore !== null && toolboxSession && !toolboxExecuting &&
        toolboxModelToken() !== toolboxTokenBefore) {
        dropToolboxSession(false);
        toast('模型已变化，工具箱待定操作已失效，请重新选择工具');
      }
      // 清空画布 / 载入示例 / 练习答案等直接改状态的入口不经过 Action 引擎，
      // 这里统一补一次验证，避免验证面板停留在上一次构造的状态。
      validateGeometry();
      refresh();
      scheduleAux();
      scheduleAutosave();
    }
    return result;
  }

  function actionName(value) {
    return String(value === null || value === undefined ? '' : value).toUpperCase();
  }

  function relationConstraint(action) {
    const A = state.points.get(action.a);
    const B = state.points.get(action.b);
    const C = state.points.get(action.c);
    const D = state.points.get(action.d);
    if (!A || !B || !C || !D) return { error: `缺少点 ${[action.a, action.b, action.c, action.d].filter((n) => !state.points.has(n)).join('、')}` };
    const pos = computePositions();
    const PA = pos.get(action.a);
    const PB = pos.get(action.b);
    const PC = pos.get(action.c);
    const PD = pos.get(action.d);
    if (!PA || !PB || !PC || !PD) return { error: '关系依赖的点坐标暂时无法确定' };
    if (window.GeoCore.dist(PA, PB) < GEOM_EPS || window.GeoCore.dist(PC, PD) < GEOM_EPS) {
      return { error: '关系中的线段长度不能为 0' };
    }
    const kind = action.kind === 'parallel' ? 'parallel' : 'perpendicular';
    const exists = state.conditions.some((c) => c.kind === kind &&
      c.a === action.a && c.b === action.b && c.c === action.c && c.d === action.d);
    if (!exists) {
      addConditionRecord({ kind, a: action.a, b: action.b, c: action.c, d: action.d, points: [] });
    }
    return { message: `关系：${action.a}${action.b} ${kind === 'parallel' ? '∥' : '⊥'} ${action.c}${action.d}` };
  }

  let actionBatchContext = null;
  let lastActionBatch = null;

  const actionEngine = window.GeoActionEngine.create({
    schema: window.GeoActionSchema,
    context: () => actionSchemaContext(),
    snapshot: () => takeSnapshot(),
    restore: (snapshot) => {
      if (snapshot && window.GeoCore) window.GeoCore.restoreState(state, snapshot);
    }
  });

  const ACTION_HANDLERS = {
    legacy() {
      // 普通构造体系不再提供任何 legacy 执行入口：
      // 旧项目只能在 loadProjectData → importLegacyProject 中由 compileLegacyCommands
      // 转成标准 Action 后执行；这里即使被构造出来也直接拒绝。
      return { error: 'legacy Action 已被禁用：旧项目请通过导入迁移流程转换为标准 Action' };
    },

    createPoint(action) {
      const name = actionName(action.name);
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      const hasCoords = Number.isFinite(action.x) && Number.isFinite(action.y);
      if (!hasCoords && (action.x !== undefined || action.y !== undefined)) {
        return { error: '点坐标必须是有限数值' };
      }
      const slot = hasCoords ? null : autoSlot();
      const x = hasCoords ? action.x : slot.x;
      const y = hasCoords ? action.y : slot.y;
      const point = { name, type: 'fixed', x, y, manual: true, color: action.color || DEFAULT_COLOR };
      if (hasCoords) {
        point.exactX = action.exactX !== undefined && action.exactX !== null ? action.exactX : fmt(x);
        point.exactY = action.exactY !== undefined && action.exactY !== null ? action.exactY : fmt(y);
      }
      state.points.set(name, point);
      markBatchCreated(name);
      return { message: `点 ${name}(${hasCoords ? point.exactX : fmt(x)}, ${hasCoords ? point.exactY : fmt(y)})` };
    },

    createFreePoint(action) {
      const name = actionName(action.name);
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      const hasCoords = Number.isFinite(action.x) && Number.isFinite(action.y);
      if (!hasCoords && (action.x !== undefined || action.y !== undefined)) {
        return { error: '自由动点坐标必须是有限数值' };
      }
      const slot = hasCoords ? null : autoSlot();
      const x = hasCoords ? action.x : slot.x;
      const y = hasCoords ? action.y : slot.y;
      const point = { name, type: 'free', x, y, manual: true, color: action.color || DEFAULT_COLOR };
      if (hasCoords) {
        point.exactX = action.exactX !== undefined && action.exactX !== null ? action.exactX : fmt(x);
        point.exactY = action.exactY !== undefined && action.exactY !== null ? action.exactY : fmt(y);
      }
      markBatchCreated(name);
      state.points.set(name, point);
      return { message: `自由动点 ${name}(${point.exactX || fmt(x)}, ${point.exactY || fmt(y)})，可拖动` };
    },

    createDynamicPoint(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      const name = actionName(action.name);
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      const color = action.color || DEFAULT_COLOR;
      if (action.mode === 'onCircle') {
        const center = actionName(action.center);
        if (name === center) return { error: '动点不能与圆心重名' };
        const circles = circlesAtCenter(center);
        if (!circles.length) return { error: `圆 ${center} 不存在，请先作圆` };
        let circle = null;
        if (Number.isFinite(action.radius)) {
          circle = circles.find((c) => Math.abs(c.r - action.radius) <= GEOM_EPS) || null;
          if (!circle) {
            return { error: `圆心 ${center} 上没有半径为 ${fmt(action.radius)} 的圆` };
          }
        } else if (circles.length > 1) {
          const radii = circles.map((c) => fmt(c.r)).join('、');
          return {
            error: `圆心 ${center} 有 ${circles.length} 个同心圆（半径 ${radii}），不能默认选一个；` +
              `请写成「动点${name}在圆${center}(${fmt(circles[0].r)})上」指定半径，或先删除多余的圆。`
          };
        } else {
          circle = circles[0];
          markBatchCreated(name);
        }
        state.points.set(name, {
          name, type: 'onCircle', center, radius: circle.r, theta: initialCircleTheta(circle), color
        });
        return { message: `动点 ${name} 在圆 ${center}（半径 ${fmt(circle.r)}）上滑动` };
      }
      if (action.mode === 'onSeg' || action.mode === 'onLine' || action.mode === 'onRay') {
        const a = actionName(action.a);
        const b = actionName(action.b);
        if (name === a || name === b) return { error: '动点不能与端点重名' };
        if (a === b) return { error: '动点所在线的两个定义点不能相同' };
        const created = [];
        markBatchCreated(name);
        ensurePoint(a, created);
        ensurePoint(b, created);
        state.points.set(name, {
          name, type: action.mode, a, b, t: initialSegmentT(a, b), color
        });
        const label = action.mode === 'onSeg' ? '线段' : action.mode === 'onLine' ? '直线' : '射线';
        return { message: `动点 ${name} 在${label} ${a}${b} 上滑动${createdNote(created)}` };
      }
      if (action.mode === 'free') {
        const hasCoords = Number.isFinite(action.x) && Number.isFinite(action.y);
        const slot = hasCoords ? null : autoSlot();
        const x = hasCoords ? action.x : slot.x;
        const y = hasCoords ? action.y : slot.y;
        const point = { name, type: 'free', x, y, color };
        if (hasCoords) {
        markBatchCreated(name);
          point.exactX = action.exactX !== undefined && action.exactX !== null ? action.exactX : fmt(x);
          point.exactY = action.exactY !== undefined && action.exactY !== null ? action.exactY : fmt(y);
        }
        state.points.set(name, point);
        return { message: `自由动点 ${name}(${point.exactX || fmt(x)}, ${point.exactY || fmt(y)})，可拖动` };
      }
      return { error: `不支持的动点类型：${action.mode}` };
    },

    createSegment(action) {
      return createTwoPointShape('segment', action.a, action.b, action.color);
    },

    createLine(action) {
      return createTwoPointShape('line', action.a, action.b, action.color);
    },

    createRay(action) {
      return createTwoPointShape('ray', action.a, action.b, action.color);
    },

    createPolygon(action) {
      const names = (action.points || []).map(actionName);
      if (action.triangle && names.length !== 3) return { error: '三角形需要 3 个点' };
      if (names.length < 3) return { error: '多边形至少需要 3 个点' };
      if (new Set(names).size !== names.length) return { error: '多边形的顶点不能重名' };
      const created = [];
      for (const name of names) ensurePoint(name, created);
      const sig = names.slice().sort().join('');
      if (state.shapes.some((shape) =>
        shape.type === 'polygon' && shape.pts.slice().sort().join('') === sig
      )) {
        return { error: `${polygonKind(names.length)} ${names.join('')} 已存在` };
      }
      state.shapes.push({
        id: nextId(), type: 'polygon', pts: names, color: action.color || DEFAULT_COLOR
      });
      return { message: `${polygonKind(names.length)} ${names.join('')}${createdNote(created)}` };
    },

    createCircle(action) {
      const center = actionName(action.center);
      if (!Number.isFinite(action.radius) || action.radius <= 0) return { error: '圆的半径要大于 0' };
      const exact = action.exact !== undefined && action.exact !== null ? action.exact : fmt(action.radius);
      if (state.shapes.some((shape) => shape.type === 'circle' &&
        shape.center === center && Math.abs(shape.r - action.radius) < GEOM_EPS)) {
        return { error: `圆 ${center}（半径 ${exact}）已存在` };
      }
      const created = [];
      ensurePoint(center, created, true);
      state.shapes.push({
        id: nextId(), type: 'circle', center, r: action.radius, exactR: exact,
        color: action.color || DEFAULT_COLOR
      });
      return { message: `圆 ${center}（半径 ${exact}）${createdNote(created)}` };
    },

    createMidpoint(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      const name = actionName(action.name);
      const a = actionName(action.a);
      const b = actionName(action.b);
      if (name === a || name === b) return { error: '中点不能与端点重名' };
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      if (a === b) return { error: '中点需要两个不同的点' };
      const created = [];
      ensurePoint(a, created);
      ensurePoint(b, created);
      state.points.set(name, { name, type: 'mid', a, b, color: action.color || DEFAULT_COLOR });
      markBatchCreated(name);
      return { message: `中点 ${name}（${a}${b} 的中点）${createdNote(created)}` };
    },

    createIntersection(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      const name = actionName(action.name);
      const a = actionName(action.a);
      const b = actionName(action.b);
      const c = actionName(action.c);
      const d = actionName(action.d);
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      if ([a, b, c, d, name].some((n, i, arr) => arr.indexOf(n) !== i)) {
        return { error: '交点名称不能与已知点重复' };
      }
      const created = [];
      ensurePoint(a, created);
      ensurePoint(b, created);
      ensurePoint(c, created);
      ensurePoint(d, created);
      const pos = computePositions();
      const A = pos.get(a);
      const B = pos.get(b);
      const C = pos.get(c);
      const D = pos.get(d);
      if (!A || !B || !C || !D) return { error: '交点依赖的点暂时无法确定' };
      if (!lineIntersection(A, B, C, D)) return { error: '两条直线平行或重合，没有交点' };
      state.points.set(name, { name, type: 'inter', a, b, c, d, color: action.color || DEFAULT_COLOR });
      markBatchCreated(name);
      return { message: `交点 ${name}（直线 ${a}${b} 与 ${c}${d}）${createdNote(created)}` };
    },

    createFoot(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addPerpendicularFoot(
        actionName(action.name), actionName(action.from),
        actionName(action.a), actionName(action.b), action.scope
      );
    },

    createBisectorPoint(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      const name = actionName(action.name);
      const V = state.points.get(actionName(action.v));
      const A = state.points.get(actionName(action.a));
      const B = state.points.get(actionName(action.b));
      if (!V || !A || !B) return { error: '角平分线依赖的点不存在' };
      if (!/^[A-Z]$/.test(name || '')) return { error: '角平分点点名必须是单个字母' };
      if (state.points.has(name)) return { error: `点 ${name} 已存在` };
      const pos = computePositions();
      const PV = pos.get(actionName(action.v));
      const PA = pos.get(actionName(action.a));
      const PB = pos.get(actionName(action.b));
      if (!PV || !PA || !PB) return { error: '角平分线依赖的点坐标无法确定' };
      const bisector = window.GeoCore.angleBisector(PV, PA, PB);
      if (!bisector) return { error: '角的两条边共线，无法确定角平分线' };
      state.points.set(name, {
        name,
        type: 'bisectorPt',
        v: actionName(action.v),
        a: actionName(action.a),
        b: actionName(action.b),
        distance: Number.isFinite(action.distance) ? action.distance : 2,
        color: DEFAULT_COLOR
      });
      return { message: `角平分点 ${name}（∠${actionName(action.a)}${actionName(action.v)}${actionName(action.b)}）` };
    },

    setDistance(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addLengthCondition(actionName(action.a), actionName(action.b), action.value, action.exact);
    },

    setAngle(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addAngleCondition(actionName(action.a), actionName(action.v), actionName(action.b), action.value);
    },

    setGivenAngle(action) {
      const a = actionName(action.a);
      const v = actionName(action.v);
      const b = actionName(action.b);
      if (a === v || v === b || a === b) return { error: '已知角需要三个不同的点' };
      if (!(action.value > 0) || action.value >= 180) {
        return { error: '已知角必须在 0° 到 180° 之间' };
      }
      const created = [];
      ensurePoint(a, created);
      ensurePoint(v, created);
      ensurePoint(b, created);
      const exact = action.exact !== undefined && action.exact !== null ? action.exact : fmt(action.value);
      const record = addConditionRecord({
        kind: 'givenAngle', v, a, b, value: action.value,
        label: `∠${a}${v}${b}=${exact}°`, points: []
      });
      if (batchPointSnapshot && record) batchGivenAngleIds.push(record.id);
      return { message: `已知角：∠${a}${v}${b}=${exact}°${createdNote(created)}` };
    },

    // 严格角度断言：只校验现有图形是否满足，不移动、不创建任何点
    assertAngle(action) {
      const a = actionName(action.a);
      const v = actionName(action.v);
      const b = actionName(action.b);
      if (a === v || v === b || a === b) return { error: '角度断言需要三个不同的点' };
      if (!(action.value > 0) || action.value >= 180) {
        return { error: '角度断言必须在 0° 到 180° 之间' };
      }
      const exact = action.exact !== undefined && action.exact !== null ? action.exact : fmt(action.value);
      const missing = [a, v, b].filter((n) => !state.points.has(n));
      if (missing.length) {
        return { error: `角度断言需要已有点 ${missing.join('、')}，不会自动创建顶点` };
      }
      const pos = computePositions();
      const A = pos.get(a);
      const V = pos.get(v);
      const B = pos.get(b);
      if (!A || !V || !B) return { error: '点坐标暂时无法确定，无法验证已知角断言' };
      const deg = angleDeg(V, A, B);
      if (Math.abs(deg - action.value) > phaseCAngleTol()) {
        return {
          error: `现有图形不满足 ∠${a}${v}${b}=${exact}°（当前 ${fmt(deg, 2)}°）；` +
            `已知角仅作断言校验，不会移动点坐标，如需构造该角请改用「构造∠${a}${v}${b}=${exact}°」`
        };
      }
      addConditionRecord({
        kind: 'givenAngle', v, a, b, value: action.value,
        label: `已知∠${a}${v}${b}=${exact}°`, points: [], assertion: true
      });
      return { message: `已知角断言成立：∠${a}${v}${b}=${exact}°（当前 ${fmt(deg, 2)}°，未改动点坐标）` };
    },

    setEqualSegments(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addEqualSegCondition(
        actionName(action.a), actionName(action.b), actionName(action.c), actionName(action.d)
      );
    },

    setEqualArcs(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addEqualArcCondition(
        actionName(action.a), actionName(action.b), actionName(action.c), actionName(action.d)
      );
    },

    setShape(action, ctx) {
      const gate = phaseAGateFor(action);
      if (gate) return gate;
      return addSpecialShape(
        action.shapeType,
        (action.points || []).map(actionName),
        action.color || null
      );
    },

    showAngle(action) {
      const a = actionName(action.a);
      const v = actionName(action.v);
      const b = actionName(action.b);
      if (a === v || b === v || a === b) return { error: '角需要三个不同的点' };
      const created = [];
      ensurePoint(a, created);
      ensurePoint(v, created);
      ensurePoint(b, created);
      const pos = computePositions();
      const A = pos.get(a);
      const V = pos.get(v);
      const B = pos.get(b);
      if (!V || !A || !B) return { error: '角依赖的点暂时无法确定' };
      const deg = angleDeg(V, A, B);
      if (deg < 0.1) return { error: '三点重合，无法确定角' };
      const key = angleKey(v, a, b);
      state.extraAngles.set(key, { v, a, b });
      state.marks.angles.add(key);
      return { message: `显示 ∠${a}${v}${b} = ${fmt(deg, 1)}°${createdNote(created)}` };
    },

    showLength(action) {
      const key = lengthKey(action.a, action.b);
      state.marks.lengths.add(key);
      state.marks.lengthExact.delete(key);
      return { message: `已标注线段 ${action.a}${action.b} 的长度` };
    },

    addRelation(action) {
      return relationConstraint(action);
    },

    chordPerpendicular(action) {
      return addChordPerpendicular(action.radius, action.chord, action.names);
    },

    inscribed306090(action) {
      const res = buildInscribedFigure(action.L, action.d);
      if (res && res.error) return res;
      return { message: '内接 30-60-90 三角形已构造' };
    },

    setColor(action) {
      let obj = null;
      if (action.targetKind === 'point') obj = state.points.get(action.name);
      else obj = state.shapes.find((s) => s.id === action.id);
      if (!obj) return { error: '要着色的对象不存在' };
      obj.color = window.GeoCore ? window.GeoCore.normalizeColor(action.color) : action.color;
      return { message: '已修改颜色' };
    },

    movePoint(action) {
      const p = state.points.get(action.name);
      if (!p) return { error: `点 ${action.name} 不存在` };
      const patch = action.patch;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: '缺少点位置数据' };
      const allowedKeys = new Set([
        'name', 'type', 'color', 'manual', 'exactX', 'exactY',
        'x', 'y', 't', 'theta', 'radius', 'angle', 'r', 'phi', 'h', 'k', 'sign', 'side', 'distance',
        'a', 'b', 'c', 'd', 'center', 'v', 'p', 'from'
      ]);
      for (const key of Object.keys(patch)) {
        if (!allowedKeys.has(key)) return { error: `点位置数据包含不支持的字段：${key}` };
      }
      if (patch.name !== undefined && String(patch.name).toUpperCase() !== action.name) {
        return { error: 'movePoint 不能修改点名称' };
      }
      if (patch.type !== undefined && patch.type !== p.type) {
        return { error: 'movePoint 不能修改点类型' };
      }
      for (const key of ['a', 'b', 'c', 'd', 'center', 'v', 'p', 'from']) {
        if (patch[key] !== undefined) {
          const current = p[key] === undefined || p[key] === null ? '' : String(p[key]).toUpperCase();
          if (typeof patch[key] !== 'string' || patch[key].toUpperCase() !== current) {
            return { error: 'movePoint 不能修改点的依赖关系' };
          }
        }
      }
      if ((patch.x !== undefined || patch.y !== undefined) && (patch.x === undefined || patch.y === undefined)) {
        return { error: 'movePoint 的 x 与 y 必须同时提供' };
      }
      for (const key of ['x', 'y', 't', 'theta', 'radius', 'angle', 'r', 'phi', 'h', 'k', 'sign', 'side', 'distance']) {
        if (patch[key] === undefined) continue;
        if (typeof patch[key] !== 'number' || !Number.isFinite(patch[key])) {
          return { error: `点参数 ${key} 必须为有限数值` };
        }
        if ((key === 'radius' || key === 'r' || key === 'distance') && !(patch[key] > 0)) {
          return { error: `点参数 ${key} 必须大于 0` };
        }
      }
      if (patch.manual !== undefined && typeof patch.manual !== 'boolean') {
        return { error: '点位置数据的 manual 必须为布尔值' };
      }
      if (patch.color !== undefined && typeof patch.color !== 'string') {
        return { error: '点位置数据的颜色必须为字符串' };
      }
      for (const key of ['exactX', 'exactY']) {
        if (patch[key] !== undefined && typeof patch[key] !== 'string' &&
          !(typeof patch[key] === 'number' && Number.isFinite(patch[key]))) {
          return { error: `点位置数据的 ${key} 必须为字符串或有限数值` };
        }
      }
      const clean = {};
      for (const key of Object.keys(patch)) {
        if (key === 'name') continue;
        if (key === 'color') {
          clean.color = window.GeoCore && typeof window.GeoCore.normalizeColor === 'function'
            ? window.GeoCore.normalizeColor(patch.color) : patch.color;
          continue;
        }
        clean[key] = patch[key];
      }
      Object.assign(p, clean, { name: action.name });
      return { message: `已移动点 ${action.name}` };
    },

    deletePoint(action) {
      if (!state.points.has(action.name)) return { error: `点 ${action.name} 不存在` };
      deletePoint(action.name);
      return { message: `已删除点 ${action.name}` };
    },

    deleteShape(action) {
      const shape = state.shapes.find((s) => s.id === action.id);
      if (!shape) return { error: '要删除的图形不存在' };
      deleteShape(action.id);
      return { message: `已删除${shapeShortLabel(shape)}` };
    },

    deleteCondition(action) {
      if (!conditionById(action.id)) return { error: '要删除的条件不存在' };
      deleteCondition(action.id);
      return { message: '已删除条件' };
    },

    deleteConditionByKey(action) {
      const cond = state.conditions.find((c) => c.kind === action.kind &&
        c.a === action.a && c.b === action.b &&
        (action.c === undefined || c.c === action.c) &&
        (action.d === undefined || c.d === action.d));
      if (!cond) return { error: '条件不存在' };
      deleteCondition(cond.id);
      return { message: '已删除条件' };
    },

    clear() {
      clearObjects();
      return { message: '画布已清空' };
    }
  };

  actionEngine.registerMany(ACTION_HANDLERS);

  /* ============================ Phase A：定义权选择 ============================
   * 只决定“批内谁有资格成为点的基础定义”，不做拓扑排序、不做参数反解。
   * 决策只依赖动作内容（优先级 + canonical ID），与书写顺序无关。 */
  const DEFINITION_PRIORITY = {
    createMidpoint: 1,
    createFoot: 1,
    createIntersection: 1,
    createBisectorPoint: 1,
    createDynamicPoint: 1,
    setShape: 2,
    setDistance: 3,
    setEqualSegments: 4,
    setAngle: 5,
    setEqualArcs: 6
  };

  let currentPhaseAPlan = null;

  function canonNum(n) {
    return Number.isFinite(n) ? String(Math.round(n * 1e6) / 1e6) : '';
  }

  /* 把一个定义型 Action 规范化：目标点、声明键（去重用）、canonical ID（定权用） */
  function phaseACanonical(action) {
    const type = action && action.type;
    const priority = DEFINITION_PRIORITY[type];
    if (!priority) return null;
    const nm = (x) => String(actionName(x) || '');
    if (type === 'setDistance') {
      const a = nm(action.a);
      const b = nm(action.b);
      if (!a || !b || a === b) return null;
      const pair = [a, b].sort();
      return {
        type, priority,
        targets: [pair[1]],
        anchor: pair[0],
        valueText: canonNum(action.value),
        dedupeKey: `L:${pair.join('')}`,
        id: `L:${pair.join('')}:${canonNum(action.value)}`,
        label: `${pair.join('')}=${canonNum(action.value)}`
      };
    }
    if (type === 'setAngle') {
      const v = nm(action.v);
      const arms = [nm(action.a), nm(action.b)].sort();
      if (!v || !arms[0] || !arms[1] || arms[0] === v || arms[1] === v || arms[0] === arms[1]) return null;
      return {
        type, priority,
        targets: [arms[1]],
        anchor: arms[0],
        vertex: v,
        valueText: canonNum(action.value),
        dedupeKey: `A:${v}:${arms.join('')}`,
        id: `A:${v}:${arms.join('')}:${canonNum(action.value)}`,
        label: `∠${arms[0]}${v}${arms[1]}=${canonNum(action.value)}°`
      };
    }
    if (type === 'setEqualSegments' || type === 'setEqualArcs') {
      const names = [nm(action.a), nm(action.b), nm(action.c), nm(action.d)];
      if (names.some((n) => !n)) return null;
      const key = names.slice().sort().join('');
      return {
        type, priority,
        targets: [names[3]],
        valueText: '',
        dedupeKey: `${type}:${key}`,
        id: `${type}:${key}`,
        label: `${type === 'setEqualSegments' ? '等长' : '等弧'} ${names.join('')}`
      };
    }
    if (type === 'setShape') {
      const pts = (action.points || []).map(nm);
      const cfg = SHAPE_DEF[action.shapeType];
      if (!cfg || pts.length !== cfg.count || pts.some((n) => !n)) return null;
      const targets = pts.filter((_, i) => cfg.bases.indexOf(i) < 0);
      return {
        type, priority,
        targets,
        valueText: '',
        dedupeKey: `S:${action.shapeType}:${pts.slice().sort().join('')}`,
        id: `S:${action.shapeType}:${pts.slice().sort().join('')}`,
        label: `${SPECIAL_SHAPES[action.shapeType] || action.shapeType} ${pts.join('')}`
      };
    }
    const name = nm(action.name);
    if (!name) return null;
    return {
      type, priority,
      targets: [name],
      valueText: '',
      dedupeKey: `${type}:${name}`,
      id: `${type}:${name}`,
      label: `${type} ${name}`
    };
  }

  function phaseAError(index, label, error, code) {
    return { index, line: label || 'Action', error, code: code || 'E_DEFINITION_CONFLICT' };
  }

  /* 返回 { plan: Map<index, entry>, errors: [] }；errors 非空表示整批在 Phase A 就被否决 */
  function resolveDefinitionPlan(list) {
    const entries = [];
    list.forEach((action, index) => {
      if (!action || typeof action !== 'object') return;
      const canonical = phaseACanonical(action);
      if (canonical) entries.push(Object.assign({ index, action }, canonical));
    });
    const plan = new Map();
    const errors = [];

    // 1) 同一量层：同 pair / 同角同臂 的重复与冲突
    const groups = new Map();
    for (const e of entries) {
      if (!groups.has(e.dedupeKey)) groups.set(e.dedupeKey, []);
      groups.get(e.dedupeKey).push(e);
    }
    const survivors = [];
    for (const [key, group] of groups) {
      const values = [...new Set(group.map((e) => e.valueText))];
      if (values.length > 1) {
        errors.push(phaseAError(group[1].index, group[1].label,
          `${group[0].label.split('=')[0]} 同时被指定为 ${values.join(' 与 ')}（数学条件冲突，不能靠书写顺序化解）`,
          'E_MATH_CONFLICT'));
        continue;
      }
      const ordered = group.slice().sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
      survivors.push(ordered[0]);
      for (const dup of ordered.slice(1)) {
        plan.set(dup.index, { role: 'duplicate', info: dup, message: `${dup.label} 重复声明，已合并` });
      }
    }

    // 2) 目标点层：同一点只有一个 base，按 (优先级, canonical ID) 定权
    const byTarget = new Map();
    for (const e of survivors) {
      for (const target of e.targets) {
        if (!byTarget.has(target)) byTarget.set(target, []);
        byTarget.get(target).push(e);
      }
    }
    const baseOf = new Map();
    for (const [target, list2] of byTarget) {
      const ordered = list2.slice().sort((x, y) => (
        x.priority !== y.priority ? x.priority - y.priority : (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
      ));
      baseOf.set(target, ordered[0]);
    }

    // 3) 失权处理：仅定长/定角可降级为断言；其余整项拒绝
    for (const e of survivors) {
      const lostTargets = e.targets.filter((t) => baseOf.get(t) !== e);
      if (!lostTargets.length) {
        plan.set(e.index, { role: 'base', info: e });
        continue;
      }
      const target = lostTargets[0];
      const winner = baseOf.get(target);
      const downgradable = (e.type === 'setDistance' || e.type === 'setAngle');
      const winnerLeavesParam = winner && (winner.type === 'setDistance' || winner.type === 'setAngle');
      if (downgradable && winnerLeavesParam) {
        plan.set(e.index, {
          role: 'downgrade',
          info: e,
          baseIndex: winner.index,
          message: `${e.label} 与 ${winner.label} 争用点 ${target}，按定义权规则降级为断言`
        });
        continue;
      }
      if (downgradable) {
        // 目标点由构造/形状完全确定，断言无从调整 —— 保持既有拒绝口径
        plan.set(e.index, {
          role: 'reject',
          info: e,
          message: `点 ${target} 已由${winner ? winner.label : '其它构造'}确定，不能再添加冲突条件`
        });
        continue;
      }
      plan.set(e.index, {
        role: 'reject',
        info: e,
        message: `${e.label} 与 ${winner ? winner.label : '其它定义'} 争用点 ${target}，` +
          '该条件无法降级为可求解断言（会丢失条件），已拒绝执行'
      });
    }

    return { plan, errors };
  }

  function phaseAGateFor(action) {
    if (!currentPhaseAPlan || !action || typeof action !== 'object') return null;
    const entry = currentPhaseAPlan.get(action);
    if (!entry || entry.role === 'base') return null;
    if (entry.role === 'reject') return { error: entry.message, definitionRejected: true };
    return {
      message: entry.message,
      downgraded: {
        action: entry.info.type,
        label: entry.info.label,
        target: entry.info.targets[0],
        role: entry.role
      }
    };
  }

  /* ============================ Phase B：拓扑执行 ============================
   * 只做“按依赖排序 + 执行后自检”，不做参数反解、不做数值求解、不做全局回溯。 */

  const PHASE_B_REFS = {
    createMidpoint: ['a', 'b'],
    createFoot: ['from', 'a', 'b'],
    createIntersection: ['a', 'b', 'c', 'd'],
    createBisectorPoint: ['v', 'a', 'b'],
    createSegment: ['a', 'b'],
    createLine: ['a', 'b'],
    createRay: ['a', 'b'],
    setDistance: ['a', 'b'],
    setAngle: ['a', 'v', 'b'],
    setEqualSegments: ['a', 'b', 'c', 'd'],
    setEqualArcs: ['a', 'b', 'c', 'd'],
    setGivenAngle: ['a', 'v', 'b'],
    assertAngle: ['a', 'v', 'b'],
    addRelation: ['a', 'b', 'c', 'd'],
    showAngle: ['a', 'v', 'b']
  };

  function phaseBRefs(action) {
    if (!action || !action.type) return [];
    if (action.type === 'createDynamicPoint') {
      if (action.mode === 'onCircle') return [actionName(action.center)].filter(Boolean);
      if (action.mode === 'free') return [];
      return [actionName(action.a), actionName(action.b)].filter(Boolean);
    }
    // createPolygon 的顶点由它自己 ensure，视为起点，不构成依赖
    if (action.type === 'createPolygon') return [];
    if (action.type === 'createCircle') return [actionName(action.center)].filter(Boolean);
    const keys = PHASE_B_REFS[action.type];
    if (!keys) return [];
    return keys.map((k) => actionName(action[k])).filter(Boolean);
  }

  /* 该节点会“定义”的点：Phase A 的 base 目标，或本节点新建的点 */
  function phaseBDefines(action, entry) {
    const out = new Set();
    if (entry && entry.info && entry.info.targets) entry.info.targets.forEach((n) => out.add(n));
    if (action && action.type &&
      /^create(Point|FreePoint|Midpoint|Foot|Intersection|BisectorPoint|DynamicPoint)$/.test(action.type)) {
      const name = actionName(action.name);
      if (name) out.add(name);
    }
    return out;
  }

  /* 该节点会“补建”的点：缺失时按既有语义自动生成（不构成定义权） */
  function phaseBEnsures(action) {
    const out = new Set();
    if (!action || !action.type) return out;
    if (/^create(Segment|Line|Ray)$/.test(action.type)) {
      [actionName(action.a), actionName(action.b)].forEach((n) => n && out.add(n));
    }
    if (action.type === 'createCircle') {
      const center = actionName(action.center);
      if (center) out.add(center);
    }
    if (action.type === 'createPolygon') (action.points || []).forEach((n) => out.add(actionName(n)));
    // setShape 会用 ensureBasePoint 补齐缺失的基点
    if (action.type === 'setShape') (action.points || []).forEach((n) => out.add(actionName(n)));
    (Array.isArray(action.autoPoints) ? action.autoPoints : []).forEach((n) => {
      const v = actionName(n);
      if (v) out.add(v);
    });
    return out;
  }

  const PHASE_B_RANK = {
    createPoint: 0, createFreePoint: 0,
    createSegment: 1, createLine: 1, createRay: 1, createCircle: 1, createPolygon: 1,
    createMidpoint: 2, createFoot: 2, createIntersection: 2, createBisectorPoint: 2, createDynamicPoint: 2,
    setShape: 3, setDistance: 4, setEqualSegments: 4, setAngle: 5, setEqualArcs: 5
  };

  function phaseBSortKey(action, entry, index) {
    const rank = PHASE_B_RANK[action && action.type] !== undefined ? PHASE_B_RANK[action.type] : 6;
    const body = entry && entry.info && entry.info.id
      ? entry.info.id
      : (action && action.type ? action.type : 'action') + ':' + (actionName(action && action.name) || '');
    return rank + ':' + body + ':' + index;
  }

  function phaseBOrder(execList, planByAction) {
    const descriptors = execList.map((action, index) => {
      const entry = planByAction.get(action);
      // 降级/重复/拒绝的动作执行时是空转，不参与依赖图、也不产出任何点
      const idle = !!(entry && entry.role !== 'base');
      return {
        index,
        action,
        entry,
        isBase: !!(entry && entry.role === 'base'),
        idle,
        defines: idle ? new Set() : phaseBDefines(action, entry),
        ensures: idle ? new Set() : phaseBEnsures(action),
        refs: idle ? [] : phaseBRefs(action),
        key: phaseBSortKey(action, entry, index)
      };
    });

    const definedBy = new Map();
    const ensuredBy = new Map();
    const pushIndex = (map, name, index) => {
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(index);
    };
    for (const d of descriptors) {
      d.defines.forEach((name) => pushIndex(definedBy, name, d.index));
      d.ensures.forEach((name) => pushIndex(ensuredBy, name, d.index));
    }

    // 缺失父点：既不在模型，也没有任何节点定义或补建它
    const errors = [];
    for (const d of descriptors) {
      for (const ref of d.refs) {
        if (d.defines.has(ref) || d.ensures.has(ref)) continue;
        if (state.points.has(ref)) continue;
        if (definedBy.has(ref) || ensuredBy.has(ref)) continue;
        errors.push({
          index: d.index,
          line: d.entry && d.entry.info ? d.entry.info.label : (d.action.type || '操作'),
          error: '点 ' + ref + ' 既不在模型中，也没有在本批次里被构造出来（缺失父点）',
          code: 'E_NO_PARAM'
        });
      }
    }
    if (errors.length) return { order: [], errors, code: 'E_NO_PARAM' };

    // 依赖边：定义者 → 使用者；无定义者时，未存在的点才等待补建者（自身补建则不等）
    const edges = new Array(descriptors.length).fill(null).map(() => []);
    const indeg = new Array(descriptors.length).fill(0);
    for (const d of descriptors) {
      for (const ref of d.refs) {
        const definers = (definedBy.get(ref) || []).filter((i) => i !== d.index);
        let sources = definers;
        if (!sources.length) {
          if (state.points.has(ref)) continue;
          // 只有“起点型”动作的补建才构成先后关系（点/自由点/线/圆/多边形/形状）
          sources = (ensuredBy.get(ref) || []).filter((i) => i !== d.index &&
            /^(create(Point|FreePoint|Polygon)|setShape)$/.test(descriptors[i].action.type || ''));
        }
        for (const i of sources) {
          if (edges[i].indexOf(d.index) >= 0) continue;
          edges[i].push(d.index);
          indeg[d.index] += 1;
        }
      }
    }

    const ready = [];
    for (let i = 0; i < descriptors.length; i += 1) if (indeg[i] === 0) ready.push(i);
    const order = [];
    while (ready.length) {
      ready.sort((x, y) => {
        const kx = descriptors[x].key;
        const ky = descriptors[y].key;
        if (kx !== ky) return kx < ky ? -1 : 1;
        return x - y;
      });
      const current = ready.shift();
      order.push(current);
      for (const next of edges[current]) {
        indeg[next] -= 1;
        if (indeg[next] === 0) ready.push(next);
      }
    }
    if (order.length !== descriptors.length) {
      const stuck = descriptors.filter((d) => order.indexOf(d.index) < 0).map((d) => d.key);
      return {
        order: [],
        code: 'E_CYCLE',
        errors: [{
          index: 0,
          line: '依赖图',
          error: '这些构造互相依赖，形成环，无法确定执行顺序：' + stuck.join('、'),
          code: 'E_CYCLE'
        }]
      };
    }
    return { order, errors: [] };
  }

  /* 执行后自检：base 定义必须真的落地，否则视为静默失败 */
  function phaseBSelfCheck(execList, planByAction) {
    for (const action of execList) {
      const entry = planByAction.get(action);
      if (!entry || entry.role !== 'base' || !entry.info) continue;
      const info = entry.info;
      const target = info.targets && info.targets[0];
      if (!target) continue;
      const p = state.points.get(target);
      if (!p) return `点 ${target} 在执行后不存在`;
      if (info.type === 'setDistance' && p.type !== 'dist') return `点 ${target} 未按定长条件定义（实际 ${p.type}）`;
      if (info.type === 'setAngle' && p.type !== 'anglePt') return `点 ${target} 未按定角条件定义（实际 ${p.type}）`;
    }
    return null;
  }

  /* ============================ Phase C：断言参数反解 ============================
   * 单参数、闭式解：只调整“降级为断言”的条件所涉及点的一个自由参数。
   * 不引入数值求解、不做多参数联立、不做全局回溯。 */
  const PHASE_C_EPS = 1e-9;
  /* 角度容差与 Validator 统一，避免出现“求解器认为合格、验证器认为不合格”的边界 */
  function phaseCAngleTol() {
    const tol = window.GeoValidator && window.GeoValidator.TOLERANCE;
    return tol && Number.isFinite(tol.angleDeg) ? tol.angleDeg : 1e-3;
  }
  const PHASE_C_TOL_LEN = 1e-6;

  function phaseCDist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /* 点沿某个自由参数的轨迹：circle（圆心/半径）或 line（基点/方向） */
  function phaseCLocus(p, pos) {
    if (!p) return null;
    const at = (n) => (n ? pos.get(n) : null);
    switch (p.type) {
      case 'dist': {
        const C = at(p.center);
        if (!C || !Number.isFinite(p.radius)) return null;
        return { kind: 'circle', c: C, R: p.radius, param: 'theta', domain: [-Infinity, Infinity] };
      }
      case 'onCircle': {
        const C = at(p.center);
        if (!C || !Number.isFinite(p.radius)) return null;
        return { kind: 'circle', c: C, R: p.radius, param: 'theta', domain: [-Infinity, Infinity] };
      }
      case 'equalSegPt': {
        const A = at(p.a); const B = at(p.b); const C = at(p.c);
        if (!A || !B || !C) return null;
        return { kind: 'circle', c: C, R: phaseCDist(A, B), param: 'theta', domain: [-Infinity, Infinity] };
      }
      case 'thales': {
        const A = at(p.a); const C = at(p.c);
        if (!A || !C) return null;
        return {
          kind: 'circle',
          c: { x: (A.x + C.x) / 2, y: (A.y + C.y) / 2 },
          R: phaseCDist(A, C) / 2,
          param: 'phi',
          domain: [-Infinity, Infinity]
        };
      }
      case 'isoPt':
      case 'rhombusD': {
        const A = at(p.a); const B = at(p.b);
        if (!A || !B) return null;
        return { kind: 'circle', c: A, R: phaseCDist(A, B), param: 'phi', domain: [-Infinity, Infinity] };
      }
      case 'onSeg':
      case 'onLine':
      case 'onRay': {
        const A = at(p.a); const B = at(p.b);
        if (!A || !B) return null;
        const dir = { x: B.x - A.x, y: B.y - A.y };
        const domain = p.type === 'onSeg' ? [0, 1] : (p.type === 'onRay' ? [0, Infinity] : [-Infinity, Infinity]);
        return { kind: 'line', base: A, dir, param: 't', domain };
      }
      case 'anglePt': {
        const V = at(p.v); const P = at(p.p);
        if (!V || !P) return null;
        const ang = Math.atan2(P.y - V.y, P.x - V.x) + (p.side || 1) * p.angle;
        return {
          kind: 'line',
          base: V,
          dir: { x: Math.cos(ang), y: Math.sin(ang) },
          param: 'r',
          domain: [PHASE_C_EPS, Infinity]
        };
      }
      case 'rectD':
      case 'rtrapD': {
        const A = at(p.a); const B = at(p.b);
        if (!A || !B) return null;
        const len = phaseCDist(A, B);
        if (len < PHASE_C_EPS) return null;
        return {
          kind: 'line',
          base: A,
          dir: { x: -(B.y - A.y) / len, y: (B.x - A.x) / len },
          param: 'h',
          domain: [-Infinity, Infinity]
        };
      }
      case 'trapC':
      case 'rtrapC': {
        const A = at(p.a); const B = at(p.b); const D = at(p.d);
        if (!A || !B || !D) return null;
        return { kind: 'line', base: D, dir: { x: B.x - A.x, y: B.y - A.y }, param: 'k', domain: [-Infinity, Infinity] };
      }
      case 'bisectorPt': {
        const V = at(p.v); const A = at(p.a); const B = at(p.b);
        if (!V || !A || !B || !window.GeoCore) return null;
        const bis = window.GeoCore.angleBisector(V, A, B);
        if (!bis) return null;
        return { kind: 'line', base: V, dir: bis.direction, param: 'distance', domain: [PHASE_C_EPS, Infinity] };
      }
      default:
        return null;
    }
  }

  function phaseCPointAt(locus, t) {
    if (locus.kind === 'circle') {
      return { x: locus.c.x + locus.R * Math.cos(t), y: locus.c.y + locus.R * Math.sin(t) };
    }
    return { x: locus.base.x + locus.dir.x * t, y: locus.base.y + locus.dir.y * t };
  }

  /* 定长断言：|P(τ) − Q| = L → 返回候选 τ */
  function phaseCSolveLength(locus, Q, L) {
    const out = [];
    if (!(L > 0) || !Q) return out;
    if (locus.kind === 'circle') {
      const d = phaseCDist(locus.c, Q);
      const R = locus.R;
      if (d < PHASE_C_EPS || R < PHASE_C_EPS) return out;
      const cosV = (R * R + d * d - L * L) / (2 * R * d);
      if (cosV < -1 - 1e-12 || cosV > 1 + 1e-12) return out;
      const phi = Math.atan2(Q.y - locus.c.y, Q.x - locus.c.x);
      const delta = Math.acos(Math.max(-1, Math.min(1, cosV)));
      out.push(phi + delta, phi - delta);
      return out;
    }
    const a = locus.dir.x * locus.dir.x + locus.dir.y * locus.dir.y;
    if (a < PHASE_C_EPS) return out;
    const wx = locus.base.x - Q.x;
    const wy = locus.base.y - Q.y;
    const b = 2 * (locus.dir.x * wx + locus.dir.y * wy);
    const c = wx * wx + wy * wy - L * L;
    const disc = b * b - 4 * a * c;
    if (disc < -1e-12) return out;
    const root = Math.sqrt(Math.max(0, disc));
    out.push((-b + root) / (2 * a), (-b - root) / (2 * a));
    return out;
  }

  /* 定角断言：∠X V P = α（P 为动臂）→ P 落在过 V 的两条射线上 */
  function phaseCSolveAngle(locus, V, X, alphaDeg) {
    const out = [];
    const alpha = alphaDeg * Math.PI / 180;
    const base = Math.atan2(X.y - V.y, X.x - V.x);
    const dirs = [
      { x: Math.cos(base + alpha), y: Math.sin(base + alpha) },
      { x: Math.cos(base - alpha), y: Math.sin(base - alpha) }
    ];
    for (const dir of dirs) {
      if (locus.kind === 'circle') {
        // P(t) = V + t·dir；|P − c|² = R² → t² + 2t·dir·(V−c) + |V−c|² − R² = 0
        const ox = V.x - locus.c.x;
        const oy = V.y - locus.c.y;
        const b = 2 * (dir.x * ox + dir.y * oy);
        const c = ox * ox + oy * oy - locus.R * locus.R;
        const disc = b * b - 4 * c;
        if (disc < -1e-12) continue;
        const root = Math.sqrt(Math.max(0, disc));
        for (const t of [(-b + root) / 2, (-b - root) / 2]) {
          if (t <= PHASE_C_EPS) continue;
          out.push(Math.atan2(V.y + dir.y * t - locus.c.y, V.x + dir.x * t - locus.c.x));
        }
      } else {
        // B0 + t·D1 = V + s·D2 → t = −(r×D2)/(D1×D2)，s = −(r×D1)/(D1×D2)，r = B0 − V
        const denom = locus.dir.x * dir.y - locus.dir.y * dir.x;
        if (Math.abs(denom) < 1e-12) continue;
        const rx = locus.base.x - V.x;
        const ry = locus.base.y - V.y;
        const t = -(rx * dir.y - ry * dir.x) / denom;
        const s = -(rx * locus.dir.y - ry * locus.dir.x) / denom;
        if (s <= PHASE_C_EPS) continue;
        out.push(t);
      }
    }
    return out;
  }

  function phaseCAngleDeg(P, V, X) {
    if (!window.GeoCore) return NaN;
    return window.GeoCore.angleDeg(V, P, X);
  }

  function phaseCInDomain(locus, t) {
    const d = locus.domain || [-Infinity, Infinity];
    return t >= d[0] - 1e-9 && t <= d[1] + 1e-9;
  }

  function phaseCPickNearest(locus, candidates, current) {
    let best = null;
    for (const t of candidates) {
      if (!Number.isFinite(t) || !phaseCInDomain(locus, t)) continue;
      const dist = locus.kind === 'circle'
        ? Math.abs(Math.atan2(Math.sin(t - current), Math.cos(t - current)))
        : Math.abs(t - current);
      if (!best || dist < best.dist) best = { value: t, dist };
    }
    return best;
  }

  function phaseCCircleCircle(c1, r1, c2, r2) {
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-12) return [];
    if (d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h2 = r1 * r1 - a * a;
    if (h2 < -1e-9) return [];
    const h = Math.sqrt(Math.max(0, h2));
    const mx = c1.x + (a * dx) / d;
    const my = c1.y + (a * dy) / d;
    const rx = (-dy / d) * h;
    const ry = (dx / d) * h;
    return [{ x: mx + rx, y: my + ry }, { x: mx - rx, y: my - ry }];
  }

  function phaseCLineCircle(locus, c, R) {
    const ox = locus.base.x - c.x;
    const oy = locus.base.y - c.y;
    const a = locus.dir.x * locus.dir.x + locus.dir.y * locus.dir.y;
    if (a < PHASE_C_EPS) return [];
    const b = 2 * (locus.dir.x * ox + locus.dir.y * oy);
    const cc = ox * ox + oy * oy - R * R;
    const disc = b * b - 4 * a * cc;
    if (disc < -1e-12) return [];
    const root = Math.sqrt(Math.max(0, disc));
    return [(-b + root) / (2 * a), (-b - root) / (2 * a)].map((t) => ({
      x: locus.base.x + locus.dir.x * t,
      y: locus.base.y + locus.dir.y * t
    }));
  }

  function phaseCParamOfPoint(locus, pt) {
    if (locus.kind === 'circle') return Math.atan2(pt.y - locus.c.y, pt.x - locus.c.x);
    const dd = locus.dir.x * locus.dir.x + locus.dir.y * locus.dir.y;
    if (dd < PHASE_C_EPS) return NaN;
    return ((pt.x - locus.base.x) * locus.dir.x + (pt.y - locus.base.y) * locus.dir.y) / dd;
  }

  /* 顶点候选：∠XVP = α 且 V 在轨迹上 → V 落在“以 XP 为弦、张角 α”的两段圆弧上 */
  function phaseCVertexCandidates(locus, X, P, alphaDeg) {
    const alpha = (alphaDeg * Math.PI) / 180;
    const sinA = Math.sin(alpha);
    if (!(Math.abs(sinA) > 1e-6)) return [];
    const cxp = phaseCDist(X, P);
    if (cxp < 1e-9) return [];
    const R = Math.abs(cxp / (2 * sinA));
    const d = Math.abs(cxp / (2 * Math.tan(alpha)));
    const mx = (X.x + P.x) / 2;
    const my = (X.y + P.y) / 2;
    const nx = -(P.y - X.y) / cxp;
    const ny = (P.x - X.x) / cxp;
    const centers = [
      { x: mx + nx * d, y: my + ny * d },
      { x: mx - nx * d, y: my - ny * d }
    ];
    const out = [];
    for (const c of centers) {
      const pts = locus.kind === 'circle'
        ? phaseCCircleCircle(c, R, locus.c, locus.R)
        : phaseCLineCircle(locus, c, R);
      for (const pt of pts) {
        const t = phaseCParamOfPoint(locus, pt);
        if (Number.isFinite(t)) out.push(t);
      }
    }
    return out;
  }

  /* 断言谓词：用当前坐标判断该断言是否成立 */
  function phaseCAssertionPredicate(entry) {
    const info = entry.info;
    const action = info.action;
    if (!action) return null;
    if (info.type === 'setDistance') {
      const X = actionName(action.a);
      const Y = actionName(action.b);
      const target = Number(action.value);
      return (pos) => {
        const A = pos.get(X); const B = pos.get(Y);
        return !!A && !!B && Math.abs(phaseCDist(A, B) - target) <= PHASE_C_TOL_LEN;
      };
    }
    if (info.type === 'setAngle') {
      const V = info.vertex;
      const X = info.anchor;
      const Y = info.targets[0];
      const target = Number(action.value);
      return (pos) => {
        const v = pos.get(V); const p1 = pos.get(X); const p2 = pos.get(Y);
        if (!v || !p1 || !p2 || !window.GeoCore) return false;
        return Math.abs(window.GeoCore.angleDeg(v, p1, p2) - target) <= phaseCAngleTol();
      };
    }
    return null;
  }

  function phaseCErrorSignature(result) {
    const set = new Set();
    ((result && result.errors) || []).forEach((e) => {
      set.add((e.code || '') + '|' + ((e.refs || []).join(',')));
    });
    return set;
  }

  /* 试写候选后，检查“本批全部断言 + 历史约束（验证器不得出现新错误）” */
  function phaseCTrialOk(predicates, baseline) {
    const pos = computePositions();
    for (const pred of predicates) {
      if (pred && !pred(pos)) return false;
    }
    const now = phaseCErrorSignature(computeGeometryValidation());
    for (const key of now) {
      if (!baseline.has(key)) return false;
    }
    return true;
  }

  /* 对一条降级断言尝试反解；失败时给出候选级错误码 */
  const PHASE_C_DEF_FIELDS = ['type', 'a', 'b', 'c', 'd', 'center', 'v', 'p', 'from',
    'x', 'y', 't', 'theta', 'radius', 'angle', 'side', 'r', 'phi', 'h', 'k', 'sign', 'distance'];

  function phaseCDefKey(p) {
    if (!p) return 'missing';
    return PHASE_C_DEF_FIELDS
      .map((k) => (p[k] === undefined || p[k] === null ? '' : `${k}=${p[k]}`))
      .join(',');
  }

  /* 依赖快照：只覆盖“这份计划真正用到的点及其约束”，
   * 无关点的拖动/新条件不会让计划失效。 */
  function phaseCPendingNames(assertion, pending) {
    const info = (assertion && assertion.info) || {};
    const action = info.action || {};
    const names = new Set(pending && pending.point ? [pending.point] : []);
    [info.vertex, info.anchor, actionName(action.a), actionName(action.b)].forEach((n) => {
      if (n) names.add(n);
    });
    (info.targets || []).forEach((n) => { if (n) names.add(n); });
    return [...names].sort();
  }

  function phaseCDepsKey(names, pos) {
    const list = (names || []).slice().sort();
    const segments = list.map((name) => {
      const p = state.points.get(name);
      const q = pos.get(name);
      const coord = q ? `${Math.round(q.x * 1e9) / 1e9},${Math.round(q.y * 1e9) / 1e9}` : 'nopos';
      return `P:${name}|${phaseCDefKey(p)}|${coord}`;
    });
    const nameSet = new Set(list);
    const conds = state.conditions
      .filter((c) => (conditionRefs(c) || []).some((n) => nameSet.has(n)))
      .map((c) => `C:${c.id}|${c.kind}|${c.value === undefined ? '' : c.value}|${(c.a || '') + (c.v || '') + (c.b || '')}`)
      .sort();
    return segments.concat(conds).join(';');
  }

  function phaseCPendingDeps(assertion, pending, pos) {
    const names = phaseCPendingNames(assertion, pending);
    return { points: names, key: phaseCDepsKey(names, pos) };
  }

  function phaseCDepsDiff(row, currentKey) {
    if (!row || !row.deps) return '缺少依赖快照';
    if (row.deps.key === currentKey) return null;
    const before = row.deps.key.split(';');
    const after = currentKey.split(';');
    const changed = new Set();
    before.forEach((seg, i) => {
      if (seg !== after[i]) {
        const name = seg.startsWith('P:') ? seg.slice(2).split('|')[0] : '相关条件';
        changed.add(name);
      }
    });
    after.forEach((seg, i) => {
      if (seg !== before[i]) {
        const name = seg.startsWith('P:') ? seg.slice(2).split('|')[0] : '相关条件';
        changed.add(name);
      }
    });
    return [...changed].join('、') || '相关输入';
  }

  /* 手动点（fixed/free）没有单参数轨迹：用“最小位移投影”给出确定的调整方案 */
  function phaseCManualProjection(p, assertion, pos) {
    const info = assertion.info;
    const action = info.action;
    if (!action || !p) return null;
    const P = pos.get(p.name);
    if (!P) return null;
    if (info.type === 'setDistance') {
      const otherName = actionName(action.a) === p.name ? actionName(action.b) : actionName(action.a);
      const Q = pos.get(otherName);
      if (!Q) return null;
      const d = phaseCDist(P, Q);
      const L = Number(action.value);
      if (d < PHASE_C_EPS || !(L > 0)) return null;
      return { x: Q.x + ((P.x - Q.x) / d) * L, y: Q.y + ((P.y - Q.y) / d) * L };
    }
    if (info.type === 'setAngle') {
      const V = pos.get(info.vertex);
      const X = pos.get(info.anchor);
      if (!V || !X) return null;
      const r = phaseCDist(V, P);
      if (r < PHASE_C_EPS) return null;
      const base = Math.atan2(X.y - V.y, X.x - V.x);
      const a = (Number(action.value) * Math.PI) / 180;
      let best = null;
      for (const t of [base + a, base - a]) {
        const c = { x: V.x + r * Math.cos(t), y: V.y + r * Math.sin(t) };
        const dd = phaseCDist(c, P);
        if (!best || dd < best.dd) best = { c, dd };
      }
      return best ? best.c : null;
    }
    return null;
  }

  function phaseCSolveOne(assertion, pos, predicates, baseline, options) {
    const opts = options || {};
    const info = assertion.info;
    const action = info.action;
    if (!action) return { ok: false, code: 'E_NO_PARAM' };
    const candidates = [];
    if (info.type === 'setDistance') {
      candidates.push({ name: info.targets[0], other: info.anchor, role: 'target' });
    } else if (info.type === 'setAngle') {
      candidates.push({ name: info.targets[0], other: info.anchor, role: 'target' });
      if (info.anchor && info.anchor !== info.targets[0]) {
        candidates.push({ name: info.anchor, other: info.targets[0], role: 'anchor' });
      }
      // 顶点候选只用于“给定角”（宽松语义），定角降级断言仍不允许动顶点
      if (opts.allowVertex && info.vertex) {
        candidates.push({ name: info.vertex, other: info.anchor, role: 'vertex' });
      }
    } else {
      return { ok: false, code: 'E_UNSUPPORTED_ASSERTION' };
    }
    let sawParam = false;
    let sawRaw = false;
    let sawManual = false;
    let pending = null;
    for (const cand of candidates) {
      const p = state.points.get(cand.name);
      if (!p) continue;
      // 手动点（用户手绘/给过坐标）不静默移动：先给“预计新坐标”，由用户确认
      if (opts.guardManual && p.manual === true) {
        sawManual = true;
        if (!pending) {
          const proj = phaseCManualProjection(p, assertion, pos);
          if (proj) {
            const backup = { x: p.x, y: p.y, exactX: p.exactX, exactY: p.exactY };
            p.x = proj.x;
            p.y = proj.y;
            p.exactX = fmt(proj.x);
            p.exactY = fmt(proj.y);
            const ok = phaseCTrialOk(predicates, baseline);
            p.x = backup.x;
            p.y = backup.y;
            if (backup.exactX === undefined) delete p.exactX; else p.exactX = backup.exactX;
            if (backup.exactY === undefined) delete p.exactY; else p.exactY = backup.exactY;
            if (ok) {
              pending = {
                point: p.name,
                label: info.label,
                from: { x: backup.x, y: backup.y },
                to: { x: proj.x, y: proj.y },
                delta: Math.hypot(proj.x - backup.x, proj.y - backup.y),
                role: cand.role
              };
            }
          }
        }
        continue;
      }
      const locus = phaseCLocus(p, pos);
      if (!locus) continue;
      sawParam = true;
      const current = p[locus.param];
      if (!Number.isFinite(current)) continue;
      let raw = [];
      if (info.type === 'setDistance') {
        const other = pos.get(cand.other);
        if (!other) continue;
        raw = phaseCSolveLength(locus, other, Number(action.value));
      } else if (cand.role === 'vertex') {
        const X = pos.get(info.anchor);
        const P = pos.get(info.targets[0]);
        if (!X || !P) continue;
        raw = phaseCVertexCandidates(locus, X, P, Number(action.value));
      } else {
        const V = pos.get(info.vertex);
        const X = pos.get(cand.other);
        if (!V || !X) continue;
        raw = phaseCSolveAngle(locus, V, X, Number(action.value));
      }
      if (!raw.length) continue;
      sawRaw = true;
      const pick = phaseCPickNearest(locus, raw, current);
      if (!pick) continue;
      // 写入临时模型 → 重算 → 本批全部断言 + 历史约束通过才保留
      const previous = p[locus.param];
      p[locus.param] = pick.value;
      const ok = phaseCTrialOk(predicates, baseline);
      if (ok) {
        return { ok: true, point: cand.name, param: locus.param, value: pick.value, from: previous, role: cand.role };
      }
      p[locus.param] = previous;
    }
    if (!sawParam && sawManual) return { ok: false, code: 'E_NEED_AUTH', pending };
    if (!sawParam) return { ok: false, code: 'E_NO_PARAM' };
    if (!sawRaw) return { ok: false, code: 'E_NO_SOLUTION' };
    return { ok: false, code: 'E_GREEDY_EXHAUSTED' };
  }

  /* 给定角条件 → Phase C 的规范化定角断言（内容 ID 与定角同格式） */
  function phaseDGivenAngleAssertion(cond) {
    if (!cond || cond.kind !== 'givenAngle') return null;
    const arms = [cond.a, cond.b].sort();
    return {
      role: 'downgrade',
      info: {
        type: 'setAngle',
        id: `A:${cond.v}:${arms.join('')}:${canonNum(cond.value)}`,
        vertex: cond.v,
        anchor: arms[0],
        targets: [arms[1]],
        label: cond.label || `∠${cond.a}${cond.v}${cond.b}=${cond.value}°`,
        action: { type: 'setAngle', a: arms[0], v: cond.v, b: arms[1], value: cond.value },
        givenAngleId: cond.id,
        lenient: true
      }
    };
  }

  /* 断言排序 + 逐条反解；宽松断言失败只记录，严格断言失败则整批回滚 */
  function phaseCRun(plan, extraAssertions) {
    const assertions = [];
    for (const [, entry] of plan) {
      if (entry && entry.role === 'downgrade') assertions.push(entry);
    }
    (extraAssertions || []).forEach((entry) => { if (entry) assertions.push(entry); });
    assertions.sort((x, y) => {
      const kx = (x.info && x.info.id) || '';
      const ky = (y.info && y.info.id) || '';
      if (kx !== ky) return kx < ky ? -1 : 1;
      return 0;
    });
    const order = assertions.map((x) => (x.info && x.info.id) || '');
    if (!assertions.length) return { ok: true, solved: [], unsolved: [], order, pendingAuth: [] };
    const baseline = phaseCErrorSignature(computeGeometryValidation());
    const solved = [];
    const unsolved = [];
    const pendingAuth = [];
    const seenPending = new Set();
    // 只有“严格断言”与“已满足的宽松断言”参与候选校验，避免不可解的已知角拖垮整体
    const pos0 = computePositions();
    const active = assertions
      .filter((a) => {
        if (!(a.info && a.info.lenient)) return true;
        const pred = phaseCAssertionPredicate(a);
        return pred ? pred(pos0) : true;
      })
      .map((a) => phaseCAssertionPredicate(a))
      .filter(Boolean);
    for (const assertion of assertions) {
      const pos = computePositions();
      const lenient = !!(assertion.info && assertion.info.lenient);
      const res = phaseCSolveOne(assertion, pos, active, baseline, {
        allowVertex: lenient,
        guardManual: lenient
      });
      if (res.ok) {
        const roleText = (res.role === 'vertex' ? '顶点' : res.role === 'anchor' ? '基准臂' : '目标点');
        const afterPos = computePositions().get(res.point);
        const beforePos = pos.get(res.point);
        const moved = beforePos && afterPos
          ? Math.hypot(afterPos.x - beforePos.x, afterPos.y - beforePos.y)
          : 0;
        solved.push({
          label: assertion.info.label,
          point: res.point,
          param: res.param,
          value: res.value,
          from: res.from,
          fromPos: beforePos ? { x: beforePos.x, y: beforePos.y } : null,
          toPos: afterPos ? { x: afterPos.x, y: afterPos.y } : null,
          delta: moved,
          role: res.role || 'target',
          reason: `为满足 ${assertion.info.label}，调整${roleText} ${res.point}`
        });
        const pred = phaseCAssertionPredicate(assertion);
        if (pred) active.push(pred);
        continue;
      }
      if (res.pending && !seenPending.has(res.pending.point)) {
        seenPending.add(res.pending.point);
        pendingAuth.push({ entry: res.pending, assertion });
      }
      if (lenient) {
        unsolved.push({ label: assertion.info.label, code: res.code, severity: 'lenient' });
        continue;
      }
      return { ok: false, code: res.code, solved, unsolved: [{ label: assertion.info.label, code: res.code, severity: 'strict' }], order, pendingAuth: [] };
    }
    // 计划定稿：用最终几何给每条待确认项绑定依赖快照
    const posFinal = computePositions();
    const pendingRows = pendingAuth.map((item) =>
      Object.assign({}, item.entry, { deps: phaseCPendingDeps(item.assertion, item.entry, posFinal) }));
    return { ok: true, solved, unsolved, order, pendingAuth: pendingRows };
  }

  function actionSchemaContext() {
    return {
      points: new Map([...state.points].map(([name, p]) => [name, p.type])),
      shapes: state.shapes.map((s) => ({
        id: s.id,
        type: s.type,
        shapeType: s.shapeType || null,
        a: s.a,
        b: s.b,
        center: s.center,
        r: s.r,
        pts: (s.pts || []).slice()
      })),
      opaque: false
    };
  }

  function executeActions(actions, opts) {
    const options = opts || {};
    const list = actions == null ? [] : (Array.isArray(actions) ? actions.slice() : [actions]);
    const atomic = options.atomic !== false;
    /* 工具箱隔离预演：同一套 Action/求解/验证规则，但跳过历史、验证面板、渲染、自动保存等一切副作用 */
    const sandbox = options.sandbox === true;
    const recordBatch = (payload) => { if (!sandbox) lastActionBatch = payload; };
    const providedBefore = options.beforeSnapshot || null;
    const selectionBefore = state.selection;
    const hadPoints = state.points.size > 0;
    const toolboxTokenBefore = !sandbox && toolboxSession && !toolboxExecuting ? toolboxModelToken() : null;
    // Phase A：先定权再执行；计划只取一次，预览与执行共用
    const definitionPlan = resolveDefinitionPlan(list);
    if (definitionPlan.errors.length) {
      const errors = definitionPlan.errors;
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        definitionConflict: true,
        at: Date.now()
      });
      return {
        added: [],
        errors: errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        needConfirm: false,
        redefinePreview: [],
        redefineBlockers: [],
        definitionPlan: { bases: [], downgraded: [], duplicates: [] },
        definitionConflict: true
      };
    }
    const planEntries = [...definitionPlan.plan.entries()];
    const definitionSummary = {
      bases: planEntries.filter(([, e]) => e.role === 'base').map(([i, e]) => ({ index: i, id: e.info.id })),
      downgraded: planEntries.filter(([, e]) => e.role === 'downgrade').map(([i, e]) => ({ index: i, label: e.info.label, target: e.info.targets[0] })),
      duplicates: planEntries.filter(([, e]) => e.role === 'duplicate').map(([i, e]) => ({ index: i, label: e.info.label }))
    };
    const rejectedEntry = planEntries.find(([, e]) => e.role === 'reject');
    if (rejectedEntry) {
      const rejectError = {
        index: rejectedEntry[0],
        line: rejectedEntry[1].info.label,
        error: rejectedEntry[1].message,
        code: 'E_DOWNGRADE_UNSUPPORTED'
      };
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: [rejectError],
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        definitionConflict: true,
        at: Date.now()
      });
      return {
        added: [],
        errors: [rejectError],
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        needConfirm: false,
        redefinePreview: [],
        redefineBlockers: [],
        definitionPlan: definitionSummary,
        downgraded: [],
        phaseB: { order: [] }
      };
    }

    const prevPlan = currentPhaseAPlan;
    // 操作数归一：让 handler 的“第二个字母即目标点”与 Phase A 的规范化目标一致，
    // 否则 AB=4 与 CB=5 会因为书写顺序不同而抢同一个点。
    const execList = list.map((action, index) => {
      const entry = definitionPlan.plan.get(index);
      const info = entry && entry.info;
      if (!info || (info.type !== 'setDistance' && info.type !== 'setAngle')) return action;
      const target = info.targets[0];
      const currentB = String(actionName(action.b) || '');
      if (!target || currentB === target) return action;
      // 目标点不在第二位 → 交换两端（|AB|=|BA|、∠ACB=∠BCA，数学含义不变）
      return Object.assign({}, action, { a: actionName(action.b), b: target });
    });
    const planByAction = new WeakMap();
    execList.forEach((action, index) => {
      const entry = definitionPlan.plan.get(index);
      if (entry && action && typeof action === 'object') planByAction.set(action, entry);
    });
    currentPhaseAPlan = planByAction;

    // Phase B：按依赖拓扑排序；缺失父点 / 循环依赖在此直接否决
    const phaseB = phaseBOrder(execList, planByAction);
    if (phaseB.errors.length) {
      currentPhaseAPlan = prevPlan;
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: phaseB.errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        definitionConflict: true,
        at: Date.now()
      });
      return {
        added: [],
        errors: phaseB.errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        needConfirm: false,
        redefinePreview: [],
        redefineBlockers: [],
        definitionPlan: definitionSummary,
        downgraded: [],
        phaseB: { code: phaseB.code, order: [] }
      };
    }
    const orderedList = phaseB.order.map((i) => execList[i]);
    const prevContext = actionBatchContext;
    const prevRedefine = allowRedefineInBatch;
    allowRedefineInBatch = !!options.allowRedefine;
    actionBatchContext = {
      label: options.label || '构造操作',
      atomic,
      allowRedefine: allowRedefineInBatch
    };
    beginBatchSourceTracking();

    let outcome;
    let redefinePlans = [];
    let givenAngleIds = [];
    try {
      outcome = actionEngine.execute(orderedList, {
        atomic,
        context: actionSchemaContext(),
        snapshot: providedBefore ? () => providedBefore : takeSnapshot,
        restore: (snapshot) => {
          if (snapshot && window.GeoCore) window.GeoCore.restoreState(state, snapshot);
        }
      });
    } finally {
      redefinePlans = batchRedefinePlans.slice();
      givenAngleIds = batchGivenAngleIds.slice();
      endBatchSourceTracking();
      actionBatchContext = prevContext;
      allowRedefineInBatch = prevRedefine;
    }

    // Phase B 自检：base 定义必须真的落地，否则整批回滚（防止静默空转）
    let selfCheckError = null;
    if (!outcome.preflight && (outcome.errors || []).length === 0) {
      const reason = phaseBSelfCheck(orderedList, planByAction);
      if (reason) {
        const before = outcome.before || providedBefore;
        if (before && window.GeoCore) window.GeoCore.restoreState(state, before);
        selfCheckError = {
          index: 0,
          line: 'Phase B 自检',
          error: `执行结果与定义不一致：${reason}`,
          code: 'E_SELF_CHECK_FAILED'
        };
      }
    }
    if (selfCheckError) {
      currentPhaseAPlan = prevPlan;
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: [selfCheckError],
        changed: false,
        rolledBack: true,
        executed: 0,
        total: list.length,
        at: Date.now()
      });
      if (!sandbox) {
        validateGeometry();
        refresh();
      }
      return {
        added: [],
        errors: [selfCheckError],
        changed: false,
        rolledBack: true,
        executed: 0,
        total: list.length,
        needConfirm: false,
        redefinePreview: [],
        redefineBlockers: [],
        definitionPlan: definitionSummary,
        downgraded: [],
        phaseB: { code: 'E_SELF_CHECK_FAILED', order: phaseB.order }
      };
    }

    // 改写已有点被拒时，由调用方给出确认入口并整体重跑（保证清空、历史、自动保存语义不走样）
    const confirmNeeded = !options.allowRedefine && (outcome.errors || [])
      .some((e) => typeof e.error === 'string' && e.error.indexOf(REDEFINE_PREFIX) === 0);
    // 原子批次会在第一个受保护点处中断，只收集到一条待改写计划。
    // 这里在快照沙箱里用非原子方式再跑一遍，把所有待提交定义都收集齐，随后立刻回滚。
    if (confirmNeeded) {
      const probeBefore = takeSnapshot();
      const prevAllow = allowRedefineInBatch;
      const prevCtx = actionBatchContext;
      allowRedefineInBatch = false;
      actionBatchContext = {
        label: options.label || '构造操作',
        atomic: false,
        allowRedefine: false,
        probe: true
      };
      beginBatchSourceTracking();
      try {
        actionEngine.execute(orderedList, {
          atomic: false,
          context: actionSchemaContext(),
          snapshot: () => probeBefore,
          restore: (snapshot) => {
            if (snapshot && window.GeoCore) window.GeoCore.restoreState(state, snapshot);
          }
        });
        if (batchRedefinePlans.length >= redefinePlans.length) {
          redefinePlans = batchRedefinePlans.slice();
        }
      } catch (err) {
        /* 探测失败就沿用第一次收集到的计划 */
      } finally {
        if (window.GeoCore && probeBefore) window.GeoCore.restoreState(state, probeBefore);
        endBatchSourceTracking();
        actionBatchContext = prevCtx;
        allowRedefineInBatch = prevAllow;
        state.selection = selectionBefore;
      }
    }
    currentPhaseAPlan = prevPlan;
    const downgradedList = (outcome.results || [])
      .filter((r) => r && r.downgraded)
      .map((r) => r.downgraded);
    const redefinePlan = confirmNeeded ? buildRedefinePreview(redefinePlans) : { rows: [], blockers: [] };
    const redefinePreview = redefinePlan.rows;
    const redefineBlockers = redefinePlan.blockers;

    if (outcome.preflight) {
      if (!sandbox) state.selection = selectionBefore;
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: outcome.errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        preflight: true,
        at: Date.now()
      });
      return {
        added: [],
        errors: outcome.errors.slice(),
        changed: false,
        rolledBack: false,
        executed: 0,
        total: list.length,
        preflight: true,
        needConfirm: confirmNeeded,
        redefinePreview,
        redefineBlockers,
        definitionPlan: definitionSummary,
        downgraded: downgradedList,
        phaseB: { order: phaseB.order }
      };
    }

    const added = outcome.added;
    const errors = outcome.errors;
    const before = outcome.before || providedBefore;

    // Phase C：对降级为断言的条件做单参数闭式反解（只改自由参数，不改定义权）
    // 任一断言失败 → 整批回滚（模型/条件/历史/验证状态一并恢复）
    let phaseCResult = { ok: true, solved: [], unsolved: [], order: [] };
    if (!outcome.preflight && (outcome.errors || []).length === 0) {
      const givenAssertions = [];
      if (givenAngleIds.length) {
        const idSet = new Set(givenAngleIds);
        state.conditions.forEach((c) => {
          if (!idSet.has(c.id)) return;
          const assertion = phaseDGivenAngleAssertion(c);
          if (assertion) givenAssertions.push(assertion);
        });
      }
      phaseCResult = phaseCRun(definitionPlan.plan, givenAssertions);
      for (const item of phaseCResult.solved) {
        const move = Number.isFinite(item.delta) && item.delta > 1e-9
          ? `，位移 ${fmt(item.delta, 3)}`
          : '';
        added.push(`已满足断言：${item.label}（${item.reason}${move}）`);
      }
      for (const item of phaseCResult.unsolved) {
        added.push(`已知条件未满足：${item.label}（${item.code}，图形已保留）`);
      }
    }
    if (!phaseCResult.ok) {
      if (before && window.GeoCore) window.GeoCore.restoreState(state, before);
      currentPhaseAPlan = prevPlan;
      const failLabel = phaseCResult.unsolved[0] ? phaseCResult.unsolved[0].label : '断言';
      const reasonText = phaseCResult.code === 'E_NO_SOLUTION'
        ? '按当前条件无解'
        : (phaseCResult.code === 'E_GREEDY_EXHAUSTED'
          ? '受其它断言或既有约束牵制，无法同时满足'
          : '没有可调整的自由参数');
      const pcError = {
        index: 0,
        line: '断言反解',
        error: `断言未能满足：${failLabel}（${reasonText}）`,
        code: phaseCResult.code
      };
      recordBatch({
        label: options.label || '构造操作',
        actions: list.filter(Boolean),
        added: [],
        errors: [pcError],
        changed: false,
        rolledBack: true,
        executed: 0,
        total: list.length,
        at: Date.now()
      });
      if (!sandbox) {
        validateGeometry();
        refresh();
      }
      return {
        added: [],
        errors: [pcError],
        changed: false,
        rolledBack: true,
        executed: 0,
        total: list.length,
        needConfirm: false,
        redefinePreview: [],
        redefineBlockers: [],
        definitionPlan: definitionSummary,
        downgraded: downgradedList,
        phaseC: phaseCResult,
        pendingParamAuth: phaseCResult.pendingAuth || [],
        phaseB: { order: phaseB.order }
      };
    }
    const after = takeSnapshot();
    const changed = before && after && !window.GeoCore.snapshotEqual(before, after);
    if (!changed && errors.length && !sandbox) state.selection = selectionBefore;

    recordBatch({
      label: options.label || '构造操作',
      actions: list.filter(Boolean),
      added: added.slice(),
      errors: errors.slice(),
      changed: !!changed,
      rolledBack: !!outcome.rolledBack,
      executed: outcome.executed,
      total: outcome.total,
      at: Date.now()
    });

    if (changed) {
      if (!sandbox) {
        touchProjectUpdatedAt();
        if (replayState && list.some((item) => item && item.type !== 'movePoint')) stopReplay();
        if (practiceState && practiceState.result) {
          practiceState.result = null;
          practiceState.solved = false;
          renderPracticePanel();
        }
        if (options.recordHistory !== false) pushHistory(options.label || '构造操作', after);
        validateGeometry();
        refresh();
        // 传入编辑前快照：用于区分“撤销/重做恢复点身份”与“新编辑中同名同坐标手工重建”
        functionEditBeforeSnapshot = before;
        syncFunctionPanelIntersections();
        if (!hadPoints && state.points.size > 0 && options.fitOnFirst !== false) fitView(false);
        scheduleAux();
        scheduleAutosave();
        changeListeners.forEach((fn) => {
          try { fn(getDocument()); } catch (err) { /* ignore listener errors */ }
        });
      }
    } else if (outcome.rolledBack) {
      /* 原子整批失败：几何与约束已恢复到执行前，画面与验证状态必须一起回滚 */
      if (!sandbox) {
        validateGeometry();
        refresh();
      }
    } else if (errors.length && !outcome.rolledBack && !atomic) {
      /* 仅显式非原子模式保留部分成功结果，并刷新对应界面 */
      if (!sandbox) {
        validateGeometry();
        refresh();
      }
    }

    // 外部入口改变了几何模型：使待定工具箱会话失效（工具箱自身确认执行由 toolboxExecuting 排除）
    if (toolboxTokenBefore !== null && toolboxSession && !toolboxExecuting &&
      toolboxModelToken() !== toolboxTokenBefore) {
      dropToolboxSession(false);
      toast('模型已变化，工具箱待定操作已失效，请重新选择工具');
    }

    return {
      added,
      errors,
      changed: !!changed,
      rolledBack: !!outcome.rolledBack,
      executed: outcome.executed,
      total: outcome.total,
      needConfirm: confirmNeeded,
      redefinePreview,
      redefineBlockers,
      definitionPlan: definitionSummary,
      downgraded: downgradedList,
      phaseC: phaseCResult,
      pendingParamAuth: phaseCResult.pendingAuth || [],
      phaseB: { order: phaseB.order }
    };
  }

  function executeText(text, opts) {
    const options = opts || {};
    let parsed;
    if (window.GeoDSL) {
      const doc = window.GeoCore
        ? window.GeoCore.toDocument(state, Object.assign({}, state.meta))
        : getDocument();
      parsed = window.GeoDSL.parse(text, doc);
    } else {
      return {
        added: [],
        errors: [{ line: '命令', error: 'DSL 解析模块未加载，无法执行命令' }],
        changed: false,
        rolledBack: false,
        executed: 0,
        total: 0,
        statements: []
      };
    }
    const parseErrors = (parsed.errors || []).map((e) => ({
      line: e.column && e.column > 1 ? `第 ${e.line} 行第 ${e.column} 列` : `第 ${e.line} 行`,
      error: e.message + (e.hint ? `（${e.hint}）` : '')
    }));
    if (parseErrors.length) {
      return {
        added: [],
        errors: parseErrors,
        changed: false,
        rolledBack: false,
        executed: 0,
        total: (parsed.actions || []).length,
        statements: parsed.statements || []
      };
    }
    const res = executeActions(parsed.actions, Object.assign({}, options, {
      atomic: options.atomic !== false
    }));
    return {
      added: res.added,
      errors: res.errors,
      changed: res.changed,
      rolledBack: res.rolledBack,
      executed: res.executed,
      total: res.total,
      needConfirm: !!res.needConfirm,
      redefinePreview: res.redefinePreview || [],
      redefineBlockers: res.redefineBlockers || [],
      definitionPlan: res.definitionPlan || null,
      downgraded: res.downgraded || [],
      phaseC: res.phaseC || null,
      pendingParamAuth: res.pendingParamAuth || [],
      phaseB: res.phaseB || null,
      statements: parsed.statements || []
    };
  }

  function notifyExternalChange(label) {
    scheduleAux();
    scheduleAutosave();
    changeListeners.forEach((fn) => {
      try { fn(getDocument()); } catch (err) { /* ignore */ }
    });
    if (label) toast(label);
  }

  function scheduleAux() {
    clearTimeout(auxTimer);
    auxTimer = setTimeout(() => {
      renderRecommendations();
      renderHistory();
      renderReplayPanel();
      updateToolbar();
      if (activeDock === 'code') renderCode();
    }, 220);
  }

  function scheduleAutosave() {
    autosave.schedule();
  }

  function autosaveNow() {
    autosave.saveNow();
  }

  function validateProjectSnapshotData(snap) {
    if (!window.GeoCore || typeof window.GeoCore.validateSnapshot !== 'function') {
      return ['几何核心缺少项目校验能力'];
    }
    return window.GeoCore.validateSnapshot(snap)
      .filter((issue) => issue.level === 'error')
      .map((issue) => issue.message);
  }

  function createTempProjectState() {
    return {
      points: new Map(),
      shapes: [],
      conditions: [],
      marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
      extraAngles: new Map(),
      settings: {},
      view: { cx: 0, cy: 0, scale: 70 },
      seq: 1,
      condSeq: 1,
      selection: null,
      hoverVertex: null,
      snapHint: null,
      create: { mode: null, points: [], center: null, pointer: null },
      nlActive: null
    };
  }

  /* 统一外部项目校验（纯函数，不触碰当前 state/history/UI）：
   * 结构校验 → document/snapshot 一致性校验 → 迁移转换 → 临时状态试恢复与再次校验。
   * 全部通过才返回候选 snapshot；任何失败返回明确错误，当前项目保持不变。 */
  function prepareProjectPayload(data) {
    const core = window.GeoCore;
    if (!core || typeof core.validateSnapshot !== 'function' || typeof core.validateDocument !== 'function') {
      return { ok: false, error: '项目校验模块未加载' };
    }
    const hasSnapshotField = data.snapshot !== undefined && data.snapshot !== null;
    const hasDocumentField = data.document !== undefined && data.document !== null;
    let doc = null;
    let snapshot = null;
    if (hasSnapshotField) {
      if (typeof data.snapshot !== 'object' || Array.isArray(data.snapshot) || !Array.isArray(data.snapshot.points)) {
        return { ok: false, error: '项目文件校验失败：snapshot 结构不合法（缺少 points 数组）' };
      }
      snapshot = data.snapshot;
    }
    if (hasDocumentField) {
      if (typeof data.document !== 'object' || Array.isArray(data.document) || !Array.isArray(data.document.objects)) {
        return { ok: false, error: '项目文件校验失败：document 结构不合法（缺少 objects 数组）' };
      }
      doc = data.document;
    }
    if (!snapshot && !doc) {
      if (Array.isArray(data.objects)) {
        doc = data;
      } else {
        return { ok: false, error: '不是有效的 NL2Geometry 项目文件' };
      }
    }
    const errors = [];
    if (doc) {
      core.validateDocument(doc).filter((x) => x.level === 'error').forEach((x) => errors.push(x.message));
    }
    if (snapshot) {
      validateProjectSnapshotData(snapshot).forEach((msg) => errors.push(msg));
    }
    if (doc && snapshot) {
      if (typeof core.compareDocumentSnapshot === 'function') {
        core.compareDocumentSnapshot(doc, snapshot)
          .filter((x) => x.level === 'error')
          .forEach((x) => errors.push(x.message));
      } else {
        errors.push('项目文件缺少 document/snapshot 一致性校验能力');
      }
    }
    if (errors.length) {
      return { ok: false, error: '项目文件校验失败：' + [...new Set(errors)].join('；') };
    }
    let candidate = snapshot;
    if (!candidate) {
      try {
        candidate = core.documentToSnapshot(doc);
      } catch (err) {
        return {
          ok: false,
          error: '项目文件校验失败：document 转换失败（' + (err && err.message ? err.message : String(err)) + '）'
        };
      }
      const convertedIssues = validateProjectSnapshotData(candidate);
      if (convertedIssues.length) {
        return { ok: false, error: '项目文件校验失败：' + [...new Set(convertedIssues)].join('；') };
      }
    }
    // 复制到独立快照并规范化颜色（容器默认色/防御性兜底；非法颜色已在校验阶段拒绝）
    try {
      const clone = JSON.parse(JSON.stringify(candidate));
      const normalize = typeof core.normalizeColor === 'function' ? core.normalizeColor : ((c) => c);
      for (const p of clone.points || []) {
        if (p && typeof p === 'object') p.color = normalize(p.color || '#111111');
      }
      for (const s of clone.shapes || []) {
        if (s && typeof s === 'object') s.color = normalize(s.color || '#111111');
      }
      candidate = clone;
    } catch (err) {
      return { ok: false, error: '项目文件校验失败：无法复制候选快照' };
    }
    // 临时状态试恢复与复检：不接触当前模型，确保恢复/序列化路径不会因结构问题异常
    try {
      const temp = createTempProjectState();
      core.restoreState(temp, candidate);
      const round = core.serializeState(temp);
      const tempIssues = validateProjectSnapshotData(round);
      if (tempIssues.length) {
        return { ok: false, error: '项目文件校验失败：' + [...new Set(tempIssues)].join('；') };
      }
      core.toDocument(temp, {});
    } catch (err) {
      return {
        ok: false,
        error: '项目文件校验失败：无法在临时状态中恢复（' + (err && err.message ? err.message : String(err)) + '）'
      };
    }
    let metadata = null;
    if (doc && doc.metadata && typeof doc.metadata === 'object' && !Array.isArray(doc.metadata)) {
      metadata = {};
      if (typeof doc.metadata.name === 'string' && doc.metadata.name.trim()) metadata.name = doc.metadata.name;
      if (typeof doc.metadata.createdAt === 'number' && Number.isFinite(doc.metadata.createdAt)) metadata.createdAt = doc.metadata.createdAt;
      if (typeof doc.metadata.updatedAt === 'number' && Number.isFinite(doc.metadata.updatedAt)) metadata.updatedAt = doc.metadata.updatedAt;
    }
    let docView = null;
    if (doc && doc.view && typeof doc.view === 'object' && !Array.isArray(doc.view)) {
      docView = doc.view;
      for (const key of ['cx', 'cy', 'scale']) {
        if (docView[key] !== undefined &&
          (typeof docView[key] !== 'number' || !Number.isFinite(docView[key]))) {
          return { ok: false, error: `项目文件校验失败：document.view.${key} 必须为有限数值` };
        }
      }
      if (docView.scale !== undefined && !(docView.scale > 0)) {
        return { ok: false, error: '项目文件校验失败：document.view.scale 必须大于 0' };
      }
    }
    return { ok: true, snapshot: candidate, metadata, docView };
  }

  function restoreAutosave() {
    if (/[?&]fresh=1/.test(location.search)) return false;
    const data = autosave.read();
    if (!data || typeof data !== 'object') return false;
    const prepared = prepareProjectPayload(data);
    if (!prepared.ok) return false;
    const backup = window.GeoCore ? window.GeoCore.serializeState(state) : null;
    const backupMeta = JSON.parse(JSON.stringify(state.meta));
    try {
      window.GeoCore.restoreState(state, prepared.snapshot);
      adoptLegacyPointOrigins();
      if (prepared.metadata) {
        state.meta = Object.assign({}, state.meta, prepared.metadata);
      }
      return true;
    } catch (err) {
      if (backup && window.GeoCore) {
        try {
          window.GeoCore.restoreState(state, backup);
          state.meta = backupMeta;
        } catch (restoreErr) { /* ignore */ }
      }
      return false;
    }
  }

  function exportProject() {
    const payload = {
      format: 'nl2geometry',
      version: window.GeoCore ? window.GeoCore.VERSION : '2.0.0',
      document: getDocument(),
      snapshot: takeSnapshot(),
      savedAt: Date.now()
    };
    downloadText(safeFilename(state.meta.name) + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast('项目已导出');
  }

  function importLegacyProject(data, commands) {
    if (!window.GeoDSL || typeof window.GeoDSL.compileLegacyCommands !== 'function') {
      return { ok: false, error: 'DSL 模块未加载，无法迁移旧项目' };
    }
    const before = takeSnapshot();
    const beforeMeta = JSON.parse(JSON.stringify(state.meta));
    // 先在空文档上完成迁移编译与检查，不触碰当前模型
    const emptyDoc = window.GeoCore
      ? window.GeoCore.toDocument(createTempProjectState(), {})
      : { objects: [], constraints: [] };
    let compiled;
    try {
      compiled = window.GeoDSL.compileLegacyCommands(commands, emptyDoc);
    } catch (err) {
      return {
        ok: false,
        error: '旧项目迁移失败：' + (err && err.message ? err.message : String(err))
      };
    }
    if (compiled.errors.length) {
      return {
        ok: false,
        error: '旧项目迁移失败：' +
          compiled.errors.map((item) => `${item.line}：${item.error}`).join('；')
      };
    }
    if (!compiled.actions.length) {
      return { ok: false, error: '旧项目没有可迁移的命令' };
    }
    let res = null;
    let validationError = '';
    try {
      clearObjects();
      state.settings = { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true };
      state.view = { cx: 0, cy: 0, scale: 70 };
      res = executeActions(compiled.actions, {
        label: '导入旧项目',
        atomic: true,
        recordHistory: false,
        allowRedefine: true,
        beforeSnapshot: before,
        fitOnFirst: false
      });
      if (!res.errors.length) {
        const issues = validateProjectSnapshotData(window.GeoCore.serializeState(state));
        if (issues.length) {
          validationError = '旧项目迁移结果校验失败：' + [...new Set(issues)].join('；');
        }
      }
    } catch (err) {
      validationError = '旧项目迁移失败：' + (err && err.message ? err.message : String(err));
    }
    if ((res && res.errors.length) || validationError) {
      try {
        if (before && window.GeoCore) window.GeoCore.restoreState(state, before);
        state.meta = beforeMeta;
        syncControls();
        syncViewInputs();
        renderQuickForm();
        renderGuideSession();
        validateGeometry();
        refresh();
      } catch (restoreErr) { /* ignore */ }
      return {
        ok: false,
        error: validationError || ('旧项目迁移执行失败：' + res.errors.map((item) => item.error).join('；'))
      };
    }
    state.meta = {
      name: data.name || '旧项目',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    guideSession = null;
    state.guidePick = null;
    syncControls();
    syncViewInputs();
    renderQuickForm();
    renderGuideSession();
    updateToolbar();
    initHistory();
    fitView(false);
    refresh();
    autosaveNow();
    toast('旧项目已迁移');
    return { ok: true, migrated: true, actions: compiled.actions.length };
  }

  /* 旧项目/旧快照里的定点可能没有坐标文本（exactX/exactY）。
   * 这类点已无法区分"手绘"与"构造自动补点"，统一按手绘点补回坐标文本，
   * 避免重新导入后失去保护；free 点本身已受保护，且拖动时会自动刷新坐标文本。 */
  /* 旧项目/旧快照没有 manual 标记：按当时唯一的线索推断并补写标记。
   * 有坐标文本（exactX/exactY）→ 用户手绘/显式给坐标；否则视为构造自动补出的定点。
   * 只补标记，不再回填坐标文本——回填会把历史自动点伪装成手绘点。 */
  function adoptLegacyPointOrigins() {
    for (const p of state.points.values()) {
      if (p.manual !== undefined) continue;
      if (p.type === 'free') p.manual = true;
      else if (p.type === 'fixed') p.manual = p.exactX !== undefined || p.exactY !== undefined;
      else p.manual = false;
    }
  }

  function loadProjectData(input) {
    let data = input;
    try {
      if (typeof input === 'string') data = JSON.parse(input);
    } catch (err) {
      return { ok: false, error: 'JSON 解析失败：' + err.message };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: '项目文件内容为空' };
    }
    const legacyCommands = Array.isArray(data.commands) ? data.commands
      : Array.isArray(data.legacyCommands) ? data.legacyCommands : null;
    const hasSnapshotField = data.snapshot !== undefined && data.snapshot !== null;
    const hasDocumentField = data.document !== undefined && data.document !== null;
    if (legacyCommands && !hasSnapshotField && !hasDocumentField && !Array.isArray(data.objects)) {
      return importLegacyProject(data, legacyCommands);
    }
    // 所有校验在纯函数与临时状态中完成；任一失败直接返回，不触碰当前模型/历史/元数据/UI
    const prepared = prepareProjectPayload(data);
    if (!prepared.ok) return { ok: false, error: prepared.error };
    const beforeSnapshot = takeSnapshot();
    const beforeMeta = JSON.parse(JSON.stringify(state.meta));
    try {
      window.GeoCore.restoreState(state, prepared.snapshot);
      if (toolboxSession) dropToolboxSession(false);
      touchProjectUpdatedAt();
      adoptLegacyPointOrigins();
      if (practiceState) exitPractice(true);
      if (prepared.docView) state.view = Object.assign({ cx: 0, cy: 0, scale: 70 }, prepared.docView);
      guideSession = null;
      state.guidePick = null;
      if (prepared.metadata && prepared.metadata.name) state.meta.name = prepared.metadata.name;
      syncControls();
      syncViewInputs();
      renderQuickForm();
      renderGuideSession();
      validateGeometry();
      refresh();
      initHistory();
      fitView(false);
      resetFunctionSession();
      scheduleAutosave();
      render();
      toast('项目已打开');
      return { ok: true };
    } catch (err) {
      try {
        window.GeoCore.restoreState(state, beforeSnapshot);
        state.meta = beforeMeta;
        syncControls();
        syncViewInputs();
        renderQuickForm();
        renderGuideSession();
        validateGeometry();
        refresh();
      } catch (restoreErr) { /* ignore */ }
      return {
        ok: false,
        error: '项目载入失败：' + (err && err.message ? err.message : String(err))
      };
    }
  }

  function newProject() {
    if (practiceState) exitPractice(true);
    clearObjects();
    guideSession = null;
    state.meta = { name: '未命名项目', createdAt: Date.now(), updatedAt: Date.now() };
    state.view = { cx: 0, cy: 0, scale: 70 };
    syncControls();
    syncViewInputs();
    renderQuickForm();
    renderGuideSession();
    validateGeometry();
    refresh();
    fitView(false);
    initHistory();
    autosaveNow();
    toast('已新建项目');
  }

  function generatePython() {
    if (!window.GeoPython) return '# 代码生成模块未加载';
    return window.GeoPython.generate(getDocument(), { positions: getPositionsPlain() });
  }

  function renderCode() {
    if (!els.codeView) return;
    try {
      const code = generatePython();
      els.codeView.textContent = code;
      if (els.codeStatus) {
        els.codeStatus.textContent = `${code.split('\n').length} 行 · 独立 Matplotlib 程序`;
      }
    } catch (err) {
      els.codeView.textContent = '# 代码生成失败：' + (err.message || err);
      if (els.codeStatus) els.codeStatus.textContent = '生成失败';
    }
  }

  function copyCode() {
    const text = els.codeView ? els.codeView.textContent : '';
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('代码已复制')).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('代码已复制'); } catch (err) { toast('复制失败，请手动选择'); }
    ta.remove();
  }

  function downloadPython() {
    downloadText(safeFilename(state.meta.name) + '.py', generatePython(), 'text/x-python;charset=utf-8');
    toast('Python 文件已导出');
  }

  function exportSvgMarkup() {
    if (!els.stage || !W || !H) return '';
    const selection = state.selection;
    const createPointer = state.create.pointer;
    const snapHint = state.snapHint;
    const replay = state.replay;
    state.selection = null;
    state.create.pointer = null;
    state.snapHint = null;
    state.replay = null;
    render();
    const markup = els.stage.outerHTML.replace('<svg ', `<svg viewBox="0 0 ${W} ${H}" `);
    state.selection = selection;
    state.create.pointer = createPointer;
    state.snapHint = snapHint;
    state.replay = replay;
    render();
    return markup;
  }

  function handoutOptions() {
    return {
      template: els.handoutTemplate ? els.handoutTemplate.value : 'standard',
      includeFigure: els.handoutFigure ? els.handoutFigure.checked : true,
      includeConditions: els.handoutConditions ? els.handoutConditions.checked : true,
      includePython: els.handoutPython ? els.handoutPython.checked : true,
      printFriendly: els.handoutPrint ? els.handoutPrint.checked : true
    };
  }

  function buildHandoutHtml(options) {
    if (!window.GeoHandout) return '';
    const opts = Object.assign({
      template: 'standard',
      includeFigure: true,
      includeConditions: true,
      includePython: true,
      printFriendly: true
    }, options || {});
    return window.GeoHandout.build(getDocument(), {
      title: state.meta.name,
      snapshot: opts.includeFigure && window.GeoSolver ? takeSnapshot() : null,
      svg: opts.includeFigure && !window.GeoSolver ? exportSvgMarkup() : '',
      python: opts.includePython ? generatePython() : '',
      template: opts.template,
      includeFigure: opts.includeFigure,
      includeConditions: opts.includeConditions,
      includePython: opts.includePython,
      printFriendly: opts.printFriendly
    });
  }

  function openHandoutDialog() {
    if (!els.handoutDialog) return;
    els.handoutDialog.hidden = false;
    if (els.handoutMsg) els.handoutMsg.innerHTML = '';
    if (els.handoutTemplate) els.handoutTemplate.focus();
  }

  function closeHandoutDialog() {
    if (els.handoutDialog) els.handoutDialog.hidden = true;
  }

  function downloadHandout(options) {
    const html = buildHandoutHtml(options || handoutOptions());
    if (!html) {
      if (els.handoutMsg) els.handoutMsg.innerHTML = '<div class="err">讲义生成模块未加载。</div>';
      else toast('讲义生成模块未加载');
      return;
    }
    downloadText(safeFilename(state.meta.name) + '-讲义.html', html, 'text/html;charset=utf-8');
    closeHandoutDialog();
    toast('讲义已导出');
  }

  function getRecommendations() {
    if (!window.GeoIntel) return [];
    return window.GeoIntel.recommend(getDocument(), getPositionsPlain());
  }

  function renderRecommendations() {
    if (!els.recommendPanel) return;
    recommendCache = getRecommendations();
    syncRecommendIndicators();
    if (!recommendCache.length) {
      els.recommendPanel.innerHTML = '<p class="inspector-empty">当前还没有可执行的推荐。先创建一个点或一条线段吧。</p>';
      return;
    }
    let html = '';
    recommendCache.forEach((rec, index) => {
      html += `<div class="rec-card" data-rec-index="${index}">` +
        '<div class="rec-main">' +
        `<div class="rec-title">${escapeHtml(rec.title)}</div>` +
        `<div class="rec-reason">${escapeHtml(rec.reason || '')}</div>` +
        `<div class="rec-meta"><span class="rec-group">${escapeHtml(rec.group || '推荐')}</span>` +
        `<span class="rec-priority">优先级 ${rec.priority}</span></div>` +
        '</div>' +
        `<button class="btn primary rec-run" type="button" data-run-rec="${index}">执行</button>` +
        '</div>';
    });
    const issues = window.GeoIntel ? window.GeoIntel.diagnostics(getDocument(), getPositionsPlain()) : [];
    const warn = issues.filter((x) => x.level !== 'info').slice(0, 2);
    if (warn.length) {
      html += '<p class="inspector-note">' + warn.map((x) => escapeHtml(x.message)).join('；') + '</p>';
    }
    els.recommendPanel.innerHTML = html;
  }

  function syncRecommendIndicators() {
    const count = recommendCache.length;
    if (els.recommendBadge) els.recommendBadge.textContent = count ? String(count) : '';
    if (els.guideRecommendHint) {
      els.guideRecommendHint.textContent = count
        ? `当前模型有 ${count} 条推荐：${recommendCache[0].title}`
        : '当前模型还没有可执行的推荐';
    }
  }

  function renderInspector() {
    if (!els.inspectorDetails) return;
    const sel = state.selection;
    if (!sel) {
      const stats = window.GeoCore ? window.GeoCore.docStats(getDocument()) : { points: 0, shapes: 0, constraints: 0 };
      els.inspectorDetails.innerHTML =
        `<p class="inspector-empty">点 ${stats.points} 个 · 线形 ${stats.shapes} 个 · 条件 ${stats.constraints} 条<br>` +
        '选中画布或对象列表中的对象，可查看坐标、长度、依赖和条件。</p>';
      return;
    }
    const pos = computePositions();
    const rows = [];
    let title = '';
    let note = '';
    if (sel.kind === 'point') {
      const p = state.points.get(sel.name);
      if (!p) return;
      const v = pos.get(sel.name);
      const refs = pointRefs(p);
      const deps = refs.filter((n) => state.points.has(n));
      const conds = state.conditions.filter((c) => conditionRefs(c).includes(sel.name));
      const shapes = state.shapes.filter((s) => shapeRefs(s).includes(sel.name));
      title = `点 ${p.name} · ${POINT_TYPE[p.type] || p.type}`;
      rows.push(['名称', p.name]);
      rows.push(['类型', POINT_TYPE[p.type] || p.type]);
      rows.push(['坐标', v ? `(${p.exactX || fmtCoord(v.x)}, ${p.exactY || fmtCoord(v.y)})` : '无法确定']);
      if (v && (p.exactX || p.exactY)) rows.push(['近似', `(${fmt(v.x, 4)}, ${fmt(v.y, 4)})`]);
      rows.push(['可拖动', isDraggablePoint(p) ? '是' : '否']);
      rows.push(['依赖点', deps.length ? deps.join('、') : '无']);
      rows.push(['被引用', shapes.length ? shapes.map((s) => shapeShortLabel(s)).join('、') : '无']);
      rows.push(['相关条件', conds.length ? conds.map((c) => conditionLabel(c)).join('；') : '无']);
      note = isDraggablePoint(p)
        ? '拖动这个点会实时更新所有依赖它的图形。'
        : '这是派生点，由构造关系自动计算，不能直接拖动。';
    } else {
      const s = state.shapes.find((x) => x.id === sel.id);
      if (!s) return;
      title = shapeShortLabel(s);
      rows.push(['名称', shapeTitle(s)]);
      rows.push(['类型', shapeBadge(s).text]);
      if (s.type === 'segment') {
        const A = pos.get(s.a);
        const B = pos.get(s.b);
        rows.push(['起点', s.a]);
        rows.push(['终点', s.b]);
        if (A && B) {
          const info = exactLengthInfo(A, B);
          rows.push(['长度', info.irrational ? info.exact : fmt(window.GeoCore.dist(A, B), 3)]);
          rows.push(['小数', fmt(window.GeoCore.dist(A, B), 4)]);
          const mid = window.GeoCore.midpoint(A, B);
          rows.push(['中点', `(${fmtCoord(mid.x)}, ${fmtCoord(mid.y)})`]);
        }
      } else if (s.type === 'circle') {
        rows.push(['圆心', s.center]);
        rows.push(['半径', s.exactR || fmt(s.r, 3)]);
        rows.push(['周长', fmt(2 * Math.PI * s.r, 3)]);
        rows.push(['面积', fmt(Math.PI * s.r * s.r, 3)]);
      } else if (s.type === 'polygon') {
        rows.push(['顶点', s.pts.join('、')]);
        const pts = s.pts.map((n) => pos.get(n));
        if (pts.every(Boolean)) {
          rows.push(['周长', fmt(polygonPerimeterArea(pts).perimeter, 3)]);
          rows.push(['面积', fmt(polygonPerimeterArea(pts).area, 3)]);
        }
      } else {
        rows.push(['起点', s.a]);
        rows.push(['终点', s.b]);
      }
      const refs = shapeRefs(s);
      const conds = state.conditions.filter((c) => {
        if (c.kind === 'shape' && c.polyId === s.id) return true;
        const list = conditionRefs(c);
        return list.length > 0 && list.every((n) => refs.includes(n));
      });
      rows.push(['相关条件', conds.length ? conds.map((c) => conditionLabel(c)).join('；') : '无']);
      note = shapeIsDynamic(s) ? '包含可拖动点，拖动后图形会实时变化。' : '所有顶点都由构造或条件确定。';
    }
    els.inspectorDetails.innerHTML =
      `<div class="inspector-row"><b>${escapeHtml(title)}</b></div>` +
      rows.map(([k, v]) => `<div class="inspector-row"><span>${escapeHtml(k)}</span><b>${escapeHtml(v)}</b></div>`).join('') +
      (note ? `<p class="inspector-note">${escapeHtml(note)}</p>` : '');
  }

  /* ---------------- 可视化构造工具箱 ---------------- */

  function toolboxTool() {
    return toolboxSession && window.GeoToolbox ? window.GeoToolbox.getTool(toolboxSession.toolId) : null;
  }

  function toolboxSchemaErrors(actions) {
    if (!window.GeoActionSchema || typeof window.GeoActionSchema.validateBatch !== 'function') return '';
    try {
      const batch = window.GeoActionSchema.validateBatch(actions, actionSchemaContext());
      if (!batch.ok) return batch.errors.map((e) => e.error).join('；');
    } catch (err) {
      return '预验证失败：' + (err && err.message ? err.message : String(err));
    }
    return '';
  }

  function toolboxModelToken() {
    try {
      return JSON.stringify({
        points: [...state.points.values()],
        shapes: state.shapes,
        conditions: state.conditions
      });
    } catch (err) {
      return '';
    }
  }

  function toolboxCurrentAuthBinding(actions, token) {
    if (!window.GeoToolbox || typeof window.GeoToolbox.createPreviewBinding !== 'function') return null;
    return window.GeoToolbox.createPreviewBinding({
      sessionId: toolboxSessionId,
      toolId: toolboxSession ? toolboxSession.toolId : '',
      values: toolboxSession ? toolboxSession.values : null,
      modelToken: token,
      actions,
      epoch: toolboxAuthEpoch
    });
  }

  function toolboxAuthMatches(binding, actions, token) {
    if (!binding || !toolboxSession || !window.GeoToolbox ||
      typeof window.GeoToolbox.samePreviewBinding !== 'function') return false;
    const current = toolboxCurrentAuthBinding(actions, token);
    return window.GeoToolbox.samePreviewBinding(binding, current);
  }

  /* 使所有工具箱授权立即失效：
   * - 版本号单调递增（参数改回原值也不会让旧授权复活）；
   * - 移除旧授权条 DOM；
   * - 改写授权默认保留失效记录，其回调内部仍会校验绑定并拒绝执行，便于直接触发时也安全；
   *   purge=true（会话结束/切换工具）时连同记录一并清理。 */
  function invalidateToolboxAuth(options) {
    const purge = !!(options && options.purge);
    toolboxAuthEpoch += 1;
    toolboxAuthIds.forEach((id) => {
      document.querySelectorAll(`.redefine-confirm[data-redefine-id="${id}"]`).forEach((el) => el.remove());
      if (purge) pendingRedefines.delete(id);
    });
    toolboxParamAuthIds.forEach((id) => {
      document.querySelectorAll(`.param-confirm[data-param-id="${id}"]`).forEach((el) => el.remove());
      pendingParamAuths.delete(id);
    });
    toolboxParamAuthIds.clear();
    if (purge) toolboxAuthIds.clear();
  }

  /* 工具箱隔离预演：使用与正式执行相同的 ActionEngine / Phase 规则试跑候选 Action，
   * 再用同一个 GeoValidator 检查是否引入新的几何退化或冲突。
   * 无论成功、失败还是异常，都在 finally 中完整恢复模型、UI 选择与临时交互状态。 */
  function toolboxPreviewTrial(actions) {
    toolboxTrialCount += 1;
    const classify = window.GeoToolbox && window.GeoToolbox.classifyPrecheck;
    const classifyFailure = window.GeoToolbox && typeof window.GeoToolbox.classifyFailure === 'function'
      ? window.GeoToolbox.classifyFailure
      : null;
    if (typeof classify !== 'function') {
      return { ok: false, status: 'blocked', category: 'unsupported',
        message: '该操作暂不支持预检查，无法确认执行', issues: [], warnings: [] };
    }
    const failurePrecheck = (input) => {
      if (typeof classifyFailure === 'function') return classifyFailure(input);
      const data = input || {};
      const text = data.message || '预演失败，无法确认执行';
      return { ok: false, status: 'blocked', category: data.category || 'error', message: text, issues: [], warnings: [] };
    };
    const core = window.GeoCore;
    const validator = window.GeoValidator;
    if (!core || typeof core.serializeState !== 'function' || typeof core.restoreState !== 'function' ||
      typeof core.toDocument !== 'function') {
      return classify({ unsupported: true, unsupportedReason: '几何核心缺少快照能力', warnings: [] });
    }
    if (!validator || typeof validator.validateDocument !== 'function') {
      return classify({ unsupported: true, unsupportedReason: '几何验证器未加载', warnings: [] });
    }
    const beforeSnapshot = takeSnapshot();
    if (!beforeSnapshot) {
      return failurePrecheck({ source: 'snapshot', message: '无法保存当前模型快照' });
    }
    const uiBefore = {
      selection: state.selection,
      hoverVertex: state.hoverVertex,
      snapHint: state.snapHint,
      create: state.create ? JSON.parse(JSON.stringify(state.create)) : null,
      nlActive: state.nlActive ? JSON.parse(JSON.stringify(state.nlActive)) : null
    };
    let baseline = null;
    let outcome = null;
    let validation = null;
    let failure = null;
    let phase = 'baseline';
    try {
      baseline = validator.validateDocument(core.toDocument(state, Object.assign({}, state.meta)));
      phase = 'execute';
      outcome = executeActions(actions, {
        label: '工具箱预演',
        atomic: true,
        allowRedefine: true,
        fitOnFirst: false,
        sandbox: true
      });
      if (!(outcome.errors || []).length) {
        phase = 'validate';
        validation = validator.validateDocument(core.toDocument(state, Object.assign({}, state.meta)));
      }
    } catch (err) {
      failure = {
        error: err,
        detail: err && err.message ? err.message : String(err),
        phase
      };
    } finally {
      core.restoreState(state, beforeSnapshot);
      state.selection = uiBefore.selection;
      state.hoverVertex = uiBefore.hoverVertex;
      state.snapHint = uiBefore.snapHint;
      if (uiBefore.create) state.create = uiBefore.create;
      state.nlActive = uiBefore.nlActive;
    }
    if (failure) {
      return failurePrecheck({
        source: failure.phase,
        error: failure.error,
        message: '预演运行异常（' + failure.detail + '）'
      });
    }
    if (!baseline || typeof baseline !== 'object') {
      return failurePrecheck({ source: 'baseline-validation', message: '无法计算构造前的基线验证结果' });
    }
    if ((outcome.errors || []).length) {
      return classify({ executionErrors: outcome.errors, warnings: [] });
    }
    if (!validation) {
      return failurePrecheck({ source: 'result-validation', message: '预演未产生可验证的结果' });
    }
    const diff = typeof window.GeoToolbox.introducedValidationIssues === 'function'
      ? window.GeoToolbox.introducedValidationIssues(baseline, validation)
      : null;
    if (!diff) {
      return failurePrecheck({ source: 'diff', message: '缺少验证差异判定' });
    }
    const precheck = classify({ introducedErrors: diff.errors, warnings: diff.warnings });
    precheck.resultStatus = validation.status || null;
    precheck.changed = !!outcome.changed;
    return precheck;
  }

  /* 对外诊断数据的深拷贝工具：返回值与内部缓存完全隔离，外部修改不得影响内部状态。 */
  function cloneToolboxDiagnostic(value) {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); } catch (err) { return null; }
  }

  /* 结构化失败分类：优先使用错误对象的 category/status/code 与异常类型，不按文案猜测；
   * 无法可靠分类时归入 error，保留原始错误信息。 */
  function toolboxClassifyFailure(input) {
    if (window.GeoToolbox && typeof window.GeoToolbox.classifyFailure === 'function') {
      return window.GeoToolbox.classifyFailure(input);
    }
    const data = input || {};
    const text = data.message || '预演失败，无法确认执行';
    return { ok: false, status: 'blocked', category: data.category || 'error', message: text, issues: [], warnings: [] };
  }

  /* 预演/构建异常的稳定失败结果：保存明确错误并禁用确认，后续普通渲染不得覆盖。 */
  function toolboxFailureCandidate(message, options) {
    const data = options || {};
    const precheck = toolboxClassifyFailure({
      category: data.category,
      source: data.source,
      error: data.error,
      message: message || data.message || '预演失败，无法确认执行'
    });
    return {
      ok: false,
      error: precheck.message || message || '预演失败，无法确认执行',
      actions: [],
      preview: [],
      precheck,
      failed: true
    };
  }

  /* 构建候选 Action 并执行一次沙箱预演，保存完整预览结果。
   * 这是唯一允许触发候选构建与沙箱预演的入口；普通渲染只读取已保存结果。 */
  function buildToolboxCandidate() {
    toolboxBuildCount += 1;
    if (!toolboxSession || !window.GeoToolbox) {
      return { ok: false, error: '当前没有工具箱会话', actions: [], preview: [], token: null, precheck: null };
    }
    const token = toolboxModelToken();
    const meta = {
      sessionId: toolboxSessionId,
      toolId: toolboxSession.toolId,
      valuesKey: typeof window.GeoToolbox.valuesSnapshot === 'function'
        ? window.GeoToolbox.valuesSnapshot(toolboxSession.values) : '',
      version: ++toolboxPreviewSeq
    };
    let result;
    try {
      result = window.GeoToolbox.build(toolboxSession.toolId, toolboxSession.values, getDocument());
      if (!result || typeof result !== 'object') {
        result = toolboxFailureCandidate('候选构建未返回结果', { source: 'build' });
      } else if (result.ok) {
        const schemaError = toolboxSchemaErrors(result.actions);
        if (schemaError) {
          const precheck = toolboxClassifyFailure({
            category: 'construction-failure',
            source: 'schema-validation',
            message: schemaError
          });
          result = {
            ok: false,
            error: precheck.message || schemaError,
            actions: result.actions,
            preview: result.preview || [],
            precheck
          };
        }
      } else {
        const buildError = result.error || '当前选择无法生成构造';
        const precheck = toolboxClassifyFailure({
          category: 'construction-failure',
          source: 'build-validation',
          message: buildError
        });
        result = Object.assign({}, result, {
          error: precheck.message || buildError,
          precheck
        });
      }
      if (result && result.ok) {
        // 预检使用独立深拷贝快照；执行前再校验缓存 Action 与该快照完全一致，防止执行前缓存被替换
        const actionKey = JSON.stringify(result.actions || []);
        const trialActions = JSON.parse(actionKey);
        const precheck = toolboxPreviewTrial(trialActions);
        result = Object.assign({}, result, {
          ok: !!precheck.ok,
          error: precheck.ok ? '' : (precheck.message || '预检查未通过，无法确认执行'),
          precheck,
          precheckActionKey: actionKey
        });
      }
    } catch (err) {
      const detail = err && err.message ? err.message : String(err);
      result = toolboxFailureCandidate(detail, { source: 'build', error: err });
    }
    return Object.assign({}, result, meta, { token });
  }

  /* 预览缓存是唯一预览来源：每次重建都产生新版本并使旧授权立即失效。 */
  function rebuildToolboxBuilt() {
    if (!toolboxSession || !window.GeoToolbox) {
      toolboxBuilt = null;
      toolboxPreviewToken = null;
      return null;
    }
    invalidateToolboxAuth();
    const candidate = buildToolboxCandidate();
    toolboxBuilt = candidate;
    toolboxPreviewToken = candidate && candidate.ok ? candidate.token : null;
    return candidate;
  }

  /* 确认前对已保存预览的轻量一致性校验（不重建、不预演）：
   * 模型令牌、会话、工具、参数快照、预览版本必须与当前状态完全一致。 */
  function toolboxPreviewMatchesCurrent(built, token) {
    if (!built || !built.ok || !toolboxSession || !window.GeoToolbox) return false;
    if (built.token !== token || toolboxPreviewToken !== token) return false;
    if (built.sessionId !== toolboxSessionId) return false;
    if (built.toolId !== toolboxSession.toolId) return false;
    if (built.version !== toolboxPreviewSeq) return false;
    const valuesKey = typeof window.GeoToolbox.valuesSnapshot === 'function'
      ? window.GeoToolbox.valuesSnapshot(toolboxSession.values) : '';
    return built.valuesKey === valuesKey;
  }

  /* 独立防篡改校验（不依赖对外深拷贝）：缓存 Action 必须与预检时的快照完全一致。 */
  function toolboxPreviewActionsConsistent(built) {
    if (!built || !built.ok || !Array.isArray(built.actions)) return false;
    if (typeof built.precheckActionKey !== 'string') return false;
    try {
      return JSON.stringify(built.actions) === built.precheckActionKey;
    } catch (err) {
      return false;
    }
  }

  /* 执行用 Action 从预检快照解析而来，保证实际执行与预检试跑的是同一份数据。 */
  function toolboxPreviewExecutionActions(built) {
    if (!toolboxPreviewActionsConsistent(built)) return null;
    try {
      const parsed = JSON.parse(built.precheckActionKey);
      return Array.isArray(parsed) ? parsed : null;
    } catch (err) {
      return null;
    }
  }

  function toolboxPromptInfo() {
    const tool = toolboxTool();
    if (!tool) return null;
    const doc = getDocument();
    const shortage = window.GeoToolbox.objectShortage(tool.id, doc);
    const pending = window.GeoToolbox.pendingStep(tool.id, toolboxSession.values);
    if (shortage) return { text: shortage, warn: true };
    if (pending) return { text: pending.prompt || `请选择${pending.label}`, warn: false };
    if (toolboxBuilt && !toolboxBuilt.ok) return { text: toolboxBuilt.error || '当前选择无法生成构造', warn: true };
    return { text: '对象与参数已齐全，请核对下方预览后点击“确认执行”。', warn: false };
  }

  function toolboxStepValueText(step, value) {
    const raw = String(value == null ? '' : value).trim();
    if (step.kind === 'point') return `点 ${raw.toUpperCase()}`;
    if (step.kind === 'line') return `线 ${raw.toUpperCase()}`;
    return raw;
  }

  function toolboxPreviewMarkup(built, pending) {
    if (!built) return '';
    const pc = built.precheck;
    if (built.ok) {
      const items = (built.preview || []).map((line) => `<div class="toolbox-preview-item">• ${escapeHtml(line)}</div>`).join('');
      let warn = '';
      if (pc && pc.status === 'warning' && pc.warnings && pc.warnings.length) {
        warn = '<div class="toolbox-precheck-warn" id="toolboxPrecheckWarn">预演提示（不阻止执行）：' +
          `${escapeHtml(pc.warnings.map((item) => item.message).join('；'))}</div>`;
      }
      return '<div class="toolbox-preview-title">构造预览（将执行 ' + built.actions.length + ' 个标准 Action）</div>' + items + warn;
    }
    if (pending) return '';
    const attr = pc && pc.category ? ` data-precheck="${escapeHtml(pc.category)}"` : '';
    return `<div class="toolbox-error" id="toolboxError"${attr}>${escapeHtml(built.error || '当前选择无法生成构造')}</div>`;
  }

  function toolboxStepsHtml(tool, session, pending) {
    let html = '<div class="toolbox-steps">';
    for (const step of tool.steps) {
      const raw = session.values[step.key];
      const filled = raw !== undefined && raw !== null && String(raw).trim() !== '';
      const active = pending && pending.key === step.key;
      html += `<div class="toolbox-step${filled ? ' done' : ''}${active ? ' active' : ''}" data-toolbox-step="${escapeHtml(step.key)}">` +
        `<span class="toolbox-step-label">${escapeHtml(step.label)}</span>`;
      if (step.kind === 'number') {
        html += `<input type="text" inputmode="decimal" data-toolbox-key="${escapeHtml(step.key)}" ` +
          `value="${escapeHtml(filled ? String(raw) : '')}" placeholder="${escapeHtml(step.placeholder || '')}" spellcheck="false" autocomplete="off">`;
      } else if (filled) {
        html += `<button type="button" class="toolbox-value" data-toolbox-clear="${escapeHtml(step.key)}" title="点击清除并重新选择">` +
          `${escapeHtml(toolboxStepValueText(step, raw))}</button>`;
      } else {
        html += '<span class="toolbox-step-empty">未选择</span>';
      }
      html += '</div>';
    }
    return html + '</div>';
  }

  function renderToolbox() {
    if (!els.toolboxCats || !els.toolboxPanel) return;
    if (!window.GeoToolbox) {
      els.toolboxCats.innerHTML = '<p class="inspector-empty">工具箱模块未加载。</p>';
      els.toolboxPanel.classList.add('hidden');
      els.toolboxPanel.innerHTML = '';
      return;
    }
    // 整块面板重绘会清空 #toolboxMsg，旧授权条对应的授权必须随之失效
    if (toolboxSession) invalidateToolboxAuth();
    let catsHtml = '';
    for (const category of window.GeoToolbox.CATEGORIES) {
      const tools = window.GeoToolbox.toolsByCategory(category.id);
      if (!tools.length) continue;
      catsHtml += `<div class="toolbox-cat" data-toolbox-cat="${escapeHtml(category.id)}">` +
        `<div class="toolbox-cat-title">${escapeHtml(category.title)}</div><div class="toolbox-tools">` +
        tools.map((tool) => {
          const active = toolboxSession && toolboxSession.toolId === tool.id ? ' active' : '';
          return `<button type="button" class="toolbox-tool${active}" data-toolbox-tool="${escapeHtml(tool.id)}" ` +
            `title="${escapeHtml(tool.description)}">${escapeHtml(tool.title)}</button>`;
        }).join('') + '</div></div>';
    }
    els.toolboxCats.innerHTML = catsHtml;
    if (els.toolboxHint) els.toolboxHint.classList.toggle('hidden', !!toolboxSession);
    if (!toolboxSession) {
      els.toolboxPanel.classList.add('hidden');
      els.toolboxPanel.innerHTML = '';
      return;
    }
    const tool = toolboxTool();
    if (!tool) {
      toolboxSession = null;
      els.toolboxPanel.classList.add('hidden');
      els.toolboxPanel.innerHTML = '';
      return;
    }
    const built = toolboxBuilt;
    const pending = window.GeoToolbox.pendingStep(tool.id, toolboxSession.values);
    const prompt = toolboxPromptInfo();
    const doc = getDocument();
    const name = tool.newPoint ? window.GeoToolbox.suggestName(doc) : '';
    let html = '<div class="toolbox-head"><b>' + escapeHtml(tool.title) + '</b>' +
      '<span class="toolbox-progress">' + (pending ? '待选择：' + escapeHtml(pending.label) : '已就绪') + '</span></div>';
    html += '<p class="toolbox-desc">' + escapeHtml(tool.description) + '</p>';
    if (prompt) html += `<div class="toolbox-prompt${prompt.warn ? ' warn' : ''}" id="toolboxPrompt">${escapeHtml(prompt.text)}</div>`;
    if (toolboxNotice) html += `<div class="toolbox-notice" id="toolboxNotice">${escapeHtml(toolboxNotice)}</div>`;
    html += toolboxStepsHtml(tool, toolboxSession, pending);
    if (tool.newPoint) html += `<div class="toolbox-note">新点将自动命名为：<b>${escapeHtml(name || '—')}</b></div>`;
    html += '<div id="toolboxPreviewWrap">' + toolboxPreviewMarkup(built, pending) + '</div>';
    html += '<div class="toolbox-actions">' +
      `<button type="button" class="btn primary mini" data-toolbox-action="confirm"${built && built.ok ? '' : ' disabled'}>确认执行</button>` +
      '<button type="button" class="btn mini" data-toolbox-action="cancel">取消</button>' +
      '</div>';
    html += '<div id="toolboxMsg" class="msg toolbox-msg" aria-live="polite"></div>';
    els.toolboxPanel.innerHTML = html;
    els.toolboxPanel.classList.remove('hidden');
  }

  function refreshToolboxDynamic() {
    if (!toolboxSession || !els.toolboxPanel) return;
    const tool = toolboxTool();
    if (!tool) return;
    const built = toolboxBuilt;
    const pending = window.GeoToolbox.pendingStep(tool.id, toolboxSession.values);
    const prompt = toolboxPromptInfo();
    const promptEl = document.getElementById('toolboxPrompt');
    if (promptEl && prompt) {
      promptEl.textContent = prompt.text;
      promptEl.classList.toggle('warn', !!prompt.warn);
    }
    const wrap = document.getElementById('toolboxPreviewWrap');
    if (wrap) wrap.innerHTML = toolboxPreviewMarkup(built, pending);
    const confirmBtn = els.toolboxPanel.querySelector('[data-toolbox-action="confirm"]');
    if (confirmBtn) confirmBtn.disabled = !(built && built.ok);
    const progressEl = els.toolboxPanel.querySelector('.toolbox-progress');
    if (progressEl) progressEl.textContent = pending ? '待选择：' + pending.label : '已就绪';
    els.toolboxPanel.querySelectorAll('.toolbox-step').forEach((row) => {
      const key = row.dataset.toolboxStep;
      const raw = toolboxSession.values[key];
      const filled = raw !== undefined && raw !== null && String(raw).trim() !== '';
      row.classList.toggle('done', filled);
      row.classList.toggle('active', !!pending && pending.key === key);
    });
  }

  function dropToolboxSession(refreshCanvas) {
    invalidateToolboxAuth({ purge: true });
    toolboxSessionId = 0;
    const hadSession = !!toolboxSession;
    const cleared = window.GeoToolbox && typeof window.GeoToolbox.clearedSessionState === 'function'
      ? window.GeoToolbox.clearedSessionState()
      : { session: null, built: null, notice: '', previewToken: null };
    toolboxSession = cleared.session;
    toolboxBuilt = cleared.built;
    toolboxNotice = cleared.notice;
    toolboxPreviewToken = cleared.previewToken;
    if (els.stage) {
      // 先同步移除画布 overlay，避免任何调用路径留下旧高亮
      els.stage.querySelectorAll('.toolbox-preview-layer').forEach((node) => node.remove());
      if (!state.create.mode && !state.guidePick) els.stage.style.cursor = 'grab';
    }
    if (els.toolboxPanel) renderToolbox();
    if (hadSession && refreshCanvas !== false && els.stage) render();
    return hadSession;
  }

  function cancelToolboxSession(reason) {
    if (!toolboxSession) return;
    dropToolboxSession(false);
    render();
    if (reason) toast(reason);
  }

  function startToolboxTool(toolId) {
    if (!window.GeoToolbox) return;
    const tool = window.GeoToolbox.getTool(toolId);
    if (!tool) return;
    if (toolboxSession && toolboxSession.toolId === toolId) {
      cancelToolboxSession('已取消工具箱工具');
      return;
    }
    invalidateToolboxAuth({ purge: true });
    if (state.create.mode) cancelCreateMode();
    if (guideSession) {
      guideSession = null;
      state.guidePick = null;
      renderGuideSession();
    }
    state.guidePick = null;
    toolboxSession = window.GeoToolbox.createSession(toolId, getDocument());
    toolboxSessionId = ++toolboxSessionSeq;
    toolboxBuilt = null;
    toolboxNotice = '';
    toolboxPreviewToken = null;
    state.selection = null;
    state.hoverVertex = null;
    els.stage.style.cursor = 'crosshair';
    rebuildToolboxBuilt();
    renderToolbox();
    render();
    toast(`工具箱：${tool.title}`);
  }

  function setToolboxValue(key, value, fromInput) {
    if (!toolboxSession) return;
    const previous = toolboxSession.values[key];
    const changed = String(previous == null ? '' : previous) !== String(value == null ? '' : value);
    toolboxSession.values[key] = value;
    if (changed) {
      // 参数变化是一次有效交互：失效旧授权并重建预览一次；未变化不重复构建
      invalidateToolboxAuth();
      rebuildToolboxBuilt();
    }
    if (fromInput) {
      toolboxNotice = '';
      const notice = document.getElementById('toolboxNotice');
      if (notice) notice.remove();
    }
    refreshToolboxDynamic();
    render();
  }

  function clearToolboxValue(key) {
    if (!toolboxSession) return;
    toolboxSession.values[key] = '';
    toolboxNotice = '';
    invalidateToolboxAuth();
    rebuildToolboxBuilt();
    renderToolbox();
    render();
  }

  function toolboxPointHits(sx, sy, pos) {
    const hits = [];
    for (const name of state.points.keys()) {
      if (!replayPointVisible(name)) continue;
      const v = pos.get(name);
      if (!v) continue;
      const sc = screen(v);
      const d = Math.hypot(sx - sc.x, sy - sc.y);
      if (d <= 14) hits.push({ name, d });
    }
    hits.sort((x, y) => x.d - y.d);
    return hits;
  }

  function toolboxEdgeHits(sx, sy, pos) {
    const raw = buildEdges(pos)
      .filter((edge) => replayShapeVisible(edge.shape))
      .map((edge) => ({
        a: edge.a,
        b: edge.b,
        d: distToSegment(sx, sy, edge.x1, edge.y1, edge.x2, edge.y2)
      }))
      .filter((edge) => edge.d <= 9);
    // 同一无向端点对（AB/BA、多边形边与显式线段）只保留一个候选；不同几何的候选保留用于歧义判断
    if (window.GeoToolbox && typeof window.GeoToolbox.dedupeLineHits === 'function') {
      return window.GeoToolbox.dedupeLineHits(raw);
    }
    return raw.sort((x, y) => x.d - y.d);
  }

  function handleToolboxCanvasClick(sx, sy, pos) {
    if (!toolboxSession || !window.GeoToolbox) return false;
    const tool = toolboxTool();
    if (!tool) return false;
    if (tool.id === 'point') {
      const hit = findNearestPoint(sx, sy, pos);
      if (hit) {
        toolboxNotice = `这里已有点 ${hit.name}，请在空白处点击放置新点。`;
        renderToolbox();
        render();
        return true;
      }
      const m = createMathPoint(sx, sy);
      toolboxSession.values.x = fmt(m.x, 4);
      toolboxSession.values.y = fmt(m.y, 4);
      toolboxNotice = '';
      invalidateToolboxAuth();
      rebuildToolboxBuilt();
      renderToolbox();
      render();
      return true;
    }
    const doc = getDocument();
    const shortage = window.GeoToolbox.objectShortage(tool.id, doc);
    if (shortage) {
      toolboxNotice = shortage;
      renderToolbox();
      render();
      return true;
    }
    const pending = window.GeoToolbox.pendingStep(tool.id, toolboxSession.values);
    if (!pending) {
      toolboxNotice = '对象已经选齐，请点击“确认执行”提交，或点击“取消”。';
      renderToolbox();
      render();
      return true;
    }
    if (pending.kind === 'number') {
      toolboxNotice = `请先在工具箱中填写「${pending.label}」，或点击已选对象重新选择。`;
      renderToolbox();
      const input = els.toolboxPanel && els.toolboxPanel.querySelector(`[data-toolbox-key="${pending.key}"]`);
      if (input) input.focus();
      return true;
    }
    if (pending.kind === 'point') {
      const hits = toolboxPointHits(sx, sy, pos);
      if (!hits.length) {
        toolboxNotice = '这里没有已有点，请点击画布上的点（可先用「点」工具创建新的点）。';
        renderToolbox();
        render();
        return true;
      }
      if (hits.length > 1 && Math.abs(hits[1].d - hits[0].d) < 2) {
        toolboxNotice = '此处有多个点重叠，请放大或移动画布后选择更清晰的位置。';
        renderToolbox();
        render();
        return true;
      }
      const hit = hits[0];
      const used = tool.steps
        .filter((s) => s.kind === 'point' && s.key !== pending.key)
        .map((s) => String(toolboxSession.values[s.key] || '').toUpperCase());
      if (used.includes(hit.name.toUpperCase())) {
        toolboxNotice = `点 ${hit.name} 已经被选择，请选择另一个点。`;
        renderToolbox();
        render();
        return true;
      }
      toolboxSession.values[pending.key] = hit.name;
      toolboxNotice = '';
      invalidateToolboxAuth();
      rebuildToolboxBuilt();
      renderToolbox();
      render();
      return true;
    }
    if (pending.kind === 'line') {
      const hits = toolboxEdgeHits(sx, sy, pos);
      if (!hits.length) {
        toolboxNotice = '这里没有可选的线段/直线/射线，请点击已有线段或直线（可先用「线段」「直线」工具创建）。';
        renderToolbox();
        render();
        return true;
      }
      if (hits.length > 1 && Math.abs(hits[1].d - hits[0].d) < 2) {
        toolboxNotice = '此处有多条线重叠，请点击更容易区分的位置。';
        renderToolbox();
        render();
        return true;
      }
      const pair = `${hits[0].a}${hits[0].b}`;
      const normPair = (text) => String(text || '').replace(/[^A-Za-z]/g, '').split('').sort().join('').toUpperCase();
      const want = normPair(pair);
      const used = tool.steps
        .filter((s) => s.kind === 'line' && s.key !== pending.key)
        .map((s) => normPair(toolboxSession.values[s.key]));
      if (used.includes(want)) {
        toolboxNotice = '两条线不能相同，请选择另一条。';
        renderToolbox();
        render();
        return true;
      }
      toolboxSession.values[pending.key] = pair;
      toolboxNotice = '';
      invalidateToolboxAuth();
      rebuildToolboxBuilt();
      renderToolbox();
      render();
      return true;
    }
    return true;
  }

  function toolboxConfirm(allowRedefine, pendingActions, pendingToken, pendingAuth) {
    if (!toolboxSession) {
      if (pendingActions) toast('该授权已失效，请重新选择工具并重新确认');
      return;
    }
    const tool = toolboxTool();
    if (!tool) {
      if (pendingActions) toast('该授权已失效，请重新选择工具并重新确认');
      return;
    }
    const msgEl = document.getElementById('toolboxMsg');
    const staleText = '模型已变化或原预览已失效，请重新选择工具并重新构造';
    const expiredText = '该授权已失效，请重新选择工具并重新确认';
    const rejectStale = () => {
      if (msgEl) msgEl.textContent = staleText;
      toast(staleText);
      dropToolboxSession(false);
      render();
    };
    const currentToken = toolboxModelToken();
    let actions = null;
    let actionToken = null;
    if (pendingActions) {
      // 授权回调必须重新校验绑定：会话、工具、版本、参数、候选 Action、模型令牌任一变化都拒绝。
      // createPreviewBinding 会把 sessionId/modelToken 规范化为字符串，这里比较前同样规范化，
      // 避免数字/字符串类型差异导致有效授权被误判失效。
      const sameSession = !!(pendingAuth && toolboxSession &&
        String(pendingAuth.sessionId) === String(toolboxSessionId) &&
        String(pendingAuth.toolId) === String(toolboxSession.toolId));
      if (!sameSession) {
        toast(expiredText);
        return;
      }
      if ((pendingAuth && String(pendingAuth.modelToken) !== String(currentToken)) ||
        (pendingToken !== undefined && pendingToken !== null && String(pendingToken) !== String(currentToken))) {
        rejectStale();
        return;
      }
      if (!toolboxAuthMatches(pendingAuth, pendingActions, currentToken)) {
        toast(expiredText);
        return;
      }
      // 复用已保存的预览结果：不再重建或重复预演；只校验预览缓存仍对应当前会话/参数/模型，
      // 且待执行 Action 与预检快照、预览 Action 完全一致
      const stored = toolboxBuilt;
      const storedActions = stored && Array.isArray(stored.actions) ? stored.actions : [];
      const previewActionsEqual = window.GeoToolbox && typeof window.GeoToolbox.actionsEqual === 'function'
        ? window.GeoToolbox.actionsEqual(pendingActions, storedActions)
        : JSON.stringify(pendingActions || []) === JSON.stringify(storedActions);
      let pendingActionKey = null;
      try { pendingActionKey = JSON.stringify(pendingActions || []); } catch (err) { pendingActionKey = null; }
      if (!toolboxPreviewMatchesCurrent(stored, currentToken) ||
        !toolboxPreviewActionsConsistent(stored) ||
        !previewActionsEqual || pendingActionKey === null ||
        !stored || pendingActionKey !== stored.precheckActionKey) {
        toast(expiredText);
        return;
      }
      actions = pendingActions.slice();
      actionToken = pendingToken === undefined || pendingToken === null ? currentToken : pendingToken;
    } else {
      const stored = toolboxBuilt;
      if (!stored) {
        rejectStale();
        return;
      }
      if (!stored.ok) {
        const text = stored.error || '当前选择无法生成构造';
        if (msgEl) msgEl.textContent = text;
        toast(text);
        return;
      }
      // 复用已保存的预览结果：只检查模型令牌、会话、参数快照与预览版本，不重复构建/预演
      if (!toolboxPreviewMatchesCurrent(stored, currentToken)) {
        rejectStale();
        return;
      }
      // 独立一致性保护：预检快照必须与缓存 Action 一致；执行 Action 直接取自已固化的预检快照
      const execActions = toolboxPreviewExecutionActions(stored);
      if (!execActions) {
        rejectStale();
        return;
      }
      actions = execActions;
      actionToken = stored.token;
    }
    if (msgEl) msgEl.innerHTML = '';
    // 新一轮主确认会作废此前所有工具箱授权条；授权条绑定的版本号在其后重新捕获
    if (!pendingActions) invalidateToolboxAuth();
    toolboxExecuting = true;
    let res;
    try {
      res = executeActions(actions, {
        label: `工具箱：${tool.title}`,
        atomic: true,
        allowRedefine: allowRedefine === true,
        fitOnFirst: false
      });
    } finally {
      toolboxExecuting = false;
    }
    if (res.errors.length) {
      if (msgEl) msgEl.textContent = res.errors.map((error) => error.error).join('；');
      const authBinding = toolboxCurrentAuthBinding(actions, actionToken);
      const redefineId = offerRedefine(res, msgEl, () =>
        toolboxConfirm(true, actions, actionToken, authBinding));
      if (redefineId) toolboxAuthIds.add(redefineId);
      const paramId = offerParamAuth(res, msgEl);
      if (paramId) toolboxParamAuthIds.add(paramId);
      toast(res.needConfirm ? '改写已有点需要确认' : (res.errors[0].error || '执行失败'));
      refreshToolboxDynamic();
      return;
    }
    toast((res.added && res.added[0]) || `已执行：${tool.title}`);
    invalidateToolboxAuth({ purge: true });
    toolboxSession = null;
    toolboxSessionId = 0;
    toolboxBuilt = null;
    toolboxNotice = '';
    toolboxPreviewToken = null;
    if (els.stage && !state.create.mode && !state.guidePick) els.stage.style.cursor = 'grab';
    renderToolbox();
    refresh();
  }

  function bindToolboxEvents() {
    if (els.toolboxCats) {
      els.toolboxCats.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-toolbox-tool]');
        if (btn) startToolboxTool(btn.dataset.toolboxTool);
      });
    }
    if (els.toolboxPanel) {
      els.toolboxPanel.addEventListener('click', (e) => {
        const clear = e.target.closest('[data-toolbox-clear]');
        if (clear) {
          clearToolboxValue(clear.dataset.toolboxClear);
          return;
        }
        const action = e.target.closest('[data-toolbox-action]');
        if (!action) return;
        if (action.dataset.toolboxAction === 'confirm') toolboxConfirm();
        else if (action.dataset.toolboxAction === 'cancel') cancelToolboxSession('已取消工具箱操作');
      });
      els.toolboxPanel.addEventListener('input', (e) => {
        const input = e.target.closest('[data-toolbox-key]');
        if (!input || !toolboxSession) return;
        setToolboxValue(input.dataset.toolboxKey, input.value, true);
      });
      els.toolboxPanel.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        const input = e.target.closest('[data-toolbox-key]');
        if (!input) return;
        e.preventDefault();
        toolboxConfirm();
      });
    }
  }

  function drawToolboxPreview(pos) {
    if (!toolboxSession || !window.GeoToolbox) return '';
    const tool = toolboxTool();
    if (!tool) return '';
    let out = '<g class="toolbox-preview-layer" pointer-events="none">';
    for (const step of tool.steps) {
      const raw = toolboxSession.values[step.key];
      if (step.kind === 'point' && raw) {
        const P = pos.get(String(raw).toUpperCase());
        if (!P) continue;
        const sc = screen(P);
        out += `<circle cx="${px(sc.x)}" cy="${px(sc.y)}" r="11" fill="none" stroke="#4f46e5" stroke-width="2.4" stroke-dasharray="4 3"/>`;
      } else if (step.kind === 'line' && raw) {
        const pair = String(raw).replace(/[^A-Za-z]/g, '').toUpperCase();
        if (pair.length !== 2) continue;
        const A = pos.get(pair[0]);
        const B = pos.get(pair[1]);
        if (!A || !B) continue;
        const sa = screen(A);
        const sb = screen(B);
        out += `<line x1="${px(sa.x)}" y1="${px(sa.y)}" x2="${px(sb.x)}" y2="${px(sb.y)}" stroke="#4f46e5" stroke-width="6" stroke-linecap="round" opacity="0.28"/>`;
      }
    }
    if (tool.id === 'point') {
      const x = window.GeoToolbox.parseNumber(toolboxSession.values.x);
      const y = window.GeoToolbox.parseNumber(toolboxSession.values.y);
      if (x.ok && y.ok) {
        const sc = screen({ x: x.value, y: y.value });
        const name = window.GeoToolbox.suggestName(getDocument()) || '?';
        out += `<circle cx="${px(sc.x)}" cy="${px(sc.y)}" r="7" fill="#eef2ff" stroke="#4f46e5" stroke-width="2" stroke-dasharray="3 3"/>`;
        out += `<text x="${px(sc.x + 12)}" y="${px(sc.y - 10)}" font-size="12" fill="#4338ca">新点 ${escapeHtml(name)}</text>`;
      }
    }
    out += '</g>';
    return out;
  }

  /* ---------------- 引导式构造界面 ---------------- */

  function renderGuideOps() {
    if (!els.guideOps) return;
    if (!window.GeoGuide) {
      els.guideOps.innerHTML = '<p class="inspector-empty">引导模块未加载。</p>';
      return;
    }
    let html = '';
    for (const op of window.GeoGuide.OPERATIONS) {
      const active = guideSession && guideSession.operation === op.id ? ' active' : '';
      html += `<button type="button" class="guide-op${active}" data-guide-op="${op.id}" title="${escapeHtml(op.description)}">` +
        `${escapeHtml(op.title)}</button>`;
    }
    els.guideOps.innerHTML = html;
  }

  const GUIDE_CHOICE_TYPES = ['point', 'segment', 'finiteSegment', 'lineLike', 'line', 'ray', 'circle'];
  const GUIDE_PICK_TYPES = ['point', 'segment', 'finiteSegment', 'lineLike'];

  function guidePickKind(step) {
    if (!step || GUIDE_PICK_TYPES.indexOf(step.type) < 0) return null;
    return step.type === 'point' ? 'point' : 'segment';
  }

  function guideEmptyHint(step) {
    if (step.type === 'point') return '请先用“创建定点”建立点';
    if (step.type === 'segment' || step.type === 'finiteSegment') return '请先创建线段或三角形';
    if (step.type === 'line') return '请先用“创建直线”建立直线';
    if (step.type === 'ray') return '请先用“创建射线”建立射线';
    if (step.type === 'circle') return '请先用“创建圆”建立圆';
    return '请先创建线段、直线或射线';
  }

  function guideStepHtml(session) {
    const progress = window.GeoGuide.progress(session);
    if (!progress) return '';
    const op = progress.operation;
    const step = progress.step;
    const value = session.values[step.key] == null ? '' : session.values[step.key];
    let control = '';
    if (GUIDE_CHOICE_TYPES.indexOf(step.type) >= 0) {
      const options = window.GeoGuide.stepOptions(step, session, getDocument());
      if (options.length) {
        control = `<select data-guide-key="${step.key}">` +
          (value === '' ? '<option value="" disabled selected>请选择…</option>' : '') +
          options.map((o) => `<option value="${escapeHtml(o.value)}"${o.value === value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('') +
          '</select>';
      } else {
        control = '<select data-guide-key="' + step.key + '" disabled><option value="">暂无可选对象</option></select>' +
          `<span class="qf-note">${guideEmptyHint(step)}</span>`;
      }
      const pickKind = guidePickKind(step);
      if (pickKind) {
        control += `<button type="button" class="btn mini guide-pick" data-guide-pick="${pickKind}">画布选取</button>`;
      }
    } else if (step.type === 'select') {
      const options = window.GeoGuide.stepOptions(step, session, getDocument());
      control = `<select data-guide-key="${step.key}">` +
        (value === '' ? '<option value="" disabled selected>请选择…</option>' : '') +
        options.map((o) => `<option value="${escapeHtml(o.value)}"${o.value === value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('') +
        '</select>';
    } else {
      control = `<input data-guide-key="${step.key}" value="${escapeHtml(value)}" placeholder="${escapeHtml(step.placeholder || '')}" spellcheck="false">`;
    }
    const bars = op.steps.map((s, i) =>
      `<span class="${i <= progress.index ? 'done' : ''}"></span>`).join('');
    const preview = op.preview ? op.preview(session.values, getDocument()) : [];
    const err = session.errors[step.key] || '';
    return `<div class="guide-head"><b>${escapeHtml(op.title)}</b>` +
      `<span class="guide-progress">第 ${progress.index + 1} / ${progress.total} 步</span></div>` +
      `<div class="guide-bar">${bars}</div>` +
      `<div class="guide-step-label">${escapeHtml(step.label)}${step.optional ? '（可留空）' : ''}</div>` +
      `<div class="guide-control">${control}</div>` +
      `<div id="guideError" class="guide-error">${escapeHtml(err)}</div>` +
      `<div id="guidePreviewText" class="guide-preview">${preview.map((x) => escapeHtml(x)).join('<br>')}</div>` +
      '<div class="guide-actions">' +
      `<button type="button" class="btn" data-guide-action="prev"${progress.index === 0 ? ' disabled' : ''}>上一步</button>` +
      `<button type="button" class="btn primary" data-guide-action="${window.GeoGuide.isLastStep(session) ? 'finish' : 'next'}">` +
      `${window.GeoGuide.isLastStep(session) ? '确认构造' : '下一步'}</button>` +
      '<span class="spacer"></span>' +
      '<button type="button" class="btn" data-guide-action="cancel">取消</button>' +
      '</div>';
  }

  function scrollGuideIntoView() {
    if (!els.guideSession) return;
    const scroller = els.guideSession.closest('.dock-panel') || els.dockBody;
    if (!scroller) return;
    requestAnimationFrame(() => {
      const bodyRect = scroller.getBoundingClientRect();
      const sessionRect = els.guideSession.getBoundingClientRect();
      const delta = sessionRect.top - bodyRect.top - 4;
      const overflowBottom = sessionRect.bottom - bodyRect.bottom;
      if (overflowBottom > 0) scroller.scrollTop += overflowBottom;
      else if (delta > 0) scroller.scrollTop += delta;
    });
  }

  function renderGuideSession() {
    if (!els.guideSession) return;
    if (!guideSession) {
      els.guideSession.classList.add('hidden');
      els.guideSession.innerHTML = '';
      renderGuideOps();
      return;
    }
    els.guideSession.classList.remove('hidden');
    els.guideSession.innerHTML = guideStepHtml(guideSession);
    renderGuideOps();
    scrollGuideIntoView();
  }

  function startGuide(opId) {
    if (!window.GeoGuide) return;
    if (toolboxSession) dropToolboxSession();
    guideSession = window.GeoGuide.createSession(opId, getDocument());
    if (!guideSession) return;
    state.guidePick = null;
    els.stage.style.cursor = 'grab';
    renderGuideSession();
  }

  function readGuideDom() {
    if (!guideSession || !els.guideSession) return;
    const progress = window.GeoGuide.progress(guideSession);
    if (!progress) return;
    const input = els.guideSession.querySelector(`[data-guide-key="${progress.step.key}"]`);
    if (input) window.GeoGuide.setValue(guideSession, progress.step.key, input.value);
  }

  function updateGuidePreview() {
    if (!guideSession) return;
    const progress = window.GeoGuide.progress(guideSession);
    if (!progress) return;
    const op = progress.operation;
    const preview = op.preview ? op.preview(guideSession.values, getDocument()) : [];
    const previewEl = document.getElementById('guidePreviewText');
    if (previewEl) previewEl.innerHTML = preview.map((x) => escapeHtml(x)).join('<br>');
    const errEl = document.getElementById('guideError');
    if (errEl) errEl.textContent = '';
  }

  function guideNext() {
    if (!guideSession) return;
    readGuideDom();
    const res = window.GeoGuide.next(guideSession, getDocument());
    if (!res.ok) {
      const errEl = document.getElementById('guideError');
      if (errEl) errEl.textContent = res.error;
      return;
    }
    renderGuideSession();
  }

  function guidePrev() {
    if (!guideSession) return;
    readGuideDom();
    window.GeoGuide.prev(guideSession);
    renderGuideSession();
  }

  function guideCancel() {
    guideSession = null;
    state.guidePick = null;
    els.stage.style.cursor = 'grab';
    renderGuideSession();
    toast('已取消引导构造');
  }

  function guideFinish(allowRedefine, pendingSession) {
    const session = pendingSession || guideSession;
    if (!session) return;
    readGuideDom();
    const built = window.GeoGuide.build(session, getDocument());
    if (!built.ok) {
      const errEl = document.getElementById('guideError');
      if (errEl) errEl.textContent = built.error;
      return;
    }
    const res = executeActions(built.actions, {
      label: `引导：${window.GeoGuide.getOperation(session.operation).title}`,
      atomic: true,
      allowRedefine: allowRedefine === true
    });
    if (res.errors.length) {
      const errEl = document.getElementById('guideError');
      if (errEl) errEl.textContent = res.errors.map((e) => e.error).join('；');
      offerRedefine(res, errEl, () => guideFinish(true, session));
      offerParamAuth(res, errEl);
      return;
    }
    toast('引导构造完成');
    if (guideSession === session) guideSession = null;
    state.guidePick = null;
    els.stage.style.cursor = 'grab';
    renderGuideSession();
  }

  function startGuidePick(kind) {
    if (!guideSession) return;
    state.guidePick = { kind };
    els.stage.style.cursor = 'crosshair';
    toast(kind === 'point' ? '请在画布上点选一个点' : '请在画布上点选一条线段');
    renderGuideSession();
  }

  function handleGuidePick(selection) {
    if (!state.guidePick || !guideSession) return false;
    const progress = window.GeoGuide.progress(guideSession);
    if (!progress) return false;
    const kind = state.guidePick.kind;
    let value = null;
    if (kind === 'point' && selection.kind === 'point') value = selection.name;
    if (kind === 'segment' && selection.kind === 'segment') value = selection.a + selection.b;
    if (!value) {
      toast(kind === 'point' ? '请点选一个点' : '请点选一条线段');
      return true;
    }
    const invalid = window.GeoGuide.validateStep(progress.step, value, guideSession, getDocument());
    if (invalid) {
      toast(invalid);
      return true;
    }
    window.GeoGuide.setValue(guideSession, progress.step.key, value);
    state.guidePick = null;
    els.stage.style.cursor = 'grab';
    renderGuideSession();
    return true;
  }

  /* ---------------- 命令自动补全 ---------------- */

  function hideAuto() {
    if (!els.cmdAuto) return;
    els.cmdAuto.classList.add('hidden');
    els.cmdAuto.innerHTML = '';
    autoItems = [];
    autoActive = -1;
  }

  function showAuto(force) {
    if (!els.cmdAuto || !els.cmdInput || !window.GeoDSL) return;
    const value = els.cmdInput.value;
    if (!value.trim()) {
      hideAuto();
      return;
    }
    if (!force && !/\s$/.test(value)) {
      hideAuto();
      return;
    }
    const caret = els.cmdInput.selectionStart == null ? value.length : els.cmdInput.selectionStart;
    const items = window.GeoDSL.complete(value, caret, getDocument());
    if (!items.length) {
      hideAuto();
      return;
    }
    autoItems = items;
    autoActive = 0;
    els.cmdAuto.innerHTML = items.map((item, i) =>
      `<div class="cmd-auto-item${i === 0 ? ' active' : ''}" data-auto-index="${i}" role="option">` +
      `<code>${escapeHtml(item.label)}</code><span>${escapeHtml(item.description || item.detail || '')}</span></div>`
    ).join('');
    els.cmdAuto.classList.remove('hidden');
  }

  function applyAuto(index) {
    const item = autoItems[index];
    if (!item || !els.cmdInput) return;
    const value = els.cmdInput.value;
    const caret = els.cmdInput.selectionStart == null ? value.length : els.cmdInput.selectionStart;
    const lineStart = value.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
    let lineEnd = value.indexOf('\n', caret);
    if (lineEnd < 0) lineEnd = value.length;
    const insert = item.insert;
    els.cmdInput.value = value.slice(0, lineStart) + insert + value.slice(lineEnd);
    const newCaret = lineStart + insert.length;
    els.cmdInput.focus();
    els.cmdInput.setSelectionRange(newCaret, newCaret);
    hideAuto();
    updateIrrHint();
  }

  function moveAuto(delta) {
    if (!autoItems.length) return;
    autoActive = (autoActive + delta + autoItems.length) % autoItems.length;
    els.cmdAuto.querySelectorAll('.cmd-auto-item').forEach((el, i) => {
      el.classList.toggle('active', i === autoActive);
    });
    const activeEl = els.cmdAuto.querySelector('.cmd-auto-item.active');
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  }

  /* ---------------- 底部工作区 / 顶层工具栏 ---------------- */

  function switchDock(name) {
    if (name !== 'replay' && replayState) stopReplay();
    activeDock = name;
    if (name !== 'input' && state.guidePick) {
      state.guidePick = null;
      els.stage.style.cursor = 'grab';
    }
    document.querySelectorAll('#dockTabs [data-dock]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dock === name);
    });
    document.querySelectorAll('[data-dock-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.dockPanel !== name);
    });
    if (name === 'code') renderCode();
    if (name === 'history') renderHistory();
    if (name === 'replay') renderReplayPanel();
    if (name === 'practice') renderPracticePanel();
    if (name === 'input') {
      if (activeMode === 'recommend') renderRecommendations();
      if (activeMode === 'guide') renderGuideSession();
    }
  }

  function switchMode(name) {
    activeMode = name;
    if (name !== 'guide' && state.guidePick) {
      state.guidePick = null;
      els.stage.style.cursor = 'grab';
    }
    document.querySelectorAll('#modeTabs [data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === name);
    });
    document.querySelectorAll('[data-mode-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.modePanel !== name);
    });
    if (name === 'guide') {
      renderGuideOps();
      renderGuideSession();
    }
    if (name === 'recommend') renderRecommendations();
  }

  function setInspectorOpen(open) {
    if (!els.inspector) return;
    els.inspector.classList.toggle('open', open);
    const narrow = window.matchMedia('(max-width: 1180px)').matches;
    if (els.inspectorBackdrop) els.inspectorBackdrop.hidden = !(open && narrow);
    if (els.inspectorToggle) els.inspectorToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function bindShellEvents() {
    document.querySelectorAll('#dockTabs [data-dock]').forEach((btn) => {
      btn.addEventListener('click', () => switchDock(btn.dataset.dock));
    });
    document.querySelectorAll('#modeTabs [data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => switchMode(btn.dataset.mode));
    });
    if (els.guideRecommendLink) {
      els.guideRecommendLink.addEventListener('click', () => {
        switchDock('input');
        switchMode('recommend');
      });
    }
    if (els.dockToggle) {
      els.dockToggle.addEventListener('click', () => {
        const collapsed = els.dock.classList.toggle('collapsed');
        els.dockToggle.textContent = collapsed ? '▸' : '▾';
        render();
      });
    }

    if (els.undoBtn) els.undoBtn.addEventListener('click', undo);
    if (els.redoBtn) els.redoBtn.addEventListener('click', redo);
    if (els.topFit) els.topFit.addEventListener('click', () => fitView(true));
    if (els.topResetView) els.topResetView.addEventListener('click', resetView);
    if (els.inspectorToggle) {
      els.inspectorToggle.addEventListener('click', () => {
        setInspectorOpen(!els.inspector.classList.contains('open'));
      });
    }
    if (els.inspectorClose) {
      els.inspectorClose.addEventListener('click', () => setInspectorOpen(false));
    }
    if (els.inspectorBackdrop) {
      els.inspectorBackdrop.addEventListener('click', () => setInspectorOpen(false));
    }
    if (els.validationPanel) {
      els.validationPanel.addEventListener('click', (e) => {
        const item = e.target.closest('[data-validation-ref]');
        if (!item) return;
        if (!selectValidationRef(item.dataset.validationRef)) {
          toast('未找到相关对象，可能已被删除');
        }
      });
    }
    const narrowQuery = window.matchMedia('(max-width: 1180px)');
    const handleNarrowChange = () => {
      if (!narrowQuery.matches) setInspectorOpen(false);
    };
    if (narrowQuery.addEventListener) narrowQuery.addEventListener('change', handleNarrowChange);
    else if (narrowQuery.addListener) narrowQuery.addListener(handleNarrowChange);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (els.handoutDialog && !els.handoutDialog.hidden) {
          closeHandoutDialog();
          return;
        }
        if (els.inspector && els.inspector.classList.contains('open')) setInspectorOpen(false);
      }
    });
    if (els.exportHandout) els.exportHandout.addEventListener('click', openHandoutDialog);
    if (els.handoutClose) els.handoutClose.addEventListener('click', closeHandoutDialog);
    if (els.handoutCancel) els.handoutCancel.addEventListener('click', closeHandoutDialog);
    if (els.handoutDialog) {
      els.handoutDialog.addEventListener('click', (e) => {
        if (e.target === els.handoutDialog) closeHandoutDialog();
      });
    }
    if (els.handoutExport) {
      els.handoutExport.addEventListener('click', () => downloadHandout(handoutOptions()));
    }
    if (els.replayStart) els.replayStart.addEventListener('click', () => startReplay(0));
    if (els.replayPrev) els.replayPrev.addEventListener('click', () => replayStepIndex(-1));
    if (els.replayNext) els.replayNext.addEventListener('click', () => replayStepIndex(1));
    if (els.replayPlay) els.replayPlay.addEventListener('click', toggleReplayPlay);
    if (els.replayExit) els.replayExit.addEventListener('click', stopReplay);
    if (els.replayList) {
      els.replayList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-replay-step]');
        if (!btn) return;
        replayGoTo(Number(btn.dataset.replayStep));
      });
    }
    if (els.practiceSelect) {
      els.practiceSelect.addEventListener('change', () => {
        if (practiceState) practiceState = null;
        renderPracticePanel();
      });
    }
    if (els.practiceStart) {
      els.practiceStart.addEventListener('click', () => startPractice(els.practiceSelect.value));
    }
    if (els.practiceCheck) els.practiceCheck.addEventListener('click', checkPractice);
    if (els.practiceAnswer) els.practiceAnswer.addEventListener('click', revealPractice);
    if (els.practiceExit) els.practiceExit.addEventListener('click', () => exitPractice(false));
    if (els.exportPython) els.exportPython.addEventListener('click', downloadPython);
    if (els.projectName) {
      els.projectName.addEventListener('input', () => {
        state.meta.name = els.projectName.value.trim() || '未命名项目';
        touchProjectUpdatedAt();
        scheduleAutosave();
        updateToolbar();
      });
    }
    if (els.newProject) els.newProject.addEventListener('click', newProject);
    if (els.openProject && els.openFile) {
      els.openProject.addEventListener('click', () => els.openFile.click());
      els.openFile.addEventListener('change', () => {
        const file = els.openFile.files && els.openFile.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const res = loadProjectData(String(reader.result || ''));
          if (!res.ok) toast(res.error);
        };
        reader.readAsText(file, 'utf-8');
        els.openFile.value = '';
      });
    }
    if (els.saveProject) els.saveProject.addEventListener('click', exportProject);
    if (els.refreshCode) els.refreshCode.addEventListener('click', renderCode);
    if (els.copyCode) els.copyCode.addEventListener('click', copyCode);
    if (els.downloadCode) els.downloadCode.addEventListener('click', downloadPython);

    if (els.guideOps) {
      els.guideOps.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-guide-op]');
        if (btn) startGuide(btn.dataset.guideOp);
      });
    }
    if (els.guideSession) {
      els.guideSession.addEventListener('input', (e) => {
        const key = e.target.closest('[data-guide-key]');
        if (!key || !guideSession) return;
        window.GeoGuide.setValue(guideSession, key.dataset.guideKey, e.target.value);
        updateGuidePreview();
      });
      els.guideSession.addEventListener('change', (e) => {
        const key = e.target.closest('[data-guide-key]');
        if (!key || !guideSession) return;
        window.GeoGuide.setValue(guideSession, key.dataset.guideKey, e.target.value);
        updateGuidePreview();
      });
      els.guideSession.addEventListener('click', (e) => {
        const pick = e.target.closest('[data-guide-pick]');
        if (pick) {
          readGuideDom();
          startGuidePick(pick.dataset.guidePick);
          return;
        }
        const action = e.target.closest('[data-guide-action]');
        if (!action) return;
        if (action.dataset.guideAction === 'prev') guidePrev();
        else if (action.dataset.guideAction === 'next') guideNext();
        else if (action.dataset.guideAction === 'finish') guideFinish();
        else if (action.dataset.guideAction === 'cancel') guideCancel();
      });
    }
    if (els.recommendPanel) {
      els.recommendPanel.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-run-rec]');
        if (!btn) return;
        const rec = recommendCache[Number(btn.dataset.runRec)];
        if (!rec) return;
        const res = executeActions(rec.actions, { label: `推荐：${rec.title}` });
        if (res.errors.length) toast(res.errors[0].error);
        else toast('已执行推荐');
      });
    }
    if (els.historyList) {
      els.historyList.addEventListener('click', (e) => {
        const row = e.target.closest('[data-history-index]');
        if (row) restoreHistoryAt(Number(row.dataset.historyIndex));
      });
    }
    if (els.cmdAuto) {
      els.cmdAuto.addEventListener('mousedown', (e) => {
        const item = e.target.closest('[data-auto-index]');
        if (!item) return;
        e.preventDefault();
        applyAuto(Number(item.dataset.autoIndex));
      });
    }
    if (els.cmdInput) {
      els.cmdInput.addEventListener('input', () => {
        if (/\s$/.test(els.cmdInput.value)) showAuto(false);
        else hideAuto();
      });
      els.cmdInput.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
          e.preventDefault();
          showAuto(true);
          return;
        }
        if (els.cmdAuto && !els.cmdAuto.classList.contains('hidden')) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveAuto(1);
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveAuto(-1);
            return;
          }
          if (e.key === 'Escape') {
            hideAuto();
            return;
          }
          if ((e.key === 'Tab' || e.key === 'Enter') && autoActive >= 0) {
            e.preventDefault();
            applyAuto(autoActive);
            return;
          }
        }
      });
      els.cmdInput.addEventListener('blur', () => setTimeout(hideAuto, 120));
    }
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
      const editing = ['input', 'textarea', 'select'].includes(tag);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !editing) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        exportProject();
      }
    });
  }

  function renderCanvasTools() {
    const tools = document.getElementById('createTools');
    if (!tools) return;
    tools.querySelectorAll('[data-create]').forEach((btn) => btn.remove());
    const label = tools.querySelector('.create-label');
    if (!label) return;
    label.insertAdjacentHTML('afterend', CANVAS_TOOL_REGISTRY.map((tool) =>
      `<button type="button" data-create="${tool.id}" title="${escapeHtml(tool.title)}">${escapeHtml(tool.label)}</button>`
    ).join(''));
  }

  function startCanvasTool(id) {
    if (!CANVAS_TOOL_REGISTRY.some((tool) => tool.id === id)) return;
    setCreateMode(id);
  }

  function reorganizeWorkspace() {
    const quick = document.querySelector('.quick-card');
    const guidePanel = document.getElementById('guidePanel');
    if (quick && guidePanel && !quick.closest('.guide-quick')) {
      const details = document.createElement('details');
      details.className = 'guide-quick';
      const summary = document.createElement('summary');
      summary.textContent = '表单快捷添加';
      details.appendChild(summary);
      details.appendChild(quick);
      guidePanel.insertBefore(details, guidePanel.firstChild);
    }

    const conditionCard = document.querySelector('.condition-card');
    const inspectorBody = document.querySelector('.inspector-body');
    const subtitle = inspectorBody
      ? [...inspectorBody.children].find((el) => el.classList.contains('inspector-subtitle'))
      : null;
    if (conditionCard && inspectorBody && conditionCard.parentElement !== inspectorBody) {
      inspectorBody.insertBefore(conditionCard, subtitle || null);
    }

    const hints = document.querySelector('.hints-card');
    const commandPanel = document.querySelector('[data-mode-panel="command"]');
    if (hints && commandPanel && hints.parentElement !== commandPanel) {
      commandPanel.appendChild(hints);
    }
  }

  function renderPresets() {
    if (!els.presets) return;
    if (els.presetCats) {
      els.presetCats.innerHTML = PRESET_CATEGORIES.map((cat) =>
        `<button type="button" class="${cat.id === presetCategory ? 'active' : ''}" data-preset-cat="${cat.id}">${cat.label}</button>`
      ).join('');
    }
    const query = presetQuery.trim().toLowerCase();
    const entries = Object.entries(PRESETS).filter(([key, preset]) => {
      const meta = PRESET_META[key] || {};
      if (presetCategory !== 'all' && meta.category !== presetCategory) return false;
      return presetMatches(preset, meta, query);
    });
    els.presets.innerHTML = entries.map(([key, preset]) => {
      const meta = PRESET_META[key] || {};
      return `<button class="btn preset" type="button" data-preset="${key}" title="${escapeHtml(meta.desc || preset.name)}">${escapeHtml(preset.name)}</button>`;
    }).join('');
    if (els.presetEmpty) els.presetEmpty.classList.toggle('hidden', entries.length > 0);
    if (els.presetCount) els.presetCount.textContent = `${entries.length}/${Object.keys(PRESETS).length}`;
  }

  /* ---------------------------- 构造步骤回放 ---------------------------- */

  function replaySteps() {
    if (!window.GeoHandout || !window.GeoHandout.planSteps) return [];
    return window.GeoHandout.planSteps(getDocument());
  }

  function replayShapeId(step) {
    return String(step && step.id ? step.id : '').replace(/^s:/, '');
  }

  function replayFrame(steps, index) {
    const points = new Set();
    const shapes = new Set();
    for (let i = 0; i <= index && i < steps.length; i++) {
      const step = steps[i];
      if (step.kind === 'point') points.add(step.name);
      else if (step.kind === 'shape') shapes.add(replayShapeId(step));
    }
    const current = steps[index]
      ? { kind: steps[index].kind, name: steps[index].name, shapeId: replayShapeId(steps[index]) }
      : null;
    return { points, shapes, current };
  }

  function applyReplayFrame() {
    if (!replayState) {
      state.replay = null;
      return;
    }
    state.replay = replayFrame(replayState.steps, replayState.index);
  }

  function renderReplayPanel() {
    if (!els.replayList) return;
    const steps = replayState ? replayState.steps : replaySteps();
    const active = !!replayState;
    if (els.replayStatus) {
      els.replayStatus.textContent = !steps.length
        ? '当前画布还没有可回放的构造。'
        : active
          ? `第 ${replayState.index + 1} / ${steps.length} 步`
          : `共 ${steps.length} 步，可任选一步开始。`;
    }
    els.replayList.innerHTML = steps.length ? steps.map((step, i) => {
      const cls = active
        ? (i < replayState.index ? ' done' : i === replayState.index ? ' current' : '')
        : '';
      return `<button class="replay-step${cls}" type="button" data-replay-step="${i}">` +
        `<span class="replay-no">${i + 1}</span>` +
        `<span class="replay-text">${escapeHtml(step.text)}</span></button>`;
    }).join('') : '<p class="inspector-empty">先用命令或引导构造图形，再回来逐步回放。</p>';
    const last = steps.length - 1;
    if (els.replayStart) {
      els.replayStart.textContent = active ? '重新开始' : '开始回放';
      els.replayStart.disabled = !steps.length;
    }
    if (els.replayPrev) els.replayPrev.disabled = !active || replayState.index <= 0;
    if (els.replayNext) els.replayNext.disabled = !active || replayState.index >= last;
    if (els.replayPlay) {
      els.replayPlay.disabled = !active || last < 1;
      els.replayPlay.textContent = active && replayTimer ? '暂停' : '播放';
    }
    if (els.replayExit) els.replayExit.disabled = !active;
  }

  function startReplay(index) {
    const steps = replaySteps();
    if (!steps.length) {
      renderReplayPanel();
      return;
    }
    stopReplayTimer();
    const at = clamp(Number.isFinite(index) ? index : 0, 0, steps.length - 1);
    replayState = { steps, index: at };
    state.selection = null;
    state.guidePick = null;
    applyReplayFrame();
    renderReplayPanel();
    render();
  }

  function replayGoTo(index) {
    const steps = replayState ? replayState.steps : replaySteps();
    if (!steps.length) return;
    const at = clamp(index, 0, steps.length - 1);
    if (!replayState) {
      startReplay(at);
      return;
    }
    stopReplayTimer();
    replayState.index = at;
    applyReplayFrame();
    renderReplayPanel();
    render();
  }

  function replayStepIndex(delta) {
    if (!replayState) return;
    replayGoTo(replayState.index + delta);
  }

  function stopReplayTimer() {
    if (!replayTimer) return;
    clearInterval(replayTimer);
    replayTimer = null;
  }

  function toggleReplayPlay() {
    if (!replayState) return;
    if (replayTimer) {
      stopReplayTimer();
      renderReplayPanel();
      return;
    }
    if (replayState.index >= replayState.steps.length - 1) replayGoTo(0);
    replayTimer = setInterval(() => {
      if (!replayState) {
        stopReplayTimer();
        return;
      }
      if (replayState.index >= replayState.steps.length - 1) {
        stopReplayTimer();
        renderReplayPanel();
        return;
      }
      replayState.index += 1;
      applyReplayFrame();
      renderReplayPanel();
      render();
    }, 1200);
    renderReplayPanel();
  }

  function stopReplay() {
    stopReplayTimer();
    replayState = null;
    state.replay = null;
    renderReplayPanel();
    render();
  }

  /* ---------------------------- 练习模式 ---------------------------- */

  function practiceModel() {
    const pos = computePositions();
    return {
      points: [...state.points.values()].map((p) => {
        const v = pos.get(p.name);
        return {
          name: p.name,
          type: p.type,
          a: p.a, b: p.b, c: p.c, d: p.d,
          center: p.center, v: p.v, p: p.p, from: p.from,
          x: v ? v.x : null,
          y: v ? v.y : null
        };
      }),
      shapes: state.shapes.map((s) => ({
        id: s.id,
        type: s.type,
        shapeType: s.shapeType || null,
        pts: (s.pts || []).slice(),
        center: s.center,
        r: s.r
      }))
    };
  }

  function renderPracticeTasks() {
    if (!els.practiceSelect) return;
    const tasks = window.GeoPractice ? window.GeoPractice.TASKS : [];
    els.practiceSelect.innerHTML = tasks.map((task) =>
      `<option value="${task.id}">${escapeHtml(task.title)}</option>`).join('');
  }

  function renderPracticePanel() {
    if (!els.practiceBody) return;
    const tasks = window.GeoPractice ? window.GeoPractice.TASKS : [];
    const active = !!practiceState;
    const task = active
      ? practiceState.task
      : (window.GeoPractice && els.practiceSelect ? window.GeoPractice.getTask(els.practiceSelect.value) : null);
    let html = '';
    if (!task) {
      html = '<p class="inspector-empty">练习模块未加载。</p>';
    } else {
      html = '<div class="practice-card">' +
        `<div class="practice-title">${escapeHtml(task.title)}</div>` +
        `<div class="practice-line"><b>已知</b><span>${escapeHtml(task.given)}</span></div>` +
        `<div class="practice-line"><b>要求</b><span>${escapeHtml(task.require)}</span></div>` +
        `<div class="practice-hint">提示：${escapeHtml(task.hint)}</div>` +
        '</div>';
      if (active && practiceState.result) {
        const result = practiceState.result;
        html += `<div class="practice-status ${result.ok ? 'ok' : 'err'}">` +
          `${result.ok ? '✓ ' : '✗ '}${escapeHtml(result.ok ? result.message : (result.issues || [result.message]).join('；'))}` +
          '</div>';
      } else if (active && practiceState.revealed) {
        html += '<div class="practice-status">已显示标准答案，可点击“重新开始”再练一次。</div>';
      } else if (active) {
        html += '<div class="practice-status">练习进行中：在画布或“构造输入”中完成作图，然后点击“检查答案”。</div>';
      }
    }
    els.practiceBody.innerHTML = html;
    if (els.practiceStart) {
      els.practiceStart.textContent = active ? '重新开始' : '开始练习';
      els.practiceStart.disabled = !tasks.length;
    }
    if (els.practiceCheck) els.practiceCheck.disabled = !active;
    if (els.practiceAnswer) els.practiceAnswer.disabled = !active;
    if (els.practiceExit) els.practiceExit.disabled = !active;
  }

  function startPractice(taskId) {
    const task = window.GeoPractice ? window.GeoPractice.getTask(taskId) : null;
    if (!task) return null;
    stopReplay();
    practiceState = { task, result: null, solved: false, revealed: false };
    if (els.practiceSelect) els.practiceSelect.value = task.id;
    transact(`开始练习：${task.title}`, () => {
      clearObjects();
      state.settings = { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true };
      state.view = { cx: 0, cy: 0, scale: 70 };
      executeText(task.setup, {
        label: `练习：${task.title}`,
        recordHistory: false,
        fitOnFirst: false,
        allowRedefine: true
      });
    });
    state.meta = { name: `练习：${task.title}`, createdAt: Date.now(), updatedAt: Date.now() };
    guideSession = null;
    state.guidePick = null;
    renderGuideSession();
    syncControls();
    syncViewInputs();
    renderQuickForm();
    fitView(false);
    refresh();
    initHistory();
    showMessages([], []);
    updateToolbar();
    renderPracticePanel();
    toast(`练习：${task.title}`);
    return practiceState;
  }

  function checkPractice() {
    if (!practiceState || !window.GeoPractice) return null;
    const result = window.GeoPractice.check(practiceState.task, practiceModel());
    practiceState.result = result;
    practiceState.solved = !!result.ok;
    if (result.ok) practiceState.revealed = false;
    renderPracticePanel();
    toast(result.ok ? '练习完成' : '还差一点，继续试试');
    return result;
  }

  function revealPractice() {
    if (!practiceState) return null;
    const task = practiceState.task;
    transact(`显示答案：${task.title}`, () => {
      clearObjects();
      state.settings = { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true };
      state.view = { cx: 0, cy: 0, scale: 70 };
      executeText(`${task.setup}\n${task.answer}`, {
        label: `显示答案：${task.title}`,
        recordHistory: false,
        fitOnFirst: false,
        allowRedefine: true
      });
    });
    practiceState.revealed = true;
    practiceState.result = null;
    practiceState.solved = false;
    syncControls();
    syncViewInputs();
    renderQuickForm();
    fitView(false);
    refresh();
    initHistory();
    updateToolbar();
    renderPracticePanel();
    toast('已显示标准答案');
    return practiceState;
  }

  function exitPractice(silent) {
    if (!practiceState) return;
    practiceState = null;
    renderPracticePanel();
    if (!silent) toast('已退出练习模式');
  }

  /* ============================ 初始化 ============================ */

  function cacheDom() {
    els = {
      stage: document.getElementById('stage'),
      stageWrap: document.getElementById('stageWrap'),
      cmdInput: document.getElementById('cmdInput'),
      addBtn: document.getElementById('addBtn'),
      clearInputBtn: document.getElementById('clearInputBtn'),
      irrHint: document.getElementById('irrHint'),
      quickType: document.getElementById('quickType'),
      quickFields: document.getElementById('quickFields'),
      quickAddBtn: document.getElementById('quickAddBtn'),
      quickMsg: document.getElementById('quickMsg'),
      nlInput: document.getElementById('nlInput'),
      nlParseBtn: document.getElementById('nlParseBtn'),
      nlApplyBtn: document.getElementById('nlApplyBtn'),
      nlClear: document.getElementById('nlClear'),
      nlPreview: document.getElementById('nlPreview'),
      chips: document.getElementById('chips'),
      msg: document.getElementById('msg'),
      axesToggle: document.getElementById('axesToggle'),
      gridToggle: document.getElementById('gridToggle'),
      coordsToggle: document.getElementById('coordsToggle'),
      snapToggle: document.getElementById('snapToggle'),
      snapIntToggle: document.getElementById('snapIntToggle'),
      angleSnapToggle: document.getElementById('angleSnapToggle'),
      originX: document.getElementById('originX'),
      originY: document.getElementById('originY'),
      centerOrigin: document.getElementById('centerOrigin'),
      selectedBar: document.getElementById('selectedBar'),
      objectList: document.getElementById('objectList'),
      conditionList: document.getElementById('conditionList'),
      condCount: document.getElementById('condCount'),
      condChips: document.getElementById('condChips'),
      markSummary: document.getElementById('markSummary'),
      measureAllLengths: document.getElementById('measureAllLengths'),
      measureAllAngles: document.getElementById('measureAllAngles'),
      clearMarks: document.getElementById('clearMarks'),
      presets: document.getElementById('presets'),
      presetSearch: document.getElementById('presetSearch'),
      presetCats: document.getElementById('presetCats'),
      presetEmpty: document.getElementById('presetEmpty'),
      presetCount: document.getElementById('presetCount'),
      clearAll: document.getElementById('clearAll'),
      zoomIn: document.getElementById('zoomIn'),
      zoomOut: document.getElementById('zoomOut'),
      fitView: document.getElementById('fitView'),
      resetView: document.getElementById('resetView'),
      createTools: document.getElementById('createTools'),
      createFinish: document.getElementById('createFinish'),
      createCancel: document.getElementById('createCancel'),
      createHint: document.getElementById('createHint'),
      emptyHint: document.getElementById('emptyHint'),
      infoCard: document.getElementById('infoCard'),
      toast: document.getElementById('toast'),
      projectName: document.getElementById('projectName'),
      newProject: document.getElementById('newProject'),
      openProject: document.getElementById('openProject'),
      openFile: document.getElementById('openFile'),
      saveProject: document.getElementById('saveProject'),
      undoBtn: document.getElementById('undoBtn'),
      redoBtn: document.getElementById('redoBtn'),
      topFit: document.getElementById('topFit'),
      topResetView: document.getElementById('topResetView'),
      inspectorToggle: document.getElementById('inspectorToggle'),
      inspectorClose: document.getElementById('inspectorClose'),
      inspectorBackdrop: document.getElementById('inspectorBackdrop'),
      exportHandout: document.getElementById('exportHandout'),
      exportPython: document.getElementById('exportPython'),
      handoutDialog: document.getElementById('handoutDialog'),
      handoutTemplate: document.getElementById('handoutTemplate'),
      handoutFigure: document.getElementById('handoutFigure'),
      handoutConditions: document.getElementById('handoutConditions'),
      handoutPython: document.getElementById('handoutPython'),
      handoutPrint: document.getElementById('handoutPrint'),
      handoutClose: document.getElementById('handoutClose'),
      handoutCancel: document.getElementById('handoutCancel'),
      handoutExport: document.getElementById('handoutExport'),
      handoutMsg: document.getElementById('handoutMsg'),
      dock: document.getElementById('dock'),
      dockBody: document.getElementById('dockBody'),
      dockToggle: document.getElementById('dockToggle'),
      dockTabs: document.getElementById('dockTabs'),
      modeTabs: document.getElementById('modeTabs'),
      guideOps: document.getElementById('guideOps'),
      guideSession: document.getElementById('guideSession'),
      toolboxCats: document.getElementById('toolboxCats'),
      toolboxPanel: document.getElementById('toolboxPanel'),
      toolboxHint: document.getElementById('toolboxHint'),
      guideRecommendHint: document.getElementById('guideRecommendHint'),
      guideRecommendLink: document.getElementById('guideRecommendLink'),
      recommendPanel: document.getElementById('recommendPanel'),
      recommendBadge: document.getElementById('recommendBadge'),
      codeView: document.getElementById('codeView'),
      codeStatus: document.getElementById('codeStatus'),
      refreshCode: document.getElementById('refreshCode'),
      copyCode: document.getElementById('copyCode'),
      downloadCode: document.getElementById('downloadCode'),
      historyList: document.getElementById('historyList'),
      replayList: document.getElementById('replayList'),
      replayStart: document.getElementById('replayStart'),
      replayPrev: document.getElementById('replayPrev'),
      replayPlay: document.getElementById('replayPlay'),
      replayNext: document.getElementById('replayNext'),
      replayExit: document.getElementById('replayExit'),
      replayStatus: document.getElementById('replayStatus'),
      practiceSelect: document.getElementById('practiceSelect'),
      practiceBody: document.getElementById('practiceBody'),
      practiceStart: document.getElementById('practiceStart'),
      practiceCheck: document.getElementById('practiceCheck'),
      practiceAnswer: document.getElementById('practiceAnswer'),
      practiceExit: document.getElementById('practiceExit'),
      inspector: document.getElementById('inspector'),
      inspectorDetails: document.getElementById('inspectorDetails'),
      validationPanel: document.getElementById('validationPanel'),
      cmdAuto: document.getElementById('cmdAuto')
    };
  }

  function init() {
    renderCanvasTools();
    reorganizeWorkspace();
    cacheDom();
    bindEvents();
    bindToolboxEvents();
    bindShellEvents();
    initFunctionPanel();
    syncControls();
    resizeStage();
    renderReplayPanel();

    const restored = restoreAutosave();
    if (!restored) {
      loadPreset('median');
      state.meta = { name: '三角形与中线', createdAt: Date.now(), updatedAt: Date.now() };
    }
    validateGeometry();
    syncControls();
    syncViewInputs();
    renderQuickForm();
    initHistory();
    renderGuideOps();
    renderToolbox();
    renderRecommendations();
    renderCode();
    refresh();

    const ro = new ResizeObserver(() => resizeStage());
    ro.observe(els.stageWrap);
    window.addEventListener('resize', resizeStage);

    const flushPendingAutosave = () => {
      try { autosave.flush(); } catch (err) { /* 存储错误不应阻断卸载 */ }
    };
    window.addEventListener('pagehide', flushPendingAutosave);
    window.addEventListener('beforeunload', flushPendingAutosave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushPendingAutosave();
    });

    window.GeoApp = {
      version: window.GeoCore ? window.GeoCore.VERSION : '2.0.0',
      state,
      getDocument,
      getPositions: getPositionsPlain,
      snapshot: () => takeSnapshot(),
      isDraggablePoint(name) {
        const point = state.points.get(name);
        return !!point && isDraggablePoint(point);
      },
      toolboxState() {
        const session = toolboxSession ? {
          toolId: toolboxSession.toolId,
          values: cloneToolboxDiagnostic(toolboxSession.values) || {}
        } : null;
        let built = null;
        if (toolboxBuilt) {
          // 对外诊断数据与内部缓存完全隔离：深拷贝 Actions/预览/预检等嵌套对象
          built = {
            ok: !!toolboxBuilt.ok,
            error: toolboxBuilt.error || null,
            actions: cloneToolboxDiagnostic(toolboxBuilt.actions || []) || [],
            preview: cloneToolboxDiagnostic(toolboxBuilt.preview || []) || [],
            precheck: toolboxBuilt.precheck ? cloneToolboxDiagnostic(toolboxBuilt.precheck) : null
          };
        }
        return { session, built };
      },
      toolboxDiagnostics() {
        return { buildCalls: toolboxBuildCount, trialCalls: toolboxTrialCount };
      },
      parseText(text) {
        return window.GeoDSL ? window.GeoDSL.parse(text, getDocument()) : { actions: [], errors: [] };
      },
      executeText,
      executeActions,
      actionTypes: () => actionEngine.types(),
      lastActionBatch: () => lastActionBatch,
      runCommand(raw) {
        return executeText(raw, { label: '命令构造' });
      },
      undo,
      redo,
      canUndo: () => historyManager.canUndo(),
      canRedo: () => historyManager.canRedo(),
      history: () => historyManager.state().items,
      restoreHistoryAt,
      newProject,
      loadProjectData,
      exportProject,
      exportPython: downloadPython,
      exportHandout: downloadHandout,
      buildHandout: buildHandoutHtml,
      generatePython,
      validateGeometry,
      validation: () => validationState,
      runValidation: () => validateGeometry(),
      exact: window.GeoExact,
      presets: window.GeoPresets,
      uiMeta: window.GeoUiMeta,
      replay: {
        steps: () => replaySteps(),
        start: startReplay,
        goTo: replayGoTo,
        next: () => replayStepIndex(1),
        prev: () => replayStepIndex(-1),
        stop: stopReplay,
        state: () => (replayState
          ? { index: replayState.index, total: replayState.steps.length, playing: !!replayTimer }
          : null)
      },
      practice: {
        tasks: () => (window.GeoPractice ? window.GeoPractice.TASKS : []),
        start: startPractice,
        check: checkPractice,
        reveal: revealPractice,
        exit: exitPractice,
        state: () => (practiceState
          ? {
            taskId: practiceState.task.id,
            solved: !!practiceState.solved,
            revealed: !!practiceState.revealed,
            result: practiceState.result
          }
          : null)
      },
      recommend: getRecommendations,
      diagnostics() {
        return window.GeoIntel ? window.GeoIntel.diagnostics(getDocument(), getPositionsPlain()) : [];
      },
      guide: {
        operations: () => (window.GeoGuide ? window.GeoGuide.OPERATIONS : []),
        start: startGuide,
        session: () => guideSession,
        build: (session) => (window.GeoGuide ? window.GeoGuide.build(session || guideSession, getDocument()) : null)
      },
      refresh,
      fitView,
      toast,
      setProjectName(name) {
        state.meta.name = String(name || '').trim() || '未命名项目';
        updateToolbar();
        scheduleAutosave();
      },
      onChange(fn) {
        if (typeof fn === 'function') changeListeners.push(fn);
      },
      clearAll,
      applyPreset: loadPreset,
      functions: {
        stats: () => (functionSession ? functionSession.getStats() : null),
        list: () => (functionSession
          ? functionSession.getEntries().map((entry) => ({
            id: entry.id,
            source: entry.source,
            kind: entry.kind,
            color: entry.color,
            visible: entry.visible
          }))
          : []),
        candidates: () => (functionSession
          ? functionSession.getIntersectionCandidates().map((c) => ({
            key: c.key,
            pairLabel: c.pairLabel,
            sources: c.sources.slice(),
            i: c.i,
            j: c.j,
            pointIndex: c.pointIndex,
            x: c.x,
            y: c.y,
            approxX: c.approxX,
            approxY: c.approxY,
            displayX: c.displayX,
            displayY: c.displayY,
            kind: c.kind,
            specOk: !!c.spec
          }))
          : []),
        selectedKey: () => (functionSession ? functionSession.getSelectedIntersectionKey() : null),
        preview: () => {
          if (!functionPanel || typeof functionPanel.getPreviewState !== 'function') return null;
          const stateObj = functionPanel.getPreviewState();
          if (!stateObj) return null;
          if (!stateObj.ok) {
            return { ok: false, key: stateObj.key || null, error: stateObj.error || null };
          }
          const p = stateObj.preview;
          return {
            ok: true,
            key: p.key,
            name: p.name,
            x: p.x,
            y: p.y,
            exactXText: p.exactXText,
            exactYText: p.exactYText,
            displayText: p.displayText,
            approxText: p.approxText,
            warnings: p.warnings.slice(),
            disclaimer: p.disclaimer
          };
        }
      }
    };

    window.__geo = {
      state,
      computePositions,
      buildAngleCandidates,
      buildEdges,
      fitView,
      refresh,
      api: window.GeoApp,
      core: window.GeoCore,
      actions: actionEngine,
      dsl: window.GeoDSL,
      nl: window.GeoNL,
      nlActions: window.GeoNLActions,
      guide: window.GeoGuide,
      intel: window.GeoIntel,
      codegen: window.GeoPython,
      exact: window.GeoExact,
      presets: window.GeoPresets,
      uiMeta: window.GeoUiMeta,
      history: window.GeoHistory,
      storage: window.GeoStorage,
      validation: () => validationState,
      functions: functionSession,
      functionPanel: functionPanel,
      functionRender: FN_RENDER
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
