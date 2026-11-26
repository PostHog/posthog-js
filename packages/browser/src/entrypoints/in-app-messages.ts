import { renderInAppMessage } from '../extensions/in-app-messages/renderer'
import { assignableWindow } from '../utils/globals'

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.renderInAppMessage = renderInAppMessage

export default renderInAppMessage
