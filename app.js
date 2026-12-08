/**
 * 应用入口：状态管理、路由、事件绑定、导入导出、弹窗。
 * 浏览器全局：window.ODApp
 */
(function (root) {
  'use strict';

  const U = root.ODUtil;
  const C = root.ODCalc;
  const S = root.ODStore;
  const UI = root.ODUI;
  const CONFIG = root.OD_CONFIG;

  const appEl = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const modalRoot = document.getElementById('modal-root');

  const state = {
    offers: [],
    settings: S.defaultSettings(),
    ui: {
      view: 'list',          // list | detail | editor | compare | settings
      editingId: null,
      compareMode: 'first',  // first | avg | four
      scenario: 'neutral',   // pessimistic | neutral | optimistic
      weights: null,         // 决策分析权重（null = 用默认值）
      sortKey: 'grossTotal',
      sortDir: 'desc'
    }
  };

  // 数据存放位置：'server' = data/state.json（serve.py），'local' = 浏览器 localStorage
  let storageMode = 'local';
  let dataPath = '';

  // 首次渲染不用视图过渡，避免首屏依赖 transition 的异步提交
  let transitionsEnabled = false;
  let saveTimer = null;
  let storageWarned = false;
  let toastTimer = null;

  /* ---------------------------- 主题 ---------------------------- */

  const THEME_KEY = 'offer-dashboard.theme';
  const THEMES = [
    { id: 'system', label: '系统', icon: '◐' },
    { id: 'light', label: '浅色', icon: '☀︎' },
    { id: 'dark', label: '深色', icon: '☾' }
  ];

  function readTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (THEMES.some(function (t) { return t.id === saved; })) return saved;
    } catch (error) { /* 忽略 */ }
    return 'system';
  }

  function applyTheme(id) {
    const meta = THEMES.filter(function (t) { return t.id === id; })[0] || THEMES[0];
    // 交给 color-scheme + light-dark() 决定实际颜色，这里只声明偏好
    if (meta.id === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', meta.id);

    const btn = document.getElementById('btn-theme');
    if (btn) {
      const icon = btn.querySelector('.theme-icon');
      const label = btn.querySelector('.theme-label');
      if (icon) icon.textContent = meta.icon;
      if (label) label.textContent = meta.label;
      btn.setAttribute('aria-label', '切换主题，当前：' + meta.label);
    }
    try { localStorage.setItem(THEME_KEY, meta.id); } catch (error) { /* 忽略 */ }
  }

  function cycleTheme() {
    const current = readTheme();
    const index = THEMES.findIndex(function (t) { return t.id === current; });
    applyTheme(THEMES[(index + 1) % THEMES.length].id);
  }

  /* ---------------------------- 持久化 ---------------------------- */

  function markDirty() {
    setSaveStatus('保存中…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(doSave, 250);
  }

  function doSave() {
    clearTimeout(saveTimer);
    saveTimer = null;

    // 浏览器本地始终写一份，作为离线 / 服务未启动时的兜底
    const result = S.save(state);
    if (!result.ok && !storageWarned) {
      storageWarned = true;
      toast('浏览器存储不可用，数据将只写入本地文件');
    }

    if (storageMode !== 'server') {
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setSaveStatus(result.ok ? '已保存 · 浏览器本地 ' + time : '保存失败', result.ok);
      return;
    }

    S.saveServer(state).then(function (saved) {
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      if (saved.ok) {
        dataPath = saved.path || dataPath;
        setSaveStatus('已保存 · data/state.json ' + time);
      } else {
        storageMode = 'local';
        setSaveStatus('已保存 · 浏览器本地 ' + time + '（本地文件写入失败）', true);
        toast('写入 data/state.json 失败，已回退到浏览器存储');
      }
    });
  }

  function persistNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    S.save(state);
    if (storageMode === 'server') S.saveServer(state);
  }

  function setSaveStatus(text, ok) {
    const el = document.getElementById('save-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-error', ok === false);
  }

  /* ---------------------------- 路由与渲染 ---------------------------- */

  function render(scrollToTop) {
    const paint = function () {
      const offer = getEditingOffer();
      let html = '';

      if (state.ui.view === 'editor' && offer) {
        html = UI.editorView(offer, C.computeOffer(offer, state.settings), state);
      } else if (state.ui.view === 'detail' && offer) {
        html = UI.detailView(offer, C.computeOffer(offer, state.settings), state.settings, state);
      } else if (state.ui.view === 'compare') {
        html = UI.compareView(state);
      } else if (state.ui.view === 'insight') {
        html = UI.insightView(state);
      } else if (state.ui.view === 'settings') {
        html = UI.settingsView(state);
      } else {
        state.ui.view = 'list';
        state.ui.editingId = null;
        html = UI.listView(state);
      }

      appEl.innerHTML = html;
      updateTabs();

      if (state.ui.view === 'editor' && offer) {
        UI.updateConditionals(offer);
        setSaveStatus('已保存');
      }

      if (scrollToTop !== false) window.scrollTo(0, 0);
    };

    // 同文档视图过渡：让列表 / 详情切换更顺滑（尊重减少动效偏好）
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (transitionsEnabled && typeof document.startViewTransition === 'function' && !reduceMotion) {
      try {
        document.startViewTransition(paint);
        return;
      } catch (error) { /* 回退到同步渲染 */ }
    }
    paint();
  }

  function updateTabs() {
    document.querySelectorAll('.tabs [data-tab]').forEach(function (btn) {
      const tab = btn.getAttribute('data-tab');
      const active = tab === 'list'
        ? ['list', 'detail', 'editor'].indexOf(state.ui.view) >= 0
        : state.ui.view === tab;
      btn.classList.toggle('active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
  }

  function getEditingOffer() {
    if (!state.ui.editingId) return null;
    return state.offers.filter(function (o) { return o.id === state.ui.editingId; })[0] || null;
  }

  function findOffer(id) {
    return state.offers.filter(function (o) { return o.id === id; })[0] || null;
  }

  function navigate(view, options) {
    const opts = options || {};
    persistNow();
    state.ui.view = view;
    if (view === 'editor' || view === 'detail') {
      state.ui.editingId = opts.id || state.ui.editingId;
    } else {
      state.ui.editingId = null;
    }
    render(opts.scroll !== false);
  }

  /** 编辑时只刷新摘要，避免输入框失去焦点 */
  function refreshLive() {
    const offer = getEditingOffer();
    if (!offer) return;
    const calc = C.computeOffer(offer, state.settings);
    const live = document.getElementById('live-strip');
    if (live) live.innerHTML = UI.liveStripHTML(calc);
    const aside = document.getElementById('editor-aside');
    if (aside) aside.innerHTML = UI.summaryHTML(calc, offer);
  }

  /* ---------------------------- Offer 操作 ---------------------------- */

  function addOffer() {
    persistNow();
    const offer = S.createOffer({
      company: '',
      title: '',
      comp: { monthlyBase: 20000 }
    });
    state.offers.unshift(offer);
    state.ui.view = 'editor';
    state.ui.editingId = offer.id;
    persistNow();
    render();
    const input = document.querySelector('[data-path="company"]');
    if (input) input.focus();
  }

  function loadSample() {
    persistNow();
    const sample = S.sampleOffer();
    state.offers.unshift(sample);
    state.ui.view = 'list';
    state.ui.editingId = null;
    persistNow();
    render();
    toast('已载入示例 offer，可随时删除');
  }

  function duplicateOffer(id) {
    const source = findOffer(id);
    if (!source) return;
    persistNow();
    const copy = U.deepClone(source);
    copy.id = U.uid('offer');
    copy.company = (source.company || '未命名公司') + '（副本）';
    copy.isSample = false;
    copy.createdAt = new Date().toISOString();
    copy.updatedAt = copy.createdAt;
    state.offers.unshift(copy);
    state.ui.view = 'editor';
    state.ui.editingId = copy.id;
    persistNow();
    render();
    toast('已复制一份 offer');
  }

  function deleteOffer(id) {
    const offer = findOffer(id);
    if (!offer) return;
    openModal({
      title: '删除 Offer',
      message: '确定删除「<b>' + U.escape(offer.company || '未命名公司') + '</b>」？此操作不可撤销。',
      confirmLabel: '删除',
      danger: true,
      onConfirm: function () {
        state.offers = state.offers.filter(function (o) { return o.id !== id; });
        if (state.ui.editingId === id) {
          state.ui.view = 'list';
          state.ui.editingId = null;
        }
        persistNow();
        render();
        toast('已删除');
      }
    });
  }

  /* ---------------------------- 导入 / 导出 ---------------------------- */

  function exportJson() {
    persistNow();
    const payload = S.exportPayload(state);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = 'offer-dashboard-' + stamp + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('已导出 JSON 备份');
  }

  function pickImportFile() {
    const input = document.getElementById('import-file');
    if (input) input.click();
  }

  function onFilePicked(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function () {
      let parsed;
      try {
        parsed = S.parseImport(String(reader.result || ''));
      } catch (error) {
        toast('导入失败：' + error.message);
        return;
      }
      openModal({
        title: '导入数据',
        message: '将导入 <b>' + parsed.offers.length + '</b> 份 offer，并覆盖当前 <b>' +
          state.offers.length + '</b> 份数据。此操作不可撤销，建议先导出备份。',
        confirmLabel: '覆盖导入',
        danger: true,
        onConfirm: function () {
          state.offers = parsed.offers;
          if (parsed.settings) state.settings = parsed.settings;
          state.ui.view = 'list';
          state.ui.editingId = null;
          persistNow();
          render();
          toast('已导入 ' + parsed.offers.length + ' 份 offer');
        }
      });
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file, 'utf-8');
  }

  function resetAll() {
    openModal({
      title: '清空全部数据',
      message: '将删除所有 offer 和自定义设置，且无法恢复。建议先导出 JSON 备份。<br>' +
        '请在下方输入「<b>清空</b>」确认。',
      confirmLabel: '清空全部',
      danger: true,
      requireText: '清空',
      onConfirm: function () {
        state.offers = [];
        state.settings = S.defaultSettings();
        state.ui.view = 'list';
        state.ui.editingId = null;
        S.clearStorage();
        persistNow();
        render();
        toast('已清空全部数据');
      }
    });
  }

  /* ---------------------------- 表单事件 ---------------------------- */

  function onFormInput(event) {
    const el = event.target.closest('[data-path]');
    if (!el) return;

    // 下拉框在部分浏览器会同时触发 input + change，交给 change 处理一次
    if (event.type === 'input' && el.tagName === 'SELECT') return;

    const path = el.dataset.path;
    if (path.indexOf('ui.weights.') === 0) {
      const key = path.split('.')[2];
      if (!state.ui.weights) state.ui.weights = root.ODInsight ? root.ODInsight.defaultWeights() : {};
      state.ui.weights[key] = U.num(el.value);
      const label = document.querySelector('[data-weight-for="' + key + '"]');
      if (label) label.textContent = Math.round(U.num(el.value)) + '%';
      if (event.type === 'change') render(false);
      return;
    }
    if (path.indexOf('settings.') === 0) {
      handleSettingInput(el, path);
      return;
    }

    const offer = getEditingOffer();
    if (!offer) return;

    let value;
    if (el.dataset.kind === 'bool') {
      value = el.checked;
    } else if (el.dataset.kind === 'number') {
      const raw = el.value.trim();
      value = raw === '' ? 0 : U.num(raw);
    } else {
      value = el.value;
    }

    U.setPath(offer, path, value);
    offer.updatedAt = new Date().toISOString();
    UI.updateConditionals(offer);
    markDirty();
    refreshLive();
  }

  function handleSettingInput(el, path) {
    const key = path.split('.')[1];

    if (el.dataset.kind === 'number') {
      const raw = el.value.trim();
      let value = raw === '' ? null : U.num(raw);
      if (key !== 'baseMin' && key !== 'baseMax') {
        value = Math.max(0, value || 0);
      } else if (value !== null) {
        value = Math.max(0, value);
      }
      state.settings[key] = value;

      // 手动改上下限时，预设切回「自定义」
      if (key === 'baseMin' || key === 'baseMax') {
        state.settings.basePreset = 'custom';
        const presetSelect = document.querySelector('[data-path="settings.basePreset"]');
        if (presetSelect) presetSelect.value = 'custom';
      }
    } else {
      // 布尔型设置用 select 存 "true"/"false"，这里转回布尔
      state.settings[key] = el.value === 'true' ? true : el.value === 'false' ? false : el.value;
      if (key === 'basePreset') {
        const preset = CONFIG.basePresets.filter(function (p) { return p.id === el.value; })[0];
        if (preset) {
          state.settings.baseMin = preset.min;
          state.settings.baseMax = preset.max;
        }
        markDirty();
        render(false);
        return;
      }
    }

    markDirty();
  }

  /** 数字输入框聚焦时去掉千分位并全选，方便直接覆盖 */
  function onNumberFocus(event) {
    const el = event.target.closest('input[data-kind="number"]');
    if (!el) return;
    el.value = el.value.replace(/,/g, '');
    if (!el.dataset.path || el.dataset.path.indexOf('settings.') !== 0) el.select();
  }

  /** 失焦时格式化千分位，并对少数字段做下限修正 */
  function onNumberBlur(event) {
    const el = event.target.closest('input[data-kind="number"]');
    if (!el) return;
    const path = el.dataset.path || '';

    if (path.indexOf('settings.') === 0) {
      if (el.value.trim() === '') {
        el.value = '';
        return;
      }
      const value = Math.max(0, U.num(el.value));
      el.value = U.fmtInputNum(value);
      state.settings[path.split('.')[1]] = value;
      markDirty();
      return;
    }

    const offer = getEditingOffer();
    if (!offer) return;

    let value = Math.max(0, U.num(el.value));
    const minAttr = el.getAttribute('data-min');
    const min = minAttr === null || minAttr === '' ? null : U.num(minAttr);
    if (min !== null && value < min) value = min;
    el.value = U.fmtInputNum(value);

    if (U.num(U.getPath(offer, path)) !== value) {
      U.setPath(offer, path, value);
      offer.updatedAt = new Date().toISOString();
      markDirty();
      refreshLive();
    }
  }

  /** 按授予年限均分归属比例（第 4 年后按 0） */
  function evenVesting() {
    const offer = getEditingOffer();
    if (!offer) return;
    const years = Math.max(1, Math.round(U.num(offer.comp.equityYears, 4)));
    const slots = Math.min(4, years);
    const base = Math.floor(10000 / slots) / 100;
    const vesting = [0, 1, 2, 3].map(function (i) { return i < slots ? base : 0; });
    vesting[slots - 1] = Math.round((100 - base * (slots - 1)) * 100) / 100;
    offer.comp.vesting = vesting;
    offer.updatedAt = new Date().toISOString();
    persistNow();
    render(false);
    toast('已按授予年限均分归属比例');
  }

  function onSortChange(event) {
    if (event.target.id !== 'compare-sort') return;
    state.ui.sortKey = event.target.value;
    // 个税、个人五险一金越低越好，默认升序；其余默认降序
    state.ui.sortDir = ['personalInsurance', 'totalTax'].indexOf(state.ui.sortKey) >= 0 ? 'asc' : 'desc';
    render(false);
  }

  /* ---------------------------- 弹窗与提示 ---------------------------- */

  /**
   * 模态框：使用原生 <dialog>，焦点约束、Esc、::backdrop、焦点归位都由浏览器负责。
   * 不在弹窗上加 role="dialog" / aria-modal，原生元素已经具备。
   */
  function openModal(options) {
    const opts = options || {};
    const dialog = document.createElement('dialog');
    dialog.className = 'modal';
    dialog.setAttribute('aria-labelledby', 'modal-title');

    dialog.innerHTML = '<form method="dialog" class="modal-form">' +
      '<h2 id="modal-title" class="modal-title">' + U.escape(opts.title || '确认') + '</h2>' +
      '<div class="modal-message">' + (opts.message || '') + '</div>' +
      (opts.requireText
        ? '<label class="modal-input"><span>请输入「' + U.escape(opts.requireText) + '」确认</span>' +
          '<input class="input" id="modal-confirm-text" type="text" autocomplete="off" ' +
          'placeholder="' + U.escape(opts.requireText) + '"></label>'
        : '') +
      '<div class="modal-actions">' +
      '<button type="button" class="btn ghost" data-modal="cancel"' +
      (opts.requireText ? '' : ' autofocus') + '>取消</button>' +
      '<button type="button" class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-modal="confirm"' +
      (opts.requireText ? ' disabled' : '') + '>' + U.escape(opts.confirmLabel || '确定') + '</button>' +
      '</div></form>';

    modalRoot.appendChild(dialog);

    const confirmBtn = dialog.querySelector('[data-modal="confirm"]');
    const cancelBtn = dialog.querySelector('[data-modal="cancel"]');
    const textInput = dialog.querySelector('#modal-confirm-text');
    let closed = false;

    function closeDialog(confirmed) {
      if (closed) return;
      closed = true;
      const ok = confirmed && !confirmBtn.disabled;
      if (dialog.open) dialog.close();
      dialog.remove();
      document.documentElement.classList.remove('modal-open');
      if (ok && typeof opts.onConfirm === 'function') opts.onConfirm();
    }

    if (textInput) {
      textInput.addEventListener('input', function () {
        confirmBtn.disabled = textInput.value.trim() !== opts.requireText;
      });
      textInput.focus();
    }

    confirmBtn.addEventListener('click', function () { closeDialog(true); });
    cancelBtn.addEventListener('click', function () { closeDialog(false); });

    // Esc / 返回手势：浏览器会触发 cancel，阻止默认关闭后自己收尾（保证回调只跑一次）
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      closeDialog(false);
    });

    // 点击遮罩关闭
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDialog(false);
    });

    // 输入框里按回车 = 确认（未通过校验时忽略）
    dialog.querySelector('form').addEventListener('submit', function (event) {
      event.preventDefault();
      if (!confirmBtn.disabled) closeDialog(true);
    });

    document.documentElement.classList.add('modal-open');
    dialog.showModal();
  }

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    if (typeof document.ariaNotify === 'function') {
      try { document.ariaNotify(message); } catch (_e) { /* 忽略不支持的环境 */ }
    }
    if (typeof toastEl.showPopover === 'function') {
      try {
        if (!toastEl.matches(':popover-open')) toastEl.showPopover();
      } catch (_e) { /* 忽略不支持的环境 */ }
    }
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
      if (typeof toastEl.hidePopover === 'function') {
        try {
          if (toastEl.matches(':popover-open')) toastEl.hidePopover();
        } catch (_e) { /* 忽略 */ }
      }
    }, 2600);
  }

  /* ---------------------------- 事件绑定 ---------------------------- */

  function bindEvents() {
    // 顶部按钮
    document.getElementById('btn-add').addEventListener('click', addOffer);
    document.getElementById('btn-export').addEventListener('click', exportJson);
    document.getElementById('btn-import').addEventListener('click', pickImportFile);
    document.getElementById('import-file').addEventListener('change', onFilePicked);
    document.getElementById('btn-theme').addEventListener('click', cycleTheme);

    // 视图内的通用点击事件
    appEl.addEventListener('click', function (event) {
      const target = event.target.closest('[data-action]');
      if (!target) return;
      const action = target.getAttribute('data-action');
      const id = target.getAttribute('data-id');

      switch (action) {
        case 'add': addOffer(); break;
        case 'load-sample': loadSample(); break;
        case 'open-detail': navigate('detail', { id: id }); break;
        case 'edit': navigate('editor', { id: id }); break;
        case 'duplicate': duplicateOffer(id); break;
        case 'delete': deleteOffer(id); break;
        case 'back': navigate('list'); break;
        case 'tab':
          navigate(target.getAttribute('data-tab'));
          break;
        case 'compare-mode': {
          const mode = target.getAttribute('data-mode');
          state.ui.compareMode = mode;
          // 「4 年累计」模式下没有 4 年累计这一行，避免排序键失效
          if (mode === 'four' && state.ui.sortKey === 'fourYearGross') {
            state.ui.sortKey = 'grossTotal';
          }
          render(false);
          break;
        }
        case 'scenario': {
          state.ui.scenario = target.getAttribute('data-scenario') || 'neutral';
          render(false);
          break;
        }
        case 'even-vesting':
          evenVesting();
          break;
        case 'reset-weights':
          state.ui.weights = null;
          render(false);
          toast('已恢复默认权重');
          break;
        case 'toggle-sort-dir':
          state.ui.sortDir = state.ui.sortDir === 'asc' ? 'desc' : 'asc';
          render(false);
          break;
        case 'export': exportJson(); break;
        case 'import': pickImportFile(); break;
        case 'reset-all': resetAll(); break;
        default: break;
      }
    });

    appEl.addEventListener('input', onFormInput);
    appEl.addEventListener('change', function (event) {
      if (event.target.id === 'compare-sort') {
        onSortChange(event);
        return;
      }
      onFormInput(event);
    });
    appEl.addEventListener('focusin', onNumberFocus);
    appEl.addEventListener('focusout', onNumberBlur);

    // 在表单里按回车不要提交 / 刷新页面
    appEl.addEventListener('submit', function (event) { event.preventDefault(); });

    // 顶部 tab（index.html 中）
    document.querySelector('.tabs').addEventListener('click', function (event) {
      const btn = event.target.closest('[data-tab]');
      if (!btn) return;
      navigate(btn.getAttribute('data-tab'));
    });

    // 离开页面前兜底保存
    window.addEventListener('beforeunload', function () { S.save(state); });
    window.addEventListener('pagehide', function () { S.save(state); });
  }

  /* ---------------------------- 启动 ---------------------------- */

  function setStorageMeta(mode, path) {
    storageMode = mode;
    if (path) dataPath = path;
    state.ui.storageMode = mode;
    state.ui.dataPath = dataPath;
  }

  function init() {
    applyTheme(readTheme());
    if (root.ODInsight && !state.ui.weights) state.ui.weights = root.ODInsight.defaultWeights();

    // 先用浏览器缓存立即渲染，避免白屏
    const loaded = S.load();
    state.offers = loaded.offers;
    state.settings = loaded.settings;

    bindEvents();
    render();
    transitionsEnabled = true;

    if (loaded.corrupted) {
      toast('浏览器缓存损坏，已载入示例；本地文件优先');
    }

    // 再尝试读取本地文件（serve.py），文件存在时以文件为准
    S.loadServer().then(function (remote) {
      if (!remote.available) {
        setStorageMeta('local', '');
        setSaveStatus('已保存 · 浏览器本地');
        return;
      }

      const remoteData = remote.data;
      const localSavedAt = loaded.savedAt || '';
      const remoteSavedAt = (remoteData && remoteData.savedAt) || '';

      // 以「更新时间更晚」的一方为准；时间相同或文件为空时优先本地，避免覆盖刚录的数据
      const preferLocal = !remoteData ||
        remoteData.offers.length === 0 ||
        (localSavedAt && localSavedAt > remoteSavedAt);

      if (!preferLocal) {
        const changed = JSON.stringify(remoteData.offers) !== JSON.stringify(state.offers);
        state.offers = remoteData.offers;
        state.settings = remoteData.settings;
        setStorageMeta('server', remote.path);
        if (changed) render(false);
        setSaveStatus('已读取 data/state.json');
        return;
      }

      // 本地更新（或文件还不存在）：把浏览器里的数据写入本地文件
      setStorageMeta('server', remote.path);
      S.saveServer(state).then(function (saved) {
        setSaveStatus(saved.ok ? '已写入 data/state.json' : '已保存 · 浏览器本地');
        if (!saved.ok) setStorageMeta('local', '');
      });
    });
  }

  root.ODApp = {
    state: state,
    render: render,
    addOffer: addOffer,
    storageInfo: function () {
      return { mode: storageMode, path: dataPath };
    }
  };

  init();
})(typeof globalThis !== 'undefined' ? globalThis : this);
