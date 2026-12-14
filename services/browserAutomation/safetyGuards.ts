import type { Page } from 'playwright';
import { DetectedFormField, SafetyGuardCheckResult } from './types';

/**
 * Validates a target application URL before launching or navigating Playwright.
 * Blocks LinkedIn auth/login URLs and invalid protocols.
 */
export function validateTargetApplicationUrl(rawUrl: string): SafetyGuardCheckResult {
  if (!rawUrl || !rawUrl.trim()) {
    return {
      safe: false,
      blockedReason: 'INVALID_URL',
      details: 'No application URL is configured for this opportunity.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      safe: false,
      blockedReason: 'INVALID_URL',
      details: 'Application URL is not a valid URL.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      safe: false,
      blockedReason: 'INVALID_URL',
      details: `Unsupported URL protocol "${parsed.protocol}". Only HTTP(S) is allowed.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  const fullPath = `${hostname}${parsed.pathname}`.toLowerCase();

  // Strictly prohibit automating LinkedIn login or auth flows
  if (
    hostname.includes('linkedin.com') &&
    (fullPath.includes('/login') ||
      fullPath.includes('/uas/') ||
      fullPath.includes('/checkpoint') ||
      fullPath.includes('/authwall') ||
      fullPath.includes('/signup'))
  ) {
    return {
      safe: false,
      blockedReason: 'LINKEDIN_LOGIN_BLOCKED',
      details:
        'JobPilot AI never automates LinkedIn login, checkpoints, or restricted access flows. Open LinkedIn manually in your personal browser.',
    };
  }

  return { safe: true };
}

/**
 * Inspects the rendered page after navigation for CAPTCHAs, anti-bot gates,
 * login/authentication walls, or access restrictions.
 * Never attempts to solve, bypass, or wait out any gate.
 */
export async function inspectPageSafety(
  page: Page,
  currentUrl: string
): Promise<SafetyGuardCheckResult> {
  const urlCheck = validateTargetApplicationUrl(currentUrl);
  if (!urlCheck.safe) {
    return urlCheck;
  }

  const signals = await page.evaluate(() => {
    const bodyText = (document.body?.innerText || '').toLowerCase();
    const titleText = (document.title || '').toLowerCase();

    const hasRecaptcha = Boolean(
      document.querySelector(
        'iframe[src*="recaptcha"], .g-recaptcha, #g-recaptcha, [data-sitekey][class*="recaptcha"]'
      )
    );
    const hasHCaptcha = Boolean(
      document.querySelector(
        'iframe[src*="hcaptcha"], .h-captcha, [data-hcaptcha-widget-id]'
      )
    );
    const hasTurnstile = Boolean(
      document.querySelector(
        'iframe[src*="challenges.cloudflare.com"], .cf-turnstile, input[name="cf-turnstile-response"]'
      )
    );
    const hasGenericCaptchaText =
      bodyText.includes('verify you are human') ||
      bodyText.includes('i am not a robot') ||
      bodyText.includes('complete the captcha') ||
      titleText.includes('just a moment...');

    const hasPasswordInput = Boolean(
      document.querySelector('input[type="password"]:not([disabled])')
    );

    const hasAccessDeniedText =
      titleText.includes('access denied') ||
      titleText.includes('403 forbidden') ||
      bodyText.includes('access to this page has been denied') ||
      bodyText.includes('you have been blocked');

    const isLinkedInAuthGate =
      window.location.hostname.toLowerCase().includes('linkedin.com') &&
      (hasPasswordInput ||
        bodyText.includes('sign in to continue') ||
        bodyText.includes('join linkedin') ||
        window.location.pathname.toLowerCase().includes('authwall'));

    return {
      hasRecaptcha,
      hasHCaptcha,
      hasTurnstile,
      hasGenericCaptchaText,
      hasPasswordInput,
      hasAccessDeniedText,
      isLinkedInAuthGate,
    };
  });

  if (signals.isLinkedInAuthGate) {
    return {
      safe: false,
      blockedReason: 'LINKEDIN_LOGIN_BLOCKED',
      details:
        'LinkedIn requested authentication or presented an auth wall. Automation stopped immediately; please apply manually in your browser.',
    };
  }

  if (
    signals.hasRecaptcha ||
    signals.hasHCaptcha ||
    signals.hasTurnstile ||
    signals.hasGenericCaptchaText
  ) {
    return {
      safe: false,
      blockedReason: 'CAPTCHA_DETECTED',
      details:
        'A CAPTCHA or anti-bot verification challenge was detected. JobPilot AI never bypasses CAPTCHAs; complete it manually in your browser.',
    };
  }

  if (signals.hasAccessDeniedText) {
    return {
      safe: false,
      blockedReason: 'ACCESS_RESTRICTED',
      details:
        'Access restriction or anti-bot block page detected. Stopping without bypassing.',
    };
  }

  if (signals.hasPasswordInput) {
    return {
      safe: false,
      blockedReason: 'AUTH_WALL_DETECTED',
      details:
        'Login / password gate detected. JobPilot AI never automates account sign-ins or credentials.',
    };
  }

  return { safe: true };
}

/**
 * Checks whether a DOM element looks like a form submission button/control.
 * JobPilot AI must NEVER click submit buttons automatically.
 */
export function isSubmitControl(field: DetectedFormField): boolean {
  const type = field.inputType.toLowerCase();
  if (type === 'submit' || type === 'image') return true;

  const combined = `${field.label} ${field.name} ${field.id} ${field.placeholder}`.toLowerCase();
  return (
    combined.includes('submit application') ||
    combined.includes('apply now') ||
    combined.includes('send application')
  );
}

/**
 * Identifies sensitive, demographic, legal, or uncertain fields that MUST NEVER
 * be silently filled or guessed.
 */
export function isSensitiveOrUncertainField(field: DetectedFormField): {
  sensitive: boolean;
  reason?: string;
} {
  const combined = `${field.label} ${field.name} ${field.id} ${field.placeholder} ${field.ariaLabel}`
    .replace(/[_-]+/g, ' ')
    .toLowerCase();

  if (field.inputType.toLowerCase() === 'password') {
    return { sensitive: true, reason: 'Password field — never automated.' };
  }

  const sensitivePatterns: Array<{ pattern: RegExp; reason: string }> = [
    {
      pattern: /\b(gender|sex|pronoun|race|ethnic|hispanic|latino|veteran|disability|lgbtq|eeo|equal opportunity)\b/i,
      reason: 'Demographic / EEO disclosure requires personal confirmation.',
    },
    {
      pattern: /\b(authorized to work|work authorization|visa|sponsorship|right to work|citizen|citizenship|permit)\b/i,
      reason: 'Work authorization / visa sponsorship cannot be guessed.',
    },
    {
      pattern: /\b(salary|compensation|expected pay|desired pay|rate|hourly|remuneration)\b/i,
      reason: 'Compensation expectation requires explicit candidate confirmation.',
    },
    {
      pattern: /\b(start date|notice period|available to start|earliest start|availability)\b/i,
      reason: 'Start date / notice period cannot be guessed.',
    },
    {
      pattern: /\b(date of birth|dob|ssn|social security|national id|passport|driver.?s license|criminal|background check|convicted)\b/i,
      reason: 'Highly sensitive personal identification / legal field.',
    },
  ];

  for (const rule of sensitivePatterns) {
    if (rule.pattern.test(combined)) {
      return { sensitive: true, reason: rule.reason };
    }
  }

  return { sensitive: false };
}
