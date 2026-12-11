import { hasOwnProperty, isArray, isBoolean, isNull, isNumber, isObject, isUndefined, isUrl } from '@posthog/core'

type JsonLdScalar = string | number | boolean | null
type JsonLdPropertyRule = true | 0 | 1 | 2 | readonly string[] | readonly [readonly string[]]
type JsonLdEntityRules = Record<string, JsonLdPropertyRule>
type JsonLdRuleGroup = readonly [readonly string[], JsonLdEntityRules]
type IsCapturedDomId = (id: string) => boolean
type MaskJsonLdUrl = (url: string) => string | undefined

const MAX_JSON_LD_LENGTH = 100_000
const MAX_JSON_LD_OUTPUT_LENGTH = 20_000
const MAX_JSON_LD_TYPE_LENGTH = 100
const SCHEMA_TERM_PATTERN = /^[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*$/
const KNOWN_SCHEMA_ENUMS = new Set(
    'ActiveActionStatus CompletedActionStatus FailedActionStatus PotentialActionStatus BackOrder Discontinued InStock InStoreOnly LimitedAvailability MadeToOrder OnlineOnly OutOfStock PreOrder PreSale Reserved SoldOut MixedEventAttendanceMode OfflineEventAttendanceMode OnlineEventAttendanceMode EventCancelled EventMovedOnline EventPostponed EventRescheduled EventScheduled DamagedCondition NewCondition RefurbishedCondition UsedCondition ItemListOrderAscending ItemListOrderDescending ItemListUnordered Monday Tuesday Wednesday Thursday Friday Saturday Sunday PublicHolidays UKTrust UnincorporatedAssociation LimitedByGuaranteeCharity CharitableIncorporatedOrganization'.split(
        ' '
    )
)
const NONPROFIT_ENUM_PATTERN = /^Nonprofit(?:501(?:[adefknq]|c(?:[1-9]|1\d|2[0-8]))|527|ANBI|SBBI)$/
const MAX_JSON_LD_TYPES = 20
const MAX_JSON_LD_NODES = 2_048
const SCHEMA_CONTEXT = 'https://schema.org'
const ENUM_RULE = 0
const FREE_TEXT_RULE = 1
const SCALAR_OR_FREE_TEXT_RULE = 2
const ANY_ENTITY_TYPES: readonly string[] = []
const AGGREGATE_RATING_TYPES = ['AggregateRating']
const OFFER_TYPES = ['AggregateOffer', 'Offer']
const QUANTITATIVE_VALUE_TYPES = ['QuantitativeValue']
const FREE_TEXT_QUESTION_TYPES: readonly [readonly string[]] = [['Question']]
const FREE_TEXT_ANSWER_TYPES: readonly [readonly string[]] = [['Answer']]
const NO_CAPTURED_DOM_IDS: IsCapturedDomId = () => false
const UNIVERSAL_ENUM_PROPERTIES =
    'actionStatus availability eventAttendanceMode eventStatus itemCondition itemListOrder nonprofitStatus'.split(' ')
const UNIVERSAL_SCALAR_PROPERTIES =
    'bestRating contentRating encodingFormat highPrice inLanguage isAccessibleForFree isFamilyFriendly lowPrice maximumAttendeeCapacity numberOfItems offerCount position price priceCurrency priceValidUntil publicAccess ratingCount ratingValue reviewCount smokingAllowed worstRating'.split(
        ' '
    )
const ACTION_TYPES = 'Action BorrowAction ReadAction SearchAction SeekToAction SolveMathAction WatchAction'.split(' ')
const FOOD_ESTABLISHMENT_TYPES = 'Bakery BarOrPub CafeOrCoffeeShop FoodEstablishment Restaurant'.split(' ')
const LOCAL_BUSINESS_TYPES = [
    ...FOOD_ESTABLISHMENT_TYPES,
    ...'AutoDealer DaySpa Dentist Electrician HealthClub Hotel LegalService Library LocalBusiness Locksmith LodgingBusiness MedicalBusiness OnlineStore Pharmacy Physician Plumber RealEstateAgent Store'.split(
        ' '
    ),
]
const ORGANIZATION_TYPES = [
    ...LOCAL_BUSINESS_TYPES,
    ...'CollegeOrUniversity Corporation EducationalOrganization GovernmentOrganization LibrarySystem NGO Organization PerformingGroup School SportsOrganization'.split(
        ' '
    ),
]
const PLACE_TYPES = 'Accommodation AdministrativeArea Country Place State'.split(' ')
const SOFTWARE_APPLICATION_TYPES = 'MobileApplication SoftwareApplication VideoGame WebApplication'.split(' ')
const SCOPED_FAQ_ENTITY_TYPES = ['Question', 'Answer']

const ENTITY_RULES: Record<string, JsonLdEntityRules> = {
    AggregateOffer: {
        offers: ['Offer'],
    },
    Answer: {
        text: FREE_TEXT_RULE,
    },
    Brand: {
        name: true,
    },
    BreadcrumbList: {
        itemListElement: ['ListItem'],
    },
    CreativeWork: {
        genre: true,
        dateCreated: true,
        dateModified: true,
        datePublished: true,
        expires: true,
        learningResourceType: true,
        educationalLevel: true,
        educationalUse: true,
        interactivityType: true,
        aggregateRating: AGGREGATE_RATING_TYPES,
        potentialAction: ACTION_TYPES,
        publisher: ORGANIZATION_TYPES,
    },
    Event: {
        name: FREE_TEXT_RULE,
        startDate: true,
        endDate: true,
        previousStartDate: true,
        location: [...PLACE_TYPES, 'VirtualLocation'],
        aggregateRating: AGGREGATE_RATING_TYPES,
        offers: OFFER_TYPES,
    },
    FAQPage: {
        mainEntity: FREE_TEXT_QUESTION_TYPES,
    },
    FoodEstablishment: {
        servesCuisine: true,
    },
    ItemList: {
        itemListElement: ['ListItem'],
    },
    JobPosting: {
        title: FREE_TEXT_RULE,
        employmentType: true,
        datePosted: true,
        validThrough: true,
        jobLocationType: true,
        occupationalCategory: true,
        industry: true,
        hiringOrganization: ORGANIZATION_TYPES,
        jobLocation: PLACE_TYPES,
        baseSalary: ['MonetaryAmount', 'PriceSpecification'],
    },
    ListItem: {
        name: FREE_TEXT_RULE,
        item: ANY_ENTITY_TYPES,
    },
    LocalBusiness: {
        priceRange: true,
        openingHours: FREE_TEXT_RULE,
        openingHoursSpecification: ['OpeningHoursSpecification'],
    },
    MonetaryAmount: {
        currency: true,
        minValue: SCALAR_OR_FREE_TEXT_RULE,
        maxValue: SCALAR_OR_FREE_TEXT_RULE,
        value: QUANTITATIVE_VALUE_TYPES,
    },
    Offer: {
        seller: ORGANIZATION_TYPES,
    },
    OpeningHoursSpecification: {
        dayOfWeek: ENUM_RULE,
        opens: true,
        closes: true,
        validFrom: true,
        validThrough: true,
    },
    Organization: {
        name: true,
        legalName: true,
        foundingDate: true,
        dissolutionDate: true,
        aggregateRating: AGGREGATE_RATING_TYPES,
        brand: ['Brand'],
    },
    Place: {
        name: FREE_TEXT_RULE,
        aggregateRating: AGGREGATE_RATING_TYPES,
    },
    PriceSpecification: {
        minPrice: true,
        maxPrice: true,
        validFrom: true,
        validThrough: true,
    },
    Product: {
        name: true,
        sku: true,
        mpn: true,
        gtin: true,
        gtin8: true,
        gtin12: true,
        gtin13: true,
        gtin14: true,
        productID: true,
        productGroupID: true,
        asin: true,
        model: true,
        category: true,
        color: true,
        material: true,
        pattern: true,
        size: true,
        productionDate: true,
        releaseDate: true,
        brand: ['Brand', 'Organization'],
        manufacturer: ORGANIZATION_TYPES,
        offers: OFFER_TYPES,
        aggregateRating: AGGREGATE_RATING_TYPES,
    },
    QuantitativeValue: {
        value: SCALAR_OR_FREE_TEXT_RULE,
        minValue: SCALAR_OR_FREE_TEXT_RULE,
        maxValue: SCALAR_OR_FREE_TEXT_RULE,
        unitText: FREE_TEXT_RULE,
    },
    Question: {
        name: FREE_TEXT_RULE,
        text: FREE_TEXT_RULE,
        acceptedAnswer: FREE_TEXT_ANSWER_TYPES,
        suggestedAnswer: FREE_TEXT_ANSWER_TYPES,
    },
    Service: {
        name: true,
        serviceType: true,
        category: true,
        provider: ORGANIZATION_TYPES,
        areaServed: PLACE_TYPES,
        offers: OFFER_TYPES,
        aggregateRating: AGGREGATE_RATING_TYPES,
    },
    SoftwareApplication: {
        applicationCategory: true,
        applicationSubCategory: true,
        operatingSystem: true,
        softwareVersion: true,
        offers: OFFER_TYPES,
    },
    OfferCatalog: {
        name: true,
        itemListElement: ANY_ENTITY_TYPES,
    },
}

const PUBLIC_CREATIVE_WORK_TYPES = [
    ...SOFTWARE_APPLICATION_TYPES,
    ...'3DModel AboutPage Article AudioObject Blog BlogPosting Book Clip CollectionPage ContactPage Course CreativeWorkSeason CreativeWorkSeries DataCatalog DataDownload DataFeed Dataset Episode FAQPage Game HowTo HowToDirection HowToSection HowToStep HowToTip ImageObject LearningResource MediaObject Movie MusicPlaylist MusicRecording NewsArticle Photograph PodcastEpisode PodcastSeries Quiz Recipe ScholarlyArticle SearchResultsPage SiteNavigationElement TVEpisode TVSeries TechArticle VacationRental VideoObject WebPage WebPageElement WebSite'.split(
        ' '
    ),
]
const USER_CONTENT_CREATIVE_WORK_TYPES =
    'Comment DiscussionForumPosting Message ProfilePage QAPage Review SocialMediaPosting'.split(' ')
const CREATIVE_WORK_FREE_TEXT_RULES: JsonLdEntityRules = {
    name: FREE_TEXT_RULE,
    headline: FREE_TEXT_RULE,
}

const INHERITED_RULE_GROUPS: readonly JsonLdRuleGroup[] = [
    [
        [...PUBLIC_CREATIVE_WORK_TYPES, ...USER_CONTENT_CREATIVE_WORK_TYPES, ...SCOPED_FAQ_ENTITY_TYPES],
        ENTITY_RULES.CreativeWork,
    ],
    [['CreativeWork', ...PUBLIC_CREATIVE_WORK_TYPES], CREATIVE_WORK_FREE_TEXT_RULES],
    [SOFTWARE_APPLICATION_TYPES, ENTITY_RULES.SoftwareApplication],
    [
        'BroadcastEvent BusinessEvent EducationEvent Festival MusicEvent SportsEvent TheaterEvent'.split(' '),
        ENTITY_RULES.Event,
    ],
    [ORGANIZATION_TYPES, ENTITY_RULES.Organization],
    [LOCAL_BUSINESS_TYPES, ENTITY_RULES.LocalBusiness],
    [FOOD_ESTABLISHMENT_TYPES, ENTITY_RULES.FoodEstablishment],
    [PLACE_TYPES, ENTITY_RULES.Place],
    ['Car IndividualProduct ProductGroup ProductModel'.split(' '), ENTITY_RULES.Product],
]

export const JSON_LD_EVENT_TAG = '$json_ld'

function getOwnProperty(value: Record<string, unknown>, property: string): unknown {
    return hasOwnProperty.call(value, property) ? value[property] : undefined
}

function isScalar(value: unknown): value is JsonLdScalar {
    const type = typeof value
    return isNull(value) || type === 'string' || type === 'number' || type === 'boolean'
}

function maskScalarUrl(value: JsonLdScalar, maskUrl?: MaskJsonLdUrl): JsonLdScalar | undefined {
    return maskUrl && isUrl(value) ? maskUrl(value.trim()) || undefined : value
}

function sanitizeScalarOrFreeText(
    value: unknown,
    context: SanitizationContext,
    allowFreeText: boolean
): JsonLdScalar | JsonLdScalar[] | undefined {
    if (isNumber(value) || isBoolean(value) || isNull(value)) {
        return sanitizeScalar(value, context.maskUrl)
    }
    if (!allowFreeText) {
        return undefined
    }
    const sanitized = sanitizeScalar(value, context.maskUrl)
    if (!isUndefined(sanitized)) {
        context.usedFreeText = true
    }
    return sanitized
}

function sanitizeScalar(value: unknown, maskUrl?: MaskJsonLdUrl): JsonLdScalar | JsonLdScalar[] | undefined {
    if (isArray(value) && value.every(isScalar)) {
        return value.map((item) => maskScalarUrl(item, maskUrl)).filter((item) => !isUndefined(item))
    }
    return isScalar(value) ? maskScalarUrl(value, maskUrl) : undefined
}

function normalizeSchemaTerm(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const term = value.replace(/^https?:\/\/schema\.org\//, '')
    return term.length <= MAX_JSON_LD_TYPE_LENGTH && SCHEMA_TERM_PATTERN.test(term) ? term : undefined
}

function normalizeSchemaEnum(value: unknown): string | undefined {
    const term = normalizeSchemaTerm(value)
    return term && (KNOWN_SCHEMA_ENUMS.has(term) || NONPROFIT_ENUM_PATTERN.test(term)) ? term : undefined
}

function sanitizeEnum(value: unknown): string | string[] | undefined {
    if (isArray(value)) {
        const items = value.map(normalizeSchemaEnum).filter((item): item is string => !isUndefined(item))
        return items.length ? items : undefined
    }
    return normalizeSchemaEnum(value)
}

function sanitizeId(value: unknown, isCapturedDomId: IsCapturedDomId): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const id = value.trim()
    const hashIndex = id.indexOf('#')
    const fragment = hashIndex >= 0 ? id.slice(hashIndex + 1) : id
    if (!fragment || (hashIndex < 0 && (/^[a-z][a-z\d+.-]*:/i.test(id) || id.includes('/') || id.includes('?')))) {
        return undefined
    }

    try {
        return isCapturedDomId(fragment) ? fragment : undefined
    } catch {
        return undefined
    }
}

function getEntityRules(type: string, allowedTypes?: readonly string[]): JsonLdEntityRules[] {
    const rules: JsonLdEntityRules[] = []
    for (const [types, groupRules] of INHERITED_RULE_GROUPS) {
        if (types.includes(type)) {
            rules.push(groupRules)
        }
    }
    if (
        hasOwnProperty.call(ENTITY_RULES, type) &&
        !rules.includes(ENTITY_RULES[type]) &&
        (!SCOPED_FAQ_ENTITY_TYPES.includes(type) || !!allowedTypes?.includes(type))
    ) {
        rules.push(ENTITY_RULES[type])
    }
    return rules
}

function getEntityTypes(value: unknown): string[] {
    const seen = new Set<string>()
    const values = typeof value === 'string' ? [value] : isArray(value) ? value : []
    const types: string[] = []
    for (const item of values) {
        const type = normalizeSchemaTerm(item)
        if (!type || seen.has(type)) {
            continue
        }
        seen.add(type)
        types.push(type)
        if (types.length === MAX_JSON_LD_TYPES) {
            break
        }
    }
    return types
}

type SanitizationContext = {
    maskUrl?: MaskJsonLdUrl
    allowFreeText: boolean
    usedFreeText: boolean
    remainingNodes: number
    exceeded: boolean
}

function takeNode(context: SanitizationContext): boolean {
    if (!context.remainingNodes) {
        context.exceeded = true
        return false
    }
    context.remainingNodes--
    return true
}

function setOwnProperty(result: Record<string, unknown>, property: string, value: unknown): void {
    Object.defineProperty(result, property, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
    })
}

