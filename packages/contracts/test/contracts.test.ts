import { describe, expect, it } from 'vitest';
import {
  AnchorSchema,
  BudgetReservationSchema,
  ComplianceMatrixEntrySchema,
  DEFAULT_IMPORT_LIMITS,
  DraftConflictResponseSchema,
  HintEventResponseSchema,
  MathVerifyRequestSchema,
  MathVerifyResponseSchema,
  NoteDocumentSchema,
  PatchConflictResponseSchema,
  PatchDecisionRequestSchema,
  PatchProposalSchema,
  ProviderAttemptSchema,
  PutDraftAckSchema,
  PutDraftRequestSchema,
  SourceManifestSchema,
  SubmitAttemptRequestSchema,
  applyPatchOperationToDocument,
  extractFormulaPreview,
  extractOpenDoubts,
  hashBlock,
  isComplianceEntryApproved,
  normalizeMathSymbols,
  sanitizeNoteForPublicShare,
  sanitizeNoteForPublicShareDetailed,
  validateAndSanitizeEditorialSvg,
  type NoteBlockNode,
  type NoteDocument,
} from '../src/index.js';

describe('@tutorai/contracts — symbolic normalization', () => {
  it('distinguishes C(a) < C(b) from C(a) > C(b) with explicit searchable tokens', () => {
    const lt = normalizeMathSymbols('C(a) < C(b)');
    const gt = normalizeMathSymbols('C(a) > C(b)');
    expect(lt).not.toBe(gt);
    expect(lt).toContain('SYM_LT');
    expect(lt).not.toContain('SYM_GT');
    expect(gt).toContain('SYM_GT');
    expect(gt).not.toContain('SYM_LT');
  });

  it('normalizes multi-char ASCII and LaTeX operators deterministically', () => {
    expect(normalizeMathSymbols('a <= b && b >= c && a != c')).toBe(
      'a SYM_LE b SYM_AND b SYM_GE c SYM_AND a SYM_NEQ c',
    );
    expect(normalizeMathSymbols('P -> Q => R <=> S')).toBe(
      'P SYM_ARROW Q SYM_IMPLIES R SYM_IFF S',
    );
    expect(normalizeMathSymbols('A \\to B \\implies C \\parallel D')).toBe(
      'A SYM_ARROW B SYM_IMPLIES C SYM_PARALLEL D',
    );
    expect(normalizeMathSymbols('\\forall x \\in S, \\exists y \\subset T: x \\le y \\ge z \\neq 0')).toBe(
      'SYM_FORALL x SYM_IN S SYM_EXISTS y SYM_SUBSET T x SYM_LE y SYM_GE z SYM_NEQ 0',
    );
    expect(normalizeMathSymbols('C_j \\leftarrow \\max(C_j, t_m) + 1')).toBe(
      'C_j SYM_ASSIGN max C_j t_m SYM_PLUS 1',
    );
    expect(normalizeMathSymbols('C_{j} <- C_j - 1 * 2 / 3 ^ 4')).toBe(
      'C_j SYM_ASSIGN C_j SYM_MINUS 1 SYM_MUL 2 SYM_DIV 3 SYM_POW 4',
    );
    expect(normalizeMathSymbols('p || q')).toBe('p SYM_PARALLEL q');
    // Idempotency guarantee on already-normalized symbolic strings
    const normalized = normalizeMathSymbols('C(a) < C(b) && C_j \\leftarrow \\max(C_j, t_m) + 1');
    expect(normalizeMathSymbols(normalized)).toBe(normalized);
  });
});

