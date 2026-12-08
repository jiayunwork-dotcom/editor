import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect } from 'chai';
import { afterEach, describe, it } from 'mocha';

import { cleanDist, stripTrailingMappingDirective } from '../../scripts/clean-dist';

describe('stripTrailingMappingDirective', () => {
    it('removes a trailing linked sourceMappingURL comment from scripts', () => {
        const source = 'const answer = 42;\n//# sourceMappingURL=editor.js.map\n';
        expect(stripTrailingMappingDirective(source, '.js')).to.equal('const answer = 42;\n');
    });

    it('removes the legacy @ form and spaces after the slashes', () => {
        const source = 'code();\n//@ sourceMappingURL=old.js.map';
        expect(stripTrailingMappingDirective(source, '.js')).to.equal('code();\n');
    });

    it('removes an inline data-URI mapping directive', () => {
        const source = 'code();\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozfQ==\n';
        const cleaned = stripTrailingMappingDirective(source, '.mjs');
        expect(cleaned).to.not.equal(null);
        expect(cleaned).to.not.contain('sourceMappingURL');
        expect(cleaned).to.contain('code();');
    });

    it('removes a CSS sourceMappingURL block comment', () => {
        const source = '.a{color:red}\n/*# sourceMappingURL=editor.css.map */\n';
        expect(stripTrailingMappingDirective(source, '.css')).to.equal('.a{color:red}\n');
    });

    it('removes stacked sourceMappingURL and debugId trailing comments', () => {
        const source =
            'code();\n//# sourceMappingURL=worker.js.map\n//# debugId=06fb1460-d556-4fe4-a2c3-2f1089386ca6\n';
        const cleaned = stripTrailingMappingDirective(source, '.js');
        expect(cleaned).to.equal('code();\n');
    });

    it('leaves code that merely contains a directive-looking string untouched', () => {
        // mirrors Monaco's tsWorker, which builds a directive inside a template literal and
        // ends on ordinary code; only an EOF-anchored directive may be removed
        const source =
            'function writeComment(ne){k.writeComment(`//# sourceMappingURL=${ne}`)}return moduleExports;\n});\n';
        expect(stripTrailingMappingDirective(source, '.js')).to.equal(null);
    });

    it('returns null for assets without a trailing directive and unknown extensions', () => {
        expect(stripTrailingMappingDirective('const x = 1;\n', '.js')).to.equal(null);
        expect(stripTrailingMappingDirective('body { color: red; }\n', '.css')).to.equal(null);
        expect(stripTrailingMappingDirective('//# sourceMappingURL=x.map\n', '.txt')).to.equal(null);
        expect(stripTrailingMappingDirective('//# sourceMappingURL=x.map\n', '.d.ts')).to.equal(null);
    });
});

