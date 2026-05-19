/**
 * 币种管理模块
 * 支持动态添加/删除监控币种
 */
const logger = require('../utils/logger');

class SymbolManager {
  constructor(db) {
    this.db = db;
    // 初始化：从环境变量加载默认币种
    this.initFromEnv();
  }

  initFromEnv() {
    const envSymbols = (process.env.WATCH_SYMBOLS || 'BTC/USDT,ETH/USDT').split(',').map(s => s.trim());
    const existing = this.db.getSymbols();

    if (existing.length === 0) {
      envSymbols.forEach(symbol => this.db.addSymbol(symbol));
      logger.info(`📋 从配置加载 ${envSymbols.length} 个币种`);
    }
  }

  /**
   * 获取所有激活的监控币种
   */
  getActiveSymbols() {
    return this.db.getSymbols().filter(s => s.active).map(s => s.symbol);
  }

  /**
   * 获取所有币种（含未激活）
   */
  getAllSymbols() {
    return this.db.getSymbols();
  }

  /**
   * 添加监控币种
   */
  addSymbol(symbol) {
    // 格式化：统一大写，加/USDT后缀
    let formatted = symbol.toUpperCase().trim();
    if (!formatted.includes('/')) {
      formatted = `${formatted}/USDT`;
    }

    const existing = this.db.getSymbols().map(s => s.symbol);
    if (existing.includes(formatted)) {
      throw new Error(`${formatted} 已在监控列表中`);
    }

    this.db.addSymbol(formatted);
    logger.info(`➕ 添加监控币种: ${formatted}`);
    return formatted;
  }

  /**
   * 移除监控币种
   */
  removeSymbol(symbol) {
    const formatted = symbol.toUpperCase().trim();
    this.db.removeSymbol(formatted);
    logger.info(`➖ 移除监控币种: ${formatted}`);
  }

  /**
   * 切换币种激活状态
   */
  toggleSymbol(symbol, active) {
    this.db.toggleSymbol(symbol, active);
    logger.info(`${active ? '✅' : '⏸️'} ${symbol} ${active ? '已激活' : '已暂停'}`);
  }
}

module.exports = { SymbolManager };
