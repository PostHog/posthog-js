/**
 * @vitest-environment jsdom
 */
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import snapshot, {
  _isBlockedElement,
  classMatchesRegex,
  DEFAULT_MAX_DEPTH,
  transformAttribute,
  wasMaxDepthReached,
  resetMaxDepthState,
  resetStylesheetLoadTracking,
  serializeNodeWithId,
  onceLinkStylesheetUpToDate,
  needMaskingText,
} from '../src/snapshot';
import { elementNode, serializedNodeWithId, NodeType } from '../src/types';
import { Mirror, absolutifyURLs } from '../src/utils';

const serializeNode = (node: Node): serializedNodeWithId | null => {
  return serializeNodeWithId(node, {
    doc: document,
    mirror: new Mirror(),
    blockClass: 'blockblock',
    blockSelector: null,
    maskTextClass: 'maskmask',
    maskTextSelector: null,
    skipChild: false,
    inlineStylesheet: true,
    maskTextFn: undefined,
    maskInputFn: undefined,
    slimDOMOptions: {},
  });
};

describe('iframe load listener cleanup', () => {
  it('should not throw when iframe removeEventListener is missing', () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const mirror = new Mirror();
    let disposer: (() => void) | undefined;

    serializeNodeWithId(iframe, {
      doc: document,
      mirror,
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      onIframeListenerRegistered: (_iframeNode, iframeDisposer) => {
        disposer = iframeDisposer;
      },
    });

    Object.defineProperty(iframe, 'removeEventListener', {
      configurable: true,
      value: undefined,
    });

    expect(disposer).toBeDefined();
    expect(() => disposer?.()).not.toThrow();

    document.body.removeChild(iframe);
  });
});

describe('absolute url to stylesheet', () => {
  const href = 'http://localhost/css/style.css';

  it('can handle relative path', () => {
    expect(absolutifyURLs('url(a.jpg)', href)).toEqual(
      `url(http://localhost/css/a.jpg)`,
    );
  });

  it('can handle same level path', () => {
    expect(absolutifyURLs('url("./a.jpg")', href)).toEqual(
      `url("http://localhost/css/a.jpg")`,
    );
  });

  it('can handle parent level path', () => {
    expect(absolutifyURLs('url("../a.jpg")', href)).toEqual(
      `url("http://localhost/a.jpg")`,
    );
  });

  it.each([
    ['https://example.com/sign-in', '../images/a.jpg'],
    ['https://example.com/sign-in', '../../images/a.jpg'],
    ['https://example.com/', '../images/a.jpg'],
    ['https://example.com', '../images/a.jpg'],
    ['https://example.com', 'images/a.jpg'],
    ['https://example.com/app/sign-in', '../../../images/a.jpg'],
  ])(
    'keeps the host when the path climbs above the site root (%s, %s)',
    (base, path) => {
      expect(absolutifyURLs(`url("${path}")`, base)).toBe(
        `url("https://example.com/images/a.jpg")`,
      );
    },
  );

  it.each([
    ['about:blank', 'a.jpg', 'a.jpg'],
    ['about:blank', '../a.jpg', 'a.jpg'],
    ['css/style.css', '../../a.jpg', 'a.jpg'],
  ])(
    'resolves against a base without a host as before (%s, %s)',
    (base, path, expected) => {
      expect(absolutifyURLs(`url(${path})`, base)).toBe(`url(${expected})`);
    },
  );

  it.each([
    ['https://example.com/app/sign-in?layout=/wide/light', 'a.jpg'],
    ['https://example.com/app/sign-in?layout=/wide/light', './a.jpg'],
    ['https://example.com/app/x/sign-in?layout=/wide/light', '../a.jpg'],
    ['https://example.com/app/sign-in?layout=/wide#/tab/one', 'a.jpg'],
  ])('ignores slashes in the base query (%s, %s)', (base, path) => {
    expect(absolutifyURLs(`url(${path})`, base)).toBe(
      `url(https://example.com/app/a.jpg)`,
    );
  });

  it('keeps the host of an inline style URL that climbs above the site root', () => {
    const dom = new JSDOM('', { url: 'https://example.com/sign-in' });
    try {
      expect(
        transformAttribute(
          dom.window.document,
          'div',
          'style',
          'background-image: url("../images/login/a.jpg")',
        ),
      ).toBe('background-image: url("https://example.com/images/login/a.jpg")');
    } finally {
      dom.window.close();
    }
  });

  it.each(['', "'", '"'])(
    'preserves fragment path segments and ignores the base fragment (quote: %s)',
    (quote) => {
      expect(
        absolutifyURLs(
          `url(${quote}../icons.svg#icons/../check${quote})`,
          href + '#route/details',
        ),
      ).toBe(`url(${quote}http://localhost/icons.svg#icons/../check${quote})`);
    },
  );

  it('preserves fragments in inline style URLs', () => {
    const dom = new JSDOM('', {
      url: 'https://example.com/app/page#/settings/profile',
    });
    try {
      expect(
        transformAttribute(
          dom.window.document,
          'div',
          'style',
          'background-image: url(./icons.svg#icons/../check)',
        ),
      ).toBe(
        'background-image: url(https://example.com/app/icons.svg#icons/../check)',
      );
    } finally {
      dom.window.close();
    }
  });

  it('can handle absolute path', () => {
    expect(absolutifyURLs('url("/a.jpg")', href)).toEqual(
      `url("http://localhost/a.jpg")`,
    );
  });

  it('can handle external path', () => {
    expect(absolutifyURLs('url("http://localhost/a.jpg")', href)).toEqual(
      `url("http://localhost/a.jpg")`,
    );
  });

  it('can handle single quote path', () => {
    expect(absolutifyURLs(`url('./a.jpg')`, href)).toEqual(
      `url('http://localhost/css/a.jpg')`,
    );
  });

  it('can handle no quote path', () => {
    expect(absolutifyURLs('url(./a.jpg)', href)).toEqual(
      `url(http://localhost/css/a.jpg)`,
    );
  });

  it('can handle multiple no quote paths', () => {
    expect(
      absolutifyURLs(
        'background-image: url(images/b.jpg);background: #aabbcc url(images/a.jpg) 50% 50% repeat;',
        href,
      ),
    ).toEqual(
      `background-image: url(http://localhost/css/images/b.jpg);` +
        `background: #aabbcc url(http://localhost/css/images/a.jpg) 50% 50% repeat;`,
    );
  });

  it('can handle data url image', () => {
    expect(absolutifyURLs('url(data:image/gif;base64,ABC)', href)).toEqual(
      'url(data:image/gif;base64,ABC)',
    );
    expect(
      absolutifyURLs(
        'url(data:application/font-woff;base64,d09GMgABAAAAAAm)',
        href,
      ),
    ).toEqual('url(data:application/font-woff;base64,d09GMgABAAAAAAm)');
  });

  it('preserves quotes around inline svgs with spaces', () => {
    expect(
      absolutifyURLs(
        "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'%3E%3Cpath fill='%2328a745' d='M3'/%3E%3C/svg%3E\")",
        href,
      ),
    ).toEqual(
      "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'%3E%3Cpath fill='%2328a745' d='M3'/%3E%3C/svg%3E\")",
    );
    expect(
      absolutifyURLs(
        'url(\'data:image/svg+xml;utf8,<svg width="28" height="32" viewBox="0 0 28 32" xmlns="http://www.w3.org/2000/svg"><path d="M27 14C28" fill="white"/></svg>\')',
        href,
      ),
    ).toEqual(
      'url(\'data:image/svg+xml;utf8,<svg width="28" height="32" viewBox="0 0 28 32" xmlns="http://www.w3.org/2000/svg"><path d="M27 14C28" fill="white"/></svg>\')',
    );
    expect(
      absolutifyURLs(
        'url("data:image/svg+xml;utf8,<svg width="28" height="32" viewBox="0 0 28 32" xmlns="http://www.w3.org/2000/svg"><path d="M27 14C28" fill="white"/></svg>")',
        href,
      ),
    ).toEqual(
      'url("data:image/svg+xml;utf8,<svg width="28" height="32" viewBox="0 0 28 32" xmlns="http://www.w3.org/2000/svg"><path d="M27 14C28" fill="white"/></svg>")',
    );
  });
  it('can handle empty path', () => {
    expect(absolutifyURLs(`url('')`, href)).toEqual(`url('')`);
  });

  it.each(
    [
      { kind: 'a fragment-only reference', url: '#filter' },
      {
        kind: 'a blob url',
        url: 'blob:http://localhost/0d2e6c0c-5b1f-4a39-9d3f-2b5a1b8b7c11',
      },
      {
        kind: 'an uppercase blob url',
        url: 'BLOB:http://localhost/0d2e6c0c-5b1f-4a39-9d3f-2b5a1b8b7c11',
      },
    ].flatMap((urlCase) =>
      ['', "'", '"'].flatMap((quote) =>
        ['', ' '].map((padding) => ({ ...urlCase, quote, padding })),
      ),
    ),
  )(
    'does not resolve $kind against the stylesheet (quote: "$quote", padding: "$padding")',
    ({ url, quote, padding }) => {
      const cssText = `fill: url(${quote}${padding}${url}${padding}${quote});`;
      expect(absolutifyURLs(cssText, href)).toEqual(
        `fill: url(${quote}${url}${quote});`,
      );
    },
  );

  it.each([
    { kind: 'a relative path', url: './a.jpg' },
    { kind: 'an absolute path', url: '/css/a.jpg' },
    { kind: 'an external url', url: 'http://localhost/css/a.jpg' },
  ])('ignores whitespace around $kind', ({ url }) => {
    expect(absolutifyURLs(`url( ${url} )`, href)).toEqual(
      'url(http://localhost/css/a.jpg)',
    );
  });
});

