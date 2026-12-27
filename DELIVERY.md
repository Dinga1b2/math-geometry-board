# NL2Geometry v2.1.2 交付说明

- 版本：2.1.2（v2.1.x 系列，F1.2 函数模块发布准备版本）
- 生成日期：2026-12-27
- 权威源目录：本交付包根目录（与 `DELIVERY.md` 同级）
- 正式发布包：`release/nl2geometry-v2.1.2.zip`（不入库，由 `npm run package` 生成）
- 运行方式：解压后双击 `index.html`，无需安装、无需联网、无需服务端。

## 1. 版本关系与 v2.1.2 说明

- 基线提交：`ea49660`（`release: NL2Geometry v2.1.1 delivery`）。`v2.1.2` 是该提交之上集成 F1.1/F1.2 函数模块的发布准备版本；截至本文件生成时，相关源码修改仍处于未提交工作树，等待复审；正式对外发布前需在复审并提交后重新生成发布包。
- 历史版本与标签保持不变：
  - `v2.0.0`：工程基线；
  - `v2.1.0` 标签保留在提交 `8736bb4`（`release: NL2Geometry v2.1.0`），引入可视化工具箱、载入统一校验与事务式载入等；
  - `v2.1.1`（`ea49660`）为文档与交付版本，代码功能与 v2.1.0 相同。
- `v2.1.2` 不修改既有几何核心、几何求解器、验证器与 Action 引擎语义；不移动、不删除既有标签，不修改既有 E2E 测试断言。

### v2.1.2 引入的 F1.1 / F1.2 功能与修复

| 领域 | 变更 |
|---|---|
| F1.1 函数核心引擎 | 新增 `js/functions/function-core.js`：一次/二次/常数函数解析（含定义域闭/开/半开区间）、统一 `ExactNumber`（有理数与二次根式）、精确比较与求值、数值近似、科学计数法与输入长度/括号深度/数值位数/派生 BigInt 上限等安全边界。 |
| F1.1 交点求解器 | 新增 `js/functions/function-solver.js`：两函数交点分类（无交点/单交点/相切/两交点/重合/不确定）与精确根求解、定义域过滤、结果不变量检查、`toPlainResult` 与 `toPointSpec`。 |
| F1.2 阶段 1 渲染器 | 新增 `js/functions/function-render.js`：独立 SVG 字符串渲染，按视口与定义域采样，二次函数顶点锚定与有上限自适应细分，开闭端点、无效区间断线、视口裁剪、交点标记/选中高亮、数值与转义安全；坐标完全经外部 `toScreenX/toScreenY`，不使用 `eval`/`Function`。 |
| F1.2 阶段 2 函数面板 | 新增 `js/functions/function-panel.js` 与 `index.html` 函数卡片、`js/app.js` 独立临时图层：添加/编辑/隐藏/显示/删除函数，函数会话与交点缓存不进入 `GeometryDocument`、撤销历史、自动保存或项目文件；面板明确提示刷新/切换项目后丢失；项目重置/切换/清空时清理函数会话。 |
| F1.2 阶段 3 交点创建 | 交点候选按“函数对 + 结果索引”区分，支持画布命中圆/列表选择、共点轮选；生成预览后仅由用户确认经标准 `createPoint` Action 创建普通固定点（可撤销/重做）；精确重复判重、近似重合 7px 屏幕像素阈值提示、点名冲突与超安全范围拦截；已创建点不随函数定义变化移动或删除。 |
| 发布前缺陷修复 | 修正精确输入点（如 `√2`、`1/3`、`2√2/3`）与交点的重复识别（可信精确表示规范化 + 存储舍入相容误差，非宽泛容差）；近似风险改屏幕像素阈值；待二次确认状态持久化（无关刷新/风险变化/阻止态恢复均不清除，只有用户确认才解除）；创建来源按编辑生命周期区分新编辑与历史恢复，真实删除/撤销后同名同坐标手工重建显示为普通已有点，撤销/重做恢复原点保留创建来源。 |
| 测试与发布配置 | 新增 `tests/functions-e2e.js` 并接入 `tests/run-all.js` 正式运行链；发布脚本增强临时文件/缓存目录排除（`.mplconfig`、`.cache`、`.log`、`.pyc`、`.zip`、Office 临时文件等）；新增 `npm run test:functions-e2e`。 |

## 2. 运行要求

- **浏览器运行**：解压后以 `file://` 直接打开 `index.html`（或通过任意静态服务）。无外部 CDN、字体或网络请求依赖，可完全离线运行。`index.html` 引用 25 个本地脚本 + 1 个样式表。
- **Node（仅测试与打包）**：`engines.node >= 20`；`.npmrc` 启用 `engine-strict=true`，低于要求会在 `npm install` 阶段被拒绝。
- **开发依赖**：仅 `playwright-core@1.65.2`（测试复用本机 Microsoft Edge，不下载 Chromium）。
- **Python（仅测试导出的绘图程序）**：Python >= 3.9 且安装 `requirements.txt` 中的 `matplotlib>=3.5,<4`；详见 `TESTING.md`。

