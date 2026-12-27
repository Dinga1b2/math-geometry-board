/* F1.1 函数核心引擎单元测试：文法、精确数、定义域、求值、近似与序列化边界 */
const assert = require('assert');
const path = require('path');
const core = require(path.join(__dirname, '..', 'js/functions/function-core.js'));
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

function ratValue(ex) {
  assert.strictEqual(ex.kind, 'rational');
  return ex.value;
}

function ratEq(ex, n, d) {
  const v = ratValue(ex);
  assert.strictEqual(v.n, BigInt(n), `n=${v.n} expected=${n}`);
  assert.strictEqual(v.d, BigInt(d === undefined ? 1 : d), `d=${v.d} expected=${d === undefined ? 1 : d}`);
}

function rawRatEq(r, n, d) {
  assert.ok(r && typeof r.n === 'bigint' && typeof r.d === 'bigint');
  assert.strictEqual(r.n, BigInt(n), `n=${r.n} expected=${n}`);
  assert.strictEqual(r.d, BigInt(d === undefined ? 1 : d), `d=${r.d} expected=${d === undefined ? 1 : d}`);
}

function mustParse(input, opts) {
  const res = core.parseFunction(input, opts);
  assert.ok(res.ok, `parse failed for ${input}: ${JSON.stringify(res.error)}`);
  return res;
}

function mustFail(input, code) {
  const res = core.parseFunction(input);
  assert.ok(!res.ok, `expected fail for ${input}`);
  if (code) assert.strictEqual(res.error.code, code, `${input} -> ${res.error.code} (${res.error.message})`);
  return res;
}

function R(n, d) {
  const r = exact.createRational(n, d === undefined ? 1n : d);
  assert.ok(r.ok, 'createRational failed');
  return r.value;
}

function S(p, q, d) {
  const r = exact.createSurd(
    typeof p === 'object' ? p : BigInt(p),
    typeof q === 'object' ? q : BigInt(q),
    typeof d === 'object' ? d : BigInt(d)
  );
  assert.ok(r.ok, `createSurd failed: ${JSON.stringify(r.error)}`);
  return r.value;
}

function rawRat(n, d) {
  return { kind: 'rational', value: { n: n, d: d } };
}

function isqrtBig(n) {
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  while (x * x > n) x -= 1n;
  return x;
}


function gcdTest(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) { const t = x % y; x = y; y = t; }
  return x || 1n;
}

function ratNormTest(n, d) {
  if (d === 0n) throw new Error('zero denominator');
  if (d < 0n) { n = -n; d = -d; }
  if (n === 0n) return { n: 0n, d: 1n };
  const g = gcdTest(n, d);
  return { n: n / g, d: d / g };
}

function ratAbsDiffTest(a, b) {
  const num = a.n * b.d - b.n * a.d;
  return ratNormTest(num < 0n ? -num : num, a.d * b.d);
}

function ratCmpTest(a, b) {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

function ratMulTest(a, b) {
  return ratNormTest(a.n * b.n, a.d * b.d);
}

function doubleToRational(x) {
  if (x === 0) return { n: 0n, d: 1n };
  if (!Number.isFinite(x)) throw new Error('not finite');
  const negative = x < 0;
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, negative ? -x : x, false);
  const bits = dv.getBigUint64(0, false);
  const expBits = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  let mant;
  let exp;
  if (expBits === 0) {
    mant = frac;
    exp = -1074;
  } else {
    mant = frac + (1n << 52n);
    exp = expBits - 1023 - 52;
  }
  const val = exp >= 0
    ? ratNormTest(mant << BigInt(exp), 1n)
    : ratNormTest(mant, 1n << BigInt(-exp));
  return negative ? { n: -val.n, d: val.d } : val;
}

function checkSubnormalAbs(exactRat, approxValue, boundRat) {
  const got = doubleToRational(approxValue);
  const diff = ratAbsDiffTest(got, exactRat);
  return ratCmpTest(diff, boundRat) <= 0;
}

function sqrtRationalScaled(num, den, bits) {
  const scale = 1n << BigInt(bits);
  const inner = (num * scale * scale) / den;
  return { scaled: isqrtBig(inner), scale: scale };
}

function approxStatus(a) {
  return a && typeof a === 'object' ? a.status : undefined;
}

/* ============================ G：语法/AST/解析 ============================ */

test('G1 优先级：y=-x^2 解析为 -(x^2)', () => {
  const r = mustParse('y=-x^2', { includeAst: true });
  assert.deepStrictEqual(r.ast, {
    type: 'unary', op: '-',
    arg: { type: 'binary', op: '^', left: { type: 'variable', name: 'x' }, right: { type: 'number', text: '2' } }
  });
  ratEq(r.definition.exact.a, -1);
  ratEq(r.definition.exact.b, 0);
  ratEq(r.definition.exact.c, 0);
  assert.strictEqual(r.definition.kind, 'quadratic');
  assert.strictEqual(r.definition.degree, 2);
});

test('G2 优先级：y=(-x)^2 解析为 (-x)^2 = x^2', () => {
  const r = mustParse('y=(-x)^2', { includeAst: true });
  assert.deepStrictEqual(r.ast, {
    type: 'binary', op: '^',
    left: { type: 'unary', op: '-', arg: { type: 'variable', name: 'x' } },
    right: { type: 'number', text: '2' }
  });
  ratEq(r.definition.exact.a, 1);
  ratEq(r.definition.exact.b, 0);
  ratEq(r.definition.exact.c, 0);
});

test('G3 优先级：y=-2^2 解析为 -(2^2) = -4', () => {
  const r = mustParse('y=-2^2', { includeAst: true });
  assert.deepStrictEqual(r.ast, {
    type: 'unary', op: '-',
    arg: { type: 'binary', op: '^', left: { type: 'number', text: '2' }, right: { type: 'number', text: '2' } }
  });
  ratEq(r.definition.exact.c, -4);
  assert.strictEqual(r.definition.kind, 'constant');
  assert.strictEqual(r.definition.degree, 0);
});

test('G4 优先级：y=(-2)^2 解析为 4', () => {
  const r = mustParse('y=(-2)^2', { includeAst: true });
  assert.deepStrictEqual(r.ast, {
    type: 'binary', op: '^',
    left: { type: 'unary', op: '-', arg: { type: 'number', text: '2' } },
    right: { type: 'number', text: '2' }
  });
  ratEq(r.definition.exact.c, 4);
});

