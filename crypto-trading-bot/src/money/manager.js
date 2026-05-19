/**
 * 资金管理模块
 * 核心逻辑：
 * 1. 2000U拆40份，每单100U
 * 2. 只用利润加码，本金不动
 * 3. 复利节奏：首赢+50%利润，二赢用总资金2%
 */
const logger = require('../utils/logger');

class MoneyManager {
  constructor(db) {
    this.db = db;
    this.initialCapital = parseFloat(process.env.INITIAL_CAPITAL) || 2000;
    this.positionSplits = parseInt(process.env.POSITION_SPLITS) || 40;
    this.maxPositionSize = parseFloat(process.env.MAX_POSITION_SIZE) || 100;
    this.stopLossPct = parseFloat(process.env.STOP_LOSS_PCT) || 1;
    this.takeProfitPct = parseFloat(process.env.TAKE_PROFIT_PCT) || 3;
    this.consecutiveWins = 0;
    this.totalProfit = 0;
  }

  /**
   * 获取当前可用资金
   */
  getCurrentCapital() {
    const stats = this.db.getCapitalStats();
    return {
      initial: this.initialCapital,
      current: stats.currentCapital,
      profit: stats.totalProfit,
      available: stats.availableForTrading
    };
  }

  /**
   * 计算下一单仓位大小
   * 滚仓核心逻辑
   */
  calculatePositionSize() {
    const stats = this.db.getCapitalStats();
    const totalProfit = stats.totalProfit;
    const consecutiveWins = stats.consecutiveWins;
    
    let positionSize;

    if (consecutiveWins === 0) {
      // 没有连赢：用基础仓位
      positionSize = this.maxPositionSize;
    } else if (consecutiveWins === 1) {
      // 第一次赢单：本金 + 50%利润
      const lastProfit = stats.lastTradeProfit || 0;
      positionSize = this.maxPositionSize + (lastProfit * 0.5);
    } else {
      // 第二次及以上赢单：总资金的2%
      const totalCapital = this.initialCapital + totalProfit;
      positionSize = totalCapital * 0.02;
    }

    // 安全限制：永远不超过总资金的10%
    const totalCapital = this.initialCapital + totalProfit;
    const maxAllowed = totalCapital * 0.10;
    positionSize = Math.min(positionSize, maxAllowed);

    // 永远不用本金以外的钱（如果亏损则缩小仓位）
    if (totalProfit < 0) {
      positionSize = this.maxPositionSize * 0.5; // 亏损状态减半仓位
    }

    logger.info(`💰 仓位计算: ${positionSize.toFixed(2)}U (连赢:${consecutiveWins}, 总利润:${totalProfit.toFixed(2)})`);
    
    return {
      size: Math.max(10, positionSize), // 最少10U
      consecutiveWins,
      totalProfit,
      reason: this.getPositionReason(consecutiveWins, totalProfit)
    };
  }

  /**
   * 计算止损价格
   */
  calculateStopLoss(entryPrice, side) {
    if (side === 'buy') {
      return entryPrice * (1 - this.stopLossPct / 100);
    } else {
      return entryPrice * (1 + this.stopLossPct / 100);
    }
  }

  /**
   * 计算止盈价格
   */
  calculateTakeProfit(entryPrice, side) {
    if (side === 'buy') {
      return entryPrice * (1 + this.takeProfitPct / 100);
    } else {
      return entryPrice * (1 - this.takeProfitPct / 100);
    }
  }

  /**
   * 记录交易结果，更新复利状态
   */
  recordTradeResult(profit) {
    if (profit > 0) {
      this.consecutiveWins++;
      this.totalProfit += profit;
      this.db.updateCapitalStats(profit, true);
    } else {
      this.consecutiveWins = 0; // 亏损重置连赢
      this.totalProfit += profit;
      this.db.updateCapitalStats(profit, false);
    }
  }

  /**
   * 获取仓位计算原因说明
   */
  getPositionReason(consecutiveWins, totalProfit) {
    if (totalProfit < 0) return '⚠️ 当前亏损状态，缩小仓位保护本金';
    if (consecutiveWins === 0) return '基础仓位：100U/单';
    if (consecutiveWins === 1) return '首赢加码：本金 + 50%上一单利润';
    return `连赢${consecutiveWins}次：使用总资金2%`;
  }

  /**
   * 风控检查 - 是否允许开仓
   */
  canOpenPosition() {
    const stats = this.db.getCapitalStats();
    
    // 日亏损超过5%停止交易
    const dailyLoss = stats.todayPnL;
    const maxDailyLoss = this.initialCapital * 0.05;
    if (dailyLoss < -maxDailyLoss) {
      logger.warn(`🚫 日亏损超限: ${dailyLoss.toFixed(2)}U > ${maxDailyLoss}U`);
      return { allowed: false, reason: '日亏损超过5%，今日停止交易' };
    }

    // 当前持仓数不超过5个
    const openPositions = this.db.getOpenPositionCount();
    if (openPositions >= 5) {
      return { allowed: false, reason: '持仓数已达上限(5个)' };
    }

    return { allowed: true, reason: '' };
  }
}

module.exports = { MoneyManager };
