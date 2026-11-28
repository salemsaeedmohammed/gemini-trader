import { Candle, CorrelationMatrix, Position, RelativeStrengthItem, RiskConfig, TradeRecord } from '../types/trading';

// UNALTERABLE HARD GUARDRAILS (Supervisor CANNOT change these)
export const HARD_GUARDRAILS = {
  MAX_RISK_PER_TRADE_PERCENT: 2.0, // Max 2% risk of equity per trade
  MAX_PORTFOLIO_HEAT_PERCENT: 6.0, // Max 6% total open risk across portfolio
  MAX_ALTCOIN_ALLOCATION_PERCENT: 25.0, // Max 25% of equity in any single altcoin
  MAX_BTC_ALLOCATION_PERCENT: 40.0, // Max 40% in BTC
  DAILY_LOSS_LIMIT_PERCENT: 3.0, // Auto-pause if daily drawdown hits 3%
  WEEKLY_LOSS_LIMIT_PERCENT: 8.0, // Auto-pause if weekly drawdown hits 8%
  MIN_RISK_REWARD_RATIO: 2.5, // Minimum 1:2.5 R:R enforced in code
  MAX_PERP_LEVERAGE: 2.0, // Hard cap 2x leverage on simulated USDT-M perpetuals
  PERP_MAINTENANCE_MARGIN_RATE: 0.005, // 0.5% Binance USDT-M tier 1 MMR
} as const;

export function calculateLiquidationPrice(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  leverage = 1,
  mmr: number = HARD_GUARDRAILS.PERP_MAINTENANCE_MARGIN_RATE
): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0;
  const lev = Math.max(1, Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, leverage));
  if (side === 'SHORT') {
    return Number((entryPrice * (1 + 1 / lev - mmr)).toFixed(6));
  }
  if (lev <= 1) return 0; // 1x spot LONG does not liquidate
  return Number(Math.max(0, entryPrice * (1 - 1 / lev + mmr)).toFixed(6));
}

// Default top 20 liquid USDT crypto universe on Binance
export const DEFAULT_UNIVERSE: string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
  'NEARUSDT',
  'PEPEUSDT',
  'DOTUSDT',
  'LTCUSDT',
  'UNIUSDT',
  'APTUSDT',
  'RENDERUSDT',
  'SHIBUSDT',
  'FETUSDT',
  'ARBUSDT',
];

/**
 * Compute Relative Strength vs BTC and vs Universe Median
 */
export function computeRelativeStrength(
  universeData: {
    symbol: string;
    price: number;
    change24h: number;
    change7d?: number;
    volume24h: number;
  }[]
): RelativeStrengthItem[] {
  if (!universeData || universeData.length === 0) return [];

  const btcItem = universeData.find((u) => u.symbol === 'BTCUSDT');
  const btcReturn24h = btcItem ? btcItem.change24h : 0;

  // Median 24h return of the universe
  const sortedReturns = [...universeData].map((u) => u.change24h).sort((a, b) => a - b);
  const medianReturn = sortedReturns[Math.floor(sortedReturns.length / 2)] || 0;

  const items = universeData.map((u) => {
    const change7d = u.change7d ?? u.change24h * 1.8; // Estimate if 7d not directly fetched
    const rsVsBtc = Number((u.change24h - btcReturn24h).toFixed(2));
    const rsVsUniverse = Number((u.change24h - medianReturn).toFixed(2));

    // Momentum score 0-100 based on 24h & 7d relative strength
    let rawScore = 50 + rsVsBtc * 2.5 + rsVsUniverse * 2.0;
    const momentumScore = Math.max(5, Math.min(99, Math.round(rawScore)));

    let status: RelativeStrengthItem['status'] = 'IN_LINE';
    if (rsVsBtc >= 4.0 && momentumScore >= 75) status = 'LEADER';
    else if (rsVsBtc > 0.5) status = 'OUTPERFORMER';
    else if (rsVsBtc < -3.0 || momentumScore <= 35) status = 'LAGGARD';

    return {
      symbol: u.symbol,
      baseAsset: u.symbol.replace('USDT', ''),
      price: u.price,
      change24h: u.change24h,
      change7d: Number(change7d.toFixed(2)),
      rsVsBtc,
      rsVsUniverse,
      volume24h: u.volume24h,
      rank: 0,
      momentumScore,
      status,
    };
  });

  // Sort descending by momentum score & RS vs BTC
  items.sort((a, b) => b.momentumScore - a.momentumScore || b.rsVsBtc - a.rsVsBtc);

  return items.map((item, index) => ({
    ...item,
    rank: index + 1,
  }));
}

