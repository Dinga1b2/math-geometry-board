/* NL2Geometry 自然语言 Action 转换与整批预验证 */
(function (root, factory) {
  const core = root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null);
  const api = factory(core, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoNLActions = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore, root) {
  'use strict';

  const VERSION = '1.1.0';
  // 统一 EPS：与 GeoCore.EPS 同源（见 tests/geometry-boundary 的一致性断言）
  const EPS = (GeoCore && Number.isFinite(GeoCore.EPS)) ? GeoCore.EPS : 1e-9;

  let cachedDsl = null;
  let cachedSchema = null;

  function resolveDsl() {
    if (root.GeoDSL) return root.GeoDSL;
    if (cachedDsl) return cachedDsl;
    if (typeof require === 'function') {
      try {
        cachedDsl = require('../core/dsl.js');
      } catch (err) {
        cachedDsl = null;
      }
    }
    return cachedDsl;
  }

  function resolveSchema() {
    if (root.GeoActionSchema) return root.GeoActionSchema;
    if (cachedSchema) return cachedSchema;
    if (typeof require === 'function') {
      try {
        cachedSchema = require('../core/action-schema.js');
      } catch (err) {
        cachedSchema = null;
      }
    }
    return cachedSchema;
  }

  function schemaContext(doc) {
    const points = new Map();
    const shapes = [];
    if (!GeoCore) return { points, shapes };
    for (const object of GeoCore.pointObjects(doc || {})) {
      points.set(object.name, object.pointType || object.type || '');
    }
    for (const shape of GeoCore.shapeObjects(doc || {})) {
      if (shape.shapeType === 'polygon') {
        shapes.push({
          id: shape.id,
          type: 'polygon',
          pts: ((shape.refs && shape.refs.points) || []).map(GeoCore.refName)
        });
      } else if (shape.shapeType === 'circle') {
        shapes.push({
          id: shape.id,
          type: 'circle',
          center: GeoCore.refName(shape.refs.center),
          r: shape.params && shape.params.radius
        });
      } else {
        shapes.push({
          id: shape.id,
          type: shape.shapeType,
          a: GeoCore.refName(shape.refs.a),
          b: GeoCore.refName(shape.refs.b)
        });
      }
    }
    return { points, shapes };
  }

  function defaultParseNumber(raw) {
    if (!GeoCore) return { ok: false, value: NaN, exact: String(raw), error: '几何核心未加载' };
    const parsed = GeoCore.parseNumber(raw);
    return parsed.ok
      ? { ok: true, value: parsed.value, exact: parsed.exact }
      : { ok: false, value: NaN, exact: String(raw), error: parsed.error };
  }

  function toActions(result, options) {
    const opts = options || {};
    if (!result) return { actions: [], errors: [{ line: '自然语言', error: '没有解析结果' }] };
    if (result.hasError) {
      return { actions: [], errors: [{ line: '自然语言', error: result.error || '解析失败' }] };
    }
    if (result.kind === 'inscribed') {
      const d = result.params && result.params[0] ? result.params[0].value : 0;
      return {
        actions: [{
          type: 'inscribed306090',
          L: result.L,
          d,
          autoPoints: ['A', 'B', 'C', 'D', 'E', 'F'],
          raw: '内接 30-60-90'
        }],
        errors: []
      };
    }
    if (result.kind === 'chord') {
      return {
        actions: [{
          type: 'chordPerpendicular',
          radius: result.radiusText,
          chord: result.chordText,
          names: result.names,
          autoPoints: (result.names || []).slice(),
          raw: '弦与垂径'
        }],
        errors: []
      };
    }
    if (result.kind === 'generic') {
      const commands = (result.commands || []).slice();
      const compiled = typeof opts.compileCommands === 'function'
        ? opts.compileCommands(commands)
        : compileWithDsl(commands, opts.doc);
      if (compiled) {
        return { actions: compiled.actions || [], errors: compiled.errors || [] };
      }
      return {
        actions: [],
        errors: [{
          line: '自然语言',
          error: '统一命令编译器不可用，无法把自然语言转换为标准 Action'
        }]
      };
    }
    return { actions: [], errors: [{ line: '自然语言', error: '未识别的自然语言类型' }] };
  }

  function compileWithDsl(commands, doc) {
    const dsl = resolveDsl();
    if (!dsl || typeof dsl.compileCommands !== 'function') return null;
    return dsl.compileCommands(commands, doc || null);
  }

  function pointNames(doc) {
    return new Set(GeoCore ? GeoCore.pointObjects(doc || {}).map((o) => o.name) : []);
  }

  function existingShapes(doc) {
    const segments = new Set();
    const lines = new Set();
    const rays = new Set();
    const polygons = new Set();
    const circles = new Set();
    for (const s of GeoCore ? GeoCore.shapeObjects(doc || {}) : []) {
      if (s.shapeType === 'polygon') {
        polygons.add(((s.refs && s.refs.points) || []).map(GeoCore.refName).sort().join(''));
      } else if (s.shapeType === 'circle') {
        circles.add(`${GeoCore.refName(s.refs.center)}|${(s.params && s.params.radius) || 0}`);
      } else {
        const pair = [GeoCore.refName(s.refs.a), GeoCore.refName(s.refs.b)].sort().join('');
        if (s.shapeType === 'line') lines.add(pair);
        else if (s.shapeType === 'ray') rays.add(pair);
        else segments.add(pair);
      }
    }
    return { segments, lines, rays, polygons, circles };
  }

  /* 计划中被引用、但既没有在计划里定义、也不在画布上的点。
   * 这类点会在执行期被处理器的 ensurePoint 补到自动槽位，位置与题意无关，
   * 正是「中位线这类多条件输入丢了一条构造」时画出错误图形的来源，必须在应用前拦住。 */
  const DEFINITION_RULES = [
    { re: /^(?:等腰直角三角形|等边三角形|正三角形|等腰三角形|直角三角形|三角形)([A-Z]{3})$/, pick: (m) => m[1].split('') },
    { re: /^(?:长方形|正方形|平行四边形|菱形|直角梯形|等腰梯形|梯形)([A-Z]{4})$/, pick: (m) => m[1].split('') },
    { re: /^中点([A-Z])[A-Z]{2}$/, pick: (m) => [m[1]] },
    { re: /^垂足([A-Z])[A-Z]{3}$/, pick: (m) => [m[1]] },
    { re: /^交点([A-Z])[A-Z]{4}$/, pick: (m) => [m[1]] },
    { re: /^动点([A-Z])在/, pick: (m) => [m[1]] },
    { re: /^圆([A-Z])(.+)$/, pick: (m) => [m[1]] }
  ];

  /* 同一线段在同一批次里出现多个不同定长：执行期会互相冲突，应用前先拦下 */
  function findLengthConflicts(commands) {
    const seen = new Map();
    const conflicts = [];
    for (const cmd of commands || []) {
      const m = cmd.match(/^([A-Z])([A-Z])=([0-9√π./+\-]+)$/);
      if (!m) continue;
      const key = [m[1], m[2]].sort().join('');
      const parsed = defaultParseNumber(m[3]);
      const value = parsed.ok ? parsed.value : NaN;
      if (!seen.has(key)) {
        seen.set(key, { text: m[3], value });
        continue;
      }
      const prev = seen.get(key);
      if (!Number.isFinite(value) || !Number.isFinite(prev.value) || Math.abs(prev.value - value) > EPS) {
        conflicts.push({ key, first: prev.text, second: m[3] });
      }
    }
    return conflicts;
  }

  function findUndefinedPoints(commands, doc) {
    const defined = new Set();
    const referenced = new Set();
    for (const cmd of commands || []) {
      for (const rule of DEFINITION_RULES) {
        const m = cmd.match(rule.re);
        if (m) rule.pick(m).forEach((n) => defined.add(n));
      }
      for (const ch of cmd.match(/[A-Z]/g) || []) referenced.add(ch);
    }
    const existing = pointNames(doc);
    return [...referenced].filter((n) => !defined.has(n) && !existing.has(n)).sort();
  }

  function validateCommands(result, doc, options) {
    const env = Object.assign({ parseNumber: defaultParseNumber }, options || {});
    const errors = [];
    const points = pointNames(doc);
    const shapes = existingShapes(doc);
    const fail = (cmd, message) => errors.push({ line: cmd, error: message });
    const addPoints = (...names) => names.forEach((n) => { if (n) points.add(n); });
    const pair = (a, b) => [a, b].sort().join('');

    for (const cmd of result.commands || []) {
      let m;
      if ((m = cmd.match(/^(等腰直角三角形|等腰三角形|等边三角形|直角三角形|三角形)([A-Z]{3})$/))) {
        const names = m[2].split('');
        if (new Set(names).size !== 3) {
          fail(cmd, '三角形顶点不能重复');
          continue;
        }
        addPoints(...names);
        const exists = shapes.polygons.has(names.slice().sort().join(''));
        if (m[1] === '三角形' && exists) {
          fail(cmd, `三角形 ${m[2]} 已存在`);
        } else {
          // 特殊图形命令允许把已有的普通三角形升级为带形状条件的三角形。
          shapes.polygons.add(names.slice().sort().join(''));
        }
      } else if ((m = cmd.match(/^(长方形|正方形|平行四边形|菱形|直角梯形|等腰梯形|梯形)([A-Z]{4})$/))) {
        const names = m[2].split('');
        addPoints(...names);
        shapes.polygons.add(names.slice().sort().join(''));
      } else if ((m = cmd.match(/^中点([A-Z])([A-Z])([A-Z])$/))) {
        const name = m[1];
        addPoints(m[2], m[3]);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新中点`);
        else points.add(name);
      } else if ((m = cmd.match(/^垂足([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
        const name = m[1];
        addPoints(m[2], m[3], m[4]);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新垂足`);
        else points.add(name);
      } else if ((m = cmd.match(/^交点([A-Z])([A-Z])([A-Z])([A-Z])([A-Z])$/))) {
        const name = m[1];
        addPoints(m[2], m[3], m[4], m[5]);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新交点`);
        else points.add(name);
      } else if ((m = cmd.match(/^动点([A-Z])在线段([A-Z])([A-Z])上$/))) {
        const name = m[1];
        addPoints(m[2], m[3]);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新动点`);
        else points.add(name);
        if (m[2] === m[3]) fail(cmd, '动点所在线段两个端点不能相同');
      } else if ((m = cmd.match(/^动点([A-Z])在直线([A-Z])([A-Z])上$/)) ||
        (m = cmd.match(/^动点([A-Z])在射线([A-Z])([A-Z])上$/))) {
        const name = m[1];
        addPoints(m[2], m[3]);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新动点`);
        else points.add(name);
      } else if ((m = cmd.match(/^动点([A-Z])在圆([A-Z])上$/))) {
        const name = m[1];
        const center = m[2];
        addPoints(center);
        if (points.has(name)) fail(cmd, `点 ${name} 已存在，不能作为新动点`);
        else points.add(name);
        if (![...shapes.circles].some((x) => x.startsWith(center + '|'))) {
          fail(cmd, `圆 ${center} 不存在`);
        }
      } else if ((m = cmd.match(/^(线段|直线|射线)([A-Z])([A-Z])$/))) {
        if (m[2] === m[3]) {
          fail(cmd, '需要两个不同的点');
          continue;
        }
        addPoints(m[2], m[3]);
        const key = pair(m[2], m[3]);
        const set = m[1] === '线段' ? shapes.segments : m[1] === '直线' ? shapes.lines : shapes.rays;
        if (set.has(key)) fail(cmd, `${m[1]} ${m[2]}${m[3]} 已存在`);
        else set.add(key);
      } else if ((m = cmd.match(/^圆([A-Z])(.+)$/))) {
        const center = m[1];
        const parsed = env.parseNumber(m[2]);
        if (!parsed.ok) fail(cmd, `半径 ${m[2]}：${parsed.error}`);
        else if (!(parsed.value > 0)) fail(cmd, '圆的半径必须大于 0');
        else {
          addPoints(center);
          const key = `${center}|${parsed.value}`;
          if (shapes.circles.has(key)) fail(cmd, `圆 ${center}（半径 ${parsed.exact}）已存在`);
          else shapes.circles.add(key);
        }
      } else if ((m = cmd.match(/^([A-Z])([A-Z])=([A-Z])([A-Z])$/))) {
        addPoints(m[1], m[2], m[3], m[4]);
        if (pair(m[1], m[2]) === pair(m[3], m[4])) fail(cmd, '两条线段不能是同一条');
      } else if ((m = cmd.match(/^([A-Z])([A-Z])=(.+)$/))) {
        addPoints(m[1], m[2]);
        const parsed = env.parseNumber(m[3].replace(/(?:cm|厘米)$/i, ''));
        if (!parsed.ok) fail(cmd, `长度 ${m[3]}：${parsed.error}`);
        else if (!(parsed.value > 0)) fail(cmd, '线段长度必须大于 0');
      } else if ((m = cmd.match(/^已知角∠([A-Z])([A-Z])([A-Z])=([^°]+)°?$/))) {
        addPoints(m[1], m[2], m[3]);
        const parsed = env.parseNumber(m[4]);
        if (!parsed.ok) fail(cmd, `角度 ${m[4]}：${parsed.error}`);
        else if (!(parsed.value > 0) || parsed.value >= 180) fail(cmd, '角度必须在 0° 到 180° 之间');
      } else if ((m = cmd.match(/^已知∠([A-Z])([A-Z])([A-Z])=([^°]+)°?$/))) {
        addPoints(m[1], m[2], m[3]);
        const parsed = env.parseNumber(m[4]);
        if (!parsed.ok) fail(cmd, `角度 ${m[4]}：${parsed.error}`);
        else if (!(parsed.value > 0) || parsed.value >= 180) fail(cmd, '角度必须在 0° 到 180° 之间');
      } else if ((m = cmd.match(/^构造∠([A-Z])([A-Z])([A-Z])=([^°]+)°?$/))) {
        addPoints(m[1], m[2], m[3]);
        const parsed = env.parseNumber(m[4]);
        if (!parsed.ok) fail(cmd, `角度 ${m[4]}：${parsed.error}`);
        else if (!(parsed.value > 0) || parsed.value >= 180) fail(cmd, '角度必须在 0° 到 180° 之间');
      } else if ((m = cmd.match(/^显示角∠([A-Z])([A-Z])([A-Z])$/))) {
        addPoints(m[1], m[2], m[3]);
      } else if ((m = cmd.match(/^弧([A-Z])([A-Z])=弧([A-Z])([A-Z])$/))) {
        addPoints(m[1], m[2], m[3], m[4]);
        if (new Set([m[1], m[2], m[3], m[4]]).size !== 4) fail(cmd, '等弧条件需要四个不同的点');
      } else {
        fail(cmd, '该命令无法在应用前完成语义验证');
      }
    }
    return errors;
  }

  function validate(result, actions, doc, options) {
    const errors = [];
    if (!result) return { ok: false, errors: [{ line: '自然语言', error: '没有解析结果' }] };
    if (result.hasError) {
      errors.push({ line: '自然语言', error: result.error || '解析失败' });
    }
    for (const item of result.unresolved || []) {
      if (item.blocking) {
        errors.push({ line: item.text, error: '未识别条件：' + item.reason });
      }
    }
    if (!actions || !actions.length) {
      errors.push({ line: '自然语言', error: '没有可执行的 Action' });
    }

    if (!result.hasError && actions && actions.length) {
      if (result.kind === 'inscribed') {
        const used = pointNames(doc);
        const conflict = ['A', 'B', 'C', 'D', 'E', 'F'].filter((n) => used.has(n));
        if (conflict.length) {
          errors.push({ line: '内接 30-60-90', error: `点名 ${conflict.join('、')} 已被占用` });
        }
        const p = result.params && result.params[0];
        if (!p) errors.push({ line: '内接 30-60-90', error: '缺少 AD 参数' });
        else if (!(p.value >= p.min - EPS && p.value <= p.max + EPS)) {
          errors.push({ line: '内接 30-60-90', error: 'AD 超出有效范围' });
        }
        if (!(result.L > 0)) errors.push({ line: '内接 30-60-90', error: 'AB 长度必须大于 0' });
      } else if (result.kind === 'chord') {
        const used = pointNames(doc);
        const conflict = (result.names || []).filter((n) => used.has(n));
        if (conflict.length) {
          errors.push({ line: '弦与垂径', error: `点名 ${conflict.join('、')} 已被占用` });
        }
        if (new Set(result.names || []).size !== 5) {
          errors.push({ line: '弦与垂径', error: '弦与垂径需要 5 个不同的点名' });
        }
        const env = Object.assign({ parseNumber: defaultParseNumber }, options || {});
        const R = env.parseNumber(result.radiusText);
        const L = env.parseNumber(result.chordText);
        if (!R.ok) errors.push({ line: '半径', error: R.error });
        if (!L.ok) errors.push({ line: '弦长', error: L.error });
        if (R.ok && L.ok && L.value >= 2 * R.value - EPS) {
          errors.push({ line: '弦与垂径', error: '弦长必须小于直径' });
        }
      } else if (result.kind === 'generic') {
        for (const c of findLengthConflicts(result.commands)) {
          errors.push({
            line: '自然语言',
            error: `线段 ${c.key} 同时给出两个不同长度 ${c.first} 与 ${c.second}（条件冲突），请只保留一个`
          });
        }
        const missingPoints = findUndefinedPoints(result.commands, doc);
        if (missingPoints.length) {
          errors.push({
            line: '自然语言',
            error: `点 ${missingPoints.join('、')} 没有被任何构造定义（原文提到了，但计划里没有为它生成构造），` +
              '不会自动补点。请补充它的构造（例如写成「三角形ABC」会一并定义 A、B、C，或先在画布上放点）。'
          });
        }
        const schema = resolveSchema();
        if (schema && typeof schema.validateBatch === 'function') {
          const batch = schema.validateBatch(actions, schemaContext(doc));
          for (const item of batch.errors) {
            errors.push({ line: item.line || '自然语言', error: item.error });
          }
        } else {
          errors.push(...validateCommands(result, doc, options));
        }
      }
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings: (result.unresolved || []).filter((x) => !x.blocking)
    };
  }

  return {
    VERSION,
    EPS,
    toActions,
    validate,
    validateCommands,
    pointNames,
    existingShapes,
    findUndefinedPoints,
    findLengthConflicts
  };
});
