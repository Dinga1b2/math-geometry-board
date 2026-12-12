# NL2Geometry 测试说明

## 环境要求

- Node.js 18 或更高版本。
- Microsoft Edge（Windows 默认安装即可）。
- Python 3.9+ 与 matplotlib（用于独立运行生成的绘图程序）。
- 不需要构建工具，页面通过 `file://` 直接运行。

## 安装

```bash
npm install
```

只安装 `playwright-core` 一个开发依赖；浏览器复用本机 Microsoft Edge，不额外下载 Chromium。

如果 Edge 不在默认路径，可设置：

```powershell
$env:EDGE_PATH = "D:\Program Files\Microsoft\Edge\Application\msedge.exe"
```

## 运行全部测试

```bash
npm test
```

执行顺序：

1. 全部单元测试。
2. Python 独立运行诊断。
3. DSL 原子性集成测试。
4. 浏览器 E2E。

## 单独运行

```bash
npm run test:unit   # 单元测试
npm run test:python # Python 语法、运行、Matplotlib 与中文字体诊断
npm run test:dsl    # DSL 集成测试
npm run test:e2e    # 浏览器 E2E
```

Python 路径可通过 `PYTHON` 环境变量指定：

```powershell
$env:PYTHON = "C:\Python313\python.exe"
```

## 跳过处理

缺少 `playwright-core` 或 Microsoft Edge 时，浏览器测试会输出 `SKIP` 并以退出码 `2` 结束。
`npm test` 只要检测到跳过就会以非零退出码结束，跳过不计为通过。

## 测试范围

- 几何核心、求解器、验证器。
- Action Schema、Action Engine、原子事务。
- DSL 中文/英文命令与旧项目迁移。
- 自然语言、引导、命令三入口一致性。
- 精确数、示例数据、界面元数据。
- 真实浏览器中的创建、拖动、撤销、重做、保存、刷新恢复、导入导出、Python 与讲义导出。
