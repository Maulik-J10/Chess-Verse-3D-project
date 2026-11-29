import React, { useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { PieceType } from '../chess/types';
import { ArrowRight, X } from 'lucide-react';

const PROMOTION_GLYPHS: Record<'w' | 'b', Record<'q' | 'r' | 'b' | 'n', string>> = {
  w: { q: '♕', r: '♖', b: '♗', n: '♘' },
  b: { q: '♛', r: '♜', b: '♝', n: '♞' },
};

export const PawnPromotionModal: React.FC = () => {
  const promotionPending = useGameStore((s) => s.promotionPending);
  const turn = useGameStore((s) => s.turn);
  const isMobile = useGameStore((s) => s.isMobile);
  const executePromotion = useGameStore((s) => s.executePromotion);
  const cancelPromotion = useGameStore((s) => s.cancelPromotion);

  // Desktop keyboard shortcuts inside PawnPromotionModal: Q/1, R/2, B/3, N/4, Esc
  useEffect(() => {
    if (!promotionPending) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'escape') {
        e.preventDefault();
        cancelPromotion();
      } else if (key === 'q' || key === '1') {
        e.preventDefault();
        executePromotion('q');
      } else if (key === 'r' || key === '2') {
        e.preventDefault();
        executePromotion('r');
      } else if (key === 'b' || key === '3') {
        e.preventDefault();
        executePromotion('b');
      } else if (key === 'n' || key === '4') {
        e.preventDefault();
        executePromotion('n');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [promotionPending, executePromotion, cancelPromotion]);

  if (!promotionPending) return null;

  const pieces: {
    type: 'q' | 'r' | 'b' | 'n';
    name: string;
    desc: string;
    value: string;
    shortcut: string;
    recommended?: boolean;
  }[] = [
    { type: 'q', name: 'Queen', desc: 'Diagonal & Straight', value: '9 pts', shortcut: 'Q / 1', recommended: true },
    { type: 'r', name: 'Rook', desc: 'Straight Lines', value: '5 pts', shortcut: 'R / 2' },
    { type: 'b', name: 'Bishop', desc: 'Diagonals', value: '3 pts', shortcut: 'B / 3' },
    { type: 'n', name: 'Knight', desc: 'L-Shape Leap', value: '3 pts', shortcut: 'N / 4' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="promotion-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) cancelPromotion();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in p-3 sm:p-4"
    >
      <div className="relative w-full max-w-md bg-[#f7f7f4] border border-[#c6a45c]/50 rounded-3xl p-5 sm:p-7 shadow-2xl text-center text-[#202226] max-h-[90dvh] overflow-y-auto">
        <button
          type="button"
          onClick={cancelPromotion}
          aria-label="Cancel Promotion"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-[#666762] hover:text-[#202226] hover:bg-black/5 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#c6a45c]/15 border border-[#c6a45c]/35 text-[11px] font-mono font-bold text-[#9a7322] mb-2">
          <span>{promotionPending.from}</span>
          <ArrowRight className="w-3 h-3" />
          <span>{promotionPending.to}</span>
        </div>

        <h3 id="promotion-modal-title" className="text-xl font-serif font-bold text-[#202226] tracking-wider mb-1">
          PAWN PROMOTION
        </h3>
        <p className="text-xs text-[#666762] mb-5">
          Choose which {turn === 'w' ? 'White' : 'Black'} piece to promote your pawn to:
        </p>

        <div className="grid grid-cols-2 gap-3 mb-5">
          {pieces.map((p) => (
            <button
              key={p.type}
              type="button"
              autoFocus={p.recommended}
              onClick={() => executePromotion(p.type as PieceType)}
              className={`relative flex flex-col items-center justify-center p-4 rounded-2xl border transition-all duration-200 group active:scale-95 cursor-pointer shadow-sm focus:outline-none focus:ring-2 focus:ring-[#c6a45c] ${
                p.recommended
                  ? 'bg-white border-[#c6a45c]/70 hover:border-[#c6a45c] hover:bg-[#c6a45c]/5'
                  : 'bg-white border-[#d6d6d2] hover:border-[#c6a45c] hover:bg-[#c6a45c]/5'
              }`}
            >
              {p.recommended && (
                <span className="absolute top-2 left-2.5 px-1.5 py-0.5 rounded-full bg-[#c6a45c]/15 text-[#9a7322] text-[9px] font-serif font-bold uppercase tracking-wider">
                  Best
                </span>
              )}
              {!isMobile && (
                <kbd className="absolute top-2 right-2.5 px-1.5 py-0.5 rounded bg-[#eeede8] border border-[#d6d6d2] text-[9px] font-mono text-[#666762]">
                  {p.shortcut}
                </kbd>
              )}

              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center mb-2 group-hover:scale-110 transition-transform text-4xl leading-none border ${
                  turn === 'w'
                    ? 'bg-[#202226] text-[#f7f7f4] border-[#c6a45c]/50'
                    : 'bg-[#eeede8] text-[#202226] border-[#d6d6d2]'
                }`}
              >
                {PROMOTION_GLYPHS[turn][p.type]}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-serif font-bold text-sm text-[#202226] group-hover:text-[#c6a45c]">
                  {p.name}
                </span>
                <span className="text-[10px] font-mono text-[#a7a8a5]">{p.value}</span>
              </div>
              <span className="text-[11px] text-[#a7a8a5] mt-0.5">{p.desc}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={cancelPromotion}
          className="w-full py-2.5 rounded-xl bg-white hover:bg-gray-100 border border-[#d6d6d2] text-xs font-serif font-bold text-[#666762] hover:text-[#202226] transition-colors uppercase tracking-wider cursor-pointer min-h-[44px]"
        >
          Cancel Move {!isMobile ? '(Esc)' : ''}
        </button>
      </div>
    </div>
  );
};
