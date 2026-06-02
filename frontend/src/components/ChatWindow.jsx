import { useEffect, useRef } from "react";
import MessageBubble from "./MessageBubble";

/**
 * ChatWindow — The scrollable area showing all messages.
 *
 * Props:
 *   messages      Array of {role, content, isStreaming, toolName}
 *   isStreaming   Whether any response is currently streaming
 */
export default function ChatWindow({ messages, isStreaming }) {
  const bottomRef = useRef(null);

  // Auto-scroll to bottom when new content arrives
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  return (
    <div className="chat-window">
      {messages.length === 0 ? (
        // ── Empty state ──────────────────────────────────────────────────────
        <div className="empty-state">
          <div className="empty-logo">C</div>
          <h2 className="empty-title">How can I help you today?</h2>
          <p className="empty-subtitle">
            Powered by Claude Agent SDK · Sessions preserved across messages
          </p>
        </div>
      ) : (
        // ── Messages list ────────────────────────────────────────────────────
        <div className="messages-container">
          {messages.map((msg, i) => (
            <MessageBubble
              key={i}
              role={msg.role}
              content={msg.content}
              isStreaming={msg.isStreaming}
              toolName={msg.toolName}
            />
          ))}
          {/* Invisible div we scroll to when new messages arrive */}
          <div ref={bottomRef} />
        </div>
      )}
    </div>
  );
}
