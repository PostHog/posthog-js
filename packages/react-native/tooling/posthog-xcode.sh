#!/bin/bash
# Portions of this file are derived from getsentry/sentry-react-native
# Copyright (c) 2017 Sentry
# Licensed under the MIT License: https://github.com/getsentry/sentry-react-native/blob/main/LICENSE.md
# Bundle React Native code and images
# PWD=ios

# print commands before executing them and stop on first error
set -x -e

# Ensure common tool paths are available so hog and posthog-cli can be found and auto-detect git
# (Xcode runs build phases with a minimal PATH)
export PATH="/usr/bin:/usr/local/bin:/opt/homebrew/bin:$HOME/.cargo/bin:$HOME/.local/bin:$HOME/.posthog:$PATH"

print_prefixed_output() {
  local prefix="$1"
  local output="$2"

  if [ -n "$output" ]; then
    echo "$output" | awk -v prefix="$prefix" '{print prefix $0}'
  fi
}

print_command_error() {
  local command_name="$1"
  local exit_code="$2"
  local output="$3"

  echo "error: ${command_name} failed with exit code ${exit_code}"
  print_prefixed_output "error: ${command_name} - " "$output"
}

# WITH_ENVIRONMENT is executed by React Native

POSTHOG_SKIP_ON_CONFLICT_ENABLED="${POSTHOG_SKIP_ON_CONFLICT:-}"
POSTHOG_FORCE_ENABLED="${POSTHOG_FORCE:-}"
# The mode is explicit when the environment or a --posthog-release-mode argument supplies it, and
# implicit when only the event default applies. The difference decides how an old posthog-cli is
# handled below: an explicit mode fails the build, the implicit default softens to a bound upload.
POSTHOG_RELEASE_MODE_EXPLICIT=1
if [ -z "${POSTHOG_RELEASE_MODE:-}" ]; then
  POSTHOG_RELEASE_MODE_EXPLICIT=0
fi
POSTHOG_RELEASE_MODE_VALUE="${POSTHOG_RELEASE_MODE:-event}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --posthog-skip-on-conflict)
      POSTHOG_SKIP_ON_CONFLICT_ENABLED=1
      shift
      ;;
    --posthog-force)
      POSTHOG_FORCE_ENABLED=1
      shift
      ;;
    --posthog-release-mode)
      # `shift 2` past the end of the argument list makes `set -e` abort the wrapper silently.
      if [ "$#" -lt 2 ]; then
        echo "error: --posthog-release-mode needs a value ('symbol-set' or 'event')"
        exit 1
      fi
      POSTHOG_RELEASE_MODE_VALUE="$2"
      POSTHOG_RELEASE_MODE_EXPLICIT=1
      shift 2
      ;;
    --posthog-release-mode=*)
      POSTHOG_RELEASE_MODE_VALUE="${1#*=}"
      POSTHOG_RELEASE_MODE_EXPLICIT=1
      shift
      ;;
    --)
      shift
      break
      ;;
    *)
      break
      ;;
  esac
done

posthog_flag_is_enabled() {
  [ "$1" = "1" ] || [ "$1" = "true" ]
}

# How an upload treats a symbol set that already exists with different content: skip-on-conflict
# keeps the stored one, force overwrites it, and the default fails the build. hog and posthog-cli
# declare the two flags mutually exclusive, so reject the pair here rather than letting the upload fail on
# an argument-parser error after the bundle is built.
if posthog_flag_is_enabled "$POSTHOG_SKIP_ON_CONFLICT_ENABLED" && posthog_flag_is_enabled "$POSTHOG_FORCE_ENABLED"; then
  echo "error: posthog skip-on-conflict and force cannot both be set. hog and posthog-cli accept only one of --skip-on-conflict and --force."
  exit 1
fi

POSTHOG_UPLOAD_ARGS=()
if posthog_flag_is_enabled "$POSTHOG_SKIP_ON_CONFLICT_ENABLED"; then
  POSTHOG_UPLOAD_ARGS+=(--skip-on-conflict)
fi
if posthog_flag_is_enabled "$POSTHOG_FORCE_ENABLED"; then
  POSTHOG_UPLOAD_ARGS+=(--force)
fi

