/**
 * Entry point of the search index process (an Electron utility process started by SearchService).
 * It owns the SQLite index so reading thousands of folders never slows the window or the main process,
 * and the main process gives it a lower CPU priority.
 */
import { rmSync } from 'node:fs';
import { setPosixPaths } from '@shared/osPath';
import { FileScanner } from './scanner';
import { SearchIndex } from './indexDb';
import type { FromIndexer, ToIndexer } from './protocol';

setPosixPaths(process.platform !== 'win32');
// Electron's fs treats .asar files as folders and keeps them open while looking inside: the indexer must see
// them as plain files, or it locks other Electron apps' files (and lists their insides as search results).
process.noAsar = true;

const port = process.parentPort;
const send = (m: FromIndexer) => port.postMessage(m);
const log = (level: 'info' | 'warn' | 'error', message: string) => send({ t: 'log', level, message });

const dbFile = process.argv.find((a) => a.startsWith('--index-db='))?.slice('--index-db='.length);
if (!dbFile) throw new Error('search index process started without --index-db');

function openIndex(file: string): SearchIndex {
  try {
    return new SearchIndex(file);
  } catch (err) {
    // the index can always be rebuilt: start a fresh one rather than failing
    log('warn', `search index unreadable, starting a new one: ${String(err)}`);
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
    return new SearchIndex(file);
  }
}

const db = openIndex(dbFile);
let everything = false;
const scanner = new FileScanner(db, (status) => send({ t: 'status', status }), log, () => everything);

port.on('message', (e: Electron.MessageEvent) => {
  const m = e.data as ToIndexer;
  try {
    switch (m.t) {
      case 'config':
        everything = m.everything;
        db.useWorkspace(m.workspaceId);
        scanner.configure(m.scan);
        break;
      case 'syncBoards': {
        const have = db.boardStamps();
        const live = new Set(m.boards.map((b) => b.id));
        for (const id of have.keys()) if (!live.has(id)) db.removeBoard(id);
        const ids = m.boards.filter((b) => have.get(b.id) !== b.updatedAt).map((b) => b.id);
        if (ids.length) send({ t: 'needBoards', ids });
        break;
      }
      case 'board':
        db.replaceBoard(m.id, m.title, m.updatedAt, m.cards);
        break;
      case 'query': {
        let data;
        if (m.kind === 'cards') data = db.searchCards(m.text, m.limit);
        else if (m.kind === 'boards') data = db.searchBoards(m.text, m.limit);
        else data = db.searchFiles(m.query, { withText: m.withText });
        send({ t: 'result', id: m.id, data });
        break;
      }
      case 'pause':
        scanner.pause();
        break;
      case 'resume':
        scanner.resume();
        break;
      case 'rescan':
        scanner.rescan(m.full);
        break;
      case 'stop':
        scanner.stop();
        db.close();
        process.exit(0);
    }
  } catch (err) {
    if (m.t === 'query') send({ t: 'error', id: m.id, message: String(err) });
    else log('error', `search index: ${m.t} failed: ${String(err)}`);
  }
});

send({ t: 'ready' });
