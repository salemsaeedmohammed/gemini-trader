import React from 'react';
import { ExternalLink, Globe, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { MarketIntelligenceReport } from '../types/trading';

interface Props {
  report: MarketIntelligenceReport | null;
  isRefreshing: boolean;
  onRefresh: () => void;
}

function fmtUtc(ms: number | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export const MarketIntelligencePanel: React.FC<Props> = ({
  report,
  isRefreshing,
  onRefresh,
}) => {
  const riskScore = report?.riskScore ?? 0;
  const sentimentLabel = report?.sentimentLabel || 'LOW_RISK';
  const riskAction = report?.riskAction || 'NORMAL';

  const sentimentColor =
    sentimentLabel === 'CRITICAL'
      ? 'text-rose-400'
      : sentimentLabel === 'HIGH_RISK'
      ? 'text-rose-300'
      : sentimentLabel === 'ELEVATED'
      ? 'text-amber-400'
      : 'text-emerald-400';

  const actionColor =
    riskAction === 'BLOCK_NEW_ENTRIES'
      ? 'text-rose-400'
      : riskAction === 'REDUCE_SIZE_50' || riskAction === 'TIGHTEN_STOPS'
      ? 'text-amber-400'
      : 'text-emerald-400';

  const borderTone =
    riskAction === 'BLOCK_NEW_ENTRIES'
      ? 'border-rose-500/40'
      : riskAction === 'REDUCE_SIZE_50' || riskAction === 'TIGHTEN_STOPS'
      ? 'border-amber-500/40'
      : 'border-slate-800';

  return (
    <section className={`bg-[#090d16] border ${borderTone} rounded-xl p-5 space-y-4`}>
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
            {riskAction === 'NORMAL' ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-400" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-100">
                Market-Intelligence Agent
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Risk-Reduction Only · 4h Gemini Search Grounding
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
              <span>Model: {report?.modelUsed || 'gemini-4-hydrogen'}</span>
              <span aria-hidden="true">·</span>
              <span>Last check: {fmtUtc(report?.timestamp)}</span>
              <span aria-hidden="true">·</span>
              <span>Next 4h check: {fmtUtc(report?.nextScheduledAt)}</span>
            </div>
          </div>
        </div>

        <button
          onClick={onRefresh}
          disabled={isRefreshing}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>{isRefreshing ? 'Refreshing Intel...' : 'Refresh Intel'}</span>
        </button>
      </div>

      {!report ? (
        <div className="py-6 text-center space-y-2.5 border border-dashed border-slate-800 rounded-lg">
          <p className="text-xs font-mono text-slate-400">
            Market intelligence scan has not completed yet. Run an on-demand Gemini Search Grounding check to scan macro events, ETF flows, crypto news, and exchange/depeg risks.
          </p>
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRefreshing ? 'Scanning Live Web...' : 'Run Market-Intelligence Scan'}
          </button>
        </div>
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 py-2 border-b border-slate-800/70 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-slate-500 uppercase">Event Risk Score</div>
              <div className={`text-lg font-bold ${sentimentColor}`}>
                {riskScore} / 100
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 uppercase">Sentiment Classification</div>
              <div className={`text-sm font-bold mt-0.5 ${sentimentColor}`}>
                {sentimentLabel.replace(/_/g, ' ')}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 uppercase">Active Guardrail Action</div>
              <div className={`text-sm font-bold mt-0.5 ${actionColor}`}>
                {riskAction.replace(/_/g, ' ')}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 uppercase">Position Size Multiplier</div>
              <div className="text-sm font-bold text-slate-100 mt-0.5">
                {((report.sizeMultiplier ?? 1) * 100).toFixed(0)}%{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  {report.blockNewEntries
                    ? '(New entries paused)'
                    : report.tightenStops
                    ? '(Stops tightened)'
                    : '(Capped at 1.0x)'}
                </span>
              </div>
            </div>
          </div>

          {/* Executive Summary */}
          <div className="text-xs text-slate-200 leading-relaxed bg-slate-950/60 border border-slate-800/80 rounded-lg px-3.5 py-2.5">
            {report.summary}
            {report.error && (
              <span className="block mt-1 font-mono text-[11px] text-amber-400">
                Note: {report.error}
              </span>
            )}
          </div>

          {/* 4-Column Risk Signal Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-1 text-xs">
            <div className="space-y-1.5 border-t border-slate-800/70 pt-2.5">
              <div className="text-[11px] font-mono font-semibold text-slate-400 uppercase">
                Macro Events
              </div>
              {report.macroEvents?.length > 0 ? (
                <ul className="space-y-1 text-slate-300 leading-snug">
                  {report.macroEvents.slice(0, 3).map((item, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="text-slate-500 shrink-0">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 font-mono text-[11px]">No acute macro catalysts flagged.</p>
              )}
            </div>

            <div className="space-y-1.5 border-t border-slate-800/70 pt-2.5">
              <div className="text-[11px] font-mono font-semibold text-slate-400 uppercase">
                BTC &amp; ETH ETF Flows
              </div>
              {report.etfFlows?.length > 0 ? (
                <ul className="space-y-1 text-slate-300 leading-snug">
                  {report.etfFlows.slice(0, 3).map((item, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="text-slate-500 shrink-0">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 font-mono text-[11px]">No abnormal ETF flow alerts.</p>
              )}
            </div>

            <div className="space-y-1.5 border-t border-slate-800/70 pt-2.5">
              <div className="text-[11px] font-mono font-semibold text-slate-400 uppercase">
                Crypto News
              </div>
              {report.cryptoNews?.length > 0 ? (
                <ul className="space-y-1 text-slate-300 leading-snug">
                  {report.cryptoNews.slice(0, 3).map((item, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="text-slate-500 shrink-0">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 font-mono text-[11px]">No major headlines flagged.</p>
              )}
            </div>

            <div className="space-y-1.5 border-t border-slate-800/70 pt-2.5">
              <div className="text-[11px] font-mono font-semibold text-slate-400 uppercase">
                Exchange &amp; Depeg Risks
              </div>
              {report.exchangeHackRisks?.length > 0 ? (
                <ul className="space-y-1 text-rose-300 leading-snug">
                  {report.exchangeHackRisks.slice(0, 3).map((item, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="text-rose-400 shrink-0">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 font-mono text-[11px]">No active exchange, custody, or depeg incidents detected.</p>
              )}
            </div>
          </div>

          {/* Grounding Sources Footer */}
          <div className="pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
            <span className="font-mono text-slate-500 flex items-center gap-1 shrink-0">
              <Globe className="w-3 h-3" />
              <span>Grounding Sources ({report.sources?.length || 0}):</span>
            </span>
            {report.sources && report.sources.length > 0 ? (
              report.sources.map((src, i) => (
                <a
                  key={i}
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 hover:underline inline-flex items-center gap-1 truncate max-w-[260px]"
                  title={src.uri}
                >
                  <span className="truncate">{src.title || src.uri}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              ))
            ) : (
              <span className="text-slate-500 font-mono">No external search citations returned for this window.</span>
            )}
          </div>
        </>
      )}
    </section>
  );
};
