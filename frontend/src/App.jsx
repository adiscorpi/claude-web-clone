import { useState, useCallback, useEffect } from "react";
import Sidebar from "./components/Sidebar";
import ChatWindow from "./components/ChatWindow";
import InputBar from "./components/InputBar";
import StatsBar from "./components/StatsBar";
import { sendMessage } from "./api";

/**
 * App — Root component. Owns all state and orchestrates everything.
 *
 * STATE EXPLAINED
 * ───────────────
 * conversations: Array of all chats, each with:
 *   {
 *     id:        unique local ID (just a number)
 *     title:     auto-generated from first user message
 *     sessionId: the Agent SDK session ID (null until first response)
 *     messages:  [{role, content, isStreaming, toolName}]
 *     stats:     accumulated cost/token/timing data for the session
 *   }
 *
 * currentId: Which conversation is active right now
 * isStreaming: Is Claude currently generating a response?
 *
 * PERSISTENCE
 * ───────────
 * conversations and currentId are persisted to localStorage so the sidebar
 * survives page reloads. The Agent SDK keeps full conversation history
 * server-side via session_id, so resuming a saved chat works seamlessly.
 *
 * SESSIONS (the Agent SDK concept)
 * ──────────────────────────────────
 * The Agent SDK gives each conversation a `session_id`. When you pass
 * resume=session_id on the next query(), Claude remembers the full history.
 * We store this in the conversation's `sessionId` field and pass it back
 * with each message in the same conversation.
 */
