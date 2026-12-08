/**
 * 核心计算自测：node test/verify.js
 *
 * 覆盖：
 * 1. 1.x 回归用例（月薪 30000、15 薪、年终奖 3 个月、公积金 12%）数值不变
 * 2. 奖金系数模型的三档情景
 * 3. 按工作日发放的补贴 + 非应税标记
 * 4. 补贴发放年限（只发第一年）
 * 5. 美元计价的股票 + 3 年归属
 * 6. 年度调薪对 4 年口径的影响
 * 7. 税后时薪 / 年假折算
 * 8. 社保基数上限封顶
 */
'use strict';

const calc = require('../calc.js');

let failed = 0;
let passed = 0;

function check(name, actual, expected, tol) {
  const limit = tol === undefined ? 0.5 : tol;
  const ok = Math.abs(Number(actual) - Number(expected)) <= limit;
  if (ok) {
    passed++;
    console.log('  ✓ ' + name + ' = ' + Math.round(actual));
  } else {
    failed++;
    console.log('  ✗ ' + name + ' = ' + actual + '（期望 ' + expected + '）');
  }
}

function assert(name, condition, detail) {
  if (condition) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failed++;
    console.log('  ✗ ' + name + (detail ? '：' + detail : ''));
  }
}

function offer(comp) {
  return {
    company: '验证公司',
    comp: Object.assign({
      monthlyBase: 0,
      salaryMonths: 12,
      bonusMode: 'months',
      bonusMonths: 0,
      bonusFixed: 0,
      bonusRatioPct: 12,
      bonusPersonalMin: 0.6,
      bonusPersonalMid: 1,
      bonusPersonalMax: 1.5,
      bonusDeptMin: 1,
      bonusDeptMid: 1.5,
      bonusDeptMax: 3,
      signOn: 0,
      signOnInstallments: 0,
      signOnClawbackYears: 0,
      probationMonths: 0,
      probationPayPercent: 100,
      raisePct: 0,
      equityType: 'none',
      equityTotal: 0,
      equityCurrency: 'CNY',
      equityFxRate: 7.2,
      equityYears: 4,
      equityCliffYears: 1,
      vesting: [25, 25, 25, 25],
      allowances: {
        housing: { amount: 0, unit: 'month', years: 0, taxable: true },
        meal: { amount: 0, unit: 'workday', years: 0, taxable: false },
        transport: { amount: 0, unit: 'month', years: 0, taxable: true },
        phone: { amount: 0, unit: 'month', years: 0, taxable: true },
        other: { amount: 0, unit: 'month', years: 0, taxable: true }
      },
      oneTimeAllowance: 0,
      housingFundPersonalPct: 12,
      housingFundCompanyPct: 12,
      socialBaseMode: 'actual',
      socialBaseManual: 0,
      weeklyHours: 40,
      vacationDays: 0
    }, comp)
  };
}

const settings = {
  specialDeductionMonthly: 0,
  baseMin: 6821,
  baseMax: 35283,
  workdaysPerYear: 250
};

/* ------------------------------------------------ 1. 回归用例 */
console.log('\n=== 1. 回归用例（1.x 数值应保持一致） ===');
console.log('月薪 30,000 · 15 薪 · 年终 3 个月 · 公积金 12%');

const legacy = calc.computeOffer(offer({
  monthlyBase: 30000,
  salaryMonths: 15,
  bonusMode: 'months',
  bonusMonths: 3
}), settings);

const f = legacy.firstYear;
check('社保基数', legacy.social.base, 30000);
check('个人五险一金 / 月', legacy.social.personal.monthly.total, 6753, 1);
check('公司五险一金 / 月', legacy.social.company.monthly.total, 11850, 1);
check('年 base', f.annualBase, 450000);
check('年终奖', f.bonus, 90000);
check('首年税前', f.grossTotal, 540000);
check('工资薪金个税', f.tax.wageTax, 45321, 1);
check('奖金单独计税', f.tax.bonusTax, 8790, 1);
check('最终个税', f.totalTax, 54111, 1);
check('年税后', f.netAnnual, 404853, 1);
check('常规月到手', f.monthlyNet, 21008, 1);
check('公司总成本', f.companyCost, 682200);
check('4 年累计税前', legacy.fourYear.grossTotal, 2160000);
assert('推荐单独计税', f.tax.recommended === 'separate', f.tax.recommended);

