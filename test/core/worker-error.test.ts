import { expect } from 'chai';
import { describe, it } from 'mocha';

import {
    WORKER_FILENAME_MAX_UTF8_BYTES,
    WORKER_FRAME_POSITION_MAX,
    anchorWorkerSourceMap,
    isWorkerEventFilenameSafe,
    isWorkerFramePosition,
    workerScriptFrame
} from '../../src/core/worker/worker-error';

const MIB = WORKER_FILENAME_MAX_UTF8_BYTES;

describe('worker error frame guards', () => {
    describe('isWorkerFramePosition', () => {
        it('accepts integer coordinates in the 1..2147483647 range', () => {
            for (const value of [1, 2, 42, 1000, WORKER_FRAME_POSITION_MAX]) {
                expect(isWorkerFramePosition(value)).to.equal(true, `expected ${String(value)} to be valid`);
            }
        });

        it('rejects out-of-range, non-integer and non-number coordinates', () => {
            for (const value of [
                0,
                -1,
                -100,
                WORKER_FRAME_POSITION_MAX + 1,
                2147483648,
                1.5,
                0.5,
                Number.NaN,
                Number.POSITIVE_INFINITY,
                Number.NEGATIVE_INFINITY,
                '3',
                '42',
                null,
                undefined,
                true,
                false,
                {},
                []
            ]) {
                expect(isWorkerFramePosition(value)).to.equal(false, `expected ${String(value)} to be invalid`);
            }
        });
    });

    describe('isWorkerEventFilenameSafe', () => {
        it('accepts ordinary blob and script filenames', () => {
            expect(isWorkerEventFilenameSafe('blob:https://editor.example.com/1234-uuid')).to.equal(true);
            expect(isWorkerEventFilenameSafe('https://cdn.example.com/editor/js/console.worker.js')).to.equal(true);
            expect(isWorkerEventFilenameSafe('')).to.equal(true);
        });

        it('uses strict less-than on the UTF-8 byte limit', () => {
            expect(isWorkerEventFilenameSafe('a'.repeat(MIB - 1))).to.equal(true);
            expect(isWorkerEventFilenameSafe('a'.repeat(MIB))).to.equal(false);
            expect(isWorkerEventFilenameSafe('a'.repeat(MIB + 1))).to.equal(false);
        });

        it('counts UTF-8 bytes rather than UTF-16 code units', () => {
            // '€' is 3 UTF-8 bytes but one UTF-16 code unit
            const threeByte = '€'.repeat(Math.ceil(MIB / 3));
            expect(new TextEncoder().encode(threeByte).length).to.be.greaterThanOrEqual(MIB);
            expect(isWorkerEventFilenameSafe(threeByte)).to.equal(false);

            const justUnder = '€'.repeat(Math.floor((MIB - 1) / 3));
            expect(new TextEncoder().encode(justUnder).length).to.be.lessThan(MIB);
            expect(isWorkerEventFilenameSafe(justUnder)).to.equal(true);
        });

        it('rejects non-string filenames', () => {
            for (const value of [null, undefined, 42, {}, []]) {
                expect(isWorkerEventFilenameSafe(value)).to.equal(false);
            }
        });
    });

    describe('workerScriptFrame', () => {
        const event = (overrides: Record<string, unknown> = {}) => ({
            filename: 'blob:https://editor.example.com/uuid',
            lineno: 42,
            colno: 7,
            ...overrides
        });

        it('uses the instance script URL with origin and query and the original coordinates', () => {
            const url = 'https://cdn.playcanvas.com/editor/js/console.worker.js?build=2026-12-08&v=2';
            expect(workerScriptFrame(url, event())).to.deep.equal({
                filename: url,
                lineno: 42,
                colno: 7
            });
        });

        it('accepts both range boundaries', () => {
            const url = 'https://example.com/js/x.worker.js';
            expect(workerScriptFrame(url, event({ lineno: 1, colno: 1 }))).to.deep.equal({
                filename: url,
                lineno: 1,
                colno: 1
            });
            expect(
                workerScriptFrame(url, event({ lineno: WORKER_FRAME_POSITION_MAX, colno: WORKER_FRAME_POSITION_MAX }))
            ).to.deep.equal({ filename: url, lineno: WORKER_FRAME_POSITION_MAX, colno: WORKER_FRAME_POSITION_MAX });
        });

        it('returns null when either coordinate is invalid', () => {
            const url = 'https://example.com/js/x.worker.js';
            const invalidCoords: Record<string, unknown>[] = [
                { lineno: 0 },
                { colno: 0 },
                { lineno: WORKER_FRAME_POSITION_MAX + 1 },
                { colno: WORKER_FRAME_POSITION_MAX + 1 },
                { lineno: 1.5 },
                { colno: '7' },
                { lineno: undefined },
                { colno: null },
                { lineno: Number.NaN },
                { colno: Number.POSITIVE_INFINITY }
            ];
            for (const coords of invalidCoords) {
                expect(workerScriptFrame(url, event(coords))).to.equal(
                    null,
                    `expected null for ${JSON.stringify(coords)}`
                );
            }
        });

        it('returns null when the event filename reaches the UTF-8 limit', () => {
            const url = 'https://example.com/js/x.worker.js';
            expect(workerScriptFrame(url, event({ filename: 'b'.repeat(MIB) }))).to.equal(null);
            expect(workerScriptFrame(url, event({ filename: 'b'.repeat(MIB - 1) }))).to.not.equal(null);
        });

        it('keeps two same-path workers on their own script URL when interleaved', () => {
            const firstUrl = 'https://a.example.com/editor/js/shared.worker.js?instance=1';
            const secondUrl = 'https://b.example.com/editor/js/shared.worker.js?instance=2';
            const firstFrame = workerScriptFrame(firstUrl, event({ lineno: 11, colno: 12 }));
            const secondFrame = workerScriptFrame(secondUrl, event({ lineno: 33, colno: 44 }));
            expect(firstFrame?.filename).to.equal(firstUrl);
            expect(secondFrame?.filename).to.equal(secondUrl);
            expect(firstFrame).to.not.deep.equal(secondFrame);
        });
    });

    describe('anchorWorkerSourceMap', () => {
        const built = 'var x=1;//# sourceMappingURL=console.worker.js.map';

        it('anchors a relative map comment to the worker script URL', () => {
            const out = anchorWorkerSourceMap(built, 'https://cdn.example.com/editor/js/console.worker.js');
            expect(out).to.equal(
                'var x=1;//# sourceMappingURL=https://cdn.example.com/editor/js/console.worker.js.map'
            );
        });

        it('keeps an absolute map URL untouched', () => {
            const source = 'code;//# sourceMappingURL=https://maps.example.com/x.js.map';
            expect(anchorWorkerSourceMap(source, 'https://cdn.example.com/editor/js/x.worker.js')).to.equal(source);
        });

        it('leaves source without a mapping comment unchanged', () => {
            const source = 'var x=1;';
            expect(anchorWorkerSourceMap(source, 'https://cdn.example.com/editor/js/x.worker.js')).to.equal(source);
        });
    });
});
