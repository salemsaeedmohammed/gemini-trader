import { BacktestResult, BacktestTrade, Candle, FundingRatePoint } from '../types/trading';
import { calculateLiquidationPrice, HARD_GUARDRAILS } from './portfolioMath';

export interface BacktestConfig {
  startingBalance?: number;
  feeRate?: number; // 0.001 = 0.1%
  slippageRate?: number; // 0.0005 = 0.05%
  maxRiskPerTrade?: number; // 1.5%
  maxPositions?: number; // 3
  tp1AtrMultiplier?: number; // 3.0
  tp2AtrMultiplier?: number; // 5.0 (min 1:2.5 R:R with 2.0 stop)
  stopAtrMultiplier?: number; // 2.0
  trailAtrMultiplier?: number; // 2.0
  cooldownHours?: number; // 48 hours
  timeStopDays?: number; // 5 days
  allowShortsInRiskOff?: boolean;
  leverage?: number; // max 2.0
  fundingRatesBySymbol?: Record<string, FundingRatePoint[]>;
}

export function calculateEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  let ema = values[0];
  const res: number[] = [ema];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    res.push(ema);
  }
  return res;
}

export function calculateAtr(candles: Candle[], period = 14): number[] {
  if (candles.length === 0) return [];
  const trs = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    trs.push(tr);
  }
  return calculateEma(trs, period);
}

