/**
 * 本地回测模块
 * 使用历史K线数据回测策略表现
 */
require('dotenv').config();
const ccxt = require('ccxt');
const { EMA, MACD } = require('technicalindicators');
const dayjs = require('dayjs');

class Backtester {
  constructor(config = {}) {
    this.initialCapital = config.capital || 2000;
    this.positionSize = config.positionSize || 100;
    this.stopLossPct = config.stopLoss || 1;
    this.takeProfitPct = config.takeProfit || 3;
    this.maxHoldBars = config.maxHoldBars || 120; // 1h K线数
    this.results = [];
  }

  async fetchHistory(symbol, timeframe = '1h', days = 90) {
    console.log(`📥 获取 ${symbol} ${days}天 ${timeframe} K线数据...`);
    const exchange = new ccxt.binance({ options: { defaultType: 'future' } });
    
    const since = dayjs().subtract(days, 'day').valueOf();
    let allKlines = [];
    let fetchSince = since;

    while (true) {
      const klines = await exchange.fetchOHLCV(symbol, timeframe, fetchSince, 1000);
      if (klines.length === 0) break;
      allKlines = allKlines.concat(klines);
      fetchSince = klines[klines.length - 1][0] + 1;
      if (klines.length < 1000) break;
      await new Promise(r => setTimeout(r, 200)); // 避免限频
    }

    console.log(`✅ 获取到 ${allKlines.length} 根K线`);
    return allKlines.map(k => ({
      timestamp: k[0],
      open: k[1],
      high: k[2],
      low: k[3],
      close: k[4],
      volume: k[5]
    }));
  }

