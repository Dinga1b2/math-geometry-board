/* NL2Geometry 内置示例数据：示例命令、分类、搜索元数据 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoPresets = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';

  const PRESETS = {
    median: {
      name: '三角形与中线',
      commands: [
        '点 A (-4, -2)',
        '点 B (4, -2)',
        '点 C (1, 3)',
        '三角形 ABC',
        '动点 P 在 AB 上',
        '线段 CP'
      ]
    },
    circle: {
      name: '圆上动点',
      commands: [
        '点 O (0, 0)',
        '圆 O 3',
        '点 A (-3, 0)',
        '动点 P 在圆 O 上',
        '线段 OA',
        '线段 OP',
        '线段 AP',
        '角 OAP'
      ]
    },
    deform: {
      name: '动形三角形',
      commands: [
        '点 A (-4, -2)',
        '点 B (4, -2)',
        '动点 C (1, 3)',
        '三角形 ABC',
        '中点 M AB',
        '线段 CM'
      ]
    },
    inter: {
      name: '中点与交点',
      commands: [
        '点 A (-4, -3)',
        '点 B (4, -3)',
        '点 C (0, 4)',
        '点 D (2, -5)',
        '三角形 ABC',
        '线段 CD',
        '中点 M AB',
        '交点 P AB CD'
      ]
    },
    constrained: {
      name: '条件三角形',
      commands: [
        '点 A (-4, -2)',
        '点 B (4, -2)',
        '点 C (0, 3)',
        '三角形 ABC',
        'AB=7',
        '∠BAC=50°'
      ]
    },
    rightTriangle: {
      name: '直角三角形',
      commands: [
        '直角三角形 ABC'
      ]
    },
    chord: {
      name: '弦与垂径',
      commands: [
        '垂径3,2√5'
      ]
    },
    inscribed306090: {
      name: '内接30-60-90',
      commands: [
        '点 A (1/2,1/2)',
        '点 B (3/2,1/2)',
        '点 C (1/2,3/2)',
        '三角形 ABC',
        '点 D (1,1/2)',
        '点 F (1/2,√3/2)',
        '点 E (3/2-√3/6,1/2+√3/6)',
        '线段 DE',
        '线段 EF',
        '线段 FD'
      ]
    },
    paraDiag: {
      name: '平行四边形对角线',
      commands: [
        '平行四边形 ABCD',
        '线段 AC',
        '线段 BD',
        '交点 O AC BD'
      ]
    },
    thalesCircle: {
      name: '直径与圆周角',
      commands: [
        '点 O (0, 0)',
        '圆 O 3',
        '点 A (-3, 0)',
        '点 B (3, 0)',
        '动点 C 在圆 O 上',
        '线段 AB',
        '线段 AC',
        '线段 BC',
        '角 ACB'
      ]
    },
    isoAltitude: {
      name: '等腰三线合一',
      commands: [
        '等腰三角形 ABC',
        '垂足 D A BC',
        '线段 AD'
      ]
    },
    rightMedian: {
      name: '斜边中线',
      commands: [
        '直角三角形 ABC',
        '中点 M AC',
        '线段 BM'
      ]
    }
  };

  const PRESET_CATEGORIES = [
    { id: 'all', label: '全部' },
    { id: 'basic', label: '基础' },
    { id: 'triangle', label: '三角形' },
    { id: 'quad', label: '四边形' },
    { id: 'circle', label: '圆' },
    { id: 'dynamic', label: '动点与条件' }
  ];

  const PRESET_META = {
    median: { category: 'triangle', desc: '三角形中线与线段上的动点', keywords: '中线 中点 三角形 动点 线段' },
    circle: { category: 'circle', desc: '圆周动点与半径、弦构成的角度', keywords: '圆 圆周 动点 半径 角' },
    deform: { category: 'dynamic', desc: '拖动顶点观察三角形形状变化', keywords: '动形 三角形 中点 拖动 动点' },
    inter: { category: 'basic', desc: '中点、线段与交点的基础练习', keywords: '中点 交点 三角形 线段 基础' },
    constrained: { category: 'dynamic', desc: '定长与定角约束下的三角形', keywords: '条件 定长 定角 约束 三角形' },
    rightTriangle: { category: 'triangle', desc: '特殊图形：直角三角形', keywords: '直角三角形 特殊图形 直角 三角形' },
    chord: { category: 'circle', desc: '弦、半径与垂径定理模型', keywords: '圆 弦 垂径 半径 垂直 垂足' },
    inscribed306090: { category: 'circle', desc: '圆内接 30-60-90 三角形', keywords: '圆 内接 30 60 90 特殊角 三角形' },
    paraDiag: { category: 'quad', desc: '平行四边形对角线互相平分', keywords: '平行四边形 对角线 交点 四边形' },
    thalesCircle: { category: 'circle', desc: '直径所对的圆周角是直角', keywords: '圆 直径 圆周角 直角 泰勒斯 动点' },
    isoAltitude: { category: 'triangle', desc: '等腰三角形底边上的高与三线合一', keywords: '等腰 三线合一 高 垂足 三角形' },
    rightMedian: { category: 'triangle', desc: '直角三角形斜边上的中线', keywords: '直角三角形 斜边 中线 中点 三角形' }
  };

  function presetMatches(preset, meta, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    if (!preset) return false;
    const data = meta || {};
    const text = [preset.name, data.desc || '', data.keywords || '']
      .concat(preset.commands || [])
      .join(' ')
      .toLowerCase();
    return text.includes(q);
  }

  function findPreset(key) {
    return Object.prototype.hasOwnProperty.call(PRESETS, key) ? PRESETS[key] : null;
  }

  return {
    VERSION,
    PRESETS,
    PRESET_CATEGORIES,
    PRESET_META,
    presetMatches,
    findPreset
  };
});