function sanitizeEntityValue(
    value: unknown,
    isCapturedDomId: IsCapturedDomId,
    context: SanitizationContext,
    allowedTypes?: readonly string[]
): unknown | undefined {
    if (isArray(value)) {
        const items = value
            .map((item) => sanitizeEntityValue(item, isCapturedDomId, context, allowedTypes))
            .filter((item) => !isUndefined(item))
        return items.length ? items : undefined
    }

    return sanitizeEntity(value, isCapturedDomId, context, allowedTypes) || undefined
}

function sanitizeEntity(
    value: unknown,
    isCapturedDomId: IsCapturedDomId,
    context: SanitizationContext,
    allowedTypes?: readonly string[]
): Record<string, unknown> | null {
    if (!isObject(value) || !takeNode(context)) {
        return null
    }
    const typeValue = getOwnProperty(value, '@type')
    const types = getEntityTypes(typeValue)
    const allowEntityFreeText =
        context.allowFreeText &&
        !types.some(
            (type) =>
                USER_CONTENT_CREATIVE_WORK_TYPES.includes(type) ||
                (SCOPED_FAQ_ENTITY_TYPES.includes(type) && !allowedTypes?.includes(type))
        )
    const typesWithAllowedFields = types.filter(
        (type) =>
            getEntityRules(type, allowedTypes).length > 0 &&
            (!allowedTypes || !allowedTypes.length || allowedTypes.includes(type))
    )
    const result: Record<string, unknown> = {}

    if (types.length) {
        setOwnProperty(result, '@type', typeof typeValue === 'string' ? types[0] : types)
    }
    const id = sanitizeId(getOwnProperty(value, '@id'), isCapturedDomId)
    if (!isUndefined(id)) {
        setOwnProperty(result, '@id', id)
    }
    for (const property of UNIVERSAL_ENUM_PROPERTIES) {
        const enumValue = sanitizeEnum(getOwnProperty(value, property))
        if (!isUndefined(enumValue)) {
            setOwnProperty(result, property, enumValue)
        }
    }
    for (const property of UNIVERSAL_SCALAR_PROPERTIES) {
        const scalar = sanitizeScalar(getOwnProperty(value, property), context.maskUrl)
        if (!isUndefined(scalar)) {
            setOwnProperty(result, property, scalar)
        }
    }

    for (const type of typesWithAllowedFields) {
        for (const rules of getEntityRules(type, allowedTypes)) {
            for (const property of Object.keys(rules)) {
                const propertyValue = getOwnProperty(value, property)
                const rule = rules[property]
                let sanitizedValue: unknown
                if (rule === true) {
                    sanitizedValue = sanitizeScalar(propertyValue, context.maskUrl)
                } else if (rule === ENUM_RULE) {
                    sanitizedValue = sanitizeEnum(propertyValue)
                } else if (rule === FREE_TEXT_RULE) {
                    sanitizedValue = allowEntityFreeText ? sanitizeScalar(propertyValue, context.maskUrl) : undefined
                    if (!isUndefined(sanitizedValue)) {
                        context.usedFreeText = true
                    }
                } else if (rule === SCALAR_OR_FREE_TEXT_RULE) {
                    sanitizedValue = sanitizeScalarOrFreeText(propertyValue, context, allowEntityFreeText)
                } else if (isArray(rule[0])) {
                    sanitizedValue = allowEntityFreeText
                        ? sanitizeEntityValue(propertyValue, isCapturedDomId, context, rule[0])
                        : undefined
                    if (!isUndefined(sanitizedValue)) {
                        context.usedFreeText = true
                    }
                } else {
                    const allowed = rule as readonly string[]
                    sanitizedValue =
                        allowed === QUANTITATIVE_VALUE_TYPES && isScalar(propertyValue)
                            ? sanitizeScalarOrFreeText(propertyValue, context, allowEntityFreeText)
                            : sanitizeEntityValue(propertyValue, isCapturedDomId, context, allowed)
                }
                if (!isUndefined(sanitizedValue)) {
                    setOwnProperty(result, property, sanitizedValue)
                }
            }
        }
    }

    const graph = sanitizeEntityValue(getOwnProperty(value, '@graph'), isCapturedDomId, context)
    if (!isUndefined(graph)) {
        setOwnProperty(result, '@graph', graph)
    }

    return Object.keys(result).length ? result : null
}

