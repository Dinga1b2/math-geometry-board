/* 示例模块测试：示例数据完整性、搜索与命令可编译 */
const path = require('path');
const GeoCore = require(path.resolve(__dirname, '../js/core/geo-core.js'));
const GeoDSL = require(path.resolve(__dirname, '../js/core/dsl.js'));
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

test('全部示例都有名称、命令与分类元数据', () => {
  const categoryIds = new Set(GeoPresets.PRESET_CATEGORIES.map((c) => c.id));
  for (const [key, preset] of Object.entries(GeoPresets.PRESETS)) {
    assert(preset.name && typeof preset.name === 'string', key + ' 缺少名称');
    assert(Array.isArray(preset.commands) && preset.commands.length > 0, key + ' 缺少命令');
    const meta = GeoPresets.PRESET_META[key];
    assert(meta && categoryIds.has(meta.category), key + ' 分类不合法');
    assert(meta.desc && meta.keywords, key + ' 缺少搜索描述');
  }
  assert(Object.keys(GeoPresets.PRESETS).length === Object.keys(GeoPresets.PRESET_META).length,
    '示例与元数据数量不一致');
});

test('示例搜索匹配名称、描述与命令', () => {
  const median = GeoPresets.PRESETS.median;
  const meta = GeoPresets.PRESET_META.median;
  assert(GeoPresets.presetMatches(median, meta, ''), '空查询应全部匹配');
  assert(GeoPresets.presetMatches(median, meta, '中线'), '应命中关键词');
  assert(GeoPresets.presetMatches(median, meta, '中点'), '应命中描述');
  assert(!GeoPresets.presetMatches(median, meta, '切线'), '不应误命中');
});

test('findPreset 只返回已存在的示例', () => {
  assert(GeoPresets.findPreset('median') === GeoPresets.PRESETS.median, '未找到 median');
  assert(GeoPresets.findPreset('missing') === null, '缺失示例应返回 null');
});

test('全部示例命令可编译为显式 Action', () => {
  for (const [key, preset] of Object.entries(GeoPresets.PRESETS)) {
    const compiled = GeoDSL.compileCommands(preset.commands, emptyDoc());
    assert(compiled.errors.length === 0, key + '：' + JSON.stringify(compiled.errors));
    assert(compiled.actions.length === preset.commands.length,
      key + ' 命令数与 Action 数不一致');
    assert(compiled.actions.every((a) => a.type !== 'legacy'), key + ' 仍产出 legacy');
  }
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
