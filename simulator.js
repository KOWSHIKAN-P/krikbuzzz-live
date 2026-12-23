import crypto from 'node:crypto';
import {
  formatBallDto,
  getLeaderboard,
  getScoreboard,
  insertBall,
  scoreOverPredictions
} from './cricket.js';
import {
  generateAiCommentaryAsync,
  generateDeterministicCommentary,
  generateInningsSummary
} from './ai.js';

const TEAM_A_LINEUP = [
  'Rohit Sharma',
  'Yashasvi Jaiswal',
  'Virat Kohli',
  'Suryakumar Yadav',
  'Rishabh Pant',
  'Hardik Pandya',
  'Ravindra Jadeja',
  'Axar Patel',
  'Kuldeep Yadav',
  'Jasprit Bumrah',
  'Arshdeep Singh'
];

const TEAM_B_LINEUP = [
  'Travis Head',
  'Mitchell Marsh',
  'Steve Smith',
  'Glenn Maxwell',
  'Josh Inglis',
  'Marcus Stoinis',
  'Tim David',
  'Pat Cummins',
  'Mitchell Starc',
  'Adam Zampa',
  'Josh Hazlewood'
];

function pickRandomOutcome() {
  const r = Math.random();
  if (r < 0.30) return { runsOffBat: 0, extras: 0, extraType: null, isWicket: false };
  if (r < 0.62) return { runsOffBat: 1, extras: 0, extraType: null, isWicket: false };
  if (r < 0.72) return { runsOffBat: 2, extras: 0, extraType: null, isWicket: false };
  if (r < 0.74) return { runsOffBat: 3, extras: 0, extraType: null, isWicket: false };
  if (r < 0.86) return { runsOffBat: 4, extras: 0, extraType: null, isWicket: false };
  if (r < 0.92) return { runsOffBat: 6, extras: 0, extraType: null, isWicket: false };
  if (r < 0.95) return { runsOffBat: 0, extras: 1, extraType: 'wd', isWicket: false };
  if (r < 0.965) return { runsOffBat: 1, extras: 1, extraType: 'nb', isWicket: false };
  const wicketTypes = ['caught', 'bowled', 'lbw', 'run out'];
  return {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isWicket: true,
    wicketType: wicketTypes[Math.floor(Math.random() * wicketTypes.length)]
  };
}

