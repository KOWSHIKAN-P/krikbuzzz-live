import { WebSocketServer, WebSocket } from 'ws';
import { formatBallDto, getScoreboard } from './cricket.js';

export function attachWsHub(server, db, pubsub) {
  const wss = new WebSocketServer({ noServer: true });
  const clientsByMatch = new Map();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  });

  function ensureMatchSubscription(matchId) {
    if (clientsByMatch.has(matchId)) return;
    const clients = new Set();
    const unsubscribe = pubsub.subscribe(matchId, (event) => {
      for (const client of clients) {
        client.enqueueOrSend(event);
      }
    });
    clientsByMatch.set(matchId, { clients, unsubscribe });
  }

  wss.on('connection', (ws, _req, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const sinceSeq = hasSince ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : null;

    ensureMatchSubscription(matchId);
    const entry = clientsByMatch.get(matchId);

    let replaying = true;
    let lastSentSeq = sinceSeq ?? 0;
    const pendingQueue = [];

    const safeSend = (payload) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const clientState = {
      ws,
      enqueueOrSend(event) {
        if (replaying) {
          pendingQueue.push(event);
          return;
        }
        if (event.type === 'ball') {
          if (event.seq <= lastSentSeq) return;
          lastSentSeq = event.seq;
        }
        safeSend(event);
      }
    };

    entry.clients.add(clientState);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // Step 1: Replay missed balls if `since` was provided
    if (hasSince) {
      const missedRows = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
        .all(matchId, sinceSeq);

      for (const row of missedRows) {
        const dto = formatBallDto(row);
        if (dto.seq > lastSentSeq) {
          lastSentSeq = dto.seq;
          safeSend({ type: 'ball', ...dto });
        }
      }
    } else {
      // Track latest seq so live balls don't duplicate anything already in snapshot
      const latest = db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?')
        .get(matchId);
      lastSentSeq = latest?.maxSeq || 0;
    }

    // Step 2: Send current scoreboard snapshot
    const scoreboard = getScoreboard(db, matchId);
    if (scoreboard) {
      safeSend({ type: 'snapshot', scoreboard });
    }

    // Step 3: Drain any live events that arrived during replay without duplicates
    for (const event of pendingQueue) {
      if (event.type === 'ball') {
        if (event.seq <= lastSentSeq) continue;
        lastSentSeq = event.seq;
      }
      safeSend(event);
    }
    pendingQueue.length = 0;
    replaying = false;

    ws.on('close', () => {
      entry.clients.delete(clientState);
      if (entry.clients.size === 0) {
        entry.unsubscribe();
        clientsByMatch.delete(matchId);
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref();

  return {
    wss,
    getClientCount(matchId) {
      return clientsByMatch.get(matchId)?.clients.size || 0;
    },
    close() {
      clearInterval(heartbeat);
      wss.close();
    }
  };
}
