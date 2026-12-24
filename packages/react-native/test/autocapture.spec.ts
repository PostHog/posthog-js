import { autocaptureFromTouchEvent, maxAncestorsTraversed } from '../src/autocapture'

import goodEvent from './data/autocapture-event.json'
import ignoreEvent from './data/autocapture-event-no-capture.json'

describe('PostHog React Native', () => {
  vi.useRealTimers()
  describe('autocapture', () => {
    const nativeEvent = { pageX: 1, pageY: 2 }
    const localeProviderFiber = {
      elementType: { name: 'LocaleProvider' },
      memoizedProps: {},
      return: {
        elementType: { name: 'Text' },
        memoizedProps: { children: 'Fire 100 events' },
        return: null,
      },
    }
    it('should capture a valid event', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      autocaptureFromTouchEvent({ _targetInst: goodEvent, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture.mock.calls[0]).toMatchSnapshot()
    })

    it('should capture a valid event via the target fiber fallback when _targetInst is absent', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const fallbackEvent = { target: { ['__reactFiber$abc123']: goodEvent }, nativeEvent }
      autocaptureFromTouchEvent(fallbackEvent, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture.mock.calls[0]).toMatchSnapshot()
    })

    it('should capture a valid event via the Fabric instance handle when _targetInst is absent', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      // A Fabric host instance (ReactNativeElement) has no __reactFiber$ key, only the handle
      const fabricEvent = { target: { __nativeTag: 7, __internalInstanceHandle: goodEvent }, nativeEvent }
      autocaptureFromTouchEvent(fabricEvent, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture.mock.calls[0]).toMatchSnapshot()
    })

    it('should skip framework-internal components so the touched component heads the chain', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      autocaptureFromTouchEvent({ target: { ['__reactFiber$abc123']: localeProviderFiber }, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const elements = mockPostHog.autocapture.mock.calls[0][1]
      expect(elements.map((el: any) => el.tag_name)).toEqual(['Text'])
    })

    it('should keep an app component named LocaleProvider on the native _targetInst path', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      autocaptureFromTouchEvent({ _targetInst: localeProviderFiber, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const elements = mockPostHog.autocapture.mock.calls[0][1]
      expect(elements.map((el: any) => el.tag_name)).toEqual(['LocaleProvider', 'Text'])
    })

    it('should not throw when nativeEvent is missing', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const fallbackEvent = { target: { ['__reactFiber$abc123']: goodEvent } }
      expect(() => autocaptureFromTouchEvent(fallbackEvent, mockPostHog)).not.toThrow()
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it('should walk up to an ancestor that carries the fiber key', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const parent = { ['__reactFiber$abc123']: goodEvent, parentNode: null }
      autocaptureFromTouchEvent({ target: { parentNode: parent }, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it('should give up rather than loop when no ancestor carries the fiber key', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const cyclic: any = {}
      cyclic.parentNode = cyclic
      expect(() => autocaptureFromTouchEvent({ target: cyclic, nativeEvent }, mockPostHog)).not.toThrow()
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(0)
    })

    it('should keep a user-set ph-label that collides with a framework-internal name', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const labelledFiber = {
        elementType: { name: 'Pressable' },
        memoizedProps: { 'ph-label': 'LocaleProvider' },
        return: null,
      }
      autocaptureFromTouchEvent({ target: { ['__reactFiber$abc123']: labelledFiber }, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const elements = mockPostHog.autocapture.mock.calls[0][1]
      expect(elements.map((el: any) => el.tag_name)).toEqual(['LocaleProvider'])
    })

    it('should keep an app component named LocaleProvider above the touched node on web', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const appLocaleProvider = {
        elementType: { name: 'Pressable' },
        memoizedProps: {},
        return: localeProviderFiber,
      }
      autocaptureFromTouchEvent({ target: { ['__reactFiber$abc123']: appLocaleProvider }, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const elements = mockPostHog.autocapture.mock.calls[0][1]
      expect(elements.map((el: any) => el.tag_name)).toEqual(['Pressable', 'LocaleProvider', 'Text'])
    })

    it('should resolve a fiber more than ten plain-DOM ancestors above the target', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let node: any = { ['__reactFiber$abc123']: goodEvent }
      for (let i = 0; i < 25; i++) {
        node = { parentNode: node }
      }
      autocaptureFromTouchEvent({ target: node, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it('should capture via the legacy __reactInternalInstance$ fallback key', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const fallbackEvent = { target: { ['__reactInternalInstance$xyz789']: goodEvent }, nativeEvent }
      autocaptureFromTouchEvent(fallbackEvent, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it.each([
      [
        'the fallback fiber resolves to a no-capture element',
        () => ({ target: { ['__reactFiber$abc123']: ignoreEvent }, nativeEvent }),
      ],
      ['the target has no fiber key', () => ({ target: {}, nativeEvent })],
      ['the event has no target', () => ({ nativeEvent })],
      [
        'target key enumeration throws',
        () => ({
          target: new Proxy(
            {},
            {
              ownKeys: () => {
                throw new Error('boom')
              },
            }
          ),
          nativeEvent,
        }),
      ],
    ])('should not capture or throw when %s', (_, makeEvent) => {
      // the throwing-target case warns once; setup.ts turns an unhandled console.warn into a failure
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const mockPostHog = { autocapture: vi.fn() } as any
      expect(() => autocaptureFromTouchEvent(makeEvent(), mockPostHog)).not.toThrow()
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(0)
      warn.mockRestore()
    })

    it('should warn once when reading the target fiber throws', async () => {
      // fresh module: the warn-once flag is module state, already tripped by the cases above
      vi.resetModules()
      const { autocaptureFromTouchEvent: freshAutocapture } = await import('../src/autocapture')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const throwingEvent = (): any => ({
        target: new Proxy(
          {},
          {
            ownKeys: () => {
              throw new Error('boom')
            },
          }
        ),
        nativeEvent,
      })
      const mockPostHog = { autocapture: vi.fn() } as any

      freshAutocapture(throwingEvent(), mockPostHog)
      freshAutocapture(throwingEvent(), mockPostHog)

      expect(warn).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(0)
      warn.mockRestore()
    })

    it('should ignore an invalid event', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      autocaptureFromTouchEvent({ _targetInst: ignoreEvent, nativeEvent }, mockPostHog)
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(0)
    })

    it('should drop card numbers and SSNs from captured text, props and capture attributes', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: { children: '4111 1111 1111 1111' },
        return: {
          elementType: { name: 'CardRow' },
          memoizedProps: { children: 4111111111111111, testID: '5500-0000-0000-0004' },
          return: {
            elementType: { name: 'TouchableOpacity' },
            memoizedProps: {
              accessibilityLabel: '078-05-1120',
              'data-ph-capture-attribute-card': '4111111111111111',
              'data-ph-capture-attribute-plan': 'pro',
            },
            return: null,
          },
        },
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const [, elements, properties] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([{ tag_name: 'Text' }, { tag_name: 'CardRow' }, { tag_name: 'TouchableOpacity' }])
      expect(properties).toEqual({ plan: 'pro', $touch_x: 1, $touch_y: 2 })
    })

    it('should remove a card number inside longer text and drop props that contain one', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: { children: 'Pay with 4111 1111 1111 1111 now' },
        return: {
          elementType: { name: 'Pressable' },
          memoizedProps: {
            accessibilityLabel: 'Card 4111-1111-1111-1111',
            // a UUID whose digit groups would also read as a Visa number
            testID: '41111111-1111-1111-1111-111111111111',
            'data-ph-capture-attribute-note': 'card 5500 0000 0000 0004',
          },
          return: null,
        },
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements, properties] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([
        { tag_name: 'Text', $el_text: 'Pay with now' },
        { tag_name: 'Pressable', attr__testID: '41111111-1111-1111-1111-111111111111' },
      ])
      expect(properties).toEqual({ $touch_x: 1, $touch_y: 2 })
    })

    it('should keep text and props that only contain some digits', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: { children: 'Card ending 1111', testID: 'order-12345' },
        return: {
          elementType: { name: 'Pressable' },
          memoizedProps: { accessibilityLabel: 'Pay $4,111.11', 'data-ph-capture-attribute-amount': '4111.11' },
          return: null,
        },
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements, properties] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([
        { tag_name: 'Text', $el_text: 'Card ending 1111', attr__testID: 'order-12345' },
        { tag_name: 'Pressable', attr__accessibilityLabel: 'Pay $4,111.11' },
      ])
      expect(properties).toEqual({ amount: '4111.11', $touch_x: 1, $touch_y: 2 })
    })

    it.each([
      ['an SSN word in text', 'My SSN 078-05-1120', 'My SSN'],
      ['a card number split over lines', 'Card\n4111\n1111\n1111\n1111', 'Card'],
      ['a card number on its own line inside text', 'Visa\n4111 1111 1111 1111\nexp 12/30', 'Visa\n\nexp 12/30'],
      ['digit groups that fail Luhn', 'ref 4111 1111 1111 1112', 'ref 4111 1111 1111 1112'],
      // 4 4842182 707795 85 and 4842182 707795 are both Visa numbers that pass Luhn
      ['overlapping card numbers', 'x 4 4842182 707795 85 y', 'x y'],
      ['text with nothing to remove, spacing kept', '  Hello   world ', '  Hello   world '],
      ['empty text', '', ''],
    ])('should clean captured text: %s', (_, children, expected) => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = { elementType: { name: 'Text' }, memoizedProps: { children }, return: null }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([{ tag_name: 'Text', $el_text: expected }])
    })

    it('should keep whole card-shaped values that fail Luhn while dropping Luhn-valid cards across any grouping', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: {
          children: 'Order 4479667352342682673',
          testID: '4111-1111-1111-1112',
          accessibilityLabel: '4479667352342682673',
          'data-ph-capture-attribute-ref': '4111111111111112',
          'data-ph-capture-attribute-many-groups': '41-11-11-11-11-11-11-11',
          'data-ph-capture-attribute-valid-19': '4479667352342682672',
        },
        return: {
          elementType: { name: 'Pressable' },
          memoizedProps: {
            testID: '41-11-11-11-11-11-11-11',
            accessibilityLabel: '4479-6673-5234-2682-672',
          },
          return: null,
        },
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements, properties] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([
        {
          tag_name: 'Text',
          $el_text: 'Order 4479667352342682673',
          attr__testID: '4111-1111-1111-1112',
          attr__accessibilityLabel: '4479667352342682673',
        },
        { tag_name: 'Pressable' },
      ])
      expect(properties).toEqual({ ref: '4111111111111112', $touch_x: 1, $touch_y: 2 })
    })

    it('should drop values too long to check', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const long = 'a'.repeat(100001)
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: { children: long, testID: long, 'data-ph-capture-attribute-note': long },
        return: null,
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements, properties] = mockPostHog.autocapture.mock.calls[0]
      expect(elements).toEqual([{ tag_name: 'Text' }])
      expect(properties).toEqual({ $touch_x: 1, $touch_y: 2 })
    })

    it('should keep the ph-label prop, which names the element', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      const targetInst = {
        elementType: { name: 'Text' },
        memoizedProps: { children: 'Buy' },
        return: {
          elementType: { name: 'Pressable' },
          memoizedProps: { 'ph-label': '123456789' },
          return: null,
        },
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      const [, elements] = mockPostHog.autocapture.mock.calls[0]
      expect(elements.map((el: any) => el.tag_name)).toEqual(['123456789', '123456789'])
    })

    it('should ignore a no-capture ancestor beyond maxElementsCaptured', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = {
        memoizedProps: { 'ph-no-capture': true },
        return: null,
      }

      for (let i = 0; i <= 20; i++) {
        targetInst = {
          elementType: { name: `View${i}` },
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).not.toHaveBeenCalled()
    })

    it('should still cap the emitted elements at maxElementsCaptured', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = null

      for (let i = 0; i < 25; i++) {
        targetInst = {
          elementType: { name: `View${i}` },
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture.mock.calls[0][1]).toHaveLength(20)
    })

    it('should fall back to the default cap when maxElementsCaptured is not a number', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = null

      for (let i = 0; i < 25; i++) {
        targetInst = {
          elementType: { name: `View${i}` },
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog, {
        maxElementsCaptured: NaN,
      })

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      expect(mockPostHog.autocapture.mock.calls[0][1]).toHaveLength(20)
    })

    it('should still capture on an ordinarily deep component tree', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = null

      // autocapture-event.json is already 129 fibers deep for one trivial screen
      for (let i = 0; i < 400; i++) {
        targetInst = {
          elementType: { name: `View${i}` },
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it('should still capture at exactly the traversal bound', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = null

      for (let i = 0; i < maxAncestorsTraversed; i++) {
        targetInst = {
          elementType: { name: `View${i}` },
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
    })

    it('should fail closed when the ancestor chain exceeds the traversal bound', () => {
      const mockPostHog = { autocapture: vi.fn() } as any
      let targetInst: any = null

      for (let i = 0; i <= maxAncestorsTraversed; i++) {
        targetInst = {
          elementType: i % 10 === 0 ? { name: `View${i}` } : {},
          memoizedProps: {},
          return: targetInst,
        }
      }

      autocaptureFromTouchEvent({ _targetInst: targetInst, nativeEvent }, mockPostHog)

      expect(mockPostHog.autocapture).not.toHaveBeenCalled()
    })

    it('should handle animated styles without errors', () => {
      const mockPostHog = { autocapture: vi.fn() } as any

      // Mock a Reanimated animated style
      const animatedStyle = {
        _isReanimatedSharedValue: true,
        _value: { opacity: 1 },
        __reanimatedHostObjectRef: {},
      }

      const eventWithAnimatedStyle = {
        _targetInst: {
          elementType: { name: 'TouchableOpacity' },
          memoizedProps: {
            style: animatedStyle,
            children: 'Test Button',
          },
          return: null,
        },
        nativeEvent,
      }

      // Should not throw error when processing animated styles
      expect(() => {
        autocaptureFromTouchEvent(eventWithAnimatedStyle, mockPostHog)
      }).not.toThrow()

      // Should still capture the event, just with empty style
      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const capturedElement = mockPostHog.autocapture.mock.calls[0][1][0]
      expect(capturedElement.attr__style).toBe('')
      expect(capturedElement.$el_text).toBe('Test Button')
    })

    it.each([
      ['string', 'the target'],
      ['number', 0],
      ['boolean', false],
    ] as const)('should capture %s data-ph-capture-attribute values', (_type, value) => {
      const mockPostHog = { autocapture: vi.fn() } as any

      const eventWithCaptureAttributes = {
        _targetInst: {
          elementType: { name: 'Text' },
          memoizedProps: {
            children: 'Tap me',
            'data-ph-capture-attribute-target-augment': value,
          },
          return: null,
        },
        nativeEvent,
      }

      autocaptureFromTouchEvent(eventWithCaptureAttributes, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const capturedProperties = mockPostHog.autocapture.mock.calls[0][2]
      expect(capturedProperties).toMatchObject({
        $touch_x: 1,
        $touch_y: 2,
        'target-augment': value,
      })
    })

    it.each([
      ['empty string value', 'data-ph-capture-attribute-empty-value', '', 'empty-value'],
      ['empty attribute suffix', 'data-ph-capture-attribute-', 'empty suffix', ''],
      ['object value', 'data-ph-capture-attribute-object-value', { value: 'object' }, 'object-value'],
    ] as const)('should ignore data-ph-capture-attribute props with %s', (_case, key, value, propertyKey) => {
      const mockPostHog = { autocapture: vi.fn() } as any

      const eventWithCaptureAttributes = {
        _targetInst: {
          elementType: { name: 'Text' },
          memoizedProps: {
            children: 'Tap me',
            [key]: value,
          },
          return: null,
        },
        nativeEvent,
      }

      autocaptureFromTouchEvent(eventWithCaptureAttributes, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const capturedProperties = mockPostHog.autocapture.mock.calls[0][2]
      if (propertyKey) {
        expect(capturedProperties).not.toHaveProperty(propertyKey)
      } else {
        expect(Object.prototype.hasOwnProperty.call(capturedProperties, '')).toBe(false)
      }
    })

    it('should capture data-ph-capture-attribute props from ignored labels', () => {
      const mockPostHog = { autocapture: vi.fn() } as any

      const eventWithCaptureAttributes = {
        _targetInst: {
          elementType: { name: 'Text' },
          memoizedProps: {
            children: 'Tap me',
            testID: 'target-id',
            'data-ph-capture-attribute-target-augment': 'the target',
          },
          return: {
            elementType: { name: 'View' },
            memoizedProps: {
              testID: 'parent-id',
              'data-ph-capture-attribute-parent-augment': 'the parent',
            },
            return: null,
          },
        },
        nativeEvent,
      }

      autocaptureFromTouchEvent(eventWithCaptureAttributes, mockPostHog, { ignoreLabels: ['View'] })

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const capturedElements = mockPostHog.autocapture.mock.calls[0][1]
      const capturedProperties = mockPostHog.autocapture.mock.calls[0][2]
      expect(capturedElements).toHaveLength(1)
      expect(capturedElements[0].attr__testID).toBe('target-id')
      expect(capturedProperties).toMatchObject({
        $touch_x: 1,
        $touch_y: 2,
        'target-augment': 'the target',
        'parent-augment': 'the parent',
      })
    })

    it('should handle mixed animated and regular styles', () => {
      const mockPostHog = { autocapture: vi.fn() } as any

      const mixedStyle = [
        { backgroundColor: 'red', padding: 10 },
        {
          opacity: {
            _isReanimatedSharedValue: true,
            _value: 1,
          },
        },
      ]

      const eventWithMixedStyle = {
        _targetInst: {
          elementType: { name: 'View' },
          memoizedProps: {
            style: mixedStyle,
            testID: 'test-view',
          },
          return: null,
        },
        nativeEvent,
      }

      autocaptureFromTouchEvent(eventWithMixedStyle, mockPostHog)

      expect(mockPostHog.autocapture).toHaveBeenCalledTimes(1)
      const capturedElement = mockPostHog.autocapture.mock.calls[0][1][0]
      // Should capture regular styles but skip animated values
      expect(capturedElement.attr__style).toContain('backgroundColor:red')
      expect(capturedElement.attr__style).toContain('padding:10')
      expect(capturedElement.attr__style).not.toContain('opacity')
    })
  })
})
