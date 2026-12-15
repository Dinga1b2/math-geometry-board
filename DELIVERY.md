# NL2Geometry v2.0.0 交付说明

- 版本：2.0.0
- 生成日期：2026-12-13
- 唯一权威源目录：`C:/Users/倪/Desktop/AI_for_study/math-geometry-board`
- 正式发布包：`release/nl2geometry-v2.0.0.zip`（由上面的源目录生成，不入库）
- 运行方式：解压后双击 `index.html`，无需安装、无需联网、无需服务端。

## 1. 本次变更（P0 工程基线）

| 文件 | 变更 | 原因 |
|---|---|---|
| `requirements.txt`（新增） | 声明 `matplotlib>=3.5,<4` 与安装方式 | 此前依赖只存在于某台机器的环境里，无法复现 |
| `tests/env-check.js`（新增） | 统一解析 Python 解释器并检查版本、matplotlib、中文字体 | 本机 PATH 首位是未装 matplotlib 的工具链解释器，导致测试结果取决于偶然的 PATH 顺序 |
| `tests/verify-python.js` | 改用统一解析器，打印来源与实际可执行文件；缺失提示带安装命令 | 不再依赖 `python` 恰好指向正确解释器 |
| `tests/core.test.js` | 同上；环境不就绪时明确失败并给出解释器路径 | 不允许把环境缺失伪装成通过 |
| `tests/run-all.js` | 新增「Python 测试环境」阶段；环境缺失单独上报；失败优先于缺失 | 让「未执行」与「通过」在汇总里可区分 |
| `package.json` | 新增 `test:env` 脚本与 `engines.node>=20` | 与测试链一致；Node 基线见 §4 末尾 |
| `tools/package-release.js`（新增） | 无依赖的发布包生成脚本，写入标准正斜杠路径的 zip，并输出 SHA-256 | `Compress-Archive` 在 PowerShell 5.1 下写入反斜杠路径，`unzip` / 7-Zip / macOS 会判定异常 |
| `.gitignore` | 增加 `.venv/`、`release/`、`*.zip`、`__pycache__/` 等 | 本地环境与发布产物不入库 |
| `TESTING.md` | 补充解释器选择顺序、环境缺失报告规则 | 让复现步骤与实现一致 |
| `DELIVERY.md` | 重写为版本化交付说明 | 原文档的 329 项数字已与代码不符 |

未改动：几何算法、数学语义、Action 语义、SVG 渲染、`app.js` 结构、测试判据。`app.js` 未拆分，未新增产品功能。

## 2. Python 测试环境

解析顺序（`tests/env-check.js`）：

1. `PYTHON` 环境变量（显式指定，具有权威性，不可用即报错，不回退）。
2. 项目内 `.venv`。
3. Windows `py -3` 启动器。
4. PATH 上的 `python`。
5. 已知安装目录（`%LOCALAPPDATA%\Programs\Python\Python3*` 等）。

就绪判定为：Python >= 3.9 **且** 能真实 `import matplotlib`。

本次实测使用的解释器：

- 启动命令：`py -3`
- 实际可执行文件：`C:\Users\倪\AppData\Local\Programs\Python\Python313\python.exe`
- 版本：Python 3.13.2 / matplotlib 3.10.8
- 中文字体：Microsoft YaHei、SimHei

被拒绝的解释器（记录在环境检查输出里）：

- `python`（PATH 首位，工作区自带）：Python 3.13.14，`ModuleNotFoundError: No module named 'matplotlib'`。

安装与指定方式：

```powershell
python -m pip install -r requirements.txt
$env:PYTHON = "C:\Users\<用户名>\AppData\Local\Programs\Python\Python313\python.exe"
```

## 3. Git 基线

- 仓库：`math-geometry-board/.git`，默认分支 `main`。
- 初始提交：`b340d34 chore: 建立 v2.0.0 工程基线`（51 个文件）。
- 标签：`v2.0.0`（附注标签）。
- 排除项：`node_modules/`、`.venv/`、`release/`、`*.zip`、`__pycache__/`、日志与系统文件。
- 后续提交：本文件与打包脚本的更新以独立提交记录，`git log --oneline` 可逐条回溯。

## 4. 发布包

生成与校验（在源目录执行，顺序固定：提交 → 打包 → 校验）：

```bash
npm run package          # 生成 ZIP 与 .sha256.txt（工作树不干净会直接中止）
npm run verify:package   # 解压正式 ZIP，逐文件与工作树比对 SHA-256
```

脚本只打包源码与文档（排除 `node_modules/`、`.git/`、`release/`），按 ZIP 规范用正斜杠写入条目路径，并同步输出 `release/nl2geometry-v2.0.0.sha256.txt`。

`package` 默认要求工作树干净：发布包必须由已提交的源码生成，避免「打包后又改源码」造成包与源码分叉（本地临时验证可用 `node tools/package-release.js --allow-dirty`，不得用于正式发布）。
`verify:package` 以同一份文件清单为准，检出「包内缺失 / 包内多余 / 内容不一致 / 路径前缀不符 / 校验和文件不符」，任一命中即退出码 1。

