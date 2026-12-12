/* 阶段 2：普通 DSL 不再降级 legacy；旧项目迁移单独入口 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoDSL = require(path.resolve(__dirname, '../js/core/dsl.js'));
const GeoNL = require(path.resolve(__dirname, '../js/nl/nl-parser.js'));
const GeoNLActions = require(path.resolve(__dirname, '../js/nl/nl-actions.js'));
const GeoActionSchema = require(path.resolve(__dirname, '../js/core/action-schema.js'));
const GeoPresets = require(path.resolve(__dirname, '../js/app/presets.js'));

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

function docWithPoint() {
  const state = {
    points: new Map([['A', { name: 'A', type: 'fixed', x: 0, y: 0 }]]),
    shapes: [],
    conditions: [],
    marks: { lengths: new Set(), angles: new Set(), lengthExact: new Set() },
    extraAngles: new Map(),
    settings: {},
    view: {},
    seq: 1,
    condSeq: 1
  };
  return GeoCore.toDocument(state);
}

function noLegacy(actions) {
  return actions.every((action) => action.type !== 'legacy');
}

test('未知英文命令返回明确错误', () => {
  const result = GeoDSL.parse('foobar A B', emptyDoc());
  assert(result.errors.length === 1, JSON.stringify(result.errors));
  assert(/未知命令/.test(result.errors[0].message), JSON.stringify(result.errors));
  assert(result.actions.length === 0 && noLegacy(result.actions), JSON.stringify(result.actions));
});

test('未知中文命令返回明确错误', () => {
  const result = GeoDSL.parse('随便写一条命令', emptyDoc());
  assert(result.errors.length === 1, JSON.stringify(result.errors));
  assert(/未知中文命令/.test(result.errors[0].message), JSON.stringify(result.errors));
  assert(result.actions.length === 0 && noLegacy(result.actions), JSON.stringify(result.actions));
});

test('非法等式不会被交给旧执行器', () => {
  const cases = ['AB=', 'AB=oops', 'AB=CD=EF', '∠ABC=', '弧AB=弧CD=EF'];
  for (const text of cases) {
    const result = GeoDSL.parse(text, emptyDoc());
    assert(result.errors.length >= 1, text + ' 未报错');
    assert(result.actions.length === 0 && noLegacy(result.actions), text + ' 产出了 Action');
  }
});

test('未知命令包含等号也返回错误', () => {
  const english = GeoDSL.parse('mystery=42', emptyDoc());
  assert(english.errors.length === 1 && /等式|未知命令/.test(english.errors[0].message),
    JSON.stringify(english.errors));
  const chinese = GeoDSL.parse('未知命令=5', emptyDoc());
  assert(chinese.errors.length === 1 && /未知中文命令|等式/.test(chinese.errors[0].message),
    JSON.stringify(chinese.errors));
  assert(noLegacy(english.actions) && noLegacy(chinese.actions));
});

test('部分正确部分错误的批次不会产出 legacy', () => {
  const result = GeoDSL.parse('点 A (0, 0)\n未知命令\n点 B (1, 0)', emptyDoc());
  assert(result.errors.length === 1, JSON.stringify(result.errors));
  assert(result.actions.length === 2 &&
    result.actions.every((action) => action.type === 'createPoint'),
  JSON.stringify(result.actions));
  assert(noLegacy(result.actions), JSON.stringify(result.actions));
});

test('自然语言无法编译时返回错误而不是 legacy', () => {
  const result = { kind: 'generic', commands: ['随便构造XYZ'], unresolved: [] };
  const converted = GeoNLActions.toActions(result, { doc: emptyDoc() });
  assert(converted.actions.length === 0, JSON.stringify(converted.actions));
  assert(converted.errors.length === 1 && /标准 Action/.test(converted.errors[0].error),
    JSON.stringify(converted.errors));
});

test('统一编译器不可用时给出明确错误', () => {
  const result = { kind: 'generic', commands: ['三角形ABC'], unresolved: [] };
  const converted = GeoNLActions.toActions(result, {
    doc: emptyDoc(),
    compileCommands: () => null
  });
  assert(converted.actions.length === 0, JSON.stringify(converted.actions));
  assert(converted.errors.length === 1 && /编译器不可用/.test(converted.errors[0].error),
    JSON.stringify(converted.errors));
});

test('旧项目命令迁移为标准 Action 并标记来源', () => {
  const migrated = GeoDSL.compileLegacyCommands([
    'Rt△ABC',
    '△DEF',
    '中点MAB',
    '垂径3,2√5',
    'triangle XYZ',
    'segment PQ'
  ], emptyDoc());
  assert(migrated.errors.length === 0, JSON.stringify(migrated.errors));
  assert(migrated.actions.length === 6, JSON.stringify(migrated.actions));
  assert(noLegacy(migrated.actions), JSON.stringify(migrated.actions));
  assert(migrated.actions.every((action) =>
    action.source === 'legacy' && action.compat === 'legacy-migration'),
  JSON.stringify(migrated.actions));
  const types = migrated.actions.map((action) => action.type);
  assert(types[0] === 'setShape' && types[1] === 'createPolygon' &&
    types[2] === 'createMidpoint' && types[3] === 'chordPerpendicular' &&
    types[4] === 'createPolygon' && types[5] === 'createSegment', JSON.stringify(types));
});

test('旧项目中的点位更新迁移为 movePoint', () => {
  const migrated = GeoDSL.compileLegacyCommands(['点A(2,3)'], docWithPoint());
  assert(migrated.errors.length === 0, JSON.stringify(migrated.errors));
  assert(migrated.actions.length === 1 && migrated.actions[0].type === 'movePoint',
    JSON.stringify(migrated.actions));
  assert(migrated.actions[0].patch.x === 2 && migrated.actions[0].patch.y === 3,
    JSON.stringify(migrated.actions[0]));
});

test('旧项目无法迁移的命令明确报错', () => {
  const migrated = GeoDSL.compileLegacyCommands(['完全无法迁移的句子', 'foo=bar'], emptyDoc());
  assert(migrated.actions.length === 0, JSON.stringify(migrated.actions));
  assert(migrated.errors.length === 2, JSON.stringify(migrated.errors));
  assert(migrated.errors.every((item) => /无法迁移/.test(item.error)), JSON.stringify(migrated.errors));
});

test('旧项目迁移结果可通过 Schema 批次预验证', () => {
  const migrated = GeoDSL.compileLegacyCommands([
    'Rt△ABC',
    '中点MAB',
    '线段MA',
    '垂径3,2√5'
  ], emptyDoc());
  assert(migrated.errors.length === 0, JSON.stringify(migrated.errors));
  const batch = GeoActionSchema.validateBatch(migrated.actions, {
    points: new Map(),
    shapes: []
  });
  assert(batch.ok, JSON.stringify(batch.errors));
});

test('全部内置示例可作为旧项目迁移', () => {
  for (const [key, preset] of Object.entries(GeoPresets.PRESETS)) {
    const migrated = GeoDSL.compileLegacyCommands(preset.commands, emptyDoc());
    assert(migrated.errors.length === 0, key + '：' + JSON.stringify(migrated.errors));
    assert(noLegacy(migrated.actions), key + ' 仍产出 legacy');
    assert(migrated.actions.every((action) => action.compat === 'legacy-migration'),
      key + ' 缺少迁移标记');
  }
});

test('任意普通输入都不会生成 legacy Action', () => {
  const inputs = [
    '', '   ', '???', '画一个圆', '画个三角形吧', 'construct ABC', 'foo bar', 'A B C D',
    'AB=5=6', '圆O', '△ABC 中点', '随便写一条', 'point', 'point A', 'mystery(1,2)', 'midpoint'
  ];
  for (const text of inputs) {
    const result = GeoDSL.parse(text, emptyDoc());
    assert(noLegacy(result.actions), text + ' 产出了 legacy：' + JSON.stringify(result.actions));
    if (text.trim() && result.actions.length === 0) {
      assert(result.errors.length >= 1, text + ' 既没有 Action 也没有错误');
    }
  }
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
