/** Purpose: Charts real execution aggregates and links plotted outcomes to History. */

import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/features/playground/workspace-controls";
import { historyOutcomes, type AnalyticsData, type HistoryOutcome } from "@/features/workspace/history-data";
import type { ScheduleOccurrence } from "@/features/workspace/schedule-data";
import type { HealthOutcome } from "@/features/workspace/monitor-data";

type Series = { key: string; label: string; color: string };
const latency = [
  { key: "duration", label: "Average", color: "var(--chart-blue)" },
  { key: "median", label: "Median", color: "var(--chart-green)" },
  { key: "p95", label: "P95", color: "var(--chart-amber)" },
];
const outcomes = [
  { key: "passed", status: "PASS", color: "var(--chart-green)" },
  { key: "failed", status: "FAIL", color: "var(--chart-red)" },
  { key: "errors", status: "ERROR", color: "var(--chart-amber)" },
  { key: "cancelled", status: "CANCELLED", color: "var(--chart-gray)" },
  { key: "skipped", status: "SKIPPED", color: "var(--chart-purple)" },
] as const;
const series = outcomes.map((item) => ({ ...item, label: historyOutcomes[item.status] }));
const axis = { fill: "var(--chart-axis)", fontSize: 12 };
const grid = { vertical: false, stroke: "var(--chart-grid)", strokeDasharray: "2 5" };
const baseline = { stroke: "var(--chart-border)" };

// Keep the Recharts keyboard accessibility layer. Pointer focus must not draw
// the browser's full white rectangle; keyboard navigation still gets a ring.
function ChartPlot({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={"dp-chart-plot " + className}
    onPointerDownCapture={(event) => { event.currentTarget.dataset.chartInput = "pointer"; }}
    onPointerUpCapture={(event) => {
      if (!event.currentTarget.contains(document.activeElement)) delete event.currentTarget.dataset.chartInput;
    }}
    onPointerCancelCapture={(event) => { delete event.currentTarget.dataset.chartInput; }}
    onKeyDownCapture={(event) => { delete event.currentTarget.dataset.chartInput; }}
    onBlurCapture={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.chartInput;
    }}>{children}</div>;
}

