import { randomUUID } from 'node:crypto';
import {
  DraftConflictResponseSchema,
  HintEventResponseSchema,
  NoteDocumentSchema,
  PatchConflictResponseSchema,
  PatchDecisionAckSchema,
  PatchDecisionRequestSchema,
  PutDraftAckSchema,
  PutDraftRequestSchema,
  applyPatchOperationToDocument,
  findBlockById,
  hasSymbolicOperators,
  hashBlock,
  normalizeMathSymbols,
  type DraftConflictResponse,
  type HintEventResponse,
  type NoteBlockNode,
  type NoteDocument,
  type PatchConflictResponse,
  type PatchDecisionAck,
  type PatchDecisionKind,
  type PutDraftAck,
} from '@tutorai/contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { TutorAiDb } from './client.js';
import {
  attemptHintEvents,
  budgetLedgers,
  budgetReservations,
  noteRevisions,
  notes,
  patchProposals,
  sourcePassages,
  studyAttempts,
} from './schema.js';

// ============================================================================
// 1. Optimistic Draft Save (Dexie -> PostgreSQL)
// ============================================================================

export interface SaveDraftOptimisticInput {
  noteId: string;
  ownerId: string;
  clientId: string;
  clientSequence: number;
  clientMutationId: string;
  baseRevisionId: string | null;
  document: NoteDocument;
}

export type SaveDraftOptimisticResult =
  | {
      status: 'ok';
      revision: typeof noteRevisions.$inferSelect;
      ack: PutDraftAck;
    }
  | (DraftConflictResponse & {
      serverRevision: typeof noteRevisions.$inferSelect | null;
    });

export async function saveDraftOptimistic(
  db: TutorAiDb,
  rawInput: SaveDraftOptimisticInput,
): Promise<SaveDraftOptimisticResult> {
  const validatedRequest = PutDraftRequestSchema.parse({
    clientId: rawInput.clientId,
    clientSequence: rawInput.clientSequence,
    clientMutationId: rawInput.clientMutationId,
    baseRevisionId: rawInput.baseRevisionId,
    document: rawInput.document,
  });

  return db.transaction(async (tx) => {
    // 1. Serialize mutations on this note with a row-level lock and verify tenant ownership
    const [noteRow] = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, rawInput.noteId), eq(notes.ownerId, rawInput.ownerId)))
      .for('update');

    if (!noteRow) {
      throw new Error(`Note '${rawInput.noteId}' not found for owner '${rawInput.ownerId}'`);
    }

    // 2. Idempotent replay check on unique (noteId, clientMutationId)
    const [existingRevision] = await tx
      .select()
      .from(noteRevisions)
      .where(
        and(
          eq(noteRevisions.noteId, rawInput.noteId),
          eq(noteRevisions.clientMutationId, validatedRequest.clientMutationId),
        ),
      );

    if (existingRevision) {
      const ack = PutDraftAckSchema.parse({
        status: 'ok',
        noteId: rawInput.noteId,
        revisionId: existingRevision.id,
        acknowledgedSequence: existingRevision.clientSequence,
        clientMutationId: existingRevision.clientMutationId,
        idempotentReplay: true,
        savedAt: existingRevision.createdAt.toISOString(),
      });
      return {
        status: 'ok',
        revision: existingRevision,
        ack,
      };
    }

    // 3. Optimistic concurrency check: baseRevisionId MUST match current headRevisionId
    if (noteRow.headRevisionId !== validatedRequest.baseRevisionId) {
      const [serverRevision] = noteRow.headRevisionId
        ? await tx
            .select()
            .from(noteRevisions)
            .where(eq(noteRevisions.id, noteRow.headRevisionId))
        : [undefined];

      if (!serverRevision) {
        throw new Error(
          `Inconsistent note state: headRevisionId '${noteRow.headRevisionId}' missing`,
        );
      }

      const conflict = DraftConflictResponseSchema.parse({
        status: 'conflict',
        httpStatus: 409,
        code: 'DRAFT_CONFLICT',
        noteId: rawInput.noteId,
        clientBaseRevisionId: validatedRequest.baseRevisionId,
        serverRevisionId: serverRevision.id,
        serverDocument: serverRevision.documentJson,
        serverUpdatedAt: serverRevision.createdAt.toISOString(),
        message: `Draft conflict: client base revision '${validatedRequest.baseRevisionId ?? 'null'}' diverges from server head '${serverRevision.id}'.`,
      });

      return {
        ...conflict,
        serverRevision,
      };
    }

    // 4. Commit new immutable revision and advance note head atomically
    const newRevisionId = `rev_${randomUUID()}`;
    const now = new Date();
    const persistedDoc = NoteDocumentSchema.parse({
      ...validatedRequest.document,
      documentId: rawInput.noteId,
      revisionId: newRevisionId,
    });

    const [createdRevision] = await tx
      .insert(noteRevisions)
      .values({
        id: newRevisionId,
        noteId: rawInput.noteId,
        parentRevisionId: noteRow.headRevisionId,
        clientId: validatedRequest.clientId,
        clientSequence: validatedRequest.clientSequence,
        clientMutationId: validatedRequest.clientMutationId,
        origin: 'student_draft',
        documentJson: persistedDoc,
        createdAt: now,
      })
      .returning();

    if (!createdRevision) {
      throw new Error('Failed to insert note revision');
    }

    await tx
      .update(notes)
      .set({
        headRevisionId: newRevisionId,
        headSequence: Math.max(noteRow.headSequence, validatedRequest.clientSequence),
        updatedAt: now,
      })
      .where(eq(notes.id, rawInput.noteId));

    const ack = PutDraftAckSchema.parse({
      status: 'ok',
      noteId: rawInput.noteId,
      revisionId: createdRevision.id,
      acknowledgedSequence: createdRevision.clientSequence,
      clientMutationId: createdRevision.clientMutationId,
      idempotentReplay: false,
      savedAt: now.toISOString(),
    });

    return {
      status: 'ok',
      revision: createdRevision,
      ack,
    };
  });
}

