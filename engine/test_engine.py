"""cpm-engine 单元测试（标准库 unittest，零依赖）。

运行：python -m unittest discover -s engine -p "test_*.py" -v
"""
from __future__ import annotations

import copy
import json
import math
import random
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import cpm_engine as eng  # noqa: E402

ROOT = HERE.parent


def proj(activities, name="test"):
    return {"name": name, "unit": "天", "activities": activities}


def act(aid, dur, deps=None):
    return {"id": aid, "name": aid, "duration": dur, "deps": deps or []}


class TestCPMBasic(unittest.TestCase):
    def test_simple_chain(self):
        r = eng.analyze_project(proj([act("A", 2), act("B", 3, ["A"]), act("C", 4, ["B"])]))
        self.assertEqual(r["project_duration"], 9.0)
        self.assertEqual(r["critical_path"], ["A", "B", "C"])
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual((row["A"]["es"], row["A"]["ef"]), (0.0, 2.0))
        self.assertEqual((row["B"]["es"], row["B"]["ef"]), (2.0, 5.0))
        self.assertEqual((row["C"]["es"], row["C"]["ef"]), (5.0, 9.0))
        self.assertTrue(all(x["total_float"] == 0 for x in row.values()))

    def test_parallel_paths_and_floats(self):
        # A→B(2), A→C(5), B,C→D(1)：关键路径 A-C-D，B 总时差 3、自由时差 3
        r = eng.analyze_project(proj([
            act("A", 1), act("B", 2, ["A"]), act("C", 5, ["A"]), act("D", 1, ["B", "C"]),
        ]))
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual(r["project_duration"], 7.0)
        self.assertEqual(r["critical_path"], ["A", "C", "D"])
        self.assertEqual(row["B"]["total_float"], 3.0)
        self.assertEqual(row["B"]["free_float"], 3.0)
        self.assertFalse(row["B"]["critical"])
        self.assertTrue(row["C"]["critical"])

    def test_parallel_critical_paths(self):
        r = eng.analyze_project(proj([
            act("A", 1), act("B", 4, ["A"]), act("C", 4, ["A"]), act("D", 1, ["B", "C"]),
        ]))
        self.assertEqual(sorted(r["critical_activities"]), ["A", "B", "C", "D"])
        self.assertEqual(len(r["critical_path"]), 3)

    def test_free_float_differs_from_total_float(self):
        # A(2)→B(2)；A→C(5)→D(1)。B 的 TF=3，FF = min(C.ES, ...) - B.EF = 2-2=0? 等等
        # 构造：B 后面有紧后 E 且 E 必须等 C：A→B(2)→E(1)；A→C(4)→E。
        # E.ES = max(2+2, 2+4)=6；B.EF=4 → FF=2；B.TF=2。再加 B 另一紧后 F 紧接 C？略。
        r = eng.analyze_project(proj([
            act("A", 2), act("B", 2, ["A"]), act("C", 4, ["A"]), act("E", 1, ["B", "C"]),
        ]))
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual(row["B"]["total_float"], 2.0)
        self.assertEqual(row["B"]["free_float"], 2.0)
        # 再加入一个紧跟 B 的活动 G（1 天），使 B 的自由时差为 0，而总时差仍为 2
        r2 = eng.analyze_project(proj([
            act("A", 2), act("B", 2, ["A"]), act("C", 4, ["A"]),
            act("E", 1, ["B", "C"]), act("G", 1, ["B"]),
        ]))
        row2 = {x["id"]: x for x in r2["activities"]}
        self.assertEqual(row2["B"]["total_float"], 2.0)
        self.assertEqual(row2["B"]["free_float"], 0.0)

    def test_ss_relation(self):
        # A dur 2, B dur 3 SS lag 4 → B.ES = A.ES + 4 = 4，与 A 的工期无关
        r = eng.analyze_project(proj([
            act("A", 2), act("B", 3, [{"id": "A", "type": "SS", "lag": 4}]),
        ]))
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual(row["B"]["es"], 4.0)
        self.assertEqual(r["project_duration"], 7.0)
        self.assertEqual(row["A"]["total_float"], 0.0)
        self.assertEqual(row["A"]["free_float"], 0.0)
        self.assertEqual(row["B"]["total_float"], 0.0)

    def test_ff_relation(self):
        # A dur 5, B dur 2, B 必须等 A 完成后至少 2 天才完成：EF_B ≥ 7 → ES_B ≥ 5
        r = eng.analyze_project(proj([
            act("A", 5), act("B", 2, [{"id": "A", "type": "FF", "lag": 2}]),
        ]))
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual(row["B"]["es"], 5.0)
        self.assertEqual(r["project_duration"], 7.0)
        self.assertEqual(row["A"]["total_float"], 0.0)

    def test_sf_relation(self):
        # A dur 2, B dur 4, SF lag 1：B 完成不早于 A 开始后 1 天 → EF_B ≥ 1 → ES_B ≥ 0 (clamp)
        r = eng.analyze_project(proj([
            act("A", 2), act("B", 4, [{"id": "A", "type": "SF", "lag": 1}]),
        ]))
        row = {x["id"]: x for x in r["activities"]}
        self.assertEqual(row["B"]["es"], 0.0)
        # 另一例：lag 6 → EF_B ≥ 6 → ES_B ≥ 2
        r2 = eng.analyze_project(proj([
            act("A", 2), act("B", 4, [{"id": "A", "type": "SF", "lag": 6}]),
        ]))
        row2 = {x["id"]: x for x in r2["activities"]}
        self.assertEqual(row2["B"]["es"], 2.0)

    def test_zero_duration_milestone(self):
        r = eng.analyze_project(proj([act("A", 0), act("B", 3, ["A"]), act("M", 0, ["B"])]))
        self.assertEqual(r["project_duration"], 3.0)
        self.assertEqual(r["critical_path"], ["A", "B", "M"])

    def test_unit_and_name_preserved(self):
        p = {"name": "测试项目", "description": "说明", "unit": "天", "activities": [act("A", 1)]}
        r = eng.analyze_project(p)
        self.assertEqual(r["name"], "测试项目")
        self.assertEqual(r["description"], "说明")
        self.assertEqual(r["unit"], "天")


