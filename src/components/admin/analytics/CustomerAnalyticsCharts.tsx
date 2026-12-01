"use client";

import React from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

export function TrafficTrendChart({
  data,
}: {
  data: { label: string; pageViews: number; uniqueVisitors: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="colorPv" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#2563eb" stopOpacity={0.2} />
            <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="colorUv" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#09090b" stopOpacity={0.2} />
            <stop offset="95%" stopColor="#09090b" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
        <XAxis dataKey="label" stroke="#71717a" fontSize={11} tickLine={false} />
        <YAxis stroke="#71717a" fontSize={11} tickLine={false} />
        <Tooltip
          contentStyle={{
            backgroundColor: "#09090b",
            color: "#ffffff",
            borderRadius: "10px",
            fontSize: "12px",
            border: "none",
          }}
        />
        <Area
          type="monotone"
          dataKey="pageViews"
          stroke="#2563eb"
          strokeWidth={2}
          fillOpacity={1}
          fill="url(#colorPv)"
          name="Page Views"
        />
        <Area
          type="monotone"
          dataKey="uniqueVisitors"
          stroke="#09090b"
          strokeWidth={2}
          fillOpacity={1}
          fill="url(#colorUv)"
          name="Unique Visitors"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function RevenueVelocityChart({
  data,
}: {
  data: { label: string; revenueINR: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
        <XAxis dataKey="label" stroke="#71717a" fontSize={11} tickLine={false} />
        <YAxis stroke="#71717a" fontSize={11} tickLine={false} />
        <Tooltip
          contentStyle={{
            backgroundColor: "#09090b",
            color: "#ffffff",
            borderRadius: "10px",
            fontSize: "12px",
            border: "none",
          }}
          formatter={(val: any) => [`₹${val}`, "Revenue"]}
        />
        <Bar dataKey="revenueINR" fill="#09090b" radius={[6, 6, 0, 0]} name="revenueINR" />
      </BarChart>
    </ResponsiveContainer>
  );
}
