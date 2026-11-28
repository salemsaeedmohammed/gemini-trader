import { Candle, IndicatorSet } from '../types/trading';

/**
 * Technical Analysis Engine
 * Computed completely in code with standard financial formulas.
 */

// Exponential Moving Average
export function calculateEMA(data: number[], period: number): number[] {
  if (data.length < period) return new Array(data.length).fill(data[data.length - 1] || 0);

  const k = 2 / (period + 1);
  const emaArray: number[] = new Array(data.length);

  // Initialize with Simple Moving Average of first 'period' elements
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += data[i];
    emaArray[i] = sum / (i + 1);
  }
  let currentEma = sum / period;
  emaArray[period - 1] = currentEma;

  for (let i = period; i < data.length; i++) {
    currentEma = data[i] * k + currentEma * (1 - k);
    emaArray[i] = currentEma;
  }

  return emaArray;
}

// Relative Strength Index (Wilder's Smoothing)
export function calculateRSI(closes: number[], period = 14): number[] {
  const rsi: number[] = new Array(closes.length).fill(50);
  if (closes.length <= period) return rsi;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  rsi[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    if (avgLoss === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }

  return rsi;
}

// Moving Average Convergence Divergence
export function calculateMACD(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): { macdLine: number[]; signalLine: number[]; histogram: number[] } {
  const fastEMA = calculateEMA(closes, fast);
  const slowEMA = calculateEMA(closes, slow);

  const macdLine = fastEMA.map((val, idx) => val - slowEMA[idx]);
  const signalLine = calculateEMA(macdLine, signalPeriod);
  const histogram = macdLine.map((val, idx) => val - signalLine[idx]);

  return { macdLine, signalLine, histogram };
}

// Bollinger Bands (20-period standard)
export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdDevMultiplier = 2
): {
  upper: number[];
  middle: number[];
  lower: number[];
  bandwidth: number[];
  percentB: number[];
} {
  const length = closes.length;
  const upper = new Array(length).fill(0);
  const middle = new Array(length).fill(0);
  const lower = new Array(length).fill(0);
  const bandwidth = new Array(length).fill(0);
  const percentB = new Array(length).fill(0.5);

  for (let i = 0; i < length; i++) {
    if (i < period - 1) {
      middle[i] = closes[i];
      upper[i] = closes[i] * 1.02;
      lower[i] = closes[i] * 0.98;
      continue;
    }

    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / period;
    const stdDev = Math.sqrt(variance);

    middle[i] = mean;
    upper[i] = mean + stdDevMultiplier * stdDev;
    lower[i] = mean - stdDevMultiplier * stdDev;
    bandwidth[i] = mean > 0 ? ((upper[i] - lower[i]) / mean) * 100 : 0;
    const range = upper[i] - lower[i];
    percentB[i] = range > 0 ? (closes[i] - lower[i]) / range : 0.5;
  }

  return { upper, middle, lower, bandwidth, percentB };
}

// Average True Range (ATR)
export function calculateATR(candles: Candle[], period = 14): number[] {
  const atr: number[] = new Array(candles.length).fill(0);
  if (candles.length < 2) return atr;

  const trueRanges: number[] = [candles[0].high - candles[0].low];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - prevClose),
      Math.abs(current.low - prevClose)
    );
    trueRanges.push(tr);
  }

  let sum = 0;
  for (let i = 0; i < Math.min(period, trueRanges.length); i++) {
    sum += trueRanges[i];
    atr[i] = sum / (i + 1);
  }

  let currentATR = sum / period;
  atr[period - 1] = currentATR;

  for (let i = period; i < trueRanges.length; i++) {
    currentATR = (currentATR * (period - 1) + trueRanges[i]) / period;
    atr[i] = currentATR;
  }

  return atr;
}

