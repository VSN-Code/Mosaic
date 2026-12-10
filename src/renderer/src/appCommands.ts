/** Requests that reach the main window from outside it: the tray menu and clicked notifications. */
import type { AppCommand } from '@shared/api';
import { ui } from './store/uiStore';
import { openBoard } from './actions';
import { jumpToCard } from './search/jump';

export function handleAppCommand(cmd: AppCommand): void {
  switch (cmd.kind) {
    case 'dueSoon':
      ui().set({ dueOpen: true });
      break;
    case 'settings':
      ui().set({ settingsOpen: true });
      break;
    case 'openCard':
      if (cmd.cardId) void jumpToCard(cmd.boardId, cmd.cardId);
      else void openBoard(cmd.boardId);
      break;
  }
}
