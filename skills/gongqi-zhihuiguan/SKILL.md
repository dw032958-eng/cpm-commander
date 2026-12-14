---
name: gongqi-zhihuiguan
description: 工期指挥官（CPM Commander）——用本地零依赖引擎做工程管理计算：关键线路法 CPM（ES/EF/LS/LF/总时差/自由时差、FS/SS/FF/SF 搭接）、工期延误 what-if、挣值 EVM、PERT 三点估计与按期概率、生成 Markdown 报告。用户问"这个网络计划总工期多少/关键线路/总时差/自由时差/延误几天影响工期吗/挣值 CPI SPI/EAC/PERT 按期概率/帮我排个工期"，或需要检查/计算工程进度管理作业时使用。有项目 JSON 或自然语言活动清单时也可用。
---

# 工期指挥官（CPM Commander）使用技能

零依赖 Python 引擎在 `D:\deepseek-dsh\cpm-commander\engine\cpm_engine.py`，CLI 在 `engine\cli.py`，MCP server 在 `mcp\server.py`，互动网页在 `docs\index.html`。计算必须用引擎，不要凭心算。

## 什么时候用
- 给出一组活动（名称/工期/紧前关系），问：总工期、关键线路、某活动 ES/EF/LS/LF、总时差、自由时差、是否关键。
- what-if：某活动延误 N 天，工期会拖多久、关键线路会不会换、哪些活动变成关键、某活动最多能拖几天。
- 含 SS/FF/SF 搭接、lag 的进度计划。
- 挣值：给定各期 PV/EV/AC、BAC，算 CV/SV/CPI/SPI、EAC、VAC、TCPI、完工百分比、给纠偏判断。
- PERT：活动乐观/最可能/悲观工期，算期望工期、方差、给定 deadline 的按期概率、P80/P90/P95。
- 要一份可交的中文 Markdown 分析报告。

## 怎么调用

### 方式 A：Python 引擎（最稳）
```python
import sys; sys.path.insert(0, r"D:\deepseek-dsh\cpm-commander\engine")
import cpm_engine as eng
r = eng.analyze_project(project)          # CPM
r = eng.simulate_delay(project, [{"id": "B", "add_duration": 3}])
r = eng.analyze_evm(evm_data)
r = eng.analyze_pert(project, deadline=50)
md = eng.markdown_report(project, evm=evm_data, delay_changes=changes)
```
也可直接跑 CLI（在 `D:\deepseek-dsh\cpm-commander` 下，`python -X utf8`）：
```
python engine/cli.py analyze examples/residential_tower.json
python engine/cli.py analyze project.json --md
python engine/cli.py simulate examples/residential_tower.json --delay "B=3,D=2"
python engine/cli.py evm examples/evm_sample.json
python engine/cli.py pert examples/school_library_pert.json --deadline 36
python engine/cli.py report examples/residential_tower.json --evm examples/evm_sample.json --delay "E=2" --out report.md
python engine/cli.py samples
```
`--delay "B=3,D=2"` 中只写 `B` 等价于 +1 天；错误输入退出码 2 并打印中文原因。

### 方式 B：MCP 工具（若已连接）
工具：`cpm_analyze`、`cpm_simulate_delay`、`evm_analyze`、`pert_analyze`、`cpm_report`、`cpm_list_samples`。每个工具都接受 `sample`（`residential_tower` / `interior_fitout` / `evm_sample` / `school_library_pert`）或自定义 `project` / `data` 对象。没连接时用方式 A。

### 方式 C：网页沙盘
用浏览器打开 `D:\deepseek-dsh\cpm-commander\docs\index.html`（或 GitHub Pages），可直接编辑活动、看甘特图、拖延误滑块、看 EVM S 曲线和 PERT 概率。适合展示给用户或让用户自己玩。

## 项目 JSON 格式
```json
{
  "name": "示例项目",
  "unit": "天",
  "activities": [
    {"id": "A", "name": "场地平整", "duration": 2, "deps": []},
    {"id": "B", "name": "基础施工", "duration": 5, "deps": ["A"]},
    {"id": "C", "name": "主体结构", "duration": 9, "deps": ["A", {"id": "B", "type": "SS", "lag": 2}]}
  ]
}
```
- `deps` 字符串 = FS 搭接、lag 0。对象形式：`{"id": "B", "type": "FS|SS|FF|SF", "lag": 0}`，lag 可为小数、不能为负。
- 每个活动 id 唯一；依赖必须存在；不能有循环；工期 ≥ 0（0 工期可做里程碑）。
- PERT 三点：活动加 `optimistic` / `most_likely` / `pessimistic`（满足 o ≤ m ≤ p），或 `"pert": {"o": 1, "m": 2, "p": 5}`；`duration` 仍必填并用于普通 CPM。
- EVM 数据：`{"name": "...", "currency": "万元", "bac": 1200, "periods": [{"label": "第1月", "pv": 100, "ev": 90, "ac": 95}]}`，periods 为累计值；`bac` 省略时取最后一期 pv；EV/AC 至少需要 PV > 0 才有意义。

## 关键口径（给用户解释时别搞错）
- 正向：FS：ES_j ≥ EF_i + lag；SS：ES_j ≥ ES_i + lag；FF：EF_j ≥ EF_i + lag；SF：EF_j ≥ ES_i + lag。
- 逆向：所有活动 LF ≤ 项目工期 T；总时差 TF = LS − ES；自由时差 FF = min(T − EF, 各紧后关系约束松弛)（项目完工视为所有活动的虚拟紧后，所以 FF ≤ TF）。
- 关键活动 = TF ≈ 0；关键线路按关键连接上最长链输出；`near_critical` 是 0 < TF ≤ 2 的活动。
- 含 SS/SF 搭接时，关键线路可能不是 FS 教材上的那种单一路径，解释时以引擎输出的 `critical_links` 为准。
- EVM：CV=EV−AC，SV=EV−PV，CPI=EV/AC，SPI=EV/PV；EAC(CPI 法)=BAC/CPI，EAC(综合)=AC+(BAC−EV)/(CPI×SPI)，EAC(计划法)=AC+(BAC−EV)；VAC=BAC−EAC；TCPI=(BAC−EV)/(BAC−AC)。CPI/SPI < 1 分别代表成本超支/进度落后。
- PERT：te=(o+4m+p)/6，var=((p−o)/6)²；只对关键线路上活动求和方差，正态近似算 P(T ≤ deadline)；这是近似，不是精确分布。
- 报告和回答中注明样例/输入数据为教学或用户提供，不要把虚构数据当真实项目结论。

## 常见坑
- 中文 Windows 用 `python -X utf8` 防止编码问题；`python3` 可能是假 stub，本机用 `python`。
- 别把“加长某活动工期”和“整体后移该活动”混淆：引擎的延误分析是增加活动工期，不是平移。
- 总时差=0 的活动未必都在同一条关键线路上（多条关键线路/SS 关系），回答时列全 `critical_activities` 并可说明关键链。
- 用户给自然语言活动清单时，先自己整理成项目 JSON 并检查依赖闭环，再调引擎；有任何不确定的工期/关系先按合理假设并明确标出假设。
- 如果用户只要结果，就简洁给出总工期、关键线路、关键活动时差；需要报告时再调 `markdown_report` 或网页导出。
