import React from 'react';
import { AlertOctagon, AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { Position } from '../types/trading';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  positions: Position[];
  language: Language;
}

export const KillSwitchModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onConfirm,
  positions,
  language,
}) => {
  if (!isOpen) return null;
  const t = TRANSLATIONS[language];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in">
      <div className="bg-[#0f0709] border-2 border-rose-600 rounded-2xl max-w-lg w-full p-6 shadow-2xl shadow-rose-950/60 space-y-4">
        {/* Warning Icon & Title */}
        <div className="flex items-center gap-3 pb-3 border-b border-rose-900/50">
          <div className="w-12 h-12 rounded-xl bg-rose-600/20 text-rose-500 border border-rose-500/40 flex items-center justify-center">
            <AlertOctagon className="w-7 h-7 animate-bounce" />
          </div>
          <div>
            <h3 className="text-base font-black text-rose-400 font-mono tracking-tight">
              {t.killSwitchConfirmTitle}
            </h3>
            <p className="text-xs text-rose-300/80">
              Immediate autonomous liquidation & bot shutdown
            </p>
          </div>
        </div>

        {/* Warning Body */}
        <div className="text-xs text-slate-300 leading-relaxed font-sans space-y-2 bg-rose-950/20 p-3.5 rounded-xl border border-rose-900/40">
          <p className="font-semibold text-rose-300">{t.killSwitchWarning}</p>
          <p>
            Positions to be closed immediately at market:{' '}
            <strong className="text-slate-100">{positions.length} position(s)</strong>
          </p>
          {positions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1 font-mono text-[11px]">
              {positions.map((p) => (
                <span
                  key={p.id}
                  className="px-2 py-0.5 rounded bg-rose-900/40 text-rose-300 border border-rose-800"
                >
                  {p.symbol} ({p.side}) : PnL ${p.unrealizedPnl.toFixed(2)}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono font-semibold"
          >
            {t.cancel}
          </button>

          <button
            onClick={onConfirm}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 text-white text-xs font-mono font-black shadow-lg shadow-rose-900/50 flex items-center gap-1.5"
          >
            <AlertTriangle className="w-4 h-4" />
            <span>{t.confirmKillSwitch}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
