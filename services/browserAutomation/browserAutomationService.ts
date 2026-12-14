import 'server-only';
import fs from 'fs';
import path from 'path';
import { prisma } from '@/lib/prisma';
import { getOrCreatePrimaryProfile } from '@/services/server/profileDbService';
import {
  AutomationPrefillResult,
  BrowserPrefillRequest,
  VerifiedCandidateFillData,
} from './types';
import {
  validateTargetApplicationUrl,
  inspectPageSafety,
} from './safetyGuards';
import { browserSessionManager } from './browserSessionManager';
import { recognizeFormFields } from './formRecognitionService';
import { buildFieldMappingPlan } from './fieldMappingService';
import {
  platformAdapterRegistry,
  greenhouseAdapter,
  leverAdapter,
  ashbyAdapter,
} from './platformRegistry';
import { recordBrowserAutomationResult } from './resultReporter';

const EMPTY_DOC_UPLOAD_STATUS = {
  resume: { status: 'NOT_PRESENT' as const },
  coverLetter: { status: 'NOT_PRESENT' as const },
};

function safeParseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Loads strictly verified candidate profile information and prepared documents
 * for a given Application record. Never invents missing facts.
 */
async function loadVerifiedFillDataForApplication(
  applicationId: string
): Promise<{
  application: {
    id: string;
    targetUrl: string;
    jobTitle: string;
    company: string;
  };
  candidateData: VerifiedCandidateFillData;
}> {
  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      job: true,
      profile: {
        include: {
          standardAnswers: true,
          workExperience: { orderBy: { startDate: 'desc' } },
        },
      },
      generatedDocuments: {
        orderBy: { version: 'desc' },
      },
    },
  });

  if (!app) {
    throw new Error(`Application not found: ${applicationId}`);
  }

  const targetUrl = app.job?.applicationUrl || app.job?.url || '';
  const profileRecord =
    app.profile ||
    (await (async () => {
      const primary = await getOrCreatePrimaryProfile();
      return prisma.candidateProfile.findUnique({
        where: { id: primary.id },
        include: {
          standardAnswers: true,
          workExperience: { orderBy: { startDate: 'desc' } },
        },
      });
    })());

  if (!profileRecord) {
    throw new Error('Verified candidate profile not found.');
  }

  const fullName = (profileRecord.fullName || '').trim();
  const nameParts = fullName ? fullName.split(/\s+/) : [];
  const firstName = nameParts[0] || '';
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

  const city = (profileRecord.city || '').trim();
  const country = (profileRecord.country || '').trim();
  const locationDisplay = [city, country].filter(Boolean).join(', ');

  // Build concise verified work history summary from CandidateProfile.workExperience
  const workHistoryList = profileRecord.workExperience || [];
  const currentCompany =
    workHistoryList.find((w) => w.isCurrentRole)?.company?.trim() || '';

  const relevantWorkHistory = workHistoryList
    .slice(0, 4)
    .map((w) => {
      const dates = `${w.startDate} – ${w.isCurrentRole ? 'Present' : w.endDate || 'Present'}`;
      const resps = safeParseStringArray(w.responsibilities).slice(0, 2);
      const summaryLine = resps.length > 0 ? `: ${resps.join('; ')}` : '';
      return `${w.position} at ${w.company} (${dates})${summaryLine}`;
    })
    .join('\n');

  // Resolve latest Tailored Resume PDF if present on disk
  const resumeDoc = app.generatedDocuments.find(
    (d) => d.documentType === 'TAILORED_RESUME'
  );
  let resumeFilePath: string | null = null;
  let resumeFilename: string | null = null;
  if (resumeDoc?.filePath) {
    const abs = path.isAbsolute(resumeDoc.filePath)
      ? resumeDoc.filePath
      : path.join(/*turbopackIgnore: true*/ process.cwd(), resumeDoc.filePath);
    if (fs.existsSync(abs)) {
      resumeFilePath = abs;
      resumeFilename = resumeDoc.originalFilename || path.basename(abs);
    }
  }

  // Resolve latest Cover Letter PDF/text if present
  const coverLetterDoc = app.generatedDocuments.find(
    (d) => d.documentType === 'COVER_LETTER'
  );
  let coverLetterFilePath: string | null = null;
  let coverLetterFilename: string | null = null;
  if (coverLetterDoc?.filePath) {
    const abs = path.isAbsolute(coverLetterDoc.filePath)
      ? coverLetterDoc.filePath
      : path.join(/*turbopackIgnore: true*/ process.cwd(), coverLetterDoc.filePath);
    if (fs.existsSync(abs)) {
      coverLetterFilePath = abs;
      coverLetterFilename = coverLetterDoc.originalFilename || path.basename(abs);
    }
  }

  // Collect verified StandardAnswers + user-verified Application Screening Answers
  const combinedStandardAnswers = (profileRecord.standardAnswers || []).map((s) => ({
    question: s.question,
    answer: s.answer,
    category: s.category,
  }));

  const answersDoc = app.generatedDocuments.find(
    (d) => d.documentType === 'APPLICATION_ANSWERS'
  );
  if (answersDoc?.content) {
    try {
      const parsedAnswers = JSON.parse(answersDoc.content);
      if (Array.isArray(parsedAnswers?.items)) {
        for (const item of parsedAnswers.items) {
          if (
            (item.isVerified === true || item.source === 'VERIFIED_STANDARD') &&
            !item.requiresConfirmation &&
            typeof item.answer === 'string' &&
            item.answer.trim() &&
            !item.answer.trim().startsWith('[')
          ) {
            combinedStandardAnswers.push({
              question: String(item.question || ''),
              answer: item.answer.trim(),
              category: String(item.category || 'General'),
            });
          }
        }
      }
    } catch {}
  }

  return {
    application: {
      id: app.id,
      targetUrl,
      jobTitle: app.job?.title || 'Opportunity',
      company: app.job?.company || 'Company',
    },
    candidateData: {
      fullName,
      firstName,
      lastName,
      email: (profileRecord.email || '').trim(),
      phone: (profileRecord.phone || '').trim(),
      city,
      country,
      locationDisplay,
      linkedInUrl: (profileRecord.linkedInUrl || '').trim(),
      portfolioUrl: (profileRecord.portfolioUrl || '').trim(),
      headline: (profileRecord.headline || '').trim(),
      summary: (profileRecord.summary || '').trim(),
      currentCompany,
      relevantWorkHistory,
      resumeFilePath,
      resumeFilename,
      coverLetterFilePath,
      coverLetterFilename,
      coverLetterText: coverLetterDoc?.content?.trim() || null,
      standardAnswers: combinedStandardAnswers,
    },
  };
}