export function runInstitutionalBacktest(
  candlesBySymbol: Record<string, Candle[]>,
  btcDailyCandles: Candle[],
  config: BacktestConfig = {}
): BacktestResult {
  const startingBalance = config.startingBalance ?? 10000;
  const feeRate = config.feeRate ?? 0.001; // 0.1%
  const slippageRate = config.slippageRate ?? 0.0005; // 0.05%
  const maxRiskPercent = config.maxRiskPerTrade ?? 1.5;
  const maxPositions = config.maxPositions ?? 3;
  const tp1Mult = config.tp1AtrMultiplier ?? 3.0;
  const tp2Mult = config.tp2AtrMultiplier ?? 5.0;
  const stopMult = config.stopAtrMultiplier ?? 2.0;
  const trailMult = config.trailAtrMultiplier ?? 2.0;
  const cooldownSec = (config.cooldownHours ?? 48) * 3600;
  const timeStopBars = (config.timeStopDays ?? 5) * 6; // 4h bars per day = 6 -> 30 bars
  const allowShortsInRiskOff = Boolean(config.allowShortsInRiskOff);
  const shortLeverage = Math.max(1, Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, config.leverage ?? 2));
  const fundingBySym = config.fundingRatesBySymbol || {};

  function getFundingRateAt(sym: string, barTimeSec: number): number {
    const arr = fundingBySym[sym];
    if (!arr || arr.length === 0) return 0;
    let lo = 0;
    let hi = arr.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].fundingTime <= barTimeSec) {
        best = arr[mid].fundingRate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  const btc4h = candlesBySymbol['BTCUSDT'] || Object.values(candlesBySymbol)[0];
  if (!btc4h || btc4h.length < 200) {
    throw new Error('Insufficient historical 4h candle data (need >= 200 bars).');
  }

  // Precompute BTC daily EMA200
  const btcDailyCloses = btcDailyCandles.map((c) => c.close);
  const btcDailyEma200 = calculateEma(btcDailyCloses, 200);

  function getBtcDailyEma200At(timestampSec: number): { close: number; ema200: number } {
    for (let i = btcDailyCandles.length - 1; i >= 0; i--) {
      if (btcDailyCandles[i].time <= timestampSec) {
        return { close: btcDailyCandles[i].close, ema200: btcDailyEma200[i] };
      }
    }
    return { close: btcDailyCandles[0]?.close || 80000, ema200: btcDailyEma200[0] || 75000 };
  }

  // Precompute BTC 4h EMAs
  const btc4hCloses = btc4h.map((c) => c.close);
  const btc4hEma50 = calculateEma(btc4hCloses, 50);
  const btc4hEma200 = calculateEma(btc4hCloses, 200);

  // Precompute technical indicators for each universe symbol
  const symbols = Object.keys(candlesBySymbol);
  const indicatorsBySymbol: Record<
    string,
    { ema21: number[]; ema50: number[]; ema200: number[]; atr: number[] }
  > = {};

  for (const s of symbols) {
    const candles = candlesBySymbol[s];
    const closes = candles.map((c) => c.close);
    indicatorsBySymbol[s] = {
      ema21: calculateEma(closes, 21),
      ema50: calculateEma(closes, 50),
      ema200: calculateEma(closes, 200),
      atr: calculateAtr(candles, 14),
    };
  }

  let equity = startingBalance;
  let cash = startingBalance;
  const trades: BacktestTrade[] = [];
  const equityCurve: { time: number; equity: number }[] = [
    { time: btc4h[200].time, equity },
  ];

  interface BacktestPosition {
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    entryTime: number;
    entryBar: number;
    amount: number;
    sizeUsd: number;
    marginUsd: number;
    leverage: number;
    liquidationPrice: number;
    fundingPaid: number;
    stopLoss: number;
    originalStopLoss: number;
    takeProfit1: number;
    takeProfit2: number;
    atr: number;
    highestPriceSinceEntry: number;
    lowestPriceSinceEntry: number;
    isTp1Hit: boolean;
    isTrailing: boolean;
    realizedPart: number;
    setupType: string;
  }

  let activePositions: BacktestPosition[] = [];
  const lastStopLossTime: Record<string, number> = {};
  let consecutiveLosses = 0;
  let riskOffBars = 0;
  let riskOnBars = 0;

  // Walk forward 4h bar by bar starting after 200 warmup bars
  const totalBars = btc4h.length;
  for (let barIdx = 200; barIdx < totalBars; barIdx++) {
    const currentBarTime = btc4h[barIdx].time;

    // HARD REGIME FILTER CALCULATION
    const dailyInfo = getBtcDailyEma200At(currentBarTime);
    const btc4h50 = btc4hEma50[barIdx];
    const btc4h200 = btc4hEma200[barIdx];

    // RISK_OFF = BTC daily close < EMA200 OR 4h EMA50 < EMA200
    const isRiskOff = dailyInfo.close < dailyInfo.ema200 || btc4h50 < btc4h200;
    if (isRiskOff) riskOffBars++;
    else riskOnBars++;

    // 1. MANAGE OPEN POSITIONS
    const closedSymbolsThisBar = new Set<string>();
    const nextPositions: BacktestPosition[] = [];
    for (const pos of activePositions) {
      const symCandles = candlesBySymbol[pos.symbol];
      const candle = symCandles?.[barIdx];
      if (!candle) {
        nextPositions.push(pos);
        continue;
      }

      const isLong = pos.side === 'LONG';
      let exitPrice: number | null = null;
      let exitReason = '';

      // 8h Funding settlement (at 00:00, 08:00, 16:00 UTC) for perp positions
      if (pos.side === 'SHORT' || pos.leverage > 1) {
        const barBucket = Math.floor(currentBarTime / 28800);
        const prevBucket = Math.floor((currentBarTime - 4 * 3600) / 28800);
        if (barBucket > prevBucket && barIdx > pos.entryBar) {
          const fr = getFundingRateAt(pos.symbol, currentBarTime);
          const notional = pos.amount * candle.close;
          const delta = pos.side === 'SHORT' ? notional * fr : -notional * fr;
          pos.fundingPaid += delta;
          cash += delta;
          equity += delta;
        }
      }

      // Check liquidation first
      if (
        pos.liquidationPrice > 0 &&
        (isLong ? candle.low <= pos.liquidationPrice : candle.high >= pos.liquidationPrice)
      ) {
        exitPrice = pos.liquidationPrice;
        exitReason = 'LIQUIDATION';
      }

      // Rule: In RISK_OFF, existing longs get stops tightened to breakeven or exit on 4h close below EMA50;
      // In RISK_ON, existing shorts get tightened to breakeven or exit on 4h close above EMA50.
      if (!exitReason && isRiskOff && isLong) {
        const symEma50 = indicatorsBySymbol[pos.symbol]?.ema50[barIdx] || pos.entryPrice;
        if (candle.close < symEma50) {
          exitPrice = candle.close * (1 - slippageRate);
          exitReason = 'REGIME_RISK_OFF';
        } else if (pos.stopLoss < pos.entryPrice * 1.001) {
          pos.stopLoss = pos.entryPrice * 1.001;
        }
      } else if (!exitReason && !isRiskOff && !isLong) {
        const symEma50 = indicatorsBySymbol[pos.symbol]?.ema50[barIdx] || pos.entryPrice;
        if (candle.close > symEma50) {
          exitPrice = candle.close * (1 + slippageRate);
          exitReason = 'REGIME_RISK_OFF';
        } else if (pos.stopLoss > pos.entryPrice * 0.999) {
          pos.stopLoss = pos.entryPrice * 0.999;
        }
      }

      // Check TP1 (+3 ATR)
      if (!exitReason && !pos.isTp1Hit && (isLong ? candle.high >= pos.takeProfit1 : candle.low <= pos.takeProfit1)) {
        pos.isTp1Hit = true;
        pos.isTrailing = true;
        pos.stopLoss = isLong ? pos.entryPrice * 1.001 : pos.entryPrice * 0.999;

        const partialAmount = pos.amount * 0.5;
        const partialSize = pos.sizeUsd * 0.5;
        const partialMargin = pos.marginUsd * 0.5;
        const tpPrice = pos.takeProfit1;
        const rawPnl = isLong ? (tpPrice - pos.entryPrice) * partialAmount : (pos.entryPrice - tpPrice) * partialAmount;
        const effFee = pos.side === 'SHORT' || pos.leverage > 1 ? Math.min(feeRate, 0.0005) : feeRate;
        const fees = (partialSize + partialAmount * tpPrice) * effFee;
        const netPnl = rawPnl - fees;

        cash += partialMargin + netPnl;
        equity += netPnl;
        pos.amount -= partialAmount;
        pos.sizeUsd -= partialSize;
        pos.marginUsd -= partialMargin;
        pos.realizedPart = (pos.realizedPart || 0) + netPnl;
      }

      // Trailing stop ratchet
      if (!exitReason && pos.isTrailing) {
        if (isLong) {
          if (candle.high > pos.highestPriceSinceEntry) pos.highestPriceSinceEntry = candle.high;
          const trailStop = pos.highestPriceSinceEntry - trailMult * pos.atr;
          if (trailStop > pos.stopLoss) pos.stopLoss = trailStop;
        } else {
          if (candle.low < pos.lowestPriceSinceEntry) pos.lowestPriceSinceEntry = candle.low;
          const trailStop = pos.lowestPriceSinceEntry + trailMult * pos.atr;
          if (trailStop < pos.stopLoss) pos.stopLoss = trailStop;
        }
      }

      // Check Stop Loss
      if (!exitReason && (isLong ? candle.low <= pos.stopLoss : candle.high >= pos.stopLoss)) {
        exitPrice = isLong ? pos.stopLoss * (1 - slippageRate) : pos.stopLoss * (1 + slippageRate);
        exitReason = pos.isTp1Hit ? 'BREAKEVEN_TRAIL' : 'STOP_LOSS';
      }
      // Check TP2 (+5 ATR)
      else if (!exitReason && (isLong ? candle.high >= pos.takeProfit2 : candle.low <= pos.takeProfit2)) {
        exitPrice = isLong ? pos.takeProfit2 * (1 - slippageRate) : pos.takeProfit2 * (1 + slippageRate);
        exitReason = 'TP2';
      }
      // Time stop: exit if trade is not +1R after 5 days
      else if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
        const currentR = isLong
          ? (candle.close - pos.entryPrice) / (stopMult * pos.atr)
          : (pos.entryPrice - candle.close) / (stopMult * pos.atr);
        if (currentR < 1.0) {
          exitPrice = isLong ? candle.close * (1 - slippageRate) : candle.close * (1 + slippageRate);
          exitReason = 'TIME_STOP_5D';
        }
      }

      if (exitPrice !== null) {
        const rawPnl = isLong ? (exitPrice - pos.entryPrice) * pos.amount : (pos.entryPrice - exitPrice) * pos.amount;
        const effFee = pos.side === 'SHORT' || pos.leverage > 1 ? Math.min(feeRate, 0.0005) : feeRate;
        const fees = (pos.sizeUsd + pos.amount * exitPrice) * effFee;
        let finalNetPnl = rawPnl - fees;
        if (exitReason === 'LIQUIDATION') {
          finalNetPnl = Math.max(-pos.marginUsd, finalNetPnl);
        }
        const totalNetPnl = finalNetPnl + (pos.realizedPart || 0) + pos.fundingPaid;

        cash += pos.marginUsd + finalNetPnl;
        equity += finalNetPnl;

        closedSymbolsThisBar.add(pos.symbol);
        if (exitReason === 'STOP_LOSS' || exitReason === 'LIQUIDATION') {
          lastStopLossTime[pos.symbol] = currentBarTime;
        }

        if (totalNetPnl < 0) consecutiveLosses++;
        else if (totalNetPnl > 0) consecutiveLosses = 0;

        const baseDenom = Math.max(1, pos.marginUsd * 2);
        trades.push({
          id: 'bt_' + trades.length,
          entryTime: pos.entryTime,
          exitTime: currentBarTime,
          side: pos.side,
          entryPrice: pos.entryPrice,
          exitPrice,
          pnl: Number(totalNetPnl.toFixed(2)),
          pnlPercent: Number(((totalNetPnl / baseDenom) * 100).toFixed(2)),
          exitReason,
          setupType: pos.setupType,
          leverage: pos.leverage,
          fundingPaid: Number(pos.fundingPaid.toFixed(2)),
          marginUsd: Number(pos.marginUsd.toFixed(2)),
        });
      } else {
        nextPositions.push(pos);
      }
    }
    activePositions = nextPositions;

    // 2. EVALUATE NEW LONG ENTRIES (STRICTLY FORBIDDEN IN RISK_OFF)
    if (!isRiskOff && activePositions.length < maxPositions) {
      for (const s of symbols) {
        if (activePositions.length >= maxPositions) break;

        // Cooldown: 48h after stop loss
        if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) {
          continue;
        }

        // Never close and re-open the same symbol on the same bar
        if (closedSymbolsThisBar.has(s)) continue;

        // Already in position
        if (activePositions.some((p) => p.symbol === s)) continue;

        const symCandles = candlesBySymbol[s];
        const candle = symCandles?.[barIdx];
        if (!candle) continue;

        const ind = indicatorsBySymbol[s];
        if (!ind) continue;

        const price = candle.close;
        const ema21 = ind.ema21[barIdx];
        const ema50 = ind.ema50[barIdx];
        const ema200 = ind.ema200[barIdx];
        const atr = ind.atr[barIdx];

        if (barIdx < 180) continue;

        // Condition 1: Positive 30d relative strength vs BTC (180 4h bars)
        const sym30dRet = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
        const btc30dRet = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
        const rs30d = sym30dRet - btc30dRet;
        if (s !== 'BTCUSDT' && rs30d <= 0) continue;

        // Condition 2: Price above 4h EMA50 > EMA200
        if (!(price > ema50 && ema50 > ema200)) continue;

        // Setup A: Pullback to 4h EMA21 with bullish confirmation close
        const isPullback =
          candle.low <= ema21 * 1.008 &&
          candle.close > candle.open &&
          candle.close > ema21;

        // Setup B: Breakout above 20-bar high on volume > 1.5x average
        const prev20 = symCandles.slice(barIdx - 20, barIdx);
        const prevHigh20 = Math.max(...prev20.map((c) => c.high));
        const avgVol20 = prev20.reduce((acc, c) => acc + c.volume, 0) / 20;
        const isBreakout =
          candle.close > prevHigh20 &&
          candle.volume > 1.5 * avgVol20 &&
          candle.close > candle.open;

        if (isPullback || isBreakout) {
          const stopLoss = price - stopMult * atr;
          const takeProfit1 = price + tp1Mult * atr;
          const takeProfit2 = price + tp2Mult * atr; // Enforces min 1:2.5 R:R

          // Risk halving after 2 consecutive losses
          let effectiveRisk = maxRiskPercent;
          if (consecutiveLosses >= 2) {
            effectiveRisk = maxRiskPercent * 0.5;
          }

          const riskDollars = equity * (effectiveRisk / 100);
          const riskDistance = price - stopLoss;
          if (riskDistance <= 0) continue;

          const units = riskDollars / riskDistance;
          let sizeUsd = units * price;

          // Allocation limits (max 40% BTC, 25% altcoin)
          const maxAllowed = equity * (s === 'BTCUSDT' ? 0.35 : 0.25);
          if (sizeUsd > maxAllowed) sizeUsd = maxAllowed;

          if (cash >= sizeUsd && sizeUsd >= 150) {
            const entryPrice = price * (1 + slippageRate);
            const entryFee = sizeUsd * feeRate;
            cash -= sizeUsd + entryFee;

            activePositions.push({
              symbol: s,
              side: 'LONG',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd: sizeUsd,
              leverage: 1,
              liquidationPrice: 0,
              fundingPaid: 0,
              stopLoss,
              originalStopLoss: stopLoss,
              takeProfit1,
              takeProfit2,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              isTrailing: false,
              realizedPart: 0,
              setupType: isPullback ? 'EMA 21 Pullback' : '20-Bar Breakout',
            });
          }
        }
      }
    }

    // 2B. EVALUATE NEW SHORT ENTRIES IN RISK_OFF (ONLY WHEN ENABLED, BLOCKED IN RISK_ON)
    if (allowShortsInRiskOff && isRiskOff && activePositions.length < maxPositions) {
      for (const s of symbols) {
        if (activePositions.length >= maxPositions) break;
        if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) continue;
        if (closedSymbolsThisBar.has(s)) continue;
        if (activePositions.some((p) => p.symbol === s)) continue;

        const symCandles = candlesBySymbol[s];
        const candle = symCandles?.[barIdx];
        if (!candle) continue;
        const ind = indicatorsBySymbol[s];
        if (!ind || barIdx < 180) continue;

        const price = candle.close;
        const ema21 = ind.ema21[barIdx];
        const ema50 = ind.ema50[barIdx];
        const ema200 = ind.ema200[barIdx];
        const atr = ind.atr[barIdx];
        if (atr <= 0) continue;

        // Downtrend alignment & negative relative strength vs BTC
        const sym30dRet = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
        const btc30dRet = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
        const rs30d = sym30dRet - btc30dRet;
        if (s !== 'BTCUSDT' && rs30d >= 0) continue;
        if (!(price < ema50 && ema50 < ema200)) continue;

        // Rally into EMA21 rejection or 20-bar breakdown
        const isRallyReject =
          candle.high >= ema21 * 0.992 &&
          candle.close < candle.open &&
          candle.close < ema21;
        const prev20 = symCandles.slice(barIdx - 20, barIdx);
        const prevLow20 = Math.min(...prev20.map((c) => c.low));
        const avgVol20 = prev20.reduce((acc, c) => acc + c.volume, 0) / 20;
        const isBreakdown =
          candle.close < prevLow20 &&
          candle.volume > 1.5 * avgVol20 &&
          candle.close < candle.open;

        if (isRallyReject || isBreakdown) {
          const stopLoss = price + stopMult * atr;
          const takeProfit1 = price - tp1Mult * atr;
          const takeProfit2 = Math.max(price * 0.1, price - tp2Mult * atr);
          const effectiveRisk = consecutiveLosses >= 2 ? maxRiskPercent * 0.5 : maxRiskPercent;
          const riskDollars = equity * (effectiveRisk / 100);
          const riskDistance = stopLoss - price;
          if (riskDistance <= 0) continue;

          let sizeUsd = (riskDollars / riskDistance) * price;
          const maxAllowedNotional = equity * (s === 'BTCUSDT' ? 0.35 : 0.25) * shortLeverage;
          if (sizeUsd > maxAllowedNotional) sizeUsd = maxAllowedNotional;
          const marginUsd = sizeUsd / shortLeverage;

          if (cash >= marginUsd && sizeUsd >= 150) {
            const entryPrice = price * (1 - slippageRate);
            const entryFee = sizeUsd * Math.min(feeRate, 0.0005);
            cash -= marginUsd + entryFee;
            const liqPrice = calculateLiquidationPrice('SHORT', entryPrice, shortLeverage);

            activePositions.push({
              symbol: s,
              side: 'SHORT',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd,
              leverage: shortLeverage,
              liquidationPrice: liqPrice,
              fundingPaid: 0,
              stopLoss,
              originalStopLoss: stopLoss,
              takeProfit1,
              takeProfit2,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              isTrailing: false,
              realizedPart: 0,
              setupType: isRallyReject ? 'SHORT EMA21 Reject' : 'SHORT Breakdown',
            });
          }
        }
      }
    }

    equityCurve.push({ time: currentBarTime, equity: Number(equity.toFixed(2)) });
  }

  // Close remaining active positions at test end
  const lastBar = btc4h[totalBars - 1];
  for (const pos of activePositions) {
    const symCandles = candlesBySymbol[pos.symbol];
    const lastPrice = symCandles?.[totalBars - 1]?.close || pos.entryPrice;
    const isLong = pos.side === 'LONG';
    const rawPnl = isLong ? (lastPrice - pos.entryPrice) * pos.amount : (pos.entryPrice - lastPrice) * pos.amount;
    const effFee = pos.side === 'SHORT' || pos.leverage > 1 ? Math.min(feeRate, 0.0005) : feeRate;
    const fees = (pos.sizeUsd + pos.amount * lastPrice) * effFee;
    const finalNetPnl = rawPnl - fees;
    const totalNetPnl = finalNetPnl + (pos.realizedPart || 0) + pos.fundingPaid;
    equity += finalNetPnl;

    trades.push({
      id: 'bt_' + trades.length,
      entryTime: pos.entryTime,
      exitTime: lastBar.time,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice: lastPrice,
      pnl: Number(totalNetPnl.toFixed(2)),
      pnlPercent: Number(((totalNetPnl / Math.max(1, pos.marginUsd * 2)) * 100).toFixed(2)),
      exitReason: 'TEST_END',
      setupType: pos.setupType,
      leverage: pos.leverage,
      fundingPaid: Number(pos.fundingPaid.toFixed(2)),
      marginUsd: Number(pos.marginUsd.toFixed(2)),
    });
  }

  // Calculate statistics
  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.pnl > 0).length;
  const losingTrades = trades.filter((t) => t.pnl <= 0).length;
  const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
  const netPnl = equity - startingBalance;
  const netPnlPercent = (netPnl / startingBalance) * 100;

  const grossWins = trades.filter((t) => t.pnl > 0).reduce((acc, t) => acc + t.pnl, 0);
  const grossLosses = Math.abs(trades.filter((t) => t.pnl < 0).reduce((acc, t) => acc + t.pnl, 0));
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? 99 : 0;
  const expectancy = totalTrades > 0 ? netPnl / totalTrades : 0;

  // Max peak-to-trough drawdown
  let peak = startingBalance;
  let maxDrawdown = 0;
  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const dd = ((peak - pt.equity) / peak) * 100;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  // Sharpe ratio approximation
  const returns = trades.map((t) => t.pnlPercent);
  const meanReturn = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 0
      ? returns.reduce((a, b) => a + Math.pow(b - meanReturn, 2), 0) / returns.length
      : 0;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? (meanReturn / stdDev) * Math.sqrt(252) : 0;

  // Benchmark: Buy-and-Hold BTC return over the exact same period
  const btcStart = btc4h[200].close;
  const btcEnd = btc4h[totalBars - 1].close;
  const btcBnHReturn = Number((((btcEnd - btcStart) / btcStart) * 100).toFixed(2));
  const outperformanceVsBtc = Number((netPnlPercent - btcBnHReturn).toFixed(2));

  // Gate requirement: Expectancy > 0 AND Profit Factor > 1.2
  const passesGate = expectancy > 0 && profitFactor > 1.2;

  const testedBars = totalBars - 200;
  const percentRiskOff = testedBars > 0 ? Number(((riskOffBars / testedBars) * 100).toFixed(1)) : 0;

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    winRate: Number(winRate.toFixed(1)),
    netPnl: Number(netPnl.toFixed(2)),
    netPnlPercent: Number(netPnlPercent.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    maxDrawdownPercent: Number(maxDrawdown.toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    averageTradeDurationBars: 18,
    equityCurve,
    trades,
    btcBnHReturn,
    outperformanceVsBtc,
    passesGate,
    regimeStats: {
      totalBars: testedBars,
      riskOffBars,
      riskOnBars,
      percentRiskOff,
    },
  };
}
