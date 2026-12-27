export const BUCKETS = ['0-5', '6-10', '11+'];

export function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scoreBucket(predicted, actual) {
  const pIdx = BUCKETS.indexOf(predicted);
  const aIdx = BUCKETS.indexOf(actual);
  if (pIdx === -1 || aIdx === -1) return 0;
  if (pIdx === aIdx) return 10;
  if (Math.abs(pIdx - aIdx) === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs, legalBalls) {
  if (legalBalls <= 0) return '0.00';
  return (runs / (legalBalls / 6)).toFixed(2);
}

export function computeInningsStats(balls, maxOvers = 20) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;

  const battersMap = new Map();
  const bowlersMap = new Map();
  const fallOfWickets = [];

  for (const b of balls) {
    runs += b.total_runs;
    extras += b.extras;
    if (b.legal_ball) legalBalls += 1;
    if (b.runs_off_bat === 4) fours += 1;
    if (b.runs_off_bat === 6) sixes += 1;

    // Batter stats
    if (!battersMap.has(b.batter)) {
      battersMap.set(b.batter, {
        name: b.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: null
      });
    }
    const bat = battersMap.get(b.batter);
    bat.runs += b.runs_off_bat;
    // Wides do not count as balls faced by batter; no-balls do
    if (b.extra_type !== 'wd') {
      bat.balls += 1;
    }
    if (b.runs_off_bat === 4) bat.fours += 1;
    if (b.runs_off_bat === 6) bat.sixes += 1;

    // Ensure non-striker is tracked
    if (b.non_striker && !battersMap.has(b.non_striker)) {
      battersMap.set(b.non_striker, {
        name: b.non_striker,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: null
      });
    }

    // Bowler stats
    if (!bowlersMap.has(b.bowler)) {
      bowlersMap.set(b.bowler, {
        name: b.bowler,
        legalBalls: 0,
        runs: 0,
        wickets: 0
      });
    }
    const bowl = bowlersMap.get(b.bowler);
    if (b.legal_ball) bowl.legalBalls += 1;
    // Byes & leg-byes don't count against bowler's runs
    if (b.extra_type !== 'b' && b.extra_type !== 'lb') {
      bowl.runs += b.total_runs;
    }

    if (b.is_wicket) {
      wickets += 1;
      const outName = b.dismissed_batter || b.batter;
      if (battersMap.has(outName)) {
        battersMap.get(outName).out = true;
        battersMap.get(outName).dismissal = `${b.wicket_type || 'out'} b ${b.bowler}`;
      }
      if (b.wicket_type !== 'run out') {
        bowl.wickets += 1;
      }
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        batter: outName
      });
    }
  }

  const batters = Array.from(battersMap.values()).map((bat) => ({
    ...bat,
    strikeRate: bat.balls > 0 ? ((bat.runs / bat.balls) * 100).toFixed(1) : '0.0'
  }));

  const bowlers = Array.from(bowlersMap.values()).map((bowl) => ({
    ...bowl,
    overs: formatOvers(bowl.legalBalls),
    economy: bowl.legalBalls > 0 ? (bowl.runs / (bowl.legalBalls / 6)).toFixed(2) : '0.00'
  }));

  const isCompleted = wickets >= 10 || legalBalls >= maxOvers * 6;
  const lastBall = balls[balls.length - 1] || null;

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    isCompleted,
    batters,
    bowlers,
    fallOfWickets,
    currentBatters: lastBall ? [lastBall.batter, lastBall.non_striker] : [],
    currentBowler: lastBall ? lastBall.bowler : null
  };
}

export function getScoreboard(db, matchId) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  const allBalls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC')
    .all(matchId);

  const inn1Balls = allBalls.filter((b) => b.innings === 1);
  const inn2Balls = allBalls.filter((b) => b.innings === 2);

  const innings1 = computeInningsStats(inn1Balls, match.max_overs);
  const innings2 = computeInningsStats(inn2Balls, match.max_overs);

  const activeInningsNum = match.current_innings;
  const activeStats = activeInningsNum === 1 ? innings1 : innings2;

  const completedOversInActive = Math.floor(activeStats.legalBalls / 6);
  const ballsInCurrentOver = activeStats.legalBalls % 6;
  const currentOverNum = completedOversInActive + 1;

  // Check if any ball (even illegal like wide/nb) has been bowled in currentOverNum
  const activeBalls = activeInningsNum === 1 ? inn1Balls : inn2Balls;
  const hasCurrentOverStarted = activeBalls.some((b) => b.over_num === currentOverNum);

  let requiredRunRate = null;
  let runsNeeded = null;
  let ballsRemaining = null;
  if (activeInningsNum === 2 && match.target) {
    runsNeeded = Math.max(0, match.target - innings2.runs);
    ballsRemaining = Math.max(0, match.max_overs * 6 - innings2.legalBalls);
    requiredRunRate =
      ballsRemaining > 0 ? (runsNeeded / (ballsRemaining / 6)).toFixed(2) : '0.00';
  }

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    format: match.format,
    maxOvers: match.max_overs,
    teamA: match.team_a,
    teamB: match.team_b,
    teamAShort: match.team_a_short,
    teamBShort: match.team_b_short,
    currentInnings: activeInningsNum,
    battingTeam: match.batting_team,
    bowlingTeam: match.bowling_team,
    target: match.target,
    winner: match.winner,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    lastSeq: allBalls.length > 0 ? allBalls[allBalls.length - 1].seq : 0,
    currentOverNum,
    hasCurrentOverStarted,
    nextOpenOver: hasCurrentOverStarted ? currentOverNum + 1 : currentOverNum,
    runs: activeStats.runs,
    wickets: activeStats.wickets,
    overs: activeStats.overs,
    legalBalls: activeStats.legalBalls,
    runRate: activeStats.runRate,
    innings: {
      1: innings1,
      2: innings2
    }
  };
}

