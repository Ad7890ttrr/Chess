import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { LastMove, PromotionPiece, Side } from '../shared/types.ts';
import { getSpriteCache, getSpriteDataUrl, type PieceType } from '../lib/pixelSprites.ts';

export type BoardTheme = 'classic' | 'forest';

interface BoardThemeColors {
  light: string;
  dark: string;
  lastMoveLight: string;
  lastMoveDark: string;
  coordLight: string;
  coordDark: string;
  frame: string;
}

const BOARD_THEMES: Record<BoardTheme, BoardThemeColors> = {
  classic: {
    light: '#FFCCAA',
    dark: '#AB5236',
    lastMoveLight: '#FFEC27',
    lastMoveDark: '#FFA300',
    coordLight: '#7E2553',
    coordDark: '#FFCCAA',
    frame: '#000000',
  },
  forest: {
    light: '#FFF1E8',
    dark: '#008751',
    lastMoveLight: '#FFEC27',
    lastMoveDark: '#00E436',
    coordLight: '#008751',
    coordDark: '#FFF1E8',
    frame: '#000000',
  },
};

interface Props {
  fen: string;
  orientation: Side;
  playerSide: Side | null;
  turn: Side;
  canMove: boolean;
  lastMove: LastMove | null;
  inCheck: boolean;
  boardTheme: BoardTheme;
  perfMode: boolean;
  showFps: boolean;
  fpsLabel: string;
  promotionTitle: string;
  onMove: (from: string, to: string, promotion?: PromotionPiece) => void;
}

interface SquarePoint {
  file: number; // 0..7
  rank: number; // 0..7 (0 = rank 1, 7 = rank 8)
}

interface DragState {
  from: string;
  piece: { color: Side; type: PieceType };
  x: number;
  y: number;
  moved: boolean;
}

