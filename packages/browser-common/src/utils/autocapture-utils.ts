import type { AutocaptureConfig, PostHogConfig, Properties } from '@posthog/types'
import { each, entries } from './general-utils'

import {
    anchoredCCRegex,
    anchoredSSNRegex,
    containsAnyCreditCardNumber,
    includes,
    isArray,
    isBoolean,
    isNullish,
    isString,
    isUndefined,
    maxCCLength,
    maxCheckedElementValueLength,
    passesLuhnCheck,
    removeCreditCardNumbers,
    trim,
} from '@posthog/core'
import { logger } from './logger'
import { getTargetingUrl, type UrlTargetingInstance } from './url-targeting-utils'
import { isElementNode, isShadowRoot, isTag, isTextNode } from './element-utils'

// Bound walks through very deep trees or cyclic, patched parentNode chains.
export const MAX_DOM_ANCESTOR_DEPTH = 1000

export function splitClassString(s: string): string[] {
    return s ? trim(s).split(/\s+/) : []
}

function checkForURLMatches(urlsList: (string | RegExp)[], instance?: UrlTargetingInstance): boolean {
    const url = getTargetingUrl(instance)
    return !!(url && urlsList && urlsList.some((regex) => url.match(regex)))
}

/*
 * Get the className of an element, accounting for edge cases where element.className is an object
 *
 * Because this is a string it can contain unexpected characters
 * So, this method safely splits the className and returns that array.
 */
export function getClassNames(el: Element): string[] {
    let className = ''
    switch (typeof el.className) {
        case 'string':
            className = el.className
            break
        // TODO: when is this ever used?
        case 'object': // handle cases where className might be SVGAnimatedString or some other type
            className =
                (el.className && 'baseVal' in el.className ? (el.className as any).baseVal : null) ||
                el.getAttribute('class') ||
                ''
            break
        default:
            className = ''
    }

    return splitClassString(className)
}

export function makeSafeText(s: string | null | undefined): string | null {
    return isNullish(s) ? null : makeEdgeSpacedSafeText(s).trim()
}

// keeps the edge spaces, so text nodes joined without a separator do not merge their words
function makeEdgeSpacedSafeText(s: string): string {
    if (s.length > maxCheckedElementValueLength) {
        return ''
    }
    const safeText = removeCreditCardNumbers(
        trim(s)
            // scrub potentially sensitive values
            .split(/(\s+)/)
            .filter((s) => shouldCaptureValue(s))
            .join('')
    )
    // each token passes alone, so a card number with some groups encoded is only seen in the whole text
    if (containsEncodedCreditCardNumber(safeText)) {
        return ''
    }
    return (
        safeText
            // normalize whitespace
            .replace(/[\r\n]/g, ' ')
            .replace(/[ ]+/g, ' ')
            // truncate
            .substring(0, 255)
    )
}

/*
 * Get the direct text content of an element, protecting against sensitive data collection.
 * Concats textContent of each of the element's text node children; this avoids potential
 * collection of sensitive data that could happen if we used element.textContent and the
 * element had sensitive child elements, since element.textContent includes child content.
 * Scrubs values that look like they could be sensitive (i.e. cc or ssn number).
 * @param {Element} el - element to get the text of
 * @returns {string} the element's direct text content
 */
export function getSafeText(el: Element): string {
    return getBudgetedSafeText(el, newSplitCCCheckBudget())
}

function getBudgetedSafeText(el: Element, budget: SplitCCCheckBudget): string {
    return trim(removeSplitCreditCardNumbers(el, getDirectSafeText(el, isSensitiveElement), budget))
}

function getDirectSafeText(el: Element, isExcluded: (el: Element) => boolean): string {
    const texts: string[] = []

    if (shouldCaptureElement(el) && !isExcluded(el) && el.childNodes && el.childNodes.length) {
        each(el.childNodes, function (child) {
            const slot = child.assignedSlot
            if (isTextNode(child) && child.textContent && !(slot && isExcluded(slot))) {
                texts.push(makeEdgeSpacedSafeText(child.textContent))
            }
        })
    }

    // the text nodes are different digit groups, so a card number split across them is looked for
    // with a space between them
    const spacedText = texts.join(' ')
    if (spacedText.length > maxCheckedElementValueLength) {
        return ''
    }
    const spacedSafeText = removeCreditCardNumbers(spacedText)
    if (containsEncodedCreditCardNumber(spacedSafeText)) {
        return ''
    }
    return spacedSafeText === spacedText ? texts.join('') : spacedSafeText
}

export function getEventTarget(e: Event): Element | null {
    // https://developer.mozilla.org/en-US/docs/Web/API/Event/target#Compatibility_notes
    if (isUndefined(e.target)) {
        return (e.srcElement as Element) || null
    } else {
        if ((e.target as HTMLElement)?.shadowRoot) {
            return (e.composedPath()[0] as Element) || null
        }
        return (e.target as Element) || null
    }
}

export const autocaptureCompatibleElements = ['a', 'button', 'form', 'input', 'select', 'textarea', 'label']

/*
 if there is no config, then all elements are allowed
 if there is a config, and there is an allow list, then only elements in the allow list are allowed
 assumes that some other code is checking this element's parents
 */
function checkIfElementTreePassesElementAllowList(
    elements: Element[],
    autocaptureConfig: AutocaptureConfig | undefined
): boolean {
    const allowlist = autocaptureConfig?.element_allowlist
    if (isUndefined(allowlist)) {
        // everything is allowed, when there is no allow list
        return true
    }

    // check each element in the tree
    // if any of the elements are in the allow list, then the tree is allowed
    for (const el of elements) {
        if (allowlist.some((elementType) => el.tagName.toLowerCase() === elementType)) {
            return true
        }
    }

    // otherwise there is an allow list and this element tree didn't match it
    return false
}

export function elementMatchesCSSSelector(el: Element, selector: string): boolean {
    const matches =
        el.matches ||
        (el as any).matchesSelector ||
        (el as any).msMatchesSelector ||
        (el as any).mozMatchesSelector ||
        (el as any).webkitMatchesSelector ||
        (el as any).oMatchesSelector
    try {
        return matches ? matches.call(el, selector) : false
    } catch {
        return false
    }
}

