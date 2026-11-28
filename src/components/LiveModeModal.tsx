import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldAlert, X, Zap } from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onConfirmLive: () => void;
  paperNetPnl: number;
  language: Language;
}

export const LiveModeModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onConfirmLive,
  paperNetPnl,
  language,
}) => {
  if (!isOpen) return null;
  const t = TRANSLATIONS[language];
  const [hasAcknowledgedNoWithdrawal, setHasAcknowledgedNoWithdrawal] = useState(false);
  const [hasAcknowledgedRisk, setHasAcknowledgedRisk] = useState(false);

  const isPaperProfitable = paperNetPnl > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in">
      <div className="bg-[#0b0e14] border-2 border-amber-500/80 rounded-2xl max-w-lg w-full p-6 shadow-2xl shadow-amber-950/50 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center">
              <Zap className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <h3 className="text-base font-black text-amber-400 font-mono">
                SWITCH TO LIVE BINANCE EXECUTION
              </h3>
              <p className="text-xs text-slate-400">Real Capital & Exchange Trading Safeguards</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded bg-slate-800 text-slate-400 hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Paper Validation Status */}
        <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1 text-xs font-mono">
          <div className="flex justify-between items-center">
            <span className="text-slate-400">Paper Trading Validation:</span>
            <span className={`font-bold ${isPaperProfitable ? 'text-emerald-400' : 'text-amber-400'}`}>
              {isPaperProfitable ? 'PASSED (Profitable)' : 'IN PROGRESS'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500">
            Paper PnL: <strong className={paperNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {paperNetPnl >= 0 ? '+' : ''}${paperNetPnl.toFixed(2)}
            </strong>
          </div>
        </div>

        {/* Warnings & Checkboxes */}
        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-rose-950/20 border border-rose-900/40 text-rose-300 space-y-1 font-sans">
            <span className="font-bold block text-rose-400 font-mono">
              CRITICAL API SECURITY RULE:
            </span>
            <p>
              Under no circumstances should you ever enable "Enable Withdrawals" on your Binance API Key. Gemini Trader only needs Spot Trading permissions.
            </p>
          </div>

          <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={hasAcknowledgedNoWithdrawal}
              onChange={(e) => setHasAcknowledgedNoWithdrawal(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-amber-500 rounded"
            />
            <span className="text-slate-300 font-sans leading-tight">
              I certify that my Binance API key has <strong>WITHDRAWALS DISABLED</strong> and only has Spot Trading permissions enabled.
            </span>
          </label>

          <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={hasAcknowledgedRisk}
              onChange={(e) => setHasAcknowledgedRisk(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-amber-500 rounded"
            />
            <span className="text-slate-300 font-sans leading-tight">
              I acknowledge that cryptocurrency trading carries risk of financial loss. Autonomous orders will be executed on Binance according to the active strategy guardrails.
            </span>
          </label>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono font-semibold"
          >
            Stay in Paper Mode
          </button>

          <button
            onClick={() => {
              onConfirmLive();
              onClose();
            }}
            disabled={!hasAcknowledgedNoWithdrawal || !hasAcknowledgedRisk}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 disabled:opacity-40 text-white text-xs font-mono font-black shadow-lg transition-all flex items-center gap-2"
          >
            <Lock className="w-4 h-4" />
            <span>Enable Live Trading Mode</span>
          </button>
        </div>
      </div>
    </div>
  );
};