test('G5 隐式乘法：y=-2x 与 y=2x^2', () => {
  const r1 = mustParse('y=-2x');
  ratEq(r1.definition.exact.b, -2);
  ratEq(r1.definition.exact.a, 0);
  const r2 = mustParse('y=2x^2');
  ratEq(r2.definition.exact.a, 2);
});

test('G6 除法结合与常量除数：2/3x 与 2/(3x)', () => {
  const r = mustParse('y=2/3x');
  ratEq(r.definition.exact.b, 2, 3);
  assert.strictEqual(r.definition.kind, 'linear');
  mustFail('y=2/(3x)', 'NON_CONSTANT_DIVISOR');
  mustFail('y=1/(x+1)', 'NON_CONSTANT_DIVISOR');
});

test('G7 幂指数限制：x^3、x^-1、2^-1、x^(1+1)', () => {
  for (const s of ['y=x^3', 'y=x^-1', 'y=2^-1', 'y=x^(1+1)']) {
    mustFail(s, 'UNSUPPORTED_EXPONENT');
  }
});

test('G8 展开次数限制：x^2*x 与 (x^2)^2', () => {
  mustFail('y=x^2*x', 'DEGREE_TOO_HIGH');
  mustFail('y=(x^2)^2', 'DEGREE_TOO_HIGH');
});

test('G9 0^0 拒绝', () => {
  mustFail('y=0^0', 'INVALID_POWER');
});

test('G10 括号展开：2(x-1)^2-3', () => {
  const r = mustParse('g(x)=2(x-1)^2-3');
  assert.strictEqual(r.definition.name, 'g');
  ratEq(r.definition.exact.a, 2);
  ratEq(r.definition.exact.b, -4);
  ratEq(r.definition.exact.c, -1);
});

test('G11 有限小数精确规范化：(x-0.1)^2 与 x^2-0.2x+0.01 相等', () => {
  const r1 = mustParse('y=(x-0.1)^2');
  const r2 = mustParse('y=x^2-0.2x+0.01');
  for (const k of ['a', 'b', 'c']) {
    const d = exact.compare(r1.definition.exact[k], r2.definition.exact[k]);
    assert.ok(d.ok && d.sign === 0, k);
  }
  ratEq(r1.definition.exact.a, 1);
  ratEq(r1.definition.exact.b, -1, 5);
  ratEq(r1.definition.exact.c, 1, 100);
});

test('G12 科学计数法稳定返回 UNSUPPORTED_NUMBER（不拆 token）', () => {
  for (const s of ['y=1e3', 'y=1E-3', 'y=.5e2', 'y=2e+3', 'y=1e']) {
    const r = mustFail(s, 'UNSUPPORTED_NUMBER');
    assert.strictEqual(typeof r.error.position, 'number');
    assert.ok(r.error.position >= 2, `${s} pos=${r.error.position}`);
  }
  mustFail('y=0x10', 'UNSUPPORTED_NUMBER');
  mustFail('y=0b10', 'UNSUPPORTED_NUMBER');
});

test('G13 非支持常量/函数：π、√2x、sin(x)', () => {
  mustFail('y=π', 'UNSUPPORTED_CONSTANT');
  mustFail('y=√2x', 'UNSUPPORTED_CONSTANT');
  mustFail('y=sin(x)', 'UNSUPPORTED_IDENTIFIER');
  mustFail('y=1e3x', 'UNSUPPORTED_NUMBER');
  mustFail('y=x@1', 'UNKNOWN_TOKEN');
});

test('G14 左端与语法：x^2、f(y)=x、f(x)=、y=x+', () => {
  mustFail('x^2', 'INVALID_LHS');
  mustFail('f(y)=x', 'INVALID_LHS');
  mustFail('f(x)=', 'INVALID_SYNTAX');
  mustFail('y=x+', 'INVALID_SYNTAX');
  mustFail('y=()', 'INVALID_SYNTAX');
  mustFail('y=1..2', 'INVALID_SYNTAX');
});

test('G15 除零与非恒定除数', () => {
  mustFail('y=2x/0', 'DIVISION_BY_ZERO');
  mustFail('y=1/x', 'NON_CONSTANT_DIVISOR');
  mustFail('y=2x/0.0', 'DIVISION_BY_ZERO');
});

test('G16 定义域解析：混合开闭、无界、单点闭域', () => {
  const r1 = mustParse('f(x)=x^2; x∈[-2,3)');
  ratEq(r1.definition.domain.min, -2);
  assert.strictEqual(r1.definition.domain.minClosed, true);
  ratEq(r1.definition.domain.max, 3);
  assert.strictEqual(r1.definition.domain.maxClosed, false);
  const r2 = mustParse('y=x^2; x∈(-∞,0]');
  assert.strictEqual(r2.definition.domain.min, null);
  assert.strictEqual(r2.definition.domain.minClosed, false);
  ratEq(r2.definition.domain.max, 0);
  assert.strictEqual(r2.definition.domain.maxClosed, true);
  const r3 = mustParse('f(x)=x^2; x∈[1,1]');
  ratEq(r3.definition.domain.min, 1);
  ratEq(r3.definition.domain.max, 1);
  assert.ok(core.domainIsSingleton(r3.definition.domain));
  const d = core.parseDomain('[-1/2, 3/4]');
  assert.ok(d.ok);
  ratEq(d.domain.min, -1, 2);
  ratEq(d.domain.max, 3, 4);
});

test('G17 非法定义域：空/逆序/开单点/闭无穷', () => {
  for (const s of [
    'y=x^2; x∈(1,1]',
    'y=x^2; x∈[1,1)',
    'y=x^2; x∈[2,1]',
    'y=x^2; x∈[-∞,1]',
    'y=x^2; x∈[1,+∞]'
  ]) {
    mustFail(s, 'INVALID_DOMAIN');
  }
});

test('G18 资源上限：长度、括号深度、数字位数', () => {
  mustFail('y=' + 'x+'.repeat(130) + 'x', 'LIMIT_EXCEEDED');
  mustFail('y=' + '('.repeat(25) + 'x' + ')'.repeat(25), 'LIMIT_EXCEEDED');
  mustFail('y=0.' + '1'.repeat(30), 'NUMBER_LIMIT');
});

test('G19 注入样式字符串被拒绝且无副作用', () => {
  const before = Object.keys(globalThis).length;
  assert.ok(!core.parseFunction('y=x;alert(1)').ok);
  const bad = core.parseFunction('y=x+__proto__');
  assert.ok(!bad.ok);
  assert.strictEqual(bad.error.code, 'UNSUPPORTED_IDENTIFIER');
  assert.strictEqual(Object.keys(globalThis).length, before);
  assert.strictEqual(({}).polluted, undefined);
});

