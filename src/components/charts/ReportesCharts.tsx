import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCurrency } from '../../lib/utils';

export interface CategorySlice {
  name: string;
  value: number;
}

export interface MonthlySummaryRow {
  periodo: string;
  label: string;
  ingresos: number;
  egresos: number;
  kwh: number;
}

const INCOME_COLORS = ['#10B981', '#3B82F6', '#06B6D4', '#8B5CF6', '#F59E0B', '#EC4899'];
const EXPENSE_COLORS = ['#EF4444', '#F97316', '#F59E0B', '#EC4899', '#8B5CF6', '#64748B'];

export function CategoryPieChart({
  data,
  variant,
  emptyLabel,
}: {
  data: CategorySlice[];
  variant: 'income' | 'expense';
  emptyLabel: string;
}) {
  if (data.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-xs text-slate-400">
        {emptyLabel}
      </div>
    );
  }

  const palette = variant === 'income' ? INCOME_COLORS : EXPENSE_COLORS;

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={48}
            outerRadius={82}
            paddingAngle={3}
          >
            {data.map((entry, idx) => (
              <Cell key={entry.name} fill={palette[idx % palette.length]} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{
              backgroundColor: '#0F172A',
              borderColor: '#334155',
              borderRadius: '0.5rem',
              color: '#F1F5F9',
            }}
            formatter={(value: number) => [formatCurrency(value), 'Total']}
          />
          <Legend wrapperStyle={{ fontSize: '11px' }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ConsolidatedComparisonChart({ data }: { data: MonthlySummaryRow[] }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
          <XAxis dataKey="label" stroke="#94A3B8" fontSize={11} />
          <YAxis stroke="#94A3B8" fontSize={11} tickFormatter={(v) => `S/${v}`} />
          <Tooltip
            contentStyle={{
              backgroundColor: '#0F172A',
              borderColor: '#334155',
              borderRadius: '0.5rem',
              color: '#F1F5F9',
            }}
            formatter={(value: number, name: string) => [formatCurrency(value), name]}
          />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Bar dataKey="ingresos" name="Ingresos" fill="#10B981" radius={[4, 4, 0, 0]} />
          <Bar dataKey="egresos" name="Egresos" fill="#EF4444" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
