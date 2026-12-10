import { memo, useState } from 'react';
import type { BoardElement, CoverRef } from '@shared/model';
import { assetUrl } from '@shared/api';
import { useBoardStore } from '../store/boardStore';
import { openBoard, renameBoard } from '../actions';
import { useIndex } from '../store/indexStore';
import { ProgressBar } from '../panels/DuePanels';

const TILE_COLORS = ['#5b6cff', '#e0705a', '#3fae8c', '#c4892c', '#a35bd6', '#3c97c9', '#d1557f', '#6f8a3b'];
function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length]!;
}

export const BoardBody = memo(function BoardBody({ el }: { el: BoardElement }) {
  const boardId = el.content.boardId as string | undefined;
  const summary = useBoardStore((s) => (boardId ? s.summaries[boardId] : undefined));
  const [renaming, setRenaming] = useState(false);
  const title = summary?.title ?? 'Missing board';
  const color = (el.content.color as string | null) ?? (boardId ? colorFor(boardId) : '#555');
  const icon = summary?.icon ?? title.trim().charAt(0).toUpperCase() ?? '?';
  const cover = (el.content.cover as CoverRef | null | undefined) ?? null;
  const progress = useIndex((s) => (boardId ? s.progress[boardId] : undefined));

  return (
    <div
      className={`board-card ${summary ? '' : 'missing'}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (boardId && summary) void openBoard(boardId);
      }}
    >
      {cover ? (
        <div className="board-tile has-cover" aria-hidden>
          <img src={assetUrl(cover.asset)} alt="" draggable={false} style={{ objectFit: cover.fit }} />
        </div>
      ) : (
        <div className="board-tile" style={{ background: color }} aria-hidden>
          <span>{icon}</span>
        </div>
      )}
      {renaming ? (
        <input
          className="board-title-input"
          autoFocus
          defaultValue={title}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(false);
            e.stopPropagation();
          }}
          onBlur={(e) => {
            setRenaming(false);
            if (boardId && e.target.value.trim() !== title) void renameBoard(boardId, e.target.value);
          }}
          aria-label="Board name"
        />
      ) : (
        <div
          className="board-title"
          title="Double-click the name to rename"
          onDoubleClick={(e) => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          {title}
        </div>
      )}
      {progress && progress.total > 0 && (
        <div className="board-progress" data-testid="board-progress" title={`${progress.done} of ${progress.total} done`}>
          <ProgressBar done={progress.done} total={progress.total} compact />
          <span>{progress.done}/{progress.total}</span>
        </div>
      )}
    </div>
  );
});