test('G20 source 保留、定义不可变、AST 可 JSON 序列化', () => {
  const src = '  f(x) = x^2 - 2x + 1  ';
  const r = mustParse(src, { includeAst: true });
  assert.strictEqual(r.definition.source, src.trim());
  assert.strictEqual(JSON.stringify(r.ast).includes('binary'), true);
  const snapshot = JSON.stringify({
    a: r.definition.exact.a.value.n.toString(),
    b: r.definition.exact.b.value.n.toString(),
    c: r.definition.exact.c.value.n.toString()
  });
  const r2 = mustParse(src);
  const snapshot2 = JSON.stringify({
    a: r2.definition.exact.a.value.n.toString(),
    b: r2.definition.exact.b.value.n.toString(),
    c: r2.definition.exact.c.value.n.toString()
  });
  assert.strictEqual(snapshot, snapshot2);
});

/* ============================ C：ExactNumber 比较与运算 ============================ */

test('C1 有理数比较：1/10 vs 1/10、1/10 vs 1/9', () => {
  const a = exact.compare(R(1, 10), R(1, 10));
  assert.ok(a.ok && a.sign === 0);
  const b = exact.compare(R(1, 10), R(1, 9));
  assert.ok(b.ok && b.sign === -1);
});

test('C2 根式符号：3-2√2 > 0', () => {
  assert.strictEqual(exact.sign(S(3, -2, 2)).sign, 1);
});

test('C3 根式符号：2-2√2 < 0', () => {
  assert.strictEqual(exact.sign(S(2, -2, 2)).sign, -1);
});

test('C4 根式符号：-3+2√2 < 0', () => {
  assert.strictEqual(exact.sign(S(-3, 2, 2)).sign, -1);
});

test('C5 根式符号：-2+3√2 > 0', () => {
  assert.strictEqual(exact.sign(S(-2, 3, 2)).sign, 1);
});

test('C6 p=0 / q=0 根式与有理符号', () => {
  assert.strictEqual(exact.sign(S(0, 1, 2)).sign, 1);
  assert.strictEqual(exact.sign(S(0, -1, 2)).sign, -1);
  assert.strictEqual(exact.sign(R(5)).sign, 1);
  assert.strictEqual(exact.sign(R(-5)).sign, -1);
});

test('C7 根式与有理数比较：√2 vs 1、3/2', () => {
  assert.strictEqual(exact.compare(S(0, 1, 2), R(1)).sign, 1);
  assert.strictEqual(exact.compare(S(0, 1, 2), R(3, 2)).sign, -1);
  assert.strictEqual(exact.compare(S(1, 1, 2), R(2)).sign, 1);
});

test('C8 同 radicand 比较：1+√2 vs 1+√2、1+√2 vs 2+√2、√2 vs 2√2', () => {
  assert.strictEqual(exact.compare(S(1, 1, 2), S(1, 1, 2)).sign, 0);
  assert.strictEqual(exact.compare(S(1, 1, 2), S(2, 1, 2)).sign, -1);
  assert.strictEqual(exact.compare(S(0, 1, 2), S(0, 2, 2)).sign, -1);
});

test('C9 不同 radicand 比较明确报错', () => {
  const r = exact.compare(S(0, 1, 2), S(0, 1, 3));
  assert.ok(!r.ok);
  assert.strictEqual(r.error.code, 'UNSUPPORTED_EXACT_COMPARISON');
  const same = exact.compare(S(0, 1, 2), S(0, 1, 2));
  assert.ok(same.ok && same.sign === 0);
});

test('C10 createSurd 规范化：q=0、平方 radicand', () => {
  assert.ok(exact.compare(S(1, 0, 2), R(1)).sign === 0);
  const s4 = exact.createSurd(1, 1, 4);
  assert.ok(s4.ok && s4.value.kind === 'rational');
  ratEq(s4.value, 3);
  const bad = exact.createSurd(1, 1, 0);
  assert.ok(!bad.ok && bad.error.code === 'INVALID_EXACT_NUMBER');
});

test('C11 不同 radicand / 非有理除数运算明确拒绝', () => {
  const r1 = exact.add(S(0, 1, 2), S(0, 1, 3));
  assert.ok(!r1.ok && r1.error.code === 'UNSUPPORTED_RADICAND_COMBINATION');
  const r2 = exact.mul(S(0, 1, 2), S(0, 1, 3));
  assert.ok(!r2.ok && r2.error.code === 'UNSUPPORTED_RADICAND_COMBINATION');
  const r3 = exact.div(R(1), S(0, 1, 2));
  assert.ok(!r3.ok && r3.error.code === 'UNSUPPORTED_EXACT_OPERATION');
  const r4 = exact.div(R(1), R(0));
  assert.ok(!r4.ok && r4.error.code === 'DIVISION_BY_ZERO');
});

test('C12 同 radicand 运算：(1+√2)+(2+3√2)=3+4√2；(1+√2)(1-√2)=-1', () => {
  const add = exact.add(S(1, 1, 2), S(2, 3, 2));
  assert.ok(add.ok);
  assert.strictEqual(core.exact.format(add.value), '3 + 4√2');
  const mul = exact.mul(S(1, 1, 2), S(1, -1, 2));
  assert.ok(mul.ok && mul.value.kind === 'rational');
  ratEq(mul.value, -1);
});

test('C13 精确定义域边界包含：3/10、√2', () => {
  const closed = mustParse('f(x)=x; x∈[3/10,1]').definition.domain;
  assert.strictEqual(core.domainContainsExact(closed, R(3, 10)), true);
  const open = mustParse('f(x)=x; x∈(3/10,1]').definition.domain;
  assert.strictEqual(core.domainContainsExact(open, R(3, 10)), false);
  const d02 = core.parseDomain('[0,2]').domain;
  assert.strictEqual(core.domainContainsExact(d02, S(0, 1, 2)), true);
  const d23 = core.parseDomain('[2,3]').domain;
  assert.strictEqual(core.domainContainsExact(d23, S(0, 1, 2)), false);
});

test('C14 近似定义域与精确定义域隔离：0.1+0.2 vs 3/10', () => {
  const domain = core.parseDomain('[0, 3/10]').domain;
  assert.strictEqual(core.domainContainsExact(domain, R(3, 10)), true);
  assert.strictEqual(core.domainContainsApprox(domain, 0.1 + 0.2), false);
});

/* ============================ B：近似转换 B1–B16 ============================ */