type TooltipEntry = { name?: unknown; dataKey?: unknown; value?: unknown; color?: string; payload?: { fill?: string } };
function ChartTooltip({ active, payload, label, entries, unit = "", total, formatLabel }: {
  active?: boolean; payload?: readonly TooltipEntry[]; label?: unknown; entries: readonly Series[]; unit?: string; total?: number;
  formatLabel?: (value: unknown) => string;
}) {
  if (!active || !payload?.length) return null;
  const values = payload.filter((entry) => typeof entry.value === "number" && Number.isFinite(entry.value));
  if (!values.length) return null;
  const heading = formatLabel ? formatLabel(label) : total === undefined ? dayLabel(label, true) : "Execution outcomes";
  return <div className="dp-chart-tooltip" role="status" aria-live="polite">
    {heading && <strong>{heading}</strong>}
    {values.map((entry, index) => {
      const meta = entries.find((item) => item.key === entry.dataKey || item.label === entry.name);
      const value = Number(entry.value);
      return <div className="dp-chart-tooltip-row" key={String(entry.name ?? entry.dataKey) + index}>
        <i aria-hidden="true" style={{ backgroundColor: meta?.color ?? entry.payload?.fill ?? entry.color }} />
        <span>{meta?.label ?? String(entry.name ?? entry.dataKey ?? "Value")}</span>
        <b>{number.format(value)}{unit}{total ? " · " + share.format(value / total) : ""}</b>
      </div>;
    })}
  </div>;
}
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const exactDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const share = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export function MonitorLatencyChart({ rows }: { rows: { time: string; ms: number | null; outcome: HealthOutcome }[] }) {
  const hourly = rows.length > 1 && +new Date(rows[1].time) - +new Date(rows[0].time) < 3_600_000;
  const tick = (value: string) => hourly ? new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const tooltip = (value: unknown) => typeof value === "string" ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
  const points = rows.filter(({ ms }) => ms !== null).length;
  return <div className="dp-monitor-chart" role="group" aria-label="Response time in milliseconds">
    <ChartPlot><ResponsiveContainer width="100%" height={155}>
      <LineChart data={rows} margin={{ top: 8, left: 0, right: 12, bottom: 4 }}>
        <CartesianGrid {...grid} />
        <YAxis width={44} tick={axis} axisLine={false} tickLine={false} />
        <XAxis dataKey="time" tick={axis} tickLine={false} minTickGap={28} tickFormatter={tick} />
        <Tooltip cursor={false} content={<ChartTooltip entries={[{ key: "ms", label: "Average response", color: "var(--chart-blue)" }]} unit=" ms" formatLabel={tooltip} />} />
        <Line dataKey="ms" stroke="var(--chart-blue)" strokeWidth={2} dot={points <= 12 ? { r: 2 } : false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer></ChartPlot>
  </div>;
}

export function ScheduleDurationChart({ rows }: { rows: ScheduleOccurrence[] }) {
  const points = rows.filter(({ historyId, startedAt, finishedAt }) => historyId && startedAt && finishedAt).slice(0, 15).reverse()
    .map(({ startedAt, finishedAt }, index) => ({ index: index + 1, ms: Math.max(0, +new Date(finishedAt!) - +new Date(startedAt!)) }));
  if (!points.length) return null;
  return <div className="dp-schedule-chart" role="group" aria-label="Recent execution duration">
    <p className="dp-help-line">Duration (ms) · {points.length} completed runs</p>
    <ChartPlot><ResponsiveContainer width="100%" height={115}>
      <LineChart data={points} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid {...grid} /><XAxis dataKey="index" hide /><YAxis width={46} tick={axis} axisLine={false} tickLine={false} />
        <Tooltip cursor={false} content={<ChartTooltip entries={[{ key: "ms", label: "Duration", color: "var(--chart-blue)" }]} unit=" ms" />} />
        <Line dataKey="ms" stroke="var(--chart-blue)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer></ChartPlot>
  </div>;
}

function useLegend() {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  return { hidden, change(key: string, available: readonly string[]) {
    setHidden((old) => {
      if (!old.has(key) && available.filter((item) => !old.has(item)).length <= 1) return old;
      const next = new Set(available.some((item) => !old.has(item)) ? old : []);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  } };
}

// If refreshed data only contains previously hidden series, show all available
// values rather than leaving an apparently empty chart.
function visibleKeys(available: readonly string[], hidden: Set<string>) {
  const visible = available.filter((key) => !hidden.has(key));
  return visible.length ? visible : [...available];
}

function LegendButtons({ entries, legend, available }: { entries: Series[]; legend: ReturnType<typeof useLegend>; available: readonly string[] }) {
  const visible = visibleKeys(available, legend.hidden);
  return <div className="dp-chart-legend" role="group" aria-label="Chart series">
    {entries.map(({ key, label, color }) => {
      const hasValues = available.includes(key);
      const selected = visible.includes(key);
      const locked = selected && visible.length === 1;
      const content = <><i style={{ backgroundColor: color }} aria-hidden="true" />{label}</>;
      return hasValues ? <button type="button" key={key} className="dp-chart-series" aria-pressed={selected} aria-disabled={locked || undefined}
        title={locked ? "Keep at least one series visible" : (selected ? "Hide " : "Show ") + label}
        onClick={() => { if (!locked) legend.change(key, available); }}>{content}</button>
        : <span key={key} className="dp-chart-series dp-chart-series-empty" title="No values in this range">{content}</span>;
    })}
  </div>;
}

function dayLabel(value: unknown, exact = false) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  return (exact ? exactDate : shortDate).format(new Date(value + "T12:00:00Z"));
}

export default function AnalyticsCharts({ metrics, openHistory }: { metrics: AnalyticsData; openHistory: (status?: HistoryOutcome, day?: string) => void }) {
  const timeLegend = useLegend();
  const activityLegend = useLegend();
  const [date, setDate] = useState("");
  const rows = metrics.activity;
  const timingDays = rows.filter((row) => row.duration !== null).length;
  const hasLatency = timingDays > 0;
  // Zero-only outcomes must not consume a slot in each group. They remain in
  // the legend, donut totals, and accessible daily values / History links.
  const activityKeys = series.filter(({ key }) => rows.some((row) => row[key] > 0)).map(({ key }) => key);
  const visibleActivity = visibleKeys(activityKeys, activityLegend.hidden);
  const plottedOutcomes = series.filter(({ key }) => visibleActivity.includes(key));
  const timingKeys = latency.filter(({ key }) => rows.some((row) => row[key as "duration" | "median" | "p95"] !== null)).map(({ key }) => key);
  const visibleTiming = visibleKeys(timingKeys, timeLegend.hidden);
  const singleTiming = timingDays === 1;
  const activityWidth = rows.length > 14 ? rows.length * Math.max(24, activityKeys.length * 12 + 8) + 64 : 0;
  const counts = series.map((item) => ({ ...item, value: metrics[item.key], fill: item.color }));
  const slices = counts.filter((item) => item.value > 0);
  const chosen = rows.find((row) => row.label === date) ?? rows.find((row) => row.count) ?? rows[0];
  return <>
    <section className="dp-workpane dp-analytics-panel dp-chart" aria-label="Response-time trends">
      <div className="dp-pane-heading"><div><h2>Response-time trends</h2><p>Daily latency from captured HTTP responses.</p></div></div>
      {hasLatency ? <>
        <div className="dp-chart-toolbar"><LegendButtons entries={latency} legend={timeLegend} available={timingKeys} />
          {singleTiming && <span className="dp-chart-note">One day of data · trends appear as more days are recorded</span>}
        </div>
        <ChartPlot className={"dp-chart-wide" + (singleTiming ? " dp-chart-single" : "")}><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 480, height: 228 }}>
          <LineChart data={rows} margin={{ top: 10, right: 20, bottom: 8, left: 0 }}>
            <CartesianGrid {...grid} />
            <XAxis dataKey="label" tick={axis} minTickGap={24} tickMargin={10} padding={{ left: 12, right: 12 }} tickFormatter={(value) => dayLabel(value)} tickLine={false} axisLine={baseline} />
            <YAxis tick={axis} width={58} unit=" ms" tickMargin={8} tickLine={false} axisLine={false} />
            <Tooltip wrapperStyle={{ zIndex: 10, pointerEvents: "none" }} content={<ChartTooltip entries={latency} unit=" ms" />} cursor={{ stroke: "var(--chart-cursor)", strokeWidth: 1, strokeDasharray: "3 4" }} isAnimationActive={false} />
            {latency.map(({ key, label, color }) => <Line key={key} type="linear" name={label} dataKey={key} stroke={color}
              strokeWidth={2.25} dot={{ r: singleTiming ? 4.5 : rows.length > 45 ? 1.5 : 3, fill: color, stroke: "var(--chart-surface)", strokeWidth: 1.5 }} activeDot={{ r: 5, fill: color, stroke: "var(--chart-surface)", strokeWidth: 2 }} connectNulls={false} hide={!visibleTiming.includes(key)} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer></ChartPlot>
      </> : <p className="dp-chart-empty">No HTTP response timings were recorded in this range.</p>}
    </section>
    <div className="dp-chart-pair">
      <section className="dp-workpane dp-analytics-panel dp-chart" aria-label="Execution activity">
        <div className="dp-pane-heading"><div><h2>Execution activity</h2><p>Run outcomes by local calendar day.</p></div></div>
        <div className="dp-chart-toolbar"><LegendButtons entries={series} legend={activityLegend} available={activityKeys} /></div>
        {activityWidth > 0 && <p className="dp-chart-scroll-note">Long date ranges can be scrolled horizontally when needed.</p>}
        {plottedOutcomes.length ? <div className="dp-chart-scroll" style={{ "--chart-activity-width": activityWidth ? activityWidth + "px" : "0px" } as CSSProperties} tabIndex={activityWidth ? 0 : undefined} aria-label={activityWidth ? "Scrollable daily execution chart" : undefined}><ChartPlot><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 480, height: 240 }}>
          <BarChart data={rows} barCategoryGap="16%" barGap={rows.length > 35 ? 1 : 4} maxBarSize={56} margin={{ top: 10, right: 12, bottom: 8, left: 0 }}>
            <CartesianGrid {...grid} />
            <XAxis dataKey="label" tick={axis} minTickGap={20} tickMargin={10} tickFormatter={(value) => dayLabel(value)} tickLine={false} axisLine={baseline} />
            <YAxis tick={axis} width={38} tickMargin={8} allowDecimals={false} tickLine={false} axisLine={false} />
            <Tooltip content={<ChartTooltip entries={series} />} cursor={false} wrapperStyle={{ zIndex: 10, pointerEvents: "none" }} isAnimationActive={false} />
            {plottedOutcomes.map(({ key, label, color, status }) => <Bar key={key} dataKey={key} name={label} fill={color}
              isAnimationActive={false} activeBar={{ fillOpacity: 0.8 }} cursor="pointer" onClick={(item) => {
                const day = item.payload?.label;
                if (typeof day === "string" && Number(item.payload?.[key]) > 0) openHistory(status, day);
              }} />)}
          </BarChart>
        </ResponsiveContainer></ChartPlot></div> : <p className="dp-chart-empty dp-chart-activity-empty">No executions were recorded in this range.</p>}
        {chosen && <details className="dp-chart-data"><summary><ChevronRight size={14} aria-hidden="true" />Daily breakdown<span>View values and open History</span></summary><div className="dp-chart-data-body">
          <label className="dp-field">Day<select className="studio-control" value={chosen.label} onChange={(event) => setDate(event.target.value)}>
            {rows.map(({ label }) => <option key={label} value={label}>{dayLabel(label, true)}</option>)}
          </select></label>
          {hasLatency && <p>Average {chosen.duration === null ? "—" : number.format(chosen.duration) + " ms"} · Median {chosen.median === null ? "—" : number.format(chosen.median) + " ms"} · P95 {chosen.p95 === null ? "—" : number.format(chosen.p95) + " ms"}</p>}
          <div className="dp-actions">{series.map(({ key, label, status }) => <Button key={key} disabled={!chosen[key]} onClick={() => openHistory(status, chosen.label)}>{label} · {chosen[key]}</Button>)}</div>
        </div></details>}
      </section>
      <section className="dp-workpane dp-analytics-panel dp-chart" aria-label="Execution outcomes">
        <div className="dp-pane-heading"><div><h2>Execution outcomes</h2><p>Share of all runs in the selected range.</p></div></div>
        <div className="dp-chart-outcomes">
          <ChartPlot className="dp-donut">
            {slices.length > 0 && <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 200, height: 210 }}>
              <PieChart><Tooltip content={<ChartTooltip entries={series} total={metrics.total} />} wrapperStyle={{ zIndex: 10, pointerEvents: "none" }} isAnimationActive={false} />
                <Pie data={slices} dataKey="value" nameKey="label" innerRadius="58%" outerRadius="91%" stroke="var(--chart-surface)" strokeWidth={2}
                  isAnimationActive={false} cursor="pointer" onClick={(entry) => {
                    const outcome = series.find(({ label }) => label === entry.name);
                    if (outcome) openHistory(outcome.status);
                  }} />
              </PieChart>
            </ResponsiveContainer>}
            <div className="dp-donut-total"><strong>{number.format(metrics.total)}</strong><span>Executions</span></div>
          </ChartPlot>
          <div className="dp-donut-legend">
            {counts.map(({ key, label, status, value, color }) => {
              const content = <><span className="dp-donut-label"><i style={{ backgroundColor: color }} aria-hidden="true" />{label}</span>
                <span className="dp-donut-value">{number.format(value)} <small>{metrics.total ? share.format(value / metrics.total) : "0%"}</small></span></>;
              return value > 0 ? <button key={key} type="button" className="dp-donut-row" onClick={() => openHistory(status)}
                aria-label={`${label}: ${number.format(value)}, ${share.format(value / metrics.total)}. Open in History`}>{content}</button>
                : <div key={key} className="dp-donut-row dp-donut-row-empty">{content}</div>;
            })}
          </div>
        </div>
      </section>
    </div>
  </>;
}