## 3. 源码基线与发布流程

- 仓库：`math-geometry-board/.git`，分支 `main`；基线提交 `ea49660c5827d6392cf9ab66b5bd58a8f11591fd`。
- 正式发布流程（在复审、提交并确认 `git status --porcelain` 为空后执行）：
  1. `git status --porcelain` 为空；
  2. `npm test`（含单元、DSL、Python 检查、浏览器 E2E、函数面板 E2E）；
  3. `npm run package`（工作树不干净会中止，正式发布不得使用 `--allow-dirty`）；
  4. `npm run verify:package`；
  5. 核对 `release/nl2geometry-v2.1.2.sha256.txt` 与 ZIP 实际 SHA-256。
- 本轮发布准备阶段因工作树包含等待复审的未提交 F1.2 修改，打包验证使用 `node tools/package-release.js --allow-dirty` 在本地生成并校验；该包仅用于本轮交付复审，复审并提交后应按上述干净工作树流程重新打包核对。

## 4. 发布包

```bash
npm run package          # 生成 ZIP 与 .sha256.txt（工作树不干净会直接中止）
npm run verify:package   # 解压正式 ZIP，逐文件与源码比对 SHA-256
```

- 脚本只打包源码、文档与相关测试（排除 `node_modules/`、`.git/`、`release/`、`.venv/`、`venv/`、`__pycache__/`、`.tmp/`、`coverage/`、`.mplconfig/`、`.cache/`、`.idea/`、`.vscode/`、`__MACOSX/` 以及 `*.log`、`*.pyc`、`*.tmp`、`*.swp`、`*.zip`、`Thumbs.db`、`.DS_Store` 等临时文件），按 ZIP 规范使用正斜杠路径。
- 可复现构建：条目按码位序排列，条目时间取 `SOURCE_DATE_EPOCH`（UTC，未设置时为固定值 `1980-01-01T00:00:00Z`），压缩参数显式固定，不写入额外字段与注释。
- 校验和文件为 `release/nl2geometry-v2.1.2.sha256.txt`（放在包外，避免自指）。
- 包内文件内容不含本机用户绝对路径。

## 5. 包内文件清单（69 个文件，不含 `node_modules` / `.git` / `release`）

```text
nl2geometry-v2.1.2/
├── index.html                  单页入口，file:// 直接运行（引用 25 个脚本 + 1 个样式表）
├── css/style.css
├── js/                         25 个模块
│   ├── app.js                  UI、画布、事件、校验与载入事务、函数图层/面板接入
│   ├── app/{ui-meta,presets,exact-number}.js
│   ├── core/{geo-core,geometry-solver,geometry-validator,action-schema,action-engine,dsl}.js
│   ├── nl/{nl-parser,nl-actions}.js
│   ├── guide/guide.js
│   ├── toolbox/toolbox.js      可视化工具箱（14 工具、绑定、预检分类）
│   ├── functions/{function-core,function-solver,function-render,function-panel}.js
│   ├── intelligence/{rules,recommender}.js
│   ├── codegen/python.js
│   ├── doc/handout.js
│   ├── practice/practice.js
│   ├── history/history.js
│   └── storage/storage.js
├── tests/                      31 个文件（23 个单元套件 + 2 个浏览器/E2E 套件 + 6 个测试脚本）
│   ├── dsl-integration.test.js、e2e.test.js（既有 335 条断言未修改）
│   ├── function-core.test.js、function-solver.test.js、function-render.test.js、
│   │   function-panel.test.js、function-intersections.test.js
│   ├── 18 个既有单元套件（core / toolbox / action-schema / storage 等）
│   ├── functions-e2e.js（独立函数面板 Playwright 回归，34 项）
│   ├── env-check.js、run-all.js、run-unit.js、verify-python.js
│   └── toolbox-perf.js（独立性能统计脚本，不纳入断言门禁）
├── tools/{package-release.js,verify-package.js}
├── package.json / package-lock.json（版本号 2.1.2）
├── requirements.txt
├── README.md
├── LICENSE
├── TESTING.md
├── DELIVERY.md
├── .npmrc / .gitignore
```

文件分布：根目录与样式 11 个（含 `index.html`、`css/style.css`、文档与配置）、`js/` 25 个、`tests/` 31 个、`tools/` 2 个，合计 **69** 个。

## 6. 测试结果（2026-12-27 实测）

| 阶段 | 结果 | 断言 / 说明 |
|---|---|---:|
| Python 测试环境检查 | pass | Python 3.13.2 + matplotlib 3.10.8 + 中文字体 |
| JavaScript 单元测试（23 个套件） | pass | 528 条断言，0 失败（含 F1.1 核心 68 / 求解器 41、F1.2 渲染 54 / 面板 42 / 交点 63） |
| DSL 集成测试 | pass | 35 条断言 |
| 浏览器 E2E（`tests/e2e.test.js`） | pass | 335 条断言（既有断言未改动，无控制台/脚本错误） |
| 函数面板 E2E（`tests/functions-e2e.js`） | pass | 34 项断言（选择/预览/取消/确认/撤销重做/显隐/定义变化/精确重复/近似风险/点名冲突/二次确认/来源身份） |
| Python 语法检查（`py_compile`） | pass | 1 |
| Python 独立运行（Agg 后端） | pass | 1 |
| 合计 | 全部 pass | 934 条断言 + 环境检查 |

