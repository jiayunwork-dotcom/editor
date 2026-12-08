import { expect } from 'chai';
import { before, beforeEach, afterEach, describe, it } from 'mocha';

// a type-only import: the module itself loads in before(), once the page globals it reads exist
import type * as TabsModule from '../../../src/editor/pickers/project-management/tabs';

type Tab = { location: { href: string } };

const BASE_SEARCH = '?use_local_frontend&use_local_engine=http://localhost:51000&debug';
const PREVIEW_SEARCH = '?use_local_frontend=acme%3AFeature%2Ffoo%2BBar';
const OTHER_PREVIEW_SEARCH = '?use_local_frontend=other%3AMain%2Fbranch%2B2';
const PREVIEW_TAB = 'editor:42:acme%3AFeature%2Ffoo%2BBar';
const OTHER_PREVIEW_TAB = 'editor:42:other%3AMain%2Fbranch%2B2';
const PREVIEW_URL = 'https://playcanvas.com/editor/project/42?use_local_frontend=acme%3AFeature%2Ffoo%2BBar';
const PREVIEW_SCENE_URL = 'https://playcanvas.com/editor/scene/7?use_local_frontend=acme%3AFeature%2Ffoo%2BBar';
const OTHER_SCENE_URL = 'https://playcanvas.com/editor/scene/8?use_local_frontend=other%3AMain%2Fbranch%2B2';