  run(klines) {
    const closes = klines.map(k => k.close);
    const highs = klines.map(k => k.high);
    const lows = klines.map(k => k.low);

    // 计算指标
    const ema7 = EMA.calculate({ period: 7, values: closes });
    const ema21 = EMA.calculate({ period: 21, values: closes });
    const macdResult = MACD.calculate({
      fastPeriod: 12, slowPeriod: 26, signalPeriod: 9,
      SimpleMAOscillator: false, SimpleMASignal: false,
      values: closes
    });

    // 对齐数据
    const offset = closes.length - ema21.length;
    const ema7Aligned = ema7.slice(ema7.length - ema21.length);
    const macdOffset = closes.length - macdResult.length;

    let capital = this.initialCapital;
    let trades = [];
    let position = null;
    let consecutiveWins = 0;

    for (let i = 1; i < ema21.length; i++) {
      const dataIdx = i + offset;
      const macdIdx = dataIdx - macdOffset;
      const kline = klines[dataIdx];
      const date = dayjs(kline.timestamp);

      // 时间过滤
      if (date.date() <= 3) continue; // 月初3天
      if (date.day() === 5 && date.hour() >= 20 && date.hour() < 22) continue; // 周五

      // 检查持仓超时
      if (position && (dataIdx - position.entryIdx) >= this.maxHoldBars) {
        const pnl = this.closePosition(position, kline.close, '超时平仓');
        trades.push({ ...position, closePrice: kline.close, pnl, reason: '超时' });
        capital += pnl;
        if (pnl > 0) consecutiveWins++;
        else consecutiveWins = 0;
        position = null;
      }

      // 检查止损止盈
      if (position) {
        if (position.side === 'buy') {
          if (kline.low <= position.stopLoss) {
            const pnl = (position.stopLoss - position.entryPrice) * position.amount;
            trades.push({ ...position, closePrice: position.stopLoss, pnl, reason: '止损' });
            capital += pnl;
            consecutiveWins = 0;
            position = null;
            continue;
          }
          if (kline.high >= position.takeProfit) {
            const pnl = (position.takeProfit - position.entryPrice) * position.amount;
            trades.push({ ...position, closePrice: position.takeProfit, pnl, reason: '止盈' });
            capital += pnl;
            consecutiveWins++;
            position = null;
            continue;
          }
        } else {
          if (kline.high >= position.stopLoss) {
            const pnl = (position.entryPrice - position.stopLoss) * position.amount;
            trades.push({ ...position, closePrice: position.stopLoss, pnl, reason: '止损' });
            capital += pnl;
            consecutiveWins = 0;
            position = null;
            continue;
          }
          if (kline.low <= position.takeProfit) {
            const pnl = (position.entryPrice - position.takeProfit) * position.amount;
            trades.push({ ...position, closePrice: position.takeProfit, pnl, reason: '止盈' });
            capital += pnl;
            consecutiveWins++;
            position = null;
            continue;
          }
        }
      }

      if (position) continue; // 已有持仓不开新仓

      // EMA金叉检测
      const prevFast = ema7Aligned[i - 1];
      const prevSlow = ema21[i - 1];
      const currFast = ema7Aligned[i];
      const currSlow = ema21[i];

      let signal = null;
      if (currFast > currSlow && prevFast <= prevSlow) signal = 'buy';
      if (currFast < currSlow && prevFast >= prevSlow) signal = 'sell';

      if (!signal) continue;

      // MACD验证
      if (macdIdx >= 2 && macdIdx < macdResult.length) {
        const macd = macdResult[macdIdx];
        const prevMacd = macdResult[macdIdx - 1];
        if (!macd || !prevMacd || macd.MACD === undefined) continue;

        if (signal === 'buy') {
          const confirm = macd.MACD < 0 && macd.MACD > macd.signal && prevMacd.MACD <= prevMacd.signal;
          if (!confirm) {
            // 允许近3根有过确认
            let recentConfirm = false;
            for (let j = 0; j < 3 && macdIdx - j >= 1; j++) {
              const m = macdResult[macdIdx - j];
              const pm = macdResult[macdIdx - j - 1];
              if (m && pm && m.MACD < 0 && m.MACD > m.signal && pm.MACD <= pm.signal) {
                recentConfirm = true;
                break;
              }
            }
            if (!recentConfirm) continue;
          }
        } else {
          const confirm = macd.MACD > 0 && macd.MACD < macd.signal && prevMacd.MACD >= prevMacd.signal;
          if (!confirm) {
            let recentConfirm = false;
            for (let j = 0; j < 3 && macdIdx - j >= 1; j++) {
              const m = macdResult[macdIdx - j];
              const pm = macdResult[macdIdx - j - 1];
              if (m && pm && m.MACD > 0 && m.MACD < m.signal && pm.MACD >= pm.signal) {
                recentConfirm = true;
                break;
              }
            }
            if (!recentConfirm) continue;
          }
        }
      }

      // 计算仓位
      let size = this.positionSize;
      if (consecutiveWins === 1) {
        const lastProfit = trades.length > 0 ? trades[trades.length - 1].pnl : 0;
        size = this.positionSize + lastProfit * 0.5;
      } else if (consecutiveWins >= 2) {
        size = capital * 0.02;
      }
      size = Math.min(size, capital * 0.1);
      size = Math.max(10, size);

      const entryPrice = kline.close;
      const amount = size / entryPrice;
      const stopLoss = signal === 'buy'
        ? entryPrice * (1 - this.stopLossPct / 100)
        : entryPrice * (1 + this.stopLossPct / 100);
      const takeProfit = signal === 'buy'
        ? entryPrice * (1 + this.takeProfitPct / 100)
        : entryPrice * (1 - this.takeProfitPct / 100);

      position = {
        side: signal,
        entryPrice,
        amount,
        size,
        stopLoss,
        takeProfit,
        entryIdx: dataIdx,
        entryTime: kline.timestamp
      };
    }

    // 如果最后还有持仓，强制平仓
    if (position) {
      const lastClose = closes[closes.length - 1];
      const pnl = position.side === 'buy'
        ? (lastClose - position.entryPrice) * position.amount
        : (position.entryPrice - lastClose) * position.amount;
      trades.push({ ...position, closePrice: lastClose, pnl, reason: '结束' });
      capital += pnl;
    }

    return this.generateReport(trades, capital);
  }

