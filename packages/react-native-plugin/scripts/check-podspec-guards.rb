# Evaluates the plugin podspec against Podfiles built with the real CocoaPods
# DSL and checks which ones `pod install` would reject.
# Run: ruby packages/react-native-plugin/scripts/check-podspec-guards.rb
require 'cocoapods'

PODSPEC = File.expand_path('../posthog-react-native-plugin.podspec', __dir__)
PLUGIN = 'posthog-react-native-plugin'

# React Native's helpers, which the podspec calls; the guards run before them.
def spm_dependency(*, **); end
def install_modules_dependencies(*); end

# The podspec reads the selected Xcode from `xcodebuild -version`. Fake that one call so
# the cases don't depend on the Xcode installed on this machine.
DEFAULT_XCODE = "Xcode 26.6\nBuild version 17F5\n".freeze
$xcodebuild_output = DEFAULT_XCODE
def `(command)
  command.start_with?('xcodebuild -version') ? $xcodebuild_output : super
end

def evaluate(podfile)
  Pod::Config.instance.instance_variable_set(:@podfile, podfile)
  Pod::Specification.from_file(PODSPEC)
  nil
rescue StandardError => e
  e.message
ensure
  Pod::Config.instance.instance_variable_set(:@podfile, nil)
end

CASES = {
  'plugin alone installs' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }],
  'plugin with posthog-react-native-session-replay is rejected' => ['`posthog-react-native-session-replay` pod', proc {
    platform :ios, '15.1'
    target 'App' do
      pod PLUGIN, path: '..'
      pod 'posthog-react-native-session-replay', path: '../replay'
    end
  }],
  "plugin with pod 'PostHog' is rejected" => ['`PostHog` pod', proc {
    platform :ios, '15.1'
    target 'App' do
      pod PLUGIN, path: '..'
      pod 'PostHog', '~> 3.58'
    end
  }],
  "pod 'PostHog' in a target without the plugin installs" => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
    target('Widget') { pod 'PostHog', '~> 3.58' }
  }],
  "pod 'PostHog' in a target that inherits the plugin is rejected" => ['`PostHog` pod', proc {
    platform :ios, '15.1'
    target 'App' do
      pod PLUGIN, path: '..'
      target 'AppTests' do
        inherit! :complete
        pod 'PostHog', '~> 3.58'
      end
    end
  }],
  "plugin in a target that inherits pod 'PostHog' is rejected" => ['`PostHog` pod', proc {
    platform :ios, '15.1'
    target 'App' do
      pod 'PostHog', '~> 3.58'
      target 'AppTests' do
        inherit! :complete
        pod PLUGIN, path: '..'
      end
    end
  }],
  'generate_multiple_pod_projects is rejected' => ['`generate_multiple_pod_projects`', proc {
    install! 'cocoapods', generate_multiple_pod_projects: true
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }],
  'deduplicate_targets => false is rejected' => ['`deduplicate_targets => false`', proc {
    install! 'cocoapods', deduplicate_targets: false
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }],
  'plugin targets with different platforms are rejected' => ['different platforms', proc {
    target 'App' do
      platform :ios, '15.1'
      pod PLUGIN, path: '..'
    end
    target 'MacApp' do
      platform :osx, '12.0'
      pod PLUGIN, path: '..'
    end
  }],
  'plugin targets with different linkage are rejected' => ['different platforms', proc {
    platform :ios, '15.1'
    target 'App' do
      use_frameworks! linkage: :dynamic
      pod PLUGIN, path: '..'
    end
    target('Extension') { pod PLUGIN, path: '..' }
  }],
  'plugin targets with the same platform and linkage install' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
    target('Extension') { pod PLUGIN, path: '..' }
  }],
  # Each case below is [expected error, Podfile, `xcodebuild -version` output, env].
  'Xcode 26.2 is rejected' => ['needs Xcode 26.3 or later', proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }, "Xcode 26.2\nBuild version 17C52\n", {}],
  'Xcode 26.3 installs' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }, "Xcode 26.3\nBuild version 17C529\n", {}],
  'Xcode 26.3 Beta installs' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }, "Xcode 26.3 Beta\nBuild version 17C5\n", {}],
  'unreadable xcodebuild output installs' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }, "xcode-select: error: tool 'xcodebuild' requires Xcode\n", {}],
  'Xcode 26.2 installs when no target uses the plugin' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod 'AFNetworking' }
  }, "Xcode 26.2\nBuild version 17C52\n", {}],
  'Xcode 26.2 is rejected for a macOS target' => ['needs Xcode 26.3 or later', proc {
    platform :osx, '12.0'
    target('MacApp') { pod PLUGIN, path: '..' }
  }, "Xcode 26.2\nBuild version 17C52\n", {}],
  'Xcode 26.2 is rejected for a target with no platform line' => ['needs Xcode 26.3 or later', proc {
    target('App') { pod PLUGIN, path: '..' }
  }, "Xcode 26.2\nBuild version 17C52\n", {}],
  'Xcode 26.2 installs with POSTHOG_SKIP_XCODE_VERSION_CHECK=1' => [nil, proc {
    platform :ios, '15.1'
    target('App') { pod PLUGIN, path: '..' }
  }, "Xcode 26.2\nBuild version 17C52\n", { 'POSTHOG_SKIP_XCODE_VERSION_CHECK' => '1' }]
}.freeze

failures = CASES.reject do |name, (expected, dsl, xcode, env)|
  $xcodebuild_output = xcode || DEFAULT_XCODE
  (env || {}).each { |key, value| ENV[key] = value }
  error = evaluate(Pod::Podfile.new(&dsl))
  passed = expected ? error&.include?(expected) : error.nil?
  puts "#{passed ? 'ok  ' : 'FAIL'} #{name}#{passed ? '' : ": got #{error.inspect}"}"
  passed
ensure
  (env || {}).each_key { |key| ENV.delete(key) }
  $xcodebuild_output = DEFAULT_XCODE
end
exit(failures.empty? ? 0 : 1)
