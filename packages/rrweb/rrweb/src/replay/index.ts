import {
  rebuild,
  buildNodeWithSN,
  type BuildCache,
  createCache,
  Mirror,
  createMirror,
  toLowerCase,
  attachShadowRootSafely,
  restoreSelectState,
  updateSelectMaskingState,
} from '@posthog/rrweb-snapshot';
import {
  RRDocument,
  createOrGetNode,
  buildFromNode,
  buildFromDom,
  diff,
  getDefaultSN,
} from '@posthog/rrdom';
import type {
  RRNode,
  RRElement,
  RRStyleElement,
  RRIFrameElement,
  RRMediaElement,
  RRCanvasElement,
  ReplayerHandler,
  Mirror as RRDOMMirror,
} from '@posthog/rrdom';
import * as mittProxy from 'mitt';
import { polyfill as smoothscrollPolyfill } from './smoothscroll';
import { applyEventsWithYield } from './fast-forward';
import { Timer, firstPositionTimeOffset, positionTimeOffset } from './timer';
import {
  createPlayerService,
  createSpeedService,
  type PlayerMachineState,
  type SpeedMachineState,
} from './machine';
import type { playerConfig, missingNodeMap } from '../types';
import {
  NodeType,
  EventType,
  FullscreenCustomEventTag,
  IncrementalSource,
  MouseInteractions,
  ReplayerEvents,
} from '@posthog/rrweb-types';
import type {
  attributes,
  fullscreenEventPayload,
  fullSnapshotEvent,
  eventWithTime,
  playerMetaData,
  viewportResizeDimension,
  addedNodeMutation,
  incrementalSnapshotEvent,
  incrementalData,
  Handler,
  Emitter,
  metaEvent,
  mutationData,
  scrollData,
  inputData,
  canvasMutationData,
  styleValueWithPriority,
  mouseMovePos,
  IWindow,
  canvasMutationCommand,
  canvasMutationParam,
  canvasEventWithTime,
  selectionData,
  styleSheetRuleData,
  styleDeclarationData,
  adoptedStyleSheetData,
  serializedElementNodeWithId,
} from '@posthog/rrweb-types';
import {
  polyfill,
  queueToResolveTrees,
  iterateResolveTree,
  type AppendedIframe,
  getBaseDimension,
  hasShadowRoot,
  canContainChildren,
  isSerializedIframe,
  getNestedRule,
  getPositionsAndIndex,
  uniqueTextMutations,
  StyleSheetMirror,
} from '../utils';
import getInjectStyleRules from './styles/inject-style';
import './styles/style.css';
import canvasMutation from './canvas';
import {
  deserializeArgLists,
  type CanvasPreloadStatus,
  type CanvasWork,
} from './canvas/deserialize-args';
import { canvasApiFor, isCanvasApiMember } from './canvas/api-members';
import { MediaManager } from './media';
import { applyDialogToTopLevel, removeDialogFromTopLevel } from './dialog';

const SKIP_TIME_INTERVAL = 5 * 1000;

// https://github.com/rollup/rollup/issues/1267#issuecomment-296395734
const mitt = mittProxy.default || mittProxy;

const REPLAY_CONSOLE_PREFIX = '[replayer]';

/**
 * Add batches at least this large apply against a detached ancestor. Small
 * batches keep the plain path: the detach only pays off when per-insert
 * document updates dominate, and it costs one extra reflow on reattach.
 */
const DETACH_ADDS_THRESHOLD = 1000;

type DetachedStyleRules = {
  style: HTMLStyleElement;
  text: string | null;
  rules: string[];
};

// A reconnected <style> rebuilds its sheet from text, which drops rules the
// player added through the CSSOM. Cross-origin <link> sheets are skipped: the
// player cannot insert rules into them.
function captureStyleRules(
  root: Node,
  cssomStyles: Set<HTMLStyleElement>,
): DetachedStyleRules[] {
  const captured: DetachedStyleRules[] = [];
  for (const style of cssomStyles) {
    // A disconnected style rebuilds from text when it comes back.
    if (!style.isConnected) {
      cssomStyles.delete(style);
      continue;
    }
    const sheet = style.sheet;
    if (!sheet || !isInSubtree(root, style)) continue;
    captured.push({
      style,
      text: style.textContent,
      rules: Array.from(sheet.cssRules, (rule) => rule.cssText),
    });
  }
  return captured;
}

// Detaching a shadow host also reconnects the styles in its shadow root.
function isInSubtree(root: Node, node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (root.contains(current)) return true;
    const rootNode = current.getRootNode();
    current = rootNode !== current ? (rootNode as ShadowRoot).host || null : null;
  }
  return false;
}

function restoreStyleRules(captured: DetachedStyleRules[]): void {
  for (const { style, text, rules } of captured) {
    const sheet = style.sheet;
    // Changed text means the live path would also have rebuilt the sheet.
    if (!sheet || style.textContent !== text) continue;
    // Keep rebuilt rules that still match: a cssText round-trip is lossy, for
    // example for var() shorthands with an overridden longhand.
    const remaining = new Map<string, number>();
    for (const rule of rules) {
      remaining.set(rule, (remaining.get(rule) || 0) + 1);
    }
    let index = 0;
    for (const rule of rules) {
      while (
        index < sheet.cssRules.length &&
        sheet.cssRules[index].cssText !== rule &&
        !remaining.get(sheet.cssRules[index].cssText)
      ) {
        sheet.deleteRule(index);
      }
      remaining.set(rule, (remaining.get(rule) || 0) - 1);
      if (sheet.cssRules[index]?.cssText === rule) {
        index++;
        continue;
      }
      try {
        sheet.insertRule(rule, index);
      } catch (e) {
        // A placeholder keeps later recorded rule indexes aligned.
        sheet.insertRule('@media not all {}', index);
      }
      index++;
    }
    while (sheet.cssRules.length > index) sheet.deleteRule(index);
  }
}

const defaultMouseTailConfig = {
  duration: 500,
  lineCap: 'round',
  lineWidth: 3,
  strokeStyle: 'red',
} as const;

/**
 * Makes the browser apply pending style changes now, so a class removed before
 * this call and added back after it restarts its CSS animation or transition.
 * This must stay a method call: the posthog-js bundle is minified with terser's
 * `pure_getters`, which deletes a bare property read such as `el.offsetWidth`.
 */
function forceReflow(el: HTMLElement): void {
  el.getBoundingClientRect();
}

function indicatesTouchDevice(e: eventWithTime) {
  return (
    e.type == EventType.IncrementalSnapshot &&
    (e.data.source == IncrementalSource.TouchMove ||
      (e.data.source == IncrementalSource.MouseInteraction &&
        e.data.type == MouseInteractions.TouchStart))
  );
}

/**
 * Whether two serialized trees are the same node for node, as when the
 * recorder serializes an unchanged document twice.
 */
