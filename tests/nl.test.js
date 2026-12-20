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

test('同分句内未消费的几何关系进入未识别并阻止应用（与分句写法一致）', () => {
  const pairs = [
    ['作三角形ABC的中线CD。', '作三角形ABC，中线CD。'],
    ['作三角形ABC的角平分线AD。', '作三角形ABC，角平分线AD。'],
    ['作三角形ABC的垂直平分线', '作三角形ABC，垂直平分线'],
    ['作三角形ABC的高CD。', '作三角形ABC，高CD。']
  ];
  for (const [one, two] of pairs) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应因未识别关系阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  const mid = parser.parse('作三角形ABC的中线CD。');
  assert(mid.commands.includes('三角形ABC'), '已识别的三角形仍应保留在命令中');
  assert(mid.unresolved.some((x) => x.blocking && x.text === '中线CD'), JSON.stringify(mid.unresolved));

  // 合法输入不受影响
  for (const ok of ['在△ABC中，AB=5，∠B=60°。', '如图，在△ABC中，AB=AC，D为BC边的中点，连接AD。', '三角形ABC，D是AB的中点，E是AC的中点，连接DE']) {
    const r = parser.parse(ok);
    assert(!r.hasBlocker, `${ok} 不应被阻止：${JSON.stringify(r.unresolved)}`);
  }
});

test('高：AD是BC边上的高不再被误识别为动点，裸高也阻止应用', () => {
  const alt = parser.parse('在△ABC中，AB=AC，AD是BC边上的高。');
  assert(!(alt.commands || []).some((c) => /动点/.test(c)), JSON.stringify(alt.commands));
  assert(alt.hasBlocker, JSON.stringify(alt.unresolved));
  assert(alt.unresolved.some((x) => x.blocking && /AD是BC边上的高/.test(x.text)), JSON.stringify(alt.unresolved));
  const altConv = GeoNLActions.toActions(alt, { doc: emptyDoc() });
  assert(!GeoNLActions.validate(alt, altConv.actions, emptyDoc(), {}).ok, '边上的高不应通过校验');

  for (const [one, two] of [
    ['作三角形ABC的高。', '作三角形ABC，高。'],
    ['作三角形ABC的高AD。', '作三角形ABC，高AD。']
  ]) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  const bare = parser.parse('作三角形ABC，高。');
  assert(bare.unresolved.some((x) => x.blocking && x.text === '高'), JSON.stringify(bare.unresolved));
  const edge = parser.parse('作三角形ABC的边AB上的高。');
  assert(edge.hasBlocker, JSON.stringify(edge.unresolved));

  // 合法写法不受影响：边上动点、边上中点
  for (const ok of ['点P是线段AB上一动点', '点P是AB边上一点']) {
    const r = parser.parse(ok);
    assert((r.commands || []).join(',') === '动点P在线段AB上' && !r.hasBlocker,
      `${ok} 解析异常：${JSON.stringify([r.commands, r.unresolved])}`);
  }
  const midEdge = parser.parse('在△ABC中，D是AB边上的中点。');
  assert((midEdge.commands || []).join(',') === '三角形ABC,中点DAB', JSON.stringify(midEdge.commands));
  assert(!midEdge.hasBlocker, JSON.stringify(midEdge.unresolved));
  const midConv = GeoNLActions.toActions(midEdge, { doc: emptyDoc() });
  assert(GeoNLActions.validate(midEdge, midConv.actions, emptyDoc(), {}).ok, '边上的中点应正常校验通过');
});