function sanitizeRoot(
    value: unknown,
    isCapturedDomId: IsCapturedDomId,
    context: SanitizationContext
): Record<string, unknown> | null {
    if (!isObject(value)) {
        return null
    }
    const schemaContext = getOwnProperty(value, '@context')
    if (typeof schemaContext !== 'string' || !/^https?:\/\/schema\.org\/?$/.test(schemaContext)) {
        return null
    }

    const entity = sanitizeEntity(value, isCapturedDomId, context)
    return entity ? { '@context': SCHEMA_CONTEXT, ...entity } : null
}

function sanitizeParsedJsonLd(
    value: unknown,
    isCapturedDomId: IsCapturedDomId,
    maskUrl: MaskJsonLdUrl | undefined,
    allowFreeText: boolean
): [unknown, string, boolean] | null {
    const context: SanitizationContext = {
        maskUrl,
        allowFreeText,
        usedFreeText: false,
        remainingNodes: MAX_JSON_LD_NODES,
        exceeded: false,
    }
    const sanitized = isArray(value)
        ? value.map((root) => sanitizeRoot(root, isCapturedDomId, context))
        : sanitizeRoot(value, isCapturedDomId, context)
    if (
        context.exceeded ||
        isNull(sanitized) ||
        (isArray(sanitized) && (!sanitized.length || sanitized.some(isNull)))
    ) {
        return null
    }

    const output = JSON.stringify(sanitized)
    return output.length <= MAX_JSON_LD_OUTPUT_LENGTH ? [sanitized, output, context.usedFreeText] : null
}