// Average Directional Index (ADX - Wilder's Smoothing)
export function calculateADX(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const adx: number[] = new Array(n).fill(25);
  if (n <= period * 2) return adx;

  const tr: number[] = new Array(n).fill(0);
  const plusDm: number[] = new Array(n).fill(0);
  const minusDm: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevHigh = candles[i - 1].high;
    const prevLow = candles[i - 1].low;
    const prevClose = candles[i - 1].close;

    tr[i] = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    const upMove = high - prevHigh;
    const downMove = prevLow - low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlusDm += plusDm[i];
    smoothMinusDm += minusDm[i];
  }

  const dx: number[] = new Array(n).fill(25);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDm[i];
      smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDm[i];
    }
    const plusDi = smoothTr > 0 ? (smoothPlusDm / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinusDm / smoothTr) * 100 : 0;
    const diSum = plusDi + minusDi;
    dx[i] = diSum > 0 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;
  }

  let adxSum = 0;
  for (let i = period; i < period * 2; i++) {
    adxSum += dx[i];
  }
  let currentAdx = adxSum / period;
  adx[period * 2 - 1] = currentAdx;

  for (let i = period * 2; i < n; i++) {
    currentAdx = (currentAdx * (period - 1) + dx[i]) / period;
    adx[i] = currentAdx;
  }

  return adx;
}

// Volume Weighted Average Price (VWAP)
export function calculateVWAP(candles: Candle[]): number {
  if (candles.length === 0) return 0;
  let cumTypicalVolume = 0;
  let cumVolume = 0;

  // Use recent trading session candles (up to last 100 bars)
  const window = candles.slice(-100);
  for (const c of window) {
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumTypicalVolume += typicalPrice * c.volume;
    cumVolume += c.volume;
  }

  return cumVolume > 0 ? cumTypicalVolume / cumVolume : candles[candles.length - 1].close;
}

// Stochastic RSI (%K, %D)
export function calculateStochRSI(
  rsiValues: number[],
  period = 14,
  smoothK = 3,
  smoothD = 3
): { k: number; d: number } {
  if (rsiValues.length < period) {
    return { k: 50, d: 50 };
  }

  const rawStoch: number[] = [];
  for (let i = period - 1; i < rsiValues.length; i++) {
    const slice = rsiValues.slice(i - period + 1, i + 1);
    const minRsi = Math.min(...slice);
    const maxRsi = Math.max(...slice);
    const range = maxRsi - minRsi;
    const currentRsi = rsiValues[i];
    const stoch = range > 0 ? ((currentRsi - minRsi) / range) * 100 : 50;
    rawStoch.push(stoch);
  }

  // Smooth K
  const kValues: number[] = [];
  for (let i = 0; i < rawStoch.length; i++) {
    const slice = rawStoch.slice(Math.max(0, i - smoothK + 1), i + 1);
    const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
    kValues.push(avg);
  }

  // Smooth D
  const lastD = kValues.slice(-smoothD).reduce((a, b) => a + b, 0) / Math.min(smoothD, kValues.length);
  const lastK = kValues[kValues.length - 1] ?? 50;

  return {
    k: Number(lastK.toFixed(2)),
    d: Number(lastD.toFixed(2)),
  };
}

// Volume Profile: Point of Control (POC), Value Area High (VAH), Value Area Low (VAL)
export function calculateVolumeProfile(candles: Candle[], binsCount = 24) {
  if (candles.length === 0) return { poc: 0, vah: 0, val: 0 };

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let totalVolume = 0;

  for (const c of candles) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    totalVolume += c.volume;
  }

  if (minPrice === maxPrice || totalVolume === 0) {
    const p = candles[candles.length - 1].close;
    return { poc: p, vah: p * 1.01, val: p * 0.99 };
  }

  const step = (maxPrice - minPrice) / binsCount;
  const bins: { price: number; volume: number }[] = [];
  for (let i = 0; i < binsCount; i++) {
    bins.push({ price: minPrice + step * (i + 0.5), volume: 0 });
  }

  for (const c of candles) {
    const avgP = (c.high + c.low + c.close) / 3;
    const binIdx = Math.min(binsCount - 1, Math.max(0, Math.floor((avgP - minPrice) / step)));
    bins[binIdx].volume += c.volume;
  }

  // Find POC (highest volume bin)
  let maxVolBin = bins[0];
  for (const b of bins) {
    if (b.volume > maxVolBin.volume) {
      maxVolBin = b;
    }
  }

  // Value Area = 70% of total volume around POC
  const sortedBins = [...bins].sort((a, b) => b.volume - a.volume);
  let accumulatedVol = 0;
  const valueAreaPrices: number[] = [];

  for (const b of sortedBins) {
    accumulatedVol += b.volume;
    valueAreaPrices.push(b.price);
    if (accumulatedVol >= totalVolume * 0.7) break;
  }

  const vah = Math.max(...valueAreaPrices);
  const val = Math.min(...valueAreaPrices);

  return {
    poc: Number(maxVolBin.price.toFixed(2)),
    vah: Number(vah.toFixed(2)),
    val: Number(val.toFixed(2)),
  };
}

