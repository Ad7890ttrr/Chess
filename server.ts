import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { Chess } from 'chess.js';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  TIME_CONTROLS,
  type ChatMessage,
  type ClientEvent,
  type ColorChoice,
  type GameOverReason,
  type LastMove,
  type LobbyStatus,
  type LobbySummary,
  type NetworkAddress,
  type NetworkInfo,
  type PlayerInfo,
  type PromotionPiece,
  type RoomState,
  type ServerEvent,
  type Side,
  type TimeControlId,
} from './src/shared/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface ConnectedClient {
  ws: WebSocket;
  sessionId: string;
  name: string;
  roomId: string | null;
  lastChatAt: number;
}

interface InternalRoom {
  id: string;
  code: string;
  name: string;
  passwordSalt: string | null;
  passwordHash: string | null;
  timeControl: TimeControlId;
  hostId: string;
  hostColor: ColorChoice;
  status: LobbyStatus;
  white: PlayerInfo | null;
  black: PlayerInfo | null;
  chess: Chess;
  lastMove: LastMove | null;
  gameOverReason: GameOverReason;
  winner: Side | 'draw' | null;
  clocks: {
    w: number | null;
    b: number | null;
    lastTickAt: number;
  };
  drawOfferBy: Side | null;
  rematchVotes: { w: boolean; b: boolean };
  chat: ChatMessage[];
  createdAt: number;
  emptySince: number | null;
}

const clients = new Map<WebSocket, ConnectedClient>();
const sessionSockets = new Map<string, WebSocket>();
const rooms = new Map<string, InternalRoom>();
const roomCodes = new Map<string, string>();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INITIAL_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_ORDER = ['q', 'r', 'b', 'n', 'p'];

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function generateCode(): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
    }
    if (!roomCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
}

function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const actual = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function computeCaptured(chess: Chess): { w: string[]; b: string[] } {
  const whiteLeft: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const blackLeft: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const board = chess.board();
  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      if (sq.color === 'w') {
        whiteLeft[sq.type] = (whiteLeft[sq.type] || 0) + 1;
      } else {
        blackLeft[sq.type] = (blackLeft[sq.type] || 0) + 1;
      }
    }
  }
  const capturedByWhite: string[] = [];
  const capturedByBlack: string[] = [];
  for (const piece of PIECE_ORDER) {
    const blackMissing = Math.max(0, INITIAL_COUNTS[piece] - (blackLeft[piece] || 0));
    const whiteMissing = Math.max(0, INITIAL_COUNTS[piece] - (whiteLeft[piece] || 0));
    for (let i = 0; i < blackMissing; i += 1) capturedByWhite.push(piece);
    for (let i = 0; i < whiteMissing; i += 1) capturedByBlack.push(piece);
  }
  return { w: capturedByWhite, b: capturedByBlack };
}

function toRoomState(room: InternalRoom): RoomState {
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    hasPassword: Boolean(room.passwordHash),
    timeControl: room.timeControl,
    hostId: room.hostId,
    hostColor: room.hostColor,
    status: room.status,
    white: room.white ? { ...room.white } : null,
    black: room.black ? { ...room.black } : null,
    fen: room.chess.fen(),
    turn: room.chess.turn(),
    moves: room.chess.history(),
    lastMove: room.lastMove,
    inCheck: room.chess.inCheck(),
    gameOverReason: room.gameOverReason,
    winner: room.winner,
    clocks: {
      w: room.clocks.w,
      b: room.clocks.b,
      lastTickAt: room.clocks.lastTickAt,
    },
    drawOfferBy: room.drawOfferBy,
    rematchVotes: { ...room.rematchVotes },
    chat: room.chat.slice(-80),
    captured: computeCaptured(room.chess),
    createdAt: room.createdAt,
  };
}

function toLobbySummary(room: InternalRoom): LobbySummary {
  const playerCount = (room.white ? 1 : 0) + (room.black ? 1 : 0);
  const hostName =
    room.white?.id === room.hostId
      ? room.white.name
      : room.black?.id === room.hostId
        ? room.black.name
        : room.white?.name || room.black?.name || 'Host';
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    hasPassword: Boolean(room.passwordHash),
    timeControl: room.timeControl,
    status: room.status,
    playerCount,
    whiteName: room.white?.name ?? null,
    blackName: room.black?.name ?? null,
    hostName,
    moveCount: room.chess.history().length,
    createdAt: room.createdAt,
  };
}

