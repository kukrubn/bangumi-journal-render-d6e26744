"use client";
import { BarChart, Bar, ResponsiveContainer, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import type { DashboardData } from "@/lib/domain/dashboard";

export default function RatingChart({ ratings }: { ratings: DashboardData["stats"]["ratings"] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={1}>
      <BarChart data={ratings} margin={{ top: 10, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
        <CartesianGrid stroke="var(--line)" vertical={false} strokeDasharray="3 4" />
        <XAxis
          dataKey="name"
          tickLine={false}
          axisLine={false}
          interval={0}
          tick={{ fill: "var(--muted)", fontSize: 12 }}
        />
        <YAxis
          allowDecimals={false}
          width={30}
          tickLine={false}
          axisLine={false}
          tick={{ fill: "var(--muted)", fontSize: 12 }}
        />
        <Tooltip
          labelFormatter={(label) => label + " 分"}
          contentStyle={{
            background: "var(--surface)",
            borderColor: "var(--line)",
            color: "var(--ink)",
          }}
          cursor={{ fill: "var(--tint)" }}
        />
        <Bar
          name="番剧数"
          unit=" 部"
          dataKey="count"
          fill="var(--brand)"
          radius={[4, 4, 0, 0]}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
