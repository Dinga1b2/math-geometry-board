/* F1.1 函数核心引擎单元测试：交点分类、定义域、域外根坐标、结果不变量与序列化 */
const assert = require('assert');
const path = require('path');
const core = require(path.join(__dirname, '..', 'js/functions/function-core.js'));
const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
const exact = core.exact;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + ' :: ' + (err && err.message ? err.message : err));
  }
}

function makeDef(expr, domainText) {
  let text = 'y=' + expr;
  if (domainText !== undefined && domainText !== null) {
    text += '; x∈' + domainText;
  }
  const res = core.parseFunction(text);
  assert.ok(res.ok, `parse failed ${text}: ${JSON.stringify(res.error)}`);
  return res.definition;
}

function fmt(ex) {
  return exact.format(ex);
}

function checkPointExact(defA, defB, p) {
  const ya = core.evaluatePolynomialExact(defA, p.x);
  assert.ok(ya.ok, 'defA exact eval failed');
  const yb = core.evaluatePolynomialExact(defB, p.x);
  assert.ok(yb.ok, 'defB exact eval failed');
  assert.strictEqual(exact.compare(ya.value, yb.value).sign, 0, 'f(x) != g(x)');
  assert.strictEqual(exact.compare(ya.value, p.y).sign, 0, 'stored y mismatch');
}

function checkInvariants(result, defA, defB) {
  assert.ok(result && result.ok, 'result.ok expected');
  assert.strictEqual(result.resolution, 'exact');
  const cls = result.classification;
  assert.ok(['none', 'single', 'tangent', 'two', 'coincident', 'indeterminate'].includes(cls), 'unknown classification ' + cls);
  assert.ok(Array.isArray(result.points));
  assert.ok(Array.isArray(result.excludedPoints));
  for (const p of result.points) {
    checkPointExact(defA, defB, p);
    assert.strictEqual(core.domainContainsExact(result.commonDomain, p.x), true, 'point outside domain');
    assert.strictEqual(p.approx.x.status, 'finite');
    assert.strictEqual(p.approx.y.status, 'finite');
  }
  for (const p of result.excludedPoints) {
    checkPointExact(defA, defB, p);
    assert.strictEqual(core.domainContainsExact(result.commonDomain, p.x), false, 'excluded point inside domain');
    assert.strictEqual(p.reason, 'out-of-domain');
    assert.strictEqual(p.approx.x.status, 'finite');
    assert.strictEqual(p.approx.y.status, 'finite');
  }
  const ordered = (arr) => {
    for (let i = 1; i < arr.length; i++) {
      const c = exact.compare(arr[i - 1].x, arr[i].x);
      assert.ok(c.ok && c.sign <= 0, 'points not sorted ascending');
    }
  };
  ordered(result.points);
  ordered(result.excludedPoints);

  if (cls === 'none') {
    assert.ok(['no-real-roots', 'parallel-distinct', 'empty-domain', 'filtered-by-domain'].includes(result.reason), 'bad none reason ' + result.reason);
    assert.strictEqual(result.points.length, 0);
    if (result.reason === 'filtered-by-domain') assert.ok(result.excludedPoints.length > 0);
    else assert.strictEqual(result.excludedPoints.length, 0);
    assert.strictEqual(result.overlapDomain, null);
  } else if (cls === 'single') {
    assert.strictEqual(result.reason, null);
    assert.strictEqual(result.points.length, 1);
    const p = result.points[0];
    if (p.kind === 'coincident-point') {
      assert.strictEqual(p.multiplicity, null);
      assert.strictEqual(result.excludedPoints.length, 0);
    } else {
      assert.strictEqual(p.kind, 'cross');
      assert.strictEqual(p.multiplicity, 1);
      assert.ok(result.excludedPoints.length === 0 || result.excludedPoints.length === 1);
      for (const ex of result.excludedPoints) assert.strictEqual(ex.kind, 'cross');
    }
    assert.strictEqual(result.overlapDomain, null);
  } else if (cls === 'tangent') {
    assert.strictEqual(result.reason, null);
    assert.strictEqual(result.points.length, 1);
    assert.strictEqual(result.points[0].kind, 'tangent');
    assert.strictEqual(result.points[0].multiplicity, 2);
    assert.strictEqual(result.excludedPoints.length, 0);
    assert.strictEqual(result.overlapDomain, null);
  } else if (cls === 'two') {
    assert.strictEqual(result.reason, null);
    assert.strictEqual(result.points.length, 2);
    for (const p of result.points) {
      assert.strictEqual(p.kind, 'cross');
      assert.strictEqual(p.multiplicity, 1);
    }
    assert.strictEqual(result.excludedPoints.length, 0);
    assert.strictEqual(result.overlapDomain, null);
  } else if (cls === 'coincident') {
    assert.strictEqual(result.reason, null);
    assert.strictEqual(result.points.length, 0);
    assert.strictEqual(result.excludedPoints.length, 0);
    assert.ok(result.overlapDomain !== null);
  }
}