/* ------------------------------------------------ 2. 奖金系数 */
console.log('\n=== 2. 奖金系数模型（基数 12% × 个人 × 部门） ===');
console.log('月薪 41,000 · 12 薪 · 个人 0.6~1.5 · 部门 1~3');

const coefOffer = offer({
  monthlyBase: 41000,
  salaryMonths: 12,
  bonusMode: 'coefficient',
  bonusRatioPct: 12,
  bonusPersonalMin: 0.6,
  bonusPersonalMid: 1.05,
  bonusPersonalMax: 1.5,
  bonusDeptMin: 1,
  bonusDeptMid: 2,
  bonusDeptMax: 3
});
const coef = calc.computeOffer(coefOffer, settings);
const base = 41000 * 12 * 0.12;

check('奖金基数', coef.firstYear.bonusPlan.base, base);
check('悲观奖金 0.6×1.0', coef.scenarios.pessimistic.firstYear.bonus, base * 0.6);
check('中性奖金 1.05×2.0', coef.scenarios.neutral.firstYear.bonus, base * 1.05 * 2);
check('乐观奖金 1.5×3.0', coef.scenarios.optimistic.firstYear.bonus, base * 1.5 * 3);
assert('区间下限', Math.abs(coef.firstYear.bonusPlan.min - base * 0.6) < 0.01);
assert('区间上限', Math.abs(coef.firstYear.bonusPlan.max - base * 4.5) < 0.01);
assert('默认返回中性档',
  Math.abs(coef.firstYear.bonus - base * 1.05 * 2) < 0.01);
assert('三档结果都存在',
  ['pessimistic', 'neutral', 'optimistic'].every(k => coef.scenarios[k] && coef.scenarios[k].firstYear));

/* ------------------------------------------------ 3. 按天补贴 */
console.log('\n=== 3. 按工作日发放的非应税餐补 ===');
console.log('月薪 30,000 · 餐补 22 元/工作日 × 250 天');

const meal = calc.computeOffer(offer({
  monthlyBase: 30000,
  allowances: {
    housing: { amount: 0, unit: 'month', years: 0, taxable: true },
    meal: { amount: 22, unit: 'workday', years: 0, taxable: false },
    transport: { amount: 0, unit: 'month', years: 0, taxable: true },
    phone: { amount: 0, unit: 'month', years: 0, taxable: true },
    other: { amount: 0, unit: 'month', years: 0, taxable: true }
  }
}), settings);

check('餐补年化', meal.firstYear.nonTaxableAllowances, 22 * 250);
check('补贴月均', meal.firstYear.nonTaxableAllowanceMonthly, 22 * 250 / 12, 0.01);
check('首年税前（含非应税补贴）', meal.firstYear.grossTotal, 360000 + 22 * 250);
assert('非应税补贴不进应税工资',
  Math.abs(meal.firstYear.taxableAllowances) < 0.01);
assert('税后 = 税前 − 五险一金 − 个税',
  Math.abs(meal.firstYear.netAnnual -
    (meal.firstYear.grossTotal - meal.firstYear.personalInsurance - meal.firstYear.totalTax)) < 0.01);

/* ------------------------------------------------ 4. 补贴年限 */
console.log('\n=== 4. 补贴发放年限（租房补贴只发第一年） ===');
console.log('月薪 30,000 · 房补 1,000/月 · 只发 1 年');

