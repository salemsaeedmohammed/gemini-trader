import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Search,
  FlaskConical,
  Shield,
  FastForward,
} from 'lucide-react';
import {
  HistoricalReplayResult,
  HistoricalReplayTrade,
  LiveExperimentAccount,
  MacroRegimeState,
  Position,
  StrategyFamily,
  SupervisorExperimentStats,
} from '../types/trading';
import { Language } from '../utils/i18n';

interface ExperimentLabViewProps {
  experiments: LiveExperimentAccount[];
  supervisorExperimentStats: SupervisorExperimentStats | null;
  macroRegime: MacroRegimeState | null;
  currentFng: number | null;
  mainFundBalance: number;
  replaysByFamily: Record<string, HistoricalReplayResult>;
  isLoadingReplays: boolean;
  isRunningCycle: boolean;
  isStartingAll: boolean;
  onFetchReplays: () => void;
  onStartAllExperiments: () => void;
  onRunCycleNow: () => void;
  onResetExperiment: (id: string) => void;
  onToggleRegimeFilter: (id: string, enabled: boolean) => void;
  onToggleStatus: (id: string) => void;
  language: Language;
}

const FAMILY_TAB_ORDER: Array<{ family: StrategyFamily; shortLabel: string }> = [
  { family: 'RS_ROTATION', shortLabel: 'RS-Rotation' },
  { family: 'MEAN_REVERSION', shortLabel: 'Mean-Reversion' },
  { family: 'TREND_FOLLOWING', shortLabel: 'Trend Following' },
  { family: 'VOLATILITY_BREAKOUT', shortLabel: 'Vol Breakout' },
  { family: 'FEAR_BUYING', shortLabel: 'Fear Buying' },
  { family: 'AI_PROPOSED', shortLabel: 'AI-Proposed' },
  { family: 'SHORT_RS_ROTATION', shortLabel: 'Short RS-Rot' },
  { family: 'SHORT_TREND_FOLLOWING', shortLabel: 'Short Trend' },
  { family: 'SHORT_VOLATILITY_BREAKOUT', shortLabel: 'Short Vol' },
  { family: 'SHORT_MEAN_REVERSION', shortLabel: 'Short Mean-Rev' },
  { family: 'GRID_TRADING', shortLabel: 'Grid Trading' },
  { family: 'FUNDING_CARRY', shortLabel: 'Funding Carry' },
];

function fmtDate(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toISOString().slice(0, 10);
}

function fmtDateTime(ms: number): string {
  if (!ms) return 'Never';
  const d = new Date(ms);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} UTC`;
}

function fmtCurrency(n: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtPrice(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n) || n <= 0) return '—';
  return n >= 100
    ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n >= 1
    ? n.toFixed(3)
    : n.toFixed(5);
}

function isShortFamily(family: StrategyFamily): boolean {
  return family.startsWith('SHORT_');
}

function getSideLabel(pos: Position, family: StrategyFamily): string {
  if (pos.isCarry || family === 'FUNDING_CARRY') return 'CARRY';
  if (pos.gridState || family === 'GRID_TRADING') return 'GRID';
  return pos.side;
}

const EquitySparkline: React.FC<{
  points: Array<{ time: number; equity: number }>;
  startingBalance: number;
  currentEquity: number;
}> = ({ points, startingBalance, currentEquity }) => {
  const series =
    points && points.length >= 2
      ? points.slice(-72)
      : [
          { time: 0, equity: startingBalance },
          { time: 1, equity: currentEquity },
        ];

  const vals = series.map((p) => p.equity);
  const rawMin = Math.min(startingBalance, ...vals);
  const rawMax = Math.max(startingBalance, ...vals);
  const pad = Math.max(25, (rawMax - rawMin) * 0.15);
  const yMin = rawMin - pad;
  const yMax = rawMax + pad;
  const spanY = Math.max(1, yMax - yMin);

  const w = 280;
  const h = 48;
  const toX = (idx: number) => (idx / Math.max(1, series.length - 1)) * w;
  const toY = (v: number) => h - ((v - yMin) / spanY) * h;

  const pathD = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(pt.equity).toFixed(1)}`)
    .join(' ');
  const baseY = toY(startingBalance);
  const strokeColor =
    currentEquity > startingBalance
      ? '#10b981'
      : currentEquity < startingBalance
      ? '#f43f5e'
      : '#38bdf8';

  return (
    <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg px-2.5 py-2">
      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 mb-1">
        <span>Equity Curve ({series.length} pts)</span>
        <span>
          L ${fmtCurrency(rawMin)} · H ${fmtCurrency(rawMax)}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-11 overflow-visible">
        <line
          x1={0}
          x2={w}
          y1={baseY}
          y2={baseY}
          stroke="rgba(148, 163, 184, 0.3)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <path
          d={pathD}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};

