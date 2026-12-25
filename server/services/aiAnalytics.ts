import type {
  AiChatResponse,
  AiInsightCard,
  AnalyticsReport,
  Invoice,
  Product,
  ReportPeriod,
} from '../../shared/types.js';
import { formatDateISO } from '../db/helpers.js';

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

function getRangeBounds(period: ReportPeriod): {
  start: Date | null;
  prevStart: Date | null;
  prevEnd: Date | null;
  daysCount: number;
} {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (period === 'today') {
    const prevStart = new Date(startOfToday);
    prevStart.setDate(prevStart.getDate() - 1);
    return { start: startOfToday, prevStart, prevEnd: startOfToday, daysCount: 1 };
  }
  if (period === '7d') {
    const start = new Date(startOfToday);
    start.setDate(start.getDate() - 6);
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - 7);
    return { start, prevStart, prevEnd: start, daysCount: 7 };
  }
  if (period === '30d') {
    const start = new Date(startOfToday);
    start.setDate(start.getDate() - 29);
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - 30);
    return { start, prevStart, prevEnd: start, daysCount: 30 };
  }
  return { start: null, prevStart: null, prevEnd: null, daysCount: 30 };
}

function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function buildAnalyticsReport(
  products: Product[],
  invoices: Invoice[],
  period: ReportPeriod,
  dbMode: 'neon' | 'local',
): AnalyticsReport {
  const { start, prevStart, prevEnd, daysCount } = getRangeBounds(period);
  const now = new Date();

  const inRange = invoices.filter((inv) => {
    if (!start) return true;
    return new Date(inv.createdAt) >= start;
  });

  const inPrevRange =
    prevStart && prevEnd
      ? invoices.filter((inv) => {
          const dt = new Date(inv.createdAt);
          return dt >= prevStart && dt < prevEnd;
        })
      : [];

  let grossRevenue = 0;
  let totalDiscount = 0;
  let totalRefunded = 0;
  let totalCost = 0;
  let netRevenue = 0;
  let netProfit = 0;
  let itemsSold = 0;
  let itemsReturned = 0;

  const productPerf = new Map<
    number,
    {
      productId: number;
      barcode: string;
      name: string;
      qtySold: number;
      qtyReturned: number;
      revenue: number;
      cost: number;
    }
  >();

  for (const inv of inRange) {
    grossRevenue += inv.subtotal;
    totalDiscount += inv.discountAmount;
    totalRefunded += inv.refundedAmount;
    const invNetCost = inv.totalCost - inv.restoredCost;
    totalCost += invNetCost;
    netRevenue += inv.netRevenue;
    netProfit += inv.netProfit;

    const effectiveRatio = inv.subtotal > 0 ? inv.totalAmount / inv.subtotal : 1;

    for (const item of inv.items) {
      const conv = Math.max(1, item.conversionQty || 1);
      const netQty = Math.max(0, item.qty - item.returnedQty) * conv;
      const retBaseQty = item.returnedQty * conv;
      itemsSold += netQty;
      itemsReturned += retBaseQty;

      // Actual remaining cost from FIFO allocations
      const netItemCost = item.allocations.reduce(
        (sum, a) => sum + Math.max(0, a.qty - a.returnedQty) * a.unitCost,
        0,
      );
      const netItemRevenue = Math.round(
        Math.max(0, item.qty - item.returnedQty) * item.unitPrice * effectiveRatio,
      );

      const cur = productPerf.get(item.productId) || {
        productId: item.productId,
        barcode: item.barcode,
        name: item.productName,
        qtySold: 0,
        qtyReturned: 0,
        revenue: 0,
        cost: 0,
      };
      cur.qtySold += netQty;
      cur.qtyReturned += retBaseQty;
      cur.revenue += netItemRevenue;
      cur.cost += netItemCost;
      productPerf.set(item.productId, cur);
    }
  }

  const prevRevenue = inPrevRange.reduce((s, i) => s + i.netRevenue, 0);
  const prevProfit = inPrevRange.reduce((s, i) => s + i.netProfit, 0);
  const prevOrders = inPrevRange.length;

  const invoiceCount = inRange.length;
  const profitMargin = netRevenue > 0 ? Math.round((netProfit / netRevenue) * 1000) / 10 : 0;
  const totalGrossQty = itemsSold + itemsReturned;
  const returnRate = totalGrossQty > 0 ? Math.round((itemsReturned / totalGrossQty) * 1000) / 10 : 0;
  const avgOrderValue = invoiceCount > 0 ? Math.round(netRevenue / invoiceCount) : 0;

  let inventoryValue = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const productById = new Map<number, Product>();

  for (const p of products) {
    productById.set(p.id, p);
    for (const b of p.batches) {
      inventoryValue += b.remainingQty * b.importPrice;
    }
    if (p.totalStock <= 0) outOfStockCount += 1;
    else if (p.totalStock <= p.lowStockThreshold) lowStockCount += 1;
  }

  // Daily series (7 or 14 or 30 days depending on period)
  const chartDays = period === 'today' ? 7 : period === '7d' ? 7 : 14;
  const dailyMap = new Map<string, { revenue: number; profit: number; orders: number }>();
  const dayKeys: string[] = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = formatDateISO(d);
    dayKeys.push(key);
    dailyMap.set(key, { revenue: 0, profit: 0, orders: 0 });
  }
  for (const inv of invoices) {
    const key = formatDateISO(new Date(inv.createdAt));
    const bucket = dailyMap.get(key);
    if (bucket) {
      bucket.revenue += inv.netRevenue;
      bucket.profit += inv.netProfit;
      bucket.orders += 1;
    }
  }
  const dailySeries = dayKeys.map((date) => {
    const [, m, d] = date.split('-');
    const b = dailyMap.get(date)!;
    return {
      date,
      label: `${d}/${m}`,
      revenue: Math.round(b.revenue),
      profit: Math.round(b.profit),
      orders: b.orders,
    };
  });

  // Top products
  const topProducts = Array.from(productPerf.values())
    .filter((x) => x.qtySold > 0)
    .map((x) => {
      const profit = x.revenue - x.cost;
      const margin = x.revenue > 0 ? Math.round((profit / x.revenue) * 1000) / 10 : 0;
      const prod = productById.get(x.productId);
      return {
        productId: x.productId,
        barcode: x.barcode,
        name: x.name,
        qtySold: x.qtySold,
        revenue: x.revenue,
        profit,
        margin,
        currentStock: prod ? prod.totalStock : 0,
      };
    })
    .sort((a, b) => b.profit - a.profit || b.revenue - a.revenue)
    .slice(0, 6);

  // Velocity across last 14 days for restock planning
  const fourteenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13);
  const recentQtyByProduct = new Map<number, number>();
  for (const inv of invoices) {
    if (new Date(inv.createdAt) >= fourteenDaysAgo) {
      for (const item of inv.items) {
        const conv = Math.max(1, item.conversionQty || 1);
        const net = Math.max(0, item.qty - item.returnedQty) * conv;
        recentQtyByProduct.set(item.productId, (recentQtyByProduct.get(item.productId) || 0) + net);
      }
    }
  }

  const restockSuggestions = products
    .map((p) => {
      const sold14d = recentQtyByProduct.get(p.id) || 0;
      const avgDailySales = Math.round((sold14d / 14) * 10) / 10;
      const daysRemaining =
        avgDailySales > 0 ? Math.floor(p.totalStock / avgDailySales) : p.totalStock <= 0 ? 0 : null;
      const isUrgent =
        p.totalStock <= p.lowStockThreshold || (daysRemaining !== null && daysRemaining <= 7);
      if (!isUrgent) return null;

      const target14d = Math.max(p.lowStockThreshold * 2, Math.ceil(avgDailySales * 14));
      const suggestedOrderQty = Math.max(5, target14d - p.totalStock);
      return {
        productId: p.id,
        barcode: p.barcode,
        name: p.name,
        currentStock: p.totalStock,
        avgDailySales,
        daysRemaining,
        suggestedOrderQty,
        latestImportPrice: p.latestImportPrice,
        estimatedBudget: suggestedOrderQty * p.latestImportPrice,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.currentStock - b.currentStock)
    .slice(0, 6);

  // Slow movers (stock remaining, old batch > 14 days, low sales)
  const slowMovers = products
    .map((p) => {
      if (p.totalStock <= 0) return null;
      const activeBatches = p.batches.filter((b) => b.remainingQty > 0);
      if (activeBatches.length === 0) return null;
      const oldest = activeBatches[0];
      const daysOld = Math.max(
        0,
        Math.floor((now.getTime() - new Date(oldest.importDate).getTime()) / (1000 * 60 * 60 * 24)),
      );
      const sold = productPerf.get(p.id)?.qtySold || 0;
      if (daysOld < 14 && sold > 0) return null;
      const val = activeBatches.reduce((s, b) => s + b.remainingQty * b.importPrice, 0);
      if (sold >= p.totalStock) return null;
      return {
        productId: p.id,
        barcode: p.barcode,
        name: p.name,
        currentStock: p.totalStock,
        inventoryValue: val,
        daysSinceOldestBatch: daysOld,
        qtySoldInPeriod: sold,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.daysSinceOldestBatch - a.daysSinceOldestBatch || b.inventoryValue - a.inventoryValue)
    .slice(0, 5);

  // Price alerts: detect when latest batch import price increased compared to previous batch
  const priceAlerts = products
    .map((p) => {
      if (p.batches.length < 2) return null;
      const prev = p.batches[p.batches.length - 2];
      const latest = p.batches[p.batches.length - 1];
      if (prev.importPrice <= 0 || latest.importPrice === prev.importPrice) return null;
      const changePct =
        Math.round(((latest.importPrice - prev.importPrice) / prev.importPrice) * 1000) / 10;
      if (changePct < 5) return null; // Alert when import price rose >= 5%
      const currentMarginPct =
        p.sellPrice > 0
          ? Math.round(((p.sellPrice - latest.importPrice) / p.sellPrice) * 1000) / 10
          : 0;
      return {
        productId: p.id,
        barcode: p.barcode,
        name: p.name,
        previousImportPrice: prev.importPrice,
        latestImportPrice: latest.importPrice,
        priceChangePct: changePct,
        sellPrice: p.sellPrice,
        currentMarginPct,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.priceChangePct - a.priceChangePct);

  // Compute business health score (0-100)
  let score = 70;
  const reasons: string[] = [];

  if (invoiceCount === 0) {
    score = 60;
    reasons.push('Chưa có hóa đơn bán hàng nào trong kỳ đang xem.');
  } else {
    if (profitMargin >= 25) {
      score += 15;
      reasons.push(`Biên lợi nhuận tốt (${profitMargin}%), cửa hàng sinh lời ổn định.`);
    } else if (profitMargin >= 15) {
      score += 8;
      reasons.push(`Biên lợi nhuận đạt mức khá (${profitMargin}%).`);
    } else if (profitMargin < 10) {
      score -= 15;
      reasons.push(`Biên lợi nhuận thấp (${profitMargin}%), cần kiểm tra lại giá nhập & giảm giá.`);
    }

    if (returnRate <= 3) {
      score += 8;
      reasons.push(`Tỷ lệ trả hàng thấp (${returnRate}%), khách hàng hài lòng.`);
    } else if (returnRate > 10) {
      score -= 15;
      reasons.push(`Tỷ lệ trả hàng cao (${returnRate}%), cần kiểm tra chất lượng hàng bán ra.`);
    }
  }

  if (outOfStockCount > 0) {
    score -= Math.min(15, outOfStockCount * 5);
    reasons.push(`Đang có ${outOfStockCount} mặt hàng hết sạch trong kho.`);
  } else if (lowStockCount > 0) {
    score -= Math.min(8, lowStockCount * 2);
    reasons.push(`Có ${lowStockCount} sản phẩm sắp hết hàng cần nhập sớm.`);
  } else if (products.length > 0) {
    score += 7;
    reasons.push('Tồn kho các sản phẩm đều ở mức an toàn.');
  }

  if (priceAlerts.length > 0) {
    score -= 4;
    reasons.push(`Phát hiện ${priceAlerts.length} sản phẩm tăng giá nhập ở lô mới nhất.`);
  }

  score = Math.max(15, Math.min(100, Math.round(score)));
  const healthLabel =
    score >= 85
      ? 'Kinh doanh rất tốt'
      : score >= 70
        ? 'Hoạt động ổn định'
        : score >= 50
          ? 'Cần chú ý cải thiện'
          : 'Cần xử lý gấp';
  const healthColor: 'emerald' | 'blue' | 'amber' | 'rose' =
    score >= 85 ? 'emerald' : score >= 70 ? 'blue' : score >= 50 ? 'amber' : 'rose';

  // Build readable AI Insight Cards
  const insights: AiInsightCard[] = [];

  if (topProducts.length > 0) {
    const star = topProducts[0];
    insights.push({
      id: 'star-product',
      category: 'positive',
      title: `Mặt hàng mang lại lãi cao nhất: ${star.name}`,
      summary: `Đã bán ${star.qtySold} sản phẩm, thu về ${formatVnd(star.revenue)} và lãi thực ${formatVnd(star.profit)} (tỷ suất ${star.margin}%).`,
      recommendation:
        star.currentStock <= 10
          ? `Hiện chỉ còn ${star.currentStock} trong kho — nên ưu tiên nhập thêm sớm để không bị đứt hàng bán chạy.`
          : `Tồn kho hiện còn ${star.currentStock}, nên tiếp tục trưng bày ở vị trí dễ thấy.`,
      metric: `+${formatVnd(star.profit)} lãi`,
    });
  }

  if (priceAlerts.length > 0) {
    const topAlert = priceAlerts[0];
    const suggestedPrice = Math.ceil((topAlert.latestImportPrice * 1.25) / 1000) * 1000;
    insights.push({
      id: 'import-price-alert',
      category: 'price_alert',
      title: `Cảnh báo tăng giá nhập: ${topAlert.name}`,
      summary: `Lô nhập mới nhất có giá ${formatVnd(topAlert.latestImportPrice)}, tăng ${topAlert.priceChangePct}% so với lô trước (${formatVnd(topAlert.previousImportPrice)}). Biên lãi với giá bán hiện tại chỉ còn ${topAlert.currentMarginPct}%.`,
      recommendation:
        topAlert.currentMarginPct < 18
          ? `Cân nhắc điều chỉnh giá bán lên khoảng ${formatVnd(suggestedPrice)} sau khi bán hết lô cũ để giữ mức lãi an toàn.`
          : `Mức lãi vẫn tạm ổn, nhưng nên theo dõi thêm nếu đợt nhập sau tiếp tục tăng giá.`,
      metric: `+${topAlert.priceChangePct}% giá vốn`,
    });
  }

  if (restockSuggestions.length > 0) {
    const totalBudget = restockSuggestions.reduce((s, r) => s + r.estimatedBudget, 0);
    const names = restockSuggestions
      .slice(0, 3)
      .map((r) => `${r.name} (còn ${r.currentStock})`)
      .join(', ');
    insights.push({
      id: 'restock-plan',
      category: 'action',
      title: `Gợi ý nhập thêm ${restockSuggestions.length} mặt hàng sắp hết`,
      summary: `Các sản phẩm cần ưu tiên: ${names}. Dự kiến vốn nhập cho 14 ngày bán tiếp theo khoảng ${formatVnd(totalBudget)}.`,
      recommendation:
        'Kiểm tra bảng "Gợi ý nhập hàng" bên dưới để xem số lượng nên nhập cho từng món và chuẩn bị vốn phù hợp.',
      metric: `${restockSuggestions.length} mặt hàng`,
    });
  }

  if (slowMovers.length > 0) {
    const slow = slowMovers[0];
    insights.push({
      id: 'slow-mover',
      category: 'warning',
      title: `Hàng tồn lâu chưa xoay vòng vốn: ${slow.name}`,
      summary: `Lô cũ nhất đã nằm kho ${slow.daysSinceOldestBatch} ngày, còn tồn ${slow.currentStock} sản phẩm (đọng vốn ${formatVnd(slow.inventoryValue)}).`,
      recommendation:
        'Gợi ý giảm giá nhẹ 5%–10% hoặc bán kèm sản phẩm chạy để thu hồi vốn nhanh hơn.',
      metric: `${slow.daysSinceOldestBatch} ngày tồn`,
    });
  }

  if (itemsReturned > 0) {
    const returnedProds = Array.from(productPerf.values())
      .filter((x) => x.qtyReturned > 0)
      .sort((a, b) => b.qtyReturned - a.qtyReturned);
    const topRet = returnedProds[0];
    insights.push({
      id: 'return-monitor',
      category: 'return_alert',
      title: `Theo dõi hàng khách trả lại (${itemsReturned} sản phẩm)`,
      summary: topRet
        ? `Tổng tiền hoàn khách ${formatVnd(totalRefunded)} (tỷ lệ trả ${returnRate}%). Nhiều nhất là "${topRet.name}" (${topRet.qtyReturned} món).`
        : `Tổng tiền hoàn khách ${formatVnd(totalRefunded)} trong kỳ.`,
      recommendation:
        returnRate > 8
          ? 'Tỷ lệ trả hàng hơi cao — nên kiểm tra lại hạn sử dụng, bao bì hoặc tư vấn kỹ hơn trước khi thanh toán.'
          : 'Hệ thống đã tự động hoàn số lượng trả về đúng lô nhập ban đầu để giữ tồn kho chính xác.',
      metric: `${returnRate}% trả hàng`,
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: 'getting-started',
      category: 'positive',
      title: 'Sẵn sàng phân tích dữ liệu bán hàng',
      summary:
        'Ngay khi cửa hàng phát sinh thêm hóa đơn bán hàng và các lô nhập mới, Trợ lý AI sẽ tự động phân tích mặt hàng lãi cao, dự báo hết hàng và cảnh báo biến động giá nhập.',
      recommendation: 'Hãy thử tạo một vài đơn bán hàng ở mục "Bán hàng" để xem đánh giá chi tiết.',
    });
  }

  return {
    period,
    dbMode,
    summary: {
      netRevenue: Math.round(netRevenue),
      grossRevenue: Math.round(grossRevenue),
      totalDiscount: Math.round(totalDiscount),
      totalRefunded: Math.round(totalRefunded),
      totalCost: Math.round(totalCost),
      netProfit: Math.round(netProfit),
      profitMargin,
      invoiceCount,
      itemsSold,
      itemsReturned,
      returnRate,
      avgOrderValue,
      inventoryValue: Math.round(inventoryValue),
      totalSkuCount: products.length,
      lowStockCount,
      outOfStockCount,
    },
    comparison: {
      revenueChangePct: prevStart ? pctChange(netRevenue, prevRevenue) : null,
      profitChangePct: prevStart ? pctChange(netProfit, prevProfit) : null,
      ordersChangePct: prevStart ? pctChange(invoiceCount, prevOrders) : null,
    },
    healthScore: {
      score,
      label: healthLabel,
      color: healthColor,
      reasons,
    },
    dailySeries,
    topProducts,
    restockSuggestions,
    slowMovers,
    priceAlerts,
    insights,
  };
}

export function answerAiQuestion(
  question: string,
  products: Product[],
  invoices: Invoice[],
  dbMode: 'neon' | 'local',
): AiChatResponse {
  const q = question.toLowerCase().trim();
  const reportToday = buildAnalyticsReport(products, invoices, 'today', dbMode);
  const report30d = buildAnalyticsReport(products, invoices, '30d', dbMode);

  const suggestedQuestions = [
    'Hôm nay bán được bao nhiêu?',
    'Nên nhập thêm hàng gì?',
    'Mặt hàng nào lãi cao nhất?',
    'Có sản phẩm nào tăng giá nhập không?',
    'Kiểm tra hàng tồn lâu và trả hàng',
  ];

  // 1. Today performance
  if (q.includes('hôm nay') || q.includes('bán thế nào') || q.includes('doanh thu')) {
    const s = reportToday.summary;
    const revDiff = reportToday.comparison.revenueChangePct;
    const trendText =
      revDiff === null
        ? ''
        : revDiff >= 0
          ? ` (tăng ${revDiff}% so với hôm qua)`
          : ` (giảm ${Math.abs(revDiff)}% so với hôm qua)`;
    return {
      answer:
        s.invoiceCount === 0
          ? `Hôm nay cửa hàng chưa phát sinh đơn hàng nào. Trong 30 ngày gần nhất, doanh thu đạt ${formatVnd(report30d.summary.netRevenue)} với lãi thực ${formatVnd(report30d.summary.netProfit)} (${report30d.summary.invoiceCount} đơn).`
          : `Hôm nay cửa hàng bán được ${s.invoiceCount} hóa đơn với doanh thu thực ${formatVnd(s.netRevenue)}${trendText}. Sau khi trừ đúng giá vốn từng lô (FIFO), tiền lãi thực đạt ${formatVnd(s.netProfit)} (biên lãi ${s.profitMargin}%).`,
      highlights: [
        { label: 'Doanh thu hôm nay', value: formatVnd(s.netRevenue) },
        { label: 'Lãi thực hôm nay', value: formatVnd(s.netProfit) },
        { label: 'Số đơn hàng', value: `${s.invoiceCount} đơn` },
      ],
      suggestedQuestions,
    };
  }

  // 2. Restock suggestions
  if (q.includes('nhập') && (q.includes('thêm') || q.includes('hết') || q.includes('gì') || q.includes('kho'))) {
    const list = report30d.restockSuggestions;
    if (list.length === 0) {
      return {
        answer:
          'Hiện tại toàn bộ sản phẩm trong kho đều đang có số lượng an toàn, chưa có mặt hàng nào cần nhập gấp.',
        highlights: [
          { label: 'Tổng số mặt hàng', value: `${report30d.summary.totalSkuCount} sản phẩm` },
          { label: 'Tổng vốn tồn kho', value: formatVnd(report30d.summary.inventoryValue) },
        ],
        suggestedQuestions,
      };
    }
    const totalBudget = list.reduce((sum, x) => sum + x.estimatedBudget, 0);
    const lines = list
      .slice(0, 4)
      .map(
        (x) =>
          `• ${x.name}: còn ${x.currentStock}, gợi ý nhập thêm ${x.suggestedOrderQty} (vốn ước tính ${formatVnd(x.estimatedBudget)})`,
      )
      .join('\n');
    return {
      answer: `Có ${list.length} sản phẩm sắp hết hoặc hết hàng cần ưu tiên nhập sớm:\n${lines}\n\nTổng vốn dự kiến cần chuẩn bị khoảng ${formatVnd(totalBudget)}.`,
      highlights: [
        { label: 'Mặt hàng cần nhập', value: `${list.length} sản phẩm` },
        { label: 'Dự kiến vốn nhập', value: formatVnd(totalBudget) },
      ],
      suggestedQuestions,
    };
  }

  // 3. Import price changes across batches
  if (q.includes('giá nhập') || q.includes('tăng giá') || q.includes('lô')) {
    const alerts = report30d.priceAlerts;
    if (alerts.length === 0) {
      return {
        answer:
          'Giá nhập các lô hàng gần đây đều ổn định, chưa phát hiện sản phẩm nào bị tăng giá nhập đáng kể (>= 5%).',
        suggestedQuestions,
      };
    }
    const lines = alerts
      .slice(0, 4)
      .map(
        (a) =>
          `• ${a.name}: giá nhập tăng từ ${formatVnd(a.previousImportPrice)} → ${formatVnd(a.latestImportPrice)} (+${a.priceChangePct}%), biên lãi hiện còn ${a.currentMarginPct}%.`,
      )
      .join('\n');
    return {
      answer: `Phát hiện ${alerts.length} sản phẩm có giá nhập lô mới tăng so với lô trước:\n${lines}\n\nNhờ tính giá vốn theo từng lô (FIFO), hệ thống vẫn giữ đúng lãi cho lô cũ và tự áp giá vốn mới khi sang lô mới. Bạn nên cân nhắc điều chỉnh giá bán cho các món biên lãi dưới 15%.`,
      highlights: [
        { label: 'Sản phẩm tăng giá vốn', value: `${alerts.length} sản phẩm` },
        { label: 'Tăng cao nhất', value: `+${alerts[0].priceChangePct}%` },
      ],
      suggestedQuestions,
    };
  }

  // 4. Best sellers / profit
  if (q.includes('lãi') || q.includes('bán chạy') || q.includes('tốt nhất') || q.includes('lợi nhuận')) {
    const top = report30d.topProducts;
    if (top.length === 0) {
      return {
        answer: 'Chưa có đủ dữ liệu bán hàng trong 30 ngày qua để xếp hạng sản phẩm sinh lời.',
        suggestedQuestions,
      };
    }
    const lines = top
      .slice(0, 4)
      .map(
        (t, idx) =>
          `${idx + 1}. ${t.name}: bán ${t.qtySold}, lãi thực ${formatVnd(t.profit)} (tỷ suất ${t.margin}%)`,
      )
      .join('\n');
    return {
      answer: `Top sản phẩm mang lại lợi nhuận tốt nhất trong 30 ngày qua:\n${lines}\n\nTổng lợi nhuận thực toàn cửa hàng 30 ngày đạt ${formatVnd(report30d.summary.netProfit)} (tỷ suất ${report30d.summary.profitMargin}%).`,
      highlights: [
        { label: 'Lãi thực 30 ngày', value: formatVnd(report30d.summary.netProfit) },
        { label: 'Tỷ suất lợi nhuận', value: `${report30d.summary.profitMargin}%` },
      ],
      suggestedQuestions,
    };
  }

  // 5. Slow movers & returns
  if (q.includes('tồn') || q.includes('chậm') || q.includes('trả hàng') || q.includes('hoàn')) {
    const slow = report30d.slowMovers;
    const s = report30d.summary;
    const slowText =
      slow.length > 0
        ? `Hàng tồn lâu đáng chú ý:\n${slow
            .slice(0, 3)
            .map(
              (x) =>
                `• ${x.name}: tồn ${x.currentStock} (${x.daysSinceOldestBatch} ngày, đọng vốn ${formatVnd(x.inventoryValue)})`,
            )
            .join('\n')}`
        : 'Không có sản phẩm nào tồn đọng lâu bất thường.';
    const retText =
      s.itemsReturned > 0
        ? `Về trả hàng: 30 ngày qua khách trả ${s.itemsReturned} sản phẩm (tỷ lệ ${s.returnRate}%), tổng tiền hoàn ${formatVnd(s.totalRefunded)}.`
        : 'Về trả hàng: 30 ngày qua chưa có đơn trả hàng nào.';
    return {
      answer: `${slowText}\n\n${retText}`,
      highlights: [
        { label: 'Tổng vốn tồn kho', value: formatVnd(s.inventoryValue) },
        { label: 'Tỷ lệ trả hàng', value: `${s.returnRate}%` },
      ],
      suggestedQuestions,
    };
  }

  // Default comprehensive overview
  const s = report30d.summary;
  return {
    answer: `Tổng quan sức khỏe cửa hàng (30 ngày qua): đạt ${report30d.healthScore.score}/100 điểm (${report30d.healthScore.label}).\n• Doanh thu thực: ${formatVnd(s.netRevenue)} (${s.invoiceCount} đơn)\n• Lợi nhuận thực (FIFO): ${formatVnd(s.netProfit)} (${s.profitMargin}%)\n• Vốn hàng đang tồn kho: ${formatVnd(s.inventoryValue)} (${s.totalSkuCount} sản phẩm)\n\nBạn có thể bấm các câu hỏi gợi ý bên dưới để xem chi tiết từng mục.`,
    highlights: [
      { label: 'Điểm sức khỏe', value: `${report30d.healthScore.score}/100` },
      { label: 'Lãi thực 30 ngày', value: formatVnd(s.netProfit) },
      { label: 'Vốn tồn kho', value: formatVnd(s.inventoryValue) },
    ],
    suggestedQuestions,
  };
}
