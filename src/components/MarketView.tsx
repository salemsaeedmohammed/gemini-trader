import React, { useState } from 'react';
import {
  Candle,
  IndicatorSet,
  OrderBook,
  Position,
  PublicTrade,
  Timeframe,
  TradeRecord,
  WatchlistCoin,
  RelativeStrengthItem,
  MarketSentiment,
} from '../types/trading';
import { CandlestickChart } from './CandlestickChart';
import { OrderBookWidget } from './OrderBookWidget';
import {
  Activity,
  AlertCircle,
  BarChart2,
  CheckCircle,
  Clock,
  Compass,
  Cpu,
  Flame,
  Layers,
  Search,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Zap,
  Gauge,
  Percent,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface Props {
  symbol: string;
  setSymbol: (symbol: string) => void;
  timeframe: Timeframe;
  setTimeframe: (tf: Timeframe) => void;
  candles: Candle[];
  indicators: IndicatorSet;
  orderBook: OrderBook;
  trades: PublicTrade[];
  currentPrice: number;
  watchlist: WatchlistCoin[];
  relativeStrengthList: RelativeStrengthItem[];
  sentiment: MarketSentiment | null;
  activePositions: Position[];
  tradeRecords: TradeRecord[];
  onTriggerAiAnalysis: () => void;
  isAnalyzing: boolean;
  dataSource?: string;
  language: Language;
}

export const MarketView: React.FC<Props> = ({
  symbol,
  setSymbol,
  timeframe,
  setTimeframe,
  candles,
  indicators,
  orderBook,
  trades,
  currentPrice,
  watchlist,
  relativeStrengthList,
  sentiment,
  activePositions,
  tradeRecords,
  onTriggerAiAnalysis,
  isAnalyzing,
  dataSource,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const timeframes: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'chart' | 'leaderboard' | 'sentiment'>('chart');

  const filteredWatchlist = watchlist.filter(
    (c) =>
      c.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const getRegimeBadge = (regime: string) => {
    switch (regime) {
      case 'TRENDING_BULLISH':
      case 'RISK_ON':
        return { label: 'Risk-On / Trending Bullish', color: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' };
      case 'TRENDING_BEARISH':
      case 'RISK_OFF':
        return { label: 'Risk-Off / Capital Defense', color: 'bg-rose-500/20 text-rose-400 border-rose-500/30' };
      case 'HIGH_VOLATILITY':
        return { label: 'High Volatility', color: 'bg-amber-500/20 text-amber-400 border-amber-500/30' };
      default:
        return { label: 'Chop / Range Bound', color: 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30' };
    }
  };

  const regimeBadge = getRegimeBadge(indicators.regime);

  return (
    <div className="space-y-4">
      {/* Top Bar: Universe Ticker Row & Feed Info */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-neutral-900/90 border border-neutral-800 p-3 rounded-xl backdrop-blur-sm">
        {/* Watchlist Quick Switch Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto py-1 max-w-2xl">
          {filteredWatchlist.slice(0, 8).map((coin) => (
            <button
              key={coin.symbol}
              onClick={() => setSymbol(coin.symbol)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-mono transition-all shrink-0 ${
                symbol === coin.symbol
                  ? 'bg-indigo-600 text-white font-bold shadow-md shadow-indigo-600/30'
                  : 'bg-neutral-950 hover:bg-neutral-800 text-neutral-300 border border-neutral-800'
              }`}
            >
              <span>{coin.baseAsset || coin.symbol.replace('USDT', '')}</span>
              <span
                className={`text-[10px] ${
                  (coin.change24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {(coin.change24h ?? 0) >= 0 ? '+' : ''}
                {(coin.change24h ?? 0).toFixed(1)}%
              </span>
            </button>
          ))}
        </div>

        {/* View Switcher Pills */}
        <div className="flex items-center gap-2">
          {dataSource && (
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 text-[11px] font-mono">
              <span
                className={`w-2 h-2 rounded-full ${
                  dataSource.includes('Connecting') ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
                }`}
              />
              <span className="text-neutral-400">Feed:</span>
              <span className="text-neutral-200 font-bold">{dataSource}</span>
            </div>
          )}

          <div className="flex items-center bg-neutral-950 border border-neutral-800 p-0.5 rounded-lg text-xs font-mono">
            <button
              onClick={() => setActiveTab('chart')}
              className={`px-3 py-1 rounded transition-colors font-semibold ${
                activeTab === 'chart' ? 'bg-neutral-800 text-indigo-400' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Chart & Book
            </button>
            <button
              onClick={() => setActiveTab('leaderboard')}
              className={`px-3 py-1 rounded transition-colors font-semibold ${
                activeTab === 'leaderboard'
                  ? 'bg-neutral-800 text-indigo-400'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              RS Leaderboard
            </button>
            <button
              onClick={() => setActiveTab('sentiment')}
              className={`px-3 py-1 rounded transition-colors font-semibold ${
                activeTab === 'sentiment'
                  ? 'bg-neutral-800 text-indigo-400'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Sentiment & Funding
            </button>
          </div>

          {/* Trigger AI Evaluation */}
          <button
            onClick={onTriggerAiAnalysis}
            disabled={isAnalyzing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold shadow-md shadow-indigo-600/20 disabled:opacity-50"
          >
            <Cpu className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
            <span>{isAnalyzing ? 'Evaluating...' : 'Evaluate Pair'}</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: CANDLESTICK CHART & ORDER BOOK */}
      {activeTab === 'chart' && (
        <div className="space-y-4">
          {/* Timeframe Bar */}
          <div className="flex items-center justify-between text-xs font-mono">
            <div className="flex items-center space-x-2">
              <span className="text-neutral-400">Timeframe:</span>
              <div className="flex bg-neutral-900 border border-neutral-800 rounded-lg p-0.5">
                {timeframes.map((tf) => (
                  <button
                    key={tf}
                    onClick={() => setTimeframe(tf)}
                    className={`px-2.5 py-1 rounded font-semibold ${
                      timeframe === tf ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center space-x-3 text-neutral-400">
              <span>
                Regime: <span className="text-neutral-200 font-bold">{regimeBadge.label}</span>
              </span>
              <span>
                Bias:{' '}
                <span
                  className={`font-bold ${
                    indicators.trend.bias === 'BULLISH'
                      ? 'text-emerald-400'
                      : indicators.trend.bias === 'BEARISH'
                      ? 'text-red-400'
                      : 'text-amber-400'
                  }`}
                >
                  {indicators.trend.bias}
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 min-h-[520px]">
            <div className="lg:col-span-3 h-[520px]">
              <CandlestickChart
                symbol={symbol}
                candles={candles}
                activePositions={activePositions}
                trades={tradeRecords}
              />
            </div>
            <div className="lg:col-span-1 h-[520px]">
              <OrderBookWidget
                orderBook={orderBook}
                trades={trades}
                currentPrice={currentPrice}
              />
            </div>
          </div>

          {/* Indicators Grid */}
          <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-4 backdrop-blur-sm">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-neutral-800">
              <h3 className="text-xs font-mono font-bold text-neutral-200 flex items-center space-x-2">
                <Activity className="w-4 h-4 text-indigo-400" />
                <span>Quantitative TA Engine (Algorithmic Proofs)</span>
              </h3>
              <span className={`px-2 py-0.5 rounded text-[11px] font-mono border ${regimeBadge.color}`}>
                {regimeBadge.label}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono">
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">RSI (14)</div>
                <div className="text-base font-bold my-1 text-neutral-100">
                  {indicators.rsi.toFixed(1)}
                </div>
                <div className="text-[10px] text-neutral-400">
                  {indicators.rsi > 70 ? 'Overbought' : indicators.rsi < 30 ? 'Oversold' : 'Neutral'}
                </div>
              </div>

              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">MACD Hist</div>
                <div
                  className={`text-base font-bold my-1 ${
                    indicators.macd.histogram >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {indicators.macd.histogram >= 0 ? '+' : ''}
                  {indicators.macd.histogram.toFixed(2)}
                </div>
                <div className="text-[10px] text-neutral-400">
                  Sig: {indicators.macd.signal.toFixed(1)}
                </div>
              </div>

              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">EMA 21 Pullback</div>
                <div className="text-base font-bold my-1 text-neutral-100">
                  ${indicators.ema.ema21.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                </div>
                <div className="text-[10px] text-neutral-400">
                  EMA9: ${indicators.ema.ema9.toFixed(1)}
                </div>
              </div>

              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">VWAP</div>
                <div className="text-base font-bold my-1 text-neutral-100">
                  ${indicators.vwap.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                </div>
                <div className="text-[10px] text-neutral-400">
                  {currentPrice >= indicators.vwap ? 'Above VWAP' : 'Below VWAP'}
                </div>
              </div>

              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">ATR Volatility</div>
                <div className="text-base font-bold my-1 text-cyan-400">
                  ${indicators.atr.toFixed(2)}
                </div>
                <div className="text-[10px] text-neutral-400">
                  {indicators.atrPercent.toFixed(2)}% of price
                </div>
              </div>

              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
                <div className="text-[10px] text-neutral-500 uppercase">Bollinger Bandwidth</div>
                <div className="text-base font-bold my-1 text-amber-400">
                  {(indicators.bollingerBands.bandwidth * 100).toFixed(2)}%
                </div>
                <div className="text-[10px] text-neutral-400">
                  {indicators.bollingerBands.bandwidth < 0.03 ? 'Squeeze' : 'Normal'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: RELATIVE STRENGTH LEADERBOARD */}
      {activeTab === 'leaderboard' && (
        <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-neutral-100 font-mono flex items-center space-x-2">
                <TrendingUp className="w-4 h-4 text-indigo-400" />
                <span>{t.relativeStrength} (Top 20 Universe)</span>
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                Ranks momentum and relative strength vs BTC and universe median. The Portfolio Manager allocates capital to Leaders and avoids Laggards.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-neutral-800 text-neutral-400 text-[11px]">
                  <th className="pb-2.5 font-medium">Rank</th>
                  <th className="pb-2.5 font-medium">Asset</th>
                  <th className="pb-2.5 font-medium">Price</th>
                  <th className="pb-2.5 font-medium">24h Return</th>
                  <th className="pb-2.5 font-medium">RS vs BTC</th>
                  <th className="pb-2.5 font-medium">RS vs Universe</th>
                  <th className="pb-2.5 font-medium">Momentum Score</th>
                  <th className="pb-2.5 font-medium">Status</th>
                  <th className="pb-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-850">
                {relativeStrengthList.map((item) => {
                  const isLeader = item.status === 'LEADER';
                  const isOutperformer = item.status === 'OUTPERFORMER';
                  const isLaggard = item.status === 'LAGGARD';

                  return (
                    <tr
                      key={item.symbol}
                      className="hover:bg-neutral-800/40 transition-colors cursor-pointer"
                      onClick={() => setSymbol(item.symbol)}
                    >
                      <td className="py-3 font-bold text-neutral-500">#{item.rank}</td>
                      <td className="py-3 font-bold text-neutral-100 flex items-center space-x-2">
                        <span>{item.baseAsset}</span>
                        <span className="text-[10px] text-neutral-500 font-normal">USDT</span>
                      </td>
                      <td className="py-3 text-neutral-200">${(item.price ?? 0).toLocaleString()}</td>
                      <td className="py-3">
                        <span
                          className={`font-semibold ${
                            (item.change24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {(item.change24h ?? 0) >= 0 ? '+' : ''}
                          {(item.change24h ?? 0).toFixed(2)}%
                        </span>
                      </td>
                      <td className="py-3">
                        <span
                          className={`font-semibold ${
                            (item.rsVsBtc ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {(item.rsVsBtc ?? 0) >= 0 ? '+' : ''}
                          {(item.rsVsBtc ?? 0).toFixed(2)}%
                        </span>
                      </td>
                      <td className="py-3">
                        <span
                          className={`font-semibold ${
                            (item.rsVsUniverse ?? 0) >= 0 ? 'text-cyan-400' : 'text-neutral-400'
                          }`}
                        >
                          {(item.rsVsUniverse ?? 0) >= 0 ? '+' : ''}
                          {(item.rsVsUniverse ?? 0).toFixed(2)}%
                        </span>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center space-x-2">
                          <span className="font-bold text-neutral-200">{item.momentumScore}</span>
                          <div className="w-16 bg-neutral-950 rounded-full h-1.5 border border-neutral-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                item.momentumScore >= 70
                                  ? 'bg-emerald-400'
                                  : item.momentumScore >= 45
                                  ? 'bg-amber-400'
                                  : 'bg-red-400'
                              }`}
                              style={{ width: `${item.momentumScore}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            isLeader
                              ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                              : isOutperformer
                              ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/40'
                              : isLaggard
                              ? 'bg-red-500/20 text-red-400 border-red-500/40'
                              : 'bg-neutral-800 text-neutral-400 border-neutral-700'
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSymbol(item.symbol);
                            setActiveTab('chart');
                          }}
                          className="px-2.5 py-1 text-[11px] bg-neutral-800 hover:bg-neutral-700 text-neutral-300 rounded transition-colors"
                        >
                          View Chart
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 3: SENTIMENT & FUNDING RATES */}
      {activeTab === 'sentiment' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Fear & Greed Card */}
          <div className="p-6 rounded-xl bg-neutral-900/90 border border-neutral-800 backdrop-blur-sm space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase text-neutral-400 font-semibold">
                {t.fearAndGreed}
              </span>
              <Gauge className="w-4 h-4 text-amber-400" />
            </div>

            <div className="text-center py-4">
              <div className="text-5xl font-bold font-mono text-neutral-100">
                {sentiment?.fearAndGreedIndex.value ?? 50}
              </div>
              <div className="text-sm font-semibold font-mono text-amber-400 mt-2">
                {sentiment?.fearAndGreedIndex.classification || 'Neutral'}
              </div>
            </div>

            <div className="p-3 bg-neutral-950/80 rounded-lg border border-neutral-850 text-xs font-mono text-neutral-400 leading-relaxed">
              Source: alternative.me Crypto Sentiment Index. Extreme fear (&lt; 25) flags oversold rebounds; extreme greed (&gt; 75) prompts tighter trailing stops.
            </div>
          </div>

          {/* Funding Rates Panel */}
          <div className="p-6 rounded-xl bg-neutral-900/90 border border-neutral-800 backdrop-blur-sm space-y-4 md:col-span-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase text-neutral-400 font-semibold">
                {t.fundingRates} (Binance Perpetual Futures)
              </span>
              <Percent className="w-4 h-4 text-cyan-400" />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              <div className="p-3 bg-neutral-950 rounded-lg border border-neutral-800">
                <span className="text-neutral-500 block">BTC 8h Rate</span>
                <span className="text-base font-bold text-emerald-400">
                  {sentiment?.btcFundingRate ? `+${sentiment.btcFundingRate.toFixed(4)}%` : '+0.0100%'}
                </span>
                <span className="text-[10px] text-neutral-500 block mt-1">Normal Long Bias</span>
              </div>

              <div className="p-3 bg-neutral-950 rounded-lg border border-neutral-800">
                <span className="text-neutral-500 block">ETH 8h Rate</span>
                <span className="text-base font-bold text-emerald-400">
                  {sentiment?.ethFundingRate ? `+${sentiment.ethFundingRate.toFixed(4)}%` : '+0.0100%'}
                </span>
                <span className="text-[10px] text-neutral-500 block mt-1">Normal Long Bias</span>
              </div>

              <div className="p-3 bg-neutral-950 rounded-lg border border-neutral-800">
                <span className="text-neutral-500 block">Market Regime</span>
                <span className="text-base font-bold text-cyan-400">
                  {sentiment?.marketRegime || 'CHOP'}
                </span>
                <span className="text-[10px] text-neutral-500 block mt-1">Macro Backdrop</span>
              </div>

              <div className="p-3 bg-neutral-950 rounded-lg border border-neutral-800">
                <span className="text-neutral-500 block">BTC Dominance Proxy</span>
                <span className="text-base font-bold text-amber-400">
                  {sentiment?.btcDominanceProxy ? `${sentiment.btcDominanceProxy}%` : '58.4%'}
                </span>
                <span className="text-[10px] text-neutral-500 block mt-1">Capital Gravity</span>
              </div>
            </div>

            <div className="p-3 bg-neutral-950/80 rounded-lg border border-neutral-850 text-xs font-mono text-neutral-400">
              Funding rates reflect institutional perpetual swap positioning. Positive rates indicate long dominance; negative rates signal short crowding.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