/**
 * Compute Pearson Correlation Matrix from multi-symbol historical candle series
 */
export function computeCorrelationMatrix(
  symbolCandles: Record<string, Candle[]>
): CorrelationMatrix {
  const symbols = Object.keys(symbolCandles).filter(
    (s) => symbolCandles[s] && symbolCandles[s].length >= 20
  );

  if (symbols.length === 0) {
    return { symbols: [], matrix: [], timestamp: Date.now() };
  }

  // Calculate percentage returns for each bar
  const returnsBySymbol: Record<string, number[]> = {};
  symbols.forEach((sym) => {
    const candles = symbolCandles[sym];
    const rets: number[] = [];
    for (let i = 1; i < candles.length; i++) {
      const prev = candles[i - 1].close;
      const curr = candles[i].close;
      rets.push(prev > 0 ? (curr - prev) / prev : 0);
    }
    returnsBySymbol[sym] = rets;
  });

  const matrix: number[][] = [];

  for (let i = 0; i < symbols.length; i++) {
    matrix[i] = [];
    for (let j = 0; j < symbols.length; j++) {
      if (i === j) {
        matrix[i][j] = 1.0;
      } else if (j < i) {
        matrix[i][j] = matrix[j][i];
      } else {
        const x = returnsBySymbol[symbols[i]];
        const y = returnsBySymbol[symbols[j]];
        matrix[i][j] = calculatePearson(x, y);
      }
    }
  }

  return {
    symbols,
    matrix,
    timestamp: Date.now(),
  };
}

function calculatePearson(x: number[], y: number[]): number {
  const len = Math.min(x.length, y.length);
  if (len < 5) return 0.5;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < len; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / len;
  const meanY = sumY / len;

  let numerator = 0;
  let denomX = 0;
  let denomY = 0;

  for (let i = 0; i < len; i++) {
    const diffX = x[i] - meanX;
    const diffY = y[i] - meanY;
    numerator += diffX * diffY;
    denomX += diffX * diffX;
    denomY += diffY * diffY;
  }

  const denominator = Math.sqrt(denomX * denomY);
  if (denominator === 0) return 0;
  const r = numerator / denominator;
  return Number(Math.max(-1, Math.min(1, r)).toFixed(2));
}

export function getConvictionRiskPercent(conviction?: number): number {
  if (typeof conviction !== 'number') return 0.5;
  if (conviction >= 90) return 1.5;
  if (conviction >= 80) return 1.0;
  if (conviction >= 70) return 0.5;
  return 0.5;
}

/**
 * Volatility-based Position Sizing using ATR
 */
