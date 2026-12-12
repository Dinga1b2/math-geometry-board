/* 运行完整测试链：Python 环境 → 单元测试 → Python 独立运行 → DSL 集成 → 浏览器 E2E */
const path = require('path');
const { spawnSync } = require('child_process');

const TEST_DIR = __dirname;

function run(name, file) {
  console.log(`\n===== ${name} =====`);
  const result = spawnSync(process.execPath, [path.join(TEST_DIR, file)], {
    cwd: path.resolve(TEST_DIR, '..'),
    stdio: 'inherit'
  });
  if (result.status === 0) return 'pass';
  if (result.status === 2) return 'missing';
  return 'fail';
}

const results = {
  env: run('Python 测试环境', 'env-check.js'),
  unit: run('单元测试', 'run-unit.js'),
  python: run('Python 独立运行', 'verify-python.js'),
  dsl: run('DSL 集成测试', 'dsl-integration.test.js'),
  e2e: run('浏览器 E2E', 'e2e.test.js')
};

const text = {
  pass: 'pass',
  fail: 'fail',
  missing: 'missing（环境缺失，不计为通过）'
};

console.log('\n===== 完整测试汇总 =====');
console.log(`环境检查：${text[results.env] || results.env}`);
console.log(`单元测试：${text[results.unit] || results.unit}`);
console.log(`Python 独立运行：${text[results.python] || results.python}`);
console.log(`DSL 集成：${text[results.dsl] || results.dsl}`);
console.log(`浏览器 E2E：${text[results.e2e] || results.e2e}`);

const values = Object.values(results);
if (values.includes('fail')) {
  console.log('存在失败测试。');
  process.exit(1);
}
if (results.env !== 'pass') {
  console.log('Python 测试环境缺失，相关用例未执行。');
  console.log('修复：pip install -r requirements.txt，或设置 PYTHON 指向已具备 matplotlib 的解释器。');
  process.exit(2);
}
if (values.includes('missing')) {
  console.log('存在未执行的测试（环境缺失），按要求不计为通过。');
  process.exit(2);
}
console.log('全部测试通过。');
process.exit(0);
