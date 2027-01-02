import {
  snapshot,
  type MaskInputOptions,
  type Mirror,
  slimDOMDefaults,
  createMirror,
  takeDeferredStylesheetLinks,
  recordDeferredStylesheetsAbandoned,
  beginSnapshotCostTracking,
  endSnapshotCostTracking,
  noteVisibilityChange,
  resetStylesheetLoadTracking,
  createIgnoreInputFn,
} from '@posthog/rrweb-snapshot';
import {
  initObservers,
  mutationBuffers,
  findAndRemoveIframeBuffer,
  resetSelectInputDeduplication,
} from './observer';
import {
  type IdleDeadline,
  type IdleTask,
  whenIdle,
  DEFERRED_STYLESHEET_RULES_PER_SLICE,
  DEFERRED_STYLESHEET_SLICES_PER_FALLBACK_TICK,
} from './idle';
import {
  on,
  callAllSafely,
  callSafely,
  getWindowWidth,
  getWindowHeight,
  getWindowScroll,
  polyfill,
  hasShadowRoot,
  isSerializedIframe,
  isSerializedStylesheet,
  nowTimestamp,
} from '../utils';
import type { observerParam, recordOptions } from '../types';
import {
  EventType,
  type eventWithoutTime,
  type eventWithTime,
  FullscreenCustomEventTag,
  type fullscreenEventPayload,
  IncrementalSource,
  type listenerHandler,
  type IWindow,
  type mutationCallbackParam,
  type scrollCallback,
  type canvasMutationParam,
  type adoptedStyleSheetParam,
} from '@posthog/rrweb-types';
import type { CrossOriginIframeMessageEventContent } from '../types';
import {
  FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE,
  IframeManager,
} from './iframe-manager';
import {
  StyleRuleSourceSession,
  registerStyleRuleSourceSession,
  withStyleRuleSourceHandoff as handoffStyleRuleSources,
} from './stylesheet-source-observer';
import { ShadowDomManager } from './shadow-dom-manager';
import { CanvasManager } from './observers/canvas/canvas-manager';
import { StylesheetManager } from './stylesheet-manager';
import type { DeferredLinkInliningTask } from './stylesheet-manager';
import ProcessedNodeManager from './processed-node-manager';
import {
  callbackWrapper,
  registerErrorHandler,
  unregisterErrorHandler,
} from './error-handler';
import dom from '@posthog/rrweb-utils';

let wrappedEmit!: (
  e: eventWithoutTime,
  isCheckout?: boolean,
  nonInteractive?: boolean,
  relayed?: boolean,
) => void;

let takeFullSnapshot!: (isCheckout?: boolean) => void;
let canvasManager!: CanvasManager;
let recording = false;

// Multiple tools (i.e. MooTools, Prototype.js) override Array.from and drop support for the 2nd parameter
// Try to pull a clean implementation from a newly created iframe
try {
  if (Array.from([1], (x) => x * 2)[0] !== 2) {
    const cleanFrame = document.createElement('iframe');
    document.body.appendChild(cleanFrame);
    Array.from = cleanFrame.contentWindow?.Array.from || Array.from;
    document.body.removeChild(cleanFrame);
  }
} catch (err) {
  console.debug('Unable to override Array.from', err);
}

const mirror = createMirror();

// incremental sources which fire without user interaction (e.g. a looping
// background video, a JS animation) and so must not unfreeze a frozen page
// (upstream rrweb #1697). Hoisted so the check does not allocate per event.
const nonUserInitiatedSources = new Set<IncrementalSource>([
  IncrementalSource.Mutation,
  IncrementalSource.MediaInteraction, // often automatic e.g. background video loop
  IncrementalSource.StyleSheetRule,
  IncrementalSource.CanvasMutation,
  IncrementalSource.Font,
  IncrementalSource.Log,
  IncrementalSource.StyleDeclaration,
  IncrementalSource.AdoptedStyleSheet,
]);

// Safety cap for the synchronous teardown flush (stop() / pagehide): at most
// this many slices, i.e. 10,000 rules - the same synchronous CSS work the
// default snapshot budget allows, tens of ms at worst. A sheet estimated not
// to fit in what's left of the cap is abandoned up front (spending the budget
// on it would emit nothing while starving the sheets queued behind it), and
// everything abandoned or still queued at the cap is counted.
const DEFERRED_STYLESHEET_SYNC_FLUSH_MAX_SLICES = 50;

// A parent can ask for a fresh snapshot on every checkout; a child answers at most once per interval so a flood of requests cannot freeze the host page.
const FULL_SNAPSHOT_REQUEST_MIN_INTERVAL_MS = 1000;

/** Controls one full snapshot's queue of budget-deferred stylesheets. */
type DeferredStylesheetInlining = {
  /** Drop everything still queued; nothing further is emitted. */
  cancel: () => void;
  /**
   * Synchronously finish what remains - the partially-stringified sheet
   * included - up to {@link DEFERRED_STYLESHEET_SYNC_FLUSH_MAX_SLICES}, so the
   * `_cssText` mutations reach the recorder before teardown. Sheets estimated
   * not to fit in the remaining budget are abandoned (and counted) up front,
   * so one oversized sheet cannot starve the cheap sheets queued behind it.
   * Returns the slices used.
   */
  flush: () => number;
};

/**
 * Inline the `<link rel=stylesheet>` elements the snapshot skipped once it ran out
 * of stylesheet budget, emitting each as an attribute mutation. The unit of work is
 * a bounded range of CSSRules, not a whole sheet: a resumable cursor stringifies
 * {@link DEFERRED_STYLESHEET_RULES_PER_SLICE} rules per slice and accumulates, so
 * even a monolithic sheet never holds the main thread for one long task. At least
 * one slice per idle callback so a busy main thread still makes progress, more
 * slices (and more sheets) while the deadline says we're genuinely idle. A sheet's
 * mutation is emitted atomically when its last slice completes - cancelling
 * mid-sheet emits nothing for that sheet.
 *
 * Exported for unit tests only.
 */
