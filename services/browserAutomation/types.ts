import type { Page } from 'playwright';

export type SupportedPlatform =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'generic-test'
  | 'unsupported';

export type CandidateFieldCategory =
  | 'full_name'
  | 'first_name'
  | 'last_name'
  | 'email'
  | 'phone'
  | 'location'
  | 'city'
  | 'country'
  | 'linkedin_url'
  | 'portfolio_url'
  | 'headline'
  | 'summary'
  | 'current_company'
  | 'relevant_work_history'
  | 'resume_file'
  | 'cover_letter_text'
  | 'cover_letter_file'
  | 'verified_standard_answer'
  | 'sensitive_or_uncertain'
  | 'unknown';

export type FieldSkipReason =
  | 'SUBMIT_BLOCKED'
  | 'SENSITIVE_OR_UNCERTAIN'
  | 'UNVERIFIED_OR_MISSING'
  | 'ALREADY_FILLED'
  | 'UNSUPPORTED_FIELD_TYPE'
  | 'PLATFORM_FILLING_NOT_IMPLEMENTED'
  | 'MISSING_DOCUMENT';

export interface DetectedFormField {
  fieldId: string;
  selector: string;
  tagName: 'input' | 'textarea' | 'select';
  inputType: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  ariaLabel: string;
  required: boolean;
  isVisible: boolean;
  isDisabled: boolean;
  currentValue: string;
  options?: string[];
}

export interface MappedFieldPlan {
  field: DetectedFormField;
  category: CandidateFieldCategory;
  action: 'FILL' | 'UPLOAD_FILE' | 'SKIP';
  proposedValue?: string;
  filePath?: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  skipReason?: FieldSkipReason;
  requiresManualConfirmation: boolean;
  explanation: string;
}

export interface SafetyGuardCheckResult {
  safe: boolean;
  blockedReason?:
    | 'INVALID_URL'
    | 'LINKEDIN_LOGIN_BLOCKED'
    | 'CAPTCHA_DETECTED'
    | 'AUTH_WALL_DETECTED'
    | 'ACCESS_RESTRICTED'
    | 'DISALLOWED_SUBMIT_ACTION';
  details?: string;
}

export interface BrowserSessionConfig {
  headless?: boolean;
  keepOpen?: boolean;
  timeoutMs?: number;
}

export interface VerifiedCandidateFillData {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  locationDisplay: string;
  linkedInUrl: string;
  portfolioUrl: string;
  headline: string;
  summary: string;
  currentCompany: string;
  relevantWorkHistory: string;
  resumeFilePath: string | null;
  resumeFilename: string | null;
  coverLetterFilePath: string | null;
  coverLetterFilename: string | null;
  coverLetterText: string | null;
  standardAnswers: Array<{ question: string; answer: string; category: string }>;
}

export type DocumentUploadOutcomeStatus =
  | 'UPLOADED'
  | 'FILLED_TEXT'
  | 'SKIPPED_MISSING_DOCUMENT'
  | 'NOT_PRESENT'
  | 'FAILED';

export interface DocumentUploadSummary {
  resume: {
    status: DocumentUploadOutcomeStatus;
    filename?: string;
    reason?: string;
  };
  coverLetter: {
    status: DocumentUploadOutcomeStatus;
    filename?: string;
    reason?: string;
  };
}

export interface PlatformAdapterMetadata {
  id: SupportedPlatform;
  displayName: string;
  domains: string[];
  isFillingImplemented: boolean;
  notes: string;
}

export interface AdapterFillExecutionResult {
  filled: Array<{ label: string; category: CandidateFieldCategory; selector: string }>;
  skipped: Array<{
    label: string;
    category: CandidateFieldCategory;
    reason: string;
    requiresManualConfirmation: boolean;
    skipReason?: FieldSkipReason;
  }>;
  documentUploadStatus?: DocumentUploadSummary;
}

export interface ApplicationPlatformAdapter {
  readonly metadata: PlatformAdapterMetadata;
  matchesUrl(url: string): boolean;
  detectOnPage?(page: Page): Promise<boolean>;
  recognizeFields?(page: Page): Promise<DetectedFormField[]>;
  fillFields?(
    page: Page,
    plans: MappedFieldPlan[]
  ): Promise<AdapterFillExecutionResult>;
}

export interface BrowserPrefillRequest {
  applicationId: string;
  targetUrl?: string;
  sessionConfig?: BrowserSessionConfig;
  explicitUserAction: boolean; // Must be true (dashboard "Open & Pre-fill" click or explicit test call)
  allowControlledTestPages?: boolean;
}

export type AutomationPrefillStatus =
  | 'PREFILLED_FOR_REVIEW'
  | 'RECOGNIZED_PLATFORM_NOT_IMPLEMENTED'
  | 'BLOCKED_CAPTCHA'
  | 'BLOCKED_AUTH_OR_RESTRICTION'
  | 'BLOCKED_LINKEDIN_AUTH'
  | 'FAILED';

export interface AutomationPrefillResult {
  success: boolean;
  sessionId: string;
  applicationId: string;
  targetUrl: string;
  platform: SupportedPlatform;
  platformDisplayName: string;
  isPlatformFillingImplemented: boolean;
  status: AutomationPrefillStatus;
  browserKeptOpen: boolean;
  safetyCheck: SafetyGuardCheckResult;
  recognizedFieldsCount: number;
  filledFields: Array<{
    label: string;
    category: CandidateFieldCategory;
    selector: string;
  }>;
  skippedFields: Array<{
    label: string;
    category: CandidateFieldCategory;
    reason: string;
    requiresManualConfirmation: boolean;
  }>;
  attentionFields: Array<{
    label: string;
    category: CandidateFieldCategory;
    reason: string;
  }>;
  unsupportedFields: Array<{
    label: string;
    category: CandidateFieldCategory;
    reason: string;
  }>;
  documentUploadStatus: DocumentUploadSummary;
  neverSubmittedGuarantee: true;
  durationMs: number;
  error?: string;
}
