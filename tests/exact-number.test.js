/* 精确数模块测试：分数、根号、π、和式与精确边长 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoExact = require(path.resolve(__dirname, '../js/app/exact-number.js'));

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

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}

function close(a, b, eps) {
  return Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);
}

test('分数与小数解析', () => {
  const frac = GeoExact.parseExactNumber('3/2');
  assert(frac && close(frac.value, 1.5) && frac.exact === '3/2', JSON.stringify(frac));
  const neg = GeoExact.parseExactNumber('-3/2');
  assert(neg && close(neg.value, -1.5) && neg.exact === '-3/2', JSON.stringify(neg));
});

test('根号解析与化简', () => {
  const simple = GeoExact.parseExactNumber('√8');
  assert(simple && simple.exact === '2√2' && close(simple.value, Math.sqrt(8)), JSON.stringify(simple));
  const coef = GeoExact.parseExactNumber('2√3/2');
  assert(coef && coef.exact === '√3' && close(coef.value, Math.sqrt(3)), JSON.stringify(coef));
  const half = GeoExact.parseExactNumber('√2/2');
  assert(half && half.exact === '√2/2' && close(half.value, Math.SQRT1_2), JSON.stringify(half));
});

test('π 与和式解析', () => {
  const pi = GeoExact.parseExactNumber('π/2');
  assert(pi && pi.exact === 'π/2' && close(pi.value, Math.PI / 2), JSON.stringify(pi));
  const sum = GeoExact.parseExactNumber('1+√2');
  assert(sum && sum.exact === '1+√2' && close(sum.value, 1 + Math.SQRT2), JSON.stringify(sum));
});

test('精确数合法性检查与错误提示', () => {
  const ok = GeoExact.checkExactNumber('2√3/2');
  assert(ok.ok && close(ok.value, Math.sqrt(3)), JSON.stringify(ok));
  const bad = GeoExact.checkExactNumber('√(1/2)');
  assert(!bad.ok && /根号内暂不支持分数/.test(bad.error), JSON.stringify(bad));
  const empty = GeoExact.checkExactNumber('');
  assert(!empty.ok, JSON.stringify(empty));
});

test('精确边长与反推', () => {
  const info = GeoExact.exactLengthInfo({ x: 0, y: 0 }, { x: 1, y: 1 }, GeoCore);
  assert(info.exact === '√2' && info.irrational, JSON.stringify(info));
  const vertical = GeoExact.exactLengthInfo({ x: 0, y: 0 }, { x: 0, y: 3 }, GeoCore);
  assert(vertical.exact === '3' && !vertical.irrational, JSON.stringify(vertical));
  assert(GeoExact.exactFromValue(Math.SQRT2) === '√2', GeoExact.exactFromValue(Math.SQRT2));
  assert(GeoExact.exactFromValue(2.5) === '5/2', GeoExact.exactFromValue(2.5));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
