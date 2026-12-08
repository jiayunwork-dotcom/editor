import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect } from 'chai';
import { describe, it } from 'mocha';

import { stripTrailingMappingDirective } from '../../scripts/clean-dist';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const distDir = join(repoRoot, 'dist');

const PAGE_ENTRIES = ['js/editor.js', 'js/projects.js', 'js/code-editor.js', 'js/launch.js'];
const WORKER_ENTRIES = [
    'js/assets-unwrap.worker.js',
    'js/classic-script.worker.js',
    'js/console.worker.js',
    'js/esm-script.worker.js',
    'js/font-generate.worker.js',
    'js/png-export.worker.js',
    'js/search.worker.js',
    'js/texture-convert.worker.js',
    'js/url-map.sw.js'
];
const PLUGIN_ENTRIES = ['js/plugins/asset-texture-lod.js', 'js/plugins/entities-to-obj.js'];
const STYLE_ENTRIES = ['css/editor.css', 'css/code-editor.css', 'css/launch.css', 'css/error.css'];
const VENDOR_ENTRIES = [
    'js/monaco-editor/min/vs/editor/editor.main.js',
    'js/monaco-editor/min/vs/loader.js',
    'js/msdfgen.wasm',
    'types/libs.d.ts'
];

const SENTRY_ENV_KEYS = ['SENTRY_URL', 'SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_AUTH_TOKEN', 'SENTRY_DIST'];

/** Recursively lists files under a directory, returning paths relative to `base`. */
const listFiles = (base: string): string[] => {
    const out: string[] = [];
    const walk = (dir: string, rel: string) => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            const relative = rel ? `${rel}/${entry}` : entry;
            if (statSync(full).isDirectory()) {
                walk(full, relative);
            } else {
                out.push(relative);
            }
        }
    };
    walk(base, '');
    return out;
};

const runBuild = (envOverrides: Record<string, string | undefined> = {}) => {
    const env = { ...process.env };
    for (const key of SENTRY_ENV_KEYS) {
        delete env[key];
    }
    Object.assign(env, envOverrides);
    return execFileSync('npm', ['run', 'build'], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 240_000,
        stdio: ['ignore', 'pipe', 'pipe']
    });
};

/** Asserts the delivered tree matches the release contract shared by every build path. */
const assertCleanDelivery = () => {
    const files = listFiles(distDir);

    const maps = files.filter((f) => f.endsWith('.map'));
    const compressedMaps = files.filter((f) => /\.map\.(gz|br)$/i.test(f));
    expect(maps, `dist must not contain source maps: ${maps.slice(0, 5).join(', ')}`).to.deep.equal([]);
    expect(compressedMaps, 'dist must not contain compressed source maps').to.deep.equal([]);

    // no public script/style may carry a trailing mapping/debug directive; strings inside
    // code (e.g. the WorkerClient sourceMap regex or Monaco's template) are not directives
    const dirty: string[] = [];
    for (const relative of files) {
        if (!/\.(js|mjs|cjs|css)$/i.test(relative)) {
            continue;
        }
        const content = readFileSync(join(distDir, relative), 'utf8');
        if (stripTrailingMappingDirective(content, relative.slice(relative.lastIndexOf('.'))) !== null) {
            dirty.push(relative);
        }
    }
    expect(dirty, `mapping directives still present in: ${dirty.join(', ')}`).to.deep.equal([]);

    for (const entry of [...PAGE_ENTRIES, ...WORKER_ENTRIES, ...PLUGIN_ENTRIES, ...STYLE_ENTRIES, ...VENDOR_ENTRIES]) {
        expect(statSync(join(distDir, entry)).isFile(), `expected delivered file dist/${entry}`).to.equal(true);
    }

    // the texture-convert split package and every dynamic chunk reference must resolve
    const textureEntry = join(distDir, 'js/texture-convert/index.js');
    expect(statSync(textureEntry).isFile()).to.equal(true);
    const textureSource = readFileSync(textureEntry, 'utf8');
    const chunks = [...textureSource.matchAll(/import\("(\.\/[^"]+\.js)"\)/g)].map((match) => match[1].slice(2));
    expect(chunks.length).to.be.greaterThan(0);
    for (const chunk of chunks) {
        expect(statSync(join(distDir, 'js/texture-convert', chunk)).isFile(), `texture chunk ${chunk}`).to.equal(true);
    }

    // copied runtime assets the workers fetch at runtime
    for (const asset of ['wasm/codecs', 'static/img', 'static/fonts', 'json/monaco-themes']) {
        expect(statSync(join(distDir, asset)).isDirectory(), `expected dist/${asset} directory`).to.equal(true);
    }
};

describe('release build delivery', function () {
    this.timeout(300_000);

    it('builds the page, worker, plugin and texture-convert entries into a map-free dist', () => {
        const output = runBuild();
        expect(output).to.contain('cleaned dist: removed');
        assertCleanDelivery();
    });

    // The Sentry upload step is best exercised with real credentials in CI; this opt-in case
    // reproduces an uploader that exits non-zero (unreachable local endpoint) and proves the
    // build still succeeds and hands over a clean dist. Run with EDITOR_TEST_SENTRY_BUILD=1.
    it('succeeds with a clean dist when the Sentry uploader fails', function () {
        if (process.env.EDITOR_TEST_SENTRY_BUILD !== '1') {
            this.skip();
        }
        const output = runBuild({
            SENTRY_URL: 'http://127.0.0.1:9',
            SENTRY_ORG: 'test-org',
            SENTRY_PROJECT: 'test-project',
            SENTRY_AUTH_TOKEN: 'test-token'
        });
        // the plugin's errorHandler warns but never fails the build
        expect(output).to.contain('cleaned dist: removed');
        assertCleanDelivery();
    });
});
