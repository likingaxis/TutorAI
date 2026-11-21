import type {
  AnchorStatus,
  AttemptKind,
  AttemptMode,
  BudgetReservationStatus,
  ConceptMasteryStatus,
  ConfidenceLevel,
  MathVerdict,
  NoteBlockNode,
  NoteDocument,
  OperationStatus,
  ParserMode,
  PatchDecisionKind,
  PatchOperation,
  PatchStatus,
  ProviderAttemptOutcome,
  RecallCompletedBy,
  RegionReliability,
  SourceManifest,
  SourceRegionKind,
  SourceRole,
} from '@tutorai/contracts';
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

/**
 * Optional pgvector column helper for PostgreSQL 17+pgvector deployments
 * (activated by `drizzle/0001_extensions.sql`).
 */
export const vectorColumn = customType<{
  data: number[];
  driverData: string;
  config: { dimensions: number };
}>({
  dataType(config) {
    return `vector(${config?.dimensions ?? 1536})`;
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    const trimmed = value.trim().replace(/^\[|\]$/g, '');
    if (!trimmed) {
      return [];
    }
    return trimmed.split(',').map((n) => Number(n));
  },
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  isGuest: boolean('is_guest').notNull().default(false),
  role: text('role').notNull().default('student'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userPreferences = pgTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme').notNull().default('system'),
  /** Inline source badges are hidden in Studio by default (v3 F17 invariant). */
  showStudioSources: boolean('show_studio_sources').notNull().default(false),
  readingDetail: text('reading_detail').notNull().default('balanced'),
  dailyBudgetCapMicros: bigint('daily_budget_cap_micros', { mode: 'number' })
    .notNull()
    .default(500_000),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const courses = pgTable(
  'courses',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    track: text('track').$type<'lesson_by_lesson' | 'exam_prep'>().notNull().default('lesson_by_lesson'),
    syllabus: text('syllabus'),
    examDate: timestamp('exam_date', { withTimezone: true }),
    weeklyHours: integer('weekly_hours'),
    coverIcon: text('cover_icon'),
    settingsJson: jsonb('settings_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_courses_owner').on(table.ownerId)],
);

export const courseUnits = pgTable(
  'course_units',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    moduleTitle: text('module_title').notNull(),
    lessonTitle: text('lesson_title').notNull(),
    title: text('title').notNull(),
    objective: text('objective').notNull(),
    orderIndex: integer('order_index').notNull().default(0),
    explanationVersion: integer('explanation_version').notNull().default(1),
    explanationJson: jsonb('explanation_json').$type<Record<string, unknown> | null>(),
    isProvisional: boolean('is_provisional').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_course_units_course').on(table.courseId, table.orderIndex)],
);

export const concepts = pgTable(
  'concepts',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    unitId: text('unit_id').references(() => courseUnits.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    examFrequencyWeight: real('exam_frequency_weight').notNull().default(1.0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_concepts_course').on(table.courseId)],
);

export const conceptPrerequisites = pgTable(
  'concept_prerequisites',
  {
    conceptId: text('concept_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
    prerequisiteId: text('prerequisite_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.conceptId, table.prerequisiteId] })],
);

export const sources = pgTable(
  'sources',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    role: text('role').$type<SourceRole>().notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    status: text('status').notNull().default('queued'),
    currentVersionId: text('current_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_sources_course').on(table.courseId)],
);

export const sourceVersions = pgTable(
  'source_versions',
  {
    id: text('id').primaryKey(),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull().default(1),
    parserVersion: text('parser_version').notNull(),
    parserMode: text('parser_mode').$type<ParserMode>().notNull().default('native_digital'),
    manifestJson: jsonb('manifest_json').$type<SourceManifest | null>(),
    warningsJson: jsonb('warnings_json').$type<string[]>().notNull().default([]),
    pageCount: integer('page_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_source_versions_source').on(table.sourceId, table.versionNumber)],
);

export const sourceNodes = pgTable(
  'source_nodes',
  {
    id: text('id').primaryKey(),
    sourceVersionId: text('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    parentId: text('parent_id'),
    title: text('title').notNull(),
    nodeKind: text('node_kind').notNull().default('section'),
    level: integer('level').notNull().default(1),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    orderIndex: integer('order_index').notNull().default(0),
  },
  (table) => [index('idx_source_nodes_version').on(table.sourceVersionId, table.orderIndex)],
);

export const sourcePassages = pgTable(
  'source_passages',
  {
    id: text('id').primaryKey(),
    sourceVersionId: text('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').references(() => sourceNodes.id, { onDelete: 'set null' }),
    pageIndex: integer('page_index'),
    pageLabel: text('page_label'),
    orderIndex: integer('order_index').notNull().default(0),
    text: text('text').notNull(),
    /** Dedicated normalized symbolic field (SYM_LT, SYM_GT, ...) for operator-safe retrieval. */
    symbolicTokens: text('symbolic_tokens').notNull().default(''),
    embeddingJson: jsonb('embedding_json').$type<number[] | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_source_passages_course').on(table.courseId, table.orderIndex)],
);

export const sourceRegions = pgTable(
  'source_regions',
  {
    id: text('id').primaryKey(),
    sourceVersionId: text('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    passageId: text('passage_id').references(() => sourcePassages.id, { onDelete: 'set null' }),
    pageIndex: integer('page_index').notNull(),
    pageLabel: text('page_label').notNull(),
    x0: real('x0').notNull(),
    y0: real('y0').notNull(),
    x1: real('x1').notNull(),
    y1: real('y1').notNull(),
    reliability: text('reliability').$type<RegionReliability>().notNull(),
    kind: text('kind').$type<SourceRegionKind>().notNull().default('figure'),
    caption: text('caption'),
    cropStorageKey: text('crop_storage_key'),
  },
  (table) => [index('idx_source_regions_course_page').on(table.courseId, table.pageIndex)],
);

export const notes = pgTable(
  'notes',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    unitId: text('unit_id').references(() => courseUnits.id, { onDelete: 'set null' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    headRevisionId: text('head_revision_id'),
    headSequence: integer('head_sequence').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_notes_owner_course').on(table.ownerId, table.courseId)],
);

export const noteRevisions = pgTable(
  'note_revisions',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    parentRevisionId: text('parent_revision_id'),
    clientId: text('client_id').notNull(),
    clientSequence: integer('client_sequence').notNull().default(0),
    clientMutationId: text('client_mutation_id').notNull(),
    origin: text('origin').notNull().default('student_draft'),
    patchId: text('patch_id'),
    documentJson: jsonb('document_json').$type<NoteDocument>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_note_revisions_note_mutation').on(table.noteId, table.clientMutationId),
    index('idx_note_revisions_note').on(table.noteId, table.createdAt),
  ],
);

export const noteAnchors = pgTable(
  'note_anchors',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    revisionId: text('revision_id')
      .notNull()
      .references(() => noteRevisions.id, { onDelete: 'cascade' }),
    blockId: text('block_id').notNull(),
    startOffset: integer('start_offset').notNull(),
    endOffset: integer('end_offset').notNull(),
    exactQuote: text('exact_quote').notNull(),
    prefixContext: text('prefix_context').notNull().default(''),
    suffixContext: text('suffix_context').notNull().default(''),
    expectedBlockHash: text('expected_block_hash').notNull(),
    status: text('status').$type<AnchorStatus>().notNull().default('exact'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_note_anchors_note_rev').on(table.noteId, table.revisionId)],
);

export const didacticReviews = pgTable(
  'didactic_reviews',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    baseRevisionId: text('base_revision_id')
      .notNull()
      .references(() => noteRevisions.id, { onDelete: 'cascade' }),
    openDoubtBlockIds: jsonb('open_doubt_block_ids').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('open'),
    questionsJson: jsonb('questions_json').$type<unknown[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [index('idx_didactic_reviews_note').on(table.noteId)],
);

export const patchProposals = pgTable(
  'patch_proposals',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    reviewId: text('review_id').references(() => didacticReviews.id, { onDelete: 'set null' }),
    anchorId: text('anchor_id').references(() => noteAnchors.id, { onDelete: 'set null' }),
    baseRevisionId: text('base_revision_id')
      .notNull()
      .references(() => noteRevisions.id, { onDelete: 'cascade' }),
    targetBlockId: text('target_block_id').notNull(),
    operation: text('operation').$type<PatchOperation>().notNull(),
    expectedBlockHash: text('expected_block_hash').notNull(),
    inlineStart: integer('inline_start'),
    inlineEnd: integer('inline_end'),
    replacementJson: jsonb('replacement_json').$type<NoteBlockNode | string | null>(),
    reason: text('reason').notNull(),
    citationIds: jsonb('citation_ids').$type<string[]>().notNull().default([]),
    reviewAnswerIds: jsonb('review_answer_ids').$type<string[]>().notNull().default([]),
    status: text('status').$type<PatchStatus>().notNull().default('pending'),
    decision: text('decision').$type<PatchDecisionKind | null>(),
    decisionIdempotencyKey: text('decision_idempotency_key'),
    resultingRevisionId: text('resulting_revision_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [index('idx_patch_proposals_note').on(table.noteId, table.status)],
);

export const studyAttempts = pgTable(
  'study_attempts',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    conceptId: text('concept_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<AttemptKind>().notNull(),
    promptVersion: integer('prompt_version').notNull().default(1),
    promptJson: jsonb('prompt_json').$type<Record<string, unknown>>().notNull().default({}),
    withoutAid: boolean('without_aid').notNull().default(true),
    mode: text('mode').$type<AttemptMode>().notNull().default('certified_no_aid'),
    confidence: text('confidence').$type<ConfidenceLevel | null>(),
    submissionJson: jsonb('submission_json').$type<Record<string, unknown> | null>(),
    transcriptionJson: jsonb('transcription_json').$type<Record<string, unknown> | null>(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_study_attempts_owner_concept').on(table.ownerId, table.conceptId)],
);

export const attemptHintEvents = pgTable(
  'attempt_hint_events',
  {
    id: text('id').primaryKey(),
    attemptId: text('attempt_id')
      .notNull()
      .references(() => studyAttempts.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    hintIndex: integer('hint_index').notNull(),
    hintText: text('hint_text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_attempt_hint_events_attempt').on(table.attemptId, table.hintIndex)],
);

export const learningEvidences = pgTable(
  'learning_evidences',
  {
    id: text('id').primaryKey(),
    attemptId: text('attempt_id')
      .notNull()
      .references(() => studyAttempts.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conceptId: text('concept_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
    verdict: text('verdict').$type<MathVerdict>().notNull(),
    withoutAid: boolean('without_aid').notNull(),
    mode: text('mode').$type<AttemptMode>().notNull(),
    confidence: text('confidence').$type<ConfidenceLevel | null>(),
    oraclePayloadJson: jsonb('oracle_payload_json').$type<Record<string, unknown> | null>(),
    diagnostic: text('diagnostic').notNull().default(''),
    validForCertification: boolean('valid_for_certification').notNull().default(false),
    supersededByEvidenceId: text('superseded_by_evidence_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_learning_evidences_owner_concept').on(table.ownerId, table.conceptId)],
);

export const conceptProgress = pgTable(
  'concept_progress',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conceptId: text('concept_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
    status: text('status').$type<ConceptMasteryStatus>().notNull().default('not_studied'),
    lastEvidenceId: text('last_evidence_id').references(() => learningEvidences.id, {
      onDelete: 'set null',
    }),
    gapSummary: text('gap_summary'),
    // ts-fsrs scheduler state fields
    fsrsStability: real('fsrs_stability').notNull().default(0),
    fsrsDifficulty: real('fsrs_difficulty').notNull().default(0),
    fsrsElapsedDays: integer('fsrs_elapsed_days').notNull().default(0),
    fsrsScheduledDays: integer('fsrs_scheduled_days').notNull().default(0),
    fsrsReps: integer('fsrs_reps').notNull().default(0),
    fsrsLapses: integer('fsrs_lapses').notNull().default(0),
    fsrsState: integer('fsrs_state').notNull().default(0),
    fsrsLastReviewAt: timestamp('fsrs_last_review_at', { withTimezone: true }),
    fsrsDueAt: timestamp('fsrs_due_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.conceptId] })],
);

export const recallReminders = pgTable(
  'recall_reminders',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    conceptId: text('concept_id')
      .notNull()
      .references(() => concepts.id, { onDelete: 'cascade' }),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    source: text('source').$type<'fsrs' | 'manual'>().notNull().default('fsrs'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: text('completed_by').$type<RecallCompletedBy | null>(),
    attemptId: text('attempt_id').references(() => studyAttempts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_recall_reminders_owner_due').on(table.ownerId, table.dueAt)],
);

export const operations = pgTable(
  'operations',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id').references(() => courses.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    status: text('status').$type<OperationStatus>().notNull().default('queued'),
    idempotencyKey: text('idempotency_key'),
    inputMetaJson: jsonb('input_meta_json').$type<Record<string, unknown>>().notNull().default({}),
    resultMetaJson: jsonb('result_meta_json').$type<Record<string, unknown> | null>(),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('idx_operations_owner').on(table.ownerId, table.createdAt)],
);

export const providerAttempts = pgTable(
  'provider_attempts',
  {
    id: text('id').primaryKey(),
    operationId: text('operation_id')
      .notNull()
      .references(() => operations.id, { onDelete: 'cascade' }),
    attemptNumber: integer('attempt_number').notNull(),
    provider: text('provider').notNull(),
    endpoint: text('endpoint').notNull(),
    model: text('model').notNull(),
    outcome: text('outcome').$type<ProviderAttemptOutcome>().notNull(),
    httpStatus: integer('http_status'),
    inputTokens: integer('input_tokens').notNull().default(0),
    cachedInputTokens: integer('cached_input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    latencyMs: integer('latency_ms'),
    errorCode: text('error_code'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('idx_provider_attempts_op').on(table.operationId, table.attemptNumber)],
);

export const budgetLedgers = pgTable(
  'budget_ledgers',
  {
    scopeKey: text('scope_key').notNull(),
    dayKey: text('day_key').notNull(),
    reservedMicros: bigint('reserved_micros', { mode: 'number' }).notNull().default(0),
    spentMicros: bigint('spent_micros', { mode: 'number' }).notNull().default(0),
    capMicros: bigint('cap_micros', { mode: 'number' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.scopeKey, table.dayKey] })],
);

export const budgetReservations = pgTable(
  'budget_reservations',
  {
    id: text('id').primaryKey(),
    operationId: text('operation_id').notNull().unique(),
    accountId: text('account_id').notNull(),
    dayKey: text('day_key').notNull(),
    estimatedMicros: bigint('estimated_micros', { mode: 'number' }).notNull(),
    actualMicros: bigint('actual_micros', { mode: 'number' }),
    status: text('status').$type<BudgetReservationStatus>().notNull().default('reserved'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
  },
  (table) => [index('idx_budget_reservations_account_day').on(table.accountId, table.dayKey)],
);

export const schema = {
  users,
  userPreferences,
  courses,
  courseUnits,
  concepts,
  conceptPrerequisites,
  sources,
  sourceVersions,
  sourceNodes,
  sourcePassages,
  sourceRegions,
  notes,
  noteRevisions,
  noteAnchors,
  didacticReviews,
  patchProposals,
  studyAttempts,
  attemptHintEvents,
  learningEvidences,
  conceptProgress,
  recallReminders,
  operations,
  providerAttempts,
  budgetLedgers,
  budgetReservations,
};
export type TutorAiSchema = typeof schema;