describe('@tutorai/contracts — canonical Tiptap v3 notes & copyright policy', () => {
  const sampleRichDoc: NoteDocument = {
    schemaVersion: 3,
    documentId: 'nota-demo',
    revisionId: 'rev-1',
    content: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { blockId: 'h-1', level: 1, origin: 'student' },
          content: [{ type: 'text', text: 'Orologi logici di Lamport' }],
        },
        {
          type: 'paragraph',
          attrs: { blockId: 'blocco-1', origin: 'student' },
          content: [
            { type: 'text', text: 'Una spiegazione scritta dallo studente con ' },
            { type: 'inlineMath', attrs: { latex: 'C(a) < C(b)' } },
          ],
        },
        {
          type: 'bulletList',
          attrs: { blockId: 'list-1', origin: 'student' },
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Regola locale' }] }],
            },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { blockId: 'code-1', language: 'python', origin: 'student' },
          content: [{ type: 'text', text: 'clock = max(clock, msg_ts) + 1' }],
        },
        {
          type: 'doubtBlock',
          attrs: { blockId: 'dubbio-1', status: 'open', origin: 'student' },
          content: [
            {
              type: 'text',
              text: 'Non mi è chiaro perché C(a) < C(b) non basti per la causalità.',
            },
          ],
        },
        {
          type: 'doubtBlock',
          attrs: { blockId: 'dubbio-2', status: 'resolved', origin: 'student' },
          content: [{ type: 'text', text: 'Dubbio già risolto sul contatore locale.' }],
        },
        {
          type: 'studyFormulaBlock',
          attrs: {
            blockId: 'asset-formula-expl',
            origin: 'curated_from_explanation',
            latex: 'C_j \\leftarrow \\max(C_j, t_m) + 1',
            sourceRef: {
              explanationVersionId: 'spiegazione-1',
              citationIds: ['passaggio-14'],
            },
          },
        },
        {
          type: 'studyDiagramBlock',
          attrs: {
            blockId: 'asset-diag-expl',
            svgAssetId: 'svg-ipv4-1',
            title: 'Implicazione causale Lamport',
            origin: 'curated_from_explanation',
            sourceRef: { explanationVersionId: 'spiegazione-1', citationIds: ['passaggio-14'] },
          },
        },
        {
          type: 'studyDiagramBlock',
          attrs: {
            blockId: 'asset-diag-slide',
            svgAssetId: 'svg-teacher-slide-1',
            title: 'Figura protetta slide 14',
            origin: 'curated_from_slide',
            sourceRef: { sourceVersionId: 'fonte-v1', regionId: 'regione-14', pageLabel: '14', citationIds: ['passaggio-14'] },
          },
        },
        {
          type: 'sourceFigureBlock',
          attrs: {
            blockId: 'fig-slide-14',
            regionId: 'regione-demo-14',
            sourceVersionId: 'fonte-v1',
            caption: 'Slide 14: diagramma spazio-tempo del docente',
            origin: 'curated_from_slide',
            pageIndex: 13,
            pageLabel: '14',
          },
        },
        {
          type: 'sketchBlock',
          attrs: {
            blockId: 'schizzo-1',
            engine: 'excalidraw',
            sceneAssetId: 'asset-excalidraw-1',
            sceneBinaryAssetIds: ['asset-bin-1'],
            sceneHash: 'sha256-scena-v1',
            deterministicSvgAssetId: 'asset-svg-det-1',
            aiCleanedVariant: {
              sourceSceneHash: 'sha256-scena-v1',
              svgAssetId: 'asset-svg-ai-1',
              operationsAssetId: 'asset-ops-1',
            },
            activeView: 'original',
            origin: 'student',
          },
        },
      ],
    },
  };

  it('validates the exact v3 canonical document from docs/CONTRATTI_E_DATI.md', () => {
    const docFromSpec = {
      schemaVersion: 3,
      documentId: 'nota-demo',
      revisionId: 'rev-1',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: 'blocco-1', origin: 'student' },
            content: [{ type: 'text', text: 'Una spiegazione scritta dallo studente.' }],
          },
          {
            type: 'doubtBlock',
            attrs: { blockId: 'dubbio-1', status: 'open' },
            content: [
              {
                type: 'text',
                text: 'Non mi è chiaro perché C(a) < C(b) non basti per la causalità.',
              },
            ],
          },
          {
            type: 'studyFormulaBlock',
            attrs: {
              blockId: 'asset-1',
              origin: 'curated_from_explanation',
              latex: 'C_j \\leftarrow \\max(C_j, t_m) + 1',
              sourceRef: { explanationVersionId: 'spiegazione-1', citationIds: ['passaggio-14'] },
            },
          },
          {
            type: 'sketchBlock',
            attrs: {
              blockId: 'schizzo-1',
              engine: 'excalidraw',
              sceneAssetId: 'asset-excalidraw-1',
              sceneBinaryAssetIds: ['asset-bin-1'],
              sceneHash: 'sha256-scena-v1',
              deterministicSvgAssetId: 'asset-svg-det-1',
              aiCleanedVariant: {
                sourceSceneHash: 'sha256-scena-v1',
                svgAssetId: 'asset-svg-ai-1',
                operationsAssetId: 'asset-ops-1',
              },
              activeView: 'original',
            },
          },
        ],
      },
    };
    const parsed = NoteDocumentSchema.parse(docFromSpec);
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.content.content).toHaveLength(4);
  });

  it('computes canonical order-independent block hashes and extracts doubts & formulas', () => {
    const parsed = NoteDocumentSchema.parse(sampleRichDoc);
    const blockA: NoteBlockNode = {
      type: 'paragraph',
      attrs: { blockId: 'b1', origin: 'student' },
      content: [{ type: 'text', text: 'Hello' }],
    };
    const blockB: NoteBlockNode = {
      content: [{ text: 'Hello', type: 'text' }],
      attrs: { origin: 'student', blockId: 'b1' },
      type: 'paragraph',
    };
    expect(hashBlock(blockA)).toBe(hashBlock(blockB));

    const doubts = extractOpenDoubts(parsed);
    expect(doubts).toHaveLength(1);
    expect(doubts[0]?.blockId).toBe('dubbio-1');

    const formulas = extractFormulaPreview(parsed);
    expect(formulas).toHaveLength(2);
    expect(formulas.map((f) => f.latex)).toEqual([
      'C(a) < C(b)',
      'C_j \\leftarrow \\max(C_j, t_m) + 1',
    ]);
  });

  it('sanitizeNoteForPublicShare strips slide figure crops & curated_from_slide assets while keeping student prose, formulas, and sketches', () => {
    const detailed = sanitizeNoteForPublicShareDetailed(sampleRichDoc);
    const shared = sanitizeNoteForPublicShare(sampleRichDoc);

    expect(detailed.strippedCount).toBe(2);
    expect(detailed.strippedBlockIds).toEqual(['asset-diag-slide', 'fig-slide-14']);

    // Ensure strict validity after sanitization
    expect(() => NoteDocumentSchema.parse(shared)).not.toThrow();

    // No sourceFigureBlock or curated_from_slide asset survives in public share
    expect(shared.content.content.some((b) => b.type === 'sourceFigureBlock')).toBe(false);
    expect(
      shared.content.content.some((b) => b.attrs.origin === 'curated_from_slide'),
    ).toBe(false);

    // Stripped blocks became safe textual placeholders without regionId / asset IDs
    const serialized = JSON.stringify(shared);
    expect(serialized).not.toContain('regione-demo-14');
    expect(serialized).not.toContain('svg-teacher-slide-1');
    expect(serialized).toContain('Riferimento materiale docente omesso in condivisione pubblica');
    expect(serialized).toContain('Slide 14: diagramma spazio-tempo del docente');

    // Preserved student prose, code, open doubt, explanation formula/diagram, and Excalidraw sketch!
    expect(shared.content.content.some((b) => b.attrs.blockId === 'blocco-1' && b.type === 'paragraph')).toBe(true);
    expect(shared.content.content.some((b) => b.attrs.blockId === 'asset-formula-expl' && b.type === 'studyFormulaBlock')).toBe(true);
    expect(shared.content.content.some((b) => b.attrs.blockId === 'asset-diag-expl' && b.type === 'studyDiagramBlock')).toBe(true);
    expect(shared.content.content.some((b) => b.attrs.blockId === 'schizzo-1' && b.type === 'sketchBlock')).toBe(true);

    // Input document was not mutated
    expect(sampleRichDoc.content.content.some((b) => b.type === 'sourceFigureBlock')).toBe(true);
  });
});

