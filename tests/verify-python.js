/* Python 独立运行诊断：语法检查、运行结果、Matplotlib 与中文字体分开报告 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GeoCore = require(path.join(ROOT, 'js/core/geo-core.js'));
const GeoPython = require(path.join(ROOT, 'js/codegen/python.js'));
const EnvCheck = require(path.join(__dirname, 'env-check.js'));

/* 解释器由 env-check 统一解析：显式 PYTHON → .venv → py 启动器 → PATH → 已安装目录 */
let PYTHON = null;
try {
  PYTHON = EnvCheck.resolve();
} catch (err) {
  console.log('Python 独立运行诊断');
  console.log('环境缺失：' + (err && err.message ? err.message : err));
  console.log('SKIP_CODE: ' + pythonEnvCode(err));
  process.exit(2);
}

function run(args, env) {
  return PYTHON.spawn(args, env ? { env: Object.assign({}, process.env, env) } : undefined);
}

function fail(message, detail) {
  console.log('FAIL ' + message);
  if (detail) console.log(String(detail).trim());
  process.exit(1);
}

function skip(message, code) {
  console.log('SKIP ' + message);
  console.log('SKIP_CODE: ' + (code || 'PY_ENV'));
  process.exit(2);
}

/* 把 env-check 的报错归类成机器可读的缺失原因 */
function pythonEnvCode(err) {
  const status = err && err.status;
  if (status === 'missing-dependency') return 'PY_NO_MATPLOTLIB';
  if (status === 'unsupported-version') return 'PY_TOO_OLD';
  if (status === 'missing-interpreter') return 'PY_NO_INTERPRETER';
  // 无 status 时退回文本启发式（消息里可能混有其它探测项的 matplotlib 字样，故放最后）
  const msg = String((err && err.message) || '');
  if (/缺少 matplotlib|缺少依赖/.test(msg)) return 'PY_NO_MATPLOTLIB';
  if (/版本低于/.test(msg)) return 'PY_TOO_OLD';
  return 'PY_NO_INTERPRETER';
}

function sampleDocument() {
  const state = {
    points: new Map(),
    shapes: [],
    conditions: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: { axes: true, grid: true, coords: true, snap: false, snapInt: false, angleSnap: true },
    view: { cx: 0, cy: 0, scale: 70 },
    seq: 1,
    condSeq: 1
  };
  const addPoint = (name, extra) => state.points.set(name, Object.assign({
    name, type: 'fixed', color: '#111111'
  }, extra));
  addPoint('A', { x: -4, y: -2 });
  addPoint('B', { x: 4, y: -2 });
  addPoint('C', { x: 0, y: 4 });
  addPoint('O', { x: 0, y: 0 });
  state.shapes.push({ id: 's1', type: 'polygon', pts: ['A', 'B', 'C'], color: '#111111' });
  state.shapes.push({ id: 's2', type: 'segment', a: 'A', b: 'B', color: '#1565c0' });
  state.shapes.push({ id: 's3', type: 'circle', center: 'O', r: 3, exactR: '3', color: '#2e7d32' });
  // 覆盖直线 / 射线分支：这两类图形在生成的 Python 里走不同的绘制代码
  state.shapes.push({ id: 's4', type: 'line', a: 'A', b: 'C', color: '#6a1b9a' });
  state.shapes.push({ id: 's5', type: 'ray', a: 'B', b: 'C', color: '#ef6c00' });
  state.conditions.push({
    id: 'c1', kind: 'length', a: 'A', b: 'B', value: 8,
    exact: '8', points: []
  });
  state.points.set('M', { name: 'M', type: 'mid', a: 'A', b: 'B', color: '#111111' });
  state.points.set('D', { name: 'D', type: 'foot', from: 'C', a: 'A', b: 'B', color: '#111111' });
  return GeoCore.toDocument(state, { name: 'Python 运行诊断' });
}

console.log('Python 独立运行诊断');
console.log('解释器：' + (PYTHON.args.length ? PYTHON.exe + ' ' + PYTHON.args.join(' ') : PYTHON.exe));
console.log('来源：' + PYTHON.source);
if (PYTHON.args.length) console.log('实际可执行文件：' + (PYTHON.executable || PYTHON.exe));