describe('project tabs', () => {
    let tabs: Record<string, Tab>;
    let opens: string[];
    let mod: typeof TabsModule;

    // the browser window.open mock: records the target name and returns the named tab,
    // creating it at about:blank the first time
    const mockOpen = (_url: string, name: string): Tab => {
        opens.push(name);
        tabs[name] ??= { location: { href: 'about:blank' } };
        return tabs[name];
    };

    before(async () => {
        // the page globals tabs.ts reads: the editor config, the url's local build flags and window.open
        (globalThis as any).window = {
            config: { url: { home: 'https://playcanvas.com' } },
            open: mockOpen
        };
        (globalThis as any).location = { search: BASE_SEARCH };
        mod = await import('../../../src/editor/pickers/project-management/tabs');
    });

    beforeEach(() => {
        tabs = {};
        opens = [];
        // the blocked-tab case replaces window.open; restore the recording mock for every test
        (globalThis as any).window.open = mockOpen;
    });

    afterEach(() => {
        // preview cases mutate the shared mock address; put the local-dev address back
        (globalThis as any).location.search = BASE_SEARCH;
    });

    it('names the projects tab and each project tab', () => {
        expect(mod.PROJECTS_TAB).to.equal('editor:projects');
        expect(mod.projectTab(42)).to.equal('editor:42');
    });

    it('builds project and scene urls that keep only the local build flags', () => {
        expect(mod.editorUrl(42)).to.equal(
            'https://playcanvas.com/editor/project/42?use_local_frontend=&use_local_engine=http%3A%2F%2Flocalhost%3A51000'
        );
        expect(mod.editorUrl(42, 7)).to.match(/^https:\/\/playcanvas\.com\/editor\/scene\/7\?use_local_frontend=/);
    });

    it('opens the projects page in its own tab and reuses it without reloading', () => {
        mod.openProjects();
        expect(tabs['editor:projects'].location.href).to.match(
            /^https:\/\/playcanvas\.com\/editor\?use_local_frontend=/
        );

        tabs['editor:projects'].location.href = 'https://playcanvas.com/editor?changed';
        mod.openProjects();
        expect(opens).to.deep.equal(['editor:projects', 'editor:projects']);
        expect(tabs['editor:projects'].location.href).to.equal('https://playcanvas.com/editor?changed');
    });

    it('opens a project in its own tab, reuses it, and moves it only when a scene is asked for', () => {
        mod.openProject(42);
        const tab = tabs['editor:42'];
        expect(tab.location.href).to.match(/\/editor\/project\/42\?/);

        tab.location.href = 'https://playcanvas.com/editor/scene/3';
        mod.openProject(42);
        expect(tab.location.href).to.equal('https://playcanvas.com/editor/scene/3');

        mod.openProject(42, 7);
        expect(tab.location.href).to.match(/\/editor\/scene\/7\?/);
    });

    it('does nothing when the browser blocks the tab', () => {
        (globalThis as any).window.open = () => null;
        expect(() => mod.openProject(42)).to.not.throw();
    });

    describe('preview use_local_frontend selectors', () => {
        it('keeps the original slash, plus and case when building project and scene urls', () => {
            (globalThis as any).location.search = PREVIEW_SEARCH;

            expect(mod.editorUrl(42)).to.equal(PREVIEW_URL);
            expect(new URL(mod.editorUrl(42)).searchParams.get('use_local_frontend')).to.equal('acme:Feature/foo+Bar');

            expect(mod.editorUrl(42, 7)).to.equal(PREVIEW_SCENE_URL);
            expect(new URL(mod.editorUrl(42, 7)).searchParams.get('use_local_frontend')).to.equal(
                'acme:Feature/foo+Bar'
            );
        });

        it('uses the legacy project tab name for the bare empty local-dev flag and no flag', () => {
            (globalThis as any).location.search = '?use_local_frontend&use_local_engine=http://localhost:51000';
            expect(mod.projectTab(42)).to.equal('editor:42');
            mod.openProject(42);
            expect(tabs['editor:42']).to.exist;

            (globalThis as any).location.search = '?debug';
            expect(mod.projectTab(42)).to.equal('editor:42');
        });

        it('derives the versioned tab name from an explicit search without touching globals', () => {
            expect(mod.projectTab(42, PREVIEW_SEARCH)).to.equal(PREVIEW_TAB);
            expect(mod.projectTab(42, OTHER_PREVIEW_SEARCH)).to.equal(OTHER_PREVIEW_TAB);
            expect(mod.projectTab(42, '?use_local_frontend=')).to.equal('editor:42');
            expect(mod.projectTab(42, '?other=1')).to.equal('editor:42');
        });

        it('gives the production editor and each preview value their own project tab', () => {
            // plain production editor: no selector
            (globalThis as any).location.search = '';
            mod.openProject(42);
            expect(opens[opens.length - 1]).to.equal('editor:42');
            expect(tabs['editor:42'].location.href).to.equal('https://playcanvas.com/editor/project/42');

            // first preview branch gets a versioned tab with the encoded selector
            (globalThis as any).location.search = PREVIEW_SEARCH;
            mod.openProject(42);
            expect(opens).to.include(PREVIEW_TAB);
            expect(tabs[PREVIEW_TAB].location.href).to.equal(PREVIEW_URL);

            // a different preview value gets a different tab instead of reusing the first
            (globalThis as any).location.search = OTHER_PREVIEW_SEARCH;
            mod.openProject(42);
            expect(opens).to.include(OTHER_PREVIEW_TAB);
            expect(Object.keys(tabs).sort()).to.deep.equal(['editor:42', OTHER_PREVIEW_TAB, PREVIEW_TAB].sort());
            expect(tabs[OTHER_PREVIEW_TAB].location.href).to.equal(
                'https://playcanvas.com/editor/project/42?use_local_frontend=other%3AMain%2Fbranch%2B2'
            );

            // the same preview opening the same project reuses its existing tab without navigating
            (globalThis as any).location.search = PREVIEW_SEARCH;
            mod.openProject(42);
            expect(opens.filter((name) => name === PREVIEW_TAB)).to.have.length(2);
            expect(tabs[PREVIEW_TAB].location.href).to.equal(PREVIEW_URL);
        });

        it('moves only the current preview version tab when opening a scene', () => {
            (globalThis as any).location.search = PREVIEW_SEARCH;
            mod.openProject(42);
            mod.openProject(42, 7);
            expect(tabs[PREVIEW_TAB].location.href).to.equal(PREVIEW_SCENE_URL);

            (globalThis as any).location.search = OTHER_PREVIEW_SEARCH;
            mod.openProject(42);
            mod.openProject(42, 8);
            expect(tabs[OTHER_PREVIEW_TAB].location.href).to.equal(OTHER_SCENE_URL);

            // the first preview's tab stays on its own scene and selector
            expect(tabs[PREVIEW_TAB].location.href).to.equal(PREVIEW_SCENE_URL);
        });
    });
});
