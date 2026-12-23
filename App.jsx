import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  LogIn,
  LogOut,
  MessageSquare,
  Play,
  Radio,
  Sparkles,
  Target,
  Wifi,
  WifiOff
} from 'lucide-react';
import { apiRequest } from './api.js';
import ScoreboardCard from './components/ScoreboardCard.jsx';
import BallFeed from './components/BallFeed.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import AskPanel from './components/AskPanel.jsx';
import AuthModal from './components/AuthModal.jsx';

const MATCH_ID = 'demo';

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('kb_token') || '');
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('kb_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [scoreboard, setScoreboard] = useState(() => {
    try {
      const cached = localStorage.getItem(`kb_sb_${MATCH_ID}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);

  const [activeTab, setActiveTab] = useState('live');
  const [wsStatus, setWsStatus] = useState('connecting');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [authOpen, setAuthOpen] = useState(false);
  const [wicketAlerts, setWicketAlerts] = useState(false);

  const lastSeqRef = useRef(0);
  const wicketAlertsRef = useRef(false);
  wicketAlertsRef.current = wicketAlerts;

  const handleAuthSuccess = useCallback((newToken, newUser) => {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('kb_token', newToken);
    localStorage.setItem('kb_user', JSON.stringify(newUser));
  }, []);

  const handleLogout = useCallback(() => {
    setToken('');
    setUser(null);
    setMyPredictions([]);
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
  }, []);

  const toggleWicketAlerts = async () => {
    if (!('Notification' in window)) return;
    if (!wicketAlerts) {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        setWicketAlerts(true);
      }
    } else {
      setWicketAlerts(false);
    }
  };

  // Initial data hydration
  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      setLoading(true);
      setError('');
      try {
        const [matchData, ballsData, lbData, chatData] = await Promise.all([
          apiRequest(`/api/matches/${MATCH_ID}`),
          apiRequest(`/api/matches/${MATCH_ID}/balls?since=0`),
          apiRequest(`/api/matches/${MATCH_ID}/leaderboard`),
          apiRequest(`/api/matches/${MATCH_ID}/chat`)
        ]);
        if (cancelled) return;

        setScoreboard(matchData.scoreboard);
        localStorage.setItem(`kb_sb_${MATCH_ID}`, JSON.stringify(matchData.scoreboard));
        setSummaries(matchData.summaries || []);

        const sortedDesc = [...(ballsData.balls || [])].sort((a, b) => b.seq - a.seq);
        setBalls(sortedDesc);
        if (sortedDesc.length > 0) {
          lastSeqRef.current = sortedDesc[0].seq;
        }

        setLeaderboard(lbData.leaderboard || []);
        setChatMessages(chatData.messages || []);
      } catch (err) {
        if (!cancelled) {
          setError(
            navigator.onLine
              ? err.message
              : 'You are offline. Showing cached scorecard.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load user predictions when authenticated
  useEffect(() => {
    if (!token) return;
    apiRequest(`/api/matches/${MATCH_ID}/predictions/me`, { token })
      .then((d) => setMyPredictions(d.predictions || []))
      .catch(() => {});
  }, [token]);

  // WebSocket connection with automatic reconnect + seq replay
  useEffect(() => {
    let ws = null;
    let reconnectTimer = null;
    let unmounted = false;
    let attempt = 0;

    function connect() {
      if (unmounted) return;
      setWsStatus('connecting');
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const since = lastSeqRef.current || 0;
      const wsUrl = `${proto}://${window.location.host}/ws?matchId=${MATCH_ID}&since=${since}`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('live');
        setError('');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball') {
            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
            }
            setBalls((prev) => {
              if (prev.some((b) => b.seq === msg.seq)) return prev;
              return [msg, ...prev].slice(0, 180);
            });
            if (msg.isWicket && wicketAlertsRef.current && Notification.permission === 'granted') {
              new Notification('WICKET! Krikbuzz Live', {
                body: `${msg.batter} out (${msg.wicketType || 'wicket'}) by ${msg.bowler}!`
              });
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === 'scorecard' || msg.type === 'snapshot') {
            if (msg.scoreboard) {
              setScoreboard(msg.scoreboard);
              localStorage.setItem(`kb_sb_${MATCH_ID}`, JSON.stringify(msg.scoreboard));
            }
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard || []);
            if (token) {
              apiRequest(`/api/matches/${MATCH_ID}/predictions/me`, { token })
                .then((d) => setMyPredictions(d.predictions || []))
                .catch(() => {});
            }
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message].slice(-60);
            });
          } else if (msg.type === 'innings_summary') {
            setSummaries((prev) => {
              const filtered = prev.filter((s) => s.innings !== msg.summary.innings);
              return [...filtered, msg.summary].sort((a, b) => a.innings - b.innings);
            });
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus('reconnecting');
        const delay = Math.min(5000, 800 * Math.pow(1.5, attempt++));
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();
    return () => {
      unmounted = true;
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [token]);

  async function handleAdminSimulate() {
    if (!token) return;
    try {
      await apiRequest(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', token });
    } catch (err) {
      setError(err.message);
    }
  }

  const tabs = [
    { id: 'live', label: 'Live', icon: Radio },
    { id: 'predict', label: 'Predict', icon: Target },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'ask', label: 'Ask AI', icon: Sparkles }
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500 flex items-center justify-center text-slate-950 font-black text-sm shadow-lg shadow-emerald-500/20">
              KB
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-white leading-none">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                {wsStatus === 'live' ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Wifi className="w-3 h-3" /> Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <WifiOff className="w-3 h-3" /> Reconnecting...
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleWicketAlerts}
              aria-label={wicketAlerts ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title="Wicket Push Alerts"
              className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                wicketAlerts
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {wicketAlerts ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            </button>

            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={handleAdminSimulate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Bowl
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-xs text-slate-300 font-medium">
                  {user.name}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-4 space-y-4">
        {error && (
          <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <ScoreboardCard scoreboard={scoreboard} balls={balls} summaries={summaries} />

        {/* Mobile Tab Switcher */}
        <div
          role="tablist"
          aria-label="Match centre sections"
          className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-slate-900 border border-slate-800 lg:hidden"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Mobile Single-Tab View */}
        <div className="lg:hidden">
          {activeTab === 'live' && <BallFeed balls={balls} loading={loading} />}
          {activeTab === 'predict' && (
            <PredictionsPanel
              matchId={MATCH_ID}
              scoreboard={scoreboard}
              token={token}
              user={user}
              myPredictions={myPredictions}
              leaderboard={leaderboard}
              onPredicted={(p) => setMyPredictions((prev) => [p, ...prev])}
              onRequireAuth={() => setAuthOpen(true)}
            />
          )}
          {activeTab === 'chat' && (
            <ChatPanel
              matchId={MATCH_ID}
              messages={chatMessages}
              token={token}
              user={user}
              onRequireAuth={() => setAuthOpen(true)}
            />
          )}
          {activeTab === 'ask' && <AskPanel matchId={MATCH_ID} />}
        </div>

        {/* Desktop 2-Column View */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:gap-4 items-start">
          <div className="lg:col-span-7 space-y-3">
            <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
              Live Ball-by-Ball
            </h2>
            <BallFeed balls={balls} loading={loading} />
          </div>

          <div className="lg:col-span-5 space-y-4 sticky top-18">
            <div
              role="tablist"
              aria-label="Interactive panels"
              className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-900 border border-slate-800"
            >
              {tabs.slice(1).map((t) => {
                const Icon = t.icon;
                const active = (activeTab === 'live' ? 'predict' : activeTab) === t.id;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {(activeTab === 'live' || activeTab === 'predict') && (
              <PredictionsPanel
                matchId={MATCH_ID}
                scoreboard={scoreboard}
                token={token}
                user={user}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onPredicted={(p) => setMyPredictions((prev) => [p, ...prev])}
                onRequireAuth={() => setAuthOpen(true)}
              />
            )}
            {activeTab === 'chat' && (
              <ChatPanel
                matchId={MATCH_ID}
                messages={chatMessages}
                token={token}
                user={user}
                onRequireAuth={() => setAuthOpen(true)}
              />
            )}
            {activeTab === 'ask' && <AskPanel matchId={MATCH_ID} />}
          </div>
        </div>
      </main>

      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
