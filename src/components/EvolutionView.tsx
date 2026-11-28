import React, { useState } from 'react';
import {
  StrategyMemoryRule,
  StrategyVersion,
  TradeRecord,
  OptimizerRunResult,
} from '../types/trading';
import { StrategyOptimizerSection } from './StrategyOptimizerSection';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Flame,
  GitBranch,
  History,
  Layers,
  Lightbulb,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  strategyVersions: StrategyVersion[];
  strategyMemory: StrategyMemoryRule[];
  onPromoteShadow: () => void;
  onRollback: (version: string) => void;
  onCompressMemory: () => void;
  onTriggerDailyReview: () => void;
  isReviewing: boolean;
  isCompressing: boolean;
  trades: TradeRecord[];
  optimizerResult?: OptimizerRunResult | null;
  isRunningOptimizer?: boolean;
  onRunOptimizer?: () => void;
  language: Language;
}

export const EvolutionView: React.FC<Props> = ({
  strategyVersions,
  strategyMemory,
  onPromoteShadow,
  onRollback,
  onCompressMemory,
  onTriggerDailyReview,
  isReviewing,
  isCompressing,
  trades,
  optimizerResult,
  isRunningOptimizer,
  onRunOptimizer,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const [newRuleModal, setNewRuleModal] = useState(false);
  const [newCategory, setNewCategory] = useState('Risk Management');
  const [newCommandment, setNewCommandment] = useState('');
  const [newRationale, setNewRationale] = useState('');

  const activeStrategy = strategyVersions.find((v) => v.isActive) || strategyVersions[0];
  const shadowStrategy = strategyVersions.find((v) => v.isShadow);

  // Safe evolution eligibility check:
  // Requires at least 30 trades, higher expectancy, and equal or lower drawdown
  const shadowTrades = shadowStrategy?.performance.totalTrades || 0;
  const shadowExpectancy = shadowStrategy?.performance.expectancy || 0;
  const activeExpectancy = activeStrategy?.performance.expectancy || 0;
  const shadowDrawdown = shadowStrategy?.performance.maxDrawdown || 0;
  const activeDrawdown = activeStrategy?.performance.maxDrawdown || 0;

  const isEligibleForPromotion =
    shadowTrades >= 30 &&
    shadowExpectancy > activeExpectancy &&
    shadowDrawdown <= activeDrawdown;

  return (
    <div className="space-y-6">
      {/* Header and Action Banner */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800/80">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-100 flex items-center gap-2 font-mono">
                <Compass className="w-5 h-5 text-sky-400" />
                <span>Autonomous Strategy Evolution & Memory Engine</span>
              </h3>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                Safe Shadow Testing
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Gemini conducts 24h reviews, optimizes parameters into paper shadow strategies, and only promotes models beating live production over ≥30 trades.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onTriggerDailyReview}
              disabled={isReviewing}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-mono text-xs font-bold transition-all shadow-md disabled:opacity-50"
            >
              <Cpu className={`w-3.5 h-3.5 ${isReviewing ? 'animate-spin' : ''}`} />
              <span>{isReviewing ? 'Running Gemini Review...' : 'Trigger 24h Daily Review'}</span>
            </button>

            <button
              onClick={onCompressMemory}
              disabled={isCompressing}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-mono text-xs font-semibold transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCompressing ? 'animate-spin' : ''}`} />
              <span>{isCompressing ? 'Compressing...' : 'Distill Weekly Memory'}</span>
            </button>
          </div>
        </div>

        {/* Promotion Safeguard Rules Strip */}
        <div className="mt-3 flex flex-wrap items-center justify-between text-xs font-mono text-slate-400 gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Evolution Guardrail:</span>
            <span className="text-slate-300">Min 30 Shadow Trades</span>
            <span>•</span>
            <span className="text-slate-300">Higher Expectancy (R)</span>
            <span>•</span>
            <span className="text-slate-300">Drawdown ≤ Active Baseline</span>
          </div>

          <div className="text-[11px] text-sky-400">
            One-Click Rollback Enabled for all past versions
          </div>
        </div>
      </div>

      {/* Walk-Forward Strategy Optimizer */}
      <StrategyOptimizerSection
        optimizerResult={optimizerResult}
        isRunningOptimizer={isRunningOptimizer}
        onRunOptimizer={onRunOptimizer}
      />

      {/* Head-to-Head Card: Active Strategy vs Shadow Strategy */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Active Strategy Card */}
        <div className="bg-[#090d16] border-2 border-emerald-500/40 rounded-2xl p-5 shadow-2xl relative overflow-hidden">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  ACTIVE IN PRODUCTION
                </span>
                <span className="text-sm font-bold text-slate-100 font-mono">
                  {activeStrategy.version}
                </span>
              </div>
              <h4 className="text-base font-black text-slate-100 mt-1">
                {activeStrategy.name}
              </h4>
            </div>
            <Award className="w-7 h-7 text-emerald-400" />
          </div>

          <div className="my-4 grid grid-cols-3 gap-3 text-center font-mono">
            <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <span className="text-[10px] text-slate-500 uppercase block">Win Rate</span>
              <span className="text-lg font-bold text-emerald-400">
                {activeStrategy.performance.winRate}%
              </span>
            </div>

            <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <span className="text-[10px] text-slate-500 uppercase block">Profit Factor</span>
              <span className="text-lg font-bold text-sky-400">
                {activeStrategy.performance.profitFactor.toFixed(2)}
              </span>
            </div>

            <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <span className="text-[10px] text-slate-500 uppercase block">Expectancy</span>
              <span className="text-lg font-bold text-slate-100">
                +{activeStrategy.performance.expectancy.toFixed(2)}R
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs font-mono text-slate-300 bg-slate-950/50 p-3 rounded-xl border border-slate-800/80">
            <div className="flex justify-between">
              <span className="text-slate-500">Min AI Confidence:</span>
              <span className="font-bold">{activeStrategy.parameters.minConfidence}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Max Risk / Trade:</span>
              <span className="font-bold">{activeStrategy.parameters.maxRiskPerTrade}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Max Historical Drawdown:</span>
              <span className="text-rose-400 font-bold">-{activeStrategy.performance.maxDrawdown}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Total Live Trades:</span>
              <span className="font-bold">{activeStrategy.performance.totalTrades}</span>
            </div>
          </div>

          <p className="mt-3 text-xs text-slate-400 italic">
            "{activeStrategy.notes}"
          </p>
        </div>

        {/* Shadow Strategy Card */}
        {shadowStrategy ? (
          <div className="bg-[#090d16] border-2 border-indigo-500/40 rounded-2xl p-5 shadow-2xl relative overflow-hidden flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-xs font-mono font-bold bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                      SHADOW TEST (PAPER)
                    </span>
                    <span className="text-sm font-bold text-slate-100 font-mono">
                      {shadowStrategy.version}
                    </span>
                  </div>
                  <h4 className="text-base font-black text-slate-100 mt-1">
                    {shadowStrategy.name}
                  </h4>
                </div>
                <GitBranch className="w-7 h-7 text-indigo-400" />
              </div>

              {/* Progress Bar towards 30 trades */}
              <div className="mt-3 space-y-1">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-slate-400">Safe Evolution Progress:</span>
                  <span className="font-bold text-indigo-400">{shadowTrades} / 30 Trades</span>
                </div>
                <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-500 to-sky-400 rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, (shadowTrades / 30) * 100)}%` }}
                  />
                </div>
              </div>

              <div className="my-4 grid grid-cols-3 gap-3 text-center font-mono">
                <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase block">Win Rate</span>
                  <span className="text-lg font-bold text-emerald-400">
                    {shadowStrategy.performance.winRate}%
                  </span>
                </div>

                <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase block">Profit Factor</span>
                  <span className="text-lg font-bold text-sky-400">
                    {shadowStrategy.performance.profitFactor.toFixed(2)}
                  </span>
                </div>

                <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase block">Expectancy</span>
                  <span className="text-lg font-bold text-indigo-300">
                    +{shadowStrategy.performance.expectancy.toFixed(2)}R
                  </span>
                </div>
              </div>

              <div className="space-y-2 text-xs font-mono text-slate-300 bg-slate-950/50 p-3 rounded-xl border border-slate-800/80">
                <div className="flex justify-between">
                  <span className="text-slate-500">Min Confidence:</span>
                  <span className="font-bold text-sky-400">{shadowStrategy.parameters.minConfidence}% (Higher Filter)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Shadow Drawdown:</span>
                  <span className="text-emerald-400 font-bold">-{shadowStrategy.performance.maxDrawdown}% (Lower)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Net Paper Gain:</span>
                  <span className="font-bold text-emerald-400">+${shadowStrategy.performance.netPnl}</span>
                </div>
              </div>
            </div>

            {/* Promotion Action */}
            <div className="mt-4 pt-3 border-t border-slate-800">
              <button
                onClick={onPromoteShadow}
                className="w-full py-2.5 rounded-xl font-mono text-xs font-bold bg-gradient-to-r from-emerald-600 to-sky-600 hover:from-emerald-500 hover:to-sky-500 text-white shadow-lg transition-all flex items-center justify-center gap-2"
              >
                <Zap className="w-4 h-4" />
                <span>Promote Shadow Strategy to Active Production</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Strategy Memory Commandments (Self-Improvement Rules) */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
          <div>
            <h4 className="text-base font-bold text-slate-100 flex items-center gap-2 font-mono">
              <BrainCircuit className="w-5 h-5 text-sky-400" />
              <span>Strategy Memory (Active Trading Commandments)</span>
            </h4>
            <p className="text-xs text-slate-400">
              Lessons extracted by Gemini after closed trades to ensure mistakes are never repeated.
            </p>
          </div>

          <span className="text-xs font-mono px-3 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
            {strategyMemory.length} Rules in Memory
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {strategyMemory.map((rule, idx) => (
            <div
              key={rule.id || idx}
              className="bg-slate-900/60 border border-slate-800/80 hover:border-sky-500/30 p-4 rounded-xl flex flex-col justify-between space-y-2 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                  <span className="text-sky-400 font-semibold">{rule.category}</span>
                  <span className="text-slate-500">Observed {rule.frequencyObserved}x</span>
                </div>
                <h5 className="font-bold text-xs text-slate-100 font-sans leading-tight">
                  "{rule.commandment}"
                </h5>
                <p className="text-[11px] text-slate-400 mt-2 font-sans leading-relaxed">
                  {rule.rationale}
                </p>
              </div>

              <div className="pt-2 border-t border-slate-800/60 text-[10px] text-slate-500 font-mono flex items-center justify-between">
                <span>Added: {rule.dateAdded}</span>
                <span className="text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Active Guard
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Historical Versions with One-Click Rollback */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-3">
        <h4 className="text-base font-bold text-slate-100 flex items-center gap-2 font-mono pb-2 border-b border-slate-800">
          <History className="w-5 h-5 text-sky-400" />
          <span>Strategy Version Lineage & One-Click Rollback</span>
        </h4>

        <div className="space-y-2">
          {strategyVersions.map((v) => (
            <div
              key={v.version}
              className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs font-mono transition-colors ${
                v.isActive
                  ? 'bg-emerald-950/20 border-emerald-500/40'
                  : 'bg-slate-900/50 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="font-black text-sm text-slate-100">{v.version}</span>
                <div>
                  <div className="font-bold text-slate-200">{v.name}</div>
                  <div className="text-[11px] text-slate-400">
                    Trades: {v.performance.totalTrades} | Win Rate: {v.performance.winRate}% | Net PnL: ${v.performance.netPnl} | Max DD: -{v.performance.maxDrawdown}%
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {v.isActive ? (
                  <span className="px-3 py-1 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold">
                    Current Active
                  </span>
                ) : (
                  <button
                    onClick={() => onRollback(v.version)}
                    className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 border border-slate-700 font-bold transition-colors text-[11px]"
                  >
                    Rollback to {v.version}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