test('角度与定长同分句：角度值不再吞掉后面的 AB=5', () => {
  const r = parser.parse('作三角形ABC，∠ABC=60°AB=5');
  assert(!r.hasError && !r.hasBlocker, JSON.stringify({ err: r.error, un: r.unresolved }));
  assert(r.commands.includes('AB=5'), JSON.stringify(r.commands));
  assert(r.commands.includes('已知角∠ABC=60°'), JSON.stringify(r.commands));
  assert(!r.commands.includes('CB=90'), JSON.stringify(r.commands));
  const converted = GeoNLActions.toActions(r, { doc: emptyDoc() });
  const dist = converted.actions.filter((a) => a.type === 'setDistance');
  assert(dist.length === 1 && dist[0].value === 5, JSON.stringify(converted.actions));
  const angles = converted.actions.filter((a) => a.type === 'setGivenAngle');
  assert(angles.length === 1 && angles[0].value === 60, JSON.stringify(converted.actions));
  assert(GeoNLActions.validate(r, converted.actions, emptyDoc(), {}).ok, '角度与定长同句应校验通过');

  // 角度后紧跟垂直关系不能被一并吞掉
  const rel = parser.parse('作三角形ABC，∠ABC=60°AB⊥CD');
  assert(rel.hasBlocker && rel.unresolved.some((x) => x.blocking && /垂直/.test(x.reason)), JSON.stringify(rel.unresolved));
});

test('残余关系词表与整句检测一致：中位线/延长线/外接圆/中点/交于', () => {
  const pairs = [
    ['作三角形ABC的中位线DE。', '作三角形ABC，中位线DE。'],
    ['作三角形ABC的延长线AD。', '作三角形ABC，延长线AD。'],
    ['作三角形ABC的外接圆。', '作三角形ABC，外接圆。'],
    ['作三角形ABC，点D在线段AB上，连接CD交AB于E', '作三角形ABC，点D在线段AB上，连接CD，交AB于E']
  ];
  for (const [one, two] of pairs) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  for (const one of ['作三角形ABC的AB中点。', '作三角形ABC，AB中点。']) {
    const r = parser.parse(one);
    assert(r.hasBlocker && r.unresolved.some((x) => x.blocking && /中点/.test(x.text)),
      `${one} 应阻止应用：${JSON.stringify(r.unresolved)}`);
    assert(r.commands.includes('三角形ABC'), `${one} 应保留已识别的三角形`);
  }
  const inter = parser.parse('作三角形ABC，点D在线段AB上，连接CD交AB于E');
  assert(!(inter.commands || []).some((c) => c.startsWith('交点')), JSON.stringify(inter.commands));
  const conv = GeoNLActions.toActions(inter, { doc: emptyDoc() });
  assert(!GeoNLActions.validate(inter, conv.actions, emptyDoc(), {}).ok, '未识别的交于关系不应通过校验');
});

test('非阻塞的不支持模式（面积/周长）不得吞掉残余阻塞关系', () => {
  for (const text of ['作三角形ABC的中线CD并求面积', '作三角形ABC的中线CD并求周长']) {
    const r = parser.parse(text);
    assert(!r.hasError, `${text} 不应报解析错误：${JSON.stringify(r.error)}`);
    assert(r.hasBlocker === true, `${text} 应阻止应用：${JSON.stringify(r.unresolved)}`);
    assert(r.unresolved.some((x) => x.blocking && /中线CD/.test(x.text)), JSON.stringify(r.unresolved));
    const conv = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(!GeoNLActions.validate(r, conv.actions, emptyDoc(), {}).ok, `${text} 校验不应通过`);
  }
  // 仅面积/周长（无残余关系）仍保持“警告但允许构造”
  const area = parser.parse('在△ABC中，AB=5，求阴影面积。');
  assert(!area.hasBlocker, JSON.stringify(area.unresolved));
  assert(area.unresolved.some((x) => !x.blocking && /面积/.test(x.reason)), JSON.stringify(area.unresolved));
  const areaConv = GeoNLActions.toActions(area, { doc: emptyDoc() });
  assert(GeoNLActions.validate(area, areaConv.actions, emptyDoc(), {}).ok, '仅面积提示不应阻止校验');
});

