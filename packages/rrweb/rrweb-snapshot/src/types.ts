export enum NodeType {
  Document,
  DocumentType,
  Element,
  Text,
  CDATA,
  Comment,
}

export type documentNode = {
  type: NodeType.Document;
  childNodes: serializedNodeWithId[];
  compatMode?: string;
};

export type documentTypeNode = {
  type: NodeType.DocumentType;
  name: string;
  publicId: string;
  systemId: string;
};

export type attributes = {
  [key: string]: string | number | true | null;
};
export type legacyAttributes = {
  /**
   * @deprecated old bug in rrweb was causing these to always be set
   * @see https://github.com/rrweb-io/rrweb/pull/651
   */
  selected: false;
};

export type elementNode = {
  type: NodeType.Element;
  tagName: string;
  attributes: attributes;
  childNodes: serializedNodeWithId[];
  isSVG?: true;
  needBlock?: boolean;
  // This is a custom element or not.
  isCustom?: true;
};

export type textNode = {
  type: NodeType.Text;
  textContent: string;
  isStyle?: true;
};

export type cdataNode = {
  type: NodeType.CDATA;
  textContent: string;
};

export type commentNode = {
  type: NodeType.Comment;
  textContent: string;
};

export type serializedNode = (
  | documentNode
  | documentTypeNode
  | elementNode
  | textNode
  | cdataNode
  | commentNode
) & {
  rootId?: number;
  isShadowHost?: boolean;
  isShadow?: boolean;
};

import type { serializedNodeWithId } from '@posthog/rrweb-types';

export type serializedElementNodeWithId = Extract<
  serializedNodeWithId,
  Record<'type', NodeType.Element>
>;

export type tagMap = {
  [key: string]: string;
};

export type DialogAttributes = {
  open: string;
  /**
   * Represents the dialog's open mode.
   * `modal` means the dialog is opened with `showModal()`.
   * `non-modal` means the dialog is opened with `show()` or
   * by adding an `open` attribute.
   */
  rr_open_mode: 'modal' | 'non-modal';
  /**
   * Currently unimplemented, but in future can be used to:
   * Represents the order of which of the dialog was opened.
   * This is useful for replaying the dialog `.showModal()` in the correct order.
   */
  // rr_open_mode_index?: number;
};

export interface ICanvas extends HTMLCanvasElement {
  __context: string;
}

export type idNodeMap = Map<number, Node>;

export type nodeMetaMap = WeakMap<Node, serializedNodeWithId>;

export type MaskInputOptions = Partial<{
  color: boolean;
  date: boolean;
  'datetime-local': boolean;
  email: boolean;
  month: boolean;
  number: boolean;
  range: boolean;
  search: boolean;
  tel: boolean;
  text: boolean;
  time: boolean;
  url: boolean;
  week: boolean;
  // unify textarea and select element with text input
  textarea: boolean;
  select: boolean;
  password: boolean;
  hidden: boolean;
}>;

export type SlimDOMOptions = Partial<{
  script: boolean;
  comment: boolean;
  headFavicon: boolean;
  headWhitespace: boolean;
  headMetaDescKeywords: boolean;
  headMetaSocial: boolean;
  headMetaRobots: boolean;
  headMetaHttpEquiv: boolean;
  headMetaAuthorship: boolean;
  headMetaVerification: boolean;
  /**
   * blocks title tag 'animations' which can generate a lot of mutations that aren't usually displayed in replayers
   **/
  headTitleMutations: boolean;
}>;

export type MaskTextFn = (text: string, element: HTMLElement | null) => string;
export type MaskInputFn = (text: string, element: HTMLElement) => string;
export type IgnoreInputFn = (element: Element) => boolean;
/**
 * Controls selection metadata, not the text returned by maskInputFn.
 * Returning original text from maskInputFn still records it for masked selects.
 */
export type SelectMaskingFn = (
  element: HTMLSelectElement,
) => 'masked' | 'unmasked';
export type MaskAttributeFn = (
  name: string,
  value: string,
  element: Element,
) => string;

export type KeepIframeSrcFn = (src: string) => boolean;

export type BuildCache = {
  stylesWithHoverClass: Map<string, string>;
  /**
   * What is known of the text nodes of `<style>` elements, by node id. The id
   * is what a node keeps when the replayer copies it between the DOM and rrdom.
   */
  styleTexts?: Map<number, StyleTextRecord>;
};

/**
 * How far into a stylesheet a text has been read. Scanning goes on from one
 * text into the next, so the last characters of a text can be the start of a
 * comment mark or an escape that the next text finishes.
 */
export type CssScanState = {
  /** open `{` blocks */
  depth: number;
  /** outside every block: a rule has started that no `{…}` or `;` has ended */
  inPrelude: boolean;
  /** the comment or string that is open, by its opening mark */
  inside: '' | '/*' | '"' | "'";
  /** a last character that may be half of `/*`, of the comment's end, or an escape */
  pending: '' | '/' | '*' | '\\';
};

export type StyleTextRecord = {
  /** the text the recording gives the node */
  raw: string;
  /** false once a text mutation wrote the text: those are replayed as recorded */
  adapted: boolean;
  /** the node holds text it was given as one of a run of nodes, not its own */
  joined: boolean;
  /** the records of the run of nodes that was last written joined, in order */
  run?: StyleTextRecord[];
  /** how many times the text was parsed joined to that of other nodes */
  joins: number;
  /** where a scan of `raw` ended, for the state it started from */
  scan?: { from: CssScanState; to: CssScanState };
};
