import type { Mirror } from '@posthog/rrweb-snapshot';
import { _isBlockedElement, genId, isShadowRoot } from '@posthog/rrweb-snapshot';
import dom from '@posthog/rrweb-utils';
import type { CrossOriginIframeMessageEvent } from '../types';
import {
  callSafely,
  isBlockedIncludingShadowHosts,
  removeEventListenerSafely,
} from '../utils';
import CrossOriginIframeMirror from './cross-origin-iframe-mirror';
import { findAndRemoveIframeBuffer } from './observer';
import { EventType, NodeType, IncrementalSource } from '@posthog/rrweb-types';
import type {
  blockClass,
  eventWithTime,
  eventWithoutTime,
  mutationRecord,
  serializedNodeWithId,
  mutationCallBack,
} from '@posthog/rrweb-types';
import type { StylesheetManager } from './stylesheet-manager';

export const FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE = 'rrweb-full-snapshot-request';

export class IframeManager {
  private iframes: WeakMap<HTMLIFrameElement, true> = new WeakMap();
  private crossOriginIframeMap: WeakMap<MessageEventSource, HTMLIFrameElement> =
    new WeakMap();
  public crossOriginIframeMirror: CrossOriginIframeMirror =
    new CrossOriginIframeMirror(genId);
  public crossOriginIframeStyleMirror: CrossOriginIframeMirror;
  public crossOriginIframeRootIdMap: WeakMap<HTMLIFrameElement, number> =
    new WeakMap();
  private mirror: Mirror;
  private mutationCb: mutationCallBack;
  private wrappedEmit: (
    e: eventWithoutTime,
    isCheckout?: boolean,
    nonInteractive?: boolean,
    relayed?: boolean,
  ) => void;
  private loadListener?: (iframeEl: HTMLIFrameElement) => unknown;
  private pageHideListener?: (iframeEl: HTMLIFrameElement) => unknown;
  private blockedListener?: (iframeEl: HTMLIFrameElement) => unknown;
  private stylesheetManager: StylesheetManager;
  private recordCrossOriginIframes: boolean;
  private blockClass: blockClass;
  private blockSelector: string | null;
  private messageHandler: (message: MessageEvent) => void;
  // Strong Map — keys pin Windows; every entry must be deleted on detach.
  private nestedIframeListeners: Map<Window, (message: MessageEvent) => void> =
    new Map();
  // Originals captured per iframe so cleanup survives iframe.src swaps.
  private attachedWindows: WeakMap<HTMLIFrameElement, Set<Window>> =
    new WeakMap();
  private attachedDocuments: WeakMap<HTMLIFrameElement, Set<Document>> =
    new WeakMap();
  private attachedIframes: Map<
    number,
    { element: HTMLIFrameElement; content: serializedNodeWithId }
  > = new Map();
  // Set per element — one iframe collects multiple disposers across loads.
  private loadListenerDisposers: WeakMap<HTMLIFrameElement, Set<() => void>> =
    new WeakMap();
  // Fallback for iframes removed before first load — mirror entry is gone
  // by then, but we still need the element to dispose its load listener.
  private iframeElementsById: Map<number, HTMLIFrameElement> = new Map();
  private blockedDocuments: WeakSet<Document> = new WeakSet();
  // Iframes whose relayed messages are forwarded. A cross-origin document is
  // not observed here, so a block has to be noticed from the parent page.
  private relayingIframes: Set<HTMLIFrameElement> = new Set();
  // Iframes asked for a snapshot since the last parent full snapshot.
  private requestedIframes = new WeakSet<HTMLIFrameElement>();
  private blockedRelayWindows: WeakSet<MessageEventSource> = new WeakSet();
  // Set per element — same multi-load reasoning as loadListenerDisposers.
  private pageHideHandlers: WeakMap<
    HTMLIFrameElement,
    Set<{ win: Window; handler: () => void }>
  > = new WeakMap();

