import packageInfo from '../package.json'

// `@posthog/next` depends on `posthog-js` directly, so apps using `@posthog/next`
// do not list `posthog-js` in their own `package.json`. Keep the minimum version
// floor enforced when `posthog-js` is installed directly, without warning when it is not.
describe('peer dependency metadata', () => {
  it('declares posthog-js as an optional peer dependency with the minimum version floor', () => {
    expect(packageInfo.peerDependencies['posthog-js']).toBe('>=1.438.5')
    expect(packageInfo.peerDependenciesMeta['posthog-js'].optional).toBe(true)
  })

  it('keeps next as a required peer dependency', () => {
    expect(packageInfo.peerDependencies.next).toBe('>12.1.0')
    expect((packageInfo.peerDependenciesMeta as Record<string, { optional?: boolean }>).next?.optional).not.toBe(true)
  })
})
