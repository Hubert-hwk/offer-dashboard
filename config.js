/**
 * 全局配置（税率表 / 社保公积金比例 / 社保基数上下限预设）
 *
 * 所有比率集中在这里，方便后续按城市或政策调整。
 * 注意：这里不涉及任何网络请求。
 */
(function (root, factory) {
  const config = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = config;
  } else {
    root.OD_CONFIG = config;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  return {
    appVersion: '2.0.0',
    // 注意：storageKey 保持不变，老数据可以直接读取并自动升级
    storageKey: 'offer-dashboard.v1',

    // 对比与「年均」的计算窗口（年）
    horizonYears: 4,

    // 按「工作日」发放的补贴，一年按多少工作日折算（250 ≈ 52 周 × 5 天 - 法定节假日）
    workdaysPerYear: 250,

    // 股票按美元授予时的默认汇率（可在每份 offer 里覆盖）
    equityFx: { usdCny: 7.2 },

    // 决策情景：悲观 / 中性 / 乐观（用于奖金系数与整体区间）
    scenarios: [
      { id: 'pessimistic', label: '悲观', hint: '奖金系数取下限' },
      { id: 'neutral', label: '中性', hint: '奖金系数取中位' },
      { id: 'optimistic', label: '乐观', hint: '奖金系数取上限' }
    ],

    tax: {
      // 个税起征点（元/月）
      thresholdMonthly: 5000,

      // 综合所得年度税率表（工资薪金累计预扣预缴使用）
      // upTo = 该级距的累计应纳税所得额上限（元）
      annualBrackets: [
        { upTo: 36000, rate: 0.03, quick: 0 },
        { upTo: 144000, rate: 0.10, quick: 2520 },
        { upTo: 300000, rate: 0.20, quick: 16920 },
        { upTo: 420000, rate: 0.25, quick: 31920 },
        { upTo: 660000, rate: 0.30, quick: 52920 },
        { upTo: 960000, rate: 0.35, quick: 85920 },
        { upTo: Infinity, rate: 0.45, quick: 181920 }
      ],

      // 全年一次性奖金单独计税政策：财政部 税务总局公告 2023 年第 30 号，执行至 2027-12-31
      // 之后是否延续未知；设置里可以切换「按仍可单独计税估算」
      bonusSeparateLastYear: 2027,

      // 全年一次性奖金「单独计税」税率表（按奖金 / 12 查月税率）
      bonusBrackets: [
        { upTo: 3000, rate: 0.03, quick: 0 },
        { upTo: 12000, rate: 0.10, quick: 210 },
        { upTo: 25000, rate: 0.20, quick: 1410 },
        { upTo: 35000, rate: 0.25, quick: 2660 },
        { upTo: 55000, rate: 0.30, quick: 4410 },
        { upTo: 80000, rate: 0.35, quick: 7160 },
        { upTo: Infinity, rate: 0.45, quick: 15160 }
      ]
    },

    social: {
      // 个人缴纳比例（公积金比例由每份 offer 单独填写）
      personal: {
        pension: 0.08,        // 养老 8%
        medical: 0.02,        // 医疗 2%
        unemployment: 0.005,  // 失业 0.5%
        medicalSurcharge: 3   // 大病医疗，固定 3 元/月
      },
      // 公司缴纳比例
      company: {
        pension: 0.16,        // 养老 16%
        medical: 0.098,       // 医疗 9.8%
        unemployment: 0.005,  // 失业 0.5%
        injury: 0.004,        // 工伤 0.4%
        maternity: 0.008      // 生育 0.8%
      }
    },

    /**
     * 社保 / 公积金缴费基数上下限参考值（元/月）。
     * 政策每年调整，这里仅作便捷预设，可在设置里手动覆盖。
     */
    basePresets: [
      { id: 'custom', name: '自定义 / 不限制', min: null, max: null, throughYear: null },
      // throughYear = 这组上下限覆盖到的最后一个社保年度；低于当前年份时界面会提示核对
      { id: 'beijing2027', name: '北京（2026.7-2027.6）', min: 7270, max: 36348, throughYear: 2027 },
      { id: 'beijing2026', name: '北京（2025.7-2026.6）', min: 7162, max: 35811, throughYear: 2026 },
      { id: 'beijing', name: '北京（2024.7-2025.6 参考）', min: 6821, max: 35283, throughYear: 2025 },
      { id: 'shanghai', name: '上海（2024.7-2025.6 参考）', min: 7384, max: 36921, throughYear: 2025 },
      { id: 'shenzhen', name: '深圳（2024 参考）', min: 4492, max: 27501, throughYear: 2024 },
      { id: 'guangzhou', name: '广州（2024 参考）', min: 4546, max: 27234, throughYear: 2024 },
      { id: 'hangzhou', name: '杭州（2024 参考）', min: 4812, max: 24930, throughYear: 2024 },
      { id: 'chengdu', name: '成都（2024 参考）', min: 4246, max: 21231, throughYear: 2024 }
    ],

    // 社保 / 公积金个人比例是否也受上限约束（北京：公积金和社保共用上限，简化处理）
    socialNote: '社保与公积金共用同一个缴费基数与上下限；部分城市公积金有独立上限，未拆分。'
  };
});