/*
 if there is no selector list (i.e. it is undefined), then any elements matches
 if there is an empty list, then no elements match
 if there is a selector list, then check it against each element provided
 */
function checkIfElementsMatchCSSSelector(elements: Element[], selectorList: string[] | undefined): boolean {
    if (isUndefined(selectorList)) {
        // everything is allowed, when there is no selector list
        return true
    }

    for (const el of elements) {
        if (selectorList.some((selector) => elementMatchesCSSSelector(el, selector))) {
            return true
        }
    }

    return false
}

export function getParentElement(curEl: Element): Element | false {
    const parentNode = curEl.parentNode
    if (!parentNode || !isElementNode(parentNode)) return false
    return parentNode
}

export const DEFAULT_AUTOCAPTURE_IGNORE_LIST = ['.ph-no-autocapture', '[data-ph-no-autocapture]']
// pagers and carousel controls are built to be clicked repeatedly, in words or in arrow glyphs
const DEFAULT_CONTENT_IGNORELIST = [
    'next',
    'previous',
    'prev',
    '>',
    '<',
    '→',
    '←',
    '›',
    '‹',
    '»',
    '«',
    '▶',
    '◀',
    '❯',
    '❮',
]
// +/- steppers are built to be clicked repeatedly; enabled from the 2026-05-30 config defaults
export const DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS = /* @__PURE__ */ (() => [
    ...DEFAULT_CONTENT_IGNORELIST,
    '+',
    '-',
    '−',
    '–',
])()
// the cap guards against over-long user lists. it clears our own longest default list with room
// to spare, so copying the defaults and adding a few keywords of your own still works
const MAX_CONTENT_IGNORELIST_ENTRIES = /* @__PURE__ */ (() => DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS.length + 10)()

interface ElementWithText {
    safeText: string
    ariaLabel: string
}

const INTERACTIVE_TAGS = ['button', 'a', 'input', 'select', 'textarea', 'label']
const INTERACTIVE_ROLES = ['button', 'link', 'tab', 'menuitem', 'option']

// symbol keywords (e.g. +, -, >) match exactly so we don't suppress "sign-up", "5 > 3", "C++", etc.
// a shipped word keyword matches whole words wherever it appears, including inside a list the user
// built themselves, so "prev" doesn't suppress "preview"; any other word keyword the user adds keeps
// matching as a substring
const matchesContentKeyword = (text: string, keyword: string): boolean => {
    if (!/[a-z0-9]/i.test(keyword)) {
        return text === keyword
    }
    return includes(DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS, keyword)
        ? new RegExp(`\\b${keyword}\\b`).test(text)
        : text.includes(keyword)
}

function shouldIgnoreByContent(contentIgnorelist: true | string[], { safeText, ariaLabel }: ElementWithText): boolean {
    let keywords: string[]
    if (contentIgnorelist === true) {
        keywords = DEFAULT_CONTENT_IGNORELIST
    } else if (isArray(contentIgnorelist)) {
        if (contentIgnorelist.length > MAX_CONTENT_IGNORELIST_ENTRIES) {
            logger.error(
                `[PostHog] content_ignorelist array cannot exceed ${MAX_CONTENT_IGNORELIST_ENTRIES} items. Use css_selector_ignorelist for more complex matching.`
            )
            return false
        }
        keywords = contentIgnorelist.map((k) => k.toLowerCase())
    } else {
        return false
    }

    return keywords.some(
        (keyword) => matchesContentKeyword(safeText, keyword) || matchesContentKeyword(ariaLabel, keyword)
    )
}

const isInteractiveElement = (el: Element): boolean =>
    includes(INTERACTIVE_TAGS, el.tagName.toLowerCase()) ||
    includes(INTERACTIVE_ROLES, (el.getAttribute('role') || '').toLowerCase())

// keywords describe the control that was clicked, so we read the label of the nearest interactive
// ancestor: a region labelled "Featured carousel" must not suppress the "Buy now" button inside it
function clickedControlText(el: Element, targetElementList: Element[]): ElementWithText {
    for (const candidate of targetElementList) {
        if (isInteractiveElement(candidate)) {
            return controlLabelText(candidate)
        }
    }

    // a non-semantic control is often a cursor:pointer wrapper, the same rule shouldCaptureDomEvent uses. cursor
    // inherits, so we walk the contiguous pointer run from the click target up and stop at its first labelled element.
    for (const candidate of targetElementList) {
        try {
            if (window?.getComputedStyle(candidate).getPropertyValue('cursor') !== 'pointer') {
                break
            }
        } catch {
            break
        }
        const label = controlLabelText(candidate)
        if (label.safeText || label.ariaLabel) {
            return label
        }
    }

    return controlLabelText(el)
}

// a control inside an editor is still a labelled control; only form fields and editing hosts are unreadable
function isLabelExcluded(node: Element): boolean {
    return isSensitiveFormField(node) || contentEditableState(node) === true
}

// the label is read from the control's whole subtree, so it never depends on which descendant was clicked.
// a control's own aria-label wins; an icon's aria-label inside it is used only when the control has no text
function controlLabelText(control: Element): ElementWithText {
    let text = ''
    let firstAriaLabel = ''
    const collect = (node: Element) => {
        if (isElementNode(node) && shouldCaptureElement(node) && !isLabelExcluded(node)) {
            text += ` ${getDirectSafeText(node, isLabelExcluded)}`
            firstAriaLabel = firstAriaLabel || node.getAttribute('aria-label') || ''
            each(node.childNodes, collect)
        }
    }
    collect(control)

    text = text.replace(/\s+/g, ' ')
    // when a split card number blanks the label, its words still match the content ignore list, without any digits
    text =
        trim(removeSplitCreditCardNumbers(control, text, newSplitCCCheckBudget())) ||
        trim(text.replace(/[0-9][0-9\s-]*/g, ' ').replace(/\s+/g, ' '))
    const safeText = (shouldCaptureValue(text) ? text : '').toLowerCase()
    const ariaLabel = control.getAttribute('aria-label') || (safeText ? '' : firstAriaLabel)

    return { safeText, ariaLabel: trim(ariaLabel).toLowerCase() }
}

