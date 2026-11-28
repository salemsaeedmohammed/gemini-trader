import React, { useState } from 'react';
import { ActivityLogEntry } from '../types/trading';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  Filter,
  Layers,
  LineChart,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  logs: ActivityLogEntry[];
  onClearLogs?: () => void;
  onTriggerNow?: () => void;
  isAnalyzing?: boolean;
  language?: Language;
}

export const BotActivityLog: React.FC<Props> = ({ logs, onClearLogs, onTriggerNow, isAnalyzing, language = 'en' }) => {
  const [filterStep, setFilterStep] = useState<string>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filteredLogs = logs.filter((log) => {
    if (filterStep === 'ALL') return true;
    if (filterStep === 'ERRORS' && (log.status === 'ERROR' || log.status === 'WARNING')) return true;
    if (
      filterStep === 'DECISIONS' &&
      (log.step === 'PORTFOLIO_PLAN' ||
        log.step === 'SUPERVISOR_PRE_AUDIT' ||
        log.step === 'EXECUTION' ||
        log.step === 'GEMINI_CALL')
    )
      return true;
    return log.step === filterStep;
  });

  const getStepIcon = (step: ActivityLogEntry['step'], status: ActivityLogEntry['status']) => {
    if (status === 'ERROR') return <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />;
    switch (step) {
      case 'START':
        return <Clock className="w-3.5 h-3.5 text-sky-400" />;
      case 'DATA_FETCH':
        return <Database className="w-3.5 h-3.5 text-indigo-400" />;
      case 'TA_COMPUTE':
        return <LineChart className="w-3.5 h-3.5 text-purple-400" />;
      case 'PORTFOLIO_PLAN':
      case 'GEMINI_CALL':
        return <Cpu className="w-3.5 h-3.5 text-sky-400 animate-pulse" />;
      case 'SUPERVISOR_PRE_AUDIT':
      case 'SUPERVISOR_POST_AUDIT':
        return <ShieldAlert className="w-3.5 h-3.5 text-indigo-400" />;
      case 'RISK_GUARDRAIL':
      case 'RISK_CHECK':
        return <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />;
      case 'EXECUTION':
        return <Zap className="w-3.5 h-3.5 text-amber-400" />;
      case 'CHALLENGER_EVAL':
        return <Layers className="w-3.5 h-3.5 text-cyan-400" />;
      case 'CYCLE_COMPLETE':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
      default:
        return <Activity className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  const getStatusBadge = (status: ActivityLogEntry['status']) => {
    switch (status) {
      case 'SUCCESS':
        return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
      case 'WARNING':
        return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
      case 'ERROR':
        return 'bg-rose-500/10 text-rose-400 border-rose-500/20';
      default:
        return 'bg-slate-800 text-slate-400 border-slate-700';
    }
  };

  return (
    <div className="bg-[#090d16] border border-slate-800/80 rounded-xl overflow-hidden shadow-xl flex flex-col font-mono text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between px-4 py-2.5 bg-slate-900/60 border-b border-slate-800/80 gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-sky-400" />
          <h3 className="font-bold text-slate-100 font-mono text-sm">
            Autonomous Bot Activity Log
          </h3>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/10 text-sky-400 border border-sky-500/20">
            {logs.length} events
          </span>
        </div>

        {/* Filters and Actions */}
        <div className="flex items-center gap-1.5 text-[11px]">
          <div className="flex items-center bg-slate-900 border border-slate-800 p-0.5 rounded-lg">
            <button
              onClick={() => setFilterStep('ALL')}
              className={`px-2 py-0.5 rounded transition-colors ${
                filterStep === 'ALL' ? 'bg-sky-600 text-white font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All
            </button>
            <button
              onClick={() => setFilterStep('DECISIONS')}
              className={`px-2 py-0.5 rounded transition-colors ${
                filterStep === 'DECISIONS' ? 'bg-sky-600 text-white font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Decisions
            </button>
            <button
              onClick={() => setFilterStep('ERRORS')}
              className={`px-2 py-0.5 rounded transition-colors ${
                filterStep === 'ERRORS' ? 'bg-rose-600 text-white font-bold' : 'text-rose-400 hover:text-rose-300'
              }`}
            >
              Alerts
            </button>
          </div>

          {onClearLogs && (
            <button
              onClick={onClearLogs}
              title="Clear activity log"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 border border-slate-700"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Log Feed List */}
      <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/60 p-2 space-y-1">
        {filteredLogs.length === 0 ? (
          <div className="py-8 text-center text-slate-500 text-xs">
            No activity logs recorded yet. Turn bot on or click "Run Analysis Now" to execute cycle #1.
          </div>
        ) : (
          filteredLogs.map((log) => {
            const isExpanded = expandedId === log.id;
            return (
              <div
                key={log.id}
                className="p-2 rounded-lg hover:bg-slate-900/50 transition-colors group cursor-pointer"
                onClick={() => setExpandedId(isExpanded ? null : log.id)}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 truncate">
                    <span className="p-1 rounded bg-slate-900 border border-slate-800 shrink-0">
                      {getStepIcon(log.step, log.status)}
                    </span>
                    <span className="text-slate-500 text-[10px] shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <span className="text-[10px] text-sky-400/90 font-bold shrink-0">
                      [Cycle #{log.cycleNumber}]
                    </span>
                    <span className="font-semibold text-slate-200 text-xs truncate">
                      {log.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9px] font-bold border uppercase ${getStatusBadge(
                        log.status
                      )}`}
                    >
                      {log.status}
                    </span>
                    {log.details && (
                      <span className="text-slate-500 group-hover:text-slate-300">
                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </span>
                    )}
                  </div>
                </div>

                {/* Details Accordion */}
                {isExpanded && log.details && (
                  <div className="mt-2 pl-7 text-[11px] text-slate-300 leading-relaxed font-sans bg-slate-950/60 p-2 rounded border border-slate-800/80">
                    <p className="whitespace-pre-wrap">{log.details}</p>
                    {log.data && (
                      <pre className="mt-1.5 text-[10px] font-mono text-slate-400 bg-slate-900/80 p-2 rounded overflow-x-auto">
                        {JSON.stringify(log.data, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
