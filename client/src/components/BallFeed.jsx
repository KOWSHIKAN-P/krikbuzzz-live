import React from 'react';
import { Radio } from 'lucide-react';

export default function BallFeed({ balls, loading }) {
  if (loading && balls.length === 0) {
    return (
      <div className="space-y-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 rounded-xl bg-slate-900 border border-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-8 text-center text-slate-400">
        <Radio className="w-8 h-8 mx-auto mb-2 text-emerald-500/60" />
        <p className="text-sm font-medium text-slate-300">Waiting for the first delivery...</p>
        <p className="text-xs text-slate-500 mt-1">Live ball-by-ball commentary will appear here automatically.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2" aria-label="Ball by ball commentary">
      {balls.map((ball) => {
        const isBoundary = ball.runsOffBat === 4 || ball.runsOffBat === 6;
        const borderCls = ball.isWicket
          ? 'border-rose-500/50 bg-rose-950/20'
          : isBoundary
            ? 'border-amber-500/40 bg-amber-950/15'
            : 'border-slate-800 bg-slate-900/90';

        const pillCls = ball.isWicket
          ? 'bg-rose-600 text-white'
          : ball.runsOffBat === 6
            ? 'bg-amber-500 text-slate-950 font-bold'
            : ball.runsOffBat === 4
              ? 'bg-emerald-500 text-slate-950 font-bold'
              : 'bg-slate-800 text-slate-200';

        const pillText = ball.isWicket
          ? 'W'
          : ball.extraType
            ? `${ball.totalRuns}${ball.extraType}`
            : String(ball.totalRuns);

        return (
          <article
            key={ball.seq}
            className={`rounded-xl border p-3 transition-colors ${borderCls}`}
          >
            <div className="flex items-start gap-3">
              <div className="flex flex-col items-center shrink-0">
                <span className="text-xs font-bold text-slate-300 tabular-nums">
                  {ball.overLabel}
                </span>
                <span
                  className={`mt-1 inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-lg text-xs tabular-nums ${pillCls}`}
                >
                  {pillText}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span className="truncate font-medium text-slate-300">
                    {ball.bowler} to {ball.batter}
                  </span>
                  <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                    #{ball.seq}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-100 leading-snug">
                  {ball.commentary || `${ball.totalRuns} runs`}
                </p>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