// dead click capture does not run through autocapture's ph-no-capture check,
// so we include it here so that ph-no-capture also suppresses dead click capture
const DEFAULT_DEAD_CLICK_IGNORE_LIST = ['.ph-no-deadclick', '.ph-no-capture']
export function shouldCaptureDeadClick(el: Element | null, _config: PostHogConfig['capture_dead_clicks']) {
    const win = typeof window === 'undefined' ? undefined : window
    if (!win || cannotCheckForAutocapture(el)) {
        return false
    }

    const selectorIgnoreList = isBoolean(_config)
        ? DEFAULT_DEAD_CLICK_IGNORE_LIST
        : (_config?.css_selector_ignorelist ?? DEFAULT_DEAD_CLICK_IGNORE_LIST)

    const { targetElementList, isComplete } = getElementAndParentsForElement(el, false)
    if (!isComplete) return false

    // we don't capture if we match the ignore list
    return !checkIfElementsMatchCSSSelector(targetElementList, selectorIgnoreList)
}

// autocapture check will already filter for ph-no-capture,
// but we include it here to protect against future changes accidentally removing that check
const DEFAULT_RAGE_CLICK_IGNORE_LIST = ['.ph-no-rageclick', '.ph-no-capture']

const TEXT_SELECTION_INPUT_TYPES = ['', 'text', 'search', 'email', 'password', 'url', 'tel', 'number']

function contentEditableState(el: Element): boolean | undefined {
    const contentEditable = el.getAttribute?.('contenteditable')?.toLowerCase()
    if (contentEditable === 'true' || contentEditable === '' || contentEditable === 'plaintext-only') {
        return true
    }
    return contentEditable === 'false' ? false : undefined
}

function isContentEditableTarget(el: Element, falseEndsInheritance = false): boolean {
    if ((el as Partial<HTMLElement>).isContentEditable) {
        return true
    }
    // not every DOM implements isContentEditable (jsdom does not)
    const seen = new Set<Element>()
    let curEl: Element | null = el
    while (curEl) {
        if (seen.size >= MAX_DOM_ANCESTOR_DEPTH || seen.has(curEl)) {
            return true
        }
        seen.add(curEl)
        const editable = contentEditableState(curEl)
        if (editable || (editable === false && falseEndsInheritance)) {
            return editable
        }
        const parent: ParentNode | null = curEl.assignedSlot || curEl.parentNode
        curEl = isShadowRoot(parent) ? parent.host : parent && isElementNode(parent) ? parent : null
    }
    return false
}

// repeated fast clicks on a text-editing surface are double/triple-click text selection, not rage
export function isTextSelectionTarget(el: Element | null): boolean {
    if (!el || !isElementNode(el)) {
        return false
    }
    if (isTag(el, 'textarea')) {
        return true
    }
    if (isTag(el, 'input')) {
        return includes(TEXT_SELECTION_INPUT_TYPES, (el.getAttribute('type') || '').toLowerCase())
    }
    // the ancestor walk fails closed for privacy; here the browser's own answer wins when it has one
    const nativeEditable = (el as Partial<HTMLElement>).isContentEditable
    return isBoolean(nativeEditable) ? nativeEditable : isContentEditableTarget(el, true)
}

export function shouldCaptureRageclick(el: Element | null, _config: PostHogConfig['rageclick']) {
    const win = typeof window === 'undefined' ? undefined : window
    if (!win || cannotCheckForAutocapture(el)) {
        return false
    }

    let selectorIgnoreList: string[] | boolean
    let contentIgnorelist: boolean | string[] | undefined
    let ignoreTextSelection: boolean
    if (isBoolean(_config)) {
        selectorIgnoreList = _config ? DEFAULT_RAGE_CLICK_IGNORE_LIST : false
        // every project below the 2025-11-30 defaults resolves to rageclick: true, so filtering stays off
        // here to keep capturing what they always have; opt in with { content_ignorelist: true }
        contentIgnorelist = undefined
        ignoreTextSelection = false
    } else {
        selectorIgnoreList = _config?.css_selector_ignorelist ?? DEFAULT_RAGE_CLICK_IGNORE_LIST
        contentIgnorelist = _config?.content_ignorelist
        ignoreTextSelection = _config?.ignore_text_selection ?? false
    }

    if (selectorIgnoreList === false) {
        return false
    }

    if (ignoreTextSelection && isTextSelectionTarget(el)) {
        return false
    }

    const { targetElementList, isComplete } = getElementAndParentsForElement(el, false)
    if (!isComplete) return false

    if (contentIgnorelist && shouldIgnoreByContent(contentIgnorelist, clickedControlText(el, targetElementList))) {
        return false
    }

    // we don't capture if we match the ignore list
    return !checkIfElementsMatchCSSSelector(targetElementList, selectorIgnoreList)
}

const cannotCheckForAutocapture = (el: Element | null) => {
    return !el || isTag(el, 'html') || !isElementNode(el)
}

const getElementAndParentsForElement = (el: Element, captureOnAnyElement: false | true | undefined) => {
    const win = typeof window === 'undefined' ? undefined : window
    if (!win || cannotCheckForAutocapture(el)) {
        return { parentIsUsefulElement: false, targetElementList: [], isComplete: false }
    }

    let parentIsUsefulElement = false
    const targetElementList: Element[] = [el]
    let curEl: Element = el
    const seen = new Set<Element>([el])
    while (!isTag(curEl, 'body')) {
        const parent: ParentNode | null = curEl.assignedSlot || curEl.parentNode
        const parentNode: Element | null = isShadowRoot(parent)
            ? parent.host
            : parent && isElementNode(parent)
              ? parent
              : null
        if (!parentNode) break
        if (seen.has(parentNode) || seen.size >= MAX_DOM_ANCESTOR_DEPTH) {
            return { parentIsUsefulElement, targetElementList, isComplete: false }
        }
        seen.add(parentNode)
        if (isShadowRoot(parent)) {
            targetElementList.push(parentNode)
            curEl = parentNode
            continue
        }
        if (captureOnAnyElement || autocaptureCompatibleElements.indexOf(parentNode.tagName.toLowerCase()) > -1) {
            parentIsUsefulElement = true
        } else {
            try {
                const compStyles = win.getComputedStyle(parentNode)
                if (compStyles && compStyles.getPropertyValue('cursor') === 'pointer') {
                    parentIsUsefulElement = true
                }
            } catch {}
        }

        targetElementList.push(parentNode)
        curEl = parentNode
    }
    return { parentIsUsefulElement, targetElementList, isComplete: true }
}

