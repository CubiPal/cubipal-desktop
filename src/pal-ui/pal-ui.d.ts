// Types for pal-ui.js (shared with the CubiPal firmware repo; see
// scripts/sync-pal-ui.sh). This file is the app's own, not copied.
export interface PalTransport {
  get(path: string): Promise<{ status: number; json: unknown }>;
  post(path: string, form: Record<string, string | number>): Promise<{ status: number; json: unknown }>;
}
export interface PalUIOptions {
  desktop?: boolean;
  pollMs?: number;
  onlineText?: () => string;
  offlineText?: string;
  onUnauthorized?: () => void;
}
export interface PalUI {
  show(pane: string): void;
  refresh(): Promise<void>;
  stop(): void;
}
export function startPalUI(transport: PalTransport, options?: PalUIOptions): PalUI;