  constructor(options: {
    mirror: Mirror;
    mutationCb: mutationCallBack;
    stylesheetManager: StylesheetManager;
    recordCrossOriginIframes: boolean;
    wrappedEmit: (
      e: eventWithoutTime,
      isCheckout?: boolean,
      nonInteractive?: boolean,
      relayed?: boolean,
    ) => void;
    blockClass: blockClass;
    blockSelector: string | null;
  }) {
    this.blockClass = options.blockClass;
    this.blockSelector = options.blockSelector;
    this.mutationCb = options.mutationCb;
    this.wrappedEmit = options.wrappedEmit;
    this.stylesheetManager = options.stylesheetManager;
    this.recordCrossOriginIframes = options.recordCrossOriginIframes;
    this.crossOriginIframeStyleMirror = new CrossOriginIframeMirror(
      this.stylesheetManager.styleMirror.generateId.bind(
        this.stylesheetManager.styleMirror,
      ),
    );
    this.mirror = options.mirror;
    this.messageHandler = this.handleMessage.bind(this);
    if (this.recordCrossOriginIframes) {
      window.addEventListener('message', this.messageHandler);
    }
  }

  public addIframe(iframeEl: HTMLIFrameElement): void {
    if (
      _isBlockedElement(iframeEl, this.blockClass, this.blockSelector) ||
      this.isIframeBlocked(iframeEl)
    ) {
      // A full snapshot re-serializes an iframe that may have been tracked
      // before it became blocked.
      this.releaseBlockedIframe(iframeEl);
      return;
    }
    callSafely(() => {
      const doc = dom.iframeDocument(iframeEl);
      if (doc) this.blockedDocuments.delete(doc);
    });
    this.iframes.set(iframeEl, true);
    if (iframeEl.contentWindow)
      this.crossOriginIframeMap.set(iframeEl.contentWindow, iframeEl);
    // Tracked whatever the current origin, because the iframe can navigate.
    if (this.recordCrossOriginIframes) this.relayingIframes.add(iframeEl);
  }

  // A cross-origin child cannot see the parent's block state and posts its
  // events at any time, so a message can arrive after a block has already been
  // removed. Once a relaying iframe is seen blocked, its window's messages are
  // dropped for the rest of the recording, since nothing can tell which ones
  // were produced while it was blocked. Relaying is off under a block
  // selector (see record()), so only the block class has to be tracked here.
  public releaseBlockedRelayingIframes(mutations: mutationRecord[]): void {
    if (this.relayingIframes.size === 0) return;
    // Only a class change can add the block class; a moved iframe is
    // serialized again anyway.
    if (
      !mutations.some(
        (m) => m.type === 'attributes' && m.attributeName === 'class',
      )
    )
      return;
    // A batch can hold a class being added and removed again, so an element
    // that had the block class at any point counts, not only its final state.
    let blockedAtSomePoint: Set<Node> | undefined;
    for (const m of mutations) {
      if (m.type === 'attributes' && this.oldValueBlocked(m))
        (blockedAtSomePoint ??= new Set()).add(m.target);
    }
    // Moves in the same batch make past ancestry ambiguous, so this fails
    // closed: the iframe stops relaying if it is under such an element now.
    for (const iframeEl of [...this.relayingIframes]) {
      if (
        blockedAtSomePoint &&
        this.hasAncestorIn(iframeEl, blockedAtSomePoint)
      ) {
        this.releaseBlockedIframe(iframeEl);
        continue;
      }
      let sameOrigin = false;
      try {
        sameOrigin = Boolean(dom.iframeDocument(iframeEl));
      } catch {
        // cross-origin
      }
      // A same-origin document is observed directly and checked per event.
      if (sameOrigin || !this.isIframeBlocked(iframeEl)) continue;
      this.releaseBlockedIframe(iframeEl);
    }
  }

