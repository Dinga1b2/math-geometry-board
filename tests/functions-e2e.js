/* NL2Geometry F1.2 函数面板与交点创建浏览器回归（独立 Playwright 测试）
 * 覆盖：交点选择、预览、取消、确认；精确重复与近似重合；点名冲突；
 *       撤销/重做；函数显隐/定义变化与已创建点独立；预览期间几何变化及二次确认。
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch (err) {
  console.log('SKIP 未安装 playwright-core，跳过函数面板浏览器测试。');
  console.log('     请执行 npm install，或设置 NODE_PATH 后重试。');
  console.log('SKIP_CODE: NO_PLAYWRIGHT');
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

let passed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('PASS  ' + name);
  } else {
    failures.push(name + (detail ? ' :: ' + JSON.stringify(detail) : ''));
    console.log('FAIL  ' + name + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 500) : ''));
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
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));

  const wait = (ms) => page.waitForTimeout(ms === undefined ? 90 : ms);
  async function reset(script, scale) {
    await page.evaluate(({ script, scale }) => {
      const api = window.GeoApp;
      api.newProject();
      if (script) api.executeText(script, {});
      api.state.view = { cx: 0, cy: 0, scale: scale || 70 };
      api.refresh();
    }, { script: script || '', scale: scale || 70 });
    await wait(120);
  }
  async function addFn(text) {
    await page.locator('#fnInput').fill(text);
    await page.locator('#fnSaveBtn').click();
    await wait(80);
  }
  async function selectKey(key) {
    await page.locator('#fnIntersectionList [data-fn-candidate="' + key + '"]').click();
    await wait(90);
  }

  try {
    await page.goto(pathToFileURL(FILE).href + '?fresh=1', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.GeoApp.functions && window.GeoFunctionPanel, null, { timeout: 8000 });
    await page.waitForTimeout(250);

    /* ---------- 1. 加载与选择交互 ---------- */
    const loaded = await page.evaluate(() => ({
      core: !!window.GeoFunctionCore,
      solver: !!window.GeoFunctionSolver,
      render: !!window.GeoFunctionRender,
      panel: !!window.GeoFunctionPanel,
      section: !!document.getElementById('fnInteractionSection'),
      style: !!document.getElementById('fnInteractionStyle'),
      notice: (document.querySelector('#functionCard .fn-note') || {}).textContent || ''
    }));
    check('模块加载并在运行时创建交点交互区与样式', loaded.core && loaded.solver && loaded.render && loaded.panel && loaded.section && loaded.style && /暂不持久化/.test(loaded.notice), loaded);

    await reset('');
    await addFn('x^2');
    await addFn('4');
    const base = await page.evaluate(() => ({
      candidates: window.GeoApp.functions.candidates(),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length,
      view: JSON.stringify(window.GeoApp.state.view),
      hits: document.querySelectorAll('#stage .function-intersection-hit').length,
      markers: document.querySelectorAll('#stage .function-intersections .function-intersection-marker').length
    }));
    const hitPos = await page.evaluate(() => {
      const el = document.querySelector('#stage .function-intersection-hit[data-fn-intersection-key="fn1:fn2:0"]');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(hitPos.x, hitPos.y);
    await wait(110);
    const selected = await page.evaluate(() => ({
      key: window.GeoApp.functions.selectedKey(),
      ring: document.querySelectorAll('#stage .function-intersection-selection-ring').length,
      hitSel: document.querySelectorAll('#stage .function-intersection-hit-selected').length,
      listSel: [...document.querySelectorAll('#fnIntersectionList .fn-intersection-item.selected')].map((b) => b.getAttribute('data-fn-candidate')),
      createBtn: !!document.getElementById('fnCreatePointBtn'),
      box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      view: JSON.stringify(window.GeoApp.state.view),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length
    }));
    check('点击画布交点命中圆可选择不同交点并显示选中环/创建入口', base.candidates.length === 2 && base.candidates[0].key === 'fn1:fn2:0' && selected.key === 'fn1:fn2:0' && selected.ring === 1 && selected.hitSel === 1 && selected.listSel.length === 1 && selected.createBtn && /已选交点/.test(selected.box) && selected.view === base.view && selected.points === base.points && selected.hist === base.hist, { base, selected });

    /* ---------- 2. 预览与取消 ---------- */
    await page.locator('#fnCreatePointBtn').click();
    await wait(100);
    const preview = await page.evaluate(() => ({
      preview: window.GeoApp.functions.preview(),
      boxHtml: document.getElementById('fnPreviewBox').innerHTML,
      boxText: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      confirm: !!document.getElementById('fnConfirmCreateBtn'),
      cancel: !!document.getElementById('fnCancelPreviewBtn'),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length
    }));
    check('创建几何点先生成预览：点名/坐标/显示声明完整且不改动几何、历史', preview.preview && preview.preview.ok && preview.preview.name === 'A' && preview.preview.x === -2 && preview.preview.y === 4 && preview.preview.displayText === '(-2, 4)' && preview.points === base.points && preview.hist === base.hist && preview.confirm && preview.cancel && /尚未写入几何数据/.test(preview.boxText) && /exactX\/exactY/.test(preview.boxHtml) && /不保留精确代数坐标/.test(preview.boxText), preview);

    await page.locator('#fnCancelPreviewBtn').click();
    await wait(90);
    const canceled = await page.evaluate(() => ({
      preview: window.GeoApp.functions.preview(),
      key: window.GeoApp.functions.selectedKey(),
      createBtn: !!document.getElementById('fnCreatePointBtn'),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length
    }));
    check('取消预览：保留选择、不创建点', canceled.preview === null && canceled.key === 'fn1:fn2:0' && canceled.createBtn && canceled.points === base.points && canceled.hist === base.hist, canceled);

    /* ---------- 3. 确认、撤销、重做 ---------- */
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(280);
    const created = await page.evaluate(() => {
      const api = window.GeoApp;
      const p = api.state.points.get('A');
      const doc = api.getDocument();
      const dp = doc.objects.filter((o) => o.kind === 'point' && o.name === 'A');
      const hist = api.history();
      return {
        point: p ? { type: p.type, x: p.x, y: p.y, exactX: p.exactX, exactY: p.exactY, manual: p.manual } : null,
        points: api.state.points.size,
        histLen: hist.length,
        lastLabel: hist.length ? hist[hist.length - 1].label : null,
        docPoint: dp.length,
        docHasFn: /"functions"|function-curves/.test(JSON.stringify(doc)),
        msg: document.getElementById('fnMsg').textContent,
        hits: document.querySelectorAll('#stage .function-intersection-hit').length,
        markers: document.querySelectorAll('#stage .function-intersections .function-intersection-marker').length,
        list: document.getElementById('fnIntersectionList').innerHTML,
        sel: api.functions.selectedKey()
      };
    });
    check('确认创建：通过 createPoint 写入普通定点，历史/文档/标记协调一致', created.point && created.point.type === 'fixed' && created.point.manual === true && created.point.x === -2 && created.point.y === 4 && created.point.exactX === '-2' && created.point.exactY === '4' && created.points === base.points + 1 && created.histLen === base.hist + 1 && created.lastLabel === '创建函数交点 A' && created.docPoint === 1 && !created.docHasFn && /已创建几何点 A/.test(created.msg) && created.hits === 1 && created.markers === 1 && /已创建：点 A/.test(created.list) && /fn-intersection-item[^"]*is-created/.test(created.list) && created.sel === null, created);

    await page.locator('#undoBtn').click();
    await wait(260);
    const undone = await page.evaluate(() => ({
      hasA: window.GeoApp.state.points.has('A'),
      points: window.GeoApp.state.points.size,
      hits: document.querySelectorAll('#stage .function-intersection-hit').length,
      markers: document.querySelectorAll('#stage .function-intersections .function-intersection-marker').length,
      list: document.getElementById('fnIntersectionList').innerHTML
    }));
    check('撤销创建：几何点移除，交点标记/命中圆与列表状态恢复', !undone.hasA && undone.points === base.points && undone.hits === 2 && undone.markers === 2 && !/已创建/.test(undone.list), undone);

    await page.locator('#redoBtn').click();
    await wait(260);
    const redone = await page.evaluate(() => ({
      p: window.GeoApp.state.points.get('A'),
      hits: document.querySelectorAll('#stage .function-intersection-hit').length,
      markers: document.querySelectorAll('#stage .function-intersections .function-intersection-marker').length,
      list: document.getElementById('fnIntersectionList').innerHTML
    }));
    check('重做恢复创建的点并恢复“已创建”标记', redone.p && redone.p.x === -2 && redone.p.y === 4 && redone.hits === 1 && redone.markers === 1 && /已创建：点 A/.test(redone.list), redone);

    /* ---------- 4. 函数显隐/定义变化与已创建点独立 ---------- */
    await page.locator('.fn-item[data-fn-id="fn1"] [data-fn-action="toggle"]').click();
    await wait(100);
    const hidden = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      cands: window.GeoApp.functions.candidates().length,
      hits: document.querySelectorAll('#stage .function-intersection-hit').length,
      paths: document.querySelectorAll('#stage .function-curves path').length
    }));
    check('隐藏函数不删除已创建点', hidden.A && hidden.A.x === -2 && hidden.A.y === 4 && hidden.cands === 0 && hidden.hits === 0 && hidden.paths === 1, hidden);
    await page.locator('.fn-item[data-fn-id="fn1"] [data-fn-action="toggle"]').click();
    await wait(100);
    const shown = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      list: document.getElementById('fnIntersectionList').innerHTML,
      hits: document.querySelectorAll('#stage .function-intersection-hit').length
    }));
    check('重新显示函数后交点标记恢复且已创建点仍标记已创建', shown.A && shown.hits === 1 && /已创建：点 A/.test(shown.list), shown);

    await page.locator('.fn-item[data-fn-id="fn1"] [data-fn-action="edit"]').click();
    await page.locator('#fnInput').fill('x^2+1');
    await page.locator('#fnSaveBtn').click();
    await wait(140);
    const edited = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      docA: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'point' && o.name === 'A').length,
      sources: window.GeoApp.functions.list().map((e) => e.source),
      candidates: window.GeoApp.functions.candidates().map((c) => Math.round(c.x * 1e9) / 1e9),
      list: document.getElementById('fnIntersectionList').textContent
    }));
    check('修改函数定义不移动/删除已创建点，交点缓存按新定义重算', edited.A && edited.A.x === -2 && edited.A.y === 4 && edited.docA === 1 && edited.sources[0] === 'y=x^2+1' && edited.candidates.length === 2 && Math.abs(Math.abs(edited.candidates[0]) - Math.sqrt(3)) < 1e-9 && !/已创建/.test(edited.list), edited);

    /* ---------- 5. 精确重复（√2 / 1/3 / 2√2/3） ---------- */
    for (const scenario of [
      { name: '√2', pre: '点 A (√2, 0)', f1: 'x^2-2', f2: '0', pick: (cs) => cs.find((c) => c.x > 0).key },
      { name: '1/3', pre: '点 A (1/3, 0)', f1: '3x-1', f2: '0', pick: (cs) => cs[0].key },
      { name: '2√2/3', pre: '点 A (2√2/3, 8/9)', f1: 'x^2', f2: '8/9', pick: (cs) => cs.find((c) => c.x > 0).key }
    ]) {
      await reset(scenario.pre);
      await addFn(scenario.f1);
      await addFn(scenario.f2);
      const info = await page.evaluate(() => ({
        points: window.GeoApp.state.points.size,
        candidates: window.GeoApp.functions.candidates().map((c) => ({ key: c.key, x: c.x, y: c.y, displayX: c.displayX, displayY: c.displayY }))
      }));
      const key = scenario.pick(info.candidates);
      await selectKey(key);
      const dupState = await page.evaluate(() => ({
        box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
        createBtn: !!document.getElementById('fnCreatePointBtn'),
        confirmBtn: !!document.getElementById('fnConfirmCreateBtn'),
        item: [...document.querySelectorAll('#fnIntersectionList .fn-intersection-item')].map((b) => ({ cls: b.className, text: b.textContent.replace(/\s+/g, ' ').trim() })),
        key: window.GeoApp.functions.selectedKey(),
        points: window.GeoApp.state.points.size,
        hist: window.GeoApp.history().length
      }));
      const selectedItem = dupState.item.find((i) => i.cls.indexOf('selected') > -1);
      check('精确重复(' + scenario.name + ')：标记与已有点重合，不提供创建入口',
        dupState.key === key && !dupState.createBtn && !dupState.confirmBtn && /与已有点 A/.test(dupState.box) && /重合/.test(dupState.box) && dupState.box.indexOf('已创建为几何点') === -1 && selectedItem && /is-coincident/.test(selectedItem.cls) && !/is-created/.test(selectedItem.cls) && dupState.points === 1, dupState);
      const apiDup = await page.evaluate(() => {
        const r = window.__geo.functionPanel.requestPreview();
        return { ok: r.ok, code: r.error && r.error.code, box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(), points: window.GeoApp.state.points.size };
      });
      check('精确重复(' + scenario.name + ')：预览校验返回 DUPLICATE_POINT 且不创建点', apiDup.ok === false && apiDup.code === 'DUPLICATE_POINT' && /完全相同/.test(apiDup.box) && apiDup.points === 1, apiDup);
    }

    /* ---------- 6. 近似重合（警告但允许确认）与像素阈值 ---------- */
    await reset('点 A (-2.01, 4)', 70);
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(100);
    const near = await page.evaluate(() => ({
      preview: window.GeoApp.functions.preview(),
      html: document.getElementById('fnPreviewBox').innerHTML,
      confirm: !!document.getElementById('fnConfirmCreateBtn')
    }));
    check('近似重合仅提示风险（含像素/坐标距离说明）且仍可确认', near.preview && near.preview.ok && near.preview.warnings.length === 1 && /已有点 A/.test(near.preview.warnings[0]) && /px/.test(near.preview.warnings[0]) && /fn-preview-warn/.test(near.html) && near.confirm, near);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(240);
    const nearCreated = await page.evaluate(() => ({ A: window.GeoApp.state.points.get('A'), B: window.GeoApp.state.points.get('B'), points: window.GeoApp.state.points.size }));
    check('近似重合确认后创建新点且原近似点保留', nearCreated.B && nearCreated.B.x === -2 && nearCreated.B.y === 4 && nearCreated.A && nearCreated.A.x === -2.01 && nearCreated.points === 2, nearCreated);

    await reset('点 A (-2.04, 4)', 420);
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    const highZoom = await page.evaluate(() => ({ preview: window.GeoApp.functions.preview(), warn: /fn-preview-warn/.test(document.getElementById('fnPreviewBox').innerHTML) }));
    await reset('点 A (-2.06, 4)', 14);
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    const lowZoom = await page.evaluate(() => ({ preview: window.GeoApp.functions.preview(), warn: /fn-preview-warn/.test(document.getElementById('fnPreviewBox').innerHTML) }));
    check('近似风险按屏幕 7px 阈值随缩放变化（高倍 16.8px 不警告，低倍 0.84px 警告）', highZoom.preview && highZoom.preview.ok && highZoom.preview.warnings.length === 0 && highZoom.warn === false && lowZoom.preview && lowZoom.preview.ok && lowZoom.preview.warnings.length === 1 && lowZoom.warn === true, { highZoom, lowZoom });

    /* ---------- 7. 点名冲突 ---------- */
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.evaluate(() => { window.GeoApp.executeText('点 A (5, 5)', {}); });
    await wait(260);
    const nameConflict = await page.evaluate(() => ({
      box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      html: document.getElementById('fnPreviewBox').innerHTML,
      confirm: !!document.getElementById('fnConfirmCreateBtn'),
      points: [...window.GeoApp.state.points.values()].map((p) => ({ n: p.name, x: p.x, y: p.y })),
      hist: window.GeoApp.history().length
    }));
    check('预览后点名被占用：自动重算为点名冲突并禁止确认', nameConflict.points.length === 1 && nameConflict.points[0].n === 'A' && nameConflict.points[0].x === 5 && !nameConflict.confirm && /已存在/.test(nameConflict.box) && /data-fn-preview-error="NAME_CONFLICT"/.test(nameConflict.html), nameConflict);
    // 关闭错误后重新生成预览，自动使用新点名 B
    await page.locator('#fnPreviewBox [data-fn-intersect-action="cancel-preview"]').click();
    await wait(80);
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    const rePreview = await page.evaluate(() => ({ preview: window.GeoApp.functions.preview(), box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim() }));
    check('点名冲突解除后重新预览自动采用新可用点名 B', rePreview.preview && rePreview.preview.ok && rePreview.preview.name === 'B' && /新建点：B/.test(rePreview.box), rePreview);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    const bCreated = await page.evaluate(() => ({ B: window.GeoApp.state.points.get('B'), A: window.GeoApp.state.points.get('A'), points: window.GeoApp.state.points.size }));
    check('使用新点名 B 成功创建几何点', bCreated.B && bCreated.B.x === -2 && bCreated.B.y === 4 && bCreated.A.x === 5 && bCreated.points === 2, bCreated);

    /* ---------- 8. 预览期间几何变化：刷新预览并要求二次确认 ---------- */
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.evaluate(() => { window.GeoApp.executeText('点 B (-2.01, 4)', {}); });
    await wait(270);
    const riskMid = await page.evaluate(() => ({
      st: window.GeoApp.functions.preview(),
      box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      html: document.getElementById('fnPreviewBox').innerHTML,
      confirmText: (document.getElementById('fnConfirmCreateBtn') || {}).textContent || '',
      points: [...window.GeoApp.state.points.values()].map((p) => ({ n: p.name, x: p.x, y: p.y })),
      hist: window.GeoApp.history().length
    }));
    const midPreview = await page.evaluate(() => {
      const el = window.__geo.functionPanel.getPreviewState();
      return el ? { ok: el.ok, warnings: el.preview && el.preview.warnings, notice: el.riskNotice, reconfirmRequired: el.reconfirmRequired } : null;
    });
    check('预览期间新增近似点：预览与警告自动刷新并要求再次确认', midPreview && midPreview.ok && midPreview.warnings.length === 1 && /已有点 B/.test(midPreview.warnings[0]) && /几何对象已变化/.test(midPreview.notice) && midPreview.reconfirmRequired === true && /data-fn-preview-notice="risk-updated"/.test(riskMid.html) && riskMid.confirmText === '再次确认创建' && riskMid.points.length === 1 && riskMid.points[0].n === 'B', { midPreview, confirmText: riskMid.confirmText });
    const histBeforeConfirm = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(120);
    const afterFirstConfirm = await page.evaluate(() => ({
      hasA: window.GeoApp.state.points.has('A'),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length,
      st: window.__geo.functionPanel.getPreviewState(),
      box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      msg: document.getElementById('fnMsg').textContent
    }));
    check('新增风险后首次确认不创建，仅确认风险并提示再次点击', afterFirstConfirm.hasA === false && afterFirstConfirm.points === 1 && afterFirstConfirm.hist === histBeforeConfirm && afterFirstConfirm.st && afterFirstConfirm.st.ok && afterFirstConfirm.st.reconfirmRequired === false && /再次点击/.test(afterFirstConfirm.box) && /再次点击/.test(afterFirstConfirm.msg), afterFirstConfirm);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(260);
    const afterSecondConfirm = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      B: window.GeoApp.state.points.get('B'),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length,
      msg: document.getElementById('fnMsg').textContent
    }));
    check('再次确认后创建成功，原近似点保留', afterSecondConfirm.A && afterSecondConfirm.A.x === -2 && afterSecondConfirm.A.y === 4 && afterSecondConfirm.B.x === -2.01 && afterSecondConfirm.points === 2 && afterSecondConfirm.hist === histBeforeConfirm + 1 && /已创建几何点 A/.test(afterSecondConfirm.msg), afterSecondConfirm);

    /* ---------- 9. 确认时重新校验（绕过事件同步的竞态模拟） ---------- */
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    const histBeforeRace = await page.evaluate(() => window.GeoApp.history().length);
    // 直接写入几何点，模拟在预览与确认之间几何已变化但刷新回调尚未执行的竞态
    await page.evaluate(() => {
      const api = window.GeoApp;
      const name = 'B';
      api.state.points.set(name, { name, type: 'fixed', x: -2.01, y: 4, manual: true, color: '#111111', exactX: '-2.01', exactY: '4' });
    });
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(150);
    const race = await page.evaluate(() => ({
      hasA: window.GeoApp.state.points.has('A'),
      points: window.GeoApp.state.points.size,
      hist: window.GeoApp.history().length,
      st: window.__geo.functionPanel.getPreviewState(),
      box: document.getElementById('fnPreviewBox').textContent.replace(/\s+/g, ' ').trim(),
      msg: document.getElementById('fnMsg').textContent
    }));
    check('确认时检测到未展示的新风险：拒绝直接创建并刷新预览', race.hasA === false && race.points === 1 && race.hist === histBeforeRace && race.st && race.st.ok && race.st.preview.warnings.length === 1 && /已有点 B/.test(race.st.preview.warnings[0]) && /已刷新/.test(race.msg) && /已有点 B/.test(race.box), race);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    const raceDone = await page.evaluate(() => ({ A: window.GeoApp.state.points.get('A'), B: window.GeoApp.state.points.get('B'), points: window.GeoApp.state.points.size, hist: window.GeoApp.history().length }));
    check('风险刷新后再次确认创建成功', raceDone.A && raceDone.A.x === -2 && raceDone.A.y === 4 && raceDone.B && raceDone.points === 2 && raceDone.hist === histBeforeRace + 1, raceDone);

    /* ---------- 10. 待二次确认状态不被无关几何刷新清除 ---------- */
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.evaluate(() => { window.GeoApp.executeText('点 B (-2.01, 4)', {}); });
    await wait(260);
    const pendingBefore = await page.evaluate(() => {
      const el = window.__geo.functionPanel.getPreviewState();
      return { ok: el && el.ok, reconfirm: el && el.reconfirmRequired, btn: (document.getElementById('fnConfirmCreateBtn') || {}).textContent };
    });
    // 与风险集合无关的几何操作：新增远点 C
    await page.evaluate(() => { window.GeoApp.executeText('点 C (5, 5)', {}); });
    await wait(260);
    const pendingAfter = await page.evaluate(() => {
      const el = window.__geo.functionPanel.getPreviewState();
      return {
        ok: el && el.ok,
        reconfirm: el && el.reconfirmRequired,
        notice: el && el.riskNotice,
        btn: (document.getElementById('fnConfirmCreateBtn') || {}).textContent,
        html: document.getElementById('fnPreviewBox').innerHTML,
        warnings: el && el.preview ? el.preview.warnings.length : -1,
        points: [...window.GeoApp.state.points.keys()].sort()
      };
    });
    check('待二次确认状态在无关几何操作后仍保留', pendingBefore.ok && pendingBefore.reconfirm === true && pendingBefore.btn === '再次确认创建' && pendingAfter.ok && pendingAfter.reconfirm === true && pendingAfter.btn === '再次确认创建' && /再次确认/.test(pendingAfter.notice || '') && /data-fn-preview-notice="risk-updated"/.test(pendingAfter.html) && pendingAfter.warnings === 1 && pendingAfter.points.join(',') === 'B,C', { pendingBefore, pendingAfter });
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(140);
    const pendingFirstClick = await page.evaluate(() => ({ hasA: window.GeoApp.state.points.has('A'), points: window.GeoApp.state.points.size, st: window.__geo.functionPanel.getPreviewState() ? window.__geo.functionPanel.getPreviewState().reconfirmRequired : null, msg: document.getElementById('fnMsg').textContent }));
    check('待确认状态下首次确认不创建点', pendingFirstClick.hasA === false && pendingFirstClick.points === 2 && pendingFirstClick.st === false && /再次点击/.test(pendingFirstClick.msg), pendingFirstClick);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    const pendingSecondClick = await page.evaluate(() => ({ A: window.GeoApp.state.points.get('A'), points: window.GeoApp.state.points.size }));
    check('后续确认才创建几何点', pendingSecondClick.A && pendingSecondClick.A.x === -2 && pendingSecondClick.A.y === 4 && pendingSecondClick.points === 3, pendingSecondClick);

    /* ---------- 11. 创建来源与点身份绑定 ---------- */
    // (a) 创建 → 删除 → 同名同坐标手工重建：必须为普通已有点
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    const delRes = await page.evaluate(() => {
      const r = window.GeoApp.executeActions([{ type: 'deletePoint', name: 'A', raw: '删除点 A' }], { label: '删除点 A', fitOnFirst: false });
      return { errors: r.errors.length, hasA: window.GeoApp.state.points.has('A') };
    });
    await wait(180);
    await page.evaluate(() => { window.GeoApp.executeText('点 A (-2, 4)', {}); });
    await wait(240);
    const rebuiltAfterDelete = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      list: document.getElementById('fnIntersectionList').innerHTML,
      text: document.getElementById('fnIntersectionList').textContent.replace(/\s+/g, ' ').trim()
    }));
    await page.locator('#fnIntersectionList [data-fn-candidate="fn1:fn2:0"]').click();
    await wait(90);
    const rebuiltPrompt = await page.evaluate(() => ({ box: document.getElementById('fnPreviewBox').innerHTML, btn: !!document.getElementById('fnCreatePointBtn') }));
    check('创建→删除→同名同坐标手工重建：显示与已有点重合而非交点已创建', delRes.errors === 0 && delRes.hasA === false && rebuiltAfterDelete.A && rebuiltAfterDelete.A.type === 'fixed' && /与已有点 A 重合/.test(rebuiltAfterDelete.text) && rebuiltAfterDelete.list.indexOf('已创建') === -1 && /class="fn-intersection-item[^"]*is-coincident/.test(rebuiltAfterDelete.list) && !/class="fn-intersection-item[^"]*is-created/.test(rebuiltAfterDelete.list) && /与已有点/.test(rebuiltPrompt.box) && /重合/.test(rebuiltPrompt.box) && rebuiltPrompt.box.indexOf('已创建为几何点') === -1 && !rebuiltPrompt.btn, { delRes, rebuiltAfterDelete, rebuiltPrompt });

    // (b) 创建 → 撤销 → 重做：恢复原创建来源
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    await page.locator('#undoBtn').click();
    await wait(240);
    const afterUndo = await page.evaluate(() => ({ hasA: window.GeoApp.state.points.has('A'), list: document.getElementById('fnIntersectionList').innerHTML }));
    await page.locator('#redoBtn').click();
    await wait(250);
    const afterRedo = await page.evaluate(() => ({ A: window.GeoApp.state.points.get('A'), list: document.getElementById('fnIntersectionList').innerHTML, text: document.getElementById('fnIntersectionList').textContent.replace(/\s+/g, ' ').trim() }));
    check('创建→撤销→重做：恢复点并正确恢复“已创建”来源', afterUndo.hasA === false && afterUndo.list.indexOf('已创建') === -1 && afterRedo.A && afterRedo.A.x === -2 && afterRedo.A.y === 4 && /已创建：点 A/.test(afterRedo.text) && /class="fn-intersection-item[^"]*is-created/.test(afterRedo.list), { afterUndo, afterRedo });

    // (c) 创建 → 撤销 → 同名同坐标手工重建：普通已有点
    await reset('');
    await addFn('x^2');
    await addFn('4');
    await selectKey('fn1:fn2:0');
    await page.locator('#fnCreatePointBtn').click();
    await wait(90);
    await page.locator('#fnConfirmCreateBtn').click();
    await wait(250);
    await page.locator('#undoBtn').click();
    await wait(240);
    await page.evaluate(() => { window.GeoApp.executeText('点 A (-2, 4)', {}); });
    await wait(250);
    const rebuiltAfterUndo = await page.evaluate(() => ({
      A: window.GeoApp.state.points.get('A'),
      list: document.getElementById('fnIntersectionList').innerHTML,
      text: document.getElementById('fnIntersectionList').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('创建→撤销→同名同坐标手工重建：不继承原创建来源', rebuiltAfterUndo.A && rebuiltAfterUndo.A.type === 'fixed' && /与已有点 A 重合/.test(rebuiltAfterUndo.text) && rebuiltAfterUndo.list.indexOf('已创建') === -1 && /class="fn-intersection-item[^"]*is-coincident/.test(rebuiltAfterUndo.list) && !/class="fn-intersection-item[^"]*is-created/.test(rebuiltAfterUndo.list), rebuiltAfterUndo);

    check('全程无控制台错误或页面异常', errors.length === 0, errors);
  } catch (err) {
    failures.push('执行异常：' + (err && err.stack ? err.stack : err));
    console.error(err);
  }

  await browser.close();
  console.log('\n===== functions-e2e 结果 =====');
  console.log('通过：' + passed + '，失败：' + failures.length);
  if (failures.length) {
    for (const f of failures) console.log(' - ' + f);
    process.exit(1);
  }
  process.exit(0);
})();
