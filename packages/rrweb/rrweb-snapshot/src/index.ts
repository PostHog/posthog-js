import snapshot, {
  serializeNodeWithId,
  transformAttribute,
  ignoreAttribute,
  visitSnapshot,
  cleanupSnapshot,
  needMaskingText,
  classMatchesRegex,
  createIgnoreInputFn,
  slimDOMDefaults,
  IGNORED_NODE,
  DEFAULT_MAX_DEPTH,
  wasMaxDepthReached,
  resetMaxDepthState,
  resetStylesheetLoadTracking,
  onceLinkStylesheetUpToDate,
  isStylesheetLink,
  genId,
  _isBlockedElement,
} from './snapshot';
import rebuild, {
  buildNodeWithSN,
  adaptCssForReplay,
  adaptStyleTextNodes,
  recordStyleTextMutation,
  createCache,
} from './rebuild';
export * from './types';
export * from './utils';
export * from './snapshot-cost';
export {
  getInputMaskOptions,
  isMaskedSelectedContent,
  type SelectMaskingCache,
} from './select-masking';

export {
  snapshot,
  serializeNodeWithId,
  rebuild,
  buildNodeWithSN,
  adaptCssForReplay,
  adaptStyleTextNodes,
  recordStyleTextMutation,
  createCache,
  transformAttribute,
  ignoreAttribute,
  visitSnapshot,
  cleanupSnapshot,
  needMaskingText,
  classMatchesRegex,
  createIgnoreInputFn,
  slimDOMDefaults,
  IGNORED_NODE,
  DEFAULT_MAX_DEPTH,
  wasMaxDepthReached,
  resetMaxDepthState,
  resetStylesheetLoadTracking,
  onceLinkStylesheetUpToDate,
  isStylesheetLink,
  genId,
  _isBlockedElement,
};
