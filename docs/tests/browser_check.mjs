// 工期指挥官 — 浏览器端到端冒烟测试 + 截图（Node 22+ 全局 WebSocket + 本地 Edge headless CDP）
// 用法: node docs/tests/browser_check.mjs [screenshotDir]
// 前置: 在项目根目录启动静态服务 `python -m http.server 8765 --directory docs`
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.CPM_BASE || 'http://127.0.0.1:8765/index.html';
const OUT = path.resolve(process.argv[2] || 'docs/screenshots');
const PORT = Number(process.env.CPM_CDP_PORT || 9333);
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async open() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error('WebSocket 打开失败: ' + (e.message || e.type)));
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(p.method + ': ' + msg.error.message));
        else p.resolve(msg.result);
        return;
      }
      const key = (msg.sessionId || '') + '|' + msg.method;
      const fns = this.listeners.get(key);
      if (fns) fns.forEach((fn) => { try { fn(msg.params); } catch (e) { console.error('listener error', e); } });
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(event, sessionId, fn) {
    const key = (sessionId || '') + '|' + event;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }
  once(event, sessionId, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const key = (sessionId || '') + '|' + event;
      const timer = setTimeout(() => reject(new Error('等待事件超时: ' + event)), timeoutMs);
      const fn = (params) => {
        clearTimeout(timer);
        const arr = this.listeners.get(key) || [];
        arr.splice(arr.indexOf(fn), 1);
        resolve(params);
      };
      if (!this.listeners.has(key)) this.listeners.set(key, []);
      this.listeners.get(key).push(fn);
    });
  }
}

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cpm-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--hide-scrollbars',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-default-browser-check',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + profileDir,
  '--window-size=1440,1000', 'about:blank'
], { stdio: 'ignore' });

async function getVersion() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return await res.json();
    } catch (e) { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('Edge 远程调试端口未启动');
}

const failures = [];
const consoleErrors = [];
const consoleWarnings = [];
let checks = 0;
function assert(cond, msg) {
  checks++;
  if (!cond) failures.push(msg);
}
function checkConsole() {
  if (consoleErrors.length) failures.push('浏览器控制台有 ' + consoleErrors.length + ' 条错误/异常');
}

let cdp, sid;
async function ev(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sid);
  if (r.exceptionDetails) {
    const desc = (r.exceptionDetails.exception && (r.exceptionDetails.exception.description || r.exceptionDetails.exception.value)) || r.exceptionDetails.text;
    throw new Error('evaluate 异常: ' + desc + '\n  expr: ' + expression.slice(0, 160));
  }
  return r.result ? r.result.value : undefined;
}
async function waitFor(expression, timeoutMs = 5000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      if (await ev(expression)) return true;
    } catch (e) { /* page navigating */ }
    await sleep(60);
  }
  throw new Error('waitFor 超时: ' + (label || expression));
}
async function goto(url, expectSel) {
  const loaded = cdp.once('Page.loadEventFired', sid, 20000);
  await cdp.send('Page.navigate', { url }, sid);
  await loaded;
  await ev(`document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true`);
  await sleep(180);
  if (expectSel) await waitFor(`!!document.querySelector(${JSON.stringify(expectSel)})`, 5000, expectSel);
}
async function setViewport(width, height, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sid);
}
async function shot(file, full = true) {
  let params = { format: 'png', fromSurface: true };
  if (full) {
    const metrics = await cdp.send('Page.getLayoutMetrics', {}, sid);
    const cs = metrics.cssContentSize || metrics.contentSize;
    const h = Math.ceil(Math.max(cs.height, 1000));
    params = { ...params, captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1440, height: h, scale: 1 } };
  }
  const r = await cdp.send('Page.captureScreenshot', params, sid);
  const fp = path.join(OUT, file);
  fs.writeFileSync(fp, Buffer.from(r.data, 'base64'));
  return fp;
}