  closePosition(position, closePrice, reason) {
    if (position.side === 'buy') {
      return (closePrice - position.entryPrice) * position.amount;
    } else {
      return (position.entryPrice - closePrice) * position.amount;
    }
  }

  generateReport(trades, finalCapital) {
    const totalTrades = trades.length;
    const wins = trades.filter(t => t.pnl > 0).length;
    const losses = trades.filter(t => t.pnl <= 0).length;
    const winRate = totalTrades > 0 ? (wins / totalTrades * 100) : 0;
    const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
    const avgWin = wins > 0 ? trades.filter(t => t.pnl > 0).reduce((s, t) => s + t.pnl, 0) / wins : 0;
    const avgLoss = losses > 0 ? Math.abs(trades.filter(t => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0) / losses) : 0;
    const profitFactor = avgLoss > 0 ? (avgWin * wins) / (avgLoss * losses) : Infinity;

    // 最大回撤
    let peak = this.initialCapital;
    let maxDrawdown = 0;
    let runningCapital = this.initialCapital;
    for (const trade of trades) {
      runningCapital += trade.pnl;
      if (runningCapital > peak) peak = runningCapital;
      const dd = (peak - runningCapital) / peak * 100;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }

    const report = {
      totalTrades,
      wins,
      losses,
      winRate: winRate.toFixed(1) + '%',
      totalPnl: totalPnl.toFixed(2) + ' USDT',
      finalCapital: finalCapital.toFixed(2) + ' USDT',
      returnPct: ((finalCapital - this.initialCapital) / this.initialCapital * 100).toFixed(2) + '%',
      avgWin: avgWin.toFixed(2) + ' USDT',
      avgLoss: avgLoss.toFixed(2) + ' USDT',
      profitFactor: profitFactor.toFixed(2),
      maxDrawdown: maxDrawdown.toFixed(2) + '%',
      stopLossCount: trades.filter(t => t.reason === '止损').length,
      takeProfitCount: trades.filter(t => t.reason === '止盈').length,
      timeoutCount: trades.filter(t => t.reason === '超时').length
    };

    return report;
  }
}

// 运行回测
async function main() {
  const symbol = process.argv[2] || 'BTC/USDT';
  const days = parseInt(process.argv[3]) || 90;

  console.log('');
  console.log('═══════════════════════════════════════════');
  console.log('  📊 滚仓策略回测系统');
  console.log('═══════════════════════════════════════════');
  console.log(`  币种: ${symbol}`);
  console.log(`  周期: ${days}天`);
  console.log(`  初始资金: 2000 USDT`);
  console.log('═══════════════════════════════════════════');
  console.log('');

  const bt = new Backtester();
  const klines = await bt.fetchHistory(symbol, '1h', days);
  const report = bt.run(klines);

  console.log('');
  console.log('═══════════════════════════════════════════');
  console.log('  📈 回测结果');
  console.log('═══════════════════════════════════════════');
  console.log(`  总交易次数:  ${report.totalTrades}`);
  console.log(`  盈利次数:    ${report.wins}`);
  console.log(`  亏损次数:    ${report.losses}`);
  console.log(`  胜率:        ${report.winRate}`);
  console.log(`  总盈亏:      ${report.totalPnl}`);
  console.log(`  最终资金:    ${report.finalCapital}`);
  console.log(`  收益率:      ${report.returnPct}`);
  console.log('───────────────────────────────────────────');
  console.log(`  平均盈利:    ${report.avgWin}`);
  console.log(`  平均亏损:    ${report.avgLoss}`);
  console.log(`  盈亏比:      ${report.profitFactor}`);
  console.log(`  最大回撤:    ${report.maxDrawdown}`);
  console.log('───────────────────────────────────────────');
  console.log(`  止盈次数:    ${report.takeProfitCount}`);
  console.log(`  止损次数:    ${report.stopLossCount}`);
  console.log(`  超时平仓:    ${report.timeoutCount}`);
  console.log('═══════════════════════════════════════════');
}

main().catch(console.error);

module.exports = { Backtester };
