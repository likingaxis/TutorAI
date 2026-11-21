import { z } from 'zod';

export const MathVerdictSchema = z.enum(['corretto', 'errato', 'indeterminato']);
export type MathVerdict = z.infer<typeof MathVerdictSchema>;

export const MathVariableDomainSchema = z.enum(['real', 'positive', 'integer', 'complex']);
export type MathVariableDomain = z.infer<typeof MathVariableDomainSchema>;

export const MathVerifyRequestSchema = z.object({
  studentLatex: z.string().min(1).max(512),
  expectedLatex: z.string().min(1).max(512),
  variables: z.record(z.string(), MathVariableDomainSchema).default({}),
  domainConstraints: z.array(z.string().min(1)).default([]),
  checkDomain: z.boolean().default(true),
  timeoutSeconds: z.number().positive().max(10).default(2.0),
});
export type MathVerifyRequest = z.infer<typeof MathVerifyRequestSchema>;

export const MathVerifyResponseSchema = z.object({
  verdict: MathVerdictSchema,
  equivalentAlgebraically: z.boolean().nullable(),
  domain: z.string().nullable(),
  domainMatches: z.boolean().nullable(),
  domainMismatch: z.boolean(),
  missingDomainExclusions: z.array(z.string()).default([]),
  extraDomainExclusions: z.array(z.string()).default([]),
  normalizedStudent: z.string().nullable().default(null),
  normalizedExpected: z.string().nullable().default(null),
  diagnostic: z.string().min(1),
});
export type MathVerifyResponse = z.infer<typeof MathVerifyResponseSchema>;

export const ConfidenceLevelSchema = z.enum(['low', 'medium', 'high']);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export const AttemptModeSchema = z.enum([
  'certified_no_aid',
  'guided_with_hint',
  'practice_unverified',
]);
export type AttemptMode = z.infer<typeof AttemptModeSchema>;

export const AttemptKindSchema = z.enum([
  'mcq',
  'open',
  'mixed',
  'handwritten_photo',
  'feynman',
]);
export type AttemptKind = z.infer<typeof AttemptKindSchema>;

export const ConceptMasteryStatusSchema = z.enum([
  'not_studied',
  'in_progress',
  'studied_unverified',
  'needs_review',
  'demonstrated_no_aid',
]);
export type ConceptMasteryStatus = z.infer<typeof ConceptMasteryStatusSchema>;

export const RecallCompletedBySchema = z.enum(['quiz', 'manual']);
export type RecallCompletedBy = z.infer<typeof RecallCompletedBySchema>;

export const ExportModeSchema = z.enum(['personal_export', 'public_share']);
export type ExportMode = z.infer<typeof ExportModeSchema>;

/**
 * Client-submitted attempt payload.
 *
 * `.strict()` guarantees that a client can NEVER smuggle an authoritative
 * oracle verdict (`verdict`, `oracleVerdict`, `isCorrect`, `withoutAid`, `mode`,
 * `fsrsDelta`, etc.) — all evaluation authority lives strictly on the server.
 */
export const SubmitAttemptRequestSchema = z
  .object({
    attemptId: z.string().min(1),
    promptVersion: z.number().int().positive().default(1),
    answerType: z.enum(['mcq', 'latex', 'text', 'photo']),
    selectedOptionId: z.string().min(1).optional(),
    answerLatex: z.string().max(2000).optional(),
    answerText: z.string().max(10000).optional(),
    photoAssetId: z.string().min(1).optional(),
    confidence: ConfidenceLevelSchema,
    offlineSubmitted: z.boolean().default(false),
    clientSubmittedAt: z.string().datetime().optional(),
  })
  .strict();
export type SubmitAttemptRequest = z.infer<typeof SubmitAttemptRequestSchema>;

export const HintEventResponseSchema = z.object({
  hintEventId: z.string().min(1),
  attemptId: z.string().min(1),
  hintIndex: z.number().int().positive(),
  hintText: z.string().min(1),
  withoutAid: z.literal(false),
  mode: z.literal('guided_with_hint'),
  createdAt: z.string().datetime(),
});
export type HintEventResponse = z.infer<typeof HintEventResponseSchema>;