# How the release a build belongs to gets associated with the exceptions it reports. This covers
# the Hermes source maps only. The dSYM upload always binds to the release its build creates.
#   event (the default) uploads the maps release-independent, and each event resolves its own
#     release from the $app_namespace / $app_version / $app_build the SDK already sends. Xcode's
#     build settings supply matching coordinates below, so nothing is injected into the app.
#   symbol-set stamps the release onto the uploaded maps instead, and an exception inherits the
#     release of the maps its frames resolved against.
POSTHOG_RELEASE_MODE_ARGS=()
if [ -n "$POSTHOG_RELEASE_MODE_VALUE" ]; then
  case "$POSTHOG_RELEASE_MODE_VALUE" in
    symbol-set|event) ;;
    *)
      echo "error: posthog release mode must be 'symbol-set' or 'event', was '$POSTHOG_RELEASE_MODE_VALUE'"
      exit 1
      ;;
  esac

  # posthog-cli reads POSTHOG_RELEASE_MODE itself when --release-mode is absent, which it
  # deliberately is in symbol-set mode so the flag stays optional against a CLI predating it. Pin
  # the resolved mode so a variable inherited from the build environment cannot quietly override
  # an explicit --posthog-release-mode.
  export POSTHOG_RELEASE_MODE="$POSTHOG_RELEASE_MODE_VALUE"
  if [ "$POSTHOG_RELEASE_MODE_VALUE" != "symbol-set" ]; then
    POSTHOG_RELEASE_MODE_ARGS=(--release-mode "$POSTHOG_RELEASE_MODE_VALUE")
  fi
fi

REACT_NATIVE_XCODE_DEFAULT="../node_modules/react-native/scripts/react-native-xcode.sh"
REACT_NATIVE_XCODE="$REACT_NATIVE_XCODE_DEFAULT"
# A config plugin may already wrap the React Native script. Keep the complete
# command for execution, but locate the RN script within it so its intermediate
# Hermes source map can be preserved before any wrapper runs.
for command_arg in "$@"; do
  case "$command_arg" in
    *packager/react-native-xcode.sh|*scripts/react-native-xcode.sh)
      REACT_NATIVE_XCODE="$command_arg"
      break
      ;;
  esac
done

# Some outer wrappers only forward posthog-xcode.sh, without the original RN
# script argument. Resolve hoisted installs when the standard relative path is
# unavailable instead of assuming node_modules lives directly above ios/.
if [ "$#" -eq 0 ] && [ ! -f "$REACT_NATIVE_XCODE_DEFAULT" ]; then
  REACT_NATIVE_PACKAGE_JSON=$("${NODE_BINARY:-node}" --print "require.resolve('react-native/package.json')" 2>/dev/null || true)
  RESOLVED_REACT_NATIVE_XCODE="$(dirname "$REACT_NATIVE_PACKAGE_JSON")/scripts/react-native-xcode.sh"
  if [ -n "$REACT_NATIVE_PACKAGE_JSON" ] && [ -f "$RESOLVED_REACT_NATIVE_XCODE" ]; then
    REACT_NATIVE_XCODE_DEFAULT="$RESOLVED_REACT_NATIVE_XCODE"
    REACT_NATIVE_XCODE="$RESOLVED_REACT_NATIVE_XCODE"
  fi
fi

# Check if DERIVED_FILE_DIR exists, defined by Xcode
if [ ! -d "$DERIVED_FILE_DIR" ]; then
  echo "error: DERIVED_FILE_DIR does not exist: $DERIVED_FILE_DIR"
  exit 1
fi

# RN/users can define a BUNDLE_NAME, or fallback to main
SOURCEMAP_NAME="${BUNDLE_NAME:-main}.jsbundle.map"

[ -z "$SOURCEMAP_FILE" ] && export SOURCEMAP_FILE="$DERIVED_FILE_DIR/$SOURCEMAP_NAME"

# Check if CONFIGURATION_BUILD_DIR exists, defined by Xcode
if [ ! -d "$CONFIGURATION_BUILD_DIR" ]; then
  echo "error: CONFIGURATION_BUILD_DIR does not exist: $CONFIGURATION_BUILD_DIR"
  exit 1
fi

# Prints where a CLI is installed, checking the locations its installers use. Xcode starts with a
# very limited $PATH, so `command -v` alone misses most of them.
find_posthog_tool() {
  local name="$1"
  local npm_global_prefix
  local npm_local_root
  if [ -f "$HOME/.posthog/$name" ]; then
    echo "$HOME/.posthog/$name"
    return
  fi
  npm_global_prefix=$(npm prefix -g 2>/dev/null || true)
  if [ -n "$npm_global_prefix" ] && [ -f "$npm_global_prefix/bin/$name" ]; then
    echo "$npm_global_prefix/bin/$name"
    return
  fi
  npm_local_root=$(npm root 2>/dev/null || true)
  if [ -n "$npm_local_root" ] && [ -f "$npm_local_root/.bin/$name" ]; then
    echo "$npm_local_root/.bin/$name"
    return
  fi
  command -v "$name" 2>/dev/null || true
}