describe('isBlockedElement()', () => {
  const subject = (html: string, opt: any = {}) =>
    _isBlockedElement(render(html), 'rr-block', opt.blockSelector);

  const render = (html: string): HTMLElement =>
    JSDOM.fragment(html).querySelector('div')!;

  it('can handle empty elements', () => {
    expect(subject('<div />')).toEqual(false);
  });

  it('blocks prohibited className', () => {
    expect(subject('<div class="foo rr-block bar" />')).toEqual(true);
  });

  it('does not block random data selector', () => {
    expect(subject('<div data-rr-block />')).toEqual(false);
  });

  it('blocks blocked selector', () => {
    expect(
      subject('<div data-rr-block />', { blockSelector: '[data-rr-block]' }),
    ).toEqual(true);
  });
});

describe('style elements', () => {
  const render = (html: string): HTMLStyleElement => {
    document.write(html);
    return document.querySelector('style')!;
  };

  it('should serialize all rules of stylesheet when the sheet has a single child node', () => {
    const styleEl = render(`<style>body { color: red; }</style>`);
    styleEl.sheet?.insertRule('section { color: blue; }');
    expect(serializeNode(styleEl.childNodes[0])).toMatchObject({
      isStyle: true,
      rootId: undefined,
      textContent: 'section {color: blue;}body {color: red;}',
      type: 3,
    });
  });

  it('should serialize individual text nodes on stylesheets with multiple child nodes', () => {
    const styleEl = render(`<style>body { color: red; }</style>`);
    styleEl.append(document.createTextNode('section { color: blue; }'));
    expect(serializeNode(styleEl.childNodes[1])).toMatchObject({
      isStyle: true,
      rootId: undefined,
      textContent: 'section { color: blue; }',
      type: 3,
    });
  });

  it('keeps original textContent when CSSOM emits empty longhands from var() shorthand', () => {
    // Real browsers serialize `padding: var(--p); padding-bottom: var(--pb)`
    // as `padding-top: ; padding-right: ; padding-left: ; padding-bottom: var(--pb)`.
    // jsdom does not reproduce this, so simulate the corruption by mocking cssText.
    const original =
      '.card { padding: var(--p); padding-bottom: var(--pb); color: red; }';
    const styleEl = render(`<style>${original}</style>`);
    const rule = styleEl.sheet!.cssRules[0];
    Object.defineProperty(rule, 'cssText', {
      configurable: true,
      get: () =>
        '.card { padding-top: ; padding-right: ; padding-left: ; padding-bottom: var(--pb); color: red; }',
    });
    expect(serializeNode(styleEl.childNodes[0])).toMatchObject({
      isStyle: true,
      rootId: undefined,
      textContent: original,
      type: 3,
    });
  });
});

describe('scrollTop/scrollLeft', () => {
  const render = (html: string): HTMLDivElement => {
    document.write(html);
    return document.querySelector('div')!;
  };

  it('should serialize scroll positions', () => {
    const el = render(`<div stylel='overflow: auto; width: 1px; height: 1px;'>
      Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.
    </div>`);
    el.scrollTop = 10;
    el.scrollLeft = 20;
    expect(serializeNode(el)).toMatchObject({
      attributes: {
        rr_scrollTop: 10,
        rr_scrollLeft: 20,
      },
    });
  });

  // Reading a scroll position inside content the browser skips rendering
  // (`content-visibility: auto` off screen) forces the layout of that content
  it('should not read scroll positions of content the browser skips rendering', () => {
    const el = render(`<div>Lorem ipsum</div>`);
    const checkVisibility = vi.fn(() => false);
    const scrollTop = vi.fn(() => 10);
    const scrollLeft = vi.fn(() => 20);
    Object.defineProperty(el, 'checkVisibility', { value: checkVisibility });
    Object.defineProperty(el, 'scrollTop', { get: scrollTop });
    Object.defineProperty(el, 'scrollLeft', { get: scrollLeft });

    const serialized = serializeNode(el) as elementNode;

    expect(checkVisibility).toHaveBeenCalledWith({
      contentVisibilityAuto: true,
    });
    expect(scrollTop).not.toHaveBeenCalled();
    expect(scrollLeft).not.toHaveBeenCalled();
    expect(serialized.attributes).not.toHaveProperty('rr_scrollTop');
    expect(serialized.attributes).not.toHaveProperty('rr_scrollLeft');
  });

  it('should serialize scroll positions of rendered content', () => {
    const el = render(`<div>Lorem ipsum</div>`);
    Object.defineProperty(el, 'checkVisibility', { value: () => true });
    el.scrollTop = 10;
    el.scrollLeft = 20;

    expect(serializeNode(el)).toMatchObject({
      attributes: {
        rr_scrollTop: 10,
        rr_scrollLeft: 20,
      },
    });
  });
});

