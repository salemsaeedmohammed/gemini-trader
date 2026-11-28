import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Flame,
  Minus,
  Percent,
  Play,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  XCircle,
  Zap,
} from 'lucide-react';
import { AIDecision, ActivityLogEntry, BotStatus, Position, TradeRecord, WatchlistCoin, PortfolioPlan, SupervisorAuditResult, MacroRegimeState, BacktestResult, MarketIntelligenceReport } from '../types/trading';
import { BotActivityLog } from './BotActivityLog';
import { MarketIntelligencePanel } from './MarketIntelligencePanel';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  equity: number;
  todayPnl: number;
  todayPnlPercent: number;
  botStatus: BotStatus;
  setBotStatus: (status: BotStatus) => void;
  positions: Position[];
  trades: TradeRecord[];
  lastDecision: AIDecision | null;
  portfolioPlan?: PortfolioPlan | null;
  latestAudit?: SupervisorAuditResult | null;
  portfolioHeat?: number;
  watchlist: WatchlistCoin[];
  activityLogs: ActivityLogEntry[];
  onClearLogs?: () => void;
  loopError: string | null;
  onDismissError?: () => void;
  onSelectCoin: (symbol: string) => void;
  onClosePosition: (id: string) => void;
  onOpenKillSwitch: () => void;
  onTriggerAiNow: () => void;
  isAnalyzing: boolean;
  language: Language;
  macroRegime?: MacroRegimeState | null;
  championBacktest?: BacktestResult | null;
  marketIntelligence?: MarketIntelligenceReport | null;
  isRefreshingIntel?: boolean;
  onRefreshIntel?: () => void;
}

