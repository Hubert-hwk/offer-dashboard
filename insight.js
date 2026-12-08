/**
 * 决策分析：把计算数字翻译成判断。
 *
 * 设计原则：
 * 1. 客观维度（钱、时薪、确定性）全部由 calc 的数据算出来，可复现
 * 2. 主观维度（成长、稳定、生活）由用户打分，不替用户编
 * 3. 所有点评都带具体数字，不说「前景好」这种空话
 * 4. 不建议「哪个最好」，而是给出「在什么偏好下选哪个」
 *
 * 浏览器全局：window.ODInsight
 */
(function (root) {
  'use strict';

  const U = root.ODUtil;
  const C = root.ODCalc;

  /* ---------------------------- 权重 ---------------------------- */

  const DIMENSIONS = [
    {
      id: 'money',
      label: '钱（4 年税后）',
      weight: 35,
      hint: '4 年累计税后到手，含股票归属'
    },
    {
      id: 'hourly',
      label: '时薪（税后 / 小时）',
      weight: 25,
      hint: '同样总包，工时越长越不值'
    },
    {
      id: 'floor',
      label: '确定性（保底占比）',
      weight: 15,
      hint: '不含奖金、签字费、股票的固定收入占比'
    },
    {
      id: 'growth',
      label: '成长性（主观 1–5）',
      weight: 15,
      hint: '业务方向、平台、技术积累，自己打分'
    },
    {
      id: 'life',
      label: '生活（工时与假期）',
      weight: 10,
      hint: '由周工时与年假自动折算，可自行覆盖'
    }
  ];

  function defaultWeights() {
    const out = {};
    DIMENSIONS.forEach(function (d) { out[d.id] = d.weight; });
    return out;
  }

  /* ---------------------------- 单份 offer 的评估 ---------------------------- */

  function analyzeOffer(offer, calc, settings) {
    const first = calc.firstYear;
    const four = calc.fourYear;
    const comp = offer.comp || {};

    const grossTotal = first.grossTotal;
    const guaranteedRatio = grossTotal > 0 ? first.guaranteedCash / grossTotal : 0;
    const bonusRatio = grossTotal > 0 ? first.bonus / grossTotal : 0;
    const equityRatio = grossTotal > 0 ? first.equityVest / grossTotal : 0;
    const weeklyHours = U.num(comp.weeklyHours, 40);
    const vacationDays = first.vacationDays || 0;

    // 生活分：50 小时/周为基线，超过扣分；年假越多加分
    const hoursScore = clamp(1 + (52 - weeklyHours) / 20, 0, 5);
    const vacationScore = clamp(vacationDays / 3, 0, 5);
    const autoLife = round((hoursScore * 0.7 + vacationScore * 0.3), 2);

    const growth = clamp(U.num(comp.growthScore, 3), 1, 5);
    const stability = clamp(U.num(comp.stabilityScore, 3), 1, 5);

    return {
      offer: offer,
      calc: calc,
      weeklyHours: weeklyHours,
      vacationDays: vacationDays,
      guaranteedRatio: guaranteedRatio,
      bonusRatio: bonusRatio,
      equityRatio: equityRatio,
      growth: growth,
      stability: stability,
      autoLife: autoLife,
      life: comp.lifeScore ? clamp(U.num(comp.lifeScore), 1, 5) : autoLife
    };
  }

  function clamp(value, min, max) {
    const n = U.num(value);
    return n < min ? min : n > max ? max : n;
  }

  function round(value, digits) {
    const p = Math.pow(10, digits || 0);
    return Math.round(value * p) / p;
  }

  /* ---------------------------- 打分 ---------------------------- */

  /** 把一组值归一化到 0–100（相对最高值） */
  function relativeScore(value, max) {
    if (!(max > 0)) return 0;
    return clamp(value / max * 100, 0, 100);
  }

  function scoreAll(items, weights) {
    const maxNet = Math.max.apply(null, items.map(function (it) { return it.calc.fourYear.netAnnual; }).concat([0]));
    const maxHourly = Math.max.apply(null, items.map(function (it) { return it.calc.firstYear.hourlyNet; }).concat([0]));

    const w = Object.assign(defaultWeights(), weights || {});
    const total = Object.keys(w).reduce(function (t, k) { return t + Math.max(0, U.num(w[k])); }, 0) || 1;

    items.forEach(function (it) {
      const parts = {
        money: relativeScore(it.calc.fourYear.netAnnual, maxNet),
        hourly: relativeScore(it.calc.firstYear.hourlyNet, maxHourly),
        floor: clamp(it.guaranteedRatio * 100, 0, 100),
        growth: it.growth / 5 * 100,
        life: it.life / 5 * 100
      };

      let score = 0;
      Object.keys(parts).forEach(function (key) {
        score += parts[key] * Math.max(0, U.num(w[key])) / total;
      });

      it.parts = parts;
      it.score = round(score, 1);
    });

    const ranked = items.slice().sort(function (a, b) { return b.score - a.score; });
    ranked.forEach(function (it, index) { it.rank = index + 1; });
    return ranked;
  }

  /* ---------------------------- 点评（规则引擎） ---------------------------- */

  function notesFor(item, ranked) {
    const notes = [];
    const calc = item.calc;
    const first = calc.firstYear;
    const comp = item.offer.comp || {};
    const best = ranked[0];

    // 与第一名比
    if (item.rank > 1 && best) {
      const moneyGap = best.calc.fourYear.netAnnual - calc.fourYear.netAnnual;
      const hourlyGap = best.calc.firstYear.hourlyNet - first.hourlyNet;
      if (moneyGap > 0) {
        notes.push({
          tone: 'gap',
          text: '4 年税后比最高者少 ' + U.fmtMoney(moneyGap) +
            (hourlyGap < 0
              ? '，但时薪高 ' + U.fmtMoney(-hourlyGap) + '/小时'
              : '')
        });
      }
    }

    // 收入结构
    if (item.bonusRatio >= 0.25) {
      notes.push({
        tone: 'warn',
        text: '奖金占首年收入 ' + U.fmtPct(item.bonusRatio, 0) + '，收入很大程度取决于考核系数'
      });
    }
    if (item.equityRatio >= 0.15) {
      notes.push({
        tone: 'warn',
        text: '股票占首年 ' + U.fmtPct(item.equityRatio, 0) + '，需承担股价、归属与离职回购风险'
      });
    }
    if (item.guaranteedRatio < 0.75) {
      notes.push({
        tone: 'warn',
        text: '保底收入只占 ' + U.fmtPct(item.guaranteedRatio, 0) + '，下限偏低'
      });
    } else if (item.guaranteedRatio >= 0.85) {
      notes.push({
        tone: 'good',
        text: '保底占 ' + U.fmtPct(item.guaranteedRatio, 0) + '，收入确定性高'
      });
    }

    // 时薪
    const hourlyRank = ranked.slice().sort(function (a, b) {
      return b.calc.firstYear.hourlyNet - a.calc.firstYear.hourlyNet;
    }).findIndex(function (x) { return x.offer.id === item.offer.id; }) + 1;
    if (ranked.length > 1) {
      notes.push({
        tone: hourlyRank === 1 ? 'good' : 'neutral',
        text: '税后时薪 ' + U.fmtMoney(first.hourlyNet) + '，在 ' + ranked.length + ' 份里排第 ' + hourlyRank +
          '（按 ' + item.weeklyHours + ' 小时/周）'
      });
    }

    // 工时与假期
    if (item.weeklyHours >= 55) {
      notes.push({ tone: 'warn', text: '周工时 ' + item.weeklyHours + ' 小时，长期看对健康和积累速度都有影响' });
    }
    if (item.vacationDays > 0 && item.vacationDays < 10) {
      notes.push({ tone: 'warn', text: '年假只有 ' + U.fmtInputNum(item.vacationDays) + ' 天' });
    }

    // 一次性收入与风险
    if (U.num(comp.signOn) > 0) {
      notes.push({
        tone: U.num(comp.signOnClawbackYears) > 0 ? 'warn' : 'neutral',
        text: '签字费 ' + U.fmtMoney(comp.signOn) +
          (U.num(comp.signOnClawbackYears) > 0
            ? '，有 ' + U.num(comp.signOnClawbackYears) + ' 年 clawback，提前走要退'
            : '，无 clawback')
      });
    }

    // 社保与公积金
    if (calc.social.cappedByMax) {
      notes.push({
        tone: 'neutral',
        text: '缴费基数按上限 ' + U.fmtMoney(calc.social.base) + ' 封顶，公积金不是按全额月薪缴'
      });
    }
    if (U.num(comp.housingFundPersonalPct) < 12) {
      notes.push({
        tone: 'warn',
        text: '公积金只缴 ' + U.num(comp.housingFundPersonalPct) + '%，低于北京上限 12%'
      });
    }

    // 试用期
    if (first.probationDiscount > 0) {
      notes.push({
        tone: 'warn',
        text: '试用期按 ' + U.num(comp.probationPayPercent) + '% 计薪，首年少 ' +
          U.fmtMoney(first.probationDiscount)
      });
    }

    // 奖金区间
    const plan = first.bonusPlan;
    if (plan && plan.mode === 'coefficient') {
      notes.push({
        tone: 'neutral',
        text: '奖金区间 ' + U.fmtMoney(plan.min) + ' ~ ' + U.fmtMoney(plan.max) +
          '，首年按 ' + U.fmtPct(first.firstYearFactor, 0) + ' 折算后 ' +
          U.fmtMoney(plan.min * first.firstYearFactor) + ' ~ ' +
          U.fmtMoney(plan.max * first.firstYearFactor)
      });
    }

    // 政策风险
    if (calc.policyRisk && calc.policyRisk.fourYearTaxDelta > 1) {
      notes.push({
        tone: 'warn',
        text: '若 2028 年起年终奖不能单独计税，4 年多缴约 ' + U.fmtMoney(calc.policyRisk.fourYearTaxDelta)
      });
    }

    // 竞业
    if (comp.nonCompete) {
      notes.push({ tone: 'warn', text: '有竞业条款：' + comp.nonCompete });
    }

    return notes;
  }

  /* ---------------------------- 总入口 ---------------------------- */

  function analyze(state) {
    const offers = state.offers || [];
    if (!offers.length) return null;

    const items = offers.map(function (offer) {
      const full = C.computeOffer(offer, state.settings);
      const calc = C.getScenario(full, (state.ui && state.ui.scenario) || 'neutral');
      calc.policyRisk = full.policyRisk;
      return analyzeOffer(offer, calc, state.settings);
    });

    const ranked = scoreAll(items, state.ui && state.ui.weights);
    ranked.forEach(function (item) {
      item.notes = notesFor(item, ranked);
    });

    return {
      items: ranked,
      dimensions: DIMENSIONS,
      weights: Object.assign(defaultWeights(), (state.ui && state.ui.weights) || {}),
      advice: adviceFor(ranked)
    };
  }

  /* ---------------------------- 建议文案 ---------------------------- */

  function adviceFor(ranked) {
    if (ranked.length < 2) {
      return {
        headline: '先补齐其他 offer 的数字，再做横向比较',
        points: [{
          tone: 'neutral',
          text: '只有一份 offer 时，看板只能告诉你它「值多少」，不能告诉你它「值不值得」。' +
            '把在途的几家（钱、工时、年假、股票、签字费）都填进来，才能看到相对位置。'
        }]
      };
    }

    const best = ranked[0];
    const runnerUp = ranked[1];
    const points = [];

    points.push({
      tone: 'neutral',
      text: '按当前权重，' + (best.offer.company || '第一份') + ' 综合分最高（' + best.score + '），' +
        (runnerUp.offer.company || '第二份') + ' 次之（' + runnerUp.score + '）。'
    });

    // 钱最多 vs 时薪最高
    const byMoney = ranked.slice().sort(function (a, b) {
      return b.calc.fourYear.netAnnual - a.calc.fourYear.netAnnual;
    })[0];
    const byHourly = ranked.slice().sort(function (a, b) {
      return b.calc.firstYear.hourlyNet - a.calc.firstYear.hourlyNet;
    })[0];

    if (byMoney.offer.id !== byHourly.offer.id) {
      const moneyGap = byMoney.calc.fourYear.netAnnual - byHourly.calc.fourYear.netAnnual;
      const hourlyGap = byHourly.calc.firstYear.hourlyNet - byMoney.calc.firstYear.hourlyNet;
      points.push({
        tone: 'neutral',
        text: '钱最多的是 ' + (byMoney.offer.company || '第一份') + '，时薪最高的是 ' +
          (byHourly.offer.company || '第二份') + '：4 年多拿 ' + U.fmtMoney(moneyGap) +
          '，但每小时少 ' + U.fmtMoney(hourlyGap) + '。'
      });
      points.push({
        tone: 'neutral',
        text: '换算一下：' + (byMoney.offer.company || '前者') + ' 4 年多出来的钱，等于用每天多干的 ' +
          round(byMoney.weeklyHours - byHourly.weeklyHours, 1) + ' 小时/周换来的 —— ' +
          '这笔交易值不值，取决于你把时间用在哪。'
      });
    }

    // 风险提示
    const risky = ranked.filter(function (item) {
      return item.guaranteedRatio < 0.75 || item.bonusRatio >= 0.25;
    });
    if (risky.length) {
      points.push({
        tone: 'warn',
        text: '收入结构最浮动的是 ' + risky.map(function (i) {
          return (i.offer.company || '未命名') + '（保底 ' + U.fmtPct(i.guaranteedRatio, 0) + '）';
        }).join('、') + '。行情不好时，实际到手会比表格里低。'
      });
    }

    // 主观项提醒
    const subjectiveGap = ranked[0].score - ranked[ranked.length - 1].score;
    points.push({
      tone: subjectiveGap < 8 ? 'neutral' : 'good',
      text: subjectiveGap < 8
        ? '前几名的分差在 ' + round(subjectiveGap, 1) + ' 分以内，属于噪声范围：' +
          '这时候更该看「哪个业务你愿意做三年」，而不是看分数。'
        : '第一梯队领先明显（分差 ' + round(subjectiveGap, 1) + '），除非你对业务方向有强烈偏好，否则不建议为了偏好放弃这么多。'
    });

    return { headline: '当前推荐：' + (best.offer.company || '排名第一的 offer'), points: points };
  }

  root.ODInsight = {
    DIMENSIONS: DIMENSIONS,
    defaultWeights: defaultWeights,
    analyze: analyze
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
