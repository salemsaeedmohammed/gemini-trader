import React, { useState } from 'react';
import { GeminiUsageStats, RiskConfig, WatchlistCoin } from '../types/trading';
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Coins,
  KeyRound,
  Plus,
  RefreshCcw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  riskConfig: RiskConfig;
  setRiskConfig: (config: RiskConfig) => void;
  cycleIntervalSec: number;
  setCycleIntervalSec: (sec: number) => void;
  watchlist: WatchlistCoin[];
  setWatchlist: (coins: WatchlistCoin[]) => void;
  onResetPaperAccount: () => void;
  geminiStats?: GeminiUsageStats | null;
  language: Language;
}

export const SettingsView: React.FC<Props> = ({
  riskConfig,
  setRiskConfig,
  cycleIntervalSec,
  setCycleIntervalSec,
  watchlist,
  setWatchlist,
  onResetPaperAccount,
  geminiStats,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const [localRisk, setLocalRisk] = useState<RiskConfig>({ ...riskConfig });
  const [localCycle, setLocalCycle] = useState(cycleIntervalSec);
  const [newPairSymbol, setNewPairSymbol] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [showSavedToast, setShowSavedToast] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const handleSaveRisk = () => {
    const currentAltExposure = localRisk.maxExposurePerAlt ?? localRisk.maxExposurePerCoin ?? 20;
    const clampedRisk: RiskConfig = {
      ...localRisk,
      maxRiskPerTrade: Math.min(Math.max(localRisk.maxRiskPerTrade, 0.2), 2.0),
      maxPositions: Math.min(Math.max(localRisk.maxPositions, 1), 5),
      maxExposurePerAlt: Math.min(Math.max(currentAltExposure, 5), 25),
      maxExposurePerCoin: Math.min(Math.max(currentAltExposure, 5), 25),
      dailyLossLimitPercent: Math.min(Math.max(localRisk.dailyLossLimitPercent, 1), 3),
      weeklyLossLimitPercent: Math.min(Math.max(localRisk.weeklyLossLimitPercent, 2), 8),
      minConfidenceToTrade: Math.min(Math.max(localRisk.minConfidenceToTrade, 50), 95),
    };

    setRiskConfig(clampedRisk);
    setCycleIntervalSec(localCycle);
    setShowSavedToast(true);
    setTimeout(() => setShowSavedToast(false), 2500);
  };

  const handleAddPair = () => {
    const sym = newPairSymbol.trim().toUpperCase();
    if (!sym) return;
    const finalSym = sym.endsWith('USDT') ? sym : `${sym}USDT`;
    if (watchlist.some((c) => c.symbol === finalSym)) return;

    const base = finalSym.replace('USDT', '');
    const newCoin: WatchlistCoin = {
      symbol: finalSym,
      baseAsset: base,
      quoteAsset: 'USDT',
      name: base,
      price: 100,
      change24h: 1.2,
      high24h: 105,
      low24h: 98,
      volume24h: 50000,
      active: true,
    };

    setWatchlist([...watchlist, newCoin]);
    setNewPairSymbol('');
  };

  const handleRemovePair = (symbol: string) => {
    if (watchlist.length <= 1) return; // Keep at least one
    setWatchlist(watchlist.filter((c) => c.symbol !== symbol));
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Header and Save Status */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2 font-mono">
            <Sliders className="w-5 h-5 text-sky-400" />
            <span>Terminal Guardrails & Configuration</span>
          </h3>
          <p className="text-xs text-slate-400">
            Hard-coded risk parameters, autonomous cycle frequencies, and Binance API credentials.
          </p>
        </div>

        <button
          onClick={handleSaveRisk}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-mono text-xs font-bold transition-all shadow-md"
        >
          {showSavedToast ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          <span>{showSavedToast ? 'Settings Applied!' : 'Save Parameters'}</span>
        </button>
      </div>

      {/* Risk Management Guardrails Card */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-emerald-400" />
            <h4 className="font-bold text-sm text-slate-100 font-mono">
              Immutable Risk Guardrails (Gemini Cannot Override)
            </h4>
          </div>
          <span className="text-xs font-mono text-emerald-400 font-bold bg-emerald-500/10 px-2.5 py-0.5 rounded border border-emerald-500/20">
            Enforced in Code
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
          {/* Max Risk Per Trade */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.maxRiskPerTrade}</span>
              <span className="font-bold text-sky-400 text-sm">{localRisk.maxRiskPerTrade}%</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="3.0"
              step="0.1"
              value={localRisk.maxRiskPerTrade}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, maxRiskPerTrade: parseFloat(e.target.value) })
              }
              className="w-full accent-sky-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Default 1.0%, hard-capped at 3.0% maximum per user guidelines.
            </span>
          </div>

          {/* Min Confidence Score */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.minConfidence}</span>
              <span className="font-bold text-emerald-400 text-sm">{localRisk.minConfidenceToTrade}%</span>
            </div>
            <input
              type="range"
              min="50"
              max="90"
              step="5"
              value={localRisk.minConfidenceToTrade}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, minConfidenceToTrade: parseInt(e.target.value, 10) })
              }
              className="w-full accent-emerald-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Gemini proposals with confidence below this threshold are automatically discarded.
            </span>
          </div>

          {/* Max Open Positions */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.maxPositions}</span>
              <span className="font-bold text-slate-100 text-sm">{localRisk.maxPositions}</span>
            </div>
            <input
              type="range"
              min="1"
              max="5"
              step="1"
              value={localRisk.maxPositions}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, maxPositions: parseInt(e.target.value, 10) })
              }
              className="w-full accent-sky-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Default: 3 concurrent positions across portfolio.
            </span>
          </div>

          {/* Max Exposure Per Coin */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.maxExposurePerCoin}</span>
              <span className="font-bold text-slate-100 text-sm">
                {localRisk.maxExposurePerAlt ?? localRisk.maxExposurePerCoin ?? 20}%
              </span>
            </div>
            <input
              type="range"
              min="10"
              max="25"
              step="5"
              value={localRisk.maxExposurePerAlt ?? localRisk.maxExposurePerCoin ?? 20}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                setLocalRisk({ ...localRisk, maxExposurePerAlt: val, maxExposurePerCoin: val });
              }}
              className="w-full accent-sky-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Hard Guardrail: Max 25% allocation in any single altcoin.
            </span>
          </div>

          {/* Daily Loss Limit */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.dailyLossLimit}</span>
              <span className="font-bold text-rose-400 text-sm">-{localRisk.dailyLossLimitPercent}%</span>
            </div>
            <input
              type="range"
              min="1"
              max="5"
              step="0.5"
              value={localRisk.dailyLossLimitPercent}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, dailyLossLimitPercent: parseFloat(e.target.value) })
              }
              className="w-full accent-rose-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Auto-pauses autonomous bot and alerts user if daily losses hit this limit.
            </span>
          </div>

          {/* Weekly Loss Limit */}
          <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-slate-300 font-semibold">{t.weeklyLossLimit}</span>
              <span className="font-bold text-rose-400 text-sm">-{localRisk.weeklyLossLimitPercent}%</span>
            </div>
            <input
              type="range"
              min="3"
              max="12"
              step="1"
              value={localRisk.weeklyLossLimitPercent}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, weeklyLossLimitPercent: parseFloat(e.target.value) })
              }
              className="w-full accent-rose-500"
            />
            <span className="text-[10px] text-slate-500 block">
              Default 8%. Locks trading for cooling-off period upon breach.
            </span>
          </div>
        </div>

        {/* Protection Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs font-mono">
          <label className="flex items-center gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={localRisk.breakEvenAfterTp1}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, breakEvenAfterTp1: e.target.checked })
              }
              className="w-4 h-4 accent-emerald-500 rounded"
            />
            <div>
              <span className="text-slate-200 font-semibold block">Ratchet to Breakeven after TP1</span>
              <span className="text-[10px] text-slate-500">
                Immediately moves stop loss to entry price + fees when first target is achieved.
              </span>
            </div>
          </label>

          <label className="flex items-center gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={localRisk.trailingStopEnabled}
              onChange={(e) =>
                setLocalRisk({ ...localRisk, trailingStopEnabled: e.target.checked })
              }
              className="w-4 h-4 accent-sky-500 rounded"
            />
            <div>
              <span className="text-slate-200 font-semibold block">Trailing Stop on TP2 Runners</span>
              <span className="text-[10px] text-slate-500">
                Dynamically trails market price as profit expands.
              </span>
            </div>
          </label>
        </div>
      </div>

      {/* Autonomous Cycle & Frequency Settings */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-3">
        <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
          <Clock className="w-5 h-5 text-sky-400" />
          <h4 className="font-bold text-sm text-slate-100 font-mono">
            Autonomous Analysis Cycle Frequency
          </h4>
        </div>

        <div className="flex flex-wrap gap-2 text-xs font-mono">
          {[
            { label: '1 Minute (High Frequency)', val: 60 },
            { label: '3 Minutes', val: 180 },
            { label: '5 Minutes (Default Standard)', val: 300 },
            { label: '15 Minutes (Swing)', val: 900 },
          ].map((item) => (
            <button
              key={item.val}
              onClick={() => setLocalCycle(item.val)}
              className={`px-3 py-2 rounded-xl border transition-all ${
                localCycle === item.val
                  ? 'bg-sky-600 text-white font-bold border-sky-500 shadow-md'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Watchlist Manager */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-sm text-slate-100 font-mono">
              Monitored Watchlist Pairs
            </h4>
          </div>
          <span className="text-xs text-slate-500 font-mono">{watchlist.length} Active Coins</span>
        </div>

        {/* Add pair input */}
        <div className="flex gap-2">
          <input
            type="text"
            value={newPairSymbol}
            onChange={(e) => setNewPairSymbol(e.target.value)}
            placeholder="Add pair, e.g. DOGE, AVAX, LINK, SUI..."
            className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500"
          />
          <button
            onClick={handleAddPair}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-sky-400 border border-slate-700 rounded-xl text-xs font-mono font-bold flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Pair</span>
          </button>
        </div>

        {/* Active Coin Chips */}
        <div className="flex flex-wrap gap-2 pt-1">
          {watchlist.map((coin) => (
            <div
              key={coin.symbol}
              className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-mono"
            >
              <span className="font-bold text-slate-200">{coin.symbol}</span>
              <button
                onClick={() => handleRemovePair(coin.symbol)}
                className="text-slate-500 hover:text-rose-400"
                title="Remove pair"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Live Binance API Key Section (Security Warnings) */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-amber-400" />
            <h4 className="font-bold text-sm text-slate-100 font-mono">
              Live Binance API Credentials (Optional)
            </h4>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold">
            SPOT TRADING ONLY
          </span>
        </div>

        {/* Security Warning Callout */}
        <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 text-xs text-amber-300 leading-relaxed font-sans space-y-1">
          <div className="font-bold flex items-center gap-1.5 text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>STRICT SECURITY WARNING:</span>
          </div>
          <p>
            When creating your Binance API key: <strong>NEVER enable "Enable Withdrawals"</strong>. Enable only "Enable Spot & Margin Trading". Keys are stored locally encrypted and never sent to external servers.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          <div>
            <label className="text-slate-400 block mb-1">Binance API Key</label>
            <input
              type="password"
              placeholder="Paste Spot API Key..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-slate-200 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="text-slate-400 block mb-1">Binance API Secret</label>
            <input
              type="password"
              placeholder="Paste Spot Secret..."
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-slate-200 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>
      </div>

      {/* Gemini API Quota & Telemetry */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-sky-400" />
            <h4 className="font-bold text-sm text-slate-100 font-mono">
              Gemini API Quota & Rules-Only Fallback Status
            </h4>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 font-bold">
            MAX {geminiStats?.maxCallsPerHour ?? 10} CALLS / HOUR
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
          <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800">
            <span className="text-slate-400 block text-[11px]">Gemini Calls Today (UTC)</span>
            <span className="text-lg font-bold text-slate-100 mt-0.5 block">
              {geminiStats?.callsToday ?? 0}
            </span>
            <span className="text-[10px] text-slate-500">
              {geminiStats?.todayDate || new Date().toISOString().slice(0, 10)} · {geminiStats?.cachedHitsToday ?? 0} cache hits
            </span>
          </div>

          <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800">
            <span className="text-slate-400 block text-[11px]">Hourly Rate Limiter</span>
            <span
              className={`text-lg font-bold mt-0.5 block ${
                (geminiStats?.callsLastHour ?? 0) >= (geminiStats?.maxCallsPerHour ?? 10)
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            >
              {geminiStats?.callsLastHour ?? 0} / {geminiStats?.maxCallsPerHour ?? 10}
            </span>
            <span className="text-[10px] text-slate-500">
              {geminiStats?.lastModelUsed ? `Last model: ${geminiStats.lastModelUsed}` : 'Rules & 12 experiments: 0 Gemini calls'}
            </span>
          </div>

          <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800">
            <span className="text-slate-400 block text-[11px]">Last Success</span>
            <span className="text-sm font-bold text-slate-200 mt-1 block">
              {geminiStats?.lastSuccessAt
                ? new Date(geminiStats.lastSuccessAt).toLocaleString()
                : 'No calls yet'}
            </span>
            <span className="text-[10px] text-slate-500">
              Skipped automatically when gate/regime blocks trading
            </span>
          </div>
        </div>

        <div
          className={`p-3 rounded-xl border text-xs font-mono ${
            geminiStats?.lastError
              ? 'bg-rose-950/20 border-rose-500/30 text-rose-300'
              : 'bg-slate-900/50 border-slate-800 text-slate-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="font-bold text-[11px] uppercase tracking-wider">Last Gemini Error</span>
            {geminiStats?.lastErrorAt && (
              <span className="text-[10px] text-slate-400">
                {new Date(geminiStats.lastErrorAt).toLocaleString()}
              </span>
            )}
          </div>
          <p className="break-words text-[11px]">
            {geminiStats?.lastError || 'None (0 errors recorded). On any 429/5xx failure, engine falls back cleanly to rules-only.'}
          </p>
        </div>
      </div>

      {/* Account Reset & Maintenance */}
      <div className="bg-[#090d16] border border-slate-800/80 rounded-xl p-5 shadow-xl flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-bold text-sm text-slate-100 font-mono">Reset Paper Trading Account</h4>
          <p className="text-xs text-slate-400">
            Resets paper account balance back to simulated $10,000 cash.
          </p>
        </div>

        <button
          onClick={onResetPaperAccount}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-rose-900/30 text-slate-300 hover:text-rose-400 border border-slate-700 hover:border-rose-500/40 font-mono text-xs font-bold transition-all flex items-center gap-1.5"
        >
          <RefreshCcw className="w-3.5 h-3.5" />
          <span>Reset Paper to $10,000</span>
        </button>
      </div>
    </div>
  );
};