class TestValidation(unittest.TestCase):
    def assert_engine_error(self, project, fragment=None):
        with self.assertRaises(eng.EngineError) as ctx:
            eng.analyze_project(project)
        if fragment:
            self.assertIn(fragment, str(ctx.exception))

    def test_cycle_detected(self):
        self.assert_engine_error(proj([act("A", 1, ["C"]), act("B", 1, ["A"]), act("C", 1, ["B"])]), "循环")

    def test_missing_dependency(self):
        self.assert_engine_error(proj([act("A", 1, ["X"])]), "不存在")

    def test_duplicate_id(self):
        self.assert_engine_error(proj([act("A", 1), act("A", 2)]), "重复")

    def test_self_dependency(self):
        self.assert_engine_error(proj([act("A", 1, ["A"])]), "不能依赖自己")

    def test_negative_duration(self):
        self.assert_engine_error(proj([act("A", -1)]), "不能小于")

    def test_negative_lag(self):
        self.assert_engine_error(proj([act("A", 1), act("B", 1, [{"id": "A", "type": "FS", "lag": -2}])]))

    def test_bad_relation_type(self):
        self.assert_engine_error(proj([act("A", 1), act("B", 1, [{"id": "A", "type": "XX"}])]))

    def test_empty_activities(self):
        self.assert_engine_error({"activities": []})

    def test_non_dict_project(self):
        with self.assertRaises(eng.EngineError):
            eng.analyze_project([])

    def test_boolean_duration_rejected(self):
        self.assert_engine_error(proj([{"id": "A", "duration": True}]))

    def test_float_duration_allowed(self):
        r = eng.analyze_project(proj([act("A", 1.5), act("B", 2.25, ["A"])]))
        self.assertEqual(r["project_duration"], 3.75)


