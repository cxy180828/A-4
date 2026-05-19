/**
 * 交易执行模块
 * 支持四种模式：signal / semi_auto / auto_real / auto_paper
 */
const logger = require('../utils/logger');
const dayjs = require('dayjs');

class TradeExecutor {
  constructor(exchange, moneyManager, notifier, db) {
    this.exchange = exchange;
    this.moneyManager = moneyManager;
    this.notifier = notifier;
    this.db = db;
    this.openPositions = new Map(); // symbol -> position info
  }

  /**
   * 执行交易信号
   */
  async execute(signal) {
    const mode = process.env.TRADE_MODE;

    // 风控检查
    const canOpen = this.moneyManager.canOpenPosition();
    if (!canOpen.allowed) {
      logger.warn(`🚫 风控拦截: ${canOpen.reason}`);
      await this.notifier.send({
        title: '🚫 风控拦截',
        content: [`信号: ${signal.side} ${signal.symbol}`, `拦截原因: ${canOpen.reason}`],
        type: 'warning'
      });
      return;
    }

    // 计算仓位
    const positionCalc = this.moneyManager.calculatePositionSize();
    const stopLoss = this.moneyManager.calculateStopLoss(signal.price, signal.side);
    const takeProfit = this.moneyManager.calculateTakeProfit(signal.price, signal.side);

    const positionInfo = {
      ...positionCalc,
      stopLoss,
      takeProfit
    };

    switch (mode) {
      case 'signal':
        // 只推送信号，不做任何交易
        await this.notifier.sendSignal(signal, positionInfo);
        this.db.recordSignal(signal, positionInfo);
        break;

      case 'semi_auto':
        // 推送信号+详细操作建议，等用户确认
        await this.notifier.sendSignal(signal, positionInfo);
        this.db.recordSignal(signal, positionInfo);
        // 记录待确认订单
        this.db.addPendingOrder({
          symbol: signal.symbol,
          side: signal.side,
          price: signal.price,
          size: positionInfo.size,
          stopLoss,
          takeProfit,
          expiresAt: Date.now() + 5 * 60 * 1000 // 5分钟内有效
        });
        break;

      case 'auto_real':
      case 'auto_paper':
        // 自动执行交易
        await this.executeAutoTrade(signal, positionInfo);
        break;

      default:
        logger.error(`未知交易模式: ${mode}`);
    }
  }

  /**
   * 自动执行交易
   */
  async executeAutoTrade(signal, positionInfo) {
    try {
      // 计算下单数量
      const amount = positionInfo.size / signal.price;

      // 下单
      const order = await this.exchange.createOrder(
        signal.symbol,
        signal.side,
        amount
      );

      // 设置止损止盈
      await this.exchange.setStopLossTakeProfit(
        signal.symbol,
        signal.side,
        amount,
        positionInfo.stopLoss,
        positionInfo.takeProfit
      );

      // 记录持仓
      const position = {
        symbol: signal.symbol,
        side: signal.side,
        entryPrice: signal.price,
        amount,
        cost: positionInfo.size,
        stopLoss: positionInfo.stopLoss,
        takeProfit: positionInfo.takeProfit,
        openTime: Date.now(),
        maxHoldTime: Date.now() + parseInt(process.env.MAX_HOLD_MINUTES) * 60 * 1000,
        orderId: order.id
      };

      this.openPositions.set(signal.symbol, position);
      this.db.recordTrade(position, 'open');

      // 推送成交通知
      await this.notifier.sendTradeExecution({
        ...position,
        price: signal.price
      });

      logger.info(`✅ 自动开仓: ${signal.side} ${signal.symbol} @ ${signal.price}`);
    } catch (err) {
      logger.error(`自动开仓失败: ${err.message}`);
      await this.notifier.send({
        title: '❌ 开仓失败',
        content: [
          `交易对: ${signal.symbol}`,
          `方向: ${signal.side}`,
          `错误: ${err.message}`
        ],
        type: 'warning'
      });
    }
  }

  /**
   * 检查持仓超时 - 2小时强制平仓
   */
  async checkPositionTimeout() {
    const now = Date.now();

    for (const [symbol, position] of this.openPositions.entries()) {
      if (now >= position.maxHoldTime) {
        logger.info(`⏰ ${symbol} 持仓超时，强制平仓`);
        await this.forceClose(symbol, position, '持仓超时(2小时)');
      }
    }
  }

  /**
   * 强制平仓
   */
  async forceClose(symbol, position, reason) {
    try {
      await this.exchange.closePosition(symbol, position.side, position.amount);
      
      // 获取当前价格计算盈亏
      const currentPrice = await this.exchange.getPrice(symbol);
      const pnl = position.side === 'buy'
        ? (currentPrice - position.entryPrice) * position.amount
        : (position.entryPrice - currentPrice) * position.amount;
      const pnlPct = (pnl / position.cost) * 100;

      // 更新资金管理
      this.moneyManager.recordTradeResult(pnl);
      this.openPositions.delete(symbol);

      // 记录到数据库
      this.db.recordTrade({
        ...position,
        closePrice: currentPrice,
        pnl,
        pnlPct,
        closeReason: reason,
        closeTime: Date.now()
      }, 'close');

      // 推送平仓通知
      await this.notifier.sendCloseNotification({
        symbol,
        closeReason: reason,
        pnl,
        pnlPct,
        holdMinutes: Math.round((Date.now() - position.openTime) / 60000),
        todayPnL: this.db.getTodayPnL(),
        winRate: this.db.getWinRate()
      });

      logger.info(`✅ 已平仓 ${symbol}: ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT`);
    } catch (err) {
      logger.error(`平仓失败 ${symbol}: ${err.message}`);
    }
  }

  /**
   * 手动确认下单（半自动模式）
   */
  async confirmPendingOrder(orderId) {
    const pending = this.db.getPendingOrder(orderId);
    if (!pending) {
      throw new Error('待确认订单不存在或已过期');
    }

    if (Date.now() > pending.expiresAt) {
      throw new Error('订单已过期，请等待新信号');
    }

    // 执行下单
    const signal = {
      symbol: pending.symbol,
      side: pending.side,
      price: await this.exchange.getPrice(pending.symbol) // 用最新价格
    };

    const positionInfo = {
      size: pending.size,
      stopLoss: pending.stopLoss,
      takeProfit: pending.takeProfit,
      reason: '手动确认下单'
    };

    await this.executeAutoTrade(signal, positionInfo);
    this.db.removePendingOrder(orderId);
  }

  /**
   * 手动平仓
   */
  async manualClose(symbol) {
    const position = this.openPositions.get(symbol);
    if (!position) {
      throw new Error(`没有 ${symbol} 的持仓`);
    }
    await this.forceClose(symbol, position, '手动平仓');
  }

  /**
   * 获取当前持仓列表
   */
  getOpenPositions() {
    const positions = [];
    for (const [symbol, pos] of this.openPositions.entries()) {
      positions.push({
        symbol,
        side: pos.side,
        entryPrice: pos.entryPrice,
        amount: pos.amount,
        cost: pos.cost,
        openTime: pos.openTime,
        remainingMinutes: Math.max(0, Math.round((pos.maxHoldTime - Date.now()) / 60000))
      });
    }
    return positions;
  }
}

module.exports = { TradeExecutor };
