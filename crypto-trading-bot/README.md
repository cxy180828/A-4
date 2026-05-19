# 🚀 滚仓交易策略系统

加密货币自动交易信号系统，支持币安/OKX，飞书推送，多模式交易。

## 📋 功能特性

| 功能 | 说明 |
|------|------|
| 🏦 双交易所 | 支持 Binance、OKX，一键切换 |
| 📡 信号推送 | 飞书实时推送买卖点、禁忌时间提醒 |
| 🔄 四种模式 | 信号提醒 / 半自动 / 全自动实盘 / 模拟仓 |
| 📊 策略引擎 | EMA7/21金叉 + 4H MACD验证 |
| 💰 资金管理 | 滚仓复利、自动仓位计算 |
| ⏰ 时间守卫 | 自动过滤禁忌时段，最佳时段提醒 |
| 🌐 Web面板 | 浏览器管理配置、监控状态 |
| 📈 TradingView | Pine Script回测脚本 |

## 🛠️ 安装部署

### 1. 环境要求
- Node.js >= 18
- VPS (推荐2核4G)

### 2. 安装
```bash
cd crypto-trading-bot
cp .env.example .env
# 编辑 .env 填入你的API密钥

npm install
```

### 3. 配置 .env
```bash
# 必填项：
BINANCE_API_KEY=xxx       # 币安API Key
BINANCE_API_SECRET=xxx    # 币安API Secret
FEISHU_WEBHOOK_URL=xxx    # 飞书机器人Webhook地址
TRADE_MODE=signal         # 先用signal模式测试
WATCH_SYMBOLS=BTC/USDT,ETH/USDT  # 监控币种
```

### 4. 启动
```bash
# 生产环境 (推荐使用pm2)
npm install -g pm2
pm2 start src/index.js --name trading-bot

# 开发环境
npm run dev
```

### 5. 访问管理面板
```
http://你的VPS_IP:3456?p=你设置的密码
```

## 📊 交易模式说明

| 模式 | 行为 |
|------|------|
| `signal` | 只推送飞书通知，不下单 |
| `semi_auto` | 推送信号+仓位计算，你确认后下单 |
| `auto_paper` | 全自动模拟仓（交易所沙盒环境） |
| `auto_real` | 全自动实盘（谨慎！） |

**建议流程：** signal → auto_paper → semi_auto → auto_real

## 🎯 策略逻辑

```
1小时图 EMA7 上穿 EMA21 (金叉)
    ↓
4小时图 MACD 零轴下方金叉 + 柱状图翻红
    ↓
时间过滤（避开月初3天、周五晚20-22点）
    ↓
资金管理计算仓位
    ↓
开仓 + 1%止损 + 3%止盈 + 2小时计时器
```

## 💰 资金管理规则

1. 初始2000U拆40份，单笔100U
2. 赢了用利润加码，本金不动
3. 首赢：+50%利润
4. 连赢：总资金2%
5. 亏损：仓位减半保护本金

## ⏰ 时间规则

- ❌ 每月前3天（非农数据）
- ❌ 周五 20:00-22:00（机构洗盘）
- ✅ 最佳：凌晨 1:00-3:00（欧美盘交接）

## 📈 TradingView 回测

1. 打开 TradingView → 选择币种图表
2. 点击「Pine编辑器」
3. 粘贴 `tradingview/strategy.pine` 的代码
4. 点击「添加到图表」
5. 切换到「策略测试器」标签查看回测结果

也可以使用本地回测：
```bash
# 回测BTC 90天
npm run backtest -- BTC/USDT 90

# 回测ETH 180天
npm run backtest -- ETH/USDT 180
```

## 📁 项目结构

```
crypto-trading-bot/
├── .env.example          # 配置模板
├── package.json
├── src/
│   ├── index.js          # 主入口
│   ├── exchange/
│   │   └── manager.js    # 交易所接入(Binance/OKX)
│   ├── strategy/
│   │   ├── engine.js     # 策略引擎(EMA+MACD)
│   │   └── timeGuard.js  # 时间禁忌守卫
│   ├── money/
│   │   └── manager.js    # 资金管理(滚仓复利)
│   ├── trade/
│   │   └── executor.js   # 交易执行(四模式)
│   ├── notify/
│   │   └── feishu.js     # 飞书推送
│   ├── symbols/
│   │   └── manager.js    # 币种管理
│   ├── db/
│   │   └── database.js   # SQLite数据库
│   ├── web/
│   │   └── server.js     # Web管理面板
│   ├── backtest/
│   │   └── runner.js     # 本地回测
│   └── utils/
│       └── logger.js     # 日志
├── tradingview/
│   └── strategy.pine     # TradingView回测脚本
├── data/                  # 数据库文件(自动创建)
└── logs/                  # 日志文件(自动创建)
```

## 🔧 API接口

Web面板提供以下API：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/status | 系统状态 |
| POST | /api/mode | 切换模式 |
| POST | /api/exchange | 切换交易所 |
| GET | /api/symbols | 获取监控币种 |
| POST | /api/symbols | 添加币种 |
| DELETE | /api/symbols/:symbol | 删除币种 |
| POST | /api/confirm-order/:id | 确认下单(半自动) |
| POST | /api/close/:symbol | 手动平仓 |
| GET | /api/trades | 交易历史 |
| GET | /api/signals | 信号历史 |

## ⚠️ 风险提示

- 本系统仅供学习参考
- 加密货币交易风险极高
- 建议先用 `signal` 或 `auto_paper` 模式充分测试
- 全自动实盘请确保你能承受全部亏损
- 永远不要投入超过你能承受的资金
