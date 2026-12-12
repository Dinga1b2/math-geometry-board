/* NL2Geometry 浏览器端到端测试：命令、引导、推荐、撤销、代码、补全、项目导入 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch (err) {
  console.log('SKIP 未安装 playwright-core，跳过浏览器 E2E。');
  console.log('     请执行 npm install，或设置 NODE_PATH 后重试。');
  process.exit(2);
}

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'index.html');
const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);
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

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}

(async () => {
  if (!EDGE) {
    console.log('SKIP 未找到 Microsoft Edge，可设置 EDGE_PATH 后重试。');
    process.exit(2);
  }
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));

  try {
    await page.goto(pathToFileURL(FILE).href + '?fresh=1', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.__geo, null, { timeout: 8000 });
    await page.waitForTimeout(300);

    check('页面加载且核心模块齐全', await page.evaluate(() =>
      !!(window.GeoCore && window.GeoDSL && window.GeoGuide && window.GeoIntel &&
        window.GeoPython && window.GeoPractice && window.GeoValidator &&
        window.GeoExact && window.GeoPresets && window.GeoUiMeta &&
        window.GeoHistory && window.GeoStorage)));
    const initialValidation = await page.evaluate(() => window.GeoApp.validateGeometry());
    check('几何验证器可运行并识别动态点',
      initialValidation && initialValidation.status === 'underconstrained' &&
      initialValidation.results.some((item) => item.code === 'UNDERCONSTRAINED_POINTS'),
      JSON.stringify(initialValidation && initialValidation.summary));
    const initialValidationPanel = await page.locator('#validationPanel').textContent();
    check('属性面板展示验证状态与问题',
      /欠约束/.test(initialValidationPanel) && /警告/.test(initialValidationPanel) &&
      /自由拖动/.test(initialValidationPanel),
      initialValidationPanel);
    check('初始示例已载入', await page.evaluate(() => window.__geo.state.points.size === 4));
    check('自然语言默认不清空画布', !(await page.locator('#nlClear').isChecked()));
    check('底部五个工作区标签存在', (await page.locator('#dockTabs [data-dock]').count()) === 5);
    check('右侧属性面板存在', await page.locator('#inspector').isVisible());

    const conflictValidation = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0, 0)\n点 B (1, 0)\n点 C (2, 0)\n三角形 ABC', {});
      const state = api.validation();
      return {
        status: state.status,
        codes: state.errors.map((item) => item.code),
        panel: document.getElementById('validationPanel').textContent
      };
    });
    check('数学冲突被 Validator 捕获并展示',
      conflictValidation.status === 'conflict' &&
      conflictValidation.codes.includes('POLYGON_DEGENERATE') &&
      /存在冲突/.test(conflictValidation.panel) && /面积为 0/.test(conflictValidation.panel),
      JSON.stringify(conflictValidation));

    const validationRefJump = await page.evaluate(() => {
      const btn = document.querySelector('#validationPanel [data-validation-ref]');
      if (!btn) return { ok: false, reason: '没有可定位的验证项' };
      const ref = btn.getAttribute('data-validation-ref');
      btn.click();
      return { ok: true, ref, selection: window.GeoApp.state.selection };
    });
    check('验证项可定位到涉及的图形对象',
      validationRefJump.ok && !!validationRefJump.selection,
      JSON.stringify(validationRefJump));

    await page.evaluate(() => window.GeoApp.undo());
    await page.waitForTimeout(150);
    const undoValidation = await page.evaluate(() => ({
      status: window.GeoApp.validation().status,
      panel: document.getElementById('validationPanel').textContent
    }));
    check('撤销后验证状态同步恢复',
      undoValidation.status === 'valid' && /构造有效/.test(undoValidation.panel),
      JSON.stringify(undoValidation));

    await page.evaluate(() => window.GeoApp.redo());
    await page.waitForTimeout(150);
    const redoValidation = await page.evaluate(() => window.GeoApp.validation().status);
    check('重做后重新检测数学冲突', redoValidation === 'conflict', redoValidation);

    /* ---------- 非 Action 直改入口（示例 / 清空）也必须刷新验证 ---------- */
    const transactValidation = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const before = api.validation().updatedAt;
      api.applyPreset('median');
      const afterPreset = api.validation().updatedAt;
      const presetPanel = document.getElementById('validationPanel').textContent;
      api.clearAll();
      const afterClear = api.validation().updatedAt;
      const clearPanel = document.getElementById('validationPanel').textContent;
      return {
        presetRefreshed: afterPreset > before,
        presetStatus: api.validation().status,
        presetPanel,
        clearRefreshed: afterClear >= afterPreset,
        clearPanel
      };
    });
    check('载入示例后验证状态立即刷新',
      transactValidation.presetRefreshed &&
      /欠约束|构造有效|待验证/.test(transactValidation.presetPanel),
      JSON.stringify(transactValidation));
    check('清空画布后验证状态立即刷新',
      transactValidation.clearRefreshed &&
      /构造有效|待验证/.test(transactValidation.clearPanel),
      JSON.stringify(transactValidation));

    /* ---------- 添加 / 删除约束后的验证 ---------- */
    const constraintValidation = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      // ∠ABC = 60°（精确构造），用来产生「满足的已知角」与「冲突的已知角」
      api.executeText('点 A (1,0)\n点 B (0,0)\n点 C (0.5,0.8660254037844386)', {});
      const base = api.validation().status;
      const r1 = api.executeActions([{
        type: 'setGivenAngle', a: 'A', v: 'B', b: 'C', value: 60
      }], { label: '已知角 60°' });
      const afterAdd1 = api.validation().status;
      const r2 = api.executeActions([{
        type: 'setGivenAngle', a: 'A', v: 'B', b: 'C', value: 80
      }], { label: '已知角 80°' });
      const conflicted = {
        status: api.validation().status,
        codes: api.validation().errors.map((item) => item.code),
        panel: document.getElementById('validationPanel').textContent
      };
      const cond = api.state.conditions.find((c) =>
        c.kind === 'givenAngle' && Math.abs(Number(c.value) - 80) < 1e-9);
      const del = cond
        ? api.executeActions([{ type: 'deleteCondition', id: cond.id }], { label: '删除冲突约束' })
        : { errors: [{ error: '未找到 80° 约束' }] };
      const afterDelete = {
        status: api.validation().status,
        codes: api.validation().errors.map((item) => item.code),
        panel: document.getElementById('validationPanel').textContent
      };
      return {
        base,
        r1: r1.errors,
        afterAdd1,
        r2: r2.errors,
        conflicted,
        del: del.errors,
        afterDelete
      };
    });
    check('添加冲突约束后验证为 conflict，删除约束后恢复',
      constraintValidation.base === 'valid' &&
      constraintValidation.r1.length === 0 && constraintValidation.afterAdd1 === 'valid' &&
      constraintValidation.r2.length === 0 &&
      constraintValidation.conflicted.status === 'conflict' &&
      constraintValidation.conflicted.codes.some((code) => /CONSTRAINT_ANGLE/.test(code)) &&
      /存在冲突/.test(constraintValidation.conflicted.panel) &&
      constraintValidation.del.length === 0 &&
      constraintValidation.afterDelete.status === 'valid' &&
      !/存在冲突/.test(constraintValidation.afterDelete.panel),
      JSON.stringify(constraintValidation));

    /* ---------- 命令模式：测试 1 基础三角形 ---------- */
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('[data-mode="command"]').click();
    await page.locator('#cmdInput').fill('point A 0 0\npoint B 6 0\npoint C 3 4\ntriangle ABC');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(250);
    let info = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      shapes: window.GeoApp.state.shapes.map((s) => s.type),
      errors: [...document.querySelectorAll('#msg .err')].map((x) => x.textContent),
      doc: window.GeoApp.getDocument()
    }));
    check('命令创建基础三角形', info.points.join('') === 'ABC' && info.shapes[0] === 'polygon' && info.errors.length === 0,
      JSON.stringify(info));
    check('GeometryDocument 同步生成', info.doc.objects.filter((o) => o.kind === 'point').length === 3);
    check('命令输入成功后清空', (await page.locator('#cmdInput').inputValue()) === '');

    /* ---------- 右侧属性面板 ---------- */
    await page.locator('#objectList .obj-row[data-kind="point"][data-name="A"]').click();
    await page.waitForTimeout(120);
    let inspector = await page.locator('#inspectorDetails').textContent();
    check('属性面板显示点坐标与类型', /坐标/.test(inspector) && /定点/.test(inspector) && /\(0, 0\)/.test(inspector), inspector);
    await page.locator('#objectList .obj-row[data-kind="shape"]').first().click();
    await page.waitForTimeout(120);
    inspector = await page.locator('#inspectorDetails').textContent();
    check('属性面板显示图形面积/周长', /面积/.test(inspector) && /周长/.test(inspector), inspector);

    /* ---------- 测试 2 中点 ---------- */
    await page.evaluate(() => window.GeoApp.executeText('midpoint D AB', { label: '中点' }));
    const pD = await page.evaluate(() => window.GeoApp.getPositions().D);
    check('中点 D 坐标为 (3,0)', pD && Math.abs(pD.x - 3) < 1e-9 && Math.abs(pD.y) < 1e-9, JSON.stringify(pD));

    /* ---------- 测试 6/7 错误提示 ---------- */
    let err = await page.evaluate(() => window.GeoApp.executeText('segment A', {}).errors);
    check('参数不足明确提示', err.length === 1 && /参数不足|两个端点/.test(err[0].error), JSON.stringify(err));
    err = await page.evaluate(() => window.GeoApp.executeText('segment X Y', {}).errors);
    check('缺失对象明确指出 X', err.length === 1 && /缺少点 X/.test(err[0].error), JSON.stringify(err));
    err = await page.evaluate(() => window.GeoApp.executeText('circel O 3', {}).errors);
    check('未知命令给出纠正提示', err.length === 1 && /未知命令|你是不是/.test(err[0].error), JSON.stringify(err));

    const unknownEquation = await page.evaluate(() => {
      const api = window.GeoApp;
      const before = {
        points: api.state.points.size,
        shapes: api.state.shapes.length,
        history: api.history().length
      };
      const result = api.executeText('mystery=42', {});
      return {
        before,
        after: {
          points: api.state.points.size,
          shapes: api.state.shapes.length,
          history: api.history().length
        },
        errors: result.errors,
        changed: result.changed
      };
    });
    check('未知等式命令被拒绝且画布不变',
      unknownEquation.errors.length === 1 &&
      /等式|未知/.test(unknownEquation.errors[0].error) &&
      !unknownEquation.changed &&
      JSON.stringify(unknownEquation.before) === JSON.stringify(unknownEquation.after),
      JSON.stringify(unknownEquation));

    const unknownChinese = await page.evaluate(() => window.GeoApp.executeText('随便写一条命令', {}));
    check('未知中文命令被拒绝',
      unknownChinese.errors.length === 1 && !unknownChinese.changed &&
      /未知中文命令/.test(unknownChinese.errors[0].error),
      JSON.stringify(unknownChinese));

    const legacyBlocked = await page.evaluate(() => {
      const api = window.GeoApp;
      const before = api.state.points.size;
      const result = api.executeActions([{ type: 'legacy', command: '点 Z (0, 0)' }], {});
      return { errors: result.errors, before, after: api.state.points.size };
    });
    check('普通入口不能执行 legacy Action',
      legacyBlocked.errors.length === 1 && /旧项目迁移/.test(legacyBlocked.errors[0].error) &&
      legacyBlocked.before === legacyBlocked.after,
      JSON.stringify(legacyBlocked));

    const legacyMigration = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const result = api.loadProjectData({
        format: 'nl2geometry.legacy',
        name: '旧项目迁移测试',
        commands: ['点 A (0, 0)', '点 B (4, 0)', '中点 M AB']
      });
      const last = api.lastActionBatch();
      return {
        ok: result.ok,
        migrated: result.migrated,
        points: [...api.state.points.keys()].sort().join(''),
        types: last ? last.actions.map((action) => action.type) : [],
        sources: last ? last.actions.map((action) => action.source || '') : [],
        errors: last ? last.errors : []
      };
    });
    check('旧项目迁移入口产出标准 Action',
      legacyMigration.ok && legacyMigration.migrated &&
      legacyMigration.points === 'ABM' &&
      legacyMigration.types.includes('createPoint') &&
      legacyMigration.types.includes('createMidpoint') &&
      !legacyMigration.types.includes('legacy') &&
      legacyMigration.sources.every((source) => source === 'legacy') &&
      legacyMigration.errors.length === 0,
      JSON.stringify(legacyMigration));

    const legacyMigrationFailure = await page.evaluate(() => {
      const api = window.GeoApp;
      const before = [...api.state.points.keys()].sort().join('');
      const result = api.loadProjectData({
        format: 'nl2geometry.legacy',
        commands: ['完全无法迁移的句子']
      });
      return {
        ok: result.ok,
        error: result.error,
        before,
        after: [...api.state.points.keys()].sort().join('')
      };
    });
    check('旧项目迁移失败不会破坏当前几何',
      !legacyMigrationFailure.ok && /迁移失败/.test(legacyMigrationFailure.error) &&
      legacyMigrationFailure.before === legacyMigrationFailure.after,
      JSON.stringify(legacyMigrationFailure));

    /* ---------- 测试 3/4/5 关系与交点 ---------- */
    const rel = await page.evaluate(() => {
      const api = window.GeoApp;
      const r = api.executeText('point E 0 2\npoint F 4 2\nparallel AB EF\nperpendicular AB AF', {});
      const doc = api.getDocument();
      const conds = api.state.conditions.map((c) => c.kind);
      return { errors: r.errors, conds };
    });
    check('平行/垂直关系记录成功', rel.errors.length === 0 && rel.conds.includes('parallel') && rel.conds.includes('perpendicular'),
      JSON.stringify(rel));

    const cross = await page.evaluate(() => {
      const api = window.GeoApp;
      api.executeText('point G 2 -2\npoint H 2 2\nline GH\nintersection I AB GH', {});
      return { errors: api.executeText('', {}).errors, I: api.getPositions().I, type: api.state.points.get('I') && api.state.points.get('I').type };
    });
    check('交点坐标正确', cross.I && Math.abs(cross.I.x - 2) < 1e-9 && Math.abs(cross.I.y) < 1e-9,
      JSON.stringify(cross));
    check('交点记录为派生点', cross.type === 'inter');

    const par = await page.evaluate(() => {
      const api = window.GeoApp;
      return api.executeText('point J 0 4\npoint K 4 4\nline JK\nintersection L AB JK', {}).errors;
    });
    check('平行线交点明确报错', par.length === 1 && /平行|没有交点/.test(par[0].error), JSON.stringify(par));

    /* ---------- 推荐系统 ---------- */
    await page.locator('[data-mode="recommend"]').click();
    await page.waitForTimeout(250);
    const recCount = await page.locator('.rec-card').count();
    check('推荐列表非空且带理由', recCount > 0, String(recCount));
    const beforeRec = await page.evaluate(() => window.GeoApp.state.shapes.length + window.GeoApp.state.conditions.length);
    await page.locator('[data-run-rec="0"]').click();
    await page.waitForTimeout(250);
    const afterRec = await page.evaluate(() => window.GeoApp.state.shapes.length + window.GeoApp.state.conditions.length);
    check('推荐可一键执行', afterRec > beforeRec, `${beforeRec} -> ${afterRec}`);

    /* ---------- 撤销 / 重做 ---------- */
    const historyBefore = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#undoBtn').click();
    await page.waitForTimeout(150);
    const undone = await page.evaluate(() => ({
      shapes: window.GeoApp.state.shapes.length + window.GeoApp.state.conditions.length,
      canRedo: window.GeoApp.canRedo()
    }));
    await page.locator('#redoBtn').click();
    await page.waitForTimeout(150);
    const redone = await page.evaluate(() => window.GeoApp.state.shapes.length + window.GeoApp.state.conditions.length);
    check('撤销恢复几何模型', undone.shapes < afterRec && undone.canRedo, JSON.stringify(undone));
    check('重做恢复操作', redone === afterRec, `${redone} vs ${afterRec}`);
    check('构造历史记录增长', (await page.evaluate(() => window.GeoApp.history().length)) >= historyBefore);

    /* ---------- 测试 8 命令与引导得到等价文档 ---------- */
    const commandDoc = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 6 0\npoint C 3 4\ntriangle ABC', {});
      const doc = api.getDocument();
      return {
        points: doc.objects.filter((o) => o.kind === 'point').map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y, refs: o.refs })),
        shapes: doc.objects.filter((o) => o.kind === 'shape').map((o) => ({ type: o.shapeType, refs: o.refs, params: o.params })),
        constraints: doc.constraints.map((c) => ({ type: c.type, refs: c.refs, value: c.value }))
      };
    });

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="guide"]').click();
    async function makePoint(name, x, y) {
      await page.locator('[data-guide-op="point"]').click();
      await page.locator('[data-guide-key="name"]').fill(name);
      await page.locator('[data-guide-action="next"]').click();
      await page.locator('[data-guide-key="x"]').fill(String(x));
      await page.locator('[data-guide-action="next"]').click();
      await page.locator('[data-guide-key="y"]').fill(String(y));
      await page.locator('[data-guide-action="finish"]').click();
      await page.waitForTimeout(80);
    }
    await makePoint('A', 0, 0);
    await makePoint('B', 6, 0);
    await makePoint('C', 3, 4);
    await page.locator('[data-guide-op="triangle"]').click();
    await page.locator('#guideSession select[data-guide-key="a"]').selectOption('A');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession select[data-guide-key="b"]').selectOption('B');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession select[data-guide-key="c"]').selectOption('C');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(200);
    const guideDoc = await page.evaluate(() => {
      const doc = window.GeoApp.getDocument();
      return {
        points: doc.objects.filter((o) => o.kind === 'point').map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y, refs: o.refs })),
        shapes: doc.objects.filter((o) => o.kind === 'shape').map((o) => ({ type: o.shapeType, refs: o.refs, params: o.params })),
        constraints: doc.constraints.map((c) => ({ type: c.type, refs: c.refs, value: c.value }))
      };
    });
    check('命令与引导得到等价 GeometryDocument', JSON.stringify(commandDoc) === JSON.stringify(guideDoc),
      JSON.stringify({ commandDoc, guideDoc }));

    /* ---------- 引导圆与取消/上一步 ---------- */
    await page.locator('[data-guide-op="circle"]').click();
    await page.locator('#guideSession select[data-guide-key="center"]').selectOption('A');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('[data-guide-action="prev"]').click();
    check('引导支持上一步', (await page.locator('#guideSession select[data-guide-key="center"]').count()) === 1);
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession input[data-guide-key="radius"]').fill('3');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(150);
    check('引导创建圆', await page.evaluate(() => window.GeoApp.state.shapes.some((s) => s.type === 'circle')),
      JSON.stringify(await page.evaluate(() => window.GeoApp.state.shapes)));

    /* ---------- 引导：角平分线与定长约束 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point V 0 0\npoint A 4 0\npoint B 0 4', {});
    });
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="guide"]').click();
    await page.locator('[data-guide-op="bisector"]').click();
    await page.locator('#guideSession select[data-guide-key="v"]').selectOption('V');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession select[data-guide-key="a"]').selectOption('A');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession select[data-guide-key="b"]').selectOption('B');
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession input[data-guide-key="name"]').fill('P');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(250);
    const bisector = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.values()].map((p) => ({ name: p.name, type: p.type })),
      positions: window.GeoApp.getPositions(),
      rays: window.GeoApp.state.shapes.filter((s) => s.type === 'ray').map((s) => [s.a, s.b]),
      last: window.GeoApp.lastActionBatch()
    }));
    check('引导角平分线生成派生点与射线',
      bisector.points.some((p) => p.name === 'P' && p.type === 'bisectorPt') &&
      Math.abs((bisector.positions.P || {}).x - Math.SQRT2) < 1e-6 &&
      Math.abs((bisector.positions.P || {}).y - Math.SQRT2) < 1e-6 &&
      bisector.rays.some((r) => r[0] === 'V' && r[1] === 'P') &&
      bisector.last && bisector.last.actions.some((a) => a.type === 'createBisectorPoint'),
      JSON.stringify(bisector));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\nsegment AB', {});
    });
    await page.locator('[data-guide-op="distance"]').click();
    await page.locator('[data-guide-action="next"]').click();
    await page.locator('#guideSession input[data-guide-key="value"]').fill('5');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(250);
    const distanceGuide = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind, a: c.a, b: c.b, value: c.value })),
      positions: window.GeoApp.getPositions()
    }));
    const dAB = distanceGuide.positions.A && distanceGuide.positions.B
      ? Math.hypot(distanceGuide.positions.B.x - distanceGuide.positions.A.x, distanceGuide.positions.B.y - distanceGuide.positions.A.y)
      : -1;
    check('引导定长约束生效',
      distanceGuide.conds.some((c) => c.kind === 'length' && c.a === 'A' && c.b === 'B' && Math.abs(c.value - 5) < 1e-9) &&
      Math.abs(dAB - 5) < 0.01,
      JSON.stringify({ distanceGuide, dAB }));

    /* ---------- 引导：严格对象类型 ---------- */
    const strictGuide = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText(
        'point A 0 0\npoint B 4 0\npoint C 0 3\npoint D 4 3\npoint E -2 1\npoint F 2 1\npoint G 0 -2\npoint H 0 2\n' +
        'segment AB\nsegment CD\nline EF\nray GH',
        {}
      );
      const doc = api.getDocument();
      const vals = (list) => list.map((x) => x.value).sort();
      return {
        finite: vals(window.GeoGuide.finiteSegmentsOf(doc)),
        lines: vals(window.GeoGuide.linesOf(doc)),
        rays: vals(window.GeoGuide.raysOf(doc)),
        lineLike: vals(window.GeoGuide.lineLikeOf(doc))
      };
    });
    check('引导严格区分线段、直线、射线',
      JSON.stringify(strictGuide.finite) === JSON.stringify(['AB', 'CD']) &&
      JSON.stringify(strictGuide.lines) === JSON.stringify(['EF']) &&
      JSON.stringify(strictGuide.rays) === JSON.stringify(['GH']) &&
      ['AB', 'CD', 'EF', 'GH'].every((v) => strictGuide.lineLike.includes(v)),
      JSON.stringify(strictGuide));

    /* ---------- 自动补全 ---------- */
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('[data-mode="command"]').click();
    await page.locator('#cmdInput').fill('poi');
    await page.keyboard.press('Control+Space');
    await page.waitForTimeout(150);
    check('自动补全列表出现', await page.locator('#cmdAuto').isVisible());
    const firstAuto = await page.locator('.cmd-auto-item').first().textContent();
    await page.keyboard.press('Tab');
    const autoValue = await page.locator('#cmdInput').inputValue();
    check('补全可插入命令', /point/.test(autoValue), `${firstAuto} => ${autoValue}`);

    /* ---------- 程序代码 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3\nmidpoint D AB\nfoot E C AB\nsegment AB\nsegment CE\ncircle A 2', {});
    });
    await page.locator('[data-dock="code"]').click();
    await page.waitForTimeout(300);
    const code = await page.locator('#codeView').textContent();
    check('程序代码包含完整 Python 结构', /import math/.test(code) && /def main\(\)/.test(code) && /plt\.show\(\)/.test(code));
    check('代码包含派生中点与垂足', /D = \(\(A\[0\] \+ B\[0\]\)/.test(code) && /E = _foot\(C, A, B\)/.test(code));
    check('代码生成无失败提示', !/代码生成失败/.test(code));

    /* ---------- 构造历史标签 ---------- */
    await page.locator('[data-dock="history"]').click();
    await page.waitForTimeout(150);
    check('构造历史可查看', (await page.locator('.history-row').count()) >= 2);

    /* ---------- 项目导入 ---------- */
    const roundTrip = await page.evaluate(() => {
      const api = window.GeoApp;
      const doc = api.getDocument();
      const snap = api.snapshot();
      const before = [...api.state.points.keys()].sort().join('');
      api.newProject();
      const res = api.loadProjectData(JSON.stringify({ document: doc, snapshot: snap }));
      return { ok: res.ok, error: res.error, before, after: [...api.state.points.keys()].sort().join('') };
    });
    check('JSON 项目导入恢复几何', roundTrip.ok && roundTrip.before === roundTrip.after, JSON.stringify(roundTrip));

    const invalidImport = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.applyPreset('median');
      const before = [...api.state.points.keys()].sort().join('');
      const brokenJson = api.loadProjectData('{invalid json');
      const wrongFormat = api.loadProjectData({ format: 'other' });
      return {
        before,
        after: [...api.state.points.keys()].sort().join(''),
        broken: brokenJson.ok,
        wrong: wrongFormat.ok
      };
    });
    check('非法项目导入被拒绝且不破坏当前几何',
      !invalidImport.broken && !invalidImport.wrong && invalidImport.before === invalidImport.after,
      JSON.stringify(invalidImport));

    const [projectDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => window.GeoApp.exportProject())
    ]);
    const projectFile = await projectDownload.path();
    const projectPayload = projectFile
      ? JSON.parse(fs.readFileSync(projectFile, 'utf8'))
      : null;
    check('项目可导出为标准 JSON',
      /\.json$/.test(projectDownload.suggestedFilename()) &&
      projectPayload && projectPayload.format === 'nl2geometry' &&
      projectPayload.document && Array.isArray(projectPayload.document.objects) &&
      projectPayload.document.objects.length > 0 &&
      projectPayload.snapshot && Array.isArray(projectPayload.snapshot.points) &&
      projectPayload.snapshot.points.length > 0,
      JSON.stringify({
        name: projectDownload.suggestedFilename(),
        objects: projectPayload && projectPayload.document ? projectPayload.document.objects.length : -1
      }));

    /* ---------- 动态垂足 ---------- */
    const foot = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint P free 0 3\nfoot D P AB', {});
      const before = api.getPositions().D;
      api.state.points.get('P').x = 2;
      api.state.points.get('P').y = 4;
      api.refresh();
      return { before, after: api.getPositions().D };
    });
    check('垂足随基础点自动更新', Math.abs(foot.after.x - 2) < 1e-9 && Math.abs(foot.after.y) < 1e-9,
      JSON.stringify(foot));

    /* ---------- 拖动、依赖更新与验证状态 ---------- */
    async function pointScreen(name) {
      return page.evaluate((pointName) => {
        const api = window.GeoApp;
        const v = api.getPositions()[pointName];
        const stage = document.getElementById('stage');
        const rect = stage.getBoundingClientRect();
        const s = api.state;
        return {
          x: rect.left + stage.clientWidth / 2 + (v.x - s.view.cx) * s.view.scale,
          y: rect.top + stage.clientHeight / 2 - (v.y - s.view.cy) * s.view.scale
        };
      }, name);
    }

    async function dragPointBy(name, dx, dy) {
      const p = await pointScreen(name);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x + dx, p.y + dy, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(280);
    }

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.state.settings.angleSnap = false;
      api.executeText('点 A (-4,-2)\n点 B (4,-2)\n动点 C (0,-2)\n三角形 ABC\n中点 M AC', {});
    });
    await page.waitForTimeout(250);
    const dragBefore = await page.evaluate(() => ({
      C: window.GeoApp.getPositions().C,
      M: window.GeoApp.getPositions().M,
      status: window.GeoApp.validation().status,
      panel: document.getElementById('validationPanel').textContent,
      scale: window.GeoApp.state.view.scale
    }));
    check('拖动前共线三角形检测为冲突',
      dragBefore.status === 'conflict' && /存在冲突/.test(dragBefore.panel),
      JSON.stringify(dragBefore));

    await dragPointBy('C', 0, -3 * dragBefore.scale);
    const dragAfter = await page.evaluate(() => ({
      C: window.GeoApp.getPositions().C,
      M: window.GeoApp.getPositions().M,
      status: window.GeoApp.validation().status,
      panel: document.getElementById('validationPanel').textContent,
      draggable: window.GeoApp.isDraggablePoint('C'),
      history: window.GeoApp.history().length
    }));
    check('拖动自由点后依赖中点更新且验证状态刷新',
      dragAfter.draggable &&
      dragAfter.C.y > dragBefore.C.y + 1 &&
      Math.abs(dragAfter.M.y - (dragBefore.M.y + (dragAfter.C.y - dragBefore.C.y) / 2)) < 1e-6 &&
      dragAfter.status !== 'conflict' &&
      !/存在冲突/.test(dragAfter.panel),
      JSON.stringify({ dragBefore, dragAfter }));

    await page.evaluate(() => window.GeoApp.undo());
    await page.waitForTimeout(220);
    const dragUndo = await page.evaluate(() => ({
      C: window.GeoApp.getPositions().C,
      status: window.GeoApp.validation().status,
      panel: document.getElementById('validationPanel').textContent
    }));
    check('撤销拖动恢复几何与验证状态',
      Math.abs(dragUndo.C.y - dragBefore.C.y) < 1e-6 &&
      dragUndo.status === 'conflict' && /存在冲突/.test(dragUndo.panel),
      JSON.stringify(dragUndo));

    await page.evaluate(() => window.GeoApp.redo());
    await page.waitForTimeout(220);
    const dragRedo = await page.evaluate(() => ({
      C: window.GeoApp.getPositions().C,
      status: window.GeoApp.validation().status
    }));
    check('重做拖动重新验证几何',
      Math.abs(dragRedo.C.y - dragAfter.C.y) < 1e-6 &&
      dragRedo.status !== 'conflict',
      JSON.stringify(dragRedo));

    /* ---------- 拖动过程不逐帧验证，松手后统一验证 ---------- */
    const dragCalcBefore = await page.evaluate(() => window.GeoApp.validation().updatedAt);
    const cScreen = await pointScreen('C');
    await page.mouse.move(cScreen.x, cScreen.y);
    await page.mouse.down();
    await page.mouse.move(cScreen.x + 2, cScreen.y - 24, { steps: 6 });
    await page.waitForTimeout(300);   // 旧实现会在 140ms 后触发一次完整验证
    const dragCalcMid = await page.evaluate(() => window.GeoApp.validation().updatedAt);
    await page.mouse.up();
    await page.waitForTimeout(320);
    const dragCalcAfter = await page.evaluate(() => window.GeoApp.validation().updatedAt);
    check('拖动过程中不执行完整验证，松手后统一验证',
      dragCalcMid === dragCalcBefore && dragCalcAfter > dragCalcBefore,
      JSON.stringify({ before: dragCalcBefore, mid: dragCalcMid, after: dragCalcAfter }));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (4,0)\n动点 P 在 AB 上', {});
    });
    await page.waitForTimeout(220);
    const segScale = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('P', 1.2 * segScale, 0);
    const segDrag = await page.evaluate(() => ({
      P: window.GeoApp.getPositions().P,
      type: window.GeoApp.state.points.get('P').type,
      draggable: window.GeoApp.isDraggablePoint('P'),
      status: window.GeoApp.validation().status
    }));
    check('线段动点只能沿线段拖动',
      segDrag.draggable && segDrag.type === 'onSeg' &&
      Math.abs(segDrag.P.y) < 1e-6 && segDrag.P.x >= 0 && segDrag.P.x <= 4 &&
      segDrag.status === 'underconstrained',
      JSON.stringify(segDrag));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 O (0,0)\n圆 O 3\n动点 P 在圆 O 上', {});
    });
    await page.waitForTimeout(220);
    const circleScale = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('P', 0, -1.5 * circleScale);
    const circleDrag = await page.evaluate(() => {
      const api = window.GeoApp;
      const O = api.getPositions().O;
      const P = api.getPositions().P;
      return {
        distance: Math.hypot(P.x - O.x, P.y - O.y),
        type: api.state.points.get('P').type,
        draggable: api.isDraggablePoint('P'),
        status: api.validation().status
      };
    });
    check('圆周动点保持圆半径约束',
      circleDrag.draggable && circleDrag.type === 'onCircle' &&
      Math.abs(circleDrag.distance - 3) < 1e-6 &&
      circleDrag.status === 'underconstrained',
      JSON.stringify(circleDrag));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)\nAB=3', {});
    });
    await page.waitForTimeout(220);
    const constrainedScale = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('B', 0, -1.5 * constrainedScale);
    const constrainedDrag = await page.evaluate(() => {
      const api = window.GeoApp;
      const A = api.getPositions().A;
      const B = api.getPositions().B;
      return {
        distance: Math.hypot(B.x - A.x, B.y - A.y),
        type: api.state.points.get('B').type,
        draggable: api.isDraggablePoint('B'),
        status: api.validation().status
      };
    });
    check('受限派生点拖动后仍满足定长约束',
      constrainedDrag.draggable && constrainedDrag.type === 'dist' &&
      Math.abs(constrainedDrag.distance - 3) < 1e-6 &&
      constrainedDrag.status === 'underconstrained',
      JSON.stringify(constrainedDrag));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (4,0)\n动点 P (0,3)\n中点 M AB', {});
    });
    await page.waitForTimeout(220);
    const derivedBefore = await page.evaluate(() => ({
      M: window.GeoApp.getPositions().M,
      midpointDraggable: window.GeoApp.isDraggablePoint('M'),
      freeDraggable: window.GeoApp.isDraggablePoint('P'),
      history: window.GeoApp.history().length
    }));
    const derivedScale = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('M', 1.2 * derivedScale, -1.2 * derivedScale);
    const derivedAfter = await page.evaluate(() => ({
      M: window.GeoApp.getPositions().M,
      history: window.GeoApp.history().length
    }));
    check('唯一确定的派生点不能被直接拖动',
      !derivedBefore.midpointDraggable && derivedBefore.freeDraggable &&
      Math.abs(derivedAfter.M.x - derivedBefore.M.x) < 1e-9 &&
      Math.abs(derivedAfter.M.y - derivedBefore.M.y) < 1e-9 &&
      derivedAfter.history === derivedBefore.history,
      JSON.stringify({ derivedBefore, derivedAfter }));

    /* ---------- 统一 Action 入口 ---------- */
    const actionTypes = await page.evaluate(() => window.GeoApp.actionTypes());
    check('Action 注册表包含主要构造类型',
      ['createPoint', 'createSegment', 'createPolygon', 'createCircle', 'createMidpoint',
        'createFoot', 'createBisectorPoint', 'setDistance', 'setAngle', 'movePoint',
        'inscribed306090', 'chordPerpendicular']
        .every((t) => actionTypes.includes(t)), JSON.stringify(actionTypes));

    const parsedTypes = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const parsed = api.parseText('point A 0 0\npoint B 4 0\nsegment AB\nmidpoint D AB');
      const types = api.actionTypes();
      return {
        errors: parsed.errors,
        actions: parsed.actions.map((a) => a.type),
        allRegistered: parsed.actions.every((a) => types.includes(a.type))
      };
    });
    check('DSL 产出的 Action 全部已注册', parsedTypes.errors.length === 0 && parsedTypes.allRegistered,
      JSON.stringify(parsedTypes));

    const actionPreflight = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const before = { points: api.state.points.size, shapes: api.state.shapes.length };
      const result = api.executeActions([
        { type: 'notARealAction' },
        { type: 'createPoint', name: 'Z', x: 0, y: 0 }
      ], {});
      const last = api.lastActionBatch();
      return {
        before,
        after: { points: api.state.points.size, shapes: api.state.shapes.length },
        errors: result.errors,
        preflight: !!result.preflight,
        changed: result.changed,
        lastPreflight: !!(last && last.preflight)
      };
    });
    check('未知 Action 在执行前被拦截且不改变状态',
      actionPreflight.preflight && actionPreflight.lastPreflight &&
      !actionPreflight.changed &&
      actionPreflight.errors.length === 1 &&
      /未知 Action/.test(actionPreflight.errors[0].error) &&
      JSON.stringify(actionPreflight.before) === JSON.stringify(actionPreflight.after),
      JSON.stringify(actionPreflight));

    const runtimeCore = await page.evaluate(() => {
      const core = window.GeoCore;
      const api = window.GeoApp;
      const original = {
        midpoint: core.midpoint,
        footOfPerpendicular: core.footOfPerpendicular,
        lineIntersection: core.lineIntersection,
        angleDeg: core.angleDeg,
        dist: core.dist,
        polygonArea: core.polygonArea,
        polygonPerimeter: core.polygonPerimeter
      };
      const calls = { midpoint: 0, foot: 0, line: 0, angle: 0, dist: 0, area: 0, perimeter: 0 };
      try {
        core.midpoint = (...args) => { calls.midpoint++; return original.midpoint(...args); };
        core.footOfPerpendicular = (...args) => { calls.foot++; return original.footOfPerpendicular(...args); };
        core.lineIntersection = (...args) => { calls.line++; return original.lineIntersection(...args); };
        core.angleDeg = (...args) => { calls.angle++; return original.angleDeg(...args); };
        core.dist = (...args) => { calls.dist++; return original.dist(...args); };
        core.polygonArea = (...args) => { calls.area++; return original.polygonArea(...args); };
        core.polygonPerimeter = (...args) => { calls.perimeter++; return original.polygonPerimeter(...args); };
        api.newProject();
        api.executeText(
          'point A 0 0\npoint B 4 0\npoint C 0 3\nmidpoint D AB\nfoot E C AB\n' +
          'point F 2 1\nsegment AB\nline CF\nintersection G AB CF\ntriangle ABC\nshowangle BAC',
          {}
        );
        window.__geo.computePositions();
        api.state.marks.lengths.add('A|B');
        api.refresh();
        const poly = api.state.shapes.find((s) => s.type === 'polygon');
        if (poly) {
          api.state.selection = { kind: 'shape', id: poly.id };
          api.refresh();
        }
        return calls;
      } finally {
        core.midpoint = original.midpoint;
        core.footOfPerpendicular = original.footOfPerpendicular;
        core.lineIntersection = original.lineIntersection;
        core.angleDeg = original.angleDeg;
        core.dist = original.dist;
        core.polygonArea = original.polygonArea;
        core.polygonPerimeter = original.polygonPerimeter;
      }
    });
    check('浏览器运行时调用统一 GeoCore 算法',
      runtimeCore.midpoint > 0 && runtimeCore.foot > 0 && runtimeCore.line > 0 &&
      runtimeCore.angle > 0 && runtimeCore.dist > 0 &&
      runtimeCore.area > 0 && runtimeCore.perimeter > 0,
      JSON.stringify(runtimeCore));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.waitForTimeout(150);
    const canvasPoints = await page.evaluate(() => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const view = window.GeoApp.state.view;
      const toScreen = (x, y) => ({
        x: rect.left + (x - view.cx) * view.scale + rect.width / 2,
        y: rect.top + rect.height / 2 - (y - view.cy) * view.scale
      });
      return [toScreen(-4, -2), toScreen(4, -2), toScreen(0, 3)];
    });
    await page.locator('[data-create="point"]').click();
    for (const p of canvasPoints) await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(200);
    await page.locator('[data-create="polygon"]').click();
    for (const p of canvasPoints) await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    const canvasInfo = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      positions: window.GeoApp.getPositions(),
      shapes: window.GeoApp.state.shapes.map((s) => ({ type: s.type, pts: s.pts })),
      last: window.GeoApp.lastActionBatch()
    }));
    check('画布操作通过 Action 创建多边形',
      canvasInfo.points.join('') === 'ABC' &&
      canvasInfo.shapes.some((s) => s.type === 'polygon' && s.pts.join('') === 'ABC') &&
      canvasInfo.last && canvasInfo.last.actions.some((a) => a.type === 'createPolygon'),
      JSON.stringify(canvasInfo));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A -4 -2\npoint B 4 -2\npoint C 0 3\ntriangle ABC', {});
    });
    await page.waitForTimeout(200);
    const commandInfo = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      positions: window.GeoApp.getPositions(),
      shapes: window.GeoApp.state.shapes.map((s) => ({ type: s.type, pts: s.pts }))
    }));
    const sameGeometry = canvasInfo.points.join('') === commandInfo.points.join('') &&
      canvasInfo.shapes.length === commandInfo.shapes.length &&
      commandInfo.points.every((n) => {
        const cp = commandInfo.positions[n];
        const canvasP = canvasInfo.positions[n];
        return cp && canvasP && Math.abs(cp.x - canvasP.x) < 1e-3 && Math.abs(cp.y - canvasP.y) < 1e-3;
      }) &&
      canvasInfo.shapes[0].type === commandInfo.shapes[0].type &&
      canvasInfo.shapes[0].pts.join('') === commandInfo.shapes[0].pts.join('');
    check('画布入口与命令入口得到等价图形', sameGeometry,
      JSON.stringify({ canvasInfo, commandInfo }));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    await page.locator('#nlInput').fill('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(200);
    const nlPreviewText = await page.locator('#nlPreview').textContent();
    check('自然语言预览显示已识别对象与条件',
      /已识别对象/.test(nlPreviewText) && /已识别条件/.test(nlPreviewText) &&
      /弦 AB/.test(nlPreviewText) && /AB = 2√5/.test(nlPreviewText),
      nlPreviewText);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const nlBatch = await page.evaluate(() => ({
      last: window.GeoApp.lastActionBatch(),
      points: [...window.GeoApp.state.points.keys()],
      errors: [...document.querySelectorAll('#nlPreview .err')].map((x) => x.textContent)
    }));
    check('自然语言应用通过统一 Action 入口',
      nlBatch.last && nlBatch.last.actions.length === 1 &&
      nlBatch.last.actions[0].type === 'chordPerpendicular' &&
      nlBatch.points.length === 5,
      JSON.stringify(nlBatch));

    const nlDoc = await page.evaluate(() => ({
      points: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'point')
        .map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y })),
      shapes: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'shape')
        .map((o) => ({ type: o.shapeType, refs: o.refs })),
      constraints: window.GeoApp.getDocument().constraints.map((c) => c.type)
    }));
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('垂径3,2√5', {});
    });
    await page.waitForTimeout(200);
    const commandChordDoc = await page.evaluate(() => ({
      points: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'point')
        .map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y })),
      shapes: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'shape')
        .map((o) => ({ type: o.shapeType, refs: o.refs })),
      constraints: window.GeoApp.getDocument().constraints.map((c) => c.type)
    }));
    const sameNlGeometry = nlDoc.points.length === commandChordDoc.points.length &&
      nlDoc.points.every((p, i) => {
        const q = commandChordDoc.points[i];
        const coordOk = (!Number.isFinite(p.x) && !Number.isFinite(q.x)) ||
          (Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9);
        return q && p.name === q.name && p.type === q.type && coordOk;
      }) &&
      JSON.stringify(nlDoc.shapes) === JSON.stringify(commandChordDoc.shapes) &&
      JSON.stringify(nlDoc.constraints) === JSON.stringify(commandChordDoc.constraints);
    check('自然语言入口与命令入口得到等价弦垂径', sameNlGeometry,
      JSON.stringify({ nlDoc, commandChordDoc }));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('在△ABC中，AB=5，圆O与AB相切。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const blockerPreview = await page.locator('#nlPreview').textContent();
    check('未识别条件会显示并阻止应用',
      /未识别内容/.test(blockerPreview) && /切/.test(blockerPreview) &&
      !(await page.locator('#nlApplyBtn').isEnabled()), blockerPreview);

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('在△ABC中，AB=5，求阴影面积。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const warningEnabled = await page.locator('#nlApplyBtn').isEnabled();
    const warningPreview = await page.locator('#nlPreview').textContent();
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const warningStatus = await page.locator('#nlStatus').textContent();
    const warningPoints = await page.evaluate(() => window.GeoApp.state.points.size);
    check('非条件性未识别内容会警告但允许构造',
      warningEnabled && /未识别内容/.test(warningPreview) && /面积/.test(warningPreview) &&
      warningPoints >= 3 && /未处理/.test(warningStatus),
      JSON.stringify({ warningEnabled, warningPreview, warningStatus, warningPoints }));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('在△ABC中，AB=5，BC=5，AC=5。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const atomicEnabled = await page.locator('#nlApplyBtn').isEnabled();
    const atomicStatusBefore = await page.evaluate(() => window.GeoApp.validation().status);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(300);
    const atomic = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      shapes: window.GeoApp.state.shapes.length,
      last: window.GeoApp.lastActionBatch(),
      validation: window.GeoApp.validation().status
    }));
    const atomicStatus = await page.locator('#nlStatus').textContent();
    check('自然语言整批失败会完整回滚',
      atomicEnabled && atomic.points.length === 0 && atomic.shapes === 0 &&
      atomic.last && atomic.last.rolledBack && /回滚/.test(atomicStatus),
      JSON.stringify({ atomicEnabled, atomic, atomicStatus }));
    check('原子回滚后验证状态与回滚前一致',
      atomic.validation === atomicStatusBefore,
      JSON.stringify({ before: atomicStatusBefore, after: atomic.validation }));

    /* ---------- 原子回滚：对象 / 约束 / 历史 / 选择都不留残留 ---------- */
    const rollbackState = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (1,0)\n点 C (0,1)\n点 D (1,1)\n线段 AB\n线段 CD', {});
      api.state.selection = { kind: 'point', name: 'A' };
      const capture = () => ({
        points: [...api.state.points.keys()].sort().join(''),
        conditions: api.state.conditions.length,
        history: api.history().length,
        selection: JSON.stringify(api.state.selection)
      });
      const before = capture();
      const res = api.executeActions([
        { type: 'createPoint', name: 'Z', x: 5, y: 5 },
        { type: 'createIntersection', name: 'E', a: 'A', b: 'B', c: 'C', d: 'D' }
      ], { label: '平行线交点（应失败）' });
      return {
        before,
        rolledBack: !!res.rolledBack,
        errors: res.errors.map((item) => item.error),
        after: capture()
      };
    });
    check('原子回滚恢复对象、约束、历史与选择状态',
      rollbackState.rolledBack &&
      rollbackState.errors.some((msg) => /平行|重合/.test(msg)) &&
      JSON.stringify(rollbackState.before) === JSON.stringify(rollbackState.after),
      JSON.stringify(rollbackState));

    /* ---------- 普通执行入口不能执行 legacy Action ---------- */
    const legacyExecBlocked = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (1,0)', {});
      const capture = () => ({
        points: [...api.state.points.keys()].sort().join(''),
        conditions: api.state.conditions.length,
        history: api.history().length
      });
      const before = capture();
      const res = api.executeActions([{
        type: 'legacy',
        command: '三角形ABC',
        compat: 'legacy-migration'
      }], { label: '手工 legacy' });
      return {
        before,
        changed: !!res.changed,
        errors: res.errors.map((item) => item.error),
        after: capture()
      };
    });
    check('普通执行入口无法执行 legacy Action 且画布不变',
      legacyExecBlocked.errors.some((msg) => /legacy Action 已被禁用/.test(msg)) &&
      !legacyExecBlocked.changed &&
      JSON.stringify(legacyExecBlocked.before) === JSON.stringify(legacyExecBlocked.after),
      JSON.stringify(legacyExecBlocked));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，D是AB中点，连接CD');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const nlGenericBatch = await page.evaluate(() => ({
      last: window.GeoApp.lastActionBatch(),
      doc: {
        points: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'point')
          .map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y })),
        shapes: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'shape')
          .map((o) => ({ type: o.shapeType, refs: o.refs })),
        constraints: window.GeoApp.getDocument().constraints.map((c) => c.type)
      }
    }));
    const nlGenericTypes = nlGenericBatch.last ? nlGenericBatch.last.actions.map((a) => a.type) : [];
    check('自然语言通用构造不再使用 legacy Action',
      nlGenericTypes.includes('createPolygon') && nlGenericTypes.includes('createMidpoint') &&
      nlGenericTypes.includes('createSegment') && !nlGenericTypes.includes('legacy'),
      JSON.stringify(nlGenericTypes));

    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.executeText('三角形 ABC\n中点 D AB\n线段 CD', {});
    });
    await page.waitForTimeout(250);
    const commandGenericDoc = await page.evaluate(() => ({
      points: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'point')
        .map((o) => ({ name: o.name, type: o.pointType, x: o.params.x, y: o.params.y })),
      shapes: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'shape')
        .map((o) => ({ type: o.shapeType, refs: o.refs })),
      constraints: window.GeoApp.getDocument().constraints.map((c) => c.type)
    }));
    check('自然语言通用构造与命令入口得到等价 GeometryDocument',
      JSON.stringify(nlGenericBatch.doc) === JSON.stringify(commandGenericDoc),
      JSON.stringify({ nl: nlGenericBatch.doc, command: commandGenericDoc }));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('在△ABC中，AB=5，∠B=60°。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const givenAngle = await page.evaluate(() => ({
      types: (window.GeoApp.lastActionBatch() || { actions: [] }).actions.map((a) => a.type),
      conditions: window.GeoApp.state.conditions.map((c) => c.kind),
      constraints: window.GeoApp.getDocument().constraints.map((c) => c.type)
    }));
    check('自然语言已知角通过显式 Action 执行',
      givenAngle.types.includes('setGivenAngle') && !givenAngle.types.includes('legacy') &&
      givenAngle.conditions.includes('givenAngle') && givenAngle.constraints.includes('given-angle'),
      JSON.stringify(givenAngle));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('正方形ABCD');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const nlSquare = await page.evaluate(() => ({
      types: (window.GeoApp.lastActionBatch() || { actions: [] }).actions.map((a) => a.type),
      shapes: window.GeoApp.getDocument().objects.filter((o) => o.kind === 'shape')
        .map((o) => o.shapeType),
      points: window.GeoApp.state.points.size
    }));
    check('自然语言特殊图形通过显式 setShape 执行',
      nlSquare.types.includes('setShape') && !nlSquare.types.includes('legacy') &&
      nlSquare.shapes.includes('polygon') && nlSquare.points === 4,
      JSON.stringify(nlSquare));

    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.applyPreset('median');
    });
    await page.waitForTimeout(200);
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    await page.locator('#nlClear').check();
    await page.locator('#nlInput').fill('正方形ABCD');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const nlClearResult = await page.evaluate(() => ({
      points: window.GeoApp.state.points.size,
      shapes: window.GeoApp.state.shapes.length,
      shapeTypes: window.GeoApp.getDocument().objects
        .filter((o) => o.kind === 'shape').map((o) => o.shapeType),
      errors: (window.GeoApp.lastActionBatch() || { errors: [] }).errors.length
    }));
    check('自然语言勾选清空后只保留新构造',
      nlClearResult.points === 4 && nlClearResult.shapes === 1 &&
      nlClearResult.shapeTypes.includes('polygon') && nlClearResult.errors === 0,
      JSON.stringify(nlClearResult));
    await page.locator('#nlClear').uncheck();

    /* ---------- 第六阶段：教学示例与讲义导出 ---------- */
    const newPresets = await page.evaluate(() => {
      const keys = ['paraDiag', 'thalesCircle', 'isoAltitude', 'rightMedian'];
      const out = {};
      for (const key of keys) {
        window.GeoApp.newProject();
        window.GeoApp.applyPreset(key);
        const s = window.GeoApp.state;
        out[key] = { points: s.points.size, shapes: s.shapes.length, conditions: s.conditions.length };
      }
      return out;
    });
    check('示例：平行四边形对角线', newPresets.paraDiag.points === 5 && newPresets.paraDiag.shapes === 3,
      JSON.stringify(newPresets.paraDiag));
    check('示例：直径与圆周角', newPresets.thalesCircle.points === 4 && newPresets.thalesCircle.shapes === 4,
      JSON.stringify(newPresets.thalesCircle));
    check('示例：等腰三线合一', newPresets.isoAltitude.points === 4 && newPresets.isoAltitude.shapes === 2,
      JSON.stringify(newPresets.isoAltitude));
    check('示例：斜边中线', newPresets.rightMedian.points === 4 && newPresets.rightMedian.shapes === 2,
      JSON.stringify(newPresets.rightMedian));

    const presetAudit = await page.evaluate(() => {
      const keys = Object.keys(window.GeoPresets.PRESETS);
      const out = [];
      for (const key of keys) {
        window.GeoApp.newProject();
        window.GeoApp.applyPreset(key);
        const last = window.GeoApp.lastActionBatch();
        out.push({
          key,
          types: last ? last.actions.map((a) => a.type) : [],
          errors: last ? last.errors.length : -1,
          points: window.GeoApp.state.points.size
        });
      }
      return out;
    });
    const presetProblems = presetAudit.filter((item) =>
      item.errors !== 0 || item.points <= 0 || item.types.includes('legacy'));
    check('全部内置示例通过显式 Action 执行',
      presetAudit.length === 12 && presetProblems.length === 0,
      JSON.stringify(presetProblems.length ? presetProblems : presetAudit.map((x) => x.key)));

    const splitModules = await page.evaluate(() => ({
      exactOk: window.GeoExact.checkExactNumber('2√3/2').ok,
      exactBad: window.GeoExact.checkExactNumber('√(1/2)').ok,
      categories: window.GeoPresets.PRESET_CATEGORIES.length,
      colors: window.GeoUiMeta.COLORS.length
    }));
    check('拆分模块在浏览器中可用',
      splitModules.exactOk && !splitModules.exactBad &&
      splitModules.categories === 6 && splitModules.colors === 10,
      JSON.stringify(splitModules));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3\ntriangle ABC\nmidpoint D AB\nfoot E C AB\nsegment CE\ndistance AB 4\npoint P free 1 2\nsegment AP\nmidpoint Q AP', {});
    });
    await page.waitForTimeout(250);
    const handoutHtml = await page.evaluate(() => window.GeoApp.buildHandout());
    check('讲义包含尺规步骤、图形与条件',
      /尺规构造步骤/.test(handoutHtml) && handoutHtml.includes('取定点 A') &&
      handoutHtml.includes('垂足为 E') && handoutHtml.includes('约束条件') &&
      handoutHtml.includes('<svg') && handoutHtml.includes('viewBox'),
      handoutHtml.slice(0, 160));
    check('讲义包含可独立运行的 Python 代码',
      handoutHtml.includes('Python 绘图程序') && handoutHtml.includes('matplotlib') && handoutHtml.includes('def main'),
      String(handoutHtml.length));
    await page.locator('#exportHandout').click();
    await page.waitForTimeout(180);
    check('讲义导出对话框打开', await page.locator('#handoutDialog').isVisible());
    await page.locator('#handoutTemplate').selectOption('compact');
    await page.locator('#handoutPrint').uncheck();
    const [handoutDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#handoutExport').click()
    ]);
    const handoutPath = path.join(process.env.TEMP, 'nl2g-e2e-handout.html');
    await handoutDownload.saveAs(handoutPath);
    const handoutSaved = fs.readFileSync(handoutPath, 'utf8');
    check('讲义可下载并离线打开',
      handoutDownload.suggestedFilename().endsWith('-讲义.html') &&
      handoutSaved.includes('<!DOCTYPE html>') && handoutSaved.includes('尺规构造步骤') &&
      handoutSaved.includes('本文件可离线打开'),
      handoutDownload.suggestedFilename());
    check('讲义应用模板与打印选项',
      handoutSaved.includes('<body class="tpl-compact">') && handoutSaved.includes('.tpl-compact') &&
      !handoutSaved.includes('@page'),
      'compact/print');
    check('讲义图形内嵌可交互标记',
      handoutSaved.includes('id="geo-live"') && handoutSaved.includes('data-point') &&
      handoutSaved.includes('var solve = function solve') && handoutSaved.includes('id="geo-reset"'),
      String(handoutSaved.length));

    const livePage = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const liveErrors = [];
    livePage.on('pageerror', (e) => liveErrors.push(e.message));
    livePage.on('console', (m) => { if (m.type() === 'error') liveErrors.push(m.text()); });
    await livePage.goto(pathToFileURL(handoutPath).href, { waitUntil: 'load' });
    await livePage.waitForFunction(() => document.querySelector('#geo-live [data-point="P"]'));
    await livePage.waitForTimeout(200);
    const measureCounts = () => livePage.evaluate(() => ({
      lengths: document.querySelectorAll('#geo-live .measure').length,
      angles: document.querySelectorAll('#geo-live .angle-measure').length
    }));
    const defaultMeasures = await measureCounts();
    check('讲义默认显示给定长度与角度',
      defaultMeasures.lengths >= 1 && defaultMeasures.angles >= 1,
      JSON.stringify(defaultMeasures));
    const abGap = () => livePage.evaluate(() => {
      const centerOf = (name) => {
        const group = document.querySelector('#geo-live [data-point="' + name + '"]');
        const circles = group.querySelectorAll('circle');
        const rect = circles[circles.length - 1].getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      };
      const a = centerOf('A');
      const b = centerOf('B');
      return Math.hypot(a.x - b.x, a.y - b.y);
    });
    const gapBeforeZoom = await abGap();
    await livePage.locator('#geo-zoom-in').click();
    await livePage.waitForTimeout(200);
    const gapAfterZoom = await abGap();
    check('讲义可放大图形', gapAfterZoom > gapBeforeZoom * 1.1, `${gapBeforeZoom} -> ${gapAfterZoom}`);
    await livePage.locator('#geo-fit').click();
    await livePage.waitForTimeout(200);
    const gapAfterFit = await abGap();
    check('讲义适应窗口恢复大小', Math.abs(gapAfterFit - gapBeforeZoom) < Math.max(2, gapBeforeZoom * 0.05),
      `${gapAfterFit} vs ${gapBeforeZoom}`);
    const svgBox = await livePage.locator('#geo-live').boundingBox();
    await livePage.mouse.move(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2);
    await livePage.mouse.wheel(0, -240);
    await livePage.waitForTimeout(200);
    const gapAfterWheel = await abGap();
    check('讲义滚轮可缩放图形', gapAfterWheel > gapBeforeZoom * 1.1, `${gapBeforeZoom} -> ${gapAfterWheel}`);
    await livePage.locator('#geo-fit').click();
    await livePage.waitForTimeout(200);
    const pointCenter = (name) => livePage.evaluate((pointName) => {
      const group = document.querySelector('#geo-live [data-point="' + pointName + '"]');
      const circles = group.querySelectorAll('circle');
      const rect = circles[circles.length - 1].getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, name);
    const aBeforePan = await pointCenter('A');
    await livePage.mouse.move(svgBox.x + 30, svgBox.y + 30);
    await livePage.mouse.down();
    await livePage.mouse.move(svgBox.x + 80, svgBox.y + 30, { steps: 6 });
    await livePage.mouse.up();
    await livePage.waitForTimeout(200);
    const aAfterPan = await pointCenter('A');
    check('讲义可拖动画布平移', aAfterPan.x - aBeforePan.x > 30, `${aBeforePan.x} -> ${aAfterPan.x}`);
    await livePage.locator('#geo-fit').click();
    await livePage.waitForTimeout(200);
    await livePage.locator('#geo-lengths').click();
    await livePage.waitForTimeout(200);
    const lengthsOn = await measureCounts();
    check('讲义长度开关显示全部边长', lengthsOn.lengths > defaultMeasures.lengths,
      `${defaultMeasures.lengths} -> ${lengthsOn.lengths}`);
    await livePage.locator('#geo-angles').click();
    await livePage.waitForTimeout(200);
    const anglesOn = await measureCounts();
    check('讲义角度开关显示全部角度', anglesOn.angles > defaultMeasures.angles,
      `${defaultMeasures.angles} -> ${anglesOn.angles}`);
    const readPointLabel = (name) => livePage.evaluate((pointName) => {
      const group = document.querySelector('#geo-live [data-point="' + pointName + '"]');
      const coord = group && group.querySelector('.pt-coord');
      return coord ? coord.textContent : '';
    }, name);
    const beforeP = await readPointLabel('P');
    const beforeQ = await readPointLabel('Q');
    const dragStart = await livePage.evaluate(() => {
      const group = document.querySelector('#geo-live [data-point="P"]');
      const circles = group.querySelectorAll('circle');
      const rect = circles[circles.length - 1].getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await livePage.mouse.move(dragStart.x, dragStart.y);
    await livePage.mouse.down();
    await livePage.mouse.move(dragStart.x + 90, dragStart.y - 55, { steps: 8 });
    await livePage.mouse.up();
    await livePage.waitForTimeout(200);
    const afterP = await readPointLabel('P');
    const afterQ = await readPointLabel('Q');
    check('讲义图形可拖动空心点', Boolean(beforeP && afterP && beforeP !== afterP), `${beforeP} -> ${afterP}`);
    check('讲义派生点随拖动更新', Boolean(beforeQ && afterQ && beforeQ !== afterQ), `${beforeQ} -> ${afterQ}`);
    await livePage.locator('#geo-reset').click();
    await livePage.waitForTimeout(200);
    const resetP = await readPointLabel('P');
    check('讲义重置图形恢复初始位置', resetP === beforeP, `${resetP} vs ${beforeP}`);
    check('讲义交互无脚本错误', liveErrors.length === 0, liveErrors.join(' | '));
    await livePage.close();

    /* ---------- 第七阶段：示例搜索与步骤回放 ---------- */
    await page.evaluate(() => window.GeoApp.newProject());
    await page.waitForTimeout(150);
    const presetUi = await page.evaluate(() => ({
      total: document.querySelectorAll('#presets [data-preset]').length,
      cats: document.querySelectorAll('#presetCats [data-preset-cat]').length
    }));
    check('示例库按分类渲染', presetUi.total === 12 && presetUi.cats === 6, JSON.stringify(presetUi));
    await page.locator('[data-preset-cat="triangle"]').click();
    await page.waitForTimeout(150);
    check('示例分类筛选', (await page.locator('#presets [data-preset]').count()) === 4);
    await page.locator('[data-preset-cat="all"]').click();
    await page.locator('#presetSearch').fill('垂径');
    await page.waitForTimeout(150);
    check('示例搜索命中',
      (await page.locator('#presets [data-preset]').count()) === 1 &&
      (await page.locator('[data-preset="chord"]').count()) === 1);
    await page.locator('#presetSearch').fill('完全不存在');
    await page.waitForTimeout(150);
    check('示例搜索空状态', await page.locator('#presetEmpty').isVisible());
    await page.locator('#presetSearch').fill('');
    await page.waitForTimeout(150);

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3\ntriangle ABC\nmidpoint D AB\nfoot E C AB\nsegment CE', {});
    });
    await page.waitForTimeout(250);
    await page.locator('[data-dock="replay"]').click();
    await page.waitForTimeout(200);
    check('回放面板列出构造步骤', (await page.locator('#replayList .replay-step').count()) === 7);
    await page.locator('#replayStart').click();
    await page.waitForTimeout(200);
    const replayFirst = await page.evaluate(() => ({
      replay: window.GeoApp.replay.state(),
      points: window.GeoApp.state.replay ? window.GeoApp.state.replay.points.size : -1,
      focus: document.querySelectorAll('#stage .replay-focus').length
    }));
    check('回放首步只显示起始对象并高亮',
      replayFirst.replay && replayFirst.replay.index === 0 && replayFirst.points === 1 && replayFirst.focus === 1,
      JSON.stringify(replayFirst));
    await page.locator('#replayNext').click();
    await page.waitForTimeout(150);
    const replaySecond = await page.evaluate(() => ({
      index: window.GeoApp.replay.state().index,
      points: window.GeoApp.state.replay.points.size
    }));
    check('回放下一步累积显示', replaySecond.index === 1 && replaySecond.points === 2, JSON.stringify(replaySecond));
    await page.locator('#replayList .replay-step').nth(3).click();
    await page.waitForTimeout(200);
    const replayShape = await page.evaluate(() => ({
      index: window.GeoApp.replay.state().index,
      shapes: window.GeoApp.state.replay.shapes.size,
      focus: document.querySelectorAll('#stage path.replay-focus').length
    }));
    check('回放可展示并高亮图形',
      replayShape.index === 3 && replayShape.shapes === 1 && replayShape.focus === 1,
      JSON.stringify(replayShape));
    await page.locator('#replayList .replay-step').last().click();
    await page.waitForTimeout(200);
    const replayLast = await page.evaluate(() => ({
      replay: window.GeoApp.replay.state(),
      visiblePoints: window.GeoApp.state.replay.points.size,
      totalPoints: window.GeoApp.state.points.size
    }));
    check('回放跳到末步显示全部点',
      replayLast.replay.index === replayLast.replay.total - 1 && replayLast.visiblePoints === replayLast.totalPoints,
      JSON.stringify(replayLast));
    await page.locator('#replayExit').click();
    await page.waitForTimeout(200);
    check('退出回放恢复完整画面', await page.evaluate(() =>
      !window.GeoApp.state.replay && !window.GeoApp.replay.state() &&
      document.querySelectorAll('#stage .replay-focus').length === 0));
    await page.locator('[data-dock="input"]').click();
    await page.waitForTimeout(150);

    /* ---------- 第八阶段：练习模式 ---------- */
    await page.locator('[data-dock="practice"]').click();
    await page.waitForTimeout(200);
    check('练习任务列表完整', (await page.locator('#practiceSelect option').count()) === 5);
    await page.locator('#practiceSelect').selectOption('midpoint');
    await page.locator('#practiceStart').click();
    await page.waitForTimeout(350);
    const practiceStartInfo = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      practice: window.GeoApp.practice.state()
    }));
    check('开始练习只保留已知条件',
      practiceStartInfo.points.sort().join('') === 'AB' &&
      practiceStartInfo.practice && practiceStartInfo.practice.taskId === 'midpoint',
      JSON.stringify(practiceStartInfo));
    await page.locator('#practiceCheck').click();
    await page.waitForTimeout(200);
    const practiceFail = await page.locator('#practiceBody').textContent();
    check('未完成时检查给出明确提示', /还没有构造出 AB 的中点/.test(practiceFail), practiceFail);
    await page.evaluate(() => window.GeoApp.executeText('midpoint M AB', { label: '学生构造' }));
    await page.waitForTimeout(200);
    await page.locator('#practiceCheck').click();
    await page.waitForTimeout(200);
    const practicePass = await page.locator('#practiceBody').textContent();
    check('完成构造后检查通过', /完成：M 是 AB 的中点/.test(practicePass), practicePass);
    await page.locator('#practiceAnswer').click();
    await page.waitForTimeout(300);
    const revealInfo = await page.evaluate(() => ({
      practice: window.GeoApp.practice.state(),
      hasMid: [...window.GeoApp.state.points.values()].some((p) => p.type === 'mid' && p.a === 'A' && p.b === 'B')
    }));
    check('显示答案载入标准结果',
      revealInfo.hasMid && revealInfo.practice && revealInfo.practice.revealed,
      JSON.stringify(revealInfo));
    await page.locator('#practiceExit').click();
    await page.waitForTimeout(150);
    check('退出练习恢复普通模式', await page.evaluate(() => !window.GeoApp.practice.state()));
    await page.locator('[data-dock="practice"]').click();
    await page.waitForTimeout(150);
    check('练习面板显示任务预览', /作线段的中点/.test(await page.locator('#practiceBody').textContent()));
    await page.locator('[data-dock="input"]').click();
    await page.waitForTimeout(150);

    /* ---------- 窄屏属性抽屉 ---------- */
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(200);
    check('窄屏显示属性按钮', await page.locator('#inspectorToggle').isVisible());
    await page.locator('#inspectorToggle').click();
    await page.waitForTimeout(250);
    check('窄屏属性面板可打开', await page.locator('#inspector').evaluate((el) => el.classList.contains('open')));
    check('窄屏属性遮罩显示', await page.evaluate(() => !document.getElementById('inspectorBackdrop').hidden));
    await page.locator('#inspectorClose').click();
    await page.waitForTimeout(180);
    check('关闭按钮收起属性抽屉', await page.evaluate(() =>
      !document.getElementById('inspector').classList.contains('open') &&
      document.getElementById('inspectorBackdrop').hidden));
    await page.locator('#inspectorToggle').click();
    await page.waitForTimeout(180);
    await page.locator('#inspectorBackdrop').click({ position: { x: 10, y: 300 } });
    await page.waitForTimeout(180);
    check('点击遮罩收起属性抽屉', await page.evaluate(() =>
      !document.getElementById('inspector').classList.contains('open')));

    /* ---------- 触屏双指缩放 ---------- */
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const pinch = await page.evaluate(() => {
      const stage = document.getElementById('stage');
      const rect = stage.getBoundingClientRect();
      const before = window.GeoApp.state.view.scale;
      const mk = (type, id, x, y) => new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', isPrimary: id === 1,
        clientX: rect.left + x, clientY: rect.top + y,
        bubbles: true, cancelable: true, buttons: 1
      });
      const mid = { x: rect.width / 2, y: rect.height / 2 };
      stage.dispatchEvent(mk('pointerdown', 1, mid.x - 30, mid.y));
      stage.dispatchEvent(mk('pointerdown', 2, mid.x + 30, mid.y));
      stage.dispatchEvent(mk('pointermove', 1, mid.x - 70, mid.y));
      stage.dispatchEvent(mk('pointermove', 2, mid.x + 70, mid.y));
      const after = window.GeoApp.state.view.scale;
      stage.dispatchEvent(mk('pointerup', 1, mid.x - 70, mid.y));
      stage.dispatchEvent(mk('pointerup', 2, mid.x + 70, mid.y));
      return { before, after };
    });
    check('移动端双指张开放大画布', pinch.after > pinch.before * 1.5, JSON.stringify(pinch));

    /* ---------- 自动保存恢复 ---------- */
    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.applyPreset('paraDiag');
    });
    await page.waitForTimeout(900);
    const autosaveCount = await page.evaluate(() => {
      try {
        const data = JSON.parse(localStorage.getItem('nl2geometry.autosave.v2'));
        return data && data.snapshot && data.snapshot.points ? data.snapshot.points.length : -1;
      } catch (err) {
        return -1;
      }
    });
    await page.goto(pathToFileURL(FILE).href + '?restore=1', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.__geo, null, { timeout: 8000 });
    await page.waitForTimeout(350);
    const restoredState = await page.evaluate(() => ({
      points: window.GeoApp.state.points.size,
      shapes: window.GeoApp.state.shapes.length
    }));
    check('自动保存在刷新后恢复几何',
      autosaveCount === 5 && restoredState.points === 5 && restoredState.shapes === 3,
      JSON.stringify({ autosaveCount, restoredState }));

    check('无控制台 / 脚本错误', errors.length === 0, errors.join(' | '));
  } catch (err) {
    failures.push('测试异常 :: ' + (err.stack || err.message));
    console.log('FAIL 测试异常 :: ' + (err.stack || err.message));
  } finally {
    await browser.close();
    console.log('\n' + (failures.length ? failures.length + ' FAILURE(S)' : 'ALL PASS') + `  (${passed} passed)`);
    if (failures.length) {
      failures.forEach((f) => console.log(' - ' + f));
      process.exit(1);
    }
  }
})();
