"""
agent.py — The Claude Agent SDK wrapper

This file is the BRAIN of our app. It talks to the Claude Agent SDK,
runs the agent loop, and streams results back to our FastAPI server.

KEY CONCEPT: The Claude Agent SDK
──────────────────────────────────
Unlike a simple API call where you send a prompt and get one response,
the Agent SDK runs an "agent loop":

  1. Claude receives your prompt
  2. Claude may decide to use a tool (e.g., WebSearch, Read, Bash)
  3. The SDK executes the tool automatically
  4. Claude gets the tool result and continues thinking
  5. Steps 2-4 repeat until Claude has a final answer
  6. You get a stream of messages throughout this whole process

This is exactly how Claude.ai works internally.
"""

import json
from typing import AsyncGenerator

# ── The two main things we import from the Agent SDK ─────────────────────────
# query()               → runs the agent loop, returns an async generator
# ClaudeAgentOptions()  → configures HOW the agent runs (tools, model, session, etc.)
from claude_agent_sdk import query, ClaudeAgentOptions

from session_store import FileSessionStore, CONTEXT_TOKEN_BUDGET

# One shared store instance — all sessions write under backend/logs/
_store = FileSessionStore(base_dir="logs")

# ── Message types the SDK yields during a query() ────────────────────────────
# Think of these like different kinds of events the agent emits:
from claude_agent_sdk import (
    SystemMessage,   # Metadata events (e.g., session started, init info)
    ResultMessage,   # The final result after Claude finishes
)
from claude_agent_sdk.types import (
    AssistantMessage,  # Claude's response text (comes in chunks during streaming)
    TextBlock,         # A block of text inside an AssistantMessage
    ToolUseBlock,      # When Claude decides to use a tool
)


# ── System prompt ─────────────────────────────────────────────────────────────
# This shapes Claude's personality and behavior.
# In the real Claude.ai, Anthropic has a more complex system prompt.
MODEL = "claude-haiku-4-5-20251001"

SYSTEM_PROMPT = """You are Claude, a helpful AI assistant made by Anthropic.
You are knowledgeable, thoughtful, and direct in your responses.
Format your responses using Markdown when it would be helpful — use headers,
bullet points, bold text, and code blocks appropriately.
You can help with writing, analysis, coding, math, creative work, and general questions."""


async def stream_chat(
    prompt: str,
    session_id: str | None = None,
) -> AsyncGenerator[str, None]:
    """
    Run the Claude agent and yield Server-Sent Events (SSE) as strings.

    Args:
        prompt:     The user's message
        session_id: If None → starts a brand new conversation
                    If a string → resumes an existing conversation (Claude
                    remembers everything from the previous messages!)

    Yields:
        SSE-formatted strings. Each looks like:
            data: {"type": "text", "content": "Hello!"}\\n\\n

    The frontend reads these events and updates the UI in real time.
    """

    # ── ClaudeAgentOptions: configure the agent ───────────────────────────────
    # This is where you control what the agent can do.
    options = ClaudeAgentOptions(
        # system_prompt: Give Claude a personality / role
        system_prompt=SYSTEM_PROMPT,

        # model: Use Haiku for fast, cheap responses during development.
        # Switch to "claude-sonnet-4-6" for more capable responses in production.
        model=MODEL,

        # allowed_tools: Tools the agent can use WITHOUT asking permission.
        # Try adding more: ["Read", "Bash", "Glob", "Grep"]
        # An empty list means Claude answers from its own knowledge only.
        allowed_tools=["WebSearch"],

        # resume: THE KEY TO MULTI-TURN CHAT!
        # Pass a session_id to continue a conversation. Claude will remember
        # everything said before. None = fresh conversation.
        resume=session_id,

        # session_store: Mirror every transcript entry to backend/logs/.
        # Each session gets its own .jsonl file named by session_id.
        # The store also lets sessions survive server restarts — the SDK
        # calls load() if the local CLI copy is missing.
        session_store=_store,
    )

    try:
        # ── query(): THE AGENT LOOP ────────────────────────────────────────────
        # This is an async generator — it yields messages as Claude works.
        # We loop through each message and convert it to an SSE event.
        tool_uses_this_turn = 0  # count tool calls so the frontend can track them

        async for message in query(prompt=prompt, options=options):

            # ─────────────────────────────────────────────────────────────────
            # EVENT 1: SystemMessage(subtype='init')
            # ─────────────────────────────────────────────────────────────────
            # The very first message yielded on every query().
            # Contains the session_id — we MUST send this to the frontend
            # so it can pass it back on the next message to continue the chat.
            if isinstance(message, SystemMessage) and message.subtype == "init":
                sid = message.data.get("session_id", "")
                yield _sse({"type": "session", "session_id": sid, "model": MODEL})

            # ─────────────────────────────────────────────────────────────────
            # EVENT 2: AssistantMessage
            # ─────────────────────────────────────────────────────────────────
            # Claude's response text, delivered in chunks as it's generated.
            # Each AssistantMessage may contain multiple content blocks:
            #   - TextBlock: actual words Claude is saying
            #   - ToolUseBlock: Claude decided to use a tool
            elif isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock) and block.text:
                        # Send this chunk of text to the frontend
                        yield _sse({"type": "text", "content": block.text})

                    elif isinstance(block, ToolUseBlock):
                        tool_uses_this_turn += 1
                        # Tell the frontend Claude is doing something
                        # (e.g., searching the web) so we can show a spinner
                        yield _sse({"type": "tool", "name": block.name})

            # ─────────────────────────────────────────────────────────────────
            # EVENT 3: ResultMessage
            # ─────────────────────────────────────────────────────────────────
            # The final event after Claude finishes its full response.
            # Contains session_id, cost, token usage, and timing.
            elif isinstance(message, ResultMessage):
                usage = message.usage or {}
                input_tokens = usage.get("input_tokens", 0)
                cache_read = usage.get("cache_read_input_tokens", 0)
                cache_create = usage.get("cache_creation_input_tokens", 0)
                # Everything fed into the model this turn = the live context size.
                # This is the number that grows as a chat lengthens, so it's the
                # real signal for "how well are we handling context."
                context_tokens = input_tokens + cache_read + cache_create
                yield _sse({
                    "type": "done",
                    "session_id": message.session_id,
                    "model": MODEL,
                    "cost_usd": message.total_cost_usd,
                    "input_tokens": input_tokens,
                    "output_tokens": usage.get("output_tokens", 0),
                    "cache_read_tokens": cache_read,
                    "cache_creation_tokens": cache_create,
                    "context_tokens": context_tokens,
                    "context_budget": CONTEXT_TOKEN_BUDGET,
                    "duration_ms": message.duration_ms,
                    "tool_uses": tool_uses_this_turn,
                })

    except Exception as e:
        # Send error to frontend so it can show a message to the user
        yield _sse({"type": "error", "message": str(e)})


def _sse(data: dict) -> str:
    """
    Format a dict as a Server-Sent Event string.

    SSE format (defined by the browser spec):
        data: <json>\\n\\n

    The double newline signals "end of this event" to the browser.
    """
    return f"data: {json.dumps(data)}\n\n"