function getLobbyList(): LobbySummary[] {
  return Array.from(rooms.values())
    .filter((room) => room.white !== null || room.black !== null)
    .sort((a, b) => {
      if (a.status === 'waiting' && b.status !== 'waiting') return -1;
      if (a.status !== 'waiting' && b.status === 'waiting') return 1;
      return b.createdAt - a.createdAt;
    })
    .map(toLobbySummary);
}

function send(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

function broadcastLobbyList(): void {
  const payload: ServerEvent = { type: 'lobby:list', lobbies: getLobbyList() };
  const serialized = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function broadcastRoomState(room: InternalRoom): void {
  const payload: ServerEvent = { type: 'room:state', room: toRoomState(room) };
  const serialized = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.roomId === room.id && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function broadcastChatMessage(room: InternalRoom, message: ChatMessage): void {
  room.chat.push(message);
  if (room.chat.length > 100) {
    room.chat = room.chat.slice(-80);
  }
  const payload: ServerEvent = { type: 'chat:message', message };
  const serialized = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.roomId === room.id && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function pushSystemMessage(
  room: InternalRoom,
  systemKey: NonNullable<ChatMessage['systemKey']>,
  systemParams?: Record<string, string | number>,
): void {
  const msg: ChatMessage = {
    id: crypto.randomUUID(),
    senderId: 'system',
    senderName: 'SYSTEM',
    senderRole: 'system',
    text: '',
    timestamp: Date.now(),
    systemKey,
    systemParams,
  };
  broadcastChatMessage(room, msg);
}

function getPlayerSide(room: InternalRoom, sessionId: string): Side | null {
  if (room.white?.id === sessionId) return 'w';
  if (room.black?.id === sessionId) return 'b';
  return null;
}

function findRoomBySession(sessionId: string): InternalRoom | null {
  for (const room of rooms.values()) {
    if (room.white?.id === sessionId || room.black?.id === sessionId) {
      return room;
    }
  }
  return null;
}

function removeRoom(roomId: string): void {
  const room = rooms.get(roomId);
  if (!room) return;
  roomCodes.delete(room.code);
  rooms.delete(roomId);
}

function initClocks(timeControl: TimeControlId): { w: number | null; b: number | null; lastTickAt: number } {
  const spec = TIME_CONTROLS[timeControl];
  return {
    w: spec.initialMs,
    b: spec.initialMs,
    lastTickAt: Date.now(),
  };
}

function checkGameEnd(room: InternalRoom): void {
  if (room.chess.isCheckmate()) {
    room.status = 'finished';
    room.gameOverReason = 'checkmate';
    room.winner = room.chess.turn() === 'w' ? 'b' : 'w';
    room.drawOfferBy = null;
  } else if (room.chess.isStalemate()) {
    room.status = 'finished';
    room.gameOverReason = 'stalemate';
    room.winner = 'draw';
    room.drawOfferBy = null;
  } else if (room.chess.isInsufficientMaterial()) {
    room.status = 'finished';
    room.gameOverReason = 'insufficient_material';
    room.winner = 'draw';
    room.drawOfferBy = null;
  } else if (room.chess.isThreefoldRepetition()) {
    room.status = 'finished';
    room.gameOverReason = 'threefold';
    room.winner = 'draw';
    room.drawOfferBy = null;
  } else if (room.chess.isDraw()) {
    room.status = 'finished';
    room.gameOverReason = 'fifty_move';
    room.winner = 'draw';
    room.drawOfferBy = null;
  }
}

function leaveRoom(client: ConnectedClient, explicit: boolean): void {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const previousRoomId = client.roomId;
  client.roomId = null;

  if (!room) {
    if (explicit) send(client.ws, { type: 'room:left' });
    return;
  }

  const side = getPlayerSide(room, client.sessionId);
  if (side) {
    if (explicit) {
      if (side === 'w') room.white = null;
      if (side === 'b') room.black = null;

      pushSystemMessage(room, 'left', { name: client.name });

      if (room.status === 'playing') {
        room.status = 'finished';
        room.gameOverReason = 'opponent_left';
        room.winner = side === 'w' ? 'b' : 'w';
        room.drawOfferBy = null;
        room.rematchVotes = { w: false, b: false };
      } else if (room.status === 'finished') {
        room.rematchVotes = { w: false, b: false };
      }

      if (room.hostId === client.sessionId) {
        const nextHost = room.white ?? room.black;
        if (nextHost) {
          room.hostId = nextHost.id;
        }
      }
    } else {
      if (side === 'w' && room.white) room.white.connected = false;
      if (side === 'b' && room.black) room.black.connected = false;
      pushSystemMessage(room, 'disconnected', { name: client.name });
    }
  }

  const hasAnyPlayer = room.white !== null || room.black !== null;
  const hasConnected = Boolean(room.white?.connected || room.black?.connected);

  if (!hasAnyPlayer) {
    removeRoom(previousRoomId);
  } else {
    if (!hasConnected && room.emptySince === null) {
      room.emptySince = Date.now();
    }
    broadcastRoomState(room);
  }

  if (explicit) {
    send(client.ws, { type: 'room:left' });
  }
  broadcastLobbyList();
}

function getNetworkInfo(): NetworkInfo {
  const interfaces = os.networkInterfaces();
  const addresses: NetworkAddress[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const isRadmin =
        info.address.startsWith('26.') || name.toLowerCase().includes('radmin');
      addresses.push({
        name,
        address: info.address,
        isRadmin,
        url: `http://${info.address}:${PORT}`,
        wsUrl: `ws://${info.address}:${PORT}/ws`,
      });
    }
  }
  addresses.sort((a, b) => Number(b.isRadmin) - Number(a.isRadmin));
  return {
    port: PORT,
    hostname: os.hostname(),
    addresses,
  };
}

function handleClientEvent(client: ConnectedClient, event: ClientEvent): void {
  switch (event.type) {
    case 'auth:hello': {
      const requestedName = sanitizeText(event.name, 20) || 'Player';
      const requestedId = sanitizeText(event.sessionId, 64);

      if (requestedId && sessionSockets.get(requestedId) !== client.ws) {
        const oldWs = sessionSockets.get(requestedId);
        if (oldWs && oldWs.readyState === WebSocket.OPEN) {
          oldWs.close();
        }
        sessionSockets.delete(client.sessionId);
        client.sessionId = requestedId;
        sessionSockets.set(client.sessionId, client.ws);
      }

      client.name = requestedName;
      const existingRoom = findRoomBySession(client.sessionId);
      let activeRoom: RoomState | null = null;
      if (existingRoom) {
        client.roomId = existingRoom.id;
        existingRoom.emptySince = null;
        if (existingRoom.white?.id === client.sessionId) {
          existingRoom.white.connected = true;
          existingRoom.white.name = client.name;
        }
        if (existingRoom.black?.id === client.sessionId) {
          existingRoom.black.connected = true;
          existingRoom.black.name = client.name;
        }
        activeRoom = toRoomState(existingRoom);
        pushSystemMessage(existingRoom, 'reconnected', { name: client.name });
        broadcastRoomState(existingRoom);
      }

      send(client.ws, {
        type: 'auth:welcome',
        sessionId: client.sessionId,
        name: client.name,
        activeRoom,
      });
      send(client.ws, { type: 'lobby:list', lobbies: getLobbyList() });
      return;
    }

    case 'auth:rename': {
      const newName = sanitizeText(event.name, 20);
      if (!newName) return;
      client.name = newName;
      if (client.roomId) {
        const room = rooms.get(client.roomId);
        if (room) {
          if (room.white?.id === client.sessionId) room.white.name = newName;
          if (room.black?.id === client.sessionId) room.black.name = newName;
          broadcastRoomState(room);
        }
      }
      broadcastLobbyList();
      return;
    }

    case 'lobby:list': {
      send(client.ws, { type: 'lobby:list', lobbies: getLobbyList() });
      return;
    }

    case 'lobby:create': {
      if (client.roomId) {
        leaveRoom(client, true);
      }
      const lobbyName = sanitizeText(event.name, 32) || `${client.name}'s room`;
      const rawPassword = sanitizeText(event.password, 32);
      const timeControl: TimeControlId =
        event.timeControl in TIME_CONTROLS ? event.timeControl : 'blitz_3_2';
      const hostColor: ColorChoice =
        event.hostColor === 'white' || event.hostColor === 'black'
          ? event.hostColor
          : 'random';

      const id = crypto.randomUUID();
      const code = generateCode();
      const pw = rawPassword ? hashPassword(rawPassword) : { salt: null, hash: null };

      const assignWhite =
        hostColor === 'white' ? true : hostColor === 'black' ? false : crypto.randomInt(0, 2) === 0;
      const hostPlayer: PlayerInfo = {
        id: client.sessionId,
        name: client.name,
        connected: true,
      };

      const room: InternalRoom = {
        id,
        code,
        name: lobbyName,
        passwordSalt: pw.salt,
        passwordHash: pw.hash,
        timeControl,
        hostId: client.sessionId,
        hostColor,
        status: 'waiting',
        white: assignWhite ? hostPlayer : null,
        black: assignWhite ? null : hostPlayer,
        chess: new Chess(),
        lastMove: null,
        gameOverReason: null,
        winner: null,
        clocks: initClocks(timeControl),
        drawOfferBy: null,
        rematchVotes: { w: false, b: false },
        chat: [],
        createdAt: Date.now(),
        emptySince: null,
      };

      rooms.set(id, room);
      roomCodes.set(code, id);
      client.roomId = id;

      pushSystemMessage(room, 'joined', { name: client.name });
      send(client.ws, { type: 'room:state', room: toRoomState(room) });
      broadcastLobbyList();
      return;
    }

    case 'lobby:join': {
      let targetRoom: InternalRoom | undefined;
      if (event.lobbyId) {
        targetRoom = rooms.get(event.lobbyId);
      } else if (event.code) {
        const cleanCode = sanitizeText(event.code, 6).toUpperCase();
        const foundId = roomCodes.get(cleanCode);
        if (foundId) targetRoom = rooms.get(foundId);
      }

      if (!targetRoom) {
        send(client.ws, {
          type: 'error',
          code: 'lobby_not_found',
          message: 'Lobby not found',
        });
        return;
      }

      // Already seated inside this room (reconnect or duplicate click)
      const existingSide = getPlayerSide(targetRoom, client.sessionId);
      if (existingSide) {
        client.roomId = targetRoom.id;
        targetRoom.emptySince = null;
        if (existingSide === 'w' && targetRoom.white) targetRoom.white.connected = true;
        if (existingSide === 'b' && targetRoom.black) targetRoom.black.connected = true;
        send(client.ws, { type: 'room:state', room: toRoomState(targetRoom) });
        broadcastRoomState(targetRoom);
        return;
      }

      if (targetRoom.passwordHash && targetRoom.passwordSalt) {
        const provided = sanitizeText(event.password, 32);
        if (!provided) {
          send(client.ws, {
            type: 'error',
            code: 'password_required',
            message: 'Password required',
          });
          return;
        }
        if (!verifyPassword(provided, targetRoom.passwordSalt, targetRoom.passwordHash)) {
          send(client.ws, {
            type: 'error',
            code: 'wrong_password',
            message: 'Incorrect password',
          });
          return;
        }
      }

      if (targetRoom.white && targetRoom.black) {
        send(client.ws, {
          type: 'error',
          code: 'lobby_full',
          message: 'Lobby is full',
        });
        return;
      }

      if (client.roomId && client.roomId !== targetRoom.id) {
        leaveRoom(client, true);
      }

      const joiningPlayer: PlayerInfo = {
        id: client.sessionId,
        name: client.name,
        connected: true,
      };
      if (!targetRoom.white) {
        targetRoom.white = joiningPlayer;
      } else {
        targetRoom.black = joiningPlayer;
      }

      client.roomId = targetRoom.id;
      targetRoom.emptySince = null;
      pushSystemMessage(targetRoom, 'joined', { name: client.name });

      // Automatically start game when both players are seated
      if (targetRoom.white && targetRoom.black && targetRoom.status === 'waiting') {
        targetRoom.chess = new Chess();
        targetRoom.lastMove = null;
        targetRoom.gameOverReason = null;
        targetRoom.winner = null;
        targetRoom.drawOfferBy = null;
        targetRoom.rematchVotes = { w: false, b: false };
        targetRoom.clocks = initClocks(targetRoom.timeControl);
        targetRoom.status = 'playing';
        pushSystemMessage(targetRoom, 'gameStarted');
      }

      broadcastRoomState(targetRoom);
      broadcastLobbyList();
      return;
    }

    case 'lobby:leave': {
      leaveRoom(client, true);
      return;
    }

    case 'game:move': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'playing') {
        send(client.ws, {
          type: 'error',
          code: 'game_not_active',
          message: 'Game is not active',
        });
        return;
      }

      const side = getPlayerSide(room, client.sessionId);
      if (!side || room.chess.turn() !== side) {
        send(client.ws, {
          type: 'error',
          code: 'not_your_turn',
          message: 'Not your turn',
        });
        return;
      }

      const from = sanitizeText(event.from, 2).toLowerCase();
      const to = sanitizeText(event.to, 2).toLowerCase();
      const promotion: PromotionPiece | undefined =
        event.promotion === 'q' ||
        event.promotion === 'r' ||
        event.promotion === 'b' ||
        event.promotion === 'n'
          ? event.promotion
          : undefined;

      // Update active clock before applying the move
      const now = Date.now();
      const spec = TIME_CONTROLS[room.timeControl];
      if (spec.initialMs !== null && room.chess.history().length > 0) {
        const elapsed = Math.max(0, now - room.clocks.lastTickAt);
        const currentRemaining = room.clocks[side] ?? spec.initialMs;
        const afterMove = currentRemaining - elapsed;
        if (afterMove <= 0) {
          room.clocks[side] = 0;
          room.clocks.lastTickAt = now;
          room.status = 'finished';
          room.gameOverReason = 'timeout';
          room.winner = side === 'w' ? 'b' : 'w';
          broadcastRoomState(room);
          broadcastLobbyList();
          return;
        }
        room.clocks[side] = afterMove + spec.incrementMs;
      }
      room.clocks.lastTickAt = now;

      let result;
      try {
        result = room.chess.move({
          from,
          to,
          promotion: promotion ?? 'q',
        });
      } catch {
        result = null;
      }

      if (!result) {
        send(client.ws, {
          type: 'error',
          code: 'illegal_move',
          message: 'Illegal move',
        });
        return;
      }

      room.lastMove = {
        from: result.from,
        to: result.to,
        promotion: result.promotion,
      };
      room.drawOfferBy = null;
      checkGameEnd(room);
      broadcastRoomState(room);
      broadcastLobbyList();
      return;
    }

    case 'game:resign': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'playing') return;
      const side = getPlayerSide(room, client.sessionId);
      if (!side) return;
      room.status = 'finished';
      room.gameOverReason = 'resigned';
      room.winner = side === 'w' ? 'b' : 'w';
      room.drawOfferBy = null;
      room.rematchVotes = { w: false, b: false };
      pushSystemMessage(room, 'gameResigned', { name: client.name });
      broadcastRoomState(room);
      broadcastLobbyList();
      return;
    }

    case 'game:draw_offer': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'playing') return;
      const side = getPlayerSide(room, client.sessionId);
      if (!side) return;
      if (room.drawOfferBy === side) return;
      room.drawOfferBy = side;
      pushSystemMessage(room, 'drawOffered', { name: client.name });
      broadcastRoomState(room);
      return;
    }

    case 'game:draw_respond': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'playing' || !room.drawOfferBy) return;
      const side = getPlayerSide(room, client.sessionId);
      if (!side || side === room.drawOfferBy) return;
      if (event.accept) {
        room.status = 'finished';
        room.gameOverReason = 'draw_agreement';
        room.winner = 'draw';
        room.drawOfferBy = null;
        room.rematchVotes = { w: false, b: false };
        broadcastLobbyList();
      } else {
        room.drawOfferBy = null;
        pushSystemMessage(room, 'drawDeclined', { name: client.name });
      }
      broadcastRoomState(room);
      return;
    }

    case 'game:rematch_request': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'finished') return;
      if (!room.white || !room.black) return;
      const side = getPlayerSide(room, client.sessionId);
      if (!side) return;
      if (room.rematchVotes[side]) return;
      room.rematchVotes[side] = true;

      if (room.rematchVotes.w && room.rematchVotes.b) {
        // Swap colors and start fresh game
        const prevWhite = room.white;
        room.white = room.black;
        room.black = prevWhite;
        room.chess = new Chess();
        room.lastMove = null;
        room.gameOverReason = null;
        room.winner = null;
        room.drawOfferBy = null;
        room.rematchVotes = { w: false, b: false };
        room.clocks = initClocks(room.timeControl);
        room.status = 'playing';
        pushSystemMessage(room, 'rematchStarted');
        broadcastLobbyList();
      } else {
        pushSystemMessage(room, 'rematchRequested', { name: client.name });
      }
      broadcastRoomState(room);
      return;
    }

    case 'game:rematch_cancel': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.status !== 'finished') return;
      const side = getPlayerSide(room, client.sessionId);
      if (!side) return;
      room.rematchVotes[side] = false;
      broadcastRoomState(room);
      return;
    }

    case 'chat:send': {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room) return;
      const now = Date.now();
      if (now - client.lastChatAt < 250) {
        send(client.ws, {
          type: 'error',
          code: 'rate_limited',
          message: 'Slow down',
        });
        return;
      }
      const text = sanitizeText(event.text, 240);
      if (!text) return;
      client.lastChatAt = now;
      const side = getPlayerSide(room, client.sessionId);
      if (!side) return;
      broadcastChatMessage(room, {
        id: crypto.randomUUID(),
        senderId: client.sessionId,
        senderName: client.name,
        senderRole: side,
        text,
        timestamp: now,
      });
      return;
    }

    case 'ping': {
      send(client.ws, { type: 'pong', ts: Number(event.ts) || Date.now() });
      return;
    }
  }
}

