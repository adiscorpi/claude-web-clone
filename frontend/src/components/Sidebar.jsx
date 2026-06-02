/**
 * Sidebar — The left panel with conversation history.
 *
 * Props:
 *   conversations    Array of {id, title, sessionId}
 *   currentId        The ID of the active conversation
 *   onNewChat        Called when "New chat" is clicked
 *   onSelectConv     Called with a conversation's id when clicked
 */
export default function Sidebar({
  conversations,
  currentId,
  onNewChat,
  onSelectConv,
}) {
  return (
    <div className="sidebar">
      {/* ── Header with New Chat button ────────────────────────────────────── */}
      <div className="sidebar-header">
        <button className="new-chat-btn" onClick={onNewChat}>
          {/* Plus icon */}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          New chat
        </button>
      </div>

      {/* ── Conversation list ──────────────────────────────────────────────── */}
      <div className="sidebar-list">
        {conversations.length > 0 && (
          <>
            <p className="sidebar-section-label">Recent</p>
            {conversations.map((conv) => (
              <button
                key={conv.id}
                className={`conv-item ${conv.id === currentId ? "active" : ""}`}
                onClick={() => onSelectConv(conv.id)}
                title={conv.title}
              >
                {conv.title || "New conversation"}
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
