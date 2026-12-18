import type { PostHogClientConfig } from '../../module'

export function autocaptureEnabled(config: PostHogClientConfig): boolean {
  if (!config) return false
  if (typeof config.capture_exceptions === 'boolean') return config.capture_exceptions
  if (typeof config.capture_exceptions === 'object') return config.capture_exceptions.capture_unhandled_errors === true
  return false
}
