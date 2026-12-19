"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PALETTE } from "@/lib/constants";
import { formatEUR, formatAxisEUR } from "@/lib/format";

export function GroupBalanceBars({
  data,
}: {
  data: { month: string; ingresos: number; gastos: number; ahorro: number }[];
}) {
  const currentIndex = data.length - 1;
  const current = data[currentIndex];
  // Posición del badge flotante dentro del área de dibujo real (descontando
  // el ancho del eje Y y el margen derecho), para que no se desplace sobre
  // el eje al variar el ancho del contenedor.
  const axisWidth = 56;
  const rightMargin = 8;
  const badgeLeft = `calc(${axisWidth}px + (100% - ${axisWidth + rightMargin}px) * ${(currentIndex + 0.5) / data.length})`;

  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} barGap={6} margin={{ top: 28, right: rightMargin, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" />
          <YAxis tickLine={false} axisLine={false} fontSize={12} stroke="hsl(var(--muted-foreground))" width={axisWidth} tickFormatter={formatAxisEUR} />
          <Tooltip
            cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
            contentStyle={{ borderRadius: 12, border: "1px solid hsl(var(--border))", fontSize: 12 }}
            formatter={(v: number, n) => [
              formatEUR(v),
              n === "ingresos" ? "Ingresos" : n === "gastos" ? "Gastos" : "Ahorro",
            ]}
          />
          {/* El mes en curso se muestra a toda intensidad; los anteriores, atenuados
              (sirven de contexto, no son el foco), igual que el "mes destacado"
              de referencia. */}
          <Bar dataKey="ingresos" name="ingresos" radius={[6, 6, 0, 0]} maxBarSize={20}>
            {data.map((_, i) => (
              <Cell key={i} fill={PALETTE.lila} fillOpacity={i === currentIndex ? 1 : 0.35} />
            ))}
          </Bar>
          <Bar dataKey="gastos" name="gastos" radius={[6, 6, 0, 0]} maxBarSize={20}>
            {data.map((_, i) => (
              <Cell key={i} fill={PALETTE.mint} fillOpacity={i === currentIndex ? 1 : 0.35} />
            ))}
          </Bar>
          <Bar dataKey="ahorro" name="ahorro" radius={[6, 6, 0, 0]} maxBarSize={20}>
            {data.map((_, i) => (
              <Cell key={i} fill={PALETTE.peach} fillOpacity={i === currentIndex ? 1 : 0.35} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      {current && (
        <div
          className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-full border border-border/60 bg-card px-2.5 py-1 text-xs font-bold shadow-md"
          style={{ left: badgeLeft, color: current.ahorro >= 0 ? PALETTE.mintInk : PALETTE.peachInk }}
        >
          {current.ahorro >= 0 ? "+" : "−"}{formatEUR(Math.abs(current.ahorro))}
        </div>
      )}
    </div>
  );
}