  // Crosses shadow hosts and same-origin frames up to the recorder's document.
  private hasAncestorIn(iframeEl: HTMLIFrameElement, nodes: Set<Node>): boolean {
    let node: Node | null = iframeEl;
    while (node) {
      if (nodes.has(node)) return true;
      let parent: Node | null = dom.parentNode(node);
      if (parent && isShadowRoot(parent)) parent = dom.host(parent);
      if (!parent && node.nodeType === node.DOCUMENT_NODE && node !== document) {
        try {
          parent = (node as Document).defaultView?.frameElement ?? null;
        } catch {
          parent = null;
        }
      }
      node = parent;
    }
    return false;
  }

  // Whether the element had the block class before this attribute change.
  private oldValueBlocked(m: mutationRecord): boolean {
    if (m.attributeName !== 'class' || !m.oldValue) return false;
    const probe = (m.target as Element).ownerDocument.createElement('div');
    probe.className = m.oldValue;
    return _isBlockedElement(probe, this.blockClass, null);
  }

  public registerLoadListenerDisposer(
    iframeEl: HTMLIFrameElement,
    disposer: () => void,
  ): void {
    let bucket = this.loadListenerDisposers.get(iframeEl);
    if (!bucket) {
      bucket = new Set();
      this.loadListenerDisposers.set(iframeEl, bucket);
    }
    bucket.add(disposer);
    const id = this.mirror.getId(iframeEl);
    if (id !== -1) this.iframeElementsById.set(id, iframeEl);
  }

  // Used by the record-loop to distinguish reparenting from removal.
  public getIframeElementById(iframeId: number): HTMLIFrameElement | null {
    return (
      this.attachedIframes.get(iframeId)?.element ??
      this.iframeElementsById.get(iframeId) ??
      null
    );
  }

  // Drops the id mapping for a moved iframe; element-keyed state survives.
  public forgetIframeId(iframeId: number): void {
    this.attachedIframes.delete(iframeId);
    this.iframeElementsById.delete(iframeId);
  }

  private disposeLoadListeners(iframeEl: HTMLIFrameElement) {
    const bucket = this.loadListenerDisposers.get(iframeEl);
    if (!bucket) return;
    bucket.forEach((d) => callSafely(d));
    this.loadListenerDisposers.delete(iframeEl);
  }

  private removePageHideListener(iframeEl: HTMLIFrameElement) {
    const bucket = this.pageHideHandlers.get(iframeEl);
    if (!bucket) return;
    bucket.forEach(({ win, handler }) => {
      removeEventListenerSafely(win, 'pagehide', handler);
    });
    this.pageHideHandlers.delete(iframeEl);
  }

  public addLoadListener(cb: (iframeEl: HTMLIFrameElement) => unknown): void {
    this.loadListener = cb;
  }

  public addPageHideListener(cb: (iframeEl: HTMLIFrameElement) => unknown): void {
    this.pageHideListener = cb;
  }

  public addBlockedListener(cb: (iframeEl: HTMLIFrameElement) => unknown): void {
    this.blockedListener = cb;
  }

  public removeLoadListener(): void {
    this.loadListener = undefined;
  }

  private trackIframeContent(
    iframeEl: HTMLIFrameElement,
    content: serializedNodeWithId,
  ): number {
    const iframeId = this.mirror.getId(iframeEl);
    this.attachedIframes.set(iframeId, { element: iframeEl, content });
    return iframeId;
  }

