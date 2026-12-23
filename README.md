# Krikbuzz Live

A real-time, mobile-first cricket match centre built with **React + Vite + Tailwind CSS**, **Node.js + Express + WebSockets (`ws`)**, **SQLite (`node:sqlite`)**, and optional **Redis Pub/Sub** + **LLM** integration.

## Quick Start

```bash
# 1. Install dependencies
npm --prefix server install
npm --prefix client install

# 2. Build the React PWA client
npm --prefix client run build

# 3. Start the server (serves API, WebSocket /ws, simulator, and built client)
npm --prefix server start
```

Open `http://localhost:4000` (or run `npm --prefix client run dev` on `http://localhost:5173` during development).

### Default Admin Account (for `/simulate`)
- **Email**: `admin@krikbuzz.live`
- **Password**: `admin123!`

Fans can sign up via `POST /api/auth/signup` or the **Sign In** modal (`role: "fan"` is always enforced on the server).

## Environment Variables

Copy `.env.example` to `.env` if needed:
- `PORT` (default `4000`)
- `JWT_SECRET` (HMAC-SHA256 secret)
- `DB_PATH` (default `./data/krikbuzz.db`)
- `SIMULATOR_ENABLED` (default `true`)
- `SIMULATOR_INTERVAL_MS` (default `2500`)
- `REDIS_URL` (optional; enables Redis Pub/Sub across multiple server instances)
- `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` (optional; falls back to the built-in deterministic grounded engine when unset)

## Running Tests

```bash
node --test server/tests/*.test.js
```

Includes:
- **Unit tests** (`unit.test.js`): overs/run-rate math, legal vs wide/no-ball accounting, prediction bucket scoring, JWT verification, chat moderation, ball-only commentary.
- **Contract tests** (`contract.test.js`): all required REST endpoints, role enforcement, prediction locking/scoring, chat rate-limiting (`429`) & moderation (`422`), grounded "Ask the match" Q&A.
- **Realtime load & replay tests** (`realtime.test.js`): 50 concurrent WebSocket clients receiving a ball within `< 1s`, plus reconnect replay via `?matchId=demo&since=<seq>`.

## Architecture Notes

### 1. How a reconnecting fan gets missed balls
In `server/src/wsHub.js`, when a client connects to `/ws?matchId=demo&since=<seq>`:
1. The server subscribes to the match's pub/sub channel **before** querying SQLite, placing incoming live events into a `pendingQueue` while `replaying = true`.
2. It queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and sends each missed ball in order, tracking `lastSentSeq`.
3. It drains `pendingQueue`, skipping any event with `seq <= lastSentSeq` so there are zero duplicates and strict monotonic ordering before switching to direct live streaming.

### 2. How we stop the AI from inventing stats
- **Ball commentary (M6a)**: Generated strictly from the single delivery's JSON (`overLabel`, `bowler`, `batter`, `runsOffBat`, `extras`, `extraType`, `isWicket`, `wicketType`) and executed asynchronously after the WebSocket `ball` broadcast so it never blocks the live feed.
- **Ask the match (M6b)**: `buildGroundedMatchFacts()` computes exact totals, strike rates, economy, boundaries, extras, and fall of wickets from SQLite. Out-of-scope questions (weather, toss, career stats, future predictions) are refused, and any LLM call receives only the verified factsheet with a strict no-extrapolation system prompt.

### 3. What breaks first at 100,000 fans
1. **Single-process WebSocket fan-out & event loop**: Serializing and writing 100,000 JSON frames in one Node.js process saturates CPU and socket buffers. Fix: scale horizontally behind a sticky/L7 load balancer using the Redis Pub/Sub adapter (`REDIS_URL`), or offload fan-out to dedicated edge WebSocket gateways.
2. **SQLite write lock & reconnect thundering herd**: If 100,000 clients reconnect simultaneously with `since=<seq>`, 100,000 `SELECT * FROM balls` queries hit SQLite at once. Fix: migrate to Postgres + read replicas, cache recent ball slices in Redis (`ZRANGEBYSCORE`), and add jittered exponential backoff on client reconnect.
3. **In-memory chat rate limiter**: `chatRateMap` is per-process. Fix: move the sliding window counter to Redis (`INCR` + `EXPIRE` or Lua script) so rate limits hold across all instances.
