import React, { useState, useEffect, useMemo } from 'react';
import { useGameStore } from '../store/gameStore';
import { soundManager } from '../audio/soundManager';
import { GameClock } from './GameClock';
import { CapturedPieces } from './CapturedPieces';
import { ThinkingIndicator } from './ThinkingIndicator';
import { MoveHistory } from './MoveHistory';
import { CheckmateReviewPanel } from './CheckmateReviewPanel';
import {
  RotateCcw,
  Flag,
  Handshake,
  Volume2,
  VolumeX,
  Home,
  RefreshCw,
  Users,
  Bot,
  Copy,
  Check,
  Camera,
  History,
  BookOpen,
  Settings as SettingsIcon,
  X,
  ChevronLeft,
  ChevronRight,
  Search,
  Lightbulb,
  Keyboard,
  Loader2,
  AlertTriangle,
  ArrowRight,
  Compass
} from 'lucide-react';
import { CameraPreset, PieceColor, PieceType } from '../chess/types';

const PIECE_GLYPHS: Record<PieceColor, Record<PieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function squareToGrid(square: string, isFlipped: boolean): { col: number; row: number } {
  const fIdx = square.charCodeAt(0) - 97;
  const rIdx = parseInt(square[1], 10) - 1;
  return isFlipped
    ? { col: 7 - fIdx, row: rIdx }
    : { col: fIdx, row: 7 - rIdx };
}

function squareCenter(square: string, isFlipped: boolean, cellSize = 20): { x: number; y: number } {
  const { col, row } = squareToGrid(square, isFlipped);
  return { x: col * cellSize + cellSize / 2, y: row * cellSize + cellSize / 2 };
}

function buildArrowSegment(from: string, to: string, isFlipped: boolean, cellSize = 20) {
  const p1 = squareCenter(from, isFlipped, cellSize);
  const p2 = squareCenter(to, isFlipped, cellSize);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return {
    x1: p1.x + ux * 3,
    y1: p1.y + uy * 3,
    x2: p2.x - ux * 4.2,
    y2: p2.y - uy * 4.2,
  };
}

/**
 * Compact 2D SVG Tactical Overlay for desktop HUD:
 * - Renders last-move from->to arrow overlay
 * - Renders Stockfish best-move hint squares & dashed arrow
 * - Pulses king square in check
 * - Highlights legal move markers (dots & capture rings) and desktop keyboard cursor
 */
const TacticalBoardOverlay: React.FC = () => {
  const pieces = useGameStore((s) => s.pieces);
  const isFlipped = useGameStore((s) => s.isFlipped);
  const lastMove = useGameStore((s) => s.lastMove);
  const hintMove = useGameStore((s) => s.hintMove);
  const selectedSquare = useGameStore((s) => s.selectedSquare);
  const legalMoves = useGameStore((s) => s.legalMoves);
  const showLegalMoves = useGameStore((s) => s.showLegalMoves);
  const kingInCheckSquare = useGameStore((s) => s.kingInCheckSquare);
  const keyboardCursor = useGameStore((s) => s.keyboardCursor);
  const selectSquare = useGameStore((s) => s.selectSquare);

  const pieceBySquare = useMemo(() => {
    const map = new Map<string, { type: PieceType; color: PieceColor }>();
    for (const p of pieces) {
      map.set(p.square, { type: p.type, color: p.color });
    }
    return map;
  }, [pieces]);

  const legalBySquare = useMemo(() => {
    const map = new Map<string, boolean>();
    if (showLegalMoves) {
      for (const m of legalMoves) {
        map.set(m.to, !!m.captured || !!m.isEnPassant);
      }
    }
    return map;
  }, [legalMoves, showLegalMoves]);

  const lastArrow = useMemo(
    () => (lastMove ? buildArrowSegment(lastMove.from, lastMove.to, isFlipped) : null),
    [lastMove, isFlipped]
  );

  const hintArrow = useMemo(
    () => (hintMove ? buildArrowSegment(hintMove.from, hintMove.to, isFlipped) : null),
    [hintMove, isFlipped]
  );

  const cellSize = 20;

  return (
    <div className="bg-[#f7f7f4]/[0.97] border border-[#c6a45c]/35 rounded-xl p-2 shadow-royal-card text-[#202226] w-full">
      <div className="flex items-center justify-between text-[10.5px] font-serif font-bold text-[#666762] mb-1 px-0.5">
        <span className="flex items-center gap-1">
          <Compass className="w-3 h-3 text-[#c6a45c]" />
          <span>Tactical Overlay</span>
        </span>
        {lastMove && (
          <span className="font-mono text-[9.5px] text-[#202226] bg-[#c6a45c]/15 px-1.5 py-0.5 rounded leading-none">
            {lastMove.from}→{lastMove.to}
          </span>
        )}
      </div>

      <svg
        viewBox="0 0 160 160"
        className="w-full aspect-square rounded-lg overflow-hidden border border-[#c6a45c]/40 shadow-inner select-none"
        role="img"
        aria-label="2D Tactical Board Overlay showing last move arrow, hints, check, and cursor"
      >
        <defs>
          <marker
            id="hud-last-move-arrow"
            markerWidth="4.5"
            markerHeight="4.5"
            refX="3.2"
            refY="2.25"
            orient="auto"
          >
            <polygon points="0 0.4, 4.2 2.25, 0 4.1" fill="#d97706" />
          </marker>
          <marker
            id="hud-hint-move-arrow"
            markerWidth="4.5"
            markerHeight="4.5"
            refX="3.2"
            refY="2.25"
            orient="auto"
          >
            <polygon points="0 0.4, 4.2 2.25, 0 4.1" fill="#059669" />
          </marker>
        </defs>

        {/* 64 Squares */}
        {Array.from({ length: 64 }, (_, idx) => {
          const row = Math.floor(idx / 8);
          const col = idx % 8;
          const fileIdx = isFlipped ? 7 - col : col;
          const rankIdx = isFlipped ? row : 7 - row;
          const sq = `${FILES[fileIdx]}${rankIdx + 1}`;
          const isDark = (fileIdx + rankIdx) % 2 === 0;
          const x = col * cellSize;
          const y = row * cellSize;

          const isLastFrom = lastMove?.from === sq;
          const isLastTo = lastMove?.to === sq;
          const isHintFrom = hintMove?.from === sq;
          const isHintTo = hintMove?.to === sq;
          const isSelected = selectedSquare === sq;
          const isCheck = kingInCheckSquare === sq;
          const isCursor = keyboardCursor === sq;
          const hasLegal = legalBySquare.has(sq);
          const isCaptureLegal = legalBySquare.get(sq) === true;
          const piece = pieceBySquare.get(sq);

          return (
            <g key={sq} onClick={() => selectSquare(sq)} className="cursor-pointer">
              <rect
                x={x}
                y={y}
                width={cellSize}
                height={cellSize}
                fill={isDark ? '#3a3d46' : '#f1efe8'}
              />

              {(isLastFrom || isLastTo) && (
                <rect
                  x={x}
                  y={y}
                  width={cellSize}
                  height={cellSize}
                  fill="rgba(250, 204, 21, 0.36)"
                />
              )}

              {(isHintFrom || isHintTo) && (
                <rect
                  x={x + 0.5}
                  y={y + 0.5}
                  width={cellSize - 1}
                  height={cellSize - 1}
                  fill="rgba(16, 185, 129, 0.32)"
                  stroke="#10b981"
                  strokeWidth={1.2}
                />
              )}

              {isSelected && (
                <rect
                  x={x}
                  y={y}
                  width={cellSize}
                  height={cellSize}
                  fill="rgba(230, 126, 34, 0.45)"
                />
              )}

              {isCheck && (
                <rect
                  x={x + 0.6}
                  y={y + 0.6}
                  width={cellSize - 1.2}
                  height={cellSize - 1.2}
                  fill="rgba(239, 68, 68, 0.55)"
                  stroke="#ef4444"
                  strokeWidth={1.6}
                  className="animate-pulse"
                />
              )}

              {piece && (
                <text
                  x={x + cellSize / 2}
                  y={y + cellSize / 2 + 4.5}
                  textAnchor="middle"
                  fontSize="13.5"
                  fill={piece.color === 'w' ? '#ffffff' : '#111317'}
                  stroke={piece.color === 'w' ? '#202226' : '#e5e7eb'}
                  strokeWidth={piece.color === 'w' ? 0.5 : 0.22}
                  style={{ pointerEvents: 'none' }}
                >
                  {PIECE_GLYPHS[piece.color][piece.type]}
                </text>
              )}

              {hasLegal && !isCaptureLegal && (
                <circle
                  cx={x + cellSize / 2}
                  cy={y + cellSize / 2}
                  r={3.2}
                  fill="rgba(16, 185, 129, 0.88)"
                  stroke="#ffffff"
                  strokeWidth={0.7}
                  style={{ pointerEvents: 'none' }}
                />
              )}

              {hasLegal && isCaptureLegal && (
                <circle
                  cx={x + cellSize / 2}
                  cy={y + cellSize / 2}
                  r={7.5}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth={2}
                  style={{ pointerEvents: 'none' }}
                />
              )}

              {isCursor && (
                <rect
                  x={x + 1}
                  y={y + 1}
                  width={cellSize - 2}
                  height={cellSize - 2}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={1.8}
                  rx={2}
                  style={{ pointerEvents: 'none' }}
                />
              )}
            </g>
          );
        })}

        {/* Last-Move From -> To Arrow */}
        {lastArrow && (
          <line
            x1={lastArrow.x1}
            y1={lastArrow.y1}
            x2={lastArrow.x2}
            y2={lastArrow.y2}
            stroke="rgba(217, 119, 6, 0.88)"
            strokeWidth={2.4}
            strokeLinecap="round"
            markerEnd="url(#hud-last-move-arrow)"
            style={{ pointerEvents: 'none' }}
          />
        )}

        {/* Hint From -> To Arrow */}
        {hintArrow && (
          <line
            x1={hintArrow.x1}
            y1={hintArrow.y1}
            x2={hintArrow.x2}
            y2={hintArrow.y2}
            stroke="#059669"
            strokeWidth={2.5}
            strokeDasharray="3 2"
            strokeLinecap="round"
            markerEnd="url(#hud-hint-move-arrow)"
            style={{ pointerEvents: 'none' }}
          />
        )}
      </svg>
    </div>
  );
};