  public attachIframe(
    iframeEl: HTMLIFrameElement,
    childSn: serializedNodeWithId,
  ): void {
    if (this.releaseIfBlocked(iframeEl)) {
      const doc = dom.iframeDocument(iframeEl);
      if (doc) callSafely(() => this.mirror.removeNodeFromMap(doc));
      return;
    }
    const iframeId = this.trackIframeContent(iframeEl, childSn);
    // Accumulate every contentDocument across loads (blank → src → blank).
    const iframeDoc = dom.iframeDocument(iframeEl);
    if (iframeDoc) {
      let docs = this.attachedDocuments.get(iframeEl);
      if (!docs) {
        docs = new Set();
        this.attachedDocuments.set(iframeEl, docs);
      }
      docs.add(iframeDoc);
    }
    this.mutationCb({
      adds: [
        {
          parentId: iframeId,
          nextId: null,
          node: childSn,
        },
      ],
      removes: [],
      texts: [],
      attributes: [],
      isAttachIframe: true,
    });
    if (this.recordCrossOriginIframes && iframeDoc) {
      this.requestNestedCrossOriginFullSnapshots(iframeDoc);
    }

    // Receive messages (events) coming from cross-origin iframes that are nested in this same-origin iframe.
    const win = iframeEl.contentWindow;
    if (
      this.recordCrossOriginIframes &&
      win &&
      !this.nestedIframeListeners.has(win)
    ) {
      const nestedHandler = this.handleMessage.bind(this);
      callSafely(() => {
        win.addEventListener('message', nestedHandler);
        this.nestedIframeListeners.set(win, nestedHandler);
        // Track per-iframe so detach finds it even after a contentWindow swap.
        let wins = this.attachedWindows.get(iframeEl);
        if (!wins) {
          wins = new Set();
          this.attachedWindows.set(iframeEl, wins);
        }
        wins.add(win);
      });
    }

    callSafely(() => {
      const pageHideWindow = iframeEl.contentWindow;
      if (!pageHideWindow) return;
      let bucket = this.pageHideHandlers.get(iframeEl);
      // Reparented / re-attached iframes call attachIframe again on the same
      // Window; skip if we already registered a handler for it.
      if (bucket) {
        for (const entry of bucket) {
          if (entry.win === pageHideWindow) return;
        }
      }
      const handler = () => {
        this.pageHideListener?.(iframeEl);
        const doc = dom.iframeDocument(iframeEl);
        if (doc) {
          this.mirror.removeNodeFromMap(doc);
        }
        // The WindowProxy belongs to the iframe's browsing context and survives
        // document navigations. Keep its mapping until the iframe is detached so
        // a cross-origin destination can relay its new snapshot to this iframe.
      };
      pageHideWindow.addEventListener('pagehide', handler);
      if (!bucket) {
        bucket = new Set();
        this.pageHideHandlers.set(iframeEl, bucket);
      }
      bucket.add({ win: pageHideWindow, handler });
    });

    this.loadListener?.(iframeEl);

    const loadedDoc = dom.iframeDocument(iframeEl);
    if (
      loadedDoc &&
      loadedDoc.adoptedStyleSheets &&
      loadedDoc.adoptedStyleSheets.length > 0
    )
      this.stylesheetManager.adoptStyleSheets(
        loadedDoc.adoptedStyleSheets,
        this.mirror.getId(loadedDoc),
      );
  }
  private handleMessage(message: MessageEvent | CrossOriginIframeMessageEvent) {
    const crossOriginMessageEvent = message as CrossOriginIframeMessageEvent;
    if (
      crossOriginMessageEvent.data.type !== 'rrweb' ||
      // To filter out the rrweb messages which are forwarded by some sites.
      crossOriginMessageEvent.origin !== crossOriginMessageEvent.data.origin
    )
      return;

    const iframeSourceWindow = message.source;
    if (!iframeSourceWindow || this.blockedRelayWindows.has(iframeSourceWindow))
      return;

    const iframeEl = this.crossOriginIframeMap.get(message.source);
    if (!iframeEl || this.releaseIfBlocked(iframeEl)) return;

    const transformedEvent = this.transformCrossOriginEvent(
      iframeEl,
      crossOriginMessageEvent.data.event,
    );

    if (transformedEvent)
      this.wrappedEmit(
        transformedEvent,
        crossOriginMessageEvent.data.isCheckout,
        crossOriginMessageEvent.data.nonInteractive === true,
        true,
      );
  }

