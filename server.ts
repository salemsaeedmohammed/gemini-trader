import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  Position,
  TradeRecord,
  StrategyVersion,
  StrategyMemoryRule,
  RiskConfig,
  BotStatus,
  AIDecision,
  ActivityLogEntry,
  Candle,
  PortfolioPlan,
  TargetAllocation,
  SupervisorAuditResult,
  PerformanceReport,
  ChallengerStrategy,
  RelativeStrengthItem,
  CorrelationMatrix,
  MarketSentiment,
  PortfolioOrder,
  Timeframe,
  MacroRegimeState,
  BacktestResult,
  OptimizerRunResult,
  OptimizerCandidate,
  HistoricalFngPoint,
  CustomStrategyRuleSpec,
  RejectedStrategyProposal,
  LiveExperimentAccount,
  HistoricalReplayResult,
  SupervisorExperimentStats,
  FundingRatePoint,
  MarketIntelligenceReport,
  MarketIntelligenceSource,
  GeminiUsageStats,
} from './src/types/trading.ts';
import {
  runMultiFamilyStrategyOptimizer,
  validateCustomStrategySpec,
  generateHistoricalReplay,
  buildIndicatorCache,
  FAMILY_LABELS,
} from './src/utils/strategyOptimizer.ts';
import {
  syncExperimentsWithOptimizer,
  resetExperimentAccount,
  monitorExperimentPositions,
  catchUpExperimentPositions,
  evaluateExperimentCycle,
  computeSupervisorExperimentStats,
  settleFundingForPositions,
  EXPERIMENT_UNIVERSE,
} from './src/utils/experimentEngine.ts';
import { computeFullIndicatorSet } from './src/utils/indicators.ts';
import {
  updatePositionsState,
  replayPositionAgainstCandles,
  finalizeClosedTrade,
  checkSymbolCooldown,
  getConsecutiveLossMultiplier,
} from './src/utils/riskManager.ts';
import {
  runInstitutionalBacktest,
  calculateEma,
  calculateAtr,
} from './src/utils/backtestEngine.ts';
import {
  HARD_GUARDRAILS,
  DEFAULT_UNIVERSE,
  computeRelativeStrength,
  computeCorrelationMatrix,
  calculateVolatilityPositionSize,
  calculatePortfolioHeat,
  evaluateChallengerPromotion,
  getConvictionRiskPercent,
  computeTradesPerformance,
  calculateLiquidationPrice,
} from './src/utils/portfolioMath.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.basename(__dirname) === 'dist' ? path.resolve(__dirname, '..') : __dirname;

const app = express();
const port = Number(process.env.PORT) || 3000;

function safeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// Protect all pages and /api/* routes with HTTP Basic Auth when DASHBOARD_PASSWORD is set (or in production).
// /api/health stays public with no data.
app.use((req: Request, res: Response, next) => {
  if (req.path === '/api/health') {
    return next();
  }

  const requiredPassword = process.env.DASHBOARD_PASSWORD?.trim();
  if (!requiredPassword) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(503).send('Server misconfigured: DASHBOARD_PASSWORD is not set.');
    }
    return next();
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const sepIdx = decoded.indexOf(':');
      if (sepIdx !== -1) {
        const user = decoded.slice(0, sepIdx);
        const pass = decoded.slice(sepIdx + 1);
        if (safeEqualString(user, 'admin') && safeEqualString(pass, requiredPassword)) {
          return next();
        }
      }
    } catch {}
  }

  res.setHeader('WWW-Authenticate', 'Basic realm="Gemini Crypto Trader", charset="UTF-8"');
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  return res.status(401).send('Authentication required');
});

app.use(express.json({ limit: '10mb' }));

// Ensure server state directory exists
const DATA_DIR = path.resolve(APP_ROOT, 'data');
const SEED_DATA_DIR = path.resolve(APP_ROOT, 'seed-data');
const DIST_DIR = path.resolve(APP_ROOT, 'dist');
const STATE_FILE = path.resolve(DATA_DIR, 'portfolio_state.json');
const REPLAY_CACHE_FILE = path.resolve(DATA_DIR, 'replay_cache.json');
const KLINES_1H_CACHE_FILE = path.resolve(DATA_DIR, 'klines_1h_cache.json');
const FUNDING_CACHE_FILE = path.resolve(DATA_DIR, 'funding_cache.json');
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Could not create data directory, using memory fallback:', e);
}

// Initialize GoogleGenAI SDK
const apiKey = process.env.GEMINI_API_KEY;
let ai: GoogleGenAI | null = null;
if (apiKey) {
  ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Model hierarchies (active models per gemini-api skill)
const SUPERVISOR_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
const PM_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

const MAX_GEMINI_CALLS_PER_HOUR = 10;
const geminiResponseCache = new Map<
  string,
  { text: string; modelUsed: string; candidates?: any; expiresAt: number }
>();

function getUtcDateString(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function createDefaultGeminiStats(now = Date.now()): GeminiUsageStats {
  return {
    todayDate: getUtcDateString(now),
    callsToday: 0,
    callsLastHour: 0,
    maxCallsPerHour: MAX_GEMINI_CALLS_PER_HOUR,
    cachedHitsToday: 0,
    lastError: null,
    lastErrorAt: null,
    lastSuccessAt: null,
    lastModelUsed: null,
  };
}

function syncGeminiStatsState(state: any, now = Date.now()): GeminiUsageStats {
  if (!state) return createDefaultGeminiStats(now);
  const today = getUtcDateString(now);
  const cutoff = now - 3600 * 1000;
  const timestamps: number[] = Array.isArray(state.geminiCallTimestamps)
    ? state.geminiCallTimestamps.filter((t: any) => typeof t === 'number' && t > cutoff)
    : [];
  state.geminiCallTimestamps = timestamps;

  if (!state.geminiStats || typeof state.geminiStats !== 'object') {
    state.geminiStats = createDefaultGeminiStats(now);
  }
  if (state.geminiStats.todayDate !== today) {
    state.geminiStats.todayDate = today;
    state.geminiStats.callsToday = 0;
    state.geminiStats.cachedHitsToday = 0;
  }
  state.geminiStats.callsLastHour = timestamps.length;
  state.geminiStats.maxCallsPerHour = MAX_GEMINI_CALLS_PER_HOUR;
  return state.geminiStats;
}

function isRetryableGeminiError(err: any): boolean {
  const msg = String(err?.message || err || '').toUpperCase();
  const status = Number(err?.status || err?.code || 0);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET')
  );
}

function formatGeminiError(err: any): string {
  const raw = String(err?.message || err || 'Unknown Gemini error');
  return raw.replace(/\s+/g, ' ').slice(0, 220);
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateWithFallback(
  params: { contents: any; config: any },
  candidateModels: string[] = PM_MODELS,
  options?: { cacheKey?: string; cacheTtlMs?: number; callerTag?: string }
): Promise<{ res: { text: string; candidates?: any }; modelUsed: string; cached?: boolean }> {
  const now = Date.now();
  const stats = serverState ? syncGeminiStatsState(serverState, now) : null;

  if (options?.cacheKey) {
    const cached = geminiResponseCache.get(options.cacheKey);
    if (cached && cached.expiresAt > now) {
      if (stats) {
        stats.cachedHitsToday += 1;
      }
      console.log(`[Gemini] Cache hit for ${options.callerTag || options.cacheKey}`);
      return {
        res: { text: cached.text, candidates: cached.candidates },
        modelUsed: cached.modelUsed,
        cached: true,
      };
    }
  }

  if (!ai) {
    const errMsg = 'GEMINI_API_KEY is not configured on the server.';
    if (stats) {
      stats.lastError = errMsg;
      stats.lastErrorAt = now;
      persistStateToDisk();
    }
    throw new Error(errMsg);
  }

  let lastError: any = null;

  for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
    const model = candidateModels[mIdx];
    const maxAttempts = mIdx === 0 ? 3 : 1; // 2 retries with backoff on primary, 1 fallback attempt

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const attemptNow = Date.now();
      const liveStats = serverState ? syncGeminiStatsState(serverState, attemptNow) : null;
      if (liveStats && liveStats.callsLastHour >= MAX_GEMINI_CALLS_PER_HOUR) {
        const limitMsg = `Gemini hourly rate limit reached (${liveStats.callsLastHour}/${MAX_GEMINI_CALLS_PER_HOUR} calls/hr)`;
        liveStats.lastError = limitMsg;
        liveStats.lastErrorAt = attemptNow;
        persistStateToDisk();
        throw new Error(limitMsg);
      }

      if (serverState && liveStats) {
        serverState.geminiCallTimestamps.push(attemptNow);
        liveStats.callsToday += 1;
        liveStats.callsLastHour = serverState.geminiCallTimestamps.length;
      }

      try {
        console.log(
          `[Gemini] Calling ${model} (attempt ${attempt + 1}/${maxAttempts}${options?.callerTag ? `, ${options.callerTag}` : ''})...`
        );
        const res = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: params.config,
        });
        if (res && res.text) {
          console.log(`[Gemini] SUCCESS with ${model}`);
          if (liveStats) {
            liveStats.lastSuccessAt = Date.now();
            liveStats.lastModelUsed = model;
          }
          if (options?.cacheKey && options?.cacheTtlMs && options.cacheTtlMs > 0) {
            geminiResponseCache.set(options.cacheKey, {
              text: res.text,
              modelUsed: model,
              candidates: (res as any).candidates,
              expiresAt: Date.now() + options.cacheTtlMs,
            });
          }
          persistStateToDisk();
          return { res: { text: res.text, candidates: (res as any).candidates }, modelUsed: model };
        }
        lastError = new Error(`Empty response from ${model}`);
        break;
      } catch (err: any) {
        lastError = err;
        const shortMsg = formatGeminiError(err);
        console.warn(`[Gemini] Model ${model} attempt ${attempt + 1} failed: ${shortMsg}`);
        if (liveStats) {
          liveStats.lastError = shortMsg;
          liveStats.lastErrorAt = Date.now();
        }
        if (isRetryableGeminiError(err) && attempt < maxAttempts - 1) {
          const delayMs = 1500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
          await sleepMs(delayMs);
          continue;
        }
        break;
      }
    }
  }

  persistStateToDisk();
  throw lastError || new Error('All Gemini candidate models failed to respond.');
}

// System Instructions
const TRADER_PM_SYSTEM_INSTRUCTION = `You are a quantitative trend-following crypto portfolio manager running a multi-asset fund. You manage a PORTFOLIO, not single trades. You NEVER buy dips in downtrends and NEVER hold core accumulation positions. You only trade in the direction of the confirmed macro regime. You only buy assets with positive 30-day relative strength vs BTC and where price is strictly above the 4h EMA50, and 4h EMA50 is above EMA200. You enter strictly on: (a) pullback to 4h EMA21 with a bullish confirmation close, or (b) breakout above a 20-bar high with volume > 1.5x average volume. When the macro regime is RISK_OFF (BTC daily close < EMA200 or 4h EMA50 < EMA200), you execute ZERO long entries and remain 100% in USDT cash reserve. You size positions using 4h ATR volatility, enforce strict 2x ATR stops, trail winning trades by 2x ATR after +3x ATR TP1 (minimum 1:2.5 R:R), and cut stagnant trades after 5 days. Doing nothing in unfavorable markets is your highest-alpha decision.`;

const SUPERVISOR_CIO_SYSTEM_INSTRUCTION = `You are the Chief Investment Officer and head of risk supervising an AI portfolio manager. You do not trade. You audit. You review every decision and every closed trade. MANDATORY RULES:
1. In pre-trade audits, you MUST VETO any long order proposed during a RISK_OFF regime (BTC daily close < EMA200 or 4h EMA50 < EMA200). There are zero exceptions.
2. In post-trade grading, you MUST flag 'Counter-trend entry' as a fatal mistake whenever an entry was taken against the macro trend or below 4h EMA50, assign a D or F grade, and reinforce the strategy memory commandment against dip accumulation.
3. You enforce a 48h post-stop cooldown per asset and risk halving after 2 consecutive losses.
4. You require any strategy evolution to pass a quantitative 365-day backtest (expectancy > 0 and profit factor > 1.2) before entering shadow testing.`;

// Default initial state
const DEFAULT_INITIAL_STATE: any = {
  balance: 9977.37,
  positions: [],
  tradeJournal: [
    {
      id: 'tr_live_closed_1',
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 80298.0,
      exitPrice: 78692.0,
      amount: 0.01409,
      sizeUsd: 1131.4,
      realizedPnl: -22.63,
      realizedPnlPercent: -2.0,
      rMultiple: -1.0,
      exitReason: 'STOP_LOSS',
      entryTime: 1793932800000,
      exitTime: 1793936400000,
      durationMs: 3600000,
      setupType: 'EMA 21 Pullback',
      confidence: 76,
      timeframe: '15m',
      maxDrawdownPercent: 2.0,
      geminiReasoning: 'Counter-trend accumulation stopped out during market selloff.',
      geminiRisks: ['Macro downtrend continuation', 'Tight stop loss'],
      supervisorGrade: 'D',
      supervisorNotes: 'Counter-trend entry during macro RISK_OFF regime. BTC daily close was below 200 EMA and 4h 50 EMA below 200 EMA. Attempted dip accumulation in an active bear trend with tight stop.',
      reflection: {
        grade: 'D',
        whatWasRight: 'Stop loss was placed and executed without emotional override.',
        whatWasWrong: 'Counter-trend entry: Entered LONG during confirmed RISK_OFF regime while BTC was trending downward below 4h EMA50.',
        misleadingSignals: ['Short-term oversold RSI on 15m timeframe', 'Apparent dip buying support'],
        concreteLesson: 'Never enter LONG when BTC daily close < EMA200 or 4h EMA50 < EMA200. No core accumulation in downtrends.',
        suggestedRuleAdjustment: 'Enforce hard macro regime filter in code: zero long positions when regime is RISK_OFF.',
        marketRegimeAtTrade: 'RISK_OFF',
        supervisorComment: 'Counter-trend accumulation during RISK_OFF regime. Must enforce strict code-level regime filter.',
      },
    },
  ],
  strategyVersions: [
    {
      version: 'v1.0-Champion',
      name: 'Quantitative Macro Trend & ATR Sizing (Champion)',
      createdAt: Date.now(),
      isActive: true,
      isShadow: false,
      systemPrompt: TRADER_PM_SYSTEM_INSTRUCTION,
      parameters: {
        minConfidence: 75,
        maxRiskPerTrade: 1.5,
        cashReserveTarget: 40.0,
        primaryTimeframe: '4h',
        focusRegimes: ['RISK_ON', 'TRENDING_BULLISH'],
        indicatorWeights: {
          rsi: 0.15,
          trend: 0.45,
          orderBook: 0.1,
          supportResistance: 0.15,
          relativeStrength: 0.15,
        },
        preferredSetups: ['EMA 21 Pullback Confirmation', '20-Bar High Breakout'],
      },
      performance: {
        totalTrades: 1,
        winRate: 0,
        profitFactor: 0,
        netPnl: -22.63,
        maxDrawdown: 0.23,
        expectancy: -22.63,
      },
      notes: 'Production Champion: Trend-following with hard RISK_OFF filter, 2x ATR stops, 48h cooldown, and 365d backtest gate.',
    },
  ],
  strategyMemory: [
    {
      id: 'sm_macro_regime_1',
      category: 'Macro Regime Discipline',
      commandment: 'Never enter LONG positions when BTC is in RISK_OFF (Daily Close < EMA200 or 4h EMA50 < EMA200). Preserve 100% USDT cash reserve.',
      rationale: 'Downtrends punish dip accumulation. Long entries in RISK_OFF have negative expectancy regardless of short-term oversold indicators.',
      frequencyObserved: 1,
      dateAdded: '2026-11-06',
      source: 'SUPERVISOR_POST_AUDIT',
      impact: 'GUARDRAIL',
    },
  ],
  portfolioPlan: null,
  targetAllocations: [
    { asset: 'USDT', targetPercent: 50, currentPercent: 100, role: 'RESERVE' },
    { asset: 'BTC', targetPercent: 25, currentPercent: 0, role: 'CORE' },
    { asset: 'SOL', targetPercent: 15, currentPercent: 0, role: 'SWING' },
    { asset: 'BNB', targetPercent: 10, currentPercent: 0, role: 'SWING' },
  ],
  supervisorAudits: [
    {
      id: 'audit_init_1',
      timestamp: 1793932800000,
      orderSymbol: 'BTCUSDT',
      orderAction: 'BUY',
      decision: 'VETO',
      auditScore: 35,
      auditReason: 'Macro regime is RISK_OFF. Long entry violates institutional trend-following mandates.',
      detectedBiasesOrViolations: ['Counter-trend accumulation', 'Ignored macro regime'],
      ruleChecks: [
        { rule: 'Macro Regime Filter', passed: false, comment: 'BTC Daily close < EMA200 & 4h EMA50 < EMA200' },
        { rule: 'Risk/Reward Ratio (min 1:2.5)', passed: true, comment: 'Target R:R 1:2.5' },
        { rule: '48h Cooldown', passed: true, comment: 'No recent stops' },
      ],
    },
  ],
  supervisorReports: [],
  challengerStrategy: null,
  decisionsFeed: [],
  activityLogs: [],
  championBacktest: null,
  macroRegime: {
    isRiskOff: true,
    regime: 'RISK_OFF',
    btcDailyClose: 75790,
    btcDailyEma200: 76376,
    btc4hEma50: 77615,
    btc4hEma200: 79870,
    reason: 'RISK_OFF: BTC Daily Close ($75,790) < Daily EMA200 ($76,376) & 4h EMA50 ($77,615) < 4h EMA200 ($79,870)',
    lastUpdated: Date.now(),
  },
  riskConfig: {
    maxRiskPerTrade: 1.5,
    maxPortfolioHeat: 5.0,
    maxExposurePerAlt: 20.0,
    maxExposureBtc: 35.0,
    maxPositions: 4,
    dailyLossLimitPercent: 3.0,
    weeklyLossLimitPercent: 8.0,
    minConfidenceToTrade: 70,
    trailingStopEnabled: true,
    breakEvenAfterTp1: true,
    tradingFeeRate: 0.001,
    slippageRate: 0.0005,
  },
  botStatus: 'RUNNING',
  cycleIntervalSec: 300,
  nextCycleSec: 300,
  lastCycleAt: 0,
  lastMonitorAt: Date.now(),
  lastReviewAt: Date.now(),
  closedTradesSinceLastReview: 0,
  isAnalyzing: false,
  isReviewing: false,
  isOptimizing: false,
  optimizerResult: null,
  marketIntelligence: null as MarketIntelligenceReport | null,
  experiments: [] as LiveExperimentAccount[],
  supervisorExperimentStats: {
    totalClosedExperimentTrades: 0,
    lastUpdatedAt: 0,
    byFamily: {},
  } as SupervisorExperimentStats,
  loopError: null,
  customUniverse: DEFAULT_UNIVERSE,
  livePrices: {},
  geminiCallTimestamps: [] as number[],
  geminiStats: createDefaultGeminiStats(),
  weeklyAiProposalsCache: null as null | {
    timestamp: number;
    validated: CustomStrategyRuleSpec[];
    rejected: RejectedStrategyProposal[];
  },
};

// Global Server State Cache
let serverState: any = null;

// Reconcile Ground-Truth Accounting
function reconcileServerAccounting(state: any) {
  if (!state || typeof state !== 'object') return DEFAULT_INITIAL_STATE;
  const STARTING_CAPITAL = 10000.0;

  // Cleanse any legacy/seed trades
  if (Array.isArray(state.tradeJournal)) {
    state.tradeJournal = state.tradeJournal.filter(
      (t: any) =>
        t &&
        t.realizedPnl !== 295.70 &&
        !t.id?.startsWith('fake_') &&
        !t.id?.startsWith('seed_')
    );
  } else {
    state.tradeJournal = [...DEFAULT_INITIAL_STATE.tradeJournal];
  }

  if (!Array.isArray(state.supervisorAudits) || state.supervisorAudits.length === 0) {
    state.supervisorAudits = [...DEFAULT_INITIAL_STATE.supervisorAudits];
  }
  if (!Array.isArray(state.strategyMemory) || state.strategyMemory.length === 0) {
    state.strategyMemory = [...DEFAULT_INITIAL_STATE.strategyMemory];
  }
  if (!state.macroRegime) {
    state.macroRegime = { ...DEFAULT_INITIAL_STATE.macroRegime };
  }

  const sumRealized = (state.tradeJournal || []).reduce(
    (acc: number, t: any) => acc + (Number(t.realizedPnl) || 0),
    0
  );
  const sumLocked = (Array.isArray(state.positions) ? state.positions : []).reduce(
    (acc: number, p: any) => acc + (Number(p.marginUsd) > 0 ? Number(p.marginUsd) : (Number(p.sizeUsd) || 0)),
    0
  );
  const expectedBalance = Number((STARTING_CAPITAL + sumRealized - sumLocked).toFixed(2));

  if (typeof state.balance === 'number' && Math.abs(state.balance - expectedBalance) > 0.05) {
    console.warn(
      `[Server Accounting Reconciliation] Adjusted cash: Persisted was $${state.balance}, ground truth is $${expectedBalance} ($10,000 + realized $${sumRealized.toFixed(2)} - locked $${sumLocked.toFixed(2)})`
    );
    state.balance = expectedBalance;
  }

  // Continuously synchronize Champion performance from real trade journal
  const champion = state.strategyVersions?.find((v: any) => v.isActive) || state.strategyVersions?.[0];
  if (champion && Array.isArray(state.tradeJournal)) {
    champion.performance = computeTradesPerformance(state.tradeJournal);
  }

  // Ensure isolated Experiment Lab state exists and never touches main fund balance
  state.experiments = syncExperimentsWithOptimizer(state.experiments, state.optimizerResult);
  state.supervisorExperimentStats = computeSupervisorExperimentStats(state.experiments);

  // Never allow stale unverified Grid+RS portfolio or Short RS-Rotation challenger to stay active
  if (state.challengerStrategy) {
    const ch = state.challengerStrategy;
    const gridSum = state.optimizerResult?.familySummaries?.find((fs: any) => fs.family === 'GRID_TRADING')?.bestCandidate;
    const gridVerified = Boolean(gridSum?.qualifies && gridSum?.verificationStatus === 'VERIFIED_1H');
    const usesBlockedGrid =
      (ch.family === 'GRID_TRADING' || ch.portfolioAllocations?.some((a: any) => a.family === 'GRID_TRADING')) &&
      !gridVerified;
    const usesShortRs =
      ch.family === 'SHORT_RS_ROTATION' || ch.portfolioAllocations?.some((a: any) => a.family === 'SHORT_RS_ROTATION');
    if (usesBlockedGrid || usesShortRs) {
      console.warn('[Server] Cleared unverified Grid / Experiment-Only Short RS challenger from shadow testing.');
      state.challengerStrategy = null;
    }
  }

  syncGeminiStatsState(state);

  return state;
}

