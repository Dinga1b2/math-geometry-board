/* 存储模块测试：自动保存、读取、清理与文件名处理 */
const path = require('path');
const GeoStorage = require(path.resolve(__dirname, '../js/storage/storage.js'));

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

function mockStorage(store) {
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
}

test('文件名清理', () => {
  assert(GeoStorage.safeFilename('三角形/中线:测试') === '三角形_中线_测试',
    GeoStorage.safeFilename('三角形/中线:测试'));
  assert(GeoStorage.safeFilename('') === 'geometry');
  assert(GeoStorage.safeFilename('a\\b*c?d"e<f>g|h') === 'a_b_c_d_e_f_g_h',
    GeoStorage.safeFilename('a\\b*c?d"e<f>g|h'));
});

test('自动保存写入、读取与清理', () => {
  const store = new Map();
  mockStorage(store);
  const autosave = GeoStorage.createAutosave({
    key: 'test.autosave',
    delay: 10,
    build: () => ({ format: 'test', value: 42 })
  });
  assert(autosave.saveNow(), 'saveNow 应成功');
  const data = autosave.read();
  assert(data && data.value === 42 && data.format === 'test', JSON.stringify(data));
  autosave.clear();
  assert(autosave.read() === null, '清理后应读取为空');
});

test('没有可保存内容时返回 false', () => {
  const store = new Map();
  mockStorage(store);
  const autosave = GeoStorage.createAutosave({
    key: 'test.empty',
    build: () => null
  });
  assert(!autosave.saveNow());
});

test('存储异常通过 onError 报告', () => {
  let errors = 0;
  global.localStorage = {
    getItem() { throw new Error('read fail'); },
    setItem() { throw new Error('write fail'); },
    removeItem() { throw new Error('clear fail'); }
  };
  const autosave = GeoStorage.createAutosave({
    key: 'test.fail',
    onError: () => { errors++; }
  });
  assert(autosave.read() === null);
  assert(!autosave.write({ value: 1 }));
  assert(!autosave.clear());
  assert(errors === 3, String(errors));
});

test('Node 环境下载安全返回 false', () => {
  assert(GeoStorage.downloadText('a.txt', 'hello') === false);
});

test('自动保存 flush 仅在有挂起修改时立即落盘', () => {
  const store = new Map();
  mockStorage(store);
  let builds = 0;
  const autosave = GeoStorage.createAutosave({
    key: 'test.flush',
    delay: 1000,
    build: () => ({ value: ++builds })
  });
  assert(autosave.flush() === false, '无挂起修改时 flush 不应写入');
  assert(autosave.read() === null);
  autosave.schedule();
  assert(autosave.flush() === true, '有挂起修改时 flush 应立即写入');
  const data = autosave.read();
  assert(data && data.value === 1, JSON.stringify(data));
  assert(autosave.flush() === false, 'flush 后不应重复写入');
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