  private transformCrossOriginEvent(
    iframeEl: HTMLIFrameElement,
    e: eventWithTime,
  ): eventWithTime | false {
    switch (e.type) {
      case EventType.FullSnapshot: {
        this.crossOriginIframeMirror.reset(iframeEl);
        this.crossOriginIframeStyleMirror.reset(iframeEl);
        /**
         * Replaces the original id of the iframe with a new set of unique ids
         */
        this.replaceIdOnNode(e.data.node, iframeEl);
        const rootId = e.data.node.id;
        this.crossOriginIframeRootIdMap.set(iframeEl, rootId);
        this.patchRootIdOnNode(e.data.node, rootId);
        this.trackIframeContent(iframeEl, e.data.node);
        return {
          timestamp: e.timestamp,
          type: EventType.IncrementalSnapshot,
          data: {
            source: IncrementalSource.Mutation,
            adds: [
              {
                parentId: this.mirror.getId(iframeEl),
                nextId: null,
                node: e.data.node,
              },
            ],
            removes: [],
            texts: [],
            attributes: [],
            isAttachIframe: true,
          },
        };
      }
      case EventType.Meta:
      case EventType.Load:
      case EventType.DomContentLoaded: {
        return false;
      }
      case EventType.Plugin: {
        return e;
      }
      case EventType.Custom: {
        this.replaceIds(
          e.data.payload as {
            id?: unknown;
            parentId?: unknown;
            previousId?: unknown;
            nextId?: unknown;
          },
          iframeEl,
          ['id', 'parentId', 'previousId', 'nextId'],
        );
        return e;
      }
      case EventType.IncrementalSnapshot: {
        switch (e.data.source) {
          case IncrementalSource.Mutation: {
            e.data.adds.forEach((n) => {
              this.replaceIds(n, iframeEl, [
                'parentId',
                'nextId',
                'previousId',
              ]);
              this.replaceIdOnNode(n.node, iframeEl);
              const rootId = this.crossOriginIframeRootIdMap.get(iframeEl);
              rootId && this.patchRootIdOnNode(n.node, rootId);
            });
            e.data.removes.forEach((n) => {
              this.replaceIds(n, iframeEl, ['parentId', 'id']);
            });
            e.data.attributes.forEach((n) => {
              this.replaceIds(n, iframeEl, ['id']);
            });
            e.data.texts.forEach((n) => {
              this.replaceIds(n, iframeEl, ['id']);
            });
            return e;
          }
          case IncrementalSource.Drag:
          case IncrementalSource.TouchMove:
          case IncrementalSource.MouseMove: {
            e.data.positions.forEach((p) => {
              this.replaceIds(p, iframeEl, ['id']);
            });
            return e;
          }
          case IncrementalSource.ViewportResize: {
            // can safely ignore these events
            return false;
          }
          case IncrementalSource.MediaInteraction:
          case IncrementalSource.MouseInteraction:
          case IncrementalSource.Scroll:
          case IncrementalSource.CanvasMutation: {
            this.replaceIds(e.data, iframeEl, ['id']);
            return e;
          }
          case IncrementalSource.Input: {
            this.replaceIds(e.data, iframeEl, ['id', 'selectedOptionIds']);
            return e;
          }
          case IncrementalSource.StyleSheetRule:
          case IncrementalSource.StyleDeclaration: {
            this.replaceIds(e.data, iframeEl, ['id']);
            this.replaceStyleIds(e.data, iframeEl, ['styleId']);
            return e;
          }
          case IncrementalSource.Font: {
            // fine as-is no modification needed
            return e;
          }
          case IncrementalSource.Selection: {
            e.data.ranges.forEach((range) => {
              this.replaceIds(range, iframeEl, ['start', 'end']);
            });
            return e;
          }
          case IncrementalSource.AdoptedStyleSheet: {
            this.replaceIds(e.data, iframeEl, ['id']);
            this.replaceStyleIds(e.data, iframeEl, ['styleIds']);
            e.data.styles?.forEach((style) => {
              this.replaceStyleIds(style, iframeEl, ['styleId']);
            });
            return e;
          }
        }
      }
    }
    return false;
  }

