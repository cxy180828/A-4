/**
 * 策略引擎
 * 核心逻辑：EMA7/21金叉 + MACD零轴下方金叉验证
 */
const { EMA, MACD } = require('technicalindicators');
const logger = require('../utils/logger');

class StrategyEngine {
  constructor() {
    this.emaFastPeriod = 7;
    this.emaSlowPeriod = 21;
    this.macdConfig = {
      fastPeriod: 12,
      slowPeriod: 26,
      signalPeriod: 9,
      SimpleMAOscillator: false,
      SimpleMASignal: false
    };
  }

  /**
   * 分析买卖信号
   * @param {string} symbol - 交易对
   * @param {Array} klines1h - 1小时K线
   * @param {Array} klines4h - 4小时K线
   * @returns {Object|null} 信号对象或null
   */
  analyze(symbol, klines1h, klines4h) {
    // Step 1: 1小时图 EMA7 上穿 EMA21
    const signal1h = this.checkEMACross(klines1h);
    
    if (!signal1h) return null;

    // Step 2: 4小时图 MACD 验证
    const macdConfirm = this.checkMACDConfirmation(klines4h, signal1h.side);

    if (!macdConfirm) return null;

    // 双重确认，生成信号
    const currentPrice = klines1h[klines1h.length - 1].close;
    
    return {
      symbol,
      side: signal1h.side,
      price: currentPrice,
      timestamp: Date.now(),
      reason: signal1h.side === 'buy' 
        ? 'EMA7上穿EMA21 + MACD零轴下方金叉'
        : 'EMA7下穿EMA21 + MACD零轴上方死叉',
      confidence: this.calculateConfidence(klines1h, klines4h, signal1h.side)
    };
  }

  /**
   * 检测EMA交叉
   */
  checkEMACross(klines) {
    const closes = klines.map(k => k.close);
    
    const emaFast = EMA.calculate({ period: this.emaFastPeriod, values: closes });
    const emaSlow = EMA.calculate({ period: this.emaSlowPeriod, values: closes });

    // 对齐长度
    const offset = emaFast.length - emaSlow.length;
    const alignedFast = emaFast.slice(offset);

    if (alignedFast.length < 3) return null;

    const len = alignedFast.length;

    // 当前EMA7 > EMA21，前一根EMA7 <= EMA21 → 金叉（买入）
    const currentFastAbove = alignedFast[len - 1] > emaSlow[len - 1];
    const prevFastBelow = alignedFast[len - 2] <= emaSlow[len - 2];

    if (currentFastAbove && prevFastBelow) {
      return { side: 'buy', emaFast: alignedFast[len - 1], emaSlow: emaSlow[len - 1] };
    }

    // 当前EMA7 < EMA21，前一根EMA7 >= EMA21 → 死叉（卖出）
    const currentFastBelow = alignedFast[len - 1] < emaSlow[len - 1];
    const prevFastAbove = alignedFast[len - 2] >= emaSlow[len - 2];

    if (currentFastBelow && prevFastAbove) {
      return { side: 'sell', emaFast: alignedFast[len - 1], emaSlow: emaSlow[len - 1] };
    }

    return null;
  }

  /**
   * MACD验证
   * 买入：MACD在零轴下方金叉，量能柱翻红
   * 卖出：MACD在零轴上方死叉，量能柱翻绿
   */
  checkMACDConfirmation(klines4h, side) {
    const closes = klines4h.map(k => k.close);

    const macdResult = MACD.calculate({
      ...this.macdConfig,
      values: closes
    });

    if (macdResult.length < 3) return false;

    const len = macdResult.length;
    const current = macdResult[len - 1];
    const prev = macdResult[len - 2];

    if (!current || !prev || current.MACD === undefined) return false;

    if (side === 'buy') {
      // MACD线在零轴下方
      const belowZero = current.MACD < 0;
      // 金叉：MACD上穿Signal
      const goldenCross = current.MACD > current.signal && prev.MACD <= prev.signal;
      // 柱状图翻红（由负转正或增大）
      const histogramTurningPositive = current.histogram > prev.histogram;

      return belowZero && goldenCross && histogramTurningPositive;
    }

    if (side === 'sell') {
      // MACD线在零轴上方
      const aboveZero = current.MACD > 0;
      // 死叉：MACD下穿Signal
      const deathCross = current.MACD < current.signal && prev.MACD >= prev.signal;
      // 柱状图翻绿
      const histogramTurningNegative = current.histogram < prev.histogram;

      return aboveZero && deathCross && histogramTurningNegative;
    }

    return false;
  }

  /**
   * 计算信号置信度（0-100）
   */
  calculateConfidence(klines1h, klines4h, side) {
    let score = 50; // 基础分

    const closes1h = klines1h.map(k => k.close);
    const volumes = klines1h.map(k => k.volume);

    // 成交量确认（当前成交量 > 前5根平均）
    const recentVolumes = volumes.slice(-6);
    const avgVolume = recentVolumes.slice(0, 5).reduce((a, b) => a + b, 0) / 5;
    if (recentVolumes[5] > avgVolume * 1.2) score += 15;

    // 趋势强度（EMA差距越大信号越强）
    const emaFast = EMA.calculate({ period: 7, values: closes1h });
    const emaSlow = EMA.calculate({ period: 21, values: closes1h });
    const offset = emaFast.length - emaSlow.length;
    const gap = Math.abs(emaFast[emaFast.length - 1] - emaSlow[emaSlow.length - 1]);
    const avgPrice = closes1h[closes1h.length - 1];
    const gapPct = (gap / avgPrice) * 100;
    if (gapPct > 0.5) score += 10;

    // 4小时趋势一致性
    const closes4h = klines4h.map(k => k.close);
    const ema21_4h = EMA.calculate({ period: 21, values: closes4h });
    const lastPrice = closes4h[closes4h.length - 1];
    const lastEma = ema21_4h[ema21_4h.length - 1];
    
    if (side === 'buy' && lastPrice > lastEma) score += 15;
    if (side === 'sell' && lastPrice < lastEma) score += 15;

    // 波动率适中（不宜太高）
    const returns = [];
    for (let i = 1; i < closes1h.length; i++) {
      returns.push(Math.abs((closes1h[i] - closes1h[i - 1]) / closes1h[i - 1]));
    }
    const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
    if (avgReturn < 0.02) score += 10; // 波动率小于2%加分

    return Math.min(100, Math.max(0, score));
  }
}

module.exports = { StrategyEngine };
