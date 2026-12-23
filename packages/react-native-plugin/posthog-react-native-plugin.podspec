require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# Single source of truth for the posthog-ios native dependency version.
# Used by the `spm_dependency` call below and must match the floor in
# ios/Package.swift; bump this line when picking up a new posthog-ios release.
# TODO(replay-network-headers-bodies): verify published version before merge
posthog_ios_version = '4.8.0'

Pod::Spec.new do |s|
  s.name         = "posthog-react-native-plugin"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.authors      = package["author"]

  s.platforms    = { :ios => '15.0', :osx => '12.0' }
  s.source       = { :git => "https://github.com/PostHog/posthog-js.git", :tag => "@posthog/react-native-plugin@#{s.version}" }

  s.source_files = "ios/PosthogReactNativePlugin.{swift,h,hpp,m,mm,c,cpp}"

  # posthog-ios 4.x is published only as a Swift package, not on CocoaPods
  # trunk, so resolve it with React Native's `spm_dependency` helper
  # (react-native and react-native-macos 0.75+).
  unless respond_to?(:spm_dependency, true)
    raise "#{s.name} requires React Native 0.75 or later: it resolves posthog-ios through Swift Package Manager with `spm_dependency`"
  end
  # `spm_dependency` only looks for a target named exactly after this pod in the
  # main Pods project, so it can't find it when CocoaPods splits pods into
  # separate projects or scopes target names (`posthog-react-native-plugin-Pods-App`,
  # `posthog-react-native-plugin-iOS15.1`).
  # Read the Podfile only once CocoaPods has loaded it: autolinking evaluates this
  # podspec while the Podfile is still loading, and `Pod::Config#podfile` would
  # load it again. `pod install` re-evaluates this `:path` podspec afterwards, so
  # the check still runs.
  podfile = Pod::Config.instance.instance_variable_get(:@podfile) rescue nil
  if podfile
    install_options = Pod::Installer::InstallationOptions.from_podfile(podfile)
    if install_options.generate_multiple_pod_projects
      raise "#{s.name} doesn't support `generate_multiple_pod_projects`: React Native's `spm_dependency` can't add posthog-ios to a pod in a separate project. Remove that option from your Podfile's `install!` line."
    end
    unless install_options.deduplicate_targets
      raise "#{s.name} doesn't support `deduplicate_targets => false`: React Native's `spm_dependency` can't add posthog-ios to a scoped pod target. Remove that option from your Podfile's `install!` line."
    end
    # Targets with different platforms or linkage each get their own scoped pod target.
    # Like CocoaPods' resolver, this counts abstract targets that have a platform.
    plugin_targets = podfile.target_definition_list.select do |target|
      target.dependencies.any? { |dependency| dependency.root_name == s.name }
    end
    targets = plugin_targets.select(&:platform)
    if targets.map { |target| [target.platform, target.build_type.to_hash] }.uniq.length > 1
      raise "#{s.name} doesn't support targets with different platforms or `use_frameworks!` linkage: React Native's `spm_dependency` can't add posthog-ios to a scoped pod target. Give #{targets.map(&:name).join(', ')} the same `platform` and `use_frameworks!` in your Podfile."
    end
    # posthog-ios 3.x from CocoaPods defines the same `PostHog` module as the
    # posthog-ios Swift package, so `pod install` passes but the Xcode build of a
    # target that has both fails. Targets without the plugin build separately.
    conflict_fixes = {
      'posthog-react-native-session-replay' => "#{s.name} replaces it: uninstall posthog-react-native-session-replay and run `pod install` again.",
      'PostHog' => "Remove `pod 'PostHog'` from your Podfile. If your own native code imports PostHog, add posthog-ios to that target as a Swift package instead."
    }
    conflict = plugin_targets.flat_map(&:dependencies).map(&:root_name).find { |name| conflict_fixes.key?(name) }
    if conflict
      raise "#{s.name} can't be installed with the `#{conflict}` pod: it brings posthog-ios 3.x, whose `PostHog` module clashes with the posthog-ios 4.x Swift package that #{s.name} uses, and the Xcode build fails with `Redefinition of module 'PostHog'`. #{conflict_fixes[conflict]}"
    end
    # Before Xcode 26.3, posthog-ios builds without session replay and crash reporting
    # when it is added at project level, as `spm_dependency` does, and this plugin's
    # Swift then fails to compile. This reads the Xcode that `pod install` runs under.
    # If your build step uses a newer Xcode than that, set the opt-out variable. The
    # check only applies when a target uses the plugin, on any platform: the plugin's
    # `errorTrackingConfig.autoCapture` line is outside its `os(iOS)` blocks, so macOS
    # fails the same way. It is skipped when `xcodebuild` is missing or unreadable.
    if plugin_targets.any? && ENV['POSTHOG_SKIP_XCODE_VERSION_CHECK'] != '1'
      xcode_version = (`xcodebuild -version 2>/dev/null`[/^Xcode (\d+(?:\.\d+)*)/, 1] rescue nil)
      if xcode_version && Gem::Version.new(xcode_version) < Gem::Version.new('26.3')
        raise "#{s.name} #{s.version} needs Xcode 26.3 or later, but `pod install` is running with Xcode #{xcode_version}. Before 26.3, posthog-ios builds without session replay and crash reporting when added with `spm_dependency`, so the plugin fails to compile. Select Xcode 26.3 or later (on EAS, use an image that has it). If your build step already uses a newer Xcode than the one `pod install` sees, set POSTHOG_SKIP_XCODE_VERSION_CHECK=1."
      end
    end
  end
  spm_dependency(s,
    url: 'https://github.com/PostHog/posthog-ios.git',
    requirement: { kind: 'upToNextMinorVersion', minimumVersion: posthog_ios_version },
    products: ['PostHog']
  )
  # React Native 0.87 and 0.88 build a static `spm_dependency` pod into the shared
  # products dir and point the app's `-fmodule-map-file` flags at
  # `<pod>.modulemap`, but the module map is named after the module
  # (`posthog_react_native_plugin`), not the pod, so the flags keep the old
  # `<pod>/<module>.modulemap` path and the build fails with "module map file not
  # found". Rewrite the path with the module name too. React Native fixed this in
  # 0.89 (https://github.com/facebook/react-native/pull/59182), so the patch only
  # applies to 0.87 and 0.88, read from the package.json of the react-native (or
  # react-native-macos) package that defines `SPMManager`.
  rn_version_needs_modulemap_fix = lambda do
    return false unless defined?(::SPMManager) && ::SPMManager.private_method_defined?(:rewrite_aggregate_modulemap_references)
    return false unless ::SPMManager.instance_method(:rewrite_aggregate_modulemap_references).arity == 2

    spm_rb = ::SPMManager.instance_method(:rewrite_aggregate_modulemap_references).source_location&.first
    return false unless spm_rb

    rn_package = File.expand_path('../../package.json', File.dirname(spm_rb))
    rn = JSON.parse(File.read(rn_package)) rescue nil
    return false unless rn && %w[react-native react-native-macos].include?(rn['name'])

    major, minor = rn['version'].to_s.split('.').map(&:to_i)
    major == 0 && [87, 88].include?(minor)
  end
  if rn_version_needs_modulemap_fix.call && !defined?(::PostHogReactNativePluginModuleMapFix)
    module ::PostHogReactNativePluginModuleMapFix
      private

      def rewrite_aggregate_modulemap_references(installer, pod_names)
        super
        pod = installer.pod_targets.find { |target| target.pod_name == 'posthog-react-native-plugin' }
        return unless pod && pod_names.include?(pod.label)

        old_path = "${PODS_CONFIGURATION_BUILD_DIR}/#{pod.label}/#{pod.product_module_name}.modulemap"
        new_path = "${PODS_CONFIGURATION_BUILD_DIR}/#{pod.product_module_name}.modulemap"
        installer.aggregate_targets.each do |aggregate_target|
          aggregate_target.xcconfigs.each do |config_name, config_file|
            changed = false
            %w[OTHER_CFLAGS OTHER_SWIFT_FLAGS].each do |key|
              value = config_file.attributes[key]
              next unless value&.include?(old_path)

              config_file.attributes[key] = value.gsub(old_path, new_path)
              changed = true
            end
            config_file.save_as(aggregate_target.xcconfig_path(config_name)) if changed
          end
        end
      end
    end
    ::SPMManager.prepend(::PostHogReactNativePluginModuleMapFix)
  end
  s.swift_versions = "5.3"

  install_modules_dependencies(s)
end