function isSameSerializedTree(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) =>
      key in b &&
      isSameSerializedTree(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

// Limits for the canvas preload sweep. The pixel budget is about 512 MiB of
// decoded RGBA frames. Past it, playback decodes each frame when it applies
// the event, which is the path every frame takes before the sweep reaches it.
const MAX_CONCURRENT_BITMAP_PRELOADS = 4;
const MAX_PRELOADED_BITMAP_PIXELS = 128 * 1024 * 1024;

// The bitmaps that the preload of one canvas event holds against the budget.
type PreloadedBitmaps = { bitmaps: ImageBitmap[]; isReleased: boolean };

export class Replayer {
  public wrapper: HTMLDivElement;
  public iframe: HTMLIFrameElement;

  public service: ReturnType<typeof createPlayerService>;
  public speedService: ReturnType<typeof createSpeedService>;
  public get timer(): Timer {
    return this.service.state.context.timer;
  }

  public config: playerConfig;

  // In the fast-forward process, if the virtual-dom optimization is used, this flag value is true.
  public usingVirtualDom = false;
  public virtualDom: RRDocument = new RRDocument();

  private mouse: HTMLDivElement;
  private mouseTail: HTMLCanvasElement | null = null;
  private tailPositions: Array<{ x: number; y: number }> = [];

  private emitter: Emitter = mitt();

  private nextUserInteractionEvent: eventWithTime | null;

  private legacy_missingNodeRetryMap: missingNodeMap = {};

  // The replayer uses the cache to speed up replay and scrubbing.
  private cache: BuildCache = createCache();

  private imageMap: Map<eventWithTime | string, HTMLImageElement> = new Map();
  private canvasEventMap: Map<eventWithTime, canvasMutationParam> = new Map();
  private canvasEventsPreloading: Map<eventWithTime, PreloadedBitmaps> =
    new Map();
  private canvasWork: CanvasWork = { isCancelled: false };
  private preloadedBitmapPixels = 0;
  // The size of the smallest bitmap that did not fit the budget, 0 for none.
  private unfitBitmapPixels = 0;
  private hasWarnedOfBitmapBudget = false;
  private bitmapPreloads = 0;
  private bitmapPreloadWaiters: Array<() => void> = [];
  private nextBitmapPreloadWaiter = 0;

  private mirror: Mirror = createMirror();

  // Used to track StyleSheetObjects adopted on multiple document hosts.
  private styleMirror: StyleSheetMirror = new StyleSheetMirror();
  // <style> elements whose sheet no longer matches their text.
  private cssomStyles: Set<HTMLStyleElement> = new Set();
  private cssomStylesPruneAt = 64;

  // Hosts whose AdoptedStyleSheet event was applied before their shadow root
  // was attached, keyed by node id; adopted when the shadow root appears.
  private pendingAdoptedStyleSheets: Map<number, number[]> = new Map();

  // Latest adopted styleIds per host id. The recorder does not re-emit
  // AdoptedStyleSheet events for a re-added host it already tracks.
  private lastAdoptedStyleIds: Map<number, number[]> = new Map();

  // Latest adoption per host, keyed by node id; a wall-clock retry armed by
  // an older AdoptedStyleSheet event must not overwrite a newer one.
  private adoptedStyleSheetTokens: Map<number, object> = new Map();

  // Used to track video & audio elements, and keep them in sync with general playback.
  private mediaManager: MediaManager;

  private firstFullSnapshot: eventWithTime | true | null = null;

  private newDocumentQueue: addedNodeMutation[] = [];

  // The last document attached to each iframe, by the iframe element's id.
  private attachedIframeDocuments: Map<number, addedNodeMutation> = new Map();

  // The attach that last built each iframe's document, by the iframe element's
  // id, kept only until another event can change a document.
  private lastIframeAttaches: Map<
    number,
    {
      mutation: addedNodeMutation;
      iframeEl: HTMLIFrameElement | RRIFrameElement;
    }
  > = new Map();

  // The ids of the documents that are being attached right now.
  private attachingDocumentIds: Set<number> = new Set();

  // The documents queued again because the document around them is replaced.
  private keptIframeDocuments: Set<addedNodeMutation> = new Set();

  private mousePos: mouseMovePos | null = null;
  private touchActive: boolean | null = null;
  private lastMouseDownEvent: [Node, Event] | null = null;

  // Keep the rootNode of the last hovered element. So  when hovering a new element, we can remove the last hovered element's :hover style.
  private lastHoveredRootNode: Document | ShadowRoot | undefined;

  // In the fast-forward mode, only the last selection data needs to be applied.
  private lastSelectionData: selectionData | null = null;

  // Last scroll per node during fast-forward. A scroll applied before its target is scrollable
  // clamps to 0, so it's re-applied in the flush stage once layout has settled.
  private lastScrollMap: Map<number, scrollData> = new Map();

  // In the fast-forward mode using VirtualDom optimization, all stylesheetRule, and styleDeclaration events on constructed StyleSheets will be delayed to get applied until the flush stage.
  private constructedStyleMutations: (
    | styleSheetRuleData
    | styleDeclarationData
  )[] = [];

  // Similar to the reason for constructedStyleMutations.
  private adoptedStyleSheets: adoptedStyleSheetData[] = [];

  // Track resources for cleanup
  private emitterHandlers: Array<{ event: string; handler: Handler }> = [];
  private serviceSubscription?: { unsubscribe: () => void };
  private speedServiceSubscription?: { unsubscribe: () => void };
  private timeouts: Set<ReturnType<typeof setTimeout>> = new Set();

  // Bumped on every seek rebuild; a stale generation means a newer
  // play/seek superseded the rebuild and its pending chunks must stop.
  private applyGeneration = 0;
  private seekRebuildInFlight = false;
  private seekNeedsFullRebuild = false;
  private styleSheetLoadListeners: Map<HTMLLinkElement, () => void> = new Map();

  constructor(
    events: Array<eventWithTime | string>,
    config?: Partial<playerConfig>,
  ) {
    if (!config?.liveMode && events.length < 2) {
      throw new Error('Replayer need at least 2 events.');
    }
    const defaultConfig: playerConfig = {
      speed: 1,
      maxSpeed: 360,
      root: document.body,
      loadTimeout: 0,
      skipInactive: false,
      inactivePeriodThreshold: 10 * 1000,
      showWarning: true,
      showDebug: false,
      blockClass: 'rr-block',
      liveMode: false,
      insertStyleRules: [],
      triggerFocus: true,
      UNSAFE_replayCanvas: false,
      pauseAnimation: true,
      mouseTail: defaultMouseTailConfig,
      useVirtualDom: true, // Virtual-dom optimization is enabled by default.
      seekYieldBudgetMs: 0,
      logger: console,
    };
    this.config = Object.assign({}, defaultConfig, config);

    this.handleResize = this.handleResize.bind(this);
    this.getCastFn = this.getCastFn.bind(this);
    this.applyEvents = this.applyEvents.bind(this);
    this.addEmitterHandler(ReplayerEvents.Resize, this.handleResize as Handler);

    this.setupDom();

    /**
     * Exposes mirror to the plugins
     */
    for (const plugin of this.config.plugins || []) {
      if (plugin.getMirror) plugin.getMirror({ nodeMirror: this.mirror });
    }

    const flushHandler = () => {
      if (this.usingVirtualDom) {
        const replayerHandler: ReplayerHandler = {
          mirror: this.mirror,
          applyCanvas: (
            canvasEvent: canvasEventWithTime,
            canvasMutationData: canvasMutationData,
            target: HTMLCanvasElement,
          ) => {
            void canvasMutation({
              event: canvasEvent,
              mutation: canvasMutationData,
              target,
              imageMap: this.imageMap,
              canvasEventMap: this.canvasEventMap,
              errorHandler: this.warnCanvasMutationFailed.bind(this),
              work: this.canvasWork,
            });
          },
          applyInput: this.applyInput.bind(this),
          applyScroll: this.applyScroll.bind(this),
          applyStyleSheetMutation: (
            data: styleDeclarationData | styleSheetRuleData,
            styleSheet: CSSStyleSheet,
          ) => {
            if (data.source === IncrementalSource.StyleSheetRule)
              this.applyStyleSheetRule(data, styleSheet);
            else if (data.source === IncrementalSource.StyleDeclaration)
              this.applyStyleDeclaration(data, styleSheet);
          },
          afterAppend: (node: Node, id: number) => {
            for (const plugin of this.config.plugins || []) {
              if (plugin.onBuild) plugin.onBuild(node, { id, replayer: this });
            }
          },
        };
        if (this.iframe.contentDocument)
          try {
            diff(
              this.iframe.contentDocument,
              this.virtualDom,
              replayerHandler,
              this.virtualDom.mirror,
            );
          } catch (e) {
            this.warn(e);
          }

        this.virtualDom.destroyTree();
        this.usingVirtualDom = false;

        // If these legacy missing nodes haven't been resolved, they should be converted to real Nodes.
        if (Object.keys(this.legacy_missingNodeRetryMap).length) {
          for (const key in this.legacy_missingNodeRetryMap) {
            try {
              const value = this.legacy_missingNodeRetryMap[key];
              const realNode = createOrGetNode(
                value.node as RRNode,
                this.mirror,
                this.virtualDom.mirror,
              );
              diff(
                realNode,
                value.node as RRNode,
                replayerHandler,
                this.virtualDom.mirror,
              );
              value.node = realNode;
            } catch (error) {
              this.warn(error);
            }
          }
        }

        this.constructedStyleMutations.forEach((data) => {
          this.applyStyleSheetMutation(data);
        });
        this.constructedStyleMutations = [];

        this.adoptedStyleSheets.forEach((data) => {
          this.applyAdoptedStyleSheet(data);
        });
        this.adoptedStyleSheets = [];

        // the virtual dom diff attaches shadow roots without going through
        // applyMutation, so finish any adoptions that were pending
        this.pendingAdoptedStyleSheets.forEach((styleIds, id) => {
          this.applyAdoptedStyleSheet({
            source: IncrementalSource.AdoptedStyleSheet,
            id,
            styleIds,
          });
        });
      }

      if (this.mousePos) {
        this.moveAndHover(
          this.mousePos.x,
          this.mousePos.y,
          this.mousePos.id,
          true,
          this.mousePos.debugData,
        );
        this.mousePos = null;
      }

      if (this.touchActive === true) {
        this.mouse.classList.add('touch-active');
      } else if (this.touchActive === false) {
        this.mouse.classList.remove('touch-active');
      }
      this.touchActive = null;

      if (this.lastMouseDownEvent) {
        const [target, event] = this.lastMouseDownEvent;
        target.dispatchEvent(event);
      }
      this.lastMouseDownEvent = null;

      if (this.lastSelectionData) {
        this.applySelection(this.lastSelectionData);
        this.lastSelectionData = null;
      }

      // Re-apply scrolls that clamped mid-fast-forward, now that layout has settled.
      if (this.lastScrollMap.size) {
        this.lastScrollMap.forEach((d) => {
          this.applyScroll(d, true);
        });
        this.lastScrollMap.clear();
      }
    };
    this.addEmitterHandler(ReplayerEvents.Flush, flushHandler);

    const playBackHandler = () => {
      this.firstFullSnapshot = null;
      this.mirror.reset();
      this.attachedIframeDocuments.clear();
      this.keptIframeDocuments.clear();
      this.lastIframeAttaches.clear();
      this.styleMirror.reset();
      this.cssomStyles.clear();
      this.pendingAdoptedStyleSheets.clear();
      this.lastAdoptedStyleIds.clear();
      this.adoptedStyleSheetTokens.clear();
      this.mediaManager.reset();
      this.lastScrollMap.clear();
    };
    this.addEmitterHandler(ReplayerEvents.PlayBack, playBackHandler);

    const timer = new Timer([], {
      speed: this.config.speed,
      onActionError: (error) => this.warn('Exception in timer action', error),
    });
    this.service = createPlayerService(
      {
        events: events
          .map((e) => {
            if (config && config.unpackFn) {
              return config.unpackFn(e as string);
            }
            return e as eventWithTime;
          })
          .sort((a1, a2) => a1.timestamp - a2.timestamp),
        timer,
        timeOffset: 0,
        baselineTime: 0,
        lastPlayedEvent: null,
      },
      {
        getCastFn: this.getCastFn,
        applyEvents: this.applyEvents,
        emitter: this.emitter,
      },
    );
    this.service.start();
    this.serviceSubscription = this.service.subscribe((state) => {
      this.emitter.emit(ReplayerEvents.StateChange, {
        player: state,
      });
    });
    this.speedService = createSpeedService({
      normalSpeed: -1,
      timer,
    });
    this.speedService.start();
    this.speedServiceSubscription = this.speedService.subscribe((state) => {
      this.emitter.emit(ReplayerEvents.StateChange, {
        speed: state,
      });
    });
    this.mediaManager = new MediaManager({
      warn: this.warn.bind(this),
      service: this.service,
      speedService: this.speedService,
      emitter: this.emitter,
      getCurrentTime: this.getCurrentTime.bind(this),
    });

    // rebuild first full snapshot as the poster of the player
    // maybe we can cache it for performance optimization
    const firstMeta = this.service.state.context.events.find(
      (e) => e.type === EventType.Meta,
    );
    const firstFullsnapshot = this.service.state.context.events.find(
      (e) => e.type === EventType.FullSnapshot,
    );
    if (firstMeta) {
      const { width, height } = firstMeta.data as metaEvent['data'];
      this.addTimeout(() => {
        this.emitter.emit(ReplayerEvents.Resize, {
          width,
          height,
        });
      }, 0);
    }
    if (firstFullsnapshot) {
      this.addTimeout(() => {
        // when something has been played, there is no need to rebuild poster
        if (this.firstFullSnapshot) {
          // true if any other fullSnapshot has been executed by Timer already
          return;
        }
        this.firstFullSnapshot = firstFullsnapshot;
        this.rebuildFullSnapshot(
          firstFullsnapshot as fullSnapshotEvent & { timestamp: number },
        );
        // 'instant' so the offset is not animated when the page sets scroll-behavior: smooth
        this.iframe.contentWindow?.scrollTo({
          ...(firstFullsnapshot as fullSnapshotEvent).data.initialOffset,
          behavior: 'instant',
        });
      }, 1);
    }
    if (this.service.state.context.events.find(indicatesTouchDevice)) {
      this.mouse.classList.add('touch-device');
    }
  }

  public on(event: string, handler: Handler): this {
    this.emitter.on(event, handler);
    return this;
  }

  public off(event: string, handler: Handler): this {
    this.emitter.off(event, handler);
    return this;
  }

  /**
   * Track emitter handlers for cleanup
   */
  private addEmitterHandler(event: string, handler: Handler) {
    this.emitter.on(event, handler);
    this.emitterHandlers.push({ event, handler });
  }

  /**
   * Track timeouts for cleanup
   */
  private addTimeout(
    callback: () => void,
    delay: number,
  ): ReturnType<typeof setTimeout> {
    const timeout = setTimeout(() => {
      this.timeouts.delete(timeout);
      callback();
    }, delay);
    this.timeouts.add(timeout);
    return timeout;
  }

  public setConfig(config: Partial<playerConfig>): void {
    Object.keys(config).forEach((key) => {
      const newConfigValue = config[key as keyof playerConfig];
      (this.config as Record<keyof playerConfig, typeof newConfigValue>)[
        key as keyof playerConfig
      ] = config[key as keyof playerConfig];
    });
    if (!this.config.skipInactive) {
      this.backToNormal();
    }
    if (typeof config.speed !== 'undefined') {
      this.speedService.send({
        type: 'SET_SPEED',
        payload: {
          speed: config.speed,
        },
      });
    }
    if (typeof config.mouseTail !== 'undefined') {
      if (config.mouseTail === false) {
        if (this.mouseTail) {
          this.mouseTail.style.display = 'none';
        }
      } else {
        if (!this.mouseTail) {
          this.mouseTail = document.createElement('canvas');
          this.mouseTail.width = Number.parseFloat(this.iframe.width);
          this.mouseTail.height = Number.parseFloat(this.iframe.height);
          this.mouseTail.classList.add('replayer-mouse-tail');
          this.wrapper.insertBefore(this.mouseTail, this.iframe);
        }
        this.mouseTail.style.display = 'inherit';
      }
    }
  }

  public getMetaData(): playerMetaData {
    const firstEvent = this.service.state.context.events[0];
    const lastEvent =
      this.service.state.context.events[
        this.service.state.context.events.length - 1
      ];
    return {
      startTime: firstEvent.timestamp,
      endTime: lastEvent.timestamp,
      totalTime: lastEvent.timestamp - firstEvent.timestamp,
    };
  }

  /**
   * Get the actual time offset the player is at now compared to the first event.
   */
  public getCurrentTime(): number {
    return this.timer.timeOffset + this.getTimeOffset();
  }

  /**
   * Get the time offset the player is at now compared to the first event, but without regard for the timer.
   */
  public getTimeOffset(): number {
    const { baselineTime, events } = this.service.state.context;
    return baselineTime - events[0].timestamp;
  }

  public getMirror(): Mirror {
    return this.mirror;
  }

  /**
   * This API was designed to be used as play at any time offset.
   * Since we minimized the data collected from recorder, we do not
   * have the ability of undo an event.
   * So the implementation of play at any time offset will always iterate
   * all of the events, cast event before the offset synchronously
   * and cast event after the offset asynchronously with timer.
   * @param timeOffset - number
   */
  public play(timeOffset = 0): void {
    if (this.seekRebuildInFlight || this.seekNeedsFullRebuild) {
      // A superseded or failed rebuild is not a reliable seek delta base,
      // even if later events were successfully applied to it.
      this.service.send({ type: 'RESET_LAST_PLAYED' });
      this.seekNeedsFullRebuild = false;
    }
    if (this.service.state.matches('paused')) {
      this.service.send({ type: 'PLAY', payload: { timeOffset } });
    } else {
      this.service.send({ type: 'PAUSE' });
      this.service.send({ type: 'PLAY', payload: { timeOffset } });
    }
    this.iframe.contentDocument
      ?.getElementsByTagName('html')[0]
      ?.classList.remove('rrweb-paused');
    this.emitter.emit(ReplayerEvents.Start);
  }

  public pause(timeOffset?: number): void {
    if (timeOffset === undefined && this.service.state.matches('playing')) {
      this.service.send({ type: 'PAUSE' });
    }
    if (typeof timeOffset === 'number') {
      this.play(timeOffset);
      this.service.send({ type: 'PAUSE' });
    }
    this.iframe.contentDocument
      ?.getElementsByTagName('html')[0]
      ?.classList.add('rrweb-paused');
    this.emitter.emit(ReplayerEvents.Pause);
  }

  public resume(timeOffset = 0): void {
    this.warn(
      `The 'resume' was deprecated in 1.0. Please use 'play' method which has the same interface.`,
    );
    this.play(timeOffset);
    this.emitter.emit(ReplayerEvents.Resume);
  }

  /**
   * Totally destroy this replayer and please be careful that this operation is irreversible.
   * Memory occupation can be released by removing all references to this replayer.
   */
  public destroy(): void {
    // Teardown clears this subscription; a missing DOM parent does not mean destroyed.
    if (!this.serviceSubscription) {
      return;
    }

    this.pause();

    // Remove all tracked emitter handlers
    this.emitterHandlers.forEach(({ event, handler }) => {
      this.emitter.off(event, handler);
    });
    this.emitterHandlers = [];

    // Unsubscribe from services
    this.serviceSubscription?.unsubscribe();
    this.speedServiceSubscription?.unsubscribe();
    this.serviceSubscription = undefined;
    this.speedServiceSubscription = undefined;

    // Stop the state machine services
    this.service.stop();
    this.speedService.stop();

    // Clear all pending timeouts
    this.timeouts.forEach((timeout) => clearTimeout(timeout));
    this.timeouts.clear();

    // Remove all CSS link load listeners
    this.styleSheetLoadListeners.forEach((handler, element) => {
      element.removeEventListener('load', handler);
    });
    this.styleSheetLoadListeners.clear();

    // Clear maps to allow garbage collection
    this.imageMap.clear();
    this.canvasEventMap.clear();
    // Canvas work that still decodes must not fill the maps again.
    this.canvasWork.isCancelled = true;
    this.canvasEventsPreloading.forEach((preloaded) =>
      this.releasePreloadedBitmaps(preloaded),
    );
    this.canvasEventsPreloading.clear();

    // Reset caches and mirrors
    this.mirror.reset();
    this.attachedIframeDocuments.clear();
    this.keptIframeDocuments.clear();
    this.lastIframeAttaches.clear();
    this.styleMirror.reset();
    this.cssomStyles.clear();
    this.pendingAdoptedStyleSheets.clear();
    this.lastAdoptedStyleIds.clear();
    this.adoptedStyleSheetTokens.clear();
    this.mediaManager.reset();
    this.resetCache();

    // Remove DOM elements
    this.wrapper.parentNode?.removeChild(this.wrapper);

    // Emit destroy event last
    this.emitter.emit(ReplayerEvents.Destroy);
  }

  public startLive(baselineTime?: number): void {
    // cancel any chunked seek rebuild still in flight — its remaining
    // chunks would interleave stale seek-time events with live DOM writes
    this.applyGeneration++;
    if (this.seekRebuildInFlight) {
      this.seekRebuildInFlight = false;
      // commit the partially applied frame: the cancelled rebuild will never
      // emit its own Flush, and an undrained virtual DOM would silently
      // swallow every live mutation from here on
      this.emitter.emit(ReplayerEvents.Flush);
      // the committed frame holds only part of lastPlayedEvent's history, so
      // no future seek may trust it as a delta base; and with no rebuild
      // applying anymore, the flag must not keep the finish poll re-arming
      this.service.send({ type: 'RESET_LAST_PLAYED' });
      if (this.service.state.matches('playing')) {
        // the machine only accepts TO_LIVE from paused; a play(t) whose
        // rebuild we just cancelled would otherwise stay 'playing' forever
        // with a timer that never started
        this.service.send({ type: 'PAUSE' });
      }
    }
    this.service.send({ type: 'TO_LIVE', payload: { baselineTime } });
  }

  public addEvent(rawEvent: eventWithTime | string): void {
    const event = this.config.unpackFn
      ? this.config.unpackFn(rawEvent as string)
      : (rawEvent as eventWithTime);
    if (indicatesTouchDevice(event)) {
      this.mouse.classList.add('touch-device');
    }
    void Promise.resolve().then(() =>
      this.service.send({
        type: 'ADD_EVENT',
        payload: {
          event,
          applyPastEventSynchronously: this.config.liveMode,
        },
      }),
    );
  }

  public enableInteract(): void {
    this.iframe.setAttribute('scrolling', 'auto');
    this.iframe.style.pointerEvents = 'auto';
  }

  public disableInteract(): void {
    this.iframe.setAttribute('scrolling', 'no');
    this.iframe.style.pointerEvents = 'none';
  }

  /**
   * Empties the replayer's cache and reclaims memory.
   * The replayer will use this cache to speed up the playback.
   */
  public resetCache(): void {
    this.cache = createCache();
  }

  private setupDom() {
    this.wrapper = document.createElement('div');
    this.wrapper.classList.add('replayer-wrapper');
    this.config.root.appendChild(this.wrapper);

    this.mouse = document.createElement('div');
    this.mouse.classList.add('replayer-mouse');
    this.wrapper.appendChild(this.mouse);

    if (this.config.mouseTail !== false) {
      this.mouseTail = document.createElement('canvas');
      this.mouseTail.classList.add('replayer-mouse-tail');
      this.mouseTail.style.display = 'inherit';
      this.wrapper.appendChild(this.mouseTail);
    }

    this.iframe = document.createElement('iframe');
    const attributes = ['allow-same-origin'];
    if (this.config.UNSAFE_replayCanvas) {
      attributes.push('allow-scripts');
    }
    // hide iframe before first meta event
    this.iframe.style.display = 'none';
    this.iframe.setAttribute('sandbox', attributes.join(' '));
    this.disableInteract();
    this.wrapper.appendChild(this.iframe);
    if (this.iframe.contentWindow && this.iframe.contentDocument) {
      smoothscrollPolyfill(
        this.iframe.contentWindow,
        this.iframe.contentDocument,
      );

      polyfill(this.iframe.contentWindow as IWindow);
    }
  }

  private handleResize = (dimension: viewportResizeDimension) => {
    this.iframe.style.display = 'inherit';
    for (const el of [this.mouseTail, this.iframe]) {
      if (!el) {
        continue;
      }
      el.setAttribute('width', String(dimension.width));
      el.setAttribute('height', String(dimension.height));
    }
  };

  // We can't (and shouldn't) call requestFullscreen inside the sandboxed replay
  // iframe, so we emulate it: a marker attribute drives the `[rr_fullscreen]`
  // rule injected via getInjectStyleRules, pinning the element to fill the
  // viewport (already resized to screen size via the recorded resize). The
  // attribute survives `style`-attribute mutations replayed onto the same node,
  // and a full-snapshot rebuild drops it for free.
  private applyFullscreen(payload: unknown) {
    const data = payload as Partial<fullscreenEventPayload> | null;
    if (
      !data ||
      typeof data.id !== 'number' ||
      typeof data.enter !== 'boolean'
    ) {
      return;
    }
    const node = this.mirror.getNode(data.id);
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const el = node as HTMLElement;
    if (data.enter) {
      el.setAttribute('rr_fullscreen', '');
    } else {
      el.removeAttribute('rr_fullscreen');
    }
  }

  private clearFullscreen() {
    this.iframe.contentDocument
      ?.querySelectorAll('[rr_fullscreen]')
      .forEach((el) => el.removeAttribute('rr_fullscreen'));
  }

  private shouldCastInSyncMode = (event: eventWithTime): boolean => {
    switch (event.type) {
      case EventType.DomContentLoaded:
      case EventType.Load:
        return false;
      case EventType.Custom:
        // Fullscreen carries DOM state that must survive scrubbing; other
        // custom events are side-effect-free signals and stay skipped.
        return event.data.tag === FullscreenCustomEventTag;
      default:
        return true;
    }
  };

  // discard buffers a superseded fast-forward accumulated for its Flush that
  // never fired. This pass must repopulate them itself: when it rebuilds from
  // a newer snapshot it never touches the abandoned pass's nodes, so leftover
  // entries (e.g. a stale scroll position) would apply on this pass's Flush.
  private discardStaleFlushBuffers() {
    this.lastScrollMap.clear();
    this.mousePos = null;
    this.touchActive = null;
    this.lastMouseDownEvent = null;
    this.lastSelectionData = null;
    this.constructedStyleMutations = [];
    this.adoptedStyleSheets = [];
  }

  private applyEvents = (
    events: Array<eventWithTime>,
    onApplied: () => void,
  ) => {
    // a later seek/play supersedes any rebuild still in flight
    const generation = ++this.applyGeneration;
    this.seekRebuildInFlight = true;
    this.discardStaleFlushBuffers();
    applyEventsWithYield({
      events: events.filter(this.shouldCastInSyncMode),
      castEvent: (event) => {
        try {
          this.getCastFn(event, true)();
        } catch (error) {
          if (generation === this.applyGeneration) {
            this.seekNeedsFullRebuild = true;
          }
          this.warn('Exception in fast-forward event', error);
        }
      },
      yieldBudgetMs: this.config.seekYieldBudgetMs ?? 0,
      // addTimeout so destroy() cancels any pending continuation
      schedule: (continueApplying) => void this.addTimeout(continueApplying, 0),
      isCancelled: () => generation !== this.applyGeneration,
      onComplete: (completedSynchronously) => {
        this.seekRebuildInFlight = false;
        this.emitter.emit(ReplayerEvents.Flush);
        if (completedSynchronously || this.service.state.matches('playing')) {
          onApplied();
        } else if (this.service.state.matches('paused')) {
          // a PAUSE arrived while the rebuild was yielding. Skip onApplied:
          // it would schedule every future event and start the timer, only
          // for all of it to be discarded while paused (resuming recomputes
          // the schedule from scratch). Just net the timer out to the same
          // state the synchronous path leaves behind (started by PLAY, then
          // cleared by PAUSE): no actions, no raf, offset reset.
          this.timer.clear();
          this.timer.timeOffset = 0;
        }
        // live is unreachable here: startLive() cancels in-flight rebuilds
      },
    });
  };

  private getCastFn = (event: eventWithTime, isSync = false) => {
    let castFn: undefined | (() => void);
    switch (event.type) {
      case EventType.DomContentLoaded:
      case EventType.Load:
        break;
      case EventType.Custom:
        castFn = () => {
          /**
           * emit custom-event and pass the event object.
           *
           * This will add more value to the custom event and allows the client to react for custom-event.
           *
           * Skip the external emit during sync catch-up to preserve existing
           * behaviour; we still apply fullscreen state so scrubbing renders it.
           */
          if (!isSync) {
            this.emitter.emit(ReplayerEvents.CustomEvent, event);
          }
          if (event.data.tag === FullscreenCustomEventTag) {
            this.applyFullscreen(event.data.payload);
          }
        };
        break;
      case EventType.Meta:
        castFn = () =>
          this.emitter.emit(ReplayerEvents.Resize, {
            width: event.data.width,
            height: event.data.height,
          });
        break;
      case EventType.FullSnapshot:
        castFn = () => {
          // Fullscreen is applied imperatively, outside the snapshot/mutation
          // model, so reset it whenever the base snapshot is (re)entered — e.g.
          // scrubbing backward — otherwise the marker leaks past its region.
          this.clearFullscreen();
          if (this.firstFullSnapshot) {
            if (this.firstFullSnapshot === event) {
              // we've already built this exact FullSnapshot when the player was mounted, and haven't built any other FullSnapshot since
              this.firstFullSnapshot = true; // forget as we might need to re-execute this FullSnapshot later e.g. to rebuild after scrubbing
              return;
            }
          } else {
            // Timer (requestAnimationFrame) can be faster than setTimeout(..., 1)
            this.firstFullSnapshot = true;
          }
          this.mediaManager.reset();
          this.styleMirror.reset();
          this.cssomStyles.clear();
          this.pendingAdoptedStyleSheets.clear();
          this.lastAdoptedStyleIds.clear();
          this.adoptedStyleSheetTokens.clear();
          this.rebuildFullSnapshot(event, isSync);
          // 'instant' so the offset is not animated when the page sets scroll-behavior: smooth
          this.iframe.contentWindow?.scrollTo({
            ...event.data.initialOffset,
            behavior: 'instant',
          });
        };
        break;
      case EventType.IncrementalSnapshot:
        castFn = () => {
          this.applyIncremental(event, isSync);
          if (isSync) {
            // do not check skip in sync
            return;
          }
          if (event === this.nextUserInteractionEvent) {
            this.nextUserInteractionEvent = null;
            this.backToNormal();
          }
          if (this.config.skipInactive && !this.nextUserInteractionEvent) {
            for (const _event of this.service.state.context.events) {
              if (_event.timestamp <= event.timestamp) {
                continue;
              }
              if (this.isUserInteraction(_event)) {
                if (
                  _event.delay! - event.delay! >
                  this.config.inactivePeriodThreshold *
                    this.speedService.state.context.timer.speed
                ) {
                  this.nextUserInteractionEvent = _event;
                }
                break;
              }
            }
            if (this.nextUserInteractionEvent) {
              const skipTime =
                this.nextUserInteractionEvent.delay! - event.delay!;
              const payload = {
                speed: Math.min(
                  Math.round(skipTime / SKIP_TIME_INTERVAL),
                  this.config.maxSpeed,
                ),
              };
              this.speedService.send({ type: 'FAST_FORWARD', payload });
              this.emitter.emit(ReplayerEvents.SkipStart, payload);
            }
          }
        };
        break;
      default:
    }
    const wrappedCastFn = () => {
      if (castFn) {
        castFn();
      }

      for (const plugin of this.config.plugins || []) {
        if (plugin.handler) plugin.handler(event, isSync, { replayer: this });
      }

      this.service.send({ type: 'CAST_EVENT', payload: { event } });

      // events are kept sorted by timestamp, check if this is the last event
      const last_index = this.service.state.context.events.length - 1;
      if (
        !this.config.liveMode &&
        event === this.service.state.context.events[last_index]
      ) {
        const generationAtCast = this.applyGeneration;
        const finish = () => {
          if (generationAtCast !== this.applyGeneration) {
            // a newer seek owns playback now
            return;
          }
          if (this.seekRebuildInFlight) {
            // the chunked rebuild that cast this event is still applying;
            // Finish must not fire before the frame is fully built
            this.addTimeout(finish, 50);
            return;
          }
          if (last_index < this.service.state.context.events.length - 1) {
            // more events have been added since the setTimeout
            return;
          }
          this.backToNormal();
          this.service.send('END');
          this.emitter.emit(ReplayerEvents.Finish);
        };
        let finish_buffer = 50; // allow for checking whether new events aren't just about to be loaded in
        if (
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.MouseMove
        ) {
          const firstOffset = firstPositionTimeOffset(event.data);
          if (firstOffset !== undefined) {
            // extend finish event if the last event is a mouse move so that the timer isn't stopped by the service before checking the last event
            finish_buffer += Math.max(0, -firstOffset);
          }
        }
        setTimeout(finish, finish_buffer);
      }

      this.emitter.emit(ReplayerEvents.EventCast, event);
    };
    return wrappedCastFn;
  };

  private rebuildFullSnapshot(
    event: fullSnapshotEvent & { timestamp: number },
    isSync = false,
  ) {
    if (!this.iframe.contentDocument) {
      return this.warn('Looks like your replayer has been destroyed.');
    }
    if (Object.keys(this.legacy_missingNodeRetryMap).length) {
      this.warn(
        'Found unresolved missing node map',
        this.legacy_missingNodeRetryMap,
      );
    }
    this.legacy_missingNodeRetryMap = {};
    const collectedIframes: AppendedIframe[] = [];
    const collectedDialogs = new Set<HTMLDialogElement>();
    const afterAppend = (builtNode: Node, id: number) => {
      if (builtNode.nodeName === 'DIALOG')
        collectedDialogs.add(builtNode as HTMLDialogElement);
      this.collectIframeAndAttachDocument(collectedIframes, builtNode);
      if (this.mediaManager.isSupportedMediaElement(builtNode)) {
        const { events } = this.service.state.context;
        this.mediaManager.addMediaElements(
          builtNode,
          event.timestamp - events[0].timestamp,
          this.mirror,
        );
      }
      for (const plugin of this.config.plugins || []) {
        if (plugin.onBuild)
          plugin.onBuild(builtNode, {
            id,
            replayer: this,
          });
      }
    };

    /**
     * Normally rebuilding full snapshot should not be under virtual dom environment.
     * But if the order of data events has some issues, it might be possible.
     * Adding this check to avoid any potential issues.
     */
    if (this.usingVirtualDom) {
      this.virtualDom.destroyTree();
      this.usingVirtualDom = false;
    }

    this.mirror.reset();
    this.attachedIframeDocuments.clear();
    this.keptIframeDocuments.clear();
    this.lastIframeAttaches.clear();
    rebuild(event.data.node, {
      doc: this.iframe.contentDocument,
      afterAppend,
      cache: this.cache,
      mirror: this.mirror,
    });
    afterAppend(this.iframe.contentDocument, event.data.node.id);

    for (const { mutationInQueue, builtNode } of collectedIframes) {
      // out of the queue first, so an iframe built by this attach cannot take
      // the same document again
      this.newDocumentQueue = this.newDocumentQueue.filter(
        (m) => m !== mutationInQueue,
      );
      this.attachDocumentToIframe(mutationInQueue, builtNode);
    }
    const { documentElement, head } = this.iframe.contentDocument;
    this.insertStyleRules(documentElement, head);
    collectedDialogs.forEach((d) => applyDialogToTopLevel(d));
    if (!this.service.state.matches('playing')) {
      this.iframe.contentDocument
        .getElementsByTagName('html')[0]
        .classList.add('rrweb-paused');
    }
    this.emitter.emit(ReplayerEvents.FullsnapshotRebuilded, event);
    if (!isSync) {
      this.waitForStylesheetLoad();
    }
    if (this.config.UNSAFE_replayCanvas) {
      void this.preloadAllImages();
    }
  }

  private insertStyleRules(
    documentElement: HTMLElement | RRElement,
    head: HTMLHeadElement | RRElement,
  ) {
    const injectStylesRules = getInjectStyleRules(
      this.config.blockClass,
    ).concat(this.config.insertStyleRules);
    if (this.config.pauseAnimation) {
      injectStylesRules.push(
        'html.rrweb-paused *, html.rrweb-paused *:before, html.rrweb-paused *:after { animation-play-state: paused !important; }',
      );
    }
    if (this.usingVirtualDom) {
      const styleEl = this.virtualDom.createElement('style');
      this.virtualDom.mirror.add(
        styleEl,
        getDefaultSN(styleEl, this.virtualDom.unserializedId),
      );
      (documentElement as RRElement).insertBefore(styleEl, head as RRElement);
      styleEl.rules.push({
        source: IncrementalSource.StyleSheetRule,
        adds: injectStylesRules.map((cssText, index) => ({
          rule: cssText,
          index,
        })),
      });
    } else {
      const styleEl = document.createElement('style');
      (documentElement as HTMLElement).insertBefore(
        styleEl,
        head as HTMLHeadElement,
      );
      for (let idx = 0; idx < injectStylesRules.length; idx++) {
        styleEl.sheet?.insertRule(injectStylesRules[idx], idx);
      }
    }
  }

  private attachDocumentToIframe(
    mutation: addedNodeMutation,
    iframeEl: HTMLIFrameElement | RRIFrameElement,
  ) {
    // Recorded content is untrusted. A document that holds the iframe it is
    // queued for, directly or through the documents inside it, would be
    // attached into itself without end.
    if (this.attachingDocumentIds.has(mutation.node.id)) {
      this.warn(
        'Skipping an iframe document that is attached inside itself',
        mutation,
      );
      return;
    }
    this.attachingDocumentIds.add(mutation.node.id);
    try {
      this.buildDocumentInIframe(mutation, iframeEl);
    } finally {
      this.attachingDocumentIds.delete(mutation.node.id);
    }
  }

  private buildDocumentInIframe(
    mutation: addedNodeMutation,
    iframeEl: HTMLIFrameElement | RRIFrameElement,
  ) {
    const mirror: RRDOMMirror | Mirror = this.usingVirtualDom
      ? this.virtualDom.mirror
      : this.mirror;
    type TNode = typeof mirror extends Mirror ? Node : RRNode;
    type TMirror = typeof mirror extends Mirror ? Mirror : RRDOMMirror;

    // The recorder can send the same copy of a document more than once. The
    // document is already built from it and nothing has changed it since, so
    // building it again would only repeat the work.
    const last = this.lastIframeAttaches.get(mutation.parentId);
    if (
      last &&
      last.iframeEl === iframeEl &&
      (mirror as TMirror).has(mutation.node.id) &&
      isSameSerializedTree(last.mutation.node, mutation.node)
    ) {
      return;
    }

    // The recorder can attach a document that was attached before, for example
    // again after a full snapshot. The new content replaces the old, so the old
    // nodes leave the mirror first. Otherwise the build takes each one as
    // already built and the iframe keeps the old content.
    const previousDocument = (mirror as TMirror).getNode(mutation.node.id);
    let keptDocuments: addedNodeMutation[] = [];
    if (previousDocument) {
      // Replacing the document empties the iframes inside it. The recorder does
      // not send every one of their documents again, so they wait in the queue
      // for the iframe elements that the new content builds. A document that is
      // itself being put back has its inner documents in the queue already.
      if (!this.keptIframeDocuments.has(mutation)) {
        keptDocuments = this.documentsAttachedInside(mutation, mirror);
        keptDocuments.forEach((kept) => this.keptIframeDocuments.add(kept));
        this.newDocumentQueue.push(...keptDocuments);
      }
      (mirror as TMirror).removeNodeFromMap(
        previousDocument as unknown as TNode,
      );
    }
    this.attachedIframeDocuments.set(mutation.parentId, mutation);
    try {
      this.buildAttachedDocument(mutation, iframeEl, mirror);
    } finally {
      // A kept document whose iframe the new content no longer has must not
      // attach to an iframe that takes the same id later.
      if (keptDocuments.length) {
        const kept = new Set(keptDocuments);
        this.newDocumentQueue = this.newDocumentQueue.filter(
          (m) => !kept.has(m),
        );
        keptDocuments.forEach((m) => this.keptIframeDocuments.delete(m));
      }
    }
    // set last, after the documents of the iframes inside have been attached
    this.lastIframeAttaches.set(mutation.parentId, { mutation, iframeEl });
  }

  private buildAttachedDocument(
    mutation: addedNodeMutation,
    iframeEl: HTMLIFrameElement | RRIFrameElement,
    mirror: RRDOMMirror | Mirror,
  ) {
    type TNode = typeof mirror extends Mirror ? Node : RRNode;
    type TMirror = typeof mirror extends Mirror ? Mirror : RRDOMMirror;

    const collectedIframes: AppendedIframe[] = [];
    const collectedDialogs = new Set<HTMLDialogElement>();
    const afterAppend = (builtNode: Node, id: number) => {
      if (builtNode.nodeName === 'DIALOG')
        collectedDialogs.add(builtNode as HTMLDialogElement);
      this.collectIframeAndAttachDocument(
        collectedIframes,
        builtNode,
        mirror as Mirror,
      );
      const sn = (mirror as TMirror).getMeta(builtNode as unknown as TNode);
      if (
        sn?.type === NodeType.Element &&
        sn?.tagName.toUpperCase() === 'HTML'
      ) {
        const { documentElement, head } = iframeEl.contentDocument!;
        this.insertStyleRules(
          documentElement as HTMLElement | RRElement,
          head as HTMLElement | RRElement,
        );
      }

      // Skip the plugin onBuild callback in the virtual dom mode
      if (this.usingVirtualDom) return;
      for (const plugin of this.config.plugins || []) {
        if (plugin.onBuild)
          plugin.onBuild(builtNode, {
            id,
            replayer: this,
          });
      }
    };

    buildNodeWithSN(mutation.node, {
      doc: iframeEl.contentDocument! as Document,
      mirror: mirror as Mirror,
      hackCss: true,
      skipChild: false,
      afterAppend,
      cache: this.cache,
    });
    afterAppend(iframeEl.contentDocument! as Document, mutation.node.id);

    for (const { mutationInQueue, builtNode } of collectedIframes) {
      // out of the queue first, so an iframe built by this attach cannot take
      // the same document again
      this.newDocumentQueue = this.newDocumentQueue.filter(
        (m) => m !== mutationInQueue,
      );
      this.attachDocumentToIframe(mutationInQueue, builtNode);
    }

    collectedDialogs.forEach((d) => applyDialogToTopLevel(d));
  }

  /**
   * The documents attached to the iframes inside the document that `attached`
   * replaces, at any depth, with each one after the document that holds its
   * iframe.
   */
  private documentsAttachedInside(
    attached: addedNodeMutation,
    mirror: RRDOMMirror | Mirror,
  ): addedNodeMutation[] {
    // the attached documents, by the id of the document that holds their iframe
    const byHoldingDocument = new Map<number, addedNodeMutation[]>();
    this.attachedIframeDocuments.forEach((nested, iframeId) => {
      if (iframeId === attached.parentId) return;
      const iframe = (mirror as Mirror).getNode(iframeId);
      const rootId = iframe && (mirror as Mirror).getMeta(iframe)?.rootId;
      if (rootId === undefined || rootId === null) return;
      const held = byHoldingDocument.get(rootId);
      if (held) held.push(nested);
      else byHoldingDocument.set(rootId, [nested]);
    });

    const inside: addedNodeMutation[] = [];
    const seen = new Set([attached.node.id]);
    const pending = [attached.node.id];
    for (let i = 0; i < pending.length; i++) {
      for (const nested of byHoldingDocument.get(pending[i]) ?? []) {
        if (seen.has(nested.node.id)) continue;
        seen.add(nested.node.id);
        pending.push(nested.node.id);
        inside.push(nested);
      }
    }
    return inside;
  }

  private collectIframeAndAttachDocument(
    collected: AppendedIframe[],
    builtNode: Node,
    // the virtual DOM's mirror while a document is built into the virtual DOM
    mirror: Mirror = this.mirror,
  ) {
    if (isSerializedIframe(builtNode, mirror)) {
      const mutationInQueue = this.newDocumentQueue.find(
        (m) => m.parentId === mirror.getId(builtNode),
      );
      if (mutationInQueue) {
        collected.push({
          mutationInQueue,
          builtNode: builtNode as HTMLIFrameElement,
        });
      }
    }
  }

  /**
   * pause when loading style sheet, resume when loaded all timeout exceed
   */
  private waitForStylesheetLoad() {
    const head = this.iframe.contentDocument?.head;
    if (head) {
      const unloadSheets: Set<HTMLLinkElement> = new Set();
      let timer: ReturnType<typeof setTimeout> | -1;
      let beforeLoadState = this.service.state;
      const stateHandler = () => {
        beforeLoadState = this.service.state;
      };
      this.emitter.on(ReplayerEvents.Start, stateHandler);
      this.emitter.on(ReplayerEvents.Pause, stateHandler);
      const unsubscribe = () => {
        this.emitter.off(ReplayerEvents.Start, stateHandler);
        this.emitter.off(ReplayerEvents.Pause, stateHandler);
      };
      head
        .querySelectorAll('link[rel="stylesheet"]')
        .forEach((css: HTMLLinkElement) => {
          if (!css.sheet) {
            unloadSheets.add(css);
            css.addEventListener('load', () => {
              unloadSheets.delete(css);
              // all loaded and timer not released yet
              if (unloadSheets.size === 0 && timer !== -1) {
                if (beforeLoadState.matches('playing')) {
                  this.play(this.getCurrentTime());
                }
                this.emitter.emit(ReplayerEvents.LoadStylesheetEnd);
                if (timer) {
                  clearTimeout(timer);
                }
                unsubscribe();
              }
            });
          }
        });

      if (unloadSheets.size > 0) {
        // find some unload sheets after iterate
        this.service.send({ type: 'PAUSE' });
        this.emitter.emit(ReplayerEvents.LoadStylesheetStart);
        timer = setTimeout(() => {
          if (beforeLoadState.matches('playing')) {
            this.play(this.getCurrentTime());
          }
          // mark timer was called
          timer = -1;
          unsubscribe();
        }, this.config.loadTimeout);
      }
    }
  }

  /**
   * pause when there are some canvas drawImage args need to be loaded
   */
  private async preloadAllImages(): Promise<void[]> {
    const promises: Promise<void>[] = [];
    for (const event of this.service.state.context.events) {
      if (
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.CanvasMutation
      ) {
        promises.push(
          this.deserializeAndPreloadCanvasEvents(event.data, event),
        );
        const commands =
          'commands' in event.data ? event.data.commands : [event.data];
        // A malformed event must not stop the sweep before later events.
        // Playback reports it when it applies the event.
        if (Array.isArray(commands)) {
          commands.forEach((c) => {
            this.preloadImages(c, event);
          });
        }
      }
    }
    return Promise.all(promises);
  }

  private preloadImages(data: canvasMutationCommand, event: eventWithTime) {
    if (
      data?.property === 'drawImage' &&
      Array.isArray(data.args) &&
      typeof data.args[0] === 'string' &&
      !this.imageMap.has(event)
    ) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const imgd = ctx?.createImageData(canvas.width, canvas.height);
      ctx?.putImageData(imgd!, 0, 0);
    }
  }
  private async deserializeAndPreloadCanvasEvents(
    data: canvasMutationData,
    event: eventWithTime,
  ) {
    // A snapshot rebuild starts a new sweep while an earlier one can still be
    // decoding this event.
    if (
      this.canvasEventMap.has(event) ||
      this.canvasEventsPreloading.has(event)
    ) {
      return;
    }
    const status: CanvasPreloadStatus = {
      isUnchanged: true,
      decodeBitmap: (decode) => this.preloadBitmap(decode, preloaded),
    };
    const preloaded: PreloadedBitmaps = { bitmaps: [], isReleased: false };
    this.canvasEventsPreloading.set(event, preloaded);
    // An event with an unsupported argument stays out of canvasEventMap.
    // Playback decodes it again and reports the failure through
    // warnCanvasMutationFailed, so the preload does not reject unhandled.
    try {
      const commands = 'commands' in data ? data.commands : [data];
      const api = canvasApiFor(data.type);
      // Playback gives a setter its recorded value and reports a method that
      // is not part of the canvas API, so neither is decoded here. Decoding
      // can load an image, which a rejected command must not do.
      const isDecoded = commands.map(
        (c) => !c.setter && isCanvasApiMember(api, c.property, 'method'),
      );
      const recorded = commands.map((c, index) =>
        isDecoded[index] ? c.args : [],
      );
      const decode = (argLists: unknown[][]) =>
        deserializeArgLists(
          this.imageMap,
          null,
          argLists,
          status,
          undefined,
          this.canvasWork,
        );
      // Playback rejects the commands of a 2D event together, and each
      // command of a WebGL event alone. Image loads follow the same groups.
      const argLists =
        api === '2d'
          ? await decode(recorded)
          : (await Promise.all(recorded.map((args) => decode([args])))).map(
              ([args]) => args,
            );
      // An event with a bitmap left as recorded decodes during playback.
      if (preloaded.isReleased) {
        return;
      } else if (status.isUnchanged || status.skippedBitmap) {
        this.releasePreloadedBitmaps(preloaded);
      } else if ('commands' in data) {
        this.canvasEventMap.set(event, {
          ...data,
          commands: data.commands.map((c, index) =>
            isDecoded[index] ? { ...c, args: argLists[index] } : c,
          ),
        });
      } else {
        this.canvasEventMap.set(event, { ...data, args: argLists[0] });
      }
    } catch {
      this.releasePreloadedBitmaps(preloaded);
    } finally {
      if (this.canvasEventsPreloading.get(event) === preloaded) {
        this.canvasEventsPreloading.delete(event);
      }
    }
  }

  // Decoded bitmaps stay in canvasEventMap until the replayer is destroyed,
  // and a decoded frame is far larger than the event that carries it. So the
  // sweep decodes a few bitmaps at a time and stops at a pixel budget.
  private async preloadBitmap(
    decode: () => Promise<ImageBitmap>,
    preloaded: PreloadedBitmaps,
  ): Promise<ImageBitmap | undefined> {
    while (
      this.bitmapPreloads >= MAX_CONCURRENT_BITMAP_PRELOADS &&
      !this.isBitmapBudgetSpent()
    ) {
      await new Promise<void>((resolve) =>
        this.bitmapPreloadWaiters.push(resolve),
      );
    }
    if (this.isBitmapBudgetSpent() || preloaded.isReleased) {
      // This bitmap leaves its place to the next one that waits.
      this.wakeBitmapPreload();
      return undefined;
    }
    this.bitmapPreloads++;
    try {
      const bitmap = await decode();
      const pixels = bitmap.width * bitmap.height;
      // The event was dropped while this bitmap decoded.
      if (preloaded.isReleased) {
        bitmap.close();
        return undefined;
      }
      if (this.preloadedBitmapPixels + pixels > MAX_PRELOADED_BITMAP_PIXELS) {
        bitmap.close();
        this.unfitBitmapPixels = Math.min(
          this.unfitBitmapPixels || pixels,
          pixels,
        );
        // The message carries no event, because an event holds frame data.
        if (!this.hasWarnedOfBitmapBudget) {
          this.hasWarnedOfBitmapBudget = true;
          this.warn('Canvas preload reached its bitmap budget');
        }
        return undefined;
      }
      this.preloadedBitmapPixels += pixels;
      preloaded.bitmaps.push(bitmap);
      return bitmap;
    } finally {
      this.bitmapPreloads--;
      this.wakeBitmapPreload();
    }
  }

  // Bitmaps are skipped while the smallest one that did not fit still does
  // not fit. Space that a dropped event gives back opens the budget again.
  private isBitmapBudgetSpent(): boolean {
    return (
      this.unfitBitmapPixels > 0 &&
      this.preloadedBitmapPixels + this.unfitBitmapPixels >
        MAX_PRELOADED_BITMAP_PIXELS
    );
  }

  // Waiters leave by index, because a long recording queues one for each
  // bitmap and removing each from the front of the list would copy the rest.
  private wakeBitmapPreload(): void {
    const wake = this.bitmapPreloadWaiters[this.nextBitmapPreloadWaiter];
    if (!wake) return;
    this.nextBitmapPreloadWaiter++;
    if (this.nextBitmapPreloadWaiter === this.bitmapPreloadWaiters.length) {
      this.bitmapPreloadWaiters = [];
      this.nextBitmapPreloadWaiter = 0;
    }
    wake();
  }

  private releasePreloadedBitmaps(preloaded: PreloadedBitmaps): void {
    preloaded.isReleased = true;
    for (const bitmap of preloaded.bitmaps) {
      this.preloadedBitmapPixels -= bitmap.width * bitmap.height;
      bitmap.close();
    }
    preloaded.bitmaps = [];
  }

  private applyIncremental(
    e: incrementalSnapshotEvent & { timestamp: number; delay?: number },
    isSync: boolean,
  ) {
    const { data: d } = e;
    // the player can be torn down while events are still queued: no document
    // is left to apply them to, and Firefox turns its nodes into dead wrappers
    // that throw on any access
    if (!this.iframe.contentDocument) {
      return;
    }
    // An attach compares itself with the one before it, and the recorder sends
    // a document's adopted stylesheets after each attach. Any other event can
    // change the document, so the next attach has to build it again.
    const keepsLastIframeAttaches =
      d.source === IncrementalSource.AdoptedStyleSheet ||
      (d.source === IncrementalSource.Mutation && d.isAttachIframe === true);
    if (!keepsLastIframeAttaches) this.lastIframeAttaches.clear();
    switch (d.source) {
      case IncrementalSource.Mutation: {
        try {
          this.applyMutation(d, isSync);
        } catch (error) {
          this.warn(`Exception in mutation ${error.message || error}`, d);
        }
        break;
      }
      case IncrementalSource.Drag:
      case IncrementalSource.TouchMove:
      case IncrementalSource.MouseMove:
        // recordings reach the player with a malformed `positions`; skip the
        // event rather than let it end playback (`addDelay` guards it too)
        if (!Array.isArray(d.positions) || !d.positions.length) {
          break;
        }
        if (isSync) {
          const lastPosition = d.positions[d.positions.length - 1];
          this.mousePos = {
            x: lastPosition.x,
            y: lastPosition.y,
            id: lastPosition.id,
            debugData: d,
          };
        } else {
          d.positions.forEach((p) => {
            const timeOffset = positionTimeOffset(p);
            // a position with no usable offset would schedule a NaN delay: the
            // timer never satisfies it, so it stalls at the head of the queue
            if (timeOffset === undefined) {
              return;
            }
            const action = {
              doAction: () => {
                this.moveAndHover(p.x, p.y, p.id, isSync, d);
              },
              delay:
                timeOffset +
                e.timestamp -
                this.service.state.context.baselineTime,
            };
            this.timer.addAction(action);
          });
          // add a dummy action to keep timer alive
          this.timer.addAction({
            doAction() {
              //
            },
            delay: e.delay! - (firstPositionTimeOffset(d) ?? 0),
          });
        }
        break;
      case IncrementalSource.MouseInteraction: {
        /**
         * Same as the situation of missing input target.
         */
        if (d.id === -1) {
          break;
        }
        const event = new Event(toLowerCase(MouseInteractions[d.type]));
        const target = this.mirror.getNode(d.id);
        if (!target) {
          return this.debugNodeNotFound(d, d.id);
        }
        this.emitter.emit(ReplayerEvents.MouseInteraction, {
          type: d.type,
          target,
        });
        const { triggerFocus } = this.config;
        switch (d.type) {
          case MouseInteractions.Blur:
            if ('blur' in (target as HTMLElement)) {
              (target as HTMLElement).blur();
            }
            break;
          case MouseInteractions.Focus:
            if (triggerFocus && (target as HTMLElement).focus) {
              (target as HTMLElement).focus({
                preventScroll: true,
              });
            }
            break;
          case MouseInteractions.Click:
          case MouseInteractions.TouchStart:
          case MouseInteractions.TouchEnd:
          case MouseInteractions.MouseDown:
          case MouseInteractions.MouseUp:
            if (isSync) {
              if (d.type === MouseInteractions.TouchStart) {
                this.touchActive = true;
              } else if (d.type === MouseInteractions.TouchEnd) {
                this.touchActive = false;
              }
              if (d.type === MouseInteractions.MouseDown) {
                this.lastMouseDownEvent = [target, event];
              } else if (d.type === MouseInteractions.MouseUp) {
                this.lastMouseDownEvent = null;
              }
              this.mousePos = {
                x: d.x || 0,
                y: d.y || 0,
                id: d.id,
                debugData: d,
              };
            } else {
              if (d.type === MouseInteractions.TouchStart) {
                // don't draw a trail as user has lifted finger and is placing at a new point
                this.tailPositions.length = 0;
              }
              this.moveAndHover(d.x || 0, d.y || 0, d.id, isSync, d);
              if (d.type === MouseInteractions.Click) {
                /*
                 * don't want target.click() here as could trigger an iframe navigation
                 * instead any effects of the click should already be covered by mutations
                 */
                /*
                 * removing .active, forcing a reflow and adding .active again restarts
                 * the 'click' css animation in styles/style.css for every click
                 */
                this.mouse.classList.remove('active');
                forceReflow(this.mouse);
                this.mouse.classList.add('active');
              } else if (d.type === MouseInteractions.TouchStart) {
                forceReflow(this.mouse); // needed for the position update of moveAndHover to apply without the .touch-active transition
                this.mouse.classList.add('touch-active');
              } else if (d.type === MouseInteractions.TouchEnd) {
                this.mouse.classList.remove('touch-active');
              } else {
                // for MouseDown & MouseUp also invoke default behavior
                target.dispatchEvent(event);
              }
            }
            break;
          case MouseInteractions.TouchCancel:
            if (isSync) {
              this.touchActive = false;
            } else {
              this.mouse.classList.remove('touch-active');
            }
            break;
          default:
            target.dispatchEvent(event);
        }
        break;
      }
      case IncrementalSource.Scroll: {
        /**
         * Same as the situation of missing input target.
         */
        if (d.id === -1) {
          break;
        }
        // Recorded for the flush-stage re-apply (covers both fast-forward paths).
        if (isSync) {
          this.lastScrollMap.set(d.id, d);
        }
        if (this.usingVirtualDom) {
          const target = this.virtualDom.mirror.getNode(d.id) as RRElement;
          if (!target) {
            return this.debugNodeNotFound(d, d.id);
          }
          target.scrollData = d;
          break;
        }
        // Use isSync rather than this.usingVirtualDom because not every fast-forward process uses virtual dom optimization.
        this.applyScroll(d, isSync);
        break;
      }
      case IncrementalSource.ViewportResize:
        this.emitter.emit(ReplayerEvents.Resize, {
          width: d.width,
          height: d.height,
        });
        break;
      case IncrementalSource.Input: {
        /**
         * Input event on an unserialized node usually means the event
         * was synchrony triggered programmatically after the node was
         * created. This means there was not an user observable interaction
         * and we do not need to replay it.
         */
        if (d.id === -1) {
          break;
        }
        if (this.usingVirtualDom) {
          const target = this.virtualDom.mirror.getNode(d.id) as RRElement;
          if (!target) {
            return this.debugNodeNotFound(d, d.id);
          }
          target.inputData = d;
          break;
        }
        this.applyInput(d);
        break;
      }
      case IncrementalSource.MediaInteraction: {
        const target = this.usingVirtualDom
          ? this.virtualDom.mirror.getNode(d.id)
          : this.mirror.getNode(d.id);
        if (!target) {
          return this.debugNodeNotFound(d, d.id);
        }
        const mediaEl = target as HTMLMediaElement | RRMediaElement;
        const { events } = this.service.state.context;

        this.mediaManager.mediaMutation({
          target: mediaEl,
          timeOffset: e.timestamp - events[0].timestamp,
          mutation: d,
        });

        break;
      }
      case IncrementalSource.StyleSheetRule:
      case IncrementalSource.StyleDeclaration: {
        if (this.usingVirtualDom) {
          if (d.styleId) this.constructedStyleMutations.push(d);
          else if (d.id)
            (
              this.virtualDom.mirror.getNode(d.id) as RRStyleElement | null
            )?.rules.push(d);
        } else this.applyStyleSheetMutation(d);
        break;
      }
      case IncrementalSource.CanvasMutation: {
        if (!this.config.UNSAFE_replayCanvas) {
          return;
        }
        if (this.usingVirtualDom) {
          const target = this.virtualDom.mirror.getNode(
            d.id,
          ) as RRCanvasElement;
          if (!target) {
            return this.debugNodeNotFound(d, d.id);
          }
          target.canvasMutations.push({
            event: e as canvasEventWithTime,
            mutation: d,
          });
        } else {
          const target = this.mirror.getNode(d.id);
          if (!target) {
            return this.debugNodeNotFound(d, d.id);
          }
          void canvasMutation({
            event: e,
            mutation: d,
            target: target as HTMLCanvasElement,
            imageMap: this.imageMap,
            canvasEventMap: this.canvasEventMap,
            errorHandler: this.warnCanvasMutationFailed.bind(this),
            work: this.canvasWork,
          });
        }
        break;
      }
      case IncrementalSource.Font: {
        const iframeWindow = this.iframe.contentWindow as IWindow | null;
        if (!iframeWindow) {
          break;
        }
        try {
          // A FontFace fetches its source under the CSP of the realm that
          // built it. Built in the embedding page's realm, the recorded font
          // would be judged by that page's policy instead of the iframe's.
          const fontFace = new iframeWindow.FontFace(
            d.family,
            d.buffer
              ? new Uint8Array(JSON.parse(d.fontSource) as Iterable<number>)
              : d.fontSource,
            d.descriptors,
          );
          this.iframe.contentDocument?.fonts.add(fontFace);
        } catch (error) {
          this.warn(error);
        }
        break;
      }
      case IncrementalSource.Selection: {
        if (isSync) {
          this.lastSelectionData = d;
          break;
        }
        this.applySelection(d);
        break;
      }
      case IncrementalSource.AdoptedStyleSheet: {
        if (this.usingVirtualDom) this.adoptedStyleSheets.push(d);
        else this.applyAdoptedStyleSheet(d);
        break;
      }
      default:
    }
  }

  /**
   * When a mutation carries a huge number of adds, detach the subtree they
   * land in so the adds run against a detached DOM, and return what is
   * needed to reattach it. Returns null when the batch is small or cannot
   * be applied detached; the caller then uses the normal live-DOM path.
   */
  private detachRootForLargeAddBatch(
    d: mutationData,
    mirror: Mirror | RRDOMMirror,
  ): {
    node: Node;
    parent: Node;
    nextSibling: Node | null;
    styleRules: DetachedStyleRules[];
  } | null {
    if (this.usingVirtualDom) return null;
    if (d.adds.length < DETACH_ADDS_THRESHOLD) return null;
    // Not on the virtual dom path, so this is the real-DOM mirror.
    const realMirror = mirror as Mirror;
    const rootId = d.adds[0].parentId;
    const root = realMirror.getNode(rootId);
    if (!root || root.nodeType !== Node.ELEMENT_NODE || !root.parentNode) {
      return null;
    }
    const node = root;
    // Detaching the <html> element would tear down the document itself.
    if (node.ownerDocument?.documentElement === node) return null;
    const parent = node.parentNode as Node;
    const parentId = realMirror.getId(parent);
    for (const add of d.adds) {
      // Iframes and documents must attach against a live contentDocument.
      if (
        add.node.type === NodeType.Document ||
        (add.node.type === NodeType.Element &&
          toLowerCase(add.node.tagName) === 'iframe')
      ) {
        return null;
      }
      // An add positioned relative to the detached root, or into its
      // parent, would resolve its siblings against the detached state and
      // land out of order once the root reattaches.
      if (
        add.parentId === parentId ||
        add.previousId === rootId ||
        add.nextId === rootId
      ) {
        return null;
      }
    }
    const styleRules = captureStyleRules(node, this.cssomStyles);
    const nextSibling = node.nextSibling;
    parent.removeChild(node);
    return { node, parent, nextSibling, styleRules };
  }

  /**
   * Apply the mutation to the virtual dom or the real dom.
   * @param d - The mutation data.
   * @param isSync - Whether the mutation should be applied synchronously (while fast-forwarding).
   */
  private applyMutation(d: mutationData, isSync: boolean) {
    // Only apply virtual dom optimization if the fast-forward process has node mutation. Because the cost of creating a virtual dom tree and executing the diff algorithm is usually higher than directly applying other kind of events.
    if (this.config.useVirtualDom && !this.usingVirtualDom && isSync) {
      this.usingVirtualDom = true;
      buildFromDom(this.iframe.contentDocument!, this.mirror, this.virtualDom);
      // If these legacy missing nodes haven't been resolved, they should be converted to virtual nodes.
      if (Object.keys(this.legacy_missingNodeRetryMap).length) {
        for (const key in this.legacy_missingNodeRetryMap) {
          try {
            const value = this.legacy_missingNodeRetryMap[key];
            const virtualNode = buildFromNode(
              value.node as Node,
              this.virtualDom,
              this.mirror,
            );
            if (virtualNode) value.node = virtualNode;
          } catch (error) {
            this.warn(error);
          }
        }
      }
    }
    const mirror = this.usingVirtualDom ? this.virtualDom.mirror : this.mirror;
    type TNode = typeof mirror extends Mirror ? Node : RRNode;
    const selectsToRestore = new Set<Node>();
    const queueSelectRestore = (parent: Node | RRNode) => {
      if (this.usingVirtualDom) return;
      const select = parent.nodeName === 'OPTGROUP' ? parent.parentNode : parent;
      if (select?.nodeName === 'SELECT') selectsToRestore.add(select as Node);
    };

    // filter into a local copy — never mutate the event data itself, as the
    // caller's events array must stay intact for later seeks (a rebuild from
    // an event whose removes were dropped renders accumulated stale nodes)
    const validRemoves = d.removes.filter((mutation) => {
      // warn of absence from mirror before we start applying each removal
      // as earlier removals could remove a tree that includes a later removal
      if (!mirror.getNode(mutation.id)) {
        this.warnNodeNotFound(d, mutation.id);
        return false;
      }
      return true;
    });
    validRemoves.forEach((mutation) => {
      const target = mirror.getNode(mutation.id);
      if (!target) {
        // no need to warn here, an ancestor may have already been removed
        return;
      }
      let parent: Node | null | ShadowRoot | RRNode = mirror.getNode(
        mutation.parentId,
      );
      if (!parent) {
        return this.warnNodeNotFound(d, mutation.parentId);
      }
      if (mutation.isShadow && hasShadowRoot(parent as Node)) {
        parent = (parent as Element | RRElement).shadowRoot;
      }
      // target may be removed with its parents before
      mirror.removeNodeFromMap(target as Node & RRNode);
      if (!parent) return;
      if (parent !== target.parentNode) {
        return this.warn(
          canContainChildren(parent)
            ? 'parent mismatch, cannot be used to remove node in mutation'
            : 'invalid parent, cannot be used to remove node in mutation',
          parent,
          target,
          d,
        );
      }
      parent.removeChild(target as Node & RRNode);
      queueSelectRestore(parent);
      /**
       * https://github.com/rrweb-io/rrweb/pull/887
       * Remove any virtual style rules for stylesheets if a child text node is removed.
       */
      if (
        this.usingVirtualDom &&
        target.nodeName === '#text' &&
        parent.nodeName === 'STYLE' &&
        (parent as RRStyleElement).rules?.length > 0
      )
        (parent as RRStyleElement).rules = [];
    });

    const legacy_missingNodeMap: missingNodeMap = {
      ...this.legacy_missingNodeRetryMap,
    };
    const queue: addedNodeMutation[] = [];
    /**
     * A dialog appended while its subtree is detached (the large-add-batch
     * path below) cannot show(): applyDialogToTopLevel needs a connected
     * node. Hold such dialogs here and apply them after the reattach.
     */
    const pendingDialogs: Node[] = [];

    const appendNode = (mutation: addedNodeMutation) => {
      if (!this.iframe.contentDocument) {
        return this.warn('Looks like your replayer has been destroyed.');
      }
      let parent: Node | null | ShadowRoot | RRNode = mirror.getNode(
        mutation.parentId,
      );
      if (!parent) {
        if (mutation.node.type === NodeType.Document) {
          // is newly added document, maybe the document node of an iframe
          return this.newDocumentQueue.push(mutation);
        }
        // Only re-queue if the parent id is actually in the current batch of adds
        // This prevents infinite loops when parentId will never be available
        const parentIdInCurrentBatch = d.adds.some(
          (add) => add.node.id === mutation.parentId,
        );
        return parentIdInCurrentBatch ? queue.push(mutation) : undefined;
      }

      if (!canContainChildren(parent)) {
        return this.warn(
          'parent is a leaf node and cannot be used to append new child in mutation',
          parent,
          mutation.node,
        );
      }

      if (mutation.node.isShadow) {
        // If the parent is attached a shadow dom after it's created, it won't have a shadow root.
        if (!hasShadowRoot(parent)) {
          // The parent can be a tag that refuses a shadow root — a real element
          // the browser rejects, or an RRMediaElement while the virtual DOM is
          // in use. Skip this subtree instead of letting attachShadow abandon
          // the rest of the mutation batch.
          if (!attachShadowRootSafely(parent as Element | RRElement)) {
            return this.warn(
              'Parent does not support shadow root, skipping mutation',
              mutation,
            );
          }
          parent = (parent as Element | RRElement).shadowRoot! as Node | RRNode;
        } else parent = parent.shadowRoot as Node | RRNode;
        // lastAdoptedStyleIds sees every event so it wins over a pending entry
        const styleIds =
          this.lastAdoptedStyleIds.get(mutation.parentId) ??
          this.pendingAdoptedStyleSheets.get(mutation.parentId);
        if (styleIds) {
          if (this.usingVirtualDom) {
            // the real shadow root only exists after the diff, so let the
            // Flush handler finish the adoption
            this.pendingAdoptedStyleSheets.set(mutation.parentId, styleIds);
          } else {
            this.applyAdoptedStyleSheet({
              source: IncrementalSource.AdoptedStyleSheet,
              id: mutation.parentId,
              styleIds,
            });
          }
        }
      }

      let previous: Node | RRNode | null = null;
      let next: Node | RRNode | null = null;
      if (mutation.previousId) {
        previous = mirror.getNode(mutation.previousId);
      }
      if (mutation.nextId) {
        next = mirror.getNode(mutation.nextId);
      }

      if (mutation.node.rootId && !mirror.getNode(mutation.node.rootId)) {
        return;
      }

      const targetDoc = mutation.node.rootId
        ? mirror.getNode(mutation.node.rootId)
        : this.usingVirtualDom
        ? this.virtualDom
        : this.iframe.contentDocument;
      if (isSerializedIframe<typeof parent>(parent, mirror)) {
        this.attachDocumentToIframe(
          mutation,
          parent as HTMLIFrameElement | RRIFrameElement,
        );
        return;
      }
      const afterAppend = (node: Node | RRNode, id: number) => {
        // Skip the plugin onBuild callback for virtual dom
        if (this.usingVirtualDom) return;
        if (node.nodeName === 'DIALOG' && !(node as Node).isConnected) {
          pendingDialogs.push(node as Node);
        } else {
          applyDialogToTopLevel(node);
        }
        for (const plugin of this.config.plugins || []) {
          if (plugin.onBuild) plugin.onBuild(node, { id, replayer: this });
        }
      };

      const target = buildNodeWithSN(mutation.node, {
        doc: targetDoc as Document, // can be Document or RRDocument
        mirror: mirror as Mirror, // can be this.mirror or virtualDom.mirror
        skipChild: true,
        hackCss: true,
        cache: this.cache,
        /**
         * caveat: `afterAppend` only gets called on child nodes of target
         * we have to call it again below when this target was added to the DOM
         */
        afterAppend,
      }) as Node | RRNode;

      // legacy data, we should not have -1 siblings any more
      if (mutation.previousId === -1 || mutation.nextId === -1) {
        legacy_missingNodeMap[mutation.node.id] = {
          node: target,
          mutation,
        };
        return;
      }

      // Typescripts type system is not smart enough
      // to understand what is going on with the types below
      type TNode = typeof mirror extends Mirror ? Node : RRNode;
      type TMirror = typeof mirror extends Mirror ? Mirror : RRDOMMirror;

      const parentSn = (mirror as TMirror).getMeta(parent as TNode);
      if (
        parentSn &&
        parentSn.type === NodeType.Element &&
        mutation.node.type === NodeType.Text
      ) {
        const prospectiveSiblings = Array.isArray(parent.childNodes)
          ? parent.childNodes
          : Array.from(parent.childNodes);
        if (parentSn.tagName === 'textarea') {
          // This should be redundant now as we are either recording the value or the childNode, and not both
          // keeping around for backwards compatibility with old bad double data, see

          // https://github.com/rrweb-io/rrweb/issues/745
          // parent is textarea, will only keep one child node as the value
          for (const c of prospectiveSiblings) {
            if (c.nodeType === parent.TEXT_NODE) {
              parent.removeChild(c as Node & RRNode);
            }
          }
        } else if (
          parentSn.tagName === 'style' &&
          prospectiveSiblings.length === 1
        ) {
          // https://github.com/rrweb-io/rrweb/pull/1417
          /**
           * If both _cssText and textContent are present for a style element due to some existing bugs, the element was ending up with two child text nodes
           * We need to remove the textNode created by _cssText as it doesn't have an id in the mirror, and thus cannot be further mutated.
           */
          for (const cssText of prospectiveSiblings as (Node & RRNode)[]) {
            if (
              cssText.nodeType === parent.TEXT_NODE &&
              !mirror.hasNode(cssText)
            ) {
              target.textContent = cssText.textContent;
              parent.removeChild(cssText);
            }
          }
        }
      } else if (parentSn?.type === NodeType.Document) {
        /**
         * Sometimes the document object is changed or reopened and the MutationObserver is disconnected, so the removal of child elements can't be detected and recorded.
         * After the change of document, we may get another mutation which adds a new doctype or a HTML element, while the old one still exists in the dom.
         * So, we need to remove the old one first to avoid collision.
         */
        const parentDoc = parent as Document | RRDocument;
        /**
         * To detect the exist of the old doctype before adding a new doctype.
         * We need to remove the old doctype before adding the new one. Otherwise, code will throw "mutation Failed to execute 'insertBefore' on 'Node': Only one doctype on document allowed".
         */
        if (
          mutation.node.type === NodeType.DocumentType &&
          parentDoc.childNodes[0]?.nodeType === Node.DOCUMENT_TYPE_NODE
        )
          parentDoc.removeChild(parentDoc.childNodes[0] as Node & RRNode);
        /**
         * To detect the exist of the old root element before adding a new root element.
         * The reason is similar to the above. One document only allows exactly one DocType and one root Element.
         */
        if (target.nodeType === Node.ELEMENT_NODE) {
          // RRDocument.documentElement only matches an HTML root, so look up any element child.
          const existingRoot = Array.from(
            parentDoc.childNodes as ArrayLike<Node | RRNode>,
          ).find((child) => child.nodeType === Node.ELEMENT_NODE);
          if (existingRoot)
            parentDoc.removeChild(existingRoot as Node & RRNode);
        }
      }

      if (previous && previous.nextSibling && previous.nextSibling.parentNode) {
        (parent as TNode).insertBefore(
          target as TNode,
          previous.nextSibling as TNode,
        );
      } else if (next && next.parentNode) {
        // making sure the parent contains the reference nodes
        // before we insert target before next.
        (parent as TNode).contains(next as TNode)
          ? (parent as TNode).insertBefore(target as TNode, next as TNode)
          : (parent as TNode).insertBefore(target as TNode, null);
      } else {
        (parent as TNode).appendChild(target as TNode);
      }
      /**
       * target was added, execute plugin hooks
       */
      afterAppend(target, mutation.node.id);
      queueSelectRestore(parent);

      /**
       * https://github.com/rrweb-io/rrweb/pull/887
       * Remove any virtual style rules for stylesheets if a new text node is appended.
       */
      if (
        this.usingVirtualDom &&
        target.nodeName === '#text' &&
        parent.nodeName === 'STYLE' &&
        (parent as RRStyleElement).rules?.length > 0
      )
        (parent as RRStyleElement).rules = [];

      if (isSerializedIframe(target, this.mirror)) {
        const targetId = this.mirror.getId(target as HTMLIFrameElement);
        const mutationInQueue = this.newDocumentQueue.find(
          (m) => m.parentId === targetId,
        );
        if (mutationInQueue) {
          this.newDocumentQueue = this.newDocumentQueue.filter(
            (m) => m !== mutationInQueue,
          );
          this.attachDocumentToIframe(
            mutationInQueue,
            target as HTMLIFrameElement,
          );
        }
      }

      if (mutation.previousId || mutation.nextId) {
        this.legacy_resolveMissingNode(
          legacy_missingNodeMap,
          parent,
          target,
          mutation,
        );
      }
    };

    /**
     * Inserting into a live document makes the browser update style and
     * layout state per insert, and that update grows with what the document
     * already holds. A single huge batch (tens of thousands of <style>
     * nodes) turns this into minutes of blocked main thread. Detaching the
     * batch's target ancestor first lets the adds land in a detached
     * subtree, so the document pays that cost once, on reattach. Sibling
     * resolution is unaffected because nodes still insert into their real
     * parent. Skipped when the batch carries an iframe or document node:
     * attaching those needs a live contentDocument. Note that on this path
     * plugin onBuild hooks receive detached nodes (isConnected === false,
     * element.sheet === null).
     */
    const detachedRoot = this.detachRootForLargeAddBatch(d, mirror);

    try {
      d.adds.forEach((mutation) => {
        appendNode(mutation);
      });

      const startTime = performance.now();

      while (queue.length) {
        // transform queue to resolve tree
        const resolveTrees = queueToResolveTrees(queue);

        queue.length = 0;

        if (performance.now() - startTime > 150) {
          this.warn(
            'Timeout in the loop, please check the resolve tree data:',
            resolveTrees,
          );
          break;
        }

        for (const tree of resolveTrees) {
          const parent = mirror.getNode(tree.value.parentId);
          if (!parent) {
            this.debug(
              'Drop resolve tree since there is no parent for the root node.',
              tree,
            );
          } else {
            iterateResolveTree(tree, (mutation) => {
              appendNode(mutation);
            });
          }
        }
      }
    } finally {
      if (detachedRoot) {
        detachedRoot.parent.insertBefore(
          detachedRoot.node,
          detachedRoot.nextSibling,
        );
        restoreStyleRules(detachedRoot.styleRules);
      }
      selectsToRestore.forEach((select) =>
        restoreSelectState(select, this.mirror),
      );
      pendingDialogs.forEach((dialog) => {
        applyDialogToTopLevel(dialog);
      });
    }

    if (Object.keys(legacy_missingNodeMap).length) {
      Object.assign(this.legacy_missingNodeRetryMap, legacy_missingNodeMap);
    }

    uniqueTextMutations(d.texts).forEach((mutation) => {
      const target = mirror.getNode(mutation.id);
      if (!target) {
        if (d.removes.find((r) => r.id === mutation.id)) {
          // no need to warn, element was already removed
          return;
        }
        return this.warnNodeNotFound(d, mutation.id);
      }
      target.textContent = mutation.value;

      /**
       * https://github.com/rrweb-io/rrweb/pull/865
       * Remove any virtual style rules for stylesheets whose contents are replaced.
       */
      if (this.usingVirtualDom) {
        const parent = target.parentNode as RRStyleElement;
        if (parent?.rules?.length > 0) parent.rules = [];
      }
    });
    d.attributes.forEach((mutation) => {
      const target = mirror.getNode(mutation.id);
      if (!target) {
        if (d.removes.find((r) => r.id === mutation.id)) {
          // no need to warn, element was already removed
          return;
        }
        return this.warnNodeNotFound(d, mutation.id);
      }
      for (const attributeName in mutation.attributes) {
        if (typeof attributeName === 'string') {
          const value = mutation.attributes[attributeName];
          // rebuild forces autocomplete="off" on inputs and textareas so the
          // viewer's browser never offers autofill inside the replay; a
          // recorded change to that attribute must not undo it
          if (
            attributeName === 'autocomplete' &&
            (target.nodeName === 'INPUT' || target.nodeName === 'TEXTAREA')
          ) {
            continue;
          }
          if (value === null) {
            (target as Element | RRElement).removeAttribute(attributeName);
            if (attributeName === 'open')
              removeDialogFromTopLevel(target, mutation);
          } else if (typeof value === 'string') {
            try {
              // When building snapshot, some link styles haven't loaded. Then they are loaded, they will be inlined as incremental mutation change of attribute. We need to replace the old elements whose styles aren't inlined.
              if (
                attributeName === '_cssText' &&
                (target.nodeName === 'LINK' || target.nodeName === 'STYLE')
              ) {
                try {
                  const newSn = mirror.getMeta(
                    target as Node & RRNode,
                  ) as serializedElementNodeWithId;
                  const siblingNode = target.nextSibling;
                  const parentNode = target.parentNode;
                  const newNode = buildNodeWithSN(
                    {
                      ...newSn,
                      attributes: {
                        ...newSn.attributes,
                        ...(mutation.attributes as attributes),
                      },
                    },
                    {
                      doc: target.ownerDocument as Document, // can be Document or RRDocument
                      mirror: mirror as Mirror,
                      skipChild: true,
                      hackCss: true,
                      cache: this.cache,
                    },
                  );
                  Object.assign(
                    newSn.attributes,
                    mutation.attributes as attributes,
                  );
                  if (newNode && parentNode) {
                    // buildNodeWithSN already detached `target` when it rebuilt
                    // the node; removeChild would throw into the catch below.
                    if (target.parentNode === parentNode) {
                      parentNode.removeChild(target as Node & RRNode);
                    }
                    parentNode.insertBefore(
                      newNode as Node & RRNode,
                      siblingNode as (Node & RRNode) | null,
                    );
                    mirror.replace(mutation.id, newNode as Node & RRNode);
                    break;
                  }
                } catch (e) {
                  // for safe
                }
              }
              if (attributeName === 'value' && target.nodeName === 'TEXTAREA') {
                // this may or may not have an effect on the value property (which is what is displayed)
                // depending on whether the textarea has been modified by the user yet
                // TODO: replaceChildNodes is not available in RRDom
                const textarea = target as TNode;
                textarea.childNodes.forEach((c) =>
                  textarea.removeChild(c as TNode),
                );
                const tn = target.ownerDocument?.createTextNode(value);
                if (tn) {
                  textarea.appendChild(tn as TNode);
                }
              } else if (
                attributeName === 'xlink:href' &&
                (
                  mirror.getMeta(target as Node & RRNode) as
                    | serializedElementNodeWithId
                    | null
                )?.isSVG
              ) {
                // without its namespace the attribute is inert on SVG elements;
                // mirrors rebuild and rrdom's diffProps
                (target as Element | RRElement).setAttributeNS(
                  'http://www.w3.org/1999/xlink',
                  attributeName,
                  value,
                );
              } else {
                (target as Element | RRElement).setAttribute(
                  attributeName,
                  value,
                );
              }

              if (
                attributeName === 'rr_open_mode' &&
                target.nodeName === 'DIALOG'
              ) {
                applyDialogToTopLevel(target, mutation);
              }
            } catch (error) {
              this.warn(
                'An error occurred may due to the checkout feature.',
                error,
              );
            }
          } else if (attributeName === 'style') {
            const styleValues = value;
            const targetEl = target as HTMLElement | RRElement;
            for (const s in styleValues) {
              if (styleValues[s] === false) {
                targetEl.style.removeProperty(s);
              } else if (styleValues[s] instanceof Array) {
                const svp = styleValues[s] as styleValueWithPriority;
                targetEl.style.setProperty(s, svp[0], svp[1]);
              } else {
                const svs = styleValues[s] as string;
                targetEl.style.setProperty(s, svs);
              }
            }
          }
        }
      }
    });
  }

  /**
   * Apply the scroll data on real elements.
   * If the replayer is in sync mode, or the target snaps on scroll, smooth scroll behavior is disabled.
   * @param d - the scroll data
   * @param isSync - whether the replayer is in sync mode(fast-forward)
   */
  private applyScroll(d: scrollData, isSync: boolean) {
    const target = this.mirror.getNode(d.id);
    if (!target) {
      return this.debugNodeNotFound(d, d.id);
    }
    const sn = this.mirror.getMeta(target);
    if (target === this.iframe.contentDocument) {
      this.iframe.contentWindow?.scrollTo({
        top: d.y,
        left: d.x,
        behavior: this.scrollBehaviorFor(
          (target as Document).scrollingElement,
          isSync,
        ),
      });
    } else if (sn?.type === NodeType.Document) {
      // nest iframe content document
      (target as Document).defaultView?.scrollTo({
        top: d.y,
        left: d.x,
        behavior: this.scrollBehaviorFor(
          (target as Document).scrollingElement,
          isSync,
        ),
      });
    } else {
      try {
        (target as Element).scrollTo({
          top: d.y,
          left: d.x,
          behavior: this.scrollBehaviorFor(target as Element, isSync),
        });
      } catch (error) {
        /**
         * Seldomly we may found scroll target was removed before
         * its last scroll event.
         */
      }
    }
  }

  private scrollBehaviorFor(
    scroller: Element | null,
    isSync: boolean,
  ): ScrollBehavior {
    if (isSync) {
      return 'instant';
    }
    const view = scroller?.ownerDocument.defaultView;
    if (!scroller || !view) {
      return 'smooth';
    }
    const snap = view.getComputedStyle(scroller).scrollSnapType;
    return snap && snap !== 'none' ? 'instant' : 'smooth';
  }

  private applyInput(d: inputData) {
    const target = this.mirror.getNode(d.id);
    if (!target) {
      return this.debugNodeNotFound(d, d.id);
    }
    try {
      updateSelectMaskingState(target, this.mirror, !d.selectedOptionIds);
      (target as HTMLInputElement).checked = d.isChecked;
      if (target.nodeName === 'SELECT' && d.selectedOptionIds) {
        const select = target as HTMLSelectElement;
        const selectedOptionIds = new Set(d.selectedOptionIds);
        if (selectedOptionIds.size <= 1) {
          select.selectedIndex = Array.from(select.options).findIndex((option) =>
            selectedOptionIds.has(this.mirror.getId(option)),
          );
        } else {
          Array.from(select.options).forEach((option) => {
            option.selected = selectedOptionIds.has(this.mirror.getId(option));
          });
        }
      } else {
        (target as HTMLInputElement).value = d.text;
      }
      restoreSelectState(target, this.mirror);
    } catch (error) {
      // for safe
    }
  }

  private applySelection(d: selectionData) {
    try {
      const selectionSet = new Set<Selection>();
      const ranges = d.ranges.map(({ start, startOffset, end, endOffset }) => {
        const startContainer = this.mirror.getNode(start);
        const endContainer = this.mirror.getNode(end);

        if (!startContainer || !endContainer) return;

        const result = new Range();

        result.setStart(startContainer, startOffset);
        result.setEnd(endContainer, endOffset);
        const doc = startContainer.ownerDocument;
        const selection = doc?.getSelection();
        selection && selectionSet.add(selection);

        return {
          range: result,
          selection,
        };
      });

      selectionSet.forEach((s) => s.removeAllRanges());

      ranges.forEach((r) => r && r.selection?.addRange(r.range));
    } catch (error) {
      // for safe
    }
  }

  private applyStyleSheetMutation(
    data: styleDeclarationData | styleSheetRuleData,
  ) {
    let styleSheet: CSSStyleSheet | null = null;
    if (data.styleId) styleSheet = this.styleMirror.getStyle(data.styleId);
    else if (data.id)
      styleSheet =
        (this.mirror.getNode(data.id) as HTMLStyleElement)?.sheet || null;
    if (!styleSheet) return;
    if (data.source === IncrementalSource.StyleSheetRule)
      this.applyStyleSheetRule(data, styleSheet);
    else if (data.source === IncrementalSource.StyleDeclaration)
      this.applyStyleDeclaration(data, styleSheet);
  }

  private trackCssomStyle(styleSheet: CSSStyleSheet) {
    const owner = styleSheet.ownerNode;
    if (!owner || owner.nodeName !== 'STYLE') return;
    this.cssomStyles.add(owner as HTMLStyleElement);
    // Removed styles would otherwise stay referenced until the next reset.
    if (this.cssomStyles.size > this.cssomStylesPruneAt) {
      this.cssomStyles.forEach((style) => {
        if (!style.isConnected) this.cssomStyles.delete(style);
      });
      this.cssomStylesPruneAt = Math.max(64, this.cssomStyles.size * 2);
    }
  }

  private applyStyleSheetRule(
    data: styleSheetRuleData,
    styleSheet: CSSStyleSheet,
  ) {
    this.trackCssomStyle(styleSheet);
    data.adds?.forEach(({ rule, index: nestedIndex }) => {
      try {
        if (Array.isArray(nestedIndex)) {
          const { positions, index } = getPositionsAndIndex(nestedIndex);
          const nestedRule = getNestedRule(styleSheet.cssRules, positions);
          nestedRule?.insertRule(rule, index);
        } else {
          const index =
            nestedIndex === undefined
              ? undefined
              : Math.min(nestedIndex, styleSheet.cssRules.length);
          styleSheet?.insertRule(rule, index);
        }
      } catch (e) {
        /**
         * sometimes we may capture rules with browser prefix
         * insert rule with prefixs in other browsers may cause Error
         */
        /**
         * accessing styleSheet rules may cause SecurityError
         * for specific access control settings
         */
      }
    });

    data.removes?.forEach(({ index: nestedIndex }) => {
      try {
        if (Array.isArray(nestedIndex)) {
          const { positions, index } = getPositionsAndIndex(nestedIndex);
          const nestedRule = getNestedRule(styleSheet.cssRules, positions);
          nestedRule?.deleteRule(index || 0);
        } else {
          styleSheet?.deleteRule(nestedIndex);
        }
      } catch (e) {
        /**
         * same as insertRule
         */
      }
    });

    if (typeof data.replace === 'string')
      try {
        void styleSheet.replace?.(data.replace);
      } catch (e) {
        // for safety
      }

    if (typeof data.replaceSync === 'string')
      try {
        styleSheet.replaceSync?.(data.replaceSync);
      } catch (e) {
        // for safety
      }
  }

  private applyStyleDeclaration(
    data: styleDeclarationData,
    styleSheet: CSSStyleSheet,
  ) {
    this.trackCssomStyle(styleSheet);
    if (data.set) {
      const rule = getNestedRule(
        styleSheet.rules,
        data.index,
      ) as unknown as CSSStyleRule;
      rule?.style?.setProperty(
        data.set.property,
        data.set.value,
        data.set.priority,
      );
    }

    if (data.remove) {
      const rule = getNestedRule(
        styleSheet.rules,
        data.index,
      ) as unknown as CSSStyleRule;
      rule?.style?.removeProperty(data.remove.property);
    }
  }

  private applyAdoptedStyleSheet(data: adoptedStyleSheetData) {
    // tracked even when the host is currently detached
    this.lastAdoptedStyleIds.set(data.id, data.styleIds);
    const targetHost = this.mirror.getNode(data.id);
    if (!targetHost) return;
    // supersede retries still pending from an older event for this host
    const token = {};
    this.adoptedStyleSheetTokens.set(data.id, token);
    // Create StyleSheet objects which will be adopted after.
    data.styles?.forEach((style) => {
      let newStyleSheet: CSSStyleSheet | null = null;
      /**
       * Constructed StyleSheet can't share across multiple documents.
       * The replayer has to get the correct host window to recreate a StyleSheetObject.
       */
      let hostWindow: IWindow | null = null;
      if (targetHost.nodeName === '#document')
        hostWindow = (targetHost as Document).defaultView;
      else
        // don't require the host's shadow root to exist yet: the mutation
        // attaching it may arrive after this event, and rules are only sent once
        hostWindow = targetHost.ownerDocument?.defaultView || null;

      if (!hostWindow) return;
      try {
        newStyleSheet = new hostWindow.CSSStyleSheet();
        this.styleMirror.add(newStyleSheet, style.styleId);
        // To reuse the code of applying stylesheet rules
        this.applyStyleSheetRule(
          {
            source: IncrementalSource.StyleSheetRule,
            adds: style.rules,
          },
          newStyleSheet,
        );
      } catch (e) {
        // In case some browsers don't support constructing StyleSheet.
      }
    });

    const MAX_RETRY_TIME = 10;
    let count = 0;
    const adoptStyleSheets = (targetHost: Node, styleIds: number[]) => {
      // a newer AdoptedStyleSheet event for this host supersedes this one
      if (this.adoptedStyleSheetTokens.get(data.id) !== token) return;
      const stylesToAdopt = styleIds
        .map((styleId) => this.styleMirror.getStyle(styleId))
        .filter((style) => style !== null) as CSSStyleSheet[];
      let adopted = false;
      try {
        if (hasShadowRoot(targetHost)) {
          (targetHost as HTMLElement).shadowRoot!.adoptedStyleSheets =
            stylesToAdopt;
          adopted = true;
        } else if (targetHost.nodeName === '#document') {
          (targetHost as Document).adoptedStyleSheets = stylesToAdopt;
          adopted = true;
        }
      } catch (e) {
        // A constructed sheet can only be adopted by the document that built it,
        // so a sheet held across a document swap is rejected by every engine.
        // Keep whatever is already adopted rather than killing playback.
      }
      // remember hosts that can't adopt yet so applyMutation can finish the
      // adoption when it attaches the shadow root, independent of the
      // wall-clock retries below (which pause/buffering can outlast)
      if (adopted) this.pendingAdoptedStyleSheets.delete(data.id);
      else this.pendingAdoptedStyleSheets.set(data.id, styleIds);

      /**
       * In the live mode where events are transferred over network without strict order guarantee, some newer events are applied before some old events and adopted stylesheets may haven't been created.
       * The same applies to recorded streams when this event was emitted before the mutation that attaches the host's shadow root.
       * This retry mechanism can help resolve these situations.
       */
      if (
        (!adopted || stylesToAdopt.length !== styleIds.length) &&
        count < MAX_RETRY_TIME
      ) {
        // tracked so destroy() cancels retries still pending on teardown
        this.addTimeout(
          () => adoptStyleSheets(targetHost, styleIds),
          0 + 100 * count,
        );
        count++;
      }
    };
    adoptStyleSheets(targetHost, data.styleIds);
  }

  private legacy_resolveMissingNode(
    map: missingNodeMap,
    parent: Node | RRNode,
    target: Node | RRNode,
    targetMutation: addedNodeMutation,
  ) {
    const { previousId, nextId } = targetMutation;
    const previousInMap = previousId && map[previousId];
    const nextInMap = nextId && map[nextId];
    if (previousInMap) {
      const { node, mutation } = previousInMap;
      parent.insertBefore(node as Node & RRNode, target as Node & RRNode);
      delete map[mutation.node.id];
      delete this.legacy_missingNodeRetryMap[mutation.node.id];
      if (mutation.previousId || mutation.nextId) {
        this.legacy_resolveMissingNode(map, parent, node, mutation);
      }
    }
    if (nextInMap) {
      const { node, mutation } = nextInMap;
      parent.insertBefore(
        node as Node & RRNode,
        target.nextSibling as Node & RRNode,
      );
      delete map[mutation.node.id];
      delete this.legacy_missingNodeRetryMap[mutation.node.id];
      if (mutation.previousId || mutation.nextId) {
        this.legacy_resolveMissingNode(map, parent, node, mutation);
      }
    }
  }

  private moveAndHover(
    x: number,
    y: number,
    id: number,
    isSync: boolean,
    debugData: incrementalData,
  ) {
    const target = this.mirror.getNode(id);
    if (!target) {
      return this.debugNodeNotFound(debugData, id);
    }

    const base = getBaseDimension(target, this.iframe);
    const _x = x * base.absoluteScale + base.x;
    const _y = y * base.absoluteScale + base.y;

    this.mouse.style.left = `${_x}px`;
    this.mouse.style.top = `${_y}px`;
    if (!isSync) {
      this.drawMouseTail({ x: _x, y: _y });
    }
    this.hoverElements(target);
  }

  private drawMouseTail(position: { x: number; y: number }) {
    if (!this.mouseTail) {
      return;
    }

    const { lineCap, lineWidth, strokeStyle, duration } =
      this.config.mouseTail === true
        ? defaultMouseTailConfig
        : Object.assign({}, defaultMouseTailConfig, this.config.mouseTail);

    const draw = () => {
      if (!this.mouseTail) {
        return;
      }
      const ctx = this.mouseTail.getContext('2d');
      if (!ctx || !this.tailPositions.length) {
        return;
      }
      ctx.clearRect(0, 0, this.mouseTail.width, this.mouseTail.height);
      ctx.beginPath();
      ctx.lineWidth = lineWidth;
      ctx.lineCap = lineCap;
      ctx.strokeStyle = strokeStyle;
      ctx.moveTo(this.tailPositions[0].x, this.tailPositions[0].y);
      this.tailPositions.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    };

    this.tailPositions.push(position);
    draw();
    setTimeout(() => {
      this.tailPositions = this.tailPositions.filter((p) => p !== position);
      draw();
    }, duration / this.speedService.state.context.timer.speed);
  }

  private hoverElements(el: Node) {
    (this.lastHoveredRootNode || this.iframe.contentDocument)
      ?.querySelectorAll('.\\:hover')
      .forEach((hoveredEl) => {
        hoveredEl.classList.remove(':hover');
      });
    // A detached node's getRootNode() is the node itself, which may not expose
    // querySelectorAll, so only cache it when it really is a root.
    const rootNode = el.getRootNode();
    if (
      rootNode.nodeType === Node.DOCUMENT_NODE ||
      rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE
    ) {
      this.lastHoveredRootNode = rootNode as Document | ShadowRoot;
    } else {
      this.lastHoveredRootNode = undefined;
    }
    // Text and comment nodes cannot hold a class, so start at the nearest ancestor element.
    let currentEl: Element | null =
      el.nodeType === Node.ELEMENT_NODE ? (el as Element) : el.parentElement;
    while (currentEl) {
      currentEl.classList.add(':hover');
      currentEl = currentEl.parentElement;
    }
  }

  private isUserInteraction(event: eventWithTime): boolean {
    if (event.type !== EventType.IncrementalSnapshot) {
      return false;
    }
    return (
      event.data.source > IncrementalSource.Mutation &&
      event.data.source <= IncrementalSource.Input
    );
  }

  private backToNormal() {
    this.nextUserInteractionEvent = null;
    if (this.speedService.state.matches('normal')) {
      return;
    }
    this.speedService.send({ type: 'BACK_TO_NORMAL' });
    this.emitter.emit(ReplayerEvents.SkipEnd, {
      speed: this.speedService.state.context.normalSpeed,
    });
  }

  private warnNodeNotFound(d: incrementalData, id: number) {
    this.warn(`Node with id '${id}' not found. `, d);
  }

  private warnCanvasMutationFailed(
    d: canvasMutationData | canvasMutationCommand,
    error: unknown,
  ) {
    this.warn(`Has error on canvas update`, error, 'canvas mutation:', d);
  }

  private debugNodeNotFound(d: incrementalData, id: number) {
    /**
     * There maybe some valid scenes of node not being found.
     * Because DOM events are macrotask and MutationObserver callback
     * is microtask, so events fired on a removed DOM may emit
     * snapshots in the reverse order.
     */
    this.debug(`Node with id '${id}' not found. `, d);
  }

  private warn(...args: Parameters<typeof console.warn>) {
    if (!this.config.showWarning) {
      return;
    }
    this.config.logger.warn(REPLAY_CONSOLE_PREFIX, ...args);
  }

  private debug(...args: Parameters<typeof console.log>) {
    if (!this.config.showDebug) {
      return;
    }
    this.config.logger.log(REPLAY_CONSOLE_PREFIX, ...args);
  }
}

export { type PlayerMachineState, type SpeedMachineState, type playerConfig };
