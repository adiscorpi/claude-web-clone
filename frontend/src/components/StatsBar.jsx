import { useState, useEffect } from "react";

/**
 * StatsBar — a slim bar at the top of the chat showing live session statistics.
 *
 * Props:
 *   stats        The stats object from the current conversation (may be undefined)
 *   messageCount Total number of messages (user + assistant) in the session
 *
 * Stats object shape:
 *   { totalCostUsd, inputTokens, outputTokens, toolUseCount,
 *     turnCount, totalDurationMs, startedAt }
 *
 * Stats accumulate across turns — they always reflect the full session, not
 * just the latest response.
 */
export default function StatsBar({ stats, messageCount }) {
  // Live clock so "session age" ticks while the user is looking at it
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000); // refresh every 10s
    return () => clearInterval(id);
  }, []);

  if (!stats) return null;

  const {
    totalCostUsd = 0,
    inputTokens = 0,
    outputTokens = 0,
    toolUseCount = 0,
    turnCount = 0,
    totalDurationMs = 0,
    startedAt,
    model,
    contextTokens = 0,
    contextBudget = 0,
  } = stats;

  const totalTokens = inputTokens + outputTokens;
  const contextPct = contextBudget > 0 ? Math.round((contextTokens / contextBudget) * 100) : null;
  const avgResponseSec = turnCount > 0 ? (totalDurationMs / turnCount / 1000).toFixed(1) : null;
  const sessionAge = startedAt ? formatAge(now - startedAt) : null;

  return (
    <div className="stats-bar">
      <div className="stats-inner">

        {/* ── Cost ─────────────────────────────────────────────────────── */}
        <Stat
          icon="◈"
          label="cost"
          value={formatCost(totalCostUsd)}
          accent={totalCostUsd > 0.05}
        />

        {/* ── Messages ─────────────────────────────────────────────────── */}
        <Stat icon="◻" label="messages" value={messageCount} />

        {/* ── Tokens ───────────────────────────────────────────────────── */}
        {totalTokens > 0 && (
          <Stat
            icon="≋"
            label="tokens"
            value={formatTokens(totalTokens)}
            tooltip={`${inputTokens.toLocaleString()} in · ${outputTokens.toLocaleString()} out`}
          />
        )}

        {/* ── Context size (latest turn) — the live request size ───────── */}
        {contextTokens > 0 && (
          <Stat
            icon="▤"
            label="context"
            value={formatTokens(contextTokens)}
            tooltip={
              contextPct !== null
                ? `${contextTokens.toLocaleString()} tokens this turn · ${contextPct}% of ${contextBudget.toLocaleString()} budget`
                : `${contextTokens.toLocaleString()} tokens this turn`
            }
            accent={contextPct !== null && contextPct >= 90}
          />
        )}

        {/* ── Tool calls (only shown when at least one tool was used) ───── */}
        {toolUseCount > 0 && (
          <Stat icon="⌬" label="tool calls" value={toolUseCount} highlight />
        )}

        {/* ── Avg response time ─────────────────────────────────────────── */}
        {avgResponseSec !== null && (
          <Stat icon="◷" label="avg response" value={`${avgResponseSec}s`} />
        )}

        {/* ── Session age ───────────────────────────────────────────────── */}
        {sessionAge && (
          <Stat icon="◔" label="session" value={sessionAge} muted />
        )}

        {/* ── Model ─────────────────────────────────────────────────────── */}
        {model && (
          <Stat icon="◆" label="model" value={formatModel(model)} muted />
        )}

      </div>
    </div>
  );
}

/** A single stat pill */
function Stat({ icon, label, value, tooltip, accent, highlight, muted }) {
  const cls = [
    "stat-pill",
    accent    ? "stat-accent"    : "",
    highlight ? "stat-highlight" : "",
    muted     ? "stat-muted"     : "",
  ].filter(Boolean).join(" ");

  return (
    <div className={cls} title={tooltip}>
      <span className="stat-icon">{icon}</span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

// ── Formatters ────────────────────────────────────────────────────────────────

function formatCost(usd) {
  if (usd === 0) return "$0.00";
  if (usd < 0.001) return `$${(usd * 1000).toFixed(3)}m`; // sub-millicent → show millicents
  if (usd < 0.01)  return `$${usd.toFixed(4)}`;
  if (usd < 1)     return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

function formatTokens(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatModel(id) {
  // "claude-haiku-4-5-20251001" → "haiku 4.5"
  const m = id.match(/claude-(\w+)-([\d]+)-([\d]+)/);
  if (m) return `${m[1]} ${m[2]}.${m[3]}`;
  return id;
}

function formatAge(ms) {
  const s = Math.floor(ms / 1000);
  if (s < 60)  return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}