describe('@tutorai/contracts — sync, anchors, and atomic patches', () => {
  it('validates draft save, 409 conflicts, anchors, and patch operations', () => {
    const doc: NoteDocument = {
      schemaVersion: 3,
      documentId: 'nota-1',
      revisionId: 'rev-1',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: 'b-err', origin: 'student' },
            content: [{ type: 'text', text: 'Se C(A) < C(B), allora A ha causato B.' }],
          },
          {
            type: 'doubtBlock',
            attrs: { blockId: 'd-1', status: 'open', origin: 'student' },
            content: [{ type: 'text', text: 'Vale il viceversa?' }],
          },
        ],
      },
    };

    expect(
      PutDraftRequestSchema.parse({
        clientId: 'tablet-1',
        clientSequence: 5,
        clientMutationId: 'mut-5',
        baseRevisionId: 'rev-1',
        document: doc,
      }).clientSequence,
    ).toBe(5);

    expect(
      PutDraftAckSchema.parse({
        status: 'ok',
        noteId: 'nota-1',
        revisionId: 'rev-2',
        acknowledgedSequence: 5,
        clientMutationId: 'mut-5',
        idempotentReplay: false,
        savedAt: '2026-11-21T18:00:00.000Z',
      }).revisionId,
    ).toBe('rev-2');

    expect(
      DraftConflictResponseSchema.parse({
        status: 'conflict',
        code: 'DRAFT_CONFLICT',
        noteId: 'nota-1',
        clientBaseRevisionId: 'rev-1',
        serverRevisionId: 'rev-2',
        serverDocument: doc,
        serverUpdatedAt: '2026-11-21T18:00:00.000Z',
        message: 'Server revision diverged',
      }).httpStatus,
    ).toBe(409);

    const expectedHash = hashBlock(doc.content.content[0]!);
    expect(
      AnchorSchema.parse({
        anchorId: 'anc-1',
        documentId: 'nota-1',
        revisionId: 'rev-1',
        blockId: 'b-err',
        startOffset: 0,
        endOffset: 38,
        exactQuote: 'Se C(A) < C(B), allora A ha causato B.',
        expectedBlockHash: expectedHash,
        status: 'exact',
      }).status,
    ).toBe('exact');

    expect(() =>
      AnchorSchema.parse({
        anchorId: 'anc-bad',
        documentId: 'nota-1',
        revisionId: 'rev-1',
        blockId: 'b-err',
        startOffset: 20,
        endOffset: 10,
        exactQuote: 'bad',
        expectedBlockHash: expectedHash,
        status: 'exact',
      }),
    ).toThrow();

    const patch = PatchProposalSchema.parse({
      patchId: 'patch-1',
      noteId: 'nota-1',
      baseRevisionId: 'rev-1',
      anchorId: 'anc-1',
      targetBlockId: 'b-err',
      operation: 'replaceInlineRange',
      inlineRange: { start: 16, end: 38 },
      expectedBlockHash: expectedHash,
      replacement: 'non implica causalità.',
      reason: 'Inversione implicazione Lamport',
      citationIds: ['passaggio-14'],
    });

    const updated = applyPatchOperationToDocument(doc, {
      patchId: patch.patchId,
      targetBlockId: patch.targetBlockId,
      operation: patch.operation,
      inlineRange: patch.inlineRange,
      replacement: patch.replacement,
      newRevisionId: 'rev-2',
      decidedAtIso: '2026-11-21T18:05:00.000Z',
    });
    expect(updated.revisionId).toBe('rev-2');
    expect(updated.content.content[0]?.type).toBe('paragraph');
    if (updated.content.content[0]?.type === 'paragraph') {
      expect(updated.content.content[0].content?.[0]).toEqual({
        type: 'text',
        text: 'Se C(A) < C(B), non implica causalità.',
      });
    }

    const resolvedDoc = applyPatchOperationToDocument(updated, {
      patchId: 'patch-2',
      targetBlockId: 'd-1',
      operation: 'resolveDoubtBlock',
      replacement: 'Chiarito: non vale il viceversa.',
      newRevisionId: 'rev-3',
      decidedAtIso: '2026-11-21T18:06:00.000Z',
    });
    expect(extractOpenDoubts(resolvedDoc)).toHaveLength(0);

    // manual_edit must provide manualReplacement
    expect(() =>
      PatchDecisionRequestSchema.parse({
        decision: 'manual_edit',
        expectedHeadRevisionId: 'rev-1',
        idempotencyKey: 'idem-1',
      }),
    ).toThrow();

    expect(
      PatchConflictResponseSchema.parse({
        status: 'conflict',
        code: 'PATCH_CONFLICT',
        reason: 'TARGET_BLOCK_CHANGED',
        patchId: 'patch-1',
        noteId: 'nota-1',
        expectedHeadRevisionId: 'rev-1',
        currentHeadRevisionId: 'rev-2',
        expectedBlockHash: expectedHash,
        currentBlockHash: 'other-hash',
        baseBlock: doc.content.content[0]!,
        currentBlock: updated.content.content[0]!,
        proposedReplacement: 'non implica causalità.',
        message: 'Concurrent edit detected',
      }).httpStatus,
    ).toBe(409);
  });
});

