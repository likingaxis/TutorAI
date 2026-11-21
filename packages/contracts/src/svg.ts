import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser';

export const ALLOWED_SVG_TAGS = new Set<string>([
  'svg',
  'g',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'marker',
  'clipPath',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'title',
  'desc',
]);

const DRAWABLE_SHAPE_TAGS = new Set<string>([
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
]);

const EXPLICITLY_FORBIDDEN_TAGS = new Set<string>([
  'script',
  'foreignobject',
  'image',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'animate',
  'set',
  'animatetransform',
  'animatemotion',
]);

const ALLOWED_SVG_ATTRS = new Set<string>([
  'xmlns',
  'xmlns:xlink',
  'id',
  'class',
  'role',
  'viewBox',
  'width',
  'height',
  'preserveAspectRatio',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'dx',
  'dy',
  'd',
  'points',
  'pathLength',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'opacity',
  'color',
  'display',
  'visibility',
  'style',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'word-spacing',
  'text-anchor',
  'text-decoration',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'xml:space',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'markerWidth',
  'markerHeight',
  'refX',
  'refY',
  'orient',
  'markerUnits',
  'marker-start',
  'marker-mid',
  'marker-end',
  'clip-path',
  'clip-rule',
  'clipPathUnits',
  'vector-effect',
  'shape-rendering',
  'text-rendering',
  'href',
  'xlink:href',
  'lang',
  'xml:lang',
]);

const ALLOWED_XMLNS_VALUES: Record<string, string> = {
  xmlns: 'http://www.w3.org/2000/svg',
  'xmlns:xlink': 'http://www.w3.org/1999/xlink',
};

export interface SvgValidationOptions {
  maxBytes?: number;
  maxElements?: number;
  minFontSize?: number;
  minAspectRatio?: number;
  maxAspectRatio?: number;
  rejectTinyFont?: boolean;
}

export interface SvgValidationIssue {
  code: string;
  message: string;
  tag?: string;
  attribute?: string;
}

export interface SvgViewBox {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export interface SvgValidationMetrics {
  byteLength: number;
  elementCount: number;
  shapeCount: number;
  textCount: number;
  viewBox: SvgViewBox | null;
  aspectRatio: number | null;
  minFontSize: number | null;
}

export interface SvgValidationResult {
  valid: boolean;
  sanitizedSvg: string | null;
  errors: SvgValidationIssue[];
  warnings: SvgValidationIssue[];
  metrics: SvgValidationMetrics;
}

const DEFAULT_OPTIONS: Required<SvgValidationOptions> = {
  maxBytes: 120 * 1024, // 120 KB
  maxElements: 450,
  minFontSize: 9,
  minAspectRatio: 0.15,
  maxAspectRatio: 8.0,
  rejectTinyFont: true,
};

type OrderedXmlNode = Record<string, unknown>;

function decodeEntitiesForSecurityCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '')
    .replace(/[\u0000-\u001F\u007F]/g, '');
}

function parseNumericFontSize(raw: string): number | null {
  const match = raw.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|em|rem|%)?$/i);
  if (!match) {
    return null;
  }
  const num = Number(match[1]);
  if (!Number.isFinite(num)) {
    return null;
  }
  const unit = (match[2] ?? 'px').toLowerCase();
  if (unit === 'pt') {
    return num * (96 / 72);
  }
  if (unit === 'em' || unit === 'rem') {
    return num * 16;
  }
  if (unit === '%') {
    return (num / 100) * 16;
  }
  return num;
}

function extractStyleFontSize(styleValue: string): number | null {
  const declarations = styleValue.split(';');
  for (const decl of declarations) {
    const [rawProp, rawVal] = decl.split(':');
    if (rawProp && rawVal && rawProp.trim().toLowerCase() === 'font-size') {
      return parseNumericFontSize(rawVal);
    }
  }
  return null;
}