POSTHOG_MIGRATION_GUIDE="https://posthog.com/docs/cli/migrating"

# Names the CI the build runs in when hog can upload there with the job's OIDC token, checked the way
# hog detects it. Read here, before the git metadata step below sets GITHUB_ACTIONS for local builds.
posthog_oidc_ci_name() {
  if [ -n "${DEPOT_JOB_URL:-}" ]; then
    echo "Depot CI"
  elif [ "${GITHUB_ACTIONS:-}" = "true" ]; then
    echo "GitHub Actions"
  elif [ "${GITLAB_CI:-}" = "true" ] && [ "${CI_SERVER_URL:-}" = "https://gitlab.com" ]; then
    echo "GitLab.com"
  fi
}
POSTHOG_OIDC_CI_NAME=$(posthog_oidc_ci_name)

# hog is PostHog's CLI and replaces posthog-cli. Builds use hog when it is installed, and keep
# working with posthog-cli and its old commands when it is not.
POSTHOG_CLI_KIND=""
PH_CLI_PATH=$(find_posthog_tool hog)
if [ -n "$PH_CLI_PATH" ] && [ -x "$PH_CLI_PATH" ]; then
  POSTHOG_CLI_KIND="hog"
else
  PH_CLI_PATH=$(find_posthog_tool posthog-cli)
  if [ -z "$PH_CLI_PATH" ] || [ ! -x "$PH_CLI_PATH" ]; then
    echo "error: hog not found. Install it with \`npm install -g hog\` or \`brew install posthog/tap/hog\`, then log in with \`hog auth login\`."
    exit 1
  fi

  set +x
  POSTHOG_CLI_DEPRECATION="[PostHog] posthog-cli is deprecated and replaced by hog, PostHog's new CLI. Install hog to keep uploading: $POSTHOG_MIGRATION_GUIDE"
  if [ "$POSTHOG_OIDC_CI_NAME" = "GitHub Actions" ]; then
    POSTHOG_CLI_DEPRECATION="$POSTHOG_CLI_DEPRECATION In GitHub Actions, install hog with the PostHog/setup-hog action, and the job can upload with its OIDC token instead of a personal API key."
  fi
  echo "warning: $POSTHOG_CLI_DEPRECATION"
  set -x
  POSTHOG_CLI_KIND="posthog-cli"
fi