export const ExperimentLabView: React.FC<ExperimentLabViewProps> = ({
  experiments,
  supervisorExperimentStats,
  macroRegime,
  currentFng,
  mainFundBalance,
  replaysByFamily,
  isLoadingReplays,
  isRunningCycle,
  isStartingAll,
  onFetchReplays,
  onStartAllExperiments,
  onRunCycleNow,
  onResetExperiment,
  onToggleRegimeFilter,
  onToggleStatus,
}) => {
  const [expandedExpId, setExpandedExpId] = useState<string | null>(null);

  // Historical replay state
  const [selectedFamily, setSelectedFamily] = useState<StrategyFamily>('RS_ROTATION');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [replaySpeedDaysPerSec, setReplaySpeedDaysPerSec] = useState<1 | 7 | 28>(7);
  const [replayIdxFloat, setReplayIdxFloat] = useState<number>(0);
  const [showFullBeforeReplayEnd, setShowFullBeforeReplayEnd] = useState<boolean>(false);
  const [tradeSearch, setTradeSearch] = useState<string>('');
  const [tradeFilterMode, setTradeFilterMode] = useState<'ALL' | 'WINS' | 'LOSSES'>('ALL');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hasInitializedReplay = useRef(false);

  useEffect(() => {
    if (Object.keys(replaysByFamily).length === 0 && !isLoadingReplays) {
      onFetchReplays();
    }
  }, [replaysByFamily, isLoadingReplays, onFetchReplays]);

  const activeReplay: HistoricalReplayResult | null = replaysByFamily[selectedFamily] || null;
  const curveLen = activeReplay?.equityCurve.length || 0;

  useEffect(() => {
    if (curveLen > 0) {
      if (!hasInitializedReplay.current) {
        hasInitializedReplay.current = true;
        setReplayIdxFloat(curveLen - 1);
      } else {
        setIsPlaying(false);
        setReplayIdxFloat(curveLen - 1);
      }
    }
  }, [selectedFamily, curveLen]);

  useEffect(() => {
    if (!isPlaying || curveLen <= 1) return;
    const stepPer100ms = replaySpeedDaysPerSec / 10;
    const timer = window.setInterval(() => {
      setReplayIdxFloat((prev) => {
        const next = prev + stepPer100ms;
        if (next >= curveLen - 1) {
          setIsPlaying(false);
          return curveLen - 1;
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [isPlaying, replaySpeedDaysPerSec, curveLen]);

  const currentReplayIdx = Math.min(
    Math.max(0, Math.round(replayIdxFloat)),
    Math.max(0, curveLen - 1)
  );
  const currentPoint = activeReplay?.equityCurve[currentReplayIdx] || null;
  const cursorTime = currentPoint?.time || activeReplay?.endTime || 0;

  const visibleTrades: HistoricalReplayTrade[] = useMemo(() => {
    if (!activeReplay) return [];
    const base = showFullBeforeReplayEnd
      ? activeReplay.trades
      : activeReplay.trades.filter((t) => t.exitTime <= cursorTime);
    return base.filter((t) => {
      if (tradeFilterMode === 'WINS' && t.pnl <= 0) return false;
      if (tradeFilterMode === 'LOSSES' && t.pnl > 0) return false;
      if (tradeSearch.trim()) {
        const q = tradeSearch.trim().toUpperCase();
        if (!t.symbol.includes(q) && !t.reason.toUpperCase().includes(q)) return false;
      }
      return true;
    });
  }, [activeReplay, cursorTime, showFullBeforeReplayEnd, tradeSearch, tradeFilterMode]);

  const visibleMonthlyRows = useMemo(() => {
    if (!activeReplay) return [];
    if (showFullBeforeReplayEnd || currentReplayIdx >= curveLen - 1) {
      return activeReplay.monthlyPnl;
    }
    const cursorMonth = new Date(cursorTime).toISOString().slice(0, 7);
    return activeReplay.monthlyPnl.filter((m) => m.month <= cursorMonth);
  }, [activeReplay, cursorTime, showFullBeforeReplayEnd, currentReplayIdx, curveLen]);

  // SVG Chart Geometry
  const chartDims = { width: 1000, height: 320, padL: 64, padR: 20, padT: 20, padB: 32 };
  const plotW = chartDims.width - chartDims.padL - chartDims.padR;
  const plotH = chartDims.height - chartDims.padT - chartDims.padB;

  const chartComputed = useMemo(() => {
    if (!activeReplay || activeReplay.equityCurve.length < 2) return null;
    const full = activeReplay.equityCurve;
    const minT = full[0].time;
    const maxT = full[full.length - 1].time;
    const spanT = Math.max(1, maxT - minT);

    let minEq = 10000;
    let maxEq = 10000;
    for (const pt of full) {
      if (pt.equity < minEq) minEq = pt.equity;
      if (pt.btcBuyHoldEquity < minEq) minEq = pt.btcBuyHoldEquity;
      if (pt.equity > maxEq) maxEq = pt.equity;
      if (pt.btcBuyHoldEquity > maxEq) maxEq = pt.btcBuyHoldEquity;
    }
    const padEq = Math.max(300, (maxEq - minEq) * 0.08);
    const yMin = Math.max(0, minEq - padEq);
    const yMax = maxEq + padEq;
    const spanY = Math.max(1, yMax - yMin);

    const toX = (t: number) => chartDims.padL + ((t - minT) / spanT) * plotW;
    const toY = (v: number) => chartDims.padT + plotH - ((v - yMin) / spanY) * plotH;

    const riskOffBands: Array<{ x1: number; x2: number }> = [];
    let bandStart: number | null = null;
    for (let i = 0; i < full.length; i++) {
      if (full[i].isRiskOff && bandStart === null) {
        bandStart = toX(full[i].time);
      } else if (!full[i].isRiskOff && bandStart !== null) {
        riskOffBands.push({ x1: bandStart, x2: toX(full[i].time) });
        bandStart = null;
      }
    }
    if (bandStart !== null) {
      riskOffBands.push({ x1: bandStart, x2: toX(maxT) });
    }

    const activeSlice = full.slice(0, Math.max(1, currentReplayIdx + 1));
    const stratPath = activeSlice
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${toX(pt.time).toFixed(1)},${toY(pt.equity).toFixed(1)}`)
      .join(' ');
    const btcPath = activeSlice
      .map(
        (pt, i) =>
          `${i === 0 ? 'M' : 'L'}${toX(pt.time).toFixed(1)},${toY(pt.btcBuyHoldEquity).toFixed(1)}`
      )
      .join(' ');

    const markers = activeReplay.trades
      .filter((t) => t.exitTime <= cursorTime)
      .map((t) => {
        let nearestEq = activeSlice[activeSlice.length - 1]?.equity || 10000;
        let bestDiff = Infinity;
        for (let i = 0; i < activeSlice.length; i += Math.max(1, Math.floor(activeSlice.length / 250))) {
          const diff = Math.abs(activeSlice[i].time - t.exitTime);
          if (diff < bestDiff) {
            bestDiff = diff;
            nearestEq = activeSlice[i].equity;
          }
        }
        return {
          id: t.id,
          x: toX(t.exitTime),
          y: toY(nearestEq),
          win: t.pnl >= 0,
          symbol: t.symbol,
          pnl: t.pnl,
        };
      });

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = yMin + f * spanY;
      return { val, y: toY(val) };
    });

    const baselineY = toY(10000);

    return {
      yMin,
      yMax,
      toX,
      toY,
      riskOffBands,
      stratPath,
      btcPath,
      markers,
      yTicks,
      baselineY,
      activeSlice,
    };
  }, [activeReplay, currentReplayIdx, cursorTime, plotW, plotH]);

  const { longNeutralExps, shortExps, longStats, shortStats } = useMemo(() => {
    const sorted = [...experiments].sort((a, b) => b.equity - a.equity);
    const longList = sorted.filter((e) => !isShortFamily(e.family));
    const shortList = sorted.filter((e) => isShortFamily(e.family));

    const summarize = (list: LiveExperimentAccount[]) => {
      const count = list.length;
      const totalEquity = list.reduce((s, e) => s + (e.equity || 0), 0);
      const totalStart = list.reduce((s, e) => s + (e.startingBalance || 10000), 0);
      const avgReturn = totalStart > 0 ? ((totalEquity - totalStart) / totalStart) * 100 : 0;
      const openPositions = list.reduce((s, e) => s + e.positions.length, 0);
      const closedTrades = list.reduce((s, e) => s + (e.stats?.tradesCount || 0), 0);
      const netFunding = list.reduce(
        (s, e) =>
          s +
          e.positions.reduce((ps, p) => ps + (p.fundingPaid || 0), 0) +
          e.closedTrades.reduce((ts, t) => ts + (t.fundingPaid || 0), 0),
        0
      );
      return { count, totalEquity, avgReturn, openPositions, closedTrades, netFunding };
    };

    return {
      longNeutralExps: longList,
      shortExps: shortList,
      longStats: summarize(longList),
      shortStats: summarize(shortList),
    };
  }, [experiments]);

  const handleReplayPlayToggle = () => {
    if (!activeReplay || curveLen <= 1) return;
    if (currentReplayIdx >= curveLen - 1) {
      setReplayIdxFloat(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((p) => !p);
    }
  };

  const renderExperimentCard = (exp: LiveExperimentAccount, rankIdx: number) => {
    const isExpanded = expandedExpId === exp.id;
    const pnlColor =
      exp.returnPercent > 0
        ? 'text-emerald-400'
        : exp.returnPercent < 0
        ? 'text-rose-400'
        : 'text-slate-300';
    const isShortAcc = isShortFamily(exp.family);

    return (
      <div
        key={exp.id}
        className="bg-[#090d16] border border-slate-800 rounded-xl p-4 space-y-3"
      >
        {/* Top Card Header & Controls */}
        <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-800/80">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                #{rankIdx + 1}
              </span>
              <h4 className="font-bold text-sm text-slate-100 truncate">
                {exp.familyLabel}
              </h4>
              <span
                className={`text-[10px] font-mono font-bold ${
                  isShortAcc ? 'text-rose-400' : 'text-sky-400'
                }`}
              >
                {isShortAcc
                  ? 'SHORT PERP ≤2x'
                  : exp.family === 'GRID_TRADING' || exp.family === 'FUNDING_CARRY'
                  ? 'MARKET-NEUTRAL'
                  : 'LONG / SPOT'}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
              {exp.candidateName} · {exp.status}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => onToggleRegimeFilter(exp.id, !exp.regimeFilterEnabled)}
              className={`px-2 py-1 rounded text-[11px] font-mono font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                exp.regimeFilterEnabled
                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/40 hover:bg-sky-500/25'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
              }`}
              title="Toggle asymmetric BTC macro regime filter ON/OFF"
            >
              Regime {exp.regimeFilterEnabled ? 'ON' : 'OFF'}
            </button>
            <button
              onClick={() => onToggleStatus(exp.id)}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer"
            >
              {exp.status === 'RUNNING' ? 'Pause' : 'Start'}
            </button>
            <button
              onClick={() => onResetExperiment(exp.id)}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-700/60 text-slate-300 hover:text-rose-300 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset
            </button>
            <button
              onClick={() => setExpandedExpId(isExpanded ? null : exp.id)}
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 shrink-0 cursor-pointer"
              aria-label="Inspect experiment details"
            >
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Metrics & Equity Sparkline */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-6 grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Equity</div>
              <div className="font-bold text-slate-100 text-sm">${fmtCurrency(exp.equity)}</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Return</div>
              <div className={`font-bold text-sm ${pnlColor}`}>
                {exp.returnPercent >= 0 ? '+' : ''}
                {exp.returnPercent.toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Trades / WR</div>
              <div className="font-semibold text-slate-200">
                {exp.stats.tradesCount} · {exp.stats.winRate.toFixed(0)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Profit Factor</div>
              <div className="font-semibold text-slate-200">{exp.stats.profitFactor.toFixed(2)}</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Max DD</div>
              <div className="font-semibold text-rose-400">-{exp.stats.maxDrawdown.toFixed(2)}%</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 uppercase">Cash Reserve</div>
              <div className="font-semibold text-slate-300">${fmtCurrency(exp.cashBalance)}</div>
            </div>
          </div>

          <div className="md:col-span-6">
            <EquitySparkline
              points={exp.equityCurve}
              startingBalance={exp.startingBalance}
              currentEquity={exp.equity}
            />
          </div>
        </div>

        {/* Open Positions in Card */}
        {exp.positions.length > 0 ? (
          <div className="border-t border-slate-800/80 pt-2.5 space-y-1.5">
            <div className="text-[10px] font-mono uppercase text-slate-400 font-semibold">
              Open Positions ({exp.positions.length})
            </div>
            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="bg-slate-950/80 text-slate-500 border-b border-slate-800">
                  <tr>
                    <th className="py-1.5 px-2.5 text-left">Coin / Side</th>
                    <th className="py-1.5 px-2 text-right">Lev / Margin</th>
                    <th className="py-1.5 px-2 text-right">Entry → Live</th>
                    <th className="py-1.5 px-2 text-right">Liq. Price</th>
                    <th className="py-1.5 px-2 text-right">Funding</th>
                    <th className="py-1.5 px-2.5 text-right">Live PnL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {exp.positions.map((pos) => {
                    const sideTag = getSideLabel(pos, exp.family);
                    const lev = pos.leverage ?? (pos.side === 'SHORT' ? 2 : 1);
                    const margin = pos.marginUsd && pos.marginUsd > 0 ? pos.marginUsd : pos.sizeUsd;
                    const funding = pos.fundingPaid || 0;
                    return (
                      <tr key={pos.id} className="hover:bg-slate-900/40">
                        <td className="py-1.5 px-2.5 text-slate-100 font-semibold whitespace-nowrap">
                          <span>{pos.symbol.replace('USDT', '')}</span>{' '}
                          <span
                            className={`text-[10px] ${
                              sideTag === 'SHORT'
                                ? 'text-rose-400'
                                : sideTag === 'CARRY' || sideTag === 'GRID'
                                ? 'text-sky-400'
                                : 'text-emerald-400'
                            }`}
                          >
                            {sideTag}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-300 whitespace-nowrap">
                          {lev}x · ${fmtCurrency(margin)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-300 whitespace-nowrap">
                          ${fmtPrice(pos.entryPrice)} → ${fmtPrice(pos.currentPrice)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-amber-300 whitespace-nowrap">
                          {pos.liquidationPrice && pos.liquidationPrice > 0
                            ? `$${fmtPrice(pos.liquidationPrice)}`
                            : 'None (1x)'}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right whitespace-nowrap ${
                            funding > 0
                              ? 'text-emerald-400'
                              : funding < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {funding >= 0 ? '+' : ''}${funding.toFixed(2)}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 text-right font-semibold whitespace-nowrap ${
                            pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)} (
                          {pos.unrealizedPnlPercent >= 0 ? '+' : ''}
                          {pos.unrealizedPnlPercent}%)
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {exp.positions.some((p) => p.gridState) && (
              <div className="text-[10px] font-mono text-sky-300/90 px-1">
                {exp.positions
                  .filter((p) => p.gridState)
                  .map((p) => (
                    <span key={p.id} className="mr-3">
                      {p.symbol.replace('USDT', '')} Grid: ${fmtPrice(p.gridState!.lowerRange)}–$
                      {fmtPrice(p.gridState!.upperRange)} ({p.gridState!.levelsCount} rungs,{' '}
                      {p.gridState!.gridTradesCount} fills, realized +$
                      {p.gridState!.realizedGridPnl.toFixed(2)})
                    </span>
                  ))}
              </div>
            )}
          </div>
        ) : (
          <div className="text-[11px] font-mono text-slate-500 border-t border-slate-800/70 pt-2">
            No open positions (100% USDT paper cash)
          </div>
        )}

        {/* Latest Cycle Action */}
        <div className="border-t border-slate-800/80 pt-2 text-[11px]">
          <div className="flex items-center gap-2 font-mono">
            <span
              className={`font-bold ${
                exp.lastAction?.action === 'BUY' ||
                exp.lastAction?.action === 'REBALANCE' ||
                exp.lastAction?.action === 'GRID_OPEN' ||
                exp.lastAction?.action === 'CARRY_OPEN'
                  ? 'text-emerald-400'
                  : exp.lastAction?.action === 'SHORT'
                  ? 'text-sky-400'
                  : exp.lastAction?.action === 'REGIME_BLOCKED' ||
                    exp.lastAction?.action === 'GUARDRAIL_BLOCKED'
                  ? 'text-amber-400'
                  : exp.lastAction?.action === 'LIQUIDATION'
                  ? 'text-rose-400'
                  : 'text-slate-400'
              }`}
            >
              {exp.lastAction?.action || 'HOLD'}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-500 font-mono tabular-nums">
              {exp.lastCycleAt ? fmtDateTime(exp.lastCycleAt) : 'Pending cycle'}
            </span>
          </div>
          <p className="text-slate-300 mt-0.5 leading-snug line-clamp-2">
            {exp.lastAction?.reason || 'Waiting for next evaluation cycle...'}
          </p>
        </div>

        {/* Expanded Details Drawer */}
        {isExpanded && (
          <div className="border-t border-slate-800 pt-3 space-y-2.5 text-xs">
            <div className="font-mono text-[11px] text-slate-300 space-y-1">
              <div>
                <span className="text-slate-500">Rules:</span> {exp.parameterSummary}
              </div>
              <div className="flex flex-wrap gap-3 tabular-nums">
                <span>
                  Heat: <strong>{exp.stats.portfolioHeat.toFixed(2)}%</strong> / 6.0%
                </span>
                <span>·</span>
                <span>
                  Expectancy: <strong>${exp.stats.expectancy.toFixed(2)}/trade</strong>
                </span>
                <span>·</span>
                <span>
                  MTF Filter: <strong>{exp.params.mtfConfirmation || 'NONE'}</strong>
                </span>
              </div>
            </div>

            {exp.closedTrades.length > 0 && (
              <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-44">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="bg-slate-900 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 px-2.5 text-left">Closed</th>
                      <th className="py-1.5 px-2 text-left">Coin / Side</th>
                      <th className="py-1.5 px-2 text-right">Entry → Exit</th>
                      <th className="py-1.5 px-2 text-right">Funding</th>
                      <th className="py-1.5 px-2 text-right">PnL</th>
                      <th className="py-1.5 px-2.5 text-left">Exit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {exp.closedTrades.slice(0, 12).map((ct) => (
                      <tr key={ct.id}>
                        <td className="py-1 px-2.5 text-slate-400">{fmtDate(ct.exitTime)}</td>
                        <td className="py-1 px-2 text-slate-100">
                          {ct.symbol.replace('USDT', '')} {ct.side}
                          {ct.leverage && ct.leverage > 1 ? ` ${ct.leverage}x` : ''}
                        </td>
                        <td className="py-1 px-2 text-right text-slate-300">
                          ${fmtPrice(ct.entryPrice)} → ${fmtPrice(ct.exitPrice)}
                        </td>
                        <td className="py-1 px-2 text-right text-slate-400">
                          {ct.fundingPaid ? `${ct.fundingPaid >= 0 ? '+' : ''}$${ct.fundingPaid.toFixed(2)}` : '—'}
                        </td>
                        <td
                          className={`py-1 px-2 text-right font-semibold ${
                            ct.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {ct.realizedPnl >= 0 ? '+' : ''}${ct.realizedPnl.toFixed(2)}
                        </td>
                        <td className="py-1 px-2.5 text-slate-400">
                          {ct.regimeAtEntry} · {ct.exitReason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Experiment Isolation Header */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
              <FlaskConical className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-lg font-bold text-slate-100 tracking-tight">
                  Experiment Lab
                </h1>
                <span className="text-xs font-mono font-bold text-amber-400 tracking-wide">
                  EXPERIMENT · PAPER MONEY ONLY
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1 font-mono tabular-nums">
                <span>12 Parallel $10,000 Paper Accounts (Long / Neutral vs Short)</span>
                <span aria-hidden="true">·</span>
                <span>Live Binance Spot &amp; Futures Funding</span>
                <span aria-hidden="true">·</span>
                <span>
                  Macro Regime:{' '}
                  <strong className={macroRegime?.isRiskOff ? 'text-rose-400' : 'text-emerald-400'}>
                    {macroRegime?.regime || 'LOADING'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Fear &amp; Greed: <strong className="text-slate-200">{currentFng ?? 'N/A'}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Main Fund (Isolated):{' '}
                  <strong className="text-slate-200">${fmtCurrency(mainFundBalance)}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={onStartAllExperiments}
              disabled={isStartingAll || isRunningCycle}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isStartingAll ? 'Starting...' : 'Start all experiments'}</span>
            </button>

            <button
              onClick={onRunCycleNow}
              disabled={isRunningCycle || isStartingAll}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRunningCycle ? 'animate-spin' : ''}`} />
              <span>{isRunningCycle ? 'Running cycle...' : 'Run cycle now'}</span>
            </button>

            <button
              onClick={() => onResetExperiment('ALL')}
              disabled={isRunningCycle}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset all</span>
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 1: SIDE-BY-SIDE LIVE PAPER EXPERIMENTS (LONG / NEUTRAL vs SHORT) */}
      <section className="space-y-4">
        {/* Aggregate Side-by-Side Comparison Banner */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-[#090d16] border border-emerald-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-emerald-400 font-bold uppercase">
                Long &amp; Market-Neutral Cohort ({longStats.count} Accounts)
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                6 Directional Long + Grid + Funding Carry
              </div>
            </div>
            <div className="flex items-center gap-5 text-xs">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Total Equity</div>
                <div className="font-bold text-slate-100">${fmtCurrency(longStats.totalEquity)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Avg Return</div>
                <div
                  className={`font-bold ${
                    longStats.avgReturn >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {longStats.avgReturn >= 0 ? '+' : ''}
                  {longStats.avgReturn.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Open Pos</div>
                <div className="font-bold text-slate-200">{longStats.openPositions}</div>
              </div>
            </div>
          </div>

          <div className="bg-[#090d16] border border-rose-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-rose-400 font-bold uppercase">
                Short Perpetual Cohort ({shortStats.count} Accounts)
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                USDT-M Simulated Perps · Max 2x Leverage · 8h Real Funding
              </div>
            </div>
            <div className="flex items-center gap-5 text-xs">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Total Equity</div>
                <div className="font-bold text-slate-100">${fmtCurrency(shortStats.totalEquity)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Avg Return</div>
                <div
                  className={`font-bold ${
                    shortStats.avgReturn >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {shortStats.avgReturn >= 0 ? '+' : ''}
                  {shortStats.avgReturn.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Open / Net Fund</div>
                <div className="font-bold text-slate-200">
                  {shortStats.openPositions} · {shortStats.netFunding >= 0 ? '+' : ''}$
                  {shortStats.netFunding.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Two Side-by-Side Columns: Long/Neutral vs Short */}
        {experiments.length === 0 ? (
          <div className="bg-slate-900/60 border border-slate-800 rounded-xl py-10 text-center text-xs font-mono text-slate-400">
            Initializing 12 paper experiment accounts...
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left Column: Long & Market-Neutral Accounts */}
            <div className="xl:col-span-6 space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-400">
                  Long &amp; Market-Neutral Accounts ({longNeutralExps.length})
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Ranked by Equity
                </span>
              </div>
              <div className="space-y-3">
                {longNeutralExps.map((exp, idx) => renderExperimentCard(exp, idx))}
              </div>
            </div>

            {/* Right Column: Short Perp Accounts */}
            <div className="xl:col-span-6 space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-rose-400">
                  Short Perpetual Accounts ({shortExps.length})
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Ranked by Equity · Active in RISK_OFF
                </span>
              </div>
              <div className="space-y-3">
                {shortExps.map((exp, idx) => renderExperimentCard(exp, idx))}
              </div>
            </div>
          </div>
        )}

        {/* Supervisor Experiment Feed Strip */}
        <div className="px-5 py-3 border border-slate-800 rounded-xl bg-slate-950/50 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Shield className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              <strong>Supervisor Self-Improvement Data Feed:</strong> Closed trades from all 12 EXPERIMENT accounts automatically update Supervisor CIO family benchmarks for 12h reviews without touching the main fund.
            </span>
          </div>
          <span className="font-mono text-slate-400 tabular-nums shrink-0">
            Total Fed Trades: {supervisorExperimentStats?.totalClosedExperimentTrades || 0}
          </span>
        </div>
      </section>

      {/* SECTION 2: HISTORICAL REPLAY (3-YEAR REAL BINANCE REPLAY + SPEED PLAYER) */}
      <section className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-100">
              3-Year Historical Replay &amp; Speed-Replay Player
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Full 3-year Binance 4h backtest + 1h MTF + 8h USDT-M funding (0.1% spot / 0.05% perp fees + 0.05% slippage) · Equity Curve vs BTC Buy-and-Hold
            </p>
          </div>

          <button
            onClick={onFetchReplays}
            disabled={isLoadingReplays}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingReplays ? 'animate-spin' : ''}`} />
            <span>{isLoadingReplays ? 'Building 3y Replays...' : 'Refresh Replays'}</span>
          </button>
        </div>

        {/* 12-Family Segmented Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
          {FAMILY_TAB_ORDER.map((tab) => {
            const rep = replaysByFamily[tab.family];
            const isActive = selectedFamily === tab.family;
            return (
              <button
                key={tab.family}
                onClick={() => setSelectedFamily(tab.family)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-sky-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                }`}
              >
                {tab.shortLabel}
                {rep?.qualifies ? ' (Qualified)' : ''}
              </button>
            );
          })}
        </div>

        {isLoadingReplays && !activeReplay ? (
          <div className="py-16 text-center text-sm text-slate-400 font-mono">
            Computing 3-year historical replays from Binance 4h/1h candles &amp; funding history across all 12 families...
          </div>
        ) : !activeReplay ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-slate-400">
              Historical replay data not loaded yet.
            </p>
            <button
              onClick={onFetchReplays}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
            >
              Load 3-Year Historical Replays
            </button>
          </div>
        ) : (
          <>
            {/* Replay KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 border-y border-slate-800 py-3.5 font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-slate-400">Candidate</div>
                <div className="text-xs font-semibold text-slate-100 truncate" title={activeReplay.candidateName}>
                  {activeReplay.candidateName}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Replay Equity</div>
                <div className="text-sm font-bold text-sky-400">
                  ${fmtCurrency(currentPoint?.equity ?? activeReplay.endingEquity)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">BTC Buy &amp; Hold</div>
                <div className="text-sm font-bold text-amber-400">
                  ${fmtCurrency(currentPoint?.btcBuyHoldEquity ?? activeReplay.btcBuyHoldEndingEquity)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">3y Return</div>
                <div className={`text-sm font-bold ${activeReplay.netPnlPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {activeReplay.netPnlPercent >= 0 ? '+' : ''}
                  {activeReplay.netPnlPercent}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">BTC 3y Return</div>
                <div className={`text-sm font-bold ${activeReplay.btcBuyHoldReturnPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {activeReplay.btcBuyHoldReturnPercent >= 0 ? '+' : ''}
                  {activeReplay.btcBuyHoldReturnPercent}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Trades / WR</div>
                <div className="text-sm font-bold text-slate-100">
                  {activeReplay.totalTrades}T · {activeReplay.winRate}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Profit Factor</div>
                <div className="text-sm font-bold text-slate-100">{activeReplay.profitFactor}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Max DD</div>
                <div className="text-sm font-bold text-rose-400">
                  -{activeReplay.maxDrawdownPercent}%
                </div>
              </div>
            </div>

            {/* Speed-Replay Player Controls */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <button
                  onClick={handleReplayPlayToggle}
                  className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : currentReplayIdx >= curveLen - 1 ? 'Replay' : 'Play'}</span>
                </button>
                <button
                  onClick={() => {
                    setIsPlaying(false);
                    setReplayIdxFloat(0);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono whitespace-nowrap cursor-pointer"
                >
                  To Start
                </button>
                <button
                  onClick={() => {
                    setIsPlaying(false);
                    setReplayIdxFloat(Math.max(0, curveLen - 1));
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono whitespace-nowrap cursor-pointer"
                >
                  End
                </button>

                <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-0.5 rounded-md text-[11px] font-mono">
                  <FastForward className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-0.5" />
                  {([
                    { val: 1, label: '1d/s' },
                    { val: 7, label: '1w/s' },
                    { val: 28, label: '4w/s' },
                  ] as const).map((sp) => (
                    <button
                      key={sp.val}
                      onClick={() => setReplaySpeedDaysPerSec(sp.val)}
                      className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                        replaySpeedDaysPerSec === sp.val
                          ? 'bg-sky-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 flex items-center gap-3">
                <span className="text-xs font-mono tabular-nums text-slate-300 whitespace-nowrap">
                  {fmtDate(cursorTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, curveLen - 1)}
                  value={currentReplayIdx}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setReplayIdxFloat(Number(e.target.value));
                  }}
                  className="w-full accent-sky-500 cursor-pointer"
                  aria-label="Replay timeline scrubber"
                />
                <span
                  className={`text-[11px] font-mono font-semibold whitespace-nowrap ${
                    currentPoint?.isRiskOff ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {currentPoint?.isRiskOff ? 'RISK_OFF' : 'RISK_ON'}
                </span>
              </div>
            </div>

            {/* Equity Curve vs BTC Buy-and-Hold SVG Chart */}
            {chartComputed && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-2 text-xs font-mono">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="flex items-center gap-1.5 text-sky-400">
                      <span className="w-3 h-0.5 bg-sky-400 inline-block"></span>
                      Strategy Equity
                    </span>
                    <span className="flex items-center gap-1.5 text-amber-400">
                      <span className="w-3 h-0.5 bg-amber-400 border-b border-dashed inline-block"></span>
                      BTC Buy &amp; Hold
                    </span>
                    <span className="flex items-center gap-1.5 text-rose-400/80">
                      <span className="w-2.5 h-2.5 bg-rose-500/20 border border-rose-500/40 inline-block"></span>
                      RISK_OFF Window
                    </span>
                    <span className="text-slate-400">
                      Dots = Closed Trades ({chartComputed.markers.length}/{activeReplay.totalTrades})
                    </span>
                  </div>

                  {hoverIdx !== null && activeReplay.equityCurve[hoverIdx] && (
                    <div className="text-slate-200 tabular-nums">
                      {fmtDate(activeReplay.equityCurve[hoverIdx].time)} · Strat: $
                      {fmtCurrency(activeReplay.equityCurve[hoverIdx].equity)} · BTC: $
                      {fmtCurrency(activeReplay.equityCurve[hoverIdx].btcBuyHoldEquity)}
                    </div>
                  )}
                </div>

                <svg
                  viewBox={`0 0 ${chartDims.width} ${chartDims.height}`}
                  className="w-full h-72 select-none"
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = ((e.clientX - rect.left) / rect.width) * chartDims.width;
                    const norm = Math.min(1, Math.max(0, (relX - chartDims.padL) / plotW));
                    const idx = Math.round(norm * (curveLen - 1));
                    setHoverIdx(idx);
                  }}
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {chartComputed.riskOffBands.map((b, i) => (
                    <rect
                      key={i}
                      x={b.x1}
                      y={chartDims.padT}
                      width={Math.max(1, b.x2 - b.x1)}
                      height={plotH}
                      fill="rgba(244, 63, 94, 0.08)"
                    />
                  ))}

                  {chartComputed.yTicks.map((tick, idx) => (
                    <g key={idx}>
                      <line
                        x1={chartDims.padL}
                        x2={chartDims.width - chartDims.padR}
                        y1={tick.y}
                        y2={tick.y}
                        stroke="rgba(148, 163, 184, 0.12)"
                      />
                      <text
                        x={chartDims.padL - 8}
                        y={tick.y + 4}
                        textAnchor="end"
                        fill="#94a3b8"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        ${Math.round(tick.val).toLocaleString()}
                      </text>
                    </g>
                  ))}

                  <line
                    x1={chartDims.padL}
                    x2={chartDims.width - chartDims.padR}
                    y1={chartComputed.baselineY}
                    y2={chartComputed.baselineY}
                    stroke="rgba(148, 163, 184, 0.35)"
                    strokeDasharray="4 4"
                  />

                  <path
                    d={chartComputed.btcPath}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="1.75"
                    strokeDasharray="5 3"
                    opacity="0.85"
                  />

                  <path
                    d={chartComputed.stratPath}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="2.25"
                  />

                  {chartComputed.markers.map((m) => (
                    <circle
                      key={m.id}
                      cx={m.x}
                      cy={m.y}
                      r={2.8}
                      fill={m.win ? '#10b981' : '#f43f5e'}
                      opacity="0.85"
                    >
                      <title>{`${m.symbol}: ${m.pnl >= 0 ? '+' : ''}$${m.pnl.toFixed(2)}`}</title>
                    </circle>
                  ))}

                  <text
                    x={chartDims.padL}
                    y={chartDims.height - 8}
                    fill="#94a3b8"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {fmtDate(activeReplay.startTime)}
                  </text>
                  <text
                    x={chartDims.padL + plotW / 2}
                    y={chartDims.height - 8}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {fmtDate((activeReplay.startTime + activeReplay.endTime) / 2)}
                  </text>
                  <text
                    x={chartDims.width - chartDims.padR}
                    y={chartDims.height - 8}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {fmtDate(activeReplay.endTime)}
                  </text>
                </svg>
              </div>
            )}

            {/* Month-by-Month PnL Table & Full Backtest Trade List */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-5 border border-slate-800 rounded-lg overflow-hidden bg-slate-950/40">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-200">
                    Month-by-Month PnL ({visibleMonthlyRows.length} months)
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400">
                    Strategy vs BTC
                  </span>
                </div>
                <div className="overflow-y-auto max-h-96">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-400">
                      <tr>
                        <th className="py-2 px-3 text-left">Month</th>
                        <th className="py-2 px-2 text-right">Trades</th>
                        <th className="py-2 px-2 text-right">WR</th>
                        <th className="py-2 px-2 text-right">Net PnL</th>
                        <th className="py-2 px-3 text-right">Ret / BTC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {visibleMonthlyRows.map((row) => (
                        <tr key={row.month} className="hover:bg-slate-800/30">
                          <td className="py-1.5 px-3 text-slate-200">{row.month}</td>
                          <td className="py-1.5 px-2 text-right text-slate-300">{row.tradesCount}</td>
                          <td className="py-1.5 px-2 text-right text-slate-400">{row.winRate}%</td>
                          <td
                            className={`py-1.5 px-2 text-right font-semibold ${
                              row.netPnl > 0
                                ? 'text-emerald-400'
                                : row.netPnl < 0
                                ? 'text-rose-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {row.netPnl >= 0 ? '+' : ''}${row.netPnl.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-3 text-right">
                            <span
                              className={
                                row.returnPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {row.returnPercent >= 0 ? '+' : ''}
                              {row.returnPercent}%
                            </span>
                            <span className="text-slate-600 mx-1">/</span>
                            <span
                              className={
                                row.btcReturnPercent >= 0 ? 'text-amber-300' : 'text-slate-400'
                              }
                            >
                              {row.btcReturnPercent >= 0 ? '+' : ''}
                              {row.btcReturnPercent}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Full Backtest Trade List */}
              <div className="xl:col-span-7 border border-slate-800 rounded-lg overflow-hidden bg-slate-950/40">
                <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-200">
                    Backtest Trades ({visibleTrades.length} shown of {activeReplay.totalTrades})
                  </h3>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={tradeSearch}
                        onChange={(e) => setTradeSearch(e.target.value)}
                        placeholder="Coin or reason..."
                        className="pl-7 pr-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-200 w-36 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div className="flex items-center bg-slate-900 border border-slate-800 rounded p-0.5 text-[11px] font-mono">
                      {(['ALL', 'WINS', 'LOSSES'] as const).map((m) => (
                        <button
                          key={m}
                          onClick={() => setTradeFilterMode(m)}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            tradeFilterMode === m
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>

                    <button
                      onClick={() => setShowFullBeforeReplayEnd((v) => !v)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-300 cursor-pointer"
                    >
                      {showFullBeforeReplayEnd ? 'Sync to Cursor' : 'Show All 3y'}
                    </button>
                  </div>
                </div>

                <div className="overflow-auto max-h-96">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-400">
                      <tr>
                        <th className="py-2 px-3 text-left">Entry → Exit</th>
                        <th className="py-2 px-2 text-left">Coin / Side</th>
                        <th className="py-2 px-2 text-right">Entry</th>
                        <th className="py-2 px-2 text-right">Exit</th>
                        <th className="py-2 px-2 text-right">Funding</th>
                        <th className="py-2 px-2 text-right">PnL ($)</th>
                        <th className="py-2 px-3 text-left">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {visibleTrades.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-500">
                            No trades match the current replay cursor / filter.
                          </td>
                        </tr>
                      ) : (
                        visibleTrades.map((tr) => (
                          <tr key={tr.id} className="hover:bg-slate-800/30">
                            <td className="py-1.5 px-3 text-slate-300 whitespace-nowrap">
                              {fmtDate(tr.entryTime)} → {fmtDate(tr.exitTime)}
                            </td>
                            <td className="py-1.5 px-2 text-slate-100 font-semibold whitespace-nowrap">
                              {tr.symbol.replace('USDT', '')}{' '}
                              <span
                                className={
                                  tr.side === 'SHORT'
                                    ? 'text-rose-400'
                                    : tr.side === 'CARRY' || tr.side === 'GRID'
                                    ? 'text-sky-400'
                                    : 'text-emerald-400'
                                }
                              >
                                {tr.side}
                              </span>
                              {tr.leverage && tr.leverage > 1 ? ` ${tr.leverage}x` : ''}
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-300">
                              ${fmtPrice(tr.entryPrice)}
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-300">
                              ${fmtPrice(tr.exitPrice)}
                            </td>
                            <td
                              className={`py-1.5 px-2 text-right ${
                                (tr.fundingPaid || 0) > 0
                                  ? 'text-emerald-400'
                                  : (tr.fundingPaid || 0) < 0
                                  ? 'text-rose-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {tr.fundingPaid
                                ? `${tr.fundingPaid >= 0 ? '+' : ''}$${tr.fundingPaid.toFixed(2)}`
                                : '—'}
                            </td>
                            <td
                              className={`py-1.5 px-2 text-right font-semibold whitespace-nowrap ${
                                tr.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)} ({tr.pnlPercent}%)
                            </td>
                            <td className="py-1.5 px-3 text-slate-400 whitespace-nowrap">
                              {tr.reason}
                              {tr.isRiskOffEntry ? ' · RISK_OFF' : ''}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
