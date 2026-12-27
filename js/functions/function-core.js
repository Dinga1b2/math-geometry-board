/* NL2Geometry F1.1 函数核心引擎：表达式解析、精确数、定义域与求值
 * 纯逻辑模块：无 DOM、无网络、无文件系统、无动态代码执行。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoFunctionCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';
  const LIMITS = Object.freeze({
    INPUT_MAX_LENGTH: 256,
    TOKEN_MAX: 128,
    PAREN_DEPTH_MAX: 24,
    NUMBER_DIGITS_MAX: 24,
    BIGINT_BITS_MAX: 512,          // 函数定义输入系数/定义域端点位长上限
    DERIVED_BIGINT_BITS_MAX: 16384 // 派生精确结果（solve/toPlain/fromPlain）位长上限
  });
  // 16384-bit 十进制位数上限（含余量），用于在 BigInt 解析前拒绝超长 plain 字符串
  const PLAIN_MAX_DIGITS = Math.ceil(LIMITS.DERIVED_BIGINT_BITS_MAX * Math.log10(2)) + 2;

  const SAFE_CANCEL_RATIO = Math.pow(2, -25);
  const FINITE_REL_ERROR_BOUND = Math.pow(2, -24);

  /* ============================ 错误与通用工具 ============================ */

  class FnError extends Error {
    constructor(code, message, position, token) {
      super(message);
      this.name = 'FnError';
      this.code = code;
      this.position = position === undefined ? undefined : position;
      this.token = token === undefined ? undefined : token;
    }
  }

  function failure(code, message, extra) {
    const error = { code: code, message: message };
    if (extra && typeof extra === 'object') {
      for (const key of Object.keys(extra)) {
        if (extra[key] !== undefined) error[key] = extra[key];
      }
    }
    return { ok: false, error: error };
  }

  function internalErrorResult(context, err) {
    const detail = err && err.message ? String(err.message).slice(0, 160) : '未知错误';
    return failure('INTERNAL_INVARIANT', `${context}内部错误：${detail}`);
  }

  function toErrorResult(err, context) {
    if (err instanceof FnError) {
      const extra = {};
      if (err.position !== undefined) extra.position = err.position;
      if (err.token !== undefined) extra.token = err.token;
      return failure(err.code, err.message, extra);
    }
    return internalErrorResult(context || '函数解析', err);
  }

  function absBig(v) {
    return v < 0n ? -v : v;
  }

  function bitLength(v) {
    let x = absBig(v);
    if (x === 0n) return 0;
    return x.toString(2).length;
  }

  function gcdBig(a, b) {
    let x = absBig(a);
    let y = absBig(b);
    while (y) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  function isqrtBig(n) {
    if (n < 0n) return null;
    if (n < 2n) return n;
    let x = 1n << BigInt((bitLength(n) + 1) >> 1);
    while (true) {
      const y = (x + n / x) >> 1n;
      if (y >= x) break;
      x = y;
    }
    while ((x + 1n) * (x + 1n) <= n) x += 1n;
    while (x * x > n) x -= 1n;
    return x;
  }

  /* ============================ 有理数 Rational ============================ */

  // Rational = { n: bigint, d: bigint }，d > 0，gcd(|n|, d) = 1，零为 {0n, 1n}
  function normRat(n, d) {
    if (d === 0n) throw new FnError('DIVISION_BY_ZERO', '分母不能为 0');
    let num = n;
    let den = d;
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    if (num === 0n) return { n: 0n, d: 1n };
    const g = gcdBig(num, den);
    return { n: num / g, d: den / g };
  }

  function isRatObject(r) {
    return !!r && typeof r === 'object' &&
      typeof r.n === 'bigint' && typeof r.d === 'bigint' && r.d !== 0n;
  }

  function isCanonicalRat(r) {
    if (!r || typeof r !== 'object') return false;
    if (typeof r.n !== 'bigint' || typeof r.d !== 'bigint') return false;
    if (r.d <= 0n) return false;
    if (r.n === 0n) return r.d === 1n;
    return gcdBig(r.n, r.d) === 1n;
  }

  function ratNeg(r) {
    return { n: -r.n, d: r.d };
  }

  function ratSign(r) {
    return r.n > 0n ? 1 : r.n < 0n ? -1 : 0;
  }

  function ratAdd(a, b) {
    if (a.d === b.d) return normRat(a.n + b.n, a.d);
    return normRat(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function ratSub(a, b) {
    if (a.d === b.d) return normRat(a.n - b.n, a.d);
    return normRat(a.n * b.d - b.n * a.d, a.d * b.d);
  }

  function ratMul(a, b) {
    if (a.n === 0n || b.n === 0n) return { n: 0n, d: 1n };
    return normRat(a.n * b.n, a.d * b.d);
  }

  function ratDiv(a, b) {
    if (b.n === 0n) throw new FnError('DIVISION_BY_ZERO', '除数不能为 0');
    if (a.n === 0n) return { n: 0n, d: 1n };
    return normRat(a.n * b.d, a.d * b.n);
  }

  function ratCompare(a, b) {
    const left = a.n * b.d;
    const right = b.n * a.d;
    return left < right ? -1 : left > right ? 1 : 0;
  }

  function ratSquare(r) {
    return ratMul(r, r);
  }

  function ratBitLimitOk(r) {
    return bitLength(r.n) <= LIMITS.BIGINT_BITS_MAX &&
      bitLength(r.d) <= LIMITS.BIGINT_BITS_MAX;
  }

  function ratDerivedBitLimitOk(r) {
    return bitLength(r.n) <= LIMITS.DERIVED_BIGINT_BITS_MAX &&
      bitLength(r.d) <= LIMITS.DERIVED_BIGINT_BITS_MAX;
  }

  function shiftRat(r, shift) {
    if (r.n === 0n || shift === 0) return r;
    if (shift > 0) return normRat(r.n << BigInt(shift), r.d);
    return normRat(r.n, r.d << BigInt(-shift));
  }

  function rationalFloorLog2(r) {
    // r > 0
    const n = absBig(r.n);
    const d = r.d;
    let e = bitLength(n) - bitLength(d);
    if (e >= 0) {
      if (n < (d << BigInt(e))) e -= 1;
    } else {
      if ((n << BigInt(-e)) < d) e -= 1;
    }
    return e;
  }

  const SQUARE_MOD_64 = new Set([0, 1, 4, 9, 16, 17, 25, 33, 36, 41, 49, 57]);

  function perfectSquareInteger(v) {
    if (v < 0n) return { square: false, sqrt: null };
    if (v === 0n || v === 1n) return { square: true, sqrt: v };
    const low = v & -v;
    if (((bitLength(low) - 1) & 1) === 1) return { square: false, sqrt: null };
    if (!SQUARE_MOD_64.has(Number(v & 63n))) return { square: false, sqrt: null };
    const rt = isqrtBig(v);
    return rt * rt === v ? { square: true, sqrt: rt } : { square: false, sqrt: null };
  }

  function isPerfectSquareRat(r) {
    if (r.n < 0n) return { square: false, sqrt: null };
    if (r.n === 0n) return { square: true, sqrt: { n: 0n, d: 1n } };
    const sn = perfectSquareInteger(r.n);
    if (!sn.square) return { square: false, sqrt: null };
    const sd = perfectSquareInteger(r.d);
    if (!sd.square) return { square: false, sqrt: null };
    return { square: true, sqrt: normRat(sn.sqrt, sd.sqrt) };
  }

  function ratToStringValue(r) {
    if (r.d === 1n) return r.n.toString();
    return `${r.n.toString()}/${r.d.toString()}`;
  }

  /* ============================ ExactNumber ============================ */

  // ExactNumber =
  //   { kind:'rational', value: Rational }
  // | { kind:'quadratic-surd', p: Rational, q: Rational, radicand: Rational }
  // q ≠ 0；radicand > 0 且非有理数完全平方。

  function ratExact(r) {
    return { kind: 'rational', value: r };
  }

  function toExactBigIntArg(v) {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || !Number.isInteger(v)) {
        throw new FnError('INVALID_EXACT_NUMBER', '需要整数数值');
      }
      return BigInt(v);
    }
    if (typeof v === 'string') {
      const text = v.trim();
      if (!/^[+-]?\d+$/.test(text)) {
        throw new FnError('INVALID_EXACT_NUMBER', '需要十进制整数字符串');
      }
      if (text.replace(/^[+-]/, '').length > PLAIN_MAX_DIGITS) {
        throw new FnError('COEFFICIENT_LIMIT', '整数字符串位数超过允许上限');
      }
      return BigInt(text);
    }
    throw new FnError('INVALID_EXACT_NUMBER', '不支持的整数参数类型');
  }

  function createRational(n, d) {
    try {
      const num = toExactBigIntArg(n);
      const den = d === undefined ? 1n : toExactBigIntArg(d);
      if (den === 0n) return failure('DIVISION_BY_ZERO', '分母不能为 0');
      return { ok: true, value: ratExact(normRat(num, den)) };
    } catch (err) {
      if (err instanceof FnError) return failure(err.code, err.message);
      return internalErrorResult('创建有理数时', err);
    }
  }

  // 公开 Rational 对象输入统一规范化：允许未约分/负分母，输出规范形；无效返回 null
  function extractRationalArg(v) {
    if (v && typeof v === 'object') {
      let raw = null;
      if (v.kind === 'rational') {
        const val = v.value;
        if (val && typeof val === 'object' && typeof val.n === 'bigint' &&
          typeof val.d === 'bigint' && val.d !== 0n) {
          raw = val;
        } else {
          return null;
        }
      } else if (typeof v.n === 'bigint' && typeof v.d === 'bigint') {
        if (v.d === 0n) return null;
        raw = v;
      } else {
        return null;
      }
      return normRat(raw.n, raw.d);
    }
    try {
      return normRat(toExactBigIntArg(v), 1n);
    } catch (err) {
      if (err instanceof FnError) return null;
      throw err;
    }
  }

  function isExactShape(x) {
    if (!x || typeof x !== 'object') return false;
    if (x.kind === 'rational') return isCanonicalRat(x.value);
    if (x.kind === 'quadratic-surd') {
      if (!isCanonicalRat(x.p) || !isCanonicalRat(x.q) || !isCanonicalRat(x.radicand)) return false;
      if (x.q.n === 0n || x.radicand.n <= 0n) return false;
      if (isPerfectSquareRat(x.radicand).square) return false;
      return true;
    }
    return false;
  }

  function validateExactShape(x) {
    if (!isExactShape(x)) {
      return failure('INVALID_EXACT_NUMBER', 'ExactNumber 结构或规范形不合法');
    }
    return null;
  }

  function createSurd(p, q, radicand) {
    try {
      const pr = extractRationalArg(p);
      const qr = extractRationalArg(q);
      const rr = extractRationalArg(radicand);
      if (!pr || !qr || !rr) {
        return failure('INVALID_EXACT_NUMBER', 'createSurd 需要合法有理数 p、q、radicand');
      }
      if (rr.n <= 0n) {
        return failure('INVALID_EXACT_NUMBER', 'radicand 必须大于 0');
      }
      if (qr.n === 0n) return { ok: true, value: ratExact(pr) };
      const sq = isPerfectSquareRat(rr);
      if (sq.square) {
        const value = ratAdd(pr, ratMul(qr, sq.sqrt));
        return { ok: true, value: ratExact(value) };
      }
      return {
        ok: true,
        value: { kind: 'quadratic-surd', p: pr, q: qr, radicand: rr }
      };
    } catch (err) {
      if (err instanceof FnError) return failure(err.code, err.message);
      return internalErrorResult('创建二次根式时', err);
    }
  }

  function signSurdParts(p, q, radicand) {
    const ps = ratSign(p);
    const qs = ratSign(q);
    if (qs === 0) return { ok: true, sign: ps };
    if (ps === 0) return { ok: true, sign: qs };
    if (ps === qs) return { ok: true, sign: ps };
    const p2 = ratSquare(p);
    const q2d = ratMul(ratSquare(q), radicand);
    const cmp = ratCompare(p2, q2d);
    if (cmp === 0) {
      return failure('INVALID_EXACT_NUMBER', '二次根式 radicand 为完全平方，应规范化为有理数');
    }
    if (ps > 0 && qs < 0) return { ok: true, sign: cmp };
    return { ok: true, sign: -cmp };
  }

  function signExactInternal(x) {
    const bad = validateExactShape(x);
    if (bad) return bad;
    if (x.kind === 'rational') return { ok: true, sign: ratSign(x.value) };
    return signSurdParts(x.p, x.q, x.radicand);
  }

  function signExact(x) {
    return signExactInternal(x);
  }

  function compareExactInternal(a, b) {
    const ba = validateExactShape(a);
    if (ba) return ba;
    const bb = validateExactShape(b);
    if (bb) return bb;
    if (a.kind === 'rational' && b.kind === 'rational') {
      return { ok: true, sign: ratCompare(a.value, b.value) };
    }
    if (a.kind === 'quadratic-surd' && b.kind === 'rational') {
      return signSurdParts(ratSub(a.p, b.value), a.q, a.radicand);
    }
    if (a.kind === 'rational' && b.kind === 'quadratic-surd') {
      const r = signSurdParts(ratSub(b.p, a.value), b.q, b.radicand);
      return r.ok ? { ok: true, sign: -r.sign } : r;
    }
    // surd vs surd
    if (ratCompare(a.radicand, b.radicand) !== 0) {
      return failure('UNSUPPORTED_EXACT_COMPARISON', 'F1.1 不支持不同 radicand 的二次根式精确比较');
    }
    const pd = ratSub(a.p, b.p);
    const qd = ratSub(a.q, b.q);
    if (qd.n === 0n) return { ok: true, sign: ratSign(pd) };
    return signSurdParts(pd, qd, a.radicand);
  }

  function compareExact(a, b) {
    return compareExactInternal(a, b);
  }

  function negExactInternal(x) {
    const bad = validateExactShape(x);
    if (bad) return bad;
    if (x.kind === 'rational') return { ok: true, value: ratExact(ratNeg(x.value)) };
    return {
      ok: true,
      value: { kind: 'quadratic-surd', p: ratNeg(x.p), q: ratNeg(x.q), radicand: x.radicand }
    };
  }

  function addExactInternal(a, b) {
    const ba = validateExactShape(a);
    if (ba) return ba;
    const bb = validateExactShape(b);
    if (bb) return bb;
    if (a.kind === 'rational' && b.kind === 'rational') {
      return { ok: true, value: ratExact(ratAdd(a.value, b.value)) };
    }
    if (a.kind === 'quadratic-surd' && b.kind === 'rational') {
      return {
        ok: true,
        value: { kind: 'quadratic-surd', p: ratAdd(a.p, b.value), q: a.q, radicand: a.radicand }
      };
    }
    if (a.kind === 'rational' && b.kind === 'quadratic-surd') {
      return {
        ok: true,
        value: { kind: 'quadratic-surd', p: ratAdd(a.value, b.p), q: b.q, radicand: b.radicand }
      };
    }
    if (ratCompare(a.radicand, b.radicand) !== 0) {
      return failure('UNSUPPORTED_RADICAND_COMBINATION', 'F1.1 不支持不同 radicand 的二次根式相加/相减');
    }
    const p = ratAdd(a.p, b.p);
    const q = ratAdd(a.q, b.q);
    if (q.n === 0n) return { ok: true, value: ratExact(p) };
    return { ok: true, value: { kind: 'quadratic-surd', p: p, q: q, radicand: a.radicand } };
  }

  function subExactInternal(a, b) {
    const nb = negExactInternal(b);
    if (!nb.ok) return nb;
    return addExactInternal(a, nb.value);
  }

  function mulExactInternal(a, b) {
    const ba = validateExactShape(a);
    if (ba) return ba;
    const bb = validateExactShape(b);
    if (bb) return bb;
    if (a.kind === 'rational' && b.kind === 'rational') {
      return { ok: true, value: ratExact(ratMul(a.value, b.value)) };
    }
    if (a.kind === 'rational' && b.kind === 'quadratic-surd') {
      if (a.value.n === 0n) return { ok: true, value: ratExact({ n: 0n, d: 1n }) };
      return {
        ok: true,
        value: {
          kind: 'quadratic-surd',
          p: ratMul(a.value, b.p),
          q: ratMul(a.value, b.q),
          radicand: b.radicand
        }
      };
    }
    if (a.kind === 'quadratic-surd' && b.kind === 'rational') {
      return mulExactInternal(b, a);
    }
    if (ratCompare(a.radicand, b.radicand) !== 0) {
      return failure('UNSUPPORTED_RADICAND_COMBINATION', 'F1.1 不支持不同 radicand 的二次根式相乘');
    }
    const p = ratAdd(ratMul(a.p, b.p), ratMul(ratMul(a.q, b.q), a.radicand));
    const q = ratAdd(ratMul(a.p, b.q), ratMul(a.q, b.p));
    if (q.n === 0n) return { ok: true, value: ratExact(p) };
    return { ok: true, value: { kind: 'quadratic-surd', p: p, q: q, radicand: a.radicand } };
  }

  function divExactInternal(a, b) {
    const ba = validateExactShape(a);
    if (ba) return ba;
    const bb = validateExactShape(b);
    if (bb) return bb;
    if (b.kind === 'rational') {
      if (b.value.n === 0n) return failure('DIVISION_BY_ZERO', '除数不能为 0');
      if (a.kind === 'rational') {
        return { ok: true, value: ratExact(ratDiv(a.value, b.value)) };
      }
      return {
        ok: true,
        value: {
          kind: 'quadratic-surd',
          p: ratDiv(a.p, b.value),
          q: ratDiv(a.q, b.value),
          radicand: a.radicand
        }
      };
    }
    return failure('UNSUPPORTED_EXACT_OPERATION', 'F1.1 不支持以非有理二次根式为除数');
  }

  /* ============================ Rational / ExactNumber -> Approx ============================ */

  // ApproxNumber =
  //   { status:'finite', value:number, subnormal:boolean }
  // | { status:'overflow', value:null }
  // | { status:'underflow', value:null }
  // | { status:'unrepresentable', value:null, reason:string }

  const T_OVER_RAT = { n: ((1n << 54n) - 1n) << 970n, d: 1n };
  const T_UNDER_RAT = { n: 1n, d: 1n << 1075n };
  const MIN_NORMAL_RAT = { n: 1n, d: 1n << 1022n };
  // __SQRT__ 2^1074 作为次正规间距的分母使用
  const U_DEN = 1n << 1074n;
  const HALF_U_DEN = 1n << 1075n;
  const TWO_POW_52 = 1n << 52n;

  function approxFinite(value, subnormal) {
    return { status: 'finite', value: value, subnormal: !!subnormal };
  }

  function approxOverflow() {
    return { status: 'overflow', value: null };
  }

  function approxUnderflow() {
    return { status: 'underflow', value: null };
  }

  function approxUnrepresentable(reason) {
    return { status: 'unrepresentable', value: null, reason: reason || 'invalid-exact' };
  }

  function scaleByPow2(value, exponent) {
    if (value === 0) return value;
    let v = value;
    let k = exponent;
    while (k > 0) {
      const step = Math.min(k, 512);
      v *= Math.pow(2, step);
      if (!Number.isFinite(v)) return v;
      k -= step;
    }
    while (k < 0) {
      const step = Math.min(-k, 512);
      v *= Math.pow(2, -step);
      k += step;
    }
    return v;
  }

  // 最近偶数舍入：q 为整数商，r 为余数，den 为除数
  function roundQuotientNearestEven(q, r, den) {
    const twice = r << 1n;
    if (twice > den) return q + 1n;
    if (twice < den) return q;
    return (q & 1n) === 1n ? q + 1n : q;
  }

  // 精确有理数转 ApproxNumber，允许二进制指数平移 shift：值 = rational * 2^shift
  function rationalToApprox(r, shift) {
    if (!isCanonicalRat(r)) return approxUnrepresentable('invalid-exact');
    if (r.n === 0n) return approxFinite(0, false);
    const sign = r.n < 0n ? -1 : 1;
    let N = r.n < 0n ? -r.n : r.n;
    let D = r.d;
    const sh = shift === undefined ? 0 : shift;
    if (sh > 0) N <<= BigInt(sh);
    else if (sh < 0) D <<= BigInt(-sh);
    if (N === 0n) return approxFinite(0, false);

    const e = (function () {
      let ex = bitLength(N) - bitLength(D);
      if (ex >= 0) {
        if (N < (D << BigInt(ex))) ex -= 1;
      } else if ((N << BigInt(-ex)) < D) {
        ex -= 1;
      }
      return ex;
    })();

    if (e >= 1024) return approxOverflow();

    if (e >= -1022) {
      // 正规路径：按 53 位有效数最近偶数舍入
      const shiftBits = 52 - e;
      let Num;
      let Den;
      if (shiftBits >= 0) {
        Num = N << BigInt(shiftBits);
        Den = D;
      } else {
        Num = N;
        Den = D << BigInt(-shiftBits);
      }
      let q = Num / Den;
      const rem = Num % Den;
      q = roundQuotientNearestEven(q, rem, Den);
      let exp = e;
      if (q === (1n << 53n)) {
        q >>= 1n;
        exp += 1;
        if (exp >= 1024) return approxOverflow();
      }
      if (q < (1n << 52n)) {
        // 理论上不应发生；保守返回不可靠
        return approxUnrepresentable('invalid-exact');
      }
      const value = scaleByPow2(Number(q), exp - 52);
      if (!Number.isFinite(value)) return approxOverflow();
      if (value === 0) return approxUnrepresentable('component-underflow');
      return approxFinite(sign * value, false);
    }

    // 次正规路径：按 U = 2^-1074 的整数倍最近偶数舍入
    const NumSub = N << 1074n;
    let m = NumSub / D;
    const remSub = NumSub % D;
    m = roundQuotientNearestEven(m, remSub, D);
    if (m === 0n) return approxUnderflow();
    if (m >= TWO_POW_52) {
      // 舍入到最小正规数 2^-1022
      return approxFinite(sign * Math.pow(2, -1022), false);
    }
    const value = Number(m) * Number.MIN_VALUE;
    if (!Number.isFinite(value) || value === 0) return approxUnrepresentable('invalid-exact');
    return approxFinite(sign * value, true);
  }

  // 用 BigInt 定点整数平方根近似 sqrt(r)，不依赖 Math.sqrt。
  // r 为规范正有理数（实际调用处 dNorm ∈ [1,4)）；返回 double 相对误差 ≤ u + 2^-80 < 2u。
  function sqrtPositiveRationalToDouble(r) {
    if (!isCanonicalRat(r) || r.n <= 0n) return null;
    const PRECISION_BITS = 80;
    const SCALE = 1n << BigInt(PRECISION_BITS);
    // t = floor(sqrt(r) * SCALE) 的保守实现：先取 floor(r*S^2)，再整数开方
    const scaledSq = (r.n * SCALE * SCALE) / r.d;
    const t = isqrtBig(scaledSq);
    if (t <= 0n) return null;
    // Number(t) 为 t 的最近 double（相对误差 ≤ u），乘 2^-80 为精确二进制缩放（r≥1 保证正规）
    const value = Number(t) * Math.pow(2, -PRECISION_BITS);
    if (!Number.isFinite(value) || value <= 0) return null;
    return value;
  }

  function compareAbsSurdToRationalRat(xAbs, rat) {
    return compareExactInternal(xAbs, ratExact(rat));
  }

  function makeRatApproxFromBig(numBig, denBig) {
    return normRat(numBig, denBig);
  }

  function roundSurdSubnormalExact(xAbs, sign) {
    // 已知 2^-1075 < |x| < 2^-1022；按最近偶数舍入到 U = 2^-1074 的整数倍
    let lo = 0n;
    let hi = TWO_POW_52;
    while (lo + 1n < hi) {
      const mid = (lo + hi) >> 1n;
      const cmp = compareAbsSurdToRationalRat(xAbs, makeRatApproxFromBig(mid, U_DEN));
      if (!cmp.ok) return approxUnrepresentable('invalid-exact');
      if (cmp.sign >= 0) lo = mid;
      else hi = mid;
    }
    // lo = floor(|x|/U)
    const midRat = makeRatApproxFromBig(2n * lo + 1n, HALF_U_DEN);
    const cmpr = compareAbsSurdToRationalRat(xAbs, midRat);
    if (!cmpr.ok) return approxUnrepresentable('invalid-exact');
    let m = lo;
    if (cmpr.sign > 0) m = lo + 1n;
    else if (cmpr.sign === 0) m = (lo & 1n) === 0n ? lo : lo + 1n;
    if (m === 0n) return approxUnderflow();
    if (m >= TWO_POW_52) {
      return approxFinite(sign * Math.pow(2, -1022), false);
    }
    const value = Number(m) * Number.MIN_VALUE;
    if (!Number.isFinite(value) || value === 0) return approxUnrepresentable('invalid-exact');
    return approxFinite(sign * value, true);
  }

  function surdToApprox(x) {
    const bad = validateExactShape(x);
    if (bad) return approxUnrepresentable('invalid-exact');
    const sres = signExactInternal(x);
    if (!sres.ok) return approxUnrepresentable('invalid-exact');
    const sign = sres.sign;
    if (sign === 0) return approxFinite(0, false);
    const absX = sign < 0 ? negExactInternal(x).value : x;

    // 1) 先用精确阈值判定最终结果是否真的溢出/下溢
    const cmpOver = compareExactInternal(absX, ratExact(T_OVER_RAT));
    if (!cmpOver.ok) return approxUnrepresentable('invalid-exact');
    if (cmpOver.sign >= 0) return approxOverflow();

    const cmpUnder = compareExactInternal(absX, ratExact(T_UNDER_RAT));
    if (!cmpUnder.ok) return approxUnrepresentable('invalid-exact');
    if (cmpUnder.sign <= 0) return approxUnderflow();

    const cmpMinNormal = compareExactInternal(absX, ratExact(MIN_NORMAL_RAT));
    if (!cmpMinNormal.ok) return approxUnrepresentable('invalid-exact');
    if (cmpMinNormal.sign < 0) {
      return roundSurdSubnormalExact(absX, sign);
    }

    // 2) 最终结果在正规有限范围：采用公共二进制缩放计算，避免中间溢出
    const p = x.p;
    const q = x.q;
    const d = x.radicand;
    const eD = rationalFloorLog2(d);
    const m = Math.floor(eD / 2);
    const dNorm = shiftRat(d, -2 * m);
    const sqrtMant = sqrtPositiveRationalToDouble(dNorm);
    if (!Number.isFinite(sqrtMant) || sqrtMant <= 0) {
      return approxUnrepresentable('invalid-exact');
    }

    const hasP = p.n !== 0n;
    const expP = hasP ? rationalFloorLog2(p) : null;
    const expQ = rationalFloorLog2(q);
    const termExp = expQ + m;
    const E = hasP && expP !== null ? Math.max(expP, termExp) : termExp;
    const k = E - 500;

    let pS = 0;
    if (hasP) {
      const pa = rationalToApprox(p, -k);
      if (pa.status === 'finite') pS = pa.value;
      else if (pa.status === 'underflow') pS = 0; // 缩放后贡献 < 2^-1075，相对最大项可忽略
      else return approxUnrepresentable(pa.status === 'overflow' ? 'component-overflow' : 'invalid-exact');
    }
    const qa = rationalToApprox(q, m - k);
    if (qa.status !== 'finite') {
      if (qa.status === 'underflow') {
        // 若整个 q 项可忽略（p 主导）则置 0；否则不可靠
        if (!hasP) return approxUnrepresentable('component-underflow');
      } else {
        return approxUnrepresentable(qa.status === 'overflow' ? 'component-overflow' : 'invalid-exact');
      }
    }
    const qS = qa.status === 'finite' ? qa.value : 0;
    const termQ = qS * sqrtMant;
    if (!Number.isFinite(termQ)) return approxUnrepresentable('component-overflow');
    const v = pS + termQ;
    if (!Number.isFinite(v)) return approxUnrepresentable('component-overflow');

    const M = Math.max(Math.abs(pS), Math.abs(termQ));
    if (!(M > 0) || !Number.isFinite(M)) return approxUnrepresentable('invalid-exact');
    if (v === 0 || Math.abs(v) < SAFE_CANCEL_RATIO * M) {
      return approxUnrepresentable('catastrophic-cancellation');
    }

    const finalValue = scaleByPow2(v, k);
    if (!Number.isFinite(finalValue)) {
      // 精确阈值已确认有限；此处失败只能按不可靠处理，绝不报 overflow
      return approxUnrepresentable('component-overflow');
    }
    if (finalValue === 0 || Math.abs(finalValue) < Math.pow(2, -1022)) {
      return approxUnrepresentable('component-underflow');
    }
    return approxFinite(sign < 0 ? -Math.abs(finalValue) : Math.abs(finalValue), false);
  }

  function exactToApprox(x) {
    const bad = validateExactShape(x);
    if (bad) return approxUnrepresentable('invalid-exact');
    if (x.kind === 'rational') return rationalToApprox(x.value, 0);
    return surdToApprox(x);
  }

  /* ============================ plain / 序列化边界 ============================ */

  function ratPlain(r) {
    return { n: r.n.toString(), d: r.d.toString() };
  }

  function exactToPlain(x) {
    const bad = validateExactShape(x);
    if (bad) throw new FnError('INVALID_EXACT_NUMBER', bad.error.message);
    const tooBig = x.kind === 'rational'
      ? !ratDerivedBitLimitOk(x.value)
      : (!ratDerivedBitLimitOk(x.p) || !ratDerivedBitLimitOk(x.q) || !ratDerivedBitLimitOk(x.radicand));
    if (tooBig) {
      throw new FnError('COEFFICIENT_LIMIT', `派生精确值位长超过 plain 序列化上限 ${LIMITS.DERIVED_BIGINT_BITS_MAX} bits`);
    }
    if (x.kind === 'rational') {
      return { kind: 'rational', n: x.value.n.toString(), d: x.value.d.toString() };
    }
    return {
      kind: 'quadratic-surd',
      p: ratPlain(x.p),
      q: ratPlain(x.q),
      radicand: ratPlain(x.radicand)
    };
  }

  function parseBigIntDecimal(text) {
    if (typeof text !== 'string' || !/^[+-]?\d+$/.test(text.trim())) {
      throw new FnError('INVALID_EXACT_NUMBER', 'plain 精确值的分子/分母必须为十进制整数字符串');
    }
    const trimmed = text.trim();
    if (trimmed.replace(/^[+-]/, '').length > PLAIN_MAX_DIGITS) {
      throw new FnError('COEFFICIENT_LIMIT', `plain 数值字符串超过派生结果上限（最多 ${PLAIN_MAX_DIGITS} 位十进制数字）`);
    }
    return BigInt(trimmed);
  }

  // 外部 plain 输入允许非规范 Rational（未约分/负分母）：解析时自动规范化；
  // 内部 ExactNumber 始终以规范形返回；输出 plain 始终为规范形。
  function parseRatPlain(obj) {
    if (!obj || typeof obj !== 'object' || typeof obj.n !== 'string' || typeof obj.d !== 'string') {
      throw new FnError('INVALID_EXACT_NUMBER', '非法 RationalPlain 结构');
    }
    const num = parseBigIntDecimal(obj.n);
    const den = parseBigIntDecimal(obj.d);
    if (den === 0n) throw new FnError('INVALID_EXACT_NUMBER', '分母不能为 0');
    const r = normRat(num, den);
    if (!ratDerivedBitLimitOk(r)) {
      throw new FnError('COEFFICIENT_LIMIT', `派生精确值位长超过上限 ${LIMITS.DERIVED_BIGINT_BITS_MAX} bits`);
    }
    return r;
  }

  function exactFromPlain(plain) {
    try {
      if (!plain || typeof plain !== 'object') {
        return failure('INVALID_EXACT_NUMBER', 'plain 精确值不是对象');
      }
      if (plain.kind === 'rational') {
        const r = parseRatPlain(plain);
        return { ok: true, value: ratExact(r) };
      }
      if (plain.kind === 'quadratic-surd') {
        const p = parseRatPlain(plain.p);
        const q = parseRatPlain(plain.q);
        const rad = parseRatPlain(plain.radicand);
        if (rad.n <= 0n) return failure('INVALID_EXACT_NUMBER', 'radicand 必须大于 0');
        const res = createSurd(p, q, rad);
        if (!res.ok) return res;
        return res;
      }
      return failure('INVALID_EXACT_NUMBER', '未知的 plain 精确值类型');
    } catch (err) {
      if (err instanceof FnError) return failure(err.code, err.message);
      return internalErrorResult('plain 精确值解析时', err);
    }
  }

  /* ============================ 表达式解析 ============================ */

  const MAX_NUMBER_DIGITS = LIMITS.NUMBER_DIGITS_MAX;

  function normalizeChars(text) {
    return String(text)
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/[－—–−]/g, '-')
      .replace(/＋/g, '+')
      .replace(/[×·]/g, '*')
      .replace(/÷/g, '/')
      .replace(/²/g, '^2');
  }

  function decimalFromText(text, position) {
    const m = /^(?:(\d+)(?:\.(\d+))?|\.(\d+))$/.exec(text);
    if (!m) throw new FnError('INVALID_SYNTAX', `非法数字「${text}」`, position, text);
    const intPart = m[1] !== undefined ? m[1] : '';
    const fracPart = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : '');
    if (intPart.length + fracPart.length > MAX_NUMBER_DIGITS) {
      throw new FnError('NUMBER_LIMIT', `数字位数超过上限 ${MAX_NUMBER_DIGITS}`, position, text);
    }
    const digits = (intPart || '0') + fracPart;
    const num = BigInt(digits);
    const den = 10n ** BigInt(fracPart.length);
    return normRat(num, den);
  }

  function tokenize(src, baseOffset) {
    const tokens = [];
    const offset = baseOffset || 0;
    let i = 0;
    const len = src.length;
    const isDigit = (c) => c >= '0' && c <= '9';
    const isIdentStart = (c) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_';
    const isIdentPart = (c) => isIdentStart(c) || isDigit(c);

    while (i < len) {
      const ch = src[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(src[i + 1]))) {
        const start = i;
        if (ch === '0' && i + 1 < len && /[xXbB]/.test(src[i + 1])) {
          let j = i + 2;
          while (j < len && isIdentPart(src[j])) j++;
          throw new FnError('UNSUPPORTED_NUMBER', '本阶段不支持十六进制/二进制等非十进制数字', offset + start, src.slice(start, j));
        }
        while (i < len && isDigit(src[i])) i++;
        if (i < len && src[i] === '.') {
          i++;
          if (!(i < len && isDigit(src[i]))) {
            throw new FnError('INVALID_SYNTAX', '小数点后缺少数字', offset + i - 1);
          }
          while (i < len && isDigit(src[i])) i++;
        }
        const text = src.slice(start, i);
        if (i < len && (src[i] === 'e' || src[i] === 'E')) {
          let j = i + 1;
          if (j < len && (src[j] === '+' || src[j] === '-')) j++;
          while (j < len && isDigit(src[j])) j++;
          throw new FnError('UNSUPPORTED_NUMBER', '本阶段不支持科学计数法（如 1e3）', offset + start, src.slice(start, j));
        }
        tokens.push({ type: 'number', text: text, pos: offset + start });
        continue;
      }
      if (isIdentStart(ch)) {
        const start = i;
        i++;
        while (i < len && isIdentPart(src[i])) i++;
        tokens.push({ type: 'ident', text: src.slice(start, i), pos: offset + start });
        continue;
      }
      if ('+-*/^'.includes(ch)) {
        tokens.push({ type: 'op', text: ch, pos: offset + i });
        i++;
        continue;
      }
      if (ch === '(' || ch === ')') {
        tokens.push({ type: ch === '(' ? 'lparen' : 'rparen', text: ch, pos: offset + i });
        i++;
        continue;
      }
      if (ch === 'π' || ch === '√') {
        throw new FnError('UNSUPPORTED_CONSTANT', 'F1.1 不支持 π、√ 等非有理常量', offset + i, ch);
      }
      if (ch === '.') {
        throw new FnError('INVALID_SYNTAX', '非法小数点', offset + i, ch);
      }
      throw new FnError('UNKNOWN_TOKEN', `无法识别的字符「${ch}」`, offset + i, ch);
    }
    tokens.push({ type: 'eof', text: '', pos: offset + len });
    if (tokens.length > LIMITS.TOKEN_MAX) {
      throw new FnError('LIMIT_EXCEEDED', `符号数量超过上限 ${LIMITS.TOKEN_MAX}`);
    }
    return tokens;
  }

  function polyConst(r) {
    return [{ n: r.n, d: r.d }, { n: 0n, d: 1n }, { n: 0n, d: 1n }];
  }

  function polyX() {
    return [{ n: 0n, d: 1n }, { n: 1n, d: 1n }, { n: 0n, d: 1n }];
  }

  function checkPolyLimit(poly, position) {
    for (const c of poly) {
      if (!ratBitLimitOk(c)) {
        throw new FnError('COEFFICIENT_LIMIT', '系数数值超出支持范围', position);
      }
    }
    return poly;
  }

  function polyAdd(a, b, pos) {
    const out = [
      ratAdd(a[0], b[0]),
      ratAdd(a[1], b[1]),
      ratAdd(a[2], b[2])
    ];
    return checkPolyLimit(out, pos);
  }

  function polySub(a, b, pos) {
    const out = [
      ratSub(a[0], b[0]),
      ratSub(a[1], b[1]),
      ratSub(a[2], b[2])
    ];
    return checkPolyLimit(out, pos);
  }

  function polyNeg(a) {
    return [ratNeg(a[0]), ratNeg(a[1]), ratNeg(a[2])];
  }

  function polyMul(a, b, pos) {
    const raw = [
      { n: 0n, d: 1n }, { n: 0n, d: 1n }, { n: 0n, d: 1n },
      { n: 0n, d: 1n }, { n: 0n, d: 1n }
    ];
    for (let i = 0; i < 3; i++) {
      if (a[i].n === 0n) continue;
      for (let j = 0; j < 3; j++) {
        if (b[j].n === 0n) continue;
        const prod = ratMul(a[i], b[j]);
        raw[i + j] = ratAdd(raw[i + j], prod);
      }
    }
    for (let k = 3; k < raw.length; k++) {
      if (raw[k].n !== 0n) {
        throw new FnError('DEGREE_TOO_HIGH', '多项式展开次数超过 2', pos);
      }
    }
    return checkPolyLimit([raw[0], raw[1], raw[2]], pos);
  }

  function polyDivByConst(a, b, pos) {
    if (b[1].n !== 0n || b[2].n !== 0n) {
      throw new FnError('NON_CONSTANT_DIVISOR', '除数不能包含自变量 x', pos);
    }
    if (b[0].n === 0n) {
      throw new FnError('DIVISION_BY_ZERO', '除数不能为 0', pos);
    }
    const out = [ratDiv(a[0], b[0]), ratDiv(a[1], b[0]), ratDiv(a[2], b[0])];
    return checkPolyLimit(out, pos);
  }

  function polyPow(base, exp, pos) {
    if (exp === 0) {
      if (base[0].n === 0n && base[1].n === 0n && base[2].n === 0n) {
        throw new FnError('INVALID_POWER', '0^0 未定义', pos);
      }
      return polyConst({ n: 1n, d: 1n });
    }
    if (exp === 1) return base;
    return polyMul(base, base, pos);
  }

  class Parser {
    constructor(tokens, includeAst) {
      this.tokens = tokens;
      this.i = 0;
      this.depth = 0;
      this.includeAst = !!includeAst;
    }

    peek() {
      return this.tokens[this.i];
    }

    next() {
      const t = this.tokens[this.i];
      if (this.i < this.tokens.length - 1) this.i++;
      return t;
    }

    nodeValue(poly, ast) {
      return { poly: poly, ast: this.includeAst ? ast : undefined };
    }

    parse() {
      const res = this.parseSum();
      const t = this.peek();
      if (t.type !== 'eof') {
        throw new FnError('INVALID_SYNTAX', `意外的符号「${t.text || t.type}」`, t.pos);
      }
      return res;
    }

    parseSum() {
      let left = this.parseProduct();
      while (true) {
        const t = this.peek();
        if (t.type === 'op' && (t.text === '+' || t.text === '-')) {
          this.next();
          const right = this.parseProduct();
          const poly = t.text === '+' ? polyAdd(left.poly, right.poly, t.pos) : polySub(left.poly, right.poly, t.pos);
          const ast = { type: 'binary', op: t.text, left: left.ast, right: right.ast };
          left = this.nodeValue(poly, ast);
        } else {
          break;
        }
      }
      return left;
    }

    canStartImplicit() {
      const t = this.peek();
      if (this.i === 0) return false;
      const prev = this.tokens[this.i - 1];
      if (t.type === 'lparen') {
        return prev.type === 'number' || prev.type === 'rparen' || (prev.type === 'ident' && prev.text === 'x');
      }
      if (t.type === 'ident' && t.text === 'x') {
        return prev.type === 'number' || prev.type === 'rparen';
      }
      return false;
    }

    parseProduct() {
      let left = this.parseUnary();
      while (true) {
        const t = this.peek();
        if (t.type === 'op' && (t.text === '*' || t.text === '/')) {
          this.next();
          const right = this.parseUnary();
          if (t.text === '*') {
            const poly = polyMul(left.poly, right.poly, t.pos);
            left = this.nodeValue(poly, { type: 'binary', op: '*', left: left.ast, right: right.ast });
          } else {
            const poly = polyDivByConst(left.poly, right.poly, t.pos);
            left = this.nodeValue(poly, { type: 'binary', op: '/', left: left.ast, right: right.ast });
          }
        } else if (this.canStartImplicit()) {
          const pos = t.pos;
          const right = this.parseUnary();
          const poly = polyMul(left.poly, right.poly, pos);
          left = this.nodeValue(poly, { type: 'binary', op: '*', left: left.ast, right: right.ast });
        } else {
          break;
        }
      }
      return left;
    }

    parseUnary() {
      const t = this.peek();
      if (t.type === 'op' && (t.text === '+' || t.text === '-')) {
        this.next();
        const arg = this.parseUnary();
        if (t.text === '+') return arg;
        return this.nodeValue(polyNeg(arg.poly), { type: 'unary', op: '-', arg: arg.ast });
      }
      return this.parsePower();
    }

    parsePower() {
      const base = this.parsePrimary();
      const t = this.peek();
      if (t.type === 'op' && t.text === '^') {
        this.next();
        const expTok = this.peek();
        if (!expTok || expTok.type !== 'number' || !['0', '1', '2'].includes(expTok.text)) {
          const pos = expTok ? expTok.pos : t.pos;
          throw new FnError('UNSUPPORTED_EXPONENT', '幂指数仅支持字面量 0、1、2', pos, expTok ? expTok.text : undefined);
        }
        this.next();
        const exp = Number(expTok.text);
        const poly = polyPow(base.poly, exp, expTok.pos);
        return this.nodeValue(poly, {
          type: 'binary',
          op: '^',
          left: base.ast,
          right: { type: 'number', text: expTok.text }
        });
      }
      return base;
    }

    parsePrimary() {
      const t = this.peek();
      if (t.type === 'number') {
        this.next();
        const r = decimalFromText(t.text, t.pos);
        return this.nodeValue(polyConst(r), { type: 'number', text: t.text });
      }
      if (t.type === 'ident') {
        this.next();
        if (t.text === 'x') {
          return this.nodeValue(polyX(), { type: 'variable', name: 'x' });
        }
        throw new FnError('UNSUPPORTED_IDENTIFIER', `F1.1 不支持标识符或函数「${t.text}」`, t.pos, t.text);
      }
      if (t.type === 'lparen') {
        this.next();
        this.depth += 1;
        if (this.depth > LIMITS.PAREN_DEPTH_MAX) {
          throw new FnError('LIMIT_EXCEEDED', `括号嵌套超过上限 ${LIMITS.PAREN_DEPTH_MAX}`, t.pos);
        }
        const inner = this.parseSum();
        const rp = this.peek();
        if (rp.type !== 'rparen') {
          throw new FnError('INVALID_SYNTAX', '缺少右括号', rp.pos);
        }
        this.next();
        this.depth -= 1;
        return inner;
      }
      if (t.type === 'rparen') {
        throw new FnError('INVALID_SYNTAX', '意外的右括号', t.pos);
      }
      if (t.type === 'eof') {
        throw new FnError('INVALID_SYNTAX', '表达式不完整', t.pos);
      }
      throw new FnError('INVALID_SYNTAX', `意外的符号「${t.text}」`, t.pos);
    }
  }

  /* ============================ 定义域 ============================ */

  function defaultDomain() {
    return { min: null, max: null, minClosed: false, maxClosed: false };
  }

  function ratBoundExact(r) {
    return ratExact(r);
  }

  function parseSignedRatText(raw, position) {
    const s = String(raw).trim().replace(/\s+/g, '');
    if (!s) throw new FnError('INVALID_DOMAIN', '定义域端点不能为空', position);
    const frac = /^([+-]?)(\d+)\/(\d+)$/.exec(s);
    if (frac) {
      if (frac[2].length + frac[3].length > MAX_NUMBER_DIGITS) {
        throw new FnError('NUMBER_LIMIT', '数字位数超出上限', position, s);
      }
      const num = BigInt(frac[2]);
      const den = BigInt(frac[3]);
      if (den === 0n) throw new FnError('INVALID_DOMAIN', '定义域端点分母不能为 0', position, s);
      let r = normRat(num, den);
      if (frac[1] === '-') r = ratNeg(r);
      return r;
    }
    const dec = /^([+-]?)(?:(\d+)(?:\.(\d+))?|\.(\d+))$/.exec(s);
    if (!dec) throw new FnError('INVALID_DOMAIN', `无法解析定义域端点「${raw}」`, position, s);
    const unsigned = s.replace(/^[+-]/, '');
    let r = decimalFromText(unsigned, position);
    if (dec[1] === '-') r = ratNeg(r);
    return r;
  }

  function parseIntervalText(text, position) {
    let s = String(text || '').trim().replace(/，/g, ',');
    if (!s) throw new FnError('INVALID_DOMAIN', '定义域不能为空', position);
    const open = s[0];
    const close = s[s.length - 1];
    if ((open !== '[' && open !== '(') || (close !== ']' && close !== ')')) {
      throw new FnError('INVALID_DOMAIN', '定义域区间必须由括号包围，例如 [-2, 3) 或 (-∞, 0]', position, s);
    }
    const inner = s.slice(1, -1);
    const commaIndex = inner.indexOf(',');
    if (commaIndex < 0 || inner.indexOf(',', commaIndex + 1) >= 0) {
      throw new FnError('INVALID_DOMAIN', '定义域区间必须且只能包含一个逗号', position, s);
    }
    const leftText = inner.slice(0, commaIndex).trim();
    const rightText = inner.slice(commaIndex + 1).trim();
    const parseBound = (t, lower) => {
      const compact = t.replace(/\s+/g, '');
      if (lower && (compact === '-∞' || compact === '-inf')) return { inf: -1 };
      if (!lower && (compact === '∞' || compact === '+∞' || compact === 'inf' || compact === '+inf')) {
        return { inf: 1 };
      }
      if (compact === '∞' || compact === '+∞' || compact === '-∞') {
        throw new FnError('INVALID_DOMAIN', '无穷端点位置不合法', position, t);
      }
      return { inf: 0, rat: parseSignedRatText(t, position) };
    };
    const lo = parseBound(leftText, true);
    const hi = parseBound(rightText, false);
    if (lo.inf === 1 || hi.inf === -1) {
      throw new FnError('INVALID_DOMAIN', '定义域下界不能为 +∞ 或上界不能为 -∞', position, s);
    }
    if (lo.inf === -1 && open !== '(') {
      throw new FnError('INVALID_DOMAIN', '-∞ 侧必须使用开括号 (', position, s);
    }
    if (hi.inf === 1 && close !== ')') {
      throw new FnError('INVALID_DOMAIN', '+∞ 侧必须使用闭括号 )', position, s);
    }
    let min = null;
    let max = null;
    let minClosed = false;
    let maxClosed = false;
    if (lo.inf === 0) {
      min = ratBoundExact(lo.rat);
      minClosed = open === '[';
    }
    if (hi.inf === 0) {
      max = ratBoundExact(hi.rat);
      maxClosed = close === ']';
    }
    if (min && max) {
      const cmp = compareExactInternal(min, max);
      if (!cmp.ok) throw new FnError('INVALID_DOMAIN', '定义域端点比较失败', position, s);
      if (cmp.sign > 0) throw new FnError('INVALID_DOMAIN', '定义域下界不能大于上界', position, s);
      if (cmp.sign === 0 && !(minClosed && maxClosed)) {
        throw new FnError('INVALID_DOMAIN', '单点定义域必须两端均为闭区间 [a,a]', position, s);
      }
    }
    return { min: min, max: max, minClosed: minClosed, maxClosed: maxClosed };
  }

  function parseDomain(input) {
    try {
      let s = String(input == null ? '' : input).trim();
      if (!s) return failure('INVALID_DOMAIN', '定义域不能为空');
      const prefix = /^x\s*∈\s*/.exec(s);
      if (prefix) s = s.slice(prefix[0].length).trim();
      const domain = parseIntervalText(s, 0);
      return { ok: true, domain: domain };
    } catch (err) {
      return toErrorResult(err, '定义域解析');
    }
  }

  function domainIsSingleton(domain) {
    if (!domain || !domain.min || !domain.max) return false;
    if (!domain.minClosed || !domain.maxClosed) return false;
    const cmp = compareExactInternal(domain.min, domain.max);
    return cmp.ok && cmp.sign === 0;
  }

  function domainContainsExact(domain, xExact) {
    if (!domain || !isExactShape(xExact)) return false;
    if (domain.min !== null && domain.min !== undefined) {
      const c = compareExactInternal(xExact, domain.min);
      if (!c.ok) return false;
      if (c.sign < 0) return false;
      if (c.sign === 0 && !domain.minClosed) return false;
    }
    if (domain.max !== null && domain.max !== undefined) {
      const c = compareExactInternal(xExact, domain.max);
      if (!c.ok) return false;
      if (c.sign > 0) return false;
      if (c.sign === 0 && !domain.maxClosed) return false;
    }
    return true;
  }

  function domainContainsApprox(domain, xNumber) {
    if (!domain || typeof xNumber !== 'number' || !Number.isFinite(xNumber)) return false;
    if (domain.min !== null && domain.min !== undefined) {
      const m = exactToApprox(domain.min);
      if (m.status !== 'finite') return false;
      if (xNumber < m.value) return false;
      if (xNumber === m.value && !domain.minClosed) return false;
    }
    if (domain.max !== null && domain.max !== undefined) {
      const m = exactToApprox(domain.max);
      if (m.status !== 'finite') return false;
      if (xNumber > m.value) return false;
      if (xNumber === m.value && !domain.maxClosed) return false;
    }
    return true;
  }

  function intersectDomains(d1, d2) {
    const out = { min: null, max: null, minClosed: false, maxClosed: false };
    // lower bound
    if (d1.min === null || d1.min === undefined) {
      if (d2.min === null || d2.min === undefined) {
        out.min = null;
        out.minClosed = false;
      } else {
        out.min = d2.min;
        out.minClosed = !!d2.minClosed;
      }
    } else if (d2.min === null || d2.min === undefined) {
      out.min = d1.min;
      out.minClosed = !!d1.minClosed;
    } else {
      const cmp = compareExactInternal(d1.min, d2.min);
      if (!cmp.ok) throw new FnError(cmp.error.code, cmp.error.message);
      if (cmp.sign > 0) {
        out.min = d1.min;
        out.minClosed = !!d1.minClosed;
      } else if (cmp.sign < 0) {
        out.min = d2.min;
        out.minClosed = !!d2.minClosed;
      } else {
        out.min = d1.min;
        out.minClosed = !!d1.minClosed && !!d2.minClosed;
      }
    }
    // upper bound
    if (d1.max === null || d1.max === undefined) {
      if (d2.max === null || d2.max === undefined) {
        out.max = null;
        out.maxClosed = false;
      } else {
        out.max = d2.max;
        out.maxClosed = !!d2.maxClosed;
      }
    } else if (d2.max === null || d2.max === undefined) {
      out.max = d1.max;
      out.maxClosed = !!d1.maxClosed;
    } else {
      const cmp = compareExactInternal(d1.max, d2.max);
      if (!cmp.ok) throw new FnError(cmp.error.code, cmp.error.message);
      if (cmp.sign < 0) {
        out.max = d1.max;
        out.maxClosed = !!d1.maxClosed;
      } else if (cmp.sign > 0) {
        out.max = d2.max;
        out.maxClosed = !!d2.maxClosed;
      } else {
        out.max = d1.max;
        out.maxClosed = !!d1.maxClosed && !!d2.maxClosed;
      }
    }
    let empty = false;
    if (out.min !== null && out.max !== null) {
      const cmp = compareExactInternal(out.min, out.max);
      if (!cmp.ok) throw new FnError(cmp.error.code, cmp.error.message);
      if (cmp.sign > 0) empty = true;
      else if (cmp.sign === 0 && !(out.minClosed && out.maxClosed)) empty = true;
    }
    return { domain: out, empty: empty };
  }

  /* ============================ 定义校验 ============================ */

  function validateDomainSpec(domain, errors) {
    if (!domain || typeof domain !== 'object' || Array.isArray(domain)) {
      errors.push({ code: 'INVALID_DOMAIN', message: '定义域不是有效对象', field: 'domain' });
      return;
    }
    for (const side of ['min', 'max']) {
      const bound = domain[side];
      if (bound === null || bound === undefined) continue;
      if (!isExactShape(bound) || bound.kind !== 'rational') {
        errors.push({ code: 'INVALID_DOMAIN', message: `定义域端点 ${side} 必须为有理 ExactNumber`, field: `domain.${side}` });
        continue;
      }
      if (!ratBitLimitOk(bound.value)) {
        errors.push({ code: 'COEFFICIENT_LIMIT', message: `定义域端点 ${side} 数值超出范围`, field: `domain.${side}` });
      }
    }
    if (typeof domain.minClosed !== 'boolean' || typeof domain.maxClosed !== 'boolean') {
      errors.push({ code: 'INVALID_DOMAIN', message: '定义域开闭标记必须为布尔值', field: 'domain' });
      return;
    }
    if ((domain.min === null || domain.min === undefined) && domain.minClosed) {
      errors.push({ code: 'INVALID_DOMAIN', message: '无界下界必须为开区间', field: 'domain.minClosed' });
    }
    if ((domain.max === null || domain.max === undefined) && domain.maxClosed) {
      errors.push({ code: 'INVALID_DOMAIN', message: '无界上界必须为开区间', field: 'domain.maxClosed' });
    }
    if (domain.min && domain.max && isExactShape(domain.min) && isExactShape(domain.max)) {
      const cmp = compareExactInternal(domain.min, domain.max);
      if (!cmp.ok) {
        errors.push({ code: 'INVALID_DOMAIN', message: cmp.error.message, field: 'domain' });
      } else if (cmp.sign > 0) {
        errors.push({ code: 'INVALID_DOMAIN', message: '定义域下界不能大于上界', field: 'domain' });
      } else if (cmp.sign === 0 && !(domain.minClosed && domain.maxClosed)) {
        errors.push({ code: 'INVALID_DOMAIN', message: '单点定义域必须两端均闭', field: 'domain' });
      }
    }
  }

  function validateDefinition(def) {
    const errors = [];
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      return { ok: false, errors: [{ code: 'INVALID_DEFINITION', message: '函数定义不是有效对象' }] };
    }
    if (def.schemaVersion !== 1) {
      errors.push({ code: 'INVALID_DEFINITION', message: 'schemaVersion 必须为 1', field: 'schemaVersion' });
    }
    if (def.name !== null && def.name !== undefined) {
      if (typeof def.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(def.name) || def.name === 'x' || def.name === 'y') {
        errors.push({ code: 'INVALID_DEFINITION', message: '函数名不合法', field: 'name' });
      }
    }
    if (typeof def.source !== 'string' || !def.source.trim() || def.source.length > LIMITS.INPUT_MAX_LENGTH) {
      errors.push({ code: 'INVALID_DEFINITION', message: 'source 必须为非空字符串且不超过长度上限', field: 'source' });
    }
    const coeffs = def.exact;
    if (!coeffs || typeof coeffs !== 'object') {
      errors.push({ code: 'INVALID_DEFINITION', message: '缺少 exact 系数对象', field: 'exact' });
    } else {
      for (const key of ['a', 'b', 'c']) {
        const val = coeffs[key];
        if (!isExactShape(val)) {
          errors.push({ code: 'INVALID_DEFINITION', message: `系数 ${key} 不是合法 ExactNumber`, field: `exact.${key}` });
        } else if (val.kind !== 'rational') {
          errors.push({ code: 'INVALID_DEFINITION', message: `F1.1 系数 ${key} 必须为有理数`, field: `exact.${key}` });
        } else if (!ratBitLimitOk(val.value)) {
          errors.push({ code: 'COEFFICIENT_LIMIT', message: `系数 ${key} 超出数值范围`, field: `exact.${key}` });
        }
      }
    }
    if (coeffs && isExactShape(coeffs.a) && isExactShape(coeffs.b) && isExactShape(coeffs.c) &&
      coeffs.a.kind === 'rational' && coeffs.b.kind === 'rational' && coeffs.c.kind === 'rational') {
      const a = coeffs.a.value;
      const b = coeffs.b.value;
      const c = coeffs.c.value;
      const expectedDegree = a.n !== 0n ? 2 : b.n !== 0n ? 1 : 0;
      const expectedKind = expectedDegree === 2 ? 'quadratic' : expectedDegree === 1 ? 'linear' : 'constant';
      if (def.degree !== expectedDegree) {
        errors.push({ code: 'INVALID_DEFINITION', message: 'degree 与系数不一致', field: 'degree' });
      }
      if (def.kind !== expectedKind) {
        errors.push({ code: 'INVALID_DEFINITION', message: 'kind 与系数不一致', field: 'kind' });
      }
      if (c.kind !== 'rational') { /* unreachable */ }
    }
    validateDomainSpec(def.domain, errors);
    return { ok: errors.length === 0, errors: errors };
  }

  /* ============================ 求值 ============================ */

  function evaluatePolynomialExact(def, xExact) {
    const vd = validateDefinition(def);
    if (!vd.ok) return failure('INVALID_DEFINITION', vd.errors[0].message);
    const bx = validateExactShape(xExact);
    if (bx) return bx;
    const a = def.exact.a;
    const b = def.exact.b;
    const c = def.exact.c;
    let t = mulExactInternal(a, xExact);
    if (!t.ok) return t;
    t = addExactInternal(t.value, b);
    if (!t.ok) return t;
    t = mulExactInternal(t.value, xExact);
    if (!t.ok) return t;
    t = addExactInternal(t.value, c);
    if (!t.ok) return t;
    return { ok: true, value: t.value };
  }

  function evaluateExact(def, xExact) {
    const vd = validateDefinition(def);
    if (!vd.ok) return failure('INVALID_DEFINITION', vd.errors[0].message);
    const bx = validateExactShape(xExact);
    if (bx) return bx;
    if (!domainContainsExact(def.domain, xExact)) {
      return failure('OUT_OF_DOMAIN', '自变量不在函数定义域内');
    }
    return evaluatePolynomialExact(def, xExact);
  }

  function evaluateNumeric(def, xNumber) {
    const vd = validateDefinition(def);
    if (!vd.ok) return failure('INVALID_DEFINITION', vd.errors[0].message);
    if (typeof xNumber !== 'number' || !Number.isFinite(xNumber)) {
      return failure('NON_FINITE_INPUT', '自变量必须为有限数值');
    }
    if (!domainContainsApprox(def.domain, xNumber)) {
      return failure('OUT_OF_DOMAIN', '自变量不在函数定义域内');
    }
    const av = rationalToApprox(def.exact.a.value, 0);
    const bv = rationalToApprox(def.exact.b.value, 0);
    const cv = rationalToApprox(def.exact.c.value, 0);
    if (av.status !== 'finite' || bv.status !== 'finite' || cv.status !== 'finite') {
      return failure('NON_FINITE_RESULT', '系数无法转换为有限数值');
    }
    const value = ((av.value * xNumber + bv.value) * xNumber + cv.value);
    if (!Number.isFinite(value)) {
      return failure('NON_FINITE_RESULT', '数值求值结果溢出或非有限');
    }
    return { ok: true, value: value };
  }

  /* ============================ parseFunction ============================ */

  function parseFunction(input, options) {
    const opts = options || {};
    try {
      let raw = '';
      let explicitDomainInput;
      let sourceForPosition;
      if (typeof input === 'string') {
        raw = input.trim();
        sourceForPosition = raw;
      } else if (input && typeof input === 'object') {
        raw = String(input.expression == null ? '' : input.expression).trim();
        explicitDomainInput = input.domain;
        sourceForPosition = raw;
      } else {
        return failure('EMPTY_INPUT', '请输入函数表达式');
      }
      if (!raw) return failure('EMPTY_INPUT', '请输入函数表达式');
      if (sourceForPosition.length > LIMITS.INPUT_MAX_LENGTH) {
        return failure('LIMIT_EXCEEDED', `输入长度超过上限 ${LIMITS.INPUT_MAX_LENGTH} 字符`);
      }

      const normalized = normalizeChars(raw);
      // 切分 ; 或 ； 后的定义域子句
      let exprText = normalized;
      let domainClause = null;
      const semiMatch = /[;；]/.exec(normalized);
      if (semiMatch) {
        exprText = normalized.slice(0, semiMatch.index);
        domainClause = normalized.slice(semiMatch.index + 1);
        if (/[;；]/.test(domainClause)) {
          throw new FnError('INVALID_DOMAIN', '只允许一个定义域子句', sourceForPosition.length);
        }
      }

      // 等式左右
      const eqIndex = exprText.indexOf('=');
      if (eqIndex < 0 || exprText.indexOf('=', eqIndex + 1) >= 0) {
        throw new FnError('INVALID_LHS', '函数必须写成 y=表达式 或 f(x)=表达式', 0);
      }
      const lhs = exprText.slice(0, eqIndex).trim();
      const rhsRaw = exprText.slice(eqIndex + 1);
      let name = null;
      if (/^y$/.test(lhs)) {
        name = null;
      } else {
        const m = /^([A-Za-z][A-Za-z0-9_]*)\(x\)$/.exec(lhs.replace(/\s+/g, ''));
        if (!m || m[1] === 'x' || m[1] === 'y' || m[1].length > 16) {
          throw new FnError('INVALID_LHS', '左端必须为 y 或 f(x) 形式', 0);
        }
        name = m[1];
      }
      if (!rhsRaw.trim()) throw new FnError('INVALID_SYNTAX', '等号右侧表达式不能为空', eqIndex + 1);

      const tokens = tokenize(rhsRaw, eqIndex + 1);
      const parser = new Parser(tokens, opts.includeAst === true);
      const parsed = parser.parse();
      const poly = parsed.poly;

      // 归一化定义域
      let domain;
      if (domainClause !== null) {
        const dm = /^x\s*∈\s*([\s\S]+)$/.exec(domainClause.trim());
        if (!dm) throw new FnError('INVALID_DOMAIN', '定义域子句必须写成 x∈[a,b] 形式', eqIndex + 1);
        if (explicitDomainInput !== undefined && explicitDomainInput !== null) {
          throw new FnError('INVALID_DOMAIN', '同时提供了表达式定义域后缀与 domain 字段', eqIndex + 1);
        }
        domain = parseIntervalText(dm[1], eqIndex + 1);
      } else if (explicitDomainInput !== undefined && explicitDomainInput !== null) {
        if (typeof explicitDomainInput === 'string') {
          const pd = parseDomain(explicitDomainInput);
          if (!pd.ok) return pd;
          domain = pd.domain;
        } else {
          domain = explicitDomainInput;
        }
      } else {
        domain = defaultDomain();
      }

      // 转 ExactNumber
      const ce = [];
      for (const c of poly) {
        const ex = createRational(c.n, c.d);
        if (!ex.ok) return ex;
        ce.push(ex.value);
      }
      const a = ce[2];
      const b = ce[1];
      const c = ce[0];
      const aRat = a.value;
      const bRat = b.value;
      const degree = aRat.n !== 0n ? 2 : bRat.n !== 0n ? 1 : 0;
      const kind = degree === 2 ? 'quadratic' : degree === 1 ? 'linear' : 'constant';
      const definition = {
        schemaVersion: 1,
        name: name,
        source: sourceForPosition,
        kind: kind,
        degree: degree,
        exact: { a: a, b: b, c: c },
        domain: domain
      };
      const vd = validateDefinition(definition);
      if (!vd.ok) {
        return failure(vd.errors[0].code, vd.errors[0].message);
      }
      const out = { ok: true, definition: definition };
      if (opts.includeAst === true) out.ast = parsed.ast;
      return out;
    } catch (err) {
      return toErrorResult(err, '函数解析');
    }
  }

  /* ============================ plain definition ============================ */

  function toPlainDefinition(def) {
    const vd = validateDefinition(def);
    if (!vd.ok) throw new FnError(vd.errors[0].code, vd.errors[0].message);
    const plainRat = (ex) => {
      if (!ex || ex.kind !== 'rational') throw new FnError('INVALID_DEFINITION', '系数必须为有理数');
      return ratPlain(ex.value);
    };
    const domainPlain = {
      min: def.domain.min ? ratPlain(def.domain.min.value) : null,
      max: def.domain.max ? ratPlain(def.domain.max.value) : null,
      minClosed: def.domain.minClosed,
      maxClosed: def.domain.maxClosed
    };
    return {
      schemaVersion: 1,
      name: def.name,
      source: def.source,
      kind: def.kind,
      degree: def.degree,
      exact: {
        a: plainRat(def.exact.a),
        b: plainRat(def.exact.b),
        c: plainRat(def.exact.c)
      },
      domain: domainPlain
    };
  }

  function simplifySurdForFormat(p, q, radicand) {
    // 仅用于展示：提取小整数平方因子（不改变 ExactNumber 精确语义）
    const n = radicand.n;
    const d = radicand.d;
    let remaining = n * d;
    let outside = 1n;
    const limit = 4096n;
    for (let prime = 2n; prime <= limit && prime * prime <= remaining; prime += (prime === 2n ? 1n : 2n)) {
      const sq = prime * prime;
      while (remaining % sq === 0n) {
        remaining /= sq;
        outside *= prime;
      }
    }
    if (remaining > 1n) {
      const rt = isqrtBig(remaining);
      if (rt * rt === remaining) {
        outside *= rt;
        remaining = 1n;
      }
    }
    if (outside === 1n) return { p: p, q: q, radicand: radicand };
    const newQ = ratDiv(ratMul(q, { n: outside, d: 1n }), { n: d, d: 1n });
    return { p: p, q: newQ, radicand: { n: remaining, d: 1n } };
  }

  function formatExact(x) {
    const bad = validateExactShape(x);
    if (bad) throw new FnError('INVALID_EXACT_NUMBER', bad.error.message);
    if (x.kind === 'rational') return ratToStringValue(x.value);
    const simp = simplifySurdForFormat(x.p, x.q, x.radicand);
    const p = simp.p;
    const q = simp.q;
    const radicand = simp.radicand;
    const pStr = ratToStringValue(p);
    const absQ = q.n < 0n ? ratNeg(q) : q;
    const radStr = radicand.d === 1n
      ? radicand.n.toString()
      : `(${ratToStringValue(radicand)})`;
    const qPrefix = absQ.n === absQ.d ? '' : ratToStringValue(absQ);
    const radicalPart = `${qPrefix}√${radStr}`;
    if (p.n === 0n) return (q.n < 0n ? '-' : '') + radicalPart;
    return `${pStr}${q.n < 0n ? ' - ' : ' + '}${radicalPart}`;
  }

  /* ============================ exact 命名空间 ============================ */

  const exact = {
    createRational: createRational,
    createSurd: createSurd,
    sign: signExact,
    compare: compareExact,
    add: addExactInternal,
    sub: subExactInternal,
    mul: mulExactInternal,
    div: divExactInternal,
    neg: negExactInternal,
    isPerfectSquare: function (x) {
      const bad = validateExactShape(x);
      if (bad) return bad;
      if (x.kind !== 'rational') return failure('INVALID_EXACT_NUMBER', 'isPerfectSquare 仅接受有理 ExactNumber');
      if (x.value.n < 0n) return { ok: true, isSquare: false, sqrt: null };
      const sq = isPerfectSquareRat(x.value);
      return {
        ok: true,
        isSquare: sq.square,
        sqrt: sq.square ? ratExact(sq.sqrt) : null
      };
    },
    sqrtRational: function (x) {
      const bad = validateExactShape(x);
      if (bad) return bad;
      if (x.kind !== 'rational' || x.value.n < 0n) {
        return failure('INVALID_EXACT_NUMBER', 'sqrtRational 需要非负有理 ExactNumber');
      }
      const sq = isPerfectSquareRat(x.value);
      if (!sq.square) return failure('NOT_PERFECT_SQUARE', '不是有理数完全平方');
      return { ok: true, value: ratExact(sq.sqrt) };
    },
    toApprox: exactToApprox,
    format: formatExact,
    toPlain: exactToPlain,
    fromPlain: exactFromPlain
  };

  const api = {
    VERSION: VERSION,
    LIMITS: LIMITS,
    SAFE_CANCEL_RATIO: SAFE_CANCEL_RATIO,
    FINITE_REL_ERROR_BOUND: FINITE_REL_ERROR_BOUND,
    parseFunction: parseFunction,
    parseDomain: parseDomain,
    validateDefinition: validateDefinition,
    domainContainsExact: domainContainsExact,
    domainContainsApprox: domainContainsApprox,
    intersectDomains: intersectDomains,
    domainIsSingleton: domainIsSingleton,
    evaluatePolynomialExact: evaluatePolynomialExact,
    evaluateExact: evaluateExact,
    evaluateNumeric: evaluateNumeric,
    toApprox: exactToApprox,
    toPlainDefinition: toPlainDefinition,
    exact: exact,
    // 低层辅助（供 solver 使用，避免重复实现）
    _internal: {
      ratAdd: ratAdd,
      ratSub: ratSub,
      ratMul: ratMul,
      ratDiv: ratDiv
    }
  };

  return api;
});
