/* NL2Geometry 自然语言解析模块：归一化、场景解析、通用规则与中间语义结构 */
(function (root, factory) {
  const core = root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null);
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoNL = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  const VERSION = '1.0.0';

  const SHAPE_LABELS = {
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

  const QUAD_LABEL_TYPES = {
    长方形: 'rectangle',
    矩形: 'rectangle',
    正方形: 'square',
    平行四边形: 'parallelogram',
    菱形: 'rhombus',
    直角梯形: 'rightTrapezoid',
    等腰梯形: 'isoscelesTrapezoid',
    梯形: 'trapezoid'
  };

  function triangleCommandLabel(rawLabel, names, body) {
    if (rawLabel === '等边三角形' || rawLabel === '正三角形') return '等边三角形';
    const rightVertices = [];
    const rightRe = /∠([A-Z])([A-Z])([A-Z])=90(?:\.0+)?°?/g;
    let m;
    while ((m = rightRe.exec(body))) rightVertices.push(m[2]);
    const apexes = [];
    const eqRe = /([A-Z]{2})=([A-Z]{2})/g;
    while ((m = eqRe.exec(body))) {
      if (!/^[A-Z]{2}$/.test(m[1]) || !/^[A-Z]{2}$/.test(m[2])) continue;
      const common = m[1].split('').filter((ch) => m[2].includes(ch));
      if (common.length === 1 && names.includes(common[0])) apexes.push(common[0]);
    }
    const rightAtFirst = !rightVertices.length || rightVertices.includes(names[0]);
    const rightAtSecond = !rightVertices.length || rightVertices.includes(names[1]);
    const apexAtFirst = !apexes.length || apexes.includes(names[0]);
    if (rawLabel === '直角三角形') return rightAtSecond ? '直角三角形' : '三角形';
    if (rawLabel === '等腰直角三角形') {
      if (rightAtFirst && apexAtFirst) return '等腰直角三角形';
      return apexAtFirst ? '等腰三角形' : '三角形';
    }
    if (rawLabel === '等腰三角形') return apexAtFirst ? '等腰三角形' : '三角形';
    return '三角形';
  }

  const UNSUPPORTED_PATTERNS = [
    { re: /折叠|翻折/, label: '折叠', blocking: false, reason: '折叠变换未自动构造' },
    { re: /旋转|平移|对称/, label: '图形变换', blocking: false, reason: '旋转、平移或对称变换未自动构造' },
    { re: /切线|切点|相切/, label: '切线关系', blocking: true, reason: '切线与切点关系暂未支持' },
    { re: /内心|外心|重心|垂心/, label: '特殊心', blocking: true, reason: '内心、外心、重心或垂心暂未支持' },
    { re: /相似|全等/, label: '相似/全等', blocking: true, reason: '相似或全等关系暂未支持' },
    { re: /面积|周长/, label: '面积/周长', blocking: false, reason: '面积或周长计算未作为构造条件处理' },
    { re: /求证|证明/, label: '证明目标', blocking: false, reason: '证明目标未被当作构造条件' },
    { re: /最大值|最小值|取值范围/, label: '最值/范围', blocking: true, reason: '最值或取值范围问题暂未支持' }
  ];

  function defaultParseNumber(raw) {
    if (!GeoCore) return { ok: false, value: NaN, exact: String(raw), error: '几何核心未加载' };
    const parsed = GeoCore.parseNumber(raw);
    if (!parsed.ok) {
      return { ok: false, value: NaN, exact: String(raw), error: parsed.error };
    }
    return { ok: true, value: parsed.value, exact: parsed.exact };
  }

  function defaultFormat(value, digits) {
    if (!GeoCore) return String(value);
    return GeoCore.formatNumber(value, digits == null ? 2 : digits);
  }

  function pushUnique(list, item, key) {
    const k = key || ((x) => `${x.kind || ''}|${x.name || ''}|${x.label || ''}`);
    if (!list.some((x) => k(x) === k(item))) list.push(item);
  }

  function addPointObject(objects, name, detail) {
    pushUnique(objects, {
      kind: 'point',
      name,
      label: `点 ${name}`,
      detail: detail || '已存在或由构造自动创建'
    }, (x) => x.kind + '|' + x.name);
  }

  function addCondition(conditions, kind, label, extra) {
    pushUnique(conditions, Object.assign({
      kind,
      label
    }, extra || {}), (x) => x.kind + '|' + x.label);
  }

  function describeGenericCommand(cmd) {
    const objects = [];
    const conditions = [];
    let m;
    if ((m = cmd.match(/^(等腰直角三角形|等腰三角形|等边三角形|正三角形|直角三角形|三角形)([A-Z]{3})$/))) {
      const special = m[1] !== '三角形';
      objects.push({
        kind: 'polygon',
        name: m[2],
        label: `${m[1]} ${m[2]}`,
        detail: special ? '带特殊形状条件的三角形' : '三角形'
      });
      if (special) {
        const type = m[1] === '等腰直角三角形' ? 'isoscelesRightTriangle'
          : m[1] === '等腰三角形' ? 'isoscelesTriangle'
            : (m[1] === '等边三角形' || m[1] === '正三角形') ? 'equilateralTriangle'
              : 'rightTriangle';
        addCondition(conditions, 'shape', `${m[1]} ${m[2]}`, { shapeType: type });
      }
      m[2].split('').forEach((n) => addPointObject(objects, n));
    } else if ((m = cmd.match(/^(长方形|矩形|正方形|平行四边形|菱形|直角梯形|等腰梯形|梯形)([A-Z]{4})$/))) {
      const label = m[1] === '矩形' ? '长方形' : m[1];
      objects.push({
        kind: 'polygon',
        name: m[2],
        label: `${label} ${m[2]}`,
        detail: '四边形'
      });
      addCondition(conditions, 'shape', `${label} ${m[2]}`, { shapeType: QUAD_LABEL_TYPES[m[1]] });
      m[2].split('').forEach((n) => addPointObject(objects, n));
    } else if ((m = cmd.match(/^中点([A-Z])([A-Z])([A-Z])$/))) {
      addPointObject(objects, m[1], `${m[2]}${m[3]} 的中点`);
      addCondition(conditions, 'midpoint', `${m[1]} 是 ${m[2]}${m[3]} 的中点`, { refs: [m[2], m[3], m[1]] });
    } else if ((m = cmd.match(/^垂足([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
      addPointObject(objects, m[1], `${m[2]} 到 ${m[3]}${m[4]} 的垂足`);
      addCondition(conditions, 'perpendicular', `${m[2]}${m[1]} ⊥ ${m[3]}${m[4]}`, { refs: [m[2], m[1], m[3], m[4]] });
    } else if ((m = cmd.match(/^交点([A-Z])([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
      addPointObject(objects, m[1], `${m[2]}${m[3]} 与 ${m[4]}${m[5]} 的交点`);
      addCondition(conditions, 'intersection', `${m[1]} = ${m[2]}${m[3]} ∩ ${m[4]}${m[5]}`, { refs: [m[2], m[3], m[4], m[5], m[1]] });
    } else if ((m = cmd.match(/^动点([A-Z])在圆([A-Z])上$/))) {
      addPointObject(objects, m[1], `圆 ${m[2]} 上的动点`);
      addCondition(conditions, 'point-on-circle', `${m[1]} 在圆 ${m[2]} 上`, { refs: [m[1], m[2]] });
    } else if ((m = cmd.match(/^动点([A-Z])在(线段|直线|射线)([A-Z])([A-Z])上$/))) {
      addPointObject(objects, m[1], `${m[3]}${m[4]} 上的动点`);
      addCondition(conditions, 'point-on-line', `${m[1]} 在${m[2]} ${m[3]}${m[4]} 上`, { refs: [m[1], m[3], m[4]] });
    } else if ((m = cmd.match(/^(线段|直线|射线)([A-Z])([A-Z])$/))) {
      objects.push({
        kind: m[1] === '线段' ? 'segment' : m[1] === '直线' ? 'line' : 'ray',
        name: m[2] + m[3],
        label: `${m[1]} ${m[2]}${m[3]}`,
        detail: '由两个点确定'
      });
      addPointObject(objects, m[2]);
      addPointObject(objects, m[3]);
    } else if ((m = cmd.match(/^圆([A-Z])(.+)$/))) {
      objects.push({
        kind: 'circle',
        name: m[1],
        label: `圆 ${m[1]}`,
        detail: `半径 ${m[2]}`
      });
      addPointObject(objects, m[1], '圆心');
    } else if ((m = cmd.match(/^弧([A-Z])([A-Z])=弧([A-Z])([A-Z])$/))) {
      addCondition(conditions, 'equal-arc', `弧${m[1]}${m[2]} = 弧${m[3]}${m[4]}`);
    } else if ((m = cmd.match(/^([A-Z])([A-Z])=([A-Z])([A-Z])$/))) {
      addCondition(conditions, 'equal-length', `${m[1]}${m[2]} = ${m[3]}${m[4]}`);
      [m[1], m[2], m[3], m[4]].forEach((n) => addPointObject(objects, n));
    } else if ((m = cmd.match(/^([A-Z])([A-Z])=(.+)$/))) {
      addCondition(conditions, 'distance', `${m[1]}${m[2]} = ${m[3]}`, { value: m[3] });
      addPointObject(objects, m[1]);
      addPointObject(objects, m[2]);
    } else if ((m = cmd.match(/^已知角∠([A-Z])([A-Z])([A-Z])=(.+)$/))) {
      addCondition(conditions, 'angle', `∠${m[1]}${m[2]}${m[3]} = ${m[4]}`);
      [m[1], m[2], m[3]].forEach((n) => addPointObject(objects, n));
    }
    return { objects, conditions };
  }

  function describeResult(result, s) {
    const objects = [];
    const conditions = [];
    if (result.kind === 'inscribed') {
      ['A', 'B', 'C', 'D', 'E', 'F'].forEach((n) => addPointObject(objects, n, '内接图形顶点'));
      objects.push({ kind: 'polygon', name: 'ABC', label: '等腰直角三角形 ABC', detail: 'AB=AC，∠A=90°' });
      objects.push({ kind: 'segment', name: 'DE', label: '线段 DE', detail: '内接三角形边' });
      objects.push({ kind: 'segment', name: 'EF', label: '线段 EF', detail: '内接三角形边' });
      objects.push({ kind: 'segment', name: 'FD', label: '线段 FD', detail: '内接三角形边' });
      addCondition(conditions, 'length', `AB = AC = ${result.LExact || result.L}`, { value: result.L });
      addCondition(conditions, 'angle', '∠A = 90°', { value: 90 });
      addCondition(conditions, 'point-on-segment', 'D ∈ AB、E ∈ BC、F ∈ CA');
      addCondition(conditions, 'angle', '∠EDF = 90°', { value: 90 });
      addCondition(conditions, 'angle', '∠EFD = 30°', { value: 30 });
      addCondition(conditions, 'parameter', 'AD 为自由参数（1 个自由度）');
      return { objects, conditions };
    }
    if (result.kind === 'chord') {
      const names = result.names || [];
      names.forEach((n, i) => addPointObject(objects, n, ['圆心', '弦端点', '弦端点', '半径端点', '垂足'][i] || '构造点'));
      if (names.length === 5) {
        objects.push({ kind: 'circle', name: names[0], label: `圆 ${names[0]}`, detail: `半径 ${result.radiusText}` });
        objects.push({ kind: 'segment', name: names[1] + names[2], label: `弦 ${names[1]}${names[2]}`, detail: `长度 ${result.chordText}` });
        objects.push({ kind: 'segment', name: names[0] + names[3], label: `半径 ${names[0]}${names[3]}`, detail: `长度 ${result.radiusText}` });
        addCondition(conditions, 'distance', `${names[1]}${names[2]} = ${result.chordText}`, { value: result.chordText });
        addCondition(conditions, 'distance', `${names[0]}${names[3]} = ${result.radiusText}`, { value: result.radiusText });
        addCondition(conditions, 'perpendicular', `${names[0]}${names[3]} ⊥ ${names[1]}${names[2]} 于 ${names[4]}`);
      }
      return { objects, conditions };
    }
    for (const cmd of result.commands || []) {
      const d = describeGenericCommand(cmd);
      d.objects.forEach((o) => pushUnique(objects, o, (x) => x.kind + '|' + (x.name || x.label)));
      d.conditions.forEach((c) => pushUnique(conditions, c, (x) => x.kind + '|' + x.label));
    }
    const letters = new Set();
    for (const cmd of result.commands || []) {
      for (const ch of cmd.match(/[A-Z]/g) || []) letters.add(ch);
    }
    letters.forEach((n) => {
      if (!objects.some((o) => o.kind === 'point' && o.name === n)) addPointObject(objects, n);
    });
    return { objects, conditions };
  }

  function sentenceContaining(text, re) {
    const parts = String(text || '').split(';').map((x) => x.trim()).filter(Boolean);
    const hit = parts.find((x) => re.test(x));
    return hit || String(text || '').trim();
  }

  function stripConclusions(text) {
    return String(text || '')
      .replace(/(?:求证|证明)[^;]*(?:;|$)/g, ';')
      .replace(/(?:^|;)求[^;]*(?=;|$)/g, ';');
  }

  function findUnresolved(result, s) {
    const items = [];
    const add = (text, reason, blocking) => {
      const key = text + '|' + reason;
      if (items.some((x) => x.text + '|' + x.reason === key)) return;
      items.push({ text, reason, blocking: !!blocking });
    };

    for (const p of UNSUPPORTED_PATTERNS) {
      if (p.re.test(s)) {
        add(sentenceContaining(s, p.re), p.reason, p.blocking);
      }
    }

    if (result.kind === 'generic' && !result.hasError) {
      const body = stripConclusions(s);
      const commands = result.commands || [];
      const eqBody = body.replace(/∠[A-Z]{3}=[^,;]+/g, '');
      let m;
      const eqRe = /([A-Z]{2})=([0-9√π./+\-]+)/g;
      while ((m = eqRe.exec(eqBody))) {
        const cmd = `${m[1]}=${m[2]}`;
        if (!commands.includes(cmd)) {
          add(cmd, '长度条件未被识别或未进入构造计划', true);
        }
      }
      const angRe = /∠([A-Z])([A-Z])([A-Z])=([0-9.]+)°?/g;
      while ((m = angRe.exec(body))) {
        const label = `∠${m[1]}${m[2]}${m[3]}=${m[4]}°`;
        if (!commands.some((c) => c.startsWith(`已知角${label}`))) {
          add(label, '角度条件未被识别或未进入构造计划', true);
        }
      }
      const shortAngleRe = /∠([A-Z])(?==)/g;
      while ((m = shortAngleRe.exec(body))) {
        if (!commands.some((c) => c.includes(`∠${m[1]}`))) {
          add(`∠${m[1]}`, '角的顶点或边不完整，无法确定角度条件', true);
        }
      }
      if (/⊥/.test(body) && !commands.some((c) => c.startsWith('垂足'))) {
        add(sentenceContaining(s, /⊥/), '垂直关系未被识别为垂足构造', true);
      }
      if (/∥|平行/.test(body) && !commands.some((c) => c.includes('平行'))) {
        add(sentenceContaining(s, /∥|平行/), '平行关系暂未进入构造计划', true);
      }
    }

    const knownClause = /三角形|等腰|直角|等边|圆|弦|半径|中点|垂足|连接|线段|直线|射线|动点|在线段|在直线|在射线|在圆|∠|弧|⊥|∥|平行|垂直|=|长方形|正方形|平行四边形|菱形|梯形|如图/;
    if (result.kind !== 'inscribed' && result.kind !== 'chord') {
      for (const sentence of String(s || '').split(';').map((x) => x.trim()).filter(Boolean)) {
        if (UNSUPPORTED_PATTERNS.some((p) => p.re.test(sentence))) continue;
        if (knownClause.test(sentence)) continue;
        const hasMath = /[A-Z]|∠|=|⊥|∥|[0-9]/.test(sentence);
        add(sentence, hasMath ? '该句未被识别为可执行的几何条件' : '该段文字未参与构造', hasMath);
      }
    }
    return items;
  }

  function finalize(result, s) {
    const out = result || {};
    out.recognized = out.recognized || describeResult(out, s);
    out.unresolved = out.unresolved || findUnresolved(out, s);
    out.hasBlocker = !!out.unresolved.some((x) => x.blocking);
    out.warnings = (out.statements || []).filter((x) => x.tone === 'warn').map((x) => x.text);
    return out;
  }

  function create(options) {
    const env = Object.assign({
      parseNumber: defaultParseNumber,
      format: defaultFormat
    }, options || {});

    function normalizeNlText(text) {
      let s = String(text || '')
        .replace(/\r/g, '')
        .replace(/[，,]/g, ',')
        .replace(/[。；;]/g, ';')
        .replace(/：/g, ':')
        .replace(/（/g, '(')
        .replace(/）/g, ')')
        .replace(/\s+/g, '')
        .replace(/sqrt/gi, '√')
        .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .replace(/．/g, '.')
        .replace(/[a-z]/g, (ch) => ch.toUpperCase())
        .replace(/Rt△/gi, '直角三角形')
        .replace(/△/g, '三角形')
        .replace(/[⊙☉]/g, '圆')
        .replace(/⌒/g, '弧')
        .replace(/角([A-Z])/g, '∠$1')
        .replace(/度/g, '°')
        .replace(/垂直/g, '⊥')
        .replace(/平行(?!四边形)/g, '∥')
        .replace(/等于/g, '=')
        .replace(/π|pi/gi, 'π');
      s = s.replace(/∠([A-Z])=∠([A-Z])([A-Z])([A-Z])=([^,;]+)/g,
        (m, a, b, c, d, val) => `∠${a}=${val},∠${b}${c}${d}=${val}`);
      return s;
    }

    function resolveNlAngleShorthand(s) {
      const tri = s.match(/(?:直角)?三角形([A-Z])([A-Z])([A-Z])/);
      if (!tri) return s;
      const [a, b, c] = [tri[1], tri[2], tri[3]];
      let out = s;
      for (const [v, n1, n2] of [[a, b, c], [b, a, c], [c, a, b]]) {
        out = out.replace(new RegExp(`∠${v}(?==)`, 'g'), `∠${n1}${v}${n2}`);
      }
      return out;
    }

    function nlAngleList(s) {
      const out = [];
      const re = /∠([A-Z])([A-Z])([A-Z])=([^,;°]+)°?/g;
      let m;
      while ((m = re.exec(s))) {
        const parsed = env.parseNumber(m[4]);
        out.push({
          a: m[1], v: m[2], b: m[3],
          value: parsed.ok ? parsed.value : NaN,
          exact: parsed.ok ? parsed.exact : m[4]
        });
      }
      return out;
    }

    function nlAngleContradiction(angles) {
      const groups = {};
      for (const a of angles) {
        if (!Number.isFinite(a.value)) continue;
        const key = [a.a, a.v, a.b].sort().join('');
        if (!groups[key]) groups[key] = [];
        groups[key].push(a);
      }
      for (const key of Object.keys(groups)) {
        const list = groups[key];
        if (list.length < 2) continue;
        const sum = list.reduce((t, a) => t + a.value, 0);
        if (sum >= 180 - 1e-6) {
          const parts = list.map((a) => `∠${a.a}${a.v}${a.b}=${a.exact}°`).join('、');
          return `三角形 ${key} 的角度和已达到 180°（${parts}），无法构成非退化三角形。`;
        }
      }
      return null;
    }

    function parseInscribedNl(s, angles) {
      const tri = s.match(/(?:等腰直角三角形|直角三角形|三角形)([A-Z])([A-Z])([A-Z])/);
      if (!tri) return null;
      const vertices = [tri[1], tri[2], tri[3]];
      if (vertices.join('') !== 'ABC') return null;
      if (!/AB=AC/.test(s)) return null;
      const rightAtFirst = angles.some((a) => a.v === vertices[0] && Math.abs(a.value - 90) < 0.01);
      if (!rightAtFirst && !/等腰直角三角形/.test(s)) return null;
      const lengthMatch = s.match(/AB=([0-9√π./+\-]+)/);
      const L = lengthMatch ? env.parseNumber(lengthMatch[1]) : null;
      if (!L || !L.ok || !(L.value > 0)) return null;

      let mapping = null;
      const pm = s.match(/([A-Z])[、,]([A-Z])[、,]([A-Z])分别在([A-Z]{2})[、,]([A-Z]{2})[、,]([A-Z]{2})上/);
      if (pm) {
        mapping = [[pm[1], pm[4]], [pm[2], pm[5]], [pm[3], pm[6]]];
      } else if (/D[、,]E[、,]F/.test(s) && /三边/.test(s)) {
        mapping = [['D', 'AB'], ['E', 'BC'], ['F', 'CA']];
      }
      if (!mapping) return null;
      const map = Object.fromEntries(mapping);
      if (map.D !== 'AB' || map.E !== 'BC' || map.F !== 'CA') {
        return {
          hasError: true,
          error: '当前约束求解器按 D∈AB、E∈BC、F∈CA 处理；其他边的对应关系暂未支持。',
          statements: [{ tone: 'err', text: '点的边对应关系超出当前支持范围。' }]
        };
      }

      const atD = angles.find((a) => a.v === 'D');
      const atF = angles.find((a) => a.v === 'F');
      if (!atD || !atF) return null;
      if (Math.abs(atD.value - 90) > 0.01 || Math.abs(atF.value - 30) > 0.01) {
        return {
          hasError: true,
          error: '当前求解器支持 ∠EDF=90°、∠EFD=30° 的内接 30-60-90 情形。',
          statements: [
            { tone: 'ok', text: `识别到等腰直角三角形 ABC，AB=AC=${L.exact}，∠A=90°。` },
            { tone: 'ok', text: '识别到 D∈AB、E∈BC、F∈CA。' },
            { tone: 'err', text: `角度条件为 ∠EDF=${atD.exact}°、∠EFD=${atF.exact}°，暂未匹配当前求解器。` }
          ]
        };
      }

      const dMin = L.value * (2 - Math.sqrt(3));
      const dMax = L.value * ((3 - Math.sqrt(3)) / 2);
      const dDefault = L.value / 2;
      return {
        kind: 'inscribed',
        L: L.value,
        LExact: L.exact,
        hasError: false,
        params: [{
          id: 'd', label: 'AD', min: dMin, max: dMax,
          step: (dMax - dMin) / 200, value: dDefault
        }],
        statements: [
          { tone: 'ok', text: `识别到等腰直角三角形 ABC：AB=AC=${L.exact}，∠A=90°。` },
          { tone: 'ok', text: '识别到 D∈AB、E∈BC、F∈CA。' },
          { tone: 'ok', text: '识别到 ∠EDF=90°，∠EFD=30°（DEF 为 30-60-90 三角形）。' },
          { tone: 'warn', text: '约束求解：AD 未被唯一确定，自由度 1；可拖动下方 AD 滑块选择图形。' }
        ]
      };
    }

    function parseChordNl(s) {
      let center = null;
      let radiusText = null;
      let m = s.match(/圆([A-Z])的?半径(?:为|=)?([^,;]+)/);
      if (m) {
        center = m[1];
        radiusText = m[2];
      }
      m = s.match(/以([A-Z])为圆心,?(?:半径(?:为|=)?)?([^,;]+)作圆/);
      if (m) {
        center = m[1];
        radiusText = m[2];
      }

      const chordM = s.match(/([A-Z])([A-Z])是圆([A-Z])(?:上)?的?弦/);
      if (!chordM) return null;
      const A = chordM[1];
      const B = chordM[2];
      if (!center) center = chordM[3];

      const lm = s.match(new RegExp(`${A}${B}=([^,;]+)`));
      if (!lm) return null;
      const chordText = lm[1];

      let rp = s.match(/半径([A-Z])([A-Z])/);
      if (!rp) rp = s.match(/([A-Z])([A-Z])是(?:圆[A-Z]的)?半径/);
      if (!rp) return null;
      const C = rp[2];
      if (!center) center = rp[1];
      if (!radiusText) {
        const rm = s.match(new RegExp(`${rp[1]}${rp[2]}=([^,;]+)`));
        if (rm) radiusText = rm[1];
      }

      const pp = s.match(/([A-Z])([A-Z])⊥([A-Z])([A-Z])于([A-Z])/);
      if (!pp) return null;
      const foot = pp[5];
      if (!center || !radiusText || !C) return null;
      const radiusPairOk = (pp[1] === center && pp[2] === C) || (pp[1] === C && pp[2] === center);
      const chordPairOk = (pp[3] === A && pp[4] === B) || (pp[3] === B && pp[4] === A);
      if (!radiusPairOk || !chordPairOk) return null;
      const clean = (t) => String(t).replace(/(?:cm|厘米)$/i, '').trim();
      const rt = clean(radiusText);
      const lt = clean(chordText);
      const R = env.parseNumber(rt);
      const L = env.parseNumber(lt);
      if (!R.ok) {
        return { hasError: true, error: `半径 ${rt}：${R.error}`, statements: [] };
      }
      if (!L.ok) {
        return { hasError: true, error: `弦长 ${lt}：${L.error}`, statements: [] };
      }
      if (!(R.value > 0) || !(L.value > 0)) {
        return { hasError: true, error: '半径和弦长都要大于 0。', statements: [] };
      }
      if (L.value >= 2 * R.value - 1e-9) {
        return {
          hasError: true,
          error: '弦长必须小于直径，当前条件无法构成该弦。',
          statements: [{ tone: 'err', text: `弦长 ${L.exact} ≥ 直径 ${env.format(2 * R.value)}。` }]
        };
      }
      return {
        kind: 'chord',
        hasError: false,
        radiusText: rt,
        chordText: lt,
        radiusValue: R.value,
        chordValue: L.value,
        names: [center, A, B, C, foot],
        statements: [
          { tone: 'ok', text: `识别到圆 ${center}，半径 ${R.exact}。` },
          { tone: 'ok', text: `识别到弦 ${A}${B}=${L.exact}。` },
          { tone: 'ok', text: `识别到半径 ${center}${C}⊥${A}${B} 于 ${foot}。` }
        ]
      };
    }

    function parseGenericNl(s) {
      const commands = [];
      const statements = [];
      const add = (cmd) => {
        if (!cmd || commands.includes(cmd)) return;
        commands.push(cmd);
        statements.push({ tone: 'ok', text: `将执行：${cmd}` });
      };
      if (/折叠|翻折|旋转|平移|对称|切线|切点|内心|外心|重心|相似|全等|面积|求证|证明/.test(s)) {
        statements.push({
          tone: 'warn',
          text: '识别到证明、变换或圆的位置关系；当前自然语言构造只生成可确定的图形，不自动完成证明、折叠、旋转或切线求解。'
        });
      }
      if (/速度|每秒|cm\/s|厘米\/秒|运动时间/.test(s)) {
        statements.push({ tone: 'warn', text: '识别到速度/时间信息；当前只构造动点所在线段，不计算运动时间或面积。' });
      }

      const body = stripConclusions(s);
      let m;
      const triM = body.match(/(等腰直角三角形|等边三角形|正三角形|等腰三角形|直角三角形|三角形)([A-Z]{3})/);
      let isoPair = null;
      if (triM) {
        const [v0, v1] = [triM[2][0], triM[2][1]];
        isoPair = `${v0}${v1}=${v0}${triM[2][2]}`;
        if (triM[1] === '三角形') {
          if (body.includes(isoPair)) add(`等腰三角形${triM[2]}`);
          else add(`三角形${triM[2]}`);
        } else {
          add(`${triangleCommandLabel(triM[1], triM[2], body)}${triM[2]}`);
        }
      }

      const quadM = body.match(/(等腰梯形|直角梯形|平行四边形|长方形|矩形|正方形|菱形|梯形)([A-Z]{4})/);
      if (quadM) {
        const label = quadM[1] === '矩形' ? '长方形' : quadM[1];
        add(`${label}${quadM[2]}`);
      }

      if ((m = body.match(/动点([A-Z])从点?[A-Z]出发.*?沿(?:边|线段)?([A-Z])([A-Z])/))) {
        add(`动点${m[1]}在线段${m[2]}${m[3]}上`);
      } else if ((m = body.match(/([A-Z])是([A-Z])([A-Z])上一动点/))) {
        add(`动点${m[1]}在线段${m[2]}${m[3]}上`);
      }

      if ((m = body.match(/以([A-Z])为圆心,?(?:半径(?:为|=)?)?([^,;]+)作圆/))) add(`圆${m[1]}${m[2]}`);
      else if ((m = body.match(/圆([A-Z])的?半径(?:为|=)?([^,;]+)/))) add(`圆${m[1]}${m[2]}`);

      if ((m = body.match(/(?:点)?([A-Z])(?:是|为)([A-Z])([A-Z])(?:边(?:上)?)?的?中点/))) {
        add(`中点${m[1]}${m[2]}${m[3]}`);
      } else if ((m = body.match(/(?:点)?([A-Z])(?:在|为|是)([A-Z])([A-Z])(?:边)?上(?:一点)?/))) {
        add(`动点${m[1]}在线段${m[2]}${m[3]}上`);
      }

      let footPair = null;
      if ((m = body.match(/([A-Z])([A-Z])⊥([A-Z])([A-Z])于([A-Z])/))) {
        const from = m[1];
        const end = m[2];
        const foot = m[5];
        add(`垂足${foot}${from}${m[3]}${m[4]}`);
        footPair = from + end;
      } else if ((m = body.match(/([A-Z])([A-Z])⊥([A-Z])([A-Z])[,;]?垂足(?:为)?([A-Z])/))) {
        const from = m[1];
        const end = m[2];
        const foot = m[5];
        add(`垂足${foot}${from}${m[3]}${m[4]}`);
        footPair = from + end;
      }
      if (footPair) add(`线段${footPair}`);

      if ((m = body.match(/连接([A-Z])([A-Z])/))) add(`线段${m[1]}${m[2]}`);
      const nonAngleBody = body.replace(/∠[A-Z]{3}=[^,;]+/g, '');
      const eq = nonAngleBody.match(/([A-Z]{2})=([A-Z]{2})/);
      if (eq && !(isoPair && eq[0] === isoPair)) add(`${eq[1]}=${eq[2]}`);
      const lenRe = /([A-Z]{2})=([0-9√π./+\-]+)/g;
      while ((m = lenRe.exec(nonAngleBody))) {
        if (!(isoPair && m[0] === isoPair)) add(`${m[1]}=${m[2]}`);
      }
      const angRe = /∠([A-Z])([A-Z])([A-Z])=([0-9.]+)°?/g;
      while ((m = angRe.exec(body))) {
        add(`已知角∠${m[1]}${m[2]}${m[3]}=${m[4]}°`);
      }

      if (!commands.length) {
        return {
          hasError: true,
          error: '暂未识别这段描述。当前支持弦与垂径、内接 30-60-90，以及三角形、圆、中点、垂足、连线、点在线段上等简单语句。',
          statements: [...statements, { tone: 'err', text: '未找到可执行的对象或关系。' }]
        };
      }
      return { kind: 'generic', hasError: false, commands, statements };
    }

    function parse(text) {
      const normalized = resolveNlAngleShorthand(normalizeNlText(text));
      if (!normalized) {
        return finalize({ hasError: true, error: '请先输入图形描述。', statements: [] }, '');
      }
      const angles = nlAngleList(normalized);
      const contradiction = nlAngleContradiction(angles);
      if (contradiction) {
        return finalize({
          hasError: true,
          error: contradiction,
          statements: [
            ...angles.map((a) => ({ tone: 'ok', text: `识别到 ∠${a.a}${a.v}${a.b}=${a.exact}°` })),
            { tone: 'err', text: contradiction }
          ]
        }, normalized);
      }
      const inscribed = parseInscribedNl(normalized, angles);
      if (inscribed) return finalize(inscribed, normalized);
      const chord = parseChordNl(normalized);
      if (chord) return finalize(chord, normalized);
      return finalize(parseGenericNl(normalized), normalized);
    }

    return {
      version: VERSION,
      normalizeText: normalizeNlText,
      parse,
      describeCommand: describeGenericCommand
    };
  }

  return {
    VERSION,
    create,
    defaultParseNumber,
    defaultFormat,
    describeCommand: describeGenericCommand,
    UNSUPPORTED_PATTERNS
  };
});
