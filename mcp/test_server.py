"""MCP server 协议与工具测试（标准库 unittest，无需安装 mcp 包）。"""
import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import server  # noqa: E402


class TestMcpServer(unittest.TestCase):
    def test_initialize(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                       "clientInfo": {"name": "test", "version": "0"}},
        })
        self.assertEqual(resp["id"], 1)
        self.assertEqual(resp["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("tools", resp["result"]["capabilities"])
        self.assertEqual(resp["result"]["serverInfo"]["name"], "cpm-commander")

    def test_notifications_have_no_response(self):
        self.assertIsNone(server.handle_message({
            "jsonrpc": "2.0", "method": "notifications/initialized",
        }))
        self.assertIsNone(server.handle_message({
            "jsonrpc": "2.0", "method": "notifications/cancelled",
            "params": {"requestId": 1},
        }))

    def test_tools_list(self):
        resp = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = {t["name"] for t in resp["result"]["tools"]}
        self.assertEqual(names, {
            "cpm_analyze", "cpm_simulate_delay", "evm_analyze",
            "pert_analyze", "cpm_report", "cpm_list_samples",
        })
        for t in resp["result"]["tools"]:
            self.assertIn("inputSchema", t)
            self.assertTrue(t["description"])

    def test_cpm_analyze_sample(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "cpm_analyze", "arguments": {"sample": "residential_tower"}},
        })
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertEqual(payload["project_duration"], 46.0)
        self.assertEqual(payload["critical_path"][0], "A")
        self.assertEqual(payload["critical_path"][-1], "P")
        self.assertEqual(len(payload["activities"]), 16)
        self.assertEqual(resp["result"]["structuredContent"]["result"]["ok"], True)

    def test_cpm_analyze_custom_project(self):
        project = {"name": "t", "unit": "天", "activities": [
            {"id": "A", "name": "a", "duration": 3},
            {"id": "B", "name": "b", "duration": 4, "deps": ["A"]},
            {"id": "C", "name": "c", "duration": 2, "deps": ["A"]},
            {"id": "D", "name": "d", "duration": 1, "deps": ["B", "C"]},
        ]}
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": {"name": "cpm_analyze", "arguments": {"project": project}},
        })
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertEqual(payload["project_duration"], 8.0)
        self.assertEqual(sorted(payload["critical_activities"]), ["A", "B", "D"])

    def test_simulate_delay(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": {"name": "cpm_simulate_delay", "arguments": {
                "sample": "residential_tower",
                "changes": [{"id": "B", "add_duration": 3}, {"id": "D", "add_duration": 2}],
            }},
        })
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertEqual(payload["base_duration"], 46.0)
        self.assertEqual(payload["new_duration"], 51.0)
        self.assertEqual(payload["duration_delta"], 5.0)

    def test_evm_analyze(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 6, "method": "tools/call",
            "params": {"name": "evm_analyze", "arguments": {"sample": "evm_sample"}},
        })
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertAlmostEqual(payload["cpi"], 0.8571, places=4)
        self.assertAlmostEqual(payload["spi"], 0.96, places=4)
        self.assertAlmostEqual(payload["eac_cpi"], 1400.0, places=2)

    def test_pert_with_assumptions(self):
        project = {"activities": [
            {"id": "A", "duration": 4, "optimistic": 2, "most_likely": 4, "pessimistic": 12},
        ]}
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 7, "method": "tools/call",
            "params": {"name": "pert_analyze", "arguments": {"project": project, "deadline": 6}},
        })
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertAlmostEqual(payload["expected_duration"], 5.0, places=4)
        self.assertAlmostEqual(payload["probability_on_time"], 0.7257, places=3)

    def test_report_and_samples(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 8, "method": "tools/call",
            "params": {"name": "cpm_report", "arguments": {
                "sample": "residential_tower",
                "evm_sample": "evm_sample",
                "delay_changes": [{"id": "B", "add_duration": 3}],
            }},
        })
        text = resp["result"]["content"][0]["text"]
        self.assertIn("#", text)
        self.assertIn("关键线路", text)
        self.assertIn("挣值", text)

        resp2 = server.handle_message({
            "jsonrpc": "2.0", "id": 9, "method": "tools/call",
            "params": {"name": "cpm_list_samples", "arguments": {}},
        })
        payload = json.loads(resp2["result"]["content"][0]["text"])
        keys = [s["sample"] for s in payload["samples"]]
        self.assertIn("residential_tower", keys)
        self.assertIn("evm_sample", keys)

    def test_engine_error_is_tool_error_not_crash(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 10, "method": "tools/call",
            "params": {"name": "cpm_analyze", "arguments": {"project": {"activities": [
                {"id": "A", "duration": 2, "deps": ["B"]},
                {"id": "B", "duration": 2, "deps": ["A"]},
            ]}}},
        })
        self.assertTrue(resp["result"]["isError"])
        self.assertIn("循环", resp["result"]["content"][0]["text"])

        resp2 = server.handle_message({
            "jsonrpc": "2.0", "id": 11, "method": "tools/call",
            "params": {"name": "cpm_analyze", "arguments": {}},
        })
        self.assertTrue(resp2["result"]["isError"])

    def test_unknown_method_and_bad_json(self):
        resp = server.handle_message({"jsonrpc": "2.0", "id": 12, "method": "nope"})
        self.assertEqual(resp["error"]["code"], -32601)

    def test_stdio_roundtrip(self):
        """真正启动子进程，通过 stdio 走一遍 MCP 握手 + tools/call + ping。"""
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", os.path.join(HERE, "server.py")],
            input="\n".join([
                json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                            "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                                       "clientInfo": {"name": "t", "version": "0"}}}, ensure_ascii=False),
                json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
                json.dumps({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                            "params": {"name": "cpm_analyze",
                                       "arguments": {"sample": "interior_fitout"}}}, ensure_ascii=False),
                json.dumps({"jsonrpc": "2.0", "id": 4, "method": "ping"}),
            ]) + "\n",
            capture_output=True, text=True, encoding="utf-8", timeout=30,
            cwd=ROOT,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        lines = [json.loads(l) for l in proc.stdout.splitlines() if l.strip()]
        self.assertEqual([m.get("id") for m in lines], [1, 2, 3, 4])
        self.assertEqual(lines[0]["result"]["serverInfo"]["name"], "cpm-commander")
        self.assertGreaterEqual(len(lines[1]["result"]["tools"]), 6)
        payload = json.loads(lines[2]["result"]["content"][0]["text"])
        self.assertEqual(payload["project_duration"], 22.0)
        self.assertEqual(lines[3]["result"], {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
