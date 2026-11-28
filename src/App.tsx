import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Timeframe,
  DataSourceType,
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
  Candle,
  IndicatorSet,
  OrderBook,
  PublicTrade,
  PortfolioPlan,
  TargetAllocation,
  SupervisorAuditResult,
  PerformanceReport,
  ChallengerStrategy,
  RelativeStrengthItem,
  CorrelationMatrix,
  MarketSentiment,
  PortfolioOrder,
  OptimizerRunResult,
  LiveExperimentAccount,
  HistoricalReplayResult,
  SupervisorExperimentStats,
  MacroRegimeState,
  MarketIntelligenceReport,
  GeminiUsageStats,
} from './types/trading';
import {
  fetchKlines,
  fetchDepth,
  fetch24hTicker,
  subscribeKlineWebSocket,
  subscribeTradeWebSocket,
  fetchTopUniversePairs,
  fetchMarketSentiment,
  fetchMultiSymbolCandles,
} from './utils/binance';
import { computeFullIndicatorSet } from './utils/indicators';
import {
  updatePositionsState,
  finalizeClosedTrade,
  validateTradeProposal,
} from './utils/riskManager';
import {
  HARD_GUARDRAILS,
  computeRelativeStrength,
  computeCorrelationMatrix,
  calculateVolatilityPositionSize,
  calculatePortfolioHeat,
  evaluateChallengerPromotion,
  DEFAULT_UNIVERSE,
} from './utils/portfolioMath';
import {
  getStoredBalance,
  saveStoredBalance,
  getStoredPositions,
  saveStoredPositions,
  getStoredJournal,
  saveStoredJournal,
  getStoredStrategyVersions,
  saveStoredStrategyVersions,
  getStoredStrategyMemory,
  saveStoredStrategyMemory,
  getStoredDecisionsFeed,
  saveStoredDecisionsFeed,
  getStoredActivityLogs,
  saveStoredActivityLogs,
  getStoredRiskConfig,
  saveStoredRiskConfig,
  getStoredWatchlist,
  saveStoredWatchlist,
  getStoredLanguage,
  saveStoredLanguage,
  getStoredBotStatus,
  saveStoredBotStatus,
  getStoredTradingMode,
  saveStoredTradingMode,
  getStoredCycleInterval,
  saveStoredCycleInterval,
  getStoredPortfolioPlan,
  saveStoredPortfolioPlan,
  getStoredSupervisorAudits,
  saveStoredSupervisorAudits,
  getStoredSupervisorReports,
  saveStoredSupervisorReports,
  getStoredChallengerStrategy,
  saveStoredChallengerStrategy,
  getStoredTargetAllocations,
  saveStoredTargetAllocations,
  getStoredUniverse,
  saveStoredUniverse,
  syncStateToServer,
  fetchStateFromServer,
  INITIAL_CHAMPION_STRATEGY,
  reconcileStoredBalanceWithJournal,
  STARTING_FUND_CAPITAL,
} from './utils/storage';
import { Language, TRANSLATIONS } from './utils/i18n';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { PortfolioView } from './components/PortfolioView';
import { MarketView } from './components/MarketView';
import { BrainView } from './components/BrainView';
import { SupervisorView } from './components/SupervisorView';
import { JournalView } from './components/JournalView';
import { EvolutionView } from './components/EvolutionView';
import { BacktestView } from './components/BacktestView';
import { ExperimentLabView } from './components/ExperimentLabView';
import { SettingsView } from './components/SettingsView';
import { KillSwitchModal } from './components/KillSwitchModal';
import { LiveModeModal } from './components/LiveModeModal';

