import { useState, useEffect, useCallback, useRef } from 'react';
import { useStore } from '../store/useStore';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const isStandaloneDisplay =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches;
  const isIosStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const isAndroidApp = document.referrer.includes('android-app://');
  const search = window.location.search.toLowerCase();
  const isPwaSource =
    search.includes('source=pwa') ||
    search.includes('source=totem_pwa') ||
    search.includes('source=homescreen') ||
    search.includes('source=app') ||
    search.includes('mode=pwa');

  return isStandaloneDisplay || isIosStandalone || isAndroidApp || isPwaSource;
}

export function usePWAInstall() {
  const { recordAppInstall } = useStore();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window !== 'undefined' && (window as any).__deferredPrompt) {
      return (window as any).__deferredPrompt as BeforeInstallPromptEvent;
    }
    return null;
  });
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isRunningStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [justInstalled, setJustInstalled] = useState(false);

  const recordedRef = useRef(false);
  const recordInstallRef = useRef(recordAppInstall);

  useEffect(() => {
    recordInstallRef.current = recordAppInstall;
  }, [recordAppInstall]);

  const safeRecordInstall = useCallback(async () => {
    if (recordedRef.current) return;
    recordedRef.current = true;
    await recordInstallRef.current().catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;

    const ua = (window.navigator.userAgent || '').toLowerCase();
    const iosDevice =
      /iphone|ipad|ipod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const inApp = /instagram|fban|fbav|whatsapp|line|micromessenger|threads|snapchat|tiktok|wv/i.test(ua);

    setIsIOS(iosDevice);
    setIsInAppBrowser(inApp);

    if (isRunningStandalone()) {
      setIsInstalled(true);
      return;
    }

    // Check if the browser already captured beforeinstallprompt before React mounted
    if ((window as any).__deferredPrompt) {
      setDeferredPrompt((window as any).__deferredPrompt as BeforeInstallPromptEvent);
      setIsInstalled(false);
    }

    // Check installed related apps when supported (Chrome/Edge)
    const navAny = window.navigator as any;
    if (typeof navAny?.getInstalledRelatedApps === 'function') {
      navAny
        .getInstalledRelatedApps()
        .then((apps: any[]) => {
          if (!cancelled && Array.isArray(apps) && apps.length > 0 && !(window as any).__deferredPrompt) {
            setIsInstalled(true);
          }
        })
        .catch(() => {});
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      (window as any).__deferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
      // If Chromium fires beforeinstallprompt, the app is definitely installable right now
      setIsInstalled(false);
    };

    const handleDeferredReady = (e: Event) => {
      const customEvent = e as CustomEvent<BeforeInstallPromptEvent>;
      const promptEvent = customEvent.detail || (window as any).__deferredPrompt;
      if (promptEvent) {
        setDeferredPrompt(promptEvent);
        setIsInstalled(false);
      }
    };

    const handleAppInstalled = () => {
      (window as any).__pwaInstalled = true;
      (window as any).__deferredPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
      setJustInstalled(true);
      safeRecordInstall();
      window.setTimeout(() => setJustInstalled(false), 5000);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('pwa-deferred-prompt-ready', handleDeferredReady);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('pwa-app-installed', handleAppInstalled);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('pwa-deferred-prompt-ready', handleDeferredReady);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('pwa-app-installed', handleAppInstalled);
    };
  }, [safeRecordInstall]);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt || ((window as any).__deferredPrompt as BeforeInstallPromptEvent | null);
    if (!promptEvent || typeof promptEvent.prompt !== 'function') {
      return 'unavailable';
    }

    setIsInstalling(true);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      (window as any).__deferredPrompt = null;
      setDeferredPrompt(null);

      if (outcome === 'accepted') {
        (window as any).__pwaInstalled = true;
        setIsInstalled(true);
        setJustInstalled(true);
        await safeRecordInstall();
        window.setTimeout(() => setJustInstalled(false), 5000);
        return 'accepted';
      }
      return 'dismissed';
    } catch (err) {
      console.warn('[PWA] Falha ao acionar instalação direta:', err);
      return 'unavailable';
    } finally {
      setIsInstalling(false);
    }
  }, [deferredPrompt, safeRecordInstall]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isInAppBrowser,
    isInstalling,
    justInstalled,
    install,
  };
}