/**
 * Executes explicit user-triggered browser opening and safe pre-filling via Playwright.
 *
 * Strictly enforced rules:
 * - Never runs in background discovery/automation schedules.
 * - Requires `explicitUserAction === true`.
 * - Never submits applications.
 * - Never bypasses CAPTCHAs, access restrictions, or LinkedIn login.
 * - Leaves uncertain/sensitive fields un-filled for candidate confirmation.
 */
export async function openAndPrefillApplication(
  request: BrowserPrefillRequest
): Promise<AutomationPrefillResult> {
  const startTime = Date.now();
  const placeholderSessionId = `bsess_pending_${Date.now()}`;

  if (request.explicitUserAction !== true) {
    const blocked: AutomationPrefillResult = {
      success: false,
      sessionId: placeholderSessionId,
      applicationId: request.applicationId,
      targetUrl: request.targetUrl || '',
      platform: 'unsupported',
      platformDisplayName: 'Unsupported Platform',
      isPlatformFillingImplemented: false,
      status: 'FAILED',
      browserKeptOpen: false,
      safetyCheck: {
        safe: false,
        blockedReason: 'DISALLOWED_SUBMIT_ACTION',
        details:
          'Browser automation can only be launched by explicit user action (Open & Pre-fill button).',
      },
      recognizedFieldsCount: 0,
      filledFields: [],
      skippedFields: [],
      attentionFields: [],
      unsupportedFields: [],
      documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
      neverSubmittedGuarantee: true,
      durationMs: Date.now() - startTime,
      error: 'Explicit user confirmation required to launch browser automation.',
    };
    await recordBrowserAutomationResult(blocked);
    return blocked;
  }

  let loaded: Awaited<ReturnType<typeof loadVerifiedFillDataForApplication>>;
  try {
    loaded = await loadVerifiedFillDataForApplication(request.applicationId);
  } catch (err: any) {
    const fail: AutomationPrefillResult = {
      success: false,
      sessionId: placeholderSessionId,
      applicationId: request.applicationId,
      targetUrl: request.targetUrl || '',
      platform: 'unsupported',
      platformDisplayName: 'Unsupported Platform',
      isPlatformFillingImplemented: false,
      status: 'FAILED',
      browserKeptOpen: false,
      safetyCheck: { safe: true },
      recognizedFieldsCount: 0,
      filledFields: [],
      skippedFields: [],
      attentionFields: [],
      unsupportedFields: [],
      documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
      neverSubmittedGuarantee: true,
      durationMs: Date.now() - startTime,
      error: err instanceof Error ? err.message : 'Failed to load application data.',
    };
    await recordBrowserAutomationResult(fail);
    return fail;
  }

  const targetUrl = (request.targetUrl || loaded.application.targetUrl).trim();
  const urlSafety = validateTargetApplicationUrl(targetUrl);
  let adapter = platformAdapterRegistry.resolveByUrl(
    targetUrl,
    Boolean(request.allowControlledTestPages)
  );

  if (!urlSafety.safe) {
    const blockedStatus =
      urlSafety.blockedReason === 'LINKEDIN_LOGIN_BLOCKED'
        ? 'BLOCKED_LINKEDIN_AUTH'
        : 'BLOCKED_AUTH_OR_RESTRICTION';

    const blockedResult: AutomationPrefillResult = {
      success: false,
      sessionId: placeholderSessionId,
      applicationId: request.applicationId,
      targetUrl,
      platform: adapter.metadata.id,
      platformDisplayName: adapter.metadata.displayName,
      isPlatformFillingImplemented: adapter.metadata.isFillingImplemented,
      status: blockedStatus,
      browserKeptOpen: false,
      safetyCheck: urlSafety,
      recognizedFieldsCount: 0,
      filledFields: [],
      skippedFields: [],
      attentionFields: [],
      unsupportedFields: [],
      documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
      neverSubmittedGuarantee: true,
      durationMs: Date.now() - startTime,
      error: urlSafety.details,
    };
    await recordBrowserAutomationResult(blockedResult);
    return blockedResult;
  }

  let sessionId = placeholderSessionId;
  const keepOpen = request.sessionConfig?.keepOpen ?? !(request.sessionConfig?.headless ?? false);

  try {
    const session = await browserSessionManager.createSession({
      applicationId: request.applicationId,
      targetUrl,
      config: {
        ...request.sessionConfig,
        keepOpen,
      },
    });
    sessionId = session.sessionId;

    // 1. Navigate to external application page
    await session.page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

    // 2. Post-navigation safety gate check (CAPTCHA, Auth wall, Access restriction, LinkedIn gate)
    const pageSafety = await inspectPageSafety(session.page, session.page.url());
    if (!pageSafety.safe) {
      const blockedStatus =
        pageSafety.blockedReason === 'CAPTCHA_DETECTED'
          ? 'BLOCKED_CAPTCHA'
          : pageSafety.blockedReason === 'LINKEDIN_LOGIN_BLOCKED'
          ? 'BLOCKED_LINKEDIN_AUTH'
          : 'BLOCKED_AUTH_OR_RESTRICTION';

      if (!keepOpen) {
        await browserSessionManager.closeSession(session.sessionId);
      }

      const blockedResult: AutomationPrefillResult = {
        success: false,
        sessionId: session.sessionId,
        applicationId: request.applicationId,
        targetUrl: session.page.url(),
        platform: adapter.metadata.id,
        platformDisplayName: adapter.metadata.displayName,
        isPlatformFillingImplemented: adapter.metadata.isFillingImplemented,
        status: blockedStatus,
        browserKeptOpen: keepOpen,
        safetyCheck: pageSafety,
        recognizedFieldsCount: 0,
        filledFields: [],
        skippedFields: [],
        attentionFields: [],
        unsupportedFields: [],
        documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
        neverSubmittedGuarantee: true,
        durationMs: Date.now() - startTime,
        error: pageSafety.details,
      };
      await recordBrowserAutomationResult(blockedResult);
      return blockedResult;
    }

    // 2B. On controlled test pages, detect if Greenhouse, Lever, or Ashby DOM markers are present
    if (request.allowControlledTestPages && adapter.metadata.id === 'generic-test') {
      for (const candidateAdapter of [
        greenhouseAdapter,
        leverAdapter,
        ashbyAdapter,
      ]) {
        if (
          candidateAdapter.detectOnPage &&
          (await candidateAdapter.detectOnPage(session.page))
        ) {
          adapter = candidateAdapter;
          break;
        }
      }
    }

    // 3. Form Field Recognition
    const recognizedFields = adapter.recognizeFields
      ? await adapter.recognizeFields(session.page)
      : await recognizeFormFields(session.page);

    // 4. Candidate Profile Mapping (never guesses)
    const mappingPlans = buildFieldMappingPlan(
      recognizedFields,
      loaded.candidateData
    );

    // 5. Execute pre-fill ONLY if adapter has filling implemented
    if (!adapter.metadata.isFillingImplemented || !adapter.fillFields) {
      const mappedSkipped = mappingPlans.map((p) => ({
        label: p.field.label || p.field.name || p.field.id || p.field.selector,
        category: p.category,
        reason:
          adapter.metadata.id === 'unsupported'
            ? 'Unsupported ATS platform — page opened for manual completion.'
            : `${adapter.metadata.displayName} field filling is not yet enabled (architecture & recognition active).`,
        requiresManualConfirmation: true,
      }));
      const previewResult: AutomationPrefillResult = {
        success: true,
        sessionId: session.sessionId,
        applicationId: request.applicationId,
        targetUrl: session.page.url(),
        platform: adapter.metadata.id,
        platformDisplayName: adapter.metadata.displayName,
        isPlatformFillingImplemented: false,
        status: 'RECOGNIZED_PLATFORM_NOT_IMPLEMENTED',
        browserKeptOpen: keepOpen,
        safetyCheck: pageSafety,
        recognizedFieldsCount: recognizedFields.length,
        filledFields: [],
        skippedFields: mappedSkipped,
        attentionFields: mappedSkipped.map((s) => ({
          label: s.label,
          category: s.category,
          reason: s.reason,
        })),
        unsupportedFields: [],
        documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
        neverSubmittedGuarantee: true,
        durationMs: Date.now() - startTime,
      };

      if (!keepOpen) {
        await browserSessionManager.closeSession(session.sessionId);
      }

      await recordBrowserAutomationResult(previewResult);
      return previewResult;
    }

    const fillOutcome = await adapter.fillFields(session.page, mappingPlans);

    if (!keepOpen) {
      await browserSessionManager.closeSession(session.sessionId);
    }

    const attentionFields = fillOutcome.skipped
      .filter(
        (s) =>
          s.skipReason !== 'UNSUPPORTED_FIELD_TYPE' &&
          s.skipReason !== 'SUBMIT_BLOCKED' &&
          s.skipReason !== 'ALREADY_FILLED'
      )
      .map((s) => ({
        label: s.label,
        category: s.category,
        reason: s.reason,
      }));

    const unsupportedFields = fillOutcome.skipped
      .filter((s) => s.skipReason === 'UNSUPPORTED_FIELD_TYPE')
      .map((s) => ({
        label: s.label,
        category: s.category,
        reason: s.reason,
      }));

    const result: AutomationPrefillResult = {
      success: true,
      sessionId: session.sessionId,
      applicationId: request.applicationId,
      targetUrl: session.page.url(),
      platform: adapter.metadata.id,
      platformDisplayName: adapter.metadata.displayName,
      isPlatformFillingImplemented: true,
      status: 'PREFILLED_FOR_REVIEW',
      browserKeptOpen: keepOpen,
      safetyCheck: pageSafety,
      recognizedFieldsCount: recognizedFields.length,
      filledFields: fillOutcome.filled,
      skippedFields: fillOutcome.skipped.map((s) => ({
        label: s.label,
        category: s.category,
        reason: s.reason,
        requiresManualConfirmation: s.requiresManualConfirmation,
      })),
      attentionFields,
      unsupportedFields,
      documentUploadStatus:
        fillOutcome.documentUploadStatus || EMPTY_DOC_UPLOAD_STATUS,
      neverSubmittedGuarantee: true,
      durationMs: Date.now() - startTime,
    };

    await recordBrowserAutomationResult(result);
    return result;
  } catch (err: any) {
    await browserSessionManager.closeSession(sessionId).catch(() => {});
    const failResult: AutomationPrefillResult = {
      success: false,
      sessionId,
      applicationId: request.applicationId,
      targetUrl,
      platform: adapter.metadata.id,
      platformDisplayName: adapter.metadata.displayName,
      isPlatformFillingImplemented: adapter.metadata.isFillingImplemented,
      status: 'FAILED',
      browserKeptOpen: false,
      safetyCheck: { safe: true },
      recognizedFieldsCount: 0,
      filledFields: [],
      skippedFields: [],
      attentionFields: [],
      unsupportedFields: [],
      documentUploadStatus: EMPTY_DOC_UPLOAD_STATUS,
      neverSubmittedGuarantee: true,
      durationMs: Date.now() - startTime,
      error: err instanceof Error ? err.message : 'Browser automation failed.',
    };
    await recordBrowserAutomationResult(failResult);
    return failResult;
  }
}