  private replace<T extends Record<string, unknown>>(
    iframeMirror: CrossOriginIframeMirror,
    obj: T,
    iframeEl: HTMLIFrameElement,
    keys: Array<keyof T>,
  ): T {
    for (const key of keys) {
      if (!Array.isArray(obj[key]) && typeof obj[key] !== 'number') continue;
      if (Array.isArray(obj[key])) {
        obj[key] = iframeMirror.getIds(
          iframeEl,
          obj[key] as number[],
        ) as T[keyof T];
      } else {
        (obj[key] as number) = iframeMirror.getId(iframeEl, obj[key] as number);
      }
    }

    return obj;
  }

  private replaceIds<T extends Record<string, unknown>>(
    obj: T,
    iframeEl: HTMLIFrameElement,
    keys: Array<keyof T>,
  ): T {
    return this.replace(this.crossOriginIframeMirror, obj, iframeEl, keys);
  }

  private replaceStyleIds<T extends Record<string, unknown>>(
    obj: T,
    iframeEl: HTMLIFrameElement,
    keys: Array<keyof T>,
  ): T {
    return this.replace(this.crossOriginIframeStyleMirror, obj, iframeEl, keys);
  }

  private replaceIdOnNode(
    node: serializedNodeWithId,
    iframeEl: HTMLIFrameElement,
  ) {
    this.replaceIds(node, iframeEl, ['id', 'rootId']);
    if ('childNodes' in node) {
      node.childNodes.forEach((child) => {
        this.replaceIdOnNode(child, iframeEl);
      });
    }
  }

  private patchRootIdOnNode(node: serializedNodeWithId, rootId: number) {
    if (node.type !== NodeType.Document && !node.rootId) node.rootId = rootId;
    if ('childNodes' in node) {
      node.childNodes.forEach((child) => {
        this.patchRootIdOnNode(child, rootId);
      });
    }
  }

  public removeIframeById(iframeId: number): void {
    const entry = this.attachedIframes.get(iframeId);
    // attachedIframes / mirror may both be empty for iframes removed
    // before first load; iframeElementsById covers that case.
    const iframe =
      entry?.element ||
      this.iframeElementsById.get(iframeId) ||
      (this.mirror.getNode(iframeId) as HTMLIFrameElement | null);

    this.iframeElementsById.delete(iframeId);

    if (iframe) this.releaseIframe(iframe);

    if (entry) {
      this.attachedIframes.delete(iframeId);
    }
  }

  // Walks up through parent frames so iframes nested in a blocked iframe are
  // blocked too.
  private isIframeBlocked(iframeEl: HTMLIFrameElement): boolean {
    let el: Element | null = iframeEl;
    while (el) {
      if (
        this.blockedDocuments.has(el.ownerDocument) ||
        isBlockedIncludingShadowHosts(el, this.blockClass, this.blockSelector)
      )
        return true;
      // The page embedding this recorder is not part of its recording.
      if (el.ownerDocument === document) break;
      try {
        el = el.ownerDocument.defaultView?.frameElement ?? null;
      } catch {
        el = null;
      }
    }
    return false;
  }

  private releaseIfBlocked(iframeEl: HTMLIFrameElement): boolean {
    if (!this.isIframeBlocked(iframeEl)) return false;
    this.releaseBlockedIframe(iframeEl);
    return true;
  }

