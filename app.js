import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { hashPassword, verifyPassword } from './db.js';
import { requireAuth, requireRole, signToken } from './auth.js';
import {
  BUCKETS,
  formatBallDto,
  getLeaderboard,
  getScoreboard,
  isOverLocked
} from './cricket.js';
import { askTheMatch, moderateChatMessage } from './ai.js';
import { deliverBall } from './simulator.js';

export function createApp({ db, pubsub }) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // In-memory sliding-window rate limiter for chat: 5 messages per 10 seconds per user
  const chatRateMap = new Map();

  function isChatRateLimited(userId) {
    const now = Date.now();
    const windowMs = 10_000;
    const maxMsgs = 5;
    const timestamps = (chatRateMap.get(userId) || []).filter((ts) => now - ts < windowMs);
    chatRateMap.set(userId, timestamps);
    return timestamps.length >= maxMsgs;
  }

  function recordChatMessage(userId) {
    const now = Date.now();
    const windowMs = 10_000;
    const timestamps = (chatRateMap.get(userId) || []).filter((ts) => now - ts < windowMs);
    timestamps.push(now);
    chatRateMap.set(userId, timestamps);
  }

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Auth
  app.post('/api/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (!name) {
      return res.status(400).json({ error: 'Name is required' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const user = {
      id: `user-${crypto.randomUUID()}`,
      email,
      name,
      role: 'fan' // Always enforce fan role on public signup
    };

    db.prepare(
      'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(user.id, user.email, hashPassword(password), user.name, user.role, new Date().toISOString());

    const token = signToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role
    };
    const token = signToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  // Matches
  app.get('/api/matches', (_req, res) => {
    const rows = db.prepare('SELECT * FROM matches ORDER BY created_at DESC').all();
    const matches = rows.map((m) => ({
      id: m.id,
      title: m.title,
      format: m.format,
      teamA: m.team_a,
      teamB: m.team_b,
      teamAShort: m.team_a_short,
      teamBShort: m.team_b_short,
      status: m.status,
      currentInnings: m.current_innings,
      scoreboard: getScoreboard(db, m.id)
    }));
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const scoreboard = getScoreboard(db, req.params.id);
    if (!scoreboard) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const summaries = db
      .prepare('SELECT innings, highlights_json, summary_text, created_at FROM innings_summaries WHERE match_id = ? ORDER BY innings ASC')
      .all(req.params.id)
      .map((r) => ({
        innings: r.innings,
        highlights: JSON.parse(r.highlights_json),
        summaryText: r.summary_text,
        createdAt: r.created_at
      }));

    res.json({ scoreboard, summaries });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const since = Number.parseInt(req.query.since ?? '0', 10);
    const safeSince = Number.isNaN(since) ? 0 : since;

    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(req.params.id, safeSince);

    res.json({ balls: rows.map(formatBallDto) });
  });

  // Predictions
  app.post('/api/matches/:id/predictions', requireAuth(db), (req, res) => {
    const matchId = req.params.id;
    const innings = Number.parseInt(req.body?.innings, 10);
    const over = Number.parseInt(req.body?.over, 10);
    const bucket = String(req.body?.bucket || '');

    if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1) {
      return res.status(400).json({ error: 'over must be a positive integer' });
    }
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'bucket must be 0-5, 6-10, or 11+' });
    }

    const lock = isOverLocked(db, matchId, innings, over);
    if (lock.locked) {
      return res.status(409).json({ error: lock.reason });
    }

    const existing = db
      .prepare(
        'SELECT id FROM predictions WHERE match_id = ? AND user_id = ? AND innings = ? AND over_num = ?'
      )
      .get(matchId, req.user.id, innings, over);
    if (existing) {
      return res.status(409).json({ error: 'You already predicted this over' });
    }

    const prediction = {
      id: `pred-${crypto.randomUUID()}`,
      matchId,
      userId: req.user.id,
      innings,
      over,
      bucket,
      points: 0,
      scored: false,
      createdAt: new Date().toISOString()
    };

    db.prepare(
      `INSERT INTO predictions (id, match_id, user_id, innings, over_num, bucket, points, scored, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`
    ).run(
      prediction.id,
      prediction.matchId,
      prediction.userId,
      prediction.innings,
      prediction.over,
      prediction.bucket,
      prediction.createdAt
    );

    res.status(201).json({ prediction });
  });

  app.get('/api/matches/:id/predictions/me', requireAuth(db), (req, res) => {
    const rows = db
      .prepare(
        'SELECT id, innings, over_num AS over, bucket, points, scored, created_at AS createdAt FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY innings DESC, over_num DESC'
      )
      .all(req.params.id, req.user.id);
    res.json({
      predictions: rows.map((r) => ({ ...r, scored: Boolean(r.scored) }))
    });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }
    res.json({ leaderboard: getLeaderboard(db, req.params.id) });
  });

  // Fan Chat
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const rows = db
      .prepare(
        `SELECT id, match_id AS matchId, user_id AS userId, user_name AS userName, text, created_at AS createdAt
         FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT 50`
      )
      .all(req.params.id);
    res.json({ messages: rows.reverse() });
  });

  app.post('/api/matches/:id/chat', requireAuth(db), async (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    if (isChatRateLimited(req.user.id)) {
      return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
    }

    const text = String(req.body?.text || '').trim();
    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({ error: 'Message blocked by moderation', reason: mod.reason });
    }

    recordChatMessage(req.user.id);

    const message = {
      id: `chat-${crypto.randomUUID()}`,
      matchId,
      userId: req.user.id,
      userName: req.user.name,
      text,
      createdAt: new Date().toISOString()
    };

    db.prepare(
      'INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      message.id,
      message.matchId,
      message.userId,
      message.userName,
      message.text,
      message.createdAt
    );

    await pubsub.publish(matchId, { type: 'chat', message });
    res.status(201).json({ message });
  });

  // Ask the match (AI Q&A)
  app.post('/api/matches/:id/ask', async (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Question is required' });
    }
    const result = await askTheMatch(db, matchId, question);
    res.json(result);
  });

  // Admin-only simulate endpoint
  app.post('/api/matches/:id/simulate', requireAuth(db), requireRole('admin'), async (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const outcome = req.body?.outcome || null;
    const result = await deliverBall(db, pubsub, matchId, outcome);
    res.json(result);
  });

  // Serve built client if available
  const clientDist = path.resolve(process.cwd(), '..', 'client', 'dist');
  const altClientDist = path.resolve(process.cwd(), 'client', 'dist');
  const distDir = fs.existsSync(clientDist)
    ? clientDist
    : fs.existsSync(altClientDist)
      ? altClientDist
      : null;

  if (distDir) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