// ============================================================================
// 2. Transactional Patch Decision (409 PATCH_CONFLICT, NEVER mutates conceptProgress)
// ============================================================================

export interface ApplyPatchDecisionInput {
  patchId: string;
  ownerId: string;
  decision: PatchDecisionKind;
  expectedHeadRevisionId: string;
  idempotencyKey: string;
  manualReplacement?: NoteBlockNode;
}

export type ApplyPatchDecisionResult =
  | {
      status: 'ok';
      patch: typeof patchProposals.$inferSelect;
      revision: typeof noteRevisions.$inferSelect | null;
      ack: PatchDecisionAck;
    }
  | PatchConflictResponse;

export async function applyPatchDecision(
  db: TutorAiDb,
  rawInput: ApplyPatchDecisionInput,
): Promise<ApplyPatchDecisionResult> {
  const validated = PatchDecisionRequestSchema.parse({
    decision: rawInput.decision,
    expectedHeadRevisionId: rawInput.expectedHeadRevisionId,
    idempotencyKey: rawInput.idempotencyKey,
    manualReplacement: rawInput.manualReplacement,
  });

  return db.transaction(async (tx) => {
    const [patchRow] = await tx
      .select()
      .from(patchProposals)
      .where(eq(patchProposals.id, rawInput.patchId));

    if (!patchRow) {
      throw new Error(`Patch proposal '${rawInput.patchId}' not found`);
    }

    // Lock parent note row and verify tenant ownership
    const [noteRow] = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, patchRow.noteId), eq(notes.ownerId, rawInput.ownerId)))
      .for('update');

    if (!noteRow) {
      throw new Error(
        `Note '${patchRow.noteId}' not found or unauthorized for owner '${rawInput.ownerId}'`,
      );
    }

    // Re-read patch inside the note-locked critical section
    const [lockedPatch] = await tx
      .select()
      .from(patchProposals)
      .where(eq(patchProposals.id, rawInput.patchId))
      .for('update');

    if (!lockedPatch) {
      throw new Error(`Patch proposal '${rawInput.patchId}' disappeared during lock`);
    }

    // 1. Idempotent replay on identical idempotencyKey
    if (
      lockedPatch.status !== 'pending' &&
      lockedPatch.decisionIdempotencyKey === validated.idempotencyKey &&
      lockedPatch.decision === validated.decision
    ) {
      const [existingRev] = lockedPatch.resultingRevisionId
        ? await tx
            .select()
            .from(noteRevisions)
            .where(eq(noteRevisions.id, lockedPatch.resultingRevisionId))
        : [undefined];

      const ack = PatchDecisionAckSchema.parse({
        status: 'ok',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        decision: validated.decision,
        resultingRevisionId: lockedPatch.resultingRevisionId ?? noteRow.headRevisionId ?? '',
        idempotentReplay: true,
        decidedAt: (lockedPatch.decidedAt ?? new Date()).toISOString(),
      });

      return {
        status: 'ok',
        patch: lockedPatch,
        revision: existingRev ?? null,
        ack,
      };
    }

    const [baseRevision] = await tx
      .select()
      .from(noteRevisions)
      .where(eq(noteRevisions.id, lockedPatch.baseRevisionId));
    const [headRevision] = noteRow.headRevisionId
      ? await tx.select().from(noteRevisions).where(eq(noteRevisions.id, noteRow.headRevisionId))
      : [undefined];

    const baseBlock = baseRevision
      ? (findBlockById(baseRevision.documentJson, lockedPatch.targetBlockId)?.block ?? null)
      : null;
    const currentBlock = headRevision
      ? (findBlockById(headRevision.documentJson, lockedPatch.targetBlockId)?.block ?? null)
      : null;
    const currentBlockHash = currentBlock ? hashBlock(currentBlock) : null;

    // 2. Reject duplicate decision with a different idempotencyKey
    if (lockedPatch.status !== 'pending') {
      return PatchConflictResponseSchema.parse({
        status: 'conflict',
        httpStatus: 409,
        code: 'PATCH_CONFLICT',
        reason: 'PATCH_ALREADY_DECIDED',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        expectedHeadRevisionId: validated.expectedHeadRevisionId,
        currentHeadRevisionId: noteRow.headRevisionId,
        expectedBlockHash: lockedPatch.expectedBlockHash,
        currentBlockHash,
        baseBlock,
        currentBlock,
        proposedReplacement: lockedPatch.replacementJson ?? null,
        message: `Patch '${lockedPatch.id}' was already decided with status '${lockedPatch.status}'.`,
      });
    }

    const now = new Date();

    // 3. Reject decision: records decision cleanly without altering note head
    if (validated.decision === 'reject') {
      const [updatedPatch] = await tx
        .update(patchProposals)
        .set({
          status: 'rejected',
          decision: 'reject',
          decisionIdempotencyKey: validated.idempotencyKey,
          resultingRevisionId: noteRow.headRevisionId,
          decidedAt: now,
        })
        .where(eq(patchProposals.id, lockedPatch.id))
        .returning();

      const ack = PatchDecisionAckSchema.parse({
        status: 'ok',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        decision: 'reject',
        resultingRevisionId: noteRow.headRevisionId ?? lockedPatch.baseRevisionId,
        idempotentReplay: false,
        decidedAt: now.toISOString(),
      });

      return {
        status: 'ok',
        patch: updatedPatch!,
        revision: headRevision ?? null,
        ack,
      };
    }

    // 4. For `accept` / `manual_edit`, verify baseRevisionId, expectedHeadRevisionId, and expectedBlockHash
    if (
      !headRevision ||
      noteRow.headRevisionId !== validated.expectedHeadRevisionId ||
      noteRow.headRevisionId !== lockedPatch.baseRevisionId
    ) {
      return PatchConflictResponseSchema.parse({
        status: 'conflict',
        httpStatus: 409,
        code: 'PATCH_CONFLICT',
        reason: 'HEAD_REVISION_MISMATCH',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        expectedHeadRevisionId: validated.expectedHeadRevisionId,
        currentHeadRevisionId: noteRow.headRevisionId,
        expectedBlockHash: lockedPatch.expectedBlockHash,
        currentBlockHash,
        baseBlock,
        currentBlock,
        proposedReplacement: lockedPatch.replacementJson ?? null,
        message: `Patch conflict: expected head '${validated.expectedHeadRevisionId}' / base '${lockedPatch.baseRevisionId}', but current head is '${noteRow.headRevisionId}'.`,
      });
    }

    if (!currentBlock) {
      return PatchConflictResponseSchema.parse({
        status: 'conflict',
        httpStatus: 409,
        code: 'PATCH_CONFLICT',
        reason: 'TARGET_BLOCK_MISSING',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        expectedHeadRevisionId: validated.expectedHeadRevisionId,
        currentHeadRevisionId: noteRow.headRevisionId,
        expectedBlockHash: lockedPatch.expectedBlockHash,
        currentBlockHash: null,
        baseBlock,
        currentBlock: null,
        proposedReplacement: lockedPatch.replacementJson ?? null,
        message: `Patch conflict: target block '${lockedPatch.targetBlockId}' no longer exists.`,
      });
    }

    if (currentBlockHash !== lockedPatch.expectedBlockHash) {
      return PatchConflictResponseSchema.parse({
        status: 'conflict',
        httpStatus: 409,
        code: 'PATCH_CONFLICT',
        reason: 'TARGET_BLOCK_CHANGED',
        patchId: lockedPatch.id,
        noteId: lockedPatch.noteId,
        expectedHeadRevisionId: validated.expectedHeadRevisionId,
        currentHeadRevisionId: noteRow.headRevisionId,
        expectedBlockHash: lockedPatch.expectedBlockHash,
        currentBlockHash,
        baseBlock,
        currentBlock,
        proposedReplacement: lockedPatch.replacementJson ?? null,
        message: `Patch conflict: target block '${lockedPatch.targetBlockId}' hash changed before merge.`,
      });
    }

    // 5. Transform document, validate with Zod, and commit revision + head + patch decision atomically.
    //    INVARIANT: Never writes to `conceptProgress` or `learningEvidences`.
    const newRevisionId = `rev_${randomUUID()}`;
    const nextDoc = applyPatchOperationToDocument(headRevision.documentJson, {
      patchId: lockedPatch.id,
      targetBlockId: lockedPatch.targetBlockId,
      operation: lockedPatch.operation,
      inlineRange:
        lockedPatch.inlineStart !== null && lockedPatch.inlineEnd !== null
          ? { start: lockedPatch.inlineStart, end: lockedPatch.inlineEnd }
          : undefined,
      replacement: lockedPatch.replacementJson,
      manualReplacement: validated.manualReplacement,
      newRevisionId,
      decidedAtIso: now.toISOString(),
    });

    const [createdRevision] = await tx
      .insert(noteRevisions)
      .values({
        id: newRevisionId,
        noteId: lockedPatch.noteId,
        parentRevisionId: noteRow.headRevisionId,
        clientId: `patch-merge:${rawInput.ownerId}`,
        clientSequence: noteRow.headSequence + 1,
        clientMutationId: `patch:${lockedPatch.id}:${validated.idempotencyKey}`,
        origin:
          validated.decision === 'accept' ? 'ai_patch_accepted' : 'manual_patch_edit',
        patchId: lockedPatch.id,
        documentJson: nextDoc,
        createdAt: now,
      })
      .returning();

    await tx
      .update(notes)
      .set({
        headRevisionId: newRevisionId,
        headSequence: noteRow.headSequence + 1,
        updatedAt: now,
      })
      .where(eq(notes.id, lockedPatch.noteId));

    const [updatedPatch] = await tx
      .update(patchProposals)
      .set({
        status: validated.decision === 'accept' ? 'accepted' : 'manual_edit',
        decision: validated.decision,
        decisionIdempotencyKey: validated.idempotencyKey,
        resultingRevisionId: newRevisionId,
        decidedAt: now,
      })
      .where(eq(patchProposals.id, lockedPatch.id))
      .returning();

    const ack = PatchDecisionAckSchema.parse({
      status: 'ok',
      patchId: lockedPatch.id,
      noteId: lockedPatch.noteId,
      decision: validated.decision,
      resultingRevisionId: newRevisionId,
      idempotentReplay: false,
      decidedAt: now.toISOString(),
    });

    return {
      status: 'ok',
      patch: updatedPatch!,
      revision: createdRevision!,
      ack,
    };
  });
}