// dead-click skips a click only when the click target is — or is inside — an <a>.
// Anchors navigate / download / open a new window via the browser, and we have no
// observable signal for those actions (no DOM mutation, no scroll). For every other
// element (button, input, select, textarea, label, custom JS-handled divs, etc.) we
// rely on the existing mutation / scroll / selection / visibility observers — if the
// app's JS handler ran, those catch the effect; if it didn't, dead-click correctly
// surfaces the bug. A click on a broken <button> with no handler should still flag.
export function shouldSkipDeadClick(el: Element | null): boolean {
    const win = typeof window === 'undefined' ? undefined : window
    if (!win || cannotCheckForAutocapture(el)) {
        return false
    }
    const { targetElementList, isComplete } = getElementAndParentsForElement(el, false)
    return !isComplete || targetElementList.some((node) => isTag(node, 'a'))
}

/*
 * Check whether a DOM event should be "captured" or if it may contain sensitive data
 * using a variety of heuristics.
 * @param {Element} el - element to check
 * @param {Event} event - event to check
 * @param {Object} autocaptureConfig - autocapture config
 * @param {boolean} captureOnAnyElement - whether to capture on any element, clipboard autocapture doesn't restrict to "clickable" elements
 * @param {string[]} allowedEventTypes - event types to capture, normally just 'click', but some autocapture types react to different events, some elements have fixed events (e.g., form has "submit")
 * @returns {boolean} whether the event should be captured
 */
export function shouldCaptureDomEvent(
    el: Element,
    event: Event,
    autocaptureConfig: AutocaptureConfig | undefined = undefined,
    captureOnAnyElement?: boolean,
    allowedEventTypes?: string[],
    instance?: UrlTargetingInstance
): boolean {
    const win = typeof window === 'undefined' ? undefined : window
    if (!win || cannotCheckForAutocapture(el)) {
        return false
    }

    if (autocaptureConfig?.url_allowlist) {
        // if the current URL is not in the allow list, don't capture
        if (!checkForURLMatches(autocaptureConfig.url_allowlist, instance)) {
            return false
        }
    }

    if (autocaptureConfig?.url_ignorelist) {
        // if the current URL is in the ignore list, don't capture
        if (checkForURLMatches(autocaptureConfig.url_ignorelist, instance)) {
            return false
        }
    }

    if (autocaptureConfig?.dom_event_allowlist) {
        const allowlist = autocaptureConfig.dom_event_allowlist
        if (allowlist && !allowlist.some((eventType) => event.type === eventType)) {
            return false
        }
    }

    const { parentIsUsefulElement, targetElementList, isComplete } = getElementAndParentsForElement(
        el,
        captureOnAnyElement
    )
    if (!isComplete) return false

    if (!checkIfElementTreePassesElementAllowList(targetElementList, autocaptureConfig)) {
        return false
    }

    if (!checkIfElementsMatchCSSSelector(targetElementList, autocaptureConfig?.css_selector_allowlist)) {
        return false
    }

    const selectorIgnoreList = autocaptureConfig?.css_selector_ignorelist ?? DEFAULT_AUTOCAPTURE_IGNORE_LIST
    if (checkIfElementsMatchCSSSelector(targetElementList, selectorIgnoreList)) {
        return false
    }

    try {
        const compStyles = win.getComputedStyle(el)
        if (compStyles && compStyles.getPropertyValue('cursor') === 'pointer' && event.type === 'click') {
            return true
        }
    } catch {}

    const tag = el.tagName.toLowerCase()
    switch (tag) {
        case 'html':
            return false
        case 'form':
            return (allowedEventTypes || ['submit']).indexOf(event.type) >= 0
        case 'input':
        case 'select':
        case 'textarea':
            return (allowedEventTypes || ['change', 'click']).indexOf(event.type) >= 0
        default:
            if (parentIsUsefulElement) return (allowedEventTypes || ['click']).indexOf(event.type) >= 0
            // exact "true" on purpose: click admission stays as it was, contentEditableState is the wider privacy check
            return (
                (allowedEventTypes || ['click']).indexOf(event.type) >= 0 &&
                (autocaptureCompatibleElements.indexOf(tag) > -1 || el.getAttribute('contenteditable') === 'true')
            )
    }
}

export function isAutocapturePrivacyBlocked(el: Element, ignorelist: string[] = []): boolean {
    const seen = new Set<Node>()
    let depth = 0
    let curEl: Element | null = el
    while (curEl) {
        // Abnormal (too deep or cyclic) chain: we can't finish the sensitivity
        // checks, so fail closed and don't capture.
        if (depth++ >= MAX_DOM_ANCESTOR_DEPTH || seen.has(curEl)) {
            return true
        }
        seen.add(curEl)

        if (isPrivacyBlockingElement(curEl, ignorelist)) {
            return true
        }
        const parent: ParentNode | null = curEl.assignedSlot || curEl.parentNode
        curEl = isShadowRoot(parent) ? parent.host : parent && isElementNode(parent) ? parent : null
    }
    return false
}

// ignorelist is css_selector_ignorelist: only copied-text checks pass it, every other caller keeps the class rule
function isPrivacyBlockingElement(el: Element, ignorelist: string[]): boolean {
    const classes = getClassNames(el)
    return (
        includes(classes, 'ph-sensitive') ||
        includes(classes, 'ph-no-capture') ||
        ignorelist.some((selector) => elementMatchesCSSSelector(el, selector))
    )
}

/*
 * Check whether a selection touches text that autocapture must not send.
 * A selection can start outside a ph-no-capture or ph-sensitive element and run into it,
 * so every element the selection's ranges intersect is checked, not only the event target.
 * Elements matching css_selector_ignorelist are checked the same way, because their text is still copied.
 * @param {Selection} selection - the selection to check
 * @param {string[]} ignorelist - css_selector_ignorelist (or its default) to apply to every selected element
 * @returns {boolean} whether the selection is inside, or intersects, a privacy-blocked element
 */