export function inlineDeferredStylesheets(
  links: Array<HTMLLinkElement | null>,
  stylesheetManager: StylesheetManager,
  onDone: () => void,
): DeferredStylesheetInlining {
  let cancelled = false;
  let pending: IdleTask | null = null;
  let index = 0;
  // resumable stringification of the sheet currently being inlined; the
  // accumulated slices live inside the task, so dropping it drops them
  let task: DeferredLinkInliningTask | null = null;

  const hasWork = () => task !== null || index < links.length;

  const startNextTask = () => {
    const link = links[index];
    // release the element so completed entries aren't pinned by this closure
    links[index] = null;
    index += 1;
    if (link) {
      callSafely(() => {
        task = stylesheetManager.beginDeferredLinkInlining(
          link,
          mirror.getId(link),
        );
      });
    }
  };

  const advanceActiveTask = () => {
    if (!task) {
      return;
    }
    const activeTask = task;
    let finished = true;
    callSafely(() => {
      finished = activeTask.advance(DEFERRED_STYLESHEET_RULES_PER_SLICE);
    });
    if (finished) {
      task = null;
    }
  };

  const runOneSlice = () => {
    if (!task) {
      startNextTask();
    }
    advanceActiveTask();
  };

  const step = (deadline?: IdleDeadline) => {
    pending = null;
    if (cancelled) {
      return;
    }
    let slices = 0;
    do {
      try {
        runOneSlice();
      } catch (e) {
        // a throwing consumer emit or mask callback must not surface as an
        // uncaught error on the customer's page; the sheet is dropped and
        // counted, and the sheets behind it still get their turn
        task?.discard();
        task = null;
        recordDeferredStylesheetsAbandoned(1);
      }
      slices += 1;
    } while (
      // a sheet's own emit can synchronously cancel()/flush() this queue (a
      // full snapshot or recorder stop from inside emit); a superseded tick
      // must stop immediately and leave completion signalling to them
      !cancelled &&
      hasWork() &&
      (deadline
        ? !deadline.didTimeout && deadline.timeRemaining() > 5
        : slices < DEFERRED_STYLESHEET_SLICES_PER_FALLBACK_TICK)
    );
    if (cancelled) {
      return;
    }
    if (hasWork()) {
      pending = whenIdle(step);
    } else {
      onDone();
    }
  };

  pending = whenIdle(step);

  return {
    cancel: () => {
      cancelled = true;
      // drop the half-stringified sheet, if any; its mutation is never emitted
      task?.discard();
      task = null;
      pending?.cancel();
      pending = null;
    },
    flush: () => {
      if (cancelled) {
        return 0;
      }
      cancelled = true;
      pending?.cancel();
      pending = null;
      let slices = 0;
      let skipped = 0;
      while (hasWork() && slices < DEFERRED_STYLESHEET_SYNC_FLUSH_MAX_SLICES) {
        if (!task) {
          startNextTask();
        }
        const activeTask = task;
        if (!activeTask) {
          // this link had nothing to inline; on to the next
          continue;
        }
        // Fairness: the budget is shared and a sheet only emits when its LAST
        // slice completes, so a sheet that cannot finish in the remaining
        // budget would burn it emitting nothing while starving every sheet
        // queued behind it - abandon that one sheet up front instead.
        // remainingRules() undercounts rules hidden in still-unopened frames,
        // so a sheet can still overrun; re-checking every slice corrects the
        // estimate as frames open.
        const slicesNeeded =
          Math.floor(
            activeTask.remainingRules() / DEFERRED_STYLESHEET_RULES_PER_SLICE,
          ) + 1;
        if (slicesNeeded > DEFERRED_STYLESHEET_SYNC_FLUSH_MAX_SLICES - slices) {
          activeTask.discard();
          task = null;
          skipped += 1;
          continue;
        }
        try {
          advanceActiveTask();
        } catch (e) {
          // a throwing consumer emit or mask callback must not abort the
          // drain; the sheet is dropped and counted, and the sheets queued
          // behind it still get their turn
          task?.discard();
          task = null;
          skipped += 1;
        }
        slices += 1;
      }
      if (hasWork() || skipped > 0) {
        // whatever was skipped or is still queued keeps only its href in the replay
        let abandoned = skipped + (task !== null ? 1 : 0);
        for (let i = index; i < links.length; i++) {
          if (links[i] !== null) {
            abandoned += 1;
          }
        }
        recordDeferredStylesheetsAbandoned(abandoned);
        task?.discard();
        task = null;
      }
      onDone();
      return slices;
    },
  };
}

const ASCII_WHITESPACE = /[\t\n\f\r ]/;
const ASCII_EDGE_WHITESPACE = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;

// HTML class tokens split only on ASCII whitespace, so non-ASCII spaces like U+00A0 stay part of the class name.
function trimClassOption<T extends string | RegExp>(option: T): T {
  return (
    typeof option === 'string'
      ? option.replace(ASCII_EDGE_WHITESPACE, '')
      : option
  ) as T;
}

// A class name has no ASCII spaces, so a class option with one, such as `private, .other`, can only be a selector.
// As part of the selector option it gets the same checks, and it applies to full snapshots too.
function withClassSelector(
  selector: string | null,
  className: string | RegExp,
): string | null {
  if (typeof className !== 'string' || !ASCII_WHITESPACE.test(className))
    return selector;
  const classSelector = className[0] === '.' ? className : `.${className}`;
  return selector ? `${selector}, ${classSelector}` : classSelector;
}

