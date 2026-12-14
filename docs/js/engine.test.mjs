#!/usr/bin/env node
/**
 * 工期指挥官 — JS 引擎对拍测试（Node 运行，无第三方依赖）
 * 运行：node docs/js/engine.test.mjs
 *
 * 期望结果由 docs/tests/gen_expected.py 调用 Python 参考引擎生成。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const eng = require('./engine.js');
const expected = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'tests', 'expected.json'), 'utf8'));

let passed = 0;
let failed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  FAIL ${name}`);
    console.log('       ' + String(err && err.message ? err.message : err).split('\n').slice(0, 12).join('\n       '));
  }
}

function firstDiff(a, b, p = '$') {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    return `${p}: js=${JSON.stringify(a)} py=${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${p}: js=${JSON.stringify(a)} py=${JSON.stringify(b)}`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${p}.length: js=${a.length} py=${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${p}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return `${p} keys: js=${ka.join(',')} py=${kb.join(',')}`;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return `${p}.${k}: missing in py`;
    const d = firstDiff(a[k], b[k], `${p}.${k}`);
    if (d) return d;
  }
  return null;
}

function assertSame(actual, exp, label) {
  const d = firstDiff(actual, exp);
  if (d) throw new Error(`${label || 'mismatch'}\n  first diff -> ${d}`);
  assert.deepStrictEqual(actual, exp);
}

console.log('== 引擎元信息 ==');
check('VERSION / EPS 与 Python 一致', () => {
  assert.equal(eng.VERSION, expected.meta.engine_version);
  assert.equal(eng.EPS, expected.meta.eps);
});
check('浏览器全局/模块导出可用', () => {
  assert.equal(typeof eng.analyzeProject, 'function');
  assert.equal(typeof eng.simulateDelay, 'function');
  assert.equal(typeof eng.analyzePert, 'function');
  assert.equal(typeof eng.analyzeEvm, 'function');
  assert.equal(typeof eng.markdownReport, 'function');
  assert.equal(globalThis.CPMEngine, eng);
  assert.equal(typeof eng.analyze_project, 'function');
});

console.log('== 内置样例与 examples/*.json 对拍 ==');
for (const [key, sample] of Object.entries(expected.samples)) {
  check(`SAMPLES.${key} 与 examples 文件一致`, () => {
    assertSame(eng.SAMPLES[key], sample, key);
  });
  check(`cloneSample('${key}') 返回独立副本`, () => {
    const a = eng.cloneSample(key);
    assertSame(a, sample, key);
    assert.notEqual(a, eng.SAMPLES[key]);
    a.name = '__mutated__';
    assert.notEqual(eng.SAMPLES[key].name, '__mutated__');
  });
}

console.log('== CPM analyzeProject 对拍（${Object.keys(expected.analyze).length} 例） ==');
for (const [key, item] of Object.entries(expected.analyze)) {
  check(`analyzeProject: ${key}`, () => {
    const actual = eng.analyzeProject(item.project);
    assertSame(actual, item.expected, key);
  });
}

console.log('== 延误仿真 simulateDelay 对拍 ==');
for (const [key, item] of Object.entries(expected.delay)) {
  check(`simulateDelay: ${key}`, () => {
    const actual = eng.simulateDelay(item.project, item.changes);
    assertSame(actual, item.expected, key);
  });
}
check('simulateDelay 不修改原项目', () => {
  const p = eng.cloneSample('residential_tower');
  const before = JSON.stringify(p);
  eng.simulateDelay(p, [{ id: 'B', add_duration: 3 }]);
  assert.equal(JSON.stringify(p), before);
});

console.log('== PERT analyzePert 对拍 ==');
for (const [key, item] of Object.entries(expected.pert)) {
  check(`analyzePert: ${key}`, () => {
    const actual = eng.analyzePert(item.project, item.deadline);
    assertSame(actual, item.expected, key);
  });
}

console.log('== EVM analyzeEvm 对拍 ==');
for (const [key, item] of Object.entries(expected.evm)) {
  check(`analyzeEvm: ${key}`, () => {
    const actual = eng.analyzeEvm(item.data);
    assertSame(actual, item.expected, key);
  });
}

console.log('== Markdown 报告对拍 ==');
for (const [key, item] of Object.entries(expected.report)) {
  check(`markdownReport: ${key}`, () => {
    const actual = eng.markdownReport(item.project, item.evm, item.delay_changes);
    assert.equal(actual, item.expected, key);
  });
}

console.log('== 错误消息对拍 ==');
expected.errors.forEach((c, i) => {
  const label = `${c.fn} #${i + 1}: ${c.message.slice(0, 34)}`;
  check(label, () => {
    let thrown = null;
    try {
      if (c.fn === 'analyze_project') eng.analyzeProject(c.project);
      else if (c.fn === 'simulate_delay') eng.simulateDelay(c.project, c.changes);
      else if (c.fn === 'analyze_pert') eng.analyzePert(c.project, c.deadline);
      else if (c.fn === 'analyze_evm') eng.analyzeEvm(c.data);
      else if (c.fn === 'markdown_report') eng.markdownReport(c.project, c.evm, c.delay_changes);
      else throw new Error('unknown fn ' + c.fn);
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown, '应当抛出 EngineError');
    assert.equal(thrown.name, 'EngineError');
    assert.equal(thrown.message, c.message);
  });
});

console.log('== 关键语义单测（不依赖 Python 生成） ==');
check('住宅样例：总工期 46，关键线路 A→B→C→D→F→G→H→I→J→K→M→N→O→P', () => {
  const r = eng.analyzeProject(eng.cloneSample('residential_tower'));
  assert.equal(r.project_duration, 46);
  assert.deepEqual(r.critical_path, ['A', 'B', 'C', 'D', 'F', 'G', 'H', 'I', 'J', 'K', 'M', 'N', 'O', 'P']);
  const rows = Object.fromEntries(r.activities.map((x) => [x.id, x]));
  assert.equal(rows.E.total_float, 1);
  assert.equal(rows.L.total_float, 3);
  assert.deepEqual(r.near_critical, ['E']);
  assert.equal(rows.B.free_float, 0);
  assert.equal(rows.C.free_float, 0);
});
check('装修样例：SS 搭接 22 天', () => {
  const r = eng.analyzeProject(eng.cloneSample('interior_fitout'));
  assert.equal(r.project_duration, 22);
  const c = r.activities.find((x) => x.id === 'C');
  assert.equal(c.es, 4); // B.ES=1 + lag 3
  assert.equal(c.ef, 9);
});
check('实训楼 PERT：期望工期约 32.17、σ 约 2.91、无 warning', () => {
  const r = eng.analyzePert(eng.cloneSample('school_library_pert'), 35);
  assert.equal(r.warnings.length, 0);
  assert.ok(Math.abs(r.expected_duration - 32.17) < 0.05, String(r.expected_duration));
  assert.ok(Math.abs(r.sigma - 2.91) < 0.05, String(r.sigma));
  assert.ok(r.probability_on_time > 0.5 && r.probability_on_time < 1);
  assert.equal(r.activities.length, 7);
});
check('EVM 样例：最新期 PV/EV/AC 与 CPI/SPI/EAC', () => {
  const r = eng.analyzeEvm(eng.cloneSample('evm_sample'));
  assert.equal(r.pv, 1000);
  assert.equal(r.ev, 960);
  assert.equal(r.ac, 1120);
  assert.equal(r.cv, -160);
  assert.equal(r.sv, -40);
  assert.equal(r.cpi, 0.8571);
  assert.equal(r.spi, 0.96);
  assert.equal(r.eac_cpi, 1400);
  assert.equal(r.eac_composite, 1411.67);
  assert.equal(r.tcpi_bac, 3);
  assert.equal(r.series.length, 10);
});
check('项目校验错误是 EngineError（instanceof Error）', () => {
  assert.throws(() => eng.analyzeProject({ activities: [] }), (e) => e instanceof Error && e.name === 'EngineError');
});
check('无 PERT 字段时按确定工期 + warning；缺一个字段报错', () => {
  const r = eng.analyzePert(eng.cloneSample('residential_tower'));
  assert.equal(r.sigma, 0);
  assert.equal(r.warnings.length, 16);
});
check('空 changes 错误、空 EVM 错误', () => {
  assert.throws(() => eng.simulateDelay(eng.cloneSample('residential_tower'), []), /changes 必须是非空数组/);
  assert.throws(() => eng.analyzeEvm({}), /periods 必须是非空数组/);
});
check('原型污染样式的 id 安全（__proto__ / constructor）', () => {
  const p = { name: 'x', activities: [
    { id: '__proto__', name: 'p', duration: 1, deps: [] },
    { id: 'constructor', name: 'c', duration: 2, deps: ['__proto__'] },
  ] };
  const r = eng.analyzeProject(p);
  assert.equal(r.project_duration, 3);
  assert.deepEqual(r.critical_path, ['__proto__', 'constructor']);
});

console.log('== JS 随机网络性质测试（复刻 Python 语义，30 组） ==');
function makeRng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function randomProject(seed) {
  const rng = makeRng(seed + 1);
  const n = 3 + Math.floor(rng() * 6);
  const acts = [];
  for (let i = 0; i < n; i++) {
    const deps = [];
    for (let j = 0; j < i; j++) {
      if (rng() < 0.4) {
        const pick = rng();
        const type = pick < 0.5 ? 'FS' : pick < 0.65 ? 'SS' : pick < 0.8 ? 'FF' : 'SF';
        const lag = Math.floor(rng() * 3);
        deps.push({ id: `A${j}`, type, lag });
      }
    }
    acts.push({ id: `A${i}`, name: `A${i}`, duration: 1 + Math.floor(rng() * 6), deps });
  }
  return { name: `rand${seed}`, activities: acts };
}
check('30 组随机网络：约束满足、FF ≤ TF、TF ∈ [0,2] 计入 near_critical', () => {
  for (let seed = 0; seed < 30; seed++) {
    const p = randomProject(seed);
    const r = eng.analyzeProject(p);
    const rows = Object.fromEntries(r.activities.map((x) => [x.id, x]));
    const T = r.project_duration;
    for (const a of p.activities) {
      const row = rows[a.id];
      assert.ok(row.es >= -1e-9, `seed ${seed} ${a.id} es`);
      assert.ok(Math.abs(row.ef - (row.es + a.duration)) < 1e-6, `seed ${seed} ${a.id} ef`);
      assert.ok(row.total_float >= -1e-9 && row.free_float >= -1e-9, `seed ${seed} ${a.id} float`);
      assert.ok(row.free_float <= row.total_float + 1e-9, `seed ${seed} ${a.id} ff<=tf`);
      assert.ok(row.ef <= T + 1e-9, `seed ${seed} ${a.id} ef<=T`);
      for (const dep of a.deps) {
        const pred = rows[dep.id];
        if (dep.type === 'FS') assert.ok(row.es + 1e-9 >= pred.ef + dep.lag);
        else if (dep.type === 'SS') assert.ok(row.es + 1e-9 >= pred.es + dep.lag);
        else if (dep.type === 'FF') assert.ok(row.ef + 1e-9 >= pred.ef + dep.lag);
        else assert.ok(row.ef + 1e-9 >= pred.es + dep.lag);
      }
    }
    const near = r.activities.filter((x) => x.total_float > 0 && x.total_float <= 2).map((x) => x.id);
    assert.deepEqual(r.near_critical, near, `seed ${seed} near_critical`);
  }
});
check('性质：总时差=整体后移不影响工期的最大值（虚拟紧前）', () => {
  for (let seed = 0; seed < 12; seed++) {
    const p = randomProject(seed + 500);
    const r = eng.analyzeProject(p);
    const T = r.project_duration;
    const rows = Object.fromEntries(r.activities.map((x) => [x.id, x]));
    for (const a of p.activities) {
      const tf = rows[a.id].total_float;
      const shifted = (delta) => {
        const p2 = JSON.parse(JSON.stringify(p));
        p2.activities.push({ id: '__d__', name: 'd', duration: rows[a.id].es + delta, deps: [] });
        p2.activities.find((x) => x.id === a.id).deps.push({ id: '__d__', type: 'FS', lag: 0 });
        return eng.analyzeProject(p2).project_duration;
      };
      assert.ok(shifted(tf) <= T + 1e-6, `seed ${seed} ${a.id} tf ${tf} 内应不延期`);
      assert.ok(shifted(tf + 0.05) > T + 1e-6, `seed ${seed} ${a.id} tf+0.05 应延期`);
    }
  }
});
check('工具函数：pyRound 与 Python round-half-even 一致', () => {
  assert.equal(eng.pyRound(2.675, 2), 2.67);
  assert.equal(eng.pyRound(2.685, 2), 2.69);
  assert.equal(eng.pyRound(0.5, 0), 0);
  assert.equal(eng.pyRound(1.5, 0), 2);
  assert.equal(eng.pyRound(2.5, 0), 2);
  assert.equal(eng.pyRound(-0.00001, 4), -0);
  assert.equal(Object.is(eng.pyRound(-0.00001, 4), -0), true);
});
check('工具函数：pyG 与 Python :g 一致', () => {
  assert.equal(eng.pyG(46), '46');
  assert.equal(eng.pyG(1411.67), '1411.67');
  assert.equal(eng.pyG(0.8571428571428571), '0.857143');
  assert.equal(eng.pyG(999999.6), '1e+06');
  assert.equal(eng.pyG(0.00001), '1e-05');
  assert.equal(eng.pyG(1234567), '1.23457e+06');
  assert.equal(eng.pyG(3, 6, true), '+3');
  assert.equal(eng.pyG(-2.5, 6, true), '-2.5');
});
check('引擎输出可被 JSON 序列化并重新解析（无 NaN/undefined）', () => {
  const all = [
    eng.analyzeProject(eng.cloneSample('residential_tower')),
    eng.simulateDelay(eng.cloneSample('residential_tower'), [{ id: 'B', add_duration: 3 }]),
    eng.analyzePert(eng.cloneSample('school_library_pert'), 36),
    eng.analyzeEvm(eng.cloneSample('evm_sample')),
  ];
  for (const obj of all) {
    assertSame(JSON.parse(JSON.stringify(obj)), obj);
  }
});

console.log(`\n结果：${passed} 通过，${failed} 失败，共 ${passed + failed} 项`);
if (failed > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f.name);
  process.exitCode = 1;
}