test('圆半径只取数值表达式：同分句后续关系/条件不被吞掉', () => {
  const okCases = [
    ['圆O的半径为3', '圆O3'],
    ['圆O的半径是3/2', '圆O3/2'],
    ['圆O的半径为2√3', '圆O2√3'],
    ['圆O的半径为π/2', '圆Oπ/2'],
    ['圆O的半径为2+√3', '圆O2+√3'],
    ['圆O半径为3，圆P半径为4', '圆O3,圆P4'],
    ['以O为圆心，半径是3作圆', '圆O3']
  ];
  for (const [text, cmds] of okCases) {
    const r = parser.parse(text);
    assert((r.commands || []).join(',') === cmds, `${text} 命令异常：${JSON.stringify(r.commands)}`);
    assert(!r.hasError && !r.hasBlocker, `${text} 不应报错或被阻止：${JSON.stringify([r.error, r.unresolved])}`);
  }

  // 同分句后续关系与逗号分句写法结论一致
  for (const [one, two] of [
    ['圆O的半径是3AB⊥CD', '圆O的半径是3，AB⊥CD'],
    ['圆O的半径是3中线CD', '圆O的半径是3，中线CD']
  ]) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  const circle = parser.parse('圆O的半径是3AB⊥CD');
  assert(circle.commands.join(',') === '圆O3', JSON.stringify(circle.commands));
  assert(circle.unresolved.some((x) => x.blocking && x.text === 'AB垂直CD'), JSON.stringify(circle.unresolved));

  // 后续定长条件也能继续被识别
  const withLen = parser.parse('圆O的半径是3AB=5');
  assert(withLen.commands.join(',') === '圆O3,AB=5', JSON.stringify(withLen.commands));
  assert(!withLen.hasBlocker, JSON.stringify(withLen.unresolved));
});

test('同一分句多个残余关系逐个报告（与逗号分句写法一致）', () => {
  const pairs = [
    ['作三角形ABC的中线CD并作高BE。', '作三角形ABC，中线CD，高BE。'],
    ['作三角形ABC的高AD和中线BE。', '作三角形ABC，高AD，中线BE。'],
    ['作三角形ABC的中线CD高BE。', '作三角形ABC，中线CD，高BE。']
  ];
  for (const [one, two] of pairs) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  const three = parser.parse('作三角形ABC的中线CD并作高BE并作角平分线AF');
  const texts = three.unresolved.filter((x) => x.blocking).map((x) => x.text);
  assert(JSON.stringify(texts) === JSON.stringify(['中线CD', '高BE', '角平分线AF']), JSON.stringify(texts));

  // 相同残余不重复报告；已消费的后续构造不混入未识别文本
  const dup = parser.parse('作三角形ABC的中线CD并中线CD');
  assert(dup.unresolved.filter((x) => x.blocking).length === 1, JSON.stringify(dup.unresolved));
  const mixed = parser.parse('作三角形ABC的高AD连接BC');
  assert(mixed.commands.join(',') === '三角形ABC,线段BC', JSON.stringify(mixed.commands));
  assert(mixed.unresolved.length === 1 && mixed.unresolved[0].blocking && mixed.unresolved[0].text === '高AD',
    JSON.stringify(mixed.unresolved));
});

test('stripConclusions 不残留悬垂连词，提示文本准确', () => {
  for (const text of [
    '作三角形ABC的中线CD并求证BD=CD',
    '作三角形ABC，中线CD并求证BD=CD',
    '作三角形ABC的中线CD并证明BE=CE',
    '作三角形ABC的中线CD并且求证BD=CD'
  ]) {
    const r = parser.parse(text);
    assert(r.hasBlocker, `${text} 应阻止应用：${JSON.stringify(r.unresolved)}`);
    const hit = r.unresolved.find((x) => x.blocking);
    assert(hit && hit.text === '中线CD', `${text} 提示文本不应残留连词：${JSON.stringify(r.unresolved)}`);
  }
  // “总和”等词尾的“和”不能被误删
  const sum = parser.parse('作三角形ABC，求面积总和');
  assert(!sum.hasBlocker, JSON.stringify(sum.unresolved));
  assert(sum.unresolved.some((x) => /求面积总和/.test(x.text)), JSON.stringify(sum.unresolved));
});