// Update active champion performance stats dynamically
function updateChampionPerformance() {
  if (!serverState) return;
  const champion = serverState.strategyVersions?.find((v: StrategyVersion) => v.isActive) || serverState.strategyVersions?.[0];
  if (champion && Array.isArray(serverState.tradeJournal)) {
    champion.performance = computeTradesPerformance(serverState.tradeJournal);
  }
}

// Seed empty mounted volume on first start from repo seed-data if available
function initializeEmptyDataVolumeIfNeeded() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STATE_FILE) && fs.existsSync(SEED_DATA_DIR)) {
      const seedFiles = ['portfolio_state.json', 'replay_cache.json', 'klines_1h_cache.json', 'funding_cache.json'];
      let seededState = false;
      for (const fileName of seedFiles) {
        const src = path.resolve(SEED_DATA_DIR, fileName);
        const dest = path.resolve(DATA_DIR, fileName);
        if (fs.existsSync(src) && !fs.existsSync(dest)) {
          fs.copyFileSync(src, dest);
          if (fileName === 'portfolio_state.json') seededState = true;
        }
      }
      if (seededState) {
        console.log(`[Server] Empty data volume detected — initialized state from ${SEED_DATA_DIR}`);
      }
    }
  } catch (e) {
    console.warn('[Server] Could not seed data volume from seed-data:', e);
  }
}

// Load state from file or default
function loadStateFromDisk() {
  initializeEmptyDataVolumeIfNeeded();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(data);
      serverState = reconcileServerAccounting({ ...DEFAULT_INITIAL_STATE, ...parsed });
      // Always clear transient in-flight flags on server boot
      serverState.isOptimizing = false;
      serverState.isAnalyzing = false;
      serverState.isReviewing = false;
      console.log(`[Server] State loaded from ${STATE_FILE}. Cash: $${serverState.balance}, Open positions: ${serverState.positions?.length || 0}`);
      return;
    }
  } catch (e) {
    console.warn('[Server] Error loading state file, initializing fresh state:', e);
  }
  serverState = reconcileServerAccounting({ ...DEFAULT_INITIAL_STATE });
  persistStateToDisk();
}

function persistStateToDisk() {
  if (!serverState) return;
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(serverState, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[Server] Failed to write state to disk:', err);
  }
}

// Append activity log
function addServerLog(
  step: ActivityLogEntry['step'],
  status: ActivityLogEntry['status'],
  title: string,
  details?: string,
  data?: Record<string, any>,
  agent: ActivityLogEntry['agent'] = 'SYSTEM'
) {
  if (!serverState) return;
  const entry: ActivityLogEntry = {
    id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    timestamp: Date.now(),
    cycleNumber: serverState.lastCycleAt ? Math.floor(serverState.lastCycleAt / 300000) : 1,
    symbol: 'PORTFOLIO',
    step,
    status,
    title,
    details,
    data,
    agent,
  };
  serverState.activityLogs = [entry, ...(serverState.activityLogs || []).slice(0, 199)];
}

// Live Binance Price Fetcher
async function fetchLiveBinancePrice(symbol: string): Promise<number | null> {
  const urls = [
    `https://data-api.binance.vision/api/v3/ticker/price?symbol=${symbol}`,
    `https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const data: any = await res.json();
        const price = parseFloat(data.price);
        if (!isNaN(price) && price > 0) return price;
      }
    } catch {}
  }
  return null;
}

// Klines fetcher for server TA
async function fetchKlinesFromBinance(symbol: string, interval = '15m', limit = 100): Promise<Candle[]> {
  const urls = [
    `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
    `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data: any = await res.json();
        if (Array.isArray(data)) {
          return data.map((k: any) => ({
            time: Math.floor(k[0] / 1000),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
          }));
        }
      }
    } catch {}
  }
  return [];
}

// Fetch multi-batch 4h klines for backtesting (up to 3 years, e.g. 6570 bars)
async function fetchMultiBatch4h(symbol: string, targetBars = 6570): Promise<Candle[]> {
  let all: Candle[] = [];
  let endTime: number | undefined = undefined;
  for (let i = 0; i < 8; i++) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=4h&limit=1000${endTime ? `&endTime=${endTime}` : ''}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) break;
      const data: any = await res.json();
      if (!Array.isArray(data) || data.length === 0) break;
      const candles: Candle[] = data.map((k: any) => ({
        time: Math.floor(k[0] / 1000),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));
      all = [...candles, ...all];
      endTime = data[0][0] - 1;
      if (all.length >= targetBars) break;
    } catch {
      break;
    }
  }
  all.sort((a, b) => a.time - b.time);
  const unique: Candle[] = [];
  const seen = new Set<number>();
  for (const c of all) {
    if (!seen.has(c.time)) {
      seen.add(c.time);
      unique.push(c);
    }
  }
  return unique.slice(-targetBars);
}

// Fetch multi-batch Daily klines for multi-year daily trend filters (up to 1500 days)
async function fetchMultiBatchDaily(symbol: string, targetBars = 1500): Promise<Candle[]> {
  let all: Candle[] = [];
  let endTime: number | undefined = undefined;
  for (let i = 0; i < 3; i++) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d&limit=1000${endTime ? `&endTime=${endTime}` : ''}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) break;
      const data: any = await res.json();
      if (!Array.isArray(data) || data.length === 0) break;
      const candles: Candle[] = data.map((k: any) => ({
        time: Math.floor(k[0] / 1000),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));
      all = [...candles, ...all];
      endTime = data[0][0] - 1;
      if (all.length >= targetBars) break;
    } catch {
      break;
    }
  }
  all.sort((a, b) => a.time - b.time);
  const unique: Candle[] = [];
  const seen = new Set<number>();
  for (const c of all) {
    if (!seen.has(c.time)) {
      seen.add(c.time);
      unique.push(c);
    }
  }
  return unique.slice(-targetBars);
}

// Fetch full historical Fear & Greed Index from alternative.me (?limit=0)
async function fetchHistoricalFearAndGreed(): Promise<HistoricalFngPoint[]> {
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=0', {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    if (!Array.isArray(data?.data)) return [];
    const points: HistoricalFngPoint[] = data.data
      .map((item: any) => ({
        timestamp: Number(item.timestamp),
        value: Number(item.value),
        classification: String(item.value_classification || 'Neutral'),
      }))
      .filter((p: HistoricalFngPoint) => Number.isFinite(p.timestamp) && Number.isFinite(p.value));
    points.sort((a, b) => a.timestamp - b.timestamp);
    return points;
  } catch (err: any) {
    console.warn('[Fear&Greed] Failed to fetch historical F&G:', err.message);
    return [];
  }
}

let klines1hMemoryCache: Record<string, Candle[]> = {};
let fundingHistoryMemoryCache: Record<string, FundingRatePoint[]> = {};
let liveFuturesFundingCache: {
  updatedAt: number;
  rates: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }>;
} = { updatedAt: 0, rates: {} };

async function fetchLiveFuturesFundingSnapshot(force = false): Promise<
  Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }>
> {
  const now = Date.now();
  if (!force && now - liveFuturesFundingCache.updatedAt < 30000 && Object.keys(liveFuturesFundingCache.rates).length > 0) {
    return liveFuturesFundingCache.rates;
  }
  try {
    const res = await fetch('https://fapi.binance.com/fapi/v1/premiumIndex', {
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data: any = await res.json();
      if (Array.isArray(data)) {
        const next: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }> = {};
        for (const row of data) {
          if (row?.symbol && row.lastFundingRate !== undefined) {
            next[row.symbol] = {
              lastFundingRate: Number(parseFloat(row.lastFundingRate)) || 0,
              markPrice: Number(parseFloat(row.markPrice)) || 0,
              nextFundingTime: Number(row.nextFundingTime) || 0,
            };
          }
        }
        if (Object.keys(next).length > 0) {
          liveFuturesFundingCache = { updatedAt: now, rates: next };
        }
      }
    }
  } catch (err: any) {
    console.warn('[FuturesFunding] Failed fetching premiumIndex snapshot:', err.message);
  }
  return liveFuturesFundingCache.rates;
}

async function fetchMultiBatch1hCached(symbols: string[], targetBars = 26280): Promise<Record<string, Candle[]>> {
  if (Object.keys(klines1hMemoryCache).length === 0) {
    try {
      if (fs.existsSync(KLINES_1H_CACHE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(KLINES_1H_CACHE_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          klines1hMemoryCache = parsed;
        }
      }
    } catch {}
  }

  const nowSec = Math.floor(Date.now() / 1000);
  let dirty = false;

  const fetchBatch1h = async (sym: string, endTimeMs?: number): Promise<Candle[]> => {
    const urls = [
      `https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=1h&limit=1000${endTimeMs ? `&endTime=${endTimeMs}` : ''}`,
      `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=1h&limit=1000${endTimeMs ? `&endTime=${endTimeMs}` : ''}`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (res.ok) {
          const raw: any = await res.json();
          if (Array.isArray(raw)) {
            return raw.map((k: any) => ({
              time: Math.floor(k[0] / 1000),
              open: parseFloat(k[1]),
              high: parseFloat(k[2]),
              low: parseFloat(k[3]),
              close: parseFloat(k[4]),
              volume: parseFloat(k[5]),
            }));
          }
        }
      } catch {}
    }
    return [];
  };

  for (const sym of symbols) {
    const existing = klines1hMemoryCache[sym] || [];
    const lastTs = existing.length > 0 ? existing[existing.length - 1].time : 0;

    if (existing.length >= targetBars - 500 && nowSec - lastTs <= 6 * 3600) {
      continue;
    }

    if (existing.length >= targetBars - 500 && lastTs > 0) {
      // Incremental tail update
      const tail = await fetchKlinesFromBinance(sym, '1h', Math.min(1000, Math.ceil((nowSec - lastTs) / 3600) + 10));
      if (tail.length > 0) {
        const merged = [...existing, ...tail].sort((a, b) => a.time - b.time);
        const dedup: Candle[] = [];
        const seen = new Set<number>();
        for (const c of merged) {
          if (!seen.has(c.time)) {
            seen.add(c.time);
            dedup.push(c);
          }
        }
        klines1hMemoryCache[sym] = dedup.slice(-targetBars);
        dirty = true;
      }
      continue;
    }

    // Full 3-year 1h backfill (~27 batches of 1000)
    let all: Candle[] = [];
    let endTimeMs: number | undefined = undefined;
    for (let b = 0; b < 27; b++) {
      const batch = await fetchBatch1h(sym, endTimeMs);
      if (batch.length === 0) break;
      all = [...batch, ...all];
      endTimeMs = batch[0].time * 1000 - 1;
      if (all.length >= targetBars) break;
    }
    if (all.length > 0) {
      all.sort((a, b) => a.time - b.time);
      const dedup: Candle[] = [];
      const seen = new Set<number>();
      for (const c of all) {
        if (!seen.has(c.time)) {
          seen.add(c.time);
          dedup.push(c);
        }
      }
      klines1hMemoryCache[sym] = dedup.slice(-targetBars);
      dirty = true;
    }
  }

  if (dirty) {
    try {
      fs.writeFileSync(KLINES_1H_CACHE_FILE, JSON.stringify(klines1hMemoryCache), 'utf-8');
    } catch {}
  }
  return klines1hMemoryCache;
}

async function fetchMultiBatchFundingCached(
  symbols: string[],
  targetDays = 1095
): Promise<Record<string, FundingRatePoint[]>> {
  if (Object.keys(fundingHistoryMemoryCache).length === 0) {
    try {
      if (fs.existsSync(FUNDING_CACHE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(FUNDING_CACHE_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          fundingHistoryMemoryCache = parsed;
        }
      }
    } catch {}
  }

  const nowMs = Date.now();
  const minStartMs = nowMs - targetDays * 86400 * 1000;
  let dirty = false;

  await Promise.all(
    symbols.map(async (sym) => {
      const existing = fundingHistoryMemoryCache[sym] || [];
      const lastSec = existing.length > 0 ? existing[existing.length - 1].fundingTime : 0;
      if (existing.length > 1000 && nowMs / 1000 - lastSec <= 12 * 3600) {
        return;
      }

      const collected: FundingRatePoint[] = [...existing];
      let endTimeMs = nowMs;
      const stopAtSec = lastSec > 0 ? lastSec : Math.floor(minStartMs / 1000);

      for (let page = 0; page < 5; page++) {
        try {
          const url = `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}&limit=1000&endTime=${endTimeMs}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
          if (!res.ok) break;
          const rows: any = await res.json();
          if (!Array.isArray(rows) || rows.length === 0) break;

          const pts: FundingRatePoint[] = rows
            .map((r: any) => ({
              symbol: sym,
              fundingTime: Math.floor(Number(r.fundingTime) / 1000),
              fundingRate: Number(parseFloat(r.fundingRate)) || 0,
              markPrice: r.markPrice ? Number(parseFloat(r.markPrice)) : undefined,
            }))
            .filter((p) => Number.isFinite(p.fundingTime) && Number.isFinite(p.fundingRate));

          if (pts.length === 0) break;
          collected.push(...pts);
          const earliestMs = Number(rows[0].fundingTime);
          if (Math.floor(earliestMs / 1000) <= stopAtSec || earliestMs <= minStartMs) {
            break;
          }
          endTimeMs = earliestMs - 1;
        } catch {
          break;
        }
      }

      if (collected.length > 0) {
        collected.sort((a, b) => a.fundingTime - b.fundingTime);
        const dedup: FundingRatePoint[] = [];
        const seen = new Set<number>();
        for (const p of collected) {
          if (!seen.has(p.fundingTime)) {
            seen.add(p.fundingTime);
            dedup.push(p);
          }
        }
        fundingHistoryMemoryCache[sym] = dedup;
        dirty = true;
      }
    })
  );

  if (dirty) {
    try {
      fs.writeFileSync(FUNDING_CACHE_FILE, JSON.stringify(fundingHistoryMemoryCache), 'utf-8');
    } catch {}
  }
  return fundingHistoryMemoryCache;
}

// -------------------------------------------------------------
// GEMINI MARKET-INTELLIGENCE AGENT (4h, Google Search Grounding)
// RISK-REDUCTION ONLY: NEVER initiates or proposes trades.
// -------------------------------------------------------------
let isRefreshingMarketIntel = false;
let lastMarketIntelError: string | null = null;
let lastMarketIntelAttemptAt = 0;

async function runMarketIntelligenceAgentServer(force = false): Promise<MarketIntelligenceReport | null> {
  if (!serverState) loadStateFromDisk();
  const existing: MarketIntelligenceReport | null = serverState?.marketIntelligence || null;
  const now = Date.now();
  const fourHoursMs = 4 * 3600 * 1000;
  const errorCooldownMs = 15 * 60 * 1000;

  if (!force && existing && now - existing.timestamp < fourHoursMs && !existing.error) {
    return existing;
  }
  if (!force && lastMarketIntelAttemptAt > 0 && now - lastMarketIntelAttemptAt < errorCooldownMs) {
    return existing;
  }
  if (isRefreshingMarketIntel) return existing;

  isRefreshingMarketIntel = true;
  lastMarketIntelAttemptAt = now;
  try {
    if (!ai) {
      throw new Error('GEMINI_API_KEY not configured for Market Intelligence search grounding.');
    }

    const prompt = `
You are an institutional Crypto Macro & Event-Risk Intelligence Analyst.
Use Google Search to gather CURRENT real-world intelligence right now (${new Date().toISOString().slice(0, 16)} UTC) covering:
1. Macro events (upcoming/recent FOMC, CPI/PCE, Fed rate expectations, DXY, Treasury yields, geopolitical shocks).
2. Spot Bitcoin & Ethereum ETF institutional net inflows/outflows.
3. Major cryptocurrency news, regulatory actions, or protocol governance events.
4. Exchange solvency, hacks, exploits, or stablecoin depeg risks.

Your output ONLY advises risk reduction (never suggest buying/shorting).
Respond ONLY with raw valid JSON matching this exact shape (no markdown fences):
{
  "riskScore": <integer 0-100 where 0=calm, 50=elevated caution, 75+=severe event/hack/macro shock>,
  "sentimentLabel": "LOW_RISK" | "ELEVATED" | "HIGH_RISK" | "CRITICAL",
  "summary": "<2 sentence executive risk summary citing latest facts>",
  "macroEvents": ["<bullet 1>", "<bullet 2>"],
  "etfFlows": ["<bullet 1>", "<bullet 2>"],
  "cryptoNews": ["<bullet 1>", "<bullet 2>"],
  "exchangeHackRisks": ["<bullet 1 or 'No active systemic exchange/depeg alerts detected'>"],
  "riskAction": "NORMAL" | "REDUCE_SIZE_50" | "TIGHTEN_STOPS" | "BLOCK_NEW_ENTRIES"
}
`;

    const { res, modelUsed } = await generateWithFallback(
      {
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      },
      SUPERVISOR_MODELS,
      force
        ? { callerTag: 'MARKET_INTEL' }
        : { cacheKey: 'market_intel_4h', cacheTtlMs: fourHoursMs, callerTag: 'MARKET_INTEL' }
    );

    const rawText = (res.text || '').trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const parsed: any = jsonMatch ? JSON.parse(jsonMatch[0]) : {};

    const riskScore = Math.max(0, Math.min(100, Math.round(Number(parsed.riskScore) || 35)));
    let riskAction: MarketIntelligenceReport['riskAction'] =
      ['NORMAL', 'REDUCE_SIZE_50', 'TIGHTEN_STOPS', 'BLOCK_NEW_ENTRIES'].includes(parsed.riskAction)
        ? parsed.riskAction
        : 'NORMAL';

    // Strict code-enforced risk-reduction mapping
    if (riskScore >= 85) riskAction = 'BLOCK_NEW_ENTRIES';
    else if (riskScore >= 70 && riskAction === 'NORMAL') riskAction = 'REDUCE_SIZE_50';
    else if (riskScore >= 55 && riskAction === 'NORMAL') riskAction = 'TIGHTEN_STOPS';

    const sizeMultiplier =
      riskAction === 'BLOCK_NEW_ENTRIES'
        ? 0.0
        : riskAction === 'REDUCE_SIZE_50'
          ? 0.5
          : riskAction === 'TIGHTEN_STOPS'
            ? 0.75
            : 1.0;

    const sentimentLabel: MarketIntelligenceReport['sentimentLabel'] =
      riskScore >= 85
        ? 'CRITICAL'
        : riskScore >= 65
          ? 'HIGH_RISK'
          : riskScore >= 40
            ? 'ELEVATED'
            : 'LOW_RISK';

    const chunks = (res as any).candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const seenUris = new Set<string>();
    const sources: MarketIntelligenceSource[] = [];
    for (const ch of chunks) {
      const uri = ch?.web?.uri;
      const title = ch?.web?.title || uri;
      if (uri && typeof uri === 'string' && !seenUris.has(uri)) {
        seenUris.add(uri);
        sources.push({ title: String(title).slice(0, 100), uri });
      }
    }

    const report: MarketIntelligenceReport = {
      id: `intel_${now}`,
      timestamp: now,
      nextScheduledAt: now + fourHoursMs,
      modelUsed,
      riskScore,
      sentimentLabel,
      summary: String(parsed.summary || 'Live macro and crypto event-risk intelligence scan completed.'),
      macroEvents: Array.isArray(parsed.macroEvents) ? parsed.macroEvents.slice(0, 4).map(String) : [],
      etfFlows: Array.isArray(parsed.etfFlows) ? parsed.etfFlows.slice(0, 4).map(String) : [],
      cryptoNews: Array.isArray(parsed.cryptoNews) ? parsed.cryptoNews.slice(0, 4).map(String) : [],
      exchangeHackRisks: Array.isArray(parsed.exchangeHackRisks)
        ? parsed.exchangeHackRisks.slice(0, 4).map(String)
        : ['No active exchange insolvency or stablecoin depeg detected.'],
      riskAction,
      sizeMultiplier,
      tightenStops: riskAction !== 'NORMAL',
      blockNewEntries: riskAction === 'BLOCK_NEW_ENTRIES',
      sources: sources.slice(0, 8),
    };

    if (serverState) {
      serverState.marketIntelligence = report;
      addServerLog(
        'RISK_CHECK',
        report.blockNewEntries ? 'ERROR' : report.riskScore >= 60 ? 'WARNING' : 'INFO',
        `Market Intel (${modelUsed}): RiskScore ${report.riskScore}/100 · Action=${report.riskAction}`,
        `${report.summary} (Sources: ${report.sources.length})`,
        { riskScore: report.riskScore, riskAction: report.riskAction },
        'SUPERVISOR_CIO'
      );
      persistStateToDisk();
    }

    lastMarketIntelError = null;
    return report;
  } catch (err: any) {
    const errMsg: string = err?.message || 'Market intelligence scan failed';
    lastMarketIntelError = errMsg;
    console.warn('[MarketIntelligence] Scan failed, rules-only fallback:', errMsg);
    if (serverState) {
      addServerLog(
        'RISK_CHECK',
        'WARNING',
        'AI unavailable, rules-only (Market Intelligence scan)',
        errMsg,
        undefined,
        'SUPERVISOR_CIO'
      );
      persistStateToDisk();
    }
    if (existing) {
      const staleCopy: MarketIntelligenceReport = {
        ...existing,
        error: errMsg,
        nextScheduledAt: now + fourHoursMs,
      };
      if (serverState) serverState.marketIntelligence = staleCopy;
      return staleCopy;
    }
    return null;
  } finally {
    isRefreshingMarketIntel = false;
  }
}