// Lightweight authoritative clock ticker & stale empty room cleaner
setInterval(() => {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    // Cleanup rooms where everyone disconnected for > 5 minutes
    if (room.emptySince !== null && now - room.emptySince > 5 * 60 * 1000) {
      removeRoom(room.id);
      broadcastLobbyList();
      continue;
    }

    if (room.status !== 'playing') continue;
    const spec = TIME_CONTROLS[room.timeControl];
    if (spec.initialMs === null) continue;
    // Start counting only after White makes the first move
    if (room.chess.history().length === 0) {
      room.clocks.lastTickAt = now;
      continue;
    }
    const side = room.chess.turn();
    const elapsed = Math.max(0, now - room.clocks.lastTickAt);
    const remaining = (room.clocks[side] ?? spec.initialMs) - elapsed;
    if (remaining <= 0) {
      room.clocks[side] = 0;
      room.clocks.lastTickAt = now;
      room.status = 'finished';
      room.gameOverReason = 'timeout';
      room.winner = side === 'w' ? 'b' : 'w';
      room.drawOfferBy = null;
      broadcastRoomState(room);
      broadcastLobbyList();
    }
  }
}, 250);

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, players: clients.size });
  });

  app.get('/api/network-info', (_req, res) => {
    res.json(getNetworkInfo());
  });

  app.get('/api/lobbies', (_req, res) => {
    res.json({ lobbies: getLobbyList() });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 32 * 1024,
  });

  wss.on('connection', (ws) => {
    const initialSessionId = crypto.randomUUID();
    const client: ConnectedClient = {
      ws,
      sessionId: initialSessionId,
      name: 'Player',
      roomId: null,
      lastChatAt: 0,
    };
    clients.set(ws, client);
    sessionSockets.set(initialSessionId, ws);

    ws.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString()) as ClientEvent;
        if (!parsed || typeof parsed.type !== 'string') return;
        handleClientEvent(client, parsed);
      } catch {
        send(ws, {
          type: 'error',
          code: 'invalid_request',
          message: 'Invalid message payload',
        });
      }
    });

    ws.on('close', () => {
      leaveRoom(client, false);
      clients.delete(ws);
      if (sessionSockets.get(client.sessionId) === ws) {
        sessionSockets.delete(client.sessionId);
      }
    });

    ws.on('error', () => {
      ws.close();
    });
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    const info = getNetworkInfo();
    console.log(`PICO Chess LAN server running on http://localhost:${PORT}`);
    for (const addr of info.addresses) {
      const label = addr.isRadmin ? 'Radmin VPN' : addr.name;
      console.log(`  [${label}] ${addr.url}`);
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
