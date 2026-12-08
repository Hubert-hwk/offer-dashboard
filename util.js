/**
 * 通用工具：数字解析 / 格式化 / 对象路径读写 / HTML 转义。
 * 浏览器全局：window.ODUtil
 */
(function (root) {
  'use strict';

  const U = {};

  /** 解析用户输入或 JSON 中的数字，容忍千分位、空格、¥、% */
  U.num = function (value, fallback) {
    const d = fallback === undefined ? 0 : fallback;
    if (value === null || value === undefined || value === '') return d;
    if (typeof value === 'number') return isFinite(value) ? value : d;
    const n = Number(String(value).replace(/[,，\s¥%]/g, ''));
    return isFinite(n) ? n : d;
  };

  /** 限制数值范围 */
  U.clamp = function (value, min, max) {
    let v = U.num(value);
    if (min !== null && min !== undefined && v < min) v = min;
    if (max !== null && max !== undefined && v > max) v = max;
    return v;
  };

  /** 数字分组，最多保留 maxFrac 位小数（自动去掉末尾 0） */
  U.groupNumber = function (value, maxFrac) {
    const v = U.num(value);
    const frac = maxFrac === undefined ? 2 : maxFrac;
    const negative = v < 0;
    const fixed = Math.abs(v).toFixed(frac);
    const parts = fixed.split('.');
    let intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    let fracPart = parts[1] ? parts[1].replace(/0+$/, '') : '';
    if (fracPart) fracPart = '.' + fracPart;
    return (negative ? '-' : '') + intPart + fracPart;
  };

  /** 整数金额（四舍五入后加千分位） */
  U.fmtInt = function (value) {
    return U.groupNumber(Math.round(U.num(value)), 0);
  };

  U.fmtMoney = function (value) {
    return '¥' + U.fmtInt(value);
  };

  /** 大额金额缩写：万 / 亿，用于图表标签 */
  U.fmtMoneyShort = function (value) {
    const v = U.num(value);
    const abs = Math.abs(v);
    if (abs >= 1e8) return (v / 1e8).toFixed(2).replace(/\.?0+$/, '') + ' 亿';
    if (abs >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + ' 万';
    return U.fmtInt(v);
  };

  /** 输入框展示用数字：带千分位，保留最多 2 位小数 */
  U.fmtInputNum = function (value) {
    return U.groupNumber(value, 2);
  };

  /** 比率 → 百分比文本 */
  U.fmtPct = function (ratio, digits) {
    const d = digits === undefined ? 1 : digits;
    return (U.num(ratio) * 100).toFixed(d) + '%';
  };

  /** HTML 转义，所有用户输入渲染前必须经过它 */
  U.escape = function (value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  };

  /** 对象路径读取，如 comp.monthlyBase */
  U.getPath = function (obj, path) {
    return String(path).split('.').reduce(function (cur, key) {
      return cur === null || cur === undefined ? undefined : cur[key];
    }, obj);
  };

  /** 对象路径写入（会补建中间对象） */
  U.setPath = function (obj, path, value) {
    const keys = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i];
      if (typeof cur[key] !== 'object' || cur[key] === null) cur[key] = {};
      cur = cur[key];
    }
    cur[keys[keys.length - 1]] = value;
    return obj;
  };

  U.deepClone = function (obj) {
    if (typeof structuredClone === 'function') {
      try { return structuredClone(obj); } catch (e) { /* fallthrough */ }
    }
    return JSON.parse(JSON.stringify(obj));
  };

  U.uid = function (prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  };

  /** 今天之后的天数（用于 offer 截止日提醒） */
  U.daysUntil = function (dateStr) {
    if (!dateStr) return null;
    const target = new Date(dateStr + 'T23:59:59');
    if (isNaN(target.getTime())) return null;
    return Math.ceil((target.getTime() - Date.now()) / 86400000);
  };

  /** 生成 <option> 列表 */
  U.options = function (items, selected) {
    return items.map(function (item) {
      const value = item.value === undefined ? item.id : item.value;
      const label = item.label === undefined ? item.name : item.label;
      return '<option value="' + U.escape(value) + '"' +
        (String(value) === String(selected) ? ' selected' : '') + '>' +
        U.escape(label) + '</option>';
    }).join('');
  };

  root.ODUtil = U;
})(typeof globalThis !== 'undefined' ? globalThis : this);