export default function App() {
  // Navigation & Preferences
  const [currentTab, setCurrentTab] = useState<string>('dashboard');
  const [language, setLanguage] = useState<Language>(getStoredLanguage());
  const [tradingMode, setTradingMode] = useState<TradingMode>(getStoredTradingMode());
  const [botStatus, setBotStatus] = useState<BotStatus>(getStoredBotStatus());
  const [riskConfig, setRiskConfig] = useState<RiskConfig>(getStoredRiskConfig());
  const [cycleIntervalSec, setCycleIntervalSec] = useState<number>(getStoredCycleInterval());

  // Market & Universe
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [watchlist, setWatchlist] = useState<WatchlistCoin[]>(getStoredWatchlist());
  const [customUniverse, setCustomUniverse] = useState<string[]>(getStoredUniverse());
  const [relativeStrengthList, setRelativeStrengthList] = useState<RelativeStrengthItem[]>([]);
  const [correlationMatrix, setCorrelationMatrix] = useState<CorrelationMatrix | null>(null);
  const [sentiment, setSentiment] = useState<MarketSentiment | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [indicators, setIndicators] = useState<IndicatorSet>(() => computeFullIndicatorSet([]));
  const [orderBook, setOrderBook] = useState<OrderBook>({
    bids: [],
    asks: [],
    imbalance: 0,
    bidVolume: 0,
    askVolume: 0,
  });
  const [recentTrades, setRecentTrades] = useState<PublicTrade[]>([]);
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [dataSource, setDataSource] = useState<DataSourceType>('Connecting...');

  // Portfolio & Multi-Agent State
  const [positions, setPositions] = useState<Position[]>(getStoredPositions());
  const [tradeJournal, setTradeJournal] = useState<TradeRecord[]>(getStoredJournal());
  const [balance, setBalance] = useState<number>(() => {
    const raw = getStoredBalance();
    const journal = getStoredJournal();
    const pos = getStoredPositions();
    return reconcileStoredBalanceWithJournal(journal, pos, raw);
  });
  const [strategyVersions, setStrategyVersions] = useState<StrategyVersion[]>(getStoredStrategyVersions());
  const [strategyMemory, setStrategyMemory] = useState<StrategyMemoryRule[]>(getStoredStrategyMemory());
  const [portfolioPlan, setPortfolioPlan] = useState<PortfolioPlan | null>(getStoredPortfolioPlan());
  const [targetAllocations, setTargetAllocations] = useState<TargetAllocation[]>(getStoredTargetAllocations());
  const [supervisorAudits, setSupervisorAudits] = useState<SupervisorAuditResult[]>(getStoredSupervisorAudits());
  const [supervisorReports, setSupervisorReports] = useState<PerformanceReport[]>(getStoredSupervisorReports());
  const [challengerStrategy, setChallengerStrategy] = useState<ChallengerStrategy | null>(getStoredChallengerStrategy());

  // Feeds & Logs
  const [decisionsFeed, setDecisionsFeed] = useState<AIDecision[]>(getStoredDecisionsFeed());
  const [lastDecision, setLastDecision] = useState<AIDecision | null>(() => {
    const feed = getStoredDecisionsFeed();
    return feed.length > 0 ? feed[0] : null;
  });
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>(getStoredActivityLogs());

  // Cycle & Error State
  const [nextCycleSec, setNextCycleSec] = useState<number>(cycleIntervalSec);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isReviewing, setIsReviewing] = useState<boolean>(false);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [optimizerResult, setOptimizerResult] = useState<OptimizerRunResult | null>(null);
  const [loopError, setLoopError] = useState<string | null>(null);

  // Experiment Lab State (Isolated Paper Accounts + 3-Year Historical Replays)
  const [experiments, setExperiments] = useState<LiveExperimentAccount[]>([]);
  const [supervisorExperimentStats, setSupervisorExperimentStats] = useState<SupervisorExperimentStats | null>(null);
  const [macroRegime, setMacroRegime] = useState<MacroRegimeState | null>(null);
  const [currentFng, setCurrentFng] = useState<number | null>(null);
  const [replaysByFamily, setReplaysByFamily] = useState<Record<string, HistoricalReplayResult>>({});
  const [isLoadingReplays, setIsLoadingReplays] = useState<boolean>(false);
  const [isRunningExpCycle, setIsRunningExpCycle] = useState<boolean>(false);
  const [isStartingAllExps, setIsStartingAllExps] = useState<boolean>(false);
  const [marketIntelligence, setMarketIntelligence] = useState<MarketIntelligenceReport | null>(null);
  const [isRefreshingIntel, setIsRefreshingIntel] = useState<boolean>(false);
  const [geminiStats, setGeminiStats] = useState<GeminiUsageStats | null>(null);

  // Modals
  const [isKillSwitchOpen, setIsKillSwitchOpen] = useState<boolean>(false);
  const [isLiveModalOpen, setIsLiveModalOpen] = useState<boolean>(false);

  const cycleCountRef = useRef<number>(
    activityLogs.length > 0 ? Math.max(...activityLogs.map((l) => l.cycleNumber), 0) : 0
  );
  const hasRunInitialCycle = useRef<boolean>(false);

  // Keep a mutable ref of latest states for async cycle stability
  const latestStateRef = useRef({
    balance,
    positions,
    tradeJournal,
    strategyVersions,
    strategyMemory,
    riskConfig,
    activeSymbol,
    timeframe,
    candles,
    indicators,
    orderBook,
    livePrices,
    botStatus,
    targetAllocations,
    portfolioPlan,
    challengerStrategy,
    relativeStrengthList,
    sentiment,
    correlationMatrix,
    customUniverse,
    supervisorAudits,
  });

  useEffect(() => {
    latestStateRef.current = {
      balance,
      positions,
      tradeJournal,
      strategyVersions,
      strategyMemory,
      riskConfig,
      activeSymbol,
      timeframe,
      candles,
      indicators,
      orderBook,
      livePrices,
      botStatus,
      targetAllocations,
      portfolioPlan,
      challengerStrategy,
      relativeStrengthList,
      sentiment,
      correlationMatrix,
      customUniverse,
      supervisorAudits,
    };
  });

  const isRtl = language === 'ar';

  // Apply HTML RTL/LTR and language attributes
  useEffect(() => {
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
    saveStoredLanguage(language);
  }, [language, isRtl]);

  // Sync state to local storage & server persistence
  useEffect(() => saveStoredBalance(balance), [balance]);
  useEffect(() => saveStoredPositions(positions), [positions]);
  useEffect(() => saveStoredJournal(tradeJournal), [tradeJournal]);
  useEffect(() => saveStoredStrategyVersions(strategyVersions), [strategyVersions]);
  useEffect(() => saveStoredStrategyMemory(strategyMemory), [strategyMemory]);
  useEffect(() => saveStoredDecisionsFeed(decisionsFeed), [decisionsFeed]);
  useEffect(() => saveStoredActivityLogs(activityLogs), [activityLogs]);
  useEffect(() => saveStoredRiskConfig(riskConfig), [riskConfig]);
  useEffect(() => saveStoredWatchlist(watchlist), [watchlist]);
  useEffect(() => saveStoredBotStatus(botStatus), [botStatus]);
  useEffect(() => saveStoredTradingMode(tradingMode), [tradingMode]);
  useEffect(() => saveStoredCycleInterval(cycleIntervalSec), [cycleIntervalSec]);
  useEffect(() => saveStoredPortfolioPlan(portfolioPlan), [portfolioPlan]);
  useEffect(() => saveStoredSupervisorAudits(supervisorAudits), [supervisorAudits]);
  useEffect(() => saveStoredSupervisorReports(supervisorReports), [supervisorReports]);
  useEffect(() => saveStoredChallengerStrategy(challengerStrategy), [challengerStrategy]);
  useEffect(() => saveStoredTargetAllocations(targetAllocations), [targetAllocations]);
  useEffect(() => saveStoredUniverse(customUniverse), [customUniverse]);

  // Clean startup: Ensure no legacy demo trade exists in journal
  useEffect(() => {
    setTradeJournal((prev) => {
      const cleaned = prev.filter(
        (t) =>
          t &&
          t.setupType !== 'Core Accumulation' &&
          !t.id?.startsWith('tr_seed_') &&
          !t.id?.startsWith('seed_')
      );
      if (cleaned.length !== prev.length) {
        saveStoredJournal(cleaned);
      }
      return cleaned;
    });
  }, []);

  // Periodic server persistence sync (every 30 seconds or on major state change)
  useEffect(() => {
    const timer = setTimeout(() => {
      syncStateToServer({
        balance,
        positions,
        tradeJournal,
        strategyVersions,
        strategyMemory,
        portfolioPlan,
        targetAllocations,
        supervisorAudits,
        supervisorReports,
        challengerStrategy,
        riskConfig,
        customUniverse,
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, [
    balance,
    positions,
    tradeJournal,
    strategyVersions,
    strategyMemory,
    portfolioPlan,
    supervisorAudits,
    supervisorReports,
    challengerStrategy,
  ]);

  // Helper to append activity log entry
  const addLog = useCallback(
    (
      step: ActivityLogEntry['step'],
      status: ActivityLogEntry['status'],
      title: string,
      details?: string,
      data?: Record<string, any>,
      agent?: ActivityLogEntry['agent']
    ) => {
      const entry: ActivityLogEntry = {
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: Date.now(),
        cycleNumber: cycleCountRef.current,
        symbol: latestStateRef.current.activeSymbol,
        step,
        status,
        title,
        details,
        data,
        agent,
      };
      setActivityLogs((prev) => [entry, ...prev.slice(0, 149)]);
    },
    []
  );

  // Compute Total Equity & Today's PnL using the exact ground truth formula:
  // Equity must ALWAYS equal 10,000 + sum(realized PnL of journal trades) + unrealized PnL of open positions - fees
  const sumRealizedPnl = tradeJournal.reduce((acc, t) => acc + (t.realizedPnl || 0), 0);
  const unrealizedTotalPnl = positions.reduce((acc, p) => acc + (p.unrealizedPnl || 0), 0);
  const openPositionsFees = positions.reduce(
    (acc, p) =>
      acc +
      p.sizeUsd *
        (p.leverage && p.leverage > 1 ? 0.0005 : riskConfig?.tradingFeeRate || 0.001),
    0
  );
  const equity = Number((STARTING_FUND_CAPITAL + sumRealizedPnl + unrealizedTotalPnl - openPositionsFees).toFixed(2));
  const currentHeat = calculatePortfolioHeat(positions, equity);

  const startOfDay = new Date().setHours(0, 0, 0, 0);
  const todayClosedPnl = tradeJournal
    .filter((t) => t.exitTime >= startOfDay)
    .reduce((acc, t) => acc + t.realizedPnl, 0);
  const todayPnl = Number((todayClosedPnl + unrealizedTotalPnl).toFixed(2));
  const startingDailyEquity = 10000;
  const todayPnlPercent = Number(((todayPnl / startingDailyEquity) * 100).toFixed(2));

  // Startup & Ongoing Accounting Reconciliation Check
  useEffect(() => {
    const lockedInPositions = positions.reduce(
      (acc, p) => acc + (p.marginUsd && p.marginUsd > 0 ? p.marginUsd : p.sizeUsd || 0),
      0
    );
    const expectedCash = Number((STARTING_FUND_CAPITAL + sumRealizedPnl - lockedInPositions - openPositionsFees).toFixed(2));

    if (Math.abs(balance - expectedCash) > 0.05) {
      console.warn(
        `[Accounting Reconciliation Error] Cash mismatch detected! Current balance: $${balance.toFixed(2)}, Expected cash: $${expectedCash.toFixed(2)} (Ground truth: $10,000 initial + realized PnL $${sumRealizedPnl.toFixed(2)} - locked $${lockedInPositions.toFixed(2)} - fees $${openPositionsFees.toFixed(2)}). Auto-correcting cash balance now.`
      );
      addLog(
        'RISK_GUARDRAIL',
        'ERROR',
        `Accounting Discrepancy Auto-Corrected: Cash adjusted from $${balance.toFixed(2)} to $${expectedCash.toFixed(2)}`,
        `Ground truth formula enforced: $10,000 baseline + sum(realized PnL: $${sumRealizedPnl >= 0 ? '+' : ''}$${sumRealizedPnl.toFixed(2)}) - active positions ($${lockedInPositions.toFixed(2)}). Stale balance from deleted trades removed.`,
        { oldBalance: balance, newBalance: expectedCash, sumRealizedPnl },
        'SYSTEM'
      );
      setBalance(expectedCash);
      saveStoredBalance(expectedCash);
    }
  }, [sumRealizedPnl, positions, balance, openPositionsFees, addLog]);

  // 1. Initial Server State Hydration (survives browser reload)
  useEffect(() => {
    let isMounted = true;
    async function loadServerState() {
      const remote = await fetchStateFromServer();
      if (remote && isMounted) {
        if (Array.isArray(remote.tradeJournal) && remote.tradeJournal.length > 0) {
          setTradeJournal((prev) => {
            if (prev.length === 0) {
              saveStoredJournal(remote.tradeJournal);
              return remote.tradeJournal;
            }
            return prev;
          });
        }
        if (Array.isArray(remote.positions) && remote.positions.length > 0) {
          setPositions(remote.positions);
          saveStoredPositions(remote.positions);
        }
        if (remote.balance !== undefined) {
          const currentJ = (Array.isArray(remote.tradeJournal) && remote.tradeJournal.length > 0)
            ? remote.tradeJournal
            : getStoredJournal();
          const currentP = (Array.isArray(remote.positions) && remote.positions.length > 0)
            ? remote.positions
            : getStoredPositions();
          const reconciled = reconcileStoredBalanceWithJournal(currentJ, currentP, remote.balance);
          setBalance(reconciled);
        }
        if (remote.portfolioPlan) setPortfolioPlan(remote.portfolioPlan);
        if (remote.supervisorAudits?.length > 0) setSupervisorAudits(remote.supervisorAudits);
        if (remote.supervisorReports?.length > 0) setSupervisorReports(remote.supervisorReports);
        if (remote.optimizerResult) setOptimizerResult(remote.optimizerResult);
        if (Array.isArray(remote.experiments)) setExperiments(remote.experiments);
        if (remote.supervisorExperimentStats) setSupervisorExperimentStats(remote.supervisorExperimentStats);
        if (remote.macroRegime) setMacroRegime(remote.macroRegime);
        if (remote.marketIntelligence) setMarketIntelligence(remote.marketIntelligence);
        if (remote.geminiStats) setGeminiStats(remote.geminiStats);
      }
    }
    loadServerState();
    return () => {
      isMounted = false;
    };
  }, []);

  // Fetch latest optimizer result
  const fetchOptimizerResult = useCallback(async () => {
    try {
      const res = await fetch('/api/optimizer/latest');
      const data = await res.json();
      if (data.success && data.result) {
        setOptimizerResult(data.result);
      }
      if (data.isOptimizing !== undefined) {
        setIsOptimizing(data.isOptimizing);
      }
    } catch {}
  }, []);

  // Run Strategy Optimizer
  const handleRunOptimizer = useCallback(async () => {
    setIsOptimizing(true);
    setLoopError(null);
    try {
      const res = await fetch('/api/optimizer/run', { method: 'POST' });
      const data = await res.json();
      if (data.success && data.result) {
        setOptimizerResult(data.result);
      } else if (!data.success) {
        setLoopError(data.error || 'Optimizer failed');
      }
      await syncWithServerState();
    } catch (e: any) {
      setLoopError(e.message || 'Optimizer error');
    } finally {
      setIsOptimizing(false);
    }
  }, []);

  // Periodic Optimizer Result Sync
  useEffect(() => {
    fetchOptimizerResult();
    const timer = setInterval(() => {
      fetchOptimizerResult();
    }, 15000);
    return () => clearInterval(timer);
  }, [fetchOptimizerResult]);

  // Experiment Lab API Helpers
  const fetchExperiments = useCallback(async () => {
    try {
      const res = await fetch('/api/experiments');
      const data = await res.json();
      if (data.success) {
        if (Array.isArray(data.experiments)) setExperiments(data.experiments);
        if (data.supervisorExperimentStats !== undefined) {
          setSupervisorExperimentStats(data.supervisorExperimentStats);
        }
        if (data.macroRegime !== undefined) setMacroRegime(data.macroRegime);
        if (data.currentFng !== undefined) setCurrentFng(data.currentFng);
      }
    } catch {}
  }, []);

  const fetchReplays = useCallback(async () => {
    setIsLoadingReplays(true);
    try {
      const res = await fetch('/api/experiments/replay');
      const data = await res.json();
      if (data.success && data.replays) {
        setReplaysByFamily(data.replays);
      } else if (!data.success) {
        setLoopError(data.error || 'Failed to build 3-year historical replays');
      }
    } catch (e: any) {
      setLoopError(e.message || 'Replay fetch failed');
    } finally {
      setIsLoadingReplays(false);
    }
  }, []);

  const handleStartAllExperiments = useCallback(async () => {
    setIsStartingAllExps(true);
    setLoopError(null);
    try {
      const res = await fetch('/api/experiments/start-all', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (Array.isArray(data.experiments)) setExperiments(data.experiments);
        if (data.supervisorExperimentStats !== undefined) {
          setSupervisorExperimentStats(data.supervisorExperimentStats);
        }
        if (data.macroRegime !== undefined) setMacroRegime(data.macroRegime);
        if (data.currentFng !== undefined) setCurrentFng(data.currentFng);
      } else {
        setLoopError(data.error || 'Failed to start all experiments');
      }
    } catch (e: any) {
      setLoopError(e.message || 'Start all experiments failed');
    } finally {
      setIsStartingAllExps(false);
    }
  }, []);

  const handleRunExperimentCycle = useCallback(async () => {
    setIsRunningExpCycle(true);
    setLoopError(null);
    try {
      const res = await fetch('/api/experiments/run-cycle', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (Array.isArray(data.experiments)) setExperiments(data.experiments);
        if (data.supervisorExperimentStats !== undefined) {
          setSupervisorExperimentStats(data.supervisorExperimentStats);
        }
        if (data.macroRegime !== undefined) setMacroRegime(data.macroRegime);
        if (data.currentFng !== undefined) setCurrentFng(data.currentFng);
      } else {
        setLoopError(data.error || 'Experiment cycle failed');
      }
    } catch (e: any) {
      setLoopError(e.message || 'Experiment cycle error');
    } finally {
      setIsRunningExpCycle(false);
    }
  }, []);

  const handleResetExperiment = useCallback(async (id: string) => {
    try {
      const res = await fetch('/api/experiments/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (data.success) {
        if (Array.isArray(data.experiments)) setExperiments(data.experiments);
        if (data.supervisorExperimentStats !== undefined) {
          setSupervisorExperimentStats(data.supervisorExperimentStats);
        }
      }
    } catch (e: any) {
      setLoopError(e.message || 'Reset experiment failed');
    }
  }, []);

  const handleToggleExpRegime = useCallback(async (id: string, enabled: boolean) => {
    try {
      const res = await fetch('/api/experiments/toggle-regime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, enabled }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.experiments)) {
        setExperiments(data.experiments);
      }
    } catch (e: any) {
      setLoopError(e.message || 'Toggle regime filter failed');
    }
  }, []);

  const handleRefreshIntel = useCallback(async () => {
    setIsRefreshingIntel(true);
    try {
      const res = await fetch('/api/market-intelligence/refresh', { method: 'POST' });
      const data = await res.json();
      if (data.success && data.report) {
        setMarketIntelligence(data.report);
      } else if (!data.success) {
        setLoopError(data.error || 'Market intelligence refresh failed');
      }
    } catch (e: any) {
      setLoopError(e.message || 'Market intelligence error');
    } finally {
      setIsRefreshingIntel(false);
    }
  }, []);

  const handleToggleExpStatus = useCallback(async (id: string) => {
    try {
      const res = await fetch('/api/experiments/toggle-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.experiments)) {
        setExperiments(data.experiments);
      }
    } catch (e: any) {
      setLoopError(e.message || 'Toggle experiment status failed');
    }
  }, []);

  // Poll live paper experiments every 15s and lazy-load 3-year replays on Experiment Lab open
  useEffect(() => {
    fetchExperiments();
    const timer = setInterval(fetchExperiments, 15000);
    return () => clearInterval(timer);
  }, [fetchExperiments]);

  useEffect(() => {
    if (currentTab === 'experiments' && Object.keys(replaysByFamily).length === 0 && !isLoadingReplays) {
      fetchReplays();
    }
  }, [currentTab, replaysByFamily, isLoadingReplays, fetchReplays]);

  // 2. Load Candles & Quantitative TA for active symbol
  const loadCandlesAndIndicators = useCallback(async () => {
    try {
      const { candles: fetchedCandles, source } = await fetchKlines(activeSymbol, timeframe, 150);
      if (fetchedCandles.length > 0) {
        setCandles(fetchedCandles);
        const computed = computeFullIndicatorSet(fetchedCandles);
        setIndicators(computed);
        setDataSource(source);
        const latestPrice = fetchedCandles[fetchedCandles.length - 1].close;
        setLivePrices((prev) => ({ ...prev, [activeSymbol]: latestPrice }));
      }
    } catch (e: any) {
      console.warn('Failed to load klines:', e.message);
      setLoopError(e.message || 'Failed to fetch real market candles');
    }
  }, [activeSymbol, timeframe]);

  useEffect(() => {
    loadCandlesAndIndicators();
  }, [loadCandlesAndIndicators]);

  // 3. Load Market Universe, Relative Strength, and Sentiment
  const loadMarketIntelligence = useCallback(async () => {
    try {
      // 1. Fetch top pairs by 24h volume
      const topPairs = await fetchTopUniversePairs();
      if (topPairs.length > 0) {
        const rsItems = computeRelativeStrength(topPairs);
        setRelativeStrengthList(rsItems);

        // Update watchlist prices with safe numeric fallbacks
        setWatchlist((prev) =>
          prev.map((coin) => {
            const found = topPairs.find((tp) => tp.symbol === coin.symbol);
            if (found) {
              return {
                ...coin,
                price: found.price ?? coin.price ?? 0,
                change24h: found.change24h ?? coin.change24h ?? 0,
                high24h: found.high24h ?? coin.high24h ?? 0,
                low24h: found.low24h ?? coin.low24h ?? 0,
                volume24h: found.volume24h ?? coin.volume24h ?? 0,
              };
            }
            return {
              ...coin,
              price: coin.price ?? 0,
              change24h: coin.change24h ?? 0,
              high24h: coin.high24h ?? 0,
              low24h: coin.low24h ?? 0,
              volume24h: coin.volume24h ?? 0,
            };
          })
        );
      }

      // 2. Fetch Sentiment & Funding rates
      const mktSentiment = await fetchMarketSentiment();
      setSentiment(mktSentiment);

      // 3. Multi-asset candle fetch for correlation matrix
      const holdingSymbols = [
        'BTCUSDT',
        'ETHUSDT',
        'SOLUSDT',
        ...positions.map((p) => p.symbol),
      ].filter((v, i, a) => a.indexOf(v) === i);

      const multiCandles = await fetchMultiSymbolCandles(holdingSymbols, '1h', 35);
      const corrMat = computeCorrelationMatrix(multiCandles);
      setCorrelationMatrix(corrMat);
    } catch (e) {
      console.warn('Market intelligence fetch failed:', e);
    }
  }, [positions]);

  useEffect(() => {
    loadMarketIntelligence();
    const interval = setInterval(loadMarketIntelligence, 60000); // refresh every minute
    return () => clearInterval(interval);
  }, [loadMarketIntelligence]);

  // 4. Fetch Order Book Depth & Ticker for activeSymbol
  useEffect(() => {
    let isMounted = true;
    const fetchMarketData = async () => {
      try {
        const depth = await fetchDepth(activeSymbol, 20);
        if (isMounted && depth.bids.length > 0) setOrderBook(depth);

        const ticker = await fetch24hTicker(activeSymbol);
        if (ticker && isMounted) {
          setLivePrices((prev) => ({ ...prev, [activeSymbol]: ticker.price }));
        }
      } catch {}
    };

    fetchMarketData();
    const interval = setInterval(fetchMarketData, 5000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [activeSymbol]);

  // 5. Binance WebSockets (Kline updates & Live Trades)
  useEffect(() => {
    const unsubKline = subscribeKlineWebSocket(activeSymbol, timeframe, (newCandle) => {
      setCandles((prev) => {
        if (prev.length === 0) return [newCandle];
        const last = prev[prev.length - 1];
        if (last.time === newCandle.time) {
          return [...prev.slice(0, -1), newCandle];
        } else if (newCandle.time > last.time) {
          return [...prev.slice(-149), newCandle];
        }
        return prev;
      });
      setLivePrices((prev) => ({ ...prev, [activeSymbol]: newCandle.close }));
    });

    const unsubTrades = subscribeTradeWebSocket(activeSymbol, (trade) => {
      setRecentTrades((prev) => [trade, ...prev.slice(0, 25)]);
      setLivePrices((prev) => ({ ...prev, [activeSymbol]: trade.price }));
    });

    return () => {
      unsubKline();
      unsubTrades();
    };
  }, [activeSymbol, timeframe]);

  // -------------------------------------------------------------
  // SERVER-AUTHORITATIVE STATE SYNCHRONIZATION
  // -------------------------------------------------------------
  const syncWithServerState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (res.ok) {
        const json = await res.json();
        const data = json.data;
        if (data) {
          if (typeof data.balance === 'number') setBalance(data.balance);
          if (Array.isArray(data.positions)) setPositions(data.positions);
          if (Array.isArray(data.tradeJournal)) setTradeJournal(data.tradeJournal);
          if (Array.isArray(data.strategyVersions) && data.strategyVersions.length > 0) {
            setStrategyVersions(data.strategyVersions);
          }
          if (Array.isArray(data.strategyMemory)) setStrategyMemory(data.strategyMemory);
          if (data.portfolioPlan !== undefined) setPortfolioPlan(data.portfolioPlan);
          if (Array.isArray(data.targetAllocations)) setTargetAllocations(data.targetAllocations);
          if (Array.isArray(data.supervisorAudits)) setSupervisorAudits(data.supervisorAudits);
          if (Array.isArray(data.supervisorReports)) setSupervisorReports(data.supervisorReports);
          if (data.challengerStrategy !== undefined) setChallengerStrategy(data.challengerStrategy);
          if (Array.isArray(data.decisionsFeed) && data.decisionsFeed.length > 0) {
            setDecisionsFeed(data.decisionsFeed);
            setLastDecision(data.decisionsFeed[0]);
          }
          if (Array.isArray(data.activityLogs)) setActivityLogs(data.activityLogs);
          if (data.botStatus) setBotStatus(data.botStatus);
          if (typeof data.nextCycleSec === 'number') setNextCycleSec(data.nextCycleSec);
          if (data.isAnalyzing !== undefined) setIsAnalyzing(data.isAnalyzing);
          if (data.isReviewing !== undefined) setIsReviewing(data.isReviewing);
          if (data.loopError !== undefined) setLoopError(data.loopError);
          if (data.livePrices) setLivePrices((prev) => ({ ...prev, ...data.livePrices }));
          if (data.marketIntelligence !== undefined) setMarketIntelligence(data.marketIntelligence);
          if (data.macroRegime !== undefined) setMacroRegime(data.macroRegime);
          if (data.geminiStats !== undefined) setGeminiStats(data.geminiStats);
        }
      }
    } catch {}
  }, []);

  // Continuous background poll every 2.5 seconds
  useEffect(() => {
    syncWithServerState();
    const interval = setInterval(syncWithServerState, 2500);
    return () => clearInterval(interval);
  }, [syncWithServerState]);

  // Dispatch Bot Status changes to Server
  const handleSetBotStatus = async (newStatus: BotStatus) => {
    setBotStatus(newStatus);
    try {
      if (newStatus === 'RUNNING') {
        await fetch('/api/bot/start', { method: 'POST' });
      } else if (newStatus === 'PAUSED') {
        await fetch('/api/bot/pause', { method: 'POST' });
      } else if (newStatus === 'EMERGENCY_STOP') {
        await fetch('/api/bot/kill', { method: 'POST' });
      }
      await syncWithServerState();
    } catch (e: any) {
      console.warn('Failed to dispatch bot status to server:', e);
    }
  };

  // Run Cycle Immediately on Server ("Run analysis now")
  const runAutonomousCycle = useCallback(
    async (_targetCoin?: string) => {
      setIsAnalyzing(true);
      setLoopError(null);
      try {
        const res = await fetch('/api/bot/run-cycle', { method: 'POST' });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (res.status !== 409) setLoopError(err.message || 'Failed to start cycle');
        }
        await syncWithServerState();
      } catch (err: any) {
        setLoopError(err.message || 'Error dispatching cycle');
      }
    },
    [syncWithServerState]
  );

  // Emergency Kill Switch
  const executeKillSwitch = async () => {
    try {
      const res = await fetch('/api/bot/kill', { method: 'POST' });
      if (res.ok) {
        const json = await res.json();
        setBotStatus(json.botStatus || 'EMERGENCY_STOP');
        if (typeof json.balance === 'number') setBalance(json.balance);
        setPositions([]);
      }
      await syncWithServerState();
    } catch (e: any) {
      setLoopError(e.message);
    }
    setIsKillSwitchOpen(false);
  };

  // Close Single Position
  const closeSinglePosition = async (id: string) => {
    try {
      const res = await fetch('/api/bot/close-position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        await syncWithServerState();
      }
    } catch (e: any) {
      setLoopError(e.message);
    }
  };

  // Run Supervisor 12h Review ("Run review now")
  const handlePeriodicReview = async () => {
    setIsReviewing(true);
    setLoopError(null);
    try {
      const res = await fetch('/api/bot/run-review', { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (res.status !== 409) setLoopError(err.message || 'Review failed');
      }
      await syncWithServerState();
    } catch (e: any) {
      setLoopError(e.message);
    }
  };

  // Safe Challenger Promotion
  const handlePromoteChallenger = async () => {
    try {
      const res = await fetch('/api/bot/promote-challenger', { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setLoopError(err.error || 'Promotion evaluation failed');
      }
      await syncWithServerState();
    } catch (e: any) {
      setLoopError(e.message);
    }
  };

  // Rollback Strategy Version
  const handleRollback = async (version: string) => {
    try {
      const res = await fetch('/api/bot/rollback-strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      if (res.ok) {
        await syncWithServerState();
      }
    } catch (e: any) {
      setLoopError(e.message);
    }
  };

  // Reset Paper Account
  const handleResetPaperAccount = async () => {
    try {
      const res = await fetch('/api/bot/reset-account', { method: 'POST' });
      if (res.ok) {
        setBalance(10000.0);
        setPositions([]);
        setTradeJournal([]);
        setDecisionsFeed([]);
        setActivityLogs([]);
        setSupervisorAudits([]);
        setSupervisorReports([]);
        setChallengerStrategy(null);
        setLoopError(null);
      }
      await syncWithServerState();
    } catch (e: any) {
      setLoopError(e.message);
    }
  };

  const championStrategy = strategyVersions.find((v) => v.isActive) || INITIAL_CHAMPION_STRATEGY;

  return (
    <div className="min-h-screen bg-[#06080e] text-neutral-100 flex flex-col font-sans selection:bg-indigo-500/30 selection:text-indigo-200">
      {/* Top Header */}
      <Header
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        tradingMode={tradingMode}
        setTradingMode={setTradingMode}
        botStatus={botStatus}
        setBotStatus={handleSetBotStatus}
        equity={equity}
        todayPnl={todayPnl}
        todayPnlPercent={todayPnlPercent}
        nextCycleSec={nextCycleSec}
        onTriggerNow={() => runAutonomousCycle(activeSymbol)}
        isTriggering={isAnalyzing}
        onOpenKillSwitch={() => setIsKillSwitchOpen(true)}
        onOpenLiveModeModal={() => setIsLiveModalOpen(true)}
        dataSource={dataSource}
        language={language}
        setLanguage={setLanguage}
        isRtl={isRtl}
      />

      {/* Main Viewport */}
      <main className="flex-1 max-w-[1920px] w-full mx-auto p-3 sm:p-5">
        {currentTab === 'dashboard' && (
          <DashboardView
            equity={equity}
            todayPnl={todayPnl}
            todayPnlPercent={todayPnlPercent}
            botStatus={botStatus}
            setBotStatus={handleSetBotStatus}
            positions={positions}
            trades={tradeJournal}
            lastDecision={lastDecision}
            portfolioPlan={portfolioPlan}
            latestAudit={supervisorAudits[0] || null}
            portfolioHeat={currentHeat}
            watchlist={watchlist}
            activityLogs={activityLogs}
            onClearLogs={() => setActivityLogs([])}
            loopError={loopError}
            onDismissError={() => setLoopError(null)}
            onSelectCoin={(sym) => {
              setActiveSymbol(sym);
              setCurrentTab('market');
            }}
            onClosePosition={closeSinglePosition}
            onOpenKillSwitch={() => setIsKillSwitchOpen(true)}
            onTriggerAiNow={() => runAutonomousCycle(activeSymbol)}
            isAnalyzing={isAnalyzing}
            language={language}
            macroRegime={macroRegime}
            marketIntelligence={marketIntelligence}
            isRefreshingIntel={isRefreshingIntel}
            onRefreshIntel={handleRefreshIntel}
          />
        )}

        {currentTab === 'portfolio' && (
          <PortfolioView
            balance={balance}
            equity={equity}
            positions={positions}
            targetAllocations={targetAllocations}
            portfolioPlan={portfolioPlan}
            correlationMatrix={correlationMatrix}
            riskConfig={riskConfig}
            livePrices={livePrices}
            onClosePosition={closeSinglePosition}
            language={language}
          />
        )}

        {currentTab === 'market' && (
          <MarketView
            symbol={activeSymbol}
            setSymbol={setActiveSymbol}
            timeframe={timeframe}
            setTimeframe={setTimeframe}
            candles={candles}
            indicators={indicators}
            orderBook={orderBook}
            trades={recentTrades}
            currentPrice={livePrices[activeSymbol] || candles[candles.length - 1]?.close || 0}
            watchlist={watchlist}
            relativeStrengthList={relativeStrengthList}
            sentiment={sentiment}
            activePositions={positions}
            tradeRecords={tradeJournal}
            onTriggerAiAnalysis={() => runAutonomousCycle(activeSymbol)}
            isAnalyzing={isAnalyzing}
            dataSource={dataSource}
            language={language}
          />
        )}

        {currentTab === 'brain' && (
          <BrainView
            decisionsFeed={decisionsFeed}
            portfolioPlan={portfolioPlan}
            supervisorAudits={supervisorAudits}
            strategyMemory={strategyMemory}
            currentStrategy={championStrategy}
            activePositions={positions}
            equity={equity}
            todayPnl={todayPnl}
            activeSymbol={activeSymbol}
            activityLogs={activityLogs}
            onClearLogs={() => setActivityLogs([])}
            onTriggerNow={() => runAutonomousCycle(activeSymbol)}
            isAnalyzing={isAnalyzing}
            language={language}
          />
        )}

        {currentTab === 'supervisor' && (
          <SupervisorView
            supervisorAudits={supervisorAudits}
            latestReport={supervisorReports[0] || null}
            challengerStrategy={challengerStrategy}
            championStrategy={championStrategy}
            allVersions={strategyVersions}
            tradeJournal={tradeJournal}
            strategyMemory={strategyMemory}
            isRunningReview={isReviewing}
            onRunPeriodicReview={handlePeriodicReview}
            onPromoteChallenger={handlePromoteChallenger}
            onRollbackVersion={handleRollback}
            optimizerResult={optimizerResult}
            isRunningOptimizer={isOptimizing}
            onRunOptimizer={handleRunOptimizer}
            supervisorExperimentStats={supervisorExperimentStats}
            language={language}
          />
        )}

        {currentTab === 'journal' && (
          <JournalView
            trades={tradeJournal}
            language={language}
          />
        )}

        {currentTab === 'evolution' && (
          <SupervisorView
            supervisorAudits={supervisorAudits}
            latestReport={supervisorReports[0] || null}
            challengerStrategy={challengerStrategy}
            championStrategy={championStrategy}
            allVersions={strategyVersions}
            tradeJournal={tradeJournal}
            strategyMemory={strategyMemory}
            isRunningReview={isReviewing}
            onRunPeriodicReview={handlePeriodicReview}
            onPromoteChallenger={handlePromoteChallenger}
            onRollbackVersion={handleRollback}
            optimizerResult={optimizerResult}
            isRunningOptimizer={isOptimizing}
            onRunOptimizer={handleRunOptimizer}
            supervisorExperimentStats={supervisorExperimentStats}
            language={language}
          />
        )}

        {currentTab === 'experiments' && (
          <ExperimentLabView
            experiments={experiments}
            supervisorExperimentStats={supervisorExperimentStats}
            macroRegime={macroRegime}
            currentFng={currentFng}
            mainFundBalance={equity}
            replaysByFamily={replaysByFamily}
            isLoadingReplays={isLoadingReplays}
            isRunningCycle={isRunningExpCycle}
            isStartingAll={isStartingAllExps}
            onFetchReplays={fetchReplays}
            onStartAllExperiments={handleStartAllExperiments}
            onRunCycleNow={handleRunExperimentCycle}
            onResetExperiment={handleResetExperiment}
            onToggleRegimeFilter={handleToggleExpRegime}
            onToggleStatus={handleToggleExpStatus}
            language={language}
          />
        )}

        {currentTab === 'backtest' && (
          <BacktestView
            strategyVersions={strategyVersions}
            language={language}
          />
        )}

        {currentTab === 'settings' && (
          <SettingsView
            riskConfig={riskConfig}
            setRiskConfig={setRiskConfig}
            cycleIntervalSec={cycleIntervalSec}
            setCycleIntervalSec={setCycleIntervalSec}
            watchlist={watchlist}
            setWatchlist={setWatchlist}
            onResetPaperAccount={handleResetPaperAccount}
            geminiStats={geminiStats}
            language={language}
          />
        )}
      </main>

      {/* Emergency Kill Switch Modal */}
      <KillSwitchModal
        isOpen={isKillSwitchOpen}
        onClose={() => setIsKillSwitchOpen(false)}
        onConfirm={executeKillSwitch}
        positions={positions}
        language={language}
      />

      {/* Live Mode Safety Modal */}
      <LiveModeModal
        isOpen={isLiveModalOpen}
        onClose={() => setIsLiveModalOpen(false)}
        onConfirmLive={() => setTradingMode('LIVE')}
        paperNetPnl={todayPnl}
        language={language}
      />
    </div>
  );
}
