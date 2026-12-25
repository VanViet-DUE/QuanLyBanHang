import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  PackageCheck,
  Send,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AiChatResponse, AnalyticsReport, ReportPeriod } from '../../shared/types';
import { api } from '../lib/api';
import { formatNumber, formatVnd } from '../lib/format';

interface ReportsAiPageProps {
  refreshKey: number;
}

const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: 'today', label: 'Hôm nay' },
  { id: '7d', label: '7 ngày' },
  { id: '30d', label: '30 ngày' },
  { id: 'all', label: 'Tất cả' },
];

const QUICK_AI_PROMPTS = [
  'Hôm nay bán được bao nhiêu?',
  'Nên nhập thêm hàng gì?',
  'Mặt hàng nào lãi cao nhất?',
  'Có sản phẩm nào tăng giá nhập không?',
  'Kiểm tra hàng tồn lâu và trả hàng',
];

export function ReportsAiPage({ refreshKey }: ReportsAiPageProps) {
  const [period, setPeriod] = useState<ReportPeriod>('30d');
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);

  // Built-in AI Q&A
  const [question, setQuestion] = useState('');
  const [aiResponse, setAiResponse] = useState<AiChatResponse | null>(null);
  const [asking, setAsking] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const { report: data } = await api.getAnalytics(period);
      setReport(data);
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshKey]);

  const handleAskAi = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || asking) return;
    setAsking(true);
    setQuestion('');
    try {
      const res = await api.askAi(q);
      setAiResponse(res);
    } finally {
      setAsking(false);
    }
  };

  if (loading && !report) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200/80 p-12 text-center">
        <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm text-slate-500">Đang phân tích dữ liệu bán hàng...</p>
      </div>
    );
  }

  if (!report) return null;

  const { summary, healthScore, comparison } = report;

  const scoreStyles = {
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-700',
    blue: 'bg-blue-50 border-blue-200 text-blue-700',
    amber: 'bg-amber-50 border-amber-200 text-amber-800',
    rose: 'bg-rose-50 border-rose-200 text-rose-700',
  }[healthScore.color];

  const renderTrend = (pct: number | null) => {
    if (pct === null) return null;
    const isUp = pct >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 text-xs font-semibold ${
          isUp ? 'text-emerald-600' : 'text-rose-600'
        }`}
      >
        {isUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
        {Math.abs(pct)}%
      </span>
    );
  };

  return (
    <div className="space-y-5 pb-24 lg:pb-8">
      {/* Period Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Báo cáo & Đánh giá AI</h2>
          <p className="text-xs text-slate-500">
            Tính toán lợi nhuận chính xác theo giá vốn từng lô nhập (FIFO)
          </p>
        </div>
        <div className="inline-flex bg-white p-1 rounded-2xl border border-slate-200">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                period === p.id
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Key KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Doanh thu thực</span>
            {renderTrend(comparison.revenueChangePct)}
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5 truncate">
            {formatVnd(summary.netRevenue)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">{summary.invoiceCount} hóa đơn</p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Lãi thực (FIFO)</span>
            {renderTrend(comparison.profitChangePct)}
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-600 mt-1.5 truncate">
            {formatVnd(summary.netProfit)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Biên lãi: <strong>{summary.profitMargin}%</strong>
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <span className="text-xs font-medium text-slate-500">Hàng bán & Trả lại</span>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">
            {formatNumber(summary.itemsSold)} <span className="text-sm font-medium text-slate-400">món</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Trả lại: {summary.itemsReturned} ({summary.returnRate}%)
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <span className="text-xs font-medium text-slate-500">Vốn hàng tồn kho</span>
          <p className="text-xl sm:text-2xl font-bold text-blue-600 mt-1.5 truncate">
            {formatVnd(summary.inventoryValue)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {summary.lowStockCount + summary.outOfStockCount > 0
              ? `${summary.lowStockCount + summary.outOfStockCount} mặt hàng cần nhập`
              : `${summary.totalSkuCount} mặt hàng đủ tồn`}
          </p>
        </div>
      </div>

      {/* AI Business Health & Interactive Assistant */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Health Score Card */}
        <div className="lg:col-span-5 bg-white p-5 rounded-3xl border border-slate-200/80 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                <Sparkles className="w-3.5 h-3.5" /> Đánh giá sức khỏe cửa hàng
              </span>
              <h3 className="text-xl font-bold text-slate-900 mt-2.5">{healthScore.label}</h3>
            </div>
            <div
              className={`w-16 h-16 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${scoreStyles}`}
            >
              <span className="text-2xl font-bold leading-none">{healthScore.score}</span>
              <span className="text-[10px] font-semibold mt-0.5">/ 100</span>
            </div>
          </div>

          <ul className="space-y-2">
            {healthScore.reasons.map((r, idx) => (
              <li key={idx} className="flex items-start gap-2 text-sm text-slate-600 leading-snug">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Built-in AI Assistant Q&A */}
        <div className="lg:col-span-7 bg-gradient-to-br from-emerald-50/70 via-white to-blue-50/50 p-5 rounded-3xl border border-emerald-200/70 flex flex-col justify-between space-y-3.5">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Hỏi nhanh Trợ lý AI bán hàng</h3>
                <p className="text-xs text-slate-500">
                  Bấm 1 chạm hoặc gõ câu hỏi để AI kiểm tra ngay dữ liệu cửa hàng
                </p>
              </div>
            </div>

            {/* Quick Prompt Chips */}
            <div className="flex flex-wrap gap-1.5 mt-3">
              {QUICK_AI_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleAskAi(prompt)}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:border-emerald-400 hover:text-emerald-700 transition cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          {/* AI Answer Box */}
          {aiResponse && (
            <div className="p-4 rounded-2xl bg-white border border-emerald-200/80 space-y-2.5 shadow-2xs">
              <p className="text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                {aiResponse.answer}
              </p>
              {aiResponse.highlights && aiResponse.highlights.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {aiResponse.highlights.map((h) => (
                    <div
                      key={h.label}
                      className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/70"
                    >
                      <span className="text-[11px] text-slate-500 block">{h.label}</span>
                      <span className="text-xs font-bold text-slate-900">{h.value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Free Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAskAi(question);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Hỏi AI: Ví dụ 'Nên nhập thêm gì?' hoặc 'Hàng nào tăng giá nhập?'"
              className="flex-1 h-11 px-4 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={!question.trim() || asking}
              className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              Hỏi
            </button>
          </form>
        </div>
      </div>

      {/* AI Insights & Recommendations */}
      <div className="space-y-3">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-emerald-600" />
          Nhận xét & Đề xuất hành động từ AI
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {report.insights.map((card) => {
            const palette = {
              positive: {
                wrap: 'border-emerald-200/80 bg-emerald-50/30',
                badge: 'bg-emerald-100 text-emerald-800',
                icon: <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />,
              },
              price_alert: {
                wrap: 'border-amber-200/90 bg-amber-50/40',
                badge: 'bg-amber-100 text-amber-800',
                icon: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />,
              },
              action: {
                wrap: 'border-blue-200/80 bg-blue-50/30',
                badge: 'bg-blue-100 text-blue-800',
                icon: <PackageCheck className="w-5 h-5 text-blue-600 shrink-0" />,
              },
              warning: {
                wrap: 'border-orange-200/80 bg-orange-50/30',
                badge: 'bg-orange-100 text-orange-800',
                icon: <AlertCircle className="w-5 h-5 text-orange-600 shrink-0" />,
              },
              return_alert: {
                wrap: 'border-rose-200/80 bg-rose-50/30',
                badge: 'bg-rose-100 text-rose-800',
                icon: <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />,
              },
            }[card.category];

            return (
              <div key={card.id} className={`p-4 rounded-2xl border bg-white ${palette.wrap}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    {palette.icon}
                    <h4 className="text-sm font-bold text-slate-900 leading-snug">{card.title}</h4>
                  </div>
                  {card.metric && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${palette.badge}`}
                    >
                      {card.metric}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">{card.summary}</p>
                <p className="text-xs font-semibold text-slate-800 mt-2 pt-2 border-t border-slate-200/60">
                  Gợi ý: {card.recommendation}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Revenue & Profit Chart */}
      <div className="bg-white p-5 rounded-3xl border border-slate-200/80">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Biểu đồ Doanh thu & Lãi thực</h3>
            <p className="text-xs text-slate-500">Theo dõi từng ngày gần nhất</p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-slate-600">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Doanh thu
            </span>
            <span className="flex items-center gap-1.5 text-slate-600">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Lãi thực
            </span>
          </div>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={report.dailySeries} margin={{ top: 8, right: 4, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}tr` : v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)}
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                formatter={(value: number, name: string) => [
                  formatVnd(value),
                  name === 'revenue' ? 'Doanh thu' : 'Lãi thực',
                ]}
                contentStyle={{
                  borderRadius: '14px',
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 8px 24px rgba(15,23,42,0.08)',
                  fontSize: '12px',
                }}
              />
              <Bar dataKey="revenue" fill="#3b82f6" radius={[6, 6, 0, 0]} maxBarSize={28} />
              <Bar dataKey="profit" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Bottom 2-Column Tables: Top Profitable Products & Restock Suggestions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Products */}
        <div className="bg-white p-5 rounded-3xl border border-slate-200/80 space-y-3">
          <h3 className="text-base font-bold text-slate-900">Top sản phẩm sinh lời cao nhất</h3>
          {report.topProducts.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có dữ liệu bán hàng trong kỳ này.</p>
          ) : (
            <div className="space-y-2.5">
              {report.topProducts.map((p, idx) => (
                <div
                  key={p.productId}
                  className="p-3 rounded-2xl bg-slate-50/80 border border-slate-200/60 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{p.name}</p>
                      <p className="text-xs text-slate-500">
                        Bán {p.qtySold} • Còn kho {p.currentStock} • Biên lãi {p.margin}%
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold text-emerald-700">+{formatVnd(p.profit)}</p>
                    <p className="text-[11px] text-slate-400">DT: {formatVnd(p.revenue)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Restock Suggestions */}
        <div className="bg-white p-5 rounded-3xl border border-slate-200/80 space-y-3">
          <h3 className="text-base font-bold text-slate-900">Gợi ý nhập hàng từ AI</h3>
          {report.restockSuggestions.length === 0 ? (
            <div className="p-4 rounded-2xl bg-emerald-50/60 text-sm text-emerald-800">
              Tất cả mặt hàng hiện đều đủ tồn kho an toàn, chưa cần nhập gấp.
            </div>
          ) : (
            <div className="space-y-2.5">
              {report.restockSuggestions.map((r) => (
                <div
                  key={r.productId}
                  className="p-3 rounded-2xl bg-amber-50/50 border border-amber-200/70 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{r.name}</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Còn <strong className="text-rose-600">{r.currentStock}</strong>
                      {r.avgDailySales > 0 && ` • Bán ~${r.avgDailySales}/ngày`}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="inline-block px-2.5 py-0.5 rounded-lg bg-blue-600 text-white text-xs font-bold">
                      Nên nhập +{r.suggestedOrderQty}
                    </span>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Vốn dự kiến: {formatVnd(r.estimatedBudget)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
