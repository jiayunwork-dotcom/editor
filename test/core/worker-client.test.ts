import { expect } from 'chai';
import { after, before, beforeEach, describe, it } from 'mocha';

import type * as WorkerClientModule from '../../src/core/worker/worker-client';

interface CapturedEnvelope {
    url: string;
    body: string;
}

interface CapturedEvent {
    frames: Record<string, unknown>[];
}

describe('WorkerClient worker error frames', function () {
    this.timeout(30000);

    let mod: typeof WorkerClientModule;
    let envelopes: CapturedEnvelope[];
    let originalFetch: typeof globalThis.fetch;
    let originalWindow: unknown;
    let originalConfig: unknown;
    let originalLocation: unknown;
    let originalLog: unknown;
    let originalOnError: unknown;
    let originalConsoleError: (...args: unknown[]) => void;

    const setGlobal = (name: string, value: unknown) => {
        (globalThis as Record<string, unknown>)[name] = value;
    };

    before(async () => {
        envelopes = [];
        originalFetch = globalThis.fetch;
        originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
        originalConfig = (globalThis as Record<string, unknown>).config;
        originalLocation = (globalThis as Record<string, unknown>).location;
        originalLog = (globalThis as Record<string, unknown>).log;
        originalOnError = (globalThis as Record<string, unknown>).onerror;
        originalConsoleError = console.error;
        console.error = () => undefined;

        // capture the envelopes the real Sentry BrowserClient sends through fetch
        const fetchStub = (async (url: unknown, init?: { body?: unknown }) => {
            envelopes.push({ url: String(url), body: typeof init?.body === 'string' ? init.body : '' });
            return {
                status: 200,
                ok: true,
                headers: { get: () => null },
                text: async () => '',
                json: async () => ({})
            } as unknown as Response;
        }) as typeof fetch;
        setGlobal('fetch', fetchStub);
        setGlobal('window', globalThis);
        setGlobal('location', { protocol: 'https:', href: 'https://editor.example.com/editor/scene/', search: '' });
        setGlobal('config', {
            sentry: {
                enabled: true,
                env: 'test',
                version: 'test-dist',
                send: true,
                service: 'editor',
                page: 'editor',
                disable_breadcrumbs: true
            },
            url: { api: 'https://api.playcanvas.com/api', frontend: 'https://editor.example.com/editor/scene/' }
        });

        // the module reads window.config / config.sentry at evaluation time
        mod = await import('../../src/core/worker/worker-client');
    });

    after(async () => {
        console.error = originalConsoleError;
        setGlobal('fetch', originalFetch);
        if (originalWindow === undefined) {
            delete (globalThis as Record<string, unknown>).window;
        } else {
            Object.defineProperty(globalThis, 'window', originalWindow as PropertyDescriptor);
        }
        setGlobal('config', originalConfig);
        setGlobal('location', originalLocation);
        if (originalLog === undefined) {
            delete (globalThis as Record<string, unknown>).log;
        } else {
            setGlobal('log', originalLog);
        }
        setGlobal('onerror', originalOnError);
    });

    beforeEach(() => {
        envelopes = [];
    });

    const flush = () => new Promise((resolve) => setTimeout(resolve, 150));

    /** Parses every Sentry event envelope captured so far. */
    const capturedEvents = (): CapturedEvent[] => {
        const events: CapturedEvent[] = [];
        for (const envelope of envelopes) {
            for (const line of envelope.body.split('\n')) {
                if (!line.includes('"exception"')) {
                    continue;
                }
                const event = JSON.parse(line);
                for (const value of event.exception?.values ?? []) {
                    events.push({ frames: value.stacktrace?.frames ?? [] });
                }
            }
        }
        return events;
    };

    const framesForUrl = (url: string) =>
        capturedEvents()
            .flatMap((e) => e.frames)
            .filter((f) => f.filename === url);

    it('anchors interleaved same-path workers to their own script URL and coordinates', async () => {
        const urlA = 'https://cdn-a.example.com/editor/js/shared.worker.js?build=1';
        const urlB = 'https://cdn-b.example.com/editor/js/shared.worker.js?build=2';
        const clientA = new mod.WorkerClient(urlA);
        const clientB = new mod.WorkerClient(urlB);
        const messagesA: unknown[] = [];
        const messagesB: unknown[] = [];
        clientA.on('error', (message) => messagesA.push(message));
        clientB.on('error', (message) => messagesB.push(message));

        // A has no Error object at all (the "Script error." style case)
        (clientA as unknown as { _onError: (e: unknown) => void })._onError({
            message: 'A exploded',
            filename: 'blob:https://editor.example.com/blob-uuid-a',
            lineno: 10,
            colno: 20,
            error: null
        });
        // B carries a real Error whose own frames must survive untouched
        (clientB as unknown as { _onError: (e: unknown) => void })._onError({
            message: 'B exploded',
            filename: 'blob:https://editor.example.com/blob-uuid-b',
            lineno: 30,
            colno: 40,
            error: new Error('B real worker failure')
        });
        await flush();

        // the existing error callback still receives the event message for each instance
        expect(messagesA).to.deep.equal(['A exploded']);
        expect(messagesB).to.deep.equal(['B exploded']);

        const frameA = framesForUrl(urlA);
        const frameB = framesForUrl(urlB);
        expect(frameA).to.have.length(1);
        expect(frameA[0]).to.deep.include({ filename: urlA, lineno: 10, colno: 20 });
        expect(frameB).to.have.length(1);
        expect(frameB[0]).to.deep.include({ filename: urlB, lineno: 30, colno: 40 });

        // B's pre-existing parsed frames stay in place and the new script frame is the throw site
        const eventB = capturedEvents().find((e) => e.frames.some((f) => f.filename === urlB));
        expect(eventB).to.not.equal(undefined);
        const lastFrame = eventB!.frames[eventB!.frames.length - 1];
        expect(lastFrame).to.deep.include({ filename: urlB, lineno: 30, colno: 40 });
        expect(eventB!.frames.some((f) => String(f.filename).includes('worker-client.test.ts'))).to.equal(true);
    });

    it('omits the script frame for invalid coordinates or an oversized filename but keeps reporting', async () => {
        const url = 'https://invalid.example.com/editor/js/bad.worker.js?x=1';
        const client = new mod.WorkerClient(url);
        const messages: unknown[] = [];
        client.on('error', (message) => messages.push(message));

        const badEvents = [
            { message: 'zero line', filename: 'blob:https://e/u', lineno: 0, colno: 1, error: null },
            { message: 'zero col', filename: 'blob:https://e/u', lineno: 1, colno: 0, error: null },
            { message: 'line too big', filename: 'blob:https://e/u', lineno: 2147483648, colno: 1, error: null },
            { message: 'col too big', filename: 'blob:https://e/u', lineno: 1, colno: 2147483648, error: null },
            { message: 'float line', filename: 'blob:https://e/u', lineno: 1.5, colno: 1, error: null },
            { message: 'string line', filename: 'blob:https://e/u', lineno: '3', colno: 1, error: null },
            { message: 'missing col', filename: 'blob:https://e/u', lineno: 3, colno: undefined, error: null },
            {
                message: 'huge filename',
                filename: 'blob:https://e/' + 'x'.repeat(1024 * 1024),
                lineno: 5,
                colno: 6,
                error: null
            }
        ];

        for (const event of badEvents) {
            expect(() => (client as unknown as { _onError: (e: unknown) => void })._onError(event)).to.not.throw();
        }
        await flush();

        expect(messages).to.have.length(badEvents.length);
        expect(framesForUrl(url)).to.have.length(0);

        // a later valid event on the same instance still gets its frame
        (client as unknown as { _onError: (e: unknown) => void })._onError({
            message: 'recovered',
            filename: 'blob:https://e/u-ok',
            lineno: 7,
            colno: 8,
            error: null
        });
        await flush();
        const frames = framesForUrl(url);
        expect(frames).to.have.length(1);
        expect(frames[0]).to.deep.include({ filename: url, lineno: 7, colno: 8 });
        expect(messages).to.have.length(badEvents.length + 1);
    });
});