// Support and Resistance swing levels detection
export function findSupportResistance(candles: Candle[], lookback = 40): { supports: number[]; resistances: number[] } {
  if (candles.length < 10) return { supports: [], resistances: [] };

  const recent = candles.slice(-lookback);
  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];

  for (let i = 2; i < recent.length - 2; i++) {
    const c = recent[i];
    // Pivot High (higher than 2 candles left and right)
    if (
      c.high > recent[i - 1].high &&
      c.high > recent[i - 2].high &&
      c.high > recent[i + 1].high &&
      c.high > recent[i + 2].high
    ) {
      pivotHighs.push(c.high);
    }
    // Pivot Low (lower than 2 candles left and right)
    if (
      c.low < recent[i - 1].low &&
      c.low < recent[i - 2].low &&
      c.low < recent[i + 1].low &&
      c.low < recent[i + 2].low
    ) {
      pivotLows.push(c.low);
    }
  }

  // Deduplicate and cluster levels within 0.3% of each other
  const cluster = (levels: number[]) => {
    levels.sort((a, b) => a - b);
    const clustered: number[] = [];
    for (const lvl of levels) {
      const match = clustered.find((c) => Math.abs(c - lvl) / c < 0.004);
      if (!match) clustered.push(lvl);
    }
    return clustered;
  };

  const currentPrice = candles[candles.length - 1].close;
  const supports = cluster(pivotLows.filter((p) => p < currentPrice)).slice(-3);
  const resistances = cluster(pivotHighs.filter((p) => p > currentPrice)).slice(0, 3);

  return { supports, resistances };
}

// Multi-EMA trend & confluence detection
export function detectTrend(
  currentPrice: number,
  ema9: number,
  ema21: number,
  ema50: number,
  ema200: number
): { bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL'; strength: number; alignmentScore: number } {
  let score = 0; // -4 to +4

  if (currentPrice > ema9) score += 1;
  else score -= 1;

  if (ema9 > ema21) score += 1;
  else score -= 1;

  if (ema21 > ema50) score += 1;
  else score -= 1;

  if (currentPrice > ema200) score += 1;
  else score -= 1;

  let bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (score >= 2) bias = 'BULLISH';
  else if (score <= -2) bias = 'BEARISH';

  const strength = Math.round((Math.abs(score) / 4) * 100);

  return {
    bias,
    strength,
    alignmentScore: score,
  };
}

// Market Regime classification
export function classifyMarketRegime(
  candles: Candle[],
  atrPercent: number,
  bbBandwidth: number,
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL',
  trendStrength: number
): 'TRENDING_BULLISH' | 'TRENDING_BEARISH' | 'RANGING' | 'HIGH_VOLATILITY' {
  if (atrPercent > 2.2 || bbBandwidth > 6.0) {
    return 'HIGH_VOLATILITY';
  }

  if (trendStrength >= 75 && trendBias === 'BULLISH') {
    return 'TRENDING_BULLISH';
  }

  if (trendStrength >= 75 && trendBias === 'BEARISH') {
    return 'TRENDING_BEARISH';
  }

  return 'RANGING';
}

