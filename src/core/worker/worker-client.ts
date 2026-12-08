import { captureException } from '../../common/sentry';

import { anchorWorkerSourceMap, workerScriptFrame } from './worker-error';

class WorkerClient {
    _transfer: (ArrayBuffer | MessagePort | ImageBitmap)[] = [];

    _callbacks = new Map<string, ((...args: any[]) => void)[]>();

    url: string;

    worker: Worker | null;

    /**
     * @param url - The URL of the worker.
     */
    constructor(url: string) {
        this.url = url;
    }

    /**
     * @param type - The type of the message.
     * @param args - The arguments of the message.
     */
    private _fireCallback(type: string, ...args: any[]) {
        if (!this._callbacks.has(type)) {
            return;
        }
        const callbacks = this._callbacks.get(type).slice();
        for (let i = 0; i < callbacks.length; i++) {
            const callback = callbacks[i];
            callback(...args);
        }
    }

    /**
     * @param event - The message event.
     */
    private _onMessage(event: MessageEvent) {
        const { type, data } = event.data;
        this._fireCallback(type, ...data);
    }

    /**
     * @param event - The error event.
     */
    private _onError(event: ErrorEvent) {
        // uncaught worker exceptions surface only here and the worker stack does not cross realms,
        // so report them with the worker name and the throw location before notifying listeners
        const name = this.url.split('/').pop()?.replace(/\.js$/, '') || this.url;
        const err = event.error instanceof Error ? event.error : new Error(event.message || `${name} worker error`);
        console.error(err);
        // the cross-origin worker runs from a blob: copy of this instance's script, so the event
        // filename is a blob URL that matches no uploaded artifact; re-anchor the exception to the
        // script URL (origin + query preserved) and the event's original coordinates. Invalid
        // coordinates or an oversized filename simply omit the added frame.
        const frame = workerScriptFrame(this.url, event);
        captureException(
            err,
            `worker/${name}`,
            {
                worker: { filename: event.filename, lineno: event.lineno, colno: event.colno }
            },
            frame ? [frame] : undefined
        );
        this._fireCallback('error', event.message);
    }

    /**
     * Start the worker.
     */
    async start() {
        if (new URL(this.url, location.href).hostname === location.hostname) {
            this.worker = new Worker(this.url);
        } else {
            const res = await fetch(this.url);
            const base = new URL(this.url, location.href);

            // a relative source map would resolve against the blob url, so anchor it to the worker url
            const src = anchorWorkerSourceMap(await res.text(), base.href);
            const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
            this.worker = new Worker(url);
            URL.revokeObjectURL(url);
        }
        this.worker.onmessage = this._onMessage.bind(this);
        this.worker.onerror = this._onError.bind(this);
    }

    /**
     * Stop the worker.
     */
    stop() {
        this.worker?.terminate();
        this.worker = null;
    }

    /**
     * Send a message to the worker.
     *
     * @param type - The type of the message.
     * @param args - The arguments of the message.
     */
    send(type: string, ...args: any[]) {
        if (!this.worker) {
            return;
        }
        this.worker.postMessage({ type, data: args }, this._transfer);
        this._transfer = [];
    }

    /**
     * Add transferable objects to the worker.
     *
     * @param transfer - The transferable objects.
     * @returns The instance of the worker client.
     */
    with(transfer: (ArrayBuffer | MessagePort | ImageBitmap)[]): WorkerClient {
        if (!this.worker) {
            return this;
        }
        this._transfer.push(...transfer);
        return this;
    }

    /**
     * Add a callback to the worker.
     *
     * @param type - The type of the message.
     * @param callback - The callback function.
     */
    on(type: string, callback: (...args: any[]) => void) {
        if (!this._callbacks.has(type)) {
            this._callbacks.set(type, []);
        }
        this._callbacks.get(type).push(callback);
    }

    /**
     * Add a callback to the worker that will only be called once.
     *
     * @param type - The type of the message.
     * @param callback - The callback function.
     */
    once(type: string, callback: (...args: any[]) => void) {
        const onceCallback = (...args: unknown[]) => {
            this.off(type, onceCallback);
            callback(...args);
        };
        this.on(type, onceCallback);
    }

    /**
     * Remove a callback from the worker.
     *
     * @param type - The type of the message.
     * @param callback - The callback function.
     */
    off(type: string, callback: (...args: any[]) => void) {
        if (!this._callbacks.has(type)) {
            return;
        }
        const callbacks = this._callbacks.get(type);
        const index = callbacks.indexOf(callback);
        if (index !== -1) {
            callbacks.splice(index, 1);
        }
    }
}

export { WorkerClient };