function runCase(name, fExpr, fDomain, gExpr, gDomain, expected, extraCheck) {
  test(name, () => {
    const defA = makeDef(fExpr, fDomain);
    const defB = makeDef(gExpr, gDomain);
    const result = solver.solve(defA, defB);
    assert.ok(result.ok, 'solve failed: ' + (result.ok ? '' : (result.error ? result.error.code + ' ' + result.error.message : 'unknown')));
    assert.strictEqual(result.classification, expected.classification, `classification ${result.classification} expected ${expected.classification}`);
    assert.strictEqual(result.reason, expected.reason === undefined ? null : expected.reason, `reason ${result.reason}`);
    const expPoints = expected.points || [];
    assert.strictEqual(result.points.length, expPoints.length, `points count ${result.points.length} expected ${expPoints.length}`);
    for (let i = 0; i < expPoints.length; i++) {
      const ep = expPoints[i];
      const p = result.points[i];
      assert.strictEqual(fmt(p.x), ep.x, `point[${i}].x`);
      assert.strictEqual(fmt(p.y), ep.y, `point[${i}].y`);
      assert.strictEqual(p.multiplicity, ep.mult === undefined ? 1 : ep.mult, `point[${i}].mult`);
      assert.strictEqual(p.kind, ep.kind === undefined ? 'cross' : ep.kind, `point[${i}].kind`);
      assert.strictEqual(p.resolution, 'exact');
      if (ep.onBoundary !== undefined) assert.strictEqual(p.onBoundary, ep.onBoundary);
    }
    const expExcluded = expected.excluded || [];
    assert.strictEqual(result.excludedPoints.length, expExcluded.length, `excluded count ${result.excludedPoints.length} expected ${expExcluded.length}`);
    for (let i = 0; i < expExcluded.length; i++) {
      const ep = expExcluded[i];
      const p = result.excludedPoints[i];
      assert.strictEqual(fmt(p.x), ep.x, `excluded[${i}].x`);
      assert.strictEqual(fmt(p.y), ep.y, `excluded[${i}].y`);
      assert.strictEqual(p.multiplicity, ep.mult === undefined ? 1 : ep.mult, `excluded[${i}].mult`);
      assert.strictEqual(p.kind, ep.kind === undefined ? 'cross' : ep.kind, `excluded[${i}].kind`);
      assert.strictEqual(p.reason, 'out-of-domain');
    }
    if (expected.overlap) {
      assert.ok(result.overlapDomain, 'overlapDomain missing');
      const od = result.overlapDomain;
      assert.strictEqual(od.min === null ? null : fmt(od.min), expected.overlap.min);
      assert.strictEqual(od.max === null ? null : fmt(od.max), expected.overlap.max);
      assert.strictEqual(od.minClosed, expected.overlap.minClosed);
      assert.strictEqual(od.maxClosed, expected.overlap.maxClosed);
    } else if (expected.classification === 'coincident' && !expected.overlap) {
      assert.ok(result.overlapDomain, 'coincident overlapDomain missing');
      assert.strictEqual(result.overlapDomain.min, null);
      assert.strictEqual(result.overlapDomain.max, null);
    } else {
      assert.strictEqual(result.overlapDomain, null, 'overlapDomain should be null');
    }
    checkInvariants(result, defA, defB);
    if (extraCheck) extraCheck(result, defA, defB);
  });
}

/* ============================ 交点矩阵 I1–I36 ============================ */

