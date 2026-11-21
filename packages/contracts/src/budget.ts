import { z } from 'zod';

export const OperationStatusSchema = z.enum([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);
export type OperationStatus = z.infer<typeof OperationStatusSchema>;

export const BudgetReservationStatusSchema = z.enum(['reserved', 'reconciled', 'released']);
export type BudgetReservationStatus = z.infer<typeof BudgetReservationStatusSchema>;

export const BudgetReservationSchema = z.object({
  reservationId: z.string().min(1),
  operationId: z.string().min(1),
  accountId: z.string().min(1),
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dayKey must use YYYY-MM-DD format'),
  estimatedMicros: z.number().int().nonnegative(),
  actualMicros: z.number().int().nonnegative().nullable(),
  status: BudgetReservationStatusSchema,
  accountCapMicros: z.number().int().nonnegative(),
  globalCapMicros: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  reconciledAt: z.string().datetime().nullable(),
});
export type BudgetReservation = z.infer<typeof BudgetReservationSchema>;

export const ProviderAttemptOutcomeSchema = z.enum([
  'succeeded',
  'failed_certain',
  'unknown_timeout',
]);
export type ProviderAttemptOutcome = z.infer<typeof ProviderAttemptOutcomeSchema>;

export const ProviderAttemptSchema = z.object({
  providerAttemptId: z.string().min(1),
  operationId: z.string().min(1),
  attemptNumber: z.number().int().positive(),
  provider: z.string().min(1),
  endpoint: z.string().min(1),
  model: z.string().min(1),
  outcome: ProviderAttemptOutcomeSchema,
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  inputTokens: z.number().int().nonnegative().default(0),
  cachedInputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  costMicros: z.number().int().nonnegative().default(0),
  latencyMs: z.number().int().nonnegative().nullable().default(null),
  errorCode: z.string().nullable().default(null),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable().default(null),
});
export type ProviderAttempt = z.infer<typeof ProviderAttemptSchema>;

export const ComplianceMatrixEntrySchema = z.object({
  provider: z.string().min(1),
  endpoint: z.string().min(1),
  model: z.string().min(1),
  region: z.string().min(1),
  noTraining: z.boolean(),
  zeroDataRetention: z.boolean(),
  promptCachingSupported: z.boolean().default(false),
  batchApiAllowed: z.boolean().default(false),
  approvedForProduction: z.boolean().default(false),
  verifiedAt: z.string().datetime().optional(),
  notes: z.string().optional(),
});
export type ComplianceMatrixEntry = z.infer<typeof ComplianceMatrixEntrySchema>;

/**
 * Evaluates whether a provider x endpoint x model x region x retention entry
 * satisfies production privacy requirements (EU/LOCAL residency, no training,
 * and Zero Data Retention when required).
 */
export function isComplianceEntryApproved(
  entry: ComplianceMatrixEntry,
  opts: { requireZdr?: boolean; requireEuOrLocal?: boolean } = {},
): boolean {
  const { requireZdr = true, requireEuOrLocal = true } = opts;
  if (!entry.approvedForProduction || !entry.noTraining) {
    return false;
  }
  if (requireZdr && !entry.zeroDataRetention) {
    return false;
  }
  if (requireEuOrLocal) {
    const region = entry.region.trim().toUpperCase();
    if (region !== 'EU' && region !== 'LOCAL' && !region.startsWith('EU-')) {
      return false;
    }
  }
  return true;
}
