/**
 * 数据库模块 - 使用 SQLite 存储交易记录和状态
 */
const Database3 = require('better-sqlite3');
const path = require('path');
const logger = require('../utils/logger');
const dayjs = require('dayjs');

class Database {
  constructor() {
    this.dbPath = path.join(__dirname, '../../data/trading.db');
    this.db = null;
  }

  init() {
    // 确保目录存在
    const fs = require('fs');
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database3(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.createTables();
    logger.info('📦 数据库初始化完成');
  }

  createTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        entry_price REAL,
        close_price REAL,
        amount REAL,
        cost REAL,
        pnl REAL DEFAULT 0,
        pnl_pct REAL DEFAULT 0,
        stop_loss REAL,
        take_profit REAL,
        status TEXT DEFAULT 'open',
        close_reason TEXT,
        open_time INTEGER,
        close_time INTEGER,
        order_id TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        price REAL,
        confidence INTEGER,
        reason TEXT,
        executed INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS symbols (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT UNIQUE NOT NULL,
        active INTEGER DEFAULT 1,
        added_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS capital (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        initial_capital REAL,
        current_capital REAL,
        total_profit REAL DEFAULT 0,
        consecutive_wins INTEGER DEFAULT 0,
        last_trade_profit REAL DEFAULT 0,
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS pending_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        price REAL,
        size REAL,
        stop_loss REAL,
        take_profit REAL,
        expires_at INTEGER,
        created_at TEXT DEFAULT (datetime('now'))
      );
    `);

    // 初始化资金记录
    const capitalRow = this.db.prepare('SELECT COUNT(*) as cnt FROM capital').get();
    if (capitalRow.cnt === 0) {
      const initialCapital = parseFloat(process.env.INITIAL_CAPITAL) || 2000;
      this.db.prepare(`
        INSERT INTO capital (initial_capital, current_capital, total_profit)
        VALUES (?, ?, 0)
      `).run(initialCapital, initialCapital);
    }
  }

  // ========== 资金统计 ==========
  getCapitalStats() {
    const row = this.db.prepare('SELECT * FROM capital ORDER BY id DESC LIMIT 1').get();
    return {
      initialCapital: row?.initial_capital || 2000,
      currentCapital: row?.current_capital || 2000,
      totalProfit: row?.total_profit || 0,
      consecutiveWins: row?.consecutive_wins || 0,
      lastTradeProfit: row?.last_trade_profit || 0,
      availableForTrading: (row?.current_capital || 2000) - this.getOpenPositionCost()
    };
  }

  updateCapitalStats(profit, isWin) {
    const current = this.getCapitalStats();
    const newCapital = current.currentCapital + profit;
    const newProfit = current.totalProfit + profit;
    const newWins = isWin ? current.consecutiveWins + 1 : 0;

    this.db.prepare(`
      UPDATE capital SET 
        current_capital = ?,
        total_profit = ?,
        consecutive_wins = ?,
        last_trade_profit = ?,
        updated_at = datetime('now')
      WHERE id = (SELECT MAX(id) FROM capital)
    `).run(newCapital, newProfit, newWins, profit);
  }

  // ========== 交易记录 ==========
  recordTrade(trade, action) {
    if (action === 'open') {
      this.db.prepare(`
        INSERT INTO trades (symbol, side, entry_price, amount, cost, stop_loss, take_profit, status, open_time, order_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
      `).run(trade.symbol, trade.side, trade.entryPrice, trade.amount, trade.cost, trade.stopLoss, trade.takeProfit, trade.openTime, trade.orderId);
    } else {
      this.db.prepare(`
        UPDATE trades SET 
          close_price = ?, pnl = ?, pnl_pct = ?, status = 'closed',
          close_reason = ?, close_time = ?
        WHERE symbol = ? AND status = 'open'
      `).run(trade.closePrice, trade.pnl, trade.pnlPct, trade.closeReason, trade.closeTime, trade.symbol);
    }
  }

  recordSignal(signal, positionInfo) {
    this.db.prepare(`
      INSERT INTO signals (symbol, side, price, confidence, reason)
      VALUES (?, ?, ?, ?, ?)
    `).run(signal.symbol, signal.side, signal.price, signal.confidence, signal.reason);
  }

  // ========== 统计 ==========
  getTodayPnL() {
    const today = dayjs().format('YYYY-MM-DD');
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(pnl), 0) as total 
      FROM trades 
      WHERE status = 'closed' AND date(created_at) = ?
    `).get(today);
    return row?.total || 0;
  }

  getTotalTrades() {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM trades WHERE status = "closed"').get();
    return row?.cnt || 0;
  }

  getWinRate() {
    const total = this.getTotalTrades();
    if (total === 0) return 0;
    const wins = this.db.prepare('SELECT COUNT(*) as cnt FROM trades WHERE status = "closed" AND pnl > 0').get();
    return ((wins?.cnt || 0) / total) * 100;
  }

  getOpenPositionCount() {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM trades WHERE status = "open"').get();
    return row?.cnt || 0;
  }

  getOpenPositionCost() {
    const row = this.db.prepare('SELECT COALESCE(SUM(cost), 0) as total FROM trades WHERE status = "open"').get();
    return row?.total || 0;
  }

  // ========== 币种管理 ==========
  getSymbols() {
    return this.db.prepare('SELECT * FROM symbols ORDER BY added_at').all();
  }

  addSymbol(symbol) {
    this.db.prepare('INSERT OR IGNORE INTO symbols (symbol) VALUES (?)').run(symbol);
  }

  removeSymbol(symbol) {
    this.db.prepare('DELETE FROM symbols WHERE symbol = ?').run(symbol);
  }

  toggleSymbol(symbol, active) {
    this.db.prepare('UPDATE symbols SET active = ? WHERE symbol = ?').run(active ? 1 : 0, symbol);
  }

  // ========== 待确认订单 ==========
  addPendingOrder(order) {
    this.db.prepare(`
      INSERT INTO pending_orders (symbol, side, price, size, stop_loss, take_profit, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(order.symbol, order.side, order.price, order.size, order.stopLoss, order.takeProfit, order.expiresAt);
  }

  getPendingOrder(id) {
    return this.db.prepare('SELECT * FROM pending_orders WHERE id = ? AND expires_at > ?').get(id, Date.now());
  }

  removePendingOrder(id) {
    this.db.prepare('DELETE FROM pending_orders WHERE id = ?').run(id);
  }

  // ========== 历史查询 ==========
  getRecentTrades(limit = 20) {
    return this.db.prepare('SELECT * FROM trades ORDER BY id DESC LIMIT ?').all(limit);
  }

  getRecentSignals(limit = 20) {
    return this.db.prepare('SELECT * FROM signals ORDER BY id DESC LIMIT ?').all(limit);
  }
}

module.exports = { Database };
