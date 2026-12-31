import packageInfo from '../../package.json'
import { assignableWindow } from '../utils/globals'

// The SHA-384 of every extension of this release. Cores only embed the hash of this file
// (see ../utils/extension-integrity.ts) and load it only with require_subresource_integrity.
// scripts/embed-extension-integrity.mjs replaces each placeholder in the built file with the SHA-384
// of that extension's final emitted bytes. Unreplaced placeholders are not valid hashes, so they fail closed.
const EXTENSION_INTEGRITY: Record<string, string> = {
    'conversations.js': 'sha384-~conversations.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'crisp-chat-integration.js': 'sha384-~crisp-chat-integration.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'dead-clicks-autocapture.js': 'sha384-~dead-clicks-autocapture.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'exception-autocapture.js': 'sha384-~exception-autocapture.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'intercom-integration.js': 'sha384-~intercom-integration.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'lazy-recorder.js': 'sha384-~lazy-recorder.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'logs.js': 'sha384-~logs.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'metrics.js': 'sha384-~metrics.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'network-metrics.js': 'sha384-~network-metrics.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'recorder.js': 'sha384-~recorder.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'surveys.js': 'sha384-~surveys.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'tracing-headers.js': 'sha384-~tracing-headers.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'web-vitals-soft-navs.js': 'sha384-~web-vitals-soft-navs.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'web-vitals-with-attribution-soft-navs.js':
        'sha384-~web-vitals-with-attribution-soft-navs.js~~~~~~~~~~~~~~~~~~~~~~~',
    'web-vitals-with-attribution.js': 'sha384-~web-vitals-with-attribution.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'web-vitals.js': 'sha384-~web-vitals.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'web-experiments.js': 'sha384-~web-experiments.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    'webmcp.js': 'sha384-~webmcp.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
}

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
// Keyed by version because cores of several versions can share a page.
assignableWindow.__PosthogExtensions__.extensionIntegrity =
    assignableWindow.__PosthogExtensions__.extensionIntegrity || {}
assignableWindow.__PosthogExtensions__.extensionIntegrity[packageInfo.version] = EXTENSION_INTEGRITY
