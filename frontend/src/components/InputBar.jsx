import { useRef, useEffect } from "react";

/**
 * InputBar — The message input at the bottom of the screen.
 *
 * Features:
 *   - Auto-resizes as you type (up to 200px tall)
 *   - Press Enter to send, Shift+Enter for a new line
 *   - Disabled while Claude is responding
 */
export default function InputBar({ onSend, isStreaming }) {
  const textareaRef = useRef(null);

  // Focus the textarea when the component mounts
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Auto-resize the textarea as content grows
  function handleInput(e) {
    const el = e.target;
    el.style.height = "auto";           // Reset height
    el.style.height = el.scrollHeight + "px"; // Set to content height
  }

  function handleKeyDown(e) {
    // Send on Enter (without Shift)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault(); // Don't add a newline
      submit();
    }
  }

  function submit() {
    const text = textareaRef.current?.value.trim();
    if (!text || isStreaming) return;

    onSend(text);

    // Clear and reset textarea
    textareaRef.current.value = "";
    textareaRef.current.style.height = "auto";
  }

  return (
    <div className="input-bar">
      <div className="input-bar-inner">
        <div className="input-wrapper">
          <textarea
            ref={textareaRef}
            className="chat-input"
            rows={1}
            placeholder={isStreaming ? "Claude is responding…" : "Message Claude…"}
            disabled={isStreaming}
            onInput={handleInput}
            onKeyDown={handleKeyDown}
          />
          <button
            className="send-btn"
            onClick={submit}
            disabled={isStreaming}
            title="Send message"
          >
            {/* Paper plane icon */}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>
        <p className="input-hint">
          Claude can make mistakes. Enter ↵ to send · Shift+Enter for new line
        </p>
      </div>
    </div>
  );
}
