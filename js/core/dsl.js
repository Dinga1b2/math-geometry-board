/* NL2Geometry 命令 DSL：Tokenizer -> Parser -> Semantic Analyzer -> Action */
(function (root, factory) {
  const api = factory(root.GeoCore || (typeof require === 'function' ? require('./geo-core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoDSL = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  // 统一 EPS：与 GeoCore.EPS 同源，避免各模块各用一套误差阈值
  const EPS = (GeoCore && Number.isFinite(GeoCore.EPS)) ? GeoCore.EPS : 1e-9;

  const COMMANDS = {
    point: { usage: 'point A 0 0', desc: '创建定点，可只写点名自动放点' },
    freepoint: { usage: 'point P free 1 2', desc: '创建自由动点' },
    segment: { usage: 'segment AB', desc: '连接两个已存在的点' },
    line: { usage: 'line AB', desc: '创建直线 AB' },
    ray: { usage: 'ray AB', desc: '创建射线 AB' },
    circle: { usage: 'circle O 5', desc: '以已存在的点 O 为圆心创建圆' },
    triangle: { usage: 'triangle ABC', desc: '用三个已存在的点创建三角形' },
    polygon: { usage: 'polygon ABCD', desc: '用多个已存在的点创建多边形' },
    midpoint: { usage: 'midpoint D AB', desc: '创建 AB 的中点 D' },
    intersection: { usage: 'intersection E AB CD', desc: '创建直线 AB 与 CD 的交点 E' },
    foot: { usage: 'foot E D AB', desc: '从 D 向 AB 作垂线，垂足为 E' },
    distance: { usage: 'distance AB 5', desc: '设置线段 AB 的长度' },
    angle: { usage: 'angle ABC 60', desc: '设置 ∠ABC 的度数约束' },
    showangle: { usage: 'showangle ABC', desc: '在画布上显示 ∠ABC' },
    showlength: { usage: 'showlength AB', desc: '在画布上标注 AB 的长度' },
    parallel: { usage: 'parallel AB CD', desc: '记录 AB ∥ CD 的几何关系' },
    perpendicular: { usage: 'perpendicular AB CD', desc: '记录 AB ⊥ CD 的几何关系' },
    equal: { usage: 'equal AB CD', desc: '记录 AB = CD 的等长关系' },
    equalarc: { usage: 'equalarc AB CD', desc: '记录同圆上弧 AB = 弧 CD' },
    delete: { usage: 'delete A', desc: '删除点或线' },
    color: { usage: 'color AB red', desc: '设置对象颜色' },
    clear: { usage: 'clear', desc: '清空画布' }
  };

  const ALIASES = {
    p: 'point',
    seg: 'segment',
    tri: 'triangle',
    poly: 'polygon',
    mid: 'midpoint',
    intersect: 'intersection',
    length: 'distance',
    dist: 'distance',
    perp: 'perpendicular',
    para: 'parallel',
    del: 'delete',
    remove: 'delete',
    colour: 'color'
  };

  const COLOR_WORDS = {
    black: '#111111', 黑: '#111111', 黑色: '#111111',
    red: '#d32f2f', 红: '#d32f2f', 红色: '#d32f2f',
    orange: '#ef6c00', 橙: '#ef6c00', 橙色: '#ef6c00',
    yellow: '#f9a825', 黄: '#f9a825', 黄色: '#f9a825',
    green: '#2e7d32', 绿: '#2e7d32', 绿色: '#2e7d32',
    cyan: '#00838f', 青: '#00838f', 青色: '#00838f',
    blue: '#1565c0', 蓝: '#1565c0', 蓝色: '#1565c0',
    purple: '#6a1b9a', 紫: '#6a1b9a', 紫色: '#6a1b9a',
    brown: '#6d4c41', 棕: '#6d4c41', 棕色: '#6d4c41',
    gray: '#757575', grey: '#757575', 灰: '#757575', 灰色: '#757575'
  };

  const SHAPE_KEYWORDS = {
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

  const SHAPE_ALIAS = {
    righttriangle: 'rightTriangle',
    isoscelestriangle: 'isoscelesTriangle',
    isoscelesrighttriangle: 'isoscelesRightTriangle',
    equilateral: 'equilateralTriangle',
    equilateralTriangle: 'equilateralTriangle',
    rectangle: 'rectangle',
    square: 'square',
    parallelogram: 'parallelogram',
    rhombus: 'rhombus',
    trapezoid: 'trapezoid',
    righttrapezoid: 'rightTrapezoid',
    isoscelestrapezoid: 'isoscelesTrapezoid'
  };

  /* 中文命令到显式 Action 的映射：保证命令、自然语言、引导三种入口语义一致 */
  const CN_SHAPES = [
    ['等腰直角三角形', 'isoscelesRightTriangle'],
    ['等腰三角形', 'isoscelesTriangle'],
    ['等边三角形', 'equilateralTriangle'],
    ['正三角形', 'equilateralTriangle'],
    ['直角三角形', 'rightTriangle'],
    ['长方形', 'rectangle'],
    ['矩形', 'rectangle'],
    ['正方形', 'square'],
    ['平行四边形', 'parallelogram'],
    ['菱形', 'rhombus'],
    ['直角梯形', 'rightTrapezoid'],
    ['等腰梯形', 'isoscelesTrapezoid'],
    ['梯形', 'trapezoid']
  ];

  const CN_COLOR_SUFFIX = Object.keys(COLOR_WORDS)
    .filter((key) => key.length >= 1)
    .sort((a, b) => b.length - a.length);

  class DslError extends Error {
    constructor(message, token, hint) {
      super(message);
      this.token = token || null;
      this.column = token ? token.start + 1 : 1;
      this.hint = hint || '';
    }
  }

  function tokenize(line) {
    const tokens = [];
    let i = 0;
    const n = line.length;
    while (i < n) {
      const ch = line[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '#' || (ch === '/' && line[i + 1] === '/')) break;
      if (ch === '/' && line[i + 1] === '*') {
        const end = line.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        continue;
      }
      const start = i;
      if (/[A-Za-z_]/.test(ch)) {
        i++;
        while (i < n && /[A-Za-z_]/.test(line[i])) i++;
        tokens.push({ type: 'word', raw: line.slice(start, i), start });
        continue;
      }
      if (/[0-9.]/.test(ch) || ch === '√' || ch === 'π' ||
        ((ch === '-' || ch === '+') && /[0-9.√π]/.test(line[i + 1] || ''))) {
        let depth = 0;
        i++;
        while (i < n) {
          const c = line[i];
          if (c === '(') {
            depth++;
            i++;
            continue;
          }
          if (c === ')') {
            if (depth === 0) break;
            depth--;
            i++;
            continue;
          }
          if (depth === 0 && (/[\s,=°]/.test(c) || c === ';')) break;
          if (depth === 0 && (c === '+' || c === '-') && !/[0-9.√π(]/.test(line[i - 1] || '')) {
            // 允许 1+√2、-3/2 这类数值内部的符号
          }
          i++;
        }
        tokens.push({ type: 'number', raw: line.slice(start, i), start });
        continue;
      }
      if ('(),='.includes(ch)) {
        tokens.push({ type: 'symbol', raw: ch, start });
        i++;
        continue;
      }
      if (ch === '°' || ch === '度') {
        tokens.push({ type: 'symbol', raw: '°', start });
        i++;
        continue;
      }
      if (/[\u4e00-\u9fa5]/.test(ch)) {
        i++;
        while (i < n && /[\u4e00-\u9fa5]/.test(line[i])) i++;
        tokens.push({ type: 'word', raw: line.slice(start, i), start });
        continue;
      }
      i++;
      tokens.push({ type: 'symbol', raw: ch, start });
    }
    return tokens;
  }

  function isCjkLine(line) {
    return /[\u4e00-\u9fa5]/.test(line);
  }

  function convertChineseLine(line) {
    const s = line.trim();
    let m = s.match(/^点\s+([A-Za-z])\s+(.+)$/);
    if (m && !m[2].includes('(') && /[\s]/.test(m[2].trim())) {
      return `point ${m[1]} ${m[2]}`;
    }
    const rules = [
      [/^(?:距离|长度)\s+(.+)$/, 'distance '],
      [/^角度\s+(.+)$/, 'angle '],
      [/^平行\s+(.+)$/, 'parallel '],
      [/^垂直\s+(.+)$/, 'perpendicular '],
      [/^删除\s+(.+)$/, 'delete '],
      [/^颜色\s+(.+)$/, 'color '],
      [/^等长\s+(.+)$/, 'equal '],
      [/^等弧\s+(.+)$/, 'equalarc '],
      [/^显示角\s+(.+)$/, 'showangle '],
      [/^显示长度\s+(.+)$/, 'showlength ']
    ];
    for (const [re, prefix] of rules) {
      const hit = s.match(re);
      if (hit) return prefix + hit[1];
    }
    return null;
  }

  function cleanLine(rawLine) {
    const raw = String(rawLine == null ? '' : rawLine).replace(/\s+$/, '');
    if (!raw.trim()) return '';
    let cut = raw.indexOf('#');
    const slashes = raw.indexOf('//');
    if (slashes >= 0 && (cut < 0 || slashes < cut)) cut = slashes;
    let line = (cut >= 0 ? raw.slice(0, cut) : raw).replace(/\s+$/, '');
    line = line
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/，/g, ',')
      .replace(/[－—–−]/g, '-')
      .replace(/＋/g, '+');
    return line.trim() ? line : '';
  }

  /* 以下中文命令直接编译为显式 Action，不再进入旧式命令兼容层 */
  const NO_AUTO_POINTS = new Set([
    'setEqualArcs', 'createBisectorPoint', 'addRelation', 'showLength',
    'assertAngle',
    'setColor', 'movePoint', 'deletePoint', 'deleteShape',
    'deleteCondition', 'deleteConditionByKey', 'clear', 'legacy'
  ]);

  function referencedPointNames(action) {
    if (!action || typeof action !== 'object') return [];
    const names = [];
    const push = (value) => {
      if (typeof value === 'string' && value) names.push(value.toUpperCase());
    };
    switch (action.type) {
      case 'createPolygon':
      case 'setShape':
        (action.points || []).forEach(push);
        break;
      case 'createSegment':
      case 'createLine':
      case 'createRay':
      case 'setDistance':
      case 'showLength':
        push(action.a);
        push(action.b);
        break;
      case 'setEqualSegments':
      case 'setEqualArcs':
        push(action.a);
        push(action.b);
        push(action.c);
        push(action.d);
        break;
      case 'setAngle':
      case 'setGivenAngle':
      case 'assertAngle':
      case 'showAngle':
        push(action.a);
        push(action.v);
        push(action.b);
        break;
      case 'addRelation':
        push(action.a);
        push(action.b);
        push(action.c);
        push(action.d);
        break;
      case 'createCircle':
        push(action.center);
        break;
      case 'createMidpoint':
        push(action.a);
        push(action.b);
        break;
      case 'createIntersection':
        push(action.a);
        push(action.b);
        push(action.c);
        push(action.d);
        break;
      case 'createFoot':
        push(action.from);
        push(action.a);
        push(action.b);
        break;
      case 'createBisectorPoint':
        push(action.v);
        push(action.a);
        push(action.b);
        break;
      case 'createDynamicPoint':
        push(action.a);
        push(action.b);
        push(action.center);
        break;
      case 'chordPerpendicular':
        (action.names || []).forEach(push);
        break;
      default:
        break;
    }
    return [...new Set(names)];
  }

  function attachAutoPoints(action, ctx) {
    if (!action || !ctx || action.noAutoPoints === true || NO_AUTO_POINTS.has(action.type)) return action;
    const missing = referencedPointNames(action).filter((name) => !ctx.points.has(name));
    if (missing.length) action.autoPoints = [...new Set(missing)];
    return action;
  }

  function splitColorSuffix(compact) {
    for (const key of CN_COLOR_SUFFIX) {
      if (compact.length > key.length && compact.endsWith(key)) {
        return { text: compact.slice(0, -key.length), color: COLOR_WORDS[key] };
      }
    }
    return { text: compact, color: null };
  }

  function parseNumberText(raw) {
    const parsed = GeoCore.parseNumber(String(raw == null ? '' : raw).trim());
    if (!parsed.ok) throw new DslError(parsed.error, null, '支持 5、1.5、3/2、√5、2√3、π/2');
    return parsed;
  }

  function parseChineseAction(rawLine, ctx, lineNo) {
    const compact = String(rawLine || '')
      .replace(/\s+/g, '')
      .replace(/^Rt△/i, '直角三角形')
      .replace(/^△/, '三角形');
    if (!compact) return null;
    const colored = splitColorSuffix(compact);
    const s = colored.text;
    if (!s) return null;
    const colorable = ['createPoint', 'createFreePoint', 'createDynamicPoint', 'createSegment',
      'createLine', 'createRay', 'createPolygon', 'createCircle', 'setShape'];
    const act = (type, data) => {
      const action = Object.assign({ type, line: lineNo, column: 1 }, data);
      if (colored.color && colorable.includes(type)) action.color = colored.color;
      return attachAutoPoints(action, ctx);
    };
    let m;

    if ((m = s.match(/^垂径[（(]?(.+?)[,，](.+?)[)）]?$/))) {
      const R = parseNumberText(m[1]);
      const L = parseNumberText(m[2]);
      if (!(R.value > 0)) throw new DslError('半径必须大于 0', null);
      if (!(L.value > 0)) throw new DslError('弦长必须大于 0', null);
      if (L.value >= 2 * R.value - EPS) throw new DslError('弦长必须小于直径（2 × 半径）', null);
      return act('chordPerpendicular', { radius: R.exact || m[1], chord: L.exact || m[2] });
    }

    for (const [label, shapeType] of CN_SHAPES) {
      if (!s.startsWith(label)) continue;
      const rest = s.slice(label.length);
      const count = ['rightTriangle', 'isoscelesTriangle', 'isoscelesRightTriangle', 'equilateralTriangle']
        .includes(shapeType) ? 3 : 4;
      if (!new RegExp(`^[A-Za-z]{${count}}$`).test(rest)) continue;
      const pts = rest.toUpperCase().split('');
      if (new Set(pts).size !== pts.length) throw new DslError('顶点不能重名', null);
      return act('setShape', { shapeType, points: pts });
    }

    if ((m = s.match(/^(三角形|四边形|多边形)([A-Za-z]{3,8})$/))) {
      const names = m[2].toUpperCase().split('');
      if (m[1] === '三角形' && names.length !== 3) throw new DslError('三角形需要 3 个点', null);
      if (m[1] === '四边形' && names.length !== 4) throw new DslError('四边形需要 4 个点', null);
      if (new Set(names).size !== names.length) throw new DslError('多边形顶点不能重名', null);
      return act('createPolygon', { points: names, triangle: names.length === 3 });
    }

    if ((m = s.match(/^动点([A-Za-z])在(?:圆|圆形)([A-Za-z])(?:\(([^)]+)\))?上$/))) {
      const name = m[1].toUpperCase();
      const center = m[2].toUpperCase();
      if (name === center) throw new DslError('动点不能与圆心重名', null);
      const data = { name, mode: 'onCircle', center };
      // 可选「(半径)」用于在同心圆里明确指定，避免默认取第一个
      if (m[3] !== undefined) {
        const r = parseNumberText(m[3]);
        if (!r.ok) throw new DslError(`半径 ${m[3]}：${r.error}`, null);
        if (!(r.value > 0)) throw new DslError('半径必须大于 0', null);
        data.radius = r.value;
      }
      return act('createDynamicPoint', data);
    }
    if ((m = s.match(/^动点([A-Za-z])在直线([A-Za-z])([A-Za-z])上$/))) {
      return dynamicPointAction(m, 'onLine', act);
    }
    if ((m = s.match(/^动点([A-Za-z])在射线([A-Za-z])([A-Za-z])上$/))) {
      return dynamicPointAction(m, 'onRay', act);
    }
    if ((m = s.match(/^动点([A-Za-z])在(?:线段)?([A-Za-z])([A-Za-z])上$/))) {
      return dynamicPointAction(m, 'onSeg', act);
    }
    if ((m = s.match(/^动点([A-Za-z])(?:自由)?(?:\(([^,]+),([^,]+)\))?$/))) {
      const name = m[1].toUpperCase();
      if (m[2] !== undefined) {
        const px = parseNumberText(m[2]);
        const py = parseNumberText(m[3]);
        return act('createFreePoint', { name, x: px.value, y: py.value, exactX: px.exact, exactY: py.exact });
      }
      return act('createFreePoint', { name });
    }

    if ((m = s.match(/^中点([A-Za-z])([A-Za-z])([A-Za-z])$/))) {
      const name = m[1].toUpperCase();
      const a = m[2].toUpperCase();
      const b = m[3].toUpperCase();
      if (name === a || name === b) throw new DslError('中点不能与端点重名', null);
      if (a === b) throw new DslError('中点需要两个不同的点', null);
      return act('createMidpoint', { name, a, b });
    }
    if ((m = s.match(/^垂足([A-Za-z])([A-Za-z])([A-Za-z])([A-Za-z])$/))) {
      const name = m[1].toUpperCase();
      const from = m[2].toUpperCase();
      const a = m[3].toUpperCase();
      const b = m[4].toUpperCase();
      if ([name, from, a, b].some((n, i, arr) => arr.indexOf(n) !== i)) {
        throw new DslError('垂足不能与已知点重名', null);
      }
      return act('createFoot', { name, from, a, b });
    }
    if ((m = s.match(/^交点([A-Za-z])([A-Za-z])([A-Za-z])([A-Za-z])([A-Za-z])$/))) {
      const name = m[1].toUpperCase();
      const a = m[2].toUpperCase();
      const b = m[3].toUpperCase();
      const c = m[4].toUpperCase();
      const d = m[5].toUpperCase();
      if (new Set([name, a, b, c, d]).size !== 5) {
        throw new DslError('交点名称不能与已知点重复', null);
      }
      if (a === b || c === d) throw new DslError('交点的每条直线需要两个不同的点', null);
      if ([a, b].sort().join('') === [c, d].sort().join('')) {
        throw new DslError('两条直线不能是同一条', null);
      }
      return act('createIntersection', { name, a, b, c, d });
    }

    if ((m = s.match(/^(线段|连接|定线|线|直线|射线)([A-Za-z])([A-Za-z])$/))) {
      const a = m[2].toUpperCase();
      const b = m[3].toUpperCase();
      if (a === b) throw new DslError('需要两个不同的点', null);
      const type = m[1] === '直线' ? 'createLine' : m[1] === '射线' ? 'createRay' : 'createSegment';
      return act(type, { a, b });
    }

    if ((m = s.match(/^(?:圆|圆形)([A-Za-z])(?:半径|r)?=?(.+)$/i))) {
      const center = m[1].toUpperCase();
      const parsed = parseNumberText(m[2]);
      if (!(parsed.value > 0)) throw new DslError('圆的半径必须大于 0', null);
      return act('createCircle', { center, radius: parsed.value, exact: parsed.exact });
    }

    if ((m = s.match(/^(?:显示角?|标注)∠?([A-Za-z])([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3]].map((n) => n.toUpperCase());
      if (new Set(names).size !== 3) throw new DslError('角需要三个不同的点', null);
      return act('showAngle', { a: names[0], v: names[1], b: names[2] });
    }

    if ((m = s.match(/^(?:角|角度)([A-Za-z])([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3]].map((n) => n.toUpperCase());
      if (new Set(names).size !== 3) throw new DslError('角需要三个不同的点', null);
      return act('showAngle', { a: names[0], v: names[1], b: names[2] });
    }

    // 已知∠：严格角度断言（仅校验现有图形，不移动点，也不自动补点）
    if ((m = s.match(/^已知∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'assertAngle', act);
    }
    // 构造∠：角度构造约束（与 ∠ABC=60° / 角度 ABC 60 同义）；显式构造要求顶点已存在，不自动补点
    if ((m = s.match(/^构造∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      const action = angleAction(m, 'setAngle', act);
      delete action.autoPoints;
      action.noAutoPoints = true;
      return action;
    }
    if ((m = s.match(/^已知角∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'setGivenAngle', act);
    }
    if ((m = s.match(/^(?:角度)?∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'setAngle', act);
    }

    if ((m = s.match(/^弧([A-Za-z])([A-Za-z])=弧([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3], m[4]].map((n) => n.toUpperCase());
      if (new Set(names).size !== 4) throw new DslError('等弧条件需要四个不同的点', null);
      return act('setEqualArcs', { a: names[0], b: names[1], c: names[2], d: names[3] });
    }

    if ((m = s.match(/^([A-Za-z])([A-Za-z])=([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3], m[4]].map((n) => n.toUpperCase());
      if ([names[0], names[1]].sort().join('') === [names[2], names[3]].sort().join('')) {
        throw new DslError('两条线段不能是同一条', null);
      }
      return act('setEqualSegments', { a: names[0], b: names[1], c: names[2], d: names[3] });
    }

    if ((m = s.match(/^([A-Za-z])([A-Za-z])=(.+)$/))) {
      const parsed = parseNumberText(m[3].replace(/(?:cm|厘米)$/i, ''));
      if (!(parsed.value > 0)) throw new DslError('线段长度必须大于 0', null);
      return act('setDistance', {
        a: m[1].toUpperCase(), b: m[2].toUpperCase(),
        value: parsed.value, exact: parsed.exact
      });
    }

    if ((m = s.match(/^(?:定点|点)([A-Za-z])(?:\(([^,]+),([^,]+)\))?$/))) {
      const name = m[1].toUpperCase();
      if (ctx.points.has(name)) return null;
      if (m[2] !== undefined) {
        const px = parseNumberText(m[2]);
        const py = parseNumberText(m[3]);
        return act('createPoint', { name, x: px.value, y: py.value, exactX: px.exact, exactY: py.exact });
      }
      return act('createPoint', { name });
    }
    return null;
  }

  function dynamicPointAction(match, mode, act) {
    const name = match[1].toUpperCase();
    const a = match[2].toUpperCase();
    const b = match[3].toUpperCase();
    if (name === a || name === b) throw new DslError('动点不能与端点重名', null);
    if (a === b) throw new DslError('动点所在线的两个定义点不能相同', null);
    return act('createDynamicPoint', { name, mode, a, b });
  }

  function angleAction(match, type, act) {
    const names = [match[1], match[2], match[3]].map((n) => n.toUpperCase());
    if (new Set(names).size !== 3) throw new DslError('角需要三个不同的点', null);
    const parsed = parseNumberText(match[4]);
    if (!(parsed.value > 0) || parsed.value >= 180) {
      throw new DslError('角度必须在 0° 到 180° 之间', null);
    }
    return act(type, {
      a: names[0], v: names[1], b: names[2],
      value: parsed.value, exact: parsed.exact
    });
  }

  function parseEquationAction(line, ctx, lineNo) {
    const compact = String(line || '').replace(/\s+/g, '');
    if (!compact.includes('=')) return null;
    let m;
    if ((m = compact.match(/^弧([A-Za-z])([A-Za-z])=弧([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3], m[4]].map((n) => n.toUpperCase());
      if (new Set(names).size !== 4) throw new DslError('等弧条件需要四个不同的点', null);
      return makeAction('setEqualArcs', {
        a: names[0], b: names[1], c: names[2], d: names[3]
      }, null, lineNo);
    }
    if ((m = compact.match(/^已知∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'assertAngle', (type, data) =>
        makeAction(type, data, null, lineNo));
    }
    if ((m = compact.match(/^构造∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'setAngle', (type, data) => {
        const action = makeAction(type, data, null, lineNo);
        action.noAutoPoints = true;
        return action;
      });
    }
    if ((m = compact.match(/^已知角∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'setGivenAngle', (type, data) =>
        attachAutoPoints(makeAction(type, data, null, lineNo), ctx));
    }
    if ((m = compact.match(/^∠([A-Za-z])([A-Za-z])([A-Za-z])=(.+?)°?$/))) {
      return angleAction(m, 'setAngle', (type, data) =>
        attachAutoPoints(makeAction(type, data, null, lineNo), ctx));
    }
    if ((m = compact.match(/^([A-Za-z])([A-Za-z])=([A-Za-z])([A-Za-z])$/))) {
      const names = [m[1], m[2], m[3], m[4]].map((n) => n.toUpperCase());
      if ([names[0], names[1]].sort().join('') === [names[2], names[3]].sort().join('')) {
        throw new DslError('两条线段不能是同一条', null);
      }
      return attachAutoPoints(makeAction('setEqualSegments', {
        a: names[0], b: names[1], c: names[2], d: names[3]
      }, null, lineNo), ctx);
    }
    if ((m = compact.match(/^([A-Za-z])([A-Za-z])=(.+)$/))) {
      const parsed = parseNumberText(m[3].replace(/(?:cm|厘米)$/i, ''));
      if (!(parsed.value > 0)) throw new DslError('线段长度必须大于 0', null);
      return attachAutoPoints(makeAction('setDistance', {
        a: m[1].toUpperCase(), b: m[2].toUpperCase(),
        value: parsed.value, exact: parsed.exact
      }, null, lineNo), ctx);
    }
    return null;
  }

  function applyActionToContext(action, ctx) {
    if (!action || !ctx) return;
    if (action.type === 'clear') {
      ctx.points.clear();
      ctx.shapes.length = 0;
      return;
    }
    if (Array.isArray(action.autoPoints)) action.autoPoints.forEach((n) => ctx.points.add(n));
    if (action.name && !['deletePoint', 'deleteShape', 'movePoint', 'setColor'].includes(action.type)) {
      ctx.points.add(action.name);
    }
    if (action.type === 'createSegment' || action.type === 'createLine' || action.type === 'createRay') {
      ctx.shapes.push({
        type: action.type.replace('create', '').toLowerCase(),
        a: action.a, b: action.b, id: 'pending'
      });
    } else if (action.type === 'createCircle') {
      ctx.shapes.push({ type: 'circle', center: action.center, r: action.radius, id: 'pending' });
    } else if (action.type === 'createPolygon') {
      ctx.shapes.push({ type: 'polygon', names: action.points.slice(), id: 'pending' });
    } else if (action.type === 'setShape') {
      (action.points || []).forEach((n) => ctx.points.add(n.toUpperCase()));
      ctx.shapes.push({
        type: 'polygon', names: (action.points || []).slice(),
        shapeType: action.shapeType, id: 'pending'
      });
    } else if (action.type === 'chordPerpendicular' && Array.isArray(action.names)) {
      action.names.forEach((n) => ctx.points.add(n.toUpperCase()));
    } else if (action.type === 'inscribed306090') {
      ['A', 'B', 'C', 'D', 'E', 'F'].forEach((n) => ctx.points.add(n));
    }
  }


  function normalizeName(token, label) {
    if (!token || token.type !== 'word') {
      throw new DslError(`缺少${label || '点名'}`, token, '点名使用单个字母，例如 A');
    }
    const raw = token.raw.toUpperCase();
    if (!/^[A-Z]$/.test(raw)) {
      throw new DslError(`${label || '点名'}「${token.raw}」不合法`, token, '点名必须是单个字母 A–Z');
    }
    return raw;
  }

  function normalizeNames(token, count, label) {
    if (!token || token.type !== 'word') {
      throw new DslError(`缺少${label || '点名'}`, token, `例如 ${'A'.repeat(count)}`);
    }
    const raw = token.raw.toUpperCase();
    if (!/^[A-Z]+$/.test(raw) || raw.length !== count) {
      throw new DslError(`${label || '点名'}「${token.raw}」不合法`, token, `需要 ${count} 个不同字母`);
    }
    const names = raw.split('');
    if (new Set(names).size !== names.length) {
      throw new DslError(`${label || '点名'}不能重复`, token);
    }
    return names;
  }

  function readPair(tokens, idx, label) {
    const first = tokens[idx];
    if (!first || first.type !== 'word') {
      throw new DslError(`缺少${label || '线段'}的两个端点`, first, '例如 AB 或 A B');
    }
    if (first.raw.length === 2) {
      const names = normalizeNames(first, 2, label);
      return { names, next: idx + 1 };
    }
    if (first.raw.length === 1) {
      const second = tokens[idx + 1];
      if (!second || second.type !== 'word') {
        throw new DslError('参数不足，需要提供两个端点', first, '例如 AB 或 A B');
      }
      const a = normalizeName(first, label);
      const b = normalizeName(second, label);
      if (a === b) throw new DslError('两个端点不能相同', second);
      return { names: [a, b], next: idx + 2 };
    }
    throw new DslError(`${label || '线段'}「${first.raw}」不合法`, first, '写成两个字母，例如 AB');
  }

  function formatParsedNumber(token) {
    if (!token) {
      throw new DslError('缺少数值', null, '例如 5、1.5、3/2、√5、2√3、π/2、1+√2');
    }
    if (token.type !== 'number') {
      throw new DslError(`需要数值，得到「${token.raw}」`, token);
    }
    const parsed = GeoCore.parseNumber(token.raw);
    if (!parsed.ok) throw new DslError(parsed.error, token, '支持 5、1.5、3/2、√5、2√3、π/2、1+√2');
    return parsed;
  }

  function colorFromToken(token) {
    if (!token || token.type !== 'word') return null;
    return COLOR_WORDS[token.raw.toLowerCase()] || COLOR_WORDS[token.raw] || null;
  }

  function pointSet(doc) {
    return new Set(GeoCore.pointObjects(doc || {}).map((o) => o.name));
  }

  /* 兼容层：从旧式中文命令中提取会创建的点/图形，供同一批后续 DSL 行引用 */
  function learnLegacy(command, ctx) {
    const s = String(command || '').replace(/\s+/g, '');
    let m;
    const addP = (...names) => names.filter(Boolean).forEach((n) => ctx.points.add(n));
    const addShape = (type, data) => {
      if (!ctx.shapes.some((x) => x.id === 'pending:' + type + JSON.stringify(data))) {
        ctx.shapes.push(Object.assign({ type, id: 'pending:' + type + JSON.stringify(data) }, data));
      }
    };
    if ((m = s.match(/^(?:点|定点)([A-Z])(?:\(.*\))?$/))) addP(m[1]);
    else if ((m = s.match(/^(?:动点)([A-Z])/))) addP(m[1]);
    else if ((m = s.match(/^(?:三角形|四边形|多边形)([A-Z]{3,})$/))) {
      const names = m[1].split('');
      addP(...names);
      addShape('polygon', { names });
    }
    else if ((m = s.match(/^(?:线段|直线|射线|连接|定线|线)([A-Z])([A-Z])$/))) {
      addP(m[1], m[2]);
      addShape(m[0].startsWith('射线') ? 'ray' : m[0].startsWith('直线') ? 'line' : 'segment',
        { a: m[1], b: m[2] });
    } else if ((m = s.match(/^(?:圆|圆形)([A-Z])(?:半径|r)?=?/))) addP(m[1]);
    else if ((m = s.match(/^中点([A-Z])([A-Z])([A-Z])$/))) {
      addP(m[1], m[2], m[3]);
      addShape('midpoint', { name: m[1], a: m[2], b: m[3] });
    } else if ((m = s.match(/^交点([A-Z])([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
      addP(m[1], m[2], m[3], m[4], m[5]);
      addShape('intersection', { name: m[1], a: m[2], b: m[3], c: m[4], d: m[5] });
    } else if ((m = s.match(/^垂足([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
      addP(m[1], m[2], m[3], m[4]);
      addShape('foot', { name: m[1], from: m[2], a: m[3], b: m[4] });
    }
  }

  function shapeSignatureList(doc) {
    const list = [];
    for (const s of GeoCore.shapeObjects(doc || {})) {
      if (s.shapeType === 'polygon') {
        list.push({ type: 'polygon', names: (s.refs.points || []).map(GeoCore.refName), id: s.id });
      } else if (s.shapeType === 'circle') {
        list.push({ type: 'circle', center: GeoCore.refName(s.refs.center), r: s.params && s.params.radius, id: s.id });
      } else {
        list.push({
          type: s.shapeType,
          a: GeoCore.refName(s.refs.a),
          b: GeoCore.refName(s.refs.b),
          id: s.id
        });
      }
    }
    return list;
  }

  function requirePoints(names, ctx, token) {
    if (ctx && ctx.allowImplicit) return;
    for (const n of names) {
      if (!ctx.points.has(n)) {
        throw new DslError(`缺少点 ${n}`, token, `请先创建点 ${n}，例如 point ${n} 0 0`);
      }
    }
  }

  function requireNameFree(name, ctx, token) {
    if (ctx.points.has(name)) {
      throw new DslError(`点 ${name} 已存在`, token, '请换一个未使用的点名');
    }
  }

  function findShape(sig, ctx) {
    return ctx.shapes.find((s) => {
      if (s.type !== sig.type) return false;
      if (s.type === 'circle') return s.center === sig.center;
      if (s.type === 'polygon') {
        const a = sig.names.slice().sort().join('');
        const b = (s.names || []).slice().sort().join('');
        return a === b;
      }
      return (s.a === sig.a && s.b === sig.b) || (s.a === sig.b && s.b === sig.a);
    });
  }

  function makeAction(type, data, token, line) {
    return Object.assign({
      type,
      line,
      column: token ? token.start + 1 : 1
    }, data);
  }

  function parseLine(line, lineNo, ctx) {
    const tokens = tokenize(line);
    if (!tokens.length) return null;
    const rawFirst = String(tokens[0].raw || '');
    const firstLower = rawFirst.toLowerCase();
    const cmd = ALIASES[firstLower] || firstLower;

    if (!COMMANDS[cmd]) {
      const equation = parseEquationAction(line, ctx, lineNo);
      if (equation) return equation;
      const compact = line.replace(/\s+/g, '');
      if (compact.includes('=')) {
        throw new DslError(`无法识别的等式「${line.trim()}」`, tokens[0],
          '支持 AB=5、AB=CD、∠ABC=60°、弧AB=弧CD');
      }
      const near = closestCommand(firstLower);
      throw new DslError(`未知命令「${rawFirst}」`, tokens[0],
        near ? `你是不是想写 ${near}？` : '请检查命令名称或输入 help 查看可用命令');
    }

    const token = tokens[0];
    let idx = 1;

    if (cmd === 'clear') {
      return makeAction('clear', {}, token, lineNo);
    }

    if (cmd === 'point') {
      const nameToken = tokens[idx++];
      const name = normalizeName(nameToken, '点名');
      const modeToken = tokens[idx];
      if (modeToken && modeToken.type === 'word' && modeToken.raw.toLowerCase() === 'on') {
        idx++;
        const target = tokens[idx];
        if (!target || target.type !== 'word') throw new DslError('缺少点所在的对象', target, '例如 point P on AB 或 point P oncircle O');
        const t = target.raw.toLowerCase();
        if (t === 'circle') {
          const center = normalizeName(tokens[idx + 1], '圆心');
          requirePoints([center], ctx, tokens[idx + 1]);
          requireNameFree(name, ctx, nameToken);
          return makeAction('createDynamicPoint', { name, mode: 'onCircle', center }, nameToken, lineNo);
        }
        if (t === 'line' || t === 'ray' || t === 'segment') {
          const pair = readPair(tokens, idx + 1, '对象');
          requirePoints(pair.names, ctx, target);
          requireNameFree(name, ctx, nameToken);
          const mode = t === 'line' ? 'onLine' : t === 'ray' ? 'onRay' : 'onSeg';
          return makeAction('createDynamicPoint', { name, mode, a: pair.names[0], b: pair.names[1] }, nameToken, lineNo);
        }
        if (/^[A-Za-z]{2}$/.test(target.raw)) {
          const pair = readPair(tokens, idx, '对象');
          requirePoints(pair.names, ctx, target);
          requireNameFree(name, ctx, nameToken);
          return makeAction('createDynamicPoint', { name, mode: 'onSeg', a: pair.names[0], b: pair.names[1] }, nameToken, lineNo);
        }
        throw new DslError(`无法识别的对象「${target.raw}」`, target);
      }
      if (modeToken && modeToken.type === 'word' && modeToken.raw.toLowerCase() === 'free') {
        idx++;
        let x;
        let y;
        let exactX;
        let exactY;
        if (tokens[idx]) {
          const px = formatParsedNumber(tokens[idx++]);
          const py = formatParsedNumber(tokens[idx++]);
          x = px.value;
          y = py.value;
          exactX = px.exact;
          exactY = py.exact;
        }
        requireNameFree(name, ctx, nameToken);
        return makeAction('createFreePoint', { name, x, y, exactX, exactY }, nameToken, lineNo);
      }
      let x;
      let y;
      let exactX;
      let exactY;
      if (tokens[idx] && tokens[idx].raw === '(') {
        idx++;
        const px = formatParsedNumber(tokens[idx++]);
        if (!tokens[idx] || tokens[idx].raw !== ',') {
          throw new DslError('坐标格式应为 (x, y)', tokens[idx] || nameToken);
        }
        idx++;
        const py = formatParsedNumber(tokens[idx++]);
        if (!tokens[idx] || tokens[idx].raw !== ')') {
          throw new DslError('坐标缺少右括号', tokens[idx] || nameToken);
        }
        idx++;
        x = px.value;
        y = py.value;
        exactX = px.exact;
        exactY = py.exact;
      } else if (tokens[idx]) {
        const px = formatParsedNumber(tokens[idx++]);
        const py = formatParsedNumber(tokens[idx++]);
        x = px.value;
        y = py.value;
        exactX = px.exact;
        exactY = py.exact;
      }
      if (tokens[idx]) throw new DslError(`多余参数「${tokens[idx].raw}」`, tokens[idx]);
      requireNameFree(name, ctx, nameToken);
      return makeAction('createPoint', { name, x, y, exactX, exactY }, nameToken, lineNo);
    }

    if (cmd === 'segment' || cmd === 'line' || cmd === 'ray') {
      const pair = readPair(tokens, idx, cmd === 'segment' ? '线段' : '线');
      idx = pair.next;
      requirePoints(pair.names, ctx, token);
      let color = null;
      if (tokens[idx]) color = colorFromToken(tokens[idx++]);
      if (tokens[idx]) throw new DslError(`多余参数「${tokens[idx].raw}」`, tokens[idx]);
      const list = ctx.shapes.filter((s) => s.type === cmd);
      if (list.some((s) => (s.a === pair.names[0] && s.b === pair.names[1]) ||
        (s.a === pair.names[1] && s.b === pair.names[0]))) {
        throw new DslError(`${cmd === 'segment' ? '线段' : cmd === 'line' ? '直线' : '射线'} ${pair.names.join('')} 已存在`, token);
      }
      return makeAction(cmd === 'segment' ? 'createSegment' : cmd === 'line' ? 'createLine' : 'createRay',
        { a: pair.names[0], b: pair.names[1], color }, token, lineNo);
    }

    if (cmd === 'triangle' || cmd === 'polygon') {
      const count = cmd === 'triangle' ? 3 : null;
      const word = tokens[idx];
      if (!word || word.type !== 'word') throw new DslError('缺少顶点', word, cmd === 'triangle' ? '例如 triangle ABC' : '例如 polygon ABCD');
      const raw = word.raw.toUpperCase();
      if (!/^[A-Z]{3,8}$/.test(raw)) throw new DslError(`顶点「${word.raw}」不合法`, word);
      if (count && raw.length !== count) throw new DslError('三角形需要 3 个点', word);
      if (raw.length < 3) throw new DslError('多边形至少需要 3 个点', word);
      const names = raw.split('');
      if (new Set(names).size !== names.length) throw new DslError('顶点不能重名', word);
      idx++;
      requirePoints(names, ctx, word);
      if (tokens[idx]) throw new DslError(`多余参数「${tokens[idx].raw}」`, tokens[idx]);
      return makeAction('createPolygon', { points: names, triangle: raw.length === 3 }, word, lineNo);
    }

    if (cmd === 'circle') {
      const centerToken = tokens[idx++];
      const center = normalizeName(centerToken, '圆心');
      if (tokens[idx] && tokens[idx].type === 'word' && tokens[idx].raw.toLowerCase() === 'radius') idx++;
      const radius = formatParsedNumber(tokens[idx++]);
      requirePoints([center], ctx, centerToken);
      if (!(radius.value > 0)) throw new DslError('半径必须大于 0', centerToken);
      if (tokens[idx]) throw new DslError(`多余参数「${tokens[idx].raw}」`, tokens[idx]);
      const exists = ctx.shapes.some((s) => s.type === 'circle' && s.center === center && Math.abs(s.r - radius.value) < EPS);
      if (exists) throw new DslError(`圆 ${center}（半径 ${radius.exact}）已存在`, centerToken);
      return makeAction('createCircle', { center, radius: radius.value, exact: radius.exact }, centerToken, lineNo);
    }

    if (cmd === 'midpoint') {
      const nameToken = tokens[idx++];
      const name = normalizeName(nameToken, '中点名称');
      const pair = readPair(tokens, idx, '线段');
      requirePoints(pair.names, ctx, nameToken);
      requireNameFree(name, ctx, nameToken);
      if (pair.names.includes(name)) throw new DslError('中点不能与端点重名', nameToken);
      return makeAction('createMidpoint', { name, a: pair.names[0], b: pair.names[1] }, nameToken, lineNo);
    }

    if (cmd === 'intersection') {
      const nameToken = tokens[idx++];
      const name = normalizeName(nameToken, '交点名称');
      const p1 = readPair(tokens, idx, '第一条线');
      const p2 = readPair(tokens, p1.next, '第二条线');
      const all = [...p1.names, ...p2.names];
      requirePoints(all, ctx, nameToken);
      requireNameFree(name, ctx, nameToken);
      if (all.includes(name)) throw new DslError('交点名称不能与已知点重复', nameToken);
      return makeAction('createIntersection', {
        name, a: p1.names[0], b: p1.names[1], c: p2.names[0], d: p2.names[1]
      }, nameToken, lineNo);
    }

    if (cmd === 'foot') {
      const nameToken = tokens[idx++];
      const name = normalizeName(nameToken, '垂足名称');
      const fromToken = tokens[idx++];
      const from = normalizeName(fromToken, '起点');
      const pair = readPair(tokens, idx, '目标线');
      requirePoints([from, ...pair.names], ctx, nameToken);
      requireNameFree(name, ctx, nameToken);
      if ([from, ...pair.names].includes(name)) throw new DslError('垂足不能与已知点重名', nameToken);
      return makeAction('createFoot', { name, from, a: pair.names[0], b: pair.names[1] }, nameToken, lineNo);
    }

    if (cmd === 'distance') {
      const pair = readPair(tokens, idx, '线段');
      const value = formatParsedNumber(tokens[pair.next]);
      requirePoints(pair.names, ctx, token);
      if (!(value.value > 0)) throw new DslError('长度必须大于 0', tokens[pair.next]);
      return makeAction('setDistance', {
        a: pair.names[0], b: pair.names[1], value: value.value, exact: value.exact
      }, token, lineNo);
    }

    if (cmd === 'angle') {
      const word = tokens[idx++];
      const names = normalizeNames(word, 3, '角的三个点');
      requirePoints(names, ctx, word);
      const value = formatParsedNumber(tokens[idx++]);
      if (!(value.value > 0) || value.value >= 180) throw new DslError('角度必须在 0° 到 180° 之间', word);
      return makeAction('setAngle', {
        a: names[0], v: names[1], b: names[2], value: value.value
      }, word, lineNo);
    }

    if (cmd === 'showangle') {
      const word = tokens[idx++];
      const names = normalizeNames(word, 3, '角的三个点');
      requirePoints(names, ctx, word);
      return makeAction('showAngle', { a: names[0], v: names[1], b: names[2] }, word, lineNo);
    }

    if (cmd === 'showlength') {
      const pair = readPair(tokens, idx, '线段');
      requirePoints(pair.names, ctx, token);
      return makeAction('showLength', { a: pair.names[0], b: pair.names[1] }, token, lineNo);
    }

    if (cmd === 'parallel' || cmd === 'perpendicular') {
      const p1 = readPair(tokens, idx, '第一条线');
      const p2 = readPair(tokens, p1.next, '第二条线');
      const all = [...p1.names, ...p2.names];
      requirePoints(all, ctx, token);
      if (p1.names.slice().sort().join('') === p2.names.slice().sort().join('')) {
        throw new DslError('两条线不能相同', token);
      }
      return makeAction('addRelation', {
        kind: cmd === 'parallel' ? 'parallel' : 'perpendicular',
        a: p1.names[0], b: p1.names[1], c: p2.names[0], d: p2.names[1]
      }, token, lineNo);
    }

    if (cmd === 'equal' || cmd === 'equalarc') {
      const p1 = readPair(tokens, idx, '第一条线段');
      const p2 = readPair(tokens, p1.next, '第二条线段');
      requirePoints([...p1.names, ...p2.names], ctx, token);
      return makeAction(cmd === 'equal' ? 'setEqualSegments' : 'setEqualArcs', {
        a: p1.names[0], b: p1.names[1], c: p2.names[0], d: p2.names[1]
      }, token, lineNo);
    }

    if (cmd === 'delete') {
      const target = tokens[idx++];
      if (!target || target.type !== 'word') throw new DslError('缺少要删除的对象', target, '例如 delete A 或 delete AB');
      const raw = target.raw.toUpperCase();
      if (raw.length === 1) {
        requirePoints([raw], ctx, target);
        return makeAction('deletePoint', { name: raw }, target, lineNo);
      }
      if (raw.length === 2) {
        requirePoints(raw.split(''), ctx, target);
        const sig = findShape({ type: 'segment', a: raw[0], b: raw[1] }, ctx);
        if (!sig) throw new DslError(`线段 ${raw} 不存在`, target);
        return makeAction('deleteShape', { id: String(sig.id).replace(/^s:/, '') }, target, lineNo);
      }
      throw new DslError(`无法删除「${target.raw}」`, target);
    }

    if (cmd === 'color') {
      const target = tokens[idx++];
      if (!target || target.type !== 'word') throw new DslError('缺少要着色的对象', target);
      const color = colorFromToken(tokens[idx++]);
      if (!color) throw new DslError('缺少或无法识别颜色', tokens[idx - 1], '可用：黑、红、橙、黄、绿、青、蓝、紫、棕、灰');
      const raw = target.raw.toUpperCase();
      if (raw.length === 1) {
        requirePoints([raw], ctx, target);
        return makeAction('setColor', { targetKind: 'point', name: raw, color }, target, lineNo);
      }
      if (raw.length === 2) {
        requirePoints(raw.split(''), ctx, target);
        const shape = findShape({ type: 'segment', a: raw[0], b: raw[1] }, ctx);
        if (!shape) throw new DslError(`线段 ${raw} 不存在`, target);
        return makeAction('setColor', { targetKind: 'shape', id: String(shape.id).replace(/^s:/, ''), color }, target, lineNo);
      }
      throw new DslError(`无法识别对象「${target.raw}」`, target);
    }

    throw new DslError(`命令「${cmd}」尚未实现`, token);
  }

  function closestCommand(word) {
    let best = null;
    let bestScore = Infinity;
    for (const key of Object.keys(COMMANDS)) {
      const d = levenshtein(word, key);
      if (d < bestScore) {
        bestScore = d;
        best = key;
      }
    }
    return bestScore <= 3 ? best : null;
  }

  function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
    }
    return dp[a.length][b.length];
  }

  function parse(text, doc) {
    const lines = String(text == null ? '' : text).replace(/\r/g, '').split(/\n|;|；/);
    const actions = [];
    const errors = [];
    const statements = [];
    const ctx = {
      doc: doc || { objects: [], constraints: [] },
      points: pointSet(doc),
      shapes: shapeSignatureList(doc),
      source: text
    };
    let legacyCount = 0;
    lines.forEach((rawLine, index) => {
      const lineNo = index + 1;
      const line = cleanLine(rawLine);
      if (!line) return;
      let normalized = line;
      let chineseAction = null;
      if (isCjkLine(line)) {
        const converted = convertChineseLine(line);
        if (converted) {
          normalized = converted;
        } else {
          try {
            chineseAction = parseChineseAction(line, ctx, lineNo);
          } catch (err) {
            const isDsl = err instanceof DslError;
            errors.push({
              line: lineNo,
              column: isDsl ? err.column : 1,
              message: err.message || String(err),
              hint: isDsl ? (err.hint || '') : '',
              text: line.trim()
            });
            return;
          }
          if (!chineseAction) {
            errors.push({
              line: lineNo,
              column: 1,
              message: `未知中文命令「${line.trim()}」`,
              hint: '请检查命令写法，或输入 help 查看可用命令',
              text: line.trim()
            });
            return;
          }
        }
      }
      if (chineseAction) {
        chineseAction.raw = line.trim();
        chineseAction.normalized = line.trim();
        actions.push(chineseAction);
        statements.push({ line: lineNo, text: line.trim(), kind: 'action' });
        applyActionToContext(chineseAction, ctx);
        return;
      }
      try {
        const action = parseLine(normalized, lineNo, ctx);
        if (!action) return;
        action.raw = line.trim();
        action.normalized = normalized;
        actions.push(action);
        statements.push({ line: lineNo, text: normalized.trim(), kind: 'action' });
        applyActionToContext(action, ctx);
      } catch (err) {
        if (err instanceof DslError) {
          errors.push({
            line: lineNo,
            column: err.column,
            message: err.message,
            hint: err.hint || '',
            text: line.trim()
          });
        } else {
          errors.push({ line: lineNo, column: 1, message: err.message || String(err), hint: '', text: line.trim() });
        }
      }
    });
    return { actions, errors, statements, legacyCount };
  }

  /* 供自然语言与外部入口使用：把命令列表编译为显式 Action，不执行、不修改状态 */
  function compileCommands(commands, doc) {
    const list = Array.isArray(commands) ? commands : (commands == null ? [] : [commands]);
    const ctx = {
      doc: doc || { objects: [], constraints: [] },
      points: pointSet(doc),
      shapes: shapeSignatureList(doc),
      source: ''
    };
    const actions = [];
    const errors = [];
    list.forEach((rawLine, index) => {
      const line = cleanLine(rawLine);
      if (!line) return;
      const lineNo = index + 1;
      const text = String(rawLine == null ? '' : rawLine).trim();
      let action = null;
      try {
        if (isCjkLine(line)) {
          const converted = convertChineseLine(line);
          action = converted ? parseLine(converted, lineNo, ctx) : parseChineseAction(line, ctx, lineNo);
          if (!action) {
            errors.push({ line: text, error: '该命令暂不支持标准 Action 编译' });
            return;
          }
        } else {
          action = parseLine(line, lineNo, ctx);
        }
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        errors.push({
          line: text,
          error: message + (err && err.hint ? `（${err.hint}）` : '')
        });
        return;
      }
      if (!action) return;
      if (action.type === 'legacy') {
        errors.push({ line: text, error: '该命令仍依赖旧式执行，无法进入统一 Action 校验' });
        return;
      }
      if (!action.autoPoints) attachAutoPoints(action, ctx);
      action.raw = text;
      action.normalized = line.trim();
      actions.push(action);
      applyActionToContext(action, ctx);
    });
    return { actions, errors };
  }

  function compileCommand(command, doc) {
    const result = compileCommands([command], doc);
    if (result.errors.length) {
      return { ok: false, actions: [], error: result.errors[0].error };
    }
    if (!result.actions.length) return { ok: false, actions: [], error: '没有可执行的命令' };
    return { ok: true, actions: result.actions, error: '' };
  }

  function parseLegacyPointUpdate(line, ctx, lineNo) {
    const compact = String(line || '').replace(/\s+/g, '');
    const m = compact.match(/^(?:点|定点)([A-Za-z])\(([^,]+),([^,]+)\)$/);
    if (!m) return null;
    const name = m[1].toUpperCase();
    if (!ctx.points.has(name)) return null;
    const px = parseNumberText(m[2]);
    const py = parseNumberText(m[3]);
    return makeAction('movePoint', {
      name,
      patch: { x: px.value, y: py.value, exactX: px.exact, exactY: py.exact }
    }, null, lineNo);
  }

  /* 旧项目迁移专用：允许旧式写法，但输出仍必须是标准 Action，并标记来源 */
  function compileLegacyCommands(commands, doc) {
    const list = Array.isArray(commands) ? commands : (commands == null ? [] : [commands]);
    const ctx = {
      doc: doc || { objects: [], constraints: [] },
      points: pointSet(doc),
      shapes: shapeSignatureList(doc),
      source: '',
      allowImplicit: true
    };
    const actions = [];
    const errors = [];
    list.forEach((rawLine, index) => {
      const line = cleanLine(rawLine);
      if (!line) return;
      const lineNo = index + 1;
      const text = String(rawLine == null ? '' : rawLine).trim();
      let action = null;
      let lastError = null;

      try {
        if (isCjkLine(line)) {
          const converted = convertChineseLine(line);
          action = converted ? parseLine(converted, lineNo, ctx) : parseChineseAction(line, ctx, lineNo);
        } else {
          action = parseLine(line, lineNo, ctx);
        }
      } catch (err) {
        lastError = err;
        action = null;
      }

      if (!action) {
        const forced = line.replace(/^Rt△/i, '直角三角形').replace(/^△/, '三角形');
        if (forced !== line) {
          try {
            action = parseChineseAction(forced, ctx, lineNo);
          } catch (err) {
            lastError = err;
          }
        }
      }

      if (!action) {
        try {
          action = parseLegacyPointUpdate(line, ctx, lineNo);
        } catch (err) {
          lastError = err;
        }
      }

      if (!action || action.type === 'legacy') {
        const detail = lastError && lastError.message ? `：${lastError.message}` : '';
        errors.push({ line: text, error: '旧项目命令无法迁移为标准 Action' + detail });
        return;
      }

      if (!action.autoPoints) attachAutoPoints(action, ctx);
      action.raw = text;
      action.normalized = line.trim();
      action.source = 'legacy';
      action.compat = 'legacy-migration';
      action.legacyCommand = text;
      actions.push(action);
      applyActionToContext(action, ctx);
    });
    return { actions, errors, legacyCount: 0 };
  }

  function complete(text, caret, doc) {
    const source = String(text == null ? '' : text);
    const pos = typeof caret === 'number' ? caret : source.length;
    const before = source.slice(0, pos);
    const lineStart = before.lastIndexOf('\n') + 1;
    const line = before.slice(lineStart);
    const trimmed = line.replace(/^\s+/, '');
    const leading = line.length - trimmed.length;
    const words = trimmed.split(/\s+/).filter(Boolean);
    const points = [...pointSet(doc)].sort();
    const shapes = shapeSignatureList(doc || {});
    const result = [];

    if (!words.length) {
      for (const [cmd, meta] of Object.entries(COMMANDS)) {
        result.push({ insert: cmd + ' ', label: cmd, detail: meta.usage, description: meta.desc });
      }
      return result.slice(0, 12);
    }

    const first = (ALIASES[words[0].toLowerCase()] || words[0].toLowerCase());
    if (!COMMANDS[first]) {
      const prefix = words[0].toLowerCase();
      for (const [cmd, meta] of Object.entries(COMMANDS)) {
        if (cmd.startsWith(prefix)) result.push({ insert: cmd + ' ', label: cmd, detail: meta.usage, description: meta.desc });
      }
      return result.slice(0, 10);
    }

    const prefixLine = line.slice(0, leading) + words[0] + ' ';
    if (first === 'point' && words.length <= 2) {
      for (const n of unusedNames(points)) {
        result.push({ insert: prefixLine + n + ' ', label: `point ${n}`, detail: '定点', description: `创建点 ${n}` });
      }
    } else if (first === 'segment' || first === 'line' || first === 'ray' || first === 'showlength') {
      for (const pair of pairs(points)) {
        result.push({ insert: prefixLine + pair + ' ', label: `${first} ${pair}`, detail: '已有点', description: `使用点 ${pair[0]}、${pair[1]}` });
      }
    } else if (first === 'triangle') {
      for (const trio of triples(points)) {
        result.push({ insert: prefixLine + trio + ' ', label: trio, detail: '三个已有点', description: `三角形 ${trio}` });
      }
    } else if (first === 'circle') {
      for (const n of points) {
        result.push({ insert: prefixLine + n + ' ', label: n, detail: '圆心', description: `以 ${n} 为圆心` });
      }
    } else if (first === 'midpoint') {
      for (const n of unusedNames(points)) {
        for (const pair of pairs(points).slice(0, 6)) {
          result.push({ insert: prefixLine + n + ' ' + pair, label: `midpoint ${n} ${pair}`, detail: '中点', description: `${pair} 的中点 ${n}` });
        }
      }
    } else if (first === 'intersection' || first === 'foot') {
      for (const n of unusedNames(points)) {
        result.push({ insert: prefixLine + n + ' ', label: `new ${n}`, detail: '新点名', description: `使用新点名 ${n}` });
      }
    } else if (first === 'distance' || first === 'equal' || first === 'parallel' || first === 'perpendicular') {
      for (const pair of pairs(points).slice(0, 10)) {
        result.push({ insert: prefixLine + pair + ' ', label: pair, detail: '线段', description: `使用 ${pair}` });
      }
    } else if (first === 'angle' || first === 'showangle') {
      for (const trio of triples(points).slice(0, 10)) {
        result.push({ insert: prefixLine + trio + ' ', label: trio, detail: '角', description: `∠${trio}` });
      }
    } else if (first === 'color') {
      const targets = [...points, ...shapes.filter((s) => s.type === 'segment').map((s) => s.a + s.b)];
      for (const t of targets.slice(0, 10)) {
        result.push({ insert: prefixLine + t + ' ', label: t, detail: '对象', description: `给 ${t} 着色` });
      }
    }
    return result.slice(0, 10);
  }

  function unusedNames(points) {
    const used = new Set(points);
    const out = [];
    for (let i = 0; i < 26; i++) {
      const n = String.fromCharCode(65 + i);
      if (!used.has(n)) out.push(n);
    }
    return out;
  }

  function pairs(points) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) out.push(points[i] + points[j]);
    }
    return out;
  }

  function triples(points) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        for (let k = j + 1; k < points.length; k++) out.push(points[i] + points[j] + points[k]);
      }
    }
    return out;
  }

  function helpText() {
    return Object.entries(COMMANDS).map(([cmd, meta]) => `${meta.usage.padEnd(28)} ${meta.desc}`).join('\n');
  }

  return {
    COMMANDS,
    ALIASES,
    COLOR_WORDS,
    SHAPE_KEYWORDS,
    SHAPE_ALIAS,
    EPS,
    tokenize,
    parse,
    compileCommands,
    compileCommand,
    compileLegacyCommands,
    complete,
    helpText,
    unusedNames,
    DslError
  };
});
