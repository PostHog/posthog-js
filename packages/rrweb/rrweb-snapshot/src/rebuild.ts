import {
  cssScanStart,
  isBetweenRules,
  mediaSelectorPlugin,
  pseudoClassPlugin,
  scanCss,
} from './css';
import safeParser from 'postcss-safe-parser';
import {
  type serializedNodeWithId,
  NodeType,
  type elementNode,
  type legacyAttributes,
} from '@posthog/rrweb-types';
import {
  type tagMap,
  type BuildCache,
  type CssScanState,
  type StyleTextRecord,
  type textNode,
} from './types';
import {
  isElement,
  Mirror,
  isNodeMetaEqual,
  extractFileExtension,
  attachShadowRootSafely,
  SCRIPT_PLACEHOLDER,
  restoreSelectState,
} from './utils';
import postcss, { type Parser } from 'postcss';

const tagMap: tagMap = {
  script: 'noscript',
  // camel case svg element tag names
  altglyph: 'altGlyph',
  altglyphdef: 'altGlyphDef',
  altglyphitem: 'altGlyphItem',
  animatecolor: 'animateColor',
  animatemotion: 'animateMotion',
  animatetransform: 'animateTransform',
  clippath: 'clipPath',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feconvolvematrix: 'feConvolveMatrix',
  fediffuselighting: 'feDiffuseLighting',
  fedisplacementmap: 'feDisplacementMap',
  fedistantlight: 'feDistantLight',
  fedropshadow: 'feDropShadow',
  feflood: 'feFlood',
  fefunca: 'feFuncA',
  fefuncb: 'feFuncB',
  fefuncg: 'feFuncG',
  fefuncr: 'feFuncR',
  fegaussianblur: 'feGaussianBlur',
  feimage: 'feImage',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  femorphology: 'feMorphology',
  feoffset: 'feOffset',
  fepointlight: 'fePointLight',
  fespecularlighting: 'feSpecularLighting',
  fespotlight: 'feSpotLight',
  fetile: 'feTile',
  feturbulence: 'feTurbulence',
  foreignobject: 'foreignObject',
  glyphref: 'glyphRef',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
};
function getTagName(n: elementNode): string {
  let tagName = tagMap[n.tagName] ? tagMap[n.tagName] : n.tagName;
  if (tagName === 'link' && n.attributes._cssText) {
    tagName = 'style';
  }
  return tagName;
}

export function adaptCssForReplay(cssText: string, cache: BuildCache): string {
  const cachedStyle = cache?.stylesWithHoverClass.get(cssText);
  if (cachedStyle) return cachedStyle;

  let result = cssText;
  try {
    const ast: { css: string } = postcss([
      mediaSelectorPlugin,
      pseudoClassPlugin,
    ]).process(cssText, {
      // The DefinitelyTyped package can resolve a different PostCSS patch, but the parser API is compatible.
      parser: safeParser as unknown as Parser,
    });
    result = ast.css;
  } catch (error) {
    // on the replay side so should be ok to just log here
    console.warn('Failed to adapt css for replay', error);
  }
  cache?.stylesWithHoverClass.set(cssText, result);
  return result;
}

type StyleText = { nodeType: number; textContent: string | null };
type StylePiece = { node: StyleText; raw: string; record?: StyleTextRecord };

const TEXT_NODE = 3;

/** What a mirror gives for a node it does not hold. */
const UNMIRRORED = -1;

/**
 * How many times a text node's text is parsed joined to its neighbours'. A
 * run that changes with every mutation is parsed again each time, so without
 * a limit a recording could make the player parse, and keep, its whole
 * stylesheet once per mutation. Past the limit the run is replayed as recorded.
 */
const MAX_JOINS = 8;

function styleTextRecords(cache: BuildCache): Map<number, StyleTextRecord> {
  return (cache.styleTexts ??= new Map<number, StyleTextRecord>());
}

/**
 * Notes that a text mutation gave a `<style>` text node this text. The
 * replayer writes such text as recorded, without adapting it.
 */
export function recordStyleTextMutation(
  id: number,
  text: string,
  cache: BuildCache,
): void {
  const records = styleTextRecords(cache);
  records.set(id, {
    raw: text,
    adapted: false,
    joined: false,
    joins: records.get(id)?.joins ?? 0,
  });
}

