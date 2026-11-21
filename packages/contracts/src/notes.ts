import { createHash } from 'node:crypto';
import { z } from 'zod';

export const BlockOriginSchema = z.enum([
  'student',
  'curated_from_explanation',
  'curated_from_slide',
]);
export type BlockOrigin = z.infer<typeof BlockOriginSchema>;

export const SourceRefSchema = z.object({
  explanationVersionId: z.string().min(1).optional(),
  sourceId: z.string().min(1).optional(),
  sourceVersionId: z.string().min(1).optional(),
  regionId: z.string().min(1).optional(),
  pageIndex: z.number().int().nonnegative().optional(),
  pageLabel: z.string().min(1).optional(),
  citationIds: z.array(z.string().min(1)).default([]),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const TextMarkSchema = z.object({
  type: z.enum(['bold', 'italic', 'code', 'strike', 'underline', 'highlight', 'link']),
  attrs: z.record(z.string(), z.unknown()).optional(),
});
export type TextMark = z.infer<typeof TextMarkSchema>;

export const TextNodeSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  marks: z.array(TextMarkSchema).optional(),
});
export type TextNode = z.infer<typeof TextNodeSchema>;

export const InlineMathNodeSchema = z.object({
  type: z.literal('inlineMath'),
  attrs: z.object({
    latex: z.string().min(1),
  }),
});
export type InlineMathNode = z.infer<typeof InlineMathNodeSchema>;

export const HardBreakNodeSchema = z.object({
  type: z.literal('hardBreak'),
});
export type HardBreakNode = z.infer<typeof HardBreakNodeSchema>;

export const InlineNodeSchema = z.discriminatedUnion('type', [
  TextNodeSchema,
  InlineMathNodeSchema,
  HardBreakNodeSchema,
]);
export type InlineNode = z.infer<typeof InlineNodeSchema>;

export const ParagraphNodeSchema = z.object({
  type: z.literal('paragraph'),
  attrs: z.object({
    blockId: z.string().min(1),
    origin: BlockOriginSchema.default('student'),
  }),
  content: z.array(InlineNodeSchema).optional(),
});
export type ParagraphNode = z.infer<typeof ParagraphNodeSchema>;

export const HeadingNodeSchema = z.object({
  type: z.literal('heading'),
  attrs: z.object({
    blockId: z.string().min(1),
    level: z.number().int().min(1).max(6),
    origin: BlockOriginSchema.default('student'),
  }),
  content: z.array(InlineNodeSchema).optional(),
});
export type HeadingNode = z.infer<typeof HeadingNodeSchema>;

const ListItemParagraphSchema = z.object({
  type: z.literal('paragraph'),
  attrs: z
    .object({
      blockId: z.string().min(1).optional(),
      origin: BlockOriginSchema.optional(),
    })
    .optional(),
  content: z.array(InlineNodeSchema).optional(),
});

export const ListItemNodeSchema = z.object({
  type: z.literal('listItem'),
  content: z.array(ListItemParagraphSchema).min(1),
});
export type ListItemNode = z.infer<typeof ListItemNodeSchema>;

export const BulletListNodeSchema = z.object({
  type: z.literal('bulletList'),
  attrs: z.object({
    blockId: z.string().min(1),
    origin: BlockOriginSchema.default('student'),
  }),
  content: z.array(ListItemNodeSchema).min(1),
});
export type BulletListNode = z.infer<typeof BulletListNodeSchema>;

export const CodeBlockNodeSchema = z.object({
  type: z.literal('codeBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    language: z.string().max(64).optional(),
    origin: BlockOriginSchema.default('student'),
  }),
  content: z.array(TextNodeSchema).optional(),
});
export type CodeBlockNode = z.infer<typeof CodeBlockNodeSchema>;

export const DoubtStatusSchema = z.enum(['open', 'resolved']);
export type DoubtStatus = z.infer<typeof DoubtStatusSchema>;

