/* 自然语言模块测试：场景解析、中间语义、Action 转换与整批预验证 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoNL = require(path.resolve(__dirname, '../js/nl/nl-parser.js'));
const GeoNLActions = require(path.resolve(__dirname, '../js/nl/nl-actions.js'));

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + ' :: ' + (err && err.message ? err.message : err));
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}

function emptyDoc() {
  return { version: GeoCore.VERSION, objects: [], constraints: [], constructions: [] };
}

function docWithPoints(points) {
  const state = {
    points: new Map(),
    shapes: [],
    conditions: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: {},
    view: {},
    seq: 1,
    condSeq: 1
  };
  for (const p of points) state.points.set(p.name, p);
  return GeoCore.toDocument(state);
}

const parser = GeoNL.create();

test('自然语言归一化与角度缩写', () => {
  const s = parser.normalizeText('在Rt△ABC中，角C=90度，SQRT(2)');
  assert(/直角三角形ABC/.test(s), s);
  assert(/∠C=90°/.test(s), s);
  assert(/√\(2\)/.test(s), s);
});

test('弦与垂径：中间语义完整', () => {
  const r = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  assert(r.kind === 'chord' && !r.hasError && !r.hasBlocker);
  assert(r.recognized.objects.some((o) => o.label === '弦 AB'));
  assert(r.recognized.conditions.some((c) => c.label.includes('AB = 2√5')));
  assert(r.recognized.conditions.some((c) => c.label.includes('OC ⊥ AB')));
  assert(r.unresolved.length === 0);
});

test('内接 30-60-90：参数与条件', () => {
  const r = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  assert(r.kind === 'inscribed' && !r.hasError && !r.hasBlocker);
  assert(r.params.length === 1 && r.params[0].id === 'd');
  assert(r.recognized.conditions.some((c) => c.label.includes('∠EFD = 30')));
  assert(r.recognized.objects.some((o) => o.label.includes('等腰直角三角形')));
});

test('通用语句：等腰 + 中点，识别对象与条件', () => {
  const r = parser.parse('如图，在△ABC中，AB=AC，D为BC边的中点，连接AD。');
  assert(r.kind === 'generic' && !r.hasError && !r.hasBlocker);
  assert(r.commands.includes('等腰三角形ABC'));
  assert(r.commands.includes('中点DBC'));
  assert(r.commands.includes('线段AD'));
  assert(r.recognized.objects.some((o) => o.label.includes('等腰三角形 ABC')));
  assert(r.recognized.conditions.some((c) => c.label.includes('D 是 BC 的中点')));
});

test('Rt 三角形不会被角度表达式误报为未识别条件', () => {
  const r = parser.parse('在Rt△ABC中，∠C=90°，AB=4，AC=3。');
  assert(r.kind === 'generic' && !r.hasError);
  assert(!r.unresolved.some((x) => /CB=90/.test(x.text)), JSON.stringify(r.unresolved));
  assert(r.recognized.conditions.some((c) => c.label.includes('∠ACB = 90°')));
});

test('未识别条件会阻塞应用', () => {
  const tangent = parser.parse('在△ABC中，AB=5，圆O与AB相切。');
  assert(tangent.hasBlocker, JSON.stringify(tangent.unresolved));
  assert(tangent.unresolved.some((x) => x.blocking && /切/.test(x.reason)));
  const angle = parser.parse('在△ABC中，AB=5，∠D=90°。');
  assert(angle.hasBlocker);
  assert(angle.unresolved.some((x) => x.blocking && /角度/.test(x.reason)));
});

test('非条件性未识别内容只警告不阻塞', () => {
  const area = parser.parse('在△ABC中，AB=5，求阴影面积。');
  assert(!area.hasError && !area.hasBlocker);
  assert(area.unresolved.some((x) => !x.blocking && /面积/.test(x.reason)));
});

test('完全无法识别时返回错误', () => {
  const r = parser.parse('随便写一段没有几何条件的文字');
  assert(r.hasError);
  assert(r.recognized && Array.isArray(r.recognized.objects));
});

test('中间语义转换为 Action', () => {
  const chord = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  const ca = GeoNLActions.toActions(chord);
  assert(ca.actions.length === 1 && ca.actions[0].type === 'chordPerpendicular');

  const ins = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  const ia = GeoNLActions.toActions(ins);
  assert(ia.actions.length === 1 && ia.actions[0].type === 'inscribed306090');

  const gen = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const ga = GeoNLActions.toActions(gen);
  assert(ga.errors.length === 0, JSON.stringify(ga.errors));
  assert(ga.actions.length === 3 && ga.actions.every((a) => a.type !== 'legacy'),
    JSON.stringify(ga.actions));
  assert(ga.actions.map((a) => a.type).join(',') === 'createPolygon,createMidpoint,createSegment',
    JSON.stringify(ga.actions.map((a) => a.type)));
});

test('整批预验证：点名冲突', () => {
  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 1, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 1 }
  ]);
  const chord = parser.parse('圆O的半径为3。AB是圆O的弦，AB=2√5。OC是圆O的半径，OC⊥AB于D。');
  const ca = GeoNLActions.toActions(chord);
  const v = GeoNLActions.validate(chord, ca.actions, doc, {});
  assert(!v.ok && v.errors.some((e) => e.error.includes('已被占用')), JSON.stringify(v));

  const ins = parser.parse('在等腰直角三角形ABC中，AB=AC，∠A=90°，AB=1。D、E、F分别在AB、BC、CA上，且∠EDF=90°，∠EFD=30°。');
  const ia = GeoNLActions.toActions(ins);
  const vi = GeoNLActions.validate(ins, ia.actions, doc, {});
  assert(!vi.ok && vi.errors.some((e) => e.error.includes('已被占用')), JSON.stringify(vi));
});

test('整批预验证：重复图形与非法参数', () => {
  const dupDoc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 1, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 1 },
    { name: 'M', type: 'fixed', x: 0.5, y: 0 }
  ]);
  const r = parser.parse('M是AB中点，作三角形ABC');
  const a = GeoNLActions.toActions(r);
  const v = GeoNLActions.validate(r, a.actions, dupDoc, {});
  assert(!v.ok, JSON.stringify(v));
  assert(v.errors.some((e) => /M 已存在/.test(e.error)), JSON.stringify(v));
});

test('阻塞性未识别条件会阻止应用', () => {
  const r = parser.parse('在△ABC中，AB=5，圆O与AB相切。');
  const a = GeoNLActions.toActions(r);
  const v = GeoNLActions.validate(r, a.actions, emptyDoc(), {});
  assert(!v.ok && v.errors.some((e) => e.error.includes('相切') || e.error.includes('切')), JSON.stringify(v));
});

test('同类关系多次匹配：后续条件不再丢失', () => {
  const r = parser.parse('三角形ABC，三角形DEF，D是AB的中点，G是AC的中点，连接DG，连接EF，AB=CD，CD=EF');
  assert(!r.hasError && !r.hasBlocker, JSON.stringify(r.unresolved));
  const commands = r.commands || [];
  for (const cmd of ['三角形ABC', '三角形DEF', '中点DAB', '中点GAC', '线段DG', '线段EF', 'AB=CD', 'CD=EF']) {
    assert(commands.includes(cmd), '缺少 ' + cmd + '：' + JSON.stringify(commands));
  }
});

test('同类关系多次匹配：两个圆都要保留', () => {
  const r = parser.parse('圆O半径为3，圆P半径为4');
  assert((r.commands || []).join(',') === '圆O3,圆P4', JSON.stringify(r.commands));
});

test('中位线多条件：四条构造齐全且顺序正确', () => {
  const r = parser.parse('三角形ABC中，D是AB的中点，E是AC的中点，连接DE');
  assert((r.commands || []).join(',') === '三角形ABC,中点DAB,中点EAC,线段DE', JSON.stringify(r.commands));
  assert(!r.hasBlocker, JSON.stringify(r.unresolved));
  const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
  assert(converted.errors.length === 0, JSON.stringify(converted.errors));
  assert(converted.actions.map((a) => a.type).join(',') ===
    'createPolygon,createMidpoint,createMidpoint,createSegment',
    JSON.stringify(converted.actions.map((a) => a.type)));
  const v = GeoNLActions.validate(r, converted.actions, emptyDoc(), {});
  assert(v.ok, JSON.stringify(v.errors));
});

test('部分识别：含关系却未生成构造的分句会阻塞', () => {
  const r = parser.parse('三角形ABC，D是AB的中点，EF⊥AB');
  assert(r.hasBlocker, JSON.stringify(r.unresolved));
  assert(r.unresolved.some((x) => x.blocking && /垂直/.test(x.reason)), JSON.stringify(r.unresolved));
  const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
  const v = GeoNLActions.validate(r, converted.actions, emptyDoc(), {});
  assert(!v.ok, JSON.stringify(v));
});

test('部分识别：题干引导语只提示不阻塞', () => {
  const r = parser.parse('如图，在△ABC中，AB=AC，D是BC的中点');
  assert(!r.hasError && !r.hasBlocker, JSON.stringify(r.unresolved));
  assert(r.unresolved.some((x) => !x.blocking && /引导语/.test(x.reason)), JSON.stringify(r.unresolved));
});

test('弦缺少垂径时明确报错，未降级为定长线段', () => {
  const r = parser.parse('圆O的半径为3，AB是圆O的弦，AB=2√5');
  assert(r.hasError, JSON.stringify(r));
  assert(/弦/.test(r.error) && /垂径/.test(r.error), r.error);
  assert(!(r.commands || []).length, JSON.stringify(r.commands));
  const converted = GeoNLActions.toActions(r);
  assert(!converted.actions.length, JSON.stringify(converted.actions));
});

test('未定义点不会被自动补出', () => {
  const r = parser.parse('连接DE');
  assert((r.commands || []).join(',') === '线段DE', JSON.stringify(r.commands));
  const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
  const v = GeoNLActions.validate(r, converted.actions, emptyDoc(), {});
  assert(!v.ok, JSON.stringify(v));
  assert(v.errors.some((e) => /没有被任何构造定义/.test(e.error)), JSON.stringify(v.errors));
});

test('原有单条件输入仍然通过校验', () => {
  const r = parser.parse('作三角形ABC，D是AB中点，连接CD');
  const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
  assert(converted.actions.map((a) => a.type).join(',') ===
    'createPolygon,createMidpoint,createSegment', JSON.stringify(converted.actions));
  const v = GeoNLActions.validate(r, converted.actions, emptyDoc(), {});
  assert(v.ok, JSON.stringify(v.errors));
});

test('换行分隔的条件不会被吞并', () => {
  const r = parser.parse('三角形ABC\nAB=5');
  assert((r.commands || []).join(',') === '三角形ABC,AB=5', JSON.stringify(r.commands));
  assert(!r.hasBlocker, JSON.stringify(r.unresolved));

  const multi = parser.parse('三角形ABC中\nD是AB的中点\nE是AC的中点\n连接DE');
  assert((multi.commands || []).join(',') === '三角形ABC,中点DAB,中点EAC,线段DE',
    JSON.stringify(multi.commands));
});

test('教材规范表述：点在线段/直线上', () => {
  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 4, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 3 },
    { name: 'D', type: 'fixed', x: 4, y: 3 }
  ]);
  const r = parser.parse('点P在线段AB上，点Q在直线CD上');
  assert((r.commands || []).join(',') === '动点P在线段AB上,动点Q在直线CD上', JSON.stringify(r.commands));
  const converted = GeoNLActions.toActions(r, { doc });
  const v = GeoNLActions.validate(r, converted.actions, doc, {});
  assert(v.ok, JSON.stringify(v.errors));

  const dyn = parser.parse('点P是线段AB上一动点');
  assert((dyn.commands || []).join(',') === '动点P在线段AB上', JSON.stringify(dyn.commands));
});

test('“半径是3”与中文垂足、交点', () => {
  assert((parser.parse('圆O的半径是3').commands || []).join(',') === '圆O3');
  assert((parser.parse('以O为圆心，半径是3作圆').commands || []).join(',') === '圆O3');

  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 4, y: 0 },
    { name: 'C', type: 'fixed', x: 0, y: 3 },
    { name: 'D', type: 'fixed', x: 4, y: 3 }
  ]);
  const foot = parser.parse('垂足E A B C');
  assert((foot.commands || []).includes('垂足EABC'), JSON.stringify(foot.commands));
  const inter = parser.parse('AB与CD交于点P');
  assert((inter.commands || []).includes('交点PABCD'), JSON.stringify(inter.commands));
  const iv = GeoNLActions.validate(inter, GeoNLActions.toActions(inter, { doc }).actions, doc, {});
  assert(iv.ok, JSON.stringify(iv.errors));
});

test('同一线段重复定长按冲突处理，不静默覆盖', () => {
  const doc = docWithPoints([
    { name: 'A', type: 'fixed', x: 0, y: 0 },
    { name: 'B', type: 'fixed', x: 3, y: 0 }
  ]);
  const r = parser.parse('AB=5，AB=7');
  const converted = GeoNLActions.toActions(r, { doc });
  const v = GeoNLActions.validate(r, converted.actions, doc, {});
  assert(!v.ok, JSON.stringify(v));
  assert(v.errors.some((e) => /冲突/.test(e.error) && /AB/.test(e.error)), JSON.stringify(v.errors));

  const same = parser.parse('AB=5，AB=5');
  const sameActions = GeoNLActions.toActions(same, { doc });
  const sv = GeoNLActions.validate(same, sameActions.actions, doc, {});
  assert(sv.ok, JSON.stringify(sv.errors));
  assert(sameActions.actions.length === 1, JSON.stringify(sameActions.actions));
});

test('预览描述覆盖全部可编译命令', () => {
  const commands = [
    '三角形ABC', '等腰三角形ABC', '直角三角形ABC', '等腰直角三角形ABC', '等边三角形ABC',
    '长方形ABCD', '正方形ABCD', '平行四边形ABCD', '菱形ABCD', '梯形ABCD', '等腰梯形ABCD', '直角梯形ABCD',
    '圆O3', '中点DAB', '垂足EABC', '交点PABCD', '线段AB', '直线AB', '射线AB',
    '动点P在线段AB上', '动点P在直线AB上', '动点P在射线AB上', '动点P在圆O上',
    'AB=CD', 'AB=5', '已知角∠ABC=60°', '弧AB=弧CD'
  ];
  for (const cmd of commands) {
    const d = GeoNL.describeCommand(cmd);
    assert(d && d.objects.length + d.conditions.length > 0, cmd + ' 没有生成预览描述');
  }
});

test('预览与执行一致：命令数、Action 数、条件条目对齐', () => {
  const samples = [
    '三角形ABC，D是AB的中点，E是AC的中点，连接DE',
    '如图，在△ABC中，AB=AC，D是BC的中点，连接AD',
    '正方形ABCD，连接AC',
    '在△ABC中，AB=5，∠B=60°'
  ];
  for (const text of samples) {
    const r = parser.parse(text);
    assert(!r.hasError, text + '：' + r.error);
    const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(converted.actions.length === r.commands.length,
      text + '：Action 数与命令数不一致 ' + JSON.stringify({ commands: r.commands, actions: converted.actions.length }));
    for (const cmd of r.commands) {
      const d = GeoNL.describeCommand(cmd);
      assert(d.objects.length + d.conditions.length > 0, text + ' → ' + cmd + ' 缺少预览描述');
    }
    const conditionCommands = r.commands.filter((cmd) => /=|中点|垂足|交点/.test(cmd)).length;
    const described = (r.recognized && r.recognized.conditions ? r.recognized.conditions.length : 0);
    assert(described >= conditionCommands,
      text + '：预览条件少于执行条件 ' + JSON.stringify({ described, conditionCommands }));
  }
});

test('角度表达式不会泄漏为长度条件', () => {
  const cases = [
    { text: '∠ABC=60°', lengths: [] },
    { text: '三角形ABC，∠B=60°', lengths: [] },
    { text: '在Rt△ABC中，∠C=90°，AB=4，AC=3。', lengths: ['AB=4', 'AC=3'] },
    { text: '三角形ABC，AB=5，∠B=60°，BC=4', lengths: ['AB=5', 'BC=4'] },
    { text: '三角形ABC，∠ABC＝60°', lengths: [] },
    { text: '三角形ABC，∠ A B C = 60 °', lengths: [] }
  ];
  for (const item of cases) {
    const r = parser.parse(item.text);
    const lengths = (r.commands || [])
      .filter((cmd) => /^[A-Z]{2}=[0-9√π./+\-]+$/.test(cmd))
      .sort();
    assert(JSON.stringify(lengths) === JSON.stringify(item.lengths.slice().sort()),
      item.text + ' 的长度命令不符：' + JSON.stringify({ got: lengths, want: item.lengths }));
    if (/∠/.test(item.text)) {
      assert((r.commands || []).some((cmd) => cmd.startsWith('已知角')),
        item.text + ' 丢失了已知角识别：' + JSON.stringify(r.commands));
    }
  }
});

test('内置直角示例：角度只产生已知角，不产生 CB=90', () => {
  const r = parser.parse('在Rt△ABC中，∠C=90°，AB=4，AC=3。');
  assert(!r.hasError && !r.hasBlocker, JSON.stringify({ err: r.error, un: r.unresolved }));
  assert(!(r.commands || []).includes('CB=90'), JSON.stringify(r.commands));
  const converted = GeoNLActions.toActions(r);
  assert(converted.actions.map((a) => a.type).join(',') ===
    'createPolygon,setGivenAngle,setDistance,setDistance',
    JSON.stringify(converted.actions.map((a) => a.type)));
  assert(converted.actions.every((a) => a.type !== 'setDistance' || (a.value !== 90 && a.value !== 60)),
    '角度值被当成定长：' + JSON.stringify(converted.actions));
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
