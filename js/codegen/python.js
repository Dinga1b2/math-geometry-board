/* NL2Geometry Python 代码生成器：只读取 GeometryDocument，输出独立可运行程序 */
(function (root, factory) {
  const api = factory(root.GeoCore || (typeof require === 'function' ? require('../core/geo-core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoPython = api;
})(typeof window !== 'undefined' ? window : globalThis, function (GeoCore) {
  'use strict';

  function pyNum(v) {
    if (!Number.isFinite(v)) return '0.0';
    if (Object.is(v, -0)) return '0.0';
    if (Number.isInteger(v)) return `${v}.0`;
    const s = Number(v.toPrecision(12)).toString();
    if (/e/i.test(s)) return s;
    return s;
  }

  function pyStr(s) {
    return JSON.stringify(String(s == null ? '' : s));
  }

  function varName(id) {
    const name = String(id || '').replace(/^p:/, '');
    return /^[A-Z]$/.test(name) ? name : null;
  }

  function refVar(point, key) {
    return varName(point.refs && point.refs[key]);
  }

  function pointFormula(point, positions) {
    const p = point.params || {};
    const ref = (k) => refVar(point, k);
    const t = point.pointType;
    const r = (k) => ref(k) || 'None';
    if (t === 'fixed' || t === 'free' || !t) {
      if (GeoCore.isNum(p.x) && GeoCore.isNum(p.y)) {
        return `(${pyNum(p.x)}, ${pyNum(p.y)})`;
      }
    } else if (t === 'onSeg' || t === 'onLine' || t === 'onRay') {
      const a = r('a');
      const b = r('b');
      return `(${a}[0] + ${pyNum(p.t || 0)} * (${b}[0] - ${a}[0]), ${a}[1] + ${pyNum(p.t || 0)} * (${b}[1] - ${a}[1]))`;
    } else if (t === 'onCircle') {
      const c = r('center');
      return `(${c}[0] + ${pyNum(p.radius)} * math.cos(${pyNum(p.theta)}), ${c}[1] + ${pyNum(p.radius)} * math.sin(${pyNum(p.theta)}))`;
    } else if (t === 'mid') {
      const a = r('a');
      const b = r('b');
      return `((${a}[0] + ${b}[0]) / 2.0, (${a}[1] + ${b}[1]) / 2.0)`;
    } else if (t === 'inter') {
      return `_line_intersection(${r('a')}, ${r('b')}, ${r('c')}, ${r('d')})`;
    } else if (t === 'foot') {
      return `_foot(${r('from')}, ${r('a')}, ${r('b')})`;
    } else if (t === 'bisectorPt') {
      return `_angle_bisector_point(${r('v')}, ${r('a')}, ${r('b')}, ${pyNum(p.distance || 2)})`;
    } else if (t === 'dist') {
      const c = r('center');
      return `(${c}[0] + ${pyNum(p.radius)} * math.cos(${pyNum(p.theta)}), ${c}[1] + ${pyNum(p.radius)} * math.sin(${pyNum(p.theta)}))`;
    } else if (t === 'anglePt') {
      const v = r('v');
      const q = r('p');
      return `(${v}[0] + ${pyNum(p.r)} * math.cos(math.atan2(${q}[1] - ${v}[1], ${q}[0] - ${v}[0]) + ${pyNum(p.side || 1)} * ${pyNum(p.angle)}), ` +
        `${v}[1] + ${pyNum(p.r)} * math.sin(math.atan2(${q}[1] - ${v}[1], ${q}[0] - ${v}[0]) + ${pyNum(p.side || 1)} * ${pyNum(p.angle)}))`;
    } else if (t === 'equalSegPt') {
      const a = r('a');
      const b = r('b');
      const c = r('c');
      return `(${c}[0] + _dist(${a}, ${b}) * math.cos(${pyNum(p.theta)}), ${c}[1] + _dist(${a}, ${b}) * math.sin(${pyNum(p.theta)}))`;
    } else if (t === 'equalArcPt') {
      return `_equal_arc_point(${r('center')}, ${r('a')}, ${r('b')}, ${r('c')}, ${pyNum(p.radius)}, ${pyNum(p.side || 1)})`;
    } else if (t === 'thales') {
      const a = r('a');
      const c = r('c');
      const phi = pyNum(p.phi);
      return `(((${a}[0] + ${c}[0]) / 2.0) + _dist(${a}, ${c}) / 2.0 * math.cos(${phi}), ` +
        `((${a}[1] + ${c}[1]) / 2.0) + _dist(${a}, ${c}) / 2.0 * math.sin(${phi}))`;
    } else if (t === 'isoPt') {
      const a = r('a');
      const b = r('b');
      const phi = pyNum(p.phi);
      return `(${a}[0] + _dist(${a}, ${b}) * math.cos(${phi}), ${a}[1] + _dist(${a}, ${b}) * math.sin(${phi}))`;
    } else if (t === 'isoRightC') {
      const a = r('a');
      const b = r('b');
      const sign = pyNum(p.sign || 1);
      return `(${a}[0] - ${sign} * (${b}[1] - ${a}[1]), ${a}[1] + ${sign} * (${b}[0] - ${a}[0]))`;
    } else if (t === 'equiPt') {
      const a = r('a');
      const b = r('b');
      const sign = pyNum(p.sign || 1);
      return `_rotate_about(${b}, ${a}, ${sign} * math.pi / 3.0)`;
    } else if (t === 'rectD' || t === 'rtrapD') {
      return `_offset_perp(${r('a')}, ${r('b')}, ${pyNum(p.h)})`;
    } else if (t === 'rectC' || t === 'paraC' || t === 'rhombusC') {
      const a = r('a');
      const b = r('b');
      const d = r('d');
      return `(${b}[0] + ${d}[0] - ${a}[0], ${b}[1] + ${d}[1] - ${a}[1])`;
    } else if (t === 'squareD' || t === 'squareC') {
      const a = r('a');
      const b = r('b');
      const sign = pyNum(p.sign || 1);
      const base = t === 'squareD' ? a : b;
      return `(${base}[0] - ${sign} * (${b}[1] - ${a}[1]), ${base}[1] + ${sign} * (${b}[0] - ${a}[0]))`;
    } else if (t === 'rhombusD') {
      const a = r('a');
      const b = r('b');
      const phi = pyNum(p.phi);
      return `(${a}[0] + _dist(${a}, ${b}) * math.cos(${phi}), ${a}[1] + _dist(${a}, ${b}) * math.sin(${phi}))`;
    } else if (t === 'trapC' || t === 'rtrapC') {
      const a = r('a');
      const b = r('b');
      const d = r('d');
      return `(${d}[0] + ${pyNum(p.k)} * (${b}[0] - ${a}[0]), ${d}[1] + ${pyNum(p.k)} * (${b}[1] - ${a}[1]))`;
    } else if (t === 'isoTrapD' || t === 'isoTrapC') {
      const a = r('a');
      const b = r('b');
      const h = pyNum(p.h);
      const k = pyNum(p.k);
      if (t === 'isoTrapD') {
        return `_iso_trap_d(${a}, ${b}, ${h}, ${k})`;
      }
      return `_iso_trap_c(${a}, ${b}, ${h}, ${k})`;
    }
    if (positions && positions[point.name] &&
      GeoCore.isNum(positions[point.name].x) && GeoCore.isNum(positions[point.name].y)) {
      return `(${pyNum(positions[point.name].x)}, ${pyNum(positions[point.name].y)})`;
    }
    return '(0.0, 0.0)';
  }

  function sortPoints(points) {
    const byId = new Map(points.map((p) => [p.id, p]));
    const done = new Set();
    const order = [];
    let guard = 0;
    while (order.length < points.length && guard++ < points.length * 4) {
      let progressed = false;
      for (const p of points) {
        if (done.has(p.id)) continue;
        const deps = Object.values(p.refs || {}).filter((r) => varName(r));
        if (deps.every((d) => done.has(d))) {
          done.add(p.id);
          order.push(p);
          progressed = true;
        }
      }
      if (!progressed) break;
    }
    for (const p of points) {
      if (!done.has(p.id)) order.push(p);
    }
    return order;
  }

  function generate(doc, options) {
    const opts = options || {};
    const positions = opts.positions || {};
    const objects = (doc && doc.objects) || [];
    const points = objects.filter((o) => o.kind === 'point' && varName(o.id));
    const ordered = sortPoints(points);
    const lines = [];
    const push = (s) => lines.push(s || '');

    push('# -*- coding: utf-8 -*-');
    push(`# 由 NL2Geometry ${GeoCore.VERSION} 根据几何模型自动生成`);
    push('# 该程序不依赖网页，可直接运行：python geometry.py');
    push('import os');
    push('import sys');
    push('import math');
    push('import matplotlib');
    push('if not os.environ.get("MPLBACKEND") and sys.platform != "win32" and sys.platform != "darwin" and not os.environ.get("DISPLAY"):');
    push('    matplotlib.use("Agg")');
    push('import matplotlib.pyplot as plt');
    push('from matplotlib import font_manager as _font_manager');
    push('');
    push('def _pick_cjk_font():');
    push('    candidates = [');
    push('        "Microsoft YaHei", "Microsoft JhengHei", "SimHei", "DengXian",');
    push('        "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei",');
    push('        "Arial Unicode MS", "PingFang SC", "Heiti SC", "Songti SC"');
    push('    ]');
    push('    try:');
    push('        available = {font.name for font in _font_manager.fontManager.ttflist}');
    push('    except Exception:');
    push('        return None');
    push('    for name in candidates:');
    push('        if name in available:');
    push('            return name');
    push('    # 不同发行版的字体命名差异较大：退化为关键字模糊匹配，尽量找到一个可用中文字体');
    push('    keywords = ("YaHei", "SimHei", "DengXian", "Noto Sans CJK", "Source Han",');
    push('                "WenQuanYi", "Arial Unicode", "PingFang", "Heiti SC", "Songti SC")');
    push('    for keyword in keywords:');
    push('        for name in sorted(available):');
    push('            if keyword.lower() in name.lower():');
    push('                return name');
    push('    return None');
    push('');
    push('CJK_FONT = _pick_cjk_font()');
    push('plt.rcParams["font.family"] = "sans-serif"');
    push('plt.rcParams["font.sans-serif"] = ([CJK_FONT] if CJK_FONT else []) + ["DejaVu Sans"]');
    push('plt.rcParams["axes.unicode_minus"] = False');
    push('');
    push('def _dist(p, q):');
    push('    return math.hypot(q[0] - p[0], q[1] - p[1])');
    push('');
    push('');
    push('def _foot(p, a, b):');
    push('    dx, dy = b[0] - a[0], b[1] - a[1]');
    push('    den = dx * dx + dy * dy');
    push('    if den <= 1e-12:');
    push('        return (a[0], a[1])');
    push('    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / den');
    push('    return (a[0] + t * dx, a[1] + t * dy)');
    push('');
    push('');
    push('def _angle_bisector_point(v, a, b, distance):');
    push('    ax, ay = a[0] - v[0], a[1] - v[1]');
    push('    bx, by = b[0] - v[0], b[1] - v[1]');
    push('    la, lb = math.hypot(ax, ay), math.hypot(bx, by)');
    push('    if la <= 1e-12 or lb <= 1e-12:');
    push('        return (v[0], v[1])');
    push('    dx, dy = ax / la + bx / lb, ay / la + by / lb');
    push('    length = math.hypot(dx, dy)');
    push('    if length <= 1e-12:');
    push('        return (v[0], v[1])');
    push('    return (v[0] + distance * dx / length, v[1] + distance * dy / length)');
    push('');
    push('');
    push('def _line_intersection(a, b, c, d):');
    push('    rx, ry = b[0] - a[0], b[1] - a[1]');
    push('    sx, sy = d[0] - c[0], d[1] - c[1]');
    push('    den = rx * sy - ry * sx');
    push('    if abs(den) <= 1e-12:');
    push('        raise ValueError("两条直线平行或重合，没有唯一交点")');
    push('    t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den');
    push('    return (a[0] + t * rx, a[1] + t * ry)');
    push('');
    push('');
    push('def _rotate_about(p, center, angle):');
    push('    x, y = p[0] - center[0], p[1] - center[1]');
    push('    ca, sa = math.cos(angle), math.sin(angle)');
    push('    return (center[0] + x * ca - y * sa, center[1] + x * sa + y * ca)');
    push('');
    push('');
    push('def _offset_perp(a, b, h):');
    push('    dx, dy = b[0] - a[0], b[1] - a[1]');
    push('    length = math.hypot(dx, dy)');
    push('    if length <= 1e-12:');
    push('        return (a[0], a[1])');
    push('    return (a[0] - dy / length * h, a[1] + dx / length * h)');
    push('');
    push('');
    push('def _equal_arc_point(o, a, b, c, radius, side):');
    push('    ta = math.atan2(a[1] - o[1], a[0] - o[0])');
    push('    tb = math.atan2(b[1] - o[1], b[0] - o[0])');
    push('    tc = math.atan2(c[1] - o[1], c[0] - o[0])');
    push('    delta = (tb - ta + math.pi) % (2 * math.pi) - math.pi');
    push('    td = tc + side * abs(delta)');
    push('    return (o[0] + radius * math.cos(td), o[1] + radius * math.sin(td))');
    push('');
    push('');
    push('def _iso_trap_d(a, b, h, k):');
    push('    dx, dy = b[0] - a[0], b[1] - a[1]');
    push('    length = math.hypot(dx, dy)');
    push('    if length <= 1e-12:');
    push('        return (a[0], a[1])');
    push('    s = (1 - k) / 2.0');
    push('    return (a[0] + s * dx - dy / length * h, a[1] + s * dy + dx / length * h)');
    push('');
    push('');
    push('def _iso_trap_c(a, b, h, k):');
    push('    dx, dy = b[0] - a[0], b[1] - a[1]');
    push('    length = math.hypot(dx, dy)');
    push('    if length <= 1e-12:');
    push('        return (b[0], b[1])');
    push('    s = (1 - k) / 2.0');
    push('    return (b[0] - s * dx - dy / length * h, b[1] - s * dy + dx / length * h)');
    push('');
    push('');
    push('def build():');
    push('    # ---------------- 点 ----------------');
    for (const p of ordered) {
      const formula = pointFormula(p, positions);
      const exact = p.params && (p.params.exactX || p.params.exactY)
        ? `  # (${p.params.exactX || pyNum(p.params.x)}, ${p.params.exactY || pyNum(p.params.y)})`
        : '';
      push(`    ${p.name} = ${formula}${exact}`);
    }
    push('');
    push('    points = [' + ordered.map((p) => p.name).join(', ') + ']');
    push('    if points:');
    push('        xs = [p[0] for p in points]');
    push('        ys = [p[1] for p in points]');
    push('        span = max(max(xs) - min(xs), max(ys) - min(ys), 2.0) * 2.0');
    push('    else:');
    push('        span = 6.0');
    push('');
    push('    fig, ax = plt.subplots(figsize=(7, 6))');
    push('    ax.set_aspect("equal", adjustable="box")');
    if (doc && doc.metadata && doc.metadata.name) {
      const title = String(doc.metadata.name);
      if (/^[\x00-\x7F]*$/.test(title)) {
        push(`    ax.set_title(${pyStr(title)})`);
      } else {
        push(`    ax.set_title(${pyStr(title)} if CJK_FONT else "NL2Geometry")`);
      }
    }
    if (!doc || !doc.settings || doc.settings.axes !== false) {
      push('    ax.axhline(0, color="#94a3b8", linewidth=1.0, zorder=0)');
      push('    ax.axvline(0, color="#94a3b8", linewidth=1.0, zorder=0)');
      push('    ax.set_xlabel("x")');
      push('    ax.set_ylabel("y")');
    }
    if (doc && doc.settings && doc.settings.grid) {
      push('    ax.grid(True, color="#e9eef4", linewidth=0.8)');
    }
    push('');
    push('    # ---------------- 图形 ----------------');
    for (const s of objects.filter((o) => o.kind === 'shape')) {
      const color = pyStr(GeoCore.normalizeColor(s.color));
      if (s.shapeType === 'circle') {
        const c = varName(s.refs.center);
        const r = s.params && GeoCore.isNum(s.params.radius) ? s.params.radius : 0;
        push(`    ax.add_patch(plt.Circle(${c}, ${pyNum(r)}, fill=False, color=${color}, linewidth=1.8, zorder=2))`);
        push(`    ax.plot([${c}[0]], [${c}[1]], marker="o", color=${color}, markersize=4, zorder=4)`);
        continue;
      }
      if (s.shapeType === 'polygon') {
        const names = (s.refs.points || []).map(varName).filter(Boolean);
        if (names.length < 2) continue;
        const xs = names.map((n) => `${n}[0]`).join(', ');
        const ys = names.map((n) => `${n}[1]`).join(', ');
        push(`    ax.plot([${xs}, ${names[0]}[0]], [${ys}, ${names[0]}[1]], color=${color}, linewidth=1.8, zorder=2)`);
        continue;
      }
      const a = varName(s.refs.a);
      const b = varName(s.refs.b);
      if (!a || !b) continue;
      if (s.shapeType === 'segment') {
        push(`    ax.plot([${a}[0], ${b}[0]], [${a}[1], ${b}[1]], color=${color}, linewidth=1.8, zorder=2)`);
      } else if (s.shapeType === 'line') {
        push(`    _dx, _dy = ${b}[0] - ${a}[0], ${b}[1] - ${a}[1]`);
        push('    _len = math.hypot(_dx, _dy) or 1.0');
        push('    _ux, _uy = _dx / _len, _dy / _len');
        push(`    ax.plot([${a}[0] - span * _ux, ${a}[0] + span * _ux], [${a}[1] - span * _uy, ${a}[1] + span * _uy], color=${color}, linewidth=1.6, zorder=2)`);
      } else if (s.shapeType === 'ray') {
        push(`    _dx, _dy = ${b}[0] - ${a}[0], ${b}[1] - ${a}[1]`);
        push('    _len = math.hypot(_dx, _dy) or 1.0');
        push('    _ux, _uy = _dx / _len, _dy / _len');
        push(`    ax.plot([${a}[0], ${a}[0] + span * _ux], [${a}[1], ${a}[1] + span * _uy], color=${color}, linewidth=1.6, zorder=2)`);
      }
    }
    push('');
    push('    # ---------------- 点与标签 ----------------');
    for (const p of ordered) {
      const color = pyStr(GeoCore.normalizeColor(p.color));
      push(`    ax.plot([${p.name}[0]], [${p.name}[1]], marker="o", color=${color}, markersize=4.5, zorder=5)`);
      if (!doc || !doc.settings || doc.settings.showLabels !== false) {
        push(`    ax.annotate(${pyStr(p.name)}, (${p.name}[0], ${p.name}[1]), textcoords="offset points", xytext=(6, 6), fontsize=10, color=${color})`);
      }
    }
    push('');
    push('    ax.margins(0.12)');
    push('    fig.tight_layout()');
    push('    fig.canvas.draw()');
    push('    return fig, ax');
    push('');
    push('');
    push('def main():');
    push('    fig, ax = build()');
    push('    if matplotlib.get_backend().lower() == "agg":');
    push('        return fig, ax');
    push('    plt.show()');
    push('');
    push('');
    push('if __name__ == "__main__":');
    push('    main()');
    push('');
    if (doc && doc.constraints && doc.constraints.length) {
      const comments = ['', '# 几何约束（用于说明，不改变绘图公式）：'];
      for (const c of doc.constraints) {
        const label = c.label || c.type;
        comments.push(`# - ${label}`);
      }
      lines.splice(4, 0, ...comments);
    }
    return lines.join('\n');
  }

  return { generate, pyNum, pyStr };
});
