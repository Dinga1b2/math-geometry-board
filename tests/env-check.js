/* Python 测试环境解析与检查：统一解释器选择，避免依赖不稳定的 PATH
 *
 * 设计要点：
 * 1. 显式优先：设置 PYTHON 环境变量时，只使用该解释器；不可用即报错，绝不静默回退。
 * 2. 确定性搜索：PYTHON → 项目内 .venv → py 启动器 → PATH 上的 python → 已知安装目录。
 * 3. 就绪判定：Python >= 3.9 且能真实 import matplotlib，二者缺一不算就绪。
 * 4. 只报告，不伪造：环境缺失以退出码 2 单独上报，不折算成通过。
 *
 * 用法：
 *   node tests/env-check.js          # 打印检查表，退出码 0=就绪 / 1=异常 / 2=缺失
 *   const { resolve } = require('./env-check.js')
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MIN_VERSION = { major: 3, minor: 9 };
const REQUIREMENT_HINT = 'pip install -r requirements.txt';
const PYTHON_HINT = 'set PYTHON=D:\\path\\to\\python.exe';

const PROBE_CODE = [
  'import sys, json',
  'info = {',
  "    'version': sys.version.split()[0],",
  "    'major': sys.version_info[0],",
  "    'minor': sys.version_info[1],",
  "    'executable': sys.executable,",
  "    'matplotlib': None,",
  "    'fonts': [],",
  "    'error': None,",
  '}',
  'try:',
  '    import matplotlib',
  "    info['matplotlib'] = getattr(matplotlib, '__version__', 'unknown')",
  '    from matplotlib import font_manager',
  "    names = set(f.name for f in font_manager.fontManager.ttflist)",
  "    info['fonts'] = sorted(n for n in names if any(k in n for k in ('YaHei', 'SimHei', 'CJK', 'WenQuanYi', 'Arial Unicode', 'PingFang')))",
  'except Exception as exc:',
  "    info['error'] = '%s: %s' % (type(exc).__name__, exc)",
  'print(json.dumps(info))'
].join('\n');

let cache = null;

function probeEnv() {
  return Object.assign({}, process.env, {
    MPLBACKEND: 'Agg',
    PYTHONIOENCODING: 'utf-8',
    MPLCONFIGDIR: path.join(os.tmpdir(), 'nl2geometry-mplconfig')
  });
}

function candidateList() {
  const list = [];
  const seen = new Set();
  const push = (exe, args, source) => {
    if (!exe) return;
    const key = (exe + ' ' + (args || []).join(' ')).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ exe, args: args || [], source });
  };

  if (process.env.PYTHON) push(process.env.PYTHON, [], 'PYTHON 环境变量');

  const venvWin = path.join(ROOT, '.venv', 'Scripts', 'python.exe');
  const venvPosix = path.join(ROOT, '.venv', 'bin', 'python');
  if (fs.existsSync(venvWin)) push(venvWin, [], '项目内 .venv');
  else if (fs.existsSync(venvPosix)) push(venvPosix, [], '项目内 .venv');

  if (process.platform === 'win32') push('py', ['-3'], 'py 启动器');
  push('python', [], 'PATH 上的 python');

  if (process.platform === 'win32') {
    const bases = [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python'),
      process.env.ProgramFiles || '',
      process.env['ProgramFiles(x86)'] || ''
    ].filter(Boolean);
    for (const base of bases) {
      let entries = [];
      try {
        entries = fs.readdirSync(base, { withFileTypes: true });
      } catch (err) {
        continue;
      }
      const dirs = entries
        .filter((d) => d.isDirectory() && /^Python3\d+$/i.test(d.name))
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const dir of dirs) {
        const exe = path.join(base, dir, 'python.exe');
        if (fs.existsSync(exe)) push(exe, [], '已安装 Python（' + dir + '）');
      }
    }
  }

  return list;
}

function probe(candidate) {
  const result = spawnSync(candidate.exe, candidate.args.concat(['-c', PROBE_CODE]), {
    encoding: 'utf8',
    env: probeEnv(),
    timeout: 30000
  });

  const base = {
    exe: candidate.exe,
    args: candidate.args,
    source: candidate.source,
    display: candidate.args.length ? candidate.exe + ' ' + candidate.args.join(' ') : candidate.exe,
    version: null,
    executable: null,
    matplotlib: null,
    fonts: [],
    error: null,
    status: 'missing-interpreter',
    reason: ''
  };

  if (result.error) {
    base.reason = result.error.code === 'ENOENT'
      ? '找不到该解释器'
      : String(result.error.message || result.error);
    return base;
  }

  let info = null;
  try {
    info = JSON.parse(String(result.stdout || '').trim().split(/\r?\n/).pop() || 'null');
  } catch (err) {
    info = null;
  }

  if (!info) {
    base.status = 'broken';
    base.reason = '无法解析解释器输出：' + String(result.stderr || result.stdout || '').trim().split(/\r?\n/)[0];
    return base;
  }

  base.version = info.version;
  base.executable = info.executable || candidate.exe;
  base.matplotlib = info.matplotlib;
  base.fonts = Array.isArray(info.fonts) ? info.fonts : [];
  base.error = info.error;

  const tooOld = info.major < MIN_VERSION.major ||
    (info.major === MIN_VERSION.major && info.minor < MIN_VERSION.minor);

  if (tooOld) {
    base.status = 'unsupported-version';
    base.reason = '版本 ' + info.version + ' 低于要求的 Python ' + MIN_VERSION.major + '.' + MIN_VERSION.minor;
  } else if (!info.matplotlib) {
    base.status = 'missing-matplotlib';
    base.reason = info.error || '未安装 matplotlib';
  } else {
    base.status = 'ready';
    base.reason = '可用';
  }
  return base;
}

function collect() {
  if (cache) return cache;
  const candidates = candidateList();
  const probed = candidates.map(probe);

  // 显式指定的解释器具有权威性：即使不可用也不回退到其他解释器。
  const explicit = process.env.PYTHON ? probed[0] : null;
  const chosen = explicit || probed.find((item) => item.status === 'ready') || null;

  let status = 'ready';
  if (!chosen) {
    status = probed.some((item) => item.status === 'missing-matplotlib' || item.status === 'unsupported-version')
      ? 'missing-dependency'
      : 'missing-interpreter';
  } else if (chosen.status !== 'ready') {
    status = chosen.status === 'missing-matplotlib' ? 'missing-dependency'
      : chosen.status === 'unsupported-version' ? 'unsupported-version'
        : 'missing-interpreter';
  }

  cache = { status, chosen, probed, explicit: !!process.env.PYTHON, root: ROOT };
  return cache;
}

/* 返回可直接用于 spawnSync 的解释器信息；环境不就绪时抛错，调用方不得静默跳过 */
function resolve() {
  const info = collect();
  if (info.status !== 'ready') {
    const err = new Error(buildFailureMessage(info));
    err.status = info.status;
    throw err;
  }
  return {
    exe: info.chosen.exe,
    args: info.chosen.args,
    source: info.chosen.source,
    executable: info.chosen.executable,
    version: info.chosen.version,
    matplotlib: info.chosen.matplotlib,
    fonts: info.chosen.fonts,
    spawn(args, options) {
      return spawnSync(info.chosen.exe, info.chosen.args.concat(args), Object.assign({
        encoding: 'utf8',
        env: probeEnv()
      }, options || {}));
    }
  };
}