可复现构建：ZIP 条目按码位序排列，条目时间统一取 `SOURCE_DATE_EPOCH`（UTC；未设置时为固定值 `1980-01-01T00:00:00Z`），
压缩参数（level/memLevel/strategy/windowBits）显式固定，不写入额外字段与注释。因此同一份源码即使改变文件 mtime、
时区或 LANG，重新打包仍得到相同的 SHA-256。需要以提交时间作为条目时间时：

```bash
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct) npm run package
```

注意：ZIP 内的文件时间与真实文件修改时间无关；改文件 mtime 不会改变包内时间戳。

Node 基线：`engines.node` 为 `>=20`（`playwright-core@1.65.2` 自 2025 年起要求 Node >= 20），
`.npmrc` 启用 `engine-strict=true`——低于该版本执行 `npm ci` 会直接报 `EBADENGINE` 并中止，
不会出现「装了但运行期才发现不兼容」。`package-lock.json` 的根包记录同一份 `engines`，
确保锁文件与 `package.json` 声明一致。

包内文件清单（54 个，全部为源码与文档，不含 `node_modules`）：

```text
nl2geometry-v2.0.0/
├── index.html                 单页入口，file:// 直接运行
├── css/style.css
├── js/                        20 个模块
│   ├── app.js                   UI、画布、事件与应用状态
│   ├── app/{ui-meta,presets,exact-number}.js
│   ├── core/{geo-core,geometry-solver,geometry-validator,action-schema,action-engine,dsl}.js
│   ├── nl/{nl-parser,nl-actions}.js
│   ├── guide/guide.js
│   ├── intelligence/{rules,recommender}.js
│   ├── codegen/python.js
│   ├── doc/handout.js
│   ├── practice/practice.js
│   ├── history/history.js
│   └── storage/storage.js
├── tests/                     23 个文件（21 个测试套件 + env-check / run-all / run-unit / verify-python）
├── tools/                     发布链路：package-release（生成）、verify-package（校验）
├── package.json / package-lock.json
├── requirements.txt
├── TESTING.md
├── DELIVERY.md
├── .npmrc                      engine-strict=true（Node < 20 直接拒绝安装）
└── .gitignore
```

完整性校验方法：

1. 校验和：`release/nl2geometry-v2.0.0.sha256.txt`（放在包外，避免自指），用 `certutil -hashfile` 或 `sha256sum -c` 比对。
2. 结构校验：`index.html` 中全部 `<script src>` 与 `<link href>` 在包内均存在。
3. 运行校验：解压到临时目录，以 `file://` 加载，等待 `window.GeoApp` 就绪，检查示例已载入、执行一条构造命令、确认无脚本错误。
4. 归档校验：`unzip -t` 无错误，解出文件哈希与源目录一致。

## 5. 测试结果（2026-12-13 实测）

| 阶段 | 结果 | 通过断言 | 失败 | 跳过 |
|---|---|---:|---:|---:|
| Python 测试环境检查 | pass | 环境就绪（3.13.2 + matplotlib 3.10.8） | 0 | 0 |
| JavaScript 单元测试（17 个套件） | pass | 195 | 0 | 0 |
| DSL 集成测试 | pass | 35 | 0 | 0 |
| 浏览器 E2E | pass | 211 | 0 | 0 |
| Python 语法检查（`py_compile`） | pass | 1 | 0 | 0 |
| Python 独立运行（Agg 后端） | pass | 1 | 0 | 0 |
| 合计 | 全部 pass | 443 条断言 + 环境检查 | 0 | 0 |

`npm test` 退出码 0，stdout 末行「全部测试通过。」。

与上一版交付的差异：单元断言 175 → 195、E2E 130 → 211，增量来自求解器各阶段（Phase A–D1.2）的验收用例；env-check 与 Python 两项仍为 1+1。

## 6. 发布包校验（实测）

- `unzip -t`：`No errors detected`，条目路径为正斜杠（无 `\` 分隔符）。
- 文件数：包内 52 个，与源目录逐文件比对**无缺失、无多余、无哈希差异**。
- 结构校验：`index.html` 引用的 21 个资源（20 个脚本 + 1 个样式表）全部命中。
- 运行校验：以 `file://` 加载解压目录的 `index.html`，`window.GeoApp` 就绪，12 个全局模块无缺失，初始示例 4 个点载入；执行「点 D (2, 3) / 点 E (0, 3) / 线段 DE / 三角形 ADE」后为 6 点 4 图形，验证状态 `underconstrained`（示例本身含自由点，符合预期），控制台无错误。
- 校验和文件：`release/nl2geometry-v2.0.0.sha256.txt`。

发布包的体积与 SHA-256 以 `release/nl2geometry-v2.0.0.sha256.txt` 为准（该文件不在包内，
避免「包内文档描述自身哈希」的自指问题）；`npm run verify:package` 会比对包内每个文件与工作树的
SHA-256，并对 ZIP 与校验和文件再做一次核对，全部一致才返回 0。

## 7. 架构（未变）

