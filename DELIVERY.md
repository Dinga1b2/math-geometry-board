# NL2Geometry 第四阶段交付说明

## 1. 修改文件清单

### 核心执行与验证

- `js/core/action-engine.js`：内置批量 Schema 预验证、未知类型检查、默认原子事务。
- `js/core/action-schema.js`：完整参数/语义校验，普通 legacy 拒绝。
- `js/core/dsl.js`：中文/等式命令显式编译，普通输入不再产生 legacy，新增旧项目迁移编译。
- `js/core/geometry-validator.js`：统一容差、局部坐标面积计算、极小圆半径检查。
- `js/core/geo-core.js`：导出统一 `TOLERANCE` 容差表。

### 应用层

- `js/app.js`：Validator 接入、验证面板、拖动验证、入口统一。
- `js/app/ui-meta.js`、`js/app/presets.js`、`js/app/exact-number.js`：应用数据与纯函数拆分。
- `js/history/history.js`：历史栈、撤销重做、拖动手势。
- `js/storage/storage.js`：自动保存、读取、清理与下载工具。
- `index.html`、`css/style.css`：验证面板与模块加载。
- `js/codegen/python.js`：中文字体探测回退、无显示环境 Agg 回退、渲染前诊断。

### 测试与交付

- `tests/`：新增历史、存储、边界、Action Engine、legacy 收紧、入口一致性等测试。
- `package.json`、`package-lock.json`、`TESTING.md`、`.gitignore`。
- `tests/run-unit.js`、`tests/run-all.js`、`tests/verify-python.js`。

## 2. 当前架构

```text
index.html
├── js/core
│   ├── geo-core.js            数学、精确数、GeometryDocument
│   ├── geometry-solver.js     共享坐标求解
│   ├── geometry-validator.js  数学验证
│   ├── action-schema.js       参数与语义预验证
│   ├── action-engine.js       唯一执行事务入口
│   └── dsl.js                 命令解析与显式 Action 编译
├── js/nl
│   ├── nl-parser.js           自然语言中间语义
│   └── nl-actions.js          自然语言 → 标准 Action
├── js/guide/guide.js          引导构造 → 标准 Action
├── js/intelligence            推荐与规则
├── js/codegen/python.js       Python 绘图生成
├── js/doc/handout.js          讲义导出
├── js/practice/practice.js    练习模式
├── js/app
│   ├── ui-meta.js             颜色、点类型、图形名称
│   ├── presets.js             内置示例与搜索
│   └── exact-number.js        精确数解析
├── js/history/history.js      历史与拖动手势
├── js/storage/storage.js      自动保存与下载
└── js/app.js                  UI、画布、事件与应用状态
```

## 3. Action 执行流程

```text
命令 / 引导 / 自然语言 / 画布
              │
              ▼
        标准 Action 列表
              │
              ▼
        Action Engine
    ├─ Schema 批量预验证
    ├─ Action 格式与处理器注册检查
    └─ 按执行顺序模拟依赖
              │
              ▼
        获取快照（预验证后）
              │
              ▼
        原子事务执行
              │
      成功提交 / 失败回滚
              │
              ▼
        Geometry State
              │
              ▼
        Geometry Solver
              │
              ▼
       Geometry Validator
              │
              ▼
        Validation State
              │
              ▼
          UI 与 SVG
```

## 4. Geometry Validator 接入

- 每次 Action 批次成功并改变几何后自动验证。
- 拖动过程约 140ms 节流验证，拖动结束通过 `movePoint` Action 完整验证。
- 撤销、重做、历史回退、项目导入、新建项目、页面恢复自动保存后重新验证。
- 属性面板展示状态、错误数、警告数、具体问题与涉及对象，可点击定位。
- UI 不重新计算数学状态，只读取 `validationState`。

## 5. legacy 兼容策略

- 普通 DSL 不产生 `legacy`：未知命令、非法等式、未知中文命令直接报错。
- `Action Schema` 拒绝普通 legacy Action。
- 旧项目迁移入口 `loadProjectData({ commands })`：
  1. 识别旧格式。
  2. `GeoDSL.compileLegacyCommands()` 编译为标准 Action。
  3. Schema 预验证。
  4. 原子执行。
- 迁移 Action 标记 `source: "legacy"`、`compat: "legacy-migration"`。
- 迁移失败恢复原状态，不污染当前项目。

## 6. 浏览器测试环境

- `npm install` 只安装 `playwright-core`。
- 复用本机 Microsoft Edge；非默认路径设置 `EDGE_PATH`。
- `npm test` 运行单元、Python 诊断、DSL 集成、浏览器 E2E。
- 缺少依赖或浏览器时退出码为 `2`，跳过不计为通过。

## 7. 完整测试结果

| 测试 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| 单元测试（17 个套件） | 172 | 0 | 0 |
| DSL 集成测试 | 35 | 0 | 0 |
| 浏览器 E2E | 122 | 0 | 0 |
| 合计 | 329 | 0 | 0 |

`npm test` 四部分结果均为 `pass`。

## 8. Python 独立运行结果

- 解释器：Python 3.13.2
- Matplotlib：3.10.8
- 中文字体：Microsoft YaHei、SimHei
- 语法检查：PASS
- 独立运行：PASS
- stderr：空

生成代码已加入：

- 可用中文字体探测与 `DejaVu Sans` 回退。
- 无显示环境自动使用 `Agg` 后端。
- 渲染前 `fig.canvas.draw()`，让绘制问题在构建阶段暴露。
- 无界面后端下 `main()` 返回 `(fig, ax)`，避免 `plt.show()` 警告。

## 9. 尚未解决

- 普通用户输入中仍可能存在极少数未覆盖的旧写法，只能通过旧项目迁移入口处理。
- Validator 没有“圆与圆交点”Action，相关关系测试直接覆盖 GeoCore 算法。
- E2E 依赖 Windows + Microsoft Edge，尚未配置 CI。
- `app.js` 仍约 7500 行，渲染、事件与面板逻辑尚未拆分。
- 拖动验证使用固定 140ms 节流，未按文档规模自适应。

## 10. 下一阶段建议

1. 拆分 `renderer`、属性面板与画布事件处理。
2. 增加圆与圆、直线与圆交点的标准 Action 与验证。
3. 配置 GitHub Actions 或其他 CI，安装浏览器并运行 `npm test`。
4. 增加大文档性能测试与自适应验证节流。
5. 继续减少 legacy 迁移覆盖面，最终只保留项目格式迁移。