runCase('I1 一次×一次唯一交点 (x+1, -x+3) -> (1,2)', 'x+1', null, '-x+3', null,
  { classification: 'single', points: [{ x: '1', y: '2' }] });

runCase('I2 一次×一次平行无解 (x+1, x+2)', 'x+1', null, 'x+2', null,
  { classification: 'none', reason: 'parallel-distinct' });

runCase('I3 一次×一次恒等重合 2(x+1) 与 2x+2', '2(x+1)', null, '2x+2', null,
  { classification: 'coincident', overlap: { min: null, max: null, minClosed: false, maxClosed: false } });

runCase('I4 一次×二次两交点 x=x^2 -> (0,0),(1,1)', 'x', null, 'x^2', null,
  { classification: 'two', points: [{ x: '0', y: '0' }, { x: '1', y: '1' }] });

runCase('I5 相切修正：2x-1=x^2 仅 (1,1) 重数 2', '2x-1', null, 'x^2', null,
  { classification: 'tangent', points: [{ x: '1', y: '1', mult: 2, kind: 'tangent' }] });

runCase('I6 二次无实根 x^2+1=0', 'x^2+1', null, '0', null,
  { classification: 'none', reason: 'no-real-roots' });

runCase('I7 二次×二次两交点 (1,2),(2,3)', 'x^2-2x+3', null, '-x^2+4x-1', null,
  { classification: 'two', points: [{ x: '1', y: '2' }, { x: '2', y: '3' }] });

runCase('I8 二次×二次相切 x^2 与 2x^2-2x+1 -> (1,1)', 'x^2', null, '2x^2-2x+1', null,
  { classification: 'tangent', points: [{ x: '1', y: '1', mult: 2, kind: 'tangent' }] });

runCase('I9 二次×二次无交点 x^2 与 2x^2+1', 'x^2', null, '2x^2+1', null,
  { classification: 'none', reason: 'no-real-roots' });

runCase('I10 二次×二次退化为一次 x^2+x 与 x^2+2 -> (2,6)', 'x^2+x', null, 'x^2+2', null,
  { classification: 'single', points: [{ x: '2', y: '6' }] });

runCase('I11 二次表达式恒等 x^2-2x+1 与 (x-1)^2', 'x^2-2x+1', null, '(x-1)^2', null,
  { classification: 'coincident', overlap: { min: null, max: null, minClosed: false, maxClosed: false } });

runCase('I12 小数表达式恒等 (x-0.1)^2 与 x^2-0.2x+0.01', '(x-0.1)^2', null, 'x^2-0.2x+0.01', null,
  { classification: 'coincident', overlap: { min: null, max: null, minClosed: false, maxClosed: false } });

runCase('I13 小数精确相切 x^2-0.2x+0.01=0 -> (1/10,0)', 'x^2-0.2x+0.01', null, '0', null,
  { classification: 'tangent', points: [{ x: '1/10', y: '0', mult: 2, kind: 'tangent' }] });

runCase('I14 近相切负判别式 x^2-0.2x+0.010001=0 无实根', 'x^2-0.2x+0.010001', null, '0', null,
  { classification: 'none', reason: 'no-real-roots' });

runCase('I15 近相切正判别式 x^2-0.2x+0.009999=0 -> 99/1000,101/1000', 'x^2-0.2x+0.009999', null, '0', null,
  { classification: 'two', points: [{ x: '99/1000', y: '0' }, { x: '101/1000', y: '0' }] });

runCase('I16 极小常数差不误判重合 x^2 与 x^2+10^-12', 'x^2', null, 'x^2+1/1000000000000', null,
  { classification: 'none', reason: 'parallel-distinct' });

runCase('I17 定义域排除一根：[0.5,2] 中 x=x^2 仅 (1,1)', 'x', '[0.5,2]', 'x^2', null,
  { classification: 'single', points: [{ x: '1', y: '1' }], excluded: [{ x: '0', y: '0' }] });

runCase('I18 闭区间 [0,1] 保留两端：(0,0),(1,1)', 'x', '[0,1]', 'x^2', null,
  { classification: 'two', points: [{ x: '0', y: '0' }, { x: '1', y: '1' }] });

