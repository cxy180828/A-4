/**
 * 🚀 加密货币滚仓交易策略系统
 * 主入口文件 - 启动所有模块
 */
require('dotenv').config();
const cron = require('node-cron');
const logger = require('./utils/logger');
const { ExchangeManager } = require('./exchange/manager');
const { StrategyEngine } = require('./strategy/engine');
const { MoneyManager } = require('./money/manager');
const { FeishuNotifier } = require('./notify/feishu');
const { TradeExecutor } = require('./trade/executor');
const { SymbolManager } = require('./symbols/manager');
const { TimeGuard } = require('./strategy/timeGuard');
const { startWebPanel } = require('./web/server');
const { Database } = require('./db/database');

class TradingBot {
  constructor() {
    this.db = new Database();
    this.exchange = new ExchangeManager();
    this.notifier = new FeishuNotifier();
    this.moneyManager = new MoneyManager(this.db);
    this.symbolManager = new SymbolManager(this.db);
    this.timeGuard = new TimeGuard(this.notifier);
    this.strategy = new StrategyEngine();
    this.executor = new TradeExecutor(this.exchange, this.moneyManager, this.notifier, this.db);
    this.isRunning = false;
  }

  async start() {
    logger.info('🚀 交易策略系统启动中...');
    logger.info(`📊 交易模式: ${process.env.TRADE_MODE}`);
    logger.info(`💰 交易所: ${process.env.ACTIVE_EXCHANGE}`);

    // 初始化数据库
    this.db.init();

    // 初始化交易所连接
    await this.exchange.init();

    // 加载监控币种
    const symbols = this.symbolManager.getActiveSymbols();
    logger.info(`👀 监控币种: ${symbols.join(', ')}`);

    // 启动Web管理面板
    startWebPanel(this);

    // 启动策略扫描 - 每分钟执行一次
    cron.schedule('* * * * *', () => this.scan());

    // 时间禁忌提醒 - 每天检查
    cron.schedule('0 0 * * *', () => this.timeGuard.checkDailyRestrictions());

    // 每周五18点提醒晚上禁忌时段
    cron.schedule('0 18 * * 5', () => this.timeGuard.remindFridayRestriction());

    // 持仓超时检查 - 每分钟
    cron.schedule('* * * * *', () => this.executor.checkPositionTimeout());

    this.isRunning = true;
    logger.info('✅ 系统启动完毕，开始监控...');

    await this.notifier.send({
      title: '🚀 交易系统已启动',
      content: [
        `交易模式: ${process.env.TRADE_MODE}`,
        `交易所: ${process.env.ACTIVE_EXCHANGE}`,
        `监控币种: ${symbols.join(', ')}`,
        `初始资金: ${process.env.INITIAL_CAPITAL} USDT`
      ]
    });
  }

  async scan() {
    if (!this.isRunning) return;

    // 时间禁忌检查
    if (this.timeGuard.isRestricted()) {
      return;
    }

    const symbols = this.symbolManager.getActiveSymbols();

    for (const symbol of symbols) {
      try {
        // 获取K线数据
        const klines1h = await this.exchange.getKlines(symbol, '1h', 50);
        const klines4h = await this.exchange.getKlines(symbol, '4h', 50);

        // 策略分析
        const signal = this.strategy.analyze(symbol, klines1h, klines4h);

        if (signal) {
          logger.info(`📡 ${symbol} 发现${signal.side === 'buy' ? '买入' : '卖出'}信号`);

          // 根据交易模式执行
          await this.executor.execute(signal);
        }
      } catch (err) {
        logger.error(`扫描 ${symbol} 出错: ${err.message}`);
      }
    }
  }

  // 获取系统状态（供Web面板使用）
  getStatus() {
    return {
      isRunning: this.isRunning,
      mode: process.env.TRADE_MODE,
      exchange: process.env.ACTIVE_EXCHANGE,
      symbols: this.symbolManager.getActiveSymbols(),
      capital: this.moneyManager.getCurrentCapital(),
      positions: this.executor.getOpenPositions(),
      todayPnL: this.db.getTodayPnL(),
      totalTrades: this.db.getTotalTrades(),
      winRate: this.db.getWinRate()
    };
  }

  // 切换交易模式
  setMode(mode) {
    const validModes = ['signal', 'semi_auto', 'auto_real', 'auto_paper'];
    if (!validModes.includes(mode)) {
      throw new Error(`无效模式: ${mode}`);
    }
    process.env.TRADE_MODE = mode;
    logger.info(`🔄 交易模式切换为: ${mode}`);
    this.notifier.send({
      title: '🔄 模式切换',
      content: [`交易模式已切换为: ${mode}`]
    });
  }

  stop() {
    this.isRunning = false;
    logger.info('⏹️ 系统已停止');
  }
}

// 启动
const bot = new TradingBot();
bot.start().catch(err => {
  logger.error(`启动失败: ${err.message}`);
  process.exit(1);
});

module.exports = { TradingBot };
