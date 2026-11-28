import { AIDecision, ExitReason, Position, RiskConfig, TradeRecord } from '../types/trading';

export interface ValidationResult {
  approved: boolean;
  reason?: string;
  calculatedAmount?: number;
  calculatedSizeUsd?: number;
  actualRiskDollars?: number;
  riskRewardRatio?: number;
}

/**
 * Hard-coded guardrails that Gemini cannot override.
 */
export function validateTradeProposal(
  decision: AIDecision,
  equity: number,
  currentPositions: Position[],
  riskConfig: RiskConfig,
  dailyPnlPercent: number,
  weeklyPnlPercent: number
): ValidationResult {
  // 1. Only process actionable BUY / SELL proposals
  if (decision.action !== 'BUY' && decision.action !== 'SELL') {
    return { approved: false, reason: 'Action is HOLD or CLOSE; no new position needed.' };
  }

  // 2. Daily & Weekly Loss Limits check (bot auto-pause condition)
  if (dailyPnlPercent <= -Math.abs(riskConfig.dailyLossLimitPercent)) {
    return {
      approved: false,
      reason: `Daily loss limit breached (${dailyPnlPercent.toFixed(2)}% <= -${riskConfig.dailyLossLimitPercent}%). Bot locked to preserve capital.`,
    };
  }

  if (weeklyPnlPercent <= -Math.abs(riskConfig.weeklyLossLimitPercent)) {
    return {
      approved: false,
      reason: `Weekly loss limit breached (${weeklyPnlPercent.toFixed(2)}% <= -${riskConfig.weeklyLossLimitPercent}%). Bot auto-paused.`,
    };
  }

  // 3. Minimum AI Confidence threshold
  if (decision.confidence < riskConfig.minConfidenceToTrade) {
    return {
      approved: false,
      reason: `Confidence score ${decision.confidence}% is below required threshold of ${riskConfig.minConfidenceToTrade}%.`,
    };
  }

  // 4. Maximum Open Positions (default: max 3)
  if (currentPositions.length >= riskConfig.maxPositions) {
    return {
      approved: false,
      reason: `Maximum concurrent open positions reached (${currentPositions.length}/${riskConfig.maxPositions}).`,
    };
  }

  // 5. Duplicate Position Check: Don't open duplicate on same coin
  if (currentPositions.some((p) => p.symbol === decision.symbol)) {
    return {
      approved: false,
      reason: `Active position for ${decision.symbol} already exists. Averaging down or pyramiding prohibited.`,
    };
  }

  // 6. Stop Loss & Take Profit Mandatory Verification
  if (!decision.stopLoss || decision.stopLoss <= 0) {
    return { approved: false, reason: 'Trade rejected: Every trade must have a mandatory valid Stop Loss.' };
  }

  if (!decision.takeProfit1 || decision.takeProfit1 <= 0) {
    return { approved: false, reason: 'Trade rejected: Take Profit 1 must be defined.' };
  }

  const isBuy = decision.action === 'BUY';

  if (isBuy) {
    if (decision.stopLoss >= decision.entryPrice) {
      return { approved: false, reason: 'Invalid BUY geometry: Stop loss must be below entry price.' };
    }
    if (decision.takeProfit1 <= decision.entryPrice) {
      return { approved: false, reason: 'Invalid BUY geometry: Take profit 1 must be above entry price.' };
    }
  } else {
    // SELL / SHORT
    if (decision.stopLoss <= decision.entryPrice) {
      return { approved: false, reason: 'Invalid SELL geometry: Stop loss must be above entry price.' };
    }
    if (decision.takeProfit1 >= decision.entryPrice) {
      return { approved: false, reason: 'Invalid SELL geometry: Take profit 1 must be below entry price.' };
    }
  }

  // 7. Risk / Reward Ratio verification (minimum 1:2 R:R)
  const riskDistance = Math.abs(decision.entryPrice - decision.stopLoss);
  const rewardDistance = Math.abs(decision.takeProfit1 - decision.entryPrice);
  const rrRatio = rewardDistance / riskDistance;

  if (rrRatio < 1.95) {
    return {
      approved: false,
      reason: `Insufficient Risk/Reward ratio (${rrRatio.toFixed(2)}:1). Hard requirement is at least 2:1.`,
      riskRewardRatio: Number(rrRatio.toFixed(2)),
    };
  }

  // 8. Position Sizing: strictly derived from max risk percent (default 1%, max 3%)
  const cappedRiskPercent = Math.min(Math.max(riskConfig.maxRiskPerTrade, 0.2), 3.0);
  const dollarRiskBudget = equity * (cappedRiskPercent / 100);

  // Units = dollarRiskBudget / riskDistance
  let units = dollarRiskBudget / riskDistance;
  let sizeUsd = units * decision.entryPrice;

  // Max allocation in one coin (max 25% altcoin / 40% BTC)
  const isBtc = decision.symbol?.startsWith('BTC');
  const coinCap = isBtc ? riskConfig.maxExposureBtc ?? 35 : riskConfig.maxExposurePerAlt ?? riskConfig.maxExposurePerCoin ?? 20;
  const maxAllowedUsd = equity * (coinCap / 100);
  if (sizeUsd > maxAllowedUsd) {
    sizeUsd = maxAllowedUsd;
    units = sizeUsd / decision.entryPrice;
  }

  // Minimum trade size check (e.g. $10)
  if (sizeUsd < 10) {
    return { approved: false, reason: 'Calculated position size is under minimum viable order ($10).' };
  }

  return {
    approved: true,
    calculatedAmount: units,
    calculatedSizeUsd: Number(sizeUsd.toFixed(2)),
    actualRiskDollars: Number(dollarRiskBudget.toFixed(2)),
    riskRewardRatio: Number(rrRatio.toFixed(2)),
  };
}

