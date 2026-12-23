import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { initDb, closeDb } from '../src/db.js';
import { PubSubBus } from '../src/pubsub.js';
import { createApp } from '../src/app.js';
import { attachWsHub } from '../src/wsHub.js';
import { deliverBall } from '../src/simulator.js';

let server;
let wsBase;
let db;
let pubsub;
let wsHub;

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()));
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

before(async () => {
  db = initDb(':memory:');
  pubsub = new PubSubBus();
  const app = createApp({ db, pubsub });
  server = http.createServer(app);
  wsHub = attachWsHub(server, db, pubsub);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  wsBase = `ws://127.0.0.1:${port}/ws`;
});

after(async () => {
  wsHub?.close();
  await pubsub?.close();
  closeDb();
  await new Promise((resolve) => server.close(resolve));
});

describe('Realtime WebSocket 50-client fan-out & reconnect replay', () => {
  it('delivers a ball to 50 concurrent WebSocket clients within 1 second', async () => {
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectWs(`${wsBase}?matchId=demo`))
    );

    const start = Date.now();
    const { ball } = await deliverBall(db, pubsub, 'demo', {
      runsOffBat: 4,
      extras: 0,
      extraType: null,
      isWicket: false
    });

    // Wait until all 50 clients have received the ball with seq === ball.seq
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Timed out waiting for 50 clients')),
        1000
      );
      const check = setInterval(() => {
        const allReceived = clients.every((c) =>
          c.messages.some((m) => m.type === 'ball' && m.seq === ball.seq)
        );
        if (allReceived) {
          clearInterval(check);
          clearTimeout(timeout);
          resolve();
        }
      }, 10);
    });

    const elapsed = Date.now() - start;
    assert.ok(elapsed < 1000, `Expected <1000ms fan-out, got ${elapsed}ms`);

    for (const c of clients) {
      c.ws.close();
    }
  });

  it('replays missed balls in order before live balls on reconnect', async () => {
    // Current seq is 1; deliver 3 more balls (2, 3, 4) while client is disconnected
    await deliverBall(db, pubsub, 'demo', { runsOffBat: 1, extras: 0, isWicket: false });
    await deliverBall(db, pubsub, 'demo', { runsOffBat: 2, extras: 0, isWicket: false });
    await deliverBall(db, pubsub, 'demo', { runsOffBat: 6, extras: 0, isWicket: false });

    // Reconnect with since=1
    const { ws, messages } = await connectWs(`${wsBase}?matchId=demo&since=1`);

    // Trigger live ball 5
    await deliverBall(db, pubsub, 'demo', { runsOffBat: 0, extras: 0, isWicket: false });

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Replay timeout')), 1000);
      const check = setInterval(() => {
        const ballMsgs = messages.filter((m) => m.type === 'ball');
        if (ballMsgs.length >= 4) {
          clearInterval(check);
          clearTimeout(timeout);
          resolve();
        }
      }, 10);
    });

    const seqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    assert.deepEqual(seqs, [2, 3, 4, 5]);
    ws.close();
  });
});
