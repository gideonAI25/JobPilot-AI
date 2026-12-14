import {
  CandidateFieldCategory,
  DetectedFormField,
  MappedFieldPlan,
  VerifiedCandidateFillData,
} from './types';
import {
  isSensitiveOrUncertainField,
  isSubmitControl,
} from './safetyGuards';

/**
 * Classifies a recognized DOM form field against candidate profile semantics
 * while strictly blocking submit controls and sensitive/uncertain inputs.
 */
export function classifyFormField(field: DetectedFormField): {
  category: CandidateFieldCategory;
  sensitiveReason?: string;
} {
  const signal = `${field.label} ${field.name} ${field.id} ${field.placeholder} ${field.ariaLabel}`
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  const labelNormalized = field.label.trim().toLowerCase();

  const sensitiveCheck = isSensitiveOrUncertainField(field);
  if (sensitiveCheck.sensitive) {
    return {
      category: 'sensitive_or_uncertain',
      sensitiveReason: sensitiveCheck.reason,
    };
  }

  if (field.inputType === 'file') {
    if (signal.includes('cover')) {
      return { category: 'cover_letter_file' };
    }
    if (
      signal.includes('resume') ||
      signal.includes('cv') ||
      signal.includes('curriculum')
    ) {
      return { category: 'resume_file' };
    }
    return { category: 'unknown' };
  }

  if (
    field.inputType === 'email' ||
    /\b(e-?mail)\b/i.test(signal)
  ) {
    return { category: 'email' };
  }

  if (
    field.inputType === 'tel' ||
    /\b(phone|mobile|telephone|whatsapp)\b/i.test(signal)
  ) {
    return { category: 'phone' };
  }

  if (/\b(linkedin)\b/i.test(signal)) {
    return { category: 'linkedin_url' };
  }

  if (/\b(portfolio|website|github|personal url|homepage)\b/i.test(signal)) {
    return { category: 'portfolio_url' };
  }

  if (/\b(first\s*name|given\s*name|fname)\b/i.test(signal)) {
    return { category: 'first_name' };
  }

  if (/\b(last\s*name|family\s*name|surname|lname)\b/i.test(signal)) {
    return { category: 'last_name' };
  }

  if (
    /\b(full\s*name|your\s*name|applicant\s*name|candidate\s*name)\b/i.test(signal) ||
    labelNormalized === 'name' ||
    labelNormalized === 'full name' ||
    field.name === 'name' ||
    field.name === '_systemfield_name'
  ) {
    return { category: 'full_name' };
  }

  if (
    /\b(current\s*company|current\s*employer|current\s*organization)\b/i.test(signal) ||
    field.name === 'org'
  ) {
    return { category: 'current_company' };
  }

  if (/\b(country)\b/i.test(signal)) {
    return { category: 'country' };
  }

  if (/\b(city|town)\b/i.test(signal)) {
    return { category: 'city' };
  }

  if (/\b(location|address|current location)\b/i.test(signal)) {
    return { category: 'location' };
  }

  if (/\b(headline|current title|job title|role title)\b/i.test(signal)) {
    return { category: 'headline' };
  }

  if (
    field.tagName === 'textarea' &&
    /\b(relevant\s*work\s*history|work\s*history|relevant\s*experience|work\s*experience|professional\s*experience)\b/i.test(
      signal
    )
  ) {
    return { category: 'relevant_work_history' };
  }

  if (
    field.tagName === 'textarea' &&
    (/\b(cover\s*letter|additional\s*information)\b/i.test(signal) ||
      field.name === 'comments')
  ) {
    return { category: 'cover_letter_text' };
  }

  if (
    field.tagName === 'textarea' &&
    /\b(summary|about yourself|tell us about yourself|bio)\b/i.test(signal)
  ) {
    return { category: 'summary' };
  }

  return { category: 'unknown' };
}

/**
 * Maps verified candidate profile data and generated documents onto recognized form fields.
 * Never guesses missing values and never fills uncertain/sensitive fields.
 */
