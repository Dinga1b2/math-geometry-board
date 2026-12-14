/* 生成发布包：不依赖第三方库，写入标准 zip（正斜杠路径、UTF-8 文件名标记）
 *
 * 为什么不用 Compress-Archive：Windows PowerShell 5.1 写出的条目路径使用反斜杠，
 * 解压时被 unzip / 7-Zip / macOS 判定为异常（Windows 资源管理器能读，属于容错）。
 * 这里按 ZIP 规范用正斜杠写入，保证任意解压工具都能正确还原目录结构。
 *
 * 用法：node tools/package-release.js [--allow-dirty]
 * 默认要求工作树干净：发布包必须由已提交的源码生成，避免「包与源码不一致」。
 * --allow-dirty 仅供本地临时验证，正式发布不得使用。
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
const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'release', '.venv', '__pycache__', '.tmp', 'coverage']);
const EXCLUDE_FILES = new Set(['Thumbs.db', '.DS_Store']);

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

function dosTime(date) {
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() / 2) & 31);
  const day = (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

function collect() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (!EXCLUDE_FILES.has(entry.name)) {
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

function build() {
  const files = collect();
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const data = fs.readFileSync(file.full);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const nameBytes = Buffer.from('nl2geometry-v' + VERSION + '/' + file.rel, 'utf8');
    const flags = /[^\x00-\x7f]/.test(nameBytes.toString('utf8')) ? 0x0800 : 0;
    const { time, day } = dosTime(fs.statSync(file.full).mtime);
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
  return { file: OUT_FILE, count: files.length, size: zipBuf.length, sha };
}

module.exports = { build, collect, assertCleanTree, VERSION, OUT_DIR, OUT_FILE };

if (require.main === module) {
  const allowDirty = process.argv.includes('--allow-dirty');
  if (!assertCleanTree(allowDirty)) process.exit(1);
  build();
}