function sanitizeJsonLdDetailed(
    text: string,
    isCapturedDomId: IsCapturedDomId = NO_CAPTURED_DOM_IDS,
    maskUrl?: MaskJsonLdUrl,
    allowFreeText = true
): [unknown, string, boolean] | null {
    if (!text || text.length > MAX_JSON_LD_LENGTH) {
        return null
    }

    try {
        const value: unknown = JSON.parse(text)
        return (
            sanitizeParsedJsonLd(value, isCapturedDomId, maskUrl, allowFreeText) ??
            (allowFreeText ? sanitizeParsedJsonLd(value, isCapturedDomId, maskUrl, false) : null)
        )
    } catch {
        return null
    }
}

export function sanitizeJsonLd(
    text: string,
    isCapturedDomId: IsCapturedDomId = NO_CAPTURED_DOM_IDS,
    maskUrl?: MaskJsonLdUrl,
    allowFreeText = true
): [unknown, string] | null {
    const sanitized = sanitizeJsonLdDetailed(text, isCapturedDomId, maskUrl, allowFreeText)
    return sanitized ? [sanitized[0], sanitized[1]] : null
}

function isJsonLdScript(node: Node): node is HTMLScriptElement {
    return (
        node.nodeName === 'SCRIPT' &&
        (node as Element).getAttribute('type')?.trim().toLowerCase() === 'application/ld+json'
    )
}

