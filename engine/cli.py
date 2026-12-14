#!/usr/bin/env python3
"""工期指挥官命令行工具（零依赖）。

用法示例：
  python engine/cli.py analyze examples/residential_tower.json
  python engine/cli.py simulate examples/residential_tower.json --delay "B=3"
  python engine/cli.py evm examples/evm_sample.json
  python engine/cli.py pert examples/residential_tower.json --deadline 50
  python engine/cli.py report examples/residential_tower.json --evm examples/evm_sample.json --out report.md
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import cpm_engine as eng  # noqa: E402

REPO_ROOT = HERE.parent


class CliError(Exception):
    """命令行可预期的错误：统一打印到 stderr 并返回退出码 2。"""


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except Exception:
            pass


def _read_json(path: str):
    try:
        with open(path, "r", encoding="utf-8-sig") as fh:
            return json.load(fh)
    except FileNotFoundError:
        raise CliError(f"找不到文件：{path}")
    except json.JSONDecodeError as exc:
        raise CliError(f"JSON 解析失败（{path}）：第 {exc.lineno} 行第 {exc.colno} 列，{exc.msg}")


def _parse_delay(text: str) -> list[dict]:
    """解析 "B=3,D=2" → [{'id':'B','add_duration':3}, ...]"""
    changes = []
    for piece in text.replace("，", ",").split(","):
        piece = piece.strip()
        if not piece:
            continue
        if "=" in piece:
            aid, delta = piece.split("=", 1)
            try:
                changes.append({"id": aid.strip(), "add_duration": float(delta)})
            except ValueError:
                raise CliError(f"无法解析延误参数：{piece}（格式应为 活动id=增加天数）")
        else:
            changes.append({"id": piece, "add_duration": 1.0})
    if not changes:
        raise CliError("--delay 至少需要一个活动，例如 --delay B=3")
    return changes


def _dump(obj) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def cmd_samples(_args) -> int:
    folder = REPO_ROOT / "examples"
    for path in sorted(folder.glob("*.json")):
        print(path.name)
    return 0


def cmd_analyze(args) -> int:
    project = _read_json(args.file)
    if args.md:
        print(eng.markdown_report(project))
    else:
        _dump(eng.analyze_project(project))
    return 0


def cmd_simulate(args) -> int:
    project = _read_json(args.file)
    if args.changes_file:
        changes = _read_json(args.changes_file)
    elif args.delay:
        changes = _parse_delay(args.delay)
    else:
        raise CliError("simulate 需要 --delay \"B=3\" 或 --changes-file changes.json")
    _dump(eng.simulate_delay(project, changes))
    return 0


def cmd_evm(args) -> int:
    data = _read_json(args.file)
    _dump(eng.analyze_evm(data))
    return 0


def cmd_pert(args) -> int:
    project = _read_json(args.file)
    _dump(eng.analyze_pert(project, deadline=args.deadline))
    return 0


def cmd_report(args) -> int:
    project = _read_json(args.file)
    evm = _read_json(args.evm) if args.evm else None
    changes = _parse_delay(args.delay) if args.delay else None
    text = eng.markdown_report(project, evm=evm, delay_changes=changes)
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
        print(f"已写入 {out}")
    else:
        print(text)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="gongqi-zhihuiguan", description="工期指挥官 · 工程管理计算引擎 CLI")
    parser.add_argument("--version", action="version", version=f"cpm-engine {eng.VERSION}")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("analyze", help="关键路径分析（CPM）")
    p.add_argument("file", help="项目 JSON 文件")
    p.add_argument("--md", action="store_true", help="输出 Markdown 报告而不是 JSON")
    p.set_defaults(func=cmd_analyze)

    p = sub.add_parser("simulate", help="延误冲击仿真")
    p.add_argument("file", help="项目 JSON 文件")
    p.add_argument("--delay", help='延误设置，如 "B=3,D=2"')
    p.add_argument("--changes-file", help="变更 JSON 文件")
    p.set_defaults(func=cmd_simulate)

    p = sub.add_parser("evm", help="挣值分析")
    p.add_argument("file", help="EVM JSON 文件")
    p.set_defaults(func=cmd_evm)

    p = sub.add_parser("pert", help="PERT 三时估计与按期概率")
    p.add_argument("file", help="项目 JSON 文件（活动可含 optimistic/most_likely/pessimistic）")
    p.add_argument("--deadline", type=float, help="要求完工期限（天）")
    p.set_defaults(func=cmd_pert)

    p = sub.add_parser("report", help="生成 Markdown 分析报告")
    p.add_argument("file", help="项目 JSON 文件")
    p.add_argument("--evm", help="EVM JSON 文件（可选）")
    p.add_argument("--delay", help='延误设置，如 "B=3"（可选）')
    p.add_argument("--out", help="输出文件路径")
    p.set_defaults(func=cmd_report)

    p = sub.add_parser("samples", help="列出内置样例")
    p.set_defaults(func=cmd_samples)
    return parser


def main(argv=None) -> int:
    _configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except CliError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2
    except eng.EngineError as exc:
        print(f"计算错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