// ============================================================================
// 3. Irreversible Hint Recording (`withoutAid = false`, `mode = 'guided_with_hint'`)
// ============================================================================

export async function recordHintIrreversible(
  db: TutorAiDb,
  attemptId: string,
  userId: string,
  hintText = 'Indizio progressivo sbloccato dal tutor.',
): Promise<HintEventResponse> {
  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .select()
      .from(studyAttempts)
      .where(and(eq(studyAttempts.id, attemptId), eq(studyAttempts.ownerId, userId)))
      .for('update');

    if (!attempt) {
      throw new Error(`Study attempt '${attemptId}' not found for user '${userId}'`);
    }

    const existingHints = await tx
      .select({ id: attemptHintEvents.id })
      .from(attemptHintEvents)
      .where(eq(attemptHintEvents.attemptId, attemptId));

    const hintIndex = existingHints.length + 1;
    const hintEventId = `hint_${randomUUID()}`;
    const now = new Date();

    await tx.insert(attemptHintEvents).values({
      id: hintEventId,
      attemptId,
      ownerId: userId,
      hintIndex,
      hintText,
      createdAt: now,
    });

    // Irreversible server-side downgrade: withoutAid = false, mode = 'guided_with_hint'
    await tx
      .update(studyAttempts)
      .set({
        withoutAid: false,
        mode: 'guided_with_hint',
        updatedAt: now,
      })
      .where(eq(studyAttempts.id, attemptId));

    return HintEventResponseSchema.parse({
      hintEventId,
      attemptId,
      hintIndex,
      hintText,
      withoutAid: false,
      mode: 'guided_with_hint',
      createdAt: now.toISOString(),
    });
  });
}

