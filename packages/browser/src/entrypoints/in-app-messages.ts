import { renderInAppMessage, renderInAppSlot } from '../extensions/in-app-messages/renderer'
import { assignableWindow } from '../utils/globals'

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.renderInAppMessage = renderInAppMessage
assignableWindow.__PosthogExtensions__.renderInAppSlot = renderInAppSlot

export default renderInAppMessage