export default function App() {
  // Lazy initialisers run once on mount — reads from localStorage, never on re-render.
  const [conversations, setConversations] = useState(() => {
    try {
      const raw = localStorage.getItem("conversations");
      if (!raw) return [];
      return JSON.parse(raw).map((conv) => ({
        ...conv,
        // Clear any stuck streaming state from a previous interrupted session
        messages: (conv.messages ?? []).map((m) => ({
          ...m,
          isStreaming: false,
          toolName: null,
        })),
      }));
    } catch {
      return [];
    }
  });

  const [currentId, setCurrentId] = useState(() => {
    try {
      const raw = localStorage.getItem("currentId");
      return raw ? Number(raw) : null;
    } catch {
      return null;
    }
  });

  const [isStreaming, setIsStreaming] = useState(false);

  // Persist conversations to localStorage whenever they change.
  useEffect(() => {
    localStorage.setItem("conversations", JSON.stringify(conversations));
  }, [conversations]);

  // Persist the active conversation ID so the same chat is open after reload.
  useEffect(() => {
    if (currentId !== null) {
      localStorage.setItem("currentId", String(currentId));
    } else {
      localStorage.removeItem("currentId");
    }
  }, [currentId]);

  // ── Derived state: the currently visible conversation ──────────────────────
  const currentConv = conversations.find((c) => c.id === currentId);
  const messages = currentConv?.messages ?? [];

  // ── Create a new conversation ──────────────────────────────────────────────
  const handleNewChat = useCallback(() => {
    setCurrentId(null); // null = "blank state, next message starts new conv"
  }, []);

  // ── Switch to an existing conversation ─────────────────────────────────────
  const handleSelectConv = useCallback((id) => {
    setCurrentId(id);
  }, []);

  // ── Send a message ─────────────────────────────────────────────────────────
  const handleSend = useCallback(
    async (text) => {
      if (isStreaming) return;

      // ── Determine which conversation we're in ──────────────────────────────
      // If currentId is null, we're creating a brand new conversation
      let convId = currentId;
      let isNewConv = false;

      if (convId === null) {
        // Create a new conversation object
        convId = Date.now(); // simple unique ID
        isNewConv = true;
        const newConv = {
          id: convId,
          title: text.slice(0, 42) + (text.length > 42 ? "…" : ""), // First message as title
          sessionId: null, // Will be filled in when first response arrives
          messages: [],
          stats: {
            totalCostUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            toolUseCount: 0,
            turnCount: 0,
            totalDurationMs: 0,
            startedAt: Date.now(),
          },
        };
        setConversations((prev) => [newConv, ...prev]);
        setCurrentId(convId);
      }

      // ── Add the user's message to the conversation ─────────────────────────
      const userMessage = { role: "user", content: text };
      updateConv(convId, (conv) => ({
        messages: [...conv.messages, userMessage],
      }));

      // ── Add an empty assistant message (will be filled by streaming) ───────
      const assistantMessage = {
        role: "assistant",
        content: "",
        isStreaming: true,
        toolName: null,
      };
      updateConv(convId, (conv) => ({
        messages: [...conv.messages, assistantMessage],
      }));

      setIsStreaming(true);

      // ── Get the session ID for this conversation ────────────────────────────
      // If it's a new conversation, sessionId is null (Agent SDK creates a new one)
      // If continuing, sessionId is the one we saved from the last response
      const sessionId = isNewConv
        ? null
        : conversations.find((c) => c.id === convId)?.sessionId ?? null;

      // ── Call the backend, streaming the response ────────────────────────────
      await sendMessage({
        message: text,
        sessionId,

        // The Agent SDK session was created — save its ID
        onSession: (sid) => {
          updateConv(convId, () => ({ sessionId: sid }));
        },

        // A new chunk of text arrived — append it to the last message
        onChunk: (chunk) => {
          updateConv(convId, (conv) => {
            const msgs = [...conv.messages];
            const last = { ...msgs[msgs.length - 1] };
            last.content += chunk; // Append the new chunk
            msgs[msgs.length - 1] = last;
            return { messages: msgs };
          });
        },

        // Claude started using a tool (e.g., WebSearch)
        onTool: (toolName) => {
          updateConv(convId, (conv) => {
            const msgs = [...conv.messages];
            const last = { ...msgs[msgs.length - 1] };
            last.toolName = toolName;
            msgs[msgs.length - 1] = last;
            return { messages: msgs };
          });
        },

        // Response finished — update messages and accumulate stats
        onDone: (data) => {
          updateConv(convId, (conv) => {
            const msgs = [...conv.messages];
            const last = { ...msgs[msgs.length - 1] };
            last.isStreaming = false;
            last.toolName = null;
            msgs[msgs.length - 1] = last;
            const prev = conv.stats ?? {};
            return {
              messages: msgs,
              sessionId: data.session_id,
              stats: {
                totalCostUsd:   (prev.totalCostUsd   ?? 0) + (data.cost_usd      ?? 0),
                inputTokens:    (prev.inputTokens    ?? 0) + (data.input_tokens  ?? 0),
                outputTokens:   (prev.outputTokens   ?? 0) + (data.output_tokens ?? 0),
                toolUseCount:   (prev.toolUseCount   ?? 0) + (data.tool_uses     ?? 0),
                turnCount:      (prev.turnCount      ?? 0) + 1,
                totalDurationMs:(prev.totalDurationMs?? 0) + (data.duration_ms   ?? 0),
                startedAt:       prev.startedAt ?? Date.now(),
                model:           data.model ?? prev.model,
                // Latest-turn context window size (NOT accumulated) — this is
                // the live signal for how big each replayed request is.
                contextTokens:   data.context_tokens ?? prev.contextTokens ?? 0,
                contextBudget:   data.context_budget ?? prev.contextBudget ?? 0,
              },
            };
          });
          setIsStreaming(false);
        },

        // Something went wrong — show the error in the chat
        onError: (errMsg) => {
          updateConv(convId, (conv) => {
            const msgs = [...conv.messages];
            const last = { ...msgs[msgs.length - 1] };
            last.content = `⚠️ Error: ${errMsg}`;
            last.isStreaming = false;
            msgs[msgs.length - 1] = last;
            return { messages: msgs };
          });
          setIsStreaming(false);
        },
      });
    },
    [currentId, isStreaming, conversations]
  );

  // ── Helper: update a specific conversation's fields ───────────────────────
  // `updater` is a function that receives the old conv and returns the fields to merge
  function updateConv(id, updater) {
    setConversations((prev) =>
      prev.map((conv) =>
        conv.id === id ? { ...conv, ...updater(conv) } : conv
      )
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="app">
      <Sidebar
        conversations={conversations}
        currentId={currentId}
        onNewChat={handleNewChat}
        onSelectConv={handleSelectConv}
      />
      <div className="main">
        {messages.length > 0 && (
          <StatsBar stats={currentConv?.stats} messageCount={messages.length} />
        )}
        <ChatWindow messages={messages} isStreaming={isStreaming} />
        <InputBar onSend={handleSend} isStreaming={isStreaming} />
      </div>
    </div>
  );
}
