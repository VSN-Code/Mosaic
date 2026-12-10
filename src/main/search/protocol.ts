/** Messages between the main process and the search index process. */
import type { BoardHit, CardHit, CardText, FileHit, FileQuery, IndexStatus } from '@shared/search';
import type { ScanConfig } from './scanner';

export interface BoardStamp {
  id: string;
  updatedAt: string;
}

export type ToIndexer =
  | { t: 'config'; workspaceId: string; scan: ScanConfig; everything: boolean }
  /** All boards that exist now; the index answers with the ones it needs (new or changed). */
  | { t: 'syncBoards'; boards: BoardStamp[] }
  | { t: 'board'; id: string; title: string; updatedAt: string; cards: CardText[] }
  | { t: 'query'; id: number; kind: 'cards'; text: string; limit: number }
  | { t: 'query'; id: number; kind: 'boards'; text: string; limit: number }
  | { t: 'query'; id: number; kind: 'files'; query: FileQuery; withText: boolean }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'rescan'; full: boolean }
  | { t: 'stop' };

export type FromIndexer =
  | { t: 'ready' }
  | { t: 'needBoards'; ids: string[] }
  | { t: 'result'; id: number; data: CardHit[] | BoardHit[] | FileHit[] }
  | { t: 'error'; id: number; message: string }
  | { t: 'status'; status: IndexStatus }
  | { t: 'log'; level: 'info' | 'warn' | 'error'; message: string };
