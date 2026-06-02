"""
main.py — FastAPI web server

This is the backend of our Claude web app. It:
  1. Accepts chat messages from the React frontend (via HTTP POST)
  2. Passes them to the Claude Agent SDK (via agent.py)
  3. Streams the response back using Server-Sent Events (SSE)

WHY SERVER-SENT EVENTS (SSE)?
─────────────────────────────
When Claude generates a response, we want to show words appearing in real
time — not wait for the whole response to arrive. SSE is the simplest way
to do this: it's a one-way stream from server → browser over a normal HTTP
connection. The browser reads chunks of data as they arrive.

Comparison:
  Regular HTTP:  Browser waits → Server does ALL work → Sends complete response
  SSE:           Browser connects → Server sends pieces → Browser shows each piece
"""

import os
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from agent import stream_chat

# Load environment variables from .env file
# (CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY)
load_dotenv()

# Create the FastAPI app
app = FastAPI(
    title="Claude Web Clone API",
    description="Backend for a Claude.ai-like chat interface using the Claude Agent SDK",
)

# ── CORS Middleware ────────────────────────────────────────────────────────────
# CORS = Cross-Origin Resource Sharing.
# Without this, the browser blocks the React app (localhost:5173) from
# talking to our server (localhost:8000) because they're on different ports.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Request/Response Models ────────────────────────────────────────────────────
# Pydantic models define the shape of JSON data we accept and return.
# FastAPI uses them to validate requests automatically.

class ChatRequest(BaseModel):
    """What the frontend sends us when the user submits a message."""
    message: str              # The user's typed message
    session_id: str | None = None  # None for new chat, str to continue existing chat


# ── API Routes ─────────────────────────────────────────────────────────────────

@app.post("/api/chat")
async def chat(request: ChatRequest):
    """
    Stream a chat response from Claude.

    The frontend calls this endpoint and reads the response as a stream.
    Each chunk is a JSON event telling the frontend what to display.

    Event types (defined in agent.py):
      {"type": "session", "session_id": "..."}  → new session started
      {"type": "text",    "content": "..."}      → display this text chunk
      {"type": "tool",    "name": "WebSearch"}   → Claude is using a tool
      {"type": "done",    "session_id": "..."}   → response complete
      {"type": "error",   "message": "..."}      → something went wrong
    """
    return StreamingResponse(
        # stream_chat() is an async generator from agent.py
        # It yields SSE-formatted strings as Claude responds
        stream_chat(request.message, request.session_id),
        media_type="text/event-stream",
        headers={
            # Tell the browser not to cache this stream
            "Cache-Control": "no-cache",
            # Tell nginx/proxies not to buffer (important for streaming!)
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/health")
async def health():
    """Simple health check. The frontend uses this to verify the server is running."""
    return {
        "status": "ok",
        "auth_method": (
            "oauth_token" if os.getenv("CLAUDE_CODE_OAUTH_TOKEN") else
            "api_key" if os.getenv("ANTHROPIC_API_KEY") else
            "none (set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY in .env)"
        ),
    }
