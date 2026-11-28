import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  GitMerge,
  Layers,
  PieChart,
  RotateCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { OptimizerCandidate, OptimizerRunResult } from '../types/trading';

interface Props {
  optimizerResult?: OptimizerRunResult | null;
  isRunningOptimizer?: boolean;
  onRunOptimizer?: () => void;
}

export const StrategyOptimizerSection: React.FC<Props> = ({
  optimizerResult,
  isRunningOptimizer = false,
  onRunOptimizer,
}) => {
  const [expandedCandidateId, setExpandedCandidateId] = useState<string | null>(null);
  const [showJsonSpecs, setShowJsonSpecs] = useState(false);

  const toggleExpand = (id: string) => {
    setExpandedCandidateId((prev) => (prev === id ? null : id));
  };

  const isQualified = optimizerResult?.status === 'QUALIFIED_CANDIDATE_FOUND';
  const portfolio = optimizerResult?.portfolioResult;
  const familySummaries = optimizerResult?.familySummaries || [];
  const aiValidated = optimizerResult?.aiProposalsValidated || [];
  const aiRejected = optimizerResult?.aiProposalsRejected || [];

  const renderCandidateDrawer = (c: OptimizerCandidate) => (
    <tr className="bg-slate-950/70">
      <td colSpan={7} className="p-4 space-y-4 border-b border-slate-800/80">
        {!c.qualifies && c.disqualificationReasons.length > 0 && (
          <div className="p-2.5 rounded bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300 space-y-1">
            <span className="font-bold block text-rose-200">Hurdle Failure Reasons:</span>
            <ul className="list-disc list-inside space-y-0.5 text-rose-400/90">
              {c.disqualificationReasons.map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {c.gridClosureStats && (
          <div className="p-2.5 rounded bg-slate-900 border border-amber-500/30 text-[11px] space-y-1.5">
            <span className="font-bold block text-amber-300 uppercase text-[10px]">
              1h Conservative Intrabar Grid Verification ({c.gridClosureStats.intrabarResolution})
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
              <div>
                <span className="text-slate-500 block">OOS Grid Closures</span>
                <span className="font-bold text-slate-200">
                  {c.gridClosureStats.oosClosures} ({c.gridClosureStats.oosLosingClosures} losing)
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">OOS Breakout Stops</span>
                <span className="font-bold text-rose-400">
                  {c.gridClosureStats.oosBreakoutClosures} (Net ${c.gridClosureStats.oosBreakoutNetPnl})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">OOS Closure Losses</span>
                <span className="font-bold text-rose-400">-${c.gridClosureStats.oosTotalClosureLoss}</span>
              </div>
              <div>
                <span className="text-slate-500 block">All Folds (IS+OOS)</span>
                <span className="font-bold text-slate-300">
                  {c.gridClosureStats.totalClosures} closures / {c.gridClosureStats.breakoutClosures} breakouts (-${c.gridClosureStats.totalClosureLoss})
                </span>
              </div>
            </div>
          </div>
        )}

        {c.folds && c.folds.length > 0 && (
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
              6 Rolling Walk-Forward Folds Breakdown (12m Train / 3m Test / 3m Step):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
              {c.folds.map((f) => (
                <div
                  key={f.foldIndex}
                  className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                    f.isProfitable
                      ? 'bg-slate-900 border-emerald-500/40'
                      : 'bg-slate-900 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-200">Fold #{f.foldIndex}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        f.isProfitable
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-rose-500/20 text-rose-400'
                      }`}
                    >
                      {f.isProfitable ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Test: <strong className="text-slate-200">{f.testMetrics.totalTrades} Trades</strong> ({f.testMetrics.winRate}% WR)
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Test PF: <strong className={f.testMetrics.profitFactor > 1.2 ? 'text-emerald-400' : 'text-slate-300'}>{f.testMetrics.profitFactor}</strong>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Test Exp: <strong className={f.testMetrics.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}>${f.testMetrics.expectancy}</strong>
                  </div>
                  <div className="text-[9px] text-slate-500 pt-1 border-t border-slate-800">
                    Train: {f.trainMetrics.totalTrades}T (PF {f.trainMetrics.profitFactor})
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {c.regimeBreakdown && (
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
              Out-of-Sample Regime Breakdown:
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
                <span className="text-[10px] text-emerald-400 font-bold block uppercase">
                  RISK_ON Entries (BTC Daily &ge; EMA200 &amp; 4h EMA50 &ge; EMA200)
                </span>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  <div>
                    <span className="text-[9px] text-slate-500 block">Trades</span>
                    <span className="font-bold text-slate-200">{c.regimeBreakdown.riskOn.totalTrades}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">PF</span>
                    <span className="font-bold text-emerald-400">{c.regimeBreakdown.riskOn.profitFactor}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">Net PnL</span>
                    <span className={`font-bold ${c.regimeBreakdown.riskOn.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      ${c.regimeBreakdown.riskOn.netPnl}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
                <span className="text-[10px] text-amber-400 font-bold block uppercase">
                  RISK_OFF Regime Handling
                </span>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  <div>
                    <span className="text-[9px] text-slate-500 block">Entries</span>
                    <span className="font-bold text-slate-200">
                      {c.regimeBreakdown.riskOff.totalTrades} {c.regimeBreakdown.riskOff.totalTrades === 0 ? '(Blocked)' : '(Small Steps)'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">PF</span>
                    <span className="font-bold text-indigo-400">{c.regimeBreakdown.riskOff.profitFactor}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">Net PnL</span>
                    <span className={`font-bold ${c.regimeBreakdown.riskOff.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      ${c.regimeBreakdown.riskOff.netPnl}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {c.coinBreakdown && (
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
              Out-of-Sample Performance by Coin:
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
              {Object.entries(c.coinBreakdown).map(([sym, stats]) => (
                <div key={sym} className="p-2 rounded bg-slate-900/80 border border-slate-800 text-[10px]">
                  <span className="font-bold text-slate-200 block">{sym.replace('USDT', '')}</span>
                  <span className="text-slate-400 block">{stats.trades} trades</span>
                  <span className={`font-bold ${stats.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {stats.pnl >= 0 ? '+' : ''}${stats.pnl}
                  </span>
                  <span className="text-slate-500 block">PF: {stats.pf}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </td>
    </tr>
  );

  return (
    <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              12-FAMILY STRATEGY DISCOVERY (6-FOLD WALK-FORWARD)
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
              Schedule: Startup • Weekly • On-Demand
            </span>
          </div>
          <h3 className="text-base font-bold text-slate-100 font-mono flex items-center gap-2 mt-1.5">
            <Cpu className="w-4 h-4 text-sky-400" />
            <span>12-Family Strategy Discovery, Perps/Grid/Carry &amp; 1h/4h/1d MTF Walk-Forward</span>
          </h3>
          <p className="text-xs text-slate-400 mt-1 max-w-4xl leading-relaxed">
            Tests 12 quantitative families (Longs, &le;2x Perp Shorts, Grid Trading, Funding Carry &amp; Gemini Pro AI-proposed structured JSON families) across 3 years of Binance 4h &amp; 1h MTF candles, real 8h USDT-M funding rates, and Fear &amp; Greed data. Qualification gate: &ge;4/6 profitable folds, PF &gt; 1.2, Expectancy &gt; $0, Max DD &lt; 15%, &ge;30 IS &amp; OOS trades.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={onRunOptimizer}
            disabled={isRunningOptimizer}
            className={`px-4 py-2.5 rounded-lg text-xs font-mono font-bold flex items-center gap-2 transition-all shadow-lg whitespace-nowrap shrink-0 cursor-pointer ${
              isRunningOptimizer
                ? 'bg-neutral-800 text-neutral-500 cursor-not-allowed'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20'
            }`}
          >
            <RotateCw className={`w-3.5 h-3.5 ${isRunningOptimizer ? 'animate-spin' : ''}`} />
            <span>{isRunningOptimizer ? 'Running 12-Family Discovery...' : 'Run Strategy Discovery Now'}</span>
          </button>
        </div>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono">
        <div className="p-3 bg-slate-900/60 rounded-lg border border-slate-800">
          <span className="text-[10px] text-slate-500 uppercase block">Historical Depth</span>
          <span className="font-bold text-slate-200">
            {optimizerResult ? `${optimizerResult.totalHistoryDays} Days (${optimizerResult.totalHistoryBars} 4h bars)` : '3 Years (~6,570 4h / ~26k 1h MTF)'}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {optimizerResult?.fearGreedRecordsCount ? `${optimizerResult.fearGreedRecordsCount} F&G days + 8h Perp Funding` : 'Binance Spot + Perp Funding + F&G'}
          </span>
        </div>

        <div className="p-3 bg-slate-900/60 rounded-lg border border-slate-800">
          <span className="text-[10px] text-slate-500 uppercase block">Walk-Forward Structure</span>
          <span className="font-bold text-slate-200">6 Rolling Folds</span>
          <span className="text-[10px] text-slate-500 block mt-0.5">Train 12m • Test 3m • Step 3m</span>
        </div>

        <div className="p-3 bg-slate-900/60 rounded-lg border border-slate-800">
          <span className="text-[10px] text-slate-500 uppercase block">Institutional Hurdles</span>
          <span className="font-bold text-amber-400">&ge; 4/6 Folds Profitable</span>
          <span className="text-[10px] text-slate-500 block mt-0.5">&ge;30 IS/OOS Trades • PF &gt; 1.2 • DD &lt; 15%</span>
        </div>

        <div className="p-3 bg-slate-900/60 rounded-lg border border-slate-800">
          <span className="text-[10px] text-slate-500 uppercase block">Discovery Verdict</span>
          {optimizerResult ? (
            <span className={`font-bold inline-block mt-0.5 text-xs ${isQualified ? 'text-emerald-400' : 'text-amber-400'}`}>
              {isQualified ? '✓ QUALIFIED STRATEGY FOUND' : 'NO PASSING STRATEGY (100% USDT)'}
            </span>
          ) : (
            <span className="font-bold text-slate-400">Ready to run</span>
          )}
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {optimizerResult ? `${optimizerResult.totalCandidatesEvaluated} strategies across ${familySummaries.length} families` : 'Awaiting run'}
          </span>
        </div>
      </div>

      {/* 1. PER-FAMILY DISCOVERY TABLE */}
      {familySummaries.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-mono font-bold uppercase text-slate-200 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              <span>Strategy Family Comparison (Best Candidate per Family)</span>
            </h4>
            <span className="text-[10px] font-mono text-slate-500">
              Click any family row to inspect 6-fold, coin, and regime breakdowns
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="bg-slate-900/80 border-b border-slate-800 text-slate-400 text-left">
                  <th className="py-2.5 px-3 font-semibold">Strategy Family</th>
                  <th className="py-2.5 px-3 font-semibold">Best Candidate</th>
                  <th className="py-2.5 px-3 font-semibold text-purple-400">Folds Won</th>
                  <th className="py-2.5 px-3 font-semibold text-sky-400">In-Sample (Trades &amp; Edge)</th>
                  <th className="py-2.5 px-3 font-semibold text-indigo-400">Out-of-Sample (Trades &amp; Edge)</th>
                  <th className="py-2.5 px-3 font-semibold text-amber-400">OOS Max DD</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Gate Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {familySummaries.map((fs) => {
                  const c = fs.bestCandidate;
                  if (!c) {
                    return (
                      <tr key={fs.family} className="bg-slate-950/30 text-slate-500">
                        <td className="py-3 px-3 font-bold text-slate-300">{fs.familyLabel}</td>
                        <td className="py-3 px-3" colSpan={5}>
                          No valid candidates tested in this run ({fs.candidatesTested} tested)
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-400">N/A</span>
                        </td>
                      </tr>
                    );
                  }

                  const rowKey = `fam_${fs.family}_${c.id}`;
                  const isExpanded = expandedCandidateId === rowKey;
                  const isInsufficientData = c.disqualificationReasons.some((r) => r.includes('INSUFFICIENT DATA'));
                  const foldsPassed = c.profitableFoldsCount ?? 0;

                  return (
                    <React.Fragment key={fs.family}>
                      <tr
                        onClick={() => toggleExpand(rowKey)}
                        className="hover:bg-slate-800/30 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-3">
                          <span className="font-bold text-slate-100 block">{fs.familyLabel}</span>
                          <span className="text-[10px] text-slate-500">
                            {fs.candidatesTested} tested • {fs.qualifiedCount} qualified
                          </span>
                        </td>

                        <td className="py-3 px-3 max-w-[230px]">
                          <span className="font-bold text-sky-300 block truncate" title={c.name}>
                            {c.name}
                          </span>
                          <span className="text-[10px] text-slate-400 block truncate" title={c.parameterSummary}>
                            MTF: {c.params.mtfConfirmation || 'NONE'} · {c.params.leverage && c.params.leverage > 1 ? `${c.params.leverage}x Perp` : '1x'} · {c.parameterSummary}
                          </span>
                        </td>

                        <td className="py-3 px-3">
                          <span
                            className={`font-bold ${
                              foldsPassed >= 4 ? 'text-emerald-400' : foldsPassed >= 2 ? 'text-amber-400' : 'text-rose-400'
                            }`}
                          >
                            {foldsPassed}/6 Folds
                          </span>
                          <div className="flex gap-1 mt-1">
                            {c.folds?.map((f) => (
                              <span
                                key={f.foldIndex}
                                title={`Fold ${f.foldIndex}: ${f.testMetrics.totalTrades}T, PF ${f.testMetrics.profitFactor}, Exp $${f.testMetrics.expectancy}`}
                                className={`w-2 h-2 rounded-full ${
                                  f.isProfitable ? 'bg-emerald-400' : 'bg-rose-500/40'
                                }`}
                              />
                            ))}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-sky-400">{c.inSample.totalTrades} Trades</span>
                            <span className="text-slate-400">({c.inSample.winRate}% WR)</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            PF: <strong className={c.inSample.profitFactor > 1.2 ? 'text-emerald-400' : 'text-slate-300'}>{c.inSample.profitFactor}</strong> • Exp: <strong className={c.inSample.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}>${c.inSample.expectancy}</strong>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-indigo-400">{c.outOfSample.totalTrades} Trades</span>
                            <span className="text-slate-400">({c.outOfSample.winRate}% WR)</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            PF: <strong className={c.outOfSample.profitFactor > 1.2 ? 'text-emerald-400' : 'text-slate-300'}>{c.outOfSample.profitFactor}</strong> • Exp: <strong className={c.outOfSample.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}>${c.outOfSample.expectancy}</strong>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <span className={`font-bold block ${c.outOfSample.maxDrawdownPercent < 15 ? 'text-amber-400' : 'text-rose-400'}`}>
                            -{c.outOfSample.maxDrawdownPercent}%
                          </span>
                          <span className="text-[10px] text-slate-500">Hurdle &lt; 15%</span>
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {c.qualifies ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                {c.verificationStatus === 'VERIFIED_1H' ? 'VERIFIED 1H ✓' : 'QUALIFIED'}
                              </span>
                            ) : c.verificationStatus === 'PENDING_VERIFICATION' ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                PENDING VERIFICATION
                              </span>
                            ) : c.verificationStatus === 'EXPERIMENT_ONLY' ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/40">
                                EXPERIMENT ONLY
                              </span>
                            ) : isInsufficientData ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                INSUFFICIENT DATA
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                DISQUALIFIED
                              </span>
                            )}
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />}
                          </div>
                          {!c.qualifies && c.disqualificationReasons.length > 0 && (
                            <span className="text-[9px] text-rose-400/90 block mt-0.5 max-w-[200px] truncate ml-auto">
                              {c.disqualificationReasons[0]}
                            </span>
                          )}
                        </td>
                      </tr>
                      {isExpanded && renderCandidateDrawer(c)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. MULTI-STRATEGY LOW-CORRELATION PORTFOLIO WALK-FORWARD */}
      {portfolio && (
        <div
          className={`p-4 rounded-xl border space-y-3 ${
            portfolio.qualifies
              ? 'bg-emerald-950/20 border-emerald-500/40'
              : 'bg-slate-900/50 border-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <PieChart className={`w-4 h-4 ${portfolio.qualifies ? 'text-emerald-400' : 'text-amber-400'}`} />
              <h4 className="text-xs font-mono font-bold uppercase text-slate-100">
                Multi-Strategy Low-Correlation Portfolio (Up to 3 Qualifying Strategies)
              </h4>
            </div>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                portfolio.qualifies
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-400 border-amber-500/30'
              }`}
            >
              {portfolio.status.replace(/_/g, ' ')}
            </span>
          </div>

          <p className="text-xs font-mono text-slate-300">{portfolio.reason}</p>

          {portfolio.strategies.length >= 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              {/* Capital Splits & Metrics */}
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                  <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
                    <span className="text-[10px] text-slate-500 block">Portfolio IS</span>
                    <span className="font-bold text-sky-400 block">{portfolio.inSample.totalTrades} Trades</span>
                    <span className="text-[10px] text-slate-400">
                      PF {portfolio.inSample.profitFactor} • Exp ${portfolio.inSample.expectancy}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
                    <span className="text-[10px] text-slate-500 block">Portfolio OOS</span>
                    <span className="font-bold text-indigo-400 block">{portfolio.outOfSample.totalTrades} Trades</span>
                    <span className="text-[10px] text-slate-400">
                      PF {portfolio.outOfSample.profitFactor} • Exp ${portfolio.outOfSample.expectancy}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
                    <span className="text-[10px] text-slate-500 block">Walk-Forward</span>
                    <span className={`font-bold block ${portfolio.profitableFoldsCount >= 4 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {portfolio.profitableFoldsCount}/6 Folds
                    </span>
                    <span className="text-[10px] text-amber-400">Max DD -{portfolio.outOfSample.maxDrawdownPercent}%</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[10px] font-mono font-bold uppercase text-slate-400">Capital Allocation Split:</span>
                  {portfolio.strategies.map((s) => (
                    <div
                      key={s.candidateId}
                      className="flex items-center justify-between p-2 rounded bg-slate-950/60 border border-slate-800 text-xs font-mono"
                    >
                      <div>
                        <span className="font-bold text-slate-200">{s.name}</span>
                        <span className="text-[10px] text-slate-500 ml-2">({s.familyLabel})</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[10px] text-slate-400">
                          {s.outOfSampleTrades}T • PF {s.outOfSamplePF} • {s.profitableFoldsCount}/6 folds
                        </span>
                        <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold">
                          {s.weightPercent}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Pairwise Return Correlation Matrix */}
              {portfolio.correlationMatrix.labels.length >= 2 && (
                <div className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2">
                  <span className="text-[10px] font-mono font-bold uppercase text-slate-400 block">
                    Pairwise OOS Return Correlation Matrix (Hurdle |r| &lt; 0.55)
                  </span>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[10px] font-mono">
                      <thead>
                        <tr>
                          <th className="p-1 text-left text-slate-500">Strategy</th>
                          {portfolio.correlationMatrix.labels.map((lbl, idx) => (
                            <th key={idx} className="p-1 text-right text-slate-400 max-w-[90px] truncate" title={lbl}>
                              S{idx + 1}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {portfolio.correlationMatrix.labels.map((lbl, rIdx) => (
                          <tr key={rIdx} className="border-t border-slate-800/60">
                            <td className="p-1.5 text-slate-300 font-bold max-w-[160px] truncate" title={lbl}>
                              S{rIdx + 1}: {lbl}
                            </td>
                            {portfolio.correlationMatrix.matrix[rIdx].map((val, cIdx) => (
                              <td
                                key={cIdx}
                                className={`p-1.5 text-right font-bold ${
                                  rIdx === cIdx
                                    ? 'text-slate-500'
                                    : Math.abs(val) < 0.35
                                    ? 'text-emerald-400'
                                    : Math.abs(val) < 0.55
                                    ? 'text-sky-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {val.toFixed(2)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. SUPERVISOR AI-PROPOSED STRATEGY FAMILIES (STRUCTURED JSON DSL) */}
      {(aiValidated.length > 0 || aiRejected.length > 0) && (
        <div className="p-4 rounded-xl bg-slate-900/40 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-purple-400" />
              <h4 className="text-xs font-mono font-bold uppercase text-slate-200">
                Supervisor AI-Proposed Strategy Families (Structured JSON Rule Engine)
              </h4>
            </div>
            <button
              onClick={() => setShowJsonSpecs((p) => !p)}
              className="text-[10px] font-mono text-sky-400 hover:text-sky-300 underline"
            >
              {showJsonSpecs ? 'Hide Raw JSON Rules' : 'Inspect Structured JSON Rules'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            {aiValidated.map((spec, idx) => (
              <div key={idx} className="p-3 rounded-lg bg-slate-950/70 border border-indigo-500/30 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-indigo-300">{spec.familyName}</span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold">
                    VALIDATED &amp; TESTED
                  </span>
                </div>
                <p className="text-[11px] text-slate-300">{spec.description}</p>
                <div className="text-[10px] text-slate-500">
                  Universe: {spec.universe} • Regime Filter: {spec.respectRegimeFilter ? 'STRICT' : 'OFF'} • Stop: {spec.stopLoss.value} {spec.stopLoss.type} • TimeStop: {spec.timeStopDays}d
                </div>
                {showJsonSpecs && (
                  <pre className="mt-2 p-2 rounded bg-black/50 text-[10px] text-slate-400 overflow-x-auto">
                    {JSON.stringify(spec, null, 2)}
                  </pre>
                )}
              </div>
            ))}

            {aiRejected.map((rej, idx) => (
              <div key={idx} className="p-3 rounded-lg bg-slate-950/70 border border-rose-500/30 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-rose-300">{rej.familyName}</span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold">
                    REJECTED JSON
                  </span>
                </div>
                <p className="text-[10px] text-rose-400">{rej.rejectionReasons.join(' | ')}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. SUPERVISOR PLAIN-LANGUAGE CIO EXPLANATION */}
      {optimizerResult?.supervisorAnalysis && (
        <div className="p-4 rounded-xl bg-gradient-to-r from-indigo-950/30 via-slate-900/60 to-slate-900/80 border border-indigo-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-indigo-400" />
              <h4 className="text-xs font-mono font-bold uppercase text-indigo-300">
                Supervisor CIO Multi-Family Discovery Assessment
              </h4>
            </div>
            <span className="text-[10px] font-mono text-slate-500">Gemini Pro CIO Analysis</span>
          </div>
          <div className="text-xs font-mono text-slate-300 leading-relaxed whitespace-pre-line bg-slate-950/60 p-3.5 rounded-lg border border-slate-800/80">
            {optimizerResult.supervisorAnalysis}
          </div>
        </div>
      )}

      {/* 5. TOP CANDIDATES LEADERBOARD ACROSS ALL FAMILIES */}
      {optimizerResult?.topCandidates && optimizerResult.topCandidates.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-mono font-bold uppercase text-slate-300 flex items-center gap-2">
              <Scale className="w-3.5 h-3.5 text-sky-400" />
              <span>Top Ranked Candidates Across All Families</span>
            </h4>
            <span className="text-[10px] font-mono text-slate-500">
              Ranked by Gate Pass &rarr; Folds Won &rarr; OOS PF &amp; Expectancy
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="bg-slate-900/80 border-b border-slate-800 text-slate-400 text-left">
                  <th className="py-2.5 px-3 font-semibold">Rank &amp; Model</th>
                  <th className="py-2.5 px-3 font-semibold">Family &amp; Parameters</th>
                  <th className="py-2.5 px-3 font-semibold text-sky-400">In-Sample Metrics</th>
                  <th className="py-2.5 px-3 font-semibold text-indigo-400">Out-of-Sample Metrics</th>
                  <th className="py-2.5 px-3 font-semibold text-purple-400">6-Fold Consistency</th>
                  <th className="py-2.5 px-3 font-semibold text-amber-400">OOS Max DD</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Gate Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {optimizerResult.topCandidates.map((c) => {
                  const rowKey = `top_${c.id}`;
                  const isExpanded = expandedCandidateId === rowKey;
                  const isInsufficientData = c.disqualificationReasons.some((r) =>
                    r.includes('INSUFFICIENT DATA')
                  );
                  const foldsPassed = c.profitableFoldsCount ?? 0;

                  return (
                    <React.Fragment key={c.id}>
                      <tr
                        onClick={() => toggleExpand(rowKey)}
                        className="hover:bg-slate-800/30 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center font-bold text-[10px] text-slate-300">
                              #{c.rank}
                            </span>
                            <div>
                              <span className="font-bold text-slate-200 block text-xs">{c.name}</span>
                              <span className="text-[10px] text-slate-500">Simplicity: {c.simplicityScore}/100</span>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-[11px] text-slate-300 max-w-[230px]">
                          <span className="text-[10px] font-bold text-sky-400 block">
                            {c.familyLabel} · MTF {c.params.mtfConfirmation || 'NONE'}
                            {c.params.leverage && c.params.leverage > 1 ? ` · ${c.params.leverage}x` : ''}
                          </span>
                          <span className="text-[10px] text-slate-500 block truncate" title={c.parameterSummary}>
                            {c.parameterSummary}
                          </span>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-sky-400">{c.inSample.totalTrades} Trades</span>
                            <span className="text-slate-400">({c.inSample.winRate}% WR)</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            PF: <strong className={c.inSample.profitFactor > 1.2 ? 'text-emerald-400' : 'text-slate-300'}>{c.inSample.profitFactor}</strong> • Exp: <strong className={c.inSample.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}>${c.inSample.expectancy}</strong>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-indigo-400">{c.outOfSample.totalTrades} Trades</span>
                            <span className="text-slate-400">({c.outOfSample.winRate}% WR)</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            PF: <strong className={c.outOfSample.profitFactor > 1.2 ? 'text-emerald-400' : 'text-slate-300'}>{c.outOfSample.profitFactor}</strong> • Exp: <strong className={c.outOfSample.expectancy > 0 ? 'text-cyan-400' : 'text-rose-400'}>${c.outOfSample.expectancy}</strong>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-bold ${
                                foldsPassed >= 4 ? 'text-emerald-400' : foldsPassed >= 2 ? 'text-amber-400' : 'text-rose-400'
                              }`}
                            >
                              {foldsPassed}/6 Folds
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {foldsPassed >= 4 ? '✓ Consistent' : 'Failed hurdle'}
                            </span>
                          </div>
                          <div className="flex gap-1 mt-1">
                            {c.folds?.map((f) => (
                              <span
                                key={f.foldIndex}
                                title={`Fold ${f.foldIndex}: PF ${f.testMetrics.profitFactor}, Exp $${f.testMetrics.expectancy}`}
                                className={`w-2.5 h-2.5 rounded-full ${
                                  f.isProfitable ? 'bg-emerald-400 ring-1 ring-emerald-500/40' : 'bg-rose-500/40'
                                }`}
                              />
                            ))}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <span className="font-bold text-amber-400 block">-{c.outOfSample.maxDrawdownPercent}%</span>
                          <span className="text-[10px] text-slate-500">Hurdle &lt; 15%</span>
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {c.qualifies ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                {c.verificationStatus === 'VERIFIED_1H' ? 'VERIFIED 1H ✓' : 'QUALIFIED'}
                              </span>
                            ) : c.verificationStatus === 'PENDING_VERIFICATION' ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                PENDING VERIFICATION
                              </span>
                            ) : c.verificationStatus === 'EXPERIMENT_ONLY' ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/40">
                                EXPERIMENT ONLY
                              </span>
                            ) : isInsufficientData ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                INSUFFICIENT DATA
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                DISQUALIFIED
                              </span>
                            )}
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && renderCandidateDrawer(c)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="p-8 text-center bg-slate-900/40 rounded-xl border border-slate-800 text-slate-400 text-xs font-mono space-y-3">
          <Layers className="w-8 h-8 text-slate-600 mx-auto" />
          <p>
            No 12-family strategy discovery result generated yet. Click &quot;Run Strategy Discovery Now&quot; to test all 11 built-in Long/Short/Grid/Carry families + Gemini Pro AI-proposed JSON families across 6 rolling folds with 1h/4h/1d MTF &amp; 8h funding.
          </p>
          <button
            onClick={onRunOptimizer}
            disabled={isRunningOptimizer}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold transition-all shadow-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunningOptimizer ? 'Running 12-Family Discovery...' : 'Run 12-Family Discovery Now'}
          </button>
        </div>
      )}
    </div>
  );
};