export function isOverLocked(db, matchId, innings, overNum) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return { locked: true, reason: 'Match not found' };
  if (match.status === 'completed') return { locked: true, reason: 'Match is completed' };
  if (innings < match.current_innings) {
    return { locked: true, reason: 'Innings already completed' };
  }
  if (overNum < 1 || overNum > match.max_overs) {
    return { locked: true, reason: `Over must be between 1 and ${match.max_overs}` };
  }

  // If any ball exists for (matchId, innings, overNum) or a later over, it has started/passed
  const existing = db
    .prepare(
      'SELECT 1 FROM balls WHERE match_id = ? AND innings = ? AND over_num >= ? LIMIT 1'
    )
    .get(matchId, innings, overNum);

  if (existing) {
    return { locked: true, reason: `Over ${overNum} has already started` };
  }

  return { locked: false };
}

export function scoreOverPredictions(db, matchId, innings, overNum) {
  const overBalls = db
    .prepare('SELECT total_runs FROM balls WHERE match_id = ? AND innings = ? AND over_num = ?')
    .all(matchId, innings, overNum);

  const totalRuns = overBalls.reduce((acc, b) => acc + b.total_runs, 0);
  const actualBucket = runsToBucket(totalRuns);

  const preds = db
    .prepare(
      'SELECT id, bucket FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND scored = 0'
    )
    .all(matchId, innings, overNum);

  const updateStmt = db.prepare('UPDATE predictions SET points = ?, scored = 1 WHERE id = ?');
  for (const p of preds) {
    const pts = scoreBucket(p.bucket, actualBucket);
    updateStmt.run(pts, p.id);
  }

  return { overNum, totalRuns, actualBucket, scoredCount: preds.length };
}

export function getLeaderboard(db, matchId) {
  const rows = db
    .prepare(
      `SELECT
         u.id AS userId,
         u.name AS name,
         COALESCE(SUM(p.points), 0) AS points,
         SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exactHits,
         SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS closeHits,
         COUNT(p.id) AS totalPredictions
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ?
       GROUP BY u.id, u.name
       ORDER BY points DESC, exactHits DESC, totalPredictions ASC, u.name ASC
       LIMIT 50`
    )
    .all(matchId);

  return rows;
}

export function insertBall(db, matchId, ballInput) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?')
      .get(matchId);
    const matchRow = db
      .prepare('SELECT last_seq FROM matches WHERE id = ?')
      .get(matchId);
    const seq = Math.max(row?.maxSeq || 0, matchRow?.last_seq || 0) + 1;
    db.prepare('UPDATE matches SET last_seq = ? WHERE id = ?').run(seq, matchId);
    const now = new Date().toISOString();

    const legalBall = ballInput.extraType === 'wd' || ballInput.extraType === 'nb' ? 0 : 1;
    const runsOffBat = ballInput.runsOffBat ?? 0;
    const extras = ballInput.extras ?? 0;
    const totalRuns = runsOffBat + extras;

    db.prepare(
      `INSERT INTO balls (
        match_id, seq, innings, over_num, ball_in_over, legal_ball,
        batter, non_striker, bowler, runs_off_bat, extras, extra_type,
        total_runs, is_wicket, wicket_type, dismissed_batter, commentary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      matchId,
      seq,
      ballInput.innings,
      ballInput.overNum,
      ballInput.ballInOver,
      legalBall,
      ballInput.batter,
      ballInput.nonStriker,
      ballInput.bowler,
      runsOffBat,
      extras,
      ballInput.extraType || null,
      totalRuns,
      ballInput.isWicket ? 1 : 0,
      ballInput.wicketType || null,
      ballInput.dismissedBatter || null,
      ballInput.commentary || null,
      now
    );

    const inserted = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?')
      .get(matchId, seq);

    db.exec('COMMIT');
    return formatBallDto(inserted);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function formatBallDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    matchId: row.match_id,
    seq: row.seq,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    overLabel: `${row.over_num - 1}.${row.ball_in_over}`,
    legalBall: Boolean(row.legal_ball),
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type,
    totalRuns: row.total_runs,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type,
    dismissedBatter: row.dismissed_batter,
    commentary: row.commentary,
    createdAt: row.created_at
  };
}
