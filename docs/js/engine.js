/*!
 * 工期指挥官 CPM Commander — 浏览器版计算引擎（纯 JS，无依赖）
 * 与 engine/cpm_engine.py (v1.0.0) 逐字段对齐：CPM / 延误仿真 / PERT / EVM / Markdown 报告。
 * 浏览器全局：window.CPMEngine；Node：require('./engine.js')。
 */
(function (root) {
  'use strict';

  const VERSION = '1.0.0';
  const EPS = 1e-7;
  const REL_TYPES = ['FS', 'SS', 'FF', 'SF'];

  class EngineError extends Error {
    constructor(message) {
      super(message);
      this.name = 'EngineError';
    }
  }

  // -------------------------------------------------------------------------
  // 基础工具：Python 兼容的表示、舍入与格式化
  // -------------------------------------------------------------------------
  function isObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }
  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  }
  function pyTruthy(v) {
    if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
    if (typeof v === 'number' && Number.isNaN(v)) return true;
    if (Array.isArray(v)) return v.length > 0;
    if (isObj(v)) return Object.keys(v).length > 0;
    return true;
  }
  function pyRepr(v) {
    if (v === null || v === undefined) return 'None';
    if (typeof v === 'boolean') return v ? 'True' : 'False';
    if (typeof v === 'string') {
      return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + "'";
    }
    if (typeof v === 'number') {
      if (Object.is(v, -0)) return '-0.0';
      if (Number.isInteger(v) && Math.abs(v) < 1e16) return String(v);
      return String(v);
    }
    if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
    if (isObj(v)) {
      return '{' + Object.keys(v).map(function (k) { return pyRepr(k) + ': ' + pyRepr(v[k]); }).join(', ') + '}';
    }
    return String(v);
  }
  // Python str(float)：整数值的 float 带 ".0"
  function pyFloatStr(x) {
    if (Number.isNaN(x)) return 'nan';
    if (!isFinite(x)) return x > 0 ? 'inf' : '-inf';
    if (Object.is(x, -0)) return '-0.0';
    if (Number.isInteger(x)) {
      if (Math.abs(x) < 1e16) return x.toFixed(1);
      return x.toExponential();
    }
    let s = String(x);
    if (s.indexOf('e') >= 0) {
      const parts = s.split('e');
      let sign = '+';
      let exp = parts[1];
      if (exp[0] === '-') sign = '-';
      exp = exp.replace(/^[+-]/, '');
      if (exp.length < 2) exp = '0' + exp;
      s = parts[0] + 'e' + sign + exp;
    }
    return s;
  }

  const F64_BUF = new ArrayBuffer(8);
  const F64_DV = new DataView(F64_BUF);
  function floatParts(ax) {
    F64_DV.setFloat64(0, ax);
    const hi = F64_DV.getUint32(0);
    const lo = F64_DV.getUint32(4);
    const expBits = (hi >>> 20) & 0x7ff;
    let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    let e;
    if (expBits === 0) {
      e = -1074;
    } else {
      mant |= 1n << 52n;
      e = expBits - 1075;
    }
    return { mant: mant, e: e };
  }

  // 对 |x| * 10^nd 做精确的 round-half-even，返回 BigInt
  function roundRational(ax, nd) {
    const p = floatParts(ax);
    let num = p.mant;
    let den = 1n;
    if (nd >= 0) num *= 10n ** BigInt(nd);
    else den *= 10n ** BigInt(-nd);
    if (p.e >= 0) num <<= BigInt(p.e);
    else den <<= BigInt(-p.e);
    let q = num / den;
    const r = num % den;
    const twice = r * 2n;
    if (twice > den || (twice === den && (q & 1n) === 1n)) q += 1n;
    return q;
  }

  // 复刻 Python round(float, nd)（十进制上的 round-half-even）
  function pyRound(x, nd) {
    nd = nd || 0;
    if (!isFinite(x)) return x;
    if (x === 0) return x;
    const neg = x < 0;
    const q = roundRational(Math.abs(x), nd);
    let result;
    if (nd >= 0) result = Number(q) / Number(10n ** BigInt(nd));
    else result = Number(q) * Number(10n ** BigInt(-nd));
    if (result === 0) return neg ? -0 : 0;
    return neg ? -result : result;
  }

  // Python 的 _r：abs(x) < 1e-9 归零，否则 round 到 nd 位
  function _r(x, nd) {
    if (nd === undefined) nd = 4;
    if (Math.abs(x) < 1e-9) return 0.0;
    return pyRound(Number(x) + 0.0, nd);
  }

  // 浮点数的精确十进制有效数字：value = 0.digits * 10^(exp+1)
  function exactDecimal(ax) {
    const p = floatParts(ax);
    if (p.e >= 0) {
      const s = (p.mant << BigInt(p.e)).toString();
      return { digits: s, exp: s.length - 1 };
    }
    const k = -p.e;
    const n = p.mant * (5n ** BigInt(k));
    const raw = n.toString();
    let s = raw;
    while (s.length > 1 && s[s.length - 1] === '0') s = s.slice(0, -1);
    return { digits: s, exp: raw.length - k - 1 };
  }

  // 复刻 Python f"{x:g}"（默认 6 位有效数字；plus 控制 :+g）
  function pyG(value, precision, plus) {
    precision = precision || 6;
    const x = typeof value === 'number' ? value : Number(value);
    if (Number.isNaN(x)) return 'nan';
    if (!isFinite(x)) return x > 0 ? 'inf' : '-inf';
    if (x === 0) return Object.is(x, -0) ? '-0' : (plus ? '+0' : '0');
    const neg = x < 0;
    const dec = exactDecimal(Math.abs(x));
    let digits = dec.digits;
    let exp = dec.exp;
    if (digits.length > precision) {
      let head = digits.slice(0, precision);
      const next = digits[precision];
      let restNonZero = false;
      for (let i = precision + 1; i < digits.length; i++) {
        if (digits[i] !== '0') { restNonZero = true; break; }
      }
      let roundUp = false;
      if (next > '5') roundUp = true;
      else if (next === '5') {
        if (restNonZero) roundUp = true;
        else roundUp = ((head.charCodeAt(head.length - 1) - 48) % 2) === 1;
      }
      if (roundUp) {
        const ns = (BigInt(head) + 1n).toString();
        if (ns.length > precision) {
          head = ns.slice(0, precision);
          exp += 1;
        } else {
          head = ns.padStart(precision, '0');
        }
      }
      digits = head;
    }
    digits = digits.replace(/0+$/, '');
    if (digits === '') digits = '0';
    let body;
    if (exp < -4 || exp >= precision) {
      const mant = digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits[0];
      let es = Math.abs(exp).toString();
      if (es.length < 2) es = '0' + es;
      body = mant + 'e' + (exp < 0 ? '-' : '+') + es;
    } else if (exp >= 0) {
      if (digits.length <= exp + 1) body = digits + '0'.repeat(exp + 1 - digits.length);
      else body = digits.slice(0, exp + 1) + '.' + digits.slice(exp + 1);
    } else {
      body = '0.' + '0'.repeat(-exp - 1) + digits;
    }
    return (neg ? '-' : (plus ? '+' : '')) + body;
  }

  function deepClone(v) {
    if (Array.isArray(v)) return v.map(deepClone);
    if (isObj(v)) {
      const o = {};
      for (const k of Object.keys(v)) o[k] = deepClone(v[k]);
      return o;
    }
    return v;
  }

  // -------------------------------------------------------------------------
  // 校验与规范化
  // -------------------------------------------------------------------------
  function numberField(value, field, opts) {
    opts = opts || {};
    const minimum = opts.minimum === undefined ? null : opts.minimum;
    const allowNone = !!opts.allowNone;
    if ((value === null || value === undefined) && allowNone) return null;
    if (typeof value === 'boolean' || typeof value !== 'number') {
      throw new EngineError(field + ' 必须是数字，收到：' + pyRepr(value));
    }
    const v = Number(value);
    if (!Number.isFinite(v)) throw new EngineError(field + ' 必须是有限数字，收到：' + pyRepr(value));
    if (minimum !== null && v < minimum - 1e-12) {
      throw new EngineError(field + ' 不能小于 ' + minimum + '，收到：' + pyRepr(value));
    }
    return v;
  }

  function normalizeDep(dep, ownerId, index) {
    let pid;
    let rtype = 'FS';
    let lag = 0.0;
    if (typeof dep === 'string') {
      pid = dep.trim();
    } else if (isObj(dep)) {
      let rawPid;
      if (hasOwn(dep, 'id')) rawPid = dep.id;
      else if (hasOwn(dep, 'activity')) rawPid = dep.activity;
      else rawPid = dep.predecessor;
      if (typeof rawPid !== 'string' || !rawPid.trim()) {
        throw new EngineError('活动 ' + ownerId + ' 第 ' + (index + 1) + ' 个依赖缺少字符串 id');
      }
      pid = rawPid.trim();
      const rawType = hasOwn(dep, 'type') ? dep.type : 'FS';
      rtype = String(rawType).toUpperCase().trim();
      if (REL_TYPES.indexOf(rtype) < 0) {
        throw new EngineError('活动 ' + ownerId + ' 对 ' + pid + ' 的逻辑关系 type=' + pyRepr(rtype) + ' 不支持，只能是 FS/SS/FF/SF');
      }
      const rawLag = hasOwn(dep, 'lag') ? dep.lag : 0;
      lag = numberField(rawLag, '活动 ' + ownerId + ' 对 ' + pid + ' 的 lag', { minimum: 0 });
    } else {
      throw new EngineError('活动 ' + ownerId + ' 第 ' + (index + 1) + ' 个依赖必须是活动 id 字符串或 {id,type,lag} 对象');
    }
    if (!pid) throw new EngineError('活动 ' + ownerId + ' 第 ' + (index + 1) + ' 个依赖 id 为空');
    return { id: pid, type: rtype, lag: lag };
  }

  function normalizeProject(project) {
    if (!isObj(project)) {
      throw new EngineError('项目数据必须是 JSON 对象，例如 {"name":"示例项目","activities":[...]}');
    }
    const rawActs = project.activities;
    if (!Array.isArray(rawActs) || rawActs.length === 0) {
      throw new EngineError('activities 必须是非空数组');
    }
    const activities = [];
    const seen = new Set();
    for (let i = 0; i < rawActs.length; i++) {
      const raw = rawActs[i];
      if (!isObj(raw)) throw new EngineError('第 ' + (i + 1) + ' 个活动必须是对象');
      let aid = raw.id;
      if (typeof aid !== 'string' || !aid.trim()) {
        throw new EngineError('第 ' + (i + 1) + ' 个活动缺少非空字符串 id');
      }
      aid = aid.trim();
      if (seen.has(aid)) throw new EngineError('活动 id 重复：' + aid);
      seen.add(aid);
      let name = raw.name;
      name = (name !== null && name !== undefined && String(name).trim()) ? String(name).trim() : aid;
      const duration = numberField(raw.duration, '活动 ' + aid + ' 的 duration', { minimum: 0 });
      let rawDeps = hasOwn(raw, 'deps') ? raw.deps : [];
      if (rawDeps === null || rawDeps === undefined) rawDeps = [];
      if (!Array.isArray(rawDeps)) {
        throw new EngineError('活动 ' + aid + ' 的 deps 必须是数组（不填依赖请写 []）');
      }
      const deps = [];
      const depKeys = new Set();
      for (let j = 0; j < rawDeps.length; j++) {
        const nd = normalizeDep(rawDeps[j], aid, j);
        const key = nd.id + '\u0000' + nd.type;
        if (depKeys.has(key)) {
          throw new EngineError('活动 ' + aid + ' 对 ' + nd.id + ' 的 ' + nd.type + ' 依赖重复');
        }
        depKeys.add(key);
        deps.push(nd);
      }
      activities.push({ id: aid, name: name, duration: duration, deps: deps, raw: raw });
    }
    const idMap = new Map();
    for (const a of activities) idMap.set(a.id, a);
    for (const a of activities) {
      for (const dep of a.deps) {
        if (dep.id === a.id) throw new EngineError('活动 ' + a.id + ' 不能依赖自己');
        if (!idMap.has(dep.id)) throw new EngineError('活动 ' + a.id + ' 依赖了不存在的活动：' + dep.id);
      }
    }
    const rawName = pyTruthy(project.name) ? String(project.name).trim() : '';
    const rawDesc = pyTruthy(project.description) ? String(project.description).trim() : '';
    const rawUnit = pyTruthy(project.unit) ? String(project.unit).trim() : '';
    const meta = {
      name: rawName || '未命名项目',
      description: rawDesc,
      unit: rawUnit || '天',
    };
    return [activities, meta];
  }

  function topoOrder(activities) {
    const index = new Map();
    activities.forEach(function (a, i) { index.set(a.id, i); });
    const indeg = new Map();
    const succ = new Map();
    for (const a of activities) { indeg.set(a.id, 0); succ.set(a.id, []); }
    for (const a of activities) {
      for (const dep of a.deps) {
        indeg.set(a.id, indeg.get(a.id) + 1);
        succ.get(dep.id).push(a.id);
      }
    }
    const ready = activities.filter(function (a) { return indeg.get(a.id) === 0; }).map(function (a) { return a.id; });
    const order = [];
    while (ready.length) {
      const current = ready.shift();
      order.push(current);
      for (const nxt of succ.get(current)) {
        const d = indeg.get(nxt) - 1;
        indeg.set(nxt, d);
        if (d === 0) {
          const idx = index.get(nxt);
          let pos = 0;
          while (pos < ready.length && index.get(ready[pos]) < idx) pos++;
          ready.splice(pos, 0, nxt);
        }
      }
    }
    if (order.length !== activities.length) {
      const ordered = new Set(order);
      const remaining = activities.filter(function (a) { return !ordered.has(a.id); }).map(function (a) { return a.id; });
      throw new EngineError('依赖关系存在循环，无法排期。涉及活动：' + remaining.join('、'));
    }
    return order;
  }

  // -------------------------------------------------------------------------
  // CPM
  // -------------------------------------------------------------------------
  function constraintEs(dep, pred, duration) {
    const t = dep.type;
    const lag = dep.lag;
    if (t === 'FS') return pred.es + pred.duration + lag;
    if (t === 'SS') return pred.es + lag;
    if (t === 'FF') return pred.ef + lag - duration;
    return pred.es + lag - duration; // SF
  }
  function slack(dep, pred, succ) {
    const t = dep.type;
    const lag = dep.lag;
    if (t === 'FS') return succ.es - (pred.ef + lag);
    if (t === 'SS') return succ.es - (pred.es + lag);
    if (t === 'FF') return succ.ef - (pred.ef + lag);
    return succ.ef - (pred.es + lag); // SF
  }

  function analyzeProject(project) {
    const normalized = normalizeProject(project);
    const activities = normalized[0];
    const meta = normalized[1];
    const order = topoOrder(activities);
    const idMap = new Map(activities.map(function (a) { return [a.id, a]; }));
    const succ = new Map(activities.map(function (a) { return [a.id, []]; }));
    for (const a of activities) {
      for (const dep of a.deps) succ.get(dep.id).push({ id: a.id, type: dep.type, lag: dep.lag });
    }
    const info = new Map();
    // 正向
    for (const aid of order) {
      const act = idMap.get(aid);
      const duration = act.duration;
      let es = 0.0;
      for (const dep of act.deps) {
        const cand = constraintEs(dep, info.get(dep.id), duration);
        if (cand > es) es = cand;
      }
      es = Math.max(es, 0.0);
      info.set(aid, {
        id: aid, name: act.name, duration: duration,
        deps: act.deps.map(function (d) { return { id: d.id, type: d.type, lag: d.lag }; }),
        es: es, ef: es + duration,
      });
    }
    let projectDuration = -Infinity;
    for (const v of info.values()) if (v.ef > projectDuration) projectDuration = v.ef;

    // 逆向
    for (let i = order.length - 1; i >= 0; i--) {
      const aid = order[i];
      const v = info.get(aid);
      const duration = v.duration;
      const successors = succ.get(aid);
      let lfBound = projectDuration;
      let lsBound = Infinity;
      for (const s of successors) {
        const sj = info.get(s.id);
        const t = s.type;
        const lag = s.lag;
        if (t === 'FS') lfBound = Math.min(lfBound, sj.ls - lag);
        else if (t === 'SS') lsBound = Math.min(lsBound, sj.ls - lag);
        else if (t === 'FF') lfBound = Math.min(lfBound, sj.lf - lag);
        else lsBound = Math.min(lsBound, sj.lf - lag);
      }
      v.lf = Math.min(lfBound, lsBound + duration);
      v.ls = v.lf - duration;
    }

    // 时差
    for (const aid of order) {
      const v = info.get(aid);
      const successors = succ.get(aid);
      let freeFloat = projectDuration - v.ef;
      if (successors.length) {
        let m = Infinity;
        for (const dep of successors) m = Math.min(m, slack(dep, v, info.get(dep.id)));
        freeFloat = Math.min(freeFloat, m);
      }
      let totalFloat = v.ls - v.es;
      if (Math.abs(totalFloat) <= EPS) totalFloat = 0.0;
      if (Math.abs(freeFloat) <= EPS) freeFloat = 0.0;
      if (totalFloat < -1e-4 || freeFloat < -1e-4) {
        throw new EngineError('内部计算异常：活动 ' + aid + ' 出现负时差（TF=' + pyFloatStr(totalFloat) + ', FF=' + pyFloatStr(freeFloat) + '）');
      }
      v.tf = Math.max(0.0, totalFloat);
      v.ff = Math.max(0.0, freeFloat);
      v.critical = v.tf <= EPS;
    }

    // 关键连接
    const criticalLinks = [];
    for (const aid of order) {
      const v = info.get(aid);
      for (const dep of succ.get(aid)) {
        const sj = info.get(dep.id);
        if (slack(dep, v, sj) <= EPS && v.critical && sj.critical) {
          criticalLinks.push({ from: aid, to: dep.id, type: dep.type, lag: dep.lag });
        }
      }
    }

    // 关键线路上最长 DP
    const critIds = order.filter(function (aid) { return info.get(aid).critical; });
    const linksFrom = new Map(critIds.map(function (id) { return [id, []]; }));
    for (const link of criticalLinks) {
      if (linksFrom.has(link.from) && linksFrom.has(link.to)) linksFrom.get(link.from).push(link.to);
    }
    const best = new Map(critIds.map(function (id) { return [id, [id]]; }));
    for (const aid of order) {
      if (!best.has(aid)) continue;
      const list = linksFrom.get(aid) || [];
      for (const nxt of list) {
        const candLen = best.get(aid).length + 1;
        const cur = best.get(nxt);
        if (candLen > (cur ? cur.length : 0)) best.set(nxt, best.get(aid).concat([nxt]));
      }
    }
    let criticalPath = [];
    if (critIds.length) {
      let bestPath = null;
      let bestStartIdx = Infinity;
      for (const id of critIds) {
        const p = best.get(id);
        const startIdx = order.indexOf(p[0]);
        if (bestPath === null || p.length > bestPath.length || (p.length === bestPath.length && startIdx < bestStartIdx)) {
          bestPath = p;
          bestStartIdx = startIdx;
        }
      }
      criticalPath = bestPath || [];
    }
    const criticalActivities = order.filter(function (aid) { return info.get(aid).critical; });

    const rows = order.map(function (aid) {
      const v = info.get(aid);
      return {
        id: v.id,
        name: v.name,
        duration: _r(v.duration),
        deps: v.deps.map(function (d) { return { id: d.id, type: d.type, lag: _r(d.lag) }; }),
        es: _r(v.es),
        ef: _r(v.ef),
        ls: _r(v.ls),
        lf: _r(v.lf),
        total_float: _r(v.tf),
        free_float: _r(v.ff),
        critical: !!v.critical,
      };
    });
    const nearCritical = order.filter(function (aid) {
      const tf = info.get(aid).tf;
      return tf > 0 && tf <= 2 + EPS;
    });

    return {
      ok: true,
      engine_version: VERSION,
      name: meta.name,
      description: meta.description,
      unit: meta.unit,
      project_duration: _r(projectDuration),
      critical_path: criticalPath,
      critical_activities: criticalActivities,
      critical_links: criticalLinks.map(function (l) {
        return { from: l.from, to: l.to, type: l.type, lag: _r(l.lag) };
      }),
      near_critical: nearCritical,
      activities: rows,
      topological_order: order,
    };
  }

  // -------------------------------------------------------------------------
  // 延误冲击仿真
  // -------------------------------------------------------------------------
  function simulateDelay(project, changes) {
    if (isObj(changes)) changes = [changes];
    if (!Array.isArray(changes) || changes.length === 0) {
      throw new EngineError('changes 必须是非空数组，例如 [{"id":"B","add_duration":3}]');
    }
    const base = analyzeProject(project);
    const modified = deepClone(project);
    const rawActs = modified.activities || [];
    const byId = new Map();
    for (const a of rawActs) byId.set(a.id, a);
    const normalized = [];
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i];
      if (!isObj(change)) throw new EngineError('第 ' + (i + 1) + ' 个变更必须是对象');
      const aid = change.id;
      if (typeof aid !== 'string' || !byId.has(aid)) {
        throw new EngineError('变更引用了不存在的活动 id：' + pyRepr(aid));
      }
      let rawDelta;
      if (hasOwn(change, 'add_duration')) rawDelta = change.add_duration;
      else if (hasOwn(change, 'delta')) rawDelta = change.delta;
      else rawDelta = null;
      let delta = numberField(rawDelta, '活动 ' + aid + ' 的 add_duration', {});
      delta = Number(delta);
      const act = byId.get(aid);
      const oldDuration = act.duration === undefined || act.duration === null ? 0 : act.duration;
      const newDuration = Number(oldDuration) + delta;
      if (newDuration < 0) {
        throw new EngineError('活动 ' + aid + ' 调整后工期不能小于 0（原工期 ' + String(oldDuration) + '，变更 ' + pyFloatStr(delta) + '）');
      }
      act.duration = newDuration;
      normalized.push({ id: aid, add_duration: delta, new_duration: _r(newDuration) });
    }
    const after = analyzeProject(modified);
    const baseRows = new Map(base.activities.map(function (r) { return [r.id, r]; }));
    const afterRows = new Map(after.activities.map(function (r) { return [r.id, r]; }));
    const impacts = [];
    for (const aid of after.topological_order) {
      const b = baseRows.get(aid);
      const a = afterRows.get(aid);
      if (Math.abs(a.es - b.es) > 1e-9 || Math.abs(a.ef - b.ef) > 1e-9 ||
          Math.abs(a.total_float - b.total_float) > 1e-9 || a.critical !== b.critical) {
        impacts.push({
          id: aid,
          name: a.name,
          es_delta: _r(a.es - b.es),
          ef_delta: _r(a.ef - b.ef),
          total_float_before: b.total_float,
          total_float_after: a.total_float,
          critical_before: b.critical,
          critical_after: a.critical,
        });
      }
    }
    const baseCrit = new Set(base.critical_activities);
    const afterCrit = new Set(after.critical_activities);
    const durationDelta = after.project_duration - base.project_duration;
    const gained = after.topological_order.filter(function (aid) { return afterCrit.has(aid) && !baseCrit.has(aid); });
    const lost = base.topological_order.filter(function (aid) { return baseCrit.has(aid) && !afterCrit.has(aid); });
    const delaysDesc = normalized.map(function (c) { return c.id + ' +' + pyG(c.add_duration); }).join('、');
    const pathChanged = JSON.stringify(base.critical_path) !== JSON.stringify(after.critical_path);
    let summary;
    if (Math.abs(durationDelta) < 1e-9) {
      summary = '调整 ' + delaysDesc + ' 后，总工期仍为 ' + pyG(after.project_duration) + ' ' + after.unit +
        '，未影响最后完成时间；非关键活动有时差吸收。';
    } else if (durationDelta > 0) {
      summary = '调整 ' + delaysDesc + ' 后，总工期由 ' + pyG(base.project_duration) + ' 增至 ' +
        pyG(after.project_duration) + ' ' + after.unit + '（+' + pyG(durationDelta) + '）；关键线路' +
        (pathChanged ? '发生变化' : '未变') + '。';
    } else {
      summary = '调整 ' + delaysDesc + ' 后，总工期由 ' + pyG(base.project_duration) + ' 减至 ' +
        pyG(after.project_duration) + ' ' + after.unit + '（' + pyG(durationDelta) + '）。';
    }
    const delayTolerance = {};
    for (const aid of base.topological_order) delayTolerance[aid] = baseRows.get(aid).total_float;
    return {
      ok: true,
      engine_version: VERSION,
      name: base.name,
      unit: base.unit,
      base_duration: base.project_duration,
      new_duration: after.project_duration,
      duration_delta: _r(durationDelta),
      base_critical_path: base.critical_path,
      new_critical_path: after.critical_path,
      base_critical_activities: base.critical_activities,
      new_critical_activities: after.critical_activities,
      path_changed: pathChanged,
      gained_critical: gained,
      lost_critical: lost,
      changes: normalized,
      delay_tolerance: delayTolerance,
      impacts: impacts,
      summary: summary,
    };
  }

  // -------------------------------------------------------------------------
  // PERT
  // -------------------------------------------------------------------------
  function erf(x) {
    if (x === 0) return 0;
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    if (ax < 2.5) {
      let term = ax;
      let sum = ax;
      const x2 = ax * ax;
      for (let n = 1; n < 300; n++) {
        term *= -x2 / n;
        const add = term / (2 * n + 1);
        sum += add;
        if (Math.abs(add) < Math.abs(sum) * 1e-17) break;
      }
      return sign * (2 / Math.sqrt(Math.PI)) * sum;
    }
    let b = 0;
    const N = 300;
    for (let n = N; n >= 1; n--) b = (n / 2) / (ax + b);
    const erfc = Math.exp(-ax * ax) / (Math.sqrt(Math.PI) * (ax + b));
    return sign * (1 - erfc);
  }
  function normalCdf(z) {
    return 0.5 * (1.0 + erf(z / Math.SQRT2));
  }

  function analyzePert(project, deadline) {
    const normalized = normalizeProject(project);
    const activities = normalized[0];
    const meta = normalized[1];
    let deadlineValue = null;
    if (deadline !== null && deadline !== undefined) {
      deadlineValue = Number(numberField(deadline, 'deadline', { minimum: 0 }));
    }
    const warnings = [];
    const rows = [];
    const pertProject = { name: meta.name, description: meta.description, unit: meta.unit, activities: [] };
    const specs = new Map();
    for (const a of activities) {
      const raw = a.raw;
      const source = isObj(raw.pert) ? raw.pert : raw;
      let o = hasOwn(source, 'optimistic') ? source.optimistic : (hasOwn(source, 'o') ? source.o : undefined);
      let m = hasOwn(source, 'most_likely') ? source.most_likely : (hasOwn(source, 'm') ? source.m : a.duration);
      let p = hasOwn(source, 'pessimistic') ? source.pessimistic : (hasOwn(source, 'p') ? source.p : undefined);
      if ((o === null || o === undefined) && (p === null || p === undefined)) {
        o = p = m;
        warnings.push('活动 ' + a.id + ' 未提供三点估计，按确定工期 ' + pyG(Number(m)) + ' 处理（方差为 0）');
      } else if (o === null || o === undefined || p === null || p === undefined) {
        throw new EngineError('活动 ' + a.id + ' 的 optimistic / pessimistic 必须同时提供');
      }
      o = Number(numberField(o, '活动 ' + a.id + ' 的 optimistic', { minimum: 0 }));
      m = Number(numberField(m, '活动 ' + a.id + ' 的 most_likely', { minimum: 0 }));
      p = Number(numberField(p, '活动 ' + a.id + ' 的 pessimistic', { minimum: 0 }));
      if (!(o <= m && m <= p)) {
        throw new EngineError('活动 ' + a.id + ' 的三点估计必须满足 optimistic ≤ most_likely ≤ pessimistic（收到 ' +
          pyG(o) + ' / ' + pyG(m) + ' / ' + pyG(p) + '）');
      }
      const te = (o + 4.0 * m + p) / 6.0;
      const variance = Math.pow((p - o) / 6.0, 2);
      specs.set(a.id, { te: te, variance: variance, m: m });
      pertProject.activities.push({
        id: a.id, name: a.name, duration: te,
        deps: a.deps.map(function (d) { return { id: d.id, type: d.type, lag: d.lag }; }),
      });
      rows.push({
        id: a.id, name: a.name, optimistic: o, most_likely: m,
        pessimistic: p, expected: _r(te), variance: _r(variance),
      });
    }
    const schedule = analyzeProject(pertProject);
    const schedRows = new Map(schedule.activities.map(function (r) { return [r.id, r]; }));
    const criticalIds = schedule.critical_activities;
    const criticalSet = new Set(criticalIds);
    for (const row of rows) {
      const sr = schedRows.get(row.id);
      row.critical = criticalSet.has(row.id);
      row.es = sr.es;
      row.ef = sr.ef;
      row.total_float = sr.total_float;
    }
    let projectVariance = 0;
    for (const aid of criticalIds) projectVariance += specs.get(aid).variance;
    const sigma = Math.sqrt(projectVariance);
    const expectedDuration = schedule.project_duration;
    const result = {
      ok: true,
      engine_version: VERSION,
      name: meta.name,
      unit: meta.unit,
      expected_duration: expectedDuration,
      variance: _r(projectVariance),
      sigma: _r(sigma),
      critical_path: schedule.critical_path,
      critical_activities: criticalIds,
      activities: rows,
      warnings: warnings,
      assumption: '按期概率按“关键线路方差之和 + 活动工期相互独立 + 近似正态”估算；关键线路可能随工期变化，结果为教学与初筛用近似值。',
    };
    if (deadlineValue !== null) {
      let prob;
      let z = null;
      if (sigma <= 1e-12) {
        prob = deadlineValue >= expectedDuration - 1e-9 ? 1.0 : 0.0;
      } else {
        z = (deadlineValue - expectedDuration) / sigma;
        prob = normalCdf(z);
      }
      result.deadline = deadlineValue;
      result.z_score = z !== null ? _r(z) : null;
      result.probability_on_time = pyRound(prob, 4);
    }
    result.percentiles = {
      p50: _r(expectedDuration),
      p80: _r(expectedDuration + 0.8416212336 * sigma),
      p90: _r(expectedDuration + 1.2815515655 * sigma),
      p95: _r(expectedDuration + 1.6448536270 * sigma),
    };
    return result;
  }

  // -------------------------------------------------------------------------
  // EVM
  // -------------------------------------------------------------------------
  function ratio(num, den) {
    if (Math.abs(den) < 1e-12) return null;
    return num / den;
  }

  function analyzeEvm(data) {
    if (!isObj(data)) throw new EngineError('EVM 数据必须是 JSON 对象');
    const rawPeriods = data.periods;
    if (!Array.isArray(rawPeriods) || rawPeriods.length === 0) {
      throw new EngineError('periods 必须是非空数组，元素形如 {"label":"第1月","pv":60,"ev":55,"ac":65}');
    }
    const periods = [];
    const warnings = [];
    for (let i = 0; i < rawPeriods.length; i++) {
      const raw = rawPeriods[i];
      if (!isObj(raw)) throw new EngineError('第 ' + (i + 1) + ' 期数据必须是对象');
      let label;
      if (pyTruthy(raw.label)) label = String(raw.label);
      else if (pyTruthy(raw.period)) label = String(raw.period);
      else label = '第' + (i + 1) + '期';
      const pv = Number(numberField(raw.pv, label + ' 的 pv', { minimum: 0 }));
      const ev = Number(numberField(raw.ev, label + ' 的 ev', { minimum: 0 }));
      const ac = Number(numberField(raw.ac, label + ' 的 ac', { minimum: 0 }));
      periods.push({ label: label, pv: pv, ev: ev, ac: ac });
    }
    const latest = periods[periods.length - 1];
    let bac;
    if (data.bac === null || data.bac === undefined) {
      bac = latest.pv;
      if (bac <= 0) throw new EngineError('未提供 bac，且最新一期 pv 为 0，无法确定 BAC');
    } else {
      bac = Number(numberField(data.bac, 'bac', { minimum: 0 }));
      if (bac <= 0) throw new EngineError('bac 必须大于 0');
    }
    if (latest.pv > bac + 1e-6) warnings.push('最新一期 PV 大于 BAC，请检查累计数或 BAC 口径');

    const series = [];
    for (const row of periods) {
      const cpi = ratio(row.ev, row.ac);
      const spi = ratio(row.ev, row.pv);
      series.push({
        label: row.label,
        pv: _r(row.pv, 2),
        ev: _r(row.ev, 2),
        ac: _r(row.ac, 2),
        cv: _r(row.ev - row.ac, 2),
        sv: _r(row.ev - row.pv, 2),
        cpi: cpi !== null ? _r(cpi, 4) : null,
        spi: spi !== null ? _r(spi, 4) : null,
      });
    }
    const pv = latest.pv;
    const ev = latest.ev;
    const ac = latest.ac;
    const cv = ev - ac;
    const sv = ev - pv;
    const cpi = ratio(ev, ac);
    const spi = ratio(ev, pv);
    const eacCpi = (cpi !== null && cpi !== 0) ? bac / cpi : null;
    const eacPlanned = ac + (bac - ev);
    let eacComposite = null;
    if (cpi !== null && cpi !== 0 && spi !== null && spi !== 0) {
      eacComposite = ac + (bac - ev) / (cpi * spi);
    }
    const etcCpi = eacCpi !== null ? eacCpi - ac : null;
    const vac = eacCpi !== null ? bac - eacCpi : null;
    const tcpiBac = ratio(bac - ev, bac - ac);
    if (tcpiBac !== null && tcpiBac < 0) warnings.push('TCPI 为负：BAC 已小于 AC 或 EV，请检查数据');
    if (ac <= 0) warnings.push('最新一期 AC 为 0，CPI / EAC 等指标不可用');
    if (pv <= 0) warnings.push('最新一期 PV 为 0，SPI 不可用');

    const money = function (x) { return x !== null ? _r(x, 2) : null; };
    const rat = function (x) { return x !== null ? _r(x, 4) : null; };
    const costState = Math.abs(cv) <= 1e-9 ? '成本持平' : (cv > 0 ? '成本节约' : '成本超支');
    const schedState = Math.abs(sv) <= 1e-9 ? '进度持平' : (sv > 0 ? '进度超前' : '进度落后');
    let verdict;
    if (cpi === null) {
      verdict = '当前' + schedState + '；成本指标因 AC 为 0 不可用。';
    } else {
      verdict = '当前' + costState + '（CV=' + pyFloatStr(_r(cv, 2)) + '，CPI=' + pyFloatStr(_r(cpi, 4)) + '），' +
        schedState + '（SV=' + pyFloatStr(_r(sv, 2)) + '，SPI=' +
        (spi !== null ? pyFloatStr(_r(spi, 4)) : '不可用') + '）。';
      if (spi === null) {
        verdict += '成本有波动，进度指标因 PV 为 0 不可用。';
      } else if (cpi < 1 && spi < 1) {
        verdict += '成本超支且进度落后，需要同时纠偏。';
      } else if (cpi < 1) {
        verdict += '进度账面尚可，但钱花冒了，按 CPI 预测完工将超预算。';
      } else if (spi < 1) {
        verdict += '成本有结余，但进度滞后，需关注关键线路与后续赶工成本。';
      } else {
        verdict += '成本与进度均在计划内或优于计划。';
      }
    }
    let name = '未命名项目';
    if (pyTruthy(data.name)) name = String(data.name);
    let currency = '万元';
    if (pyTruthy(data.currency)) currency = String(data.currency);
    return {
      ok: true,
      engine_version: VERSION,
      name: name,
      currency: currency,
      status_period: latest.label,
      bac: money(bac),
      pv: money(pv),
      ev: money(ev),
      ac: money(ac),
      cv: money(cv),
      sv: money(sv),
      cpi: rat(cpi),
      spi: rat(spi),
      eac_cpi: money(eacCpi),
      etc_cpi: money(etcCpi),
      vac_cpi: money(vac),
      eac_planned: money(eacPlanned),
      eac_composite: money(eacComposite),
      tcpi_bac: rat(tcpiBac),
      percent_complete: rat(ratio(ev, bac)),
      percent_spent: rat(ratio(ac, bac)),
      series: series,
      verdict: verdict,
      warnings: warnings,
      formulas: {
        'CV': 'EV - AC',
        'SV': 'EV - PV',
        'CPI': 'EV / AC',
        'SPI': 'EV / PV',
        'EAC(CPI口径)': 'BAC / CPI',
        'EAC(计划单价口径)': 'AC + (BAC - EV)',
        'EAC(CPI×SPI复合口径)': 'AC + (BAC - EV) / (CPI × SPI)',
        'ETC': 'EAC - AC（本工具按 CPI 口径的 EAC 计算）',
        'VAC': 'BAC - EAC（本工具按 CPI 口径的 EAC 计算）',
        'TCPI(按BAC完工)': '(BAC - EV) / (BAC - AC)',
      },
      notes: [
        '所有数值基于累计口径；CPI>1 表示成本节约，SPI>1 表示进度超前。',
        'EAC 是对未来成本的不同口径预测：CPI 口径假设剩余工作按当前成本效率继续；计划单价口径假设剩余工作按原预算单价完成；复合口径同时考虑成本与进度效率。',
      ],
    };
  }

  // -------------------------------------------------------------------------
  // Markdown 报告
  // -------------------------------------------------------------------------
  function markdownReport(project, evm, delayChanges) {
    if (evm === undefined) evm = null;
    if (delayChanges === undefined) delayChanges = null;
    const schedule = analyzeProject(project);
    const lines = [];
    const unit = schedule.unit;
    lines.push('# 工期指挥官 · ' + schedule.name + ' 分析报告');
    lines.push('');
    if (schedule.description) {
      lines.push('> ' + schedule.description);
      lines.push('');
    }
    lines.push('## 一、项目概况');
    lines.push('');
    lines.push('- 活动数量：' + schedule.activities.length);
    lines.push('- 计算总工期：**' + pyG(schedule.project_duration) + ' ' + unit + '**');
    const critNames = schedule.critical_path.map(function (aid) {
      const row = schedule.activities.find(function (r) { return r.id === aid; });
      return aid + '（' + row.name + '）';
    });
    lines.push('- 关键线路：' + (critNames.length ? critNames.join(' → ') : '—'));
    lines.push('- 关键活动：' + schedule.critical_activities.join('、'));
    if (schedule.near_critical.length) {
      lines.push('- 次关键活动（总时差 ≤ 2 ' + unit + '）：' + schedule.near_critical.join('、'));
    }
    lines.push('');
    lines.push('## 二、时间参数表');
    lines.push('');
    lines.push('| 活动 | 名称 | 工期(' + unit + ') | ES | EF | LS | LF | 总时差 TF | 自由时差 FF | 关键 |');
    lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|:---:|');
    for (const r of schedule.activities) {
      lines.push('| ' + r.id + ' | ' + r.name + ' | ' + pyG(r.duration) + ' | ' + pyG(r.es) + ' | ' + pyG(r.ef) + ' | ' +
        pyG(r.ls) + ' | ' + pyG(r.lf) + ' | ' + pyG(r.total_float) + ' | ' + pyG(r.free_float) + ' | ' +
        (r.critical ? '★' : '') + ' |');
    }
    lines.push('');
    lines.push('> ES=最早开始，EF=最早完成，LS=最迟开始，LF=最迟完成，TF=总时差，FF=自由时差。关键活动 TF=0；总时差为 0 的活动串联成关键线路。');
    lines.push('');

    if (delayChanges && pyTruthy(delayChanges)) {
      const sim = simulateDelay(project, delayChanges);
      lines.push('## 三、延误冲击仿真');
      lines.push('');
      lines.push('- 基准总工期：' + pyG(sim.base_duration) + ' ' + unit);
      lines.push('- 调整后总工期：' + pyG(sim.new_duration) + ' ' + unit + '（变化 ' + pyG(sim.duration_delta, 6, true) + '）');
      lines.push('- 关键线路是否改变：' + (sim.path_changed ? '是' : '否'));
      lines.push('- 新关键线路：' + (sim.new_critical_path.length ? sim.new_critical_path.join(' → ') : '—'));
      lines.push('- 结论：' + sim.summary);
      lines.push('');
      if (sim.impacts.length) {
        lines.push('| 活动 | 名称 | ES 变化 | EF 变化 | TF 变化 | 关键(前→后) |');
        lines.push('|---|---|---:|---:|---:|:---:|');
        for (const imp of sim.impacts) {
          lines.push('| ' + imp.id + ' | ' + imp.name + ' | ' + pyG(imp.es_delta, 6, true) + ' | ' + pyG(imp.ef_delta, 6, true) + ' | ' +
            pyG(imp.total_float_before) + '→' + pyG(imp.total_float_after) + ' | ' +
            (imp.critical_before ? '★' : '—') + '→' + (imp.critical_after ? '★' : '—') + ' |');
        }
        lines.push('');
      }
    }

    if (evm !== null) {
      const e = analyzeEvm(evm);
      lines.push('## 四、挣值分析（EVM）');
      lines.push('');
      lines.push('- 统计期：' + e.status_period + '；币种单位：' + e.currency);
      lines.push('- 结论：' + e.verdict);
      lines.push('');
      lines.push('| 指标 | 数值 |');
      lines.push('|---|---:|');
      const fields = [
        ['bac', 'BAC 完工预算'], ['pv', 'PV 计划价值'], ['ev', 'EV 挣值'], ['ac', 'AC 实际成本'],
        ['cv', 'CV 成本偏差'], ['sv', 'SV 进度偏差'], ['cpi', 'CPI 成本绩效指数'],
        ['spi', 'SPI 进度绩效指数'], ['eac_cpi', 'EAC 完工估算（CPI 口径）'],
        ['etc_cpi', 'ETC 完工尚需估算'], ['vac_cpi', 'VAC 完工偏差'],
        ['eac_composite', 'EAC（CPI×SPI 复合口径）'], ['eac_planned', 'EAC（计划单价口径）'],
        ['tcpi_bac', 'TCPI 完工绩效指数'], ['percent_complete', '完工百分比'],
      ];
      for (const pair of fields) {
        const val = e[pair[0]];
        lines.push('| ' + pair[1] + ' | ' + (val !== null && val !== undefined ? pyG(val) : '不可用') + ' |');
      }
      lines.push('');
      const fparts = [];
      for (const k of Object.keys(e.formulas)) fparts.push(k + ' = ' + e.formulas[k]);
      lines.push('公式：' + fparts.join('；'));
      lines.push('');
    }
    lines.push('## 计算说明与边界');
    lines.push('');
    lines.push('- 以天为连续时间单位，不处理节假日/工作日历、资源约束与组织流水节拍。');
    lines.push('- 依赖关系支持 FS（完成-开始）、SS（开始-开始）、FF（完成-完成）、SF（开始-完成），lag 为非负时距。');
    lines.push('- 关键线路判定：总时差 TF=0 的活动；多关键线路时展示其中一条关键链，并列出全部关键活动。');
    lines.push('- 工期延误仿真逐次重算网络，非关键活动在总时差范围内延误不改变总工期。');
    if (evm !== null) lines.push('- EVM 数据按累计口径输入，预测公式的假设见上文说明。');
    lines.push('');
    lines.push('*由 工期指挥官 cpm-engine v' + VERSION + ' 生成*');
    lines.push('');
    return lines.join('\n');
  }

  // -------------------------------------------------------------------------
  // 内置样例（与 examples/*.json 完全一致，测试会对拍）
  // -------------------------------------------------------------------------
  const SAMPLES = {
    residential_tower: {
      name: '6 层住宅楼主体结构',
      description: '某 6 层住宅楼主体结构施工的示例网络计划（教学样例，数据为虚构）',
      unit: '天',
      activities: [
        { id: 'A', name: '施工准备', duration: 2, deps: [] },
        { id: 'B', name: '土方开挖', duration: 4, deps: ['A'] },
        { id: 'C', name: '垫层施工', duration: 2, deps: ['B'] },
        { id: 'D', name: '基础钢筋绑扎', duration: 3, deps: ['C'] },
        { id: 'E', name: '基础模板安装', duration: 2, deps: ['C'] },
        { id: 'F', name: '基础混凝土浇筑', duration: 2, deps: ['D', 'E'] },
        { id: 'G', name: '基础防水', duration: 2, deps: ['F'] },
        { id: 'H', name: '土方回填', duration: 2, deps: ['G'] },
        { id: 'I', name: '一层主体结构', duration: 5, deps: ['H'] },
        { id: 'J', name: '二层主体结构', duration: 5, deps: ['I'] },
        { id: 'K', name: '三层主体结构', duration: 5, deps: ['J'] },
        { id: 'L', name: '砌体工程', duration: 6, deps: ['J'] },
        { id: 'M', name: '屋面工程', duration: 4, deps: ['K'] },
        { id: 'N', name: '内墙抹灰', duration: 5, deps: ['L', 'M'] },
        { id: 'O', name: '门窗安装', duration: 3, deps: ['N'] },
        { id: 'P', name: '竣工清理与验收', duration: 2, deps: ['O'] },
      ],
    },
    interior_fitout: {
      name: '精装修工程（含 SS 搭接）',
      description: '展示 SS 开始-开始搭接关系的精装修示例网络计划（教学样例，数据为虚构）',
      unit: '天',
      activities: [
        { id: 'A', name: '测量放线', duration: 1, deps: [] },
        { id: 'B', name: '水电管线预埋', duration: 6, deps: ['A'] },
        { id: 'C', name: '吊顶龙骨', duration: 5, deps: [{ id: 'B', type: 'SS', lag: 3 }] },
        { id: 'D', name: '墙面基层处理', duration: 5, deps: ['B'] },
        { id: 'E', name: '吊顶面层', duration: 4, deps: ['C'] },
        { id: 'F', name: '墙面腻子与乳胶漆', duration: 5, deps: ['D'] },
        { id: 'G', name: '灯具与面板安装', duration: 3, deps: ['E', 'F'] },
        { id: 'H', name: '开荒保洁与验收', duration: 2, deps: ['G'] },
      ],
    },
    school_library_pert: {
      name: '实训楼改造工程（PERT 三点估计样例）',
      description: '教学虚构数据：每项活动给出乐观/最可能/悲观工期，用于 PERT 风险分析',
      unit: '天',
      activities: [
        { id: 'A', name: '场地平整', duration: 2, deps: [], optimistic: 1, most_likely: 2, pessimistic: 5 },
        { id: 'B', name: '基础施工', duration: 5, deps: ['A'], optimistic: 3, most_likely: 5, pessimistic: 9 },
        { id: 'C', name: '主体结构', duration: 12, deps: ['B'], optimistic: 8, most_likely: 12, pessimistic: 20 },
        { id: 'D', name: '屋面工程', duration: 3, deps: ['C'], optimistic: 2, most_likely: 3, pessimistic: 6 },
        { id: 'E', name: '装饰装修', duration: 9, deps: ['C'], optimistic: 6, most_likely: 9, pessimistic: 16 },
        { id: 'F', name: '安装工程', duration: 8, deps: ['C'], optimistic: 5, most_likely: 8, pessimistic: 14 },
        { id: 'G', name: '竣工验收', duration: 2, deps: ['D', 'E', 'F'], optimistic: 1, most_likely: 2, pessimistic: 4 },
      ],
    },
    evm_sample: {
      name: '6 层住宅楼主体工程（挣值样例）',
      currency: '万元',
      bac: 1200,
      periods: [
        { label: '第1月', pv: 60, ev: 55, ac: 65 },
        { label: '第2月', pv: 140, ev: 125, ac: 150 },
        { label: '第3月', pv: 240, ev: 220, ac: 255 },
        { label: '第4月', pv: 350, ev: 330, ac: 375 },
        { label: '第5月', pv: 470, ev: 440, ac: 500 },
        { label: '第6月', pv: 600, ev: 555, ac: 640 },
        { label: '第7月', pv: 730, ev: 670, ac: 790 },
        { label: '第8月', pv: 860, ev: 780, ac: 930 },
        { label: '第9月', pv: 980, ev: 890, ac: 1060 },
        { label: '第10月', pv: 1000, ev: 960, ac: 1120 },
      ],
    },
  };
  const SAMPLE_META = {
    residential_tower: { label: '住宅楼主体', file: 'residential_tower.json', kicker: '46 天 · 16 活动', tags: ['FS', '关键线路'] },
    interior_fitout: { label: '精装修 · SS 搭接', file: 'interior_fitout.json', kicker: '22 天 · 8 活动', tags: ['SS', '搭接'] },
    school_library_pert: { label: '实训楼 · PERT', file: 'school_library_pert.json', kicker: '≈32.17 天 · 7 活动', tags: ['PERT', '三点估计'] },
    evm_sample: { label: '住宅楼 · 挣值样例', file: 'evm_sample.json', kicker: 'BAC 1200 万 · 10 期', tags: ['EVM'] },
  };

  function cloneSample(name) {
    if (!SAMPLES[name]) throw new EngineError('未知样例：' + name);
    return deepClone(SAMPLES[name]);
  }

  const CPMEngine = {
    VERSION: VERSION,
    EPS: EPS,
    REL_TYPES: REL_TYPES,
    EngineError: EngineError,
    // 主 API（camelCase）
    analyzeProject: analyzeProject,
    simulateDelay: simulateDelay,
    analyzePert: analyzePert,
    analyzeEvm: analyzeEvm,
    markdownReport: markdownReport,
    // 兼容 Python 命名
    analyze_project: analyzeProject,
    simulate_delay: simulateDelay,
    analyze_pert: analyzePert,
    analyze_evm: analyzeEvm,
    markdown_report: markdownReport,
    // 内置样例
    SAMPLES: SAMPLES,
    SAMPLE_META: SAMPLE_META,
    cloneSample: cloneSample,
    // 工具（测试/UI 复用）
    _r: _r,
    pyRound: pyRound,
    pyG: pyG,
    pyFloatStr: pyFloatStr,
    normalCdf: normalCdf,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CPMEngine;
  if (root) root.CPMEngine = CPMEngine;
})(typeof globalThis !== 'undefined' ? globalThis : this);