function sameScanState(a: CssScanState, b: CssScanState): boolean {
  return (
    a.depth === b.depth &&
    a.inPrelude === b.inPrelude &&
    a.inside === b.inside &&
    a.pending === b.pending
  );
}

/**
 * Scans a piece on from `from`. A `<style>` can hold thousands of text nodes
 * and get one more with every mutation, so each record keeps its last answer.
 */
function scanPiece(piece: StylePiece, from: CssScanState): CssScanState {
  const known = piece.record?.scan;
  if (known && sameScanState(known.from, from)) return known.to;
  const to = scanCss(piece.raw, from);
  if (piece.record) piece.record.scan = { from, to };
  return to;
}

/** Whether the run was written joined before, with these same texts. */
function isWrittenRun(run: StylePiece[]): boolean {
  const written = run[0].record?.run;
  return (
    written?.length === run.length &&
    run.every(({ record }, position) => record === written[position])
  );
}

/**
 * A `<style>` can hold its CSS in several text nodes, which the browser reads
 * as one stylesheet. The text can be cut anywhere: WebKit's HTML parser starts
 * a new text node every 65,536 characters, so a cut often falls inside an
 * `@media` block. Parsed alone, the first piece has its open blocks closed and
 * the next one loses its closing braces, so its rules apply outside their
 * `@media` and `@layer`.
 *
 * Pieces that are not stylesheets on their own are therefore adapted joined.
 * The first node of such a run gets the whole result and the others are
 * emptied, which keeps every recorded node in place for later mutations.
 *
 * Call this once the text nodes of a `<style>` are built, added, removed or
 * changed. `style` can be an element of the DOM or of rrdom, with its mirror.
 * `built` says the text nodes were just built holding their recorded text,
 * not yet adapted, so that each piece is parsed once, alone or joined.
 */
export function adaptStyleTextNodes<TNode extends StyleText>(
  style: { childNodes: ArrayLike<TNode> },
  mirror: { getId(node: TNode): number },
  cache: BuildCache,
  built = false,
): void {
  const records = styleTextRecords(cache);
  const pieces = Array.from(style.childNodes)
    .filter((node) => node.nodeType === TEXT_NODE)
    .map((node) => {
      const id = mirror.getId(node);
      // A node outside the mirror has no id of its own to keep a record by.
      const record = id === UNMIRRORED ? undefined : records.get(id);
      // a node with no record holds the text it was recorded with
      return { node, id, record, raw: record?.raw ?? (node.textContent || '') };
    });
  if (!pieces.some(({ record }) => record?.adapted || record?.joined)) return;

  let state = cssScanStart;
  let start = 0;
  pieces.forEach((piece, index) => {
    state = scanPiece(piece, state);
    if (index < pieces.length - 1 && !isBetweenRules(state)) return;
    const first = start;
    start = index + 1;
    state = cssScanStart;
    // The usual case: a stylesheet of its own, which holds its own text.
    if (first === index && !piece.record?.joined) {
      if (built && piece.record?.adapted) {
        piece.node.textContent = adaptCssForReplay(piece.raw, cache);
      }
      return;
    }

    const run = pieces.slice(first, index + 1);
    // Emptied, a node outside the mirror would lose its text for good.
    const joined =
      run.length > 1 &&
      run.some((p) => p.record?.adapted) &&
      run.every((p) => p.id !== UNMIRRORED);
    // Leave alone every text that is the node's own and already adapted.
    if (!joined && !built && !run.some((p) => p.record?.joined)) return;
    // Writing it again would undo what a plugin changed in the text since.
    if (joined && isWrittenRun(run)) return;

    let texts: string[];
    if (!joined) {
      texts = run.map(({ raw, record }) =>
        record?.adapted ? adaptCssForReplay(raw, cache) : raw,
      );
    } else {
      for (const p of run) {
        p.record ??= { raw: p.raw, adapted: false, joined: false, joins: 0 };
        records.set(p.id, p.record);
      }
      if (run.some((p) => p.record!.joins >= MAX_JOINS)) {
        // Unadapted, the pieces still read as the stylesheet that was recorded.
        texts = run.map((p) => p.raw);
      } else {
        const css = run.map((p) => p.raw).join('');
        if (!cache.stylesWithHoverClass.has(css)) {
          for (const p of run) p.record!.joins++;
        }
        texts = run.map(() => '');
        texts[0] = adaptCssForReplay(css, cache);
      }
    }
    const written = joined ? run.map((p) => p.record!) : undefined;
    // Last node first: a connected `<style>` is parsed again on each write,
    // and this way it never holds the joined text next to a stale piece.
    for (let position = run.length - 1; position >= 0; position--) {
      const { node, record } = run[position];
      if (!record) continue;
      if ((node.textContent || '') !== texts[position]) {
        node.textContent = texts[position];
      }
      record.joined = joined;
      record.run = written;
    }
  });
}

