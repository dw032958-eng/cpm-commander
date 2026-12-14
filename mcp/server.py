#!/usr/bin/env python3
"""工期指挥官 MCP server（零第三方依赖，stdio 传输）。

支持标准 MCP 的新行分隔 JSON-RPC：initialize / notifications/initialized /
tools/list / tools/call / ping。任何 MCP 客户端（DeepSeek Harness、Claude Desktop 等）
都可以通过 stdio 接入：

    python -X utf8 mcp/server.py

工具列表：
    cpm_analyze          CPM 正推/逆推：ES/EF/LS/LF/TF/FF、关键线路
    cpm_simulate_delay   工期延误 what-if（单/多活动）
    evm_analyze          挣值分析（EVM）
    pert_analyze         PERT 三点估计与按期概率
    cpm_report           生成完整 Markdown 分析报告
    cpm_list_samples     列出内置教学样例
"""
from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ENGINE_DIR = os.path.join(ROOT, "engine")
EXAMPLES_DIR = os.path.join(ROOT, "examples")
if ENGINE_DIR not in sys.path:
    sys.path.insert(0, ENGINE_DIR)

import cpm_engine as eng  # noqa: E402

SERVER_NAME = "cpm-commander"
SERVER_VERSION = eng.VERSION

SAMPLE_META = {
    "residential_tower": ("6 层住宅楼主体结构", "16 个活动、总工期 46 天、FS 网络，含平行线路与时差"),
    "interior_fitout": ("室内装修工程（含 SS 搭接）", "8 个活动、总工期 22 天，含 SS 搭接关系"),
    "evm_sample": ("住宅楼主体工程挣值样例", "10 期 PV/EV/AC 累计数据，BAC 1200 万元"),
    "school_library_pert": ("实训楼改造工程（PERT 三点估计）", "7 个活动均带乐观/最可能/悲观工期，用于 PERT 风险分析"),
}
PROJECT_SAMPLES = ["residential_tower", "interior_fitout", "school_library_pert"]
EVM_SAMPLES = ["evm_sample"]


class ToolError(Exception):
    pass


def _project_arg(args: dict[str, Any]) -> dict[str, Any]:
    project = args.get("project")
    sample = args.get("sample")
    if project is not None:
        if not isinstance(project, dict):
            raise ToolError("参数 project 必须是 JSON 对象")
        return project
    if sample:
        return _load_sample(str(sample))
    raise ToolError("必须提供 project（项目 JSON 对象）或 sample（样例名，可用 cpm_list_samples 查看）")


def _load_sample(name: str) -> dict[str, Any]:
    key = name.strip()
    if key.endswith(".json"):
        key = key[:-5]
    path = os.path.join(EXAMPLES_DIR, key + ".json")
    if not os.path.isfile(path):
        raise ToolError(f"未知样例 {name!r}，可选：{', '.join(SAMPLE_META)}")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError) as exc:
        raise ToolError(f"读取样例失败：{exc}")


def _text_result(payload: Any) -> dict[str, Any]:
    if isinstance(payload, str):
        text = payload
    else:
        text = json.dumps(payload, ensure_ascii=False, indent=2)
    result: dict[str, Any] = {"content": [{"type": "text", "text": text}]}
    if isinstance(payload, (dict, list)):
        result["structuredContent"] = {"result": payload}
    return result


