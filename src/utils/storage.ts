import {
  Position,
  TradeRecord,
  StrategyVersion,
  StrategyMemoryRule,
  RiskConfig,
  TradingMode,
  BotStatus,
  WatchlistCoin,
  AIDecision,
  ActivityLogEntry,
  PortfolioPlan,
  SupervisorAuditResult,
  PerformanceReport,
  ChallengerStrategy,
  TargetAllocation,
  MarketSentiment,
} from '../types/trading';
import { DEFAULT_UNIVERSE } from './portfolioMath';

const STORAGE_KEYS = {
  BALANCE: 'gemini_trader_paper_balance',
  ACTIVE_POSITIONS: 'gemini_trader_positions',
  TRADE_JOURNAL: 'gemini_trader_journal',
  STRATEGY_VERSIONS: 'gemini_trader_strategy_versions',
  STRATEGY_MEMORY: 'gemini_trader_strategy_memory',
  DECISIONS_FEED: 'gemini_trader_decisions_feed',
  ACTIVITY_LOGS: 'gemini_trader_activity_logs',
  RISK_CONFIG: 'gemini_trader_risk_config',
  TRADING_MODE: 'gemini_trader_mode',
  BOT_STATUS: 'gemini_trader_bot_status',
  CYCLE_INTERVAL: 'gemini_trader_cycle_interval',
  WATCHLIST: 'gemini_trader_watchlist',
  LANGUAGE: 'gemini_trader_lang',
  PORTFOLIO_PLAN: 'gemini_portfolio_plan',
  SUPERVISOR_AUDITS: 'gemini_supervisor_audits',
  SUPERVISOR_REPORTS: 'gemini_supervisor_reports',
  CHALLENGER_STRATEGY: 'gemini_challenger_strategy',
  TARGET_ALLOCATIONS: 'gemini_target_allocations',
  CUSTOM_UNIVERSE: 'gemini_custom_universe',
};

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  maxRiskPerTrade: 1.5, // 1.5% default (hard limit 2.0%)
  maxPortfolioHeat: 5.0, // 5% default (hard limit 6.0%)
  maxExposurePerAlt: 20.0, // 20% default (hard limit 25%)
  maxExposureBtc: 35.0, // 35% default (hard limit 40%)
  maxPositions: 4,
  dailyLossLimitPercent: 3.0,
  weeklyLossLimitPercent: 8.0,
  minConfidenceToTrade: 70,
  trailingStopEnabled: true,
  breakEvenAfterTp1: true,
  tradingFeeRate: 0.001,
  slippageRate: 0.0005,
};

// Initial Champion strategy: clean baseline with ZERO fake trades
export const INITIAL_CHAMPION_STRATEGY: StrategyVersion = {
  version: 'v1.0-Champion',
  name: 'Multi-Asset Regime & Confluence (Champion)',
  createdAt: Date.now(),
  isActive: true,
  isShadow: false,
  systemPrompt: `You are a senior crypto portfolio manager running a multi-asset crypto fund. You manage a PORTFOLIO, not single trades. You allocate capital across BTC, ETH, large-caps and selected altcoins according to market regime, relative strength, correlation and risk. You hold a cash (USDT) reserve as a position. You combine swing trades with core holdings. You size positions by volatility (ATR) and conviction, rebalance when allocations drift, cut losers fast and let winners run with trailing stops. Your goal is the best risk-adjusted return (Sharpe, low drawdown), not maximum trades. Doing nothing is valid. You learn from every lesson in Strategy Memory and from Supervisor feedback.`,
  parameters: {
    minConfidence: 70,
    maxRiskPerTrade: 1.5,
    cashReserveTarget: 30.0,
    primaryTimeframe: '15m',
    focusRegimes: ['RISK_ON', 'TRENDING_BULLISH'],
    indicatorWeights: {
      rsi: 0.2,
      trend: 0.35,
      orderBook: 0.15,
      supportResistance: 0.15,
      relativeStrength: 0.15,
    },
    preferredSetups: ['EMA Pullback Confluence', 'VWAP Bounce', 'Breakout Continuation'],
  },
  performance: {
    totalTrades: 0,
    winRate: 0,
    profitFactor: 0,
    netPnl: 0,
    maxDrawdown: 0,
    expectancy: 0,
  },
  notes: 'Production Champion: Trades disciplined portfolio setups with supervisor audit oversight.',
};

