import { LogsClient } from '../extensions/logs-client'
import { assignableWindow, LogsClientHost } from '../utils/globals'

const createClient = (host: LogsClientHost): LogsClient => new LogsClient(host)

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.logsClient = { createClient }

export default createClient
