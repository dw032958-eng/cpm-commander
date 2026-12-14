# 工期指挥官 · CPM Commander

> 工程管理学生的 AI 进度沙盘：**CPM 关键线路 + 挣值 EVM + PERT 风险 + 工期延误 what-if**。
> 一套零依赖 Python 引擎，同时供 **命令行 CLI、离线互动网页、MCP Server、DSH Skill** 四种形态调用。

![工期指挥官首屏](docs/screenshots/hero.png)

[![CI](https://github.com/dw032958-eng/cpm-commander/actions/workflows/ci.yml/badge.svg)](https://github.com/dw032958-eng/cpm-commander/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-3.10%2B-blue)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

**在线玩**：<https://dw032958-eng.github.io/cpm-commander/>（GitHub Pages，纯静态离线可用）

![CPM 分析界面](docs/screenshots/cpm.png)

---

## 这是什么

一个面向工程管理学习与实践的小工具，也是一个“让 AI Agent 真正能替我算题”的演示：

| 模块 | 解决什么问题 | 你会得到 |
|---|---|---|
| **CPM 关键线路法** | 这网络计划总工期多久？哪条线路关键？哪个活动能拖几天？ | ES/EF/LS/LF、总时差 TF、自由时差 FF、关键线路、次关键活动、甘特图、网络明细表 |
| **延误 what-if** | 某活动延误 2 天/5 天，工期会拖多久？关键线路会不会换？ | 新总工期、Δ、新增/失去的关键活动、逐活动 ES/EF/TF 影响、线路切换演示 |
| **EVM 挣值分析** | 进度和成本到底哪个超了？按现在效率还要花多少钱？ | CV/SV/CPI/SPI、EAC（CPI 法/综合法/计划法）、VAC、TCPI、S 曲线与判定结论 |
| **PERT 风险** | 工期有不确定性时，按期完工概率多少？ | 期望工期、方差/σ、按期概率（正态近似）、P50/P80/P90/P95 置信工期 |
| **AI Agent 能力** | 让 DSH / MCP 客户端里的 Agent 直接调用这些能力 | MCP stdio server（6 个工具）+ DSH Skill + CLI（JSON/Markdown 输出） |

教学样例数据均为虚构。工具**不联网、不收集数据、零第三方依赖**（Python 标准库 + 原生 JS/SVG）。

---

## 网页沙盘

![EVM 挣值](docs/screenshots/evm.png)

![PERT 风险](docs/screenshots/pert.png)

打开方式：
- 直接双击 `docs/index.html`（离线可用，不依赖 CDN 或本地服务器）；或
- `python -m http.server 8000 --directory docs` 后访问 `http://127.0.0.1:8000/`；或
- 在线版 <https://dw032958-eng.github.io/cpm-commander/>。

功能：
- 内置 4 个样例：6 层住宅楼主体结构（46 天，14 个关键活动）、室内装修（含 SS 搭接，22 天）、实训楼 PERT 样例、住宅楼挣值样例；
- 活动表格可在线编辑（增删活动、改工期/名称/依赖，依赖写法 `A:FS:0,B:SS:3`），实时重算与中文校验提示；
- 甘特图（SVG）：ES–EF 实心条 + LS–LF 时差虚影，关键活动高亮；
- 延误怪兽：给任意活动加延误（或使用 `B+3` / `E+1` / `L+4` 预设），立刻看总工期变化与关键线路重排；
- EVM 仪表盘与 S 曲线（PV/EV/AC）、PERT 截止工期滑块与概率仪表、10 张考点翻转卡片 + 5 题「考考你」小测；
- 导入/导出项目 JSON、导出 Markdown 分析报告。

> 网页端 `docs/js/engine.js` 是 `engine/cpm_engine.py` 的逐字段移植，并与 Python 引擎做对拍测试（见 `docs/tests/`）。

---

## 命令行快速上手

要求 Python 3.10+，**无第三方依赖**。

```powershell
# 在 cpm-commander 目录下（Windows 建议加 -X utf8）
python -X utf8 engine/cli.py samples
python -X utf8 engine/cli.py analyze examples/residential_tower.json
python -X utf8 engine/cli.py analyze examples/residential_tower.json --md
python -X utf8 engine/cli.py simulate examples/residential_tower.json --delay "B=3,D=2"
python -X utf8 engine/cli.py evm examples/evm_sample.json
python -X utf8 engine/cli.py pert examples/school_library_pert.json --deadline 36
python -X utf8 engine/cli.py report examples/residential_tower.json --evm examples/evm_sample.json --delay "E=2" --out report.md
```

`--delay "B=3,D=2"` 表示 B 活动 +3 天、D 活动 +2 天；只写 `B` 等价于 +1 天。计算/输入错误时退出码为 2 并打印中文原因。

### 实测样例结果（可复现）

| 场景 | 结果 |
|---|---|
| 6 层住宅楼主体结构 | 总工期 **46 天**；关键线路 A→B→C→D→F→G→H→I→J→K→M→N→O→P；E 的 TF=1、L 的 TF=3 |
| 延误 `B+3, D+2` | 总工期 **51 天（+5）**，关键线路不变 |
| 延误 `E+1` | 总工期仍 **46 天**（总时差被吸收，线路不变） |
| 延误 `E+2` | 总工期 **47 天（+1）**，E 变成关键活动，关键线路切换：A→B→C→**E**→F→G→H→I→J→K→M→N→O→P，D 失去关键身份 |
| 延误 `L+4` | 总工期 **47 天（+1）**；L 变成关键活动，K、M 失去关键身份 |
| 室内装修（含 SS 搭接） | 总工期 **22 天**；关键线路 A→B→D→F→G→H |
| 挣值样例（第 10 月，BAC 1200 万元） | PV=1000、EV=960、AC=1120；CV=-160、SV=-40；CPI=0.8571、SPI=0.96；EAC(CPI 法)=1400 万元、VAC=-200 万元、TCPI=3.0；成本超支且进度落后 |
| PERT 样例（截止 36 天） | 期望工期 **32.1667 天**、σ=2.9107 天、按期概率 **0.9061**（P50=32.17、P80=34.62、P90=35.90、P95=36.95） |

---

## 作为 AI Agent 能力使用

### 1) 接入 DeepSeek Harness 的 MCP 连接器（stdio，已实测）

项目自带零依赖 MCP stdio server：`mcp/server.py`，提供 6 个工具：

`cpm_analyze` · `cpm_simulate_delay` · `evm_analyze` · `pert_analyze` · `cpm_report` · `cpm_list_samples`

在 DSH 中可用连接器管理接入（也可用配置页/`cordis.patch.yml`）：

```js
mcp_connector_configure({
  name: "工期指挥官 CPM Commander",
  serverName: "cpm-commander",
  transport: "stdio",
  command: "python",
  args: ["-X", "utf8", "<仓库路径>/mcp/server.py"],
  cwd: "<仓库路径>",
})
```

或任意 MCP 客户端的配置片段：

```json
{
  "mcpServers": {
    "cpm-commander": {
      "command": "python",
      "args": ["-X", "utf8", "<仓库路径>/mcp/server.py"],
      "cwd": "<仓库路径>"
    }
  }
}
```

工具参数示例：`cpm_analyze {"sample": "residential_tower"}` 或
`cpm_simulate_delay {"project": {...}, "changes": [{"id": "B", "add_duration": 3}]}`。
引擎报错会以 MCP 工具错误文本返回，不会让服务崩溃。

### 2) DSH Skill

`skills/gongqi-zhihuiguan/SKILL.md` 是可直接放进 DSH 技能目录的技能说明，教会 Agent 何时调用引擎、JSON 格式、口径与常见坑：

```powershell
# 复制到本机技能目录（Windows 示例）
Copy-Item -Recurse -Force skills\gongqi-zhihuiguan "$env:USERPROFILE\.dsh\skills\gongqi-zhihuiguan"
```

### 3) 直接嵌入 Python

```python
import sys
sys.path.insert(0, r"<仓库路径>/engine")
import cpm_engine as eng

project = eng.load_json("examples/residential_tower.json")
print(eng.analyze_project(project)["project_duration"])          # 46.0
print(eng.simulate_delay(project, [{"id": "E", "add_duration": 2}])["summary"])
print(eng.markdown_report(project))
```

### 4) 这个项目里用到的 DSH 新版 Agent 能力

- **Agent Teams / 后台子智能体**：母 Agent 负责引擎、MCP、Skill、发布流程，子智能体 `ui` 并行完成离线网页、截图与 E2E；共享工作目录、互不越界（UI 只写 `docs/`）。
- **自定义 MCP 连接器（stdio）**：在 DSH 里不写代码即可把 `mcp/server.py` 注册为 `cpm-commander` 工具组，Agent 在对话中直接调用 CPM/EVM/PERT 与报告生成。
- **Skill 自动发现**：`skills/gongqi-zhihuiguan/SKILL.md` 装进 `~/.dsh/skills` 后立即出现在技能目录，Agent 遇到工程进度题会自动加载口径与命令。
- **自动验收**：用 headless Edge CDP 跑 82 个真实交互检查点并生成 README 截图，配合 Python/JS 对拍与随机网络性质测试。

---

## 输入格式

### 项目 / 网络计划 JSON

```json
{
  "name": "示例项目",
  "unit": "天",
  "activities": [
    {"id": "A", "name": "场地平整", "duration": 2, "deps": []},
    {"id": "B", "name": "基础施工", "duration": 5, "deps": ["A"]},
    {"id": "C", "name": "主体结构", "duration": 9,
     "deps": ["A", {"id": "B", "type": "SS", "lag": 2}]}
  ]
}
```

- `deps` 字符串 = FS、lag 0；对象形式 `{"id": "B", "type": "FS|SS|FF|SF", "lag": 0}`，lag ≥ 0。
- 依赖 id 必须存在、不能循环、活动 id 唯一；`duration ≥ 0`（0 工期可作里程碑）。
- PERT 三点：活动加 `optimistic` / `most_likely` / `pessimistic`（满足 `o ≤ m ≤ p`），或 `"pert": {"o": 1, "m": 2, "p": 5}`；普通 CPM 仍使用 `duration`。

### EVM 挣值 JSON

```json
{
  "name": "住宅楼主体工程",
  "currency": "万元",
  "bac": 1200,
  "periods": [
    {"label": "第1月", "pv": 80, "ev": 72, "ac": 75},
    {"label": "第2月", "pv": 200, "ev": 190, "ac": 195}
  ]
}
```

`periods` 是**累计值**且需按时间升序；`bac` 可省略（取最后一期 `pv`）。

---

## 计算口径与公式

- **正向计算**（紧前 i → 紧后 j）：
  - FS：`ES_j ≥ EF_i + lag`
  - SS：`ES_j ≥ ES_i + lag`
  - FF：`EF_j ≥ EF_i + lag`
  - SF：`EF_j ≥ ES_i + lag`
  - 活动 `EF = ES + duration`，无紧前活动 `ES = 0`。
- **逆向计算**：所有活动都必须不迟于项目工期 T 完成（即使只有 SS/SF 紧后关系），`LF ≤ T`；再按 FS/FF 约束 LF、SS/SF 约束 LS。`LS = LF - duration`。
- **时差**：`TF = LS - ES`；`FF = min(T - EF, 各紧后关系松弛)`（把项目完工视为所有活动的虚拟紧后，因此 `FF ≤ TF`）；`TF≈0` 为关键活动，`0 < TF ≤ 2` 为次关键活动（需自适应单位则仅作提示）。
- **延误仿真**：`simulate_delay` 增加活动工期后重新正推/逆推，输出工期变化、关键线路变化、新增/失去关键活动、逐活动 ES/EF/TF 前后值。`delay_tolerance` 给出每个活动在当前网络下的总时差（可承受的最大延误）。
- **EVM**：`CV=EV-AC`，`SV=EV-PV`，`CPI=EV/AC`，`SPI=EV/PV`；
  `EAC(CPI)=BAC/CPI`；`EAC(综合)=AC+(BAC-EV)/(CPI×SPI)`；`EAC(计划)=AC+(BAC-EV)`；
  `VAC=BAC-EAC(CPI)`；`TCPI(BAC)=(BAC-EV)/(BAC-AC)`；`ETC=EAC(CPI)-AC`。
  `CPI<1`、`SPI<1` 分别表示成本超支、进度落后。
- **PERT**：`te=(o+4m+p)/6`，`var=((p-o)/6)²`；仅对关键线路活动的方差求和并开方（近似假设关键线路不变），
  `P(T≤Dline) ≈ Φ((Dline-Σte)/σ)`；给出 P50/P80/P90/P95 置信工期。确定型工期（无三点估计）会给 warning，σ=0 时不计算概率。
- **边界**：以连续时间计，不含周末/节假日/工作日历、资源约束、流水节拍；货币单位由输入数据自定。EVM 的 BAC=AC 或 PV=0 等边界会给出 null 与 warning，不强行编数。

---

## 项目结构

```
cpm-commander/
├─ engine/
│  ├─ cpm_engine.py        # 核心引擎（CPM / 延误 / EVM / PERT / Markdown 报告）
│  ├─ cli.py               # 命令行
│  ├─ test_engine.py       # 41 项单元测试 + 随机网络性质测试
│  └─ test_cli.py          # 8 项 CLI 冒烟测试
├─ examples/               # 教学样例 JSON（住宅楼、室内装修、PERT 实训楼、EVM）
├─ docs/                   # 离线互动网页沙盘（GitHub Pages）
│  ├─ index.html · css/style.css · js/engine.js · js/app.js
│  ├─ tests/               # gen_expected.py、expected.json、browser_check.mjs（Edge E2E）
│  ├─ screenshots/         # hero / cpm / evm / pert / project / learn 共 6 张
│  └─ assets/fonts/        # 得意黑 Smiley Sans 与 LICENSE-得意黑.txt（OFL 1.1）
├─ mcp/
│  ├─ server.py            # 零依赖 MCP stdio server（6 工具）
│  └─ test_server.py       # 12 项协议/工具/子进程测试
├─ skills/gongqi-zhihuiguan/SKILL.md   # DSH Agent Skill
├─ preview/                # 自动生成的报告等预览产物
├─ .github/workflows/      # CI + GitHub Pages 部署
└─ LICENSE                 # MIT（字体为 SIL OFL 1.1，见 docs/assets/fonts）
```

---

## 测试

```powershell
python -X utf8 -m unittest discover -s engine -p "test_*.py"
python -X utf8 -m unittest discover -s mcp -p "test_*.py"
node docs/js/engine.test.mjs

# 浏览器 E2E（先在一个终端启动静态服务）
python -m http.server 8765 --directory docs
node docs/tests/browser_check.mjs docs/screenshots
```

`docs/tests/expected.json` 由 `python docs/tests/gen_expected.py` 调用 Python 引擎生成，
`engine.test.mjs` 用它逐项对拍 JS 引擎；`browser_check.mjs` 使用本机 Edge headless CDP 跑 82 个
真实点击/输入检查点并重新生成截图（需 Node 22+ 与 Edge，支持 `CPM_BASE` 环境变量改地址）。

引擎测试除固定样例外，还包含随机网络性质测试：
- 每个活动从无紧前到多紧前、四种搭接随机组合，验证约束满足；
- **总时差** = 该活动可以整体后移而不推迟总工期的最大天数（通过添加虚拟紧前活动强制后移）；
- **自由时差** = 不推动任何紧后活动最早开始、也不推迟项目完工的最大后移量，验证 `FF ≤ TF`；
- 验证增加工期不影响原始输入（纯函数）。

> 实测：engine + CLI **Ran 49 tests OK**；MCP **Ran 12 tests OK**；JS 对拍 **138 通过 / 0 失败**；
> 浏览器 E2E **82 检查点全部通过，控制台 0 错误**。

---

## 说明与已知边界

- 关键线路输出：`critical_activities` 列出全部 `TF≈0` 的活动（多关键线路时都在列），`critical_path` 在多条关键线路时只返回长度最长的一条关键链，`critical_links` 给出所有关键连接关系；用 SS/SF 搭接时关键链可能不是经典 FS 单链。
- 本工具是学习/辅助工具，不能替代项目实际合同工期、施工组织设计与专业造价/进度工程师复核；样例数据均为教学虚构。
- 仓库字体「得意黑 Smiley Sans」以 SIL OFL 1.1 许可使用，来源与许可文本见 `docs/assets/fonts/`。
- 网页只做本地状态与下载，无任何统计/上报。

## License

代码：MIT（见 [LICENSE](LICENSE)）。字体：SIL OFL 1.1。
