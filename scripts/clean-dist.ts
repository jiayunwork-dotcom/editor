import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Production `dist` must never ship diagnostic maps:
 *
 * - standalone source maps (`*.map`) and their gzip/Brotli copies (`*.map.gz`, `*.map.br`)
 * - mapping directives in public scripts and styles (`//# sourceMappingURL=...`,
 *   `/*# sourceMappingURL=... *\/`, including inline `data:` maps)
 *
 * Maps are still generated and uploaded to Sentry by the esbuild plugin before this runs
 * (each target's `ctx.rebuild()` awaits the plugin's upload hook), so stripping them here
 * only affects the delivered files. The directives are always the trailing comment of a
 * built asset; an EOF-anchored match leaves identical-looking strings inside code untouched.
 */

const SOURCE_MAP_SUFFIX = '.map';
const COMPRESSED_SOURCE_MAP_RE = /\.map\.(?:gz|br)$/i;

const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const STYLE_EXTENSIONS = new Set(['.css']);

/**
 * Trailing mapping/debug directives. The URL part accepts external references and inline
 * `data:` URLs; the match is anchored at end of content so code containing the same text
 * (for example a string template that builds a directive) is never modified.
 */
const TRAILING_SCRIPT_DIRECTIVE_RE = /(?:\r?\n[ \t]*)?\/\/[#@][ \t]*sourceMappingURL=(?:data:[^\s]*|\S+)[ \t]*$/i;
const TRAILING_STYLE_DIRECTIVE_RE =
    /(?:\r?\n[ \t]*)?\/\*[#@][ \t]*sourceMappingURL=(?:data:[^*]*|\S+?)[ \t]*\*\/[ \t]*$/i;
const TRAILING_DEBUG_ID_DIRECTIVE_RE = /(?:\r?\n[ \t]*)?\/\/[#@][ \t]*debugId=[a-fA-F0-9-]+[ \t]*$/i;

export interface CleanDistResult {
    /** Standalone source map files removed, relative to `distDir`. */
    removedMaps: string[];
    /** gzip/Brotli copies of source maps removed, relative to `distDir`. */
    removedCompressedMaps: string[];
    /** Scripts/styles whose trailing mapping directives were stripped, relative to `distDir`. */
    strippedDirectives: string[];
}

/**
 * Removes trailing `sourceMappingURL` (and Sentry `debugId`) directives from one asset's
 * text. Returns the cleaned text, or `null` when the content has no trailing directive.
 *
 * Only directives on the final line(s) are removed, so identical text inside string literals
 * or code (for example Monaco's `//# sourceMappingURL=${...}` template) is preserved.
 *
 * @param content - The file contents.
 * @param extension - The file extension (e.g. `.js` or `.css`).
 * @returns The cleaned contents or `null` when nothing was stripped.
 */
export const stripTrailingMappingDirective = (content: string, extension: string): string | null => {
    const directiveRes =
        extension === '.css'
            ? [TRAILING_STYLE_DIRECTIVE_RE, TRAILING_DEBUG_ID_DIRECTIVE_RE]
            : SCRIPT_EXTENSIONS.has(extension)
              ? [TRAILING_SCRIPT_DIRECTIVE_RE, TRAILING_DEBUG_ID_DIRECTIVE_RE]
              : [];
    if (directiveRes.length === 0) {
        return null;
    }

    let cleaned = content;
    let changed = false;
    // remove stacked trailing directives (e.g. a sourceMappingURL line followed by a debugId line)
    for (;;) {
        // inspect the body without trailing whitespace/newlines so the EOF anchor sees the directive
        const trailingWhitespace = /\s*$/.exec(cleaned)?.[0] ?? '';
        const body = cleaned.slice(0, cleaned.length - trailingWhitespace.length);
        const matchRe = directiveRes.find((re) => re.test(body));
        if (!matchRe) {
            break;
        }
        cleaned = body.replace(matchRe, '');
        changed = true;
    }

    return changed ? `${cleaned.replace(/[ \t]+$/, '')}\n` : null;
};

/**
 * Recursively lists every file under a directory.
 *
 * @param dir - Directory to walk.
 * @returns Absolute file paths.
 */
const listFiles = async (dir: string): Promise<string[]> => {
    const entries = await readdir(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listFiles(full)));
        } else if (entry.isFile()) {
            files.push(full);
        }
    }
    return files;
};

/**
 * Cleans a built `dist` tree of source maps, their compressed copies and mapping directives.
 *
 * Files are classified by name/extension only; directory symlinks are not followed (the
 * build emits plain directories). Safe to run repeatedly.
 *
 * @param distDir - The delivered output directory (defaults to `dist` relative to cwd).
 * @returns The lists of files removed or rewritten.
 */
export const cleanDist = async (distDir: string = path.resolve('dist')): Promise<CleanDistResult> => {
    const result: CleanDistResult = { removedMaps: [], removedCompressedMaps: [], strippedDirectives: [] };

    let files: string[];
    try {
        files = await listFiles(distDir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return result;
        }
        throw error;
    }

    for (const file of files) {
        const relative = path.relative(distDir, file).split(path.sep).join('/');
        const base = path.basename(file);

        if (base.endsWith(SOURCE_MAP_SUFFIX)) {
            await rm(file, { force: true });
            result.removedMaps.push(relative);
            continue;
        }
        if (COMPRESSED_SOURCE_MAP_RE.test(base)) {
            await rm(file, { force: true });
            result.removedCompressedMaps.push(relative);
            continue;
        }

        const extension = path.extname(base).toLowerCase();
        if (SCRIPT_EXTENSIONS.has(extension) || STYLE_EXTENSIONS.has(extension)) {
            const content = await readFile(file, 'utf8');
            const cleaned = stripTrailingMappingDirective(content, extension);
            if (cleaned !== null && cleaned !== content) {
                await writeFile(file, cleaned, 'utf8');
                result.strippedDirectives.push(relative);
            }
        }
    }

    return result;
};