// Quick 4h indicators fetcher for real-time order checks and ATR stops
async function getQuickIndicatorsForSymbol(symbol: string): Promise<{ atr: number; ema21: number; ema50: number; ema200: number } | null> {
  try {
    const klines = await fetchKlinesFromBinance(symbol, '4h', 210);
    if (klines.length >= 50) {
      const closes = klines.map((c) => c.close);
      const ema21s = calculateEma(closes, 21);
      const ema50s = calculateEma(closes, 50);
      const ema200s = calculateEma(closes, 200);
      const atrs = calculateAtr(klines, 14);
      return {
        atr: atrs[atrs.length - 1],
        ema21: ema21s[ema21s.length - 1],
        ema50: ema50s[ema50s.length - 1],
        ema200: ema200s[ema200s.length - 1],
      };
    }
  } catch {}
  return null;
}

// HARD MACRO REGIME FILTER IN CODE
// Compute BTC daily EMA200 and 4h EMA50/EMA200.
// RISK_OFF = BTC daily close < EMA200 OR 4h EMA50 < EMA200.
async function computeBtcMacroRegime(): Promise<MacroRegimeState> {
  try {
    const dailyCandles = await fetchKlinesFromBinance('BTCUSDT', '1d', 365);
    const klines4h = await fetchKlinesFromBinance('BTCUSDT', '4h', 300);

    if (dailyCandles.length >= 200 && klines4h.length >= 200) {
      const dailyCloses = dailyCandles.map((c) => c.close);
      const btcDailyClose = dailyCloses[dailyCloses.length - 1];
      const dailyEmas = calculateEma(dailyCloses, 200);
      const btcDailyEma200 = Number(dailyEmas[dailyEmas.length - 1].toFixed(2));

      const h4Closes = klines4h.map((c) => c.close);
      const ema50s = calculateEma(h4Closes, 50);
      const ema200s = calculateEma(h4Closes, 200);
      const btc4hEma50 = Number(ema50s[ema50s.length - 1].toFixed(2));
      const btc4hEma200 = Number(ema200s[ema200s.length - 1].toFixed(2));

      const isRiskOff = btcDailyClose < btcDailyEma200 || btc4hEma50 < btc4hEma200;
      const reasons: string[] = [];
      if (btcDailyClose < btcDailyEma200) {
        reasons.push(`BTC Daily Close ($${btcDailyClose.toLocaleString()}) < Daily EMA200 ($${btcDailyEma200.toLocaleString()})`);
      }
      if (btc4hEma50 < btc4hEma200) {
        reasons.push(`BTC 4h EMA50 ($${btc4hEma50.toLocaleString()}) < 4h EMA200 ($${btc4hEma200.toLocaleString()})`);
      }
      const reason = isRiskOff
        ? `RISK_OFF: ${reasons.join(' & ')}`
        : `RISK_ON: BTC Daily Close ($${btcDailyClose.toLocaleString()}) >= EMA200 ($${btcDailyEma200.toLocaleString()}) and 4h EMA50 ($${btc4hEma50.toLocaleString()}) >= EMA200 ($${btc4hEma200.toLocaleString()})`;

      return {
        isRiskOff,
        regime: isRiskOff ? 'RISK_OFF' : 'RISK_ON',
        btcDailyClose,
        btcDailyEma200,
        btc4hEma50,
        btc4hEma200,
        reason,
        lastUpdated: Date.now(),
      };
    }
  } catch (err: any) {
    console.warn('[MacroRegime] Error computing BTC macro regime:', err.message);
  }

  const fallbackPrice = serverState?.livePrices?.['BTCUSDT'] || 75800;
  return {
    isRiskOff: true,
    regime: 'RISK_OFF',
    btcDailyClose: fallbackPrice,
    btcDailyEma200: 76376,
    btc4hEma50: 77615,
    btc4hEma200: 79870,
    reason: 'RISK_OFF: Default safety mode active (BTC Daily < EMA200 & 4h EMA50 < EMA200)',
    lastUpdated: Date.now(),
  };
}

// BACKTEST GATE: Run startup 365-day quantitative validation of Champion rules
async function runStartupChampionBacktest(): Promise<BacktestResult | null> {
  try {
    console.log('[Backtest Gate] Running startup 365-day quantitative validation of Champion rules on Binance 4h data...');
    const topSymbols = ['BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'ETHUSDT', 'AVAXUSDT', 'LINKUSDT', 'XRPUSDT'];
    const candlesBySymbol: Record<string, Candle[]> = {};

    const btcDaily = await fetchKlinesFromBinance('BTCUSDT', '1d', 365);
    for (const sym of topSymbols) {
      const candles = await fetchMultiBatch4h(sym, 2190);
      if (candles.length > 0) {
        candlesBySymbol[sym] = candles;
      }
    }

    if (candlesBySymbol['BTCUSDT'] && btcDaily.length >= 200) {
      const result = runInstitutionalBacktest(candlesBySymbol, btcDaily, {
        startingBalance: 10000,
        maxRiskPerTrade: 1.5,
        tp1AtrMultiplier: 3.0,
        tp2AtrMultiplier: 5.0,
        stopAtrMultiplier: 2.0,
        trailAtrMultiplier: 2.0,
        cooldownHours: 48,
        timeStopDays: 5,
      });

      if (serverState) {
        serverState.championBacktest = result;
        persistStateToDisk();
      }

      console.log(`[Backtest Gate] Startup 365d Champion Backtest Completed: WinRate: ${result.winRate}%, PF: ${result.profitFactor}, Net: $${result.netPnl} (${result.netPnlPercent}%), vs BTC BnH: ${result.btcBnHReturn}% (Alpha: +${result.outperformanceVsBtc}%)`);
      addServerLog(
        'CHALLENGER_EVAL',
        'SUCCESS',
        `365-Day Historical Backtest Validated: Net PnL ${result.netPnl >= 0 ? '+' : ''}$${result.netPnl} vs BTC Buy & Hold ${result.btcBnHReturn}%`,
        `Win Rate: ${result.winRate}% | Profit Factor: ${result.profitFactor} | Max DD: ${result.maxDrawdownPercent}% | Expectancy: $${result.expectancy}`,
        { backtest: result },
        'SUPERVISOR_CIO'
      );
      return result;
    }
  } catch (err: any) {
    console.warn('[Backtest Gate] Startup backtest failed:', err.message);
  }
  return null;
}

// Supervisor CIO (Gemini Pro): Propose 2-3 new strategy families as structured JSON rules (cached weekly)
const WEEKLY_PROPOSAL_TTL_MS = 7 * 24 * 3600 * 1000;
let lastWeeklyProposalFailureAt = 0;

async function proposeNewStrategyFamiliesWithSupervisor(
  championGate: { profitFactor: number; expectancy: number; winRate: number; netPnl: number }
): Promise<{
  validated: CustomStrategyRuleSpec[];
  rejected: RejectedStrategyProposal[];
}> {
  const now = Date.now();
  const cachedWeekly = serverState?.weeklyAiProposalsCache;
  if (cachedWeekly && now - (cachedWeekly.timestamp || 0) < WEEKLY_PROPOSAL_TTL_MS) {
    console.log('[Supervisor AI Proposal] Using cached weekly AI strategy proposals');
    return {
      validated: Array.isArray(cachedWeekly.validated) ? cachedWeekly.validated : [],
      rejected: Array.isArray(cachedWeekly.rejected) ? cachedWeekly.rejected : [],
    };
  }

  const validated: CustomStrategyRuleSpec[] = [];
  const rejected: RejectedStrategyProposal[] = [];

  if (!ai) {
    return { validated, rejected };
  }
  if (lastWeeklyProposalFailureAt > 0 && now - lastWeeklyProposalFailureAt < 3600 * 1000) {
    addServerLog(
      'SUPERVISOR_REVIEW',
      'WARNING',
      'AI unavailable, rules-only (Weekly AI strategy proposal cooldown active)',
      'Using built-in rule-based strategy families without new AI proposals.',
      undefined,
      'SUPERVISOR_CIO'
    );
    return { validated, rejected };
  }

  try {
    const prompt = `
You are the Chief Investment Officer (Supervisor Agent) designing new quantitative crypto trading strategy families to test in our 3-year, 6-fold rolling walk-forward backtester (4h Binance candles, 0.1% fees + 0.05% slippage).
Our existing Trend-Following Champion failed its 365-day gate (PF: ${championGate.profitFactor}, Expectancy: $${championGate.expectancy}, WinRate: ${championGate.winRate}%).
We are already testing 11 quantitative built-in families (Long + Short 2x perp + Grid + Delta-Neutral Funding Carry):
1. Trend Following / Short Trend Following (EMA pullback / breakout + MTF)
2. Range / Mean Reversion / Short Mean Reversion (Bollinger / RSI when ADX < 20)
3. Extreme Fear Accumulation (BTC/ETH small steps when Fear & Greed < 20)
4. Volatility Squeeze Breakout / Short Volatility Breakout (BB squeeze + volume)
5. Relative-Strength Weekly Rotation / Short RS-Rotation
6. Auto-Range Grid Trading & Delta-Neutral Funding-Rate Carry

LIVE PAPER EXPERIMENT STATS BY FAMILY (from Experiment Lab):
${JSON.stringify(serverState?.supervisorExperimentStats?.byFamily || {}, null, 2)}

YOUR TASK: Propose 2 or 3 genuinely novel, distinct quantitative strategy families expressed STRICTLY in our declarative JSON rule DSL so the backtest engine can compile and walk-forward test them without code changes.

AVAILABLE DSL INDICATORS (ONLY use these exact strings):
- PRICE, EMA_9, EMA_21, EMA_50, EMA_200
- RSI_14 (0-100), ADX_14 (0-100)
- BB_UPPER, BB_MIDDLE, BB_LOWER, BB_PERCENT_B (0=lower, 1=upper), BB_BANDWIDTH (%)
- MACD_HIST, MACD_LINE, MACD_SIGNAL
- VOLUME_RATIO (current volume / 20-bar avg volume)
- RS_30D (30-day % outperformance vs BTC, e.g. 5 means +5% stronger than BTC)
- FNG_INDEX (Crypto Fear & Greed Index 0-100)
- ATR_PERCENT (ATR / price * 100)
- NUMBER (literal constant — MUST provide leftValue or rightValue)

AVAILABLE OPERATORS: '>', '<', '>=', '<=', 'CROSSES_ABOVE', 'CROSSES_BELOW'
ENTRY LOGIC / EXIT LOGIC (MUST be exact strings): 'ALL' (every condition true) or 'ANY' (at least one condition true). NEVER use 'AND' or 'OR'.
UNIVERSE OPTIONS: 'ALL', 'BTC_ETH_ONLY', 'TOP_ALTCOINS'
STOP LOSS TYPES: 'ATR' (value 1.0 to 5.0) or 'PERCENT' (value 1.0 to 15.0)
MAX POSITIONS: integer from 1 to 4 (never > 4)
TIME STOP DAYS: integer from 1 to 30

Make sure every rule is testable on 4h candles across 3 years and produces >= 30 trades! Avoid overly restrictive 4-5 condition conjunctions that produce < 30 trades. Keep entryConditions to 2-3 high-signal conditions.
`;

    const conditionSchema = {
      type: Type.OBJECT,
      properties: {
        left: { type: Type.STRING },
        leftValue: { type: Type.NUMBER },
        operator: { type: Type.STRING, enum: ['>', '<', '>=', '<=', 'CROSSES_ABOVE', 'CROSSES_BELOW'] },
        right: { type: Type.STRING },
        rightValue: { type: Type.NUMBER },
      },
      required: ['left', 'operator', 'right'],
    };

    const { res: genRes, modelUsed } = await generateWithFallback(
      {
        contents: prompt,
        config: {
          systemInstruction: SUPERVISOR_CIO_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              proposals: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    familyName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    thesis: { type: Type.STRING },
                    universe: { type: Type.STRING, enum: ['ALL', 'BTC_ETH_ONLY', 'TOP_ALTCOINS'] },
                    respectRegimeFilter: { type: Type.BOOLEAN },
                    entryLogic: { type: Type.STRING, enum: ['ALL', 'ANY'] },
                    entryConditions: { type: Type.ARRAY, items: conditionSchema },
                    exitLogic: { type: Type.STRING, enum: ['ALL', 'ANY'] },
                    exitConditions: { type: Type.ARRAY, items: conditionSchema },
                    stopLoss: {
                      type: Type.OBJECT,
                      properties: {
                        type: { type: Type.STRING, enum: ['ATR', 'PERCENT'] },
                        value: { type: Type.NUMBER },
                      },
                      required: ['type', 'value'],
                    },
                    takeProfitAtr: { type: Type.NUMBER },
                    trailingAtr: { type: Type.NUMBER },
                    timeStopDays: { type: Type.NUMBER },
                    maxPositions: { type: Type.NUMBER },
                    positionSizePercent: { type: Type.NUMBER },
                  },
                  required: [
                    'familyName',
                    'description',
                    'thesis',
                    'universe',
                    'respectRegimeFilter',
                    'entryLogic',
                    'entryConditions',
                    'exitLogic',
                    'exitConditions',
                    'stopLoss',
                    'timeStopDays',
                    'maxPositions',
                  ],
                },
              },
            },
            required: ['proposals'],
          },
        },
      },
      SUPERVISOR_MODELS,
      { cacheKey: 'weekly_ai_proposals', cacheTtlMs: WEEKLY_PROPOSAL_TTL_MS, callerTag: 'WEEKLY_AI_PROPOSALS' }
    );

    const parsed = JSON.parse((genRes.text || '{}').trim());
    const proposals = Array.isArray(parsed?.proposals) ? parsed.proposals : [];

    for (const raw of proposals.slice(0, 4)) {
      const check = validateCustomStrategySpec(raw);
      if (check.valid && check.spec) {
        validated.push(check.spec);
        addServerLog(
          'SUPERVISOR_REVIEW',
          'INFO',
          `Supervisor (${modelUsed}) proposed testable JSON family: ${check.spec.familyName}`,
          check.spec.description,
          undefined,
          'SUPERVISOR_CIO'
        );
      } else {
        const famName = String(raw?.familyName || 'Unnamed Proposal');
        rejected.push({
          familyName: famName,
          rawProposal: raw,
          rejectionReasons: check.reasons,
        });
        addServerLog(
          'SUPERVISOR_REVIEW',
          'WARNING',
          `Rejected untestable Supervisor JSON proposal '${famName}'`,
          check.reasons.join(' | '),
          undefined,
          'SUPERVISOR_CIO'
        );
      }
    }

    if (serverState) {
      serverState.weeklyAiProposalsCache = {
        timestamp: Date.now(),
        validated,
        rejected,
      };
      persistStateToDisk();
    }
  } catch (err: any) {
    lastWeeklyProposalFailureAt = Date.now();
    console.warn('[Supervisor AI Proposal] AI unavailable, rules-only:', err.message);
    addServerLog(
      'SUPERVISOR_REVIEW',
      'WARNING',
      'AI unavailable, rules-only (Weekly AI strategy proposals)',
      err.message,
      undefined,
      'SUPERVISOR_CIO'
    );
  }

  return { validated, rejected };
}