describe('CDATA text content', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const createCDATA = (masked = false) => {
    const xml = document.implementation.createDocument(null, 'root');
    const node = xml.createCDATASection('private <value>');
    const parent = document.createElement('div');
    if (masked) parent.className = 'maskmask';
    parent.appendChild(node);
    document.body.appendChild(parent);
    return node;
  };

  it('preserves CDATA content as a text record for older readers', () => {
    expect(serializeNode(createCDATA())).toMatchObject({
      type: NodeType.Text,
      textContent: 'private <value>',
    });
  });

  it('applies the existing text masking rules to CDATA', () => {
    expect(serializeNode(createCDATA(true))).toMatchObject({
      type: NodeType.Text,
      textContent: '******* *******',
    });
  });

  it('keeps imported SVG CDATA script source out of snapshots', () => {
    const svg = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><script type="application/json">' +
        '<![CDATA[{"email":"cdata-private@example.invalid"}]]></script></svg>',
      'image/svg+xml',
    );
    const imported = svg.documentElement;
    document.body.appendChild(imported);
    expect(imported.querySelector('script')!.firstChild!.nodeType).toBe(
      Node.CDATA_SECTION_NODE,
    );
    expect(
      JSON.stringify(snapshot(document, { slimDOM: false })),
    ).not.toContain('cdata-private@example.invalid');
  });

  it.each(['HTML', 'SVG'])('suppresses %s script text and CDATA', (type) => {
    const xml = document.implementation.createDocument(null, 'root');
    const script =
      type === 'HTML'
        ? document.createElement('script')
        : document.createElementNS('http://www.w3.org/2000/svg', 'script');
    script.setAttribute('type', 'application/json');
    script.append(
      document.createTextNode('private text'),
      xml.createCDATASection('private CDATA'),
    );
    document.body.appendChild(script);

    expect(snapshot(script, { slimDOM: false })).toMatchObject({
      childNodes: [
        { type: NodeType.Text, textContent: 'SCRIPT_PLACEHOLDER' },
        { type: NodeType.Text, textContent: 'SCRIPT_PLACEHOLDER' },
      ],
    });
    expect(snapshot(script, { slimDOM: { script: true } })).toBeNull();
  });

  it('masks and blocks imported SVG CDATA', () => {
    const svg = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><text>' +
        '<![CDATA[private <value>]]></text></svg>',
      'image/svg+xml',
    ).documentElement;
    document.body.appendChild(svg);
    svg.setAttribute('class', 'rr-mask');
    expect(snapshot(svg)).toMatchObject({
      childNodes: [{ childNodes: [{ textContent: '******* *******' }] }],
    });
    expect(snapshot(svg, { maskTextFn: () => 'hidden' })).toMatchObject({
      childNodes: [{ childNodes: [{ textContent: 'hidden' }] }],
    });
    svg.setAttribute('class', 'rr-block');
    expect(snapshot(svg)).toMatchObject({ childNodes: [] });
  });
});

describe('form', () => {
  const render = (html: string): HTMLTextAreaElement => {
    document.write(html);
    return document.querySelector('textarea')!;
  };

  it('should record textarea values once', () => {
    const el = render(`<textarea>Lorem ipsum</textarea>`);
    const sel = serializeNode(el) as elementNode;

    // we serialize according to where the DOM stores the value, not how
    // the HTML stores it (this is so that maskInputValue can work over
    // inputs/textareas/selects in a uniform way)
    expect(sel).toMatchObject({
      attributes: {
        value: 'Lorem ipsum',
      },
    });
    expect(sel?.childNodes).toEqual([]); // shouldn't be stored in childNodes while in transit
  });
});

describe('stateful class matching', () => {
  for (const frozen of [false, true]) {
    it.each(['g', 'y', 'gy'])(
      `matches every blocked sibling without changing lastIndex (frozen=${frozen}, %s)`,
      (flags) => {
        document.body.innerHTML =
          '<div class="rr-block">First</div><div class="rr-block">Second</div>';
        const regex = new RegExp('^rr-block$', flags);
        regex.lastIndex = 3;
        if (frozen) Object.freeze(regex);
        for (const element of Array.from(document.body.children)) {
          expect(_isBlockedElement(element, regex, null)).toBe(true);
          expect(classMatchesRegex(element.firstChild, regex, true)).toBe(true);
          expect(regex.lastIndex).toBe(3);
        }
      },
    );
  }

  it.each(['g', 'y'])('masks text in every matching sibling (%s)', (flags) => {
    document.body.innerHTML =
      '<div class="rr-mask">first-text-secret</div>' +
      '<div class="rr-mask">second-text-secret</div>';
    const result = snapshot(document, {
      maskTextClass: new RegExp('^rr-mask$', flags),
    });
    expect(JSON.stringify(result)).not.toContain('text-secret');
  });
});

describe('select snapshot values', () => {
  it.each([
    'empty select',
    'empty option',
    'no selection',
    'blocked selection',
  ])('does not call a custom masker for an empty value (%s)', (selection) => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML =
      '<select value="stale-empty-secret">' +
      (selection === 'empty select'
        ? ''
        : '<option value="" selected>Empty</option>' +
          '<option class="rr-block" value="blocked-empty-secret">Hidden</option>') +
      '</select>';
    const select = doc.querySelector('select')!;
    if (selection === 'no selection') select.selectedIndex = -1;
    if (selection === 'blocked selection') select.selectedIndex = 1;
    const maskInputFn = vi.fn((text: string) => `masked:${text}`);
    const mirror = new Mirror();
    const result = snapshot(doc, {
      mirror,
      maskAllInputs: { select: true },
      maskInputFn,
    });
    expect(maskInputFn).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('empty-secret');
    expect(mirror.getMeta(select)).toMatchObject({ attributes: { value: '' } });
  });

  it.each(['blocked', 'empty option', 'no selection'])(
    'replaces a stale value attribute (%s)',
    (selection) => {
      document.body.innerHTML =
        '<select value="stale-selection-secret">' +
        '<option value="" selected>Empty</option>' +
        '<option class="rr-block" value="blocked-selection-secret">Hidden</option></select>';
      const select = document.querySelector('select')!;
      select.selectedIndex =
        selection === 'blocked' ? 1 : selection === 'no selection' ? -1 : 0;
      const result = snapshot(select, { maskAllInputs: false }) as elementNode;
      expect(result.attributes.value).toBe('');
      expect(JSON.stringify(result)).not.toContain('selection-secret');
    },
  );

  it('filters blocked selections before calling the input masker', () => {
    document.body.innerHTML =
      '<select multiple><option class="rr-block" value="blocked-selection-secret" selected>Hidden</option>' +
      '<option value="public" selected>Public</option></select>';
    const select = document.querySelector('select')!;
    const maskInputFn = vi.fn((value: string) => `masked:${value}`);
    const result = snapshot(select, {
      maskAllInputs: { select: true },
      maskInputFn,
    }) as elementNode;
    expect(maskInputFn).toHaveBeenCalledWith('public', select);
    expect(result.attributes.value).toBe('masked:public');
    expect(JSON.stringify(result)).not.toContain('blocked-selection-secret');
  });

  it('preserves non-form SVG elements named select', () => {
    document.body.innerHTML = '<svg><select value="svg-value" /></svg>';
    const result = snapshot(document.querySelector('select')!) as elementNode;
    expect(result.attributes.value).toBe('svg-value');
  });
});

