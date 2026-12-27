import { getScoreboard } from './cricket.js';

const ABUSIVE_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|dick|cunt|whore|slut|retard|faggot|nigger|chutiya|madarchod|bhenchod|bsdk|mc|bc|gaandu|harami|kutta|kamina)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill|bomb\s+threat)\b/i,
  /\b(idiot|moron|stupid\s+loser|trash\s+player\s+die)\b/i
];

function getLlmConfig() {
  if (process.env.GEMINI_API_KEY) {
    return { provider: 'gemini', apiKey: process.env.GEMINI_API_KEY };
  }
  if (process.env.GROQ_API_KEY) {
    return { provider: 'groq', apiKey: process.env.GROQ_API_KEY };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return { provider: 'openrouter', apiKey: process.env.OPENROUTER_API_KEY };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: 'openai', apiKey: process.env.OPENAI_API_KEY };
  }
  return null;
}

async function callLlm(systemPrompt, userPrompt, timeoutMs = 4500) {
  const cfg = getLlmConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (cfg.provider === 'gemini') {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${cfg.apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 220 }
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpointMap = {
      groq: 'https://api.groq.com/openai/v1/chat/completions',
      openrouter: 'https://openrouter.ai/api/v1/chat/completions',
      openai: 'https://api.openai.com/v1/chat/completions'
    };
    const modelMap = {
      groq: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
      openrouter: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
      openai: process.env.OPENAI_MODEL || 'gpt-4o-mini'
    };

    const res = await fetch(endpointMap[cfg.provider], {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelMap[cfg.provider],
        temperature: 0.2,
        max_tokens: 220,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function generateDeterministicCommentary(ball) {
  const { overLabel, bowler, batter, runsOffBat, extras, extraType, isWicket, wicketType } = ball;
  if (isWicket) {
    return `${overLabel}: WICKET! ${bowler} gets ${batter} (${wicketType || 'out'})!`;
  }
  if (extraType === 'wd') {
    return `${overLabel}: ${bowler} bowls it wide of ${batter}, ${extras} extra${extras > 1 ? 's' : ''}.`;
  }
  if (extraType === 'nb') {
    return `${overLabel}: No-ball from ${bowler}! ${runsOffBat} run${runsOffBat === 1 ? '' : 's'} off the bat plus ${extras} extra.`;
  }
  if (runsOffBat === 6) {
    return `${overLabel}: SIX! ${batter} launches ${bowler} over the ropes!`;
  }
  if (runsOffBat === 4) {
    return `${overLabel}: FOUR! ${batter} finds the boundary off ${bowler}.`;
  }
  if (runsOffBat === 0 && extras === 0) {
    return `${overLabel}: Dot ball — ${bowler} keeps ${batter} quiet.`;
  }
  return `${overLabel}: ${batter} takes ${runsOffBat} run${runsOffBat === 1 ? '' : 's'} off ${bowler}.`;
}

export async function generateAiCommentaryAsync(ball) {
  const cfg = getLlmConfig();
  if (!cfg) return null;

  const ballDataOnly = {
    overLabel: ball.overLabel,
    bowler: ball.bowler,
    batter: ball.batter,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType
  };

  const systemPrompt =
    'You are a cricket commentator. Write ONE crisp, vivid commentary sentence (max 20 words) using ONLY the provided ball JSON. Never mention any score, total, or stat not in the JSON.';
  const text = await callLlm(systemPrompt, JSON.stringify(ballDataOnly), 3500);
  return text;
}

export async function moderateChatMessage(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }
  if (trimmed.length > 500) {
    return { allowed: false, reason: 'Message exceeds 500 characters' };
  }

  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { allowed: false, reason: 'Abusive or offensive language is not permitted' };
    }
  }

  // Excessive repeated characters spam check
  if (/(.)\1{12,}/.test(trimmed)) {
    return { allowed: false, reason: 'Spam detected' };
  }

  const cfg = getLlmConfig();
  if (cfg) {
    const verdict = await callLlm(
      'You are a chat moderator for a sports fan chat. Reply ONLY "ALLOW" or "BLOCK: <short reason>". Block hate speech, slurs, harassment, threats, or explicit abuse. Allow normal sports banter.',
      trimmed,
      2500
    );
    if (verdict && verdict.toUpperCase().startsWith('BLOCK')) {
      return {
        allowed: false,
        reason: verdict.slice(5).replace(/^[:\s-]+/, '') || 'Flagged by AI moderation'
      };
    }
  }

  return { allowed: true };
}

function buildGroundedMatchFacts(db, matchId) {
  const sb = getScoreboard(db, matchId);
  if (!sb) return null;

  const balls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC')
    .all(matchId);

  const allBatters = [...sb.innings[1].batters, ...sb.innings[2].batters];
  const allBowlers = [...sb.innings[1].bowlers, ...sb.innings[2].bowlers];

  const topScorer =
    allBatters.length > 0
      ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const topWicketTaker =
    allBowlers.length > 0
      ? [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]
      : null;

  const recentBalls = balls.slice(-6).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    overLabel: `${b.over_num - 1}.${b.ball_in_over}`,
    batter: b.batter,
    bowler: b.bowler,
    totalRuns: b.total_runs,
    isWicket: Boolean(b.is_wicket),
    wicketType: b.wicket_type
  }));

  return {
    matchId: sb.matchId,
    title: sb.title,
    status: sb.status,
    currentInnings: sb.currentInnings,
    battingTeam: sb.battingTeam,
    bowlingTeam: sb.bowlingTeam,
    score: `${sb.runs}/${sb.wickets}`,
    overs: sb.overs,
    runRate: sb.runRate,
    target: sb.target,
    runsNeeded: sb.runsNeeded,
    winner: sb.winner,
    totalBallsRecorded: balls.length,
    topScorer,
    topWicketTaker,
    innings1: {
      runs: sb.innings[1].runs,
      wickets: sb.innings[1].wickets,
      overs: sb.innings[1].overs,
      runRate: sb.innings[1].runRate,
      fours: sb.innings[1].fours,
      sixes: sb.innings[1].sixes,
      extras: sb.innings[1].extras,
      batters: sb.innings[1].batters,
      bowlers: sb.innings[1].bowlers,
      fallOfWickets: sb.innings[1].fallOfWickets
    },
    innings2: {
      runs: sb.innings[2].runs,
      wickets: sb.innings[2].wickets,
      overs: sb.innings[2].overs,
      runRate: sb.innings[2].runRate,
      fours: sb.innings[2].fours,
      sixes: sb.innings[2].sixes,
      extras: sb.innings[2].extras,
      batters: sb.innings[2].batters,
      bowlers: sb.innings[2].bowlers,
      fallOfWickets: sb.innings[2].fallOfWickets
    },
    recentBalls
  };
}

