import { expect } from 'chai';
import { describe, it } from 'mocha';

import {
    codeEditorAddressUrl,
    encodeQueryValue,
    localFlagParams,
    localFrontendSelector,
    projectTabName,
    serializeQuery,
    withLocalFlags,
    withLocalFrontend
} from '../../src/common/local-frontend';

const PREVIEW_VALUE = 'acme:Feature/foo+Bar';
const PREVIEW_SEARCH = `?use_local_frontend=${encodeQueryValue(PREVIEW_VALUE)}`;

describe('local frontend url helpers', () => {
    it('encodes the characters that break query round trips', () => {
        expect(encodeQueryValue(PREVIEW_VALUE)).to.equal('acme%3AFeature%2Ffoo%2BBar');
        expect(encodeQueryValue('branch/with spaces-and_é')).to.equal('branch%2Fwith%20spaces-and_%C3%A9');
    });

    it('serializes bare flags, empty values and encoded values in order', () => {
        expect(
            serializeQuery([
                ['tabs', '1,2'],
                ['focused', '2'],
                ['version', null],
                ['use_local_frontend', PREVIEW_VALUE]
            ])
        ).to.equal('tabs=1%2C2&focused=2&version&use_local_frontend=acme%3AFeature%2Ffoo%2BBar');
        expect(serializeQuery([['use_local_frontend', '']])).to.equal('use_local_frontend=');
        expect(serializeQuery([])).to.equal('');
    });

    it('reads the decoded selector and treats the bare local flag as empty', () => {
        expect(localFrontendSelector(PREVIEW_SEARCH)).to.equal(PREVIEW_VALUE);
        expect(localFrontendSelector('?use_local_frontend=acme%3Amain')).to.equal('acme:main');
        expect(localFrontendSelector('?use_local_frontend')).to.equal(null);
        expect(localFrontendSelector('?use_local_frontend=')).to.equal(null);
        expect(localFrontendSelector('?other=1')).to.equal(null);
    });

    it('copies both local flags and re-encodes them exactly like the tab urls', () => {
        const params = localFlagParams('?use_local_frontend&use_local_engine=http://localhost:51000&debug');
        expect(params.toString()).to.equal('use_local_frontend=&use_local_engine=http%3A%2F%2Flocalhost%3A51000');
    });

    it('appends local flags to relative and absolute urls without adding a stray question mark', () => {
        expect(withLocalFlags('/editor/project/42', PREVIEW_SEARCH)).to.equal(
            '/editor/project/42?use_local_frontend=acme%3AFeature%2Ffoo%2BBar'
        );
        expect(
            withLocalFlags(
                'https://playcanvas.com/editor/project/42',
                '?use_local_frontend&use_local_engine=http://localhost:51000'
            )
        ).to.equal(
            'https://playcanvas.com/editor/project/42?use_local_frontend=&use_local_engine=http%3A%2F%2Flocalhost%3A51000'
        );
        expect(withLocalFlags('/editor/project/42', '?debug=1')).to.equal('/editor/project/42');
    });

    it('appends only the frontend selector for the scene and code-editor menu links', () => {
        expect(withLocalFrontend('/editor/scene/7', PREVIEW_SEARCH)).to.equal(
            '/editor/scene/7?use_local_frontend=acme%3AFeature%2Ffoo%2BBar'
        );
        expect(withLocalFrontend('/editor/project/42', '?use_local_engine=http://localhost:51000')).to.equal(
            '/editor/project/42'
        );
    });

    it('builds versioned project tab names only for non-empty preview selectors', () => {
        expect(projectTabName(42)).to.equal('editor:42');
        expect(projectTabName(42, '?use_local_frontend')).to.equal('editor:42');
        expect(projectTabName(42, '?use_local_frontend=')).to.equal('editor:42');
        expect(projectTabName(42, PREVIEW_SEARCH)).to.equal('editor:42:acme%3AFeature%2Ffoo%2BBar');
        // the same logical selector always yields the same name despite encoding differences
        expect(projectTabName(42, PREVIEW_SEARCH)).to.equal(
            projectTabName(42, `?${new URLSearchParams({ use_local_frontend: PREVIEW_VALUE }).toString()}`)
        );
    });

    describe('code editor address after tab updates', () => {
        it('keeps tabs, focused and bare version while encoding the preview selector', () => {
            const url = codeEditorAddressUrl({
                projectId: 9,
                tabIds: [101, 102],
                focusedId: 102,
                search: '?version&use_local_frontend=acme%3AFeature%2Ffoo%2BBar'
            });
            expect(url).to.equal(
                '/editor/code/9?tabs=101,102&focused=102&version&use_local_frontend=acme%3AFeature%2Ffoo%2BBar'
            );
            const parsed = new URL(`https://playcanvas.com${url}`).searchParams;
            expect(parsed.get('tabs')).to.equal('101,102');
            expect(parsed.get('focused')).to.equal('102');
            expect(parsed.has('version')).to.equal(true);
            expect(parsed.get('use_local_frontend')).to.equal(PREVIEW_VALUE);
        });

        it('preserves the bare empty local frontend flag as an empty value', () => {
            const url = codeEditorAddressUrl({
                projectId: 9,
                tabIds: [1],
                focusedId: 1,
                search: '?use_local_frontend'
            });
            expect(url).to.equal('/editor/code/9?tabs=1&focused=1&use_local_frontend=');
            expect(new URL(`https://playcanvas.com${url}`).searchParams.get('use_local_frontend')).to.equal('');
        });

        it('does not decay a plus into a space across repeated tab updates', () => {
            // first update after moving a tab, starting from the redirect-produced address
            const first = codeEditorAddressUrl({
                projectId: 9,
                tabIds: [1, 2],
                focusedId: 2,
                search: PREVIEW_SEARCH
            });
            expect(first).to.contain('use_local_frontend=acme%3AFeature%2Ffoo%2BBar');

            // the next tab move reads the address the previous update wrote and rewrites it again
            const second = codeEditorAddressUrl({
                projectId: 9,
                tabIds: [2, 1],
                focusedId: 1,
                search: first.slice(first.indexOf('?'))
            });
            expect(second).to.contain('use_local_frontend=acme%3AFeature%2Ffoo%2BBar');
            const decoded = new URL(`https://playcanvas.com${second}`).searchParams.get('use_local_frontend');
            expect(decoded).to.equal('acme:Feature/foo+Bar');
            expect(decoded).to.not.contain(' ');
        });

        it('omits an empty query instead of writing a trailing question mark', () => {
            expect(codeEditorAddressUrl({ projectId: 9, tabIds: [], focusedId: null, search: '?debug' })).to.equal(
                '/editor/code/9'
            );
        });
    });
});
