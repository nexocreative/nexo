"use client";

import * as React from "react";
import { Area, AreaChart, ResponsiveContainer } from "recharts";

/** Mini gráfica de tendencia para una stat tile (sin ejes ni grid). */
export function Sparkline({
  data,
  color,
  height = 56,
}: {
  data: { value: number }[];
  color: string;
  height?: number;
}) {
  // React.useId() incluye ":" (p.ej. ":r0:"), inválido como id referenciado
  // vía url(#...) en algunos navegadores: se limpia antes de usarlo.
  const gradientId = `spark-${React.useId().replace(/:/g, "")}`;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.35} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          type="monotone"
          dataKey="value"
          stroke={color}
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