test('R1-a BigInt 定点平方根：正常/极端/接近平方 radicand 相对误差 ≤2^-24', () => {
  const a = 10000000001n;
  const cases = [
    { name: 'normal d=2', p: 1n, q: 2n, n: 2n, d: 1n },
    { name: 'huge radicand', p: 0n, q: 1n, n: 10n ** 400n + 1n, d: 10n ** 400n },
    { name: 'tiny radicand', p: 0n, q: 1n, n: 2n, d: 10n ** 40n },
    { name: 'near-square radicand', p: 0n, q: 1n, n: a * a + 2n, d: a * a }
  ];
  let maxRel = 0;
  for (const item of cases) {
    const rad = exact.createRational(item.n, item.d).value;
    const def = exact.createSurd(item.p, item.q, rad);
    assert.ok(def.ok, item.name + ' createSurd failed');
    const approx = exact.toApprox(def.value);
    assert.strictEqual(approx.status, 'finite', item.name + ' ' + JSON.stringify(approx));
    assert.strictEqual(approx.subnormal, false, item.name);
    assert.ok(Number.isFinite(approx.value));
    const rn = rad.value.n;
    const rd = rad.value.d;
    const refS = sqrtRationalScaled(rn, rd, 140);
    const sqrtRef = Number(refS.scaled) / Number(refS.scale);
    const xRef = Number(item.p) + Number(item.q) * sqrtRef;
    const rel = Math.abs(approx.value - xRef) / Math.abs(xRef);
    maxRel = Math.max(maxRel, rel);
    assert.ok(rel <= Math.pow(2, -24), item.name + ' rel=' + rel);
  }
  console.log('INFO  R1 maxRel=' + maxRel);
});

test('R1-b 强相消与不可证明回退：阈值上下状态不被近似放宽', () => {
  const above = S(-3363, 2378, 2);
  const aboveRes = exact.toApprox(above);
  assert.strictEqual(aboveRes.status, 'finite');
  assert.ok(aboveRes.value < 0);
  const below = S(-8119, 5741, 2);
  assert.deepStrictEqual(exact.toApprox(below), { status: 'unrepresentable', value: null, reason: 'catastrophic-cancellation' });
  assert.strictEqual(exact.compare(below, R(0)).sign, 1);
  const hugeCancel = S(-(114243n * (10n ** 304n)), 80782n * (10n ** 304n), 2);
  assert.deepStrictEqual(exact.toApprox(hugeCancel), { status: 'unrepresentable', value: null, reason: 'catastrophic-cancellation' });
  assert.strictEqual(exact.compare(hugeCancel, R(0)).sign, -1);
});

test('B1 规范大数比值转换：(10^400+1)/10^400 近似 1（避免 Number 各自溢出）', () => {
  const big = 10n ** 400n;
  const canon = exact.createRational(big + 1n, big);
  assert.ok(canon.ok);
  assert.ok(canon.value.value.n > (1n << 1000n));
  assert.ok(canon.value.value.d > (1n << 1000n));
  const a = exact.toApprox(canon.value);
  assert.deepStrictEqual(a, { status: 'finite', value: 1, subnormal: false });
  // D1：未约分的大数对象不再作为合法 ExactNumber 接受
  const nonCanon = exact.toApprox(rawRat(big, big));
  assert.strictEqual(nonCanon.status, 'unrepresentable');
  assert.strictEqual(nonCanon.reason, 'invalid-exact');
});

test('B2 最小正正规数 2^-1022', () => {
  const a = exact.toApprox(R(1n, 1n << 1022n));
  assert.strictEqual(a.status, 'finite');
  assert.strictEqual(a.value, Math.pow(2, -1022));
  assert.strictEqual(a.subnormal, false);
});

test('B3 最小正次正规数 2^-1074（独立有理参考验证绝对误差 0 ≤ 2^-1075）', () => {
  const a = exact.toApprox(R(1n, 1n << 1074n));
  assert.strictEqual(a.status, 'finite');
  assert.strictEqual(a.value, Number.MIN_VALUE);
  assert.strictEqual(a.subnormal, true);
  const exactValue = { n: 1n, d: 1n << 1074n };
  const bound = { n: 1n, d: 1n << 1075n };
  assert.ok(checkSubnormalAbs(exactValue, a.value, bound), 'absolute error exceeds 2^-1075');
});

test('B4 半最小次正规数 2^-1075：最近偶数舍入到 0 -> underflow', () => {
  const a = exact.toApprox(R(1n, 1n << 1075n));
  assert.deepStrictEqual(a, { status: 'underflow', value: null });
});

test('B5 3·2^-1076 = 0.75 U：舍入到 1 U，独立参考验证绝对误差 2^-1076 ≤ 2^-1075', () => {
  const a = exact.toApprox(R(3n, 1n << 1076n));
  assert.strictEqual(a.status, 'finite');
  assert.strictEqual(a.value, Number.MIN_VALUE);
  assert.strictEqual(a.subnormal, true);
  const exactValue = { n: 3n, d: 1n << 1076n };
  const bound = { n: 1n, d: 1n << 1075n };
  assert.ok(checkSubnormalAbs(exactValue, a.value, bound), 'absolute error exceeds 2^-1075');
});

test('B6 最大有限 Number：MAX=(2^53-1)·2^971', () => {
  const MAX = ((1n << 53n) - 1n) << 971n;
  const a = exact.toApprox(R(MAX, 1n));
  assert.strictEqual(a.status, 'finite');
  assert.strictEqual(a.value, Number.MAX_VALUE);
  assert.strictEqual(a.subnormal, false);
  assert.ok(a.value <= Number.MAX_VALUE);
});

test('B7 溢出阈值：MAX+2^970-1 finite；MAX+2^970 overflow', () => {
  const MAX = ((1n << 53n) - 1n) << 971n;
  const mid = 1n << 970n;
  const below = exact.toApprox(R(MAX + mid - 1n, 1n));
  assert.strictEqual(below.status, 'finite');
  assert.strictEqual(below.value, Number.MAX_VALUE);
  const tie = exact.toApprox(R(MAX + mid, 1n));
  assert.deepStrictEqual(tie, { status: 'overflow', value: null });
});

test('B8 正规舍入中点：1+2^-53 -> 1；1+3·2^-53 -> 1+2^-51', () => {
  const a = exact.toApprox(R((1n << 53n) + 1n, 1n << 53n));
  assert.strictEqual(a.status, 'finite');
  assert.strictEqual(a.value, 1);
  const b = exact.toApprox(R((1n << 53n) + 3n, 1n << 53n));
  assert.strictEqual(b.status, 'finite');
  assert.strictEqual(b.value, 1 + Math.pow(2, -51));
});

