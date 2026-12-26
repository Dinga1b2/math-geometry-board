# NL2Geometry v2.1.1 交付说明

- 版本：2.1.1
- 生成日期：2026-12-26
- 权威源目录：本交付包根目录（与 `DELIVERY.md` 同级）
- 正式发布包：`release/nl2geometry-v2.1.1.zip`（不入库，由 `npm run package` 生成）
- 运行方式：解压后双击 `index.html`，无需安装、无需联网、无需服务端。

## 1. 版本关系与 v2.1.1 说明

- `v2.1.0` 标签保留在提交 `8736bb441085ba3de7d5f497b78bf9f15fcd45f2`（`release: NL2Geometry v2.1.0`），不移动、不删除。
- 后续合并提交 `d48672a4f897dc5d673b7dc1959d19ef8e45d915`（`merge: 合并 GitHub 初始提交`）引入了 `LICENSE`（MIT）。
- `v2.1.1` 是**完整交付版本**：在 `d48672a` 基础上补充根目录 `README.md`、更新 `DELIVERY.md`/`TESTING.md` 并将 `package.json`、`package-lock.json` 版本统一为 `2.1.1`。本文件随 `release: NL2Geometry v2.1.1 delivery` 提交一并进入仓库；最终提交哈希以仓库 `git log -1` 为准。
- `v2.1.1` 不改变几何求解、验证、ActionEngine、工具箱或界面功能代码；功能与缺陷修复内容与 `v2.1.0` 相同。

### v2.1.0 引入的功能与修复（v2.1.1 完整包含）

本版本在 v2.0.0 工程基线与 Phase A–D1.2 之上，重点完成可视化工具箱及其发布前安全/一致性修复：

| 领域 | 变更 |
|---|---|
| 可视化工具箱 | 新增「可视化构造工具箱」模块（`js/toolbox/toolbox.js`）：14 个工具的步骤校验、统一 Action 生成、预览/确认/取消、沙箱预演（P2-4）。 |
| 授权与缓存一致性 | P1-1：授权绑定 `PreviewBinding` 深度比对（会话/工具/参数/模型令牌/Action/版本 epoch），过期回调拒绝；P2-1：单次构建+单次预演、确认复用缓存；P3-A：`toolboxState()` 深拷贝隔离与预检 Action 快照独立保护。 |
| 载入安全 | 新增统一项目校验 `validateSnapshot` / `validateDocument` 语义扩展 / `compareDocumentSnapshot`；`loadProjectData`、`restoreAutosave`、`importLegacyProject` 采用事务式载入，校验先于提交、失败零污染、异常回滚。 |
| 迁移完整性 | `documentToSnapshot` 显式映射全部规范约束类型；规范字段优先于 `legacy`；特殊 `shapeType` 文档统一迁移为 `polygon + shapeType`。 |
| 输入与状态保护 | `movePoint.patch` 白名单/数值有限性/类型与依赖不可变校验；颜色字段格式校验与载入归一化（拒非法颜色注入）；shape 条件 `meta` 按 `buildConditionMarks` 契约校验；`marks/extraAngles` 条目结构与点引用校验。 |
| 持久化语义 | `getDocument()` 纯读取不修改 `meta.updatedAt`；仅真实项目变更/历史操作更新时间；自动保存在 `pagehide/beforeunload/visibilitychange(hidden)` 前 `flush()` 挂起修改。 |
| 精确比较 | `actionsEqual` 结构化比较（忽略对象键序、保留数组顺序、严格类型）；`valuesSnapshot` 保留原始类型（区分 5 / "5" / null / "" / 布尔）。 |
| 错误分类 | 预演/构建失败按结构化来源分类：`unsupported` / `construction-failure` / `geometry-conflict` / `geometry-unresolved` / `geometry-error` / `error`，异常不再误报为 `unsupported`。 |

