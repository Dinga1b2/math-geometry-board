/* NL2Geometry 可视化构造工具箱：工具定义、步骤校验与 Action 组装
 *
 * 只负责“选了什么对象/填了什么参数 → 标准 Action 列表”，不实现任何几何计算或约束求解：
 * - 复用的动作生成直接调用 GeoGuide 现有操作的 build/preview（保证与引导入口一致）；
 * - 复合操作（中线/高/垂线）只按顺序组合既有的 createMidpoint/createFoot + createSegment/createLine；
 * - 不支持的操作（如过一点作平行线）不在 TOOLS 中展示，只记录在 UNSUPPORTED 中说明原因。
 */
(function (root, factory) {
  const core = root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null);
  const guide = root.GeoGuide || (typeof require === 'function' ? require('../guide/guide.js') : null);
  const api = factory(core, guide);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoToolbox = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore, GeoGuide) {
  'use strict';

  const VERSION = '1.0.0';

  /* 现有 ActionSchema 无法可靠表达的构造：暂不展示，避免伪造功能 */
  const UNSUPPORTED = [
    {
      id: 'parallelLine',
      title: '平行线',
      reason: '现有 ActionSchema 没有“过一点作已知直线平行线”的构造动作，第一阶段暂不提供。'
    }
  ];

  const CATEGORIES = [
    { id: 'basic', title: '基础对象' },
    { id: 'ops', title: '几何操作' },
    { id: 'conditions', title: '条件设置' }
  ];

  function step(key, kind, label, prompt, extra) {
    return Object.assign({ key, kind, label, prompt }, extra || {});
  }

  const TOOLS = [
    /* ---------------- 基础对象 ---------------- */
    {
      id: 'point',
      category: 'basic',
      title: '点',
      description: '在画布空白处点击放置一个定点，也可以直接填写精确坐标。',
      guideOp: 'point',
      newPoint: true,
      canvas: 'coord',
      steps: [
        step('x', 'number', '横坐标 x', '请在画布空白处点击放置点，或填写横坐标 x', { placeholder: '例如 0 或 √2' }),
        step('y', 'number', '纵坐标 y', '请填写纵坐标 y（点击画布可同时填入 x、y）', { placeholder: '例如 0 或 3/2' })
      ]
    },
    {
      id: 'segment',
      category: 'basic',
      title: '线段',
      description: '依次点击两个已有点，连接成线段。',
      guideOp: 'segment',
      canvas: 'point',
      steps: [
        step('a', 'point', '第一个端点', '请点击画布上的第一个端点'),
        step('b', 'point', '第二个端点', '请点击画布上的第二个端点')
      ]
    },
    {
      id: 'line',
      category: 'basic',
      title: '直线',
      description: '依次点击两个已有点，作经过它们的直线。',
      guideOp: 'line',
      canvas: 'point',
      steps: [
        step('a', 'point', '第一个点', '请点击画布上的第一个点'),
        step('b', 'point', '第二个点', '请点击画布上的第二个点')
      ]
    },
    {
      id: 'circle',
      category: 'basic',
      title: '圆',
      description: '点击圆心，再填写半径。',
      guideOp: 'circle',
      canvas: 'point',
      steps: [
        step('center', 'point', '圆心', '请点击画布上的点作为圆心'),
        step('radius', 'number', '半径', '请填写半径', { placeholder: '例如 3 或 √2' })
      ]
    },
    {
      id: 'triangle',
      category: 'basic',
      title: '三角形',
      description: '依次点击三个已有点，围成三角形。',
      guideOp: 'triangle',
      canvas: 'point',
      steps: [
        step('a', 'point', '第一个顶点', '请点击画布上的第一个顶点'),
        step('b', 'point', '第二个顶点', '请点击画布上的第二个顶点'),
        step('c', 'point', '第三个顶点', '请点击画布上的第三个顶点')
      ]
    },

    /* ---------------- 几何操作 ---------------- */
    {
      id: 'midpoint',
      category: 'ops',
      title: '中点',
      description: '点击两个已有点，作出它们连线的中点。',
      guideOp: 'midpoint',
      newPoint: true,
      canvas: 'point',
      steps: [
        step('a', 'point', '第一个端点', '请点击线段的第一个端点'),
        step('b', 'point', '第二个端点', '请点击线段的第二个端点')
      ]
    },
    {
      id: 'median',
      category: 'ops',
      title: '中线',
      description: '点击一个顶点和底边两个端点，连接顶点与底边中点。',
      guideOp: 'midpoint',
      newPoint: true,
      canvas: 'point',
      steps: [
        step('vertex', 'point', '顶点', '请点击三角形的一个顶点'),
        step('a', 'point', '底边端点 1', '请点击底边的第一个端点'),
        step('b', 'point', '底边端点 2', '请点击底边的第二个端点')
      ]
    },
    {
      id: 'altitude',
      category: 'ops',
      title: '高',
      description: '点击一个顶点和对边两个端点，作顶点到对边的垂足并连接成高。',
      guideOp: 'foot',
      newPoint: true,
      canvas: 'point',
      steps: [
        step('vertex', 'point', '顶点', '请点击三角形的一个顶点'),
        step('a', 'point', '对边端点 1', '请点击对边的第一个端点'),
        step('b', 'point', '对边端点 2', '请点击对边的第二个端点')
      ]
    },
    {
      id: 'bisector',
      category: 'ops',
      title: '角平分线',
      description: '点击角的顶点和两边上的点，作出角平分线。',
      guideOp: 'bisector',
      newPoint: true,
      canvas: 'point',
      steps: [
        step('v', 'point', '角的顶点', '请点击角的顶点'),
        step('a', 'point', '第一条边上的点', '请点击第一条边上的点'),
        step('b', 'point', '第二条边上的点', '请点击第二条边上的点')
      ]
    },
    {
      id: 'perpLine',
      category: 'ops',
      title: '垂线',
      description: '点击一个点和直线经过的两个点，过该点作这条直线的垂线。',
      guideOp: 'foot',
      newPoint: true,
      canvas: 'point',
      steps: [
        step('from', 'point', '垂线经过的点', '请点击垂线经过的点'),
        step('a', 'point', '直线上的点 1', '请点击直线上的第一个点'),
        step('b', 'point', '直线上的点 2', '请点击直线上的第二个点')
      ]
    },

    /* ---------------- 条件设置 ---------------- */
    {
      id: 'length',
      category: 'conditions',
      title: '长度',
      description: '点击线段两个端点并填写长度，建立定长条件。',
      guideOp: 'distance',
      canvas: 'point',
      steps: [
        step('a', 'point', '线段端点 1', '请点击线段的第一个端点'),
        step('b', 'point', '线段端点 2', '请点击线段的第二个端点'),
        step('value', 'number', '长度', '请填写长度', { placeholder: '例如 5 或 √5' })
      ]
    },
    {
      id: 'angle',
      category: 'conditions',
      title: '角度',
      description: '点击角的顶点和两边上的点并填写度数，建立定角条件。',
      guideOp: 'angle',
      canvas: 'point',
      steps: [
        step('v', 'point', '角的顶点', '请点击角的顶点'),
        step('a', 'point', '第一条边上的点', '请点击第一条边上的点'),
        step('b', 'point', '第二条边上的点', '请点击第二条边上的点'),
        step('value', 'number', '角度（度）', '请填写角度（0° 到 180° 之间）', { placeholder: '例如 60' })
      ]
    },
    {
      id: 'parallel',
      category: 'conditions',
      title: '平行',
      description: '依次点击两条已有的线段、直线或射线，记录平行关系。',
      guideOp: 'parallel',
      canvas: 'line',
      steps: [
        step('line1', 'line', '第一条线', '请点击画布上的第一条线段/直线/射线'),
        step('line2', 'line', '第二条线', '请点击画布上的第二条线段/直线/射线')
      ]
    },
    {
      id: 'perpendicular',
      category: 'conditions',
      title: '垂直',
      description: '依次点击两条已有的线段、直线或射线，记录垂直关系。',
      guideOp: 'perpendicular',
      canvas: 'line',
      steps: [
        step('line1', 'line', '第一条线', '请点击画布上的第一条线段/直线/射线'),
        step('line2', 'line', '第二条线', '请点击画布上的第二条线段/直线/射线')
      ]
    }
  ];

  const TOOL_MAP = new Map(TOOLS.map((t) => [t.id, t]));

  function getTool(id) {
    return TOOL_MAP.get(id) || null;
  }

  function up(value) {
    return String(value == null ? '' : value).trim().toUpperCase();
  }

  function normalizePair(text) {
    const raw = String(text || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    return raw.length === 2 ? raw.split('').sort().join('') : raw;
  }

  function pointSet(doc) {
    if (!GeoCore) return new Set();
    return new Set(GeoCore.pointObjects(doc || {}).map((o) => o.name));
  }

  function suggestName(doc) {
    if (GeoGuide && typeof GeoGuide.suggestName === 'function') return GeoGuide.suggestName(doc);
    const used = pointSet(doc);
    for (let i = 0; i < 26; i += 1) {
      const n = String.fromCharCode(65 + i);
      if (!used.has(n)) return n;
    }
    return '';
  }

  function resolveName(tool, values, doc) {
    const explicit = values && values.name ? up(values.name) : '';
    if (explicit) return explicit;
    return tool && tool.newPoint ? suggestName(doc) : '';
  }

  function autoNameError(values, doc) {
    const explicit = values && values.name ? up(values.name) : '';
    if (explicit) {
      if (!/^[A-Z]$/.test(explicit)) return '点名必须是单个字母 A–Z';
      if (pointSet(doc).has(explicit)) return `点 ${explicit} 已存在，请换一个名字`;
      return null;
    }
    if (!suggestName(doc)) return '点名 A–Z 已用完，请先删除不需要的点';
    return null;
  }

  function parseNum(raw) {
    if (!GeoCore) return { ok: false, error: '几何核心未加载' };
    return GeoCore.parseNumber(String(raw == null ? '' : raw).trim());
  }

  function lineLikeExists(doc, value) {
    if (!GeoGuide || typeof GeoGuide.lineLikeOf !== 'function') return false;
    const want = normalizePair(value);
    return GeoGuide.lineLikeOf(doc).some((option) => normalizePair(option.value) === want);
  }

  function missingStep(tool, values) {
    for (const item of tool.steps) {
      const raw = values ? values[item.key] : undefined;
      if (raw === undefined || raw === null || String(raw).trim() === '') return item;
    }
    return null;
  }

  function validate(toolId, values, doc) {
    const tool = getTool(toolId);
    if (!tool) return '未知工具';
    const input = values || {};
    const pending = missingStep(tool, input);
    if (pending) return pending.prompt || `请填写${pending.label}`;

    const pts = pointSet(doc);
    for (const item of tool.steps) {
      if (item.kind !== 'point') continue;
      const name = up(input[item.key]);
      if (!pts.has(name)) return `点 ${name} 不存在，请先在画布上创建它`;
    }
    for (const item of tool.steps) {
      if (item.kind !== 'line') continue;
      if (!lineLikeExists(doc, input[item.key])) {
        return `线段/直线 ${up(input[item.key])} 不存在，请点击画布上的已有线段或直线`;
      }
    }

    if (tool.id === 'point') {
      const x = parseNum(input.x);
      if (!x.ok) return `横坐标 x：${x.error || '数值无法解析'}`;
      const y = parseNum(input.y);
      if (!y.ok) return `纵坐标 y：${y.error || '数值无法解析'}`;
      const nameErr = autoNameError(input, doc);
      if (nameErr) return nameErr;
    }
    if (tool.id === 'circle') {
      const parsed = parseNum(input.radius);
      if (!parsed.ok) return `半径：${parsed.error || '数值无法解析'}`;
      if (!(parsed.value > 0)) return '半径必须是大于 0 的数值';
    }
    if (tool.id === 'length') {
      const parsed = parseNum(input.value);
      if (!parsed.ok) return `长度：${parsed.error || '数值无法解析'}`;
      if (!(parsed.value > 0)) return '长度必须是大于 0 的数值';
    }
    if (tool.id === 'angle') {
      const parsed = parseNum(input.value);
      if (!parsed.ok) return `角度：${parsed.error || '数值无法解析'}`;
      if (!(parsed.value > 0) || !(parsed.value < 180)) return '角度必须在 0° 到 180° 之间';
    }

    const distinct = (keys, message) => {
      const seen = new Set();
      for (const key of keys) {
        const name = up(input[key]);
        if (seen.has(name)) return message;
        seen.add(name);
      }
      return null;
    };
    let err = null;
    if (tool.id === 'segment' || tool.id === 'line') err = distinct(['a', 'b'], '两个端点不能是同一个点，请重新选择');
    else if (tool.id === 'midpoint') err = distinct(['a', 'b'], '中点需要两个不同的点，请重新选择');
    else if (tool.id === 'length') err = distinct(['a', 'b'], '线段的两个端点不能相同，请重新选择');
    else if (tool.id === 'triangle') err = distinct(['a', 'b', 'c'], '三角形的三个顶点不能相同，请重新选择');
    else if (tool.id === 'median' || tool.id === 'altitude') err = distinct(['vertex', 'a', 'b'], '顶点和底边两个端点必须是三个不同的点');
    else if (tool.id === 'bisector') err = distinct(['v', 'a', 'b'], '角的顶点和两条边上的点必须是三个不同的点');
    else if (tool.id === 'angle') err = distinct(['v', 'a', 'b'], '角的三个点不能相同，请重新选择');
    else if (tool.id === 'perpLine') err = distinct(['from', 'a', 'b'], '经过的点和直线上的两个点必须是三个不同的点');
    else if (tool.id === 'parallel' || tool.id === 'perpendicular') {
      if (normalizePair(input.line1) === normalizePair(input.line2)) err = '两条线不能相同，请选择另一条';
    }
    if (err) return err;

    if (tool.newPoint) {
      const nameErr = autoNameError(input, doc);
      if (nameErr) return nameErr;
    }
    return null;
  }

  function mapGuideValues(tool, values, doc) {
    const v = values || {};
    const name = resolveName(tool, v, doc);
    switch (tool.id) {
      case 'point':
        return { name, x: String(v.x), y: String(v.y) };
      case 'segment':
      case 'line':
        return { a: up(v.a), b: up(v.b) };
      case 'circle':
        return { center: up(v.center), radius: String(v.radius) };
      case 'triangle':
        return { a: up(v.a), b: up(v.b), c: up(v.c) };
      case 'midpoint':
        return { segment: `${up(v.a)}${up(v.b)}`, name };
      case 'median':
        return { segment: `${up(v.a)}${up(v.b)}`, name };
      case 'altitude':
        return { from: up(v.vertex), segment: `${up(v.a)}${up(v.b)}`, name };
      case 'perpLine':
        return { from: up(v.from), segment: `${up(v.a)}${up(v.b)}`, name };
      case 'bisector':
        return { v: up(v.v), a: up(v.a), b: up(v.b), name };
      case 'length':
        return { segment: `${up(v.a)}${up(v.b)}`, value: String(v.value) };
      case 'angle':
        return { a: up(v.a), v: up(v.v), b: up(v.b), value: String(v.value) };
      case 'parallel':
      case 'perpendicular':
        return { line1: up(v.line1), line2: up(v.line2) };
      default:
        return {};
    }
  }

  function build(toolId, values, doc) {
    const tool = getTool(toolId);
    if (!tool) return { ok: false, error: '未知工具', actions: [], preview: [] };
    const input = values || {};
    const error = validate(toolId, input, doc);
    if (error) return { ok: false, error, actions: [], preview: [] };
    if (!GeoGuide || typeof GeoGuide.getOperation !== 'function') {
      return { ok: false, error: '引导模块未加载，无法生成操作', actions: [], preview: [] };
    }
    const op = GeoGuide.getOperation(tool.guideOp);
    if (!op || typeof op.build !== 'function') {
      return { ok: false, error: `缺少基础操作：${tool.guideOp}`, actions: [], preview: [] };
    }
    const mapped = mapGuideValues(tool, input, doc);
    let base;
    try {
      base = op.build(mapped, doc);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err), actions: [], preview: [] };
    }
    const actions = (Array.isArray(base) ? base.slice() : base ? [base] : []);
    const preview = (op.preview ? op.preview(mapped, doc) || [] : []).slice();
    const name = resolveName(tool, input, doc);

    if (tool.id === 'median') {
      const vertex = up(input.vertex);
      actions.push({ type: 'createSegment', a: vertex, b: name });
      preview.push(`连接 ${vertex}${name}（中线）`);
    } else if (tool.id === 'altitude') {
      const vertex = up(input.vertex);
      actions.push({ type: 'createSegment', a: vertex, b: name });
      preview.push(`连接 ${vertex}${name}（高）`);
    } else if (tool.id === 'perpLine') {
      const from = up(input.from);
      actions.push({ type: 'createLine', a: from, b: name });
      preview.push(`过 ${from} 作直线 ${from}${name}（垂线）`);
    }
    return { ok: true, actions, preview, name };
  }

  function preview(toolId, values, doc) {
    const result = build(toolId, values, doc);
    return result.ok ? result.preview : [];
  }

  function objectShortage(toolId, doc) {
    const tool = getTool(toolId);
    if (!tool) return null;
    const needPoints = tool.steps.filter((item) => item.kind === 'point').length;
    if (needPoints) {
      const have = GeoCore ? GeoCore.pointObjects(doc || {}).length : 0;
      if (have < needPoints) {
        return `至少需要 ${needPoints} 个已有点，当前只有 ${have} 个；请先用「点」工具补足`;
      }
    }
    const needLines = tool.steps.filter((item) => item.kind === 'line').length;
    if (needLines) {
      const have = GeoGuide && typeof GeoGuide.lineLikeOf === 'function' ? GeoGuide.lineLikeOf(doc).length : 0;
      if (have < needLines) {
        return `至少需要 ${needLines} 条线段/直线/射线，当前只有 ${have} 条；请先用「线段」或「直线」工具创建`;
      }
    }
    return null;
  }

  function createSession(toolId, doc) {
    const tool = getTool(toolId);
    if (!tool) return null;
    const values = {};
    for (const item of tool.steps) values[item.key] = '';
    return { toolId, values };
  }

  function pendingStep(toolId, values) {
    const tool = getTool(toolId);
    if (!tool) return null;
    return missingStep(tool, values || {});
  }

  function toolsByCategory(categoryId) {
    return TOOLS.filter((tool) => tool.category === categoryId);
  }

  /* 会话清理后的规范状态（供 UI 层清空 session/built/notice/previewToken，便于测试） */
  function clearedSessionState() {
    return { session: null, built: null, notice: '', previewToken: null };
  }

  /* 结构化快照：普通对象键按字典序排序（忽略键顺序）、数组保持元素顺序、
   * 严格区分 null / undefined / 数字 / 字符串 / 布尔 / 大整数等类型，仅处理纯 JSON 兼容数据。 */
  function canonicalValue(value) {
    if (value === null) return ['null'];
    const type = typeof value;
    if (type === 'undefined') return ['undefined'];
    if (type === 'number') {
      if (Number.isNaN(value)) return ['number', 'NaN'];
      if (!Number.isFinite(value)) return ['number', value > 0 ? 'Infinity' : '-Infinity'];
      if (Object.is(value, -0)) return ['number', '-0'];
      return ['number', value];
    }
    if (type === 'string') return ['string', value];
    if (type === 'boolean') return ['boolean', value];
    if (type === 'bigint') return ['bigint', value.toString()];
    if (Array.isArray(value)) {
      const items = [];
      for (let i = 0; i < value.length; i += 1) items.push(canonicalValue(value[i]));
      return ['array', items];
    }
    if (type === 'object') {
      return ['object', Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])])];
    }
    return [type, String(value)];
  }

  /* Action 列表逐字段一致判定：确认执行前必须与预览完全一致。
   * 普通对象忽略键顺序；数组保留元素顺序；不得忽略任何字段；不同类型严格区分。 */
  function actionsEqual(a, b) {
    try {
      return JSON.stringify(canonicalValue(a || [])) === JSON.stringify(canonicalValue(b || []));
    } catch (err) {
      return false;
    }
  }

  /* 参数快照：字段名排序，值保留原始数据类型（null、空字符串、数字、布尔值等严格区分）；
   * 嵌套普通对象同样按键序稳定处理，数组保留顺序。 */
  function valuesSnapshot(values) {
    const source = values || {};
    return JSON.stringify(Object.keys(source).sort().map((key) => [key, canonicalValue(source[key])]));
  }

  /* 工具箱授权绑定：会话、工具、参数、候选 Action、模型令牌与授权版本任一变化都视为不同绑定。
   * epoch 单调递增：参数改动后再改回原值也不会让旧授权重新有效。 */
  function createPreviewBinding(input) {
    const data = input || {};
    return {
      sessionId: data.sessionId === undefined || data.sessionId === null ? '' : String(data.sessionId),
      toolId: data.toolId === undefined || data.toolId === null ? '' : String(data.toolId),
      values: valuesSnapshot(data.values),
      modelToken: data.modelToken === undefined || data.modelToken === null ? '' : String(data.modelToken),
      actions: Array.isArray(data.actions) ? JSON.parse(JSON.stringify(data.actions)) : [],
      epoch: Number.isFinite(Number(data.epoch)) ? Number(data.epoch) : 0
    };
  }

  function samePreviewBinding(a, b) {
    if (!a || !b) return false;
    return a.sessionId === b.sessionId &&
      a.toolId === b.toolId &&
      a.values === b.values &&
      a.modelToken === b.modelToken &&
      a.epoch === b.epoch &&
      actionsEqual(a.actions, b.actions);
  }

  /* 预览是否失效：模型令牌变化、任一构建失败、Action 不一致都视为失效 */
  function previewIsStale(preview, current) {
    if (!preview || !preview.ok || !current || !current.ok) return true;
    if (preview.token !== current.token) return true;
    return !actionsEqual(preview.actions, current.actions);
  }

  /* 画布边候选取舍：按无向端点对（AB 与 BA 相同）去重，同一对保留最近命中；
   * 端点对不同但几何重叠的候选都会保留，交由上层判定歧义。 */
  function dedupeLineHits(hits) {
    const best = new Map();
    for (const hit of hits || []) {
      if (!hit) continue;
      const a = up(hit.a);
      const b = up(hit.b);
      if (!a || !b || a === b) continue;
      const key = normalizePair(a + b);
      const prev = best.get(key);
      const d = Number.isFinite(hit.d) ? hit.d : Infinity;
      const prevD = prev && Number.isFinite(prev.d) ? prev.d : Infinity;
      if (!prev || d < prevD) {
        best.set(key, Object.assign({}, hit, { a, b, d: Number.isFinite(hit.d) ? hit.d : 0 }));
      }
    }
    return [...best.values()].sort((x, y) => (x.d || 0) - (y.d || 0));
  }

  /* ---------------- 预检查（隔离预演结果分类） ---------------- */

  /* 验证项身份只由结构化字段（level/code/refs）决定，不依赖 message 文案 */
  function validationIssueKey(item) {
    if (!item || typeof item !== 'object') return '';
    const refs = Array.isArray(item.refs) ? item.refs.map(String).join(',') : '';
    return `${item.code || ''}|${refs}`;
  }

  /* 相对基线新增的验证错误 / 警告：基线已存在的问题不算本次构造引入 */
  function introducedValidationIssues(baseline, current) {
    const baseErrors = new Set(((baseline && baseline.errors) || []).map(validationIssueKey));
    const baseWarnings = new Set(((baseline && baseline.warnings) || []).map(validationIssueKey));
    const errors = ((current && current.errors) || [])
      .filter((item) => !baseErrors.has(validationIssueKey(item)));
    const warnings = ((current && current.warnings) || [])
      .filter((item) => !baseWarnings.has(validationIssueKey(item)));
    return { errors, warnings };
  }

  function tidyIssue(item) {
    return {
      code: item && item.code ? String(item.code) : '',
      status: item && item.status ? String(item.status) : '',
      level: item && item.level ? String(item.level) : '',
      message: item && item.message ? String(item.message) : '',
      refs: Array.isArray(item && item.refs) ? item.refs.map(String) : []
    };
  }

  /* 预演/构建失败的结构化归类：
   * 仅依据显式 category、错误对象的 status/code、异常类型与来源判断，不根据错误文案猜测。
   * 已知类别：unsupported / construction-failure / geometry-conflict /
   *          geometry-unresolved（未解决依赖或条件）/ error（内部异常或无法可靠分类）。
   * 无法可靠分类时统一归入 error，不误报为 unsupported。 */
  function failureCategoryOf(input) {
    const data = input || {};
    const err = data.error && typeof data.error === 'object' ? data.error : null;
    const known = ['unsupported', 'construction-failure', 'geometry-conflict', 'geometry-unresolved', 'unresolved', 'geometry-error', 'error'];
    const explicit = [data.category, err && err.category, err && err.precheckCategory, err && err.kind]
      .find((item) => typeof item === 'string' && known.includes(item));
    if (explicit) {
      if (explicit === 'unresolved' || explicit === 'geometry-unresolved') return 'geometry-unresolved';
      if (explicit === 'geometry-error' || explicit === 'error') return 'error';
      return explicit;
    }
    if (err && typeof err.status === 'string') {
      if (err.status === 'conflict') return 'geometry-conflict';
      if (err.status === 'unresolved') return 'geometry-unresolved';
    }
    if (err && typeof err.code === 'string') {
      const code = err.code;
      if (code === 'E_DOWNGRADE_UNSUPPORTED') return 'unsupported';
      if (code === 'E_ACTION_FAILED') return 'construction-failure';
      if (code === 'CONSTRAINT_UNRESOLVED' || code === 'GEOMETRY_UNRESOLVED' || code === 'E_UNRESOLVED') {
        return 'geometry-unresolved';
      }
      if (code === 'GEOMETRY_CONFLICT' || code === 'CONSTRAINT_RELATION_CONFLICT' ||
        /_UNSATISFIED$/.test(code)) {
        return 'geometry-conflict';
      }
      return 'error';
    }
    // 异常对象/普通异常（如 Error 实例）无结构化分类信息 → 内部异常 error
    return 'error';
  }

  function classifyFailure(input) {
    const data = input || {};
    const err = data.error && typeof data.error === 'object' ? data.error : null;
    const category = failureCategoryOf(data);
    const detail = typeof data.message === 'string' && data.message
      ? data.message
      : (err && (err.message || err.error)
        ? String(err.message || err.error)
        : (data.error !== undefined && data.error !== null ? String(data.error) : '预演失败，无法确认执行'));
    const prefix = category === 'unsupported' ? '该操作暂不支持预检查：'
      : category === 'construction-failure' ? '构造失败：'
        : category === 'geometry-conflict' ? '几何冲突或退化：'
          : category === 'geometry-unresolved' ? '几何结果无法确定：'
            : '预演异常：';
    const alreadyPrefixed = /^该操作暂不支持预检查|^构造失败|^几何冲突或退化|^几何结果无法确定|^预演异常/.test(detail);
    const message = alreadyPrefixed ? detail : prefix + detail;
    const issue = tidyIssue({
      code: (err && err.code) || data.code || (category === 'error' ? 'E_PREVIEW_FAILED' : ''),
      status: (err && err.status) || data.status || '',
      level: 'error',
      message: detail,
      refs: []
    });
    return { ok: false, status: 'blocked', category, message, issues: [issue], warnings: [] };
  }

  /* 预演分类：
   * - unsupported：无法安全预演（缺少快照/验证器/运行异常），明确阻止确认而不假装通过；
   * - construction-failure：ActionEngine 执行/求解阶段报错（构造失败）；
   * - geometry-conflict / geometry-unresolved / geometry-error：预演结果引入新的几何错误；
   * - warning：仅有普通警告，允许继续确认；
   * - passed：无新增问题。 */
  function classifyPrecheck(input) {
    const data = input || {};
    const warnings = (Array.isArray(data.warnings) ? data.warnings : []).map(tidyIssue);
    if (data.unsupported) {
      const reason = data.unsupportedReason
        ? `该操作暂不支持预检查：${data.unsupportedReason}`
        : '该操作暂不支持预检查，无法确认执行';
      return { ok: false, status: 'blocked', category: 'unsupported', message: reason, issues: [], warnings };
    }
    const execErrors = (Array.isArray(data.executionErrors) ? data.executionErrors : []).map((err) => {
      const item = err && typeof err === 'object' ? err : {};
      return tidyIssue({
        code: item.code || 'E_ACTION_FAILED',
        status: 'construction',
        level: 'error',
        message: item.error || item.message || String(err),
        refs: []
      });
    });
    if (execErrors.length) {
      return {
        ok: false,
        status: 'blocked',
        category: 'construction-failure',
        message: '构造失败：' + execErrors.map((item) => item.message).join('；'),
        issues: execErrors,
        warnings
      };
    }
    const introduced = (Array.isArray(data.introducedErrors) ? data.introducedErrors : []).map(tidyIssue);
    const conflicts = introduced.filter((item) => item.status === 'conflict');
    const unresolved = introduced.filter((item) => item.status === 'unresolved');
    const others = introduced.filter((item) => item.status !== 'conflict' && item.status !== 'unresolved');
    if (conflicts.length) {
      const issues = conflicts.concat(unresolved, others);
      return {
        ok: false,
        status: 'blocked',
        category: 'geometry-conflict',
        message: '几何冲突或退化：' + issues.map((item) => item.message).join('；'),
        issues,
        warnings
      };
    }
    if (unresolved.length) {
      const issues = unresolved.concat(others);
      return {
        ok: false,
        status: 'blocked',
        category: 'geometry-unresolved',
        message: '几何结果无法确定：' + issues.map((item) => item.message).join('；'),
        issues,
        warnings
      };
    }
    if (others.length) {
      return {
        ok: false,
        status: 'blocked',
        category: 'geometry-error',
        message: '几何验证未通过：' + others.map((item) => item.message).join('；'),
        issues: others,
        warnings
      };
    }
    if (warnings.length) {
      return {
        ok: true,
        status: 'warning',
        category: 'warning',
        message: '预演通过，但有提示：' + warnings.map((item) => item.message).join('；'),
        issues: [],
        warnings
      };
    }
    return { ok: true, status: 'passed', category: null, message: '预演通过', issues: [], warnings: [] };
  }

  return {
    VERSION,
    CATEGORIES,
    TOOLS,
    UNSUPPORTED,
    getTool,
    toolsByCategory,
    suggestName,
    parseNumber: parseNum,
    createSession,
    pendingStep,
    validate,
    build,
    preview,
    objectShortage,
    clearedSessionState,
    actionsEqual,
    valuesSnapshot,
    createPreviewBinding,
    samePreviewBinding,
    previewIsStale,
    dedupeLineHits,
    validationIssueKey,
    introducedValidationIssues,
    classifyPrecheck,
    classifyFailure
  };
});
