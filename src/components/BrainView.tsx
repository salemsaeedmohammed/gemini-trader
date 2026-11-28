import React, { useState, useRef, useEffect } from 'react';
import {
  AIDecision,
  ActivityLogEntry,
  Position,
  StrategyMemoryRule,
  StrategyVersion,
  PortfolioPlan,
  SupervisorAuditResult,
} from '../types/trading';
import { BotActivityLog } from './BotActivityLog';
import {
  AlertTriangle,
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  HelpCircle,
  Lightbulb,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Zap,
  Layers,
  Scale,
} from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  agent?: 'TRADER_PM' | 'SUPERVISOR_CIO';
  text: string;
  timestamp: number;
}

interface Props {
  decisionsFeed: AIDecision[];
  portfolioPlan: PortfolioPlan | null;
  supervisorAudits: SupervisorAuditResult[];
  strategyMemory: StrategyMemoryRule[];
  currentStrategy: StrategyVersion;
  activePositions: Position[];
  equity: number;
  todayPnl: number;
  activeSymbol: string;
  activityLogs: ActivityLogEntry[];
  onClearLogs?: () => void;
  onTriggerNow: () => void;
  isAnalyzing: boolean;
  language: Language;
}

export const BrainView: React.FC<Props> = ({
  decisionsFeed,
  portfolioPlan,
  supervisorAudits,
  strategyMemory,
  currentStrategy,
  activePositions,
  equity,
  todayPnl,
  activeSymbol,
  activityLogs,
  onClearLogs,
  onTriggerNow,
  isAnalyzing,
  language,
}) => {
  const t = TRANSLATIONS[language];
  const [targetAgent, setTargetAgent] = useState<'TRADER_PM' | 'SUPERVISOR_CIO'>('TRADER_PM');

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'm1',
      role: 'assistant',
      agent: 'TRADER_PM',
      text: `Hello. I am the Crypto Portfolio Manager running ${currentStrategy.version}. I allocate capital dynamically across BTC, ETH, and leaders in our universe while preserving a cash USDT reserve. Ask me about allocation targets, volatility sizing, or trade reasoning.`,
      timestamp: Date.now() - 60000,
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const quickPromptsTrader = [
    `Why is our target USDT cash reserve set to ${portfolioPlan?.cashReserveTarget || 35}%?`,
    `What is our current market regime view and relative strength conviction?`,
    `How are we sizing positions based on ATR volatility?`,
  ];

  const quickPromptsSupervisor = [
    `Audit our current portfolio heat and risk of correlation stacking.`,
    `What was your assessment of the last proposed trade?`,
    `Which behavioral bias or rule violation are you watching for right now?`,
  ];

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSendMessage = async (textToSend?: string) => {
    const text = textToSend || inputText;
    if (!text.trim() || isSending) return;

    const userMsg: ChatMessage = {
      id: 'msg_' + Date.now(),
      role: 'user',
      text: text.trim(),
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setIsSending(true);

    try {
      const response = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [...messages, userMsg].map((m) => ({ role: m.role, text: m.text })),
          targetAgent,
          context: {
            activeSymbol,
            equity,
            balance: equity,
            todayPnl,
            portfolioHeat: portfolioPlan?.portfolioHeat || 0,
            regime: portfolioPlan?.marketRegimeView || 'CHOP',
            openPositions: activePositions.map((p) => ({
              symbol: p.symbol,
              side: p.side,
              pnl: p.unrealizedPnl,
              pnlPercent: p.unrealizedPnlPercent,
            })),
            strategyVersion: currentStrategy.version,
            topLessons: strategyMemory.slice(0, 3).map((r) => r.commandment),
          },
        }),
      });

      if (!response.ok) throw new Error('Gemini API call failed');
      const data = await response.json();

      const assistantMsg: ChatMessage = {
        id: 'msg_' + (Date.now() + 1),
        role: 'assistant',
        agent: targetAgent,
        text: data.text || 'Analysis complete.',
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: 'msg_err_' + Date.now(),
          role: 'assistant',
          agent: targetAgent,
          text: `Agent response error: ${err?.message || 'Could not reach server. Verify GEMINI_API_KEY in Secrets.'}`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner: Multi-Agent Team Status */}
      <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-500 to-emerald-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20">
              <BrainCircuit className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-neutral-100 text-base font-mono">
                  Autonomous AI Team (Portfolio Manager + Supervisor CIO)
                </h3>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  DUAL-AGENT ARCHITECTURE
                </span>
              </div>
              <p className="text-xs text-neutral-400">
                Agent 1 designs the portfolio plan and allocates capital; Agent 2 continuously audits for rule compliance and statistical rigor.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onTriggerNow}
              disabled={isAnalyzing}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold transition-all shadow-md shadow-indigo-600/20 disabled:opacity-50"
            >
              <Zap className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
              <span>{isAnalyzing ? 'Evaluating...' : 'Run Analysis Now'}</span>
            </button>
          </div>
        </div>

        {/* Multi-Agent Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-xs font-mono">
          <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
            <span className="text-neutral-500 block">Lead Agent (PM)</span>
            <span className="text-sm font-bold text-neutral-200">Portfolio Manager</span>
            <span className="text-[10px] text-neutral-500 block mt-0.5">Asset Allocation</span>
          </div>

          <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
            <span className="text-neutral-500 block">Auditor (CIO)</span>
            <span className="text-sm font-bold text-indigo-400">Supervisor</span>
            <span className="text-[10px] text-neutral-500 block mt-0.5">Risk & Evolution</span>
          </div>

          <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
            <span className="text-neutral-500 block">Portfolio Heat</span>
            <span className="text-sm font-bold text-cyan-400">
              {portfolioPlan?.portfolioHeat || 0}%
            </span>
            <span className="text-[10px] text-neutral-500 block mt-0.5">&le; 6.0% Hard Limit</span>
          </div>

          <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800">
            <span className="text-neutral-500 block">Strategy Commandments</span>
            <span className="text-sm font-bold text-emerald-400">
              {strategyMemory.length} Rules
            </span>
            <span className="text-[10px] text-neutral-500 block mt-0.5">Strategy Memory</span>
          </div>
        </div>
      </div>

      {/* Main Grid: Interactive Chat with Agents (Left) + Autonomous Feed (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-h-[580px]">
        {/* LEFT COLUMN: Interactive Chat */}
        <div className="flex flex-col bg-neutral-900/90 border border-neutral-800 rounded-xl overflow-hidden shadow-xl">
          {/* Chat Header with Agent Toggle */}
          <div className="flex items-center justify-between p-4 border-b border-neutral-800 bg-neutral-950">
            <div className="flex items-center space-x-2">
              <MessageSquare className="w-4 h-4 text-indigo-400" />
              <span className="font-bold text-xs font-mono text-neutral-200 uppercase">
                Interactive Team Consultation
              </span>
            </div>

            {/* Agent Selector Toggle */}
            <div className="flex bg-neutral-900 border border-neutral-800 p-0.5 rounded-lg text-xs font-mono">
              <button
                onClick={() => setTargetAgent('TRADER_PM')}
                className={`px-3 py-1 rounded font-semibold transition-colors flex items-center space-x-1.5 ${
                  targetAgent === 'TRADER_PM'
                    ? 'bg-indigo-600 text-white'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Portfolio Manager</span>
              </button>
              <button
                onClick={() => setTargetAgent('SUPERVISOR_CIO')}
                className={`px-3 py-1 rounded font-semibold transition-colors flex items-center space-x-1.5 ${
                  targetAgent === 'SUPERVISOR_CIO'
                    ? 'bg-indigo-600 text-white'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Supervisor CIO</span>
              </button>
            </div>
          </div>

          {/* Quick Prompts */}
          <div className="p-3 bg-neutral-950/40 border-b border-neutral-800/80 flex flex-wrap gap-1.5">
            {(targetAgent === 'TRADER_PM' ? quickPromptsTrader : quickPromptsSupervisor).map(
              (qp, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSendMessage(qp)}
                  className="px-2.5 py-1 text-[11px] font-mono rounded bg-neutral-900 hover:bg-neutral-850 text-neutral-300 border border-neutral-800 transition-colors text-left"
                >
                  {qp}
                </button>
              )
            )}
          </div>

          {/* Messages Container */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3.5 min-h-[380px] max-h-[460px]">
            {messages.map((m) => {
              const isUser = m.role === 'user';
              const isSupervisor = m.agent === 'SUPERVISOR_CIO';

              return (
                <div
                  key={m.id}
                  className={`flex items-start space-x-2.5 ${isUser ? 'flex-row-reverse space-x-reverse' : ''}`}
                >
                  {!isUser && (
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                        isSupervisor
                          ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30'
                          : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                      }`}
                    >
                      {isSupervisor ? (
                        <ShieldAlert className="w-4 h-4" />
                      ) : (
                        <Bot className="w-4 h-4" />
                      )}
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] rounded-xl p-3 text-xs leading-relaxed font-sans ${
                      isUser
                        ? 'bg-indigo-600 text-white'
                        : 'bg-neutral-950 border border-neutral-800 text-neutral-200'
                    }`}
                  >
                    {!isUser && (
                      <div className="text-[10px] font-mono text-neutral-400 font-bold mb-1 uppercase tracking-wider">
                        {isSupervisor ? 'Supervisor CIO' : 'Portfolio Manager'}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap">{m.text}</p>
                    <span className="block text-[9px] opacity-60 mt-1.5 text-right font-mono">
                      {new Date(m.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              );
            })}
            <div ref={chatBottomRef} />
          </div>

          {/* Chat Input */}
          <div className="p-3 bg-neutral-950 border-t border-neutral-800">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center space-x-2"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  targetAgent === 'TRADER_PM'
                    ? 'Ask Portfolio Manager about target allocations, setups, or market regime...'
                    : 'Ask Supervisor CIO to audit risk, detect biases, or explain a verdict...'
                }
                className="flex-1 bg-neutral-900 border border-neutral-800 rounded-lg px-3.5 py-2 text-xs text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-indigo-500 font-mono"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || isSending}
                className="p-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>

        {/* RIGHT COLUMN: Autonomous Decisions & Audits Feed */}
        <div className="space-y-4">
          <div className="bg-neutral-900/90 border border-neutral-800 rounded-xl p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-neutral-800">
              <h3 className="text-xs font-mono font-bold text-neutral-200 uppercase flex items-center space-x-2">
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>Autonomous Decision Feed (Including HOLDs)</span>
              </h3>
              <span className="text-[11px] font-mono text-neutral-400">
                {decisionsFeed.length} Decisions Logged
              </span>
            </div>

            {decisionsFeed.length === 0 ? (
              <div className="p-8 text-center text-neutral-500 text-xs font-mono">
                No autonomous decisions yet. Click "Run Analysis Now" above to execute the first cycle.
              </div>
            ) : (
              <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                {decisionsFeed.map((decision, idx) => {
                  const isBuy = decision.action === 'BUY';
                  const isSell = decision.action === 'SELL';
                  const isHold = decision.action === 'HOLD';
                  const isClose = decision.action === 'CLOSE';

                  return (
                    <div
                      key={idx}
                      className={`p-4 rounded-xl border transition-all ${
                        isBuy
                          ? 'bg-neutral-950/80 border-emerald-500/30'
                          : isSell
                          ? 'bg-neutral-950/80 border-red-500/30'
                          : isClose
                          ? 'bg-neutral-950/80 border-amber-500/30'
                          : 'bg-neutral-950/80 border-neutral-800'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center space-x-2.5">
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-mono font-bold border ${
                              isBuy
                                ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                : isSell
                                ? 'bg-red-500/20 text-red-400 border-red-500/40'
                                : isClose
                                ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                                : 'bg-neutral-800 text-neutral-400 border-neutral-700'
                            }`}
                          >
                            {decision.action}
                          </span>
                          <span className="font-bold text-neutral-100 font-mono text-xs">
                            {decision.symbol}
                          </span>
                          <span className="text-[11px] font-mono text-neutral-400">
                            {decision.setupType}
                          </span>
                        </div>

                        <span className="text-[10px] font-mono text-neutral-500">
                          {decision.rawTimestamp
                            ? new Date(decision.rawTimestamp).toLocaleTimeString()
                            : 'Just now'}
                        </span>
                      </div>

                      <p className="text-xs text-neutral-300 leading-relaxed font-sans mb-3">
                        {decision.reasoning}
                      </p>

                      <div className="flex flex-wrap items-center justify-between text-[11px] font-mono pt-2 border-t border-neutral-850 text-neutral-400 gap-2">
                        <span>Conviction: <strong className="text-neutral-200">{decision.confidence}%</strong></span>
                        {decision.action !== 'HOLD' && (
                          <>
                            <span>Entry: ${decision.entryPrice.toLocaleString()}</span>
                            <span className="text-red-400">SL: ${decision.stopLoss.toLocaleString()}</span>
                            <span className="text-emerald-400">TP1: ${decision.takeProfit1.toLocaleString()}</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bot Activity Log audit trail */}
      <BotActivityLog
        logs={activityLogs}
        onClearLogs={onClearLogs}
        onTriggerNow={onTriggerNow}
        isAnalyzing={isAnalyzing}
      />
    </div>
  );
};
