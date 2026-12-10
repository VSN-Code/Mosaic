import { describe, expect, it } from 'vitest';
import {
  boardFacts, buildSnapshot, cardHref, boardHref, daysUntil, dueBucket, dueMoment, dueNow, extractDues, extractLinks,
  formatDue, ownProgress, parseInternalHref, reminderKey, type DueEntry
} from '@shared/boardIndex';
import { addElements, makeElement } from '@shared/boardOps';
import type { Board, BoardElement } from '@shared/model';
import { newBoard } from '../../src/main/workspaceStore';

function add(b: Board, input: Parameters<typeof makeElement>[1], extra: Partial<BoardElement> = {}): BoardElement {
  const el = { ...makeElement(b, input), ...extra };
  addElements(b, [el]);
  return el;
}

function column(b: Board, status?: 'todo' | 'doing' | 'done'): BoardElement {
  return add(b, { type: 'column', location: { x: 0, y: 0 }, content: { title: status ?? 'plain', collapsed: false, ...(status ? { status } : {}) } });
}

function inColumn(b: Board, col: BoardElement, index: number, extra: Partial<BoardElement> = {}): BoardElement {
  const el = add(b, { type: 'note', location: { x: 0, y: 0 }, content: { html: `<p>card ${index}</p>` } }, extra);
  el.location = { ...el.location, section: 'column', parentId: col.id, index };
  return el;
}

const todo = (b: Board, items: { text: string; done?: boolean; due?: string | null }[]) =>
  add(b, {
    type: 'todo',
    location: { x: 0, y: 0 },
    content: { title: 'Tasks', items: items.map((i, n) => ({ id: `t${n}`, text: i.text, done: !!i.done, due: i.due ?? null })) }
  });

describe('internal links', () => {
  it('makes and reads card and board links', () => {
    expect(parseInternalHref(cardHref('b1', 'c1'))).toEqual({ boardId: 'b1', cardId: 'c1' });
    expect(parseInternalHref(boardHref('b1'))).toEqual({ boardId: 'b1', cardId: null });
    expect(parseInternalHref('#card/b1')).toBeNull();
    expect(parseInternalHref('https://example.com/#board/b1')).toBeNull();
    expect(parseInternalHref('#board/../etc')).toBeNull();
    expect(parseInternalHref(null)).toBeNull();
  });

  it('finds links in notes, once per target, ignoring a card linking to itself', () => {
    const b = newBoard('From', null);
    const n = add(b, { type: 'note', location: { x: 0, y: 0 } });
    n.content.html =
      `<p>See <a href="${cardHref('other', 'x1')}">this</a>, <a href="${cardHref('other', 'x1')}">again</a>, ` +
      `<a href="${boardHref('other')}">the board</a>, <a href="${cardHref(b.id, n.id)}">me</a> and <a href="https://example.com">web</a></p>`;
    const links = extractLinks(b);
    expect(links.map((l) => [l.toBoardId, l.toCardId])).toEqual([['other', 'x1'], ['other', null]]);
    expect(links[0]!.fromCardId).toBe(n.id);
    expect(links[0]!.text).toContain('See this');
  });
});