export function createCache(): BuildCache {
  const stylesWithHoverClass: Map<string, string> = new Map();
  return {
    stylesWithHoverClass,
  };
}

const reservedCustomElementNames = new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

function isPlausibleCustomElementName(name: string): boolean {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (reservedCustomElementNames.has(name)) return false;
  if (!name.includes('-')) return false;
  const first = name.charCodeAt(0);
  return first >= 0x61 && first <= 0x7a;
}

const warnedCustomElementNames = new Set<string>();
const warnedShadowHostTags = new Set<string>();

function safeDocNode(
  n: textNode & { id: number },
  options: {
    doc: Document;
    hackCss: boolean;
    cache: BuildCache;
  },
) {
  // A `<script>` is rebuilt as `<noscript>` so it cannot execute (see tagMap).
  // Its serialized content is the SCRIPT_PLACEHOLDER sentinel, never real script
  // text. Scripting is off in the replay iframe, so `<noscript>` content renders
  // as visible text — and the `noscript { display: none }` replay style is
  // document-scoped, so it never reaches shadow roots. Emit an empty text node so
  // the placeholder cannot render in any context.
  if (n.textContent === SCRIPT_PLACEHOLDER) {
    return options.doc.createTextNode('');
  }

  let stringContent = n.textContent;
  const adapted = n.isStyle && options.hackCss;
  if (adapted) {
    try {
      stringContent = adaptCssForReplay(n.textContent, options.cache);
    } catch {
      // if, for example, a style node has multiple text nodes
      // which can only be adopted to CSS all together,
      // then this will fail...
      // ignore
    }
  }

  const records = styleTextRecords(options.cache);
  if (adapted) {
    records.set(n.id, {
      raw: n.textContent,
      adapted: true,
      joined: false,
      joins: 0,
    });
  } else {
    // the record of a node that had this id before, in an earlier snapshot
    records.delete(n.id);
  }
  return options.doc.createTextNode(stringContent);
}