const housing = calc.computeOffer(offer({
  monthlyBase: 30000,
  allowances: {
    housing: { amount: 1000, unit: 'month', years: 1, taxable: true },
    meal: { amount: 0, unit: 'workday', years: 0, taxable: false },
    transport: { amount: 0, unit: 'month', years: 0, taxable: true },
    phone: { amount: 0, unit: 'month', years: 0, taxable: true },
    other: { amount: 0, unit: 'month', years: 0, taxable: true }
  }
}), settings);

check('首年补贴', housing.firstYear.allowances, 12000);
check('第二年补贴', housing.years[1].allowances, 0);
check('4 年补贴合计', housing.fourYear.allowances, 12000);
check('年均补贴', housing.average.allowances, 3000);

/* ------------------------------------------------ 5. 美元股票 */
console.log('\n=== 5. 美元授予股票 + 3 年归属 ===');
console.log('10,000 USD × 7.2 = 72,000 CNY · 33.33/33.33/33.34');

const usd = calc.computeOffer(offer({
  monthlyBase: 41000,
  equityType: 'rsu',
  equityTotal: 10000,
  equityCurrency: 'USD',
  equityFxRate: 7.2,
  equityYears: 3,
  equityCliffYears: 1,
  vesting: [33.3333, 33.3333, 33.3334, 0]
}), settings);

check('股票折算人民币', usd.equity.grant, 72000, 0.5);
check('第 1 年归属', usd.equity.schedule[0], 24000, 1);
check('第 2 年归属', usd.equity.schedule[1], 24000, 1);
check('第 3 年归属', usd.equity.schedule[2], 24000, 1);
check('第 4 年归属', usd.equity.schedule[3], 0);
check('4 年归属合计', usd.equity.fourYearTotal, 72000, 1);
check('股票年均（按 3 年）', usd.equity.annualAvg, 24000, 1);

/* ------------------------------------------------ 6. 调薪 */
console.log('\n=== 6. 年度调薪 10% 对 4 年口径的影响 ===');
console.log('月薪 10,000 · 12 薪 · 每年涨 10%');

const raise = calc.computeOffer(offer({
  monthlyBase: 10000,
  salaryMonths: 12,
  raisePct: 10
}), { specialDeductionMonthly: 0, baseMin: null, baseMax: null, workdaysPerYear: 250 });

check('第 1 年年 base', raise.years[0].annualBase, 120000);
check('第 2 年年 base', raise.years[1].annualBase, 132000);
check('第 4 年年 base', raise.years[3].annualBase, 120000 * Math.pow(1.1, 3));
check('4 年累计 base', raise.fourYear.annualBase,
  120000 * (1 + 1.1 + 1.21 + 1.331), 1);

/* ------------------------------------------------ 7. 时薪 / 年假 */
console.log('\n=== 7. 税后时薪与年假折算 ===');
console.log('月薪 30,000 · 周 40 小时 · 年假 15 天');

const time = calc.computeOffer(offer({
  monthlyBase: 30000,
  weeklyHours: 40,
  vacationDays: 15
}), settings);

check('年工时', time.firstYear.annualHours, 40 * 52);
check('税后时薪', time.firstYear.hourlyNet, time.firstYear.netAnnual / (40 * 52), 0.01);
check('日薪', time.firstYear.dailyWage, 30000 / 21.75, 0.01);
check('年假折算', time.firstYear.vacationValue, 30000 / 21.75 * 15, 0.5);

console.log('  → 时薪对比：40h/周 vs 60h/周');
const heavy = calc.computeOffer(offer({
  monthlyBase: 30000,
  weeklyHours: 60,
  vacationDays: 15
}), settings);
check('60 小时/周的税后时薪', heavy.firstYear.hourlyNet,
  time.firstYear.netAnnual / (60 * 52), 0.01);
assert('同样薪资，工时越长时薪越低',
  heavy.firstYear.hourlyNet < time.firstYear.hourlyNet);

