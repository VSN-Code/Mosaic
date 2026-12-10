import { CropModal, HistoryPanel, PromptDialog } from './panels/Dialogs';
import { DocumentView } from './cards/DocComment';
import { useEffect, useState } from 'react';
import { useBoardStore } from './store/boardStore';
import { useUi } from './store/uiStore';
import { Canvas } from './canvas/Canvas';
import { zoomToFit } from './canvas/viewport';
import { TopBar } from './panels/TopBar';
import { Toolbar } from './panels/Toolbar';
import { UnsortedTray } from './panels/UnsortedTray';
import { ShortcutsOverlay, Toast, TrashPanel } from './panels/Overlays';
import { installKeyboard } from './keyboard';
import { ContextMenu } from './panels/ContextMenu';
import { loadSettings, settings } from './store/settingsStore';
import { installFileRefresh } from './files/fileData';
import { loadCoverMap } from './files/covers';
import { CoverPicker, FileOpsPanel, FolderView, PropertiesDialog, RelinkDialog, RootPrompt, SmartFilterDialog } from './panels/FileDialogs';
import { SettingsPanel } from './panels/SettingsPanel';
import { installSearchKeys, SearchPanel } from './search/SearchPanel';
import { PresetForm, PresetsPanel, SavePresetDialog, ShareMenu } from './presets/PresetPanels';
import { handleOpenFile } from './presets/presetActions';
import { initThemes } from './themes/themeState';
import { BoardBackgroundDialog, ThemesPanel } from './themes/ThemePanels';
import { receiveCapture, receiveScreenshot } from './capture/inbox';
import { handleAppCommand } from './appCommands';
import { BacklinksDialog, DueDialog, DuePanel } from './panels/DuePanels';
import { installIndex } from './store/indexStore';
import { installInternalLinks } from './internalLinks';
import { ImportDialog } from './importer/ImportDialog';
import { WelcomeDialog } from './panels/WelcomeDialog';
import { Announcer } from './a11y';
import { ClaudeActivityPanel, installClaudeState } from './claude/ClaudePanels';
import { installClaudeRunner } from './claude/claudeRunner';
import { onPhone } from './platform';

export function App() {
  const board = useBoardStore((s) => s.board);
  const unsortedOpen = useUi((s) => s.unsortedOpen);
  const focusMode = useUi((s) => s.focusMode);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let offOpen: (() => void) | null = null;
    (async () => {
      await loadSettings();
      await initThemes();
      installFileRefresh();
      void loadCoverMap();
      await useBoardStore.getState().init();
      requestAnimationFrame(() => zoomToFit());
      if (!settings().onboarded) useUi.getState().set({ welcomeOpen: true });
      const restored = sessionStorage.getItem('mosaic:restored');
      if (restored !== null) {
        sessionStorage.removeItem('mosaic:restored');
        useUi.getState().showToast('Backup restored. The boards as they were before are kept in the workspace’s “replaced-by-restore” folder.');
      }
      // .mosaicpreset / .mosaicboard files opened with Mosaic
      offOpen = window.mosaic.system.onOpenFile(handleOpenFile);
    })().catch((e: unknown) => {
      setError(String(e));
      window.mosaic.app.log('error', `startup: ${String(e)}`);
    });
    const offKeys = installKeyboard();
    const offSearch = installSearchKeys();
    // quick capture, screenshots and the tray menu talk to this window
    const offCapture = window.mosaic.capture.onIncoming(receiveCapture);
    const offShot = window.mosaic.capture.onScreenshot((asset) => void receiveScreenshot(asset));
    const offCmd = window.mosaic.app.onCommand(handleAppCommand);
    // due dates, backlinks and progress from every board
    const offIndex = installIndex();
    const offLinks = installInternalLinks();
    // Claude (through the Mosaic connector) changes boards in this window, so it shows live and can be undone
    const offClaude = onPhone() ? () => {} : installClaudeState();
    const offRunner = onPhone() ? () => {} : installClaudeRunner();
    return () => {
      offClaude();
      offRunner();
      offKeys();
      offSearch();
      offOpen?.();
      offCapture();
      offShot();
      offCmd();
      offIndex();
      offLinks();
    };
  }, []);

  if (error) {
    return (
      <div className="fatal">
        <h1>Mosaic couldn’t open your workspace</h1>
        <p>{error}</p>
        <p className="muted">Your files have not been changed. Details are in the logs folder.</p>
      </div>
    );
  }

  return (
    <div className={`app${focusMode ? ' focus-mode' : ''}${onPhone() ? ' phone' : ''}`}>
      <TopBar />
      <div className="workspace">
        <Toolbar />
        <main className="stage">{board ? <Canvas key={board.id} /> : <div className="loading">Opening…</div>}</main>
        {unsortedOpen && board && <UnsortedTray />}
      </div>
      <ShortcutsOverlay />
      <TrashPanel />
      <ContextMenu />
      <PromptDialog />
      <CropModal />
      <HistoryPanel />
      <DocumentView />
      <RelinkDialog />
      <RootPrompt />
      <PropertiesDialog />
      <SmartFilterDialog />
      <FolderView />
      <CoverPicker />
      <FileOpsPanel />
      <SettingsPanel />
      <SearchPanel />
      <PresetsPanel />
      <PresetForm />
      <SavePresetDialog />
      <ShareMenu />
      <ThemesPanel />
      <BoardBackgroundDialog />
      <DuePanel />
      <DueDialog />
      <BacklinksDialog />
      <ImportDialog />
      <WelcomeDialog />
      <ClaudeActivityPanel />
      <Announcer />
      <Toast />
    </div>
  );
}