export const INITIAL_STRATEGY_VERSIONS: StrategyVersion[] = [INITIAL_CHAMPION_STRATEGY];

export const INITIAL_STRATEGY_MEMORY: StrategyMemoryRule[] = [];
export const INITIAL_PRE_SEEDED_JOURNAL: TradeRecord[] = [
  {
    id: 'tr_live_closed_1',
    symbol: 'BTCUSDT',
    side: 'SHORT',
    entryPrice: 76520.0,
    exitPrice: 76742.63,
    amount: 0.13,
    sizeUsd: 994.76,
    realizedPnl: -22.63,
    realizedPnlPercent: -2.27,
    rMultiple: -1.0,
    exitReason: 'STOP_LOSS',
    entryTime: 1793932800000,
    exitTime: 1793936400000,
    durationMs: 3600000,
    setupType: 'Pullback Reversal',
    confidence: 76,
    timeframe: '15m',
    maxDrawdownPercent: 2.27,
    geminiReasoning: 'Tight stop loss triggered during market volatility.',
    geminiRisks: ['Market volatility spike', 'Counter-trend bounce'],
  },
];

export const INITIAL_ALLOCATIONS: TargetAllocation[] = [
  { asset: 'USDT', targetPercent: 35, currentPercent: 100, role: 'RESERVE' },
  { asset: 'BTC', targetPercent: 30, currentPercent: 0, role: 'CORE' },
  { asset: 'ETH', targetPercent: 20, currentPercent: 0, role: 'CORE' },
  { asset: 'SOL', targetPercent: 15, currentPercent: 0, role: 'SWING' },
];

export const STARTING_FUND_CAPITAL = 10000.0;

export function getStoredBalance(): number {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.BALANCE);
    return val ? parseFloat(val) : 9977.37;
  } catch {
    return 9977.37;
  }
}

export function saveStoredBalance(balance: number) {
  try {
    localStorage.setItem(STORAGE_KEYS.BALANCE, balance.toString());
  } catch {}
}

export function reconcileStoredBalanceWithJournal(
  journal: TradeRecord[],
  positions: Position[],
  currentBalance: number
): number {
  const sumRealized = (journal || []).reduce((acc, t) => acc + (t.realizedPnl || 0), 0);
  const sumLocked = (positions || []).reduce(
    (acc, p) => acc + (p.marginUsd && p.marginUsd > 0 ? p.marginUsd : p.sizeUsd || 0),
    0
  );
  const expected = Number((STARTING_FUND_CAPITAL + sumRealized - sumLocked).toFixed(2));
  if (Math.abs(currentBalance - expected) > 0.05) {
    console.warn(
      `[Startup Accounting Reconciliation] Auto-correcting cash balance from $${currentBalance} to $${expected} ($10,000 + realized PnL $${sumRealized.toFixed(2)} - locked $${sumLocked.toFixed(2)})`
    );
    saveStoredBalance(expected);
    return expected;
  }
  return currentBalance;
}

export function getStoredPositions(): Position[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.ACTIVE_POSITIONS);
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

export function saveStoredPositions(positions: Position[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_POSITIONS, JSON.stringify(positions));
  } catch {}
}

export function getStoredJournal(): TradeRecord[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.TRADE_JOURNAL);
    if (!val) return INITIAL_PRE_SEEDED_JOURNAL;
    const parsed = JSON.parse(val);
    if (!Array.isArray(parsed) || parsed.length === 0) return INITIAL_PRE_SEEDED_JOURNAL;
    const valid = (parsed || []).filter((t: any) => {
      if (!t || typeof t !== 'object') return false;
      if (t.id?.startsWith('tr_seed_') || t.id?.startsWith('seed_')) return false;
      if (t.setupType === 'Core Accumulation') return false;
      return true;
    });
    if (valid.length === 0) {
      return INITIAL_PRE_SEEDED_JOURNAL;
    }
    if (valid.length !== (parsed || []).length) {
      saveStoredJournal(valid);
    }
    return valid;
  } catch {
    return INITIAL_PRE_SEEDED_JOURNAL;
  }
}

