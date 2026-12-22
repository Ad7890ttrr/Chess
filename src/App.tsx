import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Flag,
  Handshake,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  TIME_CONTROLS,
  type ClientEvent,
  type ColorChoice,
  type LanguageCode,
  type LobbySummary,
  type PromotionPiece,
  type RoomState,
  type ServerEvent,
  type Side,
  type TimeControlId,
} from './shared/types.ts';
import { detectInitialLanguage, LANGUAGES, TRANSLATIONS } from './i18n/translations.ts';
import { retroAudio } from './lib/audio.ts';
import { getSpriteDataUrl, type PieceType } from './lib/pixelSprites.ts';
import { PixelChessBoard, type BoardTheme } from './components/PixelChessBoard.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { NetworkView } from './components/NetworkView.tsx';

type NavView = 'lobby' | 'create' | 'network';
type LobbyFilter = 'all' | 'waiting' | 'playing';
type ConnStatus = 'connecting' | 'connected' | 'disconnected';

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

function formatClock(ms: number | null): string {
  if (ms === null) return '∞';
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function buildWsUrl(customServer: string | null): string {
  if (customServer) {
    const trimmed = customServer.trim().replace(/\/+$/, '');
    if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
      return trimmed.endsWith('/ws') ? trimmed : `${trimmed}/ws`;
    }
    if (trimmed.startsWith('http://')) {
      return `${trimmed.replace(/^http:\/\//, 'ws://')}/ws`;
    }
    if (trimmed.startsWith('https://')) {
      return `${trimmed.replace(/^https:\/\//, 'wss://')}/ws`;
    }
    return `ws://${trimmed}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function getInitialName(): string {
  try {
    const saved = localStorage.getItem('pico_chess_name');
    if (saved && saved.trim()) return saved.trim().slice(0, 20);
  } catch {
    // ignore
  }
  return `Player${Math.floor(100 + Math.random() * 899)}`;
}

function getSessionId(): string | undefined {
  try {
    return sessionStorage.getItem('pico_chess_session') || undefined;
  } catch {
    return undefined;
  }
}

export default function App() {
  const [lang, setLang] = useState<LanguageCode>(detectInitialLanguage);
  const t = TRANSLATIONS[lang];

  const [view, setView] = useState<NavView>('lobby');
  const [playerName, setPlayerName] = useState<string>(getInitialName);
  const [nameDraft, setNameDraft] = useState<string>(playerName);
  const [sessionId, setSessionId] = useState<string>('');
  const [connStatus, setConnStatus] = useState<ConnStatus>('connecting');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [customServerUrl, setCustomServerUrl] = useState<string | null>(null);

  const [lobbies, setLobbies] = useState<LobbySummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [lobbyFilter, setLobbyFilter] = useState<LobbyFilter>('all');
  const [codeInput, setCodeInput] = useState('');
  const [room, setRoom] = useState<RoomState | null>(null);

  // Create lobby form state
  const [createName, setCreateName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createColor, setCreateColor] = useState<ColorChoice>('random');
  const [createTc, setCreateTc] = useState<TimeControlId>('blitz_3_2');

  // Password prompt modal
  const [pwPrompt, setPwPrompt] = useState<{ lobbyId?: string; code?: string; name?: string } | null>(null);
  const [pwDraft, setPwDraft] = useState('');

  // Error toast banner
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const errorTimerRef = useRef<number | null>(null);

  // Board & game preferences persisted locally
  const [boardTheme, setBoardTheme] = useState<BoardTheme>(() => {
    try {
      return localStorage.getItem('pico_chess_theme') === 'forest' ? 'forest' : 'classic';
    } catch {
      return 'classic';
    }
  });
  const [perfMode, setPerfMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pico_chess_perf') === '1';
    } catch {
      return false;
    }
  });
  const [showFps, setShowFps] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pico_chess_fps') === '1';
    } catch {
      return false;
    }
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pico_chess_sound') !== '0';
    } catch {
      return true;
    }
  });
  const [manualFlip, setManualFlip] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [clockTick, setClockTick] = useState(Date.now());

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const prevRoomRef = useRef<RoomState | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const playerNameRef = useRef(playerName);
  playerNameRef.current = playerName;

  useEffect(() => {
    retroAudio.enabled = soundEnabled;
    try {
      localStorage.setItem('pico_chess_sound', soundEnabled ? '1' : '0');
    } catch {
      // ignore
    }
  }, [soundEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem('pico_chess_lang', lang);
      document.documentElement.lang = lang;
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem('pico_chess_theme', boardTheme);
    } catch {
      // ignore
    }
  }, [boardTheme]);

  useEffect(() => {
    try {
      localStorage.setItem('pico_chess_perf', perfMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [perfMode]);

  useEffect(() => {
    try {
      localStorage.setItem('pico_chess_fps', showFps ? '1' : '0');
    } catch {
      // ignore
    }
  }, [showFps]);

  const showError = useCallback((text: string) => {
    setErrorMsg(text);
    retroAudio.error();
    if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = window.setTimeout(() => setErrorMsg(null), 3500);
  }, []);

  const sendEvent = useCallback((event: ClientEvent) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }, []);

  // Connect & maintain WebSocket connection
  useEffect(() => {
    let active = true;

    const connect = () => {
      if (!active) return;
      setConnStatus('connecting');
      const wsUrl = buildWsUrl(customServerUrl);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setConnStatus('connected');
        ws.send(
          JSON.stringify({
            type: 'auth:hello',
            sessionId: getSessionId(),
            name: playerNameRef.current,
          } satisfies ClientEvent),
        );
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies ClientEvent));
      };

      ws.onmessage = (e) => {
        if (!active) return;
        let evt: ServerEvent;
        try {
          evt = JSON.parse(e.data as string) as ServerEvent;
        } catch {
          return;
        }
        const dict = tRef.current;

        switch (evt.type) {
          case 'auth:welcome': {
            setSessionId(evt.sessionId);
            try {
              sessionStorage.setItem('pico_chess_session', evt.sessionId);
            } catch {
              // ignore
            }
            if (evt.activeRoom) {
              setRoom(evt.activeRoom);
              prevRoomRef.current = evt.activeRoom;
            }
            break;
          }
          case 'lobby:list': {
            setLobbies(evt.lobbies);
            break;
          }
          case 'room:state': {
            const prev = prevRoomRef.current;
            const next = evt.room;
            if (prev && prev.id === next.id) {
              if (prev.status !== 'playing' && next.status === 'playing') {
                retroAudio.start();
              } else if (next.moves.length > prev.moves.length) {
                const lastSan = next.moves[next.moves.length - 1] || '';
                if (next.inCheck || lastSan.includes('+')) {
                  retroAudio.check();
                } else if (lastSan.includes('x')) {
                  retroAudio.capture();
                } else {
                  retroAudio.move();
                }
              }
              if (prev.status === 'playing' && next.status === 'finished') {
                const myId = getSessionId() || '';
                const myS: Side | null =
                  next.white?.id === myId ? 'w' : next.black?.id === myId ? 'b' : null;
                if (next.winner === myS) {
                  retroAudio.victory();
                } else if (next.winner !== 'draw') {
                  retroAudio.defeat();
                }
              }
            } else {
              retroAudio.start();
            }
            prevRoomRef.current = next;
            setRoom(next);
            setConfirmResign(false);
            setPwPrompt(null);
            setPwDraft('');
            break;
          }
          case 'room:left': {
            prevRoomRef.current = null;
            setRoom(null);
            setManualFlip(false);
            setConfirmResign(false);
            break;
          }
          case 'chat:message': {
            setRoom((current) => {
              if (!current) return current;
              if (current.chat.some((m) => m.id === evt.message.id)) return current;
              if (evt.message.senderRole !== 'system' && evt.message.senderId !== getSessionId()) {
                retroAudio.chat();
              }
              return { ...current, chat: [...current.chat, evt.message].slice(-80) };
            });
            break;
          }
          case 'pong': {
            setPingMs(Math.max(1, Date.now() - evt.ts));
            break;
          }
          case 'error': {
            const map: Record<typeof evt.code, string> = {
              lobby_not_found: dict.errNotFound,
              lobby_full: dict.errFull,
              wrong_password: dict.errWrongPassword,
              password_required: dict.errPasswordRequired,
              not_your_turn: dict.errNotYourTurn,
              illegal_move: dict.errIllegalMove,
              game_not_active: dict.errGameNotActive,
              rate_limited: dict.errRateLimited,
              invalid_request: dict.errGeneric,
            };
            if (evt.code === 'password_required' && !pwPrompt) {
              setPwDraft('');
            }
            showError(map[evt.code] || dict.errGeneric);
            break;
          }
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnStatus('disconnected');
        setPingMs(null);
        reconnectTimerRef.current = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const pingInterval = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies ClientEvent));
      }
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(pingInterval);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [customServerUrl, showError]);

  // Smooth local clock countdown only during active timed games
  useEffect(() => {
    if (!room || room.status !== 'playing') return;
    if (TIME_CONTROLS[room.timeControl].initialMs === null) return;
    if (room.moves.length === 0) return;
    const id = window.setInterval(() => setClockTick(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [room]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim().slice(0, 20);
    if (!cleaned) return;
    setPlayerName(cleaned);
    setNameDraft(cleaned);
    try {
      localStorage.setItem('pico_chess_name', cleaned);
    } catch {
      // ignore
    }
    sendEvent({ type: 'auth:rename', name: cleaned });
  };

  const handleCreateLobby = (e: React.FormEvent) => {
    e.preventDefault();
    sendEvent({
      type: 'lobby:create',
      name: createName.trim() || `${playerName} #${Math.floor(10 + Math.random() * 89)}`,
      password: createPassword.trim() || undefined,
      timeControl: createTc,
      hostColor: createColor,
    });
    setCreateName('');
    setCreatePassword('');
  };

  const handleJoinLobby = (lobby: LobbySummary) => {
    if (lobby.hasPassword && lobby.whiteName !== playerName && lobby.blackName !== playerName) {
      setPwPrompt({ lobbyId: lobby.id, name: lobby.name });
      setPwDraft('');
      return;
    }
    sendEvent({ type: 'lobby:join', lobbyId: lobby.id });
  };

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (!cleaned) return;
    const known = lobbies.find((l) => l.code === cleaned);
    if (known?.hasPassword) {
      setPwPrompt({ code: cleaned, name: known.name });
      setPwDraft('');
      return;
    }
    sendEvent({ type: 'lobby:join', code: cleaned });
    setCodeInput('');
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwPrompt) return;
    sendEvent({
      type: 'lobby:join',
      lobbyId: pwPrompt.lobbyId,
      code: pwPrompt.code,
      password: pwDraft,
    });
    setPwPrompt(null);
    setPwDraft('');
  };

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // ignore
    }
  };

  const filteredLobbies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lobbies.filter((lobby) => {
      if (lobbyFilter === 'waiting' && lobby.status !== 'waiting') return false;
      if (lobbyFilter === 'playing' && lobby.status !== 'playing') return false;
      if (!q) return true;
      return (
        lobby.name.toLowerCase().includes(q) ||
        lobby.code.toLowerCase().includes(q) ||
        lobby.hostName.toLowerCase().includes(q)
      );
    });
  }, [lobbies, searchQuery, lobbyFilter]);

  const mySide: Side | null = useMemo(() => {
    if (!room || !sessionId) return null;
    if (room.white?.id === sessionId) return 'w';
    if (room.black?.id === sessionId) return 'b';
    return null;
  }, [room, sessionId]);

  const baseOrientation: Side = mySide === 'b' ? 'b' : 'w';
  const orientation: Side = manualFlip ? (baseOrientation === 'w' ? 'b' : 'w') : baseOrientation;

  const liveClocks = useMemo(() => {
    if (!room) return { w: null, b: null };
    let w = room.clocks.w;
    let b = room.clocks.b;
    if (room.status === 'playing' && room.moves.length > 0) {
      const elapsed = Math.max(0, clockTick - room.clocks.lastTickAt);
      if (room.turn === 'w' && w !== null) w = Math.max(0, w - elapsed);
      if (room.turn === 'b' && b !== null) b = Math.max(0, b - elapsed);
    }
    return { w, b };
  }, [room, clockTick]);

  const materialBalance = useMemo(() => {
    if (!room) return 0;
    const sum = (list: string[]) => list.reduce((acc, p) => acc + (PIECE_VALUES[p] || 0), 0);
    return sum(room.captured.w) - sum(room.captured.b);
  }, [room]);

  const pairedMoves = useMemo(() => {
    if (!room) return [];
    const pairs: { num: number; w: string; b?: string }[] = [];
    for (let i = 0; i < room.moves.length; i += 2) {
      pairs.push({
        num: i / 2 + 1,
        w: room.moves[i],
        b: room.moves[i + 1],
      });
    }
    return pairs;
  }, [room]);

  const tcLabel = (tc: TimeControlId): string => {
    switch (tc) {
      case 'unlimited':
        return t.tcUnlimited;
      case 'bullet_1_0':
        return t.tcBullet;
      case 'blitz_3_2':
        return t.tcBlitz;
      case 'rapid_10_0':
        return t.tcRapid;
    }
  };

  const gameOverReasonLabel = (reason: RoomState['gameOverReason']): string => {
    switch (reason) {
      case 'checkmate':
        return t.reasonCheckmate;
      case 'stalemate':
        return t.reasonStalemate;
      case 'draw_agreement':
        return t.reasonDrawAgreement;
      case 'threefold':
        return t.reasonThreefold;
      case 'fifty_move':
        return t.reasonFiftyMove;
      case 'insufficient_material':
        return t.reasonInsufficient;
      case 'resigned':
        return t.reasonResigned;
      case 'timeout':
        return t.reasonTimeout;
      case 'opponent_left':
        return t.reasonOpponentLeft;
      default:
        return '';
    }
  };

  const connLabel =
    connStatus === 'connected'
      ? t.connected
      : connStatus === 'connecting'
        ? t.connecting
        : t.disconnected;

  const connColor =
    connStatus === 'connected'
      ? 'text-p8-green'
      : connStatus === 'connecting'
        ? 'text-p8-yellow'
        : 'text-p8-red';

  const topSide: Side = orientation === 'w' ? 'b' : 'w';
  const bottomSide: Side = orientation;

  const renderPlayerStrip = (side: Side) => {
    if (!room) return null;
    const player = side === 'w' ? room.white : room.black;
    const clock = side === 'w' ? liveClocks.w : liveClocks.b;
    const capturedPieces = side === 'w' ? room.captured.w : room.captured.b;
    const capturedColor: Side = side === 'w' ? 'b' : 'w';
    const adv = side === 'w' ? materialBalance : -materialBalance;
    const isTurn = room.status === 'playing' && room.turn === side;
    const isLowTime = clock !== null && clock < 15_000 && isTurn;

    return (
      <div
        className={`flex items-center justify-between gap-3 border-2 px-3 py-2 ${
          isTurn
            ? 'border-p8-yellow bg-surface-raised'
            : 'border-surface-border bg-p8-navy'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <img
              src={getSpriteDataUrl(side, 'k')}
              alt={side === 'w' ? t.white : t.black}
              className="pixelated h-5 w-5 shrink-0"
            />
            <span className="truncate font-display text-sm font-bold text-p8-white">
              {player ? player.name : '—'}
            </span>
            {player && !player.connected && (
              <span className="text-[11px] font-bold text-p8-red">· {t.opponentOffline}</span>
            )}
            {isTurn && room.inCheck && (
              <span className="text-[11px] font-bold text-p8-red">· {t.inCheck}</span>
            )}
          </div>
          <div className="mt-1 flex min-h-[18px] items-center gap-0.5">
            {capturedPieces.map((p, idx) => (
              <img
                key={`${p}-${idx}`}
                src={getSpriteDataUrl(capturedColor, p as PieceType)}
                alt={p}
                className="pixelated h-4 w-4"
              />
            ))}
            {adv > 0 && (
              <span className="ml-1 text-[11px] font-bold text-p8-green tabular-nums">+{adv}</span>
            )}
          </div>
        </div>

        <div
          className={`shrink-0 border-2 px-3 py-1 font-bold text-base tabular-nums ${
            isLowTime
              ? 'border-p8-red bg-p8-red text-p8-white'
              : isTurn
                ? 'border-p8-black bg-p8-yellow text-p8-black'
                : 'border-surface-border bg-surface-canvas text-p8-silver'
          }`}
        >
          {formatClock(clock)}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-p8-white">
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="border-b-2 border-surface-border bg-p8-navy">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: single text wordmark */}
          <button
            type="button"
            onClick={() => {
              if (!room) setView('lobby');
            }}
            className="cursor-pointer font-display text-xl font-bold tracking-tight text-p8-yellow whitespace-nowrap shrink-0"
          >
            PICO CHESS
          </button>

          {/* Zone 2: concise single-line nav links */}
          <nav className="flex items-center gap-5 text-xs font-bold sm:gap-7 sm:text-sm">
            <button
              type="button"
              onClick={() => {
                if (room) sendEvent({ type: 'lobby:leave' });
                setView('lobby');
              }}
              className={`cursor-pointer border-b-2 pb-0.5 whitespace-nowrap shrink-0 ${
                !room && view === 'lobby'
                  ? 'border-p8-yellow text-p8-yellow'
                  : 'border-transparent text-p8-silver hover:text-p8-white'
              }`}
            >
              {t.navLobby}
            </button>
            <button
              type="button"
              onClick={() => {
                if (room) sendEvent({ type: 'lobby:leave' });
                setView('create');
              }}
              className={`cursor-pointer border-b-2 pb-0.5 whitespace-nowrap shrink-0 ${
                !room && view === 'create'
                  ? 'border-p8-yellow text-p8-yellow'
                  : 'border-transparent text-p8-silver hover:text-p8-white'
              }`}
            >
              {t.navCreate}
            </button>
            <button
              type="button"
              onClick={() => {
                if (room) sendEvent({ type: 'lobby:leave' });
                setView('network');
              }}
              className={`cursor-pointer border-b-2 pb-0.5 whitespace-nowrap shrink-0 ${
                !room && view === 'network'
                  ? 'border-p8-yellow text-p8-yellow'
                  : 'border-transparent text-p8-silver hover:text-p8-white'
              }`}
            >
              {t.navNetwork}
            </button>
          </nav>

          {/* Zone 3: 1 compact language selector (12 languages) */}
          <div className="shrink-0">
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => setLang(e.target.value as LanguageCode)}
              className="cursor-pointer border-2 border-p8-silver bg-surface-canvas px-2 py-1 text-xs font-bold text-p8-white hover:border-p8-yellow"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.short} · {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* Error Toast */}
      {errorMsg && (
        <div className="mx-auto mt-3 w-full max-w-[1280px] px-4 sm:px-6">
          <div className="border-2 border-p8-black bg-p8-red px-4 py-2 text-xs font-bold text-p8-white">
            {errorMsg}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6">
        {/* ACTIVE ROOM VIEW (Waiting / Playing / Finished) */}
        {room ? (
          room.status === 'waiting' ? (
            <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="flex flex-col justify-between border-2 border-surface-border bg-p8-navy p-6 lg:col-span-7">
                <div>
                  <div className="text-xs text-p8-silver">
                    <span>{tcLabel(room.timeControl)}</span>
                    {room.hasPassword && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-p8-orange">{t.locked}</span>
                      </>
                    )}
                  </div>
                  <h1 className="mt-1 font-display text-3xl font-bold text-p8-yellow">
                    {room.name}
                  </h1>
                  <p className="mt-3 text-sm text-p8-silver">{t.waitingOpponent}</p>

                  <div className="mt-6 border-2 border-p8-yellow bg-surface-canvas p-4">
                    <div className="text-xs text-p8-silver">{t.shareCodeHint}</div>
                    <div className="mt-2 flex items-center justify-between gap-4">
                      <span className="font-display text-3xl font-bold tracking-widest text-p8-yellow tabular-nums">
                        {room.code}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="flex cursor-pointer items-center gap-1.5 border-2 border-p8-black bg-p8-yellow px-4 py-2 text-xs font-bold text-p8-black hover:bg-p8-green whitespace-nowrap shrink-0"
                      >
                        {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedCode ? t.copied : t.copy}
                      </button>
                    </div>
                  </div>

                  <div className="mt-6 space-y-2 border-t-2 border-surface-border pt-4 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-p8-peach">
                        <img src={getSpriteDataUrl('w', 'k')} alt="" className="pixelated h-5 w-5" />
                        {t.white}
                      </span>
                      <span className="font-bold text-p8-white">
                        {room.white?.name || '...'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-p8-blue">
                        <img src={getSpriteDataUrl('b', 'k')} alt="" className="pixelated h-5 w-5" />
                        {t.black}
                      </span>
                      <span className="font-bold text-p8-white">
                        {room.black?.name || '...'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-6 flex items-center justify-between gap-4 border-t-2 border-surface-border pt-4">
                  <span className={`text-xs font-bold ${connColor}`}>
                    {connLabel}
                    {pingMs !== null ? ` · ${pingMs}ms` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => sendEvent({ type: 'lobby:leave' })}
                    className="flex cursor-pointer items-center gap-1.5 border-2 border-p8-red bg-surface-canvas px-4 py-2 text-xs font-bold text-p8-red hover:bg-p8-red hover:text-p8-white whitespace-nowrap shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {t.leaveLobby}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5">
                <ChatPanel
                  messages={room.chat}
                  mySessionId={sessionId}
                  t={t}
                  onSend={(text) => sendEvent({ type: 'chat:send', text })}
                />
              </div>
            </div>
          ) : (
            /* PLAYING OR FINISHED GAME VIEW */
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Board column */}
              <div className="space-y-2 lg:col-span-7">
                {renderPlayerStrip(topSide)}

                <PixelChessBoard
                  fen={room.fen}
                  orientation={orientation}
                  playerSide={mySide}
                  turn={room.turn}
                  canMove={room.status === 'playing' && mySide !== null && room.turn === mySide}
                  lastMove={room.lastMove}
                  inCheck={room.inCheck}
                  boardTheme={boardTheme}
                  perfMode={perfMode}
                  showFps={showFps}
                  fpsLabel={t.fpsLabel}
                  promotionTitle={t.promotionTitle}
                  onMove={(from: string, to: string, promotion?: PromotionPiece) =>
                    sendEvent({ type: 'game:move', from, to, promotion })
                  }
                />

                {renderPlayerStrip(bottomSide)}

                {/* Compact Board Controls Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setManualFlip((v) => !v)}
                      className="flex cursor-pointer items-center gap-1 border-2 border-surface-border bg-p8-navy px-2.5 py-1.5 font-bold text-p8-white hover:border-p8-yellow whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t.flipBoard}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBoardTheme((th) => (th === 'classic' ? 'forest' : 'classic'))
                      }
                      className="cursor-pointer border-2 border-surface-border bg-p8-navy px-2.5 py-1.5 font-bold text-p8-white hover:border-p8-yellow whitespace-nowrap shrink-0"
                    >
                      {boardTheme === 'classic' ? t.themeClassic : t.themeForest}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPerfMode((v) => !v)}
                      className={`flex cursor-pointer items-center gap-1 border-2 px-2.5 py-1.5 font-bold whitespace-nowrap shrink-0 ${
                        perfMode
                          ? 'border-p8-green bg-p8-green-dark text-p8-white'
                          : 'border-surface-border bg-p8-navy text-p8-silver hover:border-p8-yellow'
                      }`}
                    >
                      <Zap className="h-3.5 w-3.5" />
                      {t.perfMode}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowFps((v) => !v)}
                      className={`cursor-pointer border-2 px-2.5 py-1.5 font-bold whitespace-nowrap shrink-0 ${
                        showFps
                          ? 'border-p8-yellow bg-p8-yellow text-p8-black'
                          : 'border-surface-border bg-p8-navy text-p8-silver hover:border-p8-yellow'
                      }`}
                    >
                      {t.fpsLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSoundEnabled((v) => !v)}
                      className="flex cursor-pointer items-center gap-1 border-2 border-surface-border bg-p8-navy px-2.5 py-1.5 font-bold text-p8-white hover:border-p8-yellow whitespace-nowrap shrink-0"
                    >
                      {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                      <span className="hidden sm:inline">{soundEnabled ? t.soundOn : t.soundOff}</span>
                    </button>
                  </div>

                  <span className={`text-[11px] font-bold ${connColor} tabular-nums`}>
                    {connLabel}
                    {pingMs !== null ? ` · ${pingMs}ms` : ''}
                  </span>
                </div>
              </div>

              {/* Right sidebar: Status / Rematch / Moves / Chat */}
              <div className="flex flex-col gap-4 lg:col-span-5">
                {/* Room header metadata */}
                <div className="border-2 border-surface-border bg-p8-navy p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-display text-lg font-bold text-p8-yellow">
                        {room.name}
                      </div>
                      <div className="mt-0.5 text-xs text-p8-silver tabular-nums">
                        <span>{room.code}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{tcLabel(room.timeControl)}</span>
                        {room.status === 'playing' && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className={room.turn === mySide ? 'text-p8-green font-bold' : 'text-p8-white'}>
                              {room.turn === mySide ? t.yourTurn : t.opponentTurn}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => sendEvent({ type: 'lobby:leave' })}
                      className="flex cursor-pointer items-center gap-1 border-2 border-surface-border bg-surface-canvas px-3 py-1.5 text-xs font-bold text-p8-silver hover:border-p8-red hover:text-p8-red whitespace-nowrap shrink-0"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {t.leaveLobby}
                    </button>
                  </div>

                  {/* Draw offer banner */}
                  {room.status === 'playing' && room.drawOfferBy && room.drawOfferBy !== mySide && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-2 border-p8-yellow bg-surface-raised p-3">
                      <span className="text-xs font-bold text-p8-yellow">{t.drawOfferedTitle}</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => sendEvent({ type: 'game:draw_respond', accept: true })}
                          className="cursor-pointer border-2 border-p8-black bg-p8-green px-3 py-1 text-xs font-bold text-p8-black"
                        >
                          {t.acceptDraw}
                        </button>
                        <button
                          type="button"
                          onClick={() => sendEvent({ type: 'game:draw_respond', accept: false })}
                          className="cursor-pointer border-2 border-p8-silver bg-surface-canvas px-3 py-1 text-xs font-bold text-p8-white"
                        >
                          {t.declineDraw}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Active match actions */}
                  {room.status === 'playing' && mySide !== null && (
                    <div className="mt-3 flex gap-2 border-t-2 border-surface-border pt-3">
                      <button
                        type="button"
                        onClick={() => sendEvent({ type: 'game:draw_offer' })}
                        disabled={room.drawOfferBy === mySide}
                        className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 border-2 border-surface-border bg-surface-raised px-3 py-2 text-xs font-bold text-p8-white hover:border-p8-yellow disabled:cursor-not-allowed disabled:text-p8-silver"
                      >
                        <Handshake className="h-3.5 w-3.5" />
                        {room.drawOfferBy === mySide ? t.drawOfferedByYou : t.offerDraw}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!confirmResign) {
                            setConfirmResign(true);
                            return;
                          }
                          sendEvent({ type: 'game:resign' });
                          setConfirmResign(false);
                        }}
                        className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 border-2 px-3 py-2 text-xs font-bold ${
                          confirmResign
                            ? 'border-p8-black bg-p8-red text-p8-white'
                            : 'border-surface-border bg-surface-canvas text-p8-red hover:border-p8-red'
                        }`}
                      >
                        <Flag className="h-3.5 w-3.5" />
                        {confirmResign ? t.resignConfirm : t.resign}
                      </button>
                    </div>
                  )}

                  {/* Finished Game Summary & Bilateral Rematch */}
                  {room.status === 'finished' && (
                    <div className="mt-3 border-2 border-p8-yellow bg-surface-canvas p-4">
                      <div className="font-display text-xl font-bold text-p8-yellow">
                        {room.winner === 'draw'
                          ? t.drawResult
                          : mySide !== null
                            ? room.winner === mySide
                              ? t.youWon
                              : t.youLost
                            : room.winner === 'w'
                              ? t.whiteWins
                              : t.blackWins}
                      </div>
                      <div className="mt-0.5 text-xs text-p8-silver">
                        {t.gameOverTitle} · {gameOverReasonLabel(room.gameOverReason)}
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {mySide !== null && room.white && room.black && (() => {
                          const myVote = room.rematchVotes[mySide];
                          const oppSide: Side = mySide === 'w' ? 'b' : 'w';
                          const oppVote = room.rematchVotes[oppSide];
                          if (myVote) {
                            return (
                              <button
                                type="button"
                                onClick={() => sendEvent({ type: 'game:rematch_cancel' })}
                                className="flex-1 cursor-pointer border-2 border-p8-yellow bg-surface-raised px-4 py-2 text-xs font-bold text-p8-yellow"
                              >
                                {t.rematchWaiting} ({t.rematchCancel})
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() => sendEvent({ type: 'game:rematch_request' })}
                              className="flex-1 cursor-pointer border-2 border-p8-black bg-p8-green px-4 py-2 text-xs font-bold text-p8-black hover:bg-p8-yellow"
                            >
                              {oppVote ? t.rematchAccept : t.rematch}
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => sendEvent({ type: 'lobby:leave' })}
                          className="cursor-pointer border-2 border-p8-silver bg-p8-navy px-4 py-2 text-xs font-bold text-p8-white hover:border-p8-yellow"
                        >
                          {t.backToLobbies}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Move History */}
                <div className="border-2 border-surface-border bg-p8-navy">
                  <div className="flex items-center justify-between border-b-2 border-surface-border px-3 py-2">
                    <span className="font-display text-sm font-bold text-p8-white">
                      {t.movesTitle}
                    </span>
                    <span className="text-[11px] text-p8-silver tabular-nums">
                      {room.moves.length} {t.movesCount}
                    </span>
                  </div>
                  <div className="max-h-[150px] overflow-y-auto p-3 text-xs tabular-nums">
                    {pairedMoves.length === 0 ? (
                      <div className="text-center text-p8-silver">{t.noMovesYet}</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                        {pairedMoves.map((pm) => (
                          <div key={pm.num} className="flex items-baseline gap-1.5">
                            <span className="w-5 text-p8-indigo">{pm.num}.</span>
                            <span className="font-bold text-p8-white">{pm.w}</span>
                            {pm.b && <span className="text-p8-peach">{pm.b}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Chat */}
                <div className="flex-1">
                  <ChatPanel
                    messages={room.chat}
                    mySessionId={sessionId}
                    t={t}
                    onSend={(text) => sendEvent({ type: 'chat:send', text })}
                  />
                </div>
              </div>
            </div>
          )
        ) : view === 'network' ? (
          <NetworkView
            t={t}
            customServerUrl={customServerUrl}
            onConnectServer={(addr) => {
              setCustomServerUrl(addr);
              setView('lobby');
            }}
            onResetServer={() => {
              setCustomServerUrl(null);
            }}
          />
        ) : view === 'create' ? (
          /* CREATE LOBBY VIEW */
          <div className="mx-auto max-w-xl border-2 border-surface-border bg-p8-navy p-6">
            <h1 className="font-display text-3xl font-bold text-p8-yellow">{t.createTitle}</h1>
            <form onSubmit={handleCreateLobby} className="mt-6 space-y-5">
              <div>
                <label className="block text-xs font-bold text-p8-silver">{t.roomName}</label>
                <input
                  type="text"
                  maxLength={32}
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder={t.roomNamePlaceholder}
                  className="mt-1.5 w-full border-2 border-surface-border bg-surface-canvas px-3 py-2 text-sm text-p8-white placeholder:text-p8-indigo"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-p8-silver">
                  {t.passwordOptional}
                </label>
                <input
                  type="password"
                  maxLength={32}
                  value={createPassword}
                  onChange={(e) => setCreatePassword(e.target.value)}
                  placeholder={t.passwordPlaceholder}
                  className="mt-1.5 w-full border-2 border-surface-border bg-surface-canvas px-3 py-2 text-sm text-p8-white placeholder:text-p8-indigo"
                />
              </div>

              <div>
                <div className="mb-1.5 text-xs font-bold text-p8-silver">{t.yourColor}</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['white', 'random', 'black'] as ColorChoice[]).map((c) => {
                    const active = createColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCreateColor(c)}
                        className={`cursor-pointer border-2 px-3 py-2 text-xs font-bold ${
                          active
                            ? 'border-p8-yellow bg-p8-yellow text-p8-black'
                            : 'border-surface-border bg-surface-canvas text-p8-white hover:border-p8-silver'
                        }`}
                      >
                        {c === 'white'
                          ? t.colorWhite
                          : c === 'black'
                            ? t.colorBlack
                            : t.colorRandom}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-bold text-p8-silver">{t.timeControl}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(['unlimited', 'bullet_1_0', 'blitz_3_2', 'rapid_10_0'] as TimeControlId[]).map(
                    (tc) => {
                      const active = createTc === tc;
                      return (
                        <button
                          key={tc}
                          type="button"
                          onClick={() => setCreateTc(tc)}
                          className={`cursor-pointer border-2 px-2 py-2 text-xs font-bold ${
                            active
                              ? 'border-p8-green bg-p8-green text-p8-black'
                              : 'border-surface-border bg-surface-canvas text-p8-white hover:border-p8-silver'
                          }`}
                        >
                          {tcLabel(tc)}
                        </button>
                      );
                    },
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t-2 border-surface-border pt-5">
                <button
                  type="button"
                  onClick={() => setView('lobby')}
                  className="cursor-pointer border-2 border-surface-border bg-surface-canvas px-4 py-2 text-xs font-bold text-p8-silver hover:text-p8-white"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="flex cursor-pointer items-center gap-1.5 border-2 border-p8-black bg-p8-yellow px-5 py-2 text-xs font-bold text-p8-black hover:bg-p8-green"
                >
                  <Plus className="h-4 w-4" />
                  {t.createLobby}
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* LOBBY BROWSER VIEW */
          <div className="space-y-6">
            {/* Hero / Identity Strip */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-7">
                <h1 className="font-display text-4xl font-bold text-p8-yellow sm:text-5xl">
                  {t.lobbyTitle}
                </h1>
                <p className="mt-2 max-w-xl text-sm text-p8-silver">{t.lobbySubtitle}</p>
                <div className="mt-3 text-xs tabular-nums">
                  <span className={`font-bold ${connColor}`}>{connLabel}</span>
                  {pingMs !== null && (
                    <>
                      <span className="text-p8-indigo" aria-hidden="true"> · </span>
                      <span className="text-p8-silver">
                        {t.pingLabel} {pingMs}ms
                      </span>
                    </>
                  )}
                  {customServerUrl && (
                    <>
                      <span className="text-p8-indigo" aria-hidden="true"> · </span>
                      <span className="text-p8-blue">{customServerUrl}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end lg:col-span-5 lg:justify-end">
                <form onSubmit={handleSaveName} className="flex flex-1 gap-1.5 sm:max-w-[260px]">
                  <div className="min-w-0 flex-1">
                    <label className="mb-1 block text-[11px] font-bold text-p8-silver">
                      {t.playerName}
                    </label>
                    <input
                      type="text"
                      maxLength={20}
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      className="w-full border-2 border-surface-border bg-surface-canvas px-3 py-2 text-xs font-bold text-p8-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="cursor-pointer self-end border-2 border-p8-silver bg-p8-navy px-3 py-2 text-xs font-bold text-p8-white hover:border-p8-yellow hover:text-p8-yellow whitespace-nowrap shrink-0"
                  >
                    {t.saveName}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setView('create')}
                  className="flex cursor-pointer items-center justify-center gap-1.5 border-2 border-p8-black bg-p8-yellow px-5 py-2.5 text-xs font-bold text-p8-black hover:bg-p8-green whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  {t.createLobby}
                </button>
              </div>
            </div>

            {/* Search / Filter / Join by Code toolbar */}
            <div className="flex flex-col gap-3 border-2 border-surface-border bg-p8-navy p-4 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <div className="relative min-w-[180px] flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-p8-indigo" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t.searchPlaceholder}
                    className="w-full border-2 border-surface-border bg-surface-canvas py-1.5 pr-3 pl-8 text-xs text-p8-white placeholder:text-p8-indigo"
                  />
                </div>

                <div className="flex border-2 border-surface-border bg-surface-canvas">
                  {(['all', 'waiting', 'playing'] as LobbyFilter[]).map((f) => {
                    const active = lobbyFilter === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setLobbyFilter(f)}
                        className={`cursor-pointer px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-p8-yellow text-p8-black'
                            : 'text-p8-silver hover:text-p8-white'
                        }`}
                      >
                        {f === 'all'
                          ? t.filterAll
                          : f === 'waiting'
                            ? t.filterWaiting
                            : t.filterPlaying}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => sendEvent({ type: 'lobby:list' })}
                  aria-label={t.refresh}
                  className="flex cursor-pointer items-center gap-1 border-2 border-surface-border bg-surface-canvas px-2.5 py-1.5 text-xs font-bold text-p8-silver hover:border-p8-yellow hover:text-p8-yellow whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder={t.codePlaceholder}
                  className="w-24 border-2 border-surface-border bg-surface-canvas px-2.5 py-1.5 text-center text-xs font-bold tracking-widest text-p8-yellow placeholder:text-p8-indigo tabular-nums"
                />
                <button
                  type="submit"
                  className="cursor-pointer border-2 border-p8-black bg-p8-blue px-3.5 py-1.5 text-xs font-bold text-p8-black hover:bg-p8-yellow whitespace-nowrap shrink-0"
                >
                  {t.join}
                </button>
              </form>
            </div>

            {/* Live Lobby List */}
            {filteredLobbies.length === 0 ? (
              <div className="flex flex-col items-center justify-center border-2 border-surface-border bg-p8-navy px-6 py-14 text-center">
                <img
                  src={getSpriteDataUrl('w', 'n')}
                  alt=""
                  className="pixelated mb-4 h-16 w-16"
                />
                <h2 className="font-display text-xl font-bold text-p8-white">{t.noLobbies}</h2>
                <p className="mt-1 max-w-md text-xs text-p8-silver">{t.noLobbiesHint}</p>
                <button
                  type="button"
                  onClick={() => setView('create')}
                  className="mt-5 flex cursor-pointer items-center gap-1.5 border-2 border-p8-black bg-p8-yellow px-5 py-2 text-xs font-bold text-p8-black hover:bg-p8-green"
                >
                  <Plus className="h-4 w-4" />
                  {t.createLobby}
                </button>
              </div>
            ) : (
              <div className="divide-y-2 divide-surface-border border-2 border-surface-border bg-p8-navy">
                {filteredLobbies.map((lobby) => {
                  const isMine =
                    lobby.whiteName === playerName || lobby.blackName === playerName;
                  const canJoin = lobby.playerCount < 2 || isMine;
                  const statusColor =
                    lobby.status === 'waiting'
                      ? 'text-p8-green'
                      : lobby.status === 'playing'
                        ? 'text-p8-yellow'
                        : 'text-p8-silver';
                  const statusText =
                    lobby.status === 'waiting'
                      ? t.statusWaiting
                      : lobby.status === 'playing'
                        ? t.statusPlaying
                        : t.statusFinished;

                  return (
                    <div
                      key={lobby.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-surface-raised/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-display text-lg font-bold text-p8-white">
                            {lobby.name}
                          </span>
                          {lobby.hasPassword && (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-p8-orange" />
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-p8-silver tabular-nums">
                          <span className="font-bold text-p8-yellow">{lobby.code}</span>
                          <span aria-hidden="true">·</span>
                          <span className={`font-bold ${statusColor}`}>{statusText}</span>
                          <span aria-hidden="true">·</span>
                          <span>{tcLabel(lobby.timeControl)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {lobby.playerCount}/2 {t.players}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{lobby.hostName}</span>
                          {lobby.moveCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {lobby.moveCount} {t.movesCount}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!canJoin}
                        onClick={() => handleJoinLobby(lobby)}
                        className="cursor-pointer border-2 border-p8-black bg-p8-green px-4 py-2 text-xs font-bold text-p8-black hover:bg-p8-yellow disabled:cursor-not-allowed disabled:bg-p8-slate disabled:text-p8-silver whitespace-nowrap shrink-0"
                      >
                        {isMine && lobby.playerCount === 2
                          ? t.rejoin
                          : canJoin
                            ? t.join
                            : t.full}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Password Join Modal */}
      {pwPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-p8-black/80 p-4">
          <form
            onSubmit={handlePasswordSubmit}
            className="w-full max-w-sm border-2 border-p8-yellow bg-p8-navy p-5"
          >
            <h2 className="font-display text-xl font-bold text-p8-yellow">
              {t.enterPasswordTitle}
            </h2>
            <p className="mt-1 text-xs text-p8-silver">
              {t.enterPasswordDesc} {pwPrompt.name || pwPrompt.code}
            </p>
            <input
              type="password"
              autoFocus
              value={pwDraft}
              onChange={(e) => setPwDraft(e.target.value)}
              placeholder={t.passwordPlaceholder}
              className="mt-4 w-full border-2 border-surface-border bg-surface-canvas px-3 py-2 text-sm text-p8-white placeholder:text-p8-indigo"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPwPrompt(null)}
                className="cursor-pointer border-2 border-surface-border bg-surface-canvas px-4 py-2 text-xs font-bold text-p8-silver"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                className="cursor-pointer border-2 border-p8-black bg-p8-yellow px-4 py-2 text-xs font-bold text-p8-black hover:bg-p8-green"
              >
                {t.join}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
