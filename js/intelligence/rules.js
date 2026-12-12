/* NL2Geometry 本地推荐规则库：每条规则只读取 GeometryDocument 与当前坐标 */
(function (root, factory) {
  const api = factory(root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoRules = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  const EPS = 1e-7;

  function pointMap(doc, positions) {
    const out = new Map();
    for (const o of GeoCore.pointObjects(doc || {})) {
      const p = positions && positions[o.name];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        out.set(o.name, { x: p.x, y: p.y });
      } else if (Number.isFinite(o.params && o.params.x) && Number.isFinite(o.params && o.params.y)) {
        out.set(o.name, { x: o.params.x, y: o.params.y });
      }
    }
    return out;
  }

  function unusedName(doc) {
    const used = new Set(GeoCore.pointObjects(doc || {}).map((o) => o.name));
    for (let i = 0; i < 26; i++) {
      const n = String.fromCharCode(65 + i);
      if (!used.has(n)) return n;
    }
    return '';
  }

  function shapeList(doc) {
    return GeoCore.shapeObjects(doc || {});
  }

  function pairKey(a, b) {
    return [a, b].sort().join('');
  }

  function hasSegment(doc, a, b) {
    return shapeList(doc).some((s) =>
      s.shapeType === 'segment' &&
      pairKey(GeoCore.refName(s.refs.a), GeoCore.refName(s.refs.b)) === pairKey(a, b)
    );
  }

  function segmentRefs(s) {
    return [GeoCore.refName(s.refs.a), GeoCore.refName(s.refs.b)];
  }

  function polygonRefs(s) {
    return (s.refs.points || []).map(GeoCore.refName);
  }

  function hasConstruction(doc, kind, refs) {
    return (doc.constructions || []).some((c) =>
      c.kind === kind &&
      refs.every((r) => (c.refs || []).includes('p:' + r))
    );
  }

  function hasShape(doc, names) {
    const sig = names.slice().sort().join('');
    return shapeList(doc).some((s) =>
      s.shapeType === 'polygon' && polygonRefs(s).slice().sort().join('') === sig
    );
  }

  function isPolygonSide(doc, a, b) {
    const key = pairKey(a, b);
    return shapeList(doc).some((s) => {
      if (s.shapeType !== 'polygon') return false;
      const pts = polygonRefs(s);
      for (let i = 0; i < pts.length; i++) {
        if (pairKey(pts[i], pts[(i + 1) % pts.length]) === key) return true;
      }
      return false;
    });
  }

  function constraintOf(doc, type, refs) {
    return (doc.constraints || []).some((c) =>
      c.type === type && refs.every((r) => (c.refs || []).includes('p:' + r))
    );
  }

  const RULES = [
    {
      id: 'first-point',
      priority: 100,
      group: '起点',
      run(c) {
        if (c.points.length > 0) return null;
        return {
          id: 'first-point',
          title: '创建第一个点 A',
          reason: '画布还没有任何点，先建立一个自由起点。',
          priority: 100,
          group: '起点',
          actions: [{ type: 'createPoint', name: 'A', x: 0, y: 0, exactX: '0', exactY: '0' }]
        };
      }
    },
    {
      id: 'triangle',
      priority: 92,
      group: '基本图形',
      run(c) {
        const names = c.points.map((o) => o.name);
        for (let i = 0; i < names.length; i++) {
          for (let j = i + 1; j < names.length; j++) {
            for (let k = j + 1; k < names.length; k++) {
              const A = c.pos(names[i]);
              const B = c.pos(names[j]);
              const C = c.pos(names[k]);
              if (!A || !B || !C) continue;
              const area = Math.abs(GeoCore.cross(B.x - A.x, B.y - A.y, C.x - A.x, C.y - A.y)) / 2;
              if (area < 0.05) continue;
              const trio = [names[i], names[j], names[k]];
              if (hasShape(c.doc, trio)) continue;
              return {
                id: 'triangle-' + trio.join(''),
                title: `构造三角形 ${trio.join('')}`,
                reason: `点 ${trio.join('、')} 已存在且不共线，可以直接围成三角形。`,
                priority: 92,
                group: '基本图形',
                actions: [{ type: 'createPolygon', points: trio, triangle: true }]
              };
            }
          }
        }
        return null;
      }
    },
    {
      id: 'segment',
      priority: 78,
      group: '基本图形',
      run(c) {
        const names = c.points.map((o) => o.name);
        for (let i = 0; i < names.length; i++) {
          for (let j = i + 1; j < names.length; j++) {
            if (hasSegment(c.doc, names[i], names[j])) continue;
            if (isPolygonSide(c.doc, names[i], names[j])) continue;
            return {
              id: 'segment-' + names[i] + names[j],
              title: `连接线段 ${names[i]}${names[j]}`,
              reason: `点 ${names[i]} 与 ${names[j]} 还没有连线。`,
              priority: 78,
              group: '基本图形',
              actions: [{ type: 'createSegment', a: names[i], b: names[j] }]
            };
          }
        }
        return null;
      }
    },
    {
      id: 'midpoint',
      priority: 82,
      group: '派生点',
      run(c) {
        const name = unusedName(c.doc);
        if (!name) return null;
        for (const s of c.segments) {
          const [a, b] = segmentRefs(s);
          if (!a || !b) continue;
          if (hasConstruction(c.doc, 'midpoint', [a, b])) continue;
          if (hasConstruction(c.doc, 'midpoint', [b, a])) continue;
          return {
            id: 'midpoint-' + pairKey(a, b),
            title: `创建 ${a}${b} 的中点 ${name}`,
            reason: `${a}${b} 还没有中点；中点常用于中线、垂直平分线和证明。`,
            priority: 82,
            group: '派生点',
            actions: [{ type: 'createMidpoint', name, a, b }]
          };
        }
        return null;
      }
    },
    {
      id: 'set-length',
      priority: 62,
      group: '约束',
      run(c) {
        for (const s of c.segments) {
          const [a, b] = segmentRefs(s);
          if (!a || !b) continue;
          if (constraintOf(c.doc, 'distance', [a, b])) continue;
          const A = c.pos(a);
          const B = c.pos(b);
          if (!A || !B) continue;
          const d = GeoCore.dist(A, B);
          if (d < 0.2) continue;
          const value = Math.max(1, Math.round(d));
          return {
            id: 'length-' + pairKey(a, b),
            title: `设定 ${a}${b} = ${value}`,
            reason: `${a}${b} 当前约 ${GeoCore.formatNumber(d, 2)}，可以把它固定为整数长度。`,
            priority: 62,
            group: '约束',
            actions: [{ type: 'setDistance', a, b, value, exact: String(value) }]
          };
        }
        return null;
      }
    },
    {
      id: 'altitude',
      priority: 74,
      group: '三角形',
      run(c) {
        for (const poly of c.polygons) {
          const names = polygonRefs(poly);
          if (names.length !== 3) continue;
          for (let i = 0; i < 3; i++) {
            const vertex = names[i];
            const a = names[(i + 1) % 3];
            const b = names[(i + 2) % 3];
            const V = c.pos(vertex);
            const A = c.pos(a);
            const B = c.pos(b);
            if (!V || !A || !B) continue;
            if (GeoCore.pointLineDistance(V, A, B) < 0.15) continue;
            if ((c.doc.constructions || []).some((x) =>
              x.kind === 'foot' && (x.refs || []).includes('p:' + vertex))) continue;
            const name = unusedName(c.doc);
            if (!name) continue;
            return {
              id: 'altitude-' + names.join(''),
              title: `作 ${vertex} 到 ${a}${b} 的高`,
              reason: `三角形 ${names.join('')} 中，${vertex} 不在 ${a}${b} 上，可以作出高线。`,
              priority: 74,
              group: '三角形',
              actions: [
                { type: 'createFoot', name, from: vertex, a, b },
                { type: 'createSegment', a: vertex, b: name }
              ]
            };
          }
        }
        return null;
      }
    },
    {
      id: 'median',
      priority: 76,
      group: '三角形',
      run(c) {
        for (const poly of c.polygons) {
          const names = polygonRefs(poly);
          if (names.length !== 3) continue;
          for (let i = 0; i < 3; i++) {
            const vertex = names[i];
            const a = names[(i + 1) % 3];
            const b = names[(i + 2) % 3];
            if (!c.pos(a) || !c.pos(b)) continue;
            const mids = (c.doc.constructions || []).filter((x) =>
              x.kind === 'midpoint' &&
              (x.refs || []).includes('p:' + a) &&
              (x.refs || []).includes('p:' + b)
            );
            if (mids.length) {
              const mid = GeoCore.refName(mids[0].result);
              if (mid && !hasSegment(c.doc, vertex, mid)) {
                return {
                  id: 'median-seg-' + names.join(''),
                  title: `连接中线 ${vertex}${mid}`,
                  reason: `${mid} 是 ${a}${b} 的中点，连接 ${vertex}${mid} 得到一条中线。`,
                  priority: 72,
                  group: '三角形',
                  actions: [{ type: 'createSegment', a: vertex, b: mid }]
                };
              }
              continue;
            }
            const name = unusedName(c.doc);
            if (!name) continue;
            return {
              id: 'median-' + names.join(''),
              title: `作 ${a}${b} 边上的中线`,
              reason: `三角形 ${names.join('')} 可以取 ${a}${b} 中点 ${name}，再连接 ${vertex}${name}。`,
              priority: 76,
              group: '三角形',
              actions: [
                { type: 'createMidpoint', name, a, b },
                { type: 'createSegment', a: vertex, b: name }
              ]
            };
          }
        }
        return null;
      }
    },
    {
      id: 'right-triangle',
      priority: 70,
      group: '特殊图形',
      run(c) {
        for (const poly of c.polygons) {
          const names = polygonRefs(poly);
          if (names.length !== 3) continue;
          if (poly.params && poly.params.special) continue;
          if ((c.doc.constraints || []).some((x) => x.type === 'shape' &&
            names.every((n) => (x.refs || []).includes('p:' + n)))) continue;
          for (let i = 0; i < 3; i++) {
            const v = names[i];
            const a = names[(i + 1) % 3];
            const b = names[(i + 2) % 3];
            const V = c.pos(v);
            const A = c.pos(a);
            const B = c.pos(b);
            if (!V || !A || !B) continue;
            const deg = GeoCore.angleDeg(V, A, B);
            if (Math.abs(deg - 90) <= 1.2) {
              return {
                id: 'right-triangle-' + names.join(''),
                title: `标记直角三角形 ${names.join('')}`,
                reason: `∠${a}${v}${b} ≈ ${GeoCore.formatNumber(deg, 1)}°，可以登记为直角三角形条件。`,
                priority: 70,
                group: '特殊图形',
                actions: [{ type: 'setShape', shapeType: 'rightTriangle', points: [a, v, b], original: names.slice() }]
              };
            }
          }
        }
        return null;
      }
    },
    {
      id: 'intersection',
      priority: 68,
      group: '派生点',
      run(c) {
        const name = unusedName(c.doc);
        if (!name) return null;
        const lines = (c.lines || c.segments).filter((s) => s.shapeType === 'segment' || s.shapeType === 'line');
        for (let i = 0; i < lines.length; i++) {
          const p1 = segmentRefs(lines[i]);
          const A = c.pos(p1[0]);
          const B = c.pos(p1[1]);
          if (!A || !B) continue;
          for (let j = i + 1; j < lines.length; j++) {
            const p2 = segmentRefs(lines[j]);
            if (p1.some((n) => p2.includes(n))) continue;
            const C = c.pos(p2[0]);
            const D = c.pos(p2[1]);
            if (!C || !D) continue;
            const hit = GeoCore.lineIntersection(A, B, C, D);
            if (!hit.ok) continue;
            if ((c.doc.constructions || []).some((x) => x.kind === 'intersection' &&
              [...p1, ...p2].every((n) => (x.refs || []).includes('p:' + n)))) continue;
            return {
              id: 'intersection-' + p1.join('') + p2.join(''),
              title: `创建 ${p1.join('')} 与 ${p2.join('')} 的交点 ${name}`,
              reason: `两条线不平行，交于 (${GeoCore.formatNumber(hit.point.x, 2)}, ${GeoCore.formatNumber(hit.point.y, 2)})。`,
              priority: 68,
              group: '派生点',
              actions: [{ type: 'createIntersection', name, a: p1[0], b: p1[1], c: p2[0], d: p2[1] }]
            };
          }
        }
        return null;
      }
    },
    {
      id: 'on-segment',
      priority: 56,
      group: '动点',
      run(c) {
        const name = unusedName(c.doc);
        if (!name) return null;
        for (const s of c.segments) {
          const [a, b] = segmentRefs(s);
          if (!a || !b) continue;
          if (hasConstruction(c.doc, 'point-on-segment', [a, b]) ||
            hasConstruction(c.doc, 'point-on-segment', [b, a])) continue;
          return {
            id: 'on-seg-' + pairKey(a, b),
            title: `在线段 ${a}${b} 上放一个动点 ${name}`,
            reason: `拖动 ${name} 可以观察 ${a}${b} 上位置变化带来的图形变化。`,
            priority: 56,
            group: '动点',
            actions: [{ type: 'createDynamicPoint', name, mode: 'onSeg', a, b }]
          };
        }
        return null;
      }
    },
    {
      id: 'circle-point',
      priority: 58,
      group: '圆',
      run(c) {
        const name = unusedName(c.doc);
        if (!name) return null;
        for (const circle of c.circles) {
          const center = GeoCore.refName(circle.refs.center);
          if (!center) continue;
          if ((c.doc.constructions || []).some((x) => x.kind === 'point-on-circle' &&
            (x.refs || []).includes('p:' + center))) continue;
          return {
            id: 'circle-point-' + center,
            title: `在圆 ${center} 上创建动点 ${name}`,
            reason: `圆 ${center} 还没有圆周动点，可以拖动 ${name} 观察圆周角。`,
            priority: 58,
            group: '圆',
            actions: [{ type: 'createDynamicPoint', name, mode: 'onCircle', center }]
          };
        }
        return null;
      }
    },
    {
      id: 'show-length',
      priority: 40,
      group: '测量',
      run(c) {
        const target = c.segments.find((s) => s.shapeType === 'segment');
        if (!target) return null;
        const [a, b] = segmentRefs(target);
        return {
          id: 'show-length-' + pairKey(a, b),
          title: `标注 ${a}${b} 的长度`,
          reason: '直接显示长度便于读图和检查约束。',
          priority: 40,
          group: '测量',
          actions: [{ type: 'showLength', a, b }]
        };
      }
    }
  ];

  return {
    RULES,
    pointMap,
    unusedName,
    shapeList,
    pairKey,
    hasSegment,
    segmentRefs,
    polygonRefs,
    hasConstruction,
    hasShape,
    isPolygonSide
  };
});