test('半径单位与歧义表达式必须阻止并给出明确提示', () => {
  const unit = parser.parse('圆O的半径是3cm');
  assert(unit.hasBlocker && unit.hasError, JSON.stringify({ block: unit.hasBlocker, err: unit.hasError }));
  assert(!(unit.commands || []).includes('圆O3'), '不支持的单位不能只提取数字 3：' + JSON.stringify(unit.commands));
  const uIssue = (unit.unresolved || []).find((x) => x.blocking);
  assert(uIssue && /单位/.test(uIssue.reason) && /CM/.test(uIssue.reason) && uIssue.text === '3CM',
    JSON.stringify(unit.unresolved));

  const cnUnit = parser.parse('作三角形ABC，圆O的半径是3厘米');
  assert(cnUnit.hasBlocker && !cnUnit.hasError, JSON.stringify([cnUnit.hasError, cnUnit.unresolved]));
  assert((cnUnit.commands || []).join(',') === '三角形ABC', JSON.stringify(cnUnit.commands));
  assert(cnUnit.unresolved.some((x) => x.blocking && /单位/.test(x.reason) && /厘米/.test(x.reason) && x.text === '3厘米'),
    JSON.stringify(cnUnit.unresolved));

  const amb = parser.parse('圆O的半径是2AB');
  assert(amb.hasBlocker, JSON.stringify(amb.unresolved));
  assert(!(amb.commands || []).includes('圆O2'), '歧义半径不能只提取数字 2：' + JSON.stringify(amb.commands));
  const aIssue = (amb.unresolved || []).find((x) => x.blocking);
  assert(aIssue && /半径表达式/.test(aIssue.reason) && /2AB/.test(aIssue.reason) && aIssue.text === '2AB',
    JSON.stringify(amb.unresolved));

  const amb2 = parser.parse('作三角形ABC，圆O的半径是2AB');
  assert(amb2.hasBlocker && !amb2.hasError && (amb2.commands || []).join(',') === '三角形ABC',
    JSON.stringify([amb2.hasError, amb2.commands, amb2.unresolved]));

  // parse → toActions → validate：阻止性结论必须在应用前检查中生效
  for (const text of ['圆O的半径是3cm', '圆O的半径是2AB', '作三角形ABC，圆O的半径是3cm']) {
    const r = parser.parse(text);
    const conv = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(!GeoNLActions.validate(r, conv.actions, emptyDoc(), {}).ok, `${text} 校验不应通过`);
  }

  // 合法半径写法与长度单位不受影响
  for (const [text, cmd] of [['圆O的半径是3', '圆O3'], ['圆O的半径是3/2', '圆O3/2'], ['圆O的半径为2√3', '圆O2√3']]) {
    const r = parser.parse(text);
    assert((r.commands || []).join(',') === cmd && !r.hasBlocker, `${text} 回归：${JSON.stringify([r.commands, r.unresolved])}`);
  }
  for (const text of ['作三角形ABC，AB=5cm', '作三角形ABC，AB=5厘米']) {
    const r = parser.parse(text);
    assert((r.commands || []).join(',') === '三角形ABC,AB=5' && !r.hasBlocker,
      `${text} 应正常识别为 AB=5：${JSON.stringify([r.commands, r.unresolved])}`);
    const conv = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(GeoNLActions.validate(r, conv.actions, emptyDoc(), {}).ok, `${text} 应通过校验`);
  }
});