/**
 * Updates positions based on live prices:
 * - Checks TP1, TP2, Stop Loss
 * - Adjusts trailing stops & breakeven after TP1 is hit
 */
export function updatePositionsState(
  positions: Position[],
  currentPrices: Record<string, number>,
  riskConfig: RiskConfig,
  options?: { disableTimeStop?: boolean; disableTargets?: boolean; nowMs?: number }
): {
  activePositions: Position[];
  closedTrades: { position: Position; exitPrice: number; exitReason: ExitReason }[];
} {
  const activePositions: Position[] = [];
  const closedTrades: { position: Position; exitPrice: number; exitReason: ExitReason }[] = [];
  const now = options?.nowMs ?? Date.now();
  const disableTimeStop = Boolean(options?.disableTimeStop);
  const disableTargets = Boolean(options?.disableTargets);

  for (const pos of positions) {
    const currentPrice = currentPrices[pos.symbol] || pos.currentPrice;
    const isLong = pos.side === 'LONG';

    // Track extremes since entry
    const highest = Math.max(pos.highestPriceSinceEntry, currentPrice);
    const lowest = Math.min(pos.lowestPriceSinceEntry, currentPrice);

    // Calculate current unrealized PnL
    const priceDelta = pos.isCarry ? 0 : isLong ? currentPrice - pos.entryPrice : pos.entryPrice - currentPrice;
    const unrealizedPnl = priceDelta * pos.amount + (pos.fundingPaid || 0) + (pos.gridState?.realizedGridPnl || 0);
    const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
    const unrealizedPnlPercent = marginBase > 0 ? (unrealizedPnl / marginBase) * 100 : 0;

    let stopLoss = pos.stopLoss;
    let isTp1Hit = pos.isTp1Hit;
    let isTrailing = pos.isTrailing;

    // 0. Check Perpetual Maintenance Margin Liquidation first
    const liqTriggered =
      Boolean(pos.liquidationPrice && pos.liquidationPrice > 0) &&
      (isLong ? currentPrice <= pos.liquidationPrice! : currentPrice >= pos.liquidationPrice!);

    if (liqTriggered) {
      closedTrades.push({
        position: {
          ...pos,
          currentPrice,
          stopLoss,
          isTp1Hit,
          isTrailing,
          highestPriceSinceEntry: highest,
          lowestPriceSinceEntry: lowest,
          unrealizedPnl,
          unrealizedPnlPercent,
        },
        exitPrice: pos.liquidationPrice!,
        exitReason: 'LIQUIDATION',
      });
      continue;
    }

    // Carry positions are delta-neutral and managed via funding normalization / liquidation checks only
    if (pos.isCarry) {
      activePositions.push({
        ...pos,
        currentPrice,
        stopLoss,
        isTp1Hit,
        isTrailing,
        highestPriceSinceEntry: highest,
        lowestPriceSinceEntry: lowest,
        unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
        unrealizedPnlPercent: Number(unrealizedPnlPercent.toFixed(2)),
      });
      continue;
    }

    // Check TP1 hit (only when a valid target > 0 is configured and targets are enabled)
    const tp1Triggered =
      !disableTargets &&
      pos.takeProfit1 > 0 &&
      (isLong ? currentPrice >= pos.takeProfit1 : currentPrice <= pos.takeProfit1);
    if (tp1Triggered && !isTp1Hit) {
      isTp1Hit = true;
      isTrailing = true;

      // Move Stop Loss to Breakeven (+ 0.1% to cover entry & exit fees)
      if (riskConfig.breakEvenAfterTp1) {
        stopLoss = isLong ? pos.entryPrice * 1.001 : pos.entryPrice * 0.999;
      }
    }

    // Trailing stop ratchet logic after TP1: trail by 2 x ATR (or original riskUnit)
    if (isTrailing && riskConfig.trailingStopEnabled) {
      const riskUnit = (pos.atrAtEntry && pos.atrAtEntry > 0) ? 2 * pos.atrAtEntry : Math.abs(pos.entryPrice - pos.originalStopLoss);
      if (isLong) {
        const potentialStop = highest - riskUnit;
        if (potentialStop > stopLoss) {
          stopLoss = potentialStop;
        }
      } else {
        const potentialStop = lowest + riskUnit;
        if (potentialStop < stopLoss) {
          stopLoss = potentialStop;
        }
      }
    }

    // Check Exit Conditions
    let exitReason: ExitReason | null = null;
    let exitPrice = currentPrice;

    if (isLong) {
      // Hit Stop Loss
      if (currentPrice <= stopLoss) {
        exitPrice = stopLoss;
        exitReason = isTrailing
          ? stopLoss >= pos.entryPrice
            ? 'BREAKEVEN'
            : 'TRAILING_STOP'
          : 'STOP_LOSS';
      }
      // Hit TP2 (Full Target Reached)
      else if (!disableTargets && pos.takeProfit2 > 0 && currentPrice >= pos.takeProfit2) {
        exitPrice = pos.takeProfit2;
        exitReason = 'TP2';
      }
      // 5-day Time Stop: exit if trade is not +1R after 5 days (disabled for strategies like FEAR_BUYING, GRID_TRADING, FUNDING_CARRY)
      else if (!disableTimeStop && pos.entryTime && now - pos.entryTime >= 5 * 24 * 3600 * 1000) {
        const riskUnit = (pos.atrAtEntry && pos.atrAtEntry > 0) ? 2 * pos.atrAtEntry : Math.abs(pos.entryPrice - pos.originalStopLoss);
        const currentR = riskUnit > 0 ? (currentPrice - pos.entryPrice) / riskUnit : 0;
        if (currentR < 1.0) {
          exitPrice = currentPrice;
          exitReason = 'TIME_STOP_5D';
        }
      }
    } else {
      // Short: Hit Stop Loss
      if (currentPrice >= stopLoss) {
        exitPrice = stopLoss;
        exitReason = isTrailing
          ? stopLoss <= pos.entryPrice
            ? 'BREAKEVEN'
            : 'TRAILING_STOP'
          : 'STOP_LOSS';
      }
      // Hit TP2
      else if (!disableTargets && pos.takeProfit2 > 0 && currentPrice <= pos.takeProfit2) {
        exitPrice = pos.takeProfit2;
        exitReason = 'TP2';
      }
      // 5-day Time Stop
      else if (!disableTimeStop && pos.entryTime && now - pos.entryTime >= 5 * 24 * 3600 * 1000) {
        const riskUnit = (pos.atrAtEntry && pos.atrAtEntry > 0) ? 2 * pos.atrAtEntry : Math.abs(pos.entryPrice - pos.originalStopLoss);
        const currentR = riskUnit > 0 ? (pos.entryPrice - currentPrice) / riskUnit : 0;
        if (currentR < 1.0) {
          exitPrice = currentPrice;
          exitReason = 'TIME_STOP_5D';
        }
      }
    }

    if (exitReason) {
      closedTrades.push({
        position: {
          ...pos,
          currentPrice,
          stopLoss,
          isTp1Hit,
          isTrailing,
          highestPriceSinceEntry: highest,
          lowestPriceSinceEntry: lowest,
          unrealizedPnl,
          unrealizedPnlPercent,
        },
        exitPrice,
        exitReason,
      });
    } else {
      activePositions.push({
        ...pos,
        currentPrice,
        stopLoss,
        isTp1Hit,
        isTrailing,
        highestPriceSinceEntry: highest,
        lowestPriceSinceEntry: lowest,
        unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
        unrealizedPnlPercent: Number(unrealizedPnlPercent.toFixed(2)),
      });
    }
  }

  return { activePositions, closedTrades };
}