runCase('I19 开区间 (0,1) 排除全部根 -> none filtered-by-domain', 'x', '(0,1)', 'x^2', null,
  { classification: 'none', reason: 'filtered-by-domain', excluded: [{ x: '0', y: '0' }, { x: '1', y: '1' }] });

runCase('I20 半开区间 [0,1)：保留 0 排除 1', 'x', '[0,1)', 'x^2', null,
  { classification: 'single', points: [{ x: '0', y: '0' }], excluded: [{ x: '1', y: '1' }] });

runCase('I21 相切点在闭左端 [1,2]：保留 (1,1)', '2x-1', '[1,2]', 'x^2', null,
  { classification: 'tangent', points: [{ x: '1', y: '1', mult: 2, kind: 'tangent', onBoundary: true }] });

runCase('I22 相切点在开左端 (1,2]：排除 (1,1) 仍具完整坐标', '2x-1', '(1,2]', 'x^2', null,
  { classification: 'none', reason: 'filtered-by-domain', excluded: [{ x: '1', y: '1', mult: 2, kind: 'tangent' }] },
  (result, defA, defB) => {
    // 直接验证域外求值职责拆分
    const out = core.evaluateExact(defA, exact.createRational(1, 1).value);
    assert.ok(!out.ok && out.error.code === 'OUT_OF_DOMAIN');
    const poly = core.evaluatePolynomialExact(defA, exact.createRational(1, 1).value);
    assert.ok(poly.ok);
    assert.strictEqual(fmt(poly.value), '1');
    const yB = core.evaluatePolynomialExact(defB, exact.createRational(1, 1).value);
    assert.ok(yB.ok);
    assert.strictEqual(fmt(result.excludedPoints[0].y), fmt(yB.value));
  });

runCase('I23 定义域交集为空：[0,0.5] 与 [0.75,2]', 'x', '[0,0.5]', 'x^2', '[0.75,2]',
  { classification: 'none', reason: 'empty-domain' });

runCase('I24 无理根 ±√2：x^2-2=0', 'x^2-2', null, '0', null,
  { classification: 'two', points: [{ x: '-√2', y: '0' }, { x: '√2', y: '0' }] },
  (result) => {
    assert.ok(Math.abs(result.points[0].approx.x.value + Math.SQRT2) < 1e-12);
    assert.ok(Math.abs(result.points[1].approx.x.value - Math.SQRT2) < 1e-12);
  });

runCase('I25 无理根定义域筛选 [0,2]：保留 √2 排除 -√2', 'x^2-2', '[0,2]', '0', null,
  { classification: 'single', points: [{ x: '√2', y: '0' }], excluded: [{ x: '-√2', y: '0' }] });

runCase('I26 恒等函数共同域 [-2,2]∩[0,3]=[0,2] -> coincident', 'x', '[-2,2]', 'x', '[0,3]',
  { classification: 'coincident', overlap: { min: '0', max: '2', minClosed: true, maxClosed: true } });

runCase('I27 恒等函数共同域单点 {1}（默认待确认设计）-> single coincident-point', 'x', '[0,1]', 'x', '[1,2]',
  { classification: 'single', points: [{ x: '1', y: '1', mult: null, kind: 'coincident-point', onBoundary: true }] });

runCase('I28 恒等函数共同域为空 [0,1]∩(1,2]', 'x', '[0,1]', 'x', '(1,2]',
  { classification: 'none', reason: 'empty-domain' });

test('I29 常数函数：2=2 重合；2=3 无交点', () => {
  const a = makeDef('2', null);
  const b = makeDef('2', null);
  const r1 = solver.solve(a, b);
  assert.ok(r1.ok && r1.classification === 'coincident');
  checkInvariants(r1, a, b);
  const c = makeDef('3', null);
  const r2 = solver.solve(a, c);
  assert.ok(r2.ok && r2.classification === 'none' && r2.reason === 'parallel-distinct');
  checkInvariants(r2, a, c);
});

runCase('I30 公共闭端点交点：域 [1,2] 与 [0,1] 根恰为 1 -> (1,2)', 'x+1', '[1,2]', '-x+3', '[0,1]',
  { classification: 'single', points: [{ x: '1', y: '2', onBoundary: true }] });

runCase('I31 负首项二次：-x^2=-1 -> (-1,-1),(1,-1)', '-x^2', null, '-1', null,
  { classification: 'two', points: [{ x: '-1', y: '-1' }, { x: '1', y: '-1' }] });