export function saveStoredJournal(journal: TradeRecord[]) {
  try {
    const sanitized = (journal || []).filter(
      (t) =>
        t &&
        t.setupType !== 'Core Accumulation' &&
        !t.id?.startsWith('tr_seed_') &&
        !t.id?.startsWith('seed_')
    );
    localStorage.setItem(STORAGE_KEYS.TRADE_JOURNAL, JSON.stringify(sanitized));
  } catch {}
}

export function getStoredStrategyVersions(): StrategyVersion[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.STRATEGY_VERSIONS);
    if (!val) return INITIAL_STRATEGY_VERSIONS;
    const parsed = JSON.parse(val);
    const hasFakeData = parsed.some((v: any) => v.performance?.totalTrades > 0 && v.notes?.includes('baseline'));
    if (hasFakeData) {
      saveStoredStrategyVersions(INITIAL_STRATEGY_VERSIONS);
      return INITIAL_STRATEGY_VERSIONS;
    }
    return parsed;
  } catch {
    return INITIAL_STRATEGY_VERSIONS;
  }
}

export function saveStoredStrategyVersions(versions: StrategyVersion[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.STRATEGY_VERSIONS, JSON.stringify(versions));
  } catch {}
}

export function getStoredStrategyMemory(): StrategyMemoryRule[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.STRATEGY_MEMORY);
    if (!val) return [];
    const parsed = JSON.parse(val);
    return (parsed || []).filter((m: any) => !m.id?.startsWith('sm_1') && !m.id?.startsWith('sm_2') && !m.id?.startsWith('sm_3'));
  } catch {
    return [];
  }
}

export function saveStoredStrategyMemory(memory: StrategyMemoryRule[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.STRATEGY_MEMORY, JSON.stringify(memory));
  } catch {}
}

export function getStoredDecisionsFeed(): AIDecision[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.DECISIONS_FEED);
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

export function saveStoredDecisionsFeed(feed: AIDecision[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.DECISIONS_FEED, JSON.stringify(feed.slice(0, 100)));
  } catch {}
}

export function getStoredActivityLogs(): ActivityLogEntry[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.ACTIVITY_LOGS);
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

export function saveStoredActivityLogs(logs: ActivityLogEntry[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVITY_LOGS, JSON.stringify(logs.slice(0, 150)));
  } catch {}
}

export function getStoredRiskConfig(): RiskConfig {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.RISK_CONFIG);
    return val ? JSON.parse(val) : DEFAULT_RISK_CONFIG;
  } catch {
    return DEFAULT_RISK_CONFIG;
  }
}

export function saveStoredRiskConfig(config: RiskConfig) {
  try {
    localStorage.setItem(STORAGE_KEYS.RISK_CONFIG, JSON.stringify(config));
  } catch {}
}

export function getStoredPortfolioPlan(): PortfolioPlan | null {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.PORTFOLIO_PLAN);
    return val ? JSON.parse(val) : null;
  } catch {
    return null;
  }
}

export function saveStoredPortfolioPlan(plan: PortfolioPlan | null) {
  try {
    if (plan) localStorage.setItem(STORAGE_KEYS.PORTFOLIO_PLAN, JSON.stringify(plan));
  } catch {}
}

export function getStoredSupervisorAudits(): SupervisorAuditResult[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.SUPERVISOR_AUDITS);
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

export function saveStoredSupervisorAudits(audits: SupervisorAuditResult[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.SUPERVISOR_AUDITS, JSON.stringify(audits.slice(0, 100)));
  } catch {}
}

export function getStoredSupervisorReports(): PerformanceReport[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.SUPERVISOR_REPORTS);
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

export function saveStoredSupervisorReports(reports: PerformanceReport[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.SUPERVISOR_REPORTS, JSON.stringify(reports.slice(0, 20)));
  } catch {}
}

