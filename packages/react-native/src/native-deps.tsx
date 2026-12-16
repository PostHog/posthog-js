import { OptionalAsyncStorage } from './optional/OptionalAsyncStorage'
import { GLOBAL_OBJ, getPlatformOS, isMacOS, isWeb, isWindows } from './utils'
import { OptionalExpoApplication } from './optional/OptionalExpoApplication'
import { OptionalExpoDevice } from './optional/OptionalExpoDevice'
import { OptionalExpoFileSystem } from './optional/OptionalExpoFileSystem'
import { OptionalExpoLocalization } from './optional/OptionalExpoLocalization'
import { OptionalReactNativeDeviceInfo } from './optional/OptionalReactNativeDeviceInfo'
import { PostHogCustomAppProperties, PostHogCustomStorage } from './types'
import { OptionalReactNativeLocalize } from './optional/OptionalReactNativeLocalize'
import { OptionalExpoFileSystemLegacy } from './optional/OptionalExpoFileSystemLegacy'
import { detectDeviceType } from '@posthog/core'
import { Platform } from 'react-native'

const getDeviceType = (): string => {
  let deviceType = 'Mobile'

  if (isMacOS() || isWindows()) {
    deviceType = 'Desktop'
  } else if (isWeb()) {
    // Check user agent to determine if it's desktop or mobile
    const ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : ''

    const nav = typeof navigator !== 'undefined' ? (navigator as any) : undefined
    const win = typeof (globalThis as any).window !== 'undefined' ? (globalThis as any).window : undefined
    deviceType = detectDeviceType(ua, {
      userAgentDataPlatform: nav?.userAgentData?.platform,
      maxTouchPoints: nav?.maxTouchPoints,
      screenWidth: win?.screen?.width,
      screenHeight: win?.screen?.height,
      devicePixelRatio: win?.devicePixelRatio,
    })
  }
  return deviceType
}

export const currentDeviceType = getDeviceType()

export const getAppProperties = (): PostHogCustomAppProperties => {
  const properties: PostHogCustomAppProperties = {
    $device_type: currentDeviceType,
  }

  if (OptionalExpoApplication) {
    properties.$app_build = OptionalExpoApplication.nativeBuildVersion
    properties.$app_name = OptionalExpoApplication.applicationName
    properties.$app_namespace = OptionalExpoApplication.applicationId
    properties.$app_version = OptionalExpoApplication.nativeApplicationVersion
  } else if (OptionalReactNativeDeviceInfo) {
    properties.$app_build = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getBuildNumber())
    properties.$app_name = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getApplicationName())
    properties.$app_namespace = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getBundleId())
    properties.$app_version = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getVersion())
  }

  if (OptionalExpoDevice) {
    properties.$device_manufacturer = OptionalExpoDevice.manufacturer
    // expo-device already maps the device model identifier to a human readable name
    properties.$device_name = OptionalExpoDevice.modelName

    // https://github.com/expo/expo/issues/6990
    // some devices return a value similar to:
    // HUAWEI/SNE-LX1/HWSNE:8.1.0/HUAWEISNE-LX1/131(C432):user/release-keys
    if (getPlatformOS() === 'android') {
      properties.$os_name = 'Android'
    } else {
      properties.$os_name = OptionalExpoDevice.osName
    }

    properties.$os_version = OptionalExpoDevice.osVersion
    properties.$is_emulator = !OptionalExpoDevice.isDevice
  } else if (OptionalReactNativeDeviceInfo) {
    properties.$device_manufacturer = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getManufacturerSync())
    // react-native-device-info already maps the device model identifier to a human readable name
    properties.$device_name = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getModel())
    properties.$os_name = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getSystemName())
    properties.$os_version = returnPropertyIfNotUnknown(OptionalReactNativeDeviceInfo.getSystemVersion())
    properties.$is_emulator = OptionalReactNativeDeviceInfo.isEmulatorSync()
  }

  if (!properties.$os_name) {
    Object.assign(properties, getPlatformOSProperties())
  }

  if (OptionalExpoLocalization) {
    // expo-localization >= 14 use functions to get these results, older versions use JS getters
    // https://github.com/expo/expo/blob/sdk-54/packages/expo-localization/CHANGELOG.md#1400--2022-10-25
    // this type below supports both variants, and type-checks with older and newer versions of expo-localization
    const optionalExpoLocalization: {
      locale?: string
      getLocales?: () => {
        languageTag: string
      }[]
      timezone?: string
      getCalendars?: () => {
        timeZone: string | null
      }[]
    } = OptionalExpoLocalization

    let locale = optionalExpoLocalization.locale
    if (!locale && optionalExpoLocalization.getLocales) {
      locale = optionalExpoLocalization.getLocales()[0]?.languageTag
    }
    if (locale) {
      properties.$locale = locale
    }
    let timezone: string | undefined | null = optionalExpoLocalization.timezone
    if (!timezone && optionalExpoLocalization.getCalendars) {
      timezone = optionalExpoLocalization.getCalendars()[0]?.timeZone
    }
    if (timezone) {
      properties.$timezone = timezone
    }
  } else if (OptionalReactNativeLocalize) {
    const localesFn = OptionalReactNativeLocalize.getLocales
    if (localesFn) {
      const locales = localesFn()

      if (locales && locales.length > 0) {
        const languageTag = locales[0].languageTag
        if (languageTag) {
          properties.$locale = languageTag
        }
      }
    }

    const timezoneFn = OptionalReactNativeLocalize.getTimeZone
    if (timezoneFn) {
      const timezone = timezoneFn()

      if (timezone) {
        properties.$timezone = timezone
      }
    }
  }

  return properties
}

