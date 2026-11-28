import React from 'react';
import {
  Activity,
  AlertOctagon,
  Bot,
  BrainCircuit,
  CandlestickChart as ChartIcon,
  Clock,
  Compass,
  Cpu,
  Flame,
  FlaskConical,
  Globe,
  History,
  LayoutDashboard,
  Pause,
  PieChart,
  Play,
  RotateCcw,
  Settings,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { BotStatus, TradingMode } from '../types/trading';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  tradingMode: TradingMode;
  setTradingMode: (mode: TradingMode) => void;
  botStatus: BotStatus;
  setBotStatus: (status: BotStatus) => void;
  equity: number;
  todayPnl: number;
  todayPnlPercent: number;
  nextCycleSec: number;
  onTriggerNow: () => void;
  isTriggering: boolean;
  onOpenKillSwitch: () => void;
  onOpenLiveModeModal: () => void;
  dataSource: string;
  language: Language;
  setLanguage: (lang: Language) => void;
  isRtl: boolean;
}

export const Header: React.FC<Props> = ({
  currentTab,
  setCurrentTab,
  tradingMode,
  setTradingMode,
  botStatus,
  setBotStatus,
  equity,
  todayPnl,
  todayPnlPercent,
  nextCycleSec,
  onTriggerNow,
  isTriggering,
  onOpenKillSwitch,
  onOpenLiveModeModal,
  dataSource,
  language,
  setLanguage,
  isRtl,
}) => {
  const t = TRANSLATIONS[language];

  const formatSec = (total: number) => {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const navItems = [
    { id: 'dashboard', label: t.dashboard, icon: LayoutDashboard },
    { id: 'portfolio', label: t.portfolio, icon: PieChart },
    { id: 'market', label: t.market, icon: ChartIcon },
    { id: 'brain', label: t.aiBrain, icon: BrainCircuit, badge: 'Team' },
    { id: 'supervisor', label: t.supervisor, icon: ShieldAlert, badge: 'CIO' },
    { id: 'journal', label: t.journal, icon: History },
    { id: 'evolution', label: t.evolution, icon: Compass },
    { id: 'experiments', label: t.experiments, icon: FlaskConical, badge: 'Lab' },
    { id: 'backtest', label: t.backtest, icon: Activity },
    { id: 'settings', label: t.settings, icon: Settings },
  ];

  return (
    <header className="sticky top-0 z-40 bg-[#070a11]/95 backdrop-blur-md border-b border-slate-800/80 select-none">
      {/* Top Banner Row */}
      <div className="max-w-[1920px] mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Logo and Brand */}
        <div className="flex items-center gap-3">
          <div className="relative flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-tr from-sky-600 via-indigo-600 to-emerald-500 shadow-lg shadow-sky-500/20 text-white font-black text-lg">
            <Cpu className="w-5 h-5 text-white animate-pulse" />
            <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#070a11]"></div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-base sm:text-lg tracking-tight bg-gradient-to-r from-slate-100 via-sky-100 to-slate-300 bg-clip-text text-transparent">
                {t.appName}
              </span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">
                PRO AI
              </span>
            </div>
            <p className="text-[10px] text-slate-400 hidden sm:block -mt-0.5">
              {t.tagline}
            </p>
          </div>
        </div>

        {/* Live Metrics: Equity & PnL */}
        <div className="flex items-center gap-3 sm:gap-5 bg-slate-900/60 border border-slate-800/80 px-3.5 py-1.5 rounded-xl font-mono">
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-semibold">{t.totalEquity}</div>
            <div className="text-sm sm:text-base font-bold text-slate-100">
              ${equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>

          <div className="w-[1px] h-6 bg-slate-800"></div>

          <div>
            <div className="text-[10px] text-slate-500 uppercase font-semibold">{t.todayPnl}</div>
            <div
              className={`text-sm sm:text-base font-bold flex items-center gap-1 ${
                todayPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              <span>{todayPnl >= 0 ? '+' : ''}${todayPnl.toFixed(2)}</span>
              <span className="text-[11px] font-medium opacity-80">
                ({todayPnlPercent >= 0 ? '+' : ''}{todayPnlPercent.toFixed(2)}%)
              </span>
            </div>
          </div>

          <div className="w-[1px] h-6 bg-slate-800 hidden md:block"></div>

          {/* Visible Data Source Badge */}
          <div className="hidden md:flex flex-col">
            <span className="text-[10px] text-slate-500 uppercase font-semibold">Data Source</span>
            <div className="flex items-center gap-1.5 text-xs text-slate-200 font-bold">
              <span className={`w-2 h-2 rounded-full ${dataSource.includes('Connecting') ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`}></span>
              <span>{dataSource}</span>
            </div>
          </div>
        </div>

        {/* Action Controls & Kill Switch */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Mode Selector */}
          <div className="flex items-center bg-slate-900 border border-slate-800 p-0.5 rounded-lg text-xs font-mono">
            <button
              onClick={() => setTradingMode('PAPER')}
              className={`px-2.5 py-1 rounded font-semibold transition-all ${
                tradingMode === 'PAPER'
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.paperMode}
            </button>
            <button
              onClick={() => setTradingMode('BACKTEST')}
              className={`px-2.5 py-1 rounded font-semibold transition-all ${
                tradingMode === 'BACKTEST'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.backtestMode}
            </button>
            <button
              onClick={onOpenLiveModeModal}
              className={`px-2.5 py-1 rounded font-semibold transition-all flex items-center gap-1 ${
                tradingMode === 'LIVE'
                  ? 'bg-emerald-600 text-white shadow animate-pulse'
                  : 'text-amber-400 hover:text-amber-300'
              }`}
            >
              <Zap className="w-3 h-3" />
              {t.liveMode}
            </button>
          </div>

          {/* Bot State Button */}
          <button
            onClick={() => setBotStatus(botStatus === 'RUNNING' ? 'PAUSED' : 'RUNNING')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors ${
              botStatus === 'RUNNING'
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                : 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
            }`}
          >
            {botStatus === 'RUNNING' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                <span>{t.botRunning}</span>
                <Pause className="w-3 h-3 ml-1" />
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                <span>{t.botPaused}</span>
                <Play className="w-3 h-3 ml-1" />
              </>
            )}
          </button>

          {/* Prominent Run Analysis Now Button + Countdown */}
          <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 px-2.5 py-1 rounded-xl text-xs font-mono">
            <div className="flex items-center gap-1 text-slate-300">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span className="font-bold">{formatSec(nextCycleSec)}</span>
            </div>
            <button
              onClick={onTriggerNow}
              disabled={isTriggering}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold transition-all shadow-md disabled:opacity-50 text-[11px]"
            >
              <RotateCcw className={`w-3 h-3 ${isTriggering ? 'animate-spin' : ''}`} />
              <span>{isTriggering ? 'Analyzing...' : 'Run Now'}</span>
            </button>
          </div>

          {/* KILL SWITCH (Emergency button) */}
          <button
            onClick={onOpenKillSwitch}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-rose-600 via-red-600 to-rose-700 hover:from-rose-500 hover:to-red-600 text-white font-mono font-bold text-xs shadow-lg shadow-rose-900/40 border border-rose-400/30 active:scale-95 transition-all group"
          >
            <AlertOctagon className="w-4 h-4 text-rose-200 group-hover:rotate-12 transition-transform" />
            <span className="tracking-wide">{t.killSwitch}</span>
          </button>

          {/* Language Toggle */}
          <button
            onClick={() => setLanguage(language === 'en' ? 'ar' : 'en')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-mono"
            title="Toggle Language / تغيير اللغة"
          >
            <Globe className="w-3.5 h-3.5 text-sky-400" />
            <span>{language === 'en' ? 'العربية' : 'English'}</span>
          </button>
        </div>
      </div>

      {/* Navigation Bar */}
      <nav className="max-w-[1920px] mx-auto px-3 sm:px-5 flex items-center space-x-1 sm:space-x-2 border-t border-slate-800/50 overflow-x-auto py-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setCurrentTab(item.id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap ${
                isActive
                  ? 'bg-slate-800 text-sky-400 font-semibold shadow-inner border border-slate-700/60'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <Icon className={`w-4 h-4 ${isActive ? 'text-sky-400' : 'text-slate-400'}`} />
              <span>{item.label}</span>
              {item.badge && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                    isActive
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
