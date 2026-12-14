#!/usr/bin/env python3
"""从 Python 参考引擎生成期望结果（用于 docs/js/engine.test.mjs 对拍）。

运行：python -X utf8 docs/tests/gen_expected.py
输出：docs/tests/expected.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DOCS = HERE.parent
sys.path.insert(0, str(ROOT / "engine"))

import cpm_engine as eng  # noqa: E402

EXAMPLES = ROOT / "examples"


def load(name: str):
    return json.loads((EXAMPLES / name).read_text(encoding="utf-8"))


def proj(activities, name="test"):
    return {"name": name, "unit": "天", "activities": activities}


def act(aid, dur, deps=None, **extra):
    row = {"id": aid, "name": aid, "duration": dur, "deps": deps or []}
    row.update(extra)
    return row


def build():
    out = {
        "meta": {"engine_version": eng.VERSION, "eps": eng.EPS},
        "samples": {
            "residential_tower": load("residential_tower.json"),
            "interior_fitout": load("interior_fitout.json"),
            "school_library_pert": load("school_library_pert.json"),
            "evm_sample": load("evm_sample.json"),
        },
        "analyze": {},
        "delay": {},
        "pert": {},
        "evm": {},
        "report": {},
        "errors": [],
    }

    analyze_cases = {
        "chain": proj([act("A", 2), act("B", 3, ["A"]), act("C", 4, ["B"])]),
        "parallel_paths": proj([
            act("A", 1), act("B", 2, ["A"]), act("C", 5, ["A"]), act("D", 1, ["B", "C"]),
        ]),
        "parallel_critical": proj([
            act("A", 1), act("B", 4, ["A"]), act("C", 4, ["A"]), act("D", 1, ["B", "C"]),
        ]),
        "free_float": proj([
            act("A", 2), act("B", 2, ["A"]), act("C", 4, ["A"]),
            act("E", 1, ["B", "C"]), act("G", 1, ["B"]),
        ]),
        "ss_relation": proj([
            act("A", 2), act("B", 3, [{"id": "A", "type": "SS", "lag": 4}]),
        ]),
        "ff_relation": proj([
            act("A", 5), act("B", 2, [{"id": "A", "type": "FF", "lag": 2}]),
        ]),
        "sf_relation": proj([
            act("A", 2), act("B", 4, [{"id": "A", "type": "SF", "lag": 1}]),
        ]),
        "sf_relation_2": proj([
            act("A", 2), act("B", 4, [{"id": "A", "type": "SF", "lag": 6}]),
        ]),
        "milestone": proj([act("A", 0), act("B", 3, ["A"]), act("M", 0, ["B"])]),
        "float_duration": proj([act("A", 1.5), act("B", 2.25, ["A"])]),
        "mixed_relations": proj([
            {"id": "A", "name": "A", "duration": 4, "deps": []},
            {"id": "B", "name": "B", "duration": 3, "deps": [{"id": "A", "type": "SS", "lag": 2}]},
            {"id": "C", "name": "C", "duration": 5, "deps": ["A", {"id": "B", "type": "FF", "lag": 1}]},
            {"id": "D", "name": "D", "duration": 2, "deps": [{"id": "C", "type": "SF", "lag": 8}, "B"]},
            {"id": "E", "name": "E", "duration": 1, "deps": ["D", {"id": "A", "type": "SS", "lag": 5}]},
        ]),
        "two_isolated": proj([act("A", 2), act("B", 5)]),
        "nested_pert_ignored_by_cpm": proj([
            {"id": "A", "name": "A", "duration": 3, "deps": [],
             "pert": {"optimistic": 2, "most_likely": 3, "pessimistic": 4}},
        ]),
        "residential": load("residential_tower.json"),
        "interior": load("interior_fitout.json"),
        "school_pert": load("school_library_pert.json"),
        "unnamed": {"activities": [act("A", 1)]},
    }
    for key, project in analyze_cases.items():
        out["analyze"][key] = {"project": project, "expected": eng.analyze_project(project)}

    delay_cases = {
        "res_B3": (analyze_cases["residential"], [{"id": "B", "add_duration": 3}]),
        "res_E1": (analyze_cases["residential"], [{"id": "E", "add_duration": 1}]),
        "res_E2": (analyze_cases["residential"], [{"id": "E", "add_duration": 2}]),
        "res_L4": (analyze_cases["residential"], [{"id": "L", "add_duration": 4}]),
        "res_L3": (analyze_cases["residential"], [{"id": "L", "add_duration": 3}]),
        "res_B1_B2": (analyze_cases["residential"], [{"id": "B", "add_duration": 1}, {"id": "B", "add_duration": 2}]),
        "res_zero": (analyze_cases["residential"], [{"id": "P", "add_duration": 0}]),
        "res_dict_form": (analyze_cases["residential"], {"id": "B", "add_duration": 3}),
        "res_delta_alias": (analyze_cases["residential"], [{"id": "B", "delta": 3}]),
        "res_float": (analyze_cases["residential"], [{"id": "E", "add_duration": 0.5}]),
        "interior_C2": (analyze_cases["interior"], [{"id": "C", "add_duration": 2}]),
        "interior_A10": (analyze_cases["interior"], [{"id": "A", "add_duration": 10}]),
        "school_C5": (analyze_cases["school_pert"], [{"id": "C", "add_duration": 5}]),
        "mixed_B3": (analyze_cases["mixed_relations"], [{"id": "B", "add_duration": 3}]),
    }
    for key, (project, changes) in delay_cases.items():
        out["delay"][key] = {
            "project": project,
            "changes": changes,
            "expected": eng.simulate_delay(project, changes),
        }

    pert_cases = {
        "residential_none": (analyze_cases["residential"], None),
        "residential_d50": (analyze_cases["residential"], 50),
        "residential_d40": (analyze_cases["residential"], 40),
        "interior_d30": (analyze_cases["interior"], 30),
        "school_none": (analyze_cases["school_pert"], None),
        "school_d35": (analyze_cases["school_pert"], 35),
        "school_d30": (analyze_cases["school_pert"], 30),
        "single_deadline6": (proj([
            {"id": "A", "name": "A", "duration": 4, "optimistic": 2, "most_likely": 4, "pessimistic": 12},
        ]), 6),
        "single_no_deadline": (proj([
            {"id": "A", "name": "A", "duration": 4, "optimistic": 2, "most_likely": 4, "pessimistic": 12},
        ]), None),
        "chain_variance": (proj([
            {"id": "A", "duration": 3, "optimistic": 2, "most_likely": 3, "pessimistic": 4},
            {"id": "B", "duration": 4, "optimistic": 3, "most_likely": 4, "pessimistic": 11, "deps": ["A"]},
            {"id": "C", "duration": 2, "optimistic": 1, "most_likely": 2, "pessimistic": 3, "deps": ["B"]},
        ]), 40),
        "nested_pert": (proj([
            {"id": "A", "name": "A", "duration": 4, "deps": [],
             "pert": {"o": 2, "m": 4, "p": 12}},
            {"id": "B", "name": "B", "duration": 2, "deps": ["A"],
             "pert": {"optimistic": 1, "most_likely": 2, "pessimistic": 3}},
        ]), 12),
        "zero_sigma_deadline": (proj([act("A", 3), act("B", 2, ["A"])]), 6),
        "zero_sigma_early": (proj([act("A", 3), act("B", 2, ["A"])]), 4),
        "zero_duration": (proj([act("A", 0)]), 0),
        "custom_deadline_high": (analyze_cases["residential"], 100),
        "deadline_zero": (analyze_cases["residential"], 0),
        "mixed": (analyze_cases["mixed_relations"], 25),
    }
    for key, (project, deadline) in pert_cases.items():
        out["pert"][key] = {
            "project": project,
            "deadline": deadline,
            "expected": eng.analyze_pert(project, deadline=deadline),
        }

    evm_cases = {
        "sample": load("evm_sample.json"),
        "bac_default": {"periods": [
            {"label": "1", "pv": 100, "ev": 100, "ac": 100},
            {"label": "2", "pv": 200, "ev": 150, "ac": 160},
        ]},
        "zero_ac": {"periods": [{"label": "1", "pv": 100, "ev": 0, "ac": 0}]},
        "zero_pv": {"periods": [{"label": "1", "pv": 0, "ev": 0, "ac": 10}], "bac": 100},
        "zero_ac_ev50": {"periods": [{"label": "1", "pv": 100, "ev": 50, "ac": 0}], "bac": 100},
        "zero_pv_ev50": {"periods": [{"label": "1", "pv": 0, "ev": 50, "ac": 60}], "bac": 100},
        "cost_save_sched_ahead": {"name": "双优", "currency": "元", "bac": 100,
                                  "periods": [{"label": "第1月", "pv": 40, "ev": 50, "ac": 45}]},
        "both_bad": {"name": "双输", "currency": "万元", "bac": 50,
                     "periods": [{"label": "第1月", "pv": 8, "ev": 7, "ac": 9},
                                 {"label": "第2月", "pv": 18, "ev": 16, "ac": 20},
                                 {"label": "第3月", "pv": 30, "ev": 27, "ac": 32},
                                 {"label": "第4月", "pv": 42, "ev": 36, "ac": 45}]},
        "period_label_fallback": {"periods": [{"period": "本月", "pv": 10, "ev": 10, "ac": 10}]},
        "default_name": {"periods": [{"pv": 10, "ev": 12, "ac": 8}]},
        "tcpi_negative": {"name": "TCPI负", "bac": 50, "periods": [{"label": "1", "pv": 60, "ev": 55, "ac": 58}]},
        "fitout_demo": {"name": "精装修工程（教学虚构）", "currency": "万元", "bac": 180,
                        "periods": [
                            {"label": "第1月", "pv": 12, "ev": 11, "ac": 10},
                            {"label": "第2月", "pv": 35, "ev": 30, "ac": 28},
                            {"label": "第3月", "pv": 65, "ev": 58, "ac": 54},
                            {"label": "第4月", "pv": 100, "ev": 88, "ac": 82},
                            {"label": "第5月", "pv": 140, "ev": 120, "ac": 110},
                            {"label": "第6月", "pv": 180, "ev": 150, "ac": 138},
                        ]},
        "fraction": {"name": "小数", "bac": 1, "periods": [{"label": "P1", "pv": 0.333, "ev": 0.6667, "ac": 0.7777}]},
    }
    for key, data in evm_cases.items():
        out["evm"][key] = {"data": data, "expected": eng.analyze_evm(data)}

    report_cases = {
        "residential_full": {
            "project": analyze_cases["residential"],
            "evm": evm_cases["sample"],
            "delay_changes": [{"id": "B", "add_duration": 3}],
        },
        "residential_plain": {"project": analyze_cases["residential"]},
        "interior_md": {"project": analyze_cases["interior"]},
        "school_md_evm": {"project": analyze_cases["school_pert"], "evm": evm_cases["sample"]},
        "residential_delay_evm": {
            "project": analyze_cases["residential"],
            "evm": evm_cases["zero_pv_ev50"],
            "delay_changes": {"id": "L", "add_duration": 4},
        },
        "mixed_report": {"project": analyze_cases["mixed_relations"], "evm": evm_cases["zero_ac"]},
    }
    for key, spec in report_cases.items():
        out["report"][key] = {
            "project": spec["project"],
            "evm": spec.get("evm"),
            "delay_changes": spec.get("delay_changes"),
            "expected": eng.markdown_report(spec["project"], spec.get("evm"), spec.get("delay_changes")),
        }

    def err(fn, **payload):
        try:
            if fn == "analyze_project":
                eng.analyze_project(payload["project"])
            elif fn == "simulate_delay":
                eng.simulate_delay(payload["project"], payload["changes"])
            elif fn == "analyze_pert":
                eng.analyze_pert(payload["project"], deadline=payload.get("deadline"))
            elif fn == "analyze_evm":
                eng.analyze_evm(payload["data"])
            elif fn == "markdown_report":
                eng.markdown_report(payload["project"], payload.get("evm"), payload.get("delay_changes"))
            else:
                raise RuntimeError(fn)
        except eng.EngineError as exc:
            item = {"fn": fn, "message": str(exc)}
            item.update(payload)
            out["errors"].append(item)
            return
        raise AssertionError(f"expected EngineError for {fn} {payload}")

    bad_projects = {
        "cycle": proj([act("A", 1, ["C"]), act("B", 1, ["A"]), act("C", 1, ["B"])]),
        "cycle_with_extra": proj([act("A", 1, ["C"]), act("B", 1, ["A"]), act("C", 1, ["B"]), act("D", 1)]),
        "missing_dep": proj([act("A", 1, ["X"])]),
        "duplicate_id": proj([act("A", 1), act("A", 2)]),
        "self_dep": proj([act("A", 1, ["A"])]),
        "negative_duration": proj([act("A", -1)]),
        "negative_lag": proj([act("A", 1), act("B", 1, [{"id": "A", "type": "FS", "lag": -2}])]),
        "bad_relation": proj([act("A", 1), act("B", 1, [{"id": "A", "type": "XX"}])]),
        "bad_relation_lower": proj([act("A", 1), act("B", 1, [{"id": "A", "type": "xx"}])]),
        "empty_activities": {"activities": []},
        "non_dict_project": [],
        "bool_duration": proj([{"id": "A", "duration": True}]),
        "string_duration": proj([{"id": "A", "duration": "4"}]),
        "missing_id": proj([{"name": "x", "duration": 1}]),
        "blank_id": proj([{"id": "  ", "duration": 1}]),
        "activity_not_object": proj([1]),
        "deps_not_array": proj([{"id": "A", "duration": 1, "deps": "B"}]),
        "dep_bad_object": proj([act("A", 1), act("B", 1, [{"type": "FS"}])]),
        "dep_bad_entry": proj([act("A", 1), act("B", 1, [123])]),
        "dep_blank_string": proj([act("A", 1), act("B", 1, ["   "])]),
        "dep_duplicate": proj([act("A", 1), act("B", 1, ["A", {"id": "A", "type": "FS", "lag": 2}])]),
        "dep_null_lag": proj([act("A", 1), act("B", 1, [{"id": "A", "type": "FS", "lag": None}])]),
        "lag_string": proj([act("A", 1), act("B", 1, [{"id": "A", "type": "FS", "lag": "2"}])]),
    }
    for key, project in bad_projects.items():
        err("analyze_project", project=project)

    res = analyze_cases["residential"]
    err("simulate_delay", project=res, changes=[])
    err("simulate_delay", project=res, changes=[{"id": "NOPE", "add_duration": 1}])
    err("simulate_delay", project=res, changes=[{"id": "B"}])
    err("simulate_delay", project=res, changes=[{"id": "A", "add_duration": -5}])
    err("simulate_delay", project=res, changes=[1])
    err("simulate_delay", project=res, changes=[{"id": 5, "add_duration": 1}])
    err("simulate_delay", project=res, changes=[{"id": "B", "add_duration": "3"}])
    err("simulate_delay", project=res, changes=[{"id": "B", "add_duration": None}])

    err("analyze_pert", project=proj([{"id": "A", "duration": 3, "optimistic": 4, "most_likely": 3, "pessimistic": 5}]))
    err("analyze_pert", project=proj([{"id": "A", "duration": 3, "most_likely": 3, "pessimistic": 5}]))
    err("analyze_pert", project=proj([{"id": "A", "duration": 3, "optimistic": 2, "most_likely": 3}]))
    err("analyze_pert", project=proj([{"id": "A", "duration": 3, "optimistic": -1, "most_likely": 3, "pessimistic": 5}]))
    err("analyze_pert", project=proj([act("A", 1)]), deadline=-1)
    err("analyze_pert", project=proj([act("A", 1)]), deadline="50")

    err("analyze_evm", data={})
    err("analyze_evm", data=[])
    err("analyze_evm", data={"periods": []})
    err("analyze_evm", data={"periods": [1]})
    err("analyze_evm", data={"periods": [{"label": "1", "pv": -1, "ev": 1, "ac": 1}]})
    err("analyze_evm", data={"periods": [{"label": "1", "pv": 0, "ev": 0, "ac": 0}]})
    err("analyze_evm", data={"periods": [{"label": "1", "pv": 10, "ev": 1, "ac": 1}], "bac": 0})
    err("analyze_evm", data={"periods": [{"label": "1", "pv": 10, "ev": 1, "ac": 1}], "bac": -5})
    err("analyze_evm", data={"periods": [{"label": "1", "pv": 10, "ev": "1", "ac": 1}]})
    err("analyze_evm", data={"periods": [{"pv": 10, "ev": 1}]})

    return out


def main():
    data = build()
    dest = HERE / "expected.json"
    dest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {dest} ({dest.stat().st_size} bytes)")
    print("analyze:", len(data["analyze"]), "delay:", len(data["delay"]),
          "pert:", len(data["pert"]), "evm:", len(data["evm"]),
          "report:", len(data["report"]), "errors:", len(data["errors"]))


if __name__ == "__main__":
    main()