export interface CandleReplayResult {
  closed: boolean;
  position: Position;
  exitPrice?: number;
  exitReason?: ExitReason;
  exitTimeMs?: number;
}

/**
 * Replays missed 4h historical candles against an open position after server downtime.
 * Checks candle lows/highs chronologically for stop-loss, TP1/trailing, TP2, and optional time stop.
 */
export function replayPositionAgainstCandles(
  pos: Position,
  candles4h: Array<{ time: number; open: number; high: number; low: number; close: number }>,
  riskConfig: RiskConfig,
  options?: {
    disableTimeStop?: boolean;
    disableTargets?: boolean;
    customCandleExit?: (
      p: Position,
      candle: { time: number; open: number; high: number; low: number; close: number }
    ) => { exitPrice: number; exitReason: ExitReason } | null;
  }
): CandleReplayResult {
  const isLong = pos.side === 'LONG';
  const disableTimeStop = Boolean(options?.disableTimeStop);
  const disableTargets = Boolean(options?.disableTargets);

  let currentPos: Position = { ...pos };

  for (const c of candles4h) {
    const candleEndMs = (c.time + 4 * 3600) * 1000;
    let stopLoss = currentPos.stopLoss;
    let isTp1Hit = currentPos.isTp1Hit;
    let isTrailing = currentPos.isTrailing;
    const highest = Math.max(currentPos.highestPriceSinceEntry, c.high);
    const lowest = Math.min(currentPos.lowestPriceSinceEntry, c.low);

    // 0. Check Liquidation Price intrabar (Conservative check before stop if gap occurs)
    if (
      currentPos.liquidationPrice &&
      currentPos.liquidationPrice > 0 &&
      (isLong ? c.low <= currentPos.liquidationPrice : c.high >= currentPos.liquidationPrice)
    ) {
      return {
        closed: true,
        position: {
          ...currentPos,
          currentPrice: c.close,
          highestPriceSinceEntry: highest,
          lowestPriceSinceEntry: lowest,
        },
        exitPrice: currentPos.liquidationPrice,
        exitReason: 'LIQUIDATION',
        exitTimeMs: candleEndMs,
      };
    }

    // 1. Conservative check: did stop loss get hit during this 4h candle?
    if (!currentPos.isCarry && (isLong ? c.low <= stopLoss : c.high >= stopLoss)) {
      const reason: ExitReason = isTrailing
        ? (isLong ? stopLoss >= currentPos.entryPrice : stopLoss <= currentPos.entryPrice)
          ? 'BREAKEVEN'
          : 'TRAILING_STOP'
        : 'STOP_LOSS';
      return {
        closed: true,
        position: {
          ...currentPos,
          currentPrice: c.close,
          highestPriceSinceEntry: highest,
          lowestPriceSinceEntry: lowest,
        },
        exitPrice: stopLoss,
        exitReason: reason,
        exitTimeMs: candleEndMs,
      };
    }

    // 2. Family/custom per-candle check (e.g., F&G > 60, grid 1-ATR breakout, carry funding norm)
    if (options?.customCandleExit) {
      const custom = options.customCandleExit(currentPos, c);
      if (custom) {
        return {
          closed: true,
          position: {
            ...currentPos,
            currentPrice: c.close,
            highestPriceSinceEntry: highest,
            lowestPriceSinceEntry: lowest,
          },
          exitPrice: custom.exitPrice,
          exitReason: custom.exitReason,
          exitTimeMs: candleEndMs,
        };
      }
    }

    if (currentPos.isCarry) {
      currentPos = {
        ...currentPos,
        currentPrice: c.close,
        highestPriceSinceEntry: highest,
        lowestPriceSinceEntry: lowest,
      };
      continue;
    }

    // 3. TP1 -> Breakeven + Trailing ratchet
    if (
      !disableTargets &&
      currentPos.takeProfit1 > 0 &&
      !isTp1Hit &&
      (isLong ? c.high >= currentPos.takeProfit1 : c.low <= currentPos.takeProfit1)
    ) {
      isTp1Hit = true;
      isTrailing = true;
      if (riskConfig.breakEvenAfterTp1) {
        stopLoss = isLong ? currentPos.entryPrice * 1.001 : currentPos.entryPrice * 0.999;
      }
    }

    if (isTrailing && riskConfig.trailingStopEnabled) {
      const riskUnit =
        currentPos.atrAtEntry && currentPos.atrAtEntry > 0
          ? 2 * currentPos.atrAtEntry
          : Math.abs(currentPos.entryPrice - currentPos.originalStopLoss);
      if (isLong) {
        const potentialStop = highest - riskUnit;
        if (potentialStop > stopLoss) stopLoss = potentialStop;
      } else {
        const potentialStop = lowest + riskUnit;
        if (potentialStop < stopLoss) stopLoss = potentialStop;
      }
    }

    // 4. TP2 target check
    if (
      !disableTargets &&
      currentPos.takeProfit2 > 0 &&
      (isLong ? c.high >= currentPos.takeProfit2 : c.low <= currentPos.takeProfit2)
    ) {
      return {
        closed: true,
        position: {
          ...currentPos,
          currentPrice: c.close,
          stopLoss,
          isTp1Hit,
          isTrailing,
          highestPriceSinceEntry: highest,
          lowestPriceSinceEntry: lowest,
        },
        exitPrice: currentPos.takeProfit2,
        exitReason: 'TP2',
        exitTimeMs: candleEndMs,
      };
    }

    // 5. 5-day time stop check (when enabled)
    if (!disableTimeStop && currentPos.entryTime && candleEndMs - currentPos.entryTime >= 5 * 24 * 3600 * 1000) {
      const riskUnit =
        currentPos.atrAtEntry && currentPos.atrAtEntry > 0
          ? 2 * currentPos.atrAtEntry
          : Math.abs(currentPos.entryPrice - currentPos.originalStopLoss);
      const currentR = riskUnit > 0
        ? (isLong ? c.close - currentPos.entryPrice : currentPos.entryPrice - c.close) / riskUnit
        : 0;
      if (currentR < 1.0) {
        return {
          closed: true,
          position: {
            ...currentPos,
            currentPrice: c.close,
            stopLoss,
            isTp1Hit,
            isTrailing,
            highestPriceSinceEntry: highest,
            lowestPriceSinceEntry: lowest,
          },
          exitPrice: c.close,
          exitReason: 'TIME_STOP_5D',
          exitTimeMs: candleEndMs,
        };
      }
    }

    currentPos = {
      ...currentPos,
      currentPrice: c.close,
      stopLoss,
      isTp1Hit,
      isTrailing,
      highestPriceSinceEntry: highest,
      lowestPriceSinceEntry: lowest,
    };
  }

  return { closed: false, position: currentPos };
}