describe('due dates', () => {
  it('collects card and task due dates; a Done column marks them done', () => {
    const b = newBoard('Plans', null);
    const note = add(b, { type: 'note', location: { x: 0, y: 0 }, content: { html: '<p>Call the printer</p>' } }, { due: { at: '2026-12-10', done: false } });
    todo(b, [{ text: 'Buy paint', due: '2026-12-09T14:00' }, { text: 'No date' }, { text: 'Bad', due: 'tomorrow' }]);
    const done = column(b, 'done');
    inColumn(b, done, 0, { due: { at: '2026-12-01', done: false } });
    const dues = extractDues(b);
    expect(dues).toHaveLength(3);
    const byText = Object.fromEntries(dues.map((d) => [d.text, d]));
    expect(byText['Call the printer']).toMatchObject({ cardId: note.id, itemId: null, due: '2026-12-10', done: false });
    expect(byText['Buy paint']).toMatchObject({ itemId: 't0', due: '2026-12-09T14:00', done: false });
    expect(byText['card 0']!.done).toBe(true);
  });

  it('puts due dates into buckets and words', () => {
    const now = new Date(2026, 11, 8, 10, 0); // Tue 8 Dec 2026, 10:00
    expect(daysUntil('2026-12-08', now)).toBe(0);
    expect(dueBucket('2026-12-07', now)).toBe('overdue');
    expect(dueBucket('2026-12-08', now)).toBe('today');
    expect(dueBucket('2026-12-08T09:00', now)).toBe('overdue');
    expect(dueBucket('2026-12-08T18:00', now)).toBe('today');
    expect(dueBucket('2026-12-09', now)).toBe('tomorrow');
    expect(dueBucket('2026-12-15', now)).toBe('week');
    expect(dueBucket('2026-12-16', now)).toBe('later');
    expect(formatDue('2026-12-08T14:30', now, 'en-GB')).toBe('Today 14:30');
    expect(formatDue('2026-12-09', now, 'en-GB')).toBe('Tomorrow');
    expect(formatDue('2026-12-07', now, 'en-GB')).toBe('Yesterday');
    expect(formatDue('2027-02-01', now, 'en-GB')).toContain('2027');
  });

  it('works out when a reminder is due', () => {
    expect(dueMoment('2026-12-08', '09:00')).toEqual(new Date(2026, 11, 8, 9, 0));
    expect(dueMoment('2026-12-08T16:45', '09:00')).toEqual(new Date(2026, 11, 8, 16, 45));
    const d = (due: string, done = false): DueEntry => ({ boardId: 'b', boardTitle: 'B', cardId: due, itemId: null, type: 'note', text: due, due, done });
    const all = [d('2026-12-08'), d('2026-12-08T11:00'), d('2026-12-07', true), d('2026-12-09')];
    const now = new Date(2026, 11, 8, 10, 0);
    expect(dueNow(all, new Set(), '09:00', now).map((x) => x.due)).toEqual(['2026-12-08']);
    expect(dueNow(all, new Set(), '10:30', now)).toEqual([]);
    expect(dueNow(all, new Set([reminderKey(all[0]!)]), '09:00', now)).toEqual([]);
    expect(dueNow(all, new Set(), '09:00', new Date(2026, 11, 8, 11, 0))).toHaveLength(2);
  });
});

describe('progress', () => {
  it('counts status columns and loose to-do lists', () => {
    const b = newBoard('Project', null);
    const t = column(b, 'todo');
    const d = column(b, 'done');
    const plain = column(b);
    inColumn(b, t, 0);
    inColumn(b, t, 1);
    inColumn(b, d, 0);
    inColumn(b, plain, 0); // not counted
    todo(b, [{ text: 'a', done: true }, { text: 'b' }]);
    expect(ownProgress(b)).toEqual({ done: 2, total: 5 });
  });

  it('rolls progress up through boards inside boards, safely with loops', () => {
    const parent = newBoard('Parent', null);
    const child = newBoard('Child', parent.id);
    todo(parent, [{ text: 'p', done: true }]);
    todo(child, [{ text: 'c1', done: true }, { text: 'c2', due: '2026-12-20' }]);
    add(parent, { type: 'board', location: { x: 0, y: 0 }, content: { boardId: child.id } });
    add(child, { type: 'board', location: { x: 0, y: 0 }, content: { boardId: parent.id } }); // a loop
    const n = add(child, { type: 'note', location: { x: 0, y: 0 }, content: { html: `<p><a href="${boardHref(parent.id)}">up</a></p>` } });
    const snap = buildSnapshot([boardFacts(parent), boardFacts(child)]);
    expect(snap.progress[parent.id]).toEqual({ done: 2, total: 3, nextDue: '2026-12-20' });
    expect(snap.progress[child.id]!.total).toBeGreaterThanOrEqual(2);
    expect(snap.backlinks[parent.id]?.map((l) => l.fromCardId)).toEqual([n.id]);
    expect(snap.dues.map((x) => x.text)).toEqual(['c2']);
  });
});
