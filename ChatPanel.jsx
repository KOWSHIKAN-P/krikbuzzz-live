import React, { useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api.js';

export default function ChatPanel({ matchId, messages, token, user, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  async function handleSend(e) {
    e.preventDefault();
    setError('');

    if (!user || !token) {
      onRequireAuth();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    try {
      await apiRequest(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token,
        body: { text: trimmed }
      });
      setText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="rounded-2xl bg-slate-900 border border-slate-800 flex flex-col h-[460px]">
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-emerald-400" />
          Fan Chat
        </h2>
        <span className="text-[11px] text-slate-400">AI Moderated • 5 msgs / 10s</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5" aria-live="polite">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 text-xs px-4">
            <MessageSquare className="w-7 h-7 mb-2 text-slate-700" />
            <p>No messages yet. Start cheering for your team!</p>
          </div>
        ) : (
          messages.map((m) => {
            const isMe = user && m.userId === user.id;
            return (
              <div
                key={m.id}
                className={`rounded-xl px-3 py-2 text-sm max-w-[88%] ${
                  isMe
                    ? 'ml-auto bg-emerald-500/15 border border-emerald-500/30 text-slate-100'
                    : 'bg-slate-950/70 border border-slate-800 text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-0.5">
                  <span className="font-semibold text-emerald-400">{m.userName}</span>
                  <span>
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </span>
                </div>
                <p className="break-words">{m.text}</p>
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={handleSend} className="p-3 border-t border-slate-800 space-y-2">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-1.5 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5"
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={user ? 'Say something to the stadium...' : 'Sign in to join fan chat'}
            aria-label="Chat message"
            maxLength={500}
            className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
          <button
            type="submit"
            disabled={sending}
            aria-label="Send chat message"
            className="p-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 transition-colors cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
