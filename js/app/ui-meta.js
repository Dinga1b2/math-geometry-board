/* NL2Geometry 界面元数据：颜色、点类型、图形名称与画布工具配置 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoUiMeta = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';

  const DEFAULT_COLOR = '#111111';

  const SPECIAL_ANGLES = [30, 45, 60, 90, 120, 135, 150];
  const ANGLE_SNAP_TOL = 4;

  const COLORS = [
    { name: '黑', hex: '#111111' },
    { name: '红', hex: '#d32f2f' },
    { name: '橙', hex: '#ef6c00' },
    { name: '黄', hex: '#f9a825' },
    { name: '绿', hex: '#2e7d32' },
    { name: '青', hex: '#00838f' },
    { name: '蓝', hex: '#1565c0' },
    { name: '紫', hex: '#6a1b9a' },
    { name: '棕', hex: '#6d4c41' },
    { name: '灰', hex: '#757575' }
  ];

  const COLOR_WORDS = {
    '黑': 'black', '黑色': 'black',
    '红': 'red', '红色': 'red',
    '橙': 'orange', '橙色': 'orange',
    '黄': 'yellow', '黄色': 'yellow',
    '绿': 'green', '绿色': 'green',
    '青': 'cyan', '青色': 'cyan',
    '蓝': 'blue', '蓝色': 'blue',
    '紫': 'purple', '紫色': 'purple',
    '棕': 'brown', '棕色': 'brown',
    '褐': 'brown', '褐色': 'brown',
    '灰': 'gray', '灰色': 'gray',
    black: 'black', red: 'red', orange: 'orange', yellow: 'yellow',
    green: 'green', cyan: 'cyan', blue: 'blue', purple: 'purple',
    brown: 'brown', gray: 'gray', grey: 'gray'
  };

  const COLOR_KEY_HEX = {
    black: '#111111',
    red: '#d32f2f',
    orange: '#ef6c00',
    yellow: '#f9a825',
    green: '#2e7d32',
    cyan: '#00838f',
    blue: '#1565c0',
    purple: '#6a1b9a',
    brown: '#6d4c41',
    gray: '#757575'
  };

  const POINT_TYPE = {
    fixed: '定点',
    free: '自由动点',
    onSeg: '线段动点',
    onLine: '直线动点',
    onRay: '射线动点',
    onCircle: '圆周动点',
    mid: '中点',
    inter: '交点',
    foot: '垂足',
    bisectorPt: '角平分点',
    dist: '定长点',
    anglePt: '定角点',
    equalSegPt: '等长点',
    equalArcPt: '等弧点',
    thales: '直角顶点',
    isoPt: '等腰顶点',
    isoRightC: '等腰直角顶点',
    equiPt: '等边顶点',
    rectD: '长方形顶点',
    rectC: '长方形顶点',
    squareD: '正方形顶点',
    squareC: '正方形顶点',
    paraC: '平行四边形顶点',
    rhombusD: '菱形顶点',
    rhombusC: '菱形顶点',
    trapC: '梯形顶点',
    rtrapD: '直角梯形顶点',
    rtrapC: '直角梯形顶点',
    isoTrapD: '等腰梯形顶点',
    isoTrapC: '等腰梯形顶点'
  };

  const SPECIAL_SHAPES = {
    rightTriangle: '直角三角形',
    isoscelesTriangle: '等腰三角形',
    isoscelesRightTriangle: '等腰直角三角形',
    equilateralTriangle: '等边三角形',
    rectangle: '长方形',
    square: '正方形',
    parallelogram: '平行四边形',
    rhombus: '菱形',
    trapezoid: '梯形',
    rightTrapezoid: '直角梯形',
    isoscelesTrapezoid: '等腰梯形'
  };

  const SHAPE_TYPE = {
    segment: '线段',
    line: '直线',
    ray: '射线',
    circle: '圆'
  };

  const AUTO_SLOTS = [
    [-3, -2], [3, -2], [0, 3], [-4, 2], [4, 2], [0, -3],
    [-5, 0], [5, 0], [0, 5], [0, -5], [-4, -3], [4, -3],
    [2, 4], [-2, 4]
  ];

  const CANVAS_TOOL_REGISTRY = [
    { id: 'point', label: '放点', title: '点击画布放置定点' },
    { id: 'segment', label: '连线', title: '依次点击两个点连成线段' },
    { id: 'polygon', label: '多边形', title: '依次点击多个点，按 Enter 或“完成”闭合' },
    { id: 'circle', label: '圆', title: '先点圆心，再点半径位置' }
  ];

  return {
    VERSION,
    DEFAULT_COLOR,
    SPECIAL_ANGLES,
    ANGLE_SNAP_TOL,
    COLORS,
    COLOR_WORDS,
    COLOR_KEY_HEX,
    POINT_TYPE,
    SPECIAL_SHAPES,
    SHAPE_TYPE,
    AUTO_SLOTS,
    CANVAS_TOOL_REGISTRY
  };
});
