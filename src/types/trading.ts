export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export type DataSourceType = 'Binance REST' | 'Binance Vision' | 'CoinGecko' | 'Connecting...';

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  cycleNumber: number;
  symbol: string;
  step:
    | 'START'
    | 'DATA_FETCH'
    | 'TA_COMPUTE'
    | 'PORTFOLIO_PLAN'
    | 'SUPERVISOR_PRE_AUDIT'
    | 'RISK_GUARDRAIL'
    | 'EXECUTION'
    | 'SUPERVISOR_POST_AUDIT'
    | 'SUPERVISOR_REVIEW'
    | 'CYCLE_COMPLETE'
    | 'CHALLENGER_EVAL'
    | 'ERROR'
    | 'GEMINI_CALL'
    | 'RISK_CHECK';
  status: 'SUCCESS' | 'WARNING' | 'ERROR' | 'INFO';
  title: string;
  details?: string;
  data?: Record<string, any>;
  agent?: 'TRADER_PM' | 'SUPERVISOR_CIO' | 'SYSTEM';
}

export interface Candle {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IndicatorSet {
  rsi: number;
  macd: {
    macd: number;
    signal: number;
    histogram: number;
  };
  ema: {
    ema9: number;
    ema21: number;
    ema50: number;
    ema200: number;
  };
  bollingerBands: {
    upper: number;
    middle: number;
    lower: number;
    bandwidth: number;
    percentB: number;
  };
  atr: number;
  atrPercent: number;
  vwap: number;
  stochRsi: {
    k: number;
    d: number;
  };
  volumeProfile: {
    poc: number;
    vah: number;
    val: number;
  };
  supportResistance: {
    supports: number[];
    resistances: number[];
  };
  trend: {
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    strength: number; // 0 to 100
    alignmentScore: number;
  };
  regime: 'TRENDING_BULLISH' | 'TRENDING_BEARISH' | 'RANGING' | 'HIGH_VOLATILITY';
}

export interface OrderBookLevel {
  price: number;
  amount: number;
  total: number;
}

export interface OrderBook {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  imbalance: number; // -1 to +1
  bidVolume: number;
  askVolume: number;
}

export interface PublicTrade {
  id: number;
  price: number;
  amount: number;
  time: number;
  isBuyerMaker: boolean;
}

export interface MultiTimeframeIndicators {
  [timeframe: string]: IndicatorSet;
}

export interface MarketSnapshot {
  symbol: string;
  timestamp: number;
  currentPrice: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  primaryTimeframe: Timeframe;
  indicators: IndicatorSet;
  multiTimeframe: {
    '5m'?: IndicatorSet;
    '15m'?: IndicatorSet;
    '1h'?: IndicatorSet;
    '4h'?: IndicatorSet;
  };
  orderBook: {
    imbalance: number;
    spread: number;
    bidDepth: number;
    askDepth: number;
  };
  recentCandles: Candle[];
  accountState: {
    balance: number;
    equity: number;
    openPositionsCount: number;
    dailyPnl: number;
    dailyPnlPercent: number;
  };
}

// -------------------------------------------------------------
// PORTFOLIO MANAGER TYPES (Agent 1)
// -------------------------------------------------------------

export interface TargetAllocation {
  asset: string; // 'BTC', 'ETH', 'SOL', 'USDT'
  targetPercent: number; // 0 - 100
  currentPercent?: number;
  role: 'CORE' | 'SWING' | 'RESERVE';
}

export interface PortfolioOrder {
  id?: string;
  action: 'BUY' | 'SELL' | 'REDUCE' | 'ADD' | 'HOLD';
  symbol: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  positionSizePercent: number;
  conviction: number; // 0-100
  setupType: string;
  timeframe: string;
  reasoning: string;
  risks: string[];
  supervisorAudit?: SupervisorAuditResult;
  status?: 'PENDING' | 'APPROVED' | 'REDUCED' | 'VETOED' | 'EXECUTED' | 'REJECTED_GUARDRAIL';
  rejectionReason?: string;
}

export interface PortfolioPlan {
  id: string;
  timestamp: number;
  targetAllocations: TargetAllocation[];
  cashReserveTarget: number;
  marketRegimeView: 'RISK_ON' | 'RISK_OFF' | 'CHOP' | 'TRENDING' | 'HIGH_VOLATILITY';
  btcDominanceView: string;
  orders: PortfolioOrder[];
  rebalanceReasoning: string;
  keyRisks: string[];
  portfolioHeat: number; // Open risk %
}

// Legacy AIDecision adapter for backward compatibility where needed
export interface AIDecision {
  action: 'BUY' | 'SELL' | 'HOLD' | 'CLOSE';
  symbol: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  positionSizePercent: number;
  confidence: number;
  timeframe: string;
  setupType: string;
  reasoning: string;
  risks: string[];
  rawTimestamp?: number;
  validationStatus?: 'APPROVED' | 'REJECTED';
  rejectionReason?: string;
  supervisorDecision?: 'APPROVE' | 'REDUCE_SIZE' | 'VETO';
  supervisorReason?: string;
}

export interface GridState {
  lowerRange: number;
  upperRange: number;
  levelsCount: number;
  gridSpacing: number;
  atrAtEntry: number;
  filledRungs: number[];
  lastTriggeredRung: number;
  gridTradesCount: number;
  realizedGridPnl: number;
}

export interface Position {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  amount: number;
  sizeUsd: number;
  stopLoss: number;
  originalStopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  isTp1Hit: boolean;
  isTrailing: boolean;
  entryTime: number;
  highestPriceSinceEntry: number;
  lowestPriceSinceEntry: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  setupType: string;
  confidence: number;
  atrAtEntry?: number;
  allocationPercent?: number;
  leverage?: number;
  marginUsd?: number;
  liquidationPrice?: number;
  fundingPaid?: number; // + = earned, - = paid
  lastFundingSettledAt?: number; // ms
  isCarry?: boolean;
  carrySpotSizeUsd?: number;
  gridState?: GridState;
}

export type ExitReason =
  | 'TP1'
  | 'TP2'
  | 'STOP_LOSS'
  | 'TRAILING_STOP'
  | 'BREAKEVEN'
  | 'BREAKEVEN_TRAIL'
  | 'REGIME_RISK_OFF'
  | 'TIME_STOP_5D'
  | 'MANUAL_CLOSE'
  | 'KILL_SWITCH'
  | 'AI_CLOSE'
  | 'REBALANCE_REDUCE'
  | 'SUPERVISOR_VETO'
  | 'LIQUIDATION'
  | 'GRID_STOP_BREAKOUT'
  | 'FUNDING_NORMALIZED'
  | 'SIDE_FLIP';

export interface PostTradeReflection {
  whatWasRight: string;
  whatWasWrong: string;
  misleadingSignals: string[];
  concreteLesson: string;
  suggestedRuleAdjustment: string;
  marketRegimeAtTrade: string;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  supervisorComment?: string;
}

export interface TradeRecord {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  amount: number;
  sizeUsd: number;
  entryTime: number;
  exitTime: number;
  exitReason: ExitReason;
  realizedPnl: number;
  realizedPnlPercent: number;
  rMultiple: number;
  maxDrawdownPercent: number;
  durationMs: number;
  setupType: string;
  confidence: number;
  timeframe: string;
  entrySnapshot?: Partial<MarketSnapshot>;
  geminiReasoning: string;
  geminiRisks: string[];
  reflection?: PostTradeReflection;
  supervisorGrade?: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  supervisorNotes?: string;
  leverage?: number;
  marginUsd?: number;
  liquidationPrice?: number;
  fundingPaid?: number;
  isCarry?: boolean;
  gridTradesCount?: number;
}

// -------------------------------------------------------------
// SUPERVISOR CIO TYPES (Agent 2)
// -------------------------------------------------------------

export interface SupervisorRuleCheck {
  rule: string;
  passed: boolean;
  comment: string;
}

export interface SupervisorAuditResult {
  id: string;
  timestamp: number;
  orderSymbol: string;
  orderAction: string;
  decision: 'APPROVE' | 'REDUCE_SIZE' | 'VETO';
  modifiedSizePercent?: number;
  auditScore: number; // 0-100
  auditReason: string;
  detectedBiasesOrViolations: string[];
  ruleChecks: SupervisorRuleCheck[];
}

export interface SupervisorTradeGrade {
  tradeId: string;
  symbol: string;
  exitTime: number;
  pnl: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  critique: string;
  mistakesDetected: string[];
  concreteLesson: string;
  strategyMemoryRule?: {
    category: string;
    commandment: string;
    rationale: string;
  };
}

export interface PerformanceReport {
  id: string;
  timestamp: number;
  period: string;
  overallGrade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  summary: string;
  metrics: {
    totalTrades: number;
    winRate: number;
    profitFactor: number;
    expectancy: number;
    sharpeRatio: number;
    maxDrawdownPercent: number;
    portfolioHeat: number;
  };
  breakdown: {
    byAsset: Record<string, { trades: number; pnl: number; winRate: number }>;
    byRegime: Record<string, { trades: number; pnl: number; winRate: number }>;
    bySetup: Record<string, { trades: number; pnl: number }>;
  };
  keyFindings: string[];
  proposedChanges?: {
    traderInstructionDiff?: string;
    parameters?: Partial<StrategyVersion['parameters']>;
    evidence: string;
  };
}

export interface ChallengerStrategy {
  id: string;
  versionName: string;
  championVersion: string;
  createdAt: number;
  status: 'ACTIVE_SHADOW' | 'PROMOTED' | 'DISCARDED';
  family?: StrategyFamily;
  isPortfolio?: boolean;
  portfolioAllocations?: Array<{
    candidateId: string;
    name: string;
    family: StrategyFamily;
    weightPercent: number;
  }>;
  traderInstructionPrompt?: string;
  parameters: StrategyVersion['parameters'];
  shadowBalance?: number;
  shadowEquity?: number;
  shadowPositions?: Position[];
  shadowTrades?: TradeRecord[];
  shadowEquityCurve?: { time: number; equity: number }[];
  stats: {
    tradesCount: number; // Promotion check triggers when >= 30
    winningTrades: number;
    winRate: number;
    netPnl: number;
    expectancy: number;
    maxDrawdown: number;
    profitFactor: number;
  };
  backtestResult?: BacktestResult;
  evaluationLog?: string;
}

export interface StrategyVersion {
  version: string;
  name: string;
  createdAt: number;
  isActive: boolean;
  isShadow: boolean;
  systemPrompt?: string;
  parameters: {
    minConfidence: number;
    maxRiskPerTrade: number;
    cashReserveTarget: number;
    primaryTimeframe: Timeframe;
    focusRegimes: string[];
    indicatorWeights: {
      rsi: number;
      trend: number;
      orderBook: number;
      supportResistance: number;
      relativeStrength?: number;
    };
    preferredSetups?: string[];
    assetWhitelist?: string[];
    assetBlacklist?: string[];
  };
  performance: {
    totalTrades: number;
    winningTrades?: number;
    winRate: number;
    profitFactor: number;
    netPnl: number;
    maxDrawdown: number;
    expectancy: number;
    sharpeRatio?: number;
  };
  notes: string;
  challenger?: ChallengerStrategy;
}

export interface StrategyMemoryRule {
  id: string;
  category: string;
  commandment: string;
  rationale: string;
  frequencyObserved: number;
  dateAdded: string;
  source?: 'SUPERVISOR_POST_AUDIT' | 'PERIODIC_REVIEW' | 'WEEKLY_COMPRESSION' | 'MANUAL';
  impact?: 'HIGH_VALUE' | 'MEDIUM' | 'GUARDRAIL';
}

// Hard-coded guardrails that Supervisor CANNOT change
export interface HardGuardrails {
  readonly MAX_RISK_PER_TRADE_LIMIT: 2.0; // max 2%
  readonly MAX_PORTFOLIO_HEAT_LIMIT: 6.0; // max 6%
  readonly MAX_ALTCOIN_EXPOSURE_LIMIT: 25.0; // max 25% in any altcoin
  readonly MAX_BTC_EXPOSURE_LIMIT: 40.0; // max 40% in BTC
  readonly DAILY_LOSS_LIMIT: 3.0; // 3% auto-pause
  readonly WEEKLY_LOSS_LIMIT: 8.0; // 8% auto-pause
}

export interface RiskConfig {
  maxRiskPerTrade: number; // default 1.5% (hard cap 2.0%)
  maxPortfolioHeat: number; // default 5.0% (hard cap 6.0%)
  maxExposurePerAlt: number; // default 20% (hard cap 25%)
  maxExposurePerCoin?: number; // alias
  maxExposureBtc: number; // default 35% (hard cap 40%)
  maxPositions: number; // default 4
  dailyLossLimitPercent: number; // 3%
  weeklyLossLimitPercent: number; // 8%
  minConfidenceToTrade: number; // default 70
  trailingStopEnabled: boolean;
  breakEvenAfterTp1: boolean;
  tradingFeeRate: number; // 0.001 (0.1%)
  slippageRate: number; // 0.0005 (0.05%)
}

export type TradingMode = 'PAPER' | 'BACKTEST' | 'LIVE';
export type BotStatus = 'RUNNING' | 'PAUSED' | 'COOLDOWN' | 'EMERGENCY_STOP';

// -------------------------------------------------------------
// ASSET ANALYSIS & MARKET TYPES
// -------------------------------------------------------------

export interface WatchlistCoin {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  name: string;
  price: number;
  change24h: number;
  change7d?: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  marketRegime?: string;
  aiBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  active: boolean;
  rsVsBtc?: number;
  fundingRate?: number;
}

export interface RelativeStrengthItem {
  symbol: string;
  baseAsset: string;
  price: number;
  change24h: number;
  change7d: number;
  rsVsBtc: number;
  rsVsUniverse: number;
  volume24h: number;
  rank: number;
  momentumScore: number;
  status: 'LEADER' | 'OUTPERFORMER' | 'IN_LINE' | 'LAGGARD';
}

export interface CorrelationMatrix {
  symbols: string[];
  matrix: number[][];
  timestamp: number;
}

export interface MarketSentiment {
  fearAndGreedIndex: {
    value: number;
    classification: string;
    timestamp: number;
  };
  btcFundingRate: number;
  ethFundingRate: number;
  fundingRates: Record<string, number>;
  openInterestBtcUsd?: number;
  marketRegime: 'RISK_ON' | 'RISK_OFF' | 'CHOP';
  btcDominanceProxy: number;
  updatedAt: number;
}

export interface HistoricalFngPoint {
  timestamp: number; // Unix seconds
  value: number; // 0-100
  classification: string;
}

export interface FundingRatePoint {
  symbol: string;
  fundingTime: number; // Unix seconds
  fundingRate: number; // decimal e.g. 0.0001 = 0.01%
  markPrice?: number;
}

export interface MarketIntelligenceSource {
  title: string;
  uri: string;
}

export interface MarketIntelligenceReport {
  id: string;
  timestamp: number;
  nextScheduledAt: number;
  modelUsed: string;
  riskScore: number; // 0-100
  sentimentLabel: 'LOW_RISK' | 'ELEVATED' | 'HIGH_RISK' | 'CRITICAL';
  summary: string;
  macroEvents: string[];
  etfFlows: string[];
  cryptoNews: string[];
  exchangeHackRisks: string[];
  riskAction: 'NORMAL' | 'REDUCE_SIZE_50' | 'TIGHTEN_STOPS' | 'BLOCK_NEW_ENTRIES';
  sizeMultiplier: number; // 0 to 1.0 (risk-reduction only)
  tightenStops: boolean;
  blockNewEntries: boolean;
  sources: MarketIntelligenceSource[];
  error?: string;
}

export interface GeminiUsageStats {
  todayDate: string;
  callsToday: number;
  callsLastHour: number;
  maxCallsPerHour: number;
  cachedHitsToday: number;
  lastError: string | null;
  lastErrorAt: number | null;
  lastSuccessAt: number | null;
  lastModelUsed?: string | null;
}

export interface BacktestSettings {
  symbol: string;
  timeframe: Timeframe;
  candleCount: number;
  startingBalance: number;
  strategyVersion: string;
}

export interface BacktestTrade {
  id: string;
  entryTime: number;
  exitTime: number;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  pnlPercent: number;
  exitReason: string;
  setupType: string;
  leverage?: number;
  fundingPaid?: number;
  marginUsd?: number;
}

export interface MacroRegimeState {
  isRiskOff: boolean;
  regime: 'RISK_OFF' | 'RISK_ON';
  btcDailyClose: number;
  btcDailyEma200: number;
  btc4hEma50: number;
  btc4hEma200: number;
  reason: string;
  lastUpdated: number;
}

export interface BacktestResult {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  netPnl: number;
  netPnlPercent: number;
  profitFactor: number;
  sharpeRatio: number;
  maxDrawdownPercent: number;
  expectancy: number;
  averageTradeDurationBars: number;
  equityCurve: { time: number; equity: number }[];
  trades: BacktestTrade[];
  btcBnHReturn?: number;
  outperformanceVsBtc?: number;
  passesGate?: boolean;
  regimeStats?: {
    totalBars: number;
    riskOffBars: number;
    riskOnBars: number;
    percentRiskOff: number;
  };
}

// -------------------------------------------------------------
// MULTI-FAMILY STRATEGY DISCOVERY & WALK-FORWARD OPTIMIZER TYPES
// -------------------------------------------------------------

export type StrategyFamily =
  | 'TREND_FOLLOWING'
  | 'MEAN_REVERSION'
  | 'FEAR_BUYING'
  | 'VOLATILITY_BREAKOUT'
  | 'RS_ROTATION'
  | 'AI_PROPOSED'
  | 'SHORT_TREND_FOLLOWING'
  | 'SHORT_VOLATILITY_BREAKOUT'
  | 'SHORT_MEAN_REVERSION'
  | 'SHORT_RS_ROTATION'
  | 'GRID_TRADING'
  | 'FUNDING_CARRY';

export type MtfConfirmation = 'NONE' | '1H_4H' | '4H_1D' | 'ALL_1H_4H_1D';

export type DslIndicatorName =
  | 'PRICE'
  | 'EMA_9'
  | 'EMA_21'
  | 'EMA_50'
  | 'EMA_200'
  | 'RSI_14'
  | 'ADX_14'
  | 'BB_UPPER'
  | 'BB_MIDDLE'
  | 'BB_LOWER'
  | 'BB_PERCENT_B'
  | 'BB_BANDWIDTH'
  | 'MACD_HIST'
  | 'MACD_LINE'
  | 'MACD_SIGNAL'
  | 'VOLUME_RATIO'
  | 'RS_30D'
  | 'FNG_INDEX'
  | 'ATR_PERCENT'
  | 'NUMBER';

export type DslOperator = '>' | '<' | '>=' | '<=' | 'CROSSES_ABOVE' | 'CROSSES_BELOW';

export interface DslCondition {
  left: DslIndicatorName;
  leftValue?: number;
  operator: DslOperator;
  right: DslIndicatorName;
  rightValue?: number;
}

export interface CustomStrategyRuleSpec {
  id?: string;
  familyName: string;
  description: string;
  thesis: string;
  universe: 'ALL' | 'BTC_ETH_ONLY' | 'TOP_ALTCOINS';
  respectRegimeFilter: boolean;
  entryLogic: 'ALL' | 'ANY';
  entryConditions: DslCondition[];
  exitLogic: 'ANY' | 'ALL';
  exitConditions: DslCondition[];
  stopLoss: {
    type: 'ATR' | 'PERCENT';
    value: number;
  };
  takeProfitAtr?: number;
  trailingAtr?: number;
  timeStopDays: number;
  maxPositions: number;
  positionSizePercent?: number;
}

export interface RejectedStrategyProposal {
  familyName: string;
  rawProposal: any;
  rejectionReasons: string[];
}

export interface OptimizerParameters {
  family: StrategyFamily;
  timeframe: Timeframe; // 4h
  maxPositions: number;
  timeStopDays: number;
  atrStopMultiple: number;
  // Trend following & general
  fastEma?: number;
  midEma?: number;
  slowEma?: number;
  tp1AtrMultiplier?: number;
  tp2AtrMultiplier?: number;
  breakoutLookback?: number;
  volumeThreshold?: number;
  rsFilterEnabled?: boolean;
  trailingMethod?: 'ATR_TRAIL' | 'BREAKEVEN_ONLY';
  // Mean reversion
  bbStdDev?: number;
  rsiEntry?: number;
  adxMax?: number;
  bbExitTarget?: 'MIDDLE' | 'UPPER';
  // Fear buying
  fngEntryThreshold?: number;
  fngExitThreshold?: number;
  stepSizePercent?: number;
  cooldownDays?: number;
  maxStepsPerCoin?: number;
  // Volatility breakout
  squeezeLookback?: number;
  squeezePercentile?: number;
  // Relative-strength rotation
  topK?: number;
  rebalanceDays?: number;
  momentumLookbackDays?: number;
  requirePositiveMomentum?: boolean;
  // Multi-timeframe confirmation (1h / 4h / 1d)
  mtfConfirmation?: MtfConfirmation;
  // Perp futures / Shorting (<= 2x leverage)
  leverage?: number;
  // Grid trading (ranging markets)
  gridLevels?: number;
  gridBandStdDev?: number;
  gridBreakoutAtrMult?: number;
  // Funding-rate carry (market-neutral)
  fundingEntryThreshold?: number;
  fundingExitThreshold?: number;
  // AI-proposed structured JSON DSL
  customRuleSpec?: CustomStrategyRuleSpec;
  // Regime guardrail toggle (enforced true for risk-on families; false only for small-step contrarian fear buying)
  respectRegimeFilter?: boolean;
}

export interface CandidateMetrics {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  netPnl: number;
  netPnlPercent: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
}

export interface WalkForwardFoldResult {
  foldIndex: number; // 1 to 6
  trainPeriod: { start: number; end: number; days: number };
  testPeriod: { start: number; end: number; days: number };
  trainMetrics: CandidateMetrics;
  testMetrics: CandidateMetrics;
  isProfitable: boolean; // PF > 1.2 && Expectancy > 0
}

export interface GridClosureStats {
  totalClosures: number;
  breakoutClosures: number;
  breakoutNetPnl: number;
  breakoutTotalLoss: number;
  timeStopClosures: number;
  timeStopNetPnl: number;
  windowEndClosures: number;
  losingClosures: number;
  totalClosureLoss: number;
  oosClosures: number;
  oosBreakoutClosures: number;
  oosBreakoutNetPnl: number;
  oosTimeStopClosures: number;
  oosTimeStopNetPnl: number;
  oosLosingClosures: number;
  oosTotalClosureLoss: number;
  intrabarResolution: '1H_CONSERVATIVE' | '4H_FALLBACK';
}

export interface OptimizerCandidate {
  id: string;
  name: string;
  family: StrategyFamily;
  familyLabel: string;
  parameterSummary: string;
  params: OptimizerParameters;
  simplicityScore: number;
  inSample: CandidateMetrics;
  outOfSample: CandidateMetrics;
  folds?: WalkForwardFoldResult[];
  profitableFoldsCount?: number; // Requires >= 4 of 6 folds
  totalFolds?: number; // 6
  coinBreakdown?: Record<string, { trades: number; pnl: number; winRate: number; pf: number }>;
  regimeBreakdown?: {
    riskOn: CandidateMetrics;
    riskOff: CandidateMetrics;
  };
  qualifies: boolean;
  verificationStatus?: 'VERIFIED_1H' | 'PENDING_VERIFICATION' | 'EXPERIMENT_ONLY';
  gridClosureStats?: GridClosureStats;
  disqualificationReasons: string[];
  rank: number;
}

export interface FamilyBestSummary {
  family: StrategyFamily;
  familyLabel: string;
  candidatesTested: number;
  qualifiedCount: number;
  verificationStatus?: 'VERIFIED_1H' | 'PENDING_VERIFICATION' | 'EXPERIMENT_ONLY';
  bestCandidate: OptimizerCandidate | null;
}

export interface PortfolioCandidateResult {
  qualifies: boolean;
  status: 'QUALIFIED_PORTFOLIO' | 'INSUFFICIENT_QUALIFYING_STRATEGIES' | 'PORTFOLIO_FAILED_GATE';
  reason: string;
  strategies: Array<{
    candidateId: string;
    name: string;
    family: StrategyFamily;
    familyLabel: string;
    weightPercent: number;
    outOfSamplePF: number;
    outOfSampleExpectancy: number;
    outOfSampleTrades: number;
    profitableFoldsCount: number;
  }>;
  correlationMatrix: {
    labels: string[];
    matrix: number[][];
  };
  inSample: CandidateMetrics;
  outOfSample: CandidateMetrics;
  folds: WalkForwardFoldResult[];
  profitableFoldsCount: number;
  totalFolds: number;
  disqualificationReasons: string[];
}

export interface OptimizerRunResult {
  id: string;
  timestamp: number;
  totalCandidatesEvaluated: number;
  walkForwardMethod: '6_FOLD_ROLLING_WALK_FORWARD';
  totalHistoryBars: number;
  totalHistoryDays: number;
  fearGreedRecordsCount?: number;
  inSamplePeriod: {
    start: number;
    end: number;
    bars: number;
    days: number;
  };
  outOfSamplePeriod: {
    start: number;
    end: number;
    bars: number;
    days: number;
  };
  universeSymbols: string[];
  status: 'QUALIFIED_CANDIDATE_FOUND' | 'NO_QUALIFYING_CANDIDATES';
  bestCandidate: OptimizerCandidate | null;
  topCandidates: OptimizerCandidate[];
  familySummaries: FamilyBestSummary[];
  aiProposalsValidated: CustomStrategyRuleSpec[];
  aiProposalsRejected: RejectedStrategyProposal[];
  portfolioResult: PortfolioCandidateResult | null;
  supervisorAnalysis: string;
  championBacktestGate: {
    passesGate: boolean;
    profitFactor: number;
    expectancy: number;
    winRate: number;
    netPnl: number;
  };
}

// -------------------------------------------------------------
// EXPERIMENT LAB: HISTORICAL REPLAY & LIVE PAPER EXPERIMENTS
// -------------------------------------------------------------

export interface HistoricalReplayTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT' | 'CARRY' | 'GRID';
  entryTime: number; // ms
  exitTime: number; // ms
  entryPrice: number;
  exitPrice: number;
  sizeUsd: number;
  pnl: number;
  pnlPercent: number;
  reason: string;
  isRiskOffEntry: boolean;
  leverage?: number;
  fundingPaid?: number;
}

