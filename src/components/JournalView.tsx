import React, { useState } from 'react';
import { TradeRecord } from '../types/trading';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  GraduationCap,
  Layers,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  trades: TradeRecord[];
  onTriggerReflection?: (trade: TradeRecord) => void;
  language: Language;
}

export const JournalView: React.FC<Props> = ({ trades, onTriggerReflection, language }) => {
  const t = TRANSLATIONS[language];
  const [selectedTrade, setSelectedTrade] = useState<TradeRecord | null>(null);
  const [filterSymbol, setFilterSymbol] = useState<string>('ALL');
  const [filterOutcome, setFilterOutcome] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Filtering
  const filteredTrades = trades.filter((t) => {
    if (filterSymbol !== 'ALL' && t.symbol !== filterSymbol) return false;
    if (filterOutcome === 'WIN' && t.realizedPnl <= 0) return false;
    if (filterOutcome === 'LOSS' && t.realizedPnl > 0) return false;
    if (
      searchQuery &&
      !t.symbol.toLowerCase().includes(searchQuery.toLowerCase()) &&
      !t.setupType.toLowerCase().includes(searchQuery.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  // Calculate summary metrics
  const totalNetPnl = filteredTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
  const totalR = filteredTrades.reduce((acc, t) => acc + (t.rMultiple || 0), 0);
  const avgR = filteredTrades.length > 0 ? totalR / filteredTrades.length : 0;
  const wins = filteredTrades.filter((t) => t.realizedPnl > 0).length;
  const winRate = filteredTrades.length > 0 ? (wins / filteredTrades.length) * 100 : 0;

  const formatDuration = (ms: number) => {
    const mins = Math.floor(ms / 60000);
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hours}h ${remMins}m`;
  };

  const symbols = Array.from(new Set(trades.map((t) => t.symbol)));

  return (
    <div className="space-y-6">
      {/* Top Banner and Summary Stats */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800/80">
          <div>
            <h3 className="text-base font-bold text-slate-100 flex items-center gap-2 font-mono">
              <BookOpen className="w-5 h-5 text-sky-400" />
              <span>Autonomous Trade Journal & Post-Trade Reviews</span>
            </h3>
            <p className="text-xs text-slate-400">
              Every decision, execution, R-multiple, and post-mortem lesson distilled by Gemini.
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs font-mono">
            <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800">
              <span className="text-slate-500">Filtered Trades: </span>
              <strong className="text-slate-200">{filteredTrades.length}</strong>
            </div>

            <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800">
              <span className="text-slate-500">Net Realized: </span>
              <strong className={totalNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {totalNetPnl >= 0 ? '+' : ''}${totalNetPnl.toFixed(2)}
              </strong>
            </div>

            <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800">
              <span className="text-slate-500">Avg R-Multiple: </span>
              <strong className={avgR >= 0 ? 'text-sky-400' : 'text-rose-400'}>
                {avgR >= 0 ? '+' : ''}{avgR.toFixed(2)}R
              </strong>
            </div>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2">
            {/* Symbol Filter */}
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
              <button
                onClick={() => setFilterSymbol('ALL')}
                className={`px-2 py-0.5 rounded ${
                  filterSymbol === 'ALL' ? 'bg-sky-600 text-white font-bold' : 'text-slate-400'
                }`}
              >
                ALL
              </button>
              {symbols.map((sym) => (
                <button
                  key={sym}
                  onClick={() => setFilterSymbol(sym)}
                  className={`px-2 py-0.5 rounded ${
                    filterSymbol === sym ? 'bg-sky-600 text-white font-bold' : 'text-slate-400'
                  }`}
                >
                  {sym.replace('USDT', '')}
                </button>
              ))}
            </div>

            {/* Outcome Filter */}
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
              <button
                onClick={() => setFilterOutcome('ALL')}
                className={`px-2.5 py-0.5 rounded ${
                  filterOutcome === 'ALL' ? 'bg-slate-800 text-slate-100 font-bold' : 'text-slate-400'
                }`}
              >
                All
              </button>
              <button
                onClick={() => setFilterOutcome('WIN')}
                className={`px-2.5 py-0.5 rounded ${
                  filterOutcome === 'WIN' ? 'bg-emerald-600 text-white font-bold' : 'text-emerald-400'
                }`}
              >
                Wins Only
              </button>
              <button
                onClick={() => setFilterOutcome('LOSS')}
                className={`px-2.5 py-0.5 rounded ${
                  filterOutcome === 'LOSS' ? 'bg-rose-600 text-white font-bold' : 'text-rose-400'
                }`}
              >
                Losses
              </button>
            </div>
          </div>

          {/* Search Box */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search setup or symbol..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1 text-slate-200 placeholder:text-slate-500 text-xs focus:outline-none focus:border-sky-500 font-mono"
            />
          </div>
        </div>
      </div>

      {/* Trades Table */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-900/80 text-slate-400 border-b border-slate-800 text-[11px]">
              <tr>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Symbol</th>
                <th className="py-3 px-3">Side</th>
                <th className="py-3 px-3">Setup</th>
                <th className="py-3 px-3">Entry → Exit</th>
                <th className="py-3 px-3">Exit Reason</th>
                <th className="py-3 px-3">Realized PnL</th>
                <th className="py-3 px-3">R-Multiple</th>
                <th className="py-3 px-3">Max DD</th>
                <th className="py-3 px-3">Duration</th>
                <th className="py-3 px-3 text-right">Reflection</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 px-4 text-center">
                    <div className="flex flex-col items-center justify-center space-y-2 text-slate-500">
                      <BookOpen className="w-8 h-8 opacity-40 text-slate-400" />
                      <p className="text-sm font-medium text-slate-300 font-mono">No closed trades recorded yet</p>
                      <p className="text-xs text-slate-500 max-w-md font-sans">
                        Starting with a clean $10,000 USDT fund. Every live trade executed and closed by the Portfolio Manager will be audited by the Supervisor CIO and logged here with post-mortem reviews.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredTrades.map((trade) => {
                  const isLong = trade.side === 'LONG';
                  const isProfit = trade.realizedPnl >= 0;

                  return (
                    <tr
                      key={trade.id}
                      onClick={() => setSelectedTrade(trade)}
                      className="hover:bg-slate-900/60 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-3 text-slate-400 text-[11px]">
                        {new Date(trade.exitTime).toLocaleDateString([], {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-200">{trade.symbol}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isLong
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {trade.side}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-300 truncate max-w-[150px]">
                        {trade.setupType}
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        ${trade.entryPrice.toFixed(2)} → ${trade.exitPrice.toFixed(2)}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            trade.exitReason === 'TP2' || trade.exitReason === 'TP1'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                              : trade.exitReason === 'STOP_LOSS'
                              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                              : 'bg-sky-500/10 text-sky-400 border border-sky-500/20'
                          }`}
                        >
                          {trade.exitReason}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-bold">
                        <div className={`flex items-center gap-1 ${isProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isProfit ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                          <span>{isProfit ? '+' : ''}${trade.realizedPnl.toFixed(2)}</span>
                          <span className="text-[10px] opacity-75">
                            ({isProfit ? '+' : ''}{trade.realizedPnlPercent.toFixed(1)}%)
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-bold">
                        <span className={trade.rMultiple >= 0 ? 'text-sky-400' : 'text-rose-400'}>
                          {trade.rMultiple >= 0 ? '+' : ''}{trade.rMultiple.toFixed(2)}R
                        </span>
                      </td>
                      <td className="py-3 px-3 text-rose-400 text-[11px]">
                        {trade.maxDrawdownPercent.toFixed(2)}%
                      </td>
                      <td className="py-3 px-3 text-slate-400 text-[11px]">
                        {formatDuration(trade.durationMs)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 text-[11px] inline-flex items-center gap-1">
                          <span>Review</span>
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Trade Detail & Gemini Post-Mortem Reflection Modal */}
      {selectedTrade && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-[#090d16] border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center font-bold">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-100 text-base font-mono">
                      Trade Post-Mortem: {selectedTrade.symbol} ({selectedTrade.side})
                    </h3>
                    {selectedTrade.reflection?.grade && (
                      <span className="px-2 py-0.5 rounded font-black text-xs font-mono bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        Grade {selectedTrade.reflection.grade}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    Exit: {selectedTrade.exitReason} | Realized PnL: ${selectedTrade.realizedPnl} ({selectedTrade.rMultiple}R)
                  </p>
                </div>
              </div>

              <button
                onClick={() => setSelectedTrade(null)}
                className="p-1 rounded-lg bg-slate-800 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Initial Premise & Gemini Reasoning */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider font-mono">
                Entry Premise & Gemini Rationale
              </h4>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 leading-relaxed font-sans">
                {selectedTrade.geminiReasoning}
              </div>
            </div>

            {/* Post-Trade Reflection from Gemini */}
            {selectedTrade.reflection ? (
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider font-mono flex items-center gap-1.5">
                  <Award className="w-4 h-4" />
                  <span>Gemini Post-Trade Evaluation</span>
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-900/40 space-y-1">
                    <span className="font-bold text-emerald-400 block font-mono">What Worked:</span>
                    <p className="text-slate-300">{selectedTrade.reflection.whatWasRight}</p>
                  </div>

                  <div className="p-3 rounded-xl bg-rose-950/20 border border-rose-900/40 space-y-1">
                    <span className="font-bold text-rose-400 block font-mono">What Went Wrong / Misleading:</span>
                    <p className="text-slate-300">{selectedTrade.reflection.whatWasWrong}</p>
                  </div>
                </div>

                {/* Distilled Rule for Strategy Memory */}
                <div className="p-3.5 rounded-xl bg-gradient-to-r from-sky-950/40 to-indigo-950/40 border border-sky-800/40 space-y-1">
                  <span className="font-bold text-sky-400 text-xs uppercase tracking-wider block font-mono">
                    🧠 Distilled Strategy Memory Lesson:
                  </span>
                  <p className="text-sm font-semibold text-slate-100 font-sans">
                    "{selectedTrade.reflection.concreteLesson}"
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Regime: {selectedTrade.reflection.marketRegimeAtTrade} • Adjustment: {selectedTrade.reflection.suggestedRuleAdjustment}
                  </p>
                </div>
              </div>
            ) : (
              <div className="text-center py-6 text-slate-500 text-xs font-mono">
                No automated reflection recorded for this trade yet.
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setSelectedTrade(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-mono font-bold"
              >
                Close Review
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
