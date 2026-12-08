import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect } from 'chai';
import { describe, it } from 'mocha';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const indexHtml = join(repoRoot, 'dist', 'index.html');

const SENTRY_ENV_KEYS = ['SENTRY_URL', 'SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_AUTH_TOKEN', 'SENTRY_DIST'];
const VERCEL_ENV_KEYS = ['VERCEL', 'VERCEL_ENV', 'VERCEL_GIT_REPO_OWNER', 'VERCEL_GIT_COMMIT_REF'];

/** Runs one production build with the given Vercel environment, returning the delivered index.html. */
const buildIndex = (vercelEnv: Record<string, string>): string => {
    const env = { ...process.env };
    for (const key of [...SENTRY_ENV_KEYS, ...VERCEL_ENV_KEYS]) {
        delete env[key];
    }
    Object.assign(env, vercelEnv);
    execFileSync('npm', ['run', 'build'], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 120_000,
        stdio: ['ignore', 'pipe', 'pipe']
    });
    return readFileSync(indexHtml, 'utf8');
};

const PREVIEW = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_REPO_OWNER: 'Acme',
    // plus, slash and mixed case are the characters that used to decay after a code-editor tab move
    VERCEL_GIT_COMMIT_REF: 'Feature/foo+Bar'
};

describe('Vercel dist/index.html build contract', function () {
    this.timeout(180_000);

    it('ships the encoded owner:branch selector for a qualifying preview build', () => {
        const html = buildIndex(PREVIEW);
        const expectedUrl = 'https://playcanvas.com/editor?use_local_frontend=acme%3AFeature%2Ffoo%2BBar';

        // the automatic redirect (meta + script) and the manual link all target the same encoded URL
        expect(html).to.contain(`content="0;url=${expectedUrl}"`);
        expect(html).to.contain(`window.location.replace("${expectedUrl}")`);
        expect(html).to.contain(`<a href="${expectedUrl}">${expectedUrl}</a>`);

        // decoding the shipped redirect target recovers the lower-cased owner and the original branch
        const metaUrl = /content="0;url=([^"]+)"/.exec(html)?.[1];
        expect(metaUrl).to.equal(expectedUrl);
        const decoded = new URL(metaUrl as string).searchParams.get('use_local_frontend');
        expect(decoded).to.equal('acme:Feature/foo+Bar');
        expect(decoded).to.contain('/');
        expect(decoded).to.contain('+');
        expect(decoded).to.contain('Bar');
    });

    it('redirects the production build to the plain editor even when preview owner/ref are present', () => {
        const html = buildIndex({ ...PREVIEW, VERCEL_ENV: 'production' });
        const plainUrl = 'https://playcanvas.com/editor';

        expect(html).to.contain(`content="0;url=${plainUrl}"`);
        expect(html).to.contain(`window.location.replace("${plainUrl}")`);
        expect(html).to.contain(`<a href="${plainUrl}">${plainUrl}</a>`);
        expect(html).to.not.contain('use_local_frontend');
        expect(html).to.not.contain('Feature');
        expect(html).to.not.contain('Acme');
    });
});
