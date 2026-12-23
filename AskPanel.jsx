import React, { useState } from 'react';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { apiRequest } from '../api.js';

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current score and run rate?',
  'How many fours and sixes so far?'
];

export default function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [qaList, setQaList] = useState([]);
  const [error, setError] = useState('');

  const SpeechRecognition =
    typeof window !== 'undefined' &&
    (window.SpeechRecognition || window.webkitSpeechRecognition);

  async function submitQuestion(qText) {
    const trimmed = String(qText || '').trim();
    if (!trimmed) return;
    setError('');
    setAsking(true);
    try {
      const data = await apiRequest(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: { question: trimmed }
      });
      setQaList((prev) => [{ q: trimmed, a: data.answer, id: Date.now() }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err.message);
    } finally {
      setAsking(false);
    }
  }

  function handleVoiceAsk() {
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    setError('');

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      setQuestion(transcript);
      if (transcript) {
        submitQuestion(transcript);
      }
    };
    recognition.onerror = () => {
      setError('Could not capture voice. Please try typing your question.');
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
    };
    recognition.start();
  }

  return (
    <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-4">
      <div>
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" />
          Ask the Match
        </h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Answers are strictly grounded in recorded ball-by-ball stats — zero invented numbers.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => submitQuestion(q)}
            disabled={asking}
            className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-emerald-500/50 text-slate-300 transition-colors cursor-pointer"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about top scorer, wickets, run rate..."
          aria-label="Ask the match question"
          className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
        />
        {SpeechRecognition && (
          <button
            type="button"
            onClick={handleVoiceAsk}
            aria-label={listening ? 'Listening...' : 'Voice ask'}
            title="Voice Ask the Match"
            className={`p-2.5 rounded-xl border transition-colors cursor-pointer ${
              listening
                ? 'bg-rose-500/20 border-rose-400 text-rose-400 animate-pulse'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <button
          type="submit"
          disabled={asking || !question.trim()}
          aria-label="Submit question"
          className="p-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 transition-colors cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>

      {error && (
        <div role="alert" className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <div className="space-y-2.5">
        {qaList.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-4">
            Tap a quick question above or ask anything about the live match!
          </p>
        ) : (
          qaList.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5"
            >
              <div className="text-xs font-semibold text-emerald-400">Q: {item.q}</div>
              <p className="text-sm text-slate-200 leading-relaxed">{item.a}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