# Prints the value a dotenv file gives a name, read the way hog reads the file: trimmed KEY=VALUE
# lines, `#` comments, one pair of matching quotes stripped, and the last line for a name wins.
# Fails when the file gives the name no value.
posthog_dotenv_value() {
  local file="$1"
  local name="$2"
  local line
  local key
  local value
  local found=""

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    case "$line" in
      ""|"#"*) continue ;;
      *=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    key="${key%"${key##*[![:space:]]}"}"
    [ "$key" = "$name" ] || continue
    value="${line#*=}"
    value="${value#"${value%%[![:space:]]*}"}"
    if [ "${#value}" -ge 2 ]; then
      case "$value" in
        \"*\"|\'*\') value="${value:1:${#value}-2}" ;;
      esac
    fi
    found="$value"
  done < "$file"

  [ -n "$found" ] || return 1
  printf '%s' "$found"
}

POSTHOG_LEGACY_ENV_PAIRS=(
  POSTHOG_CLI_API_KEY:HOG_PERSONAL_API_KEY
  POSTHOG_CLI_TOKEN:HOG_PERSONAL_API_KEY
  POSTHOG_CLI_PROJECT_ID:HOG_PROJECT_ID
  POSTHOG_CLI_ENV_ID:HOG_PROJECT_ID
  POSTHOG_CLI_HOST:HOG_HOST
  POSTHOG_CLI_DOTENV_FILE:HOG_DOTENV_FILE
  POSTHOG_CLI_DRY_RUN:HOG_DRY_RUN
  POSTHOG_CLIENT_RATE_LIMIT:HOG_RATE_LIMIT
  POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY:HOG_UPLOAD_CONCURRENCY
  POSTHOG_HOME:HOG_HOME
)

posthog_legacy_variable_warning() {
  echo "warning: [PostHog] $1 is a posthog-cli variable. hog reads it as $2 for you, but a future major release will stop reading it. Rename it to $2. Migration guide: $POSTHOG_MIGRATION_GUIDE"
}

if [ "$POSTHOG_CLI_KIND" = "hog" ]; then
  # hog reads only HOG_ variables. Carry over the posthog-cli ones a build already sets without
  # overriding a HOG_ one, and name the rename. Tracing is off so the build log never shows a key.
  set +x
  for posthog_env_pair in "${POSTHOG_LEGACY_ENV_PAIRS[@]}"; do
    posthog_legacy_name=${posthog_env_pair%%:*}
    posthog_hog_name=${posthog_env_pair#*:}
    if [ -z "${!posthog_hog_name:-}" ] && [ -n "${!posthog_legacy_name:-}" ]; then
      export "$posthog_hog_name=${!posthog_legacy_name}"
      posthog_legacy_variable_warning "$posthog_legacy_name" "$posthog_hog_name"
    fi
  done

  # hog reads only HOG_ names from a dotenv file, and stops at a file without HOG_PERSONAL_API_KEY.
  # A file written for posthog-cli moves to the environment instead, because hog only takes a key
  # from the environment with its project. Like hog and posthog-cli, this reads only the
  # credentials, and only when the environment has no key. The key, project and host then move as
  # one set, so a key never goes to a host from another source, though an environment HOG_HOST
  # still sets the host, as in hog.
  if [ -z "${HOG_PERSONAL_API_KEY:-}" ] && [ -n "${HOG_DOTENV_FILE:-}" ] && [ -f "$HOG_DOTENV_FILE" ] && [ -r "$HOG_DOTENV_FILE" ] &&
    ! posthog_dotenv_value "$HOG_DOTENV_FILE" HOG_PERSONAL_API_KEY >/dev/null && {
    posthog_dotenv_value "$HOG_DOTENV_FILE" POSTHOG_CLI_API_KEY >/dev/null ||
      posthog_dotenv_value "$HOG_DOTENV_FILE" POSTHOG_CLI_TOKEN >/dev/null
  }; then
    posthog_file_set=" "
    for posthog_env_pair in "${POSTHOG_LEGACY_ENV_PAIRS[@]}"; do
      posthog_legacy_name=${posthog_env_pair%%:*}
      posthog_hog_name=${posthog_env_pair#*:}
      case "$posthog_file_set" in
        *" $posthog_hog_name "*) continue ;;
      esac
      case "$posthog_hog_name" in
        HOG_PERSONAL_API_KEY|HOG_PROJECT_ID) ;;
        HOG_HOST)
          [ -z "${HOG_HOST:-}" ] || continue
          ;;
        *) continue ;;
      esac

      if posthog_file_value=$(posthog_dotenv_value "$HOG_DOTENV_FILE" "$posthog_hog_name"); then
        export "$posthog_hog_name=$posthog_file_value"
        posthog_file_set="$posthog_file_set$posthog_hog_name "
      elif posthog_file_value=$(posthog_dotenv_value "$HOG_DOTENV_FILE" "$posthog_legacy_name"); then
        export "$posthog_hog_name=$posthog_file_value"
        posthog_file_set="$posthog_file_set$posthog_hog_name "
        posthog_legacy_variable_warning "$posthog_legacy_name in $HOG_DOTENV_FILE" "$posthog_hog_name"
      fi
    done
    posthog_file_value=""
  fi

  # HOG_DRY_RUN, after the posthog-cli carry-over, read as hog reads it: trimmed, any case.
  posthog_dry_run="${HOG_DRY_RUN:-}"
  posthog_dry_run="${posthog_dry_run#"${posthog_dry_run%%[![:space:]]*}"}"
  posthog_dry_run="${posthog_dry_run%"${posthog_dry_run##*[![:space:]]}"}"
  case "$(printf '%s' "$posthog_dry_run" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) POSTHOG_HOG_DRY_RUN=1 ;;
    *) POSTHOG_HOG_DRY_RUN=0 ;;
  esac

  if [ -n "$POSTHOG_OIDC_CI_NAME" ] && [ -n "${HOG_PERSONAL_API_KEY:-}" ]; then
    echo "warning: [PostHog] This build runs in $POSTHOG_OIDC_CI_NAME, which can upload with the job's OIDC token instead of a personal API key. Run \`hog ci setup --scope error_tracking:write\` once in the repository, then remove the key. Migration guide: $POSTHOG_MIGRATION_GUIDE"
  fi
  set -x

  # hog takes --release-mode and --info-plist on every command, so the version floors below only
  # apply to posthog-cli. The flag beats HOG_RELEASE_MODE and posthog.json, so hog gets it only for
  # a mode the build configured, and otherwise resolves the mode itself.
  POSTHOG_CLI_SUPPORTS_INFO_PLIST=1
  POSTHOG_RELEASE_MODE_ARGS=()
  if [ "$POSTHOG_RELEASE_MODE_EXPLICIT" = "1" ]; then
    POSTHOG_RELEASE_MODE_ARGS=(--release-mode "$POSTHOG_RELEASE_MODE_VALUE")
  fi
