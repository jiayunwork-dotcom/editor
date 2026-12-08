/**
 * The Vercel build delivers a tiny `dist/index.html` redirect page. Visitors land on
 * `https://playcanvas.com/editor` carrying a `use_local_frontend` selector that points
 * the hosted editor at this deployment's branch assets.
 *
 * The selector is only emitted for preview deployments of a real repository branch.
 * Production builds (and builds missing/blank owner or ref, or with an over-long branch
 * name) redirect to the plain editor without the parameter, so the production entry can
 * never be sent at a branch. The decision is a pure function of the build environment so
 * it can be unit tested and keeps the build output deterministic.
 */

/** The only `VERCEL_ENV` value that gets a branch selector. */
export const VERCEL_PREVIEW_ENV = 'preview';

/** The query parameter carrying the `owner:branch` selector. */
export const VERCEL_FRONTEND_PARAM = 'use_local_frontend';

/** The hosted editor every Vercel redirect points at. */
export const VERCEL_EDITOR_URL = 'https://playcanvas.com/editor';

/**
 * Maximum branch name length in UTF-8 bytes. The selector must stay well within the
 * query/header limits of the hosting stack; a branch at or above this length does not
 * get a preview redirect.
 */
export const MAX_PREVIEW_BRANCH_BYTES = 256;

/** The subset of environment variables the redirect policy reads. */
export interface VercelRedirectEnv {
    VERCEL?: string;
    VERCEL_ENV?: string;
    VERCEL_GIT_REPO_OWNER?: string;
    VERCEL_GIT_COMMIT_REF?: string;
}

/** The environment shape the policy accepts: the typed subset or the full process environment. */
export type VercelEnvInput = VercelRedirectEnv | NodeJS.ProcessEnv;

/**
 * Returns the `use_local_frontend` value for a qualifying Vercel preview build: the
 * repository owner lower-cased, a colon and the branch ref verbatim (its case, `/`,
 * `+`, `.`, `-` and Unicode are preserved). Returns `null` when the build must redirect
 * to the plain editor.
 *
 * @param env - The build environment (defaults to `process.env`).
 * @returns The decoded `owner:branch` selector, or `null`.
 */
export const vercelPreviewFrontend = (env: VercelEnvInput = process.env): string | null => {
    if (!env.VERCEL || env.VERCEL_ENV !== VERCEL_PREVIEW_ENV) {
        return null;
    }

    const owner = env.VERCEL_GIT_REPO_OWNER;
    const branch = env.VERCEL_GIT_COMMIT_REF;
    if (typeof owner !== 'string' || owner.trim().length === 0) {
        return null;
    }
    if (typeof branch !== 'string' || branch.trim().length === 0) {
        return null;
    }
    // the limit counts UTF-8 bytes, not UTF-16 code units or characters
    if (Buffer.byteLength(branch, 'utf8') >= MAX_PREVIEW_BRANCH_BYTES) {
        return null;
    }

    return `${owner.toLowerCase()}:${branch}`;
};

/**
 * The editor URL the generated redirect page targets. A qualifying preview gets the
 * selector serialized through `URLSearchParams`, which percent-encodes `+` as `%2B`,
 * `/` as `%2F` and `:` as `%3A` so the value survives navigation and decoding
 * unchanged. Every other Vercel build gets the plain editor URL with no query.
 *
 * @param env - The build environment (defaults to `process.env`).
 * @returns The absolute editor redirect URL.
 */
export const vercelEditorRedirectUrl = (env: VercelEnvInput = process.env): string => {
    const frontend = vercelPreviewFrontend(env);
    if (frontend === null) {
        return VERCEL_EDITOR_URL;
    }
    const query = new URLSearchParams({ [VERCEL_FRONTEND_PARAM]: frontend });
    return `${VERCEL_EDITOR_URL}?${query.toString()}`;
};

/**
 * Whether the build should emit the Vercel redirect page at all (any `VERCEL` value,
 * as Vercel sets `VERCEL=1`).
 *
 * @param env - The build environment (defaults to `process.env`).
 * @returns `true` when running on Vercel.
 */
export const isVercelBuild = (env: VercelEnvInput = process.env): boolean => Boolean(env.VERCEL);

/**
 * Escapes a URL for safe embedding in an HTML attribute or text node. The URL itself is
 * already percent-encoded by {@link vercelEditorRedirectUrl}; this additionally neutralizes
 * any quote/angle bracket that could break out of the markup.
 *
 * @param value - The URL to escape.
 * @returns The HTML-escaped URL.
 */
export const escapeHtmlAttribute = (value: string): string =>
    value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Renders the static `dist/index.html` redirect page: an immediate meta-refresh and
 * `window.location.replace` automatic redirect plus a visible manual link. All three
 * targets use the same {@link vercelEditorRedirectUrl}.
 *
 * @param redirectUrl - The editor URL to redirect to.
 * @returns The complete HTML document.
 */
export const vercelRedirectHtml = (redirectUrl: string): string => {
    const safeUrl = escapeHtmlAttribute(redirectUrl);
    // the inline script is raw text until </script>; escape angle brackets inside the JS
    // string as unicode escapes so an env-derived URL can neither close the script tag nor
    // inject markup (the literal still evaluates to exactly redirectUrl)
    const scriptUrl = JSON.stringify(redirectUrl).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
    return [
        '<!DOCTYPE html>',
        '<html><head>',
        `<meta http-equiv="refresh" content="0;url=${safeUrl}">`,
        '</head><body>',
        `<script>window.location.replace(${scriptUrl})</script>`,
        `<p>Redirecting to <a href="${safeUrl}">${safeUrl}</a>...</p>`,
        '</body></html>'
    ].join('\n');
};