test('关系词之外的残余字母/数字阻止应用，且与逗号分句写法一致', () => {
  for (const [one, two] of [
    ['作三角形ABC的EF', '作三角形ABC，EF'],
    ['作三角形ABC的3', '作三角形ABC，3'],
    ['作三角形ABC的AB', '作三角形ABC，AB']
  ]) {
    const a = parser.parse(one);
    const b = parser.parse(two);
    assert(JSON.stringify(a.commands) === JSON.stringify(b.commands),
      `${one} 与 ${two} 命令不一致：${JSON.stringify([a.commands, b.commands])}`);
    assert(JSON.stringify(a.unresolved) === JSON.stringify(b.unresolved),
      `${one} 与 ${two} 未识别不一致：${JSON.stringify([a.unresolved, b.unresolved])}`);
    assert(a.hasBlocker === true, `${one} 应阻止应用：${JSON.stringify(a.unresolved)}`);
  }
  const ef = parser.parse('作三角形ABC的EF');
  assert(ef.unresolved[0].text === 'EF' && /未被识别为可执行的几何条件/.test(ef.unresolved[0].reason),
    JSON.stringify(ef.unresolved));
  const convEf = GeoNLActions.toActions(ef, { doc: emptyDoc() });
  assert(convEf.actions.length === 1, JSON.stringify(convEf.actions));
  assert(!GeoNLActions.validate(ef, convEf.actions, emptyDoc(), {}).ok, '残余字母不应通过校验');

  // 反例：合法运动描述不能被残余字母检测误报
  const motionCases = [
    '作三角形ABC，动点P从点A出发沿BC以1cm/s运动',
    '作三角形ABC，动点P从点A出发沿BC向C运动',
    '作三角形ABC，动点P从点A出发沿BC以1cm/s的速度运动',
    '作三角形ABC，动点P从点A出发沿BC运动到点C',
    '作三角形ABC，动点P从点A出发沿BC以每秒2厘米运动'
  ];
  for (const text of motionCases) {
    const r = parser.parse(text);
    assert(!r.hasBlocker && !r.hasError, `${text} 不应被误报：${JSON.stringify([r.error, r.unresolved])}`);
    assert((r.commands || []).join(',') === '三角形ABC,动点P在线段BC上',
      `${text} 命令异常：${JSON.stringify(r.commands)}`);
    const conv = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(GeoNLActions.validate(r, conv.actions, emptyDoc(), {}).ok, `${text} 应通过校验：${JSON.stringify(conv.errors)}`);
  }
});

test('角度语义统一：已知断言、构造约束与显示角分别编译', () => {
  const assertR = parser.parse('已知∠ABC=60°');
  assert(JSON.stringify(assertR.commands) === JSON.stringify(['已知∠ABC=60°']), JSON.stringify(assertR.commands));
  assert(!assertR.hasError && !assertR.hasBlocker, JSON.stringify([assertR.error, assertR.unresolved]));
  assert(assertR.recognized.conditions.some((c) => /仅校验/.test(c.label)), JSON.stringify(assertR.recognized.conditions));
  const assertActs = GeoNLActions.toActions(assertR, { doc: emptyDoc() });
  assert(assertActs.errors.length === 0 && assertActs.actions.length === 1 &&
    assertActs.actions[0].type === 'assertAngle' && assertActs.actions[0].value === 60 &&
    !assertActs.actions[0].autoPoints, JSON.stringify(assertActs.actions));

  const construction = parser.parse('构造∠ABC=60°');
  assert(JSON.stringify(construction.commands) === JSON.stringify(['构造∠ABC=60°']), JSON.stringify(construction.commands));
  assert(!construction.hasError && !construction.hasBlocker, JSON.stringify([construction.error, construction.unresolved]));
  const consActs = GeoNLActions.toActions(construction, { doc: emptyDoc() });
  assert(consActs.errors.length === 0 && consActs.actions.length === 1 &&
    consActs.actions[0].type === 'setAngle' && consActs.actions[0].value === 60 &&
    consActs.actions[0].noAutoPoints === true, JSON.stringify(consActs.actions));
  for (const syn of ['作∠ABC=60°', '画∠ABC=60°']) {
    const r = parser.parse(syn);
    assert(JSON.stringify(r.commands) === JSON.stringify(['构造∠ABC=60°']), `${syn}：${JSON.stringify(r.commands)}`);
    const acts = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(acts.actions.length === 1 && acts.actions[0].type === 'setAngle', `${syn}：${JSON.stringify(acts.actions)}`);
  }

  const display = parser.parse('显示∠ABC');
  assert(JSON.stringify(display.commands) === JSON.stringify(['显示角∠ABC']), JSON.stringify(display.commands));
  assert(display.recognized.conditions.some((c) => /不生成约束/.test(c.label)), JSON.stringify(display.recognized.conditions));
  const showActs = GeoNLActions.toActions(display, { doc: emptyDoc() });
  assert(showActs.actions.length === 1 && showActs.actions[0].type === 'showAngle', JSON.stringify(showActs.actions));
  for (const syn of ['显示角∠ABC', '显示角ABC', '标注∠ABC']) {
    const r = parser.parse(syn);
    assert(JSON.stringify(r.commands) === JSON.stringify(['显示角∠ABC']), `${syn}：${JSON.stringify(r.commands)}`);
  }

  // 既有默认语义保持：裸 ∠... 仍是已知角识别；已知角∠... 仍是宽松已知角
  for (const text of ['∠ABC=60°', '作三角形ABC，∠ABC=60°']) {
    const r = parser.parse(text);
    assert((r.commands || []).some((cmd) => cmd.startsWith('已知角')), `${text}：${JSON.stringify(r.commands)}`);
    const acts = GeoNLActions.toActions(r, { doc: emptyDoc() });
    assert(acts.actions.some((a) => a.type === 'setGivenAngle'), `${text}：${JSON.stringify(acts.actions)}`);
  }
  const legacy = parser.parse('已知角∠ABC=60°');
  assert(JSON.stringify(legacy.commands) === JSON.stringify(['已知角∠ABC=60°']), JSON.stringify(legacy.commands));
  const legacyActs = GeoNLActions.toActions(legacy, { doc: emptyDoc() });
  assert(legacyActs.actions[0].type === 'setGivenAngle', JSON.stringify(legacyActs.actions));
});

