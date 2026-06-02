"""
session_store.py — Saves every chat session as a JSONL trace file.

The Claude Agent SDK calls append() in near-real-time as Claude works,
and calls load() when resuming a session whose local CLI copy is absent.

Trace files land at:
    logs/<project_key>/<session_id>.jsonl           ← main conversation
    logs/<project_key>/<session_id>/<subpath>.jsonl ← subagent transcripts

Each line in a .jsonl file is one JSON object (a transcript entry). See
WHAT IS SAVED at the bottom of this file for a plain-English breakdown.
"""

import json
import os
from pathlib import Path

from claude_agent_sdk.types import SessionKey, SessionStoreEntry


# ── Context budget (the heart of cost control) ────────────────────────────────
# On resume the SDK replays the WHOLE transcript through load(), so a long chat
# resends every prior turn — cost per turn grows without bound. We cap the
# replayed history once it crosses a high-water mark.
#
# IMPORTANT — why the cut snaps to a grid: prompt caching keys on a *stable*
# prefix. The store keeps the FULL transcript and load() re-trims a view every
# turn, so a plain "keep last N tokens" window would slide forward one turn each
# turn — moving the cache breakpoint and forcing expensive cache_creation
# instead of cheap cache_read on every single turn. Instead we drop the oldest
# turns in fixed blocks of CONTEXT_TRIM_BLOCK turns: the cut point only jumps
# once per block, so the prefix (and the cache) stays stable in between.
# Set CONTEXT_TOKEN_BUDGET=0 to disable trimming entirely (full replay).
CONTEXT_TOKEN_BUDGET = int(os.getenv("CONTEXT_TOKEN_BUDGET", "8000"))
# Drop oldest turns in multiples of this many turns (the cache-stable step).
CONTEXT_TRIM_BLOCK = max(1, int(os.getenv("CONTEXT_TRIM_BLOCK", "4")))
# Always keep at least this many of the most recent user turns regardless of size.
CONTEXT_MIN_TURNS = int(os.getenv("CONTEXT_MIN_TURNS", "2"))

_CHARS_PER_TOKEN = 4  # rough heuristic; we only need budgeting, not exactness


def _estimate_tokens(entry: dict) -> int:
    """Cheap token estimate for one transcript entry (chars / 4)."""
    msg = entry.get("message")
    text = json.dumps(msg, ensure_ascii=False) if msg is not None else ""
    return len(text) // _CHARS_PER_TOKEN


