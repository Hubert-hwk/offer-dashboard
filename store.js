/**
 * 数据层：Offer 数据结构、示例数据、localStorage 读写、导入导出。
 * 浏览器全局：window.ODStore
 */
(function (root) {
  'use strict';

  const U = root.ODUtil;
  const CONFIG = root.OD_CONFIG;
  const STORAGE_KEY = CONFIG.storageKey;

  const STATUS = [
    { id: 'pending', label: '待定' },
    { id: 'offered', label: '已发' },
    { id: 'declined', label: '已拒' },
    { id: 'signed', label: '已签' }
  ];
  const STATUS_MAP = STATUS.reduce(function (map, item) {
    map[item.id] = item.label;
    return map;
  }, {});

  const WORK_MODES = [
    { id: 'onsite', label: '坐班' },
    { id: 'hybrid', label: '混合办公' },
    { id: 'remote', label: '远程' }
  ];
  const WORK_MODE_MAP = WORK_MODES.reduce(function (map, item) {
    map[item.id] = item.label;
    return map;
  }, {});

  const EQUITY_TYPES = [
    { id: 'none', label: '无' },
    { id: 'rsu', label: 'RSU（限制性股票）' },
    { id: 'option', label: '期权' }
  ];
  const EQUITY_MAP = EQUITY_TYPES.reduce(function (map, item) {
    map[item.id] = item.label;
    return map;
  }, {});

  const BONUS_MODES = [
    { id: 'months', label: '按 N 个月月薪' },
    { id: 'fixed', label: '固定金额' },
    { id: 'coefficient', label: '基数 × 个人系数 × 部门系数' }
  ];

  const EQUITY_CURRENCIES = [
    { id: 'CNY', label: '人民币 CNY' },
    { id: 'USD', label: '美元 USD' }
  ];

  const ALLOWANCE_UNITS = [
    { id: 'month', label: '元 / 月' },
    { id: 'workday', label: '元 / 工作日' }
  ];

  /** 补贴性质：现金计税 / 现金免税 / 额度（饭卡、内购券，不能提现） */
  const ALLOWANCE_KINDS = [
    { id: 'cashTax', label: '现金·计税' },
    { id: 'cashFree', label: '现金·免税' },
    { id: 'voucher', label: '额度·非现金' }
  ];
  const ALLOWANCE_KIND_MAP = ALLOWANCE_KINDS.reduce(function (map, item) {
    map[item.id] = item.label;
    return map;
  }, {});

  /** 补贴默认值：房补按月且计税，餐补按工作日且不走个税 */
  function defaultAllowances() {
    return {
      housing: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
      meal: { amount: 0, unit: 'workday', years: 0, kind: 'voucher' },
      transport: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
      phone: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
      other: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' }
    };
  }

  /* ---------------------------- 默认结构 ---------------------------- */

  function defaultComp() {
    return {
      monthlyBase: 20000,
      salaryMonths: 15,
      bonusMode: 'months',
      bonusMonths: 2,
      bonusFixed: 0,
      bonusRatioPct: 12,
      bonusPersonalMin: 0.6,
      bonusPersonalMid: 1,
      bonusPersonalMax: 1.5,
      bonusDeptMin: 1,
      bonusDeptMid: 1.5,
      bonusDeptMax: 3,
      bonusPayLagMonths: 0,
      bonusCycleStartMonth: 1,
      signOn: 0,
      signOnInstallments: 0,
      signOnClawbackYears: 0,
      probationMonths: 0,
      probationPayPercent: 100,
      raisePct: 0,
      startYear: new Date().getFullYear(),
      startMonth: 1,
      equityType: 'none',
      equityTotal: 0,
      equityCurrency: 'CNY',
      equityFxRate: 7.2,
      equityYears: 4,
      equityCliffYears: 1,
      vesting: [25, 25, 25, 25],
      allowances: defaultAllowances(),
      oneTimeAllowance: 0,
      perksValue: 0,
      housingFundPersonalPct: 12,
      housingFundCompanyPct: 12,
      socialBaseMode: 'actual',
      socialBaseManual: 0,
      sideInsurance: 'no',
      sideInsuranceNote: '',
      vacationDays: 5,
      perks: {
        meal: false,
        shuttle: false,
        gym: false,
        checkup: false,
        snacks: false
      },
      perksNote: '',
      workHours: '',
      overtime: '',
      weeklyHours: 40,
      growthScore: 3,
      stabilityScore: 3,
      lifeScore: 0,
      optionStrike: 0,
      nonCompete: '',
      notes: ''
    };
  }

  function defaultSettings() {
    return {
      specialDeductionMonthly: 0,
      basePreset: 'custom',
      baseMin: null,
      baseMax: null,
      workdaysPerYear: 250,
      // 2028 年起年终奖是否仍可按「单独计税」估算
      // 政策执行至 2027-12-31，默认假设延续（与现状一致），风险单独量化展示
      assumeSeparateBonusBeyondPolicy: true
    };
  }

  function nowIso() {
    return new Date().toISOString();
  }

  /** 新建一份空白 offer */
  function createOffer(overrides) {
    const offer = {
      id: 'offer-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      company: '',
      title: '',
      level: '',
      workContent: '',
      city: '',
      department: '',
      manager: '',
      workMode: 'onsite',
      flexNote: '',
      interviewRounds: '',
      interviewNotes: '',
      deadline: '',
      status: 'pending',
      comp: defaultComp(),
      isSample: false,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    return overrides ? mergeOffer(offer, overrides) : offer;
  }

  /** 首次打开时的示例 offer，界面上会标注「示例，可删除」 */
  function sampleOffer() {
    const deadline = new Date();
    deadline.setDate(deadline.getDate() + 14);

    const offer = createOffer({
      company: '星澜科技',
      title: '高级前端工程师',
      level: 'P6',
      city: '北京',
      department: '增长平台',
      manager: '前端负责人',
      workMode: 'hybrid',
      flexNote: '每周 3 天到岗，弹性上下班',
      workContent: '负责增长中台的前端架构与性能优化，带 2 人小组。',
      interviewRounds: '4 轮（3 技术 + 1 HR）',
      interviewNotes: '节奏快，面试官关注工程化与性能优化经验。',
      deadline: deadline.toISOString().slice(0, 10),
      status: 'offered',
      isSample: true
    });

    offer.comp = mergeComp(defaultComp(), {
      monthlyBase: 32000,
      salaryMonths: 16,
      bonusMode: 'coefficient',
      bonusRatioPct: 10,
      bonusPersonalMin: 0.7,
      bonusPersonalMid: 1,
      bonusPersonalMax: 1.3,
      bonusDeptMin: 1,
      bonusDeptMid: 1.5,
      bonusDeptMax: 2,
      signOn: 50000,
      signOnInstallments: 0,
      signOnClawbackYears: 1,
      probationMonths: 3,
      probationPayPercent: 100,
      raisePct: 5,
      equityType: 'rsu',
      equityTotal: 60000,
      equityCurrency: 'USD',
      equityFxRate: 7.2,
      equityYears: 4,
      equityCliffYears: 1,
      vesting: [25, 25, 25, 25],
      allowances: {
        housing: { amount: 1500, unit: 'month', years: 1, kind: 'cashTax' },
        meal: { amount: 30, unit: 'workday', years: 0, kind: 'voucher' },
        transport: { amount: 300, unit: 'month', years: 0, kind: 'cashTax' },
        phone: { amount: 100, unit: 'month', years: 0, kind: 'cashTax' },
        other: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' }
      },
      oneTimeAllowance: 10000,
      perksValue: 3000,
      startMonth: 7,
      housingFundPersonalPct: 12,
      housingFundCompanyPct: 12,
      socialBaseMode: 'actual',
      sideInsurance: 'yes',
      sideInsuranceNote: '补充医疗 + 意外险',
      vacationDays: 10,
      perks: { meal: true, shuttle: false, gym: true, checkup: true, snacks: true },
      perksNote: '免费三餐、健身房、年度体检',
      workHours: '10-7-5',
      overtime: '偶尔加班，忙季 995',
      weeklyHours: 45,
      nonCompete: '离职后 3 个月竞业，补偿 30%',
      notes: '示例数据，可删除。把这里的字段换成你真实 offer 即可。'
    });
    offer.updatedAt = nowIso();
    return offer;
  }

  /* ---------------------------- 归一化 ---------------------------- */

  function asText(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function asNonNeg(value) {
    return Math.max(0, U.num(value));
  }

  function mergeComp(base, raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const comp = Object.assign({}, base, src);

    comp.monthlyBase = asNonNeg(comp.monthlyBase);
    comp.salaryMonths = Math.max(12, Math.round(U.num(comp.salaryMonths, 12)));
    comp.bonusMode = ['fixed', 'coefficient', 'months'].indexOf(comp.bonusMode) >= 0
      ? comp.bonusMode : 'months';
    comp.bonusMonths = asNonNeg(comp.bonusMonths);
    comp.bonusFixed = asNonNeg(comp.bonusFixed);
    comp.bonusRatioPct = U.clamp(comp.bonusRatioPct, 0, 200);
    comp.bonusPersonalMin = asNonNeg(comp.bonusPersonalMin);
    comp.bonusPersonalMid = asNonNeg(comp.bonusPersonalMid);
    comp.bonusPersonalMax = asNonNeg(comp.bonusPersonalMax);
    comp.bonusDeptMin = asNonNeg(comp.bonusDeptMin);
    comp.bonusDeptMid = asNonNeg(comp.bonusDeptMid);
    comp.bonusDeptMax = asNonNeg(comp.bonusDeptMax);
    comp.bonusPayLagMonths = Math.max(0, Math.min(24, Math.round(U.num(comp.bonusPayLagMonths))));
    comp.bonusCycleStartMonth = Math.max(1, Math.min(12, Math.round(U.num(comp.bonusCycleStartMonth, 1))));
    comp.signOn = asNonNeg(comp.signOn);
    comp.signOnInstallments = Math.max(0, Math.round(U.num(comp.signOnInstallments)));
    comp.signOnClawbackYears = asNonNeg(comp.signOnClawbackYears);
    comp.probationMonths = Math.max(0, Math.min(12, Math.round(U.num(comp.probationMonths))));
    comp.startMonth = Math.max(1, Math.min(12, Math.round(U.num(comp.startMonth, 1))));
    comp.startYear = Math.max(2000, Math.min(2100, Math.round(U.num(comp.startYear, new Date().getFullYear()))));
    comp.perksValue = asNonNeg(comp.perksValue);
    comp.probationPayPercent = U.clamp(comp.probationPayPercent, 0, 100);
    comp.raisePct = U.num(comp.raisePct);
    comp.equityType = ['rsu', 'option', 'none'].indexOf(comp.equityType) >= 0 ? comp.equityType : 'none';
    comp.equityTotal = asNonNeg(comp.equityTotal);
    comp.equityCurrency = comp.equityCurrency === 'USD' ? 'USD' : 'CNY';
    comp.equityFxRate = Math.max(0.01, U.num(comp.equityFxRate, 7.2));
    comp.equityYears = Math.max(1, Math.round(U.num(comp.equityYears, 4)));
    comp.equityCliffYears = Math.max(0, Math.round(U.num(comp.equityCliffYears, 1)));
    if (!Array.isArray(comp.vesting)) comp.vesting = [25, 25, 25, 25];
    comp.vesting = [0, 1, 2, 3].map(function (i) { return asNonNeg(comp.vesting[i]); });

    comp.allowances = normalizeAllowances(comp.allowances);

    comp.oneTimeAllowance = asNonNeg(comp.oneTimeAllowance);
    comp.housingFundPersonalPct = U.clamp(comp.housingFundPersonalPct, 0, 100);
    comp.housingFundCompanyPct = U.clamp(comp.housingFundCompanyPct, 0, 100);
    comp.socialBaseMode = comp.socialBaseMode === 'manual' ? 'manual' : 'actual';
    comp.socialBaseManual = asNonNeg(comp.socialBaseManual);
    comp.sideInsurance = comp.sideInsurance === 'yes' ? 'yes' : 'no';
    comp.sideInsuranceNote = asText(comp.sideInsuranceNote);
    comp.vacationDays = asNonNeg(comp.vacationDays);
    comp.perks = Object.assign(
      { meal: false, shuttle: false, gym: false, checkup: false, snacks: false },
      comp.perks && typeof comp.perks === 'object' ? comp.perks : {}
    );
    Object.keys(comp.perks).forEach(function (k) { comp.perks[k] = !!comp.perks[k]; });
    comp.perksNote = asText(comp.perksNote);
    comp.workHours = asText(comp.workHours);
    comp.overtime = asText(comp.overtime);
    comp.weeklyHours = asNonNeg(comp.weeklyHours);
    comp.growthScore = U.clamp(comp.growthScore, 1, 5);
    comp.stabilityScore = U.clamp(comp.stabilityScore, 1, 5);
    comp.lifeScore = U.clamp(comp.lifeScore, 0, 5);
    comp.optionStrike = asNonNeg(comp.optionStrike);
    comp.nonCompete = asText(comp.nonCompete);
    comp.notes = asText(comp.notes);
    return comp;
  }

  /** 兼容旧字段：taxable / cash → kind */
  function allowanceKindOf(raw) {
    if (raw && ['cashTax', 'cashFree', 'voucher'].indexOf(raw.kind) >= 0) return raw.kind;
    if (raw && raw.cash === false) return 'voucher';
    if (raw && raw.taxable === false) return 'cashFree';
    return 'cashTax';
  }

  /** 补贴归一化：旧版本是纯数字（元/月、长期、应税），新版本是对象 */
  function normalizeAllowances(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = defaultAllowances();
    Object.keys(out).forEach(function (key) {
      const value = src[key];
      if (value && typeof value === 'object') {
        out[key] = {
          amount: asNonNeg(value.amount),
          unit: value.unit === 'workday' ? 'workday' : 'month',
          years: Math.max(0, Math.round(U.num(value.years))),
          kind: allowanceKindOf(value)
        };
      } else if (value !== undefined && value !== null && value !== '') {
        out[key] = {
          amount: asNonNeg(value),
          unit: 'month',
          years: 0,
          kind: 'cashTax'
        };
      }
    });
    return out;
  }

  /** 把外部数据（导入 / 旧版本）修补成完整结构 */
  function normalizeOffer(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const base = createOffer();
    const offer = Object.assign({}, base, raw, {
      id: asText(raw.id) || base.id,
      company: asText(raw.company),
      title: asText(raw.title),
      level: asText(raw.level),
      workContent: asText(raw.workContent),
      city: asText(raw.city),
      department: asText(raw.department),
      manager: asText(raw.manager),
      workMode: WORK_MODE_MAP[raw.workMode] ? raw.workMode : 'onsite',
      flexNote: asText(raw.flexNote),
      interviewRounds: asText(raw.interviewRounds),
      interviewNotes: asText(raw.interviewNotes),
      deadline: asText(raw.deadline),
      status: STATUS_MAP[raw.status] ? raw.status : 'pending',
      isSample: !!raw.isSample,
      createdAt: asText(raw.createdAt) || base.createdAt,
      updatedAt: asText(raw.updatedAt) || base.updatedAt
    });
    offer.comp = mergeComp(defaultComp(), raw.comp);
    return offer;
  }

  function normalizeSettings(raw) {
    const base = defaultSettings();
    const src = raw && typeof raw === 'object' ? raw : {};
    const settings = Object.assign({}, base, src);
    settings.specialDeductionMonthly = asNonNeg(settings.specialDeductionMonthly);
    settings.basePreset = asText(settings.basePreset) || 'custom';
    const validPreset = CONFIG.basePresets.some(function (p) { return p.id === settings.basePreset; });
    if (!validPreset) settings.basePreset = 'custom';
    settings.baseMin = settings.baseMin === null || settings.baseMin === undefined || settings.baseMin === ''
      ? null : asNonNeg(settings.baseMin);
    settings.baseMax = settings.baseMax === null || settings.baseMax === undefined || settings.baseMax === ''
      ? null : asNonNeg(settings.baseMax);
    settings.workdaysPerYear = Math.max(1, Math.round(U.num(settings.workdaysPerYear, CONFIG.workdaysPerYear || 250)));
    settings.assumeSeparateBonusBeyondPolicy =
      settings.assumeSeparateBonusBeyondPolicy === false || settings.assumeSeparateBonusBeyondPolicy === 'false'
        ? false : true;
    return settings;
  }

  /** 内部深合并，用于 createOffer(overrides) */
  function mergeOffer(base, overrides) {
    const offer = Object.assign({}, base, overrides);
    offer.comp = mergeComp(base.comp, overrides.comp);
    return offer;
  }

  /* ---------------------------- 服务端文件存储 ---------------------------- */

  /**
   * 由 serve.py 提供的 /api/state：
   * - GET  读取 data/state.json
   * - PUT  原子写入 data/state.json（并保留上一版与若干快照）
   * 用 file:// 打开时不可用，会自动回退到 localStorage。
   */
  const API_STATE = '/api/state';
  const API_TIMEOUT = 3500;

  function payloadOf(state) {
    return {
      app: 'offer-dashboard',
      version: CONFIG.appVersion,
      savedAt: nowIso(),
      offers: state.offers,
      settings: state.settings
    };
  }

  /** 把任意来源的 payload 修补成内部结构 */
  function normalizePayload(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    return {
      offers: Array.isArray(data.offers) ? data.offers.map(normalizeOffer).filter(Boolean) : [],
      settings: normalizeSettings(data.settings),
      savedAt: asText(data.savedAt) || null
    };
  }

  function fetchWithTimeout(url, options) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch 不可用'));
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(function () {
      if (controller) controller.abort();
    }, API_TIMEOUT);
    const opts = Object.assign({}, options || {});
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).finally(function () { clearTimeout(timer); });
  }

  /** 读取服务端状态：{ available, data, path, savedAt } */
  function loadServer() {
    return fetchWithTimeout(API_STATE, { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) return { available: false };
        return response.json().then(function (json) {
          if (!json || json.ok !== true) return { available: false };
          return {
            available: true,
            path: asText(json.path),
            savedAt: asText(json.savedAt),
            data: json.data ? normalizePayload(json.data) : null
          };
        });
      })
      .catch(function () {
        return { available: false };
      });
  }

  /** 写入服务端状态 */
  function saveServer(state) {
    return fetchWithTimeout(API_STATE, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadOf(state))
    })
      .then(function (response) {
        return response.json().then(function (json) {
          if (!response.ok || !json || json.ok !== true) {
            return { ok: false, error: (json && json.error) || response.status };
          }
          return { ok: true, path: json.path, savedAt: json.savedAt };
        });
      })
      .catch(function (error) {
        return { ok: false, error: error && error.message };
      });
  }

  /* ---------------------------- 持久化 ---------------------------- */

  let storageBroken = false;

  function load() {
    let raw = null;

    // 1) 访问 localStorage 本身失败：本次会话禁用保存
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      console.warn('浏览器拒绝访问 localStorage。', error);
      storageBroken = true;
      return {
        offers: [sampleOffer()],
        settings: defaultSettings(),
        savedAt: null,
        storageError: true,
        corrupted: false
      };
    }

    if (!raw) {
      return {
        offers: [sampleOffer()],
        settings: defaultSettings(),
        savedAt: null,
        storageError: false,
        corrupted: false
      };
    }

    // 2) 数据存在但 JSON 损坏：允许用户继续编辑并覆盖保存
    try {
      const parsed = JSON.parse(raw);
      const offers = Array.isArray(parsed.offers)
        ? parsed.offers.map(normalizeOffer).filter(Boolean)
        : [];
      return {
        offers: offers,
        settings: normalizeSettings(parsed.settings),
        savedAt: asText(parsed.savedAt) || null,
        storageError: false,
        corrupted: false
      };
    } catch (error) {
      console.warn('本地数据损坏，已载入示例数据。', error);
      return {
        offers: [sampleOffer()],
        settings: defaultSettings(),
        savedAt: null,
        storageError: false,
        corrupted: true
      };
    }
  }

  function save(state) {
    if (storageBroken) return { ok: false, error: 'storage-unavailable' };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        app: 'offer-dashboard',
        version: CONFIG.appVersion,
        savedAt: nowIso(),
        offers: state.offers,
        settings: state.settings
      }));
      return { ok: true };
    } catch (error) {
      console.warn('保存本地数据失败。', error);
      return { ok: false, error: error };
    }
  }

  function clearStorage() {
    try {
      localStorage.removeItem(STORAGE_KEY);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* ---------------------------- 导入 / 导出 ---------------------------- */

  function exportPayload(state) {
    return {
      app: 'offer-dashboard',
      version: CONFIG.appVersion,
      exportedAt: nowIso(),
      settings: state.settings,
      offers: state.offers
    };
  }

  /** 解析导入文件，返回 { offers, settings } */
  function parseImport(text) {
    const data = JSON.parse(text);
    const rawOffers = Array.isArray(data)
      ? data
      : data && Array.isArray(data.offers) ? data.offers : null;

    if (!rawOffers) throw new Error('文件里找不到 offers 数组');

    const offers = rawOffers.map(normalizeOffer).filter(Boolean);
    if (rawOffers.length > 0 && offers.length === 0) {
      throw new Error('offers 数据格式不正确');
    }

    // 防止导入文件里 id 重复
    const seen = {};
    offers.forEach(function (offer) {
      if (seen[offer.id]) offer.id = U.uid('offer');
      seen[offer.id] = true;
    });

    return {
      offers: offers,
      settings: data && !Array.isArray(data) && data.settings
        ? normalizeSettings(data.settings)
        : null
    };
  }

  root.ODStore = {
    STORAGE_KEY: STORAGE_KEY,
    STATUS: STATUS,
    STATUS_MAP: STATUS_MAP,
    WORK_MODES: WORK_MODES,
    WORK_MODE_MAP: WORK_MODE_MAP,
    EQUITY_TYPES: EQUITY_TYPES,
    EQUITY_MAP: EQUITY_MAP,
    BONUS_MODES: BONUS_MODES,
    EQUITY_CURRENCIES: EQUITY_CURRENCIES,
    ALLOWANCE_UNITS: ALLOWANCE_UNITS,
    ALLOWANCE_KINDS: ALLOWANCE_KINDS,
    ALLOWANCE_KIND_MAP: ALLOWANCE_KIND_MAP,
    allowanceKindOf: allowanceKindOf,
    defaultAllowances: defaultAllowances,
    normalizeAllowances: normalizeAllowances,
    defaultComp: defaultComp,
    defaultSettings: defaultSettings,
    createOffer: createOffer,
    sampleOffer: sampleOffer,
    normalizeOffer: normalizeOffer,
    normalizeSettings: normalizeSettings,
    load: load,
    save: save,
    loadServer: loadServer,
    saveServer: saveServer,
    normalizePayload: normalizePayload,
    payloadOf: payloadOf,
    clearStorage: clearStorage,
    exportPayload: exportPayload,
    parseImport: parseImport
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
