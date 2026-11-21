import {
  hashBlock,
  normalizeMathSymbols,
  type NoteBlockNode,
  type NoteDocument,
} from '@tutorai/contracts';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyPatchDecision,
  attemptHintEvents,
  budgetLedgers,
  conceptProgress,
  concepts,
  courseUnits,
  courses,
  createPgliteDb,
  didacticReviews,
  noteAnchors,
  noteRevisions,
  notes,
  patchProposals,
  recallReminders,
  reconcileBudget,
  recordHintIrreversible,
  reserveBudgetAtomic,
  saveDraftOptimistic,
  searchPassagesHybrid,
  sourcePassages,
  sourceRegions,
  sourceVersions,
  sources,
  studyAttempts,
  userPreferences,
  users,
  type TutorAiPgliteDb,
} from '../src/index.js';
import type { PGlite } from '@electric-sql/pglite';

function makeLamportDoc(revisionId: string, bodyText: string): NoteDocument {
  return {
    schemaVersion: 3,
    documentId: 'note-lamport',
    revisionId,
    content: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { blockId: 'h-lamport', level: 1, origin: 'student' },
          content: [{ type: 'text', text: 'Orologi logici di Lamport' }],
        },
        {
          type: 'paragraph',
          attrs: { blockId: 'b-causal', origin: 'student' },
          content: [{ type: 'text', text: bodyText }],
        },
        {
          type: 'doubtBlock',
          attrs: { blockId: 'd-1', status: 'open', origin: 'student' },
          content: [{ type: 'text', text: 'C(a) < C(b) basta per dedurre causalità?' }],
        },
      ],
    },
  };
}