// Complete indicator set computation for a given list of candles
export function computeFullIndicatorSet(candles: Candle[]): IndicatorSet {
  if (!candles || candles.length === 0) {
    return {
      rsi: 50,
      macd: { macd: 0, signal: 0, histogram: 0 },
      ema: { ema9: 0, ema21: 0, ema50: 0, ema200: 0 },
      bollingerBands: { upper: 0, middle: 0, lower: 0, bandwidth: 0, percentB: 0.5 },
      atr: 0,
      atrPercent: 0,
      vwap: 0,
      stochRsi: { k: 50, d: 50 },
      volumeProfile: { poc: 0, vah: 0, val: 0 },
      supportResistance: { supports: [], resistances: [] },
      trend: { bias: 'NEUTRAL', strength: 50, alignmentScore: 0 },
      regime: 'RANGING',
    };
  }

  const closes = candles.map((c) => c.close);
  const currentPrice = closes[closes.length - 1];

  // EMAs
  const ema9Arr = calculateEMA(closes, 9);
  const ema21Arr = calculateEMA(closes, 21);
  const ema50Arr = calculateEMA(closes, 50);
  const ema200Arr = calculateEMA(closes, 200);

  const ema9 = Number((ema9Arr[ema9Arr.length - 1] ?? currentPrice).toFixed(2));
  const ema21 = Number((ema21Arr[ema21Arr.length - 1] ?? currentPrice).toFixed(2));
  const ema50 = Number((ema50Arr[ema50Arr.length - 1] ?? currentPrice).toFixed(2));
  const ema200 = Number((ema200Arr[ema200Arr.length - 1] ?? currentPrice).toFixed(2));

  // RSI
  const rsiArr = calculateRSI(closes, 14);
  const rsi = Number((rsiArr[rsiArr.length - 1] ?? 50).toFixed(2));

  // MACD
  const macdData = calculateMACD(closes, 12, 26, 9);
  const lastMacd = macdData.macdLine[macdData.macdLine.length - 1] ?? 0;
  const lastSignal = macdData.signalLine[macdData.signalLine.length - 1] ?? 0;
  const lastHist = macdData.histogram[macdData.histogram.length - 1] ?? 0;

  // Bollinger Bands
  const bb = calculateBollingerBands(closes, 20, 2);
  const bbUpper = Number((bb.upper[bb.upper.length - 1] ?? currentPrice * 1.02).toFixed(2));
  const bbMiddle = Number((bb.middle[bb.middle.length - 1] ?? currentPrice).toFixed(2));
  const bbLower = Number((bb.lower[bb.lower.length - 1] ?? currentPrice * 0.98).toFixed(2));
  const bbBandwidth = Number((bb.bandwidth[bb.bandwidth.length - 1] ?? 2.5).toFixed(2));
  const bbPercentB = Number((bb.percentB[bb.percentB.length - 1] ?? 0.5).toFixed(3));

  // ATR
  const atrArr = calculateATR(candles, 14);
  const atr = Number((atrArr[atrArr.length - 1] ?? currentPrice * 0.01).toFixed(2));
  const atrPercent = currentPrice > 0 ? Number(((atr / currentPrice) * 100).toFixed(2)) : 1.0;

  // VWAP
  const vwap = Number(calculateVWAP(candles).toFixed(2));

  // Stoch RSI
  const stochRsi = calculateStochRSI(rsiArr, 14, 3, 3);

  // Volume Profile
  const volumeProfile = calculateVolumeProfile(candles);

  // Support / Resistance
  const supportResistance = findSupportResistance(candles);

  // Trend detection
  const trend = detectTrend(currentPrice, ema9, ema21, ema50, ema200);

  // Market Regime
  const regime = classifyMarketRegime(candles, atrPercent, bbBandwidth, trend.bias, trend.strength);

  return {
    rsi,
    macd: {
      macd: Number(lastMacd.toFixed(2)),
      signal: Number(lastSignal.toFixed(2)),
      histogram: Number(lastHist.toFixed(2)),
    },
    ema: { ema9, ema21, ema50, ema200 },
    bollingerBands: {
      upper: bbUpper,
      middle: bbMiddle,
      lower: bbLower,
      bandwidth: bbBandwidth,
      percentB: bbPercentB,
    },
    atr,
    atrPercent,
    vwap,
    stochRsi,
    volumeProfile,
    supportResistance,
    trend,
    regime,
  };
}
