import {
  Candle,
  ExitReason,
  FundingRatePoint,
  GridState,
  HistoricalFngPoint,
  LiveExperimentAccount,
  LiveExperimentTrade,
  MarketIntelligenceReport,
  MtfConfirmation,
  OptimizerCandidate,
  OptimizerParameters,
  OptimizerRunResult,
  Position,
  RiskConfig,
  StrategyFamily,
  SupervisorExperimentFamilyStat,
  SupervisorExperimentStats,
} from '../types/trading';
import { calculateEma, calculateAtr } from './backtestEngine';
import {
  calculateRSI,
  calculateADX,
  calculateBollingerBands,
  calculateMACD,
} from './indicators';
import {
  calculateLiquidationPrice,
  calculatePortfolioHeat,
  calculateVolatilityPositionSize,
  HARD_GUARDRAILS,
} from './portfolioMath';
import {
  finalizeClosedTrade,
  replayPositionAgainstCandles,
  updatePositionsState,
} from './riskManager';
import { FAMILY_LABELS } from './strategyOptimizer';

export const EXPERIMENT_UNIVERSE = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'XRPUSDT',
];

export const EXPERIMENT_FAMILY_ORDER: StrategyFamily[] = [
  'RS_ROTATION',
  'MEAN_REVERSION',
  'TREND_FOLLOWING',
  'VOLATILITY_BREAKOUT',
  'FEAR_BUYING',
  'AI_PROPOSED',
  'SHORT_RS_ROTATION',
  'SHORT_TREND_FOLLOWING',
  'SHORT_VOLATILITY_BREAKOUT',
  'SHORT_MEAN_REVERSION',
  'GRID_TRADING',
  'FUNDING_CARRY',
];

export function isShortFamily(family: StrategyFamily): boolean {
  return (
    family === 'SHORT_TREND_FOLLOWING' ||
    family === 'SHORT_VOLATILITY_BREAKOUT' ||
    family === 'SHORT_MEAN_REVERSION' ||
    family === 'SHORT_RS_ROTATION'
  );
}

export function isMarketNeutralOrNonDirectionalFamily(family: StrategyFamily): boolean {
  return family === 'FEAR_BUYING' || family === 'GRID_TRADING' || family === 'FUNDING_CARRY';
}

function getDefaultCandidateForFamily(family: StrategyFamily): {
  id: string;
  name: string;
  parameterSummary: string;
  params: OptimizerParameters;
} {
  switch (family) {
    case 'RS_ROTATION':
      return {
        id: 'exp_default_rs_rotation',
        name: 'RS-Rotation Top3 (7d Mom, 7d Rebal)',
        parameterSummary: 'Top 3 Coins · 7d Rank · Rebal 7d · Mom>0 · Stop 3.0x ATR',
        params: {
          family: 'RS_ROTATION',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 30,
          atrStopMultiple: 3.0,
          topK: 3,
          rebalanceDays: 7,
          momentumLookbackDays: 7,
          requirePositiveMomentum: true,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        },
      };
    case 'MEAN_REVERSION':
      return {
        id: 'exp_default_mean_reversion',
        name: 'MeanRev BB(2.2σ) RSI<38 ADX<18',
        parameterSummary: 'BB 20/2.2σ · RSI<38 · ADX<18 · Exit MIDDLE · Stop 2.0x ATR',
        params: {
          family: 'MEAN_REVERSION',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 5,
          atrStopMultiple: 2.0,
          bbStdDev: 2.2,
          rsiEntry: 38,
          adxMax: 18,
          bbExitTarget: 'MIDDLE',
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        },
      };
    case 'TREND_FOLLOWING':
      return {
        id: 'exp_default_trend_following',
        name: 'Trend-13/34 ATR2.5x [TP3.5/4.5, LB55, TS7d]',
        parameterSummary: 'EMA 13/34/200 · ATR 2.5x · TP 3.5/4.5 · LB 55b · TS 7d',
        params: {
          family: 'TREND_FOLLOWING',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 7,
          atrStopMultiple: 2.5,
          fastEma: 13,
          midEma: 34,
          slowEma: 200,
          tp1AtrMultiplier: 3.5,
          tp2AtrMultiplier: 4.5,
          breakoutLookback: 55,
          volumeThreshold: 1.5,
          rsFilterEnabled: true,
          trailingMethod: 'ATR_TRAIL',
          mtfConfirmation: '1H_4H',
          respectRegimeFilter: true,
        },
      };
    case 'VOLATILITY_BREAKOUT':
      return {
        id: 'exp_default_volatility_breakout',
        name: 'VolSqueeze P25/LB60 Vol>1.8x',
        parameterSummary: 'Squeeze <=P25 (60b) · Vol>1.8x · ATR 2.0x · TP 3.0/5.5 · TS 7d',
        params: {
          family: 'VOLATILITY_BREAKOUT',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 7,
          atrStopMultiple: 2.0,
          squeezeLookback: 60,
          squeezePercentile: 25,
          volumeThreshold: 1.8,
          tp1AtrMultiplier: 3.0,
          tp2AtrMultiplier: 5.5,
          rsFilterEnabled: true,
          trailingMethod: 'ATR_TRAIL',
          mtfConfirmation: '1H_4H',
          respectRegimeFilter: true,
        },
      };
    case 'FEAR_BUYING':
      return {
        id: 'exp_default_fear_buying',
        name: 'FearBuy F&G<15→>60 (5%/step)',
        parameterSummary: 'BTC/ETH · Entry F&G<15 · Exit>60 · Step 5% q2d · Stop 3.5x ATR',
        params: {
          family: 'FEAR_BUYING',
          timeframe: '4h',
          maxPositions: 4,
          timeStopDays: 30,
          atrStopMultiple: 3.5,
          fngEntryThreshold: 15,
          fngExitThreshold: 60,
          stepSizePercent: 5,
          cooldownDays: 2,
          maxStepsPerCoin: 3,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: false,
        },
      };
    case 'SHORT_RS_ROTATION':
      return {
        id: 'exp_default_short_rs_rotation',
        name: 'Short-RS Bottom2 (14d Weakest, 2x Perp)',
        parameterSummary: 'SHORT Weakest 2 · 14d Mom · 2x Perp · Rebal 7d · Stop 3.0x ATR',
        params: {
          family: 'SHORT_RS_ROTATION',
          timeframe: '4h',
          maxPositions: 2,
          timeStopDays: 30,
          atrStopMultiple: 3.0,
          topK: 2,
          rebalanceDays: 7,
          momentumLookbackDays: 14,
          requirePositiveMomentum: true,
          leverage: 2,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        },
      };
    case 'SHORT_TREND_FOLLOWING':
      return {
        id: 'exp_default_short_trend_following',
        name: 'Short-Trend 13/34/200 (2x Perp)',
        parameterSummary: 'SHORT EMA13/34<200 · ATR 2.5x · 2x Perp · MTF 1H+4H · TS 7d',
        params: {
          family: 'SHORT_TREND_FOLLOWING',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 7,
          atrStopMultiple: 2.5,
          fastEma: 13,
          midEma: 34,
          slowEma: 200,
          tp1AtrMultiplier: 3.0,
          tp2AtrMultiplier: 5.0,
          breakoutLookback: 20,
          volumeThreshold: 1.5,
          rsFilterEnabled: true,
          trailingMethod: 'ATR_TRAIL',
          leverage: 2,
          mtfConfirmation: '1H_4H',
          respectRegimeFilter: true,
        },
      };
    case 'SHORT_VOLATILITY_BREAKOUT':
      return {
        id: 'exp_default_short_volatility_breakout',
        name: 'Short-VolSqueeze Breakdown (2x Perp)',
        parameterSummary: 'SHORT Squeeze <=P25 · Lower BB Breakdown · 2x Perp · ATR 2.0x',
        params: {
          family: 'SHORT_VOLATILITY_BREAKOUT',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 7,
          atrStopMultiple: 2.0,
          squeezeLookback: 60,
          squeezePercentile: 25,
          volumeThreshold: 1.5,
          tp1AtrMultiplier: 3.0,
          tp2AtrMultiplier: 5.5,
          rsFilterEnabled: true,
          trailingMethod: 'ATR_TRAIL',
          leverage: 2,
          mtfConfirmation: '1H_4H',
          respectRegimeFilter: true,
        },
      };
    case 'SHORT_MEAN_REVERSION':
      return {
        id: 'exp_default_short_mean_reversion',
        name: 'Short-MeanRev UpperBB RSI>68 (2x Perp)',
        parameterSummary: 'SHORT Upper BB(2.0σ) · RSI>68 · ADX<24 · 2x Perp · Exit MID',
        params: {
          family: 'SHORT_MEAN_REVERSION',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 5,
          atrStopMultiple: 2.0,
          bbStdDev: 2.0,
          rsiEntry: 68,
          adxMax: 24,
          bbExitTarget: 'MIDDLE',
          leverage: 2,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        },
      };
    case 'GRID_TRADING':
      return {
        id: 'exp_default_grid_trading',
        name: 'Auto-Range Grid (12 Levels, 1-ATR Breakout Stop)',
        parameterSummary: '12 Levels · BB(2.0σ) Range · ADX<24 · 1-ATR Breakout Stop',
        params: {
          family: 'GRID_TRADING',
          timeframe: '4h',
          maxPositions: 2,
          timeStopDays: 30,
          atrStopMultiple: 3.0,
          gridLevels: 12,
          gridBandStdDev: 2.0,
          adxMax: 24,
          gridBreakoutAtrMult: 1.0,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: false,
        },
      };
    case 'FUNDING_CARRY':
      return {
        id: 'exp_default_funding_carry',
        name: 'Delta-Neutral Funding Carry (8h Harvest)',
        parameterSummary: 'Spot LONG + 2x Perp SHORT · Entry >=0.01%/8h · Exit <=0%',
        params: {
          family: 'FUNDING_CARRY',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 60,
          atrStopMultiple: 4.0,
          fundingEntryThreshold: 0.0001,
          fundingExitThreshold: 0.0,
          leverage: 2,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: false,
        },
      };
    case 'AI_PROPOSED':
    default:
      return {
        id: 'exp_default_ai_proposed',
        name: 'AI-RS_LEADER_BB_THRUST',
        parameterSummary: 'ALL · EMA50>EMA200 & BB%B>0.75 & Vol>1.3x · ATR 2.5x · TS 7d',
        params: {
          family: 'AI_PROPOSED',
          timeframe: '4h',
          maxPositions: 3,
          timeStopDays: 7,
          atrStopMultiple: 2.5,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
          customRuleSpec: {
            id: 'ai_rs_leader_bb_thrust',
            familyName: 'RS_LEADER_BB_THRUST',
            description: 'Momentum breakout on coins trading above EMA50 & upper Bollinger thrust.',
            thesis: 'Captures strong continuation thrusts with positive 30d RS.',
            universe: 'ALL',
            respectRegimeFilter: true,
            entryLogic: 'ALL',
            entryConditions: [
              { left: 'PRICE', operator: '>', right: 'EMA_50' },
              { left: 'BB_PERCENT_B', operator: '>', right: 'NUMBER', rightValue: 0.75 },
              { left: 'VOLUME_RATIO', operator: '>', right: 'NUMBER', rightValue: 1.3 },
            ],
            exitLogic: 'ANY',
            exitConditions: [
              { left: 'PRICE', operator: '<', right: 'EMA_21' },
              { left: 'RSI_14', operator: '>', right: 'NUMBER', rightValue: 78 },
            ],
            stopLoss: { type: 'ATR', value: 2.5 },
            takeProfitAtr: 4.5,
            trailingAtr: 2.0,
            timeStopDays: 7,
            maxPositions: 3,
          },
        },
      };
  }
}