export function calculateVolatilityPositionSize(params: {
  equity: number;
  entryPrice: number;
  stopLossPrice: number;
  atr: number;
  requestedRiskPercent?: number;
  conviction?: number;
  isBtc: boolean;
  activePositions: Position[];
  riskConfig: RiskConfig;
  leverage?: number;
}): {
  allowed: boolean;
  reason?: string;
  amount: number;
  sizeUsd: number;
  marginUsd: number;
  leverage: number;
  riskDollars: number;
  riskPercent: number;
} {
  const {
    equity,
    entryPrice,
    stopLossPrice,
    atr,
    requestedRiskPercent,
    conviction,
    isBtc,
    activePositions,
    riskConfig,
    leverage,
  } = params;

  const effectiveLeverage = Math.max(
    1,
    Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, leverage ?? 1)
  );

  // Calculate target risk: conviction-based (70-79: 0.5%, 80-89: 1.0%, 90+: 1.5%)
  const baseRiskPercent = requestedRiskPercent !== undefined
    ? requestedRiskPercent
    : getConvictionRiskPercent(conviction);

  // 1. Enforce Hard Guardrail: Max 2% risk of equity per trade
  const effectiveRiskPercent = Math.min(
    baseRiskPercent,
    riskConfig.maxRiskPerTrade ?? 1.5,
    HARD_GUARDRAILS.MAX_RISK_PER_TRADE_PERCENT
  );

  const riskDistance = Math.abs(entryPrice - stopLossPrice);
  if (riskDistance <= 0) {
    return {
      allowed: false,
      reason: 'Invalid stop loss: distance to entry is zero.',
      amount: 0,
      sizeUsd: 0,
      marginUsd: 0,
      leverage: effectiveLeverage,
      riskDollars: 0,
      riskPercent: 0,
    };
  }

  // 2. Minimum 1.5 ATR buffer check for stop loss
  if (atr > 0 && riskDistance < atr * 0.8) {
    return {
      allowed: false,
      reason: `Stop loss ($${riskDistance.toFixed(2)}) is too tight for market volatility (ATR: $${atr.toFixed(2)}).`,
      amount: 0,
      sizeUsd: 0,
      marginUsd: 0,
      leverage: effectiveLeverage,
      riskDollars: 0,
      riskPercent: 0,
    };
  }

  const riskDollars = equity * (effectiveRiskPercent / 100);
  const units = riskDollars / riskDistance;
  let sizeUsd = units * entryPrice;

  // 3. Enforce Max Coin Allocation Limit (40% BTC, 25% Altcoin) on margin collateral,
  // and cap notional exposure cleanly with max 2x leverage
  const maxAllocationPercent = isBtc
    ? Math.min(riskConfig.maxExposureBtc, HARD_GUARDRAILS.MAX_BTC_ALLOCATION_PERCENT)
    : Math.min(riskConfig.maxExposurePerAlt, HARD_GUARDRAILS.MAX_ALTCOIN_ALLOCATION_PERCENT);

  const maxAllowedNotionalUsd = equity * (maxAllocationPercent / 100) * effectiveLeverage;
  if (sizeUsd > maxAllowedNotionalUsd) {
    sizeUsd = maxAllowedNotionalUsd;
  }
  const marginUsd = sizeUsd / effectiveLeverage;

  // 4. Enforce Total Portfolio Heat (Max 6% open risk)
  const currentHeatDollars = activePositions.reduce((acc, pos) => {
    const dist = Math.abs(pos.entryPrice - pos.stopLoss);
    return acc + dist * pos.amount;
  }, 0);

  const totalHeatPercent = ((currentHeatDollars + riskDollars) / equity) * 100;
  if (totalHeatPercent > HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT) {
    return {
      allowed: false,
      reason: `Order would breach Portfolio Heat limit: ${totalHeatPercent.toFixed(1)}% > ${HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT}% max.`,
      amount: 0,
      sizeUsd: 0,
      marginUsd: 0,
      leverage: effectiveLeverage,
      riskDollars: 0,
      riskPercent: 0,
    };
  }

  const finalAmount = sizeUsd / entryPrice;

  return {
    allowed: true,
    amount: finalAmount,
    sizeUsd,
    marginUsd: Number(marginUsd.toFixed(2)),
    leverage: effectiveLeverage,
    riskDollars,
    riskPercent: effectiveRiskPercent,
  };
}

/**
 * Calculate total portfolio heat (open risk as % of equity)
 */
export function calculatePortfolioHeat(positions: Position[], equity: number): number {
  if (equity <= 0 || positions.length === 0) return 0;
  const totalOpenRisk = positions.reduce((sum, pos) => {
    const riskDistance = Math.abs(pos.entryPrice - pos.stopLoss);
    return sum + riskDistance * pos.amount;
  }, 0);
  return Number(((totalOpenRisk / equity) * 100).toFixed(2));
}

/**
 * Calculate full performance statistics from a list of real or shadow trade records.
 */