function buildNode(
  n: serializedNodeWithId,
  options: {
    doc: Document;
    hackCss: boolean;
    cache: BuildCache;
  },
): Node | null {
  const { doc, hackCss, cache } = options;
  switch (n.type) {
    case NodeType.Document:
      return doc.implementation.createDocument(null, '', null);
    case NodeType.DocumentType:
      return doc.implementation.createDocumentType(
        n.name || 'html',
        n.publicId,
        n.systemId,
      );
    case NodeType.Element: {
      const tagName = getTagName(n);
      let node: Element;
      if (n.isSVG) {
        node = doc.createElementNS('http://www.w3.org/2000/svg', tagName);
      } else {
        if (
          // If the tag name is a custom element name
          n.isCustom &&
          // If the browser supports custom elements
          doc.defaultView?.customElements &&
          isPlausibleCustomElementName(n.tagName) &&
          // If the custom element hasn't been defined yet
          !doc.defaultView.customElements.get(n.tagName)
        ) {
          try {
            doc.defaultView.customElements.define(
              n.tagName,
              class extends doc.defaultView.HTMLElement {},
            );
          } catch (error) {
            if (!warnedCustomElementNames.has(n.tagName)) {
              warnedCustomElementNames.add(n.tagName);
              console.warn(
                'rrweb: failed to register custom element',
                n.tagName,
                error,
              );
            }
          }
        }
        node = doc.createElement(tagName);
      }
      /**
       * Attribute names start with `rr_` are internal attributes added by rrweb.
       * They often overwrite other attributes on the element.
       * We need to parse them last so they can overwrite conflicting attributes.
       */
      const specialAttributes: { [key: string]: string | number } = {};
      for (const name in n.attributes) {
        if (!Object.prototype.hasOwnProperty.call(n.attributes, name)) {
          continue;
        }
        let value = n.attributes[name];
        if (
          tagName === 'option' &&
          name === 'selected' &&
          (value as legacyAttributes[typeof name]) === false
        ) {
          // legacy fix (TODO: if `value === false` can be generated for other attrs,
          // should we also omit those other attrs from build ?)
          continue;
        }

        // null values mean the attribute was removed
        if (value === null) {
          continue;
        }

        /**
         * Boolean attributes are considered to be true if they're present on the element at all.
         * We should set value to the empty string ("") or the attribute's name, with no leading or trailing whitespace.
         * @see https://developer.mozilla.org/en-US/docs/Web/API/Element/setAttribute#parameters
         */
        if (value === true) value = '';

        if (name.startsWith('rr_')) {
          specialAttributes[name] = value;
          continue;
        }

        const isTextarea = tagName === 'textarea' && name === 'value';
        const isRemoteOrDynamicCss = tagName === 'style' && name === '_cssText';
        if (isRemoteOrDynamicCss && hackCss && typeof value === 'string') {
          value = adaptCssForReplay(value, cache);
        }
        if ((isTextarea || isRemoteOrDynamicCss) && typeof value === 'string') {
          // https://github.com/rrweb-io/rrweb/issues/112
          // https://github.com/rrweb-io/rrweb/pull/1351
          node.appendChild(doc.createTextNode(value));
          n.childNodes = []; // value overrides childNodes
          continue;
        }

        try {
          if (n.isSVG && name === 'xlink:href') {
            node.setAttributeNS(
              'http://www.w3.org/1999/xlink',
              name,
              value.toString(),
            );
          } else if (
            name === 'onload' ||
            name === 'onclick' ||
            name.substring(0, 7) === 'onmouse'
          ) {
            // Rename some of the more common atttributes from https://www.w3schools.com/tags/ref_eventattributes.asp
            // as setting them triggers a console.error (which shows up despite the try/catch)
            // Assumption: these attributes are not used to css
            node.setAttribute('_' + name, value.toString());
          } else if (
            tagName === 'meta' &&
            n.attributes['http-equiv'] === 'Content-Security-Policy' &&
            name === 'content'
          ) {
            // If CSP contains style-src and inline-style is disabled, there will be an error "Refused to apply inline style because it violates the following Content Security Policy directive: style-src '*'".
            // And the function insertStyleRules in rrweb replayer will throw an error "Uncaught TypeError: Cannot read property 'insertRule' of null".
            node.setAttribute('csp-content', value.toString());
            continue;
          } else if (
            tagName === 'link' &&
            ((n.attributes.rel === 'preload' && n.attributes.as === 'script') ||
              n.attributes.rel === 'modulepreload')
          ) {
            // ignore
          } else if (
            tagName === 'link' &&
            n.attributes.rel === 'prefetch' &&
            typeof n.attributes.href === 'string' &&
            extractFileExtension(n.attributes.href) === 'js'
          ) {
            // ignore
          } else if (
            tagName === 'img' &&
            n.attributes.srcset &&
            n.attributes.rr_dataURL
          ) {
            // backup original img srcset
            node.setAttribute(
              'rrweb-original-srcset',
              n.attributes.srcset as string,
            );
          } else {
            node.setAttribute(name, value.toString());
          }
        } catch (error) {
          // skip invalid attribute
        }
      }

      // Old recordings (no rr_position) fall through to the legacy absolute path.
      // relative/sticky also occupy a normal-flow slot — original offsets aren't
      // captured but staying in-flow beats collapsing siblings.
      const inFlow =
        specialAttributes.rr_position === 'static' ||
        specialAttributes.rr_position === 'relative' ||
        specialAttributes.rr_position === 'sticky';
      const wasInFlow =
        inFlow &&
        (specialAttributes.rr_transform === undefined ||
          specialAttributes.rr_transform === 'none');

      // Restore captured display; plain `inline` ignores width/height so promote
      // to `inline-block`. `inline-flex`/`inline-grid`/`inline-block` apply as-is.
      if (wasInFlow && typeof specialAttributes.rr_display === 'string') {
        const display = specialAttributes.rr_display;
        (node as HTMLElement).style.setProperty(
          'display',
          display === 'inline' ? 'inline-block' : display,
        );
      }

      for (const name in specialAttributes) {
        const value = specialAttributes[name];
        // handle internal attributes
        if (tagName === 'canvas' && name === 'rr_dataURL') {
          const image = doc.createElement('img');
          image.onload = () => {
            const ctx = (node as HTMLCanvasElement).getContext('2d');
            if (ctx) {
              ctx.drawImage(image, 0, 0, image.width, image.height);
            }
          };
          image.src = value.toString();
          type RRCanvasElement = {
            RRNodeType: NodeType;
            rr_dataURL: string;
          };
          // If the canvas element is created in RRDom runtime (seeking to a time point), the canvas context isn't supported. So the data has to be stored and not handled until diff process. https://github.com/rrweb-io/rrweb/pull/944
          if ((node as unknown as RRCanvasElement).RRNodeType)
            (node as unknown as RRCanvasElement).rr_dataURL = value.toString();
        } else if (tagName === 'img' && name === 'rr_dataURL') {
          const image = node as HTMLImageElement;
          if (!image.currentSrc.startsWith('data:')) {
            // Backup original img src. It may not have been set yet.
            image.setAttribute(
              'rrweb-original-src',
              n.attributes.src as string,
            );
            image.src = value.toString();
          }
        }

        if (name === 'rr_width') {
          (node as HTMLElement).style.setProperty('width', value.toString());
        } else if (name === 'rr_height') {
          (node as HTMLElement).style.setProperty('height', value.toString());
        } else if (name === 'rr_left') {
          if (!wasInFlow) {
            (node as HTMLElement).style.setProperty('left', value.toString());
            (node as HTMLElement).style.setProperty('position', 'absolute');
          }
        } else if (name === 'rr_top') {
          if (!wasInFlow) {
            (node as HTMLElement).style.setProperty('top', value.toString());
            (node as HTMLElement).style.setProperty('position', 'absolute');
          }
        } else if (
          name === 'rr_mediaCurrentTime' &&
          typeof value === 'number'
        ) {
          (node as HTMLMediaElement).currentTime = value;
        } else if (name === 'rr_mediaState') {
          switch (value) {
            case 'played':
              (node as HTMLMediaElement)
                .play()
                .catch((e) => console.warn('media playback error', e));
              break;
            case 'paused':
              (node as HTMLMediaElement).pause();
              break;
            default:
          }
        } else if (
          name === 'rr_mediaPlaybackRate' &&
          typeof value === 'number'
        ) {
          (node as HTMLMediaElement).playbackRate = value;
        } else if (name === 'rr_mediaMuted' && typeof value === 'boolean') {
          (node as HTMLMediaElement).muted = value;
        } else if (name === 'rr_mediaLoop' && typeof value === 'boolean') {
          (node as HTMLMediaElement).loop = value;
        } else if (name === 'rr_mediaVolume' && typeof value === 'number') {
          (node as HTMLMediaElement).volume = value;
        } else if (name === 'rr_open_mode') {
          (node as HTMLDialogElement).setAttribute(
            'rr_open_mode',
            value as string,
          ); // keep this attribute for rrweb to trigger showModal
        }
      }

      if (n.isShadowHost) {
        /**
         * Since node is newly rebuilt, it should be a normal element
         * without shadowRoot.
         * But if there are some weird situations that has defined
         * custom element in the scope before we rebuild node, it may
         * register the shadowRoot earlier.
         * The logic in the 'else' block is just a try-my-best solution
         * for the corner case, please let we know if it is wrong and
         * we can remove it.
         */
        if (!node.shadowRoot) {
          if (
            !attachShadowRootSafely(node) &&
            !warnedShadowHostTags.has(tagName)
          ) {
            warnedShadowHostTags.add(tagName);
            console.warn('rrweb: browser refused a shadow root on', tagName);
          }
        } else {
          while (node.shadowRoot.firstChild) {
            node.shadowRoot.removeChild(node.shadowRoot.firstChild);
          }
        }
      }

      // The replay iframe is a live document, so the viewer's own browser
      // offers autofill on these fields. Accepting a suggestion would write the
      // viewer's saved data into the replay, where it reads as the recorded
      // user's input.
      if (tagName === 'input' || tagName === 'textarea') {
        node.setAttribute('autocomplete', 'off');
      }

      return node;
    }
    case NodeType.Text:
      return safeDocNode(n, {
        cache,
        doc,
        hackCss,
      });

    case NodeType.CDATA:
      if (n.textContent.trim() === '') {
        return null;
      }

      return doc.createTextNode(
        n.textContent === SCRIPT_PLACEHOLDER ? '' : n.textContent,
      );
    case NodeType.Comment:
      return doc.createComment(n.textContent);
    default:
      return null;
  }
}

