"""工期指挥官 · 工程管理计算引擎（零依赖 Python 标准库实现）

包含四块确定性算法：
  1. CPM 关键路径法：支持 FS / SS / FF / SF 四种逻辑关系与非负时距(lag)，
     正向/逆向计算 ES、EF、LS、LF、总时差 TF、自由时差 FF，找出关键活动与关键线路。
  2. 延误冲击仿真：给活动增加工期，重算网络，报告总工期增量、关键线路转移、受影响活动。
  3. PERT 三时估计：期望工期 te=(O+4M+P)/6，方差 σ²=((P-O)/6)²，按关键线路方差估算按期概率。
  4. 挣值分析 EVM：CV、SV、CPI、SPI、EAC（三种口径）、ETC、VAC、TCPI 与偏差序列。

所有函数只做确定性计算，不调用任何大模型或网络接口；输入为普通 dict / JSON。
"""
from __future__ import annotations

import copy
import json
import math
from typing import Any

VERSION = "1.0.0"
EPS = 1e-7
REL_TYPES = ("FS", "SS", "FF", "SF")


class EngineError(ValueError):
    """输入数据不合法或无法计算时抛出，消息为面向用户的中文说明。"""


# ---------------------------------------------------------------------------
# 输入校验与规范化
# ---------------------------------------------------------------------------

def _number(value: Any, field: str, *, minimum: float | None = None,
            allow_none: bool = False) -> float | None:
    if value is None and allow_none:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise EngineError(f"{field} 必须是数字，收到：{value!r}")
    if not math.isfinite(float(value)):
        raise EngineError(f"{field} 必须是有限数字，收到：{value!r}")
    f = float(value)
    if minimum is not None and f < minimum - 1e-12:
        raise EngineError(f"{field} 不能小于 {minimum}，收到：{value!r}")
    return f


def _normalize_dep(dep: Any, owner_id: str, index: int) -> dict[str, Any]:
    if isinstance(dep, str):
        lag, rtype = 0.0, "FS"
        pid = dep.strip()
    elif isinstance(dep, dict):
        pid = dep.get("id", dep.get("activity", dep.get("predecessor")))
        if not isinstance(pid, str) or not pid.strip():
            raise EngineError(f"活动 {owner_id} 第 {index + 1} 个依赖缺少字符串 id")
        pid = pid.strip()
        rtype = str(dep.get("type", "FS")).upper().strip()
        if rtype not in REL_TYPES:
            raise EngineError(
                f"活动 {owner_id} 对 {pid} 的逻辑关系 type={rtype!r} 不支持，只能是 FS/SS/FF/SF")
        lag = _number(dep.get("lag", 0), f"活动 {owner_id} 对 {pid} 的 lag", minimum=0)
        lag = float(lag)
    else:
        raise EngineError(
            f"活动 {owner_id} 第 {index + 1} 个依赖必须是活动 id 字符串或 {{id,type,lag}} 对象")
    if not pid:
        raise EngineError(f"活动 {owner_id} 第 {index + 1} 个依赖 id 为空")
    return {"id": pid, "type": rtype, "lag": lag}