type PlatformConstants = { Release?: string; systemName?: string }

// Reads the OS from React Native's own Platform module, matching what posthog-android and posthog-ios report.
const getPlatformOSProperties = (): Pick<PostHogCustomAppProperties, '$os_name' | '$os_version'> => {
  try {
    const os = getPlatformOS()
    const constants = (Platform as { constants?: PlatformConstants }).constants
    const version = Platform.Version !== undefined ? String(Platform.Version) : undefined
    if (os === 'android') {
      // Platform.Version is the API level on Android; Release is the user-facing OS version
      return { $os_name: 'Android', $os_version: constants?.Release ?? version }
    }
    if (os === 'ios') {
      return { $os_name: constants?.systemName ?? 'iOS', $os_version: version }
    }
  } catch {}
  return {}
}

// react-native-device-info returns 'unknown' if the property is not available (Web target)
const returnPropertyIfNotUnknown = (value: string | null): string | null => {
  if (value !== 'unknown') {
    return value
  }
  return null
}

type ExpoDirectory = 'document' | 'cache'

/** Storage in one of Expo's app directories, which can also delete a file and list the directory's file names. */
export type ExpoFileStorage = PostHogCustomStorage & {
  removeItem: (key: string) => Promise<void>
  keys: () => Promise<string[]>
}

/** Where a store is written in full before it replaces the store, so a write cut off mid-way leaves the store intact. */
const TEMP_SUFFIX = '.tmp'

/** The file operations a store replaced whole needs, by file name within its directory. */
interface WholeFileOps {
  read(name: string): Promise<string | null>
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
  move(from: string, to: string): Promise<void>
}

/** Runs operations on one store file one at a time, so two never share its temporary file; one starts at once when none is pending. */
type StoreQueue = <T>(name: string, op: () => Promise<T>) => Promise<T>

/** Pending operations by store file, shared by every storage, so two clients writing one file take turns too. */
const pendingStoreOps = new Map<string, Promise<void>>()

/** The queue for the store files in one directory, keyed by where the file is rather than by the storage using it. */
const storeQueueFor =
  (directory: ExpoDirectory, subdirectory?: string): StoreQueue =>
  (name, op) => {
    const file = `${directory}/${subdirectory ?? ''}/${name}`
    const previous = pendingStoreOps.get(file)
    const result = previous ? previous.then(op) : op()
    const settled = result.then(
      () => {},
      () => {}
    )
    pendingStoreOps.set(file, settled)
    void settled.then(() => {
      if (pendingStoreOps.get(file) === settled) {
        pendingStoreOps.delete(file)
      }
    })
    return result
  }

const isCompleteJson = (content: string | null): content is string => {
  if (content === null) {
    return false
  }
  try {
    JSON.parse(content)
    return true
  } catch {
    return false
  }
}

// In the queue, so a read never lands between a write deleting the store and moving the new one in, and no write can
// overwrite a temporary file that is the only complete copy before it is put back in place.
const readWhole = (ops: WholeFileOps, queue: StoreQueue, name: string): Promise<string | null> =>
  queue(name, async () => {
    const [current, temp] = await Promise.all([ops.read(name), ops.read(name + TEMP_SUFFIX)])
    // A temporary file is left only when a write was interrupted.
    if (temp === null) {
      return current
    }
    // Killed while writing the temporary file, the store is complete and the temporary file is stale.
    if (isCompleteJson(current)) {
      await ops.remove(name + TEMP_SUFFIX).catch(() => {})
      return current
    }
    // Killed while it replaced the store, the store is missing or, where a move copies, cut off, and the temporary
    // file is complete: it is moved back into place.
    if (!isCompleteJson(temp)) {
      return current ?? temp
    }
    await ops
      .remove(name)
      .then(() => ops.move(name + TEMP_SUFFIX, name))
      .catch(() => {})
    return temp
  })