fi

INFO_PLIST_MIN_POSTHOG_CLI_VERSION="0.15.1"
if [ "$POSTHOG_CLI_KIND" = "posthog-cli" ]; then
  PH_CLI_VERSION=$("$PH_CLI_PATH" --version 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+)+' | head -n1 || true)
  POSTHOG_CLI_SUPPORTS_INFO_PLIST=0
  if [ -n "$PH_CLI_VERSION" ]; then
    LOWEST_POSTHOG_CLI_VERSION=$(printf '%s\n%s\n' "$INFO_PLIST_MIN_POSTHOG_CLI_VERSION" "$PH_CLI_VERSION" | sort -t. -k1,1n -k2,2n -k3,3n | head -n1)
    if [ "$LOWEST_POSTHOG_CLI_VERSION" = "$INFO_PLIST_MIN_POSTHOG_CLI_VERSION" ]; then
      POSTHOG_CLI_SUPPORTS_INFO_PLIST=1
    fi
  fi

  # The CLI is whatever the machine has, not a pinned version, so an older one rejects --release-mode
  # with a bare argument-parser error. Checks the version read above, and mirrors the floor check in
  # posthog-ios build-tools/upload-symbols.sh. POSTHOG_SKIP_CLI_VERSION_CHECK=1 allows a posthog-cli
  # built from source, which reports its Cargo manifest version rather than the version it ships as.
  # posthog-cli 0.16.0 added --release-mode to the hermes commands (PostHog/posthog#87660). Keep this
  # in step with PostHogCli.MIN_RELEASE_MODE_VERSION in posthog.gradle.
  MIN_RELEASE_MODE_CLI_VERSION="0.16.0"
  # A SKIP_BUNDLING build (a native-only compile) exits before the hermes clone/upload below, so the
  # --release-mode flag they carry is never applied. Skip the floor check for it, otherwise the default
  # event mode fails such a build over a posthog-cli version it never exercises.
  if [ ${#POSTHOG_RELEASE_MODE_ARGS[@]} -gt 0 ] && [ "${POSTHOG_SKIP_CLI_VERSION_CHECK:-}" != "1" ] && [ -z "${SKIP_BUNDLING:-}" ]; then
    POSTHOG_CLI_SUPPORTS_RELEASE_MODE=0
    if [ -n "$PH_CLI_VERSION" ]; then
      # If the minimum sorts first, the installed version is at or above it.
      PH_CLI_LOWEST=$(printf '%s\n%s\n' "$MIN_RELEASE_MODE_CLI_VERSION" "$PH_CLI_VERSION" | sort -t. -k1,1n -k2,2n -k3,3n | head -n1)
      if [ "$PH_CLI_LOWEST" = "$MIN_RELEASE_MODE_CLI_VERSION" ]; then
        POSTHOG_CLI_SUPPORTS_RELEASE_MODE=1
      fi
    fi
    if [ "$POSTHOG_CLI_SUPPORTS_RELEASE_MODE" != "1" ]; then
      if [ "$POSTHOG_RELEASE_MODE_EXPLICIT" = "1" ]; then
        if [ -z "$PH_CLI_VERSION" ]; then
          echo "error: could not determine the posthog-cli version, which release mode '$POSTHOG_RELEASE_MODE_VALUE' needs. Install hog (npm install -g hog), or upgrade posthog-cli: npm install -g @posthog/cli@latest"
          exit 1
        fi
        echo "error: release mode '$POSTHOG_RELEASE_MODE_VALUE' needs posthog-cli >= ${MIN_RELEASE_MODE_CLI_VERSION} (found ${PH_CLI_VERSION}). Install hog (npm install -g hog), or upgrade posthog-cli: npm install -g @posthog/cli@latest"
        exit 1
      fi
      # Nothing configured the mode, so keep the old posthog-cli working: upload without the flag,
      # which binds the maps to the release, as builds did before the event default existed.
      echo "warning: posthog-cli ${PH_CLI_VERSION:-unknown} predates release mode '$POSTHOG_RELEASE_MODE_VALUE' (needs >= ${MIN_RELEASE_MODE_CLI_VERSION}). Uploading Hermes source maps bound to the release. Install hog (npm install -g hog), or upgrade posthog-cli: npm install -g @posthog/cli@latest"
      POSTHOG_RELEASE_MODE_ARGS=()
    fi
  fi
fi

# mimics how the file is defined in node_modules/react-native/scripts/react-native-xcode.sh (PACKAGER_SOURCEMAP_FILE)
SOURCEMAP_PACKAGER_FILE="$CONFIGURATION_BUILD_DIR/$SOURCEMAP_NAME"

# The native runtime reports these values from the built Info.plist. Prefer the source Info.plist so
# source maps use the same release when Expo EAS remote versioning does not update Xcode's defaults.
resolve_posthog_ios_release_info() {
  resolve_posthog_build_setting_references() {
    local value="$1"
    local token
    local name
    local replacement
    local prefix
    local suffix

    while [[ "$value" =~ (\$\(([A-Za-z_][A-Za-z0-9_]*)\)|\$\{([A-Za-z_][A-Za-z0-9_]*)\}) ]]; do
      token=${BASH_REMATCH[1]}
      name=${BASH_REMATCH[2]:-${BASH_REMATCH[3]}}
      replacement=$(printenv "$name" 2>/dev/null) || return
      prefix=${value%%"$token"*}
      suffix=${value#*"$token"}
      value="${prefix}${replacement}${suffix}"
    done
    printf '%s' "$value"
  }

  POSTHOG_RELEASE_VERSION="${MARKETING_VERSION:-}"
  POSTHOG_BUILD_VERSION="${CURRENT_PROJECT_VERSION:-}"
  POSTHOG_PLIST_BUDDY="${POSTHOG_PLIST_BUDDY:-/usr/libexec/PlistBuddy}"
  POSTHOG_INFO_PLIST="${INFOPLIST_FILE:-}"
  POSTHOG_USE_INFO_PLIST=0

  # Bare C preprocessor macros cannot be expanded safely here, and the product plist may belong to
  # a previous build. Preserve the existing Xcode-setting fallback for preprocessed plists.
  if [ "${INFOPLIST_PREPROCESS:-}" = "YES" ] || [ -z "$POSTHOG_INFO_PLIST" ]; then
    return 0
  fi
  case "$POSTHOG_INFO_PLIST" in
    /*) ;;
    *) POSTHOG_INFO_PLIST="${SRCROOT}/${POSTHOG_INFO_PLIST}" ;;
  esac
  if [ ! -f "$POSTHOG_INFO_PLIST" ]; then
    return 0
  fi
  if [ "$POSTHOG_CLI_SUPPORTS_INFO_PLIST" = "1" ]; then
    POSTHOG_USE_INFO_PLIST=1
    return 0
  fi
  if [ ! -x "$POSTHOG_PLIST_BUDDY" ]; then
    return 0
  fi

  POSTHOG_PLIST_RELEASE_VERSION=$("$POSTHOG_PLIST_BUDDY" -c "Print :CFBundleShortVersionString" "$POSTHOG_INFO_PLIST" 2>/dev/null || true)
  POSTHOG_PLIST_BUILD_VERSION=$("$POSTHOG_PLIST_BUDDY" -c "Print :CFBundleVersion" "$POSTHOG_INFO_PLIST" 2>/dev/null || true)
  POSTHOG_PLIST_RELEASE_VERSION=$(resolve_posthog_build_setting_references "$POSTHOG_PLIST_RELEASE_VERSION" || true)
  POSTHOG_PLIST_BUILD_VERSION=$(resolve_posthog_build_setting_references "$POSTHOG_PLIST_BUILD_VERSION" || true)

  case "$POSTHOG_PLIST_RELEASE_VERSION" in
    ""|*"\$("*|*"\${"*) ;;
    *) POSTHOG_RELEASE_VERSION="$POSTHOG_PLIST_RELEASE_VERSION" ;;
  esac
  case "$POSTHOG_PLIST_BUILD_VERSION" in
    ""|*"\$("*|*"\${"*) ;;
    *) POSTHOG_BUILD_VERSION="$POSTHOG_PLIST_BUILD_VERSION" ;;
  esac
}

resolve_posthog_ios_release_info

CLI_RELEASE_ARGS=()
if [ "$POSTHOG_USE_INFO_PLIST" = "1" ]; then
  CLI_RELEASE_ARGS+=(--info-plist "$POSTHOG_INFO_PLIST")
else
  if [ -n "${PRODUCT_BUNDLE_IDENTIFIER}" ]; then
    CLI_RELEASE_ARGS+=(--release-name "$PRODUCT_BUNDLE_IDENTIFIER")
  fi
  if [ -n "${POSTHOG_RELEASE_VERSION}" ]; then
    CLI_RELEASE_ARGS+=(--release-version "$POSTHOG_RELEASE_VERSION")
  fi
  if [ -n "${POSTHOG_BUILD_VERSION}" ]; then
    CLI_RELEASE_ARGS+=(--build "$POSTHOG_BUILD_VERSION")
  fi
fi

# RN deletes the PACKAGER_SOURCEMAP_FILE file after execution but we need it
# lets patch the script to comment out this part if not yet
if grep -q '^[[:space:]]*rm.*PACKAGER_SOURCEMAP_FILE' "$REACT_NATIVE_XCODE"; then
  echo "Patching React Native script to preserve sourcemap file..."
  if sed --version >/dev/null 2>&1; then
    sed -i 's/^[[:space:]]*rm.*PACKAGER_SOURCEMAP_FILE/#&/' "$REACT_NATIVE_XCODE"
  else
    sed -i '' 's/^[[:space:]]*rm.*PACKAGER_SOURCEMAP_FILE/#&/' "$REACT_NATIVE_XCODE"
  fi
  echo "Patched: commented out rm PACKAGER_SOURCEMAP_FILE line"
fi

# Execute the complete bundle command so other source-map wrappers keep their
# script path and arguments. Fall back to the standard RN script when an outer
# wrapper invokes posthog-xcode.sh without forwarding its remaining arguments.
set +x +e # disable printing commands and allow continuing on error
if [ "$#" -gt 0 ]; then
  RN_XCODE_OUTPUT=$("$@" 2>&1)
else
  RN_XCODE_OUTPUT=$(/bin/sh "$REACT_NATIVE_XCODE_DEFAULT" 2>&1)
fi
RN_XCODE_EXIT_CODE=$?
if [ $RN_XCODE_EXIT_CODE -eq 0 ]; then
  echo "$RN_XCODE_OUTPUT" | awk '{print "output: react-native-xcode - " $0}'
else
  echo "error: react-native-xcode - $RN_XCODE_OUTPUT"
  exit $RN_XCODE_EXIT_CODE
fi
set -x -e # re-enable

# files wont exist if skip bundling
set +x +e
if [[ "$SKIP_BUNDLING" ]]; then
  echo "SKIP_BUNDLING enabled; skipping $POSTHOG_CLI_KIND upload calls."
  exit 0;
fi

# hog's dry-run clone writes no composed map, so its dry-run upload then finds no chunk ID and
# fails the build. posthog-cli exits 0 from both steps in a dry run, so a hog dry run skips both.
if [ "${POSTHOG_HOG_DRY_RUN:-0}" = "1" ]; then
  echo "[PostHog] HOG_DRY_RUN is on, so the build skipped the Hermes source map upload."
  exit 0
fi
set -x -e

# hog and posthog-cli auto-detect git by walking UP from the directory they upload
# (the sourcemap location). For Xcode, that's ~/Library/Developer/Xcode/DerivedData/
# which is outside the project tree, so .git is never found.
#
# Workaround for posthog-cli on local builds: populate GITHUB_* env vars from the local git
# remote so the CLI's GitHub Actions detection path picks them up. The CLI
# doesn't validate the host. It builds the remote URL as
# "{GITHUB_SERVER_URL}/{GITHUB_REPOSITORY}.git", so this works regardless of
# the user's actual git provider (GitHub, GitLab, Bitbucket, self-hosted, ...).
#
# We only do this when not already inside a CI environment the CLI recognizes
# natively (GitHub Actions, Vercel). Those runners inject the real variables
# themselves, and we don't want to overwrite them with locally-derived ones.
#
# hog never gets these variables: it reads GITHUB_ACTIONS to pick the CI whose OIDC token it
# signs in with, so a faked value breaks GitLab.com OIDC and stored logins for a self-hosted
# instance. Its uploads from outside a GitHub Actions or Vercel build carry no git metadata.
#
set +e # best-effort git metadata; failures must not abort the build
if [ "$POSTHOG_CLI_KIND" = "posthog-cli" ] && [ -z "$GITHUB_SHA" ] && [ -z "$VERCEL" ]; then
  GIT_TOPLEVEL=$(git -C "${SRCROOT:-$(pwd)}" rev-parse --show-toplevel 2>/dev/null)
  if [ -n "$GIT_TOPLEVEL" ]; then
    GIT_REMOTE_URL=$(git -C "$GIT_TOPLEVEL" config --get remote.origin.url 2>/dev/null)
    if [ -n "$GIT_REMOTE_URL" ]; then
      # Parse host and "owner/repo" from either:
      #   git@host:owner/repo.git                    → host=host, repo=owner/repo
      #   https://host/owner/repo.git                → host=host, repo=owner/repo
      #   ssh://git@host:port/owner/repo             → host=host, repo=owner/repo
      #   git@gitlab.com:org/subgroup/repo.git       → host=gitlab.com, repo=org/subgroup/repo
      # Strip leading scheme + optional user@, then take everything up to the first : or /
      GIT_HOST=$(echo "$GIT_REMOTE_URL" | sed -E 's#^[a-z]+://##; s#^[^@]*@##; s#[:/].*$##')
      # Strip scheme + user@host + separator, optional port, and .git suffix
      GIT_REPO_PATH=$(echo "$GIT_REMOTE_URL" | sed -E 's#^([a-z]+://)?[^:/]*[:/]##; s#^[0-9]+/##; s#\.git$##')
      # --verify --quiet prints nothing on an unborn branch, where plain `rev-parse HEAD` prints "HEAD"
      GIT_SHA=$(git -C "$GIT_TOPLEVEL" rev-parse --verify --quiet HEAD 2>/dev/null)
      if [ -n "$GIT_HOST" ] && [ -n "$GIT_REPO_PATH" ] && [ -n "$GIT_SHA" ]; then
        GIT_BRANCH_NAME=$(git -C "$GIT_TOPLEVEL" rev-parse --abbrev-ref HEAD 2>/dev/null)
        # --abbrev-ref returns the literal string "HEAD" when the working copy
        # is in a detached-HEAD state (bisect, checking out a tag, CI checkouts
        # that resolved to a SHA). Fall back to the short SHA so the branch
        # field is meaningful rather than just "HEAD".
        if [ "$GIT_BRANCH_NAME" = "HEAD" ]; then
          GIT_BRANCH_NAME=$(git -C "$GIT_TOPLEVEL" rev-parse --short HEAD 2>/dev/null)
        fi
        export GITHUB_ACTIONS="true"
        export GITHUB_SHA="$GIT_SHA"
        export GITHUB_REF_NAME="$GIT_BRANCH_NAME"
        export GITHUB_REPOSITORY="$GIT_REPO_PATH"
        export GITHUB_SERVER_URL="https://${GIT_HOST}"
      fi
    fi
  fi
fi
set -e

if [ "$POSTHOG_CLI_KIND" = "hog" ]; then
  CLI_CLONE_COMMAND=(error-tracking clone "$SOURCEMAP_PACKAGER_FILE" "$SOURCEMAP_FILE")
  CLI_UPLOAD_COMMAND=(error-tracking upload "$(dirname "$SOURCEMAP_FILE")" --kind hermes)
  # hog prints JSON when its output is not a terminal, so the build log asks for text.
  CLI_OUTPUT_ARGS=(-o text)
else
  CLI_CLONE_COMMAND=(hermes clone --minified-map-path "$SOURCEMAP_PACKAGER_FILE" --composed-map-path "$SOURCEMAP_FILE")
  CLI_UPLOAD_COMMAND=(hermes upload --directory "$(dirname "$SOURCEMAP_FILE")")
  CLI_OUTPUT_ARGS=()
fi

# Execute the CLI clone
set +x +e
CLI_CLONE_OUTPUT=$("$PH_CLI_PATH" "${CLI_CLONE_COMMAND[@]}" "${CLI_RELEASE_ARGS[@]}" "${POSTHOG_RELEASE_MODE_ARGS[@]}" "${CLI_OUTPUT_ARGS[@]}" 2>&1)
CLONE_EXIT_CODE=$?
if [ $CLONE_EXIT_CODE -eq 0 ]; then
  echo "$CLI_CLONE_OUTPUT" | awk -v prefix="output: $POSTHOG_CLI_KIND - " '{print prefix $0}'
else
  print_command_error "$POSTHOG_CLI_KIND ${CLI_CLONE_COMMAND[*]:0:2}" "$CLONE_EXIT_CODE" "$CLI_CLONE_OUTPUT"
  exit $CLONE_EXIT_CODE
fi
set -x -e

# Execute the CLI upload
set +x +e
CLI_UPLOAD_OUTPUT=$("$PH_CLI_PATH" "${CLI_UPLOAD_COMMAND[@]}" "${CLI_RELEASE_ARGS[@]}" "${POSTHOG_UPLOAD_ARGS[@]}" "${POSTHOG_RELEASE_MODE_ARGS[@]}" "${CLI_OUTPUT_ARGS[@]}" 2>&1)
UPLOAD_EXIT_CODE=$?
if [ $UPLOAD_EXIT_CODE -eq 0 ]; then
  echo "$CLI_UPLOAD_OUTPUT" | awk -v prefix="output: $POSTHOG_CLI_KIND - " '{print prefix $0}'
else
  print_command_error "$POSTHOG_CLI_KIND ${CLI_UPLOAD_COMMAND[*]:0:2}" "$UPLOAD_EXIT_CODE" "$CLI_UPLOAD_OUTPUT"
  exit $UPLOAD_EXIT_CODE
fi
set -x -e


exit 0