test('角度断言与构造约束：校验链覆盖顶点存在与缺失', () => {
  const doc60 = docWithPoints([
    { name: 'A', type: 'fixed', x: 1, y: 0, manual: false },
    { name: 'B', type: 'fixed', x: 0, y: 0, manual: false },
    { name: 'C', type: 'fixed', x: 0.5, y: Math.sqrt(3) / 2, manual: false }
  ]);
  const assertR = parser.parse('已知∠ABC=60°');
  const assertActs = GeoNLActions.toActions(assertR, { doc: doc60 });
  assert(GeoNLActions.validate(assertR, assertActs.actions, doc60, {}).ok, '已有 A/B/C 时断言应通过校验');

  const empty = emptyDoc();
  const missingActs = GeoNLActions.toActions(assertR, { doc: empty });
  const missing = GeoNLActions.validate(assertR, missingActs.actions, empty, {});
  assert(!missing.ok && missing.errors.some((e) => /点 A|不存在/.test(e.error)), JSON.stringify(missing.errors));

  const consR = parser.parse('构造∠ABC=60°');
  const consActs = GeoNLActions.toActions(consR, { doc: doc60 });
  assert(GeoNLActions.validate(consR, consActs.actions, doc60, {}).ok, '已有 A/B/C 时构造约束应通过校验');
  const consMissing = GeoNLActions.validate(consR, GeoNLActions.toActions(consR, { doc: empty }).actions, empty, {});
  assert(!consMissing.ok && consMissing.errors.some((e) => /点 A|不存在/.test(e.error)), JSON.stringify(consMissing.errors));

  const withTri = parser.parse('作三角形ABC，构造∠ABC=60°');
  const triActs = GeoNLActions.toActions(withTri, { doc: empty });
  assert(triActs.actions.map((a) => a.type).join(',') === 'createPolygon,setAngle', JSON.stringify(triActs.actions));
  const triV = GeoNLActions.validate(withTri, triActs.actions, empty, {});
  assert(triV.ok, JSON.stringify(triV.errors));
});

test('自由显示角不生成角度条件', () => {
  const withTri = parser.parse('作三角形ABC，显示∠ABC');
  assert(JSON.stringify(withTri.commands) === JSON.stringify(['三角形ABC', '显示角∠ABC']), JSON.stringify(withTri.commands));
  const acts = GeoNLActions.toActions(withTri, { doc: emptyDoc() });
  assert(acts.actions.map((a) => a.type).join(',') === 'createPolygon,showAngle', JSON.stringify(acts.actions));
  const v = GeoNLActions.validate(withTri, acts.actions, emptyDoc(), {});
  assert(v.ok, JSON.stringify(v.errors));
  assert(!withTri.commands.some((cmd) => /^已知(角)?∠|^构造∠/.test(cmd)), '显示角不得生成角度条件命令');
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
