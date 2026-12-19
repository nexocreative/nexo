"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PALETTE } from "@/lib/constants";
import { formatEUR, formatAxisEUR } from "@/lib/format";

type MonthRow = { month: string; ingresos: number; gastos: number; ahorro: number };

/** Verde si se ahorró ese mes, melocotón si se gastó más de lo aportado. */
function ahorroColor(value: number): string {
  return value >= 0 ? PALETTE.mint : PALETTE.peach;
}

function BalanceTooltip({ active, payload }: { active?: boolean; payload?: { payload: MonthRow }[] }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-bold text-foreground">{row.month}</p>
      <p className="flex items-center justify-between gap-4" style={{ color: PALETTE.lilaInk }}>
        <span>Ingresos</span><span className="font-semibold">{formatEUR(row.ingresos)}</span>
      </p>
      <p className="flex items-center justify-between gap-4 text-muted-foreground">
        <span>Gastos</span><span className="font-semibold">{formatEUR(row.gastos)}</span>
      </p>
      <p className="mt-1 flex items-center justify-between gap-4 border-t border-border/60 pt-1" style={{ color: ahorroColor(row.ahorro) === PALETTE.mint ? PALETTE.mintInk : PALETTE.peachInk }}>
        <span>Ahorro</span><span className="font-semibold">{row.ahorro >= 0 ? "+" : "−"}{formatEUR(Math.abs(row.ahorro))}</span>
      </p>
    </div>
  );
}

export function GroupBalanceBars({ data }: { data: MonthRow[] }) {
  const currentIndex = data.length - 1;

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 28, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" />
        <YAxis tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" width={56} tickFormatter={formatAxisEUR} />
        <ReferenceLine y={0} stroke="hsl(var(--border))" />
        <Tooltip cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} content={<BalanceTooltip />} />
        {/* Una sola serie (ahorro), con polaridad por color: verde = se ahorró
            ese mes, melocotón = se gastó de más. El mes actual se ve a toda
            intensidad; los anteriores quedan atenuados (son contexto). */}
        <Bar dataKey="ahorro" radius={[6, 6, 6, 6]} maxBarSize={28}>
          {data.map((row, i) => (
            <Cell key={i} fill={ahorroColor(row.ahorro)} fillOpacity={i === currentIndex ? 1 : 0.4} />
          ))}
          <LabelList
            dataKey="ahorro"
            content={(props) => {
              const { x, y, width, height, value, index } = props as {
                x: number; y: number; width: number; height: number; value: number; index: number;
              };
              if (index !== currentIndex) return null;
              const positive = value >= 0;
              const text = `${positive ? "+" : "−"}${formatEUR(Math.abs(value))}`;
              const boxWidth = text.length * 6.6 + 16;
              const cx = x + width / 2;
              // Remate del bloque: arriba si crece hacia arriba (positivo), abajo si crece hacia abajo.
              const capY = positive ? y : y + height;
              const boxY = positive ? capY - 30 : capY + 10;
              const fg = positive ? PALETTE.mintInk : PALETTE.peachInk;
              return (
                <g>
                  <rect
                    x={cx - boxWidth / 2}
                    y={boxY}
                    width={boxWidth}
                    height={22}
                    rx={11}
                    fill="hsl(var(--card))"
                    stroke="hsl(var(--border))"
                  />
                  <text x={cx} y={boxY + 15} textAnchor="middle" fontSize={11} fontWeight={700} fill={fg}>
                    {text}
                  </text>
                </g>
              );
            }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