  // Stops recording an iframe's document while keeping the iframe element
  // itself in the recording, where it is now serialized as a placeholder.
  private releaseBlockedIframe(iframeEl: HTMLIFrameElement): void {
    this.attachedDocuments
      .get(iframeEl)
      ?.forEach((doc) => this.blockedDocuments.add(doc));
    callSafely(() => {
      const doc = dom.iframeDocument(iframeEl);
      if (doc) this.blockedDocuments.add(doc);
    });
    this.blockedListener?.(iframeEl);
    if (this.relayingIframes.delete(iframeEl) && iframeEl.contentWindow)
      this.blockedRelayWindows.add(iframeEl.contentWindow);
    this.releaseIframe(iframeEl);
    this.crossOriginIframeMirror.reset(iframeEl);
    this.crossOriginIframeStyleMirror.reset(iframeEl);
    this.crossOriginIframeRootIdMap.delete(iframeEl);
    this.attachedIframes.forEach(({ element }, iframeId) => {
      if (element === iframeEl) this.attachedIframes.delete(iframeId);
    });
    this.iframeElementsById.forEach((element, iframeId) => {
      if (element === iframeEl) this.iframeElementsById.delete(iframeId);
    });
  }

  // Every event from an iframe's document passes through here (or through
  // handleMessage for cross-origin iframes), so a newly blocked iframe is
  // released before it can emit. This avoids rescanning tracked iframes on
  // every mutation batch of the parent page.
  public isBlockedDocument(doc: Document): boolean {
    if (doc === document) return false;
    if (this.blockedDocuments.has(doc)) return true;
    let frame: Element | null = null;
    try {
      frame = doc.defaultView?.frameElement ?? null;
    } catch {
      return false;
    }
    if (!frame || frame.localName !== 'iframe') return false;
    return this.releaseIfBlocked(frame as HTMLIFrameElement);
  }

  private trackedIframes(): Set<HTMLIFrameElement> {
    const tracked = new Set<HTMLIFrameElement>();
    this.attachedIframes.forEach(({ element }) => tracked.add(element));
    this.iframeElementsById.forEach((element) => tracked.add(element));
    return tracked;
  }

  // Blocking can be added after an iframe is tracked, and attribute mutations
  // on a blocked element are not recorded, so callers check again here.
  public releaseBlockedIframes(): void {
    this.trackedIframes().forEach((iframeEl) => this.releaseIfBlocked(iframeEl));
  }

  private releaseIframe(iframe: HTMLIFrameElement): void {
    const win = iframe.contentWindow;

    // Clear listeners for every Window this iframe ever held — host
    // may have swapped iframe.src before removal.
    const capturedWins = this.attachedWindows.get(iframe);
    if (capturedWins) {
      capturedWins.forEach((capturedWin) => {
        const handler = this.nestedIframeListeners.get(capturedWin);
        if (handler) {
          removeEventListenerSafely(capturedWin, 'message', handler);
          this.nestedIframeListeners.delete(capturedWin);
        }
        this.crossOriginIframeMap.delete(capturedWin);
      });
      this.attachedWindows.delete(iframe);
    }
    // Legacy/test path: nestedIframeListeners populated without
    // attachIframe (preserves SecurityError handling from #163).
    if (win && this.nestedIframeListeners.has(win)) {
      const handler = this.nestedIframeListeners.get(win)!;
      removeEventListenerSafely(win, 'message', handler);
      this.nestedIframeListeners.delete(win);
    }

    if (win) {
      this.crossOriginIframeMap.delete(win);
    }
    this.iframes.delete(iframe);
    this.relayingIframes.delete(iframe);

    this.disposeLoadListeners(iframe);
    this.removePageHideListener(iframe);

    // Walk captured docs so mirror.idNodeMap drops them even after
    // an iframe.src swap, then splice their MutationBuffers.
    const capturedDocs = this.attachedDocuments.get(iframe);
    if (capturedDocs) {
      capturedDocs.forEach((doc) => {
        callSafely(() => this.mirror.removeNodeFromMap(doc));
      });
      callSafely(() => findAndRemoveIframeBuffer(iframe, capturedDocs));
      this.attachedDocuments.delete(iframe);
    }
  }

