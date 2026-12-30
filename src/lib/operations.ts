/** Purpose: Accumulates bounded, payload-free process metrics for deployment log collectors. */
import "server-only";

type Area = "workspace" | "database" | "agent" | "execution" | "worker";
type Counter = { count: number; errors: number; totalMs: number; maxMs: number };
const counters = new Map<Area, Counter>();
let windowStart = Date.now();

// Only fixed labels and numeric measurements reach logs. No URLs, tenant IDs, headers, SQL or parameters.
export function observe(area: Area, elapsed: number, failed = false) {
  const counter = counters.get(area) ?? { count: 0, errors: 0, totalMs: 0, maxMs: 0 };
  counter.count++;
  if (failed) counter.errors++;
  counter.totalMs += Math.round(elapsed);
  counter.maxMs = Math.max(counter.maxMs, Math.round(elapsed));
  counters.set(area, counter);
  const now = Date.now();
  if (now - windowStart < 60_000) return;
  console.info(JSON.stringify({ component: "studio-performance", intervalMs: now - windowStart,
    rssBytes: process.memoryUsage().rss, metrics: Object.fromEntries(counters) }));
  windowStart = now;
  counters.clear();
}

export async function observedResponse(area: "workspace" | "agent" | "execution", operation: () => Promise<Response>) {
  const start = performance.now();
  let success = false;
  try {
    const response = await operation();
    success = response.ok;
    return response;
  } finally { observe(area, performance.now() - start, !success); }
}
