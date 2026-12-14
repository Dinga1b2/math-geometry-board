/* 校验发布包与源码一致：解压正式 ZIP，逐文件比对 SHA-256
 *
 * 为什么需要它：打包是发布链路的最后一步，一旦之后又改了源码（例如补文档），
 * 包与源码就会悄悄分叉。这里把「包内每个文件」与「工作树同名文件」的 SHA-256
 * 逐一比对，并额外核对 .sha256.txt 与 ZIP 本身。
 *
 * 约定：
 * - 包内路径前缀固定为 nl2geometry-v<version>/，比对时剥掉；
 * - 文件集合以 package-release.js 的 collect() 为准，避免两处各写一份白名单；
 * - 任一差异（缺失 / 多余 / 内容不同 / 前缀不符 / 校验和文件不符）都非零退出。
 *
 * 用法：node tools/verify-package.js  （或 npm run verify:package）
 * 退出码：0=全部一致 / 1=存在差异 / 2=发布包不存在（需先 npm run package）
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const { collect, VERSION, OUT_FILE } = require('./package-release.js');

const ROOT = path.resolve(__dirname, '..');
const PREFIX = 'nl2geometry-v' + VERSION + '/';
const SHA_FILE = path.join(path.dirname(OUT_FILE), 'nl2geometry-v' + VERSION + '.sha256.txt');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/* 读取 ZIP：定位 EOCD → 遍历中央目录 → 按本地头取载荷并解压 */
function readZip(buf) {
  let eocd = -1;
  const floor = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('未找到 ZIP 中央目录结尾（文件可能不完整）');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('中央目录条目损坏');
    const method = buf.readUInt16LE(p + 10);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    entries.push({ name, method, rawSize, localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  for (const entry of entries) {
    const lh = entry.localOff;
    const nameLen = buf.readUInt16LE(lh + 26);
    const extraLen = buf.readUInt16LE(lh + 28);
    const start = lh + 30 + nameLen + extraLen;
    const compSize = buf.readUInt32LE(lh + 18);
    const payload = buf.slice(start, start + compSize);
    entry.data = entry.method === 8 ? zlib.inflateRawSync(payload) : payload;
    entry.sha = sha256(entry.data);
  }
  return entries;
}

function main() {
  if (!fs.existsSync(OUT_FILE)) {
    console.error('发布包不存在：' + OUT_FILE);
    console.error('请先运行 npm run package 生成发布包。');
    process.exit(2);
  }

  const zipBuf = fs.readFileSync(OUT_FILE);
  let entries;
  try {
    entries = readZip(zipBuf);
  } catch (err) {
    console.error('读取发布包失败：' + err.message);
    process.exit(1);
  }

  const inZip = new Map();
  const badPrefix = [];
  for (const entry of entries) {
    if (!entry.name.startsWith(PREFIX)) { badPrefix.push(entry.name); continue; }
    inZip.set(entry.name.slice(PREFIX.length), entry.sha);
  }

  const diskFiles = collect();
  const inDisk = new Map();
  for (const file of diskFiles) inDisk.set(file.rel, sha256(fs.readFileSync(file.full)));

  const missing = [];      // 源码有、包内没有
  const extra = [];        // 包内有、源码没有
  const mismatch = [];     // 同名但内容不同
  for (const [rel, sha] of inDisk) {
    if (!inZip.has(rel)) missing.push(rel);
    else if (inZip.get(rel) !== sha) mismatch.push(rel);
  }
  for (const rel of inZip.keys()) {
    if (!inDisk.has(rel)) extra.push(rel);
  }

  console.log('发布包：' + path.relative(ROOT, OUT_FILE));
  console.log('包内文件：' + inZip.size + '，源码文件：' + inDisk.size);
  console.log('包大小：' + zipBuf.length + ' 字节');

  let ok = true;
  const report = (title, list) => {
    if (!list.length) return;
    ok = false;
    console.error(`${title}（${list.length}）：`);
    list.slice(0, 20).forEach((rel) => console.error('  ' + rel));
    if (list.length > 20) console.error('  …共 ' + list.length + ' 项');
  };
  report('包内缺失（源码有、ZIP 无）', missing);
  report('包内多余（ZIP 有、源码无）', extra);
  report('内容不一致', mismatch);
  report('路径前缀不符（应为 ' + PREFIX + '）', badPrefix);

  if (fs.existsSync(SHA_FILE)) {
    const recorded = (fs.readFileSync(SHA_FILE, 'utf8').trim().split(/\s+/)[0] || '').toLowerCase();
    const actual = sha256(zipBuf);
    if (recorded !== actual) {
      ok = false;
      console.error('校验和文件与 ZIP 不符：文件记录 ' + recorded + '，实际 ' + actual);
    } else {
      console.log('SHA-256：' + actual + '（与 .sha256.txt 一致）');
    }
  } else {
    ok = false;
    console.error('缺少校验和文件：' + path.relative(ROOT, SHA_FILE));
  }

  if (!ok) {
    console.error('校验失败：发布包与当前源码不一致，请重新运行 npm run package。');
    process.exit(1);
  }
  console.log('校验通过：发布包与源码逐文件一致。');
  process.exit(0);
}

main();