/** The file's content, or null when it is missing; a file that is there but can't be read makes it throw. */
const readOrMissing = async (read: () => Promise<string>, exists: () => boolean | Promise<boolean>) => {
  try {
    return await read()
  } catch (e) {
    if (
      await Promise.resolve()
        .then(exists)
        .catch(() => false)
    ) {
      throw e
    }
    return null
  }
}

const writeWhole = (ops: WholeFileOps, queue: StoreQueue, name: string, value: string): Promise<void> =>
  queue(name, async () => {
    await ops.write(name + TEMP_SUFFIX, value)
    // Deleted first: older expo-file-system versions have no option to move over an existing file.
    await ops.remove(name)
    await ops.move(name + TEMP_SUFFIX, name)
  })

const buildLegacyStorage = (
  filesystem: any,
  directory: ExpoDirectory,
  subdirectory?: string,
  replaceWhole = false
): ExpoFileStorage | undefined => {
  const baseUri = directory === 'document' ? filesystem.documentDirectory : filesystem.cacheDirectory
  if ((directory === 'cache' || subdirectory) && !baseUri) {
    return undefined
  }
  const directoryUri = subdirectory ? `${baseUri}${subdirectory}/` : baseUri
  const at = (name: string): string => (directoryUri || '') + name
  const ops: WholeFileOps = {
    async read(name) {
      try {
        return await filesystem.readAsStringAsync(at(name))
      } catch (e) {
        return null
      }
    },
    write: (name, value) => filesystem.writeAsStringAsync(at(name), value),
    remove: (name) => filesystem.deleteAsync(at(name), { idempotent: true }),
    move: (from, to) => filesystem.moveAsync({ from: at(from), to: at(to) }),
  }
  const queue = storeQueueFor(directory, subdirectory)
  return {
    async getItem(key: string) {
      if (replaceWhole) {
        return readWhole(ops, queue, key)
      }
      return readOrMissing(
        () => filesystem.readAsStringAsync(at(key)),
        async () => (await filesystem.getInfoAsync(at(key))).exists === true
      )
    },

    async setItem(key: string, value: string) {
      const uri = at(key)
      if (replaceWhole) {
        return writeWhole(ops, queue, key, value)
      }
      try {
        await filesystem.writeAsStringAsync(uri, value)
      } catch (e) {
        if (!subdirectory) {
          throw e
        }
        // The subdirectory is missing: not yet created, or cleared since. A failed create fails this write.
        await filesystem.makeDirectoryAsync(directoryUri, { intermediates: true })
        await filesystem.writeAsStringAsync(uri, value)
      }
    },

    async removeItem(key: string) {
      await filesystem.deleteAsync((directoryUri || '') + key, { idempotent: true })
    },

    async keys() {
      if (subdirectory && !(await filesystem.getInfoAsync(directoryUri)).exists) {
        return []
      }
      return await filesystem.readDirectoryAsync(directoryUri || '')
    },
  }
}

/**
 * Storage in one of Expo's app directories, or in `subdirectory` of it, which a write creates when it is
 * missing. With `replaceWhole`, each write goes to a temporary file that then replaces the stored one, because
 * neither Expo API writes atomically: an app killed mid-write keeps its last complete value. Undefined where
 * expo-file-system isn't available.
 */
