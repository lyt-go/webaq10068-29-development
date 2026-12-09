# 脚本拦截看板

登记跨域脚本拦截规则，核对启用前后的请求过滤及安全风险处置。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/sink/            污点汇集：CSV 解析、签认/移交状态机、续办区与交接中心（懒加载）
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、旧方言导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理；preview 内置 gzip）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 拦截规则 | `filtr` | 拦截规则 | 规则名称、匹配模式、生效范围 |
| 跨域白名单 | `domain` | 跨域白名单 | 域名、通配范围、协议限制 |
| 脚本标签 | `script` | 脚本标签 | 标签来源、脚本摘要、哈希校验 |
| CSP策略 | `csp` | CSP策略 | 策略名称、允许来源、报告端点 |
| 违规事件 | `violation` | 违规事件 | 受侵资源、违规类型、发生时刻 |
| 注入检测 | `inject` | 注入检测 | 检测规则、目标元素、检测时刻 |
| 沙箱隔离 | `sandbox` | 沙箱隔离 | 隔离标识、宿主页面、隔离等级 |
| 内嵌框架 | `iframe` | 内嵌框架 | 框架来源、权限声明、嵌套深度 |
| Cookie策略 | `cookie` | Cookie策略 | 站点范围、跨站行为、安全标记 |
| 重定向链 | `redirect` | 重定向链 | 起始URL、跳转次数、最终目标 |
| 表单提交 | `form` | 表单提交 | 表单编号、提交目标、字段加密 |
| 存储审计 | `storage` | 存储审计 | 存储类型、键名列表、数据体积 |
| Worker审查 | `worker` | Worker审查 | Worker脚本、消息端口、终止条件 |
| eval追踪 | `eval` | eval追踪 | 调用来源、参数预览、异常处理 |
| 导航策略 | `nav` | 导航策略 | 目标URL、打开方式、来源验证 |
| 协议检查 | `protoc` | 协议检查 | 请求URL、协议版本、证书链 |
| 资源哈希 | `hash` | 资源哈希 | 资源路径、算法名称、哈希数值 |
| 污点汇集 | `sink` | 污点汇集 | 汇点路径、来源分支、流经标记 |

## 污点汇集：旧清单导入与交回续办

`sink` 模块在原有登记/导出之上新增了「旧清单导入、来源签认、原值复核、续办、按来源查回」闭环，
全部为浏览器本机数据，不连接后端；CSV 一律按纯文本解析，绝不执行单元格内容。

### 三种标签原字面值与旧 CSV 的同单元格问题

工作台的「流经标记」原样保存并以文本渲染三种标签：

- 普通文本，如 `普通文本标签`；
- 加号开头的备用标签，原字面值就是 `+备用`；
- 确实带一个单引号的标签，原字面值是 `'+备用`（引号是内容的一部分）。

既有旧 CSV 方言（`src/api/local-service.ts` 的 `csvCell`）会给 `= + @ -` 开头的单元格
补一个前导单引号再做 CSV 引号包裹。于是 `+备用` 被写成 `"' +备用"`，而本来就是
`'+备用` 的标签序列化后也是同一个单元格 `"' +备用"`。该旧方言保持不变，继续供值班阅读；
两种原值只能靠与清单一同保存的来源签认区分。首次播种的 120 条污点汇集旧记录中，
id 101/102 分别保留了 `+备用` 与 `'+备用`。

### 两轮交接的操作路径

1. **交回端（一个浏览器工作区）**：在污点汇集工作台登记当前标签后，点
   「交回签认」打开交回窗口。窗口用与「导出清单」完全相同的旧方言生成实际 `sink.csv`，
   并事先写好侧车签认 `sink.attest.json`：包含清单文件名、CSV 字节的 SHA-256、
   行数、方言，以及每条编号在交回端工作台的真实字段原值。两个文件一同下载、保存在同一目录。
   CSV 本身不含任何工作区标识。
2. **接收端（另一个浏览器工作区，localStorage 互相隔离）**：打开「旧清单导入」，
   只选择一次选中的旧 CSV（可同时选择那份签认 JSON；若签认已在本机签认库中，
   也会按校验和自动匹配）。导入只生成移交件与批次，**不指定采用哪边的值，也不改写
   接收区原有登记**。
3. 签认核实后，每笔签认移交件处于「待接收方复核」：打开原导入 → 「打开交回依据」
   可看到签认全文，并对照三张原值卡片——旧 CSV 单元格文本、交回端真实原值、
   接收区同编号原值。接收人确认两个原值后逐笔（或全部）复核，移交才开放。
4. 回到污点汇集页的「旧清单导入 · 移交续办」区点「续办」：只有取得明确源记录的
   移交件可以继续（签认件需已复核；无签认的折叠单元格一律禁止，不能用相同编号的
   接收区记录互相代办）。续办生成不可重复的接收台账记录，接收区 `entries` 始终不变。
5. 「接收台账·按来源查回」可按来源文件名、签认编号、批次号、源原值或编号检索全部回执。
6. 同一文件（按 SHA-256 识别）重复提交只会返回既有批次，不会生成第二笔批次或已确认移交；
   对已确认件重复点续办也不会重复开回执。

静态样例由 `scripts/make-samples.cjs` 生成到 `samples/` 与 `frontend/public/samples/`
（`plain.csv` 普通文本清单、`collide.csv` 相同单元格清单及校验和一致的
`collide.attest.json`），导入窗口里也可用「载入本机静态样例」直接体验。

新功能代码集中在 `frontend/src/sink/`：`csv.ts`（纯文本 CSV 解析）、
`handover-store.ts`（批次/移交件/签认/回执的状态机与幂等）、
`HandoverSection.vue`（汇集页续办区）、`HandoverCenter.vue`（导入/原导入/台账/交回窗口，
仅在打开窗口时动态加载）。交接数据保存在独立键
`script-guard-desk:sink-handover:v1`，与原有 `script-guard-desk:entries` 互不覆盖。

### 首屏脚本预算（48000 B）

生产构建把 Vue 运行时留在入口块，工作台主块与数据层按路由/共享切分，
旧清单中心（含 CSV 解析与全部交接界面）只在打开导入/签认/台账窗口时才拉取；
未使用 vue-router（改为 `src/router/index.ts` 的极简 History 路由），并关闭了
现代 Chromium 不需要的 modulepreload polyfill。验收方式：

```bash
cd frontend && npm run build && npm run preview   # gzip，127.0.0.1:4173
cd /workspace && node scripts/measure-budget.cjs   # 关缓存、开 /sink、等登记按钮可用
```

脚本用 CDP `encodedDataLength` 与 ResourceTiming `transferSize` 两种口径汇总
登记按钮可用、导入窗口未开时已收到的脚本字节（当前构建约 42 KB，低于 48000 B）。

完整两工作区交接的端到端验收：

```bash
node scripts/verify-flow.cjs   # 自行在 4180 起预览，使用本机 Playwright Chromium
```

该脚本覆盖 55 项断言：120 条种子与三种原值、交回包下载与签认校验和、双工作区同编号
`+备用`/`'+备用` 同单元格、复核前后的续办闸门、不改写接收区、重复文件幂等、
按来源查回、普通文本与相同单元格两种清单、无签认折叠件禁止代办、CSV 内容不执行。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `script-guard-desk:entries` 这一项，或调用 `resetModule(模块)`。
