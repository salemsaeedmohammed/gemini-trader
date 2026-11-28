import {
  CandidateMetrics,
  Candle,
  CustomStrategyRuleSpec,
  DslCondition,
  DslIndicatorName,
  DslOperator,
  FamilyBestSummary,
  FundingRatePoint,
  GridClosureStats,
  HistoricalFngPoint,
  HistoricalReplayPoint,
  HistoricalReplayResult,
  HistoricalReplayTrade,
  MonthlyPnlRow,
  MtfConfirmation,
  OptimizerCandidate,
  OptimizerParameters,
  OptimizerRunResult,
  PortfolioCandidateResult,
  RejectedStrategyProposal,
  StrategyFamily,
  WalkForwardFoldResult,
} from '../types/trading';
import { calculateEma, calculateAtr } from './backtestEngine';
import {
  calculateRSI,
  calculateADX,
  calculateBollingerBands,
  calculateMACD,
} from './indicators';
import { calculateLiquidationPrice, HARD_GUARDRAILS } from './portfolioMath';

export const FAMILY_LABELS: Record<StrategyFamily, string> = {
  TREND_FOLLOWING: 'Trend Following',
  MEAN_REVERSION: 'Range / Mean Reversion',
  FEAR_BUYING: 'Extreme Fear Accumulation',
  VOLATILITY_BREAKOUT: 'Volatility Squeeze Breakout',
  RS_ROTATION: 'Relative-Strength Rotation',
  AI_PROPOSED: 'Supervisor AI-Proposed',
  SHORT_TREND_FOLLOWING: 'Short Trend Following (2x Perp)',
  SHORT_VOLATILITY_BREAKOUT: 'Short Volatility Breakout (2x Perp)',
  SHORT_MEAN_REVERSION: 'Short Mean Reversion (2x Perp)',
  SHORT_RS_ROTATION: 'Short RS-Rotation (2x Perp)',
  GRID_TRADING: 'Grid Trading (Ranging)',
  FUNDING_CARRY: 'Funding-Rate Carry (Delta-Neutral)',
};

const VALID_INDICATORS = new Set<DslIndicatorName>([
  'PRICE',
  'EMA_9',
  'EMA_21',
  'EMA_50',
  'EMA_200',
  'RSI_14',
  'ADX_14',
  'BB_UPPER',
  'BB_MIDDLE',
  'BB_LOWER',
  'BB_PERCENT_B',
  'BB_BANDWIDTH',
  'MACD_HIST',
  'MACD_LINE',
  'MACD_SIGNAL',
  'VOLUME_RATIO',
  'RS_30D',
  'FNG_INDEX',
  'ATR_PERCENT',
  'NUMBER',
]);

const VALID_OPERATORS = new Set<DslOperator>([
  '>',
  '<',
  '>=',
  '<=',
  'CROSSES_ABOVE',
  'CROSSES_BELOW',
]);

