import React from 'react';
import { OrderBook, PublicTrade } from '../types/trading';

interface Props {
  orderBook: OrderBook;
  trades: PublicTrade[];
  currentPrice: number;
  isRtl?: boolean;
}

export const OrderBookWidget: React.FC<Props> = ({
  orderBook,
  trades,
  currentPrice,
  isRtl = false,
}) => {
  const [activeTab, setActiveTab] = React.useState<'depth' | 'trades'>('depth');

  const highestTotal = Math.max(
    orderBook.bids[orderBook.bids.length - 1]?.total || 1,
    orderBook.asks[orderBook.asks.length - 1]?.total || 1
  );

  const topAsk = orderBook.asks[0]?.price || currentPrice;
  const topBid = orderBook.bids[0]?.price || currentPrice;
  const spread = Math.max(0, topAsk - topBid);
  const spreadPercent = topBid > 0 ? (spread / topBid) * 100 : 0;

  // Imbalance calculation: positive = more bids (buying pressure), negative = more asks (selling pressure)
  const imbalancePercent = Math.round(orderBook.imbalance * 100);

  return (
    <div className="flex flex-col h-full bg-[#090d16] border border-slate-800/80 rounded-xl overflow-hidden shadow-xl text-xs font-mono">
      {/* Tab Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/80 bg-slate-900/40">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('depth')}
            className={`px-2 py-1 rounded text-xs font-semibold transition-colors ${
              activeTab === 'depth'
                ? 'bg-slate-800 text-sky-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Order Book
          </button>
          <button
            onClick={() => setActiveTab('trades')}
            className={`px-2 py-1 rounded text-xs font-semibold transition-colors ${
              activeTab === 'trades'
                ? 'bg-slate-800 text-sky-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Live Trades
          </button>
        </div>

        {/* Order Book Imbalance Badge */}
        <div className="flex items-center gap-1.5 text-[10px]">
          <span className="text-slate-500">Imbalance:</span>
          <span
            className={`px-1.5 py-0.5 rounded font-bold ${
              imbalancePercent > 10
                ? 'bg-emerald-500/20 text-emerald-400'
                : imbalancePercent < -10
                ? 'bg-rose-500/20 text-rose-400'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            {imbalancePercent > 0 ? `+${imbalancePercent}% Bids` : `${imbalancePercent}% Asks`}
          </span>
        </div>
      </div>

      {activeTab === 'depth' ? (
        <div className="flex-1 flex flex-col justify-between p-2 overflow-hidden select-none">
          {/* Header Row */}
          <div className="grid grid-cols-3 text-[10px] text-slate-500 pb-1 border-b border-slate-800/50">
            <span>Price (USDT)</span>
            <span className="text-right">Size</span>
            <span className="text-right">Sum</span>
          </div>

          {/* Asks (Sell Orders - descending red) */}
          <div className="flex flex-col-reverse justify-end overflow-hidden space-y-reverse space-y-0.5 my-1">
            {orderBook.asks.slice(0, 7).map((ask, i) => {
              const depthPercent = Math.min(100, (ask.total / highestTotal) * 100);
              return (
                <div key={'ask_' + i} className="relative grid grid-cols-3 text-[11px] py-0.5 z-0">
                  <div
                    className="absolute inset-y-0 right-0 bg-rose-500/10 pointer-events-none -z-10 rounded-sm"
                    style={{ width: `${depthPercent}%` }}
                  />
                  <span className="text-rose-400 font-medium">{ask.price.toFixed(2)}</span>
                  <span className="text-right text-slate-300">{ask.amount.toFixed(4)}</span>
                  <span className="text-right text-slate-500">{ask.total.toFixed(3)}</span>
                </div>
              );
            })}
          </div>

          {/* Current Mid-Market Spread & Price */}
          <div className="py-1.5 px-2 my-1 bg-slate-900/80 rounded border border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-100 font-mono">
                ${currentPrice ? currentPrice.toFixed(2) : topBid.toFixed(2)}
              </span>
              <span className="text-[10px] text-slate-500">
                Spread: ${spread.toFixed(2)} ({spreadPercent.toFixed(3)}%)
              </span>
            </div>
            {/* Visual Balance Bar */}
            <div className="w-16 h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
              <div
                className="bg-emerald-500 h-full"
                style={{ width: `${Math.max(10, Math.min(90, 50 + imbalancePercent / 2))}%` }}
              />
              <div className="bg-rose-500 h-full flex-1" />
            </div>
          </div>

          {/* Bids (Buy Orders - ascending green) */}
          <div className="flex flex-col justify-start overflow-hidden space-y-0.5 my-1">
            {orderBook.bids.slice(0, 7).map((bid, i) => {
              const depthPercent = Math.min(100, (bid.total / highestTotal) * 100);
              return (
                <div key={'bid_' + i} className="relative grid grid-cols-3 text-[11px] py-0.5 z-0">
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/10 pointer-events-none -z-10 rounded-sm"
                    style={{ width: `${depthPercent}%` }}
                  />
                  <span className="text-emerald-400 font-medium">{bid.price.toFixed(2)}</span>
                  <span className="text-right text-slate-300">{bid.amount.toFixed(4)}</span>
                  <span className="text-right text-slate-500">{bid.total.toFixed(3)}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Real-time Trades Stream */
        <div className="flex-1 p-2 overflow-y-auto space-y-1">
          <div className="grid grid-cols-3 text-[10px] text-slate-500 pb-1 border-b border-slate-800/50">
            <span>Price</span>
            <span className="text-right">Amount</span>
            <span className="text-right">Time</span>
          </div>
          {trades.slice(0, 15).map((t) => (
            <div key={t.id || Math.random()} className="grid grid-cols-3 text-[11px] py-0.5">
              <span className={t.isBuyerMaker ? 'text-rose-400' : 'text-emerald-400 font-medium'}>
                {t.price.toFixed(2)}
              </span>
              <span className="text-right text-slate-300">{t.amount.toFixed(4)}</span>
              <span className="text-right text-slate-500">
                {new Date(t.time).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </div>
          ))}
          {trades.length === 0 && (
            <div className="text-center py-8 text-slate-500 text-xs">Awaiting live trades...</div>
          )}
        </div>
      )}
    </div>
  );
};
