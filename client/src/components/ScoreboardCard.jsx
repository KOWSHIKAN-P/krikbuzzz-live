import React from 'react';
import { Activity, Flame, Trophy } from 'lucide-react';

function ballBadge(b) {
  if (b.isWicket) return { label: 'W', cls: 'bg-rose-600 text-white border-rose-400' };
  if (b.extraType === 'wd') return { label: `${b.totalRuns}wd`, cls: 'bg-sky-700 text-white border-sky-500' };
  if (b.extraType === 'nb') return { label: `${b.totalRuns}nb`, cls: 'bg-sky-700 text-white border-sky-500' };
  if (b.runsOffBat === 6) return { label: '6', cls: 'bg-amber-500 text-slate-950 border-amber-300 font-bold' };
  if (b.runsOffBat === 4) return { label: '4', cls: 'bg-emerald-500 text-slate-950 border-emerald-300 font-bold' };
  if (b.totalRuns === 0) return { label: '•', cls: 'bg-slate-800 text-slate-400 border-slate-700' };
  return { label: String(b.totalRuns), cls: 'bg-slate-700 text-slate-100 border-slate-600' };
}

export default function ScoreboardCard({ scoreboard, balls, summaries }) {
  if (!scoreboard) {
    return (
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 animate-pulse">
        <div className="h-5 w-48 bg-slate-800 rounded mb-3" />
        <div className="h-10 w-36 bg-slate-800 rounded mb-2" />
        <div className="h-4 w-64 bg-slate-800 rounded" />
      </div>
    );
  }

  const innStats = scoreboard.innings?.[scoreboard.currentInnings] || {
    batters: [],
    bowlers: [],
    currentBatters: [],
    currentBowler: null
  };

  const activeBatters = innStats.batters.filter((b) =>
    innStats.currentBatters.includes(b.name)
  );
  const activeBowler = innStats.bowlers.find((b) => b.name === innStats.currentBowler);
  const recentBalls = balls.slice(0, 12).reverse();

  return (
    <section
      aria-label="Live Scoreboard"
      aria-live="polite"
      className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 border border-slate-800 p-4 shadow-xl"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            {scoreboard.status === 'completed' ? 'FINAL' : 'LIVE'}
          </span>
          <span className="text-xs text-slate-400 font-medium">{scoreboard.title}</span>
        </div>
        <span className="text-xs text-slate-400 tabular-nums">
          Inn {scoreboard.currentInnings}/2
        </span>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-4 my-2">
        <div>
          <div className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">
            {scoreboard.battingTeam} Batting
          </div>
          <div className="flex items-baseline gap-3 mt-0.5">
            <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white tabular-nums">
              {scoreboard.runs}/{scoreboard.wickets}
            </span>
            <span className="text-base sm:text-lg text-slate-300 font-medium tabular-nums">
              ({scoreboard.overs} ov)
            </span>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs sm:text-sm">
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-1.5 text-center">
            <div className="text-slate-400 text-[11px]">CRR</div>
            <div className="font-bold text-emerald-400 tabular-nums">{scoreboard.runRate}</div>
          </div>
          {scoreboard.target && (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-1.5 text-center">
              <div className="text-slate-400 text-[11px]">TARGET {scoreboard.target}</div>
              <div className="font-bold text-amber-400 tabular-nums">
                Need {scoreboard.runsNeeded} ({scoreboard.requiredRunRate} RRR)
              </div>
            </div>
          )}
        </div>
      </div>

      {scoreboard.winner && (
        <div className="mt-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-sm font-semibold flex items-center gap-2">
          <Trophy className="w-4 h-4 shrink-0" />
          <span>{scoreboard.winner}</span>
        </div>
      )}

      {/* Active batters & bowler */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3 pt-3 border-t border-slate-800/80 text-xs">
        <div className="space-y-1">
          {activeBatters.length === 0 ? (
            <div className="text-slate-500">Waiting for batters...</div>
          ) : (
            activeBatters.map((b, idx) => (
              <div key={b.name} className="flex items-center justify-between text-slate-200">
                <span className="font-medium truncate">
                  {b.name}
                  {idx === 0 && <span className="text-emerald-400 ml-1">*</span>}
                </span>
                <span className="tabular-nums text-slate-300">
                  <strong className="text-white">{b.runs}</strong> ({b.balls}) • SR {b.strikeRate}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center sm:justify-end">
          {activeBowler ? (
            <div className="flex items-center justify-between sm:justify-end gap-3 w-full text-slate-200">
              <span className="text-slate-400 flex items-center gap-1">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                {activeBowler.name}
              </span>
              <span className="tabular-nums font-medium">
                {activeBowler.wickets}-{activeBowler.runs} ({activeBowler.overs} ov)
              </span>
            </div>
          ) : (
            <span className="text-slate-500">Waiting for bowler...</span>
          )}
        </div>
      </div>

      {/* Recent balls strip */}
      {recentBalls.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center gap-1.5 overflow-x-auto pb-1">
          <span className="text-[11px] text-slate-400 uppercase tracking-wider mr-1 shrink-0">
            Recent
          </span>
          {recentBalls.map((b) => {
            const badge = ballBadge(b);
            return (
              <span
                key={b.seq}
                title={`Over ${b.overLabel}: ${b.commentary || ''}`}
                className={`inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-full text-xs border shrink-0 tabular-nums ${badge.cls}`}
              >
                {badge.label}
              </span>
            );
          })}
        </div>
      )}

      {/* G2 Innings Summary */}
      {summaries && summaries.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2">
          {summaries.map((s) => (
            <div
              key={s.innings}
              className="rounded-xl bg-slate-950/70 border border-emerald-500/25 p-3 text-xs"
            >
              <div className="flex items-center gap-1.5 text-emerald-400 font-semibold mb-1">
                <Flame className="w-3.5 h-3.5" />
                <span>Innings {s.innings} AI Highlights</span>
              </div>
              <ul className="list-disc list-inside space-y-0.5 text-slate-300">
                {s.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
