import { z } from 'zod';

export const SourceRoleSchema = z.enum([
  'slide',
  'trascrizione',
  'dispensa',
  'appunti',
  'esercizi',
  'temi_esame',
]);
export type SourceRole = z.infer<typeof SourceRoleSchema>;

export const RegionReliabilitySchema = z.enum([
  'verified_region',
  'text_ok_region_uncertain',
  'page_only',
]);
export type RegionReliability = z.infer<typeof RegionReliabilitySchema>;

export const ParserModeSchema = z.enum([
  'native_digital',
  'managed_ocr',
  'byok_ocr',
  'local_ocr',
]);
export type ParserMode = z.infer<typeof ParserModeSchema>;

export const NormalizedBboxSchema = z
  .tuple([
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
  ])
  .refine(([x0, y0, x1, y1]) => x0 < x1 && y0 < y1, {
    message: 'Normalized top-left bbox [x0, y0, x1, y1] must satisfy x0 < x1 and y0 < y1',
  });
export type NormalizedBbox = z.infer<typeof NormalizedBboxSchema>;

export interface SourceSectionInput {
  sectionId: string;
  parentSectionId?: string | null;
  title: string;
  level: number;
  pageStart?: number | null;
  pageEnd?: number | null;
  orderIndex: number;
  children?: SourceSectionInput[];
}

export interface SourceSection {
  sectionId: string;
  parentSectionId: string | null;
  title: string;
  level: number;
  pageStart?: number | null;
  pageEnd?: number | null;
  orderIndex: number;
  children?: SourceSection[];
}

export const SourceSectionSchema: z.ZodType<SourceSection, z.ZodTypeDef, SourceSectionInput> = z.lazy(
  () =>
    z.object({
      sectionId: z.string().min(1),
      parentSectionId: z.string().min(1).nullable().default(null),
      title: z.string().min(1),
      level: z.number().int().min(1).max(6),
      pageStart: z.number().int().nonnegative().nullable().optional(),
      pageEnd: z.number().int().nonnegative().nullable().optional(),
      orderIndex: z.number().int().nonnegative(),
      children: z.array(SourceSectionSchema).optional(),
    }),
);

export const SourcePageSchema = z.object({
  pageIndex: z.number().int().nonnegative(),
  pageLabel: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
  reliability: RegionReliabilitySchema.default('verified_region'),
});
export type SourcePage = z.infer<typeof SourcePageSchema>;

export const SourcePassageSchema = z.object({
  passageId: z.string().min(1),
  sectionId: z.string().min(1).nullable().default(null),
  pageIndex: z.number().int().nonnegative().nullable().default(null),
  pageLabel: z.string().min(1).nullable().default(null),
  orderIndex: z.number().int().nonnegative(),
  text: z.string(),
  symbolicTokens: z.string(),
  latexBlocks: z.array(z.string()).default([]),
  timecodeStart: z.string().optional(),
  timecodeEnd: z.string().optional(),
  speaker: z.string().optional(),
});
export type SourcePassage = z.infer<typeof SourcePassageSchema>;

export const SourceRegionKindSchema = z.enum([
  'figure',
  'formula',
  'table',
  'code',
  'text_block',
  'slide_crop',
]);
export type SourceRegionKind = z.infer<typeof SourceRegionKindSchema>;

export const SourceRegionSchema = z.object({
  regionId: z.string().min(1),
  passageId: z.string().min(1).nullable().default(null),
  pageIndex: z.number().int().nonnegative(),
  pageLabel: z.string().min(1),
  coordinateSystem: z
    .literal('normalized_top_left_visible_oriented_page')
    .default('normalized_top_left_visible_oriented_page'),
  bbox: NormalizedBboxSchema,
  reliability: RegionReliabilitySchema,
  kind: SourceRegionKindSchema.default('figure'),
  caption: z.string().optional(),
});
export type SourceRegion = z.infer<typeof SourceRegionSchema>;

export const SourceManifestStatsSchema = z.object({
  pageCount: z.number().int().nonnegative(),
  passageCount: z.number().int().nonnegative(),
  regionCount: z.number().int().nonnegative(),
  verifiedRegionCount: z.number().int().nonnegative().default(0),
  uncertainRegionCount: z.number().int().nonnegative().default(0),
  pageOnlyCount: z.number().int().nonnegative().default(0),
});
export type SourceManifestStats = z.infer<typeof SourceManifestStatsSchema>;

export const SourceManifestSchema = z.object({
  sourceName: z.string().min(1),
  mimeType: z.string().min(1),
  role: SourceRoleSchema,
  parserVersion: z.string().min(1),
  parserMode: ParserModeSchema.default('native_digital'),
  sections: z.array(SourceSectionSchema).default([]),
  pages: z.array(SourcePageSchema).default([]),
  passages: z.array(SourcePassageSchema).default([]),
  regions: z.array(SourceRegionSchema).default([]),
  warnings: z.array(z.string()).default([]),
  stats: SourceManifestStatsSchema.optional(),
});
export type SourceManifest = z.infer<typeof SourceManifestSchema>;

export const ImportLimitsSchema = z.object({
  maxZipFiles: z.number().int().positive().default(100),
  maxZipUncompressedBytes: z.number().int().positive().default(157_286_400),
  maxPdfPages: z.number().int().positive().default(250),
  maxTotalMegapixels: z.number().positive().default(400),
  jobTimeoutSeconds: z.number().int().positive().default(120),
  allowNestedZip: z.boolean().default(false),
});
export type ImportLimits = z.infer<typeof ImportLimitsSchema>;

export const DEFAULT_IMPORT_LIMITS: ImportLimits = ImportLimitsSchema.parse({});
