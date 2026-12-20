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