function buildFailureMessage(info) {
  const lines = [];
  if (info.status === 'missing-interpreter') {
    lines.push('未找到可执行的 Python 解释器。');
  } else if (info.status === 'missing-dependency') {
    lines.push('Python 解释器可用，但缺少 matplotlib（或未达成版本要求）。');
  } else if (info.status === 'unsupported-version') {
    lines.push('Python 版本低于 ' + MIN_VERSION.major + '.' + MIN_VERSION.minor + '。');
  }
  if (info.explicit) {
    lines.push('已设置 PYTHON 环境变量，按要求只使用该解释器，不回退到其他解释器。');
  }
  for (const item of info.probed) {
    lines.push('  [' + item.status + '] ' + item.display + ' — ' + item.reason);
  }
  lines.push('修复方式：');
  lines.push('  1) 安装依赖：' + REQUIREMENT_HINT);
  lines.push('  2) 或指定已具备依赖的解释器：' + PYTHON_HINT);
  return lines.join('\n');
}

const ENV_SKIP_CODES = {
  'missing-interpreter': 'PY_NO_INTERPRETER',
  'missing-dependency': 'PY_NO_MATPLOTLIB',
  'unsupported-version': 'PY_TOO_OLD'
};

function describeStatus(status) {
  return {
    ready: '就绪',
    'missing-dependency': '缺少依赖',
    'missing-interpreter': '找不到解释器',
    'unsupported-version': '版本过低'
  }[status] || status;
}

function printReport() {
  const info = collect();
  console.log('Python 测试环境检查');
  console.log('要求：Python >= ' + MIN_VERSION.major + '.' + MIN_VERSION.minor + '，matplotlib（见 requirements.txt）');
  console.log('项目根目录：' + info.root);
  console.log('已探测的解释器：');
  for (const item of info.probed) {
    const detail = [
      item.version ? 'Python ' + item.version : null,
      item.matplotlib ? 'matplotlib ' + item.matplotlib : null,
      item.fonts && item.fonts.length ? '中文字体 ' + item.fonts.length + ' 个' : '无中文字体'
    ].filter(Boolean).join('，');
    console.log('  [' + item.status + '] ' + item.display + '（' + item.source + '）');
    console.log('      ' + detail + (item.reason && item.status !== 'ready' ? ' — ' + item.reason : ''));
  }
  if (info.chosen && info.chosen.status === 'ready') {
    console.log('');
    console.log('选用解释器：' + info.chosen.executable);
    if (info.chosen.args && info.chosen.args.length) {
      console.log('启动命令：' + info.chosen.exe + ' ' + info.chosen.args.join(' '));
    }
    console.log('来源：' + info.chosen.source + (info.explicit ? '（显式指定）' : ''));
    console.log('版本：Python ' + info.chosen.version + ' / matplotlib ' + info.chosen.matplotlib);
    console.log('中文字体：' + (info.chosen.fonts.length ? info.chosen.fonts.join('、') : '未发现，将回退 DejaVu Sans'));
    console.log('');
    console.log('结论：环境就绪');
    return 0;
  }
  console.log('');
  console.log('结论：' + describeStatus(info.status));
  console.log(buildFailureMessage(info));
  console.log('SKIP_CODE: ' + ENV_SKIP_CODES[info.status]);
  return 2;
}

module.exports = { resolve, collect, printReport, MIN_VERSION, REQUIREMENT_HINT, PYTHON_HINT };

if (require.main === module) {
  try {
    process.exit(printReport());
  } catch (err) {
    console.log('FAIL Python 环境检查异常：' + (err && err.message ? err.message : err));
    process.exit(1);
  }
}