  // Catches iframes removed inside a removed subtree (only the
  // ancestor's id appears in m.removes).
  public cleanupDetachedIframes(): void {
    if (!this.attachedIframes.size && !this.iframeElementsById.size) return;
    // Releasing a captured document can remove another iframe from the
    // mirror, even if we already checked that iframe earlier in the pass.
    // A checkout can drop an attachment while the listener map still
    // tracks the frame and its captured documents.
    let removed: boolean;
    do {
      removed = false;
      for (const frames of [this.attachedIframes, this.iframeElementsById]) {
        for (const id of frames.keys()) {
          if (this.mirror.has(id)) continue;
          this.removeIframeById(id);
          removed = true;
        }
      }
    } while (removed);
  }

  public reattachIframes(): void {
    this.releaseBlockedIframes();
    this.attachedIframes.forEach(({ content }, iframeId) => {
      // Verify the iframe ID is still in the mirror (still being tracked by rrweb)
      // If removed, the mirror would have been cleaned up via removeNodeFromMap()
      if (!this.mirror.has(iframeId)) {
        this.attachedIframes.delete(iframeId);
        return;
      }

      this.mutationCb({
        adds: [
          {
            parentId: iframeId,
            nextId: null,
            node: content,
          },
        ],
        removes: [],
        texts: [],
        attributes: [],
        isAttachIframe: true,
      });
    });
  }

  // A child only re-sends its full snapshot when asked; older children ignore
  // this message, so reattachIframes() remains the fallback.
  public requestCrossOriginFullSnapshots(): void {
    this.requestedIframes = new WeakSet();
    this.relayingIframes.forEach((iframeEl) =>
      this.requestCrossOriginFullSnapshot(iframeEl),
    );
  }

  // Same-origin iframe content is recorded after the full snapshot that asked
  // the relaying iframes, so cross-origin iframes nested in it are asked here.
  private requestNestedCrossOriginFullSnapshots(doc: Document): void {
    this.relayingIframes.forEach((iframeEl) => {
      if (
        iframeEl.ownerDocument === doc &&
        !this.requestedIframes.has(iframeEl)
      ) {
        this.requestCrossOriginFullSnapshot(iframeEl);
      }
    });
  }

  private requestCrossOriginFullSnapshot(iframeEl: HTMLIFrameElement): void {
    this.requestedIframes.add(iframeEl);
    callSafely(() => {
      iframeEl.contentWindow?.postMessage(
        { type: FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE },
        '*',
      );
    });
  }

  public destroy(): void {
    if (this.recordCrossOriginIframes) {
      removeEventListenerSafely(window, 'message', this.messageHandler);
    }

    // Clean up nested iframe listeners
    this.nestedIframeListeners.forEach((handler, contentWindow) => {
      removeEventListenerSafely(contentWindow, 'message', handler);
    });
    this.nestedIframeListeners.clear();

    // WeakMaps aren't iterable, so enumerate tracked iframes via the
    // id-keyed Maps and dispose pending load listeners + pagehide
    // handlers before dropping the WeakMaps. Otherwise stopRecording()
    // would leave DOM listeners + onceIframeLoaded timers live, allowing
    // a late iframe load to call wrappedEmit after recording stopped.
    const tracked = new Set<HTMLIFrameElement>();
    this.iframeElementsById.forEach((el) => tracked.add(el));
    this.attachedIframes.forEach(({ element }) => tracked.add(element));
    tracked.forEach((iframe) => {
      this.disposeLoadListeners(iframe);
      this.removePageHideListener(iframe);
    });

    this.crossOriginIframeMirror.reset();
    this.crossOriginIframeStyleMirror.reset();
    this.attachedIframes.clear();

    this.crossOriginIframeMap = new WeakMap();
    this.iframes = new WeakMap();
    this.crossOriginIframeRootIdMap = new WeakMap();
    this.loadListenerDisposers = new WeakMap();
    this.pageHideHandlers = new WeakMap();
    this.attachedDocuments = new WeakMap();
    this.blockedDocuments = new WeakSet();
    this.relayingIframes.clear();
    this.blockedRelayWindows = new WeakSet();
    this.attachedWindows = new WeakMap();
    this.iframeElementsById = new Map();
  }
}
