import * as postHogExpoPluginModule from '../src/tooling/expoconfig'

const { applyEarlyNativeSetupInfoPlist, applyEarlyNativeSetupAndroidManifest } = postHogExpoPluginModule as any

const emptyManifest = () => ({
  manifest: {
    $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
    application: [{ $: { 'android:name': '.MainApplication' } }],
  },
})

const metaData = (manifest: any) =>
  Object.fromEntries(
    (manifest.manifest.application[0]['meta-data'] ?? []).map((item: any) => [
      item.$['android:name'],
      item.$['android:value'],
    ])
  )

describe('earlyNativeSetup', () => {
  it('writes the project token alone by default', () => {
    expect(applyEarlyNativeSetupInfoPlist({}, { projectToken: ' phc_test ' })).toEqual({
      'com.posthog.posthog.PROJECT_TOKEN': 'phc_test',
    })
    expect(metaData(applyEarlyNativeSetupAndroidManifest(emptyManifest(), { projectToken: 'phc_test' }))).toEqual({
      'com.posthog.posthog.PROJECT_TOKEN': 'phc_test',
    })
  })

  it('writes the host when set', () => {
    const props = { projectToken: 'phc_test', host: 'https://eu.i.posthog.com' }

    expect(applyEarlyNativeSetupInfoPlist({ CFBundleName: 'App' }, props)).toEqual({
      CFBundleName: 'App',
      'com.posthog.posthog.PROJECT_TOKEN': 'phc_test',
      'com.posthog.posthog.POSTHOG_HOST': 'https://eu.i.posthog.com',
    })
    expect(metaData(applyEarlyNativeSetupAndroidManifest(emptyManifest(), props))).toEqual({
      'com.posthog.posthog.PROJECT_TOKEN': 'phc_test',
      'com.posthog.posthog.POSTHOG_HOST': 'https://eu.i.posthog.com',
    })
  })

  it('replaces keys a previous prebuild wrote', () => {
    const manifest = applyEarlyNativeSetupAndroidManifest(emptyManifest(), { projectToken: 'phc_old' })

    expect(metaData(applyEarlyNativeSetupAndroidManifest(manifest, { projectToken: 'phc_new' }))).toEqual({
      'com.posthog.posthog.PROJECT_TOKEN': 'phc_new',
    })
  })
})
