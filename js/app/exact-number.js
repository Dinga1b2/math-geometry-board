/* NL2Geometry 精确数解析与格式化：分数、根号、π、和式 */
(function (root, factory) {
  const core = root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null);
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoExact = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  const VERSION = '1.0.0';

  function gcdInt(a, b) {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a || 1;
  }

  function rationalApprox(x, maxDen, tol) {
    const limit = maxDen || 1000000;
    const eps = tol || 1e-8;
    if (!Number.isFinite(x) || x < 0) return null;
    if (Math.abs(x - Math.round(x)) < eps) return { n: Math.round(x), d: 1 };
    let h0 = 0;
    let h1 = 1;
    let k0 = 1;
    let k1 = 0;
    let b = x;
    for (let i = 0; i < 40; i++) {
      const a = Math.floor(b);
      const h2 = a * h1 + h0;
      const k2 = a * k1 + k0;
      if (k2 > limit) break;
      if (Math.abs(x - h2 / k2) < eps) return { n: h2, d: k2 };
      h0 = h1;
      h1 = h2;
      k0 = k1;
      k1 = k2;
      const frac = b - a;
      if (frac < 1e-12) break;
      b = 1 / frac;
    }
    return null;
  }

  function radicalFromFraction(p, q) {
    if (!Number.isFinite(p) || !Number.isFinite(q) || p < 0 || q <= 0) return null;
    const g = gcdInt(p, q);
    p /= g;
    q /= g;
    if (p === 0) return { outside: 0, inside: 1, den: 1, rational: true };
    if (p * q > 9e15) return null;
    let outside = 1;
    let inside = 1;
    let rem = p * q;
    for (let i = 2; i * i <= rem; i++) {
      let e = 0;
      while (rem % i === 0) {
        rem /= i;
        e++;
      }
      if (e) {
        outside *= Math.pow(i, Math.floor(e / 2));
        if (e % 2) inside *= i;
      }
    }
    if (rem > 1) inside *= rem;
    let den = q;
    const g2 = gcdInt(outside, den);
    outside /= g2;
    den /= g2;
    return { outside, inside, den, rational: inside === 1 };
  }

  function formatRadical(r) {
    if (!r) return null;
    if (r.outside === 0) return '0';
    if (r.inside === 1) return r.den === 1 ? String(r.outside) : `${r.outside}/${r.den}`;
    const coef = r.outside === 1 ? `√${r.inside}` : `${r.outside}√${r.inside}`;
    return r.den === 1 ? coef : `${coef}/${r.den}`;
  }

  function exactLengthInfo(A, B, core) {
    if (!A || !B) return { exact: null, decimal: NaN, irrational: false };
    const g = core || GeoCore;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const value = g ? g.dist(A, B) : Math.hypot(dx, dy);
    const sq = dx * dx + dy * dy;
    const frac = rationalApprox(sq);
    if (!frac) return { exact: null, decimal: value, irrational: false };
    const r = radicalFromFraction(frac.n, frac.d);
    if (!r) return { exact: null, decimal: value, irrational: false };
    return {
      exact: formatRadical(r),
      decimal: value,
      irrational: !r.rational
    };
  }

  function exactFromValue(value) {
    if (!Number.isFinite(value)) return null;
    if (value === 0) return '0';
    const sign = value < 0 ? -1 : 1;
    const abs = Math.abs(value);
    const frac = rationalApprox(abs * abs);
    if (!frac) return null;
    const r = radicalFromFraction(frac.n, frac.d);
    if (!r) return null;
    const text = formatRadical(r);
    if (!text) return null;
    return sign < 0 ? `-${text}` : text;
  }

  function parseRationalToken(s) {
    const m = s.match(/^([+-]?)(\d+(?:\.\d+)?|\.\d+)(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (!m) return null;
    const sign = m[1] === '-' ? -1 : 1;
    const num = Number(m[2]);
    const den = m[3] !== undefined ? Number(m[3]) : 1;
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
    const value = sign * num / den;
    let exact;
    if (m[3] === undefined) {
      exact = (sign < 0 ? '-' : '') + (m[2].startsWith('.') ? '0' + m[2] : m[2]);
      if (Number.isInteger(value)) exact = String(value);
    } else {
      const frac = rationalApprox(Math.abs(value));
      if (frac) {
        exact = (sign < 0 ? '-' : '') + (frac.d === 1 ? String(frac.n) : `${frac.n}/${frac.d}`);
      } else {
        exact = (sign < 0 ? '-' : '') + `${m[2]}/${m[3]}`;
      }
    }
    const frac = rationalApprox(Math.abs(value));
    return {
      kind: 'rational', value, exact, irr: false,
      n: frac ? sign * frac.n : null,
      d: frac ? frac.d : null
    };
  }

  function parseRadicalToken(s) {
    const m = s.match(/^([+-]?)(?:(\d+(?:\.\d+)?|\.\d+)\*?)?√(\d+)(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (!m) return null;
    const sign = m[1] === '-' ? -1 : 1;
    const coef = m[2] !== undefined ? Number(m[2]) : 1;
    const rad = Number(m[3]);
    const den = m[4] !== undefined ? Number(m[4]) : 1;
    if (!Number.isFinite(coef) || !Number.isFinite(den) || den === 0 || !(rad >= 0)) return null;
    if (rad === 0) {
      return { kind: 'rational', value: 0, exact: '0', irr: false, n: 0, d: 1 };
    }
    let outside = 1;
    let inside = 1;
    let rem = rad;
    for (let i = 2; i * i <= rem; i++) {
      let e = 0;
      while (rem % i === 0) {
        rem /= i;
        e++;
      }
      if (e) {
        outside *= Math.pow(i, Math.floor(e / 2));
        if (e % 2) inside *= i;
      }
    }
    if (rem > 1) inside *= rem;
    const coeff = coef * outside / den;
    const frac = rationalApprox(Math.abs(coeff));
    if (!frac) return null;
    const n = sign * frac.n;
    const d = frac.d;
    const value = sign * coef * Math.sqrt(rad) / den;
    if (inside === 1) {
      return {
        kind: 'rational', value, exact: d === 1 ? String(n) : `${n}/${d}`,
        irr: false, n, d
      };
    }
    const coefText = Math.abs(n) === 1 ? `√${inside}` : `${Math.abs(n)}√${inside}`;
    const exact = (n < 0 ? '-' : '') + coefText + (d === 1 ? '' : `/${d}`);
    return { kind: 'radical', value, exact, irr: true };
  }

  function parsePiToken(s) {
    const m = s.match(/^([+-]?)(?:(\d+(?:\.\d+)?|\.\d+)\*?)?π(?:\/(\d+(?:\.\d+)?|\.\d+))?$/);
    if (!m) return null;
    const sign = m[1] === '-' ? -1 : 1;
    const coef = m[2] !== undefined ? Number(m[2]) : 1;
    const den = m[3] !== undefined ? Number(m[3]) : 1;
    if (!Number.isFinite(coef) || !Number.isFinite(den) || den === 0) return null;
    const frac = rationalApprox(Math.abs(coef / den));
    if (!frac) return null;
    const n = sign * frac.n;
    const d = frac.d;
    if (n === 0) return { kind: 'rational', value: 0, exact: '0', irr: false, n: 0, d: 1 };
    const exact = (n < 0 ? '-' : '') + (Math.abs(n) === 1 ? 'π' : `${Math.abs(n)}π`) + (d === 1 ? '' : `/${d}`);
    return { kind: 'pi', value: sign * coef * Math.PI / den, exact, irr: true };
  }

  function parseExactTerm(s) {
    return parseRationalToken(s) || parseRadicalToken(s) || parsePiToken(s);
  }

  function parseExactNumber(input) {
    if (input === null || input === undefined) return null;
    let s = String(input).trim()
      .replace(/\s+/g, '')
      .replace(/π|pi/gi, 'π')
      .replace(/sqrt/gi, '√')
      .replace(/[×·]/g, '*')
      .replace(/√\((\d+)\)/g, '√$1');
    s = s.replace(/^\(([^()]+)\)$/, '$1');
    if (!s) return null;
    const single = parseExactTerm(s);
    if (single) return single;
    const terms = s.match(/[+-]?[^+-]+/g);
    if (!terms || terms.length < 2) return null;
    const parsed = terms.map(parseExactTerm);
    if (parsed.some((p) => !p)) return null;
    if (parsed.every((p) => p.kind === 'rational')) {
      let n = 0;
      let d = 1;
      for (const p of parsed) {
        if (p.n === null || p.d === null) return null;
        n = n * p.d + p.n * d;
        d *= p.d;
        const g = gcdInt(n, d);
        n /= g;
        d /= g;
      }
      return {
        kind: 'rational', value: parsed.reduce((sum, p) => sum + p.value, 0),
        exact: d === 1 ? String(n) : `${n}/${d}`, n, d, irr: false
      };
    }
    let exact = '';
    let value = 0;
    parsed.forEach((p, i) => {
      exact += i === 0 ? p.exact : (p.exact.startsWith('-') ? p.exact : `+${p.exact}`);
      value += p.value;
    });
    return { kind: 'sum', value, exact, irr: parsed.some((p) => p.irr) };
  }

  function radicalSuggestion(value) {
    const frac = rationalApprox(value);
    if (!frac) return '';
    const r = radicalFromFraction(frac.n, frac.d);
    return r ? formatRadical(r) : '';
  }

  function checkExactNumber(input) {
    const raw = String(input === null || input === undefined ? '' : input).trim();
    if (!raw) return { ok: false, error: '请输入数字' };
    const parsed = parseExactNumber(raw);
    if (parsed && Number.isFinite(parsed.value)) {
      return Object.assign({ ok: true }, parsed);
    }
    let s = raw.replace(/\s+/g, '')
      .replace(/π|pi/gi, 'π')
      .replace(/sqrt/gi, '√')
      .replace(/[×·]/g, '*')
      .replace(/[－—–−]/g, '-')
      .replace(/[＋]/g, '+')
      .replace(/[＝]/g, '=')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/．/g, '.');
    const open = (s.match(/\(/g) || []).length;
    const close = (s.match(/\)/g) || []).length;
    if (open !== close) {
      return { ok: false, error: '括号不匹配，例如 √(2) 或 √2' };
    }
    if (/√\(?-/.test(s)) {
      return { ok: false, error: '根号内不能为负数' };
    }
    if (/√\([^()]*√/.test(s)) {
      return { ok: false, error: '暂不支持根号内再嵌套根号，请改用小数' };
    }
    for (const m of s.matchAll(/√\(([^()]*)\)/g)) {
      const content = m[1];
      if (/^\d+$/.test(content)) continue;
      if (content.includes('/')) {
        const parts = content.split('/');
        const p = Number(parts[0]);
        const q = Number(parts[1]);
        if (q === 0) return { ok: false, error: '分母不能为 0' };
        const sug = p > 0 && q > 0 ? radicalSuggestion(p / q) : '';
        return {
          ok: false,
          error: '根号内暂不支持分数' + (sug ? `，可写成 ${sug}` : '，请改用小数')
        };
      }
      if (/[+\-]/.test(content)) {
        return { ok: false, error: '根号内暂不支持加减运算，请改用小数或先化简' };
      }
      if (content.includes('.')) {
        const sug = radicalSuggestion(Number(content));
        return {
          ok: false,
          error: '根号内请用正整数' + (sug ? `，可写成 ${sug}` : '，请改用小数')
        };
      }
      return { ok: false, error: '无法识别根号内的内容，可写成 √2、2√3/2 等' };
    }
    const decRad = s.match(/√(\d+\.\d+)/);
    if (decRad) {
      const sug = radicalSuggestion(Number(decRad[1]));
      return {
        ok: false,
        error: '根号内请用正整数' + (sug ? `，可写成 ${sug}` : '，请改用小数')
      };
    }
    if (/\/0+(?:\.0*)?(?![\d.])/.test(s)) {
      return { ok: false, error: '分母不能为 0' };
    }
    if (/√\d+\*/.test(s)) {
      return { ok: false, error: '系数请写在根号前，例如 2√3' };
    }
    if (/√(?!\d|\()/.test(s)) {
      return { ok: false, error: '根号后需要数字，例如 √2、2√3/2' };
    }
    return {
      ok: false,
      error: '无法识别，支持 √2、2√3/2、√2/2、π/2、1+√2、3/2 等'
    };
  }

  return {
    VERSION,
    gcdInt,
    rationalApprox,
    radicalFromFraction,
    formatRadical,
    exactLengthInfo,
    exactFromValue,
    parseRationalToken,
    parseRadicalToken,
    parsePiToken,
    parseExactTerm,
    parseExactNumber,
    radicalSuggestion,
    checkExactNumber
  };
});