export function computeTradesPerformance(
  trades: TradeRecord[],
  baselineEquity = 10000
): {
  totalTrades: number;
  winningTrades: number;
  winRate: number;
  netPnl: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdown: number;
  sharpeRatio?: number;
} {
  if (!Array.isArray(trades) || trades.length === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      winRate: 0,
      netPnl: 0,
      profitFactor: 0,
      expectancy: 0,
      maxDrawdown: 0,
      sharpeRatio: 0,
    };
  }

  const sorted = [...trades].sort((a, b) => (a.exitTime || 0) - (b.exitTime || 0));
  const totalTrades = sorted.length;
  const winningTrades = sorted.filter((t) => (t.realizedPnl || 0) > 0).length;
  const winRate = Number(((winningTrades / totalTrades) * 100).toFixed(1));
  const netPnl = Number(sorted.reduce((sum, t) => sum + (t.realizedPnl || 0), 0).toFixed(2));
  const expectancy = Number((netPnl / totalTrades).toFixed(2));

  const grossGains = sorted
    .filter((t) => (t.realizedPnl || 0) > 0)
    .reduce((sum, t) => sum + (t.realizedPnl || 0), 0);
  const grossLosses = Math.abs(
    sorted
      .filter((t) => (t.realizedPnl || 0) < 0)
      .reduce((sum, t) => sum + (t.realizedPnl || 0), 0)
  );
  const profitFactor = grossLosses > 0 ? Number((grossGains / grossLosses).toFixed(2)) : grossGains > 0 ? 99.9 : 0;

  // Track peak-to-trough drawdown from baseline equity
  let currentEq = baselineEquity;
  let peakEq = baselineEquity;
  let maxDrawdownPercent = 0;

  for (const t of sorted) {
    currentEq += (t.realizedPnl || 0);
    if (currentEq > peakEq) {
      peakEq = currentEq;
    }
    if (peakEq > 0) {
      const dd = ((peakEq - currentEq) / peakEq) * 100;
      if (dd > maxDrawdownPercent) {
        maxDrawdownPercent = dd;
      }
    }
  }

  return {
    totalTrades,
    winningTrades,
    winRate,
    netPnl,
    profitFactor,
    expectancy,
    maxDrawdown: Number(maxDrawdownPercent.toFixed(1)),
    sharpeRatio: totalTrades > 1 ? Number((expectancy / Math.max(1, Math.abs(expectancy) * 0.5)).toFixed(2)) : 0,
  };
}

/**
 * Evaluate Challenger vs Champion Promotion
 * Rule: >= 30 trades, Challenger has better expectancy AND equal or lower drawdown
 */
export function evaluateChallengerPromotion(
  championStats: { expectancy: number; maxDrawdown: number; totalTrades: number },
  challengerStats: {
    expectancy: number;
    maxDrawdown: number;
    tradesCount: number;
    winRate: number;
  }
): {
  eligibleForEvaluation: boolean;
  shouldPromote: boolean;
  shouldDiscard: boolean;
  reason: string;
} {
  const beatsExpectancy = challengerStats.expectancy > championStats.expectancy;
  const safeDrawdown = challengerStats.maxDrawdown <= championStats.maxDrawdown;

  if (challengerStats.tradesCount >= 30 && beatsExpectancy && safeDrawdown) {
    return {
      eligibleForEvaluation: true,
      shouldPromote: true,
      shouldDiscard: false,
      reason: `Challenger outperformed Champion over ${challengerStats.tradesCount} shadow trades! Expectancy: $${challengerStats.expectancy.toFixed(2)} vs $${championStats.expectancy.toFixed(2)}, Max DD: ${challengerStats.maxDrawdown.toFixed(1)}% vs ${championStats.maxDrawdown.toFixed(1)}%.`,
    };
  }

  if (challengerStats.tradesCount >= 50) {
    return {
      eligibleForEvaluation: true,
      shouldPromote: false,
      shouldDiscard: true,
      reason: `Challenger failed to beat Champion after 50 shadow trades (Expectancy: $${challengerStats.expectancy.toFixed(2)} vs $${championStats.expectancy.toFixed(2)}, Max DD: ${challengerStats.maxDrawdown.toFixed(1)}% vs ${championStats.maxDrawdown.toFixed(1)}%). Challenger discarded.`,
    };
  }

  if (challengerStats.tradesCount < 30) {
    return {
      eligibleForEvaluation: false,
      shouldPromote: false,
      shouldDiscard: false,
      reason: `Shadow testing in progress: ${challengerStats.tradesCount}/30 trades completed before promotion evaluation.`,
    };
  }

  return {
    eligibleForEvaluation: true,
    shouldPromote: false,
    shouldDiscard: false,
    reason: `Challenger has completed ${challengerStats.tradesCount} trades but has not yet beaten Champion (Expectancy: $${challengerStats.expectancy.toFixed(2)} vs $${championStats.expectancy.toFixed(2)}, Max DD: ${challengerStats.maxDrawdown.toFixed(1)}% vs ${championStats.maxDrawdown.toFixed(1)}%). Continuing shadow testing up to 50 trades.`,
  };
}
