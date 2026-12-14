"""CLI 冒烟测试（标准库 unittest）。"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CLI = os.path.join(HERE, "cli.py")


def run_cli(*args):
    return subprocess.run(
        [sys.executable, "-X", "utf8", CLI, *args],
        capture_output=True, text=True, encoding="utf-8", cwd=ROOT, timeout=30,
    )


class TestCli(unittest.TestCase):
    def test_samples(self):
        p = run_cli("samples")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("residential_tower.json", p.stdout)
        self.assertIn("evm_sample.json", p.stdout)

    def test_analyze(self):
        p = run_cli("analyze", "examples/residential_tower.json")
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data["project_duration"], 46.0)
        self.assertIn("P", data["critical_path"])

    def test_simulate_delay(self):
        p = run_cli("simulate", "examples/residential_tower.json", "--delay", "B=3,D=2")
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data["new_duration"], 51.0)
        self.assertEqual(data["duration_delta"], 5.0)

    def test_evm(self):
        p = run_cli("evm", "examples/evm_sample.json")
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertAlmostEqual(data["cpi"], 0.8571, places=4)
        self.assertAlmostEqual(data["tcpi_bac"], 3.0, places=2)

    def test_report_to_file(self):
        with tempfile.TemporaryDirectory() as td:
            out = os.path.join(td, "r.md")
            p = run_cli("report", "examples/interior_fitout.json",
                        "--evm", "examples/evm_sample.json",
                        "--delay", "B=2", "--out", out)
            self.assertEqual(p.returncode, 0, p.stderr)
            with open(out, "r", encoding="utf-8") as f:
                text = f.read()
            self.assertIn("关键线路", text)
            self.assertIn("挣值", text)

    def test_bad_file_exit_code(self):
        p = run_cli("analyze", "examples/__not_exist__.json")
        self.assertEqual(p.returncode, 2)
        self.assertTrue(p.stderr.strip())

    def test_bad_delay_format(self):
        p = run_cli("simulate", "examples/residential_tower.json", "--delay", "B=x")
        self.assertEqual(p.returncode, 2)

    def test_pert(self):
        p = run_cli("pert", "examples/residential_tower.json", "--deadline", "50")
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data["expected_duration"], 46.0)
        self.assertIn("probability_on_time", data)


if __name__ == "__main__":
    unittest.main(verbosity=2)