type JsonLdPrivacyOptions = {
    maskUrl?: MaskJsonLdUrl
    attributeFilter?: string[]
    blockClass?: string | RegExp
    blockSelector?: string | null
    isRecordedElement?: (element: Element) => boolean
    maskAllElementAttributes?: boolean
    maskAttributeFn?: ((name: string, value: string, element: Element) => string) | null
    maskTextClass?: string | RegExp
    maskTextSelector?: string | null
    maskTextFn?: ((text: string, element: HTMLElement | null) => string) | null
}

function matchesPrivacyRule(element: Element, classRule?: string | RegExp, selector?: string | null): boolean {
    if (
        typeof classRule === 'string'
            ? element.classList.contains(classRule)
            : classRule &&
              Array.from(element.classList).some((className) => {
                  classRule.lastIndex = 0
                  return classRule.test(className)
              })
    ) {
        return true
    }
    try {
        return !!selector && element.matches(selector)
    } catch {
        return false
    }
}

function isWithinBoundary(element: Element, classRule?: string | RegExp, selector?: string | null): boolean {
    for (let current: Element | null = element; current;) {
        if (matchesPrivacyRule(current, classRule, selector)) {
            return true
        }
        const parentNode: Node | null = current.parentNode
        current =
            current.parentElement ||
            (parentNode && parentNode.nodeType === parentNode.DOCUMENT_FRAGMENT_NODE
                ? (parentNode as ShadowRoot).host
                : null)
    }
    return false
}

