import type { MosaicApi } from '../shared/api';

declare global {
  interface Window {
    mosaic: MosaicApi;
  }
}
export {};