/**
 * Calculates finalized TradeRecord from a closed position with fee and slippage modeling
 */
export function finalizeClosedTrade(
  pos: Position,
  exitPrice: number,
  exitReason: ExitReason,
  riskConfig: RiskConfig,
  exitTimeMs?: number
): TradeRecord {
  const isLong = pos.side === 'LONG';
  const marginBase = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;

  // For Funding Carry (spot LONG + equal perp SHORT), spot/perp price deltas cancel out (~0)
  // while fees apply across both legs (spot 0.1% + perp 0.05% taker avg -> modeled using riskConfig.tradingFeeRate on both legs).
  const spotLegSize = pos.isCarry ? (pos.carrySpotSizeUsd ?? pos.sizeUsd) : 0;
  const perpFeeRate = pos.leverage && pos.leverage > 1 ? Math.min(riskConfig.tradingFeeRate, 0.0005) : riskConfig.tradingFeeRate;
  const singleLegVolume = pos.sizeUsd + pos.amount * exitPrice;
  const fees = pos.isCarry
    ? singleLegVolume * perpFeeRate + spotLegSize * 2 * riskConfig.tradingFeeRate
    : singleLegVolume * (pos.side === 'SHORT' || (pos.leverage && pos.leverage > 1) ? perpFeeRate : riskConfig.tradingFeeRate);

  const rawPnl = pos.isCarry
    ? 0
    : isLong
      ? (exitPrice - pos.entryPrice) * pos.amount
      : (pos.entryPrice - exitPrice) * pos.amount;

  const fundingPnl = pos.fundingPaid || 0;
  const gridRealizedPnl = pos.gridState?.realizedGridPnl || 0;
  let netPnl = rawPnl - fees + fundingPnl + gridRealizedPnl;

  if (exitReason === 'LIQUIDATION') {
    netPnl = Math.max(-marginBase, netPnl);
  }

  const realizedPnlPercent = marginBase > 0 ? (netPnl / marginBase) * 100 : 0;

  // R-Multiple: Net profit divided by initial risked amount
  const initialRiskDollars = Math.abs(pos.entryPrice - pos.originalStopLoss) * pos.amount;
  const rMultiple = initialRiskDollars > 0 ? netPnl / initialRiskDollars : 0;

  // Max drawdown during the trade
  const adversePnl = pos.isCarry
    ? 0
    : isLong
      ? (pos.lowestPriceSinceEntry - pos.entryPrice) * pos.amount
      : (pos.entryPrice - pos.highestPriceSinceEntry) * pos.amount;
  const maxDrawdownPercent = marginBase > 0 ? Math.min(0, (adversePnl / marginBase) * 100) : 0;

  const now = exitTimeMs ?? Date.now();
  const durationMs = Math.max(1000, now - pos.entryTime);

  return {
    id: 'tr_' + Math.random().toString(36).substring(2, 9),
    symbol: pos.symbol,
    side: pos.side,
    entryPrice: pos.entryPrice,
    exitPrice,
    amount: pos.amount,
    sizeUsd: pos.sizeUsd,
    entryTime: pos.entryTime,
    exitTime: now,
    exitReason,
    realizedPnl: Number(netPnl.toFixed(2)),
    realizedPnlPercent: Number(realizedPnlPercent.toFixed(2)),
    rMultiple: Number(rMultiple.toFixed(2)),
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(2)),
    durationMs,
    setupType: pos.setupType,
    confidence: pos.confidence,
    timeframe: '4h',
    geminiReasoning: `Automated execution based on confluence setup [${pos.setupType}]. Closed on trigger: ${exitReason}.`,
    geminiRisks: ['Slippage', 'Market volatility spike', 'Orderbook thinness'],
    leverage: pos.leverage,
    marginUsd: pos.marginUsd,
    liquidationPrice: pos.liquidationPrice,
    fundingPaid: pos.fundingPaid !== undefined ? Number(pos.fundingPaid.toFixed(4)) : undefined,
    isCarry: pos.isCarry,
    gridTradesCount: pos.gridState?.gridTradesCount,
  };
}

