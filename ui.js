/**
 * 渲染层：所有 HTML 生成函数（纯字符串拼接，不依赖框架）。
 * 浏览器全局：window.ODUI
 */
(function (root) {
  'use strict';

  const U = root.ODUtil;
  const C = root.ODCalc;
  const S = root.ODStore;
  const CONFIG = root.OD_CONFIG;

  const MODE_LABELS = { first: '第一年', avg: '年均', four: '4 年累计' };
  const SCENARIO_META = {
    pessimistic: { label: '悲观', hint: '奖金系数取下限', cls: 'is-pessimistic' },
    neutral: { label: '中性', hint: '奖金系数取中位', cls: 'is-neutral' },
    optimistic: { label: '乐观', hint: '奖金系数取上限', cls: 'is-optimistic' }
  };

  /* ---------------------------- 小工具 ---------------------------- */

  const esc = U.escape;

  function money(value) {
    return U.fmtMoney(value);
  }

  function num(value) {
    return U.num(value);
  }

  function moneyShort(value) {
    return U.fmtMoneyShort(value);
  }

  function pct(value, digits) {
    return U.fmtPct(value, digits === undefined ? 1 : digits);
  }

  function scenarioOf(state, calc) {
    return C.getScenario(calc, (state.ui && state.ui.scenario) || 'neutral');
  }

  function dataOf(calc, mode) {
    if (mode === 'four') return calc.fourYear;
    if (mode === 'avg') return calc.average;
    return calc.firstYear;
  }

  function statusBadge(status) {
    const label = S.STATUS_MAP[status] || '待定';
    return '<span class="badge status-' + esc(status) + '">' + esc(label) + '</span>';
  }

  function sampleTag(offer) {
    return offer.isSample ? '<span class="tag sample">示例，可删除</span>' : '';
  }

  function deadlineChip(offer) {
    if (!offer.deadline) return '<span class="muted">未填截止日期</span>';
    const days = U.daysUntil(offer.deadline);
    let cls = 'deadline';
    let extra = '';
    if (days !== null) {
      if (days < 0) { cls += ' is-over'; extra = '已过期'; }
      else if (days <= 3) { cls += ' is-urgent'; extra = '剩 ' + days + ' 天'; }
      else if (days <= 14) { cls += ' is-soon'; extra = '剩 ' + days + ' 天'; }
      else { extra = '剩 ' + days + ' 天'; }
    }
    return '<span class="' + cls + '">截止 ' + esc(offer.deadline) + (extra ? ' · ' + extra : '') + '</span>';
  }

  function workModeLabel(offer) {
    return S.WORK_MODE_MAP[offer.workMode] || '坐班';
  }

  function bonusModeLabel(offer) {
    const mode = C.bonusModeOf(offer.comp);
    if (mode === 'fixed') return '固定金额';
    if (mode === 'coefficient') {
      const c = offer.comp;
      return '年 base × ' + U.fmtInputNum(c.bonusRatioPct) + '% × 个人 ' +
        U.fmtInputNum(c.bonusPersonalMin) + '~' + U.fmtInputNum(c.bonusPersonalMax) +
        ' × 部门 ' + U.fmtInputNum(c.bonusDeptMin) + '~' + U.fmtInputNum(c.bonusDeptMax);
    }
    return '按 ' + U.fmtInputNum(offer.comp.bonusMonths) + ' 个月月薪';
  }

  function vestingText(equity) {
    return equity.vesting.map(function (v) { return U.fmtInputNum(v) + '%'; }).join(' / ');
  }

  function perksList(offer) {
    const map = { meal: '餐食/食堂', shuttle: '班车', gym: '健身房', checkup: '体检', snacks: '零食下午茶' };
    const items = Object.keys(map).filter(function (key) { return offer.comp.perks[key]; })
      .map(function (key) { return map[key]; });
    return items.length ? items.join('、') : '无';
  }

  function allowanceNote(item) {
    if (!item.included) return '第 1 年起发放 ' + item.years + ' 年，本年不发';
    const unit = item.unit === 'workday' ? ' 元/工作日' : ' 元/月';
    const years = item.years > 0 ? '，只发 ' + item.years + ' 年' : '，长期发放';
    const kind = { cashTax: '现金·计税', cashFree: '现金·免税', voucher: '额度·非现金' }[item.kind] || '';
    return U.fmtInputNum(item.amount) + unit + years + (kind ? '，' + kind : '');
  }

  /** 计算外部 HTML 的表格 */
  function dataTable(headers, rows, className) {
    const head = headers.map(function (h) {
      return '<th scope="col" class="' + (h.cls || '') + '">' + h.label + '</th>';
    }).join('');
    const body = rows.map(function (row) {
      return '<tr>' + row.map(function (cell, i) {
        const cls = headers[i] && headers[i].cls ? headers[i].cls : '';
        return i === 0
          ? '<th scope="row" class="' + cls + '">' + cell + '</th>'
          : '<td class="' + cls + '">' + cell + '</td>';
      }).join('') + '</tr>';
    }).join('');
    return '<div class="table-wrap" tabindex="0"><table class="data-table ' + (className || '') + '"><thead><tr>' +
      head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function kvGrid(items, cls) {
    return '<dl class="kv-grid ' + (cls || '') + '">' + items.map(function (item) {
      return '<div class="kv"><dt class="kv-label">' + item[0] + '</dt><dd class="kv-value">' +
        item[1] + '</dd></div>';
    }).join('') + '</dl>';
  }

  function metricCard(label, value, sub, cls) {
    return '<div class="metric-card ' + (cls || '') + '"><span class="metric-label">' + label +
      '</span><span class="metric-value">' + value + '</span>' +
      (sub ? '<span class="metric-sub">' + sub + '</span>' : '') + '</div>';
  }

  function panel(title, body, options) {
    const opts = options || {};
    return '<details class="panel" ' + (opts.open === false ? '' : 'open') + '>' +
      '<summary><span class="panel-title">' + title + '</span>' +
      (opts.desc ? '<span class="panel-desc">' + opts.desc + '</span>' : '') +
      '<span class="panel-chevron" aria-hidden="true">⌄</span></summary>' +
      '<div class="panel-body">' + body + '</div></details>';
  }

  function staticPanel(title, body, desc, wide) {
    return '<section class="panel static' + (wide ? ' wide' : '') + '"><div class="panel-head"><h3>' + title + '</h3>' +
      (desc ? '<p class="panel-desc">' + desc + '</p>' : '') + '</div>' +
      '<div class="panel-body">' + body + '</div></section>';
  }

  function warningsHTML(calc) {
    if (!calc || !calc.warnings || !calc.warnings.length) return '';
    return '<div class="warnings" role="note" aria-label="校验提示">' +
      calc.warnings.map(function (w) {
        return '<p class="warning"><span aria-hidden="true">⚠︎</span><span>' + esc(w) + '</span></p>';
      }).join('') + '</div>';
  }

  /* ---------------------------- 情景切换 ---------------------------- */

  function scenarioSwitch(state, calc, actionName) {
    const active = (state.ui && state.ui.scenario) || 'neutral';
    const action = actionName || 'scenario';
    return '<div class="scenario-bar">' +
      '<div class="segmented scenario-switch" role="group" aria-label="决策情景">' +
      C.SCENARIOS.map(function (id) {
        const meta = SCENARIO_META[id];
        return '<button type="button" class="seg-btn ' + meta.cls + (active === id ? ' active' : '') +
          '" data-action="' + action + '" data-scenario="' + id + '" aria-pressed="' + (active === id) + '">' +
          esc(meta.label) + '</button>';
      }).join('') + '</div>' +
      '<p class="scenario-hint">' + esc(SCENARIO_META[active].hint) +
      (calc && calc.firstYear && calc.firstYear.bonusPlan && calc.firstYear.bonusPlan.mode === 'coefficient'
        ? ' · 奖金区间 ' + moneyShort(calc.firstYear.bonusPlan.min) + ' ~ ' + moneyShort(calc.firstYear.bonusPlan.max)
        : '') + '</p></div>';
  }

  /* ---------------------------- 表单控件 ---------------------------- */

  function showAttr(show) {
    return show ? ' data-show="' + esc(show) + '"' : '';
  }

  function wrapField(label, control, opts) {
    const o = opts || {};
    return '<label class="field' + (o.full ? ' full' : '') + '"' + showAttr(o.show) + '>' +
      '<span class="field-label">' + label + '</span>' +
      '<span class="input-wrap">' + control +
      (o.suffix ? '<span class="field-suffix">' + esc(o.suffix) + '</span>' : '') + '</span>' +
      (o.hint ? '<span class="field-hint">' + esc(o.hint) + '</span>' : '') +
      '</label>';
  }

  function textField(label, path, value, opts) {
    const o = opts || {};
    return wrapField(label,
      '<input class="input" type="text" data-kind="text" data-path="' + path + '" value="' +
      esc(value) + '" placeholder="' + esc(o.placeholder || '') + '"' +
      (o.maxlength ? ' maxlength="' + o.maxlength + '"' : '') + '>',
      o);
  }

  function numField(label, path, value, opts) {
    const o = opts || {};
    const display = value === '' || value === null || value === undefined ? '' : U.fmtInputNum(value);
    return wrapField(label,
      '<input class="input num-input" type="text" inputmode="decimal" data-kind="number" data-path="' +
      path + '" data-min="' + (o.min === undefined ? 0 : o.min) + '" value="' +
      esc(display) + '" placeholder="' + esc(o.placeholder || '') + '">',
      o);
  }

  function dateField(label, path, value, opts) {
    const o = opts || {};
    return wrapField(label,
      '<input class="input" type="date" data-kind="date" data-path="' + path + '" value="' + esc(value) + '">',
      o);
  }

  function textArea(label, path, value, opts) {
    const o = opts || {};
    return wrapField(label,
      '<textarea class="input textarea" rows="' + (o.rows || 3) + '" data-kind="text" data-path="' +
      path + '" placeholder="' + esc(o.placeholder || '') + '">' + esc(value) + '</textarea>',
      o);
  }

  function selectField(label, path, value, options, opts) {
    const o = opts || {};
    return wrapField(label,
      '<select class="input select" data-kind="text" data-path="' + path + '">' +
      U.options(options, value) + '</select>',
      o);
  }

  function checkField(label, path, checked) {
    return '<label class="check"><input type="checkbox" data-kind="bool" data-path="' + path + '"' +
      (checked ? ' checked' : '') + '><span>' + label + '</span></label>';
  }

  /** 奖金系数模型：基数比例 + 个人系数（低/中/高）+ 部门系数（低/中/高） */
  function bonusCoefficientGroup(comp) {
    function coefInput(label, path, value) {
      return '<label class="coef-item"><span class="coef-label">' + label + '</span>' +
        '<span class="input-wrap"><input class="input num-input" type="text" inputmode="decimal" ' +
        'data-kind="number" data-min="0" data-path="' + path + '" value="' +
        esc(U.fmtInputNum(value)) + '"></span></label>';
    }
    return '<div class="field full coef-field" data-show="comp.bonusMode=coefficient">' +
      '<span class="field-label">奖金系数模型</span>' +
      '<div class="coef-grid one">' +
      '<label class="coef-item"><span class="coef-label">奖金基数（年 base 的 %）</span>' +
      '<span class="input-wrap"><input class="input num-input" type="text" inputmode="decimal" data-kind="number" data-min="0" ' +
      'data-path="comp.bonusRatioPct" value="' + esc(U.fmtInputNum(comp.bonusRatioPct)) + '">' +
      '<span class="field-suffix">%</span></span></label>' +
      '</div>' +
      '<div class="coef-grid">' +
      coefInput('个人系数 · 下限', 'comp.bonusPersonalMin', comp.bonusPersonalMin) +
      coefInput('个人系数 · 中位', 'comp.bonusPersonalMid', comp.bonusPersonalMid) +
      coefInput('个人系数 · 上限', 'comp.bonusPersonalMax', comp.bonusPersonalMax) +
      '</div>' +
      '<div class="coef-grid">' +
      coefInput('部门系数 · 下限', 'comp.bonusDeptMin', comp.bonusDeptMin) +
      coefInput('部门系数 · 中位', 'comp.bonusDeptMid', comp.bonusDeptMid) +
      coefInput('部门系数 · 上限', 'comp.bonusDeptMax', comp.bonusDeptMax) +
      '</div>' +
      '<span class="field-hint">实际奖金 = 年 base × 基数比例 × 个人系数 × 部门系数；' +
      '悲观取各下限、中性取中位、乐观取上限。</span></div>';
  }

  /** 一条补贴：金额 / 单位 / 发放年限 / 是否计税 */
  function allowanceRow(key, label, item) {
    return '<div class="allowance-row">' +
      '<span class="allowance-name">' + label + '</span>' +
      '<span class="input-wrap"><input class="input num-input" type="text" inputmode="decimal" data-kind="number" data-min="0" ' +
      'data-path="comp.allowances.' + key + '.amount" value="' + esc(U.fmtInputNum(item.amount)) +
      '" aria-label="' + label + '金额"></span>' +
      '<select class="input select compact" data-kind="text" data-path="comp.allowances.' + key + '.unit" ' +
      'aria-label="' + label + '发放单位">' + U.options(S.ALLOWANCE_UNITS, item.unit) + '</select>' +
      '<span class="input-wrap"><input class="input num-input" type="text" inputmode="decimal" data-kind="number" data-min="0" ' +
      'data-path="comp.allowances.' + key + '.years" value="' + esc(U.fmtInputNum(item.years)) +
      '" aria-label="' + label + '发放年限（0 = 长期）"></span>' +
      '<select class="input select compact" data-kind="text" data-path="comp.allowances.' + key + '.kind" ' +
      'aria-label="' + label + '性质">' + U.options(S.ALLOWANCE_KINDS, S.allowanceKindOf(item)) + '</select>' +
      '</div>';
  }

  /* ---------------------------- 列表 ---------------------------- */

  function listView(state) {
    if (!state.offers.length) {
      return '<section class="empty-state">' +
        '<div class="empty-art" aria-hidden="true">◎</div>' +
        '<h2>还没有 Offer</h2>' +
        '<p>添加第一份 offer，填入薪资和福利，就能自动算税后、对比总包。</p>' +
        '<div class="empty-actions">' +
        '<button class="btn primary" data-action="add">+ 添加 Offer</button>' +
        '<button class="btn ghost" data-action="load-sample">载入示例数据</button>' +
        '</div></section>';
    }

    const cards = state.offers.map(function (offer) {
      const calc = C.computeOffer(offer, state.settings);
      const f = scenarioOf(state, calc).firstYear;
      const hasRange = f.bonusPlan && f.bonusPlan.mode === 'coefficient';
      return '<article class="offer-card" data-action="open-detail" data-id="' + esc(offer.id) + '">' +
        '<div class="card-top">' +
        '<div class="card-title"><div class="company">' + esc(offer.company || '未命名公司') + '</div>' +
        '<div class="role">' + esc(offer.title || '未填写岗位') + '</div></div>' +
        statusBadge(offer.status) + '</div>' +
        '<div class="card-tags">' + sampleTag(offer) +
        (offer.city ? '<span class="tag">' + esc(offer.city) + '</span>' : '') +
        (offer.level ? '<span class="tag">' + esc(offer.level) + '</span>' : '') +
        '<span class="tag">' + esc(workModeLabel(offer)) + '</span></div>' +
        '<div class="card-metrics">' +
        '<div><span>税前总包 · 首年</span><b>' + money(f.grossTotal) + '</b></div>' +
        '<div><span>常规月到手</span><b>' + money(f.monthlyNet) + '</b></div>' +
        '<div><span>税后时薪</span><b>' + money(f.hourlyNet) + '</b></div>' +
        '</div>' +
        (hasRange
          ? '<div class="card-range"><span>奖金区间</span><b>' + moneyShort(f.bonusPlan.min) + ' ~ ' +
            moneyShort(f.bonusPlan.max) + '</b></div>'
          : '') +
        '<div class="card-foot"><span class="muted small">' + deadlineChip(offer) + '</span>' +
        '<div class="card-actions">' +
        '<button class="btn tiny" data-action="edit" data-id="' + esc(offer.id) + '">编辑</button>' +
        '<button class="btn tiny" data-action="duplicate" data-id="' + esc(offer.id) + '" title="复制一份">复制</button>' +
        '<button class="btn tiny danger-text" data-action="delete" data-id="' + esc(offer.id) + '">删除</button>' +
        '</div></div></article>';
    }).join('');

    return '<div class="view-head"><div><h2>Offer 列表 <span class="count">' + state.offers.length + '</span></h2>' +
      '<p class="view-sub">点击卡片查看完整明细，所有修改自动保存到本机。</p></div></div>' +
      scenarioSwitch(state, null) +
      timelineHTML(state) +
      '<div class="offer-grid">' + cards + '</div>' +
      '<p class="footnote">' + storageFootnote(state) + '</p>';
  }

  /** 列表页 / 设置页共用的一句存储说明 */
  function storageFootnote(state) {
    if (state.ui && state.ui.storageMode === 'server') {
      return '数据实时写入本地文件 <code>data/state.json</code>，并保留历史快照；不会上传到任何服务器。' +
        '换浏览器或清缓存都不会丢。';
    }
    return '当前数据存在浏览器 localStorage 中，不会上传。用 <code>./start.sh</code> 启动可改写为本地文件存储。';
  }

  /** 决策时间轴：按截止日期排，提醒「哪天必须做决定」 */
  function timelineHTML(state) {
    const items = state.offers
      .filter(function (o) { return o.deadline && U.daysUntil(o.deadline) !== null; })
      .map(function (o) {
        return { offer: o, days: U.daysUntil(o.deadline) };
      })
      .sort(function (a, b) { return a.days - b.days; });

    if (!items.length) return '';

    const urgent = items.filter(function (it) { return it.days <= 7 && it.days >= 0; }).length;
    const rows = items.map(function (it) {
      const cls = it.days < 0 ? 'is-over' : it.days <= 3 ? 'is-urgent' : it.days <= 14 ? 'is-soon' : '';
      const label = it.days < 0 ? '已过期 ' + Math.abs(it.days) + ' 天'
        : it.days === 0 ? '今天截止' : '剩 ' + it.days + ' 天';
      return '<li class="timeline-item ' + cls + '">' +
        '<span class="timeline-dot" aria-hidden="true"></span>' +
        '<span class="timeline-date">' + esc(it.offer.deadline.slice(5)) + '</span>' +
        '<span class="timeline-title">' + esc(it.offer.company || '未命名公司') + '</span>' +
        '<span class="timeline-meta">' + label + '</span></li>';
    }).join('');

    return '<section class="timeline" aria-label="决策时间轴">' +
      '<div class="timeline-head"><h3>决策时间轴</h3>' +
      '<p class="timeline-hint">' + (urgent > 0
        ? '<b>' + urgent + '</b> 份 offer 一周内到期'
        : '最早截止：' + esc(items[0].offer.company || '未命名') + ' · ' + U.daysUntil(items[0].offer.deadline) + ' 天') +
      '</p></div><ol class="timeline-rail">' + rows + '</ol></section>';
  }

  /* ---------------------------- 编辑器 ---------------------------- */

  function editorView(offer, calc, state) {
    const c = offer.comp;
    return '<div class="view-toolbar editor-toolbar">' +
      '<div class="toolbar-left"><button class="btn ghost" data-action="back">← 返回</button>' +
      '<div class="toolbar-title"><h2>编辑 Offer</h2>' +
      '<span class="save-status" id="save-status">已保存</span></div></div>' +
      '<div class="toolbar-actions">' +
      '<button class="btn ghost" data-action="duplicate" data-id="' + esc(offer.id) + '">复制</button>' +
      '<button class="btn ghost danger-text" data-action="delete" data-id="' + esc(offer.id) + '">删除</button>' +
      '<button class="btn primary" data-action="open-detail" data-id="' + esc(offer.id) + '">完成</button>' +
      '</div></div>' +
      scenarioSwitch(state, calc) +
      '<div class="live-strip" id="live-strip">' + liveStripHTML(scenarioOf(state, calc)) + '</div>' +
      '<div class="editor-layout"><form id="offer-form" class="editor-form" autocomplete="off" novalidate>' +
      editorForm(offer, calc) + '</form>' +
      '<aside class="editor-aside" id="editor-aside">' + summaryHTML(scenarioOf(state, calc), offer) + '</aside></div>';
  }

  function editorForm(offer, calc) {
    const c = offer.comp;

    const basic =
      '<div class="form-grid">' +
      textField('公司名', 'company', offer.company, { placeholder: '如：星澜科技' }) +
      textField('岗位名称', 'title', offer.title, { placeholder: '如：高级前端工程师' }) +
      textField('职级', 'level', offer.level, { placeholder: '如：P6 / L5' }) +
      textField('工作地点（城市）', 'city', offer.city, { placeholder: '如：北京' }) +
      textField('业务线 / 部门', 'department', offer.department, { placeholder: '如：增长平台' }) +
      textField('汇报对象', 'manager', offer.manager, { placeholder: '如：前端负责人' }) +
      selectField('状态', 'status', offer.status, S.STATUS) +
      dateField('Offer 截止日期', 'deadline', offer.deadline) +
      selectField('工作模式', 'workMode', offer.workMode, S.WORK_MODES) +
      textField('远程 / 弹性说明', 'flexNote', offer.flexNote, { placeholder: '如：每周 3 天到岗，弹性上下班' }) +
      textField('面试轮次', 'interviewRounds', offer.interviewRounds, { placeholder: '如：4 轮（3 技术 + 1 HR）' }) +
      textField('面试感受', 'interviewNotes', offer.interviewNotes, { placeholder: '面试难度、团队氛围、面试官关注点' }) +
      textArea('工作内容', 'workContent', offer.workContent, {
        full: true, rows: 3, placeholder: '负责的业务、团队规模、技术栈等'
      }) +
      '</div>';

    const cash =
      '<div class="form-grid">' +
      numField('月薪（base）', 'comp.monthlyBase', c.monthlyBase, { suffix: '元/月' }) +
      numField('薪资月数', 'comp.salaryMonths', c.salaryMonths, {
        suffix: '个月', min: 12,
        hint: '如 15、16，表示全年发多少个月 base；超过 12 的部分计入年 base'
      }) +
      numField('入职年份', 'comp.startYear', c.startYear, {
        suffix: '年', min: 2000, hint: '用于判断适用哪一年的社保基数'
      }) +
      numField('入职月份', 'comp.startMonth', c.startMonth, {
        suffix: '月', min: 1,
        hint: '非 1 月入职时，首年奖金与年假按在职月份折算（1 = 满年）'
      }) +
      numField('年度调薪', 'comp.raisePct', c.raisePct, {
        suffix: '%/年',
        hint: '用于 4 年口径，0 = 不涨薪；有普调窗口时可填 3~8'
      }) +
      selectField('年终奖形式', 'comp.bonusMode', c.bonusMode, S.BONUS_MODES) +
      numField('年终奖月数', 'comp.bonusMonths', c.bonusMonths, {
        suffix: '个月', show: 'comp.bonusMode=months',
        hint: '年终奖单独一笔，不要和「薪资月数」重复计算'
      }) +
      numField('年终奖固定金额', 'comp.bonusFixed', c.bonusFixed, {
        suffix: '元', show: 'comp.bonusMode=fixed'
      }) +
      bonusCoefficientGroup(c) +
      numField('考核年度起始月', 'comp.bonusCycleStartMonth', c.bonusCycleStartMonth, {
        suffix: '月', min: 1,
        hint: '自然年考核填 1；财年 4 月–次年 3 月的公司填 4'
      }) +
      numField('奖金发放时间', 'comp.bonusPayLagMonths', c.bonusPayLagMonths, {
        suffix: '个月后',
        hint: '相对考核年末：0 = 当年末发，3 = 次年 3 月发（影响跨税年）'
      }) +
      numField('签字费（sign-on）', 'comp.signOn', c.signOn, { suffix: '元' }) +
      numField('签字费分期月数', 'comp.signOnInstallments', c.signOnInstallments, {
        suffix: '个月', hint: '0 = 一次性发放；分期只影响月度税档，年度总额不变'
      }) +
      numField('签字费 clawback 年限', 'comp.signOnClawbackYears', c.signOnClawbackYears, {
        suffix: '年', hint: '离职需按比例退还的年限；这笔钱不计入「保底收入」'
      }) +
      numField('试用期月数', 'comp.probationMonths', c.probationMonths, {
        suffix: '个月', hint: '签字费按转正后才发处理'
      }) +
      numField('试用期薪资比例', 'comp.probationPayPercent', c.probationPayPercent, {
        suffix: '%', min: 0, hint: '100 = 试用期不打折'
      }) +
      numField('一次性补贴 / 搬家费', 'comp.oneTimeAllowance', c.oneTimeAllowance, { suffix: '元' }) +
      '</div>';

    const equity =
      '<div class="form-grid">' +
      selectField('股票类型', 'comp.equityType', c.equityType, S.EQUITY_TYPES) +
      numField('总授予价值', 'comp.equityTotal', c.equityTotal, {
        show: 'comp.equityType=rsu,option',
        hint: '按授予时价值估算，不预测股价涨跌'
      }) +
      selectField('币种', 'comp.equityCurrency', c.equityCurrency, S.EQUITY_CURRENCIES, {
        show: 'comp.equityType=rsu,option'
      }) +
      numField('汇率（1 USD = ? CNY）', 'comp.equityFxRate', c.equityFxRate, {
        show: 'comp.equityType=rsu,option',
        hint: '仅美元授予时使用，可留意汇率波动带来的差异'
      }) +
      numField('授予年限', 'comp.equityYears', c.equityYears, {
        suffix: '年', min: 1, show: 'comp.equityType=rsu,option'
      }) +
      numField('第一年 cliff', 'comp.equityCliffYears', c.equityCliffYears, {
        suffix: '年', show: 'comp.equityType=rsu,option',
        hint: '默认 1 年，即满 1 年才开始归属'
      }) +
      numField('期权行权价', 'comp.optionStrike', c.optionStrike, {
        suffix: '元/股', show: 'comp.equityType=option', hint: '仅记录，不自动计算期权价值'
      }) +
      '<div class="field full"' + showAttr('comp.equityType=rsu,option') + '>' +
      '<span class="field-label">每年归属比例（按 4 年窗口）</span>' +
      '<div class="vesting-grid">' +
      ['第 1 年', '第 2 年', '第 3 年', '第 4 年'].map(function (label, i) {
        return '<label class="vesting-item"><span>' + label + '</span>' +
          '<span class="input-wrap"><input class="input num-input" type="text" inputmode="decimal" ' +
          'data-kind="number" data-min="0" data-path="comp.vesting.' + i + '" value="' +
          esc(U.fmtInputNum(c.vesting[i])) + '"><span class="field-suffix">%</span></span></label>';
      }).join('') + '</div>' +
      '<div class="field-foot">' +
      '<span class="field-hint">超出授予年限的份额会自动置 0，合计应为 100%</span>' +
      '<button type="button" class="btn tiny ghost" data-action="even-vesting" data-id="' + esc(offer.id) + '">按年限均分</button>' +
      '</div></div>' +
      '</div>';

    const allowanceRows = C.ALLOWANCE_DEFS.map(function (def) {
      return allowanceRow(def.key, def.label, c.allowances[def.key]);
    }).join('');

    const allowances =
      '<div class="allowance-head" aria-hidden="true">' +
      '<span>项目</span><span>金额</span><span>单位</span><span>年限</span><span>性质</span></div>' +
      '<div class="allowance-rows">' + allowanceRows + '</div>' +
      '<p class="inline-note">年限填 0 表示长期发放；填 1 表示只在入职第一年发（如租房补贴）。' +
      '按工作日折算时使用「设置」里的年工作日数（默认 ' + (state_workdays() || 250) + ' 天）。' +
      '「额度·非现金」指饭卡、内购券这类刷工卡抵扣、取不出来的福利，会计入总包但不计入现金口径。</p>';

    const social =
      '<div class="form-grid">' +
      numField('公积金 · 个人比例', 'comp.housingFundPersonalPct', c.housingFundPersonalPct, {
        suffix: '%', min: 0, hint: '按缴费基数计算'
      }) +
      numField('公积金 · 公司比例', 'comp.housingFundCompanyPct', c.housingFundCompanyPct, {
        suffix: '%', min: 0
      }) +
      selectField('社保缴纳基数', 'comp.socialBaseMode', c.socialBaseMode, [
        { id: 'actual', label: '按实际月薪' },
        { id: 'manual', label: '手动填写基数' }
      ]) +
      numField('手动基数', 'comp.socialBaseManual', c.socialBaseManual, {
        suffix: '元/月', show: 'comp.socialBaseMode=manual'
      }) +
      '</div>' +
      '<p class="inline-note">养老、医疗、失业、工伤、生育的比例在 <code>config.js</code> 里配置；' +
      '基数上下限可在「设置」里按城市调整。月薪超过上限时会自动封顶。</p>';

    const benefits =
      '<div class="form-grid">' +
      selectField('补充商业保险', 'comp.sideInsurance', c.sideInsurance, [
        { id: 'no', label: '无' },
        { id: 'yes', label: '有' }
      ]) +
      textField('商保说明', 'comp.sideInsuranceNote', c.sideInsuranceNote, {
        placeholder: '如：补充医疗 + 意外险 + 子女医疗'
      }) +
      numField('非现金福利估值', 'comp.perksValue', c.perksValue, {
        suffix: '元/年',
        hint: '班车、停车、内购额度、体检等折算成钱，不计入税前总包'
      }) +
      numField('年假天数', 'comp.vacationDays', c.vacationDays, {
        suffix: '天', hint: '会折算成时间价值，方便跨公司比较'
      }) +
      numField('周工作时长', 'comp.weeklyHours', c.weeklyHours, {
        suffix: '小时', hint: '税后时薪 = 年税后 ÷（周工时 × 52）'
      }) +
      textField('工作时间', 'comp.workHours', c.workHours, { placeholder: '如：995 / 10-6-5' }) +
      textField('加班情况', 'comp.overtime', c.overtime, { placeholder: '如：忙季 995，平时准点走' }) +
      numField('成长性评分', 'comp.growthScore', c.growthScore, {
        suffix: '1–5', min: 1, hint: '业务方向、平台、技术积累，主观打分'
      }) +
      numField('稳定性评分', 'comp.stabilityScore', c.stabilityScore, {
        suffix: '1–5', min: 1, hint: '业务稳定性、裁员风险、公司基本面'
      }) +
      numField('生活评分（留 0 = 自动）', 'comp.lifeScore', c.lifeScore, {
        suffix: '1–5', min: 0, hint: '自动值由周工时与年假折算'
      }) +
      '<div class="field full"><span class="field-label">福利勾选</span><div class="check-grid">' +
      checkField('餐食 / 食堂', 'comp.perks.meal', c.perks.meal) +
      checkField('班车', 'comp.perks.shuttle', c.perks.shuttle) +
      checkField('健身房', 'comp.perks.gym', c.perks.gym) +
      checkField('年度体检', 'comp.perks.checkup', c.perks.checkup) +
      checkField('零食下午茶', 'comp.perks.snacks', c.perks.snacks) +
      '</div></div>' +
      textArea('福利备注', 'comp.perksNote', c.perksNote, { rows: 2, full: true }) +
      '</div>';

    const other =
      '<div class="form-grid">' +
      textArea('竞业协议', 'comp.nonCompete', c.nonCompete, {
        full: true, rows: 2, placeholder: '如：离职后 3 个月竞业，补偿 30%'
      }) +
      textArea('备注', 'comp.notes', c.notes, {
        full: true, rows: 3, placeholder: '其他需要记录的信息'
      }) +
      '</div>';

    return panel('基础信息', basic, { desc: '公司、岗位、面试与截止日期' }) +
      panel('现金薪资', cash, { desc: '月薪、薪资月数、奖金、签字费、试用期' }) +
      panel('股票 / 期权', equity, { desc: '币种、授予总额与归属比例' }) +
      panel('补贴', allowances, { desc: '按天 / 按月、发放年限、是否计税' }) +
      panel('五险一金', social, { desc: '公积金比例与缴费基数' }) +
      panel('福利与工作强度', benefits, { desc: '商保、年假、工时、福利' }) +
      panel('其他', other, { desc: '竞业、备注' }) +
      '<div class="form-footer"><span class="muted small">修改会自动保存</span>' +
      '<button type="button" class="btn primary" data-action="open-detail" data-id="' + esc(offer.id) + '">完成</button></div>';
  }

  function state_workdays() {
    return CONFIG.workdaysPerYear || 250;
  }

  /** 根据当前 offer 显示 / 隐藏条件字段 */
  function updateConditionals(offer, scope) {
    const container = scope || document.getElementById('offer-form');
    if (!container) return;
    container.querySelectorAll('[data-show]').forEach(function (el) {
      const rule = el.getAttribute('data-show');
      const parts = rule.split('=');
      const current = String(U.getPath(offer, parts[0]));
      const allowed = (parts[1] || '').split(',');
      el.hidden = allowed.indexOf(current) < 0;
    });
  }

  /* ---------------------------- 实时摘要 ---------------------------- */

  function liveStripHTML(calc) {
    const f = calc.firstYear;
    return '<div class="live-item"><span>税前总包 · 首年</span><b>' + money(f.grossTotal) + '</b></div>' +
      '<div class="live-item"><span>年税后到手</span><b>' + money(f.netAnnual) + '</b></div>' +
      '<div class="live-item"><span>常规月到手</span><b>' + money(f.monthlyNet) + '</b></div>' +
      '<div class="live-item"><span>税后时薪</span><b>' + money(f.hourlyNet) + '</b></div>' +
      '<div class="live-item"><span>4 年累计</span><b>' + money(calc.fourYear.grossTotal) + '</b></div>';
  }

  function summaryHTML(calc, offer) {
    const f = calc.firstYear;
    const recommended = f.tax.recommended === 'separate' ? '年终奖单独计税更省' : '年终奖并入综合所得更省';
    const bonusBlock = f.bonus > 0
      ? '<div class="summary-block"><span class="summary-block-title">奖金计税</span>' +
        '<p>' + recommended + '，可省 <b>' + money(f.tax.saving) + '</b></p>' +
        '<p class="muted small">单独 ' + money(f.tax.separateTotal) + ' · 并入 ' + money(f.tax.combinedTotal) + '</p></div>'
      : '<div class="summary-block"><span class="summary-block-title">奖金计税</span>' +
        '<p class="muted small">未填写奖金</p></div>';
    return '<div class="summary-card">' +
      '<div class="summary-head"><h3>实时估算</h3><span class="live-dot">自动保存</span></div>' +
      '<div class="summary-list">' +
      summaryRow('税前总包 · 首年', money(f.grossTotal)) +
      summaryRow('现金总包 · 首年', money(f.grossCash)) +
      summaryRow('保底收入（非浮动）', money(f.guaranteedCash)) +
      summaryRow('浮动部分', money(f.atRisk)) +
      summaryRow('个人五险一金 / 年', money(f.personalInsurance)) +
      summaryRow('个税 / 首年', money(f.totalTax)) +
      summaryRow('年税后到手', money(f.netAnnual), 'strong') +
      summaryRow('常规月到手', money(f.monthlyNet), 'strong') +
      summaryRow('税后时薪', money(f.hourlyNet)) +
      summaryRow('公司总成本 / 首年', money(f.companyCost)) +
      summaryRow('4 年累计总包', money(calc.fourYear.grossTotal)) +
      '</div>' + bonusBlock +
      '<div class="summary-block"><span class="summary-block-title">缴费基数</span>' +
      '<p>' + money(calc.social.base) + ' / 月 · 公积金 ' +
      calc.social.housingFundPersonalPct + '% / ' + calc.social.housingFundCompanyPct + '%' +
      (calc.social.cappedByMax ? ' · 已封顶' : '') + '</p></div>' +
      warningsHTML(calc) +
      '<button class="btn ghost block" data-action="open-detail" data-id="' + esc(offer.id) + '">查看完整明细 →</button>' +
      '</div>';
  }

  function summaryRow(label, value, cls) {
    return '<div class="summary-row ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b></div>';
  }

  /* ---------------------------- 详情 ---------------------------- */

  function taxDetailTable(f, settings) {
    const rows = [
      ['应纳税所得额（整年口径 · 参考）', money(f.tax.wageTaxable)],
      ['工资薪金个税', money(f.tax.wageTax)],
      ['奖金 / 12（查税率）', money(f.tax.bonusMonthlyEquivalent) + ' · ' + (f.tax.bonusRate * 100) + '%'],
      ['奖金单独计税税额', money(f.tax.bonusTax)],
      ['最终计入的个税合计', money(f.totalTax)]
    ];
    if (f.equityVest > 0) {
      rows.push(['其中：股票归属对应个税（估算）', money(f.tax.equityTax)]);
      rows.push(['其中：现金部分个税', money(f.tax.cashTax)]);
    }
    rows.push(['专项附加扣除（月）', money(settings.specialDeductionMonthly)]);
    return dataTable([{ label: '项目' }, { label: '金额', cls: 'num' }], rows);
  }

  function detailView(offer, calc, settings, state) {
    const sc = scenarioOf(state, calc);
    const f = sc.firstYear;
    const c = offer.comp;
    const equity = sc.equity;

    const scenarioOrder = ['pessimistic', 'neutral', 'optimistic'];
    const scenarioRows = scenarioOrder.map(function (id) {
      const s = calc.scenarios[id];
      const cur = id === sc.scenario ? ' class="is-current"' : '';
      return '<tr' + cur + '><th scope="row">' + SCENARIO_META[id].label +
        (id === sc.scenario ? '<span class="tag tiny-tag">当前</span>' : '') + '</th>' +
        '<td class="num">' + money(s.firstYear.bonus) + '</td>' +
        '<td class="num">' + money(s.firstYear.grossTotal) + '</td>' +
        '<td class="num">' + money(s.firstYear.netAnnual) + '</td>' +
        '<td class="num">' + money(s.firstYear.hourlyNet) + '</td>' +
        '<td class="num">' + money(s.fourYear.grossTotal) + '</td></tr>';
    }).join('');

    const kpis = '<div class="metric-grid">' +
      metricCard('税前总包 · 首年', money(f.grossTotal), SCENARIO_META[sc.scenario].label + '情景，含股票首年归属', 'accent') +
      metricCard('年税后到手', money(f.netAnnual), '扣除个人五险一金与个税') +
      metricCard('常规月到手', money(f.monthlyNet), '不含奖金 / 签字费 / 股票') +
      metricCard('税后时薪', money(f.hourlyNet), '按 ' + f.annualHours + ' 小时/年折算') +
      metricCard('现金口径 · 首年', money(f.cashTotal), '剔除饭卡 / 内购额度') +
      metricCard('保底收入 · 首年', money(f.guaranteedCash), '固定薪资 + 现金补贴') +
      metricCard('浮动部分 · 首年', money(f.atRisk), '奖金 + 签字费 + 股票') +
      metricCard('非现金福利', money(f.voucherAllowances + f.perksValue), '饭卡额度 + 班车 / 内购等估值') +
      metricCard('4 年累计总包', money(sc.fourYear.grossTotal), '含调薪与归属计划') +
      metricCard('年均税前总包', money(sc.average.grossTotal), '4 年累计 ÷ 4') +
      '</div>';

    const bonusPanelBody = f.bonusPlan && f.bonusPlan.mode === 'coefficient'
      ? bonusRangeHTML(f.bonusPlan, f)
      : kvGrid([
        ['奖金形式', esc(bonusModeLabel(offer))],
        ['当前情景奖金', money(f.bonus)]
      ]);

    const allowanceRows = f.allowancePlan.items
      .filter(function (item) { return item.amount > 0; })
      .map(function (item) {
        return [esc(item.label), allowanceNote(item),
          item.cash
            ? (item.taxable ? '现金·计税' : '<span class="tag tiny-tag">现金·免税</span>')
            : '<span class="tag tiny-tag">额度</span>',
          money(item.yearly)];
      });
    const allowanceBody = allowanceRows.length
      ? dataTable([{ label: '补贴' }, { label: '口径' }, { label: '性质' }, { label: '年化', cls: 'num' }], allowanceRows)
      : '<p class="muted">未填写补贴。</p>';

    const p = sc.social.personal;
    const co = sc.social.company;
    const insuranceRows = [
      ['养老', money(p.monthly.pension), money(co.monthly.pension), money(p.annual.pension), money(co.annual.pension)],
      ['医疗（含大病 3 元）', money(p.monthly.medical + p.monthly.medicalSurcharge), money(co.monthly.medical),
        money(p.annual.medical + p.annual.medicalSurcharge), money(co.annual.medical)],
      ['失业', money(p.monthly.unemployment), money(co.monthly.unemployment),
        money(p.annual.unemployment), money(co.annual.unemployment)],
      ['工伤', '<span class="muted">个人不缴</span>', money(co.monthly.injury), '<span class="muted">—</span>', money(co.annual.injury)],
      ['生育', '<span class="muted">个人不缴</span>', money(co.monthly.maternity), '<span class="muted">—</span>', money(co.annual.maternity)],
      ['公积金（' + sc.social.housingFundPersonalPct + '% / ' + sc.social.housingFundCompanyPct + '%）',
        money(p.monthly.housingFund), money(co.monthly.housingFund), money(p.annual.housingFund), money(co.annual.housingFund)]
    ];
    insuranceRows.push(['合计', '<b>' + money(p.monthly.total) + '</b>', '<b>' + money(co.monthly.total) + '</b>',
      '<b>' + money(p.annual.total) + '</b>', '<b>' + money(co.annual.total) + '</b>']);
    const insuranceBody = '<p class="inline-note">缴费基数：' + money(sc.social.base) + ' / 月（' +
      (sc.social.mode === 'manual' ? '手动填写' : '按实际月薪') +
      (sc.social.min !== null || sc.social.max !== null
        ? '，上下限 ' + (sc.social.min === null ? '不限' : money(sc.social.min)) + ' ~ ' +
          (sc.social.max === null ? '不限' : money(sc.social.max))
        : '，未设上下限') + '）' +
      (sc.social.cappedByMax
        ? '。<b>已按上限封顶</b>：若不封顶，个人每月需多缴 ' + money(sc.social.capImpactMonthly) + '。'
        : '') + '</p>' + dataTable([
        { label: '项目' }, { label: '个人 / 月', cls: 'num' }, { label: '公司 / 月', cls: 'num' },
        { label: '个人 / 年', cls: 'num' }, { label: '公司 / 年', cls: 'num' }
      ], insuranceRows, 'insurance-table');

    const taxBody =
      '<div class="tax-compare">' +
      '<div class="tax-option' + (f.tax.recommended === 'separate' ? ' is-best' : '') + '">' +
      '<span class="tax-option-label">奖金单独计税</span>' +
      '<b>' + money(f.tax.separateTotal) + '</b>' +
      '<span class="muted small">工资个税 ' + money(f.tax.wageTax) + ' + 奖金个税 ' + money(f.tax.bonusTax) + '</span>' +
      (f.tax.recommended === 'separate' ? '<span class="tag success">推荐</span>' : '') + '</div>' +
      '<div class="tax-option' + (f.tax.recommended === 'combined' ? ' is-best' : '') + '">' +
      '<span class="tax-option-label">并入综合所得</span>' +
      '<b>' + money(f.tax.combinedTotal) + '</b>' +
      '<span class="muted small">奖金与工资合并按年度税率表计算</span>' +
      (f.tax.recommended === 'combined' ? '<span class="tag success">推荐</span>' : '') + '</div>' +
      '</div>' +
      '<p class="inline-note">推荐「' + (f.tax.recommended === 'separate' ? '单独计税' : '并入综合所得') +
      '」，比另一种方式少缴 <b>' + money(f.tax.saving) + '</b> 个税。</p>' +
      taxDetailTable(f, settings);

    const stockBody = equity.type === 'none'
      ? '<p class="muted">无股票 / 期权。</p>'
      : kvGrid([
        ['类型', S.EQUITY_MAP[equity.type]],
        ['授予总额', equity.currency === 'USD'
          ? money(equity.grantOriginal) + ' USD × ' + equity.fx + ' = <b>' + money(equity.grant) + '</b>'
          : money(equity.grant)],
        ['授予年限', equity.grantYears + ' 年'],
        ['第一年 cliff', equity.cliff + ' 年'],
        ['每年归属比例', vestingText(equity) + '（合计 ' + U.fmtInputNum(equity.vestingSum) + '%）'],
        ['首年归属', money(equity.firstYear)],
        ['年均归属', money(equity.annualAvg)],
        ['4 年归属合计', money(equity.fourYearTotal)]
      ]) + dataTable([{ label: '归属年度' }, { label: '归属金额', cls: 'num' }],
        equity.schedule.map(function (amount, i) {
          return ['第 ' + (i + 1) + ' 年' + (i >= equity.grantYears ? '（超出授予年限）' : ''), money(amount)];
        }));

    const benefitItems = [
      ['公积金', sc.social.housingFundPersonalPct + '% / ' + sc.social.housingFundCompanyPct + '%'],
      ['社保基数', money(sc.social.base) + ' / 月'],
      ['补充商保', c.sideInsurance === 'yes' ? '有' + (c.sideInsuranceNote ? '：' + esc(c.sideInsuranceNote) : '') : '无'],
      ['年假', U.fmtInputNum(f.vacationDays) + ' 天' +
        (f.vacationDays !== c.vacationDays ? '（首年按在职月份折算，标准 ' + c.vacationDays + ' 天）' : '') +
        ' · 折合约 ' + money(f.vacationValue)],
      ['工作模式', esc(workModeLabel(offer)) + (c.flexNote ? '（' + esc(c.flexNote) + '）' : '')],
      ['工作时间', c.workHours ? esc(c.workHours) : '—'],
      ['加班情况', c.overtime ? esc(c.overtime) : '—'],
      ['周工作时长', c.weeklyHours ? c.weeklyHours + ' 小时 · 年 ' + f.annualHours + ' 小时' : '—'],
      ['税后时薪', money(f.hourlyNet) + ' / 小时'],
      ['福利', esc(perksList(offer))],
      ['福利备注', c.perksNote ? esc(c.perksNote) : '—']
    ];
    const benefitBody = kvGrid(benefitItems);

    const yearlyBody = dataTable(
      [{ label: '年度' }, { label: '税前总包', cls: 'num' }, { label: '个人五险一金', cls: 'num' },
        { label: '个税', cls: 'num' }, { label: '税后到手', cls: 'num' }, { label: '时薪', cls: 'num' },
        { label: '公司总成本', cls: 'num' }],
      sc.years.map(function (year) {
        return ['第 ' + year.year + ' 年', money(year.grossTotal), money(year.personalInsurance),
          money(year.totalTax), money(year.netAnnual), money(year.hourlyNet), money(year.companyCost)];
      }).concat([
        ['<b>4 年合计</b>', '<b>' + money(sc.fourYear.grossTotal) + '</b>',
          '<b>' + money(sc.fourYear.personalInsurance) + '</b>', '<b>' + money(sc.fourYear.totalTax) + '</b>',
          '<b>' + money(sc.fourYear.netAnnual) + '</b>', '<b>' + money(sc.fourYear.hourlyNet) + '</b>',
          '<b>' + money(sc.fourYear.companyCost) + '</b>']
      ]),
      'yearly-table'
    );

    const monthlyRows = f.tax.withholdingRows.map(function (row) {
      return ['第 ' + row.month + ' 月', money(row.income), money(row.taxable), money(row.withheld)];
    });
    const monthlyBody = '<details class="sub-details"><summary>查看首年逐月预扣明细（工资部分，不含奖金）</summary>' +
      dataTable([{ label: '月份' }, { label: '税前工资', cls: 'num' },
        { label: '累计应纳税所得额', cls: 'num' }, { label: '当月预扣个税', cls: 'num' }], monthlyRows) +
      '<p class="inline-note">「常规月到手」按月薪 + 应税补贴计算，全年个税均摊；实际每月预扣会随累计所得递增。</p>' +
      '</details>';

    const interview = (offer.workContent ? '<p class="long-text"><b>工作内容：</b>' + esc(offer.workContent) + '</p>' : '') +
      (offer.interviewRounds || offer.interviewNotes
        ? '<p class="long-text"><b>面试：</b>' + esc(offer.interviewRounds) +
          (offer.interviewNotes ? ' · ' + esc(offer.interviewNotes) : '') + '</p>'
        : '') +
      (offer.department || offer.manager
        ? '<p class="long-text"><b>团队：</b>' + esc(offer.department || '—') + ' · 汇报给 ' + esc(offer.manager || '—') + '</p>'
        : '');

    return '<div class="view-toolbar">' +
      '<div class="toolbar-left"><button class="btn ghost" data-action="back">← 返回列表</button></div>' +
      '<div class="toolbar-actions">' +
      '<button class="btn ghost" data-action="duplicate" data-id="' + esc(offer.id) + '">复制</button>' +
      '<button class="btn ghost danger-text" data-action="delete" data-id="' + esc(offer.id) + '">删除</button>' +
      '<button class="btn primary" data-action="edit" data-id="' + esc(offer.id) + '">编辑</button>' +
      '</div></div>' +
      '<section class="detail-hero">' +
      '<div class="detail-hero-main"><div class="detail-tags">' + statusBadge(offer.status) + sampleTag(offer) +
      (offer.city ? '<span class="tag">' + esc(offer.city) + '</span>' : '') +
      (offer.level ? '<span class="tag">' + esc(offer.level) + '</span>' : '') +
      '<span class="tag">' + esc(workModeLabel(offer)) + '</span></div>' +
      '<h2>' + esc(offer.company || '未命名公司') + '</h2>' +
      '<p class="detail-role">' + esc(offer.title || '未填写岗位') + '</p>' +
      '<div class="detail-sub">' + deadlineChip(offer) + (offer.department ? ' · ' + esc(offer.department) : '') + '</div></div>' +
      '<div class="detail-hero-note">' + interview + '</div></section>' +
      scenarioSwitch(state, calc) +
      kpis + warningsHTML(calc) +
      '<div class="detail-grid">' +
      staticPanel('三档情景对比',
        '<div class="table-wrap" tabindex="0"><table class="data-table scenario-table">' +
        '<caption class="visually-hidden">悲观、中性、乐观三档情景对比</caption>' +
        '<thead><tr><th scope="col">情景</th><th scope="col" class="num">奖金</th>' +
        '<th scope="col" class="num">首年税前</th><th scope="col" class="num">首年税后</th>' +
        '<th scope="col" class="num">税后时薪</th><th scope="col" class="num">4 年累计</th></tr></thead>' +
        '<tbody>' + scenarioRows + '</tbody></table></div>',
        '悲观 / 中性 / 乐观分别对应奖金系数区间两端与中位', true) +
      staticPanel('奖金构成', bonusPanelBody, '系数模型与区间', false) +
      staticPanel('现金结构', cashBody(offer, sc), '首年口径') +
      staticPanel('补贴明细', allowanceBody, '按年化金额展示') +
      staticPanel('五险一金', insuranceBody, '个人与公司分别计算') +
      staticPanel('个税', taxBody, '累计预扣预缴 + 奖金两种计税方式') +
      staticPanel('股票 / 期权', stockBody, '按年归属，简化计税') +
      staticPanel('福利与工作强度', benefitBody) +
      staticPanel('逐年与逐月', yearlyBody + monthlyBody, '4 年累计与首年月度明细', true) +
      '</div>' +
      (c.nonCompete || c.notes
        ? staticPanel('其他记录', (c.nonCompete ? '<p class="long-text"><b>竞业：</b>' + esc(c.nonCompete) + '</p>' : '') +
          (c.notes ? '<p class="long-text"><b>备注：</b>' + esc(c.notes) + '</p>' : ''), '', true)
        : '');
  }

  /** 现金结构表 */
  function cashBody(offer, sc) {
    const f = sc.firstYear;
    const c = offer.comp || {};
    const rows = [
      ['月薪 × 薪资月数', money(f.monthlyBase) + ' × ' + f.salaryMonths + ' 个月' +
        (num(c.raisePct) ? '（含 ' + num(c.raisePct) + '%/年调薪）' : ''), money(f.annualBase)],
      ['试用期折减', f.probationMonths > 0
        ? f.probationMonths + ' 个月按 ' + U.fmtInputNum(c.probationPayPercent) + '% 计薪'
        : '无',
        f.probationDiscount > 0 ? '−' + money(f.probationDiscount) : money(0)],
      ['奖金', esc(bonusModeLabel(offer)), money(f.bonus)],
      ['签字费', '首年计入' + (num(c.signOnInstallments) > 0
        ? '，分 ' + num(c.signOnInstallments) + ' 个月' : '，一次性') +
        (num(c.signOnClawbackYears) > 0 ? '；clawback ' + num(c.signOnClawbackYears) + ' 年' : ''),
        money(f.signOn)],
      ['补贴（现金）', '应税 ' + money(f.taxableAllowances) + ' + 免税 ' +
        money(f.nonTaxableAllowances - f.voucherAllowances), money(f.allowances - f.voucherAllowances)],
      ['补贴（额度）', '饭卡 / 内购券，不能提现', money(f.voucherAllowances)],
      ['一次性补贴 / 搬家费', '首年计入', money(f.oneTime)],
      ['股票首年归属', sc.equity.type === 'none' ? '无股票' : S.EQUITY_MAP[sc.equity.type], money(f.equityVest)],
      ['现金总包 · 首年', '工资 + 现金补贴 + 奖金 + 签字费', money(f.grossCash - f.voucherAllowances)],
      ['税前总包 · 首年', '含饭卡 / 内购额度 + 股票', money(f.grossTotal)],
      ['现金口径 · 首年', '税前总包 − 额度类福利', money(f.cashTotal)],
      ['非现金福利（额外）', '额度 ' + money(f.voucherAllowances) + ' + 其他估值 ' + money(f.perksValue),
        money(f.voucherAllowances + f.perksValue)]
    ].map(function (row) {
      return [row[0], '<span class="muted">' + row[1] + '</span>', row[2]];
    });
    return dataTable([{ label: '项目' }, { label: '说明' }, { label: '金额', cls: 'num' }], rows, 'cash-table');
  }

  /** 奖金区间条 */
  function bonusRangeHTML(plan, firstYear) {
    const factor = firstYear && firstYear.firstYearFactor ? firstYear.firstYearFactor : 1;
    const isProrated = factor < 1;
    const span = Math.max(1, plan.max - plan.min);
    const mark = function (value) { return ((value - plan.min) / span * 100).toFixed(1); };
    return '<div class="bonus-range">' +
      '<div class="bonus-range-head">' +
      '<span>奖金基数 ' + money(plan.base) + '（年 base 的 ' + U.fmtInputNum(plan.ratioPct) + '%）</span>' +
      '<span class="muted small">个人系数 × 部门系数</span></div>' +
      '<div class="range-track" role="img" aria-label="奖金区间 ' + money(plan.min) + ' 到 ' + money(plan.max) + '">' +
      '<span class="range-fill"></span>' +
      '<span class="range-marker is-neutral" style="left:' + mark(plan.mid) + '%" title="中性 ' + money(plan.mid) + '"></span>' +
      '<span class="range-marker is-current" style="left:' + mark(plan.amount) + '%" title="当前 ' + money(plan.amount) + '"></span>' +
      '</div>' +
      '<div class="range-labels"><span>' + moneyShort(plan.min) + '（' +
      U.fmtInputNum(plan.personalMin) + '×' + U.fmtInputNum(plan.deptMin) + '）</span>' +
      '<span>' + moneyShort(plan.max) + '（' +
      U.fmtInputNum(plan.personalMax) + '×' + U.fmtInputNum(plan.deptMax) + '）</span></div>' +
      (isProrated
        ? '<p class="range-note">以上是<b>全年</b>奖金区间。' + firstYear.startYear + ' 年 ' +
          firstYear.startMonth + ' 月入职，首年只按 ' + Math.round(factor * 100) +
          '% 折算：' + money(plan.min * factor) + ' ~ ' + money(plan.max * factor) +
          '（当前档 ' + money(plan.amount * factor) + '）。</p>'
        : '') +
      '<dl class="kv-grid compact">' +
      '<div class="kv"><dt>悲观</dt><dd>' + money(plan.min) + '</dd></div>' +
      '<div class="kv"><dt>中性</dt><dd>' + money(plan.mid) + '</dd></div>' +
      '<div class="kv"><dt>乐观</dt><dd>' + money(plan.max) + '</dd></div>' +
      '<div class="kv"><dt>倍数</dt><dd>' + (plan.min / Math.max(1, plan.base)).toFixed(2) + 'x ~ ' +
      (plan.max / Math.max(1, plan.base)).toFixed(2) + 'x 基数</dd></div>' +
      '</dl></div>';
  }

  /* ---------------------------- 对比 ---------------------------- */

  function compareRows(mode) {
    const suffix = mode === 'four' ? '（4 年）' : mode === 'avg' ? '（年均）' : '（首年）';
    return [
      { key: 'grossTotal', label: '税前总包' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).grossTotal; } },
      { key: 'netAnnual', label: '年税后到手' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).netAnnual; } },
      { key: 'hourlyNet', label: '税后时薪', type: 'money', better: 'high', value: function (it) { return it.calc.firstYear.hourlyNet; } },
      { key: 'guaranteedCash', label: '保底收入' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).guaranteedCash; } },
      { key: 'atRisk', label: '浮动部分' + suffix, type: 'money', better: 'none', value: function (it) { return dataOf(it.calc, mode).atRisk; } },
      { key: 'cashTotal', label: '现金口径（剔饭卡）' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).cashTotal; } },
      { key: 'voucherAllowances', label: '非现金福利' + suffix, type: 'money', better: 'none', value: function (it) { return dataOf(it.calc, mode).voucherAllowances; } },
      { key: 'annualBase', label: '年 base' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).annualBase; } },
      { key: 'bonus', label: '奖金' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).bonus; } },
      { key: 'equityVest', label: '股票归属' + suffix, type: 'money', better: 'none', value: function (it) { return dataOf(it.calc, mode).equityVest; } },
      { key: 'equityRatio', label: '股票占比', type: 'pct', better: 'none', value: function (it) { return dataOf(it.calc, mode).equityRatio; } },
      { key: 'signOn', label: '签字费' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).signOn; } },
      { key: 'allowances', label: '补贴合计' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).allowances; } },
      { key: 'vacationValue', label: '年假折算' + suffix, type: 'money', better: 'high', value: function (it) { return dataOf(it.calc, mode).vacationValue; } },
      { key: 'personalInsurance', label: '个人五险一金' + suffix, type: 'money', better: 'low', value: function (it) { return dataOf(it.calc, mode).personalInsurance; } },
      { key: 'companyInsurance', label: '公司五险一金' + suffix, type: 'money', better: 'none', value: function (it) { return dataOf(it.calc, mode).companyInsurance; } },
      { key: 'totalTax', label: '个税' + suffix, type: 'money', better: 'low', value: function (it) { return dataOf(it.calc, mode).totalTax; } },
      { key: 'monthlyNet', label: '常规月到手', type: 'money', better: 'high', value: function (it) { return it.calc.firstYear.monthlyNet; } },
      { key: 'companyCost', label: '公司总成本' + suffix, type: 'money', better: 'none', value: function (it) { return dataOf(it.calc, mode).companyCost; } },
      { key: 'fourYearGross', label: '4 年累计总包', type: 'money', better: 'high', value: function (it) { return it.calc.fourYear.grossTotal; }, hideInFour: true }
    ].filter(function (row) { return !(row.hideInFour && mode === 'four'); });
  }

  function compareView(state) {
    if (!state.offers.length) {
      return '<div class="view-head"><h2>对比看板</h2></div>' +
        '<section class="empty-state"><div class="empty-art" aria-hidden="true">⇄</div>' +
        '<h2>还没有可对比的 Offer</h2><p>先添加 offer，再回来看横向对比。</p>' +
        '<button class="btn primary" data-action="add">+ 添加 Offer</button></section>';
    }

    const mode = state.ui.compareMode || 'first';
    const rows = compareRows(mode);
    const items = state.offers.map(function (offer) {
      const full = C.computeOffer(offer, state.settings);
      return { offer: offer, calc: scenarioOf(state, full), full: full };
    });

    const sortKey = state.ui.sortKey || 'grossTotal';
    const sortDir = state.ui.sortDir || 'desc';
    const sortRow = rows.filter(function (r) { return r.key === sortKey; })[0];
    items.sort(function (a, b) {
      let av;
      let bv;
      if (sortRow) {
        av = sortRow.value(a);
        bv = sortRow.value(b);
      } else {
        av = a.offer.company || '';
        bv = b.offer.company || '';
      }
      if (typeof av === 'string' || typeof bv === 'string') {
        return String(av).localeCompare(String(bv), 'zh-CN') * (sortDir === 'asc' ? 1 : -1);
      }
      return (U.num(av) - U.num(bv)) * (sortDir === 'asc' ? 1 : -1);
    });

    const headerCells = '<th scope="col" class="sticky-col">指标</th>' + items.map(function (it) {
      return '<th scope="col" class="offer-col"><span class="compare-company">' + esc(it.offer.company || '未命名') + '</span>' +
        '<span class="compare-role">' + esc(it.offer.title || '未填写岗位') + '</span>' +
        (it.offer.isSample ? '<span class="tag sample">示例</span>' : '') + '</th>';
    }).join('');

    const bodyRows = rows.map(function (row) {
      const values = items.map(function (it) { return row.value(it); });
      const nums = values.filter(function (v) { return isFinite(U.num(v)); }).map(U.num);
      const max = nums.length ? Math.max.apply(null, nums) : 0;
      const min = nums.length ? Math.min.apply(null, nums) : 0;
      const canHighlight = items.length > 1 && row.better !== 'none' && max > min;
      const bestValue = canHighlight ? (row.better === 'low' ? min : max) : null;
      const worstValue = canHighlight ? (row.better === 'low' ? max : min) : null;

      const cells = values.map(function (value) {
        const v = U.num(value);
        const text = row.type === 'pct' ? pct(value) : (v > 0 ? money(value) : '<span class="muted">—</span>');
        const cls = ['num'];
        if (canHighlight && Math.abs(v - bestValue) < 0.01) cls.push('is-best');
        if (canHighlight && Math.abs(v - worstValue) < 0.01) cls.push('is-worst');
        return '<td class="' + cls.join(' ') + '">' + text + '</td>';
      }).join('');

      return '<tr><th scope="row" class="row-label sticky-col">' + row.label + '</th>' + cells + '</tr>';
    }).join('');

    const infoRows = [
      { label: '状态', value: function (it) { return statusBadge(it.offer.status); } },
      { label: '城市', value: function (it) { return esc(it.offer.city || '—'); } },
      { label: '奖金形式', value: function (it) { return esc(bonusModeLabel(it.offer)); } },
      { label: '入职时间', value: function (it) {
        const m = it.offer.comp.startMonth || 1;
        const y = it.offer.comp.startYear;
        return (y ? y + '-' : '') + String(m).padStart(2, '0') +
          (m === 1 ? '（满年）' : '（首年奖金 ' + Math.round(it.calc.firstYear.firstYearFactor * 100) + '%）');
      } },
      { label: '奖金区间', value: function (it) {
        const p = it.calc.firstYear.bonusPlan;
        return p && p.mode === 'coefficient' ? moneyShort(p.min) + ' ~ ' + moneyShort(p.max) : '—';
      } },
      { label: '公积金（个人 / 公司）', value: function (it) {
        return it.calc.social.housingFundPersonalPct + '% / ' + it.calc.social.housingFundCompanyPct + '%';
      } },
      { label: '社保基数（月）', value: function (it) {
        return money(it.calc.social.base) + (it.calc.social.cappedByMax ? '（已封顶）' : '');
      } },
      { label: '周工作时长', value: function (it) { return it.offer.comp.weeklyHours ? it.offer.comp.weeklyHours + ' 小时' : '—'; } },
      { label: '年假', value: function (it) { return it.offer.comp.vacationDays + ' 天'; } },
      { label: '截止日期', value: function (it) { return esc(it.offer.deadline || '—'); } }
    ].map(function (row) {
      return '<tr><th scope="row" class="row-label sticky-col">' + row.label + '</th>' +
        items.map(function (it) { return '<td>' + row.value(it) + '</td>'; }).join('') + '</tr>';
    }).join('');

    const sortOptions = rows.map(function (row) { return { id: row.key, label: row.label }; })
      .concat([{ id: 'company', label: '公司名' }]);

    const controls = '<div class="compare-controls">' +
      '<div class="segmented" role="group" aria-label="对比口径">' +
      ['first', 'avg', 'four'].map(function (m) {
        return '<button type="button" class="seg-btn' + (mode === m ? ' active' : '') + '" data-action="compare-mode" data-mode="' +
          m + '" aria-pressed="' + (mode === m) + '">' + MODE_LABELS[m] + '</button>';
      }).join('') + '</div>' +
      '<div class="sort-controls"><label class="sort-label" for="compare-sort">排序</label>' +
      '<select id="compare-sort" class="input select small">' + U.options(sortOptions, sortKey) + '</select>' +
      '<button type="button" class="btn ghost small" data-action="toggle-sort-dir" title="切换升降序">' +
      (sortDir === 'asc' ? '↑ 升序' : '↓ 降序') + '</button></div></div>';

    const singleHint = items.length < 2
      ? '<p class="inline-note">再添加一个 Offer，就能看到最优 / 最差高亮和并排对比。</p>'
      : '';

    return '<div class="view-head"><div><h2>对比看板</h2>' +
      '<p class="view-sub">当前口径：' + MODE_LABELS[mode] + ' · ' + SCENARIO_META[(state.ui.scenario || 'neutral')].label +
      '情景。绿色 = 最优，红色 = 最差。</p></div></div>' +
      scenarioSwitch(state, null) +
      controls + singleHint +
      chartsHTML(items, mode) +
      '<div class="legend"><span class="legend-item"><i class="dot best"></i>最优</span>' +
      '<span class="legend-item"><i class="dot worst"></i>最差</span>' +
      '<span class="legend-item muted">「常规月到手」「税后时薪」为单月 / 单小时口径，不受对比口径影响</span></div>' +
      '<div class="table-wrap compare-wrap" tabindex="0" role="region" aria-label="多 Offer 对比表格"><table class="data-table compare-table"><thead><tr>' +
      headerCells + '</tr></thead><tbody>' + bodyRows + infoRows + '</tbody></table></div>' +
      '<p class="footnote">提示：股票按授予价值与汇率折算，未考虑股价变化；个税与社保为简化估算，实际以工资条为准。</p>';
  }

  function chartsHTML(items, mode) {
    const modeLabel = mode === 'four' ? '4 年累计' : MODE_LABELS[mode];
    return '<div class="charts-grid">' +
      chartCard('税前总包', modeLabel, items, function (it) { return dataOf(it.calc, mode).grossTotal; }, 'gross') +
      chartCard('税后到手', modeLabel, items, function (it) { return dataOf(it.calc, mode).netAnnual; }, 'net') +
      chartCard('税后时薪', '单小时', items, function (it) { return it.calc.firstYear.hourlyNet; }, 'hourly') +
      '</div>';
  }

  function chartCard(title, note, items, getValue, cls) {
    const values = items.map(function (it) { return Math.max(0, U.num(getValue(it))); });
    const max = Math.max.apply(null, values.concat([1]));
    const rows = items.map(function (it, index) {
      const value = values[index];
      const width = max > 0 ? Math.max(0, value / max * 100) : 0;
      return '<div class="chart-row">' +
        '<span class="chart-label" title="' + esc(it.offer.company || '未命名') + '">' +
        esc(it.offer.company || '未命名') + '</span>' +
        '<span class="bar-track"><span class="bar-fill ' + cls + '" style="width:' + width.toFixed(2) + '%"></span></span>' +
        '<span class="chart-value">' + moneyShort(value) + '</span></div>';
    }).join('');
    return '<section class="chart-card"><div class="chart-head"><h3>' + title + '</h3>' +
      '<span class="chart-note">' + note + '</span></div>' + rows + '</section>';
  }

  /* ---------------------------- 决策分析 ---------------------------- */

  function weightSlider(dim, value) {
    return '<div class="weight-row">' +
      '<div class="weight-head"><span>' + esc(dim.label) + '</span>' +
      '<b class="weight-value" data-weight-for="' + dim.id + '">' + Math.round(U.num(value)) + '%</b></div>' +
      '<input class="slider" type="range" min="0" max="60" step="5" value="' + U.num(value) +
      '" data-kind="number" data-path="ui.weights.' + dim.id + '" data-min="0" ' +
      'aria-label="' + esc(dim.label) + '权重">' +
      '<span class="field-hint">' + esc(dim.hint) + '</span>' +
      '</div>';
  }

  function scoreBars(item) {
    const dims = [
      ['money', '钱', item.parts.money],
      ['hourly', '时薪', item.parts.hourly],
      ['floor', '确定性', item.parts.floor],
      ['growth', '成长', item.parts.growth],
      ['life', '生活', item.parts.life]
    ];
    return '<div class="score-bars">' + dims.map(function (d) {
      return '<div class="score-bar-row">' +
        '<span class="score-bar-label">' + d[1] + '</span>' +
        '<span class="bar-track"><span class="bar-fill dim-' + d[0] +
        '" style="width:' + clampPct(d[2]) + '%"></span></span>' +
        '<span class="score-bar-value">' + Math.round(d[2]) + '</span></div>';
    }).join('') + '</div>';
  }

  function clampPct(value) {
    const n = U.num(value);
    return Math.max(0, Math.min(100, n)).toFixed(1);
  }

  function insightView(state) {
    const insight = root.ODInsight ? root.ODInsight.analyze(state) : null;
    if (!insight) {
      return '<div class="view-head"><h2>决策分析</h2></div>' +
        '<section class="empty-state"><div class="empty-art" aria-hidden="true">◎</div>' +
        '<h2>先添加至少一份 Offer</h2><p>有数据之后，这里会给每份 offer 一份点评和综合排序。</p>' +
        '<button class="btn primary" data-action="add">+ 添加 Offer</button></section>';
    }

    const weights = '<section class="panel static weights-panel"><div class="panel-head"><h3>权衡权重</h3>' +
      '<p class="panel-desc">分数是相对最高值算的，改权重会立刻重排</p></div>' +
      '<div class="panel-body">' +
      insight.dimensions.map(function (dim) {
        return weightSlider(dim, insight.weights[dim.id]);
      }).join('') +
      '<button class="btn ghost small" data-action="reset-weights" type="button">恢复默认权重</button>' +
      '</div></section>';

    const advicePoints = insight.advice.points.map(function (point) {
      return '<li class="advice-point is-' + (point.tone || 'neutral') + '">' + esc(point.text) + '</li>';
    }).join('');

    const advice = '<section class="advice-card"><h3>' + esc(insight.advice.headline) + '</h3>' +
      '<ul class="advice-list">' + advicePoints + '</ul></section>';

    const cards = insight.items.map(function (item) {
      const offer = item.offer;
      const first = item.calc.firstYear;
      const four = item.calc.fourYear;
      const notes = item.notes.map(function (note) {
        return '<li class="note is-' + note.tone + '">' + esc(note.text) + '</li>';
      }).join('');

      return '<article class="score-card' + (item.rank === 1 ? ' is-top' : '') + '">' +
        '<header class="score-head">' +
        '<span class="rank-badge">' + item.rank + '</span>' +
        '<div class="score-title"><h3>' + esc(offer.company || '未命名公司') + '</h3>' +
        '<p class="muted small">' + esc(offer.title || '未填岗位') +
        (offer.city ? ' · ' + esc(offer.city) : '') + '</p></div>' +
        '<span class="score-value">' + item.score + '</span></header>' +
        '<dl class="score-facts">' +
        '<div><dt>4 年税后</dt><dd>' + money(four.netAnnual) + '</dd></div>' +
        '<div><dt>首年税后</dt><dd>' + money(first.netAnnual) + '</dd></div>' +
        '<div><dt>税后时薪</dt><dd>' + money(first.hourlyNet) + '</dd></div>' +
        '<div><dt>保底占比</dt><dd>' + pct(item.guaranteedRatio, 0) + '</dd></div>' +
        '</dl>' +
        scoreBars(item) +
        '<ul class="note-list">' + notes + '</ul>' +
        '<div class="score-foot"><button class="btn tiny" data-action="open-detail" data-id="' +
        esc(offer.id) + '">看明细</button></div>' +
        '</article>';
    }).join('');

    return '<div class="view-head"><div><h2>决策分析</h2>' +
      '<p class="view-sub">分数只用来排序，结论看下面的文字。主观项（成长 / 稳定）在编辑页打分。</p></div></div>' +
      '<div class="insight-grid">' + weights + advice + '</div>' +
      '<div class="score-grid">' + cards + '</div>' +
      '<p class="footnote">评分口径：钱 = 4 年税后；时薪 = 首年税后 ÷ 年工时；确定性 = 保底收入占税前总包；' +
      '成长 / 稳定 = 你打的分；生活 = 周工时与年假折算。所有维度按当前几份 offer 的最高值归一化到 100 分。</p>';
  }

  /* ---------------------------- 设置 ---------------------------- */

  function settingsView(state) {
    const settings = state.settings;
    const presetOptions = CONFIG.basePresets.map(function (p) {
      return { id: p.id, label: p.name };
    });
    const preset = CONFIG.basePresets.filter(function (p) { return p.id === settings.basePreset; })[0];

    const form = '<div class="form-grid">' +
      numField('专项附加扣除（合计）', 'settings.specialDeductionMonthly', settings.specialDeductionMonthly, {
        suffix: '元/月',
        hint: '子女教育、房贷利息、赡养老人等合计，用于个税计算，默认 0'
      }) +
      selectField('2028 年起年终奖计税', 'settings.assumeSeparateBonusBeyondPolicy', String(settings.assumeSeparateBonusBeyondPolicy), [
        { id: 'true', label: '假设仍可单独计税（与现状一致）' },
        { id: 'false', label: '保守：只能并入综合所得' }
      ], {
        hint: '政策执行至 2027-12-31；选保守口径后个税会更高'
      }) +
      numField('年工作日数', 'settings.workdaysPerYear', settings.workdaysPerYear, {
        suffix: '天/年', min: 1,
        hint: '按工作日发放的补贴用它折算月均，默认 250'
      }) +
      selectField('社保基数上下限预设', 'settings.basePreset', settings.basePreset, presetOptions, {
        hint: '选择城市会填入参考上下限，仍可手动修改'
      }) +
      numField('基数下限', 'settings.baseMin', settings.baseMin === null ? '' : settings.baseMin, {
        suffix: '元/月', placeholder: '留空 = 不限制',
        hint: '低于下限时按最低基数缴纳'
      }) +
      numField('基数上限', 'settings.baseMax', settings.baseMax === null ? '' : settings.baseMax, {
        suffix: '元/月', placeholder: '留空 = 不限制',
        hint: '高于上限时按最高基数缴纳'
      }) +
      '</div>' +
      (preset && preset.throughYear
        ? '<p class="inline-note">当前预设覆盖到 ' + preset.throughYear + ' 年。' +
          '社保年度通常 7 月调整，入职年份更晚时请核对当地社保局公布的新值。</p>'
        : '');

    const rateItems = [
      ['养老', '8%', '16%'],
      ['医疗', '2% + 3 元大病', '9.8%'],
      ['失业', '0.5%', '0.5%'],
      ['工伤', '不缴', '0.4%'],
      ['生育', '不缴', '0.8%'],
      ['公积金', '各 offer 单独填', '各 offer 单独填']
    ];
    const rates = '<div class="rate-table" role="table" aria-label="社保与公积金比例">' +
      '<div class="rate-cell rate-head" role="columnheader">项目</div>' +
      '<div class="rate-cell rate-head" role="columnheader">个人</div>' +
      '<div class="rate-cell rate-head" role="columnheader">公司</div>' +
      rateItems.map(function (row) {
        return '<div class="rate-cell rate-name" role="rowheader">' + row[0] + '</div>' +
          '<div class="rate-cell" role="cell">' + row[1] + '</div>' +
          '<div class="rate-cell" role="cell">' + row[2] + '</div>';
      }).join('') +
      '</div><p class="inline-note">这些比例写在 <code>config.js</code> 的 <code>social</code> 里；' +
      '不同城市 / 年份可自行调整。个税起征点与税率表也在 <code>config.js</code> 中。</p>';

    return '<div class="view-head"><div><h2>设置</h2>' +
      '<p class="view-sub">这些设置对所有 offer 生效，用于保证对比口径一致。</p></div></div>' +
      '<div class="settings-grid">' +
      staticPanel('个税与社保参数', form, '即时保存') +
      staticPanel('当前社保 / 公积金比例', rates, '简化口径，可按城市修改配置') +
      staticPanel('数据存储',
        '<dl class="kv-grid compact">' +
        '<div class="kv"><dt>当前存储</dt><dd>' +
        (state.ui && state.ui.storageMode === 'server'
          ? '本地文件 <code>data/state.json</code>'
          : '浏览器 localStorage') + '</dd></div>' +
        '<div class="kv"><dt>文件路径</dt><dd class="path-value">' +
        (state.ui && state.ui.dataPath ? esc(state.ui.dataPath) : '—') + '</dd></div>' +
        '<div class="kv"><dt>自动备份</dt><dd><code>data/state.bak.json</code> · <code>data/history/</code></dd></div>' +
        '</dl>' +
        '<p class="inline-note">用 <code>python3 serve.py</code> 启动时，每次修改都会写入本地 JSON 文件，' +
        '浏览器只做缓存；直接用 <code>file://</code> 打开时才会退回 localStorage。' +
        '换浏览器、清缓存都不会丢数据。</p>',
        '数据落在磁盘上，而不是浏览器里') +
      staticPanel('数据管理',
        '<div class="data-actions">' +
        '<button class="btn primary" data-action="export">导出 JSON</button>' +
        '<button class="btn ghost" data-action="import">导入 JSON</button>' +
        '<button class="btn ghost" data-action="load-sample">载入示例数据</button>' +
        '<button class="btn ghost danger-text" data-action="reset-all">清空全部数据</button>' +
        '</div><p class="inline-note">导出文件包含所有 offer 与当前设置。导入会覆盖现有数据（会二次确认）。' +
        storageFootnote(state) + '</p>',
        '备份、恢复、重置') +
      '</div>' +
      '<p class="footnote">当前版本 ' + CONFIG.appVersion +
      ' · 计算口径见 README.md。若发现数字与工资条差异较大，优先检查社保基数上下限、奖金系数与补贴是否重复填写。</p>';
  }

  root.ODUI = {
    editorView: editorView,
    updateConditionals: updateConditionals,
    liveStripHTML: liveStripHTML,
    summaryHTML: summaryHTML,
    listView: listView,
    detailView: detailView,
    compareView: compareView,
    insightView: insightView,
    settingsView: settingsView,
    statusBadge: statusBadge,
    sampleTag: sampleTag,
    scenarioOf: scenarioOf
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