// ============================================================================
// 4. Atomic Per-Account + Global Daily Budget Reservation & Reconciliation
// ============================================================================

export interface ReserveBudgetAtomicInput {
  operationId?: string;
  accountId: string;
  dayKey: string;
  estimatedMicros: number;
  accountCapMicros: number;
  globalCapMicros: number;
}

export type ReserveBudgetAtomicResult =
  | {
      status: 'reserved';
      reservationId: string;
      operationId: string;
      idempotentReplay: boolean;
      remainingAccountMicros: number;
      remainingGlobalMicros: number;
    }
  | {
      status: 'denied';
      reason: 'ACCOUNT_CAP_EXCEEDED' | 'GLOBAL_CAP_EXCEEDED';
      remainingAccountMicros: number;
      remainingGlobalMicros: number;
    };

export async function reserveBudgetAtomic(
  db: TutorAiDb,
  input: ReserveBudgetAtomicInput,
): Promise<ReserveBudgetAtomicResult> {
  if (!Number.isInteger(input.estimatedMicros) || input.estimatedMicros < 0) {
    throw new Error('estimatedMicros must be a non-negative integer');
  }
  if (!Number.isInteger(input.accountCapMicros) || input.accountCapMicros < 0) {
    throw new Error('accountCapMicros must be a non-negative integer');
  }
  if (!Number.isInteger(input.globalCapMicros) || input.globalCapMicros < 0) {
    throw new Error('globalCapMicros must be a non-negative integer');
  }

  const operationId = input.operationId ?? `op_${randomUUID()}`;
  const accountScope = `account:${input.accountId}`;
  const globalScope = 'global';
  const scopes = [accountScope, globalScope].sort();

  return db.transaction(async (tx) => {
    // 1. Ensure ledger rows exist for both scopes without failing on concurrent inserts
    await tx
      .insert(budgetLedgers)
      .values([
        {
          scopeKey: accountScope,
          dayKey: input.dayKey,
          reservedMicros: 0,
          spentMicros: 0,
          capMicros: input.accountCapMicros,
        },
        {
          scopeKey: globalScope,
          dayKey: input.dayKey,
          reservedMicros: 0,
          spentMicros: 0,
          capMicros: input.globalCapMicros,
        },
      ])
      .onConflictDoNothing();

    // 2. Acquire row-level locks in deterministic alphabetical order to prevent deadlocks
    const lockedLedgers = await tx
      .select()
      .from(budgetLedgers)
      .where(
        and(eq(budgetLedgers.dayKey, input.dayKey), inArray(budgetLedgers.scopeKey, scopes)),
      )
      .orderBy(budgetLedgers.scopeKey)
      .for('update');

    const accountLedger = lockedLedgers.find((l) => l.scopeKey === accountScope);
    const globalLedger = lockedLedgers.find((l) => l.scopeKey === globalScope);

    if (!accountLedger || !globalLedger) {
      throw new Error('Failed to lock daily budget ledger rows');
    }

    // 3. Idempotent replay on operationId
    const [existingReservation] = await tx
      .select()
      .from(budgetReservations)
      .where(eq(budgetReservations.operationId, operationId));

    if (existingReservation) {
      const accountUsed = accountLedger.reservedMicros + accountLedger.spentMicros;
      const globalUsed = globalLedger.reservedMicros + globalLedger.spentMicros;
      return {
        status: 'reserved',
        reservationId: existingReservation.id,
        operationId: existingReservation.operationId,
        idempotentReplay: true,
        remainingAccountMicros: Math.max(0, input.accountCapMicros - accountUsed),
        remainingGlobalMicros: Math.max(0, input.globalCapMicros - globalUsed),
      };
    }

    // 4. Enforce BOTH per-account cap and global daily cap atomically
    const accountUsed = accountLedger.reservedMicros + accountLedger.spentMicros;
    const globalUsed = globalLedger.reservedMicros + globalLedger.spentMicros;

    if (accountUsed + input.estimatedMicros > input.accountCapMicros) {
      return {
        status: 'denied',
        reason: 'ACCOUNT_CAP_EXCEEDED',
        remainingAccountMicros: Math.max(0, input.accountCapMicros - accountUsed),
        remainingGlobalMicros: Math.max(0, input.globalCapMicros - globalUsed),
      };
    }

    if (globalUsed + input.estimatedMicros > input.globalCapMicros) {
      return {
        status: 'denied',
        reason: 'GLOBAL_CAP_EXCEEDED',
        remainingAccountMicros: Math.max(0, input.accountCapMicros - accountUsed),
        remainingGlobalMicros: Math.max(0, input.globalCapMicros - globalUsed),
      };
    }

    // 5. Increment reservedMicros on BOTH ledgers and record reservation atomically
    const now = new Date();
    const reservationId = `res_${randomUUID()}`;

    await tx
      .update(budgetLedgers)
      .set({
        reservedMicros: accountLedger.reservedMicros + input.estimatedMicros,
        capMicros: input.accountCapMicros,
        updatedAt: now,
      })
      .where(
        and(eq(budgetLedgers.scopeKey, accountScope), eq(budgetLedgers.dayKey, input.dayKey)),
      );

    await tx
      .update(budgetLedgers)
      .set({
        reservedMicros: globalLedger.reservedMicros + input.estimatedMicros,
        capMicros: input.globalCapMicros,
        updatedAt: now,
      })
      .where(
        and(eq(budgetLedgers.scopeKey, globalScope), eq(budgetLedgers.dayKey, input.dayKey)),
      );

    await tx.insert(budgetReservations).values({
      id: reservationId,
      operationId,
      accountId: input.accountId,
      dayKey: input.dayKey,
      estimatedMicros: input.estimatedMicros,
      actualMicros: null,
      status: 'reserved',
      createdAt: now,
    });

    return {
      status: 'reserved',
      reservationId,
      operationId,
      idempotentReplay: false,
      remainingAccountMicros: input.accountCapMicros - (accountUsed + input.estimatedMicros),
      remainingGlobalMicros: input.globalCapMicros - (globalUsed + input.estimatedMicros),
    };
  });
}