test('B9 有理数正规舍入精度：1/3、2/3 与精确参考误差 ≤2^-24', () => {
  for (const [n, d] of [[1n, 3n], [2n, 3n]]) {
    const approx = exact.toApprox(R(n, d));
    assert.strictEqual(approx.status, 'finite');
    const scale = 1n << 120n;
    const refScaled = (n * scale) / d; // 截断参考；另用余数算误差上界
    const ref = Number(refScaled) / Number(scale);
    const rel = Math.abs(approx.value - ref) / Math.abs(ref);
    assert.ok(rel <= Math.pow(2, -24), `rel=${rel}`);
  }
});

test('B10 大数相消：80782√2-114243 -> unrepresentable/catastrophic-cancellation', () => {
  const x = S(-114243, 80782, 2);
  const a = exact.toApprox(x);
  assert.deepStrictEqual(a, { status: 'unrepresentable', value: null, reason: 'catastrophic-cancellation' });
  assert.strictEqual(exact.compare(x, R(0)).sign, -1);
});

test('B11 近似失败不改变精确比较与求解分类', () => {
  const x = S(-114243, 80782, 2);
  assert.strictEqual(exact.toApprox(x).status, 'unrepresentable');
  assert.strictEqual(exact.compare(x, R(0)).sign, -1);
  const f = mustParse('y=2x-1').definition;
  const g = mustParse('y=x^2').definition;
  const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
  const result = solver.solve(f, g);
  assert.ok(result.ok);
  assert.strictEqual(result.classification, 'tangent');
  assert.strictEqual(result.points.length, 1);
  ratEq(result.points[0].x, 1);
  ratEq(result.points[0].y, 1);
});

test('B12 中间乘积 overflow 但最终精确结果有限：p=-10^308,q=1.5·10^308,d=2', () => {
  const x = S(-(10n ** 308n), 15n * (10n ** 307n), 2);
  assert.ok(x.kind === 'quadratic-surd');
  // 直接 double 计算 q√2 会溢出，但精确最终值约 1.12132e308 < MAX
  const a = exact.toApprox(x);
  assert.strictEqual(a.status, 'finite', JSON.stringify(a));
  assert.strictEqual(a.subnormal, false);
  assert.ok(Number.isFinite(a.value) && a.value > 0);
  assert.ok(a.value !== Infinity);
  // 高精度参考：x = 10^307 * (15√2 - 10)
  const scaleBits = 140;
  const scale = 1n << BigInt(scaleBits);
  const t = isqrtBig(2n * scale * scale);
  const smallRef = 15 * (Number(t) / Number(scale)) - 10;
  const ref = smallRef * 1e307;
  const rel = Math.abs(a.value - ref) / Math.abs(ref);
  assert.ok(rel <= Math.pow(2, -24), `rel=${rel}`);
});

test('B13 组件溢出且灾难性相消 -> unrepresentable，不误报 overflow/finite', () => {
  const x = S(-(114243n * (10n ** 304n)), 80782n * (10n ** 304n), 2);
  const a = exact.toApprox(x);
  assert.deepStrictEqual(a, { status: 'unrepresentable', value: null, reason: 'catastrophic-cancellation' });
  assert.strictEqual(exact.compare(x, R(0)).sign, -1);
});

test('B14 新阈值上方正规 finite：独立高精度参考验证实际相对误差 ≤2^-24', () => {
  const x = S(-3363, 2378, 2);
  const a = exact.toApprox(x);
  assert.strictEqual(a.status, 'finite', JSON.stringify(a));
  assert.strictEqual(a.subnormal, false);
  const bits = 140;
  const scale = 1n << BigInt(bits);
  const sqrtScaled = isqrtBig(2n * scale * scale);
  const xScaled = -3363n * scale + 2378n * sqrtScaled;
  const reference = Number(xScaled) / Number(scale);
  const absErr = Math.abs(a.value - reference);
  const relErr = absErr / Math.abs(reference);
  assert.ok(Number.isFinite(a.value));
  assert.ok(relErr <= Math.pow(2, -24), `relErr=${relErr}`);
  console.log('INFO  B14 approx=' + a.value + ' ref=' + reference + ' relErr=' + relErr + ' bound=' + Math.pow(2, -24));
  assert.strictEqual(exact.compare(x, R(0)).sign, -1);
});

test('B15 新阈值下方：5741√2-8119 -> unrepresentable/catastrophic-cancellation，精确符号为正', () => {
  const x = S(-8119, 5741, 2);
  const a = exact.toApprox(x);
  assert.deepStrictEqual(a, { status: 'unrepresentable', value: null, reason: 'catastrophic-cancellation' });
  assert.strictEqual(exact.compare(x, R(0)).sign, 1);
});

test('B16 二次根式次正规精确舍入：独立 BigInt 区间验证 |approx-exact| ≤ 2^-1075', () => {
  const radicand = R(1n, 1n << 2147n);
  const x = exact.createSurd(0, 1, radicand);
  assert.ok(x.ok);
  assert.strictEqual(x.value.kind, 'quadratic-surd');
  const a = exact.toApprox(x.value);
  assert.strictEqual(a.status, 'finite', JSON.stringify(a));
  assert.strictEqual(a.value, Number.MIN_VALUE);
  assert.strictEqual(a.subnormal, true);
  // 独立 BigInt 区间：精确值 = √(2^-2147) = √2 · 2^-1074 = √2·U
  // 用测试-local isqrtBig 计算 floor(√2 * 2^80)，得到 exact 的有理上下界：
  // [t / (2^80 * 2^1074), (t+1) / (2^80 * 2^1074)]
  const K = 80n;
  const scale = 1n << K;
  const t = isqrtBig(2n * scale * scale);
  const U_DEN = 1n << 1074n;
  const scaleDen = scale * U_DEN;
  const lower = { n: t, d: scaleDen };
  const upper = { n: t + 1n, d: scaleDen };
  const approxRat = doubleToRational(a.value);
  const bound = { n: 1n, d: 1n << 1075n };
  const errLow = ratAbsDiffTest(approxRat, lower);
  const errHigh = ratAbsDiffTest(approxRat, upper);
  assert.ok(ratCmpTest(errLow, bound) <= 0, 'error to lower bound exceeds 2^-1075');
  assert.ok(ratCmpTest(errHigh, bound) <= 0, 'error to upper bound exceeds 2^-1075');
});

/* ============================ D1/D4：规范化与 plain 边界 ============================ */

