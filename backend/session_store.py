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
from pathlib import Path

from claude_agent_sdk.types import SessionKey, SessionStoreEntry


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
