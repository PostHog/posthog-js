import { isObject } from '@posthog/core'
import { logger } from '@posthog/browser-common/utils/logger'
import type { PostHogConfig } from './types'

// Options that do nothing without their extension, which bundles without default extensions
// (module.slim) only have when the app passes it in __extensionClasses.
const CONFIGURED_EXTENSIONS: [
    option: string,
    bundle: string,
    extensions: (keyof NonNullable<PostHogConfig['__extensionClasses']>)[],
    isRequested: (config: Partial<PostHogConfig>) => boolean,
][] = [
    ['autocapture', 'AnalyticsExtensions', ['autocapture'], (c) => !!c.autocapture],
    ['capture_heatmaps', 'AnalyticsExtensions', ['heatmaps'], (c) => !!(c.capture_heatmaps ?? c.enable_heatmaps)],
    ['capture_dead_clicks', 'AnalyticsExtensions', ['deadClicksAutocapture'], (c) => !!c.capture_dead_clicks],
    [
        'capture_performance.web_vitals',
        'AnalyticsExtensions',
        ['webVitalsAutocapture'],
        (c) =>
            c.capture_performance === true || (isObject(c.capture_performance) && !!c.capture_performance.web_vitals),
    ],
    [
        'capture_exceptions',
        'ErrorTrackingExtensions',
        ['exceptionObserver', 'exceptions'],
        (c) =>
            isObject(c.capture_exceptions)
                ? !!(
                      c.capture_exceptions.capture_unhandled_errors ||
                      c.capture_exceptions.capture_unhandled_rejections ||
                      c.capture_exceptions.capture_console_errors
                  )
                : !!c.capture_exceptions,
    ],
    [
        'tracing_headers',
        'TracingExtensions',
        ['tracingHeaders'],
        (c) => !!(c.tracing_headers ?? c.addTracingHeaders ?? c.__add_tracing_headers)?.length,
    ],
    [
        'trace_propagation_targets',
        'TracingExtensions',
        ['tracingHeaders'],
        (c) =>
            !(c.tracing_headers ?? c.addTracingHeaders ?? c.__add_tracing_headers)?.length &&
            !!c.trace_propagation_targets?.length,
    ],
    ['opt_in_site_apps', 'SiteAppsExtensions', ['siteApps'], (c) => !!c.opt_in_site_apps],
    ['capture_webmcp', 'WebMCPExtensions', ['webMCP'], (c) => !!c.capture_webmcp],
    ['logs.captureConsoleLogs', 'LogsExtensions', ['logs'], (c) => !!c.logs?.captureConsoleLogs],
    ['metrics.network', 'MetricsExtensions', ['metrics'], (c) => !!c.metrics?.network],
    [
        'disable_web_experiments: false',
        'ExperimentsExtensions',
        ['experiments', 'featureFlags'],
        (c) => c.disable_web_experiments === false,
    ],
]

// Warns once per option the app set at init whose extension is missing. Registered as
// PostHog.__warnIfExtensionsMissing by the slim entrypoint.
export function warnIfConfiguredExtensionsMissing(
    userConfig: Partial<PostHogConfig>,
    ext: NonNullable<PostHogConfig['__extensionClasses']>
): void {
    CONFIGURED_EXTENSIONS.forEach(([option, bundle, extensions, isRequested]) => {
        if (extensions.some((extension) => !ext[extension]) && isRequested(userConfig)) {
            // Name a single class rather than the whole bundle, so following the hint doesn't also turn on
            // sibling features such as autocapture.
            const single = extensions.length === 1
            const missing = single ? `${bundle}.${extensions[0]}` : bundle
            const fix = single
                ? `pass __extensionClasses: { ${extensions[0]}: ${missing} } from 'posthog-js/dist/extension-bundles'`
                : `spread ${bundle} from 'posthog-js/dist/extension-bundles' into __extensionClasses`
            logger.warn(
                `${option} is set, but ${missing} is not loaded, so it has no effect. With the slim bundle, ${fix}.`
            )
        }
    })
}
