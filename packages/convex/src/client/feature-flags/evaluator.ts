import { getFeatureFlagHash, getFeatureFlagVariant, resolveFeatureFlagPayload } from '@posthog/core'
import type {
  FeatureFlagCondition,
  FeatureFlagEvaluationContext,
  FeatureFlagValue,
  FlagDefinitions,
  FlagPropertyValue,
  JsonType,
  PostHogFeatureFlag,
} from './types.js'
import { InconclusiveMatchError, RequiresServerEvaluation, matchCohort, matchProperty } from './match-property.js'

export type EvaluationResult = {
  value: FeatureFlagValue
  payload: JsonType | null
}

export class LocalFeatureFlagEvaluator {
  readonly flags: PostHogFeatureFlag[]
  readonly flagsByKey: Record<string, PostHogFeatureFlag>
  readonly groupTypeMapping: Record<string, string>
  readonly cohorts: FlagDefinitions['cohorts']
  readonly propertyMatchingVersion?: number
  debugMode: boolean = false

  constructor(definitions: FlagDefinitions) {
    this.flags = definitions.flags ?? []
    this.flagsByKey = this.flags.reduce<Record<string, PostHogFeatureFlag>>((acc, flag) => {
      acc[flag.key] = flag
      return acc
    }, {})
    this.groupTypeMapping = definitions.groupTypeMapping ?? {}
    this.cohorts = definitions.cohorts ?? {}
    this.propertyMatchingVersion = definitions.propertyMatchingVersion
  }

  debug(enabled: boolean = true): void {
    this.debugMode = enabled
  }

  private logMsgIfDebug(fn: () => void): void {
    if (this.debugMode) fn()
  }

  private createEvaluationContext(
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {}
  ): FeatureFlagEvaluationContext {
    // As in posthog-node, only a non-empty string or a finite number is a group key. Any other value
    // counts as no group. Every group with a key has at least $group_key in its properties, so a
    // condition on a property the caller left out is inconclusive instead of reading from undefined.
    const usableGroups: Record<string, string> = {}
    const allGroupProperties = { ...groupProperties }
    for (const [groupType, groupKey] of Object.entries(groups)) {
      if ((typeof groupKey === 'string' && groupKey !== '') || Number.isFinite(groupKey)) {
        usableGroups[groupType] = String(groupKey)
        allGroupProperties[groupType] = { $group_key: groupKey, ...groupProperties[groupType] }
      }
    }
    return {
      distinctId,
      groups: usableGroups,
      personProperties,
      groupProperties: allGroupProperties,
      evaluationCache: {},
    }
  }

