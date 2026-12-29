import type {
  throttleOptions,
  listenerHandler,
  hookResetter,
  blockClass,
  addedNodeMutation,
  DocumentDimension,
  IWindow,
  DeprecatedMirror,
  textMutation,
  IMirror,
} from '@posthog/rrweb-types';
import type { Mirror, SlimDOMOptions } from '@posthog/rrweb-snapshot';
import {
  isShadowRoot,
  IGNORED_NODE,
  classMatchesRegex,
} from '@posthog/rrweb-snapshot';
import { RRNode, RRIFrameElement, BaseRRNode } from '@posthog/rrdom';
import dom from '@posthog/rrweb-utils';

export function on(
  type: string,
  fn: EventListenerOrEventListenerObject,
  target: Document | IWindow = document,
): listenerHandler {
  const options = { capture: true, passive: true };
  target.addEventListener(type, fn, options);
  return () => removeEventListenerSafely(target, type, fn, options);
}

export function removeEventListenerSafely(
  target: Pick<EventTarget, 'removeEventListener'>,
  type: string,
  fn: EventListenerOrEventListenerObject,
  options?: boolean | EventListenerOptions,
): void {
  callSafely(() => {
    const removeEventListener = target.removeEventListener;
    if (typeof removeEventListener !== 'function') {
      return;
    }
    if (options === undefined) {
      removeEventListener.call(target, type, fn);
      return;
    }
    removeEventListener.call(target, type, fn, options);
  });
}

// https://github.com/rrweb-io/rrweb/pull/1695
// If an iframe is initially same-origin and observed, but later its
// location changes to a cross-origin URL (e.g. via document.location
// or a redirect), accessing properties on its contentWindow throws a
// SecurityError. This applies to cleanup calls like removeEventListener
// as well as the handler callbacks returned by `on()` above.
export function callSafely(fn: () => void): void {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'SecurityError')) {
      throw error;
    }
  }
}

// Runs a list of cleanup handlers to completion. A handler can be missing (a
// plugin observer that returned a non-function) or throw, and neither may stop
// the rest from releasing their observers and listeners. Deliberately not
// `callSafely` per handler: that rethrows anything but a SecurityError, which
// is what used to escape teardown and abort the callers below.
export function callAllSafely(fns: listenerHandler[]): void {
  fns.forEach((fn) => {
    if (typeof fn !== 'function') {
      return;
    }
    try {
      fn();
    } catch (e) {
      //
    }
  });
}

// https://github.com/rrweb-io/rrweb/pull/407
const DEPARTED_MIRROR_ACCESS_WARNING =
  'Please stop import mirror directly. Instead of that,' +
  '\r\n' +
  'now you can use replayer.getMirror() to access the mirror instance of a replayer,' +
  '\r\n' +
  'or you can use record.mirror to access the mirror instance during recording.';
