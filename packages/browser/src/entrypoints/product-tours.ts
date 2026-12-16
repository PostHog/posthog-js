import { generateProductTours } from '../extensions/product-tours-legacy'
import { assignableWindow } from '../utils/globals'

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.generateProductTours = generateProductTours

export { findElement, getElementPath, elementIsVisible } from '../extensions/product-tours-legacy'
export type { InferredSelector, AutoData, SelectorGroup } from '../extensions/product-tours-legacy'

export default generateProductTours