class TestDelaySimulation(unittest.TestCase):
    def setUp(self):
        self.project = eng.load_json(str(ROOT / "examples" / "residential_tower.json"))
        self.base = eng.analyze_project(self.project)

    def test_critical_delay_extends_project(self):
        sim = eng.simulate_delay(self.project, [{"id": "B", "add_duration": 3}])
        self.assertEqual(sim["base_duration"], self.base["project_duration"])
        self.assertEqual(sim["new_duration"], self.base["project_duration"] + 3)
        self.assertEqual(sim["duration_delta"], 3.0)

    def test_noncritical_delay_within_float_absorbed(self):
        # E 总时差 1：晚 1 天不延误，晚 2 天总工期 +1
        sim1 = eng.simulate_delay(self.project, [{"id": "E", "add_duration": 1}])
        self.assertEqual(sim1["duration_delta"], 0.0)
        sim2 = eng.simulate_delay(self.project, [{"id": "E", "add_duration": 2}])
        self.assertEqual(sim2["duration_delta"], 1.0)
        self.assertIn("E", sim2["new_critical_activities"])

    def test_critical_path_switches(self):
        # L 时差 3；若 L 晚 3 天 → 与关键线路并列；再晚 1 天 → L 所在路径变关键
        sim = eng.simulate_delay(self.project, [{"id": "L", "add_duration": 4}])
        self.assertGreater(sim["duration_delta"], 0)
        self.assertIn("L", sim["new_critical_activities"])
        self.assertTrue(sim["path_changed"])

    def test_multiple_changes_cumulative(self):
        sim = eng.simulate_delay(self.project, [{"id": "B", "add_duration": 1}, {"id": "B", "add_duration": 2}])
        self.assertEqual(sim["duration_delta"], 3.0)

    def test_unknown_activity_errors(self):
        with self.assertRaises(eng.EngineError):
            eng.simulate_delay(self.project, [{"id": "NOPE", "add_duration": 1}])

    def test_empty_changes_errors(self):
        with self.assertRaises(eng.EngineError):
            eng.simulate_delay(self.project, [])

    def test_original_project_not_mutated(self):
        before = copy.deepcopy(self.project)
        eng.simulate_delay(self.project, [{"id": "B", "add_duration": 3}])
        self.assertEqual(before, self.project)


class TestEVM(unittest.TestCase):
    def setUp(self):
        self.data = eng.load_json(str(ROOT / "examples" / "evm_sample.json"))

    def test_known_values(self):
        r = eng.analyze_evm(self.data)
        self.assertEqual(r["pv"], 1000.0)
        self.assertEqual(r["ev"], 960.0)
        self.assertEqual(r["ac"], 1120.0)
        self.assertEqual(r["cv"], -160.0)
        self.assertEqual(r["sv"], -40.0)
        self.assertAlmostEqual(r["cpi"], 0.8571, places=4)
        self.assertAlmostEqual(r["spi"], 0.96, places=4)
        self.assertAlmostEqual(r["eac_cpi"], 1400.0, places=2)
        self.assertAlmostEqual(r["etc_cpi"], 280.0, places=2)
        self.assertAlmostEqual(r["vac_cpi"], -200.0, places=2)
        self.assertAlmostEqual(r["eac_planned"], 1360.0, places=2)
        self.assertAlmostEqual(r["eac_composite"], 1411.67, places=2)
        self.assertAlmostEqual(r["tcpi_bac"], 3.0, places=4)

    def test_bac_defaults_to_final_pv(self):
        data = {"periods": [{"label": "1", "pv": 100, "ev": 100, "ac": 100},
                            {"label": "2", "pv": 200, "ev": 150, "ac": 160}]}
        r = eng.analyze_evm(data)
        self.assertEqual(r["bac"], 200.0)
        self.assertEqual(r["cv"], -10.0)
        self.assertEqual(r["sv"], -50.0)
        self.assertAlmostEqual(r["eac_cpi"], 200 / (150 / 160), places=2)

    def test_zero_ac_graceful(self):
        r = eng.analyze_evm({"periods": [{"label": "1", "pv": 100, "ev": 0, "ac": 0}]})
        self.assertIsNone(r["cpi"])
        self.assertIsNone(r["eac_cpi"])
        self.assertIsNone(r["vac_cpi"])
        self.assertTrue(r["warnings"])

    def test_zero_pv_graceful(self):
        r = eng.analyze_evm({"periods": [{"label": "1", "pv": 0, "ev": 0, "ac": 10}], "bac": 100})
        self.assertIsNone(r["spi"])
        self.assertEqual(r["cv"], -10.0)

    def test_series_cumulative(self):
        r = eng.analyze_evm(self.data)
        self.assertEqual(len(r["series"]), 10)
        self.assertEqual(r["series"][0]["label"], "第1月")
        self.assertEqual(r["series"][-1]["ev"], 960.0)

    def test_missing_periods(self):
        with self.assertRaises(eng.EngineError):
            eng.analyze_evm({})


