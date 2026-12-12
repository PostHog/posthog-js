import createDOMPurify from 'dompurify'
import { isNullish } from '@posthog/core'
import { assignableWindow } from '../utils/globals'

const EXPERIMENT_HTML_CONFIG = {
    ADD_ATTR: (attribute: string, tag: string) =>
        (attribute === 'target' && tag === 'a') ||
        (attribute === 'form' && /^(button|fieldset|input|output|select|textarea)$/.test(tag)),
    // Form associations are literal element IDs, not URLs.
    ADD_URI_SAFE_ATTR: ['form'],
}
let experimentSanitizer: ReturnType<typeof createDOMPurify> | undefined

const sanitizeLinkTargets = (context: Element) => {
    const root =
        context.namespaceURI === 'http://www.w3.org/1999/xhtml' && context.localName === 'template'
            ? (context as HTMLTemplateElement).content
            : context
    root.querySelectorAll('a[target], template').forEach((element) => {
        if (element.localName === 'template') {
            if (element.namespaceURI === 'http://www.w3.org/1999/xhtml') {
                sanitizeLinkTargets(element)
            }
            return
        }
        if (
            element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
            element.getAttribute('target')?.toLowerCase() !== '_blank'
        ) {
            element.removeAttribute('target')
            return
        }
        const rel = (element.getAttribute('rel') || '')
            .split(/\s+/)
            .filter((token) => token && !/^(opener|noopener)$/i.test(token))
        rel.push('noopener')
        element.setAttribute('rel', rel.join(' '))
    })
}

const sanitizeForTarget = (element: Element, html: string, encoding: string): string => {
    const sanitizer = (experimentSanitizer ??= createDOMPurify())
    // Parse in an inert document so unsanitized content cannot execute or upgrade custom elements.
    const inertDocument = element.ownerDocument.implementation.createHTMLDocument('')
    const context = inertDocument.createElementNS(element.namespaceURI, element.localName)
    if (encoding) {
        context.setAttribute('encoding', encoding)
    }
    const range = inertDocument.createRange()
    range.selectNodeContents(context)
    const namespace =
        (element.namespaceURI === 'http://www.w3.org/2000/svg' &&
            /^(foreignObject|desc|title)$/.test(element.localName)) ||
        /^(text\/html|application\/xhtml\+xml)$/.test(encoding)
            ? 'http://www.w3.org/1999/xhtml'
            : element.namespaceURI
    const fragment = range.createContextualFragment(html)
    if (
        element.namespaceURI === 'http://www.w3.org/1998/Math/MathML' &&
        /^(mi|mo|mn|ms|mtext)$/.test(element.localName)
    ) {
        // Keep the integration-point parent so both HTML and MathML children retain their namespaces.
        context.appendChild(fragment)
        sanitizer.sanitize(context, {
            ...EXPERIMENT_HTML_CONFIG,
            NAMESPACE: namespace || undefined,
            IN_PLACE: true,
        })
    } else {
        const container =
            context.namespaceURI === 'http://www.w3.org/1999/xhtml' && context.localName === 'template'
                ? (context as HTMLTemplateElement).content
                : context
        container.appendChild(
            sanitizer.sanitize(fragment, {
                ...EXPERIMENT_HTML_CONFIG,
                NAMESPACE: namespace || undefined,
                RETURN_DOM_FRAGMENT: true,
            })
        )
    }
    sanitizeLinkTargets(context)
    return context.innerHTML
}

// Cores call this lazily loaded function with this signature, so keep it stable.
export const createHtmlSanitizer = (html: string): ((element: Element) => string) => {
    const sanitizedHtml = new Map<string, string>()
    return (element) => {
        const encoding =
            element.namespaceURI === 'http://www.w3.org/1998/Math/MathML' && element.localName === 'annotation-xml'
                ? element.getAttribute('encoding')?.toLowerCase() || ''
                : ''
        const contextKey = JSON.stringify([element.namespaceURI, element.localName, encoding])
        let sanitized = sanitizedHtml.get(contextKey)
        if (isNullish(sanitized)) {
            sanitized = sanitizeForTarget(element, html, encoding)
            sanitizedHtml.set(contextKey, sanitized)
        }
        return sanitized
    }
}

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.webExperiments = { createHtmlSanitizer }

export default createHtmlSanitizer