/**
 * Cooldown: After a stop-loss on a coin, no new entry on that coin for 48 hours.
 */
export function checkSymbolCooldown(
  tradeJournal: TradeRecord[],
  symbol: string,
  cooldownHours = 48
): { isCoolingDown: boolean; remainingHours: number; reason?: string } {
  if (!Array.isArray(tradeJournal) || tradeJournal.length === 0) {
    return { isCoolingDown: false, remainingHours: 0 };
  }
  const cooldownMs = cooldownHours * 3600 * 1000;
  const recentLoss = tradeJournal
    .filter((t) => t.symbol === symbol && t.exitReason === 'STOP_LOSS' && t.exitTime)
    .sort((a, b) => (b.exitTime || 0) - (a.exitTime || 0))[0];

  if (recentLoss && recentLoss.exitTime) {
    const elapsed = Date.now() - recentLoss.exitTime;
    if (elapsed < cooldownMs) {
      const remainingHours = Number(((cooldownMs - elapsed) / 3600000).toFixed(1));
      return {
        isCoolingDown: true,
        remainingHours,
        reason: `${symbol} was stopped out ${((elapsed) / 3600000).toFixed(1)}h ago. 48-hour post-loss cooldown in effect (${remainingHours}h remaining).`,
      };
    }
  }

  return { isCoolingDown: false, remainingHours: 0 };
}

/**
 * Consecutive Losses: After 2 consecutive losses, halve risk until the next win.
 */
export function getConsecutiveLossMultiplier(tradeJournal: TradeRecord[]): {
  consecutiveLosses: number;
  riskMultiplier: number;
  reason?: string;
} {
  if (!Array.isArray(tradeJournal) || tradeJournal.length === 0) {
    return { consecutiveLosses: 0, riskMultiplier: 1.0 };
  }
  const sorted = [...tradeJournal].sort((a, b) => (b.exitTime || 0) - (a.exitTime || 0));
  let consecutiveLosses = 0;
  for (const t of sorted) {
    if (t.realizedPnl < 0) {
      consecutiveLosses++;
    } else if (t.realizedPnl > 0) {
      break;
    }
  }

  if (consecutiveLosses >= 2) {
    return {
      consecutiveLosses,
      riskMultiplier: 0.5,
      reason: `${consecutiveLosses} consecutive losses detected: Risk halved (0.5x) until next winning trade.`,
    };
  }

  return { consecutiveLosses, riskMultiplier: 1.0 };
}