describe('@tutorai/contracts — sources & import limits', () => {
  it('validates SourceManifest and enforces normalized top-left bbox', () => {
    const manifest = SourceManifestSchema.parse({
      sourceName: 'lezione04_lamport.pdf',
      mimeType: 'application/pdf',
      role: 'slide',
      parserVersion: 'stem-worker-0.1.0',
      sections: [
        {
          sectionId: 'sec-1',
          parentSectionId: null,
          title: 'Orologi logici',
          level: 1,
          pageStart: 0,
          pageEnd: 13,
          orderIndex: 0,
        },
      ],
      pages: [
        {
          pageIndex: 13,
          pageLabel: '14',
          width: 1280,
          height: 720,
          rotation: 0,
          reliability: 'verified_region',
        },
      ],
      passages: [
        {
          passageId: 'passaggio-14',
          sectionId: 'sec-1',
          pageIndex: 13,
          pageLabel: '14',
          orderIndex: 0,
          text: 'Se A happened-before B, allora C(A) < C(B).',
          symbolicTokens: normalizeMathSymbols('Se A happened-before B, allora C(A) < C(B).'),
        },
      ],
      regions: [
        {
          regionId: 'regione-demo-14',
          passageId: 'passaggio-14',
          pageIndex: 13,
          pageLabel: '14',
          bbox: [0.1, 0.2, 0.85, 0.45],
          reliability: 'verified_region',
          kind: 'figure',
        },
      ],
      warnings: [],
    });

    expect(manifest.regions[0]?.coordinateSystem).toBe('normalized_top_left_visible_oriented_page');
    expect(DEFAULT_IMPORT_LIMITS.maxZipFiles).toBe(100);
    expect(DEFAULT_IMPORT_LIMITS.maxZipUncompressedBytes).toBe(157_286_400);

    // Invalid bbox (x0 >= x1)
    expect(() =>
      SourceManifestSchema.parse({
        ...manifest,
        regions: [{ ...manifest.regions[0]!, bbox: [0.8, 0.2, 0.5, 0.45] }],
      }),
    ).toThrow();
  });
});

