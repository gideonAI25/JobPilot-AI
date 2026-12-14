export type NotificationChannel = 'TELEGRAM' | 'SYSTEM';

export type NotificationType =
  | 'RUN_COMPLETED'
  | 'RUN_FAILED'
  | 'NO_SUITABLE_JOBS'
  | 'APPLICATIONS_AWAITING_REVIEW'
  | 'UPCOMING_DEADLINES'
  | 'CONNECTION_TEST';

export type NotificationDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface RunCompletedPayload {
  runId: string;
  jobsDiscovered: number;
  duplicatesRemoved: number;
  jobsEvaluated: number;
  qualifiedOpportunities: number;
  applicationsPrepared: number;
  applicationsAwaitingReview: number;
}

export interface RunFailedPayload {
  runId: string;
  runType: string;
  error: string;
  stage?: string;
}

export interface NoSuitableJobsPayload {
  runId: string;
  jobsDiscovered: number;
  duplicatesRemoved: number;
  jobsEvaluated: number;
  minMatchScore?: number;
}

export interface AwaitingReviewApplicationSummary {
  id?: string;
  jobTitle: string;
  company: string;
  matchScore?: number | null;
  eligibility?: string | null;
}

export interface ApplicationsAwaitingReviewPayload {
  runId?: string;
  newlyPreparedCount: number;
  totalAwaitingReview: number;
  applications: AwaitingReviewApplicationSummary[];
}

export interface UpcomingDeadlineItem {
  jobId: string;
  applicationId?: string | null;
  jobTitle: string;
  company: string;
  deadline: string; // ISO string
  hoursRemaining: number;
  applicationStatus?: string | null;
}

export interface UpcomingDeadlinesPayload {
  windowHours: number;
  items: UpcomingDeadlineItem[];
}

export interface SendNotificationRequest {
  channel?: NotificationChannel;
  notificationType: NotificationType;
  title: string;
  message: string;
  dedupeKey?: string;
  allowDuplicate?: boolean;
  runId?: string;
  metadata?: Record<string, unknown>;
}

export interface TransportSendInput {
  recipient?: string;
  title: string;
  message: string;
}

export interface TransportSendResult {
  success: boolean;
  recipient?: string;
  externalId?: string;
  error?: string;
  rateLimited?: boolean;
  retryAfterSeconds?: number;
}

export interface NotificationTransport {
  readonly channel: NotificationChannel;
  isConfigured(): boolean;
  getMaskedRecipient(): string | null;
  send(input: TransportSendInput): Promise<TransportSendResult>;
}

export interface NotificationResult {
  success: boolean;
  notificationId?: string;
  status: NotificationDeliveryStatus | 'SKIPPED_DUPLICATE';
  deduplicated?: boolean;
  externalId?: string;
  error?: string;
  latencyMs?: number;
}

export interface TelegramConfigStatus {
  botTokenConfigured: boolean;
  chatIdConfigured: boolean;
  isReady: boolean;
  maskedChatId: string | null;
  recentCounts: {
    sent: number;
    failed: number;
    pending: number;
  };
}

export interface TelegramConnectionTestResult {
  success: boolean;
  botUsername?: string;
  botFirstName?: string;
  externalMessageId?: string;
  notificationId?: string;
  latencyMs: number;
  error?: string;
}

export interface NotificationHistoryEntry {
  id: string;
  channel: string;
  recipient: string | null;
  notificationType: string;
  title: string | null;
  message: string;
  status: string;
  externalId: string | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  runId: string | null;
}
