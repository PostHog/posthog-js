import type { EmailReactRenderer } from './types'

// The specifier is a default parameter rather than a constant so minifiers that fold constants
// (Bun, terser) can't turn this back into a static import('@react-email/render') that the bundler
// then tries to resolve.
export function importReactRenderer(
  packageHiddenFromBundlers: string = '@react-email/render'
): Promise<EmailReactRenderer> {
  return import(/* webpackIgnore: true */ /* @vite-ignore */ packageHiddenFromBundlers)
}
