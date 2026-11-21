import { z } from 'zod';
import {
  NoteBlockNodeSchema,
  NoteDocumentSchema,
  extractBlockPlainText,
  findBlockById,
  type NoteBlockNode,
  type NoteDocument,
} from './notes.js';

// ============================================================================
// Optimistic Draft Save (Dexie -> PostgreSQL)
// ============================================================================

export const PutDraftRequestSchema = z.object({
  clientId: z.string().min(1),
  clientSequence: z.number().int().nonnegative(),
  clientMutationId: z.string().min(1),
  baseRevisionId: z.string().min(1).nullable(),
  document: NoteDocumentSchema,
});
export type PutDraftRequest = z.infer<typeof PutDraftRequestSchema>;

export const PutDraftAckSchema = z.object({
  status: z.literal('ok'),
  noteId: z.string().min(1),
  revisionId: z.string().min(1),
  acknowledgedSequence: z.number().int().nonnegative(),
  clientMutationId: z.string().min(1),
  idempotentReplay: z.boolean(),
  savedAt: z.string().datetime(),
});
export type PutDraftAck = z.infer<typeof PutDraftAckSchema>;

export const DraftConflictResponseSchema = z.object({
  status: z.literal('conflict'),
  httpStatus: z.literal(409).default(409),
  code: z.literal('DRAFT_CONFLICT'),
  noteId: z.string().min(1),
  clientBaseRevisionId: z.string().min(1).nullable(),
  serverRevisionId: z.string().min(1).nullable(),
  serverDocument: NoteDocumentSchema,
  serverUpdatedAt: z.string().datetime(),
  message: z.string().min(1),
});
export type DraftConflictResponse = z.infer<typeof DraftConflictResponseSchema>;

// ============================================================================
// Anchors (UTF-16 [start, end) + Block Precondition Hash)
// ============================================================================

export const AnchorStatusSchema = z.enum(['exact', 'mapped', 'ambiguous', 'missing']);
export type AnchorStatus = z.infer<typeof AnchorStatusSchema>;

