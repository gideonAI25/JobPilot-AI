import 'server-only';
import type { Browser, BrowserContext, Page } from 'playwright';
import { BrowserSessionConfig } from './types';

export interface ActiveBrowserSession {
  sessionId: string;
  applicationId: string;
  targetUrl: string;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  startedAt: Date;
  keepOpen: boolean;
}

/**
 * Manages ephemeral Playwright browser contexts cleanly in memory.
 *
 * Privacy & Session Hygiene Guarantee:
 * - Launches isolated incognito-like contexts (no persistent userDataDir, cookies, or disk session state).
 * - Automatically detaches and cleans up references when closed or disconnected.
 */
class BrowserSessionManager {
  private sessions = new Map<string, ActiveBrowserSession>();

  async createSession(input: {
    applicationId: string;
    targetUrl: string;
    config?: BrowserSessionConfig;
  }): Promise<ActiveBrowserSession> {
    // Dynamic import prevents Next.js SSR from eagerly loading Playwright unless explicitly invoked
    const { chromium } = await import('playwright');

    const sessionId = `bsess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const headless = input.config?.headless ?? false;
    const keepOpen = input.config?.keepOpen ?? !headless;
    const timeoutMs = input.config?.timeoutMs ?? 30000;

    // Launch isolated browser without persistent userDataDir
    const browser = await chromium.launch({
      headless,
      args: ['--no-default-browser-check', '--disable-blink-features=AutomationControlled'],
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      // No storageState or persistent disk cache
    });

    context.setDefaultTimeout(timeoutMs);
    context.setDefaultNavigationTimeout(timeoutMs);

    const page = await context.newPage();

    const session: ActiveBrowserSession = {
      sessionId,
      applicationId: input.applicationId,
      targetUrl: input.targetUrl,
      browser,
      context,
      page,
      startedAt: new Date(),
      keepOpen,
    };

    this.sessions.set(sessionId, session);

    // Ensure registry clears automatically when user closes the window
    browser.on('disconnected', () => {
      this.sessions.delete(sessionId);
    });
    page.on('close', () => {
      if (!keepOpen) {
        void this.closeSession(sessionId);
      }
    });

    return session;
  }

  getSession(sessionId: string): ActiveBrowserSession | undefined {
    return this.sessions.get(sessionId);
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    this.sessions.delete(sessionId);
    try {
      await session.context.close().catch(() => {});
    } finally {
      await session.browser.close().catch(() => {});
    }
  }

  async closeAllSessions(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    for (const id of ids) {
      await this.closeSession(id);
    }
  }
}

export const browserSessionManager = new BrowserSessionManager();