```text
命令 / 引导 / 自然语言 / 画布
        → 标准 Action 列表
        → Action Engine（Schema 批量预验证 → 快照 → 原子事务 → 成功提交 / 失败回滚）
        → Geometry State → Geometry Solver → Geometry Validator
        → Validation State → UI 与 SVG
```

- `js/core/action-engine.js`：唯一执行事务入口，未知类型与处理器注册检查。
- `js/core/action-schema.js`：参数与语义预验证，普通 legacy 一律拒绝。
- `js/core/dsl.js`：中英文命令编译，旧项目迁移编译。
- `js/core/geometry-validator.js`：统一容差、退化与冲突判定。
- `js/app.js`：UI、画布、事件、Action 处理器与应用状态（仍是最大的单文件）。

## 8. 旧版 ZIP 的用途与差异（保留，不再分发）

| 文件 | 日期 | 内容 | 与当前源码的差异 | 处置 |
|---|---|---|---|---|
| `nl2geometry-final.zip` | 2026-12-08 21:48 | 49 个文件 | 14 个文件内容不同（`js/app.js`、`js/core/dsl.js`、`js/core/action-schema.js`、`js/core/geometry-solver.js`、`js/nl/nl-actions.js`、`js/codegen/python.js`、`package.json` 与 4 个测试）；缺 `requirements.txt`、`tests/env-check.js` | 12-08 的交付快照，保留追溯 |
| `.trae-html-share-packages/math-geometry-board/index.html.zip` | 2026-12-07 14:01 | 34 个文件 | 16 个文件内容不同，且缺 17 个文件（含 `js/core/action-engine.js`、`js/core/geometry-validator.js`、`js/history/history.js`、`js/storage/storage.js`） | TRAE 分享面板的早期导出，**不要分发** |

两者都不是当前版本，统一以 `release/nl2geometry-v2.0.0.zip` 为准。

## 9. 尚未解决

- `js/app.js` 已增至约 8900 行（含 Phase A–D1.2 与两类确认条），渲染、事件、面板与 Action 处理器仍未拆分（P1 范围）。
- 讲义模块内含第二套几何原语实现，与 `js/core/geo-core.js` 存在分叉风险（P1 范围）。
- Validator 没有「圆与圆 / 直线与圆交点」Action，相关关系测试直接覆盖 GeoCore 算法。
- E2E 依赖 Windows + Microsoft Edge，尚未配置 CI。
- 拖动验证固定 140 ms 节流，未按文档规模自适应。
- 普通用户输入中仍可能存在极少数未覆盖的旧写法，只能通过旧项目迁移入口处理。
- 求解器遗留：平行/垂直与 `givenLength` 未纳入求解；双参数点不支持；无全局回溯；拖动不自动重解。
- 两类确认条（`redefine-confirm` 定义改写与 `param-confirm` 坐标调整）并行存在，同一批同时触发时需分别确认。

## 10. 求解器增量（Phase A–D1.2，2026-12-13）

在原有「构造图 + 闭式求值」之上，补上了从「条件」到「几何」的求解链路。全部为纯前端闭式算法，**未引入数值求根、双参数联立或全局回溯**。

| 阶段 | 职责 | 关键约束 |
|---|---|---|
| Phase A 定义权选择 | 批内规范化动作、pair 层去重/冲突、target 层按 `(priority, canonical ID)` 定唯一基础定义 | 决策只依赖内容，与书写顺序无关；仅 `setDistance`/`setAngle` 允许降级为断言 |
| Phase B 拓扑执行 | 按依赖排序 base 定义，缺失父点 / 依赖成环直接否决 | 只排序 base，创建型动作保持原位；空转动作不进依赖图 |
| Phase C 断言反解 | 单参数闭式求解（圆∩圆、线∩圆、线∩线），试写后校验全部断言与历史约束 | 任一严格断言失败整批回滚 |
| Phase D1 已知角求解 | `givenAngle` 转规范化定角断言，候选顺序 target → anchor → vertex | 宽松语义：解不出只记录，不删条件、不回滚几何 |
| Phase D1.1 手动点授权 | 手动点用「最小位移投影」给出预计坐标，确认后才写入 | 未确认不动；取消不改模型；失败整体回滚 |
| Phase D1.2 计划失效保护 | 待确认计划携带依赖快照（相关点定义/坐标 + 相关条件） | 相关输入变化即拒绝并要求重新预览；无关变化不受影响 |

新增/变更的主要文件：`js/app.js`（Phase A–D1.2 与确认条 UI）、`js/core/geo-core.js`（`manual` 标记、`given-angle` 显式反序列化）、`css/style.css`（确认条样式）、`tests/e2e.test.js`（新增验收用例）。

明确的边界（不做的部分）：

- 平行 / 垂直断言、`givenLength` 条件不参与求解；
- 双参数点（`isoTrapC/D` 的 h/k、`fixed/free` 的 x/y）不做联立；
- 无全局回溯：一条断言失败不会回头改已绑定的其它断言；
- 拖动后不自动重解，需重新施加条件或手动「重新求解」。