export function isSelectionPrivacyBlocked(selection: Selection, ignorelist: string[] = []): boolean {
    const scanned = new Set<Node>()
    for (let i = 0; i < (selection.rangeCount || 0); i++) {
        const range = selection.getRangeAt(i)
        // Ancestors of the start boundary contain part of the range but come before it in document order.
        const startElement = closestComposedElement(range.startContainer)
        if (startElement && isAutocapturePrivacyBlocked(startElement, ignorelist)) {
            return true
        }
        // WebKit reports a selection inside a shadow root, and browsers report one inside an input or textarea,
        // as a range collapsed just before the host or control, while Selection.toString() still returns the text.
        if (range.collapsed) {
            const { startContainer, startOffset } = range
            const holder = isCharacterDataLike(startContainer)
                ? startContainer
                : startContainer.childNodes[startOffset] || startContainer
            if (isNodePrivacyBlocked(holder, scanned, ignorelist)) {
                return true
            }
            continue
        }
        // Every node between the two boundaries in document order is in the range, so one linear walk
        // covers the rest without Range.intersectsNode (missing in IE11, and per-node work in Chromium).
        const end = boundaryNode(range.endContainer, range.endOffset)
        for (
            let node = boundaryNode(range.startContainer, range.startOffset, true);
            node && node !== end;
            node = node.firstChild || nodeAfterSubtree(node)
        ) {
            if (isNodePrivacyBlocked(node, scanned, ignorelist)) {
                return true
            }
        }
    }
    return false
}

// Masking follows the composed tree, like isAutocapturePrivacyBlocked: a slotted node is masked by its slot's
// ancestors, and a host's open shadow tree can hold masked text that Selection.toString() still returns.
// The whole shadow tree is checked because ranges can't say which part of it is selected, so this fails closed.
function isNodePrivacyBlocked(node: Node, scanned: Set<Node>, ignorelist: string[]): boolean {
    const slot = (node as Element | Text).assignedSlot
    if (slot && isAutocapturePrivacyBlocked(slot, ignorelist)) {
        return true
    }
    if (!isElementNode(node)) {
        return false
    }
    if (isPrivacyBlockingElement(node, ignorelist)) {
        return true
    }
    if (node.shadowRoot && isSubtreePrivacyBlocked(node.shadowRoot, scanned, ignorelist)) {
        return true
    }
    // Light DOM nodes projected into a slot are rendered, and selected, as part of the shadow tree.
    const assigned = (isTag(node, 'slot') && (node as HTMLSlotElement).assignedNodes?.()) || []
    for (let i = 0; i < assigned.length; i++) {
        const assignedNode = assigned[i]
        if (assignedNode && isSubtreePrivacyBlocked(assignedNode, scanned, ignorelist)) {
            return true
        }
    }
    return false
}

// Nested hosts slot each other's light DOM, so a subtree can be reached from more than one shadow tree.
// Each one is walked once per selection, which keeps the scan linear however deeply hosts nest.
function isSubtreePrivacyBlocked(root: Node, scanned: Set<Node>, ignorelist: string[]): boolean {
    if (scanned.has(root)) {
        return false
    }
    for (let node: Node | null = root; node;) {
        const skipChildren = scanned.has(node)
        if (!skipChildren && isNodePrivacyBlocked(node, scanned, ignorelist)) {
            return true
        }
        node = nextNodeInSubtree(node, root, skipChildren || scanned.has(node))
    }
    scanned.add(root)
    return false
}

function nextNodeInSubtree(node: Node, root: Node, skipChildren: boolean): Node | null {
    if (node.firstChild && !skipChildren) {
        return node.firstChild
    }
    for (let current: Node | null = node; current && current !== root; current = current.parentNode) {
        if (current.nextSibling) {
            return current.nextSibling
        }
    }
    return null
}

function closestComposedElement(node: Node): Element | null {
    if (isElementNode(node)) {
        return node
    }
    if (isShadowRoot(node)) {
        return node.host
    }
    const parent = node.parentNode
    return isShadowRoot(parent) ? parent.host : isElementNode(parent) ? parent : null
}

// The first node at or after a range boundary in document order. In text, comment and processing-instruction
// nodes the offset counts characters, so the boundary resolves to the node itself at the start (it is in the
// range) and to the node after it at the end (exclusive). Elsewhere the offset indexes child nodes.
function boundaryNode(container: Node, offset: number, isStart = false): Node | null {
    if (isCharacterDataLike(container)) {
        return isStart ? container : nodeAfterSubtree(container)
    }
    return container.childNodes[offset] || nodeAfterSubtree(container)
}

function isCharacterDataLike(node: Node): boolean {
    const type = node.nodeType
    return type === 3 || type === 4 || type === 7 || type === 8
}

function nodeAfterSubtree(node: Node): Node | null {
    let current: Node | null = node
    while (current && !current.nextSibling) {
        current = current.parentNode
    }
    return current ? current.nextSibling : null
}

/*
 * Check whether a DOM element should be "captured" or if it may contain sensitive data
 * using a variety of heuristics.
 * @param {Element} el - element to check
 * @returns {boolean} whether the element should be captured
 */
export function shouldCaptureElement(el: Element): boolean {
    if (isAutocapturePrivacyBlocked(el)) return false

    if (includes(getClassNames(el), 'ph-include')) {
        return true
    }

    // don't include hidden or password fields
    const type = (el as HTMLInputElement).type || ''
    if (isString(type)) {
        // it's possible for el.type to be a DOM element if el is a form with a child input[name="type"]
        switch (type.toLowerCase()) {
            case 'hidden':
                return false
            case 'password':
                return false
        }
    }

    // filter out data from fields that look like sensitive fields
    const name = (el as HTMLInputElement).name || el.id || ''
    // See https://github.com/posthog/posthog-js/issues/165
    // Under specific circumstances a bug caused .replace to be called on a DOM element
    // instead of a string, removing the element from the page. Ensure this issue is mitigated.
    if (isString(name)) {
        // it's possible for el.name or el.id to be a DOM element if el is a form with a child input[name="name"]
        const sensitiveNameRegex =
            /^cc|cardnum|ccnum|creditcard|csc|cvc|cvv|exp|pass|pwd|routing|seccode|securitycode|securitynum|socialsec|socsec|ssn/i
        if (sensitiveNameRegex.test(name.replace(/[^a-zA-Z0-9]/g, ''))) {
            return false
        }
    }

    return true
}