runCase('I32 无理根全部被域排除：[1.4143,2] 不含 ±√2 -> filtered-by-domain', 'x^2-2', '[1.4143,2]', '0', null,
  { classification: 'none', reason: 'filtered-by-domain', excluded: [{ x: '-√2', y: '0' }, { x: '√2', y: '0' }] });

runCase('I33 小数和精确性 x-(0.1+0.2)=0 在 [0,0.3] 闭端点为 (3/10,0)', 'x-(0.1+0.2)', '[0,0.3]', '0', null,
  { classification: 'single', points: [{ x: '3/10', y: '0', onBoundary: true }] });

runCase('I34 同一根被开右端 [0,0.3) 排除 -> filtered-by-domain', 'x-(0.1+0.2)', '[0,0.3)', '0', null,
  { classification: 'none', reason: 'filtered-by-domain', excluded: [{ x: '3/10', y: '0' }] });

runCase('I35 域外有理根完整坐标：x^2+x=2，[0,5] 排除 (-2,2)', 'x^2+x', '[0,5]', '2', null,
  { classification: 'single', points: [{ x: '1', y: '2' }], excluded: [{ x: '-2', y: '2' }] });

runCase('I36 域外无理根完整坐标：x^2=x+1，[0,2] 排除负根，双坐标均精确根式', 'x^2', '[0,2]', 'x+1', null,
  {
    classification: 'single',
    points: [{ x: '1/2 + 1/2√5', y: '3/2 + 1/2√5' }],
    excluded: [{ x: '1/2 - 1/2√5', y: '3/2 - 1/2√5' }]
  });

/* ============================ S3 / S4 / 转换接口 ============================ */

test('S3 域外相切结果 plain 序列化：完整坐标/重数/approx/原因', () => {
  const defA = makeDef('2x-1', '(1,2]');
  const defB = makeDef('x^2', null);
  const result = solver.solve(defA, defB);
  assert.ok(result.ok);
  const plain = solver.toPlainResult(result);
  const json = JSON.stringify(plain);
  assert.ok(typeof json === 'string');
  assert.strictEqual(plain.classification, 'none');
  assert.strictEqual(plain.reason, 'filtered-by-domain');
  assert.strictEqual(plain.points.length, 0);
  assert.strictEqual(plain.excludedPoints.length, 1);
  const ex = plain.excludedPoints[0];
  assert.strictEqual(ex.x.kind, 'rational');
  assert.strictEqual(ex.x.n, '1');
  assert.strictEqual(ex.y.n, '1');
  assert.strictEqual(ex.multiplicity, 2);
  assert.strictEqual(ex.kind, 'tangent');
  assert.strictEqual(ex.reason, 'out-of-domain');
  assert.strictEqual(ex.approx.x.status, 'finite');
  assert.strictEqual(ex.approx.y.status, 'finite');
  assert.strictEqual(plain.difference.A.kind, 'rational');
  assert.strictEqual(plain.difference.discriminant.n, '0');
  // 原始结果不可直接 JSON 序列化
  assert.throws(() => JSON.stringify(result), TypeError);
});

test('E12 toPointSpec：单点/相切可取，重合 NOT_DISCRETE，越界 INVALID_INDEX，非有限 NOT_FINITE_APPROX', () => {
  const a = makeDef('x+1', null);
  const b = makeDef('-x+3', null);
  const r = solver.solve(a, b);
  const specRes = solver.toPointSpec(r, 0);
  assert.ok(specRes.ok);
  assert.strictEqual(specRes.spec.x, 1);
  assert.strictEqual(specRes.spec.y, 2);
  assert.strictEqual(specRes.spec.exact.x.kind, 'rational');
  assert.strictEqual(specRes.spec.source.kind, 'function-intersection');
  assert.strictEqual(specRes.spec.approx, true);
  const c = makeDef('2(x+1)', null);
  const d = makeDef('2x+2', null);
  const co = solver.solve(c, d);
  assert.strictEqual(solver.toPointSpec(co, 0).error.code, 'NOT_DISCRETE');
  assert.strictEqual(solver.toPointSpec(r, 3).error.code, 'INVALID_INDEX');
  const fake = {
    ok: true,
    classification: 'single',
    points: [{ x: r.points[0].x, y: r.points[0].y, approx: { x: { status: 'overflow', value: null }, y: { status: 'finite', value: 2 } }, multiplicity: 1, kind: 'cross' }]
  };
  assert.strictEqual(solver.toPointSpec(fake, 0).error.code, 'NOT_FINITE_APPROX');
});

