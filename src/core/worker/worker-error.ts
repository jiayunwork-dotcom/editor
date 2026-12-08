import { SOURCE_MAP_URL } from '../constants';

/**
 * Inclusive upper bound for worker error coordinates. ErrorEvent lineno/colno are
 * 1-based and browsers report them as signed 32-bit integers; values outside this
 * range cannot be trusted as positions in an uploaded source map.
 */
export const WORKER_FRAME_POSITION_MAX = 2147483647;

/**
 * Maximum UTF-8 byte length accepted for the error event's filename. A blob: URL is
 * normally short, but a pathological or adversarial filename must not be turned into a
 * Sentry frame (and event) we cannot safely send.
 */
export const WORKER_FILENAME_MAX_UTF8_BYTES = 1024 * 1024;

/**
 * The smallest accepted coordinate is 1 (ErrorEvent columns/lines are 1-based).
 */
export const WORKER_FRAME_POSITION_MIN = 1;

export interface WorkerErrorEventLike {
    filename?: unknown;
    lineno?: unknown;
    colno?: unknown;
}

/**
 * A Sentry stack frame anchored at the script a WorkerClient actually loaded.
 */
export interface WorkerScriptFrame {
    filename: string;
    lineno: number;
    colno: number;
}

const utf8Encoder = new TextEncoder();

/**
 * Checks that a coordinate is an integer in the accepted 1..2147483647 range.
 *
 * @param value - The raw `ErrorEvent.lineno` or `ErrorEvent.colno` value.
 * @returns Whether the value is a valid frame position.
 */
export const isWorkerFramePosition = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= WORKER_FRAME_POSITION_MIN &&
    value <= WORKER_FRAME_POSITION_MAX;

/**
 * Checks that the event filename is a string whose UTF-8 encoding is strictly below 1 MiB.
 *
 * @param filename - The raw `ErrorEvent.filename` value.
 * @returns Whether the filename is safe to use as a frame filename.
 */
export const isWorkerEventFilenameSafe = (filename: unknown): filename is string =>
    typeof filename === 'string' && utf8Encoder.encode(filename).length < WORKER_FILENAME_MAX_UTF8_BYTES;

/**
 * Builds the Sentry frame that re-anchors a worker error to the published script URL
 * loaded by one specific WorkerClient instance.
 *
 * Cross-origin workers are started from a `blob:` copy of the fetched script, so the
 * ErrorEvent filename is a blob URL that matches none of this build's uploaded artifacts.
 * The instance keeps its own script URL (origin and query string included), so two clients
 * that load same-named paths never steal each other's frames.
 *
 * Returns `null` (and the caller must report the error without adding a frame) when either
 * coordinate is not an in-range integer or the event filename reaches the UTF-8 size cap.
 *
 * @param scriptUrl - The script URL this WorkerClient loaded (`this.url`).
 * @param event - The raw worker error event.
 * @returns The frame to append to the Sentry exception, or `null` when unavailable.
 */
export const workerScriptFrame = (scriptUrl: string, event: WorkerErrorEventLike): WorkerScriptFrame | null => {
    if (!isWorkerFramePosition(event.lineno) || !isWorkerFramePosition(event.colno)) {
        return null;
    }
    if (!isWorkerEventFilenameSafe(event.filename)) {
        return null;
    }
    return { filename: scriptUrl, lineno: event.lineno, colno: event.colno };
};

/**
 * Rewrites a relative `sourceMappingURL` comment in a cross-origin worker's fetched source
 * to an absolute URL anchored at the worker script. The worker executes from a blob URL, so
 * a relative map reference would otherwise resolve against the blob origin instead of the
 * published worker location (and the dev server).
 *
 * @param source - The fetched worker script text.
 * @param baseHref - The absolute URL the worker script was loaded from.
 * @returns The script with an absolute source mapping comment (or unchanged when absent).
 */
export const anchorWorkerSourceMap = (source: string, baseHref: string): string =>
    source.replace(
        SOURCE_MAP_URL,
        (_match, mapUrl: string) => `//# sourceMappingURL=${new URL(mapUrl, baseHref).href}`
    );
