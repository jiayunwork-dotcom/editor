import { projectTabName, withLocalFlags } from '../../../common/local-frontend';
import { config } from '../../config';

/** The tab the projects page runs in; projects never open in it. */
export const PROJECTS_TAB = 'editor:projects';

/**
 * The tab an editor for a project runs in, so other tabs can switch to it instead of opening another.
 *
 * The name is keyed by project id for the plain production editor and the empty-value local
 * development flag; a non-empty preview selector (`owner:branch`) gets its own versioned tab so
 * the production editor and different preview branches never reuse each other's tab.
 */
export const projectTab = (id: number | string, search?: string | URLSearchParams) => projectTabName(id, search);

/**
 * The editor url for a project, or for one of its scenes, keeping any local build flags.
 */
export const editorUrl = (id: number | string, sceneId?: number | string) =>
    withLocalFlags(`${config.url.home}/editor/${sceneId ? `scene/${sceneId}` : `project/${id}`}`);

// switches to the named tab, or opens it at url; a tab that's already open keeps its page unless navigate is set.
// browsers only allow this straight after a click
const openTab = (name: string, url: string, navigate = false) => {
    const tab = window.open('', name);
    if (tab && (navigate || tab.location.href === 'about:blank')) {
        tab.location.href = url;
    }
};

/**
 * Switches to the projects page tab, opening it if needed.
 */
export const openProjects = () => openTab(PROJECTS_TAB, withLocalFlags(`${config.url.home}/editor`));

/**
 * Switches to a project's editor tab, opening it if needed. With a scene, an open tab moves to that scene.
 * The tab name follows the current page's preview selector, so opening a scene only navigates this
 * version's project tab and leaves other versions' tabs at their own addresses.
 */
export const openProject = (id: number | string, sceneId?: number | string) =>
    openTab(projectTab(id), editorUrl(id, sceneId), !!sceneId);
