/* NL2Geometry 推荐引擎：规则执行、优先级、去重与诊断 */
(function (root, factory) {
  const api = factory(
    root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null),
    root.GeoRules || (typeof require === 'function' ? require('./rules.js') : null)
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoIntel = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore, GeoRules) {
  'use strict';

  function buildContext(doc, positions) {
    const posMap = GeoRules.pointMap(doc, positions);
    return {
      doc,
      positions: positions || {},
      points: GeoCore.pointObjects(doc || {}),
      segments: GeoCore.shapeObjects(doc || {}).filter((s) => s.shapeType === 'segment'),
      lines: GeoCore.shapeObjects(doc || {}).filter((s) =>
        s.shapeType === 'segment' || s.shapeType === 'line' || s.shapeType === 'ray'),
      polygons: GeoCore.shapeObjects(doc || {}).filter((s) => s.shapeType === 'polygon'),
      circles: GeoCore.shapeObjects(doc || {}).filter((s) => s.shapeType === 'circle'),
      pos(name) {
        return posMap.get(name) || null;
      }
    };
  }

  function recommend(doc, positions, limit) {
    const ctx = buildContext(doc, positions);
    const out = [];
    const seen = new Set();
    for (const rule of GeoRules.RULES) {
      let result = null;
      try {
        result = rule.run(ctx);
      } catch (err) {
        result = null;
      }
      const list = Array.isArray(result) ? result : result ? [result] : [];
      for (const rec of list) {
        if (!rec || !rec.id || seen.has(rec.id)) continue;
        if (!Array.isArray(rec.actions) || !rec.actions.length) continue;
        seen.add(rec.id);
        out.push(Object.assign({}, rec, {
          priority: typeof rec.priority === 'number' ? rec.priority : (rule.priority || 50),
          group: rec.group || rule.group || '推荐'
        }));
      }
    }
    out.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title, 'zh-CN'));
    return out.slice(0, limit || 8);
  }

  function diagnostics(doc, positions) {
    const issues = GeoCore.validateDocument(doc || {});
    const ctx = buildContext(doc, positions || {});
    const referenced = new Set();
    for (const s of GeoCore.shapeObjects(doc || {})) {
      if (s.shapeType === 'polygon') {
        for (const r of s.refs.points || []) referenced.add(GeoCore.refName(r));
      } else if (s.shapeType === 'circle') {
        referenced.add(GeoCore.refName(s.refs.center));
      } else {
        referenced.add(GeoCore.refName(s.refs.a));
        referenced.add(GeoCore.refName(s.refs.b));
      }
    }
    for (const c of doc.constraints || []) {
      for (const r of c.refs || []) referenced.add(GeoCore.refName(r));
    }
    const isolated = ctx.points.filter((p) => !referenced.has(p.name));
    if (isolated.length) {
      issues.push({
        level: 'info',
        message: `点 ${isolated.map((p) => p.name).join('、')} 还没有参与任何图形或约束。`
      });
    }
    for (const poly of ctx.polygons) {
      const names = GeoRules.polygonRefs(poly);
      if (names.length !== 3) continue;
      const A = ctx.pos(names[0]);
      const B = ctx.pos(names[1]);
      const C = ctx.pos(names[2]);
      if (!A || !B || !C) continue;
      const area = Math.abs(GeoCore.cross(B.x - A.x, B.y - A.y, C.x - A.x, C.y - A.y)) / 2;
      if (area < 1e-6) {
        issues.push({ level: 'warning', message: `三角形 ${names.join('')} 的三点共线，图形退化。` });
      }
    }
    return issues;
  }

  function summaryText(doc, positions) {
    const recs = recommend(doc, positions, 3);
    if (!recs.length) return '当前模型已较完整，可以继续添加约束或派生对象。';
    return recs.map((r) => r.title).join('；');
  }

  return {
    recommend,
    diagnostics,
    summaryText,
    buildContext
  };
});