export const AnchorSchema = z
  .object({
    anchorId: z.string().min(1),
    documentId: z.string().min(1),
    revisionId: z.string().min(1),
    blockId: z.string().min(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().nonnegative(),
    exactQuote: z.string(),
    prefixContext: z.string().default(''),
    suffixContext: z.string().default(''),
    expectedBlockHash: z.string().min(1),
    status: AnchorStatusSchema,
  })
  .refine((val) => val.endOffset >= val.startOffset, {
    message: 'UTF-16 anchor endOffset must be >= startOffset',
    path: ['endOffset'],
  });
export type Anchor = z.infer<typeof AnchorSchema>;

// ============================================================================
// Atomic Didactic Patch Proposals & Decisions (409 PATCH_CONFLICT)
// ============================================================================

export const PatchOperationSchema = z.enum([
  'replaceInlineRange',
  'replaceBlock',
  'insertBlockAfter',
  'resolveDoubtBlock',
]);
export type PatchOperation = z.infer<typeof PatchOperationSchema>;

export const PatchStatusSchema = z.enum([
  'pending',
  'accepted',
  'rejected',
  'manual_edit',
  'superseded',
  'conflicted',
]);
export type PatchStatus = z.infer<typeof PatchStatusSchema>;

export const InlineRangeSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .refine((r) => r.end >= r.start, {
    message: 'Inline range end must be >= start',
    path: ['end'],
  });
export type InlineRange = z.infer<typeof InlineRangeSchema>;

export const PatchProposalSchema = z.object({
  patchId: z.string().min(1),
  noteId: z.string().min(1),
  reviewId: z.string().min(1).optional(),
  baseRevisionId: z.string().min(1),
  anchorId: z.string().min(1),
  targetBlockId: z.string().min(1),
  operation: PatchOperationSchema,
  expectedBlockHash: z.string().min(1),
  inlineRange: InlineRangeSchema.optional(),
  replacement: z.union([NoteBlockNodeSchema, z.string()]).nullable().optional(),
  reason: z.string().min(1),
  citationIds: z.array(z.string().min(1)).default([]),
  reviewAnswerIds: z.array(z.string().min(1)).default([]),
  status: PatchStatusSchema.default('pending'),
});
export type PatchProposal = z.infer<typeof PatchProposalSchema>;

export const PatchDecisionKindSchema = z.enum(['accept', 'reject', 'manual_edit']);
export type PatchDecisionKind = z.infer<typeof PatchDecisionKindSchema>;

export const PatchDecisionRequestSchema = z
  .object({
    decision: PatchDecisionKindSchema,
    expectedHeadRevisionId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    manualReplacement: NoteBlockNodeSchema.optional(),
  })
  .refine((val) => val.decision !== 'manual_edit' || val.manualReplacement !== undefined, {
    message: 'manualReplacement is required when decision is manual_edit',
    path: ['manualReplacement'],
  });
export type PatchDecisionRequest = z.infer<typeof PatchDecisionRequestSchema>;

export const PatchDecisionAckSchema = z.object({
  status: z.literal('ok'),
  patchId: z.string().min(1),
  noteId: z.string().min(1),
  decision: PatchDecisionKindSchema,
  resultingRevisionId: z.string().min(1),
  idempotentReplay: z.boolean(),
  decidedAt: z.string().datetime(),
});
export type PatchDecisionAck = z.infer<typeof PatchDecisionAckSchema>;

export const PatchConflictReasonSchema = z.enum([
  'HEAD_REVISION_MISMATCH',
  'TARGET_BLOCK_CHANGED',
  'TARGET_BLOCK_MISSING',
  'PATCH_ALREADY_DECIDED',
]);
export type PatchConflictReason = z.infer<typeof PatchConflictReasonSchema>;

export const PatchConflictResponseSchema = z.object({
  status: z.literal('conflict'),
  httpStatus: z.literal(409).default(409),
  code: z.literal('PATCH_CONFLICT'),
  reason: PatchConflictReasonSchema,
  patchId: z.string().min(1),
  noteId: z.string().min(1),
  expectedHeadRevisionId: z.string().min(1),
  currentHeadRevisionId: z.string().min(1).nullable(),
  expectedBlockHash: z.string().min(1),
  currentBlockHash: z.string().nullable(),
  baseBlock: NoteBlockNodeSchema.nullable(),
  currentBlock: NoteBlockNodeSchema.nullable(),
  proposedReplacement: z.union([NoteBlockNodeSchema, z.string()]).nullable().optional(),
  message: z.string().min(1),
});
export type PatchConflictResponse = z.infer<typeof PatchConflictResponseSchema>;

/**
 * Pure deterministic patch transformer applied inside a PostgreSQL transaction
 * after `baseRevisionId` and `expectedBlockHash` preconditions have been verified.
 */
export function applyPatchOperationToDocument(
  doc: NoteDocument,
  params: {
    patchId: string;
    targetBlockId: string;
    operation: PatchOperation;
    inlineRange?: InlineRange;
    replacement?: NoteBlockNode | string | null;
    manualReplacement?: NoteBlockNode;
    newRevisionId: string;
    decidedAtIso: string;
  },
): NoteDocument {
  const found = findBlockById(doc, params.targetBlockId);
  if (!found) {
    throw new Error(`Target block '${params.targetBlockId}' not found in document`);
  }

  const nextBlocks = doc.content.content.map((b) => structuredClone(b));
  const target = nextBlocks[found.index]!;

  if (params.manualReplacement) {
    nextBlocks[found.index] = structuredClone(params.manualReplacement);
  } else {
    switch (params.operation) {
      case 'replaceBlock': {
        if (!params.replacement || typeof params.replacement === 'string') {
          throw new Error('replaceBlock requires a canonical NoteBlockNode replacement');
        }
        nextBlocks[found.index] = structuredClone(params.replacement);
        break;
      }

      case 'insertBlockAfter': {
        if (!params.replacement || typeof params.replacement === 'string') {
          throw new Error('insertBlockAfter requires a canonical NoteBlockNode replacement');
        }
        nextBlocks.splice(found.index + 1, 0, structuredClone(params.replacement));
        break;
      }

      case 'replaceInlineRange': {
        if (typeof params.replacement !== 'string' || !params.inlineRange) {
          throw new Error('replaceInlineRange requires string replacement and inlineRange');
        }
        if (
          target.type !== 'paragraph' &&
          target.type !== 'heading' &&
          target.type !== 'doubtBlock'
        ) {
          throw new Error(`replaceInlineRange is not supported on block type '${target.type}'`);
        }
        const currentText = extractBlockPlainText(target);
        const { start, end } = params.inlineRange;
        if (end > currentText.length) {
          throw new Error(
            `UTF-16 range [${start}, ${end}) exceeds block text length ${currentText.length}`,
          );
        }
        const updatedText =
          currentText.slice(0, start) + params.replacement + currentText.slice(end);
        target.content = updatedText.length > 0 ? [{ type: 'text', text: updatedText }] : [];
        break;
      }

      case 'resolveDoubtBlock': {
        if (target.type !== 'doubtBlock') {
          throw new Error(`resolveDoubtBlock requires target to be a doubtBlock, got ${target.type}`);
        }
        target.attrs.status = 'resolved';
        target.attrs.resolvedAt = params.decidedAtIso;
        target.attrs.resolvedByPatchId = params.patchId;
        if (typeof params.replacement === 'string' && params.replacement.length > 0) {
          target.content = [{ type: 'text', text: params.replacement }];
        }
        break;
      }
    }
  }

  return NoteDocumentSchema.parse({
    schemaVersion: 3,
    documentId: doc.documentId,
    revisionId: params.newRevisionId,
    content: {
      type: 'doc',
      content: nextBlocks,
    },
  });
}