export const DoubtBlockNodeSchema = z.object({
  type: z.literal('doubtBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    status: DoubtStatusSchema,
    origin: BlockOriginSchema.default('student'),
    resolvedAt: z.string().datetime().optional(),
    resolvedByPatchId: z.string().min(1).optional(),
  }),
  content: z.array(InlineNodeSchema).optional(),
});
export type DoubtBlockNode = z.infer<typeof DoubtBlockNodeSchema>;

export const StudyFormulaBlockNodeSchema = z.object({
  type: z.literal('studyFormulaBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    latex: z.string().min(1),
    origin: BlockOriginSchema,
    sourceRef: SourceRefSchema.optional(),
    caption: z.string().optional(),
  }),
});
export type StudyFormulaBlockNode = z.infer<typeof StudyFormulaBlockNodeSchema>;

export const StudyDiagramBlockNodeSchema = z.object({
  type: z.literal('studyDiagramBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    svgAssetId: z.string().min(1),
    title: z.string().min(1),
    origin: BlockOriginSchema,
    sourceRef: SourceRefSchema.optional(),
    caption: z.string().optional(),
  }),
});
export type StudyDiagramBlockNode = z.infer<typeof StudyDiagramBlockNodeSchema>;

export const SourceFigureBlockNodeSchema = z.object({
  type: z.literal('sourceFigureBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    regionId: z.string().min(1),
    sourceVersionId: z.string().min(1),
    caption: z.string(),
    origin: z.literal('curated_from_slide'),
    sourceId: z.string().min(1).optional(),
    pageIndex: z.number().int().nonnegative().optional(),
    pageLabel: z.string().min(1).optional(),
    citationIds: z.array(z.string().min(1)).optional(),
  }),
});
export type SourceFigureBlockNode = z.infer<typeof SourceFigureBlockNodeSchema>;

export const AiCleanedSketchVariantSchema = z.object({
  sourceSceneHash: z.string().min(1),
  svgAssetId: z.string().min(1),
  operationsAssetId: z.string().min(1).optional(),
});
export type AiCleanedSketchVariant = z.infer<typeof AiCleanedSketchVariantSchema>;

export const SketchActiveViewSchema = z.enum(['original', 'ai_cleaned']);
export type SketchActiveView = z.infer<typeof SketchActiveViewSchema>;

export const SketchBlockNodeSchema = z.object({
  type: z.literal('sketchBlock'),
  attrs: z.object({
    blockId: z.string().min(1),
    engine: z.literal('excalidraw'),
    sceneAssetId: z.string().min(1),
    sceneBinaryAssetIds: z.array(z.string().min(1)).default([]),
    sceneHash: z.string().min(1),
    deterministicSvgAssetId: z.string().min(1),
    aiCleanedVariant: AiCleanedSketchVariantSchema.nullable().optional(),
    activeView: SketchActiveViewSchema.default('original'),
    origin: BlockOriginSchema.default('student'),
    caption: z.string().optional(),
  }),
});
export type SketchBlockNode = z.infer<typeof SketchBlockNodeSchema>;

export const NoteBlockNodeSchema = z.discriminatedUnion('type', [
  ParagraphNodeSchema,
  HeadingNodeSchema,
  BulletListNodeSchema,
  CodeBlockNodeSchema,
  DoubtBlockNodeSchema,
  StudyFormulaBlockNodeSchema,
  StudyDiagramBlockNodeSchema,
  SourceFigureBlockNodeSchema,
  SketchBlockNodeSchema,
]);
export type NoteBlockNode = z.infer<typeof NoteBlockNodeSchema>;

export const NoteDocContentSchema = z.object({
  type: z.literal('doc'),
  content: z.array(NoteBlockNodeSchema),
});
export type NoteDocContent = z.infer<typeof NoteDocContentSchema>;

export const NoteDocumentSchema = z.object({
  schemaVersion: z.literal(3),
  documentId: z.string().min(1),
  revisionId: z.string().min(1),
  content: NoteDocContentSchema,
});
export type NoteDocument = z.infer<typeof NoteDocumentSchema>;

