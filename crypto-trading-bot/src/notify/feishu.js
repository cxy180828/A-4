/**
 * 飞书推送模块
 * 支持：买卖信号推送、时间禁忌提醒、系统状态通知
 */
const axios = require('axios');
const crypto = require('crypto');
const dayjs = require('dayjs');
const logger = require('../utils/logger');

class FeishuNotifier {
  constructor() {
    this.webhookUrl = process.env.FEISHU_WEBHOOK_URL;
    this.secret = process.env.FEISHU_SECRET;
  }

  /**
   * 生成签名
   */
  generateSign(timestamp) {
    if (!this.secret) return null;
    const stringToSign = `${timestamp}\n${this.secret}`;
    const hmac = crypto.createHmac('sha256', stringToSign);
    hmac.update('');
    return hmac.digest('base64');
  }

  /**
   * 发送消息
   * @param {Object} options
   * @param {string} options.title - 消息标题
   * @param {Array<string>} options.content - 消息内容行
   * @param {string} options.type - 消息类型 info/warning/signal/trade
   */
  async send({ title, content, type = 'info' }) {
    if (!this.webhookUrl) {
      logger.warn('飞书Webhook未配置，跳过推送');
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const sign = this.generateSign(timestamp);

    const emoji = this.getTypeEmoji(type);
    const color = this.getTypeColor(type);

    const payload = {
      timestamp,
      sign,
      msg_type: 'interactive',
      card: {
        config: { wide_screen_mode: true },
        header: {
          title: { tag: 'plain_text', content: `${emoji} ${title}` },
          template: color
        },
        elements: [
          {
            tag: 'div',
            text: {
              tag: 'lark_md',
              content: content.join('\n')
            }
          },
          {
            tag: 'note',
            elements: [
              {
                tag: 'plain_text',
                content: `⏰ ${dayjs().format('YYYY-MM-DD HH:mm:ss')}`
              }
            ]
          }
        ]
      }
    };

    try {
      await axios.post(this.webhookUrl, payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 5000
      });
      logger.info(`📨 飞书推送成功: ${title}`);
    } catch (err) {
      logger.error(`飞书推送失败: ${err.message}`);
    }
  }

  /**
   * 发送交易信号通知
   */
  async sendSignal(signal, positionInfo) {
    const sideText = signal.side === 'buy' ? '🟢 买入' : '🔴 卖出';
    
    await this.send({
      title: `${sideText} ${signal.symbol}`,
      content: [
        `**交易对**: ${signal.symbol}`,
        `**方向**: ${signal.side === 'buy' ? '做多 📈' : '做空 📉'}`,
        `**当前价格**: ${signal.price}`,
        `**信号原因**: ${signal.reason}`,
        `**置信度**: ${signal.confidence}%`,
        '---',
        `**建议仓位**: ${positionInfo.size.toFixed(2)} USDT`,
        `**止损价**: ${positionInfo.stopLoss.toFixed(4)} (-${process.env.STOP_LOSS_PCT}%)`,
        `**止盈价**: ${positionInfo.takeProfit.toFixed(4)} (+${process.env.TAKE_PROFIT_PCT}%)`,
        `**最大持仓**: ${process.env.MAX_HOLD_MINUTES} 分钟`,
        '---',
        `📊 仓位逻辑: ${positionInfo.reason}`
      ],
      type: 'signal'
    });
  }

  /**
   * 发送成交通知
   */
  async sendTradeExecution(trade) {
    const sideText = trade.side === 'buy' ? '🟢 买入' : '🔴 卖出';

    await this.send({
      title: `✅ 已${trade.side === 'buy' ? '开多' : '开空'} ${trade.symbol}`,
      content: [
        `**交易对**: ${trade.symbol}`,
        `**方向**: ${sideText}`,
        `**成交价**: ${trade.price}`,
        `**数量**: ${trade.amount}`,
        `**仓位金额**: ${trade.cost.toFixed(2)} USDT`,
        `**止损**: ${trade.stopLoss}`,
        `**止盈**: ${trade.takeProfit}`,
        `**自动平仓时间**: ${dayjs().add(parseInt(process.env.MAX_HOLD_MINUTES), 'minute').format('HH:mm')}`
      ],
      type: 'trade'
    });
  }

  /**
   * 发送平仓通知
   */
  async sendCloseNotification(trade) {
    const pnlEmoji = trade.pnl >= 0 ? '💰' : '💸';
    
    await this.send({
      title: `${pnlEmoji} 平仓 ${trade.symbol}`,
      content: [
        `**交易对**: ${trade.symbol}`,
        `**平仓原因**: ${trade.closeReason}`,
        `**盈亏**: ${trade.pnl >= 0 ? '+' : ''}${trade.pnl.toFixed(2)} USDT`,
        `**盈亏率**: ${trade.pnlPct >= 0 ? '+' : ''}${trade.pnlPct.toFixed(2)}%`,
        `**持仓时间**: ${trade.holdMinutes} 分钟`,
        '---',
        `**当日累计**: ${trade.todayPnL >= 0 ? '+' : ''}${trade.todayPnL.toFixed(2)} USDT`,
        `**总胜率**: ${trade.winRate.toFixed(1)}%`
      ],
      type: trade.pnl >= 0 ? 'info' : 'warning'
    });
  }

  getTypeEmoji(type) {
    const map = { info: 'ℹ️', warning: '⚠️', signal: '📡', trade: '💹' };
    return map[type] || 'ℹ️';
  }

  getTypeColor(type) {
    const map = { info: 'blue', warning: 'orange', signal: 'purple', trade: 'green' };
    return map[type] || 'blue';
  }
}

module.exports = { FeishuNotifier };
