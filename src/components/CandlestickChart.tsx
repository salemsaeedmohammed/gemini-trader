import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  createSeriesMarkers,
  IChartApi,
  ISeriesApi,
  Time,
} from 'lightweight-charts';
import { Candle, Position, TradeRecord } from '../types/trading';
import { calculateEMA, calculateBollingerBands, calculateVWAP } from '../utils/indicators';
import { Eye, EyeOff, Layers, Maximize2, RotateCcw } from 'lucide-react';

interface Props {
  symbol: string;
  candles: Candle[];
  activePositions?: Position[];
  trades?: TradeRecord[];
  isRtl?: boolean;
}

export const CandlestickChart: React.FC<Props> = ({
  symbol,
  candles,
  activePositions = [],
  trades = [],
  isRtl = false,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  // Indicator series refs
  const ema9SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbMiddleRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  // Price lines for active positions
  const priceLinesRef = useRef<any[]>([]);

  // Toggle state
  const [showEma, setShowEma] = useState(true);
  const [showBB, setShowBB] = useState(false);
  const [showVWAP, setShowVWAP] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [hoverData, setHoverData] = useState<{
    time?: string;
    open?: number;
    high?: number;
    low?: number;
    close?: number;
    volume?: number;
    change?: number;
  } | null>(null);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    // Initialize Chart
    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth,
      height: chartContainerRef.current.clientHeight || 480,
      layout: {
        background: { type: ColorType.Solid, color: '#090d16' },
        textColor: '#94a3b8',
        fontSize: 11,
        fontFamily: "'JetBrains Mono', monospace",
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(56, 189, 248, 0.4)',
          width: 1,
          style: 3,
          labelBackgroundColor: '#0284c7',
        },
        horzLine: {
          color: 'rgba(56, 189, 248, 0.4)',
          width: 1,
          style: 3,
          labelBackgroundColor: '#0284c7',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        scaleMargins: {
          top: 0.1,
          bottom: 0.22,
        },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    chartRef.current = chart;

    // Volume Series (rendered in lower pane)
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });
    volumeSeriesRef.current = volumeSeries;

    // Candlestick Series
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });
    candleSeriesRef.current = candleSeries;

    // EMA Series
    ema9SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#38bdf8', // Cyan
      lineWidth: 1,
      title: 'EMA 9',
    });
    ema21SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#fb923c', // Orange
      lineWidth: 2,
      title: 'EMA 21',
    });
    ema50SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#a855f7', // Purple
      lineWidth: 2,
      title: 'EMA 50',
    });
    ema200SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#eab308', // Yellow
      lineWidth: 2,
      title: 'EMA 200',
    });

    // Bollinger Bands Series
    bbUpperRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(99, 102, 241, 0.7)',
      lineWidth: 1,
      lineStyle: 2,
      title: 'BB Upper',
    });
    bbMiddleRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(99, 102, 241, 0.4)',
      lineWidth: 1,
      title: 'BB Mid',
    });
    bbLowerRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(99, 102, 241, 0.7)',
      lineWidth: 1,
      lineStyle: 2,
      title: 'BB Lower',
    });

    // VWAP Series
    vwapSeriesRef.current = chart.addSeries(LineSeries, {
      color: '#f43f5e', // Pink
      lineWidth: 2,
      title: 'VWAP',
    });

    // Crosshair move subscription for header stats
    chart.subscribeCrosshairMove((param) => {
      if (
        param.point === undefined ||
        !param.time ||
        param.point.x < 0 ||
        param.point.y < 0
      ) {
        setHoverData(null);
        return;
      }
      const data: any = param.seriesData.get(candleSeries);
      if (data) {
        const change = data.open ? ((data.close - data.open) / data.open) * 100 : 0;
        setHoverData({
          time: new Date((param.time as number) * 1000).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          change,
        });
      }
    });

    // Resize observer
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: chartContainerRef.current.clientHeight || 480,
        });
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(chartContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Update Data and Indicators
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return;

    // Filter and sort candles by time ascending
    const sorted = [...candles].sort((a, b) => a.time - b.time);

    // Candlestick data
    const candleData = sorted.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    candleSeriesRef.current.setData(candleData);

    // Volume data
    if (volumeSeriesRef.current && showVolume) {
      const volumeData = sorted.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)',
      }));
      volumeSeriesRef.current.setData(volumeData);
    } else if (volumeSeriesRef.current) {
      volumeSeriesRef.current.setData([]);
    }

    const closes = sorted.map((c) => c.close);

    // EMAs
    if (showEma) {
      const ema9 = calculateEMA(closes, 9);
      const ema21 = calculateEMA(closes, 21);
      const ema50 = calculateEMA(closes, 50);
      const ema200 = calculateEMA(closes, 200);

      ema9SeriesRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: ema9[i] }))
      );
      ema21SeriesRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: ema21[i] }))
      );
      ema50SeriesRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: ema50[i] }))
      );
      ema200SeriesRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: ema200[i] }))
      );
    } else {
      ema9SeriesRef.current?.setData([]);
      ema21SeriesRef.current?.setData([]);
      ema50SeriesRef.current?.setData([]);
      ema200SeriesRef.current?.setData([]);
    }

    // Bollinger Bands
    if (showBB) {
      const bb = calculateBollingerBands(closes, 20, 2);
      bbUpperRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: bb.upper[i] }))
      );
      bbMiddleRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: bb.middle[i] }))
      );
      bbLowerRef.current?.setData(
        sorted.map((c, i) => ({ time: c.time as Time, value: bb.lower[i] }))
      );
    } else {
      bbUpperRef.current?.setData([]);
      bbMiddleRef.current?.setData([]);
      bbLowerRef.current?.setData([]);
    }

    // VWAP
    if (showVWAP) {
      const vwapVal = calculateVWAP(sorted);
      vwapSeriesRef.current?.setData(
        sorted.slice(-60).map((c) => ({ time: c.time as Time, value: vwapVal }))
      );
    } else {
      vwapSeriesRef.current?.setData([]);
    }

    // Setup Entry / Exit Markers on Candlestick Series
    const markers: any[] = [];

    // Historical Trade Markers
    trades
      .filter((t) => t.symbol === symbol)
      .slice(-10)
      .forEach((t) => {
        const isLong = t.side === 'LONG';
        const entryTimeSec = Math.floor(t.entryTime / 1000);
        const exitTimeSec = Math.floor(t.exitTime / 1000);

        // Find closest candle time for entry
        const entryCandle = sorted.find((c) => Math.abs(c.time - entryTimeSec) < 3600);
        if (entryCandle) {
          markers.push({
            time: entryCandle.time as Time,
            position: isLong ? 'belowBar' : 'aboveBar',
            color: isLong ? '#10b981' : '#ef4444',
            shape: isLong ? 'arrowUp' : 'arrowDown',
            text: `AI ${t.side} @ $${t.entryPrice}`,
          });
        }

        // Find closest candle time for exit
        const exitCandle = sorted.find((c) => Math.abs(c.time - exitTimeSec) < 3600);
        if (exitCandle) {
          markers.push({
            time: exitCandle.time as Time,
            position: isLong ? 'aboveBar' : 'belowBar',
            color: t.realizedPnl >= 0 ? '#38bdf8' : '#f97316',
            shape: 'circle',
            text: `${t.exitReason} (${t.realizedPnl >= 0 ? '+' : ''}$${t.realizedPnl})`,
          });
        }
      });

    // Active Position Entry Markers
    activePositions
      .filter((p) => p.symbol === symbol)
      .forEach((p) => {
        const isLong = p.side === 'LONG';
        const entryTimeSec = Math.floor(p.entryTime / 1000);
        const entryCandle = sorted.find((c) => Math.abs(c.time - entryTimeSec) < 3600) || sorted[sorted.length - 1];
        if (entryCandle) {
          markers.push({
            time: entryCandle.time as Time,
            position: isLong ? 'belowBar' : 'aboveBar',
            color: '#3b82f6',
            shape: isLong ? 'arrowUp' : 'arrowDown',
            text: `ACTIVE ${p.side} @ $${p.entryPrice}`,
          });
        }
      });

    markers.sort((a, b) => (a.time as number) - (b.time as number));
    if (markers.length > 0 && candleSeriesRef.current) {
      try {
        createSeriesMarkers(candleSeriesRef.current, markers);
      } catch (e) {
        console.warn('createSeriesMarkers warning:', e);
      }
    }

    // Active Position Price Lines (Entry, SL, TP)
    // Remove existing price lines
    priceLinesRef.current.forEach((line) => {
      try {
        candleSeriesRef.current?.removePriceLine(line);
      } catch (e) {
        // ignore
      }
    });
    priceLinesRef.current = [];

    const activeForSymbol = activePositions.filter((p) => p.symbol === symbol);
    activeForSymbol.forEach((pos) => {
      if (!candleSeriesRef.current) return;
      // Entry Line
      const entryLine = candleSeriesRef.current.createPriceLine({
        price: pos.entryPrice,
        color: '#3b82f6',
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: `ENTRY (${pos.side})`,
      });
      priceLinesRef.current.push(entryLine);

      // Stop Loss Line
      const slLine = candleSeriesRef.current.createPriceLine({
        price: pos.stopLoss,
        color: '#ef4444',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: pos.isTrailing ? 'TRAIL SL' : 'STOP LOSS',
      });
      priceLinesRef.current.push(slLine);

      // Take Profit 1 Line
      if (pos.takeProfit1) {
        const tp1Line = candleSeriesRef.current.createPriceLine({
          price: pos.takeProfit1,
          color: '#10b981',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'TP1 (1:2 R:R)',
        });
        priceLinesRef.current.push(tp1Line);
      }

      // Take Profit 2 Line
      if (pos.takeProfit2) {
        const tp2Line = candleSeriesRef.current.createPriceLine({
          price: pos.takeProfit2,
          color: '#059669',
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: true,
          title: 'TP2 (Runner)',
        });
        priceLinesRef.current.push(tp2Line);
      }
    });
  }, [candles, showEma, showBB, showVWAP, showVolume, activePositions, trades, symbol]);

  const fitContent = () => {
    chartRef.current?.timeScale().fitContent();
  };

  const latestCandle = candles[candles.length - 1];

  return (
    <div className="flex flex-col h-full bg-[#090d16] border border-slate-800/80 rounded-xl overflow-hidden shadow-2xl relative">
      {/* Top Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between px-3 py-2 border-b border-slate-800/80 bg-slate-900/60 backdrop-blur text-xs">
        {/* Symbol and live hover stats */}
        <div className="flex items-center gap-3 overflow-x-auto py-1">
          <div className="flex items-center gap-1.5 font-bold text-slate-100 font-mono text-sm">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            {symbol}
          </div>

          {hoverData ? (
            <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
              <span>O: <span className="text-slate-200">{hoverData.open?.toFixed(2)}</span></span>
              <span>H: <span className="text-slate-200">{hoverData.high?.toFixed(2)}</span></span>
              <span>L: <span className="text-slate-200">{hoverData.low?.toFixed(2)}</span></span>
              <span>C: <span className="text-slate-200">{hoverData.close?.toFixed(2)}</span></span>
              <span className={hoverData.change && hoverData.change >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {hoverData.change && hoverData.change >= 0 ? '+' : ''}{hoverData.change?.toFixed(2)}%
              </span>
            </div>
          ) : latestCandle ? (
            <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
              <span>O: <span className="text-slate-200">{latestCandle.open.toFixed(2)}</span></span>
              <span>H: <span className="text-slate-200">{latestCandle.high.toFixed(2)}</span></span>
              <span>L: <span className="text-slate-200">{latestCandle.low.toFixed(2)}</span></span>
              <span>C: <span className="text-emerald-400 font-semibold">{latestCandle.close.toFixed(2)}</span></span>
            </div>
          ) : null}
        </div>

        {/* Indicator Toggles */}
        <div className="flex items-center gap-1.5 mt-1 sm:mt-0">
          <button
            onClick={() => setShowEma(!showEma)}
            className={`px-2 py-1 rounded text-[11px] font-mono transition-colors flex items-center gap-1 ${
              showEma
                ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            EMA 9/21/50/200
          </button>

          <button
            onClick={() => setShowBB(!showBB)}
            className={`px-2 py-1 rounded text-[11px] font-mono transition-colors flex items-center gap-1 ${
              showBB
                ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/30'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            BB (20,2)
          </button>

          <button
            onClick={() => setShowVWAP(!showVWAP)}
            className={`px-2 py-1 rounded text-[11px] font-mono transition-colors flex items-center gap-1 ${
              showVWAP
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            VWAP
          </button>

          <button
            onClick={() => setShowVolume(!showVolume)}
            className={`px-2 py-1 rounded text-[11px] font-mono transition-colors ${
              showVolume ? 'bg-slate-700 text-slate-200' : 'bg-slate-800 text-slate-500'
            }`}
            title="Toggle Volume"
          >
            VOL
          </button>

          <button
            onClick={fitContent}
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="Fit to screen"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Chart Canvas Container */}
      <div className="flex-1 w-full min-h-[400px] relative" ref={chartContainerRef}>
        {/* Floating Indicator Legend */}
        {showEma && (
          <div className="absolute top-2 left-3 z-10 flex flex-wrap gap-2 text-[10px] font-mono pointer-events-none select-none bg-slate-950/80 px-2 py-1 rounded border border-slate-800 backdrop-blur">
            <span className="text-[#38bdf8]">EMA 9</span>
            <span className="text-[#fb923c]">EMA 21</span>
            <span className="text-[#a855f7]">EMA 50</span>
            <span className="text-[#eab308]">EMA 200</span>
            {showVWAP && <span className="text-[#f43f5e]">VWAP</span>}
          </div>
        )}
      </div>
    </div>
  );
};
