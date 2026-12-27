# NL2Geometry 测试说明

## 环境要求

- Node.js **20 或更高版本**（`package.json` 的 `engines.node` 与 `.npmrc` 的 `engine-strict=true` 会在 `npm ci`/`npm install` 时强制检查，低于 20 直接报 `EBADENGINE` 拒绝安装）。
- Microsoft Edge（Windows 默认安装即可）。
- Python 3.9+ 与 matplotlib（用于独立运行生成的绘图程序）。
- 不需要构建工具，页面通过 `file://` 直接运行。

## 安装

```bash
npm install
```

只安装 `playwright-core` 一个开发依赖；浏览器复用本机 Microsoft Edge，不额外下载 Chromium。

依赖来源固定为官方 registry：项目根目录的 `.npmrc` 写明 `registry=https://registry.npmjs.org/`，
`package-lock.json` 的 `resolved` 也指向该域名，不受本机用户级镜像配置影响；
如确实需要走镜像，请显式覆盖（例如 `npm ci --registry=https://registry.npmmirror.com/`），
不要修改仓库内的 `.npmrc` 或 lock 文件。

如果 Edge 不在默认路径，可设置：

```powershell
$env:EDGE_PATH = "D:\Program Files\Microsoft\Edge\Application\msedge.exe"
```

Python 依赖只为验证「导出的 Python 绘图程序」：

```bash
python -m pip install -r requirements.txt
```

## Python 解释器的选择顺序

本机常存在多个 Python（例如工具链自带解释器排在 PATH 前面但没装 matplotlib）。
`tests/env-check.js` 按固定顺序解析解释器，不再依赖 PATH 的偶然顺序：

1. `PYTHON` 环境变量（显式指定，**具有权威性：不可用即报错，不回退**）。
2. 项目内 `.venv`（`python -m venv .venv` 创建）。
3. Windows `py -3` 启动器。
4. PATH 上的 `python`。
5. 已知安装目录（`%LOCALAPPDATA%\Programs\Python\Python3*` 等）。

判定「就绪」需要同时满足：Python >= 3.9 且能真实 `import matplotlib`。

显式指定解释器（推荐，避免解释器竞争）：

```powershell
$env:PYTHON = "C:\Users\<用户名>\AppData\Local\Programs\Python\Python313\python.exe"
```

## 运行全部测试

```bash
npm test
```

执行顺序：

1. Python 测试环境检查（`tests/env-check.js`）。
2. 全部单元测试（23 个套件）。
3. Python 独立运行诊断。
4. DSL 原子性集成测试。
5. 浏览器 E2E（`tests/e2e.test.js`）。
6. 函数面板 E2E（`tests/functions-e2e.js`，交点选择/预览/创建/风险确认/来源身份）。

## 单独运行

```bash
npm run test:env    # 只检查 Python 测试环境
npm run test:unit   # 单元测试（23 个套件）
npm run test:python # Python 语法、运行、Matplotlib 与中文字体诊断
npm run test:dsl    # DSL 集成测试
npm run test:e2e    # 浏览器 E2E（既有几何交互）
npm run test:functions-e2e # 函数面板与交点创建浏览器回归
```

## 失败与跳过

- 缺少 `playwright-core` 或 Microsoft Edge 时，浏览器测试输出 `SKIP` 并以退出码 `2` 结束。
- Python 环境缺失（无解释器、版本过低、无 matplotlib）由 `env-check.js` 单独上报，退出码 `2`，安装提示会打印缺什么。
- 任何跳过 / 环境缺失都不计为通过：`npm test` 检测到时以退出码 `2` 结束；真实失败以退出码 `1` 结束，且失败优先于缺失上报。
- 单元测试不会因为环境缺失而自动通过：`core.test.js` 的独立运行用例在环境不就绪时明确失败并给出解释器路径与安装方式。

### 汇总如何说明缺失原因

`tests/run-all.js` 汇总时不再只写「环境缺失」，而是逐项给出**缺什么**与**怎么修**，例如：

```text
DSL 集成：missing（开发依赖 playwright-core 未安装）— 修复：在项目根目录执行 npm ci（需要 Node >= 20）
浏览器 E2E：missing（未找到可用的 Microsoft Edge）— 修复：安装 Microsoft Edge；或设置 EDGE_PATH 指向 msedge.exe
```

识别方式：子脚本在跳过时除人类可读的 `SKIP ...` 行外，还会输出一行 `SKIP_CODE: <代码>`；
`run-all.js` 按代码归类，代码缺失时退回解析 `SKIP` 文本，仍无法识别则标记 `UNKNOWN` 并保留原始输出。