// MULTI-FAMILY STRATEGY DISCOVERY & WALK-FORWARD OPTIMIZER:
// Evaluates 5 built-in families + Gemini Pro AI-proposed JSON families across 3-year 6-fold rolling walk-forward + low-correlation portfolio
async function runStrategyOptimizerServer(force = false): Promise<OptimizerRunResult | null> {
  if (serverState?.isOptimizing) {
    return serverState.optimizerResult || null;
  }
  if (!force && serverState?.optimizerResult?.familySummaries?.length) {
    return serverState.optimizerResult;
  }

  try {
    if (serverState) serverState.isOptimizing = true;
    console.log('[Optimizer] Running Multi-Family 3-year 6-fold rolling walk-forward strategy discovery...');
    addServerLog(
      'SUPERVISOR_REVIEW',
      'INFO',
      'Supervisor CIO launched Multi-Family 3-Year 6-Fold Strategy Discovery',
      'Testing Mean Reversion, Extreme Fear Accumulation, Volatility Squeeze Breakout, RS Rotation, Trend Following, and Supervisor AI-Proposed JSON families + Low-Correlation Portfolio.',
      undefined,
      'SUPERVISOR_CIO'
    );

    const topSymbols = ['BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'ETHUSDT', 'AVAXUSDT', 'LINKUSDT', 'XRPUSDT'];
    const candlesBySymbol: Record<string, Candle[]> = {};

    // Fetch 3+ years of daily BTC, 1h candles (cached), perp funding rates (cached), and F&G (?limit=0)
    const [btcDaily, fngHistory, candles1hBySymbol, fundingHistoryBySymbol] = await Promise.all([
      fetchMultiBatchDaily('BTCUSDT', 1500),
      fetchHistoricalFearAndGreed(),
      fetchMultiBatch1hCached(topSymbols, 26280),
      fetchMultiBatchFundingCached(topSymbols, 1095),
    ]);

    for (const sym of topSymbols) {
      const candles = await fetchMultiBatch4h(sym, 6570);
      if (candles.length > 0) candlesBySymbol[sym] = candles;
    }

    if (!candlesBySymbol['BTCUSDT'] || btcDaily.length < 500) {
      throw new Error('Insufficient historical data for 3-year rolling walk-forward optimizer.');
    }

    const champBacktest = serverState?.championBacktest || {
      passesGate: false,
      profitFactor: 0.79,
      expectancy: -10.54,
      winRate: 40.3,
      netPnl: -706.26,
    };

    // Ask Supervisor (Gemini Pro) to propose new structured JSON strategy families and validate them
    const { validated: aiProposalsValidated, rejected: aiProposalsRejected } =
      await proposeNewStrategyFamiliesWithSupervisor(champBacktest);

    const result = runMultiFamilyStrategyOptimizer(
      candlesBySymbol,
      btcDaily,
      fngHistory,
      aiProposalsValidated,
      aiProposalsRejected,
      candles1hBySymbol,
      fundingHistoryBySymbol
    );

    result.championBacktestGate = {
      passesGate: Boolean(champBacktest.passesGate),
      profitFactor: champBacktest.profitFactor,
      expectancy: champBacktest.expectancy,
      winRate: champBacktest.winRate,
      netPnl: champBacktest.netPnl,
    };

    // Supervisor CIO Plain-Language Explanation via Gemini
    let supervisorAnalysis = '';
    try {
      const familySummaryForPrompt = result.familySummaries.map((fs) => ({
        family: fs.familyLabel,
        tested: fs.candidatesTested,
        qualified: fs.qualifiedCount,
        bestCandidate: fs.bestCandidate
          ? {
              name: fs.bestCandidate.name,
              mtf: fs.bestCandidate.params.mtfConfirmation || 'NONE',
              inSampleTrades: fs.bestCandidate.inSample.totalTrades,
              inSamplePF: fs.bestCandidate.inSample.profitFactor,
              outOfSampleTrades: fs.bestCandidate.outOfSample.totalTrades,
              outOfSamplePF: fs.bestCandidate.outOfSample.profitFactor,
              outOfSampleExp: fs.bestCandidate.outOfSample.expectancy,
              maxDD: fs.bestCandidate.outOfSample.maxDrawdownPercent,
              foldsWon: `${fs.bestCandidate.profitableFoldsCount}/6`,
              qualifies: fs.bestCandidate.qualifies,
              disqualificationReasons: fs.bestCandidate.disqualificationReasons,
            }
          : null,
      }));

      const prompt = `
You are the Chief Investment Officer and Head of Quantitative Risk (Supervisor Agent) of an institutional crypto fund.
You just completed a 3-year, 6-fold rolling walk-forward strategy discovery search across ${result.totalCandidatesEvaluated} unique candidates spanning 12 strategy families (Longs, 2x Perp Shorts, Grid Trading, Delta-Neutral Funding Carry, and AI-Proposed JSON families) using real Binance 1h/4h candles, real USDT-M 8h funding rates from fapi.binance.com, 0.1% spot / 0.05% perp fees + slippage, and real historical Fear & Greed (${result.fearGreedRecordsCount || 0} days).

PER-FAMILY RESULTS:
${JSON.stringify(familySummaryForPrompt, null, 2)}

AI-PROPOSED FAMILIES VALIDATED: ${result.aiProposalsValidated.map((p) => p.familyName).join(', ') || 'None'}
AI-PROPOSED FAMILIES REJECTED: ${result.aiProposalsRejected.map((p) => `${p.familyName} (${p.rejectionReasons.join('; ')})`).join(', ') || 'None'}

MULTI-STRATEGY PORTFOLIO WALK-FORWARD RESULT:
${JSON.stringify(result.portfolioResult, null, 2)}

OVERALL DISCOVERY STATUS: ${result.status}

Write an executive, plain-language CIO assessment (3-4 crisp paragraphs):
1. Compare Long vs Short (2x perp), Grid, Funding Carry, and AI-Proposed families across the 3-year 6-fold walk-forward, noting MTF (1h/4h/1d) impact and exact trade counts, profit factors, and folds won.
2. Discuss the multi-strategy low-correlation portfolio construction & walk-forward test result (or why no portfolio could be formed if < 2 strategies qualified).
3. State the clear capital governance decision: admitting the qualifying strategy/portfolio into shadow testing or keeping the main paper fund defensive if nothing passed >= 4/6 folds, PF > 1.2, Exp > 0, Max DD < 15%, >= 30 trades. Never sugarcoat a failure.
`;

      const { res: genRes } = await generateWithFallback(
        {
          contents: prompt,
          config: {
            systemInstruction: SUPERVISOR_CIO_SYSTEM_INSTRUCTION,
          },
        },
        SUPERVISOR_MODELS
      );
      supervisorAnalysis = (genRes.text || '').trim();
    } catch (e: any) {
      console.warn('[Optimizer] Gemini analysis fallback:', e.message);
      const famLines = result.familySummaries
        .map(
          (fs) =>
            `${fs.familyLabel}: ${fs.bestCandidate ? `${fs.bestCandidate.name} (${fs.bestCandidate.profitableFoldsCount}/6 folds, OOS ${fs.bestCandidate.outOfSample.totalTrades}T, PF ${fs.bestCandidate.outOfSample.profitFactor})` : 'No candidates'}`
        )
        .join('; ');
      supervisorAnalysis = `Multi-family 3-year 6-fold rolling walk-forward evaluated ${result.totalCandidatesEvaluated} strategies. Summary: ${famLines}. Status: ${result.status}. ${result.portfolioResult?.reason || ''}`;
    }

    result.supervisorAnalysis = supervisorAnalysis;

    if (serverState) {
      serverState.optimizerResult = result;
      serverState.experiments = syncExperimentsWithOptimizer(serverState.experiments, result);
      serverState.supervisorExperimentStats = computeSupervisorExperimentStats(serverState.experiments);

      // Determine whether a combined portfolio OR single best candidate qualified (never admit unverified Grid or Experiment-Only Short RS)
      const gridBest = result.familySummaries?.find((fs) => fs.family === 'GRID_TRADING')?.bestCandidate;
      const gridVerified = Boolean(gridBest?.qualifies && gridBest?.verificationStatus === 'VERIFIED_1H');
      const portHasBlocked = Boolean(
        result.portfolioResult?.strategies?.some(
          (s) =>
            s.family === 'SHORT_RS_ROTATION' ||
            (s.family === 'GRID_TRADING' && !gridVerified)
        )
      );
      const portfolioPassed =
        Boolean(result.portfolioResult?.qualifies) &&
        (result.portfolioResult?.strategies.length || 0) >= 2 &&
        !portHasBlocked;

      if (portfolioPassed && result.portfolioResult) {
        const port = result.portfolioResult;
        serverState.challengerStrategy = {
          id: `challenger_portfolio_${Date.now()}`,
          versionName: `Portfolio (${port.strategies.map((s) => s.familyLabel.split(' ')[0]).join(' + ')})`,
          championVersion: serverState.strategyVersions?.[0]?.version || 'v2.0-quant',
          createdAt: Date.now(),
          status: 'ACTIVE_SHADOW',
          isPortfolio: true,
          portfolioAllocations: port.strategies.map((s) => ({
            candidateId: s.candidateId,
            name: s.name,
            family: s.family,
            weightPercent: s.weightPercent,
          })),
          traderInstructionPrompt: `Execute diversified ${port.strategies.length}-strategy portfolio: ${port.strategies.map((s) => `${s.weightPercent}% ${s.name} (${s.familyLabel})`).join(' | ')}. Strictly obey BTC macro regime filter and hard guardrails.`,
          parameters: {
            minConfidence: 75,
            maxRiskPerTrade: 1.5,
            cashReserveTarget: 25,
            primaryTimeframe: '4h',
            focusRegimes: ['RISK_ON'],
            indicatorWeights: {
              rsi: 0.25,
              trend: 0.3,
              orderBook: 0.1,
              supportResistance: 0.2,
              relativeStrength: 0.25,
            },
          },
          shadowBalance: 10000,
          shadowEquity: 10000,
          shadowPositions: [],
          shadowTrades: [],
          shadowEquityCurve: [{ time: Date.now(), equity: 10000 }],
          stats: {
            tradesCount: 0,
            winningTrades: 0,
            winRate: 0,
            netPnl: 0,
            expectancy: 0,
            maxDrawdown: 0,
            profitFactor: 0,
          },
          evaluationLog: `Admitted Multi-Strategy Portfolio (${port.profitableFoldsCount}/6 folds, OOS PF ${port.outOfSample.profitFactor}, Max DD ${port.outOfSample.maxDrawdownPercent}%).`,
        };

        addServerLog(
          'CHALLENGER_EVAL',
          'SUCCESS',
          `Multi-Family Discovery: Qualified ${port.strategies.length}-strategy Portfolio admitted to Shadow Testing`,
          port.reason,
          { portfolio: port },
          'SUPERVISOR_CIO'
        );
      } else if (
        result.bestCandidate &&
        result.status === 'QUALIFIED_CANDIDATE_FOUND' &&
        result.bestCandidate.verificationStatus !== 'PENDING_VERIFICATION' &&
        result.bestCandidate.verificationStatus !== 'EXPERIMENT_ONLY'
      ) {
        const best = result.bestCandidate;
        serverState.challengerStrategy = {
          id: best.id,
          versionName: `Challenger ${best.name}`,
          championVersion: serverState.strategyVersions?.[0]?.version || 'v2.0-quant',
          createdAt: Date.now(),
          status: 'ACTIVE_SHADOW',
          family: best.family,
          traderInstructionPrompt: `Execute ${best.familyLabel} strategy (${best.name}): ${best.parameterSummary}. Respect all hard risk guardrails.`,
          parameters: {
            minConfidence: 75,
            maxRiskPerTrade: 1.5,
            cashReserveTarget: 25,
            primaryTimeframe: '4h',
            focusRegimes: best.family === 'FEAR_BUYING' ? ['RISK_ON', 'RISK_OFF'] : ['RISK_ON'],
            indicatorWeights: {
              rsi: best.family === 'MEAN_REVERSION' ? 0.4 : 0.2,
              trend: best.family === 'TREND_FOLLOWING' ? 0.4 : 0.2,
              orderBook: 0.1,
              supportResistance: 0.2,
              relativeStrength: best.family === 'RS_ROTATION' ? 0.5 : 0.2,
            },
          },
          shadowBalance: 10000,
          shadowEquity: 10000,
          shadowPositions: [],
          shadowTrades: [],
          shadowEquityCurve: [{ time: Date.now(), equity: 10000 }],
          stats: {
            tradesCount: 0,
            winningTrades: 0,
            winRate: 0,
            netPnl: 0,
            expectancy: 0,
            maxDrawdown: 0,
            profitFactor: 0,
          },
          evaluationLog: `Admitted ${best.familyLabel} candidate ${best.name} (${best.profitableFoldsCount}/6 folds, OOS PF ${best.outOfSample.profitFactor}).`,
        };

        addServerLog(
          'CHALLENGER_EVAL',
          'SUCCESS',
          `Multi-Family Discovery: ${best.name} (${best.familyLabel}) QUALIFIED and admitted as Challenger`,
          `IS: ${best.inSample.totalTrades}T (PF ${best.inSample.profitFactor}) | OOS: ${best.outOfSample.totalTrades}T (PF ${best.outOfSample.profitFactor}) | Folds: ${best.profitableFoldsCount}/6`,
          { candidate: best },
          'SUPERVISOR_CIO'
        );
      } else {
        // Nothing qualified across all families -> remove challenger and stay 100% USDT cash
        serverState.challengerStrategy = null;

        addServerLog(
          'CHALLENGER_EVAL',
          'WARNING',
          `Multi-Family Discovery: 0 / ${result.totalCandidatesEvaluated} strategies passed the 6-fold hurdle. Staying in 100% USDT cash.`,
          'No family achieved >= 4/6 profitable folds, PF > 1.2, Expectancy > $0, Max DD < 15%, and >= 30 IS/OOS trades.',
          { result },
          'SUPERVISOR_CIO'
        );
      }

      persistStateToDisk();
    }

    return result;
  } catch (err: any) {
    console.error('[Optimizer Error]', err);
    addServerLog('ERROR', 'ERROR', `Strategy Optimizer failed: ${err.message}`, undefined, undefined, 'SUPERVISOR_CIO');
    return null;
  } finally {
    if (serverState) serverState.isOptimizing = false;
  }
}

// Multi-coin analysis across the ~20 liquid universe
async function buildUniverseIntelligenceTable(symbols: string[]) {
  const tableRows: string[] = [];
  const topPrices: Record<string, number> = {};

  // Process in small batches of 5 to respect rate limits
  const batchSize = 5;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const chunk = symbols.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async (sym) => {
        try {
          const [k1h, k4h, k1d] = await Promise.all([
            fetchKlinesFromBinance(sym, '1h', 50),
            fetchKlinesFromBinance(sym, '4h', 35),
            fetchKlinesFromBinance(sym, '1d', 30),
          ]);

          if (k1h.length > 0) {
            const lastClose = k1h[k1h.length - 1].close;
            topPrices[sym] = lastClose;

            const ind1h = computeFullIndicatorSet(k1h);
            const ind4h = k4h.length > 0 ? computeFullIndicatorSet(k4h) : null;
            const ind1d = k1d.length > 0 ? computeFullIndicatorSet(k1d) : null;

            tableRows.push(
              `${sym}: Price=$${lastClose.toLocaleString()} | 1h: RSI=${ind1h.rsi}, Trend=${ind1h.trend.bias}, ATR%=${ind1h.atrPercent}% | 4h: RSI=${ind4h?.rsi ?? 'N/A'}, Trend=${ind4h?.trend.bias ?? 'N/A'} | 1d: RSI=${ind1d?.rsi ?? 'N/A'}, Trend=${ind1d?.trend.bias ?? 'N/A'}`
            );
          }
        } catch {}
      })
    );
  }

  return { tableRows, topPrices };
}

// -------------------------------------------------------------
// AUTONOMOUS ENGINE: POSITION MONITORING (STOPS, TP, TRAILING)
// Runs every 10 seconds continuously
// -------------------------------------------------------------
let lastMonitorPersistAt = 0;

async function runPositionMonitor() {
  if (!serverState) return;

  const now = Date.now();
  serverState.lastMonitorAt = now;

  const positions: Position[] = serverState.positions || [];
  const challenger: ChallengerStrategy | null = serverState.challengerStrategy;
  const shadowPositions: Position[] = challenger?.shadowPositions || [];
  const experiments: LiveExperimentAccount[] = serverState.experiments || [];
  const experimentOpenPositions: Position[] = experiments.flatMap((e) => e.positions || []);

  if (positions.length === 0 && shadowPositions.length === 0 && experimentOpenPositions.length === 0) {
    if (now - lastMonitorPersistAt >= 60000) {
      lastMonitorPersistAt = now;
      persistStateToDisk();
    }
    return;
  }

  // 1. Gather all active symbols to query live prices
  const activeSymbols = Array.from(
    new Set([
      ...positions.map((p) => p.symbol),
      ...shadowPositions.map((p) => p.symbol),
      ...experimentOpenPositions.map((p) => p.symbol),
    ])
  );

  const priceMap: Record<string, number> = { ...(serverState.livePrices || {}) };
  await Promise.all(
    activeSymbols.map(async (sym) => {
      const p = await fetchLiveBinancePrice(sym);
      if (p !== null) priceMap[sym] = p;
    })
  );
  serverState.livePrices = priceMap;

  // 2. Macro Regime & Market Intelligence Position Handling:
  const isCurrentRiskOff = serverState.macroRegime?.isRiskOff ?? false;
  const tightenForIntel = Boolean(serverState.marketIntelligence?.tightenStops);
  if ((isCurrentRiskOff || tightenForIntel) && positions.length > 0) {
    for (const pos of positions) {
      const curPrice = priceMap[pos.symbol] || pos.currentPrice;
      if (pos.side === 'LONG') {
        const bePrice = Number((pos.entryPrice * 1.001).toFixed(2));
        if (pos.stopLoss < bePrice && curPrice >= pos.entryPrice) {
          pos.stopLoss = bePrice;
          pos.isTrailing = true;
          addServerLog(
            'RISK_GUARDRAIL',
            'INFO',
            `Stop tightened to Breakeven for ${pos.symbol} ($${bePrice}) due to ${tightenForIntel ? 'Market Intelligence Event Risk' : 'RISK_OFF macro regime'}`,
            `Preserving capital via risk-reduction guardrail.`,
            undefined,
            'SUPERVISOR_CIO'
          );
        }
      } else if (pos.side === 'SHORT' && (tightenForIntel || !isCurrentRiskOff)) {
        const bePrice = Number((pos.entryPrice * 0.999).toFixed(2));
        if (pos.stopLoss > bePrice && curPrice <= pos.entryPrice) {
          pos.stopLoss = bePrice;
          pos.isTrailing = true;
        }
      }
    }
  }

  // Settle any newly crossed 8h perpetual funding windows on main & shadow positions
  const liveFunding =
    positions.some((p) => p.side === 'SHORT' || (p.leverage && p.leverage > 1)) ||
    shadowPositions.some((p) => p.side === 'SHORT' || (p.leverage && p.leverage > 1)) ||
    experiments.some((e) => e.positions.some((p) => p.side === 'SHORT' || p.isCarry || (p.leverage && p.leverage > 1)))
      ? await fetchLiveFuturesFundingSnapshot()
      : undefined;

  if (positions.length > 0 && liveFunding) {
    settleFundingForPositions(positions, fundingHistoryMemoryCache, liveFunding, priceMap, now);
  }
  if (shadowPositions.length > 0 && liveFunding) {
    settleFundingForPositions(shadowPositions, fundingHistoryMemoryCache, liveFunding, priceMap, now);
  }

  // 3. Monitor Champion Positions
  if (positions.length > 0) {
    const { activePositions, closedTrades } = updatePositionsState(
      positions,
      priceMap,
      serverState.riskConfig
    );

    if (activePositions.length !== positions.length) {
      serverState.positions = activePositions;

      for (const { position, exitPrice, exitReason } of closedTrades) {
        const finalized = finalizeClosedTrade(position, exitPrice, exitReason, serverState.riskConfig);
        const marginBase = position.marginUsd && position.marginUsd > 0 ? position.marginUsd : position.sizeUsd;
        serverState.balance = Number((serverState.balance + marginBase + finalized.realizedPnl).toFixed(2));
        serverState.tradeJournal = [finalized, ...(serverState.tradeJournal || [])];
        serverState.closedTradesSinceLastReview = (serverState.closedTradesSinceLastReview || 0) + 1;

        addServerLog(
          'EXECUTION',
          finalized.realizedPnl >= 0 ? 'SUCCESS' : 'WARNING',
          `Position Closed: ${position.symbol} (${exitReason}) | PnL: ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)} (${finalized.rMultiple}R)`,
          `Exit Price: $${exitPrice} | Return: ${finalized.realizedPnlPercent}%`,
          { tradeId: finalized.id, pnl: finalized.realizedPnl },
          'SYSTEM'
        );

        // Async Post-trade audit with Supervisor CIO
        auditTradeWithSupervisor(finalized, position).catch((e) =>
          console.warn('[Supervisor] Post-trade audit error:', e.message)
        );
      }
      updateChampionPerformance();
      persistStateToDisk();
    }
  }

  // 3. Monitor Challenger Shadow Positions
  if (challenger && challenger.status === 'ACTIVE_SHADOW' && shadowPositions.length > 0) {
    const { activePositions: activeShadow, closedTrades: closedShadow } = updatePositionsState(
      shadowPositions,
      priceMap,
      serverState.riskConfig
    );

    if (activeShadow.length !== shadowPositions.length) {
      challenger.shadowPositions = activeShadow;
      challenger.shadowTrades = challenger.shadowTrades || [];
      challenger.shadowBalance = challenger.shadowBalance ?? 10000;

      for (const { position, exitPrice, exitReason } of closedShadow) {
        const finalized = finalizeClosedTrade(position, exitPrice, exitReason, serverState.riskConfig);
        const marginBase = position.marginUsd && position.marginUsd > 0 ? position.marginUsd : position.sizeUsd;
        challenger.shadowTrades = [finalized, ...challenger.shadowTrades];
        challenger.shadowBalance = Number((challenger.shadowBalance + marginBase + finalized.realizedPnl).toFixed(2));

        const unrealizedShadow = activeShadow.reduce((acc, p) => acc + (p.unrealizedPnl || 0), 0);
        challenger.shadowEquity = Number((challenger.shadowBalance + unrealizedShadow).toFixed(2));

        challenger.shadowEquityCurve = [
          ...(challenger.shadowEquityCurve || [{ time: Date.now() - 3600000, equity: 10000 }]),
          { time: Date.now(), equity: challenger.shadowEquity },
        ].slice(-100);

        // Update Challenger Stats
        const count = challenger.shadowTrades.length;
        const wins = challenger.shadowTrades.filter((t) => t.realizedPnl > 0).length;
        const net = challenger.shadowTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
        const winRate = Number(((wins / count) * 100).toFixed(1));
        const expectancy = Number((net / count).toFixed(2));

        const grossGains = challenger.shadowTrades
          .filter((t) => t.realizedPnl > 0)
          .reduce((a, b) => a + b.realizedPnl, 0);
        const grossLosses = Math.abs(
          challenger.shadowTrades
            .filter((t) => t.realizedPnl < 0)
            .reduce((a, b) => a + b.realizedPnl, 0)
        );
        const profitFactor = grossLosses > 0 ? Number((grossGains / grossLosses).toFixed(2)) : grossGains > 0 ? 99.9 : 0;

        // Max drawdown calculation
        let peak = 10000;
        let maxDd = 0;
        for (const pt of challenger.shadowEquityCurve) {
          if (pt.equity > peak) peak = pt.equity;
          const dd = ((peak - pt.equity) / peak) * 100;
          if (dd > maxDd) maxDd = dd;
        }

        challenger.stats = {
          tradesCount: count,
          winningTrades: wins,
          winRate,
          netPnl: Number(net.toFixed(2)),
          expectancy,
          profitFactor,
          maxDrawdown: Number(maxDd.toFixed(2)),
        };

        addServerLog(
          'CHALLENGER_EVAL',
          finalized.realizedPnl >= 0 ? 'SUCCESS' : 'WARNING',
          `Shadow Trade Closed for Challenger: ${position.symbol} (${exitReason}) | PnL: ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)}`,
          `Challenger Progress: ${count} trades | WinRate: ${winRate}% | Expectancy: $${expectancy}`,
          { stats: challenger.stats },
          'SUPERVISOR_CIO'
        );

        // Automated Promotion Evaluation: like-for-like comparison over the SAME period (trades closed since challenger.createdAt)
        const champion = serverState.strategyVersions?.find((v: StrategyVersion) => v.isActive) || serverState.strategyVersions?.[0];
        const championTradesSamePeriod = (serverState.tradeJournal || []).filter(
          (t: TradeRecord) => (t.exitTime || 0) >= (challenger.createdAt || 0)
        );
        const samePeriodChampionStats = championTradesSamePeriod.length > 0
          ? computeTradesPerformance(championTradesSamePeriod)
          : (champion?.performance || computeTradesPerformance(serverState.tradeJournal || []));

        const evaluation = evaluateChallengerPromotion(
          {
            expectancy: samePeriodChampionStats.expectancy,
            maxDrawdown: samePeriodChampionStats.maxDrawdown,
            totalTrades: samePeriodChampionStats.totalTrades,
          },
          challenger.stats
        );

        if (evaluation.shouldPromote) {
          // PROMOTE CHALLENGER TO CHAMPION AUTOMATICALLY
          const newChampion: StrategyVersion = {
            version: challenger.versionName.replace('-Challenger', '-Champion'),
            name: `Supervisor Evolved (${challenger.versionName})`,
            createdAt: Date.now(),
            isActive: true,
            isShadow: false,
            systemPrompt: challenger.traderInstructionPrompt || TRADER_PM_SYSTEM_INSTRUCTION,
            parameters: challenger.parameters,
            performance: {
              totalTrades: challenger.stats.tradesCount,
              winRate: challenger.stats.winRate,
              profitFactor: challenger.stats.profitFactor,
              netPnl: challenger.stats.netPnl,
              maxDrawdown: challenger.stats.maxDrawdown,
              expectancy: challenger.stats.expectancy,
            },
            notes: `Promoted automatically by Supervisor CIO after beating predecessor: ${evaluation.reason}`,
          };

          serverState.strategyVersions = [
            newChampion,
            ...serverState.strategyVersions.map((v: StrategyVersion) => ({ ...v, isActive: false })),
          ];
          challenger.status = 'PROMOTED';
          addServerLog(
            'CHALLENGER_EVAL',
            'SUCCESS',
            `CHALLENGER AUTOMATICALLY PROMOTED TO CHAMPION! Version ${newChampion.version} is now active.`,
            evaluation.reason,
            undefined,
            'SUPERVISOR_CIO'
          );
        } else if (evaluation.shouldDiscard) {
          challenger.status = 'DISCARDED';
          addServerLog(
            'CHALLENGER_EVAL',
            'ERROR',
            `Challenger Discarded: Failed to beat Champion after 50 shadow trades.`,
            evaluation.reason,
            undefined,
            'SUPERVISOR_CIO'
          );
        }
      }
      persistStateToDisk();
    }
  }

  // 3b. Monitor Live Paper Experiment Open Positions (isolated from main fund balance)
  if (experiments.length > 0) {
    let currentFng: number | null = null;
    if (experiments.some((e) => e.family === 'FEAR_BUYING' && e.positions.length > 0)) {
      try {
        const fngRes = await fetch('https://api.alternative.me/fng/?limit=1', {
          signal: AbortSignal.timeout(2500),
        });
        if (fngRes.ok) {
          const fngJson: any = await fngRes.json();
          const val = Number(fngJson?.data?.[0]?.value);
          if (Number.isFinite(val)) currentFng = val;
        }
      } catch {}
    }

    const { closedCount } = monitorExperimentPositions(
      experiments,
      priceMap,
      isCurrentRiskOff,
      currentFng,
      serverState.riskConfig,
      liveFunding,
      fundingHistoryMemoryCache,
      serverState.marketIntelligence
    );
    if (closedCount > 0) {
      serverState.supervisorExperimentStats = computeSupervisorExperimentStats(experiments);
      addServerLog(
        'CHALLENGER_EVAL',
        'INFO',
        `EXPERIMENT LAB: ${closedCount} paper experiment trade(s) closed & fed into Supervisor stats`,
        undefined,
        undefined,
        'SUPERVISOR_CIO'
      );
      persistStateToDisk();
    }
  }

  // 4. Check Automatic 12h Performance Review trigger
  const twelveHoursMs = 12 * 3600 * 1000;
  const timeSinceLastReview = Date.now() - (serverState.lastReviewAt || 0);
  const tradesSinceReview = serverState.closedTradesSinceLastReview || 0;

  if ((timeSinceLastReview >= twelveHoursMs || tradesSinceReview >= 10) && !serverState.isReviewing) {
    console.log(`[Supervisor] Auto-triggering 12h Review (Elapsed: ${Math.round(timeSinceLastReview / 3600000)}h, Closed trades: ${tradesSinceReview})`);
    runPerformanceReviewServer().catch((e) => console.warn('[Supervisor] Auto-review failed:', e.message));
  }

  if (Date.now() - lastMonitorPersistAt >= 60000) {
    lastMonitorPersistAt = Date.now();
    persistStateToDisk();
  }
}

