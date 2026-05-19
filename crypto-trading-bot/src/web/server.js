/**
 * Web管理面板
 * 提供：状态监控、模式切换、币种管理、交易历史
 */
const express = require('express');
const cors = require('cors');
const logger = require('../utils/logger');

let botInstance = null;

function startWebPanel(bot) {
  botInstance = bot;
  const app = express();
  const port = process.env.WEB_PORT || 3456;

  app.use(cors());
  app.use(express.json());

  // 简单认证中间件
  app.use('/api', (req, res, next) => {
    const password = req.headers['x-admin-password'] || req.query.password;
    if (password !== process.env.WEB_PASSWORD && process.env.WEB_PASSWORD) {
      return res.status(401).json({ error: '认证失败' });
    }
    next();
  });

  // ========== 系统状态 ==========
  app.get('/api/status', (req, res) => {
    res.json(botInstance.getStatus());
  });

  // ========== 模式切换 ==========
  app.post('/api/mode', (req, res) => {
    try {
      const { mode } = req.body;
      botInstance.setMode(mode);
      res.json({ success: true, mode });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ========== 交易所切换 ==========
  app.post('/api/exchange', async (req, res) => {
    try {
      const { exchange } = req.body;
      await botInstance.exchange.switchExchange(exchange);
      res.json({ success: true, exchange });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ========== 币种管理 ==========
  app.get('/api/symbols', (req, res) => {
    res.json(botInstance.symbolManager.getAllSymbols());
  });

  app.post('/api/symbols', (req, res) => {
    try {
      const { symbol } = req.body;
      const formatted = botInstance.symbolManager.addSymbol(symbol);
      res.json({ success: true, symbol: formatted });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/symbols/:symbol', (req, res) => {
    try {
      botInstance.symbolManager.removeSymbol(decodeURIComponent(req.params.symbol));
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.patch('/api/symbols/:symbol', (req, res) => {
    try {
      const { active } = req.body;
      botInstance.symbolManager.toggleSymbol(decodeURIComponent(req.params.symbol), active);
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ========== 交易操作 ==========
  // 手动确认下单（半自动模式）
  app.post('/api/confirm-order/:id', async (req, res) => {
    try {
      await botInstance.executor.confirmPendingOrder(parseInt(req.params.id));
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 手动平仓
  app.post('/api/close/:symbol', async (req, res) => {
    try {
      await botInstance.executor.manualClose(decodeURIComponent(req.params.symbol));
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 启动/停止系统
  app.post('/api/toggle', (req, res) => {
    if (botInstance.isRunning) {
      botInstance.stop();
    } else {
      botInstance.isRunning = true;
    }
    res.json({ isRunning: botInstance.isRunning });
  });

  // ========== 历史数据 ==========
  app.get('/api/trades', (req, res) => {
    const limit = parseInt(req.query.limit) || 20;
    res.json(botInstance.db.getRecentTrades(limit));
  });

  app.get('/api/signals', (req, res) => {
    const limit = parseInt(req.query.limit) || 20;
    res.json(botInstance.db.getRecentSignals(limit));
  });

  // ========== 资金信息 ==========
  app.get('/api/capital', (req, res) => {
    res.json(botInstance.moneyManager.getCurrentCapital());
  });

  // ========== 时间状态 ==========
  app.get('/api/time-status', (req, res) => {
    res.json(botInstance.timeGuard.getTimeStatus());
  });

  // ========== 前端页面 ==========
  app.get('/', (req, res) => {
    res.send(getDashboardHTML());
  });

  app.listen(port, () => {
    logger.info(`🌐 Web管理面板已启动: http://localhost:${port}`);
  });
}

function getDashboardHTML() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>滚仓交易系统 - 控制台</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { background: #0f172a; color: #e2e8f0; }
    .card { background: #1e293b; border-radius: 12px; padding: 20px; }
  </style>
</head>
<body class="p-6">
  <div class="max-w-6xl mx-auto">
    <h1 class="text-3xl font-bold text-center mb-8 bg-clip-text text-transparent bg-gradient-to-r from-yellow-400 to-orange-500">
      🚀 滚仓交易策略系统
    </h1>
    
    <div id="app" class="space-y-6">
      <!-- 状态栏 -->
      <div class="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div class="card text-center">
          <p class="text-gray-400 text-sm">运行状态</p>
          <p id="status" class="text-xl font-bold text-green-400">--</p>
        </div>
        <div class="card text-center">
          <p class="text-gray-400 text-sm">交易模式</p>
          <p id="mode" class="text-xl font-bold text-blue-400">--</p>
        </div>
        <div class="card text-center">
          <p class="text-gray-400 text-sm">当前资金</p>
          <p id="capital" class="text-xl font-bold text-yellow-400">--</p>
        </div>
        <div class="card text-center">
          <p class="text-gray-400 text-sm">今日盈亏</p>
          <p id="todayPnl" class="text-xl font-bold">--</p>
        </div>
        <div class="card text-center">
          <p class="text-gray-400 text-sm">总胜率</p>
          <p id="winRate" class="text-xl font-bold text-purple-400">--</p>
        </div>
      </div>

      <!-- 控制区 -->
      <div class="card">
        <h2 class="text-lg font-bold mb-4">⚙️ 控制</h2>
        <div class="flex flex-wrap gap-3">
          <select id="modeSelect" class="bg-gray-700 rounded px-3 py-2 text-sm">
            <option value="signal">信号提醒</option>
            <option value="semi_auto">半自动</option>
            <option value="auto_paper">模拟仓</option>
            <option value="auto_real">全自动实仓</option>
          </select>
          <button onclick="switchMode()" class="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded text-sm">切换模式</button>
          <button onclick="toggleBot()" class="bg-red-600 hover:bg-red-700 px-4 py-2 rounded text-sm">启动/停止</button>
        </div>
      </div>

      <!-- 币种管理 -->
      <div class="card">
        <h2 class="text-lg font-bold mb-4">👀 监控币种</h2>
        <div class="flex gap-2 mb-4">
          <input id="newSymbol" type="text" placeholder="输入币种如 DOGE" class="bg-gray-700 rounded px-3 py-2 flex-1 text-sm">
          <button onclick="addSymbol()" class="bg-green-600 hover:bg-green-700 px-4 py-2 rounded text-sm">添加</button>
        </div>
        <div id="symbolList" class="flex flex-wrap gap-2"></div>
      </div>

      <!-- 持仓 -->
      <div class="card">
        <h2 class="text-lg font-bold mb-4">📊 当前持仓</h2>
        <div id="positions" class="text-gray-400">暂无持仓</div>
      </div>

      <!-- 最近信号 -->
      <div class="card">
        <h2 class="text-lg font-bold mb-4">📡 最近信号</h2>
        <div id="signals" class="text-gray-400">暂无信号</div>
      </div>
    </div>
  </div>

  <script>
    const API = '';
    const password = new URLSearchParams(window.location.search).get('p') || '';

    async function fetchApi(path, options = {}) {
      const res = await fetch(API + path, {
        ...options,
        headers: { 'Content-Type': 'application/json', 'x-admin-password': password, ...options.headers }
      });
      return res.json();
    }

    async function refresh() {
      try {
        const status = await fetchApi('/api/status');
        document.getElementById('status').textContent = status.isRunning ? '运行中' : '已停止';
        document.getElementById('status').className = 'text-xl font-bold ' + (status.isRunning ? 'text-green-400' : 'text-red-400');
        document.getElementById('mode').textContent = status.mode;
        document.getElementById('capital').textContent = status.capital?.current?.toFixed(2) + ' U';
        document.getElementById('todayPnl').textContent = (status.todayPnL >= 0 ? '+' : '') + (status.todayPnL || 0).toFixed(2) + ' U';
        document.getElementById('todayPnl').className = 'text-xl font-bold ' + (status.todayPnL >= 0 ? 'text-green-400' : 'text-red-400');
        document.getElementById('winRate').textContent = (status.winRate || 0).toFixed(1) + '%';
        
        // 持仓
        const posDiv = document.getElementById('positions');
        if (status.positions?.length > 0) {
          posDiv.innerHTML = status.positions.map(p => 
            '<div class="bg-gray-800 rounded p-3 mb-2 flex justify-between items-center">' +
            '<span>' + (p.side === 'buy' ? '🟢' : '🔴') + ' ' + p.symbol + ' @ ' + p.entryPrice + '</span>' +
            '<span class="text-sm text-gray-400">剩余' + p.remainingMinutes + '分钟</span>' +
            '<button onclick="closePos(\\'' + p.symbol + '\\')" class="bg-red-600 px-2 py-1 rounded text-xs">平仓</button>' +
            '</div>'
          ).join('');
        } else {
          posDiv.innerHTML = '<p class="text-gray-500">暂无持仓</p>';
        }
      } catch(e) { console.error(e); }

      // 币种列表
      try {
        const symbols = await fetchApi('/api/symbols');
        const list = document.getElementById('symbolList');
        list.innerHTML = symbols.map(s =>
          '<span class="inline-flex items-center gap-1 bg-gray-700 rounded-full px-3 py-1 text-sm">' +
          (s.active ? '🟢' : '⏸️') + ' ' + s.symbol +
          ' <button onclick="removeSymbol(\\'' + s.symbol + '\\')" class="text-red-400 hover:text-red-300 ml-1">✕</button></span>'
        ).join('');
      } catch(e) {}

      // 最近信号
      try {
        const signals = await fetchApi('/api/signals?limit=5');
        const sigDiv = document.getElementById('signals');
        if (signals.length > 0) {
          sigDiv.innerHTML = signals.map(s =>
            '<div class="bg-gray-800 rounded p-3 mb-2 flex justify-between">' +
            '<span>' + (s.side === 'buy' ? '🟢买入' : '🔴卖出') + ' ' + s.symbol + '</span>' +
            '<span class="text-gray-400 text-sm">置信度:' + s.confidence + '% | ' + s.created_at + '</span></div>'
          ).join('');
        }
      } catch(e) {}
    }

    async function switchMode() {
      const mode = document.getElementById('modeSelect').value;
      await fetchApi('/api/mode', { method: 'POST', body: JSON.stringify({ mode }) });
      refresh();
    }

    async function toggleBot() {
      await fetchApi('/api/toggle', { method: 'POST' });
      refresh();
    }

    async function addSymbol() {
      const input = document.getElementById('newSymbol');
      if (!input.value) return;
      await fetchApi('/api/symbols', { method: 'POST', body: JSON.stringify({ symbol: input.value }) });
      input.value = '';
      refresh();
    }

    async function removeSymbol(symbol) {
      await fetchApi('/api/symbols/' + encodeURIComponent(symbol), { method: 'DELETE' });
      refresh();
    }

    async function closePos(symbol) {
      if (!confirm('确认平仓 ' + symbol + '?')) return;
      await fetchApi('/api/close/' + encodeURIComponent(symbol), { method: 'POST' });
      refresh();
    }

    refresh();
    setInterval(refresh, 10000);
  </script>
</body>
</html>`;
}

module.exports = { startWebPanel };