export function createExperimentAccountFromCandidate(
  family: StrategyFamily,
  candidate?: OptimizerCandidate | null
): LiveExperimentAccount {
  const fallback = getDefaultCandidateForFamily(family);
  const now = Date.now();
  const todayUtc = new Date(now).toISOString().slice(0, 10);
  const params = candidate?.params || fallback.params;
  const isNeutral = isMarketNeutralOrNonDirectionalFamily(family);

  return {
    id: `exp_${family.toLowerCase()}`,
    isExperiment: true,
    label: 'EXPERIMENT',
    name: `${FAMILY_LABELS[family]} Lab`,
    family,
    familyLabel: FAMILY_LABELS[family],
    candidateId: candidate?.id || fallback.id,
    candidateName: candidate?.name || fallback.name,
    parameterSummary: candidate?.parameterSummary || fallback.parameterSummary,
    params,
    status: 'RUNNING',
    regimeFilterEnabled: isNeutral ? false : params.respectRegimeFilter !== false,
    startingBalance: 10000,
    cashBalance: 10000,
    equity: 10000,
    returnPercent: 0,
    positions: [],
    closedTrades: [],
    equityCurve: [{ time: now, equity: 10000 }],
    stats: {
      tradesCount: 0,
      winningTrades: 0,
      winRate: 0,
      netPnl: 0,
      profitFactor: 0,
      expectancy: 0,
      maxDrawdown: 0,
      portfolioHeat: 0,
    },
    dailyStartEquity: 10000,
    dailyStartDate: todayUtc,
    lastStopLossBySymbol: {},
    lastRebalanceAt: 0,
    lastCycleAt: 0,
    lastAction: {
      timestamp: now,
      action: 'HOLD',
      reason: 'Initialized $10,000 paper experiment account. Ready for first market cycle.',
      regimeAtAction: 'RISK_ON',
    },
  };
}

export function buildInitialExperiments(
  optimizerResult?: OptimizerRunResult | null
): LiveExperimentAccount[] {
  return EXPERIMENT_FAMILY_ORDER.map((family) => {
    const summary = optimizerResult?.familySummaries?.find((fs) => fs.family === family);
    return createExperimentAccountFromCandidate(family, summary?.bestCandidate || null);
  });
}

export function syncExperimentsWithOptimizer(
  existing: LiveExperimentAccount[] | undefined,
  optimizerResult?: OptimizerRunResult | null
): LiveExperimentAccount[] {
  if (!existing || existing.length === 0) {
    return buildInitialExperiments(optimizerResult);
  }
  const byFamily = new Map(existing.map((e) => [e.family, e]));
  return EXPERIMENT_FAMILY_ORDER.map((family) => {
    const current = byFamily.get(family);
    const summary = optimizerResult?.familySummaries?.find((fs) => fs.family === family);
    if (!current) {
      return createExperimentAccountFromCandidate(family, summary?.bestCandidate || null);
    }
    if (summary?.bestCandidate && current.candidateId.startsWith('exp_default_')) {
      current.candidateId = summary.bestCandidate.id;
      current.candidateName = summary.bestCandidate.name;
      current.parameterSummary = summary.bestCandidate.parameterSummary;
      current.params = summary.bestCandidate.params;
    }
    current.familyLabel = FAMILY_LABELS[family];
    return current;
  });
}

export function resetExperimentAccount(exp: LiveExperimentAccount): LiveExperimentAccount {
  const now = Date.now();
  return {
    ...exp,
    cashBalance: 10000,
    equity: 10000,
    returnPercent: 0,
    positions: [],
    closedTrades: [],
    equityCurve: [{ time: now, equity: 10000 }],
    stats: {
      tradesCount: 0,
      winningTrades: 0,
      winRate: 0,
      netPnl: 0,
      profitFactor: 0,
      expectancy: 0,
      maxDrawdown: 0,
      portfolioHeat: 0,
    },
    dailyStartEquity: 10000,
    dailyStartDate: new Date(now).toISOString().slice(0, 10),
    lastStopLossBySymbol: {},
    lastRebalanceAt: 0,
    lastCycleAt: now,
    lastAction: {
      timestamp: now,
      action: 'RESET',
      reason: 'Experiment account reset to pristine $10,000 paper USDT.',
      regimeAtAction: exp.lastAction?.regimeAtAction || 'RISK_ON',
    },
  };
}

function getCollateralBase(pos: Position): number {
  return pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
}

