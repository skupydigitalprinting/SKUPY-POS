import React from 'react'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, BarChart, Bar, PieChart, Pie, Cell,
} from 'recharts'
import { formatCompact, formatQty, formatRupiah } from '../utils/helpers'

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div
      className="rounded-xl p-3 text-xs"
      style={{
        background: 'rgba(28, 28, 40, 0.95)',
        backdropFilter: 'blur(12px)',
        border: '1px solid var(--border-strong)',
        boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
      }}
    >
      <div
        className="font-semibold mb-2"
        style={{ color: 'var(--text-secondary)', fontFamily: 'Syne' }}
      >
        {label}
      </div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2 mb-0.5">
          <div className="w-2 h-2 rounded-full" style={{ background: p.color || p.payload?.fill }} />
          <span style={{ color: 'var(--text-primary)' }}>
            {p.dataKey === 'omzet' ? formatRupiah(p.value) : `${p.value} trx`}
          </span>
        </div>
      ))}
    </div>
  )
}

export function RevenueChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ left: -8, right: 0, top: 8, bottom: 0 }}>
        <defs>
          <linearGradient id="omzetGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.4} />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
        <XAxis
          dataKey="day"
          tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v) => formatCompact(v)}
        />
        <Tooltip content={<CustomTooltip />} cursor={{ stroke: 'rgba(139,92,246,0.2)' }} />
        <Area
          type="monotone"
          dataKey="omzet"
          stroke="#8b5cf6"
          strokeWidth={2.5}
          fill="url(#omzetGrad)"
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function TransactionChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ left: -10, right: 0, top: 8, bottom: 0 }}>
        <defs>
          <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10d98a" stopOpacity={1} />
            <stop offset="100%" stopColor="#10d98a" stopOpacity={0.4} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
        <XAxis
          dataKey="day"
          tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
          axisLine={false}
          tickLine={false}
          allowDecimals={false}
        />
        <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.02)' }} />
        <Bar dataKey="transaksi" fill="url(#barGrad)" radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function CategoryChart({ pieData, catMode, colors }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <PieChart>
        <Pie data={pieData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} paddingAngle={3} dataKey="value" stroke="none">
          {pieData.map((_, i) => (<Cell key={i} fill={colors[i % colors.length]} />))}
        </Pie>
        <Tooltip
          contentStyle={{ background: 'rgba(28,28,40,0.95)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 11 }}
          formatter={(v) => catMode === 'produk' ? `${v} produk` : `${formatQty(v)} terjual`}
        />
      </PieChart>
    </ResponsiveContainer>
  )
}