function resetErrors() { consoleErrors.length = 0; }
function attachErrorListeners() {
  cdp.on('Runtime.consoleAPICalled', sid, (p) => {
    const text = (p.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
    if (p.type === 'error') consoleErrors.push('console.error: ' + text);
    else if (p.type === 'warning' || p.type === 'warn') consoleWarnings.push('console.warn: ' + text);
  });
  cdp.on('Runtime.exceptionThrown', sid, (p) => {
    const d = p.exceptionDetails || {};
    consoleErrors.push('exception: ' + (d.exception && (d.exception.description || d.exception.value) || d.text || 'unknown') + ' @' + (d.url || '') + ':' + (d.lineNumber || 0));
  });
  cdp.on('Log.entryAdded', sid, (p) => {
    const e = p.entry || {};
    if (e.level === 'error') consoleErrors.push('log.error: ' + (e.text || '') + ' ' + (e.url || ''));
    else if (e.level === 'warning') consoleWarnings.push('log.warn: ' + (e.text || '') + ' ' + (e.url || ''));
  });
}

async function main() {
  const version = await getVersion();
  cdp = new CDP(version.webSocketDebuggerUrl);
  await cdp.open();
  const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const attached = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  sid = attached.sessionId;
  await cdp.send('Page.enable', {}, sid);
  await cdp.send('Runtime.enable', {}, sid);
  await cdp.send('Log.enable', {}, sid);
  await setViewport(1440, 1000);
  attachErrorListeners();

  // ====================== 1. 默认 CPM 面板（住宅样例） ======================
  resetErrors();
  await goto(BASE + '?view=cpm', '#ganttWrap svg');
  await waitFor(`document.querySelectorAll('#detailBody tr').length === 16`, 3000, 'detail rows 16');
  const init = await ev(`(() => {
    const q = (s) => document.querySelector(s);
    return {
      viewCpmHidden: q('#view-cpm').hidden,
      heroHidden: q('#hero').hidden,
      kpi: q('#cpmKpis').innerText,
      rows: document.querySelectorAll('#ganttWrap .gantt-row').length,
      solids: document.querySelectorAll('#ganttWrap .g-bar-solid').length,
      floats: document.querySelectorAll('#ganttWrap .g-bar-float').length,
      crit: document.querySelectorAll('#ganttWrap .gantt-row.is-critical').length,
      chain: [...document.querySelectorAll('#cpmChainCard .chain-node')].map(el => el.textContent),
      detailFirst: q('#detailBody tr').innerText,
      pathText: q('#btnCopyPath') ? 'ok' : 'no'
    };
  })()`);
  assert(init.viewCpmHidden === false, '默认应显示 CPM 视图');
  assert(init.heroHidden === false, '默认视图 hero 应显示');
  assert(init.kpi.includes('46'), 'KPI 应显示总工期 46，实际: ' + init.kpi.slice(0, 80));
  assert(init.rows === 16, '甘特图应有 16 行，实际 ' + init.rows);
  assert(init.solids === 16 && init.floats === 16, '甘特图实心/浮时条各应有 16 个，实际 ' + init.solids + '/' + init.floats);
  assert(init.crit >= 10, '关键活动高亮行数应合理（>=10），实际 ' + init.crit);
  assert(init.chain.length >= 10, '关键线路徽章链应显示节点，实际 ' + init.chain.length);

  // ====================== 2. 延误怪兽 what-if ======================
  await ev(`document.querySelector('[data-delay-preset="0"]').click()`);
  await waitFor(`document.querySelector('#delayResults .dtile b') !== null`);
  let dr = await ev(`document.querySelector('#delayResults').innerText`);
  assert(dr.includes('49'), 'B+3 新总工期应为 49，实际: ' + dr.slice(0, 160));
  assert(dr.includes('+3'), 'B+3 Δ 应为 +3');
  assert(dr.includes('未变'), 'B+3 关键线路应未变');
  await ev(`document.querySelector('#btnDelayReset').click()`);
  await sleep(80);
  assert((await ev(`document.querySelector('#delayResults').innerText`)).includes('当前没有延误'), '重置延误后应回到空状态');

  await ev(`document.querySelector('[data-delay-preset="1"]').click()`);
  await sleep(80);
  dr = await ev(`document.querySelector('#delayResults').innerText`);
  assert(dr.includes('新增关键 E'), 'E+1 应新增关键活动 E，实际: ' + dr.slice(0, 200));
  assert(dr.includes('未变'), 'E+1 不应切换关键线路');
  await ev(`document.querySelector('[data-delay-preset="2"]').click()`);
  await sleep(80);
  dr = await ev(`document.querySelector('#delayResults').innerText`);
  assert(dr.includes('切换'), 'L+4 应切换关键线路');
  assert(dr.includes('新增关键 L') && dr.includes('失去关键 K'), 'L+4 应新增 L、失去 K');
  // 手动叠加 B+3 E+1 L+4
  await ev(`document.querySelector('#btnDelayReset').click()`);
  await sleep(50);
  await ev(`(() => {
    const set = (id, v) => { const el = document.querySelector('#delayControls .delay-range[data-delay-id="' + id + '"]'); el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('B', 3); set('E', 1); set('L', 4);
    return true;
  })()`);
  await sleep(80);
  dr = await ev(`document.querySelector('#delayResults').innerText`);
  assert(dr.includes('50'), 'B+3 E+1 L+4 叠加新总工期应为 50，实际: ' + dr.slice(0, 200));
  assert(dr.includes('+4'), '叠加延误 Δ 应为 +4');
  await ev(`document.querySelector('#btnDelayReset').click()`);
  await sleep(50);

  // ====================== 3. 甘特图选择 / 明细排序 ======================
  await ev(`document.querySelector('#ganttWrap .g-bar-solid[data-id="B"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await waitFor(`document.querySelector('#ganttSelection').innerText.includes('活动 B') || document.querySelector('#ganttSelection').innerText.includes('基础底板') || document.querySelector('#ganttSelection b') !== null`);
  let selText = await ev(`document.querySelector('#ganttSelection').innerText`);
  assert(selText.includes('B') && selText.includes('ES'), '点击甘特条后应显示活动详情，实际: ' + selText.slice(0, 100));
  assert((await ev(`document.querySelectorAll('#ganttWrap .gantt-row.is-selected').length`)) === 1, '选中活动后应有且仅有一行高亮');
  await ev(`document.querySelector('#detailHead [data-sort-key="total_float"]').click()`);
  await sleep(80);
  assert((await ev(`document.querySelector('#detailHead').innerText`)).includes('▲'), '点击表头排序后应显示升序箭头');
  await ev(`document.querySelector('#view-cpm [data-select-id=""]').click()`);
  await sleep(60);
  assert((await ev(`document.querySelector('#ganttSelection').innerText`)).includes('提示：'), '清除选中后应恢复提示');

  // ====================== 4. 项目编辑 / 校验 / 导入导出 ======================
  await ev(`document.querySelector('#mainNav [data-view="project"]').click()`);
  await waitFor(`document.querySelector('#view-project').hidden === false`);
  assert((await ev(`document.querySelectorAll('#sampleGrid .sample-card').length`)) === 4, '样例卡片应为 4 张（3 项目 + 1 EVM）');
  const t0 = await ev(`document.querySelector('#projectLiveInfo').innerText`);
  assert(t0.includes('46'), '项目实时信息应显示 46 天');
  // 载入精装修样例
  await ev(`document.querySelector('#sampleGrid [data-action="load-sample"][data-key="interior_fitout"]').click()`);
  await sleep(120);
  let live = await ev(`document.querySelector('#projectLiveInfo').innerText`);
  assert(live.includes('22'), '精装修样例总工期应为 22，实际: ' + live);
  // 修改 A 的工期 +1
  await ev(`(() => {
    const inp = document.querySelector('#activityTbody tr[data-id="A"] [data-field="duration"]');
    inp.value = String(Number(inp.value) + 1);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  live = await ev(`document.querySelector('#projectLiveInfo').innerText`);
  assert(live.includes('23'), '改 A 工期 +1 后总工期应为 23，实际: ' + live);
  // 非法工期 → 中文错误提示 & CPM/PERT 隐藏报错
  await ev(`(() => {
    const inp = document.querySelector('#activityTbody tr[data-id="A"] [data-field="duration"]');
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  let pe = await ev(`document.querySelector('#projectError').innerText`);
  assert((await ev(`document.querySelector('#projectError').hidden`)) === false && pe.includes('工期'), '空工期应显示中文校验错误，实际: ' + pe);
  const cpmErrHidden = await ev(`document.querySelector('#cpmError').hidden`);
  const cpmBodyHidden = await ev(`document.querySelector('#cpmBody').hidden`);
  assert(cpmErrHidden === false && cpmBodyHidden === true, '校验失败时 CPM 面板应显示错误并隐藏内容');
  // 恢复
  await ev(`(() => {
    const inp = document.querySelector('#activityTbody tr[data-id="A"] [data-field="duration"]');
    inp.value = '3';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  assert((await ev(`document.querySelector('#projectError').hidden`)) === true, '修正工期后错误应消失');
  // 依赖格式错误
  await ev(`(() => {
    const inp = document.querySelector('#activityTbody tr[data-id="C"] [data-field="deps"]');
    inp.value = 'B:FS:abc';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  pe = await ev(`document.querySelector('#projectError').innerText`);
  assert(pe.includes('搭接天数必须') || pe.includes('数字'), '非法 lag 应提示中文错误，实际: ' + pe);
  await ev(`(() => {
    const inp = document.querySelector('#activityTbody tr[data-id="C"] [data-field="deps"]');
    inp.value = 'B:SS:3';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  assert((await ev(`document.querySelector('#projectError').hidden`)) === true, '修正依赖后错误应消失');
  // 新增 & 改 ID & 删除
  await ev(`document.querySelector('#btnAddActivity').click()`);
  await sleep(100);
  let rowCount = await ev(`document.querySelectorAll('#activityTbody tr').length`);
  assert(rowCount === 9, '新增活动后应有 9 行，实际 ' + rowCount);
  const newId = await ev(`document.querySelectorAll('#activityTbody tr')[8].getAttribute('data-id')`);
  await ev(`(() => {
    const tr = document.querySelectorAll('#activityTbody tr')[8];
    const inp = tr.querySelector('[data-field="id"]');
    inp.value = 'Z';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    const name = document.querySelector('#activityTbody tr[data-id="Z"] [data-field="name"]');
    name.value = '测试活动';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const deps = document.querySelector('#activityTbody tr[data-id="Z"] [data-field="deps"]');
    deps.value = 'A:FS:0';
    deps.dispatchEvent(new Event('input', { bubbles: true }));
    deps.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
  assert((await ev(`!!document.querySelector('#activityTbody tr[data-id="Z"]')`)) === true, '改 ID 后应出现新 id=Z 行');
  assert((await ev(`document.querySelector('#projectError').hidden`)) === true, '新增活动依赖 A:FS:0 应校验通过');
  await ev(`document.querySelector('#activityTbody tr[data-id="Z"] .del-btn').click()`);
  await sleep(100);
  rowCount = await ev(`document.querySelectorAll('#activityTbody tr').length`);
  assert(rowCount === 8, '删除活动后应剩 8 行，实际 ' + rowCount);
  // 导入 JSON（合法 + 非法）
  await ev(`(() => {
    document.querySelector('#importPanel').open = true;
    document.querySelector('#importText').value = JSON.stringify({ name: '导入测试', unit: '天', activities: [
      { id: 'A', name: 'A', duration: 2, deps: [] }, { id: 'B', name: 'B', duration: 3, deps: ['A'] }
    ]});
    document.querySelector('#btnImportApply').click();
    return true;
  })()`);
  await sleep(150);
  live = await ev(`document.querySelector('#projectLiveInfo').innerText`);
  assert(live.includes('5') && (await ev(`document.querySelector('#projectNameInput').value`)) === '导入测试', '导入合法 JSON 后应替换项目并算得 5 天，实际: ' + live);
  await ev(`(() => {
    document.querySelector('#importPanel').open = true;
    document.querySelector('#importText').value = '{bad json';
    document.querySelector('#btnImportApply').click();
    return true;
  })()`);
  await sleep(80);
  assert((await ev(`document.querySelector('#importError').hidden`)) === false && (await ev(`document.querySelector('#importError').innerText`)).includes('JSON 解析失败'), '非法 JSON 应显示解析错误');
  // 重置回默认样例
  await ev(`document.querySelector('#btnResetSample').click()`);
  await sleep(150);
  live = await ev(`document.querySelector('#projectLiveInfo').innerText`);
  assert(live.includes('46'), '重置后应回到住宅样例（46 天），实际: ' + live);
  // 导出 JSON 按钮不报错
  await ev(`document.querySelector('#btnExportJson').click()`);
  await sleep(100);

  // ====================== 5. EVM 面板 ======================
  await ev(`document.querySelector('#mainNav [data-view="evm"]').click()`);
  await waitFor(`document.querySelector('#view-evm').hidden === false && document.querySelector('#evmKpisA').innerText.length > 10`);
  let evmText = await ev(`document.querySelector('#evmKpisA').innerText + ' || ' + document.querySelector('#evmKpisB').innerText`);
  assert(evmText.includes('1000') && evmText.includes('960') && evmText.includes('1120'), 'EVM 默认 KPI 应为 PV1000/EV960/AC1120，实际: ' + evmText.slice(0, 120));
  let chartInfo = await ev(`(() => ({ lines: document.querySelectorAll('#evmChart polyline').length, dots: document.querySelectorAll('#evmChart .evm-dot').length, rows: document.querySelectorAll('#evmTableBody tr').length, verdict: document.querySelector('#evmVerdict').innerText }))()`);
  assert(chartInfo.lines === 3, 'EVM 图应有 PV/EV/AC 三条折线，实际 ' + chartInfo.lines);
  assert(chartInfo.dots === 30, 'EVM 图应有 10 期 × 3 条线 = 30 个数据点，实际 ' + chartInfo.dots);
  assert(chartInfo.rows === 10, 'EVM 明细 10 期，实际 ' + chartInfo.rows);
  assert(chartInfo.verdict.includes('成本超支') || chartInfo.verdict.includes('预测'), 'EVM 应显示判定结论，实际: ' + chartInfo.verdict.slice(0, 80));
  // 悬停提示
  await ev(`(() => {
    const dot = document.querySelector('#evmChart .evm-dot[data-ev-index="9"]');
    const r = dot.getBoundingClientRect();
    dot.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + 2, clientY: r.top + 2 }));
    return true;
  })()`);
  await sleep(60);
  assert((await ev(`document.querySelector('#tip').classList.contains('show') && document.querySelector('#tip').innerText.includes('PV')`)) === true, '悬停 EVM 数据点应显示 tooltip');
  // 切换预设 evm_road
  await ev(`document.querySelector('#evmPresets [data-evm-preset="evm_road"]').click()`);
  await waitFor(`document.querySelector('#evmKpisA').innerText.includes('3600')`);
  evmText = await ev(`document.querySelector('#evmKpisA').innerText`);
  assert(evmText.includes('2900') && evmText.includes('3800'), 'evm_road 预设应为 PV3600/EV2900/AC3800');
  // 编辑最新一期 EV → 3300
  await ev(`(() => {
    const inp = document.querySelector('#evmEditor [data-evm-field="ev"]');
    inp.value = '3300';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  evmText = await ev(`document.querySelector('#evmKpisA').innerText`);
  assert(evmText.includes('3300'), '编辑最新期 EV=3300 后 KPI 应即时更新');
  assert((await ev(`document.querySelector('#evmTableBody tr:last-child').innerText`)).includes('3300'), 'EVM 表格最新行应同步 EV=3300');
  // 非法 BAC
  await ev(`(() => {
    const inp = document.querySelector('#evmEditor [data-evm-field="bac"]');
    inp.value = '-100';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  assert((await ev(`document.querySelector('#evmError').hidden`)) === false, '负 BAC 应触发 EVM 错误提示');
  assert((await ev(`document.querySelector('#evmBody').hidden`)) === false, 'EVM 编辑出错时保留上一次有效结果');
  await ev(`(() => {
    const inp = document.querySelector('#evmEditor [data-evm-field="bac"]');
    inp.value = '3600';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  assert((await ev(`document.querySelector('#evmError').hidden`)) === true, '修正 BAC 后 EVM 错误应消失');
  // 追加 / 删除期次
  const beforeRows = await ev(`document.querySelectorAll('#evmTableBody tr').length`);
  await ev(`document.querySelector('#evmEditor [data-evm-action="append"]').click()`);
  await sleep(120);
  assert((await ev(`document.querySelectorAll('#evmTableBody tr').length`)) === beforeRows + 1, '追加一期后明细应多一行');
  await ev(`document.querySelector('#evmEditor [data-evm-action="remove"]').click()`);
  await sleep(120);
  assert((await ev(`document.querySelectorAll('#evmTableBody tr').length`)) === beforeRows, '删除当前期后明细应恢复行数');
  // 导入 EVM JSON
  await ev(`(() => {
    const d = document.querySelector('#evmImportText').closest('details'); if (d) d.open = true;
    document.querySelector('#evmImportText').value = JSON.stringify({ name: '自定义挣值', currency: '万元', bac: 100, periods: [{ label: '第1月', pv: 20, ev: 18, ac: 25 }] });
    document.querySelector('#btnEvmImportApply').click();
    return true;
  })()`);
  await sleep(150);
  assert((await ev(`document.querySelector('#evmKpisA').innerText`)).includes('100'), '导入自定义 EVM 后 BAC 应显示 100');
  assert((await ev(`document.querySelectorAll('#evmTableBody tr').length`)) === 1, '自定义 EVM 应只有 1 期');
  // 切回默认
  await ev(`document.querySelector('#evmPresets [data-evm-preset="evm_sample"]').click()`);
  await sleep(120);

  // ====================== 6. PERT 面板 ======================
  await ev(`document.querySelector('#mainNav [data-view="pert"]').click()`);
  await waitFor(`document.querySelector('#view-pert').hidden === false`);
  // 住宅样例没有 PERT 字段 → 温和提示 + 假设按钮
  assert((await ev(`document.querySelector('#pertNotice').hidden`)) === false, '住宅样例 PERT 应显示温和提示');
  assert((await ev(`document.querySelector('#pertNotice').innerText`)).includes('教学假设'), 'PERT 提示应提到教学假设');
  await ev(`document.querySelector('#pertNotice [data-pert-action="assume"]').click()`);
  await sleep(180);
  let gait = await ev(`document.querySelector('#pertNotice').innerText`);
  assert(gait.includes('已套用教学假设'), '套用假设后应提示已套用');
  let pertStat = await ev(`document.querySelector('#pertSummaryCard').innerText`);
  assert(pertStat.includes('期望工期') && pertStat.includes('标准差'), 'PERT 概览应显示期望工期与标准差');
  assert((await ev(`document.querySelectorAll('#pertBodyTbody tr').length`)) === 16, 'PERT 表应有 16 行');
  assert((await ev(`document.querySelector('#pertBodyTbody .pert-input[data-pert-field="optimistic"]').value`)) !== '', '套用假设后 O 输入应有值');
  // 清除假设
  await ev(`document.querySelector('#pertNotice [data-pert-action="clear"]').click()`);
  await sleep(150);
  assert((await ev(`document.querySelector('#pertNotice').innerText`)).includes('还没有三点估计'), '清除假设后应回到无三点估计提示');
  // 加载实训楼 PERT 样例
  await ev(`document.querySelector('#btnLoadPertSample').click()`);
  await waitFor(`document.querySelectorAll('#pertBodyTbody tr').length === 7`);
  const probText0 = await ev(`document.querySelector('#pertProbText').textContent`);
  const summary0 = await ev(`document.querySelector('#pertSummaryCard').innerText`);
  assert(/^\d+\.\d%$/.test(probText0), 'PERT 概率应为百分比，实际: ' + probText0);
  assert(summary0.includes('32.17') || summary0.includes('32.16'), '实训楼期望工期应约 32.17 天，实际: ' + summary0.slice(0, 160));
  assert(summary0.includes('2.91'), '实训楼 σ 应约 2.91');
  assert((await ev(`document.querySelector('#pertNotice').hidden`)) === true, '完整三点估计样例不应显示缺失提示');
  // 滑块 → 截止 35 → 83.5%
  await ev(`(() => {
    const r = document.querySelector('#pertDeadlineRange');
    r.value = '35';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  const probText = await ev(`document.querySelector('#pertProbText').textContent`);
  const zText = await ev(`document.querySelector('#pertZText').textContent`);
  assert(probText === '83.5%', '截止 35 天按期概率应约 83.5%，实际 ' + probText + ' z=' + zText);
  assert(zText.includes('0.97'), '截止 35 天 Z 应约 0.97，实际 ' + zText);
  // 快设 +2σ
  await ev(`document.querySelector('.quick-btn[data-quick-k="2"]').click()`);
  await sleep(120);
  const probText2 = await ev(`document.querySelector('#pertProbText').textContent`);
  assert(parseFloat(probText2) > 95, '+2σ 快设后概率应 >95%，实际 ' + probText2);
  // 修改 O 使 O > M → 校验错误仍保留编辑表
  await ev(`(() => {
    const inp = document.querySelector('#pertBodyTbody .pert-input[data-id="A"][data-pert-field="optimistic"]');
    inp.value = '10';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(150);
  assert((await ev(`document.querySelector('#pertError').hidden`)) === false, 'O > M 应触发 PERT 校验错误');
  assert((await ev(`document.querySelector('#pertBody').hidden`)) === false, 'PERT 校验错误时仍应保留三时估计表');
  assert((await ev(`document.querySelectorAll('#pertBodyTbody tr').length`)) === 7, 'PERT 错误态表格仍应有 7 行');
  // 修正回 1
  await ev(`(() => {
    const inp = document.querySelector('#pertBodyTbody .pert-input[data-id="A"][data-pert-field="optimistic"]');
    inp.value = '1';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(150);
  assert((await ev(`document.querySelector('#pertError').hidden`)) === true, '修正 O 后 PERT 错误应消失');

  // ====================== 7. 考点卡 / 小测 ======================
  await ev(`document.querySelector('#mainNav [data-view="learn"]').click()`);
  await waitFor(`document.querySelector('#view-learn').hidden === false`);
  assert((await ev(`document.querySelectorAll('#learnCards .flip-card').length`)) === 10, '考点卡应有 10 张');
  await ev(`document.querySelector('#learnCards .flip-card').click()`);
  await sleep(60);
  assert((await ev(`document.querySelector('#learnCards .flip-card').classList.contains('is-flipped')`)) === true, '点击考点卡应翻面');
  assert((await ev(`document.querySelector('#learnCards .flip-card').getAttribute('aria-pressed')`)) === 'true', '翻面后 aria-pressed 应为 true');
  await ev(`document.querySelector('#quizList .quiz-opt[data-q="0"][data-opt="2"]').click()`);
  await sleep(60);
  assert((await ev(`document.querySelector('#quizScore').textContent`)).includes('答对 1 / 5'), '答对 Q1 后得分应显示 1/5');
  assert((await ev(`document.querySelector('#quizList .quiz-item .quiz-explain.show') !== null`)) === true, '答题后应显示解析');
  assert((await ev(`document.querySelector('#quizList .quiz-opt[data-q="0"][data-opt="0"]').disabled`)) === true, '答题后选项应锁定');
  await ev(`document.querySelector('#quizList .quiz-opt[data-q="1"][data-opt="0"]').click()`);
  await sleep(60);
  assert((await ev(`document.querySelector('#quizScore').textContent`)).includes('答对 1 / 5'), '答错不应加分');

  // ====================== 8. 导出 Markdown / 复制关键线路 ======================
  await ev(`document.querySelector('#mainNav [data-view="cpm"]').click()`);
  await sleep(120);
  const md = await ev(`window.CPMEngine.markdownReport(window.CPMEngine.SAMPLES.residential_tower, null, null)`);
  assert(typeof md === 'string' && md.startsWith('# 工期指挥官') && md.includes('关键线路'), 'Engine.markdownReport 应输出 Markdown 报告');
  await ev(`document.querySelector('#btnExportMd').click()`);
  await sleep(150);
  let toastText = await ev(`document.querySelector('#toast').textContent`);
  assert(toastText.includes('Markdown 报告已导出'), '点击导出 Markdown 应提示，实际: ' + toastText);
  await ev(`document.querySelector('#btnCopyPath').click()`);
  await sleep(200);
  toastText = await ev(`document.querySelector('#toast').textContent`);
  assert(toastText.includes('关键线路'), '点击复制关键线路应给出提示，实际: ' + toastText);

  // ====================== 9. 移动端响应式 ======================
  await setViewport(390, 844, true);
  await goto(BASE + '?view=cpm&solo=1', '#ganttWrap svg');
  await sleep(150);
  const mob = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, cw: document.documentElement.clientWidth })`);
  assert(mob.sw <= mob.iw + 1, `移动端不应出现页面级横向溢出：scrollWidth=${mob.sw} innerWidth=${mob.iw}`);
  await setViewport(1440, 1000);
  checkConsole();
  console.log('功能测试检查点: ' + checks + '，失败: ' + (failures.filter((f) => !f.startsWith('浏览器控制台')).length));

  // ====================== 10. 截图 ======================
  resetErrors();
  await goto(BASE + '?view=cpm', '#ganttWrap svg');
  await sleep(200);
  await ev(`window.scrollTo(0, 0)`);
  await shot('hero.png', false);
  console.log('截图: ' + path.join(OUT, 'hero.png'));

  resetErrors();
  await goto(BASE + '?view=cpm&solo=1', '#ganttWrap svg');
  await sleep(250);
  await shot('cpm.png', true);
  console.log('截图: ' + path.join(OUT, 'cpm.png'));

  resetErrors();
  await goto(BASE + '?view=evm&solo=1', '#evmChart svg');
  await sleep(250);
  await shot('evm.png', true);
  console.log('截图: ' + path.join(OUT, 'evm.png'));

  resetErrors();
  await goto(BASE + '?sample=school_library_pert&view=pert&solo=1', '#pertGaugeSvg');
  await sleep(250);
  await shot('pert.png', true);
  console.log('截图: ' + path.join(OUT, 'pert.png'));

  resetErrors();
  await goto(BASE + '?view=project&solo=1', '#activityTbody tr');
  await sleep(250);
  await shot('project.png', true);
  console.log('截图: ' + path.join(OUT, 'project.png'));

  resetErrors();
  await goto(BASE + '?view=learn&solo=1', '#learnCards .flip-card');
  await sleep(250);
  await shot('learn.png', true);
  console.log('截图: ' + path.join(OUT, 'learn.png'));
  checkConsole();

  if (consoleWarnings.length) {
    console.log('控制台警告（非致命）: ' + consoleWarnings.length);
    consoleWarnings.slice(0, 8).forEach((w) => console.log('  ' + w));
  }
  if (consoleErrors.length) {
    console.log('控制台错误:');
    consoleErrors.slice(0, 20).forEach((e) => console.log('  ' + e));
  }
  if (failures.length) {
    console.log('\n失败项 (' + failures.length + '):');
    failures.forEach((f) => console.log('  - ' + f));
  } else {
    console.log('\n全部通过：' + checks + ' 个浏览器检查点，控制台 0 错误。');
  }
  try { await cdp.send('Target.closeTarget', { targetId: target.targetId }); } catch (e) {}
}

let exitCode = 0;
try {
  await main();
  const failed = failures.length > 0;
  if (failed) {
    console.log('\nBROWSER CHECK FAILED');
    exitCode = 1;
  } else {
    console.log('BROWSER CHECK PASSED');
  }
} catch (e) {
  console.error('FATAL:', e && e.stack || e);
  exitCode = 1;
} finally {
  try { cdp && cdp.ws && cdp.ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
  process.exit(exitCode);
}
