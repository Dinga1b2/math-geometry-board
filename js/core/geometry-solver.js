/* NL2Geometry 几何位置求解器：由点的定义与依赖计算全部坐标 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoSolver = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /*
   * 纯函数求解器：points 可以是 Map 或数组，core 提供基础几何算法。
   * 该函数会被序列化后嵌入导出的讲义，因此不能引用外部作用域。
   */
  function solve(points, core) {
    const pointMap = points instanceof Map
      ? points
      : new Map((points || []).map((p) => [p.name, p]));
    const geo = core || {};
    const eps = Number.isFinite(geo.EPS) ? geo.EPS : 1e-9;
    const dist = geo.dist || ((a, b) => Math.hypot(b.x - a.x, b.y - a.y));
    const midpoint = geo.midpoint || ((a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
    const lineIntersection = (a, b, c, d) => {
      const hit = geo.lineIntersection ? geo.lineIntersection(a, b, c, d) : null;
      return hit && hit.ok ? hit.point : null;
    };
    const normalizeAngle = (a) => {
      while (a <= -Math.PI) a += Math.PI * 2;
      while (a > Math.PI) a -= Math.PI * 2;
      return a;
    };
    const cache = new Map();

    const get = (name, depth) => {
      if (depth > 40) return null;
      if (cache.has(name)) return cache.get(name);
      const p = pointMap.get(name);
      if (!p) {
        cache.set(name, null);
        return null;
      }
      let v = null;
      switch (p.type) {
        case 'fixed':
        case 'free':
          if (Number.isFinite(p.x) && Number.isFinite(p.y)) v = { x: p.x, y: p.y };
          break;
        case 'onSeg':
        case 'onLine':
        case 'onRay': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) v = { x: A.x + (B.x - A.x) * p.t, y: A.y + (B.y - A.y) * p.t };
          break;
        }
        case 'onCircle': {
          const C = get(p.center, depth + 1);
          if (C && Number.isFinite(p.radius)) {
            v = { x: C.x + p.radius * Math.cos(p.theta), y: C.y + p.radius * Math.sin(p.theta) };
          }
          break;
        }
        case 'mid': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) v = midpoint(A, B);
          break;
        }
        case 'inter': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const C = get(p.c, depth + 1);
          const D = get(p.d, depth + 1);
          if (A && B && C && D) v = lineIntersection(A, B, C, D);
          break;
        }
        case 'foot': {
          const P = get(p.from, depth + 1);
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (P && A && B) v = geo.footOfPerpendicular(P, A, B);
          break;
        }
        case 'bisectorPt': {
          const V = get(p.v, depth + 1);
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (V && A && B) {
            const bisector = geo.angleBisector(V, A, B);
            if (bisector) {
              const len = Number.isFinite(p.distance) ? p.distance : 2;
              v = {
                x: V.x + bisector.direction.x * len,
                y: V.y + bisector.direction.y * len
              };
            }
          }
          break;
        }
        case 'dist': {
          const C = get(p.center, depth + 1);
          if (C && Number.isFinite(p.radius)) {
            v = {
              x: C.x + p.radius * Math.cos(p.theta),
              y: C.y + p.radius * Math.sin(p.theta)
            };
          }
          break;
        }
        case 'anglePt': {
          const V = get(p.v, depth + 1);
          const P = get(p.p, depth + 1);
          if (V && P && Number.isFinite(p.r)) {
            const dx = P.x - V.x;
            const dy = P.y - V.y;
            const len = dist(P, V);
            if (len > eps) {
              const a = Math.atan2(dy, dx) + (p.side || 1) * p.angle;
              v = { x: V.x + p.r * Math.cos(a), y: V.y + p.r * Math.sin(a) };
            }
          }
          break;
        }
        case 'equalSegPt': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const C = get(p.c, depth + 1);
          if (A && B && C) {
            const d = dist(A, B);
            v = { x: C.x + d * Math.cos(p.theta), y: C.y + d * Math.sin(p.theta) };
          }
          break;
        }
        case 'equalArcPt': {
          const O = get(p.center, depth + 1);
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const C = get(p.c, depth + 1);
          if (O && A && B && C && Number.isFinite(p.radius)) {
            const tA = Math.atan2(A.y - O.y, A.x - O.x);
            const tB = Math.atan2(B.y - O.y, B.x - O.x);
            const tC = Math.atan2(C.y - O.y, C.x - O.x);
            const delta = normalizeAngle(tB - tA);
            const tD = tC + (p.side || 1) * Math.abs(delta);
            v = { x: O.x + p.radius * Math.cos(tD), y: O.y + p.radius * Math.sin(tD) };
          }
          break;
        }
        case 'thales': {
          const A = get(p.a, depth + 1);
          const C = get(p.c, depth + 1);
          if (A && C) {
            const mid = midpoint(A, C);
            const r = dist(A, C) / 2;
            v = { x: mid.x + r * Math.cos(p.phi), y: mid.y + r * Math.sin(p.phi) };
          }
          break;
        }
        case 'isoPt': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const r = dist(A, B);
            v = { x: A.x + r * Math.cos(p.phi), y: A.y + r * Math.sin(p.phi) };
          }
          break;
        }
        case 'isoRightC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const dx = B.x - A.x;
            const dy = B.y - A.y;
            const sign = p.sign || 1;
            v = { x: A.x - sign * dy, y: A.y + sign * dx };
          }
          break;
        }
        case 'equiPt': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const ux = B.x - A.x;
            const uy = B.y - A.y;
            const ang = (p.sign || 1) * Math.PI / 3;
            v = {
              x: A.x + ux * Math.cos(ang) - uy * Math.sin(ang),
              y: A.y + ux * Math.sin(ang) + uy * Math.cos(ang)
            };
          }
          break;
        }
        case 'rectD':
        case 'rtrapD': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const dx = B.x - A.x;
            const dy = B.y - A.y;
            const len = dist(A, B);
            if (len > eps) {
              v = { x: A.x - (dy / len) * p.h, y: A.y + (dx / len) * p.h };
            }
          }
          break;
        }
        case 'rectC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const D = get(p.d, depth + 1);
          if (A && B && D) v = { x: B.x + (D.x - A.x), y: B.y + (D.y - A.y) };
          break;
        }
        case 'squareD':
        case 'squareC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const rx = -(B.y - A.y) * (p.sign || 1);
            const ry = (B.x - A.x) * (p.sign || 1);
            if (p.type === 'squareD') v = { x: A.x + rx, y: A.y + ry };
            else v = { x: B.x + rx, y: B.y + ry };
          }
          break;
        }
        case 'paraC':
        case 'rhombusC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const D = get(p.d, depth + 1);
          if (A && B && D) v = { x: B.x + (D.x - A.x), y: B.y + (D.y - A.y) };
          break;
        }
        case 'rhombusD': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const r = dist(A, B);
            v = { x: A.x + r * Math.cos(p.phi), y: A.y + r * Math.sin(p.phi) };
          }
          break;
        }
        case 'trapC':
        case 'rtrapC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          const D = get(p.d, depth + 1);
          if (A && B && D) {
            v = {
              x: D.x + p.k * (B.x - A.x),
              y: D.y + p.k * (B.y - A.y)
            };
          }
          break;
        }
        case 'isoTrapD':
        case 'isoTrapC': {
          const A = get(p.a, depth + 1);
          const B = get(p.b, depth + 1);
          if (A && B) {
            const dx = B.x - A.x;
            const dy = B.y - A.y;
            const len = dist(A, B);
            if (len > eps) {
              const s = (1 - p.k) / 2;
              const nx = -(dy / len) * p.h;
              const ny = (dx / len) * p.h;
              if (p.type === 'isoTrapD') {
                v = { x: A.x + s * dx + nx, y: A.y + s * dy + ny };
              } else {
                v = { x: B.x - s * dx + nx, y: B.y - s * dy + ny };
              }
            }
          }
          break;
        }
        default:
          break;
      }
      cache.set(name, v);
      return v;
    };

    for (const name of pointMap.keys()) get(name, 0);
    return cache;
  }

  return { solve };
});