function answerDeterministically(question, facts) {
  const q = question.toLowerCase();

  // Unanswerable / out-of-scope topics
  const outOfScope = [
    'weather',
    'rain',
    'pitch',
    'toss',
    'umpire',
    'stadium',
    'crowd',
    'career',
    'odi',
    'test average',
    'ranking',
    'will win',
    'predict',
    'future',
    'salary',
    'coach',
    'captain'
  ];
  if (outOfScope.some((kw) => q.includes(kw))) {
    return 'I cannot answer that from the stored match data. I only have ball-by-ball delivery records, batter/bowler stats, and the live scorecard for this match.';
  }

  if (facts.totalBallsRecorded === 0) {
    return 'No balls have been bowled yet in this match, so there are no recorded stats to report.';
  }

  if (q.includes('top scorer') || q.includes('highest scorer') || q.includes('most runs') || q.includes('leading run')) {
    if (!facts.topScorer) return 'No batting records are available yet.';
    const b = facts.topScorer;
    return `The top scorer is ${b.name} with ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}).`;
  }

  if (q.includes('top bowler') || q.includes('most wickets') || q.includes('leading wicket') || q.includes('best bowler')) {
    if (!facts.topWicketTaker) return 'No bowling records are available yet.';
    const bw = facts.topWicketTaker;
    return `The leading wicket-taker is ${bw.name} with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs (Econ ${bw.economy}).`;
  }

  if (q.includes('six') || q.includes('four') || q.includes('boundar')) {
    const totalFours = facts.innings1.fours + facts.innings2.fours;
    const totalSixes = facts.innings1.sixes + facts.innings2.sixes;
    return `In this match so far, there have been ${totalFours} fours and ${totalSixes} sixes (${totalFours + totalSixes} total boundaries).`;
  }

  if (q.includes('extra')) {
    const totalExtras = facts.innings1.extras + facts.innings2.extras;
    return `Total extras conceded so far: ${totalExtras} (Innings 1: ${facts.innings1.extras}, Innings 2: ${facts.innings2.extras}).`;
  }

  if (q.includes('wicket') || q.includes('fall')) {
    const activeInn = facts.currentInnings === 1 ? facts.innings1 : facts.innings2;
    if (activeInn.fallOfWickets.length === 0) {
      return `No wickets have fallen in the current innings (${facts.battingTeam} are ${facts.score}).`;
    }
    const list = activeInn.fallOfWickets
      .map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.overs} ov)`)
      .join(', ');
    return `Fall of wickets in innings ${facts.currentInnings}: ${list}.`;
  }

  if (q.includes('last ball') || q.includes('recent')) {
    const last = facts.recentBalls[facts.recentBalls.length - 1];
    if (!last) return 'No balls recorded yet.';
    return `Last ball (${last.overLabel}): ${last.bowler} to ${last.batter}, ${last.totalRuns} run${last.totalRuns === 1 ? '' : 's'}${last.isWicket ? ` and WICKET (${last.wicketType || 'out'})` : ''}.`;
  }

  if (q.includes('score') || q.includes('run rate') || q.includes('overs') || q.includes('batting') || q.includes('target')) {
    let reply = `${facts.battingTeam} are ${facts.score} in ${facts.overs} overs (Run Rate: ${facts.runRate}).`;
    if (facts.target) {
      reply += ` Target is ${facts.target}, needing ${facts.runsNeeded} more runs.`;
    }
    if (facts.winner) {
      reply += ` Result: ${facts.winner}.`;
    }
    return reply;
  }

  // Check if question mentions a specific batter or bowler name
  const allBatters = [...facts.innings1.batters, ...facts.innings2.batters];
  for (const bat of allBatters) {
    if (q.includes(bat.name.toLowerCase()) || q.includes(bat.name.split(' ').pop().toLowerCase())) {
      return `${bat.name}: ${bat.runs} runs off ${bat.balls} balls (${bat.fours} fours, ${bat.sixes} sixes, SR ${bat.strikeRate})${bat.out ? `, ${bat.dismissal}` : ', not out'}.`;
    }
  }

  const allBowlers = [...facts.innings1.bowlers, ...facts.innings2.bowlers];
  for (const bowl of allBowlers) {
    if (q.includes(bowl.name.toLowerCase()) || q.includes(bowl.name.split(' ').pop().toLowerCase())) {
      return `${bowl.name}: ${bowl.overs} overs, ${bowl.runs} runs conceded, ${bowl.wickets} wicket${bowl.wickets === 1 ? '' : 's'} (Econ ${bowl.economy}).`;
    }
  }

  return 'I cannot answer that from the stored match data. Try asking about the current score, top scorer, leading wicket-taker, boundaries, extras, fall of wickets, or a specific player in this match.';
}

export async function askTheMatch(db, matchId, question) {
  const q = String(question || '').trim();
  if (!q) {
    return { answer: 'Please provide a question about the match.' };
  }

  const facts = buildGroundedMatchFacts(db, matchId);
  if (!facts) {
    return { answer: 'Match not found.' };
  }

  const cfg = getLlmConfig();
  if (cfg) {
    const systemPrompt = [
      'You are Krikbuzz Live Match Analyst.',
      'Answer the user question STRICTLY using ONLY the JSON data in MATCH_DATA.',
      'NEVER invent, guess, or extrapolate any number, player, or event not present in MATCH_DATA.',
      'If MATCH_DATA does not contain the information to answer the question (e.g., weather, toss, pitch, career stats, or future outcomes), refuse politely and state that the stored match data does not have that information.',
      'Keep answers concise (1-3 sentences).'
    ].join(' ');

    const llmAnswer = await callLlm(
      systemPrompt,
      `MATCH_DATA:\n${JSON.stringify(facts)}\n\nQUESTION: ${q}`,
      4500
    );
    if (llmAnswer) {
      return { answer: llmAnswer };
    }
  }

  return { answer: answerDeterministically(q, facts) };
}

export async function generateInningsSummary(db, matchId, inningsNum) {
  const sb = getScoreboard(db, matchId);
  if (!sb) return null;
  const inn = sb.innings[inningsNum];
  if (!inn) return null;

  const topBat = [...inn.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];

  const highlights = [
    `Innings ${inningsNum} closed at ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}) with ${inn.fours} fours and ${inn.sixes} sixes.`,
    topBat
      ? `Top batter: ${topBat.name} scored ${topBat.runs} (${topBat.balls}b, SR ${topBat.strikeRate}).`
      : 'No batting highlights recorded.',
    topBowl
      ? `Pick of the bowlers: ${topBowl.name} took ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs.`
      : 'No bowling highlights recorded.'
  ];

  let summaryText = highlights.join(' ');
  const cfg = getLlmConfig();
  if (cfg) {
    const llmText = await callLlm(
      'Summarize these 3 cricket innings highlights in 2-3 crisp sentences using ONLY the provided facts. Do not invent any numbers.',
      JSON.stringify({ innings: inningsNum, runs: inn.runs, wickets: inn.wickets, overs: inn.overs, highlights }),
      4000
    );
    if (llmText) summaryText = llmText;
  }

  return { innings: inningsNum, highlights, summaryText };
}