export function refreshExperimentStats(
  exp: LiveExperimentAccount,
  livePrices: Record<string, number>,
  riskConfig: RiskConfig
): void {
  let unrealizedTotal = 0;
  for (const pos of exp.positions) {
    const px = livePrices[pos.symbol] || pos.currentPrice || pos.entryPrice;
    pos.currentPrice = px;
    const rawDiff = pos.isCarry
      ? 0
      : pos.side === 'LONG'
        ? px - pos.entryPrice
        : pos.entryPrice - px;
    const perpFee = pos.side === 'SHORT' || (pos.leverage && pos.leverage > 1)
      ? Math.min(riskConfig.tradingFeeRate, 0.0005)
      : riskConfig.tradingFeeRate;
    const exitNotional = pos.amount * px;
    const estExitFee = pos.isCarry
      ? exitNotional * (perpFee + riskConfig.tradingFeeRate)
      : (pos.sizeUsd + exitNotional) * perpFee;

    const netUnrealized =
      rawDiff * pos.amount -
      estExitFee +
      (pos.fundingPaid || 0) +
      (pos.gridState?.realizedGridPnl || 0);
    const marginBase = getCollateralBase(pos);

    pos.unrealizedPnl = Number(netUnrealized.toFixed(2));
    pos.unrealizedPnlPercent =
      marginBase > 0 ? Number(((netUnrealized / marginBase) * 100).toFixed(2)) : 0;
    if (px > (pos.highestPriceSinceEntry || pos.entryPrice)) {
      pos.highestPriceSinceEntry = px;
    }
    if (!pos.lowestPriceSinceEntry || px < pos.lowestPriceSinceEntry) {
      pos.lowestPriceSinceEntry = px;
    }
    unrealizedTotal += netUnrealized;
  }

  const lockedCollateral = exp.positions.reduce((acc, p) => acc + getCollateralBase(p), 0);
  exp.equity = Number((exp.cashBalance + lockedCollateral + unrealizedTotal).toFixed(2));
  exp.returnPercent = Number(
    (((exp.equity - exp.startingBalance) / exp.startingBalance) * 100).toFixed(2)
  );

  const count = exp.closedTrades.length;
  const wins = exp.closedTrades.filter((t) => t.realizedPnl > 0).length;
  const netRealized = exp.closedTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossGains = exp.closedTrades
    .filter((t) => t.realizedPnl > 0)
    .reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossLosses = Math.abs(
    exp.closedTrades
      .filter((t) => t.realizedPnl < 0)
      .reduce((acc, t) => acc + t.realizedPnl, 0)
  );

  let peak = exp.startingBalance;
  let maxDd = 0;
  for (const pt of exp.equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const dd = peak > 0 ? ((peak - pt.equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  if (exp.equity > peak) peak = exp.equity;
  const currentDd = peak > 0 ? ((peak - exp.equity) / peak) * 100 : 0;
  if (currentDd > maxDd) maxDd = currentDd;

  exp.stats = {
    tradesCount: count,
    winningTrades: wins,
    winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
    netPnl: Number(netRealized.toFixed(2)),
    profitFactor:
      grossLosses > 0 ? Number((grossGains / grossLosses).toFixed(2)) : grossGains > 0 ? 99 : 0,
    expectancy: count > 0 ? Number((netRealized / count).toFixed(2)) : 0,
    maxDrawdown: Number(maxDd.toFixed(2)),
    portfolioHeat: Number(calculatePortfolioHeat(exp.positions, exp.equity).toFixed(2)),
  };
}

function closeExperimentPosition(
  exp: LiveExperimentAccount,
  pos: Position,
  exitPrice: number,
  exitReason: string,
  riskConfig: RiskConfig,
  regime: 'RISK_ON' | 'RISK_OFF',
  exitTimeMs?: number
): LiveExperimentTrade {
  const slip = pos.isCarry
    ? exitPrice
    : pos.side === 'SHORT'
      ? exitPrice * 1.0005
      : exitPrice * 0.9995;
  const baseTrade = finalizeClosedTrade(pos, slip, exitReason as ExitReason, riskConfig, exitTimeMs);
  const expTrade: LiveExperimentTrade = {
    ...baseTrade,
    id: `exptr_${exp.family.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    isExperiment: true,
    experimentId: exp.id,
    experimentFamily: exp.family,
    regimeAtEntry: (pos as any).regimeAtEntry || regime,
    regimeFilterEnabledAtEntry: Boolean(
      (pos as any).regimeFilterEnabledAtEntry ?? exp.regimeFilterEnabled
    ),
  };

  const marginBase = getCollateralBase(pos);
  exp.cashBalance = Number((exp.cashBalance + marginBase + expTrade.realizedPnl).toFixed(2));
  exp.closedTrades = [expTrade, ...exp.closedTrades].slice(0, 200);
  if (exitReason === 'STOP_LOSS' || exitReason === 'LIQUIDATION') {
    exp.lastStopLossBySymbol[pos.symbol] = exitTimeMs ?? Date.now();
  }
  return expTrade;
}

function getHistoricalFngAt(fngHistory: HistoricalFngPoint[], timestampSec: number): number | null {
  if (!fngHistory || fngHistory.length === 0) return null;
  let best: number | null = null;
  for (const pt of fngHistory) {
    if (pt.timestamp <= timestampSec) {
      best = pt.value;
    } else {
      break;
    }
  }
  return best;
}

function getHistoricalFundingAt(
  points: FundingRatePoint[] | undefined,
  timestampSec: number
): number | null {
  if (!points || points.length === 0) return null;
  let lo = 0;
  let hi = points.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].fundingTime <= timestampSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? points[best].fundingRate : null;
}

const EIGHT_HOURS_MS = 8 * 3600 * 1000;

export function settleFundingForPositions(
  positions: Position[],
  historicalFundingBySymbol: Record<string, FundingRatePoint[]> | undefined,
  liveFundingRates: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }> | undefined,
  livePrices: Record<string, number>,
  upToMs: number
): number {
  let totalFundingSettled = 0;
  for (const pos of positions) {
    const isPerp =
      pos.side === 'SHORT' ||
      pos.isCarry ||
      Boolean(pos.leverage && pos.leverage > 1);
    if (!isPerp) continue;

    const lastSettled = Math.max(pos.entryTime || upToMs, pos.lastFundingSettledAt || pos.entryTime || upToMs);
    const prevBucket = Math.floor(lastSettled / EIGHT_HOURS_MS);
    const curBucket = Math.floor(upToMs / EIGHT_HOURS_MS);
    if (curBucket <= prevBucket) continue;

    const symFunding = historicalFundingBySymbol?.[pos.symbol];
    const markPx = livePrices[pos.symbol] || pos.currentPrice || pos.entryPrice;
    const notional = pos.amount * markPx;

    for (let b = prevBucket + 1; b <= curBucket; b++) {
      const boundarySec = Math.floor((b * EIGHT_HOURS_MS) / 1000);
      const histRate = getHistoricalFundingAt(symFunding, boundarySec);
      const rate =
        histRate !== null
          ? histRate
          : liveFundingRates?.[pos.symbol]?.lastFundingRate ?? 0.0001;
      // Short perp (including Carry's short perp leg) receives positive funding and pays negative funding.
      const delta = pos.isCarry || pos.side === 'SHORT' ? notional * rate : -notional * rate;
      pos.fundingPaid = Number(((pos.fundingPaid || 0) + delta).toFixed(4));
      totalFundingSettled += delta;
    }
    pos.lastFundingSettledAt = curBucket * EIGHT_HOURS_MS;
  }
  return Number(totalFundingSettled.toFixed(4));
}

function updateGridPositionRungs(pos: Position, highPx: number, lowPx: number, closePx: number): void {
  const gs = pos.gridState;
  if (!gs || gs.gridSpacing <= 0 || gs.levelsCount < 2) return;
  const activeRungs = new Set(gs.filledRungs || []);
  for (let lvl = 0; lvl < gs.levelsCount; lvl++) {
    const rungPx = gs.lowerRange + lvl * gs.gridSpacing;
    if (lowPx <= rungPx && !activeRungs.has(lvl) && lvl < gs.levelsCount - 1) {
      activeRungs.add(lvl);
      gs.lastTriggeredRung = lvl;
    }
    const sellTargetPx = rungPx + gs.gridSpacing;
    if (activeRungs.has(lvl) && (highPx >= sellTargetPx || closePx >= sellTargetPx)) {
      activeRungs.delete(lvl);
      const rungNotional = pos.sizeUsd / Math.max(2, gs.levelsCount * 0.5);
      const grossRungPnl = rungNotional * (gs.gridSpacing / Math.max(1e-8, rungPx));
      const rungFee = rungNotional * 2 * 0.001;
      gs.realizedGridPnl = Number((gs.realizedGridPnl + (grossRungPnl - rungFee)).toFixed(2));
      gs.gridTradesCount += 1;
    }
  }
  gs.filledRungs = Array.from(activeRungs);
}

export function catchUpExperimentPositions(
  experiments: LiveExperimentAccount[],
  candles4hBySymbol: Record<string, Candle[]>,
  fngHistory: HistoricalFngPoint[],
  lastSeenMs: number,
  offlineHours: number,
  isRiskOff: boolean,
  livePrices: Record<string, number>,
  riskConfig: RiskConfig,
  historicalFundingBySymbol?: Record<string, FundingRatePoint[]>,
  liveFundingRates?: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }>
): { closedCount: number; checkedPositionsCount: number; closedSymbolsByExpId: Record<string, string[]> } {
  let closedCount = 0;
  let checkedPositionsCount = 0;
  const closedSymbolsByExpId: Record<string, string[]> = {};
  const now = Date.now();
  const regime: 'RISK_ON' | 'RISK_OFF' = isRiskOff ? 'RISK_OFF' : 'RISK_ON';
  const sortedFng = [...(fngHistory || [])].sort((a, b) => a.timestamp - b.timestamp);

  for (const exp of experiments) {
    if (!exp.positions || exp.positions.length === 0) continue;

    const remaining: Position[] = [];
    const expClosedSymbols: string[] = [];
    const isFearBuying = exp.family === 'FEAR_BUYING';
    const isGrid = exp.family === 'GRID_TRADING';
    const isCarry = exp.family === 'FUNDING_CARRY';
    const disableTimeStop = isFearBuying || isGrid || isCarry;
    const disableTargets = isFearBuying || isGrid || isCarry;

    for (const pos of exp.positions) {
      checkedPositionsCount++;
      const symCandles = candles4hBySymbol[pos.symbol] || [];
      const checkAfterMs = Math.max(lastSeenMs || 0, pos.entryTime || 0);
      const missedCandles = symCandles.filter((c) => {
        const candleEndMs = (c.time + 4 * 3600) * 1000;
        return candleEndMs > checkAfterMs && candleEndMs <= now;
      });

      if (missedCandles.length === 0) {
        settleFundingForPositions([pos], historicalFundingBySymbol, liveFundingRates, livePrices, now);
        remaining.push(pos);
        continue;
      }

      const replay = replayPositionAgainstCandles(pos, missedCandles, riskConfig, {
        disableTimeStop,
        disableTargets,
        customCandleExit: (curPos, candle) => {
          const candleEndMs = (candle.time + 4 * 3600) * 1000;
          settleFundingForPositions(
            [curPos],
            historicalFundingBySymbol,
            liveFundingRates,
            { ...livePrices, [curPos.symbol]: candle.close },
            candleEndMs
          );

          if (isFearBuying) {
            const histFng = getHistoricalFngAt(sortedFng, candle.time);
            if (histFng !== null && histFng > (exp.params.fngExitThreshold ?? 60)) {
              return { exitPrice: candle.close, exitReason: 'FNG_GREED_EXIT' as ExitReason };
            }
          } else if (isGrid && curPos.gridState) {
            updateGridPositionRungs(curPos, candle.high, candle.low, candle.close);
            const mult = exp.params.gridBreakoutAtrMult ?? 1.0;
            const buf = (curPos.gridState.atrAtEntry || curPos.atrAtEntry || candle.close * 0.02) * mult;
            if (
              candle.low < curPos.gridState.lowerRange - buf ||
              candle.high > curPos.gridState.upperRange + buf
            ) {
              return { exitPrice: candle.close, exitReason: 'GRID_STOP_BREAKOUT' as ExitReason };
            }
          } else if (isCarry) {
            const histFr = getHistoricalFundingAt(historicalFundingBySymbol?.[curPos.symbol], candle.time);
            const exitTh = exp.params.fundingExitThreshold ?? 0.0;
            if (histFr !== null && histFr <= exitTh) {
              return { exitPrice: candle.close, exitReason: 'FUNDING_NORMALIZED' as ExitReason };
            }
          } else {
            const timeStopDays = exp.params.timeStopDays || 7;
            const retPct =
              curPos.side === 'SHORT'
                ? ((curPos.entryPrice - candle.close) / Math.max(1e-8, curPos.entryPrice)) * 100
                : ((candle.close - curPos.entryPrice) / Math.max(1e-8, curPos.entryPrice)) * 100;
            if (
              curPos.entryTime &&
              candleEndMs - curPos.entryTime >= timeStopDays * 86400 * 1000 &&
              curPos.entryPrice > 0 &&
              retPct < 1.5
            ) {
              return { exitPrice: candle.close, exitReason: 'TIME_STOP' as ExitReason };
            }
          }
          return null;
        },
      });

      if (replay.closed && replay.exitPrice !== undefined && replay.exitReason) {
        const finalized = closeExperimentPosition(
          exp,
          replay.position,
          replay.exitPrice,
          replay.exitReason,
          riskConfig,
          regime,
          replay.exitTimeMs
        );
        closedCount++;
        expClosedSymbols.push(pos.symbol);
        exp.lastAction = {
          timestamp: now,
          action: replay.exitReason === 'LIQUIDATION' ? 'LIQUIDATION' : 'CLOSE',
          symbol: pos.symbol,
          reason: `catch-up after ${offlineHours} hours offline: Closed ${pos.symbol} (${pos.side}) on ${replay.exitReason} @ $${replay.exitPrice.toFixed(2)} (PnL ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)})`,
          regimeAtAction: regime,
        };
      } else {
        remaining.push(replay.position);
      }
    }

    exp.positions = remaining;
    if (expClosedSymbols.length > 0) {
      closedSymbolsByExpId[exp.id] = expClosedSymbols;
    }
    refreshExperimentStats(exp, livePrices, riskConfig);
    if (expClosedSymbols.length > 0) {
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    } else if (remaining.length > 0) {
      exp.lastAction = {
        timestamp: now,
        action: 'HOLD',
        reason: `catch-up after ${offlineHours} hours offline: Verified stops/liq/funding across missed 4h candles for ${remaining.length} open position(s).`,
        regimeAtAction: regime,
      };
    }
  }

  return { closedCount, checkedPositionsCount, closedSymbolsByExpId };
}

export function monitorExperimentPositions(
  experiments: LiveExperimentAccount[],
  livePrices: Record<string, number>,
  isRiskOff: boolean,
  currentFng: number | null,
  riskConfig: RiskConfig,
  liveFundingRates?: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }>,
  historicalFundingBySymbol?: Record<string, FundingRatePoint[]>,
  marketIntelligence?: MarketIntelligenceReport | null
): { closedCount: number; closedSymbolsByExpId: Record<string, string[]> } {
  let closedCount = 0;
  const closedSymbolsByExpId: Record<string, string[]> = {};
  const now = Date.now();
  const regime: 'RISK_ON' | 'RISK_OFF' = isRiskOff ? 'RISK_OFF' : 'RISK_ON';

  for (const exp of experiments) {
    if (exp.positions.length === 0) continue;

    // 0. Settle any newly crossed 8h perpetual funding windows before checking PnL/stops
    settleFundingForPositions(
      exp.positions,
      historicalFundingBySymbol,
      liveFundingRates,
      livePrices,
      now
    );

    // Market Intelligence Risk-Reduction Only: tighten stops on profitable positions when flagged
    if (marketIntelligence?.tightenStops) {
      for (const pos of exp.positions) {
        if (pos.isCarry) continue;
        const px = livePrices[pos.symbol] || pos.currentPrice;
        if (pos.side === 'LONG') {
          const be = Number((pos.entryPrice * 1.001).toFixed(4));
          if (px > be && pos.stopLoss < be) {
            pos.stopLoss = be;
            pos.isTrailing = true;
          }
        } else {
          const be = Number((pos.entryPrice * 0.999).toFixed(4));
          if (px < be && pos.stopLoss > be) {
            pos.stopLoss = be;
            pos.isTrailing = true;
          }
        }
      }
    }

    const isFearBuying = exp.family === 'FEAR_BUYING';
    const isGrid = exp.family === 'GRID_TRADING';
    const isCarry = exp.family === 'FUNDING_CARRY';
    const disableTimeStop = isFearBuying || isGrid || isCarry;
    const disableTargets = isFearBuying || isGrid || isCarry;
    const expClosedSymbols: string[] = [];

    // 1. Standard SL / TP1 / TP2 / Trailing / Liquidation check via shared risk manager
    const { activePositions, closedTrades } = updatePositionsState(
      exp.positions,
      livePrices,
      riskConfig,
      {
        disableTimeStop,
        disableTargets,
        nowMs: now,
      }
    );

    if (closedTrades.length > 0) {
      exp.positions = activePositions;
      for (const ct of closedTrades) {
        const finalized = closeExperimentPosition(
          exp,
          ct.position,
          ct.exitPrice,
          ct.exitReason,
          riskConfig,
          regime
        );
        closedCount++;
        expClosedSymbols.push(ct.position.symbol);
        exp.lastAction = {
          timestamp: now,
          action: ct.exitReason === 'LIQUIDATION' ? 'LIQUIDATION' : 'CLOSE',
          symbol: ct.position.symbol,
          reason: `Closed ${ct.position.symbol} (${ct.position.side}) on ${ct.exitReason} (${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)})`,
          regimeAtAction: regime,
        };
      }
    }

    // 2. Family-specific live exits (F&G exit, RS_ROTATION regime flip, Grid 1-ATR breakout, Funding Carry norm, time stop)
    const preFamilyExitCount = exp.positions.length;
    const remaining: Position[] = [];
    for (const pos of exp.positions) {
      const px = livePrices[pos.symbol] || pos.currentPrice;
      let triggerReason: string | null = null;

      if (exp.family === 'RS_ROTATION' && exp.regimeFilterEnabled && isRiskOff) {
        triggerReason = 'REGIME_RISK_OFF';
      } else if (exp.family === 'SHORT_RS_ROTATION' && exp.regimeFilterEnabled && !isRiskOff) {
        triggerReason = 'REGIME_RISK_ON';
      } else if (
        isFearBuying &&
        currentFng !== null &&
        currentFng > (exp.params.fngExitThreshold ?? 60)
      ) {
        triggerReason = 'FNG_GREED_EXIT';
      } else if (isGrid && pos.gridState) {
        updateGridPositionRungs(pos, px, px, px);
        const mult = exp.params.gridBreakoutAtrMult ?? 1.0;
        const buf = (pos.gridState.atrAtEntry || pos.atrAtEntry || px * 0.02) * mult;
        if (px < pos.gridState.lowerRange - buf || px > pos.gridState.upperRange + buf) {
          triggerReason = 'GRID_STOP_BREAKOUT';
        }
      } else if (isCarry) {
        const curFr = liveFundingRates?.[pos.symbol]?.lastFundingRate;
        const exitTh = exp.params.fundingExitThreshold ?? 0.0;
        if (typeof curFr === 'number' && curFr <= exitTh) {
          triggerReason = 'FUNDING_NORMALIZED';
        }
      } else if (
        !disableTimeStop &&
        now - pos.entryTime >= (exp.params.timeStopDays || 7) * 86400 * 1000 &&
        (pos.unrealizedPnlPercent || 0) < 1.5
      ) {
        triggerReason = 'TIME_STOP';
      }

      if (triggerReason) {
        const finalized = closeExperimentPosition(exp, pos, px, triggerReason, riskConfig, regime);
        closedCount++;
        expClosedSymbols.push(pos.symbol);
        exp.lastAction = {
          timestamp: now,
          action: 'CLOSE',
          symbol: pos.symbol,
          reason: `Closed ${pos.symbol} (${pos.side} · ${triggerReason}, PnL ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)})`,
          regimeAtAction: regime,
        };
      } else {
        remaining.push(pos);
      }
    }
    exp.positions = remaining;
    if (expClosedSymbols.length > 0) {
      closedSymbolsByExpId[exp.id] = expClosedSymbols;
    }

    refreshExperimentStats(exp, livePrices, riskConfig);
    if (closedTrades.length > 0 || remaining.length !== preFamilyExitCount) {
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    }
  }

  return { closedCount, closedSymbolsByExpId };
}

export interface LiveExperimentCycleContext {
  candles4hBySymbol: Record<string, Candle[]>;
  candles1hBySymbol?: Record<string, Candle[]>;
  livePrices: Record<string, number>;
  isRiskOff: boolean;
  currentFng: number | null;
  riskConfig: RiskConfig;
  liveFundingRates?: Record<string, { lastFundingRate: number; markPrice: number; nextFundingTime: number }>;
  historicalFundingBySymbol?: Record<string, FundingRatePoint[]>;
  marketIntelligence?: MarketIntelligenceReport | null;
}

function getLatestIndicatorSnapshot(candles: Candle[]) {
  if (!candles || candles.length < 35) return null;
  const closes = candles.map((c) => c.close);
  const last = candles.length - 1;
  const ema9 = calculateEma(closes, 9);
  const ema21 = calculateEma(closes, 21);
  const ema34 = calculateEma(closes, 34);
  const ema50 = calculateEma(closes, 50);
  const ema100 = calculateEma(closes, 100);
  const ema200 = calculateEma(closes, 200);
  const atr = calculateAtr(candles, 14);
  const rsi = calculateRSI(closes, 14);
  const adx = calculateADX(candles, 14);
  const macd = calculateMACD(closes, 12, 26, 9);
  const bb18 = calculateBollingerBands(closes, 20, 1.8);
  const bb20 = calculateBollingerBands(closes, 20, 2.0);
  const bb22 = calculateBollingerBands(closes, 20, 2.2);

  const volSlice = candles.slice(Math.max(0, last - 20), last);
  const avgVol =
    volSlice.length > 0 ? volSlice.reduce((a, b) => a + b.volume, 0) / volSlice.length : 1;

  return {
    last,
    candle: candles[last],
    price: candles[last].close,
    ema: {
      9: ema9[last],
      21: ema21[last],
      34: ema34[last],
      50: ema50[last],
      100: ema100[last],
      200: ema200[last],
    } as Record<number, number>,
    atr: atr[last] || candles[last].close * 0.02,
    rsi: rsi[last] ?? 50,
    prevRsi: rsi[Math.max(0, last - 1)] ?? 50,
    adx: adx[last] ?? 25,
    macdHist: macd.histogram[last] ?? 0,
    macdLine: macd.macdLine[last] ?? 0,
    macdSignal: macd.signalLine[last] ?? 0,
    bb: {
      1.8: {
        upper: bb18.upper[last],
        middle: bb18.middle[last],
        lower: bb18.lower[last],
      },
      2.0: {
        upper: bb20.upper[last],
        middle: bb20.middle[last],
        lower: bb20.lower[last],
        percentB: bb20.percentB[last],
        bandwidth: bb20.bandwidth[last],
        bandwidthArr: bb20.bandwidth,
      },
      2.2: {
        upper: bb22.upper[last],
        middle: bb22.middle[last],
        lower: bb22.lower[last],
      },
    },
    volRatio: avgVol > 0 ? candles[last].volume / avgVol : 1,
    candles,
  };
}

function getLiveMtfDirectionAligned(
  symbol: string,
  side: 'LONG' | 'SHORT',
  mode: MtfConfirmation | undefined,
  candles4h: Candle[],
  candles1h?: Candle[]
): boolean {
  if (!mode || mode === 'NONE') return true;
  const h4Last = candles4h[candles4h.length - 1];
  if (!h4Last) return false;
  const h4Closes = candles4h.map((c) => c.close);
  const h4Ema50 = calculateEma(h4Closes, 50)[h4Closes.length - 1];
  const h4Bull = h4Last.close > h4Ema50;
  const h4Bear = h4Last.close < h4Ema50;

  let h1Bull = h4Bull;
  let h1Bear = h4Bear;
  if (candles1h && candles1h.length >= 60) {
    const h1Closes = candles1h.map((c) => c.close);
    const e21 = calculateEma(h1Closes, 21)[h1Closes.length - 1];
    const e50 = calculateEma(h1Closes, 50)[h1Closes.length - 1];
    const px1h = h1Closes[h1Closes.length - 1];
    h1Bull = px1h > e21 && e21 > e50;
    h1Bear = px1h < e21 && e21 < e50;
  }

  // Build daily closes from 4h buckets (excluding incomplete day or using last full day)
  const dayMap = new Map<number, number>();
  for (const c of candles4h) {
    const dayBucket = Math.floor(c.time / 86400);
    dayMap.set(dayBucket, c.close);
  }
  const dayCloses = Array.from(dayMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);
  let d1Bull = h4Bull;
  let d1Bear = h4Bear;
  if (dayCloses.length >= 25) {
    const dEma20 = calculateEma(dayCloses, 20)[dayCloses.length - 1];
    const dLast = dayCloses[dayCloses.length - 1];
    d1Bull = dLast > dEma20;
    d1Bear = dLast < dEma20;
  }

  if (mode === '1H_4H') return side === 'LONG' ? h1Bull && h4Bull : h1Bear && h4Bear;
  if (mode === '4H_1D') return side === 'LONG' ? h4Bull && d1Bull : h4Bear && d1Bear;
  if (mode === 'ALL_1H_4H_1D') {
    return side === 'LONG' ? h1Bull && h4Bull && d1Bull : h1Bear && h4Bear && d1Bear;
  }
  void symbol;
  return true;
}

function resolveLiveDslValue(
  name: string,
  literal: number | undefined,
  snap: NonNullable<ReturnType<typeof getLatestIndicatorSnapshot>>,
  btcCandles: Candle[] | undefined,
  currentFng: number | null
): number | null {
  if (name === 'NUMBER') return literal ?? 0;
  switch (name) {
    case 'PRICE':
      return snap.price;
    case 'EMA_9':
      return snap.ema[9] ?? null;
    case 'EMA_21':
      return snap.ema[21] ?? null;
    case 'EMA_50':
      return snap.ema[50] ?? null;
    case 'EMA_200':
      return snap.ema[200] ?? null;
    case 'RSI_14':
      return snap.rsi;
    case 'ADX_14':
      return snap.adx;
    case 'BB_UPPER':
      return snap.bb[2.0].upper;
    case 'BB_MIDDLE':
      return snap.bb[2.0].middle;
    case 'BB_LOWER':
      return snap.bb[2.0].lower;
    case 'BB_PERCENT_B':
      return snap.bb[2.0].percentB;
    case 'BB_BANDWIDTH':
      return snap.bb[2.0].bandwidth;
    case 'MACD_HIST':
      return snap.macdHist;
    case 'MACD_LINE':
      return snap.macdLine;
    case 'MACD_SIGNAL':
      return snap.macdSignal;
    case 'VOLUME_RATIO':
      return snap.volRatio;
    case 'FNG_INDEX':
      return currentFng;
    case 'ATR_PERCENT':
      return snap.price > 0 ? (snap.atr / snap.price) * 100 : 0;
    case 'RS_30D': {
      const idx180 = Math.max(0, snap.candles.length - 181);
      const cPast = snap.candles[idx180];
      const btcNow = btcCandles?.[btcCandles.length - 1];
      const btcPast = btcCandles?.[Math.max(0, (btcCandles?.length || 1) - 181)];
      if (!cPast || !btcNow || !btcPast || cPast.close <= 0 || btcPast.close <= 0) return 0;
      const symRet = (snap.price - cPast.close) / cPast.close;
      const btcRet = (btcNow.close - btcPast.close) / btcPast.close;
      return (symRet - btcRet) * 100;
    }
    default:
      return null;
  }
}

export function evaluateExperimentCycle(
  exp: LiveExperimentAccount,
  ctx: LiveExperimentCycleContext,
  preClosedSymbols?: string[]
): void {
  const now = Date.now();
  const todayUtc = new Date(now).toISOString().slice(0, 10);
  const regime: 'RISK_ON' | 'RISK_OFF' = ctx.isRiskOff ? 'RISK_OFF' : 'RISK_ON';

  if (exp.status !== 'RUNNING') {
    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
    return;
  }

  if (exp.dailyStartDate !== todayUtc) {
    exp.dailyStartDate = todayUtc;
    exp.dailyStartEquity = exp.equity;
  }

  exp.lastCycleAt = now;
  const closedSymbolsThisCycle = new Set<string>(preClosedSymbols || []);

  // 1. Check exits, funding settlement, & mark-to-market first
  const monitorRes = monitorExperimentPositions(
    [exp],
    ctx.livePrices,
    ctx.isRiskOff,
    ctx.currentFng,
    ctx.riskConfig,
    ctx.liveFundingRates,
    ctx.historicalFundingBySymbol,
    ctx.marketIntelligence
  );
  for (const sym of monitorRes.closedSymbolsByExpId[exp.id] || []) {
    closedSymbolsThisCycle.add(sym);
  }

  // Mean-reversion BB target exit on live 4h bar (Long & Short)
  if ((exp.family === 'MEAN_REVERSION' || exp.family === 'SHORT_MEAN_REVERSION') && exp.positions.length > 0) {
    const kept: Position[] = [];
    for (const pos of exp.positions) {
      const candles = ctx.candles4hBySymbol[pos.symbol];
      const snap = candles ? getLatestIndicatorSnapshot(candles) : null;
      const livePx = ctx.livePrices[pos.symbol] || pos.currentPrice;
      const sd = (exp.params.bbStdDev as 1.8 | 2.0 | 2.2) || 2.0;
      const isShort = pos.side === 'SHORT';
      const targetPx = snap
        ? isShort
          ? exp.params.bbExitTarget === 'UPPER'
            ? snap.bb[sd]?.lower
            : snap.bb[sd]?.middle
          : exp.params.bbExitTarget === 'UPPER'
            ? snap.bb[sd]?.upper
            : snap.bb[sd]?.middle
        : null;

      const hitTarget = isShort
        ? Boolean(targetPx && livePx <= targetPx && targetPx < pos.entryPrice)
        : Boolean(targetPx && livePx >= targetPx && targetPx > pos.entryPrice);

      if (hitTarget && targetPx) {
        const finalized = closeExperimentPosition(
          exp,
          pos,
          livePx,
          'BB_TARGET',
          ctx.riskConfig,
          regime
        );
        closedSymbolsThisCycle.add(pos.symbol);
        exp.lastAction = {
          timestamp: now,
          action: 'CLOSE',
          symbol: pos.symbol,
          reason: `Closed ${pos.symbol} (${pos.side}) at BB target ($${livePx.toFixed(2)} vs $${targetPx.toFixed(2)}), PnL ${finalized.realizedPnl >= 0 ? '+' : ''}$${finalized.realizedPnl.toFixed(2)}`,
          regimeAtAction: regime,
        };
      } else {
        kept.push(pos);
      }
    }
    exp.positions = kept;
    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
  }

  // 2. Check Daily Loss Limit & Portfolio Heat hard guardrails
  const dailyLossPct =
    exp.dailyStartEquity > 0
      ? ((exp.equity - exp.dailyStartEquity) / exp.dailyStartEquity) * 100
      : 0;

  if (dailyLossPct <= -Math.abs(HARD_GUARDRAILS.DAILY_LOSS_LIMIT_PERCENT)) {
    exp.lastAction = {
      timestamp: now,
      action: 'GUARDRAIL_BLOCKED',
      reason: `Daily loss limit hit (${dailyLossPct.toFixed(2)}% <= -${HARD_GUARDRAILS.DAILY_LOSS_LIMIT_PERCENT}%). New entries paused for today.`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  const currentHeat = calculatePortfolioHeat(exp.positions, exp.equity);
  if (currentHeat >= HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT) {
    exp.lastAction = {
      timestamp: now,
      action: 'GUARDRAIL_BLOCKED',
      reason: `Portfolio open heat ${currentHeat.toFixed(2)}% >= ${HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT}% cap. Holding existing positions.`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  // 2b. Market-Intelligence Risk-Reduction-Only Guardrail
  const intel = ctx.marketIntelligence;
  if (intel?.blockNewEntries && !isMarketNeutralOrNonDirectionalFamily(exp.family)) {
    exp.lastAction = {
      timestamp: now,
      action: 'GUARDRAIL_BLOCKED',
      reason: `Market Intel Risk Guardrail (Score ${intel.riskScore}/100): BLOCK_NEW_ENTRIES active — holding ${exp.positions.length} position(s).`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }
  const intelSizeMult = Math.max(0.25, Math.min(1.0, intel?.sizeMultiplier ?? 1.0));

  // 3. Configurable Regime Filter check (Asymmetric Longs vs Shorts!)
  const shortFam = isShortFamily(exp.family);
  if (exp.regimeFilterEnabled) {
    if (!shortFam && !isMarketNeutralOrNonDirectionalFamily(exp.family) && ctx.isRiskOff) {
      exp.lastAction = {
        timestamp: now,
        action: 'REGIME_BLOCKED',
        reason: `Regime filter ON and BTC macro is RISK_OFF — Long entries blocked (${exp.positions.length} open).`,
        regimeAtAction: regime,
      };
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
      return;
    }
    if (shortFam && !ctx.isRiskOff) {
      exp.lastAction = {
        timestamp: now,
        action: 'REGIME_BLOCKED',
        reason: `Regime filter ON and BTC macro is RISK_ON — Short entries blocked until RISK_OFF (${exp.positions.length} open).`,
        regimeAtAction: regime,
      };
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
      return;
    }
  }

  const btcCandles = ctx.candles4hBySymbol['BTCUSDT'];
  const cooldownMs = 48 * 3600 * 1000;
  const params = exp.params;
  const leverage = Math.max(
    1,
    Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, params.leverage ?? (shortFam || exp.family === 'FUNDING_CARRY' ? 2 : 1))
  );

  let universe = EXPERIMENT_UNIVERSE.filter((s) => ctx.candles4hBySymbol[s]?.length >= 60);
  if (exp.family === 'FEAR_BUYING') {
    universe = universe.filter((s) => s === 'BTCUSDT' || s === 'ETHUSDT');
  } else if (exp.family === 'AI_PROPOSED' && params.customRuleSpec) {
    if (params.customRuleSpec.universe === 'BTC_ETH_ONLY') {
      universe = universe.filter((s) => s === 'BTCUSDT' || s === 'ETHUSDT');
    } else if (params.customRuleSpec.universe === 'TOP_ALTCOINS') {
      universe = universe.filter((s) => s !== 'BTCUSDT');
    }
  }

  const spotFeeRate = ctx.riskConfig.tradingFeeRate || 0.001;
  const perpFeeRate = Math.min(spotFeeRate, 0.0005);

  // --- RS_ROTATION & SHORT_RS_ROTATION ---
  if (exp.family === 'RS_ROTATION' || exp.family === 'SHORT_RS_ROTATION') {
    const isShortRot = exp.family === 'SHORT_RS_ROTATION';
    const rebalanceMs = (params.rebalanceDays || 7) * 86400 * 1000;
    const momBars = (params.momentumLookbackDays || 7) * 6;
    const topK = params.topK || (isShortRot ? 2 : 3);

    if (now - exp.lastRebalanceAt < rebalanceMs && exp.positions.length > 0) {
      exp.lastAction = {
        timestamp: now,
        action: 'HOLD',
        reason: `Holding ${exp.positions.map((p) => `${p.symbol.replace('USDT', '')}(${p.side})`).join(', ')} until next ${params.rebalanceDays || 7}d weekly rebalance.`,
        regimeAtAction: regime,
      };
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
      return;
    }

    const scored: Array<{ sym: string; retPct: number; price: number; atr: number }> = [];
    let bestObserved: { sym: string; retPct: number } | null = null;
    for (const s of universe) {
      const c = ctx.candles4hBySymbol[s];
      const livePx = ctx.livePrices[s] || c[c.length - 1].close;
      const pastIdx = Math.max(0, c.length - 1 - momBars);
      const pastPx = c[pastIdx]?.close;
      const snap = getLatestIndicatorSnapshot(c);
      if (!pastPx || !snap) continue;
      const retPct = ((livePx - pastPx) / pastPx) * 100;
      if (
        !bestObserved ||
        (isShortRot ? retPct < bestObserved.retPct : retPct > bestObserved.retPct)
      ) {
        bestObserved = { sym: s, retPct };
      }
      if (params.requirePositiveMomentum) {
        if (isShortRot && retPct >= 0) continue;
        if (!isShortRot && retPct <= 0) continue;
      }
      if (
        !getLiveMtfDirectionAligned(
          s,
          isShortRot ? 'SHORT' : 'LONG',
          params.mtfConfirmation,
          c,
          ctx.candles1hBySymbol?.[s]
        )
      ) {
        continue;
      }
      scored.push({ sym: s, retPct, price: livePx, atr: snap.atr });
    }
    scored.sort((a, b) => (isShortRot ? a.retPct - b.retPct : b.retPct - a.retPct));
    const desired = scored.slice(0, topK);

    if (desired.length === 0) {
      exp.lastAction = {
        timestamp: now,
        action: 'HOLD',
        reason: `No ${isShortRot ? 'weak negative' : 'positive'} ${params.momentumLookbackDays || 7}d momentum candidates (extreme: ${bestObserved?.sym || 'N/A'} ${bestObserved ? bestObserved.retPct.toFixed(2) : 0}%). Holding USDT.`,
        regimeAtAction: regime,
      };
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
      return;
    }

    exp.lastRebalanceAt = now;
    const desiredSyms = desired.map((d) => d.sym);
    const closedNames: string[] = [];
    const openedNames: string[] = [];

    const kept: Position[] = [];
    for (const pos of exp.positions) {
      if (!desiredSyms.includes(pos.symbol)) {
        const px = ctx.livePrices[pos.symbol] || pos.currentPrice;
        closeExperimentPosition(exp, pos, px, 'REBALANCE_ROTATION', ctx.riskConfig, regime);
        closedSymbolsThisCycle.add(pos.symbol);
        closedNames.push(pos.symbol.replace('USDT', ''));
      } else {
        kept.push(pos);
      }
    }
    exp.positions = kept;

    for (const item of desired) {
      if (closedSymbolsThisCycle.has(item.sym)) continue;
      if (exp.positions.some((p) => p.symbol === item.sym)) continue;
      if (exp.positions.length >= topK) break;
      if (exp.lastStopLossBySymbol[item.sym] && now - exp.lastStopLossBySymbol[item.sym] < cooldownMs) {
        continue;
      }

      const side: 'LONG' | 'SHORT' = isShortRot ? 'SHORT' : 'LONG';
      const effLev = isShortRot ? leverage : 1;
      const feeRate = isShortRot ? perpFeeRate : spotFeeRate;
      const atrMult = params.atrStopMultiple || 3.0;
      const stopLoss = isShortRot
        ? item.price + atrMult * item.atr
        : item.price - atrMult * item.atr;
      const sizing = calculateVolatilityPositionSize({
        equity: exp.equity,
        entryPrice: item.price,
        stopLossPrice: stopLoss,
        atr: item.atr,
        conviction: 82,
        isBtc: item.sym === 'BTCUSDT',
        activePositions: exp.positions,
        riskConfig: ctx.riskConfig,
        leverage: effLev,
      });

      const targetMaxMarginUsd =
        exp.equity * Math.min(item.sym === 'BTCUSDT' ? 0.35 : 0.25, 0.85 / topK) * intelSizeMult;
      const marginUsd = Math.min(sizing.marginUsd, targetMaxMarginUsd, exp.cashBalance * 0.94);
      const notionalUsd = marginUsd * effLev;
      const entryFee = notionalUsd * feeRate;
      if (sizing.allowed && marginUsd >= 75 && exp.cashBalance >= marginUsd + entryFee) {
        const execPrice = isShortRot ? item.price * 0.9995 : item.price * 1.0005;
        exp.cashBalance = Number((exp.cashBalance - marginUsd - entryFee).toFixed(2));
        const liqPrice = isShortRot ? calculateLiquidationPrice('SHORT', execPrice, effLev) : 0;
        const pos: Position & { regimeAtEntry?: string; regimeFilterEnabledAtEntry?: boolean } = {
          id: `epos_${exp.family.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol: item.sym,
          side,
          entryPrice: execPrice,
          currentPrice: item.price,
          amount: notionalUsd / execPrice,
          sizeUsd: Number(notionalUsd.toFixed(2)),
          marginUsd: Number(marginUsd.toFixed(2)),
          leverage: effLev,
          liquidationPrice: liqPrice,
          fundingPaid: 0,
          lastFundingSettledAt: now,
          stopLoss: Number(stopLoss.toFixed(4)),
          originalStopLoss: Number(stopLoss.toFixed(4)),
          takeProfit1: Number(
            (isShortRot ? item.price - 4.0 * item.atr : item.price + 4.0 * item.atr).toFixed(4)
          ),
          takeProfit2: Number(
            (isShortRot ? item.price - 6.0 * item.atr : item.price + 6.0 * item.atr).toFixed(4)
          ),
          isTp1Hit: false,
          isTrailing: true,
          entryTime: now,
          highestPriceSinceEntry: item.price,
          lowestPriceSinceEntry: item.price,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          atrAtEntry: item.atr,
          setupType: exp.candidateName,
          confidence: 82,
          regimeAtEntry: regime,
          regimeFilterEnabledAtEntry: exp.regimeFilterEnabled,
        };
        exp.positions.push(pos);
        openedNames.push(
          `${item.sym.replace('USDT', '')}(${isShortRot ? 'SHORT ' : ''}${item.retPct >= 0 ? '+' : ''}${item.retPct.toFixed(1)}%)`
        );
      }
    }

    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
    exp.lastAction = {
      timestamp: now,
      action:
        openedNames.length > 0 || closedNames.length > 0
          ? 'REBALANCE'
          : 'HOLD',
      symbol: desired[0]?.sym,
      reason:
        openedNames.length > 0 || closedNames.length > 0
          ? `Weekly RS rebalance (${regime}): Entered [${openedNames.join(', ') || 'None'}], Rotated out [${closedNames.join(', ') || 'None'}].`
          : `Weekly RS check (${regime}): Holding [${exp.positions.map((p) => `${p.symbol.replace('USDT', '')}:${p.side}`).join(', ')}].`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  // --- FEAR_BUYING ---
  if (exp.family === 'FEAR_BUYING') {
    const fng = ctx.currentFng;
    const fngEntry = params.fngEntryThreshold ?? 15;
    if (fng === null || fng >= fngEntry) {
      refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
      exp.lastAction = {
        timestamp: now,
        action: 'HOLD',
        reason: `Fear & Greed Index is ${fng ?? 'N/A'} (>= threshold ${fngEntry}). Waiting for extreme fear (<${fngEntry}) to scale into BTC/ETH.`,
        regimeAtAction: regime,
      };
      exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
      return;
    }

    const stepPct = ((params.stepSizePercent ?? 5) / 100) * intelSizeMult;
    const maxSteps = params.maxStepsPerCoin ?? 3;
    const opened: string[] = [];

    for (const s of universe) {
      if (closedSymbolsThisCycle.has(s)) continue;
      const coinPositions = exp.positions.filter((p) => p.symbol === s);
      if (coinPositions.length >= maxSteps) continue;
      const fourHoursMs = 4 * 3600 * 1000;
      if (coinPositions.some((p) => now - p.entryTime < fourHoursMs)) continue;
      if (exp.lastStopLossBySymbol[s] && now - exp.lastStopLossBySymbol[s] < cooldownMs) continue;

      const c = ctx.candles4hBySymbol[s];
      const snap = c ? getLatestIndicatorSnapshot(c) : null;
      const livePx = ctx.livePrices[s] || snap?.price || 0;
      if (!snap || livePx <= 0) continue;

      const currentCoinUsd = coinPositions.reduce((a, p) => a + getCollateralBase(p), 0);
      const maxCapUsd = exp.equity * (s === 'BTCUSDT' ? 0.35 : 0.25);
      const stepUsd = Math.min(exp.equity * stepPct, maxCapUsd - currentCoinUsd, exp.cashBalance * 0.96);
      const entryFee = stepUsd * spotFeeRate;

      if (stepUsd >= 100 && exp.cashBalance >= stepUsd + entryFee) {
        const stopLoss = livePx - (params.atrStopMultiple || 3.5) * snap.atr;
        const execPrice = livePx * 1.0005;
        exp.cashBalance = Number((exp.cashBalance - stepUsd - entryFee).toFixed(2));
        const pos: Position & { regimeAtEntry?: string; regimeFilterEnabledAtEntry?: boolean } = {
          id: `epos_fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol: s,
          side: 'LONG',
          entryPrice: execPrice,
          currentPrice: livePx,
          amount: stepUsd / execPrice,
          sizeUsd: Number(stepUsd.toFixed(2)),
          marginUsd: Number(stepUsd.toFixed(2)),
          leverage: 1,
          stopLoss: Number(stopLoss.toFixed(4)),
          originalStopLoss: Number(stopLoss.toFixed(4)),
          takeProfit1: 0,
          takeProfit2: 0,
          isTp1Hit: false,
          isTrailing: false,
          entryTime: now,
          highestPriceSinceEntry: livePx,
          lowestPriceSinceEntry: livePx,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          atrAtEntry: snap.atr,
          setupType: `Extreme Fear F&G=${fng}`,
          confidence: 78,
          regimeAtEntry: regime,
          regimeFilterEnabledAtEntry: exp.regimeFilterEnabled,
        };
        exp.positions.push(pos);
        opened.push(`${s.replace('USDT', '')} ($${stepUsd.toFixed(0)})`);
      }
    }

    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
    exp.lastAction = {
      timestamp: now,
      action: opened.length > 0 ? 'BUY' : 'HOLD',
      symbol: opened.length > 0 ? universe[0] : undefined,
      reason:
        opened.length > 0
          ? `F&G Index=${fng} (<${fngEntry}) triggered contrarian step buy: ${opened.join(', ')} in ${regime}.`
          : `F&G=${fng} (<${fngEntry}), holding ${exp.positions.length} open BTC/ETH step(s); next step allowed after 4h cooldown or cap/risk check.`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  // --- FUNDING_CARRY (Market-Neutral Spot LONG + Perp SHORT) ---
  if (exp.family === 'FUNDING_CARRY') {
    const entryTh = params.fundingEntryThreshold ?? 0.0001;
    const openedCarry: string[] = [];
    const diag: string[] = [];

    const rankedCarry = universe
      .map((sym) => ({
        sym,
        fr: ctx.liveFundingRates?.[sym]?.lastFundingRate ?? null,
        px: ctx.livePrices[sym] || ctx.candles4hBySymbol[sym]?.slice(-1)[0]?.close || 0,
      }))
      .filter((x) => x.px > 0)
      .sort((a, b) => (b.fr ?? -999) - (a.fr ?? -999));

    for (const item of rankedCarry) {
      if (exp.positions.length >= (params.maxPositions || 3)) break;
      if (closedSymbolsThisCycle.has(item.sym)) continue;
      if (exp.positions.some((p) => p.symbol === item.sym)) continue;
      if (item.fr === null) {
        diag.push(`${item.sym.replace('USDT', '')}: no live funding quote`);
        continue;
      }
      if (item.fr < entryTh) {
        diag.push(`${item.sym.replace('USDT', '')}: ${(item.fr * 100).toFixed(4)}%/8h (<${(entryTh * 100).toFixed(3)}%)`);
        continue;
      }

      const c = ctx.candles4hBySymbol[item.sym];
      const snap = c ? getLatestIndicatorSnapshot(c) : null;
      const legNotional = Math.min(
        exp.equity * (item.sym === 'BTCUSDT' ? 0.22 : 0.16) * intelSizeMult,
        (exp.cashBalance * 0.92) / (1 + 1 / leverage)
      );
      const totalMarginUsd = Number((legNotional + legNotional / leverage).toFixed(2));
      const entryFees = Number((legNotional * spotFeeRate + legNotional * perpFeeRate).toFixed(2));

      if (legNotional >= 150 && exp.cashBalance >= totalMarginUsd + entryFees) {
        const liqPrice = calculateLiquidationPrice('SHORT', item.px, leverage);
        const stopLoss = Number((liqPrice * 0.96).toFixed(4));
        exp.cashBalance = Number((exp.cashBalance - totalMarginUsd - entryFees).toFixed(2));
        const pos: Position & { regimeAtEntry?: string; regimeFilterEnabledAtEntry?: boolean } = {
          id: `epos_carry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol: item.sym,
          side: 'SHORT',
          isCarry: true,
          carrySpotSizeUsd: Number(legNotional.toFixed(2)),
          entryPrice: item.px,
          currentPrice: item.px,
          amount: legNotional / item.px,
          sizeUsd: Number(legNotional.toFixed(2)),
          marginUsd: totalMarginUsd,
          leverage,
          liquidationPrice: liqPrice,
          fundingPaid: 0,
          lastFundingSettledAt: now,
          stopLoss,
          originalStopLoss: stopLoss,
          takeProfit1: 0,
          takeProfit2: 0,
          isTp1Hit: false,
          isTrailing: false,
          entryTime: now,
          highestPriceSinceEntry: item.px,
          lowestPriceSinceEntry: item.px,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          atrAtEntry: snap?.atr || item.px * 0.02,
          setupType: `Delta-Neutral Carry (${(item.fr * 100).toFixed(4)}%/8h · ${leverage}x perp)`,
          confidence: 85,
          regimeAtEntry: regime,
          regimeFilterEnabledAtEntry: exp.regimeFilterEnabled,
        };
        exp.positions.push(pos);
        openedCarry.push(`${item.sym.replace('USDT', '')} ($${legNotional.toFixed(0)}/leg @ ${(item.fr * 100).toFixed(4)}%/8h)`);
      }
    }

    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
    exp.lastAction = {
      timestamp: now,
      action: openedCarry.length > 0 ? 'CARRY_OPEN' : 'HOLD',
      symbol: openedCarry.length > 0 ? exp.positions[exp.positions.length - 1]?.symbol : undefined,
      reason:
        openedCarry.length > 0
          ? `Opened Delta-Neutral Funding Carry: ${openedCarry.join('; ')} [${regime}].`
          : `Carry Scan (${exp.positions.length} open): ${diag.slice(0, 3).join(' | ') || 'Monitoring 8h Binance perp funding rates.'}`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  // --- GRID_TRADING (Auto-Range Bollinger/ATR Ranging Grid) ---
  if (exp.family === 'GRID_TRADING') {
    const openedGrids: string[] = [];
    const diag: string[] = [];
    const adxMax = params.adxMax ?? 24;
    const levelsCount = Math.max(10, Math.min(20, params.gridLevels ?? 12));
    const sd = (params.gridBandStdDev as 1.8 | 2.0 | 2.2) || 2.0;

    for (const s of universe) {
      if (exp.positions.length >= (params.maxPositions || 2)) break;
      if (closedSymbolsThisCycle.has(s)) continue;
      if (exp.positions.some((p) => p.symbol === s)) continue;
      if (exp.lastStopLossBySymbol[s] && now - exp.lastStopLossBySymbol[s] < cooldownMs) continue;

      const c = ctx.candles4hBySymbol[s];
      const snap = c ? getLatestIndicatorSnapshot(c) : null;
      if (!snap) continue;
      const livePx = ctx.livePrices[s] || snap.price;
      const bbSet = snap.bb[sd] || snap.bb[2.0];
      const lower = Math.min(bbSet.lower, livePx - 1.8 * snap.atr);
      const upper = Math.max(bbSet.upper, livePx + 1.8 * snap.atr);

      if (snap.adx < adxMax && livePx > lower && livePx < upper) {
        const buf = (params.gridBreakoutAtrMult ?? 1.0) * snap.atr;
        const stopLoss = Number((lower - buf).toFixed(4));
        const gridSpacing = (upper - lower) / (levelsCount - 1);
        const allocUsd = Math.min(
          exp.equity * (s === 'BTCUSDT' ? 0.30 : 0.22) * intelSizeMult,
          exp.cashBalance * 0.92
        );
        const entryFee = allocUsd * spotFeeRate;
        if (allocUsd >= 150 && exp.cashBalance >= allocUsd + entryFee) {
          exp.cashBalance = Number((exp.cashBalance - allocUsd - entryFee).toFixed(2));
          const initialRung = Math.max(
            0,
            Math.min(levelsCount - 2, Math.floor((livePx - lower) / Math.max(1e-8, gridSpacing)))
          );
          const gridState: GridState = {
            lowerRange: Number(lower.toFixed(4)),
            upperRange: Number(upper.toFixed(4)),
            levelsCount,
            gridSpacing: Number(gridSpacing.toFixed(6)),
            atrAtEntry: snap.atr,
            filledRungs: [initialRung],
            lastTriggeredRung: initialRung,
            gridTradesCount: 0,
            realizedGridPnl: 0,
          };
          const pos: Position & { regimeAtEntry?: string; regimeFilterEnabledAtEntry?: boolean } = {
            id: `epos_grid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            symbol: s,
            side: 'LONG',
            entryPrice: livePx,
            currentPrice: livePx,
            amount: allocUsd / livePx,
            sizeUsd: Number(allocUsd.toFixed(2)),
            marginUsd: Number(allocUsd.toFixed(2)),
            leverage: 1,
            stopLoss,
            originalStopLoss: stopLoss,
            takeProfit1: 0,
            takeProfit2: 0,
            isTp1Hit: false,
            isTrailing: false,
            entryTime: now,
            highestPriceSinceEntry: livePx,
            lowestPriceSinceEntry: livePx,
            unrealizedPnl: 0,
            unrealizedPnlPercent: 0,
            atrAtEntry: snap.atr,
            gridState,
            setupType: `${levelsCount}-Level Grid [$${lower.toFixed(2)}-$${upper.toFixed(2)}]`,
            confidence: 80,
            regimeAtEntry: regime,
            regimeFilterEnabledAtEntry: exp.regimeFilterEnabled,
          };
          exp.positions.push(pos);
          openedGrids.push(`${s.replace('USDT', '')} (${levelsCount} lvls $${lower.toFixed(1)}–$${upper.toFixed(1)})`);
        }
      } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
        diag.push(`${s.replace('USDT', '')}: ADX=${snap.adx.toFixed(1)} (need <${adxMax})`);
      }
    }

    refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
    exp.lastAction = {
      timestamp: now,
      action: openedGrids.length > 0 ? 'GRID_OPEN' : 'HOLD',
      symbol: openedGrids.length > 0 ? exp.positions[exp.positions.length - 1]?.symbol : undefined,
      reason:
        openedGrids.length > 0
          ? `Deployed Auto-Range Grid: ${openedGrids.join('; ')} [${regime}].`
          : `Grid Scan (${exp.positions.length} active): Waiting for ranging ADX<${adxMax}. ${diag.join(' | ')}`,
      regimeAtAction: regime,
    };
    exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
    return;
  }

  // --- DIRECTIONAL FAMILIES: LONG & SHORT (TREND, VOL_BREAKOUT, MEAN_REV, AI_PROPOSED) ---
  const openedList: string[] = [];
  const diagnostics: string[] = [];

  for (const s of universe) {
    if (exp.positions.length >= (params.maxPositions || 3)) break;
    if (closedSymbolsThisCycle.has(s)) continue;
    if (exp.positions.some((p) => p.symbol === s)) continue;
    if (exp.lastStopLossBySymbol[s] && now - exp.lastStopLossBySymbol[s] < cooldownMs) continue;

    const c = ctx.candles4hBySymbol[s];
    const snap = c ? getLatestIndicatorSnapshot(c) : null;
    if (!snap) continue;
    const livePx = ctx.livePrices[s] || snap.price;

    const side: 'LONG' | 'SHORT' = shortFam ? 'SHORT' : 'LONG';
    const effLev = shortFam ? leverage : 1;
    const feeRate = shortFam ? perpFeeRate : spotFeeRate;
    const atrStopMult = params.atrStopMultiple || 2.0;

    let triggered = false;
    let stopLoss =
      side === 'SHORT'
        ? livePx + atrStopMult * snap.atr
        : livePx - atrStopMult * snap.atr;
    let tp1 = side === 'SHORT' ? livePx - 3.0 * snap.atr : livePx + 3.0 * snap.atr;
    let tp2 = side === 'SHORT' ? livePx - 5.0 * snap.atr : livePx + 5.0 * snap.atr;
    let detail = '';

    if (exp.family === 'MEAN_REVERSION') {
      const sd = (params.bbStdDev as 1.8 | 2.0 | 2.2) || 2.2;
      const bbSet = snap.bb[sd] || snap.bb[2.0];
      const adxMax = params.adxMax ?? 18;
      const rsiMax = params.rsiEntry ?? 38;
      const isRanging = snap.adx < adxMax;
      const nearLower = livePx <= bbSet.lower * 1.01 || snap.candle.low <= bbSet.lower * 1.005;
      const isOversold = snap.rsi < rsiMax;
      const bullishBar = livePx >= snap.candle.open;

      if (isRanging && (nearLower || isOversold) && bullishBar) {
        triggered = true;
        tp1 = Math.max(livePx + snap.atr * 1.5, bbSet.middle);
        tp2 = Math.max(tp1 * 1.02, bbSet.upper);
        detail = `Ranging ADX=${snap.adx.toFixed(1)}<${adxMax}, RSI=${snap.rsi.toFixed(1)}, Price near BB(${sd}σ) lower`;
      } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
        diagnostics.push(`${s.replace('USDT', '')}: ADX=${snap.adx.toFixed(1)} (<${adxMax}), RSI=${snap.rsi.toFixed(1)} (<${rsiMax})`);
      }
    } else if (exp.family === 'SHORT_MEAN_REVERSION') {
      const sd = (params.bbStdDev as 1.8 | 2.0 | 2.2) || 2.0;
      const bbSet = snap.bb[sd] || snap.bb[2.0];
      const adxMax = params.adxMax ?? 24;
      const rsiMin = params.rsiEntry ?? 68;
      const isRanging = snap.adx < adxMax;
      const nearUpper = livePx >= bbSet.upper * 0.99 || snap.candle.high >= bbSet.upper * 0.995;
      const isOverbought = snap.rsi >= rsiMin;
      const bearishBar = livePx <= snap.candle.open;

      if (isRanging && (nearUpper || isOverbought) && bearishBar) {
        triggered = true;
        tp1 = Math.min(livePx - snap.atr * 1.5, bbSet.middle);
        tp2 = Math.min(tp1 * 0.98, bbSet.lower);
        detail = `Short MeanRev ADX=${snap.adx.toFixed(1)}<${adxMax}, RSI=${snap.rsi.toFixed(1)}, Rally to BB(${sd}σ) upper`;
      } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
        diagnostics.push(`${s.replace('USDT', '')}: ADX=${snap.adx.toFixed(1)} (<${adxMax}), RSI=${snap.rsi.toFixed(1)} (>=${rsiMin})`);
      }
    } else if (exp.family === 'VOLATILITY_BREAKOUT' || exp.family === 'SHORT_VOLATILITY_BREAKOUT') {
      const isShortVB = exp.family === 'SHORT_VOLATILITY_BREAKOUT';
      const lb = params.squeezeLookback ?? 60;
      const pct = params.squeezePercentile ?? 25;
      const volTh = params.volumeThreshold ?? 1.5;
      const bwArr = snap.bb[2.0].bandwidthArr;
      const start = Math.max(0, bwArr.length - 1 - lb);
      const prevBw = bwArr[bwArr.length - 2] ?? snap.bb[2.0].bandwidth;
      let le = 0;
      const countLb = Math.max(1, bwArr.length - 1 - start);
      for (let i = start; i < bwArr.length - 1; i++) {
        if (bwArr[i] <= prevBw) le++;
      }
      const percentile = (le / countLb) * 100;
      const wasSqueezed = percentile <= pct;
      const brokeOut = isShortVB
        ? livePx < snap.bb[2.0].lower && snap.volRatio > volTh && livePx <= snap.candle.open
        : livePx > snap.bb[2.0].upper && snap.volRatio > volTh && livePx >= snap.candle.open;

      if (wasSqueezed && brokeOut) {
        triggered = true;
        tp1 = isShortVB
          ? livePx - (params.tp1AtrMultiplier ?? 3.0) * snap.atr
          : livePx + (params.tp1AtrMultiplier ?? 3.0) * snap.atr;
        tp2 = isShortVB
          ? livePx - (params.tp2AtrMultiplier ?? 5.5) * snap.atr
          : livePx + (params.tp2AtrMultiplier ?? 5.5) * snap.atr;
        detail = `${isShortVB ? 'SHORT ' : ''}BB squeeze P${percentile.toFixed(0)}<=${pct} broke ${isShortVB ? 'lower' : 'upper'} band (${snap.volRatio.toFixed(2)}x vol)`;
      } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
        diagnostics.push(`${s.replace('USDT', '')}: BB-P=${percentile.toFixed(0)}% (<=${pct}%), Vol=${snap.volRatio.toFixed(2)}x (>${volTh}x)`);
      }
    } else if (exp.family === 'TREND_FOLLOWING' || exp.family === 'SHORT_TREND_FOLLOWING') {
      const isShortTf = exp.family === 'SHORT_TREND_FOLLOWING';
      const fastEma = snap.ema[params.fastEma || 13] || snap.ema[21];
      const midEma = snap.ema[params.midEma || 34] || snap.ema[50];
      const slowEma = snap.ema[params.slowEma || 200];
      const lookback = params.breakoutLookback || 20;
      const slice = c.slice(Math.max(0, c.length - 1 - lookback), c.length - 1);

      if (isShortTf) {
        const bearAligned = livePx < midEma && midEma < slowEma;
        const rallyPullback =
          snap.candle.high >= fastEma * 0.992 && livePx < fastEma && livePx <= snap.candle.open;
        const prevLow = slice.reduce((m, x) => Math.min(m, x.low), Infinity);
        const breakdown = livePx < prevLow && snap.volRatio > (params.volumeThreshold || 1.5);

        if (bearAligned && (rallyPullback || breakdown)) {
          triggered = true;
          tp1 = livePx - (params.tp1AtrMultiplier || 3.0) * snap.atr;
          tp2 = livePx - (params.tp2AtrMultiplier || 5.0) * snap.atr;
          detail = `SHORT ${rallyPullback ? 'EMA rally rejection' : `${lookback}-bar breakdown`} with EMA${params.midEma || 34}<EMA${params.slowEma || 200}`;
        } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
          diagnostics.push(`${s.replace('USDT', '')}: ${livePx < midEma ? 'Below' : 'Above'} EMA${params.midEma || 34} & ${midEma < slowEma ? 'Bear' : 'Bull'} stack`);
        }
      } else {
        const trendAligned = livePx > midEma && midEma > slowEma;
        const pullback = snap.candle.low <= fastEma * 1.008 && livePx > fastEma && livePx >= snap.candle.open;
        const prevHigh = slice.reduce((m, x) => Math.max(m, x.high), 0);
        const breakout = livePx > prevHigh && snap.volRatio > (params.volumeThreshold || 1.5);

        if (trendAligned && (pullback || breakout)) {
          triggered = true;
          tp1 = livePx + (params.tp1AtrMultiplier || 3.5) * snap.atr;
          tp2 = livePx + (params.tp2AtrMultiplier || 4.5) * snap.atr;
          detail = `${pullback ? 'EMA pullback' : `${lookback}-bar breakout`} with EMA${params.midEma}>EMA${params.slowEma}`;
        } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
          diagnostics.push(`${s.replace('USDT', '')}: ${livePx > midEma ? 'Above' : 'Below'} EMA${params.midEma} & ${midEma > slowEma ? 'Bull' : 'Bear'} stack`);
        }
      }
    } else if (exp.family === 'AI_PROPOSED' && params.customRuleSpec) {
      const spec = params.customRuleSpec;
      const evals = spec.entryConditions.map((cond) => {
        const l = resolveLiveDslValue(cond.left, cond.leftValue, snap, btcCandles, ctx.currentFng);
        const r = resolveLiveDslValue(cond.right, cond.rightValue, snap, btcCandles, ctx.currentFng);
        if (l === null || r === null) return false;
        if (cond.operator === '>') return l > r;
        if (cond.operator === '<') return l < r;
        if (cond.operator === '>=') return l >= r;
        if (cond.operator === '<=') return l <= r;
        return l > r;
      });
      const passed = spec.entryLogic === 'ALL' ? evals.every(Boolean) : evals.some(Boolean);
      if (passed) {
        triggered = true;
        stopLoss =
          spec.stopLoss.type === 'ATR'
            ? livePx - spec.stopLoss.value * snap.atr
            : livePx * (1 - spec.stopLoss.value / 100);
        tp1 = livePx + (spec.takeProfitAtr || 4.5) * snap.atr;
        tp2 = livePx + (spec.takeProfitAtr || 4.5) * 1.4 * snap.atr;
        detail = `AI JSON DSL (${spec.familyName}) conditions satisfied (${evals.filter(Boolean).length}/${evals.length})`;
      } else if (s === 'BTCUSDT' || s === 'ETHUSDT') {
        diagnostics.push(`${s.replace('USDT', '')}: ${evals.filter(Boolean).length}/${evals.length} AI rules met (Price vs EMA50=${livePx > (snap.ema[50] || 0) ? 'Above' : 'Below'}, %B=${snap.bb[2.0].percentB.toFixed(2)}, Vol=${snap.volRatio.toFixed(2)}x)`);
      }
    }

    if (
      triggered &&
      !getLiveMtfDirectionAligned(s, side, params.mtfConfirmation, c, ctx.candles1hBySymbol?.[s])
    ) {
      triggered = false;
      diagnostics.push(`${s.replace('USDT', '')}: MTF(${params.mtfConfirmation}) unaligned for ${side}`);
    }

    if (triggered) {
      const sizing = calculateVolatilityPositionSize({
        equity: exp.equity,
        entryPrice: livePx,
        stopLossPrice: stopLoss,
        atr: snap.atr,
        conviction: 80,
        isBtc: s === 'BTCUSDT',
        activePositions: exp.positions,
        riskConfig: ctx.riskConfig,
        leverage: effLev,
      });

      const marginUsd = Math.min(sizing.marginUsd * intelSizeMult, exp.cashBalance * 0.94);
      const notionalUsd = marginUsd * effLev;
      const entryFee = notionalUsd * feeRate;
      if (sizing.allowed && marginUsd >= 75 && exp.cashBalance >= marginUsd + entryFee) {
        const execPrice = side === 'SHORT' ? livePx * 0.9995 : livePx * 1.0005;
        const liqPrice = side === 'SHORT' || effLev > 1 ? calculateLiquidationPrice(side, execPrice, effLev) : 0;
        exp.cashBalance = Number((exp.cashBalance - marginUsd - entryFee).toFixed(2));
        const pos: Position & { regimeAtEntry?: string; regimeFilterEnabledAtEntry?: boolean } = {
          id: `epos_${exp.family.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol: s,
          side,
          entryPrice: execPrice,
          currentPrice: livePx,
          amount: notionalUsd / execPrice,
          sizeUsd: Number(notionalUsd.toFixed(2)),
          marginUsd: Number(marginUsd.toFixed(2)),
          leverage: effLev,
          liquidationPrice: liqPrice,
          fundingPaid: 0,
          lastFundingSettledAt: now,
          stopLoss: Number(stopLoss.toFixed(4)),
          originalStopLoss: Number(stopLoss.toFixed(4)),
          takeProfit1: Number(tp1.toFixed(4)),
          takeProfit2: Number(tp2.toFixed(4)),
          isTp1Hit: false,
          isTrailing: true,
          entryTime: now,
          highestPriceSinceEntry: livePx,
          lowestPriceSinceEntry: livePx,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          atrAtEntry: snap.atr,
          setupType: detail,
          confidence: 80,
          regimeAtEntry: regime,
          regimeFilterEnabledAtEntry: exp.regimeFilterEnabled,
        };
        exp.positions.push(pos);
        openedList.push(
          `${side} ${s.replace('USDT', '')} (${effLev}x, $${notionalUsd.toFixed(0)} notional / $${marginUsd.toFixed(0)} margin @ $${livePx.toLocaleString()} — ${detail})`
        );
      }
    }
  }

  refreshExperimentStats(exp, ctx.livePrices, ctx.riskConfig);
  exp.lastAction = {
    timestamp: now,
    action: openedList.length > 0 ? (shortFam ? 'SHORT' : 'BUY') : 'HOLD',
    symbol: openedList.length > 0 ? exp.positions[exp.positions.length - 1]?.symbol : undefined,
    reason:
      openedList.length > 0
        ? `Opened ${openedList.join('; ')} [${regime}, RegimeFilter=${exp.regimeFilterEnabled ? 'ON' : 'OFF'}].`
        : `No entry signal in ${regime} (RegimeFilter=${exp.regimeFilterEnabled ? 'ON' : 'OFF'}). ${diagnostics.slice(0, 2).join(' | ')}`,
    regimeAtAction: regime,
  };
  exp.equityCurve = [...exp.equityCurve, { time: now, equity: exp.equity }].slice(-250);
}

export function computeSupervisorExperimentStats(
  experiments: LiveExperimentAccount[]
): SupervisorExperimentStats {
  const byFamily: Record<string, SupervisorExperimentFamilyStat> = {};
  let totalClosed = 0;

  for (const exp of experiments) {
    const trades = exp.closedTrades || [];
    totalClosed += trades.length;
    const wins = trades.filter((t) => t.realizedPnl > 0).length;
    const net = trades.reduce((a, b) => a + b.realizedPnl, 0);
    const gains = trades.filter((t) => t.realizedPnl > 0).reduce((a, b) => a + b.realizedPnl, 0);
    const losses = Math.abs(
      trades.filter((t) => t.realizedPnl < 0).reduce((a, b) => a + b.realizedPnl, 0)
    );
    const regimeOnTrades = trades.filter((t) => t.regimeFilterEnabledAtEntry).length;
    const regimeOffTrades = trades.length - regimeOnTrades;

    byFamily[exp.family] = {
      family: exp.family,
      familyLabel: exp.familyLabel,
      tradesCount: trades.length,
      winRate: trades.length > 0 ? Number(((wins / trades.length) * 100).toFixed(1)) : 0,
      netPnl: Number(net.toFixed(2)),
      profitFactor: losses > 0 ? Number((gains / losses).toFixed(2)) : gains > 0 ? 99 : 0,
      expectancy: trades.length > 0 ? Number((net / trades.length).toFixed(2)) : 0,
      maxDrawdown: exp.stats.maxDrawdown,
      regimeOnTrades,
      regimeOffTrades,
    };
  }

  return {
    totalClosedExperimentTrades: totalClosed,
    lastUpdatedAt: Date.now(),
    byFamily,
  };
}
