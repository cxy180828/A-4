/**
 * 时间禁忌守卫
 * 管理交易时间限制和最佳交易时段
 */
const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
const logger = require('../utils/logger');

dayjs.extend(utc);
dayjs.extend(timezone);

class TimeGuard {
  constructor(notifier) {
    this.notifier = notifier;
    this.timezone = 'Asia/Shanghai'; // 北京时间
  }

  /**
   * 检查当前是否在禁忌时段
   * @returns {boolean} true=禁止交易
   */
  isRestricted() {
    const now = dayjs().tz(this.timezone);
    
    // 规则1: 每月前3天不交易（非农数据波动）
    if (now.date() <= 3) {
      return true;
    }

    // 规则2: 每周五晚20:00-22:00不交易（机构洗盘）
    if (now.day() === 5) { // 周五
      const hour = now.hour();
      if (hour >= 20 && hour < 22) {
        return true;
      }
    }

    return false;
  }

  /**
   * 检查当前是否在最佳交易时段
   * 北京时间凌晨1:00-3:00
   */
  isOptimalTime() {
    const now = dayjs().tz(this.timezone);
    const hour = now.hour();
    return hour >= 1 && hour < 3;
  }

  /**
   * 获取当前时间状态
   */
  getTimeStatus() {
    const now = dayjs().tz(this.timezone);
    
    if (this.isRestricted()) {
      if (now.date() <= 3) {
        return { status: 'restricted', reason: '月初3天禁忌期（非农数据波动）' };
      }
      return { status: 'restricted', reason: '周五晚间禁忌时段（机构洗盘）' };
    }

    if (this.isOptimalTime()) {
      return { status: 'optimal', reason: '最佳交易时段（欧美盘交接）' };
    }

    return { status: 'normal', reason: '正常交易时段' };
  }

  /**
   * 每日检查 - 如果明天进入禁忌期，提前提醒
   */
  async checkDailyRestrictions() {
    const now = dayjs().tz(this.timezone);
    const tomorrow = now.add(1, 'day');

    // 月底最后一天提醒：明天开始禁忌期
    if (tomorrow.date() === 1) {
      await this.notifier.send({
        title: '⏰ 时间禁忌提醒',
        content: [
          '⚠️ 明天起进入月初3天禁忌期',
          '原因: 非农数据发布，波动剧烈',
          '建议: 这3天不要开新仓',
          `恢复交易时间: ${tomorrow.add(3, 'day').format('MM月DD日')}`
        ],
        type: 'warning'
      });
    }

    // 每天凌晨0:50提醒最佳时段即将到来
    // (这个由cron在0:50触发)
  }

  /**
   * 周五禁忌提醒
   */
  async remindFridayRestriction() {
    await this.notifier.send({
      title: '⏰ 周五禁忌提醒',
      content: [
        '⚠️ 今晚 20:00-22:00 进入禁忌时段',
        '原因: 机构周末前洗盘',
        '建议: 20:00前平掉短线仓位',
        '系统将在此时段暂停开仓'
      ],
      type: 'warning'
    });
  }

  /**
   * 最佳时段提醒
   */
  async remindOptimalTime() {
    await this.notifier.send({
      title: '🟢 最佳交易时段',
      content: [
        '✅ 当前进入最佳交易窗口',
        '时间: 凌晨 1:00 - 3:00',
        '原因: 欧美盘力量交接，趋势最干净',
        '系统已进入高灵敏度扫描模式'
      ],
      type: 'info'
    });
  }
}

module.exports = { TimeGuard };
