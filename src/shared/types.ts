export type LanguageCode =
  | 'uk'
  | 'en'
  | 'pl'
  | 'de'
  | 'fr'
  | 'es'
  | 'it'
  | 'pt'
  | 'ja'
  | 'ko'
  | 'zh'
  | 'tr';

export type TimeControlId = 'unlimited' | 'bullet_1_0' | 'blitz_3_2' | 'rapid_10_0';

export type ColorChoice = 'white' | 'black' | 'random';

export type Side = 'w' | 'b';

export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type LobbyStatus = 'waiting' | 'playing' | 'finished';

export type GameOverReason =
  | 'checkmate'
  | 'stalemate'
  | 'draw_agreement'
  | 'threefold'
  | 'fifty_move'
  | 'insufficient_material'
  | 'resigned'
  | 'timeout'
  | 'opponent_left'
  | null;

export interface PlayerInfo {
  id: string;
  name: string;
  connected: boolean;
}

export interface LobbySummary {
  id: string;
  code: string;
  name: string;
  hasPassword: boolean;
  timeControl: TimeControlId;
  status: LobbyStatus;
  playerCount: number;
  whiteName: string | null;
  blackName: string | null;
  hostName: string;
  moveCount: number;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: Side | 'system';
  text: string;
  timestamp: number;
  systemKey?:
    | 'joined'
    | 'left'
    | 'gameStarted'
    | 'rematchRequested'
    | 'rematchStarted'
    | 'drawOffered'
    | 'drawDeclined'
    | 'gameResigned'
    | 'disconnected'
    | 'reconnected';
  systemParams?: Record<string, string | number>;
}

export interface LastMove {
  from: string;
  to: string;
  promotion?: string;
}

export interface RoomState {
  id: string;
  code: string;
  name: string;
  hasPassword: boolean;
  timeControl: TimeControlId;
  hostId: string;
  hostColor: ColorChoice;
  status: LobbyStatus;
  white: PlayerInfo | null;
  black: PlayerInfo | null;
  fen: string;
  turn: Side;
  moves: string[];
  lastMove: LastMove | null;
  inCheck: boolean;
  gameOverReason: GameOverReason;
  winner: Side | 'draw' | null;
  clocks: {
    w: number | null;
    b: number | null;
    lastTickAt: number;
  };
  drawOfferBy: Side | null;
  rematchVotes: {
    w: boolean;
    b: boolean;
  };
  chat: ChatMessage[];
  captured: {
    w: string[];
    b: string[];
  };
  createdAt: number;
}

export interface NetworkAddress {
  name: string;
  address: string;
  isRadmin: boolean;
  url: string;
  wsUrl: string;
}

export interface NetworkInfo {
  port: number;
  hostname: string;
  addresses: NetworkAddress[];
}

export interface TimeControlSpec {
  id: TimeControlId;
  initialMs: number | null;
  incrementMs: number;
  shortLabel: string;
}

export const TIME_CONTROLS: Record<TimeControlId, TimeControlSpec> = {
  unlimited: { id: 'unlimited', initialMs: null, incrementMs: 0, shortLabel: '∞' },
  bullet_1_0: { id: 'bullet_1_0', initialMs: 60_000, incrementMs: 0, shortLabel: '1+0' },
  blitz_3_2: { id: 'blitz_3_2', initialMs: 180_000, incrementMs: 2_000, shortLabel: '3+2' },
  rapid_10_0: { id: 'rapid_10_0', initialMs: 600_000, incrementMs: 0, shortLabel: '10+0' },
};

export type ClientEvent =
  | { type: 'auth:hello'; sessionId?: string; name: string }
  | { type: 'auth:rename'; name: string }
  | { type: 'lobby:list' }
  | {
      type: 'lobby:create';
      name: string;
      password?: string;
      timeControl: TimeControlId;
      hostColor: ColorChoice;
    }
  | { type: 'lobby:join'; lobbyId?: string; code?: string; password?: string }
  | { type: 'lobby:leave' }
  | { type: 'game:move'; from: string; to: string; promotion?: PromotionPiece }
  | { type: 'game:resign' }
  | { type: 'game:draw_offer' }
  | { type: 'game:draw_respond'; accept: boolean }
  | { type: 'game:rematch_request' }
  | { type: 'game:rematch_cancel' }
  | { type: 'chat:send'; text: string }
  | { type: 'ping'; ts: number };

export type ServerEvent =
  | { type: 'auth:welcome'; sessionId: string; name: string; activeRoom: RoomState | null }
  | { type: 'lobby:list'; lobbies: LobbySummary[] }
  | { type: 'room:state'; room: RoomState }
  | { type: 'room:left' }
  | { type: 'chat:message'; message: ChatMessage }
  | {
      type: 'error';
      code:
        | 'invalid_request'
        | 'lobby_not_found'
        | 'lobby_full'
        | 'wrong_password'
        | 'password_required'
        | 'not_your_turn'
        | 'illegal_move'
        | 'game_not_active'
        | 'rate_limited';
      message: string;
    }
  | { type: 'pong'; ts: number };