/** @deprecated */
export let _mirror: DeprecatedMirror = {
  map: {},
  getId() {
    console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
    return -1;
  },
  getNode() {
    console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
    return null;
  },
  removeNodeFromMap() {
    console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
  },
  has() {
    console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
    return false;
  },
  reset() {
    console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
  },
};
if (typeof window !== 'undefined' && window.Proxy && window.Reflect) {
  _mirror = new Proxy(_mirror, {
    get(target, prop, receiver) {
      if (prop === 'map') {
        console.warn(DEPARTED_MIRROR_ACCESS_WARNING);
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

// copy from underscore and modified
export function throttle<T>(
  func: (arg: T) => void,
  wait: number,
  options: throttleOptions = {},
) {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let previous = 0;
  return function (...args: T[]): void {
    const now = Date.now();
    if (!previous && options.leading === false) {
      previous = now;
    }
    const remaining = wait - (now - previous);
    const context = this;
    if (remaining <= 0 || remaining > wait) {
      if (timeout) {
        clearTimeout(timeout);
        timeout = null;
      }
      previous = now;
      func.apply(context, args);
    } else if (!timeout && options.trailing !== false) {
      timeout = setTimeout(() => {
        previous = options.leading === false ? 0 : Date.now();
        timeout = null;
        func.apply(context, args);
      }, remaining);
    }
  };
}

type WindowWithZone = Window & {
  Zone?: {
    __symbol__?: (key: string) => string;
  };
};

/*
zone.js (Angular) patches `setTimeout`, and a timer scheduled while the Angular
zone is current keeps that zone busy: when the timer completes NgZone reports the
zone stable and `ApplicationRef.tick()` runs another change detection. A component
that writes one of the hooked properties on every change detection - a common
pattern in component libraries - then feeds itself, and the tab never settles.
zone.js keeps the unpatched globals on the window under the names it exposes
through `Zone.__symbol__`, the same escape hatch `@posthog/rrweb-utils` already
uses for patched DOM prototypes. Deferring on that timer keeps the hook out of the
zone's task bookkeeping; the forwarding to the original setter stays synchronous,
so the page sees no difference.
Resolved once, when the hook is installed, which covers both load orders: a
reference captured before zone.js loads is the native one anyway. It also means a
timer installed after that point, such as a test's fake timers, is not picked up.
`Zone` is an ordinary global that any page can define, so neither resolving the
timer nor calling it may reach the page: a lookup that throws would take
`hookSetter` - and with it the observer that installs the six hooks - down with
it, and a throw from the timer itself would land in the middle of the page's own
assignment, before it has been forwarded to the original setter. Both are
contained here; losing one recorded write beats breaking the write.
see: https://github.com/angular/angular/issues/26948
*/
export function getDeferral(
  win: Window & typeof globalThis,
): (callback: () => void) => void {
  let scheduleTimeout: typeof setTimeout | undefined =
    typeof win.setTimeout === 'function' ? win.setTimeout : undefined;
  try {
    const unpatchedName = (win as WindowWithZone).Zone?.__symbol__?.(
      'setTimeout',
    );
    const unpatched = unpatchedName
      ? (win as unknown as Record<string, unknown>)[unpatchedName]
      : undefined;
    if (typeof unpatched === 'function') {
      scheduleTimeout = unpatched as typeof setTimeout;
    }
  } catch {
    // noop
  }
  if (!scheduleTimeout) {
    return () => {
      // noop
    };
  }
  const schedule = scheduleTimeout;
  return (callback: () => void) => {
    try {
      // a bare reference needs `win` as its receiver, or browsers reject the call
      schedule.call(win, callback, 0);
    } catch {
      // noop
    }
  };
}

export function hookSetter<T>(
  target: T,
  key: string | number | symbol,
  d: PropertyDescriptor,
  isRevoked?: boolean,
  win: Window & typeof globalThis = window,
): hookResetter {
  const original = win.Object.getOwnPropertyDescriptor(target, key);
  const restore = () => hookSetter(target, key, original || {}, true);
  if (isRevoked) {
    win.Object.defineProperty(target, key, d);
    return restore;
  }
  const defer = getDeferral(win);
  win.Object.defineProperty(target, key, {
    set(value) {
      // put hooked setter into event loop to avoid of set latency
      defer(() => {
        // the accessors read inside `d.set` throw 'Illegal invocation'
        // when `this` is not a genuine native element (e.g. a proxy);
        // the page cannot observe this deferred call, so drop the
        // update rather than throw
        try {
          d.set!.call(this, value);
        } catch {
          // noop
        }
      });
      if (original && original.set) {
        // Runs synchronously in the page's assignment, so a throw escapes
        // to the host page. A proxy or `setPrototypeOf` fake sits on the
        // prototype chain, so `instanceof` can't screen `this`; the native
        // getter fails the same brand check as the setter. Probe it: a
        // throw means `this` isn't a real element (skip), else forward and
        // let a genuine setter throw (e.g. a file input) propagate. With
        // no getter to probe, forward unguarded rather than drop a real
        // write.
        if (original.get) {
          try {
            original.get.call(this);
          } catch {
            return;
          }
        }
        original.set.call(this, value);
      }
    },
  });
  return restore;
}

// guard against old third party libraries which redefine Date.now
let nowTimestamp: () => number = Date.now;

if (!(/*@__PURE__*/ /[1-9][0-9]{12}/.test(Date.now().toString()))) {
  // they have already redefined it! use a fallback
  nowTimestamp = () => new Date().getTime();
}
export { nowTimestamp };

export function getWindowScroll(win: Window): { left: number; top: number } {
  const doc = win.document;
  return {
    left: doc.scrollingElement
      ? doc.scrollingElement.scrollLeft
      : win.pageXOffset !== undefined
      ? win.pageXOffset
      : doc.documentElement.scrollLeft ||
        (doc?.body && dom.parentElement(doc.body)?.scrollLeft) ||
        doc?.body?.scrollLeft ||
        0,
    top: doc.scrollingElement
      ? doc.scrollingElement.scrollTop
      : win.pageYOffset !== undefined
      ? win.pageYOffset
      : doc?.documentElement.scrollTop ||
        (doc?.body && dom.parentElement(doc.body)?.scrollTop) ||
        doc?.body?.scrollTop ||
        0,
  };
}

// iOS WebKit shrinks innerWidth/innerHeight to the visual viewport while pinch-zoomed,
// which would replay the page in a tiny layout viewport. innerWidth includes the
// scrollbar, so it is only narrower than the layout viewport while zoomed in.
// visualViewport.scale is not enough: pages with initial-scale < 1 can zoom in at scale <= 1.
function getZoomedLayoutViewportSize(): { width: number; height: number } | null {
  // In quirks mode, body reports the layout viewport and documentElement reports the document size.
  const layoutEl =
    document.compatMode === 'CSS1Compat'
      ? document.documentElement
      : document.body;
  if (!layoutEl || !window.innerWidth || window.innerWidth >= layoutEl.clientWidth) {
    return null;
  }
  return {
    width: layoutEl.clientWidth,
    height: Math.max(window.innerHeight, layoutEl.clientHeight),
  };
}

export function getWindowHeight(): number {
  const zoomed = getZoomedLayoutViewportSize();
  if (zoomed) return zoomed.height;
  return (
    window.innerHeight ||
    (document.documentElement && document.documentElement.clientHeight) ||
    (document.body && document.body.clientHeight)
  );
}

export function getWindowWidth(): number {
  const zoomed = getZoomedLayoutViewportSize();
  if (zoomed) return zoomed.width;
  return (
    window.innerWidth ||
    (document.documentElement && document.documentElement.clientWidth) ||
    (document.body && document.body.clientWidth)
  );
}

/**
 * Returns the given node as an HTMLElement if it is one, otherwise the parent node as an HTMLElement
 * @param node - node to check
 * @returns HTMLElement or null
 */

export function closestElementOfNode(node: Node | null): HTMLElement | null {
  if (!node) {
    return null;
  }
  const el: HTMLElement | null =
    node.nodeType === node.ELEMENT_NODE
      ? (node as HTMLElement)
      : dom.parentElement(node);
  return el;
}

/**
 * Checks if the given element set to be blocked by rrweb
 * @param node - node to check
 * @param blockClass - class name to check
 * @param blockSelector - css selectors to check
 * @param checkAncestors - whether to search through parent nodes for the block class
 * @returns true/false if the node was blocked or not
 */
export function isBlocked(
  node: Node | null,
  blockClass: blockClass,
  blockSelector: string | null,
  checkAncestors: boolean,
): boolean {
  if (!node) {
    return false;
  }
  const el = closestElementOfNode(node);

  if (!el) {
    return false;
  }

  try {
    if (typeof blockClass === 'string') {
      if (dom.classList(el).contains(blockClass)) return true;
      if (checkAncestors && dom.closest(el, '.' + blockClass) !== null)
        return true;
    } else {
      if (classMatchesRegex(el, blockClass, checkAncestors)) return true;
    }
  } catch (e) {
    // e
  }
  if (blockSelector) {
    try {
      if (dom.matches(el, blockSelector)) return true;
      if (checkAncestors && dom.closest(el, blockSelector) !== null)
        return true;
    } catch (e) {
      // an invalid selector blocks nothing, matching _isBlockedElement
    }
  }
  return false;
}

// `isBlocked` with ancestors stops at a shadow root; this continues from each
// shadow host, because closest()/parentElement do not cross that boundary.
export function isBlockedIncludingShadowHosts(
  node: Node | null,
  blockClass: blockClass,
  blockSelector: string | null,
): boolean {
  // Match stateful patterns from zero without writing to the configured
  // regexp, whose lastIndex may be non-writable. Keep all flags, including y.
  const stateful =
    blockClass &&
    typeof blockClass !== 'string' &&
    (blockClass.global || blockClass.sticky)
      ? new RegExp(blockClass)
      : null;
  while (node) {
    if (stateful) stateful.lastIndex = 0;
    if (isBlocked(node, stateful || blockClass, blockSelector, true))
      return true;
    const root = 'getRootNode' in node ? dom.getRootNode(node) : null;
    node =
      root?.nodeType === Node.DOCUMENT_FRAGMENT_NODE
        ? dom.host(root as ShadowRoot)
        : null;
  }
  return false;
}

export function isSerialized(n: Node, mirror: Mirror): boolean {
  return mirror.getId(n) !== -1;
}

export function isIgnored(
  n: Node,
  mirror: Mirror,
  slimDOMOptions: SlimDOMOptions,
): boolean {
  if ((n as Element).tagName === 'TITLE' && slimDOMOptions.headTitleMutations) {
    // we do this check here but not in rrweb-snapshot
    // to block mutations/animations on the title.
    // the headTitleMutations option isn't intended to block recording of the initial value
    return true;
  }
  // The main part of the slimDOM check happens in
  // rrweb-snapshot::serializeNodeWithId
  return mirror.getId(n) === IGNORED_NODE;
}

export function isAncestorRemoved(target: Node, mirror: Mirror): boolean {
  if (isShadowRoot(target)) {
    return false;
  }
  const id = mirror.getId(target);
  if (!mirror.has(id)) {
    return true;
  }
  const parent = dom.parentNode(target);
  if (parent && parent.nodeType === target.DOCUMENT_NODE) {
    return false;
  }
  // if the root is not document, it means the node is not in the DOM tree anymore
  if (!parent) {
    return true;
  }
  return isAncestorRemoved(parent, mirror);
}

export function legacy_isTouchEvent(
  event: MouseEvent | TouchEvent | PointerEvent,
): event is TouchEvent {
  return Boolean((event as TouchEvent).changedTouches);
}

export function polyfill(win: Window & typeof globalThis = window): void {
  if ('NodeList' in win && !win.NodeList.prototype.forEach) {
    win.NodeList.prototype.forEach = Array.prototype
      .forEach as unknown as NodeList['forEach'];
  }

  if ('DOMTokenList' in win && !win.DOMTokenList.prototype.forEach) {
    win.DOMTokenList.prototype.forEach = Array.prototype
      .forEach as unknown as DOMTokenList['forEach'];
  }
}

type ResolveTree = {
  value: addedNodeMutation;
  children: ResolveTree[];
  parent: ResolveTree | null;
};

export function queueToResolveTrees(queue: addedNodeMutation[]): ResolveTree[] {
  const queueNodeMap: Record<number, ResolveTree> = {};
  const putIntoMap = (
    m: addedNodeMutation,
    parent: ResolveTree | null,
  ): ResolveTree => {
    const nodeInTree: ResolveTree = {
      value: m,
      parent,
      children: [],
    };
    queueNodeMap[m.node.id] = nodeInTree;
    return nodeInTree;
  };

  const queueNodeTrees: ResolveTree[] = [];
  for (const mutation of queue) {
    const { nextId, parentId } = mutation;
    if (nextId && nextId in queueNodeMap) {
      const nextInTree = queueNodeMap[nextId];
      if (nextInTree.parent) {
        const idx = nextInTree.parent.children.indexOf(nextInTree);
        nextInTree.parent.children.splice(
          idx,
          0,
          putIntoMap(mutation, nextInTree.parent),
        );
      } else {
        const idx = queueNodeTrees.indexOf(nextInTree);
        queueNodeTrees.splice(idx, 0, putIntoMap(mutation, null));
      }
      continue;
    }
    if (parentId in queueNodeMap) {
      const parentInTree = queueNodeMap[parentId];
      parentInTree.children.push(putIntoMap(mutation, parentInTree));
      continue;
    }
    queueNodeTrees.push(putIntoMap(mutation, null));
  }

  return queueNodeTrees;
}

export function iterateResolveTree(
  tree: ResolveTree,
  cb: (mutation: addedNodeMutation) => unknown,
): void {
  cb(tree.value);
  /**
   * The resolve tree was designed to reflect the DOM layout,
   * but we need append next sibling first, so we do a reverse
   * loop here.
   */
  for (let i = tree.children.length - 1; i >= 0; i--) {
    iterateResolveTree(tree.children[i], cb);
  }
}

export type AppendedIframe = {
  mutationInQueue: addedNodeMutation;
  builtNode: HTMLIFrameElement | RRIFrameElement;
};

export function isSerializedIframe<TNode extends Node | RRNode>(
  n: TNode,
  mirror: IMirror<TNode>,
): boolean {
  return Boolean(n.nodeName === 'IFRAME' && mirror.getMeta(n));
}

export function isSerializedStylesheet<TNode extends Node | RRNode>(
  n: TNode,
  mirror: IMirror<TNode>,
): boolean {
  return Boolean(
    n.nodeName === 'LINK' &&
      n.nodeType === n.ELEMENT_NODE &&
      (n as HTMLElement).getAttribute &&
      (n as HTMLElement).getAttribute('rel') === 'stylesheet' &&
      mirror.getMeta(n),
  );
}

export function getBaseDimension(
  node: Node,
  rootIframe: Node,
): DocumentDimension {
  const frameElement = node.ownerDocument?.defaultView?.frameElement;
  if (!frameElement || frameElement === rootIframe) {
    return {
      x: 0,
      y: 0,
      relativeScale: 1,
      absoluteScale: 1,
    };
  }

  const frameDimension = frameElement.getBoundingClientRect();
  const frameBaseDimension = getBaseDimension(frameElement, rootIframe);
  // the iframe element may have a scale transform
  const relativeScale = frameDimension.height / frameElement.clientHeight;
  return {
    x:
      frameDimension.x * frameBaseDimension.relativeScale +
      frameBaseDimension.x,
    y:
      frameDimension.y * frameBaseDimension.relativeScale +
      frameBaseDimension.y,
    relativeScale,
    absoluteScale: frameBaseDimension.absoluteScale * relativeScale,
  };
}

export function hasShadowRoot<T extends Node | RRNode>(
  n: T,
): n is T & { shadowRoot: ShadowRoot } {
  if (!n) return false;
  if (n instanceof BaseRRNode && 'shadowRoot' in n) {
    return Boolean(n.shadowRoot);
  }
  return Boolean(dom.shadowRoot(n as unknown as Element));
}

// Leaf nodes expose appendChild/removeChild too, but those methods throw.
export function canContainChildren(node: Node | RRNode): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE ||
    node.nodeType === Node.DOCUMENT_NODE ||
    node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
  );
}

export function getNestedRule(
  rules: CSSRuleList,
  position: number[],
): CSSGroupingRule | null {
  const rule = rules?.[position[0]] as CSSGroupingRule | null;
  if (!rule) {
    return null;
  }
  if (position.length === 1) {
    return rule;
  } else {
    return getNestedRule(rule.cssRules, position.slice(1));
  }
}

export function getPositionsAndIndex(nestedIndex: number[]): {
  positions: number[];
  index: number | undefined;
} {
  const positions = [...nestedIndex];
  const index = positions.pop();
  return { positions, index };
}

/**
 * Returns the latest mutation in the queue for each node.
 * @param mutations - mutations The text mutations to filter.
 * @returns The filtered text mutations.
 */
export function uniqueTextMutations(mutations: textMutation[]): textMutation[] {
  const idSet = new Set<number>();
  const uniqueMutations: textMutation[] = [];

  for (let i = mutations.length; i--; ) {
    const mutation = mutations[i];
    if (!idSet.has(mutation.id)) {
      uniqueMutations.push(mutation);
      idSet.add(mutation.id);
    }
  }

  return uniqueMutations;
}

export class StyleSheetMirror {
  private id = 1;
  private styleIDMap = new WeakMap<CSSStyleSheet, number>();
  private idStyleMap = new Map<number, CSSStyleSheet>();

  getId(stylesheet: CSSStyleSheet): number {
    return this.styleIDMap.get(stylesheet) ?? -1;
  }

  has(stylesheet: CSSStyleSheet): boolean {
    return this.styleIDMap.has(stylesheet);
  }

  /**
   * @returns If the stylesheet is in the mirror, returns the id of the stylesheet. If not, return the new assigned id.
   */
  add(stylesheet: CSSStyleSheet, id?: number): number {
    if (this.has(stylesheet)) return this.getId(stylesheet);
    let newId: number;
    if (id === undefined) {
      newId = this.id++;
    } else newId = id;
    this.styleIDMap.set(stylesheet, newId);
    this.idStyleMap.set(newId, stylesheet);
    return newId;
  }

  getStyle(id: number): CSSStyleSheet | null {
    return this.idStyleMap.get(id) || null;
  }

  reset(): void {
    this.styleIDMap = new WeakMap();
    this.idStyleMap = new Map();
    this.id = 1;
  }

  generateId(): number {
    return this.id++;
  }
}

/**
 * Get the direct shadow host of a node in shadow dom. Returns null if it is not in a shadow dom.
 */
export function getShadowHost(n: Node): Element | null {
  let shadowHost: Element | null = null;
  if (
    'getRootNode' in n &&
    dom.getRootNode(n)?.nodeType === Node.DOCUMENT_FRAGMENT_NODE &&
    dom.host(dom.getRootNode(n) as ShadowRoot)
  )
    shadowHost = dom.host(dom.getRootNode(n) as ShadowRoot);
  return shadowHost;
}

/**
 * Get the root shadow host of a node in nested shadow doms. Returns the node itself if it is not in a shadow dom.
 */
export function getRootShadowHost(n: Node): Node {
  let rootShadowHost: Node = n;

  let shadowHost: Element | null;
  // If n is in a nested shadow dom.
  while ((shadowHost = getShadowHost(rootShadowHost)))
    rootShadowHost = shadowHost;

  return rootShadowHost;
}

export function shadowHostInDom(n: Node): boolean {
  const doc = n.ownerDocument;
  if (!doc) return false;
  const shadowHost = getRootShadowHost(n);
  return dom.contains(doc, shadowHost);
}

export function inDom(n: Node): boolean {
  const doc = n.ownerDocument;
  if (!doc) return false;
  if (dom.contains(doc, n)) return true;
  // The common light-DOM path above stays unchanged. Read live connectivity
  // rather than walking shadow hosts (or retrying containment for detached nodes).
  const connected = dom.isConnected(n);
  return typeof connected === 'boolean' ? connected : shadowHostInDom(n);
}
