/**
 * Query parameters that select a non-production frontend/engine build.
 *
 * `use_local_frontend` is a bare flag with an empty value for local development
 * (`?use_local_frontend`), or an `owner:branch` selector for a Vercel preview
 * deployment. Branch names may contain `/`, `+`, `.`, `-`, mixed case and Unicode,
 * so the decoded value must never be interpolated back into a query string raw:
 * a literal `+` is parsed as a space by `URLSearchParams`, which is how a moved
 * code-editor tab used to turn `feature+thing` into `feature thing`. Every
 * propagation path serializes values through `encodeURIComponent`/`URLSearchParams`.
 */

export const LOCAL_FRONTEND_PARAM = 'use_local_frontend';
export const LOCAL_ENGINE_PARAM = 'use_local_engine';

/** The local-build flags links between pages are allowed to carry. */
export const LOCAL_FLAGS = [LOCAL_FRONTEND_PARAM, LOCAL_ENGINE_PARAM] as const;

export type QueryEntry = readonly [key: string, value: string | null | undefined];

/**
 * Percent-encodes a query value. Unlike raw interpolation this turns `+` into
 * `%2B`, `/` into `%2F` and `:` into `%3A`, so `URLSearchParams.get` returns the
 * original decoded value on the next read.
 *
 * @param value - The decoded query value.
 * @returns The encoded value safe to place after `key=`.
 */
export const encodeQueryValue = (value: string): string => encodeURIComponent(value);

/**
 * Serializes ordered query entries into a query string (without the leading `?`).
 * A `null`/`undefined` value renders the key as a bare flag (`version`); an empty
 * string renders `key=`. All other values are percent-encoded.
 *
 * @param entries - Ordered `[key, value]` pairs.
 * @returns The serialized query string, or an empty string when there are no entries.
 */
export const serializeQuery = (entries: Iterable<QueryEntry>): string =>
    [...entries]
        .map(([key, value]) => (value === null || value === undefined ? key : `${key}=${encodeQueryValue(value)}`))
        .join('&');

/**
 * Parses a search string (or accepts an existing `URLSearchParams`). A leading `?`
 * is accepted, as with `location.search`.
 *
 * @param search - A query string or params object; defaults to the current location.
 * @returns The parsed params.
 */
export const searchParams = (
    search: string | URLSearchParams = typeof location === 'undefined' ? '' : location.search
): URLSearchParams => (typeof search === 'string' ? new URLSearchParams(search) : search);

/**
 * The decoded, non-empty `use_local_frontend` selector in a search string. The bare
 * local-development flag has an empty value and resolves to `null`, matching the
 * plain production editor for tab identity.
 *
 * @param search - A query string or params object; defaults to the current location.
 * @returns The decoded selector (`owner:branch`), or `null` when absent/empty.
 */
export const localFrontendSelector = (search?: string | URLSearchParams): string | null => {
    const params = searchParams(search);
    if (!params.has(LOCAL_FRONTEND_PARAM)) {
        return null;
    }
    return params.get(LOCAL_FRONTEND_PARAM) || null;
};

/**
 * Copies the local-build flags that are present in `search` into a fresh
 * `URLSearchParams`, keeping their decoded values. Re-serializing the result encodes
 * them safely.
 *
 * @param search - A query string or params object; defaults to the current location.
 * @returns A params object containing exactly the present local flags.
 */
export const localFlagParams = (search?: string | URLSearchParams): URLSearchParams => {
    const source = searchParams(search);
    const kept = new URLSearchParams();
    for (const flag of LOCAL_FLAGS) {
        if (source.has(flag)) {
            kept.set(flag, source.get(flag) ?? '');
        }
    }
    return kept;
};

/**
 * Appends the present local-build flags to a URL, encoding their values. When no
 * flag is present the URL is returned unchanged (no trailing `?`).
 *
 * @param url - The URL or path to extend.
 * @param search - A query string or params object; defaults to the current location.
 * @returns The URL with the local flags appended.
 */
export const withLocalFlags = (url: string, search?: string | URLSearchParams): string => {
    const query = localFlagParams(search).toString();
    return query ? `${url}?${query}` : url;
};

/**
 * Appends only the `use_local_frontend` selector to a URL, encoding its value. Used by
 * links that historically carried just that flag.
 *
 * @param url - The URL or path to extend.
 * @param search - A query string or params object; defaults to the current location.
 * @returns The URL with the frontend selector appended when present.
 */
export const withLocalFrontend = (url: string, search?: string | URLSearchParams): string => {
    const selector = localFrontendSelector(search);
    return selector === null ? url : `${url}?${LOCAL_FRONTEND_PARAM}=${encodeQueryValue(selector)}`;
};

/**
 * The browsing-context name for a project editor tab. The project id alone is the
 * legacy name shared by the plain production editor and the empty-value local
 * development flag, so existing reuse keeps working. A non-empty preview selector
 * (`owner:branch`) gets a versioned suffix: the production tab and every preview
 * branch open in their own tab, while repeated opens of the same preview reuse it.
 * The suffix is percent-encoded so the name is a stable, safe token.
 *
 * @param projectId - The project id.
 * @param search - A query string or params object; defaults to the current location.
 * @returns The window/tab name.
 */
export const projectTabName = (projectId: number | string, search?: string | URLSearchParams): string => {
    const base = `editor:${projectId}`;
    const selector = localFrontendSelector(search);
    return selector === null ? base : `${base}:${encodeQueryValue(selector)}`;
};

export interface CodeEditorAddressUrlOptions {
    /** The open project id. */
    projectId: number | string;
    /** Asset ids of the tabs currently in the tab order, in order. */
    tabIds: (number | string)[];
    /** Id of the focused tab, or `null`/`undefined` when none is focused. */
    focusedId?: number | string | null;
    /** The current address query, used to preserve the `version` and frontend flags. */
    search?: string | URLSearchParams;
}

/**
 * Builds the code-editor address-bar URL written after tabs open/close/reorder/focus.
 * The existing `tabs` (comma-joined ids), `focused` and bare `version` parameters keep
 * their historical wire format (numeric ids and raw commas); only `use_local_frontend`
 * is re-encoded so a branch containing `+`, `/` or non-ASCII characters survives every
 * tab update instead of decaying into spaces.
 *
 * @param options - The tab state and current query.
 * @returns The path-relative URL for `history.replaceState`.
 */
export const codeEditorAddressUrl = ({
    projectId,
    tabIds,
    focusedId = null,
    search
}: CodeEditorAddressUrlOptions): string => {
    const params = searchParams(search);
    const parts: string[] = [];

    if (tabIds.length > 0) {
        parts.push(`tabs=${tabIds.join(',')}`);
    }
    if (focusedId !== null && focusedId !== undefined) {
        parts.push(`focused=${String(focusedId)}`);
    }
    if (params.has('version')) {
        parts.push('version');
    }
    if (params.has(LOCAL_FRONTEND_PARAM)) {
        parts.push(`${LOCAL_FRONTEND_PARAM}=${encodeQueryValue(params.get(LOCAL_FRONTEND_PARAM) ?? '')}`);
    }

    const query = parts.join('&');
    return `/editor/code/${projectId}${query ? `?${query}` : ''}`;
};
