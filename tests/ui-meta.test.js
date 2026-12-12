/* 界面元数据模块测试：颜色、点类型与图形名称完整性 */
const path = require('path');
const GeoUiMeta = require(path.resolve(__dirname, '../js/app/ui-meta.js'));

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

test('颜色表完整且十六进制合法', () => {
  assert(GeoUiMeta.DEFAULT_COLOR === '#111111', GeoUiMeta.DEFAULT_COLOR);
  assert(GeoUiMeta.COLORS.length === 10, String(GeoUiMeta.COLORS.length));
  for (const color of GeoUiMeta.COLORS) {
    assert(color.name && /^#[0-9a-f]{6}$/i.test(color.hex), JSON.stringify(color));
  }
  for (const key of Object.keys(GeoUiMeta.COLOR_KEY_HEX)) {
    assert(/^#[0-9a-f]{6}$/i.test(GeoUiMeta.COLOR_KEY_HEX[key]), key);
  }
});

test('点类型与特殊图形名称完整', () => {
  const pointTypes = ['fixed', 'free', 'onSeg', 'onLine', 'onRay', 'onCircle',
    'mid', 'inter', 'foot', 'bisectorPt', 'dist', 'anglePt', 'equalSegPt',
    'equalArcPt', 'thales', 'isoPt', 'isoRightC', 'equiPt', 'rectD', 'squareD'];
  for (const type of pointTypes) {
    assert(GeoUiMeta.POINT_TYPE[type], '缺少点类型 ' + type);
  }
  const shapes = ['rightTriangle', 'isoscelesTriangle', 'isoscelesRightTriangle',
    'equilateralTriangle', 'rectangle', 'square', 'parallelogram', 'rhombus',
    'trapezoid', 'rightTrapezoid', 'isoscelesTrapezoid'];
  for (const shape of shapes) {
    assert(GeoUiMeta.SPECIAL_SHAPES[shape], '缺少特殊图形 ' + shape);
  }
  for (const type of ['segment', 'line', 'ray', 'circle']) {
    assert(GeoUiMeta.SHAPE_TYPE[type], '缺少图形类型 ' + type);
  }
});

test('画布工具与自动放点配置可用', () => {
  assert(GeoUiMeta.CANVAS_TOOL_REGISTRY.length === 4, String(GeoUiMeta.CANVAS_TOOL_REGISTRY.length));
  assert(GeoUiMeta.AUTO_SLOTS.length >= 8, String(GeoUiMeta.AUTO_SLOTS.length));
  for (const slot of GeoUiMeta.AUTO_SLOTS) {
    assert(Array.isArray(slot) && slot.length === 2 &&
      Number.isFinite(slot[0]) && Number.isFinite(slot[1]), JSON.stringify(slot));
  }
  assert(GeoUiMeta.SPECIAL_ANGLES.includes(90), '缺少 90° 吸附角');
});

console.log('\n' + (failures.length ? `${failures.length} FAILURE(S)` : 'ALL PASS') + `  (${passed} passed)`);
if (failures.length) {
  failures.forEach((f) => console.error(f.name + '\n' + (f.err && f.err.stack ? f.err.stack : f.err)));
  process.exit(1);
}
