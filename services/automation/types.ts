import { JobSourceAdapter, FetchOptions } from '@/services/discovery/types';
import { SelectionConfig } from '@/services/selection/types';
import { NotificationTransport } from '@/services/notifications/types';

export type AutomationTrigger = 'SCHEDULED_CRON' | 'MANUAL' | 'CLI';

export type PipelineRunStatus =
  | 'COMPLETED'
  | 'PARTIAL_SUCCESS'
  | 'FAILED'
  | 'SKIPPED_OVERLAP'
  | 'SKIPPED_DISABLED';

export interface PipelineRunOptions {
  trigger?: AutomationTrigger;
  profileId?: string;
  adapters?: JobSourceAdapter[];
  discoveryOptions?: Omit<FetchOptions, 'automationRunId' | 'notify'>;
  skipDiscovery?: boolean;
  maxEvaluationsPerRun?: number; // Default: 25
  evaluationDelayMs?: number; // Pacing between Gemini evaluation calls (default: 1000ms)
  generationDelayMs?: number; // Pacing between Gemini document generation calls (default: 800ms)
  selectionConfig?: Partial<SelectionConfig>; // Default maxSelectionLimit: 3
  notifyTelegram?: boolean; // Defaults to isTelegramConfigured()
  notificationTransport?: NotificationTransport; // Optional mock/custom transport for tests
  checkDeadlines?: boolean; // Default: true
  deadlineWindowHours?: number; // Default: 72
  staleLockTimeoutMs?: number; // Default: 30 minutes (1800000ms)
  lockFilePath?: string; // Override lock file path for isolated tests
  aiProviderId?: string;
  onProgress?: (stage: string, message: string) => void;
}

export interface PipelineDiscoveryStats {
  executed: boolean;
  sourcesPolled: number;
  rawFetched: number;
  duplicatesRemoved: number;
  invalidSkipped: number;
  newJobsSaved: number;
  savedJobIds: string[];
  errors: string[];
}

export interface PipelineEvaluationStats {
  jobsFoundToEvaluate: number;
  evaluatedCount: number;
  eligibleCount: number;
  unclearCount: number;
  ineligibleCount: number;
  rateLimitRetries: number;
  errors: string[];
}

export interface PipelineSelectionStats {
  totalEvaluatedConsidered: number;
  qualifiedCount: number;
  selectedCount: number;
  configuredLimit: number;
  selectedJobIds: string[];
  recoveredPreparingCount: number;
}

export interface PipelinePreparationStats {
  applicationsAttempted: number;
  applicationsPrepared: number;
  cvGeneratedCount: number;
  coverLetterGeneratedCount: number;
  answersGeneratedCount: number;
  movedToReviewQueueCount: number;
  preparedApplicationIds: string[];
  errors: string[];
}

export interface PipelineNotificationStats {
  attempted: boolean;
  summarySent: boolean;
  reviewAlertSent: boolean;
  noJobsAlertSent: boolean;
  failureAlertSent: boolean;
  deadlineAlertSent: boolean;
  deduplicatedCount: number;
  errors: string[];
}

export interface PipelineRunReport {
  automationRunId: string;
  status: PipelineRunStatus;
  trigger: AutomationTrigger;
  startTime: Date;
  completionTime: Date;
  durationMs: number;
  staleRunsRecovered: number;
  overlapReason?: string;
  discovery: PipelineDiscoveryStats;
  evaluation: PipelineEvaluationStats;
  selection: PipelineSelectionStats;
  preparation: PipelinePreparationStats;
  notifications: PipelineNotificationStats;
  errors: string[];
}