// -------------------------------------------------------------
// AUTONOMOUS PORTFOLIO CYCLE (EVERY 5 MINUTES)
// -------------------------------------------------------------
async function runAutonomousCycleServer() {
  if (!serverState || serverState.botStatus !== 'RUNNING' || serverState.isAnalyzing) {
    return;
  }

  serverState.isAnalyzing = true;
  serverState.loopError = null;
  serverState.lastCycleAt = Date.now();
  persistStateToDisk();

  addServerLog(
    'START',
    'INFO',
    `Server Autonomous Cycle Initiated for Crypto Fund`,
    `Universe: ${DEFAULT_UNIVERSE.length} pairs | Model: Gemini Flash for PM, Gemini Pro for Supervisor`,
    undefined,
    'SYSTEM'
  );

  try {
    // 1. All-Universe Analysis: Compute multi-timeframe indicators for all ~20 coins
    const { tableRows, topPrices } = await buildUniverseIntelligenceTable(DEFAULT_UNIVERSE);
    serverState.livePrices = { ...(serverState.livePrices || {}), ...topPrices };

    addServerLog(
      'TA_COMPUTE',
      'SUCCESS',
      `Universe Market Intelligence Compiled for ${tableRows.length} assets`,
      `Computed 1h, 4h, 1d indicators (RSI, EMAs, ATR, VWAP) across universe`,
      undefined,
      'SYSTEM'
    );

    // 2. Relative strength & Sentiment
    const fake24h = Object.keys(topPrices).map((sym) => ({
      symbol: sym,
      baseAsset: sym.replace('USDT', ''),
      quoteAsset: 'USDT',
      price: topPrices[sym],
      change24h: 0,
      high24h: topPrices[sym] * 1.02,
      low24h: topPrices[sym] * 0.98,
      volume24h: 10000000,
    }));
    const rsList = computeRelativeStrength(fake24h);

    // 3. HARD MACRO REGIME COMPUTATION
    const macroRegime = await computeBtcMacroRegime();
    serverState.macroRegime = macroRegime;

    // 4. Current active champion strategy & pre-AI gate/regime/intel checks
    const champion = serverState.strategyVersions?.find((v: StrategyVersion) => v.isActive) || serverState.strategyVersions?.[0];
    const championBacktest = serverState.championBacktest;
    const passesGate = championBacktest
      ? (championBacktest.passesGate ?? (championBacktest.profitFactor > 1.2 && championBacktest.expectancy > 0))
      : false;
    const intelReport: MarketIntelligenceReport | null = serverState.marketIntelligence || null;
    const championSupportsRiskOffShorts = Boolean(
      champion?.parameters?.focusRegimes?.includes('RISK_OFF')
    );

    const currentPositions: Position[] = serverState.positions || [];
    const sumRealized = (serverState.tradeJournal || []).reduce((a: number, b: any) => a + (b.realizedPnl || 0), 0);
    const sumUnrealized = currentPositions.reduce((a, b) => a + (b.unrealizedPnl || 0), 0);
    const equity = Number((10000.0 + sumRealized + sumUnrealized).toFixed(2));
    const heat = calculatePortfolioHeat(currentPositions, equity);

    // Determine whether code guardrails/gate/regime already block all new trading
    let tradingBlockedReason: string | null = null;
    if (!passesGate) {
      tradingBlockedReason = 'Champion failed backtest gate - trading suspended until a passing strategy is promoted';
    } else if (intelReport?.blockNewEntries) {
      tradingBlockedReason = `Market Intelligence blocked new entries (Event Risk Score ${intelReport.riskScore}/100)`;
    } else if (macroRegime.isRiskOff && !championSupportsRiskOffShorts) {
      tradingBlockedReason = `Hard Regime Filter: RISK_OFF blocks new long entries (${macroRegime.reason}) - staying 100% in USDT cash`;
    }

    // Rule-based deterministic fallback / blocked plan generator (zero Gemini calls)
    const buildRuleBasedPortfolioPlan = async (reasonOverride?: string): Promise<PortfolioPlan> => {
      const orders: PortfolioOrder[] = [];
      if (!tradingBlockedReason && equity > 100) {
        const topRs = rsList.filter((r) => (!macroRegime.isRiskOff ? r.rsVsBtc > 0 : r.rsVsBtc < 0)).slice(0, 4);
        for (const item of topRs) {
          if (currentPositions.some((p) => p.symbol === item.symbol)) continue;
          const liveP = topPrices[item.symbol];
          if (!liveP) continue;
          const ind = await getQuickIndicatorsForSymbol(item.symbol);
          if (!ind) continue;
          if (!macroRegime.isRiskOff && liveP > ind.ema50 && ind.ema50 > ind.ema200 && liveP >= ind.ema21 * 0.992) {
            orders.push({
              action: 'BUY',
              symbol: item.symbol,
              entryPrice: liveP,
              stopLoss: Number((liveP - 2.0 * ind.atr).toFixed(2)),
              takeProfit1: Number((liveP + 3.0 * ind.atr).toFixed(2)),
              takeProfit2: Number((liveP + 5.0 * ind.atr).toFixed(2)),
              positionSizePercent: 15,
              conviction: 76,
              timeframe: '4h',
              setupType: 'Rules-Only Trend Pullback (4h EMA21/50/200)',
              reasoning: `Rule-based fallback: positive RS vs BTC and confirmed 4h uptrend (${liveP} > EMA50 ${ind.ema50.toFixed(2)} > EMA200 ${ind.ema200.toFixed(2)}).`,
              risks: ['Macro volatility', 'Rules-only fallback mode'],
            });
            break;
          }
        }
      }

      return {
        id: 'plan_' + Date.now(),
        timestamp: Date.now(),
        marketRegimeView: macroRegime.isRiskOff ? 'RISK_OFF' : 'RISK_ON',
        btcDominanceView: macroRegime.isRiskOff ? 'Defensive BTC downtrend — capital preservation mode' : 'Constructive BTC trend regime',
        cashReserveTarget: tradingBlockedReason ? 100 : orders.length > 0 ? 70 : 100,
        targetAllocations: [
          { asset: 'USDT', targetPercent: 100, currentPercent: 100, role: 'RESERVE' },
        ],
        orders,
        rebalanceReasoning: reasonOverride || tradingBlockedReason || 'Rules-only quantitative evaluation completed cleanly.',
        keyRisks: [macroRegime.reason, 'Systematic risk guardrails active'],
        portfolioHeat: heat,
      };
    };

    let plan: PortfolioPlan;
    if (tradingBlockedReason) {
      // 5a. SKIP PM Gemini call completely when gate, market intel, or regime already blocks trading
      plan = await buildRuleBasedPortfolioPlan(tradingBlockedReason);
      serverState.portfolioPlan = plan;
      if (plan.targetAllocations) serverState.targetAllocations = plan.targetAllocations;
      addServerLog(
        'PORTFOLIO_PLAN',
        'INFO',
        `PM AI skipped (${macroRegime.regime}): ${tradingBlockedReason}`,
        `Saved Gemini quota. Cash Reserve Target: 100% USDT.`,
        undefined,
        'SYSTEM'
      );
    } else {
      // 5b. Consult Portfolio Manager Agent (only when trading is actually permitted)
      const pmPrompt = `
Generate an institutional-grade Crypto Portfolio Plan for this cycle.

PORTFOLIO STATE:
Cash Balance (USDT): $${serverState.balance}
Total Equity: $${equity}
Portfolio Heat (Open Risk %): ${heat}%
Current Positions: ${JSON.stringify(currentPositions.map((p) => ({ symbol: p.symbol, side: p.side, sizeUsd: p.sizeUsd, pnl: p.unrealizedPnl })))}

MACRO REGIME (CODE-ENFORCED FILTER):
Status: ${macroRegime.regime}
Details: ${macroRegime.reason}
BTC Daily Close: $${macroRegime.btcDailyClose.toLocaleString()} vs Daily EMA200: $${macroRegime.btcDailyEma200.toLocaleString()}
BTC 4h EMA50: $${macroRegime.btc4hEma50.toLocaleString()} vs 4h EMA200: $${macroRegime.btc4hEma200.toLocaleString()}
MANDATORY NOTE: When regime is RISK_OFF, the server code REJECTS ALL NEW LONG ENTRIES. Stay in 100% USDT cash reserve.

ALL-UNIVERSE MULTI-TIMEFRAME INDICATOR MATRIX:
${tableRows.join('\n')}

RELATIVE STRENGTH LEADERBOARD:
${JSON.stringify(rsList.slice(0, 10), null, 2)}

ACTIVE CHAMPION STRATEGY PARAMETERS:
${JSON.stringify(champion?.parameters || {}, null, 2)}

STRATEGY MEMORY COMMANDMENTS (LEARNED FROM SUPERVISOR AUDITS):
${JSON.stringify((serverState.strategyMemory || []).slice(0, 8), null, 2)}

CRITICAL MANDATES:
1. Target Allocations: Must include USDT cash reserve (20% to 50% in RISK_ON, 100% in RISK_OFF).
2. Market Regime View: RISK_ON, RISK_OFF, CHOP, TRENDING, or HIGH_VOLATILITY.
3. Orders: Trend-following only. Only buy coins with positive relative strength vs BTC, price > 4h EMA50 > EMA200, entering on pullback to EMA21 or breakout.
   - If market is RISK_OFF, emit NO BUY orders (emit HOLD).
   - For every trade, entryPrice MUST accurately match current live price from the universe matrix.
   - Stop = entry - 2 x ATR(14, 4h); TP1 = entry + 3 x ATR; TP2 = entry + 5 x ATR (enforcing min R:R 1:2.5).
4. Open risk (portfolioHeat) must remain <= 6%.
`;

      addServerLog(
        'PORTFOLIO_PLAN',
        'INFO',
        `Consulting Portfolio Manager Agent (${champion?.version || 'v1.0'})... Macro Regime: ${macroRegime.regime}`,
        undefined,
        undefined,
        'TRADER_PM'
      );

      try {
        const btcPriceBucket = Math.round((topPrices['BTCUSDT'] || 0) / 500);
        const pmCacheKey = `pm_plan_${macroRegime.regime}_${champion?.version || 'v1'}_${currentPositions.length}_${btcPriceBucket}`;
        const { res: pmResponse, modelUsed: pmModel, cached: pmCached } = await generateWithFallback(
          {
            contents: pmPrompt,
            config: {
              systemInstruction: champion?.systemPrompt || TRADER_PM_SYSTEM_INSTRUCTION,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  marketRegimeView: { type: Type.STRING },
                  btcDominanceView: { type: Type.STRING },
                  cashReserveTarget: { type: Type.NUMBER },
                  targetAllocations: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        asset: { type: Type.STRING },
                        targetPercent: { type: Type.NUMBER },
                        role: { type: Type.STRING },
                      },
                      required: ['asset', 'targetPercent', 'role'],
                    },
                  },
                  orders: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        action: { type: Type.STRING },
                        symbol: { type: Type.STRING },
                        entryPrice: { type: Type.NUMBER },
                        stopLoss: { type: Type.NUMBER },
                        takeProfit1: { type: Type.NUMBER },
                        takeProfit2: { type: Type.NUMBER },
                        positionSizePercent: { type: Type.NUMBER },
                        conviction: { type: Type.NUMBER },
                        timeframe: { type: Type.STRING },
                        setupType: { type: Type.STRING },
                        reasoning: { type: Type.STRING },
                        risks: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['action', 'symbol', 'entryPrice', 'stopLoss', 'takeProfit1', 'takeProfit2', 'conviction', 'setupType', 'reasoning', 'risks'],
                    },
                  },
                  rebalanceReasoning: { type: Type.STRING },
                  keyRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  portfolioHeat: { type: Type.NUMBER },
                },
                required: ['marketRegimeView', 'btcDominanceView', 'cashReserveTarget', 'targetAllocations', 'orders', 'rebalanceReasoning', 'keyRisks', 'portfolioHeat'],
              },
            },
          },
          PM_MODELS,
          { cacheKey: pmCacheKey, cacheTtlMs: 15 * 60 * 1000, callerTag: 'TRADER_PM' }
        );

        plan = JSON.parse((pmResponse.text || '{}').trim());
        plan.id = 'plan_' + Date.now();
        plan.timestamp = Date.now();
        serverState.portfolioPlan = plan;
        if (plan.targetAllocations) serverState.targetAllocations = plan.targetAllocations;

        addServerLog(
          'PORTFOLIO_PLAN',
          'SUCCESS',
          `Portfolio Plan Formulated (${pmModel}${pmCached ? ', cached' : ''}): Regime=${plan.marketRegimeView}, CashTarget=${plan.cashReserveTarget}%, Orders=${plan.orders?.length || 0}`,
          plan.rebalanceReasoning,
          undefined,
          'TRADER_PM'
        );
      } catch (pmErr: any) {
        addServerLog(
          'GEMINI_CALL',
          'WARNING',
          'AI unavailable, rules-only',
          `PM Gemini fallback triggered: ${pmErr?.message || 'Unknown error'}`,
          undefined,
          'SYSTEM'
        );
        plan = await buildRuleBasedPortfolioPlan(
          `AI unavailable, rules-only: quantitative trend engine evaluated ${tableRows.length} pairs.`
        );
        serverState.portfolioPlan = plan;
        if (plan.targetAllocations) serverState.targetAllocations = plan.targetAllocations;
      }
    }

    // 6. Evaluate Orders & Pre-Trade Audit by Supervisor CIO (Gemini Pro)
    const proposedOrders = plan.orders || [];

    if (proposedOrders.length === 0 || proposedOrders.every((o) => o.action === 'HOLD')) {
      const holdDecision: AIDecision = {
        action: 'HOLD',
        symbol: 'BTCUSDT',
        entryPrice: topPrices['BTCUSDT'] || 80000,
        stopLoss: (topPrices['BTCUSDT'] || 80000) * 0.98,
        takeProfit1: (topPrices['BTCUSDT'] || 80000) * 1.04,
        takeProfit2: (topPrices['BTCUSDT'] || 80000) * 1.06,
        positionSizePercent: 0,
        confidence: 85,
        timeframe: '15m',
        setupType: 'Capital Preservation / Cash Hold',
        reasoning: plan.rebalanceReasoning || 'Preserving capital in accordance with portfolio plan.',
        risks: plan.keyRisks || ['Market chop risk'],
        rawTimestamp: Date.now(),
        validationStatus: 'APPROVED',
      };
      serverState.decisionsFeed = [holdDecision, ...(serverState.decisionsFeed || []).slice(0, 99)];
    }

    for (const order of proposedOrders) {
      if (order.action === 'HOLD') continue;

      // 0. HISTORICAL VALIDATION GATE CHECK
      if (!passesGate && (order.action === 'BUY' || order.action === 'SELL' || order.action === 'ADD' || !order.action)) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          'Champion failed backtest gate - trading suspended until a passing strategy is promoted',
          `Active Champion backtest failed gate (PF: ${championBacktest?.profitFactor ?? 'N/A'} < 1.2, Expectancy: $${championBacktest?.expectancy ?? 'N/A'} <= $0). All new entries blocked until a qualifying strategy is promoted.`,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      // 0b. MARKET-INTELLIGENCE EVENT RISK GUARDRAIL (RISK-REDUCTION ONLY)
      if (intelReport?.blockNewEntries) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          `Market Intelligence Agent BLOCKED ${order.action} ${order.symbol} (Event Risk Score ${intelReport.riskScore}/100)`,
          intelReport.summary,
          undefined,
          'SUPERVISOR_CIO'
        );
        continue;
      }

      // 1. ASYMMETRIC HARD REGIME FILTER IN CODE:
      // In RISK_OFF: LONGs strictly blocked; SHORTs (<=2x perp) allowed only if Champion passed gate.
      // In RISK_ON: SHORTs strictly blocked; LONGs allowed.
      if ((order.action === 'BUY' || order.action === 'ADD' || !order.action) && macroRegime.isRiskOff) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          `Hard Regime Filter REJECTED ${order.action} on ${order.symbol}: Macro Regime is RISK_OFF`,
          `${macroRegime.reason}. In RISK_OFF, all new long entries are strictly prohibited by code.`,
          undefined,
          'SYSTEM'
        );
        continue;
      }
      if (order.action === 'SELL' && !macroRegime.isRiskOff) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          `Hard Regime Filter REJECTED SHORT on ${order.symbol}: Macro Regime is RISK_ON`,
          `${macroRegime.reason}. In RISK_ON, new short entries are strictly prohibited by code.`,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      // 2. 48-HOUR POST-LOSS COOLDOWN CHECK
      const cooldown = checkSymbolCooldown(serverState.tradeJournal || [], order.symbol, 48);
      if (cooldown.isCoolingDown) {
        addServerLog(
          'RISK_GUARDRAIL',
          'WARNING',
          `Hard Guardrail BLOCKED order on ${order.symbol}: 48h Post-Loss Cooldown Active`,
          cooldown.reason,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      // 3. STRICT 1% PRICE ASSERTION AGAINST LIVE BINANCE PRICE OF THAT SPECIFIC COIN
      const livePrice = await fetchLiveBinancePrice(order.symbol);
      if (!livePrice) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          `Order Rejected for ${order.symbol}: Could not obtain verified live price from Binance.`,
          `Strict price assertion requires real live market data.`,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      const deviation = Math.abs(order.entryPrice - livePrice) / livePrice;
      if (deviation > 0.01) {
        addServerLog(
          'RISK_GUARDRAIL',
          'ERROR',
          `Price Assertion REJECTED ${order.symbol}: Entry $${order.entryPrice} deviates ${(deviation * 100).toFixed(2)}% from live price ($${livePrice.toLocaleString()}).`,
          `Maximum permitted deviation is 1.0%. Order blocked to prevent execution at stale/hallucinated price.`,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      // 4. TREND-FOLLOWING FILTER (Price vs 4h EMA50 vs EMA200)
      const coinIndicators = await getQuickIndicatorsForSymbol(order.symbol);
      if (coinIndicators && order.action === 'BUY') {
        const isBullishTrend = coinIndicators.ema50 > coinIndicators.ema200 && livePrice > coinIndicators.ema50;
        if (!isBullishTrend) {
          addServerLog(
            'RISK_GUARDRAIL',
            'WARNING',
            `Trend Filter REJECTED ${order.symbol}: Not in confirmed 4h uptrend`,
            `Price: $${livePrice} | 4h EMA50: $${coinIndicators.ema50.toFixed(2)} | 4h EMA200: $${coinIndicators.ema200.toFixed(2)}. Requires Price > 4h EMA50 > EMA200.`,
            undefined,
            'SYSTEM'
          );
          continue;
        }
      } else if (coinIndicators && order.action === 'SELL') {
        const isBearishTrend = coinIndicators.ema50 < coinIndicators.ema200 && livePrice < coinIndicators.ema50;
        if (!isBearishTrend) {
          addServerLog(
            'RISK_GUARDRAIL',
            'WARNING',
            `Trend Filter REJECTED SHORT ${order.symbol}: Not in confirmed 4h downtrend`,
            `Price: $${livePrice} | 4h EMA50: $${coinIndicators.ema50.toFixed(2)} | 4h EMA200: $${coinIndicators.ema200.toFixed(2)}. Requires Price < 4h EMA50 < EMA200.`,
            undefined,
            'SYSTEM'
          );
          continue;
        }
      }

      // 5. CONSECUTIVE LOSSES + MARKET INTELLIGENCE RISK-REDUCTION MULTIPLIER
      const lossStreak = getConsecutiveLossMultiplier(serverState.tradeJournal || []);
      const intelRiskMult = Math.max(0.25, Math.min(1.0, intelReport?.sizeMultiplier ?? 1.0));
      if (lossStreak.riskMultiplier < 1.0) {
        addServerLog(
          'RISK_GUARDRAIL',
          'INFO',
          `Risk Multiplier Halved on ${order.symbol}: ${lossStreak.reason}`,
          undefined,
          undefined,
          'SYSTEM'
        );
      }

      // 6. ATR STOPS & TARGETS
      const coinAtr = coinIndicators?.atr || (livePrice * 0.02);
      const isLong = order.action === 'BUY';
      const effLeverage = isLong ? 1 : HARD_GUARDRAILS.MAX_PERP_LEVERAGE;
      const stopLoss = isLong ? Number((livePrice - 2.0 * coinAtr).toFixed(2)) : Number((livePrice + 2.0 * coinAtr).toFixed(2));
      const takeProfit1 = isLong ? Number((livePrice + 3.0 * coinAtr).toFixed(2)) : Number((livePrice - 3.0 * coinAtr).toFixed(2));
      const takeProfit2 = isLong ? Number((livePrice + 5.0 * coinAtr).toFixed(2)) : Number((livePrice - 5.0 * coinAtr).toFixed(2));

      order.stopLoss = stopLoss;
      order.takeProfit1 = takeProfit1;
      order.takeProfit2 = takeProfit2;

      const isBtc = order.symbol.startsWith('BTC');
      const effectiveRiskConfig = {
        ...serverState.riskConfig,
        maxRiskPerTrade: Number((serverState.riskConfig.maxRiskPerTrade * lossStreak.riskMultiplier * intelRiskMult).toFixed(2)),
      };

      const sizing = calculateVolatilityPositionSize({
        equity,
        entryPrice: livePrice,
        stopLossPrice: order.stopLoss,
        atr: coinAtr,
        conviction: order.conviction,
        isBtc,
        activePositions: serverState.positions,
        riskConfig: effectiveRiskConfig,
        leverage: effLeverage,
      });

      if (!sizing.allowed) {
        addServerLog(
          'RISK_GUARDRAIL',
          'WARNING',
          `Hard Guardrail BLOCKED order on ${order.symbol}: ${sizing.reason}`,
          undefined,
          undefined,
          'SYSTEM'
        );
        continue;
      }

      // Supervisor CIO Pre-Trade Audit (only when an actual order passes all code guardrails)
      const auditPrompt = `
As the Chief Investment Officer and Head of Risk, audit this proposed order BEFORE execution.

PROPOSED ORDER:
${JSON.stringify({ ...order, verifiedLivePrice: livePrice }, null, 2)}

PORTFOLIO STATE:
Equity: $${equity}
USDT Balance: $${serverState.balance}
Current Heat: ${heat}%

Audit Checklist:
1. Is the entry justified by multi-timeframe confluence and market regime?
2. Does it risk over-concentration or high correlation?
3. Is risk/reward at least 1:2?
4. Is sizing appropriate for conviction (${order.conviction})?
5. Detect any behavioral bias: FOMO, revenge trading, chasing pumps.

Decision: APPROVE, REDUCE_SIZE, or VETO.
`;

      addServerLog(
        'SUPERVISOR_PRE_AUDIT',
        'INFO',
        `Supervisor CIO auditing proposed order: ${order.action} ${order.symbol}...`,
        undefined,
        undefined,
        'SUPERVISOR_CIO'
      );

      let audit: SupervisorAuditResult;
      try {
        const preAuditCacheKey = `pre_audit_${order.symbol}_${order.action}_${macroRegime.regime}`;
        const { res: auditRes } = await generateWithFallback(
          {
            contents: auditPrompt,
            config: {
              systemInstruction: SUPERVISOR_CIO_SYSTEM_INSTRUCTION,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  decision: { type: Type.STRING },
                  modifiedSizePercent: { type: Type.NUMBER },
                  auditScore: { type: Type.NUMBER },
                  auditReason: { type: Type.STRING },
                  detectedBiasesOrViolations: { type: Type.ARRAY, items: { type: Type.STRING } },
                  ruleChecks: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        rule: { type: Type.STRING },
                        passed: { type: Type.BOOLEAN },
                        comment: { type: Type.STRING },
                      },
                      required: ['rule', 'passed', 'comment'],
                    },
                  },
                },
                required: ['decision', 'auditScore', 'auditReason', 'detectedBiasesOrViolations', 'ruleChecks'],
              },
            },
          },
          SUPERVISOR_MODELS,
          { cacheKey: preAuditCacheKey, cacheTtlMs: 10 * 60 * 1000, callerTag: 'PRE_TRADE_AUDIT' }
        );

        audit = JSON.parse((auditRes.text || '{}').trim());
        audit.id = 'audit_' + Date.now();
        audit.timestamp = Date.now();
        audit.orderSymbol = order.symbol;
        audit.orderAction = order.action as any;
      } catch (auditErr: any) {
        addServerLog(
          'SUPERVISOR_PRE_AUDIT',
          'WARNING',
          'AI unavailable, rules-only',
          `Pre-trade audit fallback for ${order.action} ${order.symbol}: ${auditErr?.message || 'Gemini unavailable'}`,
          undefined,
          'SUPERVISOR_CIO'
        );
        audit = {
          id: 'audit_' + Date.now(),
          timestamp: Date.now(),
          orderSymbol: order.symbol,
          orderAction: order.action as any,
          decision: 'APPROVE',
          auditScore: 80,
          auditReason: 'AI unavailable, rules-only: Order passed hard regime, cooldown, price, 4h trend, and ATR sizing guardrails.',
          detectedBiasesOrViolations: [],
          ruleChecks: [
            { rule: 'Macro Regime Filter', passed: true, comment: macroRegime.reason },
            { rule: 'ATR Sizing & Heat Guardrails', passed: true, comment: `Size $${sizing.sizeUsd.toFixed(0)} within risk limits` },
          ],
        };
      }
      serverState.supervisorAudits = [audit, ...(serverState.supervisorAudits || []).slice(0, 99)];

      if (audit.decision === 'VETO') {
        addServerLog(
          'SUPERVISOR_PRE_AUDIT',
          'ERROR',
          `Supervisor VETOED ${order.action} ${order.symbol} (Score: ${audit.auditScore}/100)`,
          audit.auditReason,
          undefined,
          'SUPERVISOR_CIO'
        );
        continue;
      }

      let effectiveSizeUsd = sizing.sizeUsd;
      let effectiveAmount = sizing.amount;
      if (audit.decision === 'REDUCE_SIZE' && audit.modifiedSizePercent) {
        effectiveSizeUsd = (equity * audit.modifiedSizePercent) / 100;
        effectiveAmount = effectiveSizeUsd / livePrice;
        addServerLog(
          'SUPERVISOR_PRE_AUDIT',
          'WARNING',
          `Supervisor TRIMMED size on ${order.symbol} to ${audit.modifiedSizePercent}% of equity`,
          audit.auditReason,
          undefined,
          'SUPERVISOR_CIO'
        );
      } else {
        addServerLog(
          'SUPERVISOR_PRE_AUDIT',
          'SUCCESS',
          `Supervisor APPROVED ${order.action} ${order.symbol} (Score: ${audit.auditScore}/100)`,
          audit.auditReason,
          undefined,
          'SUPERVISOR_CIO'
        );
      }

      // Execute Approved Order in Champion Portfolio
      const effectiveMarginUsd = Number((effectiveSizeUsd / effLeverage).toFixed(2));
      const liqPrice = isLong ? 0 : calculateLiquidationPrice('SHORT', livePrice, effLeverage);
      const feeRate = isLong ? serverState.riskConfig.tradingFeeRate : Math.min(serverState.riskConfig.tradingFeeRate, 0.0005);
      const fee = effectiveSizeUsd * feeRate;
      serverState.balance = Number((serverState.balance - effectiveMarginUsd - fee).toFixed(2));

      const newPos: Position = {
        id: 'pos_' + Math.random().toString(36).substring(2, 9),
        symbol: order.symbol,
        side: isLong ? 'LONG' : 'SHORT',
        entryPrice: livePrice,
        currentPrice: livePrice,
        amount: effectiveAmount,
        sizeUsd: Number(effectiveSizeUsd.toFixed(2)),
        marginUsd: effectiveMarginUsd,
        leverage: effLeverage,
        liquidationPrice: liqPrice,
        fundingPaid: 0,
        lastFundingSettledAt: Date.now(),
        stopLoss: order.stopLoss,
        originalStopLoss: order.stopLoss,
        takeProfit1: order.takeProfit1,
        takeProfit2: order.takeProfit2,
        isTp1Hit: false,
        isTrailing: false,
        entryTime: Date.now(),
        highestPriceSinceEntry: livePrice,
        lowestPriceSinceEntry: livePrice,
        unrealizedPnl: 0,
        unrealizedPnlPercent: 0,
        atrAtEntry: coinAtr,
        setupType: order.setupType,
        confidence: order.conviction,
      };

      serverState.positions = [...(serverState.positions || []), newPos];

      const executedDecision: AIDecision = {
        action: order.action as any,
        symbol: order.symbol,
        entryPrice: livePrice,
        stopLoss: order.stopLoss,
        takeProfit1: order.takeProfit1,
        takeProfit2: order.takeProfit2,
        positionSizePercent: Number(((effectiveSizeUsd / equity) * 100).toFixed(1)),
        confidence: order.conviction,
        timeframe: '15m',
        setupType: order.setupType,
        reasoning: order.reasoning,
        risks: order.risks,
        rawTimestamp: Date.now(),
        validationStatus: 'APPROVED',
        supervisorDecision: audit.decision as any,
        supervisorReason: audit.auditReason,
      };
      serverState.decisionsFeed = [executedDecision, ...(serverState.decisionsFeed || []).slice(0, 99)];

      addServerLog(
        'EXECUTION',
        'SUCCESS',
        `Executed ${newPos.side} on ${newPos.symbol} ($${effectiveSizeUsd.toFixed(0)}) @ $${livePrice.toLocaleString()}`,
        `SL: $${order.stopLoss} | TP1: $${order.takeProfit1}`,
        undefined,
        'SYSTEM'
      );
    }

    // 6. Challenger Shadow Trading: If Challenger is active, run its portfolio plan and execute in shadow portfolio
    const challenger: ChallengerStrategy | null = serverState.challengerStrategy;
    if (challenger && challenger.status === 'ACTIVE_SHADOW') {
      await runChallengerShadowCycle(challenger, tableRows, topPrices);
    }

    addServerLog(
      'CYCLE_COMPLETE',
      'SUCCESS',
      `Autonomous Cycle completed. Active positions: ${serverState.positions.length}. Cash: $${serverState.balance.toFixed(2)}`,
      undefined,
      undefined,
      'SYSTEM'
    );
  } catch (err: any) {
    console.error('[Server Autonomous Cycle Error]', err);
    serverState.loopError = err.message || 'Cycle error';
    addServerLog('ERROR', 'ERROR', `Autonomous Cycle halted: ${err.message}`, undefined, undefined, 'SYSTEM');
  } finally {
    serverState.isAnalyzing = false;
    serverState.nextCycleSec = serverState.cycleIntervalSec || 300;
    persistStateToDisk();
  }
}

