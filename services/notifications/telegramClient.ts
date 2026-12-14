import 'server-only';
import { sanitizeError, sanitizeLog } from '@/services/ai/utils/sanitizer';
import {
  NotificationTransport,
  TransportSendInput,
  TransportSendResult,
} from './types';

export interface TelegramCredentials {
  botToken: string;
  chatId: string;
}

export interface TelegramClientOptions {
  credentials?: Partial<TelegramCredentials>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  apiBaseUrl?: string;
}

export interface TelegramBotInfoResult {
  success: boolean;
  username?: string;
  firstName?: string;
  error?: string;
}

/**
 * Masks a Telegram chat ID so partial info can be shown safely in Settings.
 */
export function maskTelegramChatId(chatId?: string | null): string | null {
  if (!chatId || !chatId.trim()) return null;
  const trimmed = chatId.trim();
  if (trimmed.length <= 4) {
    return '***' + trimmed.slice(-1);
  }
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-3)}`;
}

/**
 * Redacts Telegram bot tokens from any error or log string.
 */
export function sanitizeTelegramText(
  text: string | null | undefined,
  botToken?: string
): string {
  if (!text) return '';
  let result = String(text);
  if (botToken && botToken.trim().length > 0) {
    result = result.split(botToken.trim()).join('[REDACTED_TELEGRAM_TOKEN]');
  }
  // Also strip standard Telegram bot token pattern: bot123456:ABC-DEF...
  result = result.replace(/(?:bot)?\b\d{6,15}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_TELEGRAM_TOKEN]');
  return sanitizeLog(result);
}

/**
 * Server-side Telegram Bot API client.
 * Reads credentials strictly from server environment variables by default.
 */
export class TelegramTransport implements NotificationTransport {
  readonly channel = 'TELEGRAM' as const;
  private readonly overrideToken?: string;
  private readonly overrideChatId?: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly apiBaseUrl: string;

  constructor(options: TelegramClientOptions = {}) {
    this.overrideToken = options.credentials?.botToken;
    this.overrideChatId = options.credentials?.chatId;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.apiBaseUrl = (options.apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
  }

  private getCredentials(): TelegramCredentials {
    const botToken = (this.overrideToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
    const chatId = (this.overrideChatId ?? process.env.TELEGRAM_CHAT_ID ?? '').trim();
    return { botToken, chatId };
  }

  hasBotToken(): boolean {
    return this.getCredentials().botToken.length > 0;
  }

  hasChatId(): boolean {
    return this.getCredentials().chatId.length > 0;
  }

  isConfigured(): boolean {
    const { botToken, chatId } = this.getCredentials();
    return botToken.length > 0 && chatId.length > 0;
  }

  getMaskedRecipient(): string | null {
    return maskTelegramChatId(this.getCredentials().chatId);
  }

  /**
   * Calls Telegram's getMe endpoint to verify bot token validity without sending a chat message.
   */
  async getBotInfo(): Promise<TelegramBotInfoResult> {
    const { botToken } = this.getCredentials();
    if (!botToken) {
      return {
        success: false,
        error: 'TELEGRAM_BOT_TOKEN is not configured in server environment variables.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.apiBaseUrl}/bot${botToken}/getMe`;
      const response = await this.fetchFn(url, {
        method: 'GET',
        signal: controller.signal,
      });

      const bodyText = await response.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        parsed = null;
      }

      if (!response.ok || !parsed?.ok) {
        const apiDesc = parsed?.description || `HTTP ${response.status} ${response.statusText}`;
        return {
          success: false,
          error: sanitizeTelegramText(`Telegram getMe failed: ${apiDesc}`, botToken),
        };
      }

      return {
        success: true,
        username: parsed.result?.username,
        firstName: parsed.result?.first_name,
      };
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? `Telegram API request timed out after ${this.timeoutMs}ms.`
          : sanitizeTelegramText(sanitizeError(err), botToken);
      return {
        success: false,
        error: msg,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Sends a plain-text message to the configured Telegram chat via Bot API sendMessage.
   */
  async send(input: TransportSendInput): Promise<TransportSendResult> {
    const { botToken, chatId: envChatId } = this.getCredentials();
    const targetChatId = (input.recipient || envChatId).trim();

    if (!botToken) {
      return {
        success: false,
        error: 'TELEGRAM_BOT_TOKEN is not configured in server environment variables.',
      };
    }

    if (!targetChatId) {
      return {
        success: false,
        error: 'TELEGRAM_CHAT_ID is not configured in server environment variables.',
      };
    }

    const maskedRecipient = maskTelegramChatId(targetChatId) || undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.apiBaseUrl}/bot${botToken}/sendMessage`;
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: targetChatId,
          text: input.message,
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        parsed = null;
      }

      if (!response.ok || !parsed?.ok) {
        const retryAfter = parsed?.parameters?.retry_after;
        const rateLimited = response.status === 429 || Boolean(retryAfter);
        const rawDescription =
          parsed?.description ||
          `HTTP ${response.status} ${response.statusText || 'Error'}`;

        return {
          success: false,
          recipient: maskedRecipient,
          rateLimited,
          retryAfterSeconds: typeof retryAfter === 'number' ? retryAfter : undefined,
          error: sanitizeTelegramText(
            `Telegram API error (${parsed?.error_code || response.status}): ${rawDescription}`,
            botToken
          ),
        };
      }

      const externalId =
        parsed.result?.message_id !== undefined
          ? String(parsed.result.message_id)
          : undefined;

      return {
        success: true,
        recipient: maskedRecipient,
        externalId,
      };
    } catch (err: any) {
      const errorMessage =
        err?.name === 'AbortError'
          ? `Telegram API request timed out after ${this.timeoutMs}ms.`
          : sanitizeTelegramText(sanitizeError(err), botToken);

      return {
        success: false,
        recipient: maskedRecipient,
        error: errorMessage,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