`npm test` 退出码 0，汇总输出六阶段全部 pass（环境检查、单元测试、Python 独立运行、DSL 集成、浏览器 E2E、函数面板 E2E）。

发布校验：

- `npm run verify:package`：包内 **69** 个文件与源码逐文件 SHA-256 一致，校验和文件与 ZIP 一致，退出码 0。
- ZIP 完整性：ZIP 中央目录可读、条目前缀统一 `nl2geometry-v2.1.2/`、条目路径均为正斜杠相对路径，无用户绝对路径、临时文件或 `node_modules`/`.git`/`release` 内容；ZIP 实际 SHA-256 与 `release/nl2geometry-v2.1.2.sha256.txt` 一致。
- 解压后 `file://` 冒烟：页面加载、既有几何构造、函数面板添加/编辑/隐藏/删除、函数图像与交点创建、撤销/重做、项目保存/载入、无控制台错误、无外部网络请求。

## 7. 架构

```text
命令 / 引导 / 自然语言 / 画布 / 工具箱
        → 标准 Action 列表
        → Action Engine（Schema 批量预验证 → 快照 → 原子事务 → 成功提交 / 失败回滚）
        → Geometry State → Geometry Solver → Geometry Validator
        → Validation State → UI 与 SVG
函数面板 / 函数表达式（F1.1 解析·精确求值·交点求解）
        → 函数会话临时缓存（不进入 GeometryDocument / 历史 / 持久化）
        → F1.2 SVG 渲染器（外部坐标变换 + 独立临时图层）
        → 交点选择 / 预览 / 用户确认 → 标准 createPoint Action → Geometry State
项目文件 → 统一校验（document/snapshot/一致性/临时状态）→ 事务提交
```

## 8. 已知限制与剩余风险

- 求解器已知边界（v2.0 起保持）：平行/垂直关系与 `givenLength` 断言不参与反解；双参数点（`isoTrapC/D` 的 h/k、定点/自由点 x/y）不做联立；无全局回溯；拖动后不自动重解。
- `documentToSnapshot` 的 `equal-arc` 在 document 无圆标识且存在同心圆时按圆心选取首个圆作为 `circleId`（验证与几何计算使用全部圆，UI 条件显示可能选错同心圆）。
- 项目颜色校验只接受 `#rrggbb`；使用 CSS 颜色名或 3 位十六进制的历史手写文档会被拒绝。
- `document` 与 `snapshot` 一致性比较按核心几何模型（点/图形/条件）进行，忽略颜色、`marks`、`extraAngles`、`settings`、`view` 等展示性字段。
- `marks` / `extraAngles` 重复 key 不拒绝（载入时按 Set/Map 去重或后者覆盖）；条件 `meta` 仅校验消费字段，未知扩展字段保留但忽略。
- 渲染层颜色输出依赖载入/`setColor` 归一化后的合法十六进制状态，而非模板层逐处转义。
- `app.js` 体量较大未拆分；`js/doc/handout.js` 含第二套几何原语（与 `geo-core.js` 分叉风险）；拖动验证仍为固定节流。
- 函数模块边界：函数定义、函数图像、交点缓存与创建来源记录为当前页面临时会话，不进入项目文件/自动保存/撤销历史，刷新或切换项目会丢失（仅用户确认创建的普通固定点进入项目）。交点创建仅支持离散交点（相交/相切），重合函数无候选；交点坐标为有限近似值，`exactX/exactY` 仅作显示信息，普通几何内核不保留精确代数坐标；坐标安全范围 `|x|、|y| ≤ 1e9`。
- 交点判重边界：精确重复由“浮点严格相等”或“现有 `exactX/exactY` 经可信精确解析与代数规范化后与候选一致，且数值差在 12 位存储舍入相容误差内”判定；对 `π`、超出提取上限的大平方因子根式等无法可靠规范化的表示仅提示近似风险、不禁止创建；近似风险采用约 7px 屏幕像素阈值，随视口缩放变化。
- 来源标识已知边界：创建来源记录仅存于当前面板会话且不随历史栈持久化；若创建交点后删除/替换该点，再经多步历史跳转回到最初创建该点的快照，恢复出的点仍为原几何点，但来源提示可能显示为“与已有点重合”而非“已创建”（仅来源文案差异，不影响几何、重复阻止或历史正确性）。
- 浏览器 E2E 与函数面板 E2E 依赖 Windows + Microsoft Edge，尚无 CI 配置；`tests/toolbox-perf.js` 为手工性能脚本，未纳入断言阈值。
- 旧版本 `release/nl2geometry-v2.1.1.zip`、`release/nl2geometry-v2.1.0.zip`、`release/nl2geometry-v2.0.0.zip` 及 `nl2geometry-final.zip` 均非 v2.1.2，不应分发。