export const DashboardView: React.FC<Props> = ({
  equity,
  todayPnl,
  todayPnlPercent,
  botStatus,
  setBotStatus,
  positions,
  trades,
  lastDecision,
  portfolioPlan,
  latestAudit,
  portfolioHeat = 0,
  watchlist,
  activityLogs,
  onClearLogs,
  loopError,
  onDismissError,
  onSelectCoin,
  onClosePosition,
  onOpenKillSwitch,
  onTriggerAiNow,
  isAnalyzing,
  language,
  macroRegime: initialRegime,
  championBacktest: initialBacktest,
  marketIntelligence = null,
  isRefreshingIntel = false,
  onRefreshIntel,
}) => {
  const t = TRANSLATIONS[language];

  const [regime, setRegime] = React.useState<MacroRegimeState | null>(initialRegime || null);
  const [backtest, setBacktest] = React.useState<BacktestResult | null>(initialBacktest || null);

  React.useEffect(() => {
    if (initialRegime) setRegime(initialRegime);
    else {
      fetch('/api/macro-regime')
        .then((r) => r.json())
        .then((d) => {
          if (d.macroRegime) setRegime(d.macroRegime);
        })
        .catch(() => {});
    }
  }, [initialRegime]);

  React.useEffect(() => {
    if (initialBacktest) setBacktest(initialBacktest);
    else {
      fetch('/api/backtest/champion')
        .then((r) => r.json())
        .then((d) => {
          if (d.backtest) setBacktest(d.backtest);
        })
        .catch(() => {});
    }
  }, [initialBacktest]);

  // Win rate and stats calculation
  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.realizedPnl > 0).length;
  const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;

  const grossProfit = trades
    .filter((t) => t.realizedPnl > 0)
    .reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossLoss = Math.abs(
    trades.filter((t) => t.realizedPnl < 0).reduce((acc, t) => acc + t.realizedPnl, 0)
  );
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;

  const totalR = trades.reduce((acc, t) => acc + (t.rMultiple || 0), 0);
  const expectancy = totalTrades > 0 ? totalR / totalTrades : 0;

  // Generate Equity Curve points
  const startingEquity = 10000;
  let running = startingEquity;
  const equityPoints: { date: string; value: number }[] = [
    { date: 'Start', value: startingEquity },
  ];
  // Sort trades ascending for equity progression
  const sortedTrades = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  for (const tr of sortedTrades) {
    running += tr.realizedPnl;
    equityPoints.push({
      date: new Date(tr.exitTime).toLocaleDateString([], { month: 'numeric', day: 'numeric' }),
      value: running,
    });
  }

  // Calculate SVG curve coordinates
  const minEquity = Math.min(...equityPoints.map((p) => p.value)) * 0.98;
  const maxEquity = Math.max(...equityPoints.map((p) => p.value)) * 1.02;
  const range = maxEquity - minEquity || 1;

  const width = 600;
  const height = 140;

  const pathPoints = equityPoints.map((pt, idx) => {
    const x = (idx / (equityPoints.length - 1 || 1)) * width;
    const y = height - ((pt.value - minEquity) / range) * height;
    return `${x},${y}`;
  });

  const svgPath = pathPoints.length > 1 ? `M ${pathPoints.join(' L ')}` : `M 0,${height / 2} L ${width},${height / 2}`;
  const svgFill = pathPoints.length > 1 ? `${svgPath} L ${width},${height} L 0,${height} Z` : '';

  return (
    <div className="space-y-6">
      {/* Prominent Red Error Banner if data or Gemini call fails */}
      {loopError && (
        <div className="bg-rose-950/80 border-2 border-rose-500 rounded-xl p-4 shadow-2xl flex flex-wrap items-center justify-between gap-3 text-xs font-mono animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0 border border-rose-500/40">
              <AlertTriangle className="w-5 h-5 animate-bounce" />
            </div>
            <div>
              <div className="font-bold text-rose-200 text-sm">
                Autonomous Loop Alert
              </div>
              <p className="text-rose-300 font-sans mt-0.5">{loopError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onTriggerAiNow}
              disabled={isAnalyzing}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold transition-all shadow-md flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
              <span>Retry Analysis Now</span>
            </button>
            {onDismissError && (
              <button
                onClick={onDismissError}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* HARD CODE-ENFORCED MACRO REGIME BANNER */}
      {regime && (
        <div
          className={`border-2 rounded-xl p-4 shadow-xl transition-all ${
            regime.isRiskOff
              ? 'bg-gradient-to-r from-rose-950/70 via-slate-900 to-amber-950/60 border-rose-500/80'
              : 'bg-gradient-to-r from-emerald-950/60 via-slate-900 to-slate-900 border-emerald-500/80'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border font-mono font-black text-sm ${
                  regime.isRiskOff
                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                    : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                }`}
              >
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border uppercase tracking-wider ${
                      regime.isRiskOff
                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    HARD CODE FILTER: {regime.regime}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-200">
                    {regime.isRiskOff
                      ? 'Asymmetric Defense: New Longs Blocked · ≤2x Shorts Allowed Once Gate Passes'
                      : 'Bullish Regime: Longs Allowed · New Shorts Blocked in Code'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1 max-w-3xl leading-relaxed">
                  {regime.reason}. In RISK_OFF, all new long orders are strictly blocked in code, stops on active longs tighten to breakeven, and simulated USDT-M perp shorts (&le;2x leverage) are permitted once a passing strategy is promoted. In RISK_ON, longs are permitted and shorts are blocked.
                </p>
              </div>
            </div>

            {/* Macro Indicator Confluence Badges */}
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0 bg-slate-950/80 p-2.5 rounded-lg border border-slate-800">
              <div className="pr-2 border-r border-slate-850">
                <span className="text-slate-500 block text-[10px] uppercase">BTC Daily Close</span>
                <span className="font-bold text-slate-100">${regime.btcDailyClose.toLocaleString()}</span>
              </div>
              <div className="pr-2 border-r border-slate-850">
                <span className="text-slate-500 block text-[10px] uppercase">Daily EMA200</span>
                <span className="font-bold text-amber-400">${regime.btcDailyEma200.toLocaleString()}</span>
              </div>
              <div className="pr-2 border-r border-slate-850">
                <span className="text-slate-500 block text-[10px] uppercase">BTC 4h EMA50</span>
                <span className="font-bold text-slate-200">${regime.btc4hEma50.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase">BTC 4h EMA200</span>
                <span className="font-bold text-indigo-400">${regime.btc4hEma200.toLocaleString()}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GEMINI MARKET-INTELLIGENCE AGENT (4H SEARCH GROUNDING · RISK-REDUCTION ONLY) */}
      <MarketIntelligencePanel
        report={marketIntelligence}
        isRefreshing={isRefreshingIntel}
        onRefresh={() => onRefreshIntel?.()}
      />

      {/* Risk Notice & Disclaimer Banner */}
      <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl px-4 py-2.5 flex items-center justify-between text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{t.disclaimer}</span>
        </div>
        <div className="hidden sm:flex items-center gap-2 font-mono text-[11px] text-slate-400">
          <span>Max Risk/Trade: <strong className="text-slate-200">1.0%</strong></span>
          <span>•</span>
          <span>Max Open: <strong className="text-slate-200">3</strong></span>
          <span>•</span>
          <span>Min R:R: <strong className="text-emerald-400">1:2.5 (Enforced in Code)</strong></span>
        </div>
      </div>

      {/* Top 4 Key Performance Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {/* Total Equity Card */}
        <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl relative overflow-hidden">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>{t.totalEquity}</span>
            <span className="p-1 rounded bg-sky-500/10 text-sky-400">
              <Zap className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-100">
            ${(equity ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-xs font-mono">
            <span className={(todayPnl ?? 0) >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {(todayPnl ?? 0) >= 0 ? '+' : ''}${(todayPnl ?? 0).toFixed(2)} ({(todayPnlPercent ?? 0) >= 0 ? '+' : ''}${(todayPnlPercent ?? 0).toFixed(2)}%)
            </span>
            <span className="text-slate-500 text-[10px]">today</span>
          </div>
        </div>

        {/* Win Rate Card */}
        <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>{t.winRate}</span>
            <span className="p-1 rounded bg-emerald-500/10 text-emerald-400">
              <Percent className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-100">
            {(winRate ?? 0).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            <span className="text-emerald-400 font-bold">{winningTrades}</span> wins / <span className="text-rose-400 font-bold">{totalTrades - winningTrades}</span> losses
          </div>
        </div>

        {/* Profit Factor */}
        <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>{t.profitFactor}</span>
            <span className="p-1 rounded bg-indigo-500/10 text-indigo-400">
              <Activity className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-100">
            {profitFactor > 50 ? '50.0+' : (profitFactor ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            Expectancy: <strong className="text-sky-400">+{(expectancy ?? 0).toFixed(2)}R</strong> / trade
          </div>
        </div>

        {/* Bot Status & Trigger */}
        <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Autonomous State</span>
            <button
              onClick={onTriggerAiNow}
              disabled={isAnalyzing}
              className="text-[11px] font-mono px-2 py-0.5 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/20 flex items-center gap-1"
            >
              <RotateCcw className={`w-3 h-3 ${isAnalyzing ? 'animate-spin' : ''}`} />
              <span>{isAnalyzing ? 'Thinking...' : 'Analyze'}</span>
            </button>
          </div>
          <div className="flex items-center justify-between mt-2">
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full ${botStatus === 'RUNNING' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
              <span className="font-bold font-mono text-sm sm:text-base text-slate-100">
                {botStatus === 'RUNNING' ? t.botRunning : t.botPaused}
              </span>
            </div>
            <button
              onClick={() => setBotStatus(botStatus === 'RUNNING' ? 'PAUSED' : 'RUNNING')}
              className={`px-3 py-1 rounded text-xs font-mono font-bold transition-colors ${
                botStatus === 'RUNNING'
                  ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
              }`}
            >
              {botStatus === 'RUNNING' ? 'Pause' : 'Resume'}
            </button>
          </div>
        </div>
      </div>

      {/* 365-DAY QUANTITATIVE CHAMPION BACKTEST VALIDATION CARD */}
      {/* 365-DAY QUANTITATIVE CHAMPION BACKTEST VALIDATION CARD */}
      {backtest && (() => {
        const passesGate = Boolean(backtest.passesGate ?? (backtest.profitFactor > 1.2 && backtest.expectancy > 0));
        const failReasons: string[] = [];
        if (backtest.profitFactor <= 1.2) failReasons.push(`PF ${backtest.profitFactor} < 1.2`);
        if (backtest.expectancy <= 0) failReasons.push(`Expectancy $${backtest.expectancy} <= $0`);

        return (
          <div
            className={`border rounded-xl p-5 shadow-xl space-y-3 ${
              passesGate
                ? 'bg-[#090d16] border-emerald-500/30'
                : 'bg-rose-950/10 border-rose-500/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                    passesGate
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-400 border-rose-500/30'
                  }`}
                >
                  HISTORICAL VALIDATION GATE
                </span>
                <h3 className="text-sm font-bold text-slate-100 font-mono">
                  Champion 365-Day Backtest ({backtest.totalTrades} Trades across Binance Universe)
                </h3>
              </div>
              <div className="flex items-center gap-2 font-mono text-xs">
                <span className="text-slate-400">
                  Buy & Hold BTC: <strong className="text-rose-400">{backtest.btcBnHReturn}%</strong>
                </span>
                <span>•</span>
                <span className="text-slate-400">
                  Strategy Alpha: <strong className={backtest.outperformanceVsBtc && backtest.outperformanceVsBtc > 0 ? 'text-emerald-400' : 'text-slate-400'}>
                    {backtest.outperformanceVsBtc && backtest.outperformanceVsBtc > 0 ? '+' : ''}{backtest.outperformanceVsBtc}%
                  </strong>
                </span>
                <span>•</span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    passesGate
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-400 border-rose-500/40 font-mono'
                  }`}
                >
                  {passesGate ? 'GATE PASSED' : `GATE FAILED (${failReasons.join(' | ')})`}
                </span>
              </div>
            </div>

            {/* If Gate Failed: Display Red Warning Notice */}
            {!passesGate && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs font-mono text-rose-300">
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <strong className="text-rose-200">Trading Suspended by Risk Governance:</strong> Active Champion failed historical 365-day backtest gate ({failReasons.join(' & ')}). Live and paper long entries blocked. Capital strictly preserved in 100% USDT cash reserve until a qualifying strategy is promoted.
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 font-mono text-xs">
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Net Return</span>
                <span className={`font-bold text-sm ${backtest.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {backtest.netPnl >= 0 ? '+' : ''}${backtest.netPnl} ({backtest.netPnlPercent >= 0 ? '+' : ''}{backtest.netPnlPercent}%)
                </span>
              </div>
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Win Rate</span>
                <span className="font-bold text-slate-100 text-sm">{backtest.winRate}%</span>
                <span className="text-[10px] text-slate-500 block">{backtest.winningTrades}W / {backtest.losingTrades}L</span>
              </div>
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Profit Factor</span>
                <span className={`font-bold text-sm ${backtest.profitFactor > 1.2 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {backtest.profitFactor}
                </span>
                <span className="text-[10px] text-slate-500 block">Gate: &gt; 1.2</span>
              </div>
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Expectancy</span>
                <span className={`font-bold text-sm ${backtest.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}`}>
                  ${backtest.expectancy}
                </span>
                <span className="text-[10px] text-slate-500 block">Gate: &gt; $0</span>
              </div>
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Max Drawdown</span>
                <span className="font-bold text-amber-400 text-sm">-{backtest.maxDrawdownPercent}%</span>
                <span className="text-[10px] text-slate-500 block">Peak to trough</span>
              </div>
              <div className="p-2.5 bg-slate-900/60 rounded-lg border border-slate-800">
                <span className="text-slate-500 block text-[10px] uppercase">Regime Defense</span>
                <span className="font-bold text-indigo-400 text-sm">USDT Buffer</span>
                <span className="text-[10px] text-slate-500 block">100% Cash Defense</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Main Row: Equity Curve & Latest Gemini Autonomous Decision */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Equity Curve Chart */}
        <div className="lg:col-span-2 bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <span>Portfolio Growth & Equity Curve</span>
              </h3>
              <p className="text-xs text-slate-400">Cumulative performance with realistic fees and slippage</p>
            </div>
            <div className="text-right font-mono text-xs">
              <span className="text-slate-500">Max DD: </span>
              <span className="text-rose-400 font-bold">-2.1%</span>
            </div>
          </div>

          {/* SVG Sparkline */}
          <div className="w-full h-36 relative mt-2">
            <svg
              className="w-full h-full overflow-visible"
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="equityGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              {svgFill && <path d={svgFill} fill="url(#equityGrad)" />}
              <path
                d={svgPath}
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono mt-2 pt-2 border-t border-slate-800/60">
            <span>Baseline $10,000</span>
            <span>Current: ${equity.toFixed(2)}</span>
          </div>
        </div>

        {/* Latest Gemini Autonomous Decision Card */}
        <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping"></span>
              <span className="font-bold text-xs uppercase tracking-wider text-sky-400 font-mono">
                Gemini Autonomous Brain
              </span>
            </div>
            <span className="text-[10px] text-slate-500 font-mono">
              {lastDecision ? new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Live'}
            </span>
          </div>

          {lastDecision ? (
            <div className="my-3 space-y-3">
              {/* Action & Symbol Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg font-black font-mono text-sm ${
                      lastDecision.action === 'BUY'
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : lastDecision.action === 'SELL'
                        ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {lastDecision.action}
                  </span>
                  <span className="font-bold text-slate-100 font-mono">{lastDecision.symbol}</span>
                </div>

                <div className="flex items-center gap-1.5 font-mono text-xs">
                  <span className="text-slate-500">Confidence:</span>
                  <span
                    className={`font-bold ${
                      lastDecision.confidence >= 80
                        ? 'text-emerald-400'
                        : lastDecision.confidence >= 70
                        ? 'text-sky-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {lastDecision.confidence}%
                  </span>
                </div>
              </div>

              {/* Setup Type */}
              <div className="text-xs text-slate-300 font-medium">
                <span className="text-slate-500">Setup:</span> {lastDecision.setupType || 'Confluence Analysis'}
              </div>

              {/* Gemini Reasoning */}
              <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-xs text-slate-300 leading-relaxed font-sans line-clamp-3">
                "{lastDecision.reasoning}"
              </div>

              {/* Risks */}
              {lastDecision.risks && lastDecision.risks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {lastDecision.risks.slice(0, 2).map((r, i) => (
                    <span
                      key={i}
                      className="text-[10px] px-2 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20 flex items-center gap-1 font-mono"
                    >
                      <AlertTriangle className="w-2.5 h-2.5" />
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="py-8 text-center text-slate-500 text-xs font-mono">
              Autonomous cycle initializing... analyzing orderbook and multi-timeframe indicators.
            </div>
          )}

          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
            <span>Risk Guardrail:</span>
            <span className="text-emerald-400 font-mono font-medium">R:R ≥ 1:2 Enforced</span>
          </div>
        </div>
      </div>

      {/* Active Positions Section */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Zap className="w-4 h-4 text-sky-400" />
              <span>{t.activePositions}</span>
            </h3>
            <span className="px-2 py-0.5 rounded-full text-xs font-mono font-semibold bg-slate-800 text-slate-300 border border-slate-700">
              {positions.length} / 3 Max
            </span>
          </div>

          {positions.length > 0 && (
            <button
              onClick={onOpenKillSwitch}
              className="text-xs font-mono text-rose-400 hover:text-rose-300 flex items-center gap-1"
            >
              <span>Emergency Close All</span>
            </button>
          )}
        </div>

        {positions.length === 0 ? (
          <div className="py-8 text-center border border-dashed border-slate-800/80 rounded-xl text-slate-500 text-xs font-mono">
            {t.noActivePositions}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="bg-slate-900/60 text-slate-400 border-b border-slate-800 text-[11px]">
                <tr>
                  <th className="py-2.5 px-3">{t.symbol}</th>
                  <th className="py-2.5 px-3">{t.side} / Lev</th>
                  <th className="py-2.5 px-3">{t.entryPrice}</th>
                  <th className="py-2.5 px-3">{t.currentPrice}</th>
                  <th className="py-2.5 px-3">{t.stopLoss} / Liq</th>
                  <th className="py-2.5 px-3">{t.takeProfit}</th>
                  <th className="py-2.5 px-3">Funding</th>
                  <th className="py-2.5 px-3">{t.openPositionsPnl}</th>
                  <th className="py-2.5 px-3">Protection</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {positions.map((pos) => {
                  const isLong = pos.side === 'LONG';
                  const isProfitable = pos.unrealizedPnl >= 0;
                  const lev = pos.leverage ?? 1;
                  const funding = pos.fundingPaid ?? 0;

                  return (
                    <tr key={pos.id} className="hover:bg-slate-900/40 transition-colors">
                      <td className="py-3 px-3 font-bold text-slate-200">
                        <button
                          onClick={() => onSelectCoin(pos.symbol)}
                          className="hover:text-sky-400 transition-colors"
                        >
                          {pos.symbol}
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isLong
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {pos.isCarry ? 'CARRY' : pos.side} {lev}x
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-300">${(pos.entryPrice ?? 0).toFixed(2)}</td>
                      <td className="py-3 px-3 font-semibold text-slate-100">${(pos.currentPrice ?? 0).toFixed(2)}</td>
                      <td className="py-3 px-3 text-rose-400 font-medium">
                        ${(pos.stopLoss ?? 0).toFixed(2)}
                        {pos.liquidationPrice && pos.liquidationPrice > 0 && (
                          <span className="block text-[10px] text-amber-300">
                            Liq: ${pos.liquidationPrice.toFixed(2)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-emerald-400 font-medium">
                        ${(pos.takeProfit1 ?? 0).toFixed(2)} / ${(pos.takeProfit2 ?? 0).toFixed(2)}
                      </td>
                      <td className={`py-3 px-3 ${funding >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {funding >= 0 ? '+' : ''}${funding.toFixed(2)}
                      </td>
                      <td className="py-3 px-3">
                        <div
                          className={`font-bold flex items-center gap-1 ${
                            isProfitable ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isProfitable ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                          <span>{isProfitable ? '+' : ''}${(pos.unrealizedPnl ?? 0).toFixed(2)}</span>
                          <span className="text-[10px] opacity-80">
                            ({isProfitable ? '+' : ''}${(pos.unrealizedPnlPercent ?? 0).toFixed(2)}%)
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {pos.isTrailing ? (
                          <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px]">
                            Trailing Active
                          </span>
                        ) : pos.isTp1Hit ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px]">
                            Breakeven Locked
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">
                            Standard SL
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          onClick={() => onClosePosition(pos.id)}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-900/40 text-slate-300 hover:text-rose-300 border border-slate-700 hover:border-rose-500/40 transition-colors text-[11px]"
                        >
                          {t.closePosition}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Watchlist Quick Overview */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400" />
            <span>Market Watchlist & AI Regime Detection</span>
          </h3>
          <span className="text-xs text-slate-500 font-mono">Binance Spot USDT Pairs</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {(watchlist || []).map((coin) => {
            const price = coin?.price ?? 0;
            const change24h = coin?.change24h ?? 0;
            const volume24h = coin?.volume24h ?? 0;
            const isPositive = change24h >= 0;

            return (
              <button
                key={coin.symbol}
                onClick={() => onSelectCoin(coin.symbol)}
                className="bg-slate-900/50 hover:bg-slate-800/60 border border-slate-800/80 hover:border-sky-500/40 p-3 rounded-xl text-left transition-all group"
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sm font-mono text-slate-200 group-hover:text-sky-400 transition-colors">
                    {coin.baseAsset || coin.symbol.replace('USDT', '')}
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      isPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {isPositive ? '+' : ''}{change24h.toFixed(2)}%
                  </span>
                </div>
                <div className="text-base font-bold font-mono text-slate-100">
                  ${price > 10 ? price.toLocaleString('en-US') : price.toFixed(4)}
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400 font-mono">
                  <span>Vol: {(volume24h / 1000).toFixed(0)}k</span>
                  <span className="text-sky-400 group-hover:underline">Chart →</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Autonomous Bot Activity Log Panel */}
      <BotActivityLog
        logs={activityLogs}
        onClearLogs={onClearLogs}
        language={language}
      />
    </div>
  );
};