export function buildFieldMappingPlan(
  fields: DetectedFormField[],
  candidate: VerifiedCandidateFillData
): MappedFieldPlan[] {
  const plans: MappedFieldPlan[] = [];

  for (const field of fields) {
    if (!field.isVisible || field.isDisabled) {
      continue;
    }

    if (isSubmitControl(field)) {
      plans.push({
        field,
        category: 'unknown',
        action: 'SKIP',
        confidence: 'HIGH',
        skipReason: 'SUBMIT_BLOCKED',
        requiresManualConfirmation: true,
        explanation: 'Submit buttons are strictly excluded by human-in-the-loop safety rules.',
      });
      continue;
    }

    if (field.currentValue && field.currentValue.trim().length > 0 && field.inputType !== 'file') {
      plans.push({
        field,
        category: 'unknown',
        action: 'SKIP',
        confidence: 'HIGH',
        skipReason: 'ALREADY_FILLED',
        requiresManualConfirmation: false,
        explanation: 'Field already contains a value.',
      });
      continue;
    }

    const { category, sensitiveReason } = classifyFormField(field);

    if (category === 'sensitive_or_uncertain') {
      plans.push({
        field,
        category,
        action: 'SKIP',
        confidence: 'HIGH',
        skipReason: 'SENSITIVE_OR_UNCERTAIN',
        requiresManualConfirmation: true,
        explanation:
          sensitiveReason || 'Sensitive or uncertain field skipped for manual review.',
      });
      continue;
    }

    if (
      field.inputType === 'custom-combobox' ||
      field.inputType === 'checkbox' ||
      field.inputType === 'radio'
    ) {
      plans.push({
        field,
        category,
        action: 'SKIP',
        confidence: 'LOW',
        skipReason: 'UNSUPPORTED_FIELD_TYPE',
        requiresManualConfirmation: true,
        explanation:
          field.inputType === 'custom-combobox'
            ? 'Custom searchable dropdown widget requires manual candidate selection.'
            : 'Checkbox/radio controls require manual candidate selection.',
      });
      continue;
    }

    // Check explicit exact match against verified StandardAnswers for unknown questions
    if (category === 'unknown' && (field.tagName === 'textarea' || field.inputType === 'text')) {
      const labelClean = field.label.trim().toLowerCase();
      const matchedStandard = labelClean
        ? candidate.standardAnswers.find(
            (std) =>
              std.question.trim().toLowerCase() === labelClean ||
              (std.question.trim().length > 10 &&
                labelClean.includes(std.question.trim().toLowerCase()))
          )
        : undefined;

      if (matchedStandard && matchedStandard.answer.trim()) {
        plans.push({
          field,
          category: 'verified_standard_answer',
          action: 'FILL',
          proposedValue: matchedStandard.answer.trim(),
          confidence: 'MEDIUM',
          requiresManualConfirmation: true,
          explanation: `Matched verified Standard Answer: "${matchedStandard.question}"`,
        });
        continue;
      }

      plans.push({
        field,
        category: 'unknown',
        action: 'SKIP',
        confidence: 'LOW',
        skipReason: 'UNVERIFIED_OR_MISSING',
        requiresManualConfirmation: true,
        explanation: 'Unrecognized question — left blank rather than guessing.',
      });
      continue;
    }

    // File uploads
    if (category === 'resume_file') {
      if (candidate.resumeFilePath) {
        plans.push({
          field,
          category,
          action: 'UPLOAD_FILE',
          filePath: candidate.resumeFilePath,
          confidence: 'HIGH',
          requiresManualConfirmation: false,
          explanation: 'Tailored CV PDF file path mapped.',
        });
      } else {
        plans.push({
          field,
          category,
          action: 'SKIP',
          confidence: 'HIGH',
          skipReason: 'MISSING_DOCUMENT',
          requiresManualConfirmation: true,
          explanation: 'No tailored CV PDF generated yet for this application.',
        });
      }
      continue;
    }

    if (category === 'cover_letter_file') {
      if (candidate.coverLetterFilePath) {
        plans.push({
          field,
          category,
          action: 'UPLOAD_FILE',
          filePath: candidate.coverLetterFilePath,
          confidence: 'HIGH',
          requiresManualConfirmation: false,
          explanation: 'Tailored Cover Letter PDF file path mapped.',
        });
      } else {
        plans.push({
          field,
          category,
          action: 'SKIP',
          confidence: 'HIGH',
          skipReason: 'MISSING_DOCUMENT',
          requiresManualConfirmation: true,
          explanation: 'No cover letter PDF generated yet for this application.',
        });
      }
      continue;
    }

    // Verified text/select values
    const valueLookup: Record<string, string | null> = {
      full_name: candidate.fullName,
      first_name: candidate.firstName,
      last_name: candidate.lastName,
      email: candidate.email,
      phone: candidate.phone,
      location: candidate.locationDisplay,
      city: candidate.city,
      country: candidate.country,
      linkedin_url: candidate.linkedInUrl,
      portfolio_url: candidate.portfolioUrl,
      headline: candidate.headline,
      summary: candidate.summary,
      current_company: candidate.currentCompany,
      relevant_work_history: candidate.relevantWorkHistory,
      cover_letter_text: candidate.coverLetterText,
    };

    const rawVal = valueLookup[category];
    const trimmedVal = typeof rawVal === 'string' ? rawVal.trim() : '';

    if (!trimmedVal) {
      plans.push({
        field,
        category,
        action: 'SKIP',
        confidence: 'HIGH',
        skipReason: 'UNVERIFIED_OR_MISSING',
        requiresManualConfirmation: true,
        explanation: `Verified candidate field "${category}" is empty in your profile.`,
      });
      continue;
    }

    if (field.tagName === 'select' && field.options) {
      const exactOption = field.options.find(
        (opt) => opt.toLowerCase() === trimmedVal.toLowerCase()
      );
      if (!exactOption) {
        plans.push({
          field,
          category,
          action: 'SKIP',
          confidence: 'LOW',
          skipReason: 'UNVERIFIED_OR_MISSING',
          requiresManualConfirmation: true,
          explanation: `No exact dropdown option matching "${trimmedVal}".`,
        });
        continue;
      }
      plans.push({
        field,
        category,
        action: 'FILL',
        proposedValue: exactOption,
        confidence: 'HIGH',
        requiresManualConfirmation: false,
        explanation: `Matched exact dropdown option from verified ${category}.`,
      });
      continue;
    }

    if (
      field.inputType === 'checkbox' ||
      field.inputType === 'radio' ||
      field.inputType === 'custom-combobox'
    ) {
      plans.push({
        field,
        category,
        action: 'SKIP',
        confidence: 'LOW',
        skipReason: 'UNSUPPORTED_FIELD_TYPE',
        requiresManualConfirmation: true,
        explanation:
          field.inputType === 'custom-combobox'
            ? 'Custom searchable dropdown widget requires manual candidate selection.'
            : 'Checkbox/radio controls require manual candidate selection.',
      });
      continue;
    }

    plans.push({
      field,
      category,
      action: 'FILL',
      proposedValue: trimmedVal,
      confidence: 'HIGH',
      requiresManualConfirmation: false,
      explanation: `Mapped directly from verified candidate profile (${category}).`,
    });
  }

  return plans;
}
