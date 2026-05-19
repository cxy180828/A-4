/**
 * 交易所管理模块
 * 统一封装 Binance 和 OKX 的API调用
 */
const ccxt = require('ccxt');
const logger = require('../utils/logger');

class ExchangeManager {
  constructor() {
    this.exchange = null;
    this.exchangeName = process.env.ACTIVE_EXCHANGE || 'binance';
  }

  async init() {
    if (this.exchangeName === 'binance') {
      this.exchange = new ccxt.binance({
        apiKey: process.env.BINANCE_API_KEY,
        secret: process.env.BINANCE_API_SECRET,
        options: {
          defaultType: 'future', // 合约交易
          adjustForTimeDifference: true
        }
      });
    } else if (this.exchangeName === 'okx') {
      this.exchange = new ccxt.okx({
        apiKey: process.env.OKX_API_KEY,
        secret: process.env.OKX_API_SECRET,
        password: process.env.OKX_PASSPHRASE,
        options: {
          defaultType: 'swap' // 永续合约
        }
      });
    } else {
      throw new Error(`不支持的交易所: ${this.exchangeName}`);
    }

    // 模拟仓模式使用sandbox
    if (process.env.TRADE_MODE === 'auto_paper') {
      this.exchange.setSandboxMode(true);
      logger.info('📋 已切换到模拟仓(Sandbox)模式');
    }

    // 测试连接
    await this.exchange.loadMarkets();
    logger.info(`✅ 交易所 ${this.exchangeName} 连接成功`);
  }

  /**
   * 获取K线数据
   * @param {string} symbol - 交易对 如 BTC/USDT
   * @param {string} timeframe - 时间周期 1h, 4h 等
   * @param {number} limit - 获取数量
   */
  async getKlines(symbol, timeframe, limit = 50) {
    try {
      const ohlcv = await this.exchange.fetchOHLCV(symbol, timeframe, undefined, limit);
      return ohlcv.map(candle => ({
        timestamp: candle[0],
        open: candle[1],
        high: candle[2],
        low: candle[3],
        close: candle[4],
        volume: candle[5]
      }));
    } catch (err) {
      logger.error(`获取K线失败 ${symbol} ${timeframe}: ${err.message}`);
      throw err;
    }
  }

  /**
   * 下单
   */
  async createOrder(symbol, side, amount, price = null, params = {}) {
    try {
      const type = price ? 'limit' : 'market';
      const order = await this.exchange.createOrder(symbol, type, side, amount, price, params);
      logger.info(`📝 下单成功: ${side} ${symbol} 数量:${amount} 类型:${type}`);
      return order;
    } catch (err) {
      logger.error(`下单失败: ${err.message}`);
      throw err;
    }
  }

  /**
   * 设置止损止盈
   */
  async setStopLossTakeProfit(symbol, side, amount, stopLoss, takeProfit) {
    const slSide = side === 'buy' ? 'sell' : 'buy';
    
    try {
      // 止损单
      const slOrder = await this.exchange.createOrder(symbol, 'stop_market', slSide, amount, null, {
        stopPrice: stopLoss,
        reduceOnly: true
      });

      // 止盈单
      const tpOrder = await this.exchange.createOrder(symbol, 'take_profit_market', slSide, amount, null, {
        stopPrice: takeProfit,
        reduceOnly: true
      });

      logger.info(`🛡️ 止损止盈设置完成: SL=${stopLoss}, TP=${takeProfit}`);
      return { slOrder, tpOrder };
    } catch (err) {
      logger.error(`设置止损止盈失败: ${err.message}`);
      throw err;
    }
  }

  /**
   * 平仓
   */
  async closePosition(symbol, side, amount) {
    const closeSide = side === 'buy' ? 'sell' : 'buy';
    return await this.createOrder(symbol, closeSide, amount, null, { reduceOnly: true });
  }

  /**
   * 获取账户余额
   */
  async getBalance() {
    try {
      const balance = await this.exchange.fetchBalance();
      return {
        total: balance.total.USDT || 0,
        free: balance.free.USDT || 0,
        used: balance.used.USDT || 0
      };
    } catch (err) {
      logger.error(`获取余额失败: ${err.message}`);
      throw err;
    }
  }

  /**
   * 获取当前持仓
   */
  async getPositions() {
    try {
      const positions = await this.exchange.fetchPositions();
      return positions.filter(p => parseFloat(p.contracts) > 0);
    } catch (err) {
      logger.error(`获取持仓失败: ${err.message}`);
      return [];
    }
  }

  /**
   * 获取当前价格
   */
  async getPrice(symbol) {
    const ticker = await this.exchange.fetchTicker(symbol);
    return ticker.last;
  }

  /**
   * 切换交易所
   */
  async switchExchange(exchangeName) {
    this.exchangeName = exchangeName;
    process.env.ACTIVE_EXCHANGE = exchangeName;
    await this.init();
    logger.info(`🔄 已切换到交易所: ${exchangeName}`);
  }
}

module.exports = { ExchangeManager };