class TestPERT(unittest.TestCase):
    def test_known_three_point(self):
        # 单活动 O=2, M=4, P=12 → te = (2+16+12)/6 = 5；σ = (12-2)/6 = 1.6667
        p = proj([{"id": "A", "name": "A", "duration": 4,
                   "optimistic": 2, "most_likely": 4, "pessimistic": 12}])
        r = eng.analyze_pert(p, deadline=6)
        self.assertAlmostEqual(r["expected_duration"], 5.0, places=4)
        self.assertAlmostEqual(r["sigma"], 1.6667, places=4)
        self.assertAlmostEqual(r["probability_on_time"], 0.7257, places=3)

    def test_missing_fields_deterministic(self):
        p = proj([act("A", 3), act("B", 2, ["A"])])
        r = eng.analyze_pert(p)
        self.assertEqual(r["expected_duration"], 5.0)
        self.assertEqual(r["sigma"], 0.0)
        self.assertTrue(r["warnings"])

    def test_order_validation(self):
        p = proj([{"id": "A", "duration": 3, "optimistic": 4, "most_likely": 3, "pessimistic": 5}])
        with self.assertRaises(eng.EngineError):
            eng.analyze_pert(p)

    def test_critical_path_variance_sum(self):
        p = proj([
            {"id": "A", "duration": 3, "optimistic": 2, "most_likely": 3, "pessimistic": 4},
            {"id": "B", "duration": 4, "optimistic": 3, "most_likely": 4, "pessimistic": 11, "deps": ["A"]},
            {"id": "C", "duration": 2, "optimistic": 1, "most_likely": 2, "pessimistic": 3, "deps": ["B"]},
        ])
        r = eng.analyze_pert(p)
        # σ²: A ((4-2)/6)^2=1/9；B ((11-3)/6)^2=64/36=16/9；C ((3-1)/6)^2=1/9 → 合计 2 → σ=sqrt2
        self.assertAlmostEqual(r["variance"], 2.0, places=4)
        self.assertAlmostEqual(r["sigma"], math.sqrt(2), places=4)

    def test_deadline_extremes(self):
        p = proj([{"id": "A", "duration": 4, "optimistic": 2, "most_likely": 4, "pessimistic": 12}])
        self.assertLess(eng.analyze_pert(p, deadline=0)["probability_on_time"], 0.01)
        self.assertGreater(eng.analyze_pert(p, deadline=100)["probability_on_time"], 0.999)


class TestReport(unittest.TestCase):
    def test_markdown_contains_sections(self):
        p = eng.load_json(str(ROOT / "examples" / "residential_tower.json"))
        e = eng.load_json(str(ROOT / "examples" / "evm_sample.json"))
        text = eng.markdown_report(p, evm=e, delay_changes=[{"id": "B", "add_duration": 3}])
        for fragment in ["# 工期指挥官", "关键线路", "时间参数表", "延误冲击仿真", "挣值分析", "计算说明与边界"]:
            self.assertIn(fragment, text)
        self.assertIn("46", text)
        self.assertIn("1400", text)