/*
 * Check whether a DOM element is 'sensitive' and we should only capture limited data.
 * An element inside an editable element is sensitive, including parts of it marked contenteditable="false".
 * @param {Element} el - element to check
 * @returns {boolean} whether the element should be captured
 */
export function isSensitiveElement(el: Element): boolean {
    return isSensitiveFormField(el) || isContentEditableTarget(el)
}

function isSensitiveFormField(el: Element): boolean {
    // don't send data from inputs or similar elements since there will always be
    // a risk of clientside javascript placing sensitive data in attributes
    const allowedInputTypes = ['button', 'checkbox', 'submit', 'reset']
    return (
        (isTag(el, 'input') && !allowedInputTypes.includes((el as HTMLInputElement).type)) ||
        isTag(el, 'select') ||
        isTag(el, 'textarea')
    )
}

// Network bodies are free-form strings, so only inspect complete, delimited number-like runs.
const networkCCCandidateRegex = /(^|[^0-9A-Za-z_])([0-9][0-9 -]*[0-9])(?=$|[^0-9A-Za-z_])/g
const networkCCLengths = [16, 15, 14, 13]
const maxSplitCCCheckLength = 100000
const maxSplitCCCheckNodes = 10000
const maxUrlDecodeRounds = 4
const maxRepeatedlyDecodedLength = 4096

// Network bodies exclude invalid SSN/ITIN groups and candidates within longer digit runs.
const networkSSNPattern = `(?!000|666)[0-9]{3}-?(?!00)[0-9]{2}-?(?!0000)[0-9]{4}`
const networkSSNCandidateRegex = new RegExp(`(^|[^0-9])(${networkSSNPattern})(?=$|([^0-9]))`, 'g')
const identifierCharacterRegex = /[0-9A-Za-z_]/

function containsCreditCardNumber(value: string): boolean {
    networkCCCandidateRegex.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = networkCCCandidateRegex.exec(value))) {
        const matchedCandidate = match[2]
        if (!matchedCandidate) {
            continue
        }

        const candidate = matchedCandidate.replace(/[- ]/g, '')

        for (let start = 0; start < candidate.length; start++) {
            for (const length of networkCCLengths) {
                const end = start + length
                if (end <= candidate.length) {
                    const possibleCardNumber = candidate.slice(start, end)
                    if (anchoredCCRegex.test(possibleCardNumber) && passesLuhnCheck(possibleCardNumber)) {
                        return true
                    }
                }
            }
        }
    }

    return false
}

// Shared by every check made for one text extraction, so nested elements do not multiply the work.
interface SplitCCCheckBudget {
    nodes: number
    length: number
    extraReadingsGranted: boolean
}

// one extraction checks its target up to three times: its own text, its nested text and the result
const splitCCChecksPerExtraction = 3
// a tree with a shadow host or an assigned slot is read up to two more ways (see TreeReading)
const splitCCExtraReadingsPerCheck = 2

const newSplitCCCheckBudget = (): SplitCCCheckBudget => ({
    nodes: maxSplitCCCheckNodes * splitCCChecksPerExtraction,
    length: maxSplitCCCheckLength * splitCCChecksPerExtraction,
    extraReadingsGranted: false,
})

function grantExtraReadings(budget: SplitCCCheckBudget): void {
    if (!budget.extraReadingsGranted) {
        budget.extraReadingsGranted = true
        budget.nodes += maxSplitCCCheckNodes * splitCCChecksPerExtraction * splitCCExtraReadingsPerCheck
        budget.length += maxSplitCCCheckLength * splitCCChecksPerExtraction * splitCCExtraReadingsPerCheck
    }
}

// The text nodes of an element and its descendants in document order.
// Returns undefined when the element is too large to check or the budget runs out.
function getDescendantTexts(el: Element, budget: SplitCCCheckBudget, reading: TreeReading): string[] | undefined {
    const texts: string[] = []
    const nodes: Node[] = [el]
    let length = 0
    let visited = 0
    while (nodes.length) {
        if (++visited > maxSplitCCCheckNodes || --budget.nodes < 0 || budget.length < 0) {
            return undefined
        }
        const node = nodes.pop() as Node
        if (isTextNode(node as Element)) {
            texts.push(node.textContent || '')
            const textLength = texts[texts.length - 1]!.length
            length += textLength
            budget.length -= textLength
            if (length > maxSplitCCCheckLength || budget.length < 0) {
                return undefined
            }
        } else {
            const children = composedChildNodes(node, reading)
            if (nodes.length + children.length > Math.min(maxSplitCCCheckNodes - visited, budget.nodes)) {
                return undefined
            }
            for (let i = children.length - 1; i >= 0; i--) {
                nodes.push(children[i]!)
            }
        }
    }
    return texts
}

// The tree is read up to three ways because the text collectors and the rendered page disagree on it:
// 'assigned' follows shadow roots and slot assignment, 'fallback' reads a slot's own children instead,
// and 'light' ignores shadow roots and slots, as the collectors do. Any of them can complete a card number.
interface TreeReading {
    mode: 'assigned' | 'fallback' | 'light'
    hasAssignedSlot: boolean
    hasShadowHost: boolean
}

// the element chain walks from a shadow tree to its host and from a slotted node to its slot,
// so the scan reads the open shadow root and the slots in it
function composedChildNodes(node: Node, reading: TreeReading): ArrayLike<Node> {
    const shadowRoot = (node as Element).shadowRoot
    if (shadowRoot) {
        reading.hasShadowHost = true
        if (reading.mode !== 'light') {
            return shadowRoot.childNodes
        }
    }
    if (reading.mode === 'light') {
        return node.childNodes || []
    }
    const assigned = isTag(node as Element, 'slot') ? (node as HTMLSlotElement).assignedNodes?.() : undefined
    if (assigned && assigned.length) {
        reading.hasAssignedSlot = true
        if (reading.mode === 'assigned') {
            return assigned
        }
    }
    return node.childNodes || []
}

