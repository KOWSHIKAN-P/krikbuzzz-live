import React, { useState } from 'react';
import { Award, CheckCircle2, Lock, Target } from 'lucide-react';
import { apiRequest } from '../api.js';

const BUCKETS = [
  { id: '0-5', label: '0–5 runs', desc: 'Tight over' },
  { id: '6-10', label: '6–10 runs', desc: 'Steady scoring' },
  { id: '11+', label: '11+ runs', desc: 'Big over' }
];

export default function PredictionsPanel({
  matchId,
  scoreboard,
  token,
  user,
  myPredictions,
  leaderboard,
  onPredicted,
  onRequireAuth
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const targetInnings = scoreboard?.currentInnings || 1;
  const targetOver = scoreboard?.nextOpenOver || 1;

  const alreadyPredicted = myPredictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!user || !token) {
      onRequireAuth();
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: {
          innings: targetInnings,
          over: targetOver,
          bucket: selectedBucket
        }
      });
      setSuccess(`Locked in ${selectedBucket} for Over ${targetOver}!`);
      onPredicted(data.prediction);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Target className="w-4 h-4 text-emerald-400" />
              Predict Over {targetOver} (Innings {targetInnings})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              10 pts for exact bucket • 3 pts for adjacent bucket • Locks on 1st ball
            </p>
          </div>
          {scoreboard?.hasCurrentOverStarted && (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-slate-800 text-slate-300">
              <Lock className="w-3 h-3 text-amber-400" />
              Over {scoreboard.currentOverNum} Locked
            </span>
          )}
        </div>

        {alreadyPredicted ? (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-center gap-2.5 text-sm text-emerald-300">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>
              You predicted <strong>{alreadyPredicted.bucket}</strong> for Over {targetOver}. Good luck!
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Runs bucket">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedBucket(b.id)}
                    className={`rounded-xl border p-2.5 text-left transition-all focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                      active
                        ? 'bg-emerald-500/20 border-emerald-400 text-white'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-sm font-bold">{b.label}</div>
                    <div className="text-[11px] text-slate-400">{b.desc}</div>
                  </button>
                );
              })}
            </div>

            {error && (
              <div role="alert" className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                {error}
              </div>
            )}
            {success && (
              <div className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                {success}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || scoreboard?.status === 'completed'}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : user ? `Lock Prediction for Over ${targetOver}` : 'Sign in to Predict'}
            </button>
          </form>
        )}

        {myPredictions.length > 0 && (
          <div className="mt-4 pt-3 border-t border-slate-800">
            <div className="text-xs font-semibold text-slate-400 mb-2">Your Predictions</div>
            <div className="flex flex-wrap gap-2">
              {myPredictions.slice(0, 6).map((p) => (
                <span
                  key={p.id}
                  className="text-xs px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 tabular-nums"
                >
                  Inn {p.innings} Ov {p.over}: <strong>{p.bucket}</strong>
                  {p.scored ? (
                    <span className="ml-1.5 text-emerald-400 font-bold">+{p.points}</span>
                  ) : (
                    <span className="ml-1.5 text-slate-500">pending</span>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
          <Award className="w-4 h-4 text-amber-400" />
          Live Leaderboard
        </h3>
        {leaderboard.length === 0 ? (
          <p className="text-xs text-slate-400">
            No scored predictions yet. Predict the next over to climb the board!
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {leaderboard.map((row, idx) => (
              <div key={row.userId} className="py-2 flex items-center justify-between text-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      idx === 0
                        ? 'bg-amber-500 text-slate-950'
                        : idx === 1
                          ? 'bg-slate-300 text-slate-950'
                          : idx === 2
                            ? 'bg-amber-700 text-white'
                            : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className="font-medium text-slate-200 truncate">{row.name}</span>
                </div>
                <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
                  <span className="text-slate-400">{row.exactHits} exact</span>
                  <span className="font-bold text-emerald-400 text-sm">{row.points} pts</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