const version = run(['--version']);
if (version.error && version.error.code === 'ENOENT') {
  skip('所选 Python 解释器已不可执行（' + PYTHON.exe + '），请重新设置 PYTHON 环境变量。', 'PY_NOT_EXECUTABLE');
}
console.log('版本：' + String(version.stdout || version.stderr || '').trim());

const matplotlibProbe = run(['-c', 'import matplotlib; print(matplotlib.__version__)']);
if (matplotlibProbe.status !== 0) {
  if (/No module named 'matplotlib'/.test(matplotlibProbe.stderr || '')) {
    skip('所选解释器缺少 matplotlib。安装：pip install -r requirements.txt，或用 PYTHON 指向已具备依赖的解释器。', 'PY_NO_MATPLOTLIB');
  }
  fail('Matplotlib 环境检查失败', matplotlibProbe.stderr);
}
console.log('Matplotlib：' + String(matplotlibProbe.stdout || '').trim());

const fontProbe = run(['-c',
  'import json; from matplotlib import font_manager; ' +
  'names = sorted({f.name for f in font_manager.fontManager.ttflist}); ' +
  'print(json.dumps([n for n in names if any(k in n for k in ["YaHei","SimHei","CJK","WenQuanYi","Arial Unicode","PingFang"])]))'
]);
const fonts = (() => {
  try {
    return JSON.parse(String(fontProbe.stdout || '[]'));
  } catch (err) {
    return [];
  }
})();
console.log('中文字体：' + (fonts.length ? fonts.join('、') : '未发现，将回退 DejaVu Sans'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl2geometry-pycheck-'));
const file = path.join(dir, 'geometry.py');
const code = GeoPython.generate(sampleDocument(), {});
fs.writeFileSync(file, code, 'utf8');

const compile = run(['-m', 'py_compile', file]);
if (compile.status !== 0) {
  fail('Python 语法检查失败', compile.stderr || compile.stdout);
}
console.log('语法检查：PASS');

const execute = run([file], {
  MPLBACKEND: 'Agg',
  PYTHONIOENCODING: 'utf-8',
  MPLCONFIGDIR: path.join(dir, 'mplconfig')
});

/* 把失败原因按「生成代码 / 第三方库 / 运行环境」归类，避免混为一谈 */
function classifyPythonFailure(stderr) {
  const text = String(stderr || '');
  if (/SyntaxError|IndentationError|TabError/.test(text)) return '生成代码语法错误';
  if (/ModuleNotFoundError|ImportError: No module named/.test(text)) return '运行环境缺少依赖';
  if (/Element ordering requires an owning element collection/.test(text)) {
    return '第三方库内部错误（Matplotlib 版本相关，不是生成代码语法问题）';
  }
  if (/findfont:|Glyph \d+ .* missing from current font/.test(text)) return '中文字体缺失';
  if (/ValueError|TypeError|AttributeError|KeyError/.test(text)) {
    return '生成代码与第三方库 API 不兼容（需按 Matplotlib 版本适配）';
  }
  return '未归类的运行错误（需人工排查）';
}

console.log('运行后端：Agg（无界面，仅生成图像）');

if (execute.status !== 0) {
  if (/ModuleNotFoundError: No module named 'matplotlib'/.test(execute.stderr || '')) {
    skip('所选解释器无法导入 matplotlib，无法执行绘图。安装：pip install -r requirements.txt。', 'PY_NO_MATPLOTLIB');
  }
  console.log('错误归类：' + classifyPythonFailure(execute.stderr || execute.stdout));
  fail('Python 独立运行失败', execute.stderr || execute.stdout);
}

const stderr = String(execute.stderr || '');
const fontWarnings = (stderr.match(/Glyph \d+ .* missing from current font|findfont: Font family .* not found/gi) || []);
console.log('独立运行：PASS');
if (fontWarnings.length) {
  console.log('字体警告：' + fontWarnings.length + ' 条（不影响退出码）');
  console.log(stderr.trim());
} else {
  console.log('stderr：' + (stderr.trim() || '(empty)'));
}

try {
  fs.rmSync(dir, { recursive: true, force: true });
} catch (err) {
  /* 临时目录清理失败不影响结果 */
}

process.exit(0);