const containsGroupedCreditCardNumber = (text: string): boolean => removeCreditCardNumbers(text) !== text

// A card number can be split over text nodes in any way, such as one digit per node or a badge
// digit before the groups, so every window of whole digit-only nodes up to a card's length is checked.
function containsFragmentedCreditCardNumber(texts: string[]): boolean {
    const run: string[] = []
    for (let i = 0; i <= texts.length; i++) {
        const text = texts[i]
        if (!isUndefined(text) && /^\s*[0-9]+\s*$/.test(text)) {
            run.push(text.trim())
        } else if (isUndefined(text) || /\S/.test(text)) {
            if (runHoldsCreditCardNumber(run)) {
                return true
            }
            run.length = 0
        }
    }
    return false
}

function runHoldsCreditCardNumber(run: string[]): boolean {
    for (let start = 0; start < run.length; start++) {
        let digits = ''
        for (let end = start; end < run.length && digits.length + run[end]!.length <= maxCCLength; end++) {
            digits += run[end]
            if (anchoredCCRegex.test(digits) && passesLuhnCheck(digits)) {
                return true
            }
        }
    }
    return false
}

// A card number can be split across text nodes or child elements, so text that still holds
// digits is dropped when the element holds a card number in document order.
function removeSplitCreditCardNumbers(el: Element, text: string, budget: SplitCCCheckBudget): string {
    const safeText = removeCreditCardNumbers(text).replace(/[ ]+/g, ' ')
    if (!/[0-9]/.test(safeText)) {
        return safeText
    }
    const reading: TreeReading = { mode: 'assigned', hasAssignedSlot: false, hasShadowHost: false }
    if (holdsSplitCreditCardNumber(getDescendantTexts(el, budget, reading))) {
        return ''
    }
    if (reading.hasAssignedSlot || reading.hasShadowHost) {
        grantExtraReadings(budget)
    }
    if (reading.hasAssignedSlot) {
        reading.mode = 'fallback'
        if (holdsSplitCreditCardNumber(getDescendantTexts(el, budget, reading))) {
            return ''
        }
    }
    if (reading.hasShadowHost) {
        reading.mode = 'light'
        if (holdsSplitCreditCardNumber(getDescendantTexts(el, budget, reading))) {
            return ''
        }
    }
    return safeText
}

// a text node boundary can be between two digit groups or inside one, so both readings are checked
const holdsSplitCreditCardNumber = (texts: string[] | undefined): boolean =>
    !texts ||
    containsPlainOrEncodedCreditCardNumber(texts.join(' ')) ||
    containsPlainOrEncodedCreditCardNumber(texts.join('')) ||
    containsFragmentedCreditCardNumber(texts)

function decodeUrlComponent(value: string): string {
    if (!/[%+]/.test(value)) {
        return value
    }
    return decodeUrlEscapes(value.replace(/\+/g, ' '))
}

const continuationByte = '(?:%[89ab][0-9a-f])'
// only the escape sequences that form valid UTF-8, so decoding never throws and malformed escapes stay as they are
const wellFormedUtf8EscapeRegex = new RegExp(
    [
        '%[0-7][0-9a-f]',
        `%c[2-9a-f]${continuationByte}`,
        `%d[0-9a-f]${continuationByte}`,
        `%e0%[ab][0-9a-f]${continuationByte}`,
        `%e[1-9a-cef]${continuationByte}{2}`,
        `%ed%[89][0-9a-f]${continuationByte}`,
        `%f0%[9ab][0-9a-f]${continuationByte}{2}`,
        `%f[1-3]${continuationByte}{3}`,
        `%f4%8[0-9a-f]${continuationByte}{2}`,
    ].join('|'),
    'gi'
)

function decodeUrlEscapes(value: string): string {
    return value.replace(wellFormedUtf8EscapeRegex, decodeURIComponent)
}

function containsPlainOrEncodedCreditCardNumber(text: string): boolean {
    return containsGroupedCreditCardNumber(text) || containsEncodedCreditCardNumber(text)
}

// a value can be encoded more than once, such as a link inside another link's query. A value that is
// still encoded when the decoding stops could hide a card number, so it counts as one.
function containsEncodedCreditCardNumber(value: string): boolean {
    let current = value
    for (let round = 0; ; round++) {
        const decoded = decodeUrlComponent(current)
        if (decoded === current) {
            return false
        }
        // a '+' alone is not a second layer: once-encoded text keeps a '+' that an escape such as %2B decodes to
        const decodedEscapes = round > 0 && decodeUrlEscapes(current) !== current
        if (decodedEscapes && (round >= maxUrlDecodeRounds || value.length > maxRepeatedlyDecodedLength)) {
            return true
        }
        if (containsAnyCreditCardNumber(decoded)) {
            return true
        }
        current = decoded
    }
}

function containsSSN(value: string): boolean {
    networkSSNCandidateRegex.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = networkSSNCandidateRegex.exec(value))) {
        const characterBefore = match[1]
        const characterAfter = match[3]

        // UUID fragments and similar identifiers have identifier characters on both sides.
        if (
            characterBefore &&
            characterAfter &&
            identifierCharacterRegex.test(characterBefore) &&
            identifierCharacterRegex.test(characterAfter)
        ) {
            continue
        }

        return true
    }

    return false
}

/*
 * Check whether a string value should be "captured" or if it may contain sensitive data
 * using a variety of heuristics.
 * @param {string} value - string value to check
 * @param {boolean} anchorRegexes - whether to anchor the regexes to the start and end of the string
 * @returns {boolean} whether the element should be captured
 */
export function shouldCaptureValue(value: string, anchorRegexes = true): boolean {
    if (isNullish(value)) {
        return false
    }

    if (isString(value)) {
        if (anchorRegexes && value.length > maxCheckedElementValueLength) {
            return false
        }

        value = trim(value)

        // check to see if input value looks like a credit card number
        // see: https://www.safaribooksonline.com/library/view/regular-expressions-cookbook/9781449327453/ch04s20.html
        let containsCreditCard: boolean
        if (anchorRegexes) {
            containsCreditCard = containsAnyCreditCardNumber(value) || containsEncodedCreditCardNumber(value)
        } else {
            containsCreditCard = containsCreditCardNumber(value)
        }
        if (containsCreditCard) {
            return false
        }

        // check to see if input value looks like a social security number
        const containsSocialSecurityNumber = anchorRegexes ? anchoredSSNRegex.test(value) : containsSSN(value)
        if (containsSocialSecurityNumber) {
            return false
        }
    }

    return true
}

