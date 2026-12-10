/**
 * The same window runs on the PC and in the Android app. On the phone there are no files and folders on disk,
 * no file search, quick capture, Claude connector or folder backups: their buttons are left out.
 */
export const onPhone = (): boolean => window.mosaic?.platform === 'android';