describe('@tutorai/db — real PostgreSQL (PGlite) integration tests', () => {
  let db: TutorAiPgliteDb;
  let client: PGlite;

  beforeEach(async () => {
    const setup = await createPgliteDb();
    db = setup.db;
    client = setup.client;

    await db.insert(users).values([
      { id: 'user-luca', email: 'luca@example.edu', displayName: 'Luca' },
      { id: 'user-anna', email: 'anna@example.edu', displayName: 'Anna' },
    ]);
    await db.insert(userPreferences).values({ userId: 'user-luca' });
    await db.insert(courses).values([
      {
        id: 'course-sd',
        ownerId: 'user-luca',
        title: 'Sistemi Distribuiti',
        track: 'lesson_by_lesson',
      },
      {
        id: 'course-other',
        ownerId: 'user-anna',
        title: 'Reti di Calcolatori',
        track: 'exam_prep',
      },
    ]);
    await db.insert(courseUnits).values({
      id: 'unit-lamport',
      courseId: 'course-sd',
      moduleTitle: 'Tempo e ordinamento',
      lessonTitle: 'Orologi logici',
      title: 'Causalità e timestamp',
      objective: 'Distinguere ordine dei timestamp e causalità',
    });
    await db.insert(concepts).values({
      id: 'concept-lamport',
      courseId: 'course-sd',
      unitId: 'unit-lamport',
      name: 'Timestamp di Lamport',
    });
    await db.insert(conceptProgress).values({
      ownerId: 'user-luca',
      conceptId: 'concept-lamport',
      status: 'studied_unverified',
    });
  });

  afterEach(async () => {
    await client.close();
  });

  it('defaults user_preferences.show_studio_sources to false and persists FSRS / reminder fields', async () => {
    const [prefs] = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, 'user-luca'));
    expect(prefs?.showStudioSources).toBe(false);

    await db.insert(recallReminders).values({
      id: 'rem-1',
      ownerId: 'user-luca',
      courseId: 'course-sd',
      conceptId: 'concept-lamport',
      dueAt: new Date('2026-11-25T09:00:00.000Z'),
      source: 'fsrs',
      completedBy: null,
    });

    const [rem] = await db.select().from(recallReminders).where(eq(recallReminders.id, 'rem-1'));
    expect(rem?.source).toBe('fsrs');
    expect(rem?.completedBy).toBeNull();
  });

  it('searchPassagesHybrid distinguishes C(a) < C(b) from C(a) > C(b) with zero collision', async () => {
    await db.insert(sources).values([
      {
        id: 'src-1',
        courseId: 'course-sd',
        ownerId: 'user-luca',
        filename: 'lamport.pdf',
        mimeType: 'application/pdf',
        role: 'slide',
        storageKey: 'courses/course-sd/lamport.pdf',
        sha256: 'abc123',
        status: 'ready',
      },
      {
        id: 'src-other',
        courseId: 'course-other',
        ownerId: 'user-anna',
        filename: 'other.pdf',
        mimeType: 'application/pdf',
        role: 'slide',
        storageKey: 'courses/course-other/other.pdf',
        sha256: 'def456',
        status: 'ready',
      },
    ]);
    await db.insert(sourceVersions).values([
      {
        id: 'sv-1',
        sourceId: 'src-1',
        versionNumber: 1,
        parserVersion: 'stem-worker-0.1.0',
      },
      {
        id: 'sv-other',
        sourceId: 'src-other',
        versionNumber: 1,
        parserVersion: 'stem-worker-0.1.0',
      },
    ]);

    const ltText = 'Se A happened-before B, allora C(a) < C(b). Il viceversa non vale.';
    const gtText = 'Se invece C(a) > C(b), allora A non può precedere causalmente B.';
    const leText = 'Nel clock vettoriale confrontiamo V(a) <= V(b) componente per componente.';

    await db.insert(sourcePassages).values([
      {
        id: 'p-lt',
        sourceVersionId: 'sv-1',
        courseId: 'course-sd',
        pageIndex: 13,
        pageLabel: '14',
        orderIndex: 1,
        text: ltText,
        symbolicTokens: normalizeMathSymbols(ltText),
      },
      {
        id: 'p-gt',
        sourceVersionId: 'sv-1',
        courseId: 'course-sd',
        pageIndex: 14,
        pageLabel: '15',
        orderIndex: 2,
        text: gtText,
        symbolicTokens: normalizeMathSymbols(gtText),
      },
      {
        id: 'p-le',
        sourceVersionId: 'sv-1',
        courseId: 'course-sd',
        pageIndex: 15,
        pageLabel: '16',
        orderIndex: 3,
        text: leText,
        symbolicTokens: normalizeMathSymbols(leText),
      },
      {
        id: 'p-other-course',
        sourceVersionId: 'sv-other',
        courseId: 'course-other',
        pageIndex: 0,
        pageLabel: '1',
        orderIndex: 1,
        text: ltText,
        symbolicTokens: normalizeMathSymbols(ltText),
      },
    ]);

    await db.insert(sourceRegions).values({
      id: 'reg-14',
      sourceVersionId: 'sv-1',
      courseId: 'course-sd',
      passageId: 'p-lt',
      pageIndex: 13,
      pageLabel: '14',
      x0: 0.1,
      y0: 0.2,
      x1: 0.85,
      y1: 0.45,
      reliability: 'verified_region',
    });

    const ltHits = await searchPassagesHybrid(db, {
      courseId: 'course-sd',
      query: 'C(a) < C(b)',
      normalizedSymbolicQuery: normalizeMathSymbols('C(a) < C(b)'),
    });
    expect(ltHits.map((h) => h.passage.id)).toEqual(['p-lt']);
    expect(ltHits[0]?.matchType).toBe('symbolic_phrase');

    const gtHits = await searchPassagesHybrid(db, {
      courseId: 'course-sd',
      query: 'C(a) > C(b)',
      normalizedSymbolicQuery: normalizeMathSymbols('C(a) > C(b)'),
    });
    expect(gtHits.map((h) => h.passage.id)).toEqual(['p-gt']);
    expect(gtHits[0]?.matchType).toBe('symbolic_phrase');

    const lexicalHits = await searchPassagesHybrid(db, {
      courseId: 'course-sd',
      query: 'clock vettoriale',
    });
    expect(lexicalHits.map((h) => h.passage.id)).toEqual(['p-le']);
    expect(lexicalHits[0]?.matchType).toBe('lexical');
  });

  it('handles Tablet-offline + PC-patch scenario with exact 409 DRAFT_CONFLICT, 409 PATCH_CONFLICT, idempotency, and zero mastery promotion', async () => {
    await db.insert(notes).values({
      id: 'note-lamport',
      courseId: 'course-sd',
      unitId: 'unit-lamport',
      ownerId: 'user-luca',
      title: 'Appunti Lamport',
    });

    const initialDoc = makeLamportDoc(
      'rev-init',
      'Se C(A) < C(B), allora A ha causato B.',
    );

    // 1. Initial draft saved from PC -> rev1
    const firstSave = await saveDraftOptimistic(db, {
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      clientId: 'pc-chrome',
      clientSequence: 1,
      clientMutationId: 'mut-pc-1',
      baseRevisionId: null,
      document: initialDoc,
    });
    expect(firstSave.status).toBe('ok');
    if (firstSave.status !== 'ok') throw new Error('Expected ok');
    const rev1Id = firstSave.revision.id;
    expect(firstSave.ack.idempotentReplay).toBe(false);

    // Idempotent retry on identical clientMutationId returns same rev1Id without duplicating revision
    const firstSaveReplay = await saveDraftOptimistic(db, {
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      clientId: 'pc-chrome',
      clientSequence: 1,
      clientMutationId: 'mut-pc-1',
      baseRevisionId: null,
      document: initialDoc,
    });
    expect(firstSaveReplay.status).toBe('ok');
    if (firstSaveReplay.status !== 'ok') throw new Error('Expected ok');
    expect(firstSaveReplay.revision.id).toBe(rev1Id);
    expect(firstSaveReplay.ack.idempotentReplay).toBe(true);

    // 2. Didactic review + anchor + patch proposed against rev1
    const targetBlock = firstSave.revision.documentJson.content.content[1]!;
    const expectedHash = hashBlock(targetBlock);
    const correctedBlock: NoteBlockNode = {
      type: 'paragraph',
      attrs: { blockId: 'b-causal', origin: 'student' },
      content: [
        {
          type: 'text',
          text: 'Se A happened-before B, allora C(A) < C(B); il viceversa non è garantito.',
        },
      ],
    };

    await db.insert(noteAnchors).values({
      id: 'anc-1',
      noteId: 'note-lamport',
      revisionId: rev1Id,
      blockId: 'b-causal',
      startOffset: 0,
      endOffset: 38,
      exactQuote: 'Se C(A) < C(B), allora A ha causato B.',
      expectedBlockHash: expectedHash,
      status: 'exact',
    });
    await db.insert(didacticReviews).values({
      id: 'review-1',
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      baseRevisionId: rev1Id,
      openDoubtBlockIds: ['d-1'],
    });
    await db.insert(patchProposals).values({
      id: 'patch-1',
      noteId: 'note-lamport',
      reviewId: 'review-1',
      anchorId: 'anc-1',
      baseRevisionId: rev1Id,
      targetBlockId: 'b-causal',
      operation: 'replaceBlock',
      expectedBlockHash: expectedHash,
      replacementJson: correctedBlock,
      reason: 'Corregge inversione implicazione causale',
      citationIds: ['passaggio-14'],
    });

    // 3. PC accepts patch-1 -> rev2
    const pcAccept = await applyPatchDecision(db, {
      patchId: 'patch-1',
      ownerId: 'user-luca',
      decision: 'accept',
      expectedHeadRevisionId: rev1Id,
      idempotencyKey: 'idem-pc-accept-1',
    });
    expect(pcAccept.status).toBe('ok');
    if (pcAccept.status !== 'ok') throw new Error('Expected ok');
    const rev2Id = pcAccept.ack.resultingRevisionId;
    expect(pcAccept.ack.idempotentReplay).toBe(false);

    // Retry of the exact same patch decision is idempotent
    const pcAcceptReplay = await applyPatchDecision(db, {
      patchId: 'patch-1',
      ownerId: 'user-luca',
      decision: 'accept',
      expectedHeadRevisionId: rev1Id,
      idempotencyKey: 'idem-pc-accept-1',
    });
    expect(pcAcceptReplay.status).toBe('ok');
    if (pcAcceptReplay.status !== 'ok') throw new Error('Expected ok');
    expect(pcAcceptReplay.ack.idempotentReplay).toBe(true);
    expect(pcAcceptReplay.ack.resultingRevisionId).toBe(rev2Id);

    // INVARIANT: Accepting a patch MUST NEVER promote conceptProgress!
    const [progressAfterPatch] = await db
      .select()
      .from(conceptProgress)
      .where(
        and(
          eq(conceptProgress.ownerId, 'user-luca'),
          eq(conceptProgress.conceptId, 'concept-lamport'),
        ),
      );
    expect(progressAfterPatch?.status).toBe('studied_unverified');

    // 4. Tablet reconnects after offline edits based on stale rev1 -> 409 DRAFT_CONFLICT!
    const tabletStaleDoc = makeLamportDoc(
      rev1Id,
      'Modifica offline dal tablet ancora basata su rev1.',
    );
    const tabletSave = await saveDraftOptimistic(db, {
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      clientId: 'tablet-ipad',
      clientSequence: 2,
      clientMutationId: 'mut-tablet-offline-1',
      baseRevisionId: rev1Id,
      document: tabletStaleDoc,
    });
    expect(tabletSave.status).toBe('conflict');
    if (tabletSave.status !== 'conflict') throw new Error('Expected conflict');
    expect(tabletSave.httpStatus).toBe(409);
    expect(tabletSave.code).toBe('DRAFT_CONFLICT');
    expect(tabletSave.serverRevisionId).toBe(rev2Id);

    // Server head MUST remain rev2 (zero silent overwrite!)
    const [noteAfterConflict] = await db
      .select()
      .from(notes)
      .where(eq(notes.id, 'note-lamport'));
    expect(noteAfterConflict?.headRevisionId).toBe(rev2Id);

    // 5. Reverse scenario: patch-2 created on rev2, but tablet saves rev3 modifying target block first -> 409 PATCH_CONFLICT!
    const rev2Block = pcAccept.revision!.documentJson.content.content[1]!;
    const rev2BlockHash = hashBlock(rev2Block);
    await db.insert(patchProposals).values({
      id: 'patch-2',
      noteId: 'note-lamport',
      baseRevisionId: rev2Id,
      targetBlockId: 'b-causal',
      operation: 'replaceBlock',
      expectedBlockHash: rev2BlockHash,
      replacementJson: {
        type: 'paragraph',
        attrs: { blockId: 'b-causal', origin: 'student' },
        content: [{ type: 'text', text: 'Proposta AI alternativa su rev2.' }],
      },
      reason: 'Ulteriore chiarimento',
    });

    // Tablet syncs on rev2 and writes rev3
    const tabletRev3 = await saveDraftOptimistic(db, {
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      clientId: 'tablet-ipad',
      clientSequence: 3,
      clientMutationId: 'mut-tablet-sync-3',
      baseRevisionId: rev2Id,
      document: makeLamportDoc(rev2Id, 'Riscrittura personale dallo studente sul tablet.'),
    });
    expect(tabletRev3.status).toBe('ok');
    if (tabletRev3.status !== 'ok') throw new Error('Expected ok');

    // PC tries to apply patch-2 expecting rev2 -> 409 PATCH_CONFLICT!
    const stalePatchAttempt = await applyPatchDecision(db, {
      patchId: 'patch-2',
      ownerId: 'user-luca',
      decision: 'accept',
      expectedHeadRevisionId: rev2Id,
      idempotencyKey: 'idem-pc-accept-2',
    });
    expect(stalePatchAttempt.status).toBe('conflict');
    if (stalePatchAttempt.status !== 'conflict') throw new Error('Expected conflict');
    expect(stalePatchAttempt.httpStatus).toBe(409);
    expect(stalePatchAttempt.code).toBe('PATCH_CONFLICT');
    expect(stalePatchAttempt.currentHeadRevisionId).toBe(tabletRev3.revision.id);
    expect(stalePatchAttempt.expectedBlockHash).toBe(rev2BlockHash);
    expect(stalePatchAttempt.currentBlockHash).not.toBe(rev2BlockHash);
    expect(stalePatchAttempt.baseBlock).toBeTruthy();
    expect(stalePatchAttempt.currentBlock).toBeTruthy();
  });

  it('reserveBudgetAtomic enforces both per-account and global daily caps atomically and reconciles accurately', async () => {
    const dayKey = '2026-11-21';

    // 1. Account cap = 100_000, Global cap = 150_000
    const res1 = await reserveBudgetAtomic(db, {
      operationId: 'op-1',
      accountId: 'user-luca',
      dayKey,
      estimatedMicros: 70_000,
      accountCapMicros: 100_000,
      globalCapMicros: 150_000,
    });
    expect(res1.status).toBe('reserved');
    if (res1.status !== 'reserved') throw new Error('Expected reserved');
    expect(res1.remainingAccountMicros).toBe(30_000);
    expect(res1.remainingGlobalMicros).toBe(80_000);

    // Idempotent replay on same operationId does NOT double-charge
    const res1Replay = await reserveBudgetAtomic(db, {
      operationId: 'op-1',
      accountId: 'user-luca',
      dayKey,
      estimatedMicros: 70_000,
      accountCapMicros: 100_000,
      globalCapMicros: 150_000,
    });
    expect(res1Replay.status).toBe('reserved');
    if (res1Replay.status !== 'reserved') throw new Error('Expected reserved');
    expect(res1Replay.idempotentReplay).toBe(true);
    expect(res1Replay.remainingAccountMicros).toBe(30_000);

    // 2. Exceeding per-account cap is denied cleanly
    const res2Denied = await reserveBudgetAtomic(db, {
      operationId: 'op-2',
      accountId: 'user-luca',
      dayKey,
      estimatedMicros: 40_000,
      accountCapMicros: 100_000,
      globalCapMicros: 150_000,
    });
    expect(res2Denied).toEqual({
      status: 'denied',
      reason: 'ACCOUNT_CAP_EXCEEDED',
      remainingAccountMicros: 30_000,
      remainingGlobalMicros: 80_000,
    });

    // 3. Reconciling op-1 at actualMicros = 30_000 frees 40_000 back to BOTH ledgers
    const rec1 = await reconcileBudget(db, {
      reservationId: res1.reservationId,
      actualMicros: 30_000,
    });
    expect(rec1.status).toBe('reconciled');
    expect(rec1.actualMicros).toBe(30_000);
    expect(rec1.idempotentReplay).toBe(false);

    // Reconcile replay is idempotent
    const rec1Replay = await reconcileBudget(db, {
      reservationId: res1.reservationId,
      actualMicros: 99_999,
    });
    expect(rec1Replay.idempotentReplay).toBe(true);
    expect(rec1Replay.actualMicros).toBe(30_000);

    // 4. Now Luca can reserve 60_000 (30_000 spent + 60_000 reserved = 90_000 <= 100_000 account & 150_000 global)
    const res3 = await reserveBudgetAtomic(db, {
      operationId: 'op-3',
      accountId: 'user-luca',
      dayKey,
      estimatedMicros: 60_000,
      accountCapMicros: 100_000,
      globalCapMicros: 150_000,
    });
    expect(res3.status).toBe('reserved');

    // 5. Second user Anna has full 100_000 account cap, but global remaining is only 60_000 (150k - 90k)
    //    Requesting 70_000 MUST be denied with GLOBAL_CAP_EXCEEDED without mutating ledgers!
    const annaDenied = await reserveBudgetAtomic(db, {
      operationId: 'op-anna-1',
      accountId: 'user-anna',
      dayKey,
      estimatedMicros: 70_000,
      accountCapMicros: 100_000,
      globalCapMicros: 150_000,
    });
    expect(annaDenied).toEqual({
      status: 'denied',
      reason: 'GLOBAL_CAP_EXCEEDED',
      remainingAccountMicros: 100_000,
      remainingGlobalMicros: 60_000,
    });

    // Verify exact ledger state in PostgreSQL
    const [globalLedger] = await db
      .select()
      .from(budgetLedgers)
      .where(and(eq(budgetLedgers.scopeKey, 'global'), eq(budgetLedgers.dayKey, dayKey)));
    expect(globalLedger?.spentMicros).toBe(30_000);
    expect(globalLedger?.reservedMicros).toBe(60_000);
  });

  it('recordHintIrreversible atomically locks withoutAid = false and mode = guided_with_hint', async () => {
    await db.insert(studyAttempts).values({
      id: 'attempt-1',
      ownerId: 'user-luca',
      courseId: 'course-sd',
      conceptId: 'concept-lamport',
      kind: 'open',
      withoutAid: true,
      mode: 'certified_no_aid',
    });

    const hint1 = await recordHintIrreversible(
      db,
      'attempt-1',
      'user-luca',
      'Ricorda la definizione di dominio per x/x.',
    );
    expect(hint1.hintIndex).toBe(1);
    expect(hint1.withoutAid).toBe(false);
    expect(hint1.mode).toBe('guided_with_hint');

    const [attemptAfterHint] = await db
      .select()
      .from(studyAttempts)
      .where(eq(studyAttempts.id, 'attempt-1'));
    expect(attemptAfterHint?.withoutAid).toBe(false);
    expect(attemptAfterHint?.mode).toBe('guided_with_hint');

    const hint2 = await recordHintIrreversible(
      db,
      'attempt-1',
      'user-luca',
      'Escludi i punti in cui il denominatore si annulla.',
    );
    expect(hint2.hintIndex).toBe(2);
    expect(hint2.withoutAid).toBe(false);

    const hintRows = await db
      .select()
      .from(attemptHintEvents)
      .where(eq(attemptHintEvents.attemptId, 'attempt-1'));
    expect(hintRows).toHaveLength(2);

    // Tenant isolation: another user cannot trigger hints on Luca's attempt
    await expect(
      recordHintIrreversible(db, 'attempt-1', 'user-anna', 'Unauthorized'),
    ).rejects.toThrow();
  });

  it('supports patch reject, manual_edit, resolveDoubtBlock, and releaseOnly budget reconciliation', async () => {
    await db.insert(notes).values({
      id: 'note-lamport',
      courseId: 'course-sd',
      unitId: 'unit-lamport',
      ownerId: 'user-luca',
      title: 'Appunti Lamport',
    });

    const saved = await saveDraftOptimistic(db, {
      noteId: 'note-lamport',
      ownerId: 'user-luca',
      clientId: 'pc-1',
      clientSequence: 1,
      clientMutationId: 'mut-init',
      baseRevisionId: null,
      document: makeLamportDoc('rev-0', 'Testo iniziale.'),
    });
    expect(saved.status).toBe('ok');
    if (saved.status !== 'ok') throw new Error('Expected ok');
    const rev1 = saved.revision.id;
    const doubtBlock = saved.revision.documentJson.content.content[2]!;
    const doubtHash = hashBlock(doubtBlock);

    // 1. Reject a patch without advancing note head
    await db.insert(patchProposals).values({
      id: 'patch-reject-me',
      noteId: 'note-lamport',
      baseRevisionId: rev1,
      targetBlockId: 'd-1',
      operation: 'resolveDoubtBlock',
      expectedBlockHash: doubtHash,
      replacementJson: 'Risolto',
      reason: 'Chiusura dubbio',
    });
    const rejected = await applyPatchDecision(db, {
      patchId: 'patch-reject-me',
      ownerId: 'user-luca',
      decision: 'reject',
      expectedHeadRevisionId: rev1,
      idempotencyKey: 'idem-reject-1',
    });
    expect(rejected.status).toBe('ok');
    if (rejected.status !== 'ok') throw new Error('Expected ok');
    expect(rejected.ack.resultingRevisionId).toBe(rev1);

    // 2. Resolve doubt block via patch accept -> advances head to rev2
    await db.insert(patchProposals).values({
      id: 'patch-resolve-doubt',
      noteId: 'note-lamport',
      baseRevisionId: rev1,
      targetBlockId: 'd-1',
      operation: 'resolveDoubtBlock',
      expectedBlockHash: doubtHash,
      replacementJson: 'Chiarito: C(a) < C(b) è condizione necessaria ma non sufficiente.',
      reason: 'Risposta corretta allo studio guidato',
    });
    const resolved = await applyPatchDecision(db, {
      patchId: 'patch-resolve-doubt',
      ownerId: 'user-luca',
      decision: 'accept',
      expectedHeadRevisionId: rev1,
      idempotencyKey: 'idem-resolve-1',
    });
    expect(resolved.status).toBe('ok');
    if (resolved.status !== 'ok') throw new Error('Expected ok');
    const resolvedDoubt = resolved.revision!.documentJson.content.content[2]!;
    expect(resolvedDoubt.type).toBe('doubtBlock');
    if (resolvedDoubt.type === 'doubtBlock') {
      expect(resolvedDoubt.attrs.status).toBe('resolved');
    }

    // 3. Budget reservation released completely on failed job (`releaseOnly: true`)
    const reserved = await reserveBudgetAtomic(db, {
      operationId: 'op-release',
      accountId: 'user-luca',
      dayKey: '2026-11-22',
      estimatedMicros: 50_000,
      accountCapMicros: 100_000,
      globalCapMicros: 500_000,
    });
    expect(reserved.status).toBe('reserved');
    if (reserved.status !== 'reserved') throw new Error('Expected reserved');

    const released = await reconcileBudget(db, {
      reservationId: reserved.reservationId,
      actualMicros: 0,
      releaseOnly: true,
    });
    expect(released.status).toBe('released');
    expect(released.actualMicros).toBe(0);

    const [acctLedger] = await db
      .select()
      .from(budgetLedgers)
      .where(
        and(eq(budgetLedgers.scopeKey, 'account:user-luca'), eq(budgetLedgers.dayKey, '2026-11-22')),
      );
    expect(acctLedger?.reservedMicros).toBe(0);
    expect(acctLedger?.spentMicros).toBe(0);
  });
});