test('D1 createSurd 规范化 Rational 对象输入：radicand=8/2 等平方根式退化为有理数', () => {
  const r1 = exact.createSurd(0, 1, { n: 8n, d: 2n }); // 8/2=4 -> √4=2
  assert.ok(r1.ok);
  assert.strictEqual(r1.value.kind, 'rational');
  ratEq(r1.value, 2);
  const r2 = exact.createSurd({ n: 2n, d: 4n }, { n: 3n, d: 6n }, { n: 8n, d: 2n }); // 1/2 + 1/2*2 = 3/2
  assert.ok(r2.ok);
  assert.strictEqual(r2.value.kind, 'rational');
  ratEq(r2.value, 3, 2);
  const r3 = exact.createSurd({ n: 1n, d: 1n }, { n: 2n, d: 1n }, { n: 18n, d: 2n }); // √9=3 -> 1+2*3=7
  assert.ok(r3.ok && r3.value.kind === 'rational');
  ratEq(r3.value, 7);
  // 非平方且可约分 radicand：12/6 = 2
  const r4 = exact.createSurd({ n: 2n, d: 4n }, { n: 3n, d: 6n }, { n: 12n, d: 6n });
  assert.ok(r4.ok && r4.value.kind === 'quadratic-surd');
  rawRatEq(r4.value.p, 1, 2);
  rawRatEq(r4.value.q, 1, 2);
  assert.strictEqual(exact.format(r4.value.radicand ? Object.assign({ kind: 'rational', value: r4.value.radicand }) : r4.value), '2');
  assert.strictEqual(exact.format(r4.value), '1/2 + 1/2√2');
  assert.ok(exact.compare(r4.value, R(0)).sign === 1);
});

test('D1 负分母/零分子/零 q 规范化与可比较/可往返', () => {
  // p=-1/-2=1/2, q=3/-6=-1/2, radicand=-2/-1=2
  const r = exact.createSurd({ n: -1n, d: -2n }, { n: 3n, d: -6n }, { n: -2n, d: -1n });
  assert.ok(r.ok && r.value.kind === 'quadratic-surd');
  rawRatEq(r.value.p, 1, 2);
  rawRatEq(r.value.q, -1, 2);
  assert.strictEqual(r.value.radicand.n, 2n);
  assert.strictEqual(r.value.radicand.d, 1n);
  assert.strictEqual(exact.sign(r.value).ok, true);
  assert.strictEqual(exact.sign(r.value).sign, -1); // 1/2 - 1/2√2 < 0
  assert.strictEqual(exact.compare(r.value, R(0)).sign, -1);
  assert.strictEqual(exact.compare(r.value, R(-1)).sign, 1);
  assert.strictEqual(exact.compare(r.value, R(1, 2)).sign, -1); // 1/2 - 1/2√2 < 1/2
  const plain = exact.toPlain(r.value);
  const back = exact.fromPlain(plain);
  assert.ok(back.ok);
  assert.strictEqual(exact.compare(r.value, back.value).sign, 0);
  // 零分子
  const rz = exact.createSurd({ n: 0n, d: 5n }, { n: 1n, d: 2n }, { n: 2n, d: 1n });
  assert.ok(rz.ok && rz.value.kind === 'quadratic-surd');
  rawRatEq(rz.value.p, 0);
  rawRatEq(rz.value.q, 1, 2);
  // 零 q -> 有理数
  const rq = exact.createSurd({ n: 5n, d: 1n }, { n: 0n, d: -4n }, { n: 2n, d: 1n });
  assert.ok(rq.ok && rq.value.kind === 'rational');
  ratEq(rq.value, 5);
});

test('D1 ExactNumber 规范形校验：平方 radicand / 未约分对象被拒绝，成功创建均可 sign/compare/format/toPlain', () => {
  const badSquare = { kind: 'quadratic-surd', p: { n: 0n, d: 1n }, q: { n: 1n, d: 1n }, radicand: { n: 4n, d: 1n } };
  assert.strictEqual(exact.sign(badSquare).ok, false);
  assert.strictEqual(exact.sign(badSquare).error.code, 'INVALID_EXACT_NUMBER');
  assert.strictEqual(exact.compare(badSquare, R(2)).ok, false);
  assert.strictEqual(exact.compare(badSquare, R(2)).error.code, 'INVALID_EXACT_NUMBER');
  assert.throws(() => exact.toPlain(badSquare));
  const nonCanonRat = { kind: 'rational', value: { n: 2n, d: 4n } };
  assert.strictEqual(exact.sign(nonCanonRat).ok, false);
  const ap = exact.toApprox(nonCanonRat);
  assert.strictEqual(ap.status, 'unrepresentable');
  assert.strictEqual(ap.reason, 'invalid-exact');
  assert.strictEqual(exact.createSurd(0, 1, { n: 0n, d: 1n }).error.code, 'INVALID_EXACT_NUMBER');
  assert.strictEqual(exact.createSurd(0, 1, { n: 4n, d: -2n }).error.code, 'INVALID_EXACT_NUMBER');
  // 合法创建的对象全部可执行 sign/compare/format/toPlain
  const okSurd = exact.createSurd(1, 2, 5).value;
  assert.strictEqual(exact.sign(okSurd).ok, true);
  assert.strictEqual(exact.compare(okSurd, R(1)).sign, 1);
  assert.strictEqual(exact.format(okSurd), '1 + 2√5');
  assert.ok(exact.toPlain(okSurd).radicand.n === '5');
  // 非规范系数不能通过 validateDefinition
  const def = mustParse('y=x').definition;
  def.exact.b = { kind: 'rational', value: { n: 2n, d: 4n } };
  assert.strictEqual(core.validateDefinition(def).ok, false);
});

/* ============================ P：求值与定义域接口 ============================ */

test('P1 evaluatePolynomialExact 不检查定义域；evaluateExact 先检查定义域', () => {
  const f = mustParse('f(x)=x^2-2; x∈[0,1]').definition;
  const out = core.evaluateExact(f, R(2));
  assert.ok(!out.ok && out.error.code === 'OUT_OF_DOMAIN');
  const poly = core.evaluatePolynomialExact(f, R(2));
  assert.ok(poly.ok);
  ratEq(poly.value, 2);
});

test('P2 域外相切根仍能由 evaluatePolynomialExact 得到精确 y', () => {
  const f = mustParse('f(x)=2x-1; x∈(1,2]').definition;
  const outside = core.evaluateExact(f, R(1));
  assert.ok(!outside.ok && outside.error.code === 'OUT_OF_DOMAIN');
  const poly = core.evaluatePolynomialExact(f, R(1));
  assert.ok(poly.ok);
  ratEq(poly.value, 1);
});