export interface ReconcileBudgetInput {
  reservationId: string;
  actualMicros: number;
  releaseOnly?: boolean;
}

export interface ReconcileBudgetResult {
  reservationId: string;
  status: 'reconciled' | 'released';
  estimatedMicros: number;
  actualMicros: number;
  idempotentReplay: boolean;
}

export async function reconcileBudget(
  db: TutorAiDb,
  input: ReconcileBudgetInput,
): Promise<ReconcileBudgetResult> {
  if (!Number.isInteger(input.actualMicros) || input.actualMicros < 0) {
    throw new Error('actualMicros must be a non-negative integer');
  }

  return db.transaction(async (tx) => {
    const [reservation] = await tx
      .select()
      .from(budgetReservations)
      .where(eq(budgetReservations.id, input.reservationId))
      .for('update');

    if (!reservation) {
      throw new Error(`Budget reservation '${input.reservationId}' not found`);
    }

    if (reservation.status !== 'reserved') {
      return {
        reservationId: reservation.id,
        status: reservation.status === 'released' ? 'released' : 'reconciled',
        estimatedMicros: reservation.estimatedMicros,
        actualMicros: reservation.actualMicros ?? 0,
        idempotentReplay: true,
      };
    }

    const accountScope = `account:${reservation.accountId}`;
    const globalScope = 'global';
    const scopes = [accountScope, globalScope].sort();

    const lockedLedgers = await tx
      .select()
      .from(budgetLedgers)
      .where(
        and(eq(budgetLedgers.dayKey, reservation.dayKey), inArray(budgetLedgers.scopeKey, scopes)),
      )
      .orderBy(budgetLedgers.scopeKey)
      .for('update');

    const accountLedger = lockedLedgers.find((l) => l.scopeKey === accountScope);
    const globalLedger = lockedLedgers.find((l) => l.scopeKey === globalScope);

    if (!accountLedger || !globalLedger) {
      throw new Error('Daily budget ledgers missing during reconciliation');
    }

    const finalSpent = input.releaseOnly ? 0 : input.actualMicros;
    const finalStatus = input.releaseOnly ? 'released' : 'reconciled';
    const now = new Date();

    await tx
      .update(budgetLedgers)
      .set({
        reservedMicros: Math.max(0, accountLedger.reservedMicros - reservation.estimatedMicros),
        spentMicros: accountLedger.spentMicros + finalSpent,
        updatedAt: now,
      })
      .where(
        and(
          eq(budgetLedgers.scopeKey, accountScope),
          eq(budgetLedgers.dayKey, reservation.dayKey),
        ),
      );

    await tx
      .update(budgetLedgers)
      .set({
        reservedMicros: Math.max(0, globalLedger.reservedMicros - reservation.estimatedMicros),
        spentMicros: globalLedger.spentMicros + finalSpent,
        updatedAt: now,
      })
      .where(
        and(
          eq(budgetLedgers.scopeKey, globalScope),
          eq(budgetLedgers.dayKey, reservation.dayKey),
        ),
      );

    await tx
      .update(budgetReservations)
      .set({
        status: finalStatus,
        actualMicros: finalSpent,
        reconciledAt: now,
      })
      .where(eq(budgetReservations.id, reservation.id));

    return {
      reservationId: reservation.id,
      status: finalStatus,
      estimatedMicros: reservation.estimatedMicros,
      actualMicros: finalSpent,
      idempotentReplay: false,
    };
  });
}

