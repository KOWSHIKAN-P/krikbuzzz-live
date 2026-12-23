import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { initDb, closeDb } from '../src/db.js';
import { PubSubBus } from '../src/pubsub.js';
import { createApp } from '../src/app.js';
import { attachWsHub } from '../src/wsHub.js';

let server;
let baseUrl;
let db;
let pubsub;
let wsHub;

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  process.env.DB_PATH = ':memory:';
  db = initDb(':memory:');
  pubsub = new PubSubBus();
  const app = createApp({ db, pubsub });
  server = http.createServer(app);
  wsHub = attachWsHub(server, db, pubsub);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  wsHub?.close();
  await pubsub?.close();
  closeDb();
  await new Promise((resolve) => server.close(resolve));
});

describe('Krikbuzz Live API contract tests', () => {
  let fanToken;
  let adminToken;

  it('GET /api/health returns ok', async () => {
    const res = await req('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { status: 'ok' });
  });

  it('POST /api/auth/signup enforces fan role & login works', async () => {
    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'fan1@test.com',
        password: 'password123',
        name: 'Fan One',
        role: 'admin' // attempt privilege escalation
      }
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.user.role, 'fan');
    assert.ok(signup.data.token);
    fanToken = signup.data.token;

    const login = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'admin123!' }
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'admin');
    adminToken = login.data.token;
  });

  it('POST /api/matches/demo/simulate is admin-only', async () => {
    const unauth = await req('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(unauth.status, 401);

    const asFan = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { outcome: { runsOffBat: 4, extras: 0, extraType: null, isWicket: false } }
    });
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.data.ball.seq, 1);
  });

  it('GET /api/matches and GET /api/matches/demo/balls?since=<seq> work', async () => {
    await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { outcome: { runsOffBat: 6, extras: 0, extraType: null, isWicket: false } }
    });

    const matches = await req('/api/matches');
    assert.equal(matches.status, 200);
    assert.ok(matches.data.matches.some((m) => m.id === 'demo'));

    const ballsSince1 = await req('/api/matches/demo/balls?since=1');
    assert.equal(ballsSince1.status, 200);
    assert.equal(ballsSince1.data.balls.length, 1);
    assert.equal(ballsSince1.data.balls[0].seq, 2);
  });

  it('Predictions lock started overs, prevent duplicates, and score completed overs', async () => {
    // Over 1 has already started (2 balls bowled) -> should lock (409)
    const locked = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' }
    });
    assert.equal(locked.status, 409);

    // Over 2 is open -> should succeed (201)
    const okPred = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' }
    });
    assert.equal(okPred.status, 201);

    // Duplicate prediction for Over 2 -> 409
    const dupPred = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' }
    });
    assert.equal(dupPred.status, 409);

    // Complete Over 1 (4 more legal balls) and Over 2 (6 balls of 1 run each = 6 runs -> '6-10')
    for (let i = 0; i < 4; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { outcome: { runsOffBat: 1, extras: 0, extraType: null, isWicket: false } }
      });
    }
    for (let i = 0; i < 6; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { outcome: { runsOffBat: 1, extras: 0, extraType: null, isWicket: false } }
      });
    }

    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard.length, 1);
    assert.equal(lb.data.leaderboard[0].points, 10);
  });

  it('Fan chat moderates abuse (422) and rate limits >5 msgs / 10s (429)', async () => {
    const abused = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'what a bitch move' }
    });
    assert.equal(abused.status, 422);

    for (let i = 1; i <= 5; i++) {
      const ok = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Go India! #${i}` }
      });
      assert.equal(ok.status, 201);
    }

    const limited = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'One too many' }
    });
    assert.equal(limited.status, 429);
  });

  it('Ask the match answers grounded stats and refuses unanswerable questions', async () => {
    const topScorer = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' }
    });
    assert.equal(topScorer.status, 200);
    assert.match(topScorer.data.answer, /top scorer/i);

    const weather = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather forecast at the stadium?' }
    });
    assert.equal(weather.status, 200);
    assert.match(weather.data.answer, /cannot answer|does not/i);
  });
});