| 代码 | 含义 | 修复 |
|---|---|---|
| `NO_PLAYWRIGHT` | 未安装 `playwright-core` | `npm ci` |
| `NO_EDGE` | 找不到 Microsoft Edge | 安装 Edge，或 `EDGE_PATH=<msedge.exe>` |
| `PY_NO_INTERPRETER` | 找不到 Python 3.9+ | 安装 Python，或 `PYTHON=<python.exe>` |
| `PY_NO_MATPLOTLIB` | 解释器缺 matplotlib | `pip install -r requirements.txt` |
| `PY_TOO_OLD` | Python 低于 3.9 | 升级或指定 `PYTHON` |
| `PY_NOT_EXECUTABLE` | `PYTHON` 指向的文件无法执行 | 检查 `PYTHON` 路径 |
| `UNKNOWN` | 退出码 2 但无已知原因 | 查看该阶段输出，必要时补 `SKIP_CODE` |

`EDGE_PATH` 与 `PYTHON` 一样具有权威性：**显式设置后只使用该路径**，路径写错不会回退到系统默认位置，
而是直接报 `NO_EDGE`。未设置时才会探测默认安装路径。


## 测试范围

- Python 测试环境解析（解释器来源、版本、matplotlib、中文字体）。
- 几何核心、求解器、验证器。
- Action Schema、Action Engine、原子事务。
- DSL 中文/英文命令与旧项目迁移。
- 自然语言、引导、命令三入口一致性。
- 精确数、示例数据、界面元数据。
- 工具箱 14 工具、预览/确认/取消、沙箱预演、授权绑定与过期回调、缓存隔离与单次预演。
- 项目载入统一校验与事务式载入（snapshot/document 结构语义、一致性、失败零污染）、
  自动保存卸载落盘、颜色/条件 meta/marks+extraAngles 校验、movePoint patch 校验。
- F1.1 函数核心与求解器：表达式解析与文法、ExactNumber 精确数、定义域、精确/近似求值、溢出/边界、交点数分类与精确根、结果不变量与序列化。
- F1.2 函数渲染：自适应采样、定义域开闭端点、视口裁剪、断线、采样上限、极端坐标、交点标记/高亮、SVG 安全。
- F1.2 函数面板与交点创建：添加/编辑/删除/显隐、交点缓存与 `solverCalls`、交点候选身份与共点去重、选择/预览/取消/确认、精确重复（`√2`、`1/3`、`2√2/3` 等）、7px 近似风险阈值、点名冲突、超安全范围拒绝、待二次确认状态、创建来源与撤销/重做身份、静态接入约束。
- 真实浏览器中的创建、拖动、撤销、重做、保存、刷新恢复、导入导出、Python 与讲义导出；函数面板真实 UI 交互（交点选择/预览/取消/确认、精确与近似重合、点名冲突、撤销重做、显隐与已创建点独立、预览期间几何变化二次确认、创建来源随删除/撤销重建正确区分）。

## 最近一次完整验证（2026-12-27，v2.1.2 F1.2 发布准备）

- Python 环境检查：pass（Python 3.13.2 / matplotlib 3.10.8 / 中文字体可用）。
- 单元测试：23 个套件全部通过（528 条断言，0 失败；其中 F1.1 核心 68、求解器 41；F1.2 渲染 54、面板 42、交点 63）。
- DSL 集成：35 条断言全部通过。
- 浏览器 E2E：335 条断言全部通过（既有断言未改动），无控制台/脚本错误。
- 函数面板 E2E：34 项全部通过（`tests/functions-e2e.js`，已接入 `tests/run-all.js` 正式阶段）。
- Python 语法检查与独立运行（Agg）：pass（共 2 条断言）。
- 合计断言：934；`npm test` 退出码 0，六阶段汇总全部 pass。
- 发布包：`node tools/package-release.js --allow-dirty` 生成 `release/nl2geometry-v2.1.2.zip`（69 个文件，含 `js/functions/` 四个模块、相关测试与文档）；`npm run verify:package` 校验通过（69 个文件与 ZIP 逐文件 SHA-256 一致，`.sha256.txt` 与 ZIP 一致）。
  注：当前工作树包含等待复审的未提交 F1.2 修改，故打包验证使用 `--allow-dirty`；复审并提交后须按正式流程在不使用 `--allow-dirty` 的干净工作树重新执行 `npm run package` 与 `npm run verify:package`。
