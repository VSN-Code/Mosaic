import { Menu, nativeImage, Tray } from 'electron';
import { appIconPng } from './appIcon';

export interface TrayActions {
  open(): void;
  quickCapture(): void;
  screenshot(): void;
  dueSoon(): void;
  quit(): void;
}

/** The Mosaic icon in the Windows notification area, so it can keep running with its window closed. */
export class AppTray {
  private tray: Tray | null = null;

  constructor(private readonly actions: TrayActions) {}

  show(hotkeys: { quickCapture: string; screenshot: string }): void {
    if (!this.tray) {
      const icon = nativeImage.createFromBuffer(appIconPng(32), { scaleFactor: 2 });
      this.tray = new Tray(icon);
      this.tray.setToolTip('Mosaic');
      this.tray.on('click', () => this.actions.open());
    }
    const hint = (k: string) => (k ? `\t${k}` : '');
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Mosaic', click: () => this.actions.open() },
        { type: 'separator' },
        { label: `Quick capture…${hint(hotkeys.quickCapture)}`, click: () => this.actions.quickCapture() },
        { label: `Screenshot to board…${hint(hotkeys.screenshot)}`, click: () => this.actions.screenshot() },
        { label: 'Due soon…', click: () => this.actions.dueSoon() },
        { type: 'separator' },
        { label: 'Quit Mosaic', click: () => this.actions.quit() }
      ])
    );
  }

  hide(): void {
    this.tray?.destroy();
    this.tray = null;
  }

  get visible(): boolean {
    return !!this.tray;
  }
}