function getNextActors(db, match) {
  const inn = match.current_innings;
  const battingLineup = match.batting_team === match.team_a ? TEAM_A_LINEUP : TEAM_B_LINEUP;
  const bowlingLineup = match.bowling_team === match.team_a ? TEAM_A_LINEUP : TEAM_B_LINEUP;
  const bowlersPool = bowlingLineup.slice(6); // last 5 players are bowlers

  const innBalls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? AND innings = ? ORDER BY seq ASC')
    .all(match.id, inn);

  if (innBalls.length === 0) {
    return {
      overNum: 1,
      ballInOver: 1,
      batter: battingLineup[0],
      nonStriker: battingLineup[1],
      bowler: bowlersPool[0]
    };
  }

  let legalBalls = 0;
  let wickets = 0;
  for (const b of innBalls) {
    if (b.legal_ball) legalBalls += 1;
    if (b.is_wicket) wickets += 1;
  }

  const last = innBalls[innBalls.length - 1];
  let striker = last.batter;
  let nonStriker = last.non_striker;

  // Replace dismissed batter
  if (last.is_wicket) {
    const nextIdx = Math.min(wickets + 1, battingLineup.length - 1);
    const incoming = battingLineup[nextIdx] || `Batter ${nextIdx + 1}`;
    if (last.dismissed_batter === nonStriker) {
      nonStriker = incoming;
    } else {
      striker = incoming;
    }
  }

  // Rotate strike on odd runs off bat
  if (last.runs_off_bat % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballInCurrentOver = (legalBalls % 6) + 1;
  const overNum = completedOvers + 1;

  // Rotate strike at end of over (when a new over just started on a legal ball)
  if (legalBalls > 0 && legalBalls % 6 === 0 && last.legal_ball) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const bowler = bowlersPool[(overNum - 1) % bowlersPool.length];

  return {
    overNum,
    ballInOver: ballInCurrentOver,
    batter: striker,
    nonStriker,
    bowler
  };
}

export async function deliverBall(db, pubsub, matchId, customOutcome = null) {
  let match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  // If demo match was completed, reset it to loop forever
  if (match.status === 'completed') {
    if (matchId === 'demo') {
      resetDemoMatch(db, matchId);
      match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    } else {
      return { completed: true, scoreboard: getScoreboard(db, matchId) };
    }
  }

  const actors = getNextActors(db, match);
  const outcome = customOutcome ? { ...pickRandomOutcome(), ...customOutcome } : pickRandomOutcome();

  const tempBall = {
    overLabel: `${actors.overNum - 1}.${actors.ballInOver}`,
    bowler: actors.bowler,
    batter: actors.batter,
    runsOffBat: outcome.runsOffBat ?? 0,
    extras: outcome.extras ?? 0,
    extraType: outcome.extraType || null,
    totalRuns: (outcome.runsOffBat ?? 0) + (outcome.extras ?? 0),
    isWicket: Boolean(outcome.isWicket),
    wicketType: outcome.wicketType || null
  };

  const instantCommentary = outcome.commentary || generateDeterministicCommentary(tempBall);

  const ball = insertBall(db, matchId, {
    innings: match.current_innings,
    overNum: actors.overNum,
    ballInOver: actors.ballInOver,
    batter: actors.batter,
    nonStriker: actors.nonStriker,
    bowler: actors.bowler,
    runsOffBat: tempBall.runsOffBat,
    extras: tempBall.extras,
    extraType: tempBall.extraType,
    isWicket: tempBall.isWicket,
    wicketType: tempBall.wicketType,
    dismissedBatter: tempBall.isWicket ? actors.batter : null,
    commentary: instantCommentary
  });

  // Publish ball immediately — never block on LLM (M6a)
  await pubsub.publish(matchId, { type: 'ball', ...ball });

  // Fire-and-forget async AI commentary enrichment
  if (!outcome.commentary) {
    generateAiCommentaryAsync(ball)
      .then((aiText) => {
        if (!aiText) return;
        db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(
          aiText,
          matchId,
          ball.seq
        );
        pubsub.publish(matchId, {
          type: 'commentary',
          seq: ball.seq,
          commentary: aiText
        });
      })
      .catch(() => {});
  }

  // Check if over just completed (6th legal ball)
  let scoreboard = getScoreboard(db, matchId);
  const innStats = scoreboard.innings[match.current_innings];
  if (ball.legalBall && innStats.legalBalls > 0 && innStats.legalBalls % 6 === 0) {
    const scoredOver = scoreOverPredictions(db, matchId, match.current_innings, ball.over);
    const leaderboard = getLeaderboard(db, matchId);
    await pubsub.publish(matchId, {
      type: 'leaderboard',
      leaderboard,
      scoredOver
    });
  }

  // Check innings / match completion
  const targetChased =
    match.current_innings === 2 && match.target && innStats.runs >= match.target;

  if (innStats.isCompleted || targetChased) {
    const completedInnings = match.current_innings;
    const summary = await generateInningsSummary(db, matchId, completedInnings);
    if (summary) {
      db.prepare(
        `INSERT OR REPLACE INTO innings_summaries (id, match_id, innings, highlights_json, summary_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        matchId,
        completedInnings,
        JSON.stringify(summary.highlights),
        summary.summaryText,
        new Date().toISOString()
      );
      await pubsub.publish(matchId, { type: 'innings_summary', summary });
    }

    if (completedInnings === 1) {
      const target = innStats.runs + 1;
      db.prepare(
        `UPDATE matches
         SET current_innings = 2, batting_team = ?, bowling_team = ?, target = ?
         WHERE id = ?`
      ).run(match.bowling_team, match.batting_team, target, matchId);
    } else {
      let winner = 'Match Tied';
      const inn1Runs = scoreboard.innings[1].runs;
      const inn2Runs = innStats.runs;
      if (inn2Runs > inn1Runs) {
        winner = `${match.batting_team} won by ${10 - innStats.wickets} wickets`;
      } else if (inn1Runs > inn2Runs) {
        winner = `${match.bowling_team} won by ${inn1Runs - inn2Runs} runs`;
      }
      db.prepare('UPDATE matches SET status = ?, winner = ? WHERE id = ?').run(
        'completed',
        winner,
        matchId
      );
    }
    scoreboard = getScoreboard(db, matchId);
  }

  await pubsub.publish(matchId, { type: 'scorecard', scoreboard });
  return { ball, scoreboard };
}

function resetDemoMatch(db, matchId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
    db.prepare('DELETE FROM predictions WHERE match_id = ?').run(matchId);
    db.prepare('DELETE FROM innings_summaries WHERE match_id = ?').run(matchId);
    db.prepare(
      `UPDATE matches
       SET status = 'live', current_innings = 1, batting_team = team_a, bowling_team = team_b, target = NULL, winner = NULL
       WHERE id = ?`
    ).run(matchId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function startSimulator(db, pubsub, options = {}) {
  const intervalMs = Number(
    options.intervalMs || process.env.SIMULATOR_INTERVAL_MS || 2500
  );
  const matchId = options.matchId || 'demo';

  // Seed a few initial balls if demo match is brand new so first load has rich data
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM balls WHERE match_id = ?')
    .get(matchId);
  if ((countRow?.cnt || 0) === 0) {
    (async () => {
      for (let i = 0; i < 4; i++) {
        await deliverBall(db, pubsub, matchId);
      }
    })().catch(() => {});
  }

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await deliverBall(db, pubsub, matchId);
    } catch {
      // keep simulator alive
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();

  return {
    stop() {
      clearInterval(timer);
    }
  };
}