class TestPropertyRandom(unittest.TestCase):
    """随机网络性质测试（按“整体后移”语义，含 SS/FF/SF 混合关系）。

    延误一个活动＝把该活动的开始整体后移 δ（工期不变）。用“加一个持续 es+δ 的虚拟紧前活动”
    的方式强制后移，验证：总时差＝不影响总工期的最大后移量；自由时差＝不影响任何紧后活动最早开始的最大后移量。
    """

    def _random_project(self, seed):
        rng = random.Random(seed)
        n = rng.randint(3, 8)
        acts = []
        for i in range(n):
            aid = f"A{i}"
            dur = rng.choice([1, 2, 3, 4, 5, 6])
            deps = []
            for j in range(i):
                if rng.random() < 0.4:
                    rtype = rng.choice(["FS", "FS", "FS", "SS", "FF", "SF"])
                    lag = rng.choice([0, 0, 1, 2])
                    deps.append({"id": f"A{j}", "type": rtype, "lag": lag})
            acts.append({"id": aid, "name": aid, "duration": dur, "deps": deps})
        return {"name": f"rand{seed}", "activities": acts}

    def _project_duration(self, project):
        return eng.analyze_project(project)["project_duration"]

    def _shifted(self, project, row, delta):
        p2 = copy.deepcopy(project)
        p2["activities"].append({
            "id": "__delay_dummy__", "name": "delay", "duration": row["es"] + delta, "deps": [],
        })
        for x in p2["activities"]:
            if x["id"] == row["id"]:
                x["deps"].append({"id": "__delay_dummy__", "type": "FS", "lag": 0})
        return p2

    def test_constraints_and_floats(self):
        for seed in range(120):
            p = self._random_project(seed)
            r = eng.analyze_project(p)
            rows = {x["id"]: x for x in r["activities"]}
            T = r["project_duration"]
            # 约束满足
            for a in p["activities"]:
                row = rows[a["id"]]
                self.assertGreaterEqual(row["es"] + 1e-9, 0)
                self.assertAlmostEqual(row["ef"], row["es"] + a["duration"], places=5)
                for dep in a["deps"]:
                    if isinstance(dep, str):
                        dep = {"id": dep, "type": "FS", "lag": 0}
                    pred = rows[dep["id"]]
                    t, lag = dep["type"], dep["lag"]
                    if t == "FS":
                        self.assertGreaterEqual(row["es"] + 1e-9, pred["ef"] + lag)
                    elif t == "SS":
                        self.assertGreaterEqual(row["es"] + 1e-9, pred["es"] + lag)
                    elif t == "FF":
                        self.assertGreaterEqual(row["ef"] + 1e-9, pred["ef"] + lag)
                    else:
                        self.assertGreaterEqual(row["ef"] + 1e-9, pred["es"] + lag)
                self.assertGreaterEqual(row["total_float"], -1e-9)
                self.assertGreaterEqual(row["free_float"], -1e-9)
                self.assertLessEqual(row["free_float"], row["total_float"] + 1e-9)
                self.assertLessEqual(row["ef"], T + 1e-9)
            # 总时差 = 最大可延误量（逐活动测试）
            for a in p["activities"]:
                tf = rows[a["id"]]["total_float"]
                mod = self._shifted(p, rows[a["id"]], tf)
                new_T = self._project_duration(mod)
                self.assertLessEqual(new_T, T + 1e-6, f"seed {seed} act {a['id']} tf {tf}")
                mod2 = self._shifted(p, rows[a["id"]], tf + 0.05)
                self.assertGreater(self._project_duration(mod2), T + 1e-6,
                                   f"seed {seed} act {a['id']} tf {tf}")

    def test_free_float_property(self):
        # 自由时差 = 不改变任何紧后活动最早开始、也不推迟项目完工的最大延误量
        # （项目完工视为所有活动的虚拟紧后，因此 FF ≤ TF）
        for seed in range(100):
            p = self._random_project(seed + 1000)
            r = eng.analyze_project(p)
            rows = {x["id"]: x for x in r["activities"]}
            succ_es = {a["id"]: [] for a in p["activities"]}
            for a in p["activities"]:
                for dep in a["deps"]:
                    pid = dep if isinstance(dep, str) else dep["id"]
                    succ_es[pid].append(a["id"])
            for a in p["activities"]:
                ff = rows[a["id"]]["free_float"]
                mod = self._shifted(p, rows[a["id"]], ff)
                r2 = eng.analyze_project(mod)
                rows2 = {x["id"]: x for x in r2["activities"]}
                for sid in succ_es[a["id"]]:
                    self.assertAlmostEqual(rows2[sid]["es"], rows[sid]["es"], places=4,
                                           msg=f"seed {seed+1000} act {a['id']} succ {sid} ff {ff}")
                mod2 = self._shifted(p, rows[a["id"]], ff + 0.05)
                r3 = eng.analyze_project(mod2)
                rows3 = {x["id"]: x for x in r3["activities"]}
                moved = any(rows3[sid]["es"] > rows[sid]["es"] + 1e-6 for sid in succ_es[a["id"]])
                later_project = r3["project_duration"] > r["project_duration"] + 1e-6
                self.assertTrue(moved or later_project,
                                f"seed {seed+1000} act {a['id']} ff {ff} 未推动紧后活动或项目工期")


if __name__ == "__main__":
    unittest.main(verbosity=2)
