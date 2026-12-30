/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EventType,
  IncrementalSource,
  MouseInteractions,
} from '@posthog/rrweb-types';
import type { eventWithTime } from '@posthog/rrweb-types';
import record from '../../src/record';
import { mutationBuffers } from '../../src/record/observer';
import * as observers from '../../src/record/observer';
import { IframeManager } from '../../src/record/iframe-manager';

describe('same-origin iframe observers across checkouts', () => {
  let stop: (() => void) | undefined;
  let events: eventWithTime[];

  beforeEach(() => {
    // Keep jsdom from retaining WebKit helper iframes in the buffer count.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 Chrome/125.0.0.0 Safari/537.36',
    );
  });

  afterEach(() => {
    stop?.();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  async function start() {
    const iframe = document.createElement('iframe');
    const loaded = new Promise((resolve) =>
      iframe.addEventListener('load', resolve, { once: true }),
    );
    document.body.appendChild(iframe);
    await loaded;
    iframe.contentDocument!.body.innerHTML = '<span>original</span>';
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    events = [];
    stop = record({ emit: (event) => events.push(event) });
    await vi.waitFor(() => expect(mutationBuffers).toHaveLength(2));
    return iframe;
  }

  it('keeps one mutation buffer for the same iframe document', async () => {
    await start();
    for (let i = 0; i < 3; i++) {
      record.takeFullSnapshot(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mutationBuffers).toHaveLength(2);
    }
    stop!();
    stop = undefined;
    expect(mutationBuffers).toHaveLength(0);
  });

  it('emits each iframe text mutation once after multiple checkouts', async () => {
    const iframe = await start();
    for (let i = 0; i < 3; i++) {
      record.takeFullSnapshot(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    events = [];
    iframe.contentDocument!.querySelector('span')!.firstChild!.textContent =
      'changed';
    await new Promise((resolve) => setTimeout(resolve, 0));
    const textEvents = events.filter(
      (event) =>
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.Mutation &&
        event.data.texts.some((text) => text.value === 'changed'),
    );
    expect(textEvents).toHaveLength(1);
  });

  function rewrite(iframe: HTMLIFrameElement) {
    const doc = iframe.contentDocument!;
    doc.open();
    doc.write('<p>replacement</p>');
    doc.close();
    // Unlike Chrome, jsdom keeps the document listeners. Suppress the
    // listener probe and fire load before the removal records are delivered.
    vi.spyOn(doc, 'dispatchEvent').mockReturnValueOnce(true);
    iframe.dispatchEvent(new Event('load'));
  }

  it('releases a nested iframe and its descendants in one rewrite', async () => {
    const iframe = await start();
    const doc = iframe.contentDocument!;
    const nested = doc.createElement('iframe');
    doc.body.appendChild(nested);
    await vi.waitFor(() => expect(mutationBuffers).toHaveLength(3));
    const childDoc = nested.contentDocument!;
    const child = childDoc.createElement('iframe');
    childDoc.body.appendChild(child);
    await vi.waitFor(() => expect(mutationBuffers).toHaveLength(4));
    const ids = [nested, child].map((frame) => record.mirror.getId(frame));
    const remove = vi.spyOn(IframeManager.prototype, 'removeIframeById');

    rewrite(iframe);

    for (const id of ids) {
      expect(id).toBeGreaterThan(0);
      expect(remove).toHaveBeenCalledWith(id);
      expect(record.mirror.has(id)).toBe(false);
    }
    expect(mutationBuffers).toHaveLength(2);
  });

  function crossOriginFrame(doc: Document) {
    const nested = doc.createElement('iframe');
    Object.defineProperty(nested, 'contentWindow', {
      value: {
        get document() {
          throw new DOMException('Cross-origin frame', 'SecurityError');
        },
      },
    });
    return nested;
  }

  it('releases a cross-origin iframe when a mutation removes its container', async () => {
    const iframe = await start();
    const doc = iframe.contentDocument!;
    const container = doc.createElement('div');
    const nested = crossOriginFrame(doc);
    container.appendChild(nested);
    doc.body.appendChild(container);
    await vi.waitFor(() =>
      expect(record.mirror.getId(nested)).toBeGreaterThan(0),
    );
    const id = record.mirror.getId(nested);
    const remove = vi.spyOn(IframeManager.prototype, 'removeIframeById');

    container.remove();

    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith(id));
    expect(record.mirror.has(id)).toBe(false);
    expect(record.mirror.getNode(record.mirror.getId(iframe))).toBe(iframe);
  });

  it('releases a nested iframe without a readable document on rewrite', async () => {
    const iframe = await start();
    const doc = iframe.contentDocument!;
    const nested = crossOriginFrame(doc);
    doc.body.appendChild(nested);
    await vi.waitFor(() =>
      expect(record.mirror.getId(nested)).toBeGreaterThan(0),
    );
    expect(mutationBuffers).toHaveLength(2);
    const id = record.mirror.getId(nested);
    const remove = vi.spyOn(IframeManager.prototype, 'removeIframeById');

    rewrite(iframe);

    expect(remove).toHaveBeenCalledWith(id);
    expect(record.mirror.has(id)).toBe(false);
  });

  it('releases a removed shadow child before disconnecting on rewrite', async () => {
    const iframe = await start();
    const doc = iframe.contentDocument!;
    const root = doc.querySelector('span')!.attachShadow({ mode: 'open' });
    const child = doc.createElement('button');
    root.appendChild(child);
    await vi.waitFor(() =>
      expect(record.mirror.getId(child)).toBeGreaterThan(0),
    );
    const id = record.mirror.getId(child);

    child.remove();
    rewrite(iframe);

    expect(record.mirror.has(id)).toBe(false);
    expect(mutationBuffers).toHaveLength(2);
  });

  it('observes a document again after its pagehide cleanup', async () => {
    const iframe = await start();
    iframe.contentWindow!.dispatchEvent(new Event('pagehide'));
    expect(mutationBuffers).toHaveLength(1);
    record.takeFullSnapshot(true);
    await vi.waitFor(() => expect(mutationBuffers).toHaveLength(2));
    events = [];
    iframe.contentDocument!.querySelector('span')!.firstChild!.textContent =
      'restored';
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      events.some(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.Mutation &&
          event.data.texts.some((text) => text.value === 'restored'),
      ),
    ).toBe(true);
  });

  it.each([false, true])(
    'cleans up the first no-id attachment before reattaching and removing an iframe (rewrite: %s)',
    async (rewrite) => {
      const iframeCleanups: ReturnType<typeof vi.fn>[] = [];
      const initObservers = observers.initObservers;
      vi.spyOn(observers, 'initObservers').mockImplementation(
        (options, hooks) => {
          const cleanup = vi.fn(initObservers(options, hooks));
          if (options.doc !== document) iframeCleanups.push(cleanup);
          return cleanup;
        },
      );
      const addLoadListener = IframeManager.prototype.addLoadListener;
      let firstAttach = true;
      vi.spyOn(IframeManager.prototype, 'addLoadListener').mockImplementation(
        function (listener) {
          addLoadListener.call(this, (iframe) => {
            if (!firstAttach) return listener(iframe);
            firstAttach = false;
            const getId = vi
              .spyOn(record.mirror, 'getId')
              .mockReturnValueOnce(-1);
            try {
              return listener(iframe);
            } finally {
              getId.mockRestore();
            }
          });
        },
      );

      const iframe = await start();
      expect(iframeCleanups).toHaveLength(1);
      expect(record.mirror.getId(iframe)).not.toBe(-1);
      if (rewrite) {
        const doc = iframe.contentDocument!;
        doc.open();
        doc.write(
          '<!DOCTYPE html><html><body><span>rewritten</span></body></html>',
        );
        doc.close();
        expect(iframe.contentDocument).toBe(doc);
      }
      record.takeFullSnapshot(true);
      await vi.waitFor(() => expect(iframeCleanups).toHaveLength(2));
      expect(iframeCleanups[0]).toHaveBeenCalledOnce();
      expect(iframeCleanups[1]).not.toHaveBeenCalled();
      expect(mutationBuffers).toHaveLength(2);

      for (let i = 0; i < 3; i++) {
        record.takeFullSnapshot(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(iframeCleanups).toHaveLength(2);
      events = [];
      iframe.contentDocument!.querySelector('span')!.click();
      iframe.contentDocument!.querySelector('span')!.click();
      expect(
        events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.MouseInteraction &&
            event.data.type === MouseInteractions.Click,
        ),
      ).toHaveLength(2);

      iframe.remove();
      await vi.waitFor(() => expect(iframeCleanups[1]).toHaveBeenCalledOnce());
      expect(iframeCleanups[0]).toHaveBeenCalledOnce();
      stop!();
      stop = undefined;
      expect(iframeCleanups[0]).toHaveBeenCalledOnce();
      expect(iframeCleanups[1]).toHaveBeenCalledOnce();
      expect(mutationBuffers).toHaveLength(0);
    },
  );
});
