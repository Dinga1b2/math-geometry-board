# NL2Geometry

NL2Geometry 是一个**本地优先、纯前端、可离线运行**的二维几何构造与教学演示工具。它把「命令 / 表单 / 引导 / 自然语言 / 画布 / 可视化工具箱」等入口统一转换为标准的构造 Action，再经统一的执行、求解、验证与渲染链路生成可交互的 SVG 几何图形。

> **项目定位说明**
>
> NL2Geometry **不是通用几何约束求解器**，也不是通用自然语言理解系统。它的核心是围绕常见平面几何构造建立的「构造图 + 闭式求值 + 规则验证」工具，适合几何教学演示、构造步骤记录、基础题目验证与单文件离线使用。对复杂约束系统、任意约束反解或自由自然语言描述，能力有限，详见[已知限制](#已知限制)。

## 项目定位与核心设计理念

- **本地优先、零运行时依赖**：一个 `index.html` + 本地 JS/CSS 即可运行，无需后端、无需构建、无需联网，也不加载任何 CDN 字体或外部脚本。
- **统一执行模型**：所有入口（命令、引导、自然语言、画布、快速表单、工具箱）都汇入同一份标准 `Action` 列表，由 `ActionSchema` 预验证、`ActionEngine` 原子执行与失败回滚，避免不同入口产生不一致的几何语义。
- **构造与验证分离**：点的定义由闭式构造/求值器计算，`GeoValidator` 独立检查退化、冲突与未解决依赖；验证状态（`valid` / `underconstrained` / `pending` / `unresolved` / `conflict`）会反馈到界面，而不是悄悄丢弃问题。
- **可审计与可回滚**：所有几何修改经过快照/历史机制；工具箱提供沙箱预演、预览缓存与改写授权确认；项目载入采用事务式校验，校验不通过时当前项目保持不变。
- **可复制与可迁移**：项目可保存为 JSON，也可导出独立 Python（Matplotlib）绘图程序和含构造步骤的 HTML 讲义。

## 主要功能

### 多种构造入口

- **命令模式（DSL）**：支持中文/英文关键字命令（点、线段、直线、射线、圆、三角形、多边形、中点、交点、垂足、角平分线、平行/垂直、定长/定角等）。
- **自然语言构造（实验性）**：支持**有限句式**的简单描述（如弦与垂径、内接 30-60-90、三角形、圆、中点、垂足、连线、点在线段上等），并会列出未识别内容；**不保证覆盖任意自然语言表述**。
- **引导模式**：按步骤填写参数或点选对象，逐步生成标准构造。
- **智能推荐**：根据当前模型给出可执行的下一步构造建议。
- **画布工具**：直接在画布上创建点、线段、直线、射线、圆、多边形等。
- **快速添加表单**：通过下拉表单快速创建常见对象与特殊图形。
- **可视化工具箱**：14 个工具（点、线段、直线、圆、三角形、中点、中线、高、角平分线、垂线、长度、角度、平行、垂直），支持画布点选、参数填写、实时预览、确认执行与取消。

### 几何对象、条件与特殊图形

- 点：定点（手绘/显式坐标）、自由动点、线上/线段上/射线上动点、圆周动点，以及中点、交点、垂足、角平分点、定长点、定角点、等长点、等弧点、直角顶点、等腰/等边顶点、矩形/正方形/平行四边形/菱形/梯形相关构造点等。
- 图形：线段、直线、射线、圆、多边形，以及直角三角形、等腰三角形、等腰直角三角形、等边三角形、矩形/长方形、正方形、平行四边形、菱形、梯形、直角梯形、等腰梯形等特殊图形条件。
- 条件：定长（长度）、定角（角度）、已知角、已知长度、直角、等长、等弧、平行、垂直、特殊图形条件；支持精确数输入与显示（整数、小数、分数、根号、π 与简单和式）。
- 几何操作：拖动可动点、选择/删除对象、修改颜色、条件标注与显示开关等。

### 求解、验证与交互

- 闭式求解器按依赖图计算点坐标；执行引擎含定义权选择（Phase A）、拓扑顺序（Phase B）、断言反解（Phase C）与已知角求解（Phase D1）。
- 几何验证器检查退化图形、交点/垂足范围、约束冲突、未解决依赖与自由参数。
- 构造历史：撤销、重做、历史列表跳转。
- 步骤回放：按历史构造步骤逐步演示。
- 练习模式：内置练习任务，支持检查答案与显示答案。
- 工具箱安全机制：沙箱预演拦截已知退化构造，预览/确认只执行已预演 Action；改写手动点需授权确认；参数或模型变化会使旧授权失效。

### 项目与导出

- JSON 项目文件的打开/保存（含旧版项目命令迁移入口）。
- 本地自动保存（`localStorage`），刷新后可恢复；页面隐藏/卸载前会立即落盘挂起修改。
- 导出独立 Python 绘图程序（Matplotlib）与含构造步骤的 HTML 讲义。
- 「程序代码」面板查看/复制/下载生成的 Python 代码。

## 技术特点与运行环境

- **技术栈**：原生 HTML5 + CSS3 + JavaScript（ES2020 级别语法，无框架、无打包器、无运行时第三方依赖）。SVG 渲染画布与界面。
- **运行环境**：
  - 现代浏览器（推荐 Microsoft Edge / Chrome / Firefox 等支持标准 DOM、SVG、`localStorage` 的浏览器）。
  - 运行应用本身**不需要 Node.js、不需要 Python、不需要网络**。
- **仅测试与打包需要**：
  - Node.js `>= 20`（`package.json` 的 `engines.node` 与 `.npmrc` 的 `engine-strict=true` 会强制检查）；
  - 开发依赖仅 `playwright-core@1.65.2`（浏览器 E2E 复用本机 Microsoft Edge，不额外下载 Chromium）；
  - Python `>= 3.9` + `matplotlib>=3.5,<4`（仅用于验证导出的 Python 程序，见 `requirements.txt`）。

## 安装或启动方式

### 直接使用（推荐）

无需安装，直接下载/克隆本仓库后：

1. 双击根目录的 `index.html`，或将其拖入浏览器；
2. 或把整个目录放到任意静态文件服务器下访问 `index.html`（例如 `python -m http.server 8080` 后访问 `http://localhost:8080/`，该命令需要本机 Python）。

### 参与开发与测试

```bash
# Node.js >= 20
npm ci            # 安装唯一开发依赖 playwright-core
npm test          # 运行完整测试（环境检查 + 单元 + Python + DSL + 浏览器 E2E）
```

按需运行单个阶段：

```bash
npm run test:env     # Python 测试环境检查
npm run test:unit    # 18 个单元测试套件
npm run test:dsl     # DSL 集成测试
npm run test:e2e     # 浏览器端到端测试（需要本机 Edge）
npm run test:python  # 生成代码的 Python 语法/独立运行诊断
```

如 Edge 或 Python 不在默认位置，可按 `TESTING.md` 设置 `EDGE_PATH` / `PYTHON` 环境变量（显式设置后具有权威性，路径错误不会回退）：

```powershell
$env:EDGE_PATH = "D:\Program Files\Microsoft\Edge\Application\msedge.exe"
$env:PYTHON = "C:\Users\<用户名>\AppData\Local\Programs\Python\Python313\python.exe"
```

## 本地离线使用说明

- **完全离线**：页面不加载任何外部 CDN、字体、统计脚本或远程 API；断网、内网、U 盘拷贝场景均可直接使用。
- **双击即用**：仓库按 `file://` 方式设计，`index.html` 直接双击即可运行，无需本地服务端（`index.html` 引用的 21 个脚本与 1 个样式表全部位于仓库本地）。
- **数据本地保存**：
  - 项目「保存」会直接下载 JSON 文件到浏览器下载目录；
  - 自动保存写入当前浏览器的 `localStorage`（键名 `nl2geometry.autosave.v2`），刷新/重开同一文件地址可恢复；不同浏览器或清理站点数据后不会保留自动保存内容。
  - 导出的 Python 程序与 HTML 讲义均为本地生成的静态文件，不含远程依赖（Python 程序需要本地安装 `matplotlib` 才能绘图）。
- **U 盘/压缩包分发**：拷贝整个项目目录（或发布 ZIP 解压后的目录）即可，无需运行 `npm install`。

## 测试与质量验证情况

项目采用「单元测试 + DSL 集成测试 + Python 独立运行诊断 + 真实浏览器 E2E」的多层测试，全部通过命令行执行（详见 `TESTING.md`）。

### 当前版本（v2.1.1）实测结果（2026-12-26）

| 阶段 | 结果 | 说明 |
|---|---|---:|
| Python 测试环境检查 | pass | Python 3.13.2 / matplotlib 3.10.8 / 中文字体可用 |
| JavaScript 单元测试 | pass | 18 个套件，237 条断言，0 失败 |
| DSL 集成测试 | pass | 35 条断言 |
| 浏览器 E2E（`file://`） | pass | 340 条断言，覆盖命令/引导/NL/画布/工具箱/持久化/导入导出等，无控制台或脚本错误 |
| Python 语法检查与独立运行 | pass | 生成代码 `py_compile` 与 Agg 后端独立运行成功 |
| 发布包校验 | 见发布包说明 | `npm run verify:package` 逐文件比对 ZIP 与源码及 SHA-256 |

测试覆盖重点包括：核心数据结构与几何算法、求解器各阶段与回滚、Action Schema/Engine 原子事务、DSL/引导/自然语言入口一致性、精确数、预设与界面元数据、历史撤销重做、存储与自动保存、导入导出、工具箱 14 工具与沙箱预演、授权绑定与过期回调、项目载入统一校验（非法类型/引用/数值/颜色/meta/一致性）及失败零污染。

### 测试边界与说明

- E2E 目前依赖 **Windows + 本机 Microsoft Edge**，尚未配置跨平台 CI；缺少 Edge 或 `playwright-core` 时测试会明确输出 `SKIP` 并以非零退出码结束，不会被计为通过。
- Python 相关测试需要可用的 Python 3.9+ 与 `matplotlib`，缺失时报告明确安装/解释器修复方式。
- `tests/toolbox-perf.js` 是独立的工具箱性能/调用次数统计脚本（`node tests/toolbox-perf.js`），不纳入 `npm test` 的断言门禁。

## 发布版本与下载方式

- **当前版本**：**v2.1.1**（`package.json` / `package-lock.json` 版本号 `2.1.1`）。
- **版本信息**：
  - v2.1.1 交付说明见 [`DELIVERY.md`](DELIVERY.md)（包含版本关系、变更摘要、运行要求、文件清单、测试结果与已知限制）；
  - 测试环境与命令见 [`TESTING.md`](TESTING.md)；
  - 许可证见 [`LICENSE`](LICENSE)（MIT License）。
- **v2.1.1 版本说明**：
  - v2.1.1 是完整交付版本：在 v2.1.0 功能代码不变的前提下，补充根目录 `README.md` 与 `LICENSE`，更新 `DELIVERY.md` / `TESTING.md`，并将版本号统一为 `2.1.1`；`v2.1.0` 标签保留在提交 `8736bb4`，不移动、不删除。
  - v2.1.0 引入的主要功能与修复（v2.1.1 完整包含）：
    - 新增可视化构造工具箱（14 工具、预览/确认/取消、沙箱预演、授权绑定与过期回调防护、单次预演缓存）；
    - 项目载入统一校验与事务式载入（document/snapshot 结构语义、一致性校验、失败零污染、异常回滚）；
    - 自动保存卸载前落盘、颜色/条件 meta/marks+extraAngles/movePoint 校验等发布前缺陷修复。
- **下载/获取方式**：
  - 源码：直接使用本仓库（`git clone` 或下载仓库 ZIP），打开 `index.html`；
  - 发布包：执行 `npm run package` 会在 `release/` 目录生成 `nl2geometry-v2.1.1.zip` 及校验文件 `nl2geometry-v2.1.1.sha256.txt`（`release/` 为 `.gitignore` 排除的构建产物，不随源码仓库提交）；
  - 在 GitHub 上发布时，请将生成的 `nl2geometry-v2.1.1.zip` 与 `nl2geometry-v2.1.1.sha256.txt` 作为 Release 附件上传，并附上对应提交说明；**注意 `release/` 目录中的旧版本包（如 v2.1.0、v2.0.0）不是最新版本，请勿误用**。
- **发布校验命令**（在工作树干净、已提交的源码上执行）：

```bash
npm test
npm run package          # 生成 release/nl2geometry-v2.1.1.zip 与 .sha256.txt（脏树会中止）
npm run verify:package   # 逐文件比对 ZIP 与源码 SHA-256，并核对 .sha256.txt
sha256sum release/nl2geometry-v2.1.1.zip
```

> 说明：发布包内容与仓库文件集合一致（`tools/package-release.js` 会自动收集源码与文档，排除 `node_modules/`、`.git/`、`release/` 等）；若在打包后又新增或修改了仓库文件（例如更新文档或补充 LICENSE/README），需重新执行 `npm run package` 并通过 `npm run verify:package` 后再发布。

## 已知限制

**定位边界（重要）**

- **不是通用几何约束求解器**：求解器只支持有限定义的闭式构造与单参数断言反解，**不做数值求根、不做通用联立方程求解、无全局回溯**。平行/垂直关系与 `givenLength` 目前只做验证、不参与参数反解；双参数点（如 `isoTrapC/D` 的 h/k、定点/自由点的 x/y）不做联立；拖动点后不会自动重新求解全部条件。
- **自然语言能力有限且为实验性**：仅支持若干固定句式的简单几何描述，解析器会对未识别内容给出提示并阻止应用，不等同于通用自然语言理解，也不保证覆盖教材或题目中的任意表述。
- 几何验证器给出的 `conflict` / `unresolved` 等状态用于提示模型问题；只要项目文件结构合法，几何冲突不会阻止文件载入，而是以验证面板状态保留给用户处理。
- 特殊图形检查与讲义模块中存在与核心几何库并行的实现（`js/doc/handout.js`），维护时需保持语义一致；`js/app.js` 为较大的单文件 UI/应用层，尚未拆分。

**功能与兼容性边界**

- `documentToSnapshot` 的等弧约束在无圆标识且存在同心圆时，按圆心匹配首个圆作为 `circleId`；验证计算使用全部圆，但界面条件显示可能选中错误的同心圆。
- 项目颜色字段只接受 `#rrggbb` 十六进制颜色；使用 CSS 颜色名或 3 位十六进制的历史手写文档会被载入校验拒绝。
- document 与 snapshot 同时存在时，一致性比较针对核心几何模型（点/图形/条件）；颜色、`marks`、`extraAngles`、`settings`、`view` 等展示性字段不参与不一致判定。
- `marks` / `extraAngles` 的重复 key 不会在校验阶段拒绝，载入时按 `Set`/`Map` 语义去重或后者覆盖；shape 条件 `meta` 仅校验渲染真正消费的字段，未知扩展字段保留但忽略。
- 浏览器 E2E 依赖 Windows + Microsoft Edge，尚无跨平台 CI；自动保存依赖 `localStorage`，浏览器禁用存储时无法持久化；导出 Python 程序需要本机 Python + Matplotlib 才能运行。
- 其余已知限制与历史兼容说明见 [`DELIVERY.md`](DELIVERY.md) 第 3、8 节与 [`TESTING.md`](TESTING.md)。

## 项目目录结构

```text
.
├── index.html                 # 单页应用入口（file:// 直接打开）
├── css/
│   └── style.css              # 全部界面与画布样式
├── js/
│   ├── app.js                 # UI、画布事件、工具箱、载入事务、应用状态
│   ├── app/                   # 界面元数据、内置示例预设、精确数
│   ├── core/                  # GeoCore / 求解器 / 验证器 / ActionSchema / ActionEngine / DSL
│   ├── nl/                    # 实验性自然语言解析与 Action 转换
│   ├── guide/                 # 引导式构造操作
│   ├── toolbox/               # 可视化工具箱（14 工具、授权绑定、预检分类）
│   ├── intelligence/          # 推荐与诊断规则
│   ├── codegen/               # Python 绘图程序生成
│   ├── doc/                   # HTML 讲义生成
│   ├── practice/              # 练习模式
│   ├── history/               # 历史快照与撤销/重做
│   └── storage/               # 自动保存与本地下载
├── tests/                     # 单元/集成/E2E 测试与测试脚本（18 单元套件 + E2E + DSL 等）
├── tools/
│   ├── package-release.js     # 可复现发布包生成脚本
│   └── verify-package.js      # 发布包与源码完整性校验脚本
├── DELIVERY.md                # v2.1.1 交付说明与已知限制
├── TESTING.md                 # 测试环境、命令与结果说明
├── LICENSE                    # MIT License
├── package.json               # 脚本与 Node 版本要求（>=20）
├── package-lock.json
├── requirements.txt           # Python 测试/导出的 Matplotlib 版本要求
├── .npmrc                     # engine-strict=true
├── .gitignore
└── release/                   # 本地生成的发布 ZIP 与校验和（不入库）
```

> 说明：`release/` 目录被 `.gitignore` 忽略，不在版本库中；`js/toolbox/toolbox.js` 是 v2.1.0 新增的核心模块，v2.1.1 未改动源码。

## 界面截图

<!-- 截图占位：仓库暂未收录界面截图。后续将实际运行截图放入 docs/screenshots/ 后，可取消下一行注释。 -->
<!-- ![NL2Geometry 主界面](docs/screenshots/main.png) -->

## 许可证

本项目采用 [MIT License](LICENSE) 开源（Copyright (c) 2026 Dinga1b2）。