interface SlideAnim {
  from: string;
  to: string;
  piece: { color: Side; type: PieceType };
  startTime: number;
  durationMs: number;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareToPoint(sq: string): SquarePoint {
  return {
    file: sq.charCodeAt(0) - 97,
    rank: Number(sq[1]) - 1,
  };
}

function pointToSquare(file: number, rank: number): Square {
  return `${FILES[file]}${rank + 1}` as Square;
}

export const PixelChessBoard: React.FC<Props> = ({
  fen,
  orientation,
  playerSide,
  turn,
  canMove,
  lastMove,
  inCheck,
  boardTheme,
  perfMode,
  showFps,
  fpsLabel,
  promotionTitle,
  onMove,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [boardSize, setBoardSize] = useState<number>(480);
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(null);
  const [fpsValue, setFpsValue] = useState<number>(0);

  const dragRef = useRef<DragState | null>(null);
  const animRef = useRef<SlideAnim | null>(null);
  const prevFenRef = useRef<string>(fen);
  const renderRef = useRef<() => void>(() => {});

  const chess = useMemo(() => {
    const c = new Chess();
    try {
      c.load(fen);
    } catch {
      // keep initial position
    }
    return c;
  }, [fen]);

  const legalTargets = useMemo(() => {
    const map = new Map<string, { capture: boolean; isPromo: boolean }>();
    if (!selectedSq || !canMove) return map;
    const moves = chess.moves({ square: selectedSq as Square, verbose: true });
    for (const m of moves) {
      map.set(m.to, {
        capture: m.captured !== undefined,
        isPromo: m.promotion !== undefined,
      });
    }
    return map;
  }, [chess, selectedSq, canMove]);

  const checkedKingSq = useMemo(() => {
    if (!inCheck) return null;
    const grid = chess.board();
    for (let r = 0; r < 8; r += 1) {
      for (let f = 0; f < 8; f += 1) {
        const piece = grid[r][f];
        if (piece && piece.type === 'k' && piece.color === turn) {
          return piece.square;
        }
      }
    }
    return null;
  }, [chess, inCheck, turn]);

  // Reset selection when turn or FEN changes away from our move
  useEffect(() => {
    setSelectedSq(null);
    setPendingPromotion(null);
    dragRef.current = null;
  }, [fen]);

  // Trigger lightweight slide animation on opponent/local move when Turbo/perfMode is off
  useEffect(() => {
    if (prevFenRef.current !== fen && lastMove && !perfMode) {
      const piece = chess.get(lastMove.to as Square);
      if (piece) {
        animRef.current = {
          from: lastMove.from,
          to: lastMove.to,
          piece: { color: piece.color, type: piece.type as PieceType },
          startTime: performance.now(),
          durationMs: 90,
        };
      }
    }
    prevFenRef.current = fen;
  }, [fen, lastMove, perfMode, chess]);

  // Responsive integer square sizing for ultra-crisp pixels
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = el.clientWidth;
      const maxH = Math.max(280, Math.min(w, window.innerHeight - 210));
      const sq = Math.max(32, Math.floor(Math.min(w, maxH) / 8));
      setBoardSize(sq * 8);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Coordinate helpers
  const screenToBoard = (clientX: number, clientY: number): { file: number; rank: number; x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const tile = rect.width / 8;
    const col = Math.floor(x / tile);
    const row = Math.floor(y / tile);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const file = orientation === 'w' ? col : 7 - col;
    const rank = orientation === 'w' ? 7 - row : row;
    return { file, rank, x, y };
  };

  const boardToCanvas = (file: number, rank: number, tile: number): { x: number; y: number } => {
    const col = orientation === 'w' ? file : 7 - file;
    const row = orientation === 'w' ? 7 - rank : rank;
    return { x: col * tile, y: row * tile };
  };

  const attemptMove = (from: string, to: string) => {
    const moves = chess.moves({ square: from as Square, verbose: true });
    const match = moves.filter((m) => m.to === to);
    if (match.length === 0) return false;
    if (match.some((m) => m.promotion !== undefined)) {
      setPendingPromotion({ from, to });
      return true;
    }
    setSelectedSq(null);
    onMove(from, to);
    return true;
  };

  // Main pixel-crisp renderer
  useEffect(() => {
    const sprites = getSpriteCache();
    const colors = BOARD_THEMES[boardTheme];

    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetPx = Math.floor(boardSize * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.imageSmoothingEnabled = false;
      const tile = targetPx / 8;

      // 1. Draw board squares
      for (let rank = 0; rank < 8; rank += 1) {
        for (let file = 0; file < 8; file += 1) {
          const isLight = (file + rank) % 2 === 1;
          const sq = pointToSquare(file, rank);
          const { x, y } = boardToCanvas(file, rank, tile);

          const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
          if (isLast) {
            ctx.fillStyle = isLight ? colors.lastMoveLight : colors.lastMoveDark;
          } else {
            ctx.fillStyle = isLight ? colors.light : colors.dark;
          }
          ctx.fillRect(x, y, tile, tile);

          // Selected square crisp inner highlight
          if (selectedSq === sq) {
            const border = Math.max(2, Math.floor(tile * 0.08));
            ctx.fillStyle = '#29ADFF';
            ctx.fillRect(x, y, tile, border);
            ctx.fillRect(x, y + tile - border, tile, border);
            ctx.fillRect(x, y, border, tile);
            ctx.fillRect(x + tile - border, y, border, tile);
          }

          // King in check vivid red outline
          if (checkedKingSq === sq) {
            ctx.fillStyle = '#FF004D';
            ctx.fillRect(x, y, tile, tile);
            const pad = Math.max(3, Math.floor(tile * 0.1));
            ctx.fillStyle = isLight ? colors.light : colors.dark;
            ctx.fillRect(x + pad, y + pad, tile - pad * 2, tile - pad * 2);
          }
        }
      }

      // 2. Coordinates inside edge tiles
      const fontSize = Math.max(9, Math.floor(tile * 0.19));
      ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
      ctx.textBaseline = 'top';
      for (let i = 0; i < 8; i += 1) {
        const rank = orientation === 'w' ? 7 - i : i;
        const leftFile = orientation === 'w' ? 0 : 7;
        const isLightRank = (leftFile + rank) % 2 === 1;
        ctx.fillStyle = isLightRank ? colors.coordLight : colors.coordDark;
        ctx.fillText(String(rank + 1), Math.floor(tile * 0.08), i * tile + Math.floor(tile * 0.06));
      }
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'right';
      for (let i = 0; i < 8; i += 1) {
        const file = orientation === 'w' ? i : 7 - i;
        const bottomRank = orientation === 'w' ? 0 : 7;
        const isLightFile = (file + bottomRank) % 2 === 1;
        ctx.fillStyle = isLightFile ? colors.coordLight : colors.coordDark;
        ctx.fillText(FILES[file], (i + 1) * tile - Math.floor(tile * 0.08), 8 * tile - Math.floor(tile * 0.05));
      }
      ctx.textAlign = 'left';

      // 3. Legal move markers (pixel squares & corner capture brackets)
      for (const [targetSq, info] of legalTargets.entries()) {
        const pt = squareToPoint(targetSq);
        const { x, y } = boardToCanvas(pt.file, pt.rank, tile);
        if (info.capture) {
          const arm = Math.floor(tile * 0.24);
          const th = Math.max(3, Math.floor(tile * 0.09));
          ctx.fillStyle = '#00E436';
          // 4 crisp corners
          ctx.fillRect(x, y, arm, th);
          ctx.fillRect(x, y, th, arm);
          ctx.fillRect(x + tile - arm, y, arm, th);
          ctx.fillRect(x + tile - th, y, th, arm);
          ctx.fillRect(x, y + tile - th, arm, th);
          ctx.fillRect(x, y + tile - arm, th, arm);
          ctx.fillRect(x + tile - arm, y + tile - th, arm, th);
          ctx.fillRect(x + tile - th, y + tile - arm, th, arm);
        } else {
          const dot = Math.max(8, Math.floor(tile * 0.24));
          const ox = Math.floor(x + (tile - dot) / 2);
          const oy = Math.floor(y + (tile - dot) / 2);
          ctx.fillStyle = '#000000';
          ctx.fillRect(ox - 1, oy - 1, dot + 2, dot + 2);
          ctx.fillStyle = '#00E436';
          ctx.fillRect(ox, oy, dot, dot);
        }
      }

      // 4. Draw cached 16x16 pixel pieces
      const drag = dragRef.current;
      const anim = animRef.current;
      const now = performance.now();
      let animating = false;
      const pieceSize = Math.floor(tile * 0.92);
      const pieceOffset = Math.floor((tile - pieceSize) / 2);

      const grid = chess.board();
      for (let r = 0; r < 8; r += 1) {
        for (let f = 0; f < 8; f += 1) {
          const p = grid[r][f];
          if (!p) continue;
          if (drag && drag.moved && drag.from === p.square) continue;
          if (anim && anim.to === p.square) {
            const elapsed = now - anim.startTime;
            if (elapsed < anim.durationMs) {
              animating = true;
              continue;
            }
          }
          const pt = squareToPoint(p.square);
          const { x, y } = boardToCanvas(pt.file, pt.rank, tile);
          const sprite = sprites[`${p.color}_${p.type as PieceType}`];
          ctx.drawImage(sprite, Math.floor(x + pieceOffset), Math.floor(y + pieceOffset), pieceSize, pieceSize);
        }
      }

      // Active short slide animation
      if (anim) {
        const elapsed = now - anim.startTime;
        if (elapsed < anim.durationMs) {
          animating = true;
          const rawT = Math.min(1, elapsed / anim.durationMs);
          const t = 1 - (1 - rawT) * (1 - rawT);
          const pFrom = squareToPoint(anim.from);
          const pTo = squareToPoint(anim.to);
          const cFrom = boardToCanvas(pFrom.file, pFrom.rank, tile);
          const cTo = boardToCanvas(pTo.file, pTo.rank, tile);
          const ax = Math.floor(cFrom.x + (cTo.x - cFrom.x) * t + pieceOffset);
          const ay = Math.floor(cFrom.y + (cTo.y - cFrom.y) * t + pieceOffset);
          const sprite = sprites[`${anim.piece.color}_${anim.piece.type}`];
          ctx.drawImage(sprite, ax, ay, pieceSize, pieceSize);
        } else {
          animRef.current = null;
        }
      }

      // Dragged piece on top
      if (drag && drag.moved) {
        const sprite = sprites[`${drag.piece.color}_${drag.piece.type}`];
        const dx = Math.floor(drag.x * dpr - pieceSize / 2);
        const dy = Math.floor(drag.y * dpr - pieceSize / 2);
        ctx.drawImage(sprite, dx, dy, pieceSize, pieceSize);
      }

      return animating;
    };

    renderRef.current = () => {
      draw();
    };

    let rafId = 0;
    let frames = 0;
    let lastFpsSample = performance.now();

    const loop = (now: number) => {
      const needsNext = draw();
      frames += 1;
      if (showFps && now - lastFpsSample >= 500) {
        setFpsValue(Math.round((frames * 1000) / (now - lastFpsSample)));
        frames = 0;
        lastFpsSample = now;
      }
      if (needsNext || showFps) {
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = 0;
      }
    };

    const animatingInitially = draw();
    if (animatingInitially || showFps) {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [chess, boardSize, orientation, selectedSq, lastMove, checkedKingSq, legalTargets, boardTheme, perfMode, showFps]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canMove || pendingPromotion) return;
    const hit = screenToBoard(e.clientX, e.clientY);
    if (!hit) return;
    const sq = pointToSquare(hit.file, hit.rank);

    // Clicking a highlighted legal destination executes immediately
    if (selectedSq && legalTargets.has(sq)) {
      attemptMove(selectedSq, sq);
      return;
    }

    const piece = chess.get(sq);
    if (piece && piece.color === playerSide && piece.color === turn) {
      setSelectedSq(sq);
      dragRef.current = {
        from: sq,
        piece: { color: piece.color, type: piece.type as PieceType },
        x: hit.x,
        y: hit.y,
        moved: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      setSelectedSq(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) > 4) {
      drag.moved = true;
    }
    drag.x = x;
    drag.y = y;
    renderRef.current();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const wasMoved = drag.moved;
    const from = drag.from;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (wasMoved) {
      const hit = screenToBoard(e.clientX, e.clientY);
      if (hit) {
        const to = pointToSquare(hit.file, hit.rank);
        if (to !== from) {
          attemptMove(from, to);
        }
      }
      renderRef.current();
    }
  };

  const choosePromotion = (piece: PromotionPiece) => {
    if (!pendingPromotion) return;
    const { from, to } = pendingPromotion;
    setPendingPromotion(null);
    setSelectedSq(null);
    onMove(from, to, piece);
  };

  const promoSide: Side = playerSide ?? turn;

  return (
    <div ref={wrapperRef} className="relative flex w-full items-center justify-center">
      <div className="relative border-4 border-p8-black bg-p8-black">
        <canvas
          ref={canvasRef}
          style={{ width: boardSize, height: boardSize }}
          className={`pixelated block select-none touch-none ${canMove ? 'cursor-pointer' : 'cursor-default'}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {showFps && (
          <div className="pointer-events-none absolute top-1 right-1 bg-p8-black/85 px-1.5 py-0.5 text-[11px] font-bold text-p8-green tabular-nums">
            {fpsValue} {fpsLabel}
          </div>
        )}

        {pendingPromotion && (
          <div className="absolute inset-0 flex items-center justify-center bg-p8-black/75 p-4">
            <div className="border-2 border-p8-yellow bg-p8-navy p-4 text-center">
              <div className="mb-3 font-display text-sm font-bold text-p8-yellow">
                {promotionTitle}
              </div>
              <div className="flex items-center gap-2">
                {(['q', 'r', 'b', 'n'] as PromotionPiece[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => choosePromotion(p)}
                    className="flex h-14 w-14 items-center justify-center border-2 border-p8-silver bg-surface-raised hover:border-p8-yellow hover:bg-p8-plum cursor-pointer"
                  >
                    <img
                      src={getSpriteDataUrl(promoSide, p)}
                      alt={p.toUpperCase()}
                      className="pixelated h-10 w-10"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