test('P3 evaluatePolynomialExact 支持二次根式：x^2 at √2 / 1+√2', () => {
  const f = mustParse('f(x)=x^2').definition;
  const y1 = core.evaluatePolynomialExact(f, S(0, 1, 2));
  assert.ok(y1.ok && y1.value.kind === 'rational');
  ratEq(y1.value, 2);
  const y2 = core.evaluatePolynomialExact(f, S(1, 1, 2));
  assert.ok(y2.ok);
  assert.strictEqual(exact.format(y2.value), '3 + 2√2');
});

test('P4 精确根式项抵消：x^2-2 at √2 = 0', () => {
  const f = mustParse('f(x)=x^2-2').definition;
  const y = core.evaluatePolynomialExact(f, S(0, 1, 2));
  assert.ok(y.ok && y.value.kind === 'rational');
  ratEq(y.value, 0);
});

test('P5 精确根式求值：x^2+x+1 at 1+√2 = 5+3√2', () => {
  const f = mustParse('f(x)=x^2+x+1').definition;
  const y = core.evaluatePolynomialExact(f, S(1, 1, 2));
  assert.ok(y.ok);
  assert.strictEqual(exact.format(y.value), '5 + 3√2');
});

test('P6 evaluateExact 域内精确求值：x^2 at 1/2 = 1/4', () => {
  const f = mustParse('f(x)=x^2; x∈[0,1]').definition;
  const y = core.evaluateExact(f, R(1, 2));
  assert.ok(y.ok);
  ratEq(y.value, 1, 4);
});

test('P7 evaluateNumeric 与 domainContainsApprox 仅作近似接口', () => {
  const f = mustParse('f(x)=x^2; x∈[0,1]').definition;
  const ok = core.evaluateNumeric(f, 0.5);
  assert.ok(ok.ok && Math.abs(ok.value - 0.25) < 1e-15);
  const out = core.evaluateNumeric(f, 2);
  assert.ok(!out.ok && out.error.code === 'OUT_OF_DOMAIN');
  const nonFinite = core.evaluateNumeric(f, NaN);
  assert.ok(!nonFinite.ok && nonFinite.error.code === 'NON_FINITE_INPUT');
});

/* ============================ S：序列化边界 ============================ */

test('S1 含 BigInt 的原始定义与结果禁止直接 JSON.stringify', () => {
  const f = mustParse('f(x)=x^2-2x+1').definition;
  assert.throws(() => JSON.stringify(f), TypeError);
  const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
  const g = mustParse('y=x').definition;
  const res = solver.solve(f, g);
  assert.ok(res.ok);
  assert.throws(() => JSON.stringify(res), TypeError);
});

test('S2 plain 定义/精确值 JSON-safe 且信息完整', () => {
  const f = mustParse('f(x)=x^2-2x+1; x∈[-2,3)').definition;
  const plain = core.toPlainDefinition(f);
  const text = JSON.stringify(plain);
  assert.ok(typeof text === 'string');
  assert.strictEqual(plain.exact.a.n, '1');
  assert.strictEqual(plain.domain.min.n, '-2');
  assert.strictEqual(plain.domain.max.n, '3');
  assert.strictEqual(plain.domain.maxClosed, false);
  const back = exact.fromPlain(exact.toPlain(S(1, 2, 5)));
  assert.ok(back.ok);
  assert.strictEqual(exact.format(back.value), '1 + 2√5');
  const plainExact = exact.toPlain(S(1, 2, 5));
  assert.strictEqual(JSON.stringify(plainExact).includes('"n":"2"'), true);
});

/* ============================ D2/D4/R6 补充测试 ============================ */

function makeDefFromCoeffs(aEx, bEx, cEx) {
  const a = aEx.value;
  const b = bEx.value;
  const degree = a.n !== 0n ? 2 : b.n !== 0n ? 1 : 0;
  const kind = degree === 2 ? 'quadratic' : degree === 1 ? 'linear' : 'constant';
  return {
    schemaVersion: 1,
    name: null,
    source: 'y=test',
    kind: kind,
    degree: degree,
    exact: { a: aEx, b: bEx, c: cEx },
    domain: { min: null, max: null, minClosed: false, maxClosed: false }
  };
}

test('D2 派生结果上限：512-bit 合法定义产生 >512-bit radicand，plain 完整往返', () => {
  const solver = require(path.join(__dirname, '..', 'js/functions/function-solver.js'));
  const B = 10n ** 154n;
  const f = makeDefFromCoeffs(R(1), R(B), R(1));
  assert.strictEqual(core.validateDefinition(f).ok, true);
  const g = makeDefFromCoeffs(R(0), R(0), R(0));
  const res = solver.solve(f, g);
  assert.ok(res.ok);
  assert.strictEqual(res.classification, 'two');
  const p0 = res.points[0];
  assert.strictEqual(p0.x.kind, 'quadratic-surd');
  const radBits = Math.max(p0.x.radicand.n.toString(2).length, p0.x.radicand.d.toString(2).length);
  assert.ok(radBits > 512, 'expected derived radicand > 512 bits, got ' + radBits);
  assert.ok(radBits <= core.LIMITS.DERIVED_BIGINT_BITS_MAX);
  const plainX = exact.toPlain(p0.x);
  assert.ok(typeof JSON.stringify(plainX) === 'string');
  const backX = exact.fromPlain(plainX);
  assert.ok(backX.ok, backX.ok ? '' : backX.error.code);
  assert.strictEqual(exact.compare(p0.x, backX.value).sign, 0);
  assert.strictEqual(JSON.stringify(exact.toPlain(backX.value)), JSON.stringify(plainX));
  // 整个结果 plain JSON-safe 且可逐点回读
  const plainResult = solver.toPlainResult(res);
  const json = JSON.stringify(plainResult);
  assert.ok(typeof json === 'string');
  for (const pp of plainResult.points) {
    const back = exact.fromPlain(pp.x);
    assert.ok(back.ok);
  }
});