describe('cleanDist', () => {
    let root: string;

    const setupFixture = () => {
        root = mkdtempSync(join(tmpdir(), 'editor-clean-dist-'));
        const write = (relative: string, contents: string | Buffer) => {
            const file = join(root, relative);
            mkdirSync(join(file, '..'), { recursive: true });
            writeFileSync(file, contents);
        };

        write('js/editor.js', 'const editor = true;\n//# sourceMappingURL=editor.js.map\n');
        write('js/editor.js.map', JSON.stringify({ version: 3, sources: ['../src/editor/index.ts'], mappings: '' }));
        write('js/projects.js', 'var p=1;\n//# sourceMappingURL=projects.js.map\n');
        write('js/projects.js.map', '{"version":3}');
        write('js/console.worker.js', 'var w=1;\n//# sourceMappingURL=console.worker.js.map\n');
        write('js/console.worker.js.map', '{"version":3}');
        write('js/texture-convert/index.js', 'export{convert};\n//# sourceMappingURL=index.js.map\n');
        write('js/texture-convert/index.js.map', '{"version":3}');
        write('js/texture-convert/chunk-a.js', 'import "./b.js";\n//# sourceMappingURL=chunk-a.js.map\n');
        write('js/texture-convert/chunk-a.js.map', '{"version":3}');
        write(
            'js/monaco/editor.main.js',
            'monaco();\n//# sourceMappingURL=../../../min-maps/vs/editor/editor.main.js.map\n'
        );
        write(
            'js/monaco/tsWorker.js',
            'function f(ne){write(`//# sourceMappingURL=${ne}`)}return moduleExports;\n});\n'
        );
        write('js/editor.js.map.gz', Buffer.from('gzip-map-bytes'));
        write('js/editor.js.map.br', Buffer.from('brotli-map-bytes'));
        write('css/editor.css', '.editor{color:black}\n/*# sourceMappingURL=editor.css.map */\n');
        write('css/editor.css.map', '{"version":3}');
        write('js/inline.js', 'code();\n//# sourceMappingURL=data:application/json;base64,AAAA\n');
        write('js/keep.js', 'console.log("kept");\n');
        write('static/img/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
        write('wasm/codecs/enc.wasm', Buffer.from([0, 1, 2, 3]));
    };

    afterEach(() => {
        if (root) {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('removes maps, compressed map copies and strips directives while keeping all other files', async () => {
        setupFixture();
        const result = await cleanDist(root);

        expect(result.removedMaps.sort()).to.deep.equal(
            [
                'css/editor.css.map',
                'js/console.worker.js.map',
                'js/editor.js.map',
                'js/projects.js.map',
                'js/texture-convert/chunk-a.js.map',
                'js/texture-convert/index.js.map'
            ].sort()
        );
        expect(result.removedCompressedMaps.sort()).to.deep.equal(['js/editor.js.map.br', 'js/editor.js.map.gz']);
        expect(result.strippedDirectives.sort()).to.deep.equal([
            'css/editor.css',
            'js/console.worker.js',
            'js/editor.js',
            'js/inline.js',
            'js/monaco/editor.main.js',
            'js/projects.js',
            'js/texture-convert/chunk-a.js',
            'js/texture-convert/index.js'
        ]);

        // no map or compressed map remains anywhere
        const remainingMaps: string[] = [];
        const walk = (dir: string) => {
            for (const entry of readdirSync(dir)) {
                const full = join(dir, entry);
                if (statSync(full).isDirectory()) {
                    walk(full);
                } else if (entry.endsWith('.map') || /\.map\.(gz|br)$/i.test(entry)) {
                    remainingMaps.push(full);
                }
            }
        };
        walk(root);
        expect(remainingMaps).to.have.length(0);

        // stripped assets keep their code and lose only the directive
        expect(readFileSync(join(root, 'js/editor.js'), 'utf8')).to.equal('const editor = true;\n');
        expect(readFileSync(join(root, 'css/editor.css'), 'utf8')).to.equal('.editor{color:black}\n');
        expect(readFileSync(join(root, 'js/texture-convert/index.js'), 'utf8')).to.equal('export{convert};\n');

        // code containing a directive-looking string is untouched
        const tsWorker = readFileSync(join(root, 'js/monaco/tsWorker.js'), 'utf8');
        expect(tsWorker).to.contain('//# sourceMappingURL=${ne}');

        // non-mapping assets are delivered as-is
        expect(readFileSync(join(root, 'js/keep.js'), 'utf8')).to.equal('console.log("kept");\n');
        expect(readFileSync(join(root, 'static/img/logo.png'))).to.deep.equal(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
        );
        expect(readFileSync(join(root, 'wasm/codecs/enc.wasm'))).to.deep.equal(Buffer.from([0, 1, 2, 3]));
    });

    it('is idempotent', async () => {
        setupFixture();
        await cleanDist(root);
        const second = await cleanDist(root);
        expect(second.removedMaps).to.deep.equal([]);
        expect(second.removedCompressedMaps).to.deep.equal([]);
        expect(second.strippedDirectives).to.deep.equal([]);
    });

    it('does nothing for a missing directory', async () => {
        const missing = join(tmpdir(), `editor-clean-missing-${Date.now()}-${Math.random()}`);
        const result = await cleanDist(missing);
        expect(result).to.deep.equal({ removedMaps: [], removedCompressedMaps: [], strippedDirectives: [] });
    });
});