interface GameHUDProps {
  onOpenSettings: () => void;
  onOpenRules: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({ onOpenSettings, onOpenRules }) => {
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [showNewGameConfirm, setShowNewGameConfirm] = useState(false);
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
  const [showTacticalOverlay, setShowTacticalOverlay] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showMobileHistory, setShowMobileHistory] = useState(false);
  const [showMobileCamera, setShowMobileCamera] = useState(false);

  // Store selections
  const gameMode = useGameStore((s) => s.gameMode);
  const turn = useGameStore((s) => s.turn);
  const playerColor = useGameStore((s) => s.playerColor);
  const opponentName = useGameStore((s) => s.opponentName);
  const isThinking = useGameStore((s) => s.isThinking);
  const isHintLoading = useGameStore((s) => s.isHintLoading);
  const hintMove = useGameStore((s) => s.hintMove);
  const hintsRemaining = useGameStore((s) => s.hintsRemaining);
  const hintOutToast = useGameStore((s) => s.hintOutToast);
  const kingInCheckSquare = useGameStore((s) => s.kingInCheckSquare);
  const keyboardCursor = useGameStore((s) => s.keyboardCursor);
  const isMobile = useGameStore((s) => s.isMobile);
  const isFlipped = useGameStore((s) => s.isFlipped);
  const promotionPending = useGameStore((s) => s.promotionPending);
  const difficulty = useGameStore((s) => s.difficulty);
  const capturedWhite = useGameStore((s) => s.capturedWhite);
  const capturedBlack = useGameStore((s) => s.capturedBlack);
  const materialAdvantage = useGameStore((s) => s.materialAdvantage);
  const soundEnabled = useGameStore((s) => s.soundEnabled);
  const cameraPreset = useGameStore((s) => s.cameraPreset);
  const multiplayer = useGameStore((s) => s.multiplayer);
  const isClockRunning = useGameStore((s) => s.isClockRunning);
  const timeControlMinutes = useGameStore((s) => s.timeControl.minutes);
  const isGameOver = useGameStore((s) => !!s.gameResult?.isOver);
  const gameResultTitle = useGameStore((s) => s.gameResult?.title || '');
  const isReviewingGame = useGameStore((s) => s.isReviewingGame);
  const reviewSummary = useGameStore((s) => s.reviewSummary);
  const history = useGameStore((s) => s.history);
  const historyIndex = useGameStore((s) => s.historyIndex);
  const isLowClockCritical = useGameStore((s) => (s.turn === 'w' ? s.whiteTimeMs : s.blackTimeMs) <= 10500);

