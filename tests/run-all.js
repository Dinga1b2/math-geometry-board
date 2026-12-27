/* 运行完整测试链：Python 环境 → 单元测试 → Python 独立运行 → DSL 集成 → 浏览器 E2E
 *
 * 汇总口径：
 * - 退出码 0 = 全部执行且通过；1 = 有失败；2 = 有测试因环境缺失未执行（或环境检查未通过）。
 * - 未执行的阶段不会被计为通过，并且会逐条列出「缺什么 + 怎么修」。
 * - 子进程通过 SKIP_CODE 标记给出机器可读的缺失原因（如 NO_PLAYWRIGHT / NO_EDGE / PY_NO_INTERPRETER），
 *   没有该标记时退回到解析 SKIP 文本，仍无法识别则报 UNKNOWN 并保留原始输出。
 */
const path = require('path');
const { spawnSync } = require('child_process');

const TEST_DIR = __dirname;

/* 缺失原因 → 人类可读描述与修复方式 */
const REASONS = {
  NO_PLAYWRIGHT: {
    item: '开发依赖 playwright-core 未安装',
    fix: '在项目根目录执行 npm ci（受 .npmrc 的 engines 约束，需要 Node >= 20）'
  },
  NO_EDGE: {
    item: '未找到可用的 Microsoft Edge',
    fix: '安装 Microsoft Edge；或设置环境变量 EDGE_PATH 指向 msedge.exe（设置后只认该路径）'
  },
  PY_NO_INTERPRETER: {
    item: '未找到可用的 Python 解释器（需要 >= 3.9）',
    fix: '安装 Python 3.9+；或设置环境变量 PYTHON 指向已安装的解释器'
  },
  PY_NO_MATPLOTLIB: {
    item: 'Python 解释器缺少 matplotlib',
    fix: '执行 pip install -r requirements.txt，或把 PYTHON 指向已具备 matplotlib 的解释器'
  },
  PY_TOO_OLD: {
    item: 'Python 版本低于 3.9',
    fix: '升级 Python，或设置 PYTHON 指向 3.9+ 的解释器'
  },
  PY_NOT_EXECUTABLE: {
    item: 'PYTHON 指向的解释器无法执行',
    fix: '检查环境变量 PYTHON 是否指向真实存在且可运行的 python 可执行文件'
  },
  PY_ENV: {
    item: 'Python 测试环境未就绪',
    fix: '执行 pip install -r requirements.txt，或设置 PYTHON 指向已具备依赖的解释器'
  },
  UNKNOWN: {
    item: '测试进程以退出码 2 结束，但未给出可识别的缺失原因',
    fix: '查看该阶段输出中的 SKIP 行；若为新增的跳过分支，请补上 SKIP_CODE 标记'
  }
};

function classify(text) {
  const codeMatch = text.match(/^SKIP_CODE:\s*([A-Z0-9_]+)\s*$/m);
  if (codeMatch && REASONS[codeMatch[1]]) return codeMatch[1];
  const skipLine = (text.match(/^SKIP\s+.*$/m) || [''])[0];
  if (/playwright-core/.test(skipLine)) return 'NO_PLAYWRIGHT';
  if (/Microsoft Edge/i.test(skipLine)) return 'NO_EDGE';
  if (/matplotlib/i.test(skipLine)) return 'PY_NO_MATPLOTLIB';
  if (/Python|解释器/.test(skipLine)) return 'PY_NO_INTERPRETER';
  return 'UNKNOWN';
}

function run(name, file) {
  console.log(`\n===== ${name} =====`);
  const result = spawnSync(process.execPath, [path.join(TEST_DIR, file)], {
    cwd: path.resolve(TEST_DIR, '..'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) {
    console.error('无法启动子进程：' + result.error.message);
    return { status: 'fail', code: null };
  }
  const text = (result.stdout || '') + '\n' + (result.stderr || '');
  if (result.status === 0) return { status: 'pass', code: null };
  if (result.status === 2) return { status: 'missing', code: classify(text) };
  return { status: 'fail', code: null };
}

const stages = [
  ['环境检查', 'env-check.js', 'env'],
  ['单元测试', 'run-unit.js', 'unit'],
  ['Python 独立运行', 'verify-python.js', 'python'],
  ['DSL 集成', 'dsl-integration.test.js', 'dsl'],
  ['浏览器 E2E', 'e2e.test.js', 'e2e'],
  ['函数面板 E2E', 'functions-e2e.js', 'functions']
];

const results = {};
const details = {};
for (const [label, file, key] of stages) {
  const r = run(label, file);
  results[key] = r.status;
  if (r.status === 'missing') details[key] = { label, code: r.code };
}

const line = (label, key) => {
  const status = results[key];
  if (status === 'missing') {
    const reason = REASONS[details[key].code] || REASONS.UNKNOWN;
    return `${label}：missing（${reason.item}）— 修复：${reason.fix}`;
  }
  if (status === 'fail') {
    const causedByEnv = key === 'unit' && results.env === 'missing';
    return `${label}：fail${causedByEnv ? '（受 Python 测试环境未就绪影响，见环境检查）' : ''}`;
  }
  return `${label}：pass`;
};

console.log('\n===== 完整测试汇总 =====');
console.log(line('环境检查', 'env'));
console.log(line('单元测试', 'unit'));
console.log(line('Python 独立运行', 'python'));
console.log(line('DSL 集成', 'dsl'));
console.log(line('浏览器 E2E', 'e2e'));
console.log(line('函数面板 E2E', 'functions'));

const values = Object.values(results);
const missingKeys = Object.keys(details);

if (missingKeys.length) {
  console.log('\n未执行的测试与修复方式（不计为通过）：');
  for (const key of missingKeys) {
    const { label, code } = details[key];
    const reason = REASONS[code] || REASONS.UNKNOWN;
    console.log(`- ${label}：${reason.item}`);
    console.log(`  修复：${reason.fix}`);
  }
}

if (values.includes('fail')) {
  console.log('\n存在失败测试。');
  if (results.env === 'missing' && results.unit === 'fail') {
    console.log('（单元测试失败与 Python 测试环境未就绪相关，修复环境后重试）');
  }
  process.exit(1);
}
if (results.env !== 'pass') {
  console.log('\nPython 测试环境未就绪，相关用例未执行。');
  process.exit(2);
}
if (missingKeys.length) {
  console.log('\n存在未执行的测试（环境缺失），按要求不计为通过。');
  process.exit(2);
}
console.log('\n全部测试通过。');
process.exit(0);