TOOLS: list[dict[str, Any]] = [
    {
        "name": "cpm_analyze",
        "description": (
            "关键线路法（CPM）分析：根据活动清单（id、name、duration、deps）计算 "
            "ES/EF/LS/LF、总时差 TF、自由时差 FF、关键活动、关键线路、近似关键活动。"
            "支持 FS/SS/FF/SF 四种搭接关系与 lag。deps 可写 ['A','B'] 或 "
            "[{'id':'A','type':'FS','lag':2}]。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {
                    "type": "object",
                    "description": "项目对象：{name?, unit?, activities:[{id,name,duration,deps?}]}",
                },
                "sample": {
                    "type": "string",
                    "enum": PROJECT_SAMPLES,
                    "description": "使用内置教学样例代替 project",
                },
            },
        },
    },
    {
        "name": "cpm_simulate_delay",
        "description": (
            "工期延误 what-if：给定一个或多个活动的工期增加量，重算总工期、关键线路变化、"
            "新增/失去的关键活动以及每个活动 ES/EF/TF 的变化。changes 例：[{'id':'B','add_duration':3}]。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "object", "description": "项目对象"},
                "sample": {"type": "string", "enum": PROJECT_SAMPLES},
                "changes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "add_duration": {"type": "number"},
                        },
                        "required": ["id", "add_duration"],
                    },
                    "description": "活动工期增量列表（不可为负）",
                },
            },
            "required": ["changes"],
        },
    },
    {
        "name": "evm_analyze",
        "description": (
            "挣值管理（EVM）分析：输入 periods 累计数据（label、pv、ev、ac）和 bac，返回 "
            "CV/SV/CPI/SPI、EAC（CPI 法/综合法/计划法）、VAC、TCPI、完工百分比、判定结论与逐期序列。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "data": {
                    "type": "object",
                    "description": "EVM 数据：{name?, currency?, bac?, periods:[{label,pv,ev,ac}]}",
                },
                "sample": {"type": "string", "enum": EVM_SAMPLES},
            },
        },
    },
    {
        "name": "pert_analyze",
        "description": (
            "PERT 三点估计：用每个活动的 optimistic/most_likely/pessimistic 或 pert:{o,m,p} 计算期望工期、"
            "关键线路方差与标准差；可选 deadline 给出按期完成概率与 P50/P80/P90/P95 置信工期。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "object"},
                "sample": {"type": "string", "enum": PROJECT_SAMPLES},
                "deadline": {"type": "number", "description": "目标/截止工期（单位与项目一致）"},
            },
        },
    },
    {
        "name": "cpm_report",
        "description": "把 CPM 分析、EVM 分析（可选）与延误模拟（可选）汇总为一份中文 Markdown 报告。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "object"},
                "sample": {"type": "string", "enum": PROJECT_SAMPLES},
                "evm": {"type": "object", "description": "可选的 EVM 数据对象"},
                "evm_sample": {"type": "string", "enum": EVM_SAMPLES},
                "delay_changes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"id": {"type": "string"}, "add_duration": {"type": "number"}},
                        "required": ["id", "add_duration"],
                    },
                },
            },
        },
    },
    {
        "name": "cpm_list_samples",
        "description": "列出内置教学样例（名称、说明、总工期/造价等摘要）。",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def _call_tool(name: str, args: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(args, dict):
        args = {}
    if name == "cpm_analyze":
        result = eng.analyze_project(_project_arg(args))
        return _text_result(result)
    if name == "cpm_simulate_delay":
        project = _project_arg(args)
        changes = args.get("changes")
        if not isinstance(changes, list) or not changes:
            raise ToolError("changes 必须是非空数组，例如 [{'id':'B','add_duration':3}]")
        result = eng.simulate_delay(project, changes)
        return _text_result(result)
    if name == "evm_analyze":
        data = args.get("data")
        if data is None:
            data = _load_sample(str(args.get("sample") or "evm_sample"))
        if not isinstance(data, dict):
            raise ToolError("data 必须是 EVM JSON 对象")
        return _text_result(eng.analyze_evm(data))
    if name == "pert_analyze":
        project = _project_arg(args)
        deadline = args.get("deadline")
        if deadline is not None:
            try:
                deadline = float(deadline)
            except (TypeError, ValueError):
                raise ToolError("deadline 必须是数字")
        return _text_result(eng.analyze_pert(project, deadline=deadline))
    if name == "cpm_report":
        project = _project_arg(args)
        evm_data = args.get("evm")
        if evm_data is None and args.get("evm_sample"):
            evm_data = _load_sample(str(args["evm_sample"]))
        if evm_data is not None and not isinstance(evm_data, dict):
            raise ToolError("evm 必须是 EVM JSON 对象")
        changes = args.get("delay_changes")
        if changes is not None and not isinstance(changes, list):
            raise ToolError("delay_changes 必须是数组")
        report = eng.markdown_report(project, evm=evm_data, delay_changes=changes)
        return _text_result(report)
    if name == "cpm_list_samples":
        items = []
        for key, (title, desc) in SAMPLE_META.items():
            path = os.path.join(EXAMPLES_DIR, key + ".json")
            if not os.path.isfile(path):
                continue
            item: dict[str, Any] = {"sample": key, "title": title, "description": desc}
            try:
                with open(path, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if key == "evm_sample":
                    r = eng.analyze_evm(raw)
                    item.update({
                        "type": "evm", "bac": r.get("bac"), "currency": r.get("currency"),
                        "cpi": r.get("cpi"), "spi": r.get("spi"),
                    })
                else:
                    r = eng.analyze_project(raw)
                    item.update({
                        "type": "cpm", "activities": len(r["activities"]),
                        "project_duration": r["project_duration"], "unit": r["unit"],
                        "critical_path": r["critical_path"],
                    })
            except Exception as exc:  # 样例文件损坏不应导致整个列表失败
                item["error"] = str(exc)
            items.append(item)
        return _text_result({"ok": True, "samples": items})
    raise ToolError(f"未知工具：{name}")


def handle_message(msg: Any) -> dict[str, Any] | None:
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None,
                "error": {"code": -32600, "message": "Invalid Request"}}
    method = msg.get("method")
    msg_id = msg.get("id")
    is_notification = "id" not in msg
    if msg.get("jsonrpc") != "2.0" or not isinstance(method, str):
        if is_notification:
            return None
        return {"jsonrpc": "2.0", "id": msg_id,
                "error": {"code": -32600, "message": "Invalid Request"}}
    params = msg.get("params") or {}

    def ok(result: Any) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}

    def err(code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}

    if method == "initialize":
        protocol = params.get("protocolVersion") if isinstance(params, dict) else None
        return ok({
            "protocolVersion": protocol or "2024-11-05",
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": SERVER_NAME, "title": "工期指挥官 CPM Commander", "version": SERVER_VERSION},
            "instructions": (
                "工程管理计算助手：CPM 关键线路/时差、工期延误 what-if、EVM 挣值、PERT 风险与 Markdown 报告。"
                "可直接传 sample（residential_tower/interior_fitout）或 project 对象。"
            ),
        })
    if method in ("notifications/initialized", "initialized"):
        return None
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok({"tools": TOOLS})
    if method == "tools/call":
        if not isinstance(params, dict):
            return err(-32602, "Invalid params")
        name = params.get("name")
        args = params.get("arguments") or {}
        if not isinstance(name, str):
            return err(-32602, "缺少工具名 name")
        if not isinstance(args, dict):
            return err(-32602, "arguments 必须是对象")
        try:
            result = _call_tool(name, args)
            return ok(result)
        except (eng.EngineError, ToolError) as exc:
            return ok({
                "isError": True,
                "content": [{"type": "text", "text": f"错误：{exc}"}],
            })
        except Exception as exc:  # 不让单个工具异常打断服务器
            return ok({
                "isError": True,
                "content": [{"type": "text", "text": f"内部错误：{exc}\n{traceback.format_exc(limit=3)}"}],
            })
    if is_notification:
        return None
    return err(-32601, f"Method not found: {method}")


def _write(msg: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(msg, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> int:
    # 统一用 UTF-8，避免 Windows 控制台默认编码导致中文乱码
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            _write({"jsonrpc": "2.0", "id": None,
                    "error": {"code": -32700, "message": "Parse error"}})
            continue
        response = handle_message(msg)
        if response is not None:
            _write(response)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