export interface HistoricalReplayPoint {
  time: number; // ms
  equity: number;
  btcBuyHoldEquity: number;
  isRiskOff: boolean;
}

export interface MonthlyPnlRow {
  month: string; // YYYY-MM
  tradesCount: number;
  winningTrades: number;
  winRate: number;
  netPnl: number;
  returnPercent: number;
  btcReturnPercent: number;
}

export interface HistoricalReplayResult {
  candidateId: string;
  candidateName: string;
  family: StrategyFamily;
  familyLabel: string;
  qualifies: boolean;
  parameterSummary: string;
  startTime: number; // ms
  endTime: number; // ms
  startingEquity: number;
  endingEquity: number;
  netPnl: number;
  netPnlPercent: number;
  btcBuyHoldEndingEquity: number;
  btcBuyHoldReturnPercent: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdownPercent: number;
  totalTrades: number;
  trades: HistoricalReplayTrade[];
  equityCurve: HistoricalReplayPoint[];
  monthlyPnl: MonthlyPnlRow[];
}

export interface ExperimentLastAction {
  timestamp: number;
  action: 'BUY' | 'SHORT' | 'GRID_OPEN' | 'CARRY_OPEN' | 'CLOSE' | 'REBALANCE' | 'HOLD' | 'REGIME_BLOCKED' | 'GUARDRAIL_BLOCKED' | 'LIQUIDATION' | 'RESET';
  symbol?: string;
  reason: string;
  regimeAtAction: 'RISK_ON' | 'RISK_OFF';
}