function isWithinPrivacyBoundary(element: Element, options: JsonLdPrivacyOptions): boolean {
    return (
        isWithinBoundary(element, options.blockClass, options.blockSelector) ||
        isWithinBoundary(element, options.maskTextClass, options.maskTextSelector)
    )
}

function createCapturedDomIdMatcher(doc: Document, options: JsonLdPrivacyOptions): IsCapturedDomId {
    const attributeFilter = options.attributeFilter
    if (
        options.maskAllElementAttributes ||
        options.maskAttributeFn ||
        (attributeFilter?.length && !attributeFilter.includes('id'))
    ) {
        return NO_CAPTURED_DOM_IDS
    }

    return (id) => {
        const element = doc.getElementById(id)
        return (
            !!element &&
            element.nodeName !== 'SCRIPT' &&
            (!options.isRecordedElement || options.isRecordedElement(element)) &&
            !isWithinBoundary(element, options.blockClass, options.blockSelector)
        )
    }
}

function getJsonLdScripts(node: Node): HTMLScriptElement[] {
    if (isJsonLdScript(node)) {
        return [node]
    }
    if (node.nodeType !== node.ELEMENT_NODE) {
        return []
    }
    return Array.from((node as Element).querySelectorAll('script')).filter(isJsonLdScript)
}

