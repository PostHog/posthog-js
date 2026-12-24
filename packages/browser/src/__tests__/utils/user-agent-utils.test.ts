import uaParserDeviceTestCases from './device.test.json'
import { isUndefined } from '@posthog/core'
import uaParserOSTestCases from './os-test.json'
import { detectBrowser, detectBrowserVersion, detectDeviceType, detectOS } from '@posthog/core'

describe('user-agent-utils', () => {
    describe('user agent', () => {
        // can use https://user-agents.net/ or $raw_user_agent property on events to get new test cases
        const browserTestcases: {
            name: string
            userAgent: string
            vendor?: string
            expectedVersion: number | null
            expectedBrowser: string
        }[] = [
            {
                name: 'Chrome 91 on Windows',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
                vendor: '',
                expectedVersion: 91.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Chrome 112 on mac',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Safari/537.36',
                expectedVersion: 112.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Claude desktop browser on mac',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_4) AppleWebKit/537.36 (KHTML, like Gecko) Claude/1.2.3 Chrome/140.0.0.0 Safari/537.36',
                expectedVersion: 1.2,
                expectedBrowser: 'Claude',
            },
            {
                name: 'Codex desktop browser on mac',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_4) AppleWebKit/537.36 (KHTML, like Gecko) Codex/2.3.4 Chrome/140.0.0.0 Safari/537.36',
                expectedVersion: 2.3,
                expectedBrowser: 'Codex',
            },
            {
                name: 'ChatGPT desktop browser on mac',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_4) AppleWebKit/537.36 (KHTML, like Gecko) ChatGPT/3.4.5 Chrome/140.0.0.0 Safari/537.36',
                expectedVersion: 3.4,
                expectedBrowser: 'ChatGPT',
            },
            {
                // ChatGPT on Windows uses a `1.YYYY.WW` scheme, unlike its other platforms
                name: 'ChatGPT desktop browser on windows',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ChatGPT/1.2026.190 Chrome/140.0.0.0 Safari/537.36',
                expectedVersion: 1.2026,
                expectedBrowser: 'ChatGPT',
            },
            {
                name: 'Chrome 111 on Linux',
                userAgent:
                    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36',

                expectedVersion: 111.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Chrome 16 on Android',
                userAgent:
                    'Mozilla/5.0 (Linux; U; Android-4.0.3; en-us; Galaxy Nexus Build/IML74K) AppleWebKit/535.7 (KHTML, like Gecko) CrMo/16.0.912.75 Mobile Safari/535.7',
                expectedVersion: 16.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Chrome 21 iOS',
                userAgent:
                    'Mozilla/5.0 (iPhone; U; CPU iPhone OS 5_1_1 like Mac OS X; en) AppleWebKit/534.46.0 (KHTML, like Gecko) CriOS/21.0.1180.82 Mobile/9B206 Safari/7534.48.3',
                vendor: '',
                expectedVersion: 21.0,
                expectedBrowser: 'Chrome iOS',
            },
            {
                name: 'Firefox 89',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:89.0) Gecko/20100101 Firefox/89.0',
                vendor: '',
                expectedVersion: 89.0,
                expectedBrowser: 'Firefox',
            },
            {
                name: 'unknown browser',
                userAgent: 'UnknownBrowser/5.0',
                vendor: '',
                expectedVersion: null,
                expectedBrowser: '',
            },
            {
                name: 'invalid chrome',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome Safari/537.36',
                vendor: '',
                expectedVersion: null,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Internet Explorer Mobile',
                userAgent:
                    'Mozilla/5.0 (Windows Phone 8.1; ARM; Trident/7.0; Touch; rv:11.0; IEMobile/11.0; NOKIA; 909) like Gecko',
                vendor: '',
                expectedVersion: 11.0,
                expectedBrowser: 'Internet Explorer Mobile',
            },
            {
                name: 'Microsoft Edge 44',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Edge/44.17763.831.0',
                vendor: '',
                expectedVersion: 44.17763,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge (Chromium) on Windows (Edg marker)',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.81',
                vendor: 'Google Inc.',
                expectedVersion: 126.0,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge (EdgeHTML) on Windows Phone (Edge marker)',
                userAgent:
                    'Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.116 Mobile Safari/537.36 Edge/15.15254',
                vendor: 'Google Inc.',
                expectedVersion: 15.15254,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge on iPhone (EdgiOS marker)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/125.0.2535.60 Mobile/15E148 Safari/605.1.15',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 125.0,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge on iPad (EdgiOS marker, no vendor)',
                userAgent:
                    'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/125.0.2535.60 Mobile/15E148 Safari/605.1.15',
                vendor: '',
                expectedVersion: 125.0,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge on Android phone (EdgA marker)',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0',
                vendor: 'Google Inc.',
                expectedVersion: 126.0,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Microsoft Edge on Android tablet (EdgA marker, no Mobile token)',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 EdgA/126.0.2592.80',
                vendor: 'Google Inc.',
                expectedVersion: 126.0,
                expectedBrowser: 'Microsoft Edge',
            },
            {
                name: 'Chrome on Android without an Edge marker stays Chrome',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 126.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Chrome on iOS stays Chrome iOS',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 126.0,
                expectedBrowser: 'Chrome iOS',
            },
            {
                name: 'Samsung Internet on Android stays Samsung Internet',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 23.0,
                expectedBrowser: 'Samsung Internet',
            },
            {
                name: 'Firefox on iOS stays Firefox iOS',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 127.0,
                expectedBrowser: 'Firefox iOS',
            },
            {
                name: 'Opera on Android stays Opera',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 OPR/80.0.4170.63',
                vendor: 'Google Inc.',
                expectedVersion: 80.0,
                expectedBrowser: 'Opera',
            },
            {
                name: 'Safari on iPhone without an Edge marker stays Mobile Safari',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 17.5,
                expectedBrowser: 'Mobile Safari',
            },
            {
                name: 'UC Browser',
                userAgent:
                    'Mozilla/5.0 (Linux; U; Android 4.2.2; en-US; Micromax A116 Build/JDQ39) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 UCBrowser/10.7.5.658 U3/0.8.0 Mobile Safari/534.30',
                vendor: '',
                expectedVersion: 10.7,
                expectedBrowser: 'UC Browser',
            },
            {
                name: 'Safari',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
                vendor: 'Apple',
                expectedVersion: 17.1,
                expectedBrowser: 'Safari',
            },
            {
                name: 'Opera',
                userAgent:
                    'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/47.0.2526.69 Safari/537.36 OPR/34.0.2036.25',
                vendor: '',
                expectedVersion: 34.0,
                expectedBrowser: 'Opera',
            },
            {
                name: 'Firefox iOS',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 10_3 like Mac OS X) AppleWebKit/602.1.50 (KHTML, like Gecko) FxiOS/8.3b5826 Mobile/14E5239e Safari/602.1.50',
                vendor: '',
                expectedVersion: 8.3,
                expectedBrowser: 'Firefox iOS',
            },
            {
                name: 'Konqueror (lowercase)',
                userAgent: 'Mozilla/5.0 (X11; U; U; DragonFly amd64) KIO/5.97 konqueror/22.08.0',
                vendor: '',
                expectedVersion: 22.08,
                expectedBrowser: 'Konqueror',
            },
            {
                name: 'Konqueror (uppercase)',
                userAgent: 'Mozilla/5.0 (X11; Linux i686) KHTML/5.20 (like Gecko) Konqueror/5.20',
                vendor: '',
                expectedVersion: 5.2,
                expectedBrowser: 'Konqueror',
            },
            {
                name: 'BlackBerry Bold 9790',
                userAgent:
                    'Mozilla/5.0 (BlackBerry; U; BlackBerry 9790; es) AppleWebKit/534.11+ (KHTML, like Gecko) Version/7.1.0.569 Mobile Safari/534.11+',
                vendor: '',
                // TODO should we match 9790 the model and not 7.1 the browser version?
                expectedVersion: 9790,
                expectedBrowser: 'BlackBerry',
            },
            {
                name: 'BlackBerry BB10 version v10.1',
                userAgent:
                    'Mozilla/5.0 (BB10; Kbd) AppleWebKit/537.10+ (KHTML, like Gecko) Version/10.1.0.1720 Mobile Safari/537.10+',
                vendor: '',
                expectedVersion: 10.1,
                expectedBrowser: 'BlackBerry',
            },
            {
                name: 'Samsung Internet',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 5.0.2; SAMSUNG SM-T550 Build/LRX22G) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/3.5 Chrome/38.0.2125.102 Safari/537.36',
                vendor: '',
                expectedVersion: 3.5,
                expectedBrowser: 'Samsung Internet',
            },
            {
                name: 'Internet Explorer',
                userAgent: 'Mozilla/5.0 (compatible; MSIE 10.0; Windows NT 6.2; Trident/6.0)',
                vendor: '',
                expectedVersion: 10.0,
                expectedBrowser: 'Internet Explorer',
            },
            {
                name: 'mobile safari (with vendor)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
                vendor: 'Apple',
                expectedVersion: 16.6,
                expectedBrowser: 'Mobile Safari',
            },
            {
                name: 'mobile safari (without vendor)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
                vendor: '', // vendor is deprecated, and we see this user agent not matching in the wild
                expectedVersion: 16.6,
                expectedBrowser: 'Mobile Safari',
            },
            {
                name: 'firefox for ios',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 15_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/106.0 Mobile/15E148 Safari/605.1.15',
                vendor: '',
                expectedVersion: 106.0,
                expectedBrowser: 'Firefox iOS',
            },
            {
                name: 'Android Browser on Galaxy Nexus',
                userAgent:
                    'Mozilla/5.0 (Linux; U; Android 4.0.2; en-us; Galaxy Nexus Build/ICL53F) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
                expectedVersion: 4.0,
                expectedBrowser: 'Android Mobile',
            },
            {
                name: 'Chrome Browser on Galaxy S3',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 4.4.4; en-us; SAMSUNG GT-I9300I Build/KTU84P) AppleWebKit/537.36 (KHTML, like Gecko) Version/1.5 Chrome/28.0.1500.94 Mobile Safari/537.36',
                expectedVersion: 28.0,
                expectedBrowser: 'Chrome',
            },
            {
                // see https://github.com/PostHog/posthog-js/issues/3574
                // Oculus Browser is Chromium-based, so its UA includes both
                // `OculusBrowser` and `Chrome` (and on newer headsets also `SamsungBrowser`).
                name: 'Oculus Browser on Quest 2',
                userAgent:
                    'Mozilla/5.0 (X11; Linux x86_64; Quest 2) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/27.0.0.4.7.391926553 SamsungBrowser/4.0 Chrome/100.0.4896.58 VR Safari/537.36',
                vendor: '',
                expectedVersion: 27.0,
                expectedBrowser: 'Oculus Browser',
            },
            {
                name: 'Oculus Browser on Quest 3 (no SamsungBrowser segment)',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 12; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/30.0.0.5.10 Chrome/119.0.6045.193 VR Safari/537.36',
                vendor: '',
                expectedVersion: 30.0,
                expectedBrowser: 'Oculus Browser',
            },
            {
                name: 'Vivaldi on macOS',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Vivaldi/6.5.3206.63',
                vendor: 'Google Inc.',
                expectedVersion: 6.5,
                expectedBrowser: 'Vivaldi',
            },
            {
                name: 'Vivaldi on Windows',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36 Vivaldi/6.4.3160.42',
                vendor: 'Google Inc.',
                expectedVersion: 6.4,
                expectedBrowser: 'Vivaldi',
            },
            {
                name: 'Yandex Browser on Windows',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 YaBrowser/23.5.0.2271 Yowser/2.5 Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 23.5,
                expectedBrowser: 'Yandex',
            },
            {
                name: 'Naver Whale on macOS',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Whale/3.21.192.18 Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 3.21,
                expectedBrowser: 'Whale',
            },
            {
                name: 'QQ Browser on macOS',
                userAgent:
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 QQBrowser/22.5.1.207',
                vendor: 'Google Inc.',
                expectedVersion: 22.5,
                expectedBrowser: 'QQ Browser',
            },
            {
                name: 'QQ Browser on Android (MQQBrowser marker)',
                userAgent:
                    'Mozilla/5.0 (Linux; U; Android 4.4.4; zh-cn; OPPO R7s Build/KTU84P) AppleWebKit/537.36 (KHTML, like Gecko)Version/4.0 Chrome/37.0.0.0 MQQBrowser/7.1 Mobile Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 7.1,
                expectedBrowser: 'QQ Browser',
            },
            {
                name: 'QQ Browser on iOS (MQQBrowser marker on WebKit)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MQQBrowser/13.2.1 Network/WIFI Language/zh_CN',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 13.2,
                expectedBrowser: 'QQ Browser',
            },
            {
                // WeChat is reported as $webview_app, not $browser, even though its
                // UA can carry QQ Browser markers from the embedded Tencent engine.
                name: 'WeChat on Windows stays Chrome',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781 WindowsWechat XWEB/26318',
                vendor: 'Google Inc.',
                expectedVersion: 144.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'WeChat on Android (X5 engine with MQQBrowser marker) stays Chrome',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 9; MI 8 Build/PKQ1.180729.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/66.0.3359.126 MQQBrowser/6.2 TBS/45016 Mobile Safari/537.36 MMWEBID/4064 MicroMessenger/7.0.10.1580(0x27000A34) Process/tools NetType/WIFI Language/zh_CN ABI/arm64',
                vendor: 'Google Inc.',
                expectedVersion: 66.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'Old WeChat on Windows (QQBrowser marker) stays Chrome',
                userAgent:
                    'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/39.0.2171.95 Safari/537.36 MicroMessenger/6.5.2.501 NetType/WIFI WindowsWechat QBCore/3.43.901.400 QQBrowser/9.0.2524.400',
                vendor: 'Google Inc.',
                expectedVersion: 39.0,
                expectedBrowser: 'Chrome',
            },
            {
                name: 'DuckDuckGo Browser on iOS (Ddg marker)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Ddg/7.85.0 Mobile/15E148 Safari/605.1.15',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 7.85,
                expectedBrowser: 'DuckDuckGo',
            },
            {
                name: 'DuckDuckGo Browser on Android',
                userAgent:
                    'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile DuckDuckGo/5 Safari/537.36',
                vendor: 'Google Inc.',
                expectedVersion: 5,
                expectedBrowser: 'DuckDuckGo',
            },
            {
                name: 'Pale Moon on Windows',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:102.0) Gecko/20100101 Goanna/6.5 Firefox/102.0 PaleMoon/33.0.1',
                vendor: '',
                expectedVersion: 33.0,
                expectedBrowser: 'Pale Moon',
            },
            {
                name: 'Waterfox on Linux (classic numeric version)',
                userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:78.0) Gecko/20100101 Firefox/78.0 Waterfox/56.2.14',
                vendor: '',
                expectedVersion: 56.2,
                expectedBrowser: 'Waterfox',
            },
            {
                name: 'Waterfox G on Windows (no version match, but browser still recognised)',
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0 Waterfox/G6.0.13',
                vendor: '',
                // Waterfox G stamps a non-numeric "G" prefix; we still identify the browser
                // but can't pull a major version from it.
                expectedVersion: null,
                expectedBrowser: 'Waterfox',
            },
            {
                // Brave on iOS is the only Brave build that stamps itself into the UA
                // (desktop / Android Brave deliberately hide). Must be detected without
                // hints because WebKit doesn't ship `navigator.brave`.
                name: 'Brave on iOS (UA marker, no hints)',
                userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1 Brave/1.51',
                vendor: 'Apple Computer, Inc.',
                expectedVersion: 1.51,
                expectedBrowser: 'Brave',
            },
        ]

        test.each(browserTestcases)('browser version %s', ({ userAgent, vendor, expectedVersion }) => {
            expect(detectBrowserVersion(userAgent, vendor)).toBe(expectedVersion)
        })

        test.each(browserTestcases)('browser %s', ({ userAgent, vendor, expectedBrowser }) => {
            expect(detectBrowser(userAgent, vendor)).toBe(expectedBrowser)
        })

        /**
         * ua-parser-js v1 has MIT licensed test cases
         * at "https://github.com/faisalman/ua-parser-js#8087a1b4f0e25f1663ca3ddc2e06371d36642173"
         * they were copied here
         */
        test.each(
            uaParserDeviceTestCases.filter(
                (tc) => !tc['//'] && !['smarttv', 'wearable', 'embedded'].includes(tc['expect']['type'])
            )
        )('device - $ua', (testCase) => {
            const actual = detectDeviceType(testCase['ua']).toLowerCase()
            const expected =
                isUndefined(testCase['expect']['type']) || testCase['expect']['type'] === 'undefined'
                    ? 'desktop'
                    : testCase['expect']['type']
            expect(actual).toBe(expected)
        })

        /**
         * ua-parser-js v1 has MIT licensed test cases
         * at "https://github.com/faisalman/ua-parser-js#8087a1b4f0e25f1663ca3ddc2e06371d36642173"
         * they were copied here
         *
         * we had to edit them a chunk because we don't aim for the same level of detail
         */
        test.each(uaParserOSTestCases.filter((tc) => !tc['//']))('OS - $ua', (testCase) => {
            const result = detectOS(testCase['ua'])
            const expected = testCase['expect']
            expect(result).toStrictEqual([expected.os_name, expected.os_version])
        })

        test('can rely on vendor string to detect safari', () => {
            const ua = 'Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/16.7.0'
            const vendor = 'Apple Computer, Inc.'
            expect(detectBrowser(ua, vendor)).toBe('Safari')
        })

        describe('detectBrowser with out-of-band hints', () => {
            // Desktop / Android Brave intentionally hides itself from the UA
            // string, so without the `brave` hint it falls through to Chrome —
            // which is exactly what triggered this work. The SDK reads
            // `navigator.brave` and forwards a boolean `brave` hint here.
            const chromeMacOsUA =
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

            it('falls back to Chrome when no hints are provided', () => {
                expect(detectBrowser(chromeMacOsUA, 'Google Inc.')).toBe('Chrome')
            })

            it('falls back to Chrome when hints are empty', () => {
                expect(detectBrowser(chromeMacOsUA, 'Google Inc.', {})).toBe('Chrome')
            })

            it('detects desktop / Android Brave via the `brave` hint (Chromium UA)', () => {
                expect(detectBrowser(chromeMacOsUA, 'Google Inc.', { brave: true })).toBe('Brave')
            })

            it('hint takes precedence over UA sniffing', () => {
                // Even on a Chrome-shaped UA, an explicit hint wins.
                expect(detectBrowser(chromeMacOsUA, 'Google Inc.', { brave: true })).toBe('Brave')
            })

            it('does not affect Brave-on-iOS detection (UA marker wins, no hints needed)', () => {
                // Brave on iOS doesn't expose `navigator.brave`, but the UA
                // contains `Brave/X` and the UA branch handles that on its own.
                const braveIosUA =
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1 Brave/1.51'
                expect(detectBrowser(braveIosUA, 'Apple Computer, Inc.')).toBe('Brave')
            })
        })

        describe('detectBrowserVersion with out-of-band hints', () => {
            const chromeMacOsUA =
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

            it('returns null for desktop / Android Brave — no UA marker exists', () => {
                expect(detectBrowserVersion(chromeMacOsUA, 'Google Inc.', { brave: true })).toBeNull()
            })

            it('reads Brave-on-iOS version from the UA marker (no hints needed)', () => {
                const braveIosUA =
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1 Brave/1.51'
                expect(detectBrowserVersion(braveIosUA, 'Apple Computer, Inc.')).toBe(1.51)
            })

            it('preserves UA-based version when hints are absent', () => {
                expect(detectBrowserVersion(chromeMacOsUA, 'Google Inc.')).toBe(120.0)
            })
        })

        describe('detectBrowser Google Search App (GSA)', () => {
            // GSA embeds a platform webview, so its UA otherwise looks like Mobile
            // Safari on iOS and Chrome on Android. The `GSA/` marker is the only
            // cross-platform signal — see the example event linked from PostHog/posthog-js.
            const gsaIosUA =
                'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/284.0.564099828 Mobile/15E148 Safari/604.1'
            const gsaAndroidUA =
                'Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 GSA/14.21.20.28.arm64'
            const chromeMacOsUA =
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

            const browserCases: {
                name: string
                userAgent: string
                vendor: string
                options?: { detectGoogleSearchApp?: boolean }
                expectedBrowser: string
            }[] = [
                // off by default — GSA falls through to the webview it embeds
                {
                    name: 'off by default, iOS GSA reads as Mobile Safari',
                    userAgent: gsaIosUA,
                    vendor: 'Apple Computer, Inc.',
                    expectedBrowser: 'Mobile Safari',
                },
                {
                    name: 'off by default, Android GSA reads as Chrome',
                    userAgent: gsaAndroidUA,
                    vendor: 'Google Inc.',
                    expectedBrowser: 'Chrome',
                },
                // opted in — GSA surfaces as its own browser on both platforms
                {
                    name: 'opted in, detects iOS GSA',
                    userAgent: gsaIosUA,
                    vendor: 'Apple Computer, Inc.',
                    options: { detectGoogleSearchApp: true },
                    expectedBrowser: 'Google Search App',
                },
                {
                    name: 'opted in, detects Android GSA',
                    userAgent: gsaAndroidUA,
                    vendor: 'Google Inc.',
                    options: { detectGoogleSearchApp: true },
                    expectedBrowser: 'Google Search App',
                },
                // opted in — non-GSA traffic is untouched
                {
                    name: 'opted in, leaves non-GSA traffic untouched',
                    userAgent: chromeMacOsUA,
                    vendor: 'Google Inc.',
                    options: { detectGoogleSearchApp: true },
                    expectedBrowser: 'Chrome',
                },
            ]

            it.each(browserCases)('detectBrowser: $name', ({ userAgent, vendor, options, expectedBrowser }) => {
                expect(detectBrowser(userAgent, vendor, {}, options)).toBe(expectedBrowser)
            })

            const versionCases: { platform: string; userAgent: string; vendor: string; expectedVersion: number }[] = [
                { platform: 'iOS', userAgent: gsaIosUA, vendor: 'Apple Computer, Inc.', expectedVersion: 284.0 },
                { platform: 'Android', userAgent: gsaAndroidUA, vendor: 'Google Inc.', expectedVersion: 14.21 },
            ]

            it.each(versionCases)(
                'detectBrowserVersion: reads the GSA version from the $platform UA marker when opted in',
                ({ userAgent, vendor, expectedVersion }) => {
                    expect(detectBrowserVersion(userAgent, vendor, {}, { detectGoogleSearchApp: true })).toBe(
                        expectedVersion
                    )
                }
            )
        })

        describe('detectDeviceType with options', () => {
            const desktopUA =
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36'

            it('should detect Tablet when desktop UA + Android platform + touch + tablet screen', () => {
                expect(
                    detectDeviceType(desktopUA, {
                        userAgentDataPlatform: 'Android',
                        maxTouchPoints: 5,
                        screenWidth: 1280,
                        screenHeight: 800,
                    })
                ).toBe('Tablet')
            })

            it('should detect Mobile when desktop UA + Android platform + touch + phone screen', () => {
                expect(
                    detectDeviceType(desktopUA, {
                        userAgentDataPlatform: 'Android',
                        maxTouchPoints: 5,
                        screenWidth: 412,
                        screenHeight: 915,
                    })
                ).toBe('Mobile')
            })

            it('should detect Mobile when desktop UA + Android platform + touch + high DPR phone screen', () => {
                // 1200x800 physical at 2x DPR = 600x400 dp, short side 400dp = phone
                expect(
                    detectDeviceType(desktopUA, {
                        userAgentDataPlatform: 'Android',
                        maxTouchPoints: 5,
                        screenWidth: 1200,
                        screenHeight: 800,
                        devicePixelRatio: 2,
                    })
                ).toBe('Mobile')
            })

            it('should detect Desktop when desktop UA + no options (backwards compat)', () => {
                expect(detectDeviceType(desktopUA)).toBe('Desktop')
            })

            it('should remain Desktop when desktop UA + Linux platform + touch', () => {
                expect(
                    detectDeviceType(desktopUA, {
                        userAgentDataPlatform: 'Linux',
                        maxTouchPoints: 5,
                    })
                ).toBe('Desktop')
            })
        })

        test('osVersion', () => {
            const osVersions = {
                // Windows Phone
                'Mozilla/5.0 (Mobile; Windows Phone 8.1; Android 4.0; ARM; Trident/7.0; Touch; rv:11.0; IEMobile/11.0; NOKIA; Lumia 635; BOOST) like iPhone OS 7_0_3 Mac OS X AppleWebKit/537 (KHTML, like Gecko) Mobile Safari/537':
                    { os_name: 'Windows Phone', os_version: '' },
                'Mozilla/5.0 (Windows NT 6.3) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/38.0.2125.122 Safari/537.36':
                    {
                        os_name: 'Windows',
                        os_version: '8.1',
                    },
                'Mozilla/5.0 (iPhone; CPU iPhone OS 8_2 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) CriOS/44.0.2403.67 Mobile/12D508 Safari/600.1.4':
                    {
                        os_name: 'iOS',
                        os_version: '8.2.0',
                    },
                'Mozilla/5.0 (iPad; CPU OS 8_4 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) Version/8.0 Mobile/12H143 Safari/600.1.4':
                    {
                        os_name: 'iOS',
                        os_version: '8.4.0',
                    },
                'Mozilla/5.0 (Linux; Android 4.4.2; Lenovo A7600-F Build/KOT49H) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/44.0.2403.133 Safari/537.36':
                    {
                        os_name: 'Android',
                        os_version: '4.4.2',
                    },
                'Mozilla/5.0 (BlackBerry; U; BlackBerry 9300; es) AppleWebKit/534.8+ (KHTML, like Gecko) Version/6.0.0.480 Mobile Safari/534.8+':
                    {
                        os_name: 'BlackBerry',
                        os_version: '',
                    },
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_9_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/43.0.2357.130 Safari/537.36':
                    {
                        os_name: 'Mac OS X',
                        os_version: '10.9.5',
                    },
                'Opera/9.80 (Linux armv7l; InettvBrowser/2.2 (00014A;SonyDTV140;0001;0001) KDL40W600B; CC/MEX) Presto/2.12.407 Version/12.50':
                    {
                        os_name: 'Linux',
                        os_version: '',
                    },
                'Mozilla/5.0 (X11; CrOS armv7l 6680.81.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/41.0.2272.118 Safari/537.36':
                    {
                        os_name: 'Chrome OS',
                        os_version: '',
                    },
            }

            for (const [userAgent, osInfo] of Object.entries(osVersions)) {
                const [os_name, os_version] = detectOS(userAgent)
                expect(os_name).toBe(osInfo.os_name)
                expect(os_version).toBe(osInfo.os_version)
            }
        })
    })
})
