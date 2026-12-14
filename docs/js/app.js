/* ==========================================================================
   工期指挥官 CPM Commander — 前端应用（离线、零依赖）
   依赖 js/engine.js 暴露的 window.CPMEngine
   ========================================================================== */
(function () {
  'use strict';

  var E = window.CPMEngine;
  if (!E) {
    console.error('CPMEngine 未加载：请确认 js/engine.js 在 js/app.js 之前引入。');
    return;
  }

  // -------------------------------------------------------------------------
  // 基础工具
  // -------------------------------------------------------------------------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round1(v) { return Math.round((Number(v) + Number.EPSILON) * 10) / 10; }
  function round2(v) { return Math.round((Number(v) + Number.EPSILON) * 100) / 100; }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function fmtTrim(v, d) {
    if (!isNum(v)) return '—';
    var digits = d === undefined || d === null ? 2 : d;
    var s = Number(v).toFixed(digits);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  }
  function fmtMoney(v) { return fmtTrim(v, 2); }
  function fmtSigned(v) {
    if (!isNum(v)) return '—';
    return (v > 0 ? '+' : '') + fmtTrim(v, 2);
  }
  function fmtRatio(v, d) { return isNum(v) ? v.toFixed(d === undefined ? 3 : d) : '—'; }
  function pctText(x, d) { return isNum(x) ? (x * 100).toFixed(d === undefined ? 1 : d) + '%' : '—'; }
  function truncate(s, n) {
    s = String(s === null || s === undefined ? '' : s);
    return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s;
  }
  function safeFileName(name) {
    var s = String(name || 'project').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
    return s || 'project';
  }

  var ICONS = {
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4"/><path d="M5 5h12l-2 4 2 4H5"/></svg>',
    route: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h5a3 3 0 0 1 3 3v6"/></svg>',
    sum: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14L12 12l7 7H5"/></svg>',
    coin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 8l3 4 3-4M12 12v5M9 14h6"/></svg>',
    coins: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>',
    chart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M2 20h20"/></svg>',
    delta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9 16H3z"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/></svg>'
  };

  var VIEWS = ['project', 'cpm', 'evm', 'pert', 'learn'];

  // -------------------------------------------------------------------------
  // 状态
  // -------------------------------------------------------------------------
  var state = {
    view: 'cpm',
    solo: false,
    sampleKey: 'residential_tower',
    project: null,
    result: null,
    error: null,
    depTexts: {},
    selected: null,
    sort: { key: null, dir: 1 },
    delay: {},
    delayPresets: [],
    pertDeadline: null,
    pertAssumed: false,
    pertResult: null,
    pertError: null,
    evmPresetKey: 'evm_sample',
    evmData: null,
    evmResult: null,
    evmError: null,
    evmEditIndex: null,
    evmDirty: false,
    quizAnswers: {},
    flipped: {}
  };

  var SAMPLE_CARDS = [
    {
      key: 'residential_tower', code: 'CASE 01 · 住宅主体', title: '6 层住宅楼主体结构',
      desc: '16 项活动、46 天工期、纯 FS 搭接。经典正推逆推、总时差与关键线路入门局。',
      tags: ['16 活动', '46 天', 'FS']
    },
    {
      key: 'interior_fitout', code: 'CASE 02 · 精装修', title: '精装修工程 · SS 搭接',
      desc: '8 项活动、22 天工期。水电预埋与吊顶龙骨 SS+3 搭接，看搭接关系如何改变关键线路。',
      tags: ['8 活动', '22 天', 'SS+3']
    },
    {
      key: 'school_library_pert', code: 'CASE 03 · PERT 风险', title: '实训楼 · 三点估计',
      desc: '7 项活动全部带 O / M / P 三时估计。期望工期约 32.17 天，σ ≈ 2.91 天。',
      tags: ['7 活动', 'PERT', 'σ 2.91']
    },
    {
      key: 'evm_sample', code: 'CASE 04 · EVM 挣值', title: '挣值样例 · 1200 万',
      desc: '10 期 PV / EV / AC 累计台账，BAC 1200 万元。CPI、SPI、EAC、TCPI 一屏看全。',
      tags: ['10 期', 'EVM', 'BAC 1200 万']
    }
  ];

  var EVM_PRESETS = [
    {
      key: 'evm_sample', title: '住宅楼主体 · 内置样例', sub: '10 期 · BAC 1200 万 · 原始数据'
    },
    {
      key: 'evm_fitout', title: '精装修 · 成本小赚但略慢', sub: '7 期 · BAC 480 万 · 教学虚构',
      data: {
        name: '精装修工程（挣值教学虚构）', currency: '万元', bac: 480,
        periods: [
          { label: '第1月', pv: 30, ev: 32, ac: 28 },
          { label: '第2月', pv: 75, ev: 82, ac: 70 },
          { label: '第3月', pv: 135, ev: 148, ac: 126 },
          { label: '第4月', pv: 210, ev: 228, ac: 196 },
          { label: '第5月', pv: 300, ev: 318, ac: 280 },
          { label: '第6月', pv: 400, ev: 410, ac: 372 },
          { label: '第7月', pv: 480, ev: 470, ac: 400 }
        ]
      }
    },
    {
      key: 'evm_road', title: '市政道路 · 成本进度双超', sub: '8 期 · BAC 3600 万 · 教学虚构',
      data: {
        name: '市政道路工程（挣值教学虚构）', currency: '万元', bac: 3600,
        periods: [
          { label: '第1月', pv: 300, ev: 280, ac: 320 },
          { label: '第2月', pv: 700, ev: 620, ac: 760 },
          { label: '第3月', pv: 1200, ev: 1000, ac: 1300 },
          { label: '第4月', pv: 1800, ev: 1500, ac: 2000 },
          { label: '第5月', pv: 2400, ev: 1950, ac: 2550 },
          { label: '第6月', pv: 2950, ev: 2350, ac: 3050 },
          { label: '第7月', pv: 3400, ev: 2700, ac: 3500 },
          { label: '第8月', pv: 3600, ev: 2900, ac: 3800 }
        ]
      }
    }
  ];

  // -------------------------------------------------------------------------
  // 通用小组件
  // -------------------------------------------------------------------------
  function kpiCard(o) {
    var cls = 'kpi tone-' + (o.tone || 'cyan');
    var valueHtml = o.value === null || o.value === undefined ? '—' : o.value;
    return '<div class="' + cls + '">' +
      '<div class="kpi-top"><div class="kpi-label">' + esc(o.label || '') + '<small>' + esc(o.en || '') + '</small></div>' +
      '<span class="kpi-ico">' + (o.ico || '') + '</span></div>' +
      '<div class="kpi-value">' + valueHtml + (o.unit ? '<span class="kpi-unit">' + esc(o.unit) + '</span>' : '') + '</div>' +
      (o.note ? '<div class="kpi-note">' + o.note + '</div>' : '') +
      (o.bar !== undefined && o.bar !== null ? '<div class="kpi-bar"><div class="kpi-bar-fill" style="width:' + clamp(Number(o.bar) || 0, 0, 100).toFixed(1) + '%"></div></div>' : '') +
      (o.sub ? '<div class="kpi-subrow">' + o.sub + '</div>' : '') +
      '</div>';
  }
  function chip(tone, text) {
    return '<span class="status-chip ' + tone + '">' + esc(text) + '</span>';
  }
  function pill(kind, text) {
    return '<span class="pill ' + kind + '">' + esc(text) + '</span>';
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  var tipEl = null;
  function showTip(html, x, y) {
    if (!tipEl) tipEl = $('#tip');
    if (!tipEl) return;
    tipEl.innerHTML = html;
    tipEl.classList.add('show');
    tipEl.setAttribute('aria-hidden', 'false');
    positionTip(x, y);
  }
  function positionTip(x, y) {
    if (!tipEl) return;
    var w = tipEl.offsetWidth || 250;
    var h = tipEl.offsetHeight || 140;
    var px = x + 16;
    var py = y + 14;
    if (px + w > window.innerWidth - 8) px = x - w - 16;
    if (py + h > window.innerHeight - 8) py = y - h - 14;
    if (px < 8) px = 8;
    if (py < 8) py = 8;
    tipEl.style.left = px + 'px';
    tipEl.style.top = py + 'px';
  }
  function hideTip() {
    if (!tipEl) tipEl = $('#tip');
    if (tipEl) {
      tipEl.classList.remove('show');
      tipEl.setAttribute('aria-hidden', 'true');
    }
  }

  function downloadFile(filename, content, type) {
    var blob = new Blob([content], { type: type || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { a.remove(); } catch (e) {}
      URL.revokeObjectURL(url);
    }, 400);
  }

  // -------------------------------------------------------------------------
  // 项目数据工具
  // -------------------------------------------------------------------------
  function normalizeDep(d) {
    if (typeof d === 'string') {
      var parts = d.split(':');
      var type = (parts[1] || 'FS').trim().toUpperCase();
      var lag = parts.length > 2 && parts[2] !== '' ? Number(parts[2]) : 0;
      return { id: parts[0].trim(), type: type || 'FS', lag: isFinite(lag) ? lag : 0 };
    }
    return { id: d.id, type: String(d.type || 'FS').toUpperCase(), lag: d.lag === undefined || d.lag === null ? 0 : d.lag };
  }
  function normalizeProject(raw) {
    var p = clone(raw);
    if (!p.unit) p.unit = '天';
    p.activities = (Array.isArray(p.activities) ? p.activities : []).map(function (a) {
      var out = Object.assign({}, a);
      out.deps = Array.isArray(a.deps) ? a.deps.map(normalizeDep) : [];
      return out;
    });
    return p;
  }
  function depToString(deps) {
    return (deps || []).map(function (d) {
      var type = d.type || 'FS';
      var lag = d.lag === undefined || d.lag === null ? 0 : d.lag;
      return d.id + ':' + type + ':' + String(lag);
    }).join(',');
  }
  function parseDepString(str) {
    var s = String(str === null || str === undefined ? '' : str).replace(/，/g, ',').replace(/：/g, ':').trim();
    if (!s) return [];
    return s.split(',').map(function (tok) {
      var t = tok.trim();
      if (!t) throw new Error('依赖格式错误：存在空的依赖项');
      var parts = t.split(':').map(function (x) { return x.trim(); });
      var id = parts[0];
      if (!id) throw new Error('依赖格式错误："' + t + '" 缺少活动 id');
      if (parts.length > 3) throw new Error('依赖格式错误："' + t + '" 应写成 活动:类型:搭接天数');
      var type = (parts[1] || 'FS').toUpperCase();
      if (!type) type = 'FS';
      var lag = 0;
      if (parts.length === 3 && parts[2] !== '') {
        lag = Number(parts[2]);
        if (!isFinite(lag)) throw new Error('活动 ' + id + ' 的搭接天数必须是数字：' + parts[2]);
      }
      return { id: id, type: type, lag: lag };
    });
  }
  function syncDepTexts() {
    state.depTexts = {};
    (state.project.activities || []).forEach(function (a) { state.depTexts[a.id] = depToString(a.deps); });
  }
  function findActivity(id) {
    return (state.project.activities || []).find(function (a) { return a.id === id; }) || null;
  }
  function upsertDepText(id, text) { state.depTexts[id] = text; }

  // -------------------------------------------------------------------------
  // 项目加载 / 编辑 / 导入导出
  // -------------------------------------------------------------------------
  function recomputeProject() {
    try {
      state.result = E.analyzeProject(state.project);
      state.error = null;
    } catch (err) {
      state.result = null;
      state.error = err && err.message ? err.message : String(err);
    }
  }

  function setTransientProjectError(msg) {
    state.error = msg;
    state.result = null;
    updateProjectLive();
    renderCPM();
    renderPERT();
  }

  function setProjectInputs() {
    var n = $('#projectNameInput');
    var u = $('#projectUnitInput');
    if (n) n.value = state.project.name || '';
    if (u) u.value = state.project.unit || '天';
  }

  function updateProjectLive() {
    var live = $('#projectLiveInfo');
    var badge = $('#projectMetaBadge');
    var errEl = $('#projectError');
    if (!live) return;
    if (state.error) {
      live.innerHTML = '<span class="pill red">校验未通过</span><span>改对后自动恢复计算</span>';
      if (badge) { badge.textContent = 'ERROR'; badge.className = 'badge red'; }
      if (errEl) {
        errEl.hidden = false;
        errEl.innerHTML = '<strong>校验错误：</strong>' + esc(state.error);
      }
      return;
    }
    if (state.result) {
      var r = state.result;
      live.innerHTML = '<span>总工期</span><b>' + fmtTrim(r.project_duration) + ' ' + esc(r.unit) + '</b>' +
        '<span>·</span><span>关键活动</span><b>' + r.critical_activities.length + '</b>' +
        '<span>·</span><span>活动数</span><b>' + r.activities.length + '</b>';
      if (badge) { badge.textContent = 'LIVE · OK'; badge.className = 'badge lime'; }
      if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    }
  }

  function refreshAfterEdit() {
    recomputeProject();
    updateProjectLive();
    renderCPM();
    renderPERT();
  }

  function renderSampleCards() {
    var el = $('#sampleGrid');
    if (!el) return;
    el.innerHTML = SAMPLE_CARDS.map(function (c) {
      var isEvm = c.key === 'evm_sample';
      var active = !isEvm && state.sampleKey === c.key;
      var actions = '';
      if (isEvm) {
        actions = '<button class="btn sm primary" type="button" data-action="load-sample" data-key="' + c.key + '">进入 EVM</button>';
      } else {
        actions = '<button class="btn sm primary" type="button" data-action="load-sample" data-key="' + c.key + '">载入</button>';
        if (c.key === 'school_library_pert') {
          actions += '<button class="btn sm ghost" type="button" data-action="load-pert" data-key="' + c.key + '">看 PERT</button>';
        } else {
          actions += '<button class="btn sm ghost" type="button" data-action="view-sample" data-key="' + c.key + '">看 CPM</button>';
        }
      }
      return '<article class="sample-card' + (active ? ' active' : '') + (isEvm ? ' alt' : '') + '" data-sample-card="' + c.key + '">' +
        '<div class="case-code"><span>' + esc(c.code) + '</span><span class="case-dot"></span></div>' +
        '<div class="sample-title">' + esc(c.title) + '</div>' +
        '<div class="sample-desc">' + esc(c.desc) + '</div>' +
        '<div class="sample-tags">' + c.tags.map(function (t) { return '<span class="sample-tag">' + esc(t) + '</span>'; }).join('') + '</div>' +
        '<div class="sample-actions">' + actions + '</div>' +
        '</article>';
    }).join('');
  }

  function renderProjectTable() {
    var body = $('#activityTbody');
    if (!body) return;
    var acts = state.project.activities || [];
    if (!acts.length) {
      body.innerHTML = '<tr><td colspan="6" style="padding:20px;text-align:center;color:var(--muted)">还没有活动，点右上角「+ 新增活动」开始搭网络。</td></tr>';
      updateProjectLive();
      return;
    }
    body.innerHTML = acts.map(function (a, i) {
      var id = a.id;
      var depText = state.depTexts[id] !== undefined ? state.depTexts[id] : depToString(a.deps);
      return '<tr data-id="' + esc(id) + '">' +
        '<td class="idx">' + String(i + 1).padStart(2, '0') + '</td>' +
        '<td><input class="cell-input cell-id-input" data-field="id" value="' + esc(id) + '" spellcheck="false" autocomplete="off" aria-label="活动 ' + esc(id) + ' 的 ID"></td>' +
        '<td><input class="cell-input cell-name-input" data-field="name" value="' + esc(a.name) + '" autocomplete="off" aria-label="活动 ' + esc(id) + ' 的名称"></td>' +
        '<td><input class="cell-input cell-dur-input" data-field="duration" type="number" min="0" step="any" inputmode="decimal" value="' + esc(String(a.duration)) + '" aria-label="活动 ' + esc(id) + ' 的工期"></td>' +
        '<td><input class="cell-input cell-deps-input" data-field="deps" value="' + esc(depText) + '" placeholder="例如 A:FS:0,B:SS:3" spellcheck="false" autocomplete="off" aria-label="活动 ' + esc(id) + ' 的紧前依赖"></td>' +
        '<td><button class="del-btn" type="button" data-action="del-activity" data-id="' + esc(id) + '" title="删除活动 ' + esc(id) + '" aria-label="删除活动 ' + esc(id) + '">×</button></td>' +
        '</tr>';
    }).join('');
    updateProjectLive();
  }

  function loadProjectSample(key, opts) {
    opts = opts || {};
    var raw = E.SAMPLES[key];
    if (!raw) { toast('未找到样例：' + key); return; }
    state.sampleKey = key;
    state.project = normalizeProject(clone(raw));
    syncDepTexts();
    state.selected = null;
    state.sort = { key: null, dir: 1 };
    state.delay = {};
    state.pertDeadline = null;
    state.pertAssumed = false;
    state.pertResult = null;
    state.pertError = null;
    recomputeProject();
    setProjectInputs();
    renderProjectTable();
    renderSampleCards();
    updateProjectLive();
    renderCPM();
    renderPERT();
    if (!opts.silent) toast('已载入「' + (state.project.name || key) + '」');
  }

  function renameActivity(oldId, newId) {
    var act = findActivity(oldId);
    if (!act) return;
    act.id = newId;
    state.project.activities.forEach(function (a) {
      (a.deps || []).forEach(function (d) { if (d.id === oldId) d.id = newId; });
    });
    if (oldId in state.depTexts) {
      state.depTexts[newId] = state.depTexts[oldId];
      delete state.depTexts[oldId];
    }
    syncDepTexts();
    if (state.delay[oldId] !== undefined) {
      state.delay[newId] = state.delay[oldId];
      delete state.delay[oldId];
    }
    if (state.selected === oldId) state.selected = newId;
    renderProjectTable();
    refreshAfterEdit();
    toast('活动 ID 已改为 ' + newId + '，相关依赖已同步迁移');
  }

  function deleteActivity(id) {
    state.project.activities = state.project.activities.filter(function (a) { return a.id !== id; });
    state.project.activities.forEach(function (a) {
      a.deps = (a.deps || []).filter(function (d) { return d.id !== id; });
    });
    delete state.depTexts[id];
    delete state.delay[id];
    if (state.selected === id) state.selected = null;
    syncDepTexts();
    renderProjectTable();
    refreshAfterEdit();
    toast('已删除活动 ' + id + '，并移除了其他活动对它的依赖');
  }

  function nextActivityId() {
    var used = {};
    state.project.activities.forEach(function (a) { used[a.id] = true; });
    var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (var i = 0; i < letters.length; i++) {
      if (!used[letters[i]]) return letters[i];
    }
    var n = 1;
    while (used['A' + n]) n++;
    return 'A' + n;
  }

  function addActivity() {
    var id = nextActivityId();
    state.project.activities.push({ id: id, name: '新活动', duration: 1, deps: [] });
    state.depTexts[id] = '';
    renderProjectTable();
    refreshAfterEdit();
    var row = $$('#activityTbody tr').find(function (tr) { return tr.getAttribute('data-id') === id; });
    if (row) {
      var inp = row.querySelector('[data-field="name"]');
      if (inp) { inp.focus(); inp.select(); }
    }
    toast('新增活动 ' + id + '（默认工期 1 天），改完名称和依赖自动重算');
  }

  function onActivityInput(e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('cell-input')) return;
    var tr = t.closest('tr');
    if (!tr) return;
    var id = tr.getAttribute('data-id');
    var field = t.getAttribute('data-field');
    var act = findActivity(id);
    if (!act) return;
    if (field === 'name') {
      act.name = t.value;
      refreshAfterEdit();
      return;
    }
    if (field === 'duration') {
      var raw = t.value.trim();
      if (raw === '' || !isFinite(Number(raw))) {
        setTransientProjectError('活动 ' + id + ' 的工期必须是非负数字');
        return;
      }
      act.duration = Number(raw);
      refreshAfterEdit();
      return;
    }
    if (field === 'deps') {
      upsertDepText(id, t.value);
      try {
        act.deps = parseDepString(t.value);
      } catch (err) {
        setTransientProjectError(err.message);
        return;
      }
      refreshAfterEdit();
    }
  }

  function onActivityChange(e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('cell-input')) return;
    var tr = t.closest('tr');
    if (!tr) return;
    var oldId = tr.getAttribute('data-id');
    var field = t.getAttribute('data-field');
    var act = findActivity(oldId);
    if (!act) return;
    if (field === 'id') {
      var newId = t.value.trim();
      if (newId === '') { toast('活动 ID 不能为空'); t.value = oldId; return; }
      if (newId !== oldId && findActivity(newId)) { toast('活动 ID「' + newId + '」已存在，换一个吧'); t.value = oldId; return; }
      if (newId !== oldId) renameActivity(oldId, newId);
      else t.value = oldId;
      return;
    }
    if (field === 'deps') {
      try {
        var deps = parseDepString(t.value);
        act.deps = deps;
        t.value = depToString(deps);
        upsertDepText(oldId, t.value);
        refreshAfterEdit();
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    if (field === 'duration') {
      var num = Number(t.value);
      if (t.value.trim() !== '' && isFinite(num)) {
        act.duration = num;
        t.value = String(num);
        refreshAfterEdit();
      }
      return;
    }
    if (field === 'name') {
      refreshAfterEdit();
    }
  }

  function applyProjectImport() {
    var errEl = $('#importError');
    function fail(msg) { errEl.hidden = false; errEl.innerHTML = '<strong>导入失败：</strong>' + esc(msg); }
    errEl.hidden = true;
    var text = $('#importText').value.trim();
    if (!text) { fail('请先粘贴项目 JSON，或点击「选择 .json 文件」读入文件。'); return; }
    var raw;
    try { raw = JSON.parse(text); }
    catch (err) { fail('JSON 解析失败：' + err.message); return; }
    if (!isObj(raw)) { fail('项目 JSON 顶层必须是一个对象。'); return; }
    if (!Array.isArray(raw.activities)) { fail('项目 JSON 缺少 activities 数组。'); return; }
    var proj;
    try {
      proj = normalizeProject(raw);
      E.analyzeProject(proj);
    } catch (err) {
      fail(err && err.message ? err.message : String(err));
      return;
    }
    state.project = proj;
    state.sampleKey = null;
    syncDepTexts();
    state.selected = null;
    state.sort = { key: null, dir: 1 };
    state.delay = {};
    state.pertDeadline = null;
    state.pertAssumed = false;
    state.pertResult = null;
    state.pertError = null;
    recomputeProject();
    setProjectInputs();
    renderProjectTable();
    renderSampleCards();
    updateProjectLive();
    renderCPM();
    renderPERT();
    var panel = $('#importPanel');
    if (panel) panel.open = false;
    toast('项目 JSON 导入成功，已按新网络实时重算');
  }

  function exportProjectJson() {
    if (!state.project || state.error) { toast('当前项目校验未通过，先修正错误再导出 JSON'); return; }
    var content = JSON.stringify(state.project, null, 2);
    downloadFile(safeFileName(state.project.name || 'project') + '.json', content + '\n', 'application/json;charset=utf-8');
    toast('项目 JSON 已导出到下载目录');
  }

  // -------------------------------------------------------------------------
  // CPM 面板
  // -------------------------------------------------------------------------
  function renderCPM() {
    var errEl = $('#cpmError');
    var body = $('#cpmBody');
    if (!errEl || !body) return;
    if (state.error || !state.result) {
      errEl.hidden = false;
      errEl.innerHTML = '<strong>项目校验未通过：</strong>' + esc(state.error || '未知错误') + '。请到「项目」面板修正后再看 CPM 结果。';
      body.hidden = true;
      hideTip();
      return;
    }
    errEl.hidden = true;
    errEl.textContent = '';
    body.hidden = false;
    var res = state.result;
    if (state.selected && !res.activities.some(function (a) { return a.id === state.selected; })) state.selected = null;
    renderCpmKpis(res);
    renderChain(res);
    renderGantt(res);
    renderDetailTable(res);
    state.delayPresets = buildDelayPresets(res);
    renderDelayMonster(res);
  }

  function renderCpmKpis(res) {
    var el = $('#cpmKpis');
    if (!el) return;
    var critRows = res.activities.filter(function (a) { return a.critical; });
    var critDur = critRows.reduce(function (s, a) { return s + a.duration; }, 0);
    var cp = res.critical_path || [];
    var ratio = res.activities.length ? res.critical_activities.length / res.activities.length : 0;
    el.innerHTML =
      kpiCard({
        tone: 'cyan', label: '总工期', en: 'PROJECT DURATION', value: fmtTrim(res.project_duration), unit: res.unit,
        note: '正推 / 逆推得到的完工时间', ico: ICONS.clock
      }) +
      kpiCard({
        tone: 'lime', label: '关键活动', en: 'CRITICAL ACTIVITIES', value: String(res.critical_activities.length), unit: '个',
        note: '共 ' + res.activities.length + ' 项活动 · 占比 ' + pctText(ratio, 0),
        bar: ratio * 100, ico: ICONS.flag
      }) +
      kpiCard({
        tone: 'orange', label: '关键线路节点', en: 'CRITICAL PATH', value: String(cp.length), unit: '节',
        note: cp.length ? esc(cp[0] + ' → … → ' + cp[cp.length - 1]) : '—', ico: ICONS.route
      }) +
      kpiCard({
        tone: 'yellow', label: '关键线路总工期', en: 'PATH DURATION', value: fmtTrim(critDur), unit: res.unit,
        note: '关键活动工期串联求和 · 与总工期一致', bar: 100, ico: ICONS.sum
      });
  }

  function renderChain(res) {
    var el = $('#cpmChainCard');
    if (!el) return;
    var cp = res.critical_path || [];
    var near = res.near_critical || [];
    var rows = res.activities;
    var byId = {};
    rows.forEach(function (a) { byId[a.id] = a; });
    var nodes = cp.map(function (id) {
      var a = byId[id];
      var selected = state.selected === id;
      return '<button type="button" class="chain-node' + (selected ? ' is-selected' : '') + '" data-select-id="' + esc(id) + '" title="' + esc((a ? a.name : '') + ' · 工期 ' + (a ? fmtTrim(a.duration) : '') + ' 天') + '">' +
        esc(id) + (a ? '<small>' + esc(fmtTrim(a.duration)) + '</small>' : '') + '</button>';
    }).join('<span class="chain-arrow">→</span>');
    var nearHtml = near.length
      ? '<div class="near-row"><span class="near-label">临界活动 0 &lt; TF ≤ 2：</span>' + near.map(function (id) {
        var a = byId[id];
        return '<button type="button" class="near-chip' + (state.selected === id ? ' is-selected' : '') + '" data-select-id="' + esc(id) + '" title="' + esc(a ? a.name : '') + '">' +
          esc(id) + ' · TF ' + esc(a ? fmtTrim(a.total_float) : '?') + '</button>';
      }).join('') + '</div>'
      : '<div class="near-row"><span class="near-label">没有次关键活动（没有 0 &lt; TF ≤ 2 的活动）。</span></div>';
    el.innerHTML =
      '<div class="card-head">' +
      '<div><h3>关键线路 <span class="en">CRITICAL PATH</span></h3><p class="card-sub">TF≈0 的关键活动首尾相连。点击任意节点，甘特图、明细表同步高亮。</p></div>' +
      '<div class="chain-meta"><span class="badge lime">T = ' + esc(fmtTrim(res.project_duration)) + ' ' + esc(res.unit) + '</span><span class="badge">' + cp.length + ' 节点</span></div>' +
      '</div>' +
      '<div class="chain">' + (nodes || '<span class="muted">没有关键线路数据</span>') + '</div>' +
      nearHtml;
  }

  function buildTicks(T, unit) {
    if (!(T > 0)) return [{ v: 0, end: false }];
    var candidates = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
    var step = candidates[candidates.length - 1];
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i] >= T || candidates[i] * unit >= 36) { step = candidates[i]; break; }
    }
    var ticks = [];
    for (var v = 0; v <= T + 1e-9; v += step) ticks.push({ v: v, end: false });
    var last = ticks[ticks.length - 1];
    if (last && T - last.v > step * 0.55 && T - last.v > 1e-9) ticks.push({ v: T, end: true });
    return ticks;
  }

  function renderGantt(res) {
    var wrap = $('#ganttWrap');
    if (!wrap) return;
    var acts = res.activities || [];
    var T = res.project_duration;
    if (!acts.length) {
      wrap.innerHTML = '<div style="padding:24px;color:var(--muted)">还没有活动，先去「项目」面板添加活动。</div>';
      renderGanttSelection(res);
      return;
    }
    var labelW = 252;
    var rightPad = 62;
    var headerH = 38;
    var rowH = 30;
    var bottomPad = 6;
    var plotW = Math.max(880, Math.ceil(T * 11));
    var totalW = labelW + plotW + rightPad;
    var H = headerH + acts.length * rowH + bottomPad;
    var unit = T > 0 ? plotW / T : 0;
    function x(v) { return labelW + clamp(v, 0, T) * unit; }
    var ticks = buildTicks(T, unit);
    var s = '<svg class="gantt-svg" width="' + totalW + '" height="' + H + '" viewBox="0 0 ' + totalW + ' ' + H + '" role="img" aria-label="项目双时标甘特图">';
    s += '<defs>' +
      '<linearGradient id="gCrit" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9dff2e"/><stop offset="1" stop-color="#e6ff7a"/></linearGradient>' +
      '<linearGradient id="gNorm" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0e9fc4"/><stop offset="1" stop-color="#36f3ff"/></linearGradient>' +
      '</defs>';
    ticks.forEach(function (tick) {
      var px = x(tick.v).toFixed(1);
      s += '<line class="g-grid" x1="' + px + '" y1="' + (headerH - 8) + '" x2="' + px + '" y2="' + (H - bottomPad) + '"/>';
      var anchor = tick.v === 0 && !tick.end ? 'start' : (tick.end ? 'end' : 'middle');
      s += '<text class="g-tick" x="' + px + '" y="20" text-anchor="' + anchor + '">' + esc(fmtTrim(tick.v, 1)) + '</text>';
    });
    s += '<text class="g-tick" x="' + (labelW + plotW) + '" y="20" text-anchor="end" opacity="0">.</text>';
    s += '<line class="g-head-line" x1="' + labelW + '" y1="0" x2="' + labelW + '" y2="' + H + '"/>';
    s += '<line class="g-head-line" x1="0" y1="' + headerH + '" x2="' + totalW + '" y2="' + headerH + '"/>';
    acts.forEach(function (a, idx) {
      var top = headerH + idx * rowH;
      var cls = (a.critical ? 'is-critical ' : '') + (state.selected === a.id ? 'is-selected' : '');
      s += '<g class="gantt-row ' + cls.trim() + '" data-row-id="' + esc(a.id) + '">';
      s += '<rect class="row-bg" x="0" y="' + top + '" width="' + totalW + '" height="' + rowH + '"/>';
      s += '<text class="g-label-id" x="14" y="' + (top + 19) + '">' + esc(a.id) + '</text>';
      s += '<text class="g-label-name" x="46" y="' + (top + 19) + '">' + esc(truncate(a.name, 11)) + '</text>';
      var tfCls = a.total_float <= 1e-6 ? 'tf-zero' : (a.total_float <= 2 + 1e-6 ? 'tf-near' : 'tf-some');
      s += '<text class="g-tf ' + tfCls + '" x="' + (labelW - 10) + '" y="' + (top + 19) + '" text-anchor="end">TF ' + esc(fmtTrim(a.total_float)) + '</text>';
      // 最迟窗口 LS → LF（虚线）
      var fx = x(a.ls).toFixed(1);
      var fw = Math.max(1.5, (a.lf - a.ls) * unit).toFixed(1);
      s += '<rect class="g-bar-float" data-id="' + esc(a.id) + '" x="' + fx + '" y="' + (top + 17) + '" width="' + fw + '" height="5" rx="1.5"/>';
      // 最早窗口 ES → EF（实心）
      var sx = x(a.es).toFixed(1);
      var sw = Math.max(1.5, (a.ef - a.es) * unit).toFixed(1);
      s += '<rect class="g-bar-solid ' + (a.critical ? 'critical' : 'normal') + '" data-id="' + esc(a.id) + '" x="' + sx + '" y="' + (top + 5) + '" width="' + sw + '" height="9" rx="2"/>';
      s += '</g>';
    });
    s += '</svg>';
    wrap.innerHTML = s;
    renderGanttSelection(res);
  }

  function renderGanttSelection(res) {
    var el = $('#ganttSelection');
    if (!el) return;
    var selected = state.selected ? res.activities.find(function (a) { return a.id === state.selected; }) : null;
    if (!selected) {
      el.innerHTML = '<span>提示：点击甘特条、关键线路节点或明细表行锁定活动，看 ES、EF、LS、LF、TF、FF 怎么对上。</span>';
      return;
    }
    var a = selected;
    var near = a.total_float > 1e-6 && a.total_float <= 2 + 1e-6;
    el.innerHTML = '<span><b>' + esc(a.id) + '</b> ' + esc(a.name) + ' · 工期 ' + esc(fmtTrim(a.duration)) + ' ' + esc(res.unit) +
      ' · ES ' + esc(fmtTrim(a.es)) + ' → EF ' + esc(fmtTrim(a.ef)) +
      ' · LS ' + esc(fmtTrim(a.ls)) + ' → LF ' + esc(fmtTrim(a.lf)) +
      ' · TF ' + esc(fmtTrim(a.total_float)) + ' · FF ' + esc(fmtTrim(a.free_float)) + '</span>' +
      '<span class="row-gap">' + pill(a.critical ? 'lime' : (near ? 'yellow' : 'ghost'), a.critical ? '关键活动' : (near ? '临界活动' : '非关键')) +
      '<button type="button" class="foot-clear" data-select-id="">清除选中</button></span>';
  }

  function renderDetailTable(res) {
    var headEl = $('#detailHead');
    var bodyEl = $('#detailBody');
    if (!headEl || !bodyEl) return;
    var cols = [
      { label: '活动', sortKey: 'id' },
      { label: '工期', sortKey: 'duration', num: true },
      { label: 'ES', sortKey: 'es', num: true },
      { label: 'EF', sortKey: 'ef', num: true },
      { label: 'LS', sortKey: 'ls', num: true },
      { label: 'LF', sortKey: 'lf', num: true },
      { label: 'TF', sortKey: 'total_float', num: true },
      { label: 'FF', sortKey: 'free_float', num: true },
      { label: '状态', sortKey: 'critical' },
      { label: '紧前依赖', sortKey: null }
    ];
    headEl.innerHTML = '<tr>' + cols.map(function (c) {
      if (!c.sortKey) return '<th' + (c.num ? ' class="num"' : '') + '>' + c.label + '</th>';
      var active = state.sort.key === c.sortKey;
      var arrow = active ? (state.sort.dir === 1 ? '▲' : '▼') : '↕';
      return '<th class="sortable' + (c.num ? ' num' : '') + '"><button class="sort-btn" type="button" data-sort-key="' + c.sortKey + '" aria-label="按' + c.label + '排序">' +
        c.label + '<span class="sort-arrow">' + arrow + '</span></button></th>';
    }).join('') + '</tr>';

    var rows = (res.activities || []).slice();
    if (state.sort.key) {
      var key = state.sort.key;
      var dir = state.sort.dir;
      rows = rows.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
        var xv, yv;
        if (key === 'id') { xv = x.a.id; yv = y.a.id; }
        else if (key === 'critical') { xv = x.a.critical ? 1 : 0; yv = y.a.critical ? 1 : 0; }
        else { xv = x.a[key]; yv = y.a[key]; }
        if (xv < yv) return -1 * dir;
        if (xv > yv) return 1 * dir;
        return x.i - y.i;
      }).map(function (o) { return o.a; });
    }
    if (!rows.length) {
      bodyEl.innerHTML = '<tr><td colspan="10" style="padding:18px;text-align:center;color:var(--muted)">暂无活动</td></tr>';
      return;
    }
    bodyEl.innerHTML = rows.map(function (a) {
      var near = a.total_float > 1e-6 && a.total_float <= 2 + 1e-6;
      var cls = [];
      if (a.critical) cls.push('is-critical');
      if (near) cls.push('is-near');
      if (state.selected === a.id) cls.push('is-selected');
      var tfCls = a.total_float <= 1e-6 ? 'tf-zero' : (near ? 'tf-near' : 'tf-hot');
      var depsHtml = (a.deps && a.deps.length) ? a.deps.map(function (d) {
        var extra = (d.type !== 'FS' || Math.abs(Number(d.lag) || 0) > 1e-9) ? '<i>' + esc(d.type) + (Number(d.lag) ? '+' + esc(fmtTrim(Number(d.lag))) : '') + '</i>' : '';
        return '<span class="dep-chip">' + esc(d.id) + extra + '</span>';
      }).join('') : '<span class="muted">—</span>';
      return '<tr class="' + cls.join(' ') + '" data-select-id="' + esc(a.id) + '" tabindex="0" aria-label="活动 ' + esc(a.id) + ' ' + esc(a.name) + '">' +
        '<td><div class="act-cell"><span class="act-id">' + esc(a.id) + '</span><span class="act-name">' + esc(a.name) + '</span></div></td>' +
        '<td class="num">' + esc(fmtTrim(a.duration)) + '</td>' +
        '<td class="num">' + esc(fmtTrim(a.es)) + '</td>' +
        '<td class="num">' + esc(fmtTrim(a.ef)) + '</td>' +
        '<td class="num">' + esc(fmtTrim(a.ls)) + '</td>' +
        '<td class="num">' + esc(fmtTrim(a.lf)) + '</td>' +
        '<td class="num"><span class="' + tfCls + '">' + esc(fmtTrim(a.total_float)) + '</span></td>' +
        '<td class="num">' + esc(fmtTrim(a.free_float)) + '</td>' +
        '<td>' + pill(a.critical ? 'lime' : (near ? 'yellow' : 'ghost'), a.critical ? '关键' : (near ? '临界' : '非关键')) + '</td>' +
        '<td>' + depsHtml + '</td>' +
        '</tr>';
    }).join('');
  }

  function selectActivity(id) {
    if (!state.result) return;
    if (!id) state.selected = null;
    else if (state.selected === id) state.selected = null;
    else state.selected = id;
    if (state.selected && !state.result.activities.some(function (a) { return a.id === state.selected; })) state.selected = null;
    var gs = $('#ganttScroll');
    var sl = gs ? gs.scrollLeft : 0;
    var body = $('#detailBody');
    var dscroll = body ? body.closest('.table-scroll') : null;
    var st = dscroll ? dscroll.scrollTop : 0;
    renderChain(state.result);
    renderGantt(state.result);
    renderDetailTable(state.result);
    if (gs) gs.scrollLeft = sl;
    if (dscroll) dscroll.scrollTop = st;
    hideTip();
  }

  function toggleSort(key) {
    if (state.sort.key === key) state.sort.dir = state.sort.dir === 1 ? -1 : 1;
    else { state.sort.key = key; state.sort.dir = 1; }
    if (!state.result) return;
    var body = $('#detailBody');
    var dscroll = body ? body.closest('.table-scroll') : null;
    var st = dscroll ? dscroll.scrollTop : 0;
    renderDetailTable(state.result);
    if (dscroll) dscroll.scrollTop = st;
  }

  function ganttTipFromEvent(e) {
    var target = e.target && e.target.closest ? e.target.closest('#ganttWrap [data-id], #ganttWrap .gantt-row') : null;
    if (!target) { hideTip(); return; }
    var id = target.getAttribute('data-id') || target.getAttribute('data-row-id');
    if (!id || !state.result) { hideTip(); return; }
    var a = state.result.activities.find(function (r) { return r.id === id; });
    if (!a) { hideTip(); return; }
    var near = a.total_float > 1e-6 && a.total_float <= 2 + 1e-6;
    var unit = state.result.unit;
    var stateText = a.critical ? '关键活动 · 拖 1 天，总工期就 +1 天' : (near ? '临界活动 · 时差快用完了，再拖就要上关键线路' : '非关键 · 有时差 ' + fmtTrim(a.total_float) + ' 天，可以先吃时差');
    showTip(
      '<b>' + esc(a.id) + '</b> · ' + esc(a.name) +
      '<div class="tip-grid">' +
      '<span>工期</span><span>' + esc(fmtTrim(a.duration)) + ' ' + esc(unit) + '</span>' +
      '<span>ES → EF</span><span>' + esc(fmtTrim(a.es)) + ' → ' + esc(fmtTrim(a.ef)) + '</span>' +
      '<span>LS → LF</span><span>' + esc(fmtTrim(a.ls)) + ' → ' + esc(fmtTrim(a.lf)) + '</span>' +
      '<span>总时差 TF</span><span>' + esc(fmtTrim(a.total_float)) + '</span>' +
      '<span>自由时差 FF</span><span>' + esc(fmtTrim(a.free_float)) + '</span>' +
      '</div>' +
      '<div class="tip-state">' + esc(stateText) + '</div>',
      e.clientX, e.clientY
    );
  }

  // ---------------------------- 延误怪兽 ------------------------------------
  function buildDelayPresets(res) {
    var ids = {};
    res.activities.forEach(function (a) { ids[a.id] = true; });
    if (ids.B && ids.E && ids.L) {
      return [
        { label: 'B +3 · 关键加压', changes: { B: 3 } },
        { label: 'E +1 · 时差吸收（E 变关键）', changes: { E: 1 } },
        { label: 'L +4 · 线路切换', changes: { L: 4 } }
      ];
    }
    var presets = [];
    var critical = res.activities.find(function (a) { return a.critical; });
    if (critical) presets.push({ label: critical.id + ' +2 · 关键加压', changes: (function () { var o = {}; o[critical.id] = 2; return o; })() });
    var near = res.activities.find(function (a) { return a.total_float > 1e-6 && a.total_float <= 2 + 1e-6; });
    if (near) {
      var n = Math.max(1, Math.floor(near.total_float));
      presets.push({ label: near.id + ' +' + n + ' · 吃满时差', changes: (function () { var o = {}; o[near.id] = n; return o; })() });
    }
    var slack = res.activities.find(function (a) { return a.total_float > 2 + 1e-6; });
    if (slack) {
      var m = Math.min(10, Math.ceil(slack.total_float) + 1);
      presets.push({ label: slack.id + ' +' + m + ' · 顶爆时差', changes: (function () { var o = {}; o[slack.id] = m; return o; })() });
    }
    return presets;
  }

  function getDelay(id) {
    var v = Number(state.delay[id] || 0);
    return isFinite(v) ? clamp(Math.round(v), 0, 10) : 0;
  }

  function activeDelayChanges() {
    var changes = [];
    state.project.activities.forEach(function (a) {
      var d = getDelay(a.id);
      if (d > 0) changes.push({ id: a.id, add_duration: d });
    });
    return changes;
  }

  function delayEquals(a, b) {
    var ids = {};
    Object.keys(a || {}).forEach(function (k) { ids[k] = true; });
    Object.keys(b || {}).forEach(function (k) { ids[k] = true; });
    var keys = Object.keys(ids);
    for (var i = 0; i < keys.length; i++) {
      var va = Number((a || {})[keys[i]] || 0);
      var vb = Number((b || {})[keys[i]] || 0);
      if (Math.abs(va - vb) > 1e-9) return false;
    }
    return true;
  }

  function renderDelayPresets() {
    var el = $('#delayPresets');
    if (!el) return;
    el.innerHTML = (state.delayPresets || []).map(function (p, i) {
      var active = delayEquals(state.delay, p.changes);
      return '<button type="button" class="preset-btn' + (active ? ' active' : '') + '" data-delay-preset="' + i + '">' + esc(p.label) + '</button>';
    }).join('') || '<span class="mono-tag">这个网络里没有可用的预设，直接拖下面的滑块吧。</span>';
  }

  function renderDelayControls(res) {
    var el = $('#delayControls');
    if (!el) return;
    el.innerHTML = (res.activities || []).map(function (a) {
      var val = getDelay(a.id);
      return '<div class="delay-row' + (val > 0 ? ' has-delay' : '') + '" data-delay-id="' + esc(a.id) + '">' +
        '<span class="delay-id">' + esc(a.id) + '</span>' +
        '<span class="delay-name" title="' + esc(a.name) + '">' + esc(a.name) + '</span>' +
        '<button class="step-btn" type="button" data-delay-step="-1" aria-label="' + esc(a.id) + ' 减少 1 天"' + (val <= 0 ? ' disabled' : '') + '>−</button>' +
        '<input class="delay-range" type="range" min="0" max="10" step="1" value="' + val + '" data-delay-id="' + esc(a.id) + '" aria-label="活动 ' + esc(a.id) + ' 延误天数"' + (val > 0 ? '' : '') + '>' +
        '<button class="step-btn" type="button" data-delay-step="1" aria-label="' + esc(a.id) + ' 增加 1 天"' + (val >= 10 ? ' disabled' : '') + '>+</button>' +
        '<span class="delay-val" data-delay-val="' + esc(a.id) + '">+' + val + '</span>' +
        '</div>';
    }).join('');
  }

  function updateDelayRows() {
    $$('#delayControls .delay-row').forEach(function (row) {
      var id = row.getAttribute('data-delay-id');
      var val = getDelay(id);
      row.classList.toggle('has-delay', val > 0);
      var slider = row.querySelector('.delay-range');
      if (slider) slider.value = String(val);
      var valEl = row.querySelector('.delay-val');
      if (valEl) valEl.textContent = '+' + val;
      var minus = row.querySelector('[data-delay-step="-1"]');
      var plus = row.querySelector('[data-delay-step="1"]');
      if (minus) minus.disabled = val <= 0;
      if (plus) plus.disabled = val >= 10;
    });
  }

  function renderDelayOutputs() {
    var el = $('#delayResults');
    if (!el) return;
    var changes = activeDelayChanges();
    $$('#delayPresets .preset-btn').forEach(function (btn, i) {
      var p = (state.delayPresets || [])[i];
      btn.classList.toggle('active', !!p && delayEquals(state.delay, p.changes));
    });
    if (!changes.length) {
      el.innerHTML = '<div class="delay-empty">当前没有延误。拖一下任意活动的滑块（0~10 天），或点上面的预设按钮，看看 <b>+3</b> 天会发生什么。</div>';
      return;
    }
    var sim;
    try {
      sim = E.simulateDelay(state.project, changes);
    } catch (err) {
      el.innerHTML = '<div class="alert error">' + esc(err && err.message ? err.message : String(err)) + '</div>';
      return;
    }
    var totalDelay = changes.reduce(function (s, c) { return s + c.add_duration; }, 0);
    var deltaHot = sim.duration_delta > 1e-9;
    var calloutCls = deltaHot ? 'hot' : (sim.path_changed ? 'warn' : 'ok');
    var html = '<div class="delay-tiles">' +
      '<div class="dtile"><span>累计延误</span><b>+' + esc(fmtTrim(totalDelay)) + '</b></div>' +
      '<div class="dtile"><span>新总工期</span><b class="' + (deltaHot ? 'hot' : '') + '">' + esc(fmtTrim(sim.new_duration)) + '</b></div>' +
      '<div class="dtile"><span>工期变化 Δ</span><b class="' + (deltaHot ? 'hot' : 'cool') + '">' + (sim.duration_delta > 0 ? '+' : '') + esc(fmtTrim(sim.duration_delta)) + '</b></div>' +
      '<div class="dtile"><span>关键线路</span><b style="font-size:14px;line-height:1.7" class="' + (sim.path_changed ? 'hot' : '') + '">' + (sim.path_changed ? '切换' : '未变') + '</b></div>' +
      '</div>';
    html += '<div class="callout ' + calloutCls + '"><p>' + esc(sim.summary) + '</p>';
    if (sim.gained_critical.length || sim.lost_critical.length) {
      html += '<div class="callout-tags">' +
        sim.gained_critical.map(function (id) { return '<span class="pill orange">新增关键 ' + esc(id) + '</span>'; }).join('') +
        sim.lost_critical.map(function (id) { return '<span class="pill ghost">失去关键 ' + esc(id) + '</span>'; }).join('') +
        '</div>';
    }
    html += '</div>';
    html += '<div class="impact-title">逐活动影响 · ES / EF / TF</div>';
    if (!sim.impacts.length) {
      html += '<div class="impacts-empty">没有活动的 ES / EF / TF 或关键状态发生变化——这次延误被时差完全吸收了。</div>';
    } else {
      html += '<div class="impact-list"><div class="impact-row head"><span>活动</span><span>ES Δ</span><span>EF Δ</span><span>TF 前→后</span><span>状态</span></div>' +
        sim.impacts.map(function (imp) {
          var pills = '';
          if (!imp.critical_before && imp.critical_after) pills += '<span class="pill orange">新关键</span>';
          else if (imp.critical_before && !imp.critical_after) pills += '<span class="pill ghost">失去关键</span>';
          else if (imp.critical_before && imp.critical_after) pills += '<span class="pill lime">仍关键</span>';
          else pills += '<span class="pill ghost">非关键</span>';
          return '<div class="impact-row">' +
            '<span class="imp-id">' + esc(imp.id) + ' <span class="muted" style="font-weight:400;font-family:var(--font-body)">' + esc(truncate(imp.name, 7)) + '</span></span>' +
            '<span class="imp-delta ' + (imp.es_delta > 1e-9 ? 'up' : 'zero') + '">' + (imp.es_delta > 0 ? '+' : '') + esc(fmtTrim(imp.es_delta)) + '</span>' +
            '<span class="imp-delta ' + (imp.ef_delta > 1e-9 ? 'up' : 'zero') + '">' + (imp.ef_delta > 0 ? '+' : '') + esc(fmtTrim(imp.ef_delta)) + '</span>' +
            '<span class="imp-tf">' + esc(fmtTrim(imp.total_float_before)) + '→' + esc(fmtTrim(imp.total_float_after)) + '</span>' +
            '<span class="imp-state">' + pills + '</span></div>';
        }).join('') + '</div>';
    }
    el.innerHTML = html;
  }

  function renderDelayMonster(res) {
    renderDelayPresets();
    renderDelayControls(res);
    updateDelayRows();
    renderDelayOutputs();
  }

  function applyDelayPreset(index) {
    if (!state.result) return;
    var p = state.delayPresets[index];
    if (!p) return;
    if (delayEquals(state.delay, p.changes)) {
      state.delay = {};
    } else {
      state.delay = {};
      Object.keys(p.changes).forEach(function (k) { state.delay[k] = p.changes[k]; });
    }
    updateDelayRows();
    renderDelayOutputs();
  }

  function resetDelay() {
    if (!state.result) return;
    state.delay = {};
    updateDelayRows();
    renderDelayOutputs();
    toast('延误已重置，回到基准计划');
  }

  // -------------------------------------------------------------------------
  // EVM 面板
  // -------------------------------------------------------------------------
  function evmPresetData(key) {
    if (key === 'evm_sample') return clone(E.SAMPLES.evm_sample);
    var p = EVM_PRESETS.find(function (x) { return x.key === key; });
    if (p && p.data) return clone(p.data);
    return clone(E.SAMPLES.evm_sample);
  }

  function tryComputeEvm() {
    try {
      return { ok: true, result: E.analyzeEvm(state.evmData) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  function renderEvmPresets() {
    var el = $('#evmPresets');
    if (!el) return;
    el.innerHTML = EVM_PRESETS.map(function (p) {
      return '<button type="button" class="evm-preset' + (state.evmPresetKey === p.key ? ' active' : '') + '" data-evm-preset="' + esc(p.key) + '">' +
        '<strong>' + esc(p.title) + '</strong><small>' + esc(p.sub) + '</small></button>';
    }).join('');
  }

  function loadEvmPreset(key, opts) {
    opts = opts || {};
    state.evmPresetKey = key;
    state.evmData = evmPresetData(key);
    state.evmEditIndex = state.evmData.periods.length - 1;
    state.evmDirty = false;
    state.evmError = null;
    var out = tryComputeEvm();
    if (out.ok) { state.evmResult = out.result; state.evmError = null; }
    else { state.evmResult = null; state.evmError = out.error; }
    renderEVM();
    if (!opts.silent) {
      var p = EVM_PRESETS.find(function (x) { return x.key === key; });
      toast('已切换 EVM 预设：' + (p ? p.title : key));
    }
  }

  function showEvmBanner() {
    var errEl = $('#evmError');
    if (!errEl) return;
    errEl.hidden = false;
    errEl.innerHTML = '<strong>当前输入未通过校验：</strong>' + esc(state.evmError || '未知错误') + '（下方仍显示上一次有效结果，改对后自动恢复）';
  }
  function hideEvmBanner() {
    var errEl = $('#evmError');
    if (!errEl) return;
    errEl.hidden = true;
    errEl.textContent = '';
  }

  function renderEVM() {
    var body = $('#evmBody');
    var errEl = $('#evmError');
    if (!body || !errEl) return;
    renderEvmPresets();
    if (!state.evmResult) {
      errEl.hidden = false;
      errEl.innerHTML = '<strong>EVM 数据校验未通过：</strong>' + esc(state.evmError || '未知错误');
      body.hidden = true;
      return;
    }
    body.hidden = false;
    if (state.evmError) showEvmBanner(); else hideEvmBanner();
    renderEvmOutputs();
    renderEvmEditor();
  }

  function applyEvmEdit() {
    state.evmDirty = true;
    var out = tryComputeEvm();
    if (out.ok) {
      state.evmResult = out.result;
      state.evmError = null;
      hideEvmBanner();
      renderEvmOutputs();
    } else {
      state.evmError = out.error;
      showEvmBanner();
    }
    var tag = $('#evmDirtyTag');
    if (tag) tag.textContent = (state.evmData.periods || []).length + ' 期 · 已修改（本地）';
  }

  function niceCeil4(val) {
    if (!(val > 0)) return 1;
    var rough = (val * 1.05) / 4;
    var mag = Math.pow(10, Math.floor(Math.log10(rough)));
    var cands = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    var step = 10 * mag;
    for (var i = 0; i < cands.length; i++) {
      if (cands[i] * mag >= rough - 1e-9) { step = cands[i] * mag; break; }
    }
    return step * 4;
  }

  function evmChartSvg(res) {
    var series = res.series || [];
    var W = 760, H = 360, left = 54, right = 20, top = 24, bottom = 48;
    var pw = W - left - right;
    var ph = H - top - bottom;
    var maxV = 0;
    series.forEach(function (p) {
      maxV = Math.max(maxV, p.pv || 0, p.ev || 0, p.ac || 0);
    });
    maxV = Math.max(maxV, res.bac || 0);
    var yMax = niceCeil4(maxV || 1);
    var n = series.length;
    function xAt(i) { return n <= 1 ? left + pw / 2 : left + pw * i / (n - 1); }
    function yAt(v) { return top + ph * (1 - (v || 0) / yMax); }
    var s = '<svg class="evm-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="PV EV AC 累计 S 曲线">';
    s += '<text class="evm-axis-title" x="8" y="14">' + esc(res.currency || '万元') + '</text>';
    for (var k = 0; k <= 4; k++) {
      var val = yMax * k / 4;
      var y = yAt(val).toFixed(1);
      s += '<line class="evm-grid" x1="' + left + '" y1="' + y + '" x2="' + (left + pw) + '" y2="' + y + '"/>';
      s += '<text class="evm-axis-text" x="' + (left - 8) + '" y="' + (Number(y) + 3).toFixed(1) + '" text-anchor="end">' + esc(fmtTrim(val, 0)) + '</text>';
    }
    var skip = n > 12 ? Math.ceil(n / 10) : 1;
    for (var i = 0; i < n; i++) {
      if (i % skip !== 0 && i !== n - 1) continue;
      s += '<line class="evm-grid" x1="' + xAt(i).toFixed(1) + '" y1="' + top + '" x2="' + xAt(i).toFixed(1) + '" y2="' + (top + ph) + '" opacity="0.45"/>';
      s += '<text class="evm-axis-text" x="' + xAt(i).toFixed(1) + '" y="' + (top + ph + 20) + '" text-anchor="middle">' + esc(series[i].label) + '</text>';
    }
    s += '<text class="evm-axis-title" x="' + (left + pw) + '" y="' + (H - 8) + '" text-anchor="end">期次 →</text>';
    function poly(key) {
      return series.map(function (p, idx) { return xAt(idx).toFixed(1) + ',' + yAt(p[key]).toFixed(1); }).join(' ');
    }
    s += '<polyline class="evm-line pv" points="' + poly('pv') + '"/>';
    s += '<polyline class="evm-line ac" points="' + poly('ac') + '"/>';
    s += '<polyline class="evm-line ev" points="' + poly('ev') + '"/>';
    series.forEach(function (p, idx) {
      var cx = xAt(idx).toFixed(1);
      ['pv', 'ac', 'ev'].forEach(function (key) {
        s += '<circle class="evm-dot ' + key + '" data-ev-index="' + idx + '" cx="' + cx + '" cy="' + yAt(p[key]).toFixed(1) + '" r="3.2"/>';
      });
    });
    s += '</svg>';
    return s;
  }

  function renderEvmOutputs() {
    var res = state.evmResult;
    if (!res) return;
    var unitCur = res.currency || '万元';
    var pctComplete = res.percent_complete !== null && res.percent_complete !== undefined ? res.percent_complete * 100 : null;
    var pctSpent = res.percent_spent !== null && res.percent_spent !== undefined ? res.percent_spent * 100 : null;

    // KPI 1: PV / EV / AC / BAC
    var kA = $('#evmKpisA');
    if (kA) {
      kA.innerHTML =
        kpiCard({ tone: 'cyan', label: 'PV 计划价值', en: 'PLANNED VALUE', value: fmtMoney(res.pv), unit: unitCur, note: '截至 ' + esc(res.status_period) + ' · 计划累计', bar: res.bac ? clamp(res.pv / res.bac * 100, 0, 100) : 0, ico: ICONS.chart }) +
        kpiCard({ tone: 'lime', label: 'EV 挣值', en: 'EARNED VALUE', value: fmtMoney(res.ev), unit: unitCur, note: '完工进度 ' + pctText(res.percent_complete, 1) + ' · 实际挣到的价值', bar: pctComplete !== null ? clamp(pctComplete, 0, 100) : 0, ico: ICONS.coins }) +
        kpiCard({ tone: 'orange', label: 'AC 实际成本', en: 'ACTUAL COST', value: fmtMoney(res.ac), unit: unitCur, note: '成本消耗 ' + pctText(res.percent_spent, 1) + ' · 累计实际花费', bar: pctSpent !== null ? clamp(pctSpent, 0, 100) : 0, ico: ICONS.coin }) +
        kpiCard({ tone: 'yellow', label: 'BAC 总预算', en: 'BUDGET AT COMPLETION', value: fmtMoney(res.bac), unit: unitCur, note: '项目总预算 · 最新一期 ' + esc(res.status_period), bar: 100, ico: ICONS.sum });
    }

    // KPI 2: CV / SV / CPI / SPI
    var kB = $('#evmKpisB');
    var cv = res.cv, sv = res.sv, cpi = res.cpi, spi = res.spi;
    var cvTone = !isNum(cv) ? 'neutral' : Math.abs(cv) <= 1e-9 ? 'neutral' : (cv > 0 ? 'pos' : 'neg');
    var cvLabel = !isNum(cv) ? '不可用' : Math.abs(cv) <= 1e-9 ? '成本持平' : (cv > 0 ? '成本节约' : '成本超支');
    var svTone = !isNum(sv) ? 'neutral' : Math.abs(sv) <= 1e-9 ? 'neutral' : (sv > 0 ? 'pos' : 'neg');
    var svLabel = !isNum(sv) ? '不可用' : Math.abs(sv) <= 1e-9 ? '进度持平' : (sv > 0 ? '进度超前' : '进度落后');
    var cpiTone = cpi === null || cpi === undefined ? 'neutral' : (cpi >= 1 ? 'pos' : 'neg');
    var cpiLabel = cpi === null || cpi === undefined ? '不可用' : (cpi >= 1 ? '成本效率达标' : '成本效率偏低');
    var spiTone = spi === null || spi === undefined ? 'neutral' : (spi >= 1 ? 'pos' : 'neg');
    var spiLabel = spi === null || spi === undefined ? '不可用' : (spi >= 1 ? '进度效率达标' : '进度效率偏低');
    if (kB) {
      kB.innerHTML =
        kpiCard({
          tone: 'cyan', label: 'CV 成本偏差', en: 'COST VARIANCE',
          value: '<span class="' + (isNum(cv) && cv < 0 ? 'val-bad' : (isNum(cv) && cv > 0 ? 'val-good' : '')) + '">' + fmtSigned(cv) + '</span>',
          unit: unitCur, note: 'CV = EV − AC · 正为节约，负为超支', sub: chip(cvTone, cvLabel), ico: ICONS.delta
        }) +
        kpiCard({
          tone: 'yellow', label: 'SV 进度偏差', en: 'SCHEDULE VARIANCE',
          value: '<span class="' + (isNum(sv) && sv < 0 ? 'val-bad' : (isNum(sv) && sv > 0 ? 'val-good' : '')) + '">' + fmtSigned(sv) + '</span>',
          unit: unitCur, note: 'SV = EV − PV · 正为超前，负为落后', sub: chip(svTone, svLabel), ico: ICONS.delta
        }) +
        kpiCard({
          tone: 'lime', label: 'CPI 成本绩效指数', en: 'COST PERFORMANCE INDEX',
          value: fmtRatio(cpi, 3), unit: '',
          note: cpi === null || cpi === undefined ? 'AC 为 0，暂不可用' : '每花 1 ' + esc(unitCur) + ' 挣回 ' + cpi.toFixed(2) + ' 元价值',
          sub: chip(cpiTone, cpiLabel), ico: ICONS.gauge
        }) +
        kpiCard({
          tone: 'orange', label: 'SPI 进度绩效指数', en: 'SCHEDULE PERFORMANCE INDEX',
          value: fmtRatio(spi, 3), unit: '',
          note: spi === null || spi === undefined ? 'PV 为 0，暂不可用' : '每计划 1 元价值，实际完成 ' + spi.toFixed(2) + ' 元',
          sub: chip(spiTone, spiLabel), ico: ICONS.gauge
        });
    }

    // KPI 3: EAC / TCPI
    var kC = $('#evmKpisC');
    if (kC) {
      var vac = res.vac_cpi, tcpi = res.tcpi_bac;
      var tcpiTone = tcpi === null || tcpi === undefined ? 'neutral' : (tcpi <= 1 ? 'pos' : (tcpi <= 1.1 ? 'warn' : 'neg'));
      var tcpiLabel = tcpi === null || tcpi === undefined ? '不可用' : (tcpi <= 1 ? '预算够用' : (tcpi <= 1.1 ? '要加把劲' : '难度很大'));
      var compBar = pctComplete !== null
        ? '<div class="progress-line"><div class="pl-head"><span>完工进度 EV / BAC</span><b>' + pctComplete.toFixed(1) + '%</b></div><div class="progress-track"><div class="progress-fill ' + (pctComplete >= 100 ? 'good' : '') + '" style="width:' + clamp(pctComplete, 0, 100).toFixed(1) + '%"></div></div></div>'
        : '';
      var spentCls = (pctComplete !== null && pctSpent !== null && pctSpent > pctComplete + 0.05) ? 'bad' : 'accent';
      var spentBar = pctSpent !== null
        ? '<div class="progress-line"><div class="pl-head"><span>成本消耗 AC / BAC</span><b>' + pctSpent.toFixed(1) + '%</b></div><div class="progress-track"><div class="progress-fill ' + spentCls + '" style="width:' + clamp(pctSpent, 0, 100).toFixed(1) + '%"></div></div></div>'
        : '';
      kC.innerHTML = '<div class="evm-predict-grid">' +
        '<div class="card predict-card tone-cyan">' +
        '<div class="card-head" style="margin-bottom:12px"><div><h3 style="font-size:19px">EAC 完工预测 <span class="en">FORECAST</span></h3><p class="card-sub">同一个未来，三种口径</p></div></div>' +
        '<div class="predict-rows">' +
        '<div class="predict-row main"><span>EAC · CPI 口径</span><b>' + fmtMoney(res.eac_cpi) + '</b></div>' +
        '<div class="predict-row"><span>EAC · 计划单价口径</span><b>' + fmtMoney(res.eac_planned) + '</b></div>' +
        '<div class="predict-row"><span>EAC · CPI×SPI 复合口径</span><b>' + fmtMoney(res.eac_composite) + '</b></div>' +
        '<div class="predict-row"><span>ETC 尚需成本（CPI 口径）</span><b>' + fmtMoney(res.etc_cpi) + '</b></div>' +
        '<div class="predict-row"><span>VAC 完工偏差（CPI 口径）</span><b class="' + (vac !== null && vac < 0 ? 'val-bad' : (vac !== null && vac > 0 ? 'val-good' : '')) + '">' + fmtSigned(vac) + '</b></div>' +
        '</div>' +
        '<p class="predict-note">单位：' + esc(unitCur) + '。CPI 口径假设剩余工作按当前成本效率推进；计划单价口径假设按原预算单价完成；复合口径同时考虑成本与进度效率。</p>' +
        '</div>' +
        '<div class="card predict-card tone-lime">' +
        '<div class="card-head" style="margin-bottom:12px"><div><h3 style="font-size:19px">TCPI & 进度体温 <span class="en">EFFICIENCY</span></h3><p class="card-sub">要按预算完工，剩下的钱得干出多少活</p></div></div>' +
        '<div class="predict-rows">' +
        '<div class="predict-row main"><span>TCPI（按 BAC 完工）</span><b>' + fmtRatio(tcpi, 3) + '</b></div>' +
        '<div class="predict-row"><span>完工进度 / 成本消耗</span><b>' + pctText(res.percent_complete, 1) + ' / ' + pctText(res.percent_spent, 1) + '</b></div>' +
        '</div>' +
        '<div class="progress-duo">' + compBar + spentBar + '</div>' +
        '<div class="kpi-subrow" style="margin-top:10px">' + chip(tcpiTone, tcpiLabel) + '<span class="mono-tag">TCPI = (BAC − EV) / (BAC − AC)</span></div>' +
        '<p class="predict-note">完工进度 = EV / BAC；成本消耗 = AC / BAC。钱花得比活干得快，通常意味着成本超支。</p>' +
        '</div>' +
        '</div>';
    }

    // 图表
    var chartWrap = $('#evmChart');
    if (chartWrap) chartWrap.innerHTML = evmChartSvg(res);
    var sub = $('#evmChartSub');
    if (sub) sub.textContent = '累计口径 · ' + (res.series || []).length + ' 期 · 最新 ' + res.status_period + ' · 单位 ' + unitCur + (state.evmDirty ? ' · 含本地修改' : '');

    // 明细表
    var th = $('#evmTableHead');
    var tb = $('#evmTableBody');
    if (th) th.innerHTML = '<tr><th>期次</th><th class="num">PV</th><th class="num">EV</th><th class="num">AC</th><th class="num">CV</th><th class="num">SV</th><th class="num">CPI</th><th class="num">SPI</th></tr>';
    if (tb) {
      var series = res.series || [];
      tb.innerHTML = series.map(function (p, i) {
        var latest = i === series.length - 1;
        return '<tr class="' + (latest ? 'is-latest' : '') + '">' +
          '<td><span class="act-id">' + esc(p.label) + '</span>' + (latest ? ' <span class="pill lime">最新</span>' : '') + '</td>' +
          '<td class="num">' + fmtMoney(p.pv) + '</td>' +
          '<td class="num">' + fmtMoney(p.ev) + '</td>' +
          '<td class="num">' + fmtMoney(p.ac) + '</td>' +
          '<td class="num ' + (p.cv < 0 ? 'tf-hot' : '') + '">' + fmtSigned(p.cv) + '</td>' +
          '<td class="num ' + (p.sv < 0 ? 'tf-hot' : '') + '">' + fmtSigned(p.sv) + '</td>' +
          '<td class="num">' + fmtRatio(p.cpi, 3) + '</td>' +
          '<td class="num">' + fmtRatio(p.spi, 3) + '</td>' +
          '</tr>';
      }).join('');
    }

    // 判定结论
    var vEl = $('#evmVerdict');
    if (vEl) {
      var tone = 'warn', toneLabel = '黄灯 · 单项预警';
      if (cpi !== null && cpi !== undefined && spi !== null && spi !== undefined) {
        if (cpi >= 1 && spi >= 1) { tone = 'good'; toneLabel = '绿灯 · 双线达标'; }
        else if (cpi < 1 && spi < 1) { tone = 'bad'; toneLabel = '红灯 · 双线告急'; }
        else { tone = 'warn'; toneLabel = '黄灯 · 单项预警'; }
      } else if ((cpi === null || cpi === undefined) && (spi === null || spi === undefined)) {
        tone = 'info'; toneLabel = '数据不足';
      }
      var traffic = '<span class="traffic tone-' + tone + '"><i class="r"></i><i class="y"></i><i class="g"></i></span>';
      vEl.className = 'card verdict-card tone-' + tone;
      vEl.innerHTML =
        '<div class="verdict-head"><h3>判定结论 <span class="en">VERDICT</span></h3><div class="row-gap">' + traffic + '<span class="badge ' + (tone === 'good' ? 'lime' : tone === 'bad' ? 'orange' : tone === 'warn' ? 'yellow' : '') + '">' + toneLabel + '</span></div></div>' +
        '<p class="verdict-text">' + esc(res.verdict) + '</p>' +
        (res.warnings && res.warnings.length ? '<ul class="warn-list">' + res.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : '') +
        '<p class="verdict-note">口径：' + esc(res.status_period) + ' · 单位 ' + esc(unitCur) + ' · 判定由内置规则自动生成，仅作教学参考，不构成投资或经营建议。</p>';
    }

    // 公式卡
    var fEl = $('#evmFormulas');
    if (fEl) {
      var formulas = res.formulas || {};
      fEl.innerHTML =
        '<div class="card-head" style="margin-bottom:12px"><div><h3>公式速查 <span class="en">CHEAT SHEET</span></h3><p class="card-sub">考场上默不出来，就先看这里</p></div></div>' +
        '<div class="formula-list">' + Object.keys(formulas).map(function (k) {
          return '<div class="formula-row"><span>' + esc(k) + '</span><code>' + esc(formulas[k]) + '</code></div>';
        }).join('') + '</div>' +
        (res.notes && res.notes.length ? '<ul class="formula-notes">' + res.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '');
    }
  }

  function renderEvmEditor() {
    var el = $('#evmEditor');
    if (!el) return;
    var d = state.evmData;
    var periods = (d && d.periods) ? d.periods : [];
    if (!periods.length) {
      el.innerHTML = '<div class="alert error" style="margin-bottom:0">没有可编辑的期次</div>';
      return;
    }
    if (state.evmEditIndex === null || state.evmEditIndex === undefined || state.evmEditIndex < 0 || state.evmEditIndex >= periods.length) {
      state.evmEditIndex = periods.length - 1;
    }
    var idx = state.evmEditIndex;
    var cur = periods[idx];
    var opts = periods.map(function (p, i) {
      return '<option value="' + i + '"' + (i === idx ? ' selected' : '') + '>' + esc(p.label || ('第' + (i + 1) + '期')) + '</option>';
    }).join('');
    el.innerHTML =
      '<div class="editor-period-row">' +
      '<label class="field"><span>当前期</span><select id="evmPeriodSelect" aria-label="选择要编辑的期次">' + opts + '</select></label>' +
      '<div class="editor-nav">' +
      '<button class="btn sm ghost" type="button" data-evm-action="prev"' + (idx <= 0 ? ' disabled' : '') + '>◀ 上一期</button>' +
      '<button class="btn sm ghost" type="button" data-evm-action="next"' + (idx >= periods.length - 1 ? ' disabled' : '') + '>下一期 ▶</button>' +
      '</div></div>' +
      '<div class="editor-grid">' +
      '<label class="field"><span>BAC 总预算 <span class="mono-tag">' + esc(d.currency || '万元') + '</span></span><input type="number" step="any" inputmode="decimal" data-evm-field="bac" value="' + esc(String(d.bac)) + '" aria-label="BAC 总预算"></label>' +
      '<label class="field"><span>期次标签</span><input type="text" data-evm-field="label" value="' + esc(cur.label || '') + '" autocomplete="off" aria-label="当前期标签"></label>' +
      '<label class="field"><span>PV 计划价值</span><input type="number" step="any" inputmode="decimal" data-evm-field="pv" value="' + esc(String(cur.pv)) + '" aria-label="当前期 PV 计划价值"></label>' +
      '<label class="field"><span>EV 挣值</span><input type="number" step="any" inputmode="decimal" data-evm-field="ev" value="' + esc(String(cur.ev)) + '" aria-label="当前期 EV 挣值"></label>' +
      '<label class="field"><span>AC 实际成本</span><input type="number" step="any" inputmode="decimal" data-evm-field="ac" value="' + esc(String(cur.ac)) + '" aria-label="当前期 AC 实际成本"></label>' +
      '</div>' +
      '<div class="row-gap" style="margin-top:12px">' +
      '<button class="btn sm" type="button" data-evm-action="append">＋ 追加一期</button>' +
      '<button class="btn sm ghost" type="button" data-evm-action="remove"' + (periods.length <= 1 ? ' disabled' : '') + '>删除当前期</button>' +
      '<span class="mono-tag" id="evmDirtyTag">' + periods.length + ' 期 · ' + (state.evmDirty ? '已修改（本地）' : '内置数据') + '</span>' +
      '</div>' +
      '<p class="editor-note">改数字即时重算全页；累计口径下 PV / EV / AC 通常随期次递增。导入自定义 EVM JSON 可替换全部期次。</p>';
  }

  function evmEditInput(e) {
    var t = e.target;
    var field = t && t.getAttribute ? t.getAttribute('data-evm-field') : null;
    if (!field) return;
    var idx = state.evmEditIndex;
    var periods = state.evmData.periods || [];
    var p = periods[idx];
    if (field === 'bac') {
      var rawB = t.value.trim();
      var vb = Number(rawB);
      if (rawB === '' || !isFinite(vb)) return;
      state.evmData.bac = vb;
      applyEvmEdit();
      return;
    }
    if (!p) return;
    if (field === 'label') {
      p.label = t.value;
      state.evmDirty = true;
      applyEvmEdit();
      var sel = $('#evmPeriodSelect');
      if (sel && sel.options[sel.selectedIndex]) sel.options[sel.selectedIndex].textContent = t.value || ('第' + (idx + 1) + '期');
      return;
    }
    var raw = t.value.trim();
    var v = Number(raw);
    if (raw === '' || !isFinite(v)) return;
    p[field] = v;
    applyEvmEdit();
  }

  function evmEditChange(e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'evmPeriodSelect') {
      var i = Number(t.value);
      if (isFinite(i)) { state.evmEditIndex = clamp(i, 0, (state.evmData.periods || []).length - 1); renderEvmEditor(); }
      return;
    }
    var field = t.getAttribute ? t.getAttribute('data-evm-field') : null;
    if (!field) return;
    if (field === 'label') {
      if (t.value === '') {
        var idx = state.evmEditIndex;
        var p = state.evmData.periods[idx];
        if (p) { p.label = '第' + (idx + 1) + '期'; t.value = p.label; applyEvmEdit(); }
      }
      return;
    }
    if (t.value.trim() === '' || !isFinite(Number(t.value))) {
      if (field === 'bac') t.value = String(state.evmData.bac);
      else {
        var cur = state.evmData.periods[state.evmEditIndex];
        if (cur) t.value = String(cur[field]);
      }
      toast('请输入有效数字');
    }
  }

  function syncEvmStructure() {
    state.evmDirty = true;
    var out = tryComputeEvm();
    if (out.ok) {
      state.evmResult = out.result;
      state.evmError = null;
    } else {
      state.evmError = out.error;
    }
    if (!state.evmResult) { renderEVM(); return; }
    if (state.evmError) showEvmBanner(); else hideEvmBanner();
    renderEvmOutputs();
    renderEvmEditor();
  }

  function evmEditClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-evm-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute('data-evm-action');
    var periods = state.evmData.periods || [];
    if (action === 'prev') {
      if (state.evmEditIndex > 0) { state.evmEditIndex--; renderEvmEditor(); }
      return;
    }
    if (action === 'next') {
      if (state.evmEditIndex < periods.length - 1) { state.evmEditIndex++; renderEvmEditor(); }
      return;
    }
    if (action === 'append') {
      var last = periods[periods.length - 1];
      var lastLabel = last && last.label ? String(last.label) : ('第' + periods.length + '期');
      var nextLabel;
      var m = lastLabel.match(/^(.*?)(\d+)(\D*)$/);
      if (m) nextLabel = m[1] + (Number(m[2]) + 1) + m[3];
      else nextLabel = '第' + (periods.length + 1) + '期';
      var copy = last ? { label: nextLabel, pv: last.pv, ev: last.ev, ac: last.ac } : { label: nextLabel, pv: 0, ev: 0, ac: 0 };
      periods.push(copy);
      state.evmData.periods = periods;
      state.evmEditIndex = periods.length - 1;
      syncEvmStructure();
      toast('已追加一期（沿用上一期累计值，记得改数据）');
      return;
    }
    if (action === 'remove') {
      if (periods.length <= 1) { toast('至少保留一期数据'); return; }
      var idx = state.evmEditIndex;
      periods.splice(idx, 1);
      state.evmData.periods = periods;
      state.evmEditIndex = Math.min(idx, periods.length - 1);
      syncEvmStructure();
      toast('已删除一期数据');
    }
  }

  function applyEvmImport() {
    var errEl = $('#evmImportError');
    function fail(msg) { errEl.hidden = false; errEl.innerHTML = '<strong>导入失败：</strong>' + esc(msg); }
    errEl.hidden = true;
    var text = $('#evmImportText').value.trim();
    if (!text) { fail('请先粘贴 EVM JSON，或点击「选择 .json 文件」读入文件。'); return; }
    var raw;
    try { raw = JSON.parse(text); }
    catch (err) { fail('JSON 解析失败：' + err.message); return; }
    if (!isObj(raw)) { fail('EVM JSON 顶层必须是一个对象。'); return; }
    if (!Array.isArray(raw.periods) || !raw.periods.length) { fail('EVM JSON 缺少非空的 periods 数组。'); return; }
    var data = clone(raw);
    if (!data.currency) data.currency = '万元';
    try { E.analyzeEvm(data); }
    catch (err) { fail(err && err.message ? err.message : String(err)); return; }
    state.evmPresetKey = 'custom';
    state.evmData = data;
    state.evmDirty = true;
    state.evmEditIndex = data.periods.length - 1;
    state.evmError = null;
    var out = tryComputeEvm();
    if (out.ok) { state.evmResult = out.result; state.evmError = null; }
    else { state.evmResult = null; state.evmError = out.error; }
    renderEVM();
    var details = $('#evmImportText').closest('details');
    if (details) details.open = false;
    toast('EVM JSON 导入成功，已重算');
  }

  // -------------------------------------------------------------------------
  // PERT 面板
  // -------------------------------------------------------------------------
  function getPertRaw(act) {
    var src = (act && typeof act.pert === 'object' && act.pert) ? act.pert : (act || {});
    function pick(longKey, shortKey) {
      if (src[longKey] !== undefined && src[longKey] !== null && src[longKey] !== '') return src[longKey];
      if (src[shortKey] !== undefined && src[shortKey] !== null && src[shortKey] !== '') return src[shortKey];
      return null;
    }
    return { o: pick('optimistic', 'o'), m: pick('most_likely', 'm'), p: pick('pessimistic', 'p') };
  }

  function hasAnyPert(project) {
    return ((project && project.activities) || []).some(function (a) {
      var q = getPertRaw(a);
      return q.o !== null || q.p !== null;
    });
  }

  var PERT_ALIAS = { optimistic: 'o', most_likely: 'm', pessimistic: 'p' };
  function setPertValue(act, field, value) {
    if (!act) return;
    var target = (act.pert && typeof act.pert === 'object' && !Array.isArray(act.pert)) ? act.pert : act;
    if (value === null || value === undefined) {
      delete target[field];
      delete target[PERT_ALIAS[field]];
    } else {
      target[field] = value;
      delete target[PERT_ALIAS[field]];
    }
    if (act.pert && typeof act.pert === 'object' && !Array.isArray(act.pert) && Object.keys(act.pert).length === 0) delete act.pert;
  }

  function clearAllPert() {
    (state.project.activities || []).forEach(function (a) {
      ['optimistic', 'most_likely', 'pessimistic', 'o', 'm', 'p'].forEach(function (k) {
        delete a[k];
        if (a.pert && typeof a.pert === 'object') delete a.pert[k];
      });
      if (a.pert && typeof a.pert === 'object' && Object.keys(a.pert).length === 0) delete a.pert;
    });
  }

  function applyPertAssumptions() {
    if (!state.project || !state.project.activities) return;
    state.project.activities.forEach(function (a) {
      var d = Number(a.duration) || 0;
      setPertValue(a, 'optimistic', round2(0.9 * d));
      setPertValue(a, 'most_likely', d);
      setPertValue(a, 'pessimistic', round2(1.3 * d));
    });
    state.pertAssumed = true;
    state.pertDeadline = null;
    refreshAfterEdit();
    toast('已套用教学假设 O=0.9d / M=d / P=1.3d（已写入当前项目，可逐项修改）');
  }

  function clearPertAssumptions() {
    clearAllPert();
    state.pertAssumed = false;
    state.pertDeadline = null;
    refreshAfterEdit();
    toast('已清除全部三点估计，PERT 回到确定工期口径');
  }

  function ensureGaugeElements(res, deadline, minD, maxD) {
    // 仅用于首次构建（renderPertGauge 内联即可）
  }

  function probTone(prob) {
    if (prob >= 0.85) return { tone: 'lime', label: '把握很大' };
    if (prob >= 0.65) return { tone: 'cyan', label: '比较稳' };
    if (prob >= 0.45) return { tone: 'yellow', label: '有点悬' };
    return { tone: 'orange', label: '危险边缘' };
  }
  function gaugeBadgeClass(tone) {
    if (tone === 'lime') return 'badge lime';
    if (tone === 'yellow') return 'badge yellow';
    if (tone === 'orange') return 'badge orange';
    return 'badge';
  }

  function renderPertNotice(hasPert) {
    var el = $('#pertNotice');
    if (!el) return;
    if (!hasPert) {
      el.hidden = false;
      el.innerHTML = '<strong>当前项目还没有三点估计：</strong>PERT 会按确定工期计算（方差为 0，按期概率只会是 0% 或 100%）。可以套用教学假设 <code>O = 0.9d / M = d / P = 1.3d</code>（仅教学演示，会写入当前项目），或加载内置的实训楼 PERT 样例。' +
        '<div class="alert-actions"><button class="btn sm primary" type="button" data-pert-action="assume">套用教学假设</button>' +
        '<button class="btn sm" type="button" data-pert-action="load-sample">加载实训楼 PERT 样例</button></div>';
      return;
    }
    if (state.pertAssumed) {
      el.hidden = false;
      el.innerHTML = '<strong>已套用教学假设：</strong>O = 0.9×工期、M = 工期、P = 1.3×工期已经写入当前项目（可在下方三时表逐项改成你的估计）。这些值仅用于演示，不是真实风险数据。' +
        '<div class="alert-actions"><button class="btn sm ghost" type="button" data-pert-action="clear">清除三点估计</button></div>';
      return;
    }
    el.hidden = true;
    el.innerHTML = '';
  }

  function renderPertTableActions(hasPert) {
    var el = $('#pertTableActions');
    if (!el) return;
    var html = '';
    if (!hasPert) html += '<button class="btn primary sm" type="button" data-pert-action="assume">套用教学假设 0.9d / d / 1.3d</button>';
    else html += '<button class="btn ghost sm" type="button" data-pert-action="clear">清除三点估计</button>';
    html += '<span class="mono-tag">o ≤ m ≤ p</span>';
    el.innerHTML = html;
  }

  function renderPertErrorCards() {
    var g = $('#pertGaugeCard');
    var s = $('#pertSummaryCard');
    if (g) {
      g.innerHTML = '<div class="gauge-head"><div><h3>按期完工概率 <span class="en">ON-TIME</span></h3><p class="card-sub">三时估计校验未通过，暂时算不出概率</p></div><span class="badge red">ERROR</span></div>' +
        '<div class="delay-empty" style="margin:14px 0 0">修正下方三时估计表里的 O / M / P 后仪表会自动恢复。<br>要求：<b style="font-size:12px">O ≤ M ≤ P</b>，且 O 与 P 同时填写或同时留空。</div>';
    }
    if (s) {
      s.innerHTML = '<div class="card-head"><div><h3>三点估计 · 风险概览 <span class="en">RISK SNAPSHOT</span></h3><p class="card-sub">引擎校验错误</p></div></div>' +
        '<div class="alert error" style="margin-bottom:0">' + esc(state.pertError || '未知错误') + '</div>';
    }
  }

  function pertRowHtml(act, row) {
    var q = getPertRaw(act);
    function valHtml(v) { return v === null || v === undefined ? '' : esc(String(v)); }
    function num(v, d) { return isNum(v) ? esc(fmtTrim(v, d === undefined ? 2 : d)) : '—'; }
    var cls = row && row.critical ? 'is-critical' : '';
    var tf = row ? row.total_float : null;
    var statusHtml;
    if (!row) statusHtml = pill('red', '待修正');
    else if (row.critical) statusHtml = pill('lime', '关键');
    else if (tf > 1e-6 && tf <= 2 + 1e-6) statusHtml = pill('yellow', '临界');
    else if (q.o === null && q.p === null) statusHtml = pill('ghost', '确定工期');
    else statusHtml = pill('ghost', '非关键');
    return '<tr class="' + cls + '">' +
      '<td><div class="act-cell"><span class="act-id">' + esc(act.id) + '</span><span class="act-name">' + esc(act.name) + '</span></div></td>' +
      '<td class="num">' + num(act.duration) + '</td>' +
      '<td><input class="pert-input" type="number" min="0" step="any" inputmode="decimal" data-pert-field="optimistic" data-id="' + esc(act.id) + '" value="' + valHtml(q.o) + '" placeholder="—" aria-label="活动 ' + esc(act.id) + ' 的乐观工期 O"></td>' +
      '<td><input class="pert-input" type="number" min="0" step="any" inputmode="decimal" data-pert-field="most_likely" data-id="' + esc(act.id) + '" value="' + valHtml(q.m) + '" placeholder="' + esc(String(act.duration)) + '" aria-label="活动 ' + esc(act.id) + ' 的最可能工期 M"></td>' +
      '<td><input class="pert-input" type="number" min="0" step="any" inputmode="decimal" data-pert-field="pessimistic" data-id="' + esc(act.id) + '" value="' + valHtml(q.p) + '" placeholder="—" aria-label="活动 ' + esc(act.id) + ' 的悲观工期 P"></td>' +
      '<td class="num">' + (row ? num(row.expected) : '—') + '</td>' +
      '<td class="num">' + (row ? num(row.variance, 4) : '—') + '</td>' +
      '<td class="num">' + (row ? num(row.es) : '—') + '</td>' +
      '<td class="num">' + (row ? num(row.ef) : '—') + '</td>' +
      '<td class="num">' + (row ? num(row.total_float) : '—') + '</td>' +
      '<td>' + statusHtml + '</td>' +
      '</tr>';
  }

  function renderPertTable(res) {
    var body = $('#pertBodyTbody');
    if (!body) return;
    var rowsById = {};
    if (res) res.activities.forEach(function (r) { rowsById[r.id] = r; });
    var acts = state.project.activities || [];
    body.innerHTML = acts.map(function (a) {
      return pertRowHtml(a, res ? (rowsById[a.id] || null) : null);
    }).join('') || '<tr><td colspan="11" style="padding:18px;text-align:center;color:var(--muted)">暂无活动</td></tr>';
  }

  function renderPertGauge(res, minD, maxD) {
    var el = $('#pertGaugeCard');
    if (!el) return;
    var R = 86, LEN = Math.PI * R;
    var prob = res.probability_on_time !== null && res.probability_on_time !== undefined ? res.probability_on_time : 0;
    var t = probTone(prob);
    var pct = (prob * 100).toFixed(1) + '%';
    var dash = (LEN * prob).toFixed(2) + ' ' + LEN.toFixed(2);
    var zText = res.z_score === null || res.z_score === undefined ? '—' : res.z_score.toFixed(2);
    var deadline = res.deadline !== null && res.deadline !== undefined ? res.deadline : state.pertDeadline;
    var unit = res.unit || '天';
    var arcD = 'M 40 122 A 86 86 0 0 1 212 122';
    var quick = [0, 1, 2, 3].map(function (k) {
      return '<button type="button" class="quick-btn" data-quick-k="' + k + '">' + (k === 0 ? 'TE' : '+' + k + 'σ') + '</button>';
    }).join('');
    el.innerHTML =
      '<div class="gauge-head">' +
      '<div><h3>按期完工概率 <span class="en">ON-TIME</span></h3><p class="card-sub" id="pertGaugeSub">截止工期 ' + esc(fmtTrim(deadline)) + ' ' + esc(unit) + ' · Z = ' + zText + '</p></div>' +
      '<span class="' + gaugeBadgeClass(t.tone) + '" id="pertGaugeBadge">' + t.label + '</span>' +
      '</div>' +
      '<div class="gauge-wrap">' +
      '<svg class="gauge-svg tone-' + t.tone + '" id="pertGaugeSvg" viewBox="0 0 252 158" role="img" aria-label="按期完工概率 ' + pct + '">' +
      '<path class="gauge-bg" d="' + arcD + '"/>' +
      '<path class="gauge-arc" id="pertArc" d="' + arcD + '" stroke-dasharray="' + dash + '"/>' +
      '<text class="gauge-prob-text" id="pertProbText" x="126" y="106">' + pct + '</text>' +
      '<text class="gauge-unit-text" x="126" y="127">ON-TIME PROBABILITY</text>' +
      '<text class="gauge-z-text" id="pertZText" x="126" y="147">Z = ' + zText + '</text>' +
      '</svg>' +
      '</div>' +
      '<div class="gauge-stats">' +
      '<div class="gauge-stat"><span>期望工期 TE</span><b>' + esc(fmtTrim(res.expected_duration)) + ' ' + esc(unit) + '</b></div>' +
      '<div class="gauge-stat"><span>标准差 σ</span><b>' + res.sigma.toFixed(2) + ' ' + esc(unit) + '</b></div>' +
      '<div class="gauge-stat"><span>关键活动</span><b>' + res.critical_activities.length + ' 个</b></div>' +
      '</div>' +
      '<div class="deadline-control">' +
      '<div class="deadline-head"><label for="pertDeadlineRange">移动滑块：给定截止工期</label>' +
      '<span class="deadline-input-wrap"><input type="number" id="pertDeadlineInput" min="' + fmtTrim(minD) + '" max="' + fmtTrim(maxD) + '" step="0.1" value="' + esc(fmtTrim(deadline, 1)) + '" aria-label="给定截止工期数字输入">' + esc(unit) + '</span></div>' +
      '<input type="range" class="deadline-range" id="pertDeadlineRange" min="' + fmtTrim(minD) + '" max="' + fmtTrim(maxD) + '" step="0.1" value="' + esc(fmtTrim(deadline, 1)) + '" aria-label="截止工期滑块">' +
      '<div class="range-scale"><span>' + esc(fmtTrim(minD, 1)) + '</span><span>+σ ≈ ' + esc(fmtTrim(res.expected_duration + res.sigma, 1)) + '</span><span>' + esc(fmtTrim(maxD, 1)) + '</span></div>' +
      '<div class="quick-deadlines"><span>快设：</span>' + quick + '<span class="mono-tag" style="margin-left:4px">单位：' + esc(unit) + '</span></div>' +
      '</div>';
  }

  function updateGaugeLive(res) {
    var prob = res.probability_on_time !== null && res.probability_on_time !== undefined ? res.probability_on_time : 0;
    var t = probTone(prob);
    var LEN = Math.PI * 86;
    var arc = $('#pertArc');
    if (arc) arc.setAttribute('stroke-dasharray', (LEN * prob).toFixed(2) + ' ' + LEN.toFixed(2));
    var pEl = $('#pertProbText');
    if (pEl) pEl.textContent = (prob * 100).toFixed(1) + '%';
    var zText = res.z_score === null || res.z_score === undefined ? '—' : res.z_score.toFixed(2);
    var zEl = $('#pertZText');
    if (zEl) zEl.textContent = 'Z = ' + zText;
    var svg = $('#pertGaugeSvg');
    if (svg) svg.setAttribute('class', 'gauge-svg tone-' + t.tone);
    var badge = $('#pertGaugeBadge');
    if (badge) { badge.className = gaugeBadgeClass(t.tone); badge.textContent = t.label; }
    var unit = res.unit || '天';
    var sub = $('#pertGaugeSub');
    if (sub) sub.textContent = '截止工期 ' + fmtTrim(res.deadline) + ' ' + unit + ' · Z = ' + zText;
    var inp = $('#pertDeadlineInput');
    if (inp && document.activeElement !== inp) inp.value = fmtTrim(res.deadline, 1);
  }

  function renderPertSummary(res) {
    var el = $('#pertSummaryCard');
    if (!el) return;
    var unit = res.unit || '天';
    var chain = (res.critical_path || []).map(function (id) {
      return '<span class="chain-node" style="cursor:default">' + esc(id) + '</span>';
    }).join('<span class="chain-arrow">→</span>');
    var p95 = res.percentiles.p95;
    var denom = Math.max(1e-9, p95 - res.expected_duration);
    var pctRows = [['p95', '95%'], ['p90', '90%'], ['p80', '80%']].map(function (pair) {
      var key = pair[0], label = pair[1];
      var v = res.percentiles[key];
      var width = denom > 1e-9 ? clamp((v - res.expected_duration) / denom * 100, 10, 100) : 100;
      return '<div class="pct-row">' +
        '<span class="pct-label"><b>' + label + '</b> 置信</span>' +
        '<div class="pct-track"><div class="pct-fill" style="width:' + width.toFixed(1) + '%"></div></div>' +
        '<span class="pct-val">' + esc(fmtTrim(v, 2)) + ' ' + esc(unit) + '</span>' +
        '<button type="button" class="pct-set" data-deadline-percentile="' + key + '">设为截止</button>' +
        '</div>';
    }).join('');
    var warnings = res.warnings || [];
    var warningsHtml = '';
    if (warnings.length) {
      var shown = warnings.slice(0, 5);
      warningsHtml = '<div class="warnings-box"><b>引擎提示（' + warnings.length + ' 条）</b><ul>' +
        shown.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') +
        (warnings.length > shown.length ? '<li>…另有 ' + (warnings.length - shown.length) + ' 条（多为未提供三点估计的活动按确定工期处理）</li>' : '') +
        '</ul></div>';
    }
    var note = state.pertAssumed
      ? '<p class="assume-note">提示：当前一部分 O / M / P 来自教学假设（O=0.9d、M=d、P=1.3d），仅用于演示，不是真实风险估计。</p>'
      : '';
    el.innerHTML =
      '<div class="card-head">' +
      '<div><h3>三点估计 · 风险概览 <span class="en">RISK SNAPSHOT</span></h3><p class="card-sub">' + esc(res.name || '') + ' · 关键线路方差相加后开方得到项目 σ</p></div>' +
      '<span class="badge">' + res.activities.length + ' 活动</span>' +
      '</div>' +
      '<div class="pert-stats">' +
      '<div class="pert-stat highlight"><span>期望工期 TE</span><b>' + esc(fmtTrim(res.expected_duration)) + '<em>' + esc(unit) + '</em></b></div>' +
      '<div class="pert-stat"><span>标准差 SIGMA</span><b>' + res.sigma.toFixed(2) + '<em>' + esc(unit) + '</em></b></div>' +
      '<div class="pert-stat"><span>方差 VARIANCE</span><b>' + esc(fmtTrim(res.variance, 3)) + '</b></div>' +
      '<div class="pert-stat"><span>关键活动</span><b>' + res.critical_activities.length + '<em>个</em></b></div>' +
      '</div>' +
      '<div class="pert-chain-row"><span class="pert-chain-label">关键线路</span>' + (chain || '<span class="muted">—</span>') + '</div>' +
      '<div class="pct-title">置信工期 · CONFIDENCE DEADLINES</div>' +
      '<div class="percentiles">' + pctRows + '</div>' +
      '<div class="formula-mini"><b>te</b> = (O + 4M + P) / 6 &nbsp;·&nbsp; <b>σ²</b> = ((P − O) / 6)² &nbsp;·&nbsp; <b>σ</b> = √(Σ 关键线路 σ²)<br><b>Z</b> = (截止工期 − TE) / σ &nbsp;·&nbsp; <b>按期概率</b> = Φ(Z)（正态近似，假设关键线路不变）</div>' +
      '<p class="assume-note">' + esc(res.assumption || '') + '</p>' +
      warningsHtml + note;
  }

  function renderPERT() {
    var errEl = $('#pertError');
    var noticeEl = $('#pertNotice');
    var body = $('#pertBody');
    if (!errEl || !noticeEl || !body) return;
    noticeEl.hidden = true;
    noticeEl.innerHTML = '';
    if (state.error || !state.result) {
      state.pertResult = null;
      errEl.hidden = false;
      errEl.innerHTML = '<strong>项目校验未通过：</strong>' + esc(state.error || '未知错误') + '。请先到「项目」面板修正，再回来算风险。';
      body.hidden = true;
      return;
    }
    var hasPert = hasAnyPert(state.project);
    var base;
    try {
      base = E.analyzePert(state.project, null);
    } catch (err) {
      state.pertError = err && err.message ? err.message : String(err);
      state.pertResult = null;
      errEl.hidden = false;
      errEl.innerHTML = '<strong>PERT 三点估计校验未通过：</strong>' + esc(state.pertError) + '。可以直接在下方三时估计表里修正 O / M / P。';
      body.hidden = false;
      renderPertNotice(hasPert);
      renderPertErrorCards();
      renderPertTable(null);
      renderPertTableActions(hasPert);
      return;
    }
    state.pertError = null;
    errEl.hidden = true;
    errEl.textContent = '';
    body.hidden = false;
    var expected = base.expected_duration;
    var sigma = base.sigma;
    var minD = round1(expected);
    var span = sigma > 1e-9 ? sigma * 3 : Math.max(5, Math.ceil(expected * 0.15));
    var maxD = round1(expected + span);
    var deadline = state.pertDeadline;
    if (deadline === null || deadline === undefined || !isFinite(Number(deadline)) || Number(deadline) < minD - 1e-9 || Number(deadline) > maxD + 1e-9) {
      deadline = clamp(round1(expected + Math.min(sigma, span)), minD, maxD);
    }
    deadline = round1(clamp(Number(deadline), minD, maxD));
    state.pertDeadline = deadline;
    var res;
    try {
      res = E.analyzePert(state.project, deadline);
    } catch (err) {
      state.pertError = err && err.message ? err.message : String(err);
      state.pertResult = null;
      errEl.hidden = false;
      errEl.innerHTML = '<strong>PERT 计算失败：</strong>' + esc(state.pertError) + '。请在下方三时估计表修正。';
      renderPertNotice(hasPert);
      renderPertErrorCards();
      renderPertTable(null);
      renderPertTableActions(hasPert);
      return;
    }
    state.pertResult = res;
    renderPertNotice(hasPert);
    renderPertGauge(res, minD, maxD);
    renderPertSummary(res);
    renderPertTable(res);
    renderPertTableActions(hasPert);
  }

  function setPertDeadline(value, rebuild) {
    if (state.error || !state.pertResult) return;
    var res0 = state.pertResult;
    var expected = res0.expected_duration;
    var sigma = res0.sigma;
    var unit = res0.unit || '天';
    var span = sigma > 1e-9 ? sigma * 3 : Math.max(5, Math.ceil(expected * 0.15));
    var minD = round1(expected);
    var maxD = round1(expected + span);
    var v = Number(value);
    if (!isFinite(v)) { renderPERT(); return; }
    v = round1(clamp(v, minD, maxD));
    state.pertDeadline = v;
    var res;
    try { res = E.analyzePert(state.project, v); }
    catch (err) { renderPERT(); return; }
    state.pertError = null;
    state.pertResult = res;
    if (rebuild) { renderPERT(); return; }
    updateGaugeLive(res);
    var range = $('#pertDeadlineRange');
    if (range) {
      range.value = String(v);
      range.setAttribute('aria-valuetext', fmtTrim(v) + ' ' + unit);
    }
    var inp = $('#pertDeadlineInput');
    if (inp && document.activeElement !== inp) inp.value = fmtTrim(v, 1);
  }

  function onPertAction(action) {
    if (action === 'assume') applyPertAssumptions();
    else if (action === 'clear') clearPertAssumptions();
    else if (action === 'load-sample') {
      loadProjectSample('school_library_pert');
      toast('已加载实训楼 PERT 样例（7 项活动均带 O / M / P 三点估计）');
    }
  }

  // -------------------------------------------------------------------------
  // 学习面板：考点卡 + 小测
  // -------------------------------------------------------------------------
  var LEARN_CARDS = [
    {
      tag: 'CPM · 01', title: '关键线路：拖一天，全盘都动',
      tease: '工地上最不能掉链子的那条“多米诺骨牌线”。它由总时差为 0 的活动串联而成，决定项目总工期。',
      formula: 'TF = 0 → critical path',
      back: [
        '<b>关键活动</b>：总时差 TF = LS − ES ≈ 0；<b>关键线路</b>：由关键活动与关键连接组成的最长路径。',
        '项目总工期 = 关键线路长度；关键线路可能不止一条。',
        '工期延误或搭接变化都可能让关键线路<b>切换</b>（去 CPM 面板放延误怪兽试试 L +4）。',
        '关键活动拖 1 天，总工期就 +1 天；非关键活动只有超过 TF 才顶到总工期。'
      ],
      trap: 'TF=0 的活动都在关键线路上，但最长线路不一定唯一；算关键线路要用关键连接上的最长 DP，不能只看 TF=0 的松散列表。'
    },
    {
      tag: 'CPM · 02', title: '总时差：你的带薪摸鱼额度',
      tease: '在不耽误项目总工期的前提下，一项活动最多能拖多久？就是它。',
      formula: 'TF = LS − ES = LF − EF',
      back: [
        'TF 是“整条项目”给的缓冲，不是活动私产：同一线路的前置活动用掉后，后面的 TF 会变少。',
        'TF = 0 → 关键；0 &lt; TF ≤ 2 → 临界（B 站面板标黄预警）；TF 越大越安全。',
        '活动延误 Δ：Δ ≤ TF 被时差吸收，总工期不变；Δ &gt; TF 超出部分顶到总工期（还要看线路切换）。',
        '延误怪兽面板里的“吃满时差”“顶爆时差”就是按这个逻辑做的。'
      ],
      trap: 'TF 不是永久额度；判断“会不会影响总工期”要看修改后的整网重算，多个延误叠加不一定线性。'
    },
    {
      tag: 'CPM · 03', title: '自由时差：你能偷懒多久还不坑队友',
      tease: '不推迟任何紧后活动最早开始（或最早完成）的前提下，这项活动能拖多久？',
      formula: 'FF = min(T − EF, 所有紧后约束的松弛)',
      back: [
        '项目完工视为一个虚拟紧后：所以 FF ≤ TF，且所有活动都必须在总工期 T 内完成。',
        '无紧后活动时 FF = T − EF；有紧后活动时取各类搭接约束的最小松弛。',
        'FF 是“不坑队友”的额度：用掉 FF 不会推后紧后的最早计划，但可能吃掉自己的 TF。',
        '一个活动 FF = 0 并不代表它关键，可能只是紧后卡得紧。'
      ],
      trap: '别漏掉“虚拟完工紧后”；也别只给末端活动设 LF = T —— 所有活动都必须纳入总工期边界。'
    },
    {
      tag: 'CPM · 04', title: 'ES / EF 正推：从左到右排时间',
      tease: '所有紧前都干完（或搭接满足）后，最早什么时候能开始？',
      formula: 'ES = max(紧前约束)；EF = ES + D',
      back: [
        'FS（完成→开始）：ES ≥ EF<sub>前</sub> + lag',
        'SS（开始→开始）：ES ≥ ES<sub>前</sub> + lag',
        'FF（完成→完成）：EF ≥ EF<sub>前</sub> + lag',
        'SF（开始→完成）：EF ≥ ES<sub>前</sub> + lag',
        '没有紧前活动时 ES = 0；按拓扑序遍历，不能有环。'
      ],
      trap: '搭接 lag 是加在约束右侧的：比如 SS+3 是 ES<sub>后</sub> ≥ ES<sub>前</sub> + 3，不是“等前活动干完 3 天才开始”。'
    },
    {
      tag: 'CPM · 05', title: 'LS / LF 逆推：从交付日倒推死线',
      tease: '所有活动都必须在项目总工期 T 内完成：LF 的初始上界直接设为 T（不只对没有紧后的活动）。',
      formula: 'LF = min(紧后约束反推)；LS = LF − D',
      back: [
        '逆向遍历：紧后活动越多，LF 取所有约束反推的最小值。',
        '所有活动都受项目总工期 T 约束：虚拟完工节点连向每个活动（以及锚定 T）。',
        '总时差 TF = LS − ES = LF − EF；自由时差 FF = min(T − EF, 紧后约束松弛)。',
        '关键线路 = 在关键连接上按拓扑序做最长路径 DP（长度优先、同长度取最早拓扑序，结果稳定）。'
      ],
      trap: '只给末端活动设 LF = T 是最常见错误：没有紧后的活动也要受 T 约束，否则 TF / FF 会算大。'
    },
    {
      tag: 'CPM · 06', title: 'FS / SS / FF / SF：施工是可以并行的',
      tease: 'FS 干完才干、SS 一起开干、FF 一起收工、SF 反着来——搭接关系决定网络长什么样。',
      formula: 'FS: ES_B ≥ EF_A + lag ｜ SS: ES_B ≥ ES_A + lag ｜ FF: EF_B ≥ EF_A + lag ｜ SF: EF_B ≥ ES_A + lag',
      back: [
        '例子：水电预埋 B 工期 6 天，ES=1；吊顶龙骨 C 与 B 为 <b>SS+3</b>，则 C 的 ES = 1 + 3 = 4（第 4 天末），不用等 B 全部干完。',
        'FS / SS 约束的是开始时间（ES），FF / SF 约束的是完成时间（EF）。',
        '搭接能压缩工期，也会把关键线路挪到别的活动上——精装修样例就是 SS+3 的演示。',
        'lag 可以是 0，也可以是正数；负 lag 相当于提前插入，按引擎规则谨慎使用。'
      ],
      trap: 'FF 约束的是“完成←完成”，不是“完成后才能开始”；别把四种关系都套成 FS。'
    },
    {
      tag: 'DELAY · 07', title: '工期索赔：先算时差，再谈赔钱',
      tease: '延误不是看“晚几天”，而是看“有没有超过总时差”以及“在不在关键线路上”。',
      formula: '工期影响 = max(0, Δ − TF)（关键活动 TF=0，直接 +Δ）',
      back: [
        '非关键活动：Δ ≤ TF → 被时差吸收，总工期不变，索赔工期为 0。',
        '非关键活动：Δ &gt; TF → 超出部分才推总工期；若成为新关键活动，线路可能切换。',
        '关键活动：Δ 全部顶到总工期上（关键活动 Δ 天 → 总工期至少 +Δ）。',
        '实际索赔还要看责任划分（业主 / 承包商 / 不可抗力）、同期延误、通知程序与合同条款；工具里的 what-if 只做网络逻辑层面的量化。',
        '多条延误叠加、并行线路更长时，影响不一定线性，务必用 simulateDelay 重算整网。'
      ],
      trap: '“延误 3 天但总工期没变”不代表不用索赔费用；工期索赔与费用索赔是两套账。'
    },
    {
      tag: 'EVM · 08', title: '挣值四件套：钱的进度一对比就露馅',
      tease: 'PV 计划干多少、EV 实际挣到多少、AC 实际花掉多少。CV 看钱省没省，SV 看活快没快。',
      formula: 'CV = EV − AC ｜ SV = EV − PV ｜ CPI = EV / AC ｜ SPI = EV / PV',
      back: [
        'CV &gt; 0 成本节约，CV &lt; 0 成本超支；SV &gt; 0 进度超前，SV &lt; 0 进度落后。',
        'CPI &gt; 1：每花 1 元挣回超过 1 元的计划价值；SPI &gt; 1：进度超前。',
        'CV、SV 是金额（或价值单位），CPI、SPI 是无量纲比值。',
        '在 EVM 面板拖一拖当前期 PV / EV / AC，看红绿灯与结论怎么变。'
      ],
      trap: 'SV 是“价值”口径不是“天数”口径；CPI / SPI 只反映当前效率，不能单独拿来预测最终成本。'
    },
    {
      tag: 'EVM · 09', title: 'EAC 三口径 + TCPI：预算还够不够烧？',
      tease: 'EAC(CPI)=BAC/CPI 假设当前效率延续；EAC(计划单价)=AC+(BAC−EV) 假设剩余按原预算；复合法再乘 SPI。',
      formula: 'EAC = BAC/CPI ｜ EAC_plan = AC + (BAC−EV) ｜ EAC_comp = AC + (BAC−EV)/(CPI×SPI) ｜ TCPI = (BAC−EV)/(BAC−AC) ｜ VAC = BAC − EAC',
      back: [
        '<b>EAC · CPI 口径</b>：假设剩余工作按当前成本效率继续，最常用于预警。',
        '<b>EAC · 计划单价口径</b>：假设剩余工作回到原预算效率，偏乐观。',
        '<b>EAC · CPI×SPI 复合口径</b>：同时考虑成本与进度效率。',
        '<b>TCPI</b> = 完工所需效率：(BAC − EV) / (BAC − AC)；TCPI &gt; 1 意味着剩余工作必须比原计划更省更高效。',
        '<b>ETC</b> = EAC − AC；<b>VAC</b> = BAC − EAC，负值表示预计超支。'
      ],
      trap: '考试题要看清用哪一口径；三种 EAC 可能差很多。TCPI 分母 (BAC−AC) 趋于 0 时不可用或为负，要结合数据判断。'
    },
    {
      tag: 'PERT · 10', title: 'PERT 三点估计：给不确定性一个数字',
      tease: 'O 乐观、M 最可能、P 悲观：te=(O+4M+P)/6，方差 = ((P−O)/6)²。',
      formula: 'TE = (O + 4M + P) / 6 ｜ σ² = ((P − O) / 6)² ｜ Z = (D − TE) / σ ｜ 按期概率 = Φ(Z)',
      back: [
        '活动期望工期 te 是加权平均（最可能值权重 4）；方差衡量不确定性。',
        '项目方差 = 关键线路上各活动方差之和（关键线路固定假设），项目 σ = √方差。',
        '按期概率用正态近似：P(T ≤ D) = Φ((D − TE) / σ)；PERT 面板的仪表就是它。',
        '常见置信工期：80% ≈ TE + 0.84σ，90% ≈ TE + 1.28σ，95% ≈ TE + 1.64σ。',
        '实训楼 PERT 样例：7 项活动均带 O/M/P，TE ≈ 32.17 天，σ ≈ 2.91 天。'
      ],
      trap: 'σ 只累计关键线路上的方差；非关键活动方差再大也不直接进 σ；关键线路变化会改变 σ。PERT 概率是近似值，不是承诺。'
    }
  ];

  var QUIZ = [
    {
      question: '活动 B：ES = 4，EF = 9，LS = 6，LF = 11。它的总时差 TF 是多少？',
      options: ['0 天', '1 天', '2 天', '5 天'],
      answer: 2,
      explain: 'TF = LS − ES = 6 − 4 = 2 天（也等于 LF − EF = 11 − 9）。总时差是相对整条项目的缓冲，不是活动自己的工期。'
    },
    {
      question: '关键活动 C 延误 3 天，其他活动都不变。项目总工期会怎么变？',
      options: ['不变，会被时差吸收', '增加 3 天', '增加 2 天', '可能减少 3 天'],
      answer: 1,
      explain: '关键活动 TF = 0，延误 3 天全部顶到总工期上，总工期 +3 天。非关键活动才看 Δ 是否超过 TF。'
    },
    {
      question: '某项目第 5 月末：PV = 100 万元，EV = 90 万元，AC = 100 万元。下列说法正确的是？',
      options: ['CPI = 0.9，成本超支且进度落后', 'CPI = 1.0，成本刚好', 'SV = +10 万元，进度超前', 'SPI = 1.0，进度正常'],
      answer: 0,
      explain: 'CPI = EV / AC = 90 / 100 = 0.9（每花 1 元只挣回 0.9 元，成本超支）；SPI = EV / PV = 0.9（进度落后）；SV = 90 − 100 = −10 万元；CV = −10 万元。'
    },
    {
      question: '活动 A 工期 5 天，ES = 3；活动 B 与 A 为 SS 搭接、lag = 2。不考虑其他紧前活动，B 的最早开始 ES 是多少？',
      options: ['3 天', '5 天', '6 天', '7 天'],
      answer: 1,
      explain: 'SS 约束：ES_B ≥ ES_A + lag = 3 + 2 = 5 天。SS 约束的是开始时间；FS 才是等 A 完成（EF_A = 8）后才能开始。'
    },
    {
      question: '某活动 O = 2、M = 5、P = 14 天，三点估计的期望工期 te 是多少？',
      options: ['5 天', '6 天', '7 天', '8 天'],
      answer: 1,
      explain: 'te = (O + 4M + P) / 6 = (2 + 4×5 + 14) / 6 = 36 / 6 = 6 天。方差 σ² = ((P − O)/6)² = (12/6)² = 4，σ = 2 天。'
    }
  ];

  function renderLearnCards() {
    var el = $('#learnCards');
    if (!el) return;
    el.innerHTML = LEARN_CARDS.map(function (c, i) {
      var flipped = !!state.flipped[i];
      return '<div class="flip-card' + (flipped ? ' is-flipped' : '') + '" data-flip="' + i + '" tabindex="0" role="button" aria-pressed="' + (flipped ? 'true' : 'false') + '" aria-label="考点卡：' + esc(c.title) + '。点击或按回车翻面">' +
        '<div class="flip-inner">' +
        '<div class="flip-face flip-front">' +
        '<span class="card-tag">' + esc(c.tag) + '</span>' +
        '<h3 class="flip-title">' + esc(c.title) + '</h3>' +
        '<p class="flip-tease">' + esc(c.tease) + '</p>' +
        '<code class="flip-formula">' + esc(c.formula) + '</code>' +
        '<span class="flip-hint">翻开看公式与坑点</span>' +
        '</div>' +
        '<div class="flip-face flip-back">' +
        '<span class="card-tag">' + esc(c.tag) + ' · 背面</span>' +
        '<ul>' + c.back.map(function (b) { return '<li>' + b + '</li>'; }).join('') + '</ul>' +
        '<div class="flip-trap"><b>易错点：</b>' + c.trap + '</div>' +
        '</div>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function updateQuizScore() {
    var correct = 0, answered = 0;
    QUIZ.forEach(function (q, i) {
      var a = state.quizAnswers[i];
      if (a !== undefined && a !== null) {
        answered++;
        if (a === q.answer) correct++;
      }
    });
    var el = $('#quizScore');
    if (!el) return;
    var text = '答对 ' + correct + ' / ' + QUIZ.length;
    if (answered > 0 && answered < QUIZ.length) text += ' · 已答 ' + answered;
    if (answered === QUIZ.length) text += correct === QUIZ.length ? ' · 全对！' : ' · 复盘一下错题';
    el.textContent = text;
  }

  function renderQuiz() {
    var el = $('#quizList');
    if (!el) return;
    el.innerHTML = QUIZ.map(function (q, qi) {
      var ans = state.quizAnswers[qi];
      var answered = ans !== undefined && ans !== null;
      var ok = answered && ans === q.answer;
      var opts = q.options.map(function (opt, oi) {
        var cls = 'quiz-opt';
        if (answered) {
          if (oi === q.answer) cls += ' is-correct';
          else if (oi === ans) cls += ' is-wrong';
          else cls += ' is-dim';
        }
        return '<button type="button" class="' + cls + '" data-q="' + qi + '" data-opt="' + oi + '"' + (answered ? ' disabled' : '') + '>' +
          '<span class="opt-key">' + 'ABCD'[oi] + '</span><span>' + esc(opt) + '</span></button>';
      }).join('');
      return '<div class="quiz-item">' +
        '<p class="quiz-q"><span class="quiz-num">Q' + (qi + 1) + '</span><span>' + esc(q.question) + '</span></p>' +
        '<div class="quiz-opts">' + opts + '</div>' +
        '<div class="quiz-explain' + (answered ? ' show' : '') + (answered && !ok ? ' bad' : '') + '"><b>' + (ok ? '答对了。' : '再对一下：') + '</b>' + esc(q.explain) + '</div>' +
        '</div>';
    }).join('');
    updateQuizScore();
  }

  function renderLearn() {
    renderLearnCards();
    renderQuiz();
  }

  function toggleFlip(card) {
    if (!card) return;
    var i = Number(card.getAttribute('data-flip'));
    if (state.flipped[i]) delete state.flipped[i];
    else state.flipped[i] = true;
    card.classList.toggle('is-flipped', !!state.flipped[i]);
    card.setAttribute('aria-pressed', state.flipped[i] ? 'true' : 'false');
  }

  // -------------------------------------------------------------------------
  // 导出 / 复制
  // -------------------------------------------------------------------------
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  function copyCriticalPath() {
    if (!state.result) { toast('当前项目校验未通过，没有关键线路可复制'); return; }
    var r = state.result;
    var text = r.critical_path.join(' → ') + '（总工期 ' + fmtTrim(r.project_duration) + ' ' + r.unit + '）';
    copyText(text).then(function (ok) {
      toast(ok ? '关键线路已复制到剪贴板' : '复制失败，请手动选择关键线路文本');
    });
  }

  function exportMarkdown() {
    if (!state.result) { toast('当前项目校验未通过，先修好错误再导出'); return; }
    var delayChanges = activeDelayChanges();
    var evmForReport = null;
    if (state.sampleKey === 'residential_tower' && state.evmPresetKey === 'evm_sample' && !state.evmDirty) {
      evmForReport = state.evmData;
    }
    try {
      var md = E.markdownReport(state.project, evmForReport, delayChanges.length ? delayChanges : null);
      downloadFile(safeFileName(state.project.name || 'project') + '-report.md', md, 'text/markdown;charset=utf-8');
      var extra = [];
      if (evmForReport) extra.push('含 EVM 样例');
      if (delayChanges.length) extra.push('含延误 what-if');
      toast('Markdown 报告已导出' + (extra.length ? '（' + extra.join('、') + '）' : ''));
    } catch (err) {
      toast('导出失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  // -------------------------------------------------------------------------
  // 导航 / URL
  // -------------------------------------------------------------------------
  function syncUrl() {
    try {
      var params = new URLSearchParams(location.search);
      params.set('view', state.view);
      if (state.solo) params.set('solo', '1');
      else params.delete('solo');
      var qs = params.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    } catch (e) { /* file:// 或受限环境忽略 */ }
  }

  function setView(view, opts) {
    opts = opts || {};
    if (VIEWS.indexOf(view) < 0) view = 'cpm';
    state.view = view;
    VIEWS.forEach(function (v) {
      var sec = document.getElementById('view-' + v);
      if (sec) sec.hidden = v !== view;
      var btn = $('.nav-btn[data-view="' + v + '"]');
      if (btn) {
        btn.classList.toggle('active', v === view);
        if (v === view) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      }
    });
    hideTip();
    syncUrl();
    if (view === 'cpm') renderCPM();
    else if (view === 'evm') renderEVM();
    else if (view === 'pert') renderPERT();
    else if (view === 'learn') renderLearn();
    else if (view === 'project') { renderSampleCards(); updateProjectLive(); }
    if (!opts.noScroll) {
      try { window.scrollTo(0, 0); } catch (e) {}
    }
  }

  // -------------------------------------------------------------------------
  // 事件绑定
  // -------------------------------------------------------------------------
  function readFileInto(input, textarea) {
    var f = input.files && input.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      textarea.value = String(reader.result || '');
      input.value = '';
      toast('已读入 ' + f.name + '，记得点「校验并导入」');
    };
    reader.onerror = function () { toast('读取文件失败，请检查文件'); };
    reader.readAsText(f, 'utf-8');
  }

  function bindEvents() {
    // 导航
    var nav = $('#mainNav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-view]') : null;
        if (btn) setView(btn.getAttribute('data-view'));
      });
    }
    document.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('[data-goto]') : null;
      if (a) {
        setView(a.getAttribute('data-goto'));
        return;
      }
      var brand = e.target.closest ? e.target.closest('a.brand') : null;
      if (brand) {
        e.preventDefault();
        setView('cpm');
        try { window.scrollTo(0, 0); } catch (err) {}
      }
    });
    window.addEventListener('hashchange', function () {
      var h = (location.hash || '').replace(/^#\/?/, '').toLowerCase();
      if (VIEWS.indexOf(h) >= 0 && h !== state.view) setView(h, { noScroll: true });
    });

    // 项目页
    var sampleGrid = $('#sampleGrid');
    if (sampleGrid) {
      sampleGrid.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        var key = btn.getAttribute('data-key');
        if (action === 'load-sample') {
          if (key === 'evm_sample') {
            loadEvmPreset('evm_sample');
            setView('evm');
          } else {
            loadProjectSample(key);
          }
        } else if (action === 'view-sample') {
          loadProjectSample(key);
          setView('cpm');
        } else if (action === 'load-pert') {
          loadProjectSample(key);
          setView('pert');
        }
      });
    }
    var btnExportJson = $('#btnExportJson');
    if (btnExportJson) btnExportJson.addEventListener('click', exportProjectJson);
    var btnResetSample = $('#btnResetSample');
    if (btnResetSample) {
      btnResetSample.addEventListener('click', function () {
        loadProjectSample(state.sampleKey || 'residential_tower');
      });
    }
    var btnAddActivity = $('#btnAddActivity');
    if (btnAddActivity) btnAddActivity.addEventListener('click', addActivity);
    var fileInput = $('#fileInput');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        readFileInto(fileInput, $('#importText'));
      });
    }
    var btnImportApply = $('#btnImportApply');
    if (btnImportApply) btnImportApply.addEventListener('click', applyProjectImport);
    var nameInput = $('#projectNameInput');
    if (nameInput) {
      nameInput.addEventListener('input', function (e) {
        state.project.name = e.target.value;
        refreshAfterEdit();
      });
    }
    var unitInput = $('#projectUnitInput');
    if (unitInput) {
      unitInput.addEventListener('input', function (e) {
        state.project.unit = e.target.value;
        refreshAfterEdit();
      });
    }
    var activityTbody = $('#activityTbody');
    if (activityTbody) {
      activityTbody.addEventListener('input', onActivityInput);
      activityTbody.addEventListener('change', onActivityChange);
      activityTbody.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-action="del-activity"]') : null;
        if (btn) deleteActivity(btn.getAttribute('data-id'));
      });
    }

    // CPM 页
    var btnExportMd = $('#btnExportMd');
    if (btnExportMd) btnExportMd.addEventListener('click', exportMarkdown);
    var btnCopyPath = $('#btnCopyPath');
    if (btnCopyPath) btnCopyPath.addEventListener('click', copyCriticalPath);
    var viewCpm = $('#view-cpm');
    if (viewCpm) {
      viewCpm.addEventListener('click', function (e) {
        var sel = e.target.closest ? e.target.closest('[data-select-id]') : null;
        if (sel) { e.preventDefault(); selectActivity(sel.getAttribute('data-select-id')); return; }
        var sortBtn = e.target.closest ? e.target.closest('[data-sort-key]') : null;
        if (sortBtn) { toggleSort(sortBtn.getAttribute('data-sort-key')); return; }
        var presetBtn = e.target.closest ? e.target.closest('[data-delay-preset]') : null;
        if (presetBtn) { applyDelayPreset(Number(presetBtn.getAttribute('data-delay-preset'))); return; }
        var stepBtn = e.target.closest ? e.target.closest('[data-delay-step]') : null;
        if (stepBtn) {
          var row = stepBtn.closest('.delay-row');
          if (!row) return;
          var id = row.getAttribute('data-delay-id');
          var delta = Number(stepBtn.getAttribute('data-delay-step'));
          state.delay[id] = clamp(getDelay(id) + delta, 0, 10);
          updateDelayRows();
          renderDelayOutputs();
          return;
        }
      });
    }
    var detailBody = $('#detailBody');
    if (detailBody) {
      detailBody.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var tr = e.target.closest ? e.target.closest('tr[data-select-id]') : null;
        if (tr) { e.preventDefault(); selectActivity(tr.getAttribute('data-select-id')); }
      });
    }
    var ganttWrap = $('#ganttWrap');
    if (ganttWrap) {
      ganttWrap.addEventListener('mousemove', ganttTipFromEvent);
      ganttWrap.addEventListener('mouseleave', hideTip);
      ganttWrap.addEventListener('click', function (e) {
        var el = e.target.closest ? e.target.closest('[data-id], .gantt-row') : null;
        if (!el) return;
        var id = el.getAttribute('data-id') || el.getAttribute('data-row-id');
        if (id) selectActivity(id);
      });
    }
    var delayControls = $('#delayControls');
    if (delayControls) {
      delayControls.addEventListener('input', function (e) {
        var t = e.target;
        if (!t.classList || !t.classList.contains('delay-range')) return;
        var id = t.getAttribute('data-delay-id');
        if (!id) return;
        state.delay[id] = clamp(Math.round(Number(t.value) || 0), 0, 10);
        updateDelayRows();
        renderDelayOutputs();
      });
    }
    var btnDelayReset = $('#btnDelayReset');
    if (btnDelayReset) btnDelayReset.addEventListener('click', resetDelay);

    // EVM 页
    var evmPresets = $('#evmPresets');
    if (evmPresets) {
      evmPresets.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-evm-preset]') : null;
        if (btn) loadEvmPreset(btn.getAttribute('data-evm-preset'));
      });
    }
    var evmEditor = $('#evmEditor');
    if (evmEditor) {
      evmEditor.addEventListener('input', evmEditInput);
      evmEditor.addEventListener('change', evmEditChange);
      evmEditor.addEventListener('click', evmEditClick);
    }
    var evmChart = $('#evmChart');
    if (evmChart) {
      evmChart.addEventListener('mousemove', function (e) {
        var dot = e.target && e.target.closest ? e.target.closest('[data-ev-index]') : null;
        if (!dot || !state.evmResult) { hideTip(); return; }
        var idx = Number(dot.getAttribute('data-ev-index'));
        var p = state.evmResult.series[idx];
        if (!p) { hideTip(); return; }
        showTip(
          '<b>' + esc(p.label) + '</b>' +
          '<div class="tip-grid">' +
          '<span>PV 计划价值</span><span>' + fmtMoney(p.pv) + '</span>' +
          '<span>EV 挣值</span><span>' + fmtMoney(p.ev) + '</span>' +
          '<span>AC 实际成本</span><span>' + fmtMoney(p.ac) + '</span>' +
          '<span>CV 成本偏差</span><span>' + fmtSigned(p.cv) + '</span>' +
          '<span>SV 进度偏差</span><span>' + fmtSigned(p.sv) + '</span>' +
          '<span>CPI</span><span>' + fmtRatio(p.cpi, 3) + '</span>' +
          '<span>SPI</span><span>' + fmtRatio(p.spi, 3) + '</span>' +
          '</div>',
          e.clientX, e.clientY
        );
      });
      evmChart.addEventListener('mouseleave', hideTip);
    }
    var evmFileInput = $('#evmFileInput');
    if (evmFileInput) {
      evmFileInput.addEventListener('change', function () {
        readFileInto(evmFileInput, $('#evmImportText'));
      });
    }
    var btnEvmImportApply = $('#btnEvmImportApply');
    if (btnEvmImportApply) btnEvmImportApply.addEventListener('click', applyEvmImport);

    // PERT 页
    var btnLoadPertSample = $('#btnLoadPertSample');
    if (btnLoadPertSample) {
      btnLoadPertSample.addEventListener('click', function () {
        loadProjectSample('school_library_pert');
        toast('已加载实训楼 PERT 样例（7 项活动均带 O / M / P 三点估计）');
      });
    }
    var viewPert = $('#view-pert');
    if (viewPert) {
      viewPert.addEventListener('click', function (e) {
        var actBtn = e.target.closest ? e.target.closest('[data-pert-action]') : null;
        if (actBtn) { onPertAction(actBtn.getAttribute('data-pert-action')); return; }
        var pctBtn = e.target.closest ? e.target.closest('[data-deadline-percentile]') : null;
        if (pctBtn) {
          if (!state.pertResult) return;
          var key = pctBtn.getAttribute('data-deadline-percentile');
          var v = state.pertResult.percentiles ? state.pertResult.percentiles[key] : null;
          if (v !== null && v !== undefined) setPertDeadline(v, true);
          return;
        }
        var quick = e.target.closest ? e.target.closest('[data-quick-k]') : null;
        if (quick) {
          if (!state.pertResult) return;
          var k = Number(quick.getAttribute('data-quick-k'));
          var baseRes = state.pertResult;
          var sigma = baseRes.sigma;
          var expected = baseRes.expected_duration;
          var span = sigma > 1e-9 ? sigma * 3 : Math.max(5, Math.ceil(expected * 0.15));
          var step = sigma > 1e-9 ? sigma : span / 3;
          setPertDeadline(expected + k * step, true);
          return;
        }
      });
    }
    var pertGaugeCard = $('#pertGaugeCard');
    if (pertGaugeCard) {
      pertGaugeCard.addEventListener('input', function (e) {
        var t = e.target;
        if (t && t.id === 'pertDeadlineRange') {
          setPertDeadline(Number(t.value), false);
        }
      });
      pertGaugeCard.addEventListener('change', function (e) {
        var t = e.target;
        if (t && t.id === 'pertDeadlineInput') {
          var v = Number(t.value);
          if (t.value.trim() === '' || !isFinite(v)) { renderPERT(); toast('请输入有效的截止工期'); return; }
          setPertDeadline(v, true);
        }
      });
    }
    var pertBodyTbody = $('#pertBodyTbody');
    if (pertBodyTbody) {
      pertBodyTbody.addEventListener('change', function (e) {
        var t = e.target;
        if (!t.classList || !t.classList.contains('pert-input')) return;
        var id = t.getAttribute('data-id');
        var field = t.getAttribute('data-pert-field');
        var act = findActivity(id);
        if (!act) return;
        var raw = String(t.value).trim();
        if (raw === '') {
          setPertValue(act, field, null);
        } else {
          var v = Number(raw);
          if (!isFinite(v)) { toast('请输入数字'); renderPERT(); return; }
          setPertValue(act, field, v);
        }
        refreshAfterEdit();
      });
    }

    // 学习页
    var learnCards = $('#learnCards');
    if (learnCards) {
      learnCards.addEventListener('click', function (e) {
        var card = e.target.closest ? e.target.closest('.flip-card') : null;
        if (card) toggleFlip(card);
      });
      learnCards.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var card = e.target.closest ? e.target.closest('.flip-card') : null;
        if (card) { e.preventDefault(); toggleFlip(card); }
      });
    }
    var quizList = $('#quizList');
    if (quizList) {
      quizList.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('.quiz-opt') : null;
        if (!btn || btn.disabled) return;
        var qi = Number(btn.getAttribute('data-q'));
        var oi = Number(btn.getAttribute('data-opt'));
        var prev = state.quizAnswers[qi];
        if (prev !== undefined && prev !== null) return;
        state.quizAnswers[qi] = oi;
        renderQuiz();
      });
    }
  }

  // -------------------------------------------------------------------------
  // 初始化
  // -------------------------------------------------------------------------
  function init() {
    var params = new URLSearchParams(location.search);
    state.solo = params.get('solo') === '1';
    if (state.solo) document.body.classList.add('solo');

    var view = (params.get('view') || '').toLowerCase();
    if (VIEWS.indexOf(view) < 0) {
      var h = (location.hash || '').replace(/^#\/?/, '').toLowerCase();
      view = VIEWS.indexOf(h) >= 0 ? h : 'cpm';
    }

    // 默认 EVM 数据（内置样例）
    state.evmPresetKey = 'evm_sample';
    state.evmData = clone(E.SAMPLES.evm_sample);
    state.evmEditIndex = state.evmData.periods.length - 1;
    state.evmDirty = false;

    var sampleParam = (params.get('sample') || '').toLowerCase();
    if (sampleParam === 'evm_fitout' || sampleParam === 'evm_road') {
      state.evmPresetKey = sampleParam;
      state.evmData = evmPresetData(sampleParam);
      state.evmEditIndex = state.evmData.periods.length - 1;
    }
    var evmInit = tryComputeEvm();
    if (evmInit.ok) { state.evmResult = evmInit.result; state.evmError = null; }
    else { state.evmResult = null; state.evmError = evmInit.error; }

    bindEvents();

    var projKeys = ['residential_tower', 'interior_fitout', 'school_library_pert'];
    var projKey = projKeys.indexOf(sampleParam) >= 0 ? sampleParam : 'residential_tower';
    loadProjectSample(projKey, { silent: true });

    renderEVM();
    renderLearn();
    setView(view, { noScroll: true });

    // 首次加载后，如果 URL 指定了 sample 且没指定 view，则按样例类型给一个合理视图
    if (!params.get('view') && sampleParam) {
      if (sampleParam === 'evm_sample' || sampleParam === 'evm_fitout' || sampleParam === 'evm_road') setView('evm', { noScroll: true });
      else if (sampleParam === 'school_library_pert') setView('pert', { noScroll: true });
      else if (sampleParam === 'interior_fitout' || sampleParam === 'residential_tower') setView('cpm', { noScroll: true });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