const buildExpoFileStorage = (
  directory: ExpoDirectory,
  subdirectory?: string,
  replaceWhole = false
): ExpoFileStorage | undefined => {
  // expo-file-system is not supported on web and macos, so we need to use the react-native-async-storage package instead
  // see https://github.com/PostHog/posthog-js-lite/blob/5fb7bee96f739b243dfea5589e2027f16629e8cd/posthog-react-native/src/optional/OptionalExpoFileSystem.ts#L7-L11
  const supportedPlatform = !isWeb() && !isMacOS()

  // expo-file-system is only supported on native platforms (not web/macOS).
  // See https://github.com/PostHog/posthog-js-lite/issues/140
  if (supportedPlatform) {
    // expo >= 54 and expo-file-system >= 19: prefer the new File/Paths API.
    // We always check for the new API first because:
    // - SDK 54 stable exports legacy methods (readAsStringAsync, writeAsStringAsync) that throw
    //   a deprecation error when called, so existence checks alone are unreliable.
    // - SDK 55+ has a working legacy subpath, but the new API is the recommended approach.
    // See https://github.com/PostHog/posthog-js/issues/3151
    if (OptionalExpoFileSystem) {
      const filesystem = OptionalExpoFileSystem as any

      if (filesystem.Paths && filesystem.File && (!subdirectory || filesystem.Directory)) {
        let directoryPath: any
        try {
          directoryPath = filesystem.Paths[directory]
          if (directoryPath && subdirectory) {
            directoryPath = new filesystem.Directory(directoryPath, subdirectory)
          }
        } catch {
          return undefined
        }
        if (!directoryPath) {
          return undefined
        }
        const ops: WholeFileOps = {
          async read(name) {
            try {
              // File constructor accepts Directory instances and joins path segments
              // See https://docs.expo.dev/versions/latest/sdk/filesystem/
              return await new filesystem.File(directoryPath, name).text()
            } catch (e) {
              return null
            }
          },
          write: async (name, value) => {
            await new filesystem.File(directoryPath, name).write(value)
          },
          remove: async (name) => {
            const file = new filesystem.File(directoryPath, name)
            if (file.exists) {
              file.delete()
            }
          },
          move: async (from, to) => {
            await new filesystem.File(directoryPath, from).move(new filesystem.File(directoryPath, to))
          },
        }
        const queue = storeQueueFor(directory, subdirectory)
        return {
          async getItem(key: string) {
            if (replaceWhole) {
              return readWhole(ops, queue, key)
            }
            const file = new filesystem.File(directoryPath, key)
            return readOrMissing(
              () => file.text(),
              () => file.exists === true
            )
          },

          async setItem(key: string, value: string) {
            // Checked on each write, so a subdirectory cleared while the app runs is created again.
            // A failed create fails this write.
            if (subdirectory && !directoryPath.exists) {
              directoryPath.create({ intermediates: true, idempotent: true })
            }
            if (replaceWhole) {
              return writeWhole(ops, queue, key, value)
            }
            await ops.write(key, value)
          },

          async removeItem(key: string) {
            const file = new filesystem.File(directoryPath, key)
            if (file.exists) {
              file.delete()
            }
          },

          async keys() {
            if (subdirectory && !directoryPath.exists) {
              return []
            }
            return (directoryPath.list() as { name: string }[]).map((entry) => entry.name)
          },
        }
      }
    }

    // Fallback to legacy APIs for older Expo versions (expo <= 53, expo-file-system <= 18).
    // Try the legacy subpath first (available in SDK 55+), then the main module.
    // We validate that readAsStringAsync is a real function before using it,
    // to avoid calling deprecated stubs that throw at runtime (SDK 54 stable).
    const legacyModule = (OptionalExpoFileSystemLegacy || OptionalExpoFileSystem) as any
    try {
      if (legacyModule && typeof legacyModule.readAsStringAsync === 'function') {
        return buildLegacyStorage(legacyModule, directory, subdirectory, replaceWhole)
      }
    } catch (e) {}
  }
  return undefined
}

/** A project token that names exactly one folder: no separators, dots or other characters a path could resolve. */
const FOLDER_SAFE_TOKEN = /^[A-Za-z0-9_-]+$/

/**
 * Storage for a project's `captureAi()` queue: its own folder, `posthog-ai/<projectToken>`, in Expo's cache
 * directory, which neither iCloud nor Android Auto Backup copies, so megabytes of unsent AI events never count
 * against the app's backup. The OS may clear it when the device is low on space. Undefined where
 * expo-file-system isn't available, or when the token is not a single folder name, so the folder stays in the cache.
 */
export const buildAiEventStorage = (projectToken: string): ExpoFileStorage | undefined =>
  FOLDER_SAFE_TOKEN.test(projectToken) ? buildExpoFileStorage('cache', `posthog-ai/${projectToken}`) : undefined

export const buildOptimisticAsyncStorage = (): PostHogCustomStorage | undefined => {
  // On web platform during SSR (no window), skip file storage
  // The caller will fall back to memory storage
  if (isWeb() && typeof (GLOBAL_OBJ as any)?.window === 'undefined') {
    return undefined
  }

  const fileStorage = buildExpoFileStorage('document', undefined, true)
  if (fileStorage) {
    return fileStorage
  }

  if (OptionalAsyncStorage) {
    return OptionalAsyncStorage
  }

  throw new Error(
    'PostHog: No storage available. Please install expo-file-system or react-native-async-storage OR implement a custom storage provider.'
  )
}
