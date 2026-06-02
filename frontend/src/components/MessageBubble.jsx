import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import "highlight.js/styles/github-dark.css";

/**
 * MessageBubble — Renders a single message in the chat.
 *
 * User messages: shown in a warm bubble, right-aligned
 * Claude messages: shown as formatted Markdown, left-aligned
 *
 * Props:
 *   role        "user" | "assistant"
 *   content     The message text (may be partial while streaming)
 *   isStreaming Whether this specific message is still being written
 *   toolName    If Claude is currently using a tool, its name
 */
export default function MessageBubble({ role, content, isStreaming, toolName }) {
  return (
    <div className={`message ${role}`}>
      {/* ── Avatar ──────────────────────────────────────────────────────── */}
      <div className={`avatar ${role === "user" ? "user" : "claude"}`}>
        {role === "user" ? "U" : "C"}
      </div>

      {/* ── Content ─────────────────────────────────────────────────────── */}
      <div className="message-content">

        {/* Tool usage indicator — shows when Claude is searching, etc. */}
        {role === "assistant" && toolName && (
          <div className="tool-indicator">
            <span className="tool-dot" />
            Using {toolName}…
          </div>
        )}

        {role === "user" ? (
          // User messages are plain text (no markdown needed)
          <span>{content}</span>
        ) : (
          // Claude's messages are rendered as Markdown
          <div className="markdown">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}   // GitHub-flavored Markdown (tables, checkboxes, etc.)
              rehypePlugins={[rehypeHighlight]} // Syntax highlighting for code blocks
            >
              {content}
            </ReactMarkdown>
            {/* Blinking cursor while Claude is still typing */}
            {isStreaming && <span className="cursor" />}
          </div>
        )}

      </div>
    </div>
  );
}