/**
 * Deterministic JSON canonicalizer (sorted keys, omitting undefined fields)
 * used to guarantee reproducible block hashes across client and server.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`).join(',')}}`;
}

/**
 * Computes a deterministic SHA-256 hex digest for a canonical note block node.
 */
export function hashBlock(node: NoteBlockNode): string {
  return createHash('sha256').update(canonicalizeJson(node), 'utf8').digest('hex');
}

function inlineNodesToText(nodes?: readonly InlineNode[]): string {
  if (!nodes || nodes.length === 0) {
    return '';
  }
  return nodes
    .map((child) => {
      switch (child.type) {
        case 'text':
          return child.text;
        case 'inlineMath':
          return child.attrs.latex;
        case 'hardBreak':
          return '\n';
      }
    })
    .join('');
}

/**
 * Extracts readable UTF-16 plain text from any canonical block node.
 */
export function extractBlockPlainText(node: NoteBlockNode): string {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'doubtBlock':
      return inlineNodesToText(node.content);
    case 'codeBlock':
      return (node.content ?? []).map((t) => t.text).join('');
    case 'bulletList':
      return node.content
        .map((item) => item.content.map((p) => inlineNodesToText(p.content)).join('\n'))
        .join('\n');
    case 'studyFormulaBlock':
      return node.attrs.latex;
    case 'studyDiagramBlock':
      return node.attrs.caption ? `${node.attrs.title}: ${node.attrs.caption}` : node.attrs.title;
    case 'sourceFigureBlock':
      return node.attrs.caption;
    case 'sketchBlock':
      return node.attrs.caption ?? `[Schizzo Excalidraw ${node.attrs.blockId}]`;
  }
}

export function findBlockById(
  doc: NoteDocument,
  blockId: string,
): { block: NoteBlockNode; index: number } | null {
  const index = doc.content.content.findIndex((b) => b.attrs.blockId === blockId);
  if (index === -1) {
    return null;
  }
  const block = doc.content.content[index];
  if (!block) {
    return null;
  }
  return { block, index };
}

export interface OpenDoubtSummary {
  blockId: string;
  text: string;
  index: number;
}

/**
 * Extracts all open `doubtBlock` entries in document order so didactic review
 * gives them highest priority (v3 Context Composer invariant).
 */
export function extractOpenDoubts(doc: NoteDocument): OpenDoubtSummary[] {
  const doubts: OpenDoubtSummary[] = [];
  doc.content.content.forEach((node, index) => {
    if (node.type === 'doubtBlock' && node.attrs.status === 'open') {
      doubts.push({
        blockId: node.attrs.blockId,
        text: extractBlockPlainText(node).trim(),
        index,
      });
    }
  });
  return doubts;
}

export interface FormulaPreviewItem {
  blockId: string;
  latex: string;
  origin: BlockOrigin;
  inline: boolean;
}

/**
 * Extracts formula LaTeX previews from both `studyFormulaBlock` nodes and inline
 * `inlineMath` nodes inside paragraphs/headings/doubts.
 */
export function extractFormulaPreview(doc: NoteDocument): FormulaPreviewItem[] {
  const previews: FormulaPreviewItem[] = [];

  for (const node of doc.content.content) {
    if (node.type === 'studyFormulaBlock') {
      previews.push({
        blockId: node.attrs.blockId,
        latex: node.attrs.latex,
        origin: node.attrs.origin,
        inline: false,
      });
      continue;
    }

    if (
      (node.type === 'paragraph' || node.type === 'heading' || node.type === 'doubtBlock') &&
      node.content
    ) {
      for (const inline of node.content) {
        if (inline.type === 'inlineMath') {
          previews.push({
            blockId: node.attrs.blockId,
            latex: inline.attrs.latex,
            origin: node.attrs.origin ?? 'student',
            inline: true,
          });
        }
      }
    }
  }

  return previews;
}

export interface PublicShareSanitizationResult {
  document: NoteDocument;
  strippedBlockIds: string[];
  strippedCount: number;
}

