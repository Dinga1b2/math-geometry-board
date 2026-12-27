/* 生成发布包：不依赖第三方库，写入标准 zip（正斜杠路径、UTF-8 文件名标记）
 *
 * 为什么不用 Compress-Archive：Windows PowerShell 5.1 写出的条目路径使用反斜杠，
 * 解压时被 unzip / 7-Zip / macOS 判定为异常（Windows 资源管理器能读，属于容错）。
 * 这里按 ZIP 规范用正斜杠写入，保证任意解压工具都能正确还原目录结构。
 *
 * 用法：node tools/package-release.js [--allow-dirty]
 * 默认要求工作树干净：发布包必须由已提交的源码生成，避免「包与源码不一致」。
 * --allow-dirty 仅供本地临时验证，正式发布不得使用。
 *
 * 可复现约定（同一份源码 → 同一个 ZIP → 同一个 SHA-256）：
 * - 条目顺序按码位序（不用 localeCompare，避免 ICU 排序差异）；
 * - 条目时间统一取 SOURCE_DATE_EPOCH（UTC），未设置时用固定 1980-01-01T00:00:00Z；
 * - DOS 时间一律按 UTC 计算，与本地时区无关；
 * - 压缩参数（level/memLevel/strategy/windowBits）显式固定；
 * - 不写入额外字段、注释、扩展时间戳，属性位恒定。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const OUT_DIR = path.join(ROOT, 'release');
const OUT_FILE = path.join(OUT_DIR, 'nl2geometry-' + 'v' + VERSION + '.zip');
const EXCLUDE_DIRS = new Set([
  'node_modules', '.git', 'release', '.venv', 'venv', '__pycache__',
  '.tmp', 'coverage', '.mplconfig', '.cache', '.idea', '.vscode', '__MACOSX'
]);
const EXCLUDE_FILES = new Set(['Thumbs.db', '.DS_Store']);
/* 临时/调试产物扩展名：不入发布包（使用 --allow-dirty 本地验证时也保持包内容干净） */
const EXCLUDE_FILE_PATTERNS = [/\.log$/i, /\.pyc$/i, /\.tmp$/i, /\.swp$/i, /\.swo$/i, /\.zip$/i, /^~\$/];

function isExcludedFileName(name) {
  if (EXCLUDE_FILES.has(name)) return true;
  return EXCLUDE_FILE_PATTERNS.some((re) => re.test(name));
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/* ZIP 日期时间的可表示范围：1980-01-01 00:00:00 ~ 2107-12-31 23:59:58（DOS 时间，2 秒精度） */
const DOS_MIN_EPOCH = Date.UTC(1980, 0, 1, 0, 0, 0) / 1000;
const DOS_MAX_EPOCH = Date.UTC(2107, 11, 31, 23, 59, 58) / 1000;
const REPRODUCIBLE_DEFAULT_EPOCH = DOS_MIN_EPOCH;

/* 解析构建时间：SOURCE_DATE_EPOCH（秒，UTC）优先，非法或缺省时退回固定值 */
function resolveSourceEpoch() {
  const raw = process.env.SOURCE_DATE_EPOCH;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) {
      return { epoch: Math.floor(n), from: 'SOURCE_DATE_EPOCH' };
    }
    console.warn('警告：SOURCE_DATE_EPOCH=' + raw + ' 无法解析，改用固定默认时间。');
  }
  return { epoch: REPRODUCIBLE_DEFAULT_EPOCH, from: '固定默认值' };
}