未改动：几何求解算法与验证容差策略、现有 DSL/NL/Guide/Canvas 构造语义、ActionEngine 原子事务协议。

## 2. 运行要求

- **浏览器运行**：解压后以 `file://` 直接打开 `index.html`（或通过任意静态服务）。无外部 CDN、字体或网络请求依赖，可完全离线运行。
- **Node（仅测试与打包）**：`engines.node >= 20`；`.npmrc` 启用 `engine-strict=true`，低于要求会在 `npm install` 阶段被拒绝。
- **开发依赖**：仅 `playwright-core@1.65.2`（测试复用本机 Microsoft Edge，不下载 Chromium）。
- **Python（仅测试导出的绘图程序）**：Python >= 3.9 且安装 `requirements.txt` 中的 `matplotlib>=3.5,<4`；详见 `TESTING.md`。

## 3. 源码基线与发布流程

- 仓库：`math-geometry-board/.git`，分支 `main`。
- 历史基线：
  - `v2.1.0` 标签：`8736bb4`（`release: NL2Geometry v2.1.0`）；
  - `d48672a`（`merge: 合并 GitHub 初始提交`，引入 `LICENSE`）；
  - `v2.1.1` 交付提交（含 `README.md`、本 `DELIVERY.md`、`TESTING.md` 更新与版本号 `2.1.1`）。
- 正式发布流程（必须在已提交的干净工作树执行）：
  1. 确认 `git status --porcelain` 为空；
  2. `npm test`；
  3. `npm run package`（工作树不干净会中止，不使用 `--allow-dirty`）；
  4. `npm run verify:package`；
  5. 核对 `release/nl2geometry-v2.1.1.sha256.txt` 与 ZIP 实际 SHA-256。

## 4. 发布包

```bash
npm run package          # 生成 ZIP 与 .sha256.txt（工作树不干净会直接中止）
npm run verify:package   # 解压正式 ZIP，逐文件与源码比对 SHA-256
```

- 脚本只打包源码与文档（排除 `node_modules/`、`.git/`、`release/`、`.venv/`、`__pycache__/`、`.tmp/`、`coverage/` 等），按 ZIP 规范使用正斜杠路径。
- 可复现构建：条目按码位序排列，条目时间取 `SOURCE_DATE_EPOCH`（UTC，未设置时为固定值 `1980-01-01T00:00:00Z`），压缩参数显式固定，不写入额外字段与注释。
- 需要以提交时间作为条目时间时：
  `SOURCE_DATE_EPOCH=$(git log -1 --format=%ct) npm run package`
- 校验和文件为 `release/nl2geometry-v2.1.1.sha256.txt`（放在包外，避免自指）。

## 5. 包内文件清单（59 个文件，不含 `node_modules` / `.git`）

```text
nl2geometry-v2.1.1/
├── index.html                  单页入口，file:// 直接运行
├── css/style.css
├── js/                         21 个模块
│   ├── app.js                   UI、画布、事件、校验与载入事务、应用状态
│   ├── app/{ui-meta,presets,exact-number}.js
│   ├── core/{geo-core,geometry-solver,geometry-validator,action-schema,action-engine,dsl}.js
│   ├── nl/{nl-parser,nl-actions}.js
│   ├── guide/guide.js
│   ├── toolbox/toolbox.js       可视化工具箱（14 工具、绑定、预检分类）
│   ├── intelligence/{rules,recommender}.js
│   ├── codegen/python.js
│   ├── doc/handout.js
│   ├── practice/practice.js
│   ├── history/history.js
│   └── storage/storage.js
├── tests/                      25 个文件（20 个 .test.js 套件 + 5 个脚本）
│   ├── e2e.test.js、dsl-integration.test.js
│   ├── 18 个单元套件（含 core / toolbox / action-schema / storage 等）
│   ├── env-check.js、run-all.js、run-unit.js、verify-python.js
│   └── toolbox-perf.js（独立性能统计脚本）
├── tools/{package-release.js,verify-package.js}
├── package.json / package-lock.json
├── requirements.txt
├── README.md
├── LICENSE
├── TESTING.md
├── DELIVERY.md
├── .npmrc / .gitignore
```