function buildPublicSharePlaceholder(
  blockId: string,
  label: string,
  pageLabel?: string,
): ParagraphNode {
  const locationSuffix = pageLabel ? ` (pagina ${pageLabel})` : '';
  const detail = label.trim() ? `: ${label.trim()}` : '';
  return {
    type: 'paragraph',
    attrs: {
      blockId,
      origin: 'student',
    },
    content: [
      {
        type: 'text',
        text: `[Riferimento materiale docente omesso in condivisione pubblica${locationSuffix}${detail}]`,
      },
    ],
  };
}

function stripSlideRefsFromSourceRef(ref?: SourceRef): SourceRef | undefined {
  if (!ref) {
    return undefined;
  }
  return {
    explanationVersionId: ref.explanationVersionId,
    pageLabel: ref.pageLabel,
    citationIds: [...ref.citationIds],
  };
}

/**
 * Strict copyright policy for `public_share` exports/links:
 * - Replaces every `sourceFigureBlock` (teacher slide crops) with a safe textual citation placeholder.
 * - Replaces any block marked `origin: 'curated_from_slide'` (including slide-derived diagrams/formulas/excerpts)
 *   with a safe textual citation placeholder stripping protected asset IDs.
 * - Preserves student prose, headings, lists, code, doubts, student/explanation formulas, and original Excalidraw sketches.
 */
export function sanitizeNoteForPublicShareDetailed(
  doc: NoteDocument,
): PublicShareSanitizationResult {
  const parsed = NoteDocumentSchema.parse(doc);
  const strippedBlockIds: string[] = [];

  const sanitizedBlocks: NoteBlockNode[] = parsed.content.content.map((node) => {
    if (node.type === 'sourceFigureBlock') {
      strippedBlockIds.push(node.attrs.blockId);
      return buildPublicSharePlaceholder(
        node.attrs.blockId,
        node.attrs.caption,
        node.attrs.pageLabel,
      );
    }

    if (node.attrs.origin === 'curated_from_slide') {
      strippedBlockIds.push(node.attrs.blockId);
      const label =
        node.type === 'studyDiagramBlock'
          ? node.attrs.title
          : node.type === 'studyFormulaBlock'
            ? (node.attrs.caption ?? 'Formula da slide del docente')
            : node.type === 'sketchBlock'
              ? (node.attrs.caption ?? 'Asset grafico da slide del docente')
              : 'Estratto da slide del docente';
      const pageLabel =
        node.type === 'studyDiagramBlock' || node.type === 'studyFormulaBlock'
          ? node.attrs.sourceRef?.pageLabel
          : undefined;
      return buildPublicSharePlaceholder(node.attrs.blockId, label, pageLabel);
    }

    // Clone preserved student / explanation nodes and ensure no private slide regionId leaks
    if (node.type === 'studyFormulaBlock') {
      return {
        ...node,
        attrs: {
          ...node.attrs,
          sourceRef: stripSlideRefsFromSourceRef(node.attrs.sourceRef),
        },
      };
    }

    if (node.type === 'studyDiagramBlock') {
      return {
        ...node,
        attrs: {
          ...node.attrs,
          sourceRef: stripSlideRefsFromSourceRef(node.attrs.sourceRef),
        },
      };
    }

    return structuredClone(node);
  });

  const sanitizedDoc: NoteDocument = NoteDocumentSchema.parse({
    schemaVersion: 3,
    documentId: parsed.documentId,
    revisionId: parsed.revisionId,
    content: {
      type: 'doc',
      content: sanitizedBlocks,
    },
  });

  return {
    document: sanitizedDoc,
    strippedBlockIds,
    strippedCount: strippedBlockIds.length,
  };
}

/**
 * Convenience wrapper returning the sanitized `NoteDocument` directly for `public_share`.
 */
export function sanitizeNoteForPublicShare(doc: NoteDocument): NoteDocument {
  return sanitizeNoteForPublicShareDetailed(doc).document;
}