def normalize_project(project: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """校验项目 JSON 并返回规范化后的活动列表（按输入顺序）。"""
    if not isinstance(project, dict):
        raise EngineError("项目数据必须是 JSON 对象，例如 {\"name\":\"示例项目\",\"activities\":[...]}")
    raw_acts = project.get("activities")
    if not isinstance(raw_acts, list) or len(raw_acts) == 0:
        raise EngineError("activities 必须是非空数组")

    activities: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, raw in enumerate(raw_acts):
        if not isinstance(raw, dict):
            raise EngineError(f"第 {i + 1} 个活动必须是对象")
        aid = raw.get("id")
        if not isinstance(aid, str) or not aid.strip():
            raise EngineError(f"第 {i + 1} 个活动缺少非空字符串 id")
        aid = aid.strip()
        if aid in seen:
            raise EngineError(f"活动 id 重复：{aid}")
        seen.add(aid)
        name = raw.get("name")
        name = str(name).strip() if name is not None and str(name).strip() else aid
        duration = float(_number(raw.get("duration"), f"活动 {aid} 的 duration", minimum=0))
        raw_deps = raw.get("deps", [])
        if raw_deps is None:
            raw_deps = []
        if not isinstance(raw_deps, list):
            raise EngineError(f"活动 {aid} 的 deps 必须是数组（不填依赖请写 []）")
        deps: list[dict[str, Any]] = []
        dep_keys: set[tuple[str, str]] = set()
        for j, d in enumerate(raw_deps):
            nd = _normalize_dep(d, aid, j)
            key = (nd["id"], nd["type"])
            if key in dep_keys:
                raise EngineError(f"活动 {aid} 对 {nd['id']} 的 {nd['type']} 依赖重复")
            dep_keys.add(key)
            deps.append(nd)
        activities.append({
            "id": aid,
            "name": name,
            "duration": duration,
            "deps": deps,
            "raw": raw,
        })

    id_map = {a["id"]: a for a in activities}
    for a in activities:
        for dep in a["deps"]:
            if dep["id"] == a["id"]:
                raise EngineError(f"活动 {a['id']} 不能依赖自己")
            if dep["id"] not in id_map:
                raise EngineError(f"活动 {a['id']} 依赖了不存在的活动：{dep['id']}")

    meta = {
        "name": str(project.get("name") or "未命名项目").strip() or "未命名项目",
        "description": str(project.get("description") or "").strip(),
        "unit": str(project.get("unit") or "天").strip() or "天",
    }
    return activities, meta


def _topo_order(activities: list[dict[str, Any]]) -> list[str]:
    """Kahn 拓扑排序；同层按输入顺序稳定输出；有环则报错。"""
    index = {a["id"]: i for i, a in enumerate(activities)}
    indeg = {a["id"]: 0 for a in activities}
    succ: dict[str, list[str]] = {a["id"]: [] for a in activities}
    for a in activities:
        for dep in a["deps"]:
            indeg[a["id"]] += 1
            succ[dep["id"]].append(a["id"])
    ready = sorted((i for i, d in indeg.items() if d == 0), key=index.get)
    order: list[str] = []
    while ready:
        current = ready.pop(0)
        order.append(current)
        for nxt in succ[current]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                ready.append(nxt)
                ready.sort(key=index.get)
    if len(order) != len(activities):
        ordered = set(order)
        remaining = [a["id"] for a in activities if a["id"] not in ordered]
        raise EngineError("依赖关系存在循环，无法排期。涉及活动：" + "、".join(remaining))
    return order


# ---------------------------------------------------------------------------
# CPM
# ---------------------------------------------------------------------------

def _constraint_es(dep: dict[str, Any], pred: dict[str, Any], duration: float) -> float:
    t, lag = dep["type"], dep["lag"]
    if t == "FS":
        return pred["es"] + pred["duration"] + lag
    if t == "SS":
        return pred["es"] + lag
    if t == "FF":
        return pred["ef"] + lag - duration
    return pred["es"] + lag - duration  # SF


def _slack(dep: dict[str, Any], pred: dict[str, Any], succ: dict[str, Any]) -> float:
    t, lag = dep["type"], dep["lag"]
    if t == "FS":
        return succ["es"] - (pred["ef"] + lag)
    if t == "SS":
        return succ["es"] - (pred["es"] + lag)
    if t == "FF":
        return succ["ef"] - (pred["ef"] + lag)
    return succ["ef"] - (pred["es"] + lag)  # SF


def _r(x: float, nd: int = 4) -> float:
    if abs(x) < 1e-9:
        return 0.0
    return round(float(x) + 0.0, nd)


def analyze_project(project: Any) -> dict[str, Any]:
    """计算 CPM：返回总工期、关键线路、各活动六个时间参数与时差。"""
    activities, meta = normalize_project(project)
    order = _topo_order(activities)
    id_map = {a["id"]: a for a in activities}
    succ: dict[str, list[dict[str, Any]]] = {a["id"]: [] for a in activities}
    for a in activities:
        for dep in a["deps"]:
            succ[dep["id"]].append({"id": a["id"], "type": dep["type"], "lag": dep["lag"]})

    info: dict[str, dict[str, Any]] = {}
    # 正向计算
    for aid in order:
        act = id_map[aid]
        duration = act["duration"]
        es = 0.0
        for dep in act["deps"]:
            cand = _constraint_es(dep, info[dep["id"]], duration)
            if cand > es:
                es = cand
        es = max(es, 0.0)
        info[aid] = {
            "id": aid,
            "name": act["name"],
            "duration": duration,
            "deps": [dict(d) for d in act["deps"]],
            "es": es,
            "ef": es + duration,
        }
    project_duration = max(v["ef"] for v in info.values())

    # 逆向计算
    for aid in reversed(order):
        v = info[aid]
        duration = v["duration"]
        successors = succ[aid]
        # 所有活动都必须在项目工期 T 内完成（即使它只有 SS/SF 这类不约束自身完成的紧后关系）
        lf_bound = project_duration
        ls_bound = math.inf
        for s in successors:
            sj = info[s["id"]]
            t = s["type"]
            lag = s["lag"]
            if t == "FS":
                lf_bound = min(lf_bound, sj["ls"] - lag)
            elif t == "SS":
                ls_bound = min(ls_bound, sj["ls"] - lag)
            elif t == "FF":
                lf_bound = min(lf_bound, sj["lf"] - lag)
            else:  # SF
                ls_bound = min(ls_bound, sj["lf"] - lag)
        v["lf"] = min(lf_bound, ls_bound + duration)
        v["ls"] = v["lf"] - duration

    # 时差
    for aid in order:
        v = info[aid]
        successors = succ[aid]
        # 自由时差：不推迟任何紧后活动最早开始，也不推迟项目完工（项目完工视为所有活动的虚拟紧后）
        free_float = project_duration - v["ef"]
        if successors:
            free_float = min(free_float, min(_slack(dep, v, info[dep["id"]]) for dep in successors))
        total_float = v["ls"] - v["es"]
        if abs(total_float) <= EPS:
            total_float = 0.0
        if abs(free_float) <= EPS:
            free_float = 0.0
        if total_float < -1e-4 or free_float < -1e-4:
            raise EngineError(
                f"内部计算异常：活动 {aid} 出现负时差（TF={total_float}, FF={free_float}）")
        v["tf"] = max(0.0, total_float)
        v["ff"] = max(0.0, free_float)
        v["critical"] = v["tf"] <= EPS

    # 关键连接（紧约束且两端均为关键活动）
    critical_links: list[dict[str, Any]] = []
    for aid in order:
        v = info[aid]
        for dep in succ[aid]:
            sj = info[dep["id"]]
            if _slack(dep, v, sj) <= EPS and v["critical"] and sj["critical"]:
                critical_links.append({
                    "from": aid, "to": dep["id"], "type": dep["type"], "lag": dep["lag"],
                })

    # 用 DP 找一条最长关键链（FS 单一逻辑时就是教科书关键线路）
    crit_ids = [aid for aid in order if info[aid]["critical"]]
    links_from: dict[str, list[str]] = {aid: [] for aid in crit_ids}
    for link in critical_links:
        if link["from"] in links_from and link["to"] in links_from:
            links_from[link["from"]].append(link["to"])
    best: dict[str, list[str]] = {aid: [aid] for aid in crit_ids}
    for aid in order:
        if aid not in best:
            continue
        for nxt in links_from.get(aid, []):
            if len(best[aid]) + 1 > len(best.get(nxt, [])):
                best[nxt] = best[aid] + [nxt]
    critical_path: list[str] = []
    if crit_ids:
        critical_path = max(best.values(), key=lambda p: (len(p), -order.index(p[0])))
    critical_activities = [aid for aid in order if info[aid]["critical"]]

    rows: list[dict[str, Any]] = []
    for aid in order:
        v = info[aid]
        rows.append({
            "id": v["id"],
            "name": v["name"],
            "duration": _r(v["duration"]),
            "deps": v["deps"],
            "es": _r(v["es"]),
            "ef": _r(v["ef"]),
            "ls": _r(v["ls"]),
            "lf": _r(v["lf"]),
            "total_float": _r(v["tf"]),
            "free_float": _r(v["ff"]),
            "critical": bool(v["critical"]),
        })

    near_critical = [aid for aid in order if 0 < info[aid]["tf"] <= 2 + EPS]

    return {
        "ok": True,
        "engine_version": VERSION,
        "name": meta["name"],
        "description": meta["description"],
        "unit": meta["unit"],
        "project_duration": _r(project_duration),
        "critical_path": critical_path,
        "critical_activities": critical_activities,
        "critical_links": [
            {**l, "lag": _r(l["lag"])} for l in critical_links
        ],
        "near_critical": near_critical,
        "activities": rows,
        "topological_order": order,
    }


# ---------------------------------------------------------------------------
# 延误冲击仿真
# ---------------------------------------------------------------------------

def simulate_delay(project: Any, changes: Any) -> dict[str, Any]:
    """给活动增加工期后重算网络，返回总工期变化与关键线路变化。

    changes: [{"id": "B", "add_duration": 3}, ...]，允许同一活动出现多次（累计）。
    """
    if isinstance(changes, dict):
        changes = [changes]
    if not isinstance(changes, list) or len(changes) == 0:
        raise EngineError("changes 必须是非空数组，例如 [{\"id\":\"B\",\"add_duration\":3}]")
    base = analyze_project(project)
    modified = copy.deepcopy(project)
    raw_acts = modified.get("activities", [])
    by_id = {a["id"]: a for a in raw_acts}
    normalized: list[dict[str, Any]] = []
    for i, change in enumerate(changes):
        if not isinstance(change, dict):
            raise EngineError(f"第 {i + 1} 个变更必须是对象")
        aid = change.get("id")
        if not isinstance(aid, str) or aid not in by_id:
            raise EngineError(f"变更引用了不存在的活动 id：{aid!r}")
        delta = _number(change.get("add_duration", change.get("delta")),
                        f"活动 {aid} 的 add_duration")
        delta = float(delta)
        act = by_id[aid]
        new_duration = float(act.get("duration", 0)) + delta
        if new_duration < 0:
            raise EngineError(f"活动 {aid} 调整后工期不能小于 0（原工期 {act.get('duration')}，变更 {delta}）")
        act["duration"] = new_duration
        normalized.append({"id": aid, "add_duration": delta, "new_duration": _r(new_duration)})
    after = analyze_project(modified)

    base_rows = {r["id"]: r for r in base["activities"]}
    after_rows = {r["id"]: r for r in after["activities"]}
    impacts: list[dict[str, Any]] = []
    for aid in after["topological_order"]:
        b, a = base_rows[aid], after_rows[aid]
        if (abs(a["es"] - b["es"]) > 1e-9 or abs(a["ef"] - b["ef"]) > 1e-9
                or abs(a["total_float"] - b["total_float"]) > 1e-9
                or a["critical"] != b["critical"]):
            impacts.append({
                "id": aid,
                "name": a["name"],
                "es_delta": _r(a["es"] - b["es"]),
                "ef_delta": _r(a["ef"] - b["ef"]),
                "total_float_before": b["total_float"],
                "total_float_after": a["total_float"],
                "critical_before": b["critical"],
                "critical_after": a["critical"],
            })
    base_crit = set(base["critical_activities"])
    after_crit = set(after["critical_activities"])
    duration_delta = after["project_duration"] - base["project_duration"]
    gained = [aid for aid in after["topological_order"] if aid in after_crit and aid not in base_crit]
    lost = [aid for aid in base["topological_order"] if aid in base_crit and aid not in after_crit]
    delays_desc = "、".join(
        f"{c['id']} +{c['add_duration']:g}" for c in normalized)
    path_changed = base["critical_path"] != after["critical_path"]
    if abs(duration_delta) < 1e-9:
        summary = (f"调整 {delays_desc} 后，总工期仍为 {after['project_duration']:g} {after['unit']}，"
                   f"未影响最后完成时间；非关键活动有时差吸收。")
    elif duration_delta > 0:
        summary = (f"调整 {delays_desc} 后，总工期由 {base['project_duration']:g} 增至 "
                   f"{after['project_duration']:g} {after['unit']}（+{duration_delta:g}）；"
                   f"关键线路{'发生变化' if path_changed else '未变'}。")
    else:
        summary = (f"调整 {delays_desc} 后，总工期由 {base['project_duration']:g} 减至 "
                   f"{after['project_duration']:g} {after['unit']}（{duration_delta:g}）。")

    return {
        "ok": True,
        "engine_version": VERSION,
        "name": base["name"],
        "unit": base["unit"],
        "base_duration": base["project_duration"],
        "new_duration": after["project_duration"],
        "duration_delta": _r(duration_delta),
        "base_critical_path": base["critical_path"],
        "new_critical_path": after["critical_path"],
        "base_critical_activities": base["critical_activities"],
        "new_critical_activities": after["critical_activities"],
        "path_changed": path_changed,
        "gained_critical": gained,
        "lost_critical": lost,
        "changes": normalized,
        "delay_tolerance": {
            aid: base_rows[aid]["total_float"] for aid in base["topological_order"]
        },
        "impacts": impacts,
        "summary": summary,
    }


# ---------------------------------------------------------------------------
# PERT 三时估计
# ---------------------------------------------------------------------------

def _normal_cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def analyze_pert(project: Any, deadline: Any = None) -> dict[str, Any]:
    """三点估计 PERT。活动字段：optimistic / most_likely / pessimistic（缺省按确定工期处理）。"""
    activities, meta = normalize_project(project)
    deadline_value = None
    if deadline is not None:
        deadline_value = float(_number(deadline, "deadline", minimum=0))

    warnings: list[str] = []
    rows: list[dict[str, Any]] = []
    pert_project = {
        "name": meta["name"],
        "description": meta["description"],
        "unit": meta["unit"],
        "activities": [],
    }
    specs: dict[str, tuple[float, float, float]] = {}
    for a in activities:
        raw = a["raw"]
        source = raw.get("pert") if isinstance(raw.get("pert"), dict) else raw
        o = source.get("optimistic", source.get("o"))
        m = source.get("most_likely", source.get("m", a["duration"]))
        p = source.get("pessimistic", source.get("p"))
        if o is None and p is None:
            o = p = m
            warnings.append(f"活动 {a['id']} 未提供三点估计，按确定工期 {m:g} 处理（方差为 0）")
        elif o is None or p is None:
            raise EngineError(f"活动 {a['id']} 的 optimistic / pessimistic 必须同时提供")
        o = float(_number(o, f"活动 {a['id']} 的 optimistic", minimum=0))
        m = float(_number(m, f"活动 {a['id']} 的 most_likely", minimum=0))
        p = float(_number(p, f"活动 {a['id']} 的 pessimistic", minimum=0))
        if not (o <= m <= p):
            raise EngineError(
                f"活动 {a['id']} 的三点估计必须满足 optimistic ≤ most_likely ≤ pessimistic"
                f"（收到 {o:g} / {m:g} / {p:g}）")
        te = (o + 4.0 * m + p) / 6.0
        variance = ((p - o) / 6.0) ** 2
        specs[a["id"]] = (te, variance, m)
        pert_project["activities"].append({
            "id": a["id"], "name": a["name"], "duration": te,
            "deps": [dict(d) for d in a["deps"]],
        })
        rows.append({
            "id": a["id"], "name": a["name"], "optimistic": o, "most_likely": m,
            "pessimistic": p, "expected": _r(te), "variance": _r(variance),
        })

    schedule = analyze_project(pert_project)
    sched_rows = {r["id"]: r for r in schedule["activities"]}
    critical_ids = schedule["critical_activities"]
    critical_set = set(critical_ids)
    for row in rows:
        sr = sched_rows[row["id"]]
        row["critical"] = row["id"] in critical_set
        row["es"] = sr["es"]
        row["ef"] = sr["ef"]
        row["total_float"] = sr["total_float"]
    project_variance = sum(specs[aid][1] for aid in critical_ids)
    sigma = math.sqrt(project_variance)
    expected_duration = schedule["project_duration"]
    result: dict[str, Any] = {
        "ok": True,
        "engine_version": VERSION,
        "name": meta["name"],
        "unit": meta["unit"],
        "expected_duration": expected_duration,
        "variance": _r(project_variance),
        "sigma": _r(sigma),
        "critical_path": schedule["critical_path"],
        "critical_activities": critical_ids,
        "activities": rows,
        "warnings": warnings,
        "assumption": (
            "按期概率按“关键线路方差之和 + 活动工期相互独立 + 近似正态”估算；"
            "关键线路可能随工期变化，结果为教学与初筛用近似值。"),
    }
    if deadline_value is not None:
        if sigma <= 1e-12:
            prob = 1.0 if deadline_value >= expected_duration - 1e-9 else 0.0
            z = None
        else:
            z = (deadline_value - expected_duration) / sigma
            prob = _normal_cdf(z)
        result["deadline"] = deadline_value
        result["z_score"] = _r(z) if z is not None else None
        result["probability_on_time"] = round(prob, 4)
    # 分位数（正态近似）
    result["percentiles"] = {
        "p50": _r(expected_duration),
        "p80": _r(expected_duration + 0.8416212336 * sigma),
        "p90": _r(expected_duration + 1.2815515655 * sigma),
        "p95": _r(expected_duration + 1.6448536270 * sigma),
    }
    return result


# ---------------------------------------------------------------------------
# 挣值分析 EVM
# ---------------------------------------------------------------------------

def _ratio(num: float, den: float) -> float | None:
    if abs(den) < 1e-12:
        return None
    return num / den


def analyze_evm(data: Any) -> dict[str, Any]:
    """挣值分析。periods 为累计值序列；最新一期即当前状态。"""
    if not isinstance(data, dict):
        raise EngineError("EVM 数据必须是 JSON 对象")
    raw_periods = data.get("periods")
    if not isinstance(raw_periods, list) or len(raw_periods) == 0:
        raise EngineError("periods 必须是非空数组，元素形如 {\"label\":\"第1月\",\"pv\":60,\"ev\":55,\"ac\":65}")
    periods: list[dict[str, Any]] = []
    warnings: list[str] = []
    for i, raw in enumerate(raw_periods):
        if not isinstance(raw, dict):
            raise EngineError(f"第 {i + 1} 期数据必须是对象")
        label = str(raw.get("label") or raw.get("period") or f"第{i + 1}期")
        pv = float(_number(raw.get("pv"), f"{label} 的 pv", minimum=0))
        ev = float(_number(raw.get("ev"), f"{label} 的 ev", minimum=0))
        ac = float(_number(raw.get("ac"), f"{label} 的 ac", minimum=0))
        periods.append({"label": label, "pv": pv, "ev": ev, "ac": ac})

    latest = periods[-1]
    if data.get("bac") is None:
        bac = latest["pv"]
        if bac <= 0:
            raise EngineError("未提供 bac，且最新一期 pv 为 0，无法确定 BAC")
    else:
        bac = float(_number(data.get("bac"), "bac", minimum=0))
        if bac <= 0:
            raise EngineError("bac 必须大于 0")
    if latest["pv"] > bac + 1e-6:
        warnings.append("最新一期 PV 大于 BAC，请检查累计数或 BAC 口径")

    series: list[dict[str, Any]] = []
    for row in periods:
        cpi = _ratio(row["ev"], row["ac"])
        spi = _ratio(row["ev"], row["pv"])
        series.append({
            "label": row["label"],
            "pv": _r(row["pv"], 2),
            "ev": _r(row["ev"], 2),
            "ac": _r(row["ac"], 2),
            "cv": _r(row["ev"] - row["ac"], 2),
            "sv": _r(row["ev"] - row["pv"], 2),
            "cpi": _r(cpi, 4) if cpi is not None else None,
            "spi": _r(spi, 4) if spi is not None else None,
        })

    pv, ev, ac = latest["pv"], latest["ev"], latest["ac"]
    cv, sv = ev - ac, ev - pv
    cpi = _ratio(ev, ac)
    spi = _ratio(ev, pv)

    eac_cpi = bac / cpi if cpi not in (None, 0) else None
    eac_planned = ac + (bac - ev)
    eac_composite = None
    if cpi not in (None, 0) and spi not in (None, 0):
        eac_composite = ac + (bac - ev) / (cpi * spi)
    etc_cpi = eac_cpi - ac if eac_cpi is not None else None
    vac = bac - eac_cpi if eac_cpi is not None else None
    tcpi_bac = _ratio(bac - ev, bac - ac)
    if tcpi_bac is not None and tcpi_bac < 0:
        warnings.append("TCPI 为负：BAC 已小于 AC 或 EV，请检查数据")
    if ac <= 0:
        warnings.append("最新一期 AC 为 0，CPI / EAC 等指标不可用")
    if pv <= 0:
        warnings.append("最新一期 PV 为 0，SPI 不可用")

    def _money(x: float | None) -> float | None:
        return _r(x, 2) if x is not None else None

    def _rat(x: float | None) -> float | None:
        return _r(x, 4) if x is not None else None

    cost_state = "成本持平" if abs(cv) <= 1e-9 else ("成本节约" if cv > 0 else "成本超支")
    sched_state = "进度持平" if abs(sv) <= 1e-9 else ("进度超前" if sv > 0 else "进度落后")
    if cpi is None:
        verdict = f"当前{sched_state}；成本指标因 AC 为 0 不可用。"
    else:
        verdict = (f"当前{cost_state}（CV={_r(cv,2)}，CPI={_r(cpi,4)}），"
                   f"{sched_state}（SV={_r(sv,2)}，SPI={_r(spi,4) if spi is not None else '不可用'}）。")
        if spi is None:
            verdict += ("成本有波动，进度指标因 PV 为 0 不可用。")
        elif cpi < 1 and spi < 1:
            verdict += "成本超支且进度落后，需要同时纠偏。"
        elif cpi < 1:
            verdict += "进度账面尚可，但钱花冒了，按 CPI 预测完工将超预算。"
        elif spi < 1:
            verdict += "成本有结余，但进度滞后，需关注关键线路与后续赶工成本。"
        else:
            verdict += "成本与进度均在计划内或优于计划。"

    return {
        "ok": True,
        "engine_version": VERSION,
        "name": str(data.get("name") or "未命名项目"),
        "currency": str(data.get("currency") or "万元"),
        "status_period": latest["label"],
        "bac": _money(bac),
        "pv": _money(pv),
        "ev": _money(ev),
        "ac": _money(ac),
        "cv": _money(cv),
        "sv": _money(sv),
        "cpi": _rat(cpi),
        "spi": _rat(spi),
        "eac_cpi": _money(eac_cpi),
        "etc_cpi": _money(etc_cpi),
        "vac_cpi": _money(vac),
        "eac_planned": _money(eac_planned),
        "eac_composite": _money(eac_composite),
        "tcpi_bac": _rat(tcpi_bac),
        "percent_complete": _rat(_ratio(ev, bac)),
        "percent_spent": _rat(_ratio(ac, bac)),
        "series": series,
        "verdict": verdict,
        "warnings": warnings,
        "formulas": {
            "CV": "EV - AC",
            "SV": "EV - PV",
            "CPI": "EV / AC",
            "SPI": "EV / PV",
            "EAC(CPI口径)": "BAC / CPI",
            "EAC(计划单价口径)": "AC + (BAC - EV)",
            "EAC(CPI×SPI复合口径)": "AC + (BAC - EV) / (CPI × SPI)",
            "ETC": "EAC - AC（本工具按 CPI 口径的 EAC 计算）",
            "VAC": "BAC - EAC（本工具按 CPI 口径的 EAC 计算）",
            "TCPI(按BAC完工)": "(BAC - EV) / (BAC - AC)",
        },
        "notes": [
            "所有数值基于累计口径；CPI>1 表示成本节约，SPI>1 表示进度超前。",
            "EAC 是对未来成本的不同口径预测：CPI 口径假设剩余工作按当前成本效率继续；"
            "计划单价口径假设剩余工作按原预算单价完成；复合口径同时考虑成本与进度效率。",
        ],
    }


# ---------------------------------------------------------------------------
# 报告
# ---------------------------------------------------------------------------

def _fmt(x: Any) -> str:
    if isinstance(x, float):
        return f"{x:g}"
    return str(x)


def markdown_report(project: Any, evm: Any = None, delay_changes: Any = None) -> str:
    """生成中文 Markdown 分析报告。"""
    schedule = analyze_project(project)
    lines: list[str] = []
    unit = schedule["unit"]
    lines.append(f"# 工期指挥官 · {schedule['name']} 分析报告")
    lines.append("")
    if schedule["description"]:
        lines.append(f"> {schedule['description']}")
        lines.append("")
    lines.append("## 一、项目概况")
    lines.append("")
    lines.append(f"- 活动数量：{len(schedule['activities'])}")
    lines.append(f"- 计算总工期：**{_fmt(schedule['project_duration'])} {unit}**")
    crit_names = [f"{aid}（{next(r['name'] for r in schedule['activities'] if r['id'] == aid)}）"
                  for aid in schedule["critical_path"]]
    lines.append(f"- 关键线路：{' → '.join(crit_names) if crit_names else '—'}")
    lines.append(f"- 关键活动：{'、'.join(schedule['critical_activities'])}")
    if schedule["near_critical"]:
        lines.append(f"- 次关键活动（总时差 ≤ 2 {unit}）：{'、'.join(schedule['near_critical'])}")
    lines.append("")
    lines.append("## 二、时间参数表")
    lines.append("")
    lines.append(f"| 活动 | 名称 | 工期({unit}) | ES | EF | LS | LF | 总时差 TF | 自由时差 FF | 关键 |")
    lines.append("|---|---|---:|---:|---:|---:|---:|---:|---:|:---:|")
    for r in schedule["activities"]:
        lines.append(
            f"| {r['id']} | {r['name']} | {_fmt(r['duration'])} | {_fmt(r['es'])} | {_fmt(r['ef'])} | "
            f"{_fmt(r['ls'])} | {_fmt(r['lf'])} | {_fmt(r['total_float'])} | "
            f"{_fmt(r['free_float'])} | {'★' if r['critical'] else ''} |")
    lines.append("")
    lines.append("> ES=最早开始，EF=最早完成，LS=最迟开始，LF=最迟完成，TF=总时差，FF=自由时差。"
                 "关键活动 TF=0；总时差为 0 的活动串联成关键线路。")
    lines.append("")

    if delay_changes:
        sim = simulate_delay(project, delay_changes)
        lines.append("## 三、延误冲击仿真")
        lines.append("")
        lines.append(f"- 基准总工期：{_fmt(sim['base_duration'])} {unit}")
        lines.append(f"- 调整后总工期：{_fmt(sim['new_duration'])} {unit}（变化 {sim['duration_delta']:+g}）")
        lines.append(f"- 关键线路是否改变：{'是' if sim['path_changed'] else '否'}")
        lines.append(f"- 新关键线路：{' → '.join(sim['new_critical_path']) or '—'}")
        lines.append(f"- 结论：{sim['summary']}")
        lines.append("")
        if sim["impacts"]:
            lines.append("| 活动 | 名称 | ES 变化 | EF 变化 | TF 变化 | 关键(前→后) |")
            lines.append("|---|---|---:|---:|---:|:---:|")
            for imp in sim["impacts"]:
                lines.append(
                    f"| {imp['id']} | {imp['name']} | {imp['es_delta']:+g} | {imp['ef_delta']:+g} | "
                    f"{_fmt(imp['total_float_before'])}→{_fmt(imp['total_float_after'])} | "
                    f"{'★' if imp['critical_before'] else '—'}→{'★' if imp['critical_after'] else '—'} |")
            lines.append("")

    if evm is not None:
        e = analyze_evm(evm)
        lines.append("## 四、挣值分析（EVM）")
        lines.append("")
        lines.append(f"- 统计期：{e['status_period']}；币种单位：{e['currency']}")
        lines.append(f"- 结论：{e['verdict']}")
        lines.append("")
        lines.append("| 指标 | 数值 |")
        lines.append("|---|---:|")
        for key, label in [
            ("bac", "BAC 完工预算"), ("pv", "PV 计划价值"), ("ev", "EV 挣值"), ("ac", "AC 实际成本"),
            ("cv", "CV 成本偏差"), ("sv", "SV 进度偏差"), ("cpi", "CPI 成本绩效指数"),
            ("spi", "SPI 进度绩效指数"), ("eac_cpi", "EAC 完工估算（CPI 口径）"),
            ("etc_cpi", "ETC 完工尚需估算"), ("vac_cpi", "VAC 完工偏差"),
            ("eac_composite", "EAC（CPI×SPI 复合口径）"), ("eac_planned", "EAC（计划单价口径）"),
            ("tcpi_bac", "TCPI 完工绩效指数"), ("percent_complete", "完工百分比"),
        ]:
            val = e.get(key)
            lines.append(f"| {label} | {_fmt(val) if val is not None else '不可用'} |")
        lines.append("")
        lines.append("公式：" + "；".join(f"{k} = {v}" for k, v in e["formulas"].items()))
        lines.append("")

    lines.append("## 计算说明与边界")
    lines.append("")
    lines.append("- 以天为连续时间单位，不处理节假日/工作日历、资源约束与组织流水节拍。")
    lines.append("- 依赖关系支持 FS（完成-开始）、SS（开始-开始）、FF（完成-完成）、SF（开始-完成），"
                 "lag 为非负时距。")
    lines.append("- 关键线路判定：总时差 TF=0 的活动；多关键线路时展示其中一条关键链，"
                 "并列出全部关键活动。")
    lines.append("- 工期延误仿真逐次重算网络，非关键活动在总时差范围内延误不改变总工期。")
    if evm is not None:
        lines.append("- EVM 数据按累计口径输入，预测公式的假设见上文说明。")
    lines.append("")
    lines.append(f"*由 工期指挥官 cpm-engine v{VERSION} 生成*")
    lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------

def load_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1:
        data = load_json(sys.argv[1])
        print(json.dumps(analyze_project(data), ensure_ascii=False, indent=2))
    else:
        print(__doc__)