function record<T = eventWithTime>(
  options: recordOptions<T> = {},
): listenerHandler | undefined {
  // per-recorder, unlike its module-level siblings, so a stale recorder's stop
  // handler can't touch a newer recorder's pending deferred inlining
  let deferredStylesheetInlining: DeferredStylesheetInlining | undefined;
  // also per-recorder: a deferred start emits before it inits, and that emit can
  // synchronously stop this recorder and start a replacement. Removing the listener
  // mid-dispatch doesn't abort the callback that is already running, so the stale
  // init() would take a full snapshot through the replacement's module-level
  // takeFullSnapshot (resetting the shared mirror mid-stream) and push a second
  // observer set onto handlers this stop already drained - one no stop handler can
  // remove. Every callback boundary in init() therefore re-checks this flag.
  let stopped = false;
  // init() is meant to run once, but the deferred-start listeners stay registered
  // until the stop drains them, and page code can dispatch its own DOMContentLoaded
  // after the browser's (a common way to bootstrap late-injected scripts). A second
  // run would take another full snapshot and stack a second observer set on the
  // first: the stylesheet observer restores the exact function it captured, so the
  // forward-order drain reinstalls the older patch and leaves CSSStyleSheet.prototype
  // wrapped for the life of the page.
  let initialized = false;
  const {
    emit,
    checkoutEveryNms,
    checkoutEveryNth,
    blockClass: blockClassOption = 'rr-block',
    blockSelector: blockSelectorOption = null,
    ignoreClass = 'rr-ignore',
    ignoreSelector = null,
    maskTextClass: maskTextClassOption = 'rr-mask',
    maskTextSelector: maskTextSelectorOption = null,
    inlineStylesheet = true,
    inlineStylesheetBudgetRules,
    maskAllInputs,
    maskInputOptions: _maskInputOptions,
    slimDOMOptions: _slimDOMOptions,
    maxDepth,
    maskInputFn,
    selectMaskingFn,
    maskTextFn,
    maskAllElementAttributes = false,
    maskAttributeFn,
    hooks,
    packFn,
    sampling = {},
    dataURLOptions: _dataURLOptions = {},
    canvasResolutionScale,
    canvasMasking,
    mousemoveWait,
    recordDOM = true,
    recordCanvas = false,
    recordCrossOriginIframes: recordCrossOriginIframesOption = false,
    recordAfter = options.recordAfter === 'DOMContentLoaded'
      ? options.recordAfter
      : 'load',
    userTriggeredOnInput = false,
    collectFonts = false,
    inlineImages = false,
    plugins,
    keepIframeSrcFn = () => false,
    ignoreCSSAttributes = new Set([]),
    attributeFilter,
    errorHandler,
  } = options;

  registerErrorHandler(errorHandler);

  const dataURLOptions = {
    type: 'image/webp',
    quality: 0.4,
    maxBase64ImageLength: 1048576,
    ..._dataURLOptions,
  };

  const blockClass = trimClassOption(blockClassOption);
  const maskTextClass = trimClassOption(maskTextClassOption);
  const blockSelector = withClassSelector(blockSelectorOption, blockClass);
  const maskTextSelector = withClassSelector(
    maskTextSelectorOption,
    maskTextClass,
  );
  const blockSelectorSource =
    blockSelector !== blockSelectorOption
      ? blockSelectorOption
        ? 'blockSelector / blockClass'
        : 'blockClass'
      : 'blockSelector';
  const maskTextSelectorSource =
    maskTextSelector !== maskTextSelectorOption
      ? maskTextSelectorOption
        ? 'maskTextSelector / maskTextClass'
        : 'maskTextClass'
      : 'maskTextSelector';

  // A cross-origin child cannot see whether the parent blocks it, so the
  // parent has to judge each relayed event. A block selector's past matches
  // cannot be tracked reliably (`:focus-within`, a match that starts and ends
  // within one mutation batch), so the parent fails closed and relays nothing.
  // This applies to every frame that receives relays, including a middle
  // frame; a frame's own events are still forwarded to its parent.
  const inEmittingFrame = recordCrossOriginIframesOption
    ? window.parent === window
    : true;
  const recordCrossOriginIframes =
    recordCrossOriginIframesOption && !blockSelector;

  let passEmitsToParent = false;
  if (!inEmittingFrame) {
    try {
      // throws if parent is cross-origin
      if (window.parent.document) {
        passEmitsToParent = false; // if parent is same origin we collect iframe events from the parent
      }
    } catch (e) {
      passEmitsToParent = true;
    }
  }

  // runtime checks for user options
  if (inEmittingFrame && !emit) {
    throw new Error('emit function is required');
  }
  // The browser rejects a whole selector list if any part is invalid or
  // unsupported, which would silently record everything it should block or mask.
  const privacySelectors: [string, string | null][] = [
    [blockSelectorSource, blockSelector],
    [maskTextSelectorSource, maskTextSelector],
    ['ignoreSelector', ignoreSelector],
  ];
  const ignoreInputFn = createIgnoreInputFn(ignoreClass, ignoreSelector);
  for (const [name, selector] of privacySelectors) {
    if (!selector) continue;
    try {
      document.createDocumentFragment().querySelector(selector);
    } catch (error) {
      console.error(
        `rrweb: not recording because ${name} "${selector}" is not a valid selector in this browser`,
        error,
      );
      unregisterErrorHandler();
      return undefined;
    }
  }
  if (recordCrossOriginIframes !== recordCrossOriginIframesOption) {
    console.warn(
      `rrweb: cross-origin iframes are not recorded because a ${blockSelectorSource} is set`,
    );
  }
  if (!inEmittingFrame && !passEmitsToParent) {
    return () => {
      /* no-op since in this case we don't need to record anything from this frame in particular */
    };
  }
  // move departed options to new options
  if (mousemoveWait !== undefined && sampling.mousemove === undefined) {
    sampling.mousemove = mousemoveWait;
  }

  // reset mirror in case `record` this was called earlier
  mirror.reset();
  resetStylesheetLoadTracking();

  const maskInputOptions: MaskInputOptions =
    maskAllInputs === true
      ? {
          color: true,
          date: true,
          'datetime-local': true,
          email: true,
          month: true,
          number: true,
          range: true,
          search: true,
          tel: true,
          text: true,
          time: true,
          url: true,
          week: true,
          textarea: true,
          select: true,
          password: true,
          hidden: true,
        }
      : _maskInputOptions !== undefined
      ? _maskInputOptions
      : { password: true };

  const slimDOMOptions = slimDOMDefaults(
    _slimDOMOptions !== undefined ? _slimDOMOptions : false,
  );

  polyfill();

  let lastFullSnapshotEvent: eventWithTime;
  let incrementalSnapshotCount = 0;
  // Set per id — one iframe id can collect several cleanups across loads.
  const iframeObserverCleanups = new Map<number, Set<listenerHandler>>();

  // Forward-declared; assigned inside the try{} block where `handlers` is
  // in scope. Optional-typed so a premature call is a no-op rather than a
  // silently-swallowed cleanup — the try-block runs synchronously after the
  // managers are constructed, but the types make that invariant explicit.
  let runAndDetachIframeCleanup: ((iframeId: number) => void) | undefined;
  let cleanupDetachedIframeObservers: (() => void) | undefined;

  const eventProcessor = (e: eventWithTime): T => {
    for (const plugin of plugins || []) {
      if (plugin.eventProcessor) {
        e = plugin.eventProcessor(e);
      }
    }
    if (
      packFn &&
      // Disable packing events which will be emitted to parent frames.
      !passEmitsToParent
    ) {
      e = packFn(e) as unknown as eventWithTime;
    }
    return e as unknown as T;
  };
  wrappedEmit = (
    r: eventWithoutTime,
    isCheckout?: boolean,
    nonInteractive?: boolean,
    relayed?: boolean,
  ) => {
    const e = r as eventWithTime;
    e.timestamp = nowTimestamp();
    if (
      mutationBuffers[0]?.isFrozen() &&
      e.type !== EventType.FullSnapshot &&
      !(
        e.type === EventType.IncrementalSnapshot &&
        nonUserInitiatedSources.has(e.data.source)
      )
    ) {
      // we've got a user initiated event so first we need to apply
      // all DOM changes that have been buffering during paused state
      [...mutationBuffers].forEach((buf) => buf.unfreeze());
    }

    if (inEmittingFrame) {
      if (nonInteractive) emit?.(eventProcessor(e), isCheckout, true);
      else emit?.(eventProcessor(e), isCheckout);
    } else if (passEmitsToParent && e.type !== EventType.Meta) {
      // Meta is not relayed: the parent drops it, and its href is the child's unmasked URL.
      const message: CrossOriginIframeMessageEventContent<T> = {
        type: 'rrweb',
        event: eventProcessor(e),
        origin: window.location.origin,
        isCheckout,
      };
      if (nonInteractive) message.nonInteractive = true;
      window.parent.postMessage(message, '*');
    }

    if (e.type === EventType.FullSnapshot) {
      lastFullSnapshotEvent = e;
      incrementalSnapshotCount = 0;
    } else if (e.type === EventType.IncrementalSnapshot) {
      // attach iframe should be considered as full snapshot
      if (
        e.data.source === IncrementalSource.Mutation &&
        e.data.isAttachIframe
      ) {
        return;
      }

      // Relayed child events don't count toward checkoutEveryNth: a count checkout
      // asks the child for a fresh snapshot, whose events would trigger the next checkout.
      if (!relayed) incrementalSnapshotCount++;
      const exceedCount =
        checkoutEveryNth && incrementalSnapshotCount >= checkoutEveryNth;
      const exceedTime =
        checkoutEveryNms &&
        e.timestamp - lastFullSnapshotEvent.timestamp > checkoutEveryNms;
      if (exceedCount || exceedTime) {
        takeFullSnapshot(true);
      }
    }
  };

  const wrappedMutationEmit = (m: mutationCallbackParam) => {
    // Clean up removed iframes (same-origin too). Detect reparenting by id
    // AND by element identity — MutationBuffer.emit clears mirror entries
    // before re-serializing adds, so a moved iframe may have a fresh id.
    if (m.removes && m.removes.length > 0) {
      const addedIds =
        m.adds.length > 0 ? new Set(m.adds.map((add) => add.node.id)) : null;
      const addedIframeElements = new Set<HTMLIFrameElement>();
      if (m.adds.length > 0) {
        for (const add of m.adds) {
          const node = mirror.getNode(add.node.id);
          if (node && (node as Element).nodeName === 'IFRAME') {
            addedIframeElements.add(node as HTMLIFrameElement);
          }
        }
      }

      m.removes.forEach(({ id }) => {
        if (addedIds && addedIds.has(id)) return;
        const removedIframe = iframeManager.getIframeElementById(id);
        if (removedIframe && addedIframeElements.has(removedIframe)) {
          // Reparent: keep observers/listeners; just drop stale id mapping.
          iframeManager.forgetIframeId(id);
          return;
        }
        runAndDetachIframeCleanup?.(id);
        iframeManager.removeIframeById(id);
      });

      // Catch iframes removed inside a removed subtree (only the ancestor's
      // id appears in m.removes). Disconnect observers before iframeManager
      // releases the buffers, matching the order of the direct-remove path
      // above so a queued mutation can't land on a freed buffer.
      cleanupDetachedIframeObservers?.();
      iframeManager.cleanupDetachedIframes();
    }

    wrappedEmit({
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.Mutation,
        ...m,
      },
    });
  };
  const wrappedScrollEmit: scrollCallback = (p) =>
    wrappedEmit({
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.Scroll,
        ...p,
      },
    });
  const wrappedCanvasMutationEmit = (p: canvasMutationParam) =>
    wrappedEmit({
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.CanvasMutation,
        ...p,
      },
    });

  const wrappedAdoptedStyleSheetEmit = (a: adoptedStyleSheetParam) =>
    wrappedEmit({
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.AdoptedStyleSheet,
        ...a,
      },
    });

  const stylesheetManager = new StylesheetManager({
    mutationCb: wrappedMutationEmit,
    adoptedStyleSheetCb: wrappedAdoptedStyleSheetEmit,
    maskAllElementAttributes,
    maskAttributeFn,
    blockClass,
    blockSelector,
  });

  // an emit inside the flush can stop the recorder, and that teardown must not
  // start a second flush with a fresh budget
  let flushingStylesheetInlining = false;
  // the deferred queue goes first, and changed links get what is left of the shared cap
  const flushStylesheetInlining = () => {
    if (flushingStylesheetInlining) {
      return;
    }
    flushingStylesheetInlining = true;
    try {
      const slicesUsed = deferredStylesheetInlining?.flush() ?? 0;
      stylesheetManager.flushChangedLinkInlining(
        DEFERRED_STYLESHEET_SYNC_FLUSH_MAX_SLICES - slicesUsed,
      );
    } finally {
      flushingStylesheetInlining = false;
    }
  };

  const iframeManager = new IframeManager({
    mirror,
    mutationCb: wrappedMutationEmit,
    stylesheetManager: stylesheetManager,
    recordCrossOriginIframes,
    wrappedEmit,
    blockClass,
    blockSelector,
  });
  stylesheetManager.setBlockedDocumentCheck(
    (doc) => iframeManager.isBlockedDocument(doc),
    (id) => mirror.getNode(id),
  );

  /**
   * Exposes mirror to the plugins
   */
  for (const plugin of plugins || []) {
    if (plugin.getMirror)
      plugin.getMirror({
        nodeMirror: mirror,
        crossOriginIframeMirror: iframeManager.crossOriginIframeMirror,
        crossOriginIframeStyleMirror:
          iframeManager.crossOriginIframeStyleMirror,
      });
  }

  const processedNodeManager = new ProcessedNodeManager();

  const canvasMaskingConfigured = canvasMasking?.configured;

  canvasManager = new CanvasManager({
    recordCanvas,
    mutationCb: wrappedCanvasMutationEmit,
    win: window,
    blockClass,
    blockSelector,
    mirror,
    sampling: sampling.canvas,
    dataURLOptions,
    resolutionScale: canvasResolutionScale,
    canvasMasking,
  });

  const shadowDomManager = new ShadowDomManager({
    mutationCb: wrappedMutationEmit,
    scrollCb: wrappedScrollEmit,
    bypassOptions: {
      blockClass,
      blockSelector,
      maskTextClass,
      maskTextSelector,
      inlineStylesheet,
      maskInputOptions,
      dataURLOptions,
      maskTextFn,
      maskInputFn,
      selectMaskingFn,
      ignoreInputFn,
      maskAllElementAttributes,
      maskAttributeFn,
      recordCanvas,
      canvasMaskingConfigured,
      inlineImages,
      sampling,
      slimDOMOptions,
      maxDepth,
      iframeManager,
      stylesheetManager,
      canvasManager,
      keepIframeSrcFn,
      processedNodeManager,
      attributeFilter,
    },
    mirror,
  });

  takeFullSnapshot = (isCheckout = false) => {
    if (!recordDOM) {
      return;
    }
    // This whole body is one uninterruptible main-thread task: the serialize
    // pass, the FullSnapshot emit, the locked-mutation drain on unlock, and the
    // adoptedStyleSheets stringification all land in the same freeze, so they
    // are tracked as one window. `snapshot()`'s own tracking nests inside it.
    beginSnapshotCostTracking(inlineStylesheetBudgetRules);
    try {
      wrappedEmit(
        {
          type: EventType.Meta,
          data: {
            href: window.location.href,
            width: getWindowWidth(),
            height: getWindowHeight(),
          },
        },
        isCheckout,
      );
      // the Meta emit can stop this recorder and start a replacement; the rest
      // of the snapshot would then run against the replacement's shared state
      if (stopped) return;

      // Any deferred inlining from the previous snapshot targets mirror ids that this
      // snapshot is about to replace, so drop it rather than emitting stale mutations.
      // No sheet is lost: this snapshot re-serializes every link, so a still-attached
      // sheet is either inlined within the new budget or re-deferred into a new queue.
      deferredStylesheetInlining?.cancel();
      deferredStylesheetInlining = undefined;

      // When we take a full snapshot, old tracked StyleSheets need to be removed.
      stylesheetManager.reset();

      shadowDomManager.init();

      [...mutationBuffers].forEach((buf) => buf.lock()); // don't allow any mirror modifications during snapshotting
      let node: ReturnType<typeof snapshot> = null;
      let deferredStylesheetLinks: HTMLLinkElement[] = [];
      try {
        node = snapshot(document, {
          mirror,
          blockClass,
          blockSelector,
          maskTextClass,
          maskTextSelector,
          inlineStylesheet,
          maskAllInputs: maskInputOptions,
          inlineStylesheetBudgetRules,
          maskTextFn,
          maskInputFn,
          selectMaskingFn,
          ignoreInputFn,
          maskAllElementAttributes,
          maskAttributeFn,
          slimDOM: slimDOMOptions,
          maxDepth,
          dataURLOptions,
          recordCanvas,
          canvasMaskingConfigured,
          inlineImages,
          onSerialize: (n) => {
            if (isSerializedIframe(n, mirror)) {
              iframeManager.addIframe(n as HTMLIFrameElement);
            }
            if (isSerializedStylesheet(n, mirror)) {
              stylesheetManager.trackLinkElement(n as HTMLLinkElement);
            }
            if (hasShadowRoot(n)) {
              shadowDomManager.addShadowRoot(
                dom.shadowRoot(n as Node)!,
                document,
              );
            }
          },
          onIframeLoad: (iframe, childSn) => {
            iframeManager.attachIframe(iframe, childSn);
            shadowDomManager.observeAttachShadow(iframe);
          },
          onIframeListenerRegistered: (
            iframe: HTMLIFrameElement,
            disposer: () => void,
          ) => {
            iframeManager.registerLoadListenerDisposer(iframe, disposer);
          },
          onStylesheetLoad: (linkEl, childSn, previousSn) => {
            stylesheetManager.attachLinkElement(linkEl, childSn, previousSn);
          },
          keepIframeSrcFn,
        });
      } finally {
        // drain even when the snapshot throws, so a failed snapshot doesn't
        // leave links queued for the next one
        deferredStylesheetLinks = takeDeferredStylesheetLinks();
      }
      // the serialize pass runs the user's mask callbacks, and one of those can
      // stop this recorder and start a replacement; the tree it just built is
      // keyed to a mirror the replacement has already reset, so emitting it now
      // would land a second, conflicting full snapshot in the replacement's stream
      if (stopped) return;

      if (!node) {
        return console.warn('Failed to snapshot the document');
      }

      // The snapshot replaces replay's select state, even without input events.
      resetSelectInputDeduplication();
      wrappedEmit(
        {
          type: EventType.FullSnapshot,
          data: {
            node,
            initialOffset: getWindowScroll(window),
          },
        },
        isCheckout,
      );
      // same for the FullSnapshot emit: the stop already drained the buffers
      // and reset the mirror this tail would otherwise unlock and emit against
      if (stopped) return;
      [...mutationBuffers].forEach((buf) => buf.unlock()); // generate & emit any mutations that happened during snapshotting, as can now apply against the newly built mirror
      canvasManager.onFullSnapshot();

      if (deferredStylesheetLinks.length) {
        const inlining = inlineDeferredStylesheets(
          deferredStylesheetLinks,
          stylesheetManager,
          () => {
            // queue drained: drop the handle so the closure and its links can
            // be collected; a superseded queue must not clobber the handle of
            // the one a newer full snapshot installed
            if (deferredStylesheetInlining === inlining) {
              deferredStylesheetInlining = undefined;
            }
          },
        );
        deferredStylesheetInlining = inlining;
      }

      if (recordCrossOriginIframes) {
        iframeManager.reattachIframes();
        iframeManager.requestCrossOriginFullSnapshots();
      }

      // Some old browsers don't support adoptedStyleSheets.
      if (document.adoptedStyleSheets && document.adoptedStyleSheets.length > 0)
        stylesheetManager.adoptStyleSheets(
          document.adoptedStyleSheets,
          mirror.getId(document),
        );
    } finally {
      endSnapshotCostTracking();
    }
  };

  const handlers: listenerHandler[] = [];
  let sourceSession: StyleRuleSourceSession | undefined;
  try {
    sourceSession = new StyleRuleSourceSession(window as IWindow, recordDOM);

    // pagehide is the last event a dying page can rely on; flush the deferred
    // CSS synchronously so it reaches the emitted stream while the SDK's own
    // pagehide flush (registered after this one) can still ship it.
    handlers.push(
      on(
        'pagehide',
        () => {
          try {
            flushStylesheetInlining();
          } catch (e) {
            // flush drives the user's emit/mask callbacks; their throw must
            // not surface on the host page's pagehide dispatch
          }
          deferredStylesheetInlining = undefined;
        },
        window,
      ),
    );

    // A hidden tab can be frozen or its renderer suspended by the OS, which
    // turns the wall-clock cost samples into sleep measurements. rrweb-snapshot
    // has no DOM event access of its own, so the recorder feeds it the
    // suspension boundaries; see snapshot-cost.ts for the discard rules.
    for (const suspensionEvent of ['visibilitychange', 'freeze', 'resume']) {
      handlers.push(on(suspensionEvent, noteVisibilityChange, document));
    }

    if (passEmitsToParent) {
      // Any ancestor, not just the parent: a top frame asks nested
      // cross-origin frames directly.
      const isAncestorWindow = (source: MessageEventSource | null) => {
        let w: Window = window;
        while (w !== w.parent) {
          w = w.parent;
          if (w === source) return true;
        }
        return false;
      };
      let pendingSnapshotRequest: ReturnType<typeof setTimeout> | undefined;
      let lastAnsweredAt = -Infinity;
      let answerFloorMs = FULL_SNAPSHOT_REQUEST_MIN_INTERVAL_MS;
      const onFullSnapshotRequest = (event: MessageEvent) => {
        if (
          (event.data as { type?: unknown } | null)?.type !==
            FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE ||
          pendingSnapshotRequest !== undefined ||
          !isAncestorWindow(event.source)
        )
          return;
        // Clamped so a wall clock that steps back cannot postpone the answer past the floor.
        const delay = Math.min(
          answerFloorMs,
          Math.max(0, lastAnsweredAt + answerFloorMs - Date.now()),
        );
        pendingSnapshotRequest = setTimeout(
          callbackWrapper(() => {
            pendingSnapshotRequest = undefined;
            const startedAt = performance.now();
            // Not a checkout: this snapshot arrives after the top frame's own
            // checkout and must stay in its segment.
            try {
              if (recording) callSafely(() => takeFullSnapshot(false));
            } finally {
              lastAnsweredAt = Date.now();
              // 10x the snapshot's duration keeps the frame idle about 90% of the time under a request flood.
              answerFloorMs = Math.max(
                FULL_SNAPSHOT_REQUEST_MIN_INTERVAL_MS,
                10 * (performance.now() - startedAt),
              );
            }
          }),
          delay,
        );
      };
      handlers.push(
        on(
          'message',
          onFullSnapshotRequest as EventListener,
          window as IWindow,
        ),
        () => clearTimeout(pendingSnapshotRequest),
      );
    }

    // Disposes per-iframe observer cleanups and unlinks them from `handlers`.
    runAndDetachIframeCleanup = (iframeId: number) => {
      const cleanups = iframeObserverCleanups.get(iframeId);
      if (!cleanups) return;
      cleanups.forEach((cleanup) => {
        callSafely(cleanup);
        const idx = handlers.indexOf(cleanup);
        if (idx !== -1) handlers.splice(idx, 1);
      });
      iframeObserverCleanups.delete(iframeId);
    };

    cleanupDetachedIframeObservers = () => {
      sourceSession?.prune();
      for (const [iframeId] of iframeObserverCleanups) {
        const iframe = mirror.getNode(iframeId) as HTMLIFrameElement | null;
        if (!iframe) {
          runAndDetachIframeCleanup?.(iframeId);
          continue;
        }
        try {
          const iframeDoc = dom.iframeDocument(iframe);
          if (!iframeDoc || !iframeDoc.defaultView) {
            runAndDetachIframeCleanup?.(iframeId);
          }
        } catch {
          runAndDetachIframeCleanup?.(iframeId);
        }
      }
    };

    const observeEvents = (doc: Document) => {
      const params: observerParam = {
        mutationCb: wrappedMutationEmit,
        mousemoveCb: (positions, source) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source,
              positions,
            },
          }),
        mouseInteractionCb: (d) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.MouseInteraction,
              ...d,
            },
          }),
        scrollCb: wrappedScrollEmit,
        viewportResizeCb: (d) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.ViewportResize,
              ...d,
            },
          }),
        inputCb: (v, fromMutation) => {
          // A hooked value setter belongs to the realm that created the
          // element, which can differ from the document it is in now. An
          // untracked target has no node to replay onto, so it is dropped too.
          const target = mirror.getNode(v.id);
          if (
            !target?.ownerDocument ||
            iframeManager.isBlockedDocument(target.ownerDocument)
          )
            return;
          wrappedEmit(
            {
              type: EventType.IncrementalSnapshot,
              data: {
                source: IncrementalSource.Input,
                ...v,
              },
            },
            undefined,
            fromMutation,
          );
        },
        mediaInteractionCb: (p) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.MediaInteraction,
              ...p,
            },
          }),
        styleSheetRuleCb: (r) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.StyleSheetRule,
              ...r,
            },
          }),
        styleDeclarationCb: (r) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.StyleDeclaration,
              ...r,
            },
          }),
        canvasMutationCb: wrappedCanvasMutationEmit,
        fontCb: (p) =>
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.Font,
              ...p,
            },
          }),
        selectionCb: (p) => {
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.Selection,
              ...p,
            },
          });
        },
        customElementCb: (c) => {
          wrappedEmit({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.CustomElement,
              ...c,
            },
          });
        },
        blockClass,
        ignoreInputFn,
        maskTextClass,
        maskTextSelector,
        maskInputOptions,
        inlineStylesheet,
        sampling,
        recordDOM,
        recordCanvas,
        canvasMaskingConfigured,
        inlineImages,
        userTriggeredOnInput,
        collectFonts,
        doc,
        maskInputFn,
        selectMaskingFn,
        maskTextFn,
        maskAllElementAttributes,
        maskAttributeFn,
        keepIframeSrcFn,
        blockSelector,
        slimDOMOptions,
        maxDepth,
        dataURLOptions,
        mirror,
        iframeManager,
        stylesheetManager,
        shadowDomManager,
        processedNodeManager,
        canvasManager,
        ignoreCSSAttributes,
        attributeFilter,
        plugins:
          plugins
            ?.filter((p) => p.observer)
            ?.map((p) => ({
              name: p.name,
              observer: p.observer!,
              options: p.options,
              callback: (payload: object) =>
                wrappedEmit({
                  type: EventType.Plugin,
                  data: {
                    plugin: p.name,
                    payload,
                  },
                }),
            })) || [],
      };
      if (doc !== document) {
        for (const key of Object.keys(params) as (keyof observerParam)[]) {
          const cb = params[key];
          if (key.endsWith('Cb') && typeof cb === 'function') {
            (params as Record<string, unknown>)[key] = (...args: unknown[]) => {
              if (!iframeManager.isBlockedDocument(doc))
                (cb as (...a: unknown[]) => void)(...args);
            };
          }
        }
        params.plugins = params.plugins.map((plugin) => ({
          ...plugin,
          callback: (...args: unknown[]) => {
            if (!iframeManager.isBlockedDocument(doc)) plugin.callback(...args);
          },
        }));
      }
      return callbackWrapper(initObservers)(params, hooks);
    };

    const observe = (doc: Document) => {
      const releaseSource = doc.defaultView
        ? sourceSession?.observe(doc.defaultView as IWindow)
        : undefined;
      try {
        const cleanup = observeEvents(doc);
        return () =>
          callAllSafely([() => cleanup?.(), () => releaseSource?.()]);
      } catch (error) {
        releaseSource?.();
        throw error;
      }
    };

    const observedIframeDocuments = new WeakMap<Document, () => boolean>();
    const pendingIframeCleanups = new WeakMap<
      HTMLIFrameElement,
      listenerHandler
    >();
    const loadListener = (iframeEl: HTMLIFrameElement) => {
      sourceSession?.prune();
      try {
        const doc = dom.iframeDocument(iframeEl);
        const iframeId = mirror.getId(iframeEl);
        if (!doc) return;
        // Replace observers installed before the iframe had a cleanup id.
        const pendingCleanup = pendingIframeCleanups.get(iframeEl);
        if (pendingCleanup) {
          pendingIframeCleanups.delete(iframeEl);
          callSafely(pendingCleanup);
          const idx = handlers.indexOf(pendingCleanup);
          if (idx !== -1) handlers.splice(idx, 1);
        }
        const isObserved = observedIframeDocuments.get(doc);
        if (iframeId !== -1 && isObserved) {
          if (isObserved()) return;
          runAndDetachIframeCleanup?.(iframeId);
        }
        const stopObserving = observe(doc);
        if (typeof stopObserving === 'function') {
          // document.open() keeps the Document but clears its event listeners.
          let listening = false;
          const stopChecking = on(
            'rrweb-check-iframe-observers',
            () => {
              listening = true;
            },
            doc,
          );
          if (iframeId !== -1) {
            observedIframeDocuments.set(doc, () => {
              listening = false;
              const event = doc.createEvent('Event');
              event.initEvent('rrweb-check-iframe-observers', false, false);
              doc.dispatchEvent(event);
              return listening;
            });
          }
          const cleanup = () => {
            observedIframeDocuments.delete(doc);
            stopChecking();
            stopObserving();
          };
          handlers.push(cleanup);
          // Accumulate cleanups across iframe navigations.
          if (iframeId !== -1) {
            let bucket = iframeObserverCleanups.get(iframeId);
            if (!bucket) {
              bucket = new Set();
              iframeObserverCleanups.set(iframeId, bucket);
            }
            bucket.add(cleanup);
          } else {
            pendingIframeCleanups.set(iframeEl, cleanup);
          }
        }
      } catch (error) {
        // TODO: handle internal error
        console.warn(error);
      }
    };
    iframeManager.addLoadListener(loadListener);

    iframeManager.addBlockedListener((iframeEl) => {
      const pendingCleanup = pendingIframeCleanups.get(iframeEl);
      if (pendingCleanup) {
        pendingIframeCleanups.delete(iframeEl);
        callSafely(pendingCleanup);
        const idx = handlers.indexOf(pendingCleanup);
        if (idx !== -1) handlers.splice(idx, 1);
      }
      runAndDetachIframeCleanup?.(mirror.getId(iframeEl));
    });

    iframeManager.addPageHideListener((iframeEl) => {
      const iframeId = mirror.getId(iframeEl);
      runAndDetachIframeCleanup?.(iframeId);
      findAndRemoveIframeBuffer(iframeEl);
    });

    // Native fullscreen produces no DOM mutation (the browser styles the element
    // via the UA `:fullscreen` pseudo-class), so we record the transition as a
    // custom event the replayer can act on. We track the last id because on exit
    // `fullscreenElement` is already null.
    let lastFullscreenId = -1;
    const emitFullscreen = (payload: fullscreenEventPayload) =>
      wrappedEmit({
        type: EventType.Custom,
        data: { tag: FullscreenCustomEventTag, payload },
      });
    const emitFullscreenChange = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        mozFullScreenElement?: Element | null;
        msFullscreenElement?: Element | null;
      };
      const fullscreenEl =
        doc.fullscreenElement ??
        doc.webkitFullscreenElement ??
        doc.mozFullScreenElement ??
        doc.msFullscreenElement ??
        null;
      // -1 covers both "no element is fullscreen" and "fullscreen element is
      // blocked/ignored" (not in the mirror); both clear any prior fullscreen.
      const id = fullscreenEl ? mirror.getId(fullscreenEl) : -1;
      if (id === lastFullscreenId) return; // no change
      // Exit the previous element first. The browser can switch fullscreen
      // directly from one element to another without passing through null, so
      // this also fires on a direct switch — not just on a plain exit.
      if (lastFullscreenId !== -1) {
        emitFullscreen({ id: lastFullscreenId, enter: false });
      }
      lastFullscreenId = id;
      if (id !== -1) {
        emitFullscreen({ id, enter: true });
      }
    };

    const init = () => {
      if (stopped || initialized) return;
      // set before the snapshot, so a repeat dispatch from inside its own emit
      // bails out too instead of nesting a second init in this one
      initialized = true;
      takeFullSnapshot();
      // the snapshot emits, and that emit can stop this recorder too
      if (stopped) return;
      const cleanup = observe(document);
      // observe() starts the plugins, and a plugin observer can emit while it sets
      // up - the network plugin replays the performance entries the page already
      // has - so the stop can land here too. It drained `handlers` before this
      // cleanup existed, so pushing it there would leave every observer observe()
      // just started with no reachable stop path; release them directly instead.
      if (stopped) {
        if (typeof cleanup === 'function') callAllSafely([cleanup]);
        return;
      }
      if (typeof cleanup === 'function') handlers.push(cleanup);
      handlers.push(on('fullscreenchange', emitFullscreenChange));
      handlers.push(on('webkitfullscreenchange', emitFullscreenChange));
      handlers.push(on('mozfullscreenchange', emitFullscreenChange));
      handlers.push(on('MSFullscreenChange', emitFullscreenChange));
      recording = true;
      if (sourceSession) sourceSession.ready = true;
    };
    if (['interactive', 'complete'].includes(document.readyState)) {
      init();
    } else {
      handlers.push(
        on('DOMContentLoaded', () => {
          wrappedEmit({
            type: EventType.DomContentLoaded,
            data: {},
          });
          // defer past this listener so the page's own non-capture DOMContentLoaded
          // listeners (e.g. ones adding mask/block classes) run before the snapshot
          if (recordAfter === 'DOMContentLoaded') setTimeout(init, 0);
        }),
      );
      handlers.push(
        on(
          'load',
          () => {
            wrappedEmit({
              type: EventType.Load,
              data: {},
            });
            if (recordAfter === 'load') init();
          },
          window,
        ),
      );
    }
    const stop = () => {
      sourceSession?.beforeStop();
      if (stopped) return;
      // set before any teardown, so a deferred-start callback that is mid-dispatch
      // bails out instead of resuming into init() once this returns
      stopped = true;
      // finish the deferred CSS while the emit path is still wired up, so the
      // sheets this recording deferred don't silently vanish with it
      try {
        flushStylesheetInlining();
      } catch (e) {
        // flush drives the user's emit/mask callbacks; their throw must not
        // abort the teardown below and leak observers and listeners
      }
      deferredStylesheetInlining = undefined;
      // stylesheet load tracking and idle inlining are not tied to the observers, so they would outlive the stop
      stylesheetManager.stop();
      callAllSafely(handlers);
      processedNodeManager.destroy();
      iframeManager.removeLoadListener();
      iframeManager.destroy();
      iframeObserverCleanups.clear();
      // Global shadow teardown belongs to the recording lifecycle, not per-buffer reset() which would fire on every iframe teardown.
      shadowDomManager.reset();
      mirror.reset();
      recording = false;
      unregisterErrorHandler();
      sourceSession?.stop();
    };
    if (sourceSession) registerStyleRuleSourceSession(stop, sourceSession);
    return stop;
  } catch (error) {
    stopped = true;
    callAllSafely(handlers);
    sourceSession?.stop();
    // TODO: handle internal error
    console.warn(error);
  }
}