describe('attribute masking', () => {
  type AttributeMaskingOptions = {
    maskAllElementAttributes?: boolean;
    newlyAddedElement?: boolean;
    maskAttributeFn?: (
      name: string,
      value: string,
      element: Element,
    ) => string;
  };

  const serializeElement = (
    el: Element,
    opts: AttributeMaskingOptions,
  ): elementNode =>
    serializeNodeWithId(el, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      ...opts,
    }) as elementNode;

  const serializeWith = (
    html: string,
    selector: string,
    opts: AttributeMaskingOptions,
  ): elementNode => {
    document.write(html);
    return serializeElement(document.querySelector(selector)!, opts);
  };

  it('leaves attributes untouched by default', () => {
    const sn = serializeWith(
      `<div id="d1" class="c1" aria-label="Jane Doe" title="secret"></div>`,
      'div',
      {},
    );
    expect(sn.attributes['aria-label']).toBe('Jane Doe');
    expect(sn.attributes.title).toBe('secret');
  });

  it('maskAllElementAttributes masks PII-bearing rendering and form attributes', () => {
    const sn = serializeWith(
      `<input id="user@example.com" class="account-user@example.com" style="--user: user@example.com" src="/avatar/user@example.com" value="user@example.com" type="text" rr_width="user@example.com" />`,
      'input',
      { maskAllElementAttributes: true },
    );
    for (const name of [
      'id',
      'class',
      'style',
      'src',
      'value',
      'type',
      'rr_width',
    ]) {
      expect(sn.attributes[name]).toMatch(/^\*+$/);
    }
    expect(Object.values(sn.attributes).join(' ')).not.toContain(
      'user@example.com',
    );
  });

  it('masks the synthesized live input value after form serialization', () => {
    document.write(`<input value="stale" />`);
    const input = document.querySelector('input')!;
    input.value = 'alice@example.com';
    const maskAttributeFn = vi.fn((name: string, value: string) =>
      name === 'value' ? '[VALUE-MASKED]' : value,
    );
    const sn = serializeElement(input, { maskAttributeFn });
    expect(sn.attributes.value).toBe('[VALUE-MASKED]');
    expect(maskAttributeFn).toHaveBeenCalledWith(
      'value',
      'alice@example.com',
      input,
    );
  });

  it.each([
    ['full snapshots', false],
    ['newly added nodes', true],
  ])(
    'masks source rr_open_mode on closed dialogs in %s',
    (_path, newlyAddedElement) => {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('rr_open_mode', 'alice@example.com');

      const sn = serializeElement(dialog, {
        maskAllElementAttributes: true,
        newlyAddedElement,
      });

      expect(sn.attributes.rr_open_mode).toMatch(/^\*+$/);
      expect(sn.attributes.rr_open_mode).not.toContain('alice@example.com');
    },
  );

  it.each([
    ['modal', 'full snapshots', false],
    ['non-modal', 'full snapshots', false],
    ['modal', 'newly added nodes', true],
    ['non-modal', 'newly added nodes', true],
  ] as const)(
    'preserves generated %s dialog mode in %s',
    (openMode, _path, newlyAddedElement) => {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');
      dialog.setAttribute('rr_open_mode', 'alice@example.com');
      vi.spyOn(dialog, 'matches').mockReturnValue(openMode === 'modal');

      const sn = serializeElement(dialog, {
        maskAllElementAttributes: true,
        newlyAddedElement,
      });

      expect(sn.attributes.rr_open_mode).toBe(openMode);
    },
  );

  it('ignores maskAttributeFn when maskAllElementAttributes is set', () => {
    const maskAttributeFn = vi.fn((name: string, value: string) =>
      name === 'aria-label' ? 'REDACTED' : value,
    );
    const sn = serializeWith(
      `<div aria-label="Jane Doe" title="visible"></div>`,
      'div',
      { maskAllElementAttributes: true, maskAttributeFn },
    );
    // the options are mutually exclusive and the coarse one fails closed, so
    // the callback cannot unmask what maskAllElementAttributes hides
    expect(sn.attributes['aria-label']).toMatch(/^\*+$/);
    expect(sn.attributes.title).toMatch(/^\*+$/);
    expect(maskAttributeFn).not.toHaveBeenCalled();
  });

  it('passes SVG and namespaced attributes with an Element to the callback', () => {
    const sn = serializeWith(
      `<svg><use xlink:href="/sprites.svg#user@example.com" data-owner="user@example.com"></use></svg>`,
      'use',
      {
        maskAttributeFn: (name, _value, element) =>
          `[${element.namespaceURI}:${name}]`,
      },
    );
    expect(sn.attributes['xlink:href']).toBe(
      '[http://www.w3.org/2000/svg:xlink:href]',
    );
    expect(sn.attributes['data-owner']).toBe(
      '[http://www.w3.org/2000/svg:data-owner]',
    );
  });

  it('masks an inaccessible iframe source under its final rr_src key', () => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('src', '/frame?email=alice@example.com');
    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      value: null,
    });
    const maskAttributeFn = vi.fn((name: string) => `[${name}-MASKED]`);
    const sn = serializeElement(iframe, { maskAttributeFn });
    expect(sn.attributes.src).toBeUndefined();
    expect(sn.attributes.rr_src).toBe('[rr_src-MASKED]');
    expect(maskAttributeFn).toHaveBeenCalledWith(
      'rr_src',
      expect.stringContaining('alice@example.com'),
      iframe,
    );
    expect(maskAttributeFn).not.toHaveBeenCalledWith(
      'src',
      expect.anything(),
      iframe,
    );
  });
});

describe('blocked elements with CSS transforms', () => {
  const renderWithStyle = (html: string, styles: string): HTMLElement => {
    const styleEl = document.createElement('style');
    styleEl.textContent = styles;
    document.head.appendChild(styleEl);
    document.write(html);
    return document.querySelector('div')!;
  };

  it('should capture position for blocked element with translate transform', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="transform: translate(100px, 50px); width: 200px; height: 100px;">Blocked content</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_width).toBeDefined();
    expect(sn?.attributes?.rr_height).toBeDefined();
    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();

    // The position should reflect the transformed position
    expect(sn?.attributes?.class).toBe('blockblock');
  });

  it('should capture position for blocked element with scale and translate', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="transform: translate(50px, 75px) scale(1.5); width: 100px; height: 100px;">Blocked content</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_width).toBeDefined();
    expect(sn?.attributes?.rr_height).toBeDefined();
    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();
  });

  it('should capture position for blocked element with rotate transform', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="transform: rotate(45deg) translate(100px, 100px); width: 150px; height: 150px;">Blocked content</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_width).toBeDefined();
    expect(sn?.attributes?.rr_height).toBeDefined();
    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();
  });

  it('should capture position for blocked element with matrix transform', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="transform: matrix(1, 0, 0, 1, 100, 200); width: 80px; height: 60px;">Blocked content</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_width).toBeDefined();
    expect(sn?.attributes?.rr_height).toBeDefined();
    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();
  });

  it('should capture position for absolutely positioned element', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="position: absolute; left: 100px; top: 500px; width: 100px; height: 100px;">Blocked content</div>`,
      'body { height: 3000px; }',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();

    // Position should be captured from getBoundingClientRect
    const left = parseFloat(
      (sn?.attributes?.rr_left as string).replace('px', ''),
    );
    const top = parseFloat(
      (sn?.attributes?.rr_top as string).replace('px', ''),
    );

    // The recorded position should match the element's position
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
  });

  it('should preserve class attribute for blocked elements', () => {
    const el = renderWithStyle(
      `<div class="blockblock my-custom-class another-class" style="transform: translate(10px, 20px); width: 50px; height: 50px;">Blocked</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    // Only the blockClass should be preserved in attributes
    expect(sn?.attributes?.class).toBe(
      'blockblock my-custom-class another-class',
    );
  });

  it('should handle blocked element with explicit position', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="position: absolute; left: 50px; top: 30px; width: 100px; height: 100px;">Blocked</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_left).toBeDefined();
    expect(sn?.attributes?.rr_top).toBeDefined();

    const left = parseFloat(
      (sn?.attributes?.rr_left as string).replace('px', ''),
    );
    const top = parseFloat(
      (sn?.attributes?.rr_top as string).replace('px', ''),
    );

    // Positions should be captured correctly
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
  });

  it('captures rr_position=static for in-flow blocked elements and omits rr_transform', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="width: 100px; height: 50px;">In-flow blocked</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_position).toBe('static');
    // No transform was set, so rr_transform should not be serialized.
    expect(sn?.attributes?.rr_transform).toBeUndefined();
  });

  it('captures rr_transform for blocked elements that have a CSS transform', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="transform: translate(20px, 30px); width: 100px; height: 50px;">Transformed</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_position).toBe('static');
    expect(sn?.attributes?.rr_transform).toBeDefined();
    expect(sn?.attributes?.rr_transform).not.toBe('none');
  });

  it('captures rr_position for explicitly positioned blocked elements', () => {
    const el = renderWithStyle(
      `<div class="blockblock" style="position: relative; width: 100px; height: 50px;">Relative</div>`,
      '',
    );

    const sn = serializeNode(el) as elementNode;

    expect(sn?.attributes?.rr_position).toBe('relative');
  });

  it.each([
    { display: 'inline', shouldCapture: true },
    { display: 'inline-block', shouldCapture: true },
    { display: 'inline-flex', shouldCapture: true },
    { display: 'inline-grid', shouldCapture: true },
    { display: 'block', shouldCapture: false },
    { display: 'flex', shouldCapture: false },
  ])(
    'rr_display capture for display=$display (captured=$shouldCapture)',
    ({ display, shouldCapture }) => {
      // JSDOM's getComputedStyle doesn't infer the tag's default display, so set it explicitly.
      document.write(
        `<div><span class="blockblock" style="display: ${display};">x</span></div>`,
      );
      const el = document.querySelector('span.blockblock')! as HTMLElement;

      const sn = serializeNode(el) as elementNode;

      if (shouldCapture) {
        expect(sn?.attributes?.rr_display).toBe(display);
      } else {
        // Only inline-level displays need a rebuild override.
        expect(sn?.attributes?.rr_display).toBeUndefined();
      }
    },
  );
});