  // Actions
  const tickClock = useGameStore((s) => s.tickClock);
  const setHistoryIndex = useGameStore((s) => s.setHistoryIndex);
  const exitReviewMode = useGameStore((s) => s.exitReviewMode);
  const resign = useGameStore((s) => s.resign);
  const resetGame = useGameStore((s) => s.resetGame);
  const requestHint = useGameStore((s) => s.requestHint);
  const clearHint = useGameStore((s) => s.clearHint);
  const clearHintOutToast = useGameStore((s) => s.clearHintOutToast);
  const selectSquare = useGameStore((s) => s.selectSquare);
  const moveKeyboardCursor = useGameStore((s) => s.moveKeyboardCursor);
  const setKeyboardCursor = useGameStore((s) => s.setKeyboardCursor);
  const offerDraw = useGameStore((s) => s.offerDraw);
  const acceptDraw = useGameStore((s) => s.acceptDraw);
  const rejectDraw = useGameStore((s) => s.rejectDraw);
  const flipBoard = useGameStore((s) => s.flipBoard);
  const toggleSound = useGameStore((s) => s.toggleSound);
  const setCameraPreset = useGameStore((s) => s.setCameraPreset);
  const returnToMenu = useGameStore((s) => s.returnToMenu);

  // Desktop keyboard navigation:
  // Arrow keys move the 64-square cursor, Space/Enter selects or moves, Esc deselects, H requests Hint.
  // Disabled on mobile devices and whenever typing in an input/textarea/select/contentEditable.
  useEffect(() => {
    if (isMobile) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          !!target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return;
      }

      if (promotionPending) return;

      if (e.key === 'Escape') {
        if (showKeyboardHelp) {
          setShowKeyboardHelp(false);
          return;
        }
        if (showResignConfirm) {
          setShowResignConfirm(false);
          return;
        }
        if (showNewGameConfirm) {
          setShowNewGameConfirm(false);
          return;
        }
        const cur = useGameStore.getState();
        if (cur.selectedSquare) {
          selectSquare(null);
        } else if (cur.hintMove) {
          clearHint();
        } else if (cur.keyboardCursor) {
          setKeyboardCursor(null);
        }
        return;
      }

      if (showResignConfirm || showNewGameConfirm || showKeyboardHelp) return;
      if (isGameOver || isReviewingGame) return;

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'BUTTON') {
          document.activeElement.blur();
        }
        let dFile = 0;
        let dRank = 0;
        if (e.key === 'ArrowUp') dRank = isFlipped ? -1 : 1;
        else if (e.key === 'ArrowDown') dRank = isFlipped ? 1 : -1;
        else if (e.key === 'ArrowLeft') dFile = isFlipped ? 1 : -1;
        else if (e.key === 'ArrowRight') dFile = isFlipped ? -1 : 1;
        moveKeyboardCursor(dFile, dRank);
        return;
      }

      if (e.key === ' ' || e.key === 'Enter') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          (activeEl.tagName === 'BUTTON' ||
            activeEl.tagName === 'A' ||
            activeEl.getAttribute('role') === 'button')
        ) {
          return;
        }
        const curCursor = useGameStore.getState().keyboardCursor;
        if (curCursor) {
          e.preventDefault();
          selectSquare(curCursor);
        }
        return;
      }

      if ((e.key === 'h' || e.key === 'H') && gameMode === 'ai') {
        e.preventDefault();
        requestHint();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isMobile,
    isFlipped,
    isGameOver,
    isReviewingGame,
    promotionPending,
    showResignConfirm,
    showNewGameConfirm,
    showKeyboardHelp,
    gameMode,
    selectSquare,
    clearHint,
    moveKeyboardCursor,
    setKeyboardCursor,
    requestHint,
  ]);

  // Single authoritative monotonic clock ticker across both responsive layouts (prevents dual mobile+desktop double burn)
  useEffect(() => {
    if (!isClockRunning || timeControlMinutes === 0 || isGameOver || isReviewingGame) return;

    const intervalMs = isLowClockCritical ? 100 : 250;
    let lastTickTime = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const deltaMs = Math.max(0, Math.min(2000, now - lastTickTime));
      lastTickTime = now;
      tickClock(deltaMs);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isClockRunning, timeControlMinutes, isGameOver, isReviewingGame, isLowClockCritical, tickClock]);

  // Auto-dismiss "No more hints left" toast after ~2s
  useEffect(() => {
    if (!hintOutToast) return;
    const timer = setTimeout(() => {
      clearHintOutToast();
    }, 2000);
    return () => clearTimeout(timer);
  }, [hintOutToast, clearHintOutToast]);

  const isMyTurn = turn === playerColor;
  const activeReviewIdx = historyIndex === -1 ? history.length - 1 : historyIndex;

  const handleCopyRoomCode = () => {
    if (multiplayer.roomCode) {
      navigator.clipboard.writeText(multiplayer.roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const cameraButtons: { preset: CameraPreset; label: string }[] = [
    { preset: 'front', label: 'Front' },
    { preset: 'white', label: 'White' },
    { preset: 'black', label: 'Black' },
    { preset: 'top', label: 'Top' },
    { preset: 'cinematic', label: 'Cinematic' },
    { preset: 'free', label: '360° Free' },
  ];

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-2 sm:p-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] select-none z-20 overflow-hidden">

      {/* ============================================================== */}
      {/* TOP BAR (DESKTOP: lg+) */}
      {/* ============================================================== */}
      <header className="pointer-events-auto hidden lg:flex items-center justify-between gap-3 w-full px-1 xl:px-3">
        {/* Game Mode & Title Badge */}
        <div className="flex items-center gap-3 bg-[#f7f7f4]/[0.97] px-4 py-2 rounded-2xl border border-[#c6a45c]/35 shadow-royal-card">
          <button
            onClick={returnToMenu}
            className="flex items-center gap-1.5 text-xs text-[#666762] hover:text-[#202226] transition-colors cursor-pointer"
            title="Return to Main Menu"
          >
            <Home className="w-4 h-4 text-[#c6a45c]" />
            <span className="font-serif font-bold text-[#202226]">CHESSVERSE3D</span>
          </button>

          <span className="w-px h-4 bg-[#d6d6d2]" />

          <div className="flex items-center gap-1.5 text-xs">
            {gameMode === 'ai' ? (
              <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#c6a45c]/15 text-[#202226] border border-[#c6a45c]/35 font-serif font-semibold text-[11px]">
                <Bot className="w-3 h-3 text-[#c6a45c]" />
                VS AI ({difficulty.toUpperCase()})
              </span>
            ) : (
              <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#666762]/10 text-[#202226] border border-[#666762]/30 font-serif font-semibold text-[11px]">
                <Users className="w-3 h-3 text-[#202226]" />
                MULTIPLAYER
              </span>
            )}

            {/* Room code pill */}
            {multiplayer.roomCode && (
              <button
                onClick={handleCopyRoomCode}
                className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white hover:bg-[#c6a45c]/10 text-[#202226] border border-[#c6a45c]/40 font-mono text-[11px] cursor-pointer"
                title="Click to copy room code"
              >
                <span>Code: {multiplayer.roomCode}</span>
                {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-[#c6a45c]" />}
              </button>
            )}
          </div>
        </div>

        {/* Turn, Check Pulse, Hint & Thinking Banner in Center */}
        <div className="flex items-center gap-2">
          {isThinking ? (
            <ThinkingIndicator difficulty={difficulty} />
          ) : isGameOver ? (
            <div className="px-3.5 py-1.5 rounded-full text-xs font-serif font-bold border border-[#c6a45c] bg-[#f7f7f4]/[0.97] text-[#202226] shadow-royal-card flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#c6a45c]" />
              <span>{isReviewingGame ? `Review Mode — ${gameResultTitle}` : gameResultTitle || 'Game Over'}</span>
            </div>
          ) : (
            <div
              className={`px-3.5 py-1.5 rounded-full text-xs font-serif font-bold border shadow-royal-card flex items-center gap-2 ${isMyTurn
                ? 'bg-[#f7f7f4]/[0.97] border-[#c6a45c] text-[#202226] shadow-glow-gold'
                : 'bg-[#f7f7f4]/[0.97] border-[#d6d6d2] text-[#666762]'
                }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${turn === 'w' ? 'bg-[#f7f7f4] border border-[#bfc1c2]' : 'bg-[#202226]'
                  }`}
              />
              <span>{isMyTurn ? 'Your Turn to Move' : "Opponent's Turn"}</span>
            </div>
          )}

          {kingInCheckSquare && !isGameOver && (
            <div className="px-3 py-1.5 rounded-full text-xs font-serif font-bold bg-red-600/95 text-white border border-red-300 shadow-lg flex items-center gap-1.5 animate-pulse">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>CHECK ({kingInCheckSquare.toUpperCase()})</span>
            </div>
          )}

          {hintMove && !isGameOver && (
            <div className="px-3 py-1.5 rounded-full text-xs font-serif font-bold bg-emerald-50/95 text-emerald-900 border border-emerald-400 shadow-royal-card flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-emerald-600" />
              <span>Best move shown:</span>
              <span className="font-mono">
                {hintMove.from} <ArrowRight className="inline w-3 h-3" /> {hintMove.to}
              </span>
              <button
                onClick={clearHint}
                className="ml-0.5 p-0.5 rounded-full hover:bg-emerald-200/70 text-emerald-700 cursor-pointer"
                title="Dismiss Hint"
                aria-label="Dismiss Hint"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {keyboardCursor && !isMobile && !isGameOver && !isReviewingGame && (
            <div className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-sky-50/95 text-sky-900 border border-sky-400 shadow-sm">
              Cursor: {keyboardCursor}
            </div>
          )}
        </div>

        {/* Quick Settings, Rules, Keys & Audio */}
        <div className="flex items-center gap-1.5 bg-[#f7f7f4]/[0.97] px-3 py-1.5 rounded-2xl border border-[#c6a45c]/35 shadow-royal-card">
          <button
            onClick={toggleSound}
            className="p-1.5 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer"
            title={soundEnabled ? 'Mute Sound' : 'Enable Sound'}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-[#c6a45c]" /> : <VolumeX className="w-4 h-4 text-[#a7a8a5]" />}
          </button>

          <button
            onClick={flipBoard}
            className="p-1.5 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer"
            title="Flip Board"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowKeyboardHelp((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer text-xs font-serif font-bold"
            title="Keyboard Navigation Shortcuts"
          >
            <Keyboard className="w-4 h-4 text-[#c6a45c]" />
            <span className="hidden xl:inline text-[11px]">KEYS</span>
          </button>

          <button
            onClick={onOpenRules}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer text-xs font-serif font-bold"
            title="Chess Rules"
          >
            <BookOpen className="w-4 h-4 text-[#c6a45c]" />
            <span className="hidden xl:inline text-[11px]">RULES</span>
          </button>

          <button
            onClick={onOpenSettings}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer text-xs font-serif font-bold"
            title="Settings & Graphics Profile"
          >
            <SettingsIcon className="w-4 h-4 text-[#666762]" />
            <span className="hidden xl:inline text-[11px]">SETTINGS</span>
          </button>
        </div>
      </header>

      {/* ============================================================== */}
      {/* TOP BAR (MOBILE & TABLET: < lg) — COMPACT, ZERO BOARD OCCLUSION */}
      {/* ============================================================== */}
      <div className="pointer-events-auto flex lg:hidden flex-col gap-1.5 w-full">
        {/* Navigation & Controls Row */}
        <div className="flex items-center justify-between gap-1 bg-[#f7f7f4]/95 px-2 sm:px-3 py-1.5 rounded-2xl border border-[#c6a45c]/35 shadow-royal-card">
          <button
            onClick={returnToMenu}
            className="flex items-center gap-1 text-xs text-[#202226] font-serif font-bold p-1 cursor-pointer shrink-0"
            title="Return to Menu"
          >
            <Home className="w-4 h-4 text-[#c6a45c]" />
            <span className="hidden min-[380px]:inline text-[11px] tracking-wide">MENU</span>
          </button>

          {/* Turn indicator */}
          <div className="flex items-center gap-1 px-2 py-0.5 sm:py-1 rounded-full bg-white/90 border border-[#c6a45c]/30 text-[10px] sm:text-[11px] font-serif font-bold whitespace-nowrap">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${turn === 'w' ? 'bg-white border border-[#999]' : 'bg-[#202226]'
                }`}
            />
            <span className={isMyTurn ? 'text-[#c6a45c]' : 'text-[#666762]'}>
              {isThinking ? 'Thinking...' : isMyTurn ? 'Your Turn' : 'AI Turn'}
            </span>
          </div>

          {/* Quick Action Icons with 1-tap Camera Reset, Rules & Settings */}
          <div className="flex items-center gap-0.5 min-[360px]:gap-1 shrink-0">
            <button
              onClick={() => {
                setCameraPreset('front');
                soundManager.playClick();
              }}
              className="p-1 min-[360px]:p-1.5 rounded-lg bg-white border border-[#d6d6d2] text-[#202226] active:scale-95 cursor-pointer h-8 w-8 min-[380px]:h-9 min-[380px]:w-9 flex items-center justify-center"
              title="Reset Camera to Front View"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#c6a45c]" />
            </button>

            <button
              onClick={() => setShowMobileCamera(true)}
              className="p-1 min-[360px]:p-1.5 rounded-lg bg-white border border-[#d6d6d2] text-[#202226] active:scale-95 cursor-pointer h-8 w-8 min-[380px]:h-9 min-[380px]:w-9 flex items-center justify-center"
              title="Camera View Options"
            >
              <Camera className="w-3.5 h-3.5 text-[#c6a45c]" />
            </button>

            <button
              onClick={() => {
                soundManager.playClick();
                onOpenRules();
              }}
              className="p-1 min-[360px]:p-1.5 rounded-lg bg-white border border-[#c6a45c]/40 text-[#202226] active:scale-95 cursor-pointer h-8 w-8 min-[380px]:h-9 min-[380px]:w-9 flex items-center justify-center"
              title="Chess Rules"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#c6a45c]" />
            </button>

            <button
              onClick={toggleSound}
              className="p-1 min-[360px]:p-1.5 rounded-lg bg-white border border-[#d6d6d2] text-[#202226] active:scale-95 cursor-pointer h-8 w-8 min-[380px]:h-9 min-[380px]:w-9 flex items-center justify-center"
              title={soundEnabled ? 'Mute' : 'Unmute'}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#c6a45c]" /> : <VolumeX className="w-3.5 h-3.5 text-[#a7a8a5]" />}
            </button>

            <button
              onClick={() => {
                soundManager.playClick();
                onOpenSettings();
              }}
              className="p-1 min-[360px]:p-1.5 rounded-lg bg-white border border-[#d6d6d2] text-[#202226] active:scale-95 cursor-pointer h-8 w-8 min-[380px]:h-9 min-[380px]:w-9 flex items-center justify-center"
              title="Settings & Graphics"
            >
              <SettingsIcon className="w-3.5 h-3.5 text-[#666762]" />
            </button>
          </div>
        </div>

        {/* Opponent Mobile Player Bar */}
        <div className="flex items-center justify-between gap-2 bg-[#f7f7f4]/95 px-3 py-1.5 rounded-xl border border-[#c6a45c]/25 shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-3 h-3 rounded-full shrink-0 border ${playerColor === 'w' ? 'bg-[#202226] border-black' : 'bg-white border-[#ccc]'
                }`}
            />
            <span className="font-serif font-bold text-xs text-[#202226] truncate">
              {opponentName}
            </span>
            <div className="scale-75 origin-left">
              <CapturedPieces
                captured={playerColor === 'w' ? capturedBlack : capturedWhite}
                advantage={playerColor === 'w' ? (materialAdvantage < 0 ? Math.abs(materialAdvantage) : 0) : (materialAdvantage > 0 ? materialAdvantage : 0)}
              />
            </div>
          </div>

          <div className="shrink-0 scale-90 origin-right">
            <GameClock
              color={playerColor === 'w' ? 'b' : 'w'}
              isActive={turn !== playerColor}
              playerName=""
            />
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* DESKTOP MIDDLE WORKSPACE (PLAYERS & PANELS) */}
      {/* ============================================================== */}
      <div className="pointer-events-none hidden lg:flex items-start justify-between w-full mt-2 mb-auto px-1 xl:px-3 gap-4">
        {/* Left Player Cards / Clocks */}
        <div className="pointer-events-auto flex flex-col gap-3 w-52 xl:w-60 shrink-0">
          {/* Opponent Card (Top) */}
          <div className="bg-[#f7f7f4]/[0.97] border border-[#c6a45c]/35 rounded-2xl p-3 shadow-royal-card">
            <GameClock
              color={playerColor === 'w' ? 'b' : 'w'}
              isActive={turn !== playerColor}
              playerName={opponentName}
            />
            <div className="mt-2">
              <CapturedPieces
                captured={playerColor === 'w' ? capturedBlack : capturedWhite}
                advantage={playerColor === 'w' ? (materialAdvantage < 0 ? Math.abs(materialAdvantage) : 0) : (materialAdvantage > 0 ? materialAdvantage : 0)}
              />
            </div>
          </div>

          {/* User Player Card (Bottom) */}
          <div className="bg-[#f7f7f4]/[0.97] border border-[#c6a45c]/35 rounded-2xl p-3 shadow-royal-card">
            <GameClock
              color={playerColor}
              isActive={turn === playerColor}
              playerName="You"
            />
            <div className="mt-2">
              <CapturedPieces
                captured={playerColor === 'w' ? capturedWhite : capturedBlack}
                advantage={playerColor === 'w' ? (materialAdvantage > 0 ? materialAdvantage : 0) : (materialAdvantage < 0 ? Math.abs(materialAdvantage) : 0)}
              />
            </div>
          </div>

          {/* Multiplayer Opponent Disconnect Notice */}
          {multiplayer.opponentDisconnected && (
            <div className="bg-red-50 border border-red-300 rounded-xl p-2.5 text-xs text-red-800 animate-pulse text-center font-semibold">
              Opponent disconnected! Waiting {multiplayer.gracePeriod || 60}s for reconnection...
            </div>
          )}

          {/* Multiplayer Draw Offer Alert */}
          {multiplayer.drawOffered && (
            <div className="bg-[#f7f7f4] border-2 border-[#c6a45c] rounded-2xl p-3.5 text-xs text-[#202226] shadow-xl">
              <p className="font-serif font-bold mb-2 text-[#202226]">Opponent has offered a draw.</p>
              <div className="flex gap-2">
                <button
                  onClick={acceptDraw}
                  className="flex-1 py-1.5 bg-[#c6a45c] hover:bg-[#b5934a] rounded-lg text-white font-bold cursor-pointer transition-colors"
                >
                  Accept
                </button>
                <button
                  onClick={rejectDraw}
                  className="flex-1 py-1.5 bg-gray-200 hover:bg-gray-300 rounded-lg text-[#202226] font-semibold cursor-pointer transition-colors"
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Move History, Review Analysis, Camera Presets & Compact Tactical Overlay */}
        <div
          className={`pointer-events-auto flex flex-col gap-2 shrink-0 max-h-[calc(100vh-148px)] overflow-y-auto ${isReviewingGame ? 'w-64 xl:w-72' : 'w-56 xl:w-64'
            }`}
        >
          {isReviewingGame && <CheckmateReviewPanel compact />}
          <MoveHistory />

          {/* Camera View Presets */}
          <div className="bg-[#f7f7f4]/[0.97] border border-[#c6a45c]/35 rounded-2xl p-2 shadow-royal-card text-[#202226]">
            <div className="flex items-center gap-1.5 text-xs text-[#666762] font-serif font-bold mb-1.5 px-1">
              <Camera className="w-3.5 h-3.5 text-[#c6a45c]" />
              <span>Camera Views</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {cameraButtons.map((btn) => (
                <button
                  key={btn.preset}
                  onClick={() => setCameraPreset(btn.preset)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${cameraPreset === btn.preset
                    ? 'bg-[#c6a45c] text-white font-bold shadow-sm'
                    : 'bg-white hover:bg-[#c6a45c]/10 text-[#202226] border border-[#d6d6d2]'
                    }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2D Tactical Overlay — Positioned directly below Camera Views */}
          <div className="flex flex-col items-end gap-1 w-full">
            {showTacticalOverlay ? (
              <div className="w-[172px] xl:w-[186px] flex flex-col items-stretch">
                <TacticalBoardOverlay />
                <button
                  onClick={() => setShowTacticalOverlay(false)}
                  className="mt-1 w-full py-1 px-2.5 rounded-xl bg-[#f7f7f4]/[0.92] border border-[#c6a45c]/35 text-center text-[10px] font-serif font-semibold text-[#666762] hover:text-[#202226] hover:bg-[#f7f7f4] shadow-sm cursor-pointer transition-colors"
                >
                  Hide Tactical Overlay
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowTacticalOverlay(true)}
                className="w-[172px] xl:w-[186px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#f7f7f4]/[0.92] border border-[#c6a45c]/35 text-[11px] font-serif font-bold text-[#202226] shadow-sm cursor-pointer hover:bg-[#f7f7f4]"
              >
                <Compass className="w-3.5 h-3.5 text-[#c6a45c]" />
                <span>Show Tactical Overlay</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* BOTTOM ACTION BAR (DESKTOP: lg+) */}
      {/* ============================================================== */}
      <footer className="pointer-events-auto hidden lg:flex items-center justify-between w-full px-3 xl:px-4 gap-2 bg-[#f7f7f4]/[0.97] py-2.5 rounded-2xl border border-[#c6a45c]/35 shadow-royal-card text-xs">
        {/* Left Side Game Actions */}
        <div className="flex items-center gap-2">
          {gameMode === 'ai' && (
            <button
              onClick={() => (hintMove ? clearHint() : requestHint())}
              disabled={
                !isMyTurn ||
                isThinking ||
                isHintLoading ||
                isGameOver ||
                isReviewingGame ||
                (historyIndex !== -1 && historyIndex < history.length - 1)
              }
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-medium transition-all cursor-pointer active:scale-95 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed ${hintMove
                ? 'bg-emerald-50 border-emerald-400 text-emerald-900 hover:bg-emerald-100'
                : 'bg-white hover:bg-[#c6a45c]/10 border-[#d6d6d2] text-[#202226]'
                }`}
              title={`Ask Stockfish for the best move — ${hintsRemaining} remaining (Shortcut: H)`}
              aria-label={
                isHintLoading
                  ? 'Analyzing best move'
                  : hintMove
                    ? `Hint active: ${hintMove.from} to ${hintMove.to}, ${hintsRemaining} remaining`
                    : `Hint (${hintsRemaining} remaining)`
              }
            >
              {isHintLoading ? (
                <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin" />
              ) : (
                <Lightbulb className={`w-3.5 h-3.5 ${hintMove ? 'text-emerald-600' : 'text-[#c6a45c]'}`} />
              )}
              <span>{isHintLoading ? 'Analyzing...' : hintMove ? `Hint: ${hintMove.from}→${hintMove.to}` : 'Hint'}</span>
              <span
                className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none ${hintsRemaining === 0
                  ? 'bg-red-100 text-red-600'
                  : hintMove
                    ? 'bg-emerald-200/80 text-emerald-900'
                    : 'bg-[#c6a45c]/15 text-[#7c6125]'
                  }`}
              >
                {hintsRemaining}
              </span>
            </button>
          )}

          <button
            onClick={offerDraw}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-[#c6a45c]/10 border border-[#d6d6d2] text-[#202226] font-medium transition-all cursor-pointer active:scale-95 shadow-sm"
            title="Offer Draw"
          >
            <Handshake className="w-3.5 h-3.5 text-[#c6a45c]" />
            <span>Offer Draw</span>
          </button>

          <button
            onClick={() => setShowResignConfirm(true)}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-medium transition-all cursor-pointer active:scale-95 shadow-sm"
            title="Resign Game"
          >
            <Flag className="w-3.5 h-3.5 text-red-500" />
            <span>Resign</span>
          </button>
        </div>

        {/* Right Side Options */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowNewGameConfirm(true)}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#c6a45c] hover:bg-[#b5934a] text-white font-serif font-bold transition-all cursor-pointer active:scale-95 shadow-glow-gold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>New Game</span>
          </button>
        </div>
      </footer>

      {/* ============================================================== */}
      {/* BOTTOM ACTION BAR (MOBILE & TABLET: < lg) — COMPACT, USER CLOCK + ACTIONS */}
      {/* ============================================================== */}
      <footer className="pointer-events-auto flex lg:hidden flex-col gap-1.5 w-full">
        {/* Compact Checkmate Review Navigation Bar on Mobile when Inspecting Finished Game */}
        {isReviewingGame && history.length > 0 && (
          <div className="flex items-center justify-between gap-1.5 bg-[#202226]/95 text-[#f7f7f4] px-2.5 py-1.5 rounded-xl border border-[#c6a45c]/50 shadow-royal-card text-[11px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => activeReviewIdx > 0 && setHistoryIndex(activeReviewIdx - 1)}
                disabled={activeReviewIdx <= 0}
                className="p-1 rounded-lg bg-white/10 disabled:opacity-35 cursor-pointer"
                title="Previous Move"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono px-1 text-[10px]">
                {activeReviewIdx + 1}/{history.length}
              </span>
              <button
                type="button"
                onClick={() =>
                  activeReviewIdx < history.length - 1
                    ? setHistoryIndex(activeReviewIdx + 1)
                    : setHistoryIndex(-1)
                }
                disabled={activeReviewIdx >= history.length - 1}
                className="p-1 rounded-lg bg-white/10 disabled:opacity-35 cursor-pointer"
                title="Next Move"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              {reviewSummary?.decisiveMistakeIndex !== null && reviewSummary?.decisiveMistakeIndex !== undefined && (
                <button
                  type="button"
                  onClick={() => setHistoryIndex(reviewSummary.decisiveMistakeIndex!)}
                  className="px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold text-[10px] cursor-pointer"
                >
                  Mistake
                </button>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowMobileHistory(true)}
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#c6a45c]/25 border border-[#c6a45c]/50 text-[#f7f7f4] font-bold text-[10px] cursor-pointer"
              >
                <Search className="w-3 h-3 text-[#c6a45c]" />
                <span>Why?</span>
              </button>
              <button
                type="button"
                onClick={exitReviewMode}
                className="px-2 py-1 rounded-lg bg-[#c6a45c] text-white font-bold text-[10px] cursor-pointer"
              >
                Results
              </button>
            </div>
          </div>
        )}

        {/* User Mobile Player Bar */}
        <div className="flex items-center justify-between gap-2 bg-[#f7f7f4]/95 px-3 py-1.5 rounded-xl border border-[#c6a45c]/35 shadow-royal-card">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-3 h-3 rounded-full shrink-0 border ${playerColor === 'w' ? 'bg-white border-[#ccc]' : 'bg-[#202226] border-black'
                }`}
            />
            <span className="font-serif font-bold text-xs text-[#202226]">
              You ({playerColor === 'w' ? 'White' : 'Black'})
            </span>
            <div className="scale-75 origin-left">
              <CapturedPieces
                captured={playerColor === 'w' ? capturedWhite : capturedBlack}
                advantage={playerColor === 'w' ? (materialAdvantage > 0 ? materialAdvantage : 0) : (materialAdvantage < 0 ? Math.abs(materialAdvantage) : 0)}
              />
            </div>
          </div>

          <div className="shrink-0 scale-90 origin-right">
            <GameClock
              color={playerColor}
              isActive={turn === playerColor}
              playerName=""
            />
          </div>
        </div>

        {/* Mobile Check / Hint Compact Pill */}
        {((kingInCheckSquare && !isGameOver) || (hintMove && !isGameOver)) && (
          <div className="flex items-center justify-center gap-1.5">
            {kingInCheckSquare && !isGameOver && (
              <span className="px-2.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-serif font-bold animate-pulse shadow">
                CHECK ({kingInCheckSquare.toUpperCase()})
              </span>
            )}
            {hintMove && !isGameOver && (
              <button
                onClick={clearHint}
                className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-400 text-emerald-900 text-[10px] font-bold shadow cursor-pointer"
                title="Dismiss Hint"
              >
                <Lightbulb className="w-3 h-3 text-emerald-600" />
                <span>Best move shown:</span>
                <span className="font-mono">{hintMove.from}→{hintMove.to}</span>
                <X className="w-3 h-3 text-emerald-700" />
              </button>
            )}
          </div>
        )}

        {/* Bottom Actions Row (min 44px touch targets) */}
        <div className="flex items-center justify-between gap-1.5 bg-[#f7f7f4]/95 px-2 py-1.5 rounded-2xl border border-[#c6a45c]/35 shadow-royal-card">
          <div className="flex items-center gap-1">
            {gameMode === 'ai' && (
              <button
                onClick={() => (hintMove ? clearHint() : requestHint())}
                disabled={
                  !isMyTurn ||
                  isThinking ||
                  isHintLoading ||
                  isGameOver ||
                  isReviewingGame ||
                  (historyIndex !== -1 && historyIndex < history.length - 1)
                }
                className={`flex items-center justify-center gap-1 min-w-[44px] h-10 px-2.5 rounded-xl border font-medium text-xs cursor-pointer disabled:opacity-40 ${hintMove
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                  : 'bg-white active:bg-gray-100 border-[#d6d6d2] text-[#202226]'
                  }`}
                title={`Hint — ${hintsRemaining} remaining`}
                aria-label={`Hint (${hintsRemaining} remaining)`}
              >
                {isHintLoading ? (
                  <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                ) : (
                  <Lightbulb className={`w-4 h-4 ${hintMove ? 'text-emerald-600' : 'text-[#c6a45c]'}`} />
                )}
                <span
                  className={`text-[11px] font-mono font-bold leading-none ${hintsRemaining === 0 ? 'text-red-600' : hintMove ? 'text-emerald-800' : 'text-[#666762]'
                    }`}
                >
                  {hintsRemaining}
                </span>
              </button>
            )}

            <button
              onClick={() => setShowMobileHistory(true)}
              className="flex items-center justify-center min-w-[40px] h-10 px-2.5 rounded-xl bg-white active:bg-gray-100 border border-[#d6d6d2] text-[#202226] font-medium text-xs cursor-pointer"
              title="Move History"
            >
              <History className="w-4 h-4 text-[#666762]" />
            </button>

            <button
              onClick={offerDraw}
              className="flex items-center justify-center min-w-[40px] h-10 px-2 rounded-xl bg-white active:bg-gray-100 border border-[#d6d6d2] text-[#202226] font-medium text-xs cursor-pointer"
              title="Offer Draw"
            >
              <Handshake className="w-4 h-4 text-[#666762]" />
            </button>

            <button
              onClick={() => setShowResignConfirm(true)}
              className="flex items-center justify-center min-w-[40px] h-10 px-2 rounded-xl bg-red-50 active:bg-red-100 border border-red-200 text-red-700 font-medium text-xs cursor-pointer"
              title="Resign"
            >
              <Flag className="w-4 h-4 text-red-500" />
            </button>
          </div>

          <button
            onClick={() => setShowNewGameConfirm(true)}
            className="flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-[#c6a45c] active:bg-[#b5934a] text-white font-serif font-bold text-xs uppercase tracking-wider cursor-pointer shadow-glow-gold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>New Game</span>
          </button>
        </div>
      </footer>

      {/* ============================================================== */}
      {/* MOBILE CAMERA VIEWS DRAWER */}
      {/* ============================================================== */}
      {showMobileCamera && (
        <div className="pointer-events-auto lg:hidden fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm p-3 pb-[max(1rem,env(safe-area-inset-bottom))] animate-fade-in">
          <div className="w-full max-w-sm bg-[#f7f7f4] border border-[#c6a45c]/50 rounded-3xl p-5 shadow-2xl text-[#202226]">
            <div className="flex items-center justify-between pb-3 border-b border-[#c6a45c]/20 mb-3">
              <div className="flex items-center gap-1.5 font-serif font-bold text-sm text-[#202226]">
                <Camera className="w-4 h-4 text-[#c6a45c]" />
                <span>CHOOSE CAMERA VIEW</span>
              </div>
              <button
                onClick={() => setShowMobileCamera(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#666762] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {cameraButtons.map((btn) => (
                <button
                  key={btn.preset}
                  onClick={() => {
                    setCameraPreset(btn.preset);
                    soundManager.playClick();
                    setShowMobileCamera(false);
                  }}
                  className={`h-11 rounded-xl text-xs font-serif font-bold transition-all cursor-pointer flex items-center justify-center ${cameraPreset === btn.preset
                    ? 'bg-[#c6a45c] text-white shadow-glow-gold'
                    : 'bg-white border border-[#d6d6d2] text-[#202226] active:bg-[#c6a45c]/10'
                    }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {/* Direct Reset View Button */}
            <button
              onClick={() => {
                setCameraPreset('front');
                soundManager.playClick();
                setShowMobileCamera(false);
              }}
              className="w-full mt-3 py-2.5 rounded-xl bg-white active:bg-[#c6a45c]/10 border border-[#c6a45c]/50 text-[#202226] font-serif font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#c6a45c]" />
              <span>Reset to Default View</span>
            </button>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MOBILE MOVE HISTORY DRAWER */}
      {/* ============================================================== */}
      {showMobileHistory && (
        <div className="pointer-events-auto lg:hidden fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-sm bg-[#f7f7f4] border border-[#c6a45c]/50 rounded-3xl p-5 shadow-2xl text-[#202226] max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#c6a45c]/20 mb-3">
              <div className="flex items-center gap-1.5 font-serif font-bold text-sm text-[#202226]">
                <History className="w-4 h-4 text-[#c6a45c]" />
                <span>NOTATION & MOVES</span>
              </div>
              <button
                onClick={() => setShowMobileHistory(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#666762] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3">
              {isReviewingGame && <CheckmateReviewPanel compact />}
              <MoveHistory />
            </div>
          </div>
        </div>
      )}

      {/* ================= RESIGN CONFIRMATION MODAL ================= */}
      {showResignConfirm && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-[#f7f7f4] border border-[#c6a45c]/40 rounded-3xl p-6 shadow-2xl text-center text-[#202226]">
            <Flag className="w-10 h-10 text-red-500 mx-auto mb-3" />
            <h3 className="text-base font-serif font-bold text-[#202226] mb-1">Resign Game?</h3>
            <p className="text-xs text-[#666762] mb-5">
              Are you sure you want to surrender this match to your opponent?
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setShowResignConfirm(false)}
                className="flex-1 h-11 rounded-xl bg-white active:bg-gray-100 text-[#202226] border border-[#d6d6d2] text-xs font-semibold cursor-pointer"
              >
                Continue Playing
              </button>
              <button
                onClick={() => {
                  setShowResignConfirm(false);
                  resign();
                }}
                className="flex-1 h-11 rounded-xl bg-red-600 active:bg-red-500 text-white text-xs font-bold cursor-pointer"
              >
                Yes, Resign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= NEW GAME CONFIRMATION MODAL ================= */}
      {showNewGameConfirm && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-[#f7f7f4] border border-[#c6a45c]/40 rounded-3xl p-6 shadow-2xl text-center text-[#202226]">
            <RefreshCw className="w-10 h-10 text-[#c6a45c] mx-auto mb-3" />
            <h3 className="text-base font-serif font-bold text-[#202226] mb-1">Start New Match?</h3>
            <p className="text-xs text-[#666762] mb-5">
              Reset the current game board and commence a fresh match?
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setShowNewGameConfirm(false)}
                className="flex-1 h-11 rounded-xl bg-white active:bg-gray-100 text-[#202226] border border-[#d6d6d2] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowNewGameConfirm(false);
                  resetGame();
                }}
                className="flex-1 h-11 rounded-xl bg-[#c6a45c] active:bg-[#b5934a] text-white text-xs font-serif font-bold cursor-pointer"
              >
                Restart Game
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ================= KEYBOARD SHORTCUTS MODAL (DESKTOP) ================= */}
      {showKeyboardHelp && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowKeyboardHelp(false);
          }}
          className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
        >
          <div className="w-full max-w-md bg-[#f7f7f4] border border-[#c6a45c]/40 rounded-3xl p-6 shadow-2xl text-[#202226]">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[#c6a45c]/25">
              <div className="flex items-center gap-2">
                <Keyboard className="w-5 h-5 text-[#c6a45c]" />
                <h3 className="text-base font-serif font-bold tracking-wide">KEYBOARD CONTROLS</h3>
              </div>
              <button
                onClick={() => setShowKeyboardHelp(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#666762] cursor-pointer"
                aria-label="Close Keyboard Controls"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#d6d6d2]">
                <span className="text-[#666762]">Move 64-square board cursor</span>
                <kbd className="px-2 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] font-mono font-bold text-[11px]">
                  ↑ ↓ ← →
                </kbd>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#d6d6d2]">
                <span className="text-[#666762]">Select piece or play move on cursor</span>
                <kbd className="px-2 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] font-mono font-bold text-[11px]">
                  Space / Enter
                </kbd>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#d6d6d2]">
                <span className="text-[#666762]">Deselect, clear hint, or hide cursor</span>
                <kbd className="px-2 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] font-mono font-bold text-[11px]">
                  Esc
                </kbd>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#d6d6d2]">
                <span className="text-[#666762]">Request Stockfish Hint (VS AI)</span>
                <kbd className="px-2 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] font-mono font-bold text-[11px]">
                  H
                </kbd>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#d6d6d2]">
                <span className="text-[#666762]">Pawn Promotion quick pick</span>
                <kbd className="px-2 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] font-mono font-bold text-[11px]">
                  Q / R / B / N
                </kbd>
              </div>
            </div>

            <p className="mt-4 text-[11px] text-[#a7a8a5] text-center">
              Desktop only — automatically paused while typing in inputs.
            </p>
          </div>
        </div>
      )}

      {/* ================= OUT OF HINTS TOAST ================= */}
      {hintOutToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#202226] text-[#f7f7f4] border border-[#c6a45c]/60 shadow-2xl text-xs font-serif font-bold flex items-center gap-2"
        >
          <Lightbulb className="w-3.5 h-3.5 text-[#c6a45c]" />
          <span>No more hints left</span>
        </div>
      )}
    </div>
  );
};
