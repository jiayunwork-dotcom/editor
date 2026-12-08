import { config } from '@/code-editor/config';
import { codeEditorAddressUrl } from '@/common/local-frontend';

editor.once('load', () => {
    // Update url with new tab order
    const updateUrl = function () {
        const tabs = editor.call('tabs:list');
        const tabIds = tabs.filter((tab) => tab.asset).map((tab) => tab.id);
        const focusedTab = editor.call('tabs:focused');

        // build the address through the shared encoder so a preview selector containing
        // `+`, `/` or mixed case survives repeated tab updates (a raw `+` reads back as a space)
        const url = codeEditorAddressUrl({
            projectId: config.project.id,
            tabIds,
            focusedId: focusedTab ? focusedTab.id : null
        });

        window.history.replaceState('', '', url);
    };

    let timeout;
    const deferredUpdate = function (tab: { asset?: unknown }) {
        if (!tab.asset) {
            return;
        }
        clearTimeout(timeout);
        timeout = setTimeout(updateUrl);
    };

    editor.on('tabs:open', deferredUpdate);
    editor.on('tabs:close', deferredUpdate);
    editor.on('tabs:reorder', deferredUpdate);
    editor.on('tabs:focus', deferredUpdate);

    // Select tabs when ready
    const focusedParam = new URLSearchParams(window.location.search).get('focused');
    const focusedAssetId =
        focusedParam && config.tabs.includes(parseInt(focusedParam, 10))
            ? parseInt(focusedParam, 10)
            : config.tabs[config.tabs.length - 1];

    config.tabs.forEach((tab) => editor.call('integration:selectWhenReady', tab));

    editor.call('integration:selectWhenReady', focusedAssetId, config.file);
});
