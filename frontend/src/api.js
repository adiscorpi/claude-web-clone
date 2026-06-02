/**
 * api.js — Frontend API layer
 *
 * This file handles all communication between the React UI and
 * our FastAPI backend. It reads the SSE (Server-Sent Events) stream
 * that the backend sends, and fires callbacks as events arrive.
 *
 * WHY CALLBACKS INSTEAD OF ASYNC/AWAIT?
 * ─────────────────────────────────────
 * Normally with fetch() you do:
 *   const data = await fetch(url).then(r => r.json())
 *   // then do something with data
 *
 * But with streaming, data arrives piece by piece. We can't "await" the whole
 * thing — we need to react to EACH PIECE as it arrives. Callbacks let us do that:
 *   sendMessage({ onChunk: (text) => updateUI(text) })
 */

const API_BASE = "http://localhost:8000";

/**
 * Send a chat message and stream the response.
 *
 * @param {Object} params
 * @param {string}        params.message    - The user's message text
 * @param {string|null}   params.sessionId  - Agent SDK session ID (null = new chat)
 * @param {function}      params.onSession  - Called with new session_id when session starts
 * @param {function}      params.onChunk    - Called with each text chunk: onChunk("Hello ")
 * @param {function}      params.onTool     - Called when Claude uses a tool: onTool("WebSearch")
 * @param {function}      params.onDone     - Called when response is complete: onDone(session_id)
 * @param {function}      params.onError    - Called on any error: onError("message")
 */
export async function sendMessage({
  message,
  sessionId,
  onSession,
  onChunk,
  onTool,
  onDone,
  onError,
}) {
  try {
    // POST the user's message to our backend
    const response = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        session_id: sessionId, // null for new chat, string to continue
      }),
    });

    if (!response.ok) {
      throw new Error(`Server error: ${response.status} ${response.statusText}`);
    }

    // ── Read the SSE stream ────────────────────────────────────────────────
    // response.body is a ReadableStream. We get a reader to consume it.
    const reader = response.body.getReader();
    const decoder = new TextDecoder(); // converts raw bytes → text
    let buffer = "";

    // Keep reading until the stream closes
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      // Decode the bytes we just received and add to our buffer
      // { stream: true } tells the decoder there might be more bytes coming
      buffer += decoder.decode(value, { stream: true });

      // ── Parse SSE events ───────────────────────────────────────────────
      // SSE format: each event ends with TWO newlines (\n\n)
      // Example buffer content:
      //   "data: {"type":"text","content":"Hello"}\n\ndata: {"type":"text","content":" world"}\n\n"
      //
      // We split on \n\n to get individual events, keeping the last
      // (possibly incomplete) piece in the buffer for next iteration.
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? ""; // last item might be incomplete, save it

      for (const event of events) {
        // SSE events start with "data: "
        if (!event.startsWith("data: ")) continue;

        try {
          // Remove the "data: " prefix and parse the JSON
          const data = JSON.parse(event.slice(6));

          // Route each event type to the appropriate callback
          switch (data.type) {
            case "session":
              // First event: we got our session_id
              onSession?.(data.session_id);
              break;

            case "text":
              // Claude sent us a chunk of text — append it to the message
              onChunk?.(data.content);
              break;

            case "tool":
              // Claude is using a tool (e.g., searching the web)
              onTool?.(data.name);
              break;

            case "done":
              // Response is complete — pass the full stats object
              onDone?.(data);
              break;

            case "error":
              onError?.(data.message);
              break;
          }
        } catch (parseError) {
          // Silently skip malformed events (can happen at stream boundaries)
          console.warn("Could not parse SSE event:", event);
        }
      }
    }
  } catch (err) {
    onError?.(err.message || "An unknown error occurred");
  }
}

/**
 * Check if the backend server is running.
 * Returns true if healthy, false otherwise.
 */
export async function checkHealth() {
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}
