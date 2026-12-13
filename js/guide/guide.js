/* NL2Geometry 引导式构造：配置驱动的步骤引擎 */
(function (root, factory) {
  const api = factory(root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoGuide = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  const TRIANGLE_TYPES = [
    { value: 'rightTriangle', label: '直角三角形（直角在第二个顶点）' },
    { value: 'isoscelesTriangle', label: '等腰三角形（顶角在第一个顶点）' },
    { value: 'isoscelesRightTriangle', label: '等腰直角三角形（直角在第一个顶点）' },
    { value: 'equilateralTriangle', label: '等边三角形' }
  ];

  const QUADRILATERAL_TYPES = [
    { value: 'rectangle', label: '长方形' },
    { value: 'square', label: '正方形' },
    { value: 'parallelogram', label: '平行四边形' },
    { value: 'rhombus', label: '菱形' },
    { value: 'trapezoid', label: '梯形（AB∥CD）' },
    { value: 'rightTrapezoid', label: '直角梯形' },
    { value: 'isoscelesTrapezoid', label: '等腰梯形' }
  ];

  const OPERATIONS = [
    {
      id: 'point',
      title: '创建定点',
      category: '点',
      description: '输入一个坐标，得到一个可以直接拖动的定点。',
      steps: [
        { key: 'name', label: '点名', type: 'name', newName: true, placeholder: 'A' },
        { key: 'x', label: '横坐标 x', type: 'number', placeholder: '0，支持 √2、π/2' },
        { key: 'y', label: '纵坐标 y', type: 'number', placeholder: '0，支持 3/2、√3' }
      ],
      build(values) {
        return [{ type: 'createPoint', name: values.name, x: num(values.x).value, y: num(values.y).value, exactX: num(values.x).exact, exactY: num(values.y).exact }];
      },
      preview(values) {
        return [`点 ${values.name}(${values.x}, ${values.y})`];
      }
    },
    {
      id: 'freePoint',
      title: '创建自由动点',
      category: '点',
      description: '创建一个可用鼠标自由拖动的点。',
      steps: [
        { key: 'name', label: '点名', type: 'name', newName: true, placeholder: 'P' },
        { key: 'x', label: '横坐标 x', type: 'number', optional: true, placeholder: '可留空' },
        { key: 'y', label: '纵坐标 y', type: 'number', optional: true, placeholder: '可留空' }
      ],
      build(values) {
        const data = { name: values.name };
        if (String(values.x || '').trim()) {
          data.x = num(values.x).value;
          data.y = num(values.y).value;
          data.exactX = num(values.x).exact;
          data.exactY = num(values.y).exact;
        }
        return [Object.assign({ type: 'createFreePoint' }, data)];
      },
      preview(values) {
        return [String(values.x || '').trim() ? `自由动点 ${values.name}(${values.x}, ${values.y})` : `自由动点 ${values.name}（自动放点）`];
      }
    },
    {
      id: 'segment',
      title: '创建线段',
      category: '线',
      description: '依次选择两个已存在的点。',
      steps: [
        { key: 'a', label: '第一个端点', type: 'point' },
        { key: 'b', label: '第二个端点', type: 'point' }
      ],
      build(values) {
        return [{ type: 'createSegment', a: values.a, b: values.b }];
      },
      preview(values) {
        return [`线段 ${values.a}${values.b}`];
      }
    },
    {
      id: 'line',
      title: '创建直线',
      category: '线',
      description: '过两个已存在的点作直线。',
      steps: [
        { key: 'a', label: '直线经过的点', type: 'point' },
        { key: 'b', label: '直线经过的点', type: 'point' }
      ],
      build(values) {
        return [{ type: 'createLine', a: values.a, b: values.b }];
      },
      preview(values) {
        return [`直线 ${values.a}${values.b}`];
      }
    },
    {
      id: 'ray',
      title: '创建射线',
      category: '线',
      description: '以第一个点为端点，经过第二个点。',
      steps: [
        { key: 'a', label: '端点', type: 'point' },
        { key: 'b', label: '经过的点', type: 'point' }
      ],
      build(values) {
        return [{ type: 'createRay', a: values.a, b: values.b }];
      },
      preview(values) {
        return [`射线 ${values.a}${values.b}`];
      }
    },
    {
      id: 'triangle',
      title: '创建三角形',
      category: '形',
      description: '选择三个已存在的点，按顺序围成三角形。',
      steps: [
        { key: 'a', label: '第一个顶点', type: 'point' },
        { key: 'b', label: '第二个顶点', type: 'point' },
        { key: 'c', label: '第三个顶点', type: 'point' }
      ],
      build(values) {
        return [{ type: 'createPolygon', points: [values.a, values.b, values.c], triangle: true }];
      },
      preview(values) {
        return [`三角形 ${values.a}${values.b}${values.c}`];
      }
    },
    {
      id: 'circle',
      title: '创建圆',
      category: '形',
      description: '选择一个圆心，输入半径。',
      steps: [
        { key: 'center', label: '圆心', type: 'point' },
        { key: 'radius', label: '半径', type: 'number', placeholder: '3，支持 √2' }
      ],
      build(values) {
        const r = num(values.radius);
        return [{ type: 'createCircle', center: values.center, radius: r.value, exact: r.exact }];
      },
      preview(values) {
        return [`圆 ${values.center}，半径 ${values.radius}`];
      }
    },
    {
      id: 'midpoint',
      title: '创建中点',
      category: '构造',
      description: '选择一条线段，系统自动求出中点。',
      steps: [
        { key: 'segment', label: '目标线段', type: 'segment' },
        { key: 'name', label: '中点名称', type: 'name', newName: true, placeholder: 'D' }
      ],
      build(values) {
        const pair = splitSegment(values.segment);
        return [{ type: 'createMidpoint', name: values.name, a: pair[0], b: pair[1] }];
      },
      preview(values) {
        return [`${values.segment} 的中点 ${values.name}`];
      }
    },
    {
      id: 'intersection',
      title: '创建交点',
      category: '构造',
      description: '选择两条相交的线段、直线或射线，求出交点。',
      steps: [
        { key: 'line1', label: '第一条线', type: 'lineLike' },
        { key: 'line2', label: '第二条线', type: 'lineLike' },
        { key: 'name', label: '交点名称', type: 'name', newName: true, placeholder: 'E' }
      ],
      build(values) {
        const p = splitSegment(values.line1);
        const q = splitSegment(values.line2);
        return [{ type: 'createIntersection', name: values.name, a: p[0], b: p[1], c: q[0], d: q[1] }];
      },
      preview(values) {
        return [`${values.line1} 与 ${values.line2} 的交点 ${values.name}`];
      }
    },
    {
      id: 'foot',
      title: '创建垂足',
      category: '构造',
      description: '从一个点向一条线段、直线或射线作垂线，得到垂足。',
      steps: [
        { key: 'from', label: '从哪个点出发', type: 'point' },
        { key: 'segment', label: '垂直于哪条线', type: 'lineLike' },
        { key: 'name', label: '垂足名称', type: 'name', newName: true, placeholder: 'E' }
      ],
      build(values) {
        const pair = splitSegment(values.segment);
        return [{ type: 'createFoot', name: values.name, from: values.from, a: pair[0], b: pair[1] }];
      },
      preview(values) {
        return [`从 ${values.from} 向 ${values.segment} 作垂线，垂足 ${values.name}`];
      }
    },
    {
      id: 'onSeg',
      title: '创建线段动点',
      category: '动点',
      description: '在已有线段上创建一个可以滑动的点。',
      steps: [
        { key: 'name', label: '动点名称', type: 'name', newName: true, placeholder: 'P' },
        { key: 'segment', label: '所在线段', type: 'segment' }
      ],
      build(values) {
        const pair = splitSegment(values.segment);
        return [{ type: 'createDynamicPoint', name: values.name, mode: 'onSeg', a: pair[0], b: pair[1] }];
      },
      preview(values) {
        return [`动点 ${values.name} 在线段 ${values.segment} 上滑动`];
      }
    },
    {
      id: 'distance',
      title: '设置定长',
      category: '约束',
      description: '给一条有限线段设置长度，端点会按约束移动。',
      steps: [
        { key: 'segment', label: '目标线段', type: 'segment' },
        { key: 'value', label: '长度', type: 'number', positive: true, placeholder: '5，支持 √5' }
      ],
      build(values) {
        const pair = splitSegment(values.segment);
        const v = num(values.value);
        return [{ type: 'setDistance', a: pair[0], b: pair[1], value: v.value, exact: v.exact }];
      },
      preview(values) {
        return [`${values.segment} = ${values.value}`];
      }
    },
    {
      id: 'angle',
      title: '设置定角',
      category: '约束',
      description: '给三个点确定的角设置度数约束。',
      steps: [
        { key: 'a', label: '第一条边上的点', type: 'point' },
        { key: 'v', label: '角的顶点', type: 'point' },
        { key: 'b', label: '第二条边上的点', type: 'point' },
        { key: 'value', label: '角度（度）', type: 'number', positive: true, placeholder: '60' }
      ],
      build(values) {
        const v = num(values.value);
        return [{ type: 'setAngle', a: values.a, v: values.v, b: values.b, value: v.value, exact: v.exact }];
      },
      preview(values) {
        return [`∠${values.a}${values.v}${values.b} = ${values.value}°`];
      }
    },
    {
      id: 'parallel',
      title: '平行关系',
      category: '关系',
      description: '记录两条线段、直线或射线之间的平行关系。',
      steps: [
        { key: 'line1', label: '第一条线', type: 'lineLike' },
        { key: 'line2', label: '第二条线', type: 'lineLike' }
      ],
      build(values) {
        const p = splitSegment(values.line1);
        const q = splitSegment(values.line2);
        return [{ type: 'addRelation', kind: 'parallel', a: p[0], b: p[1], c: q[0], d: q[1] }];
      },
      preview(values) {
        return [`${values.line1} ∥ ${values.line2}`];
      }
    },
    {
      id: 'perpendicular',
      title: '垂直关系',
      category: '关系',
      description: '记录两条线段、直线或射线之间的垂直关系。',
      steps: [
        { key: 'line1', label: '第一条线', type: 'lineLike' },
        { key: 'line2', label: '第二条线', type: 'lineLike' }
      ],
      build(values) {
        const p = splitSegment(values.line1);
        const q = splitSegment(values.line2);
        return [{ type: 'addRelation', kind: 'perpendicular', a: p[0], b: p[1], c: q[0], d: q[1] }];
      },
      preview(values) {
        return [`${values.line1} ⊥ ${values.line2}`];
      }
    },
    {
      id: 'equalLength',
      title: '等长关系',
      category: '关系',
      description: '让两条有限线段保持相等；系统会调整第二个线段的端点。',
      steps: [
        { key: 'seg1', label: '第一条线段', type: 'segment' },
        { key: 'seg2', label: '第二条线段', type: 'segment' }
      ],
      build(values) {
        const p = splitSegment(values.seg1);
        const q = splitSegment(values.seg2);
        return [{ type: 'setEqualSegments', a: p[0], b: p[1], c: q[0], d: q[1] }];
      },
      preview(values) {
        return [`${values.seg1} = ${values.seg2}`];
      }
    },
    {
      id: 'bisector',
      title: '作角平分线',
      category: '构造',
      description: '作 ∠AVB 的内部角平分线，生成一个派生点和一条射线。',
      steps: [
        { key: 'v', label: '角的顶点', type: 'point' },
        { key: 'a', label: '第一条边上的点', type: 'point' },
        { key: 'b', label: '第二条边上的点', type: 'point' },
        { key: 'name', label: '角平分点名称', type: 'name', newName: true, placeholder: 'P' }
      ],
      build(values) {
        return [
          { type: 'createBisectorPoint', name: values.name, v: values.v, a: values.a, b: values.b, distance: 2 },
          { type: 'createRay', a: values.v, b: values.name }
        ];
      },
      preview(values) {
        return [`作 ∠${values.a}${values.v}${values.b} 的角平分射线 ${values.v}${values.name}`];
      }
    },
    {
      id: 'onCircle',
      title: '创建圆周动点',
      category: '动点',
      description: '在已有圆上创建一个可以沿圆周滑动的点。',
      steps: [
        { key: 'name', label: '动点名称', type: 'name', newName: true, placeholder: 'P' },
        { key: 'center', label: '所在圆', type: 'circle' }
      ],
      build(values) {
        const raw = String(values.center || '').split('|');
        const data = { type: 'createDynamicPoint', name: values.name, mode: 'onCircle', center: raw[0] };
        if (raw[1] !== undefined && raw[1] !== '') data.radius = Number(raw[1]);
        return [data];
      },
      preview(values) {
        const raw = String(values.center || '').split('|');
        const suffix = raw[1] !== undefined && raw[1] !== '' ? `（半径 ${raw[1]}）` : '';
        return [`动点 ${values.name} 在圆 ${raw[0]}${suffix} 上滑动`];
      }
    },
    {
      id: 'onLine',
      title: '创建直线动点',
      category: '动点',
      description: '只在已有直线上创建可滑动的点，不接受线段或射线。',
      steps: [
        { key: 'name', label: '动点名称', type: 'name', newName: true, placeholder: 'P' },
        { key: 'line', label: '所在直线', type: 'line' }
      ],
      build(values) {
        const pair = splitSegment(values.line);
        return [{ type: 'createDynamicPoint', name: values.name, mode: 'onLine', a: pair[0], b: pair[1] }];
      },
      preview(values) {
        return [`动点 ${values.name} 在直线 ${values.line} 上滑动`];
      }
    },
    {
      id: 'onRay',
      title: '创建射线动点',
      category: '动点',
      description: '只在已有射线上创建可滑动的点，不接受线段或直线。',
      steps: [
        { key: 'name', label: '动点名称', type: 'name', newName: true, placeholder: 'P' },
        { key: 'ray', label: '所在射线', type: 'ray' }
      ],
      build(values) {
        const pair = splitSegment(values.ray);
        return [{ type: 'createDynamicPoint', name: values.name, mode: 'onRay', a: pair[0], b: pair[1] }];
      },
      preview(values) {
        return [`动点 ${values.name} 在射线 ${values.ray} 上滑动`];
      }
    },
    {
      id: 'specialTriangle',
      title: '特殊三角形',
      category: '形',
      description: '选择三个已存在的点，添加直角三角形、等腰三角形、等腰直角三角形或等边三角形条件。',
      steps: [
        { key: 'shape', label: '三角形类型', type: 'select', options: () => TRIANGLE_TYPES },
        { key: 'a', label: '第一个顶点', type: 'point' },
        { key: 'b', label: '第二个顶点', type: 'point' },
        { key: 'c', label: '第三个顶点', type: 'point' }
      ],
      build(values) {
        return [{
          type: 'setShape',
          shapeType: values.shape,
          points: [values.a, values.b, values.c]
        }];
      },
      preview(values) {
        const label = (TRIANGLE_TYPES.find((x) => x.value === values.shape) || {}).label || values.shape;
        return [`${label} ${values.a}${values.b}${values.c}`];
      }
    },
    {
      id: 'quadrilateral',
      title: '常见四边形',
      category: '形',
      description: '选择四个已存在的点，添加长方形、正方形、平行四边形、菱形或梯形条件。',
      steps: [
        { key: 'shape', label: '四边形类型', type: 'select', options: () => QUADRILATERAL_TYPES },
        { key: 'a', label: '第一个顶点', type: 'point' },
        { key: 'b', label: '第二个顶点', type: 'point' },
        { key: 'c', label: '第三个顶点', type: 'point' },
        { key: 'd', label: '第四个顶点', type: 'point' }
      ],
      build(values) {
        return [{
          type: 'setShape',
          shapeType: values.shape,
          points: [values.a, values.b, values.c, values.d]
        }];
      },
      preview(values) {
        const label = (QUADRILATERAL_TYPES.find((x) => x.value === values.shape) || {}).label || values.shape;
        return [`${label} ${values.a}${values.b}${values.c}${values.d}`];
      }
    }
  ];

  const OP_MAP = new Map(OPERATIONS.map((op) => [op.id, op]));

  // 选择类步骤：只有在候选唯一时才自动填入，多个候选必须由用户明确选择
  const CHOICE_TYPES = ['point', 'segment', 'finiteSegment', 'lineLike', 'line', 'ray', 'circle', 'select'];

  function splitSegment(text) {
    const raw = String(text || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    if (raw.length !== 2) return ['', ''];
    return [raw[0], raw[1]];
  }

  // 同一次引导里必须互不相同的成对步骤（选了一条线，另一条就不该再出现）
  const MUTEX_PAIRS = {
    intersection: ['line1', 'line2'],
    parallel: ['line1', 'line2'],
    perpendicular: ['line1', 'line2'],
    equalLength: ['seg1', 'seg2']
  };

  function siblingOf(session, stepKey) {
    const pair = MUTEX_PAIRS[session && session.operation];
    if (!pair || pair.indexOf(stepKey) < 0) return null;
    return pair[0] === stepKey ? pair[1] : pair[0];
  }

  function normalizedPair(text) {
    const raw = String(text || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    return raw.length === 2 ? raw.split('').sort().join('') : raw;
  }

  function num(raw) {
    const p = GeoCore.parseNumber(raw);
    return p.ok ? p : { ok: false, value: NaN, exact: String(raw), error: p.error };
  }

  function getOperation(id) {
    return OP_MAP.get(id) || null;
  }

  function pointsOf(doc) {
    return GeoCore.pointObjects(doc || {}).map((o) => o.name).sort();
  }

  function collectLineOptions(doc, wanted) {
    const seen = new Set();
    const out = [];
    const push = (pair, label) => {
      const key = pair.slice().sort().join('');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ value: pair.join(''), label });
    };
    for (const s of GeoCore.shapeObjects(doc || {})) {
      if (s.shapeType === 'polygon') {
        const pts = (s.refs.points || []).map(GeoCore.refName);
        if (!wanted.polygon) continue;
        for (let i = 0; i < pts.length; i++) {
          push([pts[i], pts[(i + 1) % pts.length]], `线段 ${pts[i]}${pts[(i + 1) % pts.length]}`);
        }
        continue;
      }
      if (!wanted[s.shapeType]) continue;
      const names = [GeoCore.refName(s.refs.a), GeoCore.refName(s.refs.b)];
      const typeLabel = s.shapeType === 'segment' ? '线段' : s.shapeType === 'line' ? '直线' : '射线';
      push(names, `${typeLabel} ${names.join('')}`);
    }
    return out;
  }

  function finiteSegmentsOf(doc) {
    return collectLineOptions(doc, { segment: true, polygon: true });
  }

  function lineLikeOf(doc) {
    return collectLineOptions(doc, { segment: true, line: true, ray: true, polygon: true });
  }

  function linesOf(doc) {
    return collectLineOptions(doc, { line: true });
  }

  function raysOf(doc) {
    return collectLineOptions(doc, { ray: true });
  }

  function circlesOf(doc) {
    const list = GeoCore.shapeObjects(doc || []).filter((s) => s.shapeType === 'circle');
    const counts = new Map();
    for (const s of list) {
      const center = GeoCore.refName(s.refs.center);
      counts.set(center, (counts.get(center) || 0) + 1);
    }
    return list.map((s) => {
      const center = GeoCore.refName(s.refs.center);
      const r = (s.params && s.params.radius) || 0;
      // 同心圆不唯一时把半径并入取值，迫使调用方明确指定，而不是默认取第一个
      const ambiguous = (counts.get(center) || 0) > 1;
      return {
        value: ambiguous ? `${center}|${r}` : center,
        label: ambiguous ? `圆 ${center}（半径 ${r}）` : `圆 ${center}`
      };
    });
  }

  const segmentsOf = finiteSegmentsOf;

  function suggestName(doc) {
    const used = new Set(pointsOf(doc));
    for (let i = 0; i < 26; i++) {
      const n = String.fromCharCode(65 + i);
      if (!used.has(n)) return n;
    }
    return '';
  }

  function createSession(opId, doc) {
    const op = getOperation(opId);
    if (!op) return null;
    const session = {
      operation: opId,
      currentStep: 0,
      values: {},
      errors: {},
      completed: false,
      startedAt: Date.now()
    };
    for (const step of op.steps) {
      if (step.type === 'name') session.values[step.key] = suggestName(doc);
      else session.values[step.key] = '';
    }
    // 选择类步骤：唯一候选才自动填入；多个候选保持为空，避免用户没看清就构造到错误对象上
    for (const step of op.steps) {
      if (CHOICE_TYPES.indexOf(step.type) < 0) continue;
      const opts = stepOptions(step, session, doc);
      if (opts.length === 1) session.values[step.key] = opts[0].value;
    }
    return session;
  }

  function stepOptions(step, session, doc) {
    const base = baseOptions(step, session, doc);
    const sibling = session ? siblingOf(session, step.key) : null;
    if (!sibling) return base;
    const taken = normalizedPair(session.values[sibling]);
    if (!taken) return base;
    // 已选对象从当前步骤的候选里排除，避免出现"可选但必然冲突"的选项
    return base.filter((o) => normalizedPair(o.value) !== taken);
  }

  function baseOptions(step, session, doc) {
    if (step.type === 'point') {
      return pointsOf(doc).map((n) => ({ value: n, label: `点 ${n}` }));
    }
    if (step.type === 'segment' || step.type === 'finiteSegment') {
      return finiteSegmentsOf(doc);
    }
    if (step.type === 'lineLike') {
      return lineLikeOf(doc);
    }
    if (step.type === 'line') {
      return linesOf(doc);
    }
    if (step.type === 'ray') {
      return raysOf(doc);
    }
    if (step.type === 'circle') {
      return circlesOf(doc);
    }
    if (step.type === 'select' && typeof step.options === 'function') {
      return step.options(session, doc);
    }
    return [];
  }

  function validateStep(step, value, session, doc) {
    const v = value == null ? '' : String(value).trim();
    if (!v) {
      if (step.optional) return null;
      return `请填写${step.label}`;
    }
    const sibling = siblingOf(session, step.key);
    if (sibling) {
      const taken = normalizedPair(session.values[sibling]);
      if (taken && normalizedPair(v) === taken) return '两条线不能相同，请选择另一条';
    }
    if (step.type === 'name') {
      const name = v.toUpperCase();
      if (!/^[A-Z]$/.test(name)) return '点名必须是单个字母 A–Z';
      if (step.newName && pointsOf(doc).includes(name)) return `点 ${name} 已存在，请换一个名字`;
      return null;
    }
    if (step.type === 'number') {
      const p = GeoCore.parseNumber(v);
      if (!p.ok) return p.error || '数值无法解析';
      if (step.positive && !(p.value > 0)) return '数值必须大于 0';
      return null;
    }
    if (step.type === 'point') {
      if (!pointsOf(doc).includes(v.toUpperCase())) return `点 ${v} 不存在`;
      return null;
    }
    if (step.type === 'segment' || step.type === 'finiteSegment' ||
      step.type === 'lineLike' || step.type === 'line' || step.type === 'ray' ||
      step.type === 'circle') {
      const opts = stepOptions(step, session, doc);
      if (!opts.some((o) => o.value === v.toUpperCase())) return `对象 ${v} 不存在或类型不符`;
      return null;
    }
    if (step.type === 'select') {
      const opts = stepOptions(step, session, doc);
      if (!opts.some((o) => o.value === v)) return `选项 ${v} 不合法`;
      return null;
    }
    return null;
  }

  function validateSession(session, doc) {
    const op = getOperation(session.operation);
    if (!op) return { ok: false, error: '未知的引导操作' };
    for (let i = 0; i < op.steps.length; i++) {
      const step = op.steps[i];
      const err = validateStep(step, session.values[step.key], session, doc);
      if (err) return { ok: false, error: err, stepIndex: i };
    }
    if (op.id === 'segment' || op.id === 'line' || op.id === 'ray') {
      if (session.values.a === session.values.b) return { ok: false, error: '两个端点不能相同', stepIndex: 1 };
    }
    if (op.id === 'triangle' || op.id === 'specialTriangle') {
      const { a, b, c } = session.values;
      if (new Set([a, b, c]).size !== 3) return { ok: false, error: '三个顶点不能重复', stepIndex: op.id === 'triangle' ? 2 : 3 };
    }
    if (op.id === 'quadrilateral') {
      const { a, b, c, d } = session.values;
      if (new Set([a, b, c, d]).size !== 4) return { ok: false, error: '四个顶点不能重复', stepIndex: 4 };
    }
    if (op.id === 'angle') {
      const { a, v, b } = session.values;
      if (new Set([a, v, b]).size !== 3) return { ok: false, error: '角的三个点不能重复', stepIndex: 2 };
    }
    if (op.id === 'parallel' || op.id === 'perpendicular') {
      const p1 = splitSegment(session.values.line1).slice().sort().join('');
      const p2 = splitSegment(session.values.line2).slice().sort().join('');
      if (p1 === p2) return { ok: false, error: '两条线不能相同', stepIndex: 1 };
    }
    if (op.id === 'intersection') {
      const p1 = splitSegment(session.values.line1).slice().sort().join('');
      const p2 = splitSegment(session.values.line2).slice().sort().join('');
      if (p1 === p2) return { ok: false, error: '两条线不能相同', stepIndex: 1 };
    }
    if (op.id === 'equalLength') {
      const p1 = splitSegment(session.values.seg1).slice().sort().join('');
      const p2 = splitSegment(session.values.seg2).slice().sort().join('');
      if (p1 === p2) return { ok: false, error: '两条线段不能相同', stepIndex: 1 };
    }
    if (op.id === 'bisector') {
      const { v, a, b, name } = session.values;
      if (new Set([v, a, b]).size !== 3) return { ok: false, error: '角的三个点不能重复', stepIndex: 2 };
      if ([v, a, b].includes(name)) return { ok: false, error: '角平分点不能与角的点重名', stepIndex: 3 };
    }
    return { ok: true };
  }

  function build(session, doc) {
    const op = getOperation(session.operation);
    if (!op) return { ok: false, error: '未知的引导操作' };
    const check = validateSession(session, doc);
    if (!check.ok) return check;
    try {
      const actions = op.build(session.values, doc);
      return { ok: true, actions, preview: op.preview ? op.preview(session.values, doc) : [] };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  function next(session, doc) {
    const op = getOperation(session.operation);
    if (!op) return { ok: false, error: '未知的引导操作' };
    const step = op.steps[session.currentStep];
    const err = validateStep(step, session.values[step.key], session, doc);
    if (err) {
      session.errors[step.key] = err;
      return { ok: false, error: err, stepIndex: session.currentStep };
    }
    delete session.errors[step.key];
    if (session.currentStep < op.steps.length - 1) session.currentStep++;
    return { ok: true, atLast: session.currentStep === op.steps.length - 1 };
  }

  function prev(session) {
    if (session.currentStep > 0) session.currentStep--;
    return { ok: true };
  }

  function setValue(session, key, value) {
    // 与已选对象重复时拒绝这次赋值，保留先前的有效选择
    const sibling = siblingOf(session, key);
    const mine = normalizedPair(value);
    if (sibling && mine && normalizedPair(session.values[sibling]) === mine) {
      session.values[key] = '';
      session.errors[key] = '两条线不能相同，请选择另一条';
      return;
    }
    session.values[key] = value;
    delete session.errors[key];
  }

  function progress(session) {
    const op = getOperation(session.operation);
    if (!op) return null;
    return {
      index: session.currentStep,
      total: op.steps.length,
      step: op.steps[session.currentStep],
      operation: op
    };
  }

  function isLastStep(session) {
    const op = getOperation(session.operation);
    return !!op && session.currentStep === op.steps.length - 1;
  }

  return {
    OPERATIONS,
    getOperation,
    createSession,
    stepOptions,
    validateStep,
    validateSession,
    build,
    next,
    prev,
    setValue,
    progress,
    isLastStep,
    suggestName,
    pointsOf,
    segmentsOf,
    finiteSegmentsOf,
    lineLikeOf,
    linesOf,
    raysOf,
    circlesOf,
    TRIANGLE_TYPES,
    QUADRILATERAL_TYPES
  };
});