export function buildNodeWithSN(
  n: serializedNodeWithId,
  options: {
    doc: Document;
    mirror: Mirror;
    skipChild?: boolean;
    hackCss: boolean;
    /**
     * This callback will be called for each of this nodes' `.childNodes` after they are appended to _this_ node.
     * Caveat: This callback _doesn't_ get called when this node is appended to the DOM.
     */
    afterAppend?: (n: Node, id: number) => unknown;
    cache: BuildCache;
  },
): Node | null {
  const {
    doc,
    mirror,
    skipChild = false,
    hackCss = true,
    afterAppend,
    // callers written in JavaScript can leave the cache out
    cache = createCache(),
  } = options;
  /**
   * Add a check to see if the node is already in the mirror. If it is, we can skip the whole process.
   * This situation (duplicated nodes) can happen when recorder has some unfixed bugs and the same node is recorded twice. Or something goes wrong when saving or transferring event data.
   * Duplicated node creation may cause unexpected errors in replayer. This check tries best effort to prevent the errors.
   */
  let staleNode: Node | null = null;
  if (mirror.has(n.id)) {
    const nodeInMirror = mirror.getNode(n.id)!;
    const meta = mirror.getMeta(nodeInMirror)!;
    // For safety concern, check if the node in mirror is the same as the node we are trying to build
    if (isNodeMetaEqual(meta, n)) return mirror.getNode(n.id);
    staleNode = nodeInMirror;
  }
  let node = buildNode(n, { doc, hackCss, cache });
  if (!node) {
    return null;
  }
  // The meta differs, so re-point the id at the replacement without leaving
  // the stale node in the document where no later mirror-based remove can reach it.
  staleNode?.parentNode?.removeChild(staleNode);
  // If the snapshot is created by checkout, the rootId doesn't change but the iframe's document can be changed automatically when a new iframe element is created.
  if (n.rootId && (mirror.getNode(n.rootId) as Document) !== doc) {
    mirror.replace(n.rootId, doc);
  }
  // use target document as root document
  if (n.type === NodeType.Document) {
    // close before open to make sure document was closed
    doc.close();
    doc.open();
    if (
      n.compatMode === 'BackCompat' &&
      n.childNodes &&
      n.childNodes[0].type !== NodeType.DocumentType // there isn't one already defined
    ) {
      // Trigger compatMode in the iframe
      // this is needed as document.createElement('iframe') otherwise inherits a CSS1Compat mode from the parent replayer environment
      if (
        n.childNodes[0].type === NodeType.Element &&
        'xmlns' in n.childNodes[0].attributes &&
        n.childNodes[0].attributes.xmlns === 'http://www.w3.org/1999/xhtml'
      ) {
        // might as well use an xhtml doctype if we've got an xhtml namespace
        doc.write(
          '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "">',
        );
      } else {
        doc.write(
          '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.0 Transitional//EN" "">',
        );
      }
    }
    node = doc;
  }

  mirror.add(node, n);

  if (
    (n.type === NodeType.Document || n.type === NodeType.Element) &&
    !skipChild
  ) {
    // The text nodes of a `<style>` that has several are built as recorded
    // and adapted once, together, below.
    const joinsStyleText =
      hackCss &&
      n.type === NodeType.Element &&
      n.tagName === 'style' &&
      n.childNodes.length > 1;
    for (const childN of n.childNodes) {
      if (
        childN.isShadow &&
        n.isShadowHost &&
        isElement(node) &&
        !node.shadowRoot
      ) {
        // The browser refused a shadow root on this host, so there is nowhere for this
        // subtree to go. Appending it to the light DOM instead would put shadow-scoped
        // <style> nodes in the document, where their rules apply to the whole page.
        continue;
      }
      const childNode = buildNodeWithSN(childN, {
        doc,
        mirror,
        skipChild: false,
        hackCss: hackCss && !joinsStyleText,
        afterAppend,
        cache,
      });
      if (!childNode) {
        console.warn('Failed to rebuild', childN);
        continue;
      }
      if (
        joinsStyleText &&
        childN.type === NodeType.Text &&
        childN.isStyle &&
        childN.textContent !== SCRIPT_PLACEHOLDER
      ) {
        styleTextRecords(cache).set(childN.id, {
          raw: childN.textContent,
          adapted: true,
          joined: false,
          joins: 0,
        });
      }

      if (childN.isShadow && isElement(node) && node.shadowRoot) {
        node.shadowRoot.appendChild(childNode);
      } else if (
        n.type === NodeType.Document &&
        childN.type == NodeType.Element
      ) {
        // Defensive: a root left over after `doc.open()` throws HierarchyRequestError on append, cause unknown.
        const existingRoot = (node as Document).documentElement;
        if (existingRoot) {
          node.removeChild(existingRoot);
        }
        const htmlElement = childNode as HTMLElement;
        let body: HTMLBodyElement | null = null;
        htmlElement.childNodes.forEach((child) => {
          if (child.nodeName === 'BODY') body = child as HTMLBodyElement;
        });
        if (body) {
          // this branch solves a problem in Firefox where css transitions are incorrectly
          // being applied upon rebuild.  Presumably FF doesn't finished parsing the styles
          // in time, and applies e.g. a default margin:0 to elements which have a non-zero
          // margin set in CSS, along with a transition on them
          htmlElement.removeChild(body);
          // append <head> and <style>s
          node.appendChild(childNode);
          // now append <body>
          htmlElement.appendChild(body);
        } else {
          node.appendChild(childNode);
        }
      } else if (
        n.type === NodeType.Document &&
        childN.type === NodeType.DocumentType
      ) {
        // as noted in https://github.com/rrweb-io/rrweb/pull/1711/
        // this should maybe be fixed in the recorder, but for now we
        // can fix it on playback since it will throw otherwise
        // DocumentType nodes must be inserted before the root element
        // If there's already a root element, insert before it.
        // A document is only allowed one DocumentType child, so if one
        // already exists (e.g. the initial doctype on an iframe document
        // in Firefox, or one injected by the BackCompat `doc.write` path
        // above) we must remove it first to avoid a HierarchyRequestError.
        const existingDoctype = (node as Document).doctype;
        if (existingDoctype) {
          node.removeChild(existingDoctype);
        }
        if (node.firstChild && node.firstChild.nodeType === 1) {
          // 1 = Element node type
          node.insertBefore(childNode, node.firstChild);
        } else {
          node.appendChild(childNode);
        }
      } else {
        node.appendChild(childNode);
      }
      if (afterAppend) {
        afterAppend(childNode, childN.id);
      }
    }
    if (joinsStyleText) {
      adaptStyleTextNodes<ChildNode>(node, mirror, cache, true);
    }
  }

  if (!skipChild) restoreSelectState(node, mirror);
  return node;
}

