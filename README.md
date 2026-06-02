# Claude Web Clone

A Claude.ai-like chat web app built with:
- **Backend**: Python · FastAPI · Claude Agent SDK
- **Frontend**: React · Vite · react-markdown

---

## Quick Start (3 steps)

### 1. Get your OAuth token (uses your Claude Pro plan — no extra cost)

```bash
claude setup-token
```

Copy the `sk-ant-oat01-...` token it prints.

### 2. Set up the backend

```bash
cd backend
cp .env.example .env
# Open .env and paste your token as CLAUDE_CODE_OAUTH_TOKEN

pip install -r requirements.txt
python -m uvicorn main:app --reload
```

Backend runs at → http://localhost:8000

### 3. Set up the frontend (in a new terminal)

```bash
cd frontend
npm install
npm run dev
```

Frontend runs at → http://localhost:5173

Open http://localhost:5173 in your browser and start chatting!

---

## How It Works

```
User types → React (frontend) → FastAPI (backend) → Claude Agent SDK
                                                           ↓
                                                    Agent loop runs
                                                    (Claude may use WebSearch, etc.)
                                                           ↓
                                              Streams SSE events back
                                                           ↓
                                          React shows text as it arrives
```

## Project Structure

```
claude-web-clone/
├── backend/
│   ├── agent.py        ← Claude Agent SDK integration (THE KEY FILE)
│   ├── main.py         ← FastAPI server
│   ├── requirements.txt
│   └── .env            ← Your CLAUDE_CODE_OAUTH_TOKEN goes here
└── frontend/
    └── src/
        ├── App.jsx         ← Root component + state management
        ├── api.js          ← SSE streaming communication with backend
        └── components/
            ├── Sidebar.jsx       ← Conversation list
            ├── ChatWindow.jsx    ← Messages display
            ├── MessageBubble.jsx ← Single message (Markdown rendering)
            └── InputBar.jsx      ← Message input + send button
```

## Claude Agent SDK Key Concepts

| Concept | What it means |
|---|---|
| `query(prompt, options)` | Runs the agent loop — Claude thinks, uses tools, gives answer |
| `ClaudeAgentOptions` | Configures tools, model, session, permissions |
| `resume=session_id` | Resumes a past conversation (Claude remembers everything) |
| `SystemMessage(subtype='init')` | First event — gives you the session_id |
| `AssistantMessage` | Claude's response text, delivered in chunks |
| `ResultMessage` | Final event after Claude finishes — cost, session_id |
| `allowed_tools=["WebSearch"]` | Tools auto-approved for Claude to use |