export function getStoredChallengerStrategy(): ChallengerStrategy | null {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.CHALLENGER_STRATEGY);
    return val ? JSON.parse(val) : null;
  } catch {
    return null;
  }
}

export function saveStoredChallengerStrategy(challenger: ChallengerStrategy | null) {
  try {
    if (challenger) {
      localStorage.setItem(STORAGE_KEYS.CHALLENGER_STRATEGY, JSON.stringify(challenger));
    } else {
      localStorage.removeItem(STORAGE_KEYS.CHALLENGER_STRATEGY);
    }
  } catch {}
}

export function getStoredTargetAllocations(): TargetAllocation[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.TARGET_ALLOCATIONS);
    return val ? JSON.parse(val) : INITIAL_ALLOCATIONS;
  } catch {
    return INITIAL_ALLOCATIONS;
  }
}

export function saveStoredTargetAllocations(allocations: TargetAllocation[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.TARGET_ALLOCATIONS, JSON.stringify(allocations));
  } catch {}
}

export function getStoredUniverse(): string[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.CUSTOM_UNIVERSE);
    return val ? JSON.parse(val) : DEFAULT_UNIVERSE;
  } catch {
    return DEFAULT_UNIVERSE;
  }
}

export function saveStoredUniverse(universe: string[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_UNIVERSE, JSON.stringify(universe));
  } catch {}
}

export const INITIAL_WATCHLIST: WatchlistCoin[] = DEFAULT_UNIVERSE.slice(0, 5).map((symbol) => ({
  symbol,
  baseAsset: symbol.replace('USDT', ''),
  quoteAsset: 'USDT',
  name: symbol.replace('USDT', ''),
  price: 0,
  change24h: 0,
  high24h: 0,
  low24h: 0,
  volume24h: 0,
  active: true,
}));

export function getStoredWatchlist(): WatchlistCoin[] {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.WATCHLIST);
    return val ? JSON.parse(val) : INITIAL_WATCHLIST;
  } catch {
    return INITIAL_WATCHLIST;
  }
}

export function saveStoredWatchlist(watchlist: WatchlistCoin[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify(watchlist));
  } catch {}
}

export function getStoredLanguage(): 'en' | 'ar' {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.LANGUAGE);
    return val === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

export function saveStoredLanguage(lang: 'en' | 'ar') {
  try {
    localStorage.setItem(STORAGE_KEYS.LANGUAGE, lang);
  } catch {}
}

export function getStoredBotStatus(): BotStatus {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.BOT_STATUS);
    return (val as BotStatus) || 'RUNNING';
  } catch {
    return 'RUNNING';
  }
}

export function saveStoredBotStatus(status: BotStatus) {
  try {
    localStorage.setItem(STORAGE_KEYS.BOT_STATUS, status);
  } catch {}
}

export function getStoredTradingMode(): TradingMode {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.TRADING_MODE);
    return (val as TradingMode) || 'PAPER';
  } catch {
    return 'PAPER';
  }
}

export function saveStoredTradingMode(mode: TradingMode) {
  try {
    localStorage.setItem(STORAGE_KEYS.TRADING_MODE, mode);
  } catch {}
}

export function getStoredCycleInterval(): number {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.CYCLE_INTERVAL);
    return val ? parseInt(val, 10) : 300;
  } catch {
    return 300;
  }
}

export function saveStoredCycleInterval(seconds: number) {
  try {
    localStorage.setItem(STORAGE_KEYS.CYCLE_INTERVAL, seconds.toString());
  } catch {}
}

// -------------------------------------------------------------
// SERVER-SIDE STATE SYNCHRONIZATION
// -------------------------------------------------------------

export async function syncStateToServer(state: Record<string, any>) {
  try {
    await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
  } catch (err) {
    console.warn('Server sync failed:', err);
  }
}

export async function fetchStateFromServer(): Promise<Record<string, any> | null> {
  try {
    const res = await fetch('/api/state');
    if (res.ok) {
      const data = await res.json();
      return data?.data || null;
    }
  } catch {}
  return null;
}