describe('jsdom snapshot', () => {
  const render = (html: string): Document => {
    document.write(html);
    return document;
  };

  it("doesn't rely on global browser objects", () => {
    // this test is incomplete in terms of coverage,
    // but the idea being that we are checking that all features use the
    // passed-in `doc` object rather than the global `document`
    // (which is only present in browsers)
    // in any case, supporting jsdom is not a primary goal

    const doc = render(`<!DOCTYPE html><p>Hello world</p><canvas></canvas>`);
    const sn = snapshot(doc, {
      // JSDOM Error: Not implemented: HTMLCanvasElement.prototype.toDataURL (without installing the canvas npm package)
      //recordCanvas: true,
    });
    expect(sn).toMatchObject({
      type: 0,
    });
  });
});

describe('canvas rr_dataURL with a configured canvas mask provider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const serializeCanvas = (
    canvas: HTMLCanvasElement,
    canvasMaskingConfigured: (() => boolean) | undefined,
  ): elementNode =>
    serializeNodeWithId(canvas, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      recordCanvas: true,
      canvasMaskingConfigured,
    }) as elementNode;

  const make2dCanvas = () => {
    const canvas = document.createElement('canvas');
    (canvas as { __context?: string }).__context = '2d';
    // a non-transparent pixel so is2DCanvasBlank sees a painted canvas
    const getImageData = vi.fn(() => ({
      data: new Uint8ClampedArray([255, 0, 0, 255]),
    }));
    const getContext = vi.fn(() => ({ getImageData }));
    canvas.getContext = getContext as unknown as typeof canvas.getContext;
    const toDataURL = vi.fn(() => 'data:image/webp;base64,pixels');
    canvas.toDataURL = toDataURL;
    return { canvas, getContext, toDataURL };
  };

  it('serializes an observed 2d canvas when no provider is configured', () => {
    const { canvas, toDataURL } = make2dCanvas();

    const sn = serializeCanvas(canvas, () => false);

    expect(sn.attributes.rr_dataURL).toBe('data:image/webp;base64,pixels');
    expect(toDataURL).toHaveBeenCalled();
  });

  it('never reads pixels from an observed 2d canvas when a provider is configured', () => {
    const { canvas, getContext, toDataURL } = make2dCanvas();

    const sn = serializeCanvas(canvas, () => true);

    expect(sn.attributes.rr_dataURL).toBeUndefined();
    expect(getContext).not.toHaveBeenCalled();
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('honors a provider that appears between two serializations', () => {
    let configured = false;
    const thunk = () => configured;

    const first = make2dCanvas();
    const firstSn = serializeCanvas(first.canvas, thunk);
    expect(firstSn.attributes.rr_dataURL).toBe('data:image/webp;base64,pixels');

    configured = true;
    const second = make2dCanvas();
    const secondSn = serializeCanvas(second.canvas, thunk);
    expect(secondSn.attributes.rr_dataURL).toBeUndefined();
    expect(second.toDataURL).not.toHaveBeenCalled();
  });

  it('serializes an unobserved-context canvas when no provider is configured', () => {
    // the blank comparison canvas created inside the serializer falls back to
    // this prototype stub (jsdom has no real toDataURL)
    const prototypeToDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/webp;base64,blank');
    const canvas = document.createElement('canvas');
    canvas.toDataURL = vi.fn(() => 'data:image/webp;base64,pixels');

    const sn = serializeCanvas(canvas, () => false);

    expect(sn.attributes.rr_dataURL).toBe('data:image/webp;base64,pixels');
    expect(prototypeToDataURL).toHaveBeenCalled();
  });

  it('never reads a canvas tagged as rendered by a worker', () => {
    // the recorder tags these in Firefox, where reading one can hang the page
    const prototypeToDataURL = vi.spyOn(
      HTMLCanvasElement.prototype,
      'toDataURL',
    );
    const canvas = document.createElement('canvas');
    (canvas as { __context?: string }).__context = 'offscreen';
    canvas.toDataURL = vi.fn(() => 'data:image/webp;base64,pixels');

    const sn = serializeCanvas(canvas, () => false);

    expect(sn.tagName).toBe('canvas');
    expect(sn.attributes.rr_dataURL).toBeUndefined();
    expect(canvas.toDataURL).not.toHaveBeenCalled();
    expect(prototypeToDataURL).not.toHaveBeenCalled();
  });

  it('serializes a tainted 2d canvas without its pixels instead of throwing', () => {
    // a cross-origin draw taints the canvas, and the browser then refuses both
    // the blank check and the read
    const canvas = document.createElement('canvas');
    (canvas as { __context?: string }).__context = '2d';
    const taint = () => {
      throw new DOMException('tainted canvas', 'SecurityError');
    };
    canvas.getContext = (() => ({
      getImageData: taint,
    })) as unknown as typeof canvas.getContext;
    canvas.toDataURL = taint;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const sn = serializeCanvas(canvas, () => false);

    // the node still serializes, so the full snapshot survives
    expect(sn.attributes.rr_dataURL).toBeUndefined();
    expect(sn.tagName).toBe('canvas');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('logs a non-SecurityError canvas failure every time instead of blaming taint', () => {
    // a different failure must still reach the console even after the tainted
    // warning has fired once for this module
    const canvas = document.createElement('canvas');
    canvas.toDataURL = () => {
      throw new TypeError('unrelated toDataURL failure');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    serializeCanvas(canvas, () => false);
    serializeCanvas(canvas, () => false);

    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0][0]).not.toMatch(/cross-origin/);
    expect(warn.mock.calls[0][1]).toBeInstanceOf(TypeError);
    warn.mockRestore();
  });

  it('serializes a tainted unobserved-context canvas without its pixels', () => {
    const canvas = document.createElement('canvas');
    canvas.toDataURL = () => {
      throw new DOMException('tainted canvas', 'SecurityError');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const sn = serializeCanvas(canvas, () => false);

    expect(sn.attributes.rr_dataURL).toBeUndefined();
    expect(sn.tagName).toBe('canvas');
    warn.mockRestore();
  });

  it('never reads pixels from an unobserved-context canvas when a provider is configured', () => {
    const prototypeToDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/webp;base64,blank');
    const canvas = document.createElement('canvas');
    const toDataURL = vi.fn(() => 'data:image/webp;base64,pixels');
    canvas.toDataURL = toDataURL;

    const sn = serializeCanvas(canvas, () => true);

    expect(sn.attributes.rr_dataURL).toBeUndefined();
    expect(toDataURL).not.toHaveBeenCalled();
    expect(prototypeToDataURL).not.toHaveBeenCalled();
  });
});

describe('text masking in shadow DOM', () => {
  it('masks shadow text under a masked host that has no light-DOM children', () => {
    const host = document.createElement('div');
    host.className = 'maskmask';
    host.attachShadow({ mode: 'open' }).innerHTML = '<span>secret</span>';
    document.body.appendChild(host);

    const serialized = JSON.stringify(serializeNode(host));
    document.body.removeChild(host);

    expect(serialized).not.toContain('secret');
    expect(serialized).toContain('******');
  });
});

describe('text masking in a same-origin iframe', () => {
  const maskedFrame = () => {
    const iframe = document.createElement('iframe');
    iframe.className = 'maskmask';
    document.body.appendChild(iframe);
    iframe.contentDocument!.body.innerHTML = '<p>secret</p>';
    return iframe;
  };

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('masks the document of a masked iframe in a full snapshot', async () => {
    const iframe = maskedFrame();
    const loaded: serializedNodeWithId[] = [];
    serializeNodeWithId(iframe, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      slimDOMOptions: {},
      onIframeLoad: (_iframe, node) => loaded.push(node),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(loaded).toHaveLength(1);
    expect(JSON.stringify(loaded)).not.toContain('secret');
    expect(JSON.stringify(loaded)).toContain('******');
  });

  it('masks text added later inside a masked iframe', () => {
    const iframe = maskedFrame();
    const text = iframe.contentDocument!.querySelector('p')!.firstChild!;

    expect(needMaskingText(text, 'maskmask', null, true)).toBe(true);
  });
});

describe('maxDepth', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetMaxDepthState();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  const buildNestedDOM = (depth: number): HTMLElement => {
    const root = document.createElement('div');
    root.setAttribute('data-depth', '0');
    let current = root;
    for (let i = 1; i < depth; i++) {
      const child = document.createElement('div');
      child.setAttribute('data-depth', String(i));
      current.appendChild(child);
      current = child;
    }
    return root;
  };

  const countNodes = (node: serializedNodeWithId): number => {
    let count = 1;
    if ('childNodes' in node) {
      for (const child of (node as elementNode).childNodes) {
        count += countNodes(child as serializedNodeWithId);
      }
    }
    return count;
  };

  const serializeWithMaxDepth = (
    node: Node,
    maxDepth: number,
  ): serializedNodeWithId | null => {
    return serializeNodeWithId(node, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      maxDepth,
    });
  };

  it('should have DEFAULT_MAX_DEPTH of 50', () => {
    expect(DEFAULT_MAX_DEPTH).toBe(50);
  });

  it('should serialize all nodes when depth is within limit', () => {
    const root = buildNestedDOM(5);
    const sn = serializeWithMaxDepth(root, 10);
    expect(sn).not.toBeNull();
    expect(countNodes(sn!)).toBe(5);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(wasMaxDepthReached()).toBe(false);
  });

  it('should use DEFAULT_MAX_DEPTH when maxDepth is not specified', () => {
    const root = buildNestedDOM(5);
    const sn = serializeNode(root);
    expect(sn).not.toBeNull();
    expect(countNodes(sn!)).toBe(5);
  });

  it('should truncate nodes beyond maxDepth and warn', () => {
    const root = buildNestedDOM(10);
    const sn = serializeWithMaxDepth(root, 5);
    expect(sn).not.toBeNull();
    expect(countNodes(sn!)).toBe(5);
    expect(wasMaxDepthReached()).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('DOM tree depth exceeded max depth of 5'),
    );
  });

  it('should return null when depth equals maxDepth', () => {
    const root = buildNestedDOM(1);
    const sn = serializeWithMaxDepth(root, 0);
    expect(sn).toBeNull();
  });

  it('resetMaxDepthState resets both reached and warned state', () => {
    const root = buildNestedDOM(10);
    serializeWithMaxDepth(root, 5);
    expect(wasMaxDepthReached()).toBe(true);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    resetMaxDepthState();
    expect(wasMaxDepthReached()).toBe(false);

    warnSpy.mockClear();
    serializeWithMaxDepth(root, 5);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe('link href capture across SPA navigations', () => {
  function makeLinkWithSheet(
    rawAttr: string,
    sheetHref: string | null,
  ): HTMLLinkElement {
    const link = document.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', rawAttr);
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () =>
        sheetHref === null
          ? null
          : ({
              href: sheetHref,
              cssRules: [],
            } as unknown as CSSStyleSheet),
    });
    return link;
  }

  it('snapshots link.sheet.href over the detached-anchor resolution', () => {
    const link = makeLinkWithSheet(
      '../../_app/auth.css',
      'http://localhost/_app/auth.css',
    );

    const serialized = serializeNode(link) as elementNode | null;

    expect(serialized?.attributes.href).toBe('http://localhost/_app/auth.css');
  });

  it('transforms a changed href as written, not as the sheet still attached', () => {
    const link = makeLinkWithSheet(
      '/theme-dark.css',
      'http://localhost/theme-light.css',
    );

    const result = transformAttribute(
      document,
      'link',
      'href',
      '/theme-dark.css',
      link,
    );

    expect(result).toMatch(/\/theme-dark\.css$/);
  });

  it('falls back to detached-anchor resolution when the sheet has not loaded', () => {
    const link = makeLinkWithSheet('../../_app/auth.css', null);

    const result = transformAttribute(
      document,
      'link',
      'href',
      '../../_app/auth.css',
      link,
    );

    expect(result).not.toBeNull();
    expect(typeof result).toBe('string');
  });

  it('does not divert non-link tags through the sheet branch', () => {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/elsewhere');
    Object.defineProperty(anchor, 'sheet', {
      configurable: true,
      get: () =>
        ({ href: 'should-not-be-used' } as unknown as CSSStyleSheet),
    });

    const result = transformAttribute(
      document,
      'a',
      'href',
      '/elsewhere',
      anchor,
    );

    expect(result).not.toBe('should-not-be-used');
  });
});

describe('preload link load-listener accumulation', () => {
  function setupLink(opts: {
    rel: string;
    as?: string;
    href: string;
    sheet: CSSStyleSheet | null;
  }) {
    const link = document.createElement('link');
    link.setAttribute('rel', opts.rel);
    if (opts.as) link.setAttribute('as', opts.as);
    link.setAttribute('href', opts.href);
    let currentSheet = opts.sheet;
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => currentSheet,
    });
    document.head.appendChild(link);
    return {
      link,
      setSheet: (next: CSSStyleSheet | null) => {
        currentSheet = next;
      },
    };
  }

  function serializeWithCapture(
    link: HTMLLinkElement,
    onStylesheetLoad: (
      link: HTMLLinkElement,
      node: serializedNodeWithId,
    ) => void = () => undefined,
  ) {
    return serializeNodeWithId(link, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      onStylesheetLoad,
      stylesheetLoadTimeout: 5000,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const noListenerLeakCases: Array<{
    name: string;
    rel: string;
    as?: string;
    expectedAdds: number;
  }> = [
    {
      name: 'preload-as-style link adds no load listeners across timer cycles',
      rel: 'preload',
      as: 'style',
      expectedAdds: 0,
    },
    {
      name: 'stylesheet link with already-loaded sheet adds no load listeners',
      rel: 'stylesheet',
      expectedAdds: 0,
    },
  ];

  it.each(noListenerLeakCases)('$name', ({ rel, as, expectedAdds }) => {
    const fakeSheet =
      rel === 'stylesheet'
        ? ({ cssRules: [], rules: [] } as unknown as CSSStyleSheet)
        : null;
    const { link } = setupLink({
      rel,
      as,
      href: `https://example.com/${rel}-${as ?? ''}.css`,
      sheet: fakeSheet,
    });

    let loadAdds = 0;
    const originalAdd = link.addEventListener.bind(link);
    link.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === 'load') loadAdds += 1;
      return (originalAdd as unknown as (...args: unknown[]) => unknown)(
        type,
        ...rest,
      );
    }) as typeof link.addEventListener;

    serializeWithCapture(link);

    for (let cycle = 0; cycle < 5; cycle++) {
      vi.advanceTimersByTime(5000);
    }

    expect(loadAdds).toBe(expectedAdds);

    document.head.removeChild(link);
  });

  const noMultiplicationCases: Array<{
    name: string;
    rel: string;
    as?: string;
  }> = [
    {
      name: 'preload-as-style link: synthetic load events do not multiply work',
      rel: 'preload',
      as: 'style',
    },
    {
      name: 'stylesheet link with sheet still null: timer path fires onStylesheetLoad exactly once',
      rel: 'stylesheet',
    },
  ];

  it.each(noMultiplicationCases)('$name', ({ rel, as }) => {
    const { link } = setupLink({
      rel,
      as,
      href: `https://example.com/${rel}-${as ?? ''}.css`,
      sheet: null,
    });

    let stylesheetLoadCalls = 0;
    serializeWithCapture(link, () => {
      stylesheetLoadCalls += 1;
    });

    for (let round = 0; round < 5; round++) {
      link.dispatchEvent(new Event('load'));
    }
    vi.advanceTimersByTime(5000);

    expect(stylesheetLoadCalls).toBeLessThanOrEqual(1);

    document.head.removeChild(link);
  });

  it('delivers _cssText to onStylesheetLoad when a stylesheet finishes loading after first serialize', () => {
    const initiallyPending = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-late.css',
      sheet: null,
    });
    const { link, setSheet } = initiallyPending;

    let deliveredNode: serializedNodeWithId | null = null;
    serializeWithCapture(link, (_, node) => {
      deliveredNode = node;
    });

    const fakeRules = [
      { cssText: '.a { color: red; }', parentStyleSheet: null },
    ];
    setSheet({
      cssRules: fakeRules as unknown as CSSRuleList,
      rules: fakeRules as unknown as CSSRuleList,
      href: null,
    } as unknown as CSSStyleSheet);

    link.dispatchEvent(new Event('load'));

    expect(deliveredNode).not.toBeNull();
    const attrs = ((deliveredNode as unknown as elementNode) ?? {}).attributes;
    expect(attrs).toBeDefined();
    expect(attrs._cssText).toContain('.a');
    expect(attrs._cssText).toContain('color: red');

    document.head.removeChild(link);
  });

  it('delivers _cssText when a stylesheet finishes loading after the load timeout', () => {
    const { link, setSheet } = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-slow.css',
      sheet: null,
    });

    let deliveredNode: serializedNodeWithId | null = null;
    serializeWithCapture(link, (_, node) => {
      deliveredNode = node;
    });

    vi.advanceTimersByTime(5000);
    expect(deliveredNode).toBeNull();

    const fakeRules = [
      { cssText: '.slow { color: green; }', parentStyleSheet: null },
    ];
    setSheet({
      cssRules: fakeRules as unknown as CSSRuleList,
      rules: fakeRules as unknown as CSSRuleList,
      href: null,
    } as unknown as CSSStyleSheet);
    link.dispatchEvent(new Event('load'));

    const attrs = ((deliveredNode as unknown as elementNode) ?? {}).attributes;
    expect(attrs?._cssText).toContain('.slow');

    document.head.removeChild(link);
  });

  it('releases a link that leaves the DOM after the first sheet check', () => {
    const { link } = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-hung.css',
      sheet: null,
    });
    let loadListenersAdded = 0;
    const addEventListener = link.addEventListener.bind(link);
    link.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === 'load') loadListenersAdded += 1;
      return (addEventListener as (...args: unknown[]) => void)(
        type,
        ...rest,
      );
    }) as typeof link.addEventListener;

    serializeWithCapture(link);
    vi.advanceTimersByTime(5000);
    document.head.removeChild(link);
    vi.advanceTimersByTime(5000);

    document.head.appendChild(link);
    serializeWithCapture(link);

    expect(loadListenersAdded).toBe(2);

    document.head.removeChild(link);
  });

  it('stops tracking a link whose stylesheet has not loaded after the maximum wait', () => {
    const { link } = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-never.css',
      sheet: null,
    });
    let loadListenersAdded = 0;
    const addEventListener = link.addEventListener.bind(link);
    link.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === 'load') loadListenersAdded += 1;
      return (addEventListener as (...args: unknown[]) => void)(
        type,
        ...rest,
      );
    }) as typeof link.addEventListener;

    serializeWithCapture(link);
    vi.advanceTimersByTime(55_000);
    serializeWithCapture(link);
    expect(loadListenersAdded).toBe(1);

    vi.advanceTimersByTime(5_000);
    serializeWithCapture(link);
    expect(loadListenersAdded).toBe(2);

    document.head.removeChild(link);
  });

  it('stops tracking a link whose stylesheet fails to load', () => {
    const { link, setSheet } = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-missing.css',
      sheet: null,
    });

    let stylesheetLoadCalls = 0;
    serializeWithCapture(link, () => {
      stylesheetLoadCalls += 1;
    });

    link.dispatchEvent(new Event('error'));
    setSheet({ cssRules: [], rules: [] } as unknown as CSSStyleSheet);
    link.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(5000);

    expect(stylesheetLoadCalls).toBe(0);

    document.head.removeChild(link);
  });

  it('resetStylesheetLoadTracking tears down the previous session listener and re-tracks the link for the new session', () => {
    const { link, setSheet } = setupLink({
      rel: 'stylesheet',
      href: 'https://example.com/styles-cross-lifecycle.css',
      sheet: null,
    });

    let firstSessionCalls = 0;
    serializeWithCapture(link, () => {
      firstSessionCalls += 1;
    });

    resetStylesheetLoadTracking();

    let secondSessionDelivered: serializedNodeWithId | null = null;
    serializeWithCapture(link, (_, node) => {
      secondSessionDelivered = node;
    });

    const fakeRules = [
      { cssText: '.late { color: blue; }', parentStyleSheet: null },
    ];
    setSheet({
      cssRules: fakeRules as unknown as CSSRuleList,
      rules: fakeRules as unknown as CSSRuleList,
      href: null,
    } as unknown as CSSStyleSheet);

    link.dispatchEvent(new Event('load'));

    expect(firstSessionCalls).toBe(0);
    expect(secondSessionDelivered).not.toBeNull();
    const attrs = ((secondSessionDelivered as unknown as elementNode) ?? {})
      .attributes;
    expect(attrs._cssText).toContain('.late');
    expect(attrs._cssText).toContain('color: blue');

    document.head.removeChild(link);
  });
});

