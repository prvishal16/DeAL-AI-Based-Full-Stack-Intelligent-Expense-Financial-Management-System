import { useId } from 'react';
import type { NetWorthPoint, CategorySlice } from '../lib/finance';
import { formatDate, monthShortLabel } from '../lib/dates';
import { formatMoney } from '../lib/money';
export function DonutChart({
  slices,
  size = 190,
  centerLabel = "Expenses"
}: {
  slices: CategorySlice[];
  size?: number;
  centerLabel?: string;
}) {
  const positive = slices.filter(slice => slice.amountMinor > 0);
  const total = positive.reduce((sum, slice) => sum + slice.amountMinor, 0);
  const stroke = Math.max(16, Math.round(size * 0.12));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return <div className="donut-wrap" style={{
    width: size,
    height: size
  }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={total > 0 ? `Spending by category: ${positive.map(slice => `${slice.name} ${formatMoney(slice.amountMinor)}`).join(', ')}` : "No expenses in this period yet"}>
        
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
        
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {positive.map((slice, index) => {
          const fraction = total > 0 ? slice.amountMinor / total : 0;
          const length = fraction * circumference;
          const dashOffset = -offset;
          offset += length;
          return <circle key={`${slice.categoryId ?? 'none'}-${index}`} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={slice.color} strokeWidth={stroke} strokeDasharray={`${Math.max(0, length - 1.5)} ${circumference}`} strokeDashoffset={dashOffset} strokeLinecap="butt">
                
                <title>{`${slice.name}: ${formatMoney(slice.amountMinor)} (${(fraction * 100).toFixed(1)} %)`}</title>
              </circle>;
        })}
        </g>
      </svg>
      <div className="donut-center">
        <span>{centerLabel}</span>
        <strong>{total > 0 ? formatMoney(total) : '–'}</strong>
      </div>
    </div>;
}
export function IncomeExpenseBars({
  data
}: {
  data: {
    month: string;
    label?: string;
    incomeMinor: number;
    netSpendMinor: number;
  }[];
}) {
  const width = 640;
  const height = 260;
  const padding = {
    top: 18,
    right: 12,
    bottom: 28,
    left: 12
  };
  const chartHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(1, ...data.flatMap(entry => [entry.incomeMinor, entry.netSpendMinor]));
  const groupWidth = (width - padding.left - padding.right) / Math.max(1, data.length);
  const barWidth = Math.min(26, groupWidth * 0.28);
  const gridLines = 4;
  const labelFor = (value: number) => {
    if (value >= 100_000) return `${Math.round(value / 100_000)}k €`;
    if (value >= 1_000) return `${Math.round(value / 100_000) / 10}k €`;
    return `${Math.round(value / 100)} €`;
  };
  return <div className="chart-scroll" tabIndex={0}>
      <svg viewBox={`0 0 ${width} ${height}`} className="bar-chart" role="img" aria-label={`Income and expenses: ${data.map(entry => `${monthShortLabel(entry.month)} Income ${formatMoney(entry.incomeMinor)}, Expenses ${formatMoney(entry.netSpendMinor)}`).join('; ')}`}>
        
        {Array.from({
        length: gridLines + 1
      }, (_, index) => {
        const y = padding.top + chartHeight / gridLines * index;
        const value = maxValue - maxValue / gridLines * index;
        return <g key={index}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="chart-grid" />
              <text x={width - padding.right} y={y - 4} className="chart-axis-label" textAnchor="end">
                {labelFor(value)}
              </text>
            </g>;
      })}
        {data.map((entry, index) => {
        const center = padding.left + groupWidth * index + groupWidth / 2;
        const incomeHeight = entry.incomeMinor / maxValue * chartHeight;
        const expenseHeight = entry.netSpendMinor / maxValue * chartHeight;
        return <g key={entry.month}>
              <rect x={center - barWidth - 2} y={padding.top + chartHeight - incomeHeight} width={barWidth} height={Math.max(0, incomeHeight)} rx={4} className="bar-income">
                
                <title>{`${monthShortLabel(entry.month)} Income: ${formatMoney(entry.incomeMinor)}`}</title>
              </rect>
              <rect x={center + 2} y={padding.top + chartHeight - expenseHeight} width={barWidth} height={Math.max(0, expenseHeight)} rx={4} className="bar-expense">
                
                <title>{`${monthShortLabel(entry.month)} Expenses: ${formatMoney(entry.netSpendMinor)}`}</title>
              </rect>
              <text x={center} y={height - 8} textAnchor="middle" className="chart-axis-label">
                {monthShortLabel(entry.month)}
              </text>
            </g>;
      })}
      </svg>
      <div className="chart-legend">
        <span><i className="legend-dot income" /> Income</span>
        <span><i className="legend-dot expense" /> Expenses</span>
      </div>
    </div>;
}
export function NetWorthChart({
  data
}: {
  data: NetWorthPoint[];
}) {
  const width = 640;
  const height = 220;
  const padding = {
    top: 20,
    right: 16,
    bottom: 26,
    left: 16
  };
  const values = data.map(point => point.netMinor);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const range = max - min || 1;
  const xAt = (index: number) => padding.left + index / Math.max(1, data.length - 1) * (width - padding.left - padding.right);
  const yAt = (value: number) => padding.top + (1 - (value - min) / range) * (height - padding.top - padding.bottom);
  const points = data.map((point, index) => `${xAt(index)},${yAt(point.netMinor)}`).join(' ');
  const area = `${padding.left},${height - padding.bottom} ${points} ${width - padding.right},${height - padding.bottom}`;
  const gradientId = useId().replace(/:/g, '');
  return <div className="chart-scroll" tabIndex={0}>
      <svg viewBox={`0 0 ${width} ${height}`} className="line-chart" role="img" aria-label={`Net worth: ${data.map(point => `${monthShortLabel(point.month)} ${formatMoney(point.netMinor)}`).join(', ')}`}>
        
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {data.map((point, index) => <text key={point.month} x={xAt(index)} y={height - 6} textAnchor="middle" className="chart-axis-label">
          
            {monthShortLabel(point.month)}
          </text>)}
        {min < 0 ? <line x1={padding.left} x2={width - padding.right} y1={yAt(0)} y2={yAt(0)} className="chart-grid" /> : null}
        <polygon points={area} fill={`url(#${gradientId})`} />
        <polyline points={points} fill="none" className="line-path" />
        {data.map((point, index) => <circle key={point.month} cx={xAt(index)} cy={yAt(point.netMinor)} r={3.5} className="line-point">
            <title>{`${monthShortLabel(point.month)}: ${formatMoney(point.netMinor)}`}</title>
          </circle>)}
      </svg>
    </div>;
}
export function SpendingHeatmap({
  data,
  weeks = 14
}: {
  data: {
    date: string;
    amountMinor: number;
  }[];
  weeks?: number;
}) {
  const map = new Map(data.map(entry => [entry.date, entry.amountMinor]));
  const values = data.map(entry => entry.amountMinor).filter(value => value > 0);
  const max = Math.max(1, ...values);
  const end = data.length > 0 ? new Date(`${data[data.length - 1].date}T12:00:00`) : new Date();
  const totalDays = weeks * 7;
  const start = new Date(end);
  start.setDate(start.getDate() - totalDays + 1);
  const cells: {
    date: string;
    amount: number;
    level: number;
  }[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    const cursor = new Date(start);
    cursor.setDate(start.getDate() + i);
    const date = cursor.toISOString().slice(0, 10);
    const amount = map.get(date) ?? 0;
    const ratio = amount / max;
    const level = amount === 0 ? 0 : ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
    cells.push({
      date,
      amount,
      level
    });
  }
  const columns: typeof cells[] = [];
  for (let i = 0; i < cells.length; i += 7) columns.push(cells.slice(i, i + 7));
  return <div className="heatmap-wrap">
      <div className="heatmap" role="img" aria-label={`Spending heatmap. ${formatMoney(values.reduce((sum, value) => sum + value, 0))} across ${values.length} recorded days.`}>
        
        {columns.map((column, index) => <div className="heatmap-column" key={index}>
            {column.map(cell => <span key={cell.date} className={`heat-cell heat-${cell.level}`} title={`${formatDate(cell.date)}: ${cell.amount > 0 ? formatMoney(cell.amount) : "no expenses"}`} />)}
          </div>)}
      </div>
      <div className="heatmap-legend">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map(level => <i key={level} className={`heat-cell heat-${level}`} />)}
        <span>More</span>
      </div>
    </div>;
}