describe('@tutorai/contracts — Editorial SVG Visual Harness validator & sanitizer', () => {
  const cleanDarkIpv4Svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 240" role="img" aria-label="Struttura ottetti IPv4">
      <title>Indirizzo IPv4 192.168.10.42 in 4 ottetti</title>
      <desc>Schema editoriale dark mode con 4 ottetti da 8 bit e legenda rete/host</desc>
      <defs>
        <linearGradient id="netGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#1E3A5F" />
          <stop offset="100%" stop-color="#2563EB" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="720" height="240" rx="14" fill="#0F172A" />
      <text x="28" y="38" fill="#F8FAFC" font-family="Inter, sans-serif" font-size="16" font-weight="600">
        Indirizzo IPv4 (32 bit / 4 ottetti)
      </text>
      <g id="octets">
        <rect x="28" y="64" width="152" height="84" rx="8" fill="url(#netGrad)" stroke="#60A5FA" stroke-width="1.5" />
        <text x="104" y="102" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="18">192</text>
        <text x="104" y="128" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="12">11000000</text>

        <rect x="196" y="64" width="152" height="84" rx="8" fill="url(#netGrad)" stroke="#60A5FA" stroke-width="1.5" />
        <text x="272" y="102" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="18">168</text>
        <text x="272" y="128" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="12">10101000</text>

        <rect x="364" y="64" width="152" height="84" rx="8" fill="url(#netGrad)" stroke="#60A5FA" stroke-width="1.5" />
        <text x="440" y="102" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="18">10</text>
        <text x="440" y="128" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="12">00001010</text>

        <rect x="532" y="64" width="160" height="84" rx="8" fill="#1E293B" stroke="#34D399" stroke-width="1.5" />
        <text x="612" y="102" text-anchor="middle" fill="#ECFDF5" font-family="JetBrains Mono, monospace" font-size="18">42</text>
        <text x="612" y="128" text-anchor="middle" fill="#A7F3D0" font-family="JetBrains Mono, monospace" font-size="12">00101010</text>
      </g>
      <line x1="28" y1="176" x2="516" y2="176" stroke="#60A5FA" stroke-width="2" />
      <text x="272" y="202" text-anchor="middle" fill="#93C5FD" font-family="Inter, sans-serif" font-size="13">
        Prefisso di rete (/24 = 24 bit)
      </text>
      <line x1="532" y1="176" x2="692" y2="176" stroke="#34D399" stroke-width="2" />
      <text x="612" y="202" text-anchor="middle" fill="#6EE7B7" font-family="Inter, sans-serif" font-size="13">
        Host (8 bit)
      </text>
    </svg>
  `;

  it('accepts a clean dark-mode IPv4 octet editorial SVG', () => {
    const result = validateAndSanitizeEditorialSvg(cleanDarkIpv4Svg);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.sanitizedSvg).toBeTruthy();
    expect(result.sanitizedSvg).toContain('<svg');
    expect(result.sanitizedSvg).toContain('11000000');
    expect(result.metrics.viewBox).toEqual({ minX: 0, minY: 0, width: 720, height: 240 });
    expect(result.metrics.shapeCount).toBeGreaterThanOrEqual(7);
    expect(result.metrics.textCount).toBeGreaterThanOrEqual(10);
    expect(result.metrics.minFontSize).toBe(12);
  });

  it('hard blocks <script>, <foreignObject>, <image>, <iframe>, onload=, javascript:, and external URLs', () => {
    const cases: Array<[string, string, string]> = [
      [
        'script tag',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="200" height="100"/><script>alert(1)</script></svg>',
        'FORBIDDEN_TAG',
      ],
      [
        'foreignObject tag',
        '<svg viewBox="0 0 200 100"><foreignObject width="100" height="100"><div/></foreignObject></svg>',
        'FORBIDDEN_TAG',
      ],
      [
        'image tag',
        '<svg viewBox="0 0 200 100"><image href="https://evil.example/x.png" width="50" height="50"/></svg>',
        'FORBIDDEN_TAG',
      ],
      [
        'iframe tag',
        '<svg viewBox="0 0 200 100"><iframe src="https://evil.example"></iframe></svg>',
        'FORBIDDEN_TAG',
      ],
      [
        'onload event handler',
        '<svg viewBox="0 0 200 100" onload="alert(1)"><rect x="0" y="0" width="100" height="100"/></svg>',
        'FORBIDDEN_EVENT_HANDLER',
      ],
      [
        'javascript URI in href',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" href="javascript:alert(1)"/></svg>',
        'FORBIDDEN_URI_OR_SCRIPT',
      ],
      [
        'data:text/html payload',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" href="data:text/html,<script>alert(1)</script>"/></svg>',
        'FORBIDDEN_URI_OR_SCRIPT',
      ],
      [
        'external https URL in fill',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" fill="url(https://evil.example/a.svg#g)"/></svg>',
        'EXTERNAL_URL_FORBIDDEN',
      ],
      [
        'external http href',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" xlink:href="http://evil.example/x"/></svg>',
        'EXTERNAL_URL_FORBIDDEN',
      ],
      [
        'malformed XML',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100"></svg>',
        'MALFORMED_XML',
      ],
      [
        'XML DOCTYPE XXE attempt',
        '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 200 100"><text>&xxe;</text></svg>',
        'FORBIDDEN_XML_PROLOG',
      ],
      [
        'entity-encoded javascript URI bypass attempt',
        '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" href="&#106;avascript:alert(1)"/></svg>',
        'FORBIDDEN_URI_OR_SCRIPT',
      ],
    ];

    for (const [label, svg, expectedCode] of cases) {
      const res = validateAndSanitizeEditorialSvg(svg);
      expect(res.valid, `Expected rejection for ${label}`).toBe(false);
      expect(res.sanitizedSvg).toBeNull();
      expect(
        res.errors.some((e) => e.code === expectedCode),
        `Expected ${expectedCode} for ${label}, got ${JSON.stringify(res.errors)}`,
      ).toBe(true);
    }
  });

  it('enforces readability (tiny font-size < 9) and complexity caps (max elements / max bytes)', () => {
    const tinyFontSvg =
      '<svg viewBox="0 0 300 150"><rect x="0" y="0" width="300" height="150"/><text x="10" y="20" font-size="7">Illeggibile</text></svg>';
    const tinyRes = validateAndSanitizeEditorialSvg(tinyFontSvg);
    expect(tinyRes.valid).toBe(false);
    expect(tinyRes.errors.some((e) => e.code === 'TINY_FONT_SIZE')).toBe(true);

    const inheritedTinySvg =
      '<svg viewBox="0 0 300 150"><rect x="0" y="0" width="300" height="150"/><g style="font-size: 6px"><text x="10" y="20">Tiny CSS</text></g></svg>';
    const inheritedTinyRes = validateAndSanitizeEditorialSvg(inheritedTinySvg);
    expect(inheritedTinyRes.valid).toBe(false);
    expect(inheritedTinyRes.errors.some((e) => e.code === 'TINY_FONT_SIZE')).toBe(true);

    const emptySvg = '<svg viewBox="0 0 300 150"><defs/></svg>';
    const emptyRes = validateAndSanitizeEditorialSvg(emptySvg);
    expect(emptyRes.valid).toBe(false);
    expect(emptyRes.errors.some((e) => e.code === 'EMPTY_SVG')).toBe(true);

    const manyRects = Array.from({ length: 451 }, (_, i) => `<rect x="${i}" y="0" width="1" height="1"/>`).join('');
    const hugeCountRes = validateAndSanitizeEditorialSvg(`<svg viewBox="0 0 600 200">${manyRects}</svg>`);
    expect(hugeCountRes.valid).toBe(false);
    expect(hugeCountRes.errors.some((e) => e.code === 'MAX_ELEMENTS_EXCEEDED')).toBe(true);

    const hugeBytesSvg = `<svg viewBox="0 0 400 200"><text x="10" y="40" font-size="14">${'A'.repeat(125_000)}</text></svg>`;
    const hugeBytesRes = validateAndSanitizeEditorialSvg(hugeBytesSvg);
    expect(hugeBytesRes.valid).toBe(false);
    expect(hugeBytesRes.errors.some((e) => e.code === 'MAX_BYTES_EXCEEDED')).toBe(true);
  });
});

describe('@tutorai/contracts — verification oracle & budget compliance', () => {
  it('enforces server-authoritative SubmitAttemptRequest (rejects client verdicts)', () => {
    const valid = SubmitAttemptRequestSchema.parse({
      attemptId: 'att-1',
      answerType: 'latex',
      answerLatex: '\\frac{x}{x}',
      confidence: 'high',
    });
    expect(valid.offlineSubmitted).toBe(false);

    // Client attempting to smuggle an oracle verdict or certified flag MUST fail!
    expect(() =>
      SubmitAttemptRequestSchema.parse({
        attemptId: 'att-1',
        answerType: 'latex',
        answerLatex: '1',
        confidence: 'high',
        verdict: 'corretto',
      }),
    ).toThrow();

    expect(() =>
      SubmitAttemptRequestSchema.parse({
        attemptId: 'att-1',
        answerType: 'mcq',
        selectedOptionId: 'opt-a',
        confidence: 'medium',
        withoutAid: true,
      }),
    ).toThrow();

    const mathReq = MathVerifyRequestSchema.parse({
      studentLatex: '\\frac{x}{x}',
      expectedLatex: '1',
      variables: { x: 'real' },
      domainConstraints: [],
    });
    expect(mathReq.checkDomain).toBe(true);

    const mathRes = MathVerifyResponseSchema.parse({
      verdict: 'errato',
      equivalentAlgebraically: true,
      domain: 'R \\ {0}',
      domainMatches: false,
      domainMismatch: true,
      missingDomainExclusions: ['x = 0'],
      extraDomainExclusions: [],
      diagnostic: 'Algebricamente equivalente ma dominio diverso in x = 0',
    });
    expect(mathRes.domainMismatch).toBe(true);

    const hintRes = HintEventResponseSchema.parse({
      hintEventId: 'hint-1',
      attemptId: 'att-1',
      hintIndex: 1,
      hintText: 'Controlla il denominatore quando x = 0.',
      withoutAid: false,
      mode: 'guided_with_hint',
      createdAt: '2026-11-21T18:10:00.000Z',
    });
    expect(hintRes.withoutAid).toBe(false);
  });

  it('validates budget reservations, provider attempts, and ZDR compliance matrix', () => {
    const reservation = BudgetReservationSchema.parse({
      reservationId: 'res-1',
      operationId: 'op-1',
      accountId: 'user-1',
      dayKey: '2026-11-21',
      estimatedMicros: 25_000,
      actualMicros: null,
      status: 'reserved',
      accountCapMicros: 500_000,
      globalCapMicros: 5_000_000,
      createdAt: '2026-11-21T18:12:00.000Z',
      reconciledAt: null,
    });
    expect(reservation.status).toBe('reserved');

    const attempt = ProviderAttemptSchema.parse({
      providerAttemptId: 'pa-1',
      operationId: 'op-1',
      attemptNumber: 1,
      provider: 'openai',
      endpoint: '/v1/responses',
      model: 'gpt-4.1-mini',
      outcome: 'unknown_timeout',
      startedAt: '2026-11-21T18:12:01.000Z',
    });
    expect(attempt.outcome).toBe('unknown_timeout');

    const compliantEuZdr = ComplianceMatrixEntrySchema.parse({
      provider: 'openai',
      endpoint: '/v1/responses',
      model: 'gpt-4.1-mini',
      region: 'EU',
      noTraining: true,
      zeroDataRetention: true,
      approvedForProduction: true,
    });
    const nonZdrBatch = ComplianceMatrixEntrySchema.parse({
      provider: 'openai',
      endpoint: '/v1/batches',
      model: 'gpt-4.1-mini',
      region: 'EU',
      noTraining: true,
      zeroDataRetention: false,
      batchApiAllowed: true,
      approvedForProduction: true,
    });

    expect(isComplianceEntryApproved(compliantEuZdr)).toBe(true);
    expect(isComplianceEntryApproved(nonZdrBatch)).toBe(false);
  });
});