  /**
   * Evaluate a single flag locally. Returns the value or `undefined` if eval was inconclusive.
   * `undefined` means the caller has no way to determine the flag value locally — typically
   * because the flag uses experience continuity, a static cohort, or properties that weren't
   * provided.
   */
  async getFeatureFlag(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {}
  ): Promise<FeatureFlagValue | undefined> {
    const flag = this.flagsByKey[key]
    if (flag === undefined) return undefined

    const ctx = this.createEvaluationContext(distinctId, groups, personProperties, groupProperties)
    try {
      const { value } = await this.computeFlagAndPayloadLocally(flag, ctx)
      return value
    } catch (e) {
      if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
        this.logMsgIfDebug(() =>
          console.debug(
            `[FEATURE FLAGS] ${(e as Error).name} when computing flag locally: ${key}: ${(e as Error).message}`
          )
        )
        return undefined
      }
      throw e
    }
  }

  async getFeatureFlagResult(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {}
  ): Promise<EvaluationResult | undefined> {
    const flag = this.flagsByKey[key]
    if (flag === undefined) return undefined

    const ctx = this.createEvaluationContext(distinctId, groups, personProperties, groupProperties)
    try {
      return await this.computeFlagAndPayloadLocally(flag, ctx)
    } catch (e) {
      if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
        this.logMsgIfDebug(() =>
          console.debug(
            `[FEATURE FLAGS] ${(e as Error).name} when computing flag locally: ${key}: ${(e as Error).message}`
          )
        )
        return undefined
      }
      throw e
    }
  }

  /**
   * Returns the payload for a flag value, or `null` when the flag is unknown / evaluated to a
   * non-matching value / has no payload configured. Returns `undefined` when the flag couldn't
   * be evaluated locally — mirroring `getFeatureFlag` so callers can tell apart "no payload"
   * from "eval unavailable".
   */
  async getFeatureFlagPayload(
    key: string,
    distinctId: string,
    matchValue: FeatureFlagValue | undefined,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {}
  ): Promise<JsonType | null | undefined> {
    const flag = this.flagsByKey[key]
    if (flag === undefined) return null

    if (matchValue !== undefined) {
      return this.getPayloadForValue(key, matchValue)
    }

    const result = await this.getFeatureFlagResult(key, distinctId, groups, personProperties, groupProperties)
    if (result === undefined) return undefined
    return result.payload
  }

  async getAllFlagsAndPayloads(
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {},
    flagKeys?: string[]
  ): Promise<{ featureFlags: Record<string, FeatureFlagValue>; featureFlagPayloads: Record<string, JsonType> }> {
    const featureFlags: Record<string, FeatureFlagValue> = {}
    const featureFlagPayloads: Record<string, JsonType> = {}

    const flagsToEvaluate = flagKeys ? flagKeys.map((k) => this.flagsByKey[k]).filter(Boolean) : this.flags

    const sharedContext = this.createEvaluationContext(distinctId, groups, personProperties, groupProperties)

    await Promise.all(
      flagsToEvaluate.map(async (flag) => {
        try {
          const { value, payload } = await this.computeFlagAndPayloadLocally(flag, sharedContext)
          featureFlags[flag.key] = value
          if (payload != null) featureFlagPayloads[flag.key] = payload
        } catch (e) {
          if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
            this.logMsgIfDebug(() =>
              console.debug(
                `[FEATURE FLAGS] ${(e as Error).name} when computing flag locally: ${flag.key}: ${(e as Error).message}`
              )
            )
            return
          }
          throw e
        }
      })
    )

    return { featureFlags, featureFlagPayloads }
  }

  async computeFlagAndPayloadLocally(
    flag: PostHogFeatureFlag,
    ctx: FeatureFlagEvaluationContext,
    options: { matchValue?: FeatureFlagValue } = {}
  ): Promise<EvaluationResult> {
    const flagValue =
      options.matchValue !== undefined ? options.matchValue : await this.computeFlagValueLocally(flag, ctx)
    return { value: flagValue, payload: this.getPayloadForValue(flag.key, flagValue) }
  }

  private async computeFlagValueLocally(
    flag: PostHogFeatureFlag,
    ctx: FeatureFlagEvaluationContext
  ): Promise<FeatureFlagValue> {
    const { distinctId, groups, personProperties, groupProperties } = ctx

    // Order matters: an inactive flag is always false regardless of continuity. Checking
    // `ensure_experience_continuity` first would cause a disabled-but-continuity flag to come
    // back as undefined instead of the correct `false`.
    if (!flag.active) return false
    if (flag.ensure_experience_continuity) {
      throw new InconclusiveMatchError('Flag has experience continuity enabled')
    }

    const flagFilters = flag.filters || {}
    const aggregation_group_type_index = flagFilters.aggregation_group_type_index

    if (aggregation_group_type_index != undefined) {
      const groupName = this.groupTypeMapping[String(aggregation_group_type_index)]
      if (!groupName) {
        this.logMsgIfDebug(() =>
          console.warn(
            `[FEATURE FLAGS] Unknown group type index ${aggregation_group_type_index} for feature flag ${flag.key}`
          )
        )
        throw new InconclusiveMatchError('Flag has unknown group type index')
      }

      if (!(groupName in groups)) {
        this.logMsgIfDebug(() =>
          console.warn(`[FEATURE FLAGS] Can't compute group feature flag: ${flag.key} without group names passed in`)
        )
        return false
      }

      const focusedGroupProperties = groupProperties[groupName]
      return await this.matchFeatureFlagProperties(flag, groups[groupName], focusedGroupProperties, ctx)
    }

    const bucketingValue = this.getBucketingValueForFlag(flag, distinctId, personProperties)
    if (bucketingValue === undefined) {
      this.logMsgIfDebug(() =>
        console.warn(
          `[FEATURE FLAGS] Can't compute feature flag: ${flag.key} without $device_id, falling back to server evaluation`
        )
      )
      throw new InconclusiveMatchError(`Can't compute feature flag: ${flag.key} without $device_id`)
    }
    return await this.matchFeatureFlagProperties(flag, bucketingValue, personProperties, ctx)
  }

  private getBucketingValueForFlag(
    flag: PostHogFeatureFlag,
    distinctId: string,
    properties: Record<string, any>
  ): string | undefined {
    if (flag.filters?.aggregation_group_type_index != undefined) return distinctId
    if (flag.bucketing_identifier === 'device_id') {
      const deviceId = properties?.$device_id
      if (deviceId === undefined || deviceId === null || deviceId === '') return undefined
      return deviceId
    }
    return distinctId
  }

  private getPayloadForValue(key: string, flagValue: FeatureFlagValue): JsonType | null {
    return resolveFeatureFlagPayload(this.flagsByKey[key]?.filters?.payloads, flagValue)
  }

  private async evaluateFlagDependency(
    property: { key: string; value: FlagPropertyValue; dependency_chain?: string[] },
    ctx: FeatureFlagEvaluationContext
  ): Promise<boolean> {
    const { evaluationCache } = ctx
    const targetFlagKey = property.key

    if (!('dependency_chain' in property)) {
      throw new InconclusiveMatchError(
        `Flag dependency property for '${targetFlagKey}' is missing required 'dependency_chain' field`
      )
    }
    const dependencyChain = property.dependency_chain
    if (!Array.isArray(dependencyChain)) {
      throw new InconclusiveMatchError(
        `Flag dependency property for '${targetFlagKey}' has an invalid 'dependency_chain'`
      )
    }
    if (dependencyChain.length === 0) {
      throw new InconclusiveMatchError(`Circular dependency detected for flag '${targetFlagKey}'`)
    }

    for (const depFlagKey of dependencyChain) {
      if (!(depFlagKey in evaluationCache)) {
        const depFlag = this.flagsByKey[depFlagKey]
        if (!depFlag) {
          throw new InconclusiveMatchError(`Missing flag dependency '${depFlagKey}' for flag '${targetFlagKey}'`)
        }
        if (!depFlag.active) {
          evaluationCache[depFlagKey] = false
        } else {
          try {
            evaluationCache[depFlagKey] = await this.computeFlagValueLocally(depFlag, ctx)
          } catch (error) {
            if (
              error instanceof InconclusiveMatchError &&
              Symbol.for('posthog.requiresServerRegexEvaluation') in error
            ) {
              throw error
            }
            throw new InconclusiveMatchError(
              `Error evaluating flag dependency '${depFlagKey}' for flag '${targetFlagKey}': ${error}`
            )
          }
        }
      }
      const cached = evaluationCache[depFlagKey]
      if (cached === null || cached === undefined) {
        throw new InconclusiveMatchError(`Dependency '${depFlagKey}' could not be evaluated`)
      }
    }

    return flagEvaluatesToExpectedValue(property.value, evaluationCache[targetFlagKey])
  }

  private async matchFeatureFlagProperties(
    flag: PostHogFeatureFlag,
    bucketingValue: string,
    properties: Record<string, any>,
    ctx: FeatureFlagEvaluationContext
  ): Promise<FeatureFlagValue> {
    const flagFilters = flag.filters || {}
    const flagConditions = flagFilters.groups || []
    const flagAggregation = flagFilters.aggregation_group_type_index
    const { groups, groupProperties } = ctx
    let isInconclusive = false
    let regexError: InconclusiveMatchError | undefined
    const deferredRegexValues = new Set<FeatureFlagValue>()
    let result: FeatureFlagValue | undefined = undefined

    for (const condition of flagConditions) {
      let effectiveBucketingValue = bucketingValue
      try {
        const conditionAggregation =
          condition.aggregation_group_type_index !== undefined
            ? condition.aggregation_group_type_index
            : flagAggregation

        let effectiveProperties = properties

        if (conditionAggregation !== flagAggregation) {
          if (conditionAggregation !== null && conditionAggregation !== undefined) {
            const groupName = this.groupTypeMapping[String(conditionAggregation)]
            if (!groupName || !(groupName in groups)) {
              this.logMsgIfDebug(() =>
                console.debug(
                  `[FEATURE FLAGS] Skipping group condition for flag '${flag.key}': group type index ${conditionAggregation} not available`
                )
              )
              continue
            }
            if (!(groupName in groupProperties)) {
              isInconclusive = true
              continue
            }
            effectiveProperties = groupProperties[groupName]
            effectiveBucketingValue = groups[groupName]
          }
        }

        if (await this.isConditionMatch(flag, effectiveBucketingValue, condition, effectiveProperties, ctx)) {
          const variantOverride = condition.variant
          const flagVariants = flagFilters.multivariate?.variants || []
          if (variantOverride && flagVariants.some((variant) => variant.key === variantOverride)) {
            result = variantOverride
          } else {
            result = (await this.getMatchingVariant(flag, effectiveBucketingValue)) || true
          }
          break
        }
      } catch (e) {
        if (e instanceof RequiresServerEvaluation) throw e
        if (e instanceof InconclusiveMatchError) {
          isInconclusive = true
          if (Symbol.for('posthog.requiresServerRegexEvaluation') in e) {
            regexError = e
            const variants = flagFilters.multivariate?.variants || []
            const override = condition.variant
            deferredRegexValues.add(
              override && variants.some((variant) => variant.key === override)
                ? override
                : (await this.getMatchingVariant(flag, effectiveBucketingValue)) || true
            )
          }
        } else {
          throw e
        }
      }
    }

    if (result !== undefined) {
      // A later match cannot choose a different value while an earlier regex rule is unresolved.
      if (regexError && [...deferredRegexValues].some((value) => value !== result)) throw regexError
      return result
    }
    if (isInconclusive) {
      if (regexError) throw regexError
      throw new InconclusiveMatchError("Can't determine if feature flag is enabled or not with given properties")
    }
    return false
  }

  private async isConditionMatch(
    flag: PostHogFeatureFlag,
    bucketingValue: string,
    condition: FeatureFlagCondition,
    properties: Record<string, any>,
    ctx: FeatureFlagEvaluationContext
  ): Promise<boolean> {
    const rolloutPercentage = condition.rollout_percentage
    const warn = (msg: string): void => this.logMsgIfDebug(() => console.warn(msg))

    if ((condition.properties || []).length > 0) {
      for (const prop of condition.properties) {
        let matches: boolean
        if (prop.type === 'cohort') {
          matches = matchCohort(prop, properties, this.cohorts, this.debugMode, this.propertyMatchingVersion)
        } else if (prop.type === 'flag') {
          matches = await this.evaluateFlagDependency(prop, ctx)
        } else {
          matches = matchProperty(prop, properties, warn, this.propertyMatchingVersion)
        }
        // `matchPropertyGroup` (cohort path) inverts on `negation`; the top-level flag condition
        // path needs to do the same or any negated property on a flag-level filter quietly passes.
        // Cohort conditions are the exception: here `/flags` reads their operator and ignores `negation`.
        if (prop.negation && prop.type !== 'cohort') matches = !matches
        if (!matches) return false
      }
      if (rolloutPercentage == undefined) return true
    }

    if (
      rolloutPercentage != undefined &&
      (await getFeatureFlagHash(flag.key, bucketingValue)) > rolloutPercentage / 100.0
    ) {
      return false
    }
    return true
  }

  private async getMatchingVariant(flag: PostHogFeatureFlag, bucketingValue: string): Promise<string | undefined> {
    return getFeatureFlagVariant(flag.key, bucketingValue, flag.filters?.multivariate?.variants || [])
  }
}

function flagEvaluatesToExpectedValue(expectedValue: FlagPropertyValue, flagValue: FeatureFlagValue): boolean {
  if (typeof expectedValue === 'boolean') {
    return expectedValue === flagValue || (typeof flagValue === 'string' && flagValue !== '' && expectedValue === true)
  }
  if (typeof expectedValue === 'string') return flagValue === expectedValue
  return false
}
