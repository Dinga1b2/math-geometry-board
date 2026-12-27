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

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}

(async () => {
  if (!EDGE) {
    console.log('SKIP 未找到 Microsoft Edge，可设置 EDGE_PATH 后重试。');
    console.log('SKIP_CODE: NO_EDGE');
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
    const dockTabIds = await page.evaluate(() =>
      [...document.querySelectorAll('#dockTabs [data-dock]')].map((btn) => btn.dataset.dock));
    check('底部四个工作区标签存在且已移除练习入口',
      JSON.stringify(dockTabIds) === JSON.stringify(['input', 'code', 'history', 'replay']),
      JSON.stringify(dockTabIds));
    const removedUi = await page.evaluate(() => ({
      toolsCard: !!document.querySelector('.tools-card'),
      toolButtons: document.querySelectorAll('[data-tool]').length,
      presets: !!document.getElementById('presets'),
      presetCard: [...document.querySelectorAll('.card-title')].some((el) => /示例与画布/.test(el.textContent)),
      practiceTab: document.querySelectorAll('#dockTabs [data-dock="practice"]').length,
      practicePanel: document.querySelectorAll('[data-dock-panel="practice"]').length
    }));
    check('已删除构造工具卡、示例与画布、练习标签与面板',
      Object.values(removedUi).every((v) => v === false || v === 0),
      JSON.stringify(removedUi));
    check('清空画布按钮保留且可见', await page.locator('#clearAll').isVisible());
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

    /* ---------- 清空画布按钮：二次确认后清空 ---------- */
    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.applyPreset('median');
    });
    await page.waitForTimeout(200);
    const clearPointsBefore = await page.evaluate(() => window.GeoApp.state.points.size);
    await page.locator('#clearAll').click();
    await page.waitForTimeout(120);
    const clearArmedState = await page.evaluate(() => ({
      text: document.getElementById('clearAll').textContent,
      confirm: document.getElementById('clearAll').classList.contains('confirm'),
      points: window.GeoApp.state.points.size
    }));
    check('清空画布首次点击进入确认态且不清空',
      clearPointsBefore > 0 && clearArmedState.text === '再次点击确认清空' &&
      clearArmedState.confirm && clearArmedState.points === clearPointsBefore,
      JSON.stringify({ before: clearPointsBefore, armed: clearArmedState }));
    await page.locator('#clearAll').click();
    await page.waitForTimeout(220);
    const clearDone = await page.evaluate(() => ({
      text: document.getElementById('clearAll').textContent,
      confirm: document.getElementById('clearAll').classList.contains('confirm'),
      points: window.GeoApp.state.points.size,
      shapes: window.GeoApp.state.shapes.length
    }));
    check('清空画布再次点击确认后清空画布并复位按钮',
      clearDone.text === '清空画布' && !clearDone.confirm &&
      clearDone.points === 0 && clearDone.shapes === 0,
      JSON.stringify(clearDone));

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
    // A、B 是带坐标的手绘点，定长会改写 B 的定义，需要显式授权
    if (await page.locator('[data-redefine="confirm"]').count()) {
      await page.locator('[data-redefine="confirm"]').click();
      await page.waitForTimeout(300);
    }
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

    async function cancelToolboxIfOpen() {
      await page.evaluate(() => {
        const btn = document.querySelector('#toolboxPanel [data-toolbox-action="cancel"]');
        if (btn) btn.click();
      });
      await page.waitForTimeout(80);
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

    /* ---------- 定点与动点重合时优先命中并拖动动点 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.state.settings.snap = false;
      api.state.settings.snapInt = false;
      api.state.settings.angleSnap = false;
      api.executeText('点 A (0,0)\n动点 P (0,0)', {});
    });
    await page.waitForTimeout(220);
    const overlapScale = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('A', 1.5 * overlapScale, -1.0 * overlapScale);
    const overlapFixedFirst = await page.evaluate(() => ({
      A: window.GeoApp.getPositions().A,
      P: window.GeoApp.getPositions().P,
      aType: window.GeoApp.state.points.get('A').type,
      pType: window.GeoApp.state.points.get('P').type,
      selection: window.GeoApp.state.selection
    }));
    check('定点先建且与动点重合时，拖动优先移动动点而定点不动',
      overlapFixedFirst.aType === 'fixed' && overlapFixedFirst.pType === 'free' &&
      Math.abs(overlapFixedFirst.A.x) < 1e-6 && Math.abs(overlapFixedFirst.A.y) < 1e-6 &&
      Math.abs(overlapFixedFirst.P.x - 1.5) < 1e-3 && Math.abs(overlapFixedFirst.P.y - 1.0) < 1e-3 &&
      overlapFixedFirst.selection && overlapFixedFirst.selection.kind === 'point' &&
      overlapFixedFirst.selection.name === 'P',
      JSON.stringify(overlapFixedFirst));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.state.settings.snap = false;
      api.state.settings.snapInt = false;
      api.state.settings.angleSnap = false;
      api.executeText('动点 P (0,0)\n点 A (0,0)', {});
    });
    await page.waitForTimeout(220);
    const overlapScale2 = await page.evaluate(() => window.GeoApp.state.view.scale);
    await dragPointBy('A', -1.0 * overlapScale2, 0.5 * overlapScale2);
    const overlapMovableFirst = await page.evaluate(() => ({
      A: window.GeoApp.getPositions().A,
      P: window.GeoApp.getPositions().P,
      selection: window.GeoApp.state.selection
    }));
    check('动点先建且与定点重合时，拖动仍优先移动动点',
      Math.abs(overlapMovableFirst.A.x) < 1e-6 && Math.abs(overlapMovableFirst.A.y) < 1e-6 &&
      Math.abs(overlapMovableFirst.P.x + 1.0) < 1e-3 && Math.abs(overlapMovableFirst.P.y + 0.5) < 1e-3 &&
      overlapMovableFirst.selection && overlapMovableFirst.selection.name === 'P',
      JSON.stringify(overlapMovableFirst));

    // 优先级仅用于重合/近似重合场景：定点明显更近时仍应选中定点
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n动点 P (0.1,0)', {});
    });
    await page.waitForTimeout(220);
    const nearFixed = await pointScreen('A');
    await page.mouse.click(nearFixed.x, nearFixed.y);
    await page.waitForTimeout(160);
    const nearFixedSelect = await page.evaluate(() => ({
      selection: window.GeoApp.state.selection,
      P: window.GeoApp.getPositions().P
    }));
    check('定点与动点不重合且定点更近时仍选中定点',
      nearFixedSelect.selection && nearFixedSelect.selection.kind === 'point' &&
      nearFixedSelect.selection.name === 'A' &&
      Math.abs(nearFixedSelect.P.x - 0.1) < 1e-6,
      JSON.stringify(nearFixedSelect));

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
      api.executeText('点 A (0,0)\n点 B (3,0)\nAB=3', { allowRedefine: true });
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

    /* ---------- 可视化构造工具箱 ---------- */
    const toolboxLayout = await page.evaluate(() => ({
      cats: [...document.querySelectorAll('#toolboxCats .toolbox-cat-title')].map((e) => e.textContent.trim()),
      tools: [...document.querySelectorAll('#toolboxCats [data-toolbox-tool]')].map((e) => e.dataset.toolboxTool),
      hasParallelLine: !!document.querySelector('[data-toolbox-tool="parallelLine"]')
    }));
    check('工具箱按类别展示已支持工具且不展示不支持的平行线',
      JSON.stringify(toolboxLayout.cats) === JSON.stringify(['基础对象', '几何操作', '条件设置']) &&
      JSON.stringify(toolboxLayout.tools) === JSON.stringify([
        'point', 'segment', 'line', 'circle', 'triangle',
        'midpoint', 'median', 'altitude', 'bisector', 'perpLine',
        'length', 'angle', 'parallel', 'perpendicular'
      ]) && !toolboxLayout.hasParallelLine,
      JSON.stringify(toolboxLayout));

    const tbMathScreen = async (x, y) => page.evaluate(({ x, y }) => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const view = window.GeoApp.state.view;
      return {
        x: rect.left + (x - view.cx) * view.scale + rect.width / 2,
        y: rect.top + rect.height / 2 - (y - view.cy) * view.scale
      };
    }, { x, y });
    const tbPointScreen = async (name) => page.evaluate((name) => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const pos = window.GeoApp.getPositions()[name];
      const view = window.GeoApp.state.view;
      return {
        x: rect.left + (pos.x - view.cx) * view.scale + rect.width / 2,
        y: rect.top + rect.height / 2 - (pos.y - view.cy) * view.scale
      };
    }, name);

    // 1) 点工具：画布点击只生成预览，确认后才提交，可撤销
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="point"]').click();
    await page.waitForTimeout(120);
    const tbPointPrompt = await page.evaluate(() => document.getElementById('toolboxPanel').textContent.replace(/\s+/g, ' '));
    const tbBlank = await tbMathScreen(1.5, 2);
    await page.mouse.click(tbBlank.x, tbBlank.y);
    await page.waitForTimeout(180);
    const tbPointBefore = await page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      return {
        points: window.GeoApp.state.points.size,
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
        inputs: [...document.querySelectorAll('#toolboxPanel [data-toolbox-key]')].map((i) => i.value),
        actions: info.built && info.built.actions,
        values: info.session && info.session.values
      };
    });
    check('工具箱点工具：画布点击生成预览且确认前不提交',
      /画布空白处/.test(tbPointPrompt) && tbPointBefore.points === 0 && tbPointBefore.enabled &&
      tbPointBefore.inputs.length === 2 && tbPointBefore.inputs.every((v) => v !== '') &&
      /点 [A-Z]/.test(tbPointBefore.preview) &&
      tbPointBefore.actions && tbPointBefore.actions.length === 1 && tbPointBefore.actions[0].type === 'createPoint',
      JSON.stringify({ prompt: tbPointPrompt, before: tbPointBefore }));
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(250);
    const tbPointAfter = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()],
      types: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || []),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    check('工具箱确认后才执行 Action，预览与实际执行一致',
      tbPointAfter.points.join('') === 'A' && tbPointAfter.hidden &&
      JSON.stringify(tbPointAfter.types) === JSON.stringify(['createPoint']) &&
      JSON.stringify(tbPointAfter.last) === JSON.stringify(tbPointBefore.actions),
      JSON.stringify({ before: tbPointBefore.actions, after: tbPointAfter }));
    await page.locator('#undoBtn').click();
    await page.waitForTimeout(220);
    check('工具箱构造可通过撤销恢复', await page.evaluate(() => window.GeoApp.state.points.size === 0));

    // 2) 线段工具：点选对象、重复选择提示、预览与 Guide 一致
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (-3,-1)\n点 B (3,-1)\n点 C (0,2)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="segment"]').click();
    await page.waitForTimeout(120);
    const tbSegPrompt = await page.locator('#toolboxPrompt').textContent();
    const tbA = await tbPointScreen('A');
    const tbB = await tbPointScreen('B');
    await page.mouse.click(tbA.x, tbA.y);
    await page.waitForTimeout(120);
    await page.mouse.click(tbA.x, tbA.y);
    await page.waitForTimeout(120);
    const tbSegDup = await page.locator('#toolboxPanel').textContent();
    await page.mouse.click(tbB.x, tbB.y);
    await page.waitForTimeout(150);
    const tbSegBefore = await page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      return {
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
        actions: info.built && info.built.actions,
        shapes: window.GeoApp.state.shapes.length
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(250);
    const tbSegAfter = await page.evaluate(() => ({
      shapes: window.GeoApp.state.shapes.map((s) => ({ type: s.type, a: s.a, b: s.b })),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || [])
    }));
    check('工具箱线段工具：点选对象、重复选择给出提示、确认后创建线段',
      /第一个端点/.test(tbSegPrompt) && /已经被选择/.test(tbSegDup) &&
      tbSegBefore.enabled && tbSegBefore.shapes === 0 && /线段 AB/.test(tbSegBefore.preview) &&
      JSON.stringify(tbSegBefore.actions) === JSON.stringify([{ type: 'createSegment', a: 'A', b: 'B' }]) &&
      tbSegAfter.shapes.some((s) => s.type === 'segment' && s.a === 'A' && s.b === 'B') &&
      JSON.stringify(tbSegAfter.last) === JSON.stringify(tbSegBefore.actions),
      JSON.stringify({ prompt: tbSegPrompt, dup: tbSegDup.slice(0, 120), before: tbSegBefore, after: tbSegAfter }));

    // 3) 对象不足：三角形至少需要 3 个点，先提示而不是继续
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (-2,0)\n点 B (2,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="triangle"]').click();
    await page.waitForTimeout(120);
    const tbShort = await page.evaluate(() => ({
      prompt: document.getElementById('toolboxPanel').textContent.replace(/\s+/g, ' '),
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
      built: (window.GeoApp.toolboxState().built || {}).ok
    }));
    check('工具箱对象不足时给出清晰提示且不可确认',
      /至少需要 3 个已有点，当前只有 2 个/.test(tbShort.prompt) && !tbShort.enabled && tbShort.built === false,
      JSON.stringify(tbShort));

    // 4) 圆工具：参数输入、非法参数提示、确认后创建圆
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 O (0,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(120);
    const tbO = await tbPointScreen('O');
    await page.mouse.click(tbO.x, tbO.y);
    await page.waitForTimeout(150);
    const tbRadius = page.locator('#toolboxPanel [data-toolbox-key="radius"]');
    await tbRadius.fill('0');
    await page.waitForTimeout(120);
    const tbBadRadius = await page.evaluate(() => ({
      text: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
      shapes: window.GeoApp.state.shapes.length
    }));
    await tbRadius.fill('2');
    await page.waitForTimeout(150);
    const tbCircleBefore = await page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      return {
        text: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        shapes: window.GeoApp.state.shapes.length,
        actions: info.built && info.built.actions
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(250);
    const tbCircleAfter = await page.evaluate(() => ({
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').map((s) => ({ center: s.center, r: s.r })),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || [])
    }));
    check('工具箱圆工具：填写参数、非法参数提示与确认执行',
      /大于 0/.test(tbBadRadius.text) && !tbBadRadius.enabled && tbBadRadius.shapes === 0 &&
      tbCircleBefore.enabled && tbCircleBefore.shapes === 0 && /圆 O，半径 2/.test(tbCircleBefore.text) &&
      tbCircleAfter.circles.some((c) => c.center === 'O' && Math.abs(c.r - 2) < 1e-9) &&
      tbCircleAfter.last.some((a) => a.type === 'createCircle' && a.center === 'O' && Math.abs(a.radius - 2) < 1e-9),
      JSON.stringify({ bad: tbBadRadius, before: tbCircleBefore, after: tbCircleAfter }));

    // 5) 复合操作（角平分线）：预览两个 Action，确认后由既有 ActionEngine 执行
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (-3,-1)\n点 B (3,-1)\n点 C (0,2)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="bisector"]').click();
    await page.waitForTimeout(120);
    for (const name of ['A', 'B', 'C']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(110);
    }
    const tbBisBefore = await page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      return {
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
        actions: info.built && info.built.actions
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const tbBisAfter = await page.evaluate(() => ({
      types: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type),
      dType: window.GeoApp.state.points.get('D') && window.GeoApp.state.points.get('D').type,
      rays: window.GeoApp.state.shapes.filter((s) => s.type === 'ray').map((s) => s.a + s.b)
    }));
    check('工具箱复合操作（角平分线）：预览与执行一致且复用 ActionEngine',
      tbBisBefore.enabled && /角平分/.test(tbBisBefore.preview) &&
      tbBisBefore.actions && tbBisBefore.actions.map((a) => a.type).join(',') === 'createBisectorPoint,createRay' &&
      tbBisAfter.types.join(',') === 'createBisectorPoint,createRay' &&
      tbBisAfter.dType === 'bisectorPt' && tbBisAfter.rays.includes('AD'),
      JSON.stringify({ before: tbBisBefore, after: tbBisAfter }));

    // 6) 条件设置-长度：改写已有 fixed 点必须走确认条，确认后才移动点
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
    await page.waitForTimeout(120);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(110);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(150);
    const tbLenBefore = await page.evaluate(() => ({
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
      preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
      conds: window.GeoApp.state.conditions.length
    }));
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(280);
    const tbLenBar = await page.evaluate(() => {
      const el = document.querySelector('#toolboxMsg .redefine-confirm');
      return el ? {
        confirms: el.querySelectorAll('[data-redefine="confirm"]').length,
        text: el.textContent.replace(/\s+/g, ' '),
        conds: window.GeoApp.state.conditions.length,
        b: window.GeoApp.getPositions().B
      } : null;
    });
    check('工具箱条件设置改写已有点时先要求授权确认',
      tbLenBefore.enabled && tbLenBefore.conds === 0 && /AB = 5/.test(tbLenBefore.preview) &&
      !!tbLenBar && tbLenBar.confirms === 1 && /需要确认|点 B/.test(tbLenBar.text) &&
      tbLenBar.conds === 0 && tbLenBar.b.x === 3 && tbLenBar.b.y === 0,
      JSON.stringify({ before: tbLenBefore, bar: tbLenBar }));
    await page.locator('#toolboxMsg [data-redefine="cancel"]').click();
    await page.waitForTimeout(200);
    const tbLenCancel = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.length,
      b: window.GeoApp.getPositions().B
    }));
    check('取消工具箱授权后模型不变',
      tbLenCancel.conds === 0 && tbLenCancel.b.x === 3 && tbLenCancel.b.y === 0,
      JSON.stringify(tbLenCancel));
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const tbLenHistBefore = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#toolboxMsg [data-redefine="confirm"]').click();
    await page.waitForTimeout(320);
    const tbLenAfter = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => c.type || c.kind),
      kinds: window.GeoApp.state.conditions.map((c) => c.kind),
      b: window.GeoApp.getPositions().B,
      hist: window.GeoApp.history().length,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    const tbLenDist = Math.hypot(tbLenAfter.b.x - 0, tbLenAfter.b.y - 0);
    check('确认授权后长度条件生效且只加一条历史',
      tbLenAfter.kinds.includes('length') && Math.abs(tbLenDist - 5) < 1e-6 &&
      tbLenAfter.hist === tbLenHistBefore + 1 && tbLenAfter.hidden,
      JSON.stringify({ histBefore: tbLenHistBefore, after: tbLenAfter, dist: tbLenDist }));

    // 7) 条件设置-平行：画布点选两条线段，重复线段提示，确认后添加平行条件
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (-3,-1)\n点 B (1,-1)\n点 C (-3,1)\n点 D (1,1)\n线段 AB\n线段 CD', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="parallel"]').click();
    await page.waitForTimeout(120);
    const tbAB = await tbMathScreen(-1, -1);
    const tbCD = await tbMathScreen(-1, 1);
    await page.mouse.click(tbAB.x, tbAB.y);
    await page.waitForTimeout(120);
    await page.mouse.click(tbAB.x, tbAB.y);
    await page.waitForTimeout(120);
    const tbParaDup = await page.locator('#toolboxPanel').textContent();
    await page.mouse.click(tbCD.x, tbCD.y);
    await page.waitForTimeout(150);
    const tbParaBefore = await page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      return {
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
        actions: info.built && info.built.actions,
        conds: window.GeoApp.state.conditions.length
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const tbParaAfter = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => c.kind),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || [])
    }));
    check('工具箱条件设置-平行：点选两条线、重复提示与条件写入',
      /两条线不能相同/.test(tbParaDup) && tbParaBefore.enabled && tbParaBefore.conds === 0 &&
      /AB ∥ CD/.test(tbParaBefore.preview) &&
      tbParaBefore.actions && tbParaBefore.actions.length === 1 && tbParaBefore.actions[0].type === 'addRelation' &&
      tbParaAfter.conds.includes('parallel') &&
      tbParaAfter.last.some((a) => a.type === 'addRelation' && a.kind === 'parallel'),
      JSON.stringify({ dup: tbParaDup.slice(0, 120), before: tbParaBefore, after: tbParaAfter }));


    /* ---------- P1-1/P1-2 垂足数学语义回归（真实浏览器） ---------- */
    const p1RunHeight = async (text, vertex, side1, side2) => {
      await page.evaluate((text) => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText(text, {});
        api.state.view = { cx: 0, cy: 0, scale: 60 };
        api.refresh();
      }, text);
      await page.locator('#toolboxCats [data-toolbox-tool="altitude"]').click();
      await page.waitForTimeout(90);
      for (const name of [vertex, side1, side2]) {
        const p = await tbPointScreen(name);
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(85);
      }
      const before = await page.evaluate(() => ({
        enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
        actions: window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.actions
      }));
      await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
      await page.waitForTimeout(240);
      return page.evaluate((before) => {
        const api = window.GeoApp;
        const pos = api.getPositions();
        const D = api.state.points.get('D');
        const rightConds = api.state.conditions.filter((c) => c.kind === 'rightAngle');
        const segAD = api.state.shapes.find((s) => s.type === 'segment' &&
          ((s.a === 'A' && s.b === 'D') || (s.a === 'D' && s.b === 'A')));
        const lenAD = segAD && pos.A && pos.D ? Math.hypot(pos.D.x - pos.A.x, pos.D.y - pos.A.y) : null;
        const v = api.validation();
        return {
          before,
          D: pos.D,
          dType: D && D.type,
          dScope: D && D.scope,
          rightConds: rightConds.map((c) => ({ v: c.v, a: c.a, b: c.b, label: c.label })),
          lenAD,
          conds: api.state.conditions.map((c) => c.kind),
          shapes: api.state.shapes.map((s) => ({ type: s.type, a: s.a, b: s.b })),
          validation: { status: v.status, errors: v.errors.map((e) => e.code) },
          panelHidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
          msg: (document.getElementById('toolboxMsg') || {}).textContent || '',
          hist: api.history().length
        };
      }, before);
    };

    // 高的三种位置：内部 / 端点 / 延长线；每种对比“有显式线段 BC”与“无线段 BC”
    const p1HeightCases = [
      { label: '内部', base: '点 A (0,2)\n点 B (-2,0)\n点 C (2,0)', vertex: 'A', side: ['B', 'C'], foot: { x: 0, y: 0 } },
      { label: '端点-B', base: '点 A (0,2)\n点 B (0,0)\n点 C (2,0)', vertex: 'A', side: ['B', 'C'], foot: { x: 0, y: 0 } },
      { label: '端点-C', base: '点 A (0,2)\n点 B (0,0)\n点 C (2,0)', vertex: 'A', side: ['C', 'B'], foot: { x: 0, y: 0 } },
      { label: '延长线', base: '点 A (-2,2)\n点 B (0,0)\n点 C (1,0)', vertex: 'A', side: ['B', 'C'], foot: { x: -2, y: 0 } }
    ];
    const p1HeightResults = [];
    for (const item of p1HeightCases) {
      const withSeg = await p1RunHeight(item.base + '\n线段 BC', item.vertex, item.side[0], item.side[1]);
      const noSeg = await p1RunHeight(item.base, item.vertex, item.side[0], item.side[1]);
      p1HeightResults.push({ label: item.label, foot: item.foot, withSeg, noSeg });
    }
    const p1FootClose = (p, target) => !!p && Math.abs(p.x - target.x) < 1e-6 && Math.abs(p.y - target.y) < 1e-6;
    const p1HeightOk = (r) => {
      const c = r.withSeg;
      const n = r.noSeg;
      return c.before.enabled && n.before.enabled &&
        p1FootClose(c.D, r.foot) && p1FootClose(n.D, r.foot) &&
        c.dType === 'foot' && n.dType === 'foot' &&
        c.dScope === 'line' && n.dScope === 'line' &&
        c.validation.status !== 'conflict' && n.validation.status !== 'conflict' &&
        !c.validation.errors.includes('FOOT_OUT_OF_RANGE') && !n.validation.errors.includes('FOOT_OUT_OF_RANGE') &&
        c.validation.status === n.validation.status &&
        JSON.stringify(c.validation.errors) === JSON.stringify(n.validation.errors) &&
        typeof c.lenAD === 'number' && c.lenAD > 1e-6 && typeof n.lenAD === 'number' && n.lenAD > 1e-6 &&
        c.rightConds.length === 1 && n.rightConds.length === 1 &&
        c.rightConds[0].v === 'D' && c.rightConds[0].a === 'A' && n.rightConds[0].v === 'D' && n.rightConds[0].a === 'A';
    };
    check('P1-1/P1-2 高的垂足在内部/端点/延长线均合法且与是否存在线段对象无关',
      p1HeightResults.every(p1HeightOk),
      JSON.stringify(p1HeightResults.map((r) => ({
        label: r.label, withSeg: r.withSeg && { D: r.withSeg.D, dScope: r.withSeg.dScope, val: r.withSeg.validation, right: r.withSeg.rightConds, len: r.withSeg.lenAD, dType: r.withSeg.dType },
        noSeg: r.noSeg && { D: r.noSeg.D, dScope: r.noSeg.dScope, val: r.noSeg.validation, right: r.noSeg.rightConds, len: r.noSeg.lenAD, dType: r.noSeg.dType }
      }))));

    // P1-2：直角三角形高与直角边重合（两个端点顺序都验证）→ D 与 B 重合，条件角臂不能也指向 B
    const p1RightEndpoint1 = p1HeightResults.find((r) => r.label === '端点-B');
    const p1RightEndpoint2 = p1HeightResults.find((r) => r.label === '端点-C');
    check('P1-2 直角三角形高与直角边重合：垂足与两个不同端点重合都不生成退化直角条件',
      p1RightEndpoint1 && p1RightEndpoint2 &&
      p1FootClose(p1RightEndpoint1.withSeg.D, { x: 0, y: 0 }) &&
      p1FootClose(p1RightEndpoint2.withSeg.D, { x: 0, y: 0 }) &&
      p1RightEndpoint1.withSeg.rightConds[0].b === 'C' &&
      p1RightEndpoint2.withSeg.rightConds[0].b === 'C' &&
      !p1RightEndpoint1.withSeg.validation.errors.includes('CONSTRAINT_RIGHT_ANGLE_UNSATISFIED') &&
      !p1RightEndpoint2.withSeg.validation.errors.includes('CONSTRAINT_RIGHT_ANGLE_UNSATISFIED') &&
      p1RightEndpoint1.withSeg.validation.status === 'valid' &&
      p1RightEndpoint2.withSeg.validation.status === 'valid' &&
      p1RightEndpoint1.withSeg.lenAD > 1e-6 && p1RightEndpoint2.withSeg.lenAD > 1e-6,
      JSON.stringify({ e1: p1RightEndpoint1 && p1RightEndpoint1.withSeg, e2: p1RightEndpoint2 && p1RightEndpoint2.withSeg }));

    // 垂线工具：普通 / 延长线 / 端点重合（lineB 与 lineA 两种顺序）
    const p1RunPerp = async (text, fromName, aName, bName) => {
      await page.evaluate((text) => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText(text, {});
        api.state.view = { cx: 1, cy: 1, scale: 60 };
        api.refresh();
      }, text);
      await page.locator('#toolboxCats [data-toolbox-tool="perpLine"]').click();
      await page.waitForTimeout(90);
      for (const name of [fromName, aName, bName]) {
        const p = await tbPointScreen(name);
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(85);
      }
      await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
      await page.waitForTimeout(240);
      return page.evaluate(() => {
        const api = window.GeoApp;
        const pos = api.getPositions();
        const D = api.state.points.get('D');
        const rightConds = api.state.conditions.filter((c) => c.kind === 'rightAngle');
        const lineCD = api.state.shapes.find((s) => s.type === 'line' && ((s.a === 'C' && s.b === 'D') || (s.a === 'D' && s.b === 'C')));
        const lenCD = lineCD && pos.C && pos.D ? Math.hypot(pos.D.x - pos.C.x, pos.D.y - pos.C.y) : null;
        const v = api.validation();
        return {
          D: pos.D,
          dType: D && D.type,
          dScope: D && D.scope,
          rightConds: rightConds.map((c) => ({ v: c.v, a: c.a, b: c.b })),
          lenCD,
          validation: { status: v.status, errors: v.errors.map((e) => e.code) },
          panelHidden: document.getElementById('toolboxPanel').classList.contains('hidden')
        };
      });
    };
    const p1PerpCases = [
      { label: '内部', text: '点 A (0,0)\n点 B (2,0)\n点 C (1,2)\n线段 AB', from: 'C', a: 'A', b: 'B', foot: { x: 1, y: 0 }, arm: 'A', len: 2 },
      { label: '延长线', text: '点 A (0,0)\n点 B (1,0)\n点 C (3,2)\n线段 AB', from: 'C', a: 'A', b: 'B', foot: { x: 3, y: 0 }, arm: 'A', len: 2 },
      { label: '端点B', text: '点 A (0,0)\n点 B (2,0)\n点 C (2,3)\n线段 AB', from: 'C', a: 'A', b: 'B', foot: { x: 2, y: 0 }, arm: 'A', len: 3 },
      { label: '端点A', text: '点 A (0,0)\n点 B (2,0)\n点 C (0,3)\n线段 AB', from: 'C', a: 'A', b: 'B', foot: { x: 0, y: 0 }, arm: 'B', len: 3 }
    ];
    const p1PerpResults = [];
    for (const item of p1PerpCases) {
      const r = await p1RunPerp(item.text, item.from, item.a, item.b);
      p1PerpResults.push({ label: item.label, foot: item.foot, arm: item.arm, len: item.len, result: r });
    }
    check('P1-1/P1-2 垂线：内部/延长线/两个端点重合均合法且不生成零长度线',
      p1PerpResults.every((item) => {
        const r = item.result;
        return p1FootClose(r.D, item.foot) && r.dType === 'foot' && r.dScope === 'line' &&
          r.validation.status === 'valid' && !r.validation.errors.includes('FOOT_OUT_OF_RANGE') &&
          !r.validation.errors.includes('CONSTRAINT_RIGHT_ANGLE_UNSATISFIED') &&
          r.rightConds.length === 1 && r.rightConds[0].v === 'D' && r.rightConds[0].a === 'C' &&
          r.rightConds[0].b === item.arm &&
          Math.abs(r.lenCD - item.len) < 1e-6;
      }),
      JSON.stringify(p1PerpResults));

    // 起点本身在直线上：拒绝生成退化垂足/零长度线段
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (1,0)\n点 C (2,0)', {});
      api.state.view = { cx: 1, cy: 0, scale: 60 };
      api.refresh();
    });
    const p1HistBefore = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#toolboxCats [data-toolbox-tool="altitude"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B', 'C']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    const p1Degenerate = await page.evaluate(() => {
      const api = window.GeoApp;
      const btn = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      const errEl = document.getElementById('toolboxError');
      return {
        enabled: !!btn && !btn.disabled,
        errorText: errEl ? errEl.textContent.replace(/\s+/g, ' ').trim() : '',
        previewCategory: errEl ? (errEl.dataset.precheck || '') : '',
        built: api.toolboxState().built,
        msg: (document.getElementById('toolboxMsg') || {}).textContent || '',
        points: [...api.state.points.keys()],
        shapes: api.state.shapes.map((s) => s.type + ':' + (s.a || '') + (s.b || '')),
        conds: api.state.conditions.map((c) => c.kind),
        hist: api.history().length,
        panelHidden: document.getElementById('toolboxPanel').classList.contains('hidden')
      };
    });
    check('P1-2 起点在直线上时拒绝退化垂足，不产生零长度线段',
      !p1Degenerate.enabled && p1Degenerate.previewCategory === 'construction-failure' &&
      /构造失败/.test(p1Degenerate.errorText) && /已在直线|垂足与起点重合/.test(p1Degenerate.errorText) &&
      p1Degenerate.built && p1Degenerate.built.ok === false &&
      p1Degenerate.built.precheck && p1Degenerate.built.precheck.category === 'construction-failure' &&
      p1Degenerate.msg === '' &&
      JSON.stringify(p1Degenerate.points) === JSON.stringify(['A', 'B', 'C']) &&
      p1Degenerate.shapes.length === 0 && p1Degenerate.conds.length === 0 &&
      p1Degenerate.hist === p1HistBefore && !p1Degenerate.panelHidden,
      JSON.stringify({ histBefore: p1HistBefore, after: p1Degenerate }));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(120);

    // 显式线段范围约束仍有效（模型层 scope 语义与旧文档兼容）
    const p1ScopeCheck = await page.evaluate(() => {
      const api = window.GeoApp;
      const mkDoc = (scopeMode, withSegment) => {
        const objects = [
          { id: 'p:A', kind: 'point', name: 'A', pointType: 'fixed', refs: {}, params: { x: 0, y: 0 }, color: '#111111' },
          { id: 'p:B', kind: 'point', name: 'B', pointType: 'fixed', refs: {}, params: { x: 4, y: 0 }, color: '#111111' },
          { id: 'p:C', kind: 'point', name: 'C', pointType: 'fixed', refs: {}, params: { x: 6, y: 3 }, color: '#111111' },
          { id: 'p:D', kind: 'point', name: 'D', pointType: 'foot', refs: { from: 'p:C', a: 'p:A', b: 'p:B' },
            params: scopeMode === 'legacy' ? {} : { scope: scopeMode }, color: '#111111' }
        ];
        if (withSegment) objects.push({ id: 's:1', kind: 'shape', shapeType: 'segment', refs: { a: 'p:A', b: 'p:B' }, params: {}, color: '#111111' });
        return { version: '2.0.0', objects, constraints: [], constructions: [] };
      };
      const run = (scopeMode, withSegment) => {
        const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: mkDoc(scopeMode, withSegment) });
        return { loaded: res.ok, errors: api.validation().errors.map((e) => e.code) };
      };
      return {
        legacySeg: run('legacy', true),
        lineSeg: run('line', true),
        segmentNoSeg: run('segment', false),
        segmentSeg: run('segment', true)
      };
    });
    check('垂足范围语义：显式 segment 仍检查范围，旧文档兼容，scope=line 不受线段对象影响',
      p1ScopeCheck.legacySeg.loaded && p1ScopeCheck.legacySeg.errors.includes('FOOT_OUT_OF_RANGE') &&
      p1ScopeCheck.lineSeg.loaded && !p1ScopeCheck.lineSeg.errors.includes('FOOT_OUT_OF_RANGE') &&
      p1ScopeCheck.segmentNoSeg.loaded && p1ScopeCheck.segmentNoSeg.errors.includes('FOOT_OUT_OF_RANGE') &&
      p1ScopeCheck.segmentSeg.loaded && p1ScopeCheck.segmentSeg.errors.includes('FOOT_OUT_OF_RANGE'),
      JSON.stringify(p1ScopeCheck));

    // 垂足 scope 持久化到 GeometryDocument 并随项目保存/载入保留
    const p1RoundTrip = await p1RunHeight('点 A (-2,2)\n点 B (0,0)\n点 C (1,0)\n线段 BC', 'A', 'B', 'C');
    const p1Saved = await page.evaluate(() => {
      const api = window.GeoApp;
      const doc = api.getDocument();
      const dObj = doc.objects.find((o) => o.kind === 'point' && o.name === 'D');
      return { doc, savedScope: dObj && dObj.params && dObj.params.scope, validation: api.validation().status };
    });
    await page.evaluate(() => window.GeoApp.newProject());
    await page.evaluate((doc) => window.GeoApp.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: doc }), p1Saved.doc);
    await page.waitForTimeout(180);
    const p1Reload = await page.evaluate(() => {
      const api = window.GeoApp;
      const D = api.state.points.get('D');
      return {
        points: [...api.state.points.keys()],
        dScope: D && D.scope,
        conds: api.state.conditions.map((c) => c.kind),
        validation: api.validation().status
      };
    });
    check('P1-1 垂足 scope=line 写入 GeometryDocument 且保存/载入后仍有效',
      p1RoundTrip.validation.status === 'valid' && p1Saved.savedScope === 'line' &&
      p1Reload.dScope === 'line' && p1Reload.validation === 'valid' && p1Reload.conds.includes('rightAngle'),
      JSON.stringify({ validation: p1RoundTrip.validation, savedScope: p1Saved.savedScope, reload: p1Reload }));


    /* ---------- P2-1 模型变化后工具箱预览失效 / 确认保护 ---------- */
    const p2SetupAB = async (text) => {
      await page.evaluate((text) => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText(text, {});
        api.state.view = { cx: 0, cy: 0, scale: 60 };
        api.refresh();
      }, text);
    };

    // 1) 命令输入入口修改模型
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    await page.locator('#cmdInput').fill('点 C (5,5)');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(280);
    const p2CmdState = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      points: [...window.GeoApp.state.points.keys()],
      pos: window.GeoApp.getPositions(),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type + ':' + (a.name || ''))
    }));
    check('P2-1 命令入口修改模型后工具箱会话失效且不执行旧预览',
      p2CmdState.session.session === null && p2CmdState.session.built === null &&
      p2CmdState.hidden && p2CmdState.overlay === 0 &&
      p2CmdState.points.sort().join('') === 'ABC' &&
      p2CmdState.pos.C && Math.abs(p2CmdState.pos.C.x - 5) < 1e-9 && Math.abs(p2CmdState.pos.C.y - 5) < 1e-9 &&
      p2CmdState.last.includes('createPoint:C'),
      JSON.stringify(p2CmdState));

    // 2) NL 入口修改模型
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    await page.locator('#nlInput').fill('作三角形ABC');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const p2NlEnabled = await page.locator('#nlApplyBtn').isEnabled();
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(280);
    const p2NlState = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      points: [...window.GeoApp.state.points.keys()],
      shapes: window.GeoApp.state.shapes.map((s) => s.type),
      last: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type)
    }));
    check('P2-1 自然语言入口修改模型后工具箱会话失效且不执行旧预览',
      p2NlEnabled && p2NlState.session.session === null && p2NlState.hidden && p2NlState.overlay === 0 &&
      p2NlState.points.includes('C') && p2NlState.shapes.includes('polygon') &&
      p2NlState.last.includes('createPolygon'),
      JSON.stringify({ enabled: p2NlEnabled, state: p2NlState }));

    // 3) 直接 executeActions（覆盖 Guide 完成、快速添加、推荐等所有 Action 入口）
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    await page.evaluate(() => window.GeoApp.executeActions(
      [{ type: 'createPoint', name: 'Q', x: 1, y: 2 }], { label: '外部 Action' }
    ));
    await page.waitForTimeout(180);
    const p2ActionState = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      points: [...window.GeoApp.state.points.keys()],
      last: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type + ':' + (a.name || ''))
    }));
    check('P2-1 任意 executeActions 修改模型后工具箱会话失效',
      p2ActionState.session.session === null && p2ActionState.hidden && p2ActionState.overlay === 0 &&
      p2ActionState.points.includes('Q') && !p2ActionState.points.includes('C') &&
      p2ActionState.last.includes('createPoint:Q'),
      JSON.stringify(p2ActionState));

    // 4) 绕过入口直接改模型后，确认必须拒绝执行并提示重新构造
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    const p2StaleBefore = await page.evaluate(() => ({
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
      preview: document.getElementById('toolboxPreviewWrap').textContent.replace(/\s+/g, ' '),
      actions: window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.actions
    }));
    await page.evaluate(() => {
      window.GeoApp.state.points.get('A').x = -3;
      window.GeoApp.refresh();
    });
    await page.waitForTimeout(100);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(180);
    const p2StaleAfter = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      points: [...window.GeoApp.state.points.keys()],
      toast: document.getElementById('toast').textContent,
      last: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type + ':' + (a.name || ''))
    }));
    check('P2-1 原预览失效时确认拒绝执行、提示重新构造且无新点产生',
      p2StaleBefore.enabled && /AB 的中点 C/.test(p2StaleBefore.preview) &&
      p2StaleAfter.session.session === null && p2StaleAfter.hidden && p2StaleAfter.overlay === 0 &&
      JSON.stringify(p2StaleAfter.points) === JSON.stringify(['A', 'B']) &&
      !p2StaleAfter.last.includes('createMidpoint:C') && !p2StaleAfter.last.includes('createMidpoint:D') &&
      /模型已变化|预览已失效|重新构造|重新选择/.test(p2StaleAfter.toast),
      JSON.stringify({ before: p2StaleBefore, after: p2StaleAfter }));

    // 5) 授权待确认期间模型变化：点击确认条也必须失效而不是按旧 Action 执行
    await p2SetupAB('点 A (0,0)\n点 B (3,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
    await page.waitForTimeout(90);
    for (const name of ['A', 'B']) {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(85);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(100);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(220);
    const p2AuthBarShown = await page.locator('#toolboxMsg .redefine-confirm').count();
    await page.evaluate(() => {
      window.GeoApp.state.points.get('A').x = 1;
      window.GeoApp.refresh();
    });
    await page.waitForTimeout(100);
    await page.locator('#toolboxMsg [data-redefine="confirm"]').click();
    await page.waitForTimeout(240);
    const p2AuthStale = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.length,
      b: window.GeoApp.getPositions().B,
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      toast: document.getElementById('toast').textContent
    }));
    check('P2-1 授权确认前模型变化时拒绝按旧计划执行',
      p2AuthBarShown === 1 && p2AuthStale.conds === 0 &&
      Math.abs(p2AuthStale.b.x - 3) < 1e-9 && Math.abs(p2AuthStale.b.y) < 1e-9 &&
      p2AuthStale.session.session === null && p2AuthStale.hidden &&
      /模型已变化|预览已失效|重新构造|重新选择/.test(p2AuthStale.toast),
      JSON.stringify({ bars: p2AuthBarShown, after: p2AuthStale }));

    /* ---------- P2-2 切换入口 / 取消工具后立即清除画布 overlay ---------- */
    // 切换到 Guide
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="segment"]').click();
    await page.waitForTimeout(90);
    const p2pA = await tbPointScreen('A');
    await page.mouse.click(p2pA.x, p2pA.y);
    await page.waitForTimeout(100);
    const p2BeforeGuide = await page.evaluate(() => document.querySelectorAll('#stage .toolbox-preview-layer circle').length);
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="guide"]').click();
    await page.locator('[data-guide-op="midpoint"]').click();
    await page.waitForTimeout(180);
    const p2AfterGuide = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      overlayCircles: document.querySelectorAll('#stage .toolbox-preview-layer circle').length,
      guideVisible: !document.getElementById('guideSession').classList.contains('hidden'),
      cursor: document.getElementById('stage').style.cursor
    }));
    check('P2-2 从工具箱切换到 Guide 时立即清除画布高亮且无残留',
      p2BeforeGuide === 1 && p2AfterGuide.session.session === null && p2AfterGuide.hidden &&
      p2AfterGuide.overlay === 0 && p2AfterGuide.overlayCircles === 0 && p2AfterGuide.guideVisible,
      JSON.stringify({ before: p2BeforeGuide, after: p2AfterGuide }));

    // 取消工具
    await p2SetupAB('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="segment"]').click();
    await page.waitForTimeout(90);
    const p2cA = await tbPointScreen('A');
    await page.mouse.click(p2cA.x, p2cA.y);
    await page.waitForTimeout(100);
    const p2BeforeCancel = await page.evaluate(() => document.querySelectorAll('#stage .toolbox-preview-layer circle').length);
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(150);
    const p2AfterCancel = await page.evaluate(() => ({
      session: window.GeoApp.toolboxState(),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      overlay: document.querySelectorAll('#stage .toolbox-preview-layer').length,
      overlayCircles: document.querySelectorAll('#stage .toolbox-preview-layer circle').length,
      cursor: document.getElementById('stage').style.cursor,
      shapes: window.GeoApp.state.shapes.length
    }));
    check('P2-2 取消工具后立即清除画布高亮且模型不变',
      p2BeforeCancel === 1 && p2AfterCancel.session.session === null && p2AfterCancel.hidden &&
      p2AfterCancel.overlay === 0 && p2AfterCancel.overlayCircles === 0 &&
      p2AfterCancel.cursor === 'grab' && p2AfterCancel.shapes === 0,
      JSON.stringify({ before: p2BeforeCancel, after: p2AfterCancel }));

    /* ---------- P2-3 多边形边与显式线段去重 / 真正重叠歧义保留 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (-2,0)\n点 B (2,0)\n点 C (0,2)\n三角形 ABC\n线段 BC', {});
      api.state.view = { cx: 0, cy: 0, scale: 60 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="parallel"]').click();
    await page.waitForTimeout(90);
    const p2BC = await tbMathScreen(1, 1);
    await page.mouse.click(p2BC.x, p2BC.y);
    await page.waitForTimeout(140);
    const p2Dedupe = await page.evaluate(() => ({
      values: window.GeoApp.toolboxState().session && window.GeoApp.toolboxState().session.values,
      panel: document.getElementById('toolboxPanel').textContent.replace(/\s+/g, ' '),
      notice: (document.getElementById('toolboxNotice') || {}).textContent || '',
      pending: window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.error
    }));
    check('P2-3 多边形 BC 边与显式 segment BC 去重后可直接选中',
      p2Dedupe.values && (p2Dedupe.values.line1 === 'BC' || p2Dedupe.values.line1 === 'CB') &&
      !/多条线重叠/.test(p2Dedupe.notice) && !/多条线重叠/.test(p2Dedupe.panel),
      JSON.stringify(p2Dedupe));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(100);

    // 真正不同但点击位置重叠的线段仍然提示歧义，不自动选择
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (4,0)\n点 C (1,0)\n点 D (3,0)\n线段 AB\n线段 CD', {});
      api.state.view = { cx: 1, cy: 0, scale: 60 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="parallel"]').click();
    await page.waitForTimeout(90);
    const p2Overlap = await tbMathScreen(2, 0);
    await page.mouse.click(p2Overlap.x, p2Overlap.y);
    await page.waitForTimeout(140);
    const p2Ambiguous = await page.evaluate(() => ({
      values: window.GeoApp.toolboxState().session && window.GeoApp.toolboxState().session.values,
      notice: (document.getElementById('toolboxNotice') || {}).textContent || '',
      panel: document.getElementById('toolboxPanel').textContent.replace(/\s+/g, ' ')
    }));
    check('P2-3 几何不同的重叠线仍提示歧义且不自动选择',
      p2Ambiguous.values && p2Ambiguous.values.line1 === '' &&
      /此处有多条线重叠/.test(p2Ambiguous.notice || p2Ambiguous.panel),
      JSON.stringify(p2Ambiguous));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(100);

    /* ---------- P2-4 退化构造在确认执行前拦截（隔离预演） ---------- */
    const p24Setup = async (text, view) => {
      await page.evaluate(({ text, view }) => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText(text, {});
        api.state.view = view || { cx: 0, cy: 0, scale: 60 };
        api.refresh();
      }, { text, view: view || null });
    };
    const p24Pick = async (names) => {
      for (const name of names) {
        const p = await tbPointScreen(name);
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(95);
      }
    };
    const p24Panel = () => page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      const btn = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      const errEl = document.getElementById('toolboxError');
      const wrap = document.getElementById('toolboxPreviewWrap');
      return {
        enabled: !!btn && !btn.disabled,
        errorText: errEl ? errEl.textContent.replace(/\s+/g, ' ').trim() : '',
        errorCategory: errEl ? (errEl.dataset.precheck || '') : '',
        previewText: wrap ? wrap.textContent.replace(/\s+/g, ' ').trim() : '',
        prompt: (document.getElementById('toolboxPrompt') || {}).textContent || '',
        built: info.built,
        session: info.session,
        msg: (document.getElementById('toolboxMsg') || {}).textContent || '',
        panelHidden: document.getElementById('toolboxPanel').classList.contains('hidden')
      };
    });
    const p24Snapshot = () => page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      return {
        snapshot: api.snapshot(),
        history: api.history().length,
        validation: { status: v.status, updatedAt: v.updatedAt, codes: (v.errors || []).map((e) => e.code) },
        lastBatch: api.lastActionBatch(),
        selection: api.state.selection ? JSON.parse(JSON.stringify(api.state.selection)) : null,
        points: [...api.state.points.keys()],
        shapes: api.state.shapes.map((s) => s.type + ':' + (s.a || '') + (s.b || '') + (s.pts ? s.pts.join('') : '')),
        conds: api.state.conditions.map((c) => c.kind),
        authBars: document.querySelectorAll('.redefine-confirm, .param-confirm').length
      };
    });
    const p24Cancel = async () => {
      await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
      await page.waitForTimeout(90);
    };

    // 1) 共线三点构造三角形：Validator 判定多边形退化，确认前拦截，且模型/历史/授权/验证状态不变
    await p24Setup('点 A (-2,0)\n点 B (0,0)\n点 C (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="triangle"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B']);
    const p24TriBefore = await p24Snapshot();
    await p24Pick(['C']);
    const p24TriPanel = await p24Panel();
    const p24TriAfter = await p24Snapshot();
    check('P2-4 共线三点构造三角形在确认前被拦截并禁用确认',
      !p24TriPanel.enabled && p24TriPanel.errorCategory === 'geometry-conflict' &&
      /几何冲突或退化/.test(p24TriPanel.errorText) && /面积为 0|退化/.test(p24TriPanel.errorText) &&
      /几何冲突或退化/.test(p24TriPanel.prompt) &&
      p24TriPanel.built && p24TriPanel.built.ok === false && p24TriPanel.built.precheck &&
      p24TriPanel.built.precheck.status === 'blocked' &&
      p24TriPanel.built.precheck.category === 'geometry-conflict' &&
      p24TriPanel.built.precheck.issues.some((i) => i.code === 'POLYGON_DEGENERATE' && i.status === 'conflict') &&
      p24TriPanel.session && p24TriPanel.session.toolId === 'triangle' &&
      !p24TriPanel.panelHidden,
      JSON.stringify(p24TriPanel));
    check('P2-4 预演失败后真实模型、历史、授权状态、验证状态与上次执行记录完全不变',
      JSON.stringify(p24TriAfter) === JSON.stringify(p24TriBefore) &&
      p24TriAfter.authBars === 0 &&
      JSON.stringify(p24TriAfter.points) === JSON.stringify(['A', 'B', 'C']) &&
      p24TriAfter.shapes.length === 0 && p24TriAfter.conds.length === 0 &&
      p24TriAfter.selection === p24TriBefore.selection,
      JSON.stringify({ before: p24TriBefore, after: p24TriAfter }));
    await p24Cancel();

    // 2) 三点共线作高：构造阶段即失败（垂足与起点重合），不进入确认
    await p24Setup('点 A (0,0)\n点 B (2,0)\n点 C (4,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="altitude"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B']);
    const p24AltBefore = await p24Snapshot();
    await p24Pick(['C']);
    const p24AltPanel = await p24Panel();
    const p24AltAfter = await p24Snapshot();
    check('P2-4 三点共线作高在确认前被拦截并提示构造成因',
      !p24AltPanel.enabled && p24AltPanel.errorCategory === 'construction-failure' &&
      /构造失败/.test(p24AltPanel.errorText) && /已在直线|垂足与起点重合/.test(p24AltPanel.errorText) &&
      p24AltPanel.built && p24AltPanel.built.ok === false && p24AltPanel.built.precheck &&
      p24AltPanel.built.precheck.category === 'construction-failure' &&
      p24AltPanel.built.precheck.issues.some((i) => /已在直线|垂足与起点重合/.test(i.message)) &&
      JSON.stringify(p24AltAfter) === JSON.stringify(p24AltBefore) &&
      p24AltAfter.points.join('') === 'ABC' && p24AltAfter.shapes.length === 0 && p24AltAfter.conds.length === 0,
      JSON.stringify({ panel: p24AltPanel, before: p24AltBefore, after: p24AltAfter }));
    await p24Cancel();

    // 3) 重合点构造线段：中线中点为底边中点，恰好与顶点 A 重合 → 产生零长度线段
    await p24Setup('点 A (0,0)\n点 B (-2,0)\n点 C (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="median"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B']);
    const p24CoinBefore = await p24Snapshot();
    await p24Pick(['C']);
    const p24CoinPanel = await p24Panel();
    const p24CoinAfter = await p24Snapshot();
    check('P2-4 重合点构造线段（中点 D 与顶点 A 重合）在确认前被拦截',
      !p24CoinPanel.enabled && p24CoinPanel.errorCategory === 'geometry-conflict' &&
      /几何冲突或退化/.test(p24CoinPanel.errorText) && /重合|退化/.test(p24CoinPanel.errorText) &&
      p24CoinPanel.built && p24CoinPanel.built.ok === false && p24CoinPanel.built.precheck &&
      p24CoinPanel.built.precheck.category === 'geometry-conflict' &&
      p24CoinPanel.built.precheck.issues.some((i) => i.code === 'SEGMENT_DEGENERATE' && i.status === 'conflict') &&
      p24CoinPanel.built.actions.some((a) => a.type === 'createSegment' && a.a === 'A' && a.b === 'D') &&
      JSON.stringify(p24CoinAfter) === JSON.stringify(p24CoinBefore) &&
      !p24CoinAfter.points.includes('D') && p24CoinAfter.shapes.length === 0,
      JSON.stringify({ panel: p24CoinPanel, before: p24CoinBefore, after: p24CoinAfter }));
    await p24Cancel();

    // 3b) 无效几何条件：给不平行两条线段设置平行条件 → 新增约束冲突，确认前拦截
    await p24Setup('点 A (-2,0)\n点 B (2,0)\n点 C (-3,1)\n点 D (-1,2)\n线段 AB\n线段 CD',
      { cx: 0, cy: 1, scale: 60 });
    await page.locator('#toolboxCats [data-toolbox-tool="parallel"]').click();
    await page.waitForTimeout(100);
    const p24ParaP1 = await tbMathScreen(-1, 0);
    await page.mouse.click(p24ParaP1.x, p24ParaP1.y);
    await page.waitForTimeout(95);
    const p24ParaBefore = await p24Snapshot();
    const p24ParaP2 = await tbMathScreen(-2, 1.5);
    await page.mouse.click(p24ParaP2.x, p24ParaP2.y);
    await page.waitForTimeout(120);
    const p24ParaPanel = await p24Panel();
    const p24ParaAfter = await p24Snapshot();
    check('P2-4 不满足几何关系的条件设置在确认前被拦截',
      !p24ParaPanel.enabled && p24ParaPanel.errorCategory === 'geometry-conflict' &&
      /几何冲突或退化/.test(p24ParaPanel.errorText) && /不满足平行关系/.test(p24ParaPanel.errorText) &&
      p24ParaPanel.built && p24ParaPanel.built.ok === false && p24ParaPanel.built.precheck &&
      p24ParaPanel.built.precheck.category === 'geometry-conflict' &&
      p24ParaPanel.built.precheck.issues.some((i) => i.code === 'CONSTRAINT_PARALLEL_UNSATISFIED' && i.status === 'conflict') &&
      JSON.stringify(p24ParaAfter) === JSON.stringify(p24ParaBefore) &&
      p24ParaAfter.conds.length === 0,
      JSON.stringify({ panel: p24ParaPanel, before: p24ParaBefore, after: p24ParaAfter }));
    await p24Cancel();

    // 4) 正常非退化三角形：预演通过，确认执行结果与预演一致
    await p24Setup('点 A (0,2)\n点 B (-2,0)\n点 C (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="triangle"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B', 'C']);
    const p24NormalTri = await p24Panel();
    const p24NormalTriHistBefore = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const p24NormalTriAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      return {
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
        last: ((api.lastActionBatch() || {}).actions || []),
        polygons: api.state.shapes.filter((s) => s.type === 'polygon').map((s) => (s.pts || []).join('')),
        status: v.status,
        errorCodes: v.errors.map((e) => e.code),
        hist: api.history().length
      };
    });
    check('P2-4 正常非退化三角形通过预演，确认后结果与预演一致',
      p24NormalTri.enabled && p24NormalTri.built && p24NormalTri.built.ok === true &&
      p24NormalTri.built.precheck && p24NormalTri.built.precheck.status === 'passed' &&
      p24NormalTri.built.precheck.category === null &&
      p24NormalTri.built.precheck.changed === true &&
      p24NormalTri.built.precheck.resultStatus === 'valid' &&
      p24NormalTri.built.actions.length === 1 && p24NormalTri.built.actions[0].type === 'createPolygon' &&
      p24NormalTriAfter.hidden && p24NormalTriAfter.polygons.includes('ABC') &&
      JSON.stringify(p24NormalTriAfter.last) === JSON.stringify(p24NormalTri.built.actions) &&
      p24NormalTriAfter.status === p24NormalTri.built.precheck.resultStatus &&
      p24NormalTriAfter.errorCodes.length === 0 && p24NormalTriAfter.hist === p24NormalTriHistBefore + 1,
      JSON.stringify({ before: p24NormalTri, after: p24NormalTriAfter }));

    // 5) 正常作高：垂足与高线段均通过预演，确认后与预演一致
    await p24Setup('点 A (0,2)\n点 B (-2,0)\n点 C (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="altitude"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B', 'C']);
    const p24NormalAlt = await p24Panel();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const p24NormalAltAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      const pos = api.getPositions();
      const D = api.state.points.get('D');
      return {
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
        last: ((api.lastActionBatch() || {}).actions || []),
        D: D ? { type: D.type, x: pos.D && pos.D.x, y: pos.D && pos.D.y, scope: D.scope } : null,
        segAD: api.state.shapes.some((s) => s.type === 'segment' &&
          ((s.a === 'A' && s.b === 'D') || (s.a === 'D' && s.b === 'A'))),
        right: api.state.conditions.filter((c) => c.kind === 'rightAngle').map((c) => ({ v: c.v, a: c.a, b: c.b })),
        status: v.status,
        errorCodes: v.errors.map((e) => e.code)
      };
    });
    check('P2-4 正常作高通过预演，确认后垂足、高线段与预演一致',
      p24NormalAlt.enabled && p24NormalAlt.built && p24NormalAlt.built.ok === true &&
      p24NormalAlt.built.precheck && p24NormalAlt.built.precheck.status === 'passed' &&
      p24NormalAlt.built.precheck.changed === true &&
      p24NormalAlt.built.precheck.resultStatus === 'valid' &&
      p24NormalAlt.built.actions.map((a) => a.type).join(',') === 'createFoot,createSegment' &&
      p24NormalAltAfter.hidden &&
      JSON.stringify(p24NormalAltAfter.last) === JSON.stringify(p24NormalAlt.built.actions) &&
      p24NormalAltAfter.status === p24NormalAlt.built.precheck.resultStatus &&
      p24NormalAltAfter.errorCodes.length === 0 && p24NormalAltAfter.D &&
      p24NormalAltAfter.D.type === 'foot' && p24NormalAltAfter.D.scope === 'line' &&
      Math.abs(p24NormalAltAfter.D.x) < 1e-9 && Math.abs(p24NormalAltAfter.D.y) < 1e-9 &&
      p24NormalAltAfter.segAD && p24NormalAltAfter.right.length === 1 &&
      p24NormalAltAfter.right[0].v === 'D' && p24NormalAltAfter.right[0].a === 'A' &&
      p24NormalAltAfter.right[0].b === 'B',
      JSON.stringify({ before: p24NormalAlt, after: p24NormalAltAfter }));

    // 6) 正常中点
    await p24Setup('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B']);
    const p24Mid = await p24Panel();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const p24MidAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      const pos = api.getPositions();
      const C = api.state.points.get('C');
      return {
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
        last: ((api.lastActionBatch() || {}).actions || []),
        C: C ? { type: C.type, x: pos.C && pos.C.x, y: pos.C && pos.C.y } : null,
        status: v.status,
        errorCodes: v.errors.map((e) => e.code)
      };
    });
    check('P2-4 正常中点通过预演，确认后结果与预演一致',
      p24Mid.enabled && p24Mid.built && p24Mid.built.ok === true &&
      p24Mid.built.precheck && p24Mid.built.precheck.status === 'passed' &&
      p24Mid.built.precheck.changed === true && p24Mid.built.precheck.resultStatus === 'valid' &&
      p24Mid.built.actions.length === 1 && p24Mid.built.actions[0].type === 'createMidpoint' &&
      p24MidAfter.hidden && JSON.stringify(p24MidAfter.last) === JSON.stringify(p24Mid.built.actions) &&
      p24MidAfter.status === p24Mid.built.precheck.resultStatus &&
      p24MidAfter.errorCodes.length === 0 && p24MidAfter.C && p24MidAfter.C.type === 'mid' &&
      Math.abs(p24MidAfter.C.x) < 1e-9 && Math.abs(p24MidAfter.C.y) < 1e-9,
      JSON.stringify({ before: p24Mid, after: p24MidAfter }));

    // 7) 正常中线
    await p24Setup('点 A (-2,0)\n点 B (2,0)\n点 C (0,2)');
    await page.locator('#toolboxCats [data-toolbox-tool="median"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['C', 'A', 'B']);
    const p24Median = await p24Panel();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const p24MedianAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      const pos = api.getPositions();
      const D = api.state.points.get('D');
      return {
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
        last: ((api.lastActionBatch() || {}).actions || []),
        D: D ? { type: D.type, x: pos.D && pos.D.x, y: pos.D && pos.D.y } : null,
        segCD: api.state.shapes.some((s) => s.type === 'segment' &&
          ((s.a === 'C' && s.b === 'D') || (s.a === 'D' && s.b === 'C'))),
        status: v.status,
        errorCodes: v.errors.map((e) => e.code)
      };
    });
    check('P2-4 正常中线通过预演，确认后生成中点与中线且与预演一致',
      p24Median.enabled && p24Median.built && p24Median.built.ok === true &&
      p24Median.built.precheck && p24Median.built.precheck.status === 'passed' &&
      p24Median.built.precheck.changed === true && p24Median.built.precheck.resultStatus === 'valid' &&
      p24Median.built.actions.map((a) => a.type).join(',') === 'createMidpoint,createSegment' &&
      p24MedianAfter.hidden && JSON.stringify(p24MedianAfter.last) === JSON.stringify(p24Median.built.actions) &&
      p24MedianAfter.status === p24Median.built.precheck.resultStatus &&
      p24MedianAfter.errorCodes.length === 0 && p24MedianAfter.D && p24MedianAfter.D.type === 'mid' &&
      Math.abs(p24MedianAfter.D.x) < 1e-9 && Math.abs(p24MedianAfter.D.y) < 1e-9 &&
      p24MedianAfter.segCD,
      JSON.stringify({ before: p24Median, after: p24MedianAfter }));

    // 8) 正常角平分线
    await p24Setup('点 A (-3,-1)\n点 B (3,-1)\n点 C (0,2)');
    await page.locator('#toolboxCats [data-toolbox-tool="bisector"]').click();
    await page.waitForTimeout(100);
    await p24Pick(['A', 'B', 'C']);
    const p24Bis = await p24Panel();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(260);
    const p24BisAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      const D = api.state.points.get('D');
      return {
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
        last: ((api.lastActionBatch() || {}).actions || []),
        dType: D && D.type,
        rays: api.state.shapes.filter((s) => s.type === 'ray').map((s) => s.a + s.b),
        status: v.status,
        errorCodes: v.errors.map((e) => e.code)
      };
    });
    check('P2-4 正常角平分线通过预演，确认后结果与预演一致',
      p24Bis.enabled && p24Bis.built && p24Bis.built.ok === true &&
      p24Bis.built.precheck && p24Bis.built.precheck.ok === true &&
      /passed|warning/.test(p24Bis.built.precheck.status) &&
      p24Bis.built.precheck.changed === true &&
      p24Bis.built.actions.map((a) => a.type).join(',') === 'createBisectorPoint,createRay' &&
      p24BisAfter.hidden && JSON.stringify(p24BisAfter.last) === JSON.stringify(p24Bis.built.actions) &&
      p24BisAfter.status === p24Bis.built.precheck.resultStatus &&
      p24BisAfter.errorCodes.length === 0 && p24BisAfter.dType === 'bisectorPt' &&
      p24BisAfter.rays.includes('AD'),
      JSON.stringify({ before: p24Bis, after: p24BisAfter }));

    // 9) 无法安全预演时明确提示暂不支持预检查，不得假装通过
    await p24Setup('点 A (-2,0)\n点 B (2,0)');
    await page.locator('#toolboxCats [data-toolbox-tool="midpoint"]').click();
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      window.__p24SavedValidator = window.GeoValidator;
      window.GeoValidator = null;
    });
    try {
      await p24Pick(['A', 'B']);
      const p24Unsupported = await p24Panel();
      check('P2-4 无法安全预演时明确提示暂不支持预检查且禁用确认',
        !p24Unsupported.enabled && p24Unsupported.errorCategory === 'unsupported' &&
        /暂不支持预检查/.test(p24Unsupported.errorText) &&
        p24Unsupported.built && p24Unsupported.built.ok === false && p24Unsupported.built.precheck &&
        p24Unsupported.built.precheck.status === 'blocked' &&
        p24Unsupported.built.precheck.category === 'unsupported' &&
        !p24Unsupported.panelHidden,
        JSON.stringify(p24Unsupported));
    } finally {
      await page.evaluate(() => {
        if (window.__p24SavedValidator) window.GeoValidator = window.__p24SavedValidator;
        delete window.__p24SavedValidator;
      });
    }
    const p24Restored = await page.evaluate(() => {
      const v = window.GeoApp.validateGeometry();
      return { hasValidator: !!window.GeoValidator, status: v && v.status };
    });
    check('P2-4 恢复验证器后应用校验与工具箱清理正常',
      p24Restored.hasValidator && !!p24Restored.status,
      JSON.stringify(p24Restored));
    await p24Cancel();

    /* ---------- P1-1 授权确认与当前预览一致（授权绑定校验） ---------- */
    // 快照：模型、历史、上次执行批次、验证状态——用于验证旧授权回调触发后零副作用
    const p11Snap = () => page.evaluate(() => {
      const api = window.GeoApp;
      return {
        points: [...api.state.points.entries()].map(([n, p]) => ({ n, x: p.x, y: p.y, t: p.type })),
        shapes: api.state.shapes.map((s) => s.type + ':' + s.a + s.b),
        conds: api.state.conditions.map((c) => c.kind || c.type),
        hist: api.history().length,
        lastBatch: JSON.stringify(api.lastActionBatch() || {}),
        validation: (api.validateGeometry() || {}).status
      };
    });
    // 触发已保存的旧授权按钮：授权条 DOM 已被移除时，重新挂载并点击，
    // 走 document 委托 → settleRedefine → 旧 retry 闭包的完整真实路径
    const p11SaveOldBtn = () => page.evaluate(() => {
      window.__p11OldBtn = document.querySelector('#toolboxMsg [data-redefine="confirm"]');
      return !!window.__p11OldBtn;
    });
    const p11TriggerOld = () => page.evaluate(() => {
      if (!window.__p11OldBtn) return 'no-btn';
      document.body.appendChild(window.__p11OldBtn);
      window.__p11OldBtn.click();
      window.__p11OldBtn.remove();
      return 'clicked';
    });
    const p11SetupLength = async (value) => {
      await page.evaluate(() => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText('点 A (0,0)\n点 B (3,0)', {});
        api.state.view = { cx: 0, cy: 0, scale: 50 };
        api.refresh();
      });
      await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
      await page.waitForTimeout(120);
      for (const name of ['A', 'B']) {
        const p = await tbPointScreen(name);
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(110);
      }
      await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill(value);
      await page.waitForTimeout(150);
      await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
      await page.waitForTimeout(280);
      return p11SaveOldBtn();
    };

    // 基线：长度 5 首次确认生成授权条
    const p11BaseHasBar = await p11SetupLength('5');
    check('P1-1 前置：长度 5 首次确认生成授权条', p11BaseHasBar, String(p11BaseHasBar));
    const p11ABase = await p11Snap();

    /* A. 参数变化 5→7：旧授权立即失效，新预览生成新授权流程 */
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('7');
    await page.waitForTimeout(180);
    const p11ABars = await page.evaluate(() => document.querySelectorAll('#toolboxMsg .redefine-confirm').length);
    check('P1-1 A 参数变化后旧授权条立即从 DOM 移除', p11ABars === 0, String(p11ABars));
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11A1 = await p11Snap();
    const p11A1Toast = await page.evaluate(() => document.getElementById('toast').textContent);
    check('P1-1 A 旧授权回调触发被绑定校验拒绝且零副作用',
      p11A1Toast.includes('该授权已失效') && JSON.stringify(p11A1) === JSON.stringify(p11ABase),
      JSON.stringify({ toast: p11A1Toast, snap: p11A1, base: p11ABase }));
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(300);
    const p11ANew = await page.evaluate(() => {
      const el = document.querySelector('#toolboxMsg .redefine-confirm');
      return {
        id: el ? el.dataset.redefineId : null,
        text: el ? el.textContent : '',
        oldId: window.__p11OldBtn ? window.__p11OldBtn.dataset.redefineId : null,
        builtOk: !!(window.GeoApp.toolboxState() && window.GeoApp.toolboxState().built &&
          window.GeoApp.toolboxState().built.ok)
      };
    });
    check('P1-1 A 新预览生成绑定新参数的新授权条（新 id、含 7、预演通过）',
      !!p11ANew.id && p11ANew.id !== p11ANew.oldId && /7/.test(p11ANew.text) && p11ANew.builtOk,
      JSON.stringify(p11ANew));
    // 授权等待期间旧回调再触发：不得影响新授权条
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11AMid = await page.evaluate(() => {
      const el = document.querySelector('#toolboxMsg .redefine-confirm');
      return {
        bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length,
        barId: el ? el.dataset.redefineId : null,
        conds: window.GeoApp.state.conditions.length,
        b: window.GeoApp.getPositions().B
      };
    });
    check('P1-1 A 旧回调在新授权条出现后触发不影响新授权条且不执行',
      p11AMid.bars === 1 && p11AMid.barId === p11ANew.id && p11AMid.conds === 0 &&
      p11AMid.b && Math.abs(p11AMid.b.x - 3) < 1e-6,
      JSON.stringify(p11AMid));
    await page.locator('#toolboxMsg [data-redefine="confirm"]').click();
    await page.waitForTimeout(320);
    const p11AEnd = await page.evaluate(() => ({
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind || c.type, value: c.value })),
      b: window.GeoApp.getPositions().B,
      hist: window.GeoApp.history().length,
      toast: document.getElementById('toast').textContent
    }));
    check('P1-1 A 新授权条确认后执行新预览（AB=7，历史 +1）',
      p11AEnd.hidden && p11AEnd.conds.some((c) => c.kind === 'length' && Math.abs(c.value - 7) < 1e-9) &&
      p11AEnd.b && Math.abs(p11AEnd.b.x - 7) < 1e-6 && p11AEnd.hist === p11ABase.hist + 1,
      JSON.stringify(p11AEnd));

    /* B. 参数非法 5→-1：预览报错、确认禁用、旧回调拒绝、会话存活 */
    const p11BHasBar = await p11SetupLength('5');
    check('P1-1 B 前置：值 5 生成授权条', p11BHasBar, String(p11BHasBar));
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('-1');
    await page.waitForTimeout(200);
    const p11B = await page.evaluate(() => ({
      bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length,
      preview: document.getElementById('toolboxPreviewWrap').textContent,
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled,
      session: !!(window.GeoApp.toolboxState() && window.GeoApp.toolboxState().session)
    }));
    const p11BSnap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11BAfter = await p11Snap();
    check('P1-1 B 参数非法时旧授权失效、预览报错、确认禁用、旧回调拒绝且会话存活',
      p11B.bars === 0 && !p11B.enabled && p11B.session &&
      /长度必须是大于 0 的数值/.test(p11B.preview) &&
      JSON.stringify(p11BAfter) === JSON.stringify(p11BSnap),
      JSON.stringify({ ui: p11B, snap: p11BAfter, base: p11BSnap }));

    /* C1. 参数改回原值（5→7→5）：旧授权因版本号单调递增仍失效 */
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(150);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(280);
    check('P1-1 C1 前置：改回 5 后重新生成授权条', await p11SaveOldBtn());
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('7');
    await page.waitForTimeout(150);
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(150);
    const p11C1Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11C1After = await p11Snap();
    const p11C1Toast = await page.evaluate(() => document.getElementById('toast').textContent);
    check('P1-1 C1 参数改回原值后旧授权仍失效（不复活）',
      p11C1Toast.includes('该授权已失效') && JSON.stringify(p11C1After) === JSON.stringify(p11C1Snap),
      JSON.stringify({ toast: p11C1Toast, snap: p11C1After, base: p11C1Snap }));

    /* C2. 重选对象（清除端点 B 重新选择）：旧授权失效 */
    await page.locator('#toolboxPanel [data-toolbox-clear="b"]').click();
    await page.waitForTimeout(200);
    const p11C2Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11C2After = await p11Snap();
    check('P1-1 C2 重选对象（清除端点）后旧授权回调不执行',
      JSON.stringify(p11C2After) === JSON.stringify(p11C2Snap),
      JSON.stringify({ snap: p11C2After, base: p11C2Snap }));
    // 重新选择 B 并生成新授权条，供 C3/C4 使用
    const p11C2B = await tbPointScreen('B');
    await page.mouse.click(p11C2B.x, p11C2B.y);
    await page.waitForTimeout(150);
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(150);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(280);
    check('P1-1 C2 前置：重选 B 后生成新授权条', await p11SaveOldBtn());

    /* C3. 切换工具：purge 后旧授权记录被清理，回调无法执行 */
    await page.locator('#toolboxCats [data-toolbox-tool="point"]').click();
    await page.waitForTimeout(200);
    const p11C3Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11C3After = await p11Snap();
    const p11C3Ui = await page.evaluate(() => ({
      session: !!(window.GeoApp.toolboxState() && window.GeoApp.toolboxState().session),
      conds: window.GeoApp.state.conditions.length
    }));
    check('P1-1 C3 切换工具后旧授权回调无法执行且新会话正常',
      JSON.stringify(p11C3After) === JSON.stringify(p11C3Snap) && p11C3Ui.session && p11C3Ui.conds === 0,
      JSON.stringify({ snap: p11C3After, base: p11C3Snap, ui: p11C3Ui }));

    /* C4. 取消会话：purge 后旧授权回调无法执行 */
    check('P1-1 C4 前置：长度 5 重新生成授权条', await p11SetupLength('5'));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(220);
    const p11C4Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11C4After = await p11Snap();
    const p11C4Ui = await page.evaluate(() => ({
      session: !!(window.GeoApp.toolboxState() && window.GeoApp.toolboxState().session),
      toast: document.getElementById('toast').textContent
    }));
    check('P1-1 C4 取消会话后旧授权回调无法执行',
      JSON.stringify(p11C4After) === JSON.stringify(p11C4Snap) && !p11C4Ui.session,
      JSON.stringify({ snap: p11C4After, base: p11C4Snap, ui: p11C4Ui }));

    /* C5. 外部改模型：旧授权回调因模型令牌变化被拒绝并关闭会话 */
    check('P1-1 C5 前置：长度 5 生成授权条', await p11SetupLength('5'));
    await page.evaluate(() => window.GeoApp.executeText('点 E (9,9)', {}));
    await page.waitForTimeout(220);
    const p11C5Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(240);
    const p11C5After = await p11Snap();
    const p11C5Ui = await page.evaluate(() => ({
      toast: document.getElementById('toast').textContent,
      session: !!(window.GeoApp.toolboxState() && window.GeoApp.toolboxState().session),
      conds: window.GeoApp.state.conditions.length
    }));
    check('P1-1 C5 外部改模型后旧授权回调被拒绝（模型令牌校验）',
      p11C5Ui.toast.includes('模型已变化') && !p11C5Ui.session && p11C5Ui.conds === 0 &&
      JSON.stringify(p11C5After) === JSON.stringify(p11C5Snap),
      JSON.stringify({ toast: p11C5Ui.toast, snap: p11C5After, base: p11C5Snap }));

    /* C6. 授权等待期间预览再次更新：旧授权随之失效 */
    check('P1-1 C6 前置：长度 5 生成授权条', await p11SetupLength('5'));
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('6');
    await page.waitForTimeout(180);
    const p11C6Bars = await page.evaluate(() => document.querySelectorAll('#toolboxMsg .redefine-confirm').length);
    const p11C6Snap = await p11Snap();
    await p11TriggerOld();
    await page.waitForTimeout(220);
    const p11C6After = await p11Snap();
    check('P1-1 C6 授权等待期间预览更新后旧授权回调不执行',
      p11C6Bars === 0 && JSON.stringify(p11C6After) === JSON.stringify(p11C6Snap),
      JSON.stringify({ bars: p11C6Bars, snap: p11C6After, base: p11C6Snap }));
    await page.evaluate(() => { delete window.__p11OldBtn; });
    await page.evaluate(() => window.GeoApp.newProject());
    await cancelToolboxIfOpen();

    await page.evaluate(() => window.GeoApp.newProject());
    await cancelToolboxIfOpen();

    /* ---------- P2-1（去重）预览流水线：单次构建/预演、确认复用缓存、异常稳定 ---------- */
    // 只读计数包装：GeoValidator.validateDocument 与 ActionEngine.execute；构建/预演次数来自 toolboxDiagnostics
    await page.evaluate(() => {
      if (!window.__p21Wrapped) {
        window.__p21Wrapped = true;
        window.__p21Perf = { validator: 0, engine: 0, diag: null };
        const origValidate = window.GeoValidator.validateDocument;
        window.GeoValidator.validateDocument = function (...args) {
          window.__p21Perf.validator += 1;
          return origValidate.apply(this, args);
        };
        const origExecute = window.__geo.actions.execute;
        window.__geo.actions.execute = function (...args) {
          window.__p21Perf.engine += 1;
          return origExecute.apply(this, args);
        };
      }
    });
    const p21Start = () => page.evaluate(() => {
      window.__p21Perf.validator = 0;
      window.__p21Perf.engine = 0;
      window.__p21Perf.diag = window.GeoApp.toolboxDiagnostics();
    });
    const p21End = () => page.evaluate(() => {
      const now = window.GeoApp.toolboxDiagnostics();
      const start = window.__p21Perf.diag;
      return {
        build: now.buildCalls - start.buildCalls,
        trial: now.trialCalls - start.trialCalls,
        validator: window.__p21Perf.validator,
        engine: window.__p21Perf.engine
      };
    });
    const p21Setup = async (text, view) => page.evaluate(({ text, view }) => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText(text, {});
      api.state.view = view || { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    }, { text, view: view || null });
    const p21OpenTool = async (id) => {
      await page.locator(`#toolboxCats [data-toolbox-tool="${id}"]`).click();
      await page.waitForTimeout(80);
    };
    const p21ClickPoint = async (name) => {
      const p = await tbPointScreen(name);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(90);
    };
    const p21Panel = () => page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      const btn = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      const errEl = document.getElementById('toolboxError');
      const wrap = document.getElementById('toolboxPreviewWrap');
      return {
        enabled: !!btn && !btn.disabled,
        errorText: errEl ? errEl.textContent.replace(/\s+/g, ' ').trim() : '',
        previewText: wrap ? wrap.textContent.replace(/\s+/g, ' ').trim() : '',
        prompt: (document.getElementById('toolboxPrompt') || {}).textContent || '',
        built: info.built,
        session: info.session,
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
      };
    });
    const p21ModelSnap = () => page.evaluate(() => {
      const api = window.GeoApp;
      return {
        points: [...api.state.points.keys()],
        shapes: api.state.shapes.map((s) => s.type + ':' + (s.a || '') + (s.b || '')),
        conds: api.state.conditions.map((c) => c.kind || c.type),
        hist: api.history().length
      };
    });

    /* A1. 画布连续选点：每步仅构建一次，完成步仅一次预演 */
    await p21Setup('点 A (0,0)\n点 B (3,0)');
    await p21OpenTool('segment');
    await p21Start();
    await p21ClickPoint('A');
    const p21PickA = await p21End();
    await p21Start();
    await p21ClickPoint('B');
    const p21PickB = await p21End();
    const p21PickPanel = await p21Panel();
    check('P2-1 去重：画布连续选点每步只构建一次且完成步仅一次预演',
      p21PickA.build === 1 && p21PickA.trial === 0 &&
      p21PickB.build === 1 && p21PickB.trial === 1 && p21PickB.validator === 2 && p21PickB.engine === 1 &&
      p21PickPanel.built && p21PickPanel.built.ok === true && p21PickPanel.enabled &&
      JSON.stringify(p21PickPanel.built.actions) === JSON.stringify([{ type: 'createSegment', a: 'A', b: 'B' }]),
      JSON.stringify({ pickA: p21PickA, pickB: p21PickB, panel: p21PickPanel }));

    /* A2/A3/A4/A5. 参数修改、同值输入、普通面板重绘、清除参数、点击确认 */
    await p21Setup('点 A (0,0)\n点 B (3,0)');
    await p21OpenTool('circle');
    await p21ClickPoint('A');
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(120);
    const p21Param = await p21End();
    await p21Start();
    await page.evaluate(() => {
      const input = document.querySelector('#toolboxPanel [data-toolbox-key="radius"]');
      input.value = '3';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const p21SameValue = await p21End();
    check('P2-1 去重：修改数值参数仅一次构建与预演，同值输入不重复构建',
      p21Param.build === 1 && p21Param.trial === 1 && p21Param.validator === 2 && p21Param.engine === 1 &&
      p21SameValue.build === 0 && p21SameValue.trial === 0 &&
      p21SameValue.validator === 0 && p21SameValue.engine === 0,
      JSON.stringify({ param: p21Param, sameValue: p21SameValue }));

    // 普通面板重绘：对象选齐后点击画布空白只触发提示与面板重绘，不得重建/预演
    const p21Blank = await tbMathScreen(2, 1.5);
    await p21Start();
    await page.mouse.click(p21Blank.x, p21Blank.y);
    await page.waitForTimeout(110);
    const p21Redraw = await p21End();
    const p21RedrawState = await page.evaluate(() => ({
      notice: (document.getElementById('toolboxNotice') || {}).textContent || '',
      builtOk: !!(window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.ok),
      enabled: !document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]').disabled
    }));
    check('P2-1 去重：普通面板重绘不触发构建或预演',
      p21Redraw.build === 0 && p21Redraw.trial === 0 &&
      p21Redraw.validator === 0 && p21Redraw.engine === 0 &&
      /对象已经选齐|确认执行/.test(p21RedrawState.notice) &&
      p21RedrawState.builtOk && p21RedrawState.enabled,
      JSON.stringify({ redraw: p21Redraw, state: p21RedrawState }));

    // 确认执行：复用已保存的预览结果，不再次构建/预演
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(180);
    const p21Confirm = await p21End();
    const p21ConfirmState = await page.evaluate(() => ({
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').map((s) => s.r),
      hist: window.GeoApp.history().length
    }));
    check('P2-1 去重：确认阶段直接执行已预演 Action，不重复构建/预演',
      p21Confirm.build === 0 && p21Confirm.trial === 0 &&
      p21Confirm.engine === 1 && p21Confirm.validator === 1 &&
      p21ConfirmState.hidden && p21ConfirmState.circles.length === 1 &&
      Math.abs(p21ConfirmState.circles[0] - 3) < 1e-9,
      JSON.stringify({ confirm: p21Confirm, state: p21ConfirmState }));

    // 清除参数（点选对象步骤的清除按钮）：只重建一次（候选失败不预演），不因渲染重复构建
    await p21Setup('点 A (0,0)\n点 B (3,0)');
    await p21OpenTool('segment');
    await p21ClickPoint('A');
    await p21ClickPoint('B');
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-clear="b"]').click();
    await page.waitForTimeout(120);
    const p21Clear = await p21End();
    const p21ClearPanel = await p21Panel();
    check('P2-1 去重：清除参数只重建一次且禁用确认，不重复预演/构建',
      p21Clear.build === 1 && p21Clear.trial === 0 &&
      p21ClearPanel.enabled === false && p21ClearPanel.built && p21ClearPanel.built.ok === false &&
      p21ClearPanel.session && p21ClearPanel.session.toolId === 'segment' &&
      p21ClearPanel.session.values && p21ClearPanel.session.values.b === '',
      JSON.stringify({ clear: p21Clear, panel: p21ClearPanel }));
    // 重选被清除的对象后可再次预览并正常确认
    await p21Start();
    await p21ClickPoint('B');
    const p21Reselect = await p21End();
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(180);
    const p21ClearConfirm = await p21End();
    const p21ClearDone = await page.evaluate(() => ({
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      segs: window.GeoApp.state.shapes.filter((s) => s.type === 'segment' && s.a === 'A' && s.b === 'B').length
    }));
    check('P2-1 去重：重选对象后只重建一次，确认复用预览并创建线段',
      p21Reselect.build === 1 && p21Reselect.trial === 1 &&
      p21ClearConfirm.build === 0 && p21ClearConfirm.trial === 0 &&
      p21ClearConfirm.engine === 1 && p21ClearDone.hidden && p21ClearDone.segs === 1,
      JSON.stringify({ reselect: p21Reselect, confirm: p21ClearConfirm, done: p21ClearDone }));

    /* A6 + C. 授权一致性：主确认与授权回调均复用预览，旧授权失效保护继续成立 */
    await p21Setup('点 A (0,0)\n点 B (3,0)');
    await p21OpenTool('length');
    await p21ClickPoint('A');
    await p21ClickPoint('B');
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(120);
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(220);
    const p21AuthMain = await p21End();
    const p21AuthBar = await page.evaluate(() => {
      const el = document.querySelector('#toolboxMsg .redefine-confirm');
      return {
        hasBar: !!el,
        id: el ? el.dataset.redefineId : null,
        builtOk: !!(window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.ok),
        conds: window.GeoApp.state.conditions.length
      };
    });
    check('P2-1 去重：产生授权条的主确认不重建/不重复预演，授权条仍要求确认',
      p21AuthMain.build === 0 && p21AuthMain.trial === 0 &&
      p21AuthBar.hasBar && p21AuthBar.conds === 0 && p21AuthBar.builtOk,
      JSON.stringify({ main: p21AuthMain, bar: p21AuthBar }));

    // 参数变化使旧授权失效（缓存更新同步失效）
    await page.evaluate(() => { window.__p21OldBtn = document.querySelector('#toolboxMsg [data-redefine="confirm"]'); });
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('7');
    await page.waitForTimeout(150);
    const p21Change = await p21End();
    const p21OldTrigger = await page.evaluate(() => {
      document.getElementById('toast').textContent = '';
      const btn = window.__p21OldBtn;
      if (!btn) return { triggered: false };
      document.body.appendChild(btn);
      btn.click();
      btn.remove();
      return { triggered: true, bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length };
    });
    await page.waitForTimeout(180);
    const p21OldResult = await page.evaluate(() => ({
      toast: document.getElementById('toast').textContent,
      conds: window.GeoApp.state.conditions.length,
      b: window.GeoApp.getPositions().B
    }));
    check('P2-1 去重：参数变化缓存更新使旧授权失效且旧回调零执行',
      p21Change.build === 1 && p21Change.trial === 1 &&
      p21OldTrigger.triggered && p21OldTrigger.bars === 0 &&
      p21OldResult.toast.includes('该授权已失效') &&
      p21OldResult.conds === 0 && p21OldResult.b && Math.abs(p21OldResult.b.x - 3) < 1e-6,
      JSON.stringify({ change: p21Change, oldResult: p21OldResult }));

    // 新预览生成新授权条，授权回调复用预览执行
    await p21Start();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(220);
    const p21NewBar = await p21End();
    const p21NewBarId = await page.evaluate(() => {
      const el = document.querySelector('#toolboxMsg .redefine-confirm');
      return el ? el.dataset.redefineId : null;
    });
    await p21Start();
    await page.locator('#toolboxMsg [data-redefine="confirm"]').click();
    await page.waitForTimeout(240);
    const p21AuthConfirm = await p21End();
    const p21AuthDone = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind || c.type, value: c.value })),
      b: window.GeoApp.getPositions().B,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length
    }));
    check('P2-1 去重：授权回调复用预览并执行，不重建/不重复预演',
      p21NewBar.build === 0 && p21NewBar.trial === 0 && !!p21NewBarId &&
      p21AuthConfirm.build === 0 && p21AuthConfirm.trial === 0 &&
      p21AuthDone.hidden && p21AuthDone.bars === 0 &&
      p21AuthDone.b && Math.abs(p21AuthDone.b.x - 7) < 1e-6 &&
      p21AuthDone.conds.some((c) => c.kind === 'length' && Math.abs(c.value - 7) < 1e-9),
      JSON.stringify({ newBar: p21NewBar, confirm: p21AuthConfirm, done: p21AuthDone }));
    await page.evaluate(() => { delete window.__p21OldBtn; });

    /* B. 异常稳定性：构建/验证/引擎异常均保存失败状态，后续渲染不得覆盖 */
    const p21ExceptionFlow = async (label, installCode, marker) => {
      await p21Setup('点 A (0,0)\n点 B (3,0)');
      await p21OpenTool('circle');
      await p21ClickPoint('A');
      const before = await p21ModelSnap();
      await page.evaluate(installCode);
      await page.evaluate(() => {
        const input = document.querySelector('#toolboxPanel [data-toolbox-key="radius"]');
        input.value = '3';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.evaluate(() => { if (window.__p21RestoreFault) { window.__p21RestoreFault(); delete window.__p21RestoreFault; } });
      await page.waitForTimeout(80);
      const failed = await p21Panel();
      const afterFail = await p21ModelSnap();
      // 故障已移除；触发普通面板重绘：若渲染仍隐式重建会恢复为可确认，必须不发生
      const blank = await tbMathScreen(2, 1.5);
      await p21Start();
      await page.mouse.click(blank.x, blank.y);
      await page.waitForTimeout(110);
      const redrawCounts = await p21End();
      const afterRender = await p21Panel();
      const afterRenderSnap = await p21ModelSnap();
      check(`P2-1 异常稳定：${label}保存失败且禁用确认，渲染不覆盖异常、零副作用`,
        failed.built && failed.built.ok === false && failed.enabled === false &&
        failed.errorText.includes(marker) &&
        afterRender.built && afterRender.built.ok === false &&
        afterRender.enabled === false && afterRender.errorText === failed.errorText &&
        redrawCounts.build === 0 && redrawCounts.trial === 0 &&
        JSON.stringify(afterFail) === JSON.stringify(before) &&
        JSON.stringify(afterRenderSnap) === JSON.stringify(before),
        JSON.stringify({ label, failed, afterRender, redrawCounts, before, afterFail, afterRenderSnap }));
      // 只有新的有效用户操作（修改参数）才允许重新构建预览并恢复可用
      await p21Start();
      await page.evaluate(() => {
        const input = document.querySelector('#toolboxPanel [data-toolbox-key="radius"]');
        input.value = '4';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const recovered = await p21Panel();
      const recoveryCounts = await p21End();
      check(`P2-1 异常恢复：${label}后新的有效操作只重建一次并恢复可用`,
        recoveryCounts.build === 1 && recoveryCounts.trial === 1 &&
        recovered.built && recovered.built.ok === true && recovered.enabled === true,
        JSON.stringify({ label, recoveryCounts, recovered }));
      await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
      await page.waitForTimeout(80);
    };

    await p21ExceptionFlow('候选构建异常',
      () => {
        const orig = window.GeoToolbox.build;
        window.GeoToolbox.build = function () { throw new Error('build-boom'); };
        window.__p21RestoreFault = () => { window.GeoToolbox.build = orig; };
      }, 'build-boom');

    await p21ExceptionFlow('基线验证异常',
      () => {
        const orig = window.GeoValidator.validateDocument;
        let calls = 0;
        window.GeoValidator.validateDocument = function (...args) {
          calls += 1;
          if (calls === 1) throw new Error('baseline-boom');
          return orig.apply(this, args);
        };
        window.__p21RestoreFault = () => { window.GeoValidator.validateDocument = orig; };
      }, 'baseline-boom');

    await p21ExceptionFlow('结果验证异常',
      () => {
        const orig = window.GeoValidator.validateDocument;
        let calls = 0;
        window.GeoValidator.validateDocument = function (...args) {
          calls += 1;
          if (calls === 2) throw new Error('result-boom');
          return orig.apply(this, args);
        };
        window.__p21RestoreFault = () => { window.GeoValidator.validateDocument = orig; };
      }, 'result-boom');

    await p21ExceptionFlow('沙箱 ActionEngine 异常',
      () => {
        const orig = window.__geo.actions.execute;
        window.__geo.actions.execute = function () { throw new Error('sandbox-boom'); };
        window.__p21RestoreFault = () => { window.__geo.actions.execute = orig; };
      }, 'sandbox-boom');

    /* ---------- P3-A/P3-B：诊断接口隔离、预检快照保护、预览不修改项目元数据 ---------- */
    // P3-A1：toolboxState() 返回深拷贝，外部修改嵌套对象不影响内部缓存与实际执行
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(80);
    {
      const pA = await tbPointScreen('A');
      await page.mouse.click(pA.x, pA.y);
      await page.waitForTimeout(80);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p3Isolation = await page.evaluate(() => {
      const snapshot = () => JSON.stringify(window.GeoApp.toolboxState());
      const orig = snapshot();
      const origParsed = JSON.parse(orig);
      const s1 = window.GeoApp.toolboxState();
      s1.session.values.radius = '99';
      s1.session.toolId = 'length';
      s1.built.ok = false;
      s1.built.error = 'hacked';
      s1.built.actions[0].radius = 99;
      s1.built.actions[0].type = 'createSegment';
      s1.built.actions.push({ type: 'hack' });
      s1.built.preview[0] = 'hacked';
      s1.built.precheck.ok = false;
      s1.built.precheck.category = 'hacked';
      s1.built.precheck.issues.push({ code: 'HACK' });
      const s2 = window.GeoApp.toolboxState();
      return {
        unchanged: snapshot() === orig,
        sessionToolId: s2.session && s2.session.toolId,
        sessionRadius: s2.session && s2.session.values && s2.session.values.radius,
        action: s2.built && s2.built.actions && s2.built.actions[0],
        actionsLength: s2.built && s2.built.actions && s2.built.actions.length,
        precheckSame: JSON.stringify(s2.built && s2.built.precheck) === JSON.stringify(origParsed.built.precheck),
        previewSame: JSON.stringify(s2.built && s2.built.preview) === JSON.stringify(origParsed.built.preview),
        distinctRefs: s2.session.values !== s1.session.values &&
          s2.built.actions !== s1.built.actions &&
          s2.built.actions[0] !== s1.built.actions[0] &&
          s2.built.precheck !== s1.built.precheck &&
          s2.built.precheck.issues !== s1.built.precheck.issues &&
          s2.built.preview !== s1.built.preview
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(150);
    const p3IsolationRun = await page.evaluate(() => ({
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').map((s) => s.r),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    check('P3-A toolboxState 深拷贝隔离，外部修改嵌套数据不影响缓存与实际执行',
      p3Isolation.unchanged && p3Isolation.sessionToolId === 'circle' && p3Isolation.sessionRadius === '3' &&
      p3Isolation.action && p3Isolation.action.type === 'createCircle' &&
      Math.abs(p3Isolation.action.radius - 3) < 1e-9 && p3Isolation.actionsLength === 1 &&
      p3Isolation.precheckSame && p3Isolation.previewSame && p3Isolation.distinctRefs &&
      p3IsolationRun.hidden && p3IsolationRun.circles.length === 1 &&
      Math.abs(p3IsolationRun.circles[0] - 3) < 1e-9,
      JSON.stringify({ p3Isolation, p3IsolationRun }));

    // P3-A2：独立一致性保护——绕过 toolboxState 深拷贝直接污染内部缓存 Action，确认必须被拒绝
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(80);
    {
      const pA = await tbPointScreen('A');
      await page.mouse.click(pA.x, pA.y);
      await page.waitForTimeout(80);
    }
    await page.evaluate(() => {
      const origBuild = window.GeoToolbox.build;
      window.__p3OrigBuild = origBuild;
      window.__p3Captured = null;
      window.GeoToolbox.build = function (...args) {
        const res = origBuild.apply(this, args);
        if (res && res.ok && !window.__p3Captured && Array.isArray(res.actions) &&
          res.actions.some((a) => a.type === 'createCircle')) window.__p3Captured = res.actions;
        return res;
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p3Tamper = await page.evaluate(() => {
      window.GeoToolbox.build = window.__p3OrigBuild;
      delete window.__p3OrigBuild;
      const captured = window.__p3Captured;
      window.__p3Captured = null;
      if (!captured) return { captured: false };
      const before = JSON.stringify(window.GeoApp.toolboxState().built.actions);
      captured[0].radius = 99;
      const after = JSON.stringify(window.GeoApp.toolboxState().built.actions);
      return { captured: true, before, after, mutated: captured[0].radius };
    });
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(150);
    const p3TamperRun = await page.evaluate(() => ({
      toast: document.getElementById('toast').textContent,
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').length,
      session: !!window.GeoApp.toolboxState().session,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      hist: window.GeoApp.history().length
    }));
    check('P3-A 预检快照独立保护：绕过深拷贝污染内部缓存 Action 后确认被拒绝且零执行',
      p3Tamper.captured && /"radius":3/.test(p3Tamper.before) &&
      /"radius":99/.test(p3Tamper.after) && p3Tamper.mutated === 99 &&
      p3TamperRun.circles === 0 && p3TamperRun.session === false &&
      p3TamperRun.toast.includes('模型已变化或原预览已失效') && p3TamperRun.hist === 2,
      JSON.stringify({ p3Tamper, p3TamperRun }));

    // P3-B：工具箱预览/取消/授权等待不得修改 state.meta.updatedAt；纯读取 getDocument 无副作用；真实变更仍更新时间
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    const p3b = await page.evaluate(() => ({
      u0: window.GeoApp.state.meta.updatedAt,
      hasGetDocument: typeof window.GeoApp.getDocument === 'function'
    }));
    await page.waitForTimeout(35);
    const p3bPureRead = await page.evaluate(() => {
      window.GeoApp.getDocument();
      return window.GeoApp.state.meta.updatedAt;
    });
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(80);
    {
      const pA = await tbPointScreen('A');
      await page.mouse.click(pA.x, pA.y);
      await page.waitForTimeout(80);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    {
      const blank = await tbMathScreen(2, 1.5);
      await page.mouse.click(blank.x, blank.y);
      await page.waitForTimeout(80);
    }
    const p3bAfterPreview = await page.evaluate(() => window.GeoApp.state.meta.updatedAt);
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);
    const p3bAfterCancel = await page.evaluate(() => window.GeoApp.state.meta.updatedAt);
    await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
    await page.waitForTimeout(70);
    for (const n of ['A', 'B']) {
      const p = await tbPointScreen(n);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(70);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(80);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(120);
    const p3bAuthBar = await page.evaluate(() => ({
      updatedAt: window.GeoApp.state.meta.updatedAt,
      bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length
    }));
    await page.locator('#toolboxMsg [data-redefine="cancel"]').click();
    await page.waitForTimeout(80);
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);
    const p3bAfterAuthCancel = await page.evaluate(() => window.GeoApp.state.meta.updatedAt);
    await page.waitForTimeout(30);
    await page.evaluate(() => window.GeoApp.executeText('点 C (2,2)', {}));
    await page.waitForTimeout(40);
    const p3bAfterMutation = await page.evaluate(() => window.GeoApp.state.meta.updatedAt);
    check('P3-B 工具箱预览/取消/授权等待不修改 updatedAt，纯读取无副作用，真实变更仍更新',
      p3b.hasGetDocument && p3bPureRead === p3b.u0 &&
      p3bAfterPreview === p3b.u0 && p3bAfterCancel === p3b.u0 &&
      p3bAuthBar.bars === 1 && p3bAuthBar.updatedAt === p3b.u0 &&
      p3bAfterAuthCancel === p3b.u0 && p3bAfterMutation > p3b.u0,
      JSON.stringify({ p3b, p3bPureRead, p3bAfterPreview, p3bAfterCancel, p3bAuthBar, p3bAfterAuthCancel, p3bAfterMutation }));

    /* ---------- P3-2/P3-3 回归：快速连续输入、双击确认不重复执行 ---------- */
    // 1) 同一事件循环快速连续输入 5→7→5：每次变化一次构建/预演，最终按最后输入预览并执行
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
    await page.waitForTimeout(80);
    for (const n of ['A', 'B']) {
      const p = await tbPointScreen(n);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(70);
    }
    await p21Start();
    await page.evaluate(() => {
      const input = document.querySelector('#toolboxPanel [data-toolbox-key="value"]');
      input.value = '5'; input.dispatchEvent(new Event('input', { bubbles: true }));
      input.value = '7'; input.dispatchEvent(new Event('input', { bubbles: true }));
      input.value = '5'; input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(100);
    const p32RapidCounts = await p21End();
    const p32RapidState = await page.evaluate(() => ({
      values: window.GeoApp.toolboxState().session && window.GeoApp.toolboxState().session.values,
      actions: window.GeoApp.toolboxState().built && window.GeoApp.toolboxState().built.actions
    }));
    check('P3-2/P3-3 快速连续输入：每次变化一次构建/预演，最终预览与最后输入一致',
      p32RapidCounts.build === 3 && p32RapidCounts.trial === 3 &&
      p32RapidState.values && p32RapidState.values.value === '5' &&
      p32RapidState.actions && p32RapidState.actions.length === 1 &&
      p32RapidState.actions[0].type === 'setDistance' &&
      p32RapidState.actions[0].a === 'A' && p32RapidState.actions[0].b === 'B' &&
      p32RapidState.actions[0].value === 5 && p32RapidState.actions[0].exact === '5',
      JSON.stringify({ p32RapidCounts, p32RapidState }));
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(150);
    const p32RapidBarText = await page.evaluate(() =>
      (document.querySelector('#toolboxMsg .redefine-confirm') || {}).textContent || '');
    await page.locator('#toolboxMsg [data-redefine="confirm"]').click();
    await page.waitForTimeout(160);
    const p32RapidDone = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind || c.type, value: c.value })),
      b: window.GeoApp.getPositions().B,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    check('P3-2/P3-3 快速连续输入后授权确认只执行最终预览 AB=5',
      /AB = 5|半径 5/.test(p32RapidBarText) &&
      p32RapidDone.hidden && p32RapidDone.b && Math.abs(p32RapidDone.b.x - 5) < 1e-6 &&
      p32RapidDone.conds.length === 1 && p32RapidDone.conds[0].kind === 'length' &&
      Math.abs(p32RapidDone.conds[0].value - 5) < 1e-9,
      JSON.stringify({ p32RapidBarText, p32RapidDone }));

    // 2) 双击主确认：只执行一次
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="circle"]').click();
    await page.waitForTimeout(80);
    {
      const pA = await tbPointScreen('A');
      await page.mouse.click(pA.x, pA.y);
      await page.waitForTimeout(80);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p32MainDblBefore = await page.evaluate(() => ({
      hist: window.GeoApp.history().length,
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').length
    }));
    await p21Start();
    await page.evaluate(() => {
      const b = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      b.click();
      b.click();
    });
    await page.waitForTimeout(160);
    const p32MainDblCounts = await p21End();
    const p32MainDblAfter = await page.evaluate(() => ({
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').map((s) => s.r),
      hist: window.GeoApp.history().length,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    check('P3-2/P3-3 双击主确认只执行一次，历史只增加一次',
      p32MainDblBefore.circles === 0 && p32MainDblBefore.hist === 2 &&
      p32MainDblAfter.hidden && p32MainDblAfter.circles.length === 1 &&
      Math.abs(p32MainDblAfter.circles[0] - 3) < 1e-9 &&
      p32MainDblAfter.hist === p32MainDblBefore.hist + 1 &&
      p32MainDblCounts.engine === 1,
      JSON.stringify({ p32MainDblBefore, p32MainDblCounts, p32MainDblAfter }));

    // 3) 双击授权条确认：只执行一次
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)', {});
      api.state.view = { cx: 0, cy: 0, scale: 50 };
      api.refresh();
    });
    await page.locator('#toolboxCats [data-toolbox-tool="length"]').click();
    await page.waitForTimeout(80);
    for (const n of ['A', 'B']) {
      const p = await tbPointScreen(n);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(70);
    }
    await page.locator('#toolboxPanel [data-toolbox-key="value"]').fill('5');
    await page.waitForTimeout(100);
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(150);
    const p32BarDblBefore = await page.evaluate(() => ({
      hist: window.GeoApp.history().length,
      bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length
    }));
    await p21Start();
    await page.evaluate(() => {
      const b = document.querySelector('#toolboxMsg [data-redefine="confirm"]');
      b.click();
      b.click();
    });
    await page.waitForTimeout(160);
    const p32BarDblCounts = await p21End();
    const p32BarDblAfter = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind || c.type, value: c.value })),
      b: window.GeoApp.getPositions().B,
      hist: window.GeoApp.history().length,
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden'),
      bars: document.querySelectorAll('#toolboxMsg .redefine-confirm').length
    }));
    check('P3-2/P3-3 双击授权条确认只执行一次，条件与历史不重复',
      p32BarDblBefore.bars === 1 && p32BarDblBefore.hist === 2 &&
      p32BarDblAfter.hidden && p32BarDblAfter.bars === 0 &&
      p32BarDblAfter.conds.length === 1 && p32BarDblAfter.conds[0].kind === 'length' &&
      Math.abs(p32BarDblAfter.conds[0].value - 5) < 1e-9 &&
      p32BarDblAfter.b && Math.abs(p32BarDblAfter.b.x - 5) < 1e-6 &&
      p32BarDblAfter.hist === p32BarDblBefore.hist + 1 &&
      p32BarDblCounts.engine === 1,
      JSON.stringify({ p32BarDblBefore, p32BarDblCounts, p32BarDblAfter }));

    /* ---------- P3-D 失败分类：按错误来源/错误对象区分，不误报 unsupported ---------- */
    const p3dSetup = async (text) => {
      await page.evaluate((t) => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText(t, {});
        api.state.view = { cx: 0, cy: 0, scale: 50 };
        api.refresh();
      }, text);
    };
    const p3dOpen = async (id) => {
      await page.locator(`#toolboxCats [data-toolbox-tool="${id}"]`).click();
      await page.waitForTimeout(80);
    };
    const p3dPick = async (names) => {
      for (const n of names) {
        const p = await tbPointScreen(n);
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(70);
      }
    };
    const p3dPanel = () => page.evaluate(() => {
      const info = window.GeoApp.toolboxState();
      const btn = document.querySelector('#toolboxPanel [data-toolbox-action="confirm"]');
      const errEl = document.getElementById('toolboxError');
      return {
        enabled: !!btn && !btn.disabled,
        ok: !!(info.built && info.built.ok),
        category: info.built && info.built.precheck ? info.built.precheck.category : null,
        domCategory: errEl ? (errEl.dataset.precheck || '') : '',
        errorText: errEl ? errEl.textContent.replace(/\s+/g, ' ').trim() : '',
        session: !!info.session,
        hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
      };
    });

    // 1) 不支持的功能：验证器未加载 → unsupported
    await p3dSetup('点 A (-2,0)\n点 B (2,0)');
    await p3dOpen('midpoint');
    await page.evaluate(() => { window.__p3dSavedValidator = window.GeoValidator; window.GeoValidator = null; });
    await p3dPick(['A', 'B']);
    const p3dUnsupported = await p3dPanel();
    await page.evaluate(() => { window.GeoValidator = window.__p3dSavedValidator; delete window.__p3dSavedValidator; });
    check('P3-D 不支持的功能归类 unsupported 且禁用确认',
      !p3dUnsupported.ok && !p3dUnsupported.enabled &&
      p3dUnsupported.category === 'unsupported' && p3dUnsupported.domCategory === 'unsupported' &&
      /暂不支持预检查/.test(p3dUnsupported.errorText) && /几何验证器未加载/.test(p3dUnsupported.errorText),
      JSON.stringify(p3dUnsupported));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);

    // 2) 几何构造失败：三点共线作高 → construction-failure
    await p3dSetup('点 A (0,0)\n点 B (2,0)\n点 C (4,0)');
    await p3dOpen('altitude');
    await p3dPick(['A', 'B', 'C']);
    const p3dConstruction = await p3dPanel();
    check('P3-D 几何构造失败归类 construction-failure 且禁用确认',
      !p3dConstruction.ok && !p3dConstruction.enabled &&
      p3dConstruction.category === 'construction-failure' &&
      p3dConstruction.domCategory === 'construction-failure' &&
      /构造失败/.test(p3dConstruction.errorText) &&
      /已在直线|垂足与起点重合/.test(p3dConstruction.errorText),
      JSON.stringify(p3dConstruction));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);

    // 3) 数学约束冲突：共线三点构造三角形 → geometry-conflict
    await p3dSetup('点 A (-2,0)\n点 B (0,0)\n点 C (2,0)');
    await p3dOpen('triangle');
    await p3dPick(['A', 'B', 'C']);
    const p3dConflict = await p3dPanel();
    check('P3-D 数学约束冲突归类 geometry-conflict 且禁用确认',
      !p3dConflict.ok && !p3dConflict.enabled &&
      p3dConflict.category === 'geometry-conflict' && p3dConflict.domCategory === 'geometry-conflict' &&
      /几何冲突或退化/.test(p3dConflict.errorText),
      JSON.stringify(p3dConflict));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);

    // 4) 未解决依赖：验证器返回 unresolved 问题 → geometry-unresolved，保留原始信息并可恢复
    await p3dSetup('点 A (0,0)\n点 B (3,0)');
    await p3dOpen('circle');
    await p3dPick(['A']);
    await page.evaluate(() => {
      const orig = window.GeoValidator.validateDocument;
      window.__p3dOrigValidate = orig;
      let calls = 0;
      window.GeoValidator.validateDocument = function (...args) {
        calls += 1;
        const result = orig.apply(this, args);
        if (calls === 2) {
          const base = Array.isArray(result.errors) ? result.errors : [];
          return Object.assign({}, result, {
            status: 'unresolved',
            errors: base.concat([{
              code: 'CONSTRAINT_UNRESOLVED', status: 'unresolved', level: 'error',
              message: '缺少依赖点 Q 的位置', refs: ['Q']
            }])
          });
        }
        return result;
      };
    });
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p3dUnresolved = await p3dPanel();
    await page.evaluate(() => {
      window.GeoValidator.validateDocument = window.__p3dOrigValidate;
      delete window.__p3dOrigValidate;
    });
    check('P3-D 未解决依赖归类 geometry-unresolved 且禁用确认并保留原始信息',
      !p3dUnresolved.ok && !p3dUnresolved.enabled &&
      p3dUnresolved.category === 'geometry-unresolved' &&
      p3dUnresolved.domCategory === 'geometry-unresolved' &&
      /几何结果无法确定/.test(p3dUnresolved.errorText) &&
      /缺少依赖点 Q 的位置/.test(p3dUnresolved.errorText),
      JSON.stringify(p3dUnresolved));
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('4');
    await page.waitForTimeout(100);
    const p3dUnresolvedRestored = await p3dPanel();
    check('P3-D 未解决依赖失败后输入有效参数恢复正常预览',
      p3dUnresolvedRestored.ok && p3dUnresolvedRestored.enabled,
      JSON.stringify(p3dUnresolvedRestored));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);

    // 5) 未知内部异常：验证器抛错 → error（非 unsupported），禁用确认、零副作用、渲染不覆盖、可恢复
    await p3dSetup('点 A (0,0)\n点 B (3,0)');
    await p3dOpen('circle');
    await p3dPick(['A']);
    const p3dSnapBefore = await page.evaluate(() => ({
      hist: window.GeoApp.history().length,
      shapes: window.GeoApp.state.shapes.length,
      points: window.GeoApp.state.points.size
    }));
    await page.evaluate(() => {
      const orig = window.GeoValidator.validateDocument;
      window.__p3dOrigValidate = orig;
      window.GeoValidator.validateDocument = function () { throw new Error('internal-boom'); };
    });
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p3dInternal = await p3dPanel();
    const p3dSnapAfterFail = await page.evaluate(() => ({
      hist: window.GeoApp.history().length,
      shapes: window.GeoApp.state.shapes.length,
      points: window.GeoApp.state.points.size
    }));
    await page.evaluate(() => {
      window.GeoValidator.validateDocument = window.__p3dOrigValidate;
      delete window.__p3dOrigValidate;
    });
    check('P3-D 未知内部异常归类 error 而非 unsupported，保留原始信息、禁用确认且零副作用',
      !p3dInternal.ok && !p3dInternal.enabled &&
      p3dInternal.category === 'error' && p3dInternal.category !== 'unsupported' &&
      p3dInternal.domCategory === 'error' && /internal-boom/.test(p3dInternal.errorText) &&
      /预演运行异常/.test(p3dInternal.errorText) &&
      JSON.stringify(p3dSnapAfterFail) === JSON.stringify(p3dSnapBefore),
      JSON.stringify({ p3dInternal, p3dSnapBefore, p3dSnapAfterFail }));
    {
      const blank = await tbMathScreen(2, 1.5);
      await page.mouse.click(blank.x, blank.y);
      await page.waitForTimeout(90);
    }
    const p3dInternalAfterRender = await p3dPanel();
    check('P3-D 内部异常后普通渲染不覆盖失败状态且保持禁用',
      !p3dInternalAfterRender.ok && !p3dInternalAfterRender.enabled &&
      p3dInternalAfterRender.category === 'error' &&
      p3dInternalAfterRender.errorText === p3dInternal.errorText,
      JSON.stringify(p3dInternalAfterRender));
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('4');
    await page.waitForTimeout(100);
    const p3dRecovered = await p3dPanel();
    await page.locator('#toolboxPanel [data-toolbox-action="confirm"]').click();
    await page.waitForTimeout(160);
    const p3dRecoveredDone = await page.evaluate(() => ({
      circles: window.GeoApp.state.shapes.filter((s) => s.type === 'circle').map((s) => s.r),
      hidden: document.getElementById('toolboxPanel').classList.contains('hidden')
    }));
    check('P3-D 内部异常后输入有效参数恢复正常并可确认执行',
      p3dRecovered.ok && p3dRecovered.enabled &&
      p3dRecoveredDone.hidden && p3dRecoveredDone.circles.length === 1 &&
      Math.abs(p3dRecoveredDone.circles[0] - 4) < 1e-9,
      JSON.stringify({ p3dRecovered, p3dRecoveredDone }));

    // 6) 构建阶段 / 沙箱 ActionEngine 内部异常同样归类 error（非 unsupported）
    await p3dSetup('点 A (0,0)\n点 B (3,0)');
    await p3dOpen('circle');
    await p3dPick(['A']);
    await page.evaluate(() => {
      const orig = window.GeoToolbox.build;
      window.__p3dOrigBuild = orig;
      window.GeoToolbox.build = function () { throw new Error('build-internal-boom'); };
    });
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('3');
    await page.waitForTimeout(100);
    const p3dBuildError = await p3dPanel();
    await page.evaluate(() => {
      window.GeoToolbox.build = window.__p3dOrigBuild;
      delete window.__p3dOrigBuild;
    });
    check('P3-D 构建阶段内部异常归类 error 且禁用确认',
      !p3dBuildError.ok && !p3dBuildError.enabled &&
      p3dBuildError.category === 'error' && p3dBuildError.domCategory === 'error' &&
      /build-internal-boom/.test(p3dBuildError.errorText),
      JSON.stringify(p3dBuildError));
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('4');
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const orig = window.__geo.actions.execute;
      window.__p3dOrigExec = orig;
      window.__geo.actions.execute = function () { throw new Error('engine-internal-boom'); };
    });
    await page.locator('#toolboxPanel [data-toolbox-key="radius"]').fill('5');
    await page.waitForTimeout(100);
    const p3dEngineError = await p3dPanel();
    await page.evaluate(() => {
      window.__geo.actions.execute = window.__p3dOrigExec;
      delete window.__p3dOrigExec;
    });
    check('P3-D 沙箱 ActionEngine 内部异常归类 error 且禁用确认',
      !p3dEngineError.ok && !p3dEngineError.enabled &&
      p3dEngineError.category === 'error' && p3dEngineError.domCategory === 'error' &&
      /engine-internal-boom/.test(p3dEngineError.errorText),
      JSON.stringify(p3dEngineError));
    await page.locator('#toolboxPanel [data-toolbox-action="cancel"]').click();
    await page.waitForTimeout(80);

    await page.evaluate(() => window.GeoApp.newProject());
    await cancelToolboxIfOpen();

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

    // 同句残余关系：已识别出三角形后，同一句里剩余的「中线CD」也必须列出并阻止应用（与逗号分句写法一致）
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC的中线CD。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const leftoverSame = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，中线CD。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const leftoverSplit = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('同句残余关系进入未识别并阻止应用（与分句写法一致）',
      /未识别内容/.test(leftoverSame.preview) && /中线CD/.test(leftoverSame.preview) &&
      /会阻止应用/.test(leftoverSame.preview) && !leftoverSame.enabled &&
      !leftoverSplit.enabled && leftoverSame.preview === leftoverSplit.preview,
      JSON.stringify({ leftoverSame, leftoverSplit }));

    // 边上的高不能再被当成动点；角度后的定长也不能被吞掉
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('在△ABC中，AB=AC，AD是BC边上的高。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const altHeight = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('边上的高不再被当作动点并阻止应用',
      /未识别内容/.test(altHeight.preview) && /AD是BC边上的高/.test(altHeight.preview) &&
      !/动点D/.test(altHeight.preview) && !altHeight.enabled,
      JSON.stringify(altHeight));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，∠ABC=60°AB=5');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const angleLen = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('角度后的定长 AB=5 不再被吞且可应用',
      angleLen.enabled && /AB=5/.test(angleLen.preview) && !/未识别内容/.test(angleLen.preview),
      JSON.stringify(angleLen));

    // 半径范围收窄：同分句后续关系不再被吞，多残余关系逐个列出，求证后不残留连词
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('圆O的半径是3AB⊥CD');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const radiusRel = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('圆半径不再吞掉同分句垂直关系并阻止应用',
      !radiusRel.enabled && /未识别内容/.test(radiusRel.preview) && /AB垂直CD/.test(radiusRel.preview),
      JSON.stringify(radiusRel));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC的中线CD并作高BE。');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const multiLeft = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('同分句多个残余关系逐个列出并阻止应用',
      !multiLeft.enabled && /中线CD/.test(multiLeft.preview) && /高BE/.test(multiLeft.preview) &&
      /会阻止应用/.test(multiLeft.preview),
      JSON.stringify(multiLeft));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC的中线CD并求证BD=CD');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const stripTail = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('求证被剥离后提示文本不残留“并”',
      !stripTail.enabled && /中线CD该句含几何关系/.test(stripTail.preview) &&
      !/中线CD并该句含几何关系/.test(stripTail.preview),
      JSON.stringify(stripTail));

    // 单位与歧义半径必须阻止并明确提示；关系词外的残余字母也要阻止；合法运动描述不受影响
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('圆O的半径是3cm');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const radiusUnit = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('半径单位不支持时阻止应用并给出明确提示',
      !radiusUnit.enabled && /未识别内容/.test(radiusUnit.preview) && /3CM/.test(radiusUnit.preview) &&
      /半径单位/.test(radiusUnit.preview) && /会阻止应用/.test(radiusUnit.preview),
      JSON.stringify(radiusUnit));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('圆O的半径是2AB');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const radiusAmb = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('歧义半径表达式阻止应用并给出明确提示',
      !radiusAmb.enabled && /未识别内容/.test(radiusAmb.preview) && /2AB/.test(radiusAmb.preview) &&
      /半径表达式/.test(radiusAmb.preview) && /会阻止应用/.test(radiusAmb.preview),
      JSON.stringify(radiusAmb));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC的EF');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const residualLetters = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('关系词之外的残余字母进入未识别并阻止应用',
      !residualLetters.enabled && /未识别内容/.test(residualLetters.preview) && /EF/.test(residualLetters.preview) &&
      /会阻止应用/.test(residualLetters.preview),
      JSON.stringify(residualLetters));

    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，动点P从点A出发沿BC以1cm/s运动');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const motionNl = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    check('合法运动描述（含速度/单位）不被残余检测误报',
      motionNl.enabled && !/未识别内容/.test(motionNl.preview),
      JSON.stringify(motionNl));
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const motionApplied = await page.evaluate(() => ({
      status: document.getElementById('nlStatus').textContent,
      pType: window.GeoApp.state.points.get('P') && window.GeoApp.state.points.get('P').type,
      count: window.GeoApp.state.points.size
    }));
    check('合法运动描述可完整应用到画布',
      /已应用/.test(motionApplied.status) && motionApplied.pType === 'onSeg' && motionApplied.count === 4,
      JSON.stringify(motionApplied));

    /* ---------- 已知角语义统一：角度断言 / 构造约束 / 自由显示 ---------- */
    const angleSemantics = await page.evaluate(() => {
      const api = window.GeoApp;
      const angleAt = (V, A, B) => {
        const pos = api.getPositions();
        const p = pos[A]; const q = pos[V]; const r = pos[B];
        if (!p || !q || !r) return null;
        const v1 = { x: p.x - q.x, y: p.y - q.y };
        const v2 = { x: r.x - q.x, y: r.y - q.y };
        const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
        return Math.round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 * 1e6 / Math.PI) / 1e6;
      };
      const snap = () => {
        const pos = api.getPositions();
        return { A: [pos.A.x, pos.A.y], B: [pos.B.x, pos.B.y], C: [pos.C.x, pos.C.y] };
      };
      const setup = (x, y) => {
        api.newProject();
        api.executeText('点 A (1,0)\n点 B (0,0)\n点 C (' + x + ',' + y + ')', {});
      };

      // 1) 断言满足：只校验并记录 givenAngle，不移动点坐标
      setup(0.5, 0.8660254037844386);
      const beforeSat = snap();
      const sat = api.executeText('已知∠ABC=60°', {});
      const afterSat = snap();
      const satState = {
        errors: sat.errors.map((e) => e.error),
        types: ((api.lastActionBatch() || {}).actions || []).map((a) => a.type),
        conds: api.state.conditions.map((c) => c.kind),
        labels: api.state.conditions.map((c) => c.label),
        docConstraints: api.getDocument().constraints.map((c) => c.type),
        angle: angleAt('B', 'A', 'C'),
        sameCoords: JSON.stringify(beforeSat) === JSON.stringify(afterSat),
        validationErrors: api.validation().errors.map((e) => e.code)
      };

      // 2) 断言不满足：拒绝执行，不改坐标、不添加条件
      setup(0, 1);
      const beforeUnsat = snap();
      const unsat = api.executeText('已知∠ABC=60°', {});
      const afterUnsat = snap();
      const unsatState = {
        errors: unsat.errors.map((e) => e.error),
        conds: api.state.conditions.length,
        sameCoords: JSON.stringify(beforeUnsat) === JSON.stringify(afterUnsat),
        angle: angleAt('B', 'A', 'C')
      };

      // 3) 缺少顶点：断言与显式构造都不自动补点
      api.newProject();
      const miss = api.executeText('已知∠ABC=60°', {});
      const missState = {
        errors: miss.errors.map((e) => (e.code || '') + '|' + e.error),
        points: api.state.points.size,
        conds: api.state.conditions.length
      };
      api.newProject();
      const missConstruct = api.executeText('构造∠ABC=60°', {});
      const missConstructState = {
        errors: missConstruct.errors.map((e) => (e.code || '') + '|' + e.error),
        points: api.state.points.size,
        conds: api.state.conditions.length
      };

      // 4) 构造约束：建立 angle 条件，目标点变为 anglePt，角度=60
      api.newProject();
      const cons = api.executeText('三角形 ABC\n构造∠ABC=60°', {});
      const consState = {
        errors: cons.errors.map((e) => e.error),
        types: ((api.lastActionBatch() || {}).actions || []).map((a) => a.type),
        conds: api.state.conditions.map((c) => c.kind),
        cType: api.state.points.get('C') && api.state.points.get('C').type,
        angle: angleAt('B', 'A', 'C'),
        docConstraints: api.getDocument().constraints.map((c) => c.type),
        validationErrors: api.validation().errors.map((e) => e.code)
      };

      // 5) 约束冲突：同一角给出 80° 与 60°，整批拒绝且几何不变
      api.newProject();
      api.executeText('三角形 ABC', {});
      const beforeConflict = snap();
      const conflict = api.executeText('构造∠ABC=80°\n构造∠ABC=60°', {});
      const afterConflict = snap();
      const conflictState = {
        errors: conflict.errors.map((e) => (e.code || '') + '|' + e.error),
        sameCoords: JSON.stringify(beforeConflict) === JSON.stringify(afterConflict),
        conds: api.state.conditions.length
      };

      // 6) 自由显示：只标注，不生成任何条件或约束
      api.newProject();
      api.executeText('三角形 ABC', {});
      const show = api.executeText('显示角 ABC', {});
      const showState = {
        errors: show.errors.map((e) => e.error),
        conds: api.state.conditions.length,
        docConstraints: api.getDocument().constraints.length,
        marks: api.state.marks.angles.size,
        extra: api.state.extraAngles.size,
        types: ((api.lastActionBatch() || {}).actions || []).map((a) => a.type)
      };
      return { satState, unsatState, missState, missConstructState, consState, conflictState, showState };
    });

    check('角度断言（满足）：只校验并记录 givenAngle，不移动点',
      angleSemantics.satState.errors.length === 0 &&
      angleSemantics.satState.types.includes('assertAngle') &&
      angleSemantics.satState.conds.includes('givenAngle') && !angleSemantics.satState.conds.includes('angle') &&
      angleSemantics.satState.sameCoords &&
      Math.abs(angleSemantics.satState.angle - 60) < 1e-6 &&
      angleSemantics.satState.docConstraints.includes('given-angle') &&
      angleSemantics.satState.labels.some((l) => /^已知∠ABC=60°/.test(l || '')) &&
      angleSemantics.satState.validationErrors.length === 0,
      JSON.stringify(angleSemantics.satState));

    check('角度断言（不满足）：明确阻止执行且不改点、不加条件',
      angleSemantics.unsatState.errors.some((e) => /不满足/.test(e) && /不会移动点|构造∠/.test(e)) &&
      angleSemantics.unsatState.conds === 0 && angleSemantics.unsatState.sameCoords &&
      Math.abs(angleSemantics.unsatState.angle - 90) < 1e-6,
      JSON.stringify(angleSemantics.unsatState));

    check('角度断言与构造约束（缺少顶点）：不自动补点并阻止执行',
      angleSemantics.missState.errors.some((e) => /缺失父点|点 A|不存在/.test(e)) &&
      angleSemantics.missState.points === 0 && angleSemantics.missState.conds === 0 &&
      angleSemantics.missConstructState.errors.some((e) => /缺失父点|点 A|不存在/.test(e)) &&
      angleSemantics.missConstructState.points === 0,
      JSON.stringify({ miss: angleSemantics.missState, missConstruct: angleSemantics.missConstructState }));

    check('角度构造约束：建立 angle 条件并解出 60°（目标点成为 anglePt）',
      angleSemantics.consState.errors.length === 0 &&
      angleSemantics.consState.types.includes('setAngle') &&
      JSON.stringify(angleSemantics.consState.conds) === JSON.stringify(['angle']) &&
      angleSemantics.consState.cType === 'anglePt' &&
      Math.abs(angleSemantics.consState.angle - 60) < 1e-3 &&
      angleSemantics.consState.docConstraints.includes('angle') &&
      angleSemantics.consState.validationErrors.length === 0,
      JSON.stringify(angleSemantics.consState));

    check('角度构造约束冲突：同一角不同度数整批拒绝且几何不变',
      angleSemantics.conflictState.errors.some((e) => /E_MATH_CONFLICT/.test(e)) &&
      angleSemantics.conflictState.sameCoords && angleSemantics.conflictState.conds === 0,
      JSON.stringify(angleSemantics.conflictState));

    check('自由显示角只标注，不生成条件约束',
      angleSemantics.showState.errors.length === 0 &&
      angleSemantics.showState.types.includes('showAngle') &&
      angleSemantics.showState.conds === 0 && angleSemantics.showState.docConstraints === 0 &&
      angleSemantics.showState.marks > 0 && angleSemantics.showState.extra > 0,
      JSON.stringify(angleSemantics.showState));

    // NL UI：断言满足 → 可应用且不改点
    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.executeText('点 A (1,0)\n点 B (0,0)\n点 C (0.5,0.8660254037844386)', {});
    });
    await page.locator('#nlInput').fill('已知∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const assertNlBefore = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled,
      c: window.GeoApp.getPositions().C
    }));
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const assertNlAfter = await page.evaluate(() => ({
      status: document.getElementById('nlStatus').textContent.replace(/\s+/g, ' '),
      c: window.GeoApp.getPositions().C,
      conds: window.GeoApp.state.conditions.map((c) => c.kind),
      labels: window.GeoApp.state.conditions.map((c) => c.label),
      points: window.GeoApp.state.points.size
    }));
    check('NL 已知角断言（满足）：预览可应用且不改点坐标',
      assertNlBefore.enabled && /已知\s*∠ABC\s*=\s*60°/.test(assertNlBefore.preview) &&
      /已应用/.test(assertNlAfter.status) &&
      Math.abs(assertNlAfter.c.x - assertNlBefore.c.x) < 1e-9 &&
      Math.abs(assertNlAfter.c.y - assertNlBefore.c.y) < 1e-9 &&
      JSON.stringify(assertNlAfter.conds) === JSON.stringify(['givenAngle']) &&
      assertNlAfter.labels.some((l) => /^已知∠ABC=60°/.test(l || '')) &&
      assertNlAfter.points === 3,
      JSON.stringify({ before: assertNlBefore, after: assertNlAfter }));

    // NL UI：断言不满足 → 明确提示并回滚
    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.executeText('点 A (1,0)\n点 B (0,0)\n点 C (0,1)', {});
    });
    await page.locator('#nlInput').fill('已知∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const unsatBefore = await page.evaluate(() => ({
      enabled: !document.getElementById('nlApplyBtn').disabled,
      c: window.GeoApp.getPositions().C,
      conds: window.GeoApp.state.conditions.length,
      hist: window.GeoApp.history().length
    }));
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const unsatAfter = await page.evaluate(() => ({
      status: document.getElementById('nlStatus').textContent.replace(/\s+/g, ' '),
      c: window.GeoApp.getPositions().C,
      conds: window.GeoApp.state.conditions.length,
      hist: window.GeoApp.history().length
    }));
    check('NL 已知角断言（不满足）：明确提示并整批回滚，不改坐标',
      unsatBefore.enabled && /现有图形不满足/.test(unsatAfter.status) &&
      /已整批回滚|画布未改变/.test(unsatAfter.status) &&
      Math.abs(unsatAfter.c.x - unsatBefore.c.x) < 1e-9 &&
      Math.abs(unsatAfter.c.y - unsatBefore.c.y) < 1e-9 &&
      unsatAfter.conds === unsatBefore.conds && unsatAfter.hist === unsatBefore.hist,
      JSON.stringify({ before: unsatBefore, after: unsatAfter }));

    // NL UI：缺少顶点 → 应用前检查阻止
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('已知∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const missNl = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled,
      points: window.GeoApp.state.points.size
    }));
    check('NL 已知角断言（缺少顶点）：应用前检查阻止，不自动建点',
      !missNl.enabled && /应用前检查/.test(missNl.preview) &&
      /点 A|没有被任何构造定义|不存在/.test(missNl.preview) && missNl.points === 0,
      JSON.stringify(missNl));

    // NL UI：构造角 → 建立 angle 约束
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，构造∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const consNlBefore = await page.evaluate(() => ({
      preview: document.getElementById('nlPreview').textContent.replace(/\s+/g, ' '),
      enabled: !document.getElementById('nlApplyBtn').disabled
    }));
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(280);
    const consNlAfter = await page.evaluate(() => {
      const api = window.GeoApp;
      const pos = api.getPositions();
      const v1 = { x: pos.A.x - pos.B.x, y: pos.A.y - pos.B.y };
      const v2 = { x: pos.C.x - pos.B.x, y: pos.C.y - pos.B.y };
      const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
      const deg = Math.round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 * 1e6 / Math.PI) / 1e6;
      return {
        status: document.getElementById('nlStatus').textContent.replace(/\s+/g, ' '),
        types: ((api.lastActionBatch() || {}).actions || []).map((a) => a.type),
        conds: api.state.conditions.map((c) => c.kind),
        cType: api.state.points.get('C') && api.state.points.get('C').type,
        deg,
        docConstraints: api.getDocument().constraints.map((c) => c.type)
      };
    });
    check('NL 构造角：按约束机制建立 angle 条件并解出 60°',
      consNlBefore.enabled && /已应用/.test(consNlAfter.status) &&
      consNlAfter.types.includes('setAngle') &&
      JSON.stringify(consNlAfter.conds) === JSON.stringify(['angle']) &&
      consNlAfter.cType === 'anglePt' && Math.abs(consNlAfter.deg - 60) < 1e-3 &&
      consNlAfter.docConstraints.includes('angle'),
      JSON.stringify({ before: consNlBefore, after: consNlAfter }));

    // NL UI：构造角改写已有 fixed 点 → 需要授权确认
    await page.evaluate(() => {
      window.GeoApp.newProject();
      window.GeoApp.executeText('点 A (1,0)\n点 B (0,0)\n点 C (0,0.5)', {});
    });
    await page.locator('#nlInput').fill('构造∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    const authParse = await page.evaluate(() => ({
      enabled: !document.getElementById('nlApplyBtn').disabled,
      c: window.GeoApp.getPositions().C
    }));
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(280);
    const angleAuthBar = await page.evaluate(() => {
      const el = document.querySelector('#nlStatus .redefine-confirm') || document.querySelector('.redefine-confirm');
      return el ? {
        rows: el.querySelectorAll('.redefine-row').length,
        confirms: el.querySelectorAll('[data-redefine="confirm"]').length,
        text: el.textContent.replace(/\s+/g, ' '),
        c: window.GeoApp.getPositions().C,
        conds: window.GeoApp.state.conditions.length
      } : null;
    });
    check('NL 构造角修改已有 fixed 点需用户确认（不静默移动）',
      authParse.enabled && !!angleAuthBar && angleAuthBar.rows === 1 && angleAuthBar.confirms === 1 &&
      /点 C/.test(angleAuthBar.text) && /定角|角/.test(angleAuthBar.text) &&
      Math.abs(angleAuthBar.c.x - authParse.c.x) < 1e-9 && Math.abs(angleAuthBar.c.y - authParse.c.y) < 1e-9 &&
      angleAuthBar.conds === 0,
      JSON.stringify({ parse: authParse, bar: angleAuthBar }));

    await page.locator('#nlStatus [data-redefine="cancel"]').click();
    await page.waitForTimeout(240);
    const authCancel = await page.evaluate(() => ({
      c: window.GeoApp.getPositions().C,
      conds: window.GeoApp.state.conditions.length,
      bars: document.querySelectorAll('.redefine-confirm').length
    }));
    check('取消构造角授权后模型不变',
      Math.abs(authCancel.c.x - authParse.c.x) < 1e-9 && Math.abs(authCancel.c.y - authParse.c.y) < 1e-9 &&
      authCancel.conds === 0 && authCancel.bars === 0,
      JSON.stringify(authCancel));

    await page.locator('#nlInput').fill('构造∠ABC=60°');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(200);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(260);
    const histBeforeAuth = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('#nlStatus [data-redefine="confirm"]').click();
    await page.waitForTimeout(320);
    const authConfirmed = await page.evaluate(() => {
      const api = window.GeoApp;
      const pos = api.getPositions();
      const v1 = { x: pos.A.x - pos.B.x, y: pos.A.y - pos.B.y };
      const v2 = { x: pos.C.x - pos.B.x, y: pos.C.y - pos.B.y };
      const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
      const deg = Math.round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 * 1e6 / Math.PI) / 1e6;
      return {
        cType: api.state.points.get('C') && api.state.points.get('C').type,
        conds: api.state.conditions.map((c) => c.kind),
        deg,
        hist: api.history().length,
        bars: document.querySelectorAll('.redefine-confirm').length
      };
    });
    check('确认构造角授权后按约束生效且只加一条历史',
      authConfirmed.cType === 'anglePt' &&
      JSON.stringify(authConfirmed.conds) === JSON.stringify(['angle']) &&
      Math.abs(authConfirmed.deg - 60) < 1e-3 &&
      authConfirmed.hist === histBeforeAuth + 1 && authConfirmed.bars === 0,
      JSON.stringify({ histBeforeAuth, authConfirmed }));

    // NL UI + 测量：显示角/测量只标注，不生成条件约束
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('作三角形ABC，显示∠ABC');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(220);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const displayNl = await page.evaluate(() => ({
      types: ((window.GeoApp.lastActionBatch() || {}).actions || []).map((a) => a.type),
      conds: window.GeoApp.state.conditions.length,
      docConstraints: window.GeoApp.getDocument().constraints.length,
      marks: window.GeoApp.state.marks.angles.size,
      extra: window.GeoApp.state.extraAngles.size,
      status: document.getElementById('nlStatus').textContent.replace(/\s+/g, ' ')
    }));
    await page.evaluate(() => document.getElementById('measureAllAngles').click());
    await page.waitForTimeout(150);
    const displayMeasure = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.length,
      docConstraints: window.GeoApp.getDocument().constraints.length,
      marks: window.GeoApp.state.marks.angles.size
    }));
    check('自由显示角与测量只标注，不生成条件约束',
      displayNl.types.includes('showAngle') && /已应用/.test(displayNl.status) &&
      displayNl.conds === 0 && displayNl.docConstraints === 0 &&
      displayNl.marks > 0 && displayNl.extra > 0 &&
      displayMeasure.conds === 0 && displayMeasure.docConstraints === 0 &&
      displayMeasure.marks >= displayNl.marks,
      JSON.stringify({ displayNl, displayMeasure }));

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

    // 整批失败仍要完整回滚：用会触发依赖环的定长（Schema 通过、handler 失败）
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0', { allowRedefine: true });
      api.executeText('AB=5', { allowRedefine: true });
    });
    await page.waitForTimeout(220);
    const atomicStatusBefore = await page.evaluate(() => window.GeoApp.validation().status);
    const atomic = await page.evaluate(() => {
      const api = window.GeoApp;
      const before = {
        points: [...api.state.points.values()].map((p) => p.name + ':' + p.type).join(','),
        conds: api.state.conditions.length
      };
      const r = api.executeActions([{ type: 'setDistance', a: 'B', b: 'A', value: 3 }],
        { label: '原子回滚测试', atomic: true, allowRedefine: true });
      return {
        before,
        errors: r.errors.map((e) => e.error),
        rolledBack: !!r.rolledBack,
        points: [...api.state.points.values()].map((p) => p.name + ':' + p.type).join(','),
        conds: api.state.conditions.length,
        validation: api.validation().status
      };
    });
    check('整批失败会完整回滚',
      atomic.errors.length > 0 && atomic.rolledBack &&
      atomic.points === atomic.before.points && atomic.conds === atomic.before.conds,
      JSON.stringify(atomic));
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
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3\ntriangle ABC\nmidpoint D AB\nfoot E C AB\nsegment CE\ndistance AB 4\npoint P free 1 2\nsegment AP\nmidpoint Q AP', { allowRedefine: true });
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

    /* ---------- 第七阶段：步骤回放 ---------- */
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

    /* ---------- 引导多候选：必须由用户选择 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3\npoint D 4 3\nsegment AB\nsegment CD', {});
    });
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="guide"]').click();
    await page.locator('[data-guide-op="midpoint"]').click();
    await page.waitForTimeout(200);
    const multiSelect = await page.evaluate(() => {
      const sel = document.querySelector('#guideSession select[data-guide-key="segment"]');
      return { value: sel.value, first: sel.options[0].textContent, count: sel.options.length };
    });
    check('引导多候选不默认选择',
      multiSelect.value === '' && /请选择/.test(multiSelect.first) && multiSelect.count === 3,
      JSON.stringify(multiSelect));
    await page.locator('[data-guide-action="next"]').click();
    await page.waitForTimeout(150);
    check('引导未选择时阻止下一步',
      /请填写/.test(await page.locator('#guideError').textContent()));
    await page.locator('#guideSession select[data-guide-key="segment"]').selectOption('CD');
    await page.locator('[data-guide-action="next"]').click();
    await page.waitForTimeout(120);
    await page.locator('#guideSession input[data-guide-key="name"]').fill('M');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(250);
    const midChoice = await page.evaluate(() => {
      const m = window.__geo.state.points.get('M');
      return m ? { type: m.type, a: m.a, b: m.b } : null;
    });
    check('引导按用户选择的对象构造',
      midChoice && midChoice.type === 'mid' && midChoice.a === 'C' && midChoice.b === 'D',
      JSON.stringify(midChoice));

    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\nsegment AB', {});
    });
    await page.locator('[data-guide-op="midpoint"]').click();
    await page.waitForTimeout(200);
    check('引导唯一候选时自动填入',
      (await page.evaluate(() => document.querySelector('#guideSession select[data-guide-key="segment"]').value)) === 'AB');
    await page.locator('[data-guide-action="cancel"]').click();
    await page.waitForTimeout(120);

    /* ---------- 手绘点保护与显式授权 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A (0, 0)\npoint B (3, 4)', {});
    });
    await page.locator('#nlInput').fill('AB=6');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(200);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const guarded = await page.evaluate(() => ({
      type: window.__geo.state.points.get('B').type,
      x: window.__geo.state.points.get('B').x,
      bar: !!document.querySelector('.redefine-confirm')
    }));
    check('手绘定点不被静默改写',
      guarded.type === 'fixed' && guarded.bar && Math.abs(guarded.x - 3) < 1e-9,
      JSON.stringify(guarded));

    await page.locator('[data-redefine="cancel"]').click();
    await page.waitForTimeout(200);
    const cancelled = await page.evaluate(() => ({
      type: window.__geo.state.points.get('B').type,
      bar: !!document.querySelector('.redefine-confirm')
    }));
    check('取消授权保持原点定义', cancelled.type === 'fixed' && !cancelled.bar, JSON.stringify(cancelled));

    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    await page.locator('[data-redefine="confirm"]').click();
    await page.waitForTimeout(300);
    const authorized = await page.evaluate(() => ({
      type: window.__geo.state.points.get('B').type,
      bar: !!document.querySelector('.redefine-confirm'),
      label: (window.GeoApp.history().slice(-1)[0] || {}).label
    }));
    check('显式授权后才改写点定义',
      authorized.type === 'dist' && !authorized.bar && /自然语言/.test(authorized.label || ''),
      JSON.stringify(authorized));

    /* ---------- 多条待确认并存与逐条授权 ---------- */
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 3 0\npoint C 0 3', { allowRedefine: true });
      document.querySelectorAll('.redefine-confirm').forEach((el) => el.remove());
    });
    await page.locator('#cmdInput').fill('AB=6');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(250);
    await page.locator('#nlInput').fill('AC=5');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(180);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const twoBars = await page.evaluate(() => ({
      count: document.querySelectorAll('.redefine-confirm').length,
      ids: [...document.querySelectorAll('.redefine-confirm')].map((el) => el.dataset.redefineId),
      texts: [...document.querySelectorAll('.redefine-confirm span')].map((el) => el.textContent)
    }));
    check('多条待确认并存且各自独立',
      twoBars.count === 2 && new Set(twoBars.ids).size === 2 &&
      twoBars.texts.some((t) => /点 B/.test(t)) && twoBars.texts.some((t) => /点 C/.test(t)),
      JSON.stringify(twoBars));

    await page.evaluate(() => {
      const btn = document.querySelector('#msg .redefine-confirm [data-redefine="confirm"]');
      if (btn) btn.click();
    });
    await page.waitForTimeout(300);
    const afterFirstBar = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type),
      bars: document.querySelectorAll('.redefine-confirm').length
    }));
    check('确认一条只改写对应点，另一条仍保留',
      afterFirstBar.types.includes('B:dist') && afterFirstBar.types.includes('C:fixed') &&
      afterFirstBar.bars === 1,
      JSON.stringify(afterFirstBar));

    await page.evaluate(() => {
      const btn = document.querySelector('.redefine-confirm [data-redefine="confirm"]');
      if (btn) btn.click();
    });
    await page.waitForTimeout(300);
    const afterSecondBar = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type),
      bars: document.querySelectorAll('.redefine-confirm').length
    }));
    check('确认第二条后全部生效', afterSecondBar.types.includes('C:dist') && afterSecondBar.bars === 0,
      JSON.stringify(afterSecondBar));

    /* ---------- 旧项目缺少坐标文本仍受保护 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 3 0', { allowRedefine: true });
      const project = {
        format: 'nl2geometry',
        version: '2.0.0',
        document: api.getDocument(),
        snapshot: api.snapshot()
      };
      // 模拟“旧项目”：既无坐标文本、也无来源标记
      project.snapshot.points.forEach((pt) => { delete pt.exactX; delete pt.exactY; delete pt.manual; });
      (project.document.objects || []).forEach((obj) => {
        if (obj.params) { delete obj.params.exactX; delete obj.params.exactY; delete obj.params.manual; }
      });
      api.newProject();
      api.loadProjectData(project);
    });
    await page.waitForTimeout(300);
    const legacyLoaded = await page.evaluate(() =>
      [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type + (p.exactX === undefined ? ':noexact' : ':exact')));
    await page.locator('#nlInput').fill('AB=6');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(180);
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(250);
    const legacyGuarded = await page.evaluate(() => ({
      bar: !!document.querySelector('.redefine-confirm'),
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type),
      kinds: [...document.querySelectorAll('.redefine-row')].map((row) => row.textContent.replace(/s+/g, ' ')),
      manualFlags: [...window.__geo.state.points.values()].map((p) => p.name + ':' + String(p.manual))
    }));
    check('旧项目缺少坐标文本：不再伪装成手绘点，但仍受保护',
      legacyLoaded.every((t) => /:noexact$/.test(t)) &&
      legacyGuarded.bar && legacyGuarded.types.includes('B:fixed') &&
      legacyGuarded.kinds.some((t) => /历史定点升级/.test(t) && /B/.test(t)) &&
      legacyGuarded.manualFlags.every((t) => /:false$/.test(t)),
      JSON.stringify({ legacyLoaded, legacyGuarded }));
    await page.evaluate(() => {
      document.querySelectorAll('.redefine-confirm').forEach((el) => el.remove());
    });

    /* ---------- 重复定长按冲突处理 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0', { allowRedefine: true });
    });
    await page.locator('#cmdInput').fill('AB=5');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const btn = document.querySelector('#msg .redefine-confirm [data-redefine="confirm"]');
      if (btn) btn.click();
    });
    await page.waitForTimeout(250);
    await page.locator('#cmdInput').fill('AB=7');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(250);
    const dupLen = await page.evaluate(() => ({
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind, value: c.value })),
      msg: (document.querySelector('#msg').textContent || '')
    }));
    check('重复定长报冲突且不覆盖原值',
      dupLen.conds.length === 1 && Math.abs(dupLen.conds[0].value - 5) < 1e-9 && /冲突/.test(dupLen.msg),
      JSON.stringify(dupLen));

    /* ---------- 换行分隔的自然语言 ---------- */
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('#nlInput').fill('三角形ABC中\nD是AB的中点\nE是AC的中点\n连接DE');
    await page.locator('#nlParseBtn').click();
    await page.waitForTimeout(200);
    const newlineEnabled = await page.locator('#nlApplyBtn').isEnabled();
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(300);
    const newlineResult = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type),
      shapes: window.__geo.state.shapes.map((s) => s.type)
    }));
    check('换行分隔的多条件可应用且中位线正确',
      newlineEnabled && newlineResult.types.includes('D:mid') && newlineResult.types.includes('E:mid'),
      JSON.stringify(newlineResult));

    /* ---------- 同心圆必须明确指定 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point O 0 0\n圆 O 3\n圆 O 4', { allowRedefine: true });
    });
    await page.locator('#cmdInput').fill('动点P在圆O上');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(220);
    const ambiguousCircle = await page.evaluate(() => ({
      hasP: !!window.__geo.state.points.get('P'),
      msg: document.querySelector('#msg').textContent || ''
    }));
    check('同心圆未指定半径时拒绝创建',
      !ambiguousCircle.hasP && /同心圆/.test(ambiguousCircle.msg),
      JSON.stringify(ambiguousCircle));

    await page.locator('#cmdInput').fill('动点P在圆O(4)上');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(220);
    const scopedCircle = await page.evaluate(() => {
      const pt = window.__geo.state.points.get('P');
      return pt ? { type: pt.type, center: pt.center, radius: pt.radius } : null;
    });
    check('同心圆按半径指定后创建',
      scopedCircle && scopedCircle.type === 'onCircle' && Math.abs(scopedCircle.radius - 4) < 1e-9,
      JSON.stringify(scopedCircle));

    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="guide"]').click();
    await page.locator('[data-guide-op="onCircle"]').click();
    await page.waitForTimeout(180);
    await page.locator('[data-guide-action="next"]').click();
    await page.waitForTimeout(150);
    const guideCircleOpts = await page.evaluate(() => {
      const sel = document.querySelector('#guideSession select[data-guide-key="center"]');
      return { value: sel.value, options: [...sel.options].map((o) => o.value + '=' + o.textContent) };
    });
    check('引导同心圆按半径区分且不预选',
      guideCircleOpts.value === '' &&
      guideCircleOpts.options.some((t) => /^O\|3=.*半径/.test(t)) &&
      guideCircleOpts.options.some((t) => /^O\|4=.*半径/.test(t)),
      JSON.stringify(guideCircleOpts));
    await page.locator('#guideSession select[data-guide-key="center"]').selectOption('O|4');
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(250);
    const guidedCircle = await page.evaluate(() => {
      const pt = [...window.__geo.state.points.values()].find((x) => x.type === 'onCircle');
      return pt ? { center: pt.center, radius: pt.radius } : null;
    });
    check('引导按所选半径创建圆周动点',
      guidedCircle && guidedCircle.center === 'O' && Math.abs(guidedCircle.radius - 4) < 1e-9,
      JSON.stringify(guidedCircle));

    /* ---------- 交点两条直线互斥 ---------- */
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 1 -2\npoint D 1 2\nsegment AB\nsegment CD', { allowRedefine: true });
    });
    await page.locator('[data-guide-op="intersection"]').click();
    await page.waitForTimeout(180);
    await page.locator('#guideSession select[data-guide-key="line1"]').selectOption('AB');
    await page.locator('[data-guide-action="next"]').click();
    await page.waitForTimeout(150);
    const interSecond = await page.evaluate(() => {
      const sel = document.querySelector('#guideSession select[data-guide-key="line2"]');
      return { value: sel.value, options: [...sel.options].map((o) => o.value).filter(Boolean) };
    });
    check('交点第二步排除已选直线',
      !interSecond.options.includes('AB') && interSecond.options.includes('CD'),
      JSON.stringify(interSecond));

    await page.locator('#guideSession select[data-guide-key="line2"]').selectOption('CD');
    await page.locator('[data-guide-action="next"]').click();
    await page.waitForTimeout(150);
    await page.locator('[data-guide-action="finish"]').click();
    await page.waitForTimeout(250);
    const interPoint = await page.evaluate(() => {
      const pt = [...window.__geo.state.points.values()].find((x) => x.type === 'inter');
      return pt ? { a: pt.a, b: pt.b, c: pt.c, d: pt.d } : null;
    });
    check('交点按两条不同直线构造',
      interPoint && interPoint.a === 'A' && interPoint.b === 'B' &&
      interPoint.c === 'C' && interPoint.d === 'D',
      JSON.stringify(interPoint));

    /* ---------- 内置 NL 示例：角度不再污染长度 ---------- */
    await page.evaluate(() => window.GeoApp.newProject());
    await page.locator('[data-nl-example="rightTriangle"]').click();
    await page.waitForTimeout(250);
    const rtPreview = await page.locator('#nlPreview').textContent();
    const rtEnabled = await page.locator('#nlApplyBtn').isEnabled();
    await page.locator('#nlApplyBtn').click();
    await page.waitForTimeout(300);
    const rtState = await page.evaluate(() => ({
      status: (document.getElementById('nlStatus') || {}).textContent || '',
      conds: window.GeoApp.state.conditions.map((c) => ({ kind: c.kind, value: c.value }))
    }));
    check('内置直角示例可应用且不带 CB=90',
      rtEnabled && /已应用/.test(rtState.status) &&
      !/CB=90(?!°)/.test(rtPreview) &&
      !rtState.conds.some((c) => c.kind === 'length' && c.value === 90) &&
      rtState.conds.some((c) => c.kind === 'givenAngle' && c.value === 90) &&
      rtState.conds.filter((c) => c.kind === 'length').length === 2,
      JSON.stringify({ rtEnabled, preview: rtPreview.replace(/\s+/g, ' ').slice(0, 120), conds: rtState.conds }));

    /* ---------- 历史点来源识别与安全升级 ---------- */
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    // 同批新建的点：允许直接被约束，不弹确认（ensure 不得把新点当历史点）
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const same = api.executeText('三角形ABC\nAB=5', {});
      window.__srcSame = { needConfirm: !!same.needConfirm, errors: same.errors.map((e) => e.error) };
    });
    await page.waitForTimeout(220);
    const srcSame = await page.evaluate(() => window.__srcSame);
    check('批次内新建的点不触发升级确认',
      !srcSame.needConfirm && srcSame.errors.length === 0, JSON.stringify(srcSame));

    // 跨批：历史定点升级 → 必须预览 + 确认
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('三角形ABC', {});
    });
    await page.locator('#cmdInput').fill('AB=5');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(280);
    const histBar = await page.evaluate(() => {
      const el = document.querySelector('.redefine-confirm');
      if (!el) return null;
      const row = el.querySelector('.redefine-row');
      return {
        text: (row ? row.textContent : '').replace(/\s+/g, ' '),
        label: (el.querySelector('[data-redefine="confirm"]') || {}).textContent,
        rows: el.querySelectorAll('.redefine-row').length
      };
    });
    check('历史定点升级展示原坐标、新坐标、位移与原因',
      !!histBar && histBar.rows === 1 &&
      /历史定点升级/.test(histBar.text) &&
      /\(\s*3\s*,\s*-2\s*\)/.test(histBar.text) &&
      /\(\s*2\s*,\s*-2\s*\)/.test(histBar.text) &&
      /位移\s*1/.test(histBar.text) &&
      /定长约束/.test(histBar.text) &&
      /确认升级并提交/.test(histBar.label || ''),
      JSON.stringify(histBar));

    // 取消：模型零改动
    const histBefore = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type).join(','),
      conds: window.GeoApp.state.conditions.length,
      hist: window.GeoApp.history().length
    }));
    await page.locator('[data-redefine="cancel"]').click();
    await page.waitForTimeout(250);
    const histCancel = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type).join(','),
      conds: window.GeoApp.state.conditions.length,
      hist: window.GeoApp.history().length,
      bars: document.querySelectorAll('.redefine-confirm').length
    }));
    check('取消升级不修改模型',
      histCancel.types === histBefore.types && histCancel.conds === histBefore.conds &&
      histCancel.hist === histBefore.hist && histCancel.bars === 0,
      JSON.stringify({ histBefore, histCancel }));

    // 确认：同事务提交，可撤销
    await page.locator('#cmdInput').fill('AB=5');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(250);
    await page.locator('[data-redefine="confirm"]').click();
    await page.waitForTimeout(320);
    const histConfirm = await page.evaluate(() => ({
      types: [...window.__geo.state.points.values()].map((p) => p.name + ':' + p.type).join(','),
      conds: window.GeoApp.state.conditions.map((c) => c.kind + ':' + c.value),
      hist: window.GeoApp.history().length,
      bars: document.querySelectorAll('.redefine-confirm').length
    }));
    check('确认后升级提交且只产生一条历史',
      /B:dist/.test(histConfirm.types) && histConfirm.conds.includes('length:5') &&
      histConfirm.hist === histBefore.hist + 1 && histConfirm.bars === 0,
      JSON.stringify(histConfirm));

    await page.evaluate(() => window.GeoApp.undo());
    await page.waitForTimeout(280);
    const histUndo = await page.evaluate(() => ({
      type: window.__geo.state.points.get('B').type,
      pos: window.GeoApp.getPositions().B
    }));
    check('撤销恢复历史定点与原坐标',
      histUndo.type === 'fixed' && Math.abs(histUndo.pos.x - 3) < 1e-9 && Math.abs(histUndo.pos.y + 2) < 1e-9,
      JSON.stringify(histUndo));

    const histRebuild = await page.evaluate(() => {
      const r = window.GeoApp.executeText('AB=5', {});
      return { needConfirm: !!r.needConfirm, preview: (r.redefinePreview || []).map((x) => x.point + ':' + x.kind) };
    });
    check('撤销后保护状态可重建',
      histRebuild.needConfirm && histRebuild.preview.includes('B:history-upgrade'),
      JSON.stringify(histRebuild));

    await page.evaluate(() => window.GeoApp.redo());
    await page.waitForTimeout(280);
    const histRedo = await page.evaluate(() => window.__geo.state.points.get('B').type);
    check('重做恢复升级后的定义', histRedo === 'dist', histRedo);

    await page.evaluate(() => window.GeoApp.undo());
    await page.waitForTimeout(250);

    // 项目加载后保护状态可重建
    const loadedGuard = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('三角形ABC', {});
      const project = {
        format: 'nl2geometry',
        version: '2.0.0',
        document: api.getDocument(),
        snapshot: api.snapshot()
      };
      project.snapshot.points.forEach((pt) => { delete pt.exactX; delete pt.exactY; });
      api.newProject();
      api.loadProjectData(project);
      const r = api.executeText('AB=5', {});
      return {
        needConfirm: !!r.needConfirm,
        preview: (r.redefinePreview || []).map((x) => x.point),
        type: window.__geo.state.points.get('B').type
      };
    });
    check('项目加载后历史定点保护可重建',
      loadedGuard.needConfirm && loadedGuard.preview.includes('B') && loadedGuard.type === 'fixed',
      JSON.stringify(loadedGuard));

    // 手绘点仍走“手绘点改写”分支（与历史升级区分）
    const manualKind = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A (0,0)\npoint B (3,4)', { allowRedefine: true });
      const r = api.executeText('AB=6', {});
      return {
        needConfirm: !!r.needConfirm,
        kind: (r.redefinePreview || []).map((x) => x.kind),
        reason: (r.redefinePreview || []).map((x) => x.reason)
      };
    });
    check('手绘点与历史定点使用不同升级标签',
      manualKind.needConfirm && manualKind.kind.includes('manual') &&
      manualKind.reason.some((t) => /定长约束/.test(t)),
      JSON.stringify(manualKind));

    // 历史已由构造定义的点不得被定长覆盖
    const protectedConstruct = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0', { allowRedefine: true });
      api.executeText('midpoint D AB', {});
      const r = api.executeText('AD=5', {});
      return {
        errors: r.errors.map((e) => e.error),
        type: window.__geo.state.points.get('D').type,
        needConfirm: !!r.needConfirm
      };
    });
    check('历史构造定义不被定长静默覆盖',
      protectedConstruct.type === 'mid' && !protectedConstruct.needConfirm &&
      protectedConstruct.errors.some((t) => /已由中点确定|已由.*确定/.test(t)),
      JSON.stringify(protectedConstruct));

    // 多计划：覆盖全部待提交定义（不同点各一行）
    const multiRows = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('三角形ABC', {});
      const r = api.executeText('AB=5\nAC=3', {});
      return {
        needConfirm: !!r.needConfirm,
        points: (r.redefinePreview || []).map((row) => row.point).sort(),
        blockers: r.redefineBlockers || []
      };
    });
    check('预览覆盖全部待提交定义',
      multiRows.needConfirm && JSON.stringify(multiRows.points) === JSON.stringify(['B', 'C']) &&
      multiRows.blockers.length === 0,
      JSON.stringify(multiRows));

    // 同点被两个定义要求：Phase A 在确认前就定权，只保留一条，另一条降级为断言
    const conflictPlan = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('三角形ABC', {});
      const r = api.executeText('AB=5\n∠ACB=30°', {});
      return {
        needConfirm: !!r.needConfirm,
        blockers: r.redefineBlockers || [],
        downgraded: (r.definitionPlan && r.definitionPlan.downgraded) || [],
        previewPoints: (r.redefinePreview || []).map((row) => row.point),
        conds: window.GeoApp.state.conditions.length
      };
    });
    check('同点两定义由定义权规则先行化解',
      conflictPlan.needConfirm && conflictPlan.blockers.length === 0 &&
      conflictPlan.downgraded.length === 1 && conflictPlan.downgraded[0].label.startsWith('∠') &&
      JSON.stringify(conflictPlan.previewPoints) === JSON.stringify(['B']) &&
      conflictPlan.conds === 0,
      JSON.stringify(conflictPlan));

    await page.locator('#cmdInput').fill('AB=5\n∠ACB=30°');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(280);
    const downgradeBar = await page.evaluate(() => {
      const el = document.querySelector('.redefine-confirm');
      return {
        rows: el ? el.querySelectorAll('.redefine-row').length : 0,
        confirmButtons: document.querySelectorAll('.redefine-confirm [data-redefine="confirm"]').length,
        text: el ? el.textContent.replace(/\s+/g, ' ') : ''
      };
    });
    check('降级后确认条只覆盖留下的那条定义',
      downgradeBar.rows === 1 && downgradeBar.confirmButtons === 1 && /点 B/.test(downgradeBar.text),
      JSON.stringify(downgradeBar));
    await page.evaluate(() => {
      document.querySelectorAll('.redefine-confirm').forEach((el) => el.remove());
    });

    // 来源标记随项目保存/加载保持一致（新格式）
    const originRoundTrip = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A (0,0)\npoint B (3,0)', { allowRedefine: true });
      api.executeText('三角形DEF', {});
      const project = {
        format: 'nl2geometry',
        version: '2.0.0',
        document: api.getDocument(),
        snapshot: api.snapshot()
      };
      const beforeFlags = [...window.__geo.state.points.values()]
        .map((p) => p.name + ':' + String(p.manual)).sort();
      api.newProject();
      api.loadProjectData(project);
      const afterFlags = [...window.__geo.state.points.values()]
        .map((p) => p.name + ':' + String(p.manual)).sort();
      const r = api.executeText('AB=6', {});
      return {
        beforeFlags,
        afterFlags,
        kind: (r.redefinePreview || []).map((row) => row.kind)
      };
    });
    check('来源标记随保存加载保持一致',
      JSON.stringify(originRoundTrip.beforeFlags) === JSON.stringify(originRoundTrip.afterFlags) &&
      originRoundTrip.afterFlags.includes('A:true') && originRoundTrip.afterFlags.includes('D:false') &&
      originRoundTrip.kind.includes('manual'),
      JSON.stringify(originRoundTrip));

    // 撤销后手绘点标记恢复
    const undoManual = await page.evaluate(async () => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A (0,0)\npoint B (3,4)', { allowRedefine: true });
      api.executeText('AB=6', { allowRedefine: true });
      const upgraded = {
        type: window.__geo.state.points.get('B').type,
        manual: window.__geo.state.points.get('B').manual
      };
      api.undo();
      const restored = {
        type: window.__geo.state.points.get('B').type,
        manual: window.__geo.state.points.get('B').manual
      };
      const again = api.executeText('AB=6', {});
      return {
        upgraded,
        restored,
        kind: (again.redefinePreview || []).map((row) => row.kind)
      };
    });
    check('撤销后手绘点标记与保护同时恢复',
      undoManual.upgraded.type === 'dist' && undoManual.upgraded.manual === false &&
      undoManual.restored.type === 'fixed' && undoManual.restored.manual === true &&
      undoManual.kind.includes('manual'),
      JSON.stringify(undoManual));

    /* ---------- Phase A：定义权选择 ---------- */
    const phaseA = await page.evaluate(() => {
      const api = window.GeoApp;
      const run = (text) => {
        api.newProject();
        const r = api.executeText(text, {});
        return {
          errors: (r.errors || []).map((e) => e.error),
          changed: !!r.changed,
          bases: ((r.definitionPlan || {}).bases || []).map((x) => x.id).sort(),
          downgraded: ((r.definitionPlan || {}).downgraded || []).map((x) => x.label),
          duplicates: ((r.definitionPlan || {}).duplicates || []).length,
          types: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(',')
        };
      };
      return {
        samePairDiffValue: run('三角形ABC\nAB=4\nAB=5'),
        samePairSameValue: run('三角形ABC\nAB=4\nBA=4'),
        diffTargetAB_CB5: run('三角形ABC\nAB=4\nCB=5'),
        diffTargetAB_CB4: run('三角形ABC\nAB=4\nCB=4'),
        sameTargetAD_BD: run('三角形ABC\nAD=3\nBD=4'),
        shapeWins: run('正方形ABCD\nAC=3')
      };
    });
    check('T39a 同 pair 异值 → 数学冲突',
      phaseA.samePairDiffValue.errors.some((t) => /同时被指定为 4 与 5/.test(t)) &&
      !phaseA.samePairDiffValue.changed,
      JSON.stringify(phaseA.samePairDiffValue));
    check('T39b 同 pair 同值 → 去重',
      phaseA.samePairSameValue.errors.length === 0 &&
      JSON.stringify(phaseA.samePairSameValue.bases) === JSON.stringify(['L:AB:4']) &&
      phaseA.samePairSameValue.duplicates === 1,
      JSON.stringify(phaseA.samePairSameValue));
    check('T39c 不同 target（AB=4 与 CB=5）各自成 base',
      phaseA.diffTargetAB_CB5.errors.length === 0 &&
      JSON.stringify(phaseA.diffTargetAB_CB5.bases) === JSON.stringify(['L:AB:4', 'L:BC:5']) &&
      phaseA.diffTargetAB_CB5.downgraded.length === 0 &&
      /C:dist/.test(phaseA.diffTargetAB_CB5.types),
      JSON.stringify(phaseA.diffTargetAB_CB5));
    check('T39d 不同 target 同值（AB=4 与 CB=4）不算重复',
      phaseA.diffTargetAB_CB4.errors.length === 0 &&
      phaseA.diffTargetAB_CB4.duplicates === 0 &&
      JSON.stringify(phaseA.diffTargetAB_CB4.bases) === JSON.stringify(['L:AB:4', 'L:BC:4']),
      JSON.stringify(phaseA.diffTargetAB_CB4));
    check('T39e 同 target 两条定长：ID 小者为 base、另一条降级',
      phaseA.sameTargetAD_BD.errors.length === 0 &&
      JSON.stringify(phaseA.sameTargetAD_BD.bases) === JSON.stringify(['L:AD:3']) &&
      phaseA.sameTargetAD_BD.downgraded.length === 1 &&
      /BD=4/.test(phaseA.sameTargetAD_BD.downgraded[0]) &&
      /D:dist/.test(phaseA.sameTargetAD_BD.types),
      JSON.stringify(phaseA.sameTargetAD_BD));
    check('形状保权时定长被拒绝而非静默覆盖',
      phaseA.shapeWins.errors.some((t) => /已由正方形/.test(t)) && !phaseA.shapeWins.changed,
      JSON.stringify(phaseA.shapeWins));

    // 不可降级类型失权：整项拒绝，绝不部分执行
    const downgradeGuards = await page.evaluate(() => {
      const api = window.GeoApp;
      const run = (text) => {
        api.newProject();
        const r = api.executeText(text, {});
        return {
          errors: (r.errors || []).map((e) => e.error),
          changed: !!r.changed,
          points: [...api.state.points.keys()],
          types: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(',')
        };
      };
      return {
        equalSegLoses: run('三角形ABC\nAB=CD\nAD=5'),
        shapeLosesToMidpoint: run('正方形ABCD\n中点CAB')
      };
    });
    check('等长条件失权 → 整项拒绝',
      downgradeGuards.equalSegLoses.errors.some((t) => /无法降级|已拒绝/.test(t)) &&
      !downgradeGuards.equalSegLoses.changed,
      JSON.stringify(downgradeGuards.equalSegLoses));
    check('形状多点定义失权 → 整项拒绝且无部分派生',
      downgradeGuards.shapeLosesToMidpoint.errors.length > 0 &&
      !downgradeGuards.shapeLosesToMidpoint.changed &&
      downgradeGuards.shapeLosesToMidpoint.points.length === 0,
      JSON.stringify(downgradeGuards.shapeLosesToMidpoint));

    // 定义型动作的 6 种排列必须得到同一份定义权结果
    const permResults = await page.evaluate(() => {
      const api = window.GeoApp;
      const lines = ['AB=4', 'AC=3', '∠ACB=90°'];
      const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
      const round = (v) => Math.round(v * 1e6) / 1e6;
      return orders.map((order) => {
        api.newProject();
        const text = '三角形ABC\n' + order.map((i) => lines[i]).join('\n');
        const r = api.executeText(text, {});
        const pos = api.getPositions();
        return {
          bases: ((r.definitionPlan || {}).bases || []).map((x) => x.id).sort(),
          downgraded: ((r.definitionPlan || {}).downgraded || []).map((x) => x.label).sort(),
          types: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(','),
          b: [round(pos.B.x), round(pos.B.y)],
          c: [round(pos.C.x), round(pos.C.y)]
        };
      });
    });
    check('定义权结果与输入排列无关',
      permResults.every((x) => JSON.stringify(x) === JSON.stringify(permResults[0])) &&
      JSON.stringify(permResults[0].bases) === JSON.stringify(['L:AB:4', 'L:AC:3']) &&
      permResults[0].downgraded.length === 1,
      JSON.stringify(permResults));

    // 跨批次：同 pair 不同值仍按数学冲突处理；历史构造不被覆盖
    const crossBatch = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('三角形ABC', {});
      api.executeText('AB=4', { allowRedefine: true });
      const diff = api.executeText('AB=5', {});
      const same = api.executeText('BA=4', {});
      return {
        diffErrors: diff.errors.map((e) => e.error),
        sameErrors: same.errors.map((e) => e.error),
        conds: api.state.conditions.map((c) => c.kind + ':' + c.value)
      };
    });
    check('T42 跨批次同 pair 异值仍报数学冲突',
      crossBatch.diffErrors.some((t) => /冲突/.test(t)) &&
      crossBatch.sameErrors.length === 0 &&
      JSON.stringify(crossBatch.conds) === JSON.stringify(['length:4']),
      JSON.stringify(crossBatch));

    /* ---------- Phase B：拓扑执行 ---------- */
    const phaseBGuards = await page.evaluate(() => {
      const api = window.GeoApp;
      // 缺失父点：直接构造不带 autoPoints 的 Action
      api.newProject();
      const missBefore = [...api.state.points.keys()].sort().join(',');
      const miss = api.executeActions([{ type: 'setDistance', a: 'X', b: 'Y', value: 3 }], { label: '缺失父点' });
      const missAfter = [...api.state.points.keys()].sort().join(',');
      // 循环依赖：两个中点互引
      api.newProject();
      api.executeText('point A 0 0\npoint D 4 0', { allowRedefine: true });
      const cycleBefore = {
        pts: [...api.state.points.keys()].sort().join(','),
        conds: api.state.conditions.length,
        hist: api.history().length,
        validation: api.validation().status
      };
      const cycle = api.executeActions([
        { type: 'createMidpoint', name: 'B', a: 'C', b: 'D' },
        { type: 'createMidpoint', name: 'C', a: 'A', b: 'B' }
      ], { label: '环测试' });
      const cycleAfter = {
        pts: [...api.state.points.keys()].sort().join(','),
        conds: api.state.conditions.length,
        hist: api.history().length,
        validation: api.validation().status
      };
      return {
        miss: { errors: miss.errors.map((e) => (e.code || '') + '|' + e.error), changed: !!miss.changed, same: missBefore === missAfter },
        cycle: { errors: cycle.errors.map((e) => (e.code || '') + '|' + e.error), changed: !!cycle.changed, before: cycleBefore, after: cycleAfter }
      };
    });
    check('缺失父点返回 E_NO_PARAM 且模型不变',
      phaseBGuards.miss.errors.some((t) => /^E_NO_PARAM\|.*点 X/.test(t)) &&
      !phaseBGuards.miss.changed && phaseBGuards.miss.same,
      JSON.stringify(phaseBGuards.miss));
    check('循环依赖返回 E_CYCLE 且模型/条件/历史/验证全部保留',
      phaseBGuards.cycle.errors.some((t) => /^E_CYCLE\|/.test(t)) &&
      !phaseBGuards.cycle.changed &&
      JSON.stringify(phaseBGuards.cycle.before) === JSON.stringify(phaseBGuards.cycle.after),
      JSON.stringify(phaseBGuards.cycle));

    // 确定性排序：同一组 Action 的不同排列得到同一执行序列与同一几何
    const phaseBOrder = await page.evaluate(() => {
      const api = window.GeoApp;
      const A = () => ({ type: 'createPoint', name: 'A', x: 0, y: 0 });
      const B = () => ({ type: 'createPoint', name: 'B', x: 4, y: 0 });
      const S = () => ({ type: 'createSegment', a: 'A', b: 'B' });
      const L = () => ({ type: 'setDistance', a: 'A', b: 'B', value: 4 });
      const orders = [[A(), B(), S(), L()], [L(), A(), B(), S()], [S(), L(), B(), A()]];
      const round = (v) => Math.round(v * 1e6) / 1e6;
      const runs = orders.map((acts) => {
        api.newProject();
        const r = api.executeActions(acts, { label: '排序测试' });
        const pos = api.getPositions();
        return {
          seq: (r.phaseB && r.phaseB.order ? r.phaseB.order : []).map((i) => {
            const a = acts[i];
            return a.type + ':' + (a.name || a.b || '');
          }),
          b: [round(pos.B && pos.B.x), round(pos.B && pos.B.y)],
          types: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(',')
        };
      });
      return runs;
    });
    check('同层按 canonical ID 确定性排序',
      phaseBOrder.every((x) => JSON.stringify(x.seq) === JSON.stringify(phaseBOrder[0].seq)) &&
      phaseBOrder.every((x) => JSON.stringify(x.b) === JSON.stringify(phaseBOrder[0].b)) &&
      phaseBOrder[0].seq[0].startsWith('createPoint') &&
      phaseBOrder[0].seq.indexOf('createPoint:') === -1,
      JSON.stringify(phaseBOrder));

    // 角度交换：∠ACB 与 ∠BCA 等价，且镜像侧保持不变
    const angleSwap = await page.evaluate(() => {
      const api = window.GeoApp;
      const round = (v) => Math.round(v * 1e6) / 1e6;
      const snap = () => {
        const pos = api.getPositions();
        return {
          A: [round(pos.A.x), round(pos.A.y)],
          B: [round(pos.B.x), round(pos.B.y)],
          C: [round(pos.C.x), round(pos.C.y)],
          types: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(',')
        };
      };
      api.newProject();
      api.executeText('三角形ABC\n∠ACB=90°', {});
      const acb = snap();
      api.newProject();
      api.executeText('三角形ABC\n∠BCA=90°', {});
      const bca = snap();
      const side = (by) => {
        api.newProject();
        api.executeText('point A 0 0\npoint C 3 0\npoint B 1 ' + by, { allowRedefine: true });
        const before = api.getPositions();
        const signBefore = Math.sign((before.A.x - before.C.x) * (before.B.y - before.C.y) -
          (before.A.y - before.C.y) * (before.B.x - before.C.x));
        api.executeText('∠ACB=90°', { allowRedefine: true });
        const after = api.getPositions();
        const v1 = { x: after.A.x - after.C.x, y: after.A.y - after.C.y };
        const v2 = { x: after.B.x - after.C.x, y: after.B.y - after.C.y };
        const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
        const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
        const signAfter = Math.sign(v1.x * v2.y - v1.y * v2.x);
        return { signBefore, signAfter, angle: Math.round(angle * 1e6) / 1e6 };
      };
      return { acb, bca, up: side('2'), down: side('-2') };
    });
    check('∠ACB 与 ∠BCA 等价（交换两端不改变图形）',
      JSON.stringify(angleSwap.acb) === JSON.stringify(angleSwap.bca),
      JSON.stringify({ acb: angleSwap.acb, bca: angleSwap.bca }));
    check('交换后角度方向与镜像侧保持',
      Math.abs(angleSwap.up.angle - 90) < 1e-6 && Math.abs(angleSwap.down.angle - 90) < 1e-6 &&
      angleSwap.up.signBefore === angleSwap.up.signAfter &&
      angleSwap.down.signBefore === angleSwap.down.signAfter &&
      angleSwap.up.signBefore !== angleSwap.down.signBefore,
      JSON.stringify({ up: angleSwap.up, down: angleSwap.down }));

    // Phase A 计划与 Action 索引映射：重复合并与降级不得串位
    const planIndexing = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const dup = api.executeText('点 A (0,0)\n点 B (3,0)\nAB=4\nBA=4', { allowRedefine: true });
      const dupState = {
        conds: api.state.conditions.map((c) => c.kind + ':' + c.value),
        type: api.state.points.get('B').type,
        duplicates: (dup.definitionPlan && dup.definitionPlan.duplicates || []).length
      };
      api.newProject();
      api.executeText('三角形ABC', {});
      const mixed = api.executeText('AB=5\n∠ACB=30°', { allowRedefine: true });
      return {
        dupState,
        mixed: {
          conds: api.state.conditions.map((c) => c.kind + ':' + c.value),
          type: api.state.points.get('B').type,
          downgraded: (mixed.definitionPlan && mixed.definitionPlan.downgraded || []).length
        }
      };
    });
    check('重复声明合并后只执行一条',
      planIndexing.dupState.duplicates === 1 &&
      JSON.stringify(planIndexing.dupState.conds) === JSON.stringify(['length:4']) &&
      planIndexing.dupState.type === 'dist',
      JSON.stringify(planIndexing.dupState));
    check('降级动作不执行、索引不串位',
      planIndexing.mixed.downgraded === 1 &&
      JSON.stringify(planIndexing.mixed.conds) === JSON.stringify(['length:5']) &&
      planIndexing.mixed.type === 'dist',
      JSON.stringify(planIndexing.mixed));

    /* ---------- Phase C：断言参数反解 ---------- */
    const phaseC = await page.evaluate(() => {
      const api = window.GeoApp;
      const round = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);
      const measure = () => {
        const pos = api.getPositions();
        const d = (x, y) => (pos[x] && pos[y] ? round(Math.hypot(pos[y].x - pos[x].x, pos[y].y - pos[x].y)) : null);
        const ang = (V, A, B) => {
          if (!pos[V] || !pos[A] || !pos[B]) return null;
          const v1 = { x: pos[A].x - pos[V].x, y: pos[A].y - pos[V].y };
          const v2 = { x: pos[B].x - pos[V].x, y: pos[B].y - pos[V].y };
          const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
          return round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI);
        };
        return { AB: d('A', 'B'), AC: d('A', 'C'), BC: d('B', 'C'), BD: d('B', 'D'), AD: d('A', 'D'), angleC: ang('C', 'A', 'B') };
      };
      const run = (text) => {
        api.newProject();
        const r = api.executeText(text, {});
        return {
          errors: r.errors.map((e) => (e.code ? e.code + ':' : '') + e.error),
          phaseC: r.phaseC || { solved: [], unsolved: [] },
          m: measure(),
          status: api.validation().status,
          codes: [...new Set([...(api.validation().errors || []), ...(api.validation().warnings || [])].map((x) => x.code))]
        };
      };
      const base = run('三角形ABC\nAB=4\nAC=3\n∠ACB=90°');
      const reordered = run('三角形ABC\n∠ACB=90°\nAC=3\nAB=4');
      const impossible = run('三角形ABC\nAB=4\nAC=5\n∠ACB=90°');
      const lengthDown = run('三角形ABC\nAD=3\nBD=4');
      // 镜像：初值在 AC 两侧，解出的 B 应留在原侧
      const side = (y) => {
        api.newProject();
        api.executeText('point A 0 0\npoint C 3 0\npoint B 1 ' + y, { allowRedefine: true });
        const before = api.getPositions();
        const signBefore = Math.sign((before.A.x - before.C.x) * (before.B.y - before.C.y) -
          (before.A.y - before.C.y) * (before.B.x - before.C.x));
        api.executeText('∠ACB=90°', { allowRedefine: true });
        const after = api.getPositions();
        const signAfter = Math.sign((after.A.x - after.C.x) * (after.B.y - after.C.y) -
          (after.A.y - after.C.y) * (after.B.x - after.C.x));
        return { signBefore, signAfter };
      };
      return { base, reordered, impossible, lengthDown, up: side('2'), down: side('-2') };
    });
    check('Phase C 解出降级角度（∠C=90、BC=√7）',
      phaseC.base.errors.length === 0 &&
      phaseC.base.phaseC.solved.length === 1 && phaseC.base.phaseC.unsolved.length === 0 &&
      Math.abs(phaseC.base.m.angleC - 90) < 1e-6 &&
      Math.abs(phaseC.base.m.AB - 4) < 1e-6 && Math.abs(phaseC.base.m.AC - 3) < 1e-6 &&
      Math.abs(phaseC.base.m.BC - Math.sqrt(7)) < 1e-5,
      JSON.stringify(phaseC.base));
    check('Phase C 结果与书写顺序无关',
      JSON.stringify(phaseC.base.m) === JSON.stringify(phaseC.reordered.m) &&
      phaseC.reordered.phaseC.solved.length === 1,
      JSON.stringify({ base: phaseC.base.m, reordered: phaseC.reordered.m }));
    check('数学无解时整批回滚并返回 E_NO_SOLUTION',
      phaseC.impossible.errors.length === 1 &&
      /E_NO_SOLUTION/.test(phaseC.impossible.errors[0]) &&
      phaseC.impossible.phaseC.ok === false &&
      phaseC.impossible.m.AB === null && phaseC.impossible.m.AC === null &&
      phaseC.impossible.status === 'valid',
      JSON.stringify(phaseC.impossible));
    check('定长降级断言可被反解满足',
      phaseC.lengthDown.phaseC.solved.length === 1 &&
      Math.abs(phaseC.lengthDown.m.BD - 4) < 1e-6 &&
      Math.abs(phaseC.lengthDown.m.AD - 3) < 1e-6,
      JSON.stringify(phaseC.lengthDown));
    check('反解保持镜像侧不翻转',
      phaseC.up.signBefore === phaseC.up.signAfter &&
      phaseC.down.signBefore === phaseC.down.signAfter &&
      phaseC.up.signBefore !== phaseC.down.signBefore,
      JSON.stringify({ up: phaseC.up, down: phaseC.down }));

    /* ---------- Phase C.1：求解器可靠性 ---------- */
    const phaseCHardening = await page.evaluate(() => {
      const api = window.GeoApp;
      const snapshot = () => ({
        pts: [...api.state.points.keys()].sort().join(','),
        conds: JSON.stringify(api.state.conditions.map((c) => c.kind + ':' + c.value)),
        hist: api.history().length,
        validation: api.validation().status
      });
      const run = (text, opts) => {
        api.newProject();
        const before = snapshot();
        const r = api.executeText(text, opts || {});
        return {
          errors: r.errors.map((e) => (e.code || '') + '|' + e.error),
          phaseC: r.phaseC || null,
          before,
          after: snapshot()
        };
      };
      // 参数争用：三条定长都盯着 D
      const contend = run('三角形ABC\nAD=3\nBD=4\nCD=5');
      // 输入排列：同一组断言的不同书写顺序
      const perm = [
        '三角形ABC\nAB=4\nAC=3\n∠ACB=90°',
        '三角形ABC\n∠ACB=90°\nAC=3\nAB=4',
        '三角形ABC\nAC=3\n∠ACB=90°\nAB=4'
      ].map((t) => {
        api.newProject();
        const r = api.executeText(t, {});
        const pos = api.getPositions();
        const round = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);
        return {
          order: (r.phaseC && r.phaseC.order) || [],
          solved: (r.phaseC && r.phaseC.solved) || [],
          B: [round(pos.B && pos.B.x), round(pos.B && pos.B.y)]
        };
      });
      // 既有约束失配：解 ∠C=90 会破坏已记录的 BC=5
      const mismatch = run('三角形ABC\nAB=4\nBC=5\n∠ACB=90°');
      // 预览与执行同源：需要确认时 Phase C 不得先跑
      api.newProject();
      api.executeText('三角形ABC', {});
      const blocked = api.executeText('AB=5\n∠ACB=30°', {});
      const blockedState = {
        needConfirm: !!blocked.needConfirm,
        phaseC: blocked.phaseC || null,
        pts: [...api.state.points.values()].map((p) => p.name + ':' + p.type).sort().join(',')
      };
      return { contend, perm, mismatch, blockedState };
    });

    check('参数争用报 E_GREEDY_EXHAUSTED 并整批回滚',
      phaseCHardening.contend.errors.length === 1 &&
      /E_GREEDY_EXHAUSTED/.test(phaseCHardening.contend.errors[0]) &&
      phaseCHardening.contend.phaseC && phaseCHardening.contend.phaseC.ok === false &&
      JSON.stringify(phaseCHardening.contend.before) === JSON.stringify(phaseCHardening.contend.after),
      JSON.stringify(phaseCHardening.contend));

    check('断言按内容 ID 排序，结果与输入排列无关',
      phaseCHardening.perm.every((x) => JSON.stringify(x.order) === JSON.stringify(phaseCHardening.perm[0].order)) &&
      phaseCHardening.perm.every((x) => JSON.stringify(x.solved) === JSON.stringify(phaseCHardening.perm[0].solved)) &&
      phaseCHardening.perm.every((x) => JSON.stringify(x.B) === JSON.stringify(phaseCHardening.perm[0].B)) &&
      phaseCHardening.perm[0].order.length === 1,
      JSON.stringify(phaseCHardening.perm));

    check('既有约束失配时拒绝并完整回滚',
      phaseCHardening.mismatch.errors.length === 1 &&
      /E_NO_SOLUTION/.test(phaseCHardening.mismatch.errors[0]) &&
      JSON.stringify(phaseCHardening.mismatch.before) === JSON.stringify(phaseCHardening.mismatch.after),
      JSON.stringify(phaseCHardening.mismatch));

    check('需要确认时不执行 Phase C（预览与执行同源）',
      phaseCHardening.blockedState.needConfirm &&
      (!phaseCHardening.blockedState.phaseC || phaseCHardening.blockedState.phaseC.solved.length === 0) &&
      /B:fixed/.test(phaseCHardening.blockedState.pts),
      JSON.stringify(phaseCHardening.blockedState));

    /* ---------- Phase D1：已知角求解 ---------- */
    const d1 = await page.evaluate(() => {
      const api = window.GeoApp;
      const round = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);
      const angleOf = (V, A, B) => {
        const pos = api.getPositions();
        if (!pos[V] || !pos[A] || !pos[B]) return null;
        const v1 = { x: pos[A].x - pos[V].x, y: pos[A].y - pos[V].y };
        const v2 = { x: pos[B].x - pos[V].x, y: pos[B].y - pos[V].y };
        const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
        return round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI);
      };
      const dist = (X, Y) => {
        const pos = api.getPositions();
        return pos[X] && pos[Y] ? round(Math.hypot(pos[Y].x - pos[X].x, pos[Y].y - pos[X].y)) : null;
      };
      const run = (text, opts) => {
        api.newProject();
        const r = api.executeText(text, opts || {});
        return {
          errors: r.errors.map((e) => (e.code || '') + '|' + e.error),
          phaseC: r.phaseC || null,
          conds: api.state.conditions.map((c) => c.kind),
          status: api.validation().status,
          codes: [...new Set([...(api.validation().errors || [])].map((x) => x.code))]
        };
      };
      const arms = run('三角形ABC\nAB=5\nBC=4\n已知角∠ABC=60°');
      const armsAngle = angleOf('B', 'A', 'C');
      const armsLens = [dist('A', 'B'), dist('B', 'C')];
      const vertex = run('三角形ABC\nAB=5\n已知角∠ABC=60°');
      const vertexAngle = angleOf('B', 'A', 'C');
      const vertexLen = dist('A', 'B');
      const frozen = run('三角形ABC\n已知角∠ABC=60°');
      const frozenAngle = angleOf('B', 'A', 'C');
      const manual = run('point A 0 0\npoint B 4 0\npoint C 0 3\n已知角∠ABC=60°', { allowRedefine: true });
      const manualAngle = angleOf('B', 'A', 'C');
      const contend = run('三角形ABC\nAB=5\nBC=4\n已知角∠ABC=60°\n已知角∠BAC=50°');
      // 排列：两臂交换写法
      const perm = [
        '三角形ABC\nAB=5\nBC=4\n已知角∠ABC=60°',
        '三角形ABC\n已知角∠CBA=60°\nBC=4\nAB=5'
      ].map((t) => {
        api.newProject();
        const r = api.executeText(t, {});
        const pos = api.getPositions();
        return {
          order: (r.phaseC && r.phaseC.order) || [],
          solved: ((r.phaseC && r.phaseC.solved) || []).map((x) => x.role + ':' + x.point),
          C: [round(pos.C && pos.C.x), round(pos.C && pos.C.y)]
        };
      });
      // 撤销/重做
      api.newProject();
      api.executeText('三角形ABC\nAB=5\nBC=4\n已知角∠ABC=60°', {});
      const beforeUndo = round(api.getPositions().C.y);
      api.undo();
      const afterUndo = { conds: api.state.conditions.length, hasC: !!api.getPositions().C };
      api.redo();
      const afterRedo = { conds: api.state.conditions.length, cY: round(api.getPositions().C.y) };
      // 仅文档保存/加载
      const docOnly = { format: 'nl2geometry', version: '2.0.0', document: api.getDocument() };
      api.newProject();
      api.loadProjectData(docOnly);
      const loaded = { conds: api.state.conditions.map((c) => c.kind), angle: angleOf('B', 'A', 'C') };
      return { arms, armsAngle, armsLens, vertex, vertexAngle, vertexLen, frozen, frozenAngle, manual, manualAngle, contend, perm, beforeUndo, afterUndo, afterRedo, loaded };
    });

    check('D1 两臂可动：已知角被解出且长度不变',
      d1.arms.errors.length === 0 && d1.arms.phaseC.solved.length === 1 &&
      d1.arms.phaseC.solved[0].role === 'target' && Math.abs(d1.armsAngle - 60) < 1e-3 &&
      Math.abs(d1.armsLens[0] - 5) < 1e-6 && Math.abs(d1.armsLens[1] - 4) < 1e-6 &&
      d1.arms.codes.length === 0,
      JSON.stringify({ arms: d1.arms, angle: d1.armsAngle, lens: d1.armsLens }));

    check('D1 顶点候选：仅顶点可动时也能解出',
      d1.vertex.errors.length === 0 && d1.vertex.phaseC.solved.length === 1 &&
      d1.vertex.phaseC.solved[0].role === 'vertex' && Math.abs(d1.vertexAngle - 60) < 1e-3 &&
      Math.abs(d1.vertexLen - 5) < 1e-6,
      JSON.stringify({ vertex: d1.vertex, angle: d1.vertexAngle, len: d1.vertexLen }));

    check('D1 无可调点时保持几何与条件并报 E_NO_PARAM',
      d1.frozen.errors.length === 0 && d1.frozen.phaseC.solved.length === 0 &&
      d1.frozen.phaseC.unsolved.length === 1 && d1.frozen.phaseC.unsolved[0].code === 'E_NO_PARAM' &&
      d1.frozen.conds.includes('givenAngle') &&
      d1.frozen.status === 'conflict' && d1.frozen.codes.includes('CONSTRAINT_ANGLE_UNSATISFIED'),
      JSON.stringify({ frozen: d1.frozen, angle: d1.frozenAngle }));

    check('D1 手动点不被静默移动（E_NEED_AUTH）',
      d1.manual.errors.length === 0 && d1.manual.phaseC.solved.length === 0 &&
      d1.manual.phaseC.unsolved.length === 1 && d1.manual.phaseC.unsolved[0].code === 'E_NEED_AUTH' &&
      Math.abs(d1.manualAngle - 36.869898) < 1e-3,
      JSON.stringify({ manual: d1.manual, angle: d1.manualAngle }));

    check('D1 参数争用：一解一未解且不整批失败',
      d1.contend.errors.length === 0 && d1.contend.phaseC.ok === true &&
      d1.contend.phaseC.solved.length === 1 && d1.contend.phaseC.unsolved.length === 1 &&
      d1.contend.phaseC.unsolved[0].code === 'E_GREEDY_EXHAUSTED',
      JSON.stringify(d1.contend));

    check('D1 断言 ID 规范化：两臂交换写法结果一致',
      JSON.stringify(d1.perm[0].order) === JSON.stringify(d1.perm[1].order) &&
      JSON.stringify(d1.perm[0].solved) === JSON.stringify(d1.perm[1].solved) &&
      JSON.stringify(d1.perm[0].C) === JSON.stringify(d1.perm[1].C) &&
      d1.perm[0].order[0] === 'A:B:AC:60',
      JSON.stringify(d1.perm));

    check('D1 撤销/重做恢复条件与几何',
      d1.afterUndo.conds === 0 && !d1.afterUndo.hasC &&
      d1.afterRedo.conds === 3 && Math.abs(d1.afterRedo.cY - d1.beforeUndo) < 1e-9,
      JSON.stringify({ before: d1.beforeUndo, undo: d1.afterUndo, redo: d1.afterRedo }));

    check('D1 仅文档保存加载后已知角仍在且仍满足',
      d1.loaded.conds.includes('givenAngle') && Math.abs(d1.loaded.angle - 60) < 1e-3,
      JSON.stringify(d1.loaded));

    /* ---------- Phase D1.1：手动点授权与结果区分 ---------- */
    await page.locator('[data-dock="input"]').click();
    await page.locator('[data-mode="command"]').click();
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3', { allowRedefine: true });
    });
    await page.locator('#cmdInput').fill('已知角∠ABC=60°');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(300);
    const authBar = await page.evaluate(() => {
      const el = document.querySelector('.param-confirm');
      if (!el) return null;
      const row = el.querySelector('.redefine-row');
      return {
        rows: el.querySelectorAll('.redefine-row').length,
        text: (row ? row.textContent : '').replace(/\s+/g, ' '),
        buttons: el.querySelectorAll('[data-param-auth]').length
      };
    });
    check('D1.1 手动点授权展示原坐标、新坐标、位移与原因',
      !!authBar && authBar.rows === 1 && authBar.buttons === 2 &&
      /目标点/.test(authBar.text) &&
      /\(\s*0\s*,\s*3\s*\)/.test(authBar.text) &&
      /\(\s*1\.5\s*,\s*4\.33\s*\)/.test(authBar.text) &&
      /位移\s*2\.005/.test(authBar.text) &&
      /∠ABC=60°/.test(authBar.text),
      JSON.stringify(authBar));

    const cancelBefore = await page.evaluate(() => ({
      c: window.GeoApp.getPositions().C,
      hist: window.GeoApp.history().length,
      conds: window.GeoApp.state.conditions.length
    }));
    await page.locator('[data-param-auth="cancel"]').click();
    await page.waitForTimeout(260);
    const cancelAfter = await page.evaluate(() => ({
      c: window.GeoApp.getPositions().C,
      hist: window.GeoApp.history().length,
      bars: document.querySelectorAll('.param-confirm').length,
      toast: (document.getElementById('toast') || {}).textContent || ''
    }));
    check('D1.1 取消调整不修改模型',
      cancelAfter.c.x === cancelBefore.c.x && cancelAfter.c.y === cancelBefore.c.y &&
      cancelAfter.hist === cancelBefore.hist && cancelAfter.bars === 0,
      JSON.stringify({ cancelBefore, cancelAfter }));

    await page.locator('#cmdInput').fill('已知角∠ABC=60°');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(300);
    const histBeforeConfirm = await page.evaluate(() => window.GeoApp.history().length);
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(340);
    const confirmState = await page.evaluate(() => {
      const api = window.GeoApp;
      const pos = api.getPositions();
      const v1 = { x: pos.A.x - pos.B.x, y: pos.A.y - pos.B.y };
      const v2 = { x: pos.C.x - pos.B.x, y: pos.C.y - pos.B.y };
      const c = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
      return {
        angle: Math.round(Math.acos(Math.max(-1, Math.min(1, c))) * 180 * 1e6 / Math.PI) / 1e6,
        hist: api.history().length,
        status: api.validation().status,
        bars: document.querySelectorAll('.param-confirm').length
      };
    });
    check('D1.1 确认后按同一计划生效且只加一条历史',
      Math.abs(confirmState.angle - 60) < 1e-6 &&
      confirmState.hist === histBeforeConfirm + 1 &&
      confirmState.status === 'valid' && confirmState.bars === 0,
      JSON.stringify({ histBeforeConfirm, confirmState }));

    await page.evaluate(() => window.GeoApp.undo());
    await page.waitForTimeout(260);
    const undoState = await page.evaluate(() => ({ c: window.GeoApp.getPositions().C }));
    check('D1.1 撤销恢复调整前的坐标',
      Math.abs(undoState.c.x - 0) < 1e-9 && Math.abs(undoState.c.y - 3) < 1e-9,
      JSON.stringify(undoState));

    // 计划失效：确认前把 C 改成约束点，确认应被拒绝
    await page.locator('#cmdInput').fill('已知角∠ABC=60°');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.GeoApp.executeText('AC=1', { allowRedefine: true }));
    const staleBefore = await page.evaluate(() => ({
      type: window.GeoApp.state.points.get('C').type,
      c: window.GeoApp.getPositions().C
    }));
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(300);
    const staleAfter = await page.evaluate(() => ({
      type: window.GeoApp.state.points.get('C').type,
      c: window.GeoApp.getPositions().C,
      toast: (document.getElementById('toast') || {}).textContent || ''
    }));
    check('D1.1 计划失效时拒绝执行且不改模型',
      staleAfter.type === 'dist' &&
      Math.abs(staleAfter.c.x - staleBefore.c.x) < 1e-9 &&
      Math.abs(staleAfter.c.y - staleBefore.c.y) < 1e-9 &&
      /已失效/.test(staleAfter.toast),
      JSON.stringify({ staleBefore, staleAfter }));

    const d11Data = await page.evaluate(() => {
      const api = window.GeoApp;
      const run = (text, opts) => {
        api.newProject();
        const r = api.executeText(text, opts || {});
        return {
          added: (r.added || []).filter((x) => /已知条件未满足|已满足断言/.test(x)),
          errors: r.errors.map((e) => (e.code || '') + '|' + e.error),
          pending: (r.pendingParamAuth || []).map((x) => x.point),
          unsolved: ((r.phaseC || {}).unsolved || []).map((x) => x.code + ':' + (x.severity || ''))
        };
      };
      return {
        lenient: run('三角形ABC\n已知角∠ABC=60°'),
        strict: run('三角形ABC\nAD=3\nBD=4\nCD=5'),
        multi: run('point A 0 0\npoint B 4 0\npoint C 0 3\n已知角∠ABC=60°\n已知角∠ACB=70°', { allowRedefine: true })
      };
    });
    check('D1.1 严格失败与已知条件未满足在结果中区分',
      d11Data.lenient.errors.length === 0 &&
      d11Data.lenient.unsolved.every((x) => /lenient$/.test(x)) &&
      d11Data.lenient.added.some((t) => /已知条件未满足/.test(t)) &&
      d11Data.strict.errors.some((t) => /断言未能满足/.test(t)) &&
      d11Data.strict.unsolved.every((x) => /strict$/.test(x)),
      JSON.stringify({ lenient: d11Data.lenient, strict: d11Data.strict }));

    check('D1.1 多点授权一次性列出全部待调整点',
      JSON.stringify(d11Data.multi.pending) === JSON.stringify(['C', 'B']) &&
      d11Data.multi.unsolved.length === 2 &&
      d11Data.multi.errors.length === 0,
      JSON.stringify(d11Data.multi));

    /* ---------- Phase D1.2：确认计划失效保护 ---------- */
    const planDeps = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3', { allowRedefine: true });
      const r = api.executeText('已知角∠ABC=60°', { allowRedefine: true });
      const rows = r.pendingParamAuth || [];
      return {
        count: rows.length,
        points: rows[0] && rows[0].deps ? rows[0].deps.points : null,
        hasKey: !!(rows[0] && rows[0].deps && rows[0].deps.key)
      };
    });
    check('D1.2 待确认计划带依赖快照',
      planDeps.count === 1 && planDeps.hasKey &&
      JSON.stringify(planDeps.points) === JSON.stringify(['A', 'B', 'C']),
      JSON.stringify(planDeps));

    const d12setup = async (cmd) => {
      await page.evaluate(() => {
        const api = window.GeoApp;
        api.newProject();
        api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3', { allowRedefine: true });
      });
      await page.locator('#cmdInput').fill(cmd || '已知角∠ABC=60°');
      await page.locator('#addBtn').click();
      await page.waitForTimeout(280);
    };
    const d12snap = () => page.evaluate(() => ({
      c: window.GeoApp.getPositions().C,
      b: window.GeoApp.getPositions().B,
      toast: (document.getElementById('toast') || {}).textContent || ''
    }));

    // 1) 相关点坐标变化 → 拒绝
    await d12setup();
    await page.evaluate(() => window.GeoApp.executeActions(
      [{ type: 'movePoint', name: 'B', patch: { x: 2, y: 0.5 } }], { label: '移动B' }));
    const depCoordBefore = await d12snap();
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(280);
    const depCoordAfter = await d12snap();
    check('D1.2 相关点坐标变化时拒绝旧计划',
      Math.abs(depCoordAfter.c.x - depCoordBefore.c.x) < 1e-9 &&
      Math.abs(depCoordAfter.c.y - depCoordBefore.c.y) < 1e-9 &&
      /已失效/.test(depCoordAfter.toast) && /相关输入/.test(depCoordAfter.toast),
      JSON.stringify({ depCoordBefore, depCoordAfter }));

    // 2) 相关条件变化（坐标不变）→ 拒绝
    await d12setup();
    await page.evaluate(() => window.GeoApp.executeText('已知角∠ABC=90°', { allowRedefine: true }));
    const depCondBefore = await d12snap();
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(280);
    const depCondAfter = await d12snap();
    check('D1.2 相关条件变化时拒绝旧计划',
      Math.abs(depCondAfter.c.x - depCondBefore.c.x) < 1e-9 &&
      Math.abs(depCondAfter.c.y - depCondBefore.c.y) < 1e-9 &&
      /已失效/.test(depCondAfter.toast),
      JSON.stringify({ depCondBefore, depCondAfter }));

    // 3) 无关变化（新增无关点与约束）→ 计划仍有效
    await d12setup();
    await page.evaluate(() => window.GeoApp.executeText('point E 9 9\npoint F 9 12\nEF=3', { allowRedefine: true }));
    const depFreeBefore = await d12snap();
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(300);
    const depFreeAfter = await d12snap();
    check('D1.2 无关变化不得让计划失效',
      Math.abs(depFreeAfter.c.x - 1.5) < 1e-6 && Math.abs(depFreeAfter.c.y - 4.330127) < 1e-5 &&
      /已按确认调整/.test(depFreeAfter.toast),
      JSON.stringify({ depFreeBefore, depFreeAfter }));

    // 4) 多点计划：相关点变化 → 整份拒绝
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('point A 0 0\npoint B 4 0\npoint C 0 3', { allowRedefine: true });
    });
    await page.locator('#cmdInput').fill('已知角∠ABC=60°\n已知角∠ACB=70°');
    await page.locator('#addBtn').click();
    await page.waitForTimeout(320);
    const multiBefore = await page.evaluate(() => ({
      points: [...document.querySelectorAll('.param-confirm .redefine-row b')].map((el) => el.textContent)
    }));
    const multiBar = await page.evaluate(() => document.querySelectorAll('.param-confirm .redefine-row').length);
    await page.evaluate(() => window.GeoApp.executeActions(
      [{ type: 'movePoint', name: 'A', patch: { x: -1, y: -1 } }], { label: '移动A' }));
    const multiPre = await d12snap();
    await page.locator('[data-param-auth="confirm"]').click();
    await page.waitForTimeout(280);
    const multiAfter = await d12snap();
    check('D1.2 多点计划任一相关点变化即整份拒绝',
      JSON.stringify(multiBefore.points) === JSON.stringify(['C', 'B']) &&
      multiBar === 2 &&
      Math.abs(multiAfter.c.x - multiPre.c.x) < 1e-9 &&
      Math.abs(multiAfter.b.x - multiPre.b.x) < 1e-9 &&
      /已失效/.test(multiAfter.toast),
      JSON.stringify({ multiBefore, multiBar, multiPre, multiAfter }));

    /* ---------- 项目载入统一校验与事务式载入 ---------- */
    const pLoadSnapshot = () => page.evaluate(() => {
      const api = window.GeoApp;
      const v = api.validation();
      return {
        points: [...api.state.points.entries()],
        shapes: api.state.shapes,
        conditions: api.state.conditions,
        marks: {
          lengths: [...api.state.marks.lengths],
          angles: [...api.state.marks.angles],
          lengthExact: [...api.state.marks.lengthExact]
        },
        extraAngles: [...api.state.extraAngles.entries()],
        settings: api.state.settings,
        view: api.state.view,
        selection: api.state.selection,
        history: api.history(),
        meta: api.state.meta,
        canvasHtml: document.getElementById('stage').innerHTML,
        validation: { status: v.status, updatedAt: v.updatedAt, errors: (v.errors || []).map((e) => e.code) }
      };
    });
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)\n点 C (0,4)\n线段 AB\n三角形 ABC', {});
      api.state.conditions.push({ id: 'c1', kind: 'length', a: 'A', b: 'B', value: 3, exact: '3', points: ['B'] });
      api.refresh();
    });
    await page.waitForTimeout(100);
    const pLoadBaseInfo = await page.evaluate(() => {
      const api = window.GeoApp;
      return {
        points: [...api.state.points.keys()].sort().join(''),
        shapes: api.state.shapes.length,
        conds: api.state.conditions.map((c) => c.kind),
        hist: api.history().length
      };
    });
    const pLoadBefore = await pLoadSnapshot();
    const pLoadBad = await page.evaluate(() => {
      const api = window.GeoApp;
      const snap = () => JSON.parse(JSON.stringify(api.snapshot()));
      const doc = () => JSON.parse(JSON.stringify(api.getDocument()));
      const results = [];
      const run = (name, payload, expect) => {
        let res;
        try {
          res = api.loadProjectData(payload);
        } catch (err) {
          res = { ok: false, error: 'THREW:' + (err && err.message ? err.message : String(err)) };
        }
        results.push({ name, ok: res.ok, error: res.error || '', expect });
      };
      let s = snap();
      s.points[0].type = 'unknownType';
      run('unknownPointType', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /类型不合法/);
      s = snap();
      s.shapes.find((sh) => sh.type === 'segment').a = 'Z';
      run('danglingShapeRef', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /不存在的点/);
      s = snap();
      s.conditions.push({ id: 'badLen', kind: 'length', a: 'A', b: 'B', value: -5 });
      run('negativeLength', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /长度必须/);
      s = snap();
      s.conditions.push({ id: 'badAngle', kind: 'angle', a: 'A', v: 'B', b: 'C', value: 200 });
      run('invalidAngle', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /角度必须/);
      s = snap();
      s.points[0].x = NaN;
      run('nonFiniteCoord', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /有限数值/);
      s = snap();
      s.conditions.push({ id: 'badKind', kind: 'bogus', a: 'A', b: 'B' });
      run('invalidConditionKind', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /类型不合法/);
      s = snap();
      s.points[0].type = 'badType';
      run('validDocMalformedSnapshot', { format: 'nl2geometry', version: '2.0.0', document: doc(), snapshot: s }, /类型不合法/);
      s = snap();
      s.points[0].x += 10;
      run('docSnapshotMismatch', { format: 'nl2geometry', version: '2.0.0', document: doc(), snapshot: s }, /不一致/);
      const d = doc();
      d.constraints.push({ id: 'k:bad', objectId: 'bad', type: 'distance', refs: ['p:A', 'p:B'], value: -2 });
      run('invalidDocumentConstraint', { format: 'nl2geometry', version: '2.0.0', document: d }, /长度必须/);
      run('malformedSnapshotOnly', { format: 'nl2geometry', version: '2.0.0', snapshot: { points: 'bad' } }, /结构不合法|缺少 points/);
      s = snap();
      s.points[0].color = 'red"><img src=x onerror="window.__xssColorLoad=1">';
      run('invalidColorSnapshot', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /颜色.*不合法/);
      const dColor = doc();
      dColor.objects.find((o) => o.kind === 'point').color = 'red"><img src=x onerror="window.__xssColorLoad=1">';
      run('invalidColorDocument', { format: 'nl2geometry', version: '2.0.0', document: dColor }, /颜色.*不合法/);
      s = snap();
      s.marks = { lengths: [123, null], angles: ['x'], lengthExact: [{}] };
      run('malformedMarks', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /marks\.lengths/);
      s = snap();
      s.extraAngles = [['bad', null], [1]];
      run('malformedExtraAngles', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /extraAngles\[0\]/);
      s = snap();
      s.extraAngles = [['key', { v: 'A', a: 'Z', b: 'B' }]];
      run('danglingExtraAngleRef', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /extraAngles\[0\].*不存在的点/);
      s = snap();
      s.conditions.push({ id: 'badMeta', kind: 'shape', shapeType: 'rightTriangle', pts: ['A', 'B', 'C'], points: [], meta: { rightAngles: 123 } });
      run('malformedConditionMeta', { format: 'nl2geometry', version: '2.0.0', snapshot: s }, /meta\.rightAngles/);
      const dMeta = doc();
      dMeta.constraints.push({
        id: 'k:meta', objectId: 'm', type: 'shape', shape: 'rightTriangle', refs: ['p:A', 'p:B', 'p:C'],
        legacy: { id: 'm', kind: 'shape', shapeType: 'rightTriangle', pts: ['A', 'B', 'C'], points: [], meta: { rightAngles: 123 } }
      });
      run('invalidLegacyMetaDocument', { format: 'nl2geometry', version: '2.0.0', document: dMeta }, /meta\.rightAngles/);
      return results;
    });
    const pLoadAfter = await pLoadSnapshot();
    const pLoadXss = await page.evaluate(() => ({
      asked: window.__xssColorLoad || 0,
      injectedImgs: document.querySelectorAll('#stage img').length
    }));
    check('非法项目载入均被拒绝、错误明确且当前模型/历史/元数据/画布完全不变',
      pLoadBaseInfo.conds.includes('length') && pLoadBaseInfo.hist >= 2 &&
      pLoadBad.every((r) => !r.ok && r.error && r.expect.test(r.error)) &&
      pLoadXss.asked === 0 && pLoadXss.injectedImgs === 0 &&
      JSON.stringify(pLoadAfter) === JSON.stringify(pLoadBefore),
      JSON.stringify({ base: pLoadBaseInfo, bad: pLoadBad.map((r) => ({ name: r.name, ok: r.ok, error: r.error })), xss: pLoadXss, same: JSON.stringify(pLoadAfter) === JSON.stringify(pLoadBefore) }));

    const pLoadContinue = await page.evaluate(() => {
      const api = window.GeoApp;
      const histBefore = api.history().length;
      const res = api.executeText('点 D (1,2)', {});
      return {
        errors: res.errors,
        hasD: api.state.points.has('D'),
        histBefore,
        histAfter: api.history().length
      };
    });
    check('非法载入失败后仍可正常继续编辑当前项目',
      pLoadContinue.errors.length === 0 && pLoadContinue.hasD &&
      pLoadContinue.histAfter === pLoadContinue.histBefore + 1,
      JSON.stringify(pLoadContinue));

    const pMoveGuard = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (3,0)\n线段 AB', {});
      const before = JSON.stringify([...api.state.points.entries()]);
      const badResults = [
        api.executeActions([{ type: 'movePoint', name: 'A', patch: { x: NaN, y: 0 } }], { label: 'bad1' }),
        api.executeActions([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, type: 'free' } }], { label: 'bad2' }),
        api.executeActions([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, evil: 1 } }], { label: 'bad3' }),
        api.executeActions([{ type: 'movePoint', name: 'A', patch: { x: 1, y: 2, a: 'B' } }], { label: 'bad4' })
      ];
      const afterBad = JSON.stringify([...api.state.points.entries()]);
      const good = api.executeActions([{ type: 'movePoint', name: 'A', patch: { x: 2, y: 1 } }], { label: 'ok' });
      const a = api.state.points.get('A');
      return {
        errors: badResults.map((r) => (r.errors || []).map((e) => e.error || '').join(' | ')),
        unchanged: before === afterBad,
        goodErrors: good.errors,
        a: a ? { x: a.x, y: a.y } : null
      };
    });
    check('movePoint 非法 patch（NaN/改类型/未知字段/改依赖）被拒绝且模型不变，合法移动正常',
      pMoveGuard.errors.every((msg) => msg.length > 0) && pMoveGuard.unchanged &&
      pMoveGuard.goodErrors.length === 0 && pMoveGuard.a &&
      pMoveGuard.a.x === 2 && pMoveGuard.a.y === 1,
      JSON.stringify(pMoveGuard));

    const pLoadValidOld = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const legacyDoc = {
        version: '2.0.0',
        objects: [
          { id: 'p:A', kind: 'point', name: 'A', pointType: 'fixed', refs: {}, params: { x: 0, y: 0 }, color: '#111111' },
          { id: 'p:B', kind: 'point', name: 'B', pointType: 'fixed', refs: {}, params: { x: 4, y: 0 }, color: '#111111' },
          { id: 's:s1', kind: 'shape', shapeType: 'segment', refs: { a: 'p:A', b: 'p:B' }, params: {}, color: '#111111' }
        ],
        constraints: [
          { id: 'k:k1', objectId: '1', type: 'distance', refs: ['p:A', 'p:B'], value: 4, exact: '4' }
        ],
        constructions: [],
        settings: { grid: true, axes: true, showLabels: true },
        view: { cx: 0, cy: 0, scale: 60 },
        metadata: { name: '旧版项目', createdAt: 1, updatedAt: 2 }
      };
      const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: legacyDoc });
      return {
        ok: res.ok,
        error: res.error,
        points: [...api.state.points.keys()].sort().join(''),
        shapes: api.state.shapes.map((s) => s.type),
        conds: api.state.conditions.map((c) => c.kind),
        name: api.state.meta.name
      };
    });
    check('合法旧版本（v2.0 仅 document）项目可正常载入',
      pLoadValidOld.ok && pLoadValidOld.points === 'AB' &&
      pLoadValidOld.shapes.join(',') === 'segment' &&
      pLoadValidOld.conds.join(',') === 'length' && pLoadValidOld.name === '旧版项目',
      JSON.stringify(pLoadValidOld));

    const pLoadOldConstraints = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
      const doc = {
        version: '2.0.0',
        objects: [
          pt('A', 0, 0), pt('B', 4, 0), pt('C', 0, 3), pt('D', 4, 3), pt('O', 2, 1.5),
          { id: 's:s1', kind: 'shape', shapeType: 'circle', refs: { center: 'p:O' }, params: { radius: 4 }, color: '#111111' }
        ],
        constraints: [
          { id: 'k:k1', objectId: '1', type: 'given-distance', refs: ['p:A', 'p:B'], value: 4, exact: '4' },
          { id: 'k:k2', objectId: '2', type: 'right-angle', refs: ['p:B', 'p:A', 'p:C'], value: 90 },
          { id: 'k:k3', objectId: '3', type: 'equal-arc', refs: ['p:A', 'p:B', 'p:C', 'p:D'], center: 'p:O' },
          { id: 'k:k4', objectId: '4', type: 'parallel', refs: ['p:A', 'p:B', 'p:C', 'p:D'] },
          { id: 'k:k5', objectId: '5', type: 'perpendicular', refs: ['p:A', 'p:B', 'p:C', 'p:D'] }
        ],
        constructions: [],
        settings: {},
        view: { cx: 0, cy: 0, scale: 60 },
        metadata: { name: '旧约束' }
      };
      const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: doc });
      const conds = api.state.conditions.map((c) => c.kind);
      const equalArc = api.state.conditions.find((c) => c.kind === 'equalArc');
      return {
        ok: res.ok,
        error: res.error,
        conds,
        equalArcCenter: equalArc && equalArc.center,
        equalArcCircleId: equalArc && equalArc.circleId,
        givenValue: (api.state.conditions.find((c) => c.kind === 'givenLength') || {}).value
      };
    });
    check('document-only 规范约束（given-distance/right-angle/equal-arc/parallel/perpendicular）完整映射载入',
      pLoadOldConstraints.ok &&
      JSON.stringify(pLoadOldConstraints.conds) ===
      JSON.stringify(['givenLength', 'rightAngle', 'equalArc', 'parallel', 'perpendicular']) &&
      pLoadOldConstraints.equalArcCenter === 'O' &&
      pLoadOldConstraints.equalArcCircleId === 's1' &&
      pLoadOldConstraints.givenValue === 4,
      JSON.stringify(pLoadOldConstraints));

    const pLoadStaleLegacy = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
      const doc = {
        version: '2.0.0',
        objects: [pt('A', 0, 0), pt('B', 5, 0)],
        constraints: [{
          id: 'k:k1', objectId: 'c1', type: 'distance', refs: ['p:A', 'p:B'], value: 5, exact: '5',
          legacy: { id: 'c1', kind: 'length', a: 'A', b: 'B', value: 3, exact: '3', points: ['B'] }
        }],
        constructions: [],
        settings: {},
        view: { cx: 0, cy: 0, scale: 50 },
        metadata: { name: 'stale-legacy' }
      };
      const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: doc });
      const cond = api.state.conditions[0] || {};
      return { ok: res.ok, error: res.error, kind: cond.kind, value: cond.value, exact: cond.exact };
    });
    check('document-only 载入以规范字段为准，陈旧 legacy 不覆盖约束语义',
      pLoadStaleLegacy.ok && pLoadStaleLegacy.kind === 'length' &&
      pLoadStaleLegacy.value === 5 && pLoadStaleLegacy.exact === '5',
      JSON.stringify(pLoadStaleLegacy));

    const pLoadSpecialDoc = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const pt = (name, x, y) => ({ id: 'p:' + name, kind: 'point', name, pointType: 'fixed', refs: {}, params: { x, y }, color: '#111111' });
      const doc = {
        version: '2.0.0',
        objects: [
          pt('A', 0, 0), pt('B', 4, 0), pt('C', 4, 3), pt('D', 0, 3),
          { id: 's:s1', kind: 'shape', shapeType: 'rectangle', refs: { points: ['p:A', 'p:B', 'p:C', 'p:D'] }, params: {}, color: '#111111' }
        ],
        constraints: [], constructions: [], settings: {}, view: { cx: 0, cy: 0, scale: 50 },
        metadata: { name: '直接特殊 shapeType' }
      };
      const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', document: doc });
      return {
        ok: res.ok,
        error: res.error,
        points: [...api.state.points.keys()].sort().join(''),
        shapes: api.state.shapes.map((s) => ({ type: s.type, shapeType: s.shapeType, pts: s.pts })),
        status: api.validation().status
      };
    });
    check('直接 special shapeType 文档通过校验并正确迁移为 polygon+shapeType 载入',
      pLoadSpecialDoc.ok && pLoadSpecialDoc.points === 'ABCD' &&
      pLoadSpecialDoc.shapes.length === 1 &&
      pLoadSpecialDoc.shapes[0].type === 'polygon' &&
      pLoadSpecialDoc.shapes[0].shapeType === 'rectangle' &&
      JSON.stringify(pLoadSpecialDoc.shapes[0].pts) === JSON.stringify(['A', 'B', 'C', 'D']) &&
      !!pLoadSpecialDoc.status,
      JSON.stringify(pLoadSpecialDoc));

    const pLoadValidMeta = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      const pt = (name, x, y) => ({ name, type: 'fixed', x, y, color: '#111111' });
      const snap = {
        points: [pt('A', 0, 0), pt('B', 4, 0), pt('C', 4, 3), pt('D', 0, 3)],
        shapes: [],
        conditions: [{
          id: 'c1', kind: 'shape', shapeType: 'rectangle', pts: ['A', 'B', 'C', 'D'], points: [],
          meta: {
            rightAngles: ['A', 'B', 'C', 'D'],
            equalSides: [['A', 'B'], ['C', 'D']],
            parallelPairs: [[['A', 'B'], ['C', 'D']], [['A', 'D'], ['B', 'C']]]
          }
        }],
        marks: { lengths: [], angles: [], lengthExact: [] },
        extraAngles: []
      };
      const res = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', snapshot: snap });
      const cond = api.state.conditions[0] || {};
      const missingSnap = JSON.parse(JSON.stringify(snap));
      delete missingSnap.conditions[0].meta;
      const resMissing = api.loadProjectData({ format: 'nl2geometry', version: '2.0.0', snapshot: missingSnap });
      return {
        ok: res.ok,
        error: res.error,
        meta: cond.meta,
        missingOk: resMissing.ok,
        status: api.validation().status
      };
    });
    check('合法 shape 条件 meta 可正常载入并渲染，缺失 meta 兼容',
      pLoadValidMeta.ok && pLoadValidMeta.meta &&
      pLoadValidMeta.meta.rightAngles.length === 4 &&
      pLoadValidMeta.meta.equalSides.length === 2 &&
      pLoadValidMeta.meta.parallelPairs.length === 2 &&
      pLoadValidMeta.missingOk && !!pLoadValidMeta.status,
      JSON.stringify(pLoadValidMeta));

    const pLoadValidNew = await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 A (0,0)\n点 B (4,0)\n点 C (0,3)\n线段 AB\n三角形 ABC', {});
      api.state.conditions.push({ id: 'c1', kind: 'length', a: 'A', b: 'B', value: 4, exact: '4', points: ['B'] });
      api.refresh();
      const payload = {
        format: 'nl2geometry',
        version: '2.0.0',
        document: JSON.parse(JSON.stringify(api.getDocument())),
        snapshot: JSON.parse(JSON.stringify(api.snapshot()))
      };
      const before = {
        points: [...api.state.points.keys()].sort().join(''),
        shapes: api.state.shapes.length,
        conds: api.state.conditions.map((c) => c.kind).join(',')
      };
      api.newProject();
      const res = api.loadProjectData(payload);
      const after = {
        points: [...api.state.points.keys()].sort().join(''),
        shapes: api.state.shapes.length,
        conds: api.state.conditions.map((c) => c.kind).join(',')
      };
      return { ok: res.ok, error: res.error, before, after };
    });
    check('合法新版本（document+snapshot 一致）项目可正常载入',
      pLoadValidNew.ok && pLoadValidNew.before.points === 'ABC' &&
      JSON.stringify(pLoadValidNew.before) === JSON.stringify(pLoadValidNew.after),
      JSON.stringify(pLoadValidNew));

    // 非法自动保存数据：初始化恢复应被拒绝且回退到可用初始状态
    await page.waitForTimeout(750);
    await page.evaluate(() => {
      localStorage.setItem('nl2geometry.autosave.v2', JSON.stringify({
        format: 'nl2geometry', version: '2.0.0',
        snapshot: {
          points: [{ name: 'A', type: 'bogus', x: 0, y: 0 }],
          shapes: [{ id: 's1', type: 'segment', a: 'X', b: 'Y' }],
          conditions: []
        },
        document: { version: '2.0.0', objects: [], constraints: [], constructions: [] }
      }));
    });
    await page.goto(pathToFileURL(FILE).href + '?restore=corrupt', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.__geo, null, { timeout: 8000 });
    await page.waitForTimeout(320);
    const pLoadCorruptAutosave = await page.evaluate(() => {
      const api = window.GeoApp;
      const edit = api.executeText('点 Q (2,2)', {});
      return {
        points: [...api.state.points.keys()].sort().join(''),
        allTyped: [...api.state.points.values()].every((p) => typeof p.type === 'string' && p.type !== 'bogus'),
        hasQ: api.state.points.has('Q'),
        editErrors: edit.errors.length,
        validation: api.validation().status
      };
    });
    check('非法自动保存数据不会破坏启动/当前模型且可继续编辑',
      pLoadCorruptAutosave.allTyped && pLoadCorruptAutosave.hasQ &&
      pLoadCorruptAutosave.editErrors === 0 && !!pLoadCorruptAutosave.validation,
      JSON.stringify(pLoadCorruptAutosave));

    // 自动保存：有挂起修改时在卸载/刷新前立即落盘（不等待 600ms 定时器）
    await page.evaluate(() => {
      const api = window.GeoApp;
      api.newProject();
      api.executeText('点 T (2,3)', {});
    });
    await page.goto(pathToFileURL(FILE).href + '?restore=flush', { waitUntil: 'load' });
    await page.waitForFunction(() => window.GeoApp && window.__geo, null, { timeout: 8000 });
    await page.waitForTimeout(320);
    const pFlushRestored = await page.evaluate(() => ({
      points: [...window.GeoApp.state.points.keys()].sort().join(''),
      hasT: window.GeoApp.state.points.has('T')
    }));
    check('自动保存在卸载前立即落盘（不等待 600ms 定时器）',
      pFlushRestored.hasT && pFlushRestored.points.includes('T'),
      JSON.stringify(pFlushRestored));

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