/* ------------------------------------------------ 8. 基数封顶 */
console.log('\n=== 8. 社保基数上限封顶 ===');
console.log('月薪 41,000 · 上限 35,283');

const capped = calc.computeOffer(offer({ monthlyBase: 41000 }), settings);
check('缴费基数', capped.social.base, 35283);
assert('标记为已封顶', capped.social.cappedByMax === true);
check('封顶影响（个人/月）', capped.social.capImpactMonthly,
  41000 * 0.225 + 3 - (35283 * 0.225 + 3), 1);
assert('封顶后个人缴得比不封顶少', capped.social.capImpactMonthly > 0);

/* ------------------------------------------------ 9. 入职月份折算 */
console.log('\n=== 9. 入职月份（7 月）→ 首年奖金与年假折算 ===');
console.log('月薪 41,000 · 奖金系数 1.05×2.0 · 7 月入职');

const midYear = offer({
  monthlyBase: 41000,
  bonusMode: 'coefficient',
  bonusRatioPct: 12,
  bonusPersonalMid: 1.05,
  bonusDeptMid: 2,
  startMonth: 7,
  vacationDays: 15
});
const mid = calc.computeOffer(midYear, settings);
const fullYear = calc.computeOffer(offer({
  monthlyBase: 41000,
  bonusMode: 'coefficient',
  bonusRatioPct: 12,
  bonusPersonalMid: 1.05,
  bonusDeptMid: 2,
  startMonth: 1,
  vacationDays: 15
}), settings);

const fullBonus = 41000 * 12 * 0.12 * 1.05 * 2;
assert('首年折算系数 = 0.5', Math.abs(mid.firstYear.firstYearFactor - 0.5) < 1e-9,
  String(mid.firstYear.firstYearFactor));
check('首年奖金 = 全年 × 6/12', mid.firstYear.bonus, fullBonus * 0.5, 0.5);
check('第二年奖金恢复全年', mid.years[1].bonus, fullBonus, 0.5);
assert('首年年假 = 7.5 天', Math.abs(mid.firstYear.vacationDays - 7.5) < 1e-9,
  String(mid.firstYear.vacationDays));
check('满年入职首年年假 15 天', fullYear.firstYear.vacationDays, 15);
check('4 年奖金 = 3.5 个全年', mid.fourYear.bonus, fullBonus * 3.5, 0.5);
assert('4 年累计比满年少 0.5 个奖金',
  Math.abs((fullYear.fourYear.grossTotal - mid.fourYear.grossTotal) - fullBonus * 0.5) < 1);

/* ------------------------------------------------ 10. 额度 vs 现金 */
console.log('\n=== 10. 饭卡额度不计入现金口径 ===');
console.log('月薪 30,000 · 餐补 22 元/工作日（额度）');

const voucher = calc.computeOffer(offer({
  monthlyBase: 30000,
  allowances: {
    housing: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
    meal: { amount: 22, unit: 'workday', years: 0, kind: 'voucher' },
    transport: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
    phone: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' },
    other: { amount: 0, unit: 'month', years: 0, kind: 'cashTax' }
  },
  perksValue: 2500
}), settings);

check('额度年化', voucher.firstYear.voucherAllowances, 22 * 250);
check('税前总包含额度', voucher.firstYear.grossTotal, 360000 + 22 * 250);
check('现金口径剔除额度', voucher.firstYear.cashTotal, 360000);
check('非现金福利估值不计入总包', voucher.firstYear.totalWithPerks, 360000 + 22 * 250 + 2500);
assert('现金口径 < 税前总包', voucher.firstYear.cashTotal < voucher.firstYear.grossTotal);

/* ------------------------------------------------ 汇总 */
console.log('\n' + '─'.repeat(52));
console.log('通过 ' + passed + ' 项，失败 ' + failed + ' 项');
if (failed > 0) {
  console.log('✗ 存在失败断言');
  process.exitCode = 1;
} else {
  console.log('✓ 所有断言通过');
}