/*
 * Check whether an attribute name is an Angular style attr (either _ngcontent or _nghost)
 * These update on each build and lead to noise in the element chain
 * More details on the attributes here: https://angular.io/guide/view-encapsulation
 * @param {string} attributeName - string value to check
 * @returns {boolean} whether the element is an angular tag
 */
export function isAngularStyleAttr(attributeName: string): boolean {
    if (isString(attributeName)) {
        return attributeName.substring(0, 10) === '_ngcontent' || attributeName.substring(0, 7) === '_nghost'
    }
    return false
}

/*
 * Iterate through children of a target element looking for span tags
 * and return the text content of the span tags, separated by spaces,
 * along with the direct text content of the target element
 * @param {Element} target - element to check
 * @returns {string} text content of the target element and its child span tags
 */
export function getDirectAndNestedSpanText(target: Element): string {
    const budget = newSplitCCCheckBudget()
    let text = getBudgetedSafeText(target, budget)
    text = removeSplitCreditCardNumbers(target, `${text} ${getBudgetedNestedSpanText(target, budget)}`, budget).trim()
    return shouldCaptureValue(text) ? text : ''
}

/*
 * Iterate through children of a target element looking for span tags
 * and return the text content of the span tags, separated by spaces
 * @param {Element} target - element to check
 * @returns {string} text content of span tags
 */
export function getNestedSpanText(target: Element): string {
    const budget = newSplitCCCheckBudget()
    return removeSplitCreditCardNumbers(target, getBudgetedNestedSpanText(target, budget), budget).trim()
}

function getBudgetedNestedSpanText(target: Element, budget: SplitCCCheckBudget): string {
    let text = ''
    if (target && target.childNodes && target.childNodes.length) {
        each(target.childNodes, function (child) {
            if (child && child.tagName?.toLowerCase() === 'span') {
                try {
                    const spanText = getBudgetedSafeText(child, budget)
                    text = `${text} ${spanText}`.trim()

                    if (child.childNodes && child.childNodes.length) {
                        text = `${text} ${getBudgetedNestedSpanText(child, budget)}`.trim()
                    }
                } catch (e) {
                    logger.error('[AutoCapture]', e)
                }
            }
        })
    }
    return text
}

/*
Back in the day storing events in Postgres we use Elements for autocapture events.
Now we're using elements_chain. We used to do this parsing/processing during ingestion.
This code is just copied over from ingestion, but we should optimize it
to create elements_chain string directly.
*/
export function getElementsChainString(elements: Properties[]): string {
    // This utility is directly importable from @posthog/browser-common, so guard runtime
    // JavaScript callers that bypass its TypeScript array contract.
    if (!isArray(elements)) {
        return ''
    }
    return elementsToString(extractElements(elements))
}

// This interface is called 'Element' in plugin-scaffold https://github.com/PostHog/plugin-scaffold/blob/b07d3b879796ecc7e22deb71bf627694ba05386b/src/types.ts#L200
// However 'Element' is a DOM Element when run in the browser, so we have to rename it
interface PHElement {
    text?: string | undefined
    tag_name?: string | undefined
    href?: string | undefined
    attr_id?: string | undefined
    attr_class?: string[] | undefined
    nth_child?: number | undefined
    nth_of_type?: number | undefined
    attributes?: Record<string, any> | undefined
    event_id?: number | undefined
    order?: number | undefined
    group_id?: number | undefined
}

function escapeQuotes(input: string): string {
    return input.replace(/"|\\"/g, '\\"')
}

// Plain lexical (code-unit) comparator. We avoid String.prototype.localeCompare here:
// on browsers with incomplete or faulty ICU data it can throw a RangeError ("Icu error"),
// and attribute keys do not need locale-aware ordering.
function lexicalCompare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}

function elementsToString(elements: PHElement[]): string {
    const ret = elements.map((element) => {
        let el_string = ''
        if (element.tag_name) {
            el_string += element.tag_name
        }
        if (element.attr_class) {
            element.attr_class.sort()
            for (const single_class of element.attr_class) {
                el_string += `.${single_class.replace(/"/g, '')}`
            }
        }
        const attributes: Record<string, any> = {
            ...(element.text ? { text: element.text } : {}),
            'nth-child': element.nth_child ?? 0,
            'nth-of-type': element.nth_of_type ?? 0,
            ...(element.href ? { href: element.href } : {}),
            ...(element.attr_id ? { attr_id: element.attr_id } : {}),
            ...element.attributes,
        }
        const sortedAttributes: Record<string, any> = {}
        entries(attributes)
            .sort(([a], [b]) => lexicalCompare(a, b))
            .forEach(
                ([key, value]) => (sortedAttributes[escapeQuotes(key.toString())] = escapeQuotes(value.toString()))
            )
        el_string += ':'
        el_string += entries(sortedAttributes)
            .map(([key, value]) => `${key}="${value}"`)
            .join('')
        return el_string
    })
    return ret.join(';')
}

function extractElements(elements: Properties[]): PHElement[] {
    return elements.map((el) => {
        const attributes: { [id: string]: any } = {}
        const response = {
            text: el['$el_text']?.slice(0, 400),
            tag_name: el['tag_name'],
            href: el['attr__href']?.slice(0, 2048),
            attr_class: extractAttrClass(el),
            attr_id: el['attr__id'],
            nth_child: el['nth_child'],
            nth_of_type: el['nth_of_type'],
            attributes,
        }

        entries(el)
            .filter(([key]) => key.indexOf('attr__') === 0)
            .forEach(([key, value]) => (response.attributes[key] = value))
        return response
    })
}

function extractAttrClass(el: Properties): PHElement['attr_class'] {
    const attr_class = el['attr__class']
    if (!attr_class) {
        return undefined
    } else if (isArray(attr_class)) {
        return attr_class
    } else {
        return splitClassString(attr_class)
    }
}