def _trim_to_budget(entries: list[dict]) -> list[dict]:
    """Bound the replayed transcript, dropping oldest turns in cache-stable blocks.

    Finds the fewest leading turns to drop so the remaining tail fits
    CONTEXT_TOKEN_BUDGET, rounds that count UP to a multiple of
    CONTEXT_TRIM_BLOCK (so the cut only moves once per block, keeping the cache
    prefix stable), never drops below CONTEXT_MIN_TURNS, then re-roots the first
    kept user message (parentUuid=None). Fails safe: any anomaly returns full.
    """
    if CONTEXT_TOKEN_BUDGET <= 0 or not entries:
        return entries

    user_idxs = [i for i, e in enumerate(entries) if e.get("type") == "user"]
    n = len(user_idxs)
    if n <= CONTEXT_MIN_TURNS:
        return entries  # short enough that trimming can't help

    # tail_tokens[d] = estimated tokens from the d-th user turn (0-based) to end.
    # Smallest d whose tail fits the budget = minimum turns we must drop.
    drop = 0
    max_drop = n - CONTEXT_MIN_TURNS
    for d in range(0, max_drop + 1):
        tail = sum(_estimate_tokens(entries[k]) for k in range(user_idxs[d], len(entries)))
        if tail <= CONTEXT_TOKEN_BUDGET:
            drop = d
            break
    else:
        drop = max_drop  # even the floor exceeds budget — keep the minimum

    # Snap up to a block boundary so the cut point is stable across the block.
    drop = min(((drop + CONTEXT_TRIM_BLOCK - 1) // CONTEXT_TRIM_BLOCK) * CONTEXT_TRIM_BLOCK, max_drop)
    if drop <= 0:
        return entries  # nothing to drop

    cut_idx = user_idxs[drop]
    kept = [dict(e) for e in entries[cut_idx:]]
    if kept and kept[0].get("type") == "user":
        kept[0]["parentUuid"] = None  # re-root so the CLI sees a valid chain
    else:
        return entries  # unexpected boundary — don't risk a corrupt resume
    return kept


class FileSessionStore:
    """
    Mirrors every SDK transcript entry to a local JSONL file.

    The SDK's SessionStore is a Protocol (structural typing) so this class
    does NOT need to inherit from it — duck typing is sufficient.
    Only append() and load() are required; the rest are optional.
    """

    def __init__(self, base_dir: str | Path = "logs"):
        self.base_dir = Path(base_dir)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _path(self, key: SessionKey) -> Path:
        """Map a SessionKey to a .jsonl file path."""
        # project_key is already sanitized by the SDK (no special chars)
        project_dir = self.base_dir / key["project_key"]
        subpath = key.get("subpath")
        if subpath:
            # subagent transcript, e.g. "subagents/agent-abc123"
            return project_dir / key["session_id"] / f"{subpath}.jsonl"
        return project_dir / f"{key['session_id']}.jsonl"

    # ------------------------------------------------------------------
    # Required: append + load
    # ------------------------------------------------------------------

    async def append(self, key: SessionKey, entries: list[SessionStoreEntry]) -> None:
        """
        Called by the SDK after each batch of transcript lines is written
        locally. We mirror those same lines to our own file.

        Batches arrive roughly once per agent turn (100ms cadence during
        active work). Each entry has a stable `uuid` — safe to append
        idempotently if the process crashes and retries.
        """
        if not entries:
            return
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            for entry in entries:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    async def load(self, key: SessionKey) -> list[SessionStoreEntry] | None:
        """
        Called before spawning the CLI subprocess when resuming a session.
        If the local CLI copy is present, this is never called — it's the
        fallback so sessions survive across server restarts.
        """
        path = self._path(key)
        if not path.exists():
            return None
        entries: list[SessionStoreEntry] = []
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    entries.append(json.loads(line))
        if not entries:
            return None
        # Trim only the main conversation, never subagent transcripts.
        if not key.get("subpath"):
            entries = _trim_to_budget(entries)
        return entries or None


# ----------------------------------------------------------------------
# WHAT IS SAVED IN THESE LOGS (plain English)
# ----------------------------------------------------------------------
#
# Each .jsonl file is one conversation. Every line is one event.
# Here's what the events represent:
#
# ┌─────────────────────┬──────────────────────────────────────────────┐
# │ Event type          │ What it contains                             │
# ├─────────────────────┼──────────────────────────────────────────────┤
# │ system / init       │ Session started: session_id, model, cwd      │
# │ user                │ The user's exact message text                │
# │ assistant (text)    │ Claude's reply text, in chunks               │
# │ assistant (tool_use)│ "Claude decided to call WebSearch with X"    │
# │ user (tool_result)  │ The result that came back from the tool      │
# │ assistant (thinking)│ Claude's internal reasoning (if enabled)     │
# │ result              │ Turn summary: cost_usd, tokens, duration_ms  │
# └─────────────────────┴──────────────────────────────────────────────┘
#
# Every event also carries:
#   - uuid      → unique ID for that event (dedup key)
#   - timestamp → ISO 8601 datetime when it was written
#   - session_id→ which conversation it belongs to
#
# Example: a single "What is Python?" query produces roughly:
#   1 × system/init
#   1 × user  (the question)
#   1 × assistant/text (the answer)
#   1 × result (cost: ~$0.0003, tokens: ~400, duration: ~1200ms)
#
# A query that uses WebSearch adds:
#   1 × assistant/tool_use  (Claude requesting a web search)
#   1 × user/tool_result    (the search results)
#   1 × assistant/text      (Claude's answer using those results)
#
# The file for a full multi-turn chat accumulates all turns end-to-end,
# which is exactly what the SDK reads back when you pass resume=session_id.