文件分布：根目录与样式 11 个（含 `index.html`、`css/style.css`、`README.md`、`LICENSE` 及配置文件/文档）、`js/` 21 个、`tests/` 25 个、`tools/` 2 个，合计 **59** 个。
`index.html` 共引用 21 个脚本 + 1 个样式表，全部位于包内且无未引用 JS。

## 6. 测试结果（2026-12-26 实测）

| 阶段 | 结果 | 断言 / 说明 |
|---|---|---:|
| Python 测试环境检查 | pass | Python 3.13.2 + matplotlib 3.10.8 + 中文字体 |
| JavaScript 单元测试（18 个套件） | pass | 237 条断言，0 失败 |
| DSL 集成测试 | pass | 35 条断言 |
| 浏览器 E2E | pass | 340 条断言（无控制台/脚本错误） |
| Python 语法检查（`py_compile`） | pass | 1 |
| Python 独立运行（Agg 后端） | pass | 1 |
| 合计 | 全部 pass | 614 条断言 + 环境检查 |

`npm test` 退出码 0，stdout 末行「全部测试通过。」。

发布校验：

- `npm run verify:package`：包内 **59** 个文件与源码逐文件 SHA-256 一致，校验和文件与 ZIP 一致，退出码 0。
- 解压后 `file://` 冒烟：页面加载、核心几何构造、特殊形状、工具箱预览/确认、项目保存/载入、无控制台错误、无外部网络请求。

## 7. 架构

```text
命令 / 引导 / 自然语言 / 画布 / 工具箱
        → 标准 Action 列表
        → Action Engine（Schema 批量预验证 → 快照 → 原子事务 → 成功提交 / 失败回滚）
        → Geometry State → Geometry Solver → Geometry Validator
        → Validation State → UI 与 SVG
项目文件 → 统一校验（document/snapshot/一致性/临时状态）→ 事务提交
```

## 8. 已知限制与剩余风险

- 求解器已知边界（v2.0 起保持）：平行/垂直关系与 `givenLength` 断言不参与反解；双参数点（`isoTrapC/D` 的 h/k、定点/自由点 x/y）不做联立；无全局回溯；拖动后不自动重解。
- `documentToSnapshot` 的 `equal-arc` 在 document 无圆标识且存在同心圆时按圆心选取首个圆作为 `circleId`（验证与几何计算使用全部圆，UI 条件显示可能选错同心圆）。
- 项目颜色校验只接受 `#rrggbb`；使用 CSS 颜色名或 3 位十六进制的历史手写文档会被拒绝。
- `document` 与 `snapshot` 一致性比较按核心几何模型（点/图形/条件）进行，忽略颜色、`marks`、`extraAngles`、`settings`、`view` 等展示性字段。
- `marks` / `extraAngles` 重复 key 不拒绝（载入时按 Set/Map 去重或后者覆盖）；条件 `meta` 仅校验消费字段，未知扩展字段保留但忽略。
- 渲染层颜色输出依赖载入/`setColor` 归一化后的合法十六进制状态，而非模板层逐处转义。
- `app.js` 约 1 万行未拆分；`js/doc/handout.js` 含第二套几何原语（与 `geo-core.js` 分叉风险）；拖动验证仍为固定节流。
- 浏览器 E2E 依赖 Windows + Microsoft Edge，尚无 CI 配置；`tests/toolbox-perf.js` 为手工性能脚本，未纳入断言阈值。
- 旧版本 `release/nl2geometry-v2.1.0.zip`、`release/nl2geometry-v2.0.0.zip` 及 `nl2geometry-final.zip` 均非 v2.1.1，不应分发。
