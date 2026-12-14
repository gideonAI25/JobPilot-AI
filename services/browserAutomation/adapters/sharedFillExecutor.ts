import type { Page } from 'playwright';
import {
  AdapterFillExecutionResult,
  DocumentUploadSummary,
  MappedFieldPlan,
} from '../types';
import { isSubmitControl } from '../safetyGuards';

/**
 * Shared non-submitting Playwright field execution helper.
 * Tracks filled fields, skipped fields with exact reasons, and document upload outcomes.
 */
export async function executeSafeMappingPlans(
  page: Page,
  plans: MappedFieldPlan[]
): Promise<AdapterFillExecutionResult> {
  const filled: AdapterFillExecutionResult['filled'] = [];
  const skipped: AdapterFillExecutionResult['skipped'] = [];

  const documentUploadStatus: DocumentUploadSummary = {
    resume: { status: 'NOT_PRESENT' },
    coverLetter: { status: 'NOT_PRESENT' },
  };

  for (const plan of plans) {
    const label =
      plan.field.label || plan.field.name || plan.field.id || plan.field.selector;

    // Defense-in-depth: strictly reject any submit control before touching DOM
    if (isSubmitControl(plan.field)) {
      skipped.push({
        label,
        category: plan.category,
        reason: 'Submit action strictly blocked.',
        requiresManualConfirmation: true,
        skipReason: 'SUBMIT_BLOCKED',
      });
      continue;
    }

    if (plan.action === 'SKIP') {
      if (plan.category === 'resume_file' && plan.skipReason === 'MISSING_DOCUMENT') {
        documentUploadStatus.resume = {
          status: 'SKIPPED_MISSING_DOCUMENT',
          reason: plan.explanation,
        };
      } else if (
        (plan.category === 'cover_letter_file' || plan.category === 'cover_letter_text') &&
        plan.skipReason === 'MISSING_DOCUMENT'
      ) {
        documentUploadStatus.coverLetter = {
          status: 'SKIPPED_MISSING_DOCUMENT',
          reason: plan.explanation,
        };
      }

      skipped.push({
        label,
        category: plan.category,
        reason: plan.explanation,
        requiresManualConfirmation: plan.requiresManualConfirmation,
        skipReason: plan.skipReason,
      });
      continue;
    }

    try {
      const locator = page.locator(plan.field.selector).first();

      if (plan.action === 'UPLOAD_FILE' && plan.filePath) {
        await locator.setInputFiles(plan.filePath);
        const filename = plan.filePath.split(/[\\/]/).pop() || 'document.pdf';

        if (plan.category === 'resume_file') {
          documentUploadStatus.resume = {
            status: 'UPLOADED',
            filename,
          };
        } else if (plan.category === 'cover_letter_file') {
          documentUploadStatus.coverLetter = {
            status: 'UPLOADED',
            filename,
          };
        }

        filled.push({
          label,
          category: plan.category,
          selector: plan.field.selector,
        });
      } else if (plan.action === 'FILL' && plan.proposedValue !== undefined) {
        if (plan.field.tagName === 'select') {
          await locator.selectOption({ label: plan.proposedValue });
        } else {
          await locator.fill(plan.proposedValue);
        }

        if (
          plan.category === 'cover_letter_text' &&
          documentUploadStatus.coverLetter.status === 'NOT_PRESENT'
        ) {
          documentUploadStatus.coverLetter = {
            status: 'FILLED_TEXT',
          };
        }

        filled.push({
          label,
          category: plan.category,
          selector: plan.field.selector,
        });
      }
    } catch (err: any) {
      const errReason = `Could not populate field: ${
        err instanceof Error ? err.message : 'Element interaction failed'
      }`;

      if (plan.category === 'resume_file') {
        documentUploadStatus.resume = { status: 'FAILED', reason: errReason };
      } else if (plan.category === 'cover_letter_file') {
        documentUploadStatus.coverLetter = { status: 'FAILED', reason: errReason };
      }

      skipped.push({
        label,
        category: plan.category,
        reason: errReason,
        requiresManualConfirmation: true,
        skipReason: 'UNSUPPORTED_FIELD_TYPE',
      });
    }
  }

  return { filled, skipped, documentUploadStatus };
}