test('S4 全矩阵不变量汇总复核 + 纯函数重复调用', () => {
  const pairs = [
    ['x+1', '-x+3'],
    ['2x-1', 'x^2'],
    ['x^2-2', '0'],
    ['x', 'x']
  ];
  for (const [fs, gs] of pairs) {
    const f = makeDef(fs, null);
    const g = makeDef(gs, null);
    const r1 = solver.solve(f, g);
    const r2 = solver.solve(f, g);
    assert.ok(r1.ok && r2.ok);
    assert.strictEqual(JSON.stringify(solver.toPlainResult(r1)), JSON.stringify(solver.toPlainResult(r2)));
    checkInvariants(r1, f, g);
  }
});

/* ============================ R4 / R6 补充测试 ============================ */

test('R4 difference.discriminant：A≠0 返回真实判别式；A=0 返回 null', () => {
  const linearPair = solver.solve(makeDef('x+1', null), makeDef('-x+3', null));
  assert.ok(linearPair.ok);
  assert.strictEqual(linearPair.difference.discriminant, null);
  assert.strictEqual(linearPair.difference.discriminantSign, null);
  const parallel = solver.solve(makeDef('x+1', null), makeDef('x+2', null));
  assert.ok(parallel.ok && parallel.classification === 'none');
  assert.strictEqual(parallel.difference.discriminant, null);
  assert.strictEqual(parallel.difference.discriminantSign, null);
  const constDiff = solver.solve(makeDef('2', null), makeDef('3', null));
  assert.ok(constDiff.ok && constDiff.classification === 'none');
  assert.strictEqual(constDiff.difference.discriminant, null);
  assert.strictEqual(constDiff.difference.discriminantSign, null);
  const constCoincident = solver.solve(makeDef('2', null), makeDef('2', null));
  assert.ok(constCoincident.ok && constCoincident.classification === 'coincident');
  assert.strictEqual(constCoincident.difference.discriminant, null);
  assert.strictEqual(constCoincident.difference.discriminantSign, null);
  // A ≠ 0 时返回真实判别式
  const quad = solver.solve(makeDef('x', null), makeDef('x^2', null));
  assert.ok(quad.ok);
  assert.strictEqual(quad.difference.discriminantSign, 1);
  assert.strictEqual(fmt(quad.difference.discriminant), '1');
  const tangent = solver.solve(makeDef('2x-1', null), makeDef('x^2', null));
  assert.ok(tangent.ok && tangent.classification === 'tangent');
  assert.strictEqual(tangent.difference.discriminantSign, 0);
  assert.strictEqual(fmt(tangent.difference.discriminant), '0');
  const plainLinear = solver.toPlainResult(linearPair);
  assert.ok(typeof JSON.stringify(plainLinear) === 'string');
  assert.strictEqual(plainLinear.difference.discriminant, null);
  assert.strictEqual(plainLinear.difference.discriminantSign, null);
});

test('R6 求解器错误分类：已知 INVALID_DEFINITION；未知内部异常 INTERNAL_INVARIANT', () => {
  const known = solver.solve(null, null);
  assert.strictEqual(known.ok, false);
  assert.strictEqual(known.error.code, 'INVALID_DEFINITION');
  const evil = {};
  Object.defineProperty(evil, 'schemaVersion', {
    get() { throw new Error('solver-internal-boom'); }
  });
  const res = solver.solve(evil, evil);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error.code, 'INTERNAL_INVARIANT');
  assert.ok(/solver-internal-boom/.test(res.error.message));
  assert.ok(!/\s+at\s/.test(res.error.message));
});

/* ============================ 汇总 ============================ */

console.log('\n===== function-solver 单元测试结果 =====');
console.log(`通过：${passed}，失败：${failures.length}`);
if (failures.length) {
  for (const f of failures) console.log(' - ' + f.name + ' :: ' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
process.exit(0);
