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
export * from './types';
export * from './utils';
export * from './snapshot-cost';
export {
  getInputMaskOptions,
  getHtmlTagName,
  getOptionOwner,
  isIgnoredSelectedContent,
  isMaskedSelectedContent,
  type SelectMaskingCache,
} from './select-masking';

export {
  snapshot,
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
};
