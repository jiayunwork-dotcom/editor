import { expect } from 'chai';
import { describe, it } from 'mocha';

import {
    MAX_PREVIEW_BRANCH_BYTES,
    escapeHtmlAttribute,
    isVercelBuild,
    vercelEditorRedirectUrl,
    vercelPreviewFrontend,
    vercelRedirectHtml
} from '../../scripts/vercel-redirect';
import type { VercelRedirectEnv } from '../../scripts/vercel-redirect';

const previewEnv = (overrides: Partial<VercelRedirectEnv> = {}): VercelRedirectEnv => ({
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_REPO_OWNER: 'Acme',
    VERCEL_GIT_COMMIT_REF: 'Feature/foo+Bar',
    ...overrides
});

describe('vercel redirect policy', () => {
    it('emits the lower-cased owner and the original branch for a qualifying preview', () => {
        expect(vercelPreviewFrontend(previewEnv())).to.equal('acme:Feature/foo+Bar');
        // owner casing is folded, branch casing, slashes, pluses and dots are untouched
        expect(
            vercelPreviewFrontend(
                previewEnv({ VERCEL_GIT_REPO_OWNER: 'PlayCanvas', VERCEL_GIT_COMMIT_REF: 'fix/URL+Encoding_v2' })
            )
        ).to.equal('playcanvas:fix/URL+Encoding_v2');
    });

    it('serializes the selector so plus, slash and colon round-trip unchanged', () => {
        const url = vercelEditorRedirectUrl(previewEnv());
        expect(url).to.equal('https://playcanvas.com/editor?use_local_frontend=acme%3AFeature%2Ffoo%2BBar');
        const decoded = new URL(url).searchParams.get('use_local_frontend');
        expect(decoded).to.equal('acme:Feature/foo+Bar');
    });

    it('counts the branch limit in UTF-8 bytes and rejects 256 or more', () => {
        const ascii255 = 'a'.repeat(MAX_PREVIEW_BRANCH_BYTES - 1);
        expect(vercelPreviewFrontend(previewEnv({ VERCEL_GIT_COMMIT_REF: ascii255 }))).to.equal(`acme:${ascii255}`);
        expect(vercelPreviewFrontend(previewEnv({ VERCEL_GIT_COMMIT_REF: 'a'.repeat(256) }))).to.equal(null);

        // é is two UTF-8 bytes: 127 characters are 254 bytes (ok), 128 are 256 (rejected)
        expect(vercelPreviewFrontend(previewEnv({ VERCEL_GIT_COMMIT_REF: 'é'.repeat(127) }))).to.equal(
            `acme:${'é'.repeat(127)}`
        );
        expect(vercelPreviewFrontend(previewEnv({ VERCEL_GIT_COMMIT_REF: 'é'.repeat(128) }))).to.equal(null);
    });

    it('sends every non-qualifying Vercel build to the plain editor without the parameter', () => {
        const plain = 'https://playcanvas.com/editor';
        const cases: [string, VercelRedirectEnv][] = [
            ['production with preview owner and branch set', previewEnv({ VERCEL_ENV: 'production' })],
            ['production with no owner or ref', { VERCEL: '1', VERCEL_ENV: 'production' }],
            ['preview without an owner', previewEnv({ VERCEL_GIT_REPO_OWNER: '' })],
            ['preview with a whitespace-only owner', previewEnv({ VERCEL_GIT_REPO_OWNER: '   ' })],
            ['preview without a branch', previewEnv({ VERCEL_GIT_COMMIT_REF: '' })],
            ['preview with a whitespace-only branch', previewEnv({ VERCEL_GIT_COMMIT_REF: '\t\n' })],
            ['preview with an over-long branch', previewEnv({ VERCEL_GIT_COMMIT_REF: 'b'.repeat(256) })],
            ['missing VERCEL_ENV', { VERCEL: '1', VERCEL_GIT_REPO_OWNER: 'acme', VERCEL_GIT_COMMIT_REF: 'main' }],
            [
                'not a Vercel build',
                { VERCEL_ENV: 'preview', VERCEL_GIT_REPO_OWNER: 'acme', VERCEL_GIT_COMMIT_REF: 'main' }
            ],
            ['empty environment', {}]
        ];
        for (const [label, env] of cases) {
            expect(vercelPreviewFrontend(env), label).to.equal(null);
            expect(vercelEditorRedirectUrl(env), label).to.equal(plain);
        }
        expect(isVercelBuild(previewEnv())).to.equal(true);
        expect(isVercelBuild({})).to.equal(false);
    });

    it('keeps the plain production redirect bytes identical regardless of owner/ref values', () => {
        const productionA = previewEnv({
            VERCEL_ENV: 'production',
            VERCEL_GIT_REPO_OWNER: 'Acme',
            VERCEL_GIT_COMMIT_REF: 'Feature/foo+Bar'
        });
        const productionB = previewEnv({
            VERCEL_ENV: 'production',
            VERCEL_GIT_REPO_OWNER: 'Other',
            VERCEL_GIT_COMMIT_REF: 'completely/different+branch'
        });
        expect(vercelRedirectHtml(vercelEditorRedirectUrl(productionA))).to.equal(
            vercelRedirectHtml(vercelEditorRedirectUrl(productionB))
        );
        expect(vercelRedirectHtml(vercelEditorRedirectUrl(productionA))).to.not.contain('use_local_frontend');
    });

    it('renders the same encoded target in the meta refresh, script and manual link', () => {
        const url = vercelEditorRedirectUrl(previewEnv());
        const html = vercelRedirectHtml(url);
        expect(html).to.contain(`<meta http-equiv="refresh" content="0;url=${url}">`);
        expect(html).to.contain(`window.location.replace(${JSON.stringify(url)})`);
        expect(html).to.contain(`<a href="${url}">${url}</a>`);
        // the raw branch characters never appear unencoded in the page
        expect(html).to.not.contain('foo+Bar');
        expect(html).to.contain('foo%2BBar');
    });

    it('escapes markup-breaking characters when embedding the url in HTML', () => {
        expect(escapeHtmlAttribute('https://playcanvas.com/editor?a=1&b="x"<y>')).to.equal(
            'https://playcanvas.com/editor?a=1&amp;b=&quot;x&quot;&lt;y&gt;'
        );
        // a raw quote/angle in the target cannot break out of the generated page markup
        const html = vercelRedirectHtml('https://playcanvas.com/editor?x="><img src=x onerror=alert(1)>');
        expect(html).to.not.contain('<img src=x');
        expect(html).to.contain('&quot;&gt;&lt;img');
    });
});
