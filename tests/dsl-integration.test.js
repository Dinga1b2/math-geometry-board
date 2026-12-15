/* NL2Geometry DSL 批量执行集成测试：语法/语义/执行失败都不得改变状态 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch (err) {
  console.log('SKIP 未安装 playwright-core，跳过 DSL 集成测试。');
  console.log('     请执行 npm install，或设置 NODE_PATH 后重试。');
  console.log('SKIP_CODE: NO_PLAYWRIGHT');
  process.exit(2);
}

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'index.html');
// EDGE_PATH 显式指定时具有权威性（与 PYTHON 一致）：写错即报缺失，不回退到默认路径
const EDGE_CANDIDATES = process.env.EDGE_PATH
  ? [process.env.EDGE_PATH]
  : [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ];
const EDGE = EDGE_CANDIDATES.find((p) => fs.existsSync(p));

let passed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('PASS  ' + name);
  } else {
    failures.push(name + (detail ? ' :: ' + detail : ''));
    console.log('FAIL  ' + name + (detail ? ' :: ' + detail : ''));
  }
}

(async () => {
  if (!EDGE) {
    console.log('SKIP 未找到 Microsoft Edge，可设置 EDGE_PATH 后重试。');
    console.log('SKIP_CODE: NO_EDGE');
    process.exit(2);
  }
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  const readState = () => page.evaluate(() => {
    const api = window.GeoApp;
    let autosave = 'unavailable';
    try { autosave = localStorage.getItem('nl2geometry.autosave.v2'); } catch (err) { /* ignore */ }
    return {
      points: [...api.state.points.keys()].sort(),
      shapes: api.state.shapes.map((s) => s.id).sort(),
      conditions: api.state.conditions.map((c) => c.id).sort(),
      history: api.history().map((item) => item.label),
      selection: api.state.selection ? JSON.parse(JSON.stringify(api.state.selection)) : null,
      autosave
    };
  });

  const sameState = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  async function failedBatch(name, text) {
    const before = await readState();
    const result = await page.evaluate((source) => {
      window.GeoApp.state.selection = { kind: 'point', name: 'A' };
      return window.GeoApp.executeText(source, { label: '故障批次' });
    }, text);
    await page.waitForTimeout(900);
    const after = await readState();
    check(name + '：返回错误', result.errors.length > 0, JSON.stringify(result));
    check(name + '：changed 为 false', result.changed === false, JSON.stringify(result));
    check(name + '：点/图形/条件不变', sameState(before, after),
      JSON.stringify({ before, after }));
    check(name + '：历史与选择不变、未触发自动保存',
      sameState(before.history, after.history) &&
      sameState(before.selection, after.selection) &&
      before.autosave === after.autosave,
      JSON.stringify({ before, after }));
    return result;
  }

  try {
    await page.goto(pathToFileURL(FILE).href + '?fresh=1', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.GeoDSL && window.GeoActionSchema);
    await page.waitForTimeout(1100);

    await page.evaluate(() => {
      window.GeoApp.state.selection = { kind: 'point', name: 'A' };
    });

    await failedBatch('中间一条语法错误',
      'point X 1 1\npoint Y 2 2\nsegment X\npoint Z 3 3');
    await failedBatch('第一条命令错误',
      'segment X\npoint X 1 1');
    await failedBatch('最后一条命令错误',
      'point X 1 1\nsegment X');
    await failedBatch('clear 与无效命令混合',
      'clear\nsegment X');
    await failedBatch('多条命令点名冲突',
      'point X 1 1\npoint X 2 2');
    await failedBatch('对象依赖错误',
      'midpoint M A Q');

    const runtime = await failedBatch('执行中 Action 失败并回滚',
      'clear\npoint X 0 0\npoint Y 1 0\npoint Z 2 0\nintersection Q X Y Y Z');
    check('执行中失败标记为已回滚', runtime.rolledBack === true, JSON.stringify(runtime));

    const preflightBefore = await readState();
    const preflight = await page.evaluate(() => {
      window.GeoApp.state.selection = { kind: 'point', name: 'A' };
      return window.GeoApp.executeActions([
        { type: 'createPoint', name: 'X', x: 1, y: 1 },
        { type: 'createSegment', a: 'X', b: 'Q' }
      ], { label: 'Schema 预验证失败' });
    });
    await page.waitForTimeout(900);
    const preflightAfter = await readState();
    check('Schema 语义错误在整批执行前被拦截',
      preflight.errors.length > 0 && preflight.executed === 0 && preflight.changed === false,
      JSON.stringify(preflight));
    check('Schema 预验证失败不改变任何状态',
      sameState(preflightBefore, preflightAfter),
      JSON.stringify({ preflightBefore, preflightAfter }));

    const duplicateBefore = await readState();
    const duplicate = await page.evaluate(() => window.GeoApp.executeActions([
      { type: 'createPoint', name: 'X', x: 1, y: 1 },
      { type: 'createPoint', name: 'X', x: 2, y: 2 }
    ], { label: 'Schema 点名冲突' }));
    await page.waitForTimeout(900);
    const duplicateAfter = await readState();
    check('批次内重复点名被 Schema 拦截',
      duplicate.errors.length > 0 && duplicate.executed === 0 &&
      sameState(duplicateBefore, duplicateAfter),
      JSON.stringify({ duplicate, duplicateAfter }));

    const validBefore = await readState();
    const valid = await page.evaluate(() => window.GeoApp.executeText(
      'point X 1 1\npoint Y 2 2\nsegment XY', { label: '合法批次' }
    ));
    await page.waitForTimeout(900);
    const validAfter = await readState();
    check('合法批次仍然完整执行',
      valid.errors.length === 0 && valid.changed === true &&
      validAfter.points.includes('X') && validAfter.points.includes('Y') &&
      validAfter.shapes.length === validBefore.shapes.length + 1,
      JSON.stringify({ valid, validBefore, validAfter }));
    check('合法批次只增加一条历史并触发自动保存',
      validAfter.history.length === validBefore.history.length + 1 &&
      validAfter.autosave !== validBefore.autosave,
      JSON.stringify({ before: validBefore.history.length, after: validAfter.history.length }));
    check('无控制台 / 脚本错误', errors.length === 0, errors.join(' | '));
  } catch (err) {
    failures.push('异常：' + (err && err.stack ? err.stack : err));
    console.log('FAIL 异常 :: ' + (err && err.stack ? err.stack : err));
  } finally {
    console.log(failures.length ? `\n${failures.length} FAILURE(S)` : `\nALL PASS  (${passed} passed)`);
    await browser.close();
    process.exit(failures.length ? 1 : 0);
  }
})();
