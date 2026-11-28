import React from 'react';
import {
  PieChart,
  Shield,
  Activity,
  Layers,
  ArrowUpRight,
  ArrowDownRight,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Percent,
  DollarSign,
  TrendingUp,
} from 'lucide-react';
import {
  Position,
  TargetAllocation,
  PortfolioPlan,
  CorrelationMatrix,
  RiskConfig,
} from '../types/trading';
import { HARD_GUARDRAILS, calculatePortfolioHeat } from '../utils/portfolioMath';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface PortfolioViewProps {
  balance: number;
  equity: number;
  positions: Position[];
  targetAllocations: TargetAllocation[];
  portfolioPlan: PortfolioPlan | null;
  correlationMatrix: CorrelationMatrix | null;
  riskConfig: RiskConfig;
  livePrices: Record<string, number>;
  onClosePosition: (id: string) => void;
  language: Language;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
  balance,
  equity,
  positions,
  targetAllocations,
  portfolioPlan,
  correlationMatrix,
  riskConfig,
  livePrices,
  onClosePosition,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const currentHeat = calculatePortfolioHeat(positions, equity);

  // Compute current actual asset breakdown
  const actualHoldings: { asset: string; amountUsd: number; percent: number; role: string }[] = [];

  // Cash Reserve
  actualHoldings.push({
    asset: 'USDT',
    amountUsd: balance,
    percent: equity > 0 ? Number(((balance / equity) * 100).toFixed(1)) : 100,
    role: 'RESERVE',
  });

  positions.forEach((pos) => {
    const curPrice = livePrices[pos.symbol] || pos.currentPrice;
    const valueUsd = pos.amount * curPrice;
    const asset = pos.symbol.replace('USDT', '');
    const pct = equity > 0 ? Number(((valueUsd / equity) * 100).toFixed(1)) : 0;
    actualHoldings.push({
      asset,
      amountUsd: valueUsd,
      percent: pct,
      role: asset === 'BTC' || asset === 'ETH' ? 'CORE' : 'SWING',
    });
  });

  // Color mapping for assets
  const ASSET_COLORS: Record<string, string> = {
    USDT: '#10b981', // emerald
    BTC: '#f59e0b', // amber
    ETH: '#6366f1', // indigo
    SOL: '#8b5cf6', // purple
    BNB: '#eab308', // yellow
    XRP: '#06b6d4', // cyan
    DOGE: '#d97706',
    ADA: '#3b82f6',
    AVAX: '#ef4444',
  };

  const getAssetColor = (asset: string) => ASSET_COLORS[asset] || '#a855f7';

  return (
    <div className="space-y-6">
      {/* Top Stat Row: Heat Gauge & Allocations Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Total Equity Card */}
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-neutral-400 text-xs font-mono uppercase tracking-wider mb-2">
            <span>{t.totalEquity}</span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-neutral-100">
            ${equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-neutral-400 mt-2 flex items-center justify-between">
            <span>USDT Cash Reserve:</span>
            <span className="font-mono text-emerald-400 font-medium">
              ${balance.toLocaleString('en-US', { minimumFractionDigits: 2 })} (
              {equity > 0 ? ((balance / equity) * 100).toFixed(1) : 100}%)
            </span>
          </div>
        </div>

        {/* Portfolio Heat Gauge */}
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm md:col-span-2">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center space-x-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <span className="text-neutral-400 text-xs font-mono uppercase tracking-wider">
                {t.portfolioHeat}
              </span>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 text-neutral-300">
              Hard Cap: {HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT}%
            </span>
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <div className="flex items-baseline space-x-2">
              <span
                className={`text-2xl font-bold font-mono ${
                  currentHeat > 4.5
                    ? 'text-red-400'
                    : currentHeat > 3.0
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {currentHeat}%
              </span>
              <span className="text-xs text-neutral-400 font-mono">open risk</span>
            </div>
            <span className="text-xs font-mono text-neutral-400">
              ${((currentHeat / 100) * equity).toFixed(2)} at risk if all stops trigger
            </span>
          </div>

          {/* Heat Progress Bar */}
          <div className="w-full bg-neutral-950 rounded-full h-2.5 overflow-hidden border border-neutral-800 relative">
            <div
              className={`h-full transition-all duration-500 rounded-full ${
                currentHeat > 4.5
                  ? 'bg-red-500'
                  : currentHeat > 3.0
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
              style={{
                width: `${Math.min(100, (currentHeat / HARD_GUARDRAILS.MAX_PORTFOLIO_HEAT_PERCENT) * 100)}%`,
              }}
            />
            {/* 6% limit marker */}
            <div className="absolute right-0 top-0 bottom-0 w-0.5 bg-red-400/80" />
          </div>
        </div>

        {/* Risk Limits Badge */}
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-neutral-400 text-xs font-mono uppercase tracking-wider mb-2">
            <span>Hard Guardrails</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <div className="space-y-1.5 text-xs font-mono">
            <div className="flex justify-between text-neutral-300">
              <span className="text-neutral-500">Max Risk / Trade:</span>
              <span className="text-emerald-400 font-semibold">&le; 2.0%</span>
            </div>
            <div className="flex justify-between text-neutral-300">
              <span className="text-neutral-500">Max Altcoin Size:</span>
              <span className="text-cyan-400 font-semibold">&le; 25.0%</span>
            </div>
            <div className="flex justify-between text-neutral-300">
              <span className="text-neutral-500">Max BTC Size:</span>
              <span className="text-amber-400 font-semibold">&le; 40.0%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Middle Row: Allocation Comparison Donut & Holdings */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Allocation Breakdown (Target vs Current) */}
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-2">
                <PieChart className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-neutral-200">
                  {t.targetAllocation} vs {t.currentAllocation}
                </h3>
              </div>
              <span className="text-xs font-mono text-neutral-400">
                Regime: <span className="text-cyan-400">{portfolioPlan?.marketRegimeView || 'CHOP'}</span>
              </span>
            </div>

            {/* Visual Allocation Stack Bar */}
            <div className="space-y-4">
              <div>
                <div className="text-xs font-mono text-neutral-400 mb-1.5 flex justify-between">
                  <span>Current Actual Breakdown</span>
                  <span>100%</span>
                </div>
                <div className="w-full h-4 bg-neutral-950 rounded-lg overflow-hidden flex border border-neutral-800">
                  {actualHoldings.map((h, i) => (
                    <div
                      key={i}
                      className="h-full relative group transition-all"
                      style={{
                        width: `${Math.max(2, h.percent)}%`,
                        backgroundColor: getAssetColor(h.asset),
                      }}
                      title={`${h.asset}: ${h.percent}% ($${h.amountUsd.toFixed(0)})`}
                    />
                  ))}
                </div>
              </div>

              {/* Target Breakdown Bar from Portfolio Plan */}
              {targetAllocations.length > 0 && (
                <div>
                  <div className="text-xs font-mono text-neutral-400 mb-1.5 flex justify-between">
                    <span>Trader PM Target Plan</span>
                    <span>100%</span>
                  </div>
                  <div className="w-full h-4 bg-neutral-950 rounded-lg overflow-hidden flex border border-neutral-800">
                    {targetAllocations.map((tItem, i) => (
                      <div
                        key={i}
                        className="h-full relative group transition-all opacity-80"
                        style={{
                          width: `${Math.max(2, tItem.targetPercent)}%`,
                          backgroundColor: getAssetColor(tItem.asset),
                        }}
                        title={`Target ${tItem.asset}: ${tItem.targetPercent}%`}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Allocation List Table */}
            <div className="mt-6 space-y-2.5">
              {actualHoldings.map((h, i) => {
                const target = targetAllocations.find((a) => a.asset === h.asset);
                const drift = target ? h.percent - target.targetPercent : 0;
                return (
                  <div
                    key={i}
                    className="flex items-center justify-between p-2.5 bg-neutral-950/60 rounded-lg border border-neutral-800/80 text-xs font-mono"
                  >
                    <div className="flex items-center space-x-2.5">
                      <div
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: getAssetColor(h.asset) }}
                      />
                      <span className="font-semibold text-neutral-200">{h.asset}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400">
                        {h.role}
                      </span>
                    </div>

                    <div className="flex items-center space-x-4">
                      <div className="text-right">
                        <span className="text-neutral-200 font-semibold">{h.percent}%</span>
                        <span className="text-neutral-500 text-[10px] ml-1">
                          (${((h.amountUsd ?? 0)).toFixed(0)})
                        </span>
                      </div>
                      {target && (
                        <div className="text-right w-16">
                          <span className="text-neutral-400 text-[11px]">
                            tgt {target.targetPercent}%
                          </span>
                          {Math.abs(drift) > 3 && (
                            <span
                              className={`block text-[10px] ${
                                drift > 0 ? 'text-amber-400' : 'text-cyan-400'
                              }`}
                            >
                              {drift > 0 ? `+${(drift ?? 0).toFixed(1)}%` : `${(drift ?? 0).toFixed(1)}%`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {portfolioPlan?.rebalanceReasoning && (
            <div className="mt-4 p-3 bg-neutral-950/80 rounded-lg border border-neutral-800 text-xs text-neutral-300">
              <div className="text-[10px] font-mono uppercase text-indigo-400 font-semibold mb-1">
                Portfolio Manager Rationale:
              </div>
              <p className="line-clamp-3 leading-relaxed">{portfolioPlan.rebalanceReasoning}</p>
            </div>
          )}
        </div>

        {/* Holdings & Open Positions */}
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center space-x-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-neutral-200">{t.activePositions}</h3>
              <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {positions.length} Active
              </span>
            </div>
          </div>

          {positions.length === 0 ? (
            <div className="p-8 text-center bg-neutral-950/40 rounded-xl border border-neutral-800/80 text-neutral-400 text-xs font-mono">
              <Shield className="w-8 h-8 text-neutral-600 mx-auto mb-3" />
              <p>{t.noActivePositions}</p>
              <p className="text-[11px] text-neutral-500 mt-1">
                The Portfolio Manager deploys capital only when multi-timeframe confluence and 1:2 R:R agree.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-neutral-800 text-neutral-400 text-[11px]">
                    <th className="pb-2.5 font-medium">{t.symbol}</th>
                    <th className="pb-2.5 font-medium">{t.side}</th>
                    <th className="pb-2.5 font-medium">Size (USD)</th>
                    <th className="pb-2.5 font-medium">{t.entryPrice}</th>
                    <th className="pb-2.5 font-medium">{t.currentPrice}</th>
                    <th className="pb-2.5 font-medium">{t.stopLoss}</th>
                    <th className="pb-2.5 font-medium">{t.takeProfit}</th>
                    <th className="pb-2.5 font-medium">{t.openPositionsPnl}</th>
                    <th className="pb-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-850">
                  {positions.map((pos) => {
                    const curPrice = livePrices[pos.symbol] || pos.currentPrice;
                    const isProfitable = pos.unrealizedPnl >= 0;
                    return (
                      <tr key={pos.id} className="hover:bg-neutral-800/40 transition-colors">
                        <td className="py-3">
                          <span className="font-bold text-neutral-100">{pos.symbol}</span>
                          <span className="block text-[10px] text-neutral-500">{pos.setupType}</span>
                        </td>
                        <td className="py-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              pos.side === 'LONG'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : 'bg-red-500/10 text-red-400 border border-red-500/20'
                            }`}
                          >
                            {pos.side}
                          </span>
                        </td>
                        <td className="py-3 font-semibold text-neutral-200">
                          ${pos.sizeUsd.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                          <span className="block text-[10px] text-neutral-500">
                            {(pos.amount ?? 0).toFixed(4)}
                          </span>
                        </td>
                        <td className="py-3 text-neutral-300">${(pos.entryPrice ?? 0).toLocaleString()}</td>
                        <td className="py-3 text-neutral-100 font-semibold">
                          ${(curPrice ?? 0).toLocaleString()}
                        </td>
                        <td className="py-3 text-red-400">
                          ${(pos.stopLoss ?? 0).toLocaleString()}
                          {pos.isTrailing && (
                            <span className="block text-[9px] text-cyan-400">Trailing</span>
                          )}
                        </td>
                        <td className="py-3 text-emerald-400">
                          ${(pos.takeProfit1 ?? 0).toLocaleString()}
                          <span className="block text-[9px] text-neutral-500">
                            TP2: ${(pos.takeProfit2 ?? 0).toLocaleString()}
                          </span>
                        </td>
                        <td className="py-3">
                          <div
                            className={`flex items-center space-x-1 font-bold ${
                              isProfitable ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {isProfitable ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isProfitable ? '+' : ''}${(pos.unrealizedPnl ?? 0).toFixed(2)}
                            </span>
                            <span className="text-[10px] font-normal opacity-80">
                              ({(pos.unrealizedPnlPercent ?? 0).toFixed(2)}%)
                            </span>
                          </div>
                        </td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => onClosePosition(pos.id)}
                            className="px-2.5 py-1 text-[11px] bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded transition-colors"
                          >
                            Close
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Correlation Heatmap Matrix */}
      <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center space-x-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-neutral-200">{t.correlationHeatmap}</h3>
          </div>
          <div className="flex items-center space-x-4 text-xs font-mono text-neutral-400">
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded bg-emerald-500/30 border border-emerald-500/60" />
              <span>Low (&lt; 0.50 Diversified)</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded bg-amber-500/30 border border-amber-500/60" />
              <span>Moderate (0.50 - 0.75)</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-3 h-3 rounded bg-red-500/40 border border-red-500/70" />
              <span>High (&gt; 0.75 Correlation Stack Warning)</span>
            </span>
          </div>
        </div>

        {correlationMatrix && correlationMatrix.symbols.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-center text-xs font-mono">
              <thead>
                <tr>
                  <th className="p-2 text-left text-neutral-400 font-semibold border-b border-neutral-800">
                    Pair
                  </th>
                  {correlationMatrix.symbols.map((sym, idx) => (
                    <th
                      key={idx}
                      className="p-2 text-neutral-300 font-semibold border-b border-neutral-800 text-[11px]"
                    >
                      {sym.replace('USDT', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {correlationMatrix.symbols.map((rowSym, rIdx) => (
                  <tr key={rIdx} className="border-b border-neutral-850">
                    <td className="p-2 text-left font-bold text-neutral-200 text-[11px]">
                      {rowSym.replace('USDT', '')}
                    </td>
                    {correlationMatrix.symbols.map((colSym, cIdx) => {
                      const corr = correlationMatrix.matrix[rIdx]?.[cIdx] ?? 0;
                      const isSelf = rIdx === cIdx;
                      let bgClass = 'bg-neutral-950 text-neutral-500';
                      if (!isSelf) {
                        if (corr >= 0.75) bgClass = 'bg-red-500/20 text-red-400 font-semibold border border-red-500/30';
                        else if (corr >= 0.5) bgClass = 'bg-amber-500/15 text-amber-300';
                        else if (corr <= 0.2) bgClass = 'bg-emerald-500/15 text-emerald-300';
                        else bgClass = 'bg-neutral-900 text-neutral-300';
                      } else {
                        bgClass = 'bg-neutral-850 text-neutral-400';
                      }

                      return (
                        <td key={cIdx} className="p-1.5">
                          <div className={`py-1 rounded text-[11px] ${bgClass}`}>
                            {isSelf ? '1.00' : corr > 0 ? `+${corr.toFixed(2)}` : corr.toFixed(2)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 text-center text-neutral-500 text-xs font-mono">
            Correlation matrix updates automatically as multi-asset historical candles accumulate.
          </div>
        )}
      </div>
    </div>
  );
};