// Challenger Shadow Cycle (Pure deterministic rule engine - zero Gemini calls)
async function runChallengerShadowCycle(
  challenger: ChallengerStrategy,
  _universeRows: string[],
  topPrices: Record<string, number>
) {
  try {
    challenger.shadowBalance = challenger.shadowBalance ?? 10000;
    challenger.shadowEquity = challenger.shadowEquity ?? 10000;
    challenger.shadowPositions = challenger.shadowPositions || [];

    const isRiskOff = Boolean(serverState?.macroRegime?.isRiskOff);
    const allowsRiskOff = Boolean(challenger.parameters?.focusRegimes?.includes('RISK_OFF'));
    if (isRiskOff && !allowsRiskOff) {
      return;
    }
    if (challenger.shadowPositions.length >= 3) {
      return;
    }

    const candidates = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT'];
    for (const sym of candidates) {
      if (challenger.shadowPositions.length >= 3) break;
      if (challenger.shadowPositions.some((p) => p.symbol === sym)) continue;

      const livePrice = topPrices[sym] || (await fetchLiveBinancePrice(sym));
      if (!livePrice) continue;

      const ind = await getQuickIndicatorsForSymbol(sym);
      if (!ind) continue;

      const isLongSetup = !isRiskOff && livePrice > ind.ema50 && ind.ema50 > ind.ema200 && livePrice >= ind.ema21 * 0.99;
      if (!isLongSetup) continue;

      const stopLoss = Number((livePrice - 2.0 * ind.atr).toFixed(2));
      const takeProfit1 = Number((livePrice + 3.0 * ind.atr).toFixed(2));
      const takeProfit2 = Number((livePrice + 5.0 * ind.atr).toFixed(2));

      const isBtc = sym.startsWith('BTC');
      const sizing = calculateVolatilityPositionSize({
        equity: challenger.shadowEquity,
        entryPrice: livePrice,
        stopLossPrice: stopLoss,
        atr: ind.atr,
        conviction: 76,
        isBtc,
        activePositions: challenger.shadowPositions,
        riskConfig: serverState.riskConfig,
      });

      if (sizing.allowed) {
        const fee = sizing.sizeUsd * serverState.riskConfig.tradingFeeRate;
        challenger.shadowBalance = Number((challenger.shadowBalance - sizing.sizeUsd - fee).toFixed(2));

        const shadowPos: Position = {
          id: 'spos_' + Math.random().toString(36).substring(2, 9),
          symbol: sym,
          side: 'LONG',
          entryPrice: livePrice,
          currentPrice: livePrice,
          amount: sizing.amount,
          sizeUsd: Number(sizing.sizeUsd.toFixed(2)),
          stopLoss,
          originalStopLoss: stopLoss,
          takeProfit1,
          takeProfit2,
          isTp1Hit: false,
          isTrailing: false,
          entryTime: Date.now(),
          highestPriceSinceEntry: livePrice,
          lowestPriceSinceEntry: livePrice,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          atrAtEntry: ind.atr,
          setupType: challenger.family || 'Rules-Only Challenger',
          confidence: 76,
        };
        challenger.shadowPositions.push(shadowPos);

        addServerLog(
          'CHALLENGER_EVAL',
          'INFO',
          `Challenger Shadow Order Executed (Rules): ${shadowPos.side} ${shadowPos.symbol} ($${sizing.sizeUsd.toFixed(0)})`,
          `Shadow Portfolio active trades: ${challenger.shadowPositions.length}`,
          undefined,
          'SUPERVISOR_CIO'
        );
      }
    }
  } catch (err: any) {
    console.warn('[Server] Challenger shadow cycle error:', err.message);
  }
}

// Supervisor CIO Post-Trade Audit
async function auditTradeWithSupervisor(closedTrade: TradeRecord, entrySnapshot: Position) {
  const prompt = `
Conduct an uncompromising post-trade audit and assign an academic grade (A+, A, B, C, D, F).
CLOSED TRADE RECORD:
${JSON.stringify(closedTrade, null, 2)}

ENTRY SNAPSHOT:
${JSON.stringify(entrySnapshot, null, 2)}

Evaluate adherence to setup plan and formulate ONE permanent commandment for Strategy Memory.
`;

  try {
    const { res: response } = await generateWithFallback(
      {
        contents: prompt,
        config: {
          systemInstruction: SUPERVISOR_CIO_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              grade: { type: Type.STRING },
              critique: { type: Type.STRING },
              mistakesDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
              concreteLesson: { type: Type.STRING },
              strategyMemoryRule: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  commandment: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
                required: ['category', 'commandment', 'rationale'],
              },
            },
            required: ['grade', 'critique', 'mistakesDetected', 'concreteLesson', 'strategyMemoryRule'],
          },
        },
      },
      SUPERVISOR_MODELS,
      { callerTag: 'POST_TRADE_AUDIT' }
    );

    const gradeResult = JSON.parse((response.text || '{}').trim());
    closedTrade.supervisorGrade = gradeResult.grade;
    closedTrade.supervisorNotes = gradeResult.critique;

    if (gradeResult.concreteLesson && gradeResult.strategyMemoryRule) {
      const newRule: StrategyMemoryRule = {
        id: 'sm_' + Date.now(),
        category: gradeResult.strategyMemoryRule.category || 'Risk Discipline',
        commandment: gradeResult.concreteLesson,
        rationale: gradeResult.strategyMemoryRule.rationale || gradeResult.critique,
        frequencyObserved: 1,
        dateAdded: new Date().toISOString().split('T')[0],
        source: 'SUPERVISOR_POST_AUDIT',
      };
      serverState.strategyMemory = [newRule, ...(serverState.strategyMemory || [])];
    }

    addServerLog(
      'SUPERVISOR_POST_AUDIT',
      gradeResult.grade === 'A+' || gradeResult.grade === 'A' ? 'SUCCESS' : 'WARNING',
      `Supervisor Graded Trade ${closedTrade.symbol}: Grade ${gradeResult.grade}`,
      gradeResult.critique,
      undefined,
      'SUPERVISOR_CIO'
    );
  } catch (err: any) {
    closedTrade.supervisorGrade = closedTrade.realizedPnl >= 0 ? 'B' : 'C';
    closedTrade.supervisorNotes = `AI unavailable, rules-only: Trade exited via ${closedTrade.exitReason} (${closedTrade.rMultiple}R, PnL $${closedTrade.realizedPnl.toFixed(2)}).`;
    addServerLog(
      'SUPERVISOR_POST_AUDIT',
      'WARNING',
      'AI unavailable, rules-only',
      `Deterministic post-trade grade assigned for ${closedTrade.symbol} (${closedTrade.supervisorGrade}): ${err?.message || 'Gemini unavailable'}`,
      undefined,
      'SUPERVISOR_CIO'
    );
  }
  persistStateToDisk();
}

// Supervisor CIO Periodic 12h Review
async function runPerformanceReviewServer(): Promise<PerformanceReport | null> {
  if (!serverState || serverState.isReviewing) return null;
  serverState.isReviewing = true;
  persistStateToDisk();

  addServerLog(
    'SUPERVISOR_REVIEW',
    'INFO',
    `12h CIO Performance Review Initiated...`,
    undefined,
    undefined,
    'SUPERVISOR_CIO'
  );

  try {
    updateChampionPerformance();
    const champion = serverState.strategyVersions?.find((v: StrategyVersion) => v.isActive) || serverState.strategyVersions?.[0];
    const challengerStats = serverState.challengerStrategy?.stats || {
      tradesCount: 0,
      winningTrades: 0,
      winRate: 0,
      netPnl: 0,
      expectancy: 0,
      maxDrawdown: 0,
      profitFactor: 0,
    };

    const prompt = `
Produce a formal CIO Performance Report and propose a Challenger Strategy with concrete parameter and prompt evolutions.

TRADE HISTORY:
${JSON.stringify((serverState.tradeJournal || []).slice(-40), null, 2)}

CURRENT CHAMPION STRATEGY:
${JSON.stringify(champion || {}, null, 2)}

CHALLENGER SHADOW STATS:
${JSON.stringify(challengerStats, null, 2)}

LIVE PAPER EXPERIMENT LAB STATS (ISOLATED $10K PAPER ACCOUNTS FEEDING SUPERVISOR):
${JSON.stringify(serverState.supervisorExperimentStats || {}, null, 2)}

UNALTERABLE GUARDRAILS:
${JSON.stringify(HARD_GUARDRAILS, null, 2)}

DUTIES:
1. Grade the overall fund performance (A+, A, B, C, D, F) and compare real vs Experiment Lab strategies.
2. Propose a refined Challenger Strategy with clear statistical hypothesis.
`;

    let report: PerformanceReport;
    try {
      const { res: response } = await generateWithFallback(
        {
          contents: prompt,
          config: {
            systemInstruction: SUPERVISOR_CIO_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallGrade: { type: Type.STRING },
                summary: { type: Type.STRING },
                keyFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
                metrics: {
                  type: Type.OBJECT,
                  properties: {
                    totalTrades: { type: Type.NUMBER },
                    winRate: { type: Type.NUMBER },
                    profitFactor: { type: Type.NUMBER },
                    expectancy: { type: Type.NUMBER },
                    sharpeRatio: { type: Type.NUMBER },
                    maxDrawdownPercent: { type: Type.NUMBER },
                    portfolioHeat: { type: Type.NUMBER },
                  },
                  required: ['totalTrades', 'winRate', 'profitFactor', 'expectancy', 'sharpeRatio', 'maxDrawdownPercent', 'portfolioHeat'],
                },
                proposedChanges: {
                  type: Type.OBJECT,
                  properties: {
                    traderInstructionDiff: { type: Type.STRING },
                    parameters: {
                      type: Type.OBJECT,
                      properties: {
                        minConfidence: { type: Type.NUMBER },
                        maxRiskPerTrade: { type: Type.NUMBER },
                        cashReserveTarget: { type: Type.NUMBER },
                        primaryTimeframe: { type: Type.STRING },
                      },
                      required: ['minConfidence', 'maxRiskPerTrade', 'cashReserveTarget', 'primaryTimeframe'],
                    },
                    evidence: { type: Type.STRING },
                  },
                  required: ['parameters', 'evidence'],
                },
              },
              required: ['overallGrade', 'summary', 'keyFindings', 'metrics', 'proposedChanges'],
            },
          },
        },
        SUPERVISOR_MODELS,
        { cacheKey: 'review_12h', cacheTtlMs: 3600 * 1000, callerTag: 'REVIEW_12H' }
      );

      report = JSON.parse((response.text || '{}').trim());
    } catch (reviewAiErr: any) {
      addServerLog(
        'SUPERVISOR_REVIEW',
        'WARNING',
        'AI unavailable, rules-only',
        `12h review fallback triggered: ${reviewAiErr?.message || 'Gemini unavailable'}`,
        undefined,
        'SUPERVISOR_CIO'
      );
      const perf = champion?.performance || computeTradesPerformance(serverState.tradeJournal || []);
      report = {
        id: 'report_' + Date.now(),
        timestamp: Date.now(),
        period: '12h Continuous Audit (Rules-Only Fallback)',
        overallGrade: perf.expectancy > 0 ? 'B' : 'C',
        summary: `AI unavailable, rules-only: ${perf.totalTrades} closed fund trades, WinRate ${perf.winRate}%, Profit Factor ${perf.profitFactor}, Net PnL $${perf.netPnl}.`,
        keyFindings: [
          `Main fund closed trades: ${perf.totalTrades} (Net PnL: $${perf.netPnl})`,
          `Experiment Lab total closed trades: ${serverState.supervisorExperimentStats?.totalClosedExperimentTrades || 0}`,
          `Macro regime: ${serverState.macroRegime?.regime || 'UNKNOWN'}`,
        ],
        metrics: {
          totalTrades: perf.totalTrades,
          winRate: perf.winRate,
          profitFactor: perf.profitFactor,
          expectancy: perf.expectancy,
          sharpeRatio: 0,
          maxDrawdownPercent: perf.maxDrawdown,
          portfolioHeat: 0,
        },
        breakdown: {
          byAsset: {},
          byRegime: {},
          bySetup: {},
        },
      };
    }

    report.id = report.id || 'report_' + Date.now();
    report.timestamp = report.timestamp || Date.now();
    report.period = report.period || '12h Continuous Audit';

    serverState.supervisorReports = [report, ...(serverState.supervisorReports || []).slice(0, 19)];
    serverState.lastReviewAt = Date.now();
    serverState.closedTradesSinceLastReview = 0;

    // Spawn or update Challenger strategy with 365-day quantitative backtest gate
    if (report.proposedChanges?.parameters) {
      let backtestResult: BacktestResult | undefined;
      let passesGate = false;
      try {
        const topSymbols = ['BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'ETHUSDT', 'AVAXUSDT', 'LINKUSDT', 'XRPUSDT'];
        const candlesBySymbol: Record<string, Candle[]> = {};
        const btcDaily = await fetchKlinesFromBinance('BTCUSDT', '1d', 365);
        for (const sym of topSymbols) {
          const candles = await fetchMultiBatch4h(sym, 2190);
          if (candles.length > 0) candlesBySymbol[sym] = candles;
        }
        if (candlesBySymbol['BTCUSDT'] && btcDaily.length >= 200) {
          backtestResult = runInstitutionalBacktest(candlesBySymbol, btcDaily, {
            startingBalance: 10000,
            maxRiskPerTrade: report.proposedChanges.parameters.maxRiskPerTrade || 1.5,
            tp1AtrMultiplier: 3.0,
            tp2AtrMultiplier: 5.0,
            stopAtrMultiplier: 2.0,
            trailAtrMultiplier: 2.0,
            cooldownHours: 48,
            timeStopDays: 5,
          });
          passesGate = backtestResult.expectancy > 0 && backtestResult.profitFactor > 1.2;
        }
      } catch (err: any) {
        console.warn('[Supervisor] Challenger backtest gate error:', err.message);
      }

      const challengerVer: ChallengerStrategy = {
        id: 'challenger_' + Date.now(),
        versionName: 'v' + (parseFloat(champion?.version.replace(/[^0-9.]/g, '') || '1.0') + 0.1).toFixed(1) + '-Challenger',
        championVersion: champion?.version || 'v1.0-Champion',
        createdAt: Date.now(),
        status: passesGate ? 'ACTIVE_SHADOW' : 'DISCARDED',
        traderInstructionPrompt: report.proposedChanges.traderInstructionDiff,
        parameters: {
          ...champion?.parameters,
          ...report.proposedChanges.parameters,
          primaryTimeframe: (report.proposedChanges.parameters.primaryTimeframe as Timeframe) || champion?.parameters?.primaryTimeframe || '15m',
        },
        shadowBalance: 10000,
        shadowEquity: 10000,
        shadowPositions: [],
        shadowTrades: [],
        shadowEquityCurve: [{ time: Date.now(), equity: 10000 }],
        stats: {
          tradesCount: 0,
          winningTrades: 0,
          winRate: 0,
          netPnl: 0,
          expectancy: 0,
          maxDrawdown: 0,
          profitFactor: 0,
        },
        backtestResult,
        evaluationLog: passesGate
          ? `Passed 365-Day Backtest Gate: Expectancy $${backtestResult?.expectancy || 0}, PF ${backtestResult?.profitFactor || 0}, WinRate ${backtestResult?.winRate || 0}%. Admitted to shadow testing.`
          : `Failed 365-Day Backtest Gate: Expectancy $${backtestResult?.expectancy || 0} (min > 0), PF ${backtestResult?.profitFactor || 0} (min > 1.2). Rejected.`,
      };
      serverState.challengerStrategy = challengerVer;
    }

    addServerLog(
      'SUPERVISOR_REVIEW',
      'SUCCESS',
      `Performance Review Published (Grade: ${report.overallGrade}).`,
      report.summary,
      undefined,
      'SUPERVISOR_CIO'
    );
    return report;
  } catch (err: any) {
    console.error('[Supervisor Review Error]', err);
    addServerLog('SUPERVISOR_REVIEW', 'WARNING', 'AI unavailable, rules-only', err.message, undefined, 'SUPERVISOR_CIO');
    return null;
  } finally {
    serverState.isReviewing = false;
    persistStateToDisk();
  }
}