test('D2 派生上限拒绝：超大字符串、超位长值、超大分母与异常 radicand', () => {
  const hugeDigits = '1' + '0'.repeat(5000);
  assert.strictEqual(exact.fromPlain({ kind: 'rational', n: hugeDigits, d: '1' }).error.code, 'COEFFICIENT_LIMIT');
  assert.strictEqual(exact.fromPlain({ kind: 'rational', n: '1', d: hugeDigits }).error.code, 'COEFFICIENT_LIMIT');
  // 2^16384 位长 16385（十进制位数未超字符串上限），应被派生位长上限拒绝
  const overBit = (1n << 16384n).toString();
  const rOver = exact.fromPlain({ kind: 'rational', n: overBit, d: '1' });
  assert.strictEqual(rOver.ok, false);
  assert.strictEqual(rOver.error.code, 'COEFFICIENT_LIMIT');
  // 达到但不超过上限的大值可往返
  const within = exact.createRational(1n << 15000n, 1n).value;
  const plainWithin = exact.toPlain(within);
  const backWithin = exact.fromPlain(plainWithin);
  assert.ok(backWithin.ok);
  assert.strictEqual(exact.compare(within, backWithin.value).sign, 0);
  const over = exact.createRational(1n << 16384n, 1n).value;
  assert.throws(() => exact.toPlain(over), /上限|COEFFICIENT/);
  // 异常 radicand
  assert.strictEqual(exact.fromPlain({ kind: 'quadratic-surd', p: { n: '0', d: '1' }, q: { n: '1', d: '1' }, radicand: { n: '0', d: '1' } }).error.code, 'INVALID_EXACT_NUMBER');
  assert.strictEqual(exact.fromPlain({ kind: 'quadratic-surd', p: { n: '0', d: '1' }, q: { n: '1', d: '1' }, radicand: { n: '-4', d: '1' } }).error.code, 'INVALID_EXACT_NUMBER');
  const sqRad = exact.fromPlain({ kind: 'quadratic-surd', p: { n: '0', d: '1' }, q: { n: '1', d: '1' }, radicand: { n: '4', d: '1' } });
  assert.ok(sqRad.ok && sqRad.value.kind === 'rational');
  ratEq(sqRad.value, 2);
  // 输入 512-bit 限制仍然有效
  const tooBig = R(1n << 512n, 1n); // 位长 513
  const forged = makeDefFromCoeffs(R(0), tooBig, R(0));
  const vd = core.validateDefinition(forged);
  assert.strictEqual(vd.ok, false);
  assert.ok(vd.errors.some((e) => e.code === 'COEFFICIENT_LIMIT'));
  mustFail('y=0.' + '1'.repeat(30), 'NUMBER_LIMIT');
});

test('D4 外部 plain 非规范 Rational 自动规范化，内部与输出始终规范形', () => {
  const r1 = exact.fromPlain({ kind: 'rational', n: '2', d: '4' });
  assert.ok(r1.ok && r1.value.kind === 'rational');
  ratEq(r1.value, 1, 2);
  assert.strictEqual(JSON.stringify(exact.toPlain(r1.value)), JSON.stringify({ kind: 'rational', n: '1', d: '2' }));
  const r2 = exact.fromPlain({ kind: 'rational', n: '2', d: '-4' });
  assert.ok(r2.ok);
  ratEq(r2.value, -1, 2);
  const r3 = exact.fromPlain({ kind: 'rational', n: '0', d: '-5' });
  assert.ok(r3.ok);
  ratEq(r3.value, 0);
  assert.strictEqual(exact.toPlain(r3.value).d, '1');
  // 非规范根式 plain 输入：p=2/4, q=3/6, radicand=8/2 会规范化为有理数 3/2
  const s1 = exact.fromPlain({
    kind: 'quadratic-surd',
    p: { n: '2', d: '4' }, q: { n: '3', d: '6' }, radicand: { n: '8', d: '2' }
  });
  assert.ok(s1.ok && s1.value.kind === 'rational');
  ratEq(s1.value, 3, 2);
  const s2 = exact.fromPlain({
    kind: 'quadratic-surd',
    p: { n: '2', d: '4' }, q: { n: '3', d: '6' }, radicand: { n: '12', d: '6' }
  });
  assert.ok(s2.ok && s2.value.kind === 'quadratic-surd');
  rawRatEq(s2.value.p, 1, 2);
  rawRatEq(s2.value.q, 1, 2);
  assert.strictEqual(exact.toPlain(s2.value).p.n, '1');
  assert.strictEqual(exact.toPlain(s2.value).p.d, '2');
  assert.strictEqual(exact.toPlain(s2.value).radicand.n, '2');
  assert.strictEqual(exact.toPlain(s2.value).radicand.d, '1');
  assert.strictEqual(exact.compare(s2.value, exact.fromPlain(exact.toPlain(s2.value)).value).sign, 0);
});

test('R6 已知错误保留原错误码；未知内部异常归类 INTERNAL_INVARIANT', () => {
  // 已知错误
  const knownParse = core.parseFunction('y=x^3');
  assert.strictEqual(knownParse.ok, false);
  assert.strictEqual(knownParse.error.code, 'UNSUPPORTED_EXPONENT');
  const knownDomain = core.parseDomain('[2,1]');
  assert.strictEqual(knownDomain.ok, false);
  assert.strictEqual(knownDomain.error.code, 'INVALID_DOMAIN');
  const knownPlain = exact.fromPlain({ kind: 'unknown' });
  assert.strictEqual(knownPlain.ok, false);
  assert.strictEqual(knownPlain.error.code, 'INVALID_EXACT_NUMBER');
  // 未知内部异常：对象 getter 抛出普通 Error
  const evilExpr = { get expression() { throw new Error('parse-internal-boom'); } };
  const r1 = core.parseFunction(evilExpr);
  assert.strictEqual(r1.ok, false);
  assert.strictEqual(r1.error.code, 'INTERNAL_INVARIANT');
  assert.ok(/parse-internal-boom/.test(r1.error.message));
  assert.ok(!/\s+at\s/.test(r1.error.message));
  const evilDomain = { toString() { throw new Error('domain-internal-boom'); } };
  const r2 = core.parseDomain(evilDomain);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.error.code, 'INTERNAL_INVARIANT');
  const evilPlain = {};
  Object.defineProperty(evilPlain, 'kind', { get() { throw new Error('plain-internal-boom'); } });
  const r3 = exact.fromPlain(evilPlain);
  assert.strictEqual(r3.ok, false);
  assert.strictEqual(r3.error.code, 'INTERNAL_INVARIANT');
  const evilSurdArg = {};
  Object.defineProperty(evilSurdArg, 'kind', { get() { throw new Error('surd-internal-boom'); } });
  const r4 = exact.createSurd(evilSurdArg, 1, 2);
  assert.strictEqual(r4.ok, false);
  assert.strictEqual(r4.error.code, 'INTERNAL_INVARIANT');
});

/* ============================ 汇总 ============================ */

console.log('\n===== function-core 单元测试结果 =====');
console.log(`通过：${passed}，失败：${failures.length}`);
if (failures.length) {
  for (const f of failures) console.log(' - ' + f.name + ' :: ' + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
process.exit(0);
