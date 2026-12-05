import type { EmailReactRenderer } from './types'

const PACKAGE_HIDDEN_FROM_BUNDLERS = '@react-email/render'

export function importReactRenderer(): Promise<EmailReactRenderer> {
  return importHiddenFromBundlers(PACKAGE_HIDDEN_FROM_BUNDLERS)
}

// The specifier is a parameter because Bun's minifier inlines a constant into `import()`, and then
// `bun build --minify` fails to resolve @react-email/render when it is not installed.
function importHiddenFromBundlers(specifier: string): Promise<EmailReactRenderer> {
  return import(/* webpackIgnore: true */ /* @vite-ignore */ specifier)
}