// -------------------------------------------------------------
// EXPERIMENT LAB: 6 PARALLEL LIVE PAPER ACCOUNTS + HISTORICAL REPLAY
// Completely isolated from main fund balance, ignores Champion gate
// -------------------------------------------------------------
let isRunningExperimentCycle = false;
let currentExperimentFng: number | null = null;
let replayMemoryCache: {
  optimizerId: string;
  replays: Record<string, HistoricalReplayResult>;
} | null = null;

async function fetchLatestFearAndGreedValue(): Promise<number | null> {
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=1', {
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const json: any = await res.json();
      const val = Number(json?.data?.[0]?.value);
      if (Number.isFinite(val)) {
        currentExperimentFng = val;
        return val;
      }
    }
  } catch {}
  return currentExperimentFng;
}

async function runDowntimeCatchUpServer(): Promise<Record<string, string[]>> {
  if (!serverState) loadStateFromDisk();
  const now = Date.now();
  const expLastCycles = (serverState.experiments || []).map((e: any) => e.lastCycleAt || 0);
  const lastSeenAt =
    Number(serverState.lastMonitorAt || 0) ||
    Math.max(serverState.lastCycleAt || 0, ...expLastCycles);

  if (!lastSeenAt || now - lastSeenAt < 3600 * 1000) {
    serverState.lastMonitorAt = now;
    return {};
  }

  const offlineMs = now - lastSeenAt;
  const offlineHours = Number((offlineMs / 3600000).toFixed(1));
  const msg = `catch-up after ${offlineHours} hours offline (last active ${new Date(lastSeenAt).toISOString()})`;
  console.log(`[Server] ${msg}`);
  addServerLog('START', 'INFO', msg, 'Scanning historical 4h candles for missed stop-loss / target triggers.', undefined, 'SYSTEM');

  const mainPositions: Position[] = serverState.positions || [];
  const challenger: ChallengerStrategy | null = serverState.challengerStrategy;
  const shadowPositions: Position[] = challenger?.shadowPositions || [];
  const experiments: LiveExperimentAccount[] = serverState.experiments || [];
  const expOpenPositions: Position[] = experiments.flatMap((e) => e.positions || []);

  const openSymbols = Array.from(
    new Set([
      ...mainPositions.map((p) => p.symbol),
      ...shadowPositions.map((p) => p.symbol),
      ...expOpenPositions.map((p) => p.symbol),
    ])
  );

  if (openSymbols.length === 0) {
    serverState.lastMonitorAt = now;
    persistStateToDisk();
    return {};
  }

  const barsNeeded = Math.min(1000, Math.max(30, Math.ceil(offlineMs / (4 * 3600 * 1000)) + 25));
  const candles4hBySymbol: Record<string, Candle[]> = {};
  const livePrices: Record<string, number> = { ...(serverState.livePrices || {}) };

  const [macroRegime, fngHistory, histFundingBySymbol, liveFundingRates] = await Promise.all([
    computeBtcMacroRegime().catch(() => serverState.macroRegime),
    experiments.some((e) => e.family === 'FEAR_BUYING' && (e.positions?.length || 0) > 0)
      ? fetchHistoricalFearAndGreed().catch(() => [])
      : Promise.resolve([] as HistoricalFngPoint[]),
    fetchMultiBatchFundingCached(EXPERIMENT_UNIVERSE, 1095).catch(() => ({})),
    fetchLiveFuturesFundingSnapshot().catch(() => ({})),
  ]);
  if (macroRegime) serverState.macroRegime = macroRegime;

  await Promise.all(
    openSymbols.map(async (sym) => {
      const [klines, px] = await Promise.all([
        fetchKlinesFromBinance(sym, '4h', barsNeeded),
        fetchLiveBinancePrice(sym),
      ]);
      if (klines.length > 0) candles4hBySymbol[sym] = klines;
      if (px !== null && px > 0) livePrices[sym] = px;
      else if (klines.length > 0) livePrices[sym] = klines[klines.length - 1].close;
    })
  );
  serverState.livePrices = livePrices;

  // 1. Replay missed 4h candles on Main Champion open positions
  if (mainPositions.length > 0) {
    const remainingMain: Position[] = [];
    for (const pos of mainPositions) {
      const checkAfter = Math.max(lastSeenAt, pos.entryTime || 0);
      const missed = (candles4hBySymbol[pos.symbol] || []).filter((c) => {
        const endMs = (c.time + 4 * 3600) * 1000;
        return endMs > checkAfter && endMs <= now;
      });
      if (missed.length === 0) {
        remainingMain.push(pos);
        continue;
      }
      const res = replayPositionAgainstCandles(pos, missed, serverState.riskConfig);
      if (res.closed && res.exitPrice !== undefined && res.exitReason) {
        const finalized = finalizeClosedTrade(res.position, res.exitPrice, res.exitReason, serverState.riskConfig, res.exitTimeMs);
        const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
        serverState.balance = Number((serverState.balance + marginBase + finalized.realizedPnl).toFixed(2));
        serverState.tradeJournal = [finalized, ...(serverState.tradeJournal || [])];
        serverState.closedTradesSinceLastReview = (serverState.closedTradesSinceLastReview || 0) + 1;
        addServerLog(
          'EXECUTION',
          finalized.realizedPnl >= 0 ? 'SUCCESS' : 'WARNING',
          `${msg}: Closed ${pos.symbol} (${res.exitReason}) @ $${res.exitPrice.toFixed(2)} | PnL ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)}`,
          undefined,
          { tradeId: finalized.id },
          'SYSTEM'
        );
      } else {
        remainingMain.push(res.position);
      }
    }
    serverState.positions = remainingMain;
    updateChampionPerformance();
  }

  // 2. Replay missed 4h candles on Challenger Shadow open positions
  if (challenger && challenger.status === 'ACTIVE_SHADOW' && shadowPositions.length > 0) {
    const remainingShadow: Position[] = [];
    let shadowChanged = false;
    for (const pos of shadowPositions) {
      const checkAfter = Math.max(lastSeenAt, pos.entryTime || 0);
      const missed = (candles4hBySymbol[pos.symbol] || []).filter((c) => {
        const endMs = (c.time + 4 * 3600) * 1000;
        return endMs > checkAfter && endMs <= now;
      });
      if (missed.length === 0) {
        remainingShadow.push(pos);
        continue;
      }
      const res = replayPositionAgainstCandles(pos, missed, serverState.riskConfig);
      if (res.closed && res.exitPrice !== undefined && res.exitReason) {
        shadowChanged = true;
        const finalized = finalizeClosedTrade(res.position, res.exitPrice, res.exitReason, serverState.riskConfig, res.exitTimeMs);
        const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
        challenger.shadowTrades = [finalized, ...(challenger.shadowTrades || [])];
        challenger.shadowBalance = Number(((challenger.shadowBalance ?? 10000) + marginBase + finalized.realizedPnl).toFixed(2));
        addServerLog(
          'CHALLENGER_EVAL',
          finalized.realizedPnl >= 0 ? 'SUCCESS' : 'WARNING',
          `${msg}: Shadow ${pos.symbol} closed (${res.exitReason}) @ $${res.exitPrice.toFixed(2)}`,
          undefined,
          undefined,
          'SUPERVISOR_CIO'
        );
      } else {
        remainingShadow.push(res.position);
      }
    }
    challenger.shadowPositions = remainingShadow;
    if (shadowChanged) {
      const unrealizedShadow = remainingShadow.reduce((acc, p) => acc + (p.unrealizedPnl || 0), 0);
      challenger.shadowEquity = Number(((challenger.shadowBalance ?? 10000) + unrealizedShadow).toFixed(2));
    }
  }

  // 3. Replay missed 4h candles on all 12 Live Paper Experiments
  const expCatchUp = catchUpExperimentPositions(
    experiments,
    candles4hBySymbol,
    fngHistory,
    lastSeenAt,
    offlineHours,
    Boolean(serverState.macroRegime?.isRiskOff),
    livePrices,
    serverState.riskConfig,
    histFundingBySymbol,
    liveFundingRates
  );

  if (expCatchUp.closedCount > 0) {
    serverState.supervisorExperimentStats = computeSupervisorExperimentStats(experiments);
  }
  console.log(
    `[Server] ${msg}: Checked ${expCatchUp.checkedPositionsCount} experiment position(s), closed ${expCatchUp.closedCount} on missed 4h candles.`
  );

  serverState.lastMonitorAt = now;
  lastMonitorPersistAt = now;
  persistStateToDisk();

  return expCatchUp.closedSymbolsByExpId;
}

async function runAllExperimentsCycleServer(
  preClosedByExpId?: Record<string, string[]>
): Promise<{
  experiments: LiveExperimentAccount[];
  supervisorExperimentStats: SupervisorExperimentStats;
  macroRegime: MacroRegimeState;
  currentFng: number | null;
}> {
  if (!serverState) loadStateFromDisk();
  serverState.experiments = syncExperimentsWithOptimizer(
    serverState.experiments,
    serverState.optimizerResult
  );

  if (isRunningExperimentCycle) {
    return {
      experiments: serverState.experiments,
      supervisorExperimentStats: serverState.supervisorExperimentStats,
      macroRegime: serverState.macroRegime,
      currentFng: currentExperimentFng,
    };
  }

  isRunningExperimentCycle = true;
  try {
    const candles4hBySymbol: Record<string, Candle[]> = {};
    const candles1hBySymbol: Record<string, Candle[]> = {};
    const livePrices: Record<string, number> = { ...(serverState.livePrices || {}) };

    const [macroRegime, fngVal, liveFundingRates, histFundingBySymbol] = await Promise.all([
      computeBtcMacroRegime(),
      fetchLatestFearAndGreedValue(),
      fetchLiveFuturesFundingSnapshot(),
      fetchMultiBatchFundingCached(EXPERIMENT_UNIVERSE, 1095).catch(() => ({})),
    ]);
    serverState.macroRegime = macroRegime;

    await Promise.all(
      EXPERIMENT_UNIVERSE.map(async (sym) => {
        const [klines4h, klines1h, livePx] = await Promise.all([
          fetchKlinesFromBinance(sym, '4h', 220),
          fetchKlinesFromBinance(sym, '1h', 120),
          fetchLiveBinancePrice(sym),
        ]);
        if (klines4h.length > 0) candles4hBySymbol[sym] = klines4h;
        if (klines1h.length > 0) candles1hBySymbol[sym] = klines1h;
        if (livePx !== null && livePx > 0) {
          livePrices[sym] = livePx;
        } else if (klines4h.length > 0) {
          livePrices[sym] = klines4h[klines4h.length - 1].close;
        }
      })
    );
    serverState.livePrices = livePrices;

    for (const exp of serverState.experiments as LiveExperimentAccount[]) {
      evaluateExperimentCycle(
        exp,
        {
          candles4hBySymbol,
          candles1hBySymbol,
          livePrices,
          isRiskOff: Boolean(macroRegime?.isRiskOff),
          currentFng: fngVal,
          riskConfig: serverState.riskConfig,
          liveFundingRates,
          historicalFundingBySymbol: histFundingBySymbol,
          marketIntelligence: serverState.marketIntelligence,
        },
        preClosedByExpId?.[exp.id]
      );
    }

    serverState.supervisorExperimentStats = computeSupervisorExperimentStats(
      serverState.experiments
    );
    serverState.lastMonitorAt = Date.now();
    lastMonitorPersistAt = serverState.lastMonitorAt;
    persistStateToDisk();

    return {
      experiments: serverState.experiments,
      supervisorExperimentStats: serverState.supervisorExperimentStats,
      macroRegime: serverState.macroRegime,
      currentFng: fngVal,
    };
  } finally {
    isRunningExperimentCycle = false;
  }
}

async function getOrBuildHistoricalReplays(): Promise<Record<string, HistoricalReplayResult>> {
  if (!serverState) loadStateFromDisk();
  const opt: OptimizerRunResult | null = serverState.optimizerResult || null;
  const optimizerId = opt?.id || 'default_opt';

  if (replayMemoryCache && replayMemoryCache.optimizerId === optimizerId) {
    return replayMemoryCache.replays;
  }

  // Try disk cache if matching optimizerId
  try {
    if (fs.existsSync(REPLAY_CACHE_FILE)) {
      const cached = JSON.parse(fs.readFileSync(REPLAY_CACHE_FILE, 'utf-8'));
      if (cached?.optimizerId === optimizerId && cached?.replays && Object.keys(cached.replays).length > 0) {
        replayMemoryCache = cached;
        return cached.replays;
      }
    }
  } catch {}

  const [btcDaily, fngHistory, candles1hBySymbol, fundingHistoryBySymbol] = await Promise.all([
    fetchMultiBatchDaily('BTCUSDT', 1500),
    fetchHistoricalFearAndGreed(),
    fetchMultiBatch1hCached(EXPERIMENT_UNIVERSE, 26280),
    fetchMultiBatchFundingCached(EXPERIMENT_UNIVERSE, 1095),
  ]);
  const candlesBySymbol: Record<string, Candle[]> = {};
  for (const sym of EXPERIMENT_UNIVERSE) {
    const candles = await fetchMultiBatch4h(sym, 6570);
    if (candles.length > 0) candlesBySymbol[sym] = candles;
  }

  const cache = buildIndicatorCache(
    candlesBySymbol,
    btcDaily,
    fngHistory,
    candles1hBySymbol,
    fundingHistoryBySymbol
  );
  const replays: Record<string, HistoricalReplayResult> = {};

  const exps: LiveExperimentAccount[] = syncExperimentsWithOptimizer(
    serverState.experiments,
    opt
  );
  for (const exp of exps) {
    const optSummary = opt?.familySummaries?.find((fs) => fs.family === exp.family);
    const cand: OptimizerCandidate = optSummary?.bestCandidate || {
      id: exp.candidateId,
      name: exp.candidateName,
      family: exp.family,
      familyLabel: FAMILY_LABELS[exp.family],
      parameterSummary: exp.parameterSummary,
      params: exp.params,
      simplicityScore: 80,
      inSample: {
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRate: 0,
        netPnl: 0,
        netPnlPercent: 0,
        profitFactor: 0,
        expectancy: 0,
        maxDrawdownPercent: 0,
        sharpeRatio: 0,
      },
      outOfSample: {
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRate: 0,
        netPnl: 0,
        netPnlPercent: 0,
        profitFactor: 0,
        expectancy: 0,
        maxDrawdownPercent: 0,
        sharpeRatio: 0,
      },
      qualifies: exp.family === 'RS_ROTATION',
      disqualificationReasons: [],
      rank: 1,
    };

    try {
      replays[exp.family] = generateHistoricalReplay(
        candlesBySymbol,
        btcDaily,
        fngHistory,
        cand,
        cache,
        candles1hBySymbol,
        fundingHistoryBySymbol
      );
    } catch (e: any) {
      console.warn(`[Replay] Failed generating replay for ${exp.family}:`, e.message);
    }
  }

  replayMemoryCache = { optimizerId, replays };
  try {
    fs.writeFileSync(REPLAY_CACHE_FILE, JSON.stringify(replayMemoryCache), 'utf-8');
  } catch {}
  return replays;
}

// -------------------------------------------------------------
// SERVER INITIALIZATION & BACKGROUND TIMERS
// -------------------------------------------------------------
function startAutonomousBackgroundEngines() {
  loadStateFromDisk();

  // Run downtime catch-up on missed 4h candles FIRST, then run wake-up live experiment cycle
  setTimeout(async () => {
    try {
      const catchUpClosedByExpId = await runDowntimeCatchUpServer();
      const res = await runAllExperimentsCycleServer(catchUpClosedByExpId);
      console.log(
        `[Experiment Lab] First startup cycle finished across ${res.experiments.length} accounts (Regime=${res.macroRegime?.regime}, F&G=${res.currentFng ?? 'N/A'})`
      );
      runMarketIntelligenceAgentServer(false).catch((e) =>
        console.warn('[MarketIntelligence] Startup scan error:', e.message)
      );
      if (serverState.botStatus === 'RUNNING' && serverState.lastCycleAt === 0) {
        runAutonomousCycleServer().catch((e) => console.warn('[Server] Initial cycle error:', e.message));
      }
    } catch (e: any) {
      console.warn('[Experiment Lab] Startup catch-up / cycle error:', e.message);
    }
  }, 1500);

  // 1-second timer: counts down nextCycleSec and triggers cycle + experiments when due
  let experimentTickCounter = 0;
  setInterval(() => {
    if (!serverState) return;
    experimentTickCounter++;
    if (experimentTickCounter >= 300) {
      experimentTickCounter = 0;
      runAllExperimentsCycleServer().catch((e) =>
        console.warn('[Experiment Lab] Periodic cycle error:', e.message)
      );
    }

    if (serverState.botStatus !== 'RUNNING') return;

    if (serverState.nextCycleSec <= 1) {
      serverState.nextCycleSec = serverState.cycleIntervalSec || 300;
      runAutonomousCycleServer().catch((e) => console.warn('[Server] Cycle error:', e.message));
    } else {
      serverState.nextCycleSec -= 1;
    }
  }, 1000);

  // 10-second timer: monitor stops, take-profits, trailing stops, perp funding/liquidation
  setInterval(() => {
    runPositionMonitor().catch((e) => console.warn('[Server] Position monitor error:', e.message));
  }, 10000);

  // 4-hour timer: Gemini Search-Grounded Market-Intelligence Agent (risk-reduction only)
  setInterval(() => {
    runMarketIntelligenceAgentServer(true).catch((e) =>
      console.warn('[MarketIntelligence] Scheduled 4h scan error:', e.message)
    );
  }, 4 * 3600 * 1000);
}

// -------------------------------------------------------------
// API ROUTES
// -------------------------------------------------------------

// Get Full Server State
app.get('/api/state', (_req: Request, res: Response) => {
  if (!serverState) loadStateFromDisk();
  serverState = reconcileServerAccounting(serverState);
  res.json({ success: true, data: serverState });
});

