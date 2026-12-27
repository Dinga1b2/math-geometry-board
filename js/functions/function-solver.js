/* NL2Geometry F1.1 函数核心引擎：两函数交点求解器
 * 纯函数模块：所有分类、求根、定义域过滤与排序均使用精确运算；
 * 不调用任何采样/渲染/近似函数做判定。
 */
(function (root, factory) {
  let core = root.GeoFunctionCore || null;
  let coreLoadError = null;
  if (!core && typeof require === 'function') {
    try {
      core = require('./function-core.js');
    } catch (err) {
      core = null;
      coreLoadError = err;
    }
  }
  const api = factory(core, coreLoadError);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoFunctionSolver = api;
})(typeof window !== 'undefined' ? window : globalThis, function (core, coreLoadError) {
  'use strict';

  function fail(code, message, extra) {
    const error = { code: code, message: message };
    if (extra && typeof extra === 'object') {
      for (const key of Object.keys(extra)) {
        if (extra[key] !== undefined) error[key] = extra[key];
      }
    }
    return { ok: false, error: error };
  }

  function hasCore() {
    return !!(core && core.exact && typeof core.evaluatePolynomialExact === 'function');
  }

  function coreUnavailableMessage() {
    if (!coreLoadError) return 'GeoFunctionCore 未加载';
    const detail = coreLoadError && coreLoadError.message
      ? String(coreLoadError.message).slice(0, 160)
      : '未知错误';
    return 'GeoFunctionCore 未加载（' + detail + '）';
  }

  function internalFailure(context, err) {
    if (err && err.name === 'FnError' && typeof err.code === 'string') {
      return fail(err.code, err.message || '函数核心返回已知错误');
    }
    const detail = err && err.message ? String(err.message).slice(0, 160) : '未知错误';
    return fail('INTERNAL_INVARIANT', `${context}内部错误：${detail}`);
  }

  function exactFromRat(r) {
    // 内部快速包装：Rational -> rational ExactNumber
    return { kind: 'rational', value: { n: r.n, d: r.d } };
  }

  function ratOfExact(ex) {
    return ex && ex.kind === 'rational' ? ex.value : null;
  }

  function ratFromExact(ex) {
    const r = ratOfExact(ex);
    if (!r) throw new Error('期望有理 ExactNumber');
    return r;
  }

  function ratAddPair(a, b) {
    const aa = ratFromExact(a);
    const bb = ratFromExact(b);
    return { ok: true, value: { kind: 'rational', value: core._internal.ratAdd(aa, bb) } };
  }

  function ratSubPair(a, b) {
    const aa = ratFromExact(a);
    const bb = ratFromExact(b);
    return { ok: true, value: { kind: 'rational', value: core._internal.ratSub(aa, bb) } };
  }

  function ratMulPair(a, b) {
    const aa = ratFromExact(a);
    const bb = ratFromExact(b);
    return { ok: true, value: { kind: 'rational', value: core._internal.ratMul(aa, bb) } };
  }

  function ratDivPair(a, b) {
    const aa = ratFromExact(a);
    const bb = ratFromExact(b);
    if (bb.n === 0n) return fail('INTERNAL_INVARIANT', '除以零');
    return { ok: true, value: { kind: 'rational', value: core._internal.ratDiv(aa, bb) } };
  }

  function isZeroExact(ex) {
    const r = ratOfExact(ex);
    return !!r && r.n === 0n;
  }

  function makeDifference(defA, defB) {
    // 全部系数验证为 rational
    const a1 = defA.exact.a;
    const b1 = defA.exact.b;
    const c1 = defA.exact.c;
    const a2 = defB.exact.a;
    const b2 = defB.exact.b;
    const c2 = defB.exact.c;
    const A = ratSubPair(a1, a2);
    if (!A.ok) return A;
    const B = ratSubPair(b1, b2);
    if (!B.ok) return B;
    const C = ratSubPair(c1, c2);
    if (!C.ok) return C;
    return { ok: true, A: A.value, B: B.value, C: C.value };
  }

  function discriminantOf(A, B, C) {
    // Δ = B² - 4AC
    const b2 = ratMulPair(B, B);
    if (!b2.ok) return b2;
    const ac = ratMulPair(A, C);
    if (!ac.ok) return ac;
    const four = exactFromRat({ n: 4n, d: 1n });
    const fourAC = ratMulPair(four, ac.value);
    if (!fourAC.ok) return fourAC;
    const delta = ratSubPair(b2.value, fourAC.value);
    if (!delta.ok) return delta;
    return { ok: true, value: delta.value };
  }

  function compareChecked(a, b) {
    const res = core.exact.compare(a, b);
    if (!res.ok) return res;
    return { ok: true, sign: res.sign };
  }

  function sortRootsExact(roots) {
    const arr = roots.slice();
    for (let i = 1; i < arr.length; i++) {
      const cur = arr[i];
      let j = i - 1;
      while (j >= 0) {
        const cmp = compareChecked(arr[j].x, cur.x);
        if (!cmp.ok) return cmp;
        if (cmp.sign <= 0) break;
        arr[j + 1] = arr[j];
        j -= 1;
      }
      arr[j + 1] = cur;
    }
    return { ok: true, roots: arr };
  }

  function isOnBoundary(domain, x) {
    if (!domain) return false;
    if (domain.min !== null && domain.min !== undefined) {
      const c = compareChecked(x, domain.min);
      if (c.ok && c.sign === 0) return true;
    }
    if (domain.max !== null && domain.max !== undefined) {
      const c = compareChecked(x, domain.max);
      if (c.ok && c.sign === 0) return true;
    }
    return false;
  }

  function approxPair(x, y) {
    return {
      x: core.exact.toApprox(x),
      y: core.exact.toApprox(y)
    };
  }

  function cloneDomainForResult(domain) {
    return {
      min: domain.min === null || domain.min === undefined ? null : domain.min,
      max: domain.max === null || domain.max === undefined ? null : domain.max,
      minClosed: !!domain.minClosed,
      maxClosed: !!domain.maxClosed
    };
  }

  function domainForCore(domain) {
    return {
      min: domain.min === null || domain.min === undefined ? null : domain.min,
      max: domain.max === null || domain.max === undefined ? null : domain.max,
      minClosed: !!domain.minClosed,
      maxClosed: !!domain.maxClosed
    };
  }

  function checkRootY(defA, defB, x, multiplicity, kind) {
    const yA = core.evaluatePolynomialExact(defA, x);
    if (!yA.ok) {
      return fail(yA.error.code || 'INTERNAL_INVARIANT', yA.error.message || '精确求值失败');
    }
    const yB = core.evaluatePolynomialExact(defB, x);
    if (!yB.ok) {
      return fail(yB.error.code || 'INTERNAL_INVARIANT', yB.error.message || '精确求值失败');
    }
    const cmp = compareChecked(yA.value, yB.value);
    if (!cmp.ok) return fail(cmp.error.code || 'INTERNAL_INVARIANT', cmp.error.message || '交点纵坐标比较失败');
    if (cmp.sign !== 0) {
      return fail('INTERNAL_INVARIANT', '交点精确纵坐标 f(x) 与 g(x) 不一致');
    }
    return { ok: true, x: x, y: yA.value, approx: approxPair(x, yA.value), multiplicity: multiplicity, kind: kind };
  }

  function buildDifferenceExact(A, B, C, discriminant, discriminantSign) {
    return {
      A: A,
      B: B,
      C: C,
      discriminant: discriminant === null ? null : discriminant,
      discriminantSign: discriminantSign === null ? null : discriminantSign
    };
  }

  function solve(defA, defB) {
    if (!hasCore()) return fail('INTERNAL_INVARIANT', coreUnavailableMessage());
    try {
      return solveInternal(defA, defB);
    } catch (err) {
      return internalFailure('交点求解', err);
    }
  }

  function solveInternal(defA, defB) {
    const va = core.validateDefinition(defA);
    if (!va.ok) return fail('INVALID_DEFINITION', 'defA 定义不合法：' + (va.errors[0] ? va.errors[0].message : '未知错误'), { field: 'defA' });
    const vb = core.validateDefinition(defB);
    if (!vb.ok) return fail('INVALID_DEFINITION', 'defB 定义不合法：' + (vb.errors[0] ? vb.errors[0].message : '未知错误'), { field: 'defB' });

    const diff = makeDifference(defA, defB);
    if (!diff.ok) return diff;
    const A = diff.A;
    const B = diff.B;
    const C = diff.C;
    // R4：仅二次差多项式（A≠0）定义判别式；A=0 时 discriminant 与 sign 均为 null
    let deltaEx = null;
    let deltaSign = null;
    if (!isZeroExact(A)) {
      const deltaRes = discriminantOf(A, B, C);
      if (!deltaRes.ok) return deltaRes;
      deltaEx = deltaRes.value;
      const deltaSignRes = core.exact.sign(deltaEx);
      if (!deltaSignRes.ok) return fail('INTERNAL_INVARIANT', deltaSignRes.error.message);
      deltaSign = deltaSignRes.sign;
    }

    let common;
    try {
      const inter = core.intersectDomains(domainForCore(defA.domain), domainForCore(defB.domain));
      common = inter;
    } catch (err) {
      return internalFailure('定义域交集计算', err);
    }

    const baseResult = {
      ok: true,
      classification: 'none',
      resolution: 'exact',
      reason: null,
      commonDomain: {
        min: common.domain.min === null ? null : common.domain.min,
        max: common.domain.max === null ? null : common.domain.max,
        minClosed: !!common.domain.minClosed,
        maxClosed: !!common.domain.maxClosed,
        empty: !!common.empty
      },
      overlapDomain: null,
      points: [],
      excludedPoints: [],
      difference: buildDifferenceExact(A, B, C, deltaEx, deltaSign)
    };

    if (common.empty) {
      baseResult.classification = 'none';
      baseResult.reason = 'empty-domain';
      return baseResult;
    }

    const commonDomain = domainForCore(common.domain);

    // 恒等情形（A=B=C=0）
    if (isZeroExact(A) && isZeroExact(B) && isZeroExact(C)) {
      if (core.domainIsSingleton(common.domain)) {
        const x = common.domain.min;
        const yRes = core.evaluatePolynomialExact(defA, x);
        if (!yRes.ok) return fail(yRes.error.code || 'INTERNAL_INVARIANT', yRes.error.message, { field: 'defA' });
        const yB = core.evaluatePolynomialExact(defB, x);
        if (!yB.ok) return fail(yB.error.code || 'INTERNAL_INVARIANT', yB.error.message, { field: 'defB' });
        const cmpY = compareChecked(yRes.value, yB.value);
        if (!cmpY.ok) return fail(cmpY.error.code, cmpY.error.message);
        if (cmpY.sign !== 0) return fail('INTERNAL_INVARIANT', '恒等函数在公共点精确值不一致');
        baseResult.classification = 'single';
        baseResult.reason = null;
        baseResult.overlapDomain = null;
        baseResult.points = [{
          x: x,
          y: yRes.value,
          approx: approxPair(x, yRes.value),
          multiplicity: null,
          kind: 'coincident-point',
          onBoundary: true,
          resolution: 'exact'
        }];
        baseResult.excludedPoints = [];
        return baseResult;
      }
      baseResult.classification = 'coincident';
      baseResult.reason = null;
      baseResult.overlapDomain = cloneDomainForResult(common.domain);
      baseResult.points = [];
      baseResult.excludedPoints = [];
      return baseResult;
    }

    // 求代数根（不依赖定义域）
    const roots = [];
    if (isZeroExact(A)) {
      if (isZeroExact(B)) {
        // 常数差非零
        baseResult.classification = 'none';
        baseResult.reason = 'parallel-distinct';
        return baseResult;
      }
      const x = ratDivPair(ratMulPair(exactFromRat({ n: -1n, d: 1n }), C).value, B);
      if (!x.ok) return x;
      roots.push({ x: x.value, multiplicity: 1, kind: 'cross' });
    } else {
      if (deltaSign < 0) {
        baseResult.classification = 'none';
        baseResult.reason = 'no-real-roots';
        return baseResult;
      }
      const minusB = ratMulPair(exactFromRat({ n: -1n, d: 1n }), B);
      if (!minusB.ok) return minusB;
      if (deltaSign === 0) {
        const twoA = ratMulPair(exactFromRat({ n: 2n, d: 1n }), A);
        if (!twoA.ok) return twoA;
        const x = ratDivPair(minusB.value, twoA.value);
        if (!x.ok) return x;
        roots.push({ x: x.value, multiplicity: 2, kind: 'tangent' });
      } else {
        // Δ > 0：判断 Δ 是否为有理数平方
        const sq = core.exact.isPerfectSquare(deltaEx);
        if (!sq.ok) return fail(sq.error.code || 'INTERNAL_INVARIANT', sq.error.message);
        const twoA = ratMulPair(exactFromRat({ n: 2n, d: 1n }), A);
        if (!twoA.ok) return twoA;
        const p0 = ratDivPair(minusB.value, twoA.value);
        if (!p0.ok) return p0;
        if (sq.isSquare) {
          const sqrtD = sq.sqrt;
          const x1 = ratDivPair(ratSubPair(minusB.value, sqrtD).value, twoA.value);
          if (!x1.ok) return x1;
          const x2 = ratDivPair(ratAddPair(minusB.value, sqrtD).value, twoA.value);
          if (!x2.ok) return x2;
          roots.push({ x: x1.value, multiplicity: 1, kind: 'cross' });
          roots.push({ x: x2.value, multiplicity: 1, kind: 'cross' });
        } else {
          const q0 = ratDivPair(exactFromRat({ n: 1n, d: 1n }), twoA.value);
          if (!q0.ok) return q0;
          const negQ = core.exact.neg(q0.value);
          if (!negQ.ok) return fail(negQ.error.code, negQ.error.message);
          const root1 = core.exact.createSurd(p0.value, q0.value, deltaEx);
          if (!root1.ok) return fail(root1.error.code, root1.error.message);
          const root2 = core.exact.createSurd(p0.value, negQ.value, deltaEx);
          if (!root2.ok) return fail(root2.error.code, root2.error.message);
          roots.push({ x: root1.value, multiplicity: 1, kind: 'cross' });
          roots.push({ x: root2.value, multiplicity: 1, kind: 'cross' });
        }
      }
    }

    const sorted = sortRootsExact(roots);
    if (!sorted.ok) {
      return fail(sorted.error.code || 'UNSUPPORTED_EXACT_COMPARISON', sorted.error.message || '根排序失败');
    }

    const points = [];
    const excluded = [];
    for (const root of sorted.roots) {
      const pointRes = checkRootY(defA, defB, root.x, root.multiplicity, root.kind);
      if (!pointRes.ok) return pointRes;
      const inDomain = core.domainContainsExact(commonDomain, root.x);
      if (inDomain) {
        points.push({
          x: pointRes.x,
          y: pointRes.y,
          approx: pointRes.approx,
          multiplicity: pointRes.multiplicity,
          kind: pointRes.kind,
          onBoundary: isOnBoundary(commonDomain, root.x),
          resolution: 'exact'
        });
      } else {
        excluded.push({
          x: pointRes.x,
          y: pointRes.y,
          approx: pointRes.approx,
          multiplicity: pointRes.multiplicity,
          kind: pointRes.kind,
          reason: 'out-of-domain'
        });
      }
    }

    baseResult.points = points;
    baseResult.excludedPoints = excluded;

    if (points.length === 0) {
      baseResult.classification = 'none';
      baseResult.reason = 'filtered-by-domain';
      return baseResult;
    }
    if (points.length === 1) {
      if (points[0].multiplicity === 2) {
        baseResult.classification = 'tangent';
        baseResult.reason = null;
      } else {
        baseResult.classification = 'single';
        baseResult.reason = null;
      }
      baseResult.overlapDomain = null;
      return baseResult;
    }
    // points.length === 2
    baseResult.classification = 'two';
    baseResult.reason = null;
    baseResult.overlapDomain = null;
    return baseResult;
  }

  function plainDomain(domain) {
    if (!domain) return null;
    return {
      min: domain.min === null || domain.min === undefined ? null : core.exact.toPlain(domain.min),
      max: domain.max === null || domain.max === undefined ? null : core.exact.toPlain(domain.max),
      minClosed: !!domain.minClosed,
      maxClosed: !!domain.maxClosed
    };
  }

  function plainPoint(p, includeBoundary) {
    const out = {
      x: core.exact.toPlain(p.x),
      y: core.exact.toPlain(p.y),
      approx: {
        x: cloneApprox(p.approx.x),
        y: cloneApprox(p.approx.y)
      },
      multiplicity: p.multiplicity === undefined ? null : p.multiplicity,
      kind: p.kind
    };
    if (includeBoundary) {
      out.onBoundary = !!p.onBoundary;
      out.resolution = p.resolution || 'exact';
    }
    if (p.reason) out.reason = p.reason;
    return out;
  }

  function cloneApprox(a) {
    if (!a || typeof a !== 'object') return a;
    const out = { status: a.status, value: a.value === undefined ? null : a.value };
    if (a.subnormal !== undefined) out.subnormal = !!a.subnormal;
    if (a.reason !== undefined) out.reason = a.reason;
    return out;
  }

  function toPlainResult(result) {
    if (!hasCore()) return fail('INTERNAL_INVARIANT', coreUnavailableMessage());
    if (!result || result.ok !== true) {
      return { ok: false, error: result && result.error ? Object.assign({}, result.error) : { code: 'INVALID_RESULT', message: '无效结果' } };
    }
    const common = {
      min: result.commonDomain.min === null ? null : core.exact.toPlain(result.commonDomain.min),
      max: result.commonDomain.max === null ? null : core.exact.toPlain(result.commonDomain.max),
      minClosed: !!result.commonDomain.minClosed,
      maxClosed: !!result.commonDomain.maxClosed,
      empty: !!result.commonDomain.empty
    };
    const diff = {
      A: core.exact.toPlain(result.difference.A),
      B: core.exact.toPlain(result.difference.B),
      C: core.exact.toPlain(result.difference.C),
      discriminant: result.difference.discriminant === null ? null : core.exact.toPlain(result.difference.discriminant),
      discriminantSign: result.difference.discriminantSign === null ? null : result.difference.discriminantSign
    };
    return {
      ok: true,
      classification: result.classification,
      resolution: result.resolution,
      reason: result.reason,
      commonDomain: common,
      overlapDomain: result.overlapDomain ? plainDomain(result.overlapDomain) : null,
      points: (result.points || []).map((p) => plainPoint(p, true)),
      excludedPoints: (result.excludedPoints || []).map((p) => plainPoint(p, false)),
      difference: diff
    };
  }

  function toPointSpec(result, index) {
    if (!hasCore()) return fail('INTERNAL_INVARIANT', coreUnavailableMessage());
    if (!result || result.ok !== true || !Array.isArray(result.points)) {
      return fail('INVALID_RESULT', '无效的求解结果');
    }
    if (result.classification !== 'single' && result.classification !== 'tangent' && result.classification !== 'two') {
      return fail('NOT_DISCRETE', '该结果不是可转换为单点的离散交点（无交点或两函数重合）');
    }
    if (!Number.isInteger(index) || index < 0 || index >= result.points.length) {
      return fail('INVALID_INDEX', '交点索引越界');
    }
    const p = result.points[index];
    if (p.approx.x.status !== 'finite' || p.approx.y.status !== 'finite') {
      return fail('NOT_FINITE_APPROX', '交点近似坐标不是有限数值，无法转换为几何点');
    }
    return {
      ok: true,
      spec: {
        x: p.approx.x.value,
        y: p.approx.y.value,
        exact: {
          x: core.exact.toPlain(p.x),
          y: core.exact.toPlain(p.y)
        },
        source: {
          kind: 'function-intersection',
          index: index,
          multiplicity: p.multiplicity === undefined ? null : p.multiplicity,
          pointKind: p.kind
        },
        approx: true
      }
    };
  }

  return {
    VERSION: '1.0.0',
    solve: solve,
    toPlainResult: toPlainResult,
    toPointSpec: toPointSpec
  };
});
