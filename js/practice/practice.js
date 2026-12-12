/* NL2Geometry 练习模式：任务定义与答案校验 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoPractice = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const EPS = 1e-6;

  function near(a, b, eps) {
    return Math.abs(a - b) <= (eps === undefined ? EPS : eps);
  }

  function pointByName(points, name) {
    return (points || []).find((p) => p && p.name === name) || null;
  }

  function samePair(a, b, c, d) {
    return (a === c && b === d) || (a === d && b === c);
  }

  function sameLinePair(a, b, c, d, e, f, g, h) {
    return (samePair(a, b, e, f) && samePair(c, d, g, h)) ||
      (samePair(a, b, g, h) && samePair(c, d, e, f));
  }

  function hasPointAt(points, x, y, eps) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return (points || []).some((p) =>
      Number.isFinite(p.x) && Number.isFinite(p.y) && near(p.x, x, eps) && near(p.y, y, eps));
  }

  function footPoint(P, A, B) {
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return { x: A.x, y: A.y };
    const t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / l2;
    return { x: A.x + dx * t, y: A.y + dy * t };
  }

  function pass(message) {
    return { ok: true, message: message, issues: [] };
  }

  function fail(message) {
    return { ok: false, message: message, issues: [message] };
  }

  const TASKS = [
    {
      id: 'midpoint',
      title: '作线段的中点',
      prompt: '已知线段 AB，作出它的中点 M。',
      given: 'A(-4, 0)、B(4, 0) 和线段 AB。',
      require: '构造一个依赖 A、B 的中点。',
      hint: '在“引导模式”中选择“创建中点”，或输入 midpoint M AB。',
      setup: 'point A -4 0\npoint B 4 0\nsegment AB',
      answer: 'midpoint M AB',
      check(model) {
        const points = model.points || [];
        const A = pointByName(points, 'A');
        const B = pointByName(points, 'B');
        if (!A || !B || !Number.isFinite(A.x) || !Number.isFinite(B.x)) {
          return fail('缺少已知点 A 或 B。');
        }
        const mids = points.filter((p) => p.type === 'mid');
        const target = mids.find((p) => samePair(p.a, p.b, 'A', 'B'));
        if (target) return pass(`完成：${target.name} 是 AB 的中点。`);
        if (mids.length) return fail('中点已经构造，但它依赖的点不是 A、B。');
        const mx = (A.x + B.x) / 2;
        const my = (A.y + B.y) / 2;
        if (hasPointAt(points, mx, my, 0.05)) {
          return fail('已有点落在中点位置，但请用“中点”工具构造。');
        }
        return fail('还没有构造出 AB 的中点。');
      }
    },
    {
      id: 'foot',
      title: '作垂足',
      prompt: '过点 C 作线段 AB 的垂线，垂足为 D。',
      given: 'A(-4, 0)、B(4, 0)、C(0, 3) 和线段 AB。',
      require: '构造从 C 到 AB 的垂足。',
      hint: '在“引导模式”中选择“创建垂足”，或输入 foot D C AB。',
      setup: 'point A -4 0\npoint B 4 0\npoint C 0 3\nsegment AB',
      answer: 'foot D C AB',
      check(model) {
        const points = model.points || [];
        const A = pointByName(points, 'A');
        const B = pointByName(points, 'B');
        const C = pointByName(points, 'C');
        if (!A || !B || !C || !Number.isFinite(A.x) || !Number.isFinite(B.x) || !Number.isFinite(C.x)) {
          return fail('缺少已知点 A、B 或 C。');
        }
        const foots = points.filter((p) => p.type === 'foot');
        const target = foots.find((p) => p.from === 'C' && samePair(p.a, p.b, 'A', 'B'));
        if (target) return pass(`完成：${target.name} 是 C 到 AB 的垂足。`);
        if (foots.length) return fail('垂足已经构造，但它不是从 C 向 AB 所作。');
        const expected = footPoint(C, A, B);
        if (hasPointAt(points, expected.x, expected.y, 0.05)) {
          return fail('已有点落在垂足位置，但请用“垂足”工具构造。');
        }
        return fail('还没有构造出 C 到 AB 的垂足。');
      }
    },
    {
      id: 'intersection',
      title: '作两线段的交点',
      prompt: '已知线段 AB 与 CD，作出它们的交点 E。',
      given: 'A(-4, -3)、B(4, 3)、C(-4, 3)、D(4, -3)，以及线段 AB、CD。',
      require: '构造 AB 与 CD 的交点。',
      hint: '在“引导模式”中选择“创建交点”，或输入 intersection E AB CD。',
      setup: 'point A -4 -3\npoint B 4 3\npoint C -4 3\npoint D 4 -3\nsegment AB\nsegment CD',
      answer: 'intersection E AB CD',
      check(model) {
        const points = model.points || [];
        const inters = points.filter((p) => p.type === 'inter');
        const target = inters.find((p) => sameLinePair(p.a, p.b, p.c, p.d, 'A', 'B', 'C', 'D'));
        if (target) return pass(`完成：${target.name} 是 AB 与 CD 的交点。`);
        if (inters.length) return fail('交点已经构造，但它依赖的直线不是 AB 与 CD。');
        return fail('还没有构造出 AB 与 CD 的交点。');
      }
    },
    {
      id: 'circle',
      title: '按要求作圆',
      prompt: '以点 O 为圆心，作半径为 3 的圆。',
      given: '圆心 O(0, 0)。',
      require: '构造圆心为 O、半径为 3 的圆。',
      hint: '在“引导模式”中选择“创建圆”，或输入 circle O 3。',
      setup: 'point O 0 0',
      answer: 'circle O 3',
      check(model) {
        const circles = (model.shapes || []).filter((s) => s && s.type === 'circle');
        const target = circles.find((s) => s.center === 'O' && near(s.r, 3, 0.01));
        if (target) return pass('完成：已作出以 O 为圆心、半径 3 的圆。');
        if (circles.some((s) => s.center === 'O')) return fail('圆心正确，但半径应为 3。');
        if (circles.length) return fail('圆已经画出，但圆心应为 O。');
        return fail('还没有以 O 为圆心作圆。');
      }
    },
    {
      id: 'equilateral',
      title: '作等边三角形',
      prompt: '以 AB 为边，作等边三角形 ABC。',
      given: 'A(-3, 0)、B(3, 0) 和线段 AB。',
      require: '构造带等边约束的三角形，并包含 AB 边。',
      hint: '在“引导模式”的特殊图形中选择“等边三角形”，或输入“等边三角形 ABC”。',
      setup: 'point A -3 0\npoint B 3 0\nsegment AB',
      answer: '等边三角形 ABC',
      check(model) {
        const polygons = (model.shapes || []).filter((s) => s && s.type === 'polygon');
        const target = polygons.find((s) =>
          s.shapeType === 'equilateralTriangle' && Array.isArray(s.pts) &&
          s.pts.includes('A') && s.pts.includes('B'));
        if (target) return pass('完成：已作出以 AB 为边的等边三角形。');
        const anyAB = polygons.find((s) =>
          Array.isArray(s.pts) && s.pts.includes('A') && s.pts.includes('B'));
        if (anyAB) return fail('已有包含 AB 的三角形，但没有等边约束；请用“等边三角形”工具构造。');
        return fail('还没有作出以 AB 为边的等边三角形。');
      }
    }
  ];

  function getTask(id) {
    return TASKS.find((task) => task.id === id) || null;
  }

  function check(taskOrId, model) {
    const task = typeof taskOrId === 'string' ? getTask(taskOrId) : taskOrId;
    if (!task || typeof task.check !== 'function') {
      return fail('练习任务无效。');
    }
    return task.check(model || {});
  }

  return {
    TASKS,
    getTask,
    check
  };
});