function visit(mirror: Mirror, onVisit: (node: Node) => void) {
  function walk(node: Node) {
    onVisit(node);
  }

  for (const id of mirror.getIds()) {
    if (mirror.has(id)) {
      walk(mirror.getNode(id)!);
    }
  }
}

function handleScroll(node: Node, mirror: Mirror) {
  const n = mirror.getMeta(node);
  if (n?.type !== NodeType.Element) {
    return;
  }
  const el = node as HTMLElement;
  for (const name in n.attributes) {
    if (
      !(
        Object.prototype.hasOwnProperty.call(n.attributes, name) &&
        name.startsWith('rr_')
      )
    ) {
      continue;
    }
    const value = n.attributes[name];
    if (name === 'rr_scrollLeft') {
      el.scrollLeft = value as number;
    }
    if (name === 'rr_scrollTop') {
      el.scrollTop = value as number;
    }
  }
}

function rebuild(
  n: serializedNodeWithId,
  options: {
    doc: Document;
    onVisit?: (node: Node) => unknown;
    hackCss?: boolean;
    afterAppend?: (n: Node, id: number) => unknown;
    cache: BuildCache;
    mirror: Mirror;
  },
): Node | null {
  const {
    doc,
    onVisit,
    hackCss = true,
    afterAppend,
    cache,
    mirror = new Mirror(),
  } = options;
  const node = buildNodeWithSN(n, {
    doc,
    mirror,
    skipChild: false,
    hackCss,
    afterAppend,
    cache,
  });
  visit(mirror, (visitedNode) => {
    if (onVisit) {
      onVisit(visitedNode);
    }
    handleScroll(visitedNode, mirror);
  });
  return node;
}

export default rebuild;