export interface LiveExperimentTrade extends TradeRecord {
  isExperiment: true;
  experimentId: string;
  experimentFamily: StrategyFamily;
  regimeAtEntry: 'RISK_ON' | 'RISK_OFF';
  regimeFilterEnabledAtEntry: boolean;
}

export interface LiveExperimentAccount {
  id: string;
  isExperiment: true;
  label: 'EXPERIMENT';
  name: string;
  family: StrategyFamily;
  familyLabel: string;
  candidateId: string;
  candidateName: string;
  parameterSummary: string;
  params: OptimizerParameters;
  status: 'RUNNING' | 'PAUSED';
  regimeFilterEnabled: boolean;
  startingBalance: number;
  cashBalance: number;
  equity: number;
  returnPercent: number;
  positions: Position[];
  closedTrades: LiveExperimentTrade[];
  equityCurve: Array<{ time: number; equity: number }>;
  stats: {
    tradesCount: number;
    winningTrades: number;
    winRate: number;
    netPnl: number;
    profitFactor: number;
    expectancy: number;
    maxDrawdown: number;
    portfolioHeat: number;
  };
  dailyStartEquity: number;
  dailyStartDate: string;
  lastStopLossBySymbol: Record<string, number>;
  lastRebalanceAt: number;
  lastCycleAt: number;
  lastAction: ExperimentLastAction;
}

export interface SupervisorExperimentFamilyStat {
  family: StrategyFamily;
  familyLabel: string;
  tradesCount: number;
  winRate: number;
  netPnl: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdown: number;
  regimeOnTrades: number;
  regimeOffTrades: number;
}

export interface SupervisorExperimentStats {
  totalClosedExperimentTrades: number;
  lastUpdatedAt: number;
  byFamily: Record<string, SupervisorExperimentFamilyStat>;
}



