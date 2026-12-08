/**
 * 核心薪资计算模块（纯函数，无 DOM 依赖，可在 Node 中直接测试）
 *
 * 主要口径：
 * - 月薪 × 薪资月数 = 年 base；超过 12 个月的部分放在 12 月发放；支持按年调薪
 * - 年终奖三种形式：按 N 个月、固定金额、基数 × 个人系数 × 部门系数（支持三档情景）
 * - 签字费、一次性补贴只在第一年计入；签字费可分 N 个月发、转正后起发
 * - 补贴支持「按月 / 按工作日」两种口径、可设发放年限（如只发第一年的租房补贴）、可标记是否计税
 * - 股票支持 CNY / USD 计价与汇率，按归属比例逐年归属，归属当年并入工资薪金计税（简化）
 * - 五险一金按当年度月薪 / 手动基数计算，应用上下限
 * - 个税：工资薪金用累计预扣预缴；年终奖同时算「单独计税」和「并入综合所得」，取更省税的一种
 * - 派生指标：保底收入 / 浮动收入、税后时薪、年假折算价值
 */
(function (root, factory) {
  const config = (typeof module === 'object' && module.exports)
    ? require('./config.js')
    : root.OD_CONFIG;
  const api = factory(config);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ODCalc = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG) {
  'use strict';

  const HORIZON = CONFIG.horizonYears || 4;
  const TAX = CONFIG.tax;
  const SOCIAL = CONFIG.social;
  const DEFAULT_WORKDAYS = CONFIG.workdaysPerYear || 250;
  const FX = CONFIG.equityFx || { usdCny: 7.2 };
  const SCENARIO_IDS = ['pessimistic', 'neutral', 'optimistic'];

  const ALLOWANCE_DEFS = [
    { key: 'housing', label: '房补' },
    { key: 'meal', label: '餐补' },
    { key: 'transport', label: '交通' },
    { key: 'phone', label: '通讯' },
    { key: 'other', label: '其他' }
  ];

  /* ---------------------------- 基础工具 ---------------------------- */

  function num(value, fallback) {
    const d = fallback === undefined ? 0 : fallback;
    if (value === null || value === undefined || value === '') return d;
    if (typeof value === 'number') return isFinite(value) ? value : d;
    const n = Number(String(value).replace(/[,，\s¥%$]/g, ''));
    return isFinite(n) ? n : d;
  }

  function clamp(value, min, max) {
    let v = num(value);
    if (min !== null && min !== undefined && v < min) v = min;
    if (max !== null && max !== undefined && v > max) v = max;
    return v;
  }

  function nullableLimit(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = num(value, NaN);
    return isFinite(n) && n >= 0 ? n : null;
  }

  function sumKeys(obj) {
    return Object.keys(obj).reduce(function (total, key) {
      return total + num(obj[key]);
    }, 0);
  }

  /* ---------------------------- 税率 ---------------------------- */

  /** 按「上限」找到对应税率级距 */
  function pickBracket(amount, brackets) {
    for (let i = 0; i < brackets.length; i++) {
      if (amount <= brackets[i].upTo) return brackets[i];
    }
    return brackets[brackets.length - 1];
  }

  /** 综合所得年度个税：应纳税额 = 应纳税所得额 × 税率 - 速算扣除数 */
  function annualTax(taxable) {
    const amount = Math.max(0, num(taxable));
    if (amount <= 0) return 0;
    const bracket = pickBracket(amount, TAX.annualBrackets);
    return Math.max(0, amount * bracket.rate - bracket.quick);
  }

  /** 年终奖单独计税：奖金 ÷ 12 查税率，税额 = 奖金 × 税率 - 速算扣除数 */
  function bonusSeparateTax(bonus) {
    const amount = Math.max(0, num(bonus));
    if (amount <= 0) {
      return { tax: 0, monthlyEquivalent: 0, rate: 0, quick: 0 };
    }
    const monthlyEquivalent = amount / 12;
    const bracket = pickBracket(monthlyEquivalent, TAX.bonusBrackets);
    return {
      tax: Math.max(0, amount * bracket.rate - bracket.quick),
      monthlyEquivalent: monthlyEquivalent,
      rate: bracket.rate,
      quick: bracket.quick
    };
  }

  /**
   * 工资薪金累计预扣预缴。
   * 每月：累计应纳税所得额 = 累计收入 - 累计减除费用（5000/月）- 累计专项附加扣除 - 累计五险一金
   * 当月预扣 = 累计应纳税额 - 已预扣税额
   */
  function computeWithholding(monthlyIncomes, monthlyDeduction, thresholdMonthly) {
    const fixedDeduction = Math.max(0, num(monthlyDeduction)) + Math.max(0, num(thresholdMonthly));
    let cumIncome = 0;
    let cumDeduction = 0;
    let previousTax = 0;
    const rows = [];

    (monthlyIncomes || []).forEach(function (income, index) {
      const current = Math.max(0, num(income));
      cumIncome += current;
      cumDeduction += fixedDeduction;
      const taxable = Math.max(0, cumIncome - cumDeduction);
      const cumulativeTax = annualTax(taxable);
      const withheld = Math.max(0, cumulativeTax - previousTax);
      previousTax = cumulativeTax;
      rows.push({
        month: index + 1,
        income: current,
        cumIncome: cumIncome,
        cumDeduction: cumDeduction,
        taxable: taxable,
        cumulativeTax: cumulativeTax,
        withheld: withheld
      });
    });

    return {
      rows: rows,
      totalTax: previousTax,
      taxable: Math.max(0, cumIncome - cumDeduction)
    };
  }

  /* ---------------------------- 五险一金 ---------------------------- */

  /**
   * 计算个人 / 公司五险一金。
   * 缴费基数：按实际月薪（可传入年度变动后的月薪），或手动填写；再应用设置里的上下限。
   */
  function computeSocial(offer, options, monthlyBaseOverride) {
    const c = offer.comp || {};
    const settings = options || {};
    const monthlyBase = monthlyBaseOverride === undefined
      ? Math.max(0, num(c.monthlyBase))
      : Math.max(0, num(monthlyBaseOverride));
    const mode = c.socialBaseMode === 'manual' ? 'manual' : 'actual';
    // 手动基数固定不变，不随调薪浮动
    const rawBase = mode === 'manual'
      ? Math.max(0, num(c.socialBaseManual, num(c.monthlyBase)))
      : monthlyBase;

    let min = nullableLimit(settings.baseMin);
    let max = nullableLimit(settings.baseMax);
    let swappedLimits = false;
    if (min !== null && max !== null && min > max) {
      const tmp = min;
      min = max;
      max = tmp;
      swappedLimits = true;
    }

    let base = rawBase;
    let clamped = false;
    if (min !== null && base < min) { base = min; clamped = true; }
    if (max !== null && base > max) { base = max; clamped = true; }
    base = Math.max(0, base);

    const personalHousingPct = clamp(num(c.housingFundPersonalPct, 12), 0, 100);
    const companyHousingPct = clamp(num(c.housingFundCompanyPct, 12), 0, 100);
    const p = SOCIAL.personal;
    const co = SOCIAL.company;

    const personalMonthly = {
      pension: base * p.pension,
      medical: base * p.medical,
      medicalSurcharge: base > 0 ? p.medicalSurcharge : 0,
      unemployment: base * p.unemployment,
      housingFund: base * personalHousingPct / 100
    };
    personalMonthly.total = sumKeys(personalMonthly);

    const companyMonthly = {
      pension: base * co.pension,
      medical: base * co.medical,
      unemployment: base * co.unemployment,
      injury: base * co.injury,
      maternity: base * co.maternity,
      housingFund: base * companyHousingPct / 100
    };
    companyMonthly.total = sumKeys(companyMonthly);

    // 若不做上限封顶，个人五险一金会是多少（用于提示封顶的影响）
    const uncappedBase = Math.max(0, rawBase);
    const uncappedPersonal = uncappedBase * (
      p.pension + p.medical + p.unemployment + personalHousingPct / 100
    ) + (uncappedBase > 0 ? p.medicalSurcharge : 0);

    return {
      mode: mode,
      rawBase: rawBase,
      base: base,
      min: min,
      max: max,
      clamped: clamped,
      swappedLimits: swappedLimits,
      cappedByMax: max !== null && rawBase > max,
      uncappedBase: uncappedBase,
      uncappedPersonalMonthly: uncappedPersonal,
      capImpactMonthly: uncappedPersonal - personalMonthly.total,
      housingFundPersonalPct: personalHousingPct,
      housingFundCompanyPct: companyHousingPct,
      personal: withAnnual(personalMonthly),
      company: withAnnual(companyMonthly)
    };
  }

  /** 给一组月度金额补一份年度金额 */
  function withAnnual(monthly) {
    const annual = {};
    Object.keys(monthly).forEach(function (key) {
      annual[key] = monthly[key] * 12;
    });
    return { monthly: monthly, annual: annual };
  }

  /* ---------------------------- 补贴 ---------------------------- */

  /**
   * 归一化单条补贴。兼容旧版本的纯数字写法（视为「元/月、长期、应税」）。
   */
  const ALLOWANCE_KINDS = ['cashTax', 'cashFree', 'voucher'];

  function allowanceKindOf(raw) {
    if (raw && ALLOWANCE_KINDS.indexOf(raw.kind) >= 0) return raw.kind;
    if (raw && raw.cash === false) return 'voucher';
    if (raw && raw.taxable === false) return 'cashFree';
    return 'cashTax';
  }

  function allowanceOf(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const kind = allowanceKindOf(obj);
    return {
      amount: Math.max(0, num(obj.amount === undefined ? raw : obj.amount)),
      unit: obj.unit === 'workday' ? 'workday' : 'month',
      years: Math.max(0, Math.round(num(obj.years))),
      kind: kind,
      taxable: kind === 'cashTax',
      cash: kind !== 'voucher'
    };
  }

  /**
   * 计算某一年的补贴计划。
   * years = 0 表示长期发放；unit = workday 时按 workdaysPerYear 折算成月均。
   */
  function planAllowances(comp, yearIndex, workdaysPerYear) {
    const source = (comp && comp.allowances) || {};
    const items = ALLOWANCE_DEFS.map(function (def) {
      const a = allowanceOf(source[def.key]);
      const included = a.years === 0 || yearIndex < a.years;
      const monthly = !included ? 0 : (a.unit === 'workday'
        ? a.amount * workdaysPerYear / 12
        : a.amount);
      return {
        key: def.key,
        label: def.label,
        amount: a.amount,
        unit: a.unit,
        years: a.years,
        kind: a.kind,
        cash: a.cash,
        taxable: a.taxable,
        included: included,
        monthly: monthly,
        yearly: monthly * 12
      };
    });

    const taxableMonthly = items.reduce(function (t, i) { return t + (i.taxable ? i.monthly : 0); }, 0);
    const nonTaxableMonthly = items.reduce(function (t, i) { return t + (i.taxable ? 0 : i.monthly); }, 0);
    // 现金类（含现金免税）与额度类（饭卡 / 内购券，不能提现）
    const cashMonthly = items.reduce(function (t, i) { return t + (i.cash ? i.monthly : 0); }, 0);
    const voucherMonthly = items.reduce(function (t, i) { return t + (i.cash ? 0 : i.monthly); }, 0);

    return {
      items: items,
      taxableMonthly: taxableMonthly,
      nonTaxableMonthly: nonTaxableMonthly,
      cashMonthly: cashMonthly,
      voucherMonthly: voucherMonthly,
      taxableYearly: taxableMonthly * 12,
      nonTaxableYearly: nonTaxableMonthly * 12,
      cashYearly: cashMonthly * 12,
      voucherYearly: voucherMonthly * 12,
      totalMonthly: taxableMonthly + nonTaxableMonthly,
      totalYearly: (taxableMonthly + nonTaxableMonthly) * 12
    };
  }

  /* ---------------------------- 奖金 ---------------------------- */

  function bonusModeOf(comp) {
    if (comp.bonusMode === 'fixed') return 'fixed';
    if (comp.bonusMode === 'coefficient') return 'coefficient';
    return 'months';
  }

  /**
   * 奖金：三种模型
   * - months：月薪 × N 个月
   * - fixed：固定金额
   * - coefficient：年 base × 基数比例 × 个人系数 × 部门系数（系数随情景切换）
   */
  function planBonus(comp, annualBase, monthlyBase, scenario) {
    const mode = bonusModeOf(comp || {});
    if (mode === 'fixed') {
      const amount = Math.max(0, num(comp.bonusFixed));
      return { mode: mode, amount: amount, base: amount, min: amount, mid: amount, max: amount };
    }
    if (mode === 'months') {
      const amount = monthlyBase * Math.max(0, num(comp.bonusMonths));
      return { mode: mode, amount: amount, base: amount, min: amount, mid: amount, max: amount };
    }

    const ratioPct = clamp(num(comp.bonusRatioPct, 12), 0, 200);
    const base = annualBase * ratioPct / 100;

    const pMin = Math.max(0, num(comp.bonusPersonalMin, 0.6));
    const pMid = Math.max(0, num(comp.bonusPersonalMid, 1));
    const pMax = Math.max(0, num(comp.bonusPersonalMax, 1.5));
    const dMin = Math.max(0, num(comp.bonusDeptMin, 1));
    const dMid = Math.max(0, num(comp.bonusDeptMid, 1.5));
    const dMax = Math.max(0, num(comp.bonusDeptMax, 3));

    const pick = scenario === 'pessimistic'
      ? [pMin, dMin]
      : scenario === 'optimistic'
        ? [pMax, dMax]
        : [pMid, dMid];

    return {
      mode: mode,
      base: base,
      ratioPct: ratioPct,
      personal: pick[0],
      dept: pick[1],
      personalMin: pMin,
      personalMid: pMid,
      personalMax: pMax,
      deptMin: dMin,
      deptMid: dMid,
      deptMax: dMax,
      amount: base * pick[0] * pick[1],
      min: base * pMin * dMin,
      mid: base * pMid * dMid,
      max: base * pMax * dMax
    };
  }

  /* ---------------------------- 股票 ---------------------------- */

  /**
   * 股票归属计划（简化：按年归属，cliff 之前的份额顺延到 cliff 当年）。
   * schedule[i] = 第 i+1 年末归属的金额（已折算为人民币）。
   */
  function computeEquity(offer) {
    const c = (offer && offer.comp) || {};
    const type = c.equityType === 'rsu' || c.equityType === 'option' ? c.equityType : 'none';
    const currency = c.equityCurrency === 'USD' ? 'USD' : 'CNY';
    const fx = currency === 'USD' ? Math.max(0.01, num(c.equityFxRate, FX.usdCny)) : 1;

    const grantOriginal = type === 'none' ? 0 : Math.max(0, num(c.equityTotal));
    const grant = grantOriginal * fx;

    const grantYears = Math.max(1, Math.min(10, Math.round(num(c.equityYears, 4))));
    const cliff = Math.max(0, Math.min(HORIZON, Math.round(num(c.equityCliffYears, 1))));

    const rawVesting = Array.isArray(c.vesting) && c.vesting.length ? c.vesting : [25, 25, 25, 25];
    // 超出授予年限的份额不会归属，直接置零（并在警告里提示）
    const vesting = [];
    for (let i = 0; i < HORIZON; i++) {
      const pct = Math.max(0, num(rawVesting[i]));
      vesting.push(i < grantYears ? pct : 0);
    }
    const normalizedVestingSum = vesting.reduce(function (a, b) { return a + b; }, 0);
    const rawVestingSum = rawVesting.reduce(function (a, b) { return a + Math.max(0, num(b)); }, 0);

    const schedule = vesting.map(function (pct) { return grant * pct / 100; });

    // cliff 大于 1 年时，第一年不归属，前面几年累计的份额顺延到 cliff 当年
    if (cliff > 1) {
      const cliffIndex = Math.min(HORIZON, cliff) - 1;
      let shifted = 0;
      for (let i = 0; i < cliffIndex; i++) {
        shifted += schedule[i];
        schedule[i] = 0;
      }
      schedule[cliffIndex] += shifted;
    }

    const fourYearTotal = schedule.reduce(function (a, b) { return a + b; }, 0);
    const averageYears = Math.max(1, Math.min(grantYears, HORIZON));

    return {
      type: type,
      currency: currency,
      fx: fx,
      grantOriginal: grantOriginal,
      grant: grant,
      vesting: vesting,
      vestingSum: normalizedVestingSum,
      rawVestingSum: rawVestingSum,
      grantYears: grantYears,
      cliff: cliff,
      schedule: schedule,
      firstYear: schedule[0],
      annualAvg: fourYearTotal / averageYears,
      fourYearTotal: fourYearTotal,
      droppedYears: Math.max(0, rawVestingSum > 0 && grantYears < HORIZON
        ? vesting.filter(function (v, i) { return i >= grantYears && num(rawVesting[i]) > 0; }).length
        : 0)
    };
  }

  /* ---------------------------- 月度时间轴 ---------------------------- */

  /**
   * 生成入职后 HORIZON × 12 个月的现金时间轴。
   * 每个月都带自然年 / 自然月，个税才能按「税年」算 —— 年中入职会跨两个税年，
   * 每个税年的税率表与 6 万减除费用各算一次，这对到手影响很大。
   */
  function buildMonths(offer, settings, equity, scenario) {
    const c = offer.comp || {};
    const s = settings || {};
    const workdays = Math.max(1, num(s.workdaysPerYear, DEFAULT_WORKDAYS));
    const startYear = Math.round(num(c.startYear, new Date().getFullYear()));
    const startMonth = clamp(Math.round(num(c.startMonth, 1)), 1, 12);
    const raisePct = num(c.raisePct);
    const base = Math.max(0, num(c.monthlyBase));
    const salaryMonths = Math.max(12, Math.round(num(c.salaryMonths, 12)));
    const probationMonths = clamp(Math.round(num(c.probationMonths)), 0, 12);
    const probationPct = clamp(num(c.probationPayPercent, 100), 0, 100) / 100;
    const bonusLag = clamp(Math.round(num(c.bonusPayLagMonths, 0)), 0, 24);
    const cycleStart = clamp(Math.round(num(c.bonusCycleStartMonth, 1)), 1, 12);
    const signOn = Math.max(0, num(c.signOn));
    const oneTime = Math.max(0, num(c.oneTimeAllowance));

    const total = HORIZON * 12;
    const months = [];

    for (let m = 0; m < total; m++) {
      const yearIndex = Math.floor(m / 12);
      const monthlyBase = base * Math.pow(1 + raisePct / 100, yearIndex);
      const plan = planAllowances(c, yearIndex, workdays);
      const calIndex = (startMonth - 1) + m;
      months.push({
        index: m,
        yearIndex: yearIndex,
        monthInYear: m % 12,
        calendarYear: startYear + Math.floor(calIndex / 12),
        calendarMonth: (calIndex % 12) + 1,
        monthlyBase: monthlyBase,
        plan: plan,
        wage: monthlyBase + plan.taxableMonthly,
        probationDiscount: 0,
        bonus: 0,
        bonusPaid: 0,
        bonusPayments: [],
        bonusTaxShare: 0,
        bonusPlan: null,
        bonusFactor: 1,
        signOn: 0,
        oneTime: 0,
        equity: 0,
        tax: 0,
        wageTax: 0,
        bonusTax: 0,
        socialMonthly: 0,
        startMonthIndex: startMonth,
        startYearValue: startYear,
        firstYearFactor: yearIndex === 0 ? firstCycleFactor(startMonth, cycleStart) : 1
      });
    }

    // 试用期折减（只影响首年 12 个月）
    for (let i = 0; i < probationMonths && i < 12; i++) {
      const discount = months[i].monthlyBase * (1 - probationPct);
      months[i].wage -= discount;
      months[i].probationDiscount = discount;
    }

    // 超过 12 薪的部分放在每个雇佣年的最后一个月
    if (salaryMonths > 12) {
      for (let yi = 0; yi < HORIZON; yi++) {
        const month = months[yi * 12 + 11];
        month.wage += (salaryMonths - 12) * month.monthlyBase;
      }
    }

    // 签字费：转正后起发，可分期
    if (signOn > 0) {
      const installments = Math.round(num(c.signOnInstallments));
      const payStart = Math.min(11, probationMonths);
      if (installments > 0) {
        const payMonths = Math.min(12 - payStart, Math.max(1, installments));
        const perMonth = signOn / payMonths;
        for (let i = 0; i < payMonths; i++) months[payStart + i].signOn += perMonth;
      } else {
        months[payStart].signOn += signOn;
      }
    }

    // 一次性补贴 / 搬家费
    months[0].oneTime += oneTime;

    // 股票：每个归属年度的最后一个月
    for (let yi = 0; yi < HORIZON; yi++) {
      const amount = num(equity.schedule[yi]);
      if (amount) months[yi * 12 + 11].equity += amount;
    }

    // 奖金：按考核年（自然年）算，默认当年末发，bonusPayLagMonths 可延到次年
    for (let yi = 0; yi < HORIZON; yi++) {
      const head = months[yi * 12];
      const annualBase = head.monthlyBase * salaryMonths;
      const plan = planBonus(c, annualBase, head.monthlyBase, scenario);
      const factor = yi === 0 ? firstCycleFactor(startMonth, cycleStart) : 1;
      const amount = plan.amount * factor;
      head.bonus += amount;           // 归属该考核年，用于总包与对比
      head.bonusPlan = plan;
      head.bonusFactor = factor;
      head.bonusYearIndex = yi;

      const payIndex = Math.min(total - 1, yi * 12 + 11 + bonusLag);
      const payMonth = months[payIndex];
      payMonth.bonusPaid += amount;           // 实际到账月，用于计税
      payMonth.bonusPayments.push({ amount: amount, attrYear: yi });
    }

    return months;
  }

  /**
   * 首年在考核年度里的占比。
   * 考核年度从 cycleStart 月开始（例如 4 月财年 = 4），入职月份落在年度中间时按剩余月份折算。
   * 例：6 月入职、4 月起的考核年 → 覆盖 6 月到次年 3 月，共 10 个月。
   */
  function firstCycleFactor(startMonth, cycleStart) {
    const start = clamp(Math.round(num(startMonth, 1)), 1, 12);
    const cycle = clamp(Math.round(num(cycleStart, 1)), 1, 12);
    const cycleEnd = cycle === 1 ? 12 : cycle - 1;
    const months = start <= cycleEnd
      ? cycleEnd - start + 1
      : (13 - start) + cycleEnd;
    return clamp(months / 12, 0, 1);
  }

  /** 给时间轴补上每月社保 */
  function attachSocial(offer, settings, months) {
    months.forEach(function (month) {
      // 同一个雇佣年内月薪相同，缓存一次即可
      if (!month.social) month.social = computeSocial(offer, settings, month.monthlyBase);
      month.socialMonthly = month.social.personal.monthly.total;
    });
  }

  /**
   * 按自然年计算个税（累计预扣预缴 + 奖金单独/并入二选一）。
   * exclude 用于算出「股票对应的个税增量」。
   */
  function taxByCalendarYear(months, settings, exclude) {
    const ex = exclude || {};
    const forced = ex.forced || null;
    const s = settings || {};
    // 奖金单独计税政策执行至 bonusSeparateLastYear；之后默认按并入综合所得估算
    const separateAllowedIn = function (calendarYear) {
      const last = num(TAX.bonusSeparateLastYear, 9999);
      return s.assumeSeparateBonusBeyondPolicy !== false || calendarYear <= last;
    };
    const specialMonthly = Math.max(0, num(settings.specialDeductionMonthly));
    const buckets = {};
    const order = [];

    months.forEach(function (month) {
      const year = month.calendarYear;
      if (!buckets[year]) { buckets[year] = []; order.push(year); }
      buckets[year].push(month);
    });

    const result = {
      years: [],
      totalTax: 0,
      wageTax: 0,
      bonusTax: 0,
      separateTotal: 0,
      combinedTotal: 0,
      recommended: 'separate',
      saving: 0
    };

    order.forEach(function (year) {
      const list = buckets[year];
      const wageIncome = list.map(function (month) {
        return month.wage + month.signOn + month.oneTime + (ex.equity ? 0 : month.equity);
      });
      const deduction = list.map(function (month) { return month.socialMonthly + specialMonthly; });
      const wageRun = withholdingWithDeductions(wageIncome, deduction, TAX.thresholdMonthly);

      const bonusTotal = ex.bonus ? 0 : list.reduce(function (t, month) { return t + month.bonusPaid; }, 0);
      const bonusResult = bonusSeparateTax(bonusTotal);

      // 并入综合所得：把奖金塞到它实际发放的那个月
      const combinedIncome = wageIncome.slice();
      const bonusIndex = list.findIndex(function (month) { return month.bonusPaid > 0; });
      if (bonusIndex >= 0 && bonusTotal > 0) combinedIncome[bonusIndex] += bonusTotal;
      const combinedRun = withholdingWithDeductions(combinedIncome, deduction, TAX.thresholdMonthly);

      const separateTotal = wageRun.totalTax + bonusResult.tax;
      const combinedTotal = combinedRun.totalTax;
      const policyOff = !separateAllowedIn(year);
      const useSeparate = forced === 'combined'
        ? false
        : forced === 'separate'
          ? true
          : !policyOff && separateTotal <= combinedTotal + 1e-6;

      const incremental = useSeparate
        ? bonusResult.tax
        : Math.max(0, combinedTotal - wageRun.totalTax);

      list.forEach(function (month, i) {
        month.tax = useSeparate ? wageRun.rows[i].withheld : combinedRun.rows[i].withheld;
        month.wageTax = wageRun.rows[i].withheld;
        month.bonusTax = 0;
        month.bonusTaxShare = 0;
      });
      if (useSeparate && bonusIndex >= 0) {
        list[bonusIndex].tax += bonusResult.tax;
        list[bonusIndex].bonusTax = bonusResult.tax;
      }
      // 把奖金带来的税额按金额分摊到每笔发放，方便按「考核年」归集
      if (bonusTotal > 0 && incremental > 0) {
        list.forEach(function (month) {
          if (month.bonusPaid > 0) {
            month.bonusTaxShare = incremental * month.bonusPaid / bonusTotal;
          }
          (month.bonusPayments || []).forEach(function (record) {
            record.taxShare = incremental * record.amount / bonusTotal;
          });
        });
      }

      result.years.push({
        calendarYear: year,
        wageTax: wageRun.totalTax,
        bonusTax: bonusResult.tax,
        separateTotal: separateTotal,
        combinedTotal: combinedTotal,
        separateAllowed: !policyOff,
        recommended: useSeparate ? 'separate' : 'combined',
        saving: Math.abs(separateTotal - combinedTotal),
        wageTaxable: wageRun.taxable,
        combinedTaxable: combinedRun.taxable,
        withheld: wageRun.rows.map(function (row) { return row.withheld; })
      });

      result.totalTax += useSeparate ? separateTotal : combinedTotal;
      result.wageTax += wageRun.totalTax;
      result.bonusTax += bonusResult.tax;
      result.separateTotal += separateTotal;
      result.combinedTotal += combinedTotal;
    });

    result.recommended = result.separateTotal <= result.combinedTotal ? 'separate' : 'combined';
    result.saving = Math.abs(result.separateTotal - result.combinedTotal);
    return result;
  }

  /** 每个月扣除额可能不同（跨雇佣年社保会变），扩展版累计预扣 */
  function withholdingWithDeductions(incomes, deductions, thresholdMonthly) {
    const base = Math.max(0, num(thresholdMonthly));
    let cumIncome = 0;
    let cumDeduction = 0;
    let previousTax = 0;
    const rows = [];

    incomes.forEach(function (income, index) {
      cumIncome += Math.max(0, num(income));
      cumDeduction += base + Math.max(0, num(deductions[index]));
      const taxable = Math.max(0, cumIncome - cumDeduction);
      const cumulativeTax = annualTax(taxable);
      const withheld = Math.max(0, cumulativeTax - previousTax);
      previousTax = cumulativeTax;
      rows.push({
        month: index + 1,
        income: num(income),
        cumIncome: cumIncome,
        cumDeduction: cumDeduction,
        taxable: taxable,
        cumulativeTax: cumulativeTax,
        withheld: withheld
      });
    });

    return { rows: rows, totalTax: previousTax, taxable: Math.max(0, cumIncome - cumDeduction) };
  }

  /* ---------------------------- 按雇佣年聚合 ---------------------------- */

  function aggregateYears(offer, settings, equity, months, taxRun, extra) {
    const ex = extra || {};
    const combinedMonths = ex.combined || null;
    const cashMonths = ex.cash || null;
    // 奖金的税分摊按「主口径」那次运行快照，避免被后续 clone 覆盖
    const bonusShares = ex.bonusShares || [];
    const c = offer.comp || {};
    const s = settings || {};
    const specialMonthly = Math.max(0, num(s.specialDeductionMonthly));
    const weeklyHours = Math.max(0, num(c.weeklyHours, 40));
    const annualHours = weeklyHours * 52;

    const years = [];
    for (let yi = 0; yi < HORIZON; yi++) {
      const list = months.filter(function (month) { return month.yearIndex === yi; });
      const head = list[0];
      const monthlyBase = head.monthlyBase;
      const salaryMonths = Math.max(12, Math.round(num(c.salaryMonths, 12)));
      const plan = head.plan;

      const sum = function (key) {
        return list.reduce(function (t, month) { return t + num(month[key]); }, 0);
      };

      const probationDiscount = sum('probationDiscount');
      const bonus = sum('bonus');
      const signOn = sum('signOn');
      const oneTime = sum('oneTime');
      const equityVest = sum('equity');
      const annualBase = monthlyBase * salaryMonths;
      const taxableAllowances = plan.taxableYearly;
      const nonTaxableAllowances = plan.nonTaxableYearly;

      const grossCash = annualBase - probationDiscount + taxableAllowances + nonTaxableAllowances +
        bonus + signOn + oneTime;
      const grossTotal = grossCash + equityVest;
      const vouchers = plan.voucherYearly;
      const cashTotal = grossTotal - vouchers;
      const perksValue = Math.max(0, num(c.perksValue));

      const social = head.social;
      const personalInsurance = social.personal.annual.total;
      const companyInsurance = social.company.annual.total;

      // 奖金可能在下一年到账：税前按考核年归集，对应的税也从到账年挪回考核年
      const paidBonusTax = list.reduce(function (t, month) { return t + num(month.bonusTaxShare); }, 0);
      const attributedBonusTax = bonusShares.reduce(function (t, record) {
        return t + (record.attrYear === yi ? num(record.taxShare) : 0);
      }, 0);

      const totalTax = sum('tax') - paidBonusTax + attributedBonusTax;
      const wageTax = sum('wageTax');
      const bonusTax = sum('bonusTax');
      const separateTotal = wageTax + bonusTax;

      // 强制「并入综合所得」的结果，用于对比两种方式
      const combinedTotal = combinedMonths
        ? list.reduce(function (t, month) {
          return t + num(combinedMonths[month.index] && combinedMonths[month.index].tax);
        }, 0)
        : totalTax;

      // 现金部分个税：不含股票的那次税算
      const cashOnlyTax = cashMonths
        ? list.reduce(function (t, month) {
          return t + num(cashMonths[month.index] && cashMonths[month.index].tax);
        }, 0)
        : totalTax;

      const bonusSeparate = bonusSeparateTax(bonus);

      const netAnnual = grossTotal - personalInsurance - totalTax;
      const netCashAnnual = grossCash - personalInsurance - cashOnlyTax;
      const companyCost = grossTotal + companyInsurance;
      const guaranteedCash = annualBase - probationDiscount +
        taxableAllowances + nonTaxableAllowances - vouchers;
      const atRisk = grossTotal - guaranteedCash - vouchers;

      const regularAnnualGross = (monthlyBase + plan.taxableMonthly) * 12;
      const regularTaxable = Math.max(0,
        regularAnnualGross - personalInsurance - TAX.thresholdMonthly * 12 - specialMonthly * 12);
      const regularTax = annualTax(regularTaxable);
      const monthlyNet = regularAnnualGross > 0
        ? (regularAnnualGross - personalInsurance - regularTax) / 12
        : 0;

      const hourlyNet = annualHours > 0 ? netAnnual / annualHours : 0;
      const dailyWage = monthlyBase / 21.75;
      const vacationDays = Math.max(0, num(c.vacationDays)) * head.firstYearFactor;
      const bonusPlanSource = head.bonusPlan ? head : list.filter(function (month) { return month.bonusPlan; })[0];

      years.push({
        year: yi + 1,
        monthlyBase: monthlyBase,
        salaryMonths: salaryMonths,
        allowanceMonthly: plan.taxableMonthly + plan.nonTaxableMonthly,
        taxableAllowanceMonthly: plan.taxableMonthly,
        nonTaxableAllowanceMonthly: plan.nonTaxableMonthly,
        allowancePlan: plan,
        annualBase: annualBase,
        probationMonths: yi === 0 ? Math.min(12, Math.round(num(c.probationMonths))) : 0,
        probationDiscount: probationDiscount,
        bonus: bonus,
        bonusPlan: bonusPlanSource ? bonusPlanSource.bonusPlan : null,
        bonusFactor: bonusPlanSource ? bonusPlanSource.bonusFactor : 1,
        signOn: signOn,
        oneTime: oneTime,
        allowances: plan.totalYearly,
        taxableAllowances: taxableAllowances,
        nonTaxableAllowances: nonTaxableAllowances,
        equityVest: equityVest,
        grossCash: grossCash,
        grossTotal: grossTotal,
        cashTotal: cashTotal,
        voucherAllowances: vouchers,
        perksValue: perksValue,
        totalWithPerks: grossTotal + perksValue,
        guaranteedCash: guaranteedCash,
        atRisk: atRisk,
        startMonth: head.startMonthIndex,
        startYear: head.startYearValue,
        firstYearFactor: head.firstYearFactor,
        vacationDays: vacationDays,
        personalInsurance: personalInsurance,
        companyInsurance: companyInsurance,
        totalTax: totalTax,
        netAnnual: netAnnual,
        netCashAnnual: netCashAnnual,
        companyCost: companyCost,
        equityRatio: grossTotal > 0 ? equityVest / grossTotal : 0,
        monthlyNet: monthlyNet,
        regularMonthlyGross: monthlyBase + plan.taxableMonthly,
        regularMonthlyTax: regularTax / 12,
        hourlyNet: hourlyNet,
        annualHours: annualHours,
        dailyWage: dailyWage,
        vacationValue: dailyWage * vacationDays,
        social: social,
        tax: {
          wageTax: wageTax,
          bonusTax: bonusTax,
          bonusMonthlyEquivalent: bonusSeparate.monthlyEquivalent,
          bonusRate: bonusSeparate.rate,
          separateTotal: separateTotal,
          combinedTotal: combinedTotal,
          recommended: separateTotal <= combinedTotal + 1e-6 ? 'separate' : 'combined',
          saving: Math.abs(separateTotal - combinedTotal),
          wageTaxable: Math.max(0, (monthlyBase + plan.taxableMonthly) * 12 +
            signOn + oneTime - personalInsurance - TAX.thresholdMonthly * 12 - specialMonthly * 12),
          combinedTaxable: Math.max(0, (monthlyBase + plan.taxableMonthly) * 12 +
            signOn + oneTime + bonus - personalInsurance - TAX.thresholdMonthly * 12 - specialMonthly * 12),
          cashTax: cashOnlyTax,
          equityTax: Math.max(0, totalTax - cashOnlyTax),
          withholdingRows: list.map(function (month) {
            return {
              month: month.calendarMonth,
              income: month.wage + month.signOn + month.oneTime + month.equity,
              taxable: 0,
              withheld: month.tax
            };
          })
        }
      });
    }
    return years;
  }

  function computeYear(offer, settings, equity, yearIndex, scenario) {
    const months = buildMonths(offer, settings, equity, scenario);
    attachSocial(offer, settings, months);
    const taxRun = taxByCalendarYear(months, settings);
    const cashMonths = months.map(function (month) { return Object.assign({}, month); });
    cashMonths.forEach(function (month) { month.equity = 0; month.wage -= 0; });
    const cashTaxRun = taxByCalendarYear(cashMonths, settings);
    return aggregateYears(offer, settings, equity, months, taxRun, { months: cashMonths })[yearIndex];
  }

  /* ---------------------------- 多口径汇总 ---------------------------- */

  const SUM_KEYS = [
    'annualBase', 'probationDiscount', 'bonus', 'signOn', 'oneTime', 'allowances',
    'taxableAllowances', 'nonTaxableAllowances', 'equityVest', 'grossCash', 'grossTotal',
    'cashTotal', 'voucherAllowances', 'perksValue', 'totalWithPerks',
    'guaranteedCash', 'atRisk', 'personalInsurance', 'companyInsurance',
    'totalTax', 'netAnnual', 'netCashAnnual', 'companyCost', 'vacationValue'
  ];

  /** 4 年累加 */
  function combineYears(years) {
    const first = years[0];
    const out = {
      year: '4y',
      years: years.length,
      monthlyBase: first.monthlyBase,
      salaryMonths: first.salaryMonths,
      monthlyNet: first.monthlyNet,
      regularMonthlyTax: first.regularMonthlyTax,
      hourlyNet: first.hourlyNet,
      annualHours: first.annualHours,
      dailyWage: first.dailyWage
    };
    SUM_KEYS.forEach(function (key) {
      out[key] = years.reduce(function (total, y) { return total + num(y[key]); }, 0);
    });
    out.equityRatio = out.grossTotal > 0 ? out.equityVest / out.grossTotal : 0;
    out.tax = {
      wageTax: years.reduce(function (t, y) { return t + y.tax.wageTax; }, 0),
      bonusTax: years.reduce(function (t, y) { return t + y.tax.bonusTax; }, 0),
      separateTotal: years.reduce(function (t, y) { return t + y.tax.separateTotal; }, 0),
      combinedTotal: years.reduce(function (t, y) { return t + y.tax.combinedTotal; }, 0),
      cashTax: years.reduce(function (t, y) { return t + y.tax.cashTax; }, 0),
      equityTax: years.reduce(function (t, y) { return t + y.tax.equityTax; }, 0)
    };
    out.tax.saving = Math.abs(out.tax.separateTotal - out.tax.combinedTotal);
    out.tax.recommended = out.tax.separateTotal <= out.tax.combinedTotal ? 'separate' : 'combined';
    return out;
  }

  /** 4 年累计 ÷ 4，得到「年均」口径 */
  function averageOf(combined) {
    const out = {
      year: 'avg',
      years: combined.years,
      monthlyBase: combined.monthlyBase,
      salaryMonths: combined.salaryMonths,
      monthlyNet: combined.monthlyNet,
      regularMonthlyTax: combined.regularMonthlyTax,
      hourlyNet: combined.hourlyNet,
      annualHours: combined.annualHours,
      dailyWage: combined.dailyWage
    };
    SUM_KEYS.forEach(function (key) {
      out[key] = combined[key] / HORIZON;
    });
    out.equityRatio = out.grossTotal > 0 ? out.equityVest / out.grossTotal : 0;
    out.tax = {
      wageTax: combined.tax.wageTax / HORIZON,
      bonusTax: combined.tax.bonusTax / HORIZON,
      separateTotal: combined.tax.separateTotal / HORIZON,
      combinedTotal: combined.tax.combinedTotal / HORIZON,
      cashTax: combined.tax.cashTax / HORIZON,
      equityTax: combined.tax.equityTax / HORIZON,
      saving: combined.tax.saving / HORIZON,
      recommended: combined.tax.recommended
    };
    return out;
  }

  /* ---------------------------- 校验提示 ---------------------------- */

  function buildWarnings(offer, result, settings) {
    const warnings = [];
    const c = offer.comp || {};
    const equity = result.equity;
    const first = result.firstYear;
    const social = result.social;

    if (equity.grant > 0 && Math.abs(equity.vestingSum - 100) > 0.01) {
      warnings.push('股票归属比例（计入授予年限内的部分）合计为 ' + round(equity.vestingSum, 2) +
        '%，建议调整为 100%，否则归属总额不等于授予总额。');
    }
    if (equity.droppedYears > 0) {
      warnings.push('授予年限为 ' + equity.grantYears + ' 年，第 ' + (equity.grantYears + 1) +
        ' 年及以后的归属比例已按 0 处理。');
    }
    if (c.equityType === 'none' && num(c.equityTotal) > 0) {
      warnings.push('股票类型为「无」，授予金额不会计入总包；如需计算请选择 RSU 或期权。');
    }
    if (equity.currency === 'USD') {
      warnings.push('股票按 1 USD = ' + equity.fx + ' CNY 折算，未考虑汇率波动（授予 ' +
        plain(equity.grantOriginal) + ' USD ≈ ' + money(equity.grant) + '）。');
    }
    if (Math.round(num(c.salaryMonths, 12)) < 12) {
      warnings.push('薪资月数小于 12，计算时按 12 个月处理。');
    }
    if (social.cappedByMax && social.capImpactMonthly > 0.5) {
      warnings.push('月薪 ' + money(social.rawBase) + ' 高于缴费基数上限 ' + money(social.base) +
        '，个人五险一金每月比不封顶少缴 ' + money(social.capImpactMonthly) + '，到手相应减少。');
    }
    if (num(c.signOn) > 0 && num(c.signOnClawbackYears) > 0) {
      warnings.push('签字费 ' + money(c.signOn) + ' 有 ' + num(c.signOnClawbackYears) +
        ' 年 clawback，未计入「保底收入」，提前离职需按比例退还。');
    }
    if (first.nonTaxableAllowances > 0) {
      warnings.push('其中 ' + money(first.nonTaxableAllowances) +
        ' 的补贴按非应税福利处理（餐补 / 车补等），未计入个税与社保基数。');
    }
    if (first.probationDiscount > 0) {
      warnings.push('试用期 ' + first.probationMonths + ' 个月按 ' + num(c.probationPayPercent, 100) +
        '% 计薪，首年收入已扣减 ' + money(first.probationDiscount) + '。');
    }
    if (first.startMonth > 1) {
      warnings.push(first.startYear + ' 年 ' + first.startMonth + ' 月入职：首年奖金与年假按在职月份折算（' +
        Math.round(first.firstYearFactor * 100) + '%），首年奖金 ' + money(first.bonus) +
        '（全年 ' + money(first.bonusPlan && first.bonusPlan.mode === 'coefficient' && first.firstYearFactor > 0
          ? first.bonusPlan.amount : first.bonus / (first.firstYearFactor || 1)) +
        '）；4 年累计相当于 ' + (3 + first.firstYearFactor).toFixed(2) + ' 个完整年度奖金。');
    }
    if (first.voucherAllowances > 0) {
      warnings.push('其中 ' + money(first.voucherAllowances) +
        ' 是饭卡 / 内购额度等非现金福利，计入总包但不能提现；对比时请看「现金口径」。');
    }
    if (first.perksValue > 0) {
      warnings.push('另有 ' + money(first.perksValue) + ' 的非现金福利估值（班车 / 停车 / 内购等），不计入税前总包。');
    }
    if (bonusModeOf(c) === 'coefficient' && first.bonusPlan && first.bonusPlan.mode === 'coefficient') {
      const plan = first.bonusPlan;
      warnings.push('奖金按系数模型估算：基数 ' + money(plan.base) + '（年 base 的 ' + plan.ratioPct +
        '%），实际区间 ' + money(plan.min) + ' ~ ' + money(plan.max) + '，当前情景为 ' + money(plan.amount) + '。');
    }
    if (result.policyRisk && result.policyRisk.fourYearTaxDelta > 1) {
      warnings.push('年终奖单独计税政策执行至 ' + TAX.bonusSeparateLastYear + ' 年 12 月 31 日：' +
        '若 2028 年起不再延续，4 年个税将多缴约 ' + money(result.policyRisk.fourYearTaxDelta) +
        '（首年多缴 ' + money(result.policyRisk.firstYearTaxDelta) + '）。' +
        '设置里可切换为保守口径。');
    }

    const lastYear = num(TAX.bonusSeparateLastYear, 9999);
    const lateBonuses = (result.taxYears || []).filter(function (item) {
      return !item.separateAllowed && item.combinedTotal > item.wageTax;
    });
    if (lateBonuses.length) {
      warnings.push('年终奖单独计税政策执行至 ' + lastYear + ' 年 12 月 31 日：' +
        lateBonuses.map(function (item) { return item.calendarYear; }).join('、') +
        ' 年到账的奖金已按「并入综合所得」估算。若政策继续延续，这些年份的个税会低一些。');
    }

    const preset = (CONFIG.basePresets || []).filter(function (p) { return p.id === settings.basePreset; })[0];
    if (preset && preset.throughYear) {
      // 社保年度按 7 月切换：7 月及以后入职，整年都在下一个社保年度
      const joinYear = first.startYear;
      const needYear = first.startMonth >= 7 ? joinYear + 1 : joinYear;
      if (preset.throughYear < needYear) {
        warnings.push('「' + preset.name + '」只覆盖到 ' + preset.throughYear + ' 年；按 ' +
          joinYear + ' 年 ' + first.startMonth + ' 月入职，主要适用 ' + needYear +
          ' 社保年度（7 月调整）的上下限，目前尚未公布，到手精确值请以届时工资条为准。');
      }
    }
    return warnings;
  }

  function round(value, digits) {
    const p = Math.pow(10, digits || 0);
    return Math.round(num(value) * p) / p;
  }

  function money(value) {
    const v = Math.round(num(value));
    return '¥' + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function plain(value) {
    const v = Math.round(num(value) * 100) / 100;
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* ---------------------------- 情景与总入口 ---------------------------- */

  /** 计算单个情景（悲观 / 中性 / 乐观） */
  function computeScenario(offer, settings, scenario) {
    const s = settings || {};
    const id = SCENARIO_IDS.indexOf(scenario) >= 0 ? scenario : 'neutral';
    const equity = computeEquity(offer);

    const months = buildMonths(offer, s, equity, id);
    attachSocial(offer, s, months);

    const taxRun = taxByCalendarYear(months, s);

    // 快照奖金的税分摊（在主口径运行之后、clone 之前）
    const bonusShares = [];
    months.forEach(function (month) {
      (month.bonusPayments || []).forEach(function (record) {
        bonusShares.push({ attrYear: record.attrYear, taxShare: num(record.taxShare) });
      });
    });

    // 强制「并入综合所得」再跑一次，用于逐年对比两种方式
    const combinedMonths = months.map(function (month) { return Object.assign({}, month); });
    taxByCalendarYear(combinedMonths, s, { forced: 'combined' });

    // 不含股票的现金流，用于算「股票对应个税」
    const cashMonths = months.map(function (month) {
      return Object.assign({}, month, { equity: 0 });
    });
    taxByCalendarYear(cashMonths, s);

    const years = aggregateYears(offer, s, equity, months, taxRun, {
      combined: combinedMonths,
      cash: cashMonths,
      bonusShares: bonusShares
    });
    const fourYear = combineYears(years);
    const average = averageOf(fourYear);

    // 年终奖计税对比用一个明细表展示首年
    const firstTaxYears = taxRun.years.filter(function (item) {
      return item.calendarYear <= years[0].startYear + 1;
    });

    return {
      scenario: id,
      equity: equity,
      social: years[0].social,
      years: years,
      firstYear: years[0],
      fourYear: fourYear,
      average: average,
      monthlyNet: years[0].monthlyNet,
      hourlyNet: years[0].hourlyNet,
      taxYears: taxRun.years,
      firstTaxYears: firstTaxYears,
      months: months,
      warnings: []
    };
  }

  /**
   * 总入口：默认返回中性档，同时在 .scenarios 里附带三档结果。
   * 返回结构与 1.x 保持兼容（firstYear / fourYear / average / social / equity / warnings）。
   */
  function computeOffer(offer, settings) {
    const s = settings || {};
    const scenarios = {};
    SCENARIO_IDS.forEach(function (id) {
      scenarios[id] = computeScenario(offer, s, id);
    });

    const out = scenarios.neutral;
    out.scenarios = scenarios;
    out.scenario = 'neutral';

    // 政策到期风险：若 2028 年起奖金不能单独计税，会多缴多少
    if (s.assumeSeparateBonusBeyondPolicy !== false) {
      const risky = computeScenario(offer, Object.assign({}, s, {
        assumeSeparateBonusBeyondPolicy: false
      }), 'neutral');
      const delta = risky.fourYear.totalTax - out.fourYear.totalTax;
      if (delta > 1) {
        out.policyRisk = {
          firstYearTaxDelta: risky.firstYear.totalTax - out.firstYear.totalTax,
          fourYearTaxDelta: delta,
          fourYearNetDelta: out.fourYear.netAnnual - risky.fourYear.netAnnual
        };
      }
    }

    const warnings = buildWarnings(offer, out, s);
    SCENARIO_IDS.forEach(function (id) { scenarios[id].warnings = warnings; });
    out.warnings = warnings;

    return out;
  }

  /** 从三档结果里取出指定情景（找不到时退回中性） */
  function getScenario(calc, scenario) {
    if (!calc) return calc;
    if (calc.scenarios && calc.scenarios[scenario]) return calc.scenarios[scenario];
    return calc;
  }

  return {
    HORIZON: HORIZON,
    SCENARIOS: SCENARIO_IDS,
    ALLOWANCE_DEFS: ALLOWANCE_DEFS,
    computeOffer: computeOffer,
    computeScenario: computeScenario,
    getScenario: getScenario,
    computeYear: computeYear,
    computeEquity: computeEquity,
    computeSocial: computeSocial,
    planBonus: planBonus,
    planAllowances: planAllowances,
    firstCycleFactor: firstCycleFactor,
    allowanceOf: allowanceOf,
    bonusModeOf: bonusModeOf,
    annualTax: annualTax,
    bonusSeparateTax: bonusSeparateTax,
    computeWithholding: computeWithholding,
    combineYears: combineYears,
    averageOf: averageOf
  };
});