/* 把 epoch 秒转成 DOS 时间/日期字段：全部使用 UTC，与本地时区无关 */
function dosTimeFromEpoch(epochSeconds) {
  const clamped = Math.min(DOS_MAX_EPOCH, Math.max(DOS_MIN_EPOCH, epochSeconds));
  const d = new Date(clamped * 1000);
  const time = ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | ((d.getUTCSeconds() >> 1) & 31);
  const day = (((d.getUTCFullYear() - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31);
  return { time, day };
}

/* 码位序比较：与 locale/ICU 无关，跨平台、跨 Node 构建一致 */
function codepointCompare(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function collect() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => codepointCompare(a.name, b.name))) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (!isExcludedFileName(entry.name)) {
        files.push({ full, rel });
      }
    }
  };
  walk(ROOT);
  return files;
}

/* 发布前守卫：工作树必须干净（仅看 git 可见的改动，忽略 release/ 等忽略项）
 * 返回 true 表示可以继续打包。非 git 目录（例如用户解压后的副本）跳过检查并提示。 */
function assertCleanTree(allowDirty) {
  const res = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  if (res.error || res.status !== 0) {
    console.log('提示：当前目录不是 git 工作树，跳过「工作树干净」检查。');
    return true;
  }
  const dirty = String(res.stdout || '').trim();
  if (!dirty) return true;
  if (allowDirty) {
    console.log('警告：工作树不干净，按 --allow-dirty 继续打包（不得用于正式发布）。');
    return true;
  }
  const lines = dirty.split(/\r?\n/);
  console.error('打包中止：工作树不干净，发布包必须由已提交的源码生成。');
  lines.slice(0, 10).forEach((line) => console.error('  ' + line));
  if (lines.length > 10) console.error('  …共 ' + lines.length + ' 项');
  console.error('处理：先提交或还原这些改动；确需临时打包可加 --allow-dirty。');
  return false;
}

/* 压缩参数显式固定：默认值与常量保持一致，写出可复现字节 */
const DEFLATE_OPTIONS = {
  level: 9,
  memLevel: 8,
  strategy: zlib.constants.Z_DEFAULT_STRATEGY,
  windowBits: 15
};

function build() {
  const files = collect();
  const source = resolveSourceEpoch();
  const entryTime = dosTimeFromEpoch(source.epoch);
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const data = fs.readFileSync(file.full);
    const deflated = zlib.deflateRawSync(data, DEFLATE_OPTIONS);
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const nameBytes = Buffer.from('nl2geometry-v' + VERSION + '/' + file.rel, 'utf8');
    const flags = /[^\x00-\x7f]/.test(nameBytes.toString('utf8')) ? 0x0800 : 0;
    const { time, day } = entryTime;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBytes, payload);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(flags, 8);
    dir.writeUInt16LE(useDeflate ? 8 : 0, 10);
    dir.writeUInt16LE(time, 12);
    dir.writeUInt16LE(day, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(payload.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBytes.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);

    central.push(dir, nameBytes);
    offset += local.length + nameBytes.length + payload.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, Buffer.concat(chunks.concat([centralBuf, end])));

  const zipBuf = fs.readFileSync(OUT_FILE);
  const sha = crypto.createHash('sha256').update(zipBuf).digest('hex');
  fs.writeFileSync(path.join(OUT_DIR, 'nl2geometry-v' + VERSION + '.sha256.txt'),
    sha + '  nl2geometry-v' + VERSION + '.zip\n', 'utf8');

  console.log('发布包：' + OUT_FILE);
  console.log('文件数：' + files.length);
  console.log('大小：' + zipBuf.length + ' 字节');
  console.log('SHA-256：' + sha);
  console.log('条目时间：' + new Date(Math.min(DOS_MAX_EPOCH, Math.max(DOS_MIN_EPOCH, source.epoch)) * 1000).toISOString() +
    '（' + source.from + '，UTC）');
  return { file: OUT_FILE, count: files.length, size: zipBuf.length, sha, epoch: source.epoch };
}

module.exports = { build, collect, assertCleanTree, VERSION, OUT_DIR, OUT_FILE };

if (require.main === module) {
  const allowDirty = process.argv.includes('--allow-dirty');
  if (!assertCleanTree(allowDirty)) process.exit(1);
  build();
}