function hasPrivacyClassInDocument(doc: Document, classRules: ReadonlyArray<string | RegExp | undefined>): boolean {
    return classRules.some((rule) =>
        typeof rule === 'string' ? rule.length > 0 && doc.getElementsByClassName(rule).length > 0 : !!rule
    )
}

export function startJsonLdCapture(
    doc: Document,
    MutationObserverClass: typeof MutationObserver,
    options: JsonLdPrivacyOptions & {
        emit: (jsonLd: unknown) => boolean
        // Null updates the deduplication baseline without an event.
        getCaptureState?: () => boolean | null
    }
): { scan: (force?: boolean) => void; stop: () => void } {
    const lastJsonByScript = new WeakMap<HTMLScriptElement, string>()
    const suppressedTextByScript = new WeakMap<HTMLScriptElement, string>()
    const getCaptureState = options.getCaptureState || (() => true)
    let remainingLength = MAX_JSON_LD_LENGTH
    const hasCapturedDomId = createCapturedDomIdMatcher(doc, options)
    const createBatchFreeTextCheck = (): (() => boolean) => {
        let cached: boolean | undefined
        return (): boolean =>
            cached ??
            (cached =
                !options.maskTextFn &&
                !options.maskTextSelector &&
                !options.blockSelector &&
                !hasPrivacyClassInDocument(doc, [options.maskTextClass, options.blockClass]))
    }

    const hasStringPrivacyClass =
        (typeof options.maskTextClass === 'string' && options.maskTextClass.length > 0) ||
        (typeof options.blockClass === 'string' && options.blockClass.length > 0)
    const pendingIdleScripts = new Map<HTMLScriptElement, number>()
    let pendingIdleLength = 0
    let idleBudgetExhausted = false
    let cancelIdle: (() => void) | undefined
    let verifiedFreeTextHref: string | null = null
    let scheduledHref: string | null = null
    let stopped = false

    const currentHref = (): string => doc.location?.href || ''
    const clearPendingIdle = (): void => {
        pendingIdleScripts.clear()
        pendingIdleLength = 0
        idleBudgetExhausted = false
    }
    const releasePendingIdle = (script: HTMLScriptElement): void => {
        const reserved = pendingIdleScripts.get(script)
        if (!isUndefined(reserved)) {
            pendingIdleLength = Math.max(0, pendingIdleLength - reserved)
            pendingIdleScripts.delete(script)
            idleBudgetExhausted = false
        }
    }

    const scheduleIdleFlush = (href: string): void => {
        if (cancelIdle && scheduledHref === href) {
            return
        }
        cancelIdle?.()
        scheduledHref = href
        const win = doc.defaultView as
            | (Window & {
                  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
                  cancelIdleCallback?: (id: number) => void
              })
            | null
        const flush = (): void => {
            cancelIdle = undefined
            scheduledHref = null
            if (stopped || !remainingLength || getCaptureState() === false) {
                clearPendingIdle()
                return
            }
            const nowHref = currentHref()
            if (nowHref === href) {
                verifiedFreeTextHref = nowHref
            }
            const scripts = Array.from(pendingIdleScripts.keys())
            clearPendingIdle()
            const allowFreeText = createBatchFreeTextCheck()
            for (const script of scripts) {
                captureScript(script, allowFreeText)
            }
        }
        if (win?.requestIdleCallback) {
            const id = win.requestIdleCallback(flush, { timeout: 1000 })
            cancelIdle = () => win.cancelIdleCallback?.(id)
        } else if (win?.setTimeout) {
            const id = win.setTimeout(flush, 0)
            cancelIdle = () => win.clearTimeout(id)
        } else {
            const id = setTimeout(flush, 0)
            cancelIdle = () => clearTimeout(id)
        }
    }

    const captureScript = (script: HTMLScriptElement, allowFreeText: () => boolean): void => {
        try {
            const captureState = getCaptureState()
            if (
                !remainingLength ||
                captureState === false ||
                !script.isConnected ||
                script.ownerDocument !== doc ||
                !isJsonLdScript(script) ||
                isWithinPrivacyBoundary(script, options)
            ) {
                releasePendingIdle(script)
                return
            }
            if (isNull(captureState)) {
                suppressedTextByScript.set(script, script.text)
                releasePendingIdle(script)
                return
            }
            const reservedLength = pendingIdleScripts.get(script) ?? 0
            if (idleBudgetExhausted && !pendingIdleScripts.has(script)) {
                return
            }
            const effectiveRemaining = Math.max(0, remainingLength - pendingIdleLength + reservedLength)
            if (!effectiveRemaining) {
                return
            }
            const rawText = script.text
            if (suppressedTextByScript.get(script) === rawText) {
                releasePendingIdle(script)
                return
            }
            suppressedTextByScript.delete(script)
            const previousJson = lastJsonByScript.get(script)
            const allowFree = allowFreeText()
            let sanitized = sanitizeJsonLdDetailed(rawText, hasCapturedDomId, options.maskUrl, allowFree)
            if (sanitized && previousJson === sanitized[1]) {
                releasePendingIdle(script)
                return
            }
            if (sanitized && sanitized[1].length > effectiveRemaining && allowFree) {
                sanitized = sanitizeJsonLdDetailed(rawText, hasCapturedDomId, options.maskUrl, false)
            }
            if (!sanitized) {
                lastJsonByScript.delete(script)
                releasePendingIdle(script)
                return
            }
            const [jsonLd, json, usedFreeText] = sanitized
            if (usedFreeText && hasStringPrivacyClass && verifiedFreeTextHref !== currentHref()) {
                if (json.length > effectiveRemaining) {
                    releasePendingIdle(script)
                    idleBudgetExhausted = true
                    return
                }
                pendingIdleLength = pendingIdleLength - reservedLength + json.length
                pendingIdleScripts.set(script, json.length)
                scheduleIdleFlush(currentHref())
                return
            }
            if (previousJson !== json) {
                if (json.length > effectiveRemaining) {
                    releasePendingIdle(script)
                    if (pendingIdleScripts.size > 0) {
                        idleBudgetExhausted = true
                    } else {
                        remainingLength = 0
                    }
                    return
                }
                if (options.emit(jsonLd)) {
                    releasePendingIdle(script)
                    lastJsonByScript.set(script, json)
                    remainingLength -= json.length
                }
            } else {
                releasePendingIdle(script)
            }
        } catch {
            return
        }
    }

    try {
        const observer = new MutationObserverClass((mutations) => {
            try {
                if (!remainingLength || getCaptureState() === false) {
                    return
                }
                const allowFreeText = createBatchFreeTextCheck()
                const captureScripts = (node: Node): void => {
                    for (const script of getJsonLdScripts(node)) {
                        captureScript(script, allowFreeText)
                    }
                }

                for (const mutation of mutations) {
                    if (mutation.type === 'childList') {
                        if (isJsonLdScript(mutation.target)) {
                            captureScript(mutation.target, allowFreeText)
                        }
                        mutation.addedNodes.forEach(captureScripts)
                    } else if (mutation.type === 'characterData') {
                        const parent = mutation.target.parentNode
                        if (parent && isJsonLdScript(parent)) {
                            captureScript(parent, allowFreeText)
                        }
                    } else if (mutation.type === 'attributes' && isJsonLdScript(mutation.target)) {
                        captureScript(mutation.target, allowFreeText)
                    }
                }
            } catch {
                return
            }
        })

        observer.observe(doc, {
            attributes: true,
            attributeFilter: ['type'],
            characterData: true,
            childList: true,
            subtree: true,
        })
        const scan = (force = false): void => {
            if (!remainingLength || getCaptureState() === false) {
                return
            }
            const allowFreeText = createBatchFreeTextCheck()
            getJsonLdScripts(doc.documentElement).forEach((script) => {
                if (force) {
                    lastJsonByScript.delete(script)
                }
                captureScript(script, allowFreeText)
            })
        }

        return {
            scan,
            stop: () => {
                stopped = true
                cancelIdle?.()
                cancelIdle = undefined
                scheduledHref = null
                clearPendingIdle()
                observer.disconnect()
            },
        }
    } catch {
        return { scan: () => {}, stop: () => {} }
    }
}