// Describe the callable API's attached properties without emitting a runtime namespace.
// oxlint-disable-next-line typescript/no-namespace
declare namespace record {
  var addCustomEvent: <T>(tag: string, payload: T) => void;
  var freezePage: () => void;
  var takeFullSnapshot: (isCheckout?: boolean) => void;
  var isRecording: () => boolean;
  var supportsSelectMasking: boolean;
  var withStyleRuleSourceHandoff: (
    stop: listenerHandler,
    restart: (cancel: listenerHandler) => void,
  ) => void;
  var mirror: Mirror;
}

record.withStyleRuleSourceHandoff = handoffStyleRuleSources;

record.addCustomEvent = (<T>(tag: string, payload: T) => {
  if (!recording) {
    throw new Error('please add custom event after start recording');
  }
  wrappedEmit({
    type: EventType.Custom,
    data: {
      tag,
      payload,
    },
  });
}) satisfies typeof record.addCustomEvent;

record.freezePage = (() => {
  [...mutationBuffers].forEach((buf) => buf.freeze());
}) satisfies typeof record.freezePage;

record.takeFullSnapshot = ((isCheckout?: boolean) => {
  if (!recording) {
    throw new Error('please take full snapshot after start recording');
  }
  takeFullSnapshot(isCheckout);
}) satisfies typeof record.takeFullSnapshot;

// record() returns its stop handler synchronously, but init() can be deferred
// until DOMContentLoaded or load. Until init() runs nothing is observed, so a
// caller that only holds the stop handler cannot tell recording from pending.
record.isRecording = (() => recording) satisfies typeof record.isRecording;
record.supportsSelectMasking = true;

record.mirror = mirror;

export default record;
