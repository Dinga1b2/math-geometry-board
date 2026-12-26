/* 工具箱预览流水线性能与重复构建统计（独立脚本，不属于 npm test 套件）
 * 测量：画布点选（点工具空白处点击）、参数修改（圆工具填半径）、确认执行（圆工具确认）
 * 指标：候选构建次数、沙箱预演次数、GeoValidator.validateDocument 调用次数、
 *       GeoActionEngine.execute 调用次数、实际耗时
 * 用法：node tests/toolbox-perf.js
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch (err) {
  console.log('SKIP 未安装 playwright-core');
  process.exit(2);
}

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'index.html');
const EDGE_CANDIDATES = process.env.EDGE_PATH
  ? [process.env.EDGE_PATH]
  : [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ];
const EDGE = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!EDGE) {
  console.log('SKIP 未找到 Microsoft Edge');
  process.exit(2);
}

const SCALES = [
  { points: 6, lines: 15 },
  { points: 12, lines: 66 },
  { points: 18, lines: 153 },
  { points: 25, lines: 300 }
];

function fmtMs(ms) { return Number(ms).toFixed(2) + ' ms'; }

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
  await page.goto(pathToFileURL(FILE).href + '?fresh=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.GeoApp && window.__geo, null, { timeout: 8000 });
  await page.waitForTimeout(300);

  // 安装只读计数包装（Validator / ActionEngine），并准备诊断差值读取
  await page.evaluate(() => {
    window.__perf = { validator: 0, engine: 0, diagStart: null };
    if (window.GeoValidator && typeof window.GeoValidator.validateDocument === 'function') {
      const orig = window.GeoValidator.validateDocument;
      window.GeoValidator.validateDocument = function (...args) {
        window.__perf.validator += 1;
        return orig.apply(this, args);
      };
    }
    if (window.__geo && window.__geo.actions && typeof window.__geo.actions.execute === 'function') {
      const orig = window.__geo.actions.execute;
      window.__geo.actions.execute = function (...args) {
        window.__perf.engine += 1;
        return orig.apply(this, args);
      };
    }
    window.__perfStart = () => {
      window.__perf.validator = 0;
      window.__perf.engine = 0;
      window.__perf.diagStart = window.GeoApp.toolboxDiagnostics
        ? window.GeoApp.toolboxDiagnostics() : null;
    };
    window.__perfEnd = () => {
      const now = window.GeoApp.toolboxDiagnostics ? window.GeoApp.toolboxDiagnostics() : null;
      const start = window.__perf.diagStart;
      return {
        build: now && start ? now.buildCalls - start.buildCalls : null,
        trial: now && start ? now.trialCalls - start.trialCalls : null,
        validator: window.__perf.validator,
        engine: window.__perf.engine
      };
    };
    window.__perfScreen = (x, y) => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const view = window.GeoApp.state.view;
      return {
        x: rect.left + (x - view.cx) * view.scale + rect.width / 2,
        y: rect.top + rect.height / 2 - (y - view.cy) * view.scale
      };
    };
  });

  const buildModel = async (n) => page.evaluate((count) => {
    const api = window.GeoApp;
    api.newProject();
    const names = 'ABCDEFGHIJKLMNOPQRSTUVWXY'.slice(0, count).split('');
    const actions = [];
    names.forEach((name, i) => {
      const col = i % 5;
      const row = Math.floor(i / 5);
      actions.push({ type: 'createPoint', name, x: (col - 2) * 3, y: (2 - row) * 3 });
    });
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        actions.push({ type: 'createSegment', a: names[i], b: names[j] });
      }
    }
    api.executeActions(actions, { label: 'perf-setup' });
    api.state.view = { cx: 2, cy: 2, scale: 18 };
    api.refresh();
  }, n);

  const rows = [];
  for (const scale of SCALES) {
    await buildModel(scale.points);
    const modelInfo = await page.evaluate(() => ({
      points: window.GeoApp.state.points.size,
      shapes: window.GeoApp.state.shapes.length
    }));
    if (modelInfo.points !== scale.points || modelInfo.shapes !== scale.lines) {
      throw new Error(`模型规模不符：期望 ${scale.points}/${scale.lines}，实际 ${modelInfo.points}/${modelInfo.shapes}`);
    }

    // 1) 画布点选：点工具在空白处点击 → 一次完整预览
    await page.locator('#toolboxCats [data-toolbox-tool="point"]').click();
    await page.waitForTimeout(60);
    const blank = await page.evaluate(() => window.__perfScreen(10, 10));
    await page.evaluate(() => window.__perfStart());
    const t1 = process.hrtime.bigint();
    await page.mouse.click(blank.x, blank.y);
    const clickMs = Number(process.hrtime.bigint() - t1) / 1e6;
    const mClick = await page.evaluate(() => window.__perfEnd());
    const pointPreviewOk = await page.evaluate(() => {
      const b = window.GeoApp.toolboxState().built;
      return !!(b && b.ok);
    });
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(50);
    rows.push({ scale, op: '画布点选', build: mClick.build, trial: mClick.trial, validator: mClick.validator, engine: mClick.engine, ms: clickMs, ok: pointPreviewOk });

    // 2) 参数修改 + 3) 确认执行：圆工具选点后填半径，再确认
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(60);
    const ptA = await page.evaluate(() => {
      const p = window.GeoApp.getPositions().A;
      return window.__perfScreen(p.x, p.y);
    });
    await page.mouse.click(ptA.x, ptA.y);
    await page.waitForTimeout(50);

    const param = await page.evaluate(() => {
      window.__perfStart();
      const t = performance.now();
      const input = document.querySelector('#toolboxPanel [data-toolbox-key="radius"]');
      input.value = '3';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const ms = performance.now() - t;
      return Object.assign(window.__perfEnd(), { ms });
    });
    await page.waitForTimeout(30);
    const paramBuiltOk = await page.evaluate(() => {
      const b = window.GeoApp.toolboxState().built;
      const btn = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      return !!(b && b.ok && btn && !btn.disabled);
    });
    rows.push({ scale, op: '参数修改', build: param.build, trial: param.trial, validator: param.validator, engine: param.engine, ms: param.ms, ok: paramBuiltOk });

    const confirm = await page.evaluate(() => {
      window.__perfStart();
      const t = performance.now();
      document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').click();
      const ms = performance.now() - t;
      return Object.assign(window.__perfEnd(), { ms });
    });
    const confirmState = await page.evaluate(() => ({
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').length
    }));
    rows.push({ scale, op: '确认执行', build: confirm.build, trial: confirm.trial, validator: confirm.validator, engine: confirm.engine, ms: confirm.ms, ok: confirmState.hidden && confirmState.circles === 1 });
  }

  console.log('| 规模 | 操作 | 候选构建 | 预演次数 | Validator | ActionEngine | 耗时 | 结果 |');
  console.log('|---|---|---:|---:|---:|---:|---:|---|');
  for (const r of rows) {
    console.log(`| ${r.scale.points} 点 / ${r.scale.lines} 线 | ${r.op} | ${r.build === null ? 'N/A' : r.build} | ${r.trial === null ? 'N/A' : r.trial} | ${r.validator} | ${r.engine} | ${fmtMs(r.ms)} | ${r.ok ? 'ok' : 'FAIL'} |`);
  }
  const failed = rows.filter((r) => !r.ok);
  if (errors.length) console.log('页内错误：' + errors.join('\n'));
  await browser.close();
  if (failed.length || errors.length) {
    console.log('存在失败行或页内错误');
    process.exit(1);
  }
})().catch((err) => { console.error(err); process.exit(1); });
