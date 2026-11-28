import React, { useState } from 'react';
import {
  ShieldAlert,
  Award,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  FileText,
  GitBranch,
  RotateCcw,
  Sparkles,
  Scale,
  Brain,
  History,
  TrendingUp,
  Percent,
} from 'lucide-react';
import {
  SupervisorAuditResult,
  PerformanceReport,
  ChallengerStrategy,
  StrategyVersion,
  TradeRecord,
  StrategyMemoryRule,
  OptimizerRunResult,
  SupervisorExperimentStats,
} from '../types/trading';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { evaluateChallengerPromotion, computeTradesPerformance } from '../utils/portfolioMath';
import { StrategyOptimizerSection } from './StrategyOptimizerSection';

interface SupervisorViewProps {
  supervisorAudits: SupervisorAuditResult[];
  latestReport: PerformanceReport | null;
  challengerStrategy: ChallengerStrategy | null;
  championStrategy: StrategyVersion;
  allVersions: StrategyVersion[];
  tradeJournal: TradeRecord[];
  strategyMemory: StrategyMemoryRule[];
  isRunningReview: boolean;
  onRunPeriodicReview: () => void;
  onPromoteChallenger: () => void;
  onRollbackVersion: (versionId: string) => void;
  optimizerResult?: OptimizerRunResult | null;
  isRunningOptimizer?: boolean;
  onRunOptimizer?: () => void;
  supervisorExperimentStats?: SupervisorExperimentStats | null;
  language: Language;
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({
  supervisorAudits,
  latestReport,
  challengerStrategy,
  championStrategy,
  allVersions,
  tradeJournal,
  strategyMemory,
  isRunningReview,
  onRunPeriodicReview,
  onPromoteChallenger,
  onRollbackVersion,
  optimizerResult,
  isRunningOptimizer,
  onRunOptimizer,
  supervisorExperimentStats,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const [activeTab, setActiveTab] = useState<'audits' | 'grades' | 'report' | 'evolution' | 'promptDiff'>('audits');

  // Filter closed trades that have supervisor feedback
  const gradedTrades = tradeJournal.filter((t) => t.reflection?.grade || t.supervisorGrade);

  // Dynamic Champion live performance from real trade journal
  const championLiveStats = championStrategy.performance || computeTradesPerformance(tradeJournal);

  // Like-for-like comparison: Champion closed trades during the same period since challenger was created
  const championSamePeriodTrades = challengerStrategy
    ? tradeJournal.filter((t) => (t.exitTime || 0) >= (challengerStrategy.createdAt || 0))
    : [];

  const championSamePeriodStats = challengerStrategy && championSamePeriodTrades.length > 0
    ? computeTradesPerformance(championSamePeriodTrades)
    : (championStrategy.performance || computeTradesPerformance(tradeJournal));

  // Grade badge color helper
  const getGradeColor = (grade?: string) => {
    switch (grade) {
      case 'A+':
      case 'A':
        return 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';
      case 'B':
        return 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30';
      case 'C':
        return 'bg-amber-500/20 text-amber-400 border-amber-500/30';
      case 'D':
      case 'F':
      default:
        return 'bg-red-500/20 text-red-400 border-red-500/30';
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive CIO Banner */}
      <div className="bg-gradient-to-r from-neutral-900 via-indigo-950/40 to-neutral-900 border border-neutral-800 rounded-xl p-6 backdrop-blur-sm relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start space-x-4">
            <div className="w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6 text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center space-x-3">
                <h2 className="text-lg font-bold text-neutral-100">
                  Supervisor CIO & Risk Oversight
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-semibold">
                  AUTONOMOUS AUDITOR
                </span>
              </div>
              <p className="text-xs text-neutral-400 mt-1 max-w-3xl leading-relaxed">
                Supervising the AI Portfolio Manager. Evaluates pre-trade orders against risk rules, assigns post-trade grades (A–F), detects emotional biases, and guides empirical strategy evolution.
              </p>
            </div>
          </div>

          <button
            onClick={onRunPeriodicReview}
            disabled={isRunningReview}
            className={`px-4 py-2.5 rounded-lg text-xs font-mono font-bold flex items-center space-x-2 transition-all shrink-0 ${
              isRunningReview
                ? 'bg-neutral-800 text-neutral-500 cursor-not-allowed'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/20'
            }`}
          >
            <Sparkles className={`w-4 h-4 ${isRunningReview ? 'animate-spin' : ''}`} />
            <span>{isRunningReview ? 'Analyzing Audit...' : t.runReviewNow}</span>
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex space-x-2 mt-6 pt-4 border-t border-neutral-800/80 text-xs font-mono">
          <button
            onClick={() => setActiveTab('audits')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center space-x-1.5 ${
              activeTab === 'audits'
                ? 'bg-neutral-800 text-indigo-400 font-semibold border border-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            <span>Pre-Trade Audits ({supervisorAudits.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('grades')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center space-x-1.5 ${
              activeTab === 'grades'
                ? 'bg-neutral-800 text-indigo-400 font-semibold border border-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>Trade Grades ({gradedTrades.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('report')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center space-x-1.5 ${
              activeTab === 'report'
                ? 'bg-neutral-800 text-indigo-400 font-semibold border border-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Performance Report</span>
          </button>

          <button
            onClick={() => setActiveTab('evolution')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center space-x-1.5 ${
              activeTab === 'evolution'
                ? 'bg-neutral-800 text-indigo-400 font-semibold border border-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>Challenger vs Champion</span>
          </button>

          <button
            onClick={() => setActiveTab('promptDiff')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center space-x-1.5 ${
              activeTab === 'promptDiff'
                ? 'bg-neutral-800 text-indigo-400 font-semibold border border-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Prompt Diff</span>
          </button>
        </div>
      </div>

      {/* TAB 1: PRE-TRADE AUDITS */}
      {activeTab === 'audits' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs font-mono text-neutral-400">
            <span>Every proposed order is audited by the Supervisor before execution.</span>
            <span>Total Audited: {supervisorAudits.length}</span>
          </div>

          {supervisorAudits.length === 0 ? (
            <div className="p-12 text-center bg-neutral-900/60 rounded-xl border border-neutral-800 text-neutral-400 text-xs font-mono">
              <Scale className="w-8 h-8 text-neutral-600 mx-auto mb-3" />
              <p>No orders submitted for audit yet.</p>
              <p className="text-[11px] text-neutral-500 mt-1">
                When the Portfolio Manager proposes orders during a cycle, the Supervisor's pre-trade verdict will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {supervisorAudits.map((audit) => {
                const isApproved = audit.decision === 'APPROVE';
                const isReduced = audit.decision === 'REDUCE_SIZE';
                const isVetoed = audit.decision === 'VETO';

                return (
                  <div
                    key={audit.id}
                    className={`p-5 rounded-xl border backdrop-blur-sm transition-all ${
                      isApproved
                        ? 'bg-neutral-900/90 border-emerald-500/30'
                        : isReduced
                        ? 'bg-neutral-900/90 border-amber-500/30'
                        : 'bg-neutral-900/90 border-red-500/30'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                      <div className="flex items-center space-x-3">
                        <span
                          className={`px-2.5 py-1 rounded text-xs font-mono font-bold border ${
                            isApproved
                              ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                              : isReduced
                              ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                              : 'bg-red-500/20 text-red-400 border-red-500/40'
                          }`}
                        >
                          {audit.decision === 'APPROVE'
                            ? 'APPROVED'
                            : audit.decision === 'REDUCE_SIZE'
                            ? `REDUCE SIZE (${audit.modifiedSizePercent}%)`
                            : 'VETOED'}
                        </span>
                        <span className="font-mono font-bold text-neutral-100 text-sm">
                          {audit.orderAction} {audit.orderSymbol}
                        </span>
                        <span className="text-xs font-mono text-neutral-400">
                          Audit Score: <span className="font-semibold text-neutral-200">{audit.auditScore}/100</span>
                        </span>
                      </div>

                      <span className="text-[11px] font-mono text-neutral-500">
                        {new Date(audit.timestamp).toLocaleTimeString()}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-300 leading-relaxed mb-4 font-mono">
                      {audit.auditReason}
                    </p>

                    {/* Rule Checks Breakdown */}
                    {audit.ruleChecks && audit.ruleChecks.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-3 border-t border-neutral-800 text-[11px] font-mono">
                        {audit.ruleChecks.map((rc, idx) => (
                          <div
                            key={idx}
                            className="flex items-start space-x-2 p-2 rounded bg-neutral-950/60 border border-neutral-800/80"
                          >
                            {rc.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <span className="text-neutral-300 font-medium">{rc.rule}</span>
                              <span className="block text-[10px] text-neutral-500">{rc.comment}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TRADE GRADES & LESSONS */}
      {activeTab === 'grades' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs font-mono text-neutral-400">
            <span>Supervisor reviews every closed trade and writes permanent lessons to Strategy Memory.</span>
            <span>Total Graded: {gradedTrades.length}</span>
          </div>

          {gradedTrades.length === 0 ? (
            <div className="p-12 text-center bg-neutral-900/60 rounded-xl border border-neutral-800 text-neutral-400 text-xs font-mono">
              <Award className="w-8 h-8 text-neutral-600 mx-auto mb-3" />
              <p>No trades have closed yet.</p>
              <p className="text-[11px] text-neutral-500 mt-1">
                When positions close via TP, Stop Loss, or Rebalance, the Supervisor audits execution and assigns an A–F grade.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {gradedTrades.map((trade) => {
                const grade = trade.reflection?.grade || trade.supervisorGrade || 'B';
                const isWin = trade.realizedPnl >= 0;

                return (
                  <div
                    key={trade.id}
                    className="p-5 rounded-xl bg-neutral-900/90 border border-neutral-800 backdrop-blur-sm space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2.5">
                        <span
                          className={`w-9 h-9 rounded-lg border font-mono font-bold flex items-center justify-center text-sm ${getGradeColor(
                            grade
                          )}`}
                        >
                          {grade}
                        </span>
                        <div>
                          <span className="font-bold text-neutral-100 font-mono text-sm">
                            {trade.side} {trade.symbol}
                          </span>
                          <span className="block text-[10px] font-mono text-neutral-500">
                            {trade.setupType}
                          </span>
                        </div>
                      </div>

                      <div className="text-right font-mono">
                        <span
                          className={`text-sm font-bold ${
                            isWin ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {isWin ? '+' : ''}${trade.realizedPnl.toFixed(2)}
                        </span>
                        <span className="block text-[10px] text-neutral-400">
                          {trade.rMultiple.toFixed(2)}R | {trade.exitReason}
                        </span>
                      </div>
                    </div>

                    {/* Critique */}
                    {trade.reflection && (
                      <div className="p-3 bg-neutral-950/80 rounded-lg border border-neutral-850 text-xs font-mono space-y-1.5">
                        <div className="text-neutral-400 text-[11px]">
                          <span className="text-emerald-400 font-semibold">Strengths:</span>{' '}
                          {trade.reflection.whatWasRight}
                        </div>
                        <div className="text-neutral-400 text-[11px]">
                          <span className="text-red-400 font-semibold">Critique:</span>{' '}
                          {trade.reflection.whatWasWrong}
                        </div>
                        {trade.reflection.concreteLesson && (
                          <div className="pt-2 border-t border-neutral-800 text-indigo-300 font-semibold text-[11px]">
                            Permanent Lesson: "{trade.reflection.concreteLesson}"
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PERFORMANCE REPORT */}
      {activeTab === 'report' && (
        <div className="space-y-6">
          {latestReport ? (
            <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-6 backdrop-blur-sm space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-neutral-100">
                    {t.performanceReport} — {latestReport.period}
                  </h3>
                  <span className="text-xs font-mono text-neutral-400">
                    Generated: {new Date(latestReport.timestamp).toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center space-x-2">
                  <span className="text-xs font-mono text-neutral-400">Overall Grade:</span>
                  <span
                    className={`px-3 py-1 rounded-lg font-mono font-bold border text-sm ${getGradeColor(
                      latestReport.overallGrade
                    )}`}
                  >
                    {latestReport.overallGrade}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-neutral-950/80 rounded-xl border border-neutral-850 text-xs font-mono text-neutral-300 leading-relaxed">
                {latestReport.summary}
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-mono">
                <div className="p-4 bg-neutral-950/60 rounded-xl border border-neutral-800">
                  <span className="text-neutral-500 block mb-1">Win Rate</span>
                  <span className="text-xl font-bold text-neutral-200">
                    {latestReport.metrics.winRate}%
                  </span>
                  <span className="text-[10px] text-neutral-500 block mt-1">
                    {latestReport.metrics.totalTrades} closed trades
                  </span>
                </div>

                <div className="p-4 bg-neutral-950/60 rounded-xl border border-neutral-800">
                  <span className="text-neutral-500 block mb-1">Profit Factor</span>
                  <span className="text-xl font-bold text-emerald-400">
                    {latestReport.metrics.profitFactor}
                  </span>
                </div>

                <div className="p-4 bg-neutral-950/60 rounded-xl border border-neutral-800">
                  <span className="text-neutral-500 block mb-1">Expectancy</span>
                  <span className="text-xl font-bold text-cyan-400">
                    ${latestReport.metrics.expectancy}
                  </span>
                </div>

                <div className="p-4 bg-neutral-950/60 rounded-xl border border-neutral-800">
                  <span className="text-neutral-500 block mb-1">Max Drawdown</span>
                  <span className="text-xl font-bold text-amber-400">
                    {latestReport.metrics.maxDrawdownPercent}%
                  </span>
                </div>
              </div>

              {/* Key Findings */}
              {latestReport.keyFindings && (
                <div>
                  <h4 className="text-xs font-mono uppercase text-neutral-400 font-semibold mb-2">
                    Key Findings & Statistical Observations:
                  </h4>
                  <ul className="space-y-1.5 text-xs font-mono text-neutral-300 list-disc list-inside">
                    {latestReport.keyFindings.map((finding, idx) => (
                      <li key={idx}>{finding}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="p-12 text-center bg-neutral-900/60 rounded-xl border border-neutral-800 text-neutral-400 text-xs font-mono">
              <FileText className="w-8 h-8 text-neutral-600 mx-auto mb-3" />
              <p>No formal Performance Report generated yet.</p>
              <button
                onClick={onRunPeriodicReview}
                className="mt-4 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold transition-colors"
              >
                {t.runReviewNow}
              </button>
            </div>
          )}

          {supervisorExperimentStats && (
            <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-mono uppercase text-neutral-300 font-bold">
                    Live Experiment Lab Feed (Closed Trades Integrated into CIO Discovery)
                  </h4>
                  <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                    Isolated paper experiment telemetry fed into Supervisor reviews and AI family discovery. Main fund equity remains unaffected.
                  </p>
                </div>
                {(() => {
                  const famStats = Object.values(supervisorExperimentStats.byFamily || {});
                  const netExperimentPnl = famStats.reduce((sum, f) => sum + (f.netPnl || 0), 0);
                  return (
                    <span className="text-xs font-mono text-neutral-300 tabular-nums">
                      {supervisorExperimentStats.totalClosedExperimentTrades} closed trades | Net{' '}
                      <span className={netExperimentPnl >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {netExperimentPnl >= 0 ? '+' : ''}${netExperimentPnl.toFixed(2)}
                      </span>
                    </span>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs font-mono">
                {Object.values(supervisorExperimentStats.byFamily || {}).map((fam) => (
                  <div key={fam.family} className="p-3 rounded-lg bg-neutral-950/70 border border-neutral-800 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-neutral-200">{fam.familyLabel || fam.family}</div>
                      <div className="text-[11px] text-neutral-500 tabular-nums">
                        {fam.tradesCount} trades | WR {fam.winRate.toFixed(1)}% | PF {fam.profitFactor.toFixed(2)}
                      </div>
                    </div>
                    <div className={`font-bold tabular-nums ${fam.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {fam.netPnl >= 0 ? '+' : ''}${fam.netPnl.toFixed(2)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CHALLENGER VS CHAMPION EVOLUTION */}
      {activeTab === 'evolution' && (
        <div className="space-y-6">
          {/* Strategy Optimizer Section */}
          <StrategyOptimizerSection
            optimizerResult={optimizerResult}
            isRunningOptimizer={isRunningOptimizer}
            onRunOptimizer={onRunOptimizer}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Champion Strategy Card */}
            <div className="p-6 rounded-xl bg-neutral-900/90 border border-emerald-500/30 backdrop-blur-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold uppercase">
                    CHAMPION (ACTIVE LIVE)
                  </span>
                  <h3 className="text-base font-bold text-neutral-100 font-mono mt-2">
                    {championStrategy.version} - {championStrategy.name}
                  </h3>
                </div>
              </div>

              {/* Real Live Performance Overview */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                  <span className="text-[10px] text-neutral-500 block uppercase">Real Trades</span>
                  <span className="font-bold text-emerald-400 text-sm">
                    {championLiveStats.totalTrades}
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                  <span className="text-[10px] text-neutral-500 block uppercase">Win Rate</span>
                  <span className="font-bold text-emerald-400 text-sm">
                    {championLiveStats.winRate}%
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                  <span className="text-[10px] text-neutral-500 block uppercase">Expectancy</span>
                  <span className="font-bold text-cyan-400 text-sm">
                    ${championLiveStats.expectancy.toFixed(2)}
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                  <span className="text-[10px] text-neutral-500 block uppercase">Max DD</span>
                  <span className="font-bold text-amber-400 text-sm">
                    {championLiveStats.maxDrawdown.toFixed(1)}%
                  </span>
                </div>
              </div>

              {/* Parameters Grid */}
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                  <span className="text-neutral-500 block text-[10px]">Min Conviction:</span>
                  <span className="font-bold text-neutral-200">
                    {championStrategy.parameters.minConfidence}%
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                  <span className="text-neutral-500 block text-[10px]">Max Risk / Trade:</span>
                  <span className="font-bold text-emerald-400">
                    {championStrategy.parameters.maxRiskPerTrade}%
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                  <span className="text-neutral-500 block text-[10px]">Target Cash:</span>
                  <span className="font-bold text-neutral-200">
                    {championStrategy.parameters.cashReserveTarget || 30}%
                  </span>
                </div>
                <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                  <span className="text-neutral-500 block text-[10px]">Timeframe:</span>
                  <span className="font-bold text-neutral-200">
                    {championStrategy.parameters.primaryTimeframe}
                  </span>
                </div>
              </div>

              <div className="pt-1 text-xs font-mono text-neutral-400 flex items-center justify-between">
                <span>Notes: {championStrategy.notes}</span>
                {challengerStrategy && (
                  <span className="text-[10px] text-neutral-500">
                    Same Period Trades: {championSamePeriodTrades.length}
                  </span>
                )}
              </div>
            </div>

            {/* Challenger Strategy Card */}
            <div className="p-6 rounded-xl bg-neutral-900/90 border border-indigo-500/30 backdrop-blur-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 font-bold uppercase">
                    CHALLENGER (SHADOW PAPER MODE)
                  </span>
                  <h3 className="text-base font-bold text-neutral-100 font-mono mt-2">
                    {challengerStrategy ? challengerStrategy.versionName : 'No Active Challenger'}
                  </h3>
                </div>

                {challengerStrategy && (
                  (() => {
                    const evalResult = evaluateChallengerPromotion(
                      {
                        expectancy: championSamePeriodStats.expectancy,
                        maxDrawdown: championSamePeriodStats.maxDrawdown,
                        totalTrades: championSamePeriodStats.totalTrades,
                      },
                      challengerStrategy.stats
                    );
                    return evalResult.shouldPromote ? (
                      <button
                        onClick={onPromoteChallenger}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs font-bold transition-all shadow-lg animate-pulse"
                      >
                        Promote to Champion
                      </button>
                    ) : null;
                  })()
                )}
              </div>

              {challengerStrategy ? (
                <>
                  {/* Shadow Portfolio Capital Overview */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                    <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                      <span className="text-[10px] text-neutral-500 block uppercase">Shadow Equity</span>
                      <span className="font-bold text-neutral-100 text-sm">
                        ${(challengerStrategy.shadowEquity ?? 10000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                      <span className="text-[10px] text-neutral-500 block uppercase">Shadow Cash</span>
                      <span className="font-bold text-neutral-300 text-sm">
                        ${(challengerStrategy.shadowBalance ?? 10000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                      <span className="text-[10px] text-neutral-500 block uppercase">Shadow Trades</span>
                      <span className="font-bold text-indigo-400 text-sm">
                        {challengerStrategy.stats?.tradesCount ?? 0}
                      </span>
                    </div>
                    <div className="p-2.5 bg-neutral-950/80 rounded-lg border border-neutral-800">
                      <span className="text-[10px] text-neutral-500 block uppercase">Win Rate</span>
                      <span className="font-bold text-emerald-400 text-sm">
                        {challengerStrategy.stats?.winRate ?? 0}%
                      </span>
                    </div>
                  </div>

                  {/* Progress towards 30-trade promotion bar */}
                  <div>
                    <div className="flex justify-between text-xs font-mono text-neutral-400 mb-1.5">
                      <span>Statistical Promotion Gate (Min 30 Trades)</span>
                      <span className="font-bold text-neutral-200">
                        {challengerStrategy.stats.tradesCount} / 30 trades
                      </span>
                    </div>
                    <div className="w-full bg-neutral-950 rounded-full h-2 border border-neutral-800 overflow-hidden">
                      <div
                        className="bg-indigo-500 h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, (challengerStrategy.stats.tradesCount / 30) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Metrics Grid */}
                  <div className="grid grid-cols-3 gap-2.5 text-xs font-mono">
                    <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                      <span className="text-neutral-500 block text-[10px]">Expectancy:</span>
                      <span className="font-bold text-cyan-400">
                        ${(challengerStrategy.stats?.expectancy ?? 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                      <span className="text-neutral-500 block text-[10px]">Profit Factor:</span>
                      <span className="font-bold text-emerald-400">
                        {(challengerStrategy.stats?.profitFactor ?? 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800">
                      <span className="text-neutral-500 block text-[10px]">Max Drawdown:</span>
                      <span className="font-bold text-amber-400">
                        {(challengerStrategy.stats?.maxDrawdown ?? 0).toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* 365-Day Quantitative Backtest Gate Card */}
                  {challengerStrategy.backtestResult && (
                    <div className="p-3 bg-neutral-950/80 rounded-lg border border-indigo-500/30 space-y-1.5 font-mono text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-indigo-400 font-bold uppercase">
                          365-Day Backtest Gate Result
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            challengerStrategy.backtestResult.passesGate
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {challengerStrategy.backtestResult.passesGate ? 'GATE PASSED' : 'GATE FAILED'}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-2 pt-1 text-[11px]">
                        <div>
                          <span className="text-neutral-500 block text-[9px]">Expectancy</span>
                          <span className="font-bold text-cyan-400">${challengerStrategy.backtestResult.expectancy}</span>
                        </div>
                        <div>
                          <span className="text-neutral-500 block text-[9px]">Profit Factor</span>
                          <span className="font-bold text-emerald-400">{challengerStrategy.backtestResult.profitFactor}</span>
                        </div>
                        <div>
                          <span className="text-neutral-500 block text-[9px]">Win Rate</span>
                          <span className="font-bold text-slate-200">{challengerStrategy.backtestResult.winRate}%</span>
                        </div>
                        <div>
                          <span className="text-neutral-500 block text-[9px]">vs BTC BnH</span>
                          <span className="font-bold text-emerald-400">+{challengerStrategy.backtestResult.outperformanceVsBtc}%</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Shadow Equity Curve (SVG Sparkline) */}
                  {challengerStrategy.shadowEquityCurve && challengerStrategy.shadowEquityCurve.length > 1 && (
                    <div className="p-3 bg-neutral-950/70 rounded-lg border border-neutral-850">
                      <span className="text-[10px] font-mono uppercase text-neutral-400 block mb-2">
                        Shadow Virtual Equity Progression ($10,000 Base)
                      </span>
                      <div className="h-16 w-full flex items-end">
                        <svg className="w-full h-full overflow-visible" viewBox="0 0 300 60">
                          {(() => {
                            const pts = challengerStrategy.shadowEquityCurve!;
                            const minVal = Math.min(9900, ...pts.map((p) => p.equity));
                            const maxVal = Math.max(10100, ...pts.map((p) => p.equity));
                            const range = maxVal - minVal || 1;
                            const coords = pts.map((p, idx) => {
                              const x = (idx / (pts.length - 1)) * 300;
                              const y = 55 - ((p.equity - minVal) / range) * 50;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            });
                            return (
                              <>
                                <polyline
                                  fill="none"
                                  stroke="#6366f1"
                                  strokeWidth="2"
                                  points={coords.join(' ')}
                                />
                                {pts.length > 0 && (
                                  <circle
                                    cx={(300).toFixed(1)}
                                    cy={(55 - ((pts[pts.length - 1].equity - minVal) / range) * 50).toFixed(1)}
                                    r="3"
                                    fill="#818cf8"
                                  />
                                )}
                              </>
                            );
                          })()}
                        </svg>
                      </div>
                    </div>
                  )}

                  {/* Active Shadow Open Positions */}
                  {challengerStrategy.shadowPositions && challengerStrategy.shadowPositions.length > 0 && (
                    <div className="p-3 bg-neutral-950/80 rounded-lg border border-neutral-850 space-y-2">
                      <span className="text-[10px] font-mono uppercase text-indigo-400 font-bold block">
                        Active Shadow Open Positions ({challengerStrategy.shadowPositions.length})
                      </span>
                      <div className="space-y-1.5">
                        {challengerStrategy.shadowPositions.map((sp) => (
                          <div
                            key={sp.id}
                            className="flex items-center justify-between text-xs font-mono p-2 rounded bg-neutral-900 border border-neutral-800"
                          >
                            <div className="flex items-center space-x-2">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                sp.side === 'LONG' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
                              }`}>
                                {sp.side}
                              </span>
                              <span className="font-bold text-neutral-200">{sp.symbol}</span>
                              <span className="text-neutral-500 text-[10px]">${sp.sizeUsd.toFixed(0)}</span>
                            </div>
                            <div className="flex items-center space-x-2">
                              <span className="text-neutral-400 text-[11px]">Entry: ${sp.entryPrice.toLocaleString()}</span>
                              <span className="text-neutral-500 text-[10px]">SL: ${sp.stopLoss.toLocaleString()}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Status explanation */}
                  {(() => {
                    const evalResult = evaluateChallengerPromotion(
                      {
                        expectancy: championSamePeriodStats.expectancy,
                        maxDrawdown: championSamePeriodStats.maxDrawdown,
                        totalTrades: championSamePeriodStats.totalTrades,
                      },
                      challengerStrategy.stats
                    );
                    return (
                      <div className="p-3 bg-neutral-950/80 rounded-lg border border-neutral-850 text-xs font-mono text-neutral-300">
                        <span className="text-neutral-500 block text-[10px] uppercase font-bold mb-0.5">
                          Supervisor Promotion Gate Status (Like-for-Like Same Period):
                        </span>
                        <p className="leading-relaxed text-[11px]">{evalResult.reason}</p>
                      </div>
                    );
                  })()}
                </>
              ) : (
                <div className="p-8 text-center text-neutral-500 text-xs font-mono">
                  The Supervisor proposes a Challenger during periodic reviews when statistical improvements are identified.
                </div>
              )}
            </div>
          </div>

          {/* Dedicated Side-by-Side Head-to-Head Comparison Table */}
          {challengerStrategy && (
            <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-6 backdrop-blur-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-neutral-100 font-mono flex items-center space-x-2">
                    <Scale className="w-4 h-4 text-indigo-400" />
                    <span>Side-by-Side Head-to-Head: Champion vs Challenger</span>
                  </h4>
                  <p className="text-xs text-neutral-400 mt-1">
                    Like-for-like comparison evaluated over identical market conditions since Challenger inception ({new Date(challengerStrategy.createdAt).toLocaleDateString()} {new Date(challengerStrategy.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).
                  </p>
                </div>
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-1 rounded text-[11px] font-mono bg-neutral-950 text-neutral-300 border border-neutral-800">
                    Same Period: {championSamePeriodTrades.length} Champion live vs {challengerStrategy.stats?.tradesCount ?? 0} Challenger shadow
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono">
                  <thead>
                    <tr className="border-b border-neutral-800 text-neutral-500 text-left">
                      <th className="pb-2.5 font-medium">Metric</th>
                      <th className="pb-2.5 font-medium text-emerald-400">Champion ({championStrategy.version} Live - Same Period)</th>
                      <th className="pb-2.5 font-medium text-indigo-400">Challenger ({challengerStrategy.versionName} Shadow)</th>
                      <th className="pb-2.5 font-medium">Head-to-Head Delta</th>
                      <th className="pb-2.5 font-medium text-right">Gate Requirement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/60">
                    {/* Trades Count */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Closed Trades</td>
                      <td className="py-2.5 text-neutral-200">{championSamePeriodStats.totalTrades}</td>
                      <td className="py-2.5 text-neutral-200">{challengerStrategy.stats?.tradesCount ?? 0}</td>
                      <td className="py-2.5 text-neutral-400">
                        {((challengerStrategy.stats?.tradesCount ?? 0) - championSamePeriodStats.totalTrades) >= 0 ? '+' : ''}
                        {(challengerStrategy.stats?.tradesCount ?? 0) - championSamePeriodStats.totalTrades}
                      </td>
                      <td className="py-2.5 text-right">
                        {(challengerStrategy.stats?.tradesCount ?? 0) >= 30 ? (
                          <span className="text-emerald-400 font-bold">✓ Met (≥30)</span>
                        ) : (
                          <span className="text-amber-400">⏳ {challengerStrategy.stats?.tradesCount ?? 0}/30</span>
                        )}
                      </td>
                    </tr>

                    {/* Win Rate */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Win Rate</td>
                      <td className="py-2.5 text-emerald-400 font-bold">
                        {championSamePeriodStats.winRate}% ({championSamePeriodStats.winningTrades ?? 0}W)
                      </td>
                      <td className="py-2.5 text-indigo-400 font-bold">
                        {challengerStrategy.stats?.winRate ?? 0}% ({challengerStrategy.stats?.winningTrades ?? 0}W)
                      </td>
                      <td className="py-2.5 font-bold">
                        {(() => {
                          const delta = (challengerStrategy.stats?.winRate ?? 0) - championSamePeriodStats.winRate;
                          return (
                            <span className={delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {delta >= 0 ? '+' : ''}{delta.toFixed(1)}%
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 text-right text-neutral-400">Consistency benchmark</td>
                    </tr>

                    {/* Expectancy */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Expectancy ($/trade)</td>
                      <td className="py-2.5 text-cyan-400 font-bold">
                        {championSamePeriodStats.expectancy >= 0 ? '+' : ''}${championSamePeriodStats.expectancy.toFixed(2)}
                      </td>
                      <td className="py-2.5 text-cyan-400 font-bold">
                        {(challengerStrategy.stats?.expectancy ?? 0) >= 0 ? '+' : ''}${(challengerStrategy.stats?.expectancy ?? 0).toFixed(2)}
                      </td>
                      <td className="py-2.5 font-bold">
                        {(() => {
                          const delta = (challengerStrategy.stats?.expectancy ?? 0) - championSamePeriodStats.expectancy;
                          return (
                            <span className={delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-red-400' : 'text-neutral-400'}>
                              {delta >= 0 ? '+' : ''}${delta.toFixed(2)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 text-right">
                        {(challengerStrategy.stats?.expectancy ?? 0) > championSamePeriodStats.expectancy ? (
                          <span className="text-emerald-400 font-bold">✓ Challenger Outperforms</span>
                        ) : (
                          <span className="text-red-400">✗ Champion Outperforms</span>
                        )}
                      </td>
                    </tr>

                    {/* Profit Factor */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Profit Factor</td>
                      <td className="py-2.5 text-neutral-200 font-bold">{championSamePeriodStats.profitFactor.toFixed(2)}</td>
                      <td className="py-2.5 text-neutral-200 font-bold">{(challengerStrategy.stats?.profitFactor ?? 0).toFixed(2)}</td>
                      <td className="py-2.5 font-bold">
                        {(() => {
                          const delta = (challengerStrategy.stats?.profitFactor ?? 0) - championSamePeriodStats.profitFactor;
                          return (
                            <span className={delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {delta >= 0 ? '+' : ''}{delta.toFixed(2)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 text-right text-neutral-400">Gross wins / losses</td>
                    </tr>

                    {/* Max Drawdown */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Max Drawdown</td>
                      <td className="py-2.5 text-amber-400 font-bold">{championSamePeriodStats.maxDrawdown.toFixed(1)}%</td>
                      <td className="py-2.5 text-amber-400 font-bold">{(challengerStrategy.stats?.maxDrawdown ?? 0).toFixed(1)}%</td>
                      <td className="py-2.5 font-bold">
                        {(() => {
                          const delta = (challengerStrategy.stats?.maxDrawdown ?? 0) - championSamePeriodStats.maxDrawdown;
                          return (
                            <span className={delta <= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {delta >= 0 ? '+' : ''}{delta.toFixed(1)}%
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 text-right">
                        {(challengerStrategy.stats?.maxDrawdown ?? 0) <= championSamePeriodStats.maxDrawdown ? (
                          <span className="text-emerald-400 font-bold">✓ Safe Drawdown (≤)</span>
                        ) : (
                          <span className="text-red-400">✗ Drawdown Exceeds</span>
                        )}
                      </td>
                    </tr>

                    {/* Realized Net PnL */}
                    <tr>
                      <td className="py-2.5 text-neutral-300 font-medium">Realized Net PnL</td>
                      <td className={`py-2.5 font-bold ${championSamePeriodStats.netPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {championSamePeriodStats.netPnl >= 0 ? '+' : ''}${championSamePeriodStats.netPnl.toFixed(2)}
                      </td>
                      <td className={`py-2.5 font-bold ${(challengerStrategy.stats?.netPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {(challengerStrategy.stats?.netPnl ?? 0) >= 0 ? '+' : ''}${(challengerStrategy.stats?.netPnl ?? 0).toFixed(2)}
                      </td>
                      <td className="py-2.5 font-bold">
                        {(() => {
                          const delta = (challengerStrategy.stats?.netPnl ?? 0) - championSamePeriodStats.netPnl;
                          return (
                            <span className={delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {delta >= 0 ? '+' : ''}${delta.toFixed(2)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 text-right text-neutral-400">Cumulative net return</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Version History with Rollback */}
          <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
            <h4 className="text-sm font-bold text-neutral-200 font-mono mb-3 flex items-center space-x-2">
              <History className="w-4 h-4 text-neutral-400" />
              <span>Strategy Version History & One-Click Rollback</span>
            </h4>

            <div className="divide-y divide-neutral-800 text-xs font-mono">
              {allVersions.map((v) => (
                <div key={v.version} className="py-3 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-neutral-200">{v.version}</span>
                    <span className="text-neutral-400 ml-2">{v.name}</span>
                    <span className="block text-[10px] text-neutral-500">
                      {new Date(v.createdAt).toLocaleDateString()} | {v.notes}
                    </span>
                  </div>

                  <div className="flex items-center space-x-3">
                    {v.isActive ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                        ACTIVE
                      </span>
                    ) : (
                      <button
                        onClick={() => onRollbackVersion(v.version)}
                        className="px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[11px] flex items-center space-x-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Rollback</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: PROMPT DIFF VIEWER */}
      {activeTab === 'promptDiff' && (
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-6 backdrop-blur-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-neutral-100 font-mono">
                {t.promptDiff}
              </h3>
              <p className="text-xs text-neutral-400 mt-1">
                Visualizing adjustments proposed by the Supervisor to refine the Trader PM's behavior.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
            {/* Champion Prompt */}
            <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-2">
              <span className="text-[10px] font-bold text-emerald-400 uppercase">
                Active Champion Prompt
              </span>
              <pre className="text-neutral-300 whitespace-pre-wrap leading-relaxed font-sans text-xs">
                {championStrategy.systemPrompt ||
                  `You are a senior crypto portfolio manager running a multi-asset crypto fund. You manage a PORTFOLIO, not single trades. You allocate capital across BTC, ETH, large-caps and selected altcoins according to market regime, relative strength, correlation and risk...`}
              </pre>
            </div>

            {/* Challenger Proposed Refinements */}
            <div className="p-4 rounded-xl bg-neutral-950 border border-indigo-500/30 space-y-2">
              <span className="text-[10px] font-bold text-indigo-400 uppercase">
                Challenger Proposed Refinements
              </span>
              <pre className="text-neutral-300 whitespace-pre-wrap leading-relaxed font-sans text-xs">
                {challengerStrategy?.traderInstructionPrompt ||
                  latestReport?.proposedChanges?.traderInstructionDiff ||
                  `Proposed prompt refinements will be formulated by the Supervisor based on empirical trade logs during the 12h performance review.`}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