// Sync State from Frontend (if user updates custom universe, watchlist, etc.)
app.post('/api/state', (req: Request, res: Response) => {
  try {
    const payload = req.body;
    if (payload && typeof payload === 'object') {
      if (payload.customUniverse) serverState.customUniverse = payload.customUniverse;
      if (payload.riskConfig) serverState.riskConfig = payload.riskConfig;
      if (payload.cycleIntervalSec) serverState.cycleIntervalSec = payload.cycleIntervalSec;
      persistStateToDisk();
    }
    res.json({ success: true, timestamp: Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// BOT CONTROLS
app.post('/api/bot/start', (_req: Request, res: Response) => {
  serverState.botStatus = 'RUNNING';
  addServerLog('START', 'SUCCESS', 'Autonomous Crypto Fund resumed by operator', undefined, undefined, 'SYSTEM');
  persistStateToDisk();
  // Trigger immediate cycle if idle
  if (!serverState.isAnalyzing) {
    runAutonomousCycleServer().catch(() => {});
  }
  res.json({ success: true, botStatus: serverState.botStatus });
});

app.post('/api/bot/pause', (_req: Request, res: Response) => {
  serverState.botStatus = 'PAUSED';
  addServerLog('START', 'WARNING', 'Autonomous bot paused by operator', undefined, undefined, 'SYSTEM');
  persistStateToDisk();
  res.json({ success: true, botStatus: serverState.botStatus });
});

app.post('/api/bot/kill', async (_req: Request, res: Response) => {
  serverState.botStatus = 'EMERGENCY_STOP';
  const openPos: Position[] = serverState.positions || [];
  let recovered = 0;

  for (const pos of openPos) {
    const livePrice = (await fetchLiveBinancePrice(pos.symbol)) || pos.currentPrice;
    const finalized = finalizeClosedTrade(pos, livePrice, 'KILL_SWITCH', serverState.riskConfig);
    const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
    recovered += marginBase + finalized.realizedPnl;
    serverState.tradeJournal = [finalized, ...(serverState.tradeJournal || [])];
  }

  serverState.balance = Number((serverState.balance + recovered).toFixed(2));
  serverState.positions = [];
  updateChampionPerformance();
  addServerLog('EXECUTION', 'ERROR', `KILL SWITCH ACTIVATED: Liquidated ${openPos.length} position(s). Recovered $${recovered.toFixed(2)}.`, undefined, undefined, 'SYSTEM');
  persistStateToDisk();
  res.json({ success: true, botStatus: serverState.botStatus, balance: serverState.balance });
});

app.post('/api/bot/run-cycle', async (_req: Request, res: Response) => {
  if (serverState.isAnalyzing) {
    return res.status(409).json({ success: false, message: 'Analysis cycle already in progress.' });
  }
  runAutonomousCycleServer().catch(() => {});
  res.json({ success: true, message: 'Autonomous cycle initiated.' });
});

app.post('/api/bot/run-review', async (_req: Request, res: Response) => {
  if (serverState.isReviewing) {
    return res.status(409).json({ success: false, message: 'Performance review already in progress.' });
  }
  runPerformanceReviewServer().catch(() => {});
  res.json({ success: true, message: 'Performance review initiated.' });
});

app.post('/api/bot/promote-challenger', (_req: Request, res: Response) => {
  const challenger: ChallengerStrategy | null = serverState.challengerStrategy;
  if (!challenger) return res.status(400).json({ success: false, error: 'No active challenger strategy.' });

  updateChampionPerformance();
  const champion = serverState.strategyVersions?.find((v: StrategyVersion) => v.isActive) || serverState.strategyVersions?.[0];
  const championTradesSamePeriod = (serverState.tradeJournal || []).filter(
    (t: TradeRecord) => (t.exitTime || 0) >= (challenger.createdAt || 0)
  );
  const samePeriodChampionStats = championTradesSamePeriod.length > 0
    ? computeTradesPerformance(championTradesSamePeriod)
    : (champion?.performance || computeTradesPerformance(serverState.tradeJournal || []));

  const evalResult = evaluateChallengerPromotion(
    {
      expectancy: samePeriodChampionStats.expectancy,
      maxDrawdown: samePeriodChampionStats.maxDrawdown,
      totalTrades: samePeriodChampionStats.totalTrades,
    },
    challenger.stats
  );

  if (!evalResult.shouldPromote) {
    return res.status(400).json({
      success: false,
      error: `Challenger not yet eligible for promotion: ${evalResult.reason}`,
    });
  }

  const newChampion: StrategyVersion = {
    version: challenger.versionName.replace('-Challenger', '-Champion'),
    name: `Supervisor Evolved (${challenger.versionName})`,
    createdAt: Date.now(),
    isActive: true,
    isShadow: false,
    systemPrompt: challenger.traderInstructionPrompt || TRADER_PM_SYSTEM_INSTRUCTION,
    parameters: challenger.parameters,
    performance: {
      totalTrades: challenger.stats.tradesCount,
      winRate: challenger.stats.winRate,
      profitFactor: challenger.stats.profitFactor,
      netPnl: challenger.stats.netPnl,
      maxDrawdown: challenger.stats.maxDrawdown,
      expectancy: challenger.stats.expectancy,
    },
    notes: `Promoted manually by operator following Supervisor verification: ${evalResult.reason}`,
  };

  serverState.strategyVersions = [
    newChampion,
    ...serverState.strategyVersions.map((v: StrategyVersion) => ({ ...v, isActive: false })),
  ];
  challenger.status = 'PROMOTED';
  addServerLog('CHALLENGER_EVAL', 'SUCCESS', `CHALLENGER PROMOTED! ${newChampion.version} is now active live.`, evalResult.reason, undefined, 'SUPERVISOR_CIO');
  persistStateToDisk();
  res.json({ success: true, newChampion });
});

app.post('/api/bot/rollback-strategy', (req: Request, res: Response) => {
  const { version } = req.body;
  if (!version) return res.status(400).json({ success: false, error: 'Version string is required.' });

  serverState.strategyVersions = (serverState.strategyVersions || []).map((v: StrategyVersion) => ({
    ...v,
    isActive: v.version === version,
  }));
  addServerLog('CHALLENGER_EVAL', 'WARNING', `Strategy rolled back to version ${version}`, undefined, undefined, 'SUPERVISOR_CIO');
  persistStateToDisk();
  res.json({ success: true, activeVersion: version });
});

app.post('/api/bot/reset-account', (_req: Request, res: Response) => {
  serverState.balance = 10000.0;
  serverState.positions = [];
  serverState.tradeJournal = [];
  serverState.decisionsFeed = [];
  serverState.activityLogs = [];
  serverState.supervisorAudits = [];
  serverState.supervisorReports = [];
  serverState.challengerStrategy = null;
  serverState.loopError = null;
  serverState.lastCycleAt = 0;
  serverState.closedTradesSinceLastReview = 0;
  addServerLog('START', 'INFO', 'Fund reset to pristine $10,000 cash balance. All journals cleared.', undefined, undefined, 'SYSTEM');
  persistStateToDisk();
  res.json({ success: true, balance: 10000.0 });
});

app.post('/api/bot/close-position', async (req: Request, res: Response) => {
  const { id } = req.body;
  const pos = (serverState.positions || []).find((p: Position) => p.id === id);
  if (!pos) return res.status(404).json({ success: false, error: 'Position not found' });

  const livePrice = (await fetchLiveBinancePrice(pos.symbol)) || pos.currentPrice;
  const finalized = finalizeClosedTrade(pos, livePrice, 'MANUAL_CLOSE', serverState.riskConfig);
  const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
  serverState.balance = Number((serverState.balance + marginBase + finalized.realizedPnl).toFixed(2));
  serverState.tradeJournal = [finalized, ...(serverState.tradeJournal || [])];
  serverState.positions = (serverState.positions || []).filter((p: Position) => p.id !== id);
  updateChampionPerformance();

  addServerLog(
    'EXECUTION',
    finalized.realizedPnl >= 0 ? 'SUCCESS' : 'WARNING',
    `Manual Close: ${pos.symbol} | PnL: ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)}`,
    undefined,
    undefined,
    'SYSTEM'
  );
  persistStateToDisk();
  res.json({ success: true, balance: serverState.balance, closedTrade: finalized });
});

// Chat Route with Dual-Agent Identity
app.post('/api/gemini/chat', async (req: Request, res: Response) => {
  try {
    if (!ai) return res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
    const { messages, context, targetAgent = 'TRADER_PM' } = req.body;

    const isSupervisor = targetAgent === 'SUPERVISOR_CIO';
    const systemInstruction = isSupervisor ? SUPERVISOR_CIO_SYSTEM_INSTRUCTION : TRADER_PM_SYSTEM_INSTRUCTION;
    const agentTitle = isSupervisor ? 'Chief Investment Officer (Supervisor)' : 'Crypto Portfolio Manager';

    const formattedContext = `
CURRENT SYSTEM CONTEXT:
Active Agent: ${agentTitle}
Portfolio Balance (USDT): $${serverState?.balance || 10000}
Open Positions: ${JSON.stringify(serverState?.positions || [])}
Strategy Memory Lessons: ${JSON.stringify((serverState?.strategyMemory || []).slice(0, 5))}
`;

    const userMessage = messages[messages.length - 1]?.text || '';
    const conversationHistory = messages
      .slice(0, -1)
      .map((m: any) => `${m.role === 'user' ? 'User' : agentTitle}: ${m.text}`)
      .join('\n');

    const prompt = `
${formattedContext}

PREVIOUS CONVERSATION:
${conversationHistory}

User: ${userMessage}

${agentTitle}:
`;

    const candidateModels = isSupervisor ? SUPERVISOR_MODELS : PM_MODELS;
    const { res: response } = await generateWithFallback({ contents: prompt, config: { systemInstruction } }, candidateModels);
    return res.json({ text: response.text, agent: targetAgent });
  } catch (error: any) {
    return res.status(500).json({ error: error.message });
  }
});

// Binance Proxy Routes
app.get('/api/binance/top-pairs', async (_req: Request, res: Response) => {
  const urls = ['https://data-api.binance.vision/api/v3/ticker/24hr', 'https://api.binance.com/api/v3/ticker/24hr'];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          const usdtPairs = data
            .filter((item: any) => {
              const sym: string = item.symbol || '';
              return (
                sym.endsWith('USDT') &&
                !sym.startsWith('USDC') &&
                !sym.startsWith('FDUSD') &&
                !sym.startsWith('TUSD') &&
                !sym.startsWith('EUR')
              );
            })
            .sort((a: any, b: any) => parseFloat(b.quoteVolume || '0') - parseFloat(a.quoteVolume || '0'))
            .slice(0, 20)
            .map((item: any) => ({
              symbol: item.symbol,
              baseAsset: item.symbol.replace('USDT', ''),
              quoteAsset: 'USDT',
              price: parseFloat(item.lastPrice || '0'),
              change24h: parseFloat(item.priceChangePercent || '0'),
              high24h: parseFloat(item.highPrice || '0'),
              low24h: parseFloat(item.lowPrice || '0'),
              volume24h: parseFloat(item.quoteVolume || '0'),
            }));
          return res.json(usdtPairs);
        }
      }
    } catch {}
  }
  return res.json(
    DEFAULT_UNIVERSE.map((s) => ({
      symbol: s,
      baseAsset: s.replace('USDT', ''),
      quoteAsset: 'USDT',
      price: serverState?.livePrices?.[s] || 0,
      change24h: 0,
      high24h: 0,
      low24h: 0,
      volume24h: 0,
    }))
  );
});

app.get('/api/binance/klines', async (req: Request, res: Response) => {
  const { symbol = 'BTCUSDT', interval = '15m', limit = '100' } = req.query;
  const klines = await fetchKlinesFromBinance(symbol as string, interval as string, parseInt(limit as string, 10));
  if (klines.length > 0) return res.json(klines);
  return res.status(502).json({ error: 'Failed to fetch klines from Binance' });
});

app.get('/api/binance/depth', async (req: Request, res: Response) => {
  const { symbol = 'BTCUSDT', limit = '20' } = req.query;
  const urls = [
    `https://data-api.binance.vision/api/v3/depth?symbol=${symbol}&limit=${limit}`,
    `https://api.binance.com/api/v3/depth?symbol=${symbol}&limit=${limit}`,
  ];
  for (const url of urls) {
    try {
      const resData = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (resData.ok) {
        const d = await resData.json();
        return res.json(d);
      }
    } catch {}
  }
  return res.status(502).json({ error: 'Failed to fetch depth' });
});

app.get('/api/binance/ticker24hr', async (req: Request, res: Response) => {
  const { symbol } = req.query;
  const urls = [
    symbol
      ? `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${symbol}`
      : `https://data-api.binance.vision/api/v3/ticker/24hr`,
  ];
  for (const url of urls) {
    try {
      const resData = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (resData.ok) {
        const d = await resData.json();
        return res.json(d);
      }
    } catch {}
  }
  return res.status(502).json({ error: 'Failed to fetch ticker' });
});

// Funding & Sentiment
app.get('/api/binance/funding', async (_req: Request, res: Response) => {
  try {
    const response = await fetch('https://fapi.binance.com/fapi/v1/fundingRate?limit=100', { signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const data: any = await response.json();
      const rates: Record<string, number> = {};
      if (Array.isArray(data)) {
        data.forEach((item: any) => {
          if (item.symbol && item.fundingRate) {
            rates[item.symbol] = parseFloat(item.fundingRate) * 100;
          }
        });
      }
      return res.json({ success: true, rates, btcFnd: rates['BTCUSDT'] ?? 0.01, ethFnd: rates['ETHUSDT'] ?? 0.01 });
    }
  } catch {}
  return res.json({ success: false, rates: { BTCUSDT: 0.01, ETHUSDT: 0.01 }, btcFnd: 0.01, ethFnd: 0.01 });
});

app.get('/api/binance/futures-funding', async (_req: Request, res: Response) => {
  const rates = await fetchLiveFuturesFundingSnapshot(false);
  res.json({ success: Object.keys(rates).length > 0, rates, updatedAt: liveFuturesFundingCache.updatedAt });
});

app.get('/api/market-intelligence', (_req: Request, res: Response) => {
  if (!serverState) loadStateFromDisk();
  res.json({
    success: true,
    report: serverState?.marketIntelligence || null,
    isRefreshing: isRefreshingMarketIntel,
    error: lastMarketIntelError,
  });
});

app.post('/api/market-intelligence/refresh', async (_req: Request, res: Response) => {
  try {
    const report = await runMarketIntelligenceAgentServer(true);
    res.json({
      success: Boolean(report && !report.error),
      report,
      error: lastMarketIntelError,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/sentiment/fng', async (_req: Request, res: Response) => {
  try {
    const response = await fetch('https://api.alternative.me/fng/?limit=7', { signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const data = await response.json();
      return res.json(data);
    }
  } catch {}
  return res.json({ data: [{ value: '54', value_classification: 'Neutral', timestamp: Math.floor(Date.now() / 1000).toString() }] });
});

// Macro Regime Route
app.get('/api/macro-regime', async (_req: Request, res: Response) => {
  const regime = await computeBtcMacroRegime();
  if (serverState) {
    serverState.macroRegime = regime;
  }
  res.json({ success: true, macroRegime: regime });
});

// Backtest Champion Route (365-day quantitative test)
app.get('/api/backtest/champion', async (_req: Request, res: Response) => {
  try {
    if (!serverState?.championBacktest) {
      await runStartupChampionBacktest();
    }
    res.json({ success: true, backtest: serverState?.championBacktest || null });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Run Custom 365-Day Backtest Route
app.post('/api/backtest/run', async (req: Request, res: Response) => {
  try {
    const { params } = req.body || {};
    const topSymbols = ['BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'ETHUSDT', 'AVAXUSDT', 'LINKUSDT', 'XRPUSDT'];
    const candlesBySymbol: Record<string, Candle[]> = {};
    const btcDaily = await fetchKlinesFromBinance('BTCUSDT', '1d', 365);
    for (const sym of topSymbols) {
      const candles = await fetchMultiBatch4h(sym, 2190);
      if (candles.length > 0) candlesBySymbol[sym] = candles;
    }
    const result = runInstitutionalBacktest(candlesBySymbol, btcDaily, {
      startingBalance: 10000,
      maxRiskPerTrade: params?.maxRiskPerTrade ?? 1.5,
      tp1AtrMultiplier: params?.tp1AtrMultiplier ?? 3.0,
      tp2AtrMultiplier: params?.tp2AtrMultiplier ?? 5.0,
      stopAtrMultiplier: params?.stopAtrMultiplier ?? 2.0,
      trailAtrMultiplier: params?.trailAtrMultiplier ?? 2.0,
      cooldownHours: params?.cooldownHours ?? 48,
      timeStopDays: params?.timeStopDays ?? 5,
    });
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Optimizer Latest Result Route
app.get('/api/optimizer/latest', (_req: Request, res: Response) => {
  res.json({
    success: true,
    result: serverState?.optimizerResult || null,
    isOptimizing: Boolean(serverState?.isOptimizing),
  });
});

// Run Walk-Forward Strategy Optimizer Route
app.post('/api/optimizer/run', async (_req: Request, res: Response) => {
  try {
    if (serverState?.isOptimizing) {
      return res.json({ success: true, message: 'Optimization already in progress.', isOptimizing: true });
    }
    // Launch optimizer
    const optPromise = runStrategyOptimizerServer(true);
    // Return immediately or await
    const result = await optPromise;
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// EXPERIMENT LAB ROUTES
// -------------------------------------------------------------
app.get('/api/experiments', (_req: Request, res: Response) => {
  if (!serverState) loadStateFromDisk();
  serverState.experiments = syncExperimentsWithOptimizer(
    serverState.experiments,
    serverState.optimizerResult
  );
  res.json({
    success: true,
    experiments: serverState.experiments,
    supervisorExperimentStats: serverState.supervisorExperimentStats,
    macroRegime: serverState.macroRegime,
    currentFng: currentExperimentFng,
  });
});

app.get('/api/experiments/replay', async (req: Request, res: Response) => {
  try {
    const replays = await getOrBuildHistoricalReplays();
    const family = typeof req.query.family === 'string' ? req.query.family : undefined;
    res.json({
      success: true,
      replays,
      selectedReplay: family ? replays[family] || null : null,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/experiments/start-all', async (_req: Request, res: Response) => {
  try {
    if (!serverState) loadStateFromDisk();
    serverState.experiments = syncExperimentsWithOptimizer(
      serverState.experiments,
      serverState.optimizerResult
    ).map((e: LiveExperimentAccount) => ({ ...e, status: 'RUNNING' }));
    const data = await runAllExperimentsCycleServer();
    res.json({ success: true, ...data });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/experiments/run-cycle', async (_req: Request, res: Response) => {
  try {
    const data = await runAllExperimentsCycleServer();
    res.json({ success: true, ...data });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/experiments/toggle-status', (req: Request, res: Response) => {
  const { id } = req.body || {};
  if (!serverState) loadStateFromDisk();
  serverState.experiments = (serverState.experiments || []).map((e: LiveExperimentAccount) =>
    e.id === id ? { ...e, status: e.status === 'RUNNING' ? 'PAUSED' : 'RUNNING' } : e
  );
  persistStateToDisk();
  res.json({ success: true, experiments: serverState.experiments });
});

app.post('/api/experiments/toggle-regime', (req: Request, res: Response) => {
  const { id, enabled } = req.body || {};
  if (!serverState) loadStateFromDisk();
  serverState.experiments = (serverState.experiments || []).map((e: LiveExperimentAccount) => {
    if (e.id !== id) return e;
    const nextEnabled = typeof enabled === 'boolean' ? enabled : !e.regimeFilterEnabled;
    return {
      ...e,
      regimeFilterEnabled: nextEnabled,
      lastAction: {
        timestamp: Date.now(),
        action: 'HOLD',
        reason: `Operator set Regime Filter to ${nextEnabled ? 'ON' : 'OFF'} (takes effect on next cycle).`,
        regimeAtAction: serverState?.macroRegime?.isRiskOff ? 'RISK_OFF' : 'RISK_ON',
      },
    };
  });
  persistStateToDisk();
  res.json({ success: true, experiments: serverState.experiments });
});

app.post('/api/experiments/reset', (req: Request, res: Response) => {
  const { id } = req.body || {};
  if (!serverState) loadStateFromDisk();
  serverState.experiments = (serverState.experiments || []).map((e: LiveExperimentAccount) =>
    id === 'ALL' || e.id === id ? resetExperimentAccount(e) : e
  );
  serverState.supervisorExperimentStats = computeSupervisorExperimentStats(serverState.experiments);
  persistStateToDisk();
  res.json({
    success: true,
    experiments: serverState.experiments,
    supervisorExperimentStats: serverState.supervisorExperimentStats,
  });
});

// Health check (public, contains no portfolio or system data)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Vite middleware / Static server setup
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const dashboardPassword = process.env.DASHBOARD_PASSWORD?.trim();
  if (isProd && !dashboardPassword) {
    console.error('FATAL: DASHBOARD_PASSWORD environment variable must be set in production (NODE_ENV=production). Refusing to start.');
    process.exit(1);
  }

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.sendFile(path.resolve(DIST_DIR, 'index.html'));
    });
  }

  app.listen(port, () => {
    console.log(`Gemini Crypto Asset Manager Server running on port ${port} (mode: ${isProd ? 'production' : 'development'})`);
    startAutonomousBackgroundEngines();
    runStartupChampionBacktest()
      .then(() => {
        const needsDiscovery =
          !serverState?.optimizerResult?.familySummaries?.length ||
          Date.now() - (serverState.optimizerResult.timestamp || 0) > 7 * 24 * 3600 * 1000;
        if (needsDiscovery) {
          runStrategyOptimizerServer(true).catch((e) =>
            console.warn('[Optimizer] Startup optimizer error:', e.message)
          );
        }
      })
      .catch((e) => console.warn('[Backtest Gate] Startup backtest error:', e.message));

    // Weekly scheduled optimizer run (every 7 days)
    setInterval(() => {
      console.log('[Optimizer] Triggering weekly scheduled walk-forward optimization...');
      runStrategyOptimizerServer(true).catch((e) =>
        console.warn('[Optimizer] Scheduled optimizer error:', e.message)
      );
    }, 7 * 24 * 3600 * 1000);
  });
}

startServer();
