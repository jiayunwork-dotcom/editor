import type { Observer } from '@playcanvas/observer';
import { Button } from '@playcanvas/pcui';

import { LOCAL_ENGINE_PARAM, LOCAL_FRONTEND_PARAM, serializeQuery } from '@/common/local-frontend';
import type { QueryEntry } from '@/common/local-frontend';
import { TooltipHandle } from '@/common/tooltips';

editor.once('load', () => {
    const projectUserSettings = editor.call('settings:projectUser');

    const toolbar = editor.call('layout.toolbar');

    const button = new Button({
        class: 'pc-icon',
        icon: 'E130'
    });

    const publishButton = toolbar.dom.querySelector('.publish-download');
    toolbar.appendBefore(button, publishButton);
    editor.call('toolbar:register', { id: 'code-editor', label: 'Code Editor', group: 'main', button });

    button.on('click', (e: MouseEvent) => {
        editor.call('picker:codeeditor', undefined, undefined, e.shiftKey);
    });

    editor.method(
        'picker:codeeditor',
        (asset?: Observer, options?: Record<string, unknown>, popup?: boolean, ideOverride?: string) => {
            // open the code editor external editor
            const ide = ideOverride || projectUserSettings.get('editor.codeEditor');
            if (ide === 'vscode' || ide === 'cursor' || ide === 'antigravity-ide') {
                if (asset) {
                    window.open(editor.call('assets:idePath', ide, asset));
                    return;
                }
            }

            // open the new code editor - try to focus existing tab if it exists
            const projectId = config.project?.id;
            let url = `/editor/code/${projectId}`;

            const params = new URLSearchParams(location.search);
            const entries: QueryEntry[] = [];
            if (asset) {
                entries.push(['tabs', String(asset.get('id'))]);
            }
            if (params.has('version')) {
                entries.push(['version', null]);
            }
            if (params.has(LOCAL_FRONTEND_PARAM)) {
                entries.push([LOCAL_FRONTEND_PARAM, params.get(LOCAL_FRONTEND_PARAM) ?? '']);
            }
            if (params.has(LOCAL_ENGINE_PARAM)) {
                entries.push([LOCAL_ENGINE_PARAM, params.get(LOCAL_ENGINE_PARAM) ?? '']);
            }
            const query = serializeQuery(entries);
            if (query.length) {
                url += `?${query}`;
            }

            const baseName = `codeeditor:${projectId}`;
            const name = popup ? `${baseName}:popup` : baseName;
            const features = popup ? 'popup' : undefined;

            const wnd = window.open('', name, features);
            try {
                // check if the window is already open and if it has the code editor loaded
                if (wnd?.editor?.isCodeEditor) {
                    if (asset) {
                        wnd.editor.call('integration:selectWhenReady', asset.get('id'), options || {});
                    }
                    wnd?.focus();
                    return;
                }

                // if the window is not open or does not have the code editor loaded, set the location
                // and wait for the code editor to mark itself as ready
                if (asset) {
                    const onmessage = (event: MessageEvent) => {
                        if (event.data !== 'ready') {
                            return;
                        }
                        wnd.editor.call('integration:selectWhenReady', asset.get('id'), options || {});
                        window.removeEventListener('message', onmessage);
                    };
                    window.addEventListener('message', onmessage);
                }
                wnd.location = url;
                wnd?.focus();
            } catch (ex) {
                // accessing wnd will throw an exception if it is at a different domain
                const newWnd = window.open(url, name, features);
                newWnd?.focus();
            }
        }
    );

    TooltipHandle.attach({
        target: button.dom,
        text: 'Code Editor (Shift-click to open in popup)',
        align: 'left',
        root: editor.call('layout.root')
    });

    editor.call('hotkey:register', 'code-editor', {
        key: 'i',
        ctrl: true,
        callback: function () {
            editor.call('picker:codeeditor');
        }
    });
});