describe('onceLinkStylesheetUpToDate', () => {
  const createdLinks: HTMLLinkElement[] = [];

  function linkWithSheetHref(attachedSheetHref: string | null) {
    const link = document.createElement('link');
    createdLinks.push(link);
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', 'https://example.com/theme-dark.css');
    let currentSheet: CSSStyleSheet | null =
      attachedSheetHref === null
        ? null
        : ({ href: attachedSheetHref } as unknown as CSSStyleSheet);
    Object.defineProperty(link, 'sheet', {
      configurable: true,
      get: () => currentSheet,
    });
    document.head.appendChild(link);
    return {
      link,
      attachNewSheet: (sheetHref = link.href) => {
        currentSheet = { href: sheetHref } as unknown as CSSStyleSheet;
      },
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetStylesheetLoadTracking();
    createdLinks.splice(0).forEach((link) => link.remove());
    vi.useRealTimers();
  });

  it('waits for the next load while the attached sheet is from the previous href', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    expect(listener).not.toHaveBeenCalled();

    attachNewSheet();
    link.dispatchEvent(new Event('load'));
    link.dispatchEvent(new Event('load'));

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('waits for the load when a link has no sheet yet', () => {
    const { link, attachNewSheet } = linkWithSheetHref(null);
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    expect(listener).not.toHaveBeenCalled();

    attachNewSheet();
    link.dispatchEvent(new Event('load'));

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('notices the new sheet without a load event', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    vi.advanceTimersByTime(100);
    expect(listener).not.toHaveBeenCalled();

    attachNewSheet();
    vi.advanceTimersByTime(200);
    vi.advanceTimersByTime(60_000);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('notices a new sheet whose URL no longer matches link.href after a pushState', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    attachNewSheet('https://example.com/previous-path/theme-dark.css');
    vi.advanceTimersByTime(100);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not count the sheet of an href that a later change replaced', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    attachNewSheet();
    link.setAttribute('href', 'https://example.com/theme-contrast.css');
    onceLinkStylesheetUpToDate(link, listener);
    vi.advanceTimersByTime(100);
    expect(listener).not.toHaveBeenCalled();

    attachNewSheet();
    vi.advanceTimersByTime(200);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting through the reset at a full snapshot', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    resetStylesheetLoadTracking({ keepChangedLinks: true });
    attachNewSheet();
    link.dispatchEvent(new Event('load'));

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops waiting at a full reset', () => {
    const { link, attachNewSheet } = linkWithSheetHref(
      'https://example.com/theme-light.css',
    );
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);
    resetStylesheetLoadTracking();
    attachNewSheet();
    link.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(60_000);

    expect(listener).not.toHaveBeenCalled();
  });

  it('runs at once when the attached sheet already belongs to the current href', () => {
    const { link } = linkWithSheetHref('https://example.com/theme-dark.css');
    const listener = vi.fn();

    onceLinkStylesheetUpToDate(link, listener);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('SVG <image> data: URI size cap', () => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SMALL_DATA_URI =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const LARGE_DATA_URI = 'data:image/png;base64,' + 'A'.repeat(20000);

  function svgImage(): HTMLElement {
    return document.createElementNS(SVG_NS, 'image') as unknown as HTMLElement;
  }

  it.each(['href', 'xlink:href'])(
    'caps an oversized SVG <image> %s data URI to the striped placeholder',
    (attrName) => {
      const result = transformAttribute(
        document,
        'image',
        attrName as Lowercase<string>,
        LARGE_DATA_URI,
        svgImage(),
        { maxBase64ImageLength: 10000 },
      );

      expect(result).toMatch(/^data:image\/svg\+xml;base64,/);
    },
  );

  it.each(['href', 'xlink:href'])(
    'preserves a small SVG <image> %s data URI under the cap',
    (attrName) => {
      const result = transformAttribute(
        document,
        'image',
        attrName as Lowercase<string>,
        SMALL_DATA_URI,
        svgImage(),
        { maxBase64ImageLength: 10000 },
      );

      expect(result).toBe(SMALL_DATA_URI);
    },
  );

  it.each(['href', 'xlink:href'])(
    'leaves an oversized SVG <image> %s data URI untouched when no cap is configured',
    (attrName) => {
      const result = transformAttribute(
        document,
        'image',
        attrName as Lowercase<string>,
        LARGE_DATA_URI,
        svgImage(),
        {},
      );

      expect(result).toBe(LARGE_DATA_URI);
    },
  );

  it.each([
    { tagName: 'use', attrName: 'xlink:href' },
    { tagName: 'a', attrName: 'xlink:href' },
    { tagName: 'use', attrName: 'href' },
  ])(
    'does not cap a <$tagName> $attrName data URI — only SVG <image> is an image payload',
    ({ tagName, attrName }) => {
      const result = transformAttribute(
        document,
        tagName as Lowercase<string>,
        attrName as Lowercase<string>,
        LARGE_DATA_URI,
        document.createElementNS(SVG_NS, tagName) as unknown as HTMLElement,
        { maxBase64ImageLength: 10000 },
      );

      expect(result).toBe(LARGE_DATA_URI);
    },
  );
});

describe('blocked elements', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not recompress the image of a blocked <img>', () => {
    const toDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/webp;base64,small');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);

    const img = document.createElement('img');
    img.className = 'blockblock';
    img.src = 'data:image/jpeg;base64,' + 'A'.repeat(200_000);
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 100 });
    Object.defineProperty(img, 'naturalHeight', { value: 100 });
    document.body.appendChild(img);

    const sn = serializeNodeWithId(img, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      dataURLOptions: { type: 'image/webp', quality: 0.4 },
    }) as elementNode;

    expect(toDataURL).not.toHaveBeenCalled();
    expect(sn.attributes.src).toBeUndefined();
    expect(sn.attributes.class).toBe('blockblock');
  });

  it('does not read the pixels of a blocked <canvas>', () => {
    const canvas = document.createElement('canvas');
    canvas.className = 'blockblock';
    (canvas as { __context?: string }).__context = '2d';
    const getContext = vi.fn(() => ({
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray([255, 0, 0, 255]),
      })),
    }));
    canvas.getContext = getContext as unknown as typeof canvas.getContext;
    const toDataURL = vi.fn(() => 'data:image/webp;base64,pixels');
    canvas.toDataURL = toDataURL;
    document.body.appendChild(canvas);

    const sn = serializeNodeWithId(canvas, {
      doc: document,
      mirror: new Mirror(),
      blockClass: 'blockblock',
      blockSelector: null,
      maskTextClass: 'maskmask',
      maskTextSelector: null,
      skipChild: false,
      inlineStylesheet: true,
      maskTextFn: undefined,
      maskInputFn: undefined,
      slimDOMOptions: {},
      recordCanvas: true,
      canvasMaskingConfigured: () => false,
    }) as elementNode;

    expect(getContext).not.toHaveBeenCalled();
    expect(toDataURL).not.toHaveBeenCalled();
    expect(sn.attributes.rr_dataURL).toBeUndefined();
  });
});
