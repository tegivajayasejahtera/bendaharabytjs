/// <reference types="@sveltejs/kit" />
declare global {
  namespace App {}
  interface Navigator { standalone?: boolean }
  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }
  interface Document { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void>; ready: Promise<void> } }
  const __APP_VERSION__: string;
}
export {};