// Strictly validate Gemini Pro's structured JSON strategy proposals
export function validateCustomStrategySpec(raw: any): {
  valid: boolean;
  spec?: CustomStrategyRuleSpec;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reasons: ['Proposal is not a JSON object.'] };
  }

  const familyName = String(raw.familyName || '').trim();
  if (!familyName || familyName.length < 3 || familyName.length > 60) {
    reasons.push('familyName must be 3–60 characters.');
  }

  const universe = raw.universe;
  if (!['ALL', 'BTC_ETH_ONLY', 'TOP_ALTCOINS'].includes(universe)) {
    reasons.push(`Invalid universe '${universe}'; must be ALL, BTC_ETH_ONLY, or TOP_ALTCOINS.`);
  }

  if (!['ALL', 'ANY'].includes(raw.entryLogic)) {
    reasons.push(`Invalid entryLogic '${raw.entryLogic}'; must be ALL or ANY.`);
  }
  if (!['ALL', 'ANY'].includes(raw.exitLogic)) {
    reasons.push(`Invalid exitLogic '${raw.exitLogic}'; must be ALL or ANY.`);
  }

  const validateCond = (c: any, label: string) => {
    if (!c || typeof c !== 'object') {
      reasons.push(`${label}: condition must be an object.`);
      return;
    }
    if (!VALID_INDICATORS.has(c.left)) {
      reasons.push(`${label}: unsupported left indicator '${c.left}'.`);
    }
    if (!VALID_INDICATORS.has(c.right)) {
      reasons.push(`${label}: unsupported right indicator '${c.right}'.`);
    }
    if (!VALID_OPERATORS.has(c.operator)) {
      reasons.push(`${label}: unsupported operator '${c.operator}'.`);
    }
    if (c.left === 'NUMBER' && (typeof c.leftValue !== 'number' || !Number.isFinite(c.leftValue))) {
      reasons.push(`${label}: left='NUMBER' requires finite numeric leftValue.`);
    }
    if (c.right === 'NUMBER' && (typeof c.rightValue !== 'number' || !Number.isFinite(c.rightValue))) {
      reasons.push(`${label}: right='NUMBER' requires finite numeric rightValue.`);
    }
    if (c.left === 'NUMBER' && c.right === 'NUMBER') {
      reasons.push(`${label}: cannot compare NUMBER to NUMBER.`);
    }
  };

  if (!Array.isArray(raw.entryConditions) || raw.entryConditions.length === 0 || raw.entryConditions.length > 6) {
    reasons.push('entryConditions must have 1 to 6 valid conditions.');
  } else {
    raw.entryConditions.forEach((c: any, idx: number) => validateCond(c, `entryConditions[${idx}]`));
  }

  if (!Array.isArray(raw.exitConditions) || raw.exitConditions.length > 6) {
    reasons.push('exitConditions must be an array with at most 6 conditions.');
  } else {
    raw.exitConditions.forEach((c: any, idx: number) => validateCond(c, `exitConditions[${idx}]`));
  }

  if (!raw.stopLoss || !['ATR', 'PERCENT'].includes(raw.stopLoss.type)) {
    reasons.push("stopLoss.type must be 'ATR' or 'PERCENT'.");
  } else if (typeof raw.stopLoss.value !== 'number' || !Number.isFinite(raw.stopLoss.value)) {
    reasons.push('stopLoss.value must be a finite number.');
  } else if (raw.stopLoss.type === 'ATR' && (raw.stopLoss.value < 1.0 || raw.stopLoss.value > 5.0)) {
    reasons.push('ATR stopLoss.value must be between 1.0 and 5.0.');
  } else if (raw.stopLoss.type === 'PERCENT' && (raw.stopLoss.value < 1.0 || raw.stopLoss.value > 15.0)) {
    reasons.push('PERCENT stopLoss.value must be between 1.0% and 15.0%.');
  }

  const timeStopDays = Number(raw.timeStopDays);
  if (!Number.isFinite(timeStopDays) || timeStopDays < 1 || timeStopDays > 30) {
    reasons.push('timeStopDays must be between 1 and 30.');
  }

  const maxPositions = Number(raw.maxPositions);
  if (!Number.isFinite(maxPositions) || maxPositions < 1 || maxPositions > 4) {
    reasons.push('maxPositions must be between 1 and 4.');
  }

  if (raw.takeProfitAtr !== undefined && (typeof raw.takeProfitAtr !== 'number' || raw.takeProfitAtr < 1.0 || raw.takeProfitAtr > 12.0)) {
    reasons.push('takeProfitAtr must be between 1.0 and 12.0.');
  }

  if (reasons.length > 0) {
    return { valid: false, reasons };
  }

  const spec: CustomStrategyRuleSpec = {
    id: `ai_${familyName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    familyName,
    description: String(raw.description || familyName).slice(0, 300),
    thesis: String(raw.thesis || '').slice(0, 400),
    universe,
    respectRegimeFilter: raw.respectRegimeFilter !== false, // Default true to enforce guardrail
    entryLogic: raw.entryLogic,
    entryConditions: raw.entryConditions,
    exitLogic: raw.exitLogic,
    exitConditions: raw.exitConditions || [],
    stopLoss: {
      type: raw.stopLoss.type,
      value: Number(raw.stopLoss.value),
    },
    takeProfitAtr: typeof raw.takeProfitAtr === 'number' ? raw.takeProfitAtr : undefined,
    trailingAtr: typeof raw.trailingAtr === 'number' && raw.trailingAtr >= 1.0 && raw.trailingAtr <= 5.0 ? raw.trailingAtr : undefined,
    timeStopDays: Math.round(timeStopDays),
    maxPositions: Math.round(maxPositions),
    positionSizePercent:
      typeof raw.positionSizePercent === 'number' && raw.positionSizePercent >= 3 && raw.positionSizePercent <= 25
        ? raw.positionSizePercent
        : undefined,
  };

  return { valid: true, spec, reasons: [] };
}

// Generate deduplicated candidate parameter sets across ALL 11 built-in families + validated AI proposals
export function generateAllFamilyCandidates(
  aiProposals: CustomStrategyRuleSpec[] = []
): OptimizerParameters[] {
  const candidates: OptimizerParameters[] = [];
  const seenSignatures = new Set<string>();

  function addUnique(p: OptimizerParameters) {
    const sig = JSON.stringify(p);
    if (!seenSignatures.has(sig)) {
      seenSignatures.add(sig);
      candidates.push(p);
    }
  }

  // Deterministic PRNG for stratified sampling
  let seed = 4242;
  function pseudoRandom() {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  }
  function pick<T>(arr: T[]): T {
    return arr[Math.floor(pseudoRandom() * arr.length)];
  }

  const mtfModes: MtfConfirmation[] = ['NONE', '1H_4H', '4H_1D', 'ALL_1H_4H_1D'];

  // -----------------------------------------------------------
  // FAMILY 1: MEAN_REVERSION (Lower BB or RSI<30 when ADX<20, exit middle BB, ATR stop)
  // -----------------------------------------------------------
  const mrBaselines: OptimizerParameters[] = [
    {
      family: 'MEAN_REVERSION',
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 5,
      atrStopMultiple: 2.0,
      bbStdDev: 2.0,
      rsiEntry: 30,
      adxMax: 20,
      bbExitTarget: 'MIDDLE',
      mtfConfirmation: 'NONE',
      respectRegimeFilter: true,
    },
    {
      family: 'MEAN_REVERSION',
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 5,
      atrStopMultiple: 2.5,
      bbStdDev: 1.8,
      rsiEntry: 32,
      adxMax: 22,
      bbExitTarget: 'MIDDLE',
      mtfConfirmation: '4H_1D',
      respectRegimeFilter: true,
    },
  ];
  mrBaselines.forEach(addUnique);

  const mrStdDevs = [1.8, 2.0, 2.2];
  const mrRsis = [25, 30, 35, 38];
  const mrAdxMax = [18, 20, 24, 28];
  const mrStops = [1.5, 2.0, 2.5, 3.0];
  const mrTimeStops = [3, 5, 7, 10];
  const mrMaxPos = [2, 3];
  const mrTargets: ('MIDDLE' | 'UPPER')[] = ['MIDDLE', 'UPPER'];
  let mrCount = mrBaselines.length;
  let attempts = 0;
  while (mrCount < 24 && attempts < 300) {
    attempts++;
    const before = candidates.length;
    addUnique({
      family: 'MEAN_REVERSION',
      timeframe: '4h',
      maxPositions: pick(mrMaxPos),
      timeStopDays: pick(mrTimeStops),
      atrStopMultiple: pick(mrStops),
      bbStdDev: pick(mrStdDevs),
      rsiEntry: pick(mrRsis),
      adxMax: pick(mrAdxMax),
      bbExitTarget: pick(mrTargets),
      mtfConfirmation: pick(['NONE', '1H_4H', '4H_1D']),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) mrCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 2: FEAR_BUYING (BTC/ETH small steps when F&G < 20, exit > 60)
  // -----------------------------------------------------------
  const fbEntryThresholds = [15, 18, 20, 22, 25];
  const fbExitThresholds = [55, 60, 65, 70];
  const fbStepSizes = [5, 8, 10];
  const fbCooldownDays = [1, 2, 3];
  const fbAtrStops = [2.5, 3.5, 4.5];

  addUnique({
    family: 'FEAR_BUYING',
    timeframe: '4h',
    maxPositions: 4,
    timeStopDays: 30,
    atrStopMultiple: 3.5,
    fngEntryThreshold: 20,
    fngExitThreshold: 60,
    stepSizePercent: 8,
    cooldownDays: 2,
    maxStepsPerCoin: 3,
    mtfConfirmation: 'NONE',
    respectRegimeFilter: false,
  });

  let fbCount = 1;
  attempts = 0;
  while (fbCount < 20 && attempts < 250) {
    attempts++;
    const before = candidates.length;
    addUnique({
      family: 'FEAR_BUYING',
      timeframe: '4h',
      maxPositions: 4,
      timeStopDays: pick([21, 30, 45]),
      atrStopMultiple: pick(fbAtrStops),
      fngEntryThreshold: pick(fbEntryThresholds),
      fngExitThreshold: pick(fbExitThresholds),
      stepSizePercent: pick(fbStepSizes),
      cooldownDays: pick(fbCooldownDays),
      maxStepsPerCoin: pick([2, 3, 4]),
      mtfConfirmation: 'NONE',
      respectRegimeFilter: false,
    });
    if (candidates.length > before) fbCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 3: VOLATILITY_BREAKOUT (Bollinger Squeeze breakout with volume)
  // -----------------------------------------------------------
  addUnique({
    family: 'VOLATILITY_BREAKOUT',
    timeframe: '4h',
    maxPositions: 3,
    timeStopDays: 7,
    atrStopMultiple: 2.0,
    squeezeLookback: 90,
    squeezePercentile: 25,
    volumeThreshold: 1.5,
    tp1AtrMultiplier: 3.0,
    tp2AtrMultiplier: 5.5,
    rsFilterEnabled: true,
    trailingMethod: 'ATR_TRAIL',
    mtfConfirmation: '1H_4H',
    respectRegimeFilter: true,
  });

  let vbCount = 1;
  attempts = 0;
  while (vbCount < 24 && attempts < 300) {
    attempts++;
    const before = candidates.length;
    const tp1 = pick([2.5, 3.0, 3.5]);
    let tp2 = pick([4.5, 5.5, 6.5]);
    if (tp2 <= tp1) tp2 = tp1 + 2.0;
    addUnique({
      family: 'VOLATILITY_BREAKOUT',
      timeframe: '4h',
      maxPositions: pick([2, 3, 4]),
      timeStopDays: pick([5, 7, 10]),
      atrStopMultiple: pick([1.5, 2.0, 2.5, 3.0]),
      squeezeLookback: pick([60, 90, 120]),
      squeezePercentile: pick([20, 25, 35]),
      volumeThreshold: pick([1.3, 1.5, 1.8, 2.2]),
      tp1AtrMultiplier: tp1,
      tp2AtrMultiplier: tp2,
      rsFilterEnabled: pick([true, false]),
      trailingMethod: pick(['ATR_TRAIL', 'BREAKEVEN_ONLY']),
      mtfConfirmation: pick(mtfModes),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) vbCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 4: RS_ROTATION (Hold top 2-3 strongest coins, rebalance weekly, cash on RISK_OFF)
  // -----------------------------------------------------------
  const rotTopKs = [2, 3];
  const rotMomLookbacks = [7, 14, 21, 30];
  const rotPosMom = [true, false];

  for (const topK of rotTopKs) {
    for (const lb of rotMomLookbacks) {
      for (const reqPos of rotPosMom) {
        addUnique({
          family: 'RS_ROTATION',
          timeframe: '4h',
          maxPositions: topK,
          timeStopDays: 30,
          atrStopMultiple: 3.0,
          topK,
          rebalanceDays: 7,
          momentumLookbackDays: lb,
          requirePositiveMomentum: reqPos,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        });
      }
    }
  }
  for (const mtf of ['1H_4H', '4H_1D', 'ALL_1H_4H_1D'] as MtfConfirmation[]) {
    for (const lb of [14, 21]) {
      addUnique({
        family: 'RS_ROTATION',
        timeframe: '4h',
        maxPositions: 2,
        timeStopDays: 30,
        atrStopMultiple: 3.0,
        topK: 2,
        rebalanceDays: 7,
        momentumLookbackDays: lb,
        requirePositiveMomentum: true,
        mtfConfirmation: mtf,
        respectRegimeFilter: true,
      });
    }
  }

  // -----------------------------------------------------------
  // FAMILY 5: TREND_FOLLOWING (Existing trend-following family + MTF)
  // -----------------------------------------------------------
  const tfBaselines: OptimizerParameters[] = [
    {
      family: 'TREND_FOLLOWING',
      fastEma: 21,
      midEma: 50,
      slowEma: 200,
      atrStopMultiple: 2.0,
      tp1AtrMultiplier: 3.0,
      tp2AtrMultiplier: 5.0,
      breakoutLookback: 20,
      volumeThreshold: 1.5,
      rsFilterEnabled: true,
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 5,
      trailingMethod: 'ATR_TRAIL',
      mtfConfirmation: 'NONE',
      respectRegimeFilter: true,
    },
    {
      family: 'TREND_FOLLOWING',
      fastEma: 21,
      midEma: 50,
      slowEma: 200,
      atrStopMultiple: 2.5,
      tp1AtrMultiplier: 3.0,
      tp2AtrMultiplier: 5.5,
      breakoutLookback: 20,
      volumeThreshold: 1.5,
      rsFilterEnabled: true,
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 7,
      trailingMethod: 'ATR_TRAIL',
      mtfConfirmation: 'ALL_1H_4H_1D',
      respectRegimeFilter: true,
    },
  ];
  tfBaselines.forEach(addUnique);

  let tfCount = tfBaselines.length;
  attempts = 0;
  while (tfCount < 28 && attempts < 400) {
    attempts++;
    const before = candidates.length;
    const fastEma = pick([9, 13, 21]);
    let midEma = pick([34, 50]);
    if (midEma <= fastEma) midEma = 50;
    let slowEma = pick([100, 200]);
    if (slowEma <= midEma) slowEma = 200;
    const tp1 = pick([2.5, 3.0, 3.5]);
    let tp2 = pick([4.5, 5.0, 6.0]);
    if (tp2 <= tp1) tp2 = tp1 + 2.0;

    addUnique({
      family: 'TREND_FOLLOWING',
      fastEma,
      midEma,
      slowEma,
      atrStopMultiple: pick([1.5, 2.0, 2.5, 3.0, 3.5]),
      tp1AtrMultiplier: tp1,
      tp2AtrMultiplier: tp2,
      breakoutLookback: pick([10, 15, 20, 30, 45]),
      volumeThreshold: pick([1.2, 1.5, 1.8]),
      rsFilterEnabled: pick([true, false]),
      timeframe: '4h',
      maxPositions: pick([2, 3, 4]),
      timeStopDays: pick([3, 5, 7, 10]),
      trailingMethod: pick(['ATR_TRAIL', 'BREAKEVEN_ONLY']),
      mtfConfirmation: pick(mtfModes),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) tfCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 6: SHORT_TREND_FOLLOWING (USDT-M Perp Shorts in RISK_OFF, <=2x)
  // -----------------------------------------------------------
  const stfBaselines: OptimizerParameters[] = [
    {
      family: 'SHORT_TREND_FOLLOWING',
      fastEma: 21,
      midEma: 50,
      slowEma: 200,
      atrStopMultiple: 2.0,
      tp1AtrMultiplier: 3.0,
      tp2AtrMultiplier: 5.0,
      breakoutLookback: 20,
      volumeThreshold: 1.5,
      rsFilterEnabled: true,
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 5,
      trailingMethod: 'ATR_TRAIL',
      leverage: 2.0,
      mtfConfirmation: 'NONE',
      respectRegimeFilter: true,
    },
    {
      family: 'SHORT_TREND_FOLLOWING',
      fastEma: 13,
      midEma: 50,
      slowEma: 200,
      atrStopMultiple: 2.5,
      tp1AtrMultiplier: 3.0,
      tp2AtrMultiplier: 5.5,
      breakoutLookback: 15,
      volumeThreshold: 1.4,
      rsFilterEnabled: false,
      timeframe: '4h',
      maxPositions: 3,
      timeStopDays: 7,
      trailingMethod: 'ATR_TRAIL',
      leverage: 2.0,
      mtfConfirmation: '1H_4H',
      respectRegimeFilter: true,
    },
  ];
  stfBaselines.forEach(addUnique);

  let stfCount = stfBaselines.length;
  attempts = 0;
  while (stfCount < 24 && attempts < 300) {
    attempts++;
    const before = candidates.length;
    const fastEma = pick([9, 13, 21]);
    let midEma = pick([34, 50]);
    if (midEma <= fastEma) midEma = 50;
    const slowEma = pick([100, 200]);
    const tp1 = pick([2.5, 3.0, 3.5]);
    let tp2 = pick([4.5, 5.0, 6.0]);
    if (tp2 <= tp1) tp2 = tp1 + 2.0;

    addUnique({
      family: 'SHORT_TREND_FOLLOWING',
      fastEma,
      midEma,
      slowEma,
      atrStopMultiple: pick([1.5, 2.0, 2.5, 3.0]),
      tp1AtrMultiplier: tp1,
      tp2AtrMultiplier: tp2,
      breakoutLookback: pick([10, 15, 20, 30]),
      volumeThreshold: pick([1.2, 1.5, 1.8]),
      rsFilterEnabled: pick([true, false]),
      timeframe: '4h',
      maxPositions: pick([2, 3, 4]),
      timeStopDays: pick([5, 7, 10]),
      trailingMethod: pick(['ATR_TRAIL', 'BREAKEVEN_ONLY']),
      leverage: pick([1.5, 2.0]),
      mtfConfirmation: pick(mtfModes),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) stfCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 7: SHORT_VOLATILITY_BREAKOUT (Downside BB squeeze breakdown in RISK_OFF)
  // -----------------------------------------------------------
  addUnique({
    family: 'SHORT_VOLATILITY_BREAKOUT',
    timeframe: '4h',
    maxPositions: 3,
    timeStopDays: 7,
    atrStopMultiple: 2.0,
    squeezeLookback: 90,
    squeezePercentile: 25,
    volumeThreshold: 1.5,
    tp1AtrMultiplier: 3.0,
    tp2AtrMultiplier: 5.5,
    rsFilterEnabled: true,
    trailingMethod: 'ATR_TRAIL',
    leverage: 2.0,
    mtfConfirmation: '1H_4H',
    respectRegimeFilter: true,
  });

  let svbCount = 1;
  attempts = 0;
  while (svbCount < 22 && attempts < 280) {
    attempts++;
    const before = candidates.length;
    const tp1 = pick([2.5, 3.0, 3.5]);
    let tp2 = pick([4.5, 5.5, 6.5]);
    if (tp2 <= tp1) tp2 = tp1 + 2.0;
    addUnique({
      family: 'SHORT_VOLATILITY_BREAKOUT',
      timeframe: '4h',
      maxPositions: pick([2, 3, 4]),
      timeStopDays: pick([5, 7, 10]),
      atrStopMultiple: pick([1.5, 2.0, 2.5, 3.0]),
      squeezeLookback: pick([60, 90, 120]),
      squeezePercentile: pick([20, 25, 35]),
      volumeThreshold: pick([1.3, 1.5, 1.8]),
      tp1AtrMultiplier: tp1,
      tp2AtrMultiplier: tp2,
      rsFilterEnabled: pick([true, false]),
      trailingMethod: pick(['ATR_TRAIL', 'BREAKEVEN_ONLY']),
      leverage: pick([1.5, 2.0]),
      mtfConfirmation: pick(mtfModes),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) svbCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 8: SHORT_MEAN_REVERSION (Sell rallies to upper BB / overbought RSI in RISK_OFF)
  // -----------------------------------------------------------
  addUnique({
    family: 'SHORT_MEAN_REVERSION',
    timeframe: '4h',
    maxPositions: 3,
    timeStopDays: 5,
    atrStopMultiple: 2.0,
    bbStdDev: 2.0,
    rsiEntry: 68,
    adxMax: 25,
    bbExitTarget: 'MIDDLE',
    leverage: 2.0,
    mtfConfirmation: 'NONE',
    respectRegimeFilter: true,
  });

  let smrCount = 1;
  attempts = 0;
  while (smrCount < 22 && attempts < 280) {
    attempts++;
    const before = candidates.length;
    addUnique({
      family: 'SHORT_MEAN_REVERSION',
      timeframe: '4h',
      maxPositions: pick([2, 3]),
      timeStopDays: pick([3, 5, 7, 10]),
      atrStopMultiple: pick([1.5, 2.0, 2.5, 3.0]),
      bbStdDev: pick([1.8, 2.0, 2.2]),
      rsiEntry: pick([62, 65, 68, 72]),
      adxMax: pick([22, 26, 30, 35]),
      bbExitTarget: pick(['MIDDLE', 'UPPER']),
      leverage: pick([1.5, 2.0]),
      mtfConfirmation: pick(['NONE', '1H_4H', '4H_1D']),
      respectRegimeFilter: true,
    });
    if (candidates.length > before) smrCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 9: SHORT_RS_ROTATION (Short top 2-3 weakest coins vs BTC in RISK_OFF, cash in RISK_ON)
  // -----------------------------------------------------------
  for (const topK of [2, 3]) {
    for (const lb of [7, 14, 21, 30]) {
      for (const reqNeg of [true, false]) {
        addUnique({
          family: 'SHORT_RS_ROTATION',
          timeframe: '4h',
          maxPositions: topK,
          timeStopDays: 30,
          atrStopMultiple: 3.0,
          topK,
          rebalanceDays: 7,
          momentumLookbackDays: lb,
          requirePositiveMomentum: reqNeg,
          leverage: 2.0,
          mtfConfirmation: 'NONE',
          respectRegimeFilter: true,
        });
      }
    }
  }
  for (const mtf of ['1H_4H', '4H_1D', 'ALL_1H_4H_1D'] as MtfConfirmation[]) {
    addUnique({
      family: 'SHORT_RS_ROTATION',
      timeframe: '4h',
      maxPositions: 2,
      timeStopDays: 30,
      atrStopMultiple: 3.0,
      topK: 2,
      rebalanceDays: 7,
      momentumLookbackDays: 14,
      requirePositiveMomentum: true,
      leverage: 2.0,
      mtfConfirmation: mtf,
      respectRegimeFilter: true,
    });
  }

  // -----------------------------------------------------------
  // FAMILY 10: GRID_TRADING (Auto BB/ATR range in ranging markets, 10-20 levels, 1-ATR breakout stop)
  // -----------------------------------------------------------
  addUnique({
    family: 'GRID_TRADING',
    timeframe: '4h',
    maxPositions: 2,
    timeStopDays: 21,
    atrStopMultiple: 1.0,
    gridLevels: 15,
    gridBandStdDev: 2.0,
    gridBreakoutAtrMult: 1.0,
    adxMax: 24,
    bbStdDev: 2.0,
    mtfConfirmation: 'NONE',
    respectRegimeFilter: false,
  });

  let gridCount = 1;
  attempts = 0;
  while (gridCount < 20 && attempts < 240) {
    attempts++;
    const before = candidates.length;
    const sd = pick([1.8, 2.0, 2.2]);
    addUnique({
      family: 'GRID_TRADING',
      timeframe: '4h',
      maxPositions: pick([2, 3]),
      timeStopDays: pick([14, 21, 30]),
      atrStopMultiple: 1.0,
      gridLevels: pick([10, 12, 15, 18, 20]),
      gridBandStdDev: sd,
      gridBreakoutAtrMult: 1.0,
      adxMax: pick([20, 24, 28, 32]),
      bbStdDev: sd,
      mtfConfirmation: pick(['NONE', '1H_4H', '4H_1D']),
      respectRegimeFilter: false,
    });
    if (candidates.length > before) gridCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 11: FUNDING_CARRY (Market-neutral spot LONG + perp SHORT when 8h funding > threshold)
  // -----------------------------------------------------------
  addUnique({
    family: 'FUNDING_CARRY',
    timeframe: '4h',
    maxPositions: 3,
    timeStopDays: 60,
    atrStopMultiple: 3.0,
    fundingEntryThreshold: 0.00015, // 0.015% per 8h (~16.4% APR)
    fundingExitThreshold: 0.00005, // 0.005% per 8h
    leverage: 2.0,
    mtfConfirmation: 'NONE',
    respectRegimeFilter: false,
  });

  const fcEntries = [0.0001, 0.00012, 0.00015, 0.0002, 0.00025];
  const fcExits = [-0.00005, 0.0, 0.00005];
  const fcLevs = [1.0, 2.0];
  let fcCount = 1;
  attempts = 0;
  while (fcCount < 18 && attempts < 200) {
    attempts++;
    const before = candidates.length;
    const ent = pick(fcEntries);
    const ex = pick(fcExits);
    if (ex >= ent) continue;
    addUnique({
      family: 'FUNDING_CARRY',
      timeframe: '4h',
      maxPositions: pick([2, 3, 4]),
      timeStopDays: 60,
      atrStopMultiple: 3.0,
      fundingEntryThreshold: ent,
      fundingExitThreshold: ex,
      leverage: pick(fcLevs),
      mtfConfirmation: 'NONE',
      respectRegimeFilter: false,
    });
    if (candidates.length > before) fcCount++;
  }

  // -----------------------------------------------------------
  // FAMILY 12: AI_PROPOSED (Validated Gemini Pro JSON rule specs)
  // -----------------------------------------------------------
  for (const spec of aiProposals) {
    addUnique({
      family: 'AI_PROPOSED',
      timeframe: '4h',
      maxPositions: spec.maxPositions,
      timeStopDays: spec.timeStopDays,
      atrStopMultiple: spec.stopLoss.type === 'ATR' ? spec.stopLoss.value : 2.0,
      customRuleSpec: spec,
      mtfConfirmation: 'NONE',
      respectRegimeFilter: spec.respectRegimeFilter,
    });
  }

  return candidates;
}

export function getCandidateMetadata(p: OptimizerParameters): {
  name: string;
  parameterSummary: string;
  simplicityScore: number;
} {
  const mtfSuffix = p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` • MTF ${p.mtfConfirmation}` : '';
  const levSuffix = p.leverage && p.leverage > 1 ? ` • ${p.leverage}x Perp` : '';

  switch (p.family) {
    case 'MEAN_REVERSION':
      return {
        name: `MeanRev BB(${p.bbStdDev}σ) RSI<${p.rsiEntry} ADX<${p.adxMax}${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `BB 20/${p.bbStdDev}σ • RSI<${p.rsiEntry} • ADX<${p.adxMax} • Exit ${p.bbExitTarget} • Stop ${p.atrStopMultiple}x ATR • TS ${p.timeStopDays}d${mtfSuffix}`,
        simplicityScore: 95 - (p.bbStdDev !== 2.0 ? 5 : 0) - (p.rsiEntry !== 30 ? 5 : 0),
      };
    case 'FEAR_BUYING':
      return {
        name: `FearBuy F&G<${p.fngEntryThreshold}→>${p.fngExitThreshold} (${p.stepSizePercent}%/step)`,
        parameterSummary: `BTC/ETH • Entry F&G<${p.fngEntryThreshold} • Exit>${p.fngExitThreshold} • Step ${p.stepSizePercent}% q${p.cooldownDays}d (max ${p.maxStepsPerCoin}) • Stop ${p.atrStopMultiple}x ATR`,
        simplicityScore: 100 - (p.fngEntryThreshold !== 20 ? 5 : 0) - (p.fngExitThreshold !== 60 ? 5 : 0),
      };
    case 'VOLATILITY_BREAKOUT':
      return {
        name: `VolSqueeze P${p.squeezePercentile}/LB${p.squeezeLookback} Vol>${p.volumeThreshold}x${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `Squeeze <=P${p.squeezePercentile} (${p.squeezeLookback}b) • Vol>${p.volumeThreshold}x • ATR ${p.atrStopMultiple}x • TP ${p.tp1AtrMultiplier}/${p.tp2AtrMultiplier} • TS ${p.timeStopDays}d${mtfSuffix}`,
        simplicityScore: 90 - (p.squeezePercentile !== 25 ? 5 : 0),
      };
    case 'RS_ROTATION':
      return {
        name: `RS-Rotation Top${p.topK} (${p.momentumLookbackDays}d Mom, ${p.rebalanceDays}d Rebal)${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `Top ${p.topK} Coins • ${p.momentumLookbackDays}d Rank • Rebal ${p.rebalanceDays}d • ${p.requirePositiveMomentum ? 'Mom>0' : 'All'} • Stop ${p.atrStopMultiple}x ATR • Cash in RISK_OFF${mtfSuffix}`,
        simplicityScore: 98 - (p.rebalanceDays !== 7 ? 8 : 0),
      };
    case 'SHORT_TREND_FOLLOWING':
      return {
        name: `ShortTrend-${p.fastEma}/${p.midEma} ${p.leverage || 2}x ATR${p.atrStopMultiple}x${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `SHORT RISK_OFF • EMA ${p.fastEma}/${p.midEma}/${p.slowEma} • ATR ${p.atrStopMultiple}x • TP ${p.tp1AtrMultiplier}/${p.tp2AtrMultiplier} • LB ${p.breakoutLookback}b${levSuffix}${mtfSuffix}`,
        simplicityScore: 90 - (p.fastEma !== 21 ? 5 : 0),
      };
    case 'SHORT_VOLATILITY_BREAKOUT':
      return {
        name: `ShortSqueeze P${p.squeezePercentile}/LB${p.squeezeLookback} ${p.leverage || 2}x${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `SHORT RISK_OFF • Squeeze <=P${p.squeezePercentile} • Vol>${p.volumeThreshold}x • ATR ${p.atrStopMultiple}x${levSuffix}${mtfSuffix}`,
        simplicityScore: 88,
      };
    case 'SHORT_MEAN_REVERSION':
      return {
        name: `ShortMeanRev BB(${p.bbStdDev}σ) RSI>${p.rsiEntry} ${p.leverage || 2}x${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `SHORT RISK_OFF • Upper BB ${p.bbStdDev}σ • RSI>${p.rsiEntry} • ADX<${p.adxMax} • Stop ${p.atrStopMultiple}x ATR${levSuffix}${mtfSuffix}`,
        simplicityScore: 90,
      };
    case 'SHORT_RS_ROTATION':
      return {
        name: `Short-RS Weakest${p.topK} (${p.momentumLookbackDays}d) ${p.leverage || 2}x${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `SHORT Weakest ${p.topK} in RISK_OFF • ${p.momentumLookbackDays}d Rank • Rebal ${p.rebalanceDays}d • Cash in RISK_ON${levSuffix}${mtfSuffix}`,
        simplicityScore: 94,
      };
    case 'GRID_TRADING':
      return {
        name: `Grid-${p.gridLevels}Lvls BB(${p.gridBandStdDev}σ) ADX<${p.adxMax}${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `${p.gridLevels} Rungs • BB ${p.gridBandStdDev}σ Range • ADX<${p.adxMax} • Breakout Stop ${p.gridBreakoutAtrMult || 1}x ATR${mtfSuffix}`,
        simplicityScore: 92,
      };
    case 'FUNDING_CARRY':
      return {
        name: `FundingCarry ≥${((p.fundingEntryThreshold || 0.00015) * 100).toFixed(3)}% (${p.leverage || 2}x Perp)`,
        parameterSummary: `Delta-Neutral Spot+Perp • Entry ≥${((p.fundingEntryThreshold || 0.00015) * 100).toFixed(3)}%/8h • Exit ≤${((p.fundingExitThreshold || 0) * 100).toFixed(3)}%${levSuffix}`,
        simplicityScore: 96,
      };
    case 'AI_PROPOSED': {
      const spec = p.customRuleSpec!;
      return {
        name: `AI-${spec.familyName}`,
        parameterSummary: `${spec.universe} • ${spec.entryConditions.length} Entry (${spec.entryLogic}) • Stop ${spec.stopLoss.value}${spec.stopLoss.type === 'ATR' ? 'xATR' : '%'} • TS ${spec.timeStopDays}d`,
        simplicityScore: Math.max(50, 95 - spec.entryConditions.length * 5 - spec.exitConditions.length * 5),
      };
    }
    case 'TREND_FOLLOWING':
    default:
      return {
        name: `Trend-${p.fastEma}/${p.midEma} ATR${p.atrStopMultiple}x [TP${p.tp1AtrMultiplier}/${p.tp2AtrMultiplier}, LB${p.breakoutLookback}, TS${p.timeStopDays}d${p.rsFilterEnabled ? ', +RS' : ''}]${p.mtfConfirmation && p.mtfConfirmation !== 'NONE' ? ` [${p.mtfConfirmation}]` : ''}`,
        parameterSummary: `EMA ${p.fastEma}/${p.midEma}/${p.slowEma} • ATR ${p.atrStopMultiple}x • TP ${p.tp1AtrMultiplier}/${p.tp2AtrMultiplier} • LB ${p.breakoutLookback}b • ${p.rsFilterEnabled ? 'RS ON' : 'RS OFF'} • TS ${p.timeStopDays}d${mtfSuffix}`,
        simplicityScore: 90 - (p.fastEma !== 21 ? 5 : 0) - (p.midEma !== 50 ? 5 : 0) - (p.slowEma !== 200 ? 10 : 0),
      };
  }
}

// Precomputed multi-indicator cache across the entire 3-year dataset
export interface IndicatorCache {
  emas: Record<string, Record<number, number[]>>;
  atrs: Record<string, number[]>;
  rsis: Record<string, number[]>;
  adxs: Record<string, number[]>;
  macds: Record<string, { macdLine: number[]; signalLine: number[]; histogram: number[] }>;
  bbs: Record<
    string,
    Record<number, { upper: number[]; middle: number[]; lower: number[]; bandwidth: number[]; percentB: number[] }>
  >;
  avgVol20: Record<string, number[]>;
  h1Bull: Record<string, Uint8Array>;
  h1Bear: Record<string, Uint8Array>;
  d1Bull: Record<string, Uint8Array>;
  d1Bear: Record<string, Uint8Array>;
  btcDailyEma200: number[];
  btcDailyCloses: number[];
  btc4hEma50: number[];
  btc4hEma200: number[];
  fngSorted: HistoricalFngPoint[];
  fundingSorted: Record<string, FundingRatePoint[]>;
  candles1h: Record<string, Candle[]>;
  hasReal1hData: boolean;
  getDailyInfoAt: (timestampSec: number) => { close: number; ema200: number };
  getFngAt: (timestampSec: number) => number | null;
  getFundingAt: (symbol: string, timestampSec: number) => number;
  get1hBarsFor4hBar: (symbol: string, barStartSec: number) => Candle[];
}

export function buildIndicatorCache(
  candlesBySymbol: Record<string, Candle[]>,
  btcDailyCandles: Candle[],
  fngHistory: HistoricalFngPoint[] = [],
  candles1hBySymbol: Record<string, Candle[]> = {},
  fundingHistoryBySymbol: Record<string, FundingRatePoint[]> = {}
): IndicatorCache {
  const emas: Record<string, Record<number, number[]>> = {};
  const atrs: Record<string, number[]> = {};
  const rsis: Record<string, number[]> = {};
  const adxs: Record<string, number[]> = {};
  const macds: Record<string, { macdLine: number[]; signalLine: number[]; histogram: number[] }> = {};
  const bbs: Record<
    string,
    Record<number, { upper: number[]; middle: number[]; lower: number[]; bandwidth: number[]; percentB: number[] }>
  > = {};
  const avgVol20: Record<string, number[]> = {};
  const h1Bull: Record<string, Uint8Array> = {};
  const h1Bear: Record<string, Uint8Array> = {};
  const d1Bull: Record<string, Uint8Array> = {};
  const d1Bear: Record<string, Uint8Array> = {};

  const neededEmaPeriods = [9, 13, 21, 34, 50, 100, 200];
  const neededBbStdDevs = [1.8, 2.0, 2.2];

  for (const [sym, candles] of Object.entries(candlesBySymbol)) {
    const closes = candles.map((c) => c.close);
    emas[sym] = {};
    for (const p of neededEmaPeriods) {
      emas[sym][p] = calculateEma(closes, p);
    }
    atrs[sym] = calculateAtr(candles, 14);
    rsis[sym] = calculateRSI(closes, 14);
    adxs[sym] = calculateADX(candles, 14);
    macds[sym] = calculateMACD(closes, 12, 26, 9);

    bbs[sym] = {};
    for (const sd of neededBbStdDevs) {
      bbs[sym][sd] = calculateBollingerBands(closes, 20, sd);
    }

    const vols = new Array(candles.length).fill(0);
    let volSum = 0;
    for (let i = 0; i < candles.length; i++) {
      volSum += candles[i].volume;
      if (i >= 20) volSum -= candles[i - 20].volume;
      vols[i] = i >= 19 ? volSum / 20 : volSum / (i + 1);
    }
    avgVol20[sym] = vols;

    // 1d MTF alignment built directly from completed daily buckets of 4h bars (zero lookahead)
    const dBull = new Uint8Array(candles.length);
    const dBear = new Uint8Array(candles.length);
    let curDay = -1;
    let dayClose = closes[0] || 0;
    let dEma21 = dayClose;
    let dEma50 = dayClose;
    const k21 = 2 / 22;
    const k50 = 2 / 51;
    let lastCompletedBull = 1;
    let lastCompletedBear = 1;
    for (let i = 0; i < candles.length; i++) {
      const dayBucket = Math.floor(candles[i].time / 86400);
      if (curDay !== -1 && dayBucket !== curDay) {
        dEma21 = dayClose * k21 + dEma21 * (1 - k21);
        dEma50 = dayClose * k50 + dEma50 * (1 - k50);
        lastCompletedBull = dayClose > dEma21 && dEma21 > dEma50 ? 1 : 0;
        lastCompletedBear = dayClose < dEma21 && dEma21 < dEma50 ? 1 : 0;
      }
      curDay = dayBucket;
      dayClose = candles[i].close;
      dBull[i] = lastCompletedBull;
      dBear[i] = lastCompletedBear;
    }
    d1Bull[sym] = dBull;
    d1Bear[sym] = dBear;

    // 1h MTF alignment from real 1h Binance klines (or 4h EMA9/21 fallback if 1h missing)
    const b1Bull = new Uint8Array(candles.length);
    const b1Bear = new Uint8Array(candles.length);
    const c1h = candles1hBySymbol[sym];
    if (c1h && c1h.length >= 50) {
      const c1Closes = c1h.map((c) => c.close);
      const ema21_1h = calculateEma(c1Closes, 21);
      const ema50_1h = calculateEma(c1Closes, 50);
      let hIdx = 0;
      for (let i = 0; i < candles.length; i++) {
        const cutoff = candles[i].time + 3 * 3600;
        while (hIdx + 1 < c1h.length && c1h[hIdx + 1].time <= cutoff) {
          hIdx++;
        }
        const px1h = c1Closes[hIdx] || candles[i].close;
        const e21 = ema21_1h[hIdx] || px1h;
        const e50 = ema50_1h[hIdx] || px1h;
        b1Bull[i] = px1h > e21 && e21 > e50 ? 1 : 0;
        b1Bear[i] = px1h < e21 && e21 < e50 ? 1 : 0;
      }
    } else {
      for (let i = 0; i < candles.length; i++) {
        const e9 = emas[sym][9][i] || closes[i];
        const e21 = emas[sym][21][i] || closes[i];
        b1Bull[i] = closes[i] > e9 && e9 > e21 ? 1 : 0;
        b1Bear[i] = closes[i] < e9 && e9 < e21 ? 1 : 0;
      }
    }
    h1Bull[sym] = b1Bull;
    h1Bear[sym] = b1Bear;
  }

  const btcDailyCloses = btcDailyCandles.map((c) => c.close);
  const btcDailyEma200 = calculateEma(btcDailyCloses, 200);

  const btc4h = candlesBySymbol['BTCUSDT'] || Object.values(candlesBySymbol)[0];
  const btc4hCloses = (btc4h || []).map((c) => c.close);
  const btc4hEma50 = calculateEma(btc4hCloses, 50);
  const btc4hEma200 = calculateEma(btc4hCloses, 200);

  const fngSorted = [...fngHistory].sort((a, b) => a.timestamp - b.timestamp);
  const fundingSorted: Record<string, FundingRatePoint[]> = {};
  for (const [sym, arr] of Object.entries(fundingHistoryBySymbol)) {
    fundingSorted[sym] = [...arr].sort((a, b) => a.fundingTime - b.fundingTime);
  }

  function getDailyInfoAt(timestampSec: number): { close: number; ema200: number } {
    let low = 0;
    let high = btcDailyCandles.length - 1;
    let bestIdx = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (btcDailyCandles[mid].time <= timestampSec) {
        bestIdx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return {
      close: btcDailyCandles[bestIdx]?.close || 80000,
      ema200: btcDailyEma200[bestIdx] ?? (btcDailyCandles[bestIdx]?.close || 75000),
    };
  }

  function getFngAt(timestampSec: number): number | null {
    if (fngSorted.length === 0) return null;
    if (timestampSec < fngSorted[0].timestamp) return null;
    let low = 0;
    let high = fngSorted.length - 1;
    let bestIdx = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (fngSorted[mid].timestamp <= timestampSec) {
        bestIdx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return fngSorted[bestIdx].value;
  }

  function getFundingAt(symbol: string, timestampSec: number): number {
    const arr = fundingSorted[symbol];
    if (!arr || arr.length === 0) return 0;
    if (timestampSec < arr[0].fundingTime) return 0;
    let low = 0;
    let high = arr.length - 1;
    let bestIdx = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (arr[mid].fundingTime <= timestampSec) {
        bestIdx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return arr[bestIdx].fundingRate;
  }

  const btc1hLen = (candles1hBySymbol['BTCUSDT'] || Object.values(candles1hBySymbol)[0] || []).length;
  const hasReal1hData = btc1hLen >= 3000;

  function get1hBarsFor4hBar(symbol: string, barStartSec: number): Candle[] {
    const arr = candles1hBySymbol[symbol];
    if (!arr || arr.length === 0) return [];
    const barEndSec = barStartSec + 4 * 3600;
    let low = 0;
    let high = arr.length - 1;
    let firstIdx = arr.length;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (arr[mid].time >= barStartSec) {
        firstIdx = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    const out: Candle[] = [];
    for (let i = firstIdx; i < arr.length && arr[i].time < barEndSec; i++) {
      out.push(arr[i]);
    }
    return out;
  }

  return {
    emas,
    atrs,
    rsis,
    adxs,
    macds,
    bbs,
    avgVol20,
    h1Bull,
    h1Bear,
    d1Bull,
    d1Bear,
    btcDailyEma200,
    btcDailyCloses,
    btc4hEma50,
    btc4hEma200,
    fngSorted,
    fundingSorted,
    candles1h: candles1hBySymbol,
    hasReal1hData,
    getDailyInfoAt,
    getFngAt,
    getFundingAt,
    get1hBarsFor4hBar,
  };
}

export function checkMtfAlignment(
  direction: 'BULL' | 'BEAR',
  mtf: MtfConfirmation | undefined,
  sym: string,
  barIdx: number,
  cache: IndicatorCache
): boolean {
  if (!mtf || mtf === 'NONE') return true;
  if (mtf === '1H_4H') {
    return direction === 'BULL' ? cache.h1Bull[sym]?.[barIdx] !== 0 : cache.h1Bear[sym]?.[barIdx] !== 0;
  }
  if (mtf === '4H_1D') {
    return direction === 'BULL' ? cache.d1Bull[sym]?.[barIdx] !== 0 : cache.d1Bear[sym]?.[barIdx] !== 0;
  }
  // ALL_1H_4H_1D
  const h1Ok = direction === 'BULL' ? cache.h1Bull[sym]?.[barIdx] !== 0 : cache.h1Bear[sym]?.[barIdx] !== 0;
  const d1Ok = direction === 'BULL' ? cache.d1Bull[sym]?.[barIdx] !== 0 : cache.d1Bear[sym]?.[barIdx] !== 0;
  return h1Ok && d1Ok;
}

export interface SimulatedTrade {
  symbol: string;
  side: 'LONG' | 'SHORT' | 'CARRY' | 'GRID';
  entryTime: number;
  exitTime: number;
  entryBar: number;
  exitBar: number;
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

export interface WindowSimulationOutput {
  metrics: CandidateMetrics;
  trades: SimulatedTrade[];
  barReturns: number[]; // Per-bar % return over [startBar, endBar)
  seriesPoints?: Array<{ time: number; equity: number; isRiskOff: boolean }>;
}

export function computeMetricsFromTrades(
  trades: SimulatedTrade[],
  startingBalance = 10000,
  equityCurvePoints: number[] = []
): CandidateMetrics {
  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.pnl > 0).length;
  const losingTrades = trades.filter((t) => t.pnl <= 0).length;
  const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
  const netPnl = trades.reduce((acc, t) => acc + t.pnl, 0);
  const netPnlPercent = (netPnl / startingBalance) * 100;

  const grossWins = trades.filter((t) => t.pnl > 0).reduce((acc, t) => acc + t.pnl, 0);
  const grossLosses = Math.abs(trades.filter((t) => t.pnl < 0).reduce((acc, t) => acc + t.pnl, 0));
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? 99 : 0;
  const expectancy = totalTrades > 0 ? netPnl / totalTrades : 0;

  let maxDrawdown = 0;
  if (equityCurvePoints.length > 0) {
    let peak = startingBalance;
    for (const eq of equityCurvePoints) {
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }
  } else if (trades.length > 0) {
    let running = startingBalance;
    let peak = startingBalance;
    for (const t of trades) {
      running += t.pnl;
      if (running > peak) peak = running;
      const dd = peak > 0 ? ((peak - running) / peak) * 100 : 0;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }
  }

  const returns = trades.map((t) => t.pnlPercent);
  const meanReturn = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 0
      ? returns.reduce((a, b) => a + Math.pow(b - meanReturn, 2), 0) / returns.length
      : 0;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? (meanReturn / stdDev) * Math.sqrt(252) : 0;

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    winRate: Number(winRate.toFixed(1)),
    netPnl: Number(netPnl.toFixed(2)),
    netPnlPercent: Number(netPnlPercent.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    maxDrawdownPercent: Number(maxDrawdown.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
  };
}

// Helper to resolve DSL indicator value for a symbol at a specific bar index
function resolveDslIndicatorValue(
  name: DslIndicatorName,
  literalVal: number | undefined,
  sym: string,
  barIdx: number,
  candlesBySymbol: Record<string, Candle[]>,
  cache: IndicatorCache
): number | null {
  if (name === 'NUMBER') return literalVal ?? 0;
  const candles = candlesBySymbol[sym];
  const c = candles?.[barIdx];
  if (!c) return null;
  const btc4h = candlesBySymbol['BTCUSDT'];

  switch (name) {
    case 'PRICE':
      return c.close;
    case 'EMA_9':
      return cache.emas[sym]?.[9]?.[barIdx] ?? null;
    case 'EMA_21':
      return cache.emas[sym]?.[21]?.[barIdx] ?? null;
    case 'EMA_50':
      return cache.emas[sym]?.[50]?.[barIdx] ?? null;
    case 'EMA_200':
      return cache.emas[sym]?.[200]?.[barIdx] ?? null;
    case 'RSI_14':
      return cache.rsis[sym]?.[barIdx] ?? null;
    case 'ADX_14':
      return cache.adxs[sym]?.[barIdx] ?? null;
    case 'BB_UPPER':
      return cache.bbs[sym]?.[2.0]?.upper[barIdx] ?? null;
    case 'BB_MIDDLE':
      return cache.bbs[sym]?.[2.0]?.middle[barIdx] ?? null;
    case 'BB_LOWER':
      return cache.bbs[sym]?.[2.0]?.lower[barIdx] ?? null;
    case 'BB_PERCENT_B':
      return cache.bbs[sym]?.[2.0]?.percentB[barIdx] ?? null;
    case 'BB_BANDWIDTH':
      return cache.bbs[sym]?.[2.0]?.bandwidth[barIdx] ?? null;
    case 'MACD_HIST':
      return cache.macds[sym]?.histogram[barIdx] ?? null;
    case 'MACD_LINE':
      return cache.macds[sym]?.macdLine[barIdx] ?? null;
    case 'MACD_SIGNAL':
      return cache.macds[sym]?.signalLine[barIdx] ?? null;
    case 'VOLUME_RATIO': {
      const avg = cache.avgVol20[sym]?.[barIdx] || 1;
      return avg > 0 ? c.volume / avg : 1;
    }
    case 'RS_30D': {
      if (barIdx < 180 || !btc4h?.[barIdx - 180]) return 0;
      const symRet = (c.close - candles[barIdx - 180].close) / candles[barIdx - 180].close;
      const btcRet = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
      return (symRet - btcRet) * 100;
    }
    case 'FNG_INDEX':
      return cache.getFngAt(c.time);
    case 'ATR_PERCENT': {
      const atr = cache.atrs[sym]?.[barIdx] || 0;
      return c.close > 0 ? (atr / c.close) * 100 : 0;
    }
    default:
      return null;
  }
}

function evaluateDslCondition(
  cond: DslCondition,
  sym: string,
  barIdx: number,
  candlesBySymbol: Record<string, Candle[]>,
  cache: IndicatorCache
): boolean {
  const lNow = resolveDslIndicatorValue(cond.left, cond.leftValue, sym, barIdx, candlesBySymbol, cache);
  const rNow = resolveDslIndicatorValue(cond.right, cond.rightValue, sym, barIdx, candlesBySymbol, cache);
  if (lNow === null || rNow === null) return false;

  switch (cond.operator) {
    case '>':
      return lNow > rNow;
    case '<':
      return lNow < rNow;
    case '>=':
      return lNow >= rNow;
    case '<=':
      return lNow <= rNow;
    case 'CROSSES_ABOVE': {
      if (barIdx < 1) return false;
      const lPrev = resolveDslIndicatorValue(cond.left, cond.leftValue, sym, barIdx - 1, candlesBySymbol, cache);
      const rPrev = resolveDslIndicatorValue(cond.right, cond.rightValue, sym, barIdx - 1, candlesBySymbol, cache);
      if (lPrev === null || rPrev === null) return false;
      return lPrev <= rPrev && lNow > rNow;
    }
    case 'CROSSES_BELOW': {
      if (barIdx < 1) return false;
      const lPrev = resolveDslIndicatorValue(cond.left, cond.leftValue, sym, barIdx - 1, candlesBySymbol, cache);
      const rPrev = resolveDslIndicatorValue(cond.right, cond.rightValue, sym, barIdx - 1, candlesBySymbol, cache);
      if (lPrev === null || rPrev === null) return false;
      return lPrev >= rPrev && lNow < rNow;
    }
    default:
      return false;
  }
}

// Unified simulator supporting all 11 built-in families + validated AI-proposed JSON DSL specs
export function simulateWindow(
  candlesBySymbol: Record<string, Candle[]>,
  cache: IndicatorCache,
  params: OptimizerParameters,
  startBar: number,
  endBar: number,
  startingBalance = 10000,
  collectSeries = false
): WindowSimulationOutput {
  const spotFeeRate = 0.001; // 0.1%
  const perpFeeRate = 0.0005; // 0.05% USDT-M taker
  const slippageRate = 0.0005; // 0.05%
  const maxRiskPercent = 1.5;
  const cooldownSec = 48 * 3600;
  const timeStopBars = params.timeStopDays * 6; // 6 bars per day on 4h
  const isShortFamily =
    params.family === 'SHORT_TREND_FOLLOWING' ||
    params.family === 'SHORT_VOLATILITY_BREAKOUT' ||
    params.family === 'SHORT_MEAN_REVERSION' ||
    params.family === 'SHORT_RS_ROTATION';
  const perpLeverage = Math.max(1, Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, params.leverage ?? 2));
  const effFeeRate = isShortFamily ? perpFeeRate : spotFeeRate;

  const btc4h = candlesBySymbol['BTCUSDT'] || Object.values(candlesBySymbol)[0];
  const allSymbols = Object.keys(candlesBySymbol);

  let cash = startingBalance;
  let equity = startingBalance;
  const trades: SimulatedTrade[] = [];
  const barReturns: number[] = [];
  const equityCurve: number[] = [equity];
  const seriesPoints: Array<{ time: number; equity: number; isRiskOff: boolean }> = [];

  interface OpenPos {
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    entryTime: number;
    entryBar: number;
    amount: number;
    sizeUsd: number; // Notional
    marginUsd: number; // Cash collateral locked
    initialSizeUsd: number;
    initialMarginUsd: number;
    leverage: number;
    liquidationPrice: number;
    fundingPaid: number;
    stopLoss: number;
    takeProfit1: number;
    takeProfit2: number;
    atr: number;
    highestPriceSinceEntry: number;
    lowestPriceSinceEntry: number;
    isTp1Hit: boolean;
    realizedPart: number;
    isRiskOffEntry: boolean;
    isCarry?: boolean;
    carrySpotSizeUsd?: number;
    isGrid?: boolean;
    gridLower?: number;
    gridUpper?: number;
    gridLevels?: number;
    gridSpacing?: number;
    gridFilledRungs?: Set<number>;
    gridRealizedPnl?: number;
    gridTradesCount?: number;
    gridCashUsd?: number;
    gridTrancheUsd?: number;
    gridHeldInventory?: Map<number, { qty: number; buyCostUsd: number }>;
  }

  let activePositions: OpenPos[] = [];
  const lastStopLossTime: Record<string, number> = {};
  const lastFearBuyTime: Record<string, number> = {};
  let consecutiveLosses = 0;
  let lastRebalanceBar = startBar - 100;

  // Determine target universe for family
  let universeSymbols = allSymbols;
  if (params.family === 'FEAR_BUYING') {
    universeSymbols = allSymbols.filter((s) => s === 'BTCUSDT' || s === 'ETHUSDT');
  } else if (params.family === 'AI_PROPOSED' && params.customRuleSpec) {
    if (params.customRuleSpec.universe === 'BTC_ETH_ONLY') {
      universeSymbols = allSymbols.filter((s) => s === 'BTCUSDT' || s === 'ETHUSDT');
    } else if (params.customRuleSpec.universe === 'TOP_ALTCOINS') {
      universeSymbols = allSymbols.filter((s) => s !== 'BTCUSDT');
    }
  }

  const respectRegime = params.respectRegimeFilter !== false;
  let prevMtmEquity = startingBalance;

  function tradeSideLabel(pos: OpenPos): SimulatedTrade['side'] {
    if (pos.isCarry) return 'CARRY';
    if (pos.isGrid) return 'GRID';
    return pos.side;
  }

  for (let barIdx = startBar; barIdx < endBar; barIdx++) {
    const currentBarTime = btc4h[barIdx].time;

    // Hard BTC macro regime check
    const dailyInfo = cache.getDailyInfoAt(currentBarTime);
    const btc4h50 = cache.btc4hEma50[barIdx];
    const btc4h200 = cache.btc4hEma200[barIdx];
    const isRiskOff = dailyInfo.close < dailyInfo.ema200 || btc4h50 < btc4h200;
    const currentFng = params.family === 'FEAR_BUYING' || params.family === 'AI_PROPOSED'
      ? cache.getFngAt(currentBarTime)
      : null;

    // ---------------------------------------------------------
    // 1. MANAGE ACTIVE POSITIONS (Funding, Liquidation, Stops, Targets, Grid)
    // ---------------------------------------------------------
    const closedSymbolsThisBar = new Set<string>();
    const nextPositions: OpenPos[] = [];
    for (const pos of activePositions) {
      const candle = candlesBySymbol[pos.symbol]?.[barIdx];
      if (!candle) {
        nextPositions.push(pos);
        continue;
      }

      const isLong = pos.side === 'LONG';
      let exitPrice: number | null = null;
      let exitReason = '';

      // 8h Funding settlement (00:00, 08:00, 16:00 UTC) for Perp / Short / Carry
      if (pos.isCarry || pos.side === 'SHORT' || pos.leverage > 1) {
        const barBucket = Math.floor(currentBarTime / 28800);
        const prevBucket = Math.floor((currentBarTime - 4 * 3600) / 28800);
        if (barBucket > prevBucket && barIdx > pos.entryBar) {
          const fr = cache.getFundingAt(pos.symbol, currentBarTime);
          const notional = pos.amount * candle.close;
          const delta = pos.isCarry || pos.side === 'SHORT' ? notional * fr : -notional * fr;
          pos.fundingPaid += delta;
          cash += delta;
          equity += delta;
        }
      }

      // Check Perpetual Maintenance Margin Liquidation intrabar
      if (
        pos.liquidationPrice > 0 &&
        (isLong ? candle.low <= pos.liquidationPrice : candle.high >= pos.liquidationPrice)
      ) {
        exitPrice = pos.liquidationPrice;
        exitReason = 'LIQUIDATION';
      }

      if (!exitReason && pos.isCarry) {
        // Carry exit when funding rate normalizes <= exitThreshold
        const curFr = cache.getFundingAt(pos.symbol, currentBarTime);
        const exitFr = params.fundingExitThreshold ?? 0.00005;
        if (curFr <= exitFr && barIdx - pos.entryBar >= 2) {
          exitPrice = candle.close;
          exitReason = 'FUNDING_NORMALIZED';
        }
      } else if (!exitReason && pos.isGrid && pos.gridLower !== undefined && pos.gridUpper !== undefined) {
        // Strictly conservative 1h intrabar simulation (no same-bar lookahead on entry bar)
        if (barIdx > pos.entryBar) {
          const breakMult = params.gridBreakoutAtrMult ?? 1.0;
          const breakLow = pos.gridLower - breakMult * pos.atr;
          const breakHigh = pos.gridUpper + breakMult * pos.atr;
          const levels = pos.gridLevels || 15;
          const spacing = pos.gridSpacing || (pos.gridUpper - pos.gridLower) / levels;
          const inv = pos.gridHeldInventory || new Map<number, { qty: number; buyCostUsd: number }>();
          pos.gridHeldInventory = inv;
          const trancheUsd = pos.gridTrancheUsd || (pos.initialMarginUsd / levels) * 0.995;

          const subBars1h = cache.get1hBarsFor4hBar(pos.symbol, currentBarTime);
          const barsToStep = subBars1h.length > 0 ? subBars1h : [candle];

          for (const h1 of barsToStep) {
            // Snapshot rungs ALREADY held entering this 1h bar so we NEVER buy & sell the same rung inside one bar
            const heldBeforeBar = new Set<number>(inv.keys());

            // 1) Adverse side FIRST when holding inventory: downside breakout check on h1.low
            if (h1.low <= breakLow) {
              const fillExit = Math.min(h1.open, breakLow) * (1 - slippageRate);
              let liqProceeds = 0;
              for (const held of inv.values()) {
                const gross = held.qty * fillExit;
                const fee = gross * spotFeeRate;
                liqProceeds += gross - fee;
              }
              pos.gridCashUsd = (pos.gridCashUsd || 0) + liqProceeds;
              inv.clear();
              exitPrice = fillExit;
              exitReason = 'GRID_STOP_BREAKOUT';
              break;
            }

            // 2) Hit low before high: fill limit buy rungs touched on h1.low (newly bought rungs cannot sell this bar)
            for (let r = 0; r < levels; r++) {
              if (inv.has(r)) continue;
              const buyPx = pos.gridLower + r * spacing;
              if (h1.low <= buyPx) {
                const fillBuyPx = Math.min(h1.open, buyPx) * (1 + slippageRate);
                const fee = trancheUsd * spotFeeRate;
                const totalDebit = trancheUsd + fee;
                if ((pos.gridCashUsd || 0) >= totalDebit) {
                  pos.gridCashUsd = (pos.gridCashUsd || 0) - totalDebit;
                  inv.set(r, {
                    qty: trancheUsd / fillBuyPx,
                    buyCostUsd: totalDebit,
                  });
                  pos.gridTradesCount = (pos.gridTradesCount || 0) + 1;
                }
              }
            }

            // 3) Check upside breakout stop on h1.high before crediting target sells (conservative exit fill)
            if (h1.high >= breakHigh) {
              const fillExit = Math.min(h1.close, breakHigh) * (1 - slippageRate);
              let liqProceeds = 0;
              for (const held of inv.values()) {
                const gross = held.qty * fillExit;
                const fee = gross * spotFeeRate;
                liqProceeds += gross - fee;
              }
              pos.gridCashUsd = (pos.gridCashUsd || 0) + liqProceeds;
              inv.clear();
              exitPrice = fillExit;
              exitReason = 'GRID_STOP_BREAKOUT';
              break;
            }

            // 4) Hit high: sell target ONLY for rungs already held before this 1h bar opened
            for (const r of heldBeforeBar) {
              const held = inv.get(r);
              if (!held) continue;
              const sellPx = pos.gridLower + (r + 1) * spacing;
              if (h1.high >= sellPx) {
                const fillSellPx = sellPx * (1 - slippageRate);
                const gross = held.qty * fillSellPx;
                const fee = gross * spotFeeRate;
                const net = gross - fee;
                pos.gridCashUsd = (pos.gridCashUsd || 0) + net;
                pos.gridRealizedPnl = (pos.gridRealizedPnl || 0) + (net - held.buyCostUsd);
                pos.gridTradesCount = (pos.gridTradesCount || 0) + 1;
                inv.delete(r);
              }
            }
          }

          if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
            const fillExit = candle.close * (1 - slippageRate);
            let liqProceeds = 0;
            for (const held of inv.values()) {
              const gross = held.qty * fillExit;
              const fee = gross * spotFeeRate;
              liqProceeds += gross - fee;
            }
            pos.gridCashUsd = (pos.gridCashUsd || 0) + liqProceeds;
            inv.clear();
            exitPrice = fillExit;
            exitReason = 'TIME_STOP';
          }
        }
      } else if (!exitReason && params.family === 'RS_ROTATION') {
        if (isRiskOff) {
          exitPrice = candle.close * (1 - slippageRate);
          exitReason = 'REGIME_RISK_OFF';
        } else if (candle.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 - slippageRate);
          exitReason = 'STOP_LOSS';
        }
      } else if (!exitReason && params.family === 'SHORT_RS_ROTATION') {
        if (!isRiskOff) {
          exitPrice = candle.close * (1 + slippageRate);
          exitReason = 'REGIME_RISK_ON';
        } else if (candle.high >= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 + slippageRate);
          exitReason = 'STOP_LOSS';
        }
      } else if (!exitReason && params.family === 'MEAN_REVERSION') {
        const bb = cache.bbs[pos.symbol]?.[params.bbStdDev || 2.0];
        const targetBand =
          params.bbExitTarget === 'UPPER' ? bb?.upper[barIdx] : bb?.middle[barIdx];

        if (isRiskOff && respectRegime) {
          const ema50 = cache.emas[pos.symbol]?.[50]?.[barIdx] || pos.entryPrice;
          if (candle.close < ema50) {
            exitPrice = candle.close * (1 - slippageRate);
            exitReason = 'REGIME_RISK_OFF';
          }
        }
        if (!exitReason && candle.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 - slippageRate);
          exitReason = 'STOP_LOSS';
        } else if (!exitReason && targetBand && candle.high >= targetBand && targetBand > pos.entryPrice) {
          exitPrice = targetBand * (1 - slippageRate);
          exitReason = 'BB_TARGET';
        } else if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
          exitPrice = candle.close * (1 - slippageRate);
          exitReason = 'TIME_STOP';
        }
      } else if (!exitReason && params.family === 'SHORT_MEAN_REVERSION') {
        const bb = cache.bbs[pos.symbol]?.[params.bbStdDev || 2.0];
        const targetBand =
          params.bbExitTarget === 'UPPER' ? bb?.lower[barIdx] : bb?.middle[barIdx];

        if (!isRiskOff && respectRegime) {
          const ema50 = cache.emas[pos.symbol]?.[50]?.[barIdx] || pos.entryPrice;
          if (candle.close > ema50) {
            exitPrice = candle.close * (1 + slippageRate);
            exitReason = 'REGIME_RISK_ON';
          }
        }
        if (!exitReason && candle.high >= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 + slippageRate);
          exitReason = 'STOP_LOSS';
        } else if (!exitReason && targetBand && candle.low <= targetBand && targetBand < pos.entryPrice) {
          exitPrice = targetBand * (1 + slippageRate);
          exitReason = 'BB_TARGET';
        } else if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
          exitPrice = candle.close * (1 + slippageRate);
          exitReason = 'TIME_STOP';
        }
      } else if (!exitReason && params.family === 'FEAR_BUYING') {
        const exitThreshold = params.fngExitThreshold ?? 60;
        if (currentFng !== null && currentFng > exitThreshold) {
          exitPrice = candle.close * (1 - slippageRate);
          exitReason = 'FNG_GREED_EXIT';
        } else if (candle.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 - slippageRate);
          exitReason = 'STOP_LOSS';
        }
      } else if (!exitReason && params.family === 'AI_PROPOSED' && params.customRuleSpec) {
        const spec = params.customRuleSpec;
        if (isRiskOff && spec.respectRegimeFilter) {
          const ema50 = cache.emas[pos.symbol]?.[50]?.[barIdx] || pos.entryPrice;
          if (candle.close < ema50) {
            exitPrice = candle.close * (1 - slippageRate);
            exitReason = 'REGIME_RISK_OFF';
          } else if (pos.stopLoss < pos.entryPrice * 1.001) {
            pos.stopLoss = pos.entryPrice * 1.001;
          }
        }
        if (!exitReason && spec.trailingAtr) {
          if (candle.high > pos.highestPriceSinceEntry) {
            pos.highestPriceSinceEntry = candle.high;
          }
          const trailStop = pos.highestPriceSinceEntry - spec.trailingAtr * pos.atr;
          if (trailStop > pos.stopLoss) pos.stopLoss = trailStop;
        }
        if (!exitReason && candle.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 - slippageRate);
          exitReason = 'STOP_LOSS';
        } else if (!exitReason && pos.takeProfit1 > 0 && candle.high >= pos.takeProfit1) {
          exitPrice = pos.takeProfit1 * (1 - slippageRate);
          exitReason = 'TP_ATR';
        } else if (!exitReason && spec.exitConditions.length > 0) {
          const evals = spec.exitConditions.map((c) =>
            evaluateDslCondition(c, pos.symbol, barIdx, candlesBySymbol, cache)
          );
          const triggered = spec.exitLogic === 'ALL' ? evals.every(Boolean) : evals.some(Boolean);
          if (triggered) {
            exitPrice = candle.close * (1 - slippageRate);
            exitReason = 'AI_EXIT_RULE';
          }
        }
        if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
          exitPrice = candle.close * (1 - slippageRate);
          exitReason = 'TIME_STOP';
        }
      } else if (!exitReason && (params.family === 'SHORT_TREND_FOLLOWING' || params.family === 'SHORT_VOLATILITY_BREAKOUT')) {
        if (!isRiskOff && respectRegime) {
          const midEmaVal = cache.emas[pos.symbol]?.[params.midEma || 50]?.[barIdx] || pos.entryPrice;
          if (candle.close > midEmaVal) {
            exitPrice = candle.close * (1 + slippageRate);
            exitReason = 'REGIME_RISK_ON';
          } else if (pos.stopLoss > pos.entryPrice * 0.999) {
            pos.stopLoss = pos.entryPrice * 0.999;
          }
        }

        if (!exitReason && !pos.isTp1Hit && pos.takeProfit1 > 0 && candle.low <= pos.takeProfit1) {
          pos.isTp1Hit = true;
          pos.stopLoss = pos.entryPrice * 0.999;
          const partialAmount = pos.amount * 0.5;
          const partialSize = pos.sizeUsd * 0.5;
          const partialMargin = pos.marginUsd * 0.5;
          const tpPrice = pos.takeProfit1;
          const rawPnl = (pos.entryPrice - tpPrice) * partialAmount;
          const fees = (partialSize + partialAmount * tpPrice) * perpFeeRate;
          const netPnl = rawPnl - fees;

          cash += partialMargin + netPnl;
          equity += netPnl;
          pos.amount -= partialAmount;
          pos.sizeUsd -= partialSize;
          pos.marginUsd -= partialMargin;
          pos.realizedPart = (pos.realizedPart || 0) + netPnl;
        }

        if (!exitReason && pos.isTp1Hit && params.trailingMethod === 'ATR_TRAIL') {
          if (candle.low < pos.lowestPriceSinceEntry) {
            pos.lowestPriceSinceEntry = candle.low;
          }
          const trailStop = pos.lowestPriceSinceEntry + params.atrStopMultiple * pos.atr;
          if (trailStop < pos.stopLoss) {
            pos.stopLoss = trailStop;
          }
        }

        if (!exitReason && candle.high >= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 + slippageRate);
          exitReason = pos.isTp1Hit ? 'BREAKEVEN_TRAIL' : 'STOP_LOSS';
        } else if (!exitReason && pos.takeProfit2 > 0 && candle.low <= pos.takeProfit2) {
          exitPrice = pos.takeProfit2 * (1 + slippageRate);
          exitReason = 'TP2';
        } else if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
          const currentR = (pos.entryPrice - candle.close) / (params.atrStopMultiple * pos.atr || candle.close * 0.02);
          if (currentR < 1.0) {
            exitPrice = candle.close * (1 + slippageRate);
            exitReason = 'TIME_STOP';
          }
        }
      } else if (!exitReason) {
        // TREND_FOLLOWING & VOLATILITY_BREAKOUT management
        if (isRiskOff && respectRegime) {
          const midEmaVal = cache.emas[pos.symbol]?.[params.midEma || 50]?.[barIdx] || pos.entryPrice;
          if (candle.close < midEmaVal) {
            exitPrice = candle.close * (1 - slippageRate);
            exitReason = 'REGIME_RISK_OFF';
          } else if (pos.stopLoss < pos.entryPrice * 1.001) {
            pos.stopLoss = pos.entryPrice * 1.001;
          }
        }

        if (!exitReason && !pos.isTp1Hit && pos.takeProfit1 > 0 && candle.high >= pos.takeProfit1) {
          pos.isTp1Hit = true;
          pos.stopLoss = pos.entryPrice * 1.001;
          const partialAmount = pos.amount * 0.5;
          const partialSize = pos.sizeUsd * 0.5;
          const partialMargin = pos.marginUsd * 0.5;
          const tpPrice = pos.takeProfit1;
          const rawPnl = (tpPrice - pos.entryPrice) * partialAmount;
          const fees = (partialSize + partialAmount * tpPrice) * spotFeeRate;
          const netPnl = rawPnl - fees;

          cash += partialMargin + netPnl;
          equity += netPnl;
          pos.amount -= partialAmount;
          pos.sizeUsd -= partialSize;
          pos.marginUsd -= partialMargin;
          pos.realizedPart = (pos.realizedPart || 0) + netPnl;
        }

        if (!exitReason && pos.isTp1Hit && params.trailingMethod === 'ATR_TRAIL') {
          if (candle.high > pos.highestPriceSinceEntry) {
            pos.highestPriceSinceEntry = candle.high;
          }
          const trailStop = pos.highestPriceSinceEntry - params.atrStopMultiple * pos.atr;
          if (trailStop > pos.stopLoss) {
            pos.stopLoss = trailStop;
          }
        }

        if (!exitReason && candle.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss * (1 - slippageRate);
          exitReason = pos.isTp1Hit ? 'BREAKEVEN_TRAIL' : 'STOP_LOSS';
        } else if (!exitReason && pos.takeProfit2 > 0 && candle.high >= pos.takeProfit2) {
          exitPrice = pos.takeProfit2 * (1 - slippageRate);
          exitReason = 'TP2';
        } else if (!exitReason && barIdx - pos.entryBar >= timeStopBars) {
          const currentR = (candle.close - pos.entryPrice) / (params.atrStopMultiple * pos.atr || candle.close * 0.02);
          if (currentR < 1.0) {
            exitPrice = candle.close * (1 - slippageRate);
            exitReason = 'TIME_STOP';
          }
        }
      }

      if (exitPrice !== null) {
        let totalNetPnl = 0;
        if (pos.isGrid) {
          const finalCash = pos.gridCashUsd || 0;
          totalNetPnl = finalCash - pos.initialMarginUsd;
          cash += finalCash;
          equity += totalNetPnl;
        } else {
          const spotLegsFee = pos.isCarry ? (pos.carrySpotSizeUsd ?? pos.sizeUsd) * 2 * spotFeeRate : 0;
          const fees = pos.isCarry
            ? (pos.sizeUsd + pos.amount * exitPrice) * perpFeeRate + spotLegsFee
            : (pos.sizeUsd + pos.amount * exitPrice) * effFeeRate;
          const rawPnl = pos.isCarry
            ? 0
            : isLong
              ? (exitPrice - pos.entryPrice) * pos.amount
              : (pos.entryPrice - exitPrice) * pos.amount;
          let finalNetPnl = rawPnl - fees;
          if (exitReason === 'LIQUIDATION') {
            finalNetPnl = Math.max(-pos.marginUsd, finalNetPnl);
          }
          totalNetPnl =
            finalNetPnl + (pos.realizedPart || 0) + pos.fundingPaid;

          cash += pos.marginUsd + finalNetPnl;
          equity += finalNetPnl;
        }

        if (exitReason === 'STOP_LOSS' || exitReason === 'LIQUIDATION' || exitReason === 'GRID_STOP_BREAKOUT') {
          lastStopLossTime[pos.symbol] = currentBarTime;
        }
        closedSymbolsThisBar.add(pos.symbol);
        if (totalNetPnl < 0) consecutiveLosses++;
        else if (totalNetPnl > 0) consecutiveLosses = 0;

        trades.push({
          symbol: pos.symbol,
          side: tradeSideLabel(pos),
          entryTime: pos.entryTime,
          exitTime: currentBarTime,
          entryBar: pos.entryBar,
          exitBar: barIdx,
          entryPrice: Number(pos.entryPrice.toFixed(4)),
          exitPrice: Number(exitPrice.toFixed(4)),
          sizeUsd: Number(pos.initialSizeUsd.toFixed(2)),
          pnl: Number(totalNetPnl.toFixed(2)),
          pnlPercent: Number(((totalNetPnl / (pos.initialMarginUsd || 1)) * 100).toFixed(2)),
          reason: exitReason || 'EXIT',
          isRiskOffEntry: pos.isRiskOffEntry,
          leverage: pos.leverage,
          fundingPaid: pos.fundingPaid !== 0 ? Number(pos.fundingPaid.toFixed(2)) : undefined,
        });
      } else {
        nextPositions.push(pos);
      }
    }
    activePositions = nextPositions;

    // ---------------------------------------------------------
    // 2. EVALUATE NEW ENTRIES / REBALANCING BY FAMILY
    // ---------------------------------------------------------
    if (params.family === 'RS_ROTATION') {
      const rebalanceBars = (params.rebalanceDays || 7) * 6;
      const momBars = (params.momentumLookbackDays || 14) * 6;
      const topK = params.topK || 2;

      if (!isRiskOff && barIdx >= momBars && (barIdx - lastRebalanceBar >= rebalanceBars || activePositions.length === 0)) {
        lastRebalanceBar = barIdx;
        const scored: Array<{ sym: string; ret: number; price: number; atr: number }> = [];
        for (const s of universeSymbols) {
          if (!checkMtfAlignment('BULL', params.mtfConfirmation, s, barIdx, cache)) continue;
          const cNow = candlesBySymbol[s]?.[barIdx];
          const cPast = candlesBySymbol[s]?.[barIdx - momBars];
          const atr = cache.atrs[s]?.[barIdx];
          if (!cNow || !cPast || cPast.close <= 0 || !atr) continue;
          const ret = (cNow.close - cPast.close) / cPast.close;
          if (params.requirePositiveMomentum && ret <= 0) continue;
          scored.push({ sym: s, ret, price: cNow.close, atr });
        }
        scored.sort((a, b) => b.ret - a.ret);
        const desiredSymbols = scored.slice(0, topK).map((x) => x.sym);

        const keptPositions: OpenPos[] = [];
        for (const pos of activePositions) {
          if (!desiredSymbols.includes(pos.symbol)) {
            const c = candlesBySymbol[pos.symbol]?.[barIdx];
            const exitPx = (c?.close || pos.entryPrice) * (1 - slippageRate);
            const rawPnl = (exitPx - pos.entryPrice) * pos.amount;
            const fees = (pos.sizeUsd + pos.amount * exitPx) * spotFeeRate;
            const netPnl = rawPnl - fees;
            cash += pos.marginUsd + netPnl;
            equity += netPnl;
            closedSymbolsThisBar.add(pos.symbol);
            if (netPnl < 0) consecutiveLosses++;
            else if (netPnl > 0) consecutiveLosses = 0;

            trades.push({
              symbol: pos.symbol,
              side: 'LONG',
              entryTime: pos.entryTime,
              exitTime: currentBarTime,
              entryBar: pos.entryBar,
              exitBar: barIdx,
              entryPrice: Number(pos.entryPrice.toFixed(4)),
              exitPrice: Number(exitPx.toFixed(4)),
              sizeUsd: Number(pos.initialSizeUsd.toFixed(2)),
              pnl: Number(netPnl.toFixed(2)),
              pnlPercent: Number(((netPnl / (pos.initialMarginUsd || 1)) * 100).toFixed(2)),
              reason: 'REBALANCE_ROTATION',
              isRiskOffEntry: pos.isRiskOffEntry,
              leverage: 1,
            });
          } else {
            keptPositions.push(pos);
          }
        }
        activePositions = keptPositions;

        for (const item of scored.slice(0, topK)) {
          if (closedSymbolsThisBar.has(item.sym)) continue;
          if (activePositions.some((p) => p.symbol === item.sym)) continue;
          if (activePositions.length >= topK) break;
          if (lastStopLossTime[item.sym] && currentBarTime - lastStopLossTime[item.sym] < cooldownSec) continue;

          const targetWeight = Math.min(item.sym === 'BTCUSDT' ? 0.35 : 0.25, 0.85 / topK);
          const sizeUsd = Math.min(cash * 0.98, equity * targetWeight);
          if (sizeUsd >= 150) {
            const entryPrice = item.price * (1 + slippageRate);
            const entryFee = sizeUsd * spotFeeRate;
            if (cash < sizeUsd + entryFee) continue;
            cash -= sizeUsd + entryFee;
            activePositions.push({
              symbol: item.sym,
              side: 'LONG',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd: sizeUsd,
              initialSizeUsd: sizeUsd,
              initialMarginUsd: sizeUsd,
              leverage: 1,
              liquidationPrice: 0,
              fundingPaid: 0,
              stopLoss: entryPrice - params.atrStopMultiple * item.atr,
              takeProfit1: 0,
              takeProfit2: 0,
              atr: item.atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
            });
          }
        }
      }
    } else if (params.family === 'SHORT_RS_ROTATION') {
      const rebalanceBars = (params.rebalanceDays || 7) * 6;
      const momBars = (params.momentumLookbackDays || 14) * 6;
      const topK = params.topK || 2;

      if (isRiskOff && barIdx >= momBars && (barIdx - lastRebalanceBar >= rebalanceBars || activePositions.length === 0)) {
        lastRebalanceBar = barIdx;
        const scored: Array<{ sym: string; ret: number; price: number; atr: number }> = [];
        for (const s of universeSymbols) {
          if (!checkMtfAlignment('BEAR', params.mtfConfirmation, s, barIdx, cache)) continue;
          const cNow = candlesBySymbol[s]?.[barIdx];
          const cPast = candlesBySymbol[s]?.[barIdx - momBars];
          const atr = cache.atrs[s]?.[barIdx];
          if (!cNow || !cPast || cPast.close <= 0 || !atr) continue;
          const ret = (cNow.close - cPast.close) / cPast.close;
          if (params.requirePositiveMomentum && ret >= 0) continue; // Require negative momentum when enabled
          scored.push({ sym: s, ret, price: cNow.close, atr });
        }
        // Sort ascending -> weakest coins first
        scored.sort((a, b) => a.ret - b.ret);
        const desiredSymbols = scored.slice(0, topK).map((x) => x.sym);

        const keptPositions: OpenPos[] = [];
        for (const pos of activePositions) {
          if (!desiredSymbols.includes(pos.symbol)) {
            const c = candlesBySymbol[pos.symbol]?.[barIdx];
            const exitPx = (c?.close || pos.entryPrice) * (1 + slippageRate);
            const rawPnl = (pos.entryPrice - exitPx) * pos.amount;
            const fees = (pos.sizeUsd + pos.amount * exitPx) * perpFeeRate;
            const netPnl = rawPnl - fees;
            const totalNetPnl = netPnl + pos.fundingPaid;
            cash += pos.marginUsd + netPnl;
            equity += netPnl;
            closedSymbolsThisBar.add(pos.symbol);
            if (totalNetPnl < 0) consecutiveLosses++;
            else if (totalNetPnl > 0) consecutiveLosses = 0;

            trades.push({
              symbol: pos.symbol,
              side: 'SHORT',
              entryTime: pos.entryTime,
              exitTime: currentBarTime,
              entryBar: pos.entryBar,
              exitBar: barIdx,
              entryPrice: Number(pos.entryPrice.toFixed(4)),
              exitPrice: Number(exitPx.toFixed(4)),
              sizeUsd: Number(pos.initialSizeUsd.toFixed(2)),
              pnl: Number(totalNetPnl.toFixed(2)),
              pnlPercent: Number(((totalNetPnl / (pos.initialMarginUsd || 1)) * 100).toFixed(2)),
              reason: 'REBALANCE_ROTATION',
              isRiskOffEntry: pos.isRiskOffEntry,
              leverage: pos.leverage,
              fundingPaid: pos.fundingPaid !== 0 ? Number(pos.fundingPaid.toFixed(2)) : undefined,
            });
          } else {
            keptPositions.push(pos);
          }
        }
        activePositions = keptPositions;

        for (const item of scored.slice(0, topK)) {
          if (closedSymbolsThisBar.has(item.sym)) continue;
          if (activePositions.some((p) => p.symbol === item.sym)) continue;
          if (activePositions.length >= topK) break;
          if (lastStopLossTime[item.sym] && currentBarTime - lastStopLossTime[item.sym] < cooldownSec) continue;

          const targetWeight = Math.min(item.sym === 'BTCUSDT' ? 0.35 : 0.25, 0.85 / topK);
          const marginUsd = Math.min(cash * 0.95, equity * targetWeight);
          const sizeUsd = marginUsd * perpLeverage;
          if (marginUsd >= 150) {
            const entryPrice = item.price * (1 - slippageRate);
            const entryFee = sizeUsd * perpFeeRate;
            if (cash < marginUsd + entryFee) continue;
            cash -= marginUsd + entryFee;
            activePositions.push({
              symbol: item.sym,
              side: 'SHORT',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd,
              initialSizeUsd: sizeUsd,
              initialMarginUsd: marginUsd,
              leverage: perpLeverage,
              liquidationPrice: calculateLiquidationPrice('SHORT', entryPrice, perpLeverage),
              fundingPaid: 0,
              stopLoss: entryPrice + params.atrStopMultiple * item.atr,
              takeProfit1: 0,
              takeProfit2: 0,
              atr: item.atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
            });
          }
        }
      }
    } else if (params.family === 'FEAR_BUYING') {
      const fngThreshold = params.fngEntryThreshold ?? 20;
      const stepPct = (params.stepSizePercent ?? 8) / 100;
      const stepCooldownSec = (params.cooldownDays ?? 2) * 86400;
      const maxSteps = params.maxStepsPerCoin ?? 3;

      if (currentFng !== null && currentFng < fngThreshold) {
        for (const s of universeSymbols) {
          if (closedSymbolsThisBar.has(s)) continue;
          if (lastFearBuyTime[s] && currentBarTime - lastFearBuyTime[s] < stepCooldownSec) continue;
          const coinPositions = activePositions.filter((p) => p.symbol === s);
          if (coinPositions.length >= maxSteps) continue;

          const currentCoinUsd = coinPositions.reduce((acc, p) => acc + p.sizeUsd, 0);
          const maxCoinCapUsd = equity * (s === 'BTCUSDT' ? 0.35 : 0.25);
          if (currentCoinUsd >= maxCoinCapUsd) continue;

          const candle = candlesBySymbol[s]?.[barIdx];
          const atr = cache.atrs[s]?.[barIdx];
          if (!candle || !atr) continue;

          const sizeUsd = Math.min(equity * stepPct, maxCoinCapUsd - currentCoinUsd);
          const entryFee = sizeUsd * spotFeeRate;
          if (cash >= sizeUsd + entryFee && sizeUsd >= 150) {
            const entryPrice = candle.close * (1 + slippageRate);
            cash -= sizeUsd + entryFee;
            lastFearBuyTime[s] = currentBarTime;
            activePositions.push({
              symbol: s,
              side: 'LONG',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd: sizeUsd,
              initialSizeUsd: sizeUsd,
              initialMarginUsd: sizeUsd,
              leverage: 1,
              liquidationPrice: 0,
              fundingPaid: 0,
              stopLoss: entryPrice - params.atrStopMultiple * atr,
              takeProfit1: 0,
              takeProfit2: 0,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
            });
          }
        }
      }
    } else if (params.family === 'FUNDING_CARRY') {
      const entryFr = params.fundingEntryThreshold ?? 0.00015;
      const carryLev = Math.max(1, Math.min(HARD_GUARDRAILS.MAX_PERP_LEVERAGE, params.leverage ?? 2));
      if (activePositions.length < params.maxPositions) {
        // Pick symbols with highest positive funding rate above threshold
        const frRanked = universeSymbols
          .map((s) => ({ s, fr: cache.getFundingAt(s, currentBarTime) }))
          .filter((x) => x.fr >= entryFr)
          .sort((a, b) => b.fr - a.fr);

        for (const item of frRanked) {
          if (activePositions.length >= params.maxPositions) break;
          const s = item.s;
          if (closedSymbolsThisBar.has(s)) continue;
          if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) continue;
          if (activePositions.some((p) => p.symbol === s)) continue;
          const candle = candlesBySymbol[s]?.[barIdx];
          const atr = cache.atrs[s]?.[barIdx] || 0;
          if (!candle) continue;

          const legNotional = Math.min(equity * (s === 'BTCUSDT' ? 0.25 : 0.18), cash * 0.45);
          const marginUsd = legNotional + legNotional / carryLev;
          const entryFee = legNotional * (spotFeeRate + perpFeeRate);
          if (cash >= marginUsd + entryFee && legNotional >= 150) {
            const entryPrice = candle.close;
            cash -= marginUsd + entryFee;
            activePositions.push({
              symbol: s,
              side: 'SHORT',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: legNotional / entryPrice,
              sizeUsd: legNotional,
              marginUsd,
              initialSizeUsd: legNotional * 2,
              initialMarginUsd: marginUsd,
              leverage: carryLev,
              liquidationPrice: calculateLiquidationPrice('SHORT', entryPrice, carryLev),
              fundingPaid: 0,
              stopLoss: 0,
              takeProfit1: 0,
              takeProfit2: 0,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
              isCarry: true,
              carrySpotSizeUsd: legNotional,
            });
          }
        }
      }
    } else if (params.family === 'GRID_TRADING') {
      if (activePositions.length < params.maxPositions) {
        for (const s of universeSymbols) {
          if (activePositions.length >= params.maxPositions) break;
          if (closedSymbolsThisBar.has(s)) continue;
          if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) continue;
          if (activePositions.some((p) => p.symbol === s)) continue;

          const candle = candlesBySymbol[s]?.[barIdx];
          const atr = cache.atrs[s]?.[barIdx];
          const adx = cache.adxs[s]?.[barIdx];
          const bb = cache.bbs[s]?.[params.gridBandStdDev || params.bbStdDev || 2.0];
          if (!candle || !atr || atr <= 0 || adx === undefined || !bb || barIdx < 180) continue;
          if (adx >= (params.adxMax ?? 26)) continue;

          if (params.mtfConfirmation && params.mtfConfirmation !== 'NONE') {
            const inRange = checkMtfAlignment('BULL', params.mtfConfirmation, s, barIdx, cache) ||
              checkMtfAlignment('BEAR', params.mtfConfirmation, s, barIdx, cache);
            if (!inRange) continue;
          }

          const lowerRange = bb.lower[barIdx];
          const upperRange = bb.upper[barIdx];
          if (upperRange <= lowerRange || candle.close <= lowerRange || candle.close >= upperRange) continue;

          const levels = params.gridLevels ?? 15;
          const gridSpacing = (upperRange - lowerRange) / levels;
          const sizeUsd = Math.min(cash * 0.9, equity * (s === 'BTCUSDT' ? 0.30 : 0.22));
          if (cash >= sizeUsd && sizeUsd >= 150) {
            const entryPrice = candle.close * (1 + slippageRate);
            cash -= sizeUsd;
            let gridCashUsd = sizeUsd;
            const gridTrancheUsd = (sizeUsd / levels) * 0.995;
            const gridHeldInventory = new Map<number, { qty: number; buyCostUsd: number }>();

            // Deploy initial spot inventory for grid rungs >= current price (sold as price rises to target)
            for (let r = 0; r < levels; r++) {
              const rungPx = lowerRange + r * gridSpacing;
              if (rungPx >= candle.close) {
                const fee = gridTrancheUsd * spotFeeRate;
                const totalDebit = gridTrancheUsd + fee;
                if (gridCashUsd >= totalDebit) {
                  gridCashUsd -= totalDebit;
                  gridHeldInventory.set(r, {
                    qty: gridTrancheUsd / entryPrice,
                    buyCostUsd: totalDebit,
                  });
                }
              }
            }

            activePositions.push({
              symbol: s,
              side: 'LONG',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd: sizeUsd,
              initialSizeUsd: sizeUsd,
              initialMarginUsd: sizeUsd,
              leverage: 1,
              liquidationPrice: 0,
              fundingPaid: 0,
              stopLoss: lowerRange - (params.gridBreakoutAtrMult ?? 1.0) * atr,
              takeProfit1: upperRange + (params.gridBreakoutAtrMult ?? 1.0) * atr,
              takeProfit2: 0,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
              isGrid: true,
              gridLower: lowerRange,
              gridUpper: upperRange,
              gridLevels: levels,
              gridSpacing,
              gridFilledRungs: new Set<number>(),
              gridRealizedPnl: 0,
              gridTradesCount: 0,
              gridCashUsd,
              gridTrancheUsd,
              gridHeldInventory,
            });
          }
        }
      }
    } else if (isShortFamily && (!respectRegime || isRiskOff) && activePositions.length < params.maxPositions) {
      // SHORT_TREND_FOLLOWING, SHORT_VOLATILITY_BREAKOUT, SHORT_MEAN_REVERSION
      for (const s of universeSymbols) {
        if (activePositions.length >= params.maxPositions) break;
        if (closedSymbolsThisBar.has(s)) continue;
        if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) continue;
        if (activePositions.some((p) => p.symbol === s)) continue;

        const symCandles = candlesBySymbol[s];
        const candle = symCandles?.[barIdx];
        if (!candle) continue;

        const price = candle.close;
        const atr = cache.atrs[s]?.[barIdx];
        if (!atr || atr <= 0 || barIdx < 180) continue;
        if (!checkMtfAlignment('BEAR', params.mtfConfirmation, s, barIdx, cache)) continue;

        let signalTriggered = false;
        const stopLoss = price + params.atrStopMultiple * atr;
        let takeProfit1 = 0;
        let takeProfit2 = 0;

        if (params.family === 'SHORT_MEAN_REVERSION') {
          const bb = cache.bbs[s]?.[params.bbStdDev || 2.0];
          const rsi = cache.rsis[s]?.[barIdx];
          const adx = cache.adxs[s]?.[barIdx];
          if (!bb || rsi === undefined || adx === undefined) continue;
          const bbUpper = bb.upper[barIdx];
          const isRanging = adx < (params.adxMax ?? 26);
          const nearUpperBand = candle.high >= bbUpper * 0.995 || price >= bbUpper * 0.99;
          const isOverbought = rsi > (params.rsiEntry ?? 68);
          if (isRanging && (nearUpperBand || isOverbought) && candle.close < candle.open) {
            signalTriggered = true;
          }
        } else if (params.family === 'SHORT_VOLATILITY_BREAKOUT') {
          const bb = cache.bbs[s]?.[2.0];
          const squeezeLb = params.squeezeLookback ?? 90;
          const squeezePct = params.squeezePercentile ?? 25;
          if (!bb || barIdx < squeezeLb + 1) continue;

          if (params.rsFilterEnabled && s !== 'BTCUSDT') {
            const sym30d = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
            const btc30d = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
            if (sym30d - btc30d >= 0) continue; // Only short underperformers vs BTC
          }

          const prevBw = bb.bandwidth[barIdx - 1];
          let leCount = 0;
          const bwStart = barIdx - squeezeLb;
          for (let k = bwStart; k < barIdx; k++) {
            if (bb.bandwidth[k] <= prevBw) leCount++;
          }
          const avgVol = cache.avgVol20[s]?.[barIdx] || 1;
          const wasSqueezed = (leCount / squeezeLb) * 100 <= squeezePct;
          const brokeDown =
            candle.close < bb.lower[barIdx] &&
            candle.close < candle.open &&
            candle.volume > (params.volumeThreshold ?? 1.5) * avgVol;

          if (wasSqueezed && brokeDown) {
            signalTriggered = true;
            takeProfit1 = Math.max(price * 0.2, price - (params.tp1AtrMultiplier ?? 3.0) * atr);
            takeProfit2 = Math.max(price * 0.1, price - (params.tp2AtrMultiplier ?? 5.5) * atr);
          }
        } else if (params.family === 'SHORT_TREND_FOLLOWING') {
          const fastEma = cache.emas[s]?.[params.fastEma || 21]?.[barIdx];
          const midEma = cache.emas[s]?.[params.midEma || 50]?.[barIdx];
          const slowEma = cache.emas[s]?.[params.slowEma || 200]?.[barIdx];
          if (!fastEma || !midEma || !slowEma) continue;

          if (params.rsFilterEnabled && s !== 'BTCUSDT') {
            const sym30d = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
            const btc30d = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
            if (sym30d - btc30d >= 0) continue;
          }

          if (!(price < midEma && midEma < slowEma)) continue;

          const isRallyReject =
            candle.high >= fastEma * 0.992 && candle.close < candle.open && candle.close < fastEma;
          const lookback = params.breakoutLookback || 20;
          const lbStart = Math.max(0, barIdx - lookback);
          let prevLow = Infinity;
          let volSum = 0;
          const lbCount = barIdx - lbStart || 1;
          for (let k = lbStart; k < barIdx; k++) {
            const sc = symCandles[k];
            if (sc.low < prevLow) prevLow = sc.low;
            volSum += sc.volume;
          }
          const avgVol = volSum / lbCount;
          const isBreakdown =
            candle.close < prevLow &&
            candle.volume > (params.volumeThreshold || 1.5) * avgVol &&
            candle.close < candle.open;

          if (isRallyReject || isBreakdown) {
            signalTriggered = true;
            takeProfit1 = Math.max(price * 0.2, price - (params.tp1AtrMultiplier || 3.0) * atr);
            takeProfit2 = Math.max(price * 0.1, price - (params.tp2AtrMultiplier || 5.0) * atr);
          }
        }

        if (signalTriggered) {
          let effectiveRisk = maxRiskPercent;
          if (consecutiveLosses >= 2) effectiveRisk = maxRiskPercent * 0.5;
          const riskDollars = equity * (effectiveRisk / 100);
          const riskDistance = stopLoss - price;
          if (riskDistance <= 0) continue;

          let sizeUsd = (riskDollars / riskDistance) * price;
          const maxAllowedNotional = equity * (s === 'BTCUSDT' ? 0.35 : 0.25) * perpLeverage;
          if (sizeUsd > maxAllowedNotional) sizeUsd = maxAllowedNotional;
          const marginUsd = sizeUsd / perpLeverage;

          const entryFee = sizeUsd * perpFeeRate;
          if (cash >= marginUsd + entryFee && sizeUsd >= 150) {
            const entryPrice = price * (1 - slippageRate);
            cash -= marginUsd + entryFee;

            activePositions.push({
              symbol: s,
              side: 'SHORT',
              entryPrice,
              entryTime: currentBarTime,
              entryBar: barIdx,
              amount: sizeUsd / entryPrice,
              sizeUsd,
              marginUsd,
              initialSizeUsd: sizeUsd,
              initialMarginUsd: marginUsd,
              leverage: perpLeverage,
              liquidationPrice: calculateLiquidationPrice('SHORT', entryPrice, perpLeverage),
              fundingPaid: 0,
              stopLoss,
              takeProfit1,
              takeProfit2,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
            });
          }
        }
      }
    } else if (!isShortFamily && (!respectRegime || !isRiskOff) && activePositions.length < params.maxPositions) {
      // LONG families: MEAN_REVERSION, VOLATILITY_BREAKOUT, TREND_FOLLOWING, AI_PROPOSED
      for (const s of universeSymbols) {
        if (activePositions.length >= params.maxPositions) break;
        if (closedSymbolsThisBar.has(s)) continue;
        if (lastStopLossTime[s] && currentBarTime - lastStopLossTime[s] < cooldownSec) continue;
        if (activePositions.some((p) => p.symbol === s)) continue;

        const symCandles = candlesBySymbol[s];
        const candle = symCandles?.[barIdx];
        if (!candle) continue;

        const price = candle.close;
        const atr = cache.atrs[s]?.[barIdx];
        if (!atr || atr <= 0 || barIdx < 180) continue;
        if (!checkMtfAlignment('BULL', params.mtfConfirmation, s, barIdx, cache)) continue;

        let signalTriggered = false;
        let stopLoss = price - params.atrStopMultiple * atr;
        let takeProfit1 = 0;
        let takeProfit2 = 0;
        let forcedSizePct: number | undefined;

        if (params.family === 'MEAN_REVERSION') {
          const bb = cache.bbs[s]?.[params.bbStdDev || 2.0];
          const rsi = cache.rsis[s]?.[barIdx];
          const adx = cache.adxs[s]?.[barIdx];
          if (!bb || rsi === undefined || adx === undefined) continue;

          const bbLower = bb.lower[barIdx];
          const isRanging = adx < (params.adxMax ?? 20);
          const nearLowerBand = candle.low <= bbLower * 1.005 || price <= bbLower * 1.01;
          const isOversoldRsi = rsi < (params.rsiEntry ?? 30);

          if (isRanging && (nearLowerBand || isOversoldRsi) && candle.close > candle.open) {
            signalTriggered = true;
          }
        } else if (params.family === 'VOLATILITY_BREAKOUT') {
          const bb = cache.bbs[s]?.[2.0];
          const squeezeLb = params.squeezeLookback ?? 90;
          const squeezePct = params.squeezePercentile ?? 25;
          if (!bb || barIdx < squeezeLb + 1) continue;

          if (params.rsFilterEnabled && s !== 'BTCUSDT') {
            const sym30d = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
            const btc30d = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
            if (sym30d - btc30d <= 0) continue;
          }

          const prevBw = bb.bandwidth[barIdx - 1];
          let leCount = 0;
          const bwStart = barIdx - squeezeLb;
          for (let k = bwStart; k < barIdx; k++) {
            if (bb.bandwidth[k] <= prevBw) leCount++;
          }
          const avgVol = cache.avgVol20[s]?.[barIdx] || 1;

          const wasSqueezed = (leCount / squeezeLb) * 100 <= squeezePct;
          const brokeOut =
            candle.close > bb.upper[barIdx] &&
            candle.close > candle.open &&
            candle.volume > (params.volumeThreshold ?? 1.5) * avgVol;

          if (wasSqueezed && brokeOut) {
            signalTriggered = true;
            takeProfit1 = price + (params.tp1AtrMultiplier ?? 3.0) * atr;
            takeProfit2 = price + (params.tp2AtrMultiplier ?? 5.5) * atr;
          }
        } else if (params.family === 'AI_PROPOSED' && params.customRuleSpec) {
          const spec = params.customRuleSpec;
          const evals = spec.entryConditions.map((c) =>
            evaluateDslCondition(c, s, barIdx, candlesBySymbol, cache)
          );
          signalTriggered = spec.entryLogic === 'ALL' ? evals.every(Boolean) : evals.some(Boolean);
          if (signalTriggered) {
            stopLoss =
              spec.stopLoss.type === 'ATR'
                ? price - spec.stopLoss.value * atr
                : price * (1 - spec.stopLoss.value / 100);
            takeProfit1 = spec.takeProfitAtr ? price + spec.takeProfitAtr * atr : 0;
            forcedSizePct = spec.positionSizePercent;
          }
        } else if (params.family === 'TREND_FOLLOWING') {
          const fastEma = cache.emas[s]?.[params.fastEma || 21]?.[barIdx];
          const midEma = cache.emas[s]?.[params.midEma || 50]?.[barIdx];
          const slowEma = cache.emas[s]?.[params.slowEma || 200]?.[barIdx];
          if (!fastEma || !midEma || !slowEma) continue;

          if (params.rsFilterEnabled && s !== 'BTCUSDT') {
            const sym30d = (price - symCandles[barIdx - 180].close) / symCandles[barIdx - 180].close;
            const btc30d = (btc4h[barIdx].close - btc4h[barIdx - 180].close) / btc4h[barIdx - 180].close;
            if (sym30d - btc30d <= 0) continue;
          }

          if (!(price > midEma && midEma > slowEma)) continue;

          const isPullback =
            candle.low <= fastEma * 1.008 && candle.close > candle.open && candle.close > fastEma;
          const lookback = params.breakoutLookback || 20;
          const lbStart = Math.max(0, barIdx - lookback);
          let prevHigh = 0;
          let volSum = 0;
          const lbCount = barIdx - lbStart || 1;
          for (let k = lbStart; k < barIdx; k++) {
            const sc = symCandles[k];
            if (sc.high > prevHigh) prevHigh = sc.high;
            volSum += sc.volume;
          }
          const avgVol = volSum / lbCount;
          const isBreakout =
            candle.close > prevHigh &&
            candle.volume > (params.volumeThreshold || 1.5) * avgVol &&
            candle.close > candle.open;

          if (isPullback || isBreakout) {
            signalTriggered = true;
            takeProfit1 = price + (params.tp1AtrMultiplier || 3.0) * atr;
            takeProfit2 = price + (params.tp2AtrMultiplier || 5.0) * atr;
          }
        }

        if (signalTriggered) {
          let effectiveRisk = maxRiskPercent;
          if (consecutiveLosses >= 2) effectiveRisk = maxRiskPercent * 0.5;

          const riskDollars = equity * (effectiveRisk / 100);
          const riskDistance = price - stopLoss;
          if (riskDistance <= 0) continue;

          let sizeUsd = forcedSizePct
            ? equity * (forcedSizePct / 100)
            : (riskDollars / riskDistance) * price;
          const maxAllowed = equity * (s === 'BTCUSDT' ? 0.35 : 0.25);
          if (sizeUsd > maxAllowed) sizeUsd = maxAllowed;

          const entryFee = sizeUsd * spotFeeRate;
          if (cash >= sizeUsd + entryFee && sizeUsd >= 150) {
            const entryPrice = price * (1 + slippageRate);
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
              initialSizeUsd: sizeUsd,
              initialMarginUsd: sizeUsd,
              leverage: 1,
              liquidationPrice: 0,
              fundingPaid: 0,
              stopLoss,
              takeProfit1,
              takeProfit2,
              atr,
              highestPriceSinceEntry: entryPrice,
              lowestPriceSinceEntry: entryPrice,
              isTp1Hit: false,
              realizedPart: 0,
              isRiskOffEntry: isRiskOff,
            });
          }
        }
      }
    }

    // Compute true mark-to-market equity for correlation and intrabar drawdown tracking
    let openMarketValue = 0;
    for (const pos of activePositions) {
      const px = candlesBySymbol[pos.symbol]?.[barIdx]?.close || pos.entryPrice;
      if (pos.isGrid) {
        let invVal = 0;
        if (pos.gridHeldInventory) {
          for (const held of pos.gridHeldInventory.values()) {
            invVal += held.qty * px;
          }
        }
        openMarketValue += (pos.gridCashUsd || 0) + invVal;
      } else {
        const unrealizedDelta = pos.isCarry
          ? 0
          : pos.side === 'LONG'
            ? (px - pos.entryPrice) * pos.amount
            : (pos.entryPrice - px) * pos.amount;
        openMarketValue += pos.marginUsd + unrealizedDelta;
      }
    }
    const mtmEquity = cash + openMarketValue;
    equityCurve.push(mtmEquity);
    if (collectSeries) {
      seriesPoints.push({
        time: currentBarTime * 1000,
        equity: Number(mtmEquity.toFixed(2)),
        isRiskOff,
      });
    }
    const barRet = prevMtmEquity > 0 ? (mtmEquity - prevMtmEquity) / prevMtmEquity : 0;
    barReturns.push(barRet);
    prevMtmEquity = mtmEquity;
  }

  // Close open positions at window end
  for (const pos of activePositions) {
    const symCandles = candlesBySymbol[pos.symbol];
    const isLong = pos.side === 'LONG';
    const rawPx = symCandles?.[endBar - 1]?.close || pos.entryPrice;
    const lastPrice = pos.isCarry
      ? rawPx
      : isLong
        ? rawPx * (1 - slippageRate)
        : rawPx * (1 + slippageRate);

    let totalNetPnl = 0;
    if (pos.isGrid) {
      const inv = pos.gridHeldInventory || new Map<number, { qty: number; buyCostUsd: number }>();
      let liqProceeds = 0;
      for (const held of inv.values()) {
        const gross = held.qty * lastPrice;
        const fee = gross * spotFeeRate;
        liqProceeds += gross - fee;
      }
      const finalCash = (pos.gridCashUsd || 0) + liqProceeds;
      inv.clear();
      totalNetPnl = finalCash - pos.initialMarginUsd;
      cash += finalCash;
      equity += totalNetPnl;
    } else {
      const rawPnl = pos.isCarry
        ? 0
        : isLong
          ? (lastPrice - pos.entryPrice) * pos.amount
          : (pos.entryPrice - lastPrice) * pos.amount;
      const spotLegsFee = pos.isCarry ? (pos.carrySpotSizeUsd ?? pos.sizeUsd) * 2 * spotFeeRate : 0;
      const fees = pos.isCarry
        ? (pos.sizeUsd + pos.amount * lastPrice) * perpFeeRate + spotLegsFee
        : (pos.sizeUsd + pos.amount * lastPrice) * effFeeRate;
      const finalNetPnl = rawPnl - fees;
      totalNetPnl =
        finalNetPnl + (pos.realizedPart || 0) + pos.fundingPaid;
      cash += pos.marginUsd + finalNetPnl;
      equity += finalNetPnl;
    }

    trades.push({
      symbol: pos.symbol,
      side: tradeSideLabel(pos),
      entryTime: pos.entryTime,
      exitTime: btc4h[endBar - 1]?.time || Date.now() / 1000,
      entryBar: pos.entryBar,
      exitBar: endBar - 1,
      entryPrice: Number(pos.entryPrice.toFixed(4)),
      exitPrice: Number(lastPrice.toFixed(4)),
      sizeUsd: Number(pos.initialSizeUsd.toFixed(2)),
      pnl: Number(totalNetPnl.toFixed(2)),
      pnlPercent: Number(((totalNetPnl / (pos.initialMarginUsd || 1)) * 100).toFixed(2)),
      reason: 'WINDOW_END',
      isRiskOffEntry: pos.isRiskOffEntry,
      leverage: pos.leverage,
      fundingPaid: pos.fundingPaid !== 0 ? Number(pos.fundingPaid.toFixed(2)) : undefined,
    });
  }

  // Update final bar return after window-end close
  if (barReturns.length > 0) {
    const prevEqBeforeEnd = equityCurve[equityCurve.length - 2] ?? startingBalance;
    barReturns[barReturns.length - 1] =
      prevEqBeforeEnd > 0 ? (cash - prevEqBeforeEnd) / prevEqBeforeEnd : 0;
    equityCurve[equityCurve.length - 1] = cash;
  }
  if (collectSeries && seriesPoints.length > 0) {
    seriesPoints[seriesPoints.length - 1].equity = Number(cash.toFixed(2));
  }

  const metrics = computeMetricsFromTrades(trades, startingBalance, equityCurve);
  return {
    metrics,
    trades,
    barReturns,
    seriesPoints: collectSeries ? seriesPoints : undefined,
  };
}

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 10) return 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denom = Math.sqrt(denA * denB);
  return denom > 0 ? Number((num / denom).toFixed(3)) : 0;
}

interface EvaluatedInternal {
  candidate: OptimizerCandidate;
  foldTrainOutputs: WindowSimulationOutput[];
  foldTestOutputs: WindowSimulationOutput[];
  oosReturnsConcat: number[];
}

// Build & Walk-Forward test a Portfolio of up to 3 low-correlation qualifying strategies
function buildAndEvaluatePortfolio(
  qualifyingItemsRaw: EvaluatedInternal[],
  foldDefs: Array<{
    foldIndex: number;
    trainPeriod: { start: number; end: number; days: number };
    testPeriod: { start: number; end: number; days: number };
  }>
): PortfolioCandidateResult {
  const qualifyingItems = qualifyingItemsRaw.filter(
    (item) =>
      item.candidate.qualifies &&
      item.candidate.verificationStatus !== 'PENDING_VERIFICATION' &&
      item.candidate.verificationStatus !== 'EXPERIMENT_ONLY' &&
      item.candidate.family !== 'SHORT_RS_ROTATION'
  );
  if (qualifyingItems.length < 2) {
    return {
      qualifies: false,
      status: 'INSUFFICIENT_QUALIFYING_STRATEGIES',
      reason:
        qualifyingItems.length === 0
          ? '0 strategies passed the 6-fold walk-forward hurdle across all families. Cannot construct a multi-strategy portfolio — fund remains in 100% USDT cash.'
          : `Only 1 strategy (${qualifyingItems[0].candidate.name}) qualified; at least 2 low-correlation qualifying strategies are required for portfolio construction.`,
      strategies: qualifyingItems.map((q) => ({
        candidateId: q.candidate.id,
        name: q.candidate.name,
        family: q.candidate.family,
        familyLabel: q.candidate.familyLabel,
        weightPercent: 100,
        outOfSamplePF: q.candidate.outOfSample.profitFactor,
        outOfSampleExpectancy: q.candidate.outOfSample.expectancy,
        outOfSampleTrades: q.candidate.outOfSample.totalTrades,
        profitableFoldsCount: q.candidate.profitableFoldsCount || 0,
      })),
      correlationMatrix: { labels: [], matrix: [] },
      inSample: computeMetricsFromTrades([]),
      outOfSample: computeMetricsFromTrades([]),
      folds: [],
      profitableFoldsCount: 0,
      totalFolds: 6,
      disqualificationReasons: [
        `Need >= 2 qualifying strategies (found ${qualifyingItems.length}).`,
      ],
    };
  }

  // Prefer diversity across distinct families first, then best ranked candidates
  const orderedPool: EvaluatedInternal[] = [];
  const usedFamilies = new Set<StrategyFamily>();
  for (const item of qualifyingItems) {
    if (!usedFamilies.has(item.candidate.family)) {
      usedFamilies.add(item.candidate.family);
      orderedPool.push(item);
    }
  }
  for (const item of qualifyingItems) {
    if (!orderedPool.includes(item)) orderedPool.push(item);
  }

  // Greedy low-correlation selection (up to 3 strategies with |corr| < 0.55)
  const selected: EvaluatedInternal[] = [orderedPool[0]];
  for (let i = 1; i < orderedPool.length && selected.length < 3; i++) {
    const cand = orderedPool[i];
    const maxAbsCorr = Math.max(
      ...selected.map((s) => Math.abs(pearsonCorrelation(cand.oosReturnsConcat, s.oosReturnsConcat)))
    );
    if (maxAbsCorr < 0.55) {
      selected.push(cand);
    }
  }

  if (selected.length < 2) {
    return {
      qualifies: false,
      status: 'INSUFFICIENT_QUALIFYING_STRATEGIES',
      reason:
        'Qualifying strategies exhibited pairwise return correlation >= 0.55; insufficient uncorrelated strategies for diversification.',
      strategies: [],
      correlationMatrix: { labels: [], matrix: [] },
      inSample: computeMetricsFromTrades([]),
      outOfSample: computeMetricsFromTrades([]),
      folds: [],
      profitableFoldsCount: 0,
      totalFolds: 6,
      disqualificationReasons: ['All qualifying strategies were too correlated (|r| >= 0.55).'],
    };
  }

  // Equal capital split across selected strategies (1/N)
  const nStrat = selected.length;
  const weight = 1 / nStrat;
  const weightPercent = Number((100 / nStrat).toFixed(1));

  // Build correlation matrix
  const labels = selected.map((s) => s.candidate.name);
  const matrix: number[][] = selected.map((a) =>
    selected.map((b) => (a === b ? 1 : pearsonCorrelation(a.oosReturnsConcat, b.oosReturnsConcat)))
  );

  // Combined 6-fold walk-forward simulation
  const portfolioFolds: WalkForwardFoldResult[] = [];
  let allTrainTrades: SimulatedTrade[] = [];
  let allTestTrades: SimulatedTrade[] = [];
  let oosEquityCurve: number[] = [10000];
  let isEquityCurve: number[] = [10000];
  let runningOosEq = 10000;
  let runningIsEq = 10000;

  for (let k = 0; k < foldDefs.length; k++) {
    const f = foldDefs[k];

    // Train window combined equity & weighted trades
    const foldTrainTrades: SimulatedTrade[] = [];
    const trainLen = selected[0].foldTrainOutputs[k].barReturns.length;
    let foldTrainEq = 10000;
    const foldTrainCurve: number[] = [foldTrainEq];
    for (let b = 0; b < trainLen; b++) {
      let portRet = 0;
      for (const s of selected) {
        portRet += weight * (s.foldTrainOutputs[k].barReturns[b] || 0);
      }
      foldTrainEq *= 1 + portRet;
      runningIsEq *= 1 + portRet;
      foldTrainCurve.push(foldTrainEq);
      isEquityCurve.push(runningIsEq);
    }
    for (const s of selected) {
      for (const tr of s.foldTrainOutputs[k].trades) {
        const scaledTrade = {
          ...tr,
          pnl: Number((tr.pnl * weight).toFixed(2)),
        };
        foldTrainTrades.push(scaledTrade);
        allTrainTrades.push(scaledTrade);
      }
    }
    foldTrainTrades.sort((a, b) => a.exitTime - b.exitTime);

    // Test window combined equity & weighted trades
    const foldTestTrades: SimulatedTrade[] = [];
    const testLen = selected[0].foldTestOutputs[k].barReturns.length;
    let foldTestEq = 10000;
    const foldTestCurve: number[] = [foldTestEq];
    for (let b = 0; b < testLen; b++) {
      let portRet = 0;
      for (const s of selected) {
        portRet += weight * (s.foldTestOutputs[k].barReturns[b] || 0);
      }
      foldTestEq *= 1 + portRet;
      runningOosEq *= 1 + portRet;
      foldTestCurve.push(foldTestEq);
      oosEquityCurve.push(runningOosEq);
    }
    for (const s of selected) {
      for (const tr of s.foldTestOutputs[k].trades) {
        const scaledTrade = {
          ...tr,
          pnl: Number((tr.pnl * weight).toFixed(2)),
        };
        foldTestTrades.push(scaledTrade);
        allTestTrades.push(scaledTrade);
      }
    }
    foldTestTrades.sort((a, b) => a.exitTime - b.exitTime);

    const trainMetrics = computeMetricsFromTrades(foldTrainTrades, 10000, foldTrainCurve);
    const testMetrics = computeMetricsFromTrades(foldTestTrades, 10000, foldTestCurve);
    const isProfitable = testMetrics.profitFactor > 1.2 && testMetrics.expectancy > 0;

    portfolioFolds.push({
      foldIndex: f.foldIndex,
      trainPeriod: f.trainPeriod,
      testPeriod: f.testPeriod,
      trainMetrics,
      testMetrics,
      isProfitable,
    });
  }

  allTrainTrades.sort((a, b) => a.exitTime - b.exitTime);
  allTestTrades.sort((a, b) => a.exitTime - b.exitTime);

  const inSample = computeMetricsFromTrades(allTrainTrades, 10000, isEquityCurve);
  const outOfSample = computeMetricsFromTrades(allTestTrades, 10000, oosEquityCurve);
  const profitableFoldsCount = portfolioFolds.filter((f) => f.isProfitable).length;

  const disqualificationReasons: string[] = [];
  if (inSample.totalTrades < 30) {
    disqualificationReasons.push(`INSUFFICIENT DATA: Portfolio IS trades ${inSample.totalTrades} < 30`);
  }
  if (outOfSample.totalTrades < 30) {
    disqualificationReasons.push(`INSUFFICIENT DATA: Portfolio OOS trades ${outOfSample.totalTrades} < 30`);
  }
  if (profitableFoldsCount < 4) {
    disqualificationReasons.push(`Profitable in only ${profitableFoldsCount}/6 test folds (min 4/6 required)`);
  }
  if (outOfSample.profitFactor <= 1.2) {
    disqualificationReasons.push(`Overall OOS PF ${outOfSample.profitFactor} <= 1.2`);
  }
  if (outOfSample.expectancy <= 0) {
    disqualificationReasons.push(`Overall OOS Expectancy $${outOfSample.expectancy} <= $0`);
  }
  if (outOfSample.maxDrawdownPercent >= 15) {
    disqualificationReasons.push(`Overall OOS Max DD ${outOfSample.maxDrawdownPercent}% >= 15%`);
  }

  const qualifies = disqualificationReasons.length === 0;

  return {
    qualifies,
    status: qualifies ? 'QUALIFIED_PORTFOLIO' : 'PORTFOLIO_FAILED_GATE',
    reason: qualifies
      ? `Diversified ${nStrat}-strategy portfolio (${weightPercent}% capital split each) passed 6-fold walk-forward with ${profitableFoldsCount}/6 profitable folds, OOS PF ${outOfSample.profitFactor}, Max DD ${outOfSample.maxDrawdownPercent}%.`
      : `Combined ${nStrat}-strategy portfolio failed the walk-forward gate: ${disqualificationReasons.join('; ')}`,
    strategies: selected.map((s, idx) => ({
      candidateId: s.candidate.id,
      name: s.candidate.name,
      family: s.candidate.family,
      familyLabel: s.candidate.familyLabel,
      weightPercent: idx === nStrat - 1 ? Number((100 - weightPercent * (nStrat - 1)).toFixed(1)) : weightPercent,
      outOfSamplePF: s.candidate.outOfSample.profitFactor,
      outOfSampleExpectancy: s.candidate.outOfSample.expectancy,
      outOfSampleTrades: s.candidate.outOfSample.totalTrades,
      profitableFoldsCount: s.candidate.profitableFoldsCount || 0,
    })),
    correlationMatrix: { labels, matrix },
    inSample,
    outOfSample,
    folds: portfolioFolds,
    profitableFoldsCount,
    totalFolds: 6,
    disqualificationReasons,
  };
}

// MAIN MULTI-FAMILY 6-FOLD ROLLING WALK-FORWARD OPTIMIZER
export function runMultiFamilyStrategyOptimizer(
  candlesBySymbol: Record<string, Candle[]>,
  btcDailyCandles: Candle[],
  fngHistory: HistoricalFngPoint[] = [],
  aiProposalsValidated: CustomStrategyRuleSpec[] = [],
  aiProposalsRejected: RejectedStrategyProposal[] = [],
  candles1hBySymbol: Record<string, Candle[]> = {},
  fundingHistoryBySymbol: Record<string, FundingRatePoint[]> = {}
): OptimizerRunResult {
  const btc4h = candlesBySymbol['BTCUSDT'] || Object.values(candlesBySymbol)[0];
  if (!btc4h || btc4h.length < 3000) {
    throw new Error(
      `Insufficient historical candles for 3-year rolling walk-forward (have ${btc4h?.length || 0}, need >= 3000).`
    );
  }

  const totalBars = btc4h.length;
  const cache = buildIndicatorCache(
    candlesBySymbol,
    btcDailyCandles,
    fngHistory,
    candles1hBySymbol,
    fundingHistoryBySymbol
  );
  const candidateParams = generateAllFamilyCandidates(aiProposalsValidated);

  // Define 6 Rolling Walk-Forward Folds:
  // Train: 12 months (~2,160 4h bars / 360 days)
  // Test: 3 months (~540 4h bars / 90 days)
  // Step: 3 months (~540 4h bars / 90 days)
  const stepSize = 540;
  const testSize = 540;
  const trainSize = 2160;

  interface FoldDef {
    foldIndex: number;
    trainStart: number;
    trainEnd: number;
    testStart: number;
    testEnd: number;
    trainPeriod: { start: number; end: number; days: number };
    testPeriod: { start: number; end: number; days: number };
  }

  const folds: FoldDef[] = [];
  for (let k = 0; k < 6; k++) {
    const testEnd = totalBars - (5 - k) * stepSize;
    const testStart = testEnd - testSize;
    const trainEnd = testStart;
    const trainStart = Math.max(0, trainEnd - trainSize);

    folds.push({
      foldIndex: k + 1,
      trainStart,
      trainEnd,
      testStart,
      testEnd,
      trainPeriod: {
        start: btc4h[trainStart].time * 1000,
        end: btc4h[trainEnd - 1].time * 1000,
        days: Math.round((trainEnd - trainStart) / 6),
      },
      testPeriod: {
        start: btc4h[testStart].time * 1000,
        end: btc4h[testEnd - 1].time * 1000,
        days: Math.round((testEnd - testStart) / 6),
      },
    });
  }

  const evaluatedInternal: EvaluatedInternal[] = [];

  for (let idx = 0; idx < candidateParams.length; idx++) {
    const params = candidateParams[idx];
    const candidateFolds: WalkForwardFoldResult[] = [];
    const foldTrainOutputs: WindowSimulationOutput[] = [];
    const foldTestOutputs: WindowSimulationOutput[] = [];
    let allTrainTrades: SimulatedTrade[] = [];
    let allTestTrades: SimulatedTrade[] = [];
    let oosReturnsConcat: number[] = [];

    for (const f of folds) {
      const trainResult = simulateWindow(candlesBySymbol, cache, params, f.trainStart, f.trainEnd);
      const testResult = simulateWindow(candlesBySymbol, cache, params, f.testStart, f.testEnd);

      const isProfitable = testResult.metrics.profitFactor > 1.2 && testResult.metrics.expectancy > 0;

      foldTrainOutputs.push(trainResult);
      foldTestOutputs.push(testResult);

      candidateFolds.push({
        foldIndex: f.foldIndex,
        trainPeriod: f.trainPeriod,
        testPeriod: f.testPeriod,
        trainMetrics: trainResult.metrics,
        testMetrics: testResult.metrics,
        isProfitable,
      });

      allTrainTrades = [...allTrainTrades, ...trainResult.trades];
      allTestTrades = [...allTestTrades, ...testResult.trades];
      oosReturnsConcat = [...oosReturnsConcat, ...testResult.barReturns];
    }

    const inSampleMetrics = computeMetricsFromTrades(allTrainTrades);
    const outOfSampleMetrics = computeMetricsFromTrades(allTestTrades);
    const profitableFoldsCount = candidateFolds.filter((f) => f.isProfitable).length;

    const coinBreakdown: Record<string, { trades: number; pnl: number; winRate: number; pf: number }> = {};
    for (const sym of Object.keys(candlesBySymbol)) {
      const symTrades = allTestTrades.filter((t) => t.symbol === sym);
      const wins = symTrades.filter((t) => t.pnl > 0).length;
      const gw = symTrades.filter((t) => t.pnl > 0).reduce((a, b) => a + b.pnl, 0);
      const gl = Math.abs(symTrades.filter((t) => t.pnl < 0).reduce((a, b) => a + b.pnl, 0));
      const pf = gl > 0 ? gw / gl : gw > 0 ? 99 : 0;
      coinBreakdown[sym] = {
        trades: symTrades.length,
        pnl: Number(symTrades.reduce((a, b) => a + b.pnl, 0).toFixed(2)),
        winRate: symTrades.length > 0 ? Number(((wins / symTrades.length) * 100).toFixed(1)) : 0,
        pf: Number(pf.toFixed(2)),
      };
    }

    const riskOnTrades = allTestTrades.filter((t) => !t.isRiskOffEntry);
    const riskOffTrades = allTestTrades.filter((t) => t.isRiskOffEntry);

    const disqualificationReasons: string[] = [];
    if (inSampleMetrics.totalTrades < 30) {
      disqualificationReasons.push(`INSUFFICIENT DATA: In-Sample trades ${inSampleMetrics.totalTrades} < 30 required`);
    }
    if (outOfSampleMetrics.totalTrades < 30) {
      disqualificationReasons.push(`INSUFFICIENT DATA: Out-of-Sample trades ${outOfSampleMetrics.totalTrades} < 30 required`);
    }
    if (profitableFoldsCount < 4) {
      disqualificationReasons.push(`Profitable in only ${profitableFoldsCount}/6 test folds (min 4/6 required)`);
    }
    if (outOfSampleMetrics.profitFactor <= 1.2) {
      disqualificationReasons.push(`Overall OOS PF ${outOfSampleMetrics.profitFactor} <= 1.2`);
    }
    if (outOfSampleMetrics.expectancy <= 0) {
      disqualificationReasons.push(`Overall OOS Expectancy $${outOfSampleMetrics.expectancy} <= $0`);
    }
    if (outOfSampleMetrics.maxDrawdownPercent >= 15) {
      disqualificationReasons.push(`Overall OOS Max DD ${outOfSampleMetrics.maxDrawdownPercent}% >= 15%`);
    }

    let verificationStatus: OptimizerCandidate['verificationStatus'];
    let gridClosureStats: GridClosureStats | undefined;

    if (params.family === 'GRID_TRADING') {
      const allGridClosures = [...allTrainTrades, ...allTestTrades];
      const breakoutAll = allGridClosures.filter((t) => t.reason === 'GRID_STOP_BREAKOUT');
      const timeStopAll = allGridClosures.filter((t) => t.reason === 'TIME_STOP');
      const windowEndAll = allGridClosures.filter((t) => t.reason === 'WINDOW_END');
      const losingAll = allGridClosures.filter((t) => t.pnl < 0);

      const breakoutOos = allTestTrades.filter((t) => t.reason === 'GRID_STOP_BREAKOUT');
      const timeStopOos = allTestTrades.filter((t) => t.reason === 'TIME_STOP');
      const losingOos = allTestTrades.filter((t) => t.pnl < 0);

      gridClosureStats = {
        totalClosures: allGridClosures.length,
        breakoutClosures: breakoutAll.length,
        breakoutNetPnl: Number(breakoutAll.reduce((a, b) => a + b.pnl, 0).toFixed(2)),
        breakoutTotalLoss: Number(
          Math.abs(breakoutAll.filter((t) => t.pnl < 0).reduce((a, b) => a + b.pnl, 0)).toFixed(2)
        ),
        timeStopClosures: timeStopAll.length,
        timeStopNetPnl: Number(timeStopAll.reduce((a, b) => a + b.pnl, 0).toFixed(2)),
        windowEndClosures: windowEndAll.length,
        losingClosures: losingAll.length,
        totalClosureLoss: Number(Math.abs(losingAll.reduce((a, b) => a + b.pnl, 0)).toFixed(2)),
        oosClosures: allTestTrades.length,
        oosBreakoutClosures: breakoutOos.length,
        oosBreakoutNetPnl: Number(breakoutOos.reduce((a, b) => a + b.pnl, 0).toFixed(2)),
        oosTimeStopClosures: timeStopOos.length,
        oosTimeStopNetPnl: Number(timeStopOos.reduce((a, b) => a + b.pnl, 0).toFixed(2)),
        oosLosingClosures: losingOos.length,
        oosTotalClosureLoss: Number(Math.abs(losingOos.reduce((a, b) => a + b.pnl, 0)).toFixed(2)),
        intrabarResolution: cache.hasReal1hData ? '1H_CONSERVATIVE' : '4H_FALLBACK',
      };

      if (!cache.hasReal1hData) {
        disqualificationReasons.unshift('PENDING VERIFICATION: Missing 1h Binance klines for intrabar grid check');
      }
      if (!cache.hasReal1hData || disqualificationReasons.length > 0) {
        verificationStatus = 'PENDING_VERIFICATION';
      } else {
        verificationStatus = 'VERIFIED_1H';
      }
    } else if (params.family === 'SHORT_RS_ROTATION') {
      verificationStatus = 'EXPERIMENT_ONLY';
      if (outOfSampleMetrics.maxDrawdownPercent >= 15) {
        disqualificationReasons.unshift(
          `EXPERIMENT ONLY: Max DD -${outOfSampleMetrics.maxDrawdownPercent}% exceeds 15% main-fund cap`
        );
      } else {
        disqualificationReasons.unshift('EXPERIMENT ONLY: Short RS-Rotation restricted to Experiment Lab');
      }
    }

    const qualifies =
      disqualificationReasons.length === 0 &&
      verificationStatus !== 'PENDING_VERIFICATION' &&
      verificationStatus !== 'EXPERIMENT_ONLY';
    const meta = getCandidateMetadata(params);

    evaluatedInternal.push({
      candidate: {
        id: `cand_${params.family.toLowerCase()}_${idx + 1}`,
        name: meta.name,
        family: params.family,
        familyLabel: FAMILY_LABELS[params.family],
        parameterSummary: meta.parameterSummary,
        params,
        simplicityScore: meta.simplicityScore,
        inSample: inSampleMetrics,
        outOfSample: outOfSampleMetrics,
        folds: candidateFolds,
        profitableFoldsCount,
        totalFolds: 6,
        coinBreakdown,
        regimeBreakdown: {
          riskOn: computeMetricsFromTrades(riskOnTrades),
          riskOff: computeMetricsFromTrades(riskOffTrades),
        },
        qualifies,
        verificationStatus,
        gridClosureStats,
        disqualificationReasons,
        rank: 0,
      },
      foldTrainOutputs,
      foldTestOutputs,
      oosReturnsConcat,
    });
  }

  // Rank candidates globally
  evaluatedInternal.sort((a, b) => {
    const ca = a.candidate;
    const cb = b.candidate;
    if (ca.qualifies && !cb.qualifies) return -1;
    if (!ca.qualifies && cb.qualifies) return 1;

    if (ca.profitableFoldsCount !== cb.profitableFoldsCount) {
      return (cb.profitableFoldsCount ?? 0) - (ca.profitableFoldsCount ?? 0);
    }
    const aSufficient = ca.inSample.totalTrades >= 30 && ca.outOfSample.totalTrades >= 30;
    const bSufficient = cb.inSample.totalTrades >= 30 && cb.outOfSample.totalTrades >= 30;
    if (aSufficient && !bSufficient) return -1;
    if (!aSufficient && bSufficient) return 1;

    const aScore = ca.outOfSample.profitFactor * 10 + ca.outOfSample.expectancy + (ca.simplicityScore / 100) * 2;
    const bScore = cb.outOfSample.profitFactor * 10 + cb.outOfSample.expectancy + (cb.simplicityScore / 100) * 2;
    return bScore - aScore;
  });

  evaluatedInternal.forEach((item, i) => {
    item.candidate.rank = i + 1;
  });

  // Build per-family summaries across all 12 families
  const allFamilies: StrategyFamily[] = [
    'MEAN_REVERSION',
    'FEAR_BUYING',
    'VOLATILITY_BREAKOUT',
    'RS_ROTATION',
    'TREND_FOLLOWING',
    'SHORT_TREND_FOLLOWING',
    'SHORT_VOLATILITY_BREAKOUT',
    'SHORT_MEAN_REVERSION',
    'SHORT_RS_ROTATION',
    'GRID_TRADING',
    'FUNDING_CARRY',
    'AI_PROPOSED',
  ];

  const familySummaries: FamilyBestSummary[] = allFamilies.map((fam) => {
    const famCandidates = evaluatedInternal
      .filter((item) => item.candidate.family === fam)
      .map((item) => item.candidate);
    const qualifiedCount = famCandidates.filter((c) => c.qualifies).length;
    return {
      family: fam,
      familyLabel: FAMILY_LABELS[fam],
      candidatesTested: famCandidates.length,
      qualifiedCount,
      verificationStatus: famCandidates[0]?.verificationStatus,
      bestCandidate: famCandidates[0] || null,
    };
  });

  // Build & test diversified low-correlation Portfolio of up to 3 qualifying strategies
  const qualifyingInternal = evaluatedInternal.filter(
    (item) =>
      item.candidate.qualifies &&
      item.candidate.verificationStatus !== 'PENDING_VERIFICATION' &&
      item.candidate.verificationStatus !== 'EXPERIMENT_ONLY'
  );
  const portfolioResult = buildAndEvaluatePortfolio(qualifyingInternal, folds);

  const bestCandidate = qualifyingInternal.length > 0 ? qualifyingInternal[0].candidate : null;
  const status: 'QUALIFIED_CANDIDATE_FOUND' | 'NO_QUALIFYING_CANDIDATES' =
    bestCandidate !== null || portfolioResult.qualifies
      ? 'QUALIFIED_CANDIDATE_FOUND'
      : 'NO_QUALIFYING_CANDIDATES';

  const inSamplePeriod = {
    start: folds[0].trainPeriod.start,
    end: folds[5].trainPeriod.end,
    bars: folds[0].trainEnd - folds[0].trainStart,
    days: Math.round(trainSize / 6),
  };

  const outOfSamplePeriod = {
    start: folds[0].testPeriod.start,
    end: folds[5].testPeriod.end,
    bars: testSize * 6,
    days: Math.round((testSize * 6) / 6),
  };

  // Top candidates: best candidate from each family + overall top up to 10
  const topList: OptimizerCandidate[] = [];
  const seenIds = new Set<string>();
  for (const item of evaluatedInternal.slice(0, 6)) {
    if (!seenIds.has(item.candidate.id)) {
      seenIds.add(item.candidate.id);
      topList.push(item.candidate);
    }
  }
  for (const fs of familySummaries) {
    if (fs.bestCandidate && !seenIds.has(fs.bestCandidate.id)) {
      seenIds.add(fs.bestCandidate.id);
      topList.push(fs.bestCandidate);
    }
  }

  return {
    id: `opt_run_${Date.now()}`,
    timestamp: Date.now(),
    totalCandidatesEvaluated: evaluatedInternal.length,
    walkForwardMethod: '6_FOLD_ROLLING_WALK_FORWARD',
    totalHistoryBars: totalBars,
    totalHistoryDays: Math.round(totalBars / 6),
    fearGreedRecordsCount: fngHistory.length,
    inSamplePeriod,
    outOfSamplePeriod,
    universeSymbols: Object.keys(candlesBySymbol),
    status,
    bestCandidate,
    topCandidates: topList,
    familySummaries,
    aiProposalsValidated,
    aiProposalsRejected,
    portfolioResult,
    supervisorAnalysis: '', // Populated by Supervisor CIO Gemini Pro in server.ts
    championBacktestGate: {
      passesGate: false,
      profitFactor: 0.79,
      expectancy: -10.54,
      winRate: 40.3,
      netPnl: -706,
    },
  };
}

// Generate full 3-year Historical Replay (trades, daily equity curve vs BTC buy-and-hold, month-by-month PnL)
export function generateHistoricalReplay(
  candlesBySymbol: Record<string, Candle[]>,
  btcDailyCandles: Candle[],
  fngHistory: HistoricalFngPoint[],
  candidate: OptimizerCandidate,
  existingCache?: IndicatorCache,
  candles1hBySymbol: Record<string, Candle[]> = {},
  fundingHistoryBySymbol: Record<string, FundingRatePoint[]> = {}
): HistoricalReplayResult {
  const btc4h = candlesBySymbol['BTCUSDT'] || Object.values(candlesBySymbol)[0];
  if (!btc4h || btc4h.length < 300) {
    throw new Error('Insufficient 4h candles for historical replay.');
  }

  const cache =
    existingCache ||
    buildIndicatorCache(
      candlesBySymbol,
      btcDailyCandles,
      fngHistory,
      candles1hBySymbol,
      fundingHistoryBySymbol
    );
  const startBar = Math.min(200, Math.max(0, btc4h.length - 10));
  const sim = simulateWindow(
    candlesBySymbol,
    cache,
    candidate.params,
    startBar,
    btc4h.length,
    10000,
    true
  );

  const series = sim.seriesPoints || [];
  const baseBtcPrice = btc4h[startBar]?.close || 1;
  const btcBarPriceByMs = new Map<number, number>();
  for (let i = startBar; i < btc4h.length; i++) {
    btcBarPriceByMs.set(btc4h[i].time * 1000, btc4h[i].close);
  }

  // Sample daily (every 6th 4h bar) plus final bar so 3y = ~1,060 points (~150 weeks -> clean 1w/sec replay)
  const equityCurve: HistoricalReplayPoint[] = [];
  for (let i = 0; i < series.length; i++) {
    if (i === 0 || i === series.length - 1 || i % 6 === 0) {
      const pt = series[i];
      const btcPx = btcBarPriceByMs.get(pt.time) || baseBtcPrice;
      const btcBuyHoldEquity = Number(((btcPx / baseBtcPrice) * 10000).toFixed(2));
      equityCurve.push({
        time: pt.time,
        equity: pt.equity,
        btcBuyHoldEquity,
        isRiskOff: pt.isRiskOff,
      });
    }
  }

  const trades: HistoricalReplayTrade[] = sim.trades.map((t, idx) => ({
    id: `${candidate.id}_tr_${idx + 1}`,
    symbol: t.symbol,
    side: t.side,
    entryTime: t.entryTime * 1000,
    exitTime: t.exitTime * 1000,
    entryPrice: t.entryPrice,
    exitPrice: t.exitPrice,
    sizeUsd: t.sizeUsd,
    pnl: t.pnl,
    pnlPercent: t.pnlPercent,
    reason: t.reason,
    isRiskOffEntry: t.isRiskOffEntry,
    leverage: t.leverage,
    fundingPaid: t.fundingPaid,
  }));

  // Compute monthly BTC returns and monthly strategy PnL across all months in [startBar, btc4h.length)
  const monthBtcMap = new Map<string, { firstOpen: number; lastClose: number }>();
  for (let i = startBar; i < btc4h.length; i++) {
    const c = btc4h[i];
    const m = new Date(c.time * 1000).toISOString().slice(0, 7);
    const existing = monthBtcMap.get(m);
    if (!existing) {
      monthBtcMap.set(m, { firstOpen: c.open || c.close, lastClose: c.close });
    } else {
      existing.lastClose = c.close;
    }
  }

  const monthEqMap = new Map<string, { startEq: number; endEq: number }>();
  for (const pt of equityCurve) {
    const m = new Date(pt.time).toISOString().slice(0, 7);
    const existing = monthEqMap.get(m);
    if (!existing) {
      monthEqMap.set(m, { startEq: pt.equity, endEq: pt.equity });
    } else {
      existing.endEq = pt.equity;
    }
  }

  const monthTradesMap = new Map<string, HistoricalReplayTrade[]>();
  for (const tr of trades) {
    const m = new Date(tr.exitTime).toISOString().slice(0, 7);
    const list = monthTradesMap.get(m) || [];
    list.push(tr);
    monthTradesMap.set(m, list);
  }

  const allMonths = Array.from(monthBtcMap.keys()).sort();
  const monthlyPnl: MonthlyPnlRow[] = allMonths.map((month) => {
    const mTrades = monthTradesMap.get(month) || [];
    const wins = mTrades.filter((t) => t.pnl > 0).length;
    const netPnl = Number(mTrades.reduce((a, b) => a + b.pnl, 0).toFixed(2));
    const eqInfo = monthEqMap.get(month);
    const startEq = eqInfo?.startEq || 10000;
    const returnPercent = Number(((netPnl / Math.max(startEq, 1)) * 100).toFixed(2));
    const btcInfo = monthBtcMap.get(month)!;
    const btcReturnPercent = Number(
      (((btcInfo.lastClose - btcInfo.firstOpen) / Math.max(btcInfo.firstOpen, 1)) * 100).toFixed(2)
    );
    return {
      month,
      tradesCount: mTrades.length,
      winningTrades: wins,
      winRate: mTrades.length > 0 ? Number(((wins / mTrades.length) * 100).toFixed(1)) : 0,
      netPnl,
      returnPercent,
      btcReturnPercent,
    };
  });

  const endingEquity =
    equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equity : 10000;
  const btcBuyHoldEndingEquity =
    equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].btcBuyHoldEquity : 10000;

  return {
    candidateId: candidate.id,
    candidateName: candidate.name,
    family: candidate.family,
    familyLabel: candidate.familyLabel,
    qualifies: candidate.qualifies,
    parameterSummary: candidate.parameterSummary,
    startTime: btc4h[startBar].time * 1000,
    endTime: btc4h[btc4h.length - 1].time * 1000,
    startingEquity: 10000,
    endingEquity: Number(endingEquity.toFixed(2)),
    netPnl: Number((endingEquity - 10000).toFixed(2)),
    netPnlPercent: Number((((endingEquity - 10000) / 10000) * 100).toFixed(2)),
    btcBuyHoldEndingEquity: Number(btcBuyHoldEndingEquity.toFixed(2)),
    btcBuyHoldReturnPercent: Number((((btcBuyHoldEndingEquity - 10000) / 10000) * 100).toFixed(2)),
    winRate: sim.metrics.winRate,
    profitFactor: sim.metrics.profitFactor,
    expectancy: sim.metrics.expectancy,
    maxDrawdownPercent: sim.metrics.maxDrawdownPercent,
    totalTrades: trades.length,
    trades,
    equityCurve,
    monthlyPnl,
  };
}