// ============================================================================
// 5. Hybrid Passage Search (FTS + Dedicated Symbolic Tokens without Operator Collision)
// ============================================================================

export interface SearchPassagesHybridInput {
  courseId: string;
  query: string;
  normalizedSymbolicQuery?: string;
  limit?: number;
}

export interface SearchPassageHit {
  passage: typeof sourcePassages.$inferSelect;
  score: number;
  matchType: 'symbolic_phrase' | 'symbolic_tokens' | 'lexical';
}

export async function searchPassagesHybrid(
  db: TutorAiDb,
  input: SearchPassagesHybridInput,
): Promise<SearchPassageHit[]> {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const trimmedQuery = input.query.trim();
  const symbolicQuery = (input.normalizedSymbolicQuery ?? normalizeMathSymbols(trimmedQuery)).trim();

  if (!trimmedQuery && !symbolicQuery) {
    return [];
  }

  // When the query contains explicit math operators (SYM_LT, SYM_GT, SYM_IMPLIES, ...),
  // PostgreSQL MUST match against `symbolic_tokens` so plain FTS (which strips `<` / `>`)
  // NEVER conflates `C(a) < C(b)` with `C(a) > C(b)`.
  if (hasSymbolicOperators(symbolicQuery)) {
    const phraseScoreExpr = sql<number>`COALESCE(ts_rank_cd(to_tsvector('simple', ${sourcePassages.symbolicTokens}), phraseto_tsquery('simple', ${symbolicQuery})), 0)`;
    const tokenScoreExpr = sql<number>`COALESCE(ts_rank_cd(to_tsvector('simple', ${sourcePassages.symbolicTokens}), plainto_tsquery('simple', ${symbolicQuery})), 0)`;
    const combinedScoreExpr = sql<number>`(${phraseScoreExpr} * 3.0 + ${tokenScoreExpr})`;
    const isPhraseMatchExpr = sql<boolean>`(to_tsvector('simple', ${sourcePassages.symbolicTokens}) @@ phraseto_tsquery('simple', ${symbolicQuery}))`;

    const rows = await db
      .select({
        passage: sourcePassages,
        score: combinedScoreExpr,
        isPhraseMatch: isPhraseMatchExpr,
      })
      .from(sourcePassages)
      .where(
        and(
          eq(sourcePassages.courseId, input.courseId),
          sql`(
            to_tsvector('simple', ${sourcePassages.symbolicTokens}) @@ phraseto_tsquery('simple', ${symbolicQuery})
            OR to_tsvector('simple', ${sourcePassages.symbolicTokens}) @@ plainto_tsquery('simple', ${symbolicQuery})
          )`,
        ),
      )
      .orderBy(desc(combinedScoreExpr), sourcePassages.orderIndex)
      .limit(limit);

    return rows.map((row) => ({
      passage: row.passage,
      score: Number(row.score),
      matchType: row.isPhraseMatch ? 'symbolic_phrase' : 'symbolic_tokens',
    }));
  }

  // Pure lexical query: combine PostgreSQL FTS with safe case-insensitive substring fallback
  const likePattern = `%${trimmedQuery.replace(/[%_\\]/g, '\\$&')}%`;
  const lexicalScoreExpr = sql<number>`(
    COALESCE(ts_rank_cd(to_tsvector('simple', ${sourcePassages.text}), plainto_tsquery('simple', ${trimmedQuery})), 0)
    + CASE WHEN ${sourcePassages.text} ILIKE ${likePattern} ESCAPE '\\' THEN 0.15 ELSE 0 END
  )`;

  const rows = await db
    .select({
      passage: sourcePassages,
      score: lexicalScoreExpr,
    })
    .from(sourcePassages)
    .where(
      and(
        eq(sourcePassages.courseId, input.courseId),
        sql`(
          to_tsvector('simple', ${sourcePassages.text}) @@ plainto_tsquery('simple', ${trimmedQuery})
          OR ${sourcePassages.text} ILIKE ${likePattern} ESCAPE '\\'
        )`,
      ),
    )
    .orderBy(desc(lexicalScoreExpr), sourcePassages.orderIndex)
    .limit(limit);

  return rows.map((row) => ({
    passage: row.passage,
    score: Number(row.score),
    matchType: 'lexical',
  }));
}
