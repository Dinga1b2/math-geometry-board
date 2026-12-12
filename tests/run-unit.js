/* 运行全部单元测试套件（不含浏览器 E2E 与 DSL 集成） */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TEST_DIR = __dirname;
const EXCLUDED = new Set(['e2e.test.js', 'dsl-integration.test.js']);
const suites = fs.readdirSync(TEST_DIR)
  .filter((name) => name.endsWith('.test.js') && !EXCLUDED.has(name))
  .sort();

let passed = 0;
let failed = 0;
const failures = [];

for (const suite of suites) {
  const file = path.join(TEST_DIR, suite);
  const result = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (result.status === 0) passed++;
  else {
    failed++;
    failures.push(suite);
  }
}

console.log('\n===== 单元测试汇总 =====');
console.log(`套件通过：${passed}，失败：${failed}`);
if (failures.length) console.log('失败套件：' + failures.join('、'));
process.exit(failed ? 1 : 0);