function checkAttributeSecurity(
  tagName: string,
  attrName: string,
  rawValue: string,
  errors: SvgValidationIssue[],
): boolean {
  const lowerAttr = attrName.toLowerCase();

  // 1. Block all event handlers (on*)
  if (lowerAttr.startsWith('on')) {
    errors.push({
      code: 'FORBIDDEN_EVENT_HANDLER',
      message: `Event handler attribute '${attrName}' is forbidden in editorial SVG`,
      tag: tagName,
      attribute: attrName,
    });
    return false;
  }

  // 2. Allow exact XML namespace declarations ONLY
  if (lowerAttr === 'xmlns' || lowerAttr === 'xmlns:xlink') {
    if (ALLOWED_XMLNS_VALUES[lowerAttr] !== rawValue.trim()) {
      errors.push({
        code: 'INVALID_NAMESPACE',
        message: `Namespace attribute '${attrName}' must match standard SVG/XLink URI`,
        tag: tagName,
        attribute: attrName,
      });
      return false;
    }
    return true;
  }

  // 3. Enforce strict attribute allowlist (plus aria-* accessibility attributes)
  const isAriaAttr = /^aria-[a-z0-9-]+$/i.test(attrName);
  if (!isAriaAttr && !ALLOWED_SVG_ATTRS.has(attrName)) {
    errors.push({
      code: 'DISALLOWED_ATTRIBUTE',
      message: `Attribute '${attrName}' is not in the editorial SVG allowlist`,
      tag: tagName,
      attribute: attrName,
    });
    return false;
  }

  // 4. Inspect decoded value for dangerous URI schemes or external URLs
  const decoded = decodeEntitiesForSecurityCheck(rawValue);
  const compact = decoded.replace(/\s+/g, '').toLowerCase();

  if (
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:text/html') ||
    compact.includes('data:image/svg+xml') ||
    compact.includes('expression(') ||
    compact.includes('@import') ||
    compact.includes('-moz-binding') ||
    compact.includes('behavior:')
  ) {
    errors.push({
      code: 'FORBIDDEN_URI_OR_SCRIPT',
      message: `Attribute '${attrName}' contains a forbidden script/data/CSS payload`,
      tag: tagName,
      attribute: attrName,
    });
    return false;
  }

  // Block external URLs in href, xlink:href, url(...), or any attribute value
  if (
    /(?:https?:|ftp:|file:|\/\/)/i.test(compact)
  ) {
    errors.push({
      code: 'EXTERNAL_URL_FORBIDDEN',
      message: `External URL in attribute '${attrName}' is forbidden in editorial SVG`,
      tag: tagName,
      attribute: attrName,
    });
    return false;
  }

  // Validate href / xlink:href strictly as local fragment references (#id)
  if (lowerAttr === 'href' || lowerAttr === 'xlink:href') {
    if (!/^#[A-Za-z_][A-Za-z0-9_.-]*$/.test(rawValue.trim())) {
      errors.push({
        code: 'EXTERNAL_URL_FORBIDDEN',
        message: `Attribute '${attrName}' may only reference local '#id' fragments`,
        tag: tagName,
        attribute: attrName,
      });
      return false;
    }
  }

  // Validate any url(...) references (fill, stroke, clip-path, marker-*, style) to be local fragments only
  const urlMatches = decoded.matchAll(/url\s*\(\s*([^)]+)\s*\)/gi);
  for (const match of urlMatches) {
    const inner = (match[1] ?? '').trim().replace(/^['"]|['"]$/g, '');
    if (!/^#[A-Za-z_][A-Za-z0-9_.-]*$/.test(inner)) {
      errors.push({
        code: 'EXTERNAL_URL_FORBIDDEN',
        message: `Only local fragment references url(#id) are allowed in '${attrName}'`,
        tag: tagName,
        attribute: attrName,
      });
      return false;
    }
  }

  return true;
}

function parseViewBox(raw: string): SvgViewBox | null {
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .filter((p) => p.length > 0);
  if (parts.length !== 4) {
    return null;
  }
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const [minX, minY, width, height] = nums as [number, number, number, number];
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { minX, minY, width, height };
}

/**
 * Editorial SVG Visual Harness validator & sanitizer.
 *
 * Parses raw SVG with a strict real XML parser (`fast-xml-parser`), validates tags,
 * attributes, security invariants, complexity caps, viewBox sanity, and readability,
 * and re-serializes clean canonical SVG XML.
 */
export function validateAndSanitizeEditorialSvg(
  rawSvg: string,
  options?: SvgValidationOptions,
): SvgValidationResult {
  const opts: Required<SvgValidationOptions> = { ...DEFAULT_OPTIONS, ...options };
  const errors: SvgValidationIssue[] = [];
  const warnings: SvgValidationIssue[] = [];
  const metrics: SvgValidationMetrics = {
    byteLength: Buffer.byteLength(rawSvg ?? '', 'utf8'),
    elementCount: 0,
    shapeCount: 0,
    textCount: 0,
    viewBox: null,
    aspectRatio: null,
    minFontSize: null,
  };

  if (typeof rawSvg !== 'string' || rawSvg.trim().length === 0) {
    errors.push({ code: 'EMPTY_INPUT', message: 'SVG input must be a non-empty string' });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  if (metrics.byteLength > opts.maxBytes) {
    errors.push({
      code: 'MAX_BYTES_EXCEEDED',
      message: `SVG byte length (${metrics.byteLength}) exceeds limit of ${opts.maxBytes} bytes`,
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  const trimmed = rawSvg.trim();

  // Reject XML DOCTYPE / ENTITY / processing instruction stylesheets (XXE / billion laughs / external CSS)
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(trimmed) || /<\?\s*xml-stylesheet\b/i.test(trimmed)) {
    errors.push({
      code: 'FORBIDDEN_XML_PROLOG',
      message: 'XML DOCTYPE, ENTITY, and xml-stylesheet declarations are forbidden',
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  const xmlValidation = XMLValidator.validate(trimmed, {
    allowBooleanAttributes: false,
  });
  if (xmlValidation !== true) {
    errors.push({
      code: 'MALFORMED_XML',
      message: `Malformed XML: ${xmlValidation.err.msg} (line ${xmlValidation.err.line}, col ${xmlValidation.err.col})`,
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    allowBooleanAttributes: false,
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: false,
    commentPropName: '#comment',
    cdataPropName: '#cdata',
    processEntities: false,
  });

  let parsed: OrderedXmlNode[];
  try {
    parsed = parser.parse(trimmed) as OrderedXmlNode[];
  } catch (err) {
    errors.push({
      code: 'XML_PARSE_ERROR',
      message: err instanceof Error ? err.message : 'Failed to parse XML',
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  const rootElements = parsed.filter((node) => {
    const keys = Object.keys(node).filter((k) => k !== ':@');
    const tag = keys[0];
    return tag !== undefined && tag !== '?xml' && tag !== '#comment' && tag !== '#text';
  });

  if (rootElements.length !== 1) {
    errors.push({
      code: 'INVALID_ROOT',
      message: `Expected exactly one root <svg> element, found ${rootElements.length}`,
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  const rootNode = rootElements[0]!;
  const rootTag = Object.keys(rootNode).find((k) => k !== ':@');
  if (rootTag !== 'svg') {
    errors.push({
      code: 'INVALID_ROOT',
      message: `Root element must be <svg>, got <${rootTag ?? 'unknown'}>`,
    });
    return { valid: false, sanitizedSvg: null, errors, warnings, metrics };
  }

  function walkAndSanitize(
    nodes: OrderedXmlNode[],
    inheritedFontSize: number | null,
    isRootLevel: boolean,
  ): OrderedXmlNode[] {
    const sanitized: OrderedXmlNode[] = [];

    for (const node of nodes) {
      if ('#text' in node) {
        sanitized.push({ '#text': node['#text'] });
        continue;
      }

      if ('#comment' in node || '#cdata' in node) {
        // Strip comments and CDATA cleanly
        continue;
      }

      const tagName = Object.keys(node).find((k) => k !== ':@');
      if (!tagName) {
        continue;
      }

      if (tagName.startsWith('?')) {
        continue;
      }

      metrics.elementCount += 1;
      if (metrics.elementCount > opts.maxElements) {
        if (metrics.elementCount === opts.maxElements + 1) {
          errors.push({
            code: 'MAX_ELEMENTS_EXCEEDED',
            message: `SVG element count exceeds maximum cap of ${opts.maxElements}`,
          });
        }
        continue;
      }

      const lowerTag = tagName.toLowerCase();
      if (!ALLOWED_SVG_TAGS.has(tagName)) {
        errors.push({
          code: EXPLICITLY_FORBIDDEN_TAGS.has(lowerTag) ? 'FORBIDDEN_TAG' : 'DISALLOWED_TAG',
          message: `Tag <${tagName}> is not allowed in editorial SVG`,
          tag: tagName,
        });
        continue;
      }

      if (DRAWABLE_SHAPE_TAGS.has(tagName)) {
        metrics.shapeCount += 1;
      }
      if (tagName === 'text' || tagName === 'tspan') {
        metrics.textCount += 1;
      }

      const rawAttrs = (node[':@'] as Record<string, string> | undefined) ?? {};
      const cleanAttrs: Record<string, string> = {};
      let localFontSize: number | null = inheritedFontSize;

      for (const [prefixedKey, attrVal] of Object.entries(rawAttrs)) {
        const attrName = prefixedKey.startsWith('@_') ? prefixedKey.slice(2) : prefixedKey;
        const valStr = String(attrVal);
        const ok = checkAttributeSecurity(tagName, attrName, valStr, errors);
        if (!ok) {
          continue;
        }
        cleanAttrs[`@_${attrName}`] = valStr;

        if (attrName === 'font-size') {
          const parsedSize = parseNumericFontSize(valStr);
          if (parsedSize !== null) {
            localFontSize = parsedSize;
          }
        } else if (attrName === 'style') {
          const styleSize = extractStyleFontSize(valStr);
          if (styleSize !== null) {
            localFontSize = styleSize;
          }
        }
      }

      if (isRootLevel && tagName === 'svg') {
        if (!cleanAttrs['@_xmlns']) {
          cleanAttrs['@_xmlns'] = 'http://www.w3.org/2000/svg';
        }
        const rawViewBox = cleanAttrs['@_viewBox'];
        if (!rawViewBox) {
          errors.push({
            code: 'MISSING_VIEWBOX',
            message: 'Root <svg> element must define a valid numeric viewBox',
            tag: 'svg',
            attribute: 'viewBox',
          });
        } else {
          const vb = parseViewBox(rawViewBox);
          if (!vb) {
            errors.push({
              code: 'INVALID_VIEWBOX',
              message: `Invalid numeric viewBox '${rawViewBox}'`,
              tag: 'svg',
              attribute: 'viewBox',
            });
          } else {
            metrics.viewBox = vb;
            const aspectRatio = vb.width / vb.height;
            metrics.aspectRatio = aspectRatio;
            if (vb.width < 40 || vb.height < 40 || vb.width > 10000 || vb.height > 10000) {
              errors.push({
                code: 'VIEWBOX_OUT_OF_BOUNDS',
                message: `viewBox dimensions (${vb.width}x${vb.height}) are outside safe bounds [40..10000]`,
                tag: 'svg',
                attribute: 'viewBox',
              });
            }
            if (aspectRatio < opts.minAspectRatio || aspectRatio > opts.maxAspectRatio) {
              errors.push({
                code: 'INVALID_ASPECT_RATIO',
                message: `viewBox aspect ratio (${aspectRatio.toFixed(2)}) is outside [${opts.minAspectRatio}, ${opts.maxAspectRatio}]`,
                tag: 'svg',
                attribute: 'viewBox',
              });
            }
          }
        }
      }

      if ((tagName === 'text' || tagName === 'tspan') && localFontSize !== null) {
        if (metrics.minFontSize === null || localFontSize < metrics.minFontSize) {
          metrics.minFontSize = localFontSize;
        }
        if (localFontSize < opts.minFontSize) {
          const issue: SvgValidationIssue = {
            code: 'TINY_FONT_SIZE',
            message: `Font size ${localFontSize}px on <${tagName}> is below minimum readable threshold (${opts.minFontSize}px)`,
            tag: tagName,
            attribute: 'font-size',
          };
          if (opts.rejectTinyFont) {
            errors.push(issue);
          } else {
            warnings.push(issue);
          }
        } else if (localFontSize < 11) {
          warnings.push({
            code: 'SMALL_FONT_SIZE',
            message: `Font size ${localFontSize}px on <${tagName}> may be hard to read on mobile`,
            tag: tagName,
            attribute: 'font-size',
          });
        }
      }

      const rawChildren = Array.isArray(node[tagName]) ? (node[tagName] as OrderedXmlNode[]) : [];
      const sanitizedChildren = walkAndSanitize(rawChildren, localFontSize, false);

      const rebuilt: OrderedXmlNode = { [tagName]: sanitizedChildren };
      if (Object.keys(cleanAttrs).length > 0) {
        rebuilt[':@'] = cleanAttrs;
      }
      sanitized.push(rebuilt);
    }

    return sanitized;
  }

  const sanitizedTree = walkAndSanitize([rootNode], null, true);

  // Structural / readability checks
  if (metrics.shapeCount === 0 && metrics.textCount === 0) {
    errors.push({
      code: 'EMPTY_SVG',
      message: 'Editorial SVG must contain drawable shapes or text labels',
    });
  } else {
    if (metrics.shapeCount === 0) {
      warnings.push({
        code: 'MISSING_SHAPES',
        message: 'Editorial SVG contains no geometric shapes',
      });
    }
    if (metrics.textCount === 0) {
      warnings.push({
        code: 'MISSING_TEXT',
        message: 'Editorial SVG contains no text labels or legend',
      });
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      sanitizedSvg: null,
      errors,
      warnings,
      metrics,
    };
  }

  const builder = new XMLBuilder({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    suppressEmptyNode: true,
    format: false,
    processEntities: false,
  });

  const sanitizedSvg = String(builder.build(sanitizedTree)).trim();
  return {
    valid: true,
    sanitizedSvg,
    errors: [],
    warnings,
    metrics,
  };
}